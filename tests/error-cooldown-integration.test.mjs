// origin: opencode/muse-ember-1.1-free | 2026-12-15T10:13:58+08:00 | 同会话出错治理端到端测试：假 ctx 驱动真实 apply()/deliverTyped，假 SystemRoot 防真 toast，读审计行断言（禁用 NO_TOAST，它关审计）
// 手法复用 %TEMP%\dsh-cooldown-exp\exp-cooldown.mjs（丙线实验）：import 插件前隔离环境，
// - 不设 DSH_NOTIFICATION_NO_TOAST（该开关让 auditLine 直接 return，治理结论不可观测）；
// - SystemRoot 指向空假目录 → POWERSHELL_EXE 不存在，投递必 spawn 失败，审计词为 failed 而非真实弹出，
//   但治理门在 deliver() 之前，越过治理门即表现为 failed、被拦即表现为对应 result，足以区分；
// - DSH_NOTIFICATION_NO_AUTOREG=1 → 自检走合成态，不跑安装脚本、不写注册表；
// - TEMP/TMP + STATE_DIR 指向本测试的临时目录，审计/历史全落隔离目录，用完自清理。
// 时钟：插件治理/冷却/审计去重都调用 Date.now()，本测试以假时钟推进（模块取时即 Date.now()，无注入点更无碍）；
// 轮询等待用的是保存下来的真实 Date.now，避免假时钟冻结时等待逻辑死转。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'dshnotify-errgov-'))
const isoTemp = join(root, 'temp')
const stateDir = join(root, 'state')
const fakeRoot = join(root, 'fake-system-root')
for (const d of [isoTemp, stateDir, fakeRoot]) mkdirSync(d, { recursive: true })
const AUDIT_LOG = join(isoTemp, 'dsh-notification-audit.log')
const FAKE_PS = join(fakeRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

for (const k of Object.keys(process.env)) if (k.startsWith('DSH_NOTIFICATION_')) delete process.env[k]
delete process.env.DSH_NOTIFICATION_NO_TOAST
process.env.TEMP = isoTemp
process.env.TMP = isoTemp
process.env.SystemRoot = fakeRoot
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir
process.env.DSH_NOTIFICATION_NO_AUTOREG = '1'

assert.ok(!existsSync(FAKE_PS), '假 powershell.exe 不应存在：' + FAKE_PS)
assert.notEqual(process.env.DSH_NOTIFICATION_NO_TOAST, '1', '本测试禁止 NO_TOAST（它关审计）')

const realNow = Date.now
let fakeNow = realNow()
Date.now = () => fakeNow
const advanceFake = (ms) => { fakeNow += ms }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const mod = await import(pathToFileURL(resolve(here, '..', 'index.js')).href)

const handlers = {}
const disposers = []
const ctx = {
  on: (e, fn) => { (handlers[e] ||= []).push(fn); return () => {} },
  effect: (fn) => { try { const d = fn(); if (typeof d === 'function') disposers.push(d) } catch { /* ignore */ } return () => {} },
  logger: { warn() {}, error() {}, info() {}, debug() {} },
  webServer: { register: () => () => {} },
  connection: { requestRejection: () => undefined },
  waterfall: async (name, payload, next) => (next ? next() : []),
  inject: () => {},
}
mod.apply(ctx)
assert.ok((handlers['session/event'] || []).length >= 1, 'apply 应注册 session/event')
assert.ok((handlers['session/disposed'] || []).length >= 1, 'apply 应注册 session/disposed')

after(() => {
  for (const d of disposers.slice().reverse()) { try { d() } catch { /* ignore */ } }
  Date.now = realNow
  try { rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ }
})

function readLines(file) {
  try { return readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean) } catch { return [] }
}
const resultOf = (l) => (l.match(/result=(\S+)/) || [])[1] || '?'
const auditFor = (sid) => readLines(AUDIT_LOG).filter((l) => l.includes('sid=' + sid + ' '))
const errorResults = (sid) => auditFor(sid).filter((l) => l.includes('kind=error')).map(resultOf)
const successResults = (sid) => auditFor(sid).filter((l) => l.includes('kind=success')).map(resultOf)

