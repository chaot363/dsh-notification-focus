// origin: lead/deepseek-v4.1-flash | 2026-12-26T17:52:01+08:00 | gating-policy：从 index.js 零行为变化拆出的纯门控策略、单调时钟与审批 answerer（零依赖/无副作用）

// 重复出错冷却（2026-12-15 实证：单会话失败循环时错误通知可达每秒数条）：
// 按“会话 + 报错签名”去重——同一报错 60 秒内只放行第一条，不同报错互不影响、照常弹；
// 只管 error 类，其余类型节奏不变。
export const ERROR_COOLDOWN_MS = 60 * 1000

// 上报超过 5 分钟视为陈旧，退化为 fail-open
export const FOCUS_FRESH_MS = 5 * 60 * 1000

// 单调时钟（US-3 P2）：系统时钟被改/被校准时，一次性令牌的 TTL 不应提前失效或被延长。
// 令牌全部是本进程内存态，用 process.hrtime 的单调毫秒即可免疫墙钟跳变；拿不到时退回 Date.now。
export const monotonicNow = () => {
  try { return Number(process.hrtime.bigint() / 1000000n) } catch { return Date.now() }
}

// 焦点门控纯函数（便于独立测试）：返回 true = 该弹，false = 抑制。
// 规则：只有"焦点上报新鲜 + 用户明确在场 + 正在看的就是这个会话"才抑制；
// 其余一切情况（离开 / 看别的会话 / 状态陈旧 / 无上报）都返回 true（fail-open）。
export function shouldNotify(fresh, away, focusSid, eventSid) {
  if (!fresh) return true
  if (away) return true
  if (!focusSid || focusSid !== eventSid) return true
  return false
}

// ==== P0 集成的纯函数（可单测，不碰 fs/ctx/定时器）====

// 去重键纯封装：输出与历史逐字节一致，锁死"同会话不同 turn 都投递"的语义。
export function dedupeKey(kind, sid, instance) {
  return kind + ':' + sid + ':' + instance
}

// 静音时段判定（支持跨午夜，如 22:00-07:00，及按星期生效 quietDays: 0=周日..6=周六）。
// now 为 Date 实例或毫秒时间戳；quietDays 为空/非数组时表示每天生效（完全兼容旧行为）。
export function isQuietNow(now, startHHMM, endHHMM, quietDays = []) {
  if (!startHHMM || !endHHMM) return false
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(startHHMM))
  const n = /^(\d{1,2}):(\d{2})$/.exec(String(endHHMM))
  if (!m || !n) return false // 配置非法 → fail-open（不静音）
  // 死角审查：范围必须验——25:00/99:99 这类形状合法但时刻非法的值过去会被当合法时段
  if (+m[1] > 23 || +m[2] > 59 || +n[1] > 23 || +n[2] > 59) return false
  const d = now instanceof Date ? now : new Date(now)
  const cur = d.getHours() * 60 + d.getMinutes()
  const s = (+m[1]) * 60 + (+m[2])
  const e = (+n[1]) * 60 + (+n[2])
  if (s === e) return false
  const days = new Set()
  if (Array.isArray(quietDays)) {
    for (const dayVal of quietDays) {
      if (typeof dayVal === 'number' && Number.isInteger(dayVal) && dayVal >= 0 && dayVal <= 6) {
        days.add(dayVal)
      }
    }
  }
  if (days.size === 0) {
    return s < e ? (cur >= s && cur < e) : (cur >= s || cur < e) // 跨午夜
  }
  const day = d.getDay()
  if (s < e) return cur >= s && cur < e && days.has(day)
  if (cur >= s) return days.has(day)
  if (cur < e) return days.has((day + 6) % 7)
  return false
}

// 规范化工作区路径（纯函数）：trim、反斜杠转正斜杠、去尾部斜杠（保留 / 与 X:/ 根路径），
// 超 260 字符或含控制字符返回空串；Windows 平台统一小写以做大小写无关匹配。
export function normalizeWorkspacePath(raw, platform = process.platform) {
  if (typeof raw !== 'string') return ''
  let s = raw.trim()
  if (!s || s.length > 260 || /[\u0000-\u001f\u007f]/.test(s)) return ''
  s = s.replace(/\\/g, '/')
  while (s.length > 1 && s.endsWith('/')) {
    if (/^[A-Za-z]:\/$/.test(s)) break
    s = s.slice(0, -1)
  }
  if (!s || s.length > 260) return ''
  return platform === 'win32' ? s.toLowerCase() : s
}

