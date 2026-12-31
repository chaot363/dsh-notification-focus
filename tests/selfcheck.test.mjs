// origin: lead/deepseek-v4.1-flash | 2026-11-29T17:10:00+08:00 | 自检自动化：纯逻辑 + 三条路由的回归测试
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import {
  parseInstallOutput, parseProtocolOutput, decideRepairs, describeSelfCheck, extractJson, shouldAttemptAumidInstall,
  shouldFallbackToOwnIdentity, shouldReprobePowerShell, shouldReprobeIdentity, shouldRetryProtocolInstall, PROTOCOL_REFUSED_BACKOFF_MS,
} from '../selfcheck.js'
import './_test-env.mjs'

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

// ── 2026-11-30 P2：extractJson 必须容忍 JSON 之后的尾部垃圾 ────────────────
test('extractJson: JSON 后面多打一行警告/对象时仍能解析（旧实现会整段 parse 失败）', () => {
  assert.deepEqual(extractJson('{"shortcut":"C:\\\\x","setting":"Enabled"} 之后还有一行垃圾'), {
    shortcut: 'C:\\x', setting: 'Enabled',
  })
  assert.deepEqual(extractJson('{"a":1}{"b":2}'), { a: 1 }, '多个片段取第一个能解析的')
  assert.deepEqual(extractJson('{"a":{"b":[1,2]},"c":"}"} trailing'), { a: { b: [1, 2] }, c: '}' },
    '嵌套花括号与字符串里的 } 不能被截断')
  assert.equal(extractJson('{ not json } garbage'), null, '真不是 JSON 时仍要 fail-closed')
  assert.equal(extractJson('{"unclosed":1'), null, '缺右括号不能假装成功')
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
  assert.deepEqual(at(['fix-os', 'open-settings']), { kind: 'global', label: '开启系统通知' })
  assert.deepEqual(at([]), { kind: 'check', label: '重新检查' })
  assert.deepEqual(at(undefined), { kind: 'check', label: '重新检查' }, '没有 actions 时退化为重新检查')
  // repair 优先级高于 test；fix-os 最高
  assert.deepEqual(at(['test', 'repair']), { kind: 'repair', label: '自动修复' })
  assert.deepEqual(at(['repair', 'fix-os']), { kind: 'global', label: '开启系统通知' })

  // 旧的错误判定必须彻底消失，且 test 动作要走真正的 /test
  assert.ok(!client.includes('selfCheckNeedsRepair'), '旧判定已删除')
  assert.ok(client.includes('fetch(TEST_ROUTE, { method: \'POST\' })'), 'test 动作必须走 /test')
  assert.ok(client.includes("'导出诊断'"), '必须有一键导出诊断')
  assert.ok(client.includes("'重新检查'"), '已就绪时按钮应为「重新检查」')
})
test('「发送测试通知」不许把"系统静默丢弃"说成已发送', () => {
  const src = ['routes.js', 'routes/health.js']
    .map((f) => readFileSync(resolve(here, '..', f), 'utf8').replace(/\r\n/g, '\n'))
    .join('\n')
  assert.ok(src.includes('const identityOk'), '要判断身份是否真的生效')
  // P2-2 改版：note 字面量移入 i18n.js 词表（zh 逐字保留），index.js 按生效语言取词
  const i18nSrc = readFileSync(resolve(here, '..', 'i18n.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(i18nSrc.includes('这不算发送成功'), '身份没生效时不能报成功')
  assert.ok(i18nSrc.includes('Windows 是否真的显示不在插件的可控范围'), '成功时也要说清能验证到哪一步')
  assert.ok(src.includes("'host.test.noteIdentityIneffective'"), '/test 身份未生效分支应取词表模板')
  assert.ok(src.includes("'host.test.noteSent'"), '/test 成功分支应取词表模板')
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
  const re = /spawn\(\s*POWERSHELL_EXE/g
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

test('decideRepairs: AUMID 图标目标缺失时也要重注册（iconTargetExists=false）', () => {
  const plan = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true, iconTargetExists: false })
  assert.equal(plan.needsAumid, true, '图标缺失只有重跑 install-aumid 能修')
  assert.equal(plan.needsAumidReason, 'icon-missing')
  // 字段缺失（旧探针）不影响原判定
  assert.equal(decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true }).needsAumid, false)
})

// ── 2026-11-30 用户模拟复核：真实枚举名 / MANIFEST 可修 / 未知枚举兜底 / 协议目标文件 ──
test('decideRepairs: DisabledByManifest 不能当"系统拦着不可修"的死路（与 health 的 REPAIR 一致）', () => {
  const plan = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByManifest', protocolOk: true })
  assert.equal(plan.needsAumid, true, '重注册自己的身份是有意义的动作')
  assert.equal(plan.blockedBySystem, false, 'MANIFEST 不是组策略那种"改不动"')
  assert.equal(plan.actionable, true)
  // 其它三个禁用值仍然不可自动修（用户/组策略/本应用开关走各自路径）
  for (const setting of ['DisabledForUser', 'DisabledByGroupPolicy']) {
    const p = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting, protocolOk: true })
    assert.equal(p.actionable, false, setting + ' 不该自动修')
  }
})

