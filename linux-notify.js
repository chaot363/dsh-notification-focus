// origin: lead/deepseek-v4.1-flash | 2026-12-25T14:00:00+08:00 | Linux Freedesktop notification/audio/DND backend (zero deps, injectable for deterministic tests)

import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'

const MAX_STDERR_TAIL = 16384
const MAX_STDOUT_BUFFER = 65536
const MAX_REPLACES_LRU = 200
const MAX_AUDIO_BYTES = 25 * 1024 * 1024
const MAX_AUDIO_PATH_LEN = 4096
const MAX_SPEAK_TEXT_CHARS = 500
const MAX_ACTION_KEY_LEN = 256

const AUDIO_EXT_RE = /\.(wav|mp3|ogg|oga|flac|m4a|aac)$/i
const GNOME_DESKTOP_RE = /gnome|ubuntu|cinnamon|unity/i
// NUL + ASCII controls except tab (0x09), newline (0x0a) and CR (0x0d)
const CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g
// Strict single-line strip: NUL + all C0 controls + DEL (used for TTS text / dialog prompt)
const STRICT_CONTROL_RE = /[\x00-\x1f\x7f]/g

// Does the text contain control chars (incl. tab/newline/CR) other than none at all?
const ANY_CONTROL_RE = /[\x00-\x1f\x7f]/

const AUDIO_PLAYERS = ['pw-play', 'paplay', 'ffplay', 'aplay', 'canberra-gtk-play']
const TTS_BACKENDS = ['spd-say', 'espeak-ng', 'espeak']
const PICKER_BACKENDS = ['zenity', 'kdialog']
const PICKER_AUDIO_FILTER = '*.wav *.mp3 *.ogg *.oga *.flac *.m4a *.aac'
const LANG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z]{2,4})?$/
const CLICK_URL_RE = /^(?:dsh|dshnotify):\/\/[^\s\x00-\x1f]{1,512}$/
const DEFAULT_ACTION_GVARIANT = "['default', 'Open']"

// Bounded LRU: key = `${group || 'dsh-notification'}:${tag}` -> last replaces_id (uint32)
const replacesIdCache = new Map()

