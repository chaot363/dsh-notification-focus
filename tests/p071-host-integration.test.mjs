// origin: lead/deepseek-v4.1-flash | 2026-12-26T00:00:00+08:00 | 0.7.1 Host wiring regression: minDurationSec filter, macOS voices/preview, Linux ActionInvoked monitor, config export/import routes
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import './_test-env.mjs'
import { th } from '../i18n.js'

const mod = await import('../index.js')
const T = mod.__test
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

const CONFIG_PATH = '/api/dsh-notify/config'
const CONFIG_EXPORT_PATH = '/api/dsh-notify/config/export'
const CONFIG_IMPORT_PATH = '/api/dsh-notify/config/import'
const PREVIEW_PATH = '/api/dsh-notify/preview'
const VOICES_PATH = '/api/dsh-notify/voices'
const TEST_PATH = '/api/dsh-notify/test'
const NAVIGATE_PATH = '/api/dsh-notify/navigate'
const WEB_EVENTS_PATH = '/api/dsh-notify/web-events'
const SNOOZE_PATH = '/api/dsh-notify/snooze'
const STATE_FILE = join(process.env.DSH_NOTIFICATION_STATE_DIR, 'settings.json')

function makeCtx(options = {}) {
  const routes = new Map()
  const routeSpecs = new Map()
  const listeners = new Map()
  const disposers = []
  const connection = options.connection !== undefined
    ? options.connection
    : { requestRejection: () => undefined }
  const ctx = {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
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
        routeSpecs.set(spec.path, spec)
        return () => {}
      },
    },
    connection,
    waterfall: async (_n, _p, next) => (next ? next() : []),
    inject() {},
  }
  const dispose = () => {
    for (const d of disposers.splice(0).reverse()) {
      try { d() } catch { /* ignore */ }
    }
  }
  const emit = (event, ...args) => {
    for (const fn of listeners.get(event) || []) fn(...args)
  }
  return { ctx, routes, routeSpecs, listeners, connection, dispose, emit }
}

function callRoute(routes, pathName, method = 'GET', body, options = {}) {
  const handler = routes.get(pathName)
  assert.ok(handler, 'route missing: ' + pathName)
  return new Promise((resolve, reject) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    if (options.url) req.url = options.url
    const headers = {}
    let out = ''
    const res = {
      statusCode: 200,
      headers,
      setHeader(k, v) { headers[String(k).toLowerCase()] = v },
      writeHead(code) { this.statusCode = code },
      end(chunk) {
        if (chunk !== undefined && chunk !== null) out += String(chunk)
        resolve({ status: this.statusCode, body: out, headers })
      },
    }
    try {
      Promise.resolve(handler(req, res)).catch(reject)
    } catch (e) { reject(e); return }
    if (body !== undefined) {
      const payload = options.raw
        ? String(body)
        : (typeof body === 'string' ? body : JSON.stringify(body))
      req.emit('data', Buffer.from(payload))
    }
    req.emit('end')
  })
}

function parseJson(res) {
  assert.ok(res.body, 'expected JSON body, got empty response status=' + res.status)
  return JSON.parse(res.body)
}

function flush() {
  return new Promise((resolve) => setImmediate(resolve))
}

async function waitFor(predicate, { timeoutMs = 2000, label = 'condition' } = {}) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.fail('timed out waiting for ' + label)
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

const getConfig = async (routes) => parseJson(await callRoute(routes, CONFIG_PATH, 'GET'))
const postConfig = async (routes, body) => parseJson(await callRoute(routes, CONFIG_PATH, 'POST', body))
const getWebEvents = async (routes) => parseJson(await callRoute(routes, WEB_EVENTS_PATH, 'GET', undefined, { url: WEB_EVENTS_PATH + '?since=0' }))

