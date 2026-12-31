// origin: lead/deepseek-v4.1-flash | 2026-12-25T14:05:00+08:00 | Unit tests for linux-notify.js (Freedesktop backend, pure mocks, cross-OS)

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import {
  detectLinuxEnv,
  formatGVariantString,
  validateLinuxAudioPath,
  deliverLinuxNotification,
  playLinuxAudio,
  speakLinuxText,
  pickLinuxAudioFile,
  parseActionInvokedSignal,
  parseNotificationClosedSignal,
  createLinuxActionMonitor,
  probeLinuxDnd,
  probeLinuxCapabilities,
  previewLinuxSound,
  listLinuxVoices,
  takeLinuxNotificationAction,
  pruneLinuxNotificationActions,
  pendingLinuxActionCount,
  resetLinuxNotifyState,
} from '../linux-notify.js'

// ---------------------------------------------------------------- helpers

const BUS_ENV = {
  PATH: '/usr/bin:/bin',
  DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
  XDG_CURRENT_DESKTOP: 'GNOME',
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const flush = () => new Promise((resolve) => setImmediate(resolve))

function makeChild({ stdout = '', stderr = '', code = 0, neverClose = false, emitError = null } = {}) {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.killed = false
  child.killSignal = null
  child.killSignals = []
  child.kill = (signal) => {
    child.killed = true
    child.killSignal = signal || null
    child.killSignals.push(signal || null)
    if (!neverClose) {
      queueMicrotask(() => child.emit('close', null, signal || null))
    }
    return true
  }

  if (emitError) {
    setImmediate(() => child.emit('error', emitError))
    return child
  }

  if (!neverClose) {
    setImmediate(() => {
      if (stdout) child.stdout.write(stdout)
      if (stderr) child.stderr.write(stderr)
      child.stdout.end()
      child.stderr.end()
      setImmediate(() => child.emit('close', code, null))
    })
  }
  return child
}

function whichSet(names) {
  const set = new Set(names)
  const fn = (name) => (set.has(name) ? `/usr/bin/${name}` : null)
  fn.calls = []
  return new Proxy(fn, {
    apply(target, thisArg, args) {
      fn.calls.push(args[0])
      return target(...args)
    },
  })
}

async function waitFor(predicate, timeoutMs = 500) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await sleep(5)
  }
  return Boolean(predicate())
}

const MONITOR_ENV_OPTS = {
  env: BUS_ENV,
  whichFn: whichSet(['gdbus']),
  fsExistsFn: (p) => p === '/run/user/1000/bus',
  getuidFn: () => 1000,
}

const actionLine = (id, key = 'default') =>
  `/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 ${id}, '${key}')\n`
const closedLine = (id, reason = 2) =>
  `/org/freedesktop/Notifications: org.freedesktop.Notifications.NotificationClosed (uint32 ${id}, uint32 ${reason})\n`

function makeSpawn(responder) {
  const calls = []
  const spawnFn = (cmd, args, options) => {
    const call = { cmd, args, options }
    calls.push(call)
    const out = typeof responder === 'function' ? responder(call, calls.length) : responder
    return out instanceof EventEmitter || (out && typeof out.on === 'function') ? out : makeChild(out)
  }
  return { spawnFn, calls }
}

test.beforeEach(() => {
  resetLinuxNotifyState()
})

// ---------------------------------------------------------------- formatGVariantString

test('formatGVariantString: empty and plain strings become quoted literals', () => {
  assert.equal(formatGVariantString(''), '""')
  assert.equal(formatGVariantString('hello'), '"hello"')
  assert.equal(formatGVariantString('123'), '"123"')
  assert.equal(formatGVariantString(null), '""')
  assert.equal(formatGVariantString(undefined), '""')
  assert.equal(formatGVariantString(42), '"42"')
})

test('formatGVariantString: escapes quotes, backslashes, newlines, CR and tabs', () => {
  assert.equal(formatGVariantString('a"b\\c'), '"a\\"b\\\\c"')
  assert.equal(formatGVariantString('a\nb\tc\rd'), '"a\\nb\\tc\\rd"')
  assert.equal(formatGVariantString('"'), '"\\""')
})

test('formatGVariantString: preserves CJK/JA/KO/RU/zh-TW UTF-8 content', () => {
  const s = '中文 日本語 한국어 Русский 繁體中文'
  assert.equal(formatGVariantString(s), `"${s}"`)
})

test('formatGVariantString: keeps shell metacharacters inert inside quotes', () => {
  assert.equal(formatGVariantString('$(rm -rf /)'), '"$(rm -rf /)"')
  assert.equal(formatGVariantString('`id`; echo $HOME'), '"`id`; echo $HOME"')
  assert.equal(formatGVariantString('a|b&c>d<e;f'), '"a|b&c>d<e;f"')
})

test('formatGVariantString: strips NUL and non-tab/newline ASCII control chars', () => {
  const dirty = 'a\x00b\x01c\x07d\x08e\x0bf\x0cg\x0eh\x1fi\x7fj'
  assert.equal(formatGVariantString(dirty), '"abcdefghij"')
  // tab / newline / CR are kept (escaped, not dropped)
  assert.equal(formatGVariantString('x\ty\nz\rw'), '"x\\ty\\nz\\rw"')
})

// ---------------------------------------------------------------- detectLinuxEnv

test('detectLinuxEnv: DBUS_SESSION_BUS_ADDRESS present + all binaries', () => {
  const whichFn = whichSet(['gdbus', 'notify-send', 'pw-play', 'paplay', 'gsettings', 'dunstctl'])
  const info = detectLinuxEnv({ env: BUS_ENV, whichFn, fsExistsFn: (p) => p === '/run/user/1000/bus', getuidFn: () => 1000 })
  assert.equal(info.hasSessionBus, true)
  assert.equal(info.busAddress, BUS_ENV.DBUS_SESSION_BUS_ADDRESS)
  assert.equal(info.backend, 'gdbus')
  assert.equal(info.audioBackend, 'pw-play')
  assert.equal(info.dndSource, 'gsettings')
  assert.equal(info.desktop, 'GNOME')
})

test('detectLinuxEnv: falls back to /run/user/<uid>/bus when env address missing', () => {
  const whichFn = whichSet(['notify-send', 'paplay', 'dunstctl'])
  const info = detectLinuxEnv({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'i3' },
    whichFn,
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
  })
  assert.equal(info.hasSessionBus, true)
  assert.equal(info.busAddress, 'unix:path=/run/user/1000/bus')
  assert.equal(info.backend, 'notify-send')
  assert.equal(info.audioBackend, 'paplay')
  assert.equal(info.dndSource, 'dunstctl')
})

test('detectLinuxEnv: /run/user uid lookup uses getuidFn result', () => {
  const info = detectLinuxEnv({
    env: {},
    whichFn: whichSet([]),
    fsExistsFn: (p) => p === '/run/user/4242/bus',
    getuidFn: () => 4242,
  })
  assert.equal(info.hasSessionBus, true)
  assert.match(info.busAddress, /\/run\/user\/4242\/bus/)
})

test('detectLinuxEnv: headless no bus / no binaries', () => {
  const info = detectLinuxEnv({
    env: {},
    whichFn: whichSet([]),
    fsExistsFn: () => false,
    getuidFn: () => 1000,
  })
  assert.equal(info.hasSessionBus, false)
  assert.equal(info.busAddress, '')
  assert.equal(info.backend, 'none')
  assert.equal(info.audioBackend, 'none')
  assert.equal(info.dndSource, 'none')
  assert.equal(info.desktop, '')
})

test('detectLinuxEnv: gdbus takes priority over notify-send; notify-send alone works', () => {
  const both = detectLinuxEnv({
    env: BUS_ENV,
    whichFn: whichSet(['notify-send', 'gdbus']),
    fsExistsFn: () => false,
    getuidFn: () => 1000,
  })
  assert.equal(both.backend, 'gdbus')

  const notifyOnly = detectLinuxEnv({
    env: BUS_ENV,
    whichFn: whichSet(['notify-send']),
    fsExistsFn: () => false,
    getuidFn: () => 1000,
  })
  assert.equal(notifyOnly.backend, 'notify-send')
})

test('detectLinuxEnv: audio backend priority order', () => {
  const order = ['pw-play', 'paplay', 'ffplay', 'aplay', 'canberra-gtk-play']
  for (let i = 0; i < order.length; i++) {
    const info = detectLinuxEnv({
      env: BUS_ENV,
      whichFn: whichSet(order.slice(i)),
      fsExistsFn: () => false,
      getuidFn: () => 1000,
    })
    assert.equal(info.audioBackend, order[i], `expected ${order[i]}`)
  }
  const none = detectLinuxEnv({
    env: BUS_ENV,
    whichFn: whichSet(['some-other-player']),
    fsExistsFn: () => false,
    getuidFn: () => 1000,
  })
  assert.equal(none.audioBackend, 'none')
})

test('detectLinuxEnv: DND source priority and desktop filtering', () => {
  // GNOME desktop: gsettings wins over dunstctl/kde
  const gnome = detectLinuxEnv({
    env: { ...BUS_ENV, XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' },
    whichFn: whichSet(['gsettings', 'dunstctl', 'gdbus']),
    fsExistsFn: () => false,
    getuidFn: () => 1,
  })
  assert.equal(gnome.dndSource, 'gsettings')

  // Cinnamon must NEVER be grouped as GNOME (distinct DND source and schema)
  for (const d of ['Cinnamon', 'X-Cinnamon', 'cinnamon']) {
    const info = detectLinuxEnv({
      env: { ...BUS_ENV, XDG_CURRENT_DESKTOP: d },
      whichFn: whichSet(['gsettings']),
      fsExistsFn: () => false,
      getuidFn: () => 1,
    })
    assert.equal(info.dndSource, 'cinnamon-gsettings')
  }

  // Unity stays in the GNOME-like gsettings group
  const unity = detectLinuxEnv({
    env: { ...BUS_ENV, XDG_CURRENT_DESKTOP: 'Unity' },
    whichFn: whichSet(['gsettings']),
    fsExistsFn: () => false,
    getuidFn: () => 1,
  })
  assert.equal(unity.dndSource, 'gsettings')

  // GNOME but no gsettings: next in line dunstctl
  const gnomeNoGs = detectLinuxEnv({
    env: { ...BUS_ENV, XDG_CURRENT_DESKTOP: 'GNOME' },
    whichFn: whichSet(['dunstctl', 'gdbus']),
    fsExistsFn: () => false,
    getuidFn: () => 1,
  })
  assert.equal(gnomeNoGs.dndSource, 'dunstctl')

  // Non-GNOME desktop must NOT pick gsettings even if present
  const kdedesktop = detectLinuxEnv({
    env: { ...BUS_ENV, XDG_CURRENT_DESKTOP: 'KDE' },
    whichFn: whichSet(['gsettings', 'gdbus']),
    fsExistsFn: () => false,
    getuidFn: () => 1,
  })
  assert.equal(kdedesktop.dndSource, 'kde-gdbus')

  // Only gdbus -> kde-gdbus; nothing -> none
  const kde = detectLinuxEnv({
    env: { ...BUS_ENV, XDG_CURRENT_DESKTOP: 'KDE' },
    whichFn: whichSet(['gdbus']),
    fsExistsFn: () => false,
    getuidFn: () => 1,
  })
  assert.equal(kde.dndSource, 'kde-gdbus')

  const none = detectLinuxEnv({
    env: { PATH: '/bin' },
    whichFn: whichSet([]),
    fsExistsFn: () => false,
    getuidFn: () => 1,
  })
  assert.equal(none.dndSource, 'none')
})

test('detectLinuxEnv: desktop falls back to DESKTOP_SESSION', () => {
  const info = detectLinuxEnv({
    env: { DESKTOP_SESSION: 'gnome' },
    whichFn: whichSet(['gsettings']),
    fsExistsFn: () => false,
    getuidFn: () => 1,
  })
  assert.equal(info.desktop, 'gnome')
  assert.equal(info.dndSource, 'gsettings')
})

test('detectLinuxEnv: never throws when probes throw', () => {
  const info = detectLinuxEnv({
    env: {
      get DBUS_SESSION_BUS_ADDRESS() {
        throw new Error('boom')
      },
    },
    whichFn: () => {
      throw new Error('which-boom')
    },
    fsExistsFn: () => {
      throw new Error('fs-boom')
    },
    getuidFn: () => {
      throw new Error('uid-boom')
    },
  })
  assert.equal(info.hasSessionBus, false)
  assert.equal(info.backend, 'none')
  assert.equal(info.audioBackend, 'none')
  assert.equal(info.dndSource, 'none')
})

// ---------------------------------------------------------------- deliverLinuxNotification

test('deliverLinuxNotification: NO_TOAST=1 short-circuits without spawning', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '(uint32 1,)' })
  const res = await deliverLinuxNotification({
    title: 'x',
    env: { DSH_NOTIFICATION_NO_TOAST: '1' },
    spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.deepEqual(res, {
    ok: true,
    backend: 'no-toast',
    id: null,
    code: 0,
    stderrTail: '',
    error: '',
    timeout: false,
    unsupported: false,
  })
  assert.equal(calls.length, 0)
})

test('deliverLinuxNotification: headless no bus returns unsupported cleanly', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '' })
  const res = await deliverLinuxNotification({
    title: 'x',
    body: 'y',
    env: {},
    spawnFn,
    whichFn: whichSet(['gdbus']),
    fsExistsFn: () => false,
    getuidFn: () => 1000,
  })
  assert.deepEqual(res, {
    ok: false,
    backend: 'none',
    id: null,
    code: null,
    stderrTail: '',
    error: 'no-session-bus',
    timeout: false,
    unsupported: true,
  })
  assert.equal(calls.length, 0)
})

test('deliverLinuxNotification: bus present but no backend returns no-backend unsupported', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '' })
  const res = await deliverLinuxNotification({
    title: 'x',
    env: BUS_ENV,
    spawnFn,
    whichFn: whichSet([]),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
  })
  assert.equal(res.ok, false)
  assert.equal(res.backend, 'none')
  assert.equal(res.error, 'no-backend')
  assert.equal(res.unsupported, true)
  assert.equal(calls.length, 0)
})

test('deliverLinuxNotification: gdbus argv shape, body combine, id extraction', async () => {
  const env = { ...BUS_ENV }
  const { spawnFn, calls } = makeSpawn({ stdout: '(uint32 42,)\n', code: 0 })
  const res = await deliverLinuxNotification({
    title: 'Hello',
    subtitle: 'Sub',
    body: 'Body line',
    kind: 'success',
    sticky: false,
    env,
    spawnFn,
    whichFn: whichSet(['gdbus']),
    fsExistsFn: (p) => p === '/run/user/1000/bus' || existsSync(p),
  })
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'gdbus')
  assert.equal(res.id, 42)
  assert.equal(res.code, 0)
  assert.equal(res.timeout, false)
  assert.equal(res.unsupported, false)

  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(call.cmd, 'gdbus')
  assert.equal(call.options.shell, false)
  assert.equal(call.options.env, env)
  const assetUrl = new URL('../assets/icon-transparent.png', import.meta.url)
  const expectedIcon = existsSync(fileURLToPath(assetUrl))
    ? fileURLToPath(assetUrl)
    : 'dialog-information'
  assert.deepEqual(call.args, [
    'call',
    '--session',
    '--dest',
    'org.freedesktop.Notifications',
    '--object-path',
    '/org/freedesktop/Notifications',
    '--method',
    'org.freedesktop.Notifications.Notify',
    '--',
    '"DeepSeek Harness"',
    '0',
    formatGVariantString(expectedIcon),
    '"Hello"',
    '"Sub\\nBody line"',
    '[]',
    "{'urgency': <byte 1>, 'category': <'presence.online'>, 'desktop-entry': <'dsh'>}",
    '-1',
  ])
})

test('deliverLinuxNotification: urgency mapping approval/error=2, others=1', async () => {
  const cases = [
    ['approval', 2],
    ['error', 2],
    ['needs-input', 1],
    ['success', 1],
    ['idle', 1],
    ['other', 1],
  ]
  for (const [kind, expected] of cases) {
    resetLinuxNotifyState()
    const { spawnFn, calls } = makeSpawn({ stdout: '(uint32 7,)' })
    const res = await deliverLinuxNotification({
      title: kind,
      body: 'b',
      kind,
      env: BUS_ENV,
      spawnFn,
      whichFn: whichSet(['gdbus']),
    })
    assert.equal(res.ok, true)
    assert.ok(calls[0].args[15].includes(`'urgency': <byte ${expected}>`))
  }
})

