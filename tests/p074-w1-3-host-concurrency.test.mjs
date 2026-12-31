// origin: gemlatch/w1-3-host-concurrency | 2026-12-30 | 0.7.4 Wave 1-3 host concurrency, lifecycle, store serialization & POSIX hygiene regressions
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createStateStore } from '../state-store.js'
import { createHistoryStore } from '../history-store.js'
import { createDndWatcher, readOwnProcessStartTicksFromOs } from '../system-dnd.js'
import { createDelivery } from '../delivery.js'
import { resolveActionTempDir } from '../pause-actions.js'

const here = dirname(fileURLToPath(import.meta.url))
const pluginRoot = resolve(here, '..')
const mod = await import('../index.js')

function makeCtx({ waterfallImpl } = {}) {
  const routes = new Map()
  const listeners = new Map()
  const disposers = []
  const ctx = {
    on(event, fn, opts) {
      const list = listeners.get(event) || []
      if (opts && opts.prepend) list.unshift(fn)
      else list.push(fn)
      listeners.set(event, list)
      return () => {
        const arr = listeners.get(event)
        if (!arr) return
        const i = arr.indexOf(fn)
        if (i >= 0) arr.splice(i, 1)
      }
    },
    effect(fn) {
      try {
        const d = fn()
        if (typeof d === 'function') disposers.push(d)
        return d || (() => {})
      } catch { return () => {} }
    },
    logger: { warn() {}, error() {}, info() {}, debug() {} },
    webServer: {
      register(spec) {
        routes.set(spec.path, spec.handler)
        return () => {}
      },
    },
    connection: { requestRejection: () => undefined },
    waterfall: async (name, payload, next) => {
      if (typeof waterfallImpl === 'function') return waterfallImpl(name, payload, next)
      return next ? next() : []
    },
    inject() {},
  }
  const emit = (event, ...args) => {
    const list = (listeners.get(event) || []).slice()
    for (const fn of list) fn(...args)
  }
  const runWaterfall = (event, payload, terminal) => {
    const list = (listeners.get(event) || []).slice()
    let idx = 0
    const next = () => {
      if (idx < list.length) {
        const fn = list[idx++]
        return fn(payload, next)
      }
      return typeof terminal === 'function' ? terminal() : undefined
    }
    return next()
  }
  const dispose = () => {
    for (const d of disposers.splice(0).reverse()) {
      try { d() } catch { /* ignore */ }
    }
  }
  return { ctx, routes, listeners, emit, runWaterfall, dispose }
}

