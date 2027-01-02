// origin: lead/deepseek-v4.1-flash | 2026-12-25T16:00:00+08:00 | macOS native notification/audio/TTS/picker/DND backend (zero deps, injectable for deterministic tests)

import { execFile as nodeExecFile, spawn as nodeSpawn } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'

export const MACOS_NOTIFICATIONS_SETTINGS_URL = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'
export const MACOS_BREW_TERMINAL_NOTIFIER_CMD = 'brew install terminal-notifier'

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

export const MACOS_AUDIO_EXTENSIONS = Object.freeze([
  '.wav', '.mp3', '.m4a', '.wma', '.aac', '.flac', '.ogg', '.opus',
])

export const MACOS_DSH_BUNDLE_IDS = Object.freeze([
  'com.deepseek.dsh',
  'ai.deepseek.dsh.desktop',
])

export const MACOS_DSH_APP_NAMES = Object.freeze([
  'deepseek harness',
  'deepseek harness desktop',
  'dsh',
])

const AUDIO_EXT_RE = /\.(?:wav|mp3|m4a|wma|aac|flac|ogg|opus)$/i
const SYSTEM_SOUND_EXT_RE = /\.aiff$/i
const SOUND_NAME_RE = /^[A-Za-z0-9 _.-]{1,40}$/
const VOICE_RE = /^(?!-)[\p{L}\p{M}\p{N} ._()+-]{1,100}$/u
const TN_LEADING_SPECIAL_RE = /^[-[{(]/
const DSH_OPEN_URL_RE = /^dsh:\/\/open(?:[/?#]|$)/i
const APPLE_EPOCH_OFFSET_SEC = 978307200
const SAY_VOICE_LINE_RE = /^(.+?)\s+([a-z]{2,3}[_-][A-Za-z0-9]{2,4})\s+#/
const CLICK_URL_RE = /^(?:dsh|dshnotify):\/\/[^\s\x00-\x1f\x7f\\"'<>]{1,512}$/
const BUNDLE_ID_RE = /^[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)+$/
const MAX_BUNDLE_ID_LEN = 155
const LSAPPINFO_ASN_RE = /^[A-Za-z0-9:._-]{1,128}$/
const CONTROL_RE = /[\x00-\x1f\x7f]/g
const ANY_CONTROL_RE = /[\x00-\x1f\x7f]/
const GUI_DENIED_RE = /-10810|No user interaction allowed|window server|Connection invalid/i
const TCC_DENIED_RE = /(?:^|[^0-9])-1743(?![0-9])|not authori[sz]ed|errAEEventNotPermitted|assistive access/i
const PICKER_CANCEL_RE = /(?:^|[^0-9])-128(?![0-9])|user cancel(?:l)?ed/i
const DND_UNKNOWN_REASONS = new Set(['tcc-denied', 'not-found', 'parse-error', 'unsupported'])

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
  '  return POSIX path of (choose file of type {"public.audio", "org.xiph.ogg-audio", "org.xiph.opus"} with prompt (item 1 of argv))',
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

const GROUP_TOKEN_RE = /[^A-Za-z0-9_.-]/g

function sanitizeGroupToken(str, maxLen) {
  if (str === undefined || str === null) return ''
  const clean = String(str).replace(CONTROL_RE, '').replace(GROUP_TOKEN_RE, '')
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

function homeDir(env) {
  let home = ''
  try {
    home = String((env && env.HOME) || homedir() || '')
  } catch {
    home = ''
  }
  return home.replace(/[\\/]+$/, '')
}

function focusDbPath(env) {
  const home = homeDir(env)
  if (!home) return ''
  return home + '/Library/DoNotDisturb/DB/Assertions.json'
}

function modeConfigsDbPath(env) {
  const home = homeDir(env)
  if (!home) return ''
  return home + '/Library/DoNotDisturb/DB/ModeConfigurations.json'
}

/** Validate a macOS bundle identifier for `terminal-notifier -activate` (argv only). */
export function isValidBundleId(value) {
  if (typeof value !== 'string') return false
  if (!value || value.length > MAX_BUNDLE_ID_LEN) return false
  if (ANY_CONTROL_RE.test(value) || /\s/.test(value)) return false
  return BUNDLE_ID_RE.test(value)
}

/** Validate a click-through URL for `terminal-notifier -open` (dsh:// / dshnotify:// only). */
export function isValidMacosClickUrl(value) {
  if (typeof value !== 'string' || !value) return false
  if (value.length > 512 || ANY_CONTROL_RE.test(value)) return false
  if (!CLICK_URL_RE.test(value)) return false
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'dsh:' && parsed.protocol !== 'dshnotify:') return false
    if (parsed.username || parsed.password) return false
    return true
  } catch {
    return false
  }
}

function clickCapabilityFor(backend) {
  if (backend === 'terminal-notifier') return 'terminal-notifier'
  if (backend === 'osascript') return 'osascript-no-click'
  return 'none'
}

/** Clamp a TTS multiplier to 0.5..2.0 (default 1.0). */
export function normalizeTtsRate(value) {
  if (value === undefined || value === null || value === '') return 1
  const n = Number(value)
  if (!Number.isFinite(n)) return 1
  if (n < 0.5) return 0.5
  if (n > 2) return 2
  return n
}

/** Map a TTS multiplier to `say -r` words-per-minute (80..400, default multiplier 1.0 => 180). */
export function ttsRateToWpm(value) {
  const wpm = Math.round(normalizeTtsRate(value) * 180)
  return Math.min(400, Math.max(80, wpm))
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
 * Resolve a macOS binary name to an absolute path by searching STANDARD_BIN_DIRS
 * (including Apple Silicon Homebrew `/opt/homebrew/bin`) + `env.PATH`.
 * Keeps bare `name` only when an injected test mock `whichFn` returns boolean `true`.
 */
export function resolveMacosBin(name, env = process.env, whichFn, fsExistsFn) {
  if (typeof name !== 'string' || !name) return null
  const safeEnv = env && typeof env === 'object' ? env : {}
  if (typeof whichFn === 'function') {
    const found = safeCall(() => whichFn(name), null)
    if (typeof found === 'string' && found.trim()) return found.trim()
    if (found === true) return name
    return null
  }
  return defaultWhich(safeEnv, fsExistsFn)(name)
}

/**
 * Escape leading `-`, `[`, `{`, `(` with `\` for `terminal-notifier` string arguments
 * so NSUserDefaults never misparses message text as CLI flags.
 */
export function escapeTerminalNotifierArg(str) {
  if (typeof str !== 'string' || !str) return ''
  return TN_LEADING_SPECIAL_RE.test(str) ? '\\' + str : str
}

function resolveMacosActivateBundleId(safeEnv) {
  const candidates = [
    safeEnv.DSH_NOTIFICATION_MACOS_BUNDLE_ID,
    safeEnv.__CFBundleIdentifier,
    MACOS_DSH_BUNDLE_IDS[0],
  ]
  for (const candidate of candidates) {
    if (isValidBundleId(candidate)) return candidate
  }
  return ''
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
      // F-12：瞬时超时（如锁屏/WindowServer 过渡）只回退本次投递，不视为永久不可用
      transient: true,
      stderrTail: run.stderrTail || '',
    }
  }
  if (run.error || run.code !== 0) {
    const err = run.error || String(run.stderrTail || '').trim().slice(0, 240) || `exit-${run.code === null ? 'null' : run.code}`
    const guiDenied = GUI_DENIED_RE.test(err) || GUI_DENIED_RE.test(String(run.stderrTail || '')) || GUI_DENIED_RE.test(String(run.error || ''))
    return {
      ok: false,
      backend,
      code: typeof run.code === 'number' ? run.code : null,
      error: err,
      timeout: false,
      // 保持既有契约：GUI 拒绝仍标 unsupported（macos-notify.test 兼容）；
      // 额外标 transient 让 Host 只回退本次投递，不把 activeChannel 永久锁死为 web。
      unsupported: guiDenied,
      ...(guiDenied ? { transient: true } : {}),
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
    clickCapability: clickCapabilityFor(backend),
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
export function validateMacosAudioPath(filePath, { statFn, allowSystemSound = false } = {}) {
  const fail = (error) => ({ ok: false, path: typeof filePath === 'string' ? filePath : '', error })
  if (typeof filePath !== 'string') return fail('invalid-type')
  if (filePath.length === 0) return fail('empty-path')
  if (filePath.length > MAX_AUDIO_PATH_LEN) return fail('path-too-long')
  if (ANY_CONTROL_RE.test(filePath)) return fail('control-chars')
  if (!filePath.startsWith('/')) return fail('not-absolute')
  if (filePath.includes('://')) return fail('url-not-allowed')
  if (filePath.split('/').includes('..')) return fail('path-traversal')
  const supported = AUDIO_EXT_RE.test(filePath) || (allowSystemSound === true && SYSTEM_SOUND_EXT_RE.test(filePath))
  if (!supported) return fail('unsupported-extension')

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
  activateBundleId = '',
  activate = '',
  bundleId = '',
  env = process.env,
  spawnFn,
  whichFn,
  fsExistsFn,
  timeoutMs = 8000,
} = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const info = detectMacosEnv({ env: safeEnv, whichFn, fsExistsFn })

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
  const safeGroupBase = sanitizeGroupToken(group, MAX_GROUP_LEN) || DEFAULT_SOUND_GROUP
  const safeTag = sanitizeGroupToken(tag, MAX_GROUP_LEN)
  let safeGroup = safeGroupBase
  if (safeTag) {
    // 把 tag 拼进 -group，避免同一 group 下跨会话通知互相顶掉（terminal-notifier 同 group 只保留一条）。
    const maxTagLen = MAX_GROUP_LEN - safeGroupBase.length - 1
    if (maxTagLen > 0) safeGroup = safeGroupBase + ':' + safeTag.slice(0, maxTagLen)
  }
  const safeSound = normalizeDeliverSound(soundName)
  const safeClickUrl = isValidMacosClickUrl(clickUrl) ? clickUrl : ''
  const isDshOpenUrl = Boolean(safeClickUrl && DSH_OPEN_URL_RE.test(safeClickUrl))
  const rawActivate = activateBundleId !== undefined && activateBundleId !== null && activateBundleId !== ''
    ? activateBundleId
    : (activate !== undefined && activate !== null && activate !== '' ? activate : bundleId)
  let safeBundleId = ''
  if (rawActivate === true) {
    safeBundleId = resolveMacosActivateBundleId(safeEnv)
  } else if (rawActivate !== undefined && rawActivate !== null && rawActivate !== '' && rawActivate !== false) {
    if (isValidBundleId(rawActivate)) safeBundleId = rawActivate
  } else if (safeClickUrl && !isDshOpenUrl) {
    safeBundleId = resolveMacosActivateBundleId(safeEnv)
  }
  // Avoid passing conflicting -open and -activate simultaneously when dsh://open already activates DSH.
  if (isDshOpenUrl) safeBundleId = ''

  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const limitMs = positiveTimeout(timeoutMs, 8000)

  if (info.backend === 'terminal-notifier') {
    const tnTitle = escapeTerminalNotifierArg(safeTitle)
    const tnBody = escapeTerminalNotifierArg(safeBody)
    const tnSubtitle = escapeTerminalNotifierArg(safeSubtitle)
    const args = ['-title', tnTitle, '-message', tnBody, '-group', safeGroup]
    if (tnSubtitle) args.push('-subtitle', tnSubtitle)
    if (safeSound) args.push('-sound', safeSound)
    if (safeClickUrl) args.push('-open', safeClickUrl)
    if (safeBundleId) args.push('-activate', safeBundleId)
    const tnBin = resolveMacosBin('terminal-notifier', safeEnv, whichFn, fsExistsFn) || 'terminal-notifier'
    const run = await runChild(doSpawn, tnBin, args, { env: safeEnv, timeoutMs: limitMs })
    const primary = interpretDeliveryRun(run, 'terminal-notifier')
    if (primary.ok) return primary

    const errBlob = `${run.error || ''} ${run.stderrTail || ''}`
    const isSpawnPermOrMissing = /\b(?:ENOENT|EACCES)\b/i.test(errBlob)
    const isNonZeroExit = !run.timeout && typeof run.code === 'number' && run.code !== 0
    if ((isSpawnPermOrMissing || isNonZeroExit) && info.hasOsascript) {
      const osaBin = resolveMacosBin('osascript', safeEnv, whichFn, fsExistsFn) || '/usr/bin/osascript'
      const osaArgs = ['-e', APPLESCRIPT_DISPLAY, '--', safeTitle, safeBody, safeSubtitle, safeSound]
      const osaRun = await runChild(doSpawn, osaBin, osaArgs, { env: safeEnv, timeoutMs: limitMs })
      const fallbackRes = interpretDeliveryRun(osaRun, 'osascript')
      const fallbackReason = isSpawnPermOrMissing
        ? `terminal-notifier-spawn-failed:${primary.error || 'enoent-or-eacces'}`
        : `terminal-notifier-exit-${run.code}:${primary.error || 'failed'}`
      return {
        ...fallbackRes,
        fallbackFrom: 'terminal-notifier',
        fallbackReason,
      }
    }
    return primary
  }

  const osaBin = resolveMacosBin('osascript', safeEnv, whichFn, fsExistsFn) || '/usr/bin/osascript'
  const args = ['-e', APPLESCRIPT_DISPLAY, '--', safeTitle, safeBody, safeSubtitle, safeSound]
  const run = await runChild(doSpawn, osaBin, args, { env: safeEnv, timeoutMs: limitMs })
  return interpretDeliveryRun(run, 'osascript')
}

/**
 * Play a validated local audio file with afplay. Volume 0 skips playback.
 */
export async function playMacosAudio({
  audioFile = '',
  soundVolume = 100,
  allowSystemSound = false,
  env = process.env,
  spawnFn,
  whichFn,
  fsExistsFn,
  statFn,
  timeoutMs = 15000,
} = {}) {
  const check = validateMacosAudioPath(audioFile, { statFn, allowSystemSound })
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
  const info = detectMacosEnv({ env: safeEnv, whichFn, fsExistsFn })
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
  const afplayBin = resolveMacosBin('afplay', safeEnv, whichFn, fsExistsFn) || 'afplay'
  const args = ['-v', (volume / 100).toFixed(2), '--', check.path]
  const run = await runChild(doSpawn, afplayBin, args, {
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
    allowSystemSound: true,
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
  fsExistsFn,
  timeoutMs = 4000,
} = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const info = detectMacosEnv({ env: safeEnv, whichFn, fsExistsFn })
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
  const sayBin = resolveMacosBin('say', safeEnv, whichFn, fsExistsFn) || 'say'
  const run = await runChild(doSpawn, sayBin, ['-v', '?'], {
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
  ttsRate,
  env = process.env,
  spawnFn,
  whichFn,
  fsExistsFn,
  timeoutMs = 15000,
} = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const safeText = sanitizeText(text, MAX_TEXT_LEN)
  const info = detectMacosEnv({ env: safeEnv, whichFn, fsExistsFn })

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
  const hasExplicitRate = rate !== undefined && rate !== null && rate !== '' && Number.isFinite(r) && r > 0
  if (hasExplicitRate) {
    // Explicit words-per-minute wins for backwards compatibility with existing callers.
    const clamped = Math.min(400, Math.max(80, Math.round(r)))
    args.push('-r', String(clamped))
  } else if (ttsRate !== undefined && ttsRate !== null && ttsRate !== '') {
    args.push('-r', String(ttsRateToWpm(ttsRate)))
  }
  args.push('--', safeText)

  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const sayBin = resolveMacosBin('say', safeEnv, whichFn, fsExistsFn) || 'say'
  const run = await runChild(doSpawn, sayBin, args, {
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

function classifyPickerErrorText(text) {
  const s = String(text || '')
  if (TCC_DENIED_RE.test(s)) return 'tcc-denied'
  if (PICKER_CANCEL_RE.test(s)) return 'cancelled'
  if (/timeout|timed out/i.test(s)) return 'timeout'
  if (/unsupported|not available|headless|no user interaction allowed/i.test(s) || GUI_DENIED_RE.test(s)) return 'unsupported'
  return 'error'
}

/**
 * Classify an osascript `choose file` failure into
 * 'cancelled' | 'tcc-denied' | 'timeout' | 'unsupported' | 'error'.
 */
export function classifyPickerError(input) {
  try {
    if (input && typeof input === 'object') {
      if (input.timeout === true) return 'timeout'
      const code = typeof input.code === 'number' ? input.code : null
      if (code === -1743) return 'tcc-denied'
      if (code === -128) return 'cancelled'
      const text = [input.stderrTail, input.stderr, input.error, input.message]
        .filter((v) => v !== undefined && v !== null && v !== '')
        .join(' ')
      if (text) return classifyPickerErrorText(text)
      if (input.unsupported === true) return 'unsupported'
      return 'error'
    }
    return classifyPickerErrorText(input)
  } catch {
    return 'error'
  }
}

/**
 * Show the native macOS audio file picker through osascript + choose file.
 * Prompt text is passed via argv; user cancel and TCC denials are classified.
 */
export async function pickMacosAudioFile({
  prompt = 'Select an audio file',
  env = process.env,
  spawnFn,
  whichFn,
  fsExistsFn,
  timeoutMs = 60000,
} = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const info = detectMacosEnv({ env: safeEnv, whichFn, fsExistsFn })
  if (info.headless || !info.hasOsascript) {
    return { ok: false, unsupported: true, error: 'macos-picker-unavailable', errorKind: 'unsupported' }
  }

  const safePrompt = sanitizeText(prompt, MAX_PROMPT_LEN) || 'Select an audio file'
  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const osaBin = resolveMacosBin('osascript', safeEnv, whichFn, fsExistsFn) || 'osascript'
  const run = await runChild(doSpawn, osaBin, ['-e', APPLESCRIPT_PICK, '--', safePrompt], {
    env: safeEnv,
    timeoutMs: positiveTimeout(timeoutMs, 60000),
  })

  if (run.timeout) {
    return { ok: false, unsupported: false, cancelled: false, path: '', error: 'timeout', timeout: true, errorKind: 'timeout' }
  }
  const stderr = String(run.stderrTail || '')
  if (PICKER_CANCEL_RE.test(stderr)) {
    return { ok: true, cancelled: true, path: '', errorKind: 'cancelled' }
  }
  if (run.error) {
    const errorKind = classifyPickerError(run.error)
    return { ok: false, unsupported: errorKind === 'unsupported', cancelled: false, path: '', error: run.error, errorKind }
  }
  if (run.code !== 0) {
    const errorKind = classifyPickerError(stderr)
    if (errorKind === 'cancelled') {
      return { ok: true, cancelled: true, path: '', errorKind: 'cancelled' }
    }
    return {
      ok: false,
      unsupported: errorKind === 'unsupported',
      cancelled: false,
      path: '',
      error: stderr.trim().slice(0, 240) || `exit-${run.code === null ? 'null' : run.code}`,
      code: typeof run.code === 'number' ? run.code : null,
      errorKind,
    }
  }
  const picked = String(run.stdout || '').trim()
  if (!picked) {
    return { ok: false, unsupported: false, cancelled: false, path: '', error: 'picker-empty-output', errorKind: 'error' }
  }
  return { ok: true, unsupported: false, cancelled: false, path: picked, backend: 'osascript', errorKind: null }
}

function classifyDndFsError(err) {
  const code = err && err.code ? String(err.code).toUpperCase() : ''
  const msg = String((err && err.message) || err || '')
  if (code === 'EACCES' || code === 'EPERM' || /operation not permitted|permission denied|not permitted/i.test(msg)) {
    return 'tcc-denied'
  }
  if (code === 'ENOENT' || /no such file|file not found/i.test(msg)) return 'not-found'
  return 'unsupported'
}

function safeDndReason(reason) {
  return DND_UNKNOWN_REASONS.has(reason) ? reason : 'unsupported'
}

function readDndJson(read, filePath) {
  let raw
  try {
    raw = read(filePath, 'utf8')
  } catch (err) {
    return { ok: false, parsed: null, reason: classifyDndFsError(err) }
  }
  try {
    return { ok: true, parsed: JSON.parse(String(raw)), reason: null }
  } catch {
    return { ok: false, parsed: null, reason: 'parse-error' }
  }
}

function isValidModeConfigsShape(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
  if (!Array.isArray(parsed.data)) return false
  if (parsed.data.length === 0) return true
  return parsed.data.some((entry) => entry && typeof entry === 'object' && !Array.isArray(entry))
}

function knownDndResult(active, source, at) {
  return {
    ok: true,
    active,
    unknown: false,
    source,
    reason: null,
    dndUnknownReason: null,
    error: null,
    at,
  }
}

function unknownDndResult(reason, at) {
  const safeReason = safeDndReason(reason || 'unsupported')
  return {
    ok: false,
    active: null,
    unknown: true,
    source: 'none',
    reason: safeReason,
    dndUnknownReason: safeReason,
    error: safeReason,
    at,
  }
}

function toEpochMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value > 1e12) return value
    if (value > 1e9) return value * 1000
    if (value > 0) return (value + APPLE_EPOCH_OFFSET_SEC) * 1000
    return null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) return toEpochMs(Number(trimmed))
    const parsed = Date.parse(trimmed)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function isAssertionRecordExpired(record, nowMs) {
  if (!record || typeof record !== 'object') return true
  const details = record.assertionDetails && typeof record.assertionDetails === 'object'
    ? record.assertionDetails
    : record
  const lifetime = details.assertionDetailsLifetime
  if (!lifetime || typeof lifetime !== 'object') return false
  const candidates = [
    lifetime.endDate,
    lifetime.expirationDate,
    lifetime.expiresAt,
    lifetime.dateInterval && lifetime.dateInterval.endDate,
    lifetime.assertionDetailsDateInterval && lifetime.assertionDetailsDateInterval.endDate,
  ]
  for (const raw of candidates) {
    const endMs = toEpochMs(raw)
    if (endMs !== null && endMs <= nowMs) return true
  }
  return false
}

/**
 * Probe macOS Do Not Disturb / Focus state. Strictly fail-open and read-only:
 * 1. Reads the Focus assertion DB (distinguishes TCC denial, missing file, malformed JSON,
 *    and ignores expired assertionDetailsLifetime records).
 * 2. On TCC denial (EPERM/EACCES), returns tcc-denied immediately without falling through
 *    to the obsolete Big Sur `defaults` key.
 * 3. Safely attempts a read-only ModeConfigurations.json fallback for diagnostics
 *    (it does NOT infer live active state; scheduled Focus remains unknown).
 * 4. Falls back to read-only `defaults` where available.
 * Never writes files and never opens dialogs. Unknown always returns active: null.
 */
export async function probeMacosDnd({
  env = process.env,
  fsReadFn,
  fsExistsFn,
  spawnFn,
  whichFn,
  nowFn,
  timeoutMs = 3000,
} = {}) {
  const at = typeof nowFn === 'function' ? safeCall(() => Number(nowFn()), Date.now()) : Date.now()
  const nowMs = Number.isFinite(at) ? at : Date.now()
  const safeEnv = env && typeof env === 'object' ? env : {}
  const read = typeof fsReadFn === 'function' ? fsReadFn : readFileSync
  let lastReason = null

  const dbPath = focusDbPath(safeEnv)
  if (dbPath) {
    const res = readDndJson(read, dbPath)
    if (res.ok) {
      const parsed = res.parsed
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.data)) {
        let active = false
        for (const entry of parsed.data) {
          const records = entry && Array.isArray(entry.storeAssertionRecords) ? entry.storeAssertionRecords : []
          if (records.some((rec) => !isAssertionRecordExpired(rec, nowMs))) {
            active = true
            break
          }
        }
        return knownDndResult(active, 'focus-db', nowMs)
      }
      lastReason = 'parse-error'
    } else {
      lastReason = safeDndReason(res.reason)
      if (lastReason === 'tcc-denied') {
        return unknownDndResult('tcc-denied', nowMs)
      }
    }
  } else {
    lastReason = 'unsupported'
  }

  // Read-only ModeConfigurations.json fallback: only refines the unknown reason,
  // never fabricates an active/inactive result (it lists configured modes only).
  const modePath = modeConfigsDbPath(safeEnv)
  if (modePath) {
    const mc = readDndJson(read, modePath)
    if (mc.ok) {
      if (!isValidModeConfigsShape(mc.parsed) && lastReason !== 'tcc-denied' && lastReason !== 'parse-error') {
        lastReason = 'parse-error'
      }
    } else {
      const mcReason = safeDndReason(mc.reason)
      if (mcReason === 'tcc-denied') {
        return unknownDndResult('tcc-denied', nowMs)
      } else if (lastReason === null || lastReason === 'unsupported' || (lastReason === 'not-found' && mcReason === 'parse-error')) {
        lastReason = mcReason
      }
    }
  }

  const canTryDefaults = typeof spawnFn === 'function'
    || typeof whichFn !== 'function'
    || safeHas(whichFn, 'defaults')
  if (canTryDefaults) {
    try {
      const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
      const defaultsBin = resolveMacosBin('defaults', safeEnv, whichFn, fsExistsFn) || 'defaults'
      const run = await runChild(doSpawn, defaultsBin, ['-currentHost', 'read', 'com.apple.notificationcenterui', 'doNotDisturb'], {
        env: safeEnv,
        timeoutMs: positiveTimeout(timeoutMs, 3000),
      })
      if (run.timeout) {
        if (!lastReason) lastReason = 'unsupported'
      } else if (run.error) {
        const errReason = classifyDndFsError(run.error)
        if (errReason === 'tcc-denied') lastReason = 'tcc-denied'
        else if (!lastReason) lastReason = 'unsupported'
      } else if (run.code !== 0) {
        const errText = String(run.stderrTail || '')
        if (/does not exist|not found|not exist/i.test(errText)) {
          if (!lastReason) lastReason = 'not-found'
        } else if (!lastReason) {
          lastReason = 'unsupported'
        }
      } else {
        const out = String(run.stdout || '').trim().replace(/^['"]|['"]$/g, '')
        if (out === '1') return knownDndResult(true, 'defaults', nowMs)
        if (out === '0') return knownDndResult(false, 'defaults', nowMs)
        if (!lastReason) lastReason = 'parse-error'
      }
    } catch {
      if (!lastReason) lastReason = 'unsupported'
    }
  }

  return unknownDndResult(lastReason || 'unsupported', nowMs)
}

function defaultMacosRunner(spawnFn, env, timeoutMs) {
  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  return (command, args) => runChild(doSpawn, command, args, { env, timeoutMs })
}

/** Normalize an app name for DSH frontmost matching. */
export function isDshMacosAppName(name) {
  if (typeof name !== 'string') return false
  const normalized = name.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\.app$/, '')
  return MACOS_DSH_APP_NAMES.includes(normalized)
}

function parseLsappinfoName(stdout) {
  const text = String(stdout || '').replace(/\x00/g, '')
  for (const line of text.split(/\r?\n/)) {
    const m = /"(?:LSDisplayName|name|CFBundleName)"\s*=\s*"([^"]*)"/i.exec(line)
    if (m) return sanitizeText(m[1], 200)
    const m2 = /(?:LSDisplayName|name|CFBundleName)\s*[:=]\s*(.+)$/i.exec(line.trim())
    if (m2) {
      const value = sanitizeText(m2[1].replace(/^"|"$/g, ''), 200)
      if (value && !/[={}\[\]]/.test(value)) return value
    }
  }
  const trimmed = sanitizeText(text.trim().replace(/^"|"$/g, ''), 200)
  if (trimmed && !/[={}\[\]]/.test(trimmed) && !/\r|\n/.test(trimmed)) return trimmed
  return ''
}

function resultReason(result, fallback) {
  if (!result) return fallback
  if (result.timeout === true) return 'timeout'
  if (result.error) return 'error'
  if (typeof result.code === 'number' && result.code !== 0) return 'error'
  return ''
}

/**
 * Read-only, timeout-bounded, fail-open detection of the macOS frontmost app
 * using `lsappinfo front` and `lsappinfo info -only name -app <front>`.
 * Returns { isDshFront: boolean|null, appName?, reason? }. Never throws.
 * Injectable `runner(command, args, opts)` or `spawnFn` for deterministic tests.
 */
export async function probeMacosFrontmost({
  env = process.env,
  runner,
  runFn,
  spawnFn,
  whichFn,
  fsExistsFn,
  timeoutMs = 1200,
  isDshAppName,
} = {}) {
  try {
    const safeEnv = env && typeof env === 'object' ? env : {}
    const runnerFn = typeof runner === 'function' ? runner : (typeof runFn === 'function' ? runFn : null)
    const hasInjected = Boolean(runnerFn) || typeof spawnFn === 'function'
    const remoteSession = Boolean(safeEnv.SSH_CONNECTION || safeEnv.SSH_TTY || safeEnv.TMUX || safeEnv.STY || safeEnv.ZELLIJ)
    if (remoteSession) return { isDshFront: null, reason: 'unsupported' }
    if (!hasInjected && process.platform !== 'darwin') return { isDshFront: null, reason: 'unsupported' }
    if (typeof whichFn === 'function' && !runnerFn && typeof spawnFn !== 'function') {
      if (!safeHas(whichFn, 'lsappinfo')) return { isDshFront: null, reason: 'unsupported' }
    }

    const limitMs = positiveTimeout(timeoutMs, 1200)
    const run = runnerFn || defaultMacosRunner(spawnFn, safeEnv, limitMs)
    const lsappinfoBin = resolveMacosBin('lsappinfo', safeEnv, whichFn, fsExistsFn) || 'lsappinfo'

    const call = async (command, args) => {
      let timer = null
      try {
        const pending = Promise.resolve()
          .then(() => run(command, args, { env: safeEnv, timeoutMs: limitMs }))
          .catch((err) => ({ error: String((err && err.message) || err || 'error') }))
        const raced = await Promise.race([
          pending,
          new Promise((resolve) => {
            timer = setTimeout(() => resolve({ timeout: true, code: null, stdout: '', stderrTail: '' }), limitMs)
          }),
        ])
        const raw = raced
        if (typeof raw === 'string') return { code: 0, stdout: raw, stderrTail: '', error: '', timeout: false }
        if (!raw || typeof raw !== 'object') return { code: null, stdout: '', stderrTail: '', error: 'invalid-runner-result', timeout: false }
        return {
          code: typeof raw.code === 'number' ? raw.code : (raw.code === 0 ? 0 : (raw.error ? null : 0)),
          stdout: String(raw.stdout ?? raw.output ?? ''),
          stderrTail: String(raw.stderrTail ?? raw.stderr ?? ''),
          error: raw.error ? String(raw.error) : '',
          timeout: raw.timeout === true,
        }
      } finally {
        if (timer) clearTimeout(timer)
      }
    }

    const frontRun = await call(lsappinfoBin, ['front'])
    const frontReason = resultReason(frontRun, 'error')
    if (frontRun.timeout) return { isDshFront: null, reason: 'timeout' }
    if (frontReason) return { isDshFront: null, reason: frontReason }
    const front = frontRun.stdout.trim().replace(/^"|"$/g, '')
    if (!front) return { isDshFront: null, reason: 'parse-error' }
    if (ANY_CONTROL_RE.test(front) || front.startsWith('-') || !LSAPPINFO_ASN_RE.test(front)) {
      return { isDshFront: null, reason: 'parse-error' }
    }

    const infoRun = await call(lsappinfoBin, ['info', '-only', 'name', '-app', front])
    if (infoRun.timeout) return { isDshFront: null, reason: 'timeout' }
    const infoReason = resultReason(infoRun, 'error')
    if (infoReason) return { isDshFront: null, reason: infoReason }
    const appName = parseLsappinfoName(infoRun.stdout)
    if (!appName) return { isDshFront: null, reason: 'parse-error' }
    const matcher = typeof isDshAppName === 'function' ? isDshAppName : isDshMacosAppName
    let matched = false
    try {
      matched = Boolean(matcher(appName))
    } catch {
      matched = isDshMacosAppName(appName)
    }
    return { isDshFront: matched, appName }
  } catch (err) {
    return { isDshFront: null, reason: err && /timeout/i.test(String(err.message || err)) ? 'timeout' : 'error' }
  }
}

/**
 * Return a copyable Homebrew install hint for `terminal-notifier` and the
 * Sonoma/Sequoia System Settings Notifications deep-link.
 */
export function getMacosInstallHint(capsOrEnv) {
  const installed = Boolean(
    capsOrEnv &&
      typeof capsOrEnv === 'object' &&
      (capsOrEnv.hasTerminalNotifier === true || capsOrEnv.backend === 'terminal-notifier'),
  )
  if (installed) {
    return {
      recommended: false,
      command: '',
      settingsUrl: MACOS_NOTIFICATIONS_SETTINGS_URL,
      reason: '',
    }
  }
  return {
    recommended: true,
    command: MACOS_BREW_TERMINAL_NOTIFIER_CMD,
    settingsUrl: MACOS_NOTIFICATIONS_SETTINGS_URL,
    reason: 'click_focus_and_banners',
  }
}

/**
 * Open macOS System Settings -> Notifications via the allowlisted constant URL
 * (`MACOS_NOTIFICATIONS_SETTINGS_URL`). Never accepts arbitrary URL input.
 * Only runs on darwin (or injected platform === 'darwin') with `shell: false`.
 */
export async function openMacosNotificationSettings({
  execFileFn,
  platform,
  timeoutMs = 4000,
} = {}) {
  const effectivePlatform = typeof platform === 'string' && platform ? platform : process.platform
  if (effectivePlatform !== 'darwin') {
    return {
      ok: false,
      opened: false,
      unsupported: true,
      url: MACOS_NOTIFICATIONS_SETTINGS_URL,
      error: 'unsupported-platform',
    }
  }

  const limitMs = positiveTimeout(timeoutMs, 4000)
  const fn = typeof execFileFn === 'function' ? execFileFn : nodeExecFile

  return new Promise((resolve) => {
    let settled = false
    const finish = (res) => {
      if (settled) return
      settled = true
      resolve(res)
    }

    try {
      let cbCalled = false
      const cb = (err) => {
        cbCalled = true
        if (err) {
          finish({
            ok: false,
            opened: false,
            unsupported: false,
            url: MACOS_NOTIFICATIONS_SETTINGS_URL,
            error: String(err.message || err || 'open-failed'),
          })
          return
        }
        finish({
          ok: true,
          opened: true,
          unsupported: false,
          url: MACOS_NOTIFICATIONS_SETTINGS_URL,
          error: '',
        })
      }

      const ret = fn('open', [MACOS_NOTIFICATIONS_SETTINGS_URL], { shell: false, timeout: limitMs }, cb)
      if (ret && typeof ret.then === 'function') {
        ret.then(
          (val) => {
            if (cbCalled) return
            if (val && typeof val === 'object' && (val.ok === false || val.error)) {
              finish({
                ok: false,
                opened: false,
                unsupported: false,
                url: MACOS_NOTIFICATIONS_SETTINGS_URL,
                error: String(val.error || 'open-failed'),
              })
              return
            }
            finish({
              ok: true,
              opened: true,
              unsupported: false,
              url: MACOS_NOTIFICATIONS_SETTINGS_URL,
              error: '',
            })
          },
          (err) => {
            if (cbCalled) return
            finish({
              ok: false,
              opened: false,
              unsupported: false,
              url: MACOS_NOTIFICATIONS_SETTINGS_URL,
              error: String(err?.message || err || 'open-failed'),
            })
          },
        )
      } else if (fn !== nodeExecFile && fn.length < 4 && !cbCalled) {
        if (ret && typeof ret === 'object' && (ret.ok === false || ret.error)) {
          finish({
            ok: false,
            opened: false,
            unsupported: false,
            url: MACOS_NOTIFICATIONS_SETTINGS_URL,
            error: String(ret.error || 'open-failed'),
          })
        } else {
          finish({
            ok: true,
            opened: true,
            unsupported: false,
            url: MACOS_NOTIFICATIONS_SETTINGS_URL,
            error: '',
          })
        }
      }
    } catch (err) {
      finish({
        ok: false,
        opened: false,
        unsupported: false,
        url: MACOS_NOTIFICATIONS_SETTINGS_URL,
        error: String(err?.message || err || 'open-failed'),
      })
    }
  })
}

/**
 * Comprehensive read-only capability snapshot for Host `/status` and health.
 * Returns { backend, clickCapability, hasTerminalNotifier, hasOsascript, hasAfplay,
 *           hasSay, dndStatus, dndUnknownReason } plus additive non-enumerable
 *           { installHint, settingsUrl, supportsActions: false, supportsAutoDismiss: false }
 *           so legacy exact-key assertions stay 100% compatible while M1 guarantees hold.
 */
export async function probeMacosCapabilities({
  env = process.env,
  whichFn,
  fsExistsFn,
  fsReadFn,
  spawnFn,
  timeoutMs = 3000,
} = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const info = detectMacosEnv({ env: safeEnv, whichFn, fsExistsFn })
  let dnd = null
  try {
    dnd = await probeMacosDnd({ env: safeEnv, fsReadFn, spawnFn, whichFn, timeoutMs })
  } catch {
    dnd = null
  }
  const reasonRaw = dnd && (dnd.dndUnknownReason ?? dnd.reason ?? null)
  const dndUnknownReason = typeof reasonRaw === 'string' && DND_UNKNOWN_REASONS.has(reasonRaw) ? reasonRaw : null
  const dndStatus = {
    active: dnd && typeof dnd.active === 'boolean' ? dnd.active : null,
    source: dnd && typeof dnd.source === 'string' && dnd.source ? dnd.source : 'none',
    reason: dndUnknownReason,
  }
  const installHint = getMacosInstallHint(info)
  const result = {
    backend: info.backend,
    clickCapability: info.clickCapability,
    hasTerminalNotifier: info.hasTerminalNotifier,
    hasOsascript: info.hasOsascript,
    hasAfplay: info.hasAfplay,
    hasSay: info.hasSay,
    dndStatus,
    dndUnknownReason,
  }
  Object.defineProperties(result, {
    installHint: {
      value: installHint,
      enumerable: false,
      writable: true,
      configurable: true,
    },
    settingsUrl: {
      value: MACOS_NOTIFICATIONS_SETTINGS_URL,
      enumerable: false,
      writable: true,
      configurable: true,
    },
    supportsActions: {
      value: false,
      enumerable: false,
      writable: false,
      configurable: false,
    },
    supportsAutoDismiss: {
      value: false,
      enumerable: false,
      writable: false,
      configurable: false,
    },
  })
  return result
}