// ── 1. minDurationSec ────────────────────────────────────────────────────────
test('0.7.1 minDurationSec: env baseline, GET/POST persistence, bounds and rounding', async () => {
  const prevEnv = process.env.DSH_NOTIFICATION_MIN_DURATION_SEC
  process.env.DSH_NOTIFICATION_MIN_DURATION_SEC = '7'
  const fx = makeCtx()
  try {
    mod.apply(fx.ctx, { platform: 'darwin', channel: 'web' })
    await mod.__test.waitForStartupForTest()
    const initial = await getConfig(fx.routes)
    assert.equal(initial.minDurationSec, 7, 'env DSH_NOTIFICATION_MIN_DURATION_SEC should seed MIN_DURATION_SEC')

    const set30 = await postConfig(fx.routes, { minDurationSec: 30 })
    assert.equal(set30.minDurationSec, 30)
    assert.equal(set30.persisted, true)
    const onDisk = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    assert.equal(onDisk.minDurationSec, 30, 'persistSettings must save minDurationSec')
    assert.equal((await getConfig(fx.routes)).minDurationSec, 30)

    // Out-of-range / non-number ignored; valid float rounded
    const high = await postConfig(fx.routes, { minDurationSec: 3601 })
    assert.equal(high.minDurationSec, 30, '>3600 must be ignored')
    const negative = await postConfig(fx.routes, { minDurationSec: -1 })
    assert.equal(negative.minDurationSec, 30, '<0 must be ignored')
    const stringVal = await postConfig(fx.routes, { minDurationSec: '60' })
    assert.equal(stringVal.minDurationSec, 30, 'non-number must be ignored')
    const rounded = await postConfig(fx.routes, { minDurationSec: 12.6 })
    assert.equal(rounded.minDurationSec, 13, 'float must be rounded')
    const zero = await postConfig(fx.routes, { minDurationSec: 0 })
    assert.equal(zero.minDurationSec, 0)
  } finally {
    fx.dispose()
    if (prevEnv === undefined) delete process.env.DSH_NOTIFICATION_MIN_DURATION_SEC
    else process.env.DSH_NOTIFICATION_MIN_DURATION_SEC = prevEnv
  }
})

test('0.7.1 minDurationSec: quick completed turn skipped; long/missing-stats/error/approval/needs-input/test never skipped', async () => {
  const fx = makeCtx()
  try {
    mod.apply(fx.ctx, { platform: 'darwin', channel: 'web' })
    await getConfig(fx.routes)
    const cfg = await postConfig(fx.routes, {
      enabled: true,
      typesMode: 'all',
      types: [],
      minDurationSec: 2,
      approvalGraceMs: 0,
      languageEffective: 'zh',
    })
    assert.equal(cfg.minDurationSec, 2)
    assert.equal(cfg.approvalGraceMs, 0)

    const session = (id) => ({ id, header: { title: 'Session ' + id } })

    // Quick completed turn → elapsed < 2000ms → skipped
    const quick = session('sess-071-quick')
    fx.emit('session/event', quick, { type: 'turn/start', data: { turn: 'q1' } })
    fx.emit('session/event', quick, { type: 'turn/end', data: { turn: 'q1', reason: { kind: 'completed' } } })
    await flush()
    await new Promise((r) => setTimeout(r, 20))
    assert.equal((await getWebEvents(fx.routes)).events.length, 0, 'quick completed turn must be skipped')
    assert.equal(T.turnStats.has('sess-071-quick'), false)

    // Long completed turn (backdate turnStartedAt) → delivered
    const long = session('sess-071-long')
    fx.emit('session/event', long, { type: 'turn/start', data: { turn: 'l1' } })
    const rec = T.turnStats.get('sess-071-long')
    assert.ok(rec, 'turn/start should record turnStats')
    rec.turnStartedAt = Date.now() - 5000
    fx.emit('session/event', long, { type: 'turn/end', data: { turn: 'l1', reason: { kind: 'completed' } } })
    await flush()
    await new Promise((r) => setTimeout(r, 20))
    let events = (await getWebEvents(fx.routes)).events
    assert.equal(events.length, 1, 'long completed turn must be delivered')
    assert.equal(events[0].kind, 'success')
    assert.equal(events[0].sessionId, 'sess-071-long')

    // Fail-open: stats missing (e.g. reload mid-turn) → delivered, never skipped
    const noStats = session('sess-071-nostats')
    fx.emit('session/event', noStats, { type: 'turn/end', data: { turn: 'n1', reason: { kind: 'completed' } } })
    await flush()
    await new Promise((r) => setTimeout(r, 20))
    events = (await getWebEvents(fx.routes)).events
    assert.equal(events.length, 2, 'completed turn without turnStats must fail-open and deliver')
    assert.equal(events[1].sessionId, 'sess-071-nostats')

    // Error turn/end immediately after turn/start → never skipped
    const errSession = session('sess-071-error')
    fx.emit('session/event', errSession, { type: 'turn/start', data: { turn: 'e1' } })
    fx.emit('session/event', errSession, { type: 'turn/end', data: { turn: 'e1', reason: { kind: 'error', error: { code: 'E_TEST', message: 'boom' } } } })
    await flush()
    await new Promise((r) => setTimeout(r, 20))
    events = (await getWebEvents(fx.routes)).events
    assert.equal(events.length, 3, 'turn/end error must never be skipped by minDurationSec')
    assert.equal(events[2].kind, 'error')
    assert.equal(events[2].sessionId, 'sess-071-error')

    // approval/asked → never skipped
    const apprSession = session('sess-071-approval')
    fx.emit('session/event', apprSession, {
      type: 'approval/asked',
      data: { id: 'asked-071-1', callId: 'call-071-1', toolName: 'pwsh', reason: 'needs approval' },
    })
    await flush()
    await new Promise((r) => setTimeout(r, 20))
    events = (await getWebEvents(fx.routes)).events
    assert.equal(events.length, 4, 'approval/asked must never be skipped by minDurationSec')
    assert.equal(events[3].kind, 'approval')
    assert.equal(events[3].sessionId, 'sess-071-approval')

    // needs-input (tool/call) → never skipped
    const askSession = session('sess-071-ask')
    fx.emit('session/event', askSession, {
      type: 'tool/call',
      data: { callId: 'call-071-ask', name: 'ask_user_question', arguments: JSON.stringify({ questions: [{ question: 'Proceed?' }] }) },
    })
    await flush()
    await new Promise((r) => setTimeout(r, 20))
    events = (await getWebEvents(fx.routes)).events
    assert.equal(events.length, 5, 'needs-input must never be skipped by minDurationSec')
    assert.equal(events[4].kind, 'needs-input')
    assert.equal(events[4].sessionId, 'sess-071-ask')

    // /test → never skipped
    const testRes = await callRoute(fx.routes, TEST_PATH, 'POST')
    assert.equal(testRes.status, 200)
    assert.equal(parseJson(testRes).delivered, true)
    events = (await getWebEvents(fx.routes)).events
    assert.equal(events.length, 6, '/test must never be skipped by minDurationSec')
    assert.equal(events[5].tag, 'test')
  } finally {
    fx.dispose()
  }
})

