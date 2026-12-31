// origin: deepseek-v4.1-flash/w2-host-routing | 2026-12-27T00:00:00+08:00 | 0.7.4 W2 webhook routing: config/export/import, payload format test route, event-kind filter, quiet-hours split & telemetry
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { th } from '../i18n.js'

const mod = await import('../index.js')
const T = mod.__test

const STATE_DIR = process.env.DSH_NOTIFICATION_STATE_DIR
const STATE_FILE = join(STATE_DIR, 'settings.json')
const CONFIG_PATH = '/api/dsh-notify/config'
const CONFIG_EXPORT_PATH = '/api/dsh-notify/config/export'
const CONFIG_IMPORT_PATH = '/api/dsh-notify/config/import'
const WEBHOOK_TEST_PATH = '/api/dsh-notify/webhook/test'
const SNOOZE_PATH = '/api/dsh-notify/snooze'
const IDLE_PATH = '/api/dsh-notify/idle'
const STATE_PATH = '/api/dsh-notify/state'
const STATUS_PATH = '/api/dsh-notify/status'
const WEB_EVENTS_PATH = '/api/dsh-notify/web-events'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function monoNowMs() {
  return Number(process.hrtime.bigint() / 1000000n)
}

function makeCtx() {
  const routes = new Map()
  const listeners = new Map()
  const disposers = []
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
        return () => {}
      },
    },
    connection: { requestRejection: () => undefined },
    waterfall: async (_n, _p, next) => (next ? next() : []),
    inject() {},
  }
  const dispose = () => {
    for (const d of disposers.splice(0).reverse()) {
      try { d() } catch { /* ignore */ }
    }
  }
  const emit = (event, ...args) => {
    let out
    for (const fn of listeners.get(event) || []) out = fn(...args)
    return out
  }
  return { ctx, routes, dispose, emit }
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
      const payload = options.raw ? String(body) : (typeof body === 'string' ? body : JSON.stringify(body))
      req.emit('data', Buffer.from(payload))
    }
    req.emit('end')
  })
}

function parseJson(res) {
  assert.ok(res.body, 'expected JSON body, got empty response status=' + res.status)
  return JSON.parse(res.body)
}

async function waitForAsync(predicate, { timeoutMs = 2500, label = 'condition' } = {}) {
  const start = monoNowMs()
  while (monoNowMs() - start < timeoutMs) {
    if (await predicate()) return
    await delay(5)
  }
  assert.fail('timed out waiting for ' + label)
}

function clearState() {
  try { rmSync(STATE_FILE, { force: true }) } catch { /* ignore */ }
  try { rmSync(join(STATE_DIR, 'history.json'), { force: true }) } catch { /* ignore */ }
}

async function applyModule(hooks) {
  const fx = makeCtx()
  mod.apply(fx.ctx, hooks)
  await T.waitForStartupForTest()
  return fx
}

const getConfig = async (routes) => parseJson(await callRoute(routes, CONFIG_PATH, 'GET'))
const postConfig = async (routes, body) => {
  const res = await callRoute(routes, CONFIG_PATH, 'POST', body)
  assert.equal(res.status, 200, 'config POST failed: ' + res.body)
  return parseJson(res)
}
const getStatus = async (routes) => parseJson(await callRoute(routes, STATUS_PATH, 'GET'))
const getWebEvents = async (routes) => parseJson(await callRoute(routes, WEB_EVENTS_PATH, 'GET', undefined, { url: WEB_EVENTS_PATH + '?since=0' })).events

const BASE_CONFIG = {
  enabled: true,
  typesMode: 'all',
  types: [],
  quietStart: '',
  quietEnd: '',
  approvalGraceMs: 0,
  minDurationSec: 0,
  alwaysNotify: false,
  clickEnabled: false,
  approvalButtons: false,
  approveEnabled: false,
  ttsEnabled: false,
  ttsVoice: '',
  ttsRate: 1.0,
  historyEnabled: false,
  idleEnabled: false,
  respectSystemDnd: false,
  mutedSessions: [],
  languageEffective: 'zh',
  webhookEnabled: false,
  webhookUrl: '',
  webhookTemplate: 'generic',
  webhookTrigger: 'away',
  webhookKinds: [],
  webhookPayloadFormat: 'text',
  webhookQuietPolicy: 'follow-local',
  notifySubagentErrors: false,
}