// 0.8.0: 每工作区通知优先级规则取值枚举
export const WORKSPACE_RULE_VALUES = Object.freeze(['muted', 'urgent-only', 'always-notify'])

function workspacePrefixMatches(normPath, normEntry) {
  if (normPath === normEntry) return true
  if (normEntry === '/' && normPath.startsWith('/')) return true
  if (/^[a-z]:\/$/i.test(normEntry) && normPath.startsWith(normEntry)) return true
  return normPath.startsWith(normEntry + '/')
}

// 按工作区路径免打扰判定（纯函数）：支持精确匹配或子目录嵌套匹配（normPath 位于 mutedEntry 下）。
export function isWorkspaceMuted(workspacePath, mutedWorkspaces, platform = process.platform) {
  if (!Array.isArray(mutedWorkspaces) || mutedWorkspaces.length === 0) return false
  const normPath = normalizeWorkspacePath(workspacePath, platform)
  if (!normPath) return false
  for (const rawEntry of mutedWorkspaces) {
    const entry = normalizeWorkspacePath(rawEntry, platform)
    if (!entry) continue
    if (workspacePrefixMatches(normPath, entry)) return true
  }
  return false
}

// 0.8.0: 解析工作区通知规则（纯函数）：
//   1. 先查 workspaceRules，按规范化后的最长匹配前缀胜出（如 /work/monorepo/prod 覆盖 /work/monorepo）；
//   2. 未命中时回退兼容 mutedWorkspaces → 'muted'；
//   3. 均未命中返回 null（走默认行为）。
export function resolveWorkspaceRule(workspacePath, workspaceRules, mutedWorkspaces = [], platform = process.platform) {
  const normPath = normalizeWorkspacePath(workspacePath, platform)
  if (!normPath) return null

  if (workspaceRules && typeof workspaceRules === 'object' && !Array.isArray(workspaceRules)) {
    let bestLen = -1
    let bestRule = null
    for (const [rawKey, rawRule] of Object.entries(workspaceRules)) {
      if (typeof rawRule !== 'string' || !WORKSPACE_RULE_VALUES.includes(rawRule)) continue
      const key = normalizeWorkspacePath(rawKey, platform)
      if (!key) continue
      if (workspacePrefixMatches(normPath, key) && key.length > bestLen) {
        bestLen = key.length
        bestRule = rawRule
      }
    }
    if (bestRule !== null) return bestRule
  }

  if (isWorkspaceMuted(workspacePath, mutedWorkspaces, platform)) return 'muted'
  return null
}

// 0.8.0: 将工作区规则应用到门控输入（纯函数）：
//   - 'muted'         → 抑制，reason='muted'
//   - 'urgent-only'   → 仅放行 approval / needs-input / error，其余（success/idle）抑制，reason='workspace-urgent-only'
//   - 'always-notify' → 放行并置 alwaysNotify=true（仅覆盖焦点抑制；绝不覆盖全局 disabled / snooze / quiet hours）
//   - null / 未知值   → 透传默认行为
export function applyWorkspaceRuleToGate({ rule, kind, alwaysNotify } = {}) {
  const baseAlways = Boolean(alwaysNotify)
  if (rule === 'muted') {
    return { suppress: true, reason: 'muted', alwaysNotify: baseAlways }
  }
  if (rule === 'urgent-only') {
    if (kind === 'approval' || kind === 'needs-input' || kind === 'error') {
      return { suppress: false, reason: null, alwaysNotify: baseAlways }
    }
    return { suppress: true, reason: 'workspace-urgent-only', alwaysNotify: baseAlways }
  }
  if (rule === 'always-notify') {
    return { suppress: false, reason: null, alwaysNotify: true }
  }
  return { suppress: false, reason: null, alwaysNotify: baseAlways }
}

