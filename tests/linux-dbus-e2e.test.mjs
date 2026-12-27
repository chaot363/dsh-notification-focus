// origin: opencode/deepseek-v4.1-flash | 2026-12-27T12:45:00+08:00 | Real headless Linux D-Bus E2E tests for linux-notify.js (isolated python3-gi mock daemon)

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  probeLinuxCapabilities,
  deliverLinuxNotification,
  createLinuxActionMonitor,
  takeLinuxNotificationAction,
  pendingLinuxActionCount,
  resetLinuxNotifyState,
} from '../linux-notify.js'

const E2E_ENABLED = process.platform === 'linux' && process.env.DSH_LINUX_DBUS_E2E === '1'
const SKIP_REASON = process.platform !== 'linux'
  ? `real Linux D-Bus E2E requires Linux (current platform: ${process.platform})`
  : 'set DSH_LINUX_DBUS_E2E=1 and run under dbus-run-session to enable real Linux D-Bus E2E'

const MOCK_SERVER_NAME = 'dsh-e2e-mock'
const MOCK_SERVER_VENDOR = 'DSH'
const MOCK_CAPABILITIES = ['body', 'actions', 'icon-static', 'sound']
const REJECT_TOKEN = 'R'.repeat(24)
const APPROVE_TOKEN = 'A'.repeat(24)
const CLOSE_TOKEN = 'C'.repeat(24)

