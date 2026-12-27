// origin: deepseek-v4.1-flash/w071p-webhook-mod | 2026-12-26T00:00:00+08:00 | Away-from-desk metadata-only Webhook notification module (zero deps, SSRF-hardened, never throws)

import { createHmac } from 'node:crypto'

export const WEBHOOK_TEMPLATES = Object.freeze(['generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack'])
export const WEBHOOK_TRIGGERS = Object.freeze(['away', 'urgent', 'always'])
export const MAX_WEBHOOK_URL_LEN = 2048
export const MAX_WEBHOOK_SECRET_LEN = 512

const MAX_TITLE_LEN = 140
const MAX_SUBTITLE_LEN = 140
const MAX_BODY_LEN = 240
const MAX_TIMESTAMP_LEN = 64
const MAX_KIND_LEN = 64
const DEFAULT_TIMEOUT_MS = 8000
const MAX_TIMEOUT_MS = 120000
const NTFY_FALLBACK_TITLE = 'DSH Notification'

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]/g
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F-\u009F\s]/
const PRINTABLE_ASCII_RE = /^[\x20-\x7E]+$/
const IPV4_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/
const SECRET_CONTROL_RE = /[\u0000-\u001F\u007F]/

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

/**
 * Official DingTalk custom-robot signing:
 *   stringToSign = `${timestamp}\n${secret}`
 *   sign = base64(HMAC-SHA256(key=secret, data=stringToSign))
 */
export function computeDingtalkSign(secret, timestampMs) {
  const ts = String(Math.floor(Number(timestampMs)))
  const stringToSign = `${ts}\n${secret}`
  const sign = createHmac('sha256', Buffer.from(secret, 'utf8'))
    .update(stringToSign, 'utf8')
    .digest('base64')
  return { timestamp: ts, sign }
}

/**
 * Official Feishu (Lark) custom-bot v2 signing:
 *   stringToSign = `${timestamp}\n${secret}`
 *   sign = base64(HMAC-SHA256(key=stringToSign, data=''))
 */
export function computeFeishuSign(secret, timestampSec) {
  const ts = String(Math.floor(Number(timestampSec)))
  const stringToSign = `${ts}\n${secret}`
  const sign = createHmac('sha256', Buffer.from(stringToSign, 'utf8'))
    .update('')
    .digest('base64')
  return { timestamp: ts, sign }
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

export function shouldSendWebhook(options = {}) {
  const { enabled, url, trigger = 'away', kind = 'success', isAway = false } =
    options && typeof options === 'object' ? options : {}

  if (!enabled) return false
  if (typeof url !== 'string' || url.trim() === '') return false

  const normalizedTrigger = WEBHOOK_TRIGGERS.includes(trigger) ? trigger : 'away'
  if (normalizedTrigger === 'always') return true
  if (normalizedTrigger === 'urgent') {
    return kind === 'approval' || kind === 'error' || kind === 'needs-input'
  }
  // 'away'
  return isAway === true || kind === 'idle'
}

function sanitizeField(value, maxLen) {
  if (value === null || value === undefined) return ''
  let text = typeof value === 'string' ? value : String(value)
  text = text.replace(CONTROL_CHARS_RE, '').trim()
  if (text.length > maxLen) {
    text = Array.from(text).slice(0, maxLen).join('').trimEnd()
  }
  return text
}

export function buildWebhookPayload(options = {}) {
  const {
    template = 'generic',
    kind = 'success',
    title = '',
    subtitle = '',
    body = '',
    timestamp = new Date().toISOString(),
    secret = '',
    nowMs = Date.now(),
  } = options && typeof options === 'object' ? options : {}

  const safeTitle = sanitizeField(title, MAX_TITLE_LEN)
  const safeSubtitle = sanitizeField(subtitle, MAX_SUBTITLE_LEN)
  const safeBody = sanitizeField(body, MAX_BODY_LEN)
  const eventKind = sanitizeField(kind, MAX_KIND_LEN) || 'success'
  const safeTimestamp = typeof timestamp === 'string'
    ? sanitizeField(timestamp, MAX_TIMESTAMP_LEN)
    : sanitizeField(String(timestamp ?? ''), MAX_TIMESTAMP_LEN)

  const summaryText = [safeTitle, safeSubtitle, safeBody].filter(Boolean).join('\n')
  const tpl = WEBHOOK_TEMPLATES.includes(template) ? template : 'generic'

  if (tpl === 'bark') {
    const barkBody = [safeSubtitle, safeBody].filter(Boolean).join(' · ') || safeTitle
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: safeTitle || 'DSH',
        body: barkBody,
        group: 'DSH',
        level: (eventKind === 'approval' || eventKind === 'error') ? 'timeSensitive' : 'active',
      }),
    }
  }

  if (tpl === 'ntfy') {
    // HTTP header values must be ASCII/Latin-1 (Node fetch rejects non-ByteString headers).
    // Keep the header strictly ASCII; the full (possibly CJK) title is always in the body.
    const asciiTitle = safeTitle && PRINTABLE_ASCII_RE.test(safeTitle) ? safeTitle : NTFY_FALLBACK_TITLE
    const priority = (eventKind === 'approval' || eventKind === 'error') ? 'high' : 'default'
    const tags = eventKind === 'error' ? 'warning' : (eventKind === 'approval' ? 'bell' : 'white_check_mark')
    return {
      method: 'POST',
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        Title: asciiTitle,
        Priority: priority,
        Tags: tags,
      },
      body: summaryText,
    }
  }

  if (tpl === 'feishu') {
    const secretCheck = typeof secret === 'string' && secret.length > 0
      ? validateWebhookSecret(secret)
      : null
    let signFields = null
    if (secretCheck && secretCheck.ok) {
      const { timestamp: ts, sign } = computeFeishuSign(secretCheck.secret, Math.floor(Number(nowMs) / 1000))
      signFields = { timestamp: ts, sign }
    }
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ msg_type: 'text', content: { text: summaryText }, ...(signFields || {}) }),
    }
  }

  if (tpl === 'dingtalk' || tpl === 'wecom') {
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ msgtype: 'text', text: { content: summaryText } }),
    }
  }

  if (tpl === 'discord') {
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: summaryText }),
    }
  }

  if (tpl === 'slack') {
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: summaryText }),
    }
  }

  // 'generic' and unknown-template fallback.
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      source: 'dsh-notification-focus',
      event: 'notification',
      kind: eventKind,
      title: safeTitle,
      subtitle: safeSubtitle,
      summary: safeBody,
      timestamp: safeTimestamp,
    }),
  }
}