// ── 2. macOS native audio & voices ──────────────────────────────────────────
test('0.7.1 macOS native: /voices uses listMacosVoices (voices+voicesMeta, errors, no PS) and /preview uses previewMacosSound', async () => {
  const fx = makeCtx()
  const tracker = makeSpawnTracker()
  const calls = { detect: 0, list: [], preview: [], deliver: [] }
  let listResult = { ok: true, voices: [], backend: 'say', error: '' }
  let previewResult = { ok: true, backend: 'afplay', skipped: false, name: '' }
  const hook = {
    detectMacosEnv() {
      calls.detect += 1
      return {
        available: true, backend: 'terminal-notifier', hasTerminalNotifier: true, hasOsascript: true,
        hasAfplay: true, hasSay: true, audioBackend: 'afplay', ttsBackend: 'say',
        pickerBackend: 'osascript', dndSource: 'focus-db', headless: false,
      }
    },
    async deliverMacosNotification(req) { calls.deliver.push(req); return { ok: true, backend: 'terminal-notifier', code: 0 } },
    async listMacosVoices(req) { calls.list.push(req); return listResult },
    async previewMacosSound(req) { calls.preview.push(req); return previewResult },
  }
  try {
    mod.apply(fx.ctx, { platform: 'darwin', macosNotify: hook, spawn: tracker.spawnFn })
    await mod.__test.waitForStartupForTest()
    const cfg = await postConfig(fx.routes, { soundVolume: 42, ttsEnabled: false })
    assert.equal(cfg.soundVolume, 42)

    // /voices ok → voices names + voicesMeta
    const voicesMeta = [{ name: 'Alex', lang: 'en_US' }, { name: 'Tingting', lang: 'zh_CN' }]
    listResult = { ok: true, voices: voicesMeta, backend: 'say', error: '', timeout: false, unsupported: false }
    let res = await callRoute(fx.routes, VOICES_PATH, 'GET')
    assert.equal(res.status, 200)
    assert.deepEqual(parseJson(res), { voices: ['Alex', 'Tingting'], voicesMeta })
    assert.equal(calls.list.length, 1)
    assert.ok(calls.list[0].env && typeof calls.list[0].env === 'object', 'listMacosVoices must receive env')

    // /voices failure → 200 voices:[] + error res.error || 'empty'
    listResult = { ok: false, voices: [], backend: 'say', error: 'timeout' }
    res = await callRoute(fx.routes, VOICES_PATH, 'GET')
    assert.equal(res.status, 200)
    assert.deepEqual(parseJson(res), { voices: [], error: 'timeout' })
    listResult = { ok: false, voices: [], backend: 'say', error: '' }
    res = await callRoute(fx.routes, VOICES_PATH, 'GET')
    assert.equal(res.status, 200)
    assert.deepEqual(parseJson(res), { voices: [], error: 'empty' })

    // /voices throw → fail-open 200 empty
    const originalList = hook.listMacosVoices
    hook.listMacosVoices = async () => { throw new Error('boom') }
    res = await callRoute(fx.routes, VOICES_PATH, 'GET')
    assert.equal(res.status, 200)
    assert.deepEqual(parseJson(res), { voices: [], error: 'empty' })
    hook.listMacosVoices = originalList

    // /voices unsupported (no function) → unsupported-platform
    delete hook.listMacosVoices
    res = await callRoute(fx.routes, VOICES_PATH, 'GET')
    assert.equal(res.status, 200)
    assert.deepEqual(parseJson(res), { voices: [], error: 'unsupported-platform' })
    hook.listMacosVoices = originalList

    // /preview Windows enum → previewMacosSound, mapped metadata returned
    previewResult = { ok: true, backend: 'afplay', skipped: false, name: 'Pop' }
    res = await callRoute(fx.routes, PREVIEW_PATH, 'POST', { sound: 'Notification.IM' })
    assert.equal(res.status, 200)
    assert.deepEqual(parseJson(res), { ok: true, sound: 'Notification.IM', played: true, name: 'Pop' })
    assert.equal(calls.preview.length, 1)
    assert.equal(calls.preview[0].soundName, 'Notification.IM')
    assert.equal(calls.preview[0].soundVolume, 42, 'preview must use runtime SOUND_VOLUME')
    assert.ok(calls.preview[0].env && typeof calls.preview[0].env === 'object')

    // /preview native macOS sound name accepted; skipped → played:false + skipped:true
    previewResult = { ok: true, backend: 'none', skipped: true, name: 'Glass' }
    res = await callRoute(fx.routes, PREVIEW_PATH, 'POST', { sound: 'Glass' })
    assert.equal(res.status, 200)
    assert.deepEqual(parseJson(res), { ok: true, sound: 'Glass', played: false, name: 'Glass', skipped: true })
    assert.equal(calls.preview.length, 2)
    assert.equal(calls.preview[1].soundName, 'Glass')

    // /preview invalid sound rejected 400, hook not called
    for (const bad of ['NotASound', 'Notification.Nope', 'Glass; rm -rf /']) {
      res = await callRoute(fx.routes, PREVIEW_PATH, 'POST', { sound: bad })
      assert.equal(res.status, 400, 'invalid sound must be 400: ' + bad)
    }
    assert.equal(calls.preview.length, 2, 'invalid sounds must not call previewMacosSound')

    // /preview unsupported (no function) → 200 played:false skipped:unsupported-platform
    const originalPreview = hook.previewMacosSound
    delete hook.previewMacosSound
    res = await callRoute(fx.routes, PREVIEW_PATH, 'POST', { sound: 'Notification.IM' })
    assert.equal(res.status, 200)
    assert.deepEqual(parseJson(res), { ok: true, sound: 'Notification.IM', played: false, skipped: 'unsupported-platform' })
    hook.previewMacosSound = originalPreview

    // Native delivery uses canonical mapSoundToMacosName (Notification.IM → Pop)
    await callRoute(fx.routes, TEST_PATH, 'POST')
    assert.ok(calls.deliver.length >= 1)
    assert.equal(calls.deliver[calls.deliver.length - 1].soundName, 'Pop')

    assert.equal(tracker.calls.length, 0, 'macOS routes must never spawn PowerShell: ' + JSON.stringify(tracker.calls.map((c) => c.exe)))
  } finally {
    fx.dispose()
  }
})