async function configure(routes, overrides = {}) {
  return postConfig(routes, { ...BASE_CONFIG, ...overrides })
}

function makeWebhookFetch() {
  const calls = []
  let responder = { ok: true, status: 200 }
  const fetchFn = async (url, init) => {
    calls.push({ url, init })
    if (typeof responder === 'function') return responder(url, init)
    return responder
  }
  return { calls, fetchFn, setResponder(next) { responder = next } }
}

function makeFakeSpawn(calls) {
  return (exe, args = [], opts = {}) => {
    calls.push({ exe, args: args.slice(), opts })
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {}
    child.unref = () => {}
    setImmediate(() => {
      if (args.some((a) => String(a).includes('resolve-identity.ps1'))) {
        child.stdout.emit('data', Buffer.from('{}'))
      }
      child.emit('close', 0, null)
      child.emit('exit', 0, null)
    })
    return child
  }
}

function makeMacFixture() {
  const delivered = []
  const spoken = []
  const hook = {
    detectMacosEnv() {
      return {
        available: true, backend: 'osascript', hasTerminalNotifier: false, hasOsascript: true,
        hasAfplay: true, hasSay: true, audioBackend: 'afplay', ttsBackend: 'say',
        pickerBackend: 'osascript', dndSource: 'focus-db', headless: false, clickCapability: 'osascript',
      }
    },
    async probeMacosCapabilities() {
      return {
        backend: 'osascript', clickCapability: 'osascript', hasTerminalNotifier: false,
        hasOsascript: true, hasAfplay: true, hasSay: true,
        dndStatus: { active: false, source: 'focus-db', reason: null }, dndUnknownReason: null,
      }
    },
    async probeMacosFrontmost() { return { isDshFront: null, reason: 'error' } },
    async deliverMacosNotification(req) { delivered.push(req); return { ok: true, backend: 'osascript', code: 0 } },
    async speakMacosText(req) { spoken.push(req); return { ok: true, backend: 'say', code: 0 } },
    async playMacosAudio() { return { ok: true, backend: 'afplay' } },
    async listMacosVoices() { return { ok: true, voices: [], backend: 'say', error: '' } },
  }
  return { hook, delivered, spoken }
}

function quietRangeNow() {
  const d = new Date()
  const cur = d.getHours() * 60 + d.getMinutes()
  const fmt = (m) => {
    const v = ((m % 1440) + 1440) % 1440
    return String(Math.floor(v / 60)).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0')
  }
  return { start: fmt(cur - 1), end: fmt(cur + 2) }
}

