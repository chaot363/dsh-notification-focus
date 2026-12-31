// origin: lead/deepseek-v4.1-flash | 2026-12-25T14:00:00+08:00 | Linux Freedesktop notification/audio/DND backend (zero deps, injectable for deterministic tests)

import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_STDERR_TAIL = 16384
const MAX_STDOUT_BUFFER = 65536
const MAX_MONITOR_LINE = 65536
const MAX_MONITOR_BLOCK = 8192
const MAX_MONITOR_STDERR = 4096
const MAX_REPLACES_LRU = 200
const MAX_AUDIO_BYTES = 25 * 1024 * 1024
const MAX_AUDIO_PATH_LEN = 4096
const MAX_SPEAK_TEXT_CHARS = 500
const MAX_ACTION_KEY_LEN = 256
const MAX_APPROVAL_ACTIONS = 3
const MAX_ACTION_MAPS = 200
const ACTION_MAP_TTL_MS = 30 * 60 * 1000
const MAX_ACTION_LABEL_CHARS = 64
const CAPABILITIES_CACHE_TTL_MS = 60 * 1000
const DEFAULT_GDBUS_CALL_TIMEOUT_MS = 2500

const AUDIO_EXT_RE = /\.(wav|mp3|m4a|wma|aac|flac|ogg|opus)$/i
const GNOME_DESKTOP_RE = /gnome|ubuntu|unity/i
const CINNAMON_DESKTOP_RE = /cinnamon/i
const KDE_DESKTOP_RE = /kde|plasma/i
// NUL + ASCII controls except tab (0x09), newline (0x0a) and CR (0x0d)
const CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g
// Strict single-line strip: NUL + all C0 controls + DEL (used for TTS text / dialog prompt)
const STRICT_CONTROL_RE = /[\x00-\x1f\x7f]/g

// Does the text contain control chars (incl. tab/newline/CR) other than none at all?
const ANY_CONTROL_RE = /[\x00-\x1f\x7f]/

const AUDIO_PLAYERS = ['pw-play', 'paplay', 'ffplay', 'aplay', 'canberra-gtk-play']
const PREVIEW_WAV_PLAYERS = ['pw-play', 'paplay', 'aplay', 'ffplay']
const TTS_BACKENDS = ['spd-say', 'espeak-ng', 'espeak']
const PICKER_BACKENDS = ['zenity', 'kdialog', 'qarma']
const PICKER_AUDIO_FILTER = '*.wav *.mp3 *.m4a *.wma *.aac *.flac *.ogg *.opus'
const LANG_RE = /^[a-zA-Z]{2,3}(?:-(?:[a-zA-Z]{2,4}|[0-9]{3})){0,2}$/
const VOICE_RE = /^(?!-)[\p{L}\p{M}\p{N} ._()+-]{1,100}$/u
const CLICK_URL_RE = /^(?:dsh|dshnotify):\/\/[^\s\x00-\x1f]{1,512}$/
const SOUND_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const FREEDESKTOP_SOUND_NAME_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/
const DESKTOP_ENTRY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/
const CATEGORY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const DBUS_UNAVAILABLE_RE = /ServiceUnknown|NoServer|Cannot autolaunch|Failed to connect to socket|Connection refused/i
const FFPLAY_ONLY_EXT_RE = /\.(?:m4a|aac|wma)$/i
const DECODE_ERROR_RE = /failed to open|unsupported|format|decode|sndfile|unrecognized|invalid data|corrupt|not understood/i
const MAX_ACTIVATION_TOKEN_LEN = 512
const ACTIVATION_TOKEN_TTL_MS = 30 * 1000
const HEALTHY_RESET_MS = 60 * 1000
const APPROVAL_ACTION_OPS = new Set(['open-approval', 'open', 'reject', 'approve'])

export const WIN_TO_LINUX_SOUND = Object.freeze({
  'Notification.Default': 'dialog-information',
  'Notification.IM': 'message-new-instant',
  'Notification.Mail': 'message-new-email',
  'Notification.Reminder': 'alarm-clock-elapsed',
  'Notification.SMS': 'message-new-instant',
  'Notification.Looping.Alarm': 'alarm-clock-elapsed',
  'Notification.Looping.Alarm2': 'alarm-clock-elapsed',
  'Notification.Looping.Alarm3': 'alarm-clock-elapsed',
  'Notification.Looping.Alarm4': 'alarm-clock-elapsed',
  'Notification.Looping.Alarm5': 'alarm-clock-elapsed',
  'Notification.Looping.Alarm6': 'alarm-clock-elapsed',
  'Notification.Looping.Alarm7': 'alarm-clock-elapsed',
  'Notification.Looping.Alarm8': 'alarm-clock-elapsed',
  'Notification.Looping.Alarm9': 'alarm-clock-elapsed',
  'Notification.Looping.Alarm10': 'alarm-clock-elapsed',
  'Notification.LoopingAlarm': 'alarm-clock-elapsed',
  'Notification.LoopingAlarm2': 'alarm-clock-elapsed',
  'Notification.Looping.Call': 'phone-incoming-call',
  'Notification.Looping.Call2': 'phone-incoming-call',
  'Notification.Looping.Call3': 'phone-incoming-call',
  'Notification.Looping.Call4': 'phone-incoming-call',
  'Notification.Looping.Call5': 'phone-incoming-call',
  'Notification.Looping.Call6': 'phone-incoming-call',
  'Notification.Looping.Call7': 'phone-incoming-call',
  'Notification.Looping.Call8': 'phone-incoming-call',
  'Notification.Looping.Call9': 'phone-incoming-call',
  'Notification.Looping.Call10': 'phone-incoming-call',
  'Notification.LoopingCall': 'phone-incoming-call',
  'Notification.LoopingCall2': 'phone-incoming-call',
  'None': '',
})

/**
 * Map a Windows `Notification.*` sound enum or Freedesktop sound ID to a canonical
 * Freedesktop Sound Naming Spec ID. `'None'` and unknown names return `''`.
 */
export function mapSoundToLinuxName(sound) {
  if (typeof sound !== 'string') return ''
  const trimmed = sound.trim()
  if (!trimmed) return ''
  if (trimmed.toLowerCase() === 'none') return ''
  if (Object.prototype.hasOwnProperty.call(WIN_TO_LINUX_SOUND, trimmed)) {
    return WIN_TO_LINUX_SOUND[trimmed]
  }
  if (/^Notification\.Looping\.?Call/i.test(trimmed)) return 'phone-incoming-call'
  if (/^Notification\.Looping\.?Alarm/i.test(trimmed)) return 'alarm-clock-elapsed'
  if (/^Notification\.Looping/i.test(trimmed)) return 'alarm-clock-elapsed'
  if (FREEDESKTOP_SOUND_NAME_RE.test(trimmed)) return trimmed
  return ''
}

/**
 * Inject auto-discovered `DBUS_SESSION_BUS_ADDRESS` into a child spawn env when resolved.
 */
export function busEnvFor(safeEnv, info) {
  const base = safeEnv && typeof safeEnv === 'object' ? safeEnv : {}
  const addr = info && typeof info.busAddress === 'string' ? info.busAddress.trim() : ''
  if (!addr) return base
  if (base.DBUS_SESSION_BUS_ADDRESS === addr) return base
  return { ...base, DBUS_SESSION_BUS_ADDRESS: addr }
}

function extractUnixSocketPath(addr) {
  if (typeof addr !== 'string') return ''
  const trimmed = addr.trim()
  if (!trimmed.startsWith('unix:path=')) return ''
  const rest = trimmed.slice('unix:path='.length)
  const end = rest.search(/[,;]/)
  const rawPath = end === -1 ? rest : rest.slice(0, end)
  try {
    return decodeURIComponent(rawPath)
  } catch {
    return rawPath
  }
}
const GDBUS_MONITOR_ARGS = [
  'monitor',
  '--session',
  '--dest',
  'org.freedesktop.Notifications',
  '--object-path',
  '/org/freedesktop/Notifications',
]
const GDBUS_NOTIFY_BASE_ARGS = [
  'call',
  '--session',
  '--dest',
  'org.freedesktop.Notifications',
  '--object-path',
  '/org/freedesktop/Notifications',
  '--method',
]

