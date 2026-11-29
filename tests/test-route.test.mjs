// origin: lead/deepseek-v4.1-flash | 2026-11-29T10:05:00+08:00 | 设置页「发送测试通知」路由：必须存在、必须有鉴权围栏、只接受 POST
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'

const here = dirname(fileURLToPath(import.meta.url))
const ctx = {
  on() { return () => { } },
  effect(fn) { try { fn() } catch { /* ignore */ } return () => { } },
  logger: { warn() { }, error() { }, info() { }, debug() { } },
  webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => { } } },
  connection: { requestRejection: () => undefined },
  waterfall: async (n, p, next) => (next ? next() : []),
  inject() { },
}
const routes = new Map()
const mod = await import('file://' + resolve(here, '..', 'index.js').replace(/\\/g, '/'))
mod.apply(ctx)

function call(path, method) {
  const handler = routes.get(path)
  assert.ok(handler, 'route missing: ' + path)
  return new Promise((resolveOut) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    const res = { statusCode: 200, setHeader() { }, writeHead(c) { this.statusCode = c }, end() { resolveOut(this.statusCode) } }
    handler(req, res)
    req.emit('data', Buffer.from('{}'))
    req.emit('end')
  })
}

test('test-notification route exists and rejects GET with 405', async () => {
  assert.equal(await call('/api/dsh-notify/test', 'GET'), 405)
})

test('test-notification route returns ok on POST', async () => {
  assert.equal(await call('/api/dsh-notify/test', 'POST'), 200)
})

test('test-notification route is behind the auth fence', async () => {
  const src = (await import('node:fs')).readFileSync(resolve(here, '..', 'index.js'), 'utf8')
  const seg = src.slice(src.indexOf('path: TEST_PATH'), src.indexOf('path: TEST_PATH') + 600)
  assert.ok(seg.includes('ctx.connection.requestRejection(req)'), 'missing auth fence on TEST_PATH')
})
