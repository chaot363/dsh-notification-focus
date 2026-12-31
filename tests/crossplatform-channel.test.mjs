// origin: lead/deepseek-v4.1-flash | 2026-12-24T00:00:00+08:00 | WS-2 跨平台通道解耦、Web 通知回退与六语 i18n 回归测试
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { homedir } from 'node:os'
import { EventEmitter } from 'node:events'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { VALID_CHANNELS, resolveStateDir, resolveChannel, createWebEventQueue } from '../channel.js'
import { resolveDefaultPath, validAudioPath, validateState } from '../state-store.js'
import { evaluateHealth, ACTIONS } from '../health.js'
import { STRINGS as HOST_STRINGS, LOCALES } from '../i18n.js'
import { registerRoutes } from '../routes.js'

const here = dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = path.resolve(here, '..')
const POSIX = path.posix
const WIN = path.win32

// ── 1. channel.js ────────────────────────────────────────────────────────────
test('channel: VALID_CHANNELS 冻结且含五个合法值', () => {
  assert.ok(Object.isFrozen(VALID_CHANNELS))
  assert.deepEqual([...VALID_CHANNELS], ['auto', 'winrt', 'linux-freedesktop', 'macos-native', 'web'])
})

test('channel: resolveStateDir 覆盖 win32/darwin/linux/XDG/显式覆盖', () => {
  assert.equal(resolveStateDir({ DSH_NOTIFICATION_STATE_DIR: '/custom/state' }, 'linux', POSIX, () => '/home/u'), '/custom/state')
  assert.equal(resolveStateDir({ DSH_NOTIFICATION_STATE_DIR: 'C:\\custom' }, 'win32', WIN, () => 'C:\\Users\\U'), 'C:\\custom')
  assert.equal(resolveStateDir({ LOCALAPPDATA: 'C:\\Local' }, 'win32', WIN, () => 'C:\\Users\\U'), WIN.join('C:\\Local', 'dsh-notification'))
  assert.equal(resolveStateDir({ USERPROFILE: 'C:\\Users\\U' }, 'win32', WIN, () => 'C:\\fallback'), WIN.join('C:\\Users\\U', 'AppData', 'Local', 'dsh-notification'))
  assert.equal(resolveStateDir({}, 'win32', WIN, () => 'C:\\Users\\U'), WIN.join('C:\\Users\\U', 'AppData', 'Local', 'dsh-notification'))
  assert.equal(resolveStateDir({ HOME: '/Users/u' }, 'darwin', POSIX, () => '/fallback'), POSIX.join('/Users/u', 'Library', 'Application Support', 'dsh-notification'))
  assert.equal(resolveStateDir({}, 'darwin', POSIX, () => '/Users/fb'), POSIX.join('/Users/fb', 'Library', 'Application Support', 'dsh-notification'))
  assert.equal(resolveStateDir({ HOME: '/home/u' }, 'linux', POSIX, () => '/fallback'), POSIX.join('/home/u', '.config', 'dsh-notification'))
  assert.equal(resolveStateDir({ HOME: '/home/u', XDG_CONFIG_HOME: '/xdg' }, 'linux', POSIX, () => '/fallback'), POSIX.join('/xdg', 'dsh-notification'))
  assert.equal(resolveStateDir({}, 'freebsd', POSIX, () => '/home/fb'), POSIX.join('/home/fb', '.config', 'dsh-notification'))
})

test('channel: resolveChannel auto/winrt/linux-freedesktop/macos-native/web 全矩阵', () => {
  const r = (platform, env, linuxAvailable = false, macosAvailable = false) => resolveChannel({ platform, env, linuxAvailable, macosAvailable })
  // auto
  assert.deepEqual(r('win32', {}), { channel: 'winrt', requested: 'auto', fallbackReason: null })
  assert.deepEqual(r('darwin', {}), { channel: 'web', requested: 'auto', fallbackReason: 'macos-backend-unavailable' })
  assert.deepEqual(r('darwin', {}, false, true), { channel: 'macos-native', requested: 'auto', fallbackReason: null })
  assert.deepEqual(r('linux', {}, false), { channel: 'web', requested: 'auto', fallbackReason: 'linux-backend-unavailable' })
  assert.deepEqual(r('linux', {}, true), { channel: 'linux-freedesktop', requested: 'auto', fallbackReason: null })
  assert.deepEqual(r('freebsd', {}), { channel: 'web', requested: 'auto', fallbackReason: 'unsupported-native-os' })
  // web
  for (const p of ['win32', 'darwin', 'linux']) {
    assert.deepEqual(r(p, { DSH_NOTIFICATION_CHANNEL: 'web' }), { channel: 'web', requested: 'web', fallbackReason: null })
  }
  // winrt
  assert.deepEqual(r('win32', { DSH_NOTIFICATION_CHANNEL: 'winrt' }), { channel: 'winrt', requested: 'winrt', fallbackReason: null })
  for (const p of ['darwin', 'linux']) {
    assert.deepEqual(r(p, { DSH_NOTIFICATION_CHANNEL: 'winrt' }), { channel: 'web', requested: 'winrt', fallbackReason: 'non-win32' })
  }
  // linux-freedesktop
  assert.deepEqual(r('linux', { DSH_NOTIFICATION_CHANNEL: 'linux-freedesktop' }, true), { channel: 'linux-freedesktop', requested: 'linux-freedesktop', fallbackReason: null })
  assert.deepEqual(r('linux', { DSH_NOTIFICATION_CHANNEL: 'linux-freedesktop' }, false), { channel: 'web', requested: 'linux-freedesktop', fallbackReason: 'linux-backend-unavailable' })
  assert.deepEqual(r('win32', { DSH_NOTIFICATION_CHANNEL: 'linux-freedesktop' }, true), { channel: 'web', requested: 'linux-freedesktop', fallbackReason: 'non-linux' })
  assert.deepEqual(r('darwin', { DSH_NOTIFICATION_CHANNEL: 'linux-freedesktop' }, true), { channel: 'web', requested: 'linux-freedesktop', fallbackReason: 'non-linux' })
  // macos-native
  assert.deepEqual(r('darwin', { DSH_NOTIFICATION_CHANNEL: 'macos-native' }, false, true), { channel: 'macos-native', requested: 'macos-native', fallbackReason: null })
  assert.deepEqual(r('darwin', { DSH_NOTIFICATION_CHANNEL: 'macos-native' }, false, false), { channel: 'web', requested: 'macos-native', fallbackReason: 'macos-backend-unavailable' })
  assert.deepEqual(r('win32', { DSH_NOTIFICATION_CHANNEL: 'macos-native' }, false, true), { channel: 'web', requested: 'macos-native', fallbackReason: 'non-darwin' })
  assert.deepEqual(r('linux', { DSH_NOTIFICATION_CHANNEL: 'macos-native' }, true, true), { channel: 'web', requested: 'macos-native', fallbackReason: 'non-darwin' })
  // trim / case-insensitive / unknown 回退 auto
  assert.equal(r('win32', { DSH_NOTIFICATION_CHANNEL: '  WEB  ' }).channel, 'web')
  assert.equal(r('win32', { DSH_NOTIFICATION_CHANNEL: 'bogus' }).channel, 'winrt')
  assert.equal(r('darwin', { DSH_NOTIFICATION_CHANNEL: ' bogus ' }, false, true).channel, 'macos-native')
})