async function waitErrorResults(sid, expected) {
  const deadline = realNow() + 8000
  while (realNow() < deadline) {
    const got = errorResults(sid)
    if (got.length === expected.length && got.every((r, i) => r === expected[i])) return
    await sleep(30)
  }
  assert.deepEqual(errorResults(sid), expected, 'sid=' + sid)
}
async function waitSuccessResults(sid, expected) {
  const deadline = realNow() + 8000
  while (realNow() < deadline) {
    const got = successResults(sid)
    if (got.length === expected.length && got.every((r, i) => r === expected[i])) return
    await sleep(30)
  }
  assert.deepEqual(successResults(sid), expected, 'sid=' + sid)
}
async function waitSuccessLine(sid) {
  const deadline = realNow() + 8000
  while (realNow() < deadline) {
    if (auditFor(sid).some((l) => l.includes('kind=success'))) return
    await sleep(30)
  }
  assert.fail('未等到 success 审计行 sid=' + sid + ' lines=' + auditFor(sid).join(' | '))
}

// 每个事件给不同 turn：turn/end 处理器在进治理门前按 done/problem+sid+turn 做 30 分钟去重，
// 同 turn 重复会被吞在门前，观测到的拦截就无法归因到治理门。success 尤其注意后台排空是异步的，
// 须等它的审计行出现才算时序对齐（不要假设 fireSuccess 同步完成）。
let turnSeq = 0
function fire(sid, reason) {
  turnSeq += 1
  const session = { id: sid, header: { title: 'ErrGovSess' } }
  const event = { type: 'turn/end', data: { turn: 'errgov-turn-' + turnSeq, reason } }
  for (const fn of handlers['session/event'] || []) fn(session, event)
}
const fireError = (sid, code, message) => fire(sid, { kind: 'error', error: { code, message } })
const fireSuccess = (sid) => fire(sid, { kind: 'completed' })
const fireDisposed = (sid) => { for (const fn of handlers['session/disposed'] || []) fn({ id: sid }) }

await sleep(800) // 等设置/历史异步加载与启动自检（合成态）落定，照丙线实验口径

test('a 同签名连发 5 次 → 1 放行 4 拦（第 4 次起转风暴拦截），窗过期后放行且审计汇总可找回被吞条数', async () => {
  const sid = 'errgov-a1'
  const E1 = 'provider busy retry 1200 at 2026-12-15T07:00:01Z'
  fireError(sid, 'RATE_LIMIT', E1)
  await waitErrorResults(sid, ['failed'])
  fireError(sid, 'RATE_LIMIT', 'provider busy retry 1201 at 2026-12-15T07:00:02Z')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed'])
  // 第 3 次同签名：签名冷却拦截，但审计窗内去重 → 不落第二行（只计数）
  fireError(sid, 'RATE_LIMIT', 'PROVIDER BUSY RETRY 1299 AT 2026-12-15T07:00:03Z')
  await sleep(500)
  assert.deepEqual(errorResults(sid), ['failed', 'cooldown-suppressed'], '第3次被签名拦下且审计去重')
  // 第 4 次：本次压入后 attempts=4 进入风暴上限（>=4 口径），距最近放行不足 60s → storm-limited
  fireError(sid, 'RATE_LIMIT', E1)
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'storm-limited'])
  // 第 5 次同理被风暴拦下，storm 审计行窗内只计数不落行
  fireError(sid, 'RATE_LIMIT', E1)
  await sleep(500)
  assert.deepEqual(errorResults(sid), ['failed', 'cooldown-suppressed', 'storm-limited'], '第5次被风暴拦下且审计去重')

  // 时间推进超过最近放行 60 秒：同签名可再次放行（尝试/放行/签名三处窗都已过期）
  advanceFake(61000)
  fireError(sid, 'RATE_LIMIT', E1)
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'storm-limited', 'failed'])
  // 窗内去重汇总：下一次 cooldown 抑制时先补一行汇总（x1），再写本条
  fireError(sid, 'RATE_LIMIT', E1)
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'storm-limited', 'failed', 'cooldown-suppressed', 'cooldown-suppressed'])
  const cdReasons = auditFor(sid).filter((l) => l.includes('kind=error') && resultOf(l) === 'cooldown-suppressed').map((l) => l)
  assert.ok(cdReasons.some((l) => l.includes('reason=suppressed x1 in prior 60s window')), 'cooldown 汇总行带被吞条数 x1: ' + cdReasons.join(' | '))
  // 新窗内再补足至风暴：异签名先放行（attempts=3），下一条触发风暴并补 storm 汇总行
  fireError(sid, 'PERM', 'permission denied beta')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'storm-limited', 'failed', 'cooldown-suppressed', 'cooldown-suppressed', 'failed'])
  fireError(sid, 'AUTH', 'auth rejected gamma')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'storm-limited', 'failed', 'cooldown-suppressed', 'cooldown-suppressed', 'failed', 'storm-limited', 'storm-limited'])
  const stormReasons = auditFor(sid).filter((l) => l.includes('kind=error') && resultOf(l) === 'storm-limited').map((l) => l)
  assert.ok(stormReasons.some((l) => l.includes('reason=suppressed x1 in prior 60s window')), 'storm 汇总行带被吞条数 x1: ' + stormReasons.join(' | '))
})