test('deliverLinuxNotification: sticky maps to expire-time 0 vs -1 and resident hint', async () => {
  const sticky = makeSpawn({ stdout: '(uint32 1,)' })
  await deliverLinuxNotification({
    title: 'a',
    sticky: true,
    env: BUS_ENV,
    spawnFn: sticky.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(sticky.calls[0].args[16], '0')
  assert.ok(sticky.calls[0].args[15].includes("'resident': <true>"))

  const normal = makeSpawn({ stdout: '(uint32 1,)' })
  await deliverLinuxNotification({
    title: 'a',
    sticky: false,
    env: BUS_ENV,
    spawnFn: normal.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(normal.calls[0].args[16], '-1')
  assert.equal(normal.calls[0].args[15].includes("'resident'"), false)
})

test('deliverLinuxNotification: gdbus string params are always quoted GVariant literals', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '(uint32 9,)' })
  const title = '$(rm -rf /) "q" `id`\nline2'
  const body = '中文 "x" \\ back'
  await deliverLinuxNotification({
    title,
    body,
    env: BUS_ENV,
    spawnFn,
    whichFn: whichSet(['gdbus']),
    appName: 'My "App"',
  })
  assert.equal(calls[0].args[9], formatGVariantString('My "App"'))
  assert.equal(calls[0].args[12], formatGVariantString(title))
  assert.equal(calls[0].args[13], formatGVariantString(body))
  assert.ok(calls[0].args[12].startsWith('"') && calls[0].args[12].endsWith('"'))
})

test('deliverLinuxNotification: replaces_id reused for same tag, reset clears state', async () => {
  let n = 40
  const { spawnFn, calls } = makeSpawn(() => {
    n += 1
    return { stdout: `(uint32 ${n},)` }
  })
  const base = { env: BUS_ENV, spawnFn, whichFn: whichSet(['gdbus']) }
  const r1 = await deliverLinuxNotification({ ...base, title: 'one', tag: 'same', group: 'g' })
  assert.equal(r1.id, 41)
  assert.equal(calls[0].args[10], '0')

  const r2 = await deliverLinuxNotification({ ...base, title: 'two', tag: 'same', group: 'g' })
  assert.equal(r2.id, 42)
  assert.equal(calls[1].args[10], '41')

  // different group -> separate key -> sends 0
  const r3 = await deliverLinuxNotification({ ...base, title: 'three', tag: 'same', group: 'h' })
  assert.equal(r3.id, 43)
  assert.equal(calls[2].args[10], '0')

  // different tag -> separate key -> sends 0
  const r4 = await deliverLinuxNotification({ ...base, title: 'four', tag: 'other', group: 'g' })
  assert.equal(r4.id, 44)
  assert.equal(calls[3].args[10], '0')

  // untagged notifications never coalesce
  await deliverLinuxNotification({ ...base, title: 'u1' })
  await deliverLinuxNotification({ ...base, title: 'u2' })
  assert.equal(calls[4].args[10], '0')
  assert.equal(calls[5].args[10], '0')

  resetLinuxNotifyState()
  await deliverLinuxNotification({ ...base, title: 'after-reset', tag: 'same', group: 'g' })
  assert.equal(calls[6].args[10], '0')
})

test('deliverLinuxNotification: uint32 0 response reuses 0 (no fake coalescing)', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '(uint32 0,)' })
  const base = { env: BUS_ENV, spawnFn, whichFn: whichSet(['gdbus']) }
  const r1 = await deliverLinuxNotification({ ...base, title: 'a', tag: 'zero' })
  assert.equal(r1.id, 0)
  await deliverLinuxNotification({ ...base, title: 'b', tag: 'zero' })
  assert.equal(calls[0].args[10], '0')
  assert.equal(calls[1].args[10], '0')
})

test('deliverLinuxNotification: LRU cap stays at 200 keys', async () => {
  let n = 0
  const { spawnFn, calls } = makeSpawn(() => {
    n += 1
    return { stdout: `(uint32 ${n},)` }
  })
  const base = { env: BUS_ENV, spawnFn, whichFn: whichSet(['gdbus']) }
  for (let i = 0; i < 201; i++) {
    await deliverLinuxNotification({ ...base, title: `t${i}`, tag: `tag-${i}`, group: 'lru' })
  }
  // 201 unique keys -> oldest (tag-0) evicted; tag-1 still retained (id 2)
  await deliverLinuxNotification({ ...base, title: 'again-1', tag: 'tag-1', group: 'lru' })
  assert.equal(calls[calls.length - 1].args[10], '2')

  // tag-0 was evicted, so it restarts at replaces_id 0
  await deliverLinuxNotification({ ...base, title: 'again-0', tag: 'tag-0', group: 'lru' })
  assert.equal(calls[calls.length - 1].args[10], '0')
})

test('deliverLinuxNotification: notify-send fallback uses -- flag guard', async () => {
  const env = { ...BUS_ENV }
  const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
  const res = await deliverLinuxNotification({
    title: '-v --help',
    body: '--body',
    kind: 'approval',
    sticky: true,
    env,
    spawnFn,
    whichFn: whichSet(['notify-send']),
  })
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'notify-send')
  assert.equal(res.id, null)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, 'notify-send')
  assert.equal(calls[0].options.shell, false)
  assert.deepEqual(calls[0].args, [
    '--app-name',
    'DeepSeek Harness',
    '--urgency',
    'critical',
    '--expire-time',
    '0',
    '--',
    '-v --help',
    '--body',
  ])
  const sep = calls[0].args.indexOf('--')
  assert.ok(sep > 0)
  assert.equal(calls[0].args[sep + 1], '-v --help')
  assert.equal(calls[0].args[sep + 2], '--body')
})

test('deliverLinuxNotification: notify-send non-sticky has no expire-time', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
  const res = await deliverLinuxNotification({
    title: '-t',
    body: 'b',
    kind: 'success',
    sticky: false,
    env: BUS_ENV,
    spawnFn,
    whichFn: whichSet(['notify-send']),
  })
  assert.equal(res.ok, true)
  assert.equal(calls[0].args.includes('--expire-time'), false)
  assert.equal(calls[0].args[calls[0].args.indexOf('--') + 1], '-t')
  assert.equal(calls[0].args[2], '--urgency')
  assert.equal(calls[0].args[3], 'normal')
})

test('deliverLinuxNotification: timeout kills child and returns timeout:true', async () => {
  let spawned = null
  const { spawnFn } = makeSpawn(() => {
    spawned = makeChild({ neverClose: true })
    return spawned
  })
  const res = await deliverLinuxNotification({
    title: 'hang',
    env: BUS_ENV,
    spawnFn,
    whichFn: whichSet(['gdbus']),
    timeoutMs: 40,
  })
  assert.equal(res.ok, false)
  assert.equal(res.timeout, true)
  assert.equal(res.error, 'timeout')
  assert.equal(res.backend, 'gdbus')
  assert.equal(spawned.killed, true)
  assert.equal(spawned.killSignal, 'SIGKILL')
})

test('deliverLinuxNotification: non-zero exit reports stderr and code', async () => {
  const { spawnFn } = makeSpawn({ stdout: '', stderr: 'dbus error boom', code: 3 })
  const res = await deliverLinuxNotification({
    title: 'x',
    env: BUS_ENV,
    spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(res.ok, false)
  assert.equal(res.code, 3)
  assert.equal(res.timeout, false)
  assert.match(res.error, /dbus error boom/)
})

test('deliverLinuxNotification: stderr tail capped at 16 KB', async () => {
  const big = 'A'.repeat(20000) + 'TAIL'
  const { spawnFn } = makeSpawn({ stdout: '', stderr: big, code: 1 })
  const res = await deliverLinuxNotification({
    title: 'x',
    env: BUS_ENV,
    spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(res.ok, false)
  assert.ok(Buffer.byteLength(res.stderrTail, 'utf8') <= 16384)
  assert.ok(res.stderrTail.endsWith('TAIL'))
})

test('deliverLinuxNotification: spawn throw and child error are returned not thrown', async () => {
  const throwing = await deliverLinuxNotification({
    title: 'x',
    env: BUS_ENV,
    spawnFn: () => {
      throw new Error('ENOENT gdbus')
    },
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(throwing.ok, false)
  assert.match(throwing.error, /ENOENT/)

  const errChild = await deliverLinuxNotification({
    title: 'x',
    env: BUS_ENV,
    spawnFn: () => makeChild({ emitError: new Error('spawn EACCES') }),
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(errChild.ok, false)
  assert.equal(errChild.timeout, false)
  assert.match(errChild.error, /EACCES/)
})

// ---------------------------------------------------------------- validateLinuxAudioPath

test('validateLinuxAudioPath: accepts valid absolute POSIX audio paths', () => {
  assert.equal(validateLinuxAudioPath('/home/user/sound.wav'), true)
  assert.equal(validateLinuxAudioPath('/tmp/ding.MP3'), true)
  assert.equal(validateLinuxAudioPath('/a/b/c.ogg'), true)
  assert.equal(validateLinuxAudioPath('/a/b/c.wma'), true)
  assert.equal(validateLinuxAudioPath('/a/b/c.WMA'), true)
  assert.equal(validateLinuxAudioPath('/a/b/c.flac'), true)
  assert.equal(validateLinuxAudioPath('/a/b/c.m4a'), true)
  assert.equal(validateLinuxAudioPath('/a/b/c.aac'), true)
  assert.equal(validateLinuxAudioPath('/a/b/c.opus'), true)
  assert.equal(validateLinuxAudioPath('/tmp/a..b.wav'), true)
})

test('validateLinuxAudioPath: rejects traversal, Windows, URL, control, bad ext, length', () => {
  assert.equal(validateLinuxAudioPath('/tmp/../etc/passwd.wav'), false)
  assert.equal(validateLinuxAudioPath('/../../a.wav'), false)
  assert.equal(validateLinuxAudioPath('C:\\Users\\me\\a.wav'), false)
  assert.equal(validateLinuxAudioPath('C:/Users/me/a.wav'), false)
  assert.equal(validateLinuxAudioPath('relative/a.wav'), false)
  assert.equal(validateLinuxAudioPath(''), false)
  assert.equal(validateLinuxAudioPath(null), false)
  assert.equal(validateLinuxAudioPath(123), false)
  assert.equal(validateLinuxAudioPath('/tmp/a.txt'), false)
  assert.equal(validateLinuxAudioPath('/a/b/c.oga'), false)
  assert.equal(validateLinuxAudioPath('/tmp/a.wav.exe'), false)
  assert.equal(validateLinuxAudioPath('file:///tmp/a.wav'), false)
  assert.equal(validateLinuxAudioPath('/tmp/a\x00.wav'), false)
  assert.equal(validateLinuxAudioPath('/tmp/a\n.wav'), false)
  assert.equal(validateLinuxAudioPath('/' + 'a'.repeat(4096) + '.wav'), false)
})

// ---------------------------------------------------------------- playLinuxAudio

test('playLinuxAudio: invalid path rejected without spawning', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '' })
  for (const bad of ['/tmp/../a.wav', 'C:\\a.wav', 'a.wav', '/tmp/a.txt']) {
    const res = await playLinuxAudio({
      audioFile: bad,
      env: {},
      spawnFn,
      whichFn: whichSet(['pw-play']),
      statFn: () => ({ size: 10 }),
    })
    assert.deepEqual(res, {
      ok: false,
      backend: 'none',
      code: null,
      error: 'invalid-audio-path',
      timeout: false,
    })
  }
  assert.equal(calls.length, 0)
})

test('playLinuxAudio: missing file and >25MB rejected without spawning', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '' })
  const missing = await playLinuxAudio({
    audioFile: '/tmp/a.wav',
    env: {},
    spawnFn,
    whichFn: whichSet(['pw-play']),
    statFn: () => {
      throw new Error('ENOENT')
    },
  })
  assert.equal(missing.ok, false)
  assert.equal(missing.error, 'missing-audio-file')

  const nullStat = await playLinuxAudio({
    audioFile: '/tmp/a.wav',
    env: {},
    spawnFn,
    whichFn: whichSet(['pw-play']),
    statFn: () => null,
  })
  assert.equal(nullStat.error, 'missing-audio-file')

  const tooBig = await playLinuxAudio({
    audioFile: '/tmp/a.wav',
    env: {},
    spawnFn,
    whichFn: whichSet(['pw-play']),
    statFn: () => ({ size: 25 * 1024 * 1024 + 1 }),
  })
  assert.equal(tooBig.ok, false)
  assert.equal(tooBig.error, 'audio-file-too-large')
  assert.equal(calls.length, 0)
})

test('playLinuxAudio: soundVolume 0 is muted and does not spawn', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '' })
  const res = await playLinuxAudio({
    audioFile: '/tmp/a.wav',
    soundVolume: 0,
    env: {},
    spawnFn,
    whichFn: whichSet(['pw-play']),
    statFn: () => ({ size: 10 }),
  })
  assert.deepEqual(res, { ok: true, backend: 'muted', code: 0, error: '', timeout: false })
  assert.equal(calls.length, 0)
})

test('playLinuxAudio: negative volume clamps to 0 and mutes', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '' })
  const res = await playLinuxAudio({
    audioFile: '/tmp/a.wav',
    soundVolume: -20,
    env: {},
    spawnFn,
    whichFn: whichSet(['pw-play']),
    statFn: () => ({ size: 10 }),
  })
  assert.equal(res.backend, 'muted')
  assert.equal(calls.length, 0)
})

test('playLinuxAudio: pw-play volume scaling + clamp >100', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
  const res = await playLinuxAudio({
    audioFile: '/music/song.ogg',
    soundVolume: 50,
    env: {},
    spawnFn,
    whichFn: whichSet(['pw-play']),
    statFn: () => ({ size: 10 }),
  })
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'pw-play')
  assert.equal(calls[0].cmd, 'pw-play')
  assert.equal(calls[0].options.shell, false)
  assert.deepEqual(calls[0].args, ['--volume', '0.50', '--', '/music/song.ogg'])

  await playLinuxAudio({
    audioFile: '/music/song.ogg',
    soundVolume: 150,
    env: {},
    spawnFn,
    whichFn: whichSet(['pw-play']),
    statFn: () => ({ size: 10 }),
  })
  assert.deepEqual(calls[1].args, ['--volume', '1.00', '--', '/music/song.ogg'])
})

test('playLinuxAudio: paplay volume scaling (0..65536)', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
  for (const [vol, expected] of [
    [50, '32768'],
    [100, '65536'],
    [25, '16384'],
  ]) {
    resetLinuxNotifyState()
    const res = await playLinuxAudio({
      audioFile: '/music/song.ogg',
      soundVolume: vol,
      env: {},
      spawnFn,
      whichFn: whichSet(['paplay']),
      statFn: () => ({ size: 10 }),
    })
    assert.equal(res.ok, true)
    assert.equal(res.backend, 'paplay')
    const last = calls[calls.length - 1]
    assert.deepEqual(last.args, ['--volume', expected, '--', '/music/song.ogg'])
  }
})

test('playLinuxAudio: ffplay volume + args', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
  const res = await playLinuxAudio({
    audioFile: '/music/song.flac',
    soundVolume: 50.4,
    env: {},
    spawnFn,
    whichFn: whichSet(['ffplay']),
    statFn: () => ({ size: 10 }),
  })
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'ffplay')
  assert.deepEqual(calls[0].args, [
    '-nodisp',
    '-autoexit',
    '-loglevel',
    'error',
    '-volume',
    '50',
    '--',
    '/music/song.flac',
  ])
})

test('playLinuxAudio: aplay only accepts .wav', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
  const ok = await playLinuxAudio({
    audioFile: '/music/song.WAV',
    soundVolume: 80,
    env: {},
    spawnFn,
    whichFn: whichSet(['aplay']),
    statFn: () => ({ size: 10 }),
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.backend, 'aplay')
  assert.deepEqual(calls[0].args, ['-q', '--', '/music/song.WAV'])

  const mp3 = await playLinuxAudio({
    audioFile: '/music/song.mp3',
    soundVolume: 80,
    env: {},
    spawnFn,
    whichFn: whichSet(['aplay']),
    statFn: () => ({ size: 10 }),
  })
  assert.equal(mp3.ok, false)
  assert.equal(mp3.backend, 'aplay')
  assert.equal(mp3.error, 'unsupported-format-for-aplay')
  assert.equal(calls.length, 1)
})

test('playLinuxAudio: canberra-gtk-play args', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
  const res = await playLinuxAudio({
    audioFile: '/music/ding.ogg',
    env: {},
    spawnFn,
    whichFn: whichSet(['canberra-gtk-play']),
    statFn: () => ({ size: 10 }),
  })
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'canberra-gtk-play')
  assert.deepEqual(calls[0].args, ['--file', '/music/ding.ogg'])
})

