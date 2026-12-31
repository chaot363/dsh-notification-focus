// origin: w1-win-posix/deepseek-v4.1-flash | 2026-12-27T20:28:00+08:00 | 0.7.4 Round-03 W1: F-08 async DND StartTime, F-16 stale grace reset, F-10 play-file thresholds, F-15 POSIX action mailbox
process.env.DSH_NOTIFICATION_NO_TOAST = '1'

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  createDndWatcher, getParentStartTimeUtcTicks,
  readOwnProcessStartTicksFromOs, warmParentStartTimeUtcTicks,
} from '../system-dnd.js'
import {
  actionFilePath, actionTempFilePath, resolveActionTempDir, ACTION_FILE_NAME,
} from '../pause-actions.js'
import { createApprovalFlow } from '../approval-flow.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const readRoot = (name) => readFileSync(resolve(root, name), 'utf8')

const VALID_LINE = JSON.stringify({
  ok: true, source: 'wnf', active: true, level: 1,
  profile: null, error: null, at: 1797091182346,
})

// ── F-08: non-blocking async OS StartTime lookup ────────────────────────────
test('F-08 source: system-dnd.js has no spawnSync and caches async OS StartTime lookup', () => {
  const src = readRoot('system-dnd.js')
  assert.ok(!/\bspawnSync\b/.test(src), 'system-dnd.js must not use blocking spawnSync')
  assert.ok(src.includes("from 'node:child_process'"))
  assert.ok(src.includes('readOwnProcessStartTicksFromOs'))
  assert.ok(src.includes('StartTime.ToUniversalTime().Ticks'))
  assert.ok(src.includes('ownStartPromise'), 'async lookup must be cached as a Promise')
  assert.ok(src.includes('warmParentStartTimeUtcTicks'), 'async warm-up entry must be exported')
  assert.ok(src.includes('.unref()'), 'optional probe child must be unrefed so it never keeps Host alive')
})

test('F-08 behavior: no-arg getParentStartTimeUtcTicks never blocks; warm-up resolves valid ticks', async () => {
  const t0 = Date.now()
  const first = getParentStartTimeUtcTicks()
  const elapsed = Date.now() - t0
  assert.match(first, /^[1-9]\d{17}$/, 'no-arg ticks must be a .NET UTC ticks string: ' + first)
  assert.ok(elapsed < 1500, 'no-arg call must return immediately, not block on PowerShell: ' + elapsed + 'ms')
  const second = getParentStartTimeUtcTicks()
  assert.equal(first, second, 'no-arg ticks must stay stable across calls')
  // Keep the Node 20/22 test-runner event loop alive while awaiting the unref'd warm-up probe.
  const keepAlive = setInterval(() => {}, 50)
  let warmed = ''
  try {
    warmed = await warmParentStartTimeUtcTicks()
  } finally {
    clearInterval(keepAlive)
  }
  assert.match(warmed, /^[1-9]\d{17}$/, 'warm-up must return valid ticks: ' + warmed)
})