test('channel: createWebEventQueue 单调 seq / since 过滤 / cap 50 / TTL 剪枝 / clear 保持单调', () => {
  let now = 1000
  const q = createWebEventQueue({ cap: 50, ttlMs: 60000, now: () => now })
  const a = q.push({ kind: 'success', title: 'a' })
  const b = q.push({ kind: 'error', title: 'b' })
  assert.equal(a.seq, 1)
  assert.equal(b.seq, 2)
  assert.equal(a.at, 1000)
  assert.deepEqual(q.since(0), { latestSeq: 2, events: [a, b] })
  assert.deepEqual(q.since(1).events, [b])
  assert.equal(q.since(2).events.length, 0)
  assert.equal(q.since(5).latestSeq, 2)
  // cap 50：第 51 条挤掉最旧
  for (let i = 0; i < 49; i++) q.push({ title: 'x' + i })
  assert.equal(q.since(0).events.length, 50)
  const latest = q.push({ title: 'newest' })
  assert.equal(latest.seq, 52)
  const capped = q.since(0)
  assert.equal(capped.events.length, 50)
  assert.equal(capped.events[0].seq, 3)
  assert.equal(capped.events[capped.events.length - 1].seq, 52)
  // TTL：推进 60s 以上，旧条目在 since 时被剪掉
  now += 60001
  const afterTtl = q.since(0)
  assert.equal(afterTtl.events.length, 0)
  assert.equal(afterTtl.latestSeq, 52)
  // clear 不重置 nextSeq
  const q2 = createWebEventQueue({ cap: 5, ttlMs: 1000, now: () => now })
  assert.equal(q2.push({ title: 'one' }).seq, 1)
  q2.clear()
  assert.equal(q2.since(0).events.length, 0)
  assert.equal(q2.push({ title: 'two' }).seq, 2)
  assert.equal(q2.since(0).latestSeq, 2)
  assert.equal(q2.since(0).events[0].seq, 2)
})

// ── 2. state-store.js ───────────────────────────────────────────────────────
test('state-store: resolveDefaultPath 跨平台（win32/darwin/linux/显式覆盖）', () => {
  assert.equal(
    resolveDefaultPath(WIN, { LOCALAPPDATA: 'C:\\Users\\T\\AppData\\Local' }, 'win32'),
    WIN.join('C:\\Users\\T\\AppData\\Local', 'dsh-notification', 'settings.json'),
  )
  assert.equal(
    resolveDefaultPath(POSIX, { HOME: '/Users/t' }, 'darwin'),
    POSIX.join('/Users/t', 'Library', 'Application Support', 'dsh-notification', 'settings.json'),
  )
  assert.equal(
    resolveDefaultPath(POSIX, { HOME: '/home/t' }, 'linux'),
    POSIX.join('/home/t', '.config', 'dsh-notification', 'settings.json'),
  )
  assert.equal(
    resolveDefaultPath(POSIX, { HOME: '/home/t', XDG_CONFIG_HOME: '/xdg' }, 'linux'),
    POSIX.join('/xdg', 'dsh-notification', 'settings.json'),
  )
  assert.equal(
    resolveDefaultPath(POSIX, { DSH_NOTIFICATION_STATE_DIR: '/custom/dir' }, 'linux'),
    POSIX.join('/custom/dir', 'settings.json'),
  )
  assert.equal(
    resolveDefaultPath(WIN, { DSH_NOTIFICATION_STATE_DIR: 'C:\\state' }, 'win32'),
    WIN.join('C:\\state', 'settings.json'),
  )
})

test('state-store: validAudioPath win32 严格 / linux 安全 POSIX', () => {
  // win32 保持原规则
  assert.equal(validAudioPath('C:\\Users\\T\\Music\\x.wav', 'win32'), true)
  assert.equal(validAudioPath('/etc/passwd', 'win32'), false)
  assert.equal(validAudioPath('\\\\server\\share\\x.wav', 'win32'), false)
  assert.equal(validAudioPath('C:\\a\\..\\b.wav', 'win32'), true)
  // non-win32：安全 POSIX 绝对路径，无 .. 段、无 URL/控制字符
  assert.equal(validAudioPath('/home/t/Music/x.wav', 'linux'), true)
  assert.equal(validAudioPath('/home/t/Music/x.wav', 'darwin'), true)
  assert.equal(validAudioPath('/home/t/../etc/passwd', 'linux'), false)
  assert.equal(validAudioPath('/home/t/x.wav?evil', 'linux'), false)
  assert.equal(validAudioPath('relative/x.wav', 'linux'), false)
  assert.equal(validAudioPath('file:///home/t/x.wav', 'linux'), false)
  assert.equal(validAudioPath('C:\\Music\\x.wav', 'linux'), false)
  assert.equal(validAudioPath('/home/t/' + 'a'.repeat(5000) + '.wav', 'linux'), false)
  // validateState 平台参数：Windows 下 POSIX 路径被拒，Linux 下接受
  assert.equal(validateState({ customSounds: { success: '/home/t/x.wav' } }, Date.now(), 'win32').customSounds.success, undefined)
  assert.equal(validateState({ customSounds: { success: '/home/t/x.wav' } }, Date.now(), 'linux').customSounds.success, '/home/t/x.wav')
  assert.equal(validateState({ customSounds: { success: 'C:\\a\\x.wav' } }, Date.now(), 'win32').customSounds.success, 'C:\\a\\x.wav')
  // 默认平台（本机 win32）保持旧严格行为
  if (process.platform === 'win32') {
    assert.equal(validateState({ customSounds: { success: '/etc/passwd' } }).customSounds.success, undefined)
  }
})