test('decideRepairs: 未知 setting（未来新增枚举）也按可修处理，防漏判', () => {
  const plan = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByFancyNewPolicy', protocolOk: true })
  assert.equal(plan.needsAumid, true)
  assert.equal(plan.actionable, true)
})

test('decideRepairs: 协议指向的文件不存在时，即使 protocolOk=true 也要重注册', () => {
  const plan = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true, protocolTargetExists: false })
  assert.equal(plan.needsProtocol, true, '字符串还在 ≠ 文件还在')
  assert.equal(plan.actionable, true)
  // 旧探针没有该字段（undefined）→ 保持原逻辑
  const legacy = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true })
  assert.equal(legacy.needsProtocol, false)
})

test('decideRepairs: 协议指向旧目录（死角 P2-2）时也要重注册到当前目录', () => {
  const stale = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true, protocolTargetExists: true, protocolTargetCurrent: false })
  assert.equal(stale.needsProtocol, true, '文件还在 ≠ 跑的是当前版本')
  assert.equal(stale.actionable, true)
  const current = decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true, protocolTargetExists: true, protocolTargetCurrent: true })
  assert.equal(current.needsProtocol, false)
  const d = describeSelfCheck({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true, protocolTargetCurrent: false }, { done: [] })
  assert.equal(d.ok, false)
  assert.ok(d.text.includes('旧版') || d.text.includes('当前'), '状态文案要点明旧处理器：' + d.text)
})

