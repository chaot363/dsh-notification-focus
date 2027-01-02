// origin: deepseek-v4.1-flash/w073-w2-webhook | 2026-12-27T00:00:00+08:00 | Single-source zero-dep webhook contract: shared templates/limits/SSRF URL, secret, custom header & JSON template validators

export const WEBHOOK_TEMPLATES = Object.freeze([
  'generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack',
  'telegram', 'serverchan', 'pushplus', 'gotify',
])
export const WEBHOOK_TRIGGERS = Object.freeze(['away', 'urgent', 'always'])
export const WEBHOOK_SIGNING_TEMPLATES = Object.freeze(['dingtalk', 'feishu'])
export const WEBHOOK_TOKEN_SECRET_TEMPLATES = Object.freeze(['pushplus', 'gotify'])
export const WEBHOOK_EVENT_KINDS = Object.freeze(['success', 'approval', 'needs-input', 'error', 'idle'])
export const WEBHOOK_PAYLOAD_FORMATS = Object.freeze(['text', 'card'])
export const WEBHOOK_QUIET_POLICIES = Object.freeze(['follow-local', 'allow-urgent', 'allow-all', 'block-all'])

export const MAX_WEBHOOK_URL_LEN = 2048
export const MAX_WEBHOOK_SECRET_LEN = 512
export const MAX_WEBHOOK_CUSTOM_HEADERS = 8
export const MAX_WEBHOOK_HEADER_NAME_LEN = 64
export const MAX_WEBHOOK_HEADER_VALUE_LEN = 512
export const MAX_WEBHOOK_CUSTOM_TEMPLATE_LEN = 2048
export const MAX_WEBHOOK_TARGETS = 4
export const WEBHOOK_TARGET_ID_RE = /^[a-z0-9_-]{1,24}$/
export const RESERVED_WEBHOOK_TARGET_IDS = Object.freeze([
  '__proto__', 'constructor', 'prototype', 'tostring', 'valueof', 'hasownproperty',
])
export const MAX_WEBHOOK_TARGET_NAME_LEN = 32
export const MAX_WEBHOOK_TARGET_WORKSPACES = 16
export const MAX_WEBHOOK_WORKSPACE_LEN = 260

export const FORBIDDEN_WEBHOOK_HEADERS = Object.freeze([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'cookie',
  'set-cookie',
  'proxy-authorization',
  'proxy-authenticate',
  'proxy-connection',
  'upgrade',
  'te',
  'trailer',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'origin',
  'referer',
  'content-type',
])

export const WEBHOOK_TEMPLATE_PLACEHOLDERS = Object.freeze([
  'title', 'body', 'type', 'session', 'timestamp', 'host', 'event',
])

const FORBIDDEN_HEADERS_SET = new Set(FORBIDDEN_WEBHOOK_HEADERS)
const RESERVED_TARGET_IDS_SET = new Set(RESERVED_WEBHOOK_TARGET_IDS)
const PLACEHOLDERS_SET = new Set(WEBHOOK_TEMPLATE_PLACEHOLDERS)
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/
const HEADER_VALUE_CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]|[^\x00-\xFF]/
const TEMPLATE_CONTROL_RE = /[\u0000-\u0008\u000B-\u001F\u007F]/
const PLACEHOLDER_SCAN_RE = /\{\{([^{}]*)\}\}/g

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F-\u009F\s]/
const IPV4_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/
const SECRET_CONTROL_RE = /[\u0000-\u001F\u007F]/

const TEMPLATE_VALIDATION_VARS = Object.freeze({
  title: 'title',
  body: 'body',
  type: 'success',
  session: 'session',
  timestamp: '2026-01-01T00:00:00.000Z',
  host: 'example.com',
  event: 'notification',
})

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Validate an optional webhook event-kind filter.
 * - undefined / null -> { ok: true, kinds: [], error: '' }
 * - non-array -> invalid-type
 * - [] -> ok with empty kinds
 * - any non-string or unknown kind -> invalid-kind (whole list rejected)
 * - valid entries are deduplicated and returned in canonical WEBHOOK_EVENT_KINDS order.
 */