// snooze 判定：now < until 即静音；until 非法/过期 → false（fail-open）。
export function isSnoozed(now, snoozeUntil) {
  const t = Number(snoozeUntil)
  return Number.isFinite(t) && t > 0 && Number(now) < t
}

// 通知优先级：完成=0，审批/needs-input/错误=1。非完成类永不被完成类覆盖。
export function priorityOf(kind) {
  return kind === 'success' || kind === 'completion' ? 0 : 1
}

// 判断抑制是否由焦点造成（供"离开后补发"用）：静音造成的抑制不补发。
// monoNow 是单调毫秒（缺省取 process.hrtime 时基），传入它是为了与上报的 atMono 同基比较。
export function isFocusSuppressed(now, focus, quietActive, snoozeUntil, always, sid, monoNow) {
  if (quietActive || isSnoozed(now, snoozeUntil)) return false
  if (always) return false
  return shouldNotifyNow(now, focus, quietActive, snoozeUntil, always, sid, monoNow) === false
}

// 类型白名单判定（2026-11-30 语义变更：全关 = 四类都不提醒，向后兼容旧配置）：
//   mode='custom'                → 只允许 allowed 里的类型；allowed 为空/缺失 = 一个都不允许（全关）
//   mode!=='custom' + allowed 非空 → 兼容 0.5.8 及更早写入的自定义白名单（老配置没有 typesMode）
//   mode!=='custom' + allowed 空/缺失 → 四类全允许（旧默认）
export function isTypeAllowed(kind, allowed, mode = 'all') {
  const set = allowed instanceof Set ? allowed : null
  if (mode === 'custom') return Boolean(set && set.has(String(kind)))
  if (set && set.size > 0) return set.has(String(kind))
  return true
}

// 同步冷却窗判定：完成通知是否应因同会话最近的高优先级活动而跳过。
export function shouldSkipAsCompletion(kind, sid, now, lastHighAt, cooldownMs) {
  if (priorityOf(kind) !== 0) return false // 只有完成类受冷却
  const t = Number(lastHighAt)
  // 时钟回拨（now < t）必须 fail-open：与 shouldSuppressRepeatedError / isFocusFresh 的 now>=at 口径一致，
  // 否则一次审批投递后若系统校时回拨，该会话的完成通知会被静默压到时钟追平为止（红队 A8）。
  return Number.isFinite(t) && t > 0 && Number(now) >= t && (Number(now) - t) < cooldownMs
}

// 重复出错冷却判定（纯函数）：同签名 error 在冷却窗内只放行第一条。
// 非 error 类永不抑制；无历史/时间非法 = 放行（fail-open 照弹）。
// 时钟回拨（n < t）同样放行：与 focusFreshByMono/isFocusFresh 的 now>=at 口径一致，
// 宁可多弹一条，不要让回拨把冷却窗无限拉长、把真实报错全吞掉。
export function shouldSuppressRepeatedError(kind, lastAt, now, cooldownMs = ERROR_COOLDOWN_MS) {
  if (kind !== 'error') return false
  const t = Number(lastAt)
  const n = Number(now)
  const cd = Number(cooldownMs)
  if (!Number.isFinite(t) || t <= 0 || !Number.isFinite(n) || !Number.isFinite(cd) || cd <= 0) return false
  return n >= t && (n - t) < cd
}

// 报错签名（纯函数）：标题+副标题+归一化正文。同一报错反复刷时正文只差时间戳/编号/大小写，
// 归一后签名不变 → 被冷却拦下；报错代码或正文实质不同 → 签名不同 → 照常弹，不误吞。
export function errorSignature(formatted) {
  const f = formatted || {}
  const normBody = String(f.body || '')
    .toLowerCase()
    .replace(/\d{4}-\d{2}-\d{2}(?:[t ][\d:.,+-]*)?/g, '#')
    .replace(/\b[0-9a-f]{8,}(?:-[0-9a-f]{2,})+\b/g, '#')
    .replace(/\b[0-9a-f]{8,}\b/g, '#')
    .replace(/\d{4,}/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300)
  return String(f.title || '') + '|' + String(f.subtitle || '') + '|' + normBody
}