test('0.7.1 web fallback: /preview and /voices keep unsupported-platform shape', async () => {
  const fx = makeCtx()
  const tracker = makeSpawnTracker()
  try {
    mod.apply(fx.ctx, { platform: 'darwin', channel: 'web', spawn: tracker.spawnFn })
    await mod.__test.waitForStartupForTest()
    const prev = await callRoute(fx.routes, PREVIEW_PATH, 'POST', { sound: 'Notification.IM' })
    assert.equal(prev.status, 200)
    assert.deepEqual(parseJson(prev), { ok: true, sound: '', played: false, skipped: 'unsupported-platform' })
    const voices = await callRoute(fx.routes, VOICES_PATH, 'GET')
    assert.equal(voices.status, 200)
    assert.deepEqual(parseJson(voices), { voices: [], error: 'unsupported-platform' })
    assert.equal(tracker.calls.length, 0)
  } finally {
    fx.dispose()
  }
})

// ── 3. Linux ActionInvoked monitor ──────────────────────────────────────────
function makeLinuxFixture() {
  const calls = { detect: 0, deliver: [], monitorCreate: [] }
  const monitors = []
  let deliverResult = { ok: true, backend: 'gdbus', id: 42, code: 0, unsupported: false, error: '' }
  const hook = {
    detectLinuxEnv() {
      calls.detect += 1
      return {
        hasSessionBus: true, backend: 'gdbus', audioBackend: 'none', dndSource: 'portal',
        desktop: 'GNOME', ttsBackend: 'none', pickerBackend: 'none', hasDisplay: false,
      }
    },
    async deliverLinuxNotification(req) { calls.deliver.push(req); return deliverResult },
    createLinuxActionMonitor(opts) {
      const record = { opts, started: 0, stopped: 0, tracked: [], running: false }
      const mon = {
        start() { record.started += 1; record.running = true; return { ok: true, started: true } },
        stop() { record.stopped += 1; record.running = false },
        track(id, meta) { record.tracked.push({ id, meta }); return true },
        status() { return { running: record.running, stopped: !record.running, trackedCount: record.tracked.length } },
      }
      record.mon = mon
      monitors.push(record)
      calls.monitorCreate.push(opts)
      return mon
    },
  }
  return {
    hook, calls, monitors,
    setDeliverResult: (r) => { deliverResult = r },
  }
}

