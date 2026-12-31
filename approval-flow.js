// origin: deepseek-v4.1-flash/w073-w2b-host | 2026-12-27T00:00:00+08:00 | 0.7.3 Wave 2B Host approval flow module: waiters, tokens, pendingApprovals, lazy toast actions, waterfall interception, Linux L8 actions
import { randomUUID } from 'node:crypto'
import { watchFile, unwatchFile, readFileSync, unlinkSync, lstatSync } from 'node:fs'
import { th, LOCALES } from './i18n.js'
import { isQuietNow, isSnoozed, isFocusSuppressed, isTypeAllowed, isFocusFresh, shouldNotifyNow, monotonicNow } from './gating-policy.js'
import { sliceUtf16Safe } from './toast-text.js'
import { actionFilePath, parseActionFile, validateAction, resolveActionTempDir } from './pause-actions.js'
import { APPROVE_OP, APPROVE_TOKEN_TTL_MS, validateRejectAction, validateApproveAction, buildDecisionActionXml, buildFocusActionXml } from './approval-actions.js'

// 旧实现是 Map<裸 callId, [resolve]>：两会话恰好同 callId 时，两条审批共享同一个数组，
// A 的按钮点击 shift() 到 B 的 resolve，把 B 的审批兑现掉（沙箱实测 pA=PENDING pB=RESOLVED）。
// 现在每个 waiter 是独立对象 { resolve, owner(askedId), done }：
//   - 数组永不在键之间共享；同一 waiter 最多被 callId 池和它的 askedId 索引到；
//   - answerer 先到时进 callId 池（owner=null）；approval/asked 到达时 FIFO 认领一个并记 owner；
//   - 点击/测试钩子只兑现 owner 匹配（或尚未认领）的 waiter，绝不跨审批兑现。
export const newWaiter = (resolve, owner) => ({ resolve, owner: owner || null, done: false })
export const pushWaiter = (map, key, resolve, owner = null) => {
  let arr = map.get(key)
  if (!Array.isArray(arr)) { arr = []; map.set(key, arr) }
  const waiter = newWaiter(resolve, owner)
  arr.push(waiter)
  return waiter
}
export const unclaimedWaiters = (map, key) => {
  const arr = map.get(key)
  if (!Array.isArray(arr)) return []
  return arr.filter((w) => w && !w.done && !w.owner)
}
// answerer-first：callId 池里恰好只有一个未认领 waiter 时才关联到 askedId（只挂对象，不共享数组）。
// 多个未认领时无法判断哪个属于本条审批（answerer 与 asked 之间没有共享身份字段），
// 宁可放弃兑现（按钮静默无效、应用内卡片仍可裁决），也绝不按 FIFO 把 A 的 asked 认领到 B 的 waiter
// ——否则 A 的点击会兑现 B 的 waterfall（round3 P1-1）。
export const claimWaiter = (map, poolKey, askedId) => {
  const unclaimed = unclaimedWaiters(map, poolKey)
  const waiter = unclaimed.length === 1 ? unclaimed[0] : null
  if (waiter) {
    waiter.owner = askedId
    let own = map.get(askedId)
    if (!Array.isArray(own)) { own = []; map.set(askedId, own) }
    if (!own.includes(waiter)) own.push(waiter)
  } else if (!map.has(askedId)) {
    map.set(askedId, [])
  }
  return waiter
}
// 兑现：优先取 owner 就是本次点击 askedId 的 waiter；别的审批的 waiter 原样保留。
// 未认领的 waiter 只有在整个数组里唯一时才可取：多个未认领时无法证明它是谁的，
// 宁可这次点击无效（fail-closed），也绝不把另一个同 callId 审批兑现掉。
export const takeWaiter = (map, key, clickedAskedId) => {
  const arr = map.get(key)
  if (!Array.isArray(arr)) return null
  for (let i = 0; i < arr.length; i++) {
    const w = arr[i]
    if (!w || w.done || w.owner !== clickedAskedId) continue
    w.done = true
    arr.splice(i, 1)
    return w
  }
  const unclaimed = arr.filter((w) => w && !w.done && !w.owner)
  if (unclaimed.length !== 1) return null
  const w = unclaimed[0]
  w.done = true
  arr.splice(arr.indexOf(w), 1)
  return w
}
// 裁决/卸载：只清掉属于该 askedId 的 waiter，同 callId 的其它审批不受影响。
export const dropWaitersOwnedBy = (map, askedId) => {
  for (const [key, arr] of map) {
    if (!Array.isArray(arr)) continue
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i] && arr[i].owner === askedId) arr.splice(i, 1)
    }
    if (arr.length === 0 && key !== askedId) map.delete(key)
  }
  map.delete(askedId)
}
// 精确摘除某一个 waiter（按对象 identity），不碰同键的其它审批。
// 用于 approval/request 的 finally：race 结算后本次推入的 waiter 必须立刻离场，
// 否则会留在池里被后续点击兑现（迟到点击收错卡）或挡住同 callId 的认领。
export const removeWaiter = (map, key, waiter) => {
  const arr = map.get(key)
  if (!Array.isArray(arr) || !waiter) return
  const i = arr.indexOf(waiter)
  if (i >= 0) arr.splice(i, 1)
  if (arr.length === 0 && map.get(key) === arr) map.delete(key)
}
// 让 waiter 彻底退役：先置 done（即使还挂在别的数组里也不会被 takeWaiter 兑现），
// 再从它登记时的键和后来认领到的 owner 键两处摘除（claimWaiter 会把同一对象挂进 askedId 池）。
export const retireWaiter = (map, key, waiter) => {
  if (!waiter) return
  waiter.done = true
  removeWaiter(map, key, waiter)
  if (typeof waiter.owner === 'string' && waiter.owner && waiter.owner !== key) {
    removeWaiter(map, waiter.owner, waiter)
  }
}
// 同会话 askedId 变更：旧 askedId 的 waiter 转给新 askedId（旧令牌已吊销，旧 toast 点不动）。
export const reassignWaiters = (map, fromId, toId) => {
  const own = map.get(fromId)
  if (Array.isArray(own)) {
    let target = map.get(toId)
    if (!Array.isArray(target)) { target = []; map.set(toId, target) }
    for (const w of own) {
      if (!w || w.done) continue
      w.owner = toId
      if (!target.includes(w)) target.push(w)
    }
  }
  map.delete(fromId)
}
// 毒化回填：丢弃该 pending 自己的（含未认领池）waiter，但保留别的 live askedId 的。
// keepUnclaimed（round3 P2-3）：同裸 callId 还有别的 live pending 时，未认领 waiter
// 可能属于对方——保留不删。安全性：认领要求未认领恰好 1 个，多留一个只会让双方都
// fail-closed（按钮失效），绝不会跨审批兑现；删掉则对方的 waiter 直接变死票。
export const dropPoisonedWaiters = (map, key, poisonOwners, keepUnclaimed = false) => {
  const arr = map.get(key)
  if (!Array.isArray(arr)) return
  for (let i = arr.length - 1; i >= 0; i--) {
    const w = arr[i]
    if (!w) { arr.splice(i, 1); continue }
    if (w.owner && !poisonOwners.includes(w.owner)) continue
    if (!w.owner && keepUnclaimed) continue
    w.done = true
    arr.splice(i, 1)
  }
  if (arr.length === 0) map.delete(key)
}



const MAX_APPROVAL_RESPONSE_MS = 86400000

/**
 * Compute clamped local approval response latency in milliseconds (0..86400000).
 * Prefers monotonic delta when atMono is recorded and no explicit wall-clock `now` override is supplied.
 */
