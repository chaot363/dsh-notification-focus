// origin: deepseek-v4.1-flash/w071p-webhook-mod | 2026-12-26T00:00:00+08:00 | Away-from-desk metadata-only Webhook notification module (zero deps, SSRF-hardened, never throws); v2: shared webhook-contract, retries/dropped observability, custom headers/templates, telemetry

import { createHmac } from 'node:crypto'
import { promises as dnsPromises } from 'node:dns'
import { isIP } from 'node:net'
import { redactSecrets } from './toast-text.js'
import {
  WEBHOOK_TEMPLATES,
  WEBHOOK_TRIGGERS,
  WEBHOOK_SIGNING_TEMPLATES,
  WEBHOOK_TOKEN_SECRET_TEMPLATES,
  MAX_WEBHOOK_URL_LEN,
  MAX_WEBHOOK_SECRET_LEN,
  MAX_WEBHOOK_CUSTOM_HEADERS,
  MAX_WEBHOOK_HEADER_NAME_LEN,
  MAX_WEBHOOK_HEADER_VALUE_LEN,
  MAX_WEBHOOK_CUSTOM_TEMPLATE_LEN,
  MAX_WEBHOOK_TARGETS,
  WEBHOOK_TARGET_ID_RE,
  RESERVED_WEBHOOK_TARGET_IDS,
  MAX_WEBHOOK_TARGET_NAME_LEN,
  MAX_WEBHOOK_TARGET_WORKSPACES,
  FORBIDDEN_WEBHOOK_HEADERS,
  WEBHOOK_TEMPLATE_PLACEHOLDERS,
  classifyHost,
  isPublicIpAddress,
  validateWebhookUrl,
  validateWebhookSecret,
  redactWebhookUrl,
  validateWebhookCustomHeaders,
  validateWebhookCustomTemplate,
  renderWebhookCustomTemplate,
  WEBHOOK_EVENT_KINDS,
  WEBHOOK_PAYLOAD_FORMATS,
  WEBHOOK_QUIET_POLICIES,
  validateWebhookKinds,
  normalizeWebhookWorkspacePath,
  validateWebhookWorkspaces,
  validateWebhookTarget,
  validateWebhookTargets,
  redactWebhookTargetForClient,
  migrateLegacyWebhookToTargets,
} from './webhook-contract.js'