// ── 3. health.js ────────────────────────────────────────────────────────────
test('health: web_fallback / linux_ready / macos_ready 六语载荷，绝不报 powershell_blocked / no_identity', () => {
  for (const loc of LOCALES) {
    const web = evaluateHealth({ probe: { shortcut: null, setting: 'Unknown' }, psOk: false, lastDelivery: { ok: false, code: null }, failStreak: 9, enabled: true, channel: 'web', platform: 'darwin' }, loc)
    assert.equal(web.level, 'ok', loc)
    assert.equal(web.code, 'web_fallback', loc)
    assert.ok(web.title && web.title !== 'host.health.webFallback.title', loc + ' webFallback title missing')
    assert.ok(web.hint && web.hint !== 'host.health.webFallback.hint', loc + ' webFallback hint missing')
    assert.deepEqual(web.actions, [ACTIONS.TEST, ACTIONS.EXPORT])
    assert.notEqual(web.code, 'powershell_blocked')
    assert.notEqual(web.code, 'no_identity')

    const linux = evaluateHealth({ probe: { shortcut: null, setting: 'Unknown' }, psOk: false, lastDelivery: null, enabled: true, channel: 'linux-freedesktop', platform: 'linux', linuxEnv: { backend: 'notify-send' } }, loc)
    assert.equal(linux.level, 'ok', loc)
    assert.equal(linux.code, 'linux_ready', loc)
    assert.ok(linux.title && linux.title !== 'host.health.linuxReady.title', loc)
    assert.ok(linux.hint.includes('notify-send'), loc + ' hint 应包含 backend 占位替换: ' + linux.hint)
    assert.deepEqual(linux.actions, [ACTIONS.TEST, ACTIONS.EXPORT])

    // linux 无 backend 信息时回退 freedesktop
    const linuxDefault = evaluateHealth({ enabled: true, channel: 'linux-freedesktop', platform: 'linux', linuxEnv: null }, loc)
    assert.ok(linuxDefault.hint.includes('freedesktop'), loc)

    const macos = evaluateHealth({ probe: { shortcut: null, setting: 'Unknown' }, psOk: false, lastDelivery: { ok: false, code: null }, failStreak: 9, enabled: true, channel: 'macos-native', platform: 'darwin', macosEnv: { backend: 'terminal-notifier' } }, loc)
    assert.equal(macos.level, 'ok', loc)
    assert.equal(macos.code, 'macos_ready', loc)
    assert.ok(macos.title && macos.title !== 'host.health.macosReady.title', loc + ' macosReady title missing')
    assert.ok(macos.hint && macos.hint !== 'host.health.macosReady.hint', loc + ' macosReady hint missing')
    assert.ok(macos.hint.includes('terminal-notifier'), loc + ' hint 应包含 backend 占位替换: ' + macos.hint)
    assert.deepEqual(macos.actions, [ACTIONS.TEST, ACTIONS.EXPORT])
    assert.notEqual(macos.code, 'powershell_blocked')
    assert.notEqual(macos.code, 'no_identity')
    const macosDefault = evaluateHealth({ enabled: true, channel: 'macos-native', platform: 'darwin', macosEnv: null }, loc)
    assert.ok(macosDefault.hint.includes('osascript'), loc)

    // disabled 优先于通道分支
    const disabledWeb = evaluateHealth({ enabled: false, channel: 'web', platform: 'darwin' }, loc)
    assert.equal(disabledWeb.code, 'disabled', loc)
    const disabledLinux = evaluateHealth({ enabled: false, channel: 'linux-freedesktop', platform: 'linux' }, loc)
    assert.equal(disabledLinux.code, 'disabled', loc)
    const disabledMacos = evaluateHealth({ enabled: false, channel: 'macos-native', platform: 'darwin' }, loc)
    assert.equal(disabledMacos.code, 'disabled', loc)
  }
  // 缺省 channel=winrt：保持原 Windows 行为
  const winBlocked = evaluateHealth({ probe: null, psOk: false, enabled: true })
  assert.equal(winBlocked.code, 'powershell_blocked')
})

// ── 4. index.js 跨平台路由/投递/去重 ────────────────────────────────────────
function makeCtx() {
  const routes = new Map()
  const routeSpecs = new Map()
  const disposers = []
  const listeners = new Map()
  const connection = { requestRejection: () => undefined }
  const ctx = {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
    effect(fn) {
      const d = fn()
      if (typeof d === 'function') disposers.push(d)
      return d || (() => {})
    },
    logger: { warn() {}, error() {}, info() {}, debug() {} },
    webServer: {
      register(spec) {
        routes.set(spec.path, spec.handler)
        routeSpecs.set(spec.path, spec)
        return () => {}
      },
    },
    connection,
    waterfall: async (n, p, next) => (next ? next() : []),
    sessions: { list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} } },
    slots: null,
    inject() {},
  }
  const dispose = () => {
    for (const d of disposers.splice(0)) { try { d() } catch { /* ignore */ } }
  }
  return { ctx, routes, routeSpecs, listeners, connection, dispose }
}

function callRoute(routes, pathName, method = 'GET', body, url = null) {
  const handler = routes.get(pathName)
  assert.ok(handler, 'route missing: ' + pathName)
  return new Promise((resolve, reject) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    if (url) req.url = url
    let out = ''
    const res = {
      statusCode: 200,
      setHeader() {},
      writeHead(code) { this.statusCode = code },
      end(chunk) {
        if (chunk !== undefined && chunk !== null) out += String(chunk)
        resolve({ status: this.statusCode, body: out })
      },
    }
    Promise.resolve(handler(req, res)).catch(reject)
    if (body !== undefined) req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
    req.emit('end')
  })
}

function makeSpawnTracker() {
  const calls = []
  const spawnFn = (exe, args = [], opts) => {
    calls.push({ exe: String(exe), args: Array.isArray(args) ? args.map(String) : [], opts })
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {}
    child.unref = () => {}
    setImmediate(() => {
      child.emit('exit', 0, null)
      child.emit('close', 0, null)
    })
    return child
  }
  return { calls, spawnFn }
}

// 直接装配 routes.js（不经过 index.js 的真实平台探测），用于覆盖无 hook 的原生选择器路由。
const DIRECT_PATHS = {
  FOCUS_PATH: '/api/dsh-notify/focus',
  STATE_PATH: '/api/dsh-notify/state',
  SNOOZE_PATH: '/api/dsh-notify/snooze',
  IDLE_PATH: '/api/dsh-notify/idle',
  CONFIG_PATH: '/api/dsh-notify/config',
  CONFIG_EXPORT_PATH: '/api/dsh-notify/config/export',
  CONFIG_IMPORT_PATH: '/api/dsh-notify/config/import',
  WEBHOOK_TEST_PATH: '/api/dsh-notify/webhook-test',
  TEST_PATH: '/api/dsh-notify/test',
  STATUS_PATH: '/api/dsh-notify/status',
  REPAIR_PATH: '/api/dsh-notify/repair',
  OPEN_SETTINGS_PATH: '/api/dsh-notify/open-settings',
  REPORT_PATH: '/api/dsh-notify/report',
  EXPORT_PATH: '/api/dsh-notify/export',
  PREVIEW_PATH: '/api/dsh-notify/preview',
  PICK_AUDIO_PATH: '/api/dsh-notify/pick-audio',
  WEB_EVENTS_PATH: '/api/dsh-notify/web-events',
  HISTORY_PATH: '/api/dsh-notify/history',
  HISTORY_DELETE_PATH: '/api/dsh-notify/history/delete',
  HISTORY_EXPORT_PATH: '/api/dsh-notify/history/export',
  NAVIGATE_PATH: '/api/dsh-notify/navigate',
  VOICES_PATH: '/api/dsh-notify/voices',
  RENDER_ERROR_PATH: '/api/dsh-notify/render-error',
  DIAG_PATH: '/api/dsh-notify/diag',
}

function registerDirectRoutes(overrides = {}) {
  const routes = new Map()
  const host = {
    ...DIRECT_PATHS,
    DIAGNOSTICS: false,
    runtimePlatform: 'darwin',
    activeChannel: 'macos-native',
    macosNotifyHook: null,
    macosEnv: {
      available: true, backend: 'terminal-notifier', hasTerminalNotifier: true, hasOsascript: true,
      hasAfplay: true, hasSay: true, audioBackend: 'afplay', ttsBackend: 'say',
      pickerBackend: 'osascript', dndSource: 'focus-db', headless: false,
    },
    linuxNotifyHook: null,
    linuxEnv: null,
    pickAudioInflight: null,
    PICK_AUDIO_SCRIPT: '',
    POWERSHELL_EXE: 'powershell.exe',
    PLUGIN_DIR,
    psEnv: () => ({}),
    spawn: () => { throw new Error('no-hook picker test must not spawn via host') },
    ...overrides,
  }
  registerRoutes({
    host,
    ctx: { effect(fn) { fn(); return () => {} } },
    routeRegister: (spec) => {
      routes.set(spec.path, spec.handler)
      return () => {}
    },
    gateRequest: () => undefined,
    configPost: (fn) => Promise.resolve().then(fn),
    hasLiveBackground: async () => false,
    syncActionWatcher: () => {},
  })
  return { host, routes }
}