function defaultWhich(env) {
  return (name) => {
    if (typeof name !== 'string' || !name) return null
    const pathVar = String(env?.PATH || '')
    if (!pathVar) return null
    const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : ['']
    for (const dir of pathVar.split(delimiter)) {
      if (!dir) continue
      for (const ext of exts) {
        const candidate = join(dir, name + ext)
        try {
          if (existsSync(candidate)) return candidate
        } catch {
          /* ignore */
        }
      }
    }
    return null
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

function safeCall(fn, fallback) {
  try {
    return fn()
  } catch {
    return fallback
  }
}

/**
 * Detect Linux session bus, notification backend, audio backend and DND source.
 * Never throws. All probes are injectable for cross-OS unit tests.
 */
export function detectLinuxEnv({ env = process.env, whichFn, fsExistsFn, getuidFn } = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const hasFile = typeof fsExistsFn === 'function' ? fsExistsFn : existsSync
  const hasBin = typeof whichFn === 'function' ? whichFn : defaultWhich(safeEnv)

  let hasSessionBus = false
  let busAddress = ''

  try {
    const addr = safeEnv.DBUS_SESSION_BUS_ADDRESS
    if (typeof addr === 'string' && addr.trim() !== '') {
      hasSessionBus = true
      busAddress = addr
    }
  } catch {
    /* ignore */
  }

  if (!hasSessionBus) {
    try {
      const uid = typeof getuidFn === 'function' ? getuidFn() : process.getuid?.()
      if (uid !== undefined && uid !== null) {
        const busPath = `/run/user/${uid}/bus`
        if (safeCall(() => hasFile(busPath), false)) {
          hasSessionBus = true
          busAddress = `unix:path=${busPath}`
        }
      }
    } catch {
      /* ignore */
    }
  }

  // Probe each binary at most once per call
  const cache = new Map()
  const has = (name) => {
    if (!cache.has(name)) cache.set(name, safeHas(hasBin, name))
    return cache.get(name)
  }

  const hasGdbus = has('gdbus')
  const backend = hasGdbus ? 'gdbus' : has('notify-send') ? 'notify-send' : 'none'

  let audioBackend = 'none'
  for (const player of AUDIO_PLAYERS) {
    if (has(player)) {
      audioBackend = player
      break
    }
  }

  let desktop = ''
  try {
    desktop = String(safeEnv.XDG_CURRENT_DESKTOP || safeEnv.DESKTOP_SESSION || '')
  } catch {
    desktop = ''
  }

  let hasDisplay = false
  try {
    hasDisplay = Boolean(safeEnv.DISPLAY || safeEnv.WAYLAND_DISPLAY)
  } catch {
    hasDisplay = false
  }

  let dndSource = 'none'
  if (GNOME_DESKTOP_RE.test(desktop) && has('gsettings')) {
    dndSource = 'gsettings'
  } else if (has('dunstctl')) {
    dndSource = 'dunstctl'
  } else if (hasGdbus) {
    dndSource = 'kde-gdbus'
  }

  let ttsBackend = 'none'
  for (const tts of TTS_BACKENDS) {
    if (has(tts)) {
      ttsBackend = tts
      break
    }
  }

  let pickerBackend = 'none'
  for (const picker of PICKER_BACKENDS) {
    if (has(picker)) {
      pickerBackend = picker
      break
    }
  }

  return {
    hasSessionBus,
    busAddress,
    backend,
    audioBackend,
    dndSource,
    desktop,
    ttsBackend,
    pickerBackend,
    hasDisplay,
  }
}

/**
 * Strip NUL and non-tab/newline ASCII control chars, keeping UTF-8 payload intact.
 */
export function sanitizeLinuxText(str) {
  if (str === undefined || str === null) return ''
  return String(str).replace(CONTROL_RE, '')
}

/**
 * Always return a valid GVariant double-quoted string literal (`"..."`).
 * Safe for any UTF-8 content (quotes/backslashes/newlines/CJK/shell metacharacters).
 */
export function formatGVariantString(str) {
  const clean = sanitizeLinuxText(str)
  let out = ''
  for (const ch of clean) {
    switch (ch) {
      case '\\':
        out += '\\\\'
        break
      case '"':
        out += '\\"'
        break
      case '\n':
        out += '\\n'
        break
      case '\r':
        out += '\\r'
        break
      case '\t':
        out += '\\t'
        break
      default:
        out += ch
    }
  }
  return `"${out}"`
}

/**
 * Validate an absolute POSIX audio path (no traversal, no URL, no control chars).
 */
export function validateLinuxAudioPath(filePath) {
  if (typeof filePath !== 'string') return false
  if (filePath.length < 1 || filePath.length > MAX_AUDIO_PATH_LEN) return false
  if (!filePath.startsWith('/')) return false
  if (ANY_CONTROL_RE.test(filePath)) return false
  if (filePath.includes('://')) return false
  if (!AUDIO_EXT_RE.test(filePath)) return false
  for (const seg of filePath.split('/')) {
    if (seg === '..') return false
  }
  return true
}

function clampVolume(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 100
  if (n < 0) return 0
  if (n > 100) return 100
  return n
}

function positiveTimeout(value, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.floor(n)
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  if (n < min) return min
  if (n > max) return max
  return n
}

function findBackend(candidates, whichFn, env) {
  const hasBin = typeof whichFn === 'function' ? whichFn : defaultWhich(env)
  for (const name of candidates) {
    if (safeHas(hasBin, name)) return name
  }
  return 'none'
}

function sanitizeStrictText(value) {
  if (value === undefined || value === null) return ''
  return String(value).replace(STRICT_CONTROL_RE, '').trim()
}

function pushTail(current, chunk, maxBytes) {
  let text = current
  try {
    text += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '')
  } catch {
    /* ignore */
  }
  // Byte-accurate cap: keep the last maxBytes UTF-8 bytes.
  if (text.length > maxBytes) {
    const buf = Buffer.from(text, 'utf8')
    if (buf.length > maxBytes) text = buf.subarray(buf.length - maxBytes).toString('utf8')
  }
  return text
}

/**
 * Run a child process with a hard timeout. Never throws and always resolves.
 */
function runChild(spawnFn, command, args, { env, timeoutMs, shell = false } = {}) {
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

function urgencyForKind(kind) {
  // approval/error are critical (2); everything else normal (1)
  if (kind === 'approval' || kind === 'error') return { byte: 2, name: 'critical' }
  return { byte: 1, name: 'normal' }
}

function lruGet(key) {
  if (!replacesIdCache.has(key)) return 0
  const value = replacesIdCache.get(key)
  // touch for LRU ordering
  replacesIdCache.delete(key)
  replacesIdCache.set(key, value)
  return value
}

function lruSet(key, value) {
  if (replacesIdCache.has(key)) replacesIdCache.delete(key)
  replacesIdCache.set(key, value)
  while (replacesIdCache.size > MAX_REPLACES_LRU) {
    const oldest = replacesIdCache.keys().next().value
    replacesIdCache.delete(oldest)
  }
}

function parseNotifyId(stdout) {
  if (typeof stdout !== 'string') return null
  const m = /\(\s*uint32\s+(\d+)/.exec(stdout)
  if (!m) return null
  const n = Number(m[1])
  return Number.isFinite(n) ? n : null
}

/**
 * Deliver a Freedesktop notification via gdbus (primary) or notify-send (fallback).
 * Never throws; returns structured result so Host can fall back to the `web` channel.
 */
export async function deliverLinuxNotification(opts = {}) {
  const {
    title = '',
    subtitle = '',
    body = '',
    kind = 'success',
    sticky = false,
    tag = '',
    group = '',
    sound = '',
    audioFile = '',
    soundVolume = 100,
    appName = 'DeepSeek Harness',
    clickUrl = '',
    includeDefaultAction = false,
    env = process.env,
    spawnFn,
    whichFn,
    fsExistsFn,
    getuidFn,
    timeoutMs = 8000,
  } = opts && typeof opts === 'object' ? opts : {}

  const safeEnv = env && typeof env === 'object' ? env : {}
  if (safeEnv.DSH_NOTIFICATION_NO_TOAST === '1') {
    return {
      ok: true,
      backend: 'no-toast',
      id: null,
      code: 0,
      stderrTail: '',
      error: '',
      timeout: false,
      unsupported: false,
    }
  }

  const info = detectLinuxEnv({ env: safeEnv, whichFn, fsExistsFn, getuidFn })
  if (!info.hasSessionBus || info.backend === 'none') {
    return {
      ok: false,
      backend: 'none',
      id: null,
      code: null,
      stderrTail: '',
      error: !info.hasSessionBus ? 'no-session-bus' : 'no-backend',
      timeout: false,
      unsupported: true,
    }
  }

  const safeTitle = sanitizeLinuxText(title).trim()
  const sub = sanitizeLinuxText(subtitle).trim()
  const rawBody = sanitizeLinuxText(body).trim()
  const safeBody = (sub ? `${sub}\n${rawBody}` : rawBody).trim()

  const urgency = urgencyForKind(kind)
  const expireTimeout = sticky ? 0 : -1
  const effectiveAppName = String(appName || 'DeepSeek Harness')

  const hasTag = typeof tag === 'string' && tag.length > 0
  const key = `${group || 'dsh-notification'}:${tag || ''}`
  const replacesId = hasTag ? lruGet(key) : 0

  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const limitMs = positiveTimeout(timeoutMs, 8000)

  if (info.backend === 'gdbus') {
    const wantsDefaultAction =
      includeDefaultAction === true &&
      typeof clickUrl === 'string' &&
      CLICK_URL_RE.test(clickUrl)
    const actionsGVariant = wantsDefaultAction ? DEFAULT_ACTION_GVARIANT : '[]'
    const args = [
      'call',
      '--session',
      '--dest',
      'org.freedesktop.Notifications',
      '--object-path',
      '/org/freedesktop/Notifications',
      '--method',
      'org.freedesktop.Notifications.Notify',
      '--',
      formatGVariantString(effectiveAppName),
      String(replacesId),
      formatGVariantString('dialog-information'),
      formatGVariantString(safeTitle),
      formatGVariantString(safeBody),
      actionsGVariant,
      `{'urgency': <byte ${urgency.byte}>}`,
      String(expireTimeout),
    ]
    const run = await runChild(doSpawn, 'gdbus', args, { env: safeEnv, timeoutMs: limitMs })
    if (run.timeout) {
      return {
        ok: false,
        backend: 'gdbus',
        id: null,
        code: null,
        stderrTail: run.stderrTail,
        error: 'timeout',
        timeout: true,
        unsupported: false,
      }
    }
    if (run.error || run.code !== 0) {
      const err =
        run.error ||
        run.stderrTail.trim().slice(0, 240) ||
        `exit-${run.code === null ? 'null' : run.code}`
      return {
        ok: false,
        backend: 'gdbus',
        id: null,
        code: run.code,
        stderrTail: run.stderrTail,
        error: err,
        timeout: false,
        unsupported: false,
      }
    }
    const id = parseNotifyId(run.stdout)
    if (hasTag) lruSet(key, id && id > 0 ? id : 0)
    return {
      ok: true,
      backend: 'gdbus',
      id,
      code: 0,
      stderrTail: run.stderrTail,
      error: '',
      timeout: false,
      unsupported: false,
    }
  }

  // Fallback: notify-send. `--` protects titles/body starting with `-`.
  const args = ['--app-name', effectiveAppName, '--urgency', urgency.name]
  if (sticky) args.push('--expire-time', '0')
  args.push('--', safeTitle, safeBody)

  const run = await runChild(doSpawn, 'notify-send', args, { env: safeEnv, timeoutMs: limitMs })
  if (run.timeout) {
    return {
      ok: false,
      backend: 'notify-send',
      id: null,
      code: null,
      stderrTail: run.stderrTail,
      error: 'timeout',
      timeout: true,
      unsupported: false,
    }
  }
  if (run.error || run.code !== 0) {
    const err =
      run.error ||
      run.stderrTail.trim().slice(0, 240) ||
      `exit-${run.code === null ? 'null' : run.code}`
    return {
      ok: false,
      backend: 'notify-send',
      id: null,
      code: run.code,
      stderrTail: run.stderrTail,
      error: err,
      timeout: false,
      unsupported: false,
    }
  }
  return {
    ok: true,
    backend: 'notify-send',
    id: null,
    code: 0,
    stderrTail: run.stderrTail,
    error: '',
    timeout: false,
    unsupported: false,
  }
}

function audioArgs(player, audioFile, volume) {
  switch (player) {
    case 'pw-play':
      return ['--volume', (volume / 100).toFixed(2), '--', audioFile]
    case 'paplay':
      return ['--volume', String(Math.round((volume / 100) * 65536)), '--', audioFile]
    case 'ffplay':
      return ['-nodisp', '-autoexit', '-loglevel', 'error', '-volume', String(Math.round(volume)), audioFile]
    case 'aplay':
      return ['-q', '--', audioFile]
    case 'canberra-gtk-play':
      return ['--file', audioFile]
    default:
      return null
  }
}

/**
 * Play a validated local audio file with the best available Linux player.
 * Never throws; returns structured result.
 */
export async function playLinuxAudio({
  audioFile = '',
  soundVolume = 100,
  env = process.env,
  spawnFn,
  whichFn,
  statFn,
  timeoutMs = 12000,
} = {}) {
  if (!validateLinuxAudioPath(audioFile)) {
    return { ok: false, backend: 'none', code: null, error: 'invalid-audio-path', timeout: false }
  }

  const stat = typeof statFn === 'function' ? statFn : statSync
  let st = null
  try {
    st = stat(audioFile)
  } catch {
    st = null
  }
  if (!st || typeof st.size !== 'number' || !Number.isFinite(st.size)) {
    return { ok: false, backend: 'none', code: null, error: 'missing-audio-file', timeout: false }
  }
  if (st.size > MAX_AUDIO_BYTES) {
    return { ok: false, backend: 'none', code: null, error: 'audio-file-too-large', timeout: false }
  }

  const volume = clampVolume(soundVolume)
  if (volume === 0) {
    return { ok: true, backend: 'muted', code: 0, error: '', timeout: false }
  }

  const safeEnv = env && typeof env === 'object' ? env : {}
  const info = detectLinuxEnv({ env: safeEnv, whichFn })
  const player = info.audioBackend
  if (!player || player === 'none') {
    return { ok: false, backend: 'none', code: null, error: 'no-audio-backend', timeout: false }
  }
  if (player === 'aplay' && !/\.wav$/i.test(audioFile)) {
    return {
      ok: false,
      backend: 'aplay',
      code: null,
      error: 'unsupported-format-for-aplay',
      timeout: false,
    }
  }

  const args = audioArgs(player, audioFile, volume)
  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const run = await runChild(doSpawn, player, args, {
    env: safeEnv,
    timeoutMs: positiveTimeout(timeoutMs, 12000),
  })
  if (run.timeout) {
    return { ok: false, backend: player, code: null, error: 'timeout', timeout: true }
  }
  if (run.error || run.code !== 0) {
    return {
      ok: false,
      backend: player,
      code: run.code,
      error: run.error || run.stderrTail.trim().slice(0, 240) || `exit-${run.code}`,
      timeout: false,
    }
  }
  return { ok: true, backend: player, code: 0, error: '', timeout: false }
}

/**
 * Speak text on Linux through spd-say / espeak-ng / espeak (pure spawn, no shell).
 * Never throws; returns a structured result so the Host can silently skip TTS.
 */
export async function speakLinuxText({
  text,
  lang = '',
  rate = 0,
  env = process.env,
  spawnFn,
  whichFn,
  timeoutMs = 15000,
} = {}) {
  try {
    const safeEnv = env && typeof env === 'object' ? env : {}
    const stripped = sanitizeStrictText(text)
    let clean = stripped
    if (clean.length > MAX_SPEAK_TEXT_CHARS) {
      clean = clean.slice(0, MAX_SPEAK_TEXT_CHARS)
      const last = clean.charCodeAt(clean.length - 1)
      if (last >= 0xd800 && last <= 0xdbff) clean = clean.slice(0, -1)
      clean = clean.trim()
    }
    if (!clean) return { ok: true, skipped: true, backend: 'none' }

    const backend = findBackend(TTS_BACKENDS, whichFn, safeEnv)
    if (backend === 'none') {
      return { ok: false, unsupported: true, backend: 'none', error: 'linux-tts-unavailable' }
    }

    const langRaw = typeof lang === 'string' ? lang.trim() : ''
    const safeLang = LANG_RE.test(langRaw) ? langRaw : ''
    const rateNum = Number(rate)
    const hasRate = Number.isFinite(rateNum) && rateNum !== 0

    const args = []
    if (backend === 'spd-say') {
      args.push('--wait')
      if (safeLang) args.push('-l', safeLang)
      if (hasRate) args.push('-r', String(Math.round(clampNumber(rateNum, -100, 100, 0))))
    } else {
      if (safeLang) args.push('-v', safeLang)
      if (hasRate) args.push('-s', String(Math.round(clampNumber(rateNum, 80, 360, 175))))
    }
    args.push('--', clean)

    const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
    const run = await runChild(doSpawn, backend, args, {
      env: safeEnv,
      timeoutMs: positiveTimeout(timeoutMs, 15000),
    })
    if (run.timeout) return { ok: false, backend, code: null, error: 'timeout' }
    if (run.error) return { ok: false, backend, code: run.code, error: run.error }
    if (run.code !== 0) {
      return {
        ok: false,
        backend,
        code: run.code,
        error: run.stderrTail.trim().slice(0, 240) || `exit-${run.code}`,
      }
    }
    return { ok: true, backend, code: 0, error: '' }
  } catch (err) {
    return {
      ok: false,
      backend: 'none',
      code: null,
      error: String(err?.message || err || 'linux-tts-failed'),
    }
  }
}

/**
 * Pick a local audio file with zenity or kdialog (requires DISPLAY/WAYLAND_DISPLAY).
 * Never throws; headless environments fail fast without spawning anything.
 */
export async function pickLinuxAudioFile({
  prompt = 'Select an audio file',
  env = process.env,
  spawnFn,
  whichFn,
  timeoutMs = 60000,
} = {}) {
  try {
    const safeEnv = env && typeof env === 'object' ? env : {}
    let hasDisplay = false
    try {
      hasDisplay = Boolean(safeEnv.DISPLAY || safeEnv.WAYLAND_DISPLAY)
    } catch {
      hasDisplay = false
    }
    if (!hasDisplay) {
      return { ok: false, unsupported: true, backend: 'none', error: 'linux-display-unavailable' }
    }

    const backend = findBackend(PICKER_BACKENDS, whichFn, safeEnv)
    if (backend === 'none') {
      return { ok: false, unsupported: true, backend: 'none', error: 'linux-picker-unavailable' }
    }

    const cleanPrompt = sanitizeStrictText(prompt) || 'Select an audio file'
    let args
    if (backend === 'zenity') {
      args = [
        '--file-selection',
        '--title',
        cleanPrompt,
        `--file-filter=Audio files | ${PICKER_AUDIO_FILTER}`,
      ]
    } else {
      let home = ''
      try {
        home = sanitizeStrictText(safeEnv.HOME)
      } catch {
        home = ''
      }
      const safeHome = home.startsWith('/') && home.length <= MAX_AUDIO_PATH_LEN ? home : '/'
      args = [
        '--getopenfilename',
        safeHome,
        `${PICKER_AUDIO_FILTER}|Audio files`,
        '--title',
        cleanPrompt,
      ]
    }

    const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
    const run = await runChild(doSpawn, backend, args, {
      env: safeEnv,
      timeoutMs: positiveTimeout(timeoutMs, 60000),
    })
    if (run.timeout) {
      return { ok: false, cancelled: false, path: '', backend, error: 'timeout' }
    }
    if (run.error) {
      return { ok: false, cancelled: false, path: '', backend, error: run.error }
    }
    const chosen = String(run.stdout || '').trim()
    const cancelCode = run.code === 1 || (backend === 'zenity' && run.code === 5)
    if (cancelCode && chosen === '') {
      return { ok: true, cancelled: true, path: '', backend }
    }
    if (run.code !== 0) {
      return {
        ok: false,
        cancelled: false,
        path: '',
        backend,
        error: run.stderrTail.trim().slice(0, 240) || `exit-${run.code}`,
      }
    }
    if (!chosen) {
      return { ok: false, cancelled: false, path: '', backend, error: 'empty-selection' }
    }
    if (!validateLinuxAudioPath(chosen)) {
      return { ok: false, cancelled: false, path: '', backend, error: 'invalid-audio-path' }
    }
    return { ok: true, cancelled: false, path: chosen, backend }
  } catch (err) {
    return {
      ok: false,
      cancelled: false,
      path: '',
      backend: 'none',
      error: String(err?.message || err || 'linux-picker-failed'),
    }
  }
}

const GDBUS_ACTION_RE =
  /ActionInvoked\s*\(\s*uint32\s+(\d+)\s*,\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*\)/
const DBUS_MON_ACTION_RE =
  /ActionInvoked\b[\s\S]*?\buint32\s+(\d+)\b[\s\S]*?\bstring\s+"((?:[^"\\]|\\.)*)"/

