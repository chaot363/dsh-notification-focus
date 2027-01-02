// origin: gemini/w080-w1b-routes | 2026-12-30 | Presence & real-time state routes (focus, state, snooze, idle, navigate, web-events)
import { th, LOCALES } from '../i18n.js'
import {
  FOCUS_FRESH_MS,
  aggregateMultiClientFocus,
  isQuietNow,
  isSnoozed,
  isTypeAllowed,
  monotonicNow,
} from '../gating-policy.js'
import { sliceUtf16Safe } from '../toast-text.js'

const CLIENT_ID_RE = /^[a-zA-Z0-9_-]{1,32}$/
const MAX_FOCUS_CLIENTS = 8

function evictFocusClientsIfNeeded(clientsMap, incomingClientId, nowMs, monoMs) {
  if (clientsMap.has(incomingClientId) || clientsMap.size < MAX_FOCUS_CLIENTS) return
  // First prune stale or clock-skewed entries
  for (const [cid, rec] of clientsMap) {
    const useMono = Number.isFinite(rec?.atMono) && rec.atMono > 0 && Number.isFinite(monoMs)
    const age = useMono ? (monoMs - rec.atMono) : (nowMs - Number(rec?.at || 0))
    if (!Number.isFinite(age) || age < 0 || age > FOCUS_FRESH_MS) {
      clientsMap.delete(cid)
    }
  }
  // If still at capacity, evict the oldest entry by timestamp
  while (clientsMap.size >= MAX_FOCUS_CLIENTS) {
    let oldestKey = null
    let oldestTs = Infinity
    for (const [cid, rec] of clientsMap) {
      const ts = Number.isFinite(rec?.at) ? rec.at : 0
      if (ts < oldestTs) {
        oldestTs = ts
        oldestKey = cid
      }
    }
    if (oldestKey === null) break
    clientsMap.delete(oldestKey)
  }
}

export function registerPresenceRoutes(shared) {
  const { h, guarded, safeJsonParse, configPost, sendInternalError, hasLiveBackground } = shared
  const focusClients = h.focusClients instanceof Map ? h.focusClients : new Map()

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
            const body = safeJsonParse(payload.text)
            const rawClientId = body && typeof body.clientId === 'string' ? body.clientId : ''
            const clientId = rawClientId && CLIENT_ID_RE.test(rawClientId) ? rawClientId : 'default'
            const clientAway = typeof body.away === 'boolean'
              ? body.away
              : (typeof body.focused === 'boolean' ? !body.focused : false)
            const clientFocused = !clientAway
            const rawSid = typeof body.sessionId === 'string'
              ? body.sessionId
              : (typeof body.viewingSessionId === 'string' ? body.viewingSessionId : '')
            const clientSid = rawSid && h.SESSION_ID_RE.test(rawSid) ? rawSid : undefined
            const nowMs = Date.now()
            const monoMs = monotonicNow()

            evictFocusClientsIfNeeded(focusClients, clientId, nowMs, monoMs)
            focusClients.set(clientId, {
              away: clientAway,
              focused: clientFocused,
              sessionId: clientSid,
              viewingSessionId: clientSid,
              at: nowMs,
              atMono: monoMs,
            })

            const agg = aggregateMultiClientFocus(focusClients, nowMs, {
              freshMs: FOCUS_FRESH_MS,
              monoNow: monoMs,
            })
            h.focusState = {
              away: agg.away,
              focused: agg.focused,
              sessionId: agg.activeSessionId !== undefined ? agg.activeSessionId : clientSid,
              // at 只作日志/展示；新鲜度只用单调 atMono（B7 ④，墙钟回拨免疫）
              at: nowMs,
              atMono: monoMs,
              clientCount: focusClients.size,
            }
            // 用户回到该会话并聚焦时，立即取消该会话的待处理重复提醒，并触发防抖 Toast 清理。
            if (!h.focusState.away && h.focusState.sessionId) {
              if (typeof h.cancelPendingRepeatsForSession === 'function') h.cancelPendingRepeatsForSession(h.focusState.sessionId)
              if (typeof h.scheduleFocusDismiss === 'function') h.scheduleFocusDismiss(h.focusState.sessionId)
            }
            // 修审计"漏报"：用户离开后补发此前因在场而挂起的审批 toast。
            if (h.focusState.away && h.suppressedApprovals.size > 0) {
              for (const [k, item] of h.suppressedApprovals) {
                // 只补 5 分钟内的、且仍未被裁决的
                if (Date.now() - item.at > 5 * 60 * 1000 || !h.pendingApprovals.has(k)) { h.suppressedApprovals.delete(k); continue }
                // 🔴 审计 #4：补发前必须再判一次总开关/静音。用户可能在这段时间里关掉了通知、
                //    或进了静音时段——原来这条路径直接 deliverTyped，会出现"我明明关了它还在弹"。
                //    免打扰会话/工作区/类型白名单同样重判：不然会为一条投递必被丢弃的审批签发令牌。
                if (!h.enabled || isQuietNow(Date.now(), h.QUIET_START, h.QUIET_END, h.QUIET_DAYS) || isSnoozed(Date.now(), h.snoozeUntil)
                  || (typeof item.sid === 'string' && (typeof h.isSessionOrWorkspaceMuted === 'function' ? h.isSessionOrWorkspaceMuted(item.sid) : (Array.isArray(h.MUTED_SESSIONS) && h.MUTED_SESSIONS.includes(item.sid))))
                  || (typeof item.sid === 'string' && typeof h.resolveWorkspaceRuleForSession === 'function' && h.resolveWorkspaceRuleForSession(item.sid) === 'muted')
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
                if (typeof h.schedulePendingRepeat === 'function') {
                  h.schedulePendingRepeat({ key: k, kind: 'approval', sid: item.sid, formatted: item.formatted })
                }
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
        void h.readJsonBody(req, 2048).then((payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          let body
          try {
            body = safeJsonParse(payload.text)
          } catch { res.statusCode = 400; res.end(); return }
          const raw = body && typeof body === 'object' ? body.minutes : undefined
          let minutes
          if (typeof raw === 'number') {
            minutes = raw
          } else if (typeof raw === 'string' && /^\d+$/.test(raw)) {
            minutes = Number(raw)
          } else {
            res.statusCode = 400; res.end(); return
          }
          if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) { res.statusCode = 400; res.end(); return }
          void configPost(async () => {
            try {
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
            } catch (e) {
              sendInternalError(res, 'snooze POST', e)
            }
          })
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
            const body = safeJsonParse(payload.text)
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
            void (async () => {
              try {
                const backgroundActive = sid ? await hasLiveBackground(sid) : false
                if (h.applyDisposed) return
                const gate = h.idleEnabled && h.shouldDeliverIdle()
                // 0.7.4：静音时段仅放行远端 Webhook 时，本机空闲提醒仍不弹，但允许消费令牌外发 Webhook。
                const quietLocalOnly = !gate && typeof h.shouldDeliverQuietWebhookIdle === 'function' && h.shouldDeliverQuietWebhookIdle()
                h.idleDiag('gate=' + gate + ' quietLocalOnly=' + quietLocalOnly + ' snapshot=' + JSON.stringify(h.idleTracker.snapshot()))
                const fired = h.idleTracker.evaluate(backgroundActive, gate || quietLocalOnly)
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
                  ...(quietLocalOnly ? { quietLocalOnly: true, quietActive: true } : {}),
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
}
