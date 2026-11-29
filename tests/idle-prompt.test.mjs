// origin: opencode-agent/hy4-flash-free | 2026-11-26T11:30:25+08:00 | 测试：空闲判定纯函数 + 一次性状态机（node --test）

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isIdle,
  shouldFireIdle,
  createIdleTracker,
  isIdleFeatureEnabled,
  DEFAULT_IDLE_THRESHOLD_MS,
  IDLE_ENV_FLAG,
} from '../idle-prompt.js'

const T0 = 1_000_000
const TH = 60_000
const at = (delta) => T0 + delta

// ---------------------------------------------------------------- 纯函数 isIdle

test('isIdle: 未到阈值不触发（59_999ms）', () => {
  assert.equal(isIdle(at(59_999), T0, TH), false)
})

test('isIdle: 到阈值触发（边界 60_000ms，含等号）', () => {
  assert.equal(isIdle(at(TH), T0, TH), true)
  assert.equal(isIdle(at(TH + 1), T0, TH), true)
})

test('isIdle: 默认阈值就是 60s', () => {
  assert.equal(DEFAULT_IDLE_THRESHOLD_MS, 60_000)
  assert.equal(isIdle(at(60_000), T0), true)
  assert.equal(isIdle(at(59_999), T0), false)
})

test('isIdle: 非法输入 / 负阈值 / 时钟回拨一律 fail-closed', () => {
  assert.equal(isIdle('bad', T0, TH), false)
  assert.equal(isIdle(T0, undefined, TH), false)
  assert.equal(isIdle(T0, T0, 'bad'), false)
  assert.equal(isIdle(T0, T0, -1), false)
  assert.equal(isIdle(T0 - 1, T0, TH), false) // 时钟回拨
})

// ------------------------------------------------------------- 纯函数 shouldFireIdle

test('shouldFireIdle: 门控 gate=false 不触发（静音/在场契约）', () => {
  assert.equal(shouldFireIdle({ now: at(TH), lastActivityAt: T0, gate: false }), false)
})

test('shouldFireIdle: 门控未显式给 true 也不触发（防漏传）', () => {
  assert.equal(shouldFireIdle({ now: at(TH), lastActivityAt: T0 }), false)
})

test('shouldFireIdle: gate=true 且到阈值才触发', () => {
  assert.equal(shouldFireIdle({ now: at(TH), lastActivityAt: T0, gate: true }), true)
  assert.equal(shouldFireIdle({ now: at(TH - 1), lastActivityAt: T0, gate: true }), false)
})

test('shouldFireIdle: 后台忙不触发', () => {
  assert.equal(
    shouldFireIdle({ now: at(TH), lastActivityAt: T0, gate: true, backgroundActive: true }),
    false,
  )
  assert.equal(
    shouldFireIdle({ now: at(TH), lastActivityAt: T0, gate: true, backgroundActive: false }),
    true,
  )
})

test('shouldFireIdle: 一次性令牌已消费不重复触发', () => {
  assert.equal(
    shouldFireIdle({ now: at(TH), lastActivityAt: T0, gate: true, alreadyFired: true }),
    false,
  )
})

test('shouldFireIdle: 静音/在场优先级高于后台与时间（多重抑制组合）', () => {
  const base = { now: at(TH * 10), lastActivityAt: T0, backgroundActive: true, alreadyFired: true }
  assert.equal(shouldFireIdle({ ...base, gate: false }), false)
})

// --------------------------------------------------------------- 开关（默认关闭）

test('isIdleFeatureEnabled: 仅字符串 1 开启，其余关闭', () => {
  assert.equal(isIdleFeatureEnabled({}), false)
  assert.equal(isIdleFeatureEnabled({ [IDLE_ENV_FLAG]: '0' }), false)
  assert.equal(isIdleFeatureEnabled({ [IDLE_ENV_FLAG]: 'true' }), false)
  assert.equal(isIdleFeatureEnabled({ [IDLE_ENV_FLAG]: '1' }), true)
})

