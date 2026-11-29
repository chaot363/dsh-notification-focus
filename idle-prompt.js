// origin: opencode-agent/hy4-flash-free | 2026-11-26T11:30:25+08:00 | 空闲提醒判定核心：纯函数 + 一次性状态机（已接入 Host/client，默认关闭）

/**
 * 空闲提醒（idle_prompt）判定核心。
 *
 * 设计约束（与 docs/IDLE-PROMPT-DESIGN.md 一致）：
 *   1. 默认关闭：仅在 DSH_NOTIFICATION_IDLE=1 时允许触发；本模块被导入本身零副作用。
 *   2. 门控不可绕过：shouldFireIdle 的 gate 参数必须来自集成层的 shouldDeliver(sid)
 *      （enabled > quiet/snooze > 焦点 > ALWAYS_NOTIFY）。gate !== true 一律不触发。
 *   3. 不重复打扰：一次 markActivity() 开启一个窗口，窗口内最多触发一次；
 *      只有新的用户活动（markActivity）才重新武装。
 *   4. 后台忙抑制：复用 workspace/session-activity 语义（见 hasLiveBackground），
 *      backgroundActive=true 时不触发，且**不消费**一次性令牌（后台排空后可再判定）。
 *   5. 时间可注入：所有时间来自参数 / now 注入，便于单测；无定时器、无副作用、无系统钩子。
 *
 * 本文件只导出判定逻辑，不弹 toast、不注册路由、不读写磁盘/环境以外的状态。
 */

/** 默认空闲阈值：60 秒（对齐 Claude Code messageIdleNotifThresholdMs=60000）。 */
export const DEFAULT_IDLE_THRESHOLD_MS = 60 * 1000

/** 功能开关环境变量名（仅字符串 '1' 开启，其余一律关闭）。 */
export const IDLE_ENV_FLAG = 'DSH_NOTIFICATION_IDLE'