// Bounded LRU: key = `${group || 'dsh-notification'}:${tag}` -> last replaces_id (uint32)
const replacesIdCache = new Map()
// Bounded notificationId -> { at, actions: Map<actionKey, actionPayload> } for D-Bus approval actions
const notificationActionMaps = new Map()
// Cached capability probe result: { key, at, value }
let capabilitiesCache = null
// Last observed DND probe result (for capability summaries)
let lastDndProbe = null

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
      const trimmedAddr = addr.trim()
      const sockPath = extractUnixSocketPath(trimmedAddr)
      const shouldCheckSocket = typeof fsExistsFn === 'function' || process.platform === 'linux'
      if (sockPath && shouldCheckSocket) {
        if (safeCall(() => hasFile(sockPath), false)) {
          hasSessionBus = true
          busAddress = trimmedAddr
        }
      } else {
        hasSessionBus = true
        busAddress = trimmedAddr
      }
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

  // Cinnamon is explicitly NOT GNOME (uses its own schema/keys).
  const isCinnamon = CINNAMON_DESKTOP_RE.test(desktop)
  const isGnomeLike = !isCinnamon && GNOME_DESKTOP_RE.test(desktop)
  const isKdeLike = KDE_DESKTOP_RE.test(desktop)

  let dndSource = 'none'
  if (isKdeLike && hasGdbus) {
    dndSource = 'kde-gdbus'
  } else if (isCinnamon && has('gsettings')) {
    dndSource = 'cinnamon-gsettings'
  } else if (isGnomeLike && has('gsettings')) {
    dndSource = 'gsettings'
  } else if (has('dunstctl')) {
    dndSource = 'dunstctl'
  } else if (has('swaync-client')) {
    dndSource = 'swaync'
  } else if (has('xfconf-query')) {
    dndSource = 'xfconf'
  } else if (has('makoctl')) {
    dndSource = 'mako'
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

function capabilitiesCacheKey(env) {
  try {
    const safe = env && typeof env === 'object' ? env : {}
    return [
      String(safe.DBUS_SESSION_BUS_ADDRESS || ''),
      String(safe.XDG_CURRENT_DESKTOP || ''),
      String(safe.PATH || ''),
    ].join('|')
  } catch {
    return ''
  }
}

function normalizeInjectedResult(out) {
  if (typeof out === 'string') {
    return { code: 0, stdout: out, stderrTail: '', timeout: false, error: '' }
  }
  if (out && typeof out === 'object') {
    const hasErr = Boolean(out.error)
    return {
      code: typeof out.code === 'number' ? out.code : hasErr ? null : 0,
      stdout: typeof out.stdout === 'string' ? out.stdout : String(out.stdout ?? ''),
      stderrTail: String(out.stderrTail ?? out.stderr ?? ''),
      timeout: Boolean(out.timeout),
      error: String(out.error ?? ''),
    }
  }
  return { code: null, stdout: '', stderrTail: '', timeout: false, error: 'invalid-runner-result' }
}

/**
 * Run a command via an injectable runnerFn ((cmd, args, meta) => result|string)
 * or via spawnFn/nodeSpawn using an argv array (never a shell).
 */
async function runInjectedCommand(
  { runnerFn, spawnFn, command, args, env, timeoutMs },
  childOpts = {},
) {
  if (typeof runnerFn === 'function') {
    try {
      const out = await runnerFn(command, args.slice(), {
        env,
        timeoutMs,
        shell: false,
      })
      return normalizeInjectedResult(out)
    } catch (err) {
      return {
        code: null,
        stdout: '',
        stderrTail: '',
        timeout: false,
        error: String(err?.message || err || 'runner-error'),
      }
    }
  }
  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  return runChild(doSpawn, command, args, {
    env,
    timeoutMs,
    ...childOpts,
  })
}

function parseQuotedStrings(text) {
  const out = []
  if (typeof text !== 'string' || !text) return out
  const re = /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g
  let m
  while ((m = re.exec(text)) !== null) {
    const raw = m[1] !== undefined ? m[1] : m[2]
    out.push(unescapeSignalString(raw))
  }
  return out
}

function baseLinuxCapabilities(info, overrides = {}) {
  return {
    backend: info.backend,
    serverName: '',
    serverVendor: '',
    capabilities: [],
    supportsActions: false,
    supportsSound: false,
    supportsBodyMarkup: false,
    hasPicker: info.pickerBackend !== 'none',
    pickerTool: info.pickerBackend,
    hasAudioPlayer: info.audioBackend !== 'none',
    audioPlayer: info.audioBackend,
    hasTts: info.ttsBackend !== 'none',
    ttsEngine: info.ttsBackend,
    dndSource: info.dndSource,
    dndStatus: null,
    ...overrides,
  }
}

function cloneCapabilities(value) {
  if (!value || typeof value !== 'object') return null
  return {
    ...value,
    capabilities: Array.isArray(value.capabilities) ? value.capabilities.slice() : [],
  }
}

function peekCachedLinuxCapabilities(env) {
  try {
    if (!capabilitiesCache) return null
    const key = capabilitiesCacheKey(env)
    if (capabilitiesCache.key !== key) return null
    return cloneCapabilities(capabilitiesCache.value)
  } catch {
    return null
  }
}

/**
 * Cached, read-only Freedesktop notification daemon capability probe.
 * Calls GetServerInformation + GetCapabilities via gdbus argv (never a shell).
 * Never throws; failures are cached fail-open so callers degrade cleanly.
 */
export async function probeLinuxCapabilities(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {}
  const env = options.env && typeof options.env === 'object' ? options.env : process.env
  const {
    spawnFn,
    whichFn,
    fsExistsFn,
    getuidFn,
    runnerFn,
    timeoutMs = DEFAULT_GDBUS_CALL_TIMEOUT_MS,
    cacheTtlMs = CAPABILITIES_CACHE_TTL_MS,
    nowFn,
    cache = true,
    refresh = false,
    includeDnd = true,
    dndTimeoutMs,
  } = options

  const now = () => {
    try {
      const v = Number(typeof nowFn === 'function' ? nowFn() : Date.now())
      return Number.isFinite(v) ? v : Date.now()
    } catch {
      return Date.now()
    }
  }

  let info
  try {
    info = detectLinuxEnv({ env, whichFn, fsExistsFn, getuidFn })
  } catch {
    info = {
      hasSessionBus: false,
      busAddress: '',
      backend: 'none',
      audioBackend: 'none',
      dndSource: 'none',
      desktop: '',
      ttsBackend: 'none',
      pickerBackend: 'none',
      hasDisplay: false,
    }
  }

  const key = capabilitiesCacheKey(env)
  const ttl =
    Number.isFinite(Number(cacheTtlMs)) && Number(cacheTtlMs) >= 0
      ? Number(cacheTtlMs)
      : CAPABILITIES_CACHE_TTL_MS
  if (cache !== false && !refresh && capabilitiesCache && capabilitiesCache.key === key) {
    if (now() - capabilitiesCache.at <= ttl) return cloneCapabilities(capabilitiesCache.value)
  }

  const limitMs = positiveTimeout(timeoutMs, DEFAULT_GDBUS_CALL_TIMEOUT_MS)
  const result = baseLinuxCapabilities(info)
  const busEnv = busEnvFor(env, info)

  if (info.hasSessionBus && info.backend === 'gdbus') {
    const baseArgs = [
      ...GDBUS_NOTIFY_BASE_ARGS,
    ]
    const infoRes = await runInjectedCommand({
      runnerFn,
      spawnFn,
      command: 'gdbus',
      args: [
        ...baseArgs,
        'org.freedesktop.Notifications.GetServerInformation',
      ],
      env: busEnv,
      timeoutMs: limitMs,
    })
    if (!infoRes.timeout && !infoRes.error && infoRes.code === 0) {
      const strings = parseQuotedStrings(infoRes.stdout)
      if (strings.length >= 1) result.serverName = strings[0].slice(0, 256)
      if (strings.length >= 2) result.serverVendor = strings[1].slice(0, 256)
    }
    const capRes = await runInjectedCommand({
      runnerFn,
      spawnFn,
      command: 'gdbus',
      args: [
        ...baseArgs,
        'org.freedesktop.Notifications.GetCapabilities',
      ],
      env: busEnv,
      timeoutMs: limitMs,
    })
    if (!capRes.timeout && !capRes.error && capRes.code === 0) {
      const caps = parseQuotedStrings(capRes.stdout)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(s))
      result.capabilities = Array.from(new Set(caps))
    }
  }

  result.supportsActions = result.capabilities.includes('actions')
  result.supportsSound = result.capabilities.includes('sound')
  result.supportsBodyMarkup = result.capabilities.includes('body-markup')

  if (includeDnd !== false) {
    try {
      const dnd = await probeLinuxDnd({
        env: busEnv,
        spawnFn,
        whichFn,
        fsExistsFn,
        getuidFn,
        runnerFn,
        serverName: result.serverName,
        timeoutMs: positiveTimeout(dndTimeoutMs, Math.min(limitMs, 1500)),
      })
      if (dnd && typeof dnd === 'object') {
        lastDndProbe = {
          active: dnd.active === true || dnd.active === false ? dnd.active : null,
          source: dnd.source || info.dndSource,
        }
        if (dnd.source && dnd.source !== 'none') result.dndSource = dnd.source
        if (dnd.active === true || dnd.active === false) result.dndStatus = dnd.active
      }
    } catch {
      /* fail-open */
    }
  } else if (options.dndStatus === true || options.dndStatus === false) {
    result.dndStatus = options.dndStatus
  } else if (lastDndProbe && typeof lastDndProbe === 'object') {
    if (lastDndProbe.active === true || lastDndProbe.active === false) {
      result.dndStatus = lastDndProbe.active
    }
    if (lastDndProbe.source && lastDndProbe.source !== 'none') {
      result.dndSource = lastDndProbe.source
    }
  }

  if (cache !== false) {
    capabilitiesCache = {
      key,
      at: now(),
      value: cloneCapabilities(result),
    }
  }
  return cloneCapabilities(result)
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

function trimTailBytes(text, maxBytes) {
  const str = String(text ?? '')
  try {
    const buf = Buffer.from(str, 'utf8')
    if (buf.length <= maxBytes) return str
    return buf.subarray(buf.length - maxBytes).toString('utf8')
  } catch {
    return str.length > maxBytes ? str.slice(-maxBytes) : str
  }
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

function resolveLinuxAppIcon(appIcon, fsExistsFn) {
  if (typeof appIcon === 'string') {
    const clean = sanitizeLinuxText(appIcon).trim()
    if (clean) return clean.slice(0, 1024)
  }
  try {
    const assetPath = fileURLToPath(new URL('./assets/icon-transparent.png', import.meta.url))
    const hasFile = typeof fsExistsFn === 'function' ? fsExistsFn : existsSync
    if (safeCall(() => hasFile(assetPath), false)) return assetPath
  } catch {
    /* ignore */
  }
  return 'dialog-information'
}

function formatGVariantSingleQuoted(str) {
  const clean = String(str ?? '').replace(STRICT_CONTROL_RE, '')
  let out = ''
  for (const ch of clean) {
    if (ch === '\\') out += '\\\\'
    else if (ch === "'") out += "\\'"
    else out += ch
  }
  return `'${out}'`
}

function normalizeActionLabel(value) {
  if (typeof value !== 'string') return ''
  const clean = sanitizeStrictText(value)
  if (!clean) return ''
  if (clean.length <= MAX_ACTION_LABEL_CHARS) return clean
  let cut = clean.slice(0, MAX_ACTION_LABEL_CHARS)
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
  return cut.trim()
}

function categoryForKind(kind, category = '') {
  if (typeof category === 'string') {
    const clean = sanitizeStrictText(category)
    if (clean && CATEGORY_RE.test(clean)) return clean
  }
  switch (kind) {
    case 'approval':
    case 'needs-input':
      return 'im.received'
    case 'error':
      return 'device.error'
    case 'success':
    case 'idle':
      return 'presence.online'
    default:
      return 'device'
  }
}

function cloneApprovalActionPayload(action) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) return null
  const op = typeof action.op === 'string' ? action.op : ''
  if (!APPROVAL_ACTION_OPS.has(op)) return null
  const out = {}
  let count = 0
  for (const k of Object.keys(action)) {
    if (count >= 16) break
    if (!/^[A-Za-z0-9_]{1,32}$/.test(k)) continue
    const v = action[k]
    if (typeof v === 'string') {
      if (v.length > 2048 || ANY_CONTROL_RE.test(v)) continue
      out[k] = v
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v
    } else if (typeof v === 'boolean') {
      out[k] = v
    } else {
      continue
    }
    count += 1
  }
  if (typeof out.op !== 'string' || !APPROVAL_ACTION_OPS.has(out.op)) return null
  return out
}

