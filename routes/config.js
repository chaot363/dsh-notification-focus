// origin: gemini/w080-w1b-routes | 2026-12-30 | Configuration & webhook test routes (config, config-export, config-import, webhook-test)
import { th, resolveLocale, SETTING_VALUES } from '../i18n.js'
import { setApprovalLocale } from '../approval-actions.js'
import { clampSoundVolume } from '../toast-text.js'
import { validateWebhookUrl, validateWebhookSecret, validateWebhookCustomHeaders, validateWebhookCustomTemplate, validateWebhookKinds, validateWebhookTargets, WEBHOOK_TEMPLATES, WEBHOOK_TRIGGERS, WEBHOOK_PAYLOAD_FORMATS, WEBHOOK_QUIET_POLICIES } from '../webhook-contract.js'
import { sendWebhookNotification } from '../webhook.js'
import { exportConfigSnapshot, parseImportedConfig, VOICE_RE, CUA_QUIET_WINDOW_MAX_MS, SCHEDULE_NOTIFY_MODES } from '../state-store.js'

const EXTRA_SETTING_FIELDS = ['cuaQuietWindowMs', 'scheduleNotifyMode', 'remoteWebMirror']

const LEGACY_WEBHOOK_BODY_KEYS = [
  'webhookEnabled', 'webhookUrl', 'webhookSecret', 'webhookTemplate', 'webhookTrigger',
  'webhookKinds', 'webhookPayloadFormat', 'webhookQuietPolicy',
  'webhookCustomHeaders', 'webhookCustomHeadersPatch', 'webhookCustomTemplate',
]

function mirrorPrimaryTargetToLegacy(h, targets) {
  const first = Array.isArray(targets) && targets.length > 0 ? targets[0] : null
  if (!first) { h.WEBHOOK_ENABLED = false; return }
  h.WEBHOOK_ENABLED = Boolean(first.enabled)
  h.WEBHOOK_URL = typeof first.url === 'string' ? first.url : ''
  h.WEBHOOK_SECRET = typeof first.secret === 'string' ? first.secret : ''
  h.WEBHOOK_TEMPLATE = WEBHOOK_TEMPLATES.includes(first.template) ? first.template : 'generic'
  h.WEBHOOK_TRIGGER = WEBHOOK_TRIGGERS.includes(first.trigger) ? first.trigger : 'away'
  h.WEBHOOK_KINDS = Array.isArray(first.kinds) ? [...first.kinds] : []
  h.WEBHOOK_PAYLOAD_FORMAT = WEBHOOK_PAYLOAD_FORMATS.includes(first.payloadFormat) ? first.payloadFormat : 'text'
  h.WEBHOOK_QUIET_POLICY = WEBHOOK_QUIET_POLICIES.includes(first.quietPolicy) ? first.quietPolicy : 'follow-local'
  h.WEBHOOK_CUSTOM_HEADERS = first.customHeaders && typeof first.customHeaders === 'object' ? { ...first.customHeaders } : {}
  h.WEBHOOK_CUSTOM_TEMPLATE = typeof first.customTemplate === 'string' ? first.customTemplate : ''
}

const RESERVED_OWN_KEYS = ['__proto__', 'constructor', 'prototype']
const isPlainObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
const hasReservedOwnKey = (obj) => RESERVED_OWN_KEYS.some((k) => Object.prototype.hasOwnProperty.call(obj, k))

function applyCustomHeadersPatch(existingHeaders, patch) {
  if (!isPlainObj(patch) || hasReservedOwnKey(patch) || !Array.isArray(patch.keep)
    || !patch.keep.every((k) => typeof k === 'string') || !isPlainObj(patch.set) || hasReservedOwnKey(patch.set)) {
    return { ok: false, headers: {}, error: 'invalid-custom-headers-patch' }
  }
  const setCheck = validateWebhookCustomHeaders(patch.set)
  if (!setCheck.ok) return { ok: false, headers: {}, error: setCheck.error }
  const existing = isPlainObj(existingHeaders) ? existingHeaders : {}
  const setLower = new Set(Object.keys(setCheck.headers).map((k) => k.toLowerCase()))
  const merged = {}
  for (const k of patch.keep) {
    if (!Object.prototype.hasOwnProperty.call(existing, k) || setLower.has(k.toLowerCase())) continue
    merged[k] = existing[k]
  }
  for (const [k, v] of Object.entries(setCheck.headers)) merged[k] = v
  return validateWebhookCustomHeaders(merged)
}

