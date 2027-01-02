// origin: gemini/w080-w1b-routes | 2026-12-30 | 0.8.0 W1-B thin route orchestrator: shared auth/rate-limit/snapshot helpers + 5 domain modules
import { SETTING_VALUES } from './i18n.js'
import { monotonicNow } from './gating-policy.js'
import { clampSoundVolume } from './toast-text.js'
import { scrubDiagnosticText } from './health.js'
import * as defaultLinuxNotify from './linux-notify.js'
import * as defaultMacosNotify from './macos-notify.js'
import { validateWebhookKinds, redactWebhookTargetForClient, WEBHOOK_TEMPLATES, WEBHOOK_TRIGGERS, WEBHOOK_PAYLOAD_FORMATS, WEBHOOK_QUIET_POLICIES } from './webhook-contract.js'
import { VOICE_RE, CUA_QUIET_WINDOW_MAX_MS, SCHEDULE_NOTIFY_MODES } from './state-store.js'
import { registerPresenceRoutes } from './routes/presence.js'
import { registerConfigRoutes } from './routes/config.js'
import { registerHealthRoutes } from './routes/health.js'
import { registerMediaRoutes } from './routes/media.js'
import { registerHistoryRoutes } from './routes/history.js'

function safeJsonParse(text) {
  return JSON.parse(text, (key, value) => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return undefined
    return value
  })
}