export function validateWebhookKinds(rawKinds) {
  if (rawKinds === undefined || rawKinds === null) return { ok: true, kinds: [], error: '' }
  if (!Array.isArray(rawKinds)) return { ok: false, kinds: [], error: 'invalid-type' }
  if (rawKinds.length === 0) return { ok: true, kinds: [], error: '' }
  for (const kind of rawKinds) {
    if (typeof kind !== 'string' || !WEBHOOK_EVENT_KINDS.includes(kind)) {
      return { ok: false, kinds: [], error: 'invalid-kind' }
    }
  }
  const kinds = WEBHOOK_EVENT_KINDS.filter((kind) => rawKinds.includes(kind))
  return { ok: true, kinds, error: '' }
}

/**
 * Validate an optional webhook signing secret.
 * '' is valid (= unsigned); non-empty secrets must be <= 512 chars with no
 * ASCII control characters (never trimmed silently — keep the exact string).
 */
export function validateWebhookSecret(rawSecret) {
  if (typeof rawSecret !== 'string') return { ok: false, secret: '', error: 'invalid-type' }
  if (rawSecret.length > MAX_WEBHOOK_SECRET_LEN) return { ok: false, secret: '', error: 'too-long' }
  if (SECRET_CONTROL_RE.test(rawSecret)) return { ok: false, secret: '', error: 'invalid-characters' }
  return { ok: true, secret: rawSecret, error: '' }
}

function urlError(error) {
  return { ok: false, url: '', host: '', error }
}

/** Lowercase hostname, remove surrounding IPv6 brackets and trailing root dots. */
function normalizeHostname(hostname) {
  let host = String(hostname || '').trim().toLowerCase()
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  host = host.replace(/\.+$/, '')
  return host
}

/** Expand a normalized IPv6 literal (without brackets) into 8 16-bit integer groups, or null if invalid. */
function expandIpv6(host) {
  if (!host || host.includes('%')) return null
  let work = host
  if (work.includes('.')) {
    const lastColon = work.lastIndexOf(':')
    if (lastColon < 0) return null
    const ipv4Tail = work.slice(lastColon + 1)
    if (!IPV4_RE.test(ipv4Tail)) return null
    const octets = ipv4Tail.split('.').map((x) => Number(x))
    if (octets.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return null
    const hi = ((octets[0] << 8) | octets[1]).toString(16)
    const lo = ((octets[2] << 8) | octets[3]).toString(16)
    work = work.slice(0, lastColon + 1) + hi + ':' + lo
  }

  const dblParts = work.split('::')
  if (dblParts.length > 2) return null

  let groups
  if (dblParts.length === 2) {
    const left = dblParts[0] ? dblParts[0].split(':') : []
    const right = dblParts[1] ? dblParts[1].split(':') : []
    const missing = 8 - (left.length + right.length)
    if (missing < 1) return null
    groups = [...left, ...new Array(missing).fill('0'), ...right]
  } else {
    groups = work.split(':')
    if (groups.length !== 8) return null
  }

  const out = new Array(8)
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-f]{1,4}$/.test(groups[i])) return null
    out[i] = parseInt(groups[i], 16)
  }
  return out
}

function ipv4FromGroups(hi, lo) {
  return [((hi >> 8) & 255), (hi & 255), ((lo >> 8) & 255), (lo & 255)].join('.')
}

/**
 * Classify an IPv4 literal:
 * 'metadata' (always blocked: unspecified / cloud metadata / link-local),
 * 'loopback', 'private' (RFC1918 / CGNAT / IETF / benchmark / reserved / broadcast), or 'public'.
 */
