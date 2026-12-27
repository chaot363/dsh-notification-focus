// origin: deepseek-v4.1-flash/w071p-webhook-mod | 2026-12-26T00:00:00+08:00 | Away-from-desk metadata-only Webhook notification module (zero deps, SSRF-hardened, never throws); v2: shared webhook-contract, retries/dropped observability, custom headers/templates, telemetry

import { createHmac } from 'node:crypto'
import {
  WEBHOOK_TEMPLATES,
  WEBHOOK_TRIGGERS,
  WEBHOOK_SIGNING_TEMPLATES,
  MAX_WEBHOOK_URL_LEN,
  MAX_WEBHOOK_SECRET_LEN,
  MAX_WEBHOOK_CUSTOM_HEADERS,
  MAX_WEBHOOK_HEADER_NAME_LEN,
  MAX_WEBHOOK_HEADER_VALUE_LEN,
  MAX_WEBHOOK_CUSTOM_TEMPLATE_LEN,
  FORBIDDEN_WEBHOOK_HEADERS,
  WEBHOOK_TEMPLATE_PLACEHOLDERS,
  validateWebhookUrl,
  validateWebhookSecret,
  redactWebhookUrl,
  validateWebhookCustomHeaders,
  validateWebhookCustomTemplate,
  renderWebhookCustomTemplate,
} from './webhook-contract.js'

export {
  WEBHOOK_TEMPLATES,
  WEBHOOK_TRIGGERS,
  WEBHOOK_SIGNING_TEMPLATES,
  MAX_WEBHOOK_URL_LEN,
  MAX_WEBHOOK_SECRET_LEN,
  MAX_WEBHOOK_CUSTOM_HEADERS,
  MAX_WEBHOOK_HEADER_NAME_LEN,
  MAX_WEBHOOK_HEADER_VALUE_LEN,
  MAX_WEBHOOK_CUSTOM_TEMPLATE_LEN,
  FORBIDDEN_WEBHOOK_HEADERS,
  WEBHOOK_TEMPLATE_PLACEHOLDERS,
  validateWebhookUrl,
  validateWebhookSecret,
  redactWebhookUrl,
  validateWebhookCustomHeaders,
  validateWebhookCustomTemplate,
  renderWebhookCustomTemplate,
}

const MAX_TITLE_LEN = 140
const MAX_SUBTITLE_LEN = 140
const MAX_BODY_LEN = 240
const MAX_SESSION_LEN = 120
const MAX_TIMESTAMP_LEN = 64
const MAX_KIND_LEN = 64
const DEFAULT_TIMEOUT_MS = 8000
const MAX_TIMEOUT_MS = 120000
const DEFAULT_MAX_RETRIES = 2
const MAX_RETRIES_CAP = 5
const DEFAULT_RETRY_BASE_MS = 300
const MAX_TOTAL_TIMEOUT_MS = 10 * 60 * 1000
const NTFY_FALLBACK_TITLE = 'DSH Notification'

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]/g
const PRINTABLE_ASCII_RE = /^[\x20-\x7E]+$/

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

function boundedInt(value, fallback, min, max = Infinity) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.floor(n)))
}

function readResponseHeader(resp, name) {
  const headers = resp && resp.headers
  if (!headers) return null
  try {
    if (typeof headers.get === 'function') return headers.get(name)
    if (typeof headers === 'object') {
      const lower = name.toLowerCase()
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === lower) return headers[key]
      }
    }
  } catch { /* ignore header read errors */ }
  return null
}

function parseRetryAfterHeader(raw, nowMs) {
  if (raw === null || raw === undefined) return null
  const text = String(raw).trim()
  if (!text) return null
  if (/^\d+$/.test(text)) {
    const seconds = Number(text)
    if (!Number.isFinite(seconds)) return Infinity
    const ms = seconds * 1000
    return Number.isFinite(ms) ? ms : Infinity
  }
  const parsedDate = Date.parse(text)
  if (!Number.isFinite(parsedDate)) return null
  return Math.max(0, parsedDate - nowMs)
}

function defaultSleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal && signal.aborted) { resolve(); return }
    let settled = false
    let timer = null
    const cleanup = () => {
      if (timer) { clearTimeout(timer); timer = null }
      if (signal && typeof signal.removeEventListener === 'function') {
        try { signal.removeEventListener('abort', onAbort) } catch { /* ignore */ }
      }
    }
    const finish = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }
    const onAbort = () => finish()
    timer = setTimeout(finish, Math.max(0, ms))
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })
}

