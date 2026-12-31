// origin: gemlatch/w0a-host-fixes | 2026-12-30 | 0.7.4 Wave 0-A host blocking defect regressions
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PACKS } from '../i18n-packs.js'

// Snapshot PACKS *before* importing i18n.js or index.js to prove native presence without monkey-patching.
const NATIVE_PACK_SNAPSHOT = Object.fromEntries(
  Object.entries(PACKS).map(([loc, dict]) => [loc, { ...dict }]),
)

const { STRINGS, LOCALES, th } = await import('../i18n.js')
const { createDelivery } = await import('../delivery.js')
const { buildDiagnosticReport } = await import('../health.js')
const { createWebhookTelemetry } = await import('../webhook.js')
const mod = await import('../index.js')

function makeCtx() {
  const routes = new Map()
  const disposers = []
  const ctx = {
    on() { return () => {} },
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
  return { ctx, routes, dispose }
}

function callRoute(routes, pathName, method = 'GET', body) {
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
    } catch (e) { reject(e); return }
    if (body !== undefined) {
      req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
    }
    req.emit('end')
  })
}

test('W0-A #5: i18n-packs.js natively contains all host keys (>= 291) per locale without importing i18n.js first', () => {
  const enKeys = Object.keys(STRINGS.en).sort()
  assert.ok(enKeys.length >= 291, 'expected at least 291 host i18n keys')
  const required074 = [
    'host.webhook.invalidKinds',
    'host.webhook.invalidPayloadFormat',
    'host.webhook.invalidQuietPolicy',
  ]
  for (const loc of ['zh-Hant', 'ja', 'ru', 'ko']) {
    const nativeDict = NATIVE_PACK_SNAPSHOT[loc]
    assert.ok(nativeDict, 'missing native pack for ' + loc)
    assert.deepEqual(Object.keys(nativeDict).sort(), enKeys, loc + ' native keys must match en')
    for (const k of required074) {
      assert.equal(typeof nativeDict[k], 'string')
      assert.ok(nativeDict[k].trim().length > 0, loc + ' missing ' + k)
      assert.equal(STRINGS[loc][k], nativeDict[k], loc + ' STRINGS must match native PACKS for ' + k)
    }
  }
  for (const loc of LOCALES) {
    assert.equal(Object.keys(STRINGS[loc]).length, enKeys.length, loc + ' STRINGS count')
  }
})

test('W0-A #1: delivery.js Notification.LoopingCall on winrt resolves loop wav path with join (no ReferenceError)', async () => {
  const validatedPaths = []
  let deliveredOpts = null
  const host = {
    activeChannel: 'winrt',
    effectiveLanguage: 'en',
    ALLOWED_TYPES: null,
    TYPES_MODE: 'all',
    MUTED_SESSIONS: [],
    CLICK_ENABLED: false,
    PAUSE_BUTTONS: false,
    HISTORY_ENABLED: false,
    RESPECT_SYSTEM_DND: false,
    dndState: { ok: false, active: false },
    TTS_ENABLED: false,
    TTS_VOICE: '',
    SOUND_VOLUME: 100,
    CUSTOM_SOUNDS: {},
    PLAY_FILE_SCRIPT: import.meta.filename || process.execPath,
    SPEAK_SCRIPT: '',
    LOOP_SOUND_FALLBACK: {
      'ms-winsoundevent:Notification.Looping.Call': 'Ring01.wav',
    },
    audioFor: () => 'ms-winsoundevent:Notification.Looping.Call',
    validatePlayableFileAsync: async (p) => { validatedPaths.push(p); return true },
    buildToastTagAndGroup: () => ({ tag: 't1', group: 'g1' }),
    deliver: async (_title, _sub, _body, opts) => { deliveredOpts = opts; return { ok: true } },
    auditLine() {},
    auditSuppressed() {},
    actionDiag() {},
    focusState: { away: false, atMono: 0 },
    WEBHOOK_ENABLED: false,
    WEBHOOK_URL: '',
    WEBHOOK_TRIGGER: 'away',
    WEBHOOK_KINDS: [],
    WEBHOOK_QUIET_POLICY: 'follow-local',
    WEBHOOK_PAYLOAD_FORMAT: 'text',
    WEBHOOK_CUSTOM_HEADERS: {},
    WEBHOOK_CUSTOM_TEMPLATE: '',
    WEBHOOK_TEMPLATE: 'generic',
    WEBHOOK_SECRET: '',
    webhookTelemetry: createWebhookTelemetry(),
    webhookSender: { send: async () => ({ ok: true }) },
    historyStore: { add: async () => true, updateResult: async () => true, updateWebhookResult: async () => true },
    navVerifier: { issue: () => 'nav-tok' },
    actionVerifier: { issue: () => 'act-tok' },
    appendIidToActionUrl: (u) => u,
    appendIidToActionsXml: (x) => x,
    currentActionInstanceId: '',
  }
  const delivery = createDelivery(host)
  const res = await delivery.deliverTyped(
    { kind: 'success', title: 'Done', subtitle: 'Sub', body: 'Body' },
    { sessionId: 'sess-loop-1' },
  )
  assert.equal(res.ok, true)
  assert.equal(validatedPaths.length, 1)
  assert.ok(validatedPaths[0].endsWith('Ring01.wav'), 'expected Media/Ring01.wav path, got ' + validatedPaths[0])
  assert.equal(deliveredOpts.audio, 'None')
  assert.equal(deliveredOpts.audioFile, validatedPaths[0])
})