// B7 ④ 焦点新鲜度：用单调时基判「上报是否还新鲜」。
// Host 收到上报时同时记墙钟 at（日志/展示）与单调 atMono（门控）——墙钟被回拨/校准
// 不会让旧上报"永远新鲜"（抑制一直不失效），也不会让新上报提前过期。
// 纯函数便于单测；monoNow/atMono 非法 = 无有效上报 → 不新鲜（fail-open 照弹）。
// n < a（时间倒流/跨进程残留的极端组合）同样判不新鲜——宁可 fail-open 多弹，也不要错误抑制。
export function focusFreshByMono(monoNow, monoAt, ttlMs = FOCUS_FRESH_MS) {
  const n = Number(monoNow)
  const a = Number(monoAt)
  if (!Number.isFinite(n) || !Number.isFinite(a) || a <= 0) return false
  return n >= a && (n - a) < ttlMs
}

// 兼容仅有墙钟 at 的旧形状（升级前残留内存态 / 旧测试构造）：退回墙钟差值。
// Host 正常路径（/focus 路由）永远写 atMono，生产不会走到这条兜底。
export function isFocusFresh(now, focus, monoNow) {
  const atMono = Number(focus?.atMono)
  if (Number.isFinite(atMono) && atMono > 0) {
    return focusFreshByMono(monoNow === undefined ? monotonicNow() : monoNow, atMono)
  }
  const at = Number(focus?.at)
  const n = Number(now)
  // 旧墙钟形状同样要求 now>=at（时间倒流/跨进程残留下宁可 fail-open 多弹，不要错误抑制）
  return Number.isFinite(at) && Number.isFinite(n) && n >= at && (n - at) < FOCUS_FRESH_MS
}

// 组合门控：静音(quiet/snooze) > 焦点门控 > ALWAYS_NOTIFY。
// snoozeUntil/quiet 由调用方传入当前值；now 是墙钟（静音时段用），monoNow 是单调毫秒
// （焦点新鲜度用，缺省由 isFocusFresh 现取）。返回 true=该弹，false=抑制。
export function shouldNotifyNow(now, focus, quietActive, snoozeUntil, always, sid, monoNow) {
  if (quietActive) return false
  if (isSnoozed(now, snoozeUntil)) return false
  if (always) return true // ALWAYS_NOTIFY 只反选焦点门控，不能反选静音
  const fresh = isFocusFresh(now, focus, monoNow)
  return shouldNotify(fresh, focus?.away === true, focus?.sessionId, sid)
}

// 阶段三：approval/request waterfall 的"只观察 + 委派"answerer 工厂（纯函数，便于测试）。
// 硬约束（健康审核员 FINAL 放行条件）：
//   - fire-and-forget：绝不 await 通知，否则永不 settle 的通知会把 next() 挡住 → 审批卡死
//   - catch 必须留痕（不能空吞）
//   - finally 里必须 `return next()`：只调不 return → outcome=undefined → normalize 成
//     'unavailable' → 所有审批被意外否决（C2 测试 T9 已锁死此变体）
//   - next() 每轮只调一次（cordis 有 called 守卫，调两次会抛错）
export function makeApprovalAnswerer(send, log) {
  return function approvalAnswerer(req, next) {
    try {
      void send(req).catch((err) => log('notify failed', err))
    } catch (err) {
      log('sync notify error', err)
    } finally {
      return next()
    }
  }
}

// ==== 0.8.0 Wave 1A: DSH 0.4.1+ CUA 静默窗、定时任务策略与多端焦点聚合（纯函数）====

// CUA 桌面操作静默窗：仅延迟非紧急通知（success / idle）；
// approval / needs-input / error 永远突破静默窗（绝不延迟紧急告警）。
export function shouldDeferForCua({ kind, cuaActive, cuaQuietWindowMs } = {}) {
  const win = Number(cuaQuietWindowMs)
  if (!Number.isFinite(win) || win <= 0) return false
  if (cuaActive !== true) return false
  return kind === 'success' || kind === 'idle'
}