export function mergeWebhookTargetsPatch(h, patch) {
  if (!Array.isArray(patch)) return { ok: false, error: 'not-array' }
  const current = typeof h.effectiveWebhookTargets === 'function' ? h.effectiveWebhookTargets() : (Array.isArray(h.WEBHOOK_TARGETS) ? h.WEBHOOK_TARGETS : [])
  const byId = new Map(current.map((t) => [t.id, t]))
  const merged = []
  for (const item of patch) {
    if (!isPlainObj(item) || hasReservedOwnKey(item)) return { ok: false, error: 'invalid-item' }
    const existing = typeof item.id === 'string' ? byId.get(item.id) : undefined
    const next = { ...(existing || {}), ...item }
    if (item.clearUrl === true) next.url = ''
    else if (item.url === undefined && existing) next.url = existing.url
    if (item.clearSecret === true) next.secret = ''
    else if (item.secret === undefined && existing) next.secret = existing.secret
    if (item.clearCustomHeaders === true) next.customHeaders = {}
    else if (Object.prototype.hasOwnProperty.call(item, 'customHeadersPatch') && item.customHeadersPatch !== undefined) {
      const hp = applyCustomHeadersPatch(existing?.customHeaders, item.customHeadersPatch)
      if (!hp.ok) return { ok: false, error: hp.error }
      next.customHeaders = hp.headers
    } else if (item.customHeaders === undefined && existing) next.customHeaders = { ...(existing.customHeaders || {}) }
    if (item.clearCustomTemplate === true) next.customTemplate = ''
    else if (item.customTemplate === undefined && existing) next.customTemplate = existing.customTemplate
    if (item.clearWorkspaces === true) next.workspaces = []
    else if (item.workspaces === undefined && existing) next.workspaces = Array.isArray(existing.workspaces) ? [...existing.workspaces] : []
    delete next.clearUrl; delete next.clearSecret; delete next.clearCustomHeaders; delete next.customHeadersPatch; delete next.clearCustomTemplate; delete next.clearWorkspaces
    merged.push(next)
  }
  return validateWebhookTargets(merged, { allowLoopbackHttp: h.webhookAllowLoopbackOverride })
}

