// origin: lead/deepseek-v4.1-flash | 2026-12-25T16:00:00+08:00 | macOS native notification/audio/TTS/picker/DND backend (zero deps, injectable for deterministic tests)

import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'

const MAX_STDERR_TAIL = 16384
const MAX_STDOUT_BUFFER = 65536
const MAX_AUDIO_BYTES = 25 * 1024 * 1024
const MAX_AUDIO_PATH_LEN = 4096
const MAX_APPLESCRIPT_LEN = 1000
const MAX_TITLE_LEN = 200
const MAX_BODY_LEN = 500
const MAX_SUBTITLE_LEN = 300
const MAX_GROUP_LEN = 120
const MAX_TEXT_LEN = 500
const MAX_PROMPT_LEN = 200
const DEFAULT_SOUND_GROUP = 'dsh-notification'

const STANDARD_BIN_DIRS = ['/usr/bin', '/opt/homebrew/bin', '/usr/local/bin']

const AUDIO_EXT_RE = /\.(wav|mp3|aiff|aif|m4a|aac|caf|ogg|flac)$/i
const SOUND_NAME_RE = /^[A-Za-z0-9 _.-]{1,40}$/
const VOICE_RE = /^[A-Za-z0-9 _().-]{1,64}$/
const SAY_VOICE_LINE_RE = /^(.+?)\s+([a-z]{2,3}[_-][A-Za-z0-9]{2,4})\s+#/
const CLICK_URL_RE = /^(?:dsh|dshnotify):\/\/[^\s\x00-\x1f]{1,512}$/
const CONTROL_RE = /[\x00-\x1f\x7f]/g
const ANY_CONTROL_RE = /[\x00-\x1f\x7f]/
const GUI_DENIED_RE = /-10810|No user interaction allowed|window server|Connection invalid/i

export const MACOS_SYSTEM_SOUNDS = Object.freeze([
  'Glass', 'Ping', 'Pop', 'Hero', 'Submarine', 'Basso', 'Funk',
  'Morse', 'Purr', 'Tink', 'Blow', 'Bottle', 'Frog', 'Sosumi',
])

export const WIN_TO_MACOS_SOUND = Object.freeze({
  'Notification.Default': 'Glass',
  'Notification.IM': 'Pop',
  'Notification.Mail': 'Ping',
  'Notification.Reminder': 'Hero',
  'Notification.LoopingCall': 'Submarine',
  'Notification.LoopingAlarm': 'Funk',
  'Notification.LoopingAlarm2': 'Sosumi',
  'Notification.LoopingCall2': 'Morse',
  'None': '',
})

const APPLESCRIPT_DISPLAY = [
  'on run argv',
  '  set t to item 1 of argv',
  '  set b to item 2 of argv',
  '  set s to item 3 of argv',
  '  set snd to item 4 of argv',
  '  if s is "" then',
  '    if snd is "" then',
  '      display notification b with title t',
  '    else',
  '      display notification b with title t sound name snd',
  '    end if',
  '  else',
  '    if snd is "" then',
  '      display notification b with title t subtitle s',
  '    else',
  '      display notification b with title t subtitle s sound name snd',
  '    end if',
  '  end if',
  'end run',
].join('\n')

const APPLESCRIPT_PICK = [
  'on run argv',
  '  return POSIX path of (choose file of type {"public.audio"} with prompt (item 1 of argv))',
  'end run',
].join('\n')

function safeCall(fn, fallback) {
  try {
    return fn()
  } catch {
    return fallback
  }
}

function safeHas(whichFn, name) {
  if (typeof whichFn !== 'function') return false
  try {
    return Boolean(whichFn(name))
  } catch {
    return false
  }
}

function positiveTimeout(value, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.floor(n)
}

function clampVolume(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 100
  if (n < 0) return 0
  if (n > 100) return 100
  return n
}

function sanitizeText(str, maxLen) {
  if (str === undefined || str === null) return ''
  const clean = String(str).replace(CONTROL_RE, '').trim()
  return maxLen > 0 ? clean.slice(0, maxLen) : clean
}

function pushTail(current, chunk, maxBytes) {
  let text = current
  try {
    text += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '')
  } catch {
    /* ignore */
  }
  if (text.length > maxBytes) {
    const buf = Buffer.from(text, 'utf8')
    if (buf.length > maxBytes) text = buf.subarray(buf.length - maxBytes).toString('utf8')
  }
  return text
}

