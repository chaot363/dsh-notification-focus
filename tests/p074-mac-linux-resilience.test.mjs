// origin: deepseek-v4.1-flash/w2-mac-linux | 2026-12-27T00:00:00+08:00 | 0.7.4 Round-03 W2 regression: macOS/Linux audio precheck+fallback (F-02), transient GUI/timeout vs deterministic downgrade (F-12), Linux monitor spawn backoff retry (F-11)
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createDelivery } from '../delivery.js'
import { deliverMacosNotification } from '../macos-notify.js'
import { createLinuxActionMonitor } from '../linux-notify.js'

const mod = await import('../index.js')
const T = mod.__test

const BUS_ENV = {
  PATH: '/usr/bin:/bin',
  DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
  XDG_CURRENT_DESKTOP: 'GNOME',
}
const MONITOR_ENV_OPTS = {
  env: BUS_ENV,
  whichFn: (name) => (name === 'gdbus' ? '/usr/bin/gdbus' : null),
  fsExistsFn: (p) => p === '/run/user/1000/bus',
  getuidFn: () => 1000,
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitFor(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await sleep(5)
  }
  return Boolean(predicate())
}

function makeFakeChild({ code = 0, stderr = '', neverClose = false } = {}) {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.killed = false
  child.killSignals = []
  child.kill = (signal) => {
    child.killed = true
    child.killSignals.push(signal || null)
    return true
  }
  child.unref = () => {}
  if (!neverClose) {
    setImmediate(() => {
      if (stderr) child.stderr.write(stderr)
      child.stderr.end()
      child.stdout.end()
      setImmediate(() => child.emit('close', code, null))
    })
  }
  return child
}

function fmt(kind = 'success') {
  return { kind, title: 'T', subtitle: 'S', body: 'B' }
}

// Direct createDelivery harness with fully in-memory platform backends + captured diagnostics.
function createHarness(platform, notifyMod, opts = {}) {
  const diagLines = []
  const events = []
  const counters = {
    stopLinuxDnd: 0,
    stopLinuxActionMonitor: 0,
    stopMacosDnd: 0,
    synthetic: [],
    syncMonitor: 0,
  }
  const channel = platform === 'macos' ? 'macos-native' : 'linux-freedesktop'
  const state = {
    activeChannel: opts.activeChannel || channel,
    activeChannelInfo: { channel: opts.activeChannel || channel, requested: 'auto', fallbackReason: null },
    lastDelivery: null,
  }
  const host = {
    SESSION_ID_RE: /^[A-Za-z0-9_.:-]{1,200}$/,
    CLICK_ENABLED: false,
    APPROVAL_BUTTONS: false,
    RESPECT_SYSTEM_DND: false,
    dndState: { ok: true, active: false },
    CUSTOM_SOUNDS: opts.customSounds || {},
    SOUND_VOLUME: opts.soundVolume !== undefined ? opts.soundVolume : 100,
    TTS_ENABLED: false,
    TTS_VOICE: '',
    TTS_RATE: 1,
    effectiveLanguage: 'zh',
    audioFor: () => opts.sound || 'Notification.IM',
    buildToastTagAndGroup: () => ({ tag: 'p074-tag', group: 'p074-group' }),
    buildTtsText: () => '',
    actionDiag: (line) => { diagLines.push(String(line)) },
    ensureCapabilities: async () => ({ supportsActions: false }),
    webEventQueue: {
      push(entry) {
        const ev = { seq: events.length + 1, ...entry }
        events.push(ev)
        return ev
      },
    },
    stopLinuxDndWatcher: () => { counters.stopLinuxDnd += 1 },
    stopLinuxActionMonitor: () => { counters.stopLinuxActionMonitor += 1 },
    stopMacosDndWatcher: () => { counters.stopMacosDnd += 1 },
    setSyntheticNonWinrtState: (trigger) => { counters.synthetic.push(trigger) },
    syncLinuxActionMonitor: () => { counters.syncMonitor += 1 },
    linuxActionMonitor: null,
    loadLinuxNotify: async () => (platform === 'linux' ? notifyMod : null),
    activeLinuxNotify: () => (platform === 'linux' ? notifyMod : null),
    activeMacosNotify: () => (platform === 'macos' ? notifyMod : null),
    linuxNotifyHook: platform === 'linux' ? notifyMod : null,
    macosNotifyHook: platform === 'macos' ? notifyMod : null,
  }
  Object.defineProperties(host, {
    activeChannel: { get: () => state.activeChannel, set: (v) => { state.activeChannel = v } },
    activeChannelInfo: { get: () => state.activeChannelInfo, set: (v) => { state.activeChannelInfo = v } },
    lastDelivery: { get: () => state.lastDelivery, set: (v) => { state.lastDelivery = v } },
  })
  const delivery = createDelivery(host)
  return { host, delivery, state, diagLines, events, counters }
}

