// origin: gemlatch/w080-w2c | 2026-12-30T00:00:00+08:00 | 0.8.0 W2-C tests: dismiss-toast.ps1, Linux CloseNotification, approval responseMs & dismissal hook

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import {
  deliverLinuxNotification,
  closeLinuxNotification,
  lookupLinuxNotificationId,
  clearLinuxReplacesTag,
  pendingLinuxActionCount,
  resetLinuxNotifyState,
} from '../linux-notify.js'
import {
  createApprovalFlow,
  computeApprovalResponseMs,
} from '../approval-flow.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const DISMISS_PS1 = join(root, 'dismiss-toast.ps1')

const BUS_ENV = {
  PATH: '/usr/bin:/bin',
  DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
  XDG_CURRENT_DESKTOP: 'GNOME',
}

function makeChild({ stdout = '', stderr = '', code = 0, neverClose = false, emitError = null } = {}) {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.killed = false
  child.kill = (signal) => {
    child.killed = true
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

function whichSet(names) {
  const set = new Set(names)
  return (name) => (set.has(name) ? `/usr/bin/${name}` : null)
}

test.beforeEach(() => {
  resetLinuxNotifyState()
})

// ---------------------------------------------------------------- 1. dismiss-toast.ps1

test('dismiss-toast.ps1: exists, 100% pure ASCII with NO UTF-8 BOM, contains required WinRT calls', () => {
  assert.ok(existsSync(DISMISS_PS1), 'dismiss-toast.ps1 must exist')
  const buf = readFileSync(DISMISS_PS1)
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
  assert.equal(hasBom, false, 'dismiss-toast.ps1 MUST NOT have UTF-8 BOM')
  for (let i = 0; i < buf.length; i++) {
    assert.ok(buf[i] <= 0x7f, `non-ASCII byte 0x${buf[i].toString(16)} at offset ${i}`)
  }
  const text = buf.toString('ascii')
  assert.ok(text.includes('[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]'))
  assert.ok(text.includes('::History.Remove($Tag, $Group, $Aumid)'))
  assert.ok(text.includes('::History.RemoveGroup($Group, $Aumid)'))
  assert.ok(text.includes('[switch]$AllForGroup'))
  assert.ok(!/Invoke-Expression/i.test(text), 'must not use Invoke-Expression')
})

test('dismiss-toast.ps1: parses cleanly in Windows PowerShell 5.1 and rejects invalid inputs fail-closed (exit 2)', { skip: process.platform !== 'win32' }, () => {
  // Parse syntax via PowerShell 5.1 Parser
  const parseCmd = "$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:TEST_PS1_PATH, [ref]$null, [ref]$e); if ($e.Count -gt 0) { $e | ForEach-Object { $_.Message }; exit 1 }; exit 0"
  const parseRes = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', parseCmd], {
    encoding: 'utf8',
    timeout: 15000,
    env: { ...process.env, TEST_PS1_PATH: DISMISS_PS1 },
  })
  assert.equal(parseRes.status, 0, `PS 5.1 parse error: ${parseRes.stdout} ${parseRes.stderr}`)

  const runDismiss = (args) =>
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', DISMISS_PS1, ...args], {
      encoding: 'utf8',
      timeout: 15000,
    })

  // Missing Aumid -> exit 2
  assert.equal(runDismiss(['-Tag', 'tag1', '-Group', 'grp1']).status, 2)
  // Aumid > 128 chars -> exit 2
  assert.equal(runDismiss(['-Aumid', 'a'.repeat(129), '-Tag', 'tag1', '-Group', 'grp1']).status, 2)
  // Invalid Tag chars (injection attempt) -> exit 2
  assert.equal(runDismiss(['-Aumid', 'DshNotification', '-Tag', 'bad;calc', '-Group', 'grp1']).status, 2)
  assert.equal(runDismiss(['-Aumid', 'DshNotification', '-Tag', '../escape', '-Group', 'grp1']).status, 2)
  assert.equal(runDismiss(['-Aumid', 'DshNotification', '-Tag', 'a'.repeat(65), '-Group', 'grp1']).status, 2)
  // Missing Tag without -AllForGroup -> exit 2
  assert.equal(runDismiss(['-Aumid', 'DshNotification', '-Group', 'grp1']).status, 2)
  // Invalid Group chars -> exit 2
  assert.equal(runDismiss(['-Aumid', 'DshNotification', '-Tag', 'tag1', '-Group', 'bad group!']).status, 2)
  assert.equal(runDismiss(['-Aumid', 'DshNotification', '-Group', 'g'.repeat(65), '-AllForGroup']).status, 2)
})

