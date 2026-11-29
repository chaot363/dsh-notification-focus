// origin: lead/deepseek-v4.1-flash | 2026-11-29T19:55:00+08:00 | 注册表修复的纯逻辑 + 路由行为（测试模式绝不真写注册表）
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { buildRegCommands, shouldAutoFix, shouldAutoFixGlobal, describeRegFix, APP_KEY } from '../regfix.js'

const here = dirname(fileURLToPath(import.meta.url))

test('app 模式只改本应用的两个值，且都是打开', () => {
  const cmds = buildRegCommands('app')
  assert.equal(cmds.length, 2)
  for (const args of cmds) {
    assert.equal(args[0], 'add')
    assert.equal(args[1], APP_KEY, '只能动我们自己的 AUMID 键')
    assert.equal(args[5], 'REG_DWORD')
    assert.equal(args[7], '1', '必须是打开，不能关')
    assert.equal(args[8], '/f')
  }
  assert.deepEqual(cmds.map((a) => a[3]), ['Enabled', 'ShowInActionCenter'])
})

test('global 模式才碰全局键，并且包含本应用', () => {
  const cmds = buildRegCommands('global')
  const names = cmds.map((a) => a[3])
  assert.ok(names.includes('ToastEnabled'), '要打开全局 ToastEnabled')
  assert.ok(names.includes('NOC_GLOBAL_SETTING_TOASTS_ENABLED'), '要关掉勿扰/静音的全局抑制')
  assert.ok(cmds.some((a) => a[1] === APP_KEY), '顺手把本应用开关也打开')
  assert.ok(cmds.every((a) => a[7] === '1'), '全部是"打开"，不能误关')
})

test('未知模式不产生任何命令（不会误改）', () => {
  assert.deepEqual(buildRegCommands(''), [])
  assert.deepEqual(buildRegCommands('nonsense'), [])
})

test('只有"本应用被关掉"才自动改；全局关闭/组策略不自动改', () => {
  assert.equal(shouldAutoFix({ setting: 'DisabledForApplication' }, { enabled: true }), true)
  assert.equal(shouldAutoFix({ setting: 'Enabled', appEnabled: 0 }, { enabled: true }), true, '注册表直接写 0 也要修')
  assert.equal(shouldAutoFix({ setting: 'DisabledForUser' }, { enabled: true }), false, '全局关闭是用户决定，不能静默改')
  assert.equal(shouldAutoFix({ setting: 'DisabledByGroupPolicy' }, { enabled: true }), false, '组策略改不动')
  assert.equal(shouldAutoFix({ setting: 'DisabledForApplication' }, { enabled: false }), false, '插件自己是关的，就别动系统')
  assert.equal(shouldAutoFix(null, { enabled: true }), false)
})

test('修复结果的人话说明覆盖成功/部分失败/空', () => {
  assert.equal(describeRegFix('app', { ok: ['a'], failed: [] }), '已打开被关掉的本应用通知开关')
  assert.equal(describeRegFix('global', { ok: ['a'], failed: [] }), '已打开系统通知总开关')
  assert.ok(describeRegFix('app', { ok: ['a'], failed: ['b'] }).includes('改不动'))
  assert.equal(describeRegFix('app', { ok: [], failed: [] }), '')
})

// ── 路由：mode=global 走修复分支，且测试模式下绝不真写注册表 ─────────────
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

function get(path) {
  const handler = routes.get(path)
  assert.ok(handler, 'route missing: ' + path)
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = 'GET'
    req.headers = {}
    let out = ''
    const res = { statusCode: 200, setHeader() { }, end(c) { if (c) out += String(c); done({ status: this.statusCode, body: out }) } }
    handler(req, res)
    req.emit('end')
  })
}

function post(path, body) {  const handler = routes.get(path)
  assert.ok(handler, 'route missing: ' + path)
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = 'POST'
    req.headers = {}
    let out = ''
    const res = {
      statusCode: 200, setHeader() { }, end(c) { if (c) out += String(c); done({ status: this.statusCode, body: out }) },
    }
    handler(req, res)
    if (body !== undefined) req.emit('data', body)
    req.emit('end')
  })
}

