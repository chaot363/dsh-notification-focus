// origin: code-fixer | 2026-12-17T20:42:00+08:00 | task-27 F4：config GET 等 settingsReady 后再快照（慢加载窗口不再先回 env 默认值），损坏/异常设置仍 fail-open 200
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EventEmitter } from 'node:events'

const here = dirname(fileURLToPath(import.meta.url))
const INDEX_URL = pathToFileURL(resolve(here, '..', 'index.js')).href
const tempDirs = []
const disposers = []

function makeStateDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeCtx(routes) {
  return {
    on() { return () => {} },
    effect(fn) {
      try { const d = fn(); if (typeof d === 'function') disposers.push(d) } catch { /* ignore */ }
      return () => {}
    },
    logger: { warn() {}, error() {}, info() {}, debug() {} },
    webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => {} } },
    connection: { requestRejection: () => undefined },
    waterfall: async (n, p, next) => (next ? next() : []),
    inject() {},
  }
}

// 关键：handler 调用后不 await 别的定时器，GET 在 apply() 返回的同一 tick 发出。
// 旧实现同步 snapshot() 会抢在 settingsStore.load 的异步读盘之前回 env 默认值；新实现 await settingsReady 后回磁盘值。
function getConfig(routes) {
  const handler = routes.get('/api/dsh-notify/config')
  assert.ok(handler, 'config 路由未注册')
  return new Promise((resolveOut, rejectOut) => {
    try {
      let status = 200
      const req = new EventEmitter()
      req.method = 'GET'
      req.headers = {}
      const res = {
        get statusCode() { return status },
        set statusCode(v) { status = v },
        setHeader() {},
        end(body) { resolveOut({ status, json: JSON.parse(String(body || '{}')) }) },
      }
      const ret = handler(req, res)
      if (ret && typeof ret.then === 'function') ret.catch(rejectOut)
      req.emit('end')
    } catch (e) { rejectOut(e) }
  })
}

test('F4：预写 settings.json enabled=false → apply 后同 tick GET config 必须等读取完成并返回磁盘值', async () => {
  const dir = makeStateDir('dshnotify-f4-valid-')
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({
    enabled: false, ttsEnabled: true, idleEnabled: true, idleMs: 45000,
    quiet: { start: '23:00', end: '07:00' }, respectSystemDnd: false,
  }), 'utf8')
  const prevEnv = process.env.DSH_NOTIFICATION_STATE_DIR
  process.env.DSH_NOTIFICATION_STATE_DIR = dir
  try {
    const mod = await import(INDEX_URL + '?f4=valid')
    const routes = new Map()
    mod.apply(makeCtx(routes))
    // 同一 tick 立即 GET（不等待任何 sleep）：handler 必须内部 await settingsReady。
    const r = await getConfig(routes)
    assert.equal(r.status, 200)
    assert.equal(r.json.enabled, false, '旧同步实现会回 env 默认 enabled=true；修复后必须回磁盘 false')
    assert.equal(r.json.ttsEnabled, true, '其余磁盘字段同样在快照前恢复')
    assert.equal(r.json.quietStart, '23:00')
    assert.equal(r.json.quietEnd, '07:00')
    assert.equal(r.json.idleEnabled, true)
    assert.equal(r.json.idleMs, 45000)
    assert.ok(!r.json.settingsLoadFailure, '合法设置不应带 settingsLoadFailure')
  } finally {
    process.env.DSH_NOTIFICATION_STATE_DIR = prevEnv
  }
})

test('F4：settings.json 损坏（JSON 解析失败）→ GET config 等加载仍回 200 fail-open 默认值并带 settingsLoadFailure=corrupt', async () => {
  const dir = makeStateDir('dshnotify-f4-corrupt-')
  writeFileSync(join(dir, 'settings.json'), '{broken json', 'utf8')
  const prevEnv = process.env.DSH_NOTIFICATION_STATE_DIR
  process.env.DSH_NOTIFICATION_STATE_DIR = dir
  try {
    const mod = await import(INDEX_URL + '?f4=corrupt')
    const routes = new Map()
    mod.apply(makeCtx(routes))
    const r = await getConfig(routes)
    assert.equal(r.status, 200, '损坏设置必须仍回 200，不挂起/不 500')
    assert.equal(typeof r.json.enabled, 'boolean')
    assert.equal(r.json.enabled, true, '损坏文件按 env 默认值加载（fail-open）')
    assert.ok(r.json.settingsLoadFailure, 'B10：损坏设置应带 settingsLoadFailure 供设置页提示')
    assert.equal(r.json.settingsLoadFailure.reason, 'corrupt')
    assert.ok(r.json.settingsLoadFailure.at > 0)
  } finally {
    process.env.DSH_NOTIFICATION_STATE_DIR = prevEnv
  }
})

test('F4：settings.json 读取异常（路径是目录 → read-error）→ GET config 仍回 200 默认值并带 settingsLoadFailure=read-error', async () => {
  const dir = makeStateDir('dshnotify-f4-readerr-')
  mkdirSync(join(dir, 'settings.json'))
  const prevEnv = process.env.DSH_NOTIFICATION_STATE_DIR
  process.env.DSH_NOTIFICATION_STATE_DIR = dir
  try {
    const mod = await import(INDEX_URL + '?f4=readerror')
    const routes = new Map()
    mod.apply(makeCtx(routes))
    const r = await getConfig(routes)
    assert.equal(r.status, 200, '读盘异常必须仍回 200 fail-open')
    assert.equal(typeof r.json.enabled, 'boolean')
    assert.ok(r.json.settingsLoadFailure, '读异常应带 settingsLoadFailure')
    assert.equal(r.json.settingsLoadFailure.reason, 'read-error')
  } finally {
    process.env.DSH_NOTIFICATION_STATE_DIR = prevEnv
  }
})

test.after(() => {
  for (const d of disposers.splice(0)) { try { d() } catch { /* ignore */ } }
  for (const dir of tempDirs.splice(0)) { try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } }
})