test('0.7.1 linux ActionInvoked: default action + track + navigate once + click disable + web degradation stops monitor', async () => {
  const fx = makeCtx()
  const tracker = makeSpawnTracker()
  const lf = makeLinuxFixture()
  try {
    mod.apply(fx.ctx, { platform: 'linux', linuxNotify: lf.hook, spawn: tracker.spawnFn })
    await mod.__test.waitForStartupForTest()
    await getConfig(fx.routes)
    await postConfig(fx.routes, { clickEnabled: true, minDurationSec: 0, approvalGraceMs: 0 })
    assert.equal(lf.monitors.length, 1, 'startup should create linux action monitor when clickEnabled')
    assert.equal(lf.monitors[0].started, 1)
    assert.equal(lf.monitors[0].running, true)

    // Non-win32 preview/voices stay unsupported-platform and never spawn PS
    const prev = await callRoute(fx.routes, PREVIEW_PATH, 'POST', { sound: 'Notification.IM' })
    assert.equal(prev.status, 200)
    assert.deepEqual(parseJson(prev), { ok: true, sound: '', played: false, skipped: 'unsupported-platform' })
    const voices = await callRoute(fx.routes, VOICES_PATH, 'GET')
    assert.equal(voices.status, 200)
    assert.deepEqual(parseJson(voices), { voices: [], error: 'unsupported-platform' })

    // Deliver an error notification with sessionId → includeDefaultAction + clickUrl + track(id)
    const sid = 'sess-linux-071'
    fx.emit('session/event', { id: sid, header: { title: 'Linux' } }, {
      type: 'turn/end',
      data: { turn: 't1', reason: { kind: 'error', error: { code: 'E', message: 'boom' } } },
    })
    await waitFor(() => lf.calls.deliver.length >= 1, { label: 'linux delivery' })
    await waitFor(() => lf.monitors[0].tracked.length >= 1, { label: 'linux track(id)' })
    const deliverReq = lf.calls.deliver[0]
    assert.equal(deliverReq.includeDefaultAction, true)
    assert.equal(deliverReq.clickUrl, 'dshnotify://act?op=open&k=' + encodeURIComponent(sid))
    assert.deepEqual(lf.monitors[0].tracked[0], { id: 42, meta: { sessionId: sid, kind: 'error' } })

    // Simulated ActionInvoked('default') queues navigation once
    lf.monitors[0].opts.onAction({ id: 42, actionKey: 'default', meta: { sessionId: sid } })
    const nav1 = await callRoute(fx.routes, NAVIGATE_PATH, 'GET')
    assert.equal(nav1.status, 200)
    assert.deepEqual(parseJson(nav1), { sessionId: sid })
    const nav2 = await callRoute(fx.routes, NAVIGATE_PATH, 'GET')
    assert.deepEqual(parseJson(nav2), { sessionId: '' }, 'navigate must only be consumed once')
    const click = T.lastClickAction
    assert.ok(click && click.event === 'linux-open' && typeof click.at === 'number')

    // Non-default action key is ignored
    lf.monitors[0].opts.onAction({ id: 99, actionKey: 'other', meta: { sessionId: 'sess-other' } })
    assert.deepEqual(parseJson(await callRoute(fx.routes, NAVIGATE_PATH, 'GET')), { sessionId: '' })

    // clickEnabled=false stops monitor and delivery omits default action
    await postConfig(fx.routes, { clickEnabled: false })
    assert.ok(lf.monitors[0].stopped >= 1, 'disabling clickEnabled must stop linux action monitor')
    assert.equal(lf.monitors[0].running, false)
    fx.emit('session/event', { id: 'sess-linux-off', header: { title: 'Off' } }, {
      type: 'turn/end',
      data: { turn: 't2', reason: { kind: 'error', error: { code: 'E', message: 'boom2' } } },
    })
    await waitFor(() => lf.calls.deliver.length >= 2, { label: 'linux delivery when click false' })
    assert.equal(lf.calls.deliver[1].includeDefaultAction, false)
    assert.equal(lf.calls.deliver[1].clickUrl, '')
    await flush()
    assert.equal(lf.monitors.length, 1, 'no new monitor while clickEnabled=false')
    assert.equal(lf.monitors[0].tracked.length, 1, 'must not track when clickEnabled=false')

    // Re-enable click → new monitor; unsupported delivery degrades to web and stops monitor
    await postConfig(fx.routes, { clickEnabled: true })
    assert.equal(lf.monitors.length, 2, 're-enabling click should start a fresh monitor')
    assert.equal(lf.monitors[1].running, true)
    lf.setDeliverResult({ ok: false, unsupported: true, backend: 'none', error: 'no backend' })
    fx.emit('session/event', { id: 'sess-linux-degrade', header: { title: 'Degrade' } }, {
      type: 'turn/end',
      data: { turn: 't3', reason: { kind: 'error', error: { code: 'E', message: 'boom3' } } },
    })
    await waitFor(() => lf.calls.deliver.length >= 3, { label: 'linux degrading delivery' })
    await flush()
    assert.ok(lf.monitors[1].stopped >= 1, 'degrading to web must stop linux action monitor')
    const status = parseJson(await callRoute(fx.routes, '/api/dsh-notify/status', 'GET'))
    assert.equal(status.channel, 'web')
    assert.equal(status.channelFallbackReason, 'no backend')
    assert.equal(tracker.calls.length, 0, 'linux hook path must not spawn PowerShell')
  } finally {
    fx.dispose()
  }
})

