// origin: code-fixer | 2026-12-17T00:30:00+08:00 | B4/F8 历史清空闭环：真实 /history 路由 await historyStore.clear()，失败回 persisted:false+真实列表+诊断，成功才 persisted:true
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { readFileSync as readSource } from 'node:fs'
import { fileURLToPath } from 'node:url'

const stateDir = mkdtempSync(join(tmpdir(), 'dshnotify-histclear-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir
const historyFile = join(stateDir, 'history.json')
const OLD_ITEMS = [
  { ts: Date.now() - 60000, kind: 'success', title: '旧记录一', subtitle: '旧副标题一', sessionId: 'session-old1111' },
  { ts: Date.now() - 120000, kind: 'error', title: '旧记录二', subtitle: '旧副标题二', sessionId: 'session-old2222' },
]
writeFileSync(historyFile, JSON.stringify({ v: 1, items: OLD_ITEMS }), 'utf8')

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
const getHistory = async () => {
  const r = await call('/api/dsh-notify/history', 'GET')
  assert.equal(r.status, 200)
  return JSON.parse(r.body)
}
const clearHistory = async () => {
  const r = await call('/api/dsh-notify/history', 'POST', { op: 'clear' })
  let json = null
  try { json = r.body ? JSON.parse(r.body) : null } catch { /* ignore */ }
  return { status: r.status, body: r.body, json }
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms))

test('前置：启动加载把历史文件读入内存（GET 能看到旧记录）', async () => {
  let last = null
  for (let i = 0; i < 100; i++) {
    last = await getHistory()
    if (Array.isArray(last.items) && last.items.length === 2) break
    await delay(30)
  }
  assert.equal(last.items.length, 2, '启动 load 后 GET /history 应返回两条旧记录: ' + JSON.stringify(last).slice(0, 200))
  assert.ok(last.items.some((it) => it.title === '旧记录一'))
  assert.equal(last.readFailed, false)
})

test('B4 失败行为：写盘失败时 clear 返回 false → POST 必须 await 并回 persisted:false + 真实列表，GET 旧记录不丢', async () => {
  // 真实故障：把 history.json 换成同名目录 → writeItems 的临时文件 rename 到目标目录失败。
  // 内存里的 items 仍是刚加载的两条旧记录（clear 失败不改内存基线）。
  rmSync(historyFile, { force: true })
  mkdirSync(historyFile)
  try {
    const r = await clearHistory()
    assert.equal(r.status, 200, '写失败仍 200（让它走 persisted:false 的客户端分支，而不是网络错误分支）')
    assert.ok(r.json, '响应必须是 JSON: ' + r.body)
    assert.equal(r.json.persisted, false, 'historyStore.clear() 返回 false 必须如实回 persisted:false（旧实现永远 undefined → 客户端 clearFailed 分支不可达）')
    assert.equal(r.json.enabled, true)
    assert.ok(Array.isArray(r.json.items), '失败响应必须带 items 数组')
    assert.equal(r.json.items.length, 2, '失败时必须返回真实列表（不能回空 items 假清空）: ' + JSON.stringify(r.json.items))
    assert.ok(r.json.items.some((it) => it.title === '旧记录一'))
    assert.ok(r.json.items.some((it) => it.title === '旧记录二'))
    // 随后 GET 旧记录仍在 → 不会出现「POST 说 items:[]，GET 旧记录复活」的割裂。
    const g = await getHistory()
    assert.equal(g.items.length, 2, 'GET 旧记录必须不丢')
    assert.ok(g.items.some((it) => it.title === '旧记录一'))
    // 失效点击/非法 op 仍是 400 且不碰列表。
    const bad = await call('/api/dsh-notify/history', 'POST', { op: 'not-clear' })
    assert.equal(bad.status, 400)
    assert.equal((await getHistory()).items.length, 2)
  } finally {
    // 清掉目录障碍，供成功用例继续。
    if (existsSync(historyFile)) rmSync(historyFile, { recursive: true, force: true })
  }
})

test('B4 成功行为：故障排除后 clear 成功 → persisted:true + items:[]，GET 为空且磁盘写空', async () => {
  const r = await clearHistory()
  assert.equal(r.status, 200)
  assert.equal(r.json.persisted, true, 'clear 成功必须回 persisted:true')
  assert.deepEqual(r.json.items, [], '成功时 items 必须为空数组')
  assert.equal(r.json.enabled, true)
  const g = await getHistory()
  assert.deepEqual(g.items, [], 'GET 也必须为空（内存基线已清）')
  const disk = JSON.parse(readFileSync(historyFile, 'utf8'))
  assert.deepEqual(disk.items, [], '磁盘 history.json 的 items 应为空')
})

test('历史禁用等其它分支形状兼容：enabled 仍如实回显，响应结构仍是 {enabled, items, persisted}', async () => {
  // 直接走 config 路由把 historyEnabled 关掉（与设置页同一路径）。
  const cfgRes = await new Promise((done) => {
    const handler = routes.get('/api/dsh-notify/config')
    assert.ok(handler)
    const req = new EventEmitter()
    req.method = 'POST'; req.headers = {}
    let out = ''
    const res = { statusCode: 200, setHeader() { }, end(chunk) { if (chunk) out += String(chunk); done({ status: this.statusCode, body: out }) } }
    handler(req, res)
    req.emit('data', Buffer.from(JSON.stringify({ historyEnabled: false })))
    req.emit('end')
  })
  assert.equal(cfgRes.status, 200)
  const g0 = await getHistory()
  assert.equal(g0.enabled, false, '禁用后 GET 的 enabled 应为 false')
  const c = await clearHistory()
  assert.equal(c.status, 200)
  assert.deepEqual(Object.keys(c.json).sort(), ['enabled', 'items', 'persisted'], '清空响应字段仍为 enabled/items/persisted 三件（旧字段兼容 + 新 persisted）')
  assert.equal(c.json.enabled, false, '禁用分支也必须如实回显 enabled（不能硬编码 true）')
  assert.equal(c.json.persisted, true)
  assert.deepEqual(c.json.items, [])
})

test('B4 诊断：失败分支写 actionDiag 且只含条数、不泄露标题/会话 id/正文', () => {
  const src = ['../routes.js', '../routes/history.js']
    .map((p) => readSource(fileURLToPath(new URL(p, import.meta.url)), 'utf8'))
    .join('\n')
  assert.ok(src.includes("h.actionDiag('history clear failed: persisted=false kept=' + kept.length)"), '失败必须写 actionDiag 诊断（只拼 kept.length，不含任何记录内容）')
  assert.ok(src.includes('cleared = (await h.historyStore.clear()) === true'), '路由必须 await historyStore.clear() 并检查 boolean 返回值')
  assert.ok(!src.includes("void historyStore.clear()"), '旧的 void clear 不等待写法必须消失')
})
