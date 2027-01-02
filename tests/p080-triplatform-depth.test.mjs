// origin: wave-1c/triplatform-depth | Unit tests for 0.8.0 Wave 1C Tri-Platform Native Depth (Linux sandbox/WSLg/Wayland compositors + macOS install hint & TCC deep-link)

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

import {
  detectLinuxSandbox as envDetectLinuxSandbox,
  detectWslgEnvironment as envDetectWslgEnvironment,
  detectWaylandCompositor,
  probeWaylandCompositorDnd,
} from '../linux/environment.js'

import {
  detectLinuxEnv,
  detectLinuxSandbox,
  detectWslgEnvironment,
  probeLinuxDnd,
  probeLinuxCapabilities,
  resetLinuxNotifyState,
} from '../linux-notify.js'

import {
  MACOS_NOTIFICATIONS_SETTINGS_URL,
  MACOS_BREW_TERMINAL_NOTIFIER_CMD,
  getMacosInstallHint,
  openMacosNotificationSettings,
  probeMacosCapabilities,
} from '../macos-notify.js'

function whichSet(names) {
  const set = new Set(names)
  return (name) => (set.has(name) ? `/usr/bin/${name}` : null)
}

function makeChild({ stdout = '', stderr = '', code = 0, emitError = null } = {}) {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = () => true
  if (emitError) {
    setImmediate(() => child.emit('error', emitError))
    return child
  }
  setImmediate(() => {
    if (stdout) child.stdout.write(stdout)
    if (stderr) child.stderr.write(stderr)
    child.stdout.end()
    child.stderr.end()
    setImmediate(() => child.emit('close', code, null))
  })
  return child
}

test.beforeEach(() => {
  resetLinuxNotifyState()
})

// ---------------------------------------------------------------- Linux Sandbox (Flatpak / Snap / Native)

test('detectLinuxSandbox: detects Flatpak via FLATPAK_ID and /.flatpak-info', () => {
  assert.equal(detectLinuxSandbox, envDetectLinuxSandbox)

  const viaEnv = detectLinuxSandbox({ FLATPAK_ID: 'ai.deepseek.dsh' }, { fsExistsFn: () => false })
  assert.deepEqual(viaEnv, {
    kind: 'flatpak',
    portalRequired: true,
    guidanceCode: 'linux_flatpak_portal',
  })

  const viaFile = detectLinuxSandbox({}, { fsExistsFn: (p) => p === '/.flatpak-info' })
  assert.deepEqual(viaFile, {
    kind: 'flatpak',
    portalRequired: true,
    guidanceCode: 'linux_flatpak_portal',
  })
})

test('detectLinuxSandbox: detects Snap via SNAP / SNAP_NAME and native none otherwise', () => {
  const viaSnap = detectLinuxSandbox({ SNAP: '/snap/dsh/current' }, { fsExistsFn: () => false })
  assert.deepEqual(viaSnap, {
    kind: 'snap',
    portalRequired: true,
    guidanceCode: 'linux_snap_portal',
  })

  const viaSnapName = detectLinuxSandbox({ SNAP_NAME: 'dsh' }, { fsExistsFn: () => false })
  assert.deepEqual(viaSnapName, {
    kind: 'snap',
    portalRequired: true,
    guidanceCode: 'linux_snap_portal',
  })

  const native = detectLinuxSandbox({}, { fsExistsFn: () => false })
  assert.deepEqual(native, {
    kind: 'none',
    portalRequired: false,
    guidanceCode: '',
  })

  // Never throws even if fsExistsFn throws
  const resilient = detectLinuxSandbox({}, {
    fsExistsFn: () => {
      throw new Error('EACCES')
    },
  })
  assert.deepEqual(resilient, {
    kind: 'none',
    portalRequired: false,
    guidanceCode: '',
  })
})

// ---------------------------------------------------------------- WSL / WSLg