function deriveApprovalActionKey(op) {
  if (op === 'open-approval' || op === 'open') return 'open'
  if (op === 'reject') return 'reject'
  if (op === 'approve') return 'approve'
  return ''
}

/**
 * Validate caller-supplied approval actions and assign opaque D-Bus keys.
 * Never puts tokens/secrets or arbitrary commands into D-Bus strings: the key
 * is either a safe explicit opaque key or derived from the sanctioned op; the
 * structured action payload is only kept in the in-memory map keyed by id+key.
 */
function normalizeApprovalActions(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return []
  const out = []
  const used = new Set()
  for (const item of raw) {
    if (out.length >= MAX_APPROVAL_ACTIONS) break
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    let rawAction = item
    let labelHint = item.label
    if (Object.prototype.hasOwnProperty.call(item, 'action')) {
      rawAction = item.action
      labelHint = item.label !== undefined ? item.label : rawAction?.label
    }
    const action = cloneApprovalActionPayload(rawAction)
    if (!action) continue
    const label = normalizeActionLabel(labelHint)
    if (!label) continue
    // Always derive a fixed opaque key from the sanctioned op so caller tokens
    // or secrets can never leak into D-Bus action keys.
    const base = deriveApprovalActionKey(action.op)
    if (!base) continue
    let key = base
    let n = 2
    while (used.has(key)) {
      key = `${base}-${n}`
      n += 1
    }
    used.add(key)
    out.push({ key, label, action })
  }
  return out
}

function buildActionsGVariant(wantsDefaultAction, openLabelText, approvalList) {
  const pairs = []
  if (wantsDefaultAction) {
    pairs.push('default', openLabelText)
  }
  if (Array.isArray(approvalList)) {
    for (const entry of approvalList) {
      pairs.push(entry.key, entry.label)
    }
  }
  if (pairs.length === 0) return '[]'
  return `[${pairs.map((v) => formatGVariantSingleQuoted(v)).join(', ')}]`
}

function buildNotifyHints({
  urgency,
  kind,
  sticky,
  category,
  desktopEntry,
  resident,
  sound,
  soundName,
  soundFile,
  pluginAudioActive,
  knownCaps,
}) {
  const hints = [`'urgency': <byte ${urgency.byte}>`]
  const cat = categoryForKind(kind, category)
  hints.push(`'category': <${formatGVariantSingleQuoted(cat)}>`)

  let desktop = 'dsh'
  if (desktopEntry === false || desktopEntry === '') desktop = ''
  else if (typeof desktopEntry === 'string' && desktopEntry.trim()) desktop = desktopEntry.trim()
  if (desktop && DESKTOP_ENTRY_RE.test(desktop)) {
    hints.push(`'desktop-entry': <${formatGVariantSingleQuoted(desktop)}>`)
  }

  const residentSupported = !knownCaps || knownCaps.supportsActions === true
  const wantsResident =
    resident === true ||
    (resident !== false && (sticky === true || kind === 'approval'))
  if (wantsResident && residentSupported) {
    hints.push(`'resident': <true>`)
  }

  const soundSupported = !knownCaps || knownCaps.supportsSound === true
  if (!pluginAudioActive && soundSupported) {
    let sName = ''
    if (typeof soundName === 'string' && soundName.trim()) {
      const trimmedName = soundName.trim()
      const mapped = mapSoundToLinuxName(trimmedName)
      if (mapped) {
        sName = mapped
      } else if (
        trimmedName.toLowerCase() !== 'none' &&
        !/^Notification\./i.test(trimmedName) &&
        SOUND_NAME_RE.test(trimmedName)
      ) {
        sName = trimmedName
      }
    } else if (typeof sound === 'string' && sound.trim()) {
      sName = mapSoundToLinuxName(sound)
    }
    if (sName && SOUND_NAME_RE.test(sName)) {
      hints.push(`'sound-name': <${formatGVariantSingleQuoted(sName)}>`)
    }
    if (typeof soundFile === 'string' && validateLinuxAudioPath(soundFile)) {
      hints.push(`'sound-file': <${formatGVariantSingleQuoted(soundFile)}>`)
    }
  }

  return `{${hints.join(', ')}}`
}

function pruneNotificationActionMaps(now = Date.now()) {
  for (const [id, entry] of notificationActionMaps) {
    if (now - entry.at > ACTION_MAP_TTL_MS) notificationActionMaps.delete(id)
  }
  while (notificationActionMaps.size > MAX_ACTION_MAPS) {
    const oldest = notificationActionMaps.keys().next().value
    if (oldest === undefined) break
    notificationActionMaps.delete(oldest)
  }
}

function storeNotificationActions(notificationId, list) {
  if (!Number.isSafeInteger(notificationId) || notificationId <= 0) return false
  if (!Array.isArray(list) || list.length === 0) return false
  const now = Date.now()
  pruneNotificationActionMaps(now)
  const actions = new Map()
  for (const entry of list) {
    if (entry && typeof entry.key === 'string' && entry.action) {
      actions.set(entry.key, entry.action)
    }
  }
  if (actions.size === 0) return false
  if (notificationActionMaps.has(notificationId)) notificationActionMaps.delete(notificationId)
  notificationActionMaps.set(notificationId, { at: now, actions })
  while (notificationActionMaps.size > MAX_ACTION_MAPS) {
    const oldest = notificationActionMaps.keys().next().value
    if (oldest === undefined) break
    notificationActionMaps.delete(oldest)
  }
  return true
}

/**
 * Consume one in-memory action payload for a notification id + opaque action key.
 * Returns the structured action payload or null (single-use / pruned on close).
 */
export function takeLinuxNotificationAction(notificationId, actionKey) {
  try {
    if (!Number.isSafeInteger(notificationId) || notificationId <= 0) return null
    if (typeof actionKey !== 'string' || !actionKey) return null
    pruneNotificationActionMaps(Date.now())
    const entry = notificationActionMaps.get(notificationId)
    if (!entry) return null
    const action = entry.actions.get(actionKey)
    if (action === undefined) return null
    entry.actions.delete(actionKey)
    if (entry.actions.size === 0) notificationActionMaps.delete(notificationId)
    return action
  } catch {
    return null
  }
}

/** Prune all stale in-memory action payloads for a closed notification id. */
export function pruneLinuxNotificationActions(notificationId) {
  try {
    if (!Number.isSafeInteger(notificationId) || notificationId <= 0) return false
    const had = notificationActionMaps.delete(notificationId)
    pruneNotificationActionMaps(Date.now())
    return had
  } catch {
    return false
  }
}

/** Number of notification ids with live in-memory action maps (bounded <= 200). */
export function pendingLinuxActionCount() {
  try {
    pruneNotificationActionMaps(Date.now())
    return notificationActionMaps.size
  } catch {
    return 0
  }
}

function clearAllNotificationActions() {
  notificationActionMaps.clear()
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
    appIcon = '',
    openLabel = '',
    category = '',
    desktopEntry = 'dsh',
    resident,
    soundName = '',
    soundFile = '',
    ttsPlaying = false,
    pluginAudio = false,
    customAudioPlaying,
    approvalActions = [],
    env = process.env,
    spawnFn,
    whichFn,
    fsExistsFn,
    getuidFn,
    runnerFn,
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
  const normalizedApproval = normalizeApprovalActions(approvalActions)

  const hasTag = typeof tag === 'string' && tag.length > 0
  const key = `${group || 'dsh-notification'}:${tag || ''}`
  const replacesId = hasTag ? lruGet(key) : 0

  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const limitMs = positiveTimeout(timeoutMs, 8000)
  const busEnv = busEnvFor(safeEnv, info)
  const hasBin = typeof whichFn === 'function' ? whichFn : defaultWhich(safeEnv)

  const runNotifySend = async () => {
    // Fallback: notify-send. `--` protects titles/body starting with `-`.
    const args = ['--app-name', effectiveAppName, '--urgency', urgency.name]
    if (sticky) args.push('--expire-time', '0')
    args.push('--', safeTitle, safeBody)

    const run = await runChild(doSpawn, 'notify-send', args, { env: busEnv, timeoutMs: limitMs })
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
      const busUnavailable = DBUS_UNAVAILABLE_RE.test(`${run.error || ''} ${run.stderrTail || ''}`)
      return {
        ok: false,
        backend: 'notify-send',
        id: null,
        code: run.code,
        stderrTail: run.stderrTail,
        error: err,
        timeout: false,
        unsupported: busUnavailable,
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
      ...(normalizedApproval.length > 0 ? { approvalActionsAttached: false } : {}),
    }
  }

  if (info.backend === 'gdbus') {
    const wantsDefaultAction =
      includeDefaultAction === true &&
      typeof clickUrl === 'string' &&
      CLICK_URL_RE.test(clickUrl)

    let caps = null
    let approvalSupported = false
    if (normalizedApproval.length > 0) {
      caps = await probeLinuxCapabilities({
        env: busEnv,
        spawnFn,
        whichFn,
        fsExistsFn,
        getuidFn,
        runnerFn,
        timeoutMs: Math.min(limitMs, DEFAULT_GDBUS_CALL_TIMEOUT_MS * 2),
        includeDnd: false,
        refresh: opts.refreshCapabilities === true,
      })
      approvalSupported = Boolean(caps && caps.supportsActions === true)
    }
    const knownCaps = caps || peekCachedLinuxCapabilities(busEnv)
    const emittedApproval = approvalSupported ? normalizedApproval : []
    const effectiveOpenLabel = normalizeActionLabel(openLabel) || 'Open'
    const actionsGVariant = buildActionsGVariant(
      wantsDefaultAction,
      effectiveOpenLabel,
      emittedApproval,
    )
    const appIconValue = resolveLinuxAppIcon(appIcon, fsExistsFn)

    const pluginAudioActive =
      customAudioPlaying === true ||
      ttsPlaying === true ||
      pluginAudio === true ||
      opts.tts === true ||
      opts.ttsActive === true ||
      opts.audioPlaying === true ||
      opts.pluginAudioPlaying === true ||
      (customAudioPlaying !== false &&
        typeof audioFile === 'string' &&
        audioFile.trim() !== '')

    const hintsGVariant = buildNotifyHints({
      urgency,
      kind,
      sticky,
      category,
      desktopEntry,
      resident,
      sound,
      soundName,
      soundFile,
      pluginAudioActive,
      knownCaps,
    })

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
      formatGVariantString(appIconValue),
      formatGVariantString(safeTitle),
      formatGVariantString(safeBody),
      actionsGVariant,
      hintsGVariant,
      String(expireTimeout),
    ]
    const run = await runChild(doSpawn, 'gdbus', args, { env: busEnv, timeoutMs: limitMs })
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
      const busUnavailable = DBUS_UNAVAILABLE_RE.test(`${run.error || ''} ${run.stderrTail || ''}`)
      if (busUnavailable && safeHas(hasBin, 'notify-send')) {
        const fb = await runNotifySend()
        if (fb.ok) return fb
        return { ...fb, unsupported: true }
      }
      return {
        ok: false,
        backend: 'gdbus',
        id: null,
        code: run.code,
        stderrTail: run.stderrTail,
        error: err,
        timeout: false,
        unsupported: busUnavailable,
      }
    }
    const id = parseNotifyId(run.stdout)
    if (hasTag) lruSet(key, id && id > 0 ? id : 0)
    if (replacesId > 0 && replacesId !== id) pruneLinuxNotificationActions(replacesId)
    if (emittedApproval.length > 0 && Number.isSafeInteger(id) && id > 0) {
      storeNotificationActions(id, emittedApproval)
    }
    return {
      ok: true,
      backend: 'gdbus',
      id,
      code: 0,
      stderrTail: run.stderrTail,
      error: '',
      timeout: false,
      unsupported: false,
      ...(normalizedApproval.length > 0 ? { approvalActionsAttached: approvalSupported } : {}),
    }
  }

  return runNotifySend()
}

