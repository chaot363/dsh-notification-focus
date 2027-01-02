// origin: gemini/w080-w1a-contract | 2027-01-01 | DSH 0.4.1+ read-only host contract probe & sanitized /report formatter (zero external deps, pure ESM)

const MAX_COUNTER = 1_000_000
const VALID_AUTH_MODES = new Set(['webserver', 'legacy', 'unknown'])
const COUNTER_KEYS = Object.freeze(['cuaOps', 'cuaDeferred', 'scheduleEvents', 'goalChanges', 'subagentErrors'])

const EVENT_FAMILY_ALIASES = Object.freeze({
  cuaOps: 'cuaOps',
  'cua/operation-prepare': 'cuaOps',
  'cua/operation-submit': 'cuaOps',
  cuaDeferred: 'cuaDeferred',
  scheduleEvents: 'scheduleEvents',
  schedule: 'scheduleEvents',
  goalChanges: 'goalChanges',
  'goal/activation-changed': 'goalChanges',
  subagentErrors: 'subagentErrors',
  subagentError: 'subagentErrors',
})

function clampCounter(v) {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(MAX_COUNTER, Math.floor(n))
}

function sanitizeAuthMode(raw) {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return VALID_AUTH_MODES.has(s) ? s : 'unknown'
}

// Strict discrete protocol token: allows version tokens like 'v5', 'v5.1', 'cordis', 'legacy', 'unknown'.
// Explicitly rejects paths, IPs (e.g. Tailcat 100.64.x.x), URLs, prompts, or arbitrary free text.
function sanitizeProtocolHint(raw) {
  if (typeof raw !== 'string') return 'unknown'
  const s = raw.trim().toLowerCase()
  if (!s || s.length > 24) return 'unknown'
  if (/^v\d{1,3}(?:\.\d{1,3}){0,2}$/.test(s)) return s
  if (s === 'cordis' || s === 'legacy' || s === 'unknown') return s
  return 'unknown'
}

function safeTimestampMs(raw) {
  if (raw === null || raw === undefined) return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.floor(n)
}

function safeReadBool(fn) {
  try {
    return Boolean(fn())
  } catch {
    return false
  }
}

function detectAuthMode(ctx) {
  try {
    if (ctx && ctx.connection && typeof ctx.connection.admit === 'function') return 'webserver'
    if (ctx && ctx.connection && Boolean(ctx.connection.admit)) return 'webserver'
    if (ctx && ctx.connection && typeof ctx.connection.requestRejection === 'function') return 'legacy'
  } catch { /* fail-open */ }
  return 'unknown'
}

function detectProtocolHint(ctx, opts) {
  if (opts && typeof opts.protocolHint === 'string') {
    const clean = sanitizeProtocolHint(opts.protocolHint)
    if (clean !== 'unknown') return clean
  }
  try {
    const candidate = ctx?.protocolHint ?? ctx?.protocolVersion ?? ctx?.webServer?.protocolVersion
    if (typeof candidate === 'string') {
      const clean = sanitizeProtocolHint(candidate)
      if (clean !== 'unknown') return clean
    }
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 1 && candidate <= 99) {
      return 'v' + String(candidate)
    }
    if (ctx && ctx.connection && Boolean(ctx.connection.admit)) return 'v5'
  } catch { /* fail-open */ }
  return 'unknown'
}

/**
 * Read-only DSH host contract probe.
 * Never throws, never makes network calls, never stores session IDs, paths, prompts, or IPs.
 */
export function createDshContractProbe(ctx, opts = {}) {
  const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now()
  const authMode = detectAuthMode(ctx)
  const hasWebServer = safeReadBool(() => ctx && ctx.webServer)
  const hasConnection = safeReadBool(() => ctx && ctx.connection)
  const hasSessions = safeReadBool(() => ctx && ctx.sessions)
  const hasCommands = safeReadBool(() => ctx && ctx.commands)
  const hasTypertGateway = safeReadBool(() => ctx && (ctx.typertGateway || ctx['typert-gateway']))
  const protocolHint = detectProtocolHint(ctx, opts)

  const counters = {
    cuaOps: 0,
    cuaDeferred: 0,
    scheduleEvents: 0,
    goalChanges: 0,
    subagentErrors: 0,
  }
  let lastEventAt = null

  function touchTimestamp() {
    try {
      const ts = safeTimestampMs(nowFn())
      if (ts !== null) lastEventAt = ts
    } catch { /* fail-open */ }
  }

  function recordEvent(family) {
    try {
      if (typeof family !== 'string') return false
      const key = Object.prototype.hasOwnProperty.call(EVENT_FAMILY_ALIASES, family)
        ? EVENT_FAMILY_ALIASES[family]
        : null
      if (!key) return false
      if (counters[key] < MAX_COUNTER) counters[key] += 1
      touchTimestamp()
      return true
    } catch {
      return false
    }
  }

  function recordCuaDeferral() {
    return recordEvent('cuaDeferred')
  }

  function snapshot() {
    return {
      authMode,
      hasWebServer,
      hasConnection,
      hasSessions,
      hasCommands,
      hasTypertGateway,
      protocolHint,
      counters: {
        cuaOps: counters.cuaOps,
        cuaDeferred: counters.cuaDeferred,
        scheduleEvents: counters.scheduleEvents,
        goalChanges: counters.goalChanges,
        subagentErrors: counters.subagentErrors,
      },
      lastEventAt,
    }
  }

  return {
    recordEvent,
    recordCuaDeferral,
    snapshot,
  }
}

/**
 * Formats a sanitized [DSH Host Contract] section for /report.
 * Strictly whitelists discrete tokens, booleans, and bounded integer counters.
 * Any unexpected or hostile fields (paths, session IDs, prompts, IPs, secrets) are ignored.
 */
export function formatDshContractSection(contractSnapshot) {
  const s = contractSnapshot && typeof contractSnapshot === 'object' ? contractSnapshot : {}
  const authMode = sanitizeAuthMode(s.authMode)
  const protocolHint = sanitizeProtocolHint(s.protocolHint)

  const services = [
    'webServer=' + (s.hasWebServer === true ? 'yes' : 'no'),
    'connection=' + (s.hasConnection === true ? 'yes' : 'no'),
    'sessions=' + (s.hasSessions === true ? 'yes' : 'no'),
    'commands=' + (s.hasCommands === true ? 'yes' : 'no'),
    'typertGateway=' + (s.hasTypertGateway === true ? 'yes' : 'no'),
  ].join(', ')

  const c = s.counters && typeof s.counters === 'object' ? s.counters : {}
  const eventCounts = COUNTER_KEYS.map((k) => k + '=' + clampCounter(c[k])).join(', ')

  const ts = safeTimestampMs(s.lastEventAt)
  let lastAtStr = 'none'
  if (ts !== null) {
    try {
      const d = new Date(ts)
      if (!Number.isNaN(d.getTime())) lastAtStr = d.toISOString()
    } catch {
      lastAtStr = 'none'
    }
  }

  return [
    '[DSH Host Contract]',
    'authMode: ' + authMode,
    'protocolHint: ' + protocolHint,
    'services: ' + services,
    'events: ' + eventCounts,
    'lastEventAt: ' + lastAtStr,
  ]
}
