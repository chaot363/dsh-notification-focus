// origin: lead/deepseek-v4.1-flash | 2026-12-13T11:10:00+08:00 | B5 DND Host 接线行为测试（注入假 watcher 工厂）：跟随设置启停、config 切换、卸载守卫
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const stateDir = mkdtempSync(join(tmpdir(), 'dshnotify-wiring-'))
after(() => { try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ } })
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir
// 启动设置带 respectSystemDnd=true，验证 Host 会跟着设置起 watcher
writeFileSync(join(stateDir, 'settings.json'), JSON.stringify({ version: 1, respectSystemDnd: true }), 'utf8')

const mod = await import('file://' + resolve(here, '..', 'index.js').replace(/\\/g, '/'))

function makeWatcherFactory() {
  const watchers = []
  const factory = (opts) => {
    const w = {
      started: 0,
      stopped: 0,
      opts,
      start() { this.started += 1 },
      stop() { this.stopped += 1 },
      isRunning() { return this.started > this.stopped },
      getState() { return { active: null } },
    }
    watchers.push(w)
    return w
  }
  factory.watchers = watchers
  return factory
}

function makeCtx() {
  const routes = new Map()
  const disposers = []
  const ctx = {
    on() { return () => { } },
    effect(fn) {
      try {
        const d = fn()
        if (typeof d === 'function') disposers.push(d)
      } catch { /* ignore */ }
      return () => { }
    },
    logger: { warn() { }, error() { }, info() { }, debug() { } },
    webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => { } } },
    connection: { requestRejection: () => undefined },
    waterfall: async (n, p, next) => (next ? next() : []),
    inject() { },
  }
  return { ctx, routes, disposers }
}

function call(routes, path, method, body) {
  const handler = routes.get(path)
  assert.ok(handler, 'route missing: ' + path)
  return new Promise((resolveOut) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    const res = {
      statusCode: 200,
      setHeader() { },
      writeHead(c) { this.statusCode = c },
      end(payload) { resolveOut({ status: this.statusCode, body: payload }) },
    }
    Promise.resolve(handler(req, res)).catch(() => { })
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
    req.emit('end')
  })
}

async function waitFor(fn, timeoutMs = 4000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (fn()) return true
    await new Promise((r) => setTimeout(r, 30))
  }
  return false
}

test('Host 接线：设置开启 → 起 1 个 watcher；config 关闭/开启跟随；卸载后不再起', async () => {
  const { ctx, routes, disposers } = makeCtx()
  const factory = makeWatcherFactory()
  mod.apply(ctx, { createDndWatcher: factory })

  assert.ok(await waitFor(() => factory.watchers.length === 1), '设置 respectSystemDnd=true 时应起 1 个 watcher')
  const first = factory.watchers[0]
  assert.equal(first.started, 1)
  assert.equal(first.opts.intervalMs, 5000)
  assert.ok(String(first.opts.scriptPath).endsWith('dnd-state.ps1'), '必须指向 dnd-state.ps1')
  assert.ok(first.opts.spawn, '必须传入生产 spawn')
  assert.equal(typeof first.opts.onState, 'function')

  // config POST 关掉设置 → watcher.stop()，磁盘持久化 false
  const off = await call(routes, '/api/dsh-notify/config', 'POST', { respectSystemDnd: false })
  assert.equal(off.status, 200)
  assert.ok(await waitFor(() => first.stopped === 1), '关闭设置必须 stop watcher')
  const persistedOff = JSON.parse(readFileSync(join(stateDir, 'settings.json'), 'utf8'))
  assert.equal(persistedOff.respectSystemDnd, false)

  // 再开启 → 新建 watcher（旧实例已 stop，不复用）
  const on = await call(routes, '/api/dsh-notify/config', 'POST', { respectSystemDnd: true })
  assert.equal(on.status, 200)
  assert.ok(await waitFor(() => factory.watchers.length === 2), '重新开启应新建 watcher')
  assert.equal(factory.watchers[1].started, 1)

  // 模拟卸载：执行 ctx.effect 注册的清理函数 → watcher 必须被停掉
  for (const d of disposers.slice().reverse()) { try { d() } catch { /* ignore */ } }
  assert.equal(factory.watchers[1].stopped, 1, '卸载必须停掉 watcher')

  // 卸载后迟到的 config POST 不得再起 watcher（disposed 守卫）
  const late = await call(routes, '/api/dsh-notify/config', 'POST', { respectSystemDnd: true })
  assert.equal(late.status, 200, '迟到请求照常响应（插件已卸载但 handler 仍可达）')
  await new Promise((r) => setTimeout(r, 150))
  assert.equal(factory.watchers.length, 2, '卸载后不得再创建 watcher')
})