function callRoute(routes, pathName, method = 'GET', body) {
  const handler = routes.get(pathName)
  assert.ok(handler, 'route missing: ' + pathName)
  return new Promise((resolvePromise, reject) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    let out = ''
    const res = {
      statusCode: 200,
      setHeader() {},
      writeHead(code) { this.statusCode = code },
      end(chunk) {
        if (chunk !== undefined && chunk !== null) out += String(chunk)
        resolvePromise({ status: this.statusCode, body: out, json: (() => { try { return JSON.parse(out) } catch { return null } })() })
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

async function flushAsync(ms = 25) {
  await new Promise((r) => setTimeout(r, ms))
}

test('W1-3 #1a: hasLiveBackground ignores kind="schedule" alongside "turn" so completions fire immediately', async () => {
  const delivered = []
  let activityList = [{ kind: 'turn' }, { kind: 'schedule' }]
  const fx = makeCtx({
    waterfallImpl: async (name) => (name === 'workspace/session-activity' ? activityList : []),
  })
  const linuxHook = {
    detectLinuxEnv: () => ({ backend: 'notify-send', hasSessionBus: true, hasDisplay: true }),
    deliverLinuxNotification: async (payload) => { delivered.push(payload); return { ok: true, id: 1 } },
  }
  mod.apply(fx.ctx, { platform: 'linux', channel: 'linux-freedesktop', linuxNotify: linuxHook })
  try {
    await mod.__test.waitForStartupForTest()
    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', {
      enabled: true, minDurationSec: 0, alwaysNotify: true, historyEnabled: false,
    })
    const session = { id: 'sess-sched-1', header: { title: 'Schedule Session' } }
    fx.emit('session/event', session, { type: 'assistant/message', data: { turn: 1, message: 'All done' } })
    fx.emit('session/event', session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await flushAsync(40)
    assert.equal(delivered.length, 1, 'schedule activity must not block completion delivery')

    // Contrast: active subagent DOES hold back completion on first check.
    activityList = [{ kind: 'subagent' }]
    const session2 = { id: 'sess-sub-1', header: { title: 'Subagent Session' } }
    fx.emit('session/event', session2, { type: 'assistant/message', data: { turn: 1, message: 'Waiting' } })
    fx.emit('session/event', session2, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await flushAsync(40)
    assert.equal(delivered.length, 1, 'active subagent must still hold back completion')
  } finally {
    fx.dispose()
  }
})

test('W1-3 #1b: approval/policy="never" and immediate decided with grace=0 never flash spurious approval toast', async () => {
  const delivered = []
  const fx = makeCtx()
  const linuxHook = {
    detectLinuxEnv: () => ({ backend: 'notify-send', hasSessionBus: true, hasDisplay: true }),
    deliverLinuxNotification: async (payload) => { delivered.push(payload); return { ok: true, id: 1 } },
  }
  mod.apply(fx.ctx, { platform: 'linux', channel: 'linux-freedesktop', linuxNotify: linuxHook })
  try {
    await mod.__test.waitForStartupForTest()
    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', {
      enabled: true, approvalGraceMs: 0, alwaysNotify: true, historyEnabled: false,
    })

    // Case 1: explicit approval/policy='never' event suppresses approval/asked
    const sNever = { id: 'sess-never', header: { title: 'Never Policy' } }
    fx.emit('session/event', sNever, { type: 'approval/policy', data: { policy: 'never' } })
    fx.emit('session/event', sNever, {
      type: 'approval/asked',
      data: { id: 'asked-never-1', callId: 'call-never-1', toolName: 'Bash', reason: 'run cmd' },
    })
    await flushAsync(30)
    assert.equal(delivered.length, 0, 'approval/policy=never must not fire approval notification')

    // Case 2: grace=0 + synchronous approval/decided in the same tick suppresses toast via microtask re-check
    const sFast = { id: 'sess-fast-decided', header: { title: 'Fast Decided' } }
    fx.emit('session/event', sFast, {
      type: 'approval/asked',
      data: { id: 'asked-fast-1', callId: 'call-fast-1', toolName: 'Bash', reason: 'run cmd' },
    })
    fx.emit('session/event', sFast, {
      type: 'approval/decided',
      data: { id: 'asked-fast-1', outcome: 'rejected' },
    })
    await flushAsync(30)
    assert.equal(delivered.length, 0, 'grace=0 approval decided synchronously must not flash a toast')

    // Case 3: normal approval with displayReason delivers localized reason cleanly
    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { language: 'en', languageEffective: 'en' })
    const sOk = { id: 'sess-ok-1', header: { title: 'Normal Session' } }
    await fx.runWaterfall('approval/request', {
      callId: 'call-ok-dr',
      toolName: 'Bash',
      sessionId: 'sess-ok-1',
      reason: 'raw internal reason',
      displayReason: { en: 'Run build check', zh: '运行构建检查' },
    }, () => Promise.resolve('pending'))
    await flushAsync(30)
    assert.equal(delivered.length, 1, 'normal approval should deliver')
    assert.ok(String(delivered[0].body || '').includes('Run build check'), 'displayReason[effectiveLanguage] should be preferred: ' + delivered[0].body)
  } finally {
    fx.dispose()
  }
})

test('W1-3 #1c: passive user-questions/request observer notifies CUA approvals without buttons, always calls next(), and deduplicates by callId', async () => {
  const delivered = []
  const fx = makeCtx()
  const linuxHook = {
    detectLinuxEnv: () => ({ backend: 'notify-send', hasSessionBus: true, hasDisplay: true }),
    deliverLinuxNotification: async (payload) => { delivered.push(payload); return { ok: true, id: 1 } },
  }
  mod.apply(fx.ctx, { platform: 'linux', channel: 'linux-freedesktop', linuxNotify: linuxHook })
  try {
    await mod.__test.waitForStartupForTest()
    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', {
      enabled: true, approvalButtons: true, approveEnabled: true, alwaysNotify: true, historyEnabled: false,
    })

    // Non-approval question: passes through next(), no CUA approval notification
    let nextCalled = 0
    const res1 = fx.runWaterfall('user-questions/request', {
      sessionId: 'sess-cua-1',
      callId: 'call-q-plain',
      questions: [{ question: 'Pick a color?', intent: { kind: 'choice' } }],
    }, () => { nextCalled += 1; return 'downstream-result-1' })
    assert.equal(nextCalled, 1)
    assert.equal(res1, 'downstream-result-1')
    await flushAsync(25)
    assert.equal(delivered.length, 0)

    // CUA approval question: passes through next(), fires notification WITHOUT approval buttons
    const res2 = fx.runWaterfall('user-questions/request', {
      sessionId: 'sess-cua-1',
      callId: 'call-cua-1',
      toolName: 'computer',
      questions: [{ question: 'Allow clicking Submit?', intent: { kind: 'approval' } }],
    }, () => { nextCalled += 1; return 'downstream-result-2' })
    assert.equal(nextCalled, 2, 'passive observer must always call next()')
    assert.equal(res2, 'downstream-result-2', 'passive observer must return next() verbatim')
    await flushAsync(30)
    assert.equal(delivered.length, 1)
    assert.deepEqual(delivered[0].approvalActions, [], 'CUA approval notice must not include Linux approvalActions')

    // Deduplication: subsequent tool/call with same (sessionId, callId) must not double-notify
    fx.emit('session/event', { id: 'sess-cua-1', header: { title: 'CUA' } }, {
      type: 'tool/call',
      data: { callId: 'call-cua-1', name: 'ask_user_question', arguments: JSON.stringify({ question: 'Allow clicking Submit?' }) },
    })
    await flushAsync(25)
    assert.equal(delivered.length, 1, 'duplicate callId from tool/call must be deduplicated')
  } finally {
    fx.dispose()
  }
})

