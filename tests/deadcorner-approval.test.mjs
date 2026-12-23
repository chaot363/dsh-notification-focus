// origin: opencode/muse-ember | 2026-12-11T13:40:00+08:00 | 死角审查第二批集成测试：票保留重试、无 callId 不签死票
//
// 背景（2026-12-11 死角审查）:
//  P3-2 令牌先消费后找 waiter：waiter 不可兑现时票被烧、无退路。修为先 peek、
//       确认可兑现才 consume；保留的票再点要能重试（哈希重置）。
//  P2-2 approval/asked 无 callId 时拒绝按钮必死：票照签、waiter 永不建。
//       修为签票前要求 waiter 真可兑现，否则只出聚焦按钮。
// 沙箱：TEMP 与 STATE_DIR 都指到临时目录，动作文件/诊断/设置绝不碰真实环境。
import './_test-env.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const sandbox = mkdtempSync(join(tmpdir(), 'dshnotify-deadcorner-'))
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
process.env.DSH_NOTIFICATION_APPROVAL_BUTTONS = '1'
process.env.DSH_NOTIFICATION_STATE_DIR = sandbox
process.env.TEMP = sandbox

const here = dirname(fileURLToPath(import.meta.url))
const mod = await import('file://' + resolve(here, '..', 'index.js').replace(/\\/g, '/'))

after(() => {
  try { rmSync(sandbox, { recursive: true, force: true }) } catch { /* ignore */ }
})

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
const scope = {
  effect: (fn) => { try { fn() } catch { /* ignore */ } return () => {} },
  commands: { register: () => () => {} },
  typertGateway: null,
}
for (const { cb } of injectCalls) cb(scope)

const session1 = { id: 'sess-dead1', header: { title: 'S1' } }
const session2 = { id: 'sess-dead2', header: { title: 'S2' } }
const actionFile = join(sandbox, 'dsh-notify-action.json')

function fireAsked(session, data) {
  for (const fn of handlers['session/event'] || []) {
    fn(session, { type: 'approval/asked', data })
  }
}

async function waterfall(req) {
  const hs = handlers['approval/request'] || []
  let i = 0
  const next = async () => (i < hs.length ? hs[i++](req, next) : 'allowed-once')
  return next()
}

function extractRejectToken(actionsXml) {
  const m = /op=reject&t=([A-Za-z0-9_-]{16,128})/.exec(String(actionsXml || '').replace(/&amp;/g, '&'))
  return m ? m[1] : null
}

function writeRejectAction(token, key) {
  // ts 固定：两次写入内容逐字节相同，专测"票保留时清哈希、相同内容再点能重试"
  writeFileSync(actionFile, JSON.stringify({
    v: 1, op: 'reject', token, key,
    callId: null, sessionId: null, toolName: null, argsHash: null, minutes: null, ts: 1700000000000,
  }), 'utf8')
}

test('P3-2: waiter 不可兑现时票不烧，waiter 回来后同内容重试能兑现', async () => {
  fireAsked(session1, { id: 'U-KEEP', callId: 'C-KEEP', toolName: 'Bash', reason: 'x' })
  const wf1 = waterfall({ callId: 'C-KEEP', toolName: 'Bash', reason: 'x' })
  const toast = mod.__test.buildApprovalToast('C-KEEP')
  const token = extractRejectToken(toast.actionsXml)
  assert.ok(token, '有可兑现 waiter 时应签出拒绝票：' + toast.actionsXml)
  // 先把 waiter 消费掉（模拟点击到达时 waiter 已不可用）
  assert.equal(mod.__test.triggerReject('U-KEEP'), true)
  assert.equal(await wf1, 'rejected')
  // 点按钮：waiter 不可兑现——票必须保留、动作文件被删
  writeRejectAction(token, 'U-KEEP')
  mod.__test.onAction()
  assert.equal(existsSync(actionFile), false, '处理完动作文件应删掉')
  // waiter 回来（新一轮 waterfall），同内容再点：保留的票应能兑现
  const wf2 = waterfall({ callId: 'C-KEEP', toolName: 'Bash', reason: 'x' })
  writeRejectAction(token, 'U-KEEP')
  mod.__test.onAction()
  assert.equal(await wf2, 'rejected', '保留的票在 waiter 回来后必须能兑现（没被首次点击烧掉）')
})

test('P2-2: asked 无 callId 且无 waiter 时不签拒绝票（不出死按钮）', () => {
  fireAsked(session2, { id: 'U-NOCALL', toolName: 'Bash', reason: 'x' })
  const toast = mod.__test.buildApprovalToast('Bash')
  assert.ok(toast, 'toast 应能构造')
  assert.ok(!String(toast.actionsXml).includes('op=reject'),
    '无可兑现 waiter 时不得签拒绝票：' + toast.actionsXml)
})

test('多实例归属：动作文件带其它实例 iid 时跳过且不删除；无 iid 保持旧行为', () => {
  // 另一个实例写的动作文件：本实例既不处理也不删除（对方还要消费它）。
  writeFileSync(actionFile, JSON.stringify({ v: 1, op: 'off', token: 'x'.repeat(16), iid: 'another-instance' }), 'utf8')
  mod.__test.onAction()
  assert.equal(existsSync(actionFile), true, '不是本实例的动作绝不删除')
  // 旧 handler 不写 iid：向后兼容，照旧处理并删除（内容变化才会重新处理）。
  writeFileSync(actionFile, JSON.stringify({ v: 1, op: 'off', token: 'x'.repeat(16) }), 'utf8')
  mod.__test.onAction()
  assert.equal(existsSync(actionFile), false, '无 iid 保持旧行为')
})