const mod = await import('../index.js')

test('routes: 无 hook 的 macOS/Linux /pick-audio 路由不 500（F-01 回归，不弹窗）', async () => {
  const routesSrc = readFileSync(join(PLUGIN_DIR, 'routes.js'), 'utf8')
  assert.match(routesSrc, /import \* as defaultLinuxNotify from '\.\/linux-notify\.js'/, 'routes.js 必须导入 defaultLinuxNotify')
  assert.match(routesSrc, /import \* as defaultMacosNotify from '\.\/macos-notify\.js'/, 'routes.js 必须导入 defaultMacosNotify')

  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  process.env.DSH_NOTIFICATION_NO_TOAST = '1'
  try {
    // Linux 分支在进入 NO_TOAST 守卫前会直接读取 defaultLinuxNotify.pickLinuxAudioFile，
    // 旧代码缺导入会在这里抛 ReferenceError → 500。
    const linux = registerDirectRoutes({
      runtimePlatform: 'linux',
      activeChannel: 'linux-freedesktop',
      macosEnv: null,
      linuxEnv: { pickerBackend: 'zenity', hasDisplay: true },
    })
    const linuxRes = await callRoute(linux.routes, DIRECT_PATHS.PICK_AUDIO_PATH, 'POST', {})
    assert.equal(linuxRes.status, 200, 'Linux 无 hook /pick-audio 不得 500: ' + linuxRes.body)
    assert.deepEqual(JSON.parse(linuxRes.body), { ok: true, cancelled: true })

    // macOS 无 hook（NO_TOAST=1 守卫保证不弹系统选择器）
    const mac = registerDirectRoutes()
    const macRes = await callRoute(mac.routes, DIRECT_PATHS.PICK_AUDIO_PATH, 'POST', {})
    assert.equal(macRes.status, 200, 'macOS 无 hook /pick-audio 不得 500: ' + macRes.body)
    assert.deepEqual(JSON.parse(macRes.body), { ok: true, cancelled: true })
  } finally {
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
  }

  // macOS 生产路径（关闭 NO_TOAST）会真正进入 defaultMacosNotify.pickMacosAudioFile。
  // 在非 darwin 主机上 osascript 必然不存在，函数立即返回 unsupported（不 spawn、不弹窗），
  // 足以验证闭包里引用的 defaultMacosNotify 已导入（旧代码 ReferenceError → 500）。
  if (process.platform !== 'darwin') {
    const prev = process.env.DSH_NOTIFICATION_NO_TOAST
    delete process.env.DSH_NOTIFICATION_NO_TOAST
    try {
      const mac = registerDirectRoutes()
      const res = await callRoute(mac.routes, DIRECT_PATHS.PICK_AUDIO_PATH, 'POST', {})
      assert.notEqual(res.status, 500, 'macOS 无 hook 生产路径不得 500: ' + res.body)
      assert.equal(res.status, 200)
    } finally {
      if (prev === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
      else process.env.DSH_NOTIFICATION_NO_TOAST = prev
    }
  }
})

test('index: web/darwin 通道零 PowerShell spawn；/web-events 鉴权 + /test 入队 + 游标增量', async () => {
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  delete process.env.DSH_NOTIFICATION_NO_TOAST
  const fx = makeCtx()
  const tracker = makeSpawnTracker()
  try {
    mod.apply(fx.ctx, { channel: 'web', platform: 'darwin', spawn: tracker.spawnFn })
    await mod.__test.waitForStartupForTest()
    assert.equal(tracker.calls.length, 0, 'web 通道启动不得 spawn 任何子进程: ' + JSON.stringify(tracker.calls.map((c) => c.exe)))

    // /status
    const st = await callRoute(fx.routes, '/api/dsh-notify/status', 'GET')
    assert.equal(st.status, 200)
    const status = JSON.parse(st.body)
    assert.equal(status.platform, 'darwin')
    assert.equal(status.channel, 'web')
    assert.equal(status.channelFallbackReason, null)
    assert.equal(status.health.code, 'web_fallback')
    assert.equal(status.health.level, 'ok')
    assert.equal(status.level, 'ok')
    assert.equal('linuxEnv' in status, false, '非 Linux 不输出 linuxEnv')

    // gateRequest 鉴权：旧内核拒绝码直接返回
    fx.connection.requestRejection = () => 401
    const denied = await callRoute(fx.routes, '/api/dsh-notify/web-events', 'GET', undefined, '/api/dsh-notify/web-events?since=0')
    assert.equal(denied.status, 401)
    assert.equal(denied.body, '')
    fx.connection.requestRejection = () => undefined

    // POST /test 入队（web 分支先于 NO_TOAST / PowerShell 检查）
    const t1 = await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    assert.equal(t1.status, 200)
    const t1j = JSON.parse(t1.body)
    assert.equal(t1j.ok, true)
    assert.equal(t1j.channel, 'web')
    assert.ok(typeof t1j.note === 'string' && t1j.note.length > 0)

    const ev1 = await callRoute(fx.routes, '/api/dsh-notify/web-events', 'GET', undefined, '/api/dsh-notify/web-events?since=0')
    assert.equal(ev1.status, 200)
    const ev1j = JSON.parse(ev1.body)
    assert.equal(ev1j.ok, true)
    assert.equal(ev1j.channel, 'web')
    assert.equal(ev1j.platform, 'darwin')
    assert.equal(ev1j.latestSeq, 1)
    assert.equal(ev1j.events.length, 1)
    const ev = ev1j.events[0]
    assert.equal(ev.seq, 1)
    assert.equal(ev.kind, 'success')
    assert.ok(typeof ev.title === 'string' && ev.title.length > 0)
    assert.ok('subtitle' in ev && 'body' in ev && 'sessionId' in ev && 'tag' in ev && 'group' in ev && 'sticky' in ev)
    assert.equal(typeof ev.sound, 'string')
    assert.equal(typeof ev.soundVolume, 'number')

    // 第二条 + since 游标只回增量
    await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    const ev2 = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/web-events', 'GET', undefined, '/api/dsh-notify/web-events?since=1')).body)
    assert.equal(ev2.latestSeq, 2)
    assert.equal(ev2.events.length, 1)
    assert.equal(ev2.events[0].seq, 2)

    // 非 GET → 405
    const badMethod = await callRoute(fx.routes, '/api/dsh-notify/web-events', 'POST')
    assert.equal(badMethod.status, 405)

    // 非 win32：repair / open-settings 干净 no-op（无 PS、无注册表）；pick-audio 400
    const rep = await callRoute(fx.routes, '/api/dsh-notify/repair', 'POST', {})
    assert.equal(rep.status, 200)
    assert.deepEqual(JSON.parse(rep.body), { ok: false, unsupported: true })
    const ops = await callRoute(fx.routes, '/api/dsh-notify/open-settings', 'POST')
    assert.equal(ops.status, 200)
    assert.deepEqual(JSON.parse(ops.body), { ok: false, unsupported: true })
    const pick = await callRoute(fx.routes, '/api/dsh-notify/pick-audio', 'POST', {})
    assert.equal(pick.status, 400)
    assert.deepEqual(JSON.parse(pick.body), { ok: false, error: 'unsupported-platform' })
    assert.equal(tracker.calls.length, 0, 'web 通道路由不得 spawn PowerShell')
  } finally {
    fx.dispose()
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
  }
})

test('index: Windows winrt 模式绝不入 web-events 队列（严格单通道去重）', async () => {
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  process.env.DSH_NOTIFICATION_NO_TOAST = '1'
  const fx = makeCtx()
  const tracker = makeSpawnTracker()
  try {
    mod.apply(fx.ctx, {
      channel: 'winrt',
      platform: 'win32',
      spawn: tracker.spawnFn,
      probeNotificationState: async () => ({ aumid: 'test', setting: 'Enabled', shortcut: 'C:\\tmp\\x.lnk', protocolOk: true }),
    })
    await mod.__test.waitForStartupForTest()
    // 在测试里短暂关闭 NO_TOAST，走真实 deliver 路径（spawn 已被 fake 接管，不会弹真通知）
    delete process.env.DSH_NOTIFICATION_NO_TOAST
    const res = await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    assert.equal(res.status, 200)
    const body = JSON.parse(res.body)
    assert.equal(body.ok, true)
    assert.equal(body.delivered, true, 'winrt 测试通知应走真实 Windows 投递路径: ' + res.body.slice(0, 300))
    assert.ok(tracker.calls.length > 0, 'winrt 模式应实际调用子进程（fake spawn）')
    const events = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/web-events', 'GET', undefined, '/api/dsh-notify/web-events?since=0')).body)
    assert.equal(events.channel, 'winrt')
    assert.equal(events.platform, 'win32')
    assert.equal(events.latestSeq, 0, 'winrt 投递绝不能写入 web 事件队列')
    assert.deepEqual(events.events, [])
  } finally {
    fx.dispose()
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
  }
})

test('index: linux-freedesktop 注入 hooks.linuxNotify 调用 deliverLinuxNotification，仅 unsupported 时降级 web-events', async () => {
  const fx = makeCtx()
  const tracker = makeSpawnTracker()
  const linuxCalls = { deliver: [], play: [], probe: [], detect: [] }
  let deliverResult = { ok: true, backend: 'notify-send', id: 'n1', code: 0 }
  const linuxHook = {
    detectLinuxEnv({ env }) {
      const r = { hasSessionBus: true, backend: 'notify-send', audioBackend: 'paplay', dndSource: 'portal', desktop: 'GNOME' }
      linuxCalls.detect.push({ env: Boolean(env) })
      return r
    },
    async deliverLinuxNotification(req) {
      linuxCalls.deliver.push(req)
      return deliverResult
    },
    async playLinuxAudio(req) {
      linuxCalls.play.push(req)
      return { ok: true, backend: 'paplay', code: 0 }
    },
    async probeLinuxDnd(req) {
      linuxCalls.probe.push(req)
      return { ok: true, active: false, source: 'portal', at: Date.now() }
    },
  }
  try {
    mod.apply(fx.ctx, { channel: 'linux-freedesktop', platform: 'linux', linuxNotify: linuxHook, spawn: tracker.spawnFn })
    await mod.__test.waitForStartupForTest()
    assert.equal(tracker.calls.length, 0, 'linux 通道启动不得 spawn PowerShell')
    assert.ok(linuxCalls.detect.length >= 1, '启动时需探测 detectLinuxEnv')

    const status = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/status', 'GET')).body)
    assert.equal(status.platform, 'linux')
    assert.equal(status.channel, 'linux-freedesktop')
    assert.equal(status.channelFallbackReason, null)
    assert.equal(status.linuxEnv && status.linuxEnv.backend, 'notify-send')
    assert.equal(status.health.code, 'linux_ready')
    assert.equal(status.health.level, 'ok')

    // 第一次 /test：成功调用 deliverLinuxNotification，不入 web 队列
    const t1 = await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    assert.equal(t1.status, 200)
    const t1j = JSON.parse(t1.body)
    assert.equal(t1j.ok, true)
    assert.equal(t1j.channel, 'linux-freedesktop')
    assert.equal(linuxCalls.deliver.length, 1)
    assert.equal(linuxCalls.deliver[0].title.length > 0, true)
    assert.equal(linuxCalls.deliver[0].kind, 'success')
    const evAfterOk = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/web-events', 'GET', undefined, '/api/dsh-notify/web-events?since=0')).body)
    assert.equal(evAfterOk.events.length, 0, 'deliverLinuxNotification 成功时不得写 web 队列')
    const stAfter = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/status', 'GET')).body)
    assert.equal(stAfter.evidence.lastDelivery.kind, 'linux')
    assert.equal(stAfter.evidence.lastDelivery.ok, true)

    // 配置自定义音频（POSIX 路径）→ 成功投递且未 DND 门控时调用 playLinuxAudio
    const cfg = await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { customSounds: { success: '/tmp/dsh-ws2-custom.wav' } })
    assert.equal(cfg.status, 200)
    const cfgj = JSON.parse(cfg.body)
    assert.equal(cfgj.customSounds.success, '/tmp/dsh-ws2-custom.wav')
    await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    assert.equal(linuxCalls.play.length, 1, '自定义音频配置且未 DND 门控应调用 playLinuxAudio')
    assert.equal(linuxCalls.play[0].audioFile, '/tmp/dsh-ws2-custom.wav')
    assert.equal(linuxCalls.play[0].soundVolume, 100)
    assert.equal(linuxCalls.deliver[linuxCalls.deliver.length - 1].audioFile, '/tmp/dsh-ws2-custom.wav')

    // respectSystemDnd 打开：启动轻量 Linux DND 轮询（立即首探）
    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { respectSystemDnd: true })
    await new Promise((r) => setTimeout(r, 30))
    assert.ok(linuxCalls.probe.length >= 1, '开启 respectSystemDnd 应调用 probeLinuxDnd')
    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { respectSystemDnd: false })

    // unsupported: true → 无缝降级到 web-events
    deliverResult = { ok: false, unsupported: true, backend: 'none', error: 'no backend' }
    const t2 = await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    assert.equal(t2.status, 200)
    const t2j = JSON.parse(t2.body)
    assert.equal(t2j.channel, 'linux-freedesktop')
    assert.equal(t2j.ok, true)
    const evDegraded = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/web-events', 'GET', undefined, '/api/dsh-notify/web-events?since=0')).body)
    assert.equal(evDegraded.events.length, 1, '仅 unsupported:true 时降级写入 web 队列')
    assert.equal(evDegraded.events[0].kind, 'success')
    assert.equal(evDegraded.events[0].sound, 'Notification.IM')

    // 非 win32 的 no-op / 400 路由
    assert.equal((await callRoute(fx.routes, '/api/dsh-notify/pick-audio', 'POST', {})).status, 400)
    const rep = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/repair', 'POST', {})).body)
    assert.deepEqual(rep, { ok: false, unsupported: true })
    const ops = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/open-settings', 'POST')).body)
    assert.deepEqual(ops, { ok: false, unsupported: true })
    assert.equal(tracker.calls.length, 0, 'linux 通道任何路由都不得 spawn PowerShell')
  } finally {
    fx.dispose()
  }
})