test('b 异签名交替（间隔超过保险丝 5 秒窗）→ 都放行，没有整会话一刀切', async () => {
  const sid = 'errgov-b1'
  fireError(sid, 'NET', 'network timeout alpha')
  await waitErrorResults(sid, ['failed'])
  advanceFake(6000)
  fireError(sid, 'PERM', 'permission denied beta')
  await waitErrorResults(sid, ['failed', 'failed'])
  advanceFake(6000)
  fireError(sid, 'AUTH', 'auth rejected gamma')
  await waitErrorResults(sid, ['failed', 'failed', 'failed'])
})

test('c 速率保险丝：5 秒内已放行 2 条后，第 3 条异签名被 rate-fused', async () => {
  const sid = 'errgov-c1'
  fireError(sid, 'NET', 'network timeout alpha')
  await waitErrorResults(sid, ['failed'])
  fireError(sid, 'PERM', 'permission denied beta')
  await waitErrorResults(sid, ['failed', 'failed'])
  fireError(sid, 'AUTH', 'auth rejected gamma')
  await waitErrorResults(sid, ['failed', 'failed', 'rate-fused'])
})

test('d 风暴：夹一次成功后尝试仍累计，第 4 次尝试起 storm-limited，推进超过最近放行 60 秒后可再次放行', async () => {
  const sid = 'errgov-d1'
  fireError(sid, 'NET', 'storm probe one')
  await waitErrorResults(sid, ['failed'])
  // 成功走 deliverCompletionWhenIdle 后台排空（异步）：等到它的审计行才算对齐。
  // 成功到达 deliverTyped 不得清治理 attempts——若清零，下方第 3 条错误只会凑到 3 次尝试走 rate-fused，
  // 不会是 storm-limited；故断言 storm-limited 即证明成功未清零。
  fireSuccess(sid)
  await waitSuccessLine(sid)
  fireError(sid, 'NET', 'storm probe one')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed'])
  fireError(sid, 'PERM', 'storm probe two')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'failed'])
  // 第 4 次错误尝试（压入后 attempts=4）：风暴上限拦截。按「压入后 >=4」口径，自此后续尝试均为 storm-limited。
  fireError(sid, 'AUTH', 'storm probe three')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'failed', 'storm-limited'])
  // 再来一条仍被风暴拦下（审计同窗去重，不落新行）
  fireError(sid, 'NET', 'storm probe one')
  await sleep(500)
  assert.deepEqual(errorResults(sid), ['failed', 'cooldown-suppressed', 'failed', 'storm-limited'], '风暴持续中')
  advanceFake(61000)
  fireError(sid, 'NET', 'storm probe one')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'failed', 'storm-limited', 'failed'])
})

test('e disposed 后清签名账本与治理条目，同 sid 同报错重新放行', async () => {
  const sid = 'errgov-e1'
  fireError(sid, 'NET', 'dispose probe error')
  await waitErrorResults(sid, ['failed'])
  fireError(sid, 'NET', 'dispose probe error')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed'])
  fireDisposed(sid)
  fireError(sid, 'NET', 'dispose probe error')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'failed'])
})

test('f 签名账本按 sid 嵌套隔离：dispose(x) 不误删 x|y 的同签名冷却', async () => {
  const sid = 'x|y'
  fireError(sid, 'PIPE', 'pipe boundary probe')
  await waitErrorResults(sid, ['failed'])
  fireDisposed('x')
  fireError(sid, 'PIPE', 'pipe boundary probe')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed'])
})

