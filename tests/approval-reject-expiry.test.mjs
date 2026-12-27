// origin: lead/deepseek-v4.1-flash | 2026-11-26T22:40:00+08:00 | 拒绝按钮真机失效回归：令牌 TTL 必须覆盖"人不在、回来再点"的窗口
//
// 2026-11-26 首次真人点击事故：审批在用户离开时弹出，用户回来点"拒绝"，令牌早已按 2 分钟过期，
// 点击静默无效、应用内卡片仍待批准。这里把这个场景钉成测试，并把"静默失败"改成有日志的断言。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

process.env.DSH_NOTIFICATION_NO_TOAST = '1'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const A = await import('file://' + resolve(root, 'approval-actions.js').replace(/\\/g, '/'))
const hostSrc = ['index.js', 'approval-flow.js', 'routes.js'].map((f) => readFileSync(resolve(root, f), 'utf8').replace(/\r\n/g, '\n')).join('\n')
const { MAX_TTL_MS } = A

function makeStore() {
  let t = 1000000
  let counter = 0
  const store = A.createApprovalActionStore({
    now: () => t,
    randomBytes: (n) => { counter += 1; return Buffer.alloc(n, counter) },
  })
  return { store, advance: (ms) => { t += ms } }
}

test('reject token window covers an away-and-return click', () => {
  // 用户在外面看到通知、十几分钟后回来点，必须还有效
  assert.ok(MAX_TTL_MS >= 10 * 60 * 1000, 'a 2-minute window is unusable for an away user')
})

test('token stays valid for 10 minutes, dies after the ceiling', () => {
  const { store, advance } = makeStore()
  const token = store.issue('asked-away')
  advance(10 * 60 * 1000)
  assert.equal(store.consume(token, 'asked-away'), true, 'a 10-minute-late click must still be accepted')

  const late = store.issue('asked-late')
  advance(MAX_TTL_MS + 1)
  assert.equal(store.consume(late, 'asked-late'), false, 'past the ceiling the token must be dead')
})

test('a decided approval still kills its token immediately', () => {
  // 长 TTL 不扩大权限：裁决后必须立刻失效，迟到点击不能改判
  const { store, advance } = makeStore()
  const token = store.issue('asked-decided')
  advance(60 * 1000)
  assert.equal(store.revokeKey('asked-decided'), 1)
  assert.equal(store.consume(token, 'asked-decided'), false)
})

test('host uses the shared TTL constant, no hard-coded 2 minutes left', () => {
  assert.ok(hostSrc.includes('const REJECT_TOKEN_TTL_MS = 30 * 60 * 1000'))
  assert.ok(hostSrc.includes('createApprovalActionStore({ ttlMs: REJECT_TOKEN_TTL_MS, now: monotonicNow })'))
  assert.ok(!hostSrc.includes('120000'), 'no stale 120000ms reject TTL')
})

test('a dropped reject click is logged instead of failing silently', () => {
  assert.ok(hostSrc.includes('function actionDiag('), 'action diagnostics missing')
  const start = hostSrc.indexOf('function actionDiag(')
  const body = hostSrc.slice(start, start + 320)
  assert.ok(!body.includes('DIAGNOSTICS'), 'action diagnostics must be always-on, not gated by DSH_NOTIFICATION_DIAG')
  assert.ok(hostSrc.includes('reject dropped: verdict='), 'a failed click must leave a trace')
  assert.ok(hostSrc.includes('reject delivered:') || hostSrc.includes('reject delivered (linux):'), 'a successful click must leave a trace')
})

test('registering an approval never clobbers an existing veto waiter', () => {
  // 修复：answerer 可能已用 callId 建好 waiter，asked 到达时认领同一 waiter 对象，绝不覆盖
  // F1：从"共享同一数组"改为"认领对象并记 owner"，行为断言（不丢 resolve）不变；
  // 运行时覆盖见 f1-waiter-ownership.test.mjs。
  assert.ok(hostSrc.includes('const claimWaiter = (map, poolKey, askedId) =>'))
  assert.ok(hostSrc.includes('if (!own.includes(waiter)) own.push(waiter)'))
  assert.ok(hostSrc.includes('&& !rejectWaiters.has(event.data.id)'))
})