function focusDbPath(env) {
  let home = ''
  try {
    home = String((env && env.HOME) || homedir() || '')
  } catch {
    home = ''
  }
  home = home.replace(/[\\/]+$/, '')
  if (!home) return ''
  return home + '/Library/DoNotDisturb/DB/Assertions.json'
}

function defaultWhich(env, fsExistsFn) {
  const hasFile = typeof fsExistsFn === 'function' ? fsExistsFn : existsSync
  const dirs = []
  const seen = new Set()
  const add = (dir) => {
    if (typeof dir === 'string' && dir && !seen.has(dir)) {
      seen.add(dir)
      dirs.push(dir)
    }
  }
  for (const dir of STANDARD_BIN_DIRS) add(dir)
  let pathVar = ''
  try {
    pathVar = String((env && env.PATH) || '')
  } catch {
    pathVar = ''
  }
  for (const dir of pathVar.split(':')) add(dir)
  return (name) => {
    if (typeof name !== 'string' || !name) return null
    for (const dir of dirs) {
      const candidate = dir.replace(/[\\/]+$/, '') + '/' + name
      if (safeCall(() => hasFile(candidate), false)) return candidate
    }
    return null
  }
}

/**
 * Run a child process with a hard timeout. Never throws and always resolves.
 * Spawn always uses an argv array with shell:false.
 */
function runChild(spawnFn, command, args, { env, timeoutMs } = {}) {
  return new Promise((resolve) => {
    let settled = false
    let timer = null
    let stdout = ''
    let stderrTail = ''
    let child = null

    const finish = (result) => {
      if (settled) return
      settled = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      resolve(result)
    }

    try {
      child = spawnFn(command, args, { shell: false, env })
    } catch (err) {
      finish({
        code: null,
        stdout: '',
        stderrTail: '',
        error: String(err?.message || err || 'spawn-failed'),
        timeout: false,
      })
      return
    }

    if (!child || typeof child.on !== 'function') {
      finish({ code: null, stdout: '', stderrTail: '', error: 'invalid-child-process', timeout: false })
      return
    }

    try {
      if (child.stdout && typeof child.stdout.on === 'function') {
        child.stdout.on('data', (chunk) => {
          if (settled) return
          try {
            stdout += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '')
            if (stdout.length > MAX_STDOUT_BUFFER) stdout = stdout.slice(-MAX_STDOUT_BUFFER)
          } catch {
            /* ignore */
          }
        })
      }
      if (child.stderr && typeof child.stderr.on === 'function') {
        child.stderr.on('data', (chunk) => {
          if (settled) return
          stderrTail = pushTail(stderrTail, chunk, MAX_STDERR_TAIL)
        })
      }
      child.on('error', (err) => {
        finish({
          code: null,
          stdout,
          stderrTail,
          error: String(err?.message || err || 'child-error'),
          timeout: false,
        })
      })
      child.on('close', (code, signal) => {
        finish({
          code: typeof code === 'number' ? code : null,
          stdout,
          stderrTail,
          error: '',
          timeout: false,
          signal: signal || null,
        })
      })
    } catch (err) {
      finish({
        code: null,
        stdout,
        stderrTail,
        error: String(err?.message || err || 'child-setup-failed'),
        timeout: false,
      })
      return
    }

    timer = setTimeout(() => {
      if (settled) return
      try {
        if (typeof child.kill === 'function') child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
      finish({
        code: null,
        stdout,
        stderrTail,
        error: 'timeout',
        timeout: true,
      })
    }, timeoutMs)
  })
}

function interpretDeliveryRun(run, backend) {
  if (run.timeout) {
    return {
      ok: false,
      backend,
      code: null,
      error: 'timeout',
      timeout: true,
      unsupported: false,
      stderrTail: run.stderrTail || '',
    }
  }
  if (run.error || run.code !== 0) {
    const err = run.error || String(run.stderrTail || '').trim().slice(0, 240) || `exit-${run.code === null ? 'null' : run.code}`
    const unsupported = GUI_DENIED_RE.test(err) || GUI_DENIED_RE.test(String(run.stderrTail || '')) || GUI_DENIED_RE.test(String(run.error || ''))
    return {
      ok: false,
      backend,
      code: typeof run.code === 'number' ? run.code : null,
      error: err,
      timeout: false,
      unsupported,
      stderrTail: run.stderrTail || '',
    }
  }
  return {
    ok: true,
    backend,
    code: 0,
    error: '',
    timeout: false,
    unsupported: false,
    stderrTail: run.stderrTail || '',
  }
}