// Isolated org.freedesktop.Notifications mock daemon (python3-gi / Gio only;
// reads/writes nothing outside its per-run JSONL log file; owned by dbus-run-session).
const MOCK_PY = String.raw`#!/usr/bin/env python3
import json
import os
import sys

try:
    import gi
    gi.require_version('Gio', '2.0')
    from gi.repository import Gio, GLib
except Exception as exc:
    sys.stderr.write('PYGOBJECT_MISSING: %s\n' % exc)
    sys.stderr.flush()
    sys.exit(3)

if len(sys.argv) < 2:
    sys.stderr.write('usage: mock_notifications.py <log_path>\n')
    sys.stderr.flush()
    sys.exit(2)

log_path = sys.argv[1]

XML = """
<node>
  <interface name="org.freedesktop.Notifications">
    <method name="Notify">
      <arg type="s" name="app_name" direction="in"/>
      <arg type="u" name="replaces_id" direction="in"/>
      <arg type="s" name="app_icon" direction="in"/>
      <arg type="s" name="summary" direction="in"/>
      <arg type="s" name="body" direction="in"/>
      <arg type="as" name="actions" direction="in"/>
      <arg type="a{sv}" name="hints" direction="in"/>
      <arg type="i" name="expire_timeout" direction="in"/>
      <arg type="u" name="id" direction="out"/>
    </method>
    <method name="GetCapabilities">
      <arg type="as" name="capabilities" direction="out"/>
    </method>
    <method name="GetServerInformation">
      <arg type="s" name="name" direction="out"/>
      <arg type="s" name="vendor" direction="out"/>
      <arg type="s" name="version" direction="out"/>
      <arg type="s" name="spec_version" direction="out"/>
    </method>
    <signal name="ActionInvoked">
      <arg type="u" name="id"/>
      <arg type="s" name="action_key"/>
    </signal>
    <signal name="NotificationClosed">
      <arg type="u" name="id"/>
      <arg type="u" name="reason"/>
    </signal>
  </interface>
  <interface name="org.freedesktop.DBus.Introspectable">
    <method name="Introspect">
      <arg type="s" name="xml_data" direction="out"/>
    </method>
  </interface>
  <interface name="org.freedesktop.DBus.Peer">
    <method name="Ping"/>
    <method name="GetMachineId">
      <arg type="s" name="machine_uuid" direction="out"/>
    </method>
  </interface>
</node>
"""

node_info = Gio.DBusNodeInfo.new_for_xml(XML)
counter = {'id': 0}
loop = GLib.MainLoop()
CAPABILITIES = ['body', 'actions', 'icon-static', 'sound']
EMIT_DELAY_MS = 150


def append_entry(entry):
    with open(log_path, 'a', encoding='utf-8') as f:
        f.write(json.dumps(entry, ensure_ascii=False) + '\n')
        f.flush()


def plain_hint(value):
    if hasattr(value, 'unpack'):
        try:
            return value.unpack()
        except Exception:
            pass
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    try:
        return str(value)
    except Exception:
        return None


def emit_action(conn, notify_id, action_key):
    try:
        conn.emit_signal(
            None,
            '/org/freedesktop/Notifications',
            'org.freedesktop.Notifications',
            'ActionInvoked',
            GLib.Variant('(us)', (int(notify_id), str(action_key))),
        )
    except Exception as exc:
        sys.stderr.write('EMIT_ACTION_FAILED: %s\n' % exc)
        sys.stderr.flush()
    return False


def emit_closed(conn, notify_id, reason):
    try:
        conn.emit_signal(
            None,
            '/org/freedesktop/Notifications',
            'org.freedesktop.Notifications',
            'NotificationClosed',
            GLib.Variant('(uu)', (int(notify_id), int(reason))),
        )
    except Exception as exc:
        sys.stderr.write('EMIT_CLOSED_FAILED: %s\n' % exc)
        sys.stderr.flush()
    return False


def schedule_marker_signal(conn, notify_id, summary, action_keys):
    text = str(summary)
    marker = '[e2e:action:'
    start = text.find(marker)
    if start >= 0:
        end = text.find(']', start + len(marker))
        if end > start:
            action_key = text[start + len(marker):end]
            if action_key in action_keys:
                GLib.timeout_add(EMIT_DELAY_MS, emit_action, conn, notify_id, action_key)
        return
    if '[e2e:close]' in text:
        GLib.timeout_add(EMIT_DELAY_MS, emit_closed, conn, notify_id, 2)


def on_method(conn, sender, object_path, interface_name, method_name, parameters, invocation):
    if interface_name == 'org.freedesktop.DBus.Introspectable' and method_name == 'Introspect':
        invocation.return_value(GLib.Variant('(s)', (XML,)))
        return
    if interface_name == 'org.freedesktop.DBus.Peer':
        if method_name == 'GetMachineId':
            invocation.return_value(GLib.Variant('(s)', ('00000000000000000000000000000000',)))
        else:
            invocation.return_value(None)
        return
    if method_name == 'Notify':
        app_name, replaces_id, app_icon, summary, body, actions, hints, expire_timeout = parameters.unpack()
        counter['id'] += 1
        notify_id = counter['id']
        action_keys = [str(a) for a in actions]
        entry = {
            'app_name': app_name,
            'replaces_id': int(replaces_id),
            'app_icon': app_icon,
            'summary': summary,
            'body': body,
            'actions': action_keys,
            'hints': {str(k): plain_hint(v) for k, v in dict(hints).items()} if hints else {},
            'expire_timeout': int(expire_timeout),
            'id': notify_id,
        }
        append_entry(entry)
        invocation.return_value(GLib.Variant('(u)', (notify_id,)))
        schedule_marker_signal(conn, notify_id, summary, action_keys)
        return
    if method_name == 'GetCapabilities':
        invocation.return_value(GLib.Variant('(as)', (CAPABILITIES,)))
        return
    if method_name == 'GetServerInformation':
        invocation.return_value(GLib.Variant('(ssss)', ('dsh-e2e-mock', 'DSH', '1.0', '1.2')))
        return
    invocation.return_value(None)


def on_bus_acquired(conn, name):
    for iface in node_info.interfaces:
        conn.register_object('/org/freedesktop/Notifications', iface, on_method, None, None)


def on_name_acquired(conn, name):
    print('READY', flush=True)


def on_name_lost(conn, name):
    sys.stderr.write('NAME_LOST: %s\n' % name)
    sys.stderr.flush()
    os._exit(2)


def stop_soon():
    loop.quit()
    return False


Gio.bus_own_name(
    Gio.BusType.SESSION,
    'org.freedesktop.Notifications',
    Gio.BusNameOwnerFlags.NONE,
    on_bus_acquired,
    on_name_acquired,
    on_name_lost,
)
GLib.timeout_add_seconds(120, stop_soon)
loop.run()
`

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(predicate, timeoutMs = 4000, intervalMs = 25) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() <= deadline) {
    let ok = false
    try {
      ok = Boolean(predicate())
    } catch {
      ok = false
    }
    if (ok) return true
    if (Date.now() >= deadline) break
    await sleep(intervalMs)
  }
  return false
}

function tailText(text, max = 1600) {
  const s = String(text || '')
  return s.length > max ? s.slice(-max) : s
}

