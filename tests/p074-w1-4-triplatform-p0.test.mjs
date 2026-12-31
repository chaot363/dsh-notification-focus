// origin: gemlatch/w1-4 | 2026-12-30 | Wave 1-4 regression tests: macOS & Linux tri-platform P0/P1 reliability
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  resolveMacosBin,
  escapeTerminalNotifierArg,
  deliverMacosNotification,
  playMacosAudio,
  listMacosVoices,
  speakMacosText,
  parseSayVoicesOutput,
  pickMacosAudioFile,
  probeMacosDnd,
  probeMacosFrontmost,
} from '../macos-notify.js'

import {
  WIN_TO_LINUX_SOUND,
  mapSoundToLinuxName,
  busEnvFor,
  detectLinuxEnv,
  deliverLinuxNotification,
  playLinuxAudio,
  speakLinuxText,
  previewLinuxSound,
  pickLinuxAudioFile,
  parseActivationTokenSignal,
  createLinuxActionMonitor,
  raiseLinuxDshWindow,
  probeLinuxDnd,
  probeLinuxCapabilities,
  resetLinuxNotifyState,
} from '../linux-notify.js'

function makeChild({ stdout = '', stderr = '', code = 0, neverClose = false, emitError = null } = {}) {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.killed = false
  child.kill = () => {
    child.killed = true
    return true
  }
  child.unref = () => {}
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const flush = () => new Promise((r) => setImmediate(() => setImmediate(r)))

// ── Part A: macOS P0/P1 fixes ────────────────────────────────────────────────

test('macOS A1: resolveMacosBin finds /opt/homebrew/bin even with empty PATH and preserves bare name only for boolean true mock', () => {
  const brewPath = resolveMacosBin(
    'terminal-notifier',
    { PATH: '' },
    undefined,
    (p) => p === '/opt/homebrew/bin/terminal-notifier',
  )
  assert.equal(brewPath, '/opt/homebrew/bin/terminal-notifier')

  const usrPath = resolveMacosBin(
    'osascript',
    { PATH: '' },
    undefined,
    (p) => p === '/usr/bin/osascript',
  )
  assert.equal(usrPath, '/usr/bin/osascript')

  const bareMock = resolveMacosBin('terminal-notifier', { PATH: '' }, (n) => n === 'terminal-notifier')
  assert.equal(bareMock, 'terminal-notifier')

  const absMock = resolveMacosBin('terminal-notifier', { PATH: '' }, () => '/usr/local/bin/terminal-notifier')
  assert.equal(absMock, '/usr/local/bin/terminal-notifier')

  const missing = resolveMacosBin('terminal-notifier', { PATH: '' }, undefined, () => false)
  assert.equal(missing, null)
})

test('macOS A1: spawn sites use resolved absolute paths for terminal-notifier, afplay, say, osascript, defaults, lsappinfo', async () => {
  const bins = new Set([
    '/opt/homebrew/bin/terminal-notifier',
    '/usr/bin/afplay',
    '/usr/bin/say',
    '/usr/bin/osascript',
    '/usr/bin/defaults',
    '/usr/bin/lsappinfo',
  ])
  const fsExistsFn = (p) => bins.has(p)
  const emptyPathEnv = { HOME: '/Users/tester', PATH: '' }

  const tn = makeSpawn({ code: 0 })
  await deliverMacosNotification({ title: 'Hi', body: 'Body', env: emptyPathEnv, fsExistsFn, spawnFn: tn.spawnFn })
  assert.equal(tn.calls[0].cmd, '/opt/homebrew/bin/terminal-notifier')

  const af = makeSpawn({ code: 0 })
  await playMacosAudio({
    audioFile: '/tmp/a.wav',
    env: emptyPathEnv,
    fsExistsFn,
    statFn: () => ({ isFile: () => true, size: 100 }),
    spawnFn: af.spawnFn,
  })
  assert.equal(af.calls[0].cmd, '/usr/bin/afplay')

  const lv = makeSpawn({ code: 0, stdout: 'Samantha en_US # hi\n' })
  await listMacosVoices({ env: emptyPathEnv, fsExistsFn, spawnFn: lv.spawnFn })
  assert.equal(lv.calls[0].cmd, '/usr/bin/say')

  const sp = makeSpawn({ code: 0 })
  await speakMacosText({ text: 'Hello', env: emptyPathEnv, fsExistsFn, spawnFn: sp.spawnFn })
  assert.equal(sp.calls[0].cmd, '/usr/bin/say')

  const pk = makeSpawn({ code: 0, stdout: '/tmp/a.wav\n' })
  await pickMacosAudioFile({ env: emptyPathEnv, fsExistsFn, spawnFn: pk.spawnFn })
  assert.equal(pk.calls[0].cmd, '/usr/bin/osascript')

  const dn = makeSpawn({ code: 0, stdout: '0\n' })
  await probeMacosDnd({
    env: emptyPathEnv,
    fsExistsFn,
    fsReadFn: () => { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e },
    spawnFn: dn.spawnFn,
  })
  assert.equal(dn.calls[0].cmd, '/usr/bin/defaults')

  const fm = makeSpawn((_call, n) => ({ code: 0, stdout: n === 1 ? 'ASN:0x0-0x1234:' : '"LSDisplayName"="DSH"' }))
  const fmRes = await probeMacosFrontmost({ env: emptyPathEnv, fsExistsFn, spawnFn: fm.spawnFn })
  assert.equal(fm.calls[0].cmd, '/usr/bin/lsappinfo')
  assert.equal(fm.calls[1].cmd, '/usr/bin/lsappinfo')
  assert.equal(fmRes.isDshFront, true)
})

test('macOS A1: deliverMacosNotification falls back to /usr/bin/osascript on ENOENT/EACCES or non-zero exit', async () => {
  const enoentSpawn = makeSpawn((call) => {
    if (call.cmd.includes('terminal-notifier')) {
      const err = new Error('spawn /opt/homebrew/bin/terminal-notifier ENOENT')
      err.code = 'ENOENT'
      return makeChild({ emitError: err })
    }
    return { code: 0 }
  })
  const r1 = await deliverMacosNotification({
    title: 'Done',
    body: 'Task finished',
    env: { PATH: '' },
    fsExistsFn: (p) => p === '/opt/homebrew/bin/terminal-notifier' || p === '/usr/bin/osascript',
    spawnFn: enoentSpawn.spawnFn,
  })
  assert.equal(r1.ok, true)
  assert.equal(r1.backend, 'osascript')
  assert.equal(r1.fallbackFrom, 'terminal-notifier')
  assert.match(r1.fallbackReason, /ENOENT/i)
  assert.equal(enoentSpawn.calls.length, 2)
  assert.equal(enoentSpawn.calls[1].cmd, '/usr/bin/osascript')

  const exitSpawn = makeSpawn((call) => {
    if (call.cmd.includes('terminal-notifier')) return { code: 1, stderr: 'NSException' }
    return { code: 0 }
  })
  const r2 = await deliverMacosNotification({
    title: 'Done',
    body: 'Task finished',
    env: { PATH: '' },
    fsExistsFn: (p) => p === '/opt/homebrew/bin/terminal-notifier' || p === '/usr/bin/osascript',
    spawnFn: exitSpawn.spawnFn,
  })
  assert.equal(r2.ok, true)
  assert.equal(r2.backend, 'osascript')
  assert.equal(r2.fallbackFrom, 'terminal-notifier')
  assert.match(r2.fallbackReason, /exit-1/)
})

test('macOS A2: leading -, [, {, ( escaped for terminal-notifier, __CFBundleIdentifier preferred, no conflicting -open + -activate for dsh://open', async () => {
  assert.equal(escapeTerminalNotifierArg('-flag'), '\\-flag')
  assert.equal(escapeTerminalNotifierArg('[tag]'), '\\[tag]')
  assert.equal(escapeTerminalNotifierArg('{json}'), '\\{json}')
  assert.equal(escapeTerminalNotifierArg('(note)'), '\\(note)')
  assert.equal(escapeTerminalNotifierArg('normal - text'), 'normal - text')

  const s1 = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: '-Alert',
    body: '[Build failed]',
    subtitle: '(ci)',
    clickUrl: 'dsh://open',
    env: { __CFBundleIdentifier: 'com.custom.electron.dsh' },
    whichFn: (n) => (n === 'terminal-notifier' ? '/opt/homebrew/bin/terminal-notifier' : null),
    spawnFn: s1.spawnFn,
  })
  const args1 = s1.calls[0].args
  assert.equal(args1[args1.indexOf('-title') + 1], '\\-Alert')
  assert.equal(args1[args1.indexOf('-message') + 1], '\\[Build failed]')
  assert.equal(args1[args1.indexOf('-subtitle') + 1], '\\(ci)')
  assert.equal(args1.includes('-open'), true)
  assert.equal(args1.includes('-activate'), false, 'dsh://open must not also pass conflicting -activate')

  const s2 = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T',
    body: 'B',
    clickUrl: 'dshnotify://act?op=open&k=1',
    env: { __CFBundleIdentifier: 'com.custom.electron.dsh' },
    whichFn: (n) => (n === 'terminal-notifier' ? '/opt/homebrew/bin/terminal-notifier' : null),
    spawnFn: s2.spawnFn,
  })
  const args2 = s2.calls[0].args
  assert.equal(args2[args2.indexOf('-activate') + 1], 'com.custom.electron.dsh')

  const s3 = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T',
    body: 'B',
    activate: true,
    env: {
      DSH_NOTIFICATION_MACOS_BUNDLE_ID: 'com.override.dsh',
      __CFBundleIdentifier: 'com.custom.electron.dsh',
    },
    whichFn: (n) => (n === 'terminal-notifier' ? '/opt/homebrew/bin/terminal-notifier' : null),
    spawnFn: s3.spawnFn,
  })
  const args3 = s3.calls[0].args
  assert.equal(args3[args3.indexOf('-activate') + 1], 'com.override.dsh')
  assert.equal(args3.includes('-open'), false)
})