export async function sendWebhookNotification(options = {}) {
  const {
    url,
    template = 'generic',
    kind = 'success',
    title = '',
    subtitle = '',
    body = '',
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchFn,
    allowLoopbackHttp = false,
    secret = '',
    nowMs = Date.now(),
  } = options && typeof options === 'object' ? options : {}

  let check
  try {
    check = validateWebhookUrl(url, { allowLoopbackHttp })
  } catch {
    return { ok: false, status: 0, host: '', error: 'invalid-url', timeout: false }
  }
  if (!check.ok) {
    return { ok: false, status: 0, host: '', error: check.error, timeout: false }
  }

  const secretCheck = validateWebhookSecret(secret)
  if (!secretCheck.ok) {
    return { ok: false, status: 0, host: check.host, error: 'invalid-secret', timeout: false }
  }
  const safeSecret = secretCheck.secret
  const tpl = WEBHOOK_TEMPLATES.includes(template) ? template : 'generic'

  let timer = null
  let timedOut = false
  try {
    const payload = buildWebhookPayload({
      template: tpl,
      kind,
      title,
      subtitle,
      body,
      secret: tpl === 'feishu' ? safeSecret : '',
      nowMs,
    })
    const fetchImpl = typeof fetchFn === 'function' ? fetchFn : globalThis.fetch
    if (typeof fetchImpl !== 'function') {
      return { ok: false, status: 0, host: check.host, error: 'network-error', timeout: false }
    }

    // DingTalk signs via query params (timestamp + sign) on the webhook URL.
    // Never expose the signed URL in results or errors; host stays check.host.
    let fetchUrl = check.url
    if (tpl === 'dingtalk' && safeSecret.length > 0) {
      const u = new URL(check.url)
      const { timestamp, sign } = computeDingtalkSign(safeSecret, nowMs)
      u.searchParams.set('timestamp', timestamp)
      u.searchParams.set('sign', sign)
      fetchUrl = u.toString()
    }

    const parsedTimeout = Number(timeoutMs)
    const effectiveTimeout = Number.isFinite(parsedTimeout) && parsedTimeout > 0
      ? Math.min(Math.max(1, Math.floor(parsedTimeout)), MAX_TIMEOUT_MS)
      : DEFAULT_TIMEOUT_MS

    const controller = new AbortController()
    const TIMEOUT = Symbol('webhook-timeout')
    let fireTimeout = null
    const timeoutPromise = new Promise((resolve) => { fireTimeout = resolve })
    timer = setTimeout(() => {
      timedOut = true
      try { controller.abort() } catch { /* ignore abort errors */ }
      if (typeof fireTimeout === 'function') fireTimeout(TIMEOUT)
    }, effectiveTimeout)
    if (typeof timer.unref === 'function') timer.unref()

    let resp
    try {
      const fetchPromise = Promise.resolve().then(() => fetchImpl(fetchUrl, {
        method: payload.method,
        headers: payload.headers,
        body: payload.body,
        redirect: 'error',
        signal: controller.signal,
      }))
      // Attach a no-op handler so a late rejection after the timeout wins the race
      // never becomes an UnhandledRejection in Node (race still observes the rejection).
      fetchPromise.catch(() => {})
      resp = await Promise.race([fetchPromise, timeoutPromise])
    } catch {
      if (timedOut) return { ok: false, status: 0, host: check.host, error: 'timeout', timeout: true }
      return { ok: false, status: 0, host: check.host, error: 'network-error', timeout: false }
    }

    if (timedOut || resp === TIMEOUT) {
      return { ok: false, status: 0, host: check.host, error: 'timeout', timeout: true }
    }

    const status = Number(resp?.status || 0)
    const isOk = Boolean(resp && resp.ok)
    if (isOk && (tpl === 'dingtalk' || tpl === 'wecom' || tpl === 'feishu') && typeof resp.text === 'function') {
      let parsedBody = null
      const textPromise = Promise.resolve().then(() => resp.text())
      // Same guard as fetchPromise: a body read that rejects after the timeout wins
      // the race must never surface as an UnhandledRejection in Node.
      textPromise.catch(() => {})
      let rawText = null
      try {
        rawText = await Promise.race([textPromise, timeoutPromise])
      } catch {
        rawText = null // body read error / stubbed mock: keep ok:true
      }
      if (timedOut || rawText === TIMEOUT) {
        return { ok: false, status: 0, host: check.host, error: 'timeout', timeout: true }
      }
      try {
        if (typeof rawText === 'string' && rawText.length > 0) {
          parsedBody = JSON.parse(rawText.slice(0, 4096))
        }
      } catch {
        parsedBody = null // non-JSON / read error: keep ok:true
      }
      if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
        if (tpl === 'dingtalk' || tpl === 'wecom') {
          if (typeof parsedBody.errcode === 'number' && Number.isFinite(parsedBody.errcode) && parsedBody.errcode !== 0) {
            return { ok: false, status, host: check.host, error: 'app-error-' + parsedBody.errcode, timeout: false }
          }
        } else if (tpl === 'feishu') {
          if (typeof parsedBody.code === 'number' && Number.isFinite(parsedBody.code) && parsedBody.code !== 0) {
            return { ok: false, status, host: check.host, error: 'app-error-' + parsedBody.code, timeout: false }
          }
          if (typeof parsedBody.StatusCode === 'number' && Number.isFinite(parsedBody.StatusCode) && parsedBody.StatusCode !== 0) {
            return { ok: false, status, host: check.host, error: 'app-error-' + parsedBody.StatusCode, timeout: false }
          }
        }
      }
    }
    return {
      ok: isOk,
      status,
      host: check.host,
      error: isOk ? '' : ('http-' + status),
      timeout: false,
    }
  } catch {
    if (timedOut) return { ok: false, status: 0, host: check.host, error: 'timeout', timeout: true }
    return { ok: false, status: 0, host: check.host, error: 'network-error', timeout: false }
  } finally {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }
}

