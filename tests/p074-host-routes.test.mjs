// origin: deepseek-v4.1-flash/w1-host-platform | 2026-12-27T00:00:00+08:00 | 0.7.4 W1 regression: /report text contract, /repair timeout cleanup, strict /snooze validation
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { registerRoutes } from '../routes.js'

const PATHS = {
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

function readJsonBody(req, maxBytes) {
  return new Promise((resolve) => {
    let out = ''
    let tooLarge = false
    req.on('data', (chunk) => {
      out += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      if (maxBytes > 0 && out.length > maxBytes) tooLarge = true
    })
    req.on('end', () => resolve({ ok: !tooLarge, tooLarge, text: out }))
  })
}

function makeHost(overrides = {}) {
  return {
    ...PATHS,
    DIAGNOSTICS: false,
    runtimePlatform: 'win32',
    activeChannel: 'winrt',
    effectiveLanguage: 'zh',
    QUIET_START: '',
    QUIET_END: '',
    snoozeUntil: 0,
    dirtySettingFields: new Set(),
    persistSettings: async () => true,
    actionDiag: () => {},
    readJsonBody,
    ensureNotificationReady: async () => {},
    ensureCapabilities: async () => {},
    selfCheckPayload: () => ({ ok: false, health: { code: 'ok', level: 'ok', title: 'OK' }, text: 'OK' }),
    hostReportOptions: (payload) => ({
      health: payload.health,
      platform: 'win32 10.0',
      channel: 'winrt',
      pluginVersion: '0.7.4',
      nodeVersion: process.version,
      psOk: true,
      probe: { setting: 'Enabled', shortcut: 'yes' },
    }),
    SELF_TIMEOUT_MS: 45000,
    ...overrides,
  }
}

function registerHostRoutes(host) {
  const routes = new Map()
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
  return routes
}

function callRoute(routes, pathName, method, rawBody) {
  const handler = routes.get(pathName)
  assert.ok(handler, 'route missing: ' + pathName)
  return new Promise((resolve, reject) => {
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
        resolve({ status: this.statusCode, body: out })
      },
    }
    try {
      Promise.resolve(handler(req, res)).catch(reject)
    } catch (e) {
      reject(e)
      return
    }
    if (rawBody !== undefined) req.emit('data', Buffer.from(String(rawBody)))
    req.emit('end')
  })
}

test('C-05 /snooze: rejects empty/null/boolean/array/Infinity/non-digit values with 400 and no persist', async () => {
  let persistCalls = 0
  const host = makeHost({
    persistSettings: async () => { persistCalls += 1; return true },
  })
  const routes = registerHostRoutes(host)

  const badBodies = [
    '', // JSON.parse fails
    '{}', // missing minutes
    '{"minutes":""}',
    '{"minutes":null}',
    '{"minutes":false}',
    '{"minutes":true}',
    '{"minutes":[]}',
    '{"minutes":{}}',
    '{"minutes":"-5"}',
    '{"minutes":"1.5"}',
    '{"minutes":"abc"}',
    '{"minutes":" 15"}',
    '{"minutes":-1}',
    '{"minutes":1441}',
    '{"minutes":1e999}', // JSON.parse => Infinity, must fail Number.isFinite
  ]
  for (const raw of badBodies) {
    const res = await callRoute(routes, PATHS.SNOOZE_PATH, 'POST', raw)
    assert.equal(res.status, 400, 'must reject with 400: ' + raw)
    assert.equal(res.body, '')
  }
  assert.equal(host.snoozeUntil, 0, 'rejected payloads must not mutate snoozeUntil')
  assert.equal(persistCalls, 0, 'rejected payloads must not persist')
  assert.equal(host.dirtySettingFields.has('snoozeUntil'), false)
})

test('C-05 /snooze: accepts finite number and pure-digit string, persists snoozeUntil', async () => {
  let persistCalls = 0
  const host = makeHost({
    persistSettings: async () => { persistCalls += 1; return true },
  })
  const routes = registerHostRoutes(host)

  const before = Date.now()
  const r1 = await callRoute(routes, PATHS.SNOOZE_PATH, 'POST', '{"minutes":15}')
  assert.equal(r1.status, 200)
  const j1 = JSON.parse(r1.body)
  assert.equal(j1.persisted, true)
  assert.ok(j1.snoozeUntil >= before + 15 * 60 * 1000 - 5000 && j1.snoozeUntil <= Date.now() + 15 * 60 * 1000 + 5000)
  assert.equal(host.dirtySettingFields.has('snoozeUntil'), true)
  assert.equal(persistCalls, 1)

  host.snoozeUntil = 0
  host.dirtySettingFields.clear()
  const r2 = await callRoute(routes, PATHS.SNOOZE_PATH, 'POST', '{"minutes":"30"}')
  assert.equal(r2.status, 200)
  const j2 = JSON.parse(r2.body)
  assert.ok(j2.snoozeUntil >= before + 30 * 60 * 1000 - 5000 && j2.snoozeUntil <= Date.now() + 30 * 60 * 1000 + 5000)
  assert.equal(persistCalls, 2)

  // 0 取消静音（number 与纯数字字符串都接受）
  const r3 = await callRoute(routes, PATHS.SNOOZE_PATH, 'POST', '{"minutes":0}')
  assert.equal(r3.status, 200)
  assert.equal(JSON.parse(r3.body).snoozeUntil, 0)
  host.snoozeUntil = 123
  const r4 = await callRoute(routes, PATHS.SNOOZE_PATH, 'POST', '{"minutes":"0"}')
  assert.equal(r4.status, 200)
  assert.equal(JSON.parse(r4.body).snoozeUntil, 0)

  // 上界 1440 接受
  const r5 = await callRoute(routes, PATHS.SNOOZE_PATH, 'POST', '{"minutes":1440}')
  assert.equal(r5.status, 200)
  assert.ok(JSON.parse(r5.body).snoozeUntil > Date.now())
})

