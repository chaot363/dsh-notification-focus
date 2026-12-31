// origin: b7-fix/deepseek-v4.1-flash | 2026-12-12T23:22:00+08:00 | B7 焦点感知安全子集：①多命中 fail-open / ②心跳重报 / ④Host 单调新鲜度
//
// 只测本次改动，不复制旧断言：
//   · ① / ② 从 client.js 抠出纯函数真跑（与 types-mode/banner 同一手法），另加接线静态断言
//   · ④ 真跑 Host 纯函数 + 真打 /api/dsh-notify/focus 路由（假 ctx / 假 req-res，与 test-route 同一手法）
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const clientSrc = readFileSync(join(root, 'client.js'), 'utf8').replace(/\r\n/g, '\n')
const hostSrc = ['index.js', 'routes.js', 'routes/presence.js', 'routes/config.js', 'routes/health.js', 'routes/media.js', 'routes/history.js', 'approval-flow.js'].map((f) => readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n')).join('\n')

// 隔离持久化目录，绝不碰用户真实 settings.json（与 types-mode 同法）
const stateDir = mkdtempSync(join(tmpdir(), 'dshnotify-b7-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir
after(() => { try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ } })

// 按大括号配平把 client.js 里的纯函数抠出来真跑（这些函数不含模板串，配平安全）
function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(')
  assert.ok(start >= 0, 'function not found: ' + name)
  const i = src.indexOf('{', start)
  let depth = 0
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(start, j + 1) }
  }
  throw new Error('unbalanced braces for ' + name)
}
const clientFns = new Function(
  extractFn(clientSrc, 'pickMainViewSession') + '\n' +
  extractFn(clientSrc, 'sessionTitleOf') + '\n' +
  extractFn(clientSrc, 'createFocusHeartbeat') + '\n' +
  'return { pickMainViewSession, sessionTitleOf, createFocusHeartbeat };',
)()
const { pickMainViewSession, sessionTitleOf, createFocusHeartbeat } = clientFns

// ── ① 多命中选择 fail-open ────────────────────────────────────────────────
const sess = (id, mv, extra = {}) => ({ id, retainedBy: { mainView: mv }, ...extra })

test('① 恰好 1 个 mainView 命中 → 返回该会话', () => {
  const only = sess('s1', 1, { title: '周报' })
  const r = pickMainViewSession([sess('a', 0), only, { id: 'b' }])
  assert.equal(r.matches, 1)
  assert.equal(r.session, only)
})

test('① 0 命中 / 非数组 / 空数组 → 未知（fail-open）', () => {
  for (const input of [[], undefined, null, {}, [sess('a', 0)], [{ id: 'b' }]]) {
    const r = pickMainViewSession(input)
    assert.equal(r.session, undefined)
    assert.equal(r.matches, 0)
  }
})

test('① ≥2 命中 → 未知（绝不取第一个），并给出命中数供节流诊断', () => {
  const a = sess('a', 1)
  const b = sess('b', 2)
  const r = pickMainViewSession([a, b, sess('c', 0)])
  assert.equal(r.session, undefined, '双命中必须按未知处理，不能猜第一个')
  assert.equal(r.matches, 2)
  assert.equal(pickMainViewSession([a, b, sess('c', 3)]).matches, 3)
})

test('① mainView 非 number（true/"1"/-1/0）一律不算命中', () => {
  const bad = [
    null, 42, 'x',
    { id: 'a', retainedBy: { mainView: true } },
    { id: 'b', retainedBy: { mainView: '1' } },
    { id: 'c', retainedBy: { mainView: -1 } },
    { id: 'd', retainedBy: { mainView: 0 } },
    { id: 'e', retainedBy: {} },
  ]
  const r = pickMainViewSession(bad)
  assert.equal(r.session, undefined)
  assert.equal(r.matches, 0)
})

