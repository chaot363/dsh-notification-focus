// origin: opencode-agent/hy4-flash-free | 2026-11-26T18:10:00+08:00 | 运行时测试：prepend answerer 的拒绝 veto 真的生效（防止死代码假通过）

import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import './_test-env.mjs'

process.env.DSH_NOTIFICATION_NO_TOAST = '1'
process.env.DSH_NOTIFICATION_APPROVAL_BUTTONS = '1'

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

function fireAsked(id, callId, header = { title: 'S' }) {
  for (const fn of handlers['session/event'] || []) {
    fn({ id: 'sess-1', header }, { type: 'approval/asked', data: { id, callId, toolName: 'Bash', reason: 'delete env' } })
  }
}

async function waterfall(req, downstream = 'allowed-once') {
  const hs = handlers['approval/request'] || []
  let i = 0
  const slots = [] // 每个 answerer 槽只能调用 next() 一次（cordis 的 called 守卫）
  const next = async () => {
    const slot = i
    slots.push(slot)
    return i < hs.length ? hs[i++](req, next) : downstream
  }
  const outcome = await next()
  return { outcome, nextOncePerSlot: new Set(slots).size === slots.length }
}

test('a real reject veto wins inside the original waterfall', async () => {
  fireAsked('U-VETO', 'C-VETO')
  const pending = waterfall({ callId: 'C-VETO', toolName: 'Bash', reason: 'delete env' })
  // veto 是在 answerer 同步执行时创建的，所以可以立刻触发
  assert.equal(mod.__test.triggerReject('U-VETO'), true, 'veto waiter must exist')
  const outcome = await pending
  assert.equal(outcome.outcome, 'rejected', 'reject click must veto the decision')
  assert.equal(outcome.nextOncePerSlot, true, 'next() must be called once per slot')
})

test('approve waiter exists synchronously even before the toast grace window', async () => {
  // 回归 P0：之前 waiter 只在 6s 后 toast 签发令牌时才登记，导致点击批准永远 dropped
  fireAsked('U-GRANT', 'C-GRANT')
  const pending = waterfall({ callId: 'C-GRANT', toolName: 'Bash', reason: 'delete env' })
  assert.equal(mod.__test.triggerApprove('U-GRANT'), true, 'grant waiter must exist at request time')
  const r = await pending
  assert.equal(r.outcome, 'allowed-once', 'approve must resolve inside the original waterfall')
  assert.equal(r.nextOncePerSlot, true)
})

test('approve waiter exists even when answerer runs before approval/asked', async () => {
  // 回归真实故障：点击日志显示 verdict=ok waiters=0，因为 waiter 只在 asked/pending 就绪后才建
  const pending = waterfall({ callId: 'C-EARLY', toolName: 'Bash', reason: 'delete env' })
  assert.equal(mod.__test.triggerApprove('C-EARLY'), true, 'waiter must be keyed by callId when askedId unknown')
  const r = await pending
  assert.equal(r.outcome, 'allowed-once')
})

test('no pending toast means the request passes through untouched', async () => {
  const r = await waterfall({ callId: 'C-NONE', toolName: 'Bash', reason: 'delete env' })
  assert.equal(r.outcome, 'allowed-once', 'downstream UI decides when no waiter exists')
  assert.equal(r.nextOncePerSlot, true)
})

test('subagent approval never gets a reject waiter', async () => {
  fireAsked('U-SUB', 'C-SUB', { title: 'sub', origin: 'subagent' })
  assert.equal(mod.__test.triggerReject('U-SUB'), false)
  const r = await waterfall({ callId: 'C-SUB', toolName: 'Bash', reason: 'x' })
  assert.equal(r.outcome, 'allowed-once')
})

test('late second veto is a no-op after the decision', async () => {
  fireAsked('U-LATE', 'C-LATE')
  const pending = waterfall({ callId: 'C-LATE', toolName: 'Bash', reason: 'x' })
  assert.equal(mod.__test.triggerReject('U-LATE'), true)
  await pending
  assert.equal(mod.__test.triggerReject('U-LATE'), false, 'waiter already consumed')
})

test('waterfall settles via downstream: this request\'s veto/grant waiters are removed', async () => {
  fireAsked('U-CLEAN', 'C-CLEAN')
  const r = await waterfall({ callId: 'C-CLEAN', toolName: 'Bash', reason: 'x' })
  assert.equal(r.outcome, 'allowed-once')
  // 修复前：race 结算后 waiter 仍留在池里，迟到点击会兑现一个已结束的审批。
  assert.equal(mod.__test.triggerReject('U-CLEAN'), false, '结算后不得留下可兑现的 veto waiter')
  assert.equal(mod.__test.triggerApprove('U-CLEAN'), false, '结算后不得留下可兑现的 grant waiter')
})

test('answerer-first: waiter claimed by askedId is retired from both pools after settlement', async () => {
  const pending = waterfall({ callId: 'C-RETIRE', toolName: 'Bash', reason: 'x' })
  // answerer 先建裸 callId waiter；asked 到达后同一对象被认领进 askedId 池（两个数组都挂着它）。
  fireAsked('U-RETIRE', 'C-RETIRE')
  const r = await pending
  assert.equal(r.outcome, 'allowed-once')
  // finally 必须置 done 并从 owner 键也摘掉：否则 askedId 池里还留着一张可兑现的死票。
  assert.equal(mod.__test.triggerReject('U-RETIRE'), false, 'askedId 池不得留下可兑现 waiter')
  assert.equal(mod.__test.triggerApprove('U-RETIRE'), false)
})