function sleepWithSignal(delayMs, signal, sleepFn) {
  if (signal && signal.aborted) return Promise.resolve(false)
  const sleeper = typeof sleepFn === 'function' ? sleepFn : defaultSleep
  if (!signal || typeof signal.addEventListener !== 'function') {
    return new Promise((resolve) => {
      Promise.resolve().then(() => sleeper(delayMs)).then(() => resolve(true), () => resolve(true))
    })
  }
  return new Promise((resolve) => {
    let settled = false
    const cleanup = () => {
      try { signal.removeEventListener('abort', onAbort) } catch { /* ignore */ }
    }
    const finish = (value) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }
    const onAbort = () => finish(false)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) { finish(false); return }
    Promise.resolve().then(() => sleeper(delayMs, signal)).then(() => finish(true), () => finish(true))
  })
}

async function performWebhookAttempt({
  fetchImpl, fetchUrl, payload, timeoutMs, host, isDingTalkOrWeCom, isFeishu,
}) {
  let timer = null
  let timedOut = false
  try {
    const controller = new AbortController()
    const TIMEOUT = Symbol('webhook-timeout')
    let fireTimeout = null
    const timeoutPromise = new Promise((resolve) => { fireTimeout = resolve })
    timer = setTimeout(() => {
      timedOut = true
      try { controller.abort() } catch { /* ignore abort errors */ }
      if (typeof fireTimeout === 'function') fireTimeout(TIMEOUT)
    }, Math.max(1, timeoutMs))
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
      if (timedOut) {
        return {
          result: { ok: false, status: 0, host, error: 'timeout', timeout: true },
          retryAfterRaw: null,
        }
      }
      return {
        result: { ok: false, status: 0, host, error: 'network-error', timeout: false },
        retryAfterRaw: null,
      }
    }

    if (timedOut || resp === TIMEOUT) {
      return {
        result: { ok: false, status: 0, host, error: 'timeout', timeout: true },
        retryAfterRaw: null,
      }
    }

    const status = Number(resp?.status || 0)
    const isOk = Boolean(resp && resp.ok)
    const retryAfterRaw = (status === 429 || status === 503) ? readResponseHeader(resp, 'retry-after') : null

    if (isOk && (isDingTalkOrWeCom || isFeishu) && typeof resp.text === 'function') {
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
        return {
          result: { ok: false, status: 0, host, error: 'timeout', timeout: true },
          retryAfterRaw: null,
        }
      }
      try {
        if (typeof rawText === 'string' && rawText.length > 0) {
          parsedBody = JSON.parse(rawText.slice(0, 4096))
        }
      } catch {
        parsedBody = null // non-JSON / read error: keep ok:true
      }
      if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
        if (isDingTalkOrWeCom) {
          if (typeof parsedBody.errcode === 'number' && Number.isFinite(parsedBody.errcode) && parsedBody.errcode !== 0) {
            return {
              result: { ok: false, status, host, error: 'app-error-' + parsedBody.errcode, timeout: false },
              retryAfterRaw: null,
            }
          }
        } else if (isFeishu) {
          if (typeof parsedBody.code === 'number' && Number.isFinite(parsedBody.code) && parsedBody.code !== 0) {
            return {
              result: { ok: false, status, host, error: 'app-error-' + parsedBody.code, timeout: false },
              retryAfterRaw: null,
            }
          }
          if (typeof parsedBody.StatusCode === 'number' && Number.isFinite(parsedBody.StatusCode) && parsedBody.StatusCode !== 0) {
            return {
              result: { ok: false, status, host, error: 'app-error-' + parsedBody.StatusCode, timeout: false },
              retryAfterRaw: null,
            }
          }
        }
      }
    }

    return {
      result: {
        ok: isOk,
        status,
        host,
        error: isOk ? '' : ('http-' + status),
        timeout: false,
      },
      retryAfterRaw,
    }
  } catch {
    if (timedOut) {
      return {
        result: { ok: false, status: 0, host, error: 'timeout', timeout: true },
        retryAfterRaw: null,
      }
    }
    return {
      result: { ok: false, status: 0, host, error: 'network-error', timeout: false },
      retryAfterRaw: null,
    }
  } finally {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }
}

function isRetryableResult(result) {
  if (!result || result.ok) return false
  const error = String(result.error || '')
  const status = Number(result.status || 0)
  if (error === 'network-error' || error === 'timeout') return true
  if (status === 429 && error === 'http-429') return true
  if (status >= 500 && status <= 599 && error === 'http-' + status) return true
  return false
}