test('W1-3 #2a: suppressedApprovals migrates sid on backfill and deletes stale entry on approval/decided', async () => {
  const fx = makeCtx()
  mod.apply(fx.ctx, { platform: 'linux', channel: 'web' })
  try {
    await mod.__test.waitForStartupForTest()
    const oldKey = mod.__test.toolArgsKey('', 'call-sup-1')
    const newKey = mod.__test.toolArgsKey('sess-migrated', 'call-sup-1')
    mod.__test.pendingApprovals.set(oldKey, {
      key: 'call-sup-1',
      callId: 'call-sup-1',
      toolName: 'Bash',
      reason: 'test',
      at: Date.now(),
      sessionId: undefined,
      askedId: undefined,
      locale: 'en',
    })
    mod.__test.suppressedApprovals.set(oldKey, {
      formatted: { kind: 'approval', title: 'T', subtitle: 'S', body: 'B' },
      sid: undefined,
      at: Date.now(),
      locale: 'en',
    })

    // approval/asked arrives with sessionId -> migrates pending & suppressedApprovals with updated sid
    fx.emit('session/event', { id: 'sess-migrated', header: { title: 'Migrated' } }, {
      type: 'approval/asked',
      data: { id: 'asked-sup-1', callId: 'call-sup-1', toolName: 'Bash', reason: 'test' },
    })
    assert.equal(mod.__test.suppressedApprovals.has(oldKey), false, 'old suppressed key must be removed')
    assert.equal(mod.__test.suppressedApprovals.has(newKey), true, 'migrated suppressed key must exist')
    assert.equal(mod.__test.suppressedApprovals.get(newKey).sid, 'sess-migrated', 'migrated entry must update sid')

    // approval/decided arrives -> deletes from both pendingApprovals and suppressedApprovals
    fx.emit('session/event', { id: 'sess-migrated', header: { title: 'Migrated' } }, {
      type: 'approval/decided',
      data: { id: 'asked-sup-1', outcome: 'allowed-once' },
    })
    assert.equal(mod.__test.pendingApprovals.has(newKey), false)
    assert.equal(mod.__test.suppressedApprovals.has(newKey), false, 'approval/decided must delete stale suppressedApprovals entry')
  } finally {
    fx.dispose()
  }
})