test('playLinuxAudio: no audio backend fails cleanly', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '' })
  const res = await playLinuxAudio({
    audioFile: '/tmp/a.wav',
    env: {},
    spawnFn,
    whichFn: whichSet([]),
    statFn: () => ({ size: 10 }),
  })
  assert.equal(res.ok, false)
  assert.equal(res.error, 'no-audio-backend')
  assert.equal(calls.length, 0)
})

test('playLinuxAudio: timeout kills child', async () => {
  let spawned = null
  const { spawnFn } = makeSpawn(() => {
    spawned = makeChild({ neverClose: true })
    return spawned
  })
  const res = await playLinuxAudio({
    audioFile: '/tmp/a.wav',
    env: {},
    spawnFn,
    whichFn: whichSet(['pw-play']),
    statFn: () => ({ size: 10 }),
    timeoutMs: 40,
  })
  assert.equal(res.ok, false)
  assert.equal(res.timeout, true)
  assert.equal(res.backend, 'pw-play')
  assert.equal(spawned.killed, true)
})

test('playLinuxAudio: non-zero exit reported not thrown', async () => {
  const { spawnFn } = makeSpawn({ stdout: '', stderr: 'no audio device', code: 1 })
  const res = await playLinuxAudio({
    audioFile: '/tmp/a.wav',
    env: {},
    spawnFn,
    whichFn: whichSet(['pw-play']),
    statFn: () => ({ size: 10 }),
  })
  assert.equal(res.ok, false)
  assert.equal(res.code, 1)
  assert.match(res.error, /no audio device/)
})

// ---------------------------------------------------------------- probeLinuxDnd

test('probeLinuxDnd: GNOME gsettings show-banners false -> active:true', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: 'false\n', code: 0 })
  const res = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'GNOME' },
    spawnFn,
    whichFn: whichSet(['gsettings']),
  })
  assert.equal(res.ok, true)
  assert.equal(res.active, true)
  assert.equal(res.source, 'gsettings')
  assert.equal(res.error, null)
  assert.equal(typeof res.at, 'number')
  assert.equal(calls[0].cmd, 'gsettings')
  assert.equal(calls[0].options.shell, false)
  assert.deepEqual(calls[0].args, ['get', 'org.gnome.desktop.notifications', 'show-banners'])
})

test('probeLinuxDnd: GNOME gsettings show-banners true -> active:false', async () => {
  const { spawnFn } = makeSpawn({ stdout: 'true\n', code: 0 })
  const res = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'GNOME' },
    spawnFn,
    whichFn: whichSet(['gsettings']),
  })
  assert.equal(res.ok, true)
  assert.equal(res.active, false)
  assert.equal(res.source, 'gsettings')
  assert.equal(res.error, null)
})

test('probeLinuxDnd: dunstctl is-paused true/false', async () => {
  const active = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'i3' },
    spawnFn: makeSpawn({ stdout: 'true\n', code: 0 }).spawnFn,
    whichFn: whichSet(['dunstctl']),
  })
  assert.equal(active.ok, true)
  assert.equal(active.active, true)
  assert.equal(active.source, 'dunstctl')

  const { spawnFn, calls } = makeSpawn({ stdout: 'false\n', code: 0 })
  const inactive = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'i3' },
    spawnFn,
    whichFn: whichSet(['dunstctl']),
  })
  assert.equal(inactive.ok, true)
  assert.equal(inactive.active, false)
  assert.equal(inactive.source, 'dunstctl')
  assert.deepEqual(calls[0].args, ['is-paused'])
})

test('probeLinuxDnd: KDE gdbus Inhibited true/false', async () => {
  const activeRun = makeSpawn({ stdout: '(<true>,)\n', code: 0 })
  const active = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'KDE' },
    spawnFn: activeRun.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(active.ok, true)
  assert.equal(active.active, true)
  assert.equal(active.source, 'kde-gdbus')
  assert.equal(activeRun.calls[0].cmd, 'gdbus')
  assert.deepEqual(activeRun.calls[0].args, [
    'call',
    '--session',
    '--dest',
    'org.freedesktop.Notifications',
    '--object-path',
    '/org/freedesktop/Notifications',
    '--method',
    'org.freedesktop.DBus.Properties.Get',
    'org.freedesktop.Notifications',
    'Inhibited',
  ])

  const inactive = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'KDE' },
    spawnFn: makeSpawn({ stdout: '(false,)\n', code: 0 }).spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(inactive.ok, true)
  assert.equal(inactive.active, false)
  assert.equal(inactive.source, 'kde-gdbus')
})

test('probeLinuxDnd: timeout fails open with ok:false, active:null', async () => {
  const res = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'GNOME' },
    spawnFn: () => makeChild({ neverClose: true }),
    whichFn: whichSet(['gsettings']),
    timeoutMs: 40,
  })
  assert.equal(res.ok, false)
  assert.equal(res.active, null)
  assert.equal(res.source, 'gsettings')
  assert.equal(res.error, 'timeout')
})

test('probeLinuxDnd: missing binary fails open', async () => {
  const res = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'GNOME' },
    spawnFn: makeSpawn({ stdout: '' }).spawnFn,
    whichFn: whichSet([]),
  })
  assert.equal(res.ok, false)
  assert.equal(res.active, null)
  assert.equal(res.source, 'none')
  assert.ok(typeof res.error === 'string' && res.error.length > 0)
})

test('probeLinuxDnd: non-zero exit and unparseable output fail open', async () => {
  const exitErr = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'GNOME' },
    spawnFn: makeSpawn({ stdout: '', stderr: 'no schema', code: 1 }).spawnFn,
    whichFn: whichSet(['gsettings']),
  })
  assert.equal(exitErr.ok, false)
  assert.equal(exitErr.active, null)
  assert.equal(exitErr.source, 'gsettings')
  assert.match(exitErr.error, /no schema/)

  const weird = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'GNOME' },
    spawnFn: makeSpawn({ stdout: 'maybe\n', code: 0 }).spawnFn,
    whichFn: whichSet(['gsettings']),
  })
  assert.equal(weird.ok, false)
  assert.equal(weird.active, null)
  assert.equal(weird.error, 'unparseable-output')
})

test('probeLinuxDnd: spawn error fails open', async () => {
  const res = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'GNOME' },
    spawnFn: () => makeChild({ emitError: new Error('spawn ENOENT') }),
    whichFn: whichSet(['gsettings']),
  })
  assert.equal(res.ok, false)
  assert.equal(res.active, null)
  assert.match(res.error, /ENOENT/)
})

// ---------------------------------------------------------------- detectLinuxEnv L2 extensions

test('detectLinuxEnv: exposes ttsBackend, pickerBackend and hasDisplay', () => {
  const full = detectLinuxEnv({
    env: { ...BUS_ENV, DISPLAY: ':0' },
    whichFn: whichSet(['gdbus', 'spd-say', 'espeak-ng', 'espeak', 'zenity', 'kdialog']),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
  })
  assert.equal(full.ttsBackend, 'spd-say')
  assert.equal(full.pickerBackend, 'zenity')
  assert.equal(full.hasDisplay, true)
  // existing fields stay intact
  assert.equal(full.backend, 'gdbus')
  assert.equal(full.hasSessionBus, true)

  const second = detectLinuxEnv({
    env: { ...BUS_ENV, WAYLAND_DISPLAY: 'wayland-0' },
    whichFn: whichSet(['espeak-ng', 'espeak', 'kdialog']),
    fsExistsFn: () => false,
    getuidFn: () => 1000,
  })
  assert.equal(second.ttsBackend, 'espeak-ng')
  assert.equal(second.pickerBackend, 'kdialog')
  assert.equal(second.hasDisplay, true)

  const last = detectLinuxEnv({
    env: { ...BUS_ENV, DISPLAY: '' },
    whichFn: whichSet(['espeak']),
    fsExistsFn: () => false,
    getuidFn: () => 1000,
  })
  assert.equal(last.ttsBackend, 'espeak')
  assert.equal(last.pickerBackend, 'none')
  assert.equal(last.hasDisplay, false)

  const bare = detectLinuxEnv({
    env: {},
    whichFn: whichSet([]),
    fsExistsFn: () => false,
    getuidFn: () => 1,
  })
  assert.equal(bare.ttsBackend, 'none')
  assert.equal(bare.pickerBackend, 'none')
  assert.equal(bare.hasDisplay, false)
})

test('detectLinuxEnv: ttsBackend / pickerBackend priorities and display env edge cases', () => {
  for (const [bins, expectedTts] of [
    [['spd-say', 'espeak-ng', 'espeak'], 'spd-say'],
    [['espeak-ng', 'espeak'], 'espeak-ng'],
    [['espeak'], 'espeak'],
    [['espeak', 'spd-say'], 'spd-say'],
    [['other'], 'none'],
  ]) {
    const info = detectLinuxEnv({
      env: BUS_ENV,
      whichFn: whichSet(bins),
      fsExistsFn: () => false,
      getuidFn: () => 1,
    })
    assert.equal(info.ttsBackend, expectedTts, `bins=${bins.join(',')}`)
  }

  for (const [bins, expectedPicker] of [
    [['zenity', 'kdialog'], 'zenity'],
    [['kdialog'], 'kdialog'],
    [['kdialog', 'zenity'], 'zenity'],
    [['other'], 'none'],
  ]) {
    const info = detectLinuxEnv({
      env: BUS_ENV,
      whichFn: whichSet(bins),
      fsExistsFn: () => false,
      getuidFn: () => 1,
    })
    assert.equal(info.pickerBackend, expectedPicker, `bins=${bins.join(',')}`)
  }

  const waylandOnly = detectLinuxEnv({
    env: { WAYLAND_DISPLAY: 'wayland-1' },
    whichFn: whichSet([]),
    fsExistsFn: () => false,
    getuidFn: () => 1,
  })
  assert.equal(waylandOnly.hasDisplay, true)
  assert.equal(waylandOnly.hasSessionBus, false)
})

test('detectLinuxEnv: display probes never throw on hostile env getters', () => {
  const info = detectLinuxEnv({
    env: {
      get DISPLAY() {
        throw new Error('display-boom')
      },
      get WAYLAND_DISPLAY() {
        throw new Error('wayland-boom')
      },
    },
    whichFn: () => {
      throw new Error('which-boom')
    },
    fsExistsFn: () => {
      throw new Error('fs-boom')
    },
    getuidFn: () => {
      throw new Error('uid-boom')
    },
  })
  assert.equal(info.hasDisplay, false)
  assert.equal(info.ttsBackend, 'none')
  assert.equal(info.pickerBackend, 'none')
})

// ---------------------------------------------------------------- deliverLinuxNotification default action

test('deliverLinuxNotification: actions [] by default even when clickUrl is supplied', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '(uint32 5,)' })
  const res = await deliverLinuxNotification({
    title: 't',
    clickUrl: 'dsh://session/abc',
    env: BUS_ENV,
    spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(res.ok, true)
  assert.equal(calls[0].args[14], '[]')

  // includeDefaultAction must be strictly true
  const truthy = makeSpawn({ stdout: '(uint32 5,)' })
  await deliverLinuxNotification({
    title: 't',
    clickUrl: 'dsh://session/abc',
    includeDefaultAction: 'true',
    env: BUS_ENV,
    spawnFn: truthy.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(truthy.calls[0].args[14], '[]')
})

test('deliverLinuxNotification: includeDefaultAction + valid clickUrl adds default action', async () => {
  for (const clickUrl of [
    'dsh://session/abc',
    'dshnotify://open/123',
    'dsh://x',
    `dsh://${'a'.repeat(512)}`,
  ]) {
    const { spawnFn, calls } = makeSpawn({ stdout: '(uint32 6,)' })
    const res = await deliverLinuxNotification({
      title: 't',
      clickUrl,
      includeDefaultAction: true,
      env: BUS_ENV,
      spawnFn,
      whichFn: whichSet(['gdbus']),
    })
    assert.equal(res.ok, true)
    assert.equal(calls[0].args[14], "['default', 'Open']", `url=${clickUrl.slice(0, 40)}`)
  }
})

test('deliverLinuxNotification: invalid clickUrl or missing url keeps actions []', async () => {
  const invalid = [
    '',
    null,
    undefined,
    'http://example.com',
    'javascript:alert(1)',
    'dsh://',
    'dsh://has space',
    'dsh://has\ttab',
    'dsh://nul\x00byte',
    'dsh://newline\n',
    `dsh://${'b'.repeat(513)}`,
    123,
  ]
  for (const clickUrl of invalid) {
    const { spawnFn, calls } = makeSpawn({ stdout: '(uint32 2,)' })
    const res = await deliverLinuxNotification({
      title: 't',
      clickUrl,
      includeDefaultAction: true,
      env: BUS_ENV,
      spawnFn,
      whichFn: whichSet(['gdbus']),
    })
    assert.equal(res.ok, true)
    assert.equal(calls[0].args[14], '[]', `url=${JSON.stringify(clickUrl)?.slice(0, 40)}`)
  }
})

test('deliverLinuxNotification: notify-send ignores clickUrl/includeDefaultAction', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
  const res = await deliverLinuxNotification({
    title: 't',
    body: 'b',
    clickUrl: 'dsh://session/abc',
    includeDefaultAction: true,
    env: BUS_ENV,
    spawnFn,
    whichFn: whichSet(['notify-send']),
  })
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'notify-send')
  assert.deepEqual(calls[0].args, [
    '--app-name',
    'DeepSeek Harness',
    '--urgency',
    'normal',
    '--',
    't',
    'b',
  ])
})

// ---------------------------------------------------------------- speakLinuxText

test('speakLinuxText: missing backend returns unsupported without spawning', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '' })
  const res = await speakLinuxText({
    text: 'hello',
    env: {},
    spawnFn,
    whichFn: whichSet([]),
  })
  assert.deepEqual(res, {
    ok: false,
    unsupported: true,
    backend: 'none',
    error: 'linux-tts-unavailable',
  })
  assert.equal(calls.length, 0)
})

test('speakLinuxText: empty / control-only / nullish text skips without spawning', async () => {
  for (const text of ['', '   ', '\x00\x07\t\n\r', null, undefined, '\x01\x02\x1f\x7f']) {
    const { spawnFn, calls } = makeSpawn({ stdout: '' })
    const res = await speakLinuxText({
      text,
      env: {},
      spawnFn,
      whichFn: whichSet(['spd-say']),
    })
    assert.deepEqual(res, { ok: true, skipped: true, backend: 'none' })
    assert.equal(calls.length, 0)
  }
})

