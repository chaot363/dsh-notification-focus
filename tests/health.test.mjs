// origin: lead/deepseek-v4.1-flash | 2026-11-29T19:10:00+08:00 | 健康判定 + 导出诊断的回归测试
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { evaluateHealth, buildDiagnosticReport, shouldRunFirstCheck, buildIssueUrl, ACTIONS } from '../health.js'

const here = dirname(fileURLToPath(import.meta.url))
const goodProbe = {
  aumid: 'DshNotification', shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true,
  toastEnabled: null, appEnabled: null,
}

// ── 判定优先级：每条都要归到"用户能照着做"的那一档 ──────────────────────
test('关闭总开关时只说关闭，不吓人', () => {
  const h = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null, enabled: false })
  assert.equal(h.code, 'disabled')
  assert.equal(h.level, 'warn')
})

test('PowerShell 被拦优先于其它一切（否则会给出误导性的修复建议）', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, shortcut: null }, psOk: false, lastDelivery: null })
  assert.equal(h.code, 'powershell_blocked')
  assert.equal(h.level, 'error')
  assert.ok(h.actions.includes(ACTIONS.EXPORT))
})

test('系统关掉本应用通知 → 插件自己改注册表修好（用户不用去设置页）', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, setting: 'DisabledForApplication' }, psOk: true })
  assert.equal(h.code, 'os_disabled_app')
  assert.ok(h.actions.includes(ACTIONS.REPAIR), '这个开关在 HKCU 下，插件应该自己修')
  assert.ok(h.hint.includes('自动修复'))
})

test('全局总开关被关 → 给一键修复（点了才动），不静默改', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, setting: 'DisabledForUser' }, psOk: true })
  assert.equal(h.code, 'os_disabled_user')
  assert.ok(h.actions.includes(ACTIONS.FIX_OS))
  assert.ok(h.actions.includes(ACTIONS.OPEN_SETTINGS))
})

test('组策略禁用 → 只说明，不给假希望', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, setting: 'DisabledByGroupPolicy' }, psOk: true })
  assert.equal(h.code, 'os_disabled_policy')
  assert.ok(!h.actions.includes(ACTIONS.FIX_OS), '组策略需要管理员，按钮会骗人')
  assert.ok(h.actions.includes(ACTIONS.EXPORT))
})

test('缺身份 → 给「自动修复」动作', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, shortcut: null }, psOk: true, lastDelivery: null })
  assert.equal(h.code, 'no_identity')
  assert.ok(h.actions.includes(ACTIONS.REPAIR))
})

test('配置全对但从没真发过 → 不算 ok，要提示去验证', () => {
  const h = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null })
  assert.equal(h.code, 'never_verified')
  assert.equal(h.level, 'warn')
  assert.ok(h.actions.includes(ACTIONS.TEST))
})

test('真发失败 → 报错并带上底层原因（这是 0.4.0 完全看不见的那类）', () => {
  const h = evaluateHealth({
    probe: goodProbe, psOk: true, failStreak: 3,
    lastDelivery: { ok: false, code: 1, stderr: 'Add-Type : (0) : 编译失败' },
  })
  assert.equal(h.code, 'delivery_failed')
  assert.equal(h.level, 'error')
  assert.ok(h.title.includes('连续 3 次'), '连续失败要写进标题')
  assert.ok(h.hint.includes('编译失败'), '底层报错要透出给用户/作者')
  assert.ok(h.actions.includes(ACTIONS.EXPORT))
})

test('配置对、真发成功 → ok；用兜底脚本时要说明图标可能不对', () => {
  const plain = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(plain.code, 'ok')
  const fallback = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0, fallback: true } })
  assert.equal(fallback.code, 'ok')
  assert.ok(fallback.title.includes('兜底'))
})

test('失败过又恢复了 → warn，并提示导出报告', () => {
  const h = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 }, failStreak: 2 })
  assert.equal(h.code, 'recovered')
  assert.equal(h.level, 'warn')
})

test('协议没注册 → warn + 自动修复', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, protocolOk: false }, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(h.code, 'no_protocol')
  assert.ok(h.actions.includes(ACTIONS.REPAIR))
})

// ── 诊断报告：能贴出去，但不能泄露内容 ──────────────────────────────────
test('诊断报告包含关键事实，且不包含通知正文/会话 id', () => {
  const text = buildDiagnosticReport({
    health: { code: 'delivery_failed', level: 'error', title: '发送失败' },
    probe: goodProbe,
    psOk: true,
    lastDelivery: { ok: false, code: 1, at: 1700000000000, stderr: 'boom', fallback: false },
    pluginVersion: '0.4.2',
    failStreak: 2,
    platform: 'win32',
    nodeVersion: 'v24.0.0',
  })
  assert.ok(text.includes('0.4.2'), '要写版本号')
  assert.ok(text.includes('delivery_failed'), '要写状态码')
  assert.ok(text.includes('boom'), '要带底层报错尾巴')
  assert.ok(text.includes('AUMID'), '要有探针信息')
  assert.ok(!/session-|对话|通知正文/.test(text.replace(/\n/g, ' ')) || text.includes('不含通知正文'), '要么不含内容，要么写明不含')
})