test('index: macos-native 注入 hooks.macosNotify —— /status macos_ready、/test、音频/TTS、DND、pick-audio 与 unsupported 降级', async () => {
  const fx = makeCtx()
  const tracker = makeSpawnTracker()
  const calls = { detect: [], deliver: [], play: [], speak: [], probe: [], pick: [] }
  let deliverResult = { ok: true, backend: 'terminal-notifier', code: 0 }
  const macosHook = {
    detectMacosEnv({ env }) {
      calls.detect.push({ env: Boolean(env) })
      return {
        available: true, backend: 'terminal-notifier', hasTerminalNotifier: true, hasOsascript: true,
        hasAfplay: true, hasSay: true, audioBackend: 'afplay', ttsBackend: 'say',
        pickerBackend: 'osascript', dndSource: 'focus-db', headless: false,
      }
    },
    async deliverMacosNotification(req) { calls.deliver.push(req); return deliverResult },
    async playMacosAudio(req) { calls.play.push(req); return { ok: true, backend: 'afplay', code: 0 } },
    async speakMacosText(req) { calls.speak.push(req); return { ok: true, backend: 'say', code: 0 } },
    async probeMacosDnd(req) { calls.probe.push(req); return { ok: true, active: false, source: 'focus-db', at: Date.now() } },
    async pickMacosAudioFile(req) { calls.pick.push(req); return { ok: true, cancelled: true, path: '' } },
  }
  try {
    mod.apply(fx.ctx, { platform: 'darwin', macosNotify: macosHook, spawn: tracker.spawnFn })
    await mod.__test.waitForStartupForTest()
    assert.equal(tracker.calls.length, 0, 'macos 通道启动不得 spawn PowerShell')
    assert.ok(calls.detect.length >= 1, '启动时需探测 detectMacosEnv')

    const status = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/status', 'GET')).body)
    assert.equal(status.platform, 'darwin')
    assert.equal(status.channel, 'macos-native')
    assert.equal(status.channelFallbackReason, null)
    assert.equal(status.macosEnv && status.macosEnv.backend, 'terminal-notifier')
    assert.equal(status.health.code, 'macos_ready')
    assert.equal(status.health.level, 'ok')
    assert.ok(status.health.hint.includes('terminal-notifier'))
    assert.equal(status.pickerAvailable, true)
    assert.equal(status.ttsAvailable, true)
    assert.equal('linuxEnv' in status, false)

    // 清除上一用例落盘的全局设置（自定义音效/TTS），保证本用例断言独立
    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', {
      customSounds: { success: '', approval: '', 'needs-input': '', error: '' },
      ttsEnabled: false,
    })

    // pick-audio 走 hook（即使 NO_TOAST=1 注入 hook 时也调用）
    const pick = await callRoute(fx.routes, '/api/dsh-notify/pick-audio', 'POST', {})
    assert.equal(pick.status, 200)
    assert.deepEqual(JSON.parse(pick.body), { ok: true, cancelled: true })
    assert.equal(calls.pick.length, 1)

    // 首次 /test：成功调用 deliverMacosNotification，不写 web 队列
    const t1 = await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    assert.equal(t1.status, 200)
    const t1j = JSON.parse(t1.body)
    assert.equal(t1j.ok, true)
    assert.equal(t1j.delivered, true)
    assert.equal(t1j.channel, 'macos-native')
    assert.ok(typeof t1j.note === 'string' && t1j.note.length > 0)
    assert.equal(calls.deliver.length, 1)
    assert.equal(calls.deliver[0].kind, 'success')
    assert.equal(calls.deliver[0].soundName, 'Pop')
    assert.equal(calls.deliver[0].clickUrl, 'dsh://open')
    const evAfterOk = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/web-events', 'GET', undefined, '/api/dsh-notify/web-events?since=0')).body)
    assert.equal(evAfterOk.events.length, 0, 'macos-native 成功投递不得写 web 队列')
    const stAfter = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/status', 'GET')).body)
    assert.equal(stAfter.evidence.lastDelivery.kind, 'macos')
    assert.equal(stAfter.evidence.lastDelivery.ok, true)

    // 自定义音频 → 成功投递且未 DND 门控时调用 playMacosAudio
    const cfg = await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { customSounds: { success: '/tmp/dsh-ws3-custom.wav' } })
    assert.equal(cfg.status, 200)
    assert.equal(JSON.parse(cfg.body).customSounds.success, '/tmp/dsh-ws3-custom.wav')
    await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    assert.equal(calls.play.length, 1, '自定义音频配置且未 DND 门控应调用 playMacosAudio')
    assert.equal(calls.play[0].audioFile, '/tmp/dsh-ws3-custom.wav')
    assert.equal(calls.play[0].soundVolume, 100)

    // TTS：开启后调用 speakMacosText，并优先于自定义音频（不双响）
    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { customSounds: { success: '' }, ttsEnabled: true })
    await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    assert.equal(calls.speak.length, 1, 'ttsEnabled 应调用 speakMacosText')
    assert.ok(calls.speak[0].text.length > 0)
    assert.equal(calls.play.length, 1, 'TTS 开启后不再同时播自定义音频')

    // respectSystemDnd 打开：启动 macOS DND 轮询（立即首探）
    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { respectSystemDnd: true })
    await new Promise((r) => setTimeout(r, 30))
    assert.ok(calls.probe.length >= 1, '开启 respectSystemDnd 应调用 probeMacosDnd')
    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { respectSystemDnd: false })

    // unsupported: true → 无缝降级到 web-events
    deliverResult = { ok: false, unsupported: true, backend: 'none', error: 'macos-backend-unavailable' }
    const t2 = await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    assert.equal(t2.status, 200)
    const t2j = JSON.parse(t2.body)
    assert.equal(t2j.ok, true)
    assert.equal(t2j.delivered, true)
    assert.equal(t2j.channel, 'macos-native')
    const evDegraded = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/web-events', 'GET', undefined, '/api/dsh-notify/web-events?since=0')).body)
    assert.equal(evDegraded.events.length, 1, '仅 unsupported:true 时降级写入 web 队列')
    assert.equal(evDegraded.events[0].kind, 'success')
    const stDegraded = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/status', 'GET')).body)
    assert.equal(stDegraded.channel, 'web')
    assert.equal(stDegraded.channelFallbackReason, 'macos-backend-unavailable')
    assert.equal(stDegraded.health.code, 'web_fallback')

    // 非 win32 的 no-op / 预览路由（不 spawn PowerShell）
    const rep = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/repair', 'POST', {})).body)
    assert.deepEqual(rep, { ok: false, unsupported: true })
    const ops = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/open-settings', 'POST')).body)
    assert.deepEqual(ops, { ok: false, unsupported: true })
    const prev = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/preview', 'POST', { sound: 'Notification.IM' })).body)
    assert.equal(prev.ok, true)
    assert.equal(prev.played, false)
    assert.equal(tracker.calls.length, 0, 'macos 通道任何路由都不得 spawn PowerShell')
  } finally {
    fx.dispose()
  }
})

