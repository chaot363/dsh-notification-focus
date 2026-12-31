// origin: lead/deepseek-v4.1-flash | 2026-12-13T10:00:00+08:00 | DSH 0.3 升级兼容：connection.requestRejection 删除后的鉴权围栏（gateRequest 双版本）
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import './_test-env.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const mod = await import('file://' + resolve(here, '..', 'index.js').replace(/\\/g, '/'))
const HOST_SRC = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')

function applyWith(connection) {
  const routes = new Map()
  const ctx = {
    on() { return () => { } },
    effect(fn) { try { fn() } catch { /* ignore */ } return () => { } },
    logger: { warn() { }, error() { }, info() { }, debug() { } },
    webServer: { register(spec) { routes.set(spec.path, spec); return () => { } } },
    connection,
    waterfall: async (n, p, next) => (next ? next() : []),
    inject() { },
  }
  mod.apply(ctx)
  return routes
}

function call(routes, path, method) {
  const spec = routes.get(path)
  assert.ok(spec && typeof spec.handler === 'function', 'route missing: ' + path)
  const handler = spec.handler
  return new Promise((resolveOut) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    const res = {
      statusCode: 200,
      setHeader() { },
      writeHead(c) { this.statusCode = c },
      end() { resolveOut(this.statusCode) },
    }
    const result = handler(req, res)
    if (result && typeof result.catch === 'function') result.catch(() => { /* handler 自己回 */ })
    req.emit('data', Buffer.from('{}'))
    req.emit('end')
  })
}

// DSH 0.3+: connection 只有 admit（没有 requestRejection）→ 必须放行到处理器，
// 权限由 webServer 路由 auth=required 统一准入。旧版围栏在这里误杀成 403 是 0.3 升级故障根因。
test('DSH 0.3 内核（admit 无 requestRejection）路由放行', async () => {
  const routes = applyWith({ admit: () => ({ peer: { id: 'p1' } }) })
  assert.equal(await call(routes, '/api/dsh-notify/config', 'GET'), 200)
})

// DSH ≤0.2.x：保留旧围栏语义（返回 undefined 放行，返回 403 拒绝）
test('旧内核 requestRejection=undefined 时路由放行', async () => {
  const routes = applyWith({ requestRejection: () => undefined })
  assert.equal(await call(routes, '/api/dsh-notify/config', 'GET'), 200)
})

test('旧内核 requestRejection=403 时路由拒绝', async () => {
  const routes = applyWith({ requestRejection: () => 403 })
  assert.equal(await call(routes, '/api/dsh-notify/config', 'GET'), 403)
})

// 未知内核（既无 requestRejection 也无 admit）：保持 fail-closed，绝不无鉴权开放
test('未知内核 fail-closed 403', async () => {
  const routes = applyWith({})
  assert.equal(await call(routes, '/api/dsh-notify/config', 'GET'), 403)
})

// 0.3 下显式声明 auth:'required'（契约钉死）；旧内核不传该字段，保持 0.2 register 兼容
test('DSH 0.3 内核：路由显式 auth=required；旧内核不传 auth 字段', () => {
  const modern = applyWith({ admit: () => ({ peer: { id: 'p1' } }) })
  const modernSpecs = [...modern.values()]
  assert.ok(modernSpecs.length >= 15, '路由数量异常: ' + modernSpecs.length)
  for (const spec of modernSpecs) {
    assert.equal(spec.auth, 'required', spec.path + ' 在 0.3 下必须显式 auth=required')
  }
  const legacy = applyWith({ requestRejection: () => undefined })
  for (const spec of [...legacy.values()]) {
    assert.equal(Object.prototype.hasOwnProperty.call(spec, 'auth'), false, spec.path + ' 旧内核不得传 auth')
  }
})

// 源码守卫：处理器里不许再直接调用旧 API（只有 gateRequest 内部允许）
test('所有路由统一走 gateRequest，不再直接调用 connection.requestRejection', () => {
  const ROUTES_SRC = ['routes.js', 'routes/presence.js', 'routes/config.js', 'routes/health.js', 'routes/media.js', 'routes/history.js']
    .map((f) => readFileSync(resolve(here, '..', f), 'utf8').replace(/\r\n/g, '\n'))
    .join('\n')
  assert.ok(!/const rejection = connection\.requestRejection/.test(HOST_SRC))
  assert.ok(HOST_SRC.includes('const gateRequest'))
  const count = (ROUTES_SRC.match(/const rejection = gateRequest\(req\)/g) || []).length
  const guardedRoutes = (ROUTES_SRC.match(/guarded\(\{/g) || []).length
  const rawRegisters = (ROUTES_SRC.match(/ctx\.effect\(\(\) => routeRegister\(\{/g) || []).length
  const routeLabels = (ROUTES_SRC.match(/\}, 'dsh-notification:/g) || []).length
  assert.ok(guardedRoutes > 0, '找不到 webServer.register 调用')
  // 每条本地路由都必须经同一个 guarded 包装器（内部唯一 gateRequest 围栏）注册
  assert.equal(count, 1, 'gateRequest 围栏必须收敛到单一 guarded 包装器，实际：' + count)
  assert.equal(rawRegisters, 1, '仅 guarded 包装器允许直接调用 routeRegister，实际：' + rawRegisters)
  assert.equal(guardedRoutes, routeLabels, '所有路由注册都必须通过 guarded 包装器，实际：' + guardedRoutes + '/' + routeLabels)
  // 0.3 显式 auth 契约：wrapper 必须带 auth:'required'
  assert.ok(HOST_SRC.includes("auth: 'required'"), 'routeRegister 在 0.3 必须显式声明 auth=required')
})