// ── F-02 macOS: custom audio precheck + bypass fallback ──────────────────────

test('F-02 macOS: 预检失败时保留系统默认提示音，不调用旁路播放', async () => {
  const calls = { deliver: [], play: [], preview: [] }
  const backend = {
    validateMacosAudioPath: () => ({ ok: false, error: 'missing-file' }),
    async deliverMacosNotification(req) { calls.deliver.push(req); return { ok: true, backend: 'terminal-notifier', code: 0 } },
    async playMacosAudio(req) { calls.play.push(req); return { ok: true, backend: 'afplay' } },
    async previewMacosSound(req) { calls.preview.push(req); return { ok: true } },
  }
  const h = createHarness('macos', backend, { customSounds: { success: '/Users/secret/private.wav' } })
  const res = await h.delivery.deliverMacosNative(fmt())
  assert.equal(res.ok, true)
  assert.equal(res.channel, 'macos-native')
  assert.equal(calls.deliver.length, 1)
  assert.equal(calls.deliver[0].soundName, 'Pop', '预检失败必须把映射后的系统提示音交给原生通知')
  assert.equal(calls.play.length, 0, '预检失败不得尝试旁路播放')
  assert.equal(calls.preview.length, 0)
  assert.ok(h.diagLines.some((l) => l.includes('macos custom audio precheck failed') && l.includes('error=missing-file')))
  assert.ok(h.diagLines.every((l) => !l.includes('/Users/secret') && !l.includes('private.wav')), '诊断不得泄露用户路径: ' + h.diagLines.join('\n'))
})

test('F-02 macOS: 旁路播放返回失败时记录脱敏诊断并只兜底一次默认音（避免双响）', async () => {
  const calls = { deliver: [], play: [], preview: [] }
  const backend = {
    validateMacosAudioPath: () => ({ ok: true, path: '/Users/secret/private.wav', error: '' }),
    async deliverMacosNotification(req) { calls.deliver.push(req); return { ok: true, backend: 'terminal-notifier', code: 0 } },
    async playMacosAudio(req) { calls.play.push(req); return { ok: false, code: 1, error: 'afplay: /Users/secret/private.wav: permission denied' } },
    async previewMacosSound(req) { calls.preview.push(req); return { ok: true, backend: 'afplay', code: 0 } },
  }
  const h = createHarness('macos', backend, { customSounds: { success: '/Users/secret/private.wav' }, soundVolume: 55 })
  const res = await h.delivery.deliverMacosNative(fmt())
  assert.equal(res.ok, true)
  assert.equal(calls.deliver.length, 1)
  assert.equal(calls.deliver[0].soundName, '', '有效自定义音频应静音原生通知音，由旁路播报')
  assert.equal(calls.play.length, 1)
  assert.equal(calls.play[0].audioFile, '/Users/secret/private.wav')
  assert.equal(calls.play[0].soundVolume, 55)
  assert.equal(await waitFor(() => calls.preview.length >= 1), true, '返回失败后应尝试一次默认音兜底')
  await sleep(25)
  assert.equal(calls.preview.length, 1, '兜底只能尝试一次，避免双响/重复')
  assert.equal(calls.preview[0].soundName, 'Notification.IM')
  assert.equal(calls.preview[0].soundVolume, 55)
  const all = h.diagLines.join('\n')
  assert.match(all, /macos custom audio failed: error=permission-denied kind=success/)
  assert.match(all, /macos custom audio fallback played: kind=success/)
  assert.ok(!all.includes('/Users/secret') && !all.includes('private.wav'), '诊断不得泄露用户路径: ' + all)
})