test('speakLinuxText: spd-say default args and shell:false', async () => {
  const env = { PATH: '/usr/bin' }
  const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
  const res = await speakLinuxText({
    text: 'Hello',
    env,
    spawnFn,
    whichFn: whichSet(['spd-say', 'espeak-ng', 'espeak']),
  })
  assert.deepEqual(res, { ok: true, backend: 'spd-say', code: 0, error: '' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, 'spd-say')
  assert.equal(calls[0].options.shell, false)
  assert.equal(calls[0].options.env, env)
  assert.deepEqual(calls[0].args, ['--wait', '--', 'Hello'])
})

test('speakLinuxText: spd-say lang allowlist and rate clamp', async () => {
  const run = async (opts) => {
    const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
    const res = await speakLinuxText({
      text: 'hi',
      env: {},
      spawnFn,
      whichFn: whichSet(['spd-say']),
      ...opts,
    })
    assert.equal(res.ok, true)
    return calls[0].args
  }

  assert.deepEqual(await run({ lang: 'en-US', rate: 25 }), [
    '--wait',
    '-l',
    'en-US',
    '-r',
    '25',
    '--',
    'hi',
  ])
  for (const [lang, expected] of [['en', 'en'], ['eng', 'eng'], ['zh-Hant', 'zh-TW'], ['pt-BR', 'pt-BR']]) {
    const args = await run({ lang })
    assert.equal(args[args.indexOf('-l') + 1], expected, `lang=${lang}`)
  }
  for (const lang of ['e', 'english', 'en_US', 'en-USA1', 'en-', '-US', 'en-US;rm -rf /']) {
    const args = await run({ lang })
    assert.equal(args.includes('-l'), false, `lang=${lang}`)
  }
  const fast = await run({ rate: 500 })
  assert.equal(fast[fast.indexOf('-r') + 1], '100')
  const slow = await run({ rate: -500 })
  assert.equal(slow[slow.indexOf('-r') + 1], '-100')
  assert.equal((await run({ rate: 'fast' })).includes('-r'), false)
  assert.equal((await run({ rate: 0 })).includes('-r'), false)
})

test('speakLinuxText: espeak-ng / espeak args, priority and lang/rate validation', async () => {
  const ng = makeSpawn({ stdout: '', code: 0 })
  const ngRes = await speakLinuxText({
    text: 'hello',
    lang: 'en-GB',
    rate: 200,
    env: {},
    spawnFn: ng.spawnFn,
    whichFn: whichSet(['espeak-ng', 'espeak']),
  })
  assert.deepEqual(ngRes, { ok: true, backend: 'espeak-ng', code: 0, error: '' })
  assert.equal(ng.calls[0].cmd, 'espeak-ng')
  assert.equal(ng.calls[0].options.shell, false)
  assert.deepEqual(ng.calls[0].args, ['-v', 'en-GB', '-s', '200', '--', 'hello'])

  const espeak = makeSpawn({ stdout: '', code: 0 })
  const fallback = await speakLinuxText({
    text: 'hello',
    lang: 'en_US',
    rate: 1000,
    env: {},
    spawnFn: espeak.spawnFn,
    whichFn: whichSet(['espeak']),
  })
  assert.deepEqual(fallback, { ok: true, backend: 'espeak', code: 0, error: '' })
  assert.equal(espeak.calls[0].cmd, 'espeak')
  assert.deepEqual(espeak.calls[0].args, ['-s', '360', '--', 'hello'])

  const slow = makeSpawn({ stdout: '', code: 0 })
  await speakLinuxText({
    text: 'hello',
    rate: 10,
    env: {},
    spawnFn: slow.spawnFn,
    whichFn: whichSet(['espeak-ng']),
  })
  assert.deepEqual(slow.calls[0].args, ['-s', '80', '--', 'hello'])

  const plain = makeSpawn({ stdout: '', code: 0 })
  await speakLinuxText({
    text: 'hello',
    env: {},
    spawnFn: plain.spawnFn,
    whichFn: whichSet(['espeak-ng']),
  })
  assert.deepEqual(plain.calls[0].args, ['--', 'hello'])
})

test('speakLinuxText: -- guard protects flag-like text', async () => {
  for (const text of ['-v', '--flag', '-r 100', '--', '-']) {
    for (const backend of ['spd-say', 'espeak-ng']) {
      const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
      const res = await speakLinuxText({
        text,
        env: {},
        spawnFn,
        whichFn: whichSet([backend]),
      })
      assert.equal(res.ok, true)
      const args = calls[0].args
      const sep = args.indexOf('--')
      assert.ok(sep >= 0 && sep === args.length - 2, `backend=${backend} text=${text}`)
      assert.equal(args[args.length - 1], text)
      assert.equal(args.slice(0, -1).filter((a) => a === '--').length, 1)
    }
  }
})

test('speakLinuxText: strips control chars, trims and caps text at 500 chars', async () => {
  const dirty = makeSpawn({ stdout: '', code: 0 })
  await speakLinuxText({
    text: '  a\x00b\x07c\n\td  ',
    env: {},
    spawnFn: dirty.spawnFn,
    whichFn: whichSet(['spd-say']),
  })
  assert.equal(dirty.calls[0].args[dirty.calls[0].args.length - 1], 'abcd')

  const cjk = makeSpawn({ stdout: '', code: 0 })
  await speakLinuxText({
    text: '  你好 世界  ',
    env: {},
    spawnFn: cjk.spawnFn,
    whichFn: whichSet(['spd-say']),
  })
  assert.equal(cjk.calls[0].args[cjk.calls[0].args.length - 1], '你好 世界')

  const long = makeSpawn({ stdout: '', code: 0 })
  await speakLinuxText({
    text: 'x'.repeat(700),
    env: {},
    spawnFn: long.spawnFn,
    whichFn: whichSet(['spd-say']),
  })
  const capped = long.calls[0].args[long.calls[0].args.length - 1]
  assert.equal(capped.length, 500)
  assert.equal(capped, 'x'.repeat(500))
})

test('speakLinuxText: timeout kills child and returns timeout error', async () => {
  let spawned = null
  const { spawnFn } = makeSpawn(() => {
    spawned = makeChild({ neverClose: true })
    return spawned
  })
  const res = await speakLinuxText({
    text: 'hang',
    env: {},
    spawnFn,
    whichFn: whichSet(['spd-say']),
    timeoutMs: 40,
  })
  assert.deepEqual(res, { ok: false, backend: 'spd-say', code: null, error: 'timeout' })
  assert.equal(spawned.killed, true)
  assert.equal(spawned.killSignal, 'SIGKILL')
})

test('speakLinuxText: non-zero exit and spawn errors never throw', async () => {
  const { spawnFn } = makeSpawn({ stdout: '', stderr: 'no speech-dispatcher', code: 2 })
  const failed = await speakLinuxText({
    text: 'hi',
    env: {},
    spawnFn,
    whichFn: whichSet(['spd-say']),
  })
  assert.deepEqual(failed, {
    ok: false,
    backend: 'spd-say',
    code: 2,
    error: 'no speech-dispatcher',
  })

  const silent = makeSpawn({ stdout: '', stderr: '', code: 127 })
  const exitOnly = await speakLinuxText({
    text: 'hi',
    env: {},
    spawnFn: silent.spawnFn,
    whichFn: whichSet(['espeak-ng']),
  })
  assert.equal(exitOnly.ok, false)
  assert.equal(exitOnly.error, 'exit-127')
  assert.equal(exitOnly.backend, 'espeak-ng')

  const thrown = await speakLinuxText({
    text: 'hi',
    env: {},
    spawnFn: () => {
      throw new Error('ENOENT spd-say')
    },
    whichFn: whichSet(['spd-say']),
  })
  assert.equal(thrown.ok, false)
  assert.match(thrown.error, /ENOENT/)

  const errChild = await speakLinuxText({
    text: 'hi',
    env: {},
    spawnFn: () => makeChild({ emitError: new Error('spawn EACCES') }),
    whichFn: whichSet(['spd-say']),
  })
  assert.equal(errChild.ok, false)
  assert.match(errChild.error, /EACCES/)
})

test('speakLinuxText: bad probe/env values fail safe without throwing', async () => {
  const res = await speakLinuxText({
    text: 'hi',
    env: new Proxy(
      {},
      {
        get() {
          throw new Error('env-boom')
        },
      },
    ),
    whichFn: () => {
      throw new Error('which-boom')
    },
  })
  assert.deepEqual(res, {
    ok: false,
    unsupported: true,
    backend: 'none',
    error: 'linux-tts-unavailable',
  })
})

// ---------------------------------------------------------------- pickLinuxAudioFile

test('pickLinuxAudioFile: headless env returns unsupported without spawning', async () => {
  for (const env of [{}, { DISPLAY: '', WAYLAND_DISPLAY: '' }]) {
    const { spawnFn, calls } = makeSpawn({ stdout: '/home/u/a.wav\n' })
    const res = await pickLinuxAudioFile({
      env,
      spawnFn,
      whichFn: whichSet(['zenity', 'kdialog']),
    })
    assert.deepEqual(res, {
      ok: false,
      unsupported: true,
      backend: 'none',
      error: 'linux-display-unavailable',
    })
    assert.equal(calls.length, 0)
  }
})

test('pickLinuxAudioFile: display present but no picker returns unsupported', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '' })
  const res = await pickLinuxAudioFile({
    env: { DISPLAY: ':0' },
    spawnFn,
    whichFn: whichSet(['spd-say']),
  })
  assert.deepEqual(res, {
    ok: false,
    unsupported: true,
    backend: 'none',
    error: 'linux-picker-unavailable',
  })
  assert.equal(calls.length, 0)
})

test('pickLinuxAudioFile: zenity success argv and result', async () => {
  const env = { DISPLAY: ':0', HOME: '/home/user' }
  const { spawnFn, calls } = makeSpawn({ stdout: '/home/user/ding.ogg\n', code: 0 })
  const res = await pickLinuxAudioFile({
    env,
    spawnFn,
    whichFn: whichSet(['zenity', 'kdialog']),
  })
  assert.deepEqual(res, {
    ok: true,
    cancelled: false,
    path: '/home/user/ding.ogg',
    backend: 'zenity',
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, 'zenity')
  assert.equal(calls[0].options.shell, false)
  assert.equal(calls[0].options.env, env)
  assert.deepEqual(calls[0].args, [
    '--file-selection',
    '--title',
    'Select an audio file',
    '--file-filter=Audio files | *.wav *.mp3 *.m4a *.wma *.aac *.flac *.ogg *.opus',
  ])
})

test('pickLinuxAudioFile: WAYLAND_DISPLAY alone works and prompt is sanitized', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '/home/u/song.flac', code: 0 })
  const res = await pickLinuxAudioFile({
    prompt: '  Choose\x00 a\x07 ding\n  ',
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    spawnFn,
    whichFn: whichSet(['zenity']),
  })
  assert.equal(res.ok, true)
  assert.equal(res.path, '/home/u/song.flac')
  assert.equal(calls[0].args[2], 'Choose a ding')

  // Control-only/empty prompt falls back to the default title
  const blank = makeSpawn({ stdout: '/home/u/song.wav', code: 0 })
  await pickLinuxAudioFile({
    prompt: '\x00\x07  ',
    env: { DISPLAY: ':0' },
    spawnFn: blank.spawnFn,
    whichFn: whichSet(['zenity']),
  })
  assert.equal(blank.calls[0].args[2], 'Select an audio file')
})

test('pickLinuxAudioFile: zenity cancel code 1 and timeout code 5 are cancelled', async () => {
  for (const [code, stderr] of [
    [1, ''],
    [5, ''],
    [5, 'dialog timed out'],
  ]) {
    const { spawnFn } = makeSpawn({ stdout: '', stderr, code })
    const res = await pickLinuxAudioFile({
      env: { DISPLAY: ':0' },
      spawnFn,
      whichFn: whichSet(['zenity']),
    })
    assert.deepEqual(res, {
      ok: true,
      cancelled: true,
      path: '',
      backend: 'zenity',
    })
  }
})

test('pickLinuxAudioFile: zenity success with empty output or invalid path fails', async () => {
  const cases = [
    ['', 'empty-selection'],
    ['   \n', 'empty-selection'],
    ['relative/a.wav', 'invalid-audio-path'],
    ['/tmp/notes.txt', 'invalid-audio-path'],
    ['/tmp/../etc/a.wav', 'invalid-audio-path'],
    ['/tmp/a\x00.wav', 'invalid-audio-path'],
    ['C:\\Users\\me\\a.wav', 'invalid-audio-path'],
  ]
  for (const [stdout, expectedError] of cases) {
    const { spawnFn } = makeSpawn({ stdout, code: 0 })
    const res = await pickLinuxAudioFile({
      env: { DISPLAY: ':0' },
      spawnFn,
      whichFn: whichSet(['zenity']),
    })
    assert.equal(res.ok, false, `stdout=${JSON.stringify(stdout)}`)
    assert.equal(res.cancelled, false)
    assert.equal(res.path, '')
    assert.equal(res.backend, 'zenity')
    assert.equal(res.error, expectedError, `stdout=${JSON.stringify(stdout)}`)
  }
})

test('pickLinuxAudioFile: zenity non-zero exit / spawn error / timeout', async () => {
  const failed = makeSpawn({ stdout: '', stderr: 'GTK display error', code: 2 })
  const res = await pickLinuxAudioFile({
    env: { DISPLAY: ':0' },
    spawnFn: failed.spawnFn,
    whichFn: whichSet(['zenity']),
  })
  assert.deepEqual(res, {
    ok: false,
    cancelled: false,
    path: '',
    backend: 'zenity',
    error: 'GTK display error',
  })

  const silent = makeSpawn({ stdout: '', stderr: '', code: 3 })
  const exitOnly = await pickLinuxAudioFile({
    env: { DISPLAY: ':0' },
    spawnFn: silent.spawnFn,
    whichFn: whichSet(['zenity']),
  })
  assert.equal(exitOnly.error, 'exit-3')

  const thrown = await pickLinuxAudioFile({
    env: { DISPLAY: ':0' },
    spawnFn: () => {
      throw new Error('ENOENT zenity')
    },
    whichFn: whichSet(['zenity']),
  })
  assert.equal(thrown.ok, false)
  assert.match(thrown.error, /ENOENT/)

  let spawned = null
  const hanging = makeSpawn(() => {
    spawned = makeChild({ neverClose: true })
    return spawned
  })
  const timedOut = await pickLinuxAudioFile({
    env: { DISPLAY: ':0' },
    spawnFn: hanging.spawnFn,
    whichFn: whichSet(['zenity']),
    timeoutMs: 40,
  })
  assert.deepEqual(timedOut, {
    ok: false,
    cancelled: false,
    path: '',
    backend: 'zenity',
    error: 'timeout',
  })
  assert.equal(spawned.killed, true)
  assert.equal(spawned.killSignal, 'SIGKILL')
})

test('pickLinuxAudioFile: kdialog success argv with HOME and fallback root', async () => {
  const env = { DISPLAY: ':0', HOME: '/home/alice' }
  const { spawnFn, calls } = makeSpawn({ stdout: '/home/alice/ding.wav\n', code: 0 })
  const res = await pickLinuxAudioFile({
    prompt: 'Pick ding',
    env,
    spawnFn,
    whichFn: whichSet(['kdialog']),
  })
  assert.deepEqual(res, {
    ok: true,
    cancelled: false,
    path: '/home/alice/ding.wav',
    backend: 'kdialog',
  })
  assert.equal(calls[0].cmd, 'kdialog')
  assert.equal(calls[0].options.shell, false)
  assert.deepEqual(calls[0].args, [
    '--getopenfilename',
    '/home/alice',
    '--title',
    'Pick ding',
    '--filter',
    '*.wav *.mp3 *.m4a *.wma *.aac *.flac *.ogg *.opus|Audio files',
  ])

  for (const [homeEnv, expectedHome] of [
    [{}, '/'],
    [{ HOME: '' }, '/'],
    [{ HOME: 'relative/home' }, '/'],
    [{ HOME: '/tmp/x\x00y' }, '/tmp/xy'],
    [{ HOME: '/home/u' }, '/home/u'],
  ]) {
    const run = makeSpawn({ stdout: '/tmp/a.mp3', code: 0 })
    const out = await pickLinuxAudioFile({
      env: { DISPLAY: ':0', ...homeEnv },
      spawnFn: run.spawnFn,
      whichFn: whichSet(['kdialog']),
    })
    assert.equal(out.ok, true, `home=${JSON.stringify(homeEnv)}`)
    assert.equal(run.calls[0].args[1], expectedHome, `home=${JSON.stringify(homeEnv)}`)
  }
})

test('pickLinuxAudioFile: kdialog cancel vs failure', async () => {
  const cancel = makeSpawn({ stdout: '', code: 1 })
  const cancelled = await pickLinuxAudioFile({
    env: { DISPLAY: ':0' },
    spawnFn: cancel.spawnFn,
    whichFn: whichSet(['kdialog']),
  })
  assert.deepEqual(cancelled, {
    ok: true,
    cancelled: true,
    path: '',
    backend: 'kdialog',
  })

  // code 5 is a zenity-specific timeout, not a kdialog cancel
  const five = makeSpawn({ stdout: '', stderr: '', code: 5 })
  const notCancel = await pickLinuxAudioFile({
    env: { DISPLAY: ':0' },
    spawnFn: five.spawnFn,
    whichFn: whichSet(['kdialog']),
  })
  assert.equal(notCancel.ok, false)
  assert.equal(notCancel.cancelled, false)
  assert.equal(notCancel.error, 'exit-5')
})

test('pickLinuxAudioFile: hostile env getters fail safe as headless', async () => {
  const res = await pickLinuxAudioFile({
    env: {
      get DISPLAY() {
        throw new Error('display-boom')
      },
      get WAYLAND_DISPLAY() {
        throw new Error('wayland-boom')
      },
    },
    spawnFn: () => {
      throw new Error('should-not-spawn')
    },
    whichFn: () => {
      throw new Error('which-boom')
    },
  })
  assert.deepEqual(res, {
    ok: false,
    unsupported: true,
    backend: 'none',
    error: 'linux-display-unavailable',
  })
})

// ---------------------------------------------------------------- parseActionInvokedSignal

test('parseActionInvokedSignal: parses gdbus monitor single-line forms', () => {
  assert.deepEqual(
    parseActionInvokedSignal(
      "/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 7, 'default')",
    ),
    { id: 7, actionKey: 'default' },
  )
  assert.deepEqual(
    parseActionInvokedSignal(
      '/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 12, "open-folder")',
    ),
    { id: 12, actionKey: 'open-folder' },
  )
  assert.deepEqual(
    parseActionInvokedSignal(
      "ActionInvoked (uint32 0, 'default')",
    ),
    { id: 0, actionKey: 'default' },
  )
})

