// origin: lead/deepseek-v4.1-flash | 2026-11-27T00:00:00+08:00 | 通知里点拒绝后，应用内审批卡片必须跟着卸载
//
// 机制（复核子代理实证 + 我核验现行版 0.2.2-rc.5）：
//   prepend answerer race 胜出返回 rejected 时，DSH 已把 approval/request 转发给客户端，
//   那条远端事件永不结算 → 卡片挂着。网关自带的 cancelRemoteEvent 会向客户端推 cancel，
//   客户端 abort 投递 signal → PendingApproval.abort() → answerApproval 的 finally remove() → 卡片卸载。
// 这里锁两件事：① 只精确取消同一 callId 的那条；② 网关形状不对时绝不抛错（fail-open）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import './_test-env.mjs'

process.env.DSH_NOTIFICATION_NO_TOAST = '1'
process.env.DSH_NOTIFICATION_APPROVAL_BUTTONS = '1'

const here = dirname(fileURLToPath(import.meta.url))
const mod = await import('file://' + resolve(here, '..', 'index.js').replace(/\\/g, '/'))

function fakeGateway(entries) {
  const cancelled = []
  return {
    cancelled,
    gw: {
      pendingRemoteEvents: new Map(entries.map(([id, frame]) => [id, { id, frame }])),
      cancelRemoteEvent(pending, error) { cancelled.push({ pending, error }) },
    },
  }
}

function frame(callId, event = 'approval/request') {
  return { type: 'waterfall', event, eventId: 'e-' + callId, agentId: 'agent-1', request: { toolName: 'Bash', callId } }
}

test('cancels exactly the forwarded request of the rejected callId', () => {
  const { gw, cancelled } = fakeGateway([
    ['e-C1', frame('C1')],
    ['e-C2', frame('C2')],
  ])
  const ok = mod.__test.dismissInAppApproval({ callId: 'C2' }, gw)
  assert.equal(ok, true)
  assert.equal(cancelled.length, 1, 'must cancel one event only')
  assert.equal(cancelled[0].pending.frame.request.callId, 'C2')
  assert.ok(cancelled[0].error instanceof Error)
})

test('ignores other event types and unknown callIds', () => {
  const { gw, cancelled } = fakeGateway([
    ['e-X', frame('CX', 'session/event')],
    ['e-C3', frame('C3')],
  ])
  assert.equal(mod.__test.dismissInAppApproval({ callId: 'NOPE' }, gw), false)
  assert.equal(cancelled.length, 0)
})

test('fails open when the gateway shape is unknown (upgrade safety)', () => {
  assert.equal(mod.__test.dismissInAppApproval({ callId: 'C1' }, null), false)
  assert.equal(mod.__test.dismissInAppApproval({ callId: 'C1' }, {}), false)
  assert.equal(mod.__test.dismissInAppApproval({ callId: 'C1' }, { pendingRemoteEvents: new Map() }), false)
  assert.equal(mod.__test.dismissInAppApproval({ callId: 'C1' }, { pendingRemoteEvents: [], cancelRemoteEvent() {} }), false)
  assert.equal(mod.__test.dismissInAppApproval({}, { pendingRemoteEvents: new Map(), cancelRemoteEvent() {} }), false)
})

test('a throwing gateway never breaks the approval path', () => {
  const gw = {
    pendingRemoteEvents: new Map([['e-C9', { frame: frame('C9') }]]),
    cancelRemoteEvent() { throw new Error('boom') },
  }
  assert.equal(mod.__test.dismissInAppApproval({ callId: 'C9' }, gw), false)
})

// —— 端到端：真实驱动 prepend answerer，验证"拒绝胜出 + 卡片被取消"同时发生 ——
const handlers = {}
const injectCalls = []
const ctx = {
  on: (e, fn) => { (handlers[e] ||= []).push(fn); return () => {} },
  effect: (fn) => { fn(); return () => {} },
  logger: { warn() {}, error() {}, info() {} },
  webServer: { register: () => () => {} },
  connection: { requestRejection: () => undefined },
  inject: (deps, cb) => { injectCalls.push({ deps, cb }) },
}
mod.apply(ctx)

async function waterfall(req, downstream = 'allowed-once') {
  const hs = handlers['approval/request'] || []
  let i = 0
  const next = async () => (i < hs.length ? hs[i++](req, next) : downstream)
  return next()
}

test('reject from the toast also dismisses the in-app card', async () => {
  const { gw, cancelled } = fakeGateway([['e-CARD', frame('C-CARD')]])
  assert.ok(injectCalls.some(c => c.deps.includes('typertGateway')), 'apply() must request the optional gateway')
  // 真实 ctx.inject 回调拿到的是一层 scoped context：effect/commands 都要在，否则既有 /quiet 注册会抛
  const scope = {
    effect: (fn) => { try { fn() } catch { /* ignore */ } return () => {} },
    commands: { register: () => () => {} },
    typertGateway: gw,
  }
  for (const { cb } of injectCalls) cb(scope)

  for (const fn of handlers['session/event'] || []) {
    fn({ id: 'sess-card', header: { title: 'S' } }, { type: 'approval/asked', data: { id: 'U-CARD', callId: 'C-CARD', toolName: 'Bash', reason: 'x' } })
  }
  const pending = waterfall({ callId: 'C-CARD', toolName: 'Bash', reason: 'x' })
  assert.equal(mod.__test.triggerReject('U-CARD'), true, 'veto waiter must exist')
  assert.equal(await pending, 'rejected', 'the tool decision is still rejected')
  assert.equal(cancelled.length, 1, 'the in-app card must be cancelled at the same time')
  assert.equal(cancelled[0].pending.frame.request.callId, 'C-CARD')
})

test('deadcorner P2-1: two frames sharing one callId -> ambiguous, cancels NEITHER', () => {
  const { gw, cancelled } = fakeGateway([
    ['e-DUP-A', frame('DUP')],
    ['e-DUP-B', frame('DUP')],
    ['e-OTHER', frame('OTHER')],
  ])
  const ok = mod.__test.dismissInAppApproval({ callId: 'DUP' }, gw)
  assert.equal(ok, false, '歧义时 fail-closed：不许按首匹配收掉错卡')
  assert.equal(cancelled.length, 0, '两帧都不能被误取消')
  // 不歧义的 callId 仍正常取消
  assert.equal(mod.__test.dismissInAppApproval({ callId: 'OTHER' }, gw), true)
  assert.equal(cancelled.length, 1)
  assert.equal(cancelled[0].pending.frame.request.callId, 'OTHER')
})