test('index: linux hooks.pickLinuxAudioFile / speakLinuxText 自动接线（/status 暴露 pickerAvailable/ttsAvailable）', async () => {
  const fx = makeCtx()
  const tracker = makeSpawnTracker()
  const calls = { pick: [], speak: [] }
  const linuxHook = {
    detectLinuxEnv() {
      return {
        hasSessionBus: true, backend: 'notify-send', audioBackend: 'paplay',
        dndSource: 'portal', desktop: 'GNOME', ttsBackend: 'spd-say', pickerBackend: 'zenity', hasDisplay: true,
      }
    },
    async deliverLinuxNotification() { return { ok: true, backend: 'notify-send', code: 0 } },
    async speakLinuxText(req) { calls.speak.push(req); return { ok: true, backend: 'spd-say', code: 0 } },
    async pickLinuxAudioFile(req) { calls.pick.push(req); return { ok: true, cancelled: true, path: '' } },
  }
  try {
    mod.apply(fx.ctx, { platform: 'linux', linuxNotify: linuxHook, spawn: tracker.spawnFn })
    await mod.__test.waitForStartupForTest()
    const status = JSON.parse((await callRoute(fx.routes, '/api/dsh-notify/status', 'GET')).body)
    assert.equal(status.channel, 'linux-freedesktop')
    assert.equal(status.health.code, 'linux_ready')
    assert.equal(status.pickerAvailable, true)
    assert.equal(status.ttsAvailable, true)

    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { ttsEnabled: true })
    const t = await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    assert.equal(JSON.parse(t.body).delivered, true)
    assert.equal(calls.speak.length, 1)
    assert.equal(calls.speak[0].lang, 'zh')
    assert.ok(calls.speak[0].text.length > 0)

    const pick = await callRoute(fx.routes, '/api/dsh-notify/pick-audio', 'POST', {})
    assert.equal(pick.status, 200)
    assert.deepEqual(JSON.parse(pick.body), { ok: true, cancelled: true })
    assert.equal(calls.pick.length, 1)
    assert.equal(tracker.calls.length, 0)
  } finally {
    fx.dispose()
  }
})