test('W1-3 #2e: delivery.js audioQueueEpoch kills active audioChild on clearAudioQueue and ignores stale-epoch exit', async () => {
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  process.env.DSH_NOTIFICATION_NO_TOAST = '0'
  try {
    const spawned = []
    const host = {
      POWERSHELL_EXE: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      PLAY_FILE_SCRIPT: fileURLToPath(import.meta.url), // existing file
      SPEAK_SCRIPT: fileURLToPath(import.meta.url),
      SOUND_VOLUME: 80,
      TTS_RATE: 1.0,
      windowsTtsRateArg: () => 0,
      toUnicodeEscapes: (s) => String(s),
      psEnv: (extra) => ({ ...extra }),
      diag() {},
      actionDiag() {},
      planExternalAudio: ({ audioFile, ttsText }) => ({
        playFile: Boolean(audioFile && !ttsText),
        speak: Boolean(ttsText),
        suppressedFile: false,
      }),
      spawn: () => {
        const child = new EventEmitter()
        child.killed = false
        child.kill = () => { child.killed = true }
        child.unref = () => {}
        spawned.push(child)
        return child
      },
    }
    const deliveryApi = createDelivery(host)
    let job1Failed = 0
    let job2Failed = 0
    deliveryApi.spawnExternalAudio({ audioFile: 'C:\\a.wav' }, () => { job1Failed += 1 })
    assert.equal(spawned.length, 1)
    const child1 = spawned[0]

    // Clear queue during active job1 -> kills child1 and increments epoch
    deliveryApi.clearAudioQueue()
    assert.equal(child1.killed, true, 'clearAudioQueue must kill active audioChild')

    // Enqueue job2 and job3 in the new epoch
    deliveryApi.spawnExternalAudio({ audioFile: 'C:\\b.wav' }, () => { job2Failed += 1 })
    deliveryApi.spawnExternalAudio({ audioFile: 'C:\\c.wav' }, () => {})
    assert.equal(spawned.length, 2, 'job2 starts immediately while job3 waits in queue')

    // Stale child1 exits with non-zero code -> must NOT call job1Failed or prematurely start job3
    child1.emit('exit', 1)
    assert.equal(job1Failed, 0, 'stale-epoch exit must not trigger notifyFail')
    assert.equal(spawned.length, 2, 'stale-epoch exit must not flip audioJobRunning or pump job3')

    // Now job2 finishes -> job3 pumps cleanly
    spawned[1].emit('exit', 0)
    assert.equal(job2Failed, 0)
    assert.equal(spawned.length, 3, 'current-epoch exit must pump job3')
    deliveryApi.clearAudioQueue()
  } finally {
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
  }
})

