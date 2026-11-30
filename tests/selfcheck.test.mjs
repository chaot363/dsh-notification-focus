// origin: lead/deepseek-v4.1-flash | 2026-11-29T17:10:00+08:00 | 自检自动化：纯逻辑 + 三条路由的回归测试
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import {
  parseInstallOutput, parseProtocolOutput, decideRepairs, describeSelfCheck, extractJson,
} from '../selfcheck.js'

const here = dirname(fileURLToPath(import.meta.url))

// ── 纯逻辑 ────────────────────────────────────────────────────────────────
test('parseInstallOutput reads the install script contract', () => {
  const out = [
    'CONFLICT_NOTE=DSH.lnk belongs to someone else',
    'SHORTCUT=created DSH Notification.lnk',
    'AUMID_REGISTERED aumid=DshNotification display=DSH',
    'ICON_URI=C:\\x\\assets\\icon.ico',
    'SHORTCUT_PATH=C:\\Users\\u\\Start Menu\\Programs\\DSH Notification.lnk',
    'MARKER_PATH=C:\\Users\\u\\AppData\\Local\\dsh-notification\\aumid-install.json',
  ].join('\r\n')
  const r = parseInstallOutput(out)
  assert.equal(r.registered, true)
  assert.equal(r.conflictNote, 'DSH.lnk belongs to someone else')
  assert.ok(r.shortcutPath.endsWith('DSH Notification.lnk'))
  assert.ok(r.markerPath.endsWith('aumid-install.json'))
})

test('parseInstallOutput is fail-closed on garbage', () => {
  const r = parseInstallOutput('Access is denied.')
  assert.equal(r.registered, false)
  assert.equal(r.shortcutPath, null)
})

test('parseProtocolOutput distinguishes registered from refused', () => {
  const ok = parseProtocolOutput('REGISTERED: dshnotify -> notify-action-handler.ps1')
  assert.equal(ok.registered, true)
  assert.equal(ok.refused, false)
  const no = parseProtocolOutput('REFUSED: dshnotify is already registered by another owner (marker=C:\\x). No changes made.')
  assert.equal(no.registered, false)
  assert.equal(no.refused, true)
  assert.ok(no.reason.includes('already registered'))
})

test('decideRepairs only acts on what is actually missing', () => {
  const healthy = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true })
  assert.equal(healthy.needsAumid, false)
  assert.equal(healthy.needsProtocol, false)
  assert.equal(healthy.actionable, false)

  const noShortcut = decideRepairs({ shortcut: null, setting: 'Enabled', protocolOk: true })
  assert.equal(noShortcut.needsAumid, true)
  assert.equal(noShortcut.actionable, true)

  const noProtocol = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: false })
  assert.equal(noProtocol.needsProtocol, true)
  assert.equal(noProtocol.actionable, true)

  // 系统已经禁用：修也修不好，不能假装能修
  const blocked = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledForApplication', protocolOk: true })
  assert.equal(blocked.blockedBySystem, true)
  assert.equal(blocked.actionable, false)
})