export {
  WEBHOOK_TEMPLATES,
  WEBHOOK_TRIGGERS,
  WEBHOOK_SIGNING_TEMPLATES,
  WEBHOOK_TOKEN_SECRET_TEMPLATES,
  WEBHOOK_EVENT_KINDS,
  WEBHOOK_PAYLOAD_FORMATS,
  WEBHOOK_QUIET_POLICIES,
  validateWebhookKinds,
  MAX_WEBHOOK_URL_LEN,
  MAX_WEBHOOK_SECRET_LEN,
  MAX_WEBHOOK_CUSTOM_HEADERS,
  MAX_WEBHOOK_HEADER_NAME_LEN,
  MAX_WEBHOOK_HEADER_VALUE_LEN,
  MAX_WEBHOOK_CUSTOM_TEMPLATE_LEN,
  MAX_WEBHOOK_TARGETS,
  WEBHOOK_TARGET_ID_RE,
  RESERVED_WEBHOOK_TARGET_IDS,
  MAX_WEBHOOK_TARGET_NAME_LEN,
  MAX_WEBHOOK_TARGET_WORKSPACES,
  FORBIDDEN_WEBHOOK_HEADERS,
  WEBHOOK_TEMPLATE_PLACEHOLDERS,
  classifyHost,
  isPublicIpAddress,
  validateWebhookUrl,
  validateWebhookSecret,
  redactWebhookUrl,
  validateWebhookCustomHeaders,
  validateWebhookCustomTemplate,
  renderWebhookCustomTemplate,
  normalizeWebhookWorkspacePath,
  validateWebhookWorkspaces,
  validateWebhookTarget,
  validateWebhookTargets,
  redactWebhookTargetForClient,
  migrateLegacyWebhookToTargets,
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
const RESERVED_TARGET_IDS_SET = new Set(RESERVED_WEBHOOK_TARGET_IDS)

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

function workspaceMatchKey(normPath) {
  return /^[A-Za-z]:(?:\/|$)/.test(normPath) ? normPath.toLowerCase() : normPath
}

export function evalWebhookDecision(options = {}) {
  const {
    enabled, url, trigger = 'away', kind = 'success', isAway = false,
    kinds = [], quietActive = false, quietPolicy = 'follow-local',
    workspaces = [], workspacePath = '',
  } = options && typeof options === 'object' ? options : {}

  if (!enabled) return { send: false, reason: 'disabled' }
  if (typeof url !== 'string' || url.trim() === '') return { send: false, reason: 'no-url' }

  // Quiet-hours gate (0.7.4): local quiet hours always win unless the policy explicitly opts out.
  if (quietActive === true) {
    const policy = WEBHOOK_QUIET_POLICIES.includes(quietPolicy) ? quietPolicy : 'follow-local'
    if (policy === 'follow-local' || policy === 'block-all') return { send: false, reason: 'quiet' }
    if (policy === 'allow-urgent' && !(kind === 'approval' || kind === 'error' || kind === 'needs-input')) {
      return { send: false, reason: 'quiet' }
    }
    // 'allow-all' continues.
  }

  // Event-kind filter (0.7.4): empty/absent list means all kinds.
  if (Array.isArray(kinds) && kinds.length > 0) {
    if (!kinds.includes(kind)) return { send: false, reason: 'kind' }
  }

  // Local-only workspace filter (0.8.0): empty/absent list means all workspaces.
  if (Array.isArray(workspaces) && workspaces.length > 0) {
    const normWs = normalizeWebhookWorkspacePath(workspacePath)
    if (!normWs) return { send: false, reason: 'workspace' }
    const wsKey = workspaceMatchKey(normWs)
    let matched = false
    for (const entry of workspaces) {
      const normEntry = normalizeWebhookWorkspacePath(entry)
      if (!normEntry) continue
      if (wsKey === workspaceMatchKey(normEntry)) {
        matched = true
        break
      }
    }
    if (!matched) return { send: false, reason: 'workspace' }
  }

  const normalizedTrigger = WEBHOOK_TRIGGERS.includes(trigger) ? trigger : 'away'
  if (normalizedTrigger === 'always') return { send: true, reason: 'ok' }
  if (normalizedTrigger === 'urgent') {
    return (kind === 'approval' || kind === 'error' || kind === 'needs-input')
      ? { send: true, reason: 'ok' }
      : { send: false, reason: 'trigger' }
  }
  // 'away'
  return (isAway === true || kind === 'idle')
    ? { send: true, reason: 'ok' }
    : { send: false, reason: 'trigger' }
}

export function shouldSendWebhook(options = {}) {
  return evalWebhookDecision(options).send
}

function sanitizeField(value, maxLen) {
  if (value === null || value === undefined) return ''
  let text = typeof value === 'string' ? value : String(value)
  text = text.replace(CONTROL_CHARS_RE, '').trim()
  // 0.7.4：先脱敏再截断——密钥恰好跨过 maxLen 边界时也不能留下可识别前缀。
  text = redactSecrets(text)
  if (text.length > maxLen) {
    text = Array.from(text).slice(0, maxLen).join('').trimEnd()
  }
  return text
}

function escapeSlackMrkdwn(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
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
    payloadFormat = 'text',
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
  const format = WEBHOOK_PAYLOAD_FORMATS.includes(payloadFormat) ? payloadFormat : 'text'
  const cardDescription = [safeSubtitle, safeBody].filter(Boolean).join('\n')
  const cardDisplayTitle = safeTitle || 'DSH Notification'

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
    const tags = eventKind === 'error'
      ? 'warning'
      : (eventKind === 'approval' ? 'bell' : (eventKind === 'digest' ? 'inbox_tray' : 'white_check_mark'))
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
    if (format === 'card') {
      const feishuColor = eventKind === 'error'
        ? 'red'
        : (eventKind === 'approval' || eventKind === 'needs-input')
          ? 'orange'
          : eventKind === 'idle'
            ? 'grey'
            : eventKind === 'digest'
              ? 'blue'
              : 'green'
      const elements = [
        {
          tag: 'div',
          text: { tag: 'lark_md', content: cardDescription },
        },
        {
          tag: 'note',
          elements: [{ tag: 'plain_text', content: `DSH Notification · ${eventKind} · ${safeTimestamp}` }],
        },
      ]
      return {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          msg_type: 'interactive',
          card: {
            config: { wide_screen_mode: true },
            header: {
              template: feishuColor,
              title: { tag: 'plain_text', content: cardDisplayTitle },
            },
            elements,
          },
          ...(signFields || {}),
        }),
      }
    }
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ msg_type: 'text', content: { text: summaryText }, ...(signFields || {}) }),
    }
  }

  if (tpl === 'dingtalk') {
    if (format === 'card') {
      const lines = [`### ${cardDisplayTitle}`, `**${eventKind}**`]
      if (safeSubtitle) lines.push(safeSubtitle)
      if (safeBody) lines.push(safeBody)
      lines.push(`DSH Notification · ${eventKind} · ${safeTimestamp}`)
      return {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          msgtype: 'markdown',
          markdown: { title: cardDisplayTitle, text: lines.join('\n\n') },
        }),
      }
    }
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ msgtype: 'text', text: { content: summaryText } }),
    }
  }

  if (tpl === 'wecom') {
    if (format === 'card') {
      const wecomColor = eventKind === 'error' || eventKind === 'approval' || eventKind === 'needs-input'
        ? 'warning'
        : eventKind === 'idle'
          ? 'comment'
          : 'info'
      const lines = [`<font color="${wecomColor}">${eventKind}</font> **${cardDisplayTitle}**`]
      if (safeSubtitle) lines.push(safeSubtitle)
      if (safeBody) lines.push(safeBody)
      lines.push(`DSH Notification · ${eventKind} · ${safeTimestamp}`)
      return {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          msgtype: 'markdown',
          markdown: { content: lines.join('\n') },
        }),
      }
    }
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ msgtype: 'text', text: { content: summaryText } }),
    }
  }

  if (tpl === 'discord') {
    if (format === 'card') {
      const discordColor = eventKind === 'error'
        ? 0xef4444
        : (eventKind === 'approval' || eventKind === 'needs-input')
          ? 0xf59e0b
          : eventKind === 'idle'
            ? 0x64748b
            : eventKind === 'digest'
              ? 0x3b82f6
              : 0x22c55e
      return {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          embeds: [{
            title: cardDisplayTitle,
            description: cardDescription || safeTitle,
            color: discordColor,
            footer: { text: 'DSH Notification · ' + eventKind },
            timestamp: safeTimestamp,
          }],
        }),
      }
    }
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: summaryText }),
    }
  }

  if (tpl === 'slack') {
    if (format === 'card') {
      const blocks = [{
        type: 'header',
        text: { type: 'plain_text', text: cardDisplayTitle.slice(0, 150) },
      }]
      const sectionText = cardDescription || safeTitle
      if (sectionText) {
        blocks.push({
          type: 'section',
          text: { type: 'mrkdwn', text: escapeSlackMrkdwn(sectionText) },
        })
      }
      blocks.push({
        type: 'context',
        elements: [{ type: 'mrkdwn', text: 'DSH Notification · `' + eventKind + '` · ' + safeTimestamp }],
      })
      return {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: summaryText, blocks }),
      }
    }
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: summaryText }),
    }
  }

  if (tpl === 'telegram') {
    if (format === 'card') {
      const badge = eventKind === 'error'
        ? '❌'
        : eventKind === 'approval'
          ? '🔔'
          : eventKind === 'needs-input'
            ? '❓'
            : eventKind === 'idle'
              ? '💤'
              : eventKind === 'digest'
                ? '📥'
                : '✅'
      const cardText = [`${badge} ${cardDisplayTitle}`, cardDescription, `[${eventKind}]`]
        .filter(Boolean)
        .join('\n')
      return {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text: cardText,
          disable_web_page_preview: true,
        }),
      }
    }
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: summaryText || cardDisplayTitle,
        disable_web_page_preview: true,
      }),
    }
  }

  if (tpl === 'serverchan') {
    const desp = format === 'card'
      ? [`**${cardDisplayTitle}**`, cardDescription, `\`${eventKind}\` · ${safeTimestamp}`]
        .filter(Boolean)
        .join('\n\n')
      : (cardDescription || summaryText || safeTitle || 'DSH')
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: safeTitle || 'DSH Notification',
        desp,
      }),
    }
  }

  if (tpl === 'pushplus') {
    const secretCheck = typeof secret === 'string' && secret.length > 0
      ? validateWebhookSecret(secret)
      : null
    const pushplusPayload = {
      title: safeTitle || 'DSH Notification',
      content: format === 'card'
        ? [`### ${cardDisplayTitle}`, cardDescription, `> ${eventKind} · ${safeTimestamp}`]
          .filter(Boolean)
          .join('\n\n')
        : (cardDescription || summaryText || safeTitle || 'DSH'),
      template: format === 'card' ? 'markdown' : 'txt',
    }
    if (secretCheck && secretCheck.ok && secretCheck.secret.length > 0) {
      pushplusPayload.token = secretCheck.secret
    }
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(pushplusPayload),
    }
  }

  if (tpl === 'gotify') {
    const secretCheck = typeof secret === 'string' && secret.length > 0
      ? validateWebhookSecret(secret)
      : null
    const validSecret = (secretCheck && secretCheck.ok && secretCheck.secret.length > 0)
      ? secretCheck.secret
      : ''
    const priority = (eventKind === 'approval' || eventKind === 'error')
      ? 8
      : eventKind === 'needs-input'
        ? 6
        : 4
    const gotifyPayload = format === 'card'
      ? {
        title: safeTitle || 'DSH Notification',
        message: [`**${cardDisplayTitle}**`, cardDescription, `\`${eventKind}\` · ${safeTimestamp}`]
          .filter(Boolean)
          .join('\n\n'),
        priority,
        extras: { 'client::display': { contentType: 'text/markdown' } },
      }
      : {
        title: safeTitle || 'DSH Notification',
        message: cardDescription || summaryText || safeTitle || 'DSH',
        priority,
      }
    return {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(validSecret ? { 'X-Gotify-Key': validSecret } : {}),
      },
      body: JSON.stringify(gotifyPayload),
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
  fetchImpl, fetchUrl, payload, timeoutMs, host, isDingTalkOrWeCom, isFeishu, signal,
}) {
  let timer = null
  let timedOut = false
  let externallyAborted = false
  let removeExternalAbort = null
  try {
    const controller = new AbortController()
    const TIMEOUT = Symbol('webhook-timeout')
    const ABORTED = Symbol('webhook-aborted')
    let fireTimeout = null
    const timeoutPromise = new Promise((resolve) => { fireTimeout = resolve })
    // Link the caller/sender signal into this attempt's controller AND race promise so
    // clear()/dispose() never deadlocks maxConcurrent even if fetchImpl ignores AbortSignal.
    if (signal && typeof signal === 'object') {
      if (signal.aborted) {
        externallyAborted = true
        try { controller.abort() } catch { /* ignore abort errors */ }
        if (typeof fireTimeout === 'function') fireTimeout(ABORTED)
      } else if (typeof signal.addEventListener === 'function') {
        const onExternalAbort = () => {
          externallyAborted = true
          try { controller.abort() } catch { /* ignore abort errors */ }
          if (typeof fireTimeout === 'function') fireTimeout(ABORTED)
        }
        signal.addEventListener('abort', onExternalAbort, { once: true })
        removeExternalAbort = () => {
          try { signal.removeEventListener('abort', onExternalAbort) } catch { /* ignore */ }
        }
        // Guard against an abort racing between the check above and listener registration.
        if (signal.aborted) onExternalAbort()
      }
    }
    if (externallyAborted) {
      return {
        result: { ok: false, status: 0, host, error: 'aborted', timeout: false, aborted: true },
        retryAfterRaw: null,
      }
    }
    timer = setTimeout(() => {
      if (externallyAborted) return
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
      if (externallyAborted) {
        return {
          result: { ok: false, status: 0, host, error: 'aborted', timeout: false, aborted: true },
          retryAfterRaw: null,
        }
      }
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

    if (externallyAborted || resp === ABORTED) {
      return {
        result: { ok: false, status: 0, host, error: 'aborted', timeout: false, aborted: true },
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
      if (externallyAborted || rawText === ABORTED) {
        return {
          result: { ok: false, status: 0, host, error: 'aborted', timeout: false, aborted: true },
          retryAfterRaw: null,
        }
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
    if (externallyAborted) {
      return {
        result: { ok: false, status: 0, host, error: 'aborted', timeout: false, aborted: true },
        retryAfterRaw: null,
      }
    }
    return {
      result: { ok: false, status: 0, host, error: 'network-error', timeout: false },
      retryAfterRaw: null,
    }
  } finally {
    if (removeExternalAbort) {
      try { removeExternalAbort() } catch { /* ignore */ }
      removeExternalAbort = null
    }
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
    dnsLookupFn,
    allowLoopbackHttp = false,
    secret = '',
    nowMs,
    timestamp,
    session = '',
    customHeaders,
    customTemplate = '',
    signal,
    sleepFn,
    jitterFn,
    nowFn,
    payloadFormat = 'text',
  } = opts

  const clock = typeof nowFn === 'function' ? nowFn : Date.now
  const hasExplicitNowMs = nowMs !== undefined && Number.isFinite(Number(nowMs))
  const resolveSignNowMs = () => (hasExplicitNowMs ? Number(nowMs) : clock())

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
      : sanitizeField(new Date(resolveSignNowMs()).toISOString(), MAX_TIMESTAMP_LEN)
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

  // Signing templates (DingTalk / Feishu) and token-secret templates (PushPlus / Gotify)
  // validate and use the optional secret. A stale/invalid secret passed with any other
  // template is ignored (never fails delivery).
  let safeSecret = ''
  if (WEBHOOK_SIGNING_TEMPLATES.includes(tpl) || WEBHOOK_TOKEN_SECRET_TEMPLATES.includes(tpl)) {
    const secretCheck = validateWebhookSecret(secret)
    if (!secretCheck.ok) {
      return { ok: false, status: 0, host: check.host, error: 'invalid-secret', timeout: false }
    }
    safeSecret = secretCheck.secret
  }

  try {
    const buildAttemptPayload = (signNowMs) => {
      const payloadBase = buildWebhookPayload({
        template: tpl,
        kind,
        title,
        subtitle,
        body,
        timestamp,
        secret: (tpl === 'feishu' || WEBHOOK_TOKEN_SECRET_TEMPLATES.includes(tpl)) ? safeSecret : '',
        nowMs: signNowMs,
        payloadFormat,
      })
      let built = payloadBase
      if (customTemplateBody !== null) {
        built = { ...payloadBase, method: 'POST', headers: { ...payloadBase.headers, 'content-type': 'application/json' }, body: customTemplateBody }
      }

      // Merge validated custom headers without overwriting content-type or any existing
      // payload header (case-insensitive check is defense in depth on top of the validator).
      const existingLower = new Set(Object.keys(built.headers || {}).map((k) => k.toLowerCase()))
      if (headersCheck.headers && Object.keys(headersCheck.headers).length > 0) {
        const merged = { ...built.headers }
        for (const [name, value] of Object.entries(headersCheck.headers)) {
          const lower = name.toLowerCase()
          if (lower === 'content-type' || lower === 'host' || existingLower.has(lower)) continue
          merged[name] = value
          existingLower.add(lower)
        }
        built = { ...built, headers: merged }
      }
      return built
    }

    const staticPayload = (tpl === 'feishu' && safeSecret.length > 0 && !hasExplicitNowMs)
      ? null
      : buildAttemptPayload(resolveSignNowMs())

    const fetchImpl = typeof fetchFn === 'function' ? fetchFn : globalThis.fetch
    if (typeof fetchImpl !== 'function') {
      return { ok: false, status: 0, host: check.host, error: 'network-error', timeout: false }
    }

    // DNS resolution SSRF check: verify every resolved IP for DNS hostnames before calling fetchImpl.
    // Skip real OS DNS only when a custom fetchFn mock is injected without an explicit dnsLookupFn.
    const parsedCheckUrl = new URL(check.url)
    let rawHostname = String(parsedCheckUrl.hostname || '').trim().toLowerCase()
    if (rawHostname.startsWith('[') && rawHostname.endsWith(']')) rawHostname = rawHostname.slice(1, -1)
    rawHostname = rawHostname.replace(/\.+$/, '')
    const lookupImpl = typeof dnsLookupFn === 'function'
      ? dnsLookupFn
      : (typeof fetchFn === 'function' ? null : (h, o) => dnsPromises.lookup(h, o))
    if (lookupImpl && rawHostname && isIP(rawHostname) === 0) {
      let records
      try {
        records = await lookupImpl(rawHostname, { all: true, verbatim: true })
      } catch {
        return { ok: false, status: 0, host: check.host, error: 'network-error', timeout: false }
      }
      const list = Array.isArray(records) ? records : (records ? [records] : [])
      if (list.length === 0) {
        return { ok: false, status: 0, host: check.host, error: 'network-error', timeout: false }
      }
      for (const entry of list) {
        const addr = typeof entry === 'string'
          ? entry
          : (entry && typeof entry.address === 'string' ? entry.address : '')
        if (!addr) {
          return { ok: false, status: 0, host: check.host, error: 'private-host-blocked', timeout: false }
        }
        const cls = classifyHost(addr)
        if (cls === 'public') continue
        if (cls === 'loopback' && allowLoopbackHttp === true) continue
        return { ok: false, status: 0, host: check.host, error: 'private-host-blocked', timeout: false }
      }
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
      if (externalSignal && externalSignal.aborted) {
        return lastResult || {
          ok: false, status: 0, host: check.host, error: 'aborted', timeout: false, aborted: true,
        }
      }
      const remainingBeforeAttempt = deadline - clock()
      if (remainingBeforeAttempt <= 0) {
        return lastResult || { ok: false, status: 0, host: check.host, error: 'timeout', timeout: true }
      }
      const attemptTimeout = Math.min(effectiveTimeout, remainingBeforeAttempt)
      // Recompute DingTalk / Feishu HMAC signing timestamp & signature per attempt
      // using clock() unless caller explicitly pinned nowMs.
      const signNowMs = resolveSignNowMs()
      const attemptPayload = staticPayload !== null ? staticPayload : buildAttemptPayload(signNowMs)
      let attemptUrl = check.url
      if (tpl === 'dingtalk' && safeSecret.length > 0) {
        const u = new URL(check.url)
        const { timestamp: dingTs, sign } = computeDingtalkSign(safeSecret, signNowMs)
        u.searchParams.set('timestamp', dingTs)
        u.searchParams.set('sign', sign)
        attemptUrl = u.toString()
      }
      const attempt = await performWebhookAttempt({
        fetchImpl,
        fetchUrl: attemptUrl,
        payload: attemptPayload,
        timeoutMs: attemptTimeout,
        host: check.host,
        isDingTalkOrWeCom,
        isFeishu,
        signal: externalSignal,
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
  for (const key of ['maxRetries', 'retryBaseMs', 'totalTimeoutMs', 'timeoutMs', 'sleepFn', 'jitterFn', 'nowFn', 'dnsLookupFn']) {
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

  function enqueueMany(targets, event, callOpts = {}) {
    const mergedOpts = { ...senderDefaults, ...(callOpts && typeof callOpts === 'object' ? callOpts : {}), sender: { send } }
    return dispatchWebhookTargets(targets, event, mergedOpts)
  }

  return { send, enqueueMany, clear, dispose, pendingCount }
}

/**
 * Evaluate and dispatch an event across up to MAX_WEBHOOK_TARGETS (4) targets concurrently.
 * Each target is evaluated independently with shouldSendWebhook and sent via Promise.allSettled.
 * Returns sanitized per-target summaries { targetId, ok, status, host, error, skipped? } —
 * NEVER leaks URLs, secrets, or raw error strings.
 */
export async function dispatchWebhookTargets(targets, event, opts = {}) {
  if (!Array.isArray(targets) || targets.length === 0) return []
  const ev = event && typeof event === 'object' ? event : {}
  const options = opts && typeof opts === 'object' ? opts : {}
  const isAway = Boolean(options.isAway ?? options.away ?? false)
  const quietActive = Boolean(options.quietActive ?? options.quietNow ?? false)
  const allowLoopbackHttp = Boolean(options.allowLoopbackHttp)
  const workspacePath = typeof options.workspacePath === 'string'
    ? options.workspacePath
    : (typeof ev.workspacePath === 'string' ? ev.workspacePath : '')
  const sendFn = (options.sender && typeof options.sender.send === 'function')
    ? options.sender.send
    : sendWebhookNotification

  const bounded = targets.slice(0, MAX_WEBHOOK_TARGETS)
  const results = new Array(bounded.length)
  const dispatchJobs = []

  for (let i = 0; i < bounded.length; i++) {
    const target = bounded[i] && typeof bounded[i] === 'object' ? bounded[i] : {}
    const targetId = typeof target.id === 'string' ? target.id : ''
    const host = safeHostForOptions({ url: target.url, allowLoopbackHttp })

    const decision = evalWebhookDecision({
      enabled: target.enabled,
      url: target.url,
      trigger: target.trigger,
      kind: ev.kind,
      isAway,
      kinds: target.kinds,
      quietActive,
      quietPolicy: target.quietPolicy,
      workspaces: target.workspaces,
      workspacePath,
    })

    if (!decision.send) {
      results[i] = { targetId, ok: false, status: 0, host, error: '', skipped: true, skipReason: decision.reason }
      continue
    }

    const sendOpts = {
      url: target.url,
      secret: target.secret || '',
      template: target.template || 'generic',
      payloadFormat: target.payloadFormat || 'text',
      customHeaders: target.customHeaders,
      customTemplate: target.customTemplate || '',
      kind: ev.kind || 'success',
      title: ev.title || '',
      subtitle: ev.subtitle || '',
      body: ev.body || '',
      timestamp: ev.timestamp,
      session: ev.session || '',
      allowLoopbackHttp,
    }
    for (const key of ['timeoutMs', 'maxRetries', 'retryBaseMs', 'totalTimeoutMs', 'fetchFn', 'dnsLookupFn', 'nowMs', 'signal', 'sleepFn', 'jitterFn', 'nowFn']) {
      if (options[key] !== undefined) sendOpts[key] = options[key]
    }

    dispatchJobs.push({ index: i, targetId, host, promise: Promise.resolve().then(() => sendFn(sendOpts)) })
  }

  if (dispatchJobs.length > 0) {
    const settled = await Promise.allSettled(dispatchJobs.map((j) => j.promise))
    for (let k = 0; k < dispatchJobs.length; k++) {
      const job = dispatchJobs[k]
      const outcome = settled[k]
      if (outcome.status === 'fulfilled' && outcome.value && typeof outcome.value === 'object') {
        const res = outcome.value
        results[job.index] = {
          targetId: job.targetId,
          ok: Boolean(res.ok),
          status: Number(res.status || 0),
          host: typeof res.host === 'string' && res.host ? res.host : job.host,
          error: typeof res.error === 'string' ? res.error : '',
          ...(res.timeout ? { timeout: true } : {}),
          ...(res.dropped ? { dropped: true } : {}),
          ...(Number.isFinite(res.attempts) ? { attempts: res.attempts } : {}),
        }
      } else {
        results[job.index] = {
          targetId: job.targetId,
          ok: false,
          status: 0,
          host: job.host,
          error: 'network-error',
        }
      }
    }
  }

  return results
}

const TELEMETRY_KINDS = Object.freeze([
  'sent', 'failed', 'timeout', 'dropped', 'skippedDisabled', 'skippedNoUrl', 'skippedTrigger', 'skippedNotAway',
  'skippedKind', 'skippedQuiet',
])
const TELEMETRY_KIND_LOOKUP = new Map(
  TELEMETRY_KINDS.map((kind) => [kind.toLowerCase().replace(/[^a-z0-9]/g, ''), kind]),
)
const TELEMETRY_REASON_RE = /^[a-z0-9_-]*$/i
const TELEMETRY_STRICT_REASON_RE = /^[a-z0-9_-]{1,48}$/
const TELEMETRY_EVENT_KIND_RE = /^[a-z0-9_-]{1,24}$/
const MAX_TELEMETRY_TARGETS = 8
const MAX_TELEMETRY_RECENT_FAILURES = 10

function sanitizeTelemetryHost(rawHost) {
  if (typeof rawHost !== 'string') return ''
  const trimmed = rawHost.trim()
  if (!trimmed) return ''
  try {
    const u = trimmed.includes('://') ? new URL(trimmed) : new URL('https://' + trimmed)
    const host = String(u.hostname || '').toLowerCase()
    if (!host || host.length > 253) return ''
    if (!/^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/i.test(host)) return ''
    return host
  } catch {
    return ''
  }
}

export function createWebhookTelemetry() {
  const counters = {}
  for (const kind of TELEMETRY_KINDS) counters[kind] = 0
  let lastDecision = null
  const byTarget = new Map()
  const recentFailures = []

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

  function sanitizeFailureReason(reason) {
    if (typeof reason !== 'string') return 'unknown'
    const cutoff = reason.trim().toLowerCase().slice(0, 48)
    if (!cutoff || !TELEMETRY_STRICT_REASON_RE.test(cutoff)) return 'unknown'
    return cutoff
  }

  function sanitizeTargetId(rawId) {
    if (typeof rawId !== 'string') return ''
    const trimmed = rawId.trim()
    if (!WEBHOOK_TARGET_ID_RE.test(trimmed)) return ''
    if (RESERVED_TARGET_IDS_SET.has(trimmed.toLowerCase())) return ''
    return trimmed
  }

  function sanitizeEventKind(rawKind) {
    if (typeof rawKind !== 'string') return ''
    const trimmed = rawKind.trim().toLowerCase()
    return TELEMETRY_EVENT_KIND_RE.test(trimmed) ? trimmed : ''
  }

  function getOrCreateTargetBucket(targetId) {
    const safeId = sanitizeTargetId(targetId)
    if (!safeId) return null
    let bucket = byTarget.get(safeId)
    if (!bucket) {
      if (byTarget.size >= MAX_TELEMETRY_TARGETS) return null
      bucket = {
        sent: 0,
        failed: 0,
        timeout: 0,
        dropped: 0,
        retried: 0,
        skippedWorkspace: 0,
        lastStatus: null,
        lastOk: null,
        lastReason: '',
        lastAt: null,
      }
      byTarget.set(safeId, bucket)
    }
    return bucket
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

  function record(entry = {}) {
    const e = entry && typeof entry === 'object' ? entry : {}
    const ok = Boolean(e.ok)
    const timeout = Boolean(e.timeout)
    const dropped = Boolean(e.dropped)
    const outcome = ok ? 'sent' : (timeout ? 'timeout' : (dropped ? 'dropped' : 'failed'))
    const numericAt = Number(e.at)
    const safeAt = Number.isFinite(numericAt) ? Math.floor(numericAt) : Date.now()
    const safeReason = sanitizeReason(e.reason)
    const safeStatus = (typeof e.status === 'number' && Number.isFinite(e.status)) ? Math.floor(e.status) : null
    const safeTargetId = sanitizeTargetId(e.targetId)
    const safeHost = sanitizeTelemetryHost(e.host)
    const safeEventKind = sanitizeEventKind(e.kind)

    counters[outcome] += 1
    lastDecision = { kind: outcome, at: safeAt, reason: safeReason }

    if (safeTargetId) {
      const bucket = getOrCreateTargetBucket(safeTargetId)
      if (bucket) {
        bucket[outcome] += 1
        if (typeof e.retried === 'number' && Number.isFinite(e.retried) && e.retried > 0) {
          bucket.retried += Math.floor(e.retried)
        } else if (typeof e.attempts === 'number' && Number.isFinite(e.attempts) && e.attempts > 1) {
          bucket.retried += Math.floor(e.attempts - 1)
        }
        bucket.lastStatus = safeStatus
        bucket.lastOk = ok
        bucket.lastReason = safeReason
        bucket.lastAt = safeAt
      }
    }

    if (!ok) {
      recentFailures.unshift({
        at: safeAt,
        targetId: safeTargetId,
        host: safeHost,
        status: safeStatus,
        reason: sanitizeFailureReason(e.reason || outcome),
        kind: safeEventKind,
      })
      if (recentFailures.length > MAX_TELEMETRY_RECENT_FAILURES) {
        recentFailures.length = MAX_TELEMETRY_RECENT_FAILURES
      }
    }

    return { ...lastDecision }
  }

  function recordSkip(targetId, reason = '', at = Date.now()) {
    const safeId = sanitizeTargetId(targetId)
    if (!safeId) return null
    const bucket = getOrCreateTargetBucket(safeId)
    if (!bucket) return null
    const numericAt = Number(at)
    const safeAt = Number.isFinite(numericAt) ? Math.floor(numericAt) : Date.now()
    const safeReason = sanitizeReason(reason)
    if (safeReason.toLowerCase() === 'workspace') {
      bucket.skippedWorkspace += 1
    }
    bucket.lastReason = safeReason
    bucket.lastAt = safeAt
    return { targetId: safeId, reason: safeReason, at: safeAt }
  }

  function snapshot() {
    const copyCounters = {}
    for (const kind of TELEMETRY_KINDS) copyCounters[kind] = counters[kind]
    const out = {
      counters: copyCounters,
      lastDecision: lastDecision ? { ...lastDecision } : null,
    }
    const copyByTarget = byTarget.size > 0 ? Object.create(null) : {}
    for (const [id, bucket] of byTarget.entries()) {
      copyByTarget[id] = { ...bucket }
    }
    const copyFailures = recentFailures.map((f) => ({ ...f }))
    if (byTarget.size > 0) {
      out.byTarget = copyByTarget
    } else {
      Object.defineProperty(out, 'byTarget', { value: copyByTarget, enumerable: false, configurable: true, writable: true })
    }
    if (recentFailures.length > 0) {
      out.recentFailures = copyFailures
    } else {
      Object.defineProperty(out, 'recentFailures', { value: copyFailures, enumerable: false, configurable: true, writable: true })
    }
    return out
  }

  function reset() {
    for (const kind of TELEMETRY_KINDS) counters[kind] = 0
    lastDecision = null
    byTarget.clear()
    recentFailures.length = 0
    return snapshot()
  }

  return { recordDecision, record, recordSkip, snapshot, reset }
}