test('parseActionInvokedSignal: parses dbus-monitor multi-line blocks', () => {
  const block = [
    'signal time=1735000000.123456 sender=:1.23 -> destination=(null destination) serial=42 path=/org/freedesktop/Notifications; interface=org.freedesktop.Notifications; member=ActionInvoked',
    '   uint32 9',
    '   string "default"',
  ].join('\n')
  assert.deepEqual(parseActionInvokedSignal(block), { id: 9, actionKey: 'default' })

  const quoted = [
    'signal time=1.2 sender=:1.2 -> destination=(null destination) serial=7 path=/org/freedesktop/Notifications; interface=org.freedesktop.Notifications; member=ActionInvoked',
    '   uint32 3',
    '   string "save \\"now\\""',
  ].join('\n')
  assert.deepEqual(parseActionInvokedSignal(quoted), { id: 3, actionKey: 'save "now"' })
})

test('parseActionInvokedSignal: unescapes quoted action keys', () => {
  assert.deepEqual(
    parseActionInvokedSignal(
      "/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 4, 'it\\'s\\\\fine')",
    ),
    { id: 4, actionKey: "it's\\fine" },
  )
})

test('parseActionInvokedSignal: malformed / non-string input returns null without throwing', () => {
  const bad = [
    null,
    undefined,
    123,
    {},
    [],
    '',
    'random line without signal',
    'method call time=1.2 sender=:1.2 -> destination=org.freedesktop.Notifications serial=5 path=/org/freedesktop/Notifications; interface=org.freedesktop.Notifications; member=Notify\n   uint32 7\n   string "default"',
    'ActionInvoked',
    "ActionInvoked (uint32 7, 'default'",
    "ActionInvoked (uint32 abc, 'default')",
    "ActionInvoked (uint32 -1, 'default')",
    "ActionInvoked (uint32 7, '')",
    "ActionInvoked (uint32 7, 'a\\nb')",
    'ActionInvoked (uint32 7)',
    'string "default" uint32 7 ActionInvoked',
    "ActionInvoked (uint32 999999999999999999999999999999, 'default')",
    "dbus-monitor member=ActionInvoked\n   uint32 7\n",
    'dbus-monitor member=ActionInvoked\n   string "default"\n',
  ]
  for (const input of bad) {
    assert.equal(parseActionInvokedSignal(input), null, `input=${JSON.stringify(input)}`)
  }
})

// ---------------------------------------------------------------- parseNotificationClosedSignal

test('parseNotificationClosedSignal: gdbus single-line, bare and trailing-comma forms', () => {
  const cases = [
    [
      '/org/freedesktop/Notifications: org.freedesktop.Notifications.NotificationClosed (uint32 42, uint32 2)',
      { id: 42, reason: 2 },
    ],
    [
      '/org/freedesktop/Notifications: org.freedesktop.Notifications.NotificationClosed (uint32 42, uint32 2,)',
      { id: 42, reason: 2 },
    ],
    ['NotificationClosed (uint32 42, uint32 2)', { id: 42, reason: 2 }],
    ['NotificationClosed (uint32 0, uint32 0)', { id: 0, reason: 0 }],
    ['NotificationClosed (uint32 4294967295, uint32 3)', { id: 4294967295, reason: 3 }],
    ['NotificationClosed(uint32 12,uint32 1,)', { id: 12, reason: 1 }],
  ]
  for (const [input, expected] of cases) {
    assert.deepEqual(parseNotificationClosedSignal(input), expected, `input=${input}`)
  }
})

test('parseNotificationClosedSignal: dbus-monitor multi-line block', () => {
  const block = [
    'signal time=1735000000.123456 sender=:1.23 -> destination=(null destination) serial=43 path=/org/freedesktop/Notifications; interface=org.freedesktop.Notifications; member=NotificationClosed',
    '   uint32 42',
    '   uint32 2',
  ].join('\n')
  assert.deepEqual(parseNotificationClosedSignal(block), { id: 42, reason: 2 })
  assert.deepEqual(parseNotificationClosedSignal(block + '\n'), { id: 42, reason: 2 })

  const simplified = 'NotificationClosed\n   uint32 7\n   uint32 1\n'
  assert.deepEqual(parseNotificationClosedSignal(simplified), { id: 7, reason: 1 })
})

test('parseNotificationClosedSignal: malformed / non-string input returns null without throwing', () => {
  const bad = [
    null,
    undefined,
    123,
    {},
    [],
    '',
    'random line without signal',
    'ActionInvoked (uint32 42, uint32 2)',
    '/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 42, uint32 2)',
    'NotificationClosed',
    'NotificationClosed (uint32 42)',
    'NotificationClosed (uint32 42, uint32)',
    'NotificationClosed (uint32 42, uint32 2',
    'NotificationClosed (uint32 -1, uint32 2)',
    'NotificationClosed (uint32 42, uint32 -2)',
    'NotificationClosed (uint32 abc, uint32 2)',
    'NotificationClosed (uint32 42, string "x")',
    'NotificationClosed (uint32 999999999999999999999999999999, uint32 2)',
    'NotificationClosed (uint32 42, uint32 999999999999999999999999999999)',
    'member=NotificationClosed\n   uint32 42\n',
    'member=NotificationClosed\n   string "x"\n   uint32 2\n',
  ]
  for (const input of bad) {
    assert.equal(parseNotificationClosedSignal(input), null, `input=${JSON.stringify(input)}`)
  }
})

// ---------------------------------------------------------------- createLinuxActionMonitor

test('createLinuxActionMonitor: start fails cleanly without session bus or gdbus', () => {
  const noBusSpawn = makeSpawn({ stdout: '' })
  const noBusMon = createLinuxActionMonitor({
    env: {},
    spawnFn: noBusSpawn.spawnFn,
    whichFn: whichSet([]),
    fsExistsFn: () => false,
    getuidFn: () => 1000,
  })
  assert.deepEqual(noBusMon.start(), {
    ok: false,
    started: false,
    reason: 'no-session-bus',
  })
  assert.equal(noBusSpawn.calls.length, 0)
  assert.equal(noBusMon.status().running, false)

  const noGdbusSpawn = makeSpawn({ stdout: '' })
  const noGdbusMon = createLinuxActionMonitor({
    env: BUS_ENV,
    spawnFn: noGdbusSpawn.spawnFn,
    whichFn: whichSet(['notify-send']),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
  })
  assert.deepEqual(noGdbusMon.start(), {
    ok: false,
    started: false,
    reason: 'no-gdbus',
  })
  assert.equal(noGdbusSpawn.calls.length, 0)
})

test('createLinuxActionMonitor: start spawns gdbus monitor with exact argv, is idempotent, stop kills it', async () => {
  const child = makeChild({ neverClose: true })
  const { spawnFn, calls } = makeSpawn(() => child)
  const mon = createLinuxActionMonitor({ ...MONITOR_ENV_OPTS, spawnFn })
  assert.deepEqual(mon.status(), {
    running: false,
    stopped: false,
    trackedCount: 0,
    restarts: 0,
    lastError: null,
    degraded: false,
  })

  assert.deepEqual(mon.start(), { ok: true, started: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, 'gdbus')
  assert.equal(calls[0].options.shell, false)
  assert.equal(calls[0].options.env, BUS_ENV)
  assert.deepEqual(calls[0].options.stdio, ['ignore', 'pipe', 'pipe'])
  assert.deepEqual(calls[0].args, [
    'monitor',
    '--session',
    '--dest',
    'org.freedesktop.Notifications',
    '--object-path',
    '/org/freedesktop/Notifications',
  ])
  assert.deepEqual(mon.status(), {
    running: true,
    stopped: false,
    trackedCount: 0,
    restarts: 0,
    lastError: null,
    degraded: false,
  })

  // Idempotent while running: no second spawn.
  assert.deepEqual(mon.start(), { ok: true, started: false, reason: 'already-running' })
  assert.equal(calls.length, 1)

  assert.equal(mon.track(11, { sessionId: 's' }), true)
  mon.stop()
  assert.equal(child.killed, true)
  assert.equal(child.killSignal, 'SIGTERM')
  assert.deepEqual(mon.status(), {
    running: false,
    stopped: true,
    trackedCount: 0,
    restarts: 0,
    lastError: null,
    degraded: false,
  })

  // Emitting close after stop must not trigger a restart.
  child.emit('close', null, 'SIGTERM')
  await sleep(30)
  assert.equal(calls.length, 1)
  assert.equal(mon.status().restarts, 0)
})

test('createLinuxActionMonitor: track validates ids', () => {
  const mon = createLinuxActionMonitor({ ...MONITOR_ENV_OPTS })
  const invalid = [
    0,
    -1,
    -42,
    1.5,
    NaN,
    Infinity,
    -Infinity,
    '5',
    null,
    undefined,
    Number.MAX_SAFE_INTEGER + 1,
    {},
    [],
  ]
  for (const id of invalid) {
    assert.equal(mon.track(id, { sessionId: 'x' }), false, `id=${String(id)}`)
  }
  assert.equal(mon.status().trackedCount, 0)
  assert.equal(mon.track(1, { sessionId: 'a' }), true)
  assert.equal(mon.track(Number.MAX_SAFE_INTEGER, { sessionId: 'b' }), true)
  assert.equal(mon.status().trackedCount, 2)
})

test('createLinuxActionMonitor: chunked ActionInvoked fires once with exact meta and consumes entry', async () => {
  const child = makeChild({ neverClose: true })
  const { spawnFn } = makeSpawn(() => child)
  const events = []
  const meta = { sessionId: 'sess-1', extra: { n: 1 } }
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    onAction: (event) => events.push(event),
  })
  assert.equal(mon.start().started, true)
  assert.equal(mon.track(7, meta), true)

  // Split the gdbus line across two stdout chunks, even mid-keyword.
  child.stdout.write('/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInv')
  await flush()
  assert.equal(events.length, 0)
  child.stdout.write("oked (uint32 7, 'default')\n")
  await flush()

  assert.equal(events.length, 1)
  assert.equal(events[0].id, 7)
  assert.equal(events[0].actionKey, 'default')
  assert.equal(events[0].meta, meta)
  assert.deepEqual(events[0], {
    id: 7,
    notificationId: 7,
    actionKey: 'default',
    action: null,
    meta,
  })
  // Non-terminal 'default' action keeps tracked entry alive for resident notifications.
  assert.equal(mon.status().trackedCount, 1)

  // Terminal action consumes entry; duplicate terminal signal cannot double-fire.
  child.stdout.write("/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 7, 'reject')\n")
  await flush()
  assert.equal(events.length, 2)
  assert.equal(events[1].actionKey, 'reject')
  assert.equal(mon.status().trackedCount, 0)

  child.stdout.write(actionLine(7))
  await flush()
  assert.equal(events.length, 2)
  mon.stop()
})

test('createLinuxActionMonitor: untracked ids are ignored for both signals', async () => {
  const child = makeChild({ neverClose: true })
  const { spawnFn } = makeSpawn(() => child)
  const actions = []
  const closes = []
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    onAction: (event) => actions.push(event),
    onClose: (event) => closes.push(event),
  })
  mon.start()
  child.stdout.write(actionLine(99))
  child.stdout.write(closedLine(98))
  await flush()
  assert.equal(actions.length, 0)
  assert.equal(closes.length, 0)
  assert.equal(mon.status().trackedCount, 0)

  // Untracked close must not disturb another tracked id.
  assert.equal(mon.track(7, { sessionId: 's' }), true)
  child.stdout.write(closedLine(8))
  await flush()
  assert.equal(closes.length, 0)
  assert.equal(mon.status().trackedCount, 1)
  child.stdout.write(actionLine(7))
  await flush()
  assert.equal(actions.length, 1)
  assert.equal(actions[0].id, 7)
  assert.equal(mon.status().trackedCount, 1)
  child.stdout.write(closedLine(7))
  await flush()
  assert.equal(mon.status().trackedCount, 0)
  mon.stop()
})

test('createLinuxActionMonitor: NotificationClosed removes tracked entry and calls onClose', async () => {
  const child = makeChild({ neverClose: true })
  const { spawnFn } = makeSpawn(() => child)
  const closes = []
  const metaA = { sessionId: 'a' }
  const metaB = { sessionId: 'b' }
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    onClose: (event) => closes.push(event),
  })
  mon.start()

  assert.equal(mon.track(42, metaA), true)
  child.stdout.write(closedLine(42, 2))
  await flush()
  assert.equal(closes.length, 1)
  assert.equal(closes[0].id, 42)
  assert.equal(closes[0].reason, 2)
  assert.equal(closes[0].meta, metaA)
  assert.deepEqual(closes[0], { id: 42, notificationId: 42, reason: 2, meta: metaA })
  assert.equal(mon.status().trackedCount, 0)

  // Duplicate close cannot double-fire.
  child.stdout.write(closedLine(42, 2))
  await flush()
  assert.equal(closes.length, 1)

  // Multi-line dbus-monitor NotificationClosed block.
  assert.equal(mon.track(43, metaB), true)
  child.stdout.write(
    'signal time=1.2 sender=:1.2 -> destination=(null destination) serial=8 path=/org/freedesktop/Notifications; interface=org.freedesktop.Notifications; member=NotificationClosed\n   uint32 43\n',
  )
  await flush()
  assert.equal(closes.length, 1)
  child.stdout.write('   uint32 3\n')
  await flush()
  assert.equal(closes.length, 2)
  assert.deepEqual(closes[1], { id: 43, notificationId: 43, reason: 3, meta: metaB })
  assert.equal(mon.status().trackedCount, 0)
  mon.stop()
})

test('createLinuxActionMonitor: multi-line dbus-monitor ActionInvoked block triggers onAction', async () => {
  const child = makeChild({ neverClose: true })
  const { spawnFn } = makeSpawn(() => child)
  const actions = []
  const meta = { sessionId: 'multi' }
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    onAction: (event) => actions.push(event),
  })
  mon.start()
  mon.track(55, meta)
  child.stdout.write(
    'signal time=1.2 sender=:1.2 -> destination=(null destination) serial=9 path=/org/freedesktop/Notifications; interface=org.freedesktop.Notifications; member=ActionInvoked\n   uint32 55\n   string "default"\n',
  )
  await flush()
  assert.deepEqual(actions, [
    { id: 55, notificationId: 55, actionKey: 'default', action: null, meta },
  ])
  assert.equal(mon.status().trackedCount, 1)

  // A blank-line separated block also works even when split mid-line.
  mon.track(56, meta)
  child.stdout.write(
    'signal time=1.3 sender=:1.2 -> destination=(null destination) serial=10 path=/org/freedesktop/Notifications; interface=org.freedesktop.Notifications; member=ActionInvoked\n   uint32 5',
  )
  await flush()
  assert.equal(actions.length, 1)
  child.stdout.write('6\n   string "default"\n\n')
  await flush()
  assert.equal(actions.length, 2)
  assert.equal(actions[1].id, 56)
  mon.stop()
})

test('createLinuxActionMonitor: TTL expiration via injected nowFn prunes entries and suppresses callbacks', async () => {
  const child = makeChild({ neverClose: true })
  const { spawnFn } = makeSpawn(() => child)
  const actions = []
  const closes = []
  let now = 1000000
  const metaA = { sessionId: 'a' }
  const metaB = { sessionId: 'b' }
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    ttlMs: 1000,
    nowFn: () => now,
    onAction: (event) => actions.push(event),
    onClose: (event) => closes.push(event),
  })
  mon.start()

  assert.equal(mon.track(1, metaA), true) // at 1000000
  now = 1001000 // exactly ttlMs later -> not expired (strict >)
  assert.equal(mon.track(2, metaB), true) // prunes 1 if expired (it is not), tracks 2 at 1001000
  assert.equal(mon.status().trackedCount, 2)

  now = 1001001 // 1 is now expired (1001 > 1000), 2 is still fresh
  child.stdout.write(actionLine(1))
  await flush()
  assert.equal(actions.length, 0)
  assert.equal(mon.status().trackedCount, 1)

  child.stdout.write(actionLine(2))
  await flush()
  assert.equal(actions.length, 1)
  assert.equal(actions[0].id, 2)
  assert.equal(actions[0].meta, metaB)
  assert.equal(mon.status().trackedCount, 1)

  // Expired entry is also prune-on-track and ignored by NotificationClosed.
  now = 1002001
  assert.equal(mon.track(3, { sessionId: 'c' }), true)
  now = 1003002 // 3 is now expired (1001 > 1000)
  assert.equal(mon.track(4, { sessionId: 'd' }), true) // prunes 3
  assert.equal(mon.status().trackedCount, 1)
  now = 1004003 // 4 expired too (1001 > 1000)
  child.stdout.write(closedLine(4, 2))
  await flush()
  assert.equal(closes.length, 0)
  assert.equal(mon.status().trackedCount, 0)
  mon.stop()
})