function classifyIpv4(ip) {
  if (!IPV4_RE.test(ip)) return 'public'
  const parts = ip.split('.').map((x) => Number(x))
  if (parts.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return 'public'
  if (parts[0] === 0) return 'metadata' // 0.0.0.0/8 (unspecified)
  if (parts[0] === 169 && parts[1] === 254) return 'metadata' // link-local + cloud metadata
  if (parts[0] === 127) return 'loopback'
  if (parts[0] === 10) return 'private' // 10.0.0.0/8
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return 'private' // 100.64.0.0/10 (RFC 6598 CGNAT)
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return 'private' // 172.16.0.0/12
  if (parts[0] === 192 && parts[1] === 0 && parts[2] === 0) return 'private' // 192.0.0.0/24 (IETF protocol assignments)
  if (parts[0] === 192 && parts[1] === 168) return 'private' // 192.168.0.0/16
  if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return 'private' // 198.18.0.0/15 (benchmarking)
  if (parts[0] >= 240) return 'private' // 240.0.0.0/4 (reserved) & 255.255.255.255 (broadcast)
  return 'public'
}

/**
 * Classify a hostname (IPv4 literal, IPv6 literal with or without brackets, or DNS name).
 */
export function classifyHost(rawHost) {
  const host = normalizeHostname(rawHost)
  if (!host) return 'invalid'

  if (host.includes(':')) {
    const groups = expandIpv6(host)
    if (!groups) return 'private' // unparseable IPv6 form: fail closed

    // :: (unspecified, always blocked)
    if (groups.every((g) => g === 0)) return 'metadata'
    // ::1 (loopback)
    if (groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0
      && groups[4] === 0 && groups[5] === 0 && groups[6] === 0 && groups[7] === 1) {
      return 'loopback'
    }
    // ::ffff:0:0/96 (IPv4-mapped IPv6, both dotted and hex-pair forms)
    if (groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0
      && groups[4] === 0 && groups[5] === 0xffff) {
      return classifyIpv4(ipv4FromGroups(groups[6], groups[7]))
    }
    // 64:ff9b::/96 (RFC 6052 NAT64 well-known prefix)
    if (groups[0] === 0x0064 && groups[1] === 0xff9b
      && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0) {
      return classifyIpv4(ipv4FromGroups(groups[6], groups[7]))
    }
    // 2002::/16 (RFC 3056 6to4: embedded IPv4 in groups[1..2])
    if (groups[0] === 0x2002) {
      return classifyIpv4(ipv4FromGroups(groups[1], groups[2]))
    }
    // fe80::/10 (link-local)
    if ((groups[0] & 0xffc0) === 0xfe80) return 'metadata'
    // fc00::/7 (unique local)
    if ((groups[0] & 0xfe00) === 0xfc00) return 'private'
    return 'public'
  }

  if (IPV4_RE.test(host)) return classifyIpv4(host)

  if (host === 'metadata.google.internal' || host === 'metadata.azure.internal') return 'metadata'
  if (host === 'localhost' || host.endsWith('.localhost')) return 'loopback'
  if (host === 'local' || host.endsWith('.local')) return 'private'
  if (host === 'internal' || host.endsWith('.internal')) return 'private'
  return 'public'
}

/**
 * Return true iff `ip` is a literal IPv4/IPv6 address classified as public
 * (or loopback when `allowLoopback === true`).
 */
export function isPublicIpAddress(ip, options = {}) {
  const { allowLoopback = false } = options && typeof options === 'object' ? options : {}
  const host = normalizeHostname(ip)
  if (!host) return false
  if (!host.includes(':') && !IPV4_RE.test(host)) return false
  const cls = classifyHost(host)
  if (cls === 'public') return true
  if (cls === 'loopback' && allowLoopback === true) return true
  return false
}

/**
 * Validate a webhook target URL (SSRF-hardened): public HTTPS only unless
 * allowLoopbackHttp === true (which permits http/https loopback hosts only).
 */
export function validateWebhookUrl(rawUrl, options = {}) {
  const { allowLoopbackHttp = false } = options && typeof options === 'object' ? options : {}

  if (typeof rawUrl !== 'string') return urlError('invalid-type')
  const trimmed = rawUrl.trim()
  if (!trimmed) return urlError('empty')
  if (trimmed.length > MAX_WEBHOOK_URL_LEN) return urlError('too-long')
  if (CONTROL_OR_SPACE_RE.test(trimmed)) return urlError('invalid-characters')

  let u
  try {
    u = new URL(trimmed)
  } catch {
    return urlError('invalid-url')
  }

  const protocol = u.protocol.toLowerCase()
  if (protocol !== 'https:' && protocol !== 'http:') return urlError('invalid-protocol')

  const host = normalizeHostname(u.hostname)
  if (!host) return urlError('invalid-url')

  if (protocol === 'http:') {
    const httpLoopbackAllowed = host === '127.0.0.1' || host === 'localhost' || host === '::1'
    if (!(allowLoopbackHttp === true && httpLoopbackAllowed)) return urlError('https-required')
  }

  if (u.username || u.password) return urlError('credentials-in-url')

  const hostClass = classifyHost(host)
  if (hostClass === 'metadata') return urlError('private-host-blocked')
  if (hostClass === 'loopback') {
    if (allowLoopbackHttp !== true) return urlError('private-host-blocked')
  } else if (hostClass === 'private') {
    // Private RFC1918 / ULA / *.local / *.internal stay blocked even with allowLoopbackHttp:
    // the flag only permits loopback hosts (and only http loopback in the protocol gate above).
    return urlError('private-host-blocked')
  } else if (hostClass === 'invalid') {
    return urlError('invalid-url')
  }

  return { ok: true, url: u.toString(), host: u.host, error: '' }
}

export function redactWebhookUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return ''
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''
  let u
  try {
    u = new URL(trimmed)
  } catch {
    return ''
  }
  const protocol = u.protocol.toLowerCase()
  if (protocol !== 'https:' && protocol !== 'http:') return ''
  if (!u.host) return ''
  return `${protocol}//${u.host}/...`
}