export function registerRoutes(deps) {
  const { host: h, ctx, routeRegister, gateRequest, configPost, hasLiveBackground, syncActionWatcher } = deps
  const sendInternalError = (res, routeTag, err) => {
    try {
      const raw = String(err?.message || err || 'unknown').slice(0, 300)
      const scrubbed = scrubDiagnosticText(raw).replace(/[\r\n]+/g, ' ').slice(0, 200)
      if (typeof h.actionDiag === 'function') h.actionDiag(routeTag + ' 500: ' + scrubbed)
    } catch { /* ignore */ }
    try {
      res.statusCode = 500
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: false, error: 'internal_error' }))
    } catch { /* ignore */ }
  }
  const rateLimitCfg = (deps.rateLimit && typeof deps.rateLimit === 'object')
    ? deps.rateLimit
    : (h.rateLimit && typeof h.rateLimit === 'object' ? h.rateLimit : null)
  const rlBurst = Number.isFinite(rateLimitCfg?.burst) && rateLimitCfg.burst > 0 ? Math.floor(rateLimitCfg.burst) : 3
  const rlRefillMs = Number.isFinite(rateLimitCfg?.refillMs) && rateLimitCfg.refillMs > 0 ? rateLimitCfg.refillMs : 500
  const rlNow = typeof rateLimitCfg?.now === 'function' ? rateLimitCfg.now : monotonicNow
  const rateBuckets = new Map()
  const checkRateLimit = (routeKey) => {
    const forceEnabled = rateLimitCfg?.enabled === true || process.env.DSH_NOTIFICATION_ENFORCE_RATE_LIMIT === '1'
    if (rateLimitCfg?.enabled === false) return true
    if (!forceEnabled && process.env.DSH_NOTIFICATION_NO_TOAST === '1') return true
    const now = rlNow()
    let b = rateBuckets.get(routeKey)
    if (!b) {
      b = { tokens: rlBurst, lastAt: now }
      rateBuckets.set(routeKey, b)
    } else {
      const elapsed = Math.max(0, now - b.lastAt)
      if (elapsed >= rlRefillMs) {
        const add = Math.floor(elapsed / rlRefillMs)
        b.tokens = Math.min(rlBurst, b.tokens + add)
        b.lastAt = b.tokens >= rlBurst ? now : b.lastAt + add * rlRefillMs
      }
    }
    if (b.tokens <= 0) return false
    b.tokens -= 1
    return true
  }
  const sendRateLimited = (res) => {
    try {
      res.statusCode = 429
      res.setHeader('content-type', 'application/json')
      res.setHeader('retry-after', String(Math.max(1, Math.ceil(rlRefillMs / 1000))))
      res.end(JSON.stringify({ ok: false, error: 'rate_limited' }))
    } catch { /* ignore */ }
  }
  const awaitSettingsReady = async () => {
    if (!h.settingsReady) return
    let timer = null
    try {
      await Promise.race([
        Promise.resolve(h.settingsReady),
        new Promise((resolve) => {
          timer = setTimeout(resolve, 2000)
          if (timer && typeof timer.unref === 'function') timer.unref()
        }),
      ])
    } catch { /* fail-open */ } finally {
      if (timer) clearTimeout(timer)
    }
  }
  // Single uniform gateRequest + owner-only peer wrapper: every route is registered through here so no route can miss auth.
  const guarded = (spec, label) => ctx.effect(() => routeRegister({
    ...spec,
    handler: (req, res, peer) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (peer !== undefined && peer?.principal?.kind !== 'owner') { res.statusCode = 403; res.end(); return }
        return spec.handler(req, res, peer)
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), label)
  // 当前设置快照（config GET/POST 与 config import 响应共用）。
  // B10：只新增一个可选字段，仅在最近一次 load 失败时出现；既有字段名/语义一个不变。
  // client 读到后显示常驻提示（设置文件已按默认值加载，保存会重建文件）。
  const snapshot = () => {
    // 每次取快照时现读：POST 内部落盘成功后失败态已清除，响应里不能再带旧失败。
    const loadFailure = h.settingsStore.loadFailure
    return {
      enabled: h.enabled, types: h.ALLOWED_TYPES ? [...h.ALLOWED_TYPES] : [], typesMode: h.TYPES_MODE, sounds: { ...h.AUDIO_MAP },
      choices: h.SOUND_CHOICES, snoozeUntil: h.snoozeUntil, idleMs: h.idleMs, idleEnabled: h.idleEnabled,
      quietStart: h.QUIET_START, quietEnd: h.QUIET_END, quietDays: Array.isArray(h.QUIET_DAYS) ? [...h.QUIET_DAYS] : [],
      repeatPendingSec: Number.isFinite(h.REPEAT_PENDING_SEC) ? h.REPEAT_PENDING_SEC : 0,
      escalatePendingToWebhook: Boolean(h.ESCALATE_PENDING_TO_WEBHOOK),
      mutedWorkspaces: Array.isArray(h.MUTED_WORKSPACES) ? [...h.MUTED_WORKSPACES] : [],
      approvalGraceMs: h.APPROVAL_GRACE_MS, minDurationSec: h.MIN_DURATION_SEC, alwaysNotify: h.ALWAYS_NOTIFY,
      clickEnabled: h.CLICK_ENABLED, pauseButtons: h.PAUSE_BUTTONS, approvalButtons: h.APPROVAL_BUTTONS,
      approveEnabled: h.APPROVE_ENABLED,
      ttsEnabled: h.TTS_ENABLED, ttsVoice: h.TTS_VOICE, ttsRate: h.TTS_RATE, customSounds: { ...h.CUSTOM_SOUNDS },
      soundVolume: h.SOUND_VOLUME,
      historyEnabled: h.HISTORY_ENABLED, mutedSessions: [...h.MUTED_SESSIONS],
      respectSystemDnd: h.RESPECT_SYSTEM_DND, language: h.LANGUAGE_SETTING,
      webhookEnabled: h.WEBHOOK_ENABLED, webhookUrl: h.WEBHOOK_URL,
      hasWebhookSecret: Boolean(h.WEBHOOK_SECRET),
      webhookSecret: '',
      webhookTemplate: h.WEBHOOK_TEMPLATE, webhookTrigger: h.WEBHOOK_TRIGGER,
      webhookKinds: Array.isArray(h.WEBHOOK_KINDS) ? [...h.WEBHOOK_KINDS] : [],
      webhookPayloadFormat: h.WEBHOOK_PAYLOAD_FORMAT,
      webhookQuietPolicy: h.WEBHOOK_QUIET_POLICY,
      // 扩展 Webhook v2 仅暴露安全元数据：绝不回显自定义头值或自定义模板正文。
      webhookCustomHeadersCount: h.WEBHOOK_CUSTOM_HEADERS && typeof h.WEBHOOK_CUSTOM_HEADERS === 'object' ? Object.keys(h.WEBHOOK_CUSTOM_HEADERS).length : 0,
      webhookCustomHeaderNames: h.WEBHOOK_CUSTOM_HEADERS && typeof h.WEBHOOK_CUSTOM_HEADERS === 'object' ? Object.keys(h.WEBHOOK_CUSTOM_HEADERS).sort() : [],
      webhookCustomTemplateSet: typeof h.WEBHOOK_CUSTOM_TEMPLATE === 'string' && h.WEBHOOK_CUSTOM_TEMPLATE.length > 0,
      webhookCustomTemplateLength: typeof h.WEBHOOK_CUSTOM_TEMPLATE === 'string' ? h.WEBHOOK_CUSTOM_TEMPLATE.length : 0,
      webhookTargets: (typeof h.effectiveWebhookTargets === 'function' ? h.effectiveWebhookTargets() : (Array.isArray(h.WEBHOOK_TARGETS) ? h.WEBHOOK_TARGETS : [])).map(redactWebhookTargetForClient),
      digestWindowSec: Number.isFinite(h.DIGEST_WINDOW_SEC) ? h.DIGEST_WINDOW_SEC : 0,
      autoDismissToasts: Boolean(h.AUTO_DISMISS_TOASTS),
      tabTitleBadge: Boolean(h.TAB_TITLE_BADGE),
      cuaQuietWindowMs: Number.isFinite(h.CUA_QUIET_WINDOW_MS) ? h.CUA_QUIET_WINDOW_MS : 0,
      scheduleNotifyMode: SCHEDULE_NOTIFY_MODES.includes(h.SCHEDULE_NOTIFY_MODE) ? h.SCHEDULE_NOTIFY_MODE : 'errors-only',
      remoteWebMirror: Boolean(h.REMOTE_WEB_MIRROR),
      workspaceRules: h.WORKSPACE_RULES && typeof h.WORKSPACE_RULES === 'object' ? { ...h.WORKSPACE_RULES } : {},
      notifySubagentErrors: h.NOTIFY_SUBAGENT_ERRORS,
      // 并发版本号（F15）：client 每次 POST 带回它看到的 rev；不匹配即 409，不让旧视图的差量覆盖新值。
      rev: h.settingsGeneration,
      ...(loadFailure ? { settingsLoadFailure: { reason: loadFailure.reason, at: loadFailure.at } } : {}),
      // F12 合同字段（仅失败时出现）：设置应用失败 / first-run 写失败，客户端按名消费。
      ...(h.settingsApplyFailed ? { settingsApplyFailed: true } : {}),
      ...(h.firstRunWriteFailed ? { firstRunWriteFailed: true } : {}),
    }
  }

  // 应用导入的已验证设置（仅写入 parsed.settings 中实际出现的字段；绝不触碰 snoozeUntil）。
  const applyImportedSettings = (s) => {
    const has = (k) => Object.prototype.hasOwnProperty.call(s, k)
    if (has('enabled') && typeof s.enabled === 'boolean') h.enabled = s.enabled
    if (has('typesMode')) h.TYPES_MODE = s.typesMode === 'custom' ? 'custom' : 'all'
    if (has('types') && Array.isArray(s.types)) h.ALLOWED_TYPES = s.types.length ? new Set(s.types) : null
    if (has('sounds') && s.sounds && typeof s.sounds === 'object' && !Array.isArray(s.sounds)) {
      for (const k of ['success', 'approval', 'needs-input', 'error', 'idle']) {
        if (Object.prototype.hasOwnProperty.call(s.sounds, k) && h.SOUND_CHOICES.includes(s.sounds[k])) h.AUDIO_MAP[k] = s.sounds[k]
      }
    }
    if (has('quiet') && s.quiet && typeof s.quiet === 'object') {
      if (typeof s.quiet.start === 'string') h.QUIET_START = /^([01]?\d|2[0-3]):[0-5]\d$/.test(s.quiet.start) ? s.quiet.start : ''
      if (typeof s.quiet.end === 'string') h.QUIET_END = /^([01]?\d|2[0-3]):[0-5]\d$/.test(s.quiet.end) ? s.quiet.end : ''
    }
    if (has('idleEnabled') && typeof s.idleEnabled === 'boolean') h.idleEnabled = s.idleEnabled
    if (has('idleMs') && Number.isFinite(s.idleMs)) h.idleMs = h.clampIdleMs(s.idleMs)
    if (has('approvalGraceMs') && Number.isFinite(s.approvalGraceMs) && s.approvalGraceMs >= 0 && s.approvalGraceMs <= 60000) h.APPROVAL_GRACE_MS = s.approvalGraceMs
    if (has('minDurationSec') && typeof s.minDurationSec === 'number' && Number.isFinite(s.minDurationSec) && s.minDurationSec >= 0 && s.minDurationSec <= 3600) h.MIN_DURATION_SEC = Math.round(s.minDurationSec)
    if (has('alwaysNotify') && typeof s.alwaysNotify === 'boolean') h.ALWAYS_NOTIFY = s.alwaysNotify
    if (has('clickEnabled') && typeof s.clickEnabled === 'boolean') h.CLICK_ENABLED = s.clickEnabled
    if (has('approvalButtons') && typeof s.approvalButtons === 'boolean') h.APPROVAL_BUTTONS = s.approvalButtons
    if (has('approveEnabled') && typeof s.approveEnabled === 'boolean') h.APPROVE_ENABLED = s.approveEnabled
    if (has('ttsEnabled') && typeof s.ttsEnabled === 'boolean') h.TTS_ENABLED = s.ttsEnabled
    if (has('ttsVoice') && typeof s.ttsVoice === 'string' && VOICE_RE.test(s.ttsVoice)) h.TTS_VOICE = s.ttsVoice
    if (has('ttsRate')) {
      const rate = h.normalizeTtsRateInput(s.ttsRate)
      if (rate !== null) h.TTS_RATE = rate
    }
    if (has('customSounds') && s.customSounds && typeof s.customSounds === 'object' && !Array.isArray(s.customSounds)) {
      const next = {}
      for (const k of ['success', 'approval', 'needs-input', 'error', 'idle']) {
        if (Object.prototype.hasOwnProperty.call(s.customSounds, k)
          && typeof s.customSounds[k] === 'string' && h.isValidCustomAudioPath(s.customSounds[k])) next[k] = s.customSounds[k]
      }
      h.CUSTOM_SOUNDS = next
    }
    if (has('soundVolume') && typeof s.soundVolume === 'number' && Number.isFinite(s.soundVolume)) h.SOUND_VOLUME = clampSoundVolume(s.soundVolume)
    if (has('historyEnabled') && typeof s.historyEnabled === 'boolean') h.HISTORY_ENABLED = s.historyEnabled
    if (has('mutedSessions') && Array.isArray(s.mutedSessions)) h.MUTED_SESSIONS = h.normalizeMutedSessions(s.mutedSessions, false)
    if (has('respectSystemDnd') && typeof s.respectSystemDnd === 'boolean') h.RESPECT_SYSTEM_DND = s.respectSystemDnd
    if (has('webhookTemplate') && typeof s.webhookTemplate === 'string' && WEBHOOK_TEMPLATES.includes(s.webhookTemplate)) h.WEBHOOK_TEMPLATE = s.webhookTemplate
    if (has('webhookTrigger') && typeof s.webhookTrigger === 'string' && WEBHOOK_TRIGGERS.includes(s.webhookTrigger)) h.WEBHOOK_TRIGGER = s.webhookTrigger
    if (has('webhookKinds')) {
      const kc = validateWebhookKinds(s.webhookKinds)
      if (kc.ok) h.WEBHOOK_KINDS = kc.kinds.slice()
    }
    if (has('webhookPayloadFormat') && typeof s.webhookPayloadFormat === 'string' && WEBHOOK_PAYLOAD_FORMATS.includes(s.webhookPayloadFormat)) h.WEBHOOK_PAYLOAD_FORMAT = s.webhookPayloadFormat
    if (has('webhookQuietPolicy') && typeof s.webhookQuietPolicy === 'string' && WEBHOOK_QUIET_POLICIES.includes(s.webhookQuietPolicy)) h.WEBHOOK_QUIET_POLICY = s.webhookQuietPolicy
    if (has('notifySubagentErrors') && typeof s.notifySubagentErrors === 'boolean') h.NOTIFY_SUBAGENT_ERRORS = s.notifySubagentErrors
    if (has('repeatPendingSec') && typeof h.normalizeRepeatPendingSecValue === 'function') {
      const rp = h.normalizeRepeatPendingSecValue(s.repeatPendingSec)
      if (rp !== null) h.REPEAT_PENDING_SEC = rp
    }
    if (has('escalatePendingToWebhook') && typeof s.escalatePendingToWebhook === 'boolean') h.ESCALATE_PENDING_TO_WEBHOOK = s.escalatePendingToWebhook
    if (has('quietDays') && Array.isArray(s.quietDays) && typeof h.normalizeQuietDaysList === 'function') h.QUIET_DAYS = h.normalizeQuietDaysList(s.quietDays)
    if (has('digestWindowSec') && typeof h.normalizeDigestWindowSec === 'function') {
      const dw = h.normalizeDigestWindowSec(s.digestWindowSec)
      if (dw !== null) h.DIGEST_WINDOW_SEC = dw
    }
    if (has('autoDismissToasts') && typeof s.autoDismissToasts === 'boolean') h.AUTO_DISMISS_TOASTS = s.autoDismissToasts
    if (has('tabTitleBadge') && typeof s.tabTitleBadge === 'boolean') h.TAB_TITLE_BADGE = s.tabTitleBadge
    if (has('cuaQuietWindowMs') && typeof s.cuaQuietWindowMs === 'number' && Number.isFinite(s.cuaQuietWindowMs)) {
      const clamped = Math.max(0, Math.min(CUA_QUIET_WINDOW_MAX_MS, Math.round(s.cuaQuietWindowMs)))
      h.CUA_QUIET_WINDOW_MS = clamped === 0 ? 0 : clamped
    }
    if (has('scheduleNotifyMode') && typeof s.scheduleNotifyMode === 'string' && SCHEDULE_NOTIFY_MODES.includes(s.scheduleNotifyMode)) h.SCHEDULE_NOTIFY_MODE = s.scheduleNotifyMode
    if (has('remoteWebMirror') && typeof s.remoteWebMirror === 'boolean') h.REMOTE_WEB_MIRROR = s.remoteWebMirror
    // 🔒 安全红线：导入绝不应用 webhookUrl / webhookEnabled / webhookSecret /
    // webhookCustomHeaders / webhookCustomTemplate / webhookTargets / mutedWorkspaces / workspaceRules（parseImportedConfig 已剥离，这里纵深防御）。
    if (has('language') && typeof s.language === 'string' && SETTING_VALUES.includes(s.language)) h.LANGUAGE_SETTING = s.language
    // 暂停按钮已下线：导入绝不允许复活；snoozeUntil 永远不由导入写入。
    h.PAUSE_BUTTONS = false
  }

  const shared = {
    h, guarded, checkRateLimit, sendRateLimited, sendInternalError, safeJsonParse,
    awaitSettingsReady, configPost, hasLiveBackground, snapshot, syncActionWatcher,
    applyImportedSettings, defaultLinuxNotify, defaultMacosNotify,
  }

  registerPresenceRoutes(shared)
  registerConfigRoutes(shared)
  registerHealthRoutes(shared)
  registerMediaRoutes(shared)
  registerHistoryRoutes(shared)
}