// ---------------------------------------------------------------- 2. Linux closeLinuxNotification

test('closeLinuxNotification: resolves id from replacesIdCache by (tag, group), spawns gdbus CloseNotification with shell:false, and prunes caches', async () => {
  const { spawnFn, calls } = makeSpawn((call) => {
    const method = call.args[call.args.indexOf('--method') + 1]
    if (method === 'org.freedesktop.Notifications.GetServerInformation') {
      return { stdout: "('notify-osd', 'Canonical', '1.0', '1.2')\n", code: 0 }
    }
    if (method === 'org.freedesktop.Notifications.GetCapabilities') {
      return { stdout: "(['actions', 'body'],)\n", code: 0 }
    }
    if (method === 'org.freedesktop.Notifications.Notify') {
      return { stdout: '(uint32 42,)\n', code: 0 }
    }
    if (method === 'org.freedesktop.Notifications.CloseNotification') {
      return { stdout: '()\n', code: 0 }
    }
    return { stdout: '', code: 0 }
  })

  const delivered = await deliverLinuxNotification({
    title: 'Approval needed',
    body: 'Run command',
    kind: 'approval',
    tag: 'appr-1',
    group: 'dsh-approval',
    approvalActions: [
      { action: { op: 'reject', token: 'tok1', key: 'asked-1' }, label: 'Reject' },
    ],
    env: BUS_ENV,
    spawnFn,
    whichFn: whichSet(['gdbus']),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
  })
  assert.equal(delivered.ok, true)
  assert.equal(delivered.id, 42)
  assert.equal(lookupLinuxNotificationId('appr-1', 'dsh-approval'), 42)
  assert.equal(lookupLinuxNotificationId('appr-1'), 42)
  assert.equal(pendingLinuxActionCount(), 1)

  const beforeCloseCalls = calls.length
  const closed = await closeLinuxNotification({
    tag: 'appr-1',
    group: 'dsh-approval',
    env: BUS_ENV,
    spawnFn,
    whichFn: whichSet(['gdbus']),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
  })

  assert.equal(closed.ok, true)
  assert.equal(closed.id, 42)
  assert.equal(closed.code, 0)
  assert.equal(calls.length, beforeCloseCalls + 1)

  const closeCall = calls[calls.length - 1]
  assert.equal(closeCall.cmd, 'gdbus')
  assert.deepEqual(closeCall.args, [
    'call',
    '--session',
    '--dest',
    'org.freedesktop.Notifications',
    '--object-path',
    '/org/freedesktop/Notifications',
    '--method',
    'org.freedesktop.Notifications.CloseNotification',
    '42',
  ])
  assert.equal(closeCall.options.shell, false)
  assert.equal(closeCall.options.env.DBUS_SESSION_BUS_ADDRESS, BUS_ENV.DBUS_SESSION_BUS_ADDRESS)

  // Both replacesIdCache and notificationActionMaps must be pruned
  assert.equal(lookupLinuxNotificationId('appr-1', 'dsh-approval'), null)
  assert.equal(pendingLinuxActionCount(), 0)
})