test('F-02 macOS: 旁路播放抛错同样只兜底一次默认音', async () => {
  const calls = { play: [], preview: [] }
  const backend = {
    validateMacosAudioPath: () => ({ ok: true, path: '/Users/secret/private.wav', error: '' }),
    async deliverMacosNotification() { return { ok: true, backend: 'terminal-notifier', code: 0 } },
    playMacosAudio(req) {
      calls.play.push(req)
      throw new Error('boom /Users/secret/private.wav')
    },
    async previewMacosSound(req) { calls.preview.push(req); return { ok: true, backend: 'afplay', code: 0 } },
  }
  const h = createHarness('macos', backend, { customSounds: { success: '/Users/secret/private.wav' } })
  const res = await h.delivery.deliverMacosNative(fmt())
  assert.equal(res.ok, true)
  assert.equal(calls.play.length, 1)
  assert.equal(await waitFor(() => calls.preview.length >= 1), true)
  await sleep(25)
  assert.equal(calls.preview.length, 1)
  const all = h.diagLines.join('\n')
  assert.match(all, /macos custom audio failed: error=playback-threw kind=success/)
  assert.match(all, /macos custom audio fallback played: kind=success/)
  assert.ok(!all.includes('/Users/secret') && !all.includes('private.wav'))
})

// ── F-02 Linux: custom audio precheck + bypass fallback ──────────────────────

test('F-02 Linux: 预检失败时保留系统默认提示音（不透传 audioFile），不调用旁路播放', async () => {
  const calls = { deliver: [], play: [], preview: [] }
  const backend = {
    validateLinuxAudioPath: () => false,
    async deliverLinuxNotification(req) { calls.deliver.push(req); return { ok: true, backend: 'gdbus', id: 11, code: 0 } },
    async playLinuxAudio(req) { calls.play.push(req); return { ok: true, backend: 'paplay' } },
    async previewLinuxSound(sound, opts) { calls.preview.push({ sound, opts }); return { ok: true } },
  }
  const h = createHarness('linux', backend, { customSounds: { success: '/home/secret/private.wav' } })
  const res = await h.delivery.deliverLinuxFreedesktop(fmt())
  assert.equal(res.ok, true)
  assert.equal(res.channel, 'linux-freedesktop')
  assert.equal(calls.deliver.length, 1)
  assert.equal(calls.deliver[0].audioFile, undefined, '预检失败不得传 audioFile（否则会抑制系统提示音 hint）')
  assert.equal(calls.deliver[0].sound, 'Notification.IM')
  assert.equal(calls.play.length, 0)
  assert.equal(calls.preview.length, 0)
  assert.ok(h.diagLines.some((l) => l.includes('linux custom audio precheck failed') && l.includes('error=invalid-audio-path')))
  assert.ok(h.diagLines.every((l) => !l.includes('/home/secret') && !l.includes('private.wav')))
})