test('① sessionTitleOf: title 优先、displayTitle 兜底、空值返回 undefined', () => {
  assert.equal(sessionTitleOf({ title: '  周报 ', displayTitle: '另一标题' }), '  周报 ')
  assert.equal(sessionTitleOf({ title: '   ', displayTitle: '显示名' }), '显示名')
  assert.equal(sessionTitleOf({ displayTitle: '显示名' }), '显示名')
  assert.equal(sessionTitleOf({ displayTitle: '' }), undefined)
  assert.equal(sessionTitleOf(null), undefined)
  assert.equal(sessionTitleOf('x'), undefined)
})

test('① client 接线：id/title 同源取自 pickMainViewSession，多命中写节流 diag', () => {
  assert.ok(clientSrc.includes('const picked = pickMainViewSession(Object.values(byId))'))
  assert.ok(clientSrc.includes('if (picked.matches >= 2) noteMultiMatch(picked.matches)'))
  assert.ok(clientSrc.includes("cdiag('focus multi-match: '"), '多命中必须留一条诊断')
  assert.ok(clientSrc.includes('n === lastMultiMatchCount && now - lastMultiMatchDiagAt < 60000'),
    '多命中诊断必须节流，避免活动事件刷屏')
  // 旧实现：遍历里取首个命中就 return —— 必须消失（改由纯函数判定"恰好一个"）
  assert.ok(!/if \(typeof mv === 'number' && mv > 0 && typeof s\.id === 'string'\) return s\.id/.test(clientSrc),
    '旧的"取第一个 mainView 命中"写法必须删除')
})

// ── ② 心跳重报 ────────────────────────────────────────────────────────────
test('② createFocusHeartbeat: start 幂等（只建 1 个 interval），周期 45–60s', () => {
  const created = []
  const h = createFocusHeartbeat({
    setIntervalFn: (fn, ms) => { created.push({ fn, ms }); return 7 },
    clearIntervalFn: () => {},
    hasFocus: () => true,
    onTick: () => {},
  })
  h.start()
  h.start()
  assert.equal(created.length, 1, '重复 start 不得重复创建 interval')
  assert.equal(h.isRunning(), true)
  const ms = created[0].ms
  assert.ok(ms >= 45000 && ms <= 60000, '心跳周期必须在 45–60s，实际 ' + ms + 'ms')
})

test('② 心跳触发一次：前台调 onTick，无焦点不调', () => {
  let focus = true
  let ticks = 0
  let handler = null
  const h = createFocusHeartbeat({
    setIntervalFn: (fn) => { handler = fn; return 1 },
    clearIntervalFn: () => {},
    hasFocus: () => focus,
    onTick: () => { ticks++ },
  })
  h.start()
  assert.equal(typeof handler, 'function', 'interval 回调必须可被假定时器触发')
  assert.equal(h.tick(), true)
  assert.equal(ticks, 1, '前台一次 tick 必须强制重报一次')
  focus = false
  assert.equal(h.tick(), false)
  assert.equal(ticks, 1, 'document 无焦点时不得续期')
})

test('② dispose 后不再触发：interval 被清、已排队的 tick 空转、不再调 onTick', () => {
  const cleared = []
  let ticks = 0
  let handler = null
  const h = createFocusHeartbeat({
    setIntervalFn: (fn) => { handler = fn; return 42 },
    clearIntervalFn: (t) => cleared.push(t),
    hasFocus: () => true,
    onTick: () => { ticks++ },
  })
  h.start()
  h.stop()
  assert.deepEqual(cleared, [42], 'dispose 必须 clearInterval')
  assert.equal(h.isRunning(), false)
  const queuedTick = handler
  queuedTick() // 模拟清理前已排队的一拍
  h.tick()
  assert.equal(ticks, 0, 'dispose 后心跳不得再上报')
})

test('② onTick 抛错不能炸掉心跳/主链', () => {
  let handler = null
  const h = createFocusHeartbeat({
    setIntervalFn: (fn) => { handler = fn; return 1 },
    clearIntervalFn: () => {},
    hasFocus: () => true,
    onTick: () => { throw new Error('boom') },
  })
  h.start()
  assert.doesNotThrow(() => handler())
  assert.equal(h.tick(), true, '一次失败后心跳仍算正常触发')
})

