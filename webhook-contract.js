// origin: deepseek-v4.1-flash/w073-w2-webhook | 2026-12-27T00:00:00+08:00 | Single-source zero-dep webhook contract: shared templates/limits/SSRF URL, secret, custom header & JSON template validators

export const WEBHOOK_TEMPLATES = Object.freeze(['generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack'])
export const WEBHOOK_TRIGGERS = Object.freeze(['away', 'urgent', 'always'])
export const WEBHOOK_SIGNING_TEMPLATES = Object.freeze(['dingtalk', 'feishu'])

export const MAX_WEBHOOK_URL_LEN = 2048
export const MAX_WEBHOOK_SECRET_LEN = 512
export const MAX_WEBHOOK_CUSTOM_HEADERS = 8
export const MAX_WEBHOOK_HEADER_NAME_LEN = 64
export const MAX_WEBHOOK_HEADER_VALUE_LEN = 512
export const MAX_WEBHOOK_CUSTOM_TEMPLATE_LEN = 2048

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
const PLACEHOLDERS_SET = new Set(WEBHOOK_TEMPLATE_PLACEHOLDERS)
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/
const HEADER_VALUE_CONTROL_RE = /[\u0000-\u001F\u007F]/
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

/** Convert the tail of an IPv4-mapped IPv6 address (hex pairs or dotted quad) to dotted IPv4. */
function mappedIpv4(tail) {
  if (tail.includes('.')) return tail
  const parts = tail.split(':')
  if (parts.length !== 2) return ''
  const hi = parseInt(parts[0], 16)
  const lo = parseInt(parts[1], 16)
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) return ''
  return [((hi >> 8) & 255), (hi & 255), ((lo >> 8) & 255), (lo & 255)].join('.')
}

/**
 * Classify an IPv4 literal:
 * 'metadata' (always blocked: unspecified / cloud metadata / link-local),
 * 'loopback', 'private' (RFC1918), or 'public'.
 */
function classifyIpv4(ip) {
  if (!IPV4_RE.test(ip)) return 'public'
  const parts = ip.split('.').map((x) => Number(x))
  if (parts.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return 'public'
  if (parts[0] === 0) return 'metadata' // 0.0.0.0/8 (unspecified)
  if (parts[0] === 169 && parts[1] === 254) return 'metadata' // link-local + cloud metadata
  if (parts[0] === 127) return 'loopback'
  if (parts[0] === 10) return 'private'
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return 'private'
  if (parts[0] === 192 && parts[1] === 168) return 'private'
  return 'public'
}

/**
 * Classify a normalized hostname (IPv4 literal, IPv6 literal without brackets, or DNS name).
 */
function classifyHost(host) {
  if (!host) return 'invalid'

  if (host.includes(':')) {
    // IPv6 literal (brackets already stripped).
    if (host === '::1') return 'loopback'
    if (host === '::') return 'metadata' // unspecified address, always blocked
    if (host.startsWith('::ffff:')) {
      const ip = mappedIpv4(host.slice('::ffff:'.length))
      if (ip) return classifyIpv4(ip)
      return 'private' // unparseable mapped form: fail closed
    }
    const first = host.split(':')[0]
    if (/^fe[89ab][0-9a-f]$/.test(first)) return 'metadata' // fe80::/10 link-local
    if (/^f[cd][0-9a-f]{2}$/.test(first)) return 'private' // fc00::/7 unique local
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
