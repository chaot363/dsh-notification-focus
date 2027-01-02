// origin: wave-1c/triplatform-depth | Linux sandbox, WSLg, compositor/DE environment & DND probe helpers (zero deps, injectable for cross-OS CI)

import { execFile as nodeExecFile, spawn as nodeSpawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'

export const AUDIO_PLAYERS = ['pw-play', 'paplay', 'ffplay', 'aplay', 'canberra-gtk-play']
export const TTS_BACKENDS = ['spd-say', 'espeak-ng', 'espeak']
export const PICKER_BACKENDS = ['zenity', 'kdialog', 'qarma']

export const GNOME_DESKTOP_RE = /gnome|ubuntu|unity/i
export const CINNAMON_DESKTOP_RE = /cinnamon/i
export const KDE_DESKTOP_RE = /kde|plasma/i

const HYPRLAND_DESKTOP_RE = /hyprland/i
const NIRI_DESKTOP_RE = /\bniri\b/i
const RIVER_DESKTOP_RE = /\briver\b/i
const SWAY_DESKTOP_RE = /\bsway\b/i

const MAX_STDOUT_BUFFER = 65536
const MAX_STDERR_TAIL = 16384

function safeCall(fn, fallback) {
  try {
    return fn()
  } catch {
    return fallback
  }
}

function safeEnvString(env, key) {
  if (!env || typeof env !== 'object') return ''
  try {
    const val = env[key]
    if (val === undefined || val === null) return ''
    return String(val).trim()
  } catch {
    return ''
  }
}

export function safeHas(whichFn, name) {
  if (typeof whichFn !== 'function') return false
  try {
    return Boolean(whichFn(name))
  } catch {
    return false
  }
}

export function defaultWhich(env) {
  return (name) => {
    if (typeof name !== 'string' || !name) return null
    const pathVar = safeEnvString(env, 'PATH')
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

export function extractUnixSocketPath(addr) {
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

/**
 * Detect Linux sandbox environments (Flatpak / Snap) where Freedesktop portal
 * permissions may be required for native notifications. Never throws.
 */
export function detectLinuxSandbox(env = process.env, { fsExistsFn } = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const hasFile = typeof fsExistsFn === 'function' ? fsExistsFn : existsSync

  const flatpakId = safeEnvString(safeEnv, 'FLATPAK_ID')
  const hasFlatpakMarker = Boolean(flatpakId) || safeCall(() => Boolean(hasFile('/.flatpak-info')), false)
  if (hasFlatpakMarker) {
    return {
      kind: 'flatpak',
      portalRequired: true,
      guidanceCode: 'linux_flatpak_portal',
    }
  }

  const snap = safeEnvString(safeEnv, 'SNAP')
  const snapName = safeEnvString(safeEnv, 'SNAP_NAME')
  if (snap || snapName) {
    return {
      kind: 'snap',
      portalRequired: true,
      guidanceCode: 'linux_snap_portal',
    }
  }

  return {
    kind: 'none',
    portalRequired: false,
    guidanceCode: '',
  }
}

/**
 * Detect WSL / WSLg environments to surface desktop-integration guidance.
 * Never throws.
 */
export function detectWslgEnvironment(env = process.env, { fsExistsFn } = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const hasFile = typeof fsExistsFn === 'function' ? fsExistsFn : existsSync

  const isWsl = Boolean(safeEnvString(safeEnv, 'WSL_DISTRO_NAME') || safeEnvString(safeEnv, 'WSL_INTEROP'))
  if (!isWsl) {
    return {
      isWsl: false,
      isWslg: false,
      guidanceCode: '',
    }
  }

  const isWslg = Boolean(
    safeEnvString(safeEnv, 'WAYLAND_DISPLAY') ||
      safeEnvString(safeEnv, 'PULSE_SERVER') ||
      safeCall(() => Boolean(hasFile('/mnt/wslg')), false),
  )

  if (isWslg) {
    return {
      isWsl: true,
      isWslg: true,
      guidanceCode: 'linux_wslg_hint',
    }
  }

  return {
    isWsl: true,
    isWslg: false,
    guidanceCode: 'linux_wsl_no_gui',
  }
}

/**
 * Detect Wayland tiling compositors ('hyprland' | 'niri' | 'river' | 'sway' | '').
 * Never throws.
 */
export function detectWaylandCompositor(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const desktop = safeEnvString(safeEnv, 'XDG_CURRENT_DESKTOP') || safeEnvString(safeEnv, 'DESKTOP_SESSION')
  const hyprSig = safeEnvString(safeEnv, 'HYPRLAND_INSTANCE_SIGNATURE')
  const niriSocket = safeEnvString(safeEnv, 'NIRI_SOCKET')

  if (hyprSig || HYPRLAND_DESKTOP_RE.test(desktop)) return 'hyprland'
  if (niriSocket || NIRI_DESKTOP_RE.test(desktop)) return 'niri'
  if (RIVER_DESKTOP_RE.test(desktop)) return 'river'
  if (SWAY_DESKTOP_RE.test(desktop)) return 'sway'
  return ''
}

export function parseStrictBool(out) {
  const v = String(out || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .toLowerCase()
  if (v === 'true') return true
  if (v === 'false') return false
  return null
}

export function parseGsettingsInvertedBool(out) {
  // show-banners=false / display-notifications=false means DND is active.
  const v = parseStrictBool(out)
  if (v === null) return null
  return !v
}

export function parseGvariantBool(out) {
  const lower = String(out || '').toLowerCase()
  if (/\btrue\b/.test(lower)) return true
  if (/\bfalse\b/.test(lower)) return false
  return null
}

export function parseMakoMode(out) {
  const v = String(out || '').toLowerCase()
  if (/\b(?:do-not-disturb|dnd)\b/.test(v)) return true
  if (/\bdefault\b/.test(v)) return false
  return null
}

export const WAYLAND_COMPOSITOR_DND_ORDER = Object.freeze({
  hyprland: Object.freeze(['mako', 'swaync', 'dunstctl']),
  niri: Object.freeze(['mako', 'swaync', 'dunstctl']),
  river: Object.freeze(['mako', 'swaync', 'dunstctl']),
  sway: Object.freeze(['swaync', 'mako', 'dunstctl']),
})

export function getWaylandCompositorDndOrder(compositor) {
  if (typeof compositor !== 'string') return []
  const key = compositor.trim().toLowerCase()
  return WAYLAND_COMPOSITOR_DND_ORDER[key] ? [...WAYLAND_COMPOSITOR_DND_ORDER[key]] : []
}

const WAYLAND_DAEMON_SPECS = Object.freeze({
  mako: Object.freeze({
    source: 'mako',
    command: 'makoctl',
    args: Object.freeze(['mode']),
    parse: parseMakoMode,
  }),
  swaync: Object.freeze({
    source: 'swaync',
    command: 'swaync-client',
    args: Object.freeze(['-D']),
    parse: parseStrictBool,
  }),
  dunstctl: Object.freeze({
    source: 'dunstctl',
    command: 'dunstctl',
    args: Object.freeze(['is-paused']),
    parse: parseStrictBool,
  }),
})

export function preferredLinuxDndOrder({
  serverName = '',
  desktop = '',
  isCinnamon = false,
  isGnomeLike = false,
  env = {},
} = {}) {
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

  const compositor = detectWaylandCompositor(env && typeof env === 'object' ? env : { XDG_CURRENT_DESKTOP: desk })

  if (isCinnamon) add('cinnamon-gsettings')
  else if (isGnomeLike) add('gsettings')
  else if (KDE_DESKTOP_RE.test(desk)) add('kde-gdbus')
  else if (/xfce/i.test(desk)) add('xfconf')
  else if (compositor) {
    for (const daemon of getWaylandCompositorDndOrder(compositor)) add(daemon)
  }

  for (const key of baseOrder) add(key)
  return front
}

function positiveTimeout(value, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.floor(n)
}

function runWithExecFile(execFileFn, command, args, { env, timeoutMs }) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (res) => {
      if (settled) return
      settled = true
      resolve(res)
    }
    try {
      let cbCalled = false
      const cb = (err, stdout = '', stderr = '') => {
        cbCalled = true
        if (err) {
          const killedTimeout = Boolean(err.killed && (err.signal === 'SIGTERM' || err.signal === 'SIGKILL'))
          finish({
            code: typeof err.code === 'number' ? err.code : null,
            stdout: String(stdout || ''),
            stderrTail: String(stderr || '').slice(-MAX_STDERR_TAIL),
            timeout: killedTimeout,
            error: killedTimeout ? 'timeout' : String(err.message || err || 'exec-error'),
          })
          return
        }
        finish({
          code: 0,
          stdout: String(stdout || '').slice(-MAX_STDOUT_BUFFER),
          stderrTail: String(stderr || '').slice(-MAX_STDERR_TAIL),
          timeout: false,
          error: '',
        })
      }
      const ret = execFileFn(command, args.slice(), { shell: false, env, timeout: timeoutMs }, cb)
      if (ret && typeof ret.then === 'function') {
        ret.then(
          (val) => {
            if (cbCalled) return
            if (typeof val === 'string') {
              finish({ code: 0, stdout: val, stderrTail: '', timeout: false, error: '' })
              return
            }
            if (val && typeof val === 'object') {
              const hasErr = Boolean(val.error)
              finish({
                code: typeof val.code === 'number' ? val.code : hasErr ? null : 0,
                stdout: String(val.stdout ?? ''),
                stderrTail: String(val.stderrTail ?? val.stderr ?? ''),
                timeout: Boolean(val.timeout),
                error: String(val.error ?? ''),
              })
              return
            }
            finish({ code: null, stdout: '', stderrTail: '', timeout: false, error: 'invalid-exec-result' })
          },
          (err) => {
            if (cbCalled) return
            finish({
              code: typeof err?.code === 'number' ? err.code : null,
              stdout: '',
              stderrTail: '',
              timeout: false,
              error: String(err?.message || err || 'exec-error'),
            })
          },
        )
      }
    } catch (err) {
      finish({
        code: null,
        stdout: '',
        stderrTail: '',
        timeout: false,
        error: String(err?.message || err || 'exec-error'),
      })
    }
  })
}

function runWithSpawn(spawnFn, command, args, { env, timeoutMs }) {
  return new Promise((resolve) => {
    let settled = false
    let timer = null
    let stdout = ''
    let stderrTail = ''
    let child = null
    const finish = (res) => {
      if (settled) return
      settled = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      resolve(res)
    }
    try {
      child = spawnFn(command, args.slice(), { shell: false, env })
    } catch (err) {
      finish({ code: null, stdout: '', stderrTail: '', timeout: false, error: String(err?.message || err || 'spawn-failed') })
      return
    }
    if (!child || typeof child.on !== 'function') {
      finish({ code: null, stdout: '', stderrTail: '', timeout: false, error: 'invalid-child-process' })
      return
    }
    if (child.stdout && typeof child.stdout.on === 'function') {
      child.stdout.on('data', (chunk) => {
        if (settled) return
        stdout += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '')
        if (stdout.length > MAX_STDOUT_BUFFER) stdout = stdout.slice(-MAX_STDOUT_BUFFER)
      })
    }
    if (child.stderr && typeof child.stderr.on === 'function') {
      child.stderr.on('data', (chunk) => {
        if (settled) return
        stderrTail += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '')
        if (stderrTail.length > MAX_STDERR_TAIL) stderrTail = stderrTail.slice(-MAX_STDERR_TAIL)
      })
    }
    child.on('error', (err) => {
      finish({ code: null, stdout, stderrTail, timeout: false, error: String(err?.message || err || 'child-error') })
    })
    child.on('close', (code) => {
      finish({ code: typeof code === 'number' ? code : null, stdout, stderrTail, timeout: false, error: '' })
    })
    timer = setTimeout(() => {
      if (settled) return
      try {
        if (typeof child.kill === 'function') child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
      finish({ code: null, stdout, stderrTail, timeout: true, error: 'timeout' })
    }, timeoutMs)
  })
}

/**
 * Probe DND state for Wayland compositors ('hyprland' | 'niri' | 'river' | 'sway')
 * through makoctl / swaync-client / dunstctl (shell: false, fail-open).
 */
export async function probeWaylandCompositorDnd({
  env = process.env,
  compositor = '',
  whichFn,
  execFileFn,
  runnerFn,
  spawnFn,
  timeoutMs = 3000,
} = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const detected = (typeof compositor === 'string' && compositor.trim().toLowerCase()) || detectWaylandCompositor(safeEnv)
  const daemonOrder = getWaylandCompositorDndOrder(detected)
  if (daemonOrder.length === 0) {
    return {
      ok: false,
      active: null,
      compositor: '',
      source: 'none',
      error: 'unsupported-compositor',
    }
  }

  const hasBin = typeof whichFn === 'function' ? whichFn : defaultWhich(safeEnv)
  const limitMs = positiveTimeout(timeoutMs, 3000)

  const candidates = []
  for (const key of daemonOrder) {
    const spec = WAYLAND_DAEMON_SPECS[key]
    if (spec && safeHas(hasBin, spec.command)) candidates.push(spec)
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      active: null,
      compositor: detected,
      source: 'none',
      error: 'no-dnd-source',
    }
  }

  let lastSource = candidates[0].source
  let lastError = 'no-dnd-source'

  for (const spec of candidates) {
    lastSource = spec.source
    let run
    if (typeof execFileFn === 'function') {
      run = await runWithExecFile(execFileFn, spec.command, spec.args, { env: safeEnv, timeoutMs: limitMs })
    } else if (typeof runnerFn === 'function') {
      try {
        const out = await runnerFn(spec.command, spec.args.slice(), { env: safeEnv, timeoutMs: limitMs, shell: false })
        if (typeof out === 'string') {
          run = { code: 0, stdout: out, stderrTail: '', timeout: false, error: '' }
        } else if (out && typeof out === 'object') {
          const hasErr = Boolean(out.error)
          run = {
            code: typeof out.code === 'number' ? out.code : hasErr ? null : 0,
            stdout: String(out.stdout ?? ''),
            stderrTail: String(out.stderrTail ?? out.stderr ?? ''),
            timeout: Boolean(out.timeout),
            error: String(out.error ?? ''),
          }
        } else {
          run = { code: null, stdout: '', stderrTail: '', timeout: false, error: 'invalid-runner-result' }
        }
      } catch (err) {
        run = { code: null, stdout: '', stderrTail: '', timeout: false, error: String(err?.message || err || 'runner-error') }
      }
    } else if (typeof spawnFn === 'function') {
      run = await runWithSpawn(spawnFn, spec.command, spec.args, { env: safeEnv, timeoutMs: limitMs })
    } else {
      run = await runWithExecFile(nodeExecFile, spec.command, spec.args, { env: safeEnv, timeoutMs: limitMs })
    }

    if (run.timeout) {
      lastError = 'timeout'
      continue
    }
    if (run.error) {
      lastError = run.error
      continue
    }
    if (run.code !== 0) {
      lastError = String(run.stderrTail || '').trim().slice(0, 240) || `exit-${run.code}`
      continue
    }
    const parsed = spec.parse(String(run.stdout || '').trim())
    if (parsed === true || parsed === false) {
      return {
        ok: true,
        active: parsed,
        compositor: detected,
        source: spec.source,
        error: null,
      }
    }
    lastError = 'unparseable-output'
  }

  return {
    ok: false,
    active: null,
    compositor: detected,
    source: lastSource,
    error: lastError,
  }
}

/**
 * Detect Linux session bus, notification backend, audio backend, DND source,
 * sandbox (Flatpak/Snap), WSLg, and Wayland compositor.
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

  const compositor = detectWaylandCompositor(safeEnv)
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
  } else if (compositor === 'hyprland' || compositor === 'niri' || compositor === 'river') {
    if (has('makoctl')) dndSource = 'mako'
    else if (has('swaync-client')) dndSource = 'swaync'
    else if (has('dunstctl')) dndSource = 'dunstctl'
    else if (has('xfconf-query')) dndSource = 'xfconf'
    else if (hasGdbus) dndSource = 'kde-gdbus'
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

  const sandbox = detectLinuxSandbox(safeEnv, { fsExistsFn: hasFile })
  const wslg = detectWslgEnvironment(safeEnv, { fsExistsFn: hasFile })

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
    sandbox,
    wslg,
    compositor,
  }
}