// ── 1. POST/GET /config roundtrip + invalid-value warnings ──────────────────
test('0.7.4 config: webhookKinds/PayloadFormat/QuietPolicy defaults, roundtrip, canonical order, persistence & invalid warnings', async () => {
  clearState()
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    let cfg = await getConfig(fx.routes)
    assert.deepEqual(cfg.webhookKinds, [])
    assert.equal(cfg.webhookPayloadFormat, 'text')
    assert.equal(cfg.webhookQuietPolicy, 'follow-local')

    let res = await callRoute(fx.routes, CONFIG_PATH, 'POST', {
      ...BASE_CONFIG,
      webhookKinds: ['error', 'approval', 'error'],
      webhookPayloadFormat: 'card',
      webhookQuietPolicy: 'allow-urgent',
    })
    assert.equal(res.status, 200)
    cfg = parseJson(res)
    assert.deepEqual(cfg.warnings, [])
    assert.deepEqual(cfg.webhookKinds, ['approval', 'error'], 'kinds deduped & returned in canonical order')
    assert.equal(cfg.webhookPayloadFormat, 'card')
    assert.equal(cfg.webhookQuietPolicy, 'allow-urgent')

    const disk = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    assert.deepEqual(disk.webhookKinds, ['approval', 'error'])
    assert.equal(disk.webhookPayloadFormat, 'card')
    assert.equal(disk.webhookQuietPolicy, 'allow-urgent')

    cfg = await getConfig(fx.routes)
    assert.deepEqual(cfg.webhookKinds, ['approval', 'error'])
    assert.equal(cfg.webhookPayloadFormat, 'card')
    assert.equal(cfg.webhookQuietPolicy, 'allow-urgent')

    // Invalid values: localized warnings, previous values preserved, nothing clobbered.
    res = await callRoute(fx.routes, CONFIG_PATH, 'POST', {
      webhookKinds: ['success', 'bogus-kind'],
      webhookPayloadFormat: 'rich',
      webhookQuietPolicy: 'ignore-quiet',
    })
    assert.equal(res.status, 200)
    cfg = parseJson(res)
    assert.deepEqual(cfg.warnings, [
      th('zh', 'host.webhook.invalidKinds'),
      th('zh', 'host.webhook.invalidPayloadFormat'),
      th('zh', 'host.webhook.invalidQuietPolicy'),
    ])
    assert.deepEqual(cfg.webhookKinds, ['approval', 'error'], 'invalid kinds keep old value')
    assert.equal(cfg.webhookPayloadFormat, 'card', 'invalid format keeps old value')
    assert.equal(cfg.webhookQuietPolicy, 'allow-urgent', 'invalid quiet policy keeps old value')

    // Wrong types are invalid too.
    res = await callRoute(fx.routes, CONFIG_PATH, 'POST', {
      webhookKinds: 'error',
      webhookPayloadFormat: 42,
      webhookQuietPolicy: null,
    })
    cfg = parseJson(res)
    assert.deepEqual(cfg.warnings, [
      th('zh', 'host.webhook.invalidKinds'),
      th('zh', 'host.webhook.invalidPayloadFormat'),
      th('zh', 'host.webhook.invalidQuietPolicy'),
    ])
    assert.deepEqual(cfg.webhookKinds, ['approval', 'error'])
    assert.equal(cfg.webhookPayloadFormat, 'card')
    assert.equal(cfg.webhookQuietPolicy, 'allow-urgent')

    // Omitted keys never wipe saved values.
    cfg = await postConfig(fx.routes, { soundVolume: 55 })
    assert.deepEqual(cfg.warnings, [])
    assert.deepEqual(cfg.webhookKinds, ['approval', 'error'])
    assert.equal(cfg.webhookPayloadFormat, 'card')
    assert.equal(cfg.webhookQuietPolicy, 'allow-urgent')

    // Explicit empty kinds list is valid and clears the filter.
    cfg = await postConfig(fx.routes, { webhookKinds: [] })
    assert.deepEqual(cfg.warnings, [])
    assert.deepEqual(cfg.webhookKinds, [])
  } finally { fx.dispose() }
})