test('describeSelfCheck explains the real reason, never lies about being fixed', () => {
  const missing = describeSelfCheck({ shortcut: null, setting: 'Enabled', protocolOk: false }, { done: [] })
  assert.equal(missing.ok, false)
  assert.ok(missing.text.includes('通知身份'))

  const repaired = describeSelfCheck({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true }, { done: ['aumid', 'protocol'] })
  assert.equal(repaired.ok, true)
  assert.ok(repaired.hint.includes('自动修复'))

  const sysOff = describeSelfCheck({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledForApplication', protocolOk: true }, { done: [] })
  assert.equal(sysOff.ok, false)
  assert.equal(sysOff.level, 'error')
  assert.ok(sysOff.text.includes('Windows 已关闭'))
  assert.ok(sysOff.hint.includes('设置'))

  const policy = describeSelfCheck({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByGroupPolicy', protocolOk: true }, { done: [] })
  assert.equal(policy.ok, false)
  assert.ok(policy.text.includes('组策略'))
})

test('extractJson survives noisy PowerShell output and rejects empty output', () => {
  const noisy = 'WARNING: something\r\n{"aumid":"DshNotification","setting":"Enabled"}\r\n'
  assert.deepEqual(extractJson(noisy), { aumid: 'DshNotification', setting: 'Enabled' })
  assert.equal(extractJson('no json here'), null)
  assert.equal(extractJson(''), null)
})

// ── 路由 ──────────────────────────────────────────────────────────────────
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
const mod = await import('file://' + resolve(here, '..', 'index.js').replace(/\\/g, '/'))
mod.apply(ctx)

function call(path, method, rawBody) {
  const handler = routes.get(path)
  assert.ok(handler, 'route missing: ' + path)
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    let body = ''
    const res = {
      statusCode: 200,
      setHeader() { },
      writeHead(c) { this.statusCode = c },
      end(chunk) { if (chunk) body += String(chunk); done({ status: this.statusCode, body }) },
    }
    handler(req, res)
    if (rawBody !== undefined) { req.emit('data', rawBody); }
    req.emit('end')
  })
}

test('status route exists, answers GET, and reports the truth under test mode', async () => {
  const r = await call('/api/dsh-notify/status', 'GET')
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.equal(typeof j.ok, 'boolean')
  assert.equal(j.autoRegister, false, '测试模式下自动注册必须关闭')
  assert.ok(typeof j.text === 'string' && j.text.length > 0, '必须有一句人话解释状态')
})

test('status route rejects non-GET', async () => {
  const r = await call('/api/dsh-notify/status', 'POST')
  assert.equal(r.status, 405)
})

test('repair route rejects GET and answers POST', async () => {
  const bad = await call('/api/dsh-notify/repair', 'GET')
  assert.equal(bad.status, 405)
  const ok = await call('/api/dsh-notify/repair', 'POST')
  assert.equal(ok.status, 200)
  const j = JSON.parse(ok.body)
  assert.equal(j.ok, false, '测试模式下不该声称修好了')
})

test('test route reports delivered=false and a reason instead of a fake ok', async () => {
  const r = await call('/api/dsh-notify/test', 'POST')
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.equal(j.ok, true)
  assert.equal(j.delivered, false)
  assert.ok(String(j.note).length > 0, '必须说明为什么没发出去')
})

test('all three routes sit behind the auth fence', async () => {
  for (const [path, method] of [['/api/dsh-notify/status', 'GET'], ['/api/dsh-notify/repair', 'POST'], ['/api/dsh-notify/test', 'POST']]) {
    const saved = ctx.connection.requestRejection
    ctx.connection.requestRejection = () => 403
    const r = await call(path, method)
    ctx.connection.requestRejection = saved
    assert.equal(r.status, 403, path + ' must respect requestRejection')
  }
})
test('settings page shows the self-check verdict and can re-run it', () => {
  const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(client.includes("const STATUS_ROUTE = '/api/dsh-notify/status'"), 'client must know the status route')
  assert.ok(client.includes("const REPAIR_ROUTE = '/api/dsh-notify/repair'"), 'client must know the repair route')
  assert.ok(client.includes("'通知状态'"), 'settings page must show a status row')
  assert.ok(client.includes('selfCheckColor(state.selfCheck)'), 'status must be colour-coded')
  assert.ok(client.includes("'重新检查'"), 'user must be able to re-run the check')
  // 测试按钮必须回显真实结果，而不是固定写"已发送"
  assert.ok(client.includes("d && d.note ? d.note"), 'test button must surface the backend note')
  assert.ok(!client.includes("autoStatus: '已发送测试通知"), 'the old lie must be gone')
})
test('NoIdentity is repairable, not treated as a system block', () => {
  const s = decideRepairs({ shortcut: null, setting: 'NoIdentity', protocolOk: true })
  assert.equal(s.needsAumid, true)
  assert.equal(s.blockedBySystem, false, '缺身份必须允许自动注册')
  assert.equal(s.actionable, true)
  const d = describeSelfCheck({ shortcut: null, setting: 'NoIdentity', protocolOk: true }, { done: [] })
  assert.ok(d.text.includes('通知身份'))
})
test('status payload tells the client whether the button can actually repair', async () => {
  const r = await call('/api/dsh-notify/status', 'GET')
  const j = JSON.parse(r.body)
  assert.equal(typeof j.repairable, 'boolean', '界面要据此把按钮叫「自动修复」还是「重新检查」')
})

// 2026-11-30 用户截图发现：绿色"安装时已验证通过"状态下，主按钮却写着「自动修复」。
// 根因是旧判定把 `test` 也算作"需要修"。这里改用真实函数行为验证，而不是只匹配字符串。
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

test('主按钮文案必须跟 health 的第一个动作一致（绿状态不许写"自动修复"）', () => {
  const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')
  const fn = new Function(extractFn(client, 'selfCheckPrimary') + '\nreturn selfCheckPrimary;')()
  const at = (actions) => fn({ health: { actions } })

  assert.deepEqual(at(['test']), { kind: 'test', label: '发送测试通知' }, '绿色/未验证 → 发测试，不是修复')
  assert.deepEqual(at(['repair']), { kind: 'repair', label: '自动修复' })
  assert.deepEqual(at(['fix-os', 'open-settings']), { kind: 'global', label: '打开系统通知' })
  assert.deepEqual(at([]), { kind: 'check', label: '重新检查' })
  assert.deepEqual(at(undefined), { kind: 'check', label: '重新检查' }, '没有 actions 时退化为重新检查')
  // repair 优先级高于 test；fix-os 最高
  assert.deepEqual(at(['test', 'repair']), { kind: 'repair', label: '自动修复' })
  assert.deepEqual(at(['repair', 'fix-os']), { kind: 'global', label: '打开系统通知' })

  // 旧的错误判定必须彻底消失，且 test 动作要走真正的 /test
  assert.ok(!client.includes('selfCheckNeedsRepair'), '旧判定已删除')
  assert.ok(client.includes('fetch(TEST_ROUTE, { method: \'POST\' })'), 'test 动作必须走 /test')
  assert.ok(client.includes("'导出诊断'"), '必须有一键导出诊断')
  assert.ok(client.includes("'重新检查'"), '已就绪时按钮应为「重新检查」')
})
test('「发送测试通知」不许把"系统静默丢弃"说成已发送', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('const identityOk'), '要判断身份是否真的生效')
  assert.ok(src.includes('这不算发送成功'), '身份没生效时不能报成功')
  assert.ok(src.includes('Windows 是否真的显示不在插件的可控范围'), '成功时也要说清能验证到哪一步')
})
// ── 审查发现的两处真实缺陷（2026-11-29 由独立子代理指出）──────────────────
test('全局开关的"从没成功过"必须用真实投递证据，不能写死 false', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(!src.includes('everDelivered: false'), '写死 false = 已经成功的用户也会被改系统设置')
  assert.ok(src.includes('everDelivered: Boolean(lastDelivery'), '要用最近一次真实投递结果')
})