test('W0-A #2: quietLocalOnly skip produces zero history, zero token mints, zero onDelivered; webhook fire still skips toast tokens & onDelivered', async () => {
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  process.env.DSH_NOTIFICATION_NO_TOAST = '0'
  try {
    let onDeliveredCalls = 0
    let navIssued = 0
    let actionIssued = 0
    let historyAdds = 0
    let webhookSends = 0
    const telemetry = createWebhookTelemetry()

    const host = {
      activeChannel: 'winrt',
      effectiveLanguage: 'en',
      ALLOWED_TYPES: null,
      TYPES_MODE: 'all',
      MUTED_SESSIONS: [],
      CLICK_ENABLED: true,
      PAUSE_BUTTONS: true,
      HISTORY_ENABLED: true,
      RESPECT_SYSTEM_DND: false,
      dndState: { ok: false, active: false },
      focusState: { away: true, atMono: 0 },
      WEBHOOK_ENABLED: true,
      WEBHOOK_URL: 'https://hooks.example.com/notify',
      WEBHOOK_TRIGGER: 'always',
      WEBHOOK_KINDS: ['approval'],
      WEBHOOK_QUIET_POLICY: 'allow-all',
      WEBHOOK_PAYLOAD_FORMAT: 'text',
      WEBHOOK_CUSTOM_HEADERS: {},
      WEBHOOK_CUSTOM_TEMPLATE: '',
      WEBHOOK_TEMPLATE: 'generic',
      WEBHOOK_SECRET: '',
      webhookFetchOverride: async () => ({ ok: true, status: 200 }),
      webhookTelemetry: telemetry,
      webhookSender: {
        send: async () => { webhookSends += 1; return { ok: true, status: 200 } },
      },
      historyStore: {
        add: async () => { historyAdds += 1; return true },
        updateResult: async () => true,
        updateWebhookResult: async () => true,
      },
      navVerifier: { issue: () => { navIssued += 1; return 'nav-' + navIssued } },
      actionVerifier: { issue: () => { actionIssued += 1; return 'act-' + actionIssued } },
      appendIidToActionUrl: (u) => u,
      appendIidToActionsXml: (x) => x,
      currentActionInstanceId: '',
      auditLine() {},
      auditSuppressed() {},
      actionDiag() {},
    }

    const delivery = createDelivery(host)
    // Case A: quietLocalOnly + kind filtered out -> skippedKind, zero side effects
    const resSkip = await delivery.deliverTyped(
      { kind: 'success', title: 'Done', subtitle: 'Sub', body: 'Body' },
      { sessionId: 'sess-q1', quietLocalOnly: true, quietActive: true, onDelivered: () => { onDeliveredCalls += 1 } },
    )
    assert.equal(resSkip.skipped, true)
    assert.equal(resSkip.quietLocalOnly, true)
    assert.equal(onDeliveredCalls, 0)
    assert.equal(navIssued, 0)
    assert.equal(actionIssued, 0)
    assert.equal(historyAdds, 0)
    assert.equal(webhookSends, 0)
    assert.equal(telemetry.snapshot().counters.skippedKind, 1)

    // Case B: quietLocalOnly + webhook actually fires -> still zero onDelivered/tokens, 1 history entry, 1 webhook send
    const resFire = await delivery.deliverTyped(
      { kind: 'approval', title: 'Approve', subtitle: 'Sub', body: 'Body' },
      { sessionId: 'sess-q2', quietLocalOnly: true, quietActive: true, onDelivered: () => { onDeliveredCalls += 1 } },
    )
    assert.equal(resFire.skipped, true)
    assert.equal(resFire.quietLocalOnly, true)
    assert.equal(onDeliveredCalls, 0)
    assert.equal(navIssued, 0)
    assert.equal(actionIssued, 0)
    assert.equal(historyAdds, 1)
    assert.equal(webhookSends, 1)
  } finally {
    process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
  }
})