function stopChildProcess(child, graceMs = 800) {
  return new Promise((resolve) => {
    if (
      !child ||
      typeof child.pid === 'undefined' ||
      child.exitCode !== null ||
      child.signalCode !== null
    ) {
      resolve()
      return
    }
    let timer = null
    let killTimer = null
    let done = false
    const finish = () => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      resolve()
    }
    child.once('exit', finish)
    child.once('close', finish)
    try {
      child.kill('SIGTERM')
    } catch {
      finish()
      return
    }
    timer = setTimeout(() => {
      timer = null
      try {
        child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
      killTimer = setTimeout(finish, 200)
    }, graceMs)
  })
}

async function startMockNotifications(tmpDir) {
  if (!String(process.env.DBUS_SESSION_BUS_ADDRESS || '').trim()) {
    throw new Error('DBUS_SESSION_BUS_ADDRESS is not set: run this test under dbus-run-session')
  }
  const scriptPath = join(tmpDir, 'mock_notifications.py')
  const logPath = join(tmpDir, 'notifications.jsonl')
  writeFileSync(scriptPath, MOCK_PY, 'utf8')

  let child
  try {
    child = spawn('python3', [scriptPath, logPath], { stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (err) {
    throw new Error(
      `failed to spawn python3 for the mock Notifications service: ${String(err?.message || err)}`,
    )
  }

  let stdout = ''
  let stderr = ''
  let spawnError = ''
  let exited = false
  let exitDetail = ''

  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    stdout = (stdout + chunk).slice(-16384)
  })
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-16384)
  })
  child.on('error', (err) => {
    spawnError = String(err?.message || err || 'spawn-error')
    exited = true
    exitDetail = 'spawn-error'
  })
  child.on('exit', (code, signal) => {
    exited = true
    exitDetail = `exit=${code} signal=${signal || 'none'}`
  })

  await waitFor(() => stdout.includes('READY') || exited, 10000, 20)
  if (!stdout.includes('READY')) {
    await stopChildProcess(child)
    if (spawnError) {
      throw new Error(`failed to spawn python3 for the mock Notifications service: ${spawnError}`)
    }
    if (/PYGOBJECT_MISSING/.test(stderr)) {
      throw new Error(
        'python3-gi (PyGObject) with Gio/GLib is required for the Linux D-Bus E2E mock; ' +
          `install python3-gi and gir1.2-glib-2.0. stderr: ${tailText(stderr)}`,
      )
    }
    if (exited) {
      throw new Error(
        `mock Notifications service exited before owning org.freedesktop.Notifications (${exitDetail}): ` +
          `${tailText(stderr) || '(no stderr)'}`,
      )
    }
    throw new Error(
      'timed out waiting for the mock Notifications service to own org.freedesktop.Notifications: ' +
        `${tailText(stderr) || '(no stderr)'}`,
    )
  }

  return {
    child,
    logPath,
    scriptPath,
    getStderr: () => stderr,
    stop: () => stopChildProcess(child),
  }
}

function readMockEntries(logPath) {
  let raw
  try {
    raw = readFileSync(logPath, 'utf8')
  } catch (err) {
    if (err && err.code === 'ENOENT') return []
    throw err
  }
  const entries = []
  const lines = raw.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue
    try {
      entries.push(JSON.parse(line))
    } catch (err) {
      throw new Error(`invalid mock notification log JSON on line ${i + 1}: ${err.message}`)
    }
  }
  return entries
}

async function waitForMockEntry(logPath, predicate, label, timeoutMs = 4000) {
  let entries = []
  const found = await waitFor(
    () => {
      entries = readMockEntries(logPath)
      return entries.some(predicate)
    },
    timeoutMs,
    30,
  )
  if (!found) {
    throw new Error(
      `timed out waiting for ${label}; captured=${JSON.stringify(entries).slice(0, 900)}`,
    )
  }
  return entries.find(predicate)
}

function makeE2eEnv() {
  const env = { ...process.env }
  // deliverLinuxNotification intentionally short-circuits when this is set
  // (the CI invocation sets it for the non-E2E suite), so strip it only for
  // direct backend calls in this test.
  delete env.DSH_NOTIFICATION_NO_TOAST
  return env
}