export function computeApprovalResponseMs(pending, opts = {}) {
  if (!pending || typeof pending !== 'object') return 0
  const o = opts && typeof opts === 'object' ? opts : {}
  const hasExplicitNowMono = o.nowMono !== undefined && o.nowMono !== null
  const hasExplicitNow = o.now !== undefined && o.now !== null
  let rawDelta = 0
  if (hasExplicitNowMono && Number.isFinite(Number(pending.atMono)) && Number.isFinite(Number(o.nowMono))) {
    rawDelta = Number(o.nowMono) - Number(pending.atMono)
  } else if (hasExplicitNow && Number.isFinite(Number(pending.at)) && Number.isFinite(Number(o.now))) {
    rawDelta = Number(o.now) - Number(pending.at)
  } else if (Number.isFinite(Number(pending.atMono))) {
    rawDelta = monotonicNow() - Number(pending.atMono)
  } else if (Number.isFinite(Number(pending.at))) {
    rawDelta = Date.now() - Number(pending.at)
  }
  if (!Number.isFinite(rawDelta)) return 0
  return Math.max(0, Math.min(MAX_APPROVAL_RESPONSE_MS, Math.round(rawDelta)))
}

export function createPendingRepeatController(host) {
  const h = host
  const REPEAT_PENDING_MAX = 3
  const pendingRepeats = new Map() // key -> { key, kind, sid, formatted, count, escalatedWebhook, timer }

  function cancelPendingRepeat(key) {
    if (typeof key !== 'string' || !key) return
    const entry = pendingRepeats.get(key)
    if (!entry) return
    if (entry.timer) {
      try { clearTimeout(entry.timer) } catch { /* ignore */ }
      entry.timer = null
    }
    pendingRepeats.delete(key)
  }

  function cancelPendingRepeatsForSession(sid) {
    if (typeof sid !== 'string' || !sid) return
    for (const [k, entry] of [...pendingRepeats]) {
      if (entry && entry.sid === sid) cancelPendingRepeat(k)
    }
  }

  function cancelNeedsInputRepeat(sid, callId) {
    if (typeof sid !== 'string' || !sid) return
    const prefix = 'needs-input:' + sid + ':'
    if (typeof callId === 'string' && callId) {
      cancelPendingRepeat(prefix + callId)
      return
    }
    for (const k of [...pendingRepeats.keys()]) {
      if (k.startsWith(prefix)) cancelPendingRepeat(k)
    }
  }

  function clearAllPendingRepeats() {
    for (const k of [...pendingRepeats.keys()]) cancelPendingRepeat(k)
  }

  function schedulePendingRepeat({ key, kind, sid, formatted }) {
    if (typeof key !== 'string' || !key) return
    if (kind !== 'approval' && kind !== 'needs-input') return
    cancelPendingRepeat(key)
    if (h.applyDisposed || !h.enabled || h.REPEAT_PENDING_SEC <= 0) return
    const entry = {
      key,
      kind,
      sid: typeof sid === 'string' ? sid : '',
      formatted: formatted && typeof formatted === 'object' ? { ...formatted } : { kind, title: 'DSH', subtitle: '', body: '' },
      count: 0,
      escalatedWebhook: false,
      timer: null,
    }
    pendingRepeats.set(key, entry)
    const arm = () => {
      if (h.applyDisposed || pendingRepeats.get(key) !== entry || h.REPEAT_PENDING_SEC <= 0) {
        cancelPendingRepeat(key)
        return
      }
      const delayMs = Math.max(1, Number(h.REPEAT_PENDING_SEC)) * 1000
      const t = setTimeout(() => {
        entry.timer = null
        if (h.applyDisposed || pendingRepeats.get(key) !== entry) return
        if (entry.kind === 'approval' && !h.pendingApprovals.has(entry.key)) {
          cancelPendingRepeat(key)
          return
        }
        if (!h.enabled || h.REPEAT_PENDING_SEC <= 0) {
          cancelPendingRepeat(key)
          return
        }
        const now = Date.now()
        const mono = monotonicNow()
        const quietActive = isQuietNow(now, h.QUIET_START, h.QUIET_END, h.QUIET_DAYS)
        if (quietActive || isSnoozed(now, h.snoozeUntil) || h.isSessionOrWorkspaceMuted(entry.sid)) {
          cancelPendingRepeat(key)
          return
        }
        // 用户已回到该会话并聚焦时立即取消重复提醒
        if (!shouldNotifyNow(now, h.focusState, false, 0, false, entry.sid, mono)) {
          cancelPendingRepeat(key)
          return
        }
        entry.count += 1
        const hint = th(h.effectiveLanguage, 'host.pending.repeatHint', { n: entry.count, max: REPEAT_PENDING_MAX })
        const baseBody = String(entry.formatted.body || '')
        const repeatBody = baseBody ? (baseBody + ' · ' + hint) : hint
        const repeatFormatted = {
          ...entry.formatted,
          body: sliceUtf16Safe(repeatBody, 180),
          webhookBody: hint,
        }
        const isUserAway = !isFocusFresh(now, h.focusState, mono) || h.focusState.away === true || h.focusState.sessionId !== entry.sid
        const shouldEscalate = Boolean(
          h.ESCALATE_PENDING_TO_WEBHOOK === true
          && entry.count === 1
          && !entry.escalatedWebhook
          && isUserAway
          && h.WEBHOOK_ENABLED
          && typeof h.WEBHOOK_URL === 'string' && h.WEBHOOK_URL.trim() !== '',
        )
        if (shouldEscalate) entry.escalatedWebhook = true
        // 仅导航提醒：绝不签发 approve/reject 令牌，绝不附带 actionsXml/approvalActions，绝不调 ctx.approval.*
        void h.deliveryApi.deliverTyped(repeatFormatted, {
          sessionId: entry.sid,
          skipWebhook: !shouldEscalate,
          escalationAwayOverride: shouldEscalate,
          quietActive: false,
        })
        if (entry.count < REPEAT_PENDING_MAX) arm()
        else cancelPendingRepeat(key)
      }, delayMs)
      try { if (t && typeof t.unref === 'function') t.unref() } catch { /* ignore */ }
      entry.timer = t
    }
    arm()
  }

  return {
    pendingRepeats,
    schedulePendingRepeat,
    cancelPendingRepeat,
    cancelPendingRepeatsForSession,
    cancelNeedsInputRepeat,
    clearAllPendingRepeats,
  }
}