test('F-02 Linux: 旁路播放返回失败时记录脱敏诊断并只兜底一次默认音', async () => {
  const calls = { deliver: [], play: [], preview: [] }
  const backend = {
    validateLinuxAudioPath: () => true,
    async deliverLinuxNotification(req) { calls.deliver.push(req); return { ok: true, backend: 'gdbus', id: 12, code: 0 } },
    async playLinuxAudio(req) { calls.play.push(req); return { ok: false, error: 'paplay: /home/secret/private.wav: No such file or directory' } },
    async previewLinuxSound(sound, opts) { calls.preview.push({ sound, opts }); return { ok: true, backend: 'canberra-gtk-play', code: 0 } },
  }
  const h = createHarness('linux', backend, { customSounds: { success: '/home/secret/private.wav' } })
  const res = await h.delivery.deliverLinuxFreedesktop(fmt())
  assert.equal(res.ok, true)
  assert.equal(calls.deliver[0].audioFile, '/home/secret/private.wav')
  assert.equal(calls.play.length, 1)
  assert.equal(calls.play[0].audioFile, '/home/secret/private.wav')
  assert.equal(await waitFor(() => calls.preview.length >= 1), true, '返回失败后应尝试一次默认音兜底')
  await sleep(25)
  assert.equal(calls.preview.length, 1, '兜底只能尝试一次')
  assert.equal(calls.preview[0].sound, 'Notification.IM')
  assert.equal(calls.preview[0].opts.soundVolume, 100)
  const all = h.diagLines.join('\n')
  assert.match(all, /linux custom audio failed: error=missing-file kind=success/)
  assert.match(all, /linux custom audio fallback played: kind=success/)
  assert.ok(!all.includes('/home/secret') && !all.includes('private.wav'), '诊断不得泄露用户路径: ' + all)
})

test('F-02 Linux: 旁路播放抛错同样只兜底一次默认音', async () => {
  const calls = { play: [], preview: [] }
  const backend = {
    validateLinuxAudioPath: () => true,
    async deliverLinuxNotification() { return { ok: true, backend: 'gdbus', id: 13, code: 0 } },
    playLinuxAudio(req) {
      calls.play.push(req)
      throw new Error('boom /home/secret/private.wav')
    },
    async previewLinuxSound(sound, opts) { calls.preview.push({ sound, opts }); return { ok: true, backend: 'canberra-gtk-play', code: 0 } },
  }
  const h = createHarness('linux', backend, { customSounds: { success: '/home/secret/private.wav' } })
  const res = await h.delivery.deliverLinuxFreedesktop(fmt())
  assert.equal(res.ok, true)
  assert.equal(calls.play.length, 1)
  assert.equal(await waitFor(() => calls.preview.length >= 1), true)
  await sleep(25)
  assert.equal(calls.preview.length, 1)
  const all = h.diagLines.join('\n')
  assert.match(all, /linux custom audio failed: error=playback-threw kind=success/)
  assert.match(all, /linux custom audio fallback played: kind=success/)
  assert.ok(!all.includes('/home/secret') && !all.includes('private.wav'))
})

// ── F-12: transient GUI / timeout vs deterministic unavailable ────────────────