// ── 路由 ────────────────────────────────────────────────────────────────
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

function call(path, method) {
  const handler = routes.get(path)
  assert.ok(handler, 'route missing: ' + path)
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    let body = ''
    const res = {
      statusCode: 200, setHeader() { }, writeHead(c) { this.statusCode = c },
      end(chunk) { if (chunk) body += String(chunk); done({ status: this.statusCode, body }) },
    }
    handler(req, res)
    req.emit('end')
  })
}

test('status 载荷带上 health 与证据面', async () => {
  const r = await call('/api/dsh-notify/status', 'GET')
  const j = JSON.parse(r.body)
  assert.ok(j.health && typeof j.health.code === 'string', '必须给出可执行的状态码')
  assert.equal(typeof j.health.level, 'string')
  assert.ok(Array.isArray(j.health.actions), '要给动作列表')
  assert.ok(j.evidence && typeof j.evidence.failStreak === 'number', '要带失败计数')
})

test('export 路由：POST 返回可粘贴的文本，GET 拒绝', async () => {
  const bad = await call('/api/dsh-notify/export', 'GET')
  assert.equal(bad.status, 405)
  const ok = await call('/api/dsh-notify/export', 'POST')
  assert.equal(ok.status, 200)
  const j = JSON.parse(ok.body)
  assert.equal(j.ok, true)
  assert.ok(j.text.includes('DSH Notification 诊断报告'))
})

test('export 路由也在鉴权围栏后面', async () => {
  const saved = ctx.connection.requestRejection
  ctx.connection.requestRejection = () => 403
  const r = await call('/api/dsh-notify/export', 'POST')
  ctx.connection.requestRejection = saved
  assert.equal(r.status, 403)
})
// ── 首次安装的主动验证 ──────────────────────────────────────────────────
test('首次验证只做一次；失败也不反复打扰', () => {
  assert.equal(shouldRunFirstCheck(null, { enabled: true }), true, '没验过就要验')
  assert.equal(shouldRunFirstCheck({ testedAt: 1, ok: true }, { enabled: true }), false, '验过就不再弹')
  assert.equal(shouldRunFirstCheck({ testedAt: 1, ok: false }, { enabled: true }), false, '失败也不反复弹，否则变骚扰')
  assert.equal(shouldRunFirstCheck(null, { enabled: false }), false, '总开关关着就别发')
  assert.equal(shouldRunFirstCheck(null, { enabled: true, noToast: true }), false, '测试模式不发')
})
test('注册表 Enabled=0 但系统仍报 Enabled 时，也必须认定"本应用被关掉"', () => {
  // 2026-11-29 真机实测：ToastNotifier.Setting 会缓存，用户把开关关掉它仍返回 Enabled
  const h = evaluateHealth({ probe: { ...goodProbe, setting: 'Enabled', appEnabled: 0 }, psOk: true })
  assert.equal(h.code, 'os_disabled_app')
  assert.ok(h.actions.includes(ACTIONS.REPAIR))
})
// ── 设备/会话环境：这一类"不能用"根本不是插件的问题 ────────────────────
test('没有桌面 shell 的会话 → 直接说明"无处显示"，别再让用户查插件', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, explorerInSession: false }, psOk: true, lastDelivery: { ok: false } })
  assert.equal(h.code, 'no_desktop_session')
  assert.ok(h.hint.includes('桌面'))
})

test('PowerShell 受限语言模式 → 警告并说明会绕开一部分', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, languageMode: 'ConstrainedLanguage' }, psOk: true, lastDelivery: { ok: true } })
  assert.equal(h.code, 'ps_constrained')
  assert.equal(h.level, 'warn')
})

test('正常的会话不会被误判成"没有桌面"', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, explorerInSession: true, languageMode: 'FullLanguage' }, psOk: true, lastDelivery: { ok: true } })
  assert.equal(h.code, 'ok')
})

// ── 一键报错：只生成链接，不上传 ────────────────────────────────────────
test('一键报错生成预填好的 issue 链接，且把内容编码进去', () => {
  const url = buildIssueUrl('DSH Notification 诊断报告\n状态: delivery_failed')
  assert.ok(url.startsWith('https://github.com/chaot363/dsh-notification-focus/issues/new?'), '指向作者仓库的 issues')
  assert.ok(url.includes('title=') && url.includes('body='))
  const body = decodeURIComponent(url.split('&body=')[1])
  assert.ok(body.includes('delivery_failed'), '诊断内容要带上')
  assert.ok(!url.includes('\n'), 'URL 里不能有裸换行')
})

test('超长诊断会被截断，避免 URL 过长导致 GitHub 拒绝', () => {
  const url = buildIssueUrl('x'.repeat(20000))
  assert.ok(url.length < 12000, 'URL 不能无限长')
})

test('report 路由返回 issue 链接', async () => {
  const r = await call('/api/dsh-notify/report', 'POST')
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.equal(j.ok, true)
  assert.ok(j.url.includes('/issues/new?'), '要给出可点的链接')
})