/** 把任意输入收敛成有限数字；非法输入返回 null（用于 fail-closed，不误报）。 */
function finiteOrNull(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/**
 * 纯判定：距最后一次用户活动是否已达到阈值。
 *
 * @param {number} now            当前时间（毫秒时间戳）
 * @param {number} lastActivityAt 最后一次用户活动时间（毫秒时间戳）
 * @param {number} [thresholdMs]  阈值，默认 60000
 * @returns {boolean} 达到/超过阈值才为 true
 *
 * fail-closed 规则（宁可不提醒，也不打扰）：
 *   - 任一入参非有限数字 → false
 *   - 阈值 < 0 → false
 *   - 时钟回拨（now < lastActivityAt）→ false
 */
export function isIdle(now, lastActivityAt, thresholdMs = DEFAULT_IDLE_THRESHOLD_MS) {
  const n = finiteOrNull(now)
  const a = finiteOrNull(lastActivityAt)
  const t = finiteOrNull(thresholdMs)
  if (n === null || a === null || t === null) return false
  if (t < 0) return false
  if (n < a) return false
  return n - a >= t
}

/**
 * 纯判定：这一刻是否该弹空闲提醒。
 *
 * @param {object}  args
 * @param {number}  args.now
 * @param {number}  args.lastActivityAt
 * @param {number}  [args.thresholdMs]
 * @param {boolean} [args.backgroundActive] 后台是否仍有活动（workspace/session-activity）
 * @param {boolean} [args.gate] 集成层门控结果（feature flag && shouldDeliver(sid)）；默认 false
 * @param {boolean} [args.alreadyFired] 当前窗口是否已触发过（一次性语义）
 * @returns {boolean}
 *
 * 优先级（先便宜的后贵：门控 → 一次性 → 后台 → 时间）：
 *   gate 未显式给 true → false（静音/在场/总开关绝不被绕过）
 *   已触发过 → false
 *   后台忙 → false
 *   未到阈值 → false
 */
export function shouldFireIdle({
  now,
  lastActivityAt,
  thresholdMs = DEFAULT_IDLE_THRESHOLD_MS,
  backgroundActive = false,
  gate = false,
  alreadyFired = false,
} = {}) {
  if (gate !== true) return false
  if (alreadyFired === true) return false
  if (Boolean(backgroundActive)) return false
  return isIdle(now, lastActivityAt, thresholdMs)
}

/**
 * 功能开关读取（默认关闭）。
 *
 * 只有 process.env.DSH_NOTIFICATION_IDLE === '1' 才返回 true。
 * 允许显式传入 env 对象注入，便于单测；无 process 的环境（浏览器）按关闭处理。
 */
export function isIdleFeatureEnabled(env) {
  let source = env
  if (source === undefined) {
    source = (typeof process !== 'undefined' && process && process.env) ? process.env : {}
  }
  return source && source[IDLE_ENV_FLAG] === '1'
}

/**
 * 把 time source 收敛成函数：可注入函数（可控时钟）或固定数值（冻结时钟）。
 * 未注入时用 Date.now。
 */
function makeClock(now) {
  if (typeof now === 'function') return () => Number(now())
  const fixed = finiteOrNull(now)
  if (fixed !== null) return () => fixed
  return () => Date.now()
}

/**
 * 一次性状态机：ARMED（待触发）→ FIRED（已触发，锁死）→ markActivity() → ARMED。
 *
 *   createIdleTracker({ thresholdMs, now, enabled })
 *     .markActivity([at])          记录用户活动（或一轮回复完成），重置一次性令牌
 *     .evaluate(backgroundActive, gate)  判定并原子地消费一次性令牌
 *     .isFired() / .snapshot()     可观测状态（诊断/测试）
 *
 * @param {object}      [opts]
 * @param {number}      [opts.thresholdMs] 默认 60000
 * @param {Function|number} [opts.now] 注入时钟（函数或固定时间戳）
 * @param {boolean}     [opts.enabled] 默认读 DSH_NOTIFICATION_IDLE（默认关）；
 *                                     集成层可显式传 true/false 覆盖。
 */
export function createIdleTracker({ thresholdMs = DEFAULT_IDLE_THRESHOLD_MS, now, enabled } = {}) {
  const clock = makeClock(now)
  const featureOn = enabled === undefined ? isIdleFeatureEnabled() : Boolean(enabled)

  let lastActivityAt = clock()
  let fired = false

  return {
    /** 记录一次用户活动：重置空闲起点 + 解锁一次性令牌。 */
    markActivity(at) {
      const stamp = at === undefined ? clock() : finiteOrNull(at)
      lastActivityAt = stamp === null ? clock() : stamp
      fired = false
      return lastActivityAt
    },

    /**
     * 求值一次。返回 true 表示本次真的触发了（令牌被原子消费）。
     *
     * gate 必须显式传 true（集成层已确认 feature flag + shouldDeliver(sid) 都通过）；
     * 默认 false 是 fail-closed：忘传门控时绝不会打扰用户。
     */
    evaluate(backgroundActive, gate = false) {
      if (!featureOn) return false
      const fire = shouldFireIdle({
        now: clock(),
        lastActivityAt,
        thresholdMs,
        backgroundActive,
        gate,
        alreadyFired: fired,
      })
      if (fire) fired = true
      return fire
    },

    /** 当前窗口是否已触发过。 */
    isFired() {
      return fired
    },

    /** 只读快照，便于诊断与断言。 */
    snapshot() {
      const current = clock()
      return {
        lastActivityAt,
        fired,
        thresholdMs,
        enabled: featureOn,
        elapsedMs: current >= lastActivityAt ? current - lastActivityAt : 0,
      }
    },
  }
}

// 供测试/集成层显式引用的默认值（无副作用）。
export const __idle = {
  isIdle,
  shouldFireIdle,
  isIdleFeatureEnabled,
  createIdleTracker,
  DEFAULT_IDLE_THRESHOLD_MS,
  IDLE_ENV_FLAG,
}