/**
 * Validate custom outbound webhook headers.
 * - undefined / null -> { ok: true, headers: {}, error: '' }
 * - must be a plain object (arrays/strings/primitives rejected)
 * - max 8 headers, names 1..64 matching /^[A-Za-z0-9-]+$/
 * - forbidden/ hop-by-hop headers and proxy-* / sec-* names rejected (case-insensitive)
 * - duplicate names differing only in case rejected
 * - values must be strings <= 512 chars with no ASCII control chars
 */
export function validateWebhookCustomHeaders(rawHeaders) {
  if (rawHeaders === undefined || rawHeaders === null) return { ok: true, headers: {}, error: '' }
  if (!isPlainObject(rawHeaders)) return { ok: false, headers: {}, error: 'invalid-type' }

  const keys = Object.keys(rawHeaders)
  if (keys.length > MAX_WEBHOOK_CUSTOM_HEADERS) return { ok: false, headers: {}, error: 'too-many-headers' }

  const headers = {}
  const seen = new Set()
  for (const name of keys) {
    if (name === '__proto__' || name === 'constructor' || name === 'prototype') {
      return { ok: false, headers: {}, error: 'invalid-header-name' }
    }
    if (typeof name !== 'string' || name.length < 1 || name.length > MAX_WEBHOOK_HEADER_NAME_LEN
      || !HEADER_NAME_RE.test(name)) {
      return { ok: false, headers: {}, error: 'invalid-header-name' }
    }
    const lower = name.toLowerCase()
    if (FORBIDDEN_HEADERS_SET.has(lower) || lower.startsWith('proxy-') || lower.startsWith('sec-')) {
      return { ok: false, headers: {}, error: 'forbidden-header' }
    }
    if (seen.has(lower)) return { ok: false, headers: {}, error: 'duplicate-header' }
    seen.add(lower)

    const value = rawHeaders[name]
    if (typeof value !== 'string' || value.length > MAX_WEBHOOK_HEADER_VALUE_LEN
      || HEADER_VALUE_CONTROL_RE.test(value)) {
      return { ok: false, headers: {}, error: 'invalid-header-value' }
    }
    headers[name] = value
  }
  return { ok: true, headers, error: '' }
}