test('describeSelfCheck: MANIFEST 禁用不再说"链路正常"，给修复/导出指引', () => {
  const d = describeSelfCheck({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByManifest', protocolOk: true }, { done: [] })
  assert.equal(d.ok, false)
  assert.equal(d.level, 'error')
  assert.ok(d.text.includes('应用清单'), '实际文案：' + d.text)
  assert.ok(!d.text.includes('链路正常'), '不能说链路正常')
  assert.ok(d.hint.includes('自动修复') && d.hint.includes('导出诊断'))
})

test('describeSelfCheck: 未知 setting 兜底成 error（不落进"链路正常"）', () => {
  const d = describeSelfCheck({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByFancyNewPolicy', protocolOk: true }, { done: [] })
  assert.equal(d.ok, false)
  assert.equal(d.level, 'error')
  assert.ok(!d.text.includes('链路正常'))
})

test('describeSelfCheck: 协议目标文件不存在 → warn 且不说链路正常', () => {
  const d = describeSelfCheck({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true, protocolTargetExists: false }, { done: [] })
  assert.equal(d.ok, false)
  assert.equal(d.level, 'warn')
  assert.ok(/不存在|没反应/.test(d.text), '实际文案：' + d.text)
})

// ── 2026-11-30 P0-2：psOk 探针必须与真实投递同形态（-File 跑临时 .ps1） ──────
test('PowerShell 探针必须写临时 .ps1 用 -File 执行（-Command 不受执行策略限制，会误报可用）', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  const start = src.indexOf('function probePowerShell(')
  assert.ok(start > 0, '找不到 probePowerShell')
  const end = src.indexOf('\n}', start)
  const body = src.slice(start, end + 2)
  assert.ok(body.includes("'-File'"), '探针必须用 -File 跑脚本文件（GPO/AppLocker 只拦 -File）')
  assert.ok(!body.includes("'-Command'"), '不能再用 -Command 探针')
  assert.ok(!/['"]-Command['"]\s*,\s*['"]exit 0['"]/.test(body), '旧的 -Command exit 0 探针必须消失')
  assert.ok(body.includes("'\\uFEFF'"), '临时 .ps1 必须写 UTF-8 BOM（与真实投递同形态）')
  assert.ok(body.includes('writeFileSync(') && body.includes('.ps1'), '必须真的写一个临时 .ps1 再执行')
})

// ── 2026-11-30 复核 V2：系统持续拒绝时的身份注册一次性护栏 ────────────────
test('V2: decideRepairs 暴露 needsAumidReason（system / missing / no-identity / 空）', () => {
  assert.equal(decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByManifest', protocolOk: true }).needsAumidReason, 'system')
  assert.equal(decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByFancyNewPolicy', protocolOk: true }).needsAumidReason, 'system')
  assert.equal(decideRepairs({ shortcut: null, setting: 'Enabled', protocolOk: true }).needsAumidReason, 'missing')
  assert.equal(decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'NoIdentity', protocolOk: true }).needsAumidReason, 'no-identity')
  assert.equal(decideRepairs({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true }).needsAumidReason, '')
})

test('V2: MANIFEST/未知枚举每进程只自动尝试一次；手动修复可再试；普通缺身份不受限', () => {
  assert.equal(shouldAttemptAumidInstall({ reason: 'system', trigger: 'startup', attempted: false }), true)
  assert.equal(shouldAttemptAumidInstall({ reason: 'system', trigger: 'status', attempted: true }), false,
    '180s TTL 的自动自检不得反复重跑 install-aumid')
  assert.equal(shouldAttemptAumidInstall({ reason: 'system', trigger: 'startup', attempted: true }), false)
  assert.equal(shouldAttemptAumidInstall({ reason: 'system', trigger: 'repair', attempted: true }), true,
    '用户点「自动修复」时允许再试一次')
  assert.equal(shouldAttemptAumidInstall({ reason: 'missing', trigger: 'status', attempted: true }), true)
  assert.equal(shouldAttemptAumidInstall({ reason: 'no-identity', trigger: 'status', attempted: true }), true)
})

// ── 2026-11-30 复核 V1/V3/V4/V5：index.js 的修复点必须在位 ────────────────
test('V1/V5: host 回退后身份可恢复 own；每次 re-probe 都过超时护栏', () => {
  const src = ['index.js', 'routes.js', 'routes/health.js']
    .map((f) => readFileSync(resolve(here, '..', f), 'utf8').replace(/\r\n/g, '\n'))
    .join('\n')
  // V1：自有身份其实已注册时，identity 不能定格在 {mode:'none'}（否则状态行与绿色矛盾）
  assert.ok(src.includes("state.shortcut && String(state.setting) !== 'NoIdentity'"),
    '回退后要判断自有身份是否已注册')
  assert.ok(src.includes("matched: 'host-disabled-fallback-existing'"), '要切回 mode=own')
  // V4：host + 未知枚举也要走自己的身份回退（判断已抽到 selfcheck.shouldFallbackToOwnIdentity，
  // 真值表见下方；这里只钉 index.js 必须调用纯函数，而不是又写回内联条件）
  assert.ok(src.includes('shouldFallbackToOwnIdentity({ identityMode: identity.mode, probe: state })'),
    'host 身份回退必须由纯函数决定')
  // V5：首探 + 身份回退/regfix/注册/协议 共 5 处 re-probe 都要判超时
  const timeouts = src.match(/if \(abortOnTimeout\(state\)\) return selfState/g) || []
  assert.ok(timeouts.length >= 5, '每处 re-probe 都要判超时并提前返回，实际 ' + timeouts.length)
  // V2：注册前必须过一次性护栏
  assert.ok(/if \(!shouldAttemptAumidInstall\(\{/.test(src), 'install-aumid 前要过护栏')
  assert.ok(src.includes('systemSettingInstallAttempted = true'), '护栏状态要记录')
  // V3：/test 的 identityOk 复用 health 的"已知且非禁用"判定
  assert.ok(src.includes('isKnownGoodSetting(state.setting)'), '/test 不能只看 4 个禁用值')
})

test('顺手：PowerShell 探针临时 .ps1 也纳入 stale 清理', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('psprobe-\\\\d+') || src.includes('psprobe-'), '清理规则要覆盖 dsh-notification-psprobe-*.ps1')
  const start = src.indexOf('function cleanupStaleToastScripts(')
  assert.ok(start > 0)
  const block = src.slice(start, src.indexOf('\n}', start) + 2)
  assert.ok(block.includes('psprobe'), '清理函数本身要包含 psprobe 分支')
})

test('V8: 安装报告不再把"脚本退出码 0"说成"真发了一条"', () => {
  const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(client.includes('已尝试真发一条测试通知'), '措辞要和"是否显示无法确认"一致')
  assert.ok(!client.includes("bits.push('真发了一条测试通知')"), '旧措辞必须消失')
})

// ── 2026-11-30 P2：设置写盘失败不能静默 ────────────────────────────────
test('client 自动保存会读取 persisted 并提示"没写入磁盘"', () => {
  const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(client.includes('d.persisted === false'), '必须读取 Host 的 persisted 字段')
  assert.ok(client.includes('设置没能写入磁盘'), '写盘失败要有可见提示')
})

// ── 2026-11-30 P2：探针 TTL/超时不再把慢机误判成"身份未注册" ─────────────
test('自检缓存 TTL 提到 3 分钟（20s 客户端轮询不再每次都判过期全量重探）', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('const SELF_TTL_MS = 180000'), 'TTL 必须是 180000（3 分钟）')
  assert.ok(client.includes('const POLL_MS = 20000'), '客户端轮询仍是 20s')
})

test('探针超时要单独标记，且 ensureNotificationReady 不能据此去跑注册脚本', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('timedOut'), 'probeNotificationState 要把超时带出来')
  assert.ok(src.includes('if (state.timedOut)'), '自检链路要识别超时')
  assert.ok(src.includes('selfcheck aborted: probe timed out'), '超时后要中止自动修复')
  assert.ok(src.includes("error: timedOut ? 'probe-timeout' : rawErr"), '合成 state 的 error 用语言中立超时码（显示文案走 i18n 词表 host.selfcheck.errorProbeTimeout，P1 第二批）')
})

test('config POST 响应带 persisted，且旧字段保持兼容', () => {
  // 这条只测"路由存在 + 返回形状"：写盘目标在测试里是真实的 %LOCALAPPDATA%，
  // 为不污染用户配置，这里只断言 client 侧契约字段在源码里出现（真跑落盘见 config-persist.test.mjs）。
  const src = ['routes.js', 'routes/config.js']
    .map((f) => readFileSync(resolve(here, '..', f), 'utf8').replace(/\r\n/g, '\n'))
    .join('\n')
  assert.ok(src.includes('hasSettingFields ? await h.persistSettings({ reserved: hasSettingFields }) : true'), '必须等落盘结果再响应；report-only POST 不落盘（P2-1）；落盘不再二次 bump 预约的版本号（F15 TOCTOU）')
  assert.ok(src.includes('{ ...snapshot(), persisted, warnings }'), '响应必须带上 persisted+warnings，且保留原有快照字段')
  assert.ok(src.includes('config POST keys:'), '保留既有诊断日志（per-session-mute 测试依赖）')
})

// ── 2026-11-30 P2-10：host 身份不可用（尤其 NoIdentity）时的回退决策 ──────
test('shouldFallbackToOwnIdentity: host+NoIdentity 必须回退（旧内联条件漏了它 → 修复空转）', () => {
  assert.equal(shouldFallbackToOwnIdentity({
    identityMode: 'host',
    probe: { shortcut: 'C:\\x\\DSH.lnk', setting: 'NoIdentity', protocolOk: true },
  }), true, '快捷方式在但 Windows 不认身份：host 身份绝不注册，只能改用自有身份')
})

test('shouldFallbackToOwnIdentity: 既有行为全部保留（本应用关/MANIFEST/未知枚举/无快捷方式）', () => {
  const at = (setting, extra = {}) => shouldFallbackToOwnIdentity({
    identityMode: 'host', probe: { shortcut: 'C:\\x\\DSH.lnk', setting, protocolOk: true, ...extra },
  })
  assert.equal(at('DisabledForApplication'), true)
  assert.equal(at('Enabled', { appEnabled: 0 }), true)
  assert.equal(at('DisabledByManifest'), true)
  assert.equal(at('DisabledByFancyNewPolicy'), true, '未来未知枚举：health 给了 REPAIR，不并入就空转')
  assert.equal(at('Enabled', { shortcut: null }), true, '探针正常但没快捷方式')
})

test('shouldFallbackToOwnIdentity: 不该回退的别乱动', () => {
  const base = { identityMode: 'host', probe: { shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true } }
  assert.equal(shouldFallbackToOwnIdentity(base), false, '启用的宿主身份就用它（零写入）')
  assert.equal(shouldFallbackToOwnIdentity({ ...base, probe: { ...base.probe, setting: 'Unknown' } }), false,
    'Unknown = 刚注册等系统判定，不是"身份坏了"')
  assert.equal(shouldFallbackToOwnIdentity({ ...base, probe: { ...base.probe, setting: 'DisabledForUser' } }), false,
    '全局禁用换身份也没用，不该回退')
  assert.equal(shouldFallbackToOwnIdentity({ identityMode: 'own', probe: { setting: 'NoIdentity' } }), false)
  assert.equal(shouldFallbackToOwnIdentity({ identityMode: 'none', probe: { setting: 'NoIdentity' } }), false)
  assert.equal(shouldFallbackToOwnIdentity({}), false)
})

test('shouldFallbackToOwnIdentity: 探针自身失败时不回退（不拿抖动的合成 state 改身份）', () => {
  const broken = { shortcut: null, setting: 'Unknown', protocolOk: false, error: 'probe produced no output' }
  assert.equal(shouldFallbackToOwnIdentity({ identityMode: 'host', probe: broken }), false)
  assert.equal(shouldFallbackToOwnIdentity({
    identityMode: 'host',
    probe: { shortcut: null, setting: 'Unknown', timedOut: true, error: '探针超时（20s 内未跑完）' },
  }), false)
})

// ── 2026-11-30 P2-9：psOk 恢复策略（false 不再进程内粘滞） ────────────────
test('shouldReprobePowerShell: null 首探 / true 不探 / false 超 30s 才重探', () => {
  const t0 = 1_000_000
  assert.equal(shouldReprobePowerShell({ psOk: null, psOkAt: 0, now: t0 }), true, '还没测过：探')
  assert.equal(shouldReprobePowerShell({ psOk: true, psOkAt: t0, now: t0 + 999_999 }), false, '可用时不折腾')
  assert.equal(shouldReprobePowerShell({ psOk: false, psOkAt: t0, now: t0 + 10_000 }), false,
    '刚判定失败：30s 内不重探（防 spawn 风暴）')
  assert.equal(shouldReprobePowerShell({ psOk: false, psOkAt: t0, now: t0 + 30_000 }), false, '边界：正好 30s 不探')
  assert.equal(shouldReprobePowerShell({ psOk: false, psOkAt: t0, now: t0 + 30_001 }), true, '超过 30s：允许重探一次')
  assert.equal(shouldReprobePowerShell({ psOk: false, psOkAt: t0, now: t0 + 31_000, minIntervalMs: 60_000 }), false,
    'minIntervalMs 可覆盖（便于测试/以后调参）')
  // 兼容缺省参数：psOk=false 且没有 psOkAt（旧状态）→ 允许立即重探，不等 30s
  assert.equal(shouldReprobePowerShell({ psOk: false }), true)
})

test('shouldReprobeIdentity (F2): 探针失败型 none 超 30s 才重探，own/host/成功路径永不重探', () => {
  const t0 = 5_000_000
  assert.equal(shouldReprobeIdentity({ mode: 'none', matched: 'probe-failed', resolvedAt: t0, now: t0 + 10_000 }), false,
    '30s 内不重探（防探针风暴）')
  assert.equal(shouldReprobeIdentity({ mode: 'none', matched: 'probe-failed', resolvedAt: t0, now: t0 + 30_000 }), false,
    '边界：正好 30s 不探（须超过 30s）')
  assert.equal(shouldReprobeIdentity({ mode: 'none', matched: 'probe-failed', resolvedAt: t0, now: t0 + 30_001 }), true,
    '超过 30s：允许重探')
  assert.equal(shouldReprobeIdentity({ mode: 'own', matched: 'own', resolvedAt: t0, now: t0 + 999_999 }), false,
    'mode=own 永不重探')
  assert.equal(shouldReprobeIdentity({ mode: 'host', matched: 'exec-path', resolvedAt: t0, now: t0 + 999_999 }), false,
    'mode=host 永不重探')
  assert.equal(shouldReprobeIdentity({ mode: 'none', matched: 'none', resolvedAt: t0, now: t0 + 999_999 }), false,
    '探针成功得出的 none（matched=none）不重探，成功路径行为不变')
  assert.equal(shouldReprobeIdentity({ mode: 'unknown', matched: 'none', resolvedAt: 0, now: t0 }), false,
    'unknown 初始态不走重探分支（走正常首解析）')
})

test('F2 接线守卫: ensureIdentity 重探须重置 unknown 并清 identityReady 后走既有解析路径', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('if (shouldReprobeIdentity({ mode: identity.mode, matched: identity.matched, resolvedAt: identityResolvedAt, now: Date.now() }))'),
    '重探决策必须走纯函数（假时钟可推进验证）')
  assert.ok(src.includes("identity = { mode: 'unknown', aumid: OWN_AUMID, source: '', zeroWrites: false, matched: 'none' }"),
    '重探前须重置为 unknown 初始形态')
  assert.ok(src.includes('identityReady = null'), '须清掉旧 promise，否则不会真的再跑 resolveIdentity')
  assert.ok(src.includes("if (!identityReady) identityReady = resolveIdentity('lazy')"), '重置后走既有 lazy 解析路径（含 3s race）')
})