// ── 2. Export/import preserves 3 non-sensitive fields, strips 5 sensitive ones ─
test('0.7.4 config export/import: preserves webhookKinds/PayloadFormat/QuietPolicy, strips the 5 sensitive Webhook fields', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    const SENSITIVE_URL = 'https://hooks.example.com/services/T/SECRET-URL-TOKEN?k=LEAK'
    const SENSITIVE_SECRET = 'SENSITIVE-SIGN-KEY-123'
    const SENSITIVE_HEADER = 'SENSITIVE-HEADER-VALUE'
    const SENSITIVE_TEMPLATE = '{"title":"{{title}}","marker":"SENSITIVE-TEMPLATE-BODY"}'
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: SENSITIVE_URL,
      webhookSecret: SENSITIVE_SECRET,
      webhookTemplate: 'slack',
      webhookTrigger: 'always',
      webhookKinds: ['approval', 'error'],
      webhookPayloadFormat: 'card',
      webhookQuietPolicy: 'allow-all',
      webhookCustomHeaders: { 'X-Trace': SENSITIVE_HEADER },
      webhookCustomTemplate: SENSITIVE_TEMPLATE,
    })

    const exportRes = await callRoute(fx.routes, CONFIG_EXPORT_PATH, 'GET')
    assert.equal(exportRes.status, 200)
    const exp = parseJson(exportRes)
    assert.deepEqual(exp.settings.webhookKinds, ['approval', 'error'])
    assert.equal(exp.settings.webhookPayloadFormat, 'card')
    assert.equal(exp.settings.webhookQuietPolicy, 'allow-all')
    for (const k of ['webhookUrl', 'webhookEnabled', 'webhookSecret', 'webhookCustomHeaders', 'webhookCustomTemplate']) {
      assert.equal(k in exp.settings, false, 'config/export must strip ' + k)
    }
    for (const leak of [SENSITIVE_URL, 'SECRET-URL-TOKEN', SENSITIVE_SECRET, SENSITIVE_HEADER, 'SENSITIVE-TEMPLATE-BODY']) {
      assert.ok(!exportRes.body.includes(leak), 'export body must not leak ' + leak)
    }

    // Change live values, then import exported snapshot -> restores only non-sensitive preferences.
    await configure(fx.routes, {
      webhookEnabled: false,
      webhookUrl: '',
      webhookSecret: '',
      webhookKinds: [],
      webhookPayloadFormat: 'text',
      webhookQuietPolicy: 'follow-local',
      webhookCustomHeaders: {},
      webhookCustomTemplate: '',
    })
    let importRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', exp)
    assert.equal(importRes.status, 200)
    let imp = parseJson(importRes)
    assert.equal(imp.ok, true)
    assert.deepEqual(imp.config.webhookKinds, ['approval', 'error'])
    assert.equal(imp.config.webhookPayloadFormat, 'card')
    assert.equal(imp.config.webhookQuietPolicy, 'allow-all')
    assert.equal(imp.config.webhookEnabled, false, 'import must never enable webhook')
    assert.equal(imp.config.webhookUrl, '', 'import must never inject webhookUrl')
    assert.equal(imp.config.webhookSecret, '', 'import must never inject webhookSecret')
    assert.equal(imp.config.webhookCustomHeadersCount, 0)
    assert.equal(imp.config.webhookCustomTemplateSet, false)

    // Malicious import carrying all 5 sensitive keys + new preferences: only safe prefs applied.
    importRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', {
      schema: exp.schema,
      schemaVersion: exp.schemaVersion,
      settings: {
        ...exp.settings,
        webhookUrl: SENSITIVE_URL,
        webhookEnabled: true,
        webhookSecret: SENSITIVE_SECRET,
        webhookCustomHeaders: { 'X-Evil': '1' },
        webhookCustomTemplate: SENSITIVE_TEMPLATE,
        webhookKinds: ['success'],
        webhookPayloadFormat: 'text',
        webhookQuietPolicy: 'block-all',
      },
    })
    assert.equal(importRes.status, 200)
    imp = parseJson(importRes)
    assert.equal(imp.ok, true)
    for (const k of ['webhookUrl', 'webhookEnabled', 'webhookSecret', 'webhookCustomHeaders', 'webhookCustomTemplate']) {
      assert.ok(imp.ignoredKeys.includes(k), 'sensitive key must be reported ignored: ' + k)
    }
    assert.deepEqual(imp.appliedKeys.includes('webhookKinds'), true)
    assert.deepEqual(imp.config.webhookKinds, ['success'])
    assert.equal(imp.config.webhookPayloadFormat, 'text')
    assert.equal(imp.config.webhookQuietPolicy, 'block-all')
    assert.equal(imp.config.webhookEnabled, false)
    assert.equal(imp.config.webhookUrl, '')
    assert.equal(imp.config.webhookSecret, '')
    assert.equal(imp.config.webhookCustomHeadersCount, 0)
    assert.equal(imp.config.webhookCustomTemplateSet, false)
    for (const leak of [SENSITIVE_URL, SENSITIVE_SECRET, SENSITIVE_HEADER, SENSITIVE_TEMPLATE]) {
      assert.ok(!importRes.body.includes(leak), 'import response must not echo/apply ' + leak)
    }
  } finally { fx.dispose() }
})