function hasUnknownPlaceholder(template) {
  if (template.includes('{{{')) return true
  const matches = template.match(PLACEHOLDER_SCAN_RE) || []
  for (const token of matches) {
    const key = token.slice(2, -2)
    if (!PLACEHOLDERS_SET.has(key)) return true
  }
  const stripped = template.replace(PLACEHOLDER_SCAN_RE, '')
  return stripped.includes('{{')
}

/**
 * Render a custom JSON payload template.
 * `{{key}}` placeholders use JSON-string escaping (without the surrounding quotes),
 * so hostile title/body/session values can never break JSON syntax or inject keys.
 * Returns { ok, body, error } with body being a valid JSON object string.
 */
export function renderWebhookCustomTemplate(template, vars = {}) {
  if (typeof template !== 'string') return { ok: false, body: '', error: 'invalid-type' }
  if (template.length > MAX_WEBHOOK_CUSTOM_TEMPLATE_LEN) return { ok: false, body: '', error: 'too-long' }
  if (TEMPLATE_CONTROL_RE.test(template)) return { ok: false, body: '', error: 'invalid-characters' }
  if (hasUnknownPlaceholder(template)) return { ok: false, body: '', error: 'unknown-placeholder' }

  const source = vars && typeof vars === 'object' ? vars : {}
  const body = template.replace(PLACEHOLDER_SCAN_RE, (_match, key) => {
    const raw = Object.prototype.hasOwnProperty.call(source, key) ? source[key] : undefined
    const value = raw === null || raw === undefined ? '' : String(raw)
    return JSON.stringify(value).slice(1, -1)
  })

  let parsed
  try {
    parsed = JSON.parse(body)
  } catch {
    return { ok: false, body: '', error: 'invalid-json' }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, body: '', error: 'invalid-template' }
  }
  return { ok: true, body, error: '' }
}

/**
 * Validate an optional custom JSON payload template.
 * '' / undefined / null are valid (disabled). Non-empty templates must be UTF-8
 * bounded, control-char clean (except \n/\t), use only known placeholders, and
 * render to a valid JSON object.
 */
export function validateWebhookCustomTemplate(rawTemplate) {
  if (rawTemplate === undefined || rawTemplate === null) return { ok: true, template: '', error: '' }
  if (typeof rawTemplate !== 'string') return { ok: false, template: '', error: 'invalid-type' }
  if (rawTemplate === '') return { ok: true, template: '', error: '' }
  if (rawTemplate.length > MAX_WEBHOOK_CUSTOM_TEMPLATE_LEN) return { ok: false, template: '', error: 'too-long' }
  if (TEMPLATE_CONTROL_RE.test(rawTemplate)) return { ok: false, template: '', error: 'invalid-characters' }
  if (hasUnknownPlaceholder(rawTemplate)) return { ok: false, template: '', error: 'unknown-placeholder' }
  const rendered = renderWebhookCustomTemplate(rawTemplate, TEMPLATE_VALIDATION_VARS)
  if (!rendered.ok) return { ok: false, template: '', error: rendered.error }
  return { ok: true, template: rawTemplate, error: '' }
}

const TARGET_NAME_CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/
const WORKSPACE_CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/

/**
 * Pure string helper: normalize a workspace path safely (zero fs I/O).
 * Trims surrounding whitespace, converts backslashes to forward slashes,
 * and strips trailing slashes except POSIX root "/" or Windows drive root "C:/".
 */
export function normalizeWebhookWorkspacePath(raw) {
  if (typeof raw !== 'string') return ''
  if (WORKSPACE_CONTROL_RE.test(raw)) return ''
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_WEBHOOK_WORKSPACE_LEN) return ''
  let norm = trimmed.replace(/\\/g, '/')
  while (norm.length > 1 && norm.endsWith('/')) {
    if (/^[A-Za-z]:\/$/.test(norm)) break
    norm = norm.slice(0, -1)
  }
  if (!norm || norm.length > MAX_WEBHOOK_WORKSPACE_LEN) return ''
  return norm
}

function workspaceDedupeKey(normPath) {
  return /^[A-Za-z]:(?:\/|$)/.test(normPath) ? normPath.toLowerCase() : normPath
}