test('P2-9/P2 候选接线守卫: 成功投递恢复 psOk、自检路径走 30s 限频重探', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('psOk = true; psOkAt = Date.now()'), '投递成功 = PowerShell 可用，必须恢复 psOk')
  assert.ok(src.includes('psOk = false; psOkAt = Date.now()'), '失败判定也要记时间（否则每轮都重探）')
  assert.ok(src.includes('let psOkAt = 0'), 'psOkAt 状态必须存在')
  assert.ok(src.includes('if (!shouldReprobePowerShell({ psOk, psOkAt, now: Date.now() })) return psOk'),
    '重探决策必须走纯函数')
  const awaitReprobe = src.match(/await refreshPsOk\(\)/g) || []
  assert.ok(awaitReprobe.length >= 2, '自检与安装体检两条路径都要走限频重探，实际 ' + awaitReprobe.length)
})

// ── 2026-11-30 P2：selfRunning 单飞互斥（两个入口并发自检不再互相覆盖/重复写） ──
test('ensureNotificationReady 单飞：并发调用共享同一个 in-flight promise', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('if (selfRunning) {') && src.includes('return selfRunning'), '已在跑时直接复用，不再起一轮')
  assert.ok(src.includes('.finally(() => { if (selfRunning === p) selfRunning = null })'),
    '结束后必须清空（只清自己那个 promise，防 dispose 重入误清新锁）')
  assert.ok(src.includes("if (trigger === 'repair') selfQueuedRepair = true"), '修复请求不能被在飞的自检吞掉')
  assert.ok(src.includes('async function runSelfCheck(trigger)'), '原实现抽成内部函数')
  // 补跑的修复在同一生命周期内串行跑完（while 循环），返回最后一次结果
  assert.ok(src.includes('while (selfQueuedRepair)'), '排队修复必须在同一生命周期里循环补跑')
  assert.ok(src.includes("result = await runSelfCheck('repair')"), '循环里跑修复并覆盖结果')
})

