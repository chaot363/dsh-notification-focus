// origin: code-fixer | 2026-12-17T00:15:00+08:00 | F15 服务端 TOCTOU 回归：同 baseRev 并发（customSounds 的异步校验 I/O 窗口）最多一个成功；baseRev 类型/旧客户端/report-only 兼容
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'

const stateDir = mkdtempSync(join(tmpdir(), 'dshnotify-rev-atomic-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir

const mod = await import('../index.js')

after(() => {
  try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ }
})

const routes = new Map()
const ctx = {
  on() { return () => { } },
  effect(fn) { try { fn() } catch { /* ignore */ } return () => { } },
  logger: { warn() { }, error() { }, info() { }, debug() { } },
  webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => { } } },
  connection: { requestRejection: () => undefined },
  waterfall: async (n, p, next) => (next ? next() : []),
  inject() { },
}
mod.apply(ctx)

// 同步派发 req 的 data/end：调用返回前 handler 已经跑到它的第一个 await（或同步结束）。
// 连续调用两次即可让两个 POST 在自定义音校验的 fsp.lstat/open 窗口里真实重叠。
function call(path, method, body) {
  const handler = routes.get(path)
  assert.ok(handler, 'route missing: ' + path)
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    let out = ''
    const res = {
      statusCode: 200,
      setHeader() { },
      writeHead(c) { this.statusCode = c },
      end(chunk) { if (chunk) out += String(chunk); done({ status: this.statusCode, body: out }) },
    }
    handler(req, res)
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
    req.emit('end')
  })
}
const getConfig = async () => {
  const r = await call('/api/dsh-notify/config', 'GET')
  assert.equal(r.status, 200)
  return JSON.parse(r.body)
}
const postConfig = async (body) => {
  const r = await call('/api/dsh-notify/config', 'POST', body)
  let parsed = null
  try { parsed = r.body ? JSON.parse(r.body) : null } catch { /* ignore */ }
  return { ...r, json: parsed }
}

test('F15 TOCTOU：customSounds 在途校验窗口内，同 baseRev 并发 POST 最多一个成功，另一个 409 且不生效', async () => {
  // 先放一个 customSounds 路径：之后每个 config POST 都会在持久化前 await validatePlayableFileAsync 的 I/O。
  // 不做实际文件读写要求（不存在的路径 lstat 失败也会 await 一次），不接触用户真实状态。
  const setup = await postConfig({ customSounds: { success: 'C:\\dsh-notify-test-does-not-exist\\probe.wav' } })
  assert.equal(setup.status, 200, '前置：写入 customSounds 应成功')
  assert.equal(setup.json.persisted, true)
  const rev0 = setup.json.rev
  assert.equal(typeof rev0, 'number')
  // 权威快照以 GET 为准（响应 rev 应与之一致）。
  const before = await getConfig()
  assert.equal(before.rev, rev0, 'setup 后 GET 的 rev 应等于响应 rev')
  assert.equal(before.enabled, true)
  assert.equal(before.historyEnabled, true)
  assert.equal(before.customSounds.success, 'C:\\dsh-notify-test-does-not-exist\\probe.wav')

  // 同一 tick 连续发起两个带同一 baseRev 的 POST（不同字段）。修复前两个都会 200 且 rev 前进两次；
  // 修复后首个同步预约版本号，第二个在首个 await 前就被 409 拒绝。
  const pA = call('/api/dsh-notify/config', 'POST', { enabled: false, baseRev: rev0 })
  const pB = call('/api/dsh-notify/config', 'POST', { historyEnabled: false, baseRev: rev0 })
  const [ra, rb] = await Promise.all([pA, pB])
  const ja = JSON.parse(ra.body)
  const jb = JSON.parse(rb.body)
  const statuses = [ra.status, rb.status].sort((a, b) => a - b)
  assert.deepEqual(statuses, [200, 409], '同 baseRev 并发必须恰好一个 200 一个 409，实际 ' + JSON.stringify(statuses) + ' A=' + ra.body.slice(0, 200) + ' B=' + rb.body.slice(0, 200))
  const winner = ra.status === 200 ? { res: ra, json: ja } : { res: rb, json: jb }
  const loser = ra.status === 409 ? { res: ra, json: ja } : { res: rb, json: jb }
  assert.equal(loser.json.conflict, true, '409 响应应带 conflict:true')
  assert.equal(winner.json.persisted, true, '成功者必须真实落盘')
  assert.equal(winner.json.rev, rev0 + 1, '一次成功写入只前进 1 个版本号（预约后 persistSettings 不得二次 bump）')
  assert.equal(loser.json.rev, rev0 + 1, '409 返回当前 rev 供客户端参考')

  const final = await getConfig()
  assert.equal(final.rev, rev0 + 1, '最终 rev 只前进 1')
  const aWon = ra.status === 200
  assert.equal(final.enabled, aWon ? false : true, '只允许成功者的 enabled 变更生效（失败者的修改不得落任何值）')
  assert.equal(final.historyEnabled, aWon ? true : false, '只允许成功者的 historyEnabled 变更生效')
  // 第二次先后到达的迟到请求（同样过期 baseRev）也必须是 409，不改任何设置。
  const late = await postConfig({ enabled: false, historyEnabled: false, baseRev: rev0 })
  assert.equal(late.status, 409, '已过期的 baseRev 必须持续被拒')
  const afterLate = await getConfig()
  assert.deepEqual(afterLate, final, '409 不得改动内存快照')
  const saved = JSON.parse(readFileSync(join(stateDir, 'settings.json'), 'utf8'))
  assert.equal(saved.enabled, final.enabled, '磁盘中 enabled 应等于最终快照（失败者未写入）')
  assert.equal(saved.historyEnabled, final.historyEnabled, '磁盘中 historyEnabled 应等于最终快照')
})