/**
 * Validate an optional per-target local-only workspace filter list (0.8.0).
 * - undefined / null / [] -> { ok: true, workspaces: [], error: '' }
 * - rejects non-array, > MAX_WEBHOOK_TARGET_WORKSPACES (16), non-string entries, empty entries, overlong paths, or control chars
 * - normalizes each path and deduplicates (case-insensitively on Windows drive paths, exact string otherwise).
 */
export function validateWebhookWorkspaces(raw) {
  if (raw === undefined || raw === null) return { ok: true, workspaces: [], error: '' }
  if (!Array.isArray(raw)) return { ok: false, workspaces: [], error: 'invalid-type' }
  if (raw.length === 0) return { ok: true, workspaces: [], error: '' }
  if (raw.length > MAX_WEBHOOK_TARGET_WORKSPACES) return { ok: false, workspaces: [], error: 'too-many-workspaces' }

  const workspaces = []
  const seen = new Set()
  for (const entry of raw) {
    if (typeof entry !== 'string') return { ok: false, workspaces: [], error: 'invalid-workspace' }
    if (WORKSPACE_CONTROL_RE.test(entry)) return { ok: false, workspaces: [], error: 'invalid-characters' }
    const trimmed = entry.trim()
    if (!trimmed) return { ok: false, workspaces: [], error: 'invalid-workspace' }
    if (trimmed.length > MAX_WEBHOOK_WORKSPACE_LEN) return { ok: false, workspaces: [], error: 'workspace-too-long' }
    const norm = normalizeWebhookWorkspacePath(trimmed)
    if (!norm) return { ok: false, workspaces: [], error: 'invalid-workspace' }
    const key = workspaceDedupeKey(norm)
    if (seen.has(key)) continue
    seen.add(key)
    workspaces.push(norm)
  }
  return { ok: true, workspaces, error: '' }
}

function targetError(error) {
  return { ok: false, target: null, error }
}

/**
 * Validate a single multi-webhook target (0.8.0).
 * Fail-closed, never throws.
 */
export function validateWebhookTarget(raw, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {}
  if (!isPlainObject(raw)) return targetError('invalid-type')

  if (typeof raw.id !== 'string' || !WEBHOOK_TARGET_ID_RE.test(raw.id)
    || RESERVED_TARGET_IDS_SET.has(raw.id.toLowerCase())) {
    return targetError('invalid-id')
  }
  const id = raw.id

  let name = id
  if (raw.name !== undefined && raw.name !== null) {
    if (typeof raw.name !== 'string') return targetError('invalid-name')
    if (TARGET_NAME_CONTROL_RE.test(raw.name)) return targetError('invalid-name')
    const trimmedName = raw.name.trim()
    if (trimmedName.length > MAX_WEBHOOK_TARGET_NAME_LEN) return targetError('name-too-long')
    name = trimmedName || id
  }

  let enabled = false
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') return targetError('invalid-enabled')
    enabled = raw.enabled
  }

  let url = ''
  if (raw.url !== undefined && raw.url !== null && raw.url !== '') {
    const urlCheck = validateWebhookUrl(raw.url, options)
    if (!urlCheck.ok) return targetError(urlCheck.error)
    url = urlCheck.url
  }

  let secret = ''
  if (raw.secret !== undefined && raw.secret !== null) {
    const secretCheck = validateWebhookSecret(raw.secret)
    if (!secretCheck.ok) return targetError(secretCheck.error)
    secret = secretCheck.secret
  }

  let template = 'generic'
  if (raw.template !== undefined && raw.template !== null && raw.template !== '') {
    if (typeof raw.template !== 'string' || !WEBHOOK_TEMPLATES.includes(raw.template)) {
      return targetError('invalid-template')
    }
    template = raw.template
  }

  let trigger = 'away'
  if (raw.trigger !== undefined && raw.trigger !== null && raw.trigger !== '') {
    if (typeof raw.trigger !== 'string' || !WEBHOOK_TRIGGERS.includes(raw.trigger)) {
      return targetError('invalid-trigger')
    }
    trigger = raw.trigger
  }

  const kindsCheck = validateWebhookKinds(raw.kinds)
  if (!kindsCheck.ok) return targetError(kindsCheck.error)

  let payloadFormat = 'text'
  if (raw.payloadFormat !== undefined && raw.payloadFormat !== null && raw.payloadFormat !== '') {
    if (typeof raw.payloadFormat !== 'string' || !WEBHOOK_PAYLOAD_FORMATS.includes(raw.payloadFormat)) {
      return targetError('invalid-payload-format')
    }
    payloadFormat = raw.payloadFormat
  }

  let quietPolicy = 'follow-local'
  if (raw.quietPolicy !== undefined && raw.quietPolicy !== null && raw.quietPolicy !== '') {
    if (typeof raw.quietPolicy !== 'string' || !WEBHOOK_QUIET_POLICIES.includes(raw.quietPolicy)) {
      return targetError('invalid-quiet-policy')
    }
    quietPolicy = raw.quietPolicy
  }

  const headersCheck = validateWebhookCustomHeaders(raw.customHeaders)
  if (!headersCheck.ok) return targetError(headersCheck.error)

  const customTemplateCheck = validateWebhookCustomTemplate(raw.customTemplate)
  if (!customTemplateCheck.ok) return targetError(customTemplateCheck.error)

  const workspacesCheck = validateWebhookWorkspaces(raw.workspaces)
  if (!workspacesCheck.ok) return targetError(workspacesCheck.error)

  return {
    ok: true,
    target: {
      id,
      name,
      enabled,
      url,
      secret,
      template,
      trigger,
      kinds: kindsCheck.kinds,
      payloadFormat,
      quietPolicy,
      customHeaders: headersCheck.headers,
      customTemplate: customTemplateCheck.template,
      workspaces: workspacesCheck.workspaces,
    },
    error: '',
  }
}