// ── 3. POST /webhook/test honors payloadFormat & saved fallback ─────────────
test('0.7.4 /webhook/test: honors payloadFormat: card, explicit text override, and falls back to saved webhookPayloadFormat', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    const url = 'https://hooks.example.com/test-slack'
    // Saved card: omitted payloadFormat uses saved card.
    await configure(fx.routes, { webhookEnabled: true, webhookUrl: url, webhookTemplate: 'slack', webhookPayloadFormat: 'card' })
    let res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url, template: 'slack' })
    assert.equal(res.status, 200)
    assert.equal(parseJson(res).ok, true)
    let payload = JSON.parse(mock.calls.at(-1).init.body)
    assert.ok(Array.isArray(payload.blocks), 'saved card format must render Slack blocks')

    // Explicit text overrides saved card.
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url, template: 'slack', payloadFormat: 'text' })
    assert.equal(res.status, 200)
    assert.equal(parseJson(res).ok, true)
    payload = JSON.parse(mock.calls.at(-1).init.body)
    assert.equal(Array.isArray(payload.blocks), false, 'explicit text must render plain text payload')
    assert.equal(typeof payload.text, 'string')

    // Saved text: omitted payloadFormat uses saved text; explicit card overrides.
    await configure(fx.routes, { webhookEnabled: true, webhookUrl: url, webhookTemplate: 'slack', webhookPayloadFormat: 'text' })
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url, template: 'slack' })
    assert.equal(parseJson(res).ok, true)
    payload = JSON.parse(mock.calls.at(-1).init.body)
    assert.equal(Array.isArray(payload.blocks), false, 'saved text format must be used by default')

    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url, template: 'slack', payloadFormat: 'card' })
    assert.equal(parseJson(res).ok, true)
    payload = JSON.parse(mock.calls.at(-1).init.body)
    assert.ok(Array.isArray(payload.blocks), 'explicit card must override saved text')

    // Saved card + invalid explicit payloadFormat -> falls back to saved card.
    await configure(fx.routes, { webhookEnabled: true, webhookUrl: url, webhookTemplate: 'slack', webhookPayloadFormat: 'card' })
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url, template: 'slack', payloadFormat: 'banner' })
    assert.equal(parseJson(res).ok, true)
    payload = JSON.parse(mock.calls.at(-1).init.body)
    assert.ok(Array.isArray(payload.blocks), 'invalid payloadFormat must fall back to saved webhookPayloadFormat')
  } finally { fx.dispose() }
})

// ── 4. deliverTyped event-kind filtering + skippedKind telemetry ────────────
test('0.7.4 deliverTyped event-kind filter: webhookKinds [approval,error] blocks success and records skippedKind', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/kinds',
      webhookTrigger: 'always',
      webhookKinds: ['approval', 'error'],
      historyEnabled: false,
    })

    // success is blocked by kind filter and records skippedKind.
    fx.emit('session/event', { id: 'sess-kind-ok', header: { title: 'Kind OK' } }, {
      type: 'turn/end', data: { turn: 'kind-1', reason: { kind: 'completed' } },
    })
    await waitForAsync(async () => {
      const st = await getStatus(fx.routes)
      return st.webhookStats && st.webhookStats.counters.skippedKind >= 1
    }, { label: 'skippedKind telemetry' })
    assert.equal(mock.calls.length, 0, 'success webhook must be blocked by webhookKinds')
    const st1 = await getStatus(fx.routes)
    assert.equal(st1.webhookStats.lastDecision.kind, 'skippedKind')

    // error and approval pass the filter.
    fx.emit('session/event', { id: 'sess-kind-err', header: { title: 'Kind Err' } }, {
      type: 'turn/end', data: { turn: 'kind-2', reason: { kind: 'error', error: { code: 'E_KIND', message: 'boom' } } },
    })
    await waitForAsync(() => mock.calls.length >= 1, { label: 'error webhook' })
    fx.emit('session/event', { id: 'sess-kind-appr', header: { title: 'Kind Appr' } }, {
      type: 'approval/asked', data: { id: 'asked-kind-1', callId: 'call-kind-1', toolName: 'Bash', reason: 'needs approval' },
    })
    await waitForAsync(() => mock.calls.length >= 2, { label: 'approval webhook' })
    await delay(50)
    assert.equal(mock.calls.length, 2, 'only approval and error must fire webhook')
    assert.deepEqual(mock.calls.map((c) => JSON.parse(c.init.body).kind).sort(), ['approval', 'error'])
    const st2 = await getStatus(fx.routes)
    assert.ok(st2.webhookStats.counters.sent >= 2)
  } finally { fx.dispose() }
})