test('index: psEnv 白名单包含 DSH_NOTIFICATION_CHANNEL', () => {
  const saved = process.env.DSH_NOTIFICATION_CHANNEL
  process.env.DSH_NOTIFICATION_CHANNEL = 'web'
  try {
    const env = mod.__test.psEnv()
    assert.equal(env.DSH_NOTIFICATION_CHANNEL, 'web')
  } finally {
    if (saved === undefined) delete process.env.DSH_NOTIFICATION_CHANNEL
    else process.env.DSH_NOTIFICATION_CHANNEL = saved
  }
})

// ── 5. client.js / i18n / manifests ──────────────────────────────────────────
const clientSrc = readFileSync(join(PLUGIN_DIR, 'client.js'), 'utf8').replace(/\r\n/g, '\n')
const blockStart = '// === I18N STRINGS BEGIN ==='
const blockEnd = '// === I18N STRINGS END ==='
const i18nBlock = clientSrc.slice(clientSrc.indexOf(blockStart) + blockStart.length, clientSrc.indexOf(blockEnd))
const STRINGS_UI = new Function(i18nBlock + '\nreturn STRINGS_UI;')()

const NEW_UI_KEYS = [
  'ui.channel.title', 'ui.channel.web', 'ui.channel.linux', 'ui.channel.macos', 'ui.channel.permission',
  'ui.channel.perm.granted', 'ui.channel.perm.default', 'ui.channel.perm.denied', 'ui.channel.perm.unsupported',
  'ui.channel.enable', 'ui.channel.deniedHint',
]
const NEW_HOST_KEYS = [
  'host.health.webFallback.title', 'host.health.webFallback.hint',
  'host.health.linuxReady.title', 'host.health.linuxReady.hint',
  'host.health.macosReady.title', 'host.health.macosReady.hint',
  'host.test.webQueued', 'host.test.linuxSent', 'host.test.linuxFailed',
  'host.test.macosSent', 'host.test.macosFailed',
]

