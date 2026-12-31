// origin: lead/deepseek-v4.1-flash | 2026-11-29T10:05:00+08:00 | 设置页「发送测试通知」路由：必须存在、必须有鉴权围栏、只接受 POST
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import './_test-env.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const hostRoutes = ['routes.js', 'routes/health.js']
  .map((f) => readFileSync(resolve(here, '..', f), 'utf8').replace(/\r\n/g, '\n'))
  .join('\n')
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
    const res = { statusCode: 200, setHeader() { }, writeHead(c) { this.statusCode = c }, end(chunk) { resolveOut({ status: this.statusCode, body: String(chunk || '') }) } }
    handler(req, res)
    req.emit('data', Buffer.from('{}'))
    req.emit('end')
  })
}

test('test-notification route exists and rejects GET with 405', async () => {
  assert.equal((await call('/api/dsh-notify/test', 'GET')).status, 405)
})

test('test-notification route returns ok on POST', async () => {
  const r = await call('/api/dsh-notify/test', 'POST')
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.equal(typeof j.ok, 'boolean')
  // issue #4：回执带 clickEnabled、探针 Setting 与本次投递解析 Setting（分开报告）
  assert.equal(j.clickEnabled, process.env.DSH_NOTIFICATION_CLICK !== '0', '默认设置下 clickEnabled 应为 true')
  assert.ok('probeSetting' in j, '回执要带探针 setting')
  assert.ok('deliverySetting' in j, '回执要带本次投递解析 setting（无则 null）')
})

test('test-notification route is behind the auth fence', async () => {
  const fsMod = await import('node:fs')
  const orchestratorSrc = fsMod.readFileSync(resolve(here, '..', 'routes.js'), 'utf8')
  const healthSrc = fsMod.readFileSync(resolve(here, '..', 'routes', 'health.js'), 'utf8')
  const gi = orchestratorSrc.indexOf('const guarded = (spec, label)')
  assert.ok(gi >= 0 && orchestratorSrc.slice(gi, gi + 400).includes('gateRequest(req)'), 'missing single auth wrapper')
  const at = healthSrc.indexOf('path: h.TEST_PATH')
  assert.ok(at > 0)
  assert.ok(healthSrc.slice(Math.max(0, at - 120), at).includes('guarded({'), 'TEST_PATH must register through guarded wrapper')
})

// 0.5.8：点「发送」不许顺手改系统。旧版这里会走 ensureNotificationReady（建快捷方式/写注册表），
// 这才是用户看到的"点发送 → 真的去修"。截取整段 handler（到下一个 register 为止）做守卫。
function testRouteSource() {
  const src = readFileSync(resolve(here, '..', 'routes', 'health.js'), 'utf8').replace(/\r\n/g, '\n')
  const start = src.indexOf('path: h.TEST_PATH')
  assert.ok(start >= 0, '找不到 TEST_PATH 注册段')
  const next = src.indexOf('guarded({', start + 10)
  const end = next > start ? next : src.length
  assert.ok(end > start, '找不到下一个 routeRegister，截取边界不可靠')
  return src.slice(start, end)
}

test('test route is read-only: no ensureNotificationReady, only the read-only probe', () => {
  const seg = testRouteSource()
  assert.ok(!seg.includes('ensureNotificationReady'), '/test 不许再顺手自愈（会写快捷方式/注册表）')
  assert.ok(seg.includes('h.probeNotificationState'), '/test 必须用只读探针刷新状态')
  assert.ok(seg.includes('h.selfState ='), '/test 必须把探针结果写回缓存，供状态行复用')
  assert.ok(seg.includes('decideRepairs('), '/test 必须按真实状态决定发不发')
  assert.ok(seg.includes('h.selfCheckPayload()'), '/test 返回前要带上只读的 check')
  assert.ok(hostRoutes.includes('const rejection = gateRequest(req)') || hostRoutes.includes('gateRequest(req)'), '鉴权围栏不许丢')
  // 探针不会抛错：脚本失败时返回合成 state，必须按内容判定可信度，别用坏数据覆盖缓存
  assert.ok(seg.includes('probeOk'), '/test 要按内容判断探针是否可信')
  assert.ok(seg.includes('fresh.error'), '合成失败 state 靠 error 识别')
  // 冷启动身份竞态：探针前先解析身份，否则探的 AUMID 和发的 AUMID 可能不一致
  assert.ok(seg.includes('ensureIdentity'), '/test 探针前要先定身份')
})

// ── 2026-11-30 task-12：/test 的"身份没生效"归因必须分原因，不能一律说"系统开关关闭" ──
test('/test 归因：按不同原因给不同文案（未知枚举 ≠ 系统开关关闭）', () => {
  const reason = mod.identityFailureReason
  assert.equal(typeof reason, 'function', 'index.js 要导出纯函数 identityFailureReason 便于锁定归因')

  assert.equal(reason({ shortcut: null, setting: 'Enabled' }), '快捷方式缺失')

  const unknown = reason({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByFancyNewPolicy' })
  assert.ok(unknown.includes('Windows 不认可这个通知身份'), '未知枚举要归因为"身份不被认可"，实际：' + unknown)
  assert.ok(unknown.includes('DisabledByFancyNewPolicy'), '要带上具体 setting，便于排障')
  assert.ok(!unknown.includes('系统开关关闭'), '未知枚举不许说成"系统开关关闭"')

  const disabled = reason({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledForApplication' })
  assert.ok(disabled.includes('系统开关关闭（DisabledForApplication）'), '已知禁用值才说系统开关关闭，实际：' + disabled)

  assert.equal(reason({ shortcut: 'C:\\x\\DSH.lnk', setting: 'NoIdentity' }), 'Windows 还没认出这个通知身份')
  // 真机实测：Setting 缓存 Enabled，但注册表 Enabled=0（appEnabled===0）→ 归因仍是系统开关关闭
  assert.equal(reason({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', appEnabled: 0 }), '系统开关关闭')
})

// ── issue #3：/test 被拒回执必须用投递 stderr 解析的 Setting，不是探针缓存值 ──
test('/test suppressed 归因：用 parseSuppressedSetting 的解析值拼 note 并回填 setting', () => {
  const seg = testRouteSource()
  assert.ok(seg.includes('parseSuppressedSetting'), '/test 要解析本次投递 stderr 的 Setting')
  assert.ok(seg.includes('(ldSuppressedSetting || state.setting)'), 'note 要优先用解析值，解析不到才退回探针值，保住文案形状')
  assert.ok(seg.includes('setting: testSetting'), '回执 setting 要用拒发时的有效值，不是探针缓存')
  assert.ok(!seg.includes("'Windows 明确拒绝了通知（' + state.setting + '）'"), '旧的拿探针值冒充真因必须消失')
})

test('/test 路由用 identityFailureReason，旧的二元归因必须消失', () => {
  const seg = testRouteSource()
  assert.ok(seg.includes('h.identityFailureReason(state, h.effectiveLanguage)'), '/test note 要复用按原因归因的 helper 并按生效语言取词（P1 第二批）')
  assert.ok(!seg.includes("(!state.shortcut ? '快捷方式缺失' : '系统开关关闭')"), '旧二元归因必须删除')
})