test('macOS A3: probeMacosDnd returns tcc-denied immediately without falling through to defaults, and ignores expired assertionDetailsLifetime', async () => {
  const sp = makeSpawn({ code: 0, stdout: '0\n' })
  const eperm = () => { const e = new Error('Operation not permitted'); e.code = 'EPERM'; throw e }
  const tccRes = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: eperm,
    spawnFn: sp.spawnFn,
  })
  assert.equal(tccRes.ok, false)
  assert.equal(tccRes.active, null)
  assert.equal(tccRes.reason, 'tcc-denied')
  assert.equal(sp.calls.length, 0, 'TCC denial must NOT fall through to obsolete defaults key')

  // ModeConfigurations EACCES also returns tcc-denied without calling defaults
  const sp2 = makeSpawn({ code: 0, stdout: '0\n' })
  const mcDenied = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: (p) => {
      if (p.endsWith('Assertions.json')) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }
      const e = new Error('EACCES'); e.code = 'EACCES'; throw e
    },
    spawnFn: sp2.spawnFn,
  })
  assert.equal(mcDenied.ok, false)
  assert.equal(mcDenied.active, null)
  assert.equal(mcDenied.reason, 'tcc-denied')
  assert.equal(sp2.calls.length, 0)

  // Expired assertionDetailsLifetime records are ignored
  const nowMs = Date.parse('2026-12-30T12:00:00Z')
  const expiredDb = JSON.stringify({
    data: [{
      storeAssertionRecords: [
        { assertionDetails: { assertionDetailsLifetime: { endDate: '2026-12-30T11:00:00Z' } } },
        { assertionDetails: { assertionDetailsLifetime: { expirationDate: 600000000 } } }, // Apple CFAbsoluteTime ~2020
      ],
    }],
  })
  const expiredRes = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: () => expiredDb,
    nowFn: () => nowMs,
  })
  assert.equal(expiredRes.ok, true)
  assert.equal(expiredRes.active, false)
  assert.equal(expiredRes.source, 'focus-db')

  const activeDb = JSON.stringify({
    data: [{
      storeAssertionRecords: [
        { assertionDetails: { assertionDetailsLifetime: { endDate: '2026-12-30T11:00:00Z' } } },
        { assertionDetails: { assertionDetailsLifetime: { endDate: '2026-12-30T13:00:00Z' } } },
      ],
    }],
  })
  const activeRes = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: () => activeDb,
    nowFn: () => nowMs,
  })
  assert.equal(activeRes.ok, true)
  assert.equal(activeRes.active, true)
})

