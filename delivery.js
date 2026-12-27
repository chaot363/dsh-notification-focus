// origin: deepseek-v4.1-flash/w073-w2b-host | 2026-12-27T00:00:00+08:00 | 0.7.3 Wave 2B Host delivery module: cross-platform delivery, audio/TTS dispatch, webhook orchestration
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { th, resolveLocale } from './i18n.js'
import { clampSoundVolume } from './toast-text.js'
import { isTypeAllowed, shouldSuppressRepeatedError, errorSignature, isFocusFresh, ERROR_COOLDOWN_MS } from './gating-policy.js'
import { isDndGated } from './system-dnd.js'
import { mapSoundToMacosName } from './macos-notify.js'
import { formatActionXml, buildToastActions } from './pause-actions.js'
import { WEBHOOK_TRIGGERS, redactWebhookUrl } from './webhook-contract.js'
import { shouldSendWebhook } from './webhook.js'

export function createDelivery(host) {
  const h = host
// ── WS-2 跨平台投递路由（web 队列 / linux-freedesktop 原生）───────────────────
function buildWebEventEntry(formatted, opts = {}) {
  const sid = opts.sessionId
  const { tag, group } = h.buildToastTagAndGroup(formatted.kind, sid, opts._approvalKey)
  return {
    kind: formatted.kind || 'success',
    title: String(formatted.title ?? ''),
    subtitle: String(formatted.subtitle ?? ''),
    body: String(formatted.body ?? ''),
    sessionId: typeof sid === 'string' ? sid : '',
    tag: opts.tag || tag,
    group: opts.group || group,
    sticky: opts.sticky === true,
    sound: h.audioFor(formatted.kind),
    soundVolume: clampSoundVolume(opts.soundVolume !== undefined ? opts.soundVolume : h.SOUND_VOLUME),
  }
}

function enqueueWebEvent(formatted, opts = {}) {
  const entry = h.webEventQueue.push(buildWebEventEntry(formatted, opts))
  h.lastDelivery = { at: Date.now(), kind: 'web', ok: true, code: 0, fallback: false, suppressed: false }
  return { ok: true, channel: 'web', seq: entry.seq, event: entry }
}

async function deliverLinuxFreedesktop(formatted, opts = {}) {
  const { tag, group } = h.buildToastTagAndGroup(formatted.kind, opts.sessionId, opts._approvalKey)
  const customPath = typeof h.CUSTOM_SOUNDS[formatted.kind] === 'string' ? h.CUSTOM_SOUNDS[formatted.kind] : ''
  const dndGated = isDndGated({ settingEnabled: h.RESPECT_SYSTEM_DND, dndState: h.dndState, kind: formatted.kind })
  const sound = h.audioFor(formatted.kind)
  const soundVolume = clampSoundVolume(opts.soundVolume !== undefined ? opts.soundVolume : h.SOUND_VOLUME)
  const sid = typeof opts.sessionId === 'string' && h.SESSION_ID_RE.test(opts.sessionId) ? opts.sessionId : ''
  const wantAction = Boolean(h.CLICK_ENABLED && sid)
  const clickUrl = wantAction ? ('dshnotify://act?op=open&k=' + encodeURIComponent(sid)) : ''
  let approvalActions = []
  if (h.APPROVAL_BUTTONS && formatted.kind === 'approval'
    && Array.isArray(opts.approvalActions) && opts.approvalActions.length > 0) {
    try {
      const caps = await h.ensureCapabilities()
      if (caps && caps.supportsActions === true) approvalActions = opts.approvalActions
    } catch { approvalActions = [] }
  }
  let res = null
  const mod = h.activeLinuxNotify() || await h.loadLinuxNotify()
  if (!mod || typeof mod.deliverLinuxNotification !== 'function') {
    res = { ok: false, unsupported: true, error: 'linux-backend-unavailable' }
  } else {
    try {
      res = await mod.deliverLinuxNotification({
        title: String(formatted.title ?? ''),
        subtitle: String(formatted.subtitle ?? ''),
        body: String(formatted.body ?? ''),
        kind: formatted.kind,
        sticky: opts.sticky === true,
        tag: opts.tag || tag,
        group: opts.group || group,
        sound,
        audioFile: customPath || undefined,
        soundVolume,
        includeDefaultAction: wantAction,
        clickUrl,
        openLabel: th(h.effectiveLanguage, 'host.linux.actionOpen'),
        approvalActions,
      })
    } catch (e) {
      res = { ok: false, error: String(e?.message || e).slice(0, 300), code: null }
    }
  }
  if (res && res.unsupported === true) {
    // Linux 后端不可用（unsupported）时无缝降级到 L1 Web 队列，并同步切换 activeChannel 供 /status 与 client 感知
    h.activeChannel = 'web'
    h.activeChannelInfo = { ...h.activeChannelInfo, channel: 'web', fallbackReason: res.error || 'linux-backend-unavailable' }
    h.stopLinuxDndWatcher()
    h.stopLinuxActionMonitor()
    h.setSyntheticNonWinrtState('degraded')
    const fallback = enqueueWebEvent(formatted, opts)
    return { ...fallback, channel: 'linux-freedesktop', degraded: true }
  }
  const ok = res?.ok === true
  const code = typeof res?.code === 'number' ? res.code : (ok ? 0 : null)
  h.lastDelivery = {
    at: Date.now(), kind: 'linux', ok, code,
    backend: res?.backend || '', id: res?.id || '',
    fallback: false, suppressed: false, timeout: Boolean(res?.timeout),
    stderr: String(res?.stderrTail || res?.error || '').slice(0, 800),
    error: String(res?.error || '').slice(0, 300),
  }
  const attachedApproval = res?.approvalActionsAttached === true
  if (res?.ok === true && Number.isSafeInteger(res.id) && res.id > 0 && (wantAction || attachedApproval)) {
    h.syncLinuxActionMonitor()
    try { h.linuxActionMonitor?.track(res.id, { sessionId: sid, kind: formatted.kind }) } catch { /* ignore */ }
  }
  const ttsWanted = h.TTS_ENABLED && !dndGated
  const ttsText = ttsWanted ? h.buildTtsText(formatted) : ''
  if (ok && ttsWanted && ttsText && typeof mod?.speakLinuxText === 'function') {
    try {
      const sp = mod.speakLinuxText({ text: ttsText, lang: h.effectiveLanguage, ttsRate: h.TTS_RATE, env: process.env })
      if (sp && typeof sp.catch === 'function') sp.catch(() => { /* fail-open */ })
    } catch { /* fail-open */ }
  }
  if (ok && customPath && !dndGated && !(ttsWanted && ttsText) && typeof mod?.playLinuxAudio === 'function') {
    try {
      const p = mod.playLinuxAudio({ audioFile: customPath, soundVolume })
      if (p && typeof p.catch === 'function') p.catch(() => { /* fail-open */ })
    } catch { /* fail-open */ }
  }
  return {
    ok, channel: 'linux-freedesktop', backend: h.lastDelivery.backend, code,
    ...(res?.timeout ? { timeout: true } : {}),
    ...(res?.error ? { error: h.lastDelivery.error } : {}),
  }
}

async function deliverMacosNative(formatted, opts = {}) {
  const sid = opts.sessionId
  const { tag, group } = h.buildToastTagAndGroup(formatted.kind, sid, opts._approvalKey)
  const customPath = typeof h.CUSTOM_SOUNDS[formatted.kind] === 'string' ? h.CUSTOM_SOUNDS[formatted.kind] : ''
  const dndGated = isDndGated({ settingEnabled: h.RESPECT_SYSTEM_DND, dndState: h.dndState, kind: formatted.kind })
  const sound = h.audioFor(formatted.kind)
  const soundVolume = clampSoundVolume(opts.soundVolume !== undefined ? opts.soundVolume : h.SOUND_VOLUME)
  const mod = h.activeMacosNotify()

  let clickUrl = ''
  if (h.CLICK_ENABLED && typeof sid === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(sid)) {
    try {
      const navToken = h.navVerifier.issue()
      if (navToken) {
        clickUrl = 'dshnotify://act?op=open&t=' + encodeURIComponent(navToken) + '&k=' + encodeURIComponent(sid)
        clickUrl = h.appendIidToActionUrl(clickUrl, h.currentActionInstanceId)
      }
    } catch { clickUrl = '' }
  }

  const ttsWanted = h.TTS_ENABLED && !dndGated
  const ttsText = ttsWanted ? h.buildTtsText(formatted) : ''
  const canSpeak = Boolean(ttsText && typeof mod?.speakMacosText === 'function')
  const canPlayCustom = Boolean(customPath && !dndGated && !canSpeak && typeof mod?.playMacosAudio === 'function')
  const soundName = (!canSpeak && !canPlayCustom)
    ? (typeof mod?.mapSoundToMacosName === 'function' ? mod.mapSoundToMacosName(sound) : mapSoundToMacosName(sound))
    : ''

  let res = null
  if (!mod || typeof mod.deliverMacosNotification !== 'function') {
    res = { ok: false, unsupported: true, error: 'macos-backend-unavailable' }
  } else {
    try {
      res = await mod.deliverMacosNotification({
        title: String(formatted.title ?? ''),
        subtitle: String(formatted.subtitle ?? ''),
        body: String(formatted.body ?? ''),
        kind: formatted.kind,
        soundName,
        tag: opts.tag || tag,
        group: opts.group || group,
        clickUrl,
        env: process.env,
      })
    } catch (e) {
      res = { ok: false, error: String(e?.message || e).slice(0, 300), code: null }
    }
  }
  if (res && res.unsupported === true) {
    // macOS 后端不可用（unsupported）时无缝降级到 L1 Web 队列，并同步切换 activeChannel 供 /status 与 client 感知
    h.activeChannel = 'web'
    h.activeChannelInfo = { ...h.activeChannelInfo, channel: 'web', fallbackReason: res.error || 'macos-backend-unavailable' }
    h.stopMacosDndWatcher()
    h.setSyntheticNonWinrtState('degraded')
    const fallback = enqueueWebEvent(formatted, opts)
    return { ...fallback, channel: 'macos-native', degraded: true }
  }
  const ok = res?.ok === true
  const code = typeof res?.code === 'number' ? res.code : (ok ? 0 : null)
  h.lastDelivery = {
    at: Date.now(), kind: 'macos', ok, code,
    backend: res?.backend || '', id: res?.id || '',
    fallback: false, suppressed: false, timeout: Boolean(res?.timeout),
    stderr: String(res?.stderrTail || res?.error || '').slice(0, 800),
    error: String(res?.error || '').slice(0, 300),
  }
  if (ok && canSpeak) {
    try {
      const sp = mod.speakMacosText({ text: ttsText, voice: h.TTS_VOICE || '', ttsRate: h.TTS_RATE, env: process.env })
      if (sp && typeof sp.catch === 'function') sp.catch(() => { /* fail-open */ })
    } catch { /* fail-open */ }
  } else if (ok && canPlayCustom) {
    try {
      const p = mod.playMacosAudio({ audioFile: customPath, soundVolume, env: process.env })
      if (p && typeof p.catch === 'function') p.catch(() => { /* fail-open */ })
    } catch { /* fail-open */ }
  }
  return {
    ok, channel: 'macos-native', backend: h.lastDelivery.backend, code,
    ...(res?.timeout ? { timeout: true } : {}),
    ...(res?.error ? { error: h.lastDelivery.error } : {}),
  }
}

async function deliverCrossPlatform(formatted, opts = {}) {
  if (h.activeChannel === 'web') return enqueueWebEvent(formatted, opts)
  if (h.activeChannel === 'linux-freedesktop') {
    // 测试可注入 hooks.linuxNotify（纯内存替身）时照常验证调用；真实后端在 NO_TOAST 下不触碰系统。
    if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && !h.linuxNotifyHook) {
      return { ok: false, skipped: true, channel: 'linux-freedesktop' }
    }
    return deliverLinuxFreedesktop(formatted, opts)
  }
  if (h.activeChannel === 'macos-native') {
    // 测试可注入 hooks.macosNotify（纯内存替身）时照常验证调用；真实后端在 NO_TOAST 下不触碰系统。
    if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && !h.macosNotifyHook) {
      return { ok: false, skipped: true, channel: 'macos-native' }
    }
    return deliverMacosNative(formatted, opts)
  }
  return null
}