// 定时任务（header.origin === 'schedule'）通知策略：
//   - 非 schedule 会话 → 永远放行（true）
//   - 'silent'       → 抑制 success / error / idle；不静默吞掉显式 approval / needs-input
//   - 'errors-only'  → 仅放行 error / approval / needs-input；抑制 success / idle
//   - 'all'（或缺省） → 全部放行
export function shouldNotifySchedule({ isSchedule, scheduleNotifyMode, kind } = {}) {
  if (isSchedule !== true) return true
  if (scheduleNotifyMode === 'silent') {
    return kind === 'approval' || kind === 'needs-input'
  }
  if (scheduleNotifyMode === 'errors-only') {
    return kind === 'error' || kind === 'approval' || kind === 'needs-input'
  }
  return true
}

// 多端焦点聚合（本地 Desktop + 远端 Tailcat Web 等多 owner 客户端）：
// 丢弃超过 freshMs 的陈旧条目与时钟倒流/未来条目；
//   - focused = true 当且仅当存在至少一个新鲜客户端 focused === true（若传入 sessionId，
//     则客户端声明了 viewingSessionId/sessionId 时须匹配该 sessionId）；
//   - away = true 当且仅当没有任何新鲜客户端处于 focused（全部未聚焦或无新鲜客户端 → 退回旧单槽语义）。
export function aggregateMultiClientFocus(clientsMap, nowMs, { freshMs = FOCUS_FRESH_MS, sessionId, monoNow } = {}) {
  const ttl = Number(freshMs)
  const effectiveTtl = Number.isFinite(ttl) && ttl > 0 ? ttl : FOCUS_FRESH_MS
  const nowNum = Number(nowMs)
  const monoNum = monoNow !== undefined ? Number(monoNow) : NaN

  let entries = []
  if (clientsMap instanceof Map) {
    entries = [...clientsMap.values()]
  } else if (clientsMap && typeof clientsMap === 'object' && !Array.isArray(clientsMap)) {
    entries = Object.values(clientsMap)
  }

  let freshCount = 0
  let anyFocused = false
  let matchedFocused = false
  let activeSessionId
  let latestFocusedTs = -1

  for (const rec of entries) {
    if (!rec || typeof rec !== 'object') continue

    // 优先使用同基单调时钟（传入 monoNow 且记录带 atMono），否则使用墙钟 nowMs 与 at/atMono 比较
    let refNow
    let refTs
    const recAtMono = Number(rec.atMono)
    const recAt = Number(rec.at)
    if (Number.isFinite(monoNum) && Number.isFinite(recAtMono) && recAtMono > 0) {
      refNow = monoNum
      refTs = recAtMono
    } else if (Number.isFinite(recAt) && recAt > 0) {
      refNow = nowNum
      refTs = recAt
    } else if (Number.isFinite(recAtMono) && recAtMono > 0) {
      refNow = nowNum
      refTs = recAtMono
    } else {
      continue
    }

    if (!Number.isFinite(refNow)) continue
    const age = refNow - refTs
    // 丢弃时钟超前（future）或超过 freshMs 的陈旧条目
    if (age < 0 || age > effectiveTtl) continue

    freshCount += 1
    const isClientFocused = typeof rec.focused === 'boolean' ? rec.focused : rec.away === false
    if (!isClientFocused) continue

    anyFocused = true
    const clientSid = typeof rec.viewingSessionId === 'string' && rec.viewingSessionId
      ? rec.viewingSessionId
      : (typeof rec.sessionId === 'string' && rec.sessionId ? rec.sessionId : undefined)

    if (sessionId !== undefined && sessionId !== null && sessionId !== '') {
      if (clientSid === undefined || clientSid === sessionId) {
        matchedFocused = true
        if (refTs >= latestFocusedTs) {
          latestFocusedTs = refTs
          activeSessionId = clientSid
        }
      }
    } else {
      matchedFocused = true
      if (refTs >= latestFocusedTs) {
        latestFocusedTs = refTs
        activeSessionId = clientSid
      }
    }
  }

  if (freshCount === 0) {
    return {
      focused: false,
      away: true,
      freshCount: 0,
      fallbackToLegacy: true,
      activeSessionId: undefined,
    }
  }

  return {
    focused: matchedFocused,
    away: !anyFocused,
    freshCount,
    fallbackToLegacy: false,
    activeSessionId,
  }
}