test('real Linux D-Bus E2E (headless mock org.freedesktop.Notifications)', { skip: E2E_ENABLED ? false : SKIP_REASON }, async (t) => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-linux-dbus-e2e-'))
  let mock = null
  let activeMonitor = null
  try {
    mock = await startMockNotifications(tmpDir)
  } catch (err) {
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
    throw err
  }

  t.after(async () => {
    try {
      activeMonitor?.stop()
    } catch {
      /* ignore */
    }
    try {
      await mock.stop()
    } catch {
      /* ignore */
    }
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  const env = makeE2eEnv()

  await t.test('probeLinuxCapabilities gets server info + capabilities over real D-Bus', async () => {
    resetLinuxNotifyState()
    const caps = await probeLinuxCapabilities({ env, timeoutMs: 5000, includeDnd: false })
    assert.equal(caps.backend, 'gdbus', 'expected gdbus backend; ensure libglib2.0-bin/gdbus is installed')
    assert.equal(caps.serverName, MOCK_SERVER_NAME)
    assert.equal(caps.serverVendor, MOCK_SERVER_VENDOR)
    assert.deepEqual(caps.capabilities.slice().sort(), [...MOCK_CAPABILITIES].sort())
    assert.equal(caps.supportsActions, true)
    assert.equal(caps.supportsSound, true)
    assert.equal(caps.supportsBodyMarkup, false)
  })

  await t.test('deliverLinuxNotification preserves UTF-8 labels, rich hints, app icon/name and body', async () => {
    const title = 'DSH E2E rich 提醒'
    const subtitle = '副标题 rich'
    const body = '正文 approval payload'
    const openLabel = '打开 DSH'
    const res = await deliverLinuxNotification({
      title,
      subtitle,
      body,
      kind: 'approval',
      sticky: true,
      appName: 'DSH E2E App',
      appIcon: 'dialog-warning',
      category: 'im.received',
      desktopEntry: 'dsh',
      clickUrl: 'dsh://session/e2e-rich',
      includeDefaultAction: true,
      openLabel,
      soundName: 'message-new-instant',
      approvalActions: [
        { label: '拒绝', action: { op: 'reject', token: REJECT_TOKEN, key: 'asked-e2e' } },
        {
          label: '批准一次',
          action: {
            op: 'approve',
            token: APPROVE_TOKEN,
            key: 'asked-e2e',
            callId: 'call-e2e',
          },
        },
      ],
      env,
      timeoutMs: 8000,
    })
    assert.equal(res.ok, true, `deliver failed: error=${res.error} stderr=${res.stderrTail || ''}`)
    assert.equal(res.backend, 'gdbus')
    assert.ok(Number.isSafeInteger(res.id) && res.id > 0, 'expected positive notification uint32 id')
    assert.equal(res.approvalActionsAttached, true)

    const entry = await waitForMockEntry(mock.logPath, (e) => e.summary === title, 'rich notification')
    assert.equal(entry.app_name, 'DSH E2E App')
    assert.equal(entry.app_icon, 'dialog-warning')
    assert.equal(entry.summary, title)
    assert.equal(entry.body, `${subtitle}\n${body}`)
    assert.equal(entry.expire_timeout, 0)
    assert.equal(entry.hints.urgency, 2)
    assert.equal(entry.hints.category, 'im.received')
    assert.equal(entry.hints['desktop-entry'], 'dsh')
    assert.equal(entry.hints.resident, true)
    assert.equal(entry.hints['sound-name'], 'message-new-instant')
    assert.deepEqual(entry.actions, ['default', openLabel, 'reject', '拒绝', 'approve', '批准一次'])

    const serialized = JSON.stringify(entry)
    assert.equal(serialized.includes(REJECT_TOKEN), false, 'opaque reject token must never cross D-Bus')
    assert.equal(serialized.includes(APPROVE_TOKEN), false, 'opaque approve token must never cross D-Bus')
    assert.equal(serialized.includes('asked-e2e'), false, 'caller key must stay in the in-memory map')
  })

  await t.test('opt-in open/reject/approve actions + NotificationClosed clean pending action maps', async () => {
    resetLinuxNotifyState()
    const events = []
    const closes = []
    const monitor = createLinuxActionMonitor({
      env,
      whichFn: (name) => (name === 'gdbus' ? 'gdbus' : null),
      onAction: (event) => events.push(event),
      onClose: (event) => closes.push(event),
    })
    activeMonitor = monitor
    try {
      const started = monitor.start()
      assert.equal(started.ok, true, `monitor start failed: ${JSON.stringify(started)}`)
      assert.equal(started.started, true)
      await sleep(700)
      assert.equal(monitor.status().running, true, 'gdbus monitor should be running on the session bus')

      // 1) open / default action
      const openRes = await deliverLinuxNotification({
        title: 'E2E open action [e2e:action:default]',
        body: 'click returns to DSH',
        kind: 'success',
        clickUrl: 'dsh://session/e2e-open',
        includeDefaultAction: true,
        openLabel: '打开 DSH',
        env,
        timeoutMs: 8000,
      })
      assert.equal(openRes.ok, true, `open delivery failed: error=${openRes.error}`)
      assert.ok(Number.isSafeInteger(openRes.id) && openRes.id > 0)
      assert.equal(monitor.track(openRes.id, { action: 'open', sessionId: 'sess-e2e-open' }), true)
      assert.equal(
        await waitFor(() => events.length >= 1, 4000),
        true,
        `no ActionInvoked(default); status=${JSON.stringify(monitor.status())}`,
      )
      let ev = events[0]
      assert.equal(ev.notificationId, openRes.id)
      assert.equal(ev.actionKey, 'default')
      assert.equal(ev.action, null)
      assert.deepEqual(ev.meta, { action: 'open', sessionId: 'sess-e2e-open' })

      // 2) reject approval action
      const rejRes = await deliverLinuxNotification({
        title: 'E2E reject action [e2e:action:reject]',
        body: 'reject this tool call',
        kind: 'approval',
        approvalActions: [
          { label: '拒绝', action: { op: 'reject', token: REJECT_TOKEN, key: 'asked-reject' } },
        ],
        env,
        timeoutMs: 8000,
      })
      assert.equal(rejRes.ok, true, `reject delivery failed: error=${rejRes.error}`)
      assert.equal(rejRes.approvalActionsAttached, true)
      assert.equal(pendingLinuxActionCount(), 1)
      assert.equal(monitor.track(rejRes.id, { action: 'reject', sessionId: 'sess-e2e-reject' }), true)
      assert.equal(
        await waitFor(() => events.length >= 2, 4000),
        true,
        `no ActionInvoked(reject); status=${JSON.stringify(monitor.status())}`,
      )
      ev = events[1]
      assert.equal(ev.notificationId, rejRes.id)
      assert.equal(ev.actionKey, 'reject')
      assert.equal(ev.action?.op, 'reject')
      assert.equal(ev.action?.token, REJECT_TOKEN)
      assert.equal(ev.action?.key, 'asked-reject')
      assert.equal(ev.meta?.sessionId, 'sess-e2e-reject')
      assert.equal(takeLinuxNotificationAction(rejRes.id, 'reject'), null, 'action payload is single-use')
      assert.equal(pendingLinuxActionCount(), 0)

      // 3) approve approval action
      const appRes = await deliverLinuxNotification({
        title: 'E2E approve action [e2e:action:approve]',
        body: 'approve this tool call once',
        kind: 'approval',
        approvalActions: [
          {
            label: '批准一次',
            action: {
              op: 'approve',
              token: APPROVE_TOKEN,
              key: 'asked-approve',
              callId: 'call-e2e',
            },
          },
        ],
        env,
        timeoutMs: 8000,
      })
      assert.equal(appRes.ok, true, `approve delivery failed: error=${appRes.error}`)
      assert.equal(appRes.approvalActionsAttached, true)
      assert.equal(pendingLinuxActionCount(), 1)
      assert.equal(monitor.track(appRes.id, { action: 'approve', sessionId: 'sess-e2e-approve' }), true)
      assert.equal(
        await waitFor(() => events.length >= 3, 4000),
        true,
        `no ActionInvoked(approve); status=${JSON.stringify(monitor.status())}`,
      )
      ev = events[2]
      assert.equal(ev.notificationId, appRes.id)
      assert.equal(ev.actionKey, 'approve')
      assert.equal(ev.action?.op, 'approve')
      assert.equal(ev.action?.token, APPROVE_TOKEN)
      assert.equal(ev.action?.callId, 'call-e2e')
      assert.equal(takeLinuxNotificationAction(appRes.id, 'approve'), null, 'action payload is single-use')
      assert.equal(pendingLinuxActionCount(), 0)

      // 4) NotificationClosed prunes pending action payloads
      const closeRes = await deliverLinuxNotification({
        title: 'E2E close prune [e2e:close]',
        body: 'close this notification',
        kind: 'approval',
        approvalActions: [
          { label: '拒绝', action: { op: 'reject', token: CLOSE_TOKEN, key: 'asked-close' } },
        ],
        env,
        timeoutMs: 8000,
      })
      assert.equal(closeRes.ok, true, `close delivery failed: error=${closeRes.error}`)
      assert.equal(closeRes.approvalActionsAttached, true)
      assert.equal(pendingLinuxActionCount(), 1)
      assert.equal(monitor.track(closeRes.id, { action: 'close', sessionId: 'sess-e2e-close' }), true)
      assert.equal(
        await waitFor(() => closes.length >= 1, 4000),
        true,
        `no NotificationClosed; status=${JSON.stringify(monitor.status())}`,
      )
      const closed = closes[0]
      assert.equal(closed.notificationId, closeRes.id)
      assert.equal(closed.reason, 2)
      assert.deepEqual(closed.meta, { action: 'close', sessionId: 'sess-e2e-close' })
      assert.equal(pendingLinuxActionCount(), 0, 'NotificationClosed must prune pending action maps')
      assert.equal(takeLinuxNotificationAction(closeRes.id, 'reject'), null)
    } finally {
      try {
        monitor.stop()
      } catch {
        /* ignore */
      }
      activeMonitor = null
      await sleep(150)
    }
    assert.equal(monitor.status().running, false)
    assert.equal(monitor.status().stopped, true)
    assert.equal(pendingLinuxActionCount(), 0)
  })

  await t.test('createLinuxActionMonitor self-heals past >5 crashes and receives a real ActionInvoked', async () => {
    resetLinuxNotifyState()
    const children = []
    const events = []
    let spawnCount = 0
    const monitor = createLinuxActionMonitor({
      env,
      whichFn: (name) => (name === 'gdbus' ? 'gdbus' : null),
      spawnFn: (command, args, opts) => {
        const child = spawn(command, args, opts)
        children.push(child)
        spawnCount += 1
        if (spawnCount <= 6) {
          setTimeout(() => {
            try {
              child.kill('SIGKILL')
            } catch {
              /* ignore */
            }
          }, 20)
        }
        return child
      },
      onAction: (event) => events.push(event),
      restartDelayMs: 15,
      maxRestartDelayMs: 60,
      killGraceMs: 100,
    })

    try {
      const started = monitor.start()
      assert.equal(started.ok, true, `self-heal monitor start failed: ${JSON.stringify(started)}`)
      assert.equal(started.started, true)

      const recovered = await waitFor(() => spawnCount >= 7 && monitor.status().running, 8000)
      const status = monitor.status()
      assert.equal(
        recovered,
        true,
        `monitor did not recover after crashes: spawns=${spawnCount} status=${JSON.stringify(status)}`,
      )
      assert.ok(spawnCount >= 7, `expected >=7 spawns, got ${spawnCount}`)
      assert.ok(status.restarts >= 6, `expected >=6 restarts, got ${status.restarts}`)
      assert.equal(status.running, true)
      assert.equal(status.degraded, true)

      // Let the recovered gdbus monitor subscribe before the mock emits signals.
      await sleep(700)
      assert.equal(monitor.status().running, true, 'recovered monitor must stay alive')

      const res = await deliverLinuxNotification({
        title: 'E2E self-heal recovered [e2e:action:default]',
        body: 'recovered monitor should receive this',
        kind: 'success',
        clickUrl: 'dsh://session/e2e-self-heal',
        includeDefaultAction: true,
        openLabel: '打开 DSH',
        env,
        timeoutMs: 8000,
      })
      assert.equal(res.ok, true, `self-heal delivery failed: error=${res.error}`)
      assert.ok(Number.isSafeInteger(res.id) && res.id > 0)
      assert.equal(monitor.track(res.id, { sessionId: 'sess-e2e-self-heal' }), true)

      assert.equal(
        await waitFor(() => events.length >= 1, 5000),
        true,
        `recovered monitor missed real ActionInvoked; spawns=${spawnCount} status=${JSON.stringify(monitor.status())} mockStderr=${tailText(mock.getStderr())}`,
      )
      const ev = events[0]
      assert.equal(ev.notificationId, res.id)
      assert.equal(ev.actionKey, 'default')
      assert.equal(ev.action, null)
      assert.deepEqual(ev.meta, { sessionId: 'sess-e2e-self-heal' })
      assert.equal(monitor.status().running, true)
      assert.ok(spawnCount >= 7)
    } finally {
      try {
        monitor.stop()
      } catch {
        /* ignore */
      }
      await sleep(120)
      for (const child of children) {
        if (child && child.exitCode === null && child.signalCode === null) {
          try {
            child.kill('SIGKILL')
          } catch {
            /* ignore */
          }
        }
      }
    }
    assert.equal(monitor.status().running, false)
    assert.equal(monitor.status().stopped, true)
    assert.equal(pendingLinuxActionCount(), 0)
  })
})