test('/repair 不再清空 selfState（超时/失败也不丢上次诊断）', () => {
  const src = ['routes.js', 'routes/health.js']
    .map((f) => readFileSync(resolve(here, '..', f), 'utf8').replace(/\r\n/g, '\n'))
    .join('\n')
  const start = src.indexOf('path: h.REPAIR_PATH')
  const end = src.indexOf("'dsh-notification: repair route'")
  assert.ok(start > 0 && end > start)
  const route = src.slice(start, end)
  assert.ok(!/selfState\s*=\s*null/.test(route), '旧实现开跑前 selfState = null，超时就只剩空白')
  assert.ok(route.includes("await withTimeout(h.ensureNotificationReady('repair'))"))
})

test('ShowBanner 策略：常规自检不改横幅，只有手动修复才改，且尊重 enabled', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes("const needBanner = enabled && trigger === 'repair' && state.appShowBanner === 0"),
    '横幅只在 enabled 且用户点了自动修复时才改（与 regfix.shouldAutoFix 同策略）')
  assert.ok(!src.includes('const needBanner = state.appShowBanner === 0'), '旧的常规自检静默改横幅必须消失')
})

test('selfCheckPayload：host 身份 repairable=false；REFUSED 提示覆盖 protocol_target_stale', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('repairable: hostMode ? false : Boolean(plan.actionable)'),
    'host 身份下修复动作会注册我们自己的身份，界面已换成打开设置 → 不能说可修复')
  assert.ok(src.includes("health.code === 'protocol_target_missing' || health.code === 'protocol_target_stale'"),
    '协议目标过期时也要追加 REFUSED 原因')
})

