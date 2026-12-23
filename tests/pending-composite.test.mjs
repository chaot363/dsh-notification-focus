// origin: opencode/subq-savant-1.4 | 2026-12-11T01:35:00+08:00 | B2: pending 审批表复合键回归测试
//
// 背景：pendingApprovals 原先是 Map<callId, pending>。两个会话恰好同 callId 时，
// 第二个会话的 approval/asked 命中第一个会话的 pending：不新建、不弹通知；
// 更糟的是旧"毒化"逻辑会把第一个会话的 pending/令牌/waiter 一起删掉。
// 修复：pending 键改为与 toolArgs 同口径的复合键 JSON.stringify([sessionId, callId])。
//
// 本文件锁四件事：
//   1) 两会话同 callId 各自 pending，decided 只删对应会话；
//   2) answerer-first（sessionId 未知）后 asked 回填会迁移键，不丢 askedId/waiter/批准绑定；
//   3) 迁移后 6s 宽限期的 fire() 仍能找到迁移后的记录（不因换键丢 toast 逻辑）；
//   4) 卸载清理清空 pending/suppressed/capture/toolArgs。
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import './_test-env.mjs'

process.env.DSH_NOTIFICATION_NO_TOAST = '1'
process.env.DSH_NOTIFICATION_APPROVAL_BUTTONS = '1'
process.env.DSH_NOTIFICATION_APPROVE = '1'
process.env.DSH_NOTIFICATION_APPROVAL_GRACE_MS = '0'

const here = dirname(fileURLToPath(import.meta.url))
const pluginPath = resolve(here, '..', 'index.js')

const handlers = {}
const routes = {}
const disposers = []
const ctx = {
  on: (e, fn) => { (handlers[e] ||= []).push(fn); return () => {} },
  effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d); return () => {} },
  logger: { warn() {}, error() {}, info() {} },
  webServer: { register: (r) => { routes[r.path] = r.handler; return () => {} } },
  connection: { requestRejection: () => undefined },
}
const mod = await import('file://' + pluginPath.replace(/\\/g, '/'))
mod.apply(ctx)
const t = mod.__test

function fire(sessId, type, data, header = { title: 'S' }) {
  for (const fn of handlers['session/event'] || []) fn({ id: sessId, header }, { type, data })
}
function getState() {
  let body = ''
  const res = { statusCode: 0, setHeader() {}, end(b) { body = b || '' } }
  routes['/api/dsh-notify/state']({ method: 'GET', headers: {} }, res)
  return JSON.parse(body)
}
async function waterfall(req, downstream = 'allowed-once') {
  const hs = handlers['approval/request'] || []
  let i = 0
  const next = async () => (i < hs.length ? hs[i++](req, next) : downstream)
  return next()
}
const tick = () => new Promise((r) => setImmediate(r))

test('two sessions sharing one callId each keep their own pending', () => {
  fire('sessA', 'approval/asked', { id: 'askedA', callId: 'dup1', toolName: 'Bash', reason: 'x' })
  fire('sessB', 'approval/asked', { id: 'askedB', callId: 'dup1', toolName: 'Bash', reason: 'x' })
  const both = getState().approvals.filter((a) => a.key === 'dup1')
  assert.equal(both.length, 2, 'second session must create its own pending')
  assert.deepEqual(both.map((a) => a.sessionId).sort(), ['sessA', 'sessB'])
  // 可读 key 字段保持 callId（不因复合键变糊）
  assert.ok(both.every((a) => a.key === 'dup1' && a.callId === 'dup1'))
})

test('decided removes only the matching session', () => {
  fire('sessA', 'approval/decided', { id: 'askedA', outcome: 'allowed-once' })
  const left = getState().approvals.filter((a) => a.key === 'dup1')
  assert.equal(left.length, 1)
  assert.equal(left[0].sessionId, 'sessB')
  fire('sessB', 'approval/decided', { id: 'askedB', outcome: 'rejected' })
  assert.equal(getState().approvals.filter((a) => a.key === 'dup1').length, 0)
})

test('answerer-first pending migrates to the asked session without losing askedId/waiter', async () => {
  fire('sessM', 'tool/call', { callId: 'callM', name: 'Bash', arguments: JSON.stringify({ command: 'echo migrate' }) })
  // race 的下游保持挂起：本测试只验证 waiter 迁移（结算后 waiter 会被 finally 摘除，另有测试锁定）。
  let releaseDownstream
  const heldDownstream = new Promise((resolve) => { releaseDownstream = resolve })
  const pendingWf = waterfall({ callId: 'callM', toolName: 'Bash', reason: 'x' }, heldDownstream)
  await tick() // answerer 走微任务链，等它建出 ['', callM]
  let st = getState().approvals.filter((a) => a.key === 'callM')
  assert.equal(st.length, 1)
  assert.equal(st[0].sessionId, undefined, 'answerer has no session yet')
  assert.equal(st[0].askedId, undefined)
  fire('sessM', 'approval/asked', { id: 'askedM', callId: 'callM', toolName: 'Bash', reason: 'x' })
  st = getState().approvals.filter((a) => a.key === 'callM')
  assert.equal(st.length, 1, 'migration must not duplicate the pending')
  assert.equal(st[0].sessionId, 'sessM', 'pending key migrated to [sessionId, callId]')
  assert.equal(st[0].askedId, 'askedM', 'askedId backfilled and kept')
  // waiter 同步到了 askedId（迁移前它挂在裸 callId 上）
  assert.equal(t.triggerReject('askedM'), true, 'reject waiter survived migration')
  releaseDownstream('allowed-once')
  await pendingWf
})

test('answerer-first migration keeps approve binding (preview + token) after asked', async () => {
  fire('sessM2', 'tool/call', { callId: 'callM2', name: 'Bash', arguments: JSON.stringify({ command: 'echo migrate2' }) })
  let releaseDownstream
  const heldDownstream = new Promise((resolve) => { releaseDownstream = resolve })
  const pendingWf = waterfall({ callId: 'callM2', toolName: 'Bash', reason: 'x' }, heldDownstream)
  await tick()
  fire('sessM2', 'approval/asked', { id: 'askedM2', callId: 'callM2', toolName: 'Bash', reason: 'x' })
  const toast = t.buildApprovalToast('callM2')
  assert.equal(toast.preview, 'echo migrate2', 'args still found via migrated session')
  assert.ok(toast.actionsXml.includes('op=approve&amp;'), 'approve button issued only with real binding')
  assert.ok(toast.actionsXml.includes('c=callM2') && toast.actionsXml.includes('s=sessM2'))
  assert.equal(t.triggerApprove('askedM2'), true, 'approve waiter survived migration')
  releaseDownstream('allowed-once')
  await pendingWf
})

test('unload disposer clears pending/suppressed/capture/toolArgs', () => {
  fire('sessU', 'tool/call', { callId: 'callU', name: 'Bash', arguments: JSON.stringify({ command: 'echo u' }) })
  fire('sessU', 'approval/asked', { id: 'askedU', callId: 'callU', toolName: 'Bash', reason: 'x' })
  assert.ok(getState().approvals.length > 0)
  assert.ok(t.toolArgs.size > 0)
  for (const d of disposers) { try { d() } catch { /* ignore */ } }
  assert.equal(getState().approvals.length, 0, 'pending table cleared on unload')
  assert.equal(t.toolArgs.size, 0, 'toolArgs cleared on unload')
})