test('② wiring：effect 创建/启动/清理心跳；force 重报绕过签名去重；未知会话不续期', () => {
  assert.ok(clientSrc.includes('const focusHeartbeat = createFocusHeartbeat({'))
  assert.ok(clientSrc.includes('focusHeartbeat.start()'))
  assert.ok(clientSrc.includes('try { focusHeartbeat.stop() } catch'))
  assert.ok(clientSrc.includes('report(true)'), '心跳必须走 force 重报')
  assert.ok(clientSrc.includes('if (force !== true && sig === lastReport) return'),
    'force 重报必须绕过签名去重，否则心跳不生效')
  assert.ok(clientSrc.includes('if (!currentSessionInfo().id) return'),
    '0/多命中（未知会话）不续期，保持 fail-open')
})

// ── ④ Host 单调新鲜度 ────────────────────────────────────────────────────
const mod = await import('file://' + join(root, 'index.js').replace(/\\/g, '/'))
const t = mod.__test

test('④ focusFreshByMono: 纯单调差值，恰好 TTL = 过期，非法值不新鲜', () => {
  assert.equal(t.focusFreshByMono(1100, 1000, 300), true)
  assert.equal(t.focusFreshByMono(1299, 1000, 300), true)
  assert.equal(t.focusFreshByMono(1300, 1000, 300), false, '恰好到达 TTL 即过期（< 不是 <=）')
  assert.equal(t.focusFreshByMono(1000, 0, 300), false, 'atMono=0 = 没有有效上报')
  assert.equal(t.focusFreshByMono(900, 1000, 300), false, 'monoNow 早于 monoAt = 异常组合，必须判不新鲜（方向安全）')
  assert.equal(t.focusFreshByMono(NaN, 1000, 300), false)
  assert.equal(t.focusFreshByMono(1000, NaN, 300), false)
  assert.equal(t.FOCUS_FRESH_MS, 5 * 60 * 1000)
})

test('④ isFocusFresh 旧墙钟兜底：时间倒流/非法 now 一律不新鲜（fail-open）', () => {
  const t = mod.__test
  assert.equal(t.isFocusFresh(1000, { at: 2000 }), false, 'now<at（时钟回拨）必须判不新鲜')
  assert.equal(t.isFocusFresh(2000, { at: 1000 }), true, '正常墙钟差值仍新鲜')
  assert.equal(t.isFocusFresh('x', { at: 1000 }), false, '非法 now 不新鲜')
  assert.equal(t.isFocusFresh(1000 + t.FOCUS_FRESH_MS, { at: 1000 }), false, '恰好 TTL 过期')
})

test('④ 墙钟回拨/前跳不影响新鲜度：atMono 优先，墙钟 at 只作展示', () => {
  const ttl = t.FOCUS_FRESH_MS
  const wallNow = Date.now()
  // 墙钟被回拨后，旧上报的 at 看起来是"未来"（旧实现会一直新鲜）→ atMono 已过期必须判陈旧
  const rolledBack = { away: false, sessionId: 's1', at: wallNow + 86400_000, atMono: 1000 }
  assert.equal(t.isFocusFresh(wallNow, rolledBack, 1000 + ttl + 1), false)
  // 墙钟前跳后，新上报的 at 看起来"很久以前"（旧实现会提前过期）→ atMono 新鲜必须判新鲜
  const jumpedForward = { away: false, sessionId: 's1', at: wallNow - 86400_000, atMono: 5000 }
  assert.equal(t.isFocusFresh(wallNow, jumpedForward, 5100), true)
  // 门控同口径：陈旧 → fail-open 照弹；新鲜 + 同会话 → 抑制
  assert.equal(t.shouldNotifyNow(wallNow, rolledBack, false, 0, false, 's1', 1000 + ttl + 1), true)
  assert.equal(t.shouldNotifyNow(wallNow, jumpedForward, false, 0, false, 's1', 5100), false)
  // 省略 monoNow 参数时现取单调时钟：atMono 用刚取到的 monotonicNow，差值≈0，任何 uptime 都新鲜
  assert.equal(t.isFocusFresh(wallNow, { away: false, sessionId: 's1', at: wallNow, atMono: t.monotonicNow() }), true)
  // 陈旧判定显式给 monoNow，不依赖"系统 uptime > TTL"（刚开机 <5 分钟也不会误判）
  assert.equal(t.shouldNotifyNow(wallNow, rolledBack, false, 0, false, 's1', t.monotonicNow() + ttl + 1), true)
})