test('F-12 macos-notify: GUI 拒绝/超时标 transient，headless/无二进制保持确定性 unsupported', async () => {
  const fakeWhich = (name) => (name === 'osascript' ? '/usr/bin/osascript' : null)
  for (const msg of [
    'execution error: ... (-10810)',
    'The window server is not available',
    'Connection invalid',
    'execution error: No user interaction allowed. (-1743)',
  ]) {
    const res = await deliverMacosNotification({
      title: 'T', body: 'B', env: {}, whichFn: fakeWhich,
      spawnFn: () => makeFakeChild({ code: 1, stderr: msg }),
    })
    assert.equal(res.ok, false)
    assert.equal(res.unsupported, true, '保持既有 unsupported 契约: ' + msg)
    assert.equal(res.transient, true, '瞬时 GUI 拒绝必须标 transient: ' + msg)
  }

  const timed = await deliverMacosNotification({
    title: 'T', body: 'B', env: {}, whichFn: fakeWhich,
    spawnFn: () => makeFakeChild({ neverClose: true }), timeoutMs: 20,
  })
  assert.equal(timed.ok, false)
  assert.equal(timed.timeout, true)
  assert.equal(timed.transient, true, '超时属于瞬时错误')

  const noBackend = await deliverMacosNotification({
    title: 'T', body: 'B', env: {}, whichFn: () => null, spawnFn: () => makeFakeChild(),
  })
  assert.equal(noBackend.unsupported, true)
  assert.equal(noBackend.transient, undefined, '无二进制是确定性不可用')

  const headless = await deliverMacosNotification({
    title: 'T', body: 'B', env: { SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' }, whichFn: fakeWhich,
    spawnFn: () => makeFakeChild(),
  })
  assert.equal(headless.unsupported, true)
  assert.equal(headless.transient, undefined, 'headless 是确定性不可用')
})

test('F-12 macOS delivery: 瞬时 GUI 错误仅本次回退 Web 队列，不锁死 activeChannel；后续仍可恢复原生通道', async () => {
  let result = { ok: false, unsupported: true, transient: true, error: 'Connection invalid', backend: 'terminal-notifier', code: 1 }
  const delivered = []
  const backend = {
    async deliverMacosNotification(req) { delivered.push(req); return result },
  }
  const h = createHarness('macos', backend)
  const r1 = await h.delivery.deliverMacosNative(fmt())
  assert.equal(r1.degraded, true)
  assert.equal(r1.transient, true)
  assert.equal(r1.channel, 'macos-native')
  assert.equal(h.events.length, 1, '瞬时错误本次应回退 Web 队列')
  assert.equal(h.state.activeChannel, 'macos-native', '不得永久把 activeChannel 锁死为 web')
  assert.equal(h.state.activeChannelInfo.fallbackReason, null)
  assert.equal(h.counters.stopMacosDnd, 0, '不得停掉原生 DND watcher')
  assert.ok(h.diagLines.some((l) => l.includes('macos delivery transient failure') && l.includes('gui-connection-invalid')))

  result = { ok: true, backend: 'terminal-notifier', code: 0 }
  const r2 = await h.delivery.deliverMacosNative(fmt())
  assert.equal(r2.ok, true)
  assert.equal(r2.channel, 'macos-native')
  assert.equal(delivered.length, 2, '后续投递必须仍走原生通道并恢复成功')
  assert.equal(h.events.length, 1)

  result = { ok: false, unsupported: true, error: 'macos-backend-unavailable', code: null }
  const r3 = await h.delivery.deliverMacosNative(fmt())
  assert.equal(r3.degraded, true)
  assert.equal(r3.transient, undefined)
  assert.equal(h.state.activeChannel, 'web', '确定性不可用仍按原逻辑永久切 web')
  assert.equal(h.state.activeChannelInfo.fallbackReason, 'macos-backend-unavailable')
  assert.equal(h.counters.stopMacosDnd, 1)
  assert.equal(h.events.length, 2, '确定性降级同样写入 Web 队列')
})

test('F-12 Linux delivery: 瞬时超时仅本次回退 Web 队列，不锁死 activeChannel；确定性不可用才切 web', async () => {
  let result = { ok: false, timeout: true, error: 'timeout', backend: 'gdbus', code: null, unsupported: false }
  const delivered = []
  const backend = {
    validateLinuxAudioPath: () => false,
    async deliverLinuxNotification(req) { delivered.push(req); return result },
  }
  const h = createHarness('linux', backend)
  const r1 = await h.delivery.deliverLinuxFreedesktop(fmt())
  assert.equal(r1.degraded, true)
  assert.equal(r1.transient, true)
  assert.equal(r1.channel, 'linux-freedesktop')
  assert.equal(h.events.length, 1, '瞬时超时本次应回退 Web 队列')
  assert.equal(h.state.activeChannel, 'linux-freedesktop', '不得永久锁死为 web')
  assert.equal(h.state.activeChannelInfo.fallbackReason, null)
  assert.equal(h.counters.stopLinuxDnd, 0)
  assert.equal(h.counters.stopLinuxActionMonitor, 0)
  assert.ok(h.diagLines.some((l) => l.includes('linux delivery transient failure') && l.includes('timeout')))

  result = { ok: true, backend: 'gdbus', id: 1, code: 0 }
  const r2 = await h.delivery.deliverLinuxFreedesktop(fmt())
  assert.equal(r2.ok, true)
  assert.equal(r2.channel, 'linux-freedesktop')
  assert.equal(delivered.length, 2, '后续投递必须仍走原生通道并恢复成功')
  assert.equal(h.events.length, 1)

  result = { ok: false, unsupported: true, error: 'no-session-bus' }
  const r3 = await h.delivery.deliverLinuxFreedesktop(fmt())
  assert.equal(r3.degraded, true)
  assert.equal(r3.transient, undefined)
  assert.equal(h.state.activeChannel, 'web', '确定性不可用仍按原逻辑永久切 web')
  assert.equal(h.state.activeChannelInfo.fallbackReason, 'no-session-bus')
  assert.equal(h.counters.stopLinuxDnd, 1)
  assert.equal(h.counters.stopLinuxActionMonitor, 1)
  assert.equal(h.events.length, 2)
})

// ── F-11: Linux gdbus monitor initial spawn backoff retry ────────────────────

test('F-11 createLinuxActionMonitor: 首次 spawn 抛错后自动退避重试并恢复', async () => {
  let attempts = 0
  const children = []
  const logs = []
  const spawnFn = () => {
    attempts += 1
    if (attempts === 1) throw new Error('spawn EACCES')
    const child = makeFakeChild({ neverClose: true })
    children.push(child)
    return child
  }
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    restartDelayMs: 10,
    maxRestartDelayMs: 40,
    logger: (m) => logs.push(String(m)),
  })
  const first = mon.start()
  assert.equal(first.ok, false)
  assert.equal(first.started, false)
  assert.equal(first.reason, 'spawn-failed')
  assert.equal(first.retrying, true, '首次 spawn 失败应进入退避重试而非放弃')
  assert.equal(mon.status().running, false)
  assert.equal(mon.status().restarts, 1)
  assert.equal(mon.isRetrying(), true)
  assert.match(logs.join('\n'), /spawn failed/)

  assert.equal(await waitFor(() => children.length === 1 && mon.status().running, 800), true, '退避后应重试 spawn 成功')
  assert.equal(attempts, 2)
  assert.equal(mon.isRetrying(), false)
  assert.equal(mon.status().restarts, 1)

  mon.stop()
  assert.equal(mon.isRetrying(), false)
  assert.equal(mon.status().stopped, true)
  assert.equal(mon.status().running, false)
})