test('createLinuxActionMonitor: maxTracked FIFO eviction and re-track refresh order', async () => {
  const child = makeChild({ neverClose: true })
  const { spawnFn } = makeSpawn(() => child)
  const actions = []
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    maxTracked: 2,
    onAction: (event) => actions.push(event),
  })
  mon.start()

  assert.equal(mon.track(1, { n: 1 }), true)
  assert.equal(mon.track(2, { n: 2 }), true)
  assert.equal(mon.track(3, { n: 3 }), true) // evicts 1
  assert.equal(mon.status().trackedCount, 2)
  assert.equal(mon.track(2, { n: 22 }), true) // refresh 2 -> order [3, 2]
  assert.equal(mon.track(4, { n: 4 }), true) // evicts 3
  assert.equal(mon.status().trackedCount, 2)

  child.stdout.write(actionLine(1))
  child.stdout.write(actionLine(3))
  await flush()
  assert.equal(actions.length, 0)

  child.stdout.write(actionLine(4))
  child.stdout.write(actionLine(2))
  await flush()
  assert.equal(actions.length, 2)
  assert.equal(actions[0].id, 4)
  assert.equal(actions[0].meta.n, 4)
  assert.equal(actions[1].id, 2)
  assert.equal(actions[1].meta.n, 22)
  assert.equal(mon.status().trackedCount, 2)
  mon.stop()
})

test('createLinuxActionMonitor: unexpected exit/error restarts are bounded by maxRestarts', async () => {
  const children = []
  const { spawnFn } = makeSpawn(() => {
    const child = makeChild({ neverClose: true })
    children.push(child)
    return child
  })
  const logs = []
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    restartDelayMs: 15,
    maxRestarts: 2,
    logger: (msg) => logs.push(msg),
  })
  assert.equal(mon.start().started, true)
  assert.equal(children.length, 1)
  assert.equal(mon.status().running, true)

  children[0].emit('close', 1, null)
  assert.equal(mon.status().running, false)
  assert.equal(mon.status().restarts, 1)
  assert.match(String(mon.status().lastError), /exit-1/)
  assert.ok(logs.length >= 1)

  assert.equal(await waitFor(() => children.length === 2), true)
  assert.equal(mon.status().running, true)
  assert.equal(mon.status().restarts, 1)

  children[1].emit('error', new Error('boom'))
  assert.equal(mon.status().running, false)
  assert.equal(mon.status().restarts, 2)
  assert.match(String(mon.status().lastError), /boom/)

  assert.equal(await waitFor(() => children.length === 3), true)
  assert.equal(mon.status().running, true)
  assert.equal(mon.status().restarts, 2)

  children[2].emit('close', 2, null)
  assert.equal(mon.status().running, false)
  assert.equal(mon.status().restarts, 2)
  assert.match(String(mon.status().lastError), /exit-2/)
  await sleep(60)
  assert.equal(children.length, 3)
  assert.equal(mon.status().restarts, 2)
  assert.equal(mon.status().running, false)
  mon.stop()
})

test('createLinuxActionMonitor: stop cancels pending restart timer and prevents restart', async () => {
  const children = []
  const { spawnFn } = makeSpawn(() => {
    const child = makeChild({ neverClose: true })
    children.push(child)
    return child
  })
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    restartDelayMs: 25,
    maxRestarts: 5,
  })
  mon.start()
  assert.equal(mon.track(9, { sessionId: 'z' }), true)
  children[0].emit('close', 3, null)
  assert.equal(mon.status().restarts, 1)
  assert.equal(mon.status().trackedCount, 1)
  assert.equal(mon.status().running, false)

  mon.stop()
  assert.equal(mon.status().stopped, true)
  assert.equal(mon.status().trackedCount, 0)
  assert.equal(mon.status().running, false)
  await sleep(80)
  assert.equal(children.length, 1)
  assert.equal(mon.status().restarts, 1)
})

test('createLinuxActionMonitor: throwing callbacks and logger never crash the monitor', async () => {
  const child = makeChild({ neverClose: true })
  const { spawnFn } = makeSpawn(() => child)
  let actionCalls = 0
  let closeCalls = 0
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    logger: () => {
      throw new Error('logger-boom')
    },
    onAction: () => {
      actionCalls += 1
      throw new Error('onAction-boom')
    },
    onClose: () => {
      closeCalls += 1
      throw new Error('onClose-boom')
    },
  })
  mon.start()

  mon.track(5, { sessionId: 'a' })
  assert.doesNotThrow(() => child.stdout.write(actionLine(5)))
  await flush()
  assert.equal(actionCalls, 1)
  assert.equal(mon.status().running, true)
  assert.equal(mon.status().trackedCount, 1)

  mon.track(6, { sessionId: 'b' })
  assert.doesNotThrow(() => child.stdout.write(closedLine(6, 2)))
  await flush()
  assert.equal(closeCalls, 1)
  assert.equal(mon.status().running, true)
  assert.equal(mon.status().trackedCount, 1)

  // Still processes subsequent signals after callback failures.
  mon.track(7, { sessionId: 'c' })
  assert.doesNotThrow(() => child.stdout.write(actionLine(7)))
  await flush()
  assert.equal(actionCalls, 2)
  mon.stop()
})

test('createLinuxActionMonitor: oversized stdout line buffer stays bounded and still parses next signal', async () => {
  const child = makeChild({ neverClose: true })
  const { spawnFn } = makeSpawn(() => child)
  const actions = []
  const meta = { sessionId: 'big' }
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    onAction: (event) => actions.push(event),
  })
  mon.start()
  mon.track(8, meta)

  child.stdout.write('A'.repeat(70000))
  await flush()
  assert.equal(actions.length, 0)
  assert.equal(mon.status().trackedCount, 1)

  child.stdout.write(actionLine(8))
  await flush()
  assert.deepEqual(actions, [
    { id: 8, notificationId: 8, actionKey: 'default', action: null, meta },
  ])
  assert.equal(mon.status().trackedCount, 1)
  mon.stop()
})

// ---------------------------------------------------------------- probeLinuxCapabilities

function makeApprovalSpawn({
  serverName = 'dsh-verify-mock',
  serverVendor = 'dsh',
  caps = ['actions', 'body', 'body-markup', 'sound'],
  notifyId = 77,
  capsError = null,
} = {}) {
  const calls = []
  const spawnFn = (cmd, args, options) => {
    calls.push({ cmd, args: [...args], options })
    if (args.includes('org.freedesktop.Notifications.GetServerInformation')) {
      return makeChild({
        stdout: `('${serverName}', '${serverVendor}', '1.0', '1.2')\n`,
        code: 0,
      })
    }
    if (args.includes('org.freedesktop.Notifications.GetCapabilities')) {
      if (capsError) return makeChild({ stdout: '', stderr: capsError, code: 1 })
      const list = caps.map((c) => `'${c}'`).join(', ')
      return makeChild({ stdout: `([${list}],)\n`, code: 0 })
    }
    return makeChild({ stdout: `(uint32 ${notifyId},)\n`, code: 0 })
  }
  return { spawnFn, calls }
}

test('probeLinuxCapabilities: parses server info, capabilities, tools and DND fields', async () => {
  const calls = []
  const runnerFn = async (cmd, args, meta) => {
    calls.push({ cmd, args: [...args], meta })
    if (args.includes('org.freedesktop.Notifications.GetServerInformation')) {
      return "('gnome-shell', 'GNOME', '46.0', '1.2')\n"
    }
    if (args.includes('org.freedesktop.Notifications.GetCapabilities')) {
      return "(['actions', 'body', 'body-markup', 'sound'],)\n"
    }
    if (args.includes('org.freedesktop.DBus.Properties.Get')) {
      return { code: 1, stderrTail: 'No such property' }
    }
    if (cmd === 'gsettings') return 'false\n'
    return { code: 1, stderrTail: 'unexpected' }
  }
  const caps = await probeLinuxCapabilities({
    env: { ...BUS_ENV, PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'GNOME' },
    whichFn: whichSet(['gdbus', 'gsettings', 'pw-play', 'spd-say', 'zenity']),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
    runnerFn,
    includeDnd: true,
    timeoutMs: 500,
  })
  assert.equal(caps.backend, 'gdbus')
  assert.equal(caps.serverName, 'gnome-shell')
  assert.equal(caps.serverVendor, 'GNOME')
  assert.deepEqual(caps.capabilities, ['actions', 'body', 'body-markup', 'sound'])
  assert.equal(caps.supportsActions, true)
  assert.equal(caps.supportsSound, true)
  assert.equal(caps.supportsBodyMarkup, true)
  assert.equal(caps.hasPicker, true)
  assert.equal(caps.pickerTool, 'zenity')
  assert.equal(caps.hasAudioPlayer, true)
  assert.equal(caps.audioPlayer, 'pw-play')
  assert.equal(caps.hasTts, true)
  assert.equal(caps.ttsEngine, 'spd-say')
  assert.equal(caps.dndSource, 'gsettings')
  assert.equal(caps.dndStatus, true)
  assert.ok(calls.every((c) => c.meta.shell === false))
  const capCall = calls.find((c) => c.args.includes('org.freedesktop.Notifications.GetCapabilities'))
  assert.equal(capCall.cmd, 'gdbus')
  assert.ok(capCall.args.includes('/org/freedesktop/Notifications'))
})

test('probeLinuxCapabilities: caches results, supports refresh/cache:false/reset', async () => {
  let runs = 0
  const runnerFn = async (cmd, args) => {
    runs += 1
    if (args.includes('org.freedesktop.Notifications.GetServerInformation')) {
      return "('srv', 'vend', '1', '1.2')"
    }
    return "(['body'],)"
  }
  const base = {
    env: { ...BUS_ENV, PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'KDE' },
    whichFn: whichSet(['gdbus']),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
    runnerFn,
    includeDnd: false,
    timeoutMs: 500,
  }
  const first = await probeLinuxCapabilities(base)
  assert.equal(first.serverName, 'srv')
  assert.equal(first.supportsActions, false)
  assert.equal(runs, 2)
  const second = await probeLinuxCapabilities(base)
  assert.equal(second.serverName, 'srv')
  assert.equal(runs, 2, 'second call must hit cache')
  // Mutating returned copy does not poison cache
  second.capabilities.push('actions')
  const third = await probeLinuxCapabilities(base)
  assert.deepEqual(third.capabilities, ['body'])
  await probeLinuxCapabilities({ ...base, refresh: true })
  assert.equal(runs, 4)
  await probeLinuxCapabilities({ ...base, cache: false })
  assert.equal(runs, 6)
  resetLinuxNotifyState()
  await probeLinuxCapabilities(base)
  assert.equal(runs, 8)
})

test('probeLinuxCapabilities: fail-open on errors/timeouts/no bus', async () => {
  const throwing = await probeLinuxCapabilities({
    env: { ...BUS_ENV, PATH: '/usr/bin' },
    whichFn: whichSet(['gdbus']),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
    runnerFn: async () => {
      throw new Error('runner-boom')
    },
    includeDnd: false,
  })
  assert.equal(throwing.backend, 'gdbus')
  assert.equal(throwing.serverName, '')
  assert.deepEqual(throwing.capabilities, [])
  assert.equal(throwing.supportsActions, false)
  assert.equal(throwing.supportsSound, false)
  assert.equal(throwing.dndStatus, null)

  const timedOut = await probeLinuxCapabilities({
    env: { ...BUS_ENV, PATH: '/usr/bin' },
    whichFn: whichSet(['gdbus']),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
    runnerFn: async () => ({ timeout: true }),
    includeDnd: false,
  })
  assert.equal(timedOut.supportsActions, false)
  assert.deepEqual(timedOut.capabilities, [])

  const noBus = await probeLinuxCapabilities({
    env: {},
    whichFn: whichSet([]),
    fsExistsFn: () => false,
    getuidFn: () => 1000,
    includeDnd: false,
  })
  assert.equal(noBus.backend, 'none')
  assert.equal(noBus.hasPicker, false)
  assert.equal(noBus.hasAudioPlayer, false)
  assert.equal(noBus.hasTts, false)
  assert.equal(noBus.dndSource, 'none')
  assert.equal(noBus.supportsActions, false)
})

// ---------------------------------------------------------------- deliver rich payload