test('g 时钟回拨 5 分钟：治理层不被未来时间戳锁死，恢复时钟后行为正常', async () => {
  const sid = 'errgov-rollback1'
  fireError(sid, 'NET', 'rollback alpha error')
  await waitErrorResults(sid, ['failed'])
  fireError(sid, 'NET', 'rollback alpha error')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed'])
  fakeNow -= 5 * 60 * 1000
  try {
    // 签名层回拨 fail-open（刻意多弹一条）；异签名须放行，不得被未来 attempts/delivered 凑满风暴锁死
    fireError(sid, 'NET', 'rollback alpha error')
    await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'failed'])
    fireError(sid, 'PERM', 'rollback beta error')
    await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'failed', 'failed'])
  } finally {
    fakeNow += 5 * 60 * 1000
  }
  fireError(sid, 'AUTH', 'rollback gamma error')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'failed', 'failed', 'failed'])
})

test('h 风暴锁存停顿缝：锁存期内距最近放行≥60s 放行一条，下一条异签名仍 storm-limited，锁存过期后放行', async () => {
  const sid = 'errgov-stormlatch1'
  fireError(sid, 'NET', 'latch alpha error')
  await waitErrorResults(sid, ['failed'])
  advanceFake(1000)
  fireError(sid, 'PERM', 'latch beta error')
  await waitErrorResults(sid, ['failed', 'failed'])
  advanceFake(1000)
  fireError(sid, 'AUTH', 'latch gamma error')
  await waitErrorResults(sid, ['failed', 'failed', 'rate-fused'])
  advanceFake(1000)
  fireError(sid, 'NET', 'latch delta error')
  await waitErrorResults(sid, ['failed', 'failed', 'rate-fused', 'storm-limited'])
  advanceFake(58000)
  fireError(sid, 'PERM', 'latch epsilon error')
  await waitErrorResults(sid, ['failed', 'failed', 'rate-fused', 'storm-limited', 'failed'])
  advanceFake(1000)
  fireError(sid, 'AUTH', 'latch zeta error')
  // 62s 时刻 storm 审计窗（锚在 t=3s 的首条）尚未过期：本条被 storm 拦下但审计去重不落新行，
  // 故以「无新放行行」观测拦截——异签名排除签名冷却、距上次放行仅 1s 时保险丝只数到 1 条，二者都放行不了本条。
  await sleep(500)
  assert.deepEqual(errorResults(sid), ['failed', 'failed', 'rate-fused', 'storm-limited', 'failed'], '62s 异签名被锁存期 storm 拦下（审计去重）')
  advanceFake(59000)
  fireError(sid, 'NET', 'latch eta error')
  await waitErrorResults(sid, ['failed', 'failed', 'rate-fused', 'storm-limited', 'failed', 'failed'])
})

test('i auditSuppressed dispose flush：被吞条数在 session/disposed 时补 suppressed xN 汇总行', async () => {
  const sid = 'errgov-auditflush1'
  fireError(sid, 'NET', 'audit flush probe error')
  await waitErrorResults(sid, ['failed'])
  fireError(sid, 'NET', 'audit flush probe error')
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed'])
  // 第 3 条同签名被冷却拦下且审计窗内去重（只计数，不落行）
  fireError(sid, 'NET', 'audit flush probe error')
  await sleep(500)
  assert.deepEqual(errorResults(sid), ['failed', 'cooldown-suppressed'], '第3次被拦但审计去重')
  fireDisposed(sid)
  await waitErrorResults(sid, ['failed', 'cooldown-suppressed', 'cooldown-suppressed'])
  const cdLines = auditFor(sid).filter((l) => l.includes('kind=error') && resultOf(l) === 'cooldown-suppressed')
  assert.ok(cdLines.some((l) => l.includes('reason=suppressed x1 in prior 60s window')), 'dispose flush 汇总行带 x1: ' + cdLines.join(' | '))
})

test('j success 不限流：同 sid 5 秒内连发 3 条 completed 全部放行，无 rate-fused（2026-12-16 用户拍板撤销 success 保险丝，限流只管 error）', async () => {
  const sid = 'errgov-successunlimited1'
  // success 走后台排空（异步）：每条须等它的审计行出现才算时序对齐（照既有用例手法）
  fireSuccess(sid)
  await waitSuccessResults(sid, ['failed'])
  fireSuccess(sid)
  await waitSuccessResults(sid, ['failed', 'failed'])
  fireSuccess(sid)
  await waitSuccessResults(sid, ['failed', 'failed', 'failed'])
  const fusedLines = auditFor(sid).filter((l) => l.includes('kind=success') && resultOf(l) === 'rate-fused')
  assert.equal(fusedLines.length, 0, 'success 不得出现 rate-fused 行（保险丝已撤销）: ' + fusedLines.join(' | '))
})