test('closeLinuxNotification: skips cleanly without spawning when id/tag is not found or invalid', async () => {
  const { spawnFn, calls } = makeSpawn({ stdout: '()\n', code: 0 })

  const r1 = await closeLinuxNotification({ tag: 'missing-tag', group: 'dsh-approval', env: BUS_ENV, spawnFn })
  assert.equal(r1.ok, true)
  assert.equal(r1.skipped, 'not-found')
  assert.equal(r1.id, null)

  const r2 = await closeLinuxNotification({ id: 0, env: BUS_ENV, spawnFn })
  assert.equal(r2.ok, true)
  assert.equal(r2.skipped, 'not-found')

  const r3 = await closeLinuxNotification({ id: -5, env: BUS_ENV, spawnFn })
  assert.equal(r3.ok, true)
  assert.equal(r3.skipped, 'not-found')

  const r4 = await closeLinuxNotification({ id: 'not-a-number', env: BUS_ENV, spawnFn })
  assert.equal(r4.ok, true)
  assert.equal(r4.skipped, 'not-found')

  assert.equal(calls.length, 0, 'must not spawn gdbus when notification id is not found')
})

test('closeLinuxNotification: fails open on spawn error and timeout without throwing', async () => {
  const errSpawn = makeSpawn({ emitError: new Error('ENOENT gdbus') })
  const resErr = await closeLinuxNotification({
    id: 99,
    env: BUS_ENV,
    spawnFn: errSpawn.spawnFn,
    whichFn: whichSet(['gdbus']),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
  })
  assert.equal(resErr.ok, false)
  assert.equal(resErr.id, 99)
  assert.match(resErr.error, /ENOENT/)
  assert.equal(resErr.timeout, false)

  const hangSpawn = makeSpawn({ neverClose: true })
  const resTimeout = await closeLinuxNotification({
    id: 100,
    env: BUS_ENV,
    spawnFn: hangSpawn.spawnFn,
    whichFn: whichSet(['gdbus']),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
    timeoutMs: 40,
  })
  assert.equal(resTimeout.ok, false)
  assert.equal(resTimeout.id, 100)
  assert.equal(resTimeout.timeout, true)
  assert.equal(resTimeout.error, 'timeout')
})

test('clearLinuxReplacesTag: clears cached tag cleanly', async () => {
  const { spawnFn } = makeSpawn({ stdout: '(uint32 77,)\n', code: 0 })
  await deliverLinuxNotification({
    title: 'T',
    body: 'B',
    tag: 'tag-x',
    group: 'grp-y',
    env: BUS_ENV,
    spawnFn,
    whichFn: whichSet(['gdbus']),
    fsExistsFn: (p) => p === '/run/user/1000/bus',
    getuidFn: () => 1000,
  })
  assert.equal(lookupLinuxNotificationId('tag-x', 'grp-y'), 77)
  assert.equal(clearLinuxReplacesTag('tag-x', 'grp-y'), true)
  assert.equal(lookupLinuxNotificationId('tag-x', 'grp-y'), null)
  assert.equal(clearLinuxReplacesTag('tag-x', 'grp-y'), false)
})

// ---------------------------------------------------------------- 3. approval-flow.js responseMs & dismissal hook

function makeMockHost(overrides = {}) {
  return {
    pendingApprovals: new Map(),
    suppressedApprovals: new Map(),
    pendingToolArgsCapture: new Map(),
    rejectWaiters: new Map(),
    approveWaiters: new Map(),
    rejectStore: { issue: () => 'tok', revokeKey: () => {} },
    approveStore: { issue: () => 'atok', revokeKey: () => {} },
    toolArgsKey: (sid, base) => JSON.stringify([sid || '', base || '']),
    diag: () => {},
    actionDiag: () => {},
    effectiveLanguage: 'en',
    formatApproval: (toolName, reason) => ({ kind: 'approval', title: toolName, subtitle: '', body: reason || '' }),
    shouldDeliver: () => false,
    APPROVAL_GRACE_MS: 6000,
    scheduleGraceTimer: () => {},
    QUIET_START: '',
    QUIET_END: '',
    QUIET_DAYS: [],
    snoozeUntil: 0,
    ALWAYS_NOTIFY: false,
    focusState: {},
    ...overrides,
  }
}