export async function sendWebhookNotification(options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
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
    timestamp,
    session = '',
    customHeaders,
    customTemplate = '',
    signal,
    sleepFn,
    jitterFn,
    nowFn,
  } = opts

  let check
  try {
    check = validateWebhookUrl(url, { allowLoopbackHttp })
  } catch {
    return { ok: false, status: 0, host: '', error: 'invalid-url', timeout: false }
  }
  if (!check.ok) {
    return { ok: false, status: 0, host: '', error: check.error, timeout: false }
  }

  const headersCheck = validateWebhookCustomHeaders(customHeaders)
  if (!headersCheck.ok) {
    return { ok: false, status: 0, host: check.host, error: 'invalid-headers', timeout: false }
  }

  const tpl = WEBHOOK_TEMPLATES.includes(template) ? template : 'generic'

  let customTemplateBody = null
  if (tpl === 'generic' && customTemplate !== undefined && customTemplate !== null && customTemplate !== '') {
    const templateCheck = validateWebhookCustomTemplate(customTemplate)
    if (!templateCheck.ok) {
      return { ok: false, status: 0, host: check.host, error: 'invalid-custom-template', timeout: false }
    }
    const safeTitle = sanitizeField(title, MAX_TITLE_LEN)
    const safeBody = sanitizeField(body, MAX_BODY_LEN)
    const safeSession = sanitizeField(session, MAX_SESSION_LEN)
    const eventKind = sanitizeField(kind, MAX_KIND_LEN) || 'success'
    const safeTimestamp = typeof timestamp === 'string'
      ? sanitizeField(timestamp, MAX_TIMESTAMP_LEN)
      : sanitizeField(new Date(Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now()).toISOString(), MAX_TIMESTAMP_LEN)
    const rendered = renderWebhookCustomTemplate(customTemplate, {
      title: safeTitle,
      body: safeBody,
      type: eventKind,
      session: safeSession,
      timestamp: safeTimestamp,
      host: check.host,
      event: 'notification',
    })
    if (!rendered.ok) {
      return { ok: false, status: 0, host: check.host, error: 'invalid-custom-template', timeout: false }
    }
    customTemplateBody = rendered.body
  }

  // Only DingTalk / Feishu validate and use the signing secret. A stale/invalid
  // secret passed with any other template is ignored (never fails delivery).
  let safeSecret = ''
  if (WEBHOOK_SIGNING_TEMPLATES.includes(tpl)) {
    const secretCheck = validateWebhookSecret(secret)
    if (!secretCheck.ok) {
      return { ok: false, status: 0, host: check.host, error: 'invalid-secret', timeout: false }
    }
    safeSecret = secretCheck.secret
  }

  try {
    const payloadBase = buildWebhookPayload({
      template: tpl,
      kind,
      title,
      subtitle,
      body,
      timestamp,
      secret: tpl === 'feishu' ? safeSecret : '',
      nowMs,
    })
    let payload = payloadBase
    if (customTemplateBody !== null) {
      payload = { ...payloadBase, method: 'POST', headers: { ...payloadBase.headers, 'content-type': 'application/json' }, body: customTemplateBody }
    }

    // Merge validated custom headers without overwriting content-type or any existing
    // payload header (case-insensitive check is defense in depth on top of the validator).
    const existingLower = new Set(Object.keys(payload.headers || {}).map((k) => k.toLowerCase()))
    if (headersCheck.headers && Object.keys(headersCheck.headers).length > 0) {
      const merged = { ...payload.headers }
      for (const [name, value] of Object.entries(headersCheck.headers)) {
        const lower = name.toLowerCase()
        if (lower === 'content-type' || lower === 'host' || existingLower.has(lower)) continue
        merged[name] = value
        existingLower.add(lower)
      }
      payload = { ...payload, headers: merged }
    }

    const fetchImpl = typeof fetchFn === 'function' ? fetchFn : globalThis.fetch
    if (typeof fetchImpl !== 'function') {
      return { ok: false, status: 0, host: check.host, error: 'network-error', timeout: false }
    }

    // DingTalk signs via query params (timestamp + sign) on the webhook URL.
    // Never expose the signed URL in results or errors; host stays check.host.
    let fetchUrl = check.url
    if (tpl === 'dingtalk' && safeSecret.length > 0) {
      const u = new URL(check.url)
      const { timestamp: dingTs, sign } = computeDingtalkSign(safeSecret, nowMs)
      u.searchParams.set('timestamp', dingTs)
      u.searchParams.set('sign', sign)
      fetchUrl = u.toString()
    }

    const parsedTimeout = Number(timeoutMs)
    const effectiveTimeout = Number.isFinite(parsedTimeout) && parsedTimeout > 0
      ? Math.min(Math.max(1, Math.floor(parsedTimeout)), MAX_TIMEOUT_MS)
      : DEFAULT_TIMEOUT_MS

    const maxRetries = opts.maxRetries === undefined
      ? DEFAULT_MAX_RETRIES
      : boundedInt(opts.maxRetries, DEFAULT_MAX_RETRIES, 0, MAX_RETRIES_CAP)
    const retryBaseMs = opts.retryBaseMs === undefined
      ? DEFAULT_RETRY_BASE_MS
      : boundedInt(opts.retryBaseMs, DEFAULT_RETRY_BASE_MS, 0)
    const rawTotalTimeout = opts.totalTimeoutMs === undefined
      ? Math.min(Math.max(effectiveTimeout * 2, 15000), MAX_TIMEOUT_MS)
      : boundedInt(opts.totalTimeoutMs, Math.min(Math.max(effectiveTimeout * 2, 15000), MAX_TIMEOUT_MS), 1, MAX_TOTAL_TIMEOUT_MS)

    const clock = typeof nowFn === 'function' ? nowFn : Date.now
    const deadline = clock() + rawTotalTimeout
    const externalSignal = signal && typeof signal === 'object' ? signal : null
    const jitter = typeof jitterFn === 'function' ? jitterFn : (delay) => {
      const span = Math.max(0, Number(delay) || 0) * 0.2
      return span > 0 ? Math.floor(Math.random() * span) : 0
    }

    const isDingTalkOrWeCom = tpl === 'dingtalk' || tpl === 'wecom'
    const isFeishu = tpl === 'feishu'

    let retriesDone = 0
    let lastResult = null
    for (;;) {
      const remainingBeforeAttempt = deadline - clock()
      if (remainingBeforeAttempt <= 0) {
        return lastResult || { ok: false, status: 0, host: check.host, error: 'timeout', timeout: true }
      }
      const attemptTimeout = Math.min(effectiveTimeout, remainingBeforeAttempt)
      const attempt = await performWebhookAttempt({
        fetchImpl,
        fetchUrl,
        payload,
        timeoutMs: attemptTimeout,
        host: check.host,
        isDingTalkOrWeCom,
        isFeishu,
      })
      const result = attempt.result
      lastResult = result
      if (result.ok) return result
      if (!isRetryableResult(result)) return result
      if (retriesDone >= maxRetries) return result

      const remainingAfterFailure = deadline - clock()
      if (remainingAfterFailure <= 0) return result

      let delayMs = null
      if ((result.status === 429 || result.status === 503) && attempt.retryAfterRaw !== null && attempt.retryAfterRaw !== undefined) {
        const parsedRetryAfter = parseRetryAfterHeader(attempt.retryAfterRaw, clock())
        if (parsedRetryAfter !== null) delayMs = parsedRetryAfter
      }
      if (delayMs === null) {
        const baseDelay = retryBaseMs * (3 ** retriesDone)
        let extra = 0
        try {
          const j = Number(jitter(baseDelay))
          if (Number.isFinite(j) && j > 0) extra = j
        } catch { /* fall back to zero jitter */ }
        delayMs = baseDelay + extra
      }
      if (!Number.isFinite(delayMs)) return result
      if (delayMs < 0) delayMs = 0
      // Never sleep past the overall task deadline: stop retrying instead.
      if (delayMs >= remainingAfterFailure) return result
      if (externalSignal && externalSignal.aborted) return result
      const slept = await sleepWithSignal(delayMs, externalSignal, sleepFn)
      if (!slept || (externalSignal && externalSignal.aborted)) return result
      retriesDone += 1
    }
  } catch {
    return { ok: false, status: 0, host: check.host, error: 'network-error', timeout: false }
  }
}