test('F15 baseRev 类型：字段存在但非 number（"rev"/null/bool）→ 400，不改设置也不 bump；缺省仍兼容旧客户端', async () => {
  const before = await getConfig()
  for (const bad of [String(before.rev), null, true, {}]) {
    const r = await postConfig({ enabled: false, baseRev: bad })
    assert.equal(r.status, 400, 'baseRev 非 number 必须 400: ' + JSON.stringify(bad))
  }
  const afterBad = await getConfig()
  assert.deepEqual(afterBad, before, '非法 baseRev 请求不得修改设置或 rev')
  // 旧客户端不带 baseRev（0.6.3 之前契约）：照旧接受并落盘。
  const legacy = await postConfig({ enabled: false })
  assert.equal(legacy.status, 200)
  assert.equal(legacy.json.persisted, true)
  assert.equal(legacy.json.enabled, false, '不带 baseRev 的旧客户端仍能写入')
  assert.equal(legacy.json.rev, before.rev + 1, '旧客户端成功写入前进 1 个 rev')
  const legacyBack = await postConfig({ enabled: true })
  assert.equal(legacyBack.status, 200)
  assert.equal(legacyBack.json.enabled, true)
})

test('P2-1 report-only：仅 languageEffective / 空体 不落盘也不 bump rev；带当前 baseRev 的 report-only 同样不 bump', async () => {
  const before = await getConfig()
  const report = await postConfig({ languageEffective: 'en' })
  assert.equal(report.status, 200)
  assert.equal(report.json.persisted, true)
  assert.equal(report.json.rev, before.rev, '仅语言上报不得 bump settingsGeneration')
  const empty = await postConfig({})
  assert.equal(empty.status, 200)
  assert.equal(empty.json.rev, before.rev, '空 POST 不得 bump settingsGeneration')
  const withRev = await postConfig({ languageEffective: 'zh', baseRev: before.rev })
  assert.equal(withRev.status, 200)
  assert.equal(withRev.json.rev, before.rev, '带当前 baseRev 的 report-only 不得 bump')
  const after = await getConfig()
  assert.equal(after.rev, before.rev)
  // 之后带当前 rev 的正常写入仍应成功（证明确实没被 report-only 偷推进/污染）。
  const ok = await postConfig({ approvalGraceMs: 6500, baseRev: before.rev })
  assert.equal(ok.status, 200)
  assert.equal(ok.json.rev, before.rev + 1)
})