test('"已自动打开系统通知总开关"的披露不能被 install.ok 门控', () => {
  const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(!client.includes('install.ok && !state.installDismissed'), '验证通知失败时也得把那句披露显示出来')
  assert.ok(client.includes('安装自检没通过'), '没通过时要如实说，而不是隐藏')
})

test('安装报告只报"这一次真的写了什么"（独立复核 P0）', () => {
  const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')
  // 关键：协议/开关要按 steps（我们真跑过的动作）说，不能拿 probe 的 protocolOk 冒充
  assert.ok(client.includes("did.indexOf('protocol') >= 0"), '协议要按 steps 说')
  assert.ok(client.includes("did.indexOf('osapp') >= 0"), '应用开关要按 steps 说')
  assert.ok(client.includes('install.zeroWrites'), '要区分"复用宿主身份"与"注册了新身份"')
  assert.ok(!client.includes("if (install.protocolOk) bits.push"), '不许再用探测结果冒充"已注册"')
  assert.ok(client.includes('if (install.ok)'), '测试通知要说有据才报')
})

test('每个 PowerShell 子进程都要带清理过的环境', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  const idx = []
  const re = /spawn\(\s*'powershell\.exe'/g
  let m
  while ((m = re.exec(src)) !== null) idx.push(m.index)
  assert.ok(idx.length >= 5, '至少 5 处 powershell spawn，实际 ' + idx.length)
  for (const i of idx) {
    const window = src.slice(i, i + 400)
    assert.ok(/env[:,]/.test(window) || window.includes('env: psEnv'), '第 ' + i + ' 处的 spawn 没带 env')
  }
  assert.ok(src.includes('const env = psEnv({'), 'toast 的 env 要由 psEnv 构造')
})

// ── 独立复核 P0（2026-11-29 深夜）─────────────────────────────────────────
// "快捷方式在"不等于"Windows 认这个身份"：CreateToastNotifier 返回 null 时探针写 NoIdentity。
// 旧逻辑不重注册、还判绿 → 用户永远收不到通知。这里守住维修决策。
test('decideRepairs: NoIdentity 即使快捷方式存在也必须重注册', () => {
  const state = { shortcut: 'C:\\x\\DSH.lnk', setting: 'NoIdentity', protocolOk: true }
  const plan = decideRepairs(state)
  assert.equal(plan.needsAumid, true, '快捷方式在但身份不可用，仍要补')
  assert.equal(plan.actionable, true)
})

test('decideRepairs: 正常 Enabled 且快捷方式在时不重注册（不打扰）', () => {
  const plan = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true })
  assert.equal(plan.needsAumid, false)
  assert.equal(plan.actionable, false)
})