test('④ isFocusSuppressed 透传单调时基；旧"只有墙钟 at"形状仍兼容（不回归）', () => {
  const ttl = t.FOCUS_FRESH_MS
  const legacy = { away: false, sessionId: 's1', at: 1000 }
  // 旧形状（integration.test 构造）：墙钟语义照旧
  assert.equal(t.isFocusSuppressed(1500, legacy, false, 0, false, 's1'), true)
  assert.equal(t.isFocusSuppressed(1000 + ttl, legacy, false, 0, false, 's1'), false)
  // 新形状：单调过期时 isFocusSuppressed 必须为 false（不挂起、由 shouldDeliver fail-open 照弹）
  const mono = { away: false, sessionId: 's1', at: Date.now(), atMono: 1000 }
  assert.equal(t.isFocusSuppressed(Date.now(), mono, false, 0, false, 's1', 1000 + ttl + 1), false)
  assert.equal(t.isFocusSuppressed(Date.now(), mono, false, 0, false, 's1', 1200), true)
})

test('④ Host 源码接线：/focus 记录 atMono，门控调用都传单调时基，旧墙钟差值判定必须消失', () => {
  assert.ok(hostSrc.includes('atMono: monotonicNow()'), '/focus POST 必须记单调接收时间')
  assert.ok(hostSrc.includes('atMono: 0'), '初值必须无有效单调时间（fail-open）')
  assert.ok(hostSrc.includes('shouldNotifyNow(now, focusState, quietActive, snoozeUntil, ALWAYS_NOTIFY, sid, monotonicNow())'),
    'shouldDeliver 必须传单调时基')
  assert.ok(hostSrc.includes('isFocusSuppressed(now, h.focusState, quietActive, h.snoozeUntil, h.ALWAYS_NOTIFY, sid, monotonicNow())'),
    '审批挂起判定必须传单调时基')
  assert.ok(!hostSrc.includes('const fresh = Number(now) - Number(focus?.at || 0) < FOCUS_FRESH_MS'),
    '旧的墙钟新鲜度判定必须删除（半改会留下第二真相）')
})

// ── ④ 路由级：真 POST 一次焦点上报，Host 记的是单调接收时间 ──────────────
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

function focusCall(method, body) {
  const handler = routes.get('/api/dsh-notify/focus')
  assert.ok(handler, 'focus 路由未注册')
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

test('④ /focus POST 后：GET 能读到 atMono（单调）+ at（墙钟），门控立刻可抑制同会话', async () => {
  const post = await focusCall('POST', { away: false, sessionId: 's1', focused: true, at: Date.now() })
  assert.equal(post.status, 200)
  const got = await focusCall('GET')
  const st = JSON.parse(got.body)
  assert.equal(st.sessionId, 's1')
  assert.equal(st.away, false)
  assert.ok(Number.isFinite(st.atMono) && st.atMono > 0, 'Host 必须记录单调接收时间（atMono）')
  assert.ok(Math.abs(st.at - Date.now()) < 5000, 'at 仍是墙钟接收时刻，供日志/展示')
  // 刚上报 + 同一会话 → 抑制；别的会话照弹
  assert.equal(t.shouldNotifyNow(Date.now(), st, false, 0, false, 's1', t.monotonicNow()), false)
  assert.equal(t.shouldNotifyNow(Date.now(), st, false, 0, false, 's2', t.monotonicNow()), true)
  // 人为把单调时间推到 TTL 之外 → 陈旧，fail-open 照弹
  assert.equal(t.shouldNotifyNow(Date.now(), st, false, 0, false, 's1', st.atMono + t.FOCUS_FRESH_MS), true)
})
