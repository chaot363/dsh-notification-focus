// origin: opencode-agent/hy4-flash-free | 2026-12-09T18:50:00+08:00 | issue2 PTC 核心链路测试：复合键记账/毒化回填/标准显示/直连不变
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
const ctx = {
  on: (e, fn) => { (handlers[e] ||= []).push(fn); return () => {} },
  effect: (fn) => { fn(); return () => {} },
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
function rec(obj, extra = {}) {
  return {
    raw: typeof obj === 'string' ? obj : JSON.stringify(obj),
    hash: '0123456789abcdef',
    at: Date.now(),
    sessionId: extra.sessionId || 'sess-pure',
    toolName: extra.toolName || 'Bash',
    origin: extra.origin || 'ptc',
  }
}
function previewFor(obj, extra = {}) {
  const r = rec(obj, extra)
  const outer = r.origin === 'direct' && r.toolName === 'run_code'
  return { preview: t.ptcPreview(r, outer), outer }
}

test('composite key: same callId in two sessions does not cross-talk', () => {
  t.rememberToolArgs('callX1', JSON.stringify({ command: 'echo A' }), 'sess-A1', 'ptc', 'Bash')
  t.rememberToolArgs('callX1', JSON.stringify({ command: 'echo B' }), 'sess-B1', 'ptc', 'Bash')
  assert.equal(t.toolArgsKey('sess-A1', 'callX1'), JSON.stringify(['sess-A1', 'callX1']))
  assert.ok(t.peekToolArgs('sess-A1', 'callX1').raw.includes('echo A'))
  assert.ok(t.peekToolArgs('sess-B1', 'callX1').raw.includes('echo B'))
  const r = t.peekToolArgs('sess-A1', 'callX1')
  assert.deepEqual(Object.keys(r).sort(), ['at', 'hash', 'origin', 'raw', 'sessionId', 'toolName'])
  assert.equal(r.origin, 'ptc')
  assert.equal(r.sessionId, 'sess-A1')
})

test('same-key same-semantics is idempotent and keeps first at', () => {
  const key = t.toolArgsKey('sessS1', 'sem1')
  t.rememberToolArgs('sem1', '{"command":"x","cmd":"y"}', 'sessS1', 'ptc', 'Bash')
  const entry = t.toolArgs.get(key)
  const firstAt = Date.now() - 1000
  entry.at = firstAt
  t.rememberToolArgs('sem1', '{"cmd":"y","command":"x"}', 'sessS1', 'ptc', 'Bash')
  const after = t.peekToolArgs('sessS1', 'sem1')
  assert.equal(after.at, firstAt)
  assert.equal(after.raw, '{"command":"x","cmd":"y"}')
})

test('same-key different-semantics tombstones and rejects rewrites in window', () => {
  t.rememberToolArgs('tomb1', JSON.stringify({ command: 'one' }), 'sessT1', 'ptc', 'Bash')
  t.rememberToolArgs('tomb1', JSON.stringify({ command: 'two' }), 'sessT1', 'ptc', 'Bash')
  assert.equal(t.peekToolArgs('sessT1', 'tomb1'), null)
  assert.ok(t.toolArgsTombstones.has(t.toolArgsKey('sessT1', 'tomb1')))
  t.rememberToolArgs('tomb1', JSON.stringify({ command: 'three' }), 'sessT1', 'ptc', 'Bash')
  assert.equal(t.peekToolArgs('sessT1', 'tomb1'), null)
})

test('TTL lazy expiry: +305s still present/blocked, +361s expired/writable', () => {
  // record TTL
  t.rememberToolArgs('ttl1', JSON.stringify({ command: 'v1' }), 'sessTTL', 'ptc', 'Bash')
  const rkey = t.toolArgsKey('sessTTL', 'ttl1')
  t.toolArgs.get(rkey).at = Date.now() - 305000
  assert.ok(t.peekToolArgs('sessTTL', 'ttl1') !== null, 'record at +305s still valid')
  t.toolArgs.get(rkey).at = Date.now() - 361000
  assert.equal(t.peekToolArgs('sessTTL', 'ttl1'), null, 'record at +361s expired')
  t.rememberToolArgs('ttl1', JSON.stringify({ command: 'v2' }), 'sessTTL', 'ptc', 'Bash')
  assert.ok(t.peekToolArgs('sessTTL', 'ttl1').raw.includes('v2'), 'expired key rewritable')
  // tombstone TTL
  t.rememberToolArgs('ttltomb', JSON.stringify({ command: 'a' }), 'sessTTL', 'ptc', 'Bash')
  t.rememberToolArgs('ttltomb', JSON.stringify({ command: 'b' }), 'sessTTL', 'ptc', 'Bash')
  const tkey = t.toolArgsKey('sessTTL', 'ttltomb')
  assert.ok(t.toolArgsTombstones.has(tkey))
  t.toolArgsTombstones.get(tkey).at = Date.now() - 305000
  t.rememberToolArgs('ttltomb', JSON.stringify({ command: 'c' }), 'sessTTL', 'ptc', 'Bash')
  assert.equal(t.peekToolArgs('sessTTL', 'ttltomb'), null, 'tombstone at +305s still blocks')
  t.toolArgsTombstones.get(tkey).at = Date.now() - 361000
  t.rememberToolArgs('ttltomb', JSON.stringify({ command: 'c' }), 'sessTTL', 'ptc', 'Bash')
  assert.ok(t.peekToolArgs('sessTTL', 'ttltomb') !== null, 'tombstone at +361s expired, writable')
})

test('circular object, non-plain roots and oversize are not stored and do not throw', () => {
  const circ = {}
  circ.self = circ
  assert.doesNotThrow(() => t.rememberToolArgs('callCirc', circ, 'sessCirc', 'ptc', 'Bash'))
  assert.equal(t.peekToolArgs('sessCirc', 'callCirc'), null)
  for (const raw of ['[]', '"scalar"', '123', 'null']) {
    t.rememberToolArgs('callRoot', raw, 'sessRoot', 'ptc', 'Bash')
    assert.equal(t.peekToolArgs('sessRoot', 'callRoot'), null, 'non-plain root not stored: ' + raw)
  }
  t.rememberToolArgs('callBig', JSON.stringify({ command: 'a'.repeat(70000) }), 'sessBig', 'ptc', 'Bash')
  assert.equal(t.peekToolArgs('sessBig', 'callBig'), null, '>65536 bytes not stored')
  t.rememberToolArgs('callStr', '{"command":"ok"}', 'sessStr', 'ptc', 'Bash')
  assert.equal(t.peekToolArgs('sessStr', 'callStr').raw, '{"command":"ok"}', 'string raw stored directly')
})

test('dispatch -> asked integration issues binding and approve button (complete inner)', () => {
  fire('sessP1', 'tool/ptc-dispatch-start', { subCallId: 'callP1', name: 'Bash', arguments: { command: 'echo hi' } })
  const r = t.peekToolArgs('sessP1', 'callP1')
  assert.ok(r && r.origin === 'ptc' && r.toolName === 'Bash' && r.sessionId === 'sessP1')
  fire('sessP1', 'approval/asked', { id: 'askedP1', callId: 'callP1', toolName: 'Bash', reason: 'run echo' })
  const toast = t.buildApprovalToast('callP1')
  assert.equal(toast.preview, 'echo hi')
  assert.equal(toast.previewPrefix, '将执行：')
  assert.ok(toast.preview.includes('echo hi') && !toast.preview.includes('共') && !toast.preview.includes('已显示'), 'standard preview, no total line')
  assert.ok(toast.actionsXml.includes('op=approve&amp;'), toast.actionsXml)
  assert.ok(toast.actionsXml.includes('c=callP1') && toast.actionsXml.includes('s=sessP1') && toast.actionsXml.includes('n=Bash'), 'binding five fields in approve URL')
  assert.ok(/&amp;h=[a-f0-9]{16}/.test(toast.actionsXml), 'argsHash in URL')
  assert.ok(toast.actionsXml.includes('⚠ 批准一次'), 'complete display keeps current label')
  const iReject = toast.actionsXml.indexOf('op=reject')
  const iFocus = toast.actionsXml.indexOf('dsh://open')
  const iApprove = toast.actionsXml.indexOf('op=approve')
  assert.ok(iReject >= 0 && iReject < iFocus && iFocus < iApprove, 'button order reject -> focus -> approve')
  assert.equal((toast.actionsXml.match(/<action /g) || []).length, 3, 'exactly three buttons, no full-text window button')
  assert.ok(!toast.actionsXml.includes('op=view') && !toast.actionsXml.includes('看全文'), 'no view/full-text button in toast')
})

test('decided deletes composite toolArgs without tombstone, then rewritable', () => {
  fire('sessD1', 'tool/ptc-dispatch-start', { subCallId: 'callD1', name: 'Bash', arguments: { command: 'echo decided' } })
  fire('sessD1', 'approval/asked', { id: 'askedD1', callId: 'callD1', toolName: 'Bash', reason: 'x' })
  assert.ok(t.peekToolArgs('sessD1', 'callD1') !== null)
  fire('sessD1', 'approval/decided', { id: 'askedD1', outcome: 'allowed-once' })
  assert.equal(t.peekToolArgs('sessD1', 'callD1'), null)
  assert.equal(t.toolArgsTombstones.has(t.toolArgsKey('sessD1', 'callD1')), false, 'decided must not tombstone')
  t.rememberToolArgs('callD1', JSON.stringify({ command: 'echo again' }), 'sessD1', 'ptc', 'Bash')
  assert.ok(t.peekToolArgs('sessD1', 'callD1').raw.includes('echo again'))
})

test('ptc name mismatch withdraws preview and approve button', () => {
  fire('sessN1', 'tool/ptc-dispatch-start', { subCallId: 'callN1', name: 'Bash', arguments: { command: 'echo name' } })
  fire('sessN1', 'approval/asked', { id: 'askedN1', callId: 'callN1', toolName: 'Write', reason: 'x' })
  const toast = t.buildApprovalToast('callN1')
  assert.equal(toast.preview, '')
  assert.ok(!toast.actionsXml.includes('op=approve'), 'no approve button on name mismatch')
  assert.ok(toast.actionsXml.includes('op=reject&amp;'), 'reject kept')
})

test('B2: same callId in two sessions keeps independent pending (no cross-session poison)', async () => {
  fire('sessPoisA', 'approval/asked', { id: 'idPois1', callId: 'callPois1', toolName: 'Bash', reason: 'x' })
  assert.ok(getState().approvals.some((a) => a.key === 'callPois1' && a.sessionId === 'sessPoisA'))
  void waterfall({ callId: 'callPois1', toolName: 'Bash', reason: 'x' })
  fire('sessPoisB', 'approval/asked', { id: 'idPois2', callId: 'callPois1', toolName: 'Bash', reason: 'x' })
  const both = getState().approvals.filter((a) => a.key === 'callPois1')
  assert.equal(both.length, 2, 'both sessions keep their own pending')
  assert.deepEqual(both.map((a) => a.sessionId).sort(), ['sessPoisA', 'sessPoisB'])
  // A 的 waiter 不受 B 影响（旧行为会把 A 的 pending/令牌/waiter 一起毒掉）
  assert.equal(t.triggerReject('idPois1'), true)
  // F1：waiter 归属到 askedId 后不再挂在裸 callId 上；仍断言 A 的批准 waiter 活着
  assert.equal(t.triggerApprove('idPois1'), true)
  // decided A 只删 A，B 仍在
  fire('sessPoisA', 'approval/decided', { id: 'idPois1', outcome: 'allowed-once' })
  const left = getState().approvals.filter((a) => a.key === 'callPois1')
  assert.equal(left.length, 1)
  assert.equal(left[0].sessionId, 'sessPoisB')
  assert.equal(t.triggerReject('idPois2'), false)
})

test('P2-3: dropPoisonedWaiters keepUnclaimed preserves other approvals unclaimed waiters', () => {
  const mk = (owner) => ({ owner, done: false, resolve() {} })
  // keepUnclaimed=true（同裸 callId 还有别的 live pending）：只丢自己的（含已认领毒化 owner），
  // 对方已认领的与未认领的都保留——多留未认领只会让认领 fail-closed，不会跨审批兑现。
  const wPoison = mk('askedPoison'); const wOther = mk('askedOther'); const wUnclaimed = mk('')
  const map1 = new Map([['callX', [wPoison, wOther, wUnclaimed]]])
  t.dropPoisonedWaiters(map1, 'callX', ['askedPoison', 'askedNew'], true)
  assert.equal(wPoison.done, true)
  assert.equal(wOther.done, false)
  assert.equal(wUnclaimed.done, false)
  assert.deepEqual(map1.get('callX').map((w) => w.owner), ['askedOther', ''])
  // keepUnclaimed=false（没有别的 live pending）：旧清理行为不变，未认领一并丢弃
  const wP2 = mk('askedPoison'); const wU2 = mk('')
  const map2 = new Map([['callX', [wP2, wU2]]])
  t.dropPoisonedWaiters(map2, 'callX', ['askedPoison'], false)
  assert.equal(wP2.done, true)
  assert.equal(wU2.done, true)
  assert.equal(map2.has('callX'), false)
})

test('P2-3: poisoned backfill keeps other session pending on same callId', () => {
  fire('sessPPA', 'approval/asked', { id: 'idPPA', callId: 'callPP1', toolName: 'Bash', reason: 'x' })
  fire('sessPPB', 'approval/asked', { id: 'idPPB', callId: 'callPP1', toolName: 'Bash', reason: 'x' })
  assert.equal(getState().approvals.filter((a) => a.key === 'callPP1').length, 2)
  // A 侧工具名不一致的回填是毒化：只丢 A，B 仍在
  fire('sessPPA', 'approval/asked', { id: 'idPPA2', callId: 'callPP1', toolName: 'Write', reason: 'x' })
  const left = getState().approvals.filter((a) => a.key === 'callPP1')
  assert.equal(left.length, 1)
  assert.equal(left[0].sessionId, 'sessPPB')
})

test('poison: toolName mismatch drops pending', () => {
  fire('sessTool1', 'approval/asked', { id: 'idTool1', callId: 'callTool1', toolName: 'Bash', reason: 'x' })
  fire('sessTool1', 'approval/asked', { id: 'idTool2', callId: 'callTool1', toolName: 'Write', reason: 'x' })
  assert.equal(getState().approvals.some((a) => a.key === 'callTool1'), false)
})

test('sentinel pending toolName=tool is not poisoned by a named asked; askedId updates', () => {
  fire('sessSent1', 'approval/asked', { id: 'idSent1', callId: 'callSent1', reason: 'x' })
  const before = getState().approvals.find((a) => a.key === 'callSent1')
  assert.equal(before.toolName, 'tool')
  fire('sessSent1', 'approval/asked', { id: 'idSent2', callId: 'callSent1', toolName: 'Bash', reason: 'x' })
  const after = getState().approvals.find((a) => a.key === 'callSent1')
  assert.ok(after, 'sentinel backfill must not poison')
  assert.equal(after.askedId, 'idSent2')
})

test('sentinel asked without toolName does not poison a named pending', () => {
  fire('sessSent2', 'approval/asked', { id: 'idSent3', callId: 'callSent2', toolName: 'Bash', reason: 'x' })
  fire('sessSent2', 'approval/asked', { id: 'idSent4', callId: 'callSent2', reason: 'x' })
  const p = getState().approvals.find((a) => a.key === 'callSent2')
  assert.ok(p, 'asked without toolName must not poison')
  assert.equal(p.askedId, 'idSent4')
})

test('standard preview is sanitize then first 80 chars (no total line)', () => {
  const src = 'word '.repeat(25).trim() // 124 字
  const { preview } = previewFor({ command: src })
  assert.equal(preview, t.sanitizeForToast(src).slice(0, 80))
  assert.equal(preview.length, 80)
  assert.ok(!preview.includes('未显示') && !preview.includes('已显示') && !preview.includes('共124字'), 'no total-count line')
})

test('standard preview shows sanitized source as-is (no badges for variable/script/encoded/secret/multiline/extra/outer)', () => {
  const cases = [
    [{ command: 'echo $HOME/bin' }, {}],
    [{ command: './run.sh' }, {}],
    [{ command: '-EncodedCommand QQ==' }, {}],
    [{ command: 'password=abc123' }, {}],
    [{ command: 'echo a\necho b' }, {}],
    [{ command: 'echo hi', timeout: 5 }, {}],
    [{ command: 'echo hi' }, { origin: 'direct', toolName: 'run_code' }],
  ]
  const badgeWords = ['变量实际值未显示', '脚本内容未显示', '编码内容未显示', '含凭据已遮蔽', '含换行', '另有字段未显示', '内层未枚举', '未显示', '已显示']
  for (const [obj, extra] of cases) {
    const { preview } = previewFor(obj, extra)
    assert.equal(preview, t.sanitizeForToast(obj.command).slice(0, 80), 'standard caliber for ' + obj.command)
    for (const w of badgeWords) assert.ok(!preview.includes(w), 'no badge/total wording: ' + w)
  }
})

test('secret-like text shown as-is under standard caliber (no masking, locked current behavior)', () => {
  const src = 'token=supersecretvalue sk-abcdefgh12345678'
  const { preview } = previewFor({ command: src })
  assert.equal(preview, t.sanitizeForToast(src).slice(0, 80))
  assert.ok(preview.includes('supersecretvalue') && preview.includes('sk-abcdefgh12345678'), 'standard caliber shows plaintext: ' + preview)
  assert.ok(!preview.includes('***'), 'no masking markers in standard preview')
})

test('secret-like command shows plaintext in standard preview and default approve label', () => {
  fire('sessSec1', 'tool/ptc-dispatch-start', { subCallId: 'callSec1', name: 'Bash', arguments: { command: 'password=abc123xyz' } })
  fire('sessSec1', 'approval/asked', { id: 'askedSec1', callId: 'callSec1', toolName: 'Bash', reason: 'x' })
  const toast = t.buildApprovalToast('callSec1')
  assert.equal(toast.preview, 'password=abc123xyz')
  assert.equal(toast.previewPrefix, '将执行：')
  assert.ok(toast.actionsXml.includes('⚠ 批准一次'), 'default approve label, no warning suffix')
  assert.ok(!toast.actionsXml.includes('未看全'))
  assert.ok(toast.actionsXml.includes('op=approve&amp;'), 'approve present')
})

test('truncated standard preview keeps default approve label (no warning suffix, no total line)', () => {
  const src = 'word '.repeat(25).trim()
  fire('sessTr1', 'tool/ptc-dispatch-start', { subCallId: 'callTr1', name: 'Bash', arguments: { command: src } })
  fire('sessTr1', 'approval/asked', { id: 'askedTr1', callId: 'callTr1', toolName: 'Bash', reason: 'x' })
  const toast = t.buildApprovalToast('callTr1')
  assert.equal(toast.preview, t.sanitizeForToast(src).slice(0, 80))
  assert.equal(toast.preview.length, 80)
  assert.ok(!toast.preview.includes('已显示') && !toast.preview.includes('未显示'))
  assert.ok(toast.actionsXml.includes('⚠ 批准一次') && !toast.actionsXml.includes('未看全'))
})

test('outer run_code: 将运行程序 prefix and standard preview (no badges/total line)', () => {
  fire('sessOuter1', 'tool/call', { callId: 'callOuter1', name: 'run_code', arguments: JSON.stringify({ command: 'python app.py', code: 'print(1)' }) })
  fire('sessOuter1', 'approval/asked', { id: 'askedOuter1', callId: 'callOuter1', toolName: 'run_code', reason: 'x' })
  const toast = t.buildApprovalToast('callOuter1')
  assert.equal(toast.previewPrefix, '将运行程序：')
  assert.equal(toast.preview, 'python app.py')
  assert.ok(!toast.preview.includes('内层未枚举') && !toast.preview.includes('另有字段未显示') && !toast.preview.includes('已显示'))
  assert.ok(toast.actionsXml.includes('⚠ 批准一次') && !toast.actionsXml.includes('未看全'), 'outer uses default approve label')
  assert.ok(toast.actionsXml.includes('op=approve&amp;'))
  // outer source falls back to code only when command/cmd/input absent
  const codeOnly = previewFor({ code: 'print(2)' }, { origin: 'direct', toolName: 'run_code' })
  assert.equal(codeOnly.preview, 'print(2)')
})

test('inner source fields are command/cmd/input only (code never promoted)', () => {
  assert.equal(t.ptcPreview(rec({ code: 'print(9)' }), false), '')
  assert.equal(previewFor({ input: 'echo in' }).preview, 'echo in')
})

test('direct non-run_code unchanged: legacy preview, default label, code ignored', () => {
  assert.equal(t.commandPreview('{"command":"echo ok","code":"no"}'), 'echo ok')
  assert.equal(t.commandPreview('{"code":"onlycode"}'), '')
  fire('sessDirect1', 'tool/call', { callId: 'callDirect1', name: 'Bash', arguments: JSON.stringify({ command: 'echo direct', code: 'hidden' }) })
  fire('sessDirect1', 'approval/asked', { id: 'askedDirect1', callId: 'callDirect1', toolName: 'Bash', reason: 'x' })
  const toast = t.buildApprovalToast('callDirect1')
  assert.equal(toast.preview, 'echo direct')
  assert.equal(toast.previewPrefix, '将执行：')
  assert.ok(toast.actionsXml.includes('⚠ 批准一次'), 'direct keeps current approve label verbatim')
  assert.ok(toast.actionsXml.includes('op=approve&amp;'))
  assert.ok(!toast.actionsXml.includes('未看全'))
})

test('standard preview is always first 80 chars (no core-shrink withdraw)', () => {
  const { preview } = previewFor({ command: 'word '.repeat(25).trim() })
  assert.equal(preview.length, 80)
  assert.equal(preview, t.sanitizeForToast('word '.repeat(25).trim()).slice(0, 80))
  const long = previewFor({ command: 'x'.repeat(1000) })
  assert.equal(long.preview.length, 80)
})

test('no full-text button: builder emits only reject/focus/approve (middle hook removed)', async () => {
  const { buildDecisionActionXml } = await import('../approval-actions.js')
  const token = 'A'.repeat(32)
  const plain = buildDecisionActionXml({ askedId: 'asked-mid', token })
  assert.equal((plain.match(/<action /g) || []).length, 2, 'reject+focus only without approve binding')
  assert.ok(!plain.includes('看全文') && !plain.includes('op=view'), 'no full-text button')
  const binding = { callId: 'callMid', sessionId: 'sessMid', toolName: 'Bash', argsHash: '0123456789abcdef' }
  const withApprove = buildDecisionActionXml({ askedId: 'asked-mid', token, approveToken: 'B'.repeat(32), binding })
  assert.equal((withApprove.match(/<action /g) || []).length, 3, 'reject+focus+approve only')
  assert.ok(withApprove.includes('op=approve&amp;') && withApprove.includes('⚠ 批准一次') && !withApprove.includes('未看全'), 'approve last with default label')
  assert.ok(withApprove.indexOf('op=reject') < withApprove.indexOf('dsh://open') && withApprove.indexOf('dsh://open') < withApprove.indexOf('op=approve'), 'order reject->focus->approve')
})

test('D1 historical: Authorization Bearer text now shown as-is under standard caliber', () => {
  const src = 'Authorization: Bearer abcdefgh12345678'
  const { preview } = previewFor({ command: src })
  assert.equal(preview, t.sanitizeForToast(src).slice(0, 80))
  assert.ok(preview.includes('abcdefgh12345678'), 'standard caliber shows plaintext (locked current behavior)')
})

test('D1 historical: escaped-quote text shown as-is under standard caliber', () => {
  const bs = String.fromCharCode(92)
  const src = 'password="a' + bs + '"bSecret99"'
  const { preview } = previewFor({ command: src })
  assert.equal(preview, t.sanitizeForToast(src).slice(0, 80))
  assert.ok(preview.includes('bSecret99'), 'standard caliber keeps suffix (no masking anymore)')
})

test('D2: sentinel toolName backfill updates to Bash and binding uses Bash', () => {
  fire('sessSentB', 'tool/ptc-dispatch-start', { subCallId: 'callSentB', name: 'Bash', arguments: { command: 'echo sentinel' } })
  fire('sessSentB', 'approval/asked', { id: 'askedSentB1', callId: 'callSentB', reason: 'x' })
  const before = getState().approvals.find((a) => a.key === 'callSentB')
  assert.equal(before.toolName, 'tool', 'unnamed asked creates sentinel pending')
  fire('sessSentB', 'approval/asked', { id: 'askedSentB2', callId: 'callSentB', toolName: 'Bash', reason: 'x' })
  const after = getState().approvals.find((a) => a.key === 'callSentB')
  assert.equal(after.toolName, 'Bash', 'sentinel updated from named asked')
  const toast = t.buildApprovalToast('callSentB')
  assert.equal(toast.preview, 'echo sentinel')
  assert.equal(toast.previewPrefix, '将执行：')
  assert.ok(toast.actionsXml.includes('op=approve&amp;'), 'approve button present')
  assert.ok(toast.actionsXml.includes('n=Bash'), 'binding.toolName is Bash in approve URL')
})

test('D3 historical: former badge-trigger sources now show standard preview with default label', () => {
  const cases = [
    ['sessD3q', 'callD3q', 'askedD3q', '"run.ps1"'],
    ['sessD3p', 'callD3p', 'askedD3p', 'python app.py'],
    ['sessD3v', 'callD3v', 'askedD3v', 'echo $1'],
    ['sessD3b', 'callD3b', 'askedD3b', 'echo ' + 'Ab3-_'.repeat(9)],
  ]
  for (const [sid, callId, askedId, source] of cases) {
    fire(sid, 'tool/ptc-dispatch-start', { subCallId: callId, name: 'Bash', arguments: { command: source } })
    fire(sid, 'approval/asked', { id: askedId, callId, toolName: 'Bash', reason: 'x' })
    const toast = t.buildApprovalToast(callId)
    assert.equal(toast.preview, t.sanitizeForToast(source).slice(0, 80), 'standard preview for ' + source)
    assert.ok(toast.actionsXml.includes('⚠ 批准一次') && !toast.actionsXml.includes('未看全'), 'default label for ' + source)
    assert.ok(!toast.preview.includes('未显示') && !toast.preview.includes('已显示'), 'no badge/total wording for ' + source)
  }
})

test('D4: ptcPreview skips empty/non-string source fields; direct commandPreview untouched', () => {
  const emptyCmd = previewFor({ command: '', cmd: 'echo from-cmd' }, { origin: 'direct', toolName: 'run_code' })
  assert.equal(emptyCmd.preview, 'echo from-cmd')
  const numericCmd = previewFor({ command: 42, cmd: 'echo numeric-cmd' }, { origin: 'direct', toolName: 'run_code' })
  assert.equal(numericCmd.preview, 'echo numeric-cmd')
  const innerNumeric = previewFor({ command: 42, cmd: 'echo inner-cmd' })
  assert.equal(innerNumeric.preview, 'echo inner-cmd')
  assert.equal(t.commandPreview('{"command":"","cmd":"echo legacy"}'), '', 'direct legacy ?? semantics untouched (empty string wins)')
  assert.equal(t.commandPreview('{"command":42,"cmd":"echo legacy"}'), '', 'direct legacy non-string still empty')
})

test('D5: composite key normalization probe (undefined sessionId)', () => {
  t.rememberToolArgs('callNorm1', JSON.stringify({ command: 'echo norm' }), undefined, 'ptc', 'Bash')
  const r1 = t.peekToolArgs(undefined, 'callNorm1')
  assert.ok(r1 !== null, 'undefined-session record hits via normalized peek')
  assert.equal(r1.sessionId, '', 'record sessionId field normalized to empty string')
  assert.equal(t.peekToolArgs('', 'callNorm1'), r1, 'empty-string peek hits same record')
  assert.equal(t.toolArgsKey(undefined, 'callNorm1'), t.toolArgsKey('', 'callNorm1'))
  assert.equal(t.toolArgsKey(42, 123), JSON.stringify(['', '']), 'non-string session/call both normalized')
})

test('D7: outer pending run_code with mismatched direct record name withdraws preview and approve', () => {
  fire('sessOuterName', 'tool/call', { callId: 'callOuterName', name: 'Bash', arguments: JSON.stringify({ command: 'echo outername' }) })
  fire('sessOuterName', 'approval/asked', { id: 'askedOuterName', callId: 'callOuterName', toolName: 'run_code', reason: 'x' })
  const toast = t.buildApprovalToast('callOuterName')
  assert.equal(toast.preview, '')
  assert.ok(!toast.actionsXml.includes('op=approve'), 'mismatched outer name withdraws approve')
  assert.ok(toast.actionsXml.includes('op=reject&amp;'), 'reject kept')
})

test('R1: direct run_code record with Bash pending withdraws preview and approve (reverse of D7)', () => {
  fire('sessOuterRev', 'tool/call', { callId: 'callOuterRev', name: 'run_code', arguments: JSON.stringify({ command: 'echo outerrev', code: 'print(1)' }) })
  fire('sessOuterRev', 'approval/asked', { id: 'askedOuterRev', callId: 'callOuterRev', toolName: 'Bash', reason: 'x' })
  const toast = t.buildApprovalToast('callOuterRev')
  assert.equal(toast.preview, '')
  assert.ok(!toast.actionsXml.includes('op=approve'), 'reverse outer name mismatch withdraws approve')
  assert.ok(toast.actionsXml.includes('op=reject&amp;'), 'reject kept')
})

test('R2 historical: embedded xsk- token now shown as-is under standard caliber', () => {
  const src = 'data=xsk-abcdefgh12345678'
  const { preview } = previewFor({ command: src })
  assert.equal(preview, t.sanitizeForToast(src).slice(0, 80))
  assert.ok(preview.includes('xsk-abcdefgh12345678'), 'standard caliber shows plaintext (locked current behavior)')
})

test('real-machine pwsh dispatch: command field with sandbox_permissions/justification extras shows preview and approve button (no view button)', () => {
  fire('sessReal1', 'tool/ptc-dispatch-start', {
    subCallId: 'callReal1', name: 'pwsh',
    arguments: {
      command: "Set-Content -Path g1.txt -Value 'G1-OK'",
      sandbox_permissions: 'danger-full-access',
      justification: 'create g1 file',
    },
  })
  fire('sessReal1', 'approval/asked', { id: 'askedReal1', callId: 'callReal1', toolName: 'pwsh', reason: 'x' })
  const toast = t.buildApprovalToast('callReal1')
  assert.equal(toast.previewPrefix, '将执行：')
  assert.ok(toast.preview.includes('Set-Content'), 'inner prefix + command head: ' + toast.preview)
  assert.ok(toast.preview.includes("'G1-OK'"), 'command tail visible: ' + toast.preview)
  assert.ok(!toast.preview.includes('已显示') && !toast.preview.includes('未显示') && !toast.actionsXml.includes('未看全'), 'no total line/badges/warning suffix')
  assert.ok(toast.actionsXml.includes('op=approve&amp;'), 'approve button present')
  assert.ok(!toast.actionsXml.includes('op=view') && !toast.actionsXml.includes('看全文'), 'no view/full-text button')
  assert.equal((toast.actionsXml.match(/<action /g) || []).length, 3, 'exactly three buttons')
  const iReject = toast.actionsXml.indexOf('op=reject')
  const iFocus = toast.actionsXml.indexOf('dsh://open')
  const iApprove = toast.actionsXml.indexOf('op=approve')
  assert.ok(iReject >= 0 && iReject < iFocus && iFocus < iApprove, 'button order reject->focus->approve')
})

test('FIFO cap 512 including tombstones keeps newest', () => {
  for (let i = 0; i < 520; i++) {
    t.rememberToolArgs('fifo-' + i, JSON.stringify({ command: 'v' + i }), 'sessFIFO', 'ptc', 'Bash')
  }
  assert.equal(t.peekToolArgs('sessFIFO', 'fifo-0'), null, 'oldest evicted')
  assert.ok(t.peekToolArgs('sessFIFO', 'fifo-519') !== null, 'newest kept')
  assert.ok(t.toolArgs.size + t.toolArgsTombstones.size <= 512)
})

test('truncation never splits a surrogate pair (code-point preview + UTF-16-safe body)', () => {
  const astral = '𝄞' // one code point, two UTF-16 units
  assert.equal(t.sliceCodePoints('a' + astral + 'b', 2), 'a' + astral)
  const long = 'a'.repeat(139) + astral // 141 UTF-16 units
  const cut = t.sliceUtf16Safe(long, 140)
  assert.equal(cut.length, 139, 'trailing high surrogate dropped')
  assert.ok(!/[\uD800-\uDBFF]$/.test(cut))
  assert.equal(t.sliceUtf16Safe('abc', 10), 'abc')
})

test('TTL boundary: exactly 360s is expired (same rule as token store)', () => {
  t.rememberToolArgs('ttlEdge', JSON.stringify({ command: 'edge' }), 'sessEdge', 'ptc', 'Bash')
  const k = t.toolArgsKey('sessEdge', 'ttlEdge')
  t.toolArgs.get(k).at = Date.now() - t.TOOL_ARGS_TTL_MS
  assert.equal(t.peekToolArgs('sessEdge', 'ttlEdge'), null, 'at exactly TTL is expired')
})

test('askedId change revokes old waiters (old toast can no longer reject)', async () => {
  void waterfall({ callId: 'callAU2', toolName: 'Bash', reason: 'x' })
  fire('sessAU2', 'approval/asked', { id: 'aU1', callId: 'callAU2', toolName: 'Bash', reason: 'x' })
  fire('sessAU2', 'approval/asked', { id: 'aU2', callId: 'callAU2', toolName: 'Bash', reason: 'x' })
  assert.equal(t.triggerReject('aU1'), false, 'old askedId waiter removed')
  assert.equal(t.triggerReject('aU2'), true, 'new askedId waiter alive')
})

test('answerer-first direct approval still finds preview by callId fallback', async () => {
  fire('sessFallback', 'tool/call', { callId: 'callFb', name: 'Bash', arguments: JSON.stringify({ command: 'echo fb' }) })
  void waterfall({ callId: 'callFb', toolName: 'Bash', reason: 'x' })
  const toast = t.buildApprovalToast('callFb')
  assert.equal(toast.preview, 'echo fb')
})
