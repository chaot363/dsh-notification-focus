// origin: opencode-agent/hy4-flash-free | 2026-11-26T17:50:00+08:00 | 审批通知内"拒绝 + 去确认"按钮的安全测试

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import {
  createApprovalActionStore, validateRejectAction, buildDecisionActionXml,
  ALLOWED_OPS, OP_OPEN_APPROVAL,
} from '../approval-actions.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
// 归一化行尾：git 在 Windows 上按 autocrlf 检出 CRLF，会让下面的多行字面量断言假失败。
const readHost = (name) => readFileSync(resolve(root, name), 'utf8').replace(/\r\n/g, '\n')
const ROUTE_FILES = ['routes.js', 'routes/presence.js', 'routes/config.js', 'routes/health.js', 'routes/media.js', 'routes/history.js']
const host = ['index.js', 'approval-flow.js', ...ROUTE_FILES, 'delivery.js'].map(readHost).join('\n')

test('decision XML has exactly two buttons: reject and dsh://open confirm', () => {
  const store = createApprovalActionStore({ now: () => 1000 })
  const token = store.issue('asked-abc', 120000)
  const xml = buildDecisionActionXml({ askedId: 'asked-abc', token })
  assert.equal((xml.match(/<action /g) || []).length, 2)
  assert.ok(xml.includes('op=reject&amp;t=' + token + '&amp;k=asked-abc') || xml.includes('op=reject&t=' + token + '&k=asked-abc'))
  assert.ok(xml.includes('arguments="dsh://open"'))
  assert.ok(xml.includes('拒绝'))
  assert.ok(xml.includes('去 DSH 确认'))
  // Tier-1 平台小件：仅拒绝按钮红色（Critical），聚焦按钮不染色
  assert.ok(xml.includes('hint-buttonStyle="Critical"'), 'reject button must be Critical')
  assert.equal((xml.match(/hint-buttonStyle/g) || []).length, 1, 'only the reject button carries button style')
  // 红队 M20：不只要数次数，还要认按钮归属（Critical 挪到「去 DSH 确认」也必须被抓）
  const actionTags = xml.match(/<action [^>]*\/>/g) || []
  assert.equal(actionTags.length, 2)
  assert.match(actionTags[0], /arguments="dshnotify:\/\/act\?op=reject[^"]*"/, 'first action must be reject')
  assert.ok(actionTags[0].includes('hint-buttonStyle="Critical"'), 'Critical must belong to the reject action')
  assert.equal(actionTags[1].includes('hint-buttonStyle'), false, 'focus action must not be styled')
  assert.ok(!/<(approve|allow|decide)\b/i.test(xml))
})

test('decision XML fails closed on malformed token/key shape (no dead button in toast)', () => {
  // 红队 M21：畸形 token 不能被拼进 protocol URI（下游虽仍会校验，但用户会看到点了没反应的按钮）
  assert.equal(buildDecisionActionXml({ askedId: 'asked-abc', token: 'bad token!' }), '')
  assert.equal(buildDecisionActionXml({ askedId: 'bad id!', token: 'goodtoken1234567' }), '')
  assert.notEqual(buildDecisionActionXml({ askedId: 'asked-abc', token: 'goodtoken1234567' }), '', '合法形状必须仍产出按钮')
})

test('no grant op exists in navigation or decision validators', () => {
  assert.deepEqual([...ALLOWED_OPS], [OP_OPEN_APPROVAL])
  for (const forbidden of ['approve', 'allow', 'decide', 'allowed-once']) {
    assert.ok(!ALLOWED_OPS.includes(forbidden))
  }
})

test('reject validator consumes once, binds key, rejects replay and wrong key', () => {
  const store = createApprovalActionStore({ now: () => 1000 })
  const token = store.issue('asked-abc', 120000)
  const good = { op: 'reject', token, key: 'asked-abc' }
  assert.equal(validateRejectAction(good, { store }).ok, true)
  assert.equal(validateRejectAction(good, { store }).ok, false, 'replay must fail')
  const t2 = store.issue('asked-x', 120000)
  const wrong = validateRejectAction({ op: 'reject', token: t2, key: 'asked-y' }, { store })
  assert.equal(wrong.ok, false)
  assert.equal(validateRejectAction({ op: 'reject', token: t2, key: 'asked-x' }, { store }).ok, true, 'wrong-key attempt must not burn token')
  assert.equal(validateRejectAction({ op: 'approve', token: t2, key: 'asked-x' }, { store }).ok, false)
})

test('host answerer only vetoes in original waterfall and never calls decide/request', () => {
  assert.ok(host.includes('{ prepend: true }'))
  // F1：waiter 仍是每个 answerer 无条件创建的 promise；结构从裸数组 push 改为带归属的 pushWaiter。
  assert.ok(host.includes('const veto = new Promise((resolve) => { pushWaiter(h.rejectWaiters, waiterKey, resolve, askedId || null) })'))
  assert.ok(host.includes('const grant = new Promise((resolve) => { pushWaiter(h.approveWaiters, waiterKey, resolve, askedId || null) })'))
  // 拒绝/批准胜出后都顺手取消已转发给客户端的 remote event（收掉应用内卡片），
  // 裁决仍只在原 waterfall 内兑现；用户 2026-11-27 授权就地批准。
  assert.ok(host.includes('return Promise.race(['))
  assert.ok(host.includes('veto.then(() => {'))
  assert.ok(host.includes('grant.then(() => {'))
  assert.ok(host.includes("return 'allowed-once'"))
  assert.ok(host.includes('h.dismissInAppApproval(req)'))
  assert.ok(host.includes('Promise.resolve().then(next)'))
  assert.ok(!host.includes('ctx.approval.decide('))
  assert.ok(!host.includes('ctx.approval.request('))
})

test('handler whitelist accepts reject with k, stays ASCII and parses', () => {
  const script = readFileSync(resolve(root, 'notify-action-handler.ps1'), 'utf8')
  assert.ok(script.includes("$ValidOps = @('snooze', 'off', 'on', 'reject')"))
  assert.ok(script.includes("Get-QueryValue $query 'k'"))
  assert.ok(script.includes('key = $key'))
  const codeOnly = script.split('\n').filter(l => !l.trim().startsWith('#')).join('\n')
  assert.ok(!/Invoke-Expression/i.test(codeOnly))
  // 允许唯一一个固定字面量 dsh://open 用于聚焦窗口；URL 变量绝不能被执行
  assert.ok(!/Start-Process\s+\$/.test(codeOnly))
  assert.ok(codeOnly.includes("Start-Process -FilePath 'dsh://open'"))
})

test('persisted approval flag restores the action watcher too', () => {
  assert.ok(host.includes('syncActionWatcher()\n        rebuildIdleTracker()'), 'load() must sync watcher after restoring flags')
  assert.ok(host.includes('syncActionWatcher() // 开关变化时立即注册/注销动作文件监听'))
})

test('reject action file is validated by its own store with TTL one-time token', () => {
  assert.ok(host.includes('validateRejectAction(parsed, { store: h.rejectStore })'))
  assert.ok(host.includes('createApprovalActionStore({ ttlMs: REJECT_TOKEN_TTL_MS, now: monotonicNow })'))
  assert.ok(host.includes('h.rejectWaiters.delete(wKey)'))
})