test('W1-3 #3: effectiveLinuxEnv / effectiveMacosEnv propagate runtime degradation & DND, and selfCheckPayload exposes hasWebFallbackEvents', async () => {
  // Linux: degraded action monitor propagates to effectiveLinuxEnv & evaluateHealth
  const fxLinux = makeCtx()
  const linuxHook = {
    detectLinuxEnv: () => ({ backend: 'notify-send', hasSessionBus: true, hasDisplay: true }),
    probeLinuxCapabilities: async () => ({
      backend: 'dbus',
      capabilities: ['body', 'actions'],
      supportsActions: true,
      supportsBodyMarkup: false,
      supportsSound: true,
    }),
    createLinuxActionMonitor: () => ({
      start: () => ({ ok: true, started: true }),
      stop() {},
      track: () => true,
      status: () => ({ running: false, stopped: false, trackedCount: 0, restarts: 5, lastError: 'dbus lost', degraded: true }),
      isRetrying: () => true,
    }),
    deliverLinuxNotification: async () => ({ ok: true, id: 1 }),
  }
  mod.apply(fxLinux.ctx, { platform: 'linux', channel: 'linux-freedesktop', linuxNotify: linuxHook })
  try {
    await mod.__test.waitForStartupForTest()
    await callRoute(fxLinux.routes, '/api/dsh-notify/config', 'POST', { clickEnabled: true })
    const status = await callRoute(fxLinux.routes, '/api/dsh-notify/status', 'GET')
    assert.equal(status.status, 200)
    assert.equal(status.json.linuxEnv.actionDaemonState, 'degraded')
    assert.equal(status.json.health.level, 'warn', 'degraded Linux action monitor must surface warn health')
    assert.equal(status.json.hasWebFallbackEvents, false)

    const eff = mod.__test.effectiveLinuxEnv()
    assert.equal(eff.actionMonitorDegraded, true)
    assert.equal(eff.actionDaemonState, 'degraded')
    assert.equal(eff.supportsActions, true)
  } finally {
    fxLinux.dispose()
  }

  // macOS: capabilities dndUnknownReason propagates to effectiveMacosEnv & selfCheckPayload
  const fxMac = makeCtx()
  const macHook = {
    detectMacosEnv: () => ({ available: true, backend: 'osascript', clickCapability: 'none' }),
    probeMacosCapabilities: async () => ({
      backend: 'osascript',
      clickCapability: 'none',
      supportsActions: false,
      supportsSound: true,
      dndUnknownReason: 'TCC permission required',
    }),
    deliverMacosNotification: async () => ({ ok: true }),
  }
  mod.apply(fxMac.ctx, { platform: 'darwin', channel: 'macos-native', macosNotify: macHook })
  try {
    await mod.__test.waitForStartupForTest()
    const status = await callRoute(fxMac.routes, '/api/dsh-notify/status', 'GET')
    assert.equal(status.json.macosEnv.dndUnknownReason, 'TCC permission required')
    assert.ok(String(status.json.health.hint || '').includes('TCC permission required'))
    const effMac = mod.__test.effectiveMacosEnv()
    assert.equal(effMac.dndUnknownReason, 'TCC permission required')
  } finally {
    fxMac.dispose()
  }

  // Headless Linux SSH prefers web fallback unless explicitly forced
  const prevSsh = process.env.SSH_CONNECTION
  const prevChan = process.env.DSH_NOTIFICATION_CHANNEL
  process.env.SSH_CONNECTION = '10.0.0.1 55555 10.0.0.2 22'
  delete process.env.DSH_NOTIFICATION_CHANNEL
  const fxSsh = makeCtx()
  try {
    mod.apply(fxSsh.ctx, {
      platform: 'linux',
      linuxNotify: {
        detectLinuxEnv: () => ({ backend: 'notify-send', hasSessionBus: true, hasDisplay: false }),
        deliverLinuxNotification: async () => ({ ok: true }),
      },
    })
    await mod.__test.waitForStartupForTest()
    const status = await callRoute(fxSsh.routes, '/api/dsh-notify/status', 'GET')
    assert.equal(status.json.channel, 'web', 'headless SSH linux without display should fall back to web')
    // Enqueue a web fallback event and verify hasWebFallbackEvents flips to true
    await callRoute(fxSsh.routes, '/api/dsh-notify/config', 'POST', { enabled: true, alwaysNotify: true, historyEnabled: false })
    fxSsh.emit('session/event', { id: 'sess-web-1', header: { title: 'Web' } }, {
      type: 'turn/end', data: { turn: 1, reason: { kind: 'error', message: 'boom' } },
    })
    await flushAsync(30)
    const statusAfter = await callRoute(fxSsh.routes, '/api/dsh-notify/status', 'GET')
    assert.equal(statusAfter.json.hasWebFallbackEvents, true, 'hasWebFallbackEvents must reflect queued web events')
  } finally {
    fxSsh.dispose()
    if (prevSsh === undefined) delete process.env.SSH_CONNECTION
    else process.env.SSH_CONNECTION = prevSsh
    if (prevChan === undefined) delete process.env.DSH_NOTIFICATION_CHANNEL
    else process.env.DSH_NOTIFICATION_CHANNEL = prevChan
  }
})