test('macOS A4: Unicode VOICE_RE accepts Amélie and CJK voices while rejecting leading dash and shell metachars', async () => {
  const parsed = parseSayVoicesOutput([
    'Amélie              fr_CA    # Bonjour',
    'Ame\u0301lie          fr_FR    # Bonjour NFD',
    '美嘉                 zh_TW    # 你好',
    '-badvoice           en_US    # reject',
    'evil;rm -rf /       en_US    # reject',
  ].join('\n'))
  assert.deepEqual(parsed.map((v) => v.name), ['Amélie', 'Ame\u0301lie', '美嘉'])

  const sp = makeSpawn({ code: 0 })
  await speakMacosText({
    text: 'Bonjour',
    voice: 'Amélie',
    env: {},
    whichFn: (n) => (n === 'say' ? '/usr/bin/say' : null),
    spawnFn: sp.spawnFn,
  })
  assert.deepEqual(sp.calls[0].args, ['-v', 'Amélie', '--', 'Bonjour'])

  const spBad = makeSpawn({ code: 0 })
  await speakMacosText({
    text: 'Hi',
    voice: '-injected',
    env: {},
    whichFn: (n) => (n === 'say' ? '/usr/bin/say' : null),
    spawnFn: spBad.spawnFn,
  })
  assert.deepEqual(spBad.calls[0].args, ['--', 'Hi'])
})