test('F-08 async lookup: spawn is non-blocking/cached and timeout/error fail-open to empty string', async () => {
  let spawned = 0
  const fakeSpawn = (exe, args, opts) => {
    spawned += 1
    assert.ok(String(exe).endsWith('powershell.exe'))
    assert.ok(args.join(' ').includes('StartTime.ToUniversalTime().Ticks'))
    assert.equal(opts.windowsHide, true)
    assert.deepEqual(opts.stdio, ['ignore', 'pipe', 'ignore'])
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.stdout.setEncoding = () => {}
    child.stdout.unref = () => {}
    child.stderr.unref = () => {}
    child.unref = () => {}
    child.kill = () => {}
    setTimeout(() => {
      child.stdout.emit('data', '639337200000000000\n')
      child.emit('close', 0)
    }, 20)
    return child
  }
  const t0 = Date.now()
  const pending = readOwnProcessStartTicksFromOs({
    cache: false, platform: 'win32', pid: 1234, env: { WINDIR: 'C:\\Windows' },
    spawnFn: fakeSpawn, timeoutMs: 1000,
  })
  assert.ok(Date.now() - t0 < 200, 'lookup must return a pending Promise without blocking')
  assert.equal(spawned, 1)
  assert.equal(await pending, '639337200000000000')

  const hangingSpawn = () => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {}
    return child
  }
  const keepHang = setInterval(() => {}, 10)
  try {
    assert.equal(await readOwnProcessStartTicksFromOs({
      cache: false, platform: 'win32', pid: 1, env: {}, spawnFn: hangingSpawn, timeoutMs: 25,
    }), '', 'timeout must fail-open to empty string')
  } finally {
    clearInterval(keepHang)
  }

  assert.equal(await readOwnProcessStartTicksFromOs({
    cache: false, platform: 'win32', pid: 1, env: {},
    spawnFn: () => { throw new Error('spawn failed') }, timeoutMs: 25,
  }), '', 'spawn throw must fail-open to empty string')

  let nonWinSpawned = 0
  assert.equal(await readOwnProcessStartTicksFromOs({
    cache: false, platform: 'linux', pid: 1, env: {}, spawnFn: () => { nonWinSpawned += 1 },
  }), '', 'non-Windows must short-circuit to empty string')
  assert.equal(nonWinSpawned, 0)
})

// ── F-16: first valid DND line resets startup grace to normal stale window ──
function makeFakeTimers() {
  const timers = []
  let seq = 0
  return {
    setTimeoutFn(fn, ms) {
      const timer = { id: ++seq, fn, ms, cleared: false, unref() {} }
      timers.push(timer)
      return timer
    },
    clearTimeoutFn(timer) { if (timer) timer.cleared = true },
    live() { return timers.filter((t) => !t.cleared) },
  }
}

test('F-16: first valid line immediately replaces 30s startup grace with 15s stale window', () => {
  const timers = makeFakeTimers()
  let now = 0
  const children = []
  const spawnFn = () => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.killed = false
    child.kill = () => { child.killed = true }
    child.unref = () => {}
    children.push(child)
    return child
  }
  const watcher = createDndWatcher({
    spawn: spawnFn,
    powershellExe: 'powershell.exe',
    scriptPath: 'dnd-state.ps1',
    intervalMs: 5000,
    parentPid: 1234,
    onState: () => {},
    onDiag: () => {},
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    nowMs: () => now,
  })

  watcher.start()
  assert.equal(timers.live().length, 1)
  assert.equal(timers.live()[0].ms, 30000, 'startup grace before first line must be 30s')

  now = 1000
  children[0].stdout.emit('data', VALID_LINE + '\n')
  assert.equal(timers.live().length, 1, 'only one watchdog timer may remain')
  assert.equal(timers.live()[0].ms, 15000, 'first line must immediately switch to the 15s stale window')

  const watchdog = timers.live()[0]
  watchdog.cleared = true
  now = 16001 // 15001ms since the first line > 15000ms stale window, well below 30s grace
  watchdog.fn()
  assert.equal(children[0].killed, true, 'stale must trigger after 15s, not wait for the 30s grace')
  assert.equal(watcher.getState().active, null, 'stale must fail-open to unknown')
  watcher.stop()
})