export function registerConfigRoutes(shared) {
  const {
    h, guarded, safeJsonParse, configPost, sendInternalError,
    checkRateLimit, sendRateLimited, snapshot, syncActionWatcher, applyImportedSettings,
  } = shared

  // 配置：设置页读写类型白名单 + 音效（内存态，重启失效）。带 gateRequest 围栏。
  guarded({
    kind: 'exact',
    path: h.CONFIG_PATH,
    handler: async (req, res) => {
      try {
        if (req.method === 'POST') h.actionDiag('config req method=POST rejection=none')
        if (req.method === 'GET') {
          // F4：等启动加载链读完设置再快照（旧同步 snapshot 在慢盘窗口会先回 env 默认值）。
          // settingsReady 链自带失败处理（load fail-open / load-chain 留痕）；这里再加一层兜底，异常也按当前内存态回 200。
          try { await h.settingsReady } catch { /* fail-open：仍按当前内存快照回 200 */ }
          try {
            const body = JSON.stringify(snapshot())
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(body)
          } catch {
            try { res.statusCode = 200; res.setHeader('content-type', 'application/json'); res.end('{}') } catch { /* ignore */ }
          }
          return
        }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        // 2026-11-30 用户模拟复核 P1-5：旧版先回 200 + 快照、再异步落盘，写盘失败只进日志，
        // 界面永远显示"已保存"，重启后设置悄悄回默认。现在等落盘结果再响应，并带上 persisted。
        // 请求体先按字节读完（超限 413），再排进串行队列：同一时刻只有一个 config 写请求在跑，
        // 它的 rev 预约 → 异步校验 → 落盘 → 响应 全程不被另一个请求插入，
        // 响应里的 rev/snapshot 永远对应本轮写入（不再因异步校验窗口错位）。
        // 🔔 免打扰列表最多 200 个 sessionId（单个最长 200 字符），上限放宽到 64KB 避免多会话保存被截断。
        void h.readJsonBody(req, 65536).then((payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          void configPost(async () => {
            let body
            try {
              body = safeJsonParse(payload.text)
            } catch {
              h.actionDiag('config POST parse FAILED rawLen=' + payload.text.length)
              res.statusCode = 400; res.end()
              return
            }
            try {
              if (body === null || typeof body !== 'object' || Array.isArray(body)) { res.statusCode = 400; res.end(); return }
              // F15 并发守卫：baseRev 字段存在但非 number → 400（旧客户端从不发送该键，兼容不受影响；
              // 绝不能把 "1" 这样的字符串当作「没带 baseRev」静默放行）。
              const hasBaseRev = Object.prototype.hasOwnProperty.call(body, 'baseRev')
              if (hasBaseRev && typeof body.baseRev !== 'number') {
                h.actionDiag('config POST rejected: non-number baseRev type=' + (typeof body.baseRev))
                res.statusCode = 400
                res.end()
                return
              }
              // F15 并发守卫：client 带 baseRev 时校验（不带则维持旧行为，如 languageEffective 上报）。
              // 旧视图（另一处挂载的设置页）拿着过期基线发 mutedRemove 等差量时，这里直接拒绝，
              // 由 client 重新拉取真值，避免两个视图互相覆盖（2026-12-16 实证的静音列表来回打）。
              if (hasBaseRev && body.baseRev !== h.settingsGeneration) {
                h.actionDiag('config POST conflict: baseRev=' + body.baseRev + ' rev=' + h.settingsGeneration)
                res.statusCode = 409
                res.setHeader('content-type', 'application/json')
                res.end(JSON.stringify({ ok: false, conflict: true, rev: h.settingsGeneration }))
                return
              }
              // F4：脏字段须在任何 await（自定义音校验）之前同步记录，
              // 否则加载回调可能在校验空隙整份覆盖本次改动；languageEffective 不记录。
              h.markDirtyFieldsFromConfigBody(body)
              // F15/P2-1：是否含会落盘的设置字段（report-only 的 languageEffective / 空体不算）。
              const hasSettingFields = h.SETTING_FIELDS.some((k) => Object.prototype.hasOwnProperty.call(body, k))
                || EXTRA_SETTING_FIELDS.some((k) => Object.prototype.hasOwnProperty.call(body, k))
              const VALID = ['success', 'approval', 'needs-input', 'error', 'idle']
              if (typeof body.enabled === 'boolean') h.enabled = body.enabled
              // 生效语言上报（i18n P1/P3-1）：统一走 resolveLocale(raw, null)，映射命中
              // LOCALES 才接受并同步审批按钮文案语言，null（空/非字符串/未映射）忽略不变；
              // 该字段绝不当普通设置落盘（persistSettings 不含此键）。
              {
                const hit = resolveLocale(body.languageEffective, null)
                if (hit) { h.effectiveLanguage = hit; setApprovalLocale(hit) }
              }
              if (Array.isArray(body.types)) h.ALLOWED_TYPES = body.types.length ? new Set(body.types.filter(t => VALID.includes(t))) : null
              // 2026-11-30 语义变更：typesMode 只接受 'all'|'custom'；非法值回退 'all'（fail-open，
              // 绝不因为一个坏值把用户的通知全关或全开）。注意它与 types 是**两个独立字段**：
              // 'custom'+[] = 四类都不提醒；'all'+[] = 四类全开；'all'+非空 = 旧版白名单兼容。
              if (body.typesMode !== undefined) h.TYPES_MODE = body.typesMode === 'custom' ? 'custom' : 'all'
              // 类型差量（死角审查 2026-12-11 P2）：客户端按种类发 {success:false,...}，
              // 只动这次点过的开关，另一实例刚关的种类不会被旧基线整组回滚。须排在整组字段之后。
              if (body.typesDelta && typeof body.typesDelta === 'object' && !Array.isArray(body.typesDelta)) {
                const FOUR_KINDS = ['success', 'approval', 'needs-input', 'error']
                const curSel = h.TYPES_MODE === 'custom'
                  ? new Set(h.ALLOWED_TYPES || [])
                  : (h.ALLOWED_TYPES && h.ALLOWED_TYPES.size > 0 ? new Set(h.ALLOWED_TYPES) : new Set(FOUR_KINDS))
                for (const kind of FOUR_KINDS) {
                  if (!Object.prototype.hasOwnProperty.call(body.typesDelta, kind)) continue
                  const on = body.typesDelta[kind]
                  if (typeof on !== 'boolean') continue
                  if (on) curSel.add(kind); else curSel.delete(kind)
                }
                if (FOUR_KINDS.every((k) => curSel.has(k))) { h.TYPES_MODE = 'all'; h.ALLOWED_TYPES = null }
                else { h.TYPES_MODE = 'custom'; h.ALLOWED_TYPES = curSel.size ? curSel : null }
              }
              if (body.sounds && typeof body.sounds === 'object') {
                for (const k of VALID) if (h.SOUND_CHOICES.includes(body.sounds[k])) h.AUDIO_MAP[k] = body.sounds[k]
              }
              // 空闲提醒：界面可开关 + 改阈值（默认仍由 env 决定初始状态）
              let idleChanged = false
              if (typeof body.idleEnabled === 'boolean' && body.idleEnabled !== h.idleEnabled) {
                h.idleEnabled = body.idleEnabled
                idleChanged = true
              }
              if (body.idleMs !== undefined) {
                const next = h.clampIdleMs(body.idleMs)
                if (next !== h.idleMs) { h.idleMs = next; idleChanged = true }
              }
              if (idleChanged) h.rebuildIdleTracker()
              // 静音时段 / 审批宽限 / 在场也提醒：界面可改，严格校验
              if (typeof body.quietStart === 'string') h.QUIET_START = /^([01]?\d|2[0-3]):[0-5]\d$/.test(body.quietStart) ? body.quietStart : ''
              if (typeof body.quietEnd === 'string') h.QUIET_END = /^([01]?\d|2[0-3]):[0-5]\d$/.test(body.quietEnd) ? body.quietEnd : ''
              if (body.approvalGraceMs !== undefined) {
                const g = Number(body.approvalGraceMs)
                if (Number.isFinite(g) && g >= 0 && g <= 60000) h.APPROVAL_GRACE_MS = g
              }
              if (typeof body.minDurationSec === 'number' && Number.isFinite(body.minDurationSec) && body.minDurationSec >= 0 && body.minDurationSec <= 3600) h.MIN_DURATION_SEC = Math.round(body.minDurationSec)
              if (typeof body.alwaysNotify === 'boolean') h.ALWAYS_NOTIFY = body.alwaysNotify
              if (typeof body.clickEnabled === 'boolean') h.CLICK_ENABLED = body.clickEnabled
              if (typeof body.approvalButtons === 'boolean') h.APPROVAL_BUTTONS = body.approvalButtons
              if (typeof body.approveEnabled === 'boolean') h.APPROVE_ENABLED = body.approveEnabled
              if (typeof body.ttsEnabled === 'boolean') h.TTS_ENABLED = body.ttsEnabled
              if (typeof body.ttsVoice === 'string' && VOICE_RE.test(body.ttsVoice)) h.TTS_VOICE = body.ttsVoice
              if (body.ttsRate !== undefined) {
                const rate = h.normalizeTtsRateInput(body.ttsRate)
                if (rate !== null) h.TTS_RATE = rate
              }
              // 界面语言设置（i18n P1）：只接受 auto|六语；非法值回退 auto（与 typesMode 同口径）。
              // 生效语言本身不由这里决定——client 解析后经 languageEffective 另行上报。
              if (body.language !== undefined) {
                h.LANGUAGE_SETTING = SETTING_VALUES.includes(body.language) ? body.language : 'auto'
              }
              if (body.customSounds && typeof body.customSounds === 'object') {
                // 合并语义（P1 双实例）：只动本次提交里出现的子键——有路径置值、空串删键、
                // 未出现的子键保留（另一个设置实例刚存的别误删）。
                const next = { ...h.CUSTOM_SOUNDS }
                for (const k of VALID) {
                  if (!Object.prototype.hasOwnProperty.call(body.customSounds, k)) continue
                  const p = body.customSounds[k]
                  if (typeof p !== 'string') continue
                  if (p.length === 0) { delete next[k]; continue }
                  // 允许中文路径；只挡控制字符、URL、通配符、UNC、引号，并要求绝对路径
                  if (h.isValidCustomAudioPath(p)) next[k] = p
                }
                h.CUSTOM_SOUNDS = next
              }
              if (typeof body.soundVolume === 'number' && Number.isFinite(body.soundVolume)) {
                h.SOUND_VOLUME = clampSoundVolume(body.soundVolume)
              }
              if (typeof body.historyEnabled === 'boolean') h.HISTORY_ENABLED = body.historyEnabled
              // B5 系统免打扰：默认关；只接受 boolean（坏值丢弃 = 保持当前值，绝不因坏值变成开）
              if (typeof body.respectSystemDnd === 'boolean') h.RESPECT_SYSTEM_DND = body.respectSystemDnd
              // 离席 Webhook（0.7.1）：布尔/枚举严格校验；URL 走公网 HTTPS 校验，非法值绝不覆盖
              // 已保存地址，只在 warnings 回报（绝不回显原始 URL，也不写任何日志）。
              let webhookUrlInvalid = false
              if (typeof body.webhookEnabled === 'boolean') h.WEBHOOK_ENABLED = body.webhookEnabled
              if (typeof body.webhookTemplate === 'string' && WEBHOOK_TEMPLATES.includes(body.webhookTemplate)) h.WEBHOOK_TEMPLATE = body.webhookTemplate
              if (typeof body.webhookTrigger === 'string' && WEBHOOK_TRIGGERS.includes(body.webhookTrigger)) h.WEBHOOK_TRIGGER = body.webhookTrigger
              // 0.7.4：事件类型过滤 / 富卡片格式 / 静音时段策略（非敏感偏好，非法值保持旧值并回报本地化 warning）。
              let webhookKindsInvalid = false
              let webhookPayloadFormatInvalid = false
              let webhookQuietPolicyInvalid = false
              if (Object.prototype.hasOwnProperty.call(body, 'webhookKinds')) {
                const kc = validateWebhookKinds(body.webhookKinds)
                if (kc.ok) h.WEBHOOK_KINDS = kc.kinds.slice()
                else webhookKindsInvalid = true
              }
              if (Object.prototype.hasOwnProperty.call(body, 'webhookPayloadFormat')) {
                if (typeof body.webhookPayloadFormat === 'string' && WEBHOOK_PAYLOAD_FORMATS.includes(body.webhookPayloadFormat)) h.WEBHOOK_PAYLOAD_FORMAT = body.webhookPayloadFormat
                else webhookPayloadFormatInvalid = true
              }
              if (Object.prototype.hasOwnProperty.call(body, 'webhookQuietPolicy')) {
                if (typeof body.webhookQuietPolicy === 'string' && WEBHOOK_QUIET_POLICIES.includes(body.webhookQuietPolicy)) h.WEBHOOK_QUIET_POLICY = body.webhookQuietPolicy
                else webhookQuietPolicyInvalid = true
              }
              if (typeof body.webhookUrl === 'string') {
                const trimmed = body.webhookUrl.trim()
                if (trimmed === '') h.WEBHOOK_URL = ''
                else {
                  const check = validateWebhookUrl(trimmed, { allowLoopbackHttp: h.webhookAllowLoopbackOverride })
                  if (check.ok) h.WEBHOOK_URL = check.url
                  else webhookUrlInvalid = true
                }
              }
              // 加签密钥（0.7.2）：空串=关闭签名；非法值绝不覆盖已保存密钥、绝不回显/落日志。
              let webhookSecretInvalid = false
              if (body.webhookSecretClear === true) {
                h.WEBHOOK_SECRET = ''
              } else if (Object.prototype.hasOwnProperty.call(body, 'webhookSecret')) {
                if (typeof body.webhookSecret === 'string') {
                  const secCheck = validateWebhookSecret(body.webhookSecret)
                  if (secCheck.ok) h.WEBHOOK_SECRET = secCheck.secret
                  else webhookSecretInvalid = true
                } else {
                  webhookSecretInvalid = true
                }
              }
              // 扩展 Webhook v2（0.7.3+）：仅当键显式出现时才更新，避免无关保存清空已存头/模板；
              // 非法输入绝不覆盖已保存值，也不回显/落日志。
              let webhookCustomHeadersInvalid = false
              let webhookCustomTemplateInvalid = false
              if (Object.prototype.hasOwnProperty.call(body, 'webhookCustomHeaders')) {
                const hc = validateWebhookCustomHeaders(body.webhookCustomHeaders)
                if (hc.ok) h.WEBHOOK_CUSTOM_HEADERS = { ...hc.headers }
                else webhookCustomHeadersInvalid = true
              } else if (Object.prototype.hasOwnProperty.call(body, 'webhookCustomHeadersPatch')) {
                const hp = applyCustomHeadersPatch(h.WEBHOOK_CUSTOM_HEADERS, body.webhookCustomHeadersPatch)
                if (hp.ok) h.WEBHOOK_CUSTOM_HEADERS = { ...hp.headers }
                else webhookCustomHeadersInvalid = true
              }
              if (Object.prototype.hasOwnProperty.call(body, 'webhookCustomTemplate')) {
                const tc = validateWebhookCustomTemplate(body.webhookCustomTemplate)
                if (tc.ok) h.WEBHOOK_CUSTOM_TEMPLATE = tc.template
                else webhookCustomTemplateInvalid = true
              }
              if (typeof body.notifySubagentErrors === 'boolean') h.NOTIFY_SUBAGENT_ERRORS = body.notifySubagentErrors
              if (Object.prototype.hasOwnProperty.call(body, 'repeatPendingSec') && typeof h.normalizeRepeatPendingSecValue === 'function') {
                const rp = h.normalizeRepeatPendingSecValue(body.repeatPendingSec)
                if (rp !== null) h.REPEAT_PENDING_SEC = rp
              }
              if (typeof body.escalatePendingToWebhook === 'boolean') h.ESCALATE_PENDING_TO_WEBHOOK = body.escalatePendingToWebhook
              if (Array.isArray(body.mutedWorkspaces) && typeof h.normalizeMutedWorkspacesList === 'function') h.MUTED_WORKSPACES = h.normalizeMutedWorkspacesList(body.mutedWorkspaces, h.runtimePlatform)
              if (Array.isArray(body.quietDays) && typeof h.normalizeQuietDaysList === 'function') h.QUIET_DAYS = h.normalizeQuietDaysList(body.quietDays)
              if (Object.prototype.hasOwnProperty.call(body, 'digestWindowSec') && typeof h.normalizeDigestWindowSec === 'function') {
                const dw = h.normalizeDigestWindowSec(body.digestWindowSec)
                if (dw !== null) h.DIGEST_WINDOW_SEC = dw
              }
              if (typeof body.autoDismissToasts === 'boolean') h.AUTO_DISMISS_TOASTS = body.autoDismissToasts
              if (typeof body.tabTitleBadge === 'boolean') h.TAB_TITLE_BADGE = body.tabTitleBadge
              if (typeof body.cuaQuietWindowMs === 'number' && Number.isFinite(body.cuaQuietWindowMs)) {
                const clamped = Math.max(0, Math.min(CUA_QUIET_WINDOW_MAX_MS, Math.round(body.cuaQuietWindowMs)))
                h.CUA_QUIET_WINDOW_MS = clamped === 0 ? 0 : clamped
              }
              if (typeof body.scheduleNotifyMode === 'string' && SCHEDULE_NOTIFY_MODES.includes(body.scheduleNotifyMode)) h.SCHEDULE_NOTIFY_MODE = body.scheduleNotifyMode
              if (typeof body.remoteWebMirror === 'boolean') h.REMOTE_WEB_MIRROR = body.remoteWebMirror
              if (Object.prototype.hasOwnProperty.call(body, 'workspaceRules') && typeof h.normalizeWorkspaceRulesMap === 'function') {
                const rules = h.normalizeWorkspaceRulesMap(body.workspaceRules, h.runtimePlatform)
                if (rules !== null) h.WORKSPACE_RULES = rules
              }
              if (Object.prototype.hasOwnProperty.call(body, 'webhookTargetsPatch')) {
                const patchCheck = mergeWebhookTargetsPatch(h, body.webhookTargetsPatch)
                if (!patchCheck.ok) {
                  res.statusCode = 400
                  res.setHeader('content-type', 'application/json')
                  res.end(JSON.stringify({ ok: false, error: 'invalid-webhook-targets', message: th(h.effectiveLanguage, 'host.webhook.invalidTargets') }))
                  return
                }
                h.WEBHOOK_TARGETS = patchCheck.targets
                mirrorPrimaryTargetToLegacy(h, patchCheck.targets)
              } else if (Array.isArray(h.WEBHOOK_TARGETS) && h.WEBHOOK_TARGETS.length > 0
                && LEGACY_WEBHOOK_BODY_KEYS.some((k) => Object.prototype.hasOwnProperty.call(body, k))) {
                const primary = h.WEBHOOK_TARGETS[0]
                h.WEBHOOK_TARGETS = [{
                  ...primary, enabled: h.WEBHOOK_ENABLED, url: h.WEBHOOK_URL, secret: h.WEBHOOK_SECRET,
                  template: h.WEBHOOK_TEMPLATE, trigger: h.WEBHOOK_TRIGGER, kinds: [...h.WEBHOOK_KINDS],
                  payloadFormat: h.WEBHOOK_PAYLOAD_FORMAT, quietPolicy: h.WEBHOOK_QUIET_POLICY,
                  customHeaders: { ...h.WEBHOOK_CUSTOM_HEADERS }, customTemplate: h.WEBHOOK_CUSTOM_TEMPLATE,
                }, ...h.WEBHOOK_TARGETS.slice(1)]
              }
              // 🔔 按会话免打扰：必须是数组；元素按 sessionId 形状严格过滤、去重、最多 200 个
              if (Array.isArray(body.mutedSessions)) h.MUTED_SESSIONS = h.normalizeMutedSessions(body.mutedSessions, false)
              // 免打扰差量（死角审查 P2）：只增删本次点过的会话，另一实例的免打扰名单不被整表冲掉
              if (Array.isArray(body.mutedAdd) || Array.isArray(body.mutedRemove)) {
                const curMuted = new Set(h.MUTED_SESSIONS)
                for (const id of h.normalizeMutedSessions(body.mutedRemove || [], false)) curMuted.delete(id)
                for (const id of h.normalizeMutedSessions(body.mutedAdd || [], false)) curMuted.add(id)
                h.MUTED_SESSIONS = [...curMuted].slice(0, 200)
              }
              syncActionWatcher() // 开关变化时立即注册/注销动作文件监听
              // B5：DND 开关变化时立即起/停常驻探针（其余字段的保存不产生额外进程）
              h.syncDndWatcher()
              // F15 TOCTOU：版本校验已在同步段完成；凡会落盘的 POST 必须在首个 await（下方自定义音
              // validatePlayableFileAsync I/O）之前同步占用版本号，同 baseRev 的并发请求之后到达只能 409。
              // report-only 不占号、不落盘、不 bump。
              if (hasSettingFields) h.settingsGeneration++
              // 自定义音路径保存时即校验（体验官 P3-7）：填错不再静默，响应带 warnings，
              // 界面在保存反馈里告诉用户「这条通知将改用默认声」。
              const KIND_KEY = { success: 'host.config.kindSuccess', approval: 'host.config.kindApproval', 'needs-input': 'host.config.kindNeedsInput', error: 'host.config.kindError' }
              const warnings = []
              if (webhookUrlInvalid) warnings.push(th(h.effectiveLanguage, 'host.webhook.invalidUrl'))
              if (webhookSecretInvalid) warnings.push(th(h.effectiveLanguage, 'host.webhook.invalidSecret'))
              if (webhookCustomHeadersInvalid) warnings.push(th(h.effectiveLanguage, 'host.webhook.invalidHeaders'))
              if (webhookCustomTemplateInvalid) warnings.push(th(h.effectiveLanguage, 'host.webhook.invalidCustomTemplate'))
              if (webhookKindsInvalid) warnings.push(th(h.effectiveLanguage, 'host.webhook.invalidKinds'))
              if (webhookPayloadFormatInvalid) warnings.push(th(h.effectiveLanguage, 'host.webhook.invalidPayloadFormat'))
              if (webhookQuietPolicyInvalid) warnings.push(th(h.effectiveLanguage, 'host.webhook.invalidQuietPolicy'))
              for (const k of Object.keys(h.CUSTOM_SOUNDS)) {
                if (!await h.validatePlayableFileAsync(h.CUSTOM_SOUNDS[k])) {
                  const kindLabel = KIND_KEY[k] ? th(h.effectiveLanguage, KIND_KEY[k]) : k
                  warnings.push(th(h.effectiveLanguage, 'host.config.warningInvalidAudio', { kind: kindLabel }))
                }
              }
              const keys = Object.keys(body).filter((k) => k !== 'baseRev').join(',')
              // P2-1：report-only POST（仅 languageEffective / 无任何设置字段）只改内存生效语言，
              // 跳过 persistSettings——不得 bump settingsGeneration 整份回写（消启动竞态覆盖）。
              // 含任一既有设置字段（含 language）才落盘；响应形状不变（report-only 时 persisted=true：
              // 无需落盘即视为已持久，client 以 persisted===false 判失败，口径一致）。
              // await：落盘结果必须随响应告诉界面（旧字段保持原样，只新增 persisted；
              // 写盘失败时 persisted=false，client 会提示"重启后可能丢失"）。版本号已在首个 await 前预约，不再二次 bump。
              const persisted = hasSettingFields ? await h.persistSettings({ reserved: hasSettingFields }) : true
              h.actionDiag('config persist ok=' + persisted + ' keys=' + keys)
              h.actionDiag('config POST keys: ' + keys + ' sounds=' + JSON.stringify(h.AUDIO_MAP))
              res.statusCode = 200
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify({ ...snapshot(), persisted, warnings }))
            } catch (e) {
              sendInternalError(res, 'config POST', e)
            }
          })
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: config route')

  // 可移植配置导出（0.7.1）：GET 返回当前设置快照（exportConfigSnapshot 剥掉 snoozeUntil/pauseButtons）。
  guarded({
    kind: 'exact',
    path: h.CONFIG_EXPORT_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        try { await h.settingsReady } catch { /* fail-open：仍按当前内存快照导出 */ }
        const currentState = {
          enabled: h.enabled,
          types: h.ALLOWED_TYPES ? [...h.ALLOWED_TYPES] : [],
          typesMode: h.TYPES_MODE,
          sounds: { ...h.AUDIO_MAP },
          quiet: { start: h.QUIET_START, end: h.QUIET_END },
          snoozeUntil: h.snoozeUntil,
          idleEnabled: h.idleEnabled,
          idleMs: h.idleMs,
          approvalGraceMs: h.APPROVAL_GRACE_MS,
          minDurationSec: h.MIN_DURATION_SEC,
          alwaysNotify: h.ALWAYS_NOTIFY,
          clickEnabled: h.CLICK_ENABLED,
          pauseButtons: h.PAUSE_BUTTONS,
          approvalButtons: h.APPROVAL_BUTTONS,
          approveEnabled: h.APPROVE_ENABLED,
          ttsEnabled: h.TTS_ENABLED,
          ttsVoice: h.TTS_VOICE,
          ttsRate: h.TTS_RATE,
          customSounds: { ...h.CUSTOM_SOUNDS },
          soundVolume: h.SOUND_VOLUME,
          historyEnabled: h.HISTORY_ENABLED,
          mutedSessions: [...h.MUTED_SESSIONS],
          respectSystemDnd: h.RESPECT_SYSTEM_DND,
          webhookEnabled: h.WEBHOOK_ENABLED,
          webhookUrl: h.WEBHOOK_URL,
          webhookSecret: h.WEBHOOK_SECRET,
          webhookTemplate: h.WEBHOOK_TEMPLATE,
          webhookTrigger: h.WEBHOOK_TRIGGER,
          webhookKinds: Array.isArray(h.WEBHOOK_KINDS) ? [...h.WEBHOOK_KINDS] : [],
          webhookPayloadFormat: h.WEBHOOK_PAYLOAD_FORMAT,
          webhookQuietPolicy: h.WEBHOOK_QUIET_POLICY,
          webhookCustomHeaders: { ...h.WEBHOOK_CUSTOM_HEADERS },
          webhookCustomTemplate: h.WEBHOOK_CUSTOM_TEMPLATE,
          repeatPendingSec: Number.isFinite(h.REPEAT_PENDING_SEC) ? h.REPEAT_PENDING_SEC : 0,
          escalatePendingToWebhook: Boolean(h.ESCALATE_PENDING_TO_WEBHOOK),
          mutedWorkspaces: Array.isArray(h.MUTED_WORKSPACES) ? [...h.MUTED_WORKSPACES] : [],
          quietDays: Array.isArray(h.QUIET_DAYS) ? [...h.QUIET_DAYS] : [],
          digestWindowSec: Number.isFinite(h.DIGEST_WINDOW_SEC) ? h.DIGEST_WINDOW_SEC : 0,
          autoDismissToasts: Boolean(h.AUTO_DISMISS_TOASTS),
          tabTitleBadge: Boolean(h.TAB_TITLE_BADGE),
          cuaQuietWindowMs: Number.isFinite(h.CUA_QUIET_WINDOW_MS) ? h.CUA_QUIET_WINDOW_MS : 0,
          scheduleNotifyMode: SCHEDULE_NOTIFY_MODES.includes(h.SCHEDULE_NOTIFY_MODE) ? h.SCHEDULE_NOTIFY_MODE : 'errors-only',
          remoteWebMirror: Boolean(h.REMOTE_WEB_MIRROR),
          webhookTargets: Array.isArray(h.WEBHOOK_TARGETS) ? h.WEBHOOK_TARGETS : [],
          workspaceRules: h.WORKSPACE_RULES && typeof h.WORKSPACE_RULES === 'object' ? { ...h.WORKSPACE_RULES } : {},
          notifySubagentErrors: h.NOTIFY_SUBAGENT_ERRORS,
          language: h.LANGUAGE_SETTING,
        }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(exportConfigSnapshot(currentState, { pluginVersion: h.PLUGIN_VERSION, platform: h.runtimePlatform })))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: config export route')

  // 可移植配置导入（0.7.1）：POST 接受导出快照/扁平设置，或 { json: '<字符串>' }。
  guarded({
    kind: 'exact',
    path: h.CONFIG_IMPORT_PATH,
    handler: (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        const sendJson = (status, obj) => {
          res.statusCode = status
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(obj))
        }
        void h.readJsonBody(req, 65536).then((payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          void configPost(async () => {
            try {
              let body
              try {
                body = safeJsonParse(payload.text)
              } catch {
                sendJson(400, { ok: false, error: 'invalid-json', message: th(h.effectiveLanguage, 'host.config.importInvalid') })
                return
              }
              const input = body && typeof body === 'object' && !Array.isArray(body) && typeof body.json === 'string'
                ? body.json
                : body
              const parsed = parseImportedConfig(input, { platform: h.runtimePlatform })
              if (!parsed.ok) {
                sendJson(400, { ok: false, error: parsed.error, message: th(h.effectiveLanguage, 'host.config.importInvalid') })
                return
              }
              applyImportedSettings(parsed.settings || {})
              for (const k of parsed.appliedKeys) h.dirtySettingFields.add(k)
              h.rebuildIdleTracker()
              syncActionWatcher()
              h.syncDndWatcher()
              h.syncLinuxActionMonitor()
              // 版本号在首个 await（persistSettings）之前同步预约，避免并发写交错；reserved:true 防止二次 bump。
              h.settingsGeneration++
              const persisted = await h.persistSettings({ reserved: true })
              sendJson(200, {
                ok: true,
                persisted,
                appliedKeys: parsed.appliedKeys,
                ignoredKeys: parsed.ignoredKeys,
                message: th(h.effectiveLanguage, 'host.config.importOk', { count: parsed.appliedKeys.length }),
                config: snapshot(),
              })
            } catch {
              try { res.statusCode = 400; res.end() } catch { /* ignore */ }
            }
          })
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: config import route')

  // 离席 Webhook 测试推送：显式 POST 才发，返回结构化结果；URL 永不回显/记录。
  guarded({
    kind: 'exact',
    path: h.WEBHOOK_TEST_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        if (!checkRateLimit(h.WEBHOOK_TEST_PATH)) { sendRateLimited(res); return }
        const sendJson = (status, obj) => {
          res.statusCode = status
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(obj))
        }
        const payload = await h.readJsonBody(req, 4096)
        if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
        let body
        try {
          body = safeJsonParse(payload.text)
        } catch {
          sendJson(400, { ok: false, error: 'invalid-json' })
          return
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          sendJson(400, { ok: false, error: 'invalid-body' })
          return
        }
        const targetId = typeof body.targetId === 'string' && body.targetId.trim() ? body.targetId.trim() : ''
        const storedList = typeof h.effectiveWebhookTargets === 'function' ? h.effectiveWebhookTargets() : (Array.isArray(h.WEBHOOK_TARGETS) ? h.WEBHOOK_TARGETS : [])
        const matchedTarget = targetId ? storedList.find((t) => t && t.id === targetId) : null
        const targetUrl = (typeof body.url === 'string' && body.url.trim()) ? body.url.trim() : (matchedTarget ? matchedTarget.url : h.WEBHOOK_URL)
        const template = (typeof body.template === 'string' && WEBHOOK_TEMPLATES.includes(body.template)) ? body.template : (matchedTarget && WEBHOOK_TEMPLATES.includes(matchedTarget.template) ? matchedTarget.template : h.WEBHOOK_TEMPLATE)
        const check = validateWebhookUrl(targetUrl, { allowLoopbackHttp: h.webhookAllowLoopbackOverride })
        if (!check.ok) {
          sendJson(200, { ok: false, status: 0, error: check.error, message: th(h.effectiveLanguage, 'host.webhook.invalidUrl'), ...(targetId ? { targetId } : {}) })
          return
        }
        const hasSecret = Object.prototype.hasOwnProperty.call(body, 'secret')
        const rawSecret = hasSecret ? body.secret : (matchedTarget ? matchedTarget.secret : h.WEBHOOK_SECRET)
        const secretCheck = validateWebhookSecret(rawSecret)
        if (!secretCheck.ok) {
          sendJson(200, { ok: false, status: 0, error: 'invalid-secret', message: th(h.effectiveLanguage, 'host.webhook.invalidSecret'), ...(targetId ? { targetId } : {}) })
          return
        }
        let testCustomHeaders = matchedTarget && matchedTarget.customHeaders ? { ...matchedTarget.customHeaders } : { ...h.WEBHOOK_CUSTOM_HEADERS }
        if (Object.prototype.hasOwnProperty.call(body, 'customHeaders')) {
          const hc = validateWebhookCustomHeaders(body.customHeaders)
          if (!hc.ok) {
            sendJson(200, { ok: false, status: 0, error: 'invalid-headers', message: th(h.effectiveLanguage, 'host.webhook.invalidHeaders'), ...(targetId ? { targetId } : {}) })
            return
          }
          testCustomHeaders = { ...hc.headers }
        }
        let testCustomTemplate = matchedTarget ? (matchedTarget.customTemplate || '') : h.WEBHOOK_CUSTOM_TEMPLATE
        if (Object.prototype.hasOwnProperty.call(body, 'customTemplate')) {
          const tc = validateWebhookCustomTemplate(body.customTemplate)
          if (!tc.ok) {
            sendJson(200, { ok: false, status: 0, error: 'invalid-custom-template', message: th(h.effectiveLanguage, 'host.webhook.invalidCustomTemplate'), ...(targetId ? { targetId } : {}) })
            return
          }
          testCustomTemplate = tc.template
        }
        if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && !h.webhookFetchOverride) {
          sendJson(200, { ok: true, skipped: true, status: 0, host: check.host, message: th(h.effectiveLanguage, 'host.test.noteNoToast'), ...(targetId ? { targetId } : {}) })
          return
        }
        // 0.7.4：测试推送可选 payloadFormat（即时验证富卡片），缺省/非法回退到已保存的 webhookPayloadFormat。
        const defaultFmt = matchedTarget && WEBHOOK_PAYLOAD_FORMATS.includes(matchedTarget.payloadFormat) ? matchedTarget.payloadFormat : h.WEBHOOK_PAYLOAD_FORMAT
        const payloadFormat = (typeof body.payloadFormat === 'string' && WEBHOOK_PAYLOAD_FORMATS.includes(body.payloadFormat))
          ? body.payloadFormat
          : (WEBHOOK_PAYLOAD_FORMATS.includes(defaultFmt) ? defaultFmt : 'text')
        const result = await sendWebhookNotification({
          url: check.url,
          template,
          secret: secretCheck.secret,
          customHeaders: testCustomHeaders,
          customTemplate: testCustomTemplate,
          payloadFormat,
          session: '',
          kind: 'success',
          title: th(h.effectiveLanguage, 'host.webhook.testTitle'),
          subtitle: '',
          body: th(h.effectiveLanguage, 'host.webhook.testBody'),
          fetchFn: h.webhookFetchOverride || undefined,
          allowLoopbackHttp: h.webhookAllowLoopbackOverride,
        })
        const ok = Boolean(result.ok)
        const status = Number(result.status || 0)
        sendJson(200, {
          ok,
          status,
          host: result.host || check.host,
          error: result.error || '',
          message: ok
            ? th(h.effectiveLanguage, 'host.webhook.testOk', { status: result.status || 200 })
            : th(h.effectiveLanguage, 'host.webhook.testFailed', { reason: result.error || ('HTTP ' + (result.status || 0)) }),
          ...(targetId ? { targetId } : {}),
        })
      } catch {
        try { res.statusCode = 500; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: false })) } catch { /* ignore */ }
      }
    },
  }, 'dsh-notification: webhook test route')
}