test('宿主回退先确认新状态再覆盖 identity（瞬态超时不锁死 mode:none）', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('probeNotificationState(OWN_AUMID)'), '确认自有身份时用 aumid 覆盖参数，不在 await 期间改模块级 identity')
  assert.ok(!src.includes('const hostIdentity = identity'), '不再临时改写模块级 identity 再恢复')
  assert.ok(src.includes("ownState.timedOut === true || ownState.error"), '探针不可用时保留原身份')
})

test('启动加载链在 dispose 后不再写运行期状态', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(/settingsReady = settingsStore\.load\(envBaseline\)\s*\n\s*\.then\(\(s\) => \{\s*\n\s*\/\/[^\n]*\n\s*if \(disposed\) return/.test(src),
    'settingsReady 首个 .then 必须开头检查 disposed')
})

test('dispose 复位运行期状态（单飞锁 / 音频队列 / toast 队列 / 导航 / 网关 / 令牌）', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  for (const needle of [
    'selfRunning = null',
    'selfQueuedRepair = false',
    'deliveryApi.clearAudioQueue()',
    'toastLimiter.clear()',
    "pendingNavigation.sessionId = ''",
    'typertGateway = null',
    'dismissFailures = 0',
    'lastRenderErrorMsg =',
    'actionVerifier.consume(t, Number.MAX_SAFE_INTEGER)',
    'rejectStore.revokeKey(rec.key)',
    'approveStore.revokeKey(rec.key)',
  ]) {
    assert.ok(src.includes(needle), 'dispose 缺少复位: ' + needle)
  }
})