test('W0-A #4: health.js buildDiagnosticReport includes skippedKind and skippedQuiet counters', () => {
  const report = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: 'OK', hint: '' },
    platform: 'win32 10.0',
    channel: 'winrt',
    pluginVersion: '0.7.4',
    nodeVersion: process.version,
    psOk: true,
    probe: { setting: 'Enabled', shortcut: 'yes' },
    settingsSummary: {
      webhookEnabled: true,
      webhookTemplate: 'generic',
      webhookTrigger: 'away',
    },
    webhookStats: {
      counters: {
        sent: 2,
        skippedKind: 3,
        skippedQuiet: 4,
      },
      lastDecision: { kind: 'skippedQuiet', reason: 'quiet' },
    },
  }, 'en')
  assert.ok(report.includes('skippedKind=3'), 'diagnostic report missing skippedKind: ' + report)
  assert.ok(report.includes('skippedQuiet=4'), 'diagnostic report missing skippedQuiet: ' + report)
})

test('W0-A #3 & #6: selfCheckPayload returns clickEnabled and POST /config webhookCustomHeadersPatch preserves kept secrets & rejects invalid patches', async () => {
  let sentHeaders = null
  const { ctx, routes, dispose } = makeCtx()
  mod.apply(ctx, {
    webhookFetch: async (_url, init) => {
      sentHeaders = init.headers
      return { ok: true, status: 200 }
    },
    allowLoopbackWebhook: true,
  })
  await mod.__test.waitForStartupForTest()
  try {
    // #3: selfCheckPayload() includes clickEnabled
    const cfgOff = await callRoute(routes, '/api/dsh-notify/config', 'POST', { clickEnabled: false })
    assert.equal(cfgOff.status, 200)
    const statusOff = JSON.parse((await callRoute(routes, '/api/dsh-notify/status', 'GET')).body)
    assert.equal(statusOff.clickEnabled, false)

    const cfgOn = await callRoute(routes, '/api/dsh-notify/config', 'POST', { clickEnabled: true })
    assert.equal(cfgOn.status, 200)
    const statusOn = JSON.parse((await callRoute(routes, '/api/dsh-notify/status', 'GET')).body)
    assert.equal(statusOn.clickEnabled, true)

    // #6: Seed headers via plain full replace
    const seedRes = await callRoute(routes, '/api/dsh-notify/config', 'POST', {
      webhookCustomHeaders: { 'X-Alpha': 'secret-a', 'X-Beta': 'secret-b' },
    })
    assert.equal(seedRes.status, 200)
    const seedJson = JSON.parse(seedRes.body)
    assert.deepEqual(seedJson.webhookCustomHeaderNames, ['X-Alpha', 'X-Beta'])
    assert.equal(seedJson.warnings.length, 0)

    // Patch: keep X-Alpha, drop X-Beta, add X-Gamma
    const patchRes = await callRoute(routes, '/api/dsh-notify/config', 'POST', {
      webhookCustomHeadersPatch: { keep: ['X-Alpha'], set: { 'X-Gamma': 'secret-c' } },
    })
    assert.equal(patchRes.status, 200)
    const patchJson = JSON.parse(patchRes.body)
    assert.equal(patchJson.warnings.length, 0)
    assert.deepEqual(patchJson.webhookCustomHeaderNames, ['X-Alpha', 'X-Gamma'])
    assert.ok(!patchRes.body.includes('secret-a'), 'secret header value must never be echoed')
    assert.ok(!patchRes.body.includes('secret-c'), 'secret header value must never be echoed')

    // Verify stored values via actual outbound webhook test route
    await callRoute(routes, '/api/dsh-notify/config', 'POST', {
      webhookEnabled: true,
      webhookUrl: 'http://127.0.0.1:19999/hook',
    })
    const testRes = await callRoute(routes, '/api/dsh-notify/webhook/test', 'POST', {})
    assert.equal(testRes.status, 200)
    assert.equal(sentHeaders['X-Alpha'], 'secret-a', 'kept secret header value must be preserved verbatim')
    assert.equal(sentHeaders['X-Gamma'], 'secret-c', 'added header value must be stored')
    assert.equal(sentHeaders['X-Beta'], undefined, 'unkept header must be removed')

    // Case-insensitive override of kept header
    const ovRes = await callRoute(routes, '/api/dsh-notify/config', 'POST', {
      webhookCustomHeadersPatch: { keep: ['X-Alpha', 'X-Gamma'], set: { 'x-alpha': 'updated-a' } },
    })
    assert.equal(ovRes.status, 200)
    const ovJson = JSON.parse(ovRes.body)
    assert.equal(ovJson.warnings.length, 0)
    assert.deepEqual(ovJson.webhookCustomHeaderNames, ['X-Gamma', 'x-alpha'])

    sentHeaders = null
    await callRoute(routes, '/api/dsh-notify/webhook/test', 'POST', {})
    assert.equal(sentHeaders['x-alpha'], 'updated-a')
    assert.equal(sentHeaders['X-Gamma'], 'secret-c')
    assert.equal(sentHeaders['X-Alpha'], undefined)

    // Reject >8 merged headers without clobbering existing headers
    const tooManySet = {}
    for (let i = 1; i <= 7; i += 1) tooManySet['X-Extra-' + i] = 'v' + i
    const tooManyRes = await callRoute(routes, '/api/dsh-notify/config', 'POST', {
      webhookCustomHeadersPatch: { keep: ['x-alpha', 'X-Gamma'], set: tooManySet },
    })
    assert.equal(tooManyRes.status, 200)
    const tooManyJson = JSON.parse(tooManyRes.body)
    assert.ok(tooManyJson.warnings.some((w) => w === th('zh', 'host.webhook.invalidHeaders') || w === th('en', 'host.webhook.invalidHeaders')))
    assert.deepEqual(tooManyJson.webhookCustomHeaderNames, ['X-Gamma', 'x-alpha'])

    // Reject forbidden header without clobbering existing headers
    const forbiddenRes = await callRoute(routes, '/api/dsh-notify/config', 'POST', {
      webhookCustomHeadersPatch: { keep: ['x-alpha'], set: { Host: 'evil.example' } },
    })
    assert.equal(forbiddenRes.status, 200)
    const forbiddenJson = JSON.parse(forbiddenRes.body)
    assert.ok(forbiddenJson.warnings.length >= 1)
    assert.deepEqual(forbiddenJson.webhookCustomHeaderNames, ['X-Gamma', 'x-alpha'])
  } finally {
    dispose()
  }
})