test('computeApprovalResponseMs: clamps to 0..86400000 and prefers monotonic delta', () => {
  assert.equal(computeApprovalResponseMs({ at: 1000, atMono: 500 }, { nowMono: 2345.6 }), 1846)
  assert.equal(computeApprovalResponseMs({ at: 1000 }, { now: 3500 }), 2500)
  // Negative clock skew -> clamped to 0
  assert.equal(computeApprovalResponseMs({ at: 5000 }, { now: 1000 }), 0)
  // Huge delta -> clamped to 86400000
  assert.equal(computeApprovalResponseMs({ at: 1000 }, { now: 1000 + 200000000 }), 86400000)
})

test('approval-flow: handleApprovalDecided computes clamped responseMs, fires dismissal hook fire-and-forget, and records timing fail-open', async () => {
  const dismissCalls = []
  const timingCalls = []
  const host = makeMockHost({
    dismissToastForApproval: (key, pending) => {
      dismissCalls.push({ key, pending })
      return Promise.reject(new Error('async-dismiss-boom'))
    },
    recordApprovalResponseMs: (payload) => {
      timingCalls.push(payload)
    },
  })
  const flow = createApprovalFlow(host)
  flow.fireApprovalNotice({
    id: 'asked-123',
    callId: 'call-1',
    toolName: 'bash',
    reason: 'run script',
    sessionId: 'sess-1',
  })

  const key = host.toolArgsKey('sess-1', 'call-1')
  const pending = host.pendingApprovals.get(key)
  assert.ok(pending, 'pending approval should be recorded')
  assert.equal(typeof pending.at, 'number')
  assert.equal(typeof pending.atMono, 'number')

  const res = flow.handleApprovalDecided(
    { type: 'approval/decided', data: { id: 'asked-123', outcome: 'allowed-once' } },
    { nowMono: pending.atMono + 4200 },
  )

  assert.equal(res.settled, true)
  assert.equal(res.key, key)
  assert.equal(res.responseMs, 4200)
  assert.equal(host.pendingApprovals.has(key), false)

  assert.equal(dismissCalls.length, 1)
  assert.equal(dismissCalls[0].key, key)
  assert.equal(dismissCalls[0].pending.askedId, 'asked-123')

  assert.equal(timingCalls.length, 1)
  assert.deepEqual(timingCalls[0], { key, sessionId: 'sess-1', responseMs: 4200 })

  // Let any rejected fire-and-forget promise settle without unhandledRejection
  await new Promise((r) => setImmediate(r))
})

test('approval-flow: settlePending supports onApprovalDecidedDismiss + historyStore.updateResponseMs and never throws on hook failure', () => {
  const historyUpdates = []
  let dismissInvoked = false
  const host = makeMockHost({
    onApprovalDecidedDismiss: () => {
      dismissInvoked = true
      throw new Error('sync-dismiss-boom')
    },
    historyStore: {
      updateResponseMs: (payload) => {
        historyUpdates.push(payload)
        throw new Error('history-boom')
      },
    },
  })
  const flow = createApprovalFlow(host)
  const key = host.toolArgsKey('sess-2', 'call-2')
  host.pendingApprovals.set(key, {
    key: 'call-2',
    callId: 'call-2',
    toolName: 'bash',
    reason: '',
    at: 10000,
    sessionId: 'sess-2',
    askedId: 'asked-999',
  })

  const res = flow.settlePending('asked-999', { now: 10000 + 999999999 })
  assert.equal(res.settled, true)
  assert.equal(res.responseMs, 86400000)
  assert.equal(dismissInvoked, true)
  assert.equal(historyUpdates.length, 1)
  assert.deepEqual(historyUpdates[0], { key, sessionId: 'sess-2', responseMs: 86400000 })

  // Settling an unknown id returns settled: false cleanly
  const miss = flow.settlePending('asked-unknown')
  assert.equal(miss.settled, false)
  assert.equal(miss.responseMs, null)
})