// 统一投递入口：类型白名单过滤 + per-event 音效。三处通知共用。
// onDelivered 仅在类型通过白名单、真的要投递时调用——用于冷却窗标记（修审计 A：
// 被过滤掉的类型不能标记高优先级，否则会静默吞掉后续完成通知）。
async function deliverTyped(formatted, opts = {}) {
  if (!formatted) return
  // 🔔 按会话免打扰：命中会话的通知像全局静音一样直接丢弃——不弹 toast、不写历史、
  // 不播 TTS/自定义音，也不排队补发。只拦 OS toast；审批/提问的应用内卡片由 DSH 自己管，
  // waterfall 与裁决逻辑完全不动。
  const sid = opts.sessionId
  if (typeof sid === 'string' && h.MUTED_SESSIONS.includes(sid)) {
    h.diag('suppressed by muted session: ' + sid.slice(0, 40))
    h.auditSuppressed(formatted.kind, sid, 'muted-session')
    return
  }
  // 空闲提醒有自己的开关，不该被四类类型白名单误杀；其它类型照旧过滤。
  if (!opts.skipTypeFilter && !isTypeAllowed(formatted.kind, h.ALLOWED_TYPES, h.TYPES_MODE)) {
    h.auditSuppressed(formatted.kind, sid, 'type-filtered')
    return
  }
  // 🔴 同会话出错治理（只管 error 类）+ 重复出错冷却，顺序：记录尝试→风暴锁存→保险丝→签名→放行。
  // 风暴/保险丝与签名无关：正文带递增短数字（1~3 位尝试次数、裸时钟、短编号）时签名会变，
  // 纯签名冷却拦不住失败循环；按会话滑动窗口兜底。被任一关拦下的尝试仍留在 attempts 里
  // （持续风暴靠此维持），但不进 delivered。成功类不触碰 error 治理状态（attempts/delivered/风暴/签名）：
  // 「报错→正常→再报错」须累计，这是刻意语义，不要在此加成功清除。success 等非 error 类型不做限流（2026-12-16 用户拍板撤销 success 保险丝）。
  // 时间戳在投递前打（投递失败也算一次尝试，防重试风暴）。
  // 剪枝统一守卫：未来时间戳（时钟回拨）视为过期丢弃，避免负差恒满足窗条件导致治理层膨胀锁死。
  if (formatted.kind === 'error' && typeof sid === 'string' && sid) {
    const now = Date.now()
    let gov = h.errorGovernorBySid.get(sid)
    if (!gov) {
      gov = { attempts: [], delivered: [], stormUntil: 0 }
      h.errorGovernorBySid.set(sid, gov)
      h.capLedger(h.errorGovernorBySid)
    } else {
      // LRU 刷新：访问即移到末尾，capLedger 删最旧即删最久未访问的 sid。
      h.errorGovernorBySid.delete(sid)
      h.errorGovernorBySid.set(sid, gov)
    }
    gov.attempts.push(now)
    // 时钟回拨检测（红队 A1）：剪枝前若存在“未来”时间戳，说明时钟被回拨；stormUntil 是旧时间轴的
    // 绝对时间，若不清零会按回拨量 R 继续限流（可达数分钟）。清掉后最多按正常风暴节奏重新积累。
    const hadFutureTimestamps = gov.attempts.some((t) => t > now) || gov.delivered.some((t) => t > now)
    gov.attempts = gov.attempts.filter((t) => t <= now && now - t < h.ERROR_STORM_WINDOW_MS)
    gov.delivered = gov.delivered.filter((t) => t <= now && now - t < h.ERROR_STORM_WINDOW_MS)
    if (hadFutureTimestamps) gov.stormUntil = 0
    // 风暴锁存：尝试压入后满阈值即把 stormUntil 推到 now+60s。锁存期内若距最近放行不足 60s 整段压住；
    // 锁存过期（或距最近放行已满 60s）后本关放行，继续走保险丝/签名按各自时间戳自然判定。
    if (gov.attempts.length >= h.ERROR_STORM_ATTEMPTS) {
      gov.stormUntil = Math.max(gov.stormUntil || 0, now + h.ERROR_STORM_WINDOW_MS)
    }
    const lastDeliveredAt = gov.delivered.length ? gov.delivered[gov.delivered.length - 1] : undefined
    if (now < (gov.stormUntil || 0) && lastDeliveredAt !== undefined && lastDeliveredAt <= now && now - lastDeliveredAt < h.ERROR_STORM_WINDOW_MS) {
      h.auditSuppressed(formatted.kind, sid, 'storm-limited', 'too many errors within 60s')
      return
    }
    // 速率保险丝：滑动窗口内 5s 已放行满 2 条即拦，防签名变体在 5s 内连弹。
    // 锁存放行时不再跳过本关——delivered 时间戳已剪至 60s 窗外，本关自然放行。
    const recentDelivered = gov.delivered.filter((t) => t <= now && now - t < h.ERROR_RATE_WINDOW_MS).length
    if (recentDelivered >= h.ERROR_RATE_MAX) {
      h.auditSuppressed(formatted.kind, sid, 'rate-fused', 'too many errors within 5s')
      return
    }
    // 签名冷却（既有逻辑，只在前两关都放行后执行）：同签名 60s 内只放行第一条，不同报错照常弹。
    // 账本按 sid 嵌套隔离，dispose 只删本 sid 的内层，不会被含 '|' 的 sid 前缀误删。
    const sig = errorSignature(formatted)
    let sigMap = h.lastErrorBySig.get(sid)
    if (!sigMap) {
      sigMap = new Map()
      h.lastErrorBySig.set(sid, sigMap)
    } else {
      h.lastErrorBySig.delete(sid)
      h.lastErrorBySig.set(sid, sigMap)
    }
    const lastSigAt = sigMap.get(sig)
    if (shouldSuppressRepeatedError('error', lastSigAt, now)) {
      if (lastSigAt !== undefined) { sigMap.delete(sig); sigMap.set(sig, lastSigAt) }
      h.auditSuppressed(formatted.kind, sid, 'cooldown-suppressed', 'same error within 60s')
      return
    }
    for (const [k, v] of [...sigMap]) if (!(v <= now && now - v < ERROR_COOLDOWN_MS)) sigMap.delete(k)
    sigMap.delete(sig)
    sigMap.set(sig, now)
    h.capLedger(h.lastErrorBySig)
    gov.delivered.push(now)
  }
  if (typeof opts.onDelivered === 'function') {
    try { opts.onDelivered() } catch { /* fail-open */ }
  }
  const { onDelivered, actionsXml, skipTypeFilter, approvalActions: _approvalActions, ...rest } = opts
  // 🔴 跳具体会话：所有通知类型统一生成 launch（审批 builder 传入的显式值优先）。
  // 之前只有审批通知带 sessionId，完成/提问/出错/空闲都只聚焦窗口。
  if (h.CLICK_ENABLED && !rest.launch && typeof sid === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(sid)) {
    const navToken = h.navVerifier.issue()
    if (navToken) {
      rest.launch = 'dshnotify://act?op=open&t=' + encodeURIComponent(navToken) + '&k=' + encodeURIComponent(sid)
      rest.launch = h.appendIidToActionUrl(rest.launch, h.currentActionInstanceId)
    }
  } else if (rest.launch) {
    rest.launch = h.appendIidToActionUrl(rest.launch, h.currentActionInstanceId)
  }
  let resolvedActions = actionsXml || ''
  // 暂停按钮默认关；审批通知若显式传了"回到 DSH"按钮则以显式值为准（避免超过 5 个按钮）。
  if (!resolvedActions && h.PAUSE_BUTTONS) {
    try { resolvedActions = formatActionXml(buildToastActions({ token: h.actionVerifier.issue() })) } catch { /* fail-open */ }
  }
  if (resolvedActions && h.currentActionInstanceId) {
    resolvedActions = h.appendIidToActionsXml(resolvedActions, h.currentActionInstanceId)
  }
  // 历史：只记录固定人话模板的结果，禁止把模型/用户原文、token、凭据写进文件。
  const historyTs = Date.now()
  const historyId = 'h_' + historyTs.toString(36) + '_' + randomUUID().replace(/[^A-Za-z0-9]/g, '').slice(0, 16)
  if (h.HISTORY_ENABLED && process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
    try {
      // 写失败不再静默（死角审查 P3-5）：条目在内存基线里本就不存在，至少留一行诊断，
      // 下一次 add 会重试直读恢复；这里不重试以免放大故障。
      void h.historyStore.add({
        id: historyId,
        ts: historyTs,
        kind: formatted.kind,
        title: String(formatted.title || '').slice(0, 200),
        subtitle: String(formatted.subtitle || '').slice(0, 300),
        sessionId: opts.sessionId,
      }).then((ok) => {
        if (!ok) h.actionDiag('history add failed (dropped): kind=' + formatted.kind + ' readFailed=' + String(h.historyStore.readFailed))
      }).catch(() => { /* ignore */ })
    } catch { /* fail-open */ }
  }
  // 离席 Webhook（0.7.1）：通过免打扰、类型白名单与出错治理后的通知才外发（全平台通道共用）。
  // fire-and-forget：绝不 await，不阻塞桌面 toast；URL 绝不写日志，只用 redactWebhookUrl。
  {
    const freshFocus = isFocusFresh(Date.now(), h.focusState)
    const isAway = !freshFocus || h.focusState.away === true
    const triggerOk = shouldSendWebhook({ enabled: h.WEBHOOK_ENABLED, url: h.WEBHOOK_URL, trigger: h.WEBHOOK_TRIGGER, kind: formatted.kind, isAway })
    if (!h.WEBHOOK_ENABLED) {
      if (h.webhookTelemetry) h.webhookTelemetry.recordDecision('skippedDisabled', 'disabled')
    } else if (typeof h.WEBHOOK_URL !== 'string' || h.WEBHOOK_URL.trim() === '') {
      if (h.webhookTelemetry) h.webhookTelemetry.recordDecision('skippedNoUrl', 'no-url')
    } else if (!triggerOk) {
      const normalizedTrigger = WEBHOOK_TRIGGERS.includes(h.WEBHOOK_TRIGGER) ? h.WEBHOOK_TRIGGER : 'away'
      if (h.webhookTelemetry) {
        h.webhookTelemetry.recordDecision(normalizedTrigger === 'urgent' ? 'skippedTrigger' : 'skippedNotAway',
          normalizedTrigger === 'urgent' ? 'kind' : 'not-away')
      }
    } else if (process.env.DSH_NOTIFICATION_NO_TOAST !== '1' || Boolean(h.webhookFetchOverride)) {
      const targetUrl = h.WEBHOOK_URL
      const targetTemplate = h.WEBHOOK_TEMPLATE
      // 🔒 安全红线：签名密钥/自定义请求头/模板正文只作为本次外发的快照传入，绝不写日志/历史/诊断。
      const targetSecret = h.WEBHOOK_SECRET
      const targetHeaders = { ...h.WEBHOOK_CUSTOM_HEADERS }
      const targetCustomTemplate = h.WEBHOOK_CUSTOM_TEMPLATE
      void h.webhookSender.send({
        url: targetUrl,
        template: targetTemplate,
        secret: targetSecret,
        customHeaders: targetHeaders,
        customTemplate: targetCustomTemplate,
        session: typeof sid === 'string' ? sid : '',
        kind: formatted.kind,
        title: formatted.title,
        subtitle: formatted.subtitle,
        body: formatted.body,
        fetchFn: h.webhookFetchOverride || undefined,
        allowLoopbackHttp: h.webhookAllowLoopbackOverride,
      }).then((r) => {
        if (!r) return
        if (r.dropped) {
          h.actionDiag('webhook dropped: reason=' + String(r.dropReason || r.error || 'dropped').slice(0, 40))
          if (h.webhookTelemetry) h.webhookTelemetry.recordDecision('dropped', String(r.dropReason || r.error || 'dropped'))
          if (h.HISTORY_ENABLED && process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
            void h.historyStore.updateWebhookResult({ id: historyId }, 'dropped').catch(() => { /* fail-open */ })
          }
          return
        }
        if (!r.ok) {
          h.actionDiag('webhook failed: host=' + redactWebhookUrl(targetUrl) + ' err=' + String(r.error || r.status || 'unknown').slice(0, 60))
        }
        const whStatus = r.ok ? 'sent' : (r.timeout ? 'timeout' : 'failed')
        if (h.webhookTelemetry) {
          h.webhookTelemetry.recordDecision(whStatus, r.ok ? 'ok' : String(r.error || (r.status ? 'http-' + r.status : 'failed')))
        }
        if (h.HISTORY_ENABLED && process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
          void h.historyStore.updateWebhookResult({ id: historyId }, whStatus).catch(() => { /* fail-open */ })
        }
      }).catch(() => {
        if (h.webhookTelemetry) h.webhookTelemetry.recordDecision('failed', 'send-rejected')
      })
    }
  }
  // WS-2：非 winrt 通道走各自路由，绝不落入 Windows toast / PowerShell 音频分支。
  if (h.activeChannel !== 'winrt') {
    const crossResult = await deliverCrossPlatform(formatted, opts)
    if (crossResult && crossResult.aborted) return crossResult
    h.auditLine(formatted.kind, sid, crossResult?.ok ? 'delivered' : crossResult?.timeout ? 'timeout' : crossResult?.skipped ? 'skipped' : 'failed',
      crossResult && crossResult.code != null ? 'code=' + crossResult.code : undefined)
    if (h.HISTORY_ENABLED && process.env.DSH_NOTIFICATION_NO_TOAST !== '1' && crossResult) {
      const historyResult = crossResult.ok ? 'delivered' : crossResult.timeout ? 'timeout' : 'failed'
      void h.historyStore.updateResult({ id: historyId }, historyResult).catch(() => { /* fail-open */ })
    }
    return crossResult
  }
  // 外部音/TTS 与 toast 同源会双响：启用任一就把 toast 音设为静音，由旁路脚本发声。
  // 🔴 复查 P2：脚本文件缺失时不能把 toast 也静音（否则通知完全无声）。
  const customPath = typeof h.CUSTOM_SOUNDS[formatted.kind] === 'string' ? h.CUSTOM_SOUNDS[formatted.kind] : ''
  const selectedSound = h.audioFor(formatted.kind)
  const loopWav = h.LOOP_SOUND_FALLBACK[selectedSound]
  const loopPath = loopWav ? join(process.env.WINDIR || 'C:\\Windows', 'Media', loopWav) : ''
  // 用户选了自定义文件优先；否则 Looping* 走系统 wav 近似（和试听一致），保证真有声音
  const effectivePath = customPath || loopPath
  // 异步校验（死角审查 P3-6）：自定义音在死网盘上时同步 stat 会冻住事件循环；
  // 系统 wav（Looping 近似）也在本地盘，统一走异步+超时，失败回退默认音。
  // B5 系统免打扰门控：只跳过插件自播的旁路音频（TTS / 自定义音 / Looping 音近似），
  // toast 本身的提示音照常（audio 回落到 selectedSound）；审批通知不过门控、永远发声；
  // 状态未知（读不到 DND）时 isDndGated 返回 false = fail-open，照常发声。
  const dndGated = isDndGated({ settingEnabled: h.RESPECT_SYSTEM_DND, dndState: h.dndState, kind: formatted.kind })
  const canPlayFile = !dndGated && !!effectivePath && existsSync(h.PLAY_FILE_SCRIPT) && await h.validatePlayableFileAsync(effectivePath)
  const ttsWanted = h.TTS_ENABLED && !dndGated
  const canSpeak = ttsWanted && existsSync(h.SPEAK_SCRIPT)
  // P2-7：语音文本由纯函数生成（审批不念命令预览）。
  let ttsText = canSpeak ? h.buildTtsText(formatted) : ''
  let ttsVoiceToUse = h.TTS_VOICE
  let ttsGatedOut = false
  if (ttsText && !h.TTS_VOICE) {
    // TTS voice gate (P2 i18n): no explicit voice -> pick a culture-matching installed
    // voice for the effective locale; no match -> skip this TTS (toast/history unaffected).
    const installedVoices = await h.listInstalledVoicesWithCulture()
    const gate = h.resolveTtsVoice({ voices: installedVoices, locale: h.effectiveLanguage })
    if (!gate.speak) {
      ttsGatedOut = true
      ttsText = ''
      h.actionDiag('tts gate: skip kind=' + formatted.kind + ' locale=' + h.effectiveLanguage + ' no matching installed voice')
    } else if (gate.voice) {
      ttsVoiceToUse = gate.voice
    }
  }
  const speakReady = canSpeak && !ttsGatedOut
  const tts = ttsText ? { text: ttsText, voice: ttsVoiceToUse } : null
  if (dndGated) {
    const skipped = []
    if (h.TTS_ENABLED) skipped.push('tts')
    if (effectivePath) skipped.push('audio')
    if (skipped.length) h.actionDiag('dnd gate: skip ' + skipped.join('|') + ' kind=' + formatted.kind)
  }
  if (ttsWanted && !canSpeak) h.actionDiag('TTS skipped: speak.ps1 missing, keeping toast sound')
  if (!dndGated && customPath && !canPlayFile) h.actionDiag('custom audio skipped: script or audio file missing/invalid, keeping toast sound')
  // NO_TOAST=1 是测试模式，不能把假日志写进生产诊断文件
  if (loopPath && canPlayFile && !customPath && process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
    h.actionDiag('loop sound fallback: ' + selectedSound + ' -> ' + loopPath)
  }
  const { tag: toastTag, group: toastGroup } = h.buildToastTagAndGroup(formatted.kind, sid, opts._approvalKey)
  const deliverResult = await h.deliver(formatted.title, formatted.subtitle, formatted.body, {
    audio: (canPlayFile || speakReady) ? 'None' : selectedSound,
    ...rest,
    tag: rest.tag || toastTag,
    group: rest.group || toastGroup,
    volume: rest.volume !== undefined ? rest.volume : h.SOUND_VOLUME,
    actionsXml: resolvedActions,
    // 只有校验通过才把旁路交给播放脚本（旧接法校验不过也 spawn 一次注定失败的播放）；
    // toast 被静音时带上 fallbackAudio，旁路真的播失败就用默认音效重投一条（见 deliver）。
    ...(canPlayFile ? { audioFile: effectivePath } : {}),
    ...((canPlayFile || speakReady) ? { fallbackAudio: selectedSound } : {}),
    ...(tts ? { tts } : {}),
  })
  // 卸载/热重载时被 clear() 结算的排队投递不是失败：不写审计、不补录历史。
  if (deliverResult && deliverResult.aborted) return deliverResult
  h.auditLine(formatted.kind, sid, deliverResult?.ok ? 'delivered' : deliverResult?.timeout ? 'timeout' : deliverResult?.suppressed ? 'suppressed' : 'failed', deliverResult && deliverResult.code != null ? 'code=' + deliverResult.code : undefined)
  // 补录真实投递结果到历史条目（可选字段 result，旧文件/旧条目没有它，向后兼容）：
  // add 发生在投递前、还不知道成败；这里在 deliver 返回后按 ts+kind(+sessionId) 回填。
  if (h.HISTORY_ENABLED && process.env.DSH_NOTIFICATION_NO_TOAST !== '1' && deliverResult) {
    const historyResult = deliverResult.ok ? 'delivered'
      : deliverResult.timeout ? 'timeout'
        : deliverResult.suppressed ? 'suppressed' : 'failed'
    void h.historyStore.updateResult({ id: historyId }, historyResult).catch(() => { /* fail-open：历史补录失败不影响通知 */ })
  }
  return deliverResult
}