test('detectWslgEnvironment: distinguishes WSLg, headless WSL, and native Linux', () => {
  assert.equal(detectWslgEnvironment, envDetectWslgEnvironment)

  const wslgMount = detectWslgEnvironment(
    { WSL_DISTRO_NAME: 'Ubuntu-24.04' },
    { fsExistsFn: (p) => p === '/mnt/wslg' },
  )
  assert.deepEqual(wslgMount, {
    isWsl: true,
    isWslg: true,
    guidanceCode: 'linux_wslg_hint',
  })

  const wslgWayland = detectWslgEnvironment(
    { WSL_INTEROP: '/run/WSL/123_interop', WAYLAND_DISPLAY: 'wayland-0' },
    { fsExistsFn: () => false },
  )
  assert.deepEqual(wslgWayland, {
    isWsl: true,
    isWslg: true,
    guidanceCode: 'linux_wslg_hint',
  })

  const wslgPulse = detectWslgEnvironment(
    { WSL_DISTRO_NAME: 'Debian', PULSE_SERVER: 'unix:/mnt/wslg/PulseServer' },
    { fsExistsFn: () => false },
  )
  assert.deepEqual(wslgPulse, {
    isWsl: true,
    isWslg: true,
    guidanceCode: 'linux_wslg_hint',
  })

  const wslHeadless = detectWslgEnvironment(
    { WSL_DISTRO_NAME: 'Ubuntu-22.04' },
    { fsExistsFn: () => false },
  )
  assert.deepEqual(wslHeadless, {
    isWsl: true,
    isWslg: false,
    guidanceCode: 'linux_wsl_no_gui',
  })

  const nativeLinux = detectWslgEnvironment(
    { WAYLAND_DISPLAY: 'wayland-0' },
    { fsExistsFn: () => false },
  )
  assert.deepEqual(nativeLinux, {
    isWsl: false,
    isWslg: false,
    guidanceCode: '',
  })
})

// ---------------------------------------------------------------- Wayland Compositor DND Chain (Hyprland / Niri / River)

test('Wayland compositor DND chain: detects Hyprland, Niri, River and probes daemons with shell:false', async () => {
  assert.equal(detectWaylandCompositor({ HYPRLAND_INSTANCE_SIGNATURE: 'abc123' }), 'hyprland')
  assert.equal(detectWaylandCompositor({ XDG_CURRENT_DESKTOP: 'Hyprland' }), 'hyprland')
  assert.equal(detectWaylandCompositor({ NIRI_SOCKET: '/run/user/1000/niri.sock' }), 'niri')
  assert.equal(detectWaylandCompositor({ XDG_CURRENT_DESKTOP: 'niri' }), 'niri')
  assert.equal(detectWaylandCompositor({ XDG_CURRENT_DESKTOP: 'river' }), 'river')

  // Hyprland via HYPRLAND_INSTANCE_SIGNATURE -> makoctl wins ahead of gdbus
  const hyprCalls = []
  const hyprRes = await probeLinuxDnd({
    env: { PATH: '/usr/bin', HYPRLAND_INSTANCE_SIGNATURE: 'sig-1' },
    whichFn: whichSet(['gdbus', 'makoctl', 'swaync-client']),
    runnerFn: async (cmd, args, meta) => {
      hyprCalls.push({ cmd, args, shell: meta.shell })
      if (cmd === 'makoctl') return { code: 0, stdout: 'do-not-disturb\n' }
      return { code: 1, stdout: '', stderrTail: 'unexpected' }
    },
  })
  assert.equal(hyprRes.ok, true)
  assert.equal(hyprRes.active, true)
  assert.equal(hyprRes.source, 'mako')
  assert.equal(hyprCalls.length, 1)
  assert.equal(hyprCalls[0].cmd, 'makoctl')
  assert.deepEqual(hyprCalls[0].args, ['mode'])
  assert.equal(hyprCalls[0].shell, false)

  // Niri via NIRI_SOCKET -> swaync-client when makoctl is missing
  const niriCalls = []
  const niriRes = await probeLinuxDnd({
    env: { PATH: '/usr/bin', NIRI_SOCKET: '/run/user/1000/niri.sock' },
    whichFn: whichSet(['gdbus', 'swaync-client']),
    runnerFn: async (cmd, args, meta) => {
      niriCalls.push({ cmd, args, shell: meta.shell })
      if (cmd === 'swaync-client') return { code: 0, stdout: 'false\n' }
      return { code: 1, stdout: '' }
    },
  })
  assert.equal(niriRes.ok, true)
  assert.equal(niriRes.active, false)
  assert.equal(niriRes.source, 'swaync')
  assert.equal(niriCalls[0].cmd, 'swaync-client')
  assert.deepEqual(niriCalls[0].args, ['-D'])
  assert.equal(niriCalls[0].shell, false)

  // River via XDG_CURRENT_DESKTOP -> dunstctl when makoctl/swaync-client absent
  const riverCalls = []
  const riverRes = await probeLinuxDnd({
    env: { PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'river' },
    whichFn: whichSet(['dunstctl']),
    spawnFn: (cmd, args, opts) => {
      riverCalls.push({ cmd, args, shell: opts.shell })
      return makeChild({ stdout: 'true\n', code: 0 })
    },
  })
  assert.equal(riverRes.ok, true)
  assert.equal(riverRes.active, true)
  assert.equal(riverRes.source, 'dunstctl')
  assert.equal(riverCalls[0].cmd, 'dunstctl')
  assert.deepEqual(riverCalls[0].args, ['is-paused'])
  assert.equal(riverCalls[0].shell, false)
})

