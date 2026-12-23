// origin: opencode/subq-savant-1.4 | 2026-12-11T09:05:00+08:00 | P1-1：双 answerer 先于 asked 时不得跨审批兑现（fail-closed）
//
// round3 独立探针发现的缺陷：两个会话恰好同 callId、两个 answerer 都先于 asked 到达时，
// A 的 approval/asked 按 FIFO 认领了 B 的 waiter（owner=A）；点击 A 实际兑现的是 B 的 waterfall
// （探针实测 {"clicked":true,"winner":"B"}）。
//
// 修复口径：未认领 waiter 多于一个时无法归属（answerer 与 asked 之间没有共享身份字段），
// 不认领、也不兑现（fail-closed）。按钮静默无效，应用内卡片仍可裁决；但绝不跨审批兑现。
// 单个 answerer-first 的正常流程（唯一未认领）必须照常工作。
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

// 与 f1-waiter-ownership 同款 waterfall 驱动器：每个 answerer 槽只允许 next() 一次。
function waterfall(req, downstream = 'allowed-once') {
  const hs = handlers['approval/request'] || []
  let i = 0
  const next = async () => (i < hs.length ? hs[i++](req, next) : downstream)
  return next()
}

const TIMEOUT = Symbol('timeout')
const withTimeout = (p, ms = 300) => Promise.race([p, new Promise((r) => setTimeout(() => r(TIMEOUT), ms))])
const tick = () => new Promise((r) => setImmediate(r))

test('round3 probe: two answerers first, only A asked, A approve click must not fulfill B', async () => {
  // 两个 answerer 都先跑（真实并发可达：插件注释明确 answerer 常先于 asked）。
  const wfB = waterfall({ callId: 'dup-AMB1', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))
  await tick()
  const wfA = waterfall({ callId: 'dup-AMB1', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))
  await tick()
  // 只发 A 的 asked；池里两个未认领 waiter，无法归属 → 不认领。
  fireAsked('askedA-AMB1', 'dup-AMB1')

  const clicked = t.triggerApprove('askedA-AMB1')
  assert.equal(clicked, false, 'ambiguous pool: click must be silently dropped (fail-closed)')
  assert.equal(await withTimeout(wfB), TIMEOUT, "A's click must never fulfill B's waterfall")
  assert.equal(await withTimeout(wfA), TIMEOUT, 'fail-closed: A is not fulfilled either (in-app card still decides)')
})

test('round3 probe variant: both asked arrive out of order, A approve click still must not fulfill B', async () => {
  const wfB = waterfall({ callId: 'dup-AMB2', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))
  await tick()
  const wfA = waterfall({ callId: 'dup-AMB2', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))
  await tick()
  fireAsked('askedA-AMB2', 'dup-AMB2') // A 的 asked 先于 B
  fireAsked('askedB-AMB2', 'dup-AMB2')

  assert.equal(t.triggerApprove('askedA-AMB2'), false, 'still ambiguous after both asked: no delivery')
  assert.equal(await withTimeout(wfB), TIMEOUT, "A's click must never fulfill B's waterfall")
  assert.equal(t.triggerApprove('askedB-AMB2'), false, 'B click is also fail-closed in an ambiguous pool')
  assert.equal(await withTimeout(wfA), TIMEOUT, "B's click must never fulfill A's waterfall")
})

test('round3 probe (reject channel): A reject click must not veto B', async () => {
  const wfB = waterfall({ callId: 'dup-AMB3', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))
  await tick()
  const wfA = waterfall({ callId: 'dup-AMB3', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))
  await tick()
  fireAsked('askedA-AMB3', 'dup-AMB3')

  assert.equal(t.triggerReject('askedA-AMB3'), false, 'ambiguous pool: reject click dropped')
  assert.equal(await withTimeout(wfB), TIMEOUT, "A's reject must never veto B's waterfall")
  assert.equal(await withTimeout(wfA), TIMEOUT, 'A is not vetoed either (fail-closed)')
})

test('single answerer-first still works: one unclaimed waiter is claimed and delivered', async () => {
  // downstream 永不裁决：结果只可能来自点击（与同文件其它用例一致）。
  const wf = waterfall({ callId: 'early-AMB4', toolName: 'Bash', reason: 'x' }, new Promise(() => {}))
  await tick()
  fireAsked('askedEarly-AMB4', 'early-AMB4')
  assert.equal(t.triggerApprove('askedEarly-AMB4'), true, 'unique unclaimed waiter must be linked to askedId')
  assert.equal(await withTimeout(wf), 'allowed-once')
})