test('k 速率窗边界：t=4500ms 时第 3 条异签名仍须 rate-fused（窗被改小会被抓住）', async () => {
  const sid = 'errgov-rateboundary1'
  fireError(sid, 'NET', 'boundary one')
  await waitErrorResults(sid, ['failed'])
  advanceFake(1000)
  fireError(sid, 'PERM', 'boundary two')
  await waitErrorResults(sid, ['failed', 'failed'])
  advanceFake(3500) // t=4500：距首条 4500 < 5000，仍在 5 秒窗内
  fireError(sid, 'AUTH', 'boundary three')
  await waitErrorResults(sid, ['failed', 'failed', 'rate-fused'])
})

test('l 风暴锁存后时钟回拨 5 分钟：锁存不得按旧时间轴残留限流（红队 A1）', async () => {
  const sid = 'errgov-stormrollback1'
  fireError(sid, 'NET', 'sr one')
  await waitErrorResults(sid, ['failed'])
  fireError(sid, 'PERM', 'sr two')
  await waitErrorResults(sid, ['failed', 'failed'])
  fireError(sid, 'AUTH', 'sr three')
  await waitErrorResults(sid, ['failed', 'failed', 'rate-fused'])
  fireError(sid, 'NET', 'sr four')
  await waitErrorResults(sid, ['failed', 'failed', 'rate-fused', 'storm-limited'])
  fakeNow -= 5 * 60 * 1000
  try {
    // 回拨后：未来时间戳被剪掉、锁存清零 → 先按正常节奏放行 2 条，第 3 条才 rate-fused；
    // 若锁存残留，第二条就会是 storm-limited。
    fireError(sid, 'PIPE', 'sr five')
    await waitErrorResults(sid, ['failed', 'failed', 'rate-fused', 'storm-limited', 'failed'])
    fireError(sid, 'PERM', 'sr six')
    await waitErrorResults(sid, ['failed', 'failed', 'rate-fused', 'storm-limited', 'failed', 'failed'])
    fireError(sid, 'AUTH', 'sr seven')
    await waitErrorResults(sid, ['failed', 'failed', 'rate-fused', 'storm-limited', 'failed', 'failed', 'rate-fused'])
  } finally {
    fakeNow += 5 * 60 * 1000
  }
})

test('m 非 error 类型不限流：error 已触发 rate-fused 后，同 sid 连发 3 条 success 仍全部放行（红队 A2 隔离 + 2026-12-16 撤销保险丝）', async () => {
  const sid = 'errgov-auditkind1'
  fireError(sid, 'NET', 'kind one')
  await waitErrorResults(sid, ['failed'])
  fireError(sid, 'PERM', 'kind two')
  await waitErrorResults(sid, ['failed', 'failed'])
  fireError(sid, 'AUTH', 'kind three')
  await waitErrorResults(sid, ['failed', 'failed', 'rate-fused'])
  fireSuccess(sid)
  await waitSuccessResults(sid, ['failed'])
  fireSuccess(sid)
  await waitSuccessResults(sid, ['failed', 'failed'])
  fireSuccess(sid)
  await waitSuccessResults(sid, ['failed', 'failed', 'failed'])
  const lines = auditFor(sid)
  assert.ok(lines.some((l) => l.includes('kind=error') && resultOf(l) === 'rate-fused'), 'error rate-fused 行必须存在')
  assert.ok(!lines.some((l) => l.includes('kind=success') && resultOf(l) === 'rate-fused'),
    'success 不得被 error 的 rate-fused 窗影响（不限流）: ' + lines.join(' | '))
})

test('n shouldSkipAsCompletion 时钟回拨 fail-open（红队 A8/F2）', () => {
  assert.equal(mod.shouldSkipAsCompletion('success', 's1', 1000, 2000, 5000), false, 'now<highAt 必须放行')
  assert.equal(mod.shouldSkipAsCompletion('success', 's1', 3000, 2000, 5000), true, '正常窗内仍跳过')
  assert.equal(mod.shouldSkipAsCompletion('success', 's1', 8000, 2000, 5000), false, '窗外放行')
  assert.equal(mod.shouldSkipAsCompletion('approval', 's1', 3000, 2000, 5000), false, '非完成类不受冷却')
})