test('i18n: 六语客户端 STRINGS_UI 全键集/占位符全等，且新增 ui.channel.* 六语齐备', () => {
  const enKeys = Object.keys(STRINGS_UI.en).sort()
  const placeholders = (s) => [...new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
  for (const loc of LOCALES) {
    assert.ok(STRINGS_UI[loc], 'missing client locale: ' + loc)
    assert.deepEqual(Object.keys(STRINGS_UI[loc]).sort(), enKeys, loc + ' 键集必须与 en 全等')
    for (const k of enKeys) {
      const v = STRINGS_UI[loc][k]
      assert.equal(typeof v, 'string', loc + ' ' + k)
      assert.ok(v.trim().length > 0, loc + ' ' + k + ' 不得为空')
      assert.deepEqual(placeholders(v), placeholders(STRINGS_UI.en[k]), loc + ' ' + k + ' 占位符不一致')
    }
    for (const k of NEW_UI_KEYS) {
      assert.ok(Object.prototype.hasOwnProperty.call(STRINGS_UI[loc], k), loc + ' 缺 ' + k)
      assert.ok(STRINGS_UI[loc][k].trim().length > 0, loc + ' ' + k + ' 为空')
    }
  }
})

test('i18n: 六语宿主 STRINGS 全键集/占位符全等，且新增 host.* 六语齐备', () => {
  const enKeys = Object.keys(HOST_STRINGS.en).sort()
  const placeholders = (s) => [...new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
  for (const loc of LOCALES) {
    assert.ok(HOST_STRINGS[loc], 'missing host locale: ' + loc)
    assert.deepEqual(Object.keys(HOST_STRINGS[loc]).sort(), enKeys, loc + ' 键集必须与 en 全等')
    for (const k of enKeys) {
      const v = HOST_STRINGS[loc][k]
      assert.equal(typeof v, 'string', loc + ' ' + k)
      assert.ok(v.trim().length > 0, loc + ' ' + k + ' 不得为空')
      assert.deepEqual(placeholders(v), placeholders(HOST_STRINGS.en[k]), loc + ' ' + k + ' 占位符不一致')
    }
    for (const k of NEW_HOST_KEYS) {
      assert.ok(Object.prototype.hasOwnProperty.call(HOST_STRINGS[loc], k), loc + ' 缺 ' + k)
      assert.ok(HOST_STRINGS[loc][k].trim().length > 0, loc + ' ' + k + ' 为空')
    }
  }
})

test('client: IIFE 包裹、inject 数组、禁止 500/600 字重、仅白名单 --dsw-* token', () => {
  assert.match(clientSrc, /\n;\(\(\) => \{/, 'client.js 必须包在顶层 IIFE 中')
  assert.ok(clientSrc.trimEnd().endsWith('})()'), 'client.js 必须由 IIFE 收尾')
  assert.ok(clientSrc.includes("inject: ['sessions', 'slots', 'locale']"), 'inject 必须是三个依赖的数组')
  assert.equal(/font-weight:\s*(?:500|600)\b/.test(clientSrc), false, '禁止 font-weight: 500 / 600')
  const whitelist = new Set([
    '--dsw-alias-bg-base', '--dsw-alias-bg-layer-2', '--dsw-alias-bg-layer-3', '--dsw-alias-bg-skeleton',
    '--dsw-alias-border-l2', '--dsw-alias-border-l3', '--dsw-alias-border-l4',
    '--dsw-alias-label-primary', '--dsw-alias-label-primary-foreground', '--dsw-alias-label-secondary', '--dsw-alias-label-tertiary',
    '--dsw-alias-state-business-primary', '--dsw-alias-state-error-primary', '--dsw-alias-state-success-primary',
    '--dsw-alias-state-warn-label', '--dsw-alias-state-warn-primary',
    '--dsw-alias-interactive-bg-hover', '--dsw-elevation-prominent', '--dsw-radius-md',
  ])
  const used = [...new Set(clientSrc.match(/--dsw-[a-z0-9-]+/g) || [])].sort()
  const unknown = used.filter((t) => !whitelist.has(t))
  assert.deepEqual(unknown, [], '出现非白名单 --dsw-* token：' + unknown.join(', '))
  for (const t of whitelist) assert.ok(used.includes(t), '白名单 token 未被使用: ' + t)
})

test('client: Web Notification Fallback 消费端与跨平台设置 UI 接线齐全', () => {
  assert.ok(clientSrc.includes("const WEB_EVENTS_ROUTE = '/api/dsh-notify/web-events'"))
  assert.ok(clientSrc.includes('?since=0'), '首拉 since=0 同步游标')
  assert.ok(clientSrc.includes("'?since='"), '轮询携带 since 游标')
  assert.ok(clientSrc.includes('1500'), '轮询周期 1500ms')
  assert.ok(clientSrc.includes('Notification.permission === \'granted\''), '仅 granted 时构造 Notification')
  assert.ok(clientSrc.includes('Notification.requestPermission()'), 'default 时请求权限')
  assert.ok(clientSrc.includes('titleWithPresenceMarker'), '更新未聚焦标签页标记')
  assert.ok(clientSrc.includes('setAppBadge'), '更新应用角标')
  assert.ok(clientSrc.includes('playWebAudioChime'), '使用现有 Web Audio 提示音')
  assert.ok(clientSrc.includes('d.channel !== \'web\''), '仅 channel===web 时启用消费者')
  assert.ok(clientSrc.includes('data-role\': \'delivery-channel\'') || clientSrc.includes("data-role': 'delivery-channel'"), '渲染投递通道状态行')
  assert.ok(clientSrc.includes('ui.channel.enable'), '渲染启用浏览器通知按钮')
  assert.ok(clientSrc.includes('ui.channel.deniedHint'), '渲染 denied 提示')
  assert.ok(clientSrc.includes('ui.channel.macos'), '渲染 macOS 原生通道标签')
  assert.ok(clientSrc.includes('nativePickerAvailable'), '按 /status 的 pickerAvailable 显示原生 Browse 按钮')
  assert.ok(clientSrc.includes('statusSnap.pickerAvailable === true'), 'pickerAvailable 驱动非 win32 的 Browse 按钮')
  assert.ok(clientSrc.includes("uiPlatform === 'darwin'"), 'darwin 内置 osascript 可显示 Browse 按钮')
  assert.ok(clientSrc.includes('winNative'), '非 win32/非 winrt 隐藏 Windows 专属控件')
})

test('client: readNotificationPermission 映射 granted/default/denied/unsupported', () => {
  const start = clientSrc.indexOf('function readNotificationPermission()')
  assert.ok(start >= 0)
  let depth = 0
  let end = -1
  for (let i = clientSrc.indexOf('{', start); i < clientSrc.length; i++) {
    if (clientSrc[i] === '{') depth++
    else if (clientSrc[i] === '}') { depth--; if (depth === 0) { end = i + 1; break } }
  }
  assert.ok(end > start)
  const read = new Function('Notification', clientSrc.slice(start, end) + '\nreturn readNotificationPermission();')
  const mk = (permission) => {
    const fn = function () {}
    fn.permission = permission
    return fn
  }
  assert.equal(read(undefined), 'unsupported')
  assert.equal(read({ permission: 'granted' }), 'unsupported', '非函数按 unsupported')
  assert.equal(read(mk('granted')), 'granted')
  assert.equal(read(mk('default')), 'default')
  assert.equal(read(mk('denied')), 'denied')
  assert.equal(read(mk('weird')), 'default')
})

test('manifests: 双清单版本一致且为 semver、engines.dsh 不变、publish 无 win32 os 限制且双清单含 channel.js / linux-notify.js / macos-notify.js', () => {
  const pkg = JSON.parse(readFileSync(join(PLUGIN_DIR, 'package.json'), 'utf8'))
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/)
  assert.ok(pkg.files.includes('channel.js'), 'package.json files 必须包含 channel.js')
  assert.ok(pkg.files.includes('linux-notify.js'), 'package.json files 必须包含 linux-notify.js')
  assert.ok(pkg.files.includes('macos-notify.js'), 'package.json files 必须包含 macos-notify.js')
  const pubPath = join(PLUGIN_DIR, 'package.publish.json')
  if (!existsSync(pubPath)) return // 公开镜像 stage 无 package.publish.json（与其它 manifest 测试同口径）
  const pub = JSON.parse(readFileSync(pubPath, 'utf8'))
  assert.match(pub.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/)
  assert.equal(pkg.version, pub.version)
  assert.equal(pub.engines && pub.engines.dsh, '>=0.3.0-rc.1')
  assert.equal(Object.prototype.hasOwnProperty.call(pub, 'os'), false, 'package.publish.json 不得保留 os 限制')
  assert.ok(pub.files.includes('channel.js'), 'package.publish.json files 必须包含 channel.js')
  assert.ok(pub.files.includes('linux-notify.js'), 'package.publish.json files 必须包含 linux-notify.js')
  assert.ok(pub.files.includes('macos-notify.js'), 'package.publish.json files 必须包含 macos-notify.js')
})

test('index: 无头 Linux（无 session bus）在 apply() 同步退回 web 通道，零启动竞态', async () => {
  const { apply } = await import('../index.js')
  const { ctx, routes, dispose } = makeCtx()
  const spawned = []
  try {
    apply(ctx, {
      platform: 'linux',
      linuxNotify: {
        detectLinuxEnv: () => ({ hasSessionBus: false, busAddress: '', backend: 'none', audioBackend: 'none', dndSource: 'none', desktop: '' }),
        deliverLinuxNotification: async () => ({ ok: false, unsupported: true, error: 'no-session-bus' }),
      },
      spawn: (...args) => { spawned.push(args); throw new Error('must not spawn on headless linux') },
    })
    const st = await callRoute(routes, '/api/dsh-notify/status', 'GET')
    assert.equal(st.status, 200)
    const parsed = JSON.parse(st.body)
    assert.equal(parsed.platform, 'linux')
    assert.equal(parsed.channel, 'web')
    assert.equal(parsed.channelFallbackReason, 'linux-backend-unavailable')
    assert.equal(spawned.length, 0)
  } finally {
    dispose()
  }
})
