// origin: deepseek-v4.1-flash/w073-w2b-host | 2026-12-27T00:00:00+08:00 | 0.7.3 Wave 2B Host routes module: all HTTP routes registered uniformly behind gateRequest
import { appendFileSync, existsSync } from 'node:fs'
import { th, LOCALES, resolveLocale, SETTING_VALUES } from './i18n.js'
import { setApprovalLocale } from './approval-actions.js'
import { isQuietNow, isSnoozed, isFocusSuppressed, isTypeAllowed, monotonicNow } from './gating-policy.js'
import { sliceUtf16Safe, clampSoundVolume } from './toast-text.js'
import { decodeBytes } from './bytes-decode.js'
import { extractJson, decideRepairs } from './selfcheck.js'
import { evaluateHealth, buildDiagnosticReport, buildIssueUrl, dndUnknownForHealth, clauseSeparator, parseSuppressedSetting, isKnownGoodSetting } from './health.js'
import { describeRegFix } from './regfix.js'
import { MACOS_SYSTEM_SOUNDS } from './macos-notify.js'
import { validateWebhookUrl, validateWebhookSecret, validateWebhookCustomHeaders, validateWebhookCustomTemplate, WEBHOOK_TEMPLATES, WEBHOOK_TRIGGERS } from './webhook-contract.js'
import { sendWebhookNotification } from './webhook.js'
import { exportConfigSnapshot, parseImportedConfig } from './state-store.js'