function unescapeSignalString(raw) {
  return String(raw).replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_m, seq) => {
    if (seq.length === 5 && seq[0] === 'u') return String.fromCharCode(parseInt(seq.slice(1), 16))
    if (seq.length === 3 && seq[0] === 'x') return String.fromCharCode(parseInt(seq.slice(1), 16))
    switch (seq) {
      case 'n':
        return '\n'
      case 't':
        return '\t'
      case 'r':
        return '\r'
      case '\\':
        return '\\'
      case '"':
        return '"'
      case "'":
        return "'"
      default:
        return seq
    }
  })
}

function buildActionInvoked(id, rawKey) {
  if (!Number.isSafeInteger(id) || id < 0) return null
  const actionKey = unescapeSignalString(rawKey)
  if (!actionKey || actionKey.length > MAX_ACTION_KEY_LEN) return null
  if (ANY_CONTROL_RE.test(actionKey)) return null
  return { id, actionKey }
}

/**
 * Parse a `dbus-monitor` or `gdbus monitor` ActionInvoked signal line/block.
 * Returns `{ id, actionKey }` or `null`; never throws on malformed input.
 */
export function parseActionInvokedSignal(line) {
  try {
    if (typeof line !== 'string' || line.length === 0) return null
    if (!line.includes('ActionInvoked')) return null
    const gdbus = GDBUS_ACTION_RE.exec(line)
    if (gdbus) {
      const raw = gdbus[2] !== undefined ? gdbus[2] : gdbus[3]
      return buildActionInvoked(Number(gdbus[1]), raw)
    }
    const mon = DBUS_MON_ACTION_RE.exec(line)
    if (mon) return buildActionInvoked(Number(mon[1]), mon[2])
    return null
  } catch {
    return null
  }
}