export function createApprovalFlow(host) {
  const h = host
// B2：按"本会话精确键 → 未知会话键（answerer 先到）→ toolName 兜底"顺序查找 pending 键。
// 只匹配本会话或未知会话，绝不跨会话抓别人的 pending。
function findPendingApprovalKey(sessionId, callId, toolName) {
  const sid = typeof sessionId === 'string' ? sessionId : ''
  const bases = []
  if (typeof callId === 'string' && callId) bases.push(callId)
  if (typeof toolName === 'string' && toolName) bases.push(toolName)
  for (const base of bases) {
    const exact = h.toolArgsKey(sid, base)
    if (h.pendingApprovals.has(exact)) return exact
    if (sid) {
      const unknown = h.toolArgsKey('', base)
      if (h.pendingApprovals.has(unknown)) return unknown
    }
  }
  return undefined
}



const parseApproveActionFile = (raw) => {
    try {
      if (typeof raw !== 'string' || raw.length > 2048) return null
      const obj = JSON.parse(raw)
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
      return {
        op: obj.op, token: obj.token, key: obj.key,
        callId: obj.callId, sessionId: obj.sessionId,
        toolName: obj.toolName, argsHash: obj.argsHash,
      }
    } catch { return null }
  }
  // 点击按钮带的是 askedId，但 answerer 可能先用 callId 登记 waiter（先到的是 waterfall，
  // 后到的才是 approval/asked）。两种键都要能找到同一个 waiter 数组。
  // F1：只把"能兑现给该 askedId"的 waiter 当作命中（owner 为空或就是它），
  // 绝不把同 callId 池里别的审批的 waiter 交给这次点击。
  // 与 takeWaiter 同口径：owner 匹配，或"整池唯一未认领"（多个未认领 = 无法归属，不算可兑现）。
  const hasDeliverableWaiter = (arr, askedId) => {
    if (!Array.isArray(arr)) return false
    let unclaimed = 0
    for (const w of arr) {
      if (!w || w.done) continue
      if (w.owner === askedId) return true
      if (!w.owner) unclaimed++
    }
    return unclaimed === 1
  }
  const waiterKeyFor = (askedId, map) => {
    if (hasDeliverableWaiter(map.get(askedId), askedId)) return askedId
    for (const p of h.pendingApprovals.values()) {
      if (p.askedId !== askedId) continue
      // B2：pending 键已是复合键，waiter 仍按裸 callId/toolName 登记——不能拿复合键去查。
      for (const wk of [p.callId, p.key]) {
        if (typeof wk === 'string' && wk && hasDeliverableWaiter(map.get(wk), askedId)) return wk
      }
    }
    return askedId
  }
  // 按 askedId 线性反查 pending（pending 键是复合键，只能扫值）
  const findPendingByAskedId = (asked) => {
    if (typeof asked !== 'string' || !asked) return null
    for (const p of h.pendingApprovals.values()) {
      if (p && p.askedId === asked) return p
    }
    return null
  }
  // 退化为「跳回该会话」（死角审查 P3-2/P3-3）：令牌过期或 waiter 不可达时
  // 至少让人看见卡片还在等确认——绝不产生授权。无目标会话则静默。
  const queueNavigationForAsked = (asked, why) => {
    try {
      const rec = findPendingByAskedId(asked)
      const targetSid = rec && typeof rec.sessionId === 'string' ? rec.sessionId : ''
      if (!targetSid) return
      h.pendingNavigation.sessionId = targetSid
      h.pendingNavigation.at = Date.now()
      h.actionDiag(why + ' -> navigation queued: session=' + targetSid.slice(0, 24))
    } catch { /* ignore */ }
  }
  // 统一清理一条审批的 waiter + 令牌（死角审查 P3-1）：decided / 子代理 asked /
  // 会话销毁共用。owned waiter 按 askedId 删；裸键池仅在无别的 live pending
  // 共享时删（防同 callId 并发误删）。
  const cleanupApprovalWaitersFor = (askedId, bareKeys) => {
    if (typeof askedId === 'string' && askedId) {
      if (h.rejectWaiters) dropWaitersOwnedBy(h.rejectWaiters, askedId)
      if (h.approveWaiters) dropWaitersOwnedBy(h.approveWaiters, askedId)
      try { h.rejectStore?.revokeKey(askedId) } catch { /* ignore */ }
      try { h.approveStore?.revokeKey(askedId) } catch { /* ignore */ }
    }
    for (const wk of bareKeys || []) {
      if (typeof wk !== 'string' || !wk) continue
      let shared = false
      for (const q of h.pendingApprovals.values()) {
        if (q && (q.callId === wk || q.key === wk)) { shared = true; break }
      }
      if (shared) continue
      if (h.rejectWaiters) h.rejectWaiters.delete(wk)
      if (h.approveWaiters) h.approveWaiters.delete(wk)
    }
  }
  // pendingApprovals 的 TTL/容量护栏（Host 加固）：一条审批挂 30 分钟后拒绝票也过期了，
  // 再留着只会让 /state 与 waiter 池无限增长。剪枝时连带清理 suppressed/参数捕获/令牌/waiter，
  // 与 approval/decided、session/disposed 的清理口径一致。
  const PENDING_APPROVAL_TTL_MS = 35 * 60 * 1000
  const PENDING_APPROVAL_CAP = 512
  const dropPendingApproval = (key, p) => {
    h.pendingApprovals.delete(key)
    if (h.suppressedApprovals) h.suppressedApprovals.delete(key)
    if (typeof h.cancelPendingRepeat === 'function') h.cancelPendingRepeat(key)
    if (typeof p?.askedId === 'string' && p.askedId && h.pendingToolArgsCapture) h.pendingToolArgsCapture.delete(p.askedId)
    cleanupApprovalWaitersFor(p?.askedId, [p?.callId, p?.key])
  }
  // Settle a pending approval on approval/decided: compute clamped local responseMs,
  // clean up pending state, fire toast dismissal hook (fire-and-forget), and record timing.
  const settlePending = (target, opts = {}) => {
    let matchedKey = null
    let pending = null
    let lookupId = ''
    let lookupKey = ''
    if (typeof target === 'string' && target) {
      if (h.pendingApprovals.has(target)) {
        matchedKey = target
        pending = h.pendingApprovals.get(target)
      } else {
        lookupId = target
        lookupKey = target
      }
    } else if (target && typeof target === 'object') {
      const data = target.data && typeof target.data === 'object' ? target.data : target
      if (typeof data.id === 'string' && data.id) lookupId = data.id
      else if (typeof data.askedId === 'string' && data.askedId) lookupId = data.askedId
      if (typeof data.key === 'string' && data.key) lookupKey = data.key
    }
    if (!pending && lookupId) {
      for (const [k, p] of h.pendingApprovals) {
        if (p && p.askedId === lookupId) {
          matchedKey = k
          pending = p
          break
        }
      }
    }
    if (!pending && lookupKey) {
      const resolved = resolvePendingKey(lookupKey)
      if (h.pendingApprovals.has(resolved)) {
        matchedKey = resolved
        pending = h.pendingApprovals.get(resolved)
      }
    }
    if (!pending || matchedKey === null) {
      return { settled: false, key: null, pending: null, responseMs: null }
    }
    const responseMs = computeApprovalResponseMs(pending, opts)
    dropPendingApproval(matchedKey, pending)
    try {
      const dismissHook = typeof h.dismissToastForApproval === 'function'
        ? h.dismissToastForApproval
        : (typeof h.onApprovalDecidedDismiss === 'function' ? h.onApprovalDecidedDismiss : null)
      if (dismissHook) {
        const res = dismissHook(matchedKey, pending)
        if (res && typeof res.catch === 'function') res.catch(() => {})
      }
    } catch { /* fail-open */ }
    try {
      const payload = {
        key: matchedKey,
        sessionId: typeof pending.sessionId === 'string' ? pending.sessionId : '',
        responseMs,
      }
      if (typeof h.recordApprovalResponseMs === 'function') {
        const res = h.recordApprovalResponseMs(payload)
        if (res && typeof res.catch === 'function') res.catch(() => {})
      } else if (h.historyStore && typeof h.historyStore.updateResponseMs === 'function') {
        const res = h.historyStore.updateResponseMs(payload)
        if (res && typeof res.catch === 'function') res.catch(() => {})
      }
    } catch { /* fail-open */ }
    return { settled: true, key: matchedKey, pending, responseMs }
  }
  const handleApprovalDecided = (eventOrId, opts = {}) => settlePending(eventOrId, opts)
  const prunePendingApprovals = (now = Date.now()) => {
    for (const [key, p] of [...h.pendingApprovals]) {
      const at = Number(p && p.at)
      // 未来时间戳（时钟回拨）不删：它可能真是刚写入的；TTL 用负差判定会立刻误删。
      if (Number.isFinite(at) && now >= at && now - at < PENDING_APPROVAL_TTL_MS) continue
      dropPendingApproval(key, p)
    }
    while (h.pendingApprovals.size > PENDING_APPROVAL_CAP) {
      const oldest = h.pendingApprovals.keys().next().value
      if (oldest === undefined) break
      dropPendingApproval(oldest, h.pendingApprovals.get(oldest))
    }
  }
  
// Linux L8 安全审批动作：与文件动作通道同一套 peek→consume 一次性令牌/binding 校验与
  // waterfall 兑现管线；绝不调用 ctx.approval.decide/request。
  const handleLinuxApprovalAction = ({ id, actionKey, action, meta } = {}) => {
    try {
      if (!h.APPROVAL_BUTTONS || !action || typeof action !== 'object') return false
      const op = typeof action.op === 'string' ? action.op : ''
      if (actionKey === 'open' && (op === 'open' || op === 'open-approval')) {
        const sid = meta && typeof meta.sessionId === 'string' ? meta.sessionId : ''
        if (sid && h.SESSION_ID_RE.test(sid)) {
          h.pendingNavigation.sessionId = sid
          h.pendingNavigation.at = Date.now()
          h.recordClickAction('linux-approval-open')
          h.actionDiag('linux approval open -> queued navigation id=' + id)
        }
        return true
      }
      if (actionKey === 'reject' && op === 'reject') {
        const peeked = validateRejectAction(action, { store: h.rejectStore, peekOnly: true })
        let verdict = peeked
        let wKey = peeked.ok ? waiterKeyFor(peeked.key, h.rejectWaiters) : peeked.key
        if (peeked.ok && hasDeliverableWaiter(h.rejectWaiters.get(wKey), peeked.key)) {
          verdict = validateRejectAction(action, { store: h.rejectStore })
          wKey = waiterKeyFor(verdict.key, h.rejectWaiters)
        }
        const waiters = h.rejectWaiters.get(wKey)
        const pending = Array.isArray(waiters)
          ? waiters.filter((w) => w && !w.done && (!w.owner || w.owner === verdict.key)).length
          : 0
        const waiter = verdict.ok ? takeWaiter(h.rejectWaiters, wKey, verdict.key) : null
        if (verdict.ok && waiter) {
          try { waiter.resolve('rejected') } catch { /* ignore */ }
          if (!h.rejectWaiters.get(wKey)?.length) h.rejectWaiters.delete(wKey)
          h.actionDiag(`reject delivered (linux): asked=${String(verdict.key).slice(0, 24)} waiters=${pending}`)
          h.recordClickAction('reject-delivered')
        } else {
          h.actionDiag(`reject dropped (linux): verdict=${verdict.ok ? 'ok' : verdict.reason} waiters=${pending}`)
          if (!verdict.ok && verdict.reason === 'token-invalid') queueNavigationForAsked(action.key, 'reject expired (linux)')
          else if (peeked.ok && !waiter) queueNavigationForAsked(peeked.key, 'reject waiter unavailable (linux)')
          h.recordClickAction('reject-dropped')
        }
        return true
      }
      if (actionKey === 'approve' && op === APPROVE_OP && h.APPROVAL_BUTTONS && h.APPROVE_ENABLED) {
        const peekedA = validateApproveAction(action, { store: h.approveStore, peekOnly: true })
        let verdict = peekedA
        let wKey = peekedA.ok ? waiterKeyFor(peekedA.key, h.approveWaiters) : peekedA.key
        if (peekedA.ok && hasDeliverableWaiter(h.approveWaiters.get(wKey), peekedA.key)) {
          verdict = validateApproveAction(action, { store: h.approveStore })
          wKey = waiterKeyFor(verdict.key, h.approveWaiters)
        }
        const waiters = h.approveWaiters.get(wKey)
        const pending = Array.isArray(waiters)
          ? waiters.filter((w) => w && !w.done && (!w.owner || w.owner === verdict.key)).length
          : 0
        const waiter = verdict.ok ? takeWaiter(h.approveWaiters, wKey, verdict.key) : null
        if (verdict.ok && waiter) {
          try { waiter.resolve('allowed-once') } catch { /* ignore */ }
          if (!h.approveWaiters.get(wKey)?.length) h.approveWaiters.delete(wKey)
          h.actionDiag(`approve delivered (linux): asked=${String(verdict.key).slice(0, 24)} waiters=${pending}`)
          h.recordClickAction('approve-delivered')
        } else {
          h.actionDiag(`approve dropped (linux): verdict=${verdict.ok ? 'ok' : verdict.reason} waiters=${pending}`)
          if (!verdict.ok && verdict.reason === 'token-invalid') queueNavigationForAsked(action.key, 'approve expired (linux)')
          else if (peekedA.ok && !waiter) queueNavigationForAsked(peekedA.key, 'approve waiter unavailable (linux)')
          h.recordClickAction('approve-dropped')
        }
        return true
      }
    } catch { /* fail-open */ }
    return false
  }

  // B2：pending 键是复合键；兼容裸 callId/toolName 入参（旧测试钩子/旧调用），优先未知会话键。
  const resolvePendingKey = (key) => {
    if (h.pendingApprovals.has(key)) return key
    if (typeof key !== 'string' || !key) return key
    const unknownKey = h.toolArgsKey('', key)
    if (h.pendingApprovals.has(unknownKey)) return unknownKey
    for (const [k, p] of h.pendingApprovals) {
      if (p.callId === key || p.key === key) return k
    }
    return key
  }
  // 审批 toast 的按钮/回跳参数统一构造。批准令牌只有在拿到 tool/call 参数时才签发；
  // 参数缺失就 fail-closed 不出批准按钮（绝不盲批）。
  const buildApprovalToast = (pendingKey) => {
    const p = h.pendingApprovals.get(resolvePendingKey(pendingKey)) || {}
    // P3-5：按钮/预览前缀按 pending 记录的语言快照取词（缺省回退当前生效语言）
    const loc = typeof p.locale === 'string' && LOCALES.includes(p.locale) ? p.locale : h.effectiveLanguage
    const askedId = p.askedId
    const sid = p.sessionId
    // B2：callId 从记录取（复合键不可读）；记录缺失时退回裸键入参，工具名兜底键沿用旧行为。
    const rawCallId = typeof p.callId === 'string' && p.callId
      ? p.callId
      : (typeof p.key === 'string' && p.key ? p.key : (typeof pendingKey === 'string' ? pendingKey : ''))
    const callId = /^[A-Za-z0-9_.:-]{1,200}$/.test(rawCallId) ? rawCallId : ''
    let argsRec = callId ? h.peekToolArgs(sid, callId) : null
    // answerer 先到时 pending 还没有 sessionId，复合键查不到：仅在会话未知时按 callId 线性回退（旧行为）
    if (!argsRec && callId && !sid) {
      // 死角审查 P3-8：会话未知时扫到的同 callId 记录多于一条就放弃预览
      //（grace=0+双会话同 callId 时会显示别会话的命令串；只影响预览、不授信，
      // 绑定因 sid 非字符串本就被排除）。恰好一条才沿用旧回退行为。
      const scanned = []
      for (const [k, rec] of h.toolArgs) {
        try {
          const parts = JSON.parse(k)
          if (Array.isArray(parts) && parts[1] === callId) scanned.push(rec)
        } catch { /* ignore malformed key */ }
      }
      if (scanned.length === 1) argsRec = scanned[0]
    }
    const toolName = String(p.toolName || '')
    // PTC 范围仅：origin=ptc 记录，或直连 toolName=run_code 的外层；其余直连逐字沿用旧路径。
    // D7 外层名校验口径：pending 是 run_code 的直连记录也纳入本范围判名（记录名≠pending 名时撤预览，见下）
    const isOuterPending = !!(argsRec && argsRec.origin === 'direct' && toolName === 'run_code')
    const isOuterRecord = !!(argsRec && argsRec.origin === 'direct' && argsRec.toolName === 'run_code')
    const inPtcScope = !!(argsRec && (argsRec.origin === 'ptc' || isOuterRecord || isOuterPending))
    let preview = ''
    let previewPrefix = th(loc, 'host.approval.previewExec')
    let approveWithdrawn = false
    if (argsRec && inPtcScope) {
      // name 等值校验：ptc origin、D7 直连 pending=run_code 外层，或 R1 反方向直连 record=run_code 外层（且 pending 名非空），且 record 工具名非空时启用：不等→无 preview 无 binding，只拒绝/聚焦
      const nameMismatch = !!argsRec.toolName && argsRec.toolName !== toolName
        && (argsRec.origin === 'ptc' || isOuterPending || (isOuterRecord && !!toolName))
      if (nameMismatch) {
        approveWithdrawn = true
      } else {
        const outer = isOuterRecord || isOuterPending
        previewPrefix = outer ? th(loc, 'host.approval.previewProgram') : th(loc, 'host.approval.previewExec')
        preview = h.ptcPreview(argsRec, outer)
      }
    } else {
      preview = argsRec ? h.commandPreview(argsRec.raw) : ''
    }
    // 🔴 看不到实际命令就不签发批准令牌、不显示批准按钮（防止盲批）
    const binding = (preview && argsRec && !approveWithdrawn && typeof askedId === 'string' && typeof sid === 'string'
      && /^[A-Za-z0-9_.-]{1,80}$/.test(toolName) && /^[a-f0-9]{16}$/.test(argsRec.hash))
      ? { callId, sessionId: sid, toolName, argsHash: argsRec.hash }
      : null
    let token = ''
    let approveToken = ''
    // 死角审查 P2-2：没有可兑现 waiter 就不签票不出按钮。asked 事件不带 callId（或请求侧
    // 不带）时 answerer 根本没建 waiter，旧逻辑照样签拒绝票——按钮点了必死、票还被烧。
    // waiter 可能在 askedId / 裸 callId / 工具名兜底键任一池里（认领语义与 hasDeliverableWaiter 同口径）。
    const waiterRestorable = (map) => typeof askedId === 'string' && (
      hasDeliverableWaiter(map.get(askedId), askedId)
      || (!!callId && hasDeliverableWaiter(map.get(callId), askedId))
      || (typeof p.key === 'string' && p.key !== callId && hasDeliverableWaiter(map.get(p.key), askedId)))
    // 有真实 callId（记录里 p.callId，非工具名兜底键推导的 callId）：answerer 按它建 waiter
    // 或将来在 waterfall 里建（asked 先到的时序），peek-then-consume 已保证不可兑现时不烧票。
    // 完全没有 callId 身份时 answerer 根本不会建 waiter——那才是必死的按钮，必须不出。
    const hasRealCallId = typeof p.callId === 'string' && p.callId.length > 0
    if (h.APPROVAL_BUTTONS && typeof askedId === 'string') {
      if (waiterRestorable(h.rejectWaiters) || hasRealCallId) {
        token = h.rejectStore.issue(askedId, h.REJECT_TOKEN_TTL_MS)
      } else {
        h.diag('approval toast: no deliverable veto waiter and no callId, decision buttons withheld asked=' + String(askedId).slice(0, 8))
      }
      // 🔴 高级开关默认关：没打开就绝不签发批准令牌，toast 上不会出现批准按钮。
      if (binding && h.APPROVE_ENABLED && (waiterRestorable(h.approveWaiters) || hasRealCallId)) approveToken = h.approveStore.issue(askedId, APPROVE_TOKEN_TTL_MS, binding)
    }
    let actionsXml = token
      ? buildDecisionActionXml({ askedId, token, approveToken, binding, locale: loc })
      : (h.APPROVAL_BUTTONS ? buildFocusActionXml({ locale: loc }) : '')
    if (actionsXml && h.currentActionInstanceId) {
      actionsXml = h.appendIidToActionsXml(actionsXml, h.currentActionInstanceId)
    }
    let launch = 'dsh://open'
    if (h.CLICK_ENABLED && typeof sid === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(sid)) {
      const navToken = h.navVerifier.issue()
      if (navToken) {
        launch = h.appendIidToActionUrl(
          'dshnotify://act?op=open&t=' + encodeURIComponent(navToken) + '&k=' + encodeURIComponent(sid),
          h.currentActionInstanceId,
        )
      }
    }
    // Linux L8 安全审批动作（D-Bus actions 能力可用时由 deliverLinuxFreedesktop 选用）：
    // 复用同一批一次性令牌与 binding，标签按 pending 语言快照本地化。
    const linuxApprovalActions = []
    if (h.APPROVAL_BUTTONS && typeof askedId === 'string' && askedId && askedId.length <= 200 && !/[\u0000-\u001f\u007f]/.test(askedId)) {
      if (token) {
        linuxApprovalActions.push({
          action: { op: 'reject', token, key: askedId },
          label: th(loc, 'host.linux.actionReject'),
        })
      }
      linuxApprovalActions.push({
        action: { op: 'open', key: askedId },
        label: th(loc, 'host.linux.actionOpen'),
      })
      if (approveToken && binding) {
        linuxApprovalActions.push({
          action: { op: 'approve', token: approveToken, key: askedId, ...binding },
          label: th(loc, 'host.linux.actionApprove'),
        })
      }
    }
    return { actionsXml, launch, preview, previewPrefix, approvalActions: linuxApprovalActions }
  }
  h.buildApprovalToastHook = buildApprovalToast

  const fireApprovalNotice = (info) => {
    const baseKey = info.callId || info.toolName || 'unknown'
    const key = h.toolArgsKey(info.sessionId, baseKey)
    if (h.pendingApprovals.has(key)) return // asked 与 request 可能都触发，去重（同会话同键）
    // answerer 没有 sessionId：别的会话已跟踪同一 callId 时，不再建 ['', callId] 幽灵 pending。
    if (!info.sessionId) {
      for (const p of h.pendingApprovals.values()) {
        if (p.callId === baseKey || p.key === baseKey) return
      }
    }
    h.diag('approval notice fired: ' + JSON.stringify({ key: baseKey, sessionId: info.sessionId || '', toolName: info.toolName }))
    prunePendingApprovals()
    const record = {
      key: baseKey,
      callId: typeof info.callId === 'string' ? info.callId : '',
      toolName: info.toolName || 'tool',
      reason: typeof info.reason === 'string' ? info.reason : '',
      at: Date.now(),
      atMono: monotonicNow(),
      sessionId: info.sessionId,
      askedId: info.id,
      // P3-5：asked 时的生效语言快照——正文/按钮/补发全程以此取词（中途切语言不串语言）
      locale: h.effectiveLanguage,
    }
    h.pendingApprovals.set(key, record)
    // 门控在 fire() 里求值（grace 后状态可能已变）；审批仍记 pending——绝不静默丢弃请求。
    // approval/asked.reason 含 "escalate sandbox to danger-full-access: ..." → formatApproval 翻成人话
    const formatted = h.formatApproval(info.toolName, info.reason, record.locale)
    const fire = () => {
      // B2：宽限期内 asked 回填可能把 ['', callId] 迁移成 [sessionId, callId]；
      // 以记录对象身份找到当前键（也防同 callId 新记录顶替），不能死盯创建时的旧键。
      let liveKey = null
      for (const [k, v] of h.pendingApprovals) if (v === record) { liveKey = k; break }
      // 宽限期内用户可能已裁决（pending 被 decided 删除）→ 不再弹
      if (liveKey === null) { h.diag('approval toast skipped: already decided during grace'); return }
      // answerer 先到时没有 sessionId；6s 后 approval/asked 已把它补进 pending——
      // 必须从 pending 取最新值，否则焦点门控拿到 undefined 会 fail-open（在会话里也弹）。
      const sid = h.pendingApprovals.get(liveKey)?.sessionId ?? info.sessionId
      if (!h.shouldDeliver(sid)) {
        // 0.7.4：仅因本机静音时段被拦且 Webhook 静音策略允许绕过时，只外发远端 Webhook——
        // 不弹本机 toast、不签发按钮令牌、不改动 pendingApprovals / suppressedApprovals。
        if (typeof h.shouldDeliverQuietWebhook === 'function' && h.shouldDeliverQuietWebhook(sid)) {
          void h.deliverTyped(formatted, {
            sessionId: sid,
            quietLocalOnly: true,
            quietActive: true,
          })
          return
        }
        // 修审计"漏报"：若仅因焦点抑制（用户在场），挂起，等离开后补发；静音抑制不挂起。
        const now = Date.now()
        const quietActive = isQuietNow(now, h.QUIET_START, h.QUIET_END, h.QUIET_DAYS)
        if (isFocusSuppressed(now, h.focusState, quietActive, h.snoozeUntil, h.ALWAYS_NOTIFY, sid, monotonicNow())) {
          h.suppressedApprovals.set(liveKey, { formatted, sid, at: now, locale: record.locale })
          h.pruneLedger(h.suppressedApprovals, { maxAgeMs: h.SUPPRESSED_APPROVAL_TTL_MS, cap: h.SUPPRESSED_APPROVAL_CAP })
          h.diag('approval toast parked (in-session), will deliver on away')
        }
        return
      }
      // 审批按钮（默认关）：拒绝 + 去 DSH 确认；拿到实际参数时才追加「批准一次」。
      // 🔔 懒签发：先确认这条不会被按会话/工作区免打扰/类型白名单拦截（deliverTyped 会直接丢弃），
      // 否则会为一条永远不显示的 toast 签发一次性令牌，白占存储还把票烧在无人可见的地方。
      if (typeof sid === 'string' && h.isSessionOrWorkspaceMuted(sid)) {
        h.diag('approval toast skipped: muted session/workspace ' + sid.slice(0, 40))
        // 早退不留幽灵 pending / 令牌 / waiter（审批已被静音/过滤，绝不会再有可见 toast）。
        dropPendingApproval(liveKey, record)
        return
      }
      if (!isTypeAllowed(formatted.kind, h.ALLOWED_TYPES, h.TYPES_MODE)) {
        h.diag('approval toast skipped: type filtered')
        dropPendingApproval(liveKey, record)
        return
      }
      const { actionsXml, launch, preview, previewPrefix, approvalActions } = buildApprovalToast(liveKey)
      const shown = preview ? { ...formatted, body: sliceUtf16Safe(formatted.body + ' · ' + (previewPrefix || th(record.locale, 'host.approval.previewExec')) + preview, 140) } : formatted
      void h.deliverTyped(shown, {
        onDelivered: () => h.markHighPriority(sid),
        sticky: true, // 审批：驻留到用户处理，别几秒就滑走
        sessionId: sid,
        launch,
        // 旁路音频失败重投前要复核"审批是否仍未决"（pendingApprovals 键）。
        _approvalKey: liveKey,
        ...(Array.isArray(approvalActions) && approvalActions.length ? { approvalActions } : {}),
        ...(actionsXml ? { actionsXml } : {}),
      })
      if (typeof h.schedulePendingRepeat === 'function') {
        h.schedulePendingRepeat({ key: liveKey, kind: 'approval', sid, formatted })
      }
    }
    if (h.APPROVAL_GRACE_MS > 0) h.scheduleGraceTimer(fire, h.APPROVAL_GRACE_MS)
    else fire()
  }
  // answerer 仅作备用观察（可能被截胡，不依赖它）：只补 pending，不重复弹 toast
  const notifyApproval = (req) => {
    h.diag('approval/request(answerer, may be pre-empted): ' + JSON.stringify({ callId: req?.callId, toolName: req?.toolName }))
    // B2：answerer 没有 sessionId，按"任意会话是否已跟踪该 callId/toolName"去重（旧行为是全局裸键去重）。
    const callId = req?.callId
    let tracked = false
    if (typeof callId === 'string' && callId) {
      for (const p of h.pendingApprovals.values()) {
        if (p.callId === callId || p.key === callId) { tracked = true; break }
      }
    }
    if (!tracked) {
      fireApprovalNotice({ callId: req?.callId, toolName: req?.toolName, reason: req?.reason })
    }
    return Promise.resolve()
  }
  const handleApprovalRequest = (req, next) => {
    try {
      const key = req?.callId
      // 🔴 不能要求 pendingApprovals 已存在：answerer 常常先于 approval/asked 事件运行，
      // 之前这里直接 next() 导致 waiter 永不创建（点击后 waiters=0）。
      if (!key || !h.APPROVAL_BUTTONS) return next()
      // B2：pending 键是复合键；answerer 没有 sessionId，优先未知会话键，其次唯一匹配的会话键。
      // 多会话同 callId 且无未知键时不做猜测（askedId 留空，waiter 仍按裸 callId 建）。
      const unknownPending = h.pendingApprovals.get(h.toolArgsKey('', key))
      const matches = []
      for (const p of h.pendingApprovals.values()) {
        if (p.callId === key || p.key === key) matches.push(p)
      }
      const askedId = (unknownPending || (matches.length === 1 ? matches[0] : null))?.askedId
      // 🔴 不要求 waiters 已非空：这里就是创建 waiter 的地方。
      //    之前 `waiters.length === 0 → next()` 让否决分支成为死代码（对抗审查 P0）。
      // askedId 可能还没出现，先用 callId 建 waiter；asked 事件到达后认领同一个 waiter 对象到 askedId。
      // F1：不按裸 callId 共享数组/resolve，每条审批各建自己的 waiter。
      const waiterKey = askedId || key
      const ui = Promise.resolve().then(next) // 只调一次 next()
      const veto = new Promise((resolve) => { pushWaiter(h.rejectWaiters, waiterKey, resolve, askedId || null) })
      const vetoWaiter = (h.rejectWaiters.get(waiterKey) || []).at(-1) || null
      // 🔴 无条件创建 waiter：审批请求到达时 toast 还没弹（6s 宽限），不能在这时用
      // "是否已签发令牌"做时序闸门，否则批准承诺会被丢弃、按钮点了无效。
      // 真正的闸门是 onAction 里的 validateApproveAction（令牌只在双开关+绑定合法时签发）。
      const grant = new Promise((resolve) => { pushWaiter(h.approveWaiters, waiterKey, resolve, askedId || null) })
      const grantWaiter = (h.approveWaiters.get(waiterKey) || []).at(-1) || null
      // settled 守卫：race 结算后（如 ui 先返回），败者 promise 仍可能被迟到的点击兑现，
      // 没有它会二次 dismissInAppApproval（收错卡/重复计数）。
      let settled = false
      return Promise.race([
        ui,
        veto.then(() => {
          // 通知里点了拒绝：顺手把已经弹出来的应用内卡片收掉（否则它挂着等一次永远不会发生的点击）
          if (!settled) h.dismissInAppApproval(req)
          return 'rejected'
        }),
        grant.then(() => {
          // 通知里点了「批准一次」：同样收掉应用内卡片；裁决只在原 waterfall 内兑现。
          if (!settled) h.dismissInAppApproval(req)
          return 'allowed-once'
        }),
      ]).finally(() => {
        // race 结算后让本次 waiter 彻底退役：置 done 并从登记键/owner 键两处摘除，
        // 不留在池里被后续点击兑现，也不挡同 callId 的认领。
        settled = true
        retireWaiter(h.rejectWaiters, waiterKey, vetoWaiter)
        retireWaiter(h.approveWaiters, waiterKey, grantWaiter)
      })
    } catch { return next() } // fail-open：异常一律透传
  }



  const createActionChannel = (ctx, options = {}) => {
  const channelOptions = options && typeof options === 'object' ? options : {}
  const actionPlatform = typeof channelOptions.platform === 'string' && channelOptions.platform
    ? channelOptions.platform
    : process.platform
  const customTemp = typeof channelOptions.temp === 'string' && channelOptions.temp ? channelOptions.temp : ''
  const customActionFile = typeof channelOptions.actionFile === 'string' && channelOptions.actionFile ? channelOptions.actionFile : ''
  const actionTempDir = customTemp || resolveActionTempDir({ platform: actionPlatform })
  // F-15: never fall back to the current working directory; POSIX uses TMPDIR/os.tmpdir().
  let actionFile = customActionFile || actionFilePath({ temp: actionTempDir })
  const explicitWatcher = Boolean(customTemp || customActionFile
    || channelOptions.forceFileWatcher === true || channelOptions.fileWatcher === true)
  const watchFileImpl = typeof channelOptions.watchFile === 'function' ? channelOptions.watchFile : watchFile
  const unwatchFileImpl = typeof channelOptions.unwatchFile === 'function' ? channelOptions.unwatchFile : unwatchFile
  // 本实例的动作文件归属 id：带 iid 的动作只由写它的实例处理，其它实例跳过且不删文件。
  const actionInstanceId = randomUUID()
  h.currentActionInstanceId = actionInstanceId
  let lastActionHash = ''
  let actionWatcherDispose = null
  let watchedActionPath = ''
  // 批准动作的 binding 字段不在 pause-actions 的归一化里，单独严格解析。
  
const onAction = () => {
    if (!h.PAUSE_BUTTONS && !h.APPROVAL_BUTTONS && !h.CLICK_ENABLED) return // 都关时不消费任何动作文件
    let raw
    try {
      const st = lstatSync(actionFile)
      if (!st.isFile() || st.isSymbolicLink() || st.size > 2048) return
      raw = readFileSync(actionFile, 'utf8')
    } catch { return }
    const hash = raw.length + ':' + raw
    if (hash === lastActionHash) return
    // 多实例归属（可选字段）：动作带 iid/instanceId 且不是本实例写的 → 跳过且**不删文件**
    // （另一实例还要消费它）。旧 handler 不写 iid → 向后兼容，单实例行为完全不变。
    let actionIid = ''
    try {
      const meta = JSON.parse(raw)
      if (meta && typeof meta.iid === 'string') actionIid = meta.iid
      else if (meta && typeof meta.instanceId === 'string') actionIid = meta.instanceId
    } catch { /* 不是 JSON 就交给下面的 parseActionFile 按原逻辑处理 */ }
    if (actionIid && actionIid !== actionInstanceId) {
      lastActionHash = hash // 记哈希：同一文件不反复解析；新动作写入后哈希变化会再处理
      return
    }
    const parsed = parseActionFile(raw)
    // 审批拒绝：只在原 waterfall 内兑现 rejected；绝不产生授权，也不调用 decide/request
    if (parsed && parsed.op === 'reject') {
      if (!h.APPROVAL_BUTTONS) {
        h.actionDiag('reject click ignored: approval buttons are off')
        h.recordClickAction('reject-ignored-off')
        lastActionHash = hash
        try { unlinkSync(actionFile) } catch { /* ignore */ }
        return
      }
      // 死角审查 P3-2：先 peek 不消费——waiter 不可兑现时票不烧（可重试/可跳回会话），
      // 只有确认有可兑现 waiter 才真正 consume。peek 与 consume 间无 await，单线程无竞态。
      const peeked = validateRejectAction(parsed, { store: h.rejectStore, peekOnly: true })
      let verdict = peeked
      let wKey = peeked.ok ? waiterKeyFor(peeked.key, h.rejectWaiters) : peeked.key
      if (peeked.ok && hasDeliverableWaiter(h.rejectWaiters.get(wKey), peeked.key)) {
        verdict = validateRejectAction(parsed, { store: h.rejectStore })
        wKey = waiterKeyFor(verdict.key, h.rejectWaiters)
      }
      // 诊断要如实反映可兑现 waiter 数量（审计 #16）：以前校验失败时强制写 0，
      // 排障时会误判成"没有待审批"，实际只是令牌不合法。
      const waiters = h.rejectWaiters.get(wKey)
      const pending = Array.isArray(waiters)
        ? waiters.filter((w) => w && !w.done && (!w.owner || w.owner === verdict.key)).length
        : 0
      const unclaimed = Array.isArray(waiters)
        ? waiters.filter((w) => w && !w.done && !w.owner).length
        : 0
      const waiter = verdict.ok ? takeWaiter(h.rejectWaiters, wKey, verdict.key) : null
      if (verdict.ok && waiter) {
        try { waiter.resolve('rejected') } catch { /* ignore */ }
        if (!h.rejectWaiters.get(wKey)?.length) h.rejectWaiters.delete(wKey)
        h.actionDiag(`reject delivered: asked=${String(verdict.key).slice(0, 24)} waiters=${pending}`)
        h.recordClickAction('reject-delivered')
      } else {
        // 令牌过期 / 键不匹配 / waiter 已被消费：这里过去完全静默，用户点了按钮却毫无反应
        h.actionDiag(`reject dropped: verdict=${verdict.ok ? 'ok' : verdict.reason} waiters=${pending}` + (verdict.ok && !waiter && unclaimed > 1 ? ' ambiguous=1 (no cross-approval delivery)' : '') + (peeked.ok && !waiter ? ' token-kept=1 (waiter unavailable)' : ''))
        // 死角审查 P3-3：拒绝票过期/不可兑现时镜像批准兜底，跳回会话看卡片（绝不授权）
        if (!verdict.ok && verdict.reason === 'token-invalid') queueNavigationForAsked(parsed.key, 'reject expired')
        else if (peeked.ok && !waiter) queueNavigationForAsked(peeked.key, 'reject waiter unavailable')
        h.recordClickAction('reject-dropped')
      }
      lastActionHash = hash
      try { unlinkSync(actionFile) } catch { /* ignore */ }
      // 票保留（peek 过但 waiter 不可兑现）时清哈希：用户再点同一按钮写回相同内容要能重试
      if (peeked.ok && !waiter) lastActionHash = ''
      return
    }
    // 审批"批准"（2026-11-27 用户知情授权）：只在原 waterfall 内兑现 allowed-once。
    // 令牌绑定 askedId+callId+sessionId+toolName+argsHash，TTL ≤120s，单次消费。
    if (parsed && parsed.op === APPROVE_OP) {
      // 双闸门：审批按钮 + 用户单独开启的高级批准开关。默认都不产生授权。
      if (!h.APPROVAL_BUTTONS || !h.APPROVE_ENABLED) {
        h.actionDiag('approve click ignored: approval buttons or approve opt-in are off')
        h.recordClickAction('approve-ignored-off')
        lastActionHash = hash
        try { unlinkSync(actionFile) } catch { /* ignore */ }
        return
      }
      const approveParsed = parseApproveActionFile(raw)
      // 死角审查 P3-2：同拒绝路径——先 peek 确认可兑现 waiter 再 consume，票不先烧
      const peekedA = validateApproveAction(approveParsed, { store: h.approveStore, peekOnly: true })
      let verdict = peekedA
      let wKey = peekedA.ok ? waiterKeyFor(peekedA.key, h.approveWaiters) : peekedA.key
      if (peekedA.ok && hasDeliverableWaiter(h.approveWaiters.get(wKey), peekedA.key)) {
        verdict = validateApproveAction(approveParsed, { store: h.approveStore })
        wKey = waiterKeyFor(verdict.key, h.approveWaiters)
      }
      const waiters = h.approveWaiters.get(wKey)
      const pending = Array.isArray(waiters)
        ? waiters.filter((w) => w && !w.done && (!w.owner || w.owner === verdict.key)).length
        : 0
      const unclaimed = Array.isArray(waiters)
        ? waiters.filter((w) => w && !w.done && !w.owner).length
        : 0
      const waiter = verdict.ok ? takeWaiter(h.approveWaiters, wKey, verdict.key) : null
      if (verdict.ok && waiter) {
        try { waiter.resolve('allowed-once') } catch { /* ignore */ }
        if (!h.approveWaiters.get(wKey)?.length) h.approveWaiters.delete(wKey)
        h.actionDiag(`approve delivered: asked=${String(verdict.key).slice(0, 24)} waiters=${pending}`)
        h.recordClickAction('approve-delivered')
      } else {
        h.actionDiag(`approve dropped: verdict=${verdict.ok ? 'ok' : verdict.reason} waiters=${pending}` + (verdict.ok && !waiter && unclaimed > 1 ? ' ambiguous=1 (no cross-approval delivery)' : '') + (peekedA.ok && !waiter ? ' token-kept=1 (waiter unavailable)' : ''))
        // 🔴 审计 #6：批准令牌 TTL 120s，但审批 toast 是驻留的。用户 2 分钟后才点「批准」时
        //    令牌已过期，原先完全静默（点了没反应、卡片也不收）。这里退化为「跳回该会话」，
        //    至少让人看见卡片还在等自己确认——绝不产生授权。
        // 死角审查 P3-2：票有效但 waiter 不可兑现时同样跳回（票未被烧，日后可再点）。
        if (!verdict.ok && verdict.reason === 'token-invalid') queueNavigationForAsked(parsed.key, 'approve expired')
        else if (peekedA.ok && !waiter) queueNavigationForAsked(peekedA.key, 'approve waiter unavailable')
        h.recordClickAction('approve-dropped')
      }
      lastActionHash = hash
      try { unlinkSync(actionFile) } catch { /* ignore */ }
      if (peekedA.ok && !waiter) lastActionHash = '' // 票保留时清哈希，允许再点重试（同拒绝路径）
      return
    }
    // 跳具体会话：令牌只防重放；sessionId 形状严格校验，只作为数据交给 client。
    if (parsed && parsed.op === 'open') {
      if (!h.CLICK_ENABLED) {
        h.actionDiag('open click ignored: click-back is off')
        h.recordClickAction('open-ignored-off')
        lastActionHash = hash
        try { unlinkSync(actionFile) } catch { /* ignore */ }
        return
      }
      const key = parsed.key
      const okKey = typeof key === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(key)
      // 与签发同一个单调时钟（C1-2 F4：混用 Date.now 会让导航票永远判过期）
      const okToken = typeof parsed.token === 'string' && h.navVerifier.consume(parsed.token, monotonicNow())
      if (okKey && okToken) {
        h.pendingNavigation.sessionId = key
        h.pendingNavigation.at = Date.now()
        h.actionDiag('navigation target queued: session=' + String(key).slice(0, 24))
        h.recordClickAction('open-queued')
      } else {
        h.actionDiag('navigation dropped: bad-key=' + !okKey + ' bad-token=' + !okToken)
        h.recordClickAction('open-dropped-token')
      }
      lastActionHash = hash
      try { unlinkSync(actionFile) } catch { /* ignore */ }
      return
    }
    const res = validateAction(parsed, { verifier: h.actionVerifier, now: monotonicNow() })
    if (!res.ok) {
      // 死角审查 P3-4：过去直接 return 不记哈希不删文件——残留占单槽，
      // 下一次真实点击要等 handler 的 3 秒到期才覆盖。留痕后删（与三路一致）。
      h.actionDiag('pause action dropped: reason=' + (res.reason || 'invalid'))
      h.recordClickAction('action-dropped')
      lastActionHash = hash
      try { unlinkSync(actionFile) } catch { /* ignore */ }
      return // fail-closed：非法/重放一律忽略
    }
    lastActionHash = hash
    const a = res.action
    if (a.op === 'snooze') {
      h.snoozeUntil = Date.now() + a.minutes * 60 * 1000
      h.dirtySettingFields.add('snoozeUntil') // F4：动作通道同样是启动期写入源，字段级合并须保住它
    } else if (a.op === 'off') {
      h.enabled = false
      h.dirtySettingFields.add('enabled')
    } else if (a.op === 'on') {
      h.enabled = true
      h.dirtySettingFields.add('enabled')
    }
    // 校验通过、应用之后才删：避免误删非法文件或并发写入的新动作。
    try { unlinkSync(actionFile) } catch { /* ignore */ }
    h.recordClickAction('pause-applied')
    h.persistSettings() // 与设置页共用同一快照，off 才能跨重启真正永久
  }
  
const syncActionWatcher = (override = {}) => {
    const syncOptions = override && typeof override === 'object' ? override : {}
    const effPlatform = typeof syncOptions.platform === 'string' && syncOptions.platform
      ? syncOptions.platform
      : actionPlatform
    const overrideFile = typeof syncOptions.actionFile === 'string' && syncOptions.actionFile ? syncOptions.actionFile : ''
    const overrideTemp = typeof syncOptions.temp === 'string' && syncOptions.temp ? syncOptions.temp : ''
    if (overrideFile) actionFile = overrideFile
    else if (overrideTemp) actionFile = actionFilePath({ temp: overrideTemp })
    const explicitChannel = explicitWatcher
      || Boolean(overrideFile || overrideTemp)
      || syncOptions.forceFileWatcher === true || syncOptions.fileWatcher === true
    // F-15: the file action mailbox is only written by the Windows protocol handler.
    // On POSIX do not install a 1s watchFile poll unless a test explicitly overrides
    // the path or platform.
    const fileChannelSupported = effPlatform === 'win32' || explicitChannel
    const want = fileChannelSupported
      && (h.PAUSE_BUTTONS || h.APPROVAL_BUTTONS || h.CLICK_ENABLED)
      && process.env.DSH_NOTIFICATION_NO_TOAST !== '1'
    try {
      if (actionWatcherDispose && watchedActionPath && watchedActionPath !== actionFile) {
        const disposeOld = actionWatcherDispose
        actionWatcherDispose = null
        watchedActionPath = ''
        try { disposeOld() } catch { /* ignore */ }
      }
      if (want && !actionWatcherDispose) {
        const targetFile = actionFile
        actionWatcherDispose = ctx.effect(() => {
          // 只注销自己的监听器：unwatchFile(file) 无 listener 会把别处（其它实例/其它功能）的监听一并摘掉
          const listener = () => onAction()
          watchFileImpl(targetFile, { interval: 1000 }, listener)
          return () => { try { unwatchFileImpl(targetFile, listener) } catch { /* ignore */ } }
        })
        watchedActionPath = targetFile
      } else if (!want && actionWatcherDispose) {
        const dispose = actionWatcherDispose
        actionWatcherDispose = null
        watchedActionPath = ''
        try { dispose() } catch { /* ignore */ }
      }
    } catch (e) {
      actionWatcherDispose = null // fail-open：监听失败只影响按钮，不影响通知
      watchedActionPath = ''
      // F10：安装失败不再零留痕——补一行常开诊断，后续按钮点击无反应时能先查到监听没起来。
      try { h.actionDiag('action watcher install failed: ' + String((e && e.message) || e).slice(0, 200)) } catch { /* ignore */ }
    }
    h.syncLinuxActionMonitor()
    return Boolean(actionWatcherDispose)
  }
  syncActionWatcher() // 开关变化时立即注册/注销动作文件监听


    return { actionInstanceId, get actionFile() { return actionFile }, onAction, syncActionWatcher }
  }

  return {
    newWaiter, pushWaiter, unclaimedWaiters, claimWaiter, takeWaiter, dropWaitersOwnedBy, removeWaiter, retireWaiter, reassignWaiters, dropPoisonedWaiters,
    findPendingApprovalKey, resolvePendingKey, buildApprovalToast, fireApprovalNotice, notifyApproval, handleApprovalRequest,
    handleLinuxApprovalAction, createActionChannel,
    hasDeliverableWaiter, waiterKeyFor, findPendingByAskedId, queueNavigationForAsked, cleanupApprovalWaitersFor, dropPendingApproval, prunePendingApprovals,
    settlePending, handleApprovalDecided, computeApprovalResponseMs,
  }
}