test('W1-3 #3c: POSIX TMPDIR log resolution when TEMP is unset & runToastScript wx hygiene', () => {
  const posixDir = resolveActionTempDir({ env: { TMPDIR: '/var/tmp/dsh-posix' }, platform: 'linux' })
  assert.equal(posixDir, '/var/tmp/dsh-posix', 'POSIX must prefer TMPDIR when TEMP is unset')
  assert.notEqual(posixDir, process.cwd())

  // Host log paths in index.js must not fall back to process.env.TEMP || process.cwd()
  const idxSrc = readFileSync(join(pluginRoot, 'index.js'), 'utf8')
  assert.equal(idxSrc.includes('process.env.TEMP || process.cwd()'), false, 'no process.env.TEMP || process.cwd() fallbacks may remain in index.js')
  assert.ok(idxSrc.includes("flag: 'wx'"), 'runToastScript must create temp scripts exclusively with flag wx')
  for (const logPath of [
    mod.__test.DIAG_LOG,
    mod.__test.DELIVERY_LOG,
    mod.__test.AUDIT_LOG,
    mod.__test.RENDER_ERROR_LOG,
    mod.__test.ACTION_DIAG_LOG,
    mod.__test.IDLE_DIAG_FILE,
  ]) {
    assert.equal(typeof logPath, 'string')
    assert.ok(logPath.length > 0)
  }
})

test('W1-3 #4a: state-store load() is serialized through queue with save()/reset() and never causes spurious read-error', async () => {
  let disk = null
  let inWrite = false
  let releaseWrite = null
  const store = createStateStore({
    filePath: '/mem/settings.json',
    fs: {
      mkdir: async () => {},
      readFile: async () => {
        if (inWrite) {
          const err = new Error('EBUSY concurrent read during write')
          err.code = 'EBUSY'
          throw err
        }
        if (disk === null) {
          const err = new Error('ENOENT')
          err.code = 'ENOENT'
          throw err
        }
        return disk
      },
      writeFile: async (_tmp, data) => {
        inWrite = true
        await new Promise((r) => { releaseWrite = r })
        disk = data
      },
      rename: async () => { inWrite = false },
      unlink: async () => { disk = null },
    },
  })

  const saveP = store.save({ enabled: false, soundVolume: 42 })
  const loadP = store.load({ enabled: true, soundVolume: 100 })
  await flushAsync(10)
  assert.equal(typeof releaseWrite, 'function', 'save should be in-flight')
  releaseWrite()

  const [saved, loaded] = await Promise.all([saveP, loadP])
  assert.equal(saved, true)
  assert.equal(loaded.enabled, false, 'serialized load() must see the completed save()')
  assert.equal(loaded.soundVolume, 42)
  assert.equal(store.loadFailure, null, 'serialized load() must not hit EBUSY read-error')
})