// ── 5. Quiet-hours split policies ───────────────────────────────────────────
test('0.7.4 quiet-hours split: follow-local & block-all suppress both local toast/TTS and Webhook', async () => {
  for (const policy of ['follow-local', 'block-all']) {
    clearState()
    const mock = makeWebhookFetch()
    const mac = makeMacFixture()
    const fx = await applyModule({
      platform: 'darwin', macosNotify: mac.hook, webhookFetch: mock.fetchFn, spawn: makeFakeSpawn([]),
    })
    try {
      const q = quietRangeNow()
      await configure(fx.routes, {
        quietStart: q.start, quietEnd: q.end,
        ttsEnabled: true, ttsVoice: 'Alex', historyEnabled: false, clickEnabled: false, approvalGraceMs: 0,
        webhookEnabled: true, webhookUrl: 'https://hooks.example.com/quiet-' + policy,
        webhookTrigger: 'always', webhookQuietPolicy: policy,
      })
      fx.emit('session/event', { id: 'sess-q-err-' + policy, header: { title: 'Quiet Err' } }, {
        type: 'turn/end', data: { turn: 'q1', reason: { kind: 'error', error: { code: 'E_Q', message: 'quiet' } } },
      })
      fx.emit('session/event', { id: 'sess-q-appr-' + policy, header: { title: 'Quiet Appr' } }, {
        type: 'approval/asked', data: { id: 'asked-q-' + policy, callId: 'call-q-' + policy, toolName: 'Bash', reason: 'r' },
      })
      fx.emit('session/event', { id: 'sess-q-ok-' + policy, header: { title: 'Quiet OK' } }, {
        type: 'turn/end', data: { turn: 'q2', reason: { kind: 'completed' } },
      })
      await delay(120)
      assert.equal(mac.delivered.length, 0, policy + ': local toast must be suppressed during quiet hours')
      assert.equal(mac.spoken.length, 0, policy + ': TTS must be suppressed during quiet hours')
      assert.equal(mock.calls.length, 0, policy + ': webhook must be suppressed during quiet hours')
      const st = await getStatus(fx.routes)
      assert.equal(st.webhookStats.counters.sent, 0)
    } finally { fx.dispose() }
  }
})

