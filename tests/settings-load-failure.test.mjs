// origin: code-batch-c1/deepseek-v4.1-flash | 2026-12-12T22:35:00+08:00 | B10：settings.json 损坏告警（loadFailure + Host 可选字段接线 + 保存后清除）
//
// 背景：state-store.load() 对损坏 JSON / 非对象 / 读失败一律静默 fail-open，用户无感知。
// 本测试锁定：
//   1. 失败原因与时间戳被记录（corrupt / non-object / read-error / empty），load 的返回值不变；
//   2. 文件不存在（首启）不算失败；合法读取、成功保存都会清除失败态；
//   3. Host 的 config GET/POST 快照只**新增可选字段** settingsLoadFailure，既有字段不丢；
//      保存成功（文件被重建）后字段消失；
//   4. actionDiag 接线存在（源码守卫，NO_TOAST 模式下不写生产日志文件）。
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname, resolve, join } from 'node:path'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { EventEmitter } from 'node:events'

const here = dirname(fileURLToPath(import.meta.url))
const { createStateStore, mergeDefaults } = await import('file://' + resolve(here, '..', 'state-store.js').replace(/\\/g, '/'))
const TARGET = path.resolve('/virtual-store', 'dsh-notification', 'settings.json')
const AT = 1700000000000

// 内存 fs 替身：绝不碰真实磁盘（与 state-store.test.mjs 同风格）。
function createMemFs(initial = {}) {
  const files = new Map(Object.entries(initial))
  const missing = (p) => {
    const e = new Error('ENOENT: ' + p)
    e.code = 'ENOENT'
    return e
  }
  return {
    files,
    async readFile(p) {
      if (!files.has(String(p))) throw missing(p)
      return files.get(String(p))
    },
    async writeFile(p, data) { files.set(String(p), String(data)) },
    async rename(from, to) {
      if (!files.has(String(from))) throw missing(from)
      files.set(to, files.get(from))
      files.delete(from)
    },
    async mkdir() { },
    async unlink(p) { files.delete(String(p)) },
  }
}
const mk = (initial) => createStateStore({ fs: createMemFs(initial), path, filePath: TARGET, now: () => AT })

// ── 1. 失败原因 / 时间戳（load 行为本身不变：返回值仍是 fail-open 基线）─────────────
test('损坏 JSON：load 仍返回 fail-open 基线，loadFailure=corrupt 且带时间戳', async () => {
  const store = mk({ [TARGET]: '{bad json' })
  const got = await store.load({ enabled: false })
  assert.deepEqual(got, mergeDefaults({ enabled: false }), '返回值语义不变：仍是合并后的内存基线')
  assert.deepEqual(store.loadFailure, { reason: 'corrupt', at: AT })
})

test('非对象 JSON：reason=non-object（null / [] / 字符串 / 数字都算）', async () => {
  for (const raw of ['null', '[]', '"just a string"', '42']) {
    const store = mk({ [TARGET]: raw })
    await store.load()
    assert.equal(store.loadFailure.reason, 'non-object', 'raw=' + raw)
  }
})

test('空文件：reason=empty（写入中断/被清空同样不可用）', async () => {
  const store = mk({ [TARGET]: '' })
  await store.load()
  assert.equal(store.loadFailure.reason, 'empty')
})

test('文件不存在（首启）：不算失败，loadFailure=null', async () => {
  const store = mk()
  await store.load()
  assert.equal(store.loadFailure, null)
})

test('权限/读错误：reason=read-error（仍 fail-open 不抛）', async () => {
  const fs = createMemFs({ [TARGET]: '{}' })
  fs.readFile = async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }) }
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => AT })
  assert.deepEqual(await store.load(), mergeDefaults({}), '读失败仍是 fail-open')
  assert.deepEqual(store.loadFailure, { reason: 'read-error', at: AT })
})

test('合法文件：loadFailure=null；失败后重新读到合法配置也会清除', async () => {
  const good = mk({ [TARGET]: JSON.stringify({ enabled: false }) })
  await good.load()
  assert.equal(good.loadFailure, null, '合法文件不算失败')

  const fs = createMemFs({ [TARGET]: '{bad' })
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => AT })
  await store.load()
  assert.equal(store.loadFailure.reason, 'corrupt')
  fs.files.set(TARGET, JSON.stringify({ enabled: true })) // 用户/外部修复了文件
  await store.load()
  assert.equal(store.loadFailure, null, '再次读到合法配置 = 失败态恢复')
})