test('F-11 createLinuxActionMonitor: 退避重试定时器可被 stop() 干净取消', async () => {
  let attempts = 0
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn: () => {
      attempts += 1
      throw new Error('spawn EACCES')
    },
    restartDelayMs: 15,
  })
  const res = mon.start()
  assert.equal(res.retrying, true)
  assert.equal(mon.isRetrying(), true)
  mon.stop()
  assert.equal(mon.isRetrying(), false)
  await sleep(60)
  assert.equal(attempts, 1, 'stop() 后不得再触发重试 spawn')
  assert.equal(mon.status().stopped, true)
  assert.equal(mon.status().running, false)
})

// ── F-11 index integration: keep retrying monitor, clean stop on dispose ─────

function makeCtx() {
  const routes = new Map()
  const disposers = []
  const ctx = {
    on() { return () => {} },
    effect(fn) {
      try {
        const d = fn()
        if (typeof d === 'function') disposers.push(d)
        return d || (() => {})
      } catch { return () => {} }
    },
    logger: { warn() {}, error() {}, info() {}, debug() {} },
    webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => {} } },
    connection: { requestRejection: () => undefined },
    waterfall: async (_n, _p, next) => (next ? next() : []),
    inject() {},
  }
  const dispose = () => {
    for (const d of disposers.splice(0).reverse()) {
      try { d() } catch { /* ignore */ }
    }
  }
  return { ctx, routes, dispose }
}