/**
 * Validate a list of up to MAX_WEBHOOK_TARGETS (4) unique multi-webhook targets.
 * Fail-closed, never throws.
 */
export function validateWebhookTargets(raw, opts = {}) {
  if (raw === undefined || raw === null) return { ok: true, targets: [], error: '' }
  if (!Array.isArray(raw)) return { ok: false, targets: [], error: 'invalid-type' }
  if (raw.length === 0) return { ok: true, targets: [], error: '' }
  if (raw.length > MAX_WEBHOOK_TARGETS) return { ok: false, targets: [], error: 'too-many-targets' }

  const targets = []
  const seenIds = new Set()
  for (const entry of raw) {
    const res = validateWebhookTarget(entry, opts)
    if (!res.ok) return { ok: false, targets: [], error: res.error }
    if (seenIds.has(res.target.id)) return { ok: false, targets: [], error: 'duplicate-target-id' }
    seenIds.add(res.target.id)
    targets.push(res.target)
  }
  return { ok: true, targets, error: '' }
}

/**
 * Redact a webhook target for client/API responses.
 * Returns ONLY safe non-sensitive metadata — NEVER raw url, secret, customHeaders values, or customTemplate.
 */
export function redactWebhookTargetForClient(target) {
  const t = target && typeof target === 'object' ? target : {}
  const id = typeof t.id === 'string' && WEBHOOK_TARGET_ID_RE.test(t.id)
    && !RESERVED_TARGET_IDS_SET.has(t.id.toLowerCase()) ? t.id : ''
  const rawName = typeof t.name === 'string' ? t.name.replace(TARGET_NAME_CONTROL_RE, '').trim() : ''
  const name = rawName ? rawName.slice(0, MAX_WEBHOOK_TARGET_NAME_LEN) : id
  const rawUrl = typeof t.url === 'string' ? t.url.trim() : ''
  const hasUrl = rawUrl.length > 0
  let urlHost = ''
  if (hasUrl) {
    try {
      const u = new URL(rawUrl)
      const proto = u.protocol.toLowerCase()
      if ((proto === 'https:' || proto === 'http:') && u.host) urlHost = u.host
    } catch {
      urlHost = ''
    }
  }
  const hasSecret = typeof t.secret === 'string' && t.secret.length > 0
  const headerNames = isPlainObject(t.customHeaders)
    ? Object.keys(t.customHeaders)
      .filter((k) => typeof k === 'string' && k.length >= 1 && k.length <= MAX_WEBHOOK_HEADER_NAME_LEN && HEADER_NAME_RE.test(k))
      .slice(0, MAX_WEBHOOK_CUSTOM_HEADERS)
    : []
  const templateSet = typeof t.customTemplate === 'string' && t.customTemplate.trim().length > 0
  const kindsCheck = validateWebhookKinds(t.kinds)
  const workspacesCheck = validateWebhookWorkspaces(t.workspaces)

  return {
    id,
    name,
    enabled: Boolean(t.enabled),
    hasUrl,
    urlHost,
    hasSecret,
    headersCount: headerNames.length,
    headerNames,
    templateSet,
    template: WEBHOOK_TEMPLATES.includes(t.template) ? t.template : 'generic',
    trigger: WEBHOOK_TRIGGERS.includes(t.trigger) ? t.trigger : 'away',
    kinds: kindsCheck.ok ? kindsCheck.kinds : [],
    payloadFormat: WEBHOOK_PAYLOAD_FORMATS.includes(t.payloadFormat) ? t.payloadFormat : 'text',
    quietPolicy: WEBHOOK_QUIET_POLICIES.includes(t.quietPolicy) ? t.quietPolicy : 'follow-local',
    workspaces: workspacesCheck.ok ? [...workspacesCheck.workspaces] : [],
  }
}