test('0.7.4 quiet-hours split: allow-urgent suppresses local toast/TTS, fires approval/error webhooks, suppresses success (skippedQuiet)', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const mac = makeMacFixture()
  const fx = await applyModule({
    platform: 'darwin', macosNotify: mac.hook, webhookFetch: mock.fetchFn, spawn: makeFakeSpawn([]),
  })
  try {
    const q = quietRangeNow()
    await configure(fx.routes, {
      quietStart: q.start, quietEnd: q.end,
      ttsEnabled: true, ttsVoice: 'Alex', historyEnabled: false, clickEnabled: false, approvalGraceMs: 0,
      webhookEnabled: true, webhookUrl: 'https://hooks.example.com/quiet-urgent',
      webhookTrigger: 'always', webhookQuietPolicy: 'allow-urgent',
    })
    fx.emit('session/event', { id: 'sess-urg-appr', header: { title: 'Urgent Appr' } }, {
      type: 'approval/asked', data: { id: 'asked-urg-1', callId: 'call-urg-1', toolName: 'Bash', reason: 'needs approval' },
    })
    await waitForAsync(() => mock.calls.length >= 1, { label: 'allow-urgent approval webhook' })
    fx.emit('session/event', { id: 'sess-urg-err', header: { title: 'Urgent Err' } }, {
      type: 'turn/end', data: { turn: 'u1', reason: { kind: 'error', error: { code: 'E_U', message: 'urgent' } } },
    })
    await waitForAsync(() => mock.calls.length >= 2, { label: 'allow-urgent error webhook' })
    fx.emit('session/event', { id: 'sess-urg-ok', header: { title: 'Urgent OK' } }, {
      type: 'turn/end', data: { turn: 'u2', reason: { kind: 'completed' } },
    })
    await waitForAsync(async () => {
      const st = await getStatus(fx.routes)
      return st.webhookStats && st.webhookStats.counters.skippedQuiet >= 1
    }, { label: 'skippedQuiet telemetry' })
    await delay(60)

    assert.equal(mock.calls.length, 2, 'success must not fire webhook under allow-urgent')
    assert.deepEqual(mock.calls.map((c) => JSON.parse(c.init.body).kind).sort(), ['approval', 'error'])
    assert.equal(mac.delivered.length, 0, 'local toast suppressed')
    assert.equal(mac.spoken.length, 0, 'TTS suppressed')
    const st = await getStatus(fx.routes)
    assert.ok(st.webhookStats.counters.skippedQuiet >= 1, 'success blocked by allow-urgent records skippedQuiet')
    assert.equal(st.webhookStats.lastDecision.kind, 'skippedQuiet')

    // Pending approval must remain (no suppression / needless drop in quiet webhook-only mode).
    const state = parseJson(await callRoute(fx.routes, STATE_PATH, 'GET'))
    assert.ok(state.approvals.some((a) => a.askedId === 'asked-urg-1'), 'pendingApprovals invariant preserved')
    fx.emit('session/event', { id: 'sess-urg-appr', header: { title: 'Urgent Appr' } }, {
      type: 'approval/decided', data: { id: 'asked-urg-1', outcome: 'rejected' },
    })
  } finally { fx.dispose() }
})

test('0.7.4 quiet-hours split: allow-all suppresses local toast/TTS while success also fires Webhook', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const mac = makeMacFixture()
  const fx = await applyModule({
    platform: 'darwin', macosNotify: mac.hook, webhookFetch: mock.fetchFn, spawn: makeFakeSpawn([]),
  })
  try {
    const q = quietRangeNow()
    await configure(fx.routes, {
      quietStart: q.start, quietEnd: q.end,
      ttsEnabled: true, ttsVoice: 'Alex', historyEnabled: false, clickEnabled: false, approvalGraceMs: 0,
      webhookEnabled: true, webhookUrl: 'https://hooks.example.com/quiet-all',
      webhookTrigger: 'always', webhookQuietPolicy: 'allow-all',
    })
    fx.emit('session/event', { id: 'sess-all-err', header: { title: 'All Err' } }, {
      type: 'turn/end', data: { turn: 'a1', reason: { kind: 'error', error: { code: 'E_A', message: 'all' } } },
    })
    fx.emit('session/event', { id: 'sess-all-appr', header: { title: 'All Appr' } }, {
      type: 'approval/asked', data: { id: 'asked-all-1', callId: 'call-all-1', toolName: 'Bash', reason: 'r' },
    })
    fx.emit('session/event', { id: 'sess-all-ok', header: { title: 'All OK' } }, {
      type: 'turn/end', data: { turn: 'a2', reason: { kind: 'completed' } },
    })
    await waitForAsync(() => mock.calls.length >= 3, { label: 'allow-all 3 webhooks' })
    await delay(40)
    assert.equal(mock.calls.length, 3, 'allow-all must also deliver success webhook')
    assert.deepEqual(mock.calls.map((c) => JSON.parse(c.init.body).kind).sort(), ['approval', 'error', 'success'])
    assert.equal(mac.delivered.length, 0, 'local toast suppressed')
    assert.equal(mac.spoken.length, 0, 'TTS suppressed')
    const st = await getStatus(fx.routes)
    assert.ok(st.webhookStats.counters.sent >= 3)
    fx.emit('session/event', { id: 'sess-all-appr', header: { title: 'All Appr' } }, {
      type: 'approval/decided', data: { id: 'asked-all-1', outcome: 'rejected' },
    })
  } finally { fx.dispose() }
})