test('tracker 默认关闭：不设 DSH_NOTIFICATION_IDLE=1 时永远不触发', (t) => {
  const prev = process.env[IDLE_ENV_FLAG]
  delete process.env[IDLE_ENV_FLAG]
  t.after(() => {
    if (prev === undefined) delete process.env[IDLE_ENV_FLAG]
    else process.env[IDLE_ENV_FLAG] = prev
  })

  // 固定时钟：起点 0，直接跳到 10 分钟后求值。
  let current = 0
  const tracker = createIdleTracker({ thresholdMs: TH, now: () => current })
  current = TH * 10
  assert.equal(tracker.evaluate(false, true), false)
  assert.equal(tracker.isFired(), false)
  assert.equal(isIdleFeatureEnabled(), false)
})

// --------------------------------------------------------------- 状态机（注入时钟）

test('tracker: 未到阈值不触发，到阈值触发，重复 evaluate 不重复触发', () => {
  let current = 0
  const tracker = createIdleTracker({ thresholdMs: TH, now: () => current, enabled: true })

  current = TH - 1
  assert.equal(tracker.evaluate(false, true), false)
  assert.equal(tracker.isFired(), false)

  current = TH
  assert.equal(tracker.evaluate(false, true), true)
  assert.equal(tracker.isFired(), true)

  current = TH * 5
  assert.equal(tracker.evaluate(false, true), false) // 一次性锁死
  assert.equal(tracker.evaluate(false, true), false)
})

test('tracker: 新活动后重置（触发后再fire一次）', () => {
  let current = 0
  const tracker = createIdleTracker({ thresholdMs: TH, now: () => current, enabled: true })

  current = TH
  assert.equal(tracker.evaluate(false, true), true)

  // 用户回来了（活动），再走开 60s → 可再次提醒
  tracker.markActivity()
  current = TH * 2
  assert.equal(tracker.isFired(), false)
  assert.equal(tracker.evaluate(false, true), true)
})

test('tracker: 待触发期间有新活动会重新计时（推迟打扰）', () => {
  let current = 0
  const tracker = createIdleTracker({ thresholdMs: TH, now: () => current, enabled: true })

  current = TH - 5_000
  assert.equal(tracker.evaluate(false, true), false)

  // 用户在 55s 时按键 → 起点刷新，再过 10s（累计 65s）仍不该触发
  tracker.markActivity()
  current = TH + 10_000
  assert.equal(tracker.evaluate(false, true), false)

  // 直到新起点 + 60s 才触发
  current = TH - 5_000 + 10_000 + TH
  assert.equal(tracker.evaluate(false, true), true)
})

test('tracker: 后台忙不消费一次性令牌（排空后可再判定）', () => {
  let current = 0
  const tracker = createIdleTracker({ thresholdMs: TH, now: () => current, enabled: true })

  current = TH
  assert.equal(tracker.evaluate(true, true), false) // 后台忙：不触发
  assert.equal(tracker.isFired(), false)
  assert.equal(tracker.evaluate(false, true), true) // 排空后：触发
})

test('tracker: 静音/在场（gate=false）不消费一次性令牌', () => {
  let current = 0
  const tracker = createIdleTracker({ thresholdMs: TH, now: () => current, enabled: true })

  current = TH
  assert.equal(tracker.evaluate(false, false), false) // 静音/在场
  assert.equal(tracker.isFired(), false)
  current = TH * 2
  assert.equal(tracker.evaluate(false, true), true) // 解除静音后仍可触发
})

test('tracker: 固定时间戳注入（now 传数字）与 markActivity(at) 显式时间', () => {
  const tracker = createIdleTracker({ thresholdMs: TH, now: T0, enabled: true })
  assert.equal(tracker.snapshot().lastActivityAt, T0)
  assert.equal(tracker.evaluate(false, true), false) // now 冻结在 T0，未到阈值

  tracker.markActivity(T0 - TH)
  assert.equal(tracker.evaluate(false, true), true)
})

test('tracker: snapshot 暴露可读状态', () => {
  let current = T0
  const tracker = createIdleTracker({ thresholdMs: TH, now: () => current, enabled: true })
  current = T0 + 30_000
  const snap = tracker.snapshot()
  assert.equal(snap.lastActivityAt, T0)
  assert.equal(snap.elapsedMs, 30_000)
  assert.equal(snap.enabled, true)
  assert.equal(snap.fired, false)
})
