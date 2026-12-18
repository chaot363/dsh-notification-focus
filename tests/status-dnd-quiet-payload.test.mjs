// origin: code-fixer | 2026-12-17T00:25:00+08:00 | B3 quietNow 真实 /status 载荷 + F14 DND unknown 真实 payload/时机（注入假 watcher，按首采样前后驱动 onState）
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { dndUnknownForHealth, evaluateHealth } from '../health.js'
import { isDndGated } from '../system-dnd.js'

const stateDir = mkdtempSync(join(tmpdir(), 'dshnotify-dndpayload-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir
const here = dirname(fileURLToPath(import.meta.url))
const mod = await import('../index.js')

after(() => {
  try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ }
})

// ── 可控假 DND watcher（同 dnd-wiring.test 的注入点；不发真实 PowerShell/探针）──
let factoryMode = 'ok'
const watchers = []
const factory = (opts) => {
  const w = {
    opts, started: 0, stopped: 0, startCalls: 0,
    start() { this.startCalls += 1; if (factoryMode === 'throw-start') throw new Error('boom foreground'); this.started += 1 },
    stop() { this.stopped += 1 },
    isRunning() { return this.started > this.stopped },
  }
  watchers.push(w)
  return w
}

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
mod.apply(ctx, { createDndWatcher: factory })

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
const postConfig = async (body) => {
  const r = await call('/api/dsh-notify/config', 'POST', body)
  assert.equal(r.status, 200, 'config POST 应成功: ' + r.body.slice(0, 200))
  return JSON.parse(r.body)
}
const getStatus = async () => {
  const r = await call('/api/dsh-notify/status', 'GET')
  assert.equal(r.status, 200)
  return JSON.parse(r.body)
}

// deliveryStateLine 直接取自 client.js（与 settings-ux.test 同一 extractFn 手法），真判定渲染文本。
const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')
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
const deliveryStateLine = new Function(extractFn(client, 'deliveryStateLine') + '\nreturn deliveryStateLine;')()

// ── B3：quietNow 由 Host 真实 quiet 时段语义驱动，/status 载荷 → deliveryStateLine 显示「生效中」──
test('B3：静音时段内 /status 返回 quietNow=true 且 deliveryStateLine 显示「静音时段：生效中」；时段外 false 不显示', async () => {
  const pad = (n) => String(n).padStart(2, '0')
  const hhmm = (mins) => { const m = ((mins % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ':' + pad(m % 60) }
  const now = new Date()
  const cur = now.getHours() * 60 + now.getMinutes()
  // 跨午夜也正确：覆盖 [当前分钟-1, 当前分钟+2)（足够覆盖测试执行的几十毫秒/分钟边界）。
  const start = hhmm(cur - 1)
  const end = hhmm(cur + 2)
  const inQuiet = await postConfig({ quietStart: start, quietEnd: end })
  assert.equal(inQuiet.quietStart, start)
  assert.equal(inQuiet.quietEnd, end)
  const s1 = await getStatus()
  assert.equal(typeof s1.quietNow, 'boolean', '/status 顶层必须稳定输出 quietNow 布尔值')
  assert.equal(s1.quietNow, true, '静音时段内 quietNow 必须为 true（' + start + '-' + end + '）')
  const line1 = deliveryStateLine(s1)
  assert.ok(line1.includes('静音时段：生效中'), '静音时段内 deliveryStateLine 必须显示生效中：' + line1)
  assert.ok(line1.includes('系统免打扰联动：关'), 'quietNow 与 DND 门控段独立并存：' + line1)

  // 静音时段写成明确不覆盖当前分钟的空配置 → 时段外 false；同一渲染判定不显示。
  const outQuiet = await postConfig({ quietStart: '', quietEnd: '' })
  assert.equal(outQuiet.quietEnd, '')
  const s2 = await getStatus()
  assert.equal(s2.quietNow, false, '时段外 /status quietNow 必须为 false')
  assert.ok(!deliveryStateLine(s2).includes('静音时段'), '时段外 deliveryStateLine 不得显示静音时段段：' + deliveryStateLine(s2))

  // /repair 等共用 selfCheckPayload 的路径也带同一字段与值（重设时段内再调用）。
  await postConfig({ quietStart: start, quietEnd: end })
  const rep = await call('/api/dsh-notify/repair', 'POST')
  assert.equal(rep.status, 200)
  const repJson = JSON.parse(rep.body)
  assert.equal(repJson.quietNow, true, '/repair 使用同一 selfCheckPayload，也应带 quietNow=true')
  assert.ok(deliveryStateLine(repJson).includes('静音时段：生效中'))
  // 还原清空，避免影响同文件后续 DND 测试的 payload 断言。
  await postConfig({ quietStart: '', quietEnd: '' })
})

// ── F14：首采样前 at===0 不算探针失败；失败/成功/启动失败后的 payload 时机 ─────────────────
test('F14：开启门控后首采样前不报警（at===0）；失败后 at>0→unknown；成功采样→active 真值；watcher 启动失败→仍有失败证据', async () => {
  assert.equal(watchers.length, 0, '前置：门控默认关闭，不应起 watcher')
  // 开启门控 → Host 起 watcher（尚未 emit 任何 onState）
  await postConfig({ respectSystemDnd: true })
  assert.equal(watchers.length, 1, '开启门控应立即启动 watcher')
  assert.equal(watchers[0].started, 1)
  const emit = (state) => watchers[0].opts.onState(state)

  // 1) 首采样前：DND_UNKNOWN_STATE 初值 at:0, error:null → 不得报“探针失败”。
  const s0 = await getStatus()
  assert.ok(s0.dnd, '门控开启时 /status 应带 dnd 状态')
  assert.equal(s0.dnd.active, null)
  assert.equal(s0.dnd.at, 0, '首采样前 at 必须为 0（DND_UNKNOWN_STATE 初值）')
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: s0.dnd }), false, '首采样前 dndUnknown 必须为 false')
  assert.ok(!s0.health.hint.includes('系统免打扰状态未知'), '首采样前 health.hint 不得出现“探针失败”文案：' + s0.health.hint)
  assert.equal(isDndGated({ settingEnabled: true, dndState: s0.dnd, kind: 'success' }), false, 'fail-open：unknown 绝不静音')

  // 2) watcher 运行失败（handleFailure 形状）→ at>0 且 active:null → 真正 unknown。
  emit({ ok: false, active: null, level: null, profile: null, source: 'none', at: Date.now(), error: null })
  const s1 = await getStatus()
  assert.ok(s1.dnd.at > 0, '失败回执必须带 at>0（与首采样前 at===0 区分）')
  assert.equal(s1.dnd.active, null)
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: s1.dnd }), true, '失败后 dndUnknown 必须为 true')
  assert.equal(isDndGated({ settingEnabled: true, dndState: s1.dnd, kind: 'success' }), false, 'fail-open：unknown 仍不静音')
  // 同一 unknown 输入交给 health：健康分支会带上 dndUnknownHint（此处用纯函数验证文案链路；
  // 测试模式 NO_TOAST 下 /status 的 health 自身走 test_mode 分支，不含该 hint）。
  const healthyWithDnd = evaluateHealth({
    probe: { aumid: 'DshNotification', shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true, quns: 5 },
    psOk: true, lastDelivery: null, install: { ok: true },
    dndUnknown: dndUnknownForHealth({ settingEnabled: true, state: s1.dnd }),
  })
  assert.equal(healthyWithDnd.code, 'ok')
  assert.ok(healthyWithDnd.hint.includes('系统免打扰状态未知'), '失败 payload 的 dndUnknown 必须能驱动健康提示：' + healthyWithDnd.hint)

  // 3) dnd-state.ps1 输出 ok:false + error（探针自身失败）同样算异常证据。
  emit({ ok: false, active: null, level: null, profile: null, source: 'none', at: Date.now(), error: 'probe failed: wnf; com' })
  const s1b = await getStatus()
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: s1b.dnd }), true)
  assert.ok(s1b.dnd.at > 0)

  // 4) 成功采样 active=true → payload active 真值，不再 unknown（不再提示）。
  emit({ ok: true, active: true, level: 2, profile: null, source: 'wnf', at: Date.now(), error: null })
  const s2 = await getStatus()
  assert.equal(s2.dnd.active, true)
  assert.ok(s2.dnd.at > 0, '成功采样 payload 带真实采样 at')
  // 注意 /status 的 dnd 公开载荷只含 {active,profile,source,at}（不含内部 ok/error）；
  // Host 内部用原始 dndState.ok===true 判定“已采样”，见下面健康判定与 health.test 的 dndUnknownForHealth 单测。
  assert.notEqual(s2.dnd.active, null, '成功采样后不得再是 unknown（active=null）')
  assert.equal(isDndGated({ settingEnabled: true, dndState: s2.dnd, kind: 'success' }), true, 'active=true 时门脚本体保持原语义（静音非审批音频）')
  assert.equal(isDndGated({ settingEnabled: true, dndState: s2.dnd, kind: 'approval' }), false, '审批永不静音')

  // 5) 成功采样 active=false → payload 反映 false，unknown 仍为 false。
  emit({ ok: true, active: false, level: 0, profile: null, source: 'wnf', at: Date.now(), error: null })
  const s3 = await getStatus()
  assert.equal(s3.dnd.active, false)
  assert.notEqual(s3.dnd.active, null, '成功采样 active=false 时 payload 不应回到 unknown')

  // 6) 卸载式关闭 → 停 watcher、dnd 字段消失、unknown=false。
  await postConfig({ respectSystemDnd: false })
  assert.equal(watchers[0].stopped, 1)
  const sOff = await getStatus()
  assert.equal(sOff.dnd, undefined, '门控关闭时 /status 不带 dnd 字段')
  assert.equal(dndUnknownForHealth({ settingEnabled: false, state: s3.dnd }), false)

  // 7) watcher 启动抛错 → catch 必须写入失败证据（at>0 + error），不能停在 at=0 被当成“尚未采样”。
  factoryMode = 'throw-start'
  const on = await postConfig({ respectSystemDnd: true })
  assert.equal(on.respectSystemDnd, true)
  const sFailStart = await getStatus()
  assert.ok(sFailStart.dnd, '启动失败后门控仍开启，dnd 字段应存在')
  assert.ok(sFailStart.dnd.at > 0, '启动失败必须写 at>0 作为失败证据')
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: sFailStart.dnd }), true, 'watcher 启动失败必须仍能提示（unknown=true）')
  // 收尾：关掉门控停掉失败的 watcher，避免残留状态。
  factoryMode = 'ok'
  await postConfig({ respectSystemDnd: false })
})