test('deliverLinuxNotification: rich hints (category/desktop-entry/resident/sound-name/sound-file)', async () => {
  const run = makeSpawn({ stdout: '(uint32 3,)' })
  const res = await deliverLinuxNotification({
    title: 'err',
    body: 'b',
    kind: 'error',
    sticky: true,
    appIcon: '/usr/share/icons/my.png',
    category: 'device.error',
    desktopEntry: 'dsh-custom',
    soundName: 'dialog-error',
    env: BUS_ENV,
    spawnFn: run.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(res.ok, true)
  const args = run.calls[0].args
  assert.equal(args[11], formatGVariantString('/usr/share/icons/my.png'))
  const hints = args[15]
  assert.ok(hints.includes("'urgency': <byte 2>"))
  assert.ok(hints.includes("'category': <'device.error'>"))
  assert.ok(hints.includes("'desktop-entry': <'dsh-custom'>"))
  assert.ok(hints.includes("'resident': <true>"))
  assert.ok(hints.includes("'sound-name': <'dialog-error'>"))

  // sound-file + default sound mapping
  const sf = makeSpawn({ stdout: '(uint32 4,)' })
  await deliverLinuxNotification({
    title: 't',
    kind: 'approval',
    sound: 'dialog-warning',
    soundFile: '/tmp/alert.opus',
    desktopEntry: '',
    env: BUS_ENV,
    spawnFn: sf.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  const sfHints = sf.calls[0].args[15]
  assert.ok(sfHints.includes("'category': <'im.received'>"))
  assert.ok(sfHints.includes("'resident': <true>"))
  assert.ok(sfHints.includes("'sound-name': <'dialog-warning'>"))
  assert.ok(sfHints.includes("'sound-file': <'/tmp/alert.opus'>"))
  assert.equal(sfHints.includes('desktop-entry'), false)

  // Host Windows-style sound name maps to Freedesktop sound-name via WIN_TO_LINUX_SOUND; 'None' omits sound-name
  const winSound = makeSpawn({ stdout: '(uint32 5,)' })
  await deliverLinuxNotification({
    title: 't',
    kind: 'success',
    sound: 'Notification.IM',
    env: BUS_ENV,
    spawnFn: winSound.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.ok(winSound.calls[0].args[15].includes("'sound-name': <'message-new-instant'>"))
  assert.ok(winSound.calls[0].args[15].includes("'category': <'presence.online'>"))

  const silentSound = makeSpawn({ stdout: '(uint32 55,)' })
  await deliverLinuxNotification({
    title: 't',
    kind: 'success',
    sound: 'None',
    env: BUS_ENV,
    spawnFn: silentSound.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(silentSound.calls[0].args[15].includes('sound-name'), false)
})

test('deliverLinuxNotification: sound hints suppressed when plugin audio/TTS is playing', async () => {
  for (const opts of [
    { audioFile: '/tmp/custom.wav' },
    { ttsPlaying: true },
    { pluginAudio: true },
  ]) {
    const run = makeSpawn({ stdout: '(uint32 6,)' })
    await deliverLinuxNotification({
      title: 't',
      kind: 'success',
      soundName: 'message-new-instant',
      soundFile: '/tmp/alert.opus',
      env: BUS_ENV,
      spawnFn: run.spawnFn,
      whichFn: whichSet(['gdbus']),
      ...opts,
    })
    const hints = run.calls[0].args[15]
    assert.equal(hints.includes('sound-name'), false)
    assert.equal(hints.includes('sound-file'), false)
  }
})

test('deliverLinuxNotification: localized openLabel is UTF-8 safe and escaped', async () => {
  const run = makeSpawn({ stdout: '(uint32 1,)' })
  await deliverLinuxNotification({
    title: 't',
    clickUrl: 'dsh://session/abc',
    includeDefaultAction: true,
    openLabel: `打开 "会话" '现在' \\`,
    env: BUS_ENV,
    spawnFn: run.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(run.calls[0].args[14], "['default', '打开 \"会话\" \\'现在\\' \\\\']")

  const zh = makeSpawn({ stdout: '(uint32 1,)' })
  await deliverLinuxNotification({
    title: 't',
    clickUrl: 'dsh://session/abc',
    includeDefaultAction: true,
    openLabel: '打开',
    env: BUS_ENV,
    spawnFn: zh.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(zh.calls[0].args[14], "['default', '打开']")

  for (const bad of ['', '   ', '\x00\n\x07']) {
    const fallback = makeSpawn({ stdout: '(uint32 1,)' })
    await deliverLinuxNotification({
      title: 't',
      clickUrl: 'dsh://session/abc',
      includeDefaultAction: true,
      openLabel: bad,
      env: BUS_ENV,
      spawnFn: fallback.spawnFn,
      whichFn: whichSet(['gdbus']),
    })
    assert.equal(fallback.calls[0].args[14], "['default', 'Open']")
  }
})

// ---------------------------------------------------------------- L8 safe approval actions

test('deliverLinuxNotification: opt-in approval actions emitted only when daemon supports actions', async () => {
  const route = makeApprovalSpawn({ notifyId: 77 })
  const rejectToken = 'T'.repeat(24)
  const approveToken = 'A'.repeat(24)
  const res = await deliverLinuxNotification({
    title: 'Approval needed',
    body: 'tool wants permission',
    kind: 'approval',
    sticky: true,
    approvalActions: [
      { op: 'reject', token: rejectToken, key: 'asked-1', label: '拒绝' },
      { label: '批准一次', action: { op: 'approve', token: approveToken, key: 'asked-1', callId: 'call-1', sessionId: 'sess-1', toolName: 'pwsh', argsHash: 'a'.repeat(16) } },
    ],
    env: BUS_ENV,
    spawnFn: route.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(res.ok, true)
  assert.equal(res.id, 77)
  assert.equal(res.approvalActionsAttached, true)
  // probe happened before Notify
  assert.equal(route.calls.length, 3)
  assert.ok(route.calls[0].args.includes('org.freedesktop.Notifications.GetServerInformation'))
  assert.ok(route.calls[1].args.includes('org.freedesktop.Notifications.GetCapabilities'))
  const notifyCall = route.calls[2]
  assert.ok(notifyCall.args.includes('org.freedesktop.Notifications.Notify'))
  assert.equal(notifyCall.args[14], "['reject', '拒绝', 'approve', '批准一次']")
  assert.ok(notifyCall.args[15].includes("'resident': <true>"))
  // No tokens/secrets anywhere in the D-Bus argv
  for (const a of notifyCall.args) {
    assert.equal(String(a).includes(rejectToken), false)
    assert.equal(String(a).includes(approveToken), false)
  }
  assert.equal(pendingLinuxActionCount(), 1)
  const reject = takeLinuxNotificationAction(77, 'reject')
  assert.deepEqual(reject, { op: 'reject', token: rejectToken, key: 'asked-1', label: '拒绝' })
  assert.equal(takeLinuxNotificationAction(77, 'reject'), null, 'single-use map entry')
  const approve = takeLinuxNotificationAction(77, 'approve')
  assert.equal(approve.op, 'approve')
  assert.equal(approve.token, approveToken)
  assert.equal(approve.callId, 'call-1')
  assert.equal(approve.sessionId, 'sess-1')
  assert.equal(approve.toolName, 'pwsh')
  assert.equal(approve.argsHash, 'a'.repeat(16))
  assert.equal(pendingLinuxActionCount(), 0)
})

test('deliverLinuxNotification: approval actions fall back cleanly without actions capability', async () => {
  const route = makeApprovalSpawn({ caps: ['body'], notifyId: 15 })
  const res = await deliverLinuxNotification({
    title: 'Approval',
    kind: 'approval',
    approvalActions: [
      { op: 'reject', token: 'T'.repeat(24), key: 'asked-1', label: '拒绝' },
      { op: 'approve', token: 'A'.repeat(24), key: 'asked-1', label: '批准' },
    ],
    env: BUS_ENV,
    spawnFn: route.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(res.ok, true)
  assert.equal(res.id, 15)
  assert.equal(res.approvalActionsAttached, false)
  const notifyCall = route.calls.find((c) => c.args.includes('org.freedesktop.Notifications.Notify'))
  assert.equal(notifyCall.args[14], '[]')
  assert.equal(pendingLinuxActionCount(), 0)
  assert.equal(takeLinuxNotificationAction(15, 'reject'), null)

  // probe failure also falls back cleanly
  resetLinuxNotifyState()
  const failed = makeApprovalSpawn({ capsError: 'dbus unavailable', notifyId: 16 })
  const res2 = await deliverLinuxNotification({
    title: 'Approval',
    kind: 'approval',
    includeDefaultAction: true,
    clickUrl: 'dsh://session/abc',
    approvalActions: [{ op: 'reject', token: 'R'.repeat(24), key: 'asked-2', label: '拒绝' }],
    env: BUS_ENV,
    spawnFn: failed.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(res2.ok, true)
  assert.equal(res2.approvalActionsAttached, false)
  const notifyCall2 = failed.calls.find((c) => c.args.includes('org.freedesktop.Notifications.Notify'))
  assert.equal(notifyCall2.args[14], "['default', 'Open']")
  assert.equal(pendingLinuxActionCount(), 0)
})

test('deliverLinuxNotification: malformed approval actions skipped, max 3, opaque dedup keys', async () => {
  const route = makeApprovalSpawn({ notifyId: 21 })
  const res = await deliverLinuxNotification({
    title: 'Approval',
    kind: 'approval',
    approvalActions: [
      { op: 'exec', label: 'Run shell' },
      { op: 'reject', token: 'X'.repeat(24), label: '\x00\x07' },
      { op: 'reject', token: 'T'.repeat(24), key: 'asked-1', label: '拒绝' },
      { op: 'reject', token: 'U'.repeat(24), key: 'asked-1', label: '拒绝二' },
      { op: 'approve', token: 'A'.repeat(24), key: 'asked-1', label: '批准' },
      { op: 'open-approval', token: 'O'.repeat(24), key: 'asked-1', label: '查看' },
    ],
    env: BUS_ENV,
    spawnFn: route.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(res.approvalActionsAttached, true)
  const notifyCall = route.calls.find((c) => c.args.includes('org.freedesktop.Notifications.Notify'))
  assert.equal(
    notifyCall.args[14],
    "['reject', '拒绝', 'reject-2', '拒绝二', 'approve', '批准']",
  )
  const raw = notifyCall.args.join(' ')
  assert.equal(raw.includes('T'.repeat(24)), false)
  assert.equal(raw.includes('U'.repeat(24)), false)
  assert.equal(raw.includes('A'.repeat(24)), false)
  assert.equal(raw.includes('O'.repeat(24)), false)
  assert.equal(raw.includes('asked-1'), false)
  assert.equal(pendingLinuxActionCount(), 1)
  // max 3 actions only stored
  assert.deepEqual(takeLinuxNotificationAction(21, 'reject'), {
    op: 'reject',
    token: 'T'.repeat(24),
    key: 'asked-1',
    label: '拒绝',
  })
  assert.equal(takeLinuxNotificationAction(21, 'reject-2').token, 'U'.repeat(24))
  assert.equal(takeLinuxNotificationAction(21, 'approve').token, 'A'.repeat(24))
  assert.equal(pendingLinuxActionCount(), 0)
})

test('deliverLinuxNotification: default action and approval actions can coexist', async () => {
  const route = makeApprovalSpawn({ notifyId: 22 })
  await deliverLinuxNotification({
    title: 't',
    kind: 'approval',
    clickUrl: 'dsh://session/abc',
    includeDefaultAction: true,
    openLabel: '查看',
    approvalActions: [{ op: 'reject', token: 'T'.repeat(24), key: 'a', label: '拒绝' }],
    env: BUS_ENV,
    spawnFn: route.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  const notifyCall = route.calls.find((c) => c.args.includes('org.freedesktop.Notifications.Notify'))
  assert.equal(notifyCall.args[14], "['default', '查看', 'reject', '拒绝']")
  assert.equal(pruneLinuxNotificationActions(22), true)
  assert.equal(pendingLinuxActionCount(), 0)
})

test('createLinuxActionMonitor: dispatches structured action payload and prunes on NotificationClosed', async () => {
  const route = makeApprovalSpawn({ notifyId: 88 })
  const first = await deliverLinuxNotification({
    title: 'Approval 88',
    kind: 'approval',
    sticky: true,
    approvalActions: [
      { op: 'reject', token: 'T'.repeat(24), key: 'asked-88', label: '拒绝' },
      { op: 'approve', token: 'A'.repeat(24), key: 'asked-88', label: '批准' },
    ],
    env: BUS_ENV,
    spawnFn: route.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(first.id, 88)
  assert.equal(pendingLinuxActionCount(), 1)

  const child = makeChild({ neverClose: true })
  const events = []
  const closes = []
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn: () => child,
    onAction: (event) => events.push(event),
    onClose: (event) => closes.push(event),
  })
  assert.equal(mon.start().started, true)
  assert.equal(mon.track(88, { sessionId: 'sess-88' }), true)
  child.stdout.write(actionLine(88, 'reject'))
  await flush()
  assert.equal(events.length, 1)
  assert.equal(events[0].id, 88)
  assert.equal(events[0].notificationId, 88)
  assert.equal(events[0].actionKey, 'reject')
  assert.deepEqual(events[0].action, {
    op: 'reject',
    token: 'T'.repeat(24),
    key: 'asked-88',
    label: '拒绝',
  })
  assert.deepEqual(events[0].meta, { sessionId: 'sess-88' })
  assert.equal(pendingLinuxActionCount(), 1, 'approve action still pending until clicked/closed')
  assert.equal(takeLinuxNotificationAction(88, 'reject'), null)
  assert.equal(takeLinuxNotificationAction(88, 'approve').op, 'approve')
  assert.equal(pendingLinuxActionCount(), 0)

  // Second notification -> NotificationClosed prunes stale action map + emits onClose
  const route2 = makeSpawn({ stdout: '(uint32 89,)' })
  const second = await deliverLinuxNotification({
    title: 'Approval 89',
    kind: 'approval',
    approvalActions: [{ op: 'reject', token: 'U'.repeat(24), key: 'asked-89', label: '拒绝' }],
    env: BUS_ENV,
    spawnFn: route2.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(second.id, 89)
  assert.equal(pendingLinuxActionCount(), 1)
  mon.track(89, { sessionId: 'sess-89' })
  child.stdout.write(closedLine(89, 2))
  await flush()
  assert.equal(closes.length, 1)
  assert.equal(closes[0].notificationId, 89)
  assert.equal(closes[0].reason, 2)
  assert.deepEqual(closes[0].meta, { sessionId: 'sess-89' })
  assert.equal(pendingLinuxActionCount(), 0)

  // Untracked NotificationClosed still prunes its action map
  const route3 = makeSpawn({ stdout: '(uint32 90,)' })
  const third = await deliverLinuxNotification({
    title: 'Approval 90',
    kind: 'approval',
    approvalActions: [{ op: 'reject', token: 'V'.repeat(24), key: 'asked-90', label: '拒绝' }],
    env: BUS_ENV,
    spawnFn: route3.spawnFn,
    whichFn: whichSet(['gdbus']),
  })
  assert.equal(third.id, 90)
  assert.equal(pendingLinuxActionCount(), 1)
  child.stdout.write(closedLine(90, 2))
  await flush()
  assert.equal(closes.length, 1)
  assert.equal(pendingLinuxActionCount(), 0)
  mon.stop()
  assert.equal(pendingLinuxActionCount(), 0)
})

// ---------------------------------------------------------------- multi-DE DND detection

test('probeLinuxDnd: Cinnamon uses its own gsettings schema and never GNOME', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: 'false\n', code: 0 })
  const res = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'Cinnamon' },
    spawnFn,
    whichFn: whichSet(['gsettings']),
  })
  assert.equal(res.ok, true)
  assert.equal(res.active, true)
  assert.equal(res.source, 'cinnamon-gsettings')
  assert.deepEqual(calls[0].args, [
    'get',
    'org.cinnamon.desktop.notifications',
    'display-notifications',
  ])
  assert.equal(calls[0].args.includes('org.gnome.desktop.notifications'), false)
})

test('probeLinuxDnd: Inhibited failure falls through to GNOME gsettings', async () => {
  const calls = []
  const spawnFn = (cmd, args, options) => {
    calls.push({ cmd, args: [...args], options })
    if (cmd === 'gdbus') return makeChild({ stdout: '', stderr: 'No such property', code: 1 })
    return makeChild({ stdout: 'true\n', code: 0 })
  }
  const res = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'GNOME' },
    spawnFn,
    whichFn: whichSet(['gdbus', 'gsettings']),
  })
  assert.equal(res.ok, true)
  assert.equal(res.active, false)
  assert.equal(res.source, 'gsettings')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, 'gsettings')
  assert.deepEqual(calls[0].args, ['get', 'org.gnome.desktop.notifications', 'show-banners'])
})

test('probeLinuxDnd: SwayNC / XFCE / Mako sources and argv', async () => {
  const sway = makeSpawn({ stdout: 'true\n', code: 0 })
  const r1 = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'sway' },
    spawnFn: sway.spawnFn,
    whichFn: whichSet(['swaync-client']),
  })
  assert.equal(r1.ok, true)
  assert.equal(r1.active, true)
  assert.equal(r1.source, 'swaync')
  assert.deepEqual(sway.calls[0].args, ['-D'])

  const xfce = makeSpawn({ stdout: 'false\n', code: 0 })
  const r2 = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'XFCE' },
    spawnFn: xfce.spawnFn,
    whichFn: whichSet(['xfconf-query']),
  })
  assert.equal(r2.ok, true)
  assert.equal(r2.active, false)
  assert.equal(r2.source, 'xfconf')
  assert.deepEqual(xfce.calls[0].args, ['-c', 'xfce4-notifyd', '-p', '/do-not-disturb'])

  const makoOn = makeSpawn({ stdout: 'do-not-disturb\n', code: 0 })
  const r3 = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'sway' },
    spawnFn: makoOn.spawnFn,
    whichFn: whichSet(['makoctl']),
  })
  assert.equal(r3.ok, true)
  assert.equal(r3.active, true)
  assert.equal(r3.source, 'mako')
  assert.deepEqual(makoOn.calls[0].args, ['mode'])

  const makoOff = makeSpawn({ stdout: 'default\n', code: 0 })
  const r4 = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'sway' },
    spawnFn: makoOff.spawnFn,
    whichFn: whichSet(['makoctl']),
  })
  assert.equal(r4.ok, true)
  assert.equal(r4.active, false)
  assert.equal(r4.source, 'mako')
})

test('probeLinuxDnd: first definitive boolean wins and failures fall through', async () => {
  const calls = []
  const spawnFn = (cmd, args) => {
    calls.push({ cmd, args: [...args] })
    if (cmd === 'dunstctl') return makeChild({ stdout: '', stderr: 'dunst down', code: 1 })
    if (cmd === 'makoctl') return makeChild({ stdout: 'do-not-disturb\n', code: 0 })
    return makeChild({ stdout: '', code: 1 })
  }
  const res = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'sway' },
    spawnFn,
    whichFn: whichSet(['dunstctl', 'makoctl']),
  })
  assert.equal(res.ok, true)
  assert.equal(res.active, true)
  assert.equal(res.source, 'mako')
  assert.deepEqual(calls.map((c) => c.cmd), ['makoctl'])

  const allFail = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'sway' },
    spawnFn: (cmd, args) => makeChild({ stdout: '', stderr: `${cmd}-boom`, code: 2 }),
    whichFn: whichSet(['dunstctl', 'makoctl']),
  })
  assert.equal(allFail.ok, false)
  assert.equal(allFail.active, null)
  assert.equal(allFail.source, 'dunstctl')
  assert.match(allFail.error, /dunstctl-boom/)
})

test('probeLinuxDnd: timeout on one source falls through to next; runnerFn injectable', async () => {
  const calls = []
  const spawnFn = (cmd) => {
    calls.push(cmd)
    if (cmd === 'dunstctl') return makeChild({ neverClose: true })
    if (cmd === 'makoctl') return makeChild({ stdout: 'default\n', code: 0 })
    return makeChild({ stdout: '', code: 1 })
  }
  const res = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'sway' },
    spawnFn,
    whichFn: whichSet(['dunstctl', 'makoctl']),
    timeoutMs: 25,
  })
  assert.equal(res.ok, true)
  assert.equal(res.active, false)
  assert.equal(res.source, 'mako')
  assert.deepEqual(calls, ['makoctl'])

  const injected = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'GNOME' },
    whichFn: whichSet(['gsettings']),
    runnerFn: async (cmd, args) => {
      assert.equal(cmd, 'gsettings')
      assert.deepEqual(args, ['get', 'org.gnome.desktop.notifications', 'show-banners'])
      return 'false\n'
    },
  })
  assert.equal(injected.ok, true)
  assert.equal(injected.active, true)
  assert.equal(injected.source, 'gsettings')
})