// ── F-10: play-file.ps1 slow-start thresholds + ASCII-only/no-BOM guard ─────
test('F-10: play-file.ps1 stays pure ASCII/no BOM, relaxes to 8s/10s, keeps MediaFailed + 25s cap', () => {
  const file = resolve(root, 'play-file.ps1')
  const bytes = readFileSync(file)
  assert.ok(bytes.length > 0, 'script must not be empty')
  assert.equal(bytes.filter((b) => b > 127).length, 0, 'play-file.ps1 must remain pure ASCII')
  assert.equal(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, false, 'pure ASCII script must have no BOM')
  const src = bytes.toString('utf8')
  assert.ok(/\$noneGraceSeconds\s*=\s*8\b/.test(src), 'None grace must be 8s')
  assert.ok(/\$nonPlayingGraceSeconds\s*=\s*10\b/.test(src), 'non-Playing grace must be 10s')
  assert.ok(src.includes('AddSeconds(25)'), '25s total deadline must remain')
  const iMedia = src.indexOf('if ($script:PlayMediaFailed) { break }')
  const iNone = src.indexOf('TotalSeconds -gt $noneGraceSeconds')
  const iNonPlaying = src.indexOf('TotalSeconds -gt $nonPlayingGraceSeconds')
  assert.ok(iMedia > 0 && iNone > iMedia && iNonPlaying > iMedia, 'MediaFailed fast-fail must precede slow-start thresholds')
  assert.ok(!/TotalSeconds\s*-gt\s*[24]\b/.test(src), 'old 2s/4s early-exit thresholds must be gone')

  // Read-only PowerShell parser check (never executes the script).
  const candidates = [
    process.env.PWSH_PATH,
    'pwsh',
    join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'),
  ].filter(Boolean)
  const pwsh = candidates.find((candidate) => {
    try { return spawnSync(candidate, ['--version'], { timeout: 10000 }).status === 0 } catch { return false }
  })
  if (pwsh) {
    const quoted = `'${file.replace(/'/g, "''")}'`
    const cmd = `$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile(${quoted},[ref]$t,[ref]$e);if($e.Count -ne 0){foreach($x in $e){[Console]::WriteLine($x.Message)};exit 1};exit 0`
    const r = spawnSync(pwsh, ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', timeout: 30000 })
    assert.equal(r.status, 0, 'play-file.ps1 must parse: ' + String(r.stdout) + String(r.stderr))
  }
})

// ── F-15: POSIX action mailbox path + no watchFile polling ──────────────────
test('F-15 temp dir resolution: POSIX prefers TMPDIR/os.tmpdir and never falls back to cwd', () => {
  const posixDefault = resolveActionTempDir({ env: {}, platform: 'linux' })
  assert.equal(posixDefault, tmpdir(), 'POSIX default must be os.tmpdir()')
  assert.ok(isAbsolute(posixDefault), 'resolution must be absolute: ' + posixDefault)
  assert.notEqual(posixDefault, process.cwd(), 'must not fall back to the process working directory')
  assert.equal(resolveActionTempDir({ env: { TMPDIR: '/custom/tmp' }, platform: 'linux' }), '/custom/tmp')
  assert.equal(resolveActionTempDir({ env: { TMP: '/tmp-fallback' }, platform: 'linux' }), '/tmp-fallback')
  assert.equal(resolveActionTempDir({ env: { TEMP: 'C:\\Temp' }, platform: 'win32' }), 'C:\\Temp')
  assert.equal(resolveActionTempDir({ env: { TMP: 'C:\\Tmp' }, platform: 'win32' }), 'C:\\Tmp')
  assert.ok(isAbsolute(resolveActionTempDir({ env: {}, platform: 'win32' })))

  const explicit = join(tmpdir(), 'w1-action-test')
  assert.equal(actionFilePath({ temp: explicit }), join(explicit, ACTION_FILE_NAME))
  assert.equal(actionTempFilePath({ temp: explicit, pid: 4242 }), join(explicit, ACTION_FILE_NAME + '.tmp.4242'))
  assert.equal(actionFilePath(), join(resolveActionTempDir(), ACTION_FILE_NAME))
})

test('F-15 source: pause-actions/approval-flow contain no cwd fallback; POSIX polling is gated', () => {
  const pauseSrc = readRoot('pause-actions.js')
  const approvalSrc = readRoot('approval-flow.js')
  assert.ok(!/process\.cwd\(\)/.test(pauseSrc), 'pause-actions.js must not reference process.cwd()')
  assert.ok(!/process\.cwd\(\)/.test(approvalSrc), 'approval-flow.js must not reference process.cwd()')
  assert.ok(pauseSrc.includes('tmpdir'), 'pause-actions must use node:os tmpdir()')
  assert.ok(pauseSrc.includes('TMPDIR'), 'pause-actions must prefer TMPDIR on POSIX')
  assert.ok(approvalSrc.includes('resolveActionTempDir'), 'approval-flow must resolve the safe temp dir')
  assert.ok(approvalSrc.includes("effPlatform === 'win32' || explicitChannel"), 'POSIX polling must require an explicit override')
})

function withNoToastUnset(fn) {
  const prev = process.env.DSH_NOTIFICATION_NO_TOAST
  delete process.env.DSH_NOTIFICATION_NO_TOAST
  try { return fn() } finally {
    if (prev === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prev
  }
}

function makeChannelHarness(options = {}) {
  const host = {
    PAUSE_BUTTONS: false,
    APPROVAL_BUTTONS: true,
    CLICK_ENABLED: false,
    actionDiag() {},
    syncLinuxActionMonitor() {},
  }
  const flow = createApprovalFlow(host)
  let effectCalls = 0
  const watched = []
  const unwatched = []
  const ctx = {
    effect(fn) {
      effectCalls += 1
      const result = fn()
      return typeof result === 'function' ? result : () => {}
    },
  }
  const channel = flow.createActionChannel(ctx, {
    ...options,
    watchFile(file, opts, listener) { watched.push({ file, opts, listener }) },
    unwatchFile(file, listener) { unwatched.push({ file, listener }) },
  })
  return { host, channel, watched, unwatched, effectCalls: () => effectCalls }
}

test('F-15 behavior: POSIX never polls watchFile; Windows override or custom path does', () => {
  withNoToastUnset(() => {
    const posix = makeChannelHarness({ platform: 'linux' })
    assert.equal(posix.effectCalls(), 0, 'POSIX must not register a watch effect')
    assert.equal(posix.watched.length, 0, 'POSIX must not install watchFile polling')
    assert.equal(posix.channel.syncActionWatcher({ platform: 'darwin' }), false)
    assert.equal(posix.watched.length, 0, 'POSIX re-sync must still not poll')
    assert.equal(posix.effectCalls(), 0)

    const win = makeChannelHarness({ platform: 'win32' })
    assert.equal(win.effectCalls(), 1, 'Windows platform must register the watcher effect')
    assert.equal(win.watched.length, 1, 'Windows platform must install watchFile')
    assert.equal(win.watched[0].file, win.channel.actionFile)
    assert.equal(win.watched[0].opts.interval, 1000)
    assert.equal(typeof win.watched[0].listener, 'function')
    assert.equal(win.channel.syncActionWatcher({ platform: 'linux' }), false)
    assert.equal(win.unwatched.length, 1, 'switching to POSIX override must dispose the watcher')
    assert.equal(win.unwatched[0].file, win.channel.actionFile)
    assert.equal(win.unwatched[0].listener, win.watched[0].listener)

    assert.equal(win.channel.syncActionWatcher({ platform: 'win32' }), true)
    win.host.APPROVAL_BUTTONS = false
    assert.equal(win.channel.syncActionWatcher({ platform: 'win32' }), false)
    assert.equal(win.unwatched.length, 2, 'disabling action flags must dispose the watcher')

    const custom = join(tmpdir(), 'w1-custom-action-mail.json')
    const customHarness = makeChannelHarness({ platform: 'linux', actionFile: custom })
    assert.equal(customHarness.channel.actionFile, custom)
    assert.equal(customHarness.watched.length, 1, 'explicit custom path must allow polling on POSIX')
    assert.equal(customHarness.watched[0].file, custom)
    assert.equal(customHarness.channel.syncActionWatcher({ platform: 'linux' }), true)
    assert.equal(customHarness.watched.length, 1, 'same explicit path must not double-register')
  })
})

test('F-15 behavior: POSIX channel default actionFile lives under TMPDIR, never cwd', () => {
  const prevTmpdir = process.env.TMPDIR
  const sandbox = mkdtempSync(join(tmpdir(), 'w1-posix-mailbox-'))
  process.env.TMPDIR = sandbox
  try {
    const h = makeChannelHarness({ platform: 'linux' })
    assert.equal(h.channel.actionFile, join(sandbox, ACTION_FILE_NAME))
    assert.notEqual(dirname(h.channel.actionFile), process.cwd())
  } finally {
    if (prevTmpdir === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = prevTmpdir
    rmSync(sandbox, { recursive: true, force: true })
  }
})
