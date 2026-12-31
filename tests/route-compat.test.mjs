// origin: opencode-agent/hy4-flash-free | 2026-11-26T12:25:00+08:00 | 路由兼容性静态检查：六条新增路线之间不互相打架

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { ALLOWED_OPS as APPROVAL_OPS, FOCUS_PROTOCOL_URL } from '../approval-actions.js'
import { ALLOWED_OPS as PAUSE_OPS } from '../pause-actions.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const ROUTE_FILES = ['routes.js', 'routes/presence.js', 'routes/config.js', 'routes/health.js', 'routes/media.js', 'routes/history.js']
const src = ['index.js', ...ROUTE_FILES, 'approval-flow.js', 'delivery.js'].map((f) => readFileSync(resolve(root, f), 'utf8').replace(/\r\n/g, '\n')).join('\n')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const PUBLISH_MANIFEST = resolve(root, 'package.publish.json')
// 公开仓里没有 package.publish.json（它只存在于源码仓），缺失时跳过与之相关的断言。
const publishPkg = existsSync(PUBLISH_MANIFEST) ? JSON.parse(readFileSync(PUBLISH_MANIFEST, 'utf8')) : null

test('approval and pause op namespaces are disjoint', () => {
  for (const op of APPROVAL_OPS) assert.ok(!PAUSE_OPS.includes(op), op + ' collides')
  assert.deepEqual([...APPROVAL_OPS], ['open-approval'])
  assert.deepEqual([...PAUSE_OPS], ['snooze', 'off', 'on'])
})

test('approval uses dsh://open, pause uses dshnotify -- no shared handler', () => {
  assert.equal(FOCUS_PROTOCOL_URL, 'dsh://open')
  assert.ok(!FOCUS_PROTOCOL_URL.startsWith('dshnotify'))
  assert.ok(src.includes('dsh://open'))
  assert.ok(!src.includes("'/api/dsh-notify/approval-action'"), 'no loopback route was integrated')
})

test('all new gates default to off', () => {
  assert.ok(src.includes("isPauseButtonsEnabled(process.env)"))
  assert.ok(src.includes("process.env.DSH_NOTIFICATION_APPROVAL_BUTTONS"))
  assert.ok(!src.includes("DSH_NOTIFICATION_PAUSE_BUTTONS=1'"), 'no forced enable')
  // pause flag 的实际 env 名在 pause-actions.js 里，确认是 opt-in 判定
  const pauseSrc = readFileSync(resolve(root, 'pause-actions.js'), 'utf8')
  assert.ok(pauseSrc.includes("DSH_NOTIFICATION_PAUSE_BUTTONS === '1'"))
})

test('explicit actionsXml wins over pause actions (no >5 buttons on approval)', () => {
  assert.ok(src.includes('let resolvedActions = actionsXml || \'\''))
  assert.ok(src.includes('if (!resolvedActions && h.PAUSE_BUTTONS)'))
  const iExplicit = src.indexOf('let resolvedActions')
  const iPause = src.indexOf('if (!resolvedActions && h.PAUSE_BUTTONS)')
  assert.ok(iPause > iExplicit, 'explicit check must come first')
})

test('every locally imported module is in both package manifests', () => {
  const imports = [...src.matchAll(/from '\.\/([\w.-]+\.js)'/g)].map(m => m[1])
  for (const f of imports) {
    assert.ok(pkg.files.includes(f), 'package.json files missing ' + f)
    if (publishPkg) assert.ok(publishPkg.files.includes(f), 'package.publish.json files missing ' + f)
  }
  // 暂停协议脚本是运行时依赖（handler + 注册/卸载），发布包必须带上
  for (const f of ['notify-action-handler.ps1', 'install-notify-protocol.ps1', 'uninstall-notify-protocol.ps1', 'notify-state.ps1', 'install-aumid.ps1', 'uninstall-aumid.ps1', 'diagnose.ps1', 'resolve-identity.ps1']) {
    if (publishPkg) assert.ok(publishPkg.files.includes(f), 'publish files missing ' + f)
  }
})

test('quiet hours, approval grace and always-notify are user-configurable', () => {
  // Host 配置可读可写 + 落盘
  assert.ok(src.includes('quietStart: h.QUIET_START'))
  assert.ok(src.includes('approvalGraceMs: h.APPROVAL_GRACE_MS'))
  assert.ok(src.includes('alwaysNotify: h.ALWAYS_NOTIFY'))
  assert.ok(src.includes("body.approvalGraceMs !== undefined"))
  assert.ok(src.includes("typeof body.alwaysNotify === 'boolean'"))
  // 界面两个入口共用 SettingsView
  const client = readFileSync(resolve(root, 'client.js'), 'utf8').replace(/\r\n/g, '\n')
  for (const label of ['静音时段', '审批等待（秒）', '在场也提醒']) {
    assert.ok(client.includes(label), 'missing UI control: ' + label)
  }
  for (const key of ['quietStart', 'graceSeconds', 'alwaysNotify']) {
    assert.ok(client.includes(key), 'missing saved field: ' + key)
  }
})