function safeHostForOptions(taskOpts) {
  try {
    const opts = taskOpts && typeof taskOpts === 'object' ? taskOpts : {}
    const check = validateWebhookUrl(opts.url, { allowLoopbackHttp: Boolean(opts.allowLoopbackHttp) })
    return check && check.ok ? check.host : ''
  } catch {
    return ''
  }
}

function droppedResult(reason, taskOpts) {
  return {
    ok: false,
    dropped: true,
    dropReason: reason,
    status: 0,
    host: safeHostForOptions(taskOpts),
    error: reason,
    timeout: false,
  }
}

export function createWebhookSender(options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const { maxConcurrent = 2, maxQueue = 8 } = opts
  const concurrency = boundedInt(maxConcurrent, 2, 1)
  const queueLimit = boundedInt(maxQueue, 8, 0)

  const senderDefaults = {}
  for (const key of ['maxRetries', 'retryBaseMs', 'totalTimeoutMs', 'timeoutMs', 'sleepFn', 'jitterFn', 'nowFn']) {
    if (opts[key] !== undefined) senderDefaults[key] = opts[key]
  }

  let active = 0
  let disposed = false
  const queue = []
  const running = new Set()

  function start(taskOpts, resolve) {
    active++
    const controller = new AbortController()
    const task = { controller }
    running.add(task)

    const base = taskOpts && typeof taskOpts === 'object' ? taskOpts : {}
    let cleanupLink = null
    const externalSignal = base.signal && typeof base.signal === 'object' ? base.signal : null
    if (externalSignal) {
      if (externalSignal.aborted) {
        try { controller.abort() } catch { /* ignore */ }
      } else if (typeof externalSignal.addEventListener === 'function') {
        const onExternalAbort = () => {
          try { controller.abort() } catch { /* ignore */ }
        }
        externalSignal.addEventListener('abort', onExternalAbort, { once: true })
        cleanupLink = () => {
          try { externalSignal.removeEventListener('abort', onExternalAbort) } catch { /* ignore */ }
        }
      }
    }

    const merged = { ...senderDefaults, ...base, signal: controller.signal }
    Promise.resolve()
      .then(() => sendWebhookNotification(merged))
      .catch(() => ({
        ok: false,
        status: 0,
        host: safeHostForOptions(taskOpts),
        error: 'network-error',
        timeout: false,
      }))
      .then((result) => {
        running.delete(task)
        if (cleanupLink) { try { cleanupLink() } catch { /* ignore */ } }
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
      if (disposed) {
        resolve(droppedResult('cleared', taskOpts))
        return
      }
      if (active < concurrency && queue.length === 0) {
        start(taskOpts, resolve)
        return
      }
      if (queue.length >= queueLimit) {
        resolve(droppedResult('queue-full', taskOpts))
        return
      }
      queue.push({ opts: taskOpts, resolve })
      drain()
    })
  }

  function abortRunning() {
    for (const task of running) {
      try { task.controller.abort() } catch { /* ignore */ }
    }
  }

  function clear() {
    const pending = queue.splice(0, queue.length)
    for (const item of pending) {
      item.resolve(droppedResult('cleared', item.opts))
    }
    // Cancel in-flight retry sleeps (and prevent further retries on active tasks).
    abortRunning()
    return pending.length
  }

  function dispose() {
    disposed = true
    return clear()
  }

  function pendingCount() {
    return active + queue.length
  }

  return { send, clear, dispose, pendingCount }
}