test('C-05 /repair: SELF_TIMEOUT_MS timer is unref()ed and cleared in finally after resolution', async () => {
  let ensureCalls = 0
  const host = makeHost({
    SELF_TIMEOUT_MS: 43210,
    ensureNotificationReady: async () => { ensureCalls += 1; return { ok: true } },
  })
  const routes = registerHostRoutes(host)

  const origSetTimeout = globalThis.setTimeout
  const origClearTimeout = globalThis.clearTimeout
  const handles = []
  const created = new Map()
  globalThis.setTimeout = (fn, ms, ...args) => {
    const real = origSetTimeout(fn, ms, ...args)
    if (ms === host.SELF_TIMEOUT_MS) {
      const handle = {
        __real: real,
        unrefCalled: false,
        unref() {
          this.unrefCalled = true
          if (typeof real.unref === 'function') real.unref()
          return this
        },
      }
      handles.push(handle)
      created.set(handle, { cleared: false })
      return handle
    }
    return real
  }
  globalThis.clearTimeout = (t) => {
    if (created.has(t)) created.get(t).cleared = true
    return origClearTimeout(t && t.__real ? t.__real : t)
  }
  try {
    const res = await callRoute(routes, PATHS.REPAIR_PATH, 'POST', '{}')
    assert.equal(res.status, 200)
    assert.equal(ensureCalls, 1)
    assert.equal(handles.length, 1, 'withTimeout must create one SELF_TIMEOUT_MS timer')
    assert.equal(handles[0].unrefCalled, true, 'timer.unref() must be called')
    assert.equal(created.get(handles[0]).cleared, true, 'timer must be cleared in finally')
  } finally {
    globalThis.setTimeout = origSetTimeout
    globalThis.clearTimeout = origClearTimeout
    for (const handle of handles) {
      try { origClearTimeout(handle.__real) } catch { /* ignore */ }
    }
  }
})

test('C-05 /repair: hanging ensureNotificationReady resolves via timeout (no leaked 45s handle)', async () => {
  const host = makeHost({
    SELF_TIMEOUT_MS: 20,
    ensureNotificationReady: () => new Promise(() => {}),
  })
  const routes = registerHostRoutes(host)
  const started = Date.now()
  const res = await callRoute(routes, PATHS.REPAIR_PATH, 'POST', '{}')
  const elapsed = Date.now() - started
  assert.equal(res.status, 200)
  assert.ok(elapsed >= 10 && elapsed < 2000, 'route should resolve via timeout, elapsed=' + elapsed)
  assert.ok(JSON.parse(res.body) && typeof JSON.parse(res.body) === 'object')
})

test('C-04 /report: single response carries both prefilled issue url and scrubbed report text', async () => {
  let capsCalls = 0
  const host = makeHost({
    effectiveLanguage: 'en',
    ensureCapabilities: async () => { capsCalls += 1 },
    selfCheckPayload: () => ({
      ok: false,
      health: { code: 'ok', level: 'ok', title: 'All good' },
      text: 'All good',
    }),
  })
  const routes = registerHostRoutes(host)

  const res = await callRoute(routes, PATHS.REPORT_PATH, 'POST', '{}')
  assert.equal(res.status, 200)
  const j = JSON.parse(res.body)
  assert.equal(j.ok, true)
  assert.equal(capsCalls, 1)
  assert.ok(typeof j.text === 'string' && j.text.length > 20, 'report text must be present')
  assert.ok(j.text.includes('All good'), 'text must contain diagnostic conclusion')
  assert.ok(typeof j.url === 'string' && j.url.startsWith('https://github.com/chaot363/dsh-notification-focus/issues/new?'), 'issue url must remain')
  const bodyParam = j.url.slice(j.url.indexOf('&body=') + 6)
  const decoded = decodeURIComponent(bodyParam)
  assert.ok(decoded.includes(j.text.slice(0, Math.min(j.text.length, 200))), 'url body must reuse the same report text')
})

test('Path A /status?fast=1: returns immediately with probing:true without awaiting slow ensureNotificationReady', async () => {
  let ensureCalls = 0
  const host = makeHost({
    selfState: null,
    selfCheckAt: 0,
    ensureNotificationReady: () => { ensureCalls += 1; return new Promise(() => {}) },
    selfCheckPayload: () => ({ ok: false, text: 'checking' }),
  })
  const routes = registerHostRoutes(host)
  const route = routes.get(PATHS.STATUS_PATH)
  let status = 0; let body = ''
  const started = Date.now()
  await route(
    { method: 'GET', url: PATHS.STATUS_PATH + '?fast=1', headers: {} },
    { set statusCode(c) { status = c }, setHeader() {}, end(b) { body = String(b || '') } },
  )
  const elapsed = Date.now() - started
  assert.equal(status, 200)
  assert.ok(elapsed < 500, 'fast=1 must not block on slow probe, elapsed=' + elapsed)
  assert.equal(ensureCalls, 1, 'fast=1 should still trigger background probe')
  assert.equal(JSON.parse(body).probing, true)
})