test('remaining experimental buttons are configurable; pause buttons are removed per user', () => {
  for (const [key, value] of [['clickEnabled', 'CLICK_ENABLED'], ['approvalButtons', 'APPROVAL_BUTTONS']]) {
    assert.ok(src.includes(key + ': h.' + value), 'host config missing ' + key)
    assert.ok(src.includes("typeof body." + key + " === 'boolean'"), 'host POST missing ' + key)
  }
  const client = readFileSync(resolve(root, 'client.js'), 'utf8').replace(/\r\n/g, '\n')
  for (const label of ['点通知回到 DSH', '审批通知显示操作按钮']) {
    assert.ok(client.includes(label), 'missing UI control: ' + label)
  }
  // 用户明确嫌 5 个按钮丑：暂停按钮从界面撤掉，且配置/文件都不能再打开
  assert.ok(!client.includes('通知上显示暂停按钮'))
  assert.ok(!client.includes('pauseButtons: state.pauseButtons'))
  assert.ok(src.includes('PAUSE_BUTTONS = false // 用户认为 5 个按钮太丑'))
})

test('action watcher is synced when settings flags change', () => {
  assert.ok(src.includes('if (!h.PAUSE_BUTTONS && !h.APPROVAL_BUTTONS && !h.CLICK_ENABLED) return'))
  assert.ok(src.includes('syncActionWatcher() // 开关变化时立即注册/注销动作文件监听'))
  assert.ok(src.includes("process.env.DSH_NOTIFICATION_NO_TOAST !== '1'"), 'tests must not hang on watchFile')
})

test('persistence is the single source of truth for enable/snooze writes', () => {
  // F15：config 写入走带预约参数的 persistSettings({ reserved: hasSettingFields })，其余三处仍无参；
  // 统计所有 persistSettings( 调用点（函数定义形如 `persistSettings = (` 不匹配），并钉死 config 预约形状。
  assert.ok(src.includes('hasSettingFields ? await h.persistSettings({ reserved: hasSettingFields }) : true'), 'config 写入必须走预约版本号的 persistSettings 调用并 await')
  const calls = (src.match(/persistSettings\(/g) || []).length
  assert.ok(calls >= 4, 'expected config/snooze/quiet/pause-write hooks, got ' + calls)
  // F4：原来的整体早退守卫改为字段级合并门控；enable/snooze 必须仍走该门控
  assert.ok(src.includes('const mergeMode = settingsGeneration !== 0 || dirtySettingFields.size > 0'), 'F4 merge mode gate')
  assert.ok(src.includes('const useDisk = (field) => !mergeMode || !dirtySettingFields.has(field)'), 'F4 per-field gate')
  assert.ok(src.includes("if (useDisk('enabled')) enabled = s.enabled"), 'enabled goes through merge gate')
  assert.ok(src.includes("if (useDisk('snoozeUntil')) snoozeUntil = s.snoozeUntil"), 'snoozeUntil goes through merge gate')
})

// 2026-11-29：health 一直会给 'open-settings' 动作，但界面从来没渲染过它 ——
// 等于"告诉用户去解决，却不给入口"。现在补了后端路由 + 两个入口的按钮，这里守住。
test('open-settings：后端路由存在，且只打开固定系统页（不接受用户输入）', () => {
  assert.ok(src.includes("const OPEN_SETTINGS_PATH = '/api/dsh-notify/open-settings'"))
  assert.ok(src.includes("'ms-settings:notifications'"), '必须打开固定的系统通知页')
  // 目标写死：spawn 的第二个参数里不能出现变量插值
  // 可执行文件改为绝对路径常量（C1-2 F2），但参数数组仍是写死的字面量
  assert.ok(src.includes("h.spawn(h.EXPLORER_EXE, ['ms-settings:notifications']"), '参数必须写死，避免注入')
  assert.ok(src.includes("req.method !== 'POST'"), '只接受 POST')
})

test('open-settings：设置页与错误横幅都渲染了入口按钮', () => {
  const client = readFileSync(resolve(root, 'client.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(client.includes("const OPEN_SETTINGS_ROUTE = '/api/dsh-notify/open-settings'"))
  const hits = (client.match(/打开 Windows 通知设置/g) || []).length
  assert.ok(hits >= 2, '横幅与状态行都要有按钮，实际出现 ' + hits + ' 次')
  assert.ok(client.includes("actions.indexOf('open-settings') >= 0"), '必须由 health 的 actions 驱动')
})

test('宿主身份下不替用户改 DSH 自己的通知开关', () => {
  // 2026-11-30 P2-10：判断从内联条件抽到 selfcheck.shouldFallbackToOwnIdentity（可单测），
  // 守卫改为"index.js 必须调用纯函数 + 仍要降级到自有身份"，语义不变。
  assert.ok(src.includes('shouldFallbackToOwnIdentity({ identityMode: identity.mode, probe: state })'),
    '必须识别"宿主身份不可用"的场景')
  assert.ok(src.includes('-> fall back to own identity'), '必须降级到自己的身份')
  assert.ok(src.includes("if (identity.mode !== 'host')"), '自动修开关必须排除宿主身份')
  assert.ok(src.includes("health.actions = [ACTIONS.OPEN_SETTINGS]"), '宿主身份给"打开设置"而不是假修复按钮')
})