test('保存成功清除失败态；保存失败保留失败态', async () => {
  const store = mk({ [TARGET]: '{bad json' })
  await store.load()
  assert.equal(store.loadFailure.reason, 'corrupt')
  assert.equal(await store.save({ enabled: false }), true)
  assert.equal(store.loadFailure, null, '成功写出完整配置 = 磁盘上已是合法文件')

  const fs = createMemFs({ [TARGET]: '{bad json' })
  fs.rename = async () => { throw new Error('disk full') }
  const s2 = createStateStore({ fs, path, filePath: TARGET, now: () => AT })
  await s2.load()
  assert.equal(s2.loadFailure.reason, 'corrupt')
  assert.equal(await s2.save({ enabled: true }), false)
  assert.equal(s2.loadFailure.reason, 'corrupt', '写盘失败不能清掉失败态')
})

// ── 2. Host 接线：config GET / POST 里的新增可选字段 ───────────────────────────
const stateDir = mkdtempSync(join(tmpdir(), 'dshnotify-loadfail-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir
writeFileSync(join(stateDir, 'settings.json'), '{broken json', 'utf8') // 制造损坏文件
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
const mod = await import('../index.js')
mod.apply(ctx)
after(() => {
  try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ }
})

function configCall(method, body) {
  const handler = routes.get('/api/dsh-notify/config')
  assert.ok(handler, 'config 路由未注册')
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    let out = ''
    const res = {
      statusCode: 200, setHeader() { }, writeHead(c) { this.statusCode = c },
      end(chunk) { if (chunk) out += String(chunk); done({ status: this.statusCode, body: out }) },
    }
    handler(req, res)
    if (body !== undefined) req.emit('data', JSON.stringify(body))
    req.emit('end')
  })
}

// settingsReady 的 load 是异步的：轮询直到字段出现（或超时返回最后一次快照）
async function waitForConfigField(timeoutMs = 3000) {
  const start = Date.now()
  let last = {}
  while (Date.now() - start < timeoutMs) {
    last = JSON.parse((await configCall('GET')).body)
    if (last.settingsLoadFailure) return last
    await new Promise((r) => setTimeout(r, 20))
  }
  return last
}

test('config GET：损坏文件时带 settingsLoadFailure={reason,at}，既有字段一个不少', async () => {
  const j = await waitForConfigField()
  assert.ok(j.settingsLoadFailure, '损坏文件应在 config GET 暴露 settingsLoadFailure')
  assert.equal(j.settingsLoadFailure.reason, 'corrupt', '原因如实回报')
  assert.equal(typeof j.settingsLoadFailure.at, 'number', 'at 必须是时间戳')
  // 既有字段形状不变（旧 client / 其它测试都依赖这些）
  for (const k of ['enabled', 'types', 'typesMode', 'sounds', 'choices', 'idleEnabled', 'idleMs',
    'quietStart', 'quietEnd', 'approvalGraceMs', 'alwaysNotify', 'clickEnabled', 'pauseButtons',
    'approvalButtons', 'approveEnabled', 'ttsEnabled', 'ttsVoice', 'customSounds', 'historyEnabled', 'mutedSessions']) {
    assert.ok(k in j, '缺旧字段：' + k)
  }
})

test('config POST 保存成功：文件被重建 → 响应与后续 GET 都不再带 settingsLoadFailure', async () => {
  const r = await configCall('POST', { enabled: true })
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.equal(j.persisted, true, '落盘成功')
  assert.ok(!('settingsLoadFailure' in j), '保存成功 = 配置文件已重建，响应不能再带旧失败')
  const g = JSON.parse((await configCall('GET')).body)
  assert.ok(!('settingsLoadFailure' in g), 'GET 同步消失')
  assert.equal(typeof g.enabled, 'boolean', 'POST 后快照仍完整')
})

test('actionDiag 接线：load 失败时写一条常开诊断（源码守卫）', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8')
  assert.ok(src.includes("actionDiag('settings load failed: ' + lf.reason)"),
    'Host 必须把 load 失败原因写进 action-diag 日志')
  assert.ok(src.includes('settingsStore.loadFailure'), 'Host 必须读取 state-store 暴露的 loadFailure')
})

test('reset() 恢复默认后清掉 loadFailure（B10 失败态不再残留）', async () => {
  const store = mk({ [TARGET]: '{bad json' })
  await store.load()
  assert.equal(store.loadFailure.reason, 'corrupt')
  const ok = await store.reset()
  assert.equal(ok, true)
  assert.equal(store.loadFailure, null, 'reset 成功后失败态必须清掉')
})