export function registerRoutes(deps) {
  const { host: h, ctx, routeRegister, gateRequest, configPost, hasLiveBackground, syncActionWatcher } = deps
  // Single uniform gateRequest wrapper: every route is registered through here so no route can miss auth.
  const guarded = (spec, label) => ctx.effect(() => routeRegister({
    ...spec,
    handler: (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        return spec.handler(req, res)
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), label)
  // Host ↔ Client 通信路由：client 上报焦点/在场状态。
  // 必须自带 gateRequest 围栏：注册更长的 /api 路径会绕开内核鉴权（实测）。
  guarded({
    kind: 'exact',
    path: h.FOCUS_PATH,
    handler: (req, res) => {
      try {
        if (req.method === 'GET') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(h.focusState))
          return
        }
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        void h.readJsonBody(req, 8192).then((payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          try {
            const body = JSON.parse(payload.text)
            h.focusState = {
              away: body.away === true,
              sessionId: typeof body.sessionId === 'string' && h.SESSION_ID_RE.test(body.sessionId) ? body.sessionId : undefined,
              // at 只作日志/展示；新鲜度只用单调 atMono（B7 ④，墙钟回拨免疫）
              at: Date.now(),
              atMono: monotonicNow(),
            }
            // 修审计"漏报"：用户离开后补发此前因在场而挂起的审批 toast。
            if (h.focusState.away && h.suppressedApprovals.size > 0) {
              for (const [k, item] of h.suppressedApprovals) {
                // 只补 5 分钟内的、且仍未被裁决的
                if (Date.now() - item.at > 5 * 60 * 1000 || !h.pendingApprovals.has(k)) { h.suppressedApprovals.delete(k); continue }
                // 🔴 审计 #4：补发前必须再判一次总开关/静音。用户可能在这段时间里关掉了通知、
                //    或进了静音时段——原来这条路径直接 deliverTyped，会出现"我明明关了它还在弹"。
                //    免打扰会话/类型白名单同样重判：不然会为一条投递必被丢弃的审批签发令牌。
                if (!h.enabled || isQuietNow(Date.now(), h.QUIET_START, h.QUIET_END) || isSnoozed(Date.now(), h.snoozeUntil)
                  || (typeof item.sid === 'string' && h.MUTED_SESSIONS.includes(item.sid))
                  || !isTypeAllowed('approval', h.ALLOWED_TYPES, h.TYPES_MODE)) {
                  h.suppressedApprovals.delete(k)
                  continue
                }
                const { actionsXml, launch, preview, previewPrefix, approvalActions: replayLinuxActions } = h.buildApprovalToast(k)
                // P3-5：挂起补发以 pending 记录语言快照为准（缺省回退当前生效语言）
                const snapLocale = h.pendingApprovals.get(k)?.locale || item.locale
                const shownLocale = typeof snapLocale === 'string' && LOCALES.includes(snapLocale) ? snapLocale : h.effectiveLanguage
                const shown = preview ? { ...item.formatted, body: sliceUtf16Safe(item.formatted.body + ' · ' + (previewPrefix || th(shownLocale, 'host.approval.previewExec')) + preview, 140) } : item.formatted
                void h.deliverTyped(shown, {
                  onDelivered: () => h.markHighPriority(item.sid),
                  sticky: true, // 补发的审批同样驻留
                  sessionId: item.sid,
                  launch,
                  // 旁路音频失败重投前复核"审批是否仍未决"（与首次投递同口径）。
                  _approvalKey: k,
                  ...(Array.isArray(replayLinuxActions) && replayLinuxActions.length ? { approvalActions: replayLinuxActions } : {}),
                  ...(actionsXml ? { actionsXml } : {}),
                })
                h.suppressedApprovals.delete(k)
              }
            }
            res.statusCode = 200
            res.end('ok')
          } catch {
            res.statusCode = 400
            res.end()
          }
        })
      } catch {
        // 路由异常不能冲进 fiber
        try { res.statusCode = 500; res.end() } catch { /* ignore */ }
      }
    },
  }, 'dsh-notification: focus route')

  // 阶段三：浮窗数据源——client 轮询此路由拿当前待处理审批（只读，不裁决）。
  guarded({
    kind: 'exact',
    path: h.STATE_PATH,
    handler: (req, res) => {
      try {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        const cutoff = Date.now() - 5 * 60 * 1000
        const items = []
        for (const v of h.pendingApprovals.values()) {
          if (v.at >= cutoff) items.push(v) // 只过滤展示：剪枝曾在读路由里删 pending，
          // 接上轮询就会把 30 分钟拒绝票对应的 waiter 查找路径剪断（死角审查 P3-9）。
          // 真正清理走 approval/decided、session/disposed 与卸载三条路。
        }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ approvals: items, at: Date.now() }))
      } catch {
        try { res.statusCode = 500; res.end() } catch { /* ignore */ }
      }
    },
  }, 'dsh-notification: state route')

  // snooze：临时静音 N 分钟（POST {minutes}），GET 读状态。带 gateRequest 围栏。
  // 优先级最高：静音期间所有通知丢弃、不排队、解除后不补发；ALWAYS_NOTIFY 不能反选。
  guarded({
    kind: 'exact',
    path: h.SNOOZE_PATH,
    handler: (req, res) => {
      try {
        if (req.method === 'GET') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ snoozeUntil: h.snoozeUntil, now: Date.now(), quiet: h.QUIET_START + '-' + h.QUIET_END }))
          return
        }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        void h.readJsonBody(req, 2048).then(async (payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          try {
            const body = JSON.parse(payload.text)
            const minutes = body.minutes === 0 ? 0 : Number(body.minutes)
            if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) { res.statusCode = 400; res.end(); return }
            h.snoozeUntil = minutes === 0 ? 0 : Date.now() + minutes * 60 * 1000
            h.dirtySettingFields.add('snoozeUntil')
            // F9：等落盘再回复，带 persisted（与 config POST 同款形状）；失败写诊断。
            const persisted = await h.persistSettings()
            if (!persisted) {
              try { h.actionDiag('snooze persist failed: snoozeUntil not saved') } catch { /* ignore */ }
            }
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ snoozeUntil: h.snoozeUntil, persisted: persisted === true }))
          } catch { res.statusCode = 400; res.end() }
        })
      } catch {
        try { res.statusCode = 500; res.end() } catch { /* ignore */ }
      }
    },
  }, 'dsh-notification: snooze route')


  // 空闲提醒：client 上报活动/空闲，Host 用同一状态机判定。带 gateRequest 围栏。
  // active=true → 重置空闲起点；active=false → 在门控通过后判定是否弹一次。
  guarded({
    kind: 'exact',
    path: h.IDLE_PATH,
    handler: (req, res) => {
      h.idleDiag('request ' + req.method + ' ' + req.url)
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        void h.readJsonBody(req, 2048).then((payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          try {
            const body = JSON.parse(payload.text)
            const sid = typeof body.sessionId === 'string' && h.SESSION_ID_RE.test(body.sessionId) ? body.sessionId : undefined
            h.idleDiag('recv active=' + body.active + ' sid=' + sid + ' idleEnabled=' + h.idleEnabled)
            if (body.active === true) {
              // 🔴 用户活动只用来让 client 推迟计时，**不重新武装一次性令牌**。
              // 否则"动一下鼠标 → 又停 3 秒 → 再弹"会变成骚扰（Claude 社区 issue #486
              // 把 idle_prompt 每 60 秒重复触发明确判为 bug 并加了去重）。
              // 重新武装只发生在下一轮 turn/end completed（见下方会话事件）。
              h.idleDiag('activity ignored for rearm')
              res.statusCode = 200
              res.end('ok')
              return
            }
            if (body.active !== false) { res.statusCode = 400; res.end(); return }
            // gate 唯一来源：总开关/静音/焦点门控；后台忙另查，且后台忙不消费一次性令牌。
            // 不强依赖 sid：当前没有可识别会话时也应能提醒（标题退化为 DSH）。
            const gate = h.idleEnabled && h.shouldDeliverIdle()
            h.idleDiag('gate=' + gate + ' snapshot=' + JSON.stringify(h.idleTracker.snapshot()))
            void (async () => {
              try {
                const backgroundActive = sid ? await hasLiveBackground(sid) : false
                const fired = h.idleTracker.evaluate(backgroundActive, gate)
                h.idleDiag('background=' + backgroundActive + ' fired=' + fired)
                if (!fired) return
                const title = typeof body.sessionTitle === 'string' && body.sessionTitle
                  ? body.sessionTitle.slice(0, 40) : 'DSH'
                const idleFormatted = h.formatIdle(title)
                // 空闲提醒由自己的开关控制（不经过类型白名单），但要和其它通知一样
                // 写历史、支持 TTS/自定义音（复查 P2：之前走裸 deliver() 三者都不生效）
                void h.deliverTyped(idleFormatted, {
                  skipTypeFilter: true,
                  // 用上面已按 SESSION_ID_RE 校验过的 sid（红队 H-2）：原始 body.sessionId
                  // 会原样进入审计行，ESC 等控制字符可污染日志。
                  sessionId: sid,
                })
              } catch { /* fail-open：空闲提醒失败不影响会话 */ }
            })()
            res.statusCode = 200
            res.end('ok')
          } catch { res.statusCode = 400; res.end() }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: idle route')

  // 当前设置快照（config GET/POST 与 config import 响应共用）。
  // B10：只新增一个可选字段，仅在最近一次 load 失败时出现；既有字段名/语义一个不变。
  // client 读到后显示常驻提示（设置文件已按默认值加载，保存会重建文件）。
  const snapshot = () => {
    // 每次取快照时现读：POST 内部落盘成功后失败态已清除，响应里不能再带旧失败。
    const loadFailure = h.settingsStore.loadFailure
    return {
      enabled: h.enabled, types: h.ALLOWED_TYPES ? [...h.ALLOWED_TYPES] : [], typesMode: h.TYPES_MODE, sounds: { ...h.AUDIO_MAP },
      choices: h.SOUND_CHOICES, snoozeUntil: h.snoozeUntil, idleMs: h.idleMs, idleEnabled: h.idleEnabled,
      quietStart: h.QUIET_START, quietEnd: h.QUIET_END,
      approvalGraceMs: h.APPROVAL_GRACE_MS, minDurationSec: h.MIN_DURATION_SEC, alwaysNotify: h.ALWAYS_NOTIFY,
      clickEnabled: h.CLICK_ENABLED, pauseButtons: h.PAUSE_BUTTONS, approvalButtons: h.APPROVAL_BUTTONS,
      approveEnabled: h.APPROVE_ENABLED,
      ttsEnabled: h.TTS_ENABLED, ttsVoice: h.TTS_VOICE, ttsRate: h.TTS_RATE, customSounds: { ...h.CUSTOM_SOUNDS },
      soundVolume: h.SOUND_VOLUME,
      historyEnabled: h.HISTORY_ENABLED, mutedSessions: [...h.MUTED_SESSIONS],
      respectSystemDnd: h.RESPECT_SYSTEM_DND, language: h.LANGUAGE_SETTING,
      webhookEnabled: h.WEBHOOK_ENABLED, webhookUrl: h.WEBHOOK_URL,
      webhookSecret: h.WEBHOOK_SECRET,
      webhookTemplate: h.WEBHOOK_TEMPLATE, webhookTrigger: h.WEBHOOK_TRIGGER,
      // 扩展 Webhook v2 仅暴露安全元数据：绝不回显自定义头值或自定义模板正文。
      webhookCustomHeadersCount: Object.keys(h.WEBHOOK_CUSTOM_HEADERS).length,
      webhookCustomHeaderNames: Object.keys(h.WEBHOOK_CUSTOM_HEADERS).sort(),
      webhookCustomTemplateSet: h.WEBHOOK_CUSTOM_TEMPLATE.length > 0,
      webhookCustomTemplateLength: h.WEBHOOK_CUSTOM_TEMPLATE.length,
      notifySubagentErrors: h.NOTIFY_SUBAGENT_ERRORS,
      // 并发版本号（F15）：client 每次 POST 带回它看到的 rev；不匹配即 409，不让旧视图的差量覆盖新值。
      rev: h.settingsGeneration,
      ...(loadFailure ? { settingsLoadFailure: { reason: loadFailure.reason, at: loadFailure.at } } : {}),
      // F12 合同字段（仅失败时出现）：设置应用失败 / first-run 写失败，客户端按名消费。
      ...(h.settingsApplyFailed ? { settingsApplyFailed: true } : {}),
      ...(h.firstRunWriteFailed ? { firstRunWriteFailed: true } : {}),
    }
  }

  // 配置：设置页读写类型白名单 + 音效（内存态，重启失效）。带 gateRequest 围栏。
  guarded({
    kind: 'exact',
    path: h.CONFIG_PATH,
    handler: async (req, res) => {
      try {
        if (req.method === 'POST') {
          h.actionDiag('config req method=POST rejection=none')
        }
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
            try {
              const body = JSON.parse(payload.text)
              if (body === null || typeof body !== 'object') { res.statusCode = 400; res.end(); return }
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
            const VALID = ['success', 'approval', 'needs-input', 'error', 'idle']
            if (typeof body.enabled === 'boolean') h.enabled = body.enabled
            // 生效语言上报（i18n P1/P3-1）：统一走 resolveLocale(raw, null)，映射命中
            // LOCALES 才接受并同步审批按钮文案语言，null（空/非字符串/未映射）忽略不变；
            // 该字段绝不当普通设置落盘（persistSettings 不含此键）。
            {
              const hit = resolveLocale(body.languageEffective, null)
              if (hit) { h.effectiveLanguage = hit; setApprovalLocale(hit) }
            }
            if (Array.isArray(body.types)) {
              h.ALLOWED_TYPES = body.types.length ? new Set(body.types.filter(t => VALID.includes(t))) : null
            }
            // 2026-11-30 语义变更：typesMode 只接受 'all'|'custom'；非法值回退 'all'（fail-open，
            // 绝不因为一个坏值把用户的通知全关或全开）。注意它与 types 是**两个独立字段**：
            // 'custom'+[] = 四类都不提醒；'all'+[] = 四类全开；'all'+非空 = 旧版白名单兼容。
            if (body.typesMode !== undefined) {
              h.TYPES_MODE = body.typesMode === 'custom' ? 'custom' : 'all'
            }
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
              if (curSel.size === FOUR_KINDS.length) { h.TYPES_MODE = 'all'; h.ALLOWED_TYPES = null }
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
            if (typeof body.ttsVoice === 'string' && /^[A-Za-z0-9 .()\-]{0,100}$/.test(body.ttsVoice)) h.TTS_VOICE = body.ttsVoice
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
            if (Object.prototype.hasOwnProperty.call(body, 'webhookSecret')) {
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
            }
            if (Object.prototype.hasOwnProperty.call(body, 'webhookCustomTemplate')) {
              const tc = validateWebhookCustomTemplate(body.webhookCustomTemplate)
              if (tc.ok) h.WEBHOOK_CUSTOM_TEMPLATE = tc.template
              else webhookCustomTemplateInvalid = true
            }
            if (typeof body.notifySubagentErrors === 'boolean') h.NOTIFY_SUBAGENT_ERRORS = body.notifySubagentErrors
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
            } catch {
              h.actionDiag('config POST parse FAILED rawLen=' + payload.text.length)
              res.statusCode = 400; res.end()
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
          webhookCustomHeaders: { ...h.WEBHOOK_CUSTOM_HEADERS },
          webhookCustomTemplate: h.WEBHOOK_CUSTOM_TEMPLATE,
          notifySubagentErrors: h.NOTIFY_SUBAGENT_ERRORS,
          language: h.LANGUAGE_SETTING,
        }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(exportConfigSnapshot(currentState, { pluginVersion: h.PLUGIN_VERSION, platform: h.runtimePlatform })))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: config export route')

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
    if (has('ttsVoice') && typeof s.ttsVoice === 'string' && /^[A-Za-z0-9 .()\-]{0,100}$/.test(s.ttsVoice)) h.TTS_VOICE = s.ttsVoice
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
    if (has('notifySubagentErrors') && typeof s.notifySubagentErrors === 'boolean') h.NOTIFY_SUBAGENT_ERRORS = s.notifySubagentErrors
    // 🔒 安全红线：导入绝不应用 webhookUrl / webhookEnabled / webhookSecret /
    // webhookCustomHeaders / webhookCustomTemplate（parseImportedConfig 已剥离，这里纵深防御）。
    if (has('language') && typeof s.language === 'string' && SETTING_VALUES.includes(s.language)) h.LANGUAGE_SETTING = s.language
    // 暂停按钮已下线：导入绝不允许复活；snoozeUntil 永远不由导入写入。
    h.PAUSE_BUTTONS = false
  }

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
                body = JSON.parse(payload.text)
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
        const sendJson = (status, obj) => {
          res.statusCode = status
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(obj))
        }
        const payload = await h.readJsonBody(req, 4096)
        if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
        let body
        try {
          body = JSON.parse(payload.text)
        } catch {
          sendJson(400, { ok: false, error: 'invalid-json' })
          return
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          sendJson(400, { ok: false, error: 'invalid-body' })
          return
        }
        const targetUrl = (typeof body.url === 'string' && body.url.trim()) ? body.url.trim() : h.WEBHOOK_URL
        const template = (typeof body.template === 'string' && WEBHOOK_TEMPLATES.includes(body.template)) ? body.template : h.WEBHOOK_TEMPLATE
        const check = validateWebhookUrl(targetUrl, { allowLoopbackHttp: h.webhookAllowLoopbackOverride })
        if (!check.ok) {
          sendJson(200, { ok: false, status: 0, error: check.error, message: th(h.effectiveLanguage, 'host.webhook.invalidUrl') })
          return
        }
        const hasSecret = Object.prototype.hasOwnProperty.call(body, 'secret')
        const rawSecret = hasSecret ? body.secret : h.WEBHOOK_SECRET
        const secretCheck = validateWebhookSecret(rawSecret)
        if (!secretCheck.ok) {
          sendJson(200, { ok: false, status: 0, error: 'invalid-secret', message: th(h.effectiveLanguage, 'host.webhook.invalidSecret') })
          return
        }
        let testCustomHeaders = { ...h.WEBHOOK_CUSTOM_HEADERS }
        if (Object.prototype.hasOwnProperty.call(body, 'customHeaders')) {
          const hc = validateWebhookCustomHeaders(body.customHeaders)
          if (!hc.ok) {
            sendJson(200, { ok: false, status: 0, error: 'invalid-headers', message: th(h.effectiveLanguage, 'host.webhook.invalidHeaders') })
            return
          }
          testCustomHeaders = { ...hc.headers }
        }
        let testCustomTemplate = h.WEBHOOK_CUSTOM_TEMPLATE
        if (Object.prototype.hasOwnProperty.call(body, 'customTemplate')) {
          const tc = validateWebhookCustomTemplate(body.customTemplate)
          if (!tc.ok) {
            sendJson(200, { ok: false, status: 0, error: 'invalid-custom-template', message: th(h.effectiveLanguage, 'host.webhook.invalidCustomTemplate') })
            return
          }
          testCustomTemplate = tc.template
        }
        if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && !h.webhookFetchOverride) {
          sendJson(200, { ok: true, skipped: true, status: 0, host: check.host, message: th(h.effectiveLanguage, 'host.test.noteNoToast') })
          return
        }
        const result = await sendWebhookNotification({
          url: check.url,
          template,
          secret: secretCheck.secret,
          customHeaders: testCustomHeaders,
          customTemplate: testCustomTemplate,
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
        })
      } catch {
        try { res.statusCode = 500; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: false })) } catch { /* ignore */ }
      }
    },
  }, 'dsh-notification: webhook test route')

  // 「发送测试通知」：不只是"发一条"，而是**当场把链路查清楚**再发。
  // 2026-11-29 之前这里先回 ok:true 再异步发，失败也不告诉用户 —— 用户只能来问"为什么没弹"。
  guarded({
    kind: 'exact',
    path: h.TEST_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        // WS-2：非 winrt 通道的测试通知完全不触碰 PowerShell / Windows 身份探针。
        if (h.activeChannel !== 'winrt') {
          const sendJson = (status, obj) => {
            res.statusCode = status
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify(obj))
          }
          const testFormatted = h.formatCompletion(th(h.effectiveLanguage, 'host.test.title'), th(h.effectiveLanguage, 'host.test.body'))
          if (!h.enabled) {
            sendJson(200, {
              ok: true, delivered: false, channel: h.activeChannel, platform: h.runtimePlatform,
              note: th(h.effectiveLanguage, 'host.test.noteDisabled'),
              clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
            })
            return
          }
          if (h.activeChannel === 'web') {
            h.enqueueWebEvent(testFormatted, { skipTypeFilter: true, tag: 'test' })
            sendJson(200, {
              ok: true, delivered: true, channel: 'web', platform: h.runtimePlatform,
              note: th(h.effectiveLanguage, 'host.test.webQueued'),
              clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
            })
            return
          }
          if (h.activeChannel === 'linux-freedesktop') {
            if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && !h.linuxNotifyHook) {
              sendJson(200, {
                ok: true, delivered: false, channel: 'linux-freedesktop', platform: h.runtimePlatform,
                note: th(h.effectiveLanguage, 'host.test.noteNoToast'),
                clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
              })
              return
            }
            const result = await h.deliverLinuxFreedesktop(testFormatted, { skipTypeFilter: true })
            const delivered = Boolean(result && (result.ok || result.degraded))
            const note = result && result.degraded
              ? th(h.effectiveLanguage, 'host.test.webQueued')
              : delivered
                ? th(h.effectiveLanguage, 'host.test.linuxSent')
                : th(h.effectiveLanguage, 'host.test.linuxFailed', { reason: String((result && (result.error || result.code)) || 'unknown').slice(0, 160) })
            sendJson(200, {
              ok: delivered, delivered, channel: 'linux-freedesktop', platform: h.runtimePlatform,
              note, clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
            })
            return
          }
          if (h.activeChannel === 'macos-native') {
            if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && !h.macosNotifyHook) {
              sendJson(200, {
                ok: true, delivered: false, channel: 'macos-native', platform: h.runtimePlatform,
                note: th(h.effectiveLanguage, 'host.test.noteNoToast'),
                clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
              })
              return
            }
            const result = await h.deliverMacosNative(testFormatted, { skipTypeFilter: true })
            const delivered = Boolean(result && (result.ok || result.degraded))
            const note = result && result.degraded
              ? th(h.effectiveLanguage, 'host.test.webQueued')
              : delivered
                ? th(h.effectiveLanguage, 'host.test.macosSent')
                : th(h.effectiveLanguage, 'host.test.macosFailed', { reason: String((result && (result.error || result.code)) || 'unknown').slice(0, 160) })
            sendJson(200, {
              ok: delivered, delivered, channel: 'macos-native', platform: h.runtimePlatform,
              note, clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
            })
            return
          }
        }
        // 🔴 /test 对**系统配置**只读（2026-11-30 修）：旧版这里先跑一次"缺什么补什么"的自检，
        // 身份缺失时会建快捷方式/写注册表 —— 用户点「发送」却看到系统被改、顶栏写「修复中…」就是这么来的。
        // 现在只做只读探针（notify-state.ps1 只读），用它刷新 selfState 缓存，再决定"发不发、为什么没发"。
        // 注意：/test 仍会写 TEMP 里的 toast 脚本、投递日志、历史 JSON —— 那是"投递本身"，不是改系统配置。
        // 写系统配置的是 /repair，以及 /status 状态过期、/export 首启时的那次自检；/test 自身不碰。
        // 身份没注册时这里**有意**不自愈：状态行会显示「自动修复」，由用户自己点。
        // selfCheckPayload() 整条链路只读（读内存里的 selfState/identity/lastDelivery + first-run 文件 + 纯函数），
        // 内部不碰注册表/安装脚本，所以下面直接复用它拿到 check 是安全的。
        // 身份先定下来：探针用 activeAumid()，投递时也会解析身份，两边必须一致（冷启动点得快时会不一致）。
        // ensureIdentity() 只读（解析脚本不写注册表/快捷方式），且身份已解析时立即早退。
        await h.ensureIdentity()
        let state = h.selfState?.state || null
        // 探针不会抛错：脚本失败时它返回合成 state（setting:'Unknown' + error），
        // 所以这里按内容判断"这次探针可不可信"，不可信就退回上次缓存，别用坏数据覆盖好数据。
        // F5：合法的 Unknown（无 error、未超时）是新数据，必须采信并刷新 selfState/selfCheckAt；
        // 不可用（error/timedOut）时才退回缓存尝试发送，并用 probeFresh/probeStale/probeCheckedAt 如实回执。
        const probe = typeof h.testProbeOverride === 'function' ? h.testProbeOverride : h.probeNotificationState
        const fresh = await probe().catch(() => null)
        const probeOk = h.isUsableProbeState(fresh)
        const probeAt = Date.now()
        if (probeOk) {
          state = fresh
          h.selfState = { state, repair: { done: [], at: probeAt, trigger: 'test-button' } }
          h.selfCheckAt = probeAt
        } else {
          h.diag('test probe unusable, fall back to cached state: ' + ((fresh && fresh.error) || 'no state'))
        }
        const probeFresh = probeOk
        const probeStale = !probeOk && Boolean(state)
        const probeCheckedAt = probeFresh ? probeAt : (probeStale && typeof h.selfCheckAt === 'number' && h.selfCheckAt > 0 ? h.selfCheckAt : null)
        if (!state) {
          // 探针超时/不可用且没有缓存状态：返回 200 + 可读原因，不要 500。
          // 设置页把 note 显示给用户；高负载下也不会再把"探针超时"误判成"发送失败"（测试稳定性同理）。
          h.actionDiag('test probe unavailable (no cached state)')
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({
            ok: false,
            delivered: false,
            note: th(h.effectiveLanguage, 'host.test.noteProbeUnavailable'),
            check: null,
            clickEnabled: h.CLICK_ENABLED,
            probeSetting: null,
            deliverySetting: null,
            probeFresh: false,
            probeStale: false,
            probeCheckedAt: null,
          }))
          return
        }
        const plan = decideRepairs(state)
        let delivered = false
        let note = ''
        let testSetting = state.setting
        // issue #4：回执分开报告探针值与本次投递解析出的拒发 Setting，便于分辨"探针缓存 vs 投递真因"。
        let deliverySetting = null
        if (!h.enabled) {
          note = th(h.effectiveLanguage, 'host.test.noteDisabled')
        } else if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') {
          note = th(h.effectiveLanguage, 'host.test.noteNoToast')
        } else if (plan.blockedBySystem) {
          note = th(h.effectiveLanguage, 'host.test.noteSystemOff', { setting: state.setting })
        } else {
          // 死角审查 P3-8：用本次投递自己的返回值归因，不读全局 lastDelivery 单槽——
          // 并发背景通知（另一会话完成/音频失败重投）可能在 await 间隙覆盖它、张冠李戴。
          const testResult = await h.deliverTyped(h.formatCompletion(th(h.effectiveLanguage, 'host.test.title'), th(h.effectiveLanguage, 'host.test.body')), { skipTypeFilter: true })
          const ld = (testResult && typeof testResult === 'object') ? testResult : (h.lastDelivery || {})
          delivered = Boolean(ld.ok)
          // 🔴 2026-11-29 外部用户指出的缺陷：脚本退出码 0 只代表"PowerShell 跑完了"，
          // 不代表团建/显示成功。身份没注册或系统开关关着时 Windows 会**静默丢弃**。
          // 知道这一点还敢报"已发送"，就是把"没弹"伪装成"发了"——所以这里必须降级成"未验证"。
          // 复核 V3：白名单只排除 4 个已知禁用值不够 —— 未知枚举（health 已报 os_disabled_unknown）
          // 仍会被当成"已发出"，与红色状态行矛盾。改为复用 health 的"已知且非禁用"判定。
          const identityOk = Boolean(state.shortcut) && state.appEnabled !== 0 && isKnownGoodSetting(state.setting)
          if (delivered && !identityOk) {
            delivered = false
            // 归因按原因分支（task-12）：isKnownGoodSetting=false 现在也覆盖"未知枚举 / NoIdentity"，
            // 不能再一律说成"系统开关关闭"（那会把 Windows 不认可身份说成用户关了开关）。
            note = th(h.effectiveLanguage, 'host.test.noteIdentityIneffective', { reason: h.identityFailureReason(state, h.effectiveLanguage) })
          } else if (!delivered) {
            // 系统明确拒发（toast 脚本退出码 3）是确定性失败：不要说成"调用成功了"，
            // 直接把"Windows 拒绝了"告诉用户（2026-11-30 P0-1/P1-1 的证据面修复）。
            // spawn 级失败（PowerShell 根本没起来）：不能说成"调用成功了"
            // 死角审查 P3-1：超时单列一档——过去 code=null 被误报成"PowerShell 无法启动"，把用户引去折腾白名单。
            const ldSuppressed = Boolean(ld.suppressed)
            // 投递被拒时以本次 stderr 的 Setting 为准（issue #3）：探针可能
            // Unknown/缓存，回执里再写探针值会把真因藏成 Setting=Unknown。
            const ldSuppressedSetting = ldSuppressed
              ? (ld.suppressedSetting || parseSuppressedSetting(ld.stderr || ld.stderrTail || ''))
              : null
            if (ldSuppressedSetting) { testSetting = ldSuppressedSetting; deliverySetting = ldSuppressedSetting }
            const spawnFailed = !ldSuppressed && !ld.timeout && ld.code === null && !(ld.stderr || ld.stderrTail)
            const why = ldSuppressed
              ? th(h.effectiveLanguage, 'host.test.noteRejected', { setting: (ldSuppressedSetting || state.setting) })
              : ld.timeout
                ? th(h.effectiveLanguage, 'host.test.noteTimeout')
                : ((ld.stderr || ld.stderrTail) ? String(ld.stderr || ld.stderrTail).replace(/\s+/g, ' ').slice(0, 160)
                  : (spawnFailed
                    ? th(h.effectiveLanguage, 'host.test.noteSpawnFailed') + (ld.error ? th(h.effectiveLanguage, 'host.test.noteSpawnFailedDetail', { error: String(ld.error).slice(0, 120) }) : '')
                    : th(h.effectiveLanguage, 'host.test.noteExitCode', { code: ld.code })))
            note = ((ldSuppressed || spawnFailed || ld.timeout) ? th(h.effectiveLanguage, 'host.test.noteSendFailedPrefix') : th(h.effectiveLanguage, 'host.test.noteCalledPrefix')) + why
          } else {
            note = th(h.effectiveLanguage, 'host.test.noteSent') +
              (h.identity.zeroWrites ? th(h.effectiveLanguage, 'host.test.noteSentHostIdentity') : '')
          }
        }
        if (probeStale) {
          const staleNote = th(h.effectiveLanguage, 'host.test.noteProbeStale')
          if (note) {
            const trimmed = String(note).replace(/[\s。．.!！?？;；:：,，、]+$/u, '')
            note = trimmed ? trimmed + clauseSeparator(h.effectiveLanguage) + staleNote : staleNote
          } else note = staleNote
        }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, delivered, setting: testSetting, probeSetting: state.setting, deliverySetting, clickEnabled: h.CLICK_ENABLED, note, aumid: h.activeAumid(), identity: { mode: h.identity.mode || '', aumid: h.identity.aumid || '', source: h.identity.source || '', zeroWrites: Boolean(h.identity.zeroWrites), matched: h.identity.matched || '', setting: h.identity.setting || '' }, check: h.selfCheckPayload(), probeFresh, probeStale, probeCheckedAt }))
      } catch (e) {
        try {
          res.statusCode = 500
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ok: false, error: String(e?.message || e).slice(0, 200) }))
        } catch { /* ignore */ }
      }
    },
  }, 'dsh-notification: test route')

  // 设置页自检状态：直接回答"通知能不能用、为什么不能用"。
  guarded({
    kind: 'exact',
    path: h.STATUS_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        // 2026-11-29 真机事故：只用 `!selfState` 判断，会让界面永远显示旧结论
        // （探针修好了、环境修好了，状态还是红的）。超过 TTL 就重新探一次。
        // 死角审查 P2-3：全绿时有效 TTL 拉长（见 SELF_TTL_MS_HEALTHY），其余状态维持 180s。
        let effectiveTtl = h.SELF_TTL_MS
        if (h.selfState) {
          try {
            const healthInfo = evaluateHealth({ probe: h.selfState.state || null, psOk: h.psOk, lastDelivery: h.lastDelivery, failStreak: h.failStreak, enabled: h.enabled, install: h.readFirstRun(), dndUnknown: dndUnknownForHealth({ settingEnabled: h.RESPECT_SYSTEM_DND, state: h.dndState }), channel: h.activeChannel, platform: h.runtimePlatform, linuxEnv: h.linuxEnv, macosEnv: h.macosEnv }, h.effectiveLanguage)
            if (healthInfo && healthInfo.level === 'ok') effectiveTtl = h.SELF_TTL_MS_HEALTHY
          } catch { /* ignore：判定失败按原 TTL */ }
        }
        const stale = !h.selfState || (Date.now() - h.selfCheckAt > effectiveTtl)
        if (stale) { try { await h.ensureNotificationReady('status') } catch { /* ignore */ } }
        try { await h.ensureCapabilities() } catch { /* fail-open */ }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(h.selfCheckPayload()))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: status route')

  // 「自动修复」：重跑自检（缺什么补什么）。系统级禁用不会被"修好"，只会如实报告。
  guarded({
    kind: 'exact',
    path: h.REPAIR_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        // WS-2：非 winrt 通道没有 Windows 注册表/自检可修，直接给出干净 no-op。
        if (h.runtimePlatform !== 'win32' || h.activeChannel !== 'winrt') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ok: false, unsupported: true }))
          return
        }
        // 可选 body：{ mode: 'global' } = 用户点「打开系统通知」，需要改全局开关（影响整机，只在明确点击时做）
        const payload = await h.readJsonBody(req, 2048)
        if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
        let mode = ''
        try { mode = String(JSON.parse(payload.text || '{}').mode || '') } catch { /* ignore */ }
        // 不清空 selfState：旧实现开跑前置 null，一旦本轮超时/失败，界面就只剩空白，
        // 连上一次的诊断（身份/协议/投递证据）都丢了。新结果成功后会自然覆盖旧值。
        // 整体超时保护：任何一步（探针/注册脚本/reg）挂住，都必须给界面一个答复，
        // 否则按钮永远停在"修复中…"（2026-11-29 用户真机遇到）
        const withTimeout = (p) => Promise.race([
          p,
          new Promise((resolve) => setTimeout(() => resolve(null), h.SELF_TIMEOUT_MS)),
        ])
        if (mode === 'global') {
          const fix = (await withTimeout(h.applyRegFix('global'))) || { ok: [], failed: ['timeout'] }
          const note = describeRegFix('global', fix, h.effectiveLanguage)
          await withTimeout(h.ensureNotificationReady('repair'))
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ...h.selfCheckPayload(), regFix: { mode: 'global', note, ok: fix.ok.length, failed: fix.failed.length } }))
          return
        }
        await withTimeout(h.ensureNotificationReady('repair'))
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(h.selfCheckPayload()))
      } catch (e) {
        try { res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String(e?.message || e) })) } catch { /* ignore */ }
      }
    },
  }, 'dsh-notification: repair route')

  // 「打开 Windows 通知设置」：有些状态只能由用户自己决定（宿主身份的通知开关、组策略、免打扰）。
  // 只做一件事：用系统设置协议打开通知页。目标写死、不接受任何用户输入 → 没有注入面。
  guarded({
    kind: 'exact',
    path: h.OPEN_SETTINGS_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        // WS-2：非 win32/非 winrt 通道不打开 Windows 设置页，返回干净 no-op。
        if (h.runtimePlatform !== 'win32' || h.activeChannel !== 'winrt') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ok: false, unsupported: true }))
          return
        }
        let ok = false
        // 测试模式不真的弹系统设置（否则跑一次测试就抢焦点）
        if (process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
          try {
            h.spawn(h.EXPLORER_EXE, ['ms-settings:notifications'], { windowsHide: true, stdio: 'ignore', detached: true }).unref()
            ok = true
          } catch { ok = false }
        }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok, opened: ok ? 'ms-settings:notifications' : 'skipped' }))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: open-settings route')

  // 「报告问题」：生成一条预填好的 GitHub issue 链接（诊断摘要塞进 body）。
  // 不做任何静默上传——发不发、发什么，由用户在浏览器里看到并确认。
  guarded({
    kind: 'exact',
    path: h.REPORT_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        const payload = h.selfCheckPayload()
        try { await h.ensureCapabilities() } catch { /* fail-open */ }
        const text = buildDiagnosticReport(h.hostReportOptions(payload), h.effectiveLanguage)
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, url: buildIssueUrl(text, undefined, h.effectiveLanguage, payload.health) }))
      } catch (e) {
        try { res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String(e?.message || e) })) } catch { /* ignore */ }
      }
    },
  }, 'dsh-notification: report route')

  // 「导出诊断」：把结论 + 探针 + 最近一次真实投递拼成纯文本，界面复制给用户贴到 issue。
  // 不含通知正文、不含会话 id、不发网络请求、不读凭据。
  guarded({
    kind: 'exact',
    path: h.EXPORT_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        if (!h.selfState) { try { await h.ensureNotificationReady('export') } catch { /* ignore */ } }
        const payload = h.selfCheckPayload()
        try { await h.ensureCapabilities() } catch { /* fail-open */ }
        const text = buildDiagnosticReport(h.hostReportOptions(payload), h.effectiveLanguage)
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, text }))
      } catch (e) {
        try { res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String(e?.message || e) })) } catch { /* ignore */ }
      }
    },
  }, 'dsh-notification: export route')
  // 试听：设置页改提示音时让用户立刻听到"这是什么声音"。只播声音，不产生通知。
  // 与其它路由同一套鉴权围栏；只接受已知音效，非法值 400，绝不把用户输入拼进命令行。
  guarded({
    kind: 'exact',
    path: h.PREVIEW_PATH,
    handler: (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        const isMacosNative = h.runtimePlatform === 'darwin' && h.activeChannel === 'macos-native'
        const isLinuxNative = h.runtimePlatform === 'linux' && h.activeChannel === 'linux-freedesktop'
        // WS-2：非 win32/非 winrt 通道不 spawn preview-sound.ps1（macOS/Linux 原生走各自试听）。
        if (!isMacosNative && !isLinuxNative && (h.runtimePlatform !== 'win32' || h.activeChannel !== 'winrt')) {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ok: true, sound: '', played: false, skipped: 'unsupported-platform' }))
          return
        }
        void h.readJsonBody(req, 1024).then(async (payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          try {
            const body = JSON.parse(payload.text || '{}')
            const sound = String(body.sound || '')
            if (isLinuxNative) {
              if (!h.SOUND_CHOICES.includes(sound) && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(sound)) { res.statusCode = 400; res.end(); return }
              const mod = h.activeLinuxNotify()
              let result = { ok: true, sound: '', played: false, skipped: 'unsupported-platform' }
              if (typeof mod?.previewLinuxSound === 'function') {
                try {
                  const r = await mod.previewLinuxSound(sound, { env: process.env, soundVolume: h.SOUND_VOLUME })
                  result = {
                    ok: true,
                    sound,
                    played: Boolean(r?.ok && !r?.skipped),
                    ...(r?.backend ? { backend: String(r.backend).slice(0, 60) } : {}),
                    ...(r?.skipped ? { skipped: r.skipped === true ? 'skipped' : String(r.skipped).slice(0, 60) } : {}),
                    ...(r?.error ? { error: String(r.error).slice(0, 200) } : {}),
                  }
                } catch { /* fail-open: keep unsupported-platform shape */ }
              }
              res.statusCode = 200
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify(result))
              return
            }
            if (!h.SOUND_CHOICES.includes(sound) && !(isMacosNative && MACOS_SYSTEM_SOUNDS.includes(sound))) { res.statusCode = 400; res.end(); return }
            if (isMacosNative) {
              const mod = h.activeMacosNotify()
              let result = { ok: true, sound, played: false, skipped: 'unsupported-platform' }
              if (typeof mod?.previewMacosSound === 'function') {
                try {
                  const r = await mod.previewMacosSound({ soundName: sound, soundVolume: h.SOUND_VOLUME, env: process.env })
                  result = { ok: true, sound, played: Boolean(r?.ok && !r?.skipped), name: r?.name || '', ...(r?.skipped ? { skipped: true } : {}) }
                } catch { /* fail-open: keep unsupported-platform shape */ }
              }
              res.statusCode = 200
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify(result))
              return
            }
            const played = h.previewSound(sound)
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ ok: true, sound, played }))
          } catch { res.statusCode = 400; res.end() }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: preview route')

  // 原生音频文件选择（STA WinForms OpenFileDialog）：单飞保护 + 路径/魔数/大小校验 + 测试守卫。
  const runPickAudioScript = () => new Promise((resolve) => {
    if (!existsSync(h.PICK_AUDIO_SCRIPT)) {
      resolve({ ok: false, error: 'picker-script-missing' })
      return
    }
    let child
    let settled = false
    const outChunks = []
    let outBytes = 0
    const MAX_OUT = 16 * 1024
    const finish = (val) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(val)
    }
    const timer = setTimeout(() => {
      try { if (child) child.kill() } catch { /* ignore */ }
      finish({ ok: false, error: 'picker-timeout' })
    }, 2 * 60 * 1000)
    try { if (timer && typeof timer.unref === 'function') timer.unref() } catch { /* ignore */ }
    try {
      child = h.spawn(h.POWERSHELL_EXE, [
        '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', h.PICK_AUDIO_SCRIPT,
      ], { cwd: h.PLUGIN_DIR, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: h.psEnv() })
    } catch (e) {
      finish({ ok: false, error: String(e?.message || e).slice(0, 160) })
      return
    }
    try {
      child.stdout.on('data', (d) => {
        const buf = Buffer.isBuffer(d) ? d : Buffer.from(String(d))
        if (!buf.length) return
        if (outBytes >= MAX_OUT) return
        const slice = buf.length > MAX_OUT - outBytes ? Buffer.from(buf.subarray(0, MAX_OUT - outBytes)) : buf
        outChunks.push(slice)
        outBytes += slice.length
      })
    } catch { /* ignore */ }
    child.on('error', (e) => finish({ ok: false, error: String(e?.message || e).slice(0, 160) }))
    child.on('close', () => {
      try {
        const text = decodeBytes(Buffer.concat(outChunks)).trim()
        const parsed = extractJson(text)
        if (!parsed || typeof parsed !== 'object') {
          finish({ ok: false, error: 'picker-bad-output' })
          return
        }
        finish(parsed)
      } catch {
        finish({ ok: false, error: 'picker-bad-output' })
      }
    })
  })

  guarded({
    kind: 'exact',
    path: h.PICK_AUDIO_PATH,
    handler: async (req, res) => {
      const sendJson = (status, obj) => {
        res.statusCode = status
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(obj))
      }
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        // WS-2：按平台分发原生文件选择器（win32 WinForms / macOS osascript / Linux zenity|kdialog）。
        const onWin32 = h.runtimePlatform === 'win32'
        const onDarwin = h.runtimePlatform === 'darwin'
        const onLinux = h.runtimePlatform === 'linux'
        if (!onWin32 && !onDarwin && !onLinux) {
          sendJson(400, { ok: false, error: 'unsupported-platform' })
          return
        }
        if (h.activeChannel === 'web') {
          sendJson(400, { ok: false, error: 'unsupported-platform' })
          return
        }
        let pickRunner = null
        let pickerIsHook = false
        if (onWin32) {
          pickRunner = h.pickAudioOverride ? h.pickAudioOverride : runPickAudioScript
          pickerIsHook = Boolean(h.pickAudioOverride)
        } else if (onDarwin) {
          if (h.macosNotifyHook && typeof h.macosNotifyHook.pickMacosAudioFile === 'function') {
            pickRunner = () => h.macosNotifyHook.pickMacosAudioFile({ env: process.env })
            pickerIsHook = true
          } else if (h.macosEnv && h.macosEnv.available === true && h.macosEnv.pickerBackend === 'osascript' && h.macosEnv.headless !== true) {
            pickRunner = () => defaultMacosNotify.pickMacosAudioFile({ env: process.env })
          } else {
            sendJson(400, { ok: false, error: 'unsupported-platform' })
            return
          }
        } else if (onLinux) {
          if (h.linuxNotifyHook && typeof h.linuxNotifyHook.pickLinuxAudioFile === 'function') {
            pickRunner = () => h.linuxNotifyHook.pickLinuxAudioFile({ env: process.env })
            pickerIsHook = true
          } else if (typeof defaultLinuxNotify.pickLinuxAudioFile === 'function') {
            if (h.linuxEnv && h.linuxEnv.pickerBackend && h.linuxEnv.pickerBackend !== 'none' && h.linuxEnv.hasDisplay !== false) {
              pickRunner = () => defaultLinuxNotify.pickLinuxAudioFile({ env: process.env })
            } else {
              sendJson(400, { ok: false, error: 'unsupported-platform' })
              return
            }
          } else {
            sendJson(400, { ok: false, error: 'unsupported-platform' })
            return
          }
        }
        if (!pickRunner) {
          sendJson(400, { ok: false, error: 'unsupported-platform' })
          return
        }
        if (h.pickAudioInflight) {
          sendJson(409, { ok: false, error: 'picker-busy' })
          return
        }
        if (!pickerIsHook && process.env.DSH_NOTIFICATION_NO_TOAST === '1') {
          sendJson(200, { ok: true, cancelled: true })
          return
        }
        const inflightToken = {}
        h.pickAudioInflight = inflightToken
        try {
          const raw = await pickRunner()
          if (!raw || typeof raw !== 'object') {
            sendJson(200, { ok: false, error: 'picker-bad-output' })
            return
          }
          if (raw.ok === false) {
            sendJson(200, { ok: false, error: String(raw.error || 'picker-failed').slice(0, 160) })
            return
          }
          if (raw.cancelled === true || !raw.path) {
            sendJson(200, { ok: true, cancelled: true })
            return
          }
          const pickedPath = typeof raw.path === 'string' ? raw.path.trim() : ''
          if (!h.isValidCustomAudioPath(pickedPath, { rejectTraversal: true })) {
            sendJson(200, { ok: false, error: 'invalid-audio-path' })
            return
          }
          const playable = await h.validatePlayableFileAsync(pickedPath)
          if (!playable) {
            sendJson(200, { ok: false, error: 'invalid-audio-file' })
            return
          }
          sendJson(200, { ok: true, path: pickedPath })
        } finally {
          if (h.pickAudioInflight === inflightToken) h.pickAudioInflight = null
        }
      } catch (e) {
        try { sendJson(500, { ok: false, error: String(e?.message || e).slice(0, 160) }) } catch { /* ignore */ }
      }
    },
  }, 'dsh-notification: pick-audio route')

  // WS-2：L1 Web 投递队列（认证路由；客户端仅在 channel==='web' 时按游标轮询）。
  guarded({
    kind: 'exact',
    path: h.WEB_EVENTS_PATH,
    handler: (req, res) => {
      try {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        let cursor = 0
        try {
          const url = typeof req.url === 'string' ? req.url : (typeof req.originalUrl === 'string' ? req.originalUrl : '')
          const q = url.indexOf('?') >= 0 ? url.slice(url.indexOf('?') + 1) : ''
          const raw = (req.query && req.query.since !== undefined)
            ? String(req.query.since)
            : new URLSearchParams(q).get('since')
          if (raw !== null && /^\d+$/.test(raw)) {
            const n = Number(raw)
            if (Number.isSafeInteger(n) && n >= 0) cursor = n
          }
        } catch { cursor = 0 }
        const snapshot = h.webEventQueue.since(cursor)
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({
          ok: true,
          channel: h.activeChannel,
          platform: h.runtimePlatform,
          latestSeq: snapshot.latestSeq,
          events: snapshot.events,
        }))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: web-events route')

  // 缺口 4：通知历史。GET 读列表；POST {op:'clear'} 清空。同一 gateRequest 围栏。
  guarded({
    kind: 'exact',
    path: h.HISTORY_PATH,
    handler: (req, res) => {
      try {
        res.setHeader('content-type', 'application/json')
        if (req.method === 'GET') {
          const opts = h.historyQueryParams(req)
          res.statusCode = 200
          res.end(JSON.stringify({ enabled: h.HISTORY_ENABLED, items: h.historyStore.list(opts), readFailed: Boolean(h.historyStore.readFailed) }))
          return
        }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        void h.readJsonBody(req, 512).then(async (payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          let body
          try { body = JSON.parse(payload.text || '{}') } catch { res.statusCode = 400; res.end(); return }
          if (!body || body.op !== 'clear') { res.statusCode = 400; res.end(); return }
          // B4/F8：必须 await 并检查 clear() 的 Promise<boolean>——旧实现 void 后立刻回 items:[]，
          // 写失败时客户端以为已清空（persisted===false 分支永远到不了），随后 GET 旧记录复活。
          // 失败：clear 不修改内存项，回真实列表 + persisted:false；诊断只记条数，不含任何标题/会话 id。
          let cleared = false
          try { cleared = (await h.historyStore.clear()) === true } catch { cleared = false }
          if (cleared) {
            res.statusCode = 200
            res.end(JSON.stringify({ enabled: h.HISTORY_ENABLED, items: [], persisted: true }))
            return
          }
          const kept = h.historyStore.list()
          try { h.actionDiag('history clear failed: persisted=false kept=' + kept.length) } catch { /* ignore */ }
          res.statusCode = 200
          res.end(JSON.stringify({ enabled: h.HISTORY_ENABLED, items: kept, persisted: false }))
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: history route')

  // History v2：删除单条记录（按唯一 id 精确删除，串行原子写，失败如实返回 removed:false）。
  guarded({
    kind: 'exact',
    path: h.HISTORY_DELETE_PATH,
    handler: (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        const sendJson = (status, obj) => {
          res.statusCode = status
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(obj))
        }
        void h.readJsonBody(req, 2048).then(async (payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          let body
          try { body = JSON.parse(payload.text || '{}') } catch { sendJson(400, { ok: false, error: 'invalid-json' }); return }
          if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.id !== 'string' || body.id.length === 0) {
            sendJson(400, { ok: false, error: 'invalid-id' })
            return
          }
          let result = { removed: false, count: 0 }
          try {
            const r = await h.historyStore.remove(body.id)
            if (r && typeof r === 'object') {
              result = {
                removed: r.removed === true,
                count: Number.isFinite(r.count) ? Math.max(0, Math.floor(r.count)) : 0,
              }
            }
          } catch { result = { removed: false, count: h.historyStore.list().length } }
          sendJson(200, { ok: true, removed: result.removed, count: result.count })
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: history delete route')

  // History v2：导出过滤后的历史信封（白名单字段，零凭据/URL/密钥）。
  guarded({
    kind: 'exact',
    path: h.HISTORY_EXPORT_PATH,
    handler: (req, res) => {
      try {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        const opts = h.historyQueryParams(req)
        const envelope = h.historyStore.exportEntries(opts)
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, ...envelope }))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: history export route')

  // 缺口 3：client 轮询待跳转会话（一次性消费）。只放 sessionId，不放任何权限信息。
  guarded({
    kind: 'exact',
    path: h.NAVIGATE_PATH,
    handler: (req, res) => {
      try {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        const sid = Date.now() - h.pendingNavigation.at < 60000 ? h.pendingNavigation.sessionId : ''
        h.pendingNavigation.sessionId = ''
        h.pendingNavigation.at = 0
        res.end(JSON.stringify({ sessionId: sid }))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: navigate route')

  // TTS 语音列表：只从本机已安装语音读取，不联网。
  guarded({
    kind: 'exact',
    path: h.VOICES_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        if (h.runtimePlatform === 'darwin' && h.activeChannel === 'macos-native') {
          const mod = h.activeMacosNotify()
          if (typeof mod?.listMacosVoices === 'function') {
            let r = null
            try { r = await mod.listMacosVoices({ env: process.env }) } catch { r = null }
            if (r && r.ok === true) {
              const list = Array.isArray(r.voices) ? r.voices : []
              res.statusCode = 200
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify({ voices: list.map((v) => v.name), voicesMeta: list }))
              return
            }
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ voices: [], error: (r && r.error) || 'empty' }))
            return
          }
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ voices: [], error: 'unsupported-platform' }))
          return
        }
        if (h.runtimePlatform === 'linux' && h.activeChannel === 'linux-freedesktop') {
          const mod = h.activeLinuxNotify()
          if (typeof mod?.listLinuxVoices === 'function') {
            let r = null
            try { r = await mod.listLinuxVoices({ env: process.env }) } catch { r = null }
            if (r && r.ok === true) {
              const list = Array.isArray(r.voices) ? r.voices : []
              res.statusCode = 200
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify({ voices: list.map((v) => v.name), voicesMeta: list }))
              return
            }
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ voices: [], error: (r && r.error) || 'empty' }))
            return
          }
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ voices: [], error: 'unsupported-platform' }))
          return
        }
        // WS-2：非 win32/非 winrt 通道不 spawn PowerShell 枚举 Windows 语音。
        if (h.runtimePlatform !== 'win32' || h.activeChannel !== 'winrt') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ voices: [], error: 'unsupported-platform' }))
          return
        }
        void h.listInstalledVoicesWithCulture().then((installed) => {
          try {
            const payload = { voices: installed.map((v) => v.name) }
            // F12c：枚举失败/超时/退出码非 0/空列表仍 200 返回（fail-open），但带可判的 error 供界面提示。
            if (h.lastVoiceListError) payload.error = h.lastVoiceListError
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify(payload))
          } catch { /* ignore */ }
        }).catch(() => {
          try {
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ voices: [], error: 'exit-null' }))
          } catch { /* ignore */ }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: voices route')

  // 设置页渲染异常上报：白屏时从只读日志就能看到堆栈，不用用户开 DevTools。
  guarded({
    kind: 'exact',
    path: h.RENDER_ERROR_PATH,
    handler: (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        void h.readJsonBody(req, 4096).then((payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          try {
            const body = JSON.parse(payload.text || '{}')
            const msg = String(body.msg || '').replace(/[\r\n]+/g, ' ').slice(0, 2000)
            if (msg) {
              const now = Date.now()
              if (msg === h.lastRenderErrorMsg && now - h.lastRenderErrorAt < 60000) {
                h.renderErrorSuppressed++
              } else {
                const suffix = h.renderErrorSuppressed > 0 ? ' (同上错误此前 60s 内被去重 ' + h.renderErrorSuppressed + ' 次)' : ''
                appendFileSync(h.RENDER_ERROR_LOG, `[${new Date().toISOString()}] ${msg}${suffix}\n`, 'utf8')
                h.lastRenderErrorMsg = msg
                h.lastRenderErrorAt = now
                h.renderErrorSuppressed = 0
              }
            }
            res.statusCode = 200
            res.end('ok')
          } catch { res.statusCode = 400; res.end() }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: render-error route')

  // 诊断：client 半身上报关键节点；GET 读取（仅 DIAGNOSTICS 开启时注册）
  if (h.DIAGNOSTICS) guarded({
    kind: 'exact',
    path: h.DIAG_PATH,
    handler: (req, res) => {
      try {
        if (req.method === 'GET') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ lines: h.clientDiag, at: Date.now() }))
          return
        }
        if (req.method === 'POST') {
          void h.readJsonBody(req, 4096).then((payload) => {
            if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
            try {
              const b = JSON.parse(payload.text)
              h.clientDiag.push(String(b.msg || '').replace(/[\r\n]+/g, ' ').slice(0, 200))
              if (h.clientDiag.length > 50) h.clientDiag.shift()
              h.diag('CLIENT: ' + String(b.msg || '').slice(0, 200))
              res.statusCode = 200; res.end('ok')
            } catch { res.statusCode = 400; res.end() }
          })
          return
        }
        res.statusCode = 405; res.end()
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: diag route')


}