const audioJobQueue = []
let audioJobRunning = false
function pumpAudioQueue() {
  if (audioJobRunning) return
  const job = audioJobQueue.shift()
  if (!job) return
  audioJobRunning = true
  let settled = false
  let timer = null
  const done = () => {
    if (settled) return
    settled = true
    if (timer) clearTimeout(timer)
    audioJobRunning = false
    pumpAudioQueue()
  }
  let child
  try {
    const scriptArgs = Array.isArray(job.args) ? job.args : []
    child = h.spawn(h.POWERSHELL_EXE, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', job.script, ...scriptArgs,
    ], { stdio: 'ignore', windowsHide: true, env: h.psEnv(job.extra) })
  } catch (e) {
    h.diag('external audio FAILED: ' + (e?.message || String(e)))
    job.notifyFail('spawn throw')
    done()
    return
  }
  timer = setTimeout(() => {
    h.actionDiag('external audio timeout kill: ' + job.script)
    try { child.kill() } catch { /* ignore */ }
    job.notifyFail('timeout')
    done()
  }, 30000)
  if (timer && typeof timer.unref === 'function') timer.unref()
  child.on('error', (e) => {
    h.diag('external audio spawn error: ' + e.message)
    h.actionDiag('external audio spawn error: ' + e.message)
    job.notifyFail('spawn error')
    done()
  })
  child.on('exit', (code) => {
    h.actionDiag('external audio exit=' + code)
    // 播放失败（退出码非 0）若 toast 已被静音，通知会完全无声——回调让 deliver 用默认音重投。
    if (code !== 0) job.notifyFail('exit=' + code)
    done()
  })
  if (typeof child.unref === 'function') child.unref()
}
function spawnExternalAudio(opts, onFail) {
  // 旁路失败回调只触发一次（策略保证至多一个 job；双保险防重复重投）。
  let failNotified = false
  const notifyFail = (why) => {
    if (failNotified) return
    failNotified = true
    try { if (typeof onFail === 'function') onFail(why) } catch { /* ignore */ }
  }
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return
  const policy = h.planExternalAudio({
    audioFile: opts.audioFile,
    ttsText: opts.tts && opts.tts.text,
    ttsVoice: opts.tts && opts.tts.voice,
  })
  if (policy.suppressedFile) h.actionDiag('custom audio suppressed: tts enabled')
  const jobs = []
  if (policy.playFile) {
    if (existsSync(h.PLAY_FILE_SCRIPT)) {
      const vol = Math.max(0, Math.min(1, clampSoundVolume(opts.volume !== undefined ? opts.volume : h.SOUND_VOLUME) / 100))
      h.actionDiag('custom audio spawn: ' + String(opts.audioFile).slice(0, 120))
      jobs.push([h.PLAY_FILE_SCRIPT, { DSH_NOTIFICATION_AUDIO_FILE: opts.audioFile }, ['-Volume', String(vol)]])
    } else {
      // 死角审查 TOCTOU：投递时脚本还在、spawn 时被删——toast 已静音，必须触发默认音重投
      h.actionDiag('custom audio script missing at spawn, keeping toast sound via fallback')
      notifyFail('play script missing')
    }
  }
  if (policy.speak) {
    if (existsSync(h.SPEAK_SCRIPT)) {
      jobs.push([h.SPEAK_SCRIPT, {
        DSH_NOTIFICATION_TTS_TEXT: h.toUnicodeEscapes(opts.tts.text),
        DSH_NOTIFICATION_TTS_VOICE: opts.tts.voice || '',
      }, ['-Rate', String(h.windowsTtsRateArg(h.TTS_RATE))]])
    } else {
      h.actionDiag('tts script missing at spawn, keeping toast sound via fallback')
      notifyFail('speak script missing')
    }
  }
  for (const [script, extra, args] of jobs) {
    if (audioJobQueue.length >= 4) {
      h.actionDiag('external audio dropped: queue full')
      notifyFail('queue full')
      continue
    }
    audioJobQueue.push({ script, extra, args, notifyFail })
  }
  if (jobs.length) pumpAudioQueue()
}



  function clearAudioQueue() {
    audioJobQueue.length = 0
    audioJobRunning = false
  }

  return {
    buildWebEventEntry, enqueueWebEvent, deliverLinuxFreedesktop, deliverMacosNative,
    deliverCrossPlatform, deliverTyped, pumpAudioQueue, spawnExternalAudio, clearAudioQueue,
  }
}