function audioArgs(player, audioFile, volume) {
  switch (player) {
    case 'pw-play':
      return ['--volume', (volume / 100).toFixed(2), '--', audioFile]
    case 'paplay':
      return ['--volume', String(Math.round((volume / 100) * 65536)), '--', audioFile]
    case 'ffplay':
      return ['-nodisp', '-autoexit', '-loglevel', 'error', '-volume', String(Math.round(volume)), '--', audioFile]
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
  let player = info.audioBackend
  if (!player || player === 'none') {
    return { ok: false, backend: 'none', code: null, error: 'no-audio-backend', timeout: false }
  }
  const hasBin = typeof whichFn === 'function' ? whichFn : defaultWhich(safeEnv)
  const hasFfplay = safeHas(hasBin, 'ffplay')
  const isFfplayOnlyExt = FFPLAY_ONLY_EXT_RE.test(audioFile)

  if ((player === 'pw-play' || player === 'paplay') && isFfplayOnlyExt && hasFfplay) {
    player = 'ffplay'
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
  const limitMs = positiveTimeout(timeoutMs, 12000)
  const run = await runChild(doSpawn, player, args, {
    env: safeEnv,
    timeoutMs: limitMs,
  })
  if (run.timeout) {
    return { ok: false, backend: player, code: null, error: 'timeout', timeout: true }
  }
  if (run.error || run.code !== 0) {
    const errText = `${run.error || ''} ${run.stderrTail || ''}`
    const canFallbackFfplay =
      (player === 'pw-play' || player === 'paplay') &&
      hasFfplay &&
      (isFfplayOnlyExt || DECODE_ERROR_RE.test(errText))
    if (canFallbackFfplay) {
      const ffArgs = audioArgs('ffplay', audioFile, volume)
      const ffRun = await runChild(doSpawn, 'ffplay', ffArgs, {
        env: safeEnv,
        timeoutMs: limitMs,
      })
      if (ffRun.timeout) {
        return { ok: false, backend: 'ffplay', fallbackFrom: player, code: null, error: 'timeout', timeout: true }
      }
      if (ffRun.error || ffRun.code !== 0) {
        return {
          ok: false,
          backend: 'ffplay',
          fallbackFrom: player,
          code: ffRun.code,
          error: ffRun.error || ffRun.stderrTail.trim().slice(0, 240) || `exit-${ffRun.code}`,
          timeout: false,
        }
      }
      return { ok: true, backend: 'ffplay', fallbackFrom: player, code: 0, error: '', timeout: false }
    }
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

function mapLinuxTtsLang(lang, backend) {
  if (!lang) return ''
  const lower = lang.toLowerCase()
  if (backend === 'spd-say') {
    if (lower === 'zh-hant' || lower === 'zh-hant-tw') return 'zh-TW'
    if (lower === 'zh-hans' || lower === 'zh-hans-cn') return 'zh-CN'
    if (lower === 'zh') return 'zh'
    return lang
  }
  // espeak-ng / espeak use `cmn` for Mandarin Chinese
  if (
    lower === 'zh-hant' ||
    lower === 'zh-hant-tw' ||
    lower === 'zh-tw' ||
    lower === 'zh' ||
    lower === 'zh-cn' ||
    lower === 'zh-hans' ||
    lower === 'zh-hans-cn'
  ) {
    return 'cmn'
  }
  return lang
}

/**
 * Speak text on Linux through spd-say / espeak-ng / espeak (pure spawn, no shell).
 * Never throws; returns a structured result so the Host can silently skip TTS.
 */
export async function speakLinuxText({
  text,
  lang = '',
  voice = '',
  rate = 0,
  ttsRate,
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
    const safeLang = LANG_RE.test(langRaw) ? mapLinuxTtsLang(langRaw, backend) : ''
    const voiceRaw = typeof voice === 'string' ? voice.trim() : ''
    const safeVoice =
      voiceRaw && VOICE_RE.test(voiceRaw) && !ANY_CONTROL_RE.test(voiceRaw) ? voiceRaw : ''
    const rateNum = Number(rate)
    const hasLegacyRate = Number.isFinite(rateNum) && rateNum !== 0
    const hasTtsRate =
      ttsRate !== undefined &&
      ttsRate !== null &&
      ttsRate !== '' &&
      Number.isFinite(Number(ttsRate))
    const normalizedTtsRate = hasTtsRate
      ? clampNumber(Number(ttsRate), 0.5, 2.0, 1.0)
      : 1.0

    const args = []
    if (backend === 'spd-say') {
      args.push('--wait')
      if (safeLang) args.push('-l', safeLang)
      if (safeVoice) args.push('-y', safeVoice)
      if (hasTtsRate) {
        args.push(
          '-r',
          String(clampNumber(Math.round((normalizedTtsRate - 1) * 100), -100, 100, 0)),
        )
      } else if (hasLegacyRate) {
        args.push('-r', String(Math.round(clampNumber(rateNum, -100, 100, 0))))
      }
    } else {
      if (safeVoice) args.push('-v', safeVoice)
      else if (safeLang) args.push('-v', safeLang)
      if (hasTtsRate) {
        args.push(
          '-s',
          String(clampNumber(Math.round(normalizedTtsRate * 175), 80, 360, 175)),
        )
      } else if (hasLegacyRate) {
        args.push('-s', String(Math.round(clampNumber(rateNum, 80, 360, 175))))
      }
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

function buildPreviewWav({
  durationMs = 260,
  sampleRate = 22050,
  freq = 880,
  amplitude = 0.32,
} = {}) {
  const ms = clampNumber(durationMs, 30, 2000, 260)
  const rate = Math.round(clampNumber(sampleRate, 8000, 48000, 22050))
  const hz = clampNumber(freq, 100, 4000, 880)
  const amp = clampNumber(amplitude, 0.02, 0.8, 0.32)
  const sampleCount = Math.max(1, Math.round((rate * ms) / 1000))
  const dataBytes = sampleCount * 2
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataBytes, 40)
  const fadeSamples = Math.max(1, Math.round(rate * 0.02))
  for (let i = 0; i < sampleCount; i++) {
    const t = i / rate
    const envIn = Math.min(1, i / fadeSamples)
    const envOut = Math.min(1, (sampleCount - 1 - i) / fadeSamples)
    const env = Math.max(0, Math.min(envIn, envOut))
    const sample = Math.round(Math.sin(2 * Math.PI * hz * t) * amp * env * 32767)
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, sample)), 44 + i * 2)
  }
  return buf
}

/**
 * Preview a Freedesktop sound name: prefer `canberra-gtk-play --id`, otherwise
 * synthesize a short WAV and play it with pw-play/paplay/aplay/ffplay.
 * Never throws; always removes the temporary WAV.
 */
export async function previewLinuxSound(soundName, opts = {}) {
  const {
    env = process.env,
    spawnFn,
    whichFn,
    timeoutMs = 8000,
    tmpDir = '',
    volume = 100,
    soundVolume,
  } = opts && typeof opts === 'object' ? opts : {}
  const safeEnv = env && typeof env === 'object' ? env : {}
  const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
  const limitMs = positiveTimeout(timeoutMs, 8000)

  const vol = clampVolume(soundVolume !== undefined ? soundVolume : volume)
  if (vol === 0) {
    return { ok: true, skipped: true, backend: 'muted', code: 0, error: '', timeout: false }
  }

  const rawName = typeof soundName === 'string' ? sanitizeStrictText(soundName) : ''
  if (rawName.toLowerCase() === 'none') {
    return { ok: true, skipped: true, backend: 'none', code: 0, error: '', timeout: false }
  }
  if (!rawName || !SOUND_NAME_RE.test(rawName)) {
    return {
      ok: false,
      backend: 'none',
      code: null,
      error: 'invalid-sound-name',
      timeout: false,
    }
  }

  const mappedName = mapSoundToLinuxName(rawName)
  if (!mappedName) {
    return { ok: true, skipped: true, backend: 'none', code: 0, error: '', timeout: false }
  }

  const has = (name) => safeHas(typeof whichFn === 'function' ? whichFn : defaultWhich(safeEnv), name)
  let fallbackFrom = ''
  if (has('canberra-gtk-play')) {
    const run = await runChild(doSpawn, 'canberra-gtk-play', ['--id', mappedName], {
      env: safeEnv,
      timeoutMs: limitMs,
    })
    if (run.timeout) {
      return { ok: false, backend: 'canberra-gtk-play', code: null, error: 'timeout', timeout: true }
    }
    if (!run.error && run.code === 0) {
      return { ok: true, backend: 'canberra-gtk-play', code: 0, error: '', timeout: false }
    }
    // If canberra-gtk-play fails (e.g. sound theme lacks id), fall back to synthesized WAV player when available.
    const hasWavFallback = PREVIEW_WAV_PLAYERS.some((candidate) => has(candidate))
    if (!hasWavFallback) {
      return {
        ok: false,
        backend: 'canberra-gtk-play',
        code: run.code,
        error: run.error || run.stderrTail.trim().slice(0, 240) || `exit-${run.code}`,
        timeout: false,
      }
    }
    fallbackFrom = 'canberra-gtk-play'
  }

  let player = 'none'
  for (const candidate of PREVIEW_WAV_PLAYERS) {
    if (has(candidate)) {
      player = candidate
      break
    }
  }
  if (player === 'none') {
    return { ok: false, backend: 'none', code: null, error: 'no-audio-backend', timeout: false }
  }

  const baseDir = typeof tmpDir === 'string' && tmpDir ? tmpDir : tmpdir()
  const safePid = Number.isFinite(Number(process.pid)) ? String(process.pid) : '0'
  const nonce = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`
  const wavPath = join(baseDir, `dsh-preview-${safePid}-${nonce}.wav`)
  let wrote = false
  try {
    writeFileSync(wavPath, buildPreviewWav())
    wrote = true
    let args
    if (player === 'pw-play') args = ['--volume', (vol / 100).toFixed(2), '--', wavPath]
    else if (player === 'paplay') args = ['--volume', String(Math.round((vol / 100) * 65536)), '--', wavPath]
    else if (player === 'aplay') args = ['-q', '--', wavPath]
    else args = ['-nodisp', '-autoexit', '-loglevel', 'error', '-volume', String(Math.round(vol)), '--', wavPath]

    const run = await runChild(doSpawn, player, args, { env: safeEnv, timeoutMs: limitMs })
    if (run.timeout) {
      return {
        ok: false,
        backend: player,
        ...(fallbackFrom ? { fallbackFrom } : {}),
        code: null,
        error: 'timeout',
        timeout: true,
        synthesized: true,
      }
    }
    if (run.error || run.code !== 0) {
      return {
        ok: false,
        backend: player,
        ...(fallbackFrom ? { fallbackFrom } : {}),
        code: run.code,
        error: run.error || run.stderrTail.trim().slice(0, 240) || `exit-${run.code}`,
        timeout: false,
        synthesized: true,
      }
    }
    return {
      ok: true,
      backend: player,
      ...(fallbackFrom ? { fallbackFrom } : {}),
      code: 0,
      error: '',
      timeout: false,
      synthesized: true,
    }
  } catch (err) {
    return {
      ok: false,
      backend: player,
      code: null,
      error: String(err?.message || err || 'preview-sound-failed'),
      timeout: false,
      synthesized: false,
    }
  } finally {
    if (wrote) {
      try {
        unlinkSync(wavPath)
      } catch {
        /* ignore */
      }
    }
  }
}

function parseSpdVoices(stdout) {
  const voices = []
  const seen = new Set()
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (/^(name|language|voices?|available)\b/i.test(line)) continue
    if (/^[-=]+$/.test(line)) continue
    let lang = ''
    let name = ''
    const parenMatch = /^(.*?)\s*\(([A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?)\)\s*$/.exec(line)
    if (parenMatch) {
      name = parenMatch[1].trim()
      lang = parenMatch[2]
      const tokens = name.split(/\s+/)
      if (tokens.length > 1 && LANG_RE.test(tokens[0]) && name.startsWith(`${tokens[0]} `)) {
        name = tokens.slice(1).join(' ').trim()
      }
    } else {
      const tokens = line.split(/\s+/)
      const first = tokens[0] || ''
      if (LANG_RE.test(first)) {
        lang = first
        name = tokens.slice(1).join(' ').trim()
      } else if (tokens.length > 1 && LANG_RE.test(tokens[tokens.length - 1])) {
        lang = tokens[tokens.length - 1]
        name = tokens.slice(0, -1).join(' ').trim()
      } else {
        continue
      }
    }
    if (!lang || !name) continue
    const key = `${lang}\u0000${name}`
    if (seen.has(key)) continue
    seen.add(key)
    voices.push({ name: name.slice(0, 200), lang: lang.slice(0, 16) })
  }
  return voices
}

function parseEspeakVoices(stdout) {
  const voices = []
  const seen = new Set()
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    // Table rows start with a numeric priority then language, gender/age, voice name...
    const m = /^\d+\s+(\S+)\s+(\S+)\s+(.+)$/.exec(line)
    if (!m) continue
    const lang = m[1]
    if (!LANG_RE.test(lang)) continue
    const rest = m[3].trim()
    const parts = rest.split(/\s{2,}/)
    let name = (parts[0] || '').trim()
    if (!name) {
      const tokens = rest.split(/\s+/)
      name = tokens[0] || ''
    }
    if (!name) continue
    const key = `${lang}\u0000${name}`
    if (seen.has(key)) continue
    seen.add(key)
    voices.push({ name: name.slice(0, 200), lang: lang.slice(0, 16) })
  }
  return voices
}

/**
 * List installed TTS voices via spd-say -L / espeak-ng --voices / espeak --voices.
 * Bounded timeout; never throws; returns structured `{ ok, backend, voices:[{name,lang}], error }`.
 */
export async function listLinuxVoices({
  env = process.env,
  spawnFn,
  whichFn,
  timeoutMs = 5000,
} = {}) {
  try {
    const safeEnv = env && typeof env === 'object' ? env : {}
    const backend = findBackend(TTS_BACKENDS, whichFn, safeEnv)
    if (backend === 'none') {
      return { ok: false, unsupported: true, backend: 'none', voices: [], error: 'linux-tts-unavailable' }
    }
    const args = backend === 'spd-say' ? ['-L'] : ['--voices']
    const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
    const run = await runChild(doSpawn, backend, args, {
      env: safeEnv,
      timeoutMs: positiveTimeout(timeoutMs, 5000),
    })
    if (run.timeout) {
      return { ok: false, backend, voices: [], error: 'timeout' }
    }
    if (run.error) {
      return { ok: false, backend, voices: [], error: run.error }
    }
    if (run.code !== 0) {
      return {
        ok: false,
        backend,
        voices: [],
        error: run.stderrTail.trim().slice(0, 240) || `exit-${run.code}`,
      }
    }
    const voices =
      backend === 'spd-say'
        ? parseSpdVoices(run.stdout)
        : parseEspeakVoices(run.stdout)
    return { ok: true, backend, voices, error: '' }
  } catch (err) {
    return {
      ok: false,
      backend: 'none',
      voices: [],
      error: String(err?.message || err || 'linux-voices-failed'),
    }
  }
}

/**
 * Pick a local audio file with zenity / kdialog / qarma (requires DISPLAY/WAYLAND_DISPLAY).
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
    if (backend === 'zenity' || backend === 'qarma') {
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
        '--title',
        cleanPrompt,
        '--filter',
        `${PICKER_AUDIO_FILTER}|Audio files`,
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
    if (
      run.code === 1 &&
      /cannot open display|Failed to open display/i.test(String(run.stderrTail || ''))
    ) {
      return {
        ok: false,
        unsupported: true,
        cancelled: false,
        path: '',
        backend,
        error: 'linux-display-unavailable',
      }
    }
    const cancelCode =
      run.code === 1 || ((backend === 'zenity' || backend === 'qarma') && run.code === 5)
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
const CLOSED_NAME_RE = /\bNotificationClosed\b/
const GDBUS_CLOSED_RE =
  /\bNotificationClosed\b\s*\(\s*uint32\s+(\d+)\s*,\s*uint32\s+(\d+)\s*,?\s*\)/
const DBUS_MON_CLOSED_RE =
  /\bNotificationClosed\b[\s\S]*?\buint32\s+(\d+)\b[\s\S]*?\buint32\s+(\d+)\b/
const GDBUS_ACTIVATION_TOKEN_RE =
  /ActivationToken\s*\(\s*uint32\s+(\d+)\s*,\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*\)/
const DBUS_MON_ACTIVATION_TOKEN_RE =
  /ActivationToken\b[\s\S]*?\buint32\s+(\d+)\b[\s\S]*?\bstring\s+"((?:[^"\\]|\\.)*)"/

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

function buildNotificationClosed(id, reason) {
  if (!Number.isSafeInteger(id) || id < 0) return null
  if (!Number.isSafeInteger(reason) || reason < 0) return null
  return { id, reason }
}

/**
 * Parse a `dbus-monitor` or `gdbus monitor` NotificationClosed signal.
 * Returns `{ id, reason }` (safe non-negative integers) or `null`; never throws.
 */
export function parseNotificationClosedSignal(line) {
  try {
    if (typeof line !== 'string' || line.length === 0) return null
    const nameAt = CLOSED_NAME_RE.exec(line)
    if (!nameAt) return null
    const gdbus = GDBUS_CLOSED_RE.exec(line)
    if (gdbus) return buildNotificationClosed(Number(gdbus[1]), Number(gdbus[2]))
    const rest = line.slice(nameAt.index + nameAt[0].length)
    if (/^\s*\(/.test(rest)) return null
    const mon = DBUS_MON_CLOSED_RE.exec(line)
    if (mon) return buildNotificationClosed(Number(mon[1]), Number(mon[2]))
    return null
  } catch {
    return null
  }
}

function buildActivationToken(id, rawToken) {
  if (!Number.isSafeInteger(id) || id < 0) return null
  const token = unescapeSignalString(rawToken)
  if (!token || token.length > MAX_ACTIVATION_TOKEN_LEN) return null
  if (ANY_CONTROL_RE.test(token)) return null
  return { id, token }
}

/**
 * Parse a `dbus-monitor` or `gdbus monitor` ActivationToken signal (Wayland xdg-activation).
 * Returns `{ id, token }` or `null`; never throws.
 */
export function parseActivationTokenSignal(line) {
  try {
    if (typeof line !== 'string' || line.length === 0) return null
    if (!line.includes('ActivationToken')) return null
    const gdbus = GDBUS_ACTIVATION_TOKEN_RE.exec(line)
    if (gdbus) {
      const raw = gdbus[2] !== undefined ? gdbus[2] : gdbus[3]
      return buildActivationToken(Number(gdbus[1]), raw)
    }
    const mon = DBUS_MON_ACTIVATION_TOKEN_RE.exec(line)
    if (mon) return buildActivationToken(Number(mon[1]), mon[2])
    return null
  } catch {
    return null
  }
}

/**
 * Raise/focus the DSH desktop window on Linux via `xdg-open dsh://open` (shell: false),
 * passing `XDG_ACTIVATION_TOKEN` when a Wayland activation token is available. Fail-open.
 */
export async function raiseLinuxDshWindow({
  activationToken = '',
  url = 'dsh://open',
  env = process.env,
  spawnFn,
  whichFn,
  timeoutMs = 5000,
} = {}) {
  try {
    const safeEnv = env && typeof env === 'object' ? env : {}
    if (typeof whichFn === 'function' && !safeHas(whichFn, 'xdg-open')) {
      return { ok: false, unsupported: true, backend: 'none', error: 'xdg-open-unavailable' }
    }
    const targetUrl = typeof url === 'string' && CLICK_URL_RE.test(url) ? url : 'dsh://open'
    const rawToken = typeof activationToken === 'string' ? activationToken.trim() : ''
    const safeToken =
      rawToken && rawToken.length <= MAX_ACTIVATION_TOKEN_LEN && !ANY_CONTROL_RE.test(rawToken)
        ? rawToken
        : ''
    const launchEnv = safeToken ? { ...safeEnv, XDG_ACTIVATION_TOKEN: safeToken } : safeEnv
    const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
    const run = await runChild(doSpawn, 'xdg-open', [targetUrl], {
      env: launchEnv,
      timeoutMs: positiveTimeout(timeoutMs, 5000),
    })
    if (run.timeout) {
      return { ok: false, backend: 'xdg-open', code: null, error: 'timeout', timeout: true }
    }
    if (run.error || run.code !== 0) {
      return {
        ok: false,
        backend: 'xdg-open',
        code: run.code,
        error: run.error || run.stderrTail.trim().slice(0, 240) || `exit-${run.code}`,
        timeout: false,
      }
    }
    return { ok: true, backend: 'xdg-open', code: 0, error: '', timeout: false }
  } catch (err) {
    return {
      ok: false,
      backend: 'xdg-open',
      code: null,
      error: String(err?.message || err || 'raise-window-failed'),
      timeout: false,
    }
  }
}

/**
 * Lifecycle-managed, memory-bounded monitor for Freedesktop ActionInvoked /
 * NotificationClosed signals (via `gdbus monitor`). Never throws on signals or
 * callbacks; callers should invoke `stop()` when the Host shuts down.
 */
export function createLinuxActionMonitor(options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const {
    onAction,
    onClose,
    env = process.env,
    spawnFn,
    whichFn,
    fsExistsFn,
    getuidFn,
    ttlMs = 30 * 60 * 1000,
    maxTracked = 200,
    restartDelayMs = 1000,
    maxRestartDelayMs = 60000,
    maxRestarts,
    degradeAfterRestarts = 5,
    healthyResetMs = HEALTHY_RESET_MS,
    killGraceMs = 3000,
    nowFn,
    logger,
  } = opts

  const ttl =
    Number.isFinite(Number(ttlMs)) && Number(ttlMs) >= 0 ? Number(ttlMs) : 30 * 60 * 1000
  const trackedCap =
    Number.isFinite(Number(maxTracked)) && Number(maxTracked) >= 0
      ? Math.floor(Number(maxTracked))
      : 200
  const baseRestartDelay =
    Number.isFinite(Number(restartDelayMs)) && Number(restartDelayMs) >= 0
      ? Number(restartDelayMs)
      : 1000
  const maxRestartDelay =
    Number.isFinite(Number(maxRestartDelayMs)) && Number(maxRestartDelayMs) >= 0
      ? Number(maxRestartDelayMs)
      : 60000
  // No permanent death cap by default: steady bounded retry (1s -> 2s -> ... -> 60s).
  const restartCap =
    maxRestarts !== undefined && Number.isFinite(Number(maxRestarts)) && Number(maxRestarts) >= 0
      ? Math.floor(Number(maxRestarts))
      : Infinity
  const degradeAfter =
    Number.isFinite(Number(degradeAfterRestarts)) && Number(degradeAfterRestarts) >= 0
      ? Math.floor(Number(degradeAfterRestarts))
      : 5
  const killGrace =
    Number.isFinite(Number(killGraceMs)) && Number(killGraceMs) >= 0
      ? Number(killGraceMs)
      : 3000
  const healthyReset =
    Number.isFinite(Number(healthyResetMs)) && Number(healthyResetMs) >= 0
      ? Number(healthyResetMs)
      : HEALTHY_RESET_MS

  const tracked = new Map()
  const activationTokens = new Map()
  let activeChild = null
  let stopped = false
  let restarts = 0
  let lastError = null
  let restartTimer = null
  let healthyTimer = null
  let killTimer = null

  const clearHealthyTimer = () => {
    if (healthyTimer) {
      clearTimeout(healthyTimer)
      healthyTimer = null
    }
  }

  const log = (msg) => {
    if (typeof logger !== 'function') return
    try {
      logger(String(msg))
    } catch {
      /* ignore logger failures */
    }
  }

  const readNow = () => {
    try {
      const value = typeof nowFn === 'function' ? nowFn() : Date.now()
      const n = Number(value)
      return Number.isFinite(n) ? n : Date.now()
    } catch {
      return Date.now()
    }
  }

  const pruneExpired = (at) => {
    for (const [id, entry] of tracked) {
      if (at - entry.at > ttl) tracked.delete(id)
    }
    for (const [id, entry] of activationTokens) {
      if (at - entry.at > ACTIVATION_TOKEN_TTL_MS) activationTokens.delete(id)
    }
  }

  const handleActivationToken = (signal) => {
    const at = readNow()
    pruneExpired(at)
    if (activationTokens.has(signal.id)) activationTokens.delete(signal.id)
    activationTokens.set(signal.id, { token: signal.token, at })
    while (activationTokens.size > trackedCap) {
      const oldest = activationTokens.keys().next().value
      if (oldest === undefined) break
      activationTokens.delete(oldest)
    }
  }

  const invokeCallback = (fn, payload, label) => {
    if (typeof fn !== 'function') return
    try {
      fn(payload)
    } catch (err) {
      log(
        `linux action monitor ${label} callback error: ${String(err?.message || err || 'callback-error')}`,
      )
    }
  }

  const handleAction = (signal) => {
    const at = readNow()
    pruneExpired(at)
    // Consume structured action payload (if any) even for untracked ids to avoid leaks.
    const action = takeLinuxNotificationAction(signal.id, signal.actionKey)
    const tokenEntry = activationTokens.get(signal.id)
    const activationToken =
      tokenEntry && at - tokenEntry.at <= ACTIVATION_TOKEN_TTL_MS ? tokenEntry.token : ''
    if (tokenEntry) activationTokens.delete(signal.id)
    const entry = tracked.get(signal.id)
    if (!entry) return
    if (at - entry.at > ttl) {
      tracked.delete(signal.id)
      pruneLinuxNotificationActions(signal.id)
      return
    }
    // Keep tracked entry alive on default/open actions so resident notifications remain clickable;
    // terminal actions (reject/approve/other) or NotificationClosed/TTL prune it.
    const isNonTerminal =
      signal.actionKey === 'default' ||
      signal.actionKey === 'open' ||
      (action && (action.op === 'open' || action.op === 'open-approval'))
    if (!isNonTerminal) {
      tracked.delete(signal.id)
    }
    invokeCallback(
      onAction,
      {
        id: signal.id,
        notificationId: signal.id,
        actionKey: signal.actionKey,
        action: action || null,
        meta: entry.meta,
        ...(activationToken ? { activationToken } : {}),
      },
      'onAction',
    )
  }

  const handleClosed = (signal) => {
    const at = readNow()
    pruneExpired(at)
    // Always prune stale action maps and activation tokens on close.
    pruneLinuxNotificationActions(signal.id)
    activationTokens.delete(signal.id)
    const entry = tracked.get(signal.id)
    if (!entry) return
    if (at - entry.at > ttl) {
      tracked.delete(signal.id)
      return
    }
    tracked.delete(signal.id)
    invokeCallback(
      onClose,
      {
        id: signal.id,
        notificationId: signal.id,
        reason: signal.reason,
        meta: entry.meta,
      },
      'onClose',
    )
  }

  const currentEnv = () => (env && typeof env === 'object' ? env : {})

  const nextBackoffMs = (attempt) => {
    const exponent = Math.max(0, Math.min(20, attempt - 1))
    const raw = baseRestartDelay * Math.pow(2, exponent)
    if (!Number.isFinite(raw)) return maxRestartDelay
    return Math.min(maxRestartDelay, raw)
  }

  const scheduleRestart = () => {
    if (stopped) return
    if (restarts >= restartCap) return
    restarts += 1
    if (restarts === degradeAfter) {
      log(`linux action monitor degraded after ${restarts} restarts; retrying with bounded backoff`)
    }
    if (restartTimer) {
      clearTimeout(restartTimer)
      restartTimer = null
    }
    const delay = nextBackoffMs(restarts)
    restartTimer = setTimeout(() => {
      restartTimer = null
      if (stopped) return
      const res = spawnMonitor()
      if (!res.ok) scheduleRestart()
    }, delay)
    try {
      restartTimer.unref?.()
    } catch {
      /* ignore */
    }
  }

  const spawnMonitor = (detectedInfo) => {
    const safeEnv = currentEnv()
    const info = detectedInfo || detectLinuxEnv({ env: safeEnv, whichFn, fsExistsFn, getuidFn })
    const busEnv = busEnvFor(safeEnv, info)
    const doSpawn = typeof spawnFn === 'function' ? spawnFn : nodeSpawn
    let child = null
    try {
      child = doSpawn('gdbus', GDBUS_MONITOR_ARGS.slice(), {
        shell: false,
        env: busEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (err) {
      lastError = String(err?.message || err || 'spawn-failed')
      log(`linux action monitor spawn failed: ${lastError}`)
      return { ok: false, error: lastError }
    }
    if (!child || typeof child.on !== 'function') {
      lastError = 'invalid-child-process'
      log(`linux action monitor spawn failed: ${lastError}`)
      return { ok: false, error: lastError }
    }

    activeChild = child
    try {
      if (typeof child.unref === 'function') child.unref()
    } catch {
      /* ignore */
    }

    let lineBuf = ''
    let blockLines = []
    let blockBytes = 0
    let stderrTail = ''
    let settled = false

    const processBlock = (block) => {
      const tok = parseActivationTokenSignal(block)
      if (tok) handleActivationToken(tok)
      const action = parseActionInvokedSignal(block)
      if (action) handleAction(action)
      const closed = parseNotificationClosedSignal(block)
      if (closed) handleClosed(closed)
    }

    const processLine = (rawLine) => {
      if (activeChild !== child) return
      const line = typeof rawLine === 'string' ? rawLine : String(rawLine ?? '')
      const bounded = line.length > MAX_MONITOR_LINE ? trimTailBytes(line, MAX_MONITOR_LINE) : line
      if (bounded) {
        const tok = parseActivationTokenSignal(bounded)
        if (tok) handleActivationToken(tok)
        const action = parseActionInvokedSignal(bounded)
        if (action) handleAction(action)
        const closed = parseNotificationClosedSignal(bounded)
        if (closed) handleClosed(closed)
      }
      if (/^(?:signal|method call|method return|error)\b/.test(bounded)) {
        blockLines = [bounded]
        blockBytes = Buffer.byteLength(bounded, 'utf8')
        return
      }
      if (blockLines.length === 0) return
      if (bounded.trim() === '') {
        processBlock(blockLines.join('\n'))
        blockLines = []
        blockBytes = 0
        return
      }
      blockLines.push(bounded)
      blockBytes += Buffer.byteLength(bounded, 'utf8')
      if (blockBytes > MAX_MONITOR_BLOCK) {
        blockLines = []
        blockBytes = 0
        return
      }
      const blockText = blockLines.join('\n')
      const tok = parseActivationTokenSignal(blockText)
      if (tok) {
        handleActivationToken(tok)
        blockLines = []
        blockBytes = 0
        return
      }
      const action = parseActionInvokedSignal(blockText)
      if (action) {
        handleAction(action)
        blockLines = []
        blockBytes = 0
        return
      }
      const closed = parseNotificationClosedSignal(blockText)
      if (closed) {
        handleClosed(closed)
        blockLines = []
        blockBytes = 0
      }
    }

    const onStdout = (chunk) => {
      if (activeChild !== child) return
      try {
        lineBuf += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '')
        const parts = lineBuf.split(/\r?\n/)
        lineBuf = parts.pop() ?? ''
        for (const part of parts) processLine(part)
        if (lineBuf.length > MAX_MONITOR_LINE) {
          lineBuf = trimTailBytes(lineBuf, MAX_MONITOR_LINE)
        }
      } catch (err) {
        log(`linux action monitor stdout error: ${String(err?.message || err || 'stdout-error')}`)
      }
    }

    const onStderr = (chunk) => {
      if (activeChild !== child) return
      try {
        stderrTail = pushTail(stderrTail, chunk, MAX_MONITOR_STDERR)
      } catch {
        /* ignore */
      }
    }

    const handleExit = (detail) => {
      if (activeChild !== child || settled) return
      settled = true
      clearHealthyTimer()
      activeChild = null
      lastError = detail
      log(`linux action monitor exited unexpectedly: ${detail}`)
      scheduleRestart()
    }

    try {
      if (child.stdout && typeof child.stdout.on === 'function') {
        child.stdout.on('data', onStdout)
      }
      if (child.stderr && typeof child.stderr.on === 'function') {
        child.stderr.on('data', onStderr)
      }
      child.on('error', (err) => {
        handleExit(String(err?.message || err || 'child-error'))
      })
      const onProcessClose = (code, signal) => {
        const tail = stderrTail.trim().slice(0, 240)
        const detail =
          tail ||
          (signal
            ? `signal-${signal}`
            : `exit-${code === null || code === undefined ? 'null' : code}`)
        handleExit(detail)
      }
      child.on('close', onProcessClose)
    } catch (err) {
      clearHealthyTimer()
      activeChild = null
      lastError = String(err?.message || err || 'child-listener-failed')
      log(`linux action monitor listen failed: ${lastError}`)
      return { ok: false, error: lastError }
    }

    clearHealthyTimer()
    if (healthyReset > 0) {
      healthyTimer = setTimeout(() => {
        healthyTimer = null
        if (!stopped && activeChild === child) {
          restarts = 0
        }
      }, healthyReset)
      try {
        healthyTimer.unref?.()
      } catch {
        /* ignore */
      }
    }

    return { ok: true, child }
  }

  const start = () => {
    if (activeChild && !stopped) {
      return { ok: true, started: false, reason: 'already-running' }
    }
    if (restartTimer) {
      clearTimeout(restartTimer)
      restartTimer = null
    }
    clearHealthyTimer()
    stopped = false
    restarts = 0
    lastError = null
    const safeEnv = currentEnv()
    const info = detectLinuxEnv({ env: safeEnv, whichFn, fsExistsFn, getuidFn })
    if (!info.hasSessionBus) return { ok: false, started: false, reason: 'no-session-bus' }
    if (info.backend !== 'gdbus') return { ok: false, started: false, reason: 'no-gdbus' }
    const res = spawnMonitor(info)
    if (!res.ok) {
      // F-11：首次 spawn 同步失败不直接放弃，进入有界退避重试（stop() 可取消定时器）。
      scheduleRestart()
      return { ok: false, started: false, reason: 'spawn-failed', retrying: Boolean(restartTimer) }
    }
    return { ok: true, started: true }
  }

  const stop = () => {
    stopped = true
    clearHealthyTimer()
    if (restartTimer) {
      clearTimeout(restartTimer)
      restartTimer = null
    }
    if (killTimer) {
      clearTimeout(killTimer)
      killTimer = null
    }
    const child = activeChild
    activeChild = null
    if (child) {
      let exited = false
      const markExited = () => {
        exited = true
        if (killTimer) {
          clearTimeout(killTimer)
          killTimer = null
        }
      }
      try {
        if (typeof child.once === 'function') {
          child.once('close', markExited)
          child.once('exit', markExited)
        }
      } catch {
        /* ignore */
      }
      try {
        child.kill('SIGTERM')
      } catch {
        /* ignore */
      }
      // Escalate to SIGKILL after the grace period if the child refuses to die.
      killTimer = setTimeout(() => {
        killTimer = null
        if (exited) return
        try {
          if (typeof child.kill === 'function') child.kill('SIGKILL')
        } catch {
          /* ignore */
        }
      }, killGrace)
      try {
        killTimer.unref?.()
      } catch {
        /* ignore */
      }
    }
    tracked.clear()
    activationTokens.clear()
    clearAllNotificationActions()
  }

  const track = (notificationId, meta) => {
    if (!Number.isSafeInteger(notificationId) || notificationId <= 0) return false
    const at = readNow()
    pruneExpired(at)
    if (tracked.has(notificationId)) tracked.delete(notificationId)
    tracked.set(notificationId, { meta, at })
    while (tracked.size > trackedCap) {
      const oldest = tracked.keys().next().value
      if (oldest === undefined) break
      tracked.delete(oldest)
    }
    return true
  }

  const status = () => ({
    running: Boolean(activeChild && !stopped),
    stopped,
    trackedCount: tracked.size,
    restarts,
    lastError,
    degraded: Boolean(!stopped && restarts >= degradeAfter),
  })

  // F-11：Host 据此判断是否正在等待退避重试，避免重复 sync 时把仍在重试的实例 stop 丢弃。
  const isRetrying = () => Boolean(!stopped && restartTimer)

  return { start, stop, track, status, isRetrying }
}

function parseStrictBool(out) {
  const v = String(out || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .toLowerCase()
  if (v === 'true') return true
  if (v === 'false') return false
  return null
}

function parseGsettingsInvertedBool(out) {
  // show-banners=false / display-notifications=false means DND is active.
  const v = parseStrictBool(out)
  if (v === null) return null
  return !v
}

function parseGvariantBool(out) {
  const lower = String(out || '').toLowerCase()
  if (/\btrue\b/.test(lower)) return true
  if (/\bfalse\b/.test(lower)) return false
  return null
}

function parseMakoMode(out) {
  const v = String(out || '').toLowerCase()
  if (/\b(?:do-not-disturb|dnd)\b/.test(v)) return true
  if (/\bdefault\b/.test(v)) return false
  return null
}

function preferredDndOrder(serverName, desktop, isCinnamon, isGnomeLike) {
  const baseOrder = [
    'kde-gdbus',
    'gsettings',
    'cinnamon-gsettings',
    'dunstctl',
    'swaync',
    'xfconf',
    'mako',
  ]
  const srv = String(serverName || '').trim()
  const desk = String(desktop || '').trim()
  const front = []
  const add = (key) => {
    if (key && !front.includes(key)) front.push(key)
  }

  if (/gnome/i.test(srv)) add('gsettings')
  else if (/cinnamon/i.test(srv)) add('cinnamon-gsettings')
  else if (/dunst/i.test(srv)) add('dunstctl')
  else if (/swaync|swaynotificationcenter/i.test(srv)) add('swaync')
  else if (/mako/i.test(srv)) add('mako')
  else if (/plasma|kde/i.test(srv)) add('kde-gdbus')
  else if (/xfce4-notifyd|xfce/i.test(srv)) add('xfconf')

  if (isCinnamon) add('cinnamon-gsettings')
  else if (isGnomeLike) add('gsettings')
  else if (KDE_DESKTOP_RE.test(desk)) add('kde-gdbus')
  else if (/xfce/i.test(desk)) add('xfconf')
  else if (/sway/i.test(desk)) {
    add('swaync')
    add('mako')
    add('dunstctl')
  }

  for (const key of baseOrder) add(key)
  return front
}

/**
 * Probe Linux DND state across desktops, ordered by detected `serverName` /
 * `XDG_CURRENT_DESKTOP`. First definitive boolean wins; all errors/timeouts
 * fail open with active:null.
 */
export async function probeLinuxDnd({
  env = process.env,
  spawnFn,
  whichFn,
  fsExistsFn,
  getuidFn,
  runnerFn,
  serverName = '',
  timeoutMs = 3000,
} = {}) {
  const at = Date.now()
  const fail = (source, error) => {
    lastDndProbe = { active: null, source: source || 'none' }
    return { ok: false, active: null, source, error, at }
  }

  try {
    const safeEnv = env && typeof env === 'object' ? env : {}
    const info = detectLinuxEnv({ env: safeEnv, whichFn, fsExistsFn, getuidFn })
    const busEnv = busEnvFor(safeEnv, info)
    const desktop = info.desktop || ''
    const cachedCaps = peekCachedLinuxCapabilities(busEnv)
    const effectiveServer =
      (typeof serverName === 'string' && serverName.trim()) ||
      (cachedCaps && typeof cachedCaps.serverName === 'string' ? cachedCaps.serverName : '')
    const isCinnamon = CINNAMON_DESKTOP_RE.test(desktop)
    const isGnomeLike = !isCinnamon && (GNOME_DESKTOP_RE.test(desktop) || /gnome/i.test(effectiveServer))
    const hasBin = typeof whichFn === 'function' ? whichFn : defaultWhich(safeEnv)
    const binCache = new Map()
    const has = (name) => {
      if (!binCache.has(name)) binCache.set(name, safeHas(hasBin, name))
      return binCache.get(name)
    }

    const limitMs = positiveTimeout(timeoutMs, 3000)
    const probeMap = new Map()

    // Freedesktop / KDE org.freedesktop.Notifications.Inhibited (where exposed)
    if (has('gdbus')) {
      probeMap.set('kde-gdbus', {
        source: 'kde-gdbus',
        command: 'gdbus',
        args: [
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
        ],
        parse: parseGvariantBool,
      })
    }
    // GNOME / Ubuntu gsettings — strictly NOT when desktop is Cinnamon
    if (isGnomeLike && has('gsettings')) {
      probeMap.set('gsettings', {
        source: 'gsettings',
        command: 'gsettings',
        args: ['get', 'org.gnome.desktop.notifications', 'show-banners'],
        parse: parseGsettingsInvertedBool,
      })
    }
    // Cinnamon gsettings (never grouped as GNOME)
    if (isCinnamon && has('gsettings')) {
      probeMap.set('cinnamon-gsettings', {
        source: 'cinnamon-gsettings',
        command: 'gsettings',
        args: ['get', 'org.cinnamon.desktop.notifications', 'display-notifications'],
        parse: parseGsettingsInvertedBool,
      })
    }
    // Dunst
    if (has('dunstctl')) {
      probeMap.set('dunstctl', {
        source: 'dunstctl',
        command: 'dunstctl',
        args: ['is-paused'],
        parse: parseStrictBool,
      })
    }
    // SwayNC
    if (has('swaync-client')) {
      probeMap.set('swaync', {
        source: 'swaync',
        command: 'swaync-client',
        args: ['-D'],
        parse: parseStrictBool,
      })
    }
    // XFCE
    if (has('xfconf-query')) {
      probeMap.set('xfconf', {
        source: 'xfconf',
        command: 'xfconf-query',
        args: ['-c', 'xfce4-notifyd', '-p', '/do-not-disturb'],
        parse: parseStrictBool,
      })
    }
    // Mako
    if (has('makoctl')) {
      probeMap.set('mako', {
        source: 'mako',
        command: 'makoctl',
        args: ['mode'],
        parse: parseMakoMode,
      })
    }

    const order = preferredDndOrder(effectiveServer, desktop, isCinnamon, isGnomeLike)
    const probes = []
    for (const key of order) {
      const p = probeMap.get(key)
      if (p) probes.push(p)
    }

    if (probes.length === 0) return fail('none', 'no-dnd-source')

    let lastSource = probes[0].source
    let lastError = 'no-dnd-source'
    for (const probe of probes) {
      lastSource = probe.source
      const run = await runInjectedCommand({
        runnerFn,
        spawnFn,
        command: probe.command,
        args: probe.args,
        env: busEnv,
        timeoutMs: limitMs,
      })
      if (run.timeout) {
        lastError = 'timeout'
        continue
      }
      if (run.error) {
        lastError = run.error
        continue
      }
      if (run.code !== 0) {
        if (
          probe.source === 'xfconf' &&
          run.code === 1 &&
          /Property\s+.*\s+does not exist/i.test(String(run.stderrTail || ''))
        ) {
          lastDndProbe = { active: false, source: probe.source }
          return { ok: true, active: false, source: probe.source, error: null, at }
        }
        lastError = run.stderrTail.trim().slice(0, 240) || `exit-${run.code}`
        continue
      }
      const parsed = probe.parse(String(run.stdout || '').trim())
      if (parsed === true || parsed === false) {
        lastDndProbe = { active: parsed, source: probe.source }
        return { ok: true, active: parsed, source: probe.source, error: null, at }
      }
      lastError = 'unparseable-output'
    }
    return fail(lastSource, lastError)
  } catch (err) {
    return { ok: false, active: null, source: 'none', error: String(err?.message || err), at }
  }
}

/**
 * Validate a positive uint32 Freedesktop notification ID (1..4294967295).
 */
function toPositiveUint32(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 1 && value <= 0xffffffff ? value : null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!/^[1-9]\d{0,9}$/.test(trimmed)) return null
    const n = Number(trimmed)
    return Number.isInteger(n) && n >= 1 && n <= 0xffffffff ? n : null
  }
  return null
}

function findReplacesCacheEntry(tag, group = '') {
  if (typeof tag !== 'string' || !tag) return null
  const hasGroup = typeof group === 'string' && group.length > 0
  const primaryKey = `${hasGroup ? group : 'dsh-notification'}:${tag}`
  if (replacesIdCache.has(primaryKey)) {
    const id = toPositiveUint32(replacesIdCache.get(primaryKey))
    if (id !== null) return { key: primaryKey, id }
  }
  if (!hasGroup) {
    const suffix = `:${tag}`
    let matched = null
    for (const [k, v] of replacesIdCache) {
      if (!k.endsWith(suffix)) continue
      const id = toPositiveUint32(v)
      if (id !== null) matched = { key: k, id }
    }
    if (matched) return matched
  }
  return null
}

function pruneReplacesCacheForId(notificationId) {
  let removed = false
  for (const [k, v] of [...replacesIdCache]) {
    if (v === notificationId) {
      replacesIdCache.delete(k)
      removed = true
    }
  }
  return removed
}

/**
 * Look up the cached Freedesktop uint32 notification ID for a (tag, group) pair.
 * Returns null if not found or invalid.
 */
export function lookupLinuxNotificationId(tag, group = '') {
  try {
    const hit = findReplacesCacheEntry(tag, group)
    return hit ? hit.id : null
  } catch {
    return null
  }
}

/**
 * Remove a cached replaces_id entry for a (tag, group) pair.
 * Returns true if any matching entry was removed.
 */
export function clearLinuxReplacesTag(tag, group = '') {
  try {
    if (typeof tag !== 'string' || !tag) return false
    const hasGroup = typeof group === 'string' && group.length > 0
    const primaryKey = `${hasGroup ? group : 'dsh-notification'}:${tag}`
    let removed = replacesIdCache.delete(primaryKey)
    if (!hasGroup) {
      const suffix = `:${tag}`
      for (const k of [...replacesIdCache.keys()]) {
        if (k.endsWith(suffix)) {
          replacesIdCache.delete(k)
          removed = true
        }
      }
    }
    return removed
  } catch {
    return false
  }
}

/**
 * Dismiss an active Freedesktop notification via org.freedesktop.Notifications.CloseNotification.
 * Resolves uint32 id directly or via replacesIdCache (group:tag or tag), prunes local caches,
 * invokes gdbus with shell: false and bounded timeout, and fails open on error.
 */
export async function closeLinuxNotification({
  tag = '',
  group = '',
  id = null,
  env = process.env,
  spawnFn,
  whichFn,
  fsExistsFn,
  getuidFn,
  runnerFn,
  timeoutMs = 3000,
} = {}) {
  try {
    let targetId = toPositiveUint32(id)
    let matchedKey = null
    if (targetId === null && typeof tag === 'string' && tag) {
      const hit = findReplacesCacheEntry(tag, group)
      if (hit) {
        targetId = hit.id
        matchedKey = hit.key
      }
    }
    if (targetId === null) {
      return { ok: true, skipped: 'not-found', id: null }
    }

    if (matchedKey) replacesIdCache.delete(matchedKey)
    pruneReplacesCacheForId(targetId)
    pruneLinuxNotificationActions(targetId)

    const safeEnv = env && typeof env === 'object' ? env : {}
    if (safeEnv.DSH_NOTIFICATION_NO_TOAST === '1') {
      return { ok: true, skipped: 'no-toast', id: targetId }
    }

    let info = { hasSessionBus: false, busAddress: '', backend: 'none' }
    try {
      info = detectLinuxEnv({ env: safeEnv, whichFn, fsExistsFn, getuidFn })
    } catch {
      /* fail-open */
    }
    const busEnv = busEnvFor(safeEnv, info)

    const hasInjectedExec = typeof spawnFn === 'function' || typeof runnerFn === 'function'
    if (typeof whichFn === 'function' && info.backend !== 'gdbus') {
      return { ok: true, skipped: 'no-gdbus', id: targetId }
    }
    if (!hasInjectedExec && (!info.hasSessionBus || info.backend !== 'gdbus')) {
      return { ok: true, skipped: !info.hasSessionBus ? 'no-session-bus' : 'no-gdbus', id: targetId }
    }

    const limitMs = positiveTimeout(timeoutMs, 3000)
    const args = [
      ...GDBUS_NOTIFY_BASE_ARGS,
      'org.freedesktop.Notifications.CloseNotification',
      String(targetId),
    ]
    const run = await runInjectedCommand({
      runnerFn,
      spawnFn,
      command: 'gdbus',
      args,
      env: busEnv,
      timeoutMs: limitMs,
    })

    if (run.timeout) {
      return {
        ok: false,
        id: targetId,
        code: null,
        error: 'timeout',
        timeout: true,
        stderrTail: run.stderrTail || '',
      }
    }
    if (run.error || run.code !== 0) {
      const err =
        run.error ||
        String(run.stderrTail || '').trim().slice(0, 240) ||
        `exit-${run.code === null ? 'null' : run.code}`
      return {
        ok: false,
        id: targetId,
        code: run.code,
        error: err,
        timeout: false,
        stderrTail: run.stderrTail || '',
      }
    }
    return {
      ok: true,
      id: targetId,
      code: 0,
      error: '',
      timeout: false,
      stderrTail: run.stderrTail || '',
    }
  } catch (err) {
    return {
      ok: false,
      id: null,
      code: null,
      error: String(err?.message || err || 'close-failed'),
      timeout: false,
      stderrTail: '',
    }
  }
}

/**
 * Clear LRU replaces_id cache, capability cache, DND cache and action maps for clean unit tests.
 */
export function resetLinuxNotifyState() {
  replacesIdCache.clear()
  notificationActionMaps.clear()
  capabilitiesCache = null
  lastDndProbe = null
}