test('probeWaylandCompositorDnd: fail-open when daemon CLI missing or errors (execFileFn injectable)', async () => {
  const missing = await probeWaylandCompositorDnd({
    env: { XDG_CURRENT_DESKTOP: 'Hyprland' },
    whichFn: whichSet([]),
  })
  assert.equal(missing.ok, false)
  assert.equal(missing.active, null)
  assert.equal(missing.compositor, 'hyprland')
  assert.equal(missing.source, 'none')
  assert.equal(missing.error, 'no-dnd-source')

  const execCalls = []
  const failed = await probeWaylandCompositorDnd({
    env: { NIRI_SOCKET: '/run/user/1000/niri.sock' },
    whichFn: whichSet(['makoctl', 'swaync-client']),
    execFileFn: (cmd, args, opts, cb) => {
      execCalls.push({ cmd, args, shell: opts.shell })
      cb(new Error(`${cmd} failed`), '', `${cmd} failed`)
    },
  })
  assert.equal(failed.ok, false)
  assert.equal(failed.active, null)
  assert.equal(failed.compositor, 'niri')
  assert.deepEqual(execCalls.map((c) => c.cmd), ['makoctl', 'swaync-client'])
  assert.ok(execCalls.every((c) => c.shell === false))
})

// ---------------------------------------------------------------- probeLinuxCapabilities additive sandbox & wslg

test('detectLinuxEnv & probeLinuxCapabilities expose additive sandbox and wslg fields cleanly', async () => {
  const env = {
    PATH: '/usr/bin',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
    XDG_CURRENT_DESKTOP: 'Hyprland',
    FLATPAK_ID: 'ai.deepseek.dsh',
    WSL_DISTRO_NAME: 'Ubuntu',
  }
  const fsExistsFn = (p) => p === '/run/user/1000/bus' || p === '/mnt/wslg'
  const info = detectLinuxEnv({
    env,
    whichFn: whichSet(['gdbus', 'makoctl']),
    fsExistsFn,
    getuidFn: () => 1000,
  })
  assert.deepEqual(info.sandbox, {
    kind: 'flatpak',
    portalRequired: true,
    guidanceCode: 'linux_flatpak_portal',
  })
  assert.deepEqual(info.wslg, {
    isWsl: true,
    isWslg: true,
    guidanceCode: 'linux_wslg_hint',
  })
  assert.equal(info.dndSource, 'mako')

  const caps = await probeLinuxCapabilities({
    env,
    whichFn: whichSet(['gdbus', 'makoctl']),
    fsExistsFn,
    getuidFn: () => 1000,
    runnerFn: async (cmd, args) => {
      if (args.includes('org.freedesktop.Notifications.GetServerInformation')) {
        return "('mako', 'emersion', '1.9', '1.2')"
      }
      if (args.includes('org.freedesktop.Notifications.GetCapabilities')) {
        return "(['actions', 'body'],)"
      }
      if (cmd === 'makoctl') return 'default\n'
      return { code: 1, stdout: '' }
    },
  })
  assert.equal(caps.backend, 'gdbus')
  assert.equal(caps.dndSource, 'mako')
  assert.equal(caps.dndStatus, false)
  assert.deepEqual(caps.sandbox, {
    kind: 'flatpak',
    portalRequired: true,
    guidanceCode: 'linux_flatpak_portal',
  })
  assert.deepEqual(caps.wslg, {
    isWsl: true,
    isWslg: true,
    guidanceCode: 'linux_wslg_hint',
  })
})