test('0.7.1 linux ActionInvoked: monitor stops on dispose()', async () => {
  const fx = makeCtx()
  const lf = makeLinuxFixture()
  mod.apply(fx.ctx, { platform: 'linux', linuxNotify: lf.hook })
  try {
    await mod.__test.waitForStartupForTest()
    await getConfig(fx.routes)
    await postConfig(fx.routes, { clickEnabled: true })
    assert.ok(lf.monitors.length >= 1)
    const mon = lf.monitors[lf.monitors.length - 1]
    assert.equal(mon.running, true)
    fx.dispose()
    assert.ok(mon.stopped >= 1, 'dispose() must call monitor.stop()')
    assert.equal(mon.running, false)
  } finally {
    try { fx.dispose() } catch { /* ignore */ }
  }
})

// ── 4. Config export / import routes ────────────────────────────────────────
test('0.7.1 config export/import: gateRequest auth (401/403 fail-closed), method 405', async () => {
  const fx = makeCtx()
  try {
    mod.apply(fx.ctx, { platform: process.platform, channel: 'web' })
    await getConfig(fx.routes)

    const exp = await callRoute(fx.routes, CONFIG_EXPORT_PATH, 'GET')
    assert.equal(exp.status, 200)
    const snap = parseJson(exp)
    assert.equal(snap.schema, 'dsh-notification-config')

    assert.equal((await callRoute(fx.routes, CONFIG_EXPORT_PATH, 'POST', {})).status, 405)
    assert.equal((await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'GET')).status, 405)

    fx.connection.requestRejection = () => 401
    assert.equal((await callRoute(fx.routes, CONFIG_EXPORT_PATH, 'GET')).status, 401)
    assert.equal((await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', { enabled: true })).status, 401)
    fx.connection.requestRejection = () => 403
    assert.equal((await callRoute(fx.routes, CONFIG_EXPORT_PATH, 'GET')).status, 403)
    assert.equal((await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', { enabled: true })).status, 403)
  } finally {
    fx.dispose()
  }

  // Unknown auth shape → fail-closed 403
  const fx2 = makeCtx({ connection: null })
  try {
    mod.apply(fx2.ctx, { platform: process.platform, channel: 'web' })
    await mod.__test.waitForStartupForTest()
    assert.equal((await callRoute(fx2.routes, CONFIG_EXPORT_PATH, 'GET')).status, 403)
    assert.equal((await callRoute(fx2.routes, CONFIG_IMPORT_PATH, 'POST', { enabled: true })).status, 403)
  } finally {
    fx2.dispose()
  }
})

test('0.7.1 config export/import: round-trip restores runtime state and persists; strips snoozeUntil/pauseButtons', async () => {
  const fx = makeCtx()
  try {
    mod.apply(fx.ctx, { platform: process.platform, channel: 'web' })
    await getConfig(fx.routes)
    const customPath = process.platform === 'win32' ? 'C:\\Audio\\export-071.wav' : '/tmp/export-071.wav'

    const desired = {
      enabled: false,
      types: ['success', 'error'],
      typesMode: 'custom',
      sounds: { success: 'Notification.Mail', error: 'None' },
      quietStart: '22:00',
      quietEnd: '07:00',
      approvalGraceMs: 2500,
      minDurationSec: 30,
      alwaysNotify: true,
      clickEnabled: false,
      approvalButtons: true,
      approveEnabled: true,
      ttsEnabled: true,
      ttsVoice: 'Microsoft David',
      customSounds: { success: customPath },
      soundVolume: 42,
      historyEnabled: false,
      mutedSessions: ['sess-export-071'],
      respectSystemDnd: false,
      language: 'ja',
      idleEnabled: true,
      idleMs: 45000,
    }
    const savedDesired = await postConfig(fx.routes, desired)
    assert.equal(savedDesired.persisted, true)
    assert.equal(savedDesired.minDurationSec, 30)

    const snoozed = parseJson(await callRoute(fx.routes, SNOOZE_PATH, 'POST', { minutes: 5 }))
    assert.equal(snoozed.persisted, true)
    assert.ok(snoozed.snoozeUntil > Date.now())
    // Report-only effective language drives localized import messages (not persisted state)
    await postConfig(fx.routes, { languageEffective: 'en' })

    const exported = await callRoute(fx.routes, CONFIG_EXPORT_PATH, 'GET')
    assert.equal(exported.status, 200)
    const snap = parseJson(exported)
    assert.equal(snap.schema, 'dsh-notification-config')
    assert.equal(snap.schemaVersion, 1)
    assert.equal(snap.pluginVersion, pkg.version)
    assert.ok(!Number.isNaN(Date.parse(snap.exportedAt)))
    const s = snap.settings
    assert.equal(s.enabled, false)
    assert.equal(s.minDurationSec, 30)
    assert.equal(s.typesMode, 'custom')
    assert.deepEqual(s.types, ['success', 'error'])
    assert.deepEqual(s.quiet, { start: '22:00', end: '07:00' })
    assert.equal(s.sounds.success, 'Notification.Mail')
    assert.equal(s.sounds.error, 'None')
    assert.equal(s.approvalGraceMs, 2500)
    assert.equal(s.alwaysNotify, true)
    assert.equal(s.clickEnabled, false)
    assert.equal(s.approvalButtons, true)
    assert.equal(s.approveEnabled, true)
    assert.equal(s.ttsEnabled, true)
    assert.equal(s.ttsVoice, 'Microsoft David')
    assert.equal(s.customSounds.success, customPath)
    assert.equal(s.soundVolume, 42)
    assert.equal(s.historyEnabled, false)
    assert.deepEqual(s.mutedSessions, ['sess-export-071'])
    assert.equal(s.respectSystemDnd, false)
    assert.equal(s.language, 'ja')
    assert.equal(s.idleEnabled, true)
    assert.equal(s.idleMs, 45000)
    assert.equal('snoozeUntil' in s, false, 'export must strip snoozeUntil')
    assert.equal('pauseButtons' in s, false, 'export must strip pauseButtons')

    // Mutate runtime state away from exported snapshot
    await postConfig(fx.routes, {
      enabled: true,
      typesMode: 'all',
      types: [],
      sounds: { success: 'None' },
      quietStart: '',
      quietEnd: '',
      mutedSessions: [],
      clickEnabled: true,
      language: 'auto',
      soundVolume: 100,
      minDurationSec: 0,
      customSounds: { success: '' },
    })
    const snoozed2 = parseJson(await callRoute(fx.routes, SNOOZE_PATH, 'POST', { minutes: 10 }))
    const snoozeBeforeImport = snoozed2.snoozeUntil
    const beforeImport = await getConfig(fx.routes)
    assert.equal(beforeImport.enabled, true)
    assert.equal(beforeImport.minDurationSec, 0)

    // Import exported snapshot (wrapped object)
    const importedRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', snap)
    assert.equal(importedRes.status, 200)
    const imported = parseJson(importedRes)
    assert.equal(imported.ok, true)
    assert.equal(imported.persisted, true)
    assert.deepEqual(imported.appliedKeys.slice().sort(), Object.keys(snap.settings).sort())
    assert.deepEqual(imported.ignoredKeys, [])
    assert.equal(imported.message, th('en', 'host.config.importOk', { count: imported.appliedKeys.length }))
    assert.equal(imported.config.enabled, false)
    assert.equal(imported.config.minDurationSec, 30)
    assert.equal(imported.config.typesMode, 'custom')
    assert.deepEqual(imported.config.types.slice().sort(), ['error', 'success'])
    assert.equal(imported.config.quietStart, '22:00')
    assert.equal(imported.config.quietEnd, '07:00')
    assert.equal(imported.config.sounds.success, 'Notification.Mail')
    assert.equal(imported.config.customSounds.success, customPath)
    assert.equal(imported.config.clickEnabled, false)
    assert.equal(imported.config.pauseButtons, false)
    assert.equal(imported.config.language, 'ja')
    assert.equal(imported.config.snoozeUntil, snoozeBeforeImport, 'import must never touch snoozeUntil')
    assert.equal(imported.config.rev, beforeImport.rev + 1, 'import must bump settingsGeneration exactly once')

    const afterImport = await getConfig(fx.routes)
    assert.equal(afterImport.enabled, false)
    assert.equal(afterImport.minDurationSec, 30)
    assert.equal(afterImport.snoozeUntil, snoozeBeforeImport)
    const onDisk = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    assert.equal(onDisk.enabled, false)
    assert.equal(onDisk.minDurationSec, 30)
    assert.equal(onDisk.quiet.start, '22:00')
    assert.equal(onDisk.sounds.success, 'Notification.Mail')
    assert.deepEqual(onDisk.mutedSessions, ['sess-export-071'])
    assert.equal(onDisk.language, 'ja')

    // Import via { json: '<string>' } form
    const snap2 = parseJson(await callRoute(fx.routes, CONFIG_EXPORT_PATH, 'GET'))
    await postConfig(fx.routes, { enabled: true, minDurationSec: 0 })
    const beforeJsonImport = await getConfig(fx.routes)
    const jsonImportedRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', { json: JSON.stringify(snap2) })
    assert.equal(jsonImportedRes.status, 200)
    const jsonImported = parseJson(jsonImportedRes)
    assert.equal(jsonImported.ok, true)
    assert.equal(jsonImported.config.enabled, false)
    assert.equal(jsonImported.config.minDurationSec, 30)
    assert.equal(jsonImported.config.rev, beforeJsonImport.rev + 1)

    // Import payload containing snoozeUntil/pauseButtons/unknown fields → stripped, ignoredKeys reported
    const dirtySnapshot = {
      schema: 'dsh-notification-config',
      schemaVersion: 1,
      settings: { ...snap.settings, enabled: false, snoozeUntil: Date.now() + 123456, pauseButtons: true, unknownField: 'x' },
    }
    const snoozeBeforeDirty = (await getConfig(fx.routes)).snoozeUntil
    const dirtyRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', dirtySnapshot)
    assert.equal(dirtyRes.status, 200)
    const dirty = parseJson(dirtyRes)
    assert.equal(dirty.ok, true)
    assert.ok(!dirty.appliedKeys.includes('snoozeUntil'))
    assert.ok(!dirty.appliedKeys.includes('pauseButtons'))
    assert.ok(dirty.ignoredKeys.includes('snoozeUntil'))
    assert.ok(dirty.ignoredKeys.includes('pauseButtons'))
    assert.ok(dirty.ignoredKeys.includes('unknownField'))
    assert.equal(dirty.config.pauseButtons, false)
    assert.equal(dirty.config.snoozeUntil, snoozeBeforeDirty, 'imported snoozeUntil must be ignored')
  } finally {
    fx.dispose()
  }
})

test('0.7.1 config import: invalid JSON / wrong schema / empty settings / too large → 400/413 + localized message', async () => {
  const fx = makeCtx()
  try {
    mod.apply(fx.ctx, { platform: process.platform, channel: 'web' })
    await getConfig(fx.routes)
    await postConfig(fx.routes, { languageEffective: 'en' })
    const before = await getConfig(fx.routes)
    const invalidMessage = th('en', 'host.config.importInvalid')

    // Malformed outer JSON
    const badJson = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', '{"enabled":', { raw: true })
    assert.equal(badJson.status, 400)
    assert.deepEqual(parseJson(badJson), { ok: false, error: 'invalid-json', message: invalidMessage })

    // Malformed inner json string → parseImportedConfig invalid-json
    const badInner = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', { json: '{"enabled":' })
    assert.equal(badInner.status, 400)
    assert.deepEqual(parseJson(badInner), { ok: false, error: 'invalid-json', message: invalidMessage })

    // Wrong schema
    const wrongSchema = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', {
      schema: 'some-other-schema', schemaVersion: 1, settings: { enabled: true },
    })
    assert.equal(wrongSchema.status, 400)
    assert.deepEqual(parseJson(wrongSchema), { ok: false, error: 'invalid-schema', message: invalidMessage })

    // Empty settings / all unknown fields
    const empty = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', { unknownField: 1, apiKey: 'secret' })
    assert.equal(empty.status, 400)
    const emptyJson = parseJson(empty)
    assert.equal(emptyJson.ok, false)
    assert.equal(emptyJson.error, 'empty-settings')
    assert.equal(emptyJson.message, invalidMessage)

    const emptyObj = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', {})
    assert.equal(emptyObj.status, 400)
    assert.equal(parseJson(emptyObj).error, 'empty-settings')

    // Too large body → 413
    const huge = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', { json: 'x'.repeat(66000) })
    assert.equal(huge.status, 413)

    // None of the rejected imports may mutate runtime state or rev
    const after = await getConfig(fx.routes)
    assert.deepEqual(after, before, 'rejected imports must not change config/rev')
  } finally {
    fx.dispose()
  }
})