const TELEMETRY_KINDS = Object.freeze([
  'sent', 'failed', 'timeout', 'dropped', 'skippedDisabled', 'skippedNoUrl', 'skippedTrigger', 'skippedNotAway',
])
const TELEMETRY_KIND_LOOKUP = new Map(
  TELEMETRY_KINDS.map((kind) => [kind.toLowerCase().replace(/[^a-z0-9]/g, ''), kind]),
)
const TELEMETRY_REASON_RE = /^[a-z0-9_-]*$/i

export function createWebhookTelemetry() {
  const counters = {}
  for (const kind of TELEMETRY_KINDS) counters[kind] = 0
  let lastDecision = null

  function normalizeKind(kind) {
    if (typeof kind !== 'string') return null
    const trimmed = kind.trim()
    if (TELEMETRY_KINDS.includes(trimmed)) return trimmed
    const key = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '')
    return TELEMETRY_KIND_LOOKUP.get(key) || null
  }

  function sanitizeReason(reason) {
    if (typeof reason !== 'string') return ''
    const cutoff = reason.trim().slice(0, 48)
    if (!cutoff || !TELEMETRY_REASON_RE.test(cutoff)) return ''
    return cutoff
  }

  function recordDecision(kind, reason = '', at = Date.now()) {
    const normalized = normalizeKind(kind)
    if (!normalized) return null
    counters[normalized] += 1
    const numericAt = Number(at)
    const safeAt = Number.isFinite(numericAt) ? Math.floor(numericAt) : Date.now()
    lastDecision = { kind: normalized, at: safeAt, reason: sanitizeReason(reason) }
    return { ...lastDecision }
  }

  function snapshot() {
    const copyCounters = {}
    for (const kind of TELEMETRY_KINDS) copyCounters[kind] = counters[kind]
    return {
      counters: copyCounters,
      lastDecision: lastDecision ? { ...lastDecision } : null,
    }
  }

  function reset() {
    for (const kind of TELEMETRY_KINDS) counters[kind] = 0
    lastDecision = null
    return snapshot()
  }

  return { recordDecision, snapshot, reset }
}
