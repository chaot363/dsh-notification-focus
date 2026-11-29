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
const src = readFileSync(resolve(root, 'index.js'), 'utf8').replace(/\r\n/g, '\n')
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
  assert.ok(src.includes('if (!resolvedActions && PAUSE_BUTTONS)'))
  const iExplicit = src.indexOf('let resolvedActions')
  const iPause = src.indexOf('if (!resolvedActions && PAUSE_BUTTONS)')
  assert.ok(iPause > iExplicit, 'explicit check must come first')
})

test('every locally imported module is in both package manifests', () => {
  const imports = [...src.matchAll(/from '\.\/([\w.-]+\.js)'/g)].map(m => m[1])
  for (const f of imports) {
    assert.ok(pkg.files.includes(f), 'package.json files missing ' + f)
    if (publishPkg) assert.ok(publishPkg.files.includes(f), 'package.publish.json files missing ' + f)
  }
  // 暂停协议脚本是运行时依赖（handler + 注册/卸载），发布包必须带上
  for (const f of ['notify-action-handler.ps1', 'install-notify-protocol.ps1', 'uninstall-notify-protocol.ps1', 'notify-state.ps1', 'install-aumid.ps1', 'uninstall-aumid.ps1', 'diagnose.ps1']) {
    if (publishPkg) assert.ok(publishPkg.files.includes(f), 'publish files missing ' + f)
  }
})

test('quiet hours, approval grace and always-notify are user-configurable', () => {
  // Host 配置可读可写 + 落盘
  assert.ok(src.includes('quietStart: QUIET_START'))
  assert.ok(src.includes('approvalGraceMs: APPROVAL_GRACE_MS'))
  assert.ok(src.includes('alwaysNotify: ALWAYS_NOTIFY'))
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
    assert.ok(src.includes(key + ': ' + value), 'host config missing ' + key)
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
  assert.ok(src.includes('if (!PAUSE_BUTTONS && !APPROVAL_BUTTONS && !CLICK_ENABLED) return'))
  assert.ok(src.includes('syncActionWatcher() // 开关变化时立即注册/注销动作文件监听'))
  assert.ok(src.includes("process.env.DSH_NOTIFICATION_NO_TOAST !== '1'"), 'tests must not hang on watchFile')
})

test('persistence is the single source of truth for enable/snooze writes', () => {
  const calls = (src.match(/persistSettings\(\)/g) || []).length
  assert.ok(calls >= 4, 'expected config/snooze/quiet/pause-write hooks, got ' + calls)
  assert.ok(src.includes('if (settingsGeneration !== 0) return'))
})