test('W1-3 #4b: history-store triggers load() before remove(), updateResult(), and updateWebhookResult() when everLoaded=false', async () => {
  const now = Date.now()
  const seed = [
    { id: 'h-seed-1', ts: now - 1000, kind: 'success', title: 'Done 1', subtitle: '', body: 'ok', sessionId: 's1' },
    { id: 'h-seed-2', ts: now - 500, kind: 'error', title: 'Err 2', subtitle: '', body: 'fail', sessionId: 's2' },
  ]
  const makeMemStore = () => {
    let raw = JSON.stringify({ version: 1, items: seed })
    let reads = 0
    const store = createHistoryStore({
      filePath: '/mem/history.json',
      now: () => now,
      fs: {
        mkdir: async () => {},
        readFile: async () => { reads += 1; return raw },
        writeFile: async (_tmp, data) => { raw = data },
        rename: async () => {},
        unlink: async () => {},
      },
    })
    return { store, getReads: () => reads, getItems: () => JSON.parse(raw).items }
  }

  // remove() before load()
  const s1 = makeMemStore()
  const rm = await s1.store.remove('h-seed-1')
  assert.equal(s1.getReads(), 1, 'remove() must trigger initial load()')
  assert.equal(rm.removed, true)
  assert.equal(rm.count, 1)
  assert.deepEqual(s1.getItems().map((x) => x.id), ['h-seed-2'])

  // updateResult() before load()
  const s2 = makeMemStore()
  const ur = await s2.store.updateResult({ id: 'h-seed-2' }, 'delivered')
  assert.equal(s2.getReads(), 1, 'updateResult() must trigger initial load()')
  assert.equal(ur, true)
  assert.equal(s2.getItems().find((x) => x.id === 'h-seed-2').result, 'delivered')

  // updateWebhookResult() before load()
  const s3 = makeMemStore()
  const uw = await s3.store.updateWebhookResult({ id: 'h-seed-1' }, 'sent')
  assert.equal(s3.getReads(), 1, 'updateWebhookResult() must trigger initial load()')
  assert.equal(uw, true)
  assert.equal(s3.getItems().find((x) => x.id === 'h-seed-1').webhookResult, 'sent')
})

test('W1-3 #4c: system-dnd evaluates parentStartTimeUtc getter on each spawnChild() and uses explicit System32 powershell fallback', async () => {
  // 1. Getter function evaluated on each spawnChild()
  let currentTicks = '639337200000000000'
  const spawnedArgs = []
  const children = []
  let restartCb = null
  const watcher = createDndWatcher({
    spawn: (_exe, args) => {
      spawnedArgs.push(args.slice())
      const proc = new EventEmitter()
      proc.stdout = new EventEmitter()
      proc.stderr = new EventEmitter()
      proc.kill = () => {}
      proc.unref = () => {}
      children.push(proc)
      return proc
    },
    powershellExe: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    scriptPath: 'C:\\plugins\\dnd-state.ps1',
    parentPid: 1234,
    parentStartTimeUtc: () => currentTicks,
    restartDelayMs: 100,
    setTimeoutFn: (fn, delay) => {
      if (delay === 100) restartCb = fn
      return { unref() {} }
    },
    clearTimeoutFn: () => {},
  })
  watcher.start()
  assert.equal(spawnedArgs.length, 1)
  assert.ok(spawnedArgs[0].includes('639337200000000000'))

  // Simulate OS query refinement / post-sleep update before restart
  currentTicks = '639337200000099999'
  children[0].emit('close', 1, null)
  assert.equal(typeof restartCb, 'function')
  restartCb()
  assert.equal(spawnedArgs.length, 2)
  assert.ok(spawnedArgs[1].includes('639337200000099999'), 'restart must re-evaluate parentStartTimeUtc getter')
  watcher.stop()

  // 2. Missing WINDIR uses explicit C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe fallback
  let observedExe = ''
  await readOwnProcessStartTicksFromOs({
    cache: false,
    platform: 'win32',
    pid: 4321,
    env: {},
    spawnFn: (exe) => {
      observedExe = exe
      const proc = new EventEmitter()
      proc.stdout = new EventEmitter()
      proc.kill = () => {}
      proc.unref = () => {}
      queueMicrotask(() => {
        proc.stdout.emit('data', '639337200000000000\n')
        proc.emit('close', 0)
      })
      return proc
    },
  })
  assert.equal(observedExe, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
})