function callRoute(routes, pathName, method = 'GET', body) {
  const handler = routes.get(pathName)
  assert.ok(handler, 'route missing: ' + pathName)
  return new Promise((resolve, reject) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    let out = ''
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[String(k).toLowerCase()] = v },
      writeHead(code) { this.statusCode = code },
      end(chunk) {
        if (chunk !== undefined && chunk !== null) out += String(chunk)
        resolve({ status: this.statusCode, body: out, headers: this.headers })
      },
    }
    try {
      Promise.resolve(handler(req, res)).catch(reject)
    } catch (e) { reject(e); return }
    if (body !== undefined) {
      req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
    }
    req.emit('end')
  })
}

function makeLinuxMonitorHook(startResult) {
  const records = []
  const hook = {
    detectLinuxEnv() {
      return {
        hasSessionBus: true, backend: 'gdbus', audioBackend: 'none', dndSource: 'portal',
        desktop: 'GNOME', ttsBackend: 'none', pickerBackend: 'none', hasDisplay: true,
      }
    },
    async deliverLinuxNotification() { return { ok: true, backend: 'gdbus', id: 5, code: 0 } },
    createLinuxActionMonitor() {
      const rec = {
        startCalls: 0,
        stopCalls: 0,
        running: false,
        retrying: startResult.retrying === true,
        mon: null,
      }
      rec.mon = {
        start() { rec.startCalls += 1; return { ...startResult } },
        stop() { rec.stopCalls += 1; rec.running = false; rec.retrying = false },
        track() { return true },
        status() { return { running: rec.running, stopped: !rec.running } },
        isRetrying() { return rec.retrying },
      }
      records.push(rec)
      return rec.mon
    },
  }
  return { hook, records }
}

test('F-11 index: 首次 spawn 失败进入退避时保留 monitor 实例，dispose 时 stop 清理', async () => {
  const { hook, records } = makeLinuxMonitorHook({ ok: false, started: false, reason: 'spawn-failed', retrying: true })
  const fx = makeCtx()
  try {
    mod.apply(fx.ctx, { platform: 'linux', linuxNotify: hook })
    await T.waitForStartupForTest()
    assert.equal(records.length, 1, '应创建一个 monitor 实例')
    assert.equal(records[0].startCalls, 1)
    assert.equal(records[0].stopCalls, 0, '首次 spawn 失败退避中不得立刻 stop 丢弃')

    // 配置保存会触发 syncActionWatcher → syncLinuxActionMonitor：不得丢弃仍在重试的实例或重建新实例
    const cfg1 = await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { clickEnabled: true })
    assert.equal(cfg1.status, 200, 'config POST 应成功: ' + cfg1.body)
    assert.equal(records.length, 1)
    assert.equal(records[0].stopCalls, 0)
    assert.equal(records[0].startCalls, 1)

    // 模拟重试成功恢复运行：sync 应直接复用，不 stop/重建
    records[0].running = true
    records[0].retrying = false
    const cfg2 = await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { clickEnabled: true })
    assert.equal(cfg2.status, 200, 'config POST 应成功: ' + cfg2.body)
    assert.equal(records[0].stopCalls, 0)
    assert.equal(records.length, 1)
  } finally {
    fx.dispose()
  }
  assert.equal(records[0].stopCalls >= 1, true, 'dispose 必须 stop 清理重试定时器')
})

test('F-11 index: 确定性 start 失败（非 retrying）仍立即 stop 丢弃', async () => {
  const { hook, records } = makeLinuxMonitorHook({ ok: false, started: false, reason: 'no-gdbus' })
  const fx = makeCtx()
  try {
    mod.apply(fx.ctx, { platform: 'linux', linuxNotify: hook })
    await T.waitForStartupForTest()
    assert.equal(records.length, 1)
    assert.equal(records[0].stopCalls >= 1, true, '非退避失败应立刻 stop 丢弃')
  } finally {
    fx.dispose()
  }
})