function boundedInt(value, fallback, min) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.floor(n))
}

export function createWebhookSender(options = {}) {
  const { maxConcurrent = 2, maxQueue = 8 } =
    options && typeof options === 'object' ? options : {}
  const concurrency = boundedInt(maxConcurrent, 2, 1)
  const queueLimit = boundedInt(maxQueue, 8, 0)

  let active = 0
  const queue = []

  function start(taskOpts, resolve) {
    active++
    Promise.resolve()
      .then(() => sendWebhookNotification(taskOpts))
      .catch(() => ({ ok: false, status: 0, host: '', error: 'network-error', timeout: false }))
      .then((result) => {
        active--
        resolve(result)
        drain()
      })
  }

  function drain() {
    while (active < concurrency && queue.length > 0) {
      const next = queue.shift()
      start(next.opts, next.resolve)
    }
  }

  function send(taskOpts) {
    return new Promise((resolve) => {
      if (active < concurrency && queue.length === 0) {
        start(taskOpts, resolve)
        return
      }
      if (queue.length >= queueLimit) {
        resolve({ ok: false, dropped: true, error: 'queue-full' })
        return
      }
      queue.push({ opts: taskOpts, resolve })
      drain()
    })
  }

  function clear() {
    const pending = queue.splice(0, queue.length)
    for (const item of pending) {
      item.resolve({ ok: false, dropped: true, error: 'cleared' })
    }
    return pending.length
  }

  function pendingCount() {
    return active + queue.length
  }

  return { send, clear, pendingCount }
}
