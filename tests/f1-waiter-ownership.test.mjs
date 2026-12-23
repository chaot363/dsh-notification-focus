// origin: opencode/subq-savant-1.4 | 2026-12-11T07:45:00+08:00 | C1-2 F1：审批 waiter 归属回归（同 callId 两会话不串线）
//
// 旧缺陷：approveWaiters/rejectWaiters 是 Map<裸 callId, [resolve]>，两条并发审批恰好同 callId
// 时共享同一个数组。A 的按钮点击 shift() 到 B 的 resolve → B 的审批被兑现（沙箱实测
// pA=PENDING pB=RESOLVED:allowed-once），B 的 toast 可能从未显示。
//
// 本文件锁三件事：
//   1) 两会话/两审批同 callId：A 点击只兑现 A 的 waterfall，B 的 waiter 不受影响、仍可兑现；
//   2) answerer 先到（askedId 未知）时 waiter 建在 callId 池，asked 到达后关联到 askedId（不丢）；
//   3) reject 通道同样不串线。
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import './_test-env.mjs'

process.env.DSH_NOTIFICATION_NO_TOAST = '1'
process.env.DSH_NOTIFICATION_APPROVAL_BUTTONS = '1'
process.env.DSH_NOTIFICATION_APPROVE = '1'

const here = dirname(fileURLToPath(import.meta.url))
const pluginPath = resolve(here, '..', 'index.js')

const handlers = {}
const ctx = {
  on: (e, fn) => { (handlers[e] ||= []).push(fn); return () => {} },
  effect: (fn) => { fn(); return () => {} },
  logger: { warn() {}, error() {}, info() {} },
  webServer: { register: () => () => {} },
  connection: { requestRejection: () => undefined },
}
const mod = await import('file://' + pluginPath.replace(/\\/g, '/'))
mod.apply(ctx)
const t = mod.__test

function fireAsked(id, callId, toolName = 'Bash') {
  for (const fn of handlers['session/event'] || []) {
    fn({ id: 'sess-' + id, header: { title: 'S' } }, { type: 'approval/asked', data: { id, callId, toolName, reason: 'x' } })
  }
}

// 与 approval-veto 同款 waterfall 驱动器：每个 answerer 槽只允许 next() 一次。
function waterfall(req, downstream = 'allowed-once') {
  const hs = handlers['approval/request'] || []
  let i = 0
  const next = async () => (i < hs.length ? hs[i++](req, next) : downstream)
  return next()
}

// 未修复时 A 的 waterfall 永远不会 settle：用超时哨兵让测试失败而不是挂住。
const TIMEOUT = Symbol('timeout')
function withTimeout(p, ms = 500) {
  return Promise.race([p, new Promise((r) => setTimeout(() => r(TIMEOUT), ms))])
}
const tick = () => new Promise((r) => setImmediate(r))

test('A click only fulfills A when two approvals share one callId; B stays pending', async () => {
  // 交错顺序（真实并发可达）：B 的 answerer 先到 → B 的 asked → A 的 asked → A 的 answerer。
  // 旧实现两者共享同一数组 [rB, rA]，A 点击 shift 到 rB，把 B 的审批兑现。
  // downstream 永不裁决：结果只可能来自点击，能区分"兑现了谁的 promise"。
  const wfB = waterfall({ callId: 'dup-F1', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))
  await tick() // answerer 的 next() 链（含 pending 登记）走微任务
  fireAsked('askedB-F1', 'dup-F1')
  fireAsked('askedA-F1', 'dup-F1')
  const wfA = waterfall({ callId: 'dup-F1', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))

  assert.equal(t.triggerApprove('dup-F1'), true, "A's approve waiter must exist (callId fallback)")
  assert.equal(await withTimeout(wfA), 'allowed-once', 'A click must fulfill A, not B')
  // B 的 waiter 不受 A 点击影响，仍能独立兑现
  assert.equal(t.triggerApprove('askedB-F1'), true, "B's waiter must survive A's click")
  assert.equal(await withTimeout(wfB), 'allowed-once', 'B click must still fulfill B')
})

test('reject channel: A click only vetoes A, B waiter stays intact', async () => {
  const wfB = waterfall({ callId: 'dup-F1R', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))
  await tick()
  fireAsked('askedBR-F1', 'dup-F1R')
  fireAsked('askedAR-F1', 'dup-F1R')
  const wfA = waterfall({ callId: 'dup-F1R', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))

  assert.equal(t.triggerReject('dup-F1R'), true, "A's reject waiter must exist (callId fallback)")
  assert.equal(await withTimeout(wfA), 'rejected', 'A reject must veto A only')
  assert.equal(t.triggerReject('askedBR-F1'), true, "B's reject waiter must survive A's click")
  assert.equal(await withTimeout(wfB), 'rejected', 'B reject must still veto B')
})

test('answerer-first waiter is linked to askedId without loss', async () => {
  // downstream 永不裁决：结果只可能来自点击（与同文件其它用例一致）。
  const wf = waterfall({ callId: 'early-F1', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))
  await tick()
  // asked 还没来：waiter 先按裸 callId 建
  fireAsked('askedEarly-F1', 'early-F1')
  // asked 到达后必须能通过 askedId 兑现（关联而不是覆盖/丢弃）
  assert.equal(t.triggerApprove('askedEarly-F1'), true, 'approve waiter must be linked to askedId')
  assert.equal(await withTimeout(wf), 'allowed-once')
})