test('repair?mode=global 返回修复结论，且测试模式下不写注册表', async () => {
  const r = await post('/api/dsh-notify/repair', JSON.stringify({ mode: 'global' }))
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.ok(j.regFix, '要带上 regFix 结论')
  assert.equal(j.regFix.mode, 'global')
  assert.equal(j.regFix.failed, 0)
  assert.ok(j.health, '修完还要给健康状态')
})

test('repair 不带 mode 时走普通自检，不会碰全局开关', async () => {
  const r = await post('/api/dsh-notify/repair', '{}')
  const j = JSON.parse(r.body)
  assert.equal(j.regFix, undefined, '普通修复不该有 regFix 字段')
  assert.ok(j.health)
})
// ── 装的时候连全局开关一起配：边界必须窄 ────────────────────────────────
test('只在"从没成功过 + 没自动开过 + 确实关着"时才自动开全局开关', () => {
  const off = { setting: 'DisabledForUser' }
  assert.equal(shouldAutoFixGlobal(off, { enabled: true, everDelivered: false }), true, '装的时候该开，否则插件等于废的')
  assert.equal(shouldAutoFixGlobal(off, { enabled: true, everDelivered: true }), false, '成功后就不再动系统设置')
  assert.equal(shouldAutoFixGlobal(off, { enabled: true, everDelivered: false, marker: { globalFixedAt: 1 } }), false, '开过一次就不再动')
  assert.equal(shouldAutoFixGlobal(off, { enabled: false }), false, '插件自己是关的，别动系统')
  assert.equal(shouldAutoFixGlobal({ setting: 'DisabledByGroupPolicy' }, { enabled: true }), false, '组策略改不动')
  assert.equal(shouldAutoFixGlobal({ setting: 'Enabled', toastEnabled: 0 }, { enabled: true }), true, 'ToastEnabled=0 也算全局关')
  assert.equal(shouldAutoFixGlobal({ setting: 'Enabled', toastEnabled: null }, { enabled: true }), false, '正常状态不要乱开')
})

test('状态载荷里带安装报告，界面才能说"装的时候配了什么"', async () => {
  const r = await get('/api/dsh-notify/status')
  const j = JSON.parse(r.body)
  assert.ok('install' in j, '必须带 install 字段')
})
// ── 编译器环境变量污染（用户真机根因，2026-11-29）──────────────────────
// 现场：LIB/INCLUDE 指向已不存在的 E:\VC98 → Add-Type 编译 C# 失败 → 注册脚本失败
//       → 通知身份从来没注册上 → Windows 静默丢弃所有 toast。
test('子进程环境里必须摘掉外部编译器的库路径', () => {
  const saved = { LIB: process.env.LIB, INCLUDE: process.env.INCLUDE, LIBPATH: process.env.LIBPATH }
  process.env.LIB = 'E:\\VC98\\lib'
  process.env.INCLUDE = 'E:\\VC98\\include'
  process.env.LIBPATH = 'E:\\VC98\\lib'
  try {
    const env = mod.__test.psEnv({ DSH_TOAST_TITLE: 'x' })
    assert.equal(env.LIB, undefined, 'LIB 必须被摘掉')
    assert.equal(env.INCLUDE, undefined, 'INCLUDE 必须被摘掉')
    assert.equal(env.LIBPATH, undefined, 'LIBPATH 必须被摘掉')
    assert.equal(env.DSH_TOAST_TITLE, 'x', '调用方传入的变量要保留')
    assert.ok(env.PATH || env.Path || env.path, '其它环境变量不能丢')
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
})

test('脚本自身也做一次隔离（宿主的清理之外再加一层）', () => {
  const install = readFileSync(resolve(here, '..', 'install-aumid.ps1'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(install.includes("foreach ($evilEnv in 'LIB', 'INCLUDE', 'LIBPATH')"), '安装脚本要自己摘掉')
  const toast = mod.__test.TOAST_SCRIPT
  assert.ok(toast.includes("foreach ($v in 'LIB','INCLUDE','LIBPATH')"), '发通知脚本也要自己摘掉')
  // 隔离必须在 Add-Type 之前
  assert.ok(toast.indexOf("'LIB'") < toast.indexOf('Add-Type'), '顺序：先清环境再编译')
})