test('0.7.4 quiet-hours split: active snooze overrides allow-all and suppresses both local and Webhook', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const mac = makeMacFixture()
  const fx = await applyModule({
    platform: 'darwin', macosNotify: mac.hook, webhookFetch: mock.fetchFn, spawn: makeFakeSpawn([]),
  })
  try {
    const q = quietRangeNow()
    await configure(fx.routes, {
      quietStart: q.start, quietEnd: q.end,
      ttsEnabled: true, ttsVoice: 'Alex', historyEnabled: false, clickEnabled: false, approvalGraceMs: 0,
      webhookEnabled: true, webhookUrl: 'https://hooks.example.com/quiet-snooze',
      webhookTrigger: 'always', webhookQuietPolicy: 'allow-all',
    })
    const snoozeRes = await callRoute(fx.routes, SNOOZE_PATH, 'POST', { minutes: 15 })
    assert.equal(snoozeRes.status, 200)

    fx.emit('session/event', { id: 'sess-snz-err', header: { title: 'Snz Err' } }, {
      type: 'turn/end', data: { turn: 's1', reason: { kind: 'error', error: { code: 'E_S', message: 'snooze' } } },
    })
    fx.emit('session/event', { id: 'sess-snz-appr', header: { title: 'Snz Appr' } }, {
      type: 'approval/asked', data: { id: 'asked-snz-1', callId: 'call-snz-1', toolName: 'Bash', reason: 'r' },
    })
    fx.emit('session/event', { id: 'sess-snz-ok', header: { title: 'Snz OK' } }, {
      type: 'turn/end', data: { turn: 's2', reason: { kind: 'completed' } },
    })
    await delay(140)
    assert.equal(mac.delivered.length, 0, 'snooze suppresses local toast')
    assert.equal(mac.spoken.length, 0, 'snooze suppresses TTS')
    assert.equal(mock.calls.length, 0, 'snooze must override allow-all and block webhook')
    const st = await getStatus(fx.routes)
    assert.equal(st.webhookStats.counters.sent, 0)
    // Clear persistent snooze so later applies/tests start from a clean in-memory baseline.
    await callRoute(fx.routes, SNOOZE_PATH, 'POST', { minutes: 0 })
  } finally { fx.dispose() }
})

// ── 6. /idle quiet-hours routing (webhook-only, no local web queue entry) ────
test('0.7.4 /idle quiet split: allow-all routes idle reminder to webhook only, without local web queue event', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    const q = quietRangeNow()
    await configure(fx.routes, {
      quietStart: q.start, quietEnd: q.end,
      idleEnabled: true, idleMs: 1000, historyEnabled: false,
      webhookEnabled: true, webhookUrl: 'https://hooks.example.com/idle',
      webhookTrigger: 'always', webhookQuietPolicy: 'allow-all',
    })
    await delay(1100)
    const res = await callRoute(fx.routes, IDLE_PATH, 'POST', { active: false, sessionTitle: 'Idle Room' })
    assert.equal(res.status, 200)
    await waitForAsync(() => mock.calls.length >= 1, { label: 'idle quiet webhook' })
    await delay(40)
    assert.equal(mock.calls.length, 1)
    assert.equal(JSON.parse(mock.calls[0].init.body).kind, 'idle')
    const events = await getWebEvents(fx.routes)
    assert.equal(events.length, 0, 'quiet local-only idle must not enqueue a local web event')
  } finally { fx.dispose() }
})