// ── Part B: Linux P0/P1 fixes ────────────────────────────────────────────────

test('Linux B1: stale unix:path= falls back to /run/user/<uid>/bus and busEnvFor injects DBUS_SESSION_BUS_ADDRESS', async () => {
  resetLinuxNotifyState()
  const info = detectLinuxEnv({
    env: { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/stale-bus' },
    whichFn: (n) => (n === 'gdbus' ? '/usr/bin/gdbus' : null),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
  })
  assert.equal(info.hasSessionBus, true)
  assert.equal(info.busAddress, 'unix:path=/run/user/1000/bus')

  const injected = busEnvFor({ PATH: '/usr/bin' }, info)
  assert.equal(injected.DBUS_SESSION_BUS_ADDRESS, 'unix:path=/run/user/1000/bus')

  const sp = makeSpawn({ stdout: '(uint32 5,)\n', code: 0 })
  const res = await deliverLinuxNotification({
    title: 'Hello',
    body: 'World',
    env: { PATH: '/usr/bin' },
    whichFn: (n) => (n === 'gdbus' ? '/usr/bin/gdbus' : null),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
    spawnFn: sp.spawnFn,
  })
  assert.equal(res.ok, true)
  assert.equal(sp.calls[0].options.env.DBUS_SESSION_BUS_ADDRESS, 'unix:path=/run/user/1000/bus')
})

test('Linux B1: deliverLinuxNotification marks ServiceUnknown/NoServer/Connection refused as unsupported:true for Web downgrade', async () => {
  resetLinuxNotifyState()
  const errors = [
    'Error: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: The name org.freedesktop.Notifications was not provided',
    'org.freedesktop.DBus.Error.NoServer',
    'Cannot autolaunch D-Bus without X11 $DISPLAY',
    'Failed to connect to socket /run/user/1000/bus',
    'Connection refused',
  ]
  for (const stderr of errors) {
    const sp = makeSpawn({ code: 1, stderr })
    const res = await deliverLinuxNotification({
      title: 'T',
      body: 'B',
      env: { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' },
      whichFn: (n) => (n === 'gdbus' ? '/usr/bin/gdbus' : null),
      fsExistsFn: (p) => p === '/run/user/1000/bus',
      spawnFn: sp.spawnFn,
    })
    assert.equal(res.ok, false)
    assert.equal(res.unsupported, true, `expected unsupported:true for: ${stderr}`)
  }

  // When notify-send is also present and also fails, still unsupported:true
  const spBothFail = makeSpawn({ code: 1, stderr: 'ServiceUnknown' })
  const resBothFail = await deliverLinuxNotification({
    title: 'T',
    body: 'B',
    env: { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' },
    whichFn: (n) => (n === 'gdbus' || n === 'notify-send' ? `/usr/bin/${n}` : null),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    spawnFn: spBothFail.spawnFn,
  })
  assert.equal(resBothFail.ok, false)
  assert.equal(resBothFail.unsupported, true)
  assert.equal(spBothFail.calls.length, 2)
  assert.equal(spBothFail.calls[1].cmd, 'notify-send')
})

test('Linux B2: WIN_TO_LINUX_SOUND, mapSoundToLinuxName, buildNotifyHints and previewLinuxSound WAV fallback', async () => {
  resetLinuxNotifyState()
  assert.equal(WIN_TO_LINUX_SOUND['Notification.Default'], 'dialog-information')
  assert.equal(mapSoundToLinuxName('Notification.Default'), 'dialog-information')
  assert.equal(mapSoundToLinuxName('Notification.IM'), 'message-new-instant')
  assert.equal(mapSoundToLinuxName('Notification.Mail'), 'message-new-email')
  assert.equal(mapSoundToLinuxName('Notification.Reminder'), 'alarm-clock-elapsed')
  assert.equal(mapSoundToLinuxName('Notification.SMS'), 'message-new-instant')
  assert.equal(mapSoundToLinuxName('Notification.Looping.Alarm'), 'alarm-clock-elapsed')
  assert.equal(mapSoundToLinuxName('Notification.Looping.Call'), 'phone-incoming-call')
  assert.equal(mapSoundToLinuxName('None'), '')
  assert.equal(mapSoundToLinuxName('message-new-instant'), 'message-new-instant')

  // deliverLinuxNotification maps Windows enum into GVariant sound-name hint
  const sp = makeSpawn({ stdout: '(uint32 9,)\n', code: 0 })
  await deliverLinuxNotification({
    title: 'T',
    body: 'B',
    sound: 'Notification.Mail',
    env: { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' },
    whichFn: (n) => (n === 'gdbus' ? '/usr/bin/gdbus' : null),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    spawnFn: sp.spawnFn,
  })
  const hintsArg = sp.calls[0].args[15]
  assert.match(hintsArg, /'sound-name': <'message-new-email'>/)

  // previewLinuxSound short-circuits on None or soundVolume === 0
  const spNone = makeSpawn({ code: 0 })
  const rNone = await previewLinuxSound('None', {
    whichFn: (n) => (n === 'canberra-gtk-play' ? '/usr/bin/canberra-gtk-play' : null),
    spawnFn: spNone.spawnFn,
  })
  assert.equal(rNone.ok, true)
  assert.equal(rNone.skipped, true)
  assert.equal(spNone.calls.length, 0)

  const rMute = await previewLinuxSound('Notification.IM', {
    soundVolume: 0,
    whichFn: (n) => (n === 'canberra-gtk-play' ? '/usr/bin/canberra-gtk-play' : null),
    spawnFn: spNone.spawnFn,
  })
  assert.equal(rMute.ok, true)
  assert.equal(rMute.skipped, true)
  assert.equal(spNone.calls.length, 0)

  // canberra-gtk-play non-zero exit falls back to synthesized WAV player (with -- for ffplay)
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-w14-'))
  try {
    const spFb = makeSpawn((call) => {
      if (call.cmd === 'canberra-gtk-play') return { code: 1, stderr: 'Failed to play sound: File or data not found' }
      return { code: 0 }
    })
    const rFb = await previewLinuxSound('Notification.IM', {
      tmpDir: tmp,
      soundVolume: 75,
      whichFn: (n) => (n === 'canberra-gtk-play' || n === 'ffplay' ? `/usr/bin/${n}` : null),
      spawnFn: spFb.spawnFn,
    })
    assert.equal(rFb.ok, true)
    assert.equal(rFb.backend, 'ffplay')
    assert.equal(rFb.fallbackFrom, 'canberra-gtk-play')
    assert.equal(rFb.synthesized, true)
    assert.deepEqual(spFb.calls[0].args, ['--id', 'message-new-instant'])
    assert.equal(spFb.calls[1].args[spFb.calls[1].args.length - 2], '--')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('Linux B3: ActivationToken parsing/passing, resident clicks stay tracked, healthy reset & close-only listener, raiseLinuxDshWindow', async () => {
  resetLinuxNotifyState()
  assert.deepEqual(
    parseActivationTokenSignal("/org/freedesktop/Notifications: org.freedesktop.Notifications.ActivationToken (uint32 42, 'tok-wayland-1')"),
    { id: 42, token: 'tok-wayland-1' },
  )

  const children = []
  const actions = []
  const closes = []
  const mon = createLinuxActionMonitor({
    env: { PATH: '/usr/bin' },
    whichFn: (n) => (n === 'gdbus' ? '/usr/bin/gdbus' : null),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
    restartDelayMs: 10,
    healthyResetMs: 40,
    spawnFn: (cmd, args, opts) => {
      const c = makeChild({ neverClose: true })
      c._opts = opts
      children.push(c)
      return c
    },
    onAction: (ev) => actions.push(ev),
    onClose: (ev) => closes.push(ev),
  })

  assert.equal(mon.start().ok, true)
  assert.equal(children[0]._opts.env.DBUS_SESSION_BUS_ADDRESS, 'unix:path=/run/user/1000/bus')

  mon.track(42, { sessionId: 'sess-1' })
  // ActivationToken followed by ActionInvoked('default') passes activationToken and keeps tracked alive!
  children[0].stdout.write("/org/freedesktop/Notifications: org.freedesktop.Notifications.ActivationToken (uint32 42, 'tok-wayland-1')\n")
  children[0].stdout.write("/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 42, 'default')\n")
  await flush()
  assert.equal(actions.length, 1)
  assert.equal(actions[0].activationToken, 'tok-wayland-1')
  assert.equal(mon.status().trackedCount, 1, 'default action must keep tracked entry alive for resident notifications')

  // Second click on resident notification still fires!
  children[0].stdout.write("/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 42, 'open')\n")
  await flush()
  assert.equal(actions.length, 2)
  assert.equal(mon.status().trackedCount, 1)

  // Terminal action ('reject') prunes tracked entry
  children[0].stdout.write("/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 42, 'reject')\n")
  await flush()
  assert.equal(actions.length, 3)
  assert.equal(mon.status().trackedCount, 0)

  // Emitting 'exit' alone does NOT trigger restart (close-only listener)
  children[0].emit('exit', 1, null)
  assert.equal(mon.status().running, true)
  assert.equal(mon.status().restarts, 0)

  // Emitting 'close' triggers restart, then staying healthy > healthyResetMs resets restarts to 0
  children[0].emit('close', 1, null)
  assert.equal(mon.status().restarts, 1)
  await sleep(30)
  assert.equal(children.length, 2)
  assert.equal(mon.status().restarts, 1)
  await sleep(60)
  assert.equal(mon.status().restarts, 0, 'restarts must reset to 0 after healthy interval')
  mon.stop()

  // raiseLinuxDshWindow passes XDG_ACTIVATION_TOKEN and shell:false
  const spRaise = makeSpawn({ code: 0 })
  const rRaise = await raiseLinuxDshWindow({
    activationToken: 'tok-wayland-1',
    env: { DISPLAY: ':0' },
    spawnFn: spRaise.spawnFn,
  })
  assert.equal(rRaise.ok, true)
  assert.equal(spRaise.calls[0].cmd, 'xdg-open')
  assert.deepEqual(spRaise.calls[0].args, ['dsh://open'])
  assert.equal(spRaise.calls[0].options.shell, false)
  assert.equal(spRaise.calls[0].options.env.XDG_ACTIVATION_TOKEN, 'tok-wayland-1')
})

test('Linux B4: probeLinuxDnd orders by serverName/desktop, handles XFCE missing property and Mako dnd mode', async () => {
  resetLinuxNotifyState()
  const allBins = (n) => `/usr/bin/${n}`

  // gnome-shell -> gsettings first
  const gnomeOrder = []
  const rGnome = await probeLinuxDnd({
    env: { XDG_CURRENT_DESKTOP: 'GNOME' },
    serverName: 'gnome-shell',
    whichFn: allBins,
    runnerFn: (cmd) => {
      gnomeOrder.push(cmd)
      return { code: 0, stdout: 'false\n' }
    },
  })
  assert.equal(gnomeOrder[0], 'gsettings')
  assert.equal(rGnome.active, true)

  // dunst -> dunstctl first
  const dunstOrder = []
  const rDunst = await probeLinuxDnd({
    env: { XDG_CURRENT_DESKTOP: 'i3' },
    serverName: 'dunst',
    whichFn: allBins,
    runnerFn: (cmd) => {
      dunstOrder.push(cmd)
      return { code: 0, stdout: 'true\n' }
    },
  })
  assert.equal(dunstOrder[0], 'dunstctl')
  assert.equal(rDunst.active, true)

  // SwayNotificationCenter -> swaync-client first
  const swayOrder = []
  await probeLinuxDnd({
    env: {},
    serverName: 'SwayNotificationCenter',
    whichFn: allBins,
    runnerFn: (cmd) => {
      swayOrder.push(cmd)
      return { code: 0, stdout: 'false\n' }
    },
  })
  assert.equal(swayOrder[0], 'swaync-client')

  // mako -> makoctl first, and 'dnd' matches active:true
  const makoOrder = []
  const rMako = await probeLinuxDnd({
    env: {},
    serverName: 'mako',
    whichFn: allBins,
    runnerFn: (cmd) => {
      makoOrder.push(cmd)
      return { code: 0, stdout: 'dnd\n' }
    },
  })
  assert.equal(makoOrder[0], 'makoctl')
  assert.equal(rMako.ok, true)
  assert.equal(rMako.active, true)

  // xfce4-notifyd -> xfconf-query first, and Property ... does not exist -> ok:true, active:false
  const xfceOrder = []
  const rXfce = await probeLinuxDnd({
    env: { XDG_CURRENT_DESKTOP: 'XFCE' },
    serverName: 'xfce4-notifyd',
    whichFn: allBins,
    runnerFn: (cmd) => {
      xfceOrder.push(cmd)
      return { code: 1, stderr: 'Property "/do-not-disturb" does not exist on channel "xfce4-notifyd".' }
    },
  })
  assert.equal(xfceOrder[0], 'xfconf-query')
  assert.equal(rXfce.ok, true)
  assert.equal(rXfce.active, false)
  assert.equal(rXfce.source, 'xfconf')
})

test('Linux B4: pickLinuxAudioFile display error, speakLinuxText voice + zh-Hant/zh mapping, playLinuxAudio ffplay fallback + --', async () => {
  // zenity code 1 with cannot open display -> unsupported, NOT cancelled
  const spPick = makeSpawn({ code: 1, stderr: 'Gtk-WARNING **: cannot open display: :0' })
  const rPick = await pickLinuxAudioFile({
    env: { DISPLAY: ':0' },
    whichFn: (n) => (n === 'zenity' ? '/usr/bin/zenity' : null),
    spawnFn: spPick.spawnFn,
  })
  assert.equal(rPick.ok, false)
  assert.equal(rPick.unsupported, true)
  assert.equal(rPick.cancelled, false)
  assert.equal(rPick.error, 'linux-display-unavailable')

  // speakLinuxText: spd-say voice (-y) and zh-Hant -> zh-TW
  const spSpd = makeSpawn({ code: 0 })
  await speakLinuxText({
    text: '你好',
    lang: 'zh-Hant',
    voice: 'Amélie',
    whichFn: (n) => (n === 'spd-say' ? '/usr/bin/spd-say' : null),
    spawnFn: spSpd.spawnFn,
  })
  assert.deepEqual(spSpd.calls[0].args, ['--wait', '-l', 'zh-TW', '-y', 'Amélie', '--', '你好'])

  // speakLinuxText: espeak-ng zh-Hant -> cmn, explicit voice -> -v <voice>
  const spEspeak = makeSpawn({ code: 0 })
  await speakLinuxText({
    text: '你好',
    lang: 'zh-Hant',
    whichFn: (n) => (n === 'espeak-ng' ? '/usr/bin/espeak-ng' : null),
    spawnFn: spEspeak.spawnFn,
  })
  assert.deepEqual(spEspeak.calls[0].args, ['-v', 'cmn', '--', '你好'])

  const spEspeakVoice = makeSpawn({ code: 0 })
  await speakLinuxText({
    text: 'Bonjour',
    voice: 'Amélie',
    whichFn: (n) => (n === 'espeak-ng' ? '/usr/bin/espeak-ng' : null),
    spawnFn: spEspeakVoice.spawnFn,
  })
  assert.deepEqual(spEspeakVoice.calls[0].args, ['-v', 'Amélie', '--', 'Bonjour'])

  // playLinuxAudio: .m4a uses ffplay with '--' before path
  const spM4a = makeSpawn({ code: 0 })
  const rM4a = await playLinuxAudio({
    audioFile: '/tmp/clip.m4a',
    soundVolume: 80,
    whichFn: (n) => (n === 'pw-play' || n === 'ffplay' ? `/usr/bin/${n}` : null),
    statFn: () => ({ size: 1024 }),
    spawnFn: spM4a.spawnFn,
  })
  assert.equal(rM4a.ok, true)
  assert.equal(rM4a.backend, 'ffplay')
  assert.deepEqual(spM4a.calls[0].args, ['-nodisp', '-autoexit', '-loglevel', 'error', '-volume', '80', '--', '/tmp/clip.m4a'])

  // playLinuxAudio: pw-play decode error falls back to ffplay with '--'
  const spDecode = makeSpawn((call) => {
    if (call.cmd === 'pw-play') return { code: 1, stderr: 'sndfile: failed to open file: unsupported format' }
    return { code: 0 }
  })
  const rDecode = await playLinuxAudio({
    audioFile: '/tmp/weird.mp3',
    soundVolume: 60,
    whichFn: (n) => (n === 'pw-play' || n === 'ffplay' ? `/usr/bin/${n}` : null),
    statFn: () => ({ size: 1024 }),
    spawnFn: spDecode.spawnFn,
  })
  assert.equal(rDecode.ok, true)
  assert.equal(rDecode.backend, 'ffplay')
  assert.equal(rDecode.fallbackFrom, 'pw-play')
  assert.equal(spDecode.calls.length, 2)
  assert.equal(spDecode.calls[1].cmd, 'ffplay')
  assert.equal(spDecode.calls[1].args[spDecode.calls[1].args.length - 2], '--')
})