// ── 2026-11-30 P2 候选：协议被别的程序占用（REFUSED）的原因要能被界面看到 ──
test('REFUSED 原因写进 selfState.repair，并由 selfCheckPayload 追加到 health.hint', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('else if (parsed.refused) { protocolRefused ='), '协议 REFUSED 必须留痕，不能只写日志')
  assert.ok(src.includes('protocolRefusedAt = protocolRefused.at'), 'REFUSED 时间要记录，供退避判断')
  assert.ok(src.includes('...(protocolRefused ? { protocolRefused } : {})'), '原因要进 selfState.repair')
  assert.ok(src.includes("health.hint = String(health.hint || '') + th(effectiveLanguage, 'host.health.protocolRefusedHint'"), 'health.hint 要追加真实原因（文案走 i18n 词表，P1 第二批）')
  assert.ok(src.includes('...(protocolRefused ? { repair: { protocolRefused } } : {})'),
    '可选新增 repair.protocolRefused（既有字段不变）')
})

test('selfCheckPayload 正常时没有 repair 字段（新增字段只在 REFUSED 时出现，client 无感）', async () => {
  const r = await call('/api/dsh-notify/status', 'GET')
  const j = JSON.parse(r.body)
  assert.equal('repair' in j, false, '没撞到 REFUSED 时不该凭空多出字段')
  assert.equal(typeof j.repaired, 'object', '既有 repaired 字段保持不变')
})

// ── 2026-11-30 P2-8 / 复核 N5：探针 stdout/stderr 统一用 decodeBytes，且按 chunk 累积后一次性解码 ──
test('runPsFile 先累积 Buffer、结束时一次性 decodeBytes（跨 chunk 多字节字符不被劈开）', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  // N5：不能对每个 chunk 单独 decodeBytes（GBK/UTF-8 多字节字符跨 chunk 边界会被劈成替换符）
  assert.ok(!src.includes('out += decodeBytes(d)'), 'stdout 不能按 chunk 解码（会劈开多字节字符）')
  assert.ok(!src.includes('err += decodeBytes(d)'), 'stderr 不能按 chunk 解码')
  assert.ok(/outChunks\.push\((?:d|buf)\)/.test(src), 'stdout 必须先累积原始字节')
  assert.ok(/errChunks\.push\((?:d|buf)\)/.test(src), 'stderr 必须先累积原始字节')
  assert.ok(src.includes('Buffer.concat(outChunks)') && src.includes('Buffer.concat(errChunks)'),
    '进程结束一次性 Buffer.concat 再交给 decodeBytes')
  // 截断上限语义保留（out 65536 字符 / err 8192 字符）
  assert.ok(src.includes('OUT_MAX_CHARS = 65536') && src.includes('ERR_MAX_CHARS = 8192'), '截断上限必须保留')
  assert.ok(src.includes('.slice(0, OUT_MAX_CHARS)') && src.includes('.slice(0, ERR_MAX_CHARS)'), 'decode 后按字符数截断')
  // 唯一实现仍在 bytes-decode.js
  assert.ok(!src.includes("out += d.toString('utf8')"), '旧的 UTF-8 硬解必须消失')
  assert.ok(!src.includes("err += d.toString('utf8')"), '旧的 UTF-8 硬解必须消失')
  assert.ok(!/function decodeBytes\(buf\)/.test(src), '实现只在 bytes-decode.js 一份')
  assert.ok(src.includes("import { decodeBytes } from './bytes-decode.js'"))
})