/**
 * Pure helper: migrate legacy flat 0.7.4 webhook fields to multi-target array (0.8.0).
 */
export function migrateLegacyWebhookToTargets(state, opts = {}) {
  if (!state || typeof state !== 'object') return []

  if (Array.isArray(state.webhookTargets) && state.webhookTargets.length > 0) {
    const res = validateWebhookTargets(state.webhookTargets, opts)
    if (res.ok) return res.targets
    const sanitized = []
    const seenIds = new Set()
    for (const entry of state.webhookTargets) {
      const one = validateWebhookTarget(entry, opts)
      if (!one.ok || seenIds.has(one.target.id)) continue
      seenIds.add(one.target.id)
      sanitized.push(one.target)
      if (sanitized.length >= MAX_WEBHOOK_TARGETS) break
    }
    return sanitized
  }

  const hasLegacyUrl = typeof state.webhookUrl === 'string' && state.webhookUrl.trim() !== ''
  if (hasLegacyUrl || state.webhookEnabled === true) {
    const kindsCheck = validateWebhookKinds(state.webhookKinds)
    const headersCheck = validateWebhookCustomHeaders(state.webhookCustomHeaders)
    const templateCheck = validateWebhookCustomTemplate(state.webhookCustomTemplate)
    const candidate = {
      id: 'default',
      name: 'Primary',
      enabled: Boolean(state.webhookEnabled),
      url: hasLegacyUrl ? state.webhookUrl.trim() : '',
      secret: typeof state.webhookSecret === 'string' ? state.webhookSecret : '',
      template: WEBHOOK_TEMPLATES.includes(state.webhookTemplate) ? state.webhookTemplate : 'generic',
      trigger: WEBHOOK_TRIGGERS.includes(state.webhookTrigger) ? state.webhookTrigger : 'away',
      kinds: kindsCheck.ok ? kindsCheck.kinds : [],
      payloadFormat: WEBHOOK_PAYLOAD_FORMATS.includes(state.webhookPayloadFormat) ? state.webhookPayloadFormat : 'text',
      quietPolicy: WEBHOOK_QUIET_POLICIES.includes(state.webhookQuietPolicy) ? state.webhookQuietPolicy : 'follow-local',
      customHeaders: headersCheck.ok ? { ...headersCheck.headers } : {},
      customTemplate: templateCheck.ok ? templateCheck.template : '',
    }
    const validated = validateWebhookTarget(candidate, opts)
    return validated.ok ? [validated.target] : []
  }

  return []
}