/**
 * Escape arbitrary text for safe inclusion inside an AppleScript double-quoted string.
 * Strips NUL / ASCII control characters, truncates to maxLen, then escapes backslashes
 * and double quotes. The input is NOT sanitized for shell syntax (callers use argv).
 */
export function escapeAppleScriptString(str, maxLen = MAX_APPLESCRIPT_LEN) {
  if (str === undefined || str === null) return ''
  const max = Number.isFinite(maxLen) && maxLen > 0 ? Math.floor(maxLen) : MAX_APPLESCRIPT_LEN
  const clean = String(str).replace(CONTROL_RE, '').slice(0, max)
  return clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/**
 * Detect macOS notification / audio / speech / picker / DND capabilities.
 * Probes terminal-notifier, osascript, afplay, say and defaults via injectable whichFn.
 */
export function detectMacosEnv({ env = process.env, whichFn, fsExistsFn } = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const hasFile = typeof fsExistsFn === 'function' ? fsExistsFn : existsSync
  const hasBin = typeof whichFn === 'function' ? whichFn : defaultWhich(safeEnv, hasFile)

  const cache = new Map()
  const has = (name) => {
    if (!cache.has(name)) cache.set(name, safeHas(hasBin, name))
    return cache.get(name)
  }

  const hasTerminalNotifier = has('terminal-notifier')
  const hasOsascript = has('osascript')
  const hasAfplay = has('afplay')
  const hasSay = has('say')

  const backend = hasTerminalNotifier ? 'terminal-notifier' : hasOsascript ? 'osascript' : 'none'

  let headless = false
  try {
    headless = Boolean(safeEnv.SSH_CONNECTION || safeEnv.SSH_TTY)
      && !safeEnv.TERM_PROGRAM
      && !safeEnv.DISPLAY
      && !safeEnv.__CFBundleIdentifier
  } catch {
    headless = false
  }

  let dndSource = 'none'
  try {
    const dbPath = focusDbPath(safeEnv)
    if (dbPath && safeCall(() => hasFile(dbPath), false)) {
      dndSource = 'focus-db'
    } else if (has('defaults') || hasOsascript) {
      dndSource = 'defaults'
    }
  } catch {
    dndSource = 'none'
  }

  return {
    available: !headless && backend !== 'none',
    backend,
    hasTerminalNotifier,
    hasOsascript,
    hasAfplay,
    hasSay,
    audioBackend: hasAfplay ? 'afplay' : 'none',
    ttsBackend: hasSay ? 'say' : 'none',
    pickerBackend: hasOsascript ? 'osascript' : 'none',
    dndSource,
    headless,
  }
}

/**
 * Validate an absolute POSIX audio path for macOS playback.
 * Rejects non-strings, relative paths, control characters, unsupported extensions,
 * traversal segments, missing files, non-files and files over 25 MB.
 */
export function validateMacosAudioPath(filePath, { statFn } = {}) {
  const fail = (error) => ({ ok: false, path: typeof filePath === 'string' ? filePath : '', error })
  if (typeof filePath !== 'string') return fail('invalid-type')
  if (filePath.length === 0) return fail('empty-path')
  if (filePath.length > MAX_AUDIO_PATH_LEN) return fail('path-too-long')
  if (ANY_CONTROL_RE.test(filePath)) return fail('control-chars')
  if (!filePath.startsWith('/')) return fail('not-absolute')
  if (filePath.includes('://')) return fail('url-not-allowed')
  if (filePath.split('/').includes('..')) return fail('path-traversal')
  if (!AUDIO_EXT_RE.test(filePath)) return fail('unsupported-extension')

  const stat = typeof statFn === 'function' ? statFn : statSync
  let st = null
  try {
    st = stat(filePath)
  } catch {
    return fail('missing-file')
  }
  if (!st || typeof st !== 'object') return fail('missing-file')
  const isFile = typeof st.isFile === 'function' ? safeCall(() => st.isFile(), false) : st.isFile !== false
  if (!isFile) return fail('not-a-file')
  if (typeof st.size !== 'number' || !Number.isFinite(st.size)) return fail('invalid-size')
  if (st.size > MAX_AUDIO_BYTES) return fail('file-too-large')
  return { ok: true, path: filePath, error: '' }
}

/**
 * Map a Windows notification sound enum value or native macOS sound name to a
 * canonical macOS system sound name. Strict allowlist; unknown/unsafe names
 * and 'None' return '' (silent).
 */
export function mapSoundToMacosName(soundName) {
  if (typeof soundName !== 'string') return ''
  const trimmed = soundName.trim()
  if (!trimmed) return ''
  if (trimmed.toLowerCase() === 'none') return ''
  if (Object.prototype.hasOwnProperty.call(WIN_TO_MACOS_SOUND, trimmed)) {
    return WIN_TO_MACOS_SOUND[trimmed] || ''
  }
  const lower = trimmed.toLowerCase()
  for (const name of MACOS_SYSTEM_SOUNDS) {
    if (name.toLowerCase() === lower) return name
  }
  return ''
}

/**
 * Resolve a sound name to its macOS system sound file path under
 * /System/Library/Sounds. Returns ok:false with a machine-readable error when
 * the name is silent/unknown or the file is missing.
 */
export function resolveMacosSoundPath(soundName, { fsExistsFn } = {}) {
  const mapped = mapSoundToMacosName(soundName)
  if (!mapped) return { ok: false, name: '', path: '', error: 'silent-or-unknown' }
  const candidate = '/System/Library/Sounds/' + mapped + '.aiff'
  const hasFile = typeof fsExistsFn === 'function' ? fsExistsFn : existsSync
  const exists = safeCall(() => Boolean(hasFile(candidate)), false)
  if (!exists) return { ok: false, name: mapped, path: candidate, error: 'sound-file-missing' }
  return { ok: true, name: mapped, path: candidate, error: '' }
}

function normalizeDeliverSound(soundName) {
  if (typeof soundName !== 'string') return ''
  const mapped = mapSoundToMacosName(soundName)
  if (mapped) return mapped
  const trimmed = soundName.trim()
  if (!trimmed) return ''
  if (trimmed.toLowerCase() === 'none') return ''
  if (trimmed.startsWith('Notification.')) return ''
  return SOUND_NAME_RE.test(soundName) ? soundName : ''
}

/**
 * Deliver a macOS notification using terminal-notifier (primary) or osascript (fallback).
 * All user content is passed via argv arrays with shell:false; osascript receives values
 * through `on run argv` so no user text is embedded in AppleScript source.
 */
export async function deliverMacosNotification({
  title = '',
  body = '',
  subtitle = '',
  soundName = '',
  group = DEFAULT_SOUND_GROUP,
  tag = '',
  clickUrl = '',
  env = process.env,
  spawnFn,
  whichFn,
  timeoutMs = 8000,
} = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const info = detectMacosEnv({ env: safeEnv, whichFn })

  if (info.headless) {
    return {
      ok: false,
      backend: info.backend || 'none',
      code: null,
      error: 'macos-headless',
      timeout: false,
      unsupported: true,
      stderrTail: '',
    }
  }
  if (!info.available || info.backend === 'none') {
    return {
      ok: false,
      backend: 'none',
      code: null,
      error: 'macos-backend-unavailable',
      timeout: false,
      unsupported: true,
      stderrTail: '',
    }
  }

  const safeTitle = sanitizeText(title, MAX_TITLE_LEN)
  const safeBody = sanitizeText(body, MAX_BODY_LEN)
  const safeSubtitle = sanitizeText(subtitle, MAX_SUBTITLE_LEN)
  const safeGroup = sanitizeText(group, MAX_GROUP_LEN) || DEFAULT_SOUND_GROUP
  const safeSound = normalizeDeliverSound(soundName)
  const safeClickUrl = typeof clickUrl === 'string' && CLICK_URL_RE.test(clickUrl) ? clickUrl : ''
  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const limitMs = positiveTimeout(timeoutMs, 8000)

  if (info.backend === 'terminal-notifier') {
    const args = ['-title', safeTitle, '-message', safeBody, '-group', safeGroup]
    if (safeSubtitle) args.push('-subtitle', safeSubtitle)
    if (safeSound) args.push('-sound', safeSound)
    if (safeClickUrl) args.push('-open', safeClickUrl)
    const run = await runChild(doSpawn, 'terminal-notifier', args, { env: safeEnv, timeoutMs: limitMs })
    return interpretDeliveryRun(run, 'terminal-notifier')
  }

  const args = ['-e', APPLESCRIPT_DISPLAY, '--', safeTitle, safeBody, safeSubtitle, safeSound]
  const run = await runChild(doSpawn, 'osascript', args, { env: safeEnv, timeoutMs: limitMs })
  return interpretDeliveryRun(run, 'osascript')
}

/**
 * Play a validated local audio file with afplay. Volume 0 skips playback.
 */
export async function playMacosAudio({
  audioFile = '',
  soundVolume = 100,
  env = process.env,
  spawnFn,
  whichFn,
  statFn,
  timeoutMs = 15000,
} = {}) {
  const check = validateMacosAudioPath(audioFile, { statFn })
  if (!check.ok) {
    return {
      ok: false,
      skipped: false,
      backend: 'none',
      code: null,
      error: check.error || 'invalid-audio-path',
      timeout: false,
      unsupported: false,
    }
  }

  const volume = clampVolume(soundVolume)
  if (volume === 0) return { ok: true, skipped: true }

  const safeEnv = env && typeof env === 'object' ? env : {}
  const info = detectMacosEnv({ env: safeEnv, whichFn })
  if (info.headless) {
    return {
      ok: false,
      skipped: false,
      backend: 'none',
      code: null,
      error: 'macos-headless',
      timeout: false,
      unsupported: true,
    }
  }
  if (!info.hasAfplay || info.audioBackend !== 'afplay') {
    return {
      ok: false,
      skipped: false,
      backend: 'none',
      code: null,
      error: 'macos-audio-unavailable',
      timeout: false,
      unsupported: true,
    }
  }

  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const args = ['-v', (volume / 100).toFixed(2), '--', check.path]
  const run = await runChild(doSpawn, 'afplay', args, {
    env: safeEnv,
    timeoutMs: positiveTimeout(timeoutMs, 15000),
  })
  if (run.timeout) {
    return {
      ok: false,
      skipped: false,
      backend: 'afplay',
      code: null,
      error: 'timeout',
      timeout: true,
      unsupported: false,
      stderrTail: run.stderrTail || '',
    }
  }
  if (run.error || run.code !== 0) {
    return {
      ok: false,
      skipped: false,
      backend: 'afplay',
      code: typeof run.code === 'number' ? run.code : null,
      error: run.error || String(run.stderrTail || '').trim().slice(0, 240) || `exit-${run.code === null ? 'null' : run.code}`,
      timeout: false,
      unsupported: false,
      stderrTail: run.stderrTail || '',
    }
  }
  return {
    ok: true,
    skipped: false,
    backend: 'afplay',
    code: 0,
    error: '',
    timeout: false,
    unsupported: false,
    stderrTail: run.stderrTail || '',
  }
}

/**
 * Preview a macOS system sound by name. Maps Windows sound enum values and
 * native macOS system sounds, resolves the file under /System/Library/Sounds,
 * and delegates playback to afplay via playMacosAudio.
 */
export async function previewMacosSound({
  soundName = '',
  soundVolume = 100,
  env = process.env,
  spawnFn,
  whichFn,
  fsExistsFn,
  statFn,
  timeoutMs = 8000,
} = {}) {
  if (!soundName || String(soundName).trim().toLowerCase() === 'none') {
    return { ok: true, skipped: true, backend: 'none', name: '', error: '' }
  }
  if (clampVolume(soundVolume) === 0) {
    return { ok: true, skipped: true, backend: 'none', name: mapSoundToMacosName(soundName), error: '' }
  }
  const resolved = resolveMacosSoundPath(soundName, { fsExistsFn })
  if (!resolved.ok) {
    return {
      ok: false,
      skipped: false,
      backend: 'none',
      name: resolved.name,
      error: resolved.error,
      unsupported: false,
    }
  }
  const played = await playMacosAudio({
    audioFile: resolved.path,
    soundVolume,
    env,
    spawnFn,
    whichFn,
    statFn,
    timeoutMs,
  })
  return { ...played, name: resolved.name }
}

/**
 * Parse `say -v '?'` stdout into [{ name, lang }]. Pure; never throws.
 * Filters names through the safe voice allowlist, dedupes by name in order,
 * and caps the number of voices.
 */
export function parseSayVoicesOutput(stdout, { maxVoices = 200 } = {}) {
  if (typeof stdout !== 'string' || !stdout) return []
  const capNum = Number(maxVoices)
  const cap = Number.isFinite(capNum) && capNum >= 0 ? Math.floor(capNum) : 200
  if (cap === 0) return []
  const voices = []
  const seen = new Set()
  for (const rawLine of stdout.split(/\r?\n/)) {
    if (voices.length >= cap) break
    const line = rawLine.replace(/^\uFEFF/, '')
    const match = SAY_VOICE_LINE_RE.exec(line)
    if (!match) continue
    const name = match[1].trim()
    if (!name || !VOICE_RE.test(name)) continue
    if (ANY_CONTROL_RE.test(name)) continue
    const lang = match[2]
    if (seen.has(name)) continue
    seen.add(name)
    voices.push({ name, lang })
  }
  return voices
}

/**
 * Enumerate installed macOS `say` voices via `say -v '?'` (argv-only,
 * shell:false, hard timeout). Injectable whichFn/spawnFn for cross-OS tests.
 */
export async function listMacosVoices({
  env = process.env,
  spawnFn,
  whichFn,
  timeoutMs = 4000,
} = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const info = detectMacosEnv({ env: safeEnv, whichFn })
  if (info.headless || !info.hasSay || info.ttsBackend !== 'say') {
    return {
      ok: false,
      voices: [],
      backend: 'none',
      error: info.headless ? 'macos-headless' : 'macos-tts-unavailable',
      unsupported: true,
    }
  }
  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const run = await runChild(doSpawn, 'say', ['-v', '?'], {
    env: safeEnv,
    timeoutMs: positiveTimeout(timeoutMs, 4000),
  })
  if (run.timeout) {
    return {
      ok: false,
      voices: [],
      backend: 'say',
      error: 'timeout',
      timeout: true,
      unsupported: false,
    }
  }
  if (run.error || run.code !== 0) {
    return {
      ok: false,
      voices: [],
      backend: 'say',
      error: run.error || String(run.stderrTail || '').trim().slice(0, 240) || `exit-${run.code === null ? 'null' : run.code}`,
      timeout: false,
      unsupported: false,
    }
  }
  return {
    ok: true,
    voices: parseSayVoicesOutput(run.stdout),
    backend: 'say',
    error: '',
    timeout: false,
    unsupported: false,
  }
}

/**
 * Speak text through macOS `say` with argv-only input (no shell).
 */
export async function speakMacosText({
  text = '',
  voice = '',
  rate = 0,
  env = process.env,
  spawnFn,
  whichFn,
  timeoutMs = 15000,
} = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const safeText = sanitizeText(text, MAX_TEXT_LEN)
  const info = detectMacosEnv({ env: safeEnv, whichFn })

  if (info.headless) {
    return {
      ok: false,
      skipped: false,
      backend: 'none',
      code: null,
      error: 'macos-headless',
      timeout: false,
      unsupported: true,
    }
  }
  if (!info.hasSay || info.ttsBackend !== 'say') {
    return {
      ok: false,
      skipped: false,
      backend: 'none',
      code: null,
      error: 'macos-tts-unavailable',
      timeout: false,
      unsupported: true,
    }
  }
  if (!safeText) {
    return {
      ok: true,
      skipped: true,
      backend: 'say',
      code: 0,
      error: '',
      timeout: false,
      unsupported: false,
    }
  }

  const args = []
  if (typeof voice === 'string' && VOICE_RE.test(voice)) args.push('-v', voice)
  const r = Number(rate)
  if (Number.isFinite(r) && r > 0) {
    const clamped = Math.min(400, Math.max(80, Math.round(r)))
    args.push('-r', String(clamped))
  }
  args.push('--', safeText)

  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const run = await runChild(doSpawn, 'say', args, {
    env: safeEnv,
    timeoutMs: positiveTimeout(timeoutMs, 15000),
  })
  if (run.timeout) {
    return {
      ok: false,
      skipped: false,
      backend: 'say',
      code: null,
      error: 'timeout',
      timeout: true,
      unsupported: false,
      stderrTail: run.stderrTail || '',
    }
  }
  if (run.error || run.code !== 0) {
    return {
      ok: false,
      skipped: false,
      backend: 'say',
      code: typeof run.code === 'number' ? run.code : null,
      error: run.error || String(run.stderrTail || '').trim().slice(0, 240) || `exit-${run.code === null ? 'null' : run.code}`,
      timeout: false,
      unsupported: false,
      stderrTail: run.stderrTail || '',
    }
  }
  return {
    ok: true,
    skipped: false,
    backend: 'say',
    code: 0,
    error: '',
    timeout: false,
    unsupported: false,
    stderrTail: run.stderrTail || '',
  }
}

/**
 * Show the native macOS audio file picker through osascript + choose file.
 * Prompt text is passed via argv; user cancel is reported cleanly.
 */
export async function pickMacosAudioFile({
  prompt = 'Select an audio file',
  env = process.env,
  spawnFn,
  whichFn,
  timeoutMs = 60000,
} = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const info = detectMacosEnv({ env: safeEnv, whichFn })
  if (info.headless || !info.hasOsascript) {
    return { ok: false, unsupported: true, error: 'macos-picker-unavailable' }
  }

  const safePrompt = sanitizeText(prompt, MAX_PROMPT_LEN) || 'Select an audio file'
  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const run = await runChild(doSpawn, 'osascript', ['-e', APPLESCRIPT_PICK, '--', safePrompt], {
    env: safeEnv,
    timeoutMs: positiveTimeout(timeoutMs, 60000),
  })

  if (run.timeout) {
    return { ok: false, unsupported: false, cancelled: false, path: '', error: 'timeout', timeout: true }
  }
  const stderr = String(run.stderrTail || '')
  if (/-128/.test(stderr) || /user cancel(?:l)?ed/i.test(stderr)) {
    return { ok: true, cancelled: true, path: '' }
  }
  if (run.error) {
    return { ok: false, unsupported: false, cancelled: false, path: '', error: run.error }
  }
  if (run.code !== 0) {
    return {
      ok: false,
      unsupported: false,
      cancelled: false,
      path: '',
      error: stderr.trim().slice(0, 240) || `exit-${run.code === null ? 'null' : run.code}`,
      code: typeof run.code === 'number' ? run.code : null,
    }
  }
  const picked = String(run.stdout || '').trim()
  if (!picked) {
    return { ok: false, unsupported: false, cancelled: false, path: '', error: 'picker-empty-output' }
  }
  return { ok: true, unsupported: false, cancelled: false, path: picked, backend: 'osascript' }
}

/**
 * Probe macOS Do Not Disturb state. Strictly fail-open:
 * first reads the Focus assertion DB, then falls back to `defaults`;
 * any error or TCC denial returns { active: false, unknown: true, source: 'none' }.
 */
export async function probeMacosDnd({ env = process.env, fsReadFn, spawnFn, whichFn, timeoutMs = 3000 } = {}) {
  const at = Date.now()
  const fail = () => ({ active: false, unknown: true, source: 'none' })
  const safeEnv = env && typeof env === 'object' ? env : {}

  const dbPath = focusDbPath(safeEnv)
  if (dbPath) {
    try {
      const read = typeof fsReadFn === 'function' ? fsReadFn : readFileSync
      const raw = read(dbPath, 'utf8')
      const parsed = JSON.parse(String(raw))
      if (parsed && Array.isArray(parsed.data)) {
        let active = false
        for (const entry of parsed.data) {
          const records = entry && Array.isArray(entry.storeAssertionRecords) ? entry.storeAssertionRecords : []
          if (records.length > 0) {
            active = true
            break
          }
        }
        return { ok: true, active, unknown: false, source: 'focus-db', error: null, at }
      }
    } catch {
      /* unreadable / TCC denied / ENOENT / malformed: fall back to defaults */
    }
  }

  try {
    if (typeof whichFn === 'function' && typeof spawnFn !== 'function' && !safeHas(whichFn, 'defaults')) return fail()
    const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
    const run = await runChild(doSpawn, 'defaults', ['-currentHost', 'read', 'com.apple.notificationcenterui', 'doNotDisturb'], {
      env: safeEnv,
      timeoutMs: positiveTimeout(timeoutMs, 3000),
    })
    if (run.timeout || run.error || run.code !== 0) return fail()
    const out = String(run.stdout || '').trim().replace(/^['"]|['"]$/g, '')
    if (out === '1') return { ok: true, active: true, unknown: false, source: 'defaults', error: null, at }
    if (out === '0') return { ok: true, active: false, unknown: false, source: 'defaults', error: null, at }
    return fail()
  } catch {
    return fail()
  }
}