test('协议 REFUSED 后按退避重试（15 分钟内不重复 spawn）', () => {
  const now = 1_000_000_000
  assert.equal(shouldRetryProtocolInstall(0, now), true, '没有失败记录时照常尝试')
  assert.equal(shouldRetryProtocolInstall(now - 60_000, now), false, '1 分钟前失败过：不重试')
  assert.equal(shouldRetryProtocolInstall(now - PROTOCOL_REFUSED_BACKOFF_MS, now), true, '恰好到期可重试')
  assert.equal(shouldRetryProtocolInstall(now - PROTOCOL_REFUSED_BACKOFF_MS - 1, now), true)
})

// ── P1 第二批：describeSelfCheck 按 locale 取词（缺省 zh 逐字不变） ──────────
test('en 烟测：describeSelfCheck 各分支不含 CJK；错误码按 locale 显示', () => {
  const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/
  const cases = [
    [{ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledForApplication', protocolOk: true }, { done: [] }],
    [{ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledForUser', protocolOk: true }, { done: [] }],
    [{ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByGroupPolicy', protocolOk: true }, { done: [] }],
    [{ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByManifest', protocolOk: true }, { done: [] }],
    [{ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByFancyNewPolicy', protocolOk: true }, { done: [] }],
    [{ shortcut: null, setting: 'Unknown', protocolOk: false, error: 'boom' }, { done: [] }],
    [{ shortcut: null, setting: 'Unknown', protocolOk: false, error: 'probe-timeout' }, { done: [] }],
    [{ shortcut: null, setting: 'Enabled', protocolOk: false }, { done: ['aumid'] }],
    [{ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: false }, { done: ['protocol'] }],
    [{ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true, protocolTargetExists: false }, { done: [] }],
    [{ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true, protocolTargetCurrent: false }, { done: [] }],
    [{ shortcut: 'C:\\x\\DSH.lnk', setting: 'Unknown', protocolOk: true }, { done: ['aumid', 'protocol'] }],
    [{ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true }, { done: ['aumid', 'protocol'] }],
  ]
  for (const [state, repair] of cases) {
    const d = describeSelfCheck(state, repair, 'en')
    assert.ok(!CJK_RE.test(d.text + '\n' + d.hint), '英文分支不得残留 CJK：' + d.text + ' / ' + d.hint)
  }
  const zhTimeout = describeSelfCheck({ shortcut: null, setting: 'Unknown', protocolOk: false, error: 'probe-timeout' }, { done: [] })
  assert.equal(zhTimeout.text, '自检没跑通：探针超时（20s 内未跑完）', 'zh 路径错误码文案逐字不变')
  const enHealthy = describeSelfCheck({ shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true }, { done: ['aumid', 'protocol'] }, 'en')
  assert.ok(enHealthy.hint.includes('aumid, protocol'), '英文列表分隔符应为逗号：' + enHealthy.hint)
})

// ── 行为测试：ensureNotificationReady 的串行补跑（抽函数 + 注入假 runSelfCheck）────────
test('ensureNotificationReady: 修复请求排队、串行补跑、返回最后一次结果', async () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  const start = src.indexOf('async function ensureNotificationReady(')
  assert.ok(start >= 0, '找不到 ensureNotificationReady')
  const open = src.indexOf('{', start)
  let depth = 0
  let end = -1
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break } }
  }
  assert.ok(end > start, '函数体括号不配平')
  const fnSrc = src.slice(start, end + 1)
  const calls = []
  let release
  const runSelfCheck = async (trigger) => {
    calls.push(trigger)
    if (trigger === 'status') await new Promise((r) => { release = r })
    return { trigger }
  }
  const factory = new Function('runSelfCheck', `
    let selfRunning = null
    let selfQueuedRepair = false
    ${fnSrc}
    return {
      run: (t) => ensureNotificationReady(t),
      get running() { return selfRunning },
      get queued() { return selfQueuedRepair },
    }
  `)
  const h = factory(runSelfCheck)
  const p1 = h.run('status')
  await new Promise((r) => setImmediate(r)) // 让 status 跑到 await
  const p2 = h.run('repair') // 在飞期间来的修复请求：只记录，不另起一轮
  release()
  const r1 = await p1
  const r2 = await p2
  assert.deepEqual(calls, ['status', 'repair'], '修复必须在同一生命周期里补跑')
  assert.deepEqual(r1, { trigger: 'repair' }, '调用方拿到最后一次（修复后）的结果')
  assert.deepEqual(r2, { trigger: 'repair' })
  assert.equal(h.running, null, '循环彻底结束后 finally 清锁')
  assert.equal(h.queued, false)
})