test('detectLinuxEnv: SwayNC / XFCE / Mako DND source detection', () => {
  for (const [desktop, bins, expected] of [
    ['i3', ['swaync-client'], 'swaync'],
    ['XFCE', ['xfconf-query'], 'xfconf'],
    ['sway', ['makoctl'], 'mako'],
    ['i3', ['gdbus', 'dunstctl'], 'dunstctl'],
    ['i3', ['gdbus'], 'kde-gdbus'],
  ]) {
    const info = detectLinuxEnv({
      env: { ...BUS_ENV, XDG_CURRENT_DESKTOP: desktop },
      whichFn: whichSet(bins),
      fsExistsFn: () => false,
      getuidFn: () => 1,
    })
    assert.equal(info.dndSource, expected, `${desktop}/${bins.join(',')}`)
  }
})

// ---------------------------------------------------------------- ttsRate / preview / voices / qarma

test('speakLinuxText: ttsRate maps to spd-say -r and espeak -s with clamping', async () => {
  const run = async (backend, opts) => {
    const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
    const res = await speakLinuxText({
      text: 'hi',
      env: {},
      spawnFn,
      whichFn: whichSet([backend]),
      ...opts,
    })
    assert.equal(res.ok, true)
    return calls[0].args
  }

  assert.deepEqual(await run('spd-say', { ttsRate: 1.5 }), [
    '--wait',
    '-r',
    '50',
    '--',
    'hi',
  ])
  assert.deepEqual(await run('spd-say', { ttsRate: 0.5 }), ['--wait', '-r', '-50', '--', 'hi'])
  assert.deepEqual(await run('spd-say', { ttsRate: 2.0 }), ['--wait', '-r', '100', '--', 'hi'])
  assert.deepEqual(await run('spd-say', { ttsRate: 9 }), ['--wait', '-r', '100', '--', 'hi'])
  assert.deepEqual(await run('spd-say', { ttsRate: 0.1 }), ['--wait', '-r', '-50', '--', 'hi'])
  assert.deepEqual(await run('spd-say', { ttsRate: 1.25 }), ['--wait', '-r', '25', '--', 'hi'])
  // ttsRate takes precedence over legacy rate; legacy rate still works when ttsRate absent
  assert.deepEqual(await run('spd-say', { ttsRate: 1.5, rate: 90 }), [
    '--wait',
    '-r',
    '50',
    '--',
    'hi',
  ])
  assert.deepEqual(await run('spd-say', { rate: 25 }), ['--wait', '-r', '25', '--', 'hi'])

  assert.deepEqual(await run('espeak-ng', { ttsRate: 0.5 }), ['-s', '88', '--', 'hi'])
  assert.deepEqual(await run('espeak-ng', { ttsRate: 1.0 }), ['-s', '175', '--', 'hi'])
  assert.deepEqual(await run('espeak-ng', { ttsRate: 2.0 }), ['-s', '350', '--', 'hi'])
  assert.deepEqual(await run('espeak', { ttsRate: 5 }), ['-s', '350', '--', 'hi'])
  assert.deepEqual(await run('espeak-ng', { ttsRate: 0.01 }), ['-s', '88', '--', 'hi'])
  assert.deepEqual(await run('espeak-ng', { ttsRate: 'fast' }), ['--', 'hi'])
})

test('previewLinuxSound: validation, canberra-gtk-play --id, synthesized WAV fallback + cleanup', async () => {
  for (const bad of ['', '   ', '../x', 'a b', 'x;rm -rf /', null, undefined, 123]) {
    const { spawnFn, calls } = makeSpawn({ stdout: '', code: 0 })
    const res = await previewLinuxSound(bad, {
      env: {},
      spawnFn,
      whichFn: whichSet(['canberra-gtk-play', 'pw-play']),
    })
    assert.equal(res.ok, false)
    assert.equal(res.error, 'invalid-sound-name')
    assert.equal(calls.length, 0)
  }

  const canberra = makeSpawn({ stdout: '', code: 0 })
  const r1 = await previewLinuxSound('message-new-instant', {
    env: { PATH: '/usr/bin' },
    spawnFn: canberra.spawnFn,
    whichFn: whichSet(['canberra-gtk-play', 'pw-play']),
  })
  assert.equal(r1.ok, true)
  assert.equal(r1.backend, 'canberra-gtk-play')
  assert.equal(canberra.calls[0].cmd, 'canberra-gtk-play')
  assert.equal(canberra.calls[0].options.shell, false)
  assert.deepEqual(canberra.calls[0].args, ['--id', 'message-new-instant'])

  let wavPath = ''
  let wavSig = ''
  const synth = makeSpawn((call) => {
    wavPath = call.args[call.args.length - 1]
    wavSig = readFileSync(wavPath).toString('ascii', 0, 4)
    return { stdout: '', code: 0 }
  })
  const r2 = await previewLinuxSound('dialog-information', {
    env: { PATH: '/usr/bin' },
    spawnFn: synth.spawnFn,
    whichFn: whichSet(['pw-play']),
  })
  assert.equal(r2.ok, true)
  assert.equal(r2.backend, 'pw-play')
  assert.equal(r2.synthesized, true)
  assert.equal(wavSig, 'RIFF')
  assert.equal(existsSync(wavPath), false, 'temporary WAV must be cleaned up')
  assert.equal(synth.calls[0].options.shell, false)
  assert.equal(synth.calls[0].args[0], '--volume')

  const noneSpawn = makeSpawn({ stdout: '', code: 0 })
  const rNone = await previewLinuxSound('None', {
    env: { PATH: '/usr/bin' },
    spawnFn: noneSpawn.spawnFn,
    whichFn: whichSet(['aplay']),
  })
  assert.equal(rNone.ok, true)
  assert.equal(rNone.skipped, true)
  assert.equal(rNone.backend, 'none')
  assert.equal(noneSpawn.calls.length, 0)

  const aplay = makeSpawn({ stdout: '', code: 0 })
  const r3 = await previewLinuxSound('dialog-warning', {
    env: { PATH: '/usr/bin' },
    spawnFn: aplay.spawnFn,
    whichFn: whichSet(['aplay']),
  })
  assert.equal(r3.ok, true)
  assert.equal(r3.backend, 'aplay')
  assert.equal(aplay.calls[0].args[0], '-q')
  assert.equal(existsSync(aplay.calls[0].args[aplay.calls[0].args.length - 1]), false)

  const noPlayer = await previewLinuxSound('dialog-warning', {
    env: {},
    spawnFn: makeSpawn({ stdout: '' }).spawnFn,
    whichFn: whichSet([]),
  })
  assert.equal(noPlayer.ok, false)
  assert.equal(noPlayer.error, 'no-audio-backend')

  let hangPath = ''
  const hang = makeSpawn((call) => {
    hangPath = call.args[call.args.length - 1]
    return makeChild({ neverClose: true })
  })
  const timed = await previewLinuxSound('dialog-warning', {
    env: {},
    spawnFn: hang.spawnFn,
    whichFn: whichSet(['ffplay']),
    timeoutMs: 25,
  })
  assert.equal(timed.ok, false)
  assert.equal(timed.timeout, true)
  assert.equal(hangPath.length > 0, true)
  assert.equal(existsSync(hangPath), false, 'temporary WAV cleaned up after timeout')
})

test('listLinuxVoices: parses spd-say -L and espeak-ng/espeak --voices', async () => {
  const spd = makeSpawn({
    stdout: [
      'Name            Language',
      'en              English',
      'en-US           English (United States)',
      'zh              Chinese (zh)',
      '',
    ].join('\n'),
    code: 0,
  })
  const r1 = await listLinuxVoices({
    env: { PATH: '/usr/bin' },
    spawnFn: spd.spawnFn,
    whichFn: whichSet(['spd-say', 'espeak-ng']),
  })
  assert.equal(r1.ok, true)
  assert.equal(r1.backend, 'spd-say')
  assert.deepEqual(r1.voices, [
    { name: 'English', lang: 'en' },
    { name: 'English (United States)', lang: 'en-US' },
    { name: 'Chinese', lang: 'zh' },
  ])
  assert.deepEqual(spd.calls[0].args, ['-L'])
  assert.equal(spd.calls[0].options.shell, false)

  const espeak = makeSpawn({
    stdout: [
      'Pty Language       Age/Gender VoiceName          File                 Other Languages',
      ' 5  af             --/M      Afrikaans          af                   (af)',
      ' 5  en-gb          --/M      English (Great Britain)  en-gb            (en-gb)',
      '',
    ].join('\n'),
    code: 0,
  })
  const r2 = await listLinuxVoices({
    env: { PATH: '/usr/bin' },
    spawnFn: espeak.spawnFn,
    whichFn: whichSet(['espeak-ng', 'espeak']),
  })
  assert.equal(r2.ok, true)
  assert.equal(r2.backend, 'espeak-ng')
  assert.deepEqual(r2.voices, [
    { name: 'Afrikaans', lang: 'af' },
    { name: 'English (Great Britain)', lang: 'en-gb' },
  ])
  assert.deepEqual(espeak.calls[0].args, ['--voices'])

  const missing = await listLinuxVoices({
    env: {},
    spawnFn: makeSpawn({ stdout: '' }).spawnFn,
    whichFn: whichSet([]),
  })
  assert.equal(missing.ok, false)
  assert.equal(missing.unsupported, true)
  assert.equal(missing.error, 'linux-tts-unavailable')
  assert.deepEqual(missing.voices, [])

  const timed = await listLinuxVoices({
    env: {},
    spawnFn: makeSpawn(() => makeChild({ neverClose: true })).spawnFn,
    whichFn: whichSet(['espeak']),
    timeoutMs: 25,
  })
  assert.equal(timed.ok, false)
  assert.equal(timed.error, 'timeout')
  assert.deepEqual(timed.voices, [])

  const failed = await listLinuxVoices({
    env: {},
    spawnFn: makeSpawn({ stdout: '', stderr: 'list failed', code: 3 }).spawnFn,
    whichFn: whichSet(['espeak']),
  })
  assert.equal(failed.ok, false)
  assert.match(failed.error, /list failed/)
  assert.deepEqual(failed.voices, [])
})

test('pickLinuxAudioFile: qarma fallback uses zenity-style args and cancel codes', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '/home/u/voice.opus\n', code: 0 })
  const res = await pickLinuxAudioFile({
    env: { DISPLAY: ':0', HOME: '/home/u' },
    spawnFn,
    whichFn: whichSet(['qarma']),
  })
  assert.deepEqual(res, {
    ok: true,
    cancelled: false,
    path: '/home/u/voice.opus',
    backend: 'qarma',
  })
  assert.equal(calls[0].cmd, 'qarma')
  assert.equal(calls[0].options.shell, false)
  assert.deepEqual(calls[0].args, [
    '--file-selection',
    '--title',
    'Select an audio file',
    '--file-filter=Audio files | *.wav *.mp3 *.m4a *.wma *.aac *.flac *.ogg *.opus',
  ])

  for (const code of [1, 5]) {
    const cancel = makeSpawn({ stdout: '', code })
    const out = await pickLinuxAudioFile({
      env: { DISPLAY: ':0' },
      spawnFn: cancel.spawnFn,
      whichFn: whichSet(['qarma']),
    })
    assert.equal(out.ok, true)
    assert.equal(out.cancelled, true)
    assert.equal(out.backend, 'qarma')
  }

  // kdialog wins over qarma; qarma used only as fallback
  const both = pickLinuxAudioFile({
    env: { DISPLAY: ':0' },
    spawnFn: makeSpawn({ stdout: '/tmp/a.wav', code: 0 }).spawnFn,
    whichFn: whichSet(['kdialog', 'qarma']),
  })
  assert.equal((await both).backend, 'kdialog')

  const detectQarma = detectLinuxEnv({
    env: BUS_ENV,
    whichFn: whichSet(['qarma']),
    fsExistsFn: () => false,
    getuidFn: () => 1,
  })
  assert.equal(detectQarma.pickerBackend, 'qarma')
})

// ---------------------------------------------------------------- monitor self-healing

test('createLinuxActionMonitor: self-heals past >5 crashes with bounded backoff and degraded state', async () => {
  const children = []
  const { spawnFn } = makeSpawn(() => {
    const child = makeChild({ neverClose: true })
    children.push(child)
    return child
  })
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    restartDelayMs: 5,
    maxRestartDelayMs: 20,
    killGraceMs: 15,
  })
  assert.equal(mon.start().started, true)
  for (let i = 0; i < 8; i++) {
    const prev = children.length
    children[children.length - 1].emit('close', 1, null)
    assert.equal(await waitFor(() => children.length === prev + 1, 1000), true, `restart ${i + 1}`)
    if (i < 4) assert.equal(mon.status().degraded, false, `not degraded after ${i + 1}`)
  }
  assert.equal(children.length, 9)
  const st = mon.status()
  assert.equal(st.restarts, 8)
  assert.equal(st.degraded, true)
  assert.equal(st.running, true)
  // Crash one more time: still retries (no permanent death cap)
  const prev = children.length
  children[children.length - 1].emit('close', 1, null)
  assert.equal(await waitFor(() => children.length === prev + 1, 1000), true)
  assert.equal(mon.status().restarts, 9)
  mon.stop()
  assert.equal(mon.status().running, false)
  assert.equal(mon.status().degraded, false)
})

test('createLinuxActionMonitor: stop sends SIGTERM then escalates to SIGKILL after grace', async () => {
  const child = makeChild({ neverClose: true })
  const { spawnFn } = makeSpawn(() => child)
  const mon = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn,
    killGraceMs: 20,
  })
  mon.start()
  mon.stop()
  assert.deepEqual(child.killSignals, ['SIGTERM'])
  assert.equal(await waitFor(() => child.killSignals.includes('SIGKILL'), 500), true)
  assert.deepEqual(child.killSignals, ['SIGTERM', 'SIGKILL'])

  // Child that exits promptly on SIGTERM is not SIGKILLed
  const polite = makeChild({ neverClose: false })
  const run2 = makeSpawn(() => polite)
  const mon2 = createLinuxActionMonitor({
    ...MONITOR_ENV_OPTS,
    spawnFn: run2.spawnFn,
    killGraceMs: 20,
  })
  mon2.start()
  mon2.stop()
  await sleep(50)
  assert.deepEqual(polite.killSignals, ['SIGTERM'])
})

// ---------------------------------------------------------------- optional live Linux

test('live Linux smoke: detect/probe never throw', { skip: process.platform !== 'linux' }, async () => {
  const info = detectLinuxEnv()
  assert.equal(typeof info.hasSessionBus, 'boolean')
  assert.equal(typeof info.backend, 'string')
  assert.ok(['spd-say', 'espeak-ng', 'espeak', 'none'].includes(info.ttsBackend))
  assert.ok(['zenity', 'kdialog', 'qarma', 'none'].includes(info.pickerBackend))
  assert.equal(typeof info.hasDisplay, 'boolean')
  const dnd = await probeLinuxDnd({ timeoutMs: 500 })
  assert.equal(typeof dnd.ok, 'boolean')
  assert.ok(dnd.active === null || dnd.active === true || dnd.active === false)
  const muted = await deliverLinuxNotification({
    title: 'test',
    env: { ...process.env, DSH_NOTIFICATION_NO_TOAST: '1' },
  })
  assert.equal(muted.ok, true)
  assert.equal(muted.backend, 'no-toast')

  // L2 helpers on real Linux without a GUI / PATH: must fail fast, never hang
  const headlessPick = await pickLinuxAudioFile({ env: {}, timeoutMs: 500 })
  assert.equal(headlessPick.ok, false)
  assert.equal(headlessPick.unsupported, true)
  const skippedTts = await speakLinuxText({ text: '', env: {}, timeoutMs: 500 })
  assert.equal(skippedTts.ok, true)
  assert.equal(skippedTts.skipped, true)
  const noBackendTts = await speakLinuxText({ text: 'hello', env: {}, timeoutMs: 500 })
  assert.equal(noBackendTts.ok, false)
  assert.equal(noBackendTts.unsupported, true)
  assert.deepEqual(
    parseActionInvokedSignal(
      "/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 7, 'default')",
    ),
    { id: 7, actionKey: 'default' },
  )
})