// ---------------------------------------------------------------- macOS install hint, settings deep-link & M1 truthfulness

test('macOS constants & getMacosInstallHint: missing vs installed terminal-notifier', () => {
  assert.equal(
    MACOS_NOTIFICATIONS_SETTINGS_URL,
    'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
  )
  assert.equal(MACOS_BREW_TERMINAL_NOTIFIER_CMD, 'brew install terminal-notifier')

  const missing = getMacosInstallHint({ hasTerminalNotifier: false, backend: 'osascript' })
  assert.deepEqual(missing, {
    recommended: true,
    command: 'brew install terminal-notifier',
    settingsUrl: MACOS_NOTIFICATIONS_SETTINGS_URL,
    reason: 'click_focus_and_banners',
  })

  const installed = getMacosInstallHint({ hasTerminalNotifier: true, backend: 'terminal-notifier' })
  assert.deepEqual(installed, {
    recommended: false,
    command: '',
    settingsUrl: MACOS_NOTIFICATIONS_SETTINGS_URL,
    reason: '',
  })
})

test('openMacosNotificationSettings: spawns open with allowlisted URL and shell:false on darwin, refuses non-darwin', async () => {
  const darwinCalls = []
  const darwinRes = await openMacosNotificationSettings({
    platform: 'darwin',
    execFileFn: (cmd, args, opts, cb) => {
      darwinCalls.push({ cmd, args, opts })
      cb(null, '', '')
    },
  })
  assert.equal(darwinRes.ok, true)
  assert.equal(darwinRes.opened, true)
  assert.equal(darwinRes.unsupported, false)
  assert.equal(darwinRes.url, MACOS_NOTIFICATIONS_SETTINGS_URL)
  assert.equal(darwinCalls.length, 1)
  assert.equal(darwinCalls[0].cmd, 'open')
  assert.deepEqual(darwinCalls[0].args, [MACOS_NOTIFICATIONS_SETTINGS_URL])
  assert.equal(darwinCalls[0].opts.shell, false)

  for (const nonDarwin of ['linux', 'win32']) {
    let called = false
    const res = await openMacosNotificationSettings({
      platform: nonDarwin,
      execFileFn: () => {
        called = true
      },
    })
    assert.equal(called, false)
    assert.equal(res.ok, false)
    assert.equal(res.opened, false)
    assert.equal(res.unsupported, true)
    assert.equal(res.error, 'unsupported-platform')
  }
})

test('probeMacosCapabilities: surfaces installHint & settingsUrl while upholding M1 truthfulness (supportsActions === false)', async () => {
  const osaCaps = await probeMacosCapabilities({
    env: { HOME: '/Users/tester' },
    whichFn: whichSet(['osascript', 'afplay', 'say']),
    fsExistsFn: () => false,
    fsReadFn: () => JSON.stringify({ data: [] }),
    spawnFn: () => makeChild({ code: 0 }),
  })
  assert.equal(osaCaps.backend, 'osascript')
  assert.equal(osaCaps.settingsUrl, MACOS_NOTIFICATIONS_SETTINGS_URL)
  assert.deepEqual(osaCaps.installHint, {
    recommended: true,
    command: MACOS_BREW_TERMINAL_NOTIFIER_CMD,
    settingsUrl: MACOS_NOTIFICATIONS_SETTINGS_URL,
    reason: 'click_focus_and_banners',
  })
  assert.equal(osaCaps.supportsActions, false)
  assert.equal(osaCaps.supportsAutoDismiss, false)

  const tnCaps = await probeMacosCapabilities({
    env: { HOME: '/Users/tester' },
    whichFn: whichSet(['terminal-notifier', 'osascript', 'afplay', 'say']),
    fsExistsFn: () => false,
    fsReadFn: () => JSON.stringify({ data: [] }),
    spawnFn: () => makeChild({ code: 0 }),
  })
  assert.equal(tnCaps.backend, 'terminal-notifier')
  assert.equal(tnCaps.settingsUrl, MACOS_NOTIFICATIONS_SETTINGS_URL)
  assert.deepEqual(tnCaps.installHint, {
    recommended: false,
    command: '',
    settingsUrl: MACOS_NOTIFICATIONS_SETTINGS_URL,
    reason: '',
  })
  assert.equal(tnCaps.supportsActions, false)
  assert.equal(tnCaps.supportsAutoDismiss, false)
})