/**
 * Probe Linux DND state. Strictly fail-open: unknown -> { ok:false, active:null }.
 */
export async function probeLinuxDnd({ env = process.env, spawnFn, whichFn, timeoutMs = 3000 } = {}) {
  const at = Date.now()
  const fail = (source, error) => ({ ok: false, active: null, source, error, at })

  try {
    const safeEnv = env && typeof env === 'object' ? env : {}
    const info = detectLinuxEnv({ env: safeEnv, whichFn })
    const source = info.dndSource
    if (!source || source === 'none') return fail('none', 'no-dnd-source')

    const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
    const limitMs = positiveTimeout(timeoutMs, 3000)

    let command
    let args
    if (source === 'gsettings') {
      command = 'gsettings'
      args = ['get', 'org.gnome.desktop.notifications', 'show-banners']
    } else if (source === 'dunstctl') {
      command = 'dunstctl'
      args = ['is-paused']
    } else if (source === 'kde-gdbus') {
      command = 'gdbus'
      args = [
        'call',
        '--session',
        '--dest',
        'org.freedesktop.Notifications',
        '--object-path',
        '/org/freedesktop/Notifications',
        '--method',
        'org.freedesktop.DBus.Properties.Get',
        'org.freedesktop.Notifications',
        'Inhibited',
      ]
    } else {
      return fail(source, 'unknown-dnd-source')
    }

    const run = await runChild(doSpawn, command, args, { env: safeEnv, timeoutMs: limitMs })
    if (run.timeout) return fail(source, 'timeout')
    if (run.error) return fail(source, run.error)
    if (run.code !== 0) {
      return fail(source, run.stderrTail.trim().slice(0, 240) || `exit-${run.code}`)
    }

    const out = String(run.stdout || '').trim()
    if (source === 'gsettings') {
      const v = out.replace(/^['"]|['"]$/g, '').toLowerCase()
      if (v === 'false') return { ok: true, active: true, source, error: null, at }
      if (v === 'true') return { ok: true, active: false, source, error: null, at }
      return fail(source, 'unparseable-output')
    }
    if (source === 'dunstctl') {
      const v = out.toLowerCase()
      if (v === 'true') return { ok: true, active: true, source, error: null, at }
      if (v === 'false') return { ok: true, active: false, source, error: null, at }
      return fail(source, 'unparseable-output')
    }
    // kde-gdbus: standard variant output like `(<true>,)` or `(true,)`
    const lower = out.toLowerCase()
    if (/\btrue\b/.test(lower)) return { ok: true, active: true, source, error: null, at }
    if (/\bfalse\b/.test(lower)) return { ok: true, active: false, source, error: null, at }
    return fail(source, 'unparseable-output')
  } catch (err) {
    return { ok: false, active: null, source: 'none', error: String(err?.message || err), at }
  }
}

/**
 * Clear LRU replaces_id cache (and any future caches) for clean unit tests.
 */
export function resetLinuxNotifyState() {
  replacesIdCache.clear()
}
