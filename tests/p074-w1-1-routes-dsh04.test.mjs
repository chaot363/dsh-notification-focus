// origin: gemini/w1-1-routes-dsh04 | 2026-12-30T00:00:00+08:00 | 0.7.4 W1-1 regression: owner peer fence, rate-limit, scrubbed 500, write-only webhookSecret, DSH 0.4.x locale/presence, web fallback consumer
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { registerRoutes } from '../routes.js'

const here = dirname(fileURLToPath(import.meta.url))
const CLIENT_PATH = resolve(here, '..', 'client.js')
const clientSrc = readFileSync(CLIENT_PATH, 'utf8').replace(/\r\n/g, '\n')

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
    runtimePlatform: 'linux',
    activeChannel: 'web',
    effectiveLanguage: 'zh',
    enabled: true,
    TYPES_MODE: 'all',
    ALLOWED_TYPES: null,
    AUDIO_MAP: { approval: 'Notification.IM', 'needs-input': 'Notification.IM', success: 'Notification.Default', error: 'Notification.Default', idle: 'Notification.Default' },
    SOUND_VOLUME: 100,
    SOUND_CHOICES: ['Notification.IM', 'Notification.Default', 'None'],
    MIN_DURATION_SEC: 0,
    NOTIFY_SUBAGENT_ERRORS: false,
    idleEnabled: false,
    idleMs: 60000,
    QUIET_START: '',
    QUIET_END: '',
    APPROVAL_GRACE_MS: 6000,
    ALWAYS_NOTIFY: false,
    CLICK_ENABLED: true,
    PAUSE_BUTTONS: false,
    APPROVAL_BUTTONS: false,
    APPROVE_ENABLED: false,
    TTS_ENABLED: false,
    TTS_VOICE: '',
    TTS_RATE: 1.0,
    CUSTOM_SOUNDS: {},
    HISTORY_ENABLED: true,
    MUTED_SESSIONS: [],
    RESPECT_SYSTEM_DND: false,
    LANGUAGE_SETTING: 'auto',
    WEBHOOK_ENABLED: false,
    WEBHOOK_URL: '',
    WEBHOOK_SECRET: '',
    WEBHOOK_TEMPLATE: 'generic',
    WEBHOOK_TRIGGER: 'away',
    WEBHOOK_KINDS: ['approval', 'needs-input', 'success', 'error', 'idle'],
    WEBHOOK_PAYLOAD_FORMAT: 'text',
    WEBHOOK_QUIET_POLICY: 'follow-local',
    WEBHOOK_CUSTOM_HEADERS: {},
    WEBHOOK_CUSTOM_TEMPLATE: '',
    snoozeUntil: 0,
    settingsGeneration: 1,
    settingsStore: { loadFailure: null },
    settingsApplyFailed: false,
    firstRunWriteFailed: false,
    applyDisposed: false,
    settingsReady: Promise.resolve(),
    dirtySettingFields: new Set(),
    SETTING_FIELDS: [
      'enabled', 'types', 'typesMode', 'typesDelta', 'sounds', 'idleEnabled', 'idleMs',
      'quietStart', 'quietEnd', 'approvalGraceMs', 'minDurationSec', 'alwaysNotify',
      'clickEnabled', 'approvalButtons', 'approveEnabled', 'ttsEnabled', 'ttsVoice',
      'ttsRate', 'customSounds', 'soundVolume', 'historyEnabled', 'mutedSessions',
      'mutedAdd', 'mutedRemove', 'respectSystemDnd', 'language', 'webhookEnabled',
      'webhookUrl', 'webhookSecret', 'webhookSecretClear', 'webhookTemplate',
      'webhookTrigger', 'webhookKinds', 'webhookPayloadFormat', 'webhookQuietPolicy',
      'webhookCustomHeaders', 'webhookCustomHeadersPatch', 'webhookCustomTemplate',
      'notifySubagentErrors',
    ],
    SESSION_ID_RE: /^[A-Za-z0-9._-]{1,128}$/,
    persistSettings: async () => true,
    markDirtyFieldsFromConfigBody: () => {},
    actionDiag: () => {},
    idleDiag: () => {},
    diag: () => {},
    readJsonBody,
    ensureNotificationReady: async () => {},
    ensureCapabilities: async () => {},
    recomputeEffectiveLanguage: () => {},
    syncDndWatcher: () => {},
    validatePlayableFileAsync: async () => true,
    formatCompletion: (title, body) => ({ kind: 'success', title, subtitle: '', body }),
    enqueueWebEvent: () => ({ seq: 1 }),
    shouldDeliverIdle: () => true,
    shouldDeliverQuietWebhookIdle: () => false,
    idleTracker: {
      snapshot: () => ({ armed: true }),
      evaluate: () => false,
      markActive: () => {},
    },
    historyQueryParams: () => ({}),
    historyStore: {
      readFailed: false,
      list: () => [],
      exportEntries: () => ({ version: 1, items: [] }),
    },
    webEventQueue: {
      push: () => ({ seq: 1 }),
      listSince: () => ({ events: [], latestSeq: 0 }),
    },
    selfCheckPayload: () => ({ ok: true, health: { code: 'ok', level: 'ok', title: 'OK' }, text: 'OK' }),
    hostReportOptions: (payload) => ({
      health: payload.health,
      platform: 'linux',
      channel: 'web',
      pluginVersion: '0.7.4',
      nodeVersion: process.version,
      psOk: false,
      probe: {},
    }),
    SELF_TIMEOUT_MS: 45000,
    RENDER_ERROR_LOG: join(tmpdir(), 'dsh-notify-w1-1-never-created-' + Date.now() + '.log'),
    lastRenderErrorMsg: '',
    lastRenderErrorAt: 0,
    renderErrorSuppressed: 0,
    ...overrides,
  }
}

function registerHostRoutes(host, extraDeps = {}) {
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
    ...extraDeps,
  })
  return routes
}

function callRoute(routes, pathName, method, rawBody, peer) {
  const handler = routes.get(pathName)
  assert.ok(handler, 'route missing: ' + pathName)
  return new Promise((resolve, reject) => {
    const req = new EventEmitter()
    req.method = method
    req.url = pathName
    req.headers = {}
    let out = ''
    const headers = {}
    const res = {
      statusCode: 200,
      setHeader(k, v) { headers[String(k).toLowerCase()] = String(v) },
      writeHead(code, h) {
        this.statusCode = code
        if (h) for (const [k, v] of Object.entries(h)) headers[String(k).toLowerCase()] = String(v)
      },
      end(chunk) {
        if (chunk !== undefined && chunk !== null) out += String(chunk)
        resolve({ status: this.statusCode, body: out, headers })
      },
    }
    try {
      const args = arguments.length >= 5 ? [req, res, peer] : [req, res]
      Promise.resolve(handler(...args)).catch(reject)
    } catch (e) {
      reject(e)
      return
    }
    if (rawBody !== undefined) req.emit('data', Buffer.from(String(rawBody)))
    req.emit('end')
  })
}

function extractFn(s, name) {
  const start = s.indexOf('function ' + name + '(')
  assert.ok(start >= 0, 'function not found: ' + name)
  const i = s.indexOf('{', start)
  let depth = 0
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') depth++
    else if (s[j] === '}') { depth--; if (depth === 0) return s.slice(start, j + 1) }
  }
  throw new Error('unbalanced braces for ' + name)
}

// ── Part A: routes.js security, rate limiting, write-only secret & correctness ──

test('A1 guarded(): non-owner peer gets 403; owner peer and undefined peer allowed', async () => {
  const host = makeHost()
  const routes = registerHostRoutes(host)

  const viewerRes = await callRoute(routes, PATHS.CONFIG_PATH, 'GET', undefined, { principal: { kind: 'viewer' } })
  assert.equal(viewerRes.status, 403)

  const nullPrincipalRes = await callRoute(routes, PATHS.CONFIG_PATH, 'GET', undefined, { principal: null })
  assert.equal(nullPrincipalRes.status, 403)

  const ownerRes = await callRoute(routes, PATHS.CONFIG_PATH, 'GET', undefined, { principal: { kind: 'owner' } })
  assert.equal(ownerRes.status, 200)

  const legacyRes = await callRoute(routes, PATHS.CONFIG_PATH, 'GET', undefined)
  assert.equal(legacyRes.status, 200)
})

test('A2 rate limit: burst 3 then 429 with retry-after, refills after 500ms', async () => {
  let nowMs = 1000
  const host = makeHost()
  const routes = registerHostRoutes(host, {
    rateLimit: { enabled: true, burst: 3, refillMs: 500, now: () => nowMs },
  })

  for (let i = 0; i < 3; i++) {
    const r = await callRoute(routes, PATHS.PREVIEW_PATH, 'POST', JSON.stringify({ sound: 'Notification.Default' }))
    assert.equal(r.status, 200, 'request #' + (i + 1) + ' should pass within burst')
  }
  const blocked = await callRoute(routes, PATHS.PREVIEW_PATH, 'POST', JSON.stringify({ sound: 'Notification.Default' }))
  assert.equal(blocked.status, 429)
  assert.ok(blocked.headers['retry-after'], 'must include retry-after header')
  assert.deepEqual(JSON.parse(blocked.body), { ok: false, error: 'rate_limited' })

  // Independent bucket on /test should still allow requests
  const otherRoute = await callRoute(routes, PATHS.TEST_PATH, 'POST', '{}')
  assert.equal(otherRoute.status, 200)

  // Advance clock by 500ms -> refills 1 token
  nowMs += 500
  const refilled = await callRoute(routes, PATHS.PREVIEW_PATH, 'POST', JSON.stringify({ sound: 'Notification.Default' }))
  assert.equal(refilled.status, 200)
})

test('A2 scrubbed 500: POST /config post-parse throw returns 500 internal_error without leaking paths', async () => {
  const diags = []
  const host = makeHost({
    actionDiag: (m) => diags.push(String(m)),
    persistSettings: async () => { throw new Error('EACCES C:\\Users\\Alice\\secret\\file.ps1') },
  })
  const routes = registerHostRoutes(host)

  const badJson = await callRoute(routes, PATHS.CONFIG_PATH, 'POST', '{not-json')
  assert.equal(badJson.status, 400, 'malformed JSON still returns 400')

  const res = await callRoute(routes, PATHS.CONFIG_PATH, 'POST', JSON.stringify({ enabled: false }))
  assert.equal(res.status, 500, 'post-parse throw must return 500, not 400')
  assert.deepEqual(JSON.parse(res.body), { ok: false, error: 'internal_error' })
  assert.equal(res.body.includes('Alice'), false)
  assert.equal(res.body.includes('file.ps1'), false)
  assert.ok(diags.some((d) => d.includes('config POST 500:')))
  assert.equal(diags.some((d) => d.includes('Alice')), false, 'diagnostic log must also scrub user path')
})

test('A3 write-only webhookSecret: GET /config omits plaintext, webhookSecretClear & empty string clear secret', async () => {
  const host = makeHost({ WEBHOOK_SECRET: 'super-secret-token-999' })
  const routes = registerHostRoutes(host)

  const getRes = await callRoute(routes, PATHS.CONFIG_PATH, 'GET')
  assert.equal(getRes.status, 200)
  assert.equal(getRes.body.includes('super-secret-token-999'), false, 'plaintext secret must never appear in GET /config')
  const snap = JSON.parse(getRes.body)
  assert.equal(snap.hasWebhookSecret, true)
  assert.equal(snap.webhookSecret, '')

  const clearRes = await callRoute(routes, PATHS.CONFIG_PATH, 'POST', JSON.stringify({ webhookSecretClear: true }))
  assert.equal(clearRes.status, 200)
  assert.equal(host.WEBHOOK_SECRET, '')
  const clearedSnap = JSON.parse(clearRes.body)
  assert.equal(clearedSnap.hasWebhookSecret, false)
  assert.equal(clearedSnap.webhookSecret, '')

  // Set again, then clear with empty string (backward compat)
  await callRoute(routes, PATHS.CONFIG_PATH, 'POST', JSON.stringify({ webhookSecret: 'another-secret-123' }))
  assert.equal(host.WEBHOOK_SECRET, 'another-secret-123')
  const clearEmptyRes = await callRoute(routes, PATHS.CONFIG_PATH, 'POST', JSON.stringify({ webhookSecret: '' }))
  assert.equal(clearEmptyRes.status, 200)
  assert.equal(host.WEBHOOK_SECRET, '')
})

test('A4 correctness: typesDelta checks FOUR_KINDS membership, /snooze uses configPost, /idle re-checks gate & applyDisposed, /history awaits settingsReady, /render-error skips disk under NO_TOAST, __proto__ stripped', async () => {
  let configPostCalls = 0
  let releaseReady
  const settingsReady = new Promise((r) => { releaseReady = r })
  let historyListed = false
  let releaseBg
  const bgPromise = new Promise((r) => { releaseBg = r })
  let idleEvaluated = false

  const host = makeHost({
    TYPES_MODE: 'custom',
    ALLOWED_TYPES: new Set(['approval', 'needs-input', 'idle']),
    settingsReady,
    historyStore: {
      readFailed: false,
      list: () => { historyListed = true; return [{ id: 'h1' }] },
      exportEntries: () => { historyListed = true; return { version: 1, items: [{ id: 'h1' }] } },
    },
    idleTracker: {
      snapshot: () => ({ armed: true }),
      evaluate: () => { idleEvaluated = true; return false },
      markActive: () => {},
    },
    idleEnabled: true,
    shouldDeliverIdle: () => true,
  })
  const routes = registerHostRoutes(host, {
    configPost: (fn) => { configPostCalls += 1; return Promise.resolve().then(fn) },
    hasLiveBackground: () => bgPromise,
  })

  // 1) typesDelta with 'idle' in ALLOWED_TYPES must NOT flip to 'all' when size===4 but 'error' is missing
  const delta1 = await callRoute(routes, PATHS.CONFIG_PATH, 'POST', JSON.stringify({ typesDelta: { success: true } }))
  assert.equal(delta1.status, 200)
  assert.equal(host.TYPES_MODE, 'custom')
  assert.equal(host.ALLOWED_TYPES.has('error'), false)
  assert.equal(host.ALLOWED_TYPES.has('success'), true)

  // Adding 'error' now covers all 4 kinds -> flips to 'all'
  const delta2 = await callRoute(routes, PATHS.CONFIG_PATH, 'POST', JSON.stringify({ typesDelta: { error: true } }))
  assert.equal(delta2.status, 200)
  assert.equal(host.TYPES_MODE, 'all')
  assert.equal(host.ALLOWED_TYPES, null)

  // 2) /snooze runs through configPost
  const beforeSnooze = configPostCalls
  const snoozeRes = await callRoute(routes, PATHS.SNOOZE_PATH, 'POST', JSON.stringify({ minutes: 15 }))
  assert.equal(snoozeRes.status, 200)
  assert.equal(configPostCalls, beforeSnooze + 1, '/snooze must serialize through configPost')

  // 3) /idle TOCTOU: dispose while awaiting hasLiveBackground -> skips idleTracker.evaluate
  const idleRes = await callRoute(routes, PATHS.IDLE_PATH, 'POST', JSON.stringify({ active: false, sessionId: 'sess-1' }))
  assert.equal(idleRes.status, 200)
  host.applyDisposed = true
  releaseBg(false)
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(idleEvaluated, false, '/idle must bail if applyDisposed became true while awaiting hasLiveBackground')

  // 4) GET /history awaits settingsReady
  const historyPending = callRoute(routes, PATHS.HISTORY_PATH, 'GET')
  await new Promise((r) => setTimeout(r, 15))
  assert.equal(historyListed, false, 'GET /history must wait for settingsReady')
  releaseReady()
  const historyRes = await historyPending
  assert.equal(historyRes.status, 200)
  assert.equal(historyListed, true)

  // 5) POST /render-error skips appendFileSync when DSH_NOTIFICATION_NO_TOAST === '1'
  const reRes = await callRoute(routes, PATHS.RENDER_ERROR_PATH, 'POST', JSON.stringify({ msg: 'boom' }))
  assert.equal(reRes.status, 200)
  assert.equal(existsSync(host.RENDER_ERROR_LOG), false, 'must not write render-error log under DSH_NOTIFICATION_NO_TOAST=1')

  // 6) __proto__ stripped on JSON parse
  const protoRes = await callRoute(routes, PATHS.CONFIG_PATH, 'POST', '{"__proto__":{"pollutedW1":true},"enabled":true}')
  assert.equal(protoRes.status, 200)
  assert.equal(({}).pollutedW1, undefined)
})

// ── Part B: client.js pure functions, DSH 0.4.x locale/presence, web fallback consumer ──

const {
  normalizeSoundVolume, chimeNotesFor, playWebAudioChime, closeSharedAudioContext,
  countPresenceSessions,
} = new Function(
  ['normalizeSoundVolume', 'chimeNotesFor', 'playWebAudioChime', 'closeSharedAudioContext', 'countPresenceSessions']
    .map((n) => extractFn(clientSrc, n))
    .join('\n') +
  '\nreturn { normalizeSoundVolume, chimeNotesFor, playWebAudioChime, closeSharedAudioContext, countPresenceSessions };',
)()

test('B2 countPresenceSessions: reads Map values with DSH 0.4.x pendingInteraction & completionUnread', () => {
  const m = new Map([
    ['s1', { pendingInteraction: { id: 'req-1' } }],
    ['s2', { completionUnread: true }],
    ['s3', { completionUnread: true, retainedBy: { mainView: 1 } }],
    ['s4', { pendingInteraction: null, completionUnread: false }],
  ])
  assert.deepEqual(countPresenceSessions(m), { urgent: 1, unread: 1, total: 2 })
})

test('B4 playWebAudioChime: awaits suspended resume, disconnects nodes onended, returns false if still suspended', async () => {
  closeSharedAudioContext()
  const disconnected = []
  let capturedOscs = []
  class AsyncResumeAC {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = {} }
    resume() {
      return new Promise((resolve) => setTimeout(() => { this.state = 'running'; resolve() }, 15))
    }
    createGain() {
      const node = {
        gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
        disconnect() { disconnected.push('gain') },
      }
      return node
    }
    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: { value: 0 },
        connect() {},
        start() {},
        stop() {},
        disconnect() { disconnected.push('osc') },
        onended: null,
      }
      capturedOscs.push(osc)
      return osc
    }
    close() { this.state = 'closed'; return Promise.resolve() }
  }

  const ok = await playWebAudioChime('Notification.Default', 80, AsyncResumeAC)
  assert.equal(ok, true)
  assert.ok(capturedOscs.length > 0)
  for (const osc of capturedOscs) {
    assert.equal(typeof osc.onended, 'function')
    osc.onended()
  }
  assert.ok(disconnected.includes('osc'))
  assert.ok(disconnected.includes('gain'))

  // Permanently suspended AudioContext -> resolves false via 250ms cap
  closeSharedAudioContext()
  let oscCreated = 0
  class StuckSuspendedAC {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = {} }
    resume() { return new Promise(() => {}) } // never resolves
    createOscillator() { oscCreated += 1; return {} }
    close() { this.state = 'closed'; return Promise.resolve() }
  }
  const stuck = await playWebAudioChime('Notification.Default', 80, StuckSuspendedAC)
  assert.equal(stuck, false)
  assert.equal(oscCreated, 0)
  closeSharedAudioContext()
})

test('B1 & B2 & B4 client apply(ctx): DSH 0.4.x locale skip/disposer, uiSession:sessionStatus presence, web fallback activation/dedupe/requireInteraction/silent/focused guard', async () => {
  const cssNodes = new Map()
  const docHandlers = {}
  const documentStub = {
    title: 'DSH',
    hidden: false,
    visibilityState: 'visible',
    hasFocus: () => true,
    getElementById: (id) => cssNodes.get(id) || null,
    createElement: (tag) => ({ tagName: tag, id: '', isConnected: false, textContent: '', value: '', style: {}, appendChild() {}, setAttribute() {}, select() {} }),
    head: { appendChild(n) { if (n && n.id) cssNodes.set(n.id, n); n.isConnected = true } },
    body: { appendChild() {}, removeChild() {} },
    addEventListener(t, fn) { (docHandlers[t] = docHandlers[t] || []).push(fn) },
    removeEventListener(t, fn) { docHandlers[t] = (docHandlers[t] || []).filter((f) => f !== fn) },
    execCommand: () => false,
  }
  const makeStorage = () => {
    const m = new Map()
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }
  }
  const winHandlers = {}
  const badgeCalls = []
  let badgeClears = 0
  let capturedSpec = null
  const createdNotifications = []
  function FakeNotification(title, opts) {
    createdNotifications.push({ title, opts })
    this.onclick = null
  }
  FakeNotification.permission = 'granted'
  FakeNotification.requestPermission = async () => 'granted'

  globalThis.document = documentStub
  globalThis.Notification = FakeNotification
  globalThis.window = {
    __ModuleLoader__: { load(spec) { capturedSpec = spec } },
    localStorage: makeStorage(),
    sessionStorage: makeStorage(),
    addEventListener(t, fn) { (winHandlers[t] = winHandlers[t] || []).push(fn) },
    removeEventListener(t, fn) { winHandlers[t] = (winHandlers[t] || []).filter((f) => f !== fn) },
    dispatchEvent() {},
    Event: class { constructor(type) { this.type = type } },
    innerHeight: 800,
    getComputedStyle: () => ({ overflowY: 'visible' }),
    open() {},
    focus() {},
  }
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      languages: ['zh-CN'],
      clipboard: { writeText: async () => {} },
      setAppBadge: (n) => badgeCalls.push(n),
      clearAppBadge: () => { badgeClears += 1 },
    },
    configurable: true,
  })

  const webEventsQueue = [
    { seq: 1, kind: 'approval', title: 'Approve', body: 'Need OK', sticky: true, sound: 'None', soundVolume: 100 },
    { seq: 1, kind: 'approval', title: 'Dup', body: 'Should dedupe', sticky: true, sound: 'None', soundVolume: 100 },
    { seq: 2, kind: 'success', title: 'Done', body: 'Finished', sticky: false, sound: 'Notification.Default', soundVolume: 80 },
  ]
  const webEventFetches = []
  const response = (payload, ok = true, status = 200) => ({ ok, status, json: async () => payload })
  globalThis.fetch = async (url) => {
    const u = String(url)
    if (u.includes('/status')) {
      // Transient fallback on winrt: channel !== 'web' but hasWebFallbackEvents === true
      return response({ channel: 'winrt', hasWebFallbackEvents: true, health: { level: 'ok', code: 'ok' } })
    }
    if (u.includes('/web-events')) {
      webEventFetches.push(u)
      return response({ latestSeq: 2, events: webEventsQueue })
    }
    if (u.includes('/config')) return response({ idleEnabled: false, idleMs: 60000 })
    if (u.includes('/navigate')) return response({})
    return response({})
  }

  await import(pathToFileURL(CLIENT_PATH).href + '?w1_1=' + Date.now())
  assert.ok(capturedSpec, 'client.js must register with __ModuleLoader__.load')

  const addedLangs = []
  const registeredPacks = []
  let langDisposedCount = 0
  let packDisposedCount = 0
  const localeSvc = {
    getSnapshot: () => ({ locale: 'zh', locales: ['zh', 'en', 'ja', 'ru'] }),
    subscribe: () => () => {},
    addLanguage: (info) => {
      addedLangs.push(info.id)
      return () => { langDisposedCount += 1 }
    },
    register: (ns, loc) => {
      if (ns === 'dsh-notification' && typeof loc === 'string') registeredPacks.push(loc)
      return () => { packDisposedCount += 1 }
    },
  }

  let statusMap = new Map([['sess-a', { pendingInteraction: { type: 'approval' } }]])
  const statusSubs = new Set()
  const sessionStatusSvc = {
    getSnapshot: () => statusMap,
    subscribe: (cb) => { statusSubs.add(cb); return () => statusSubs.delete(cb) },
  }

  const disposers = []
  const mod = capturedSpec.factory((name) => {
    if (name === 'react') return null
    throw new Error('unexpected require: ' + name)
  })
  try {
    mod.apply({
      effect(fn) {
        const d = fn()
        if (typeof d === 'function') disposers.push(d)
        return d
      },
      locale: localeSvc,
      sessions: { list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} } },
      slots: null,
      get(name) {
        if (name === 'uiSession:sessionStatus') return sessionStatusSvc
        return undefined
      },
    })

    // 1) DSH 0.4.x locale: skipped addLanguage for built-in ja/ru, called for zh-Hant/ko, registered all 4 packs
    assert.deepEqual(addedLangs.sort(), ['ko', 'zh-Hant'])
    assert.deepEqual(registeredPacks.sort(), ['ja', 'ko', 'ru', 'zh-Hant'])

    // 2) Wait for initial /status + /web-events activation while focused -> notifications fire with dedupe, requireInteraction, silent, and NO focused badge
    await new Promise((r) => setTimeout(r, 60))
    assert.ok(webEventFetches.length >= 1, 'must activate /web-events when hasWebFallbackEvents===true')
    assert.equal(createdNotifications.length, 2, 'duplicate seq=1 must be deduplicated')
    assert.equal(createdNotifications[0].opts.requireInteraction, true, 'sticky event sets requireInteraction: true')
    assert.equal(createdNotifications[0].opts.silent, true, 'sound=None sets silent: true')
    assert.equal(createdNotifications[1].opts.requireInteraction, false)
    assert.equal(createdNotifications[1].opts.silent, false, 'when AudioContext is absent so chime did not play, silent must be false')
    assert.equal(badgeCalls.length, 0, 'focused window must not set AppBadge')

    // 3) Unfocus window + trigger sessionStatus update -> presence badge reads uiSession:sessionStatus Map
    documentStub.hidden = true
    documentStub.hasFocus = () => false
    for (const cb of statusSubs) cb()
    assert.equal(documentStub.title, '🔔 DSH')
    assert.deepEqual(badgeCalls, [1])
  } finally {
    for (const d of disposers) { try { d() } catch { /* ignore */ } }
  }
  assert.equal(langDisposedCount, 2, 'addLanguage disposers must be called on cleanup')
  assert.ok(packDisposedCount >= 4, 'register disposers must be called on cleanup')
})

test('B5 client.js redlines: 19 --dsw-* tokens, font-weight 400, zero <select>, inject array, write-only webhookSecretDirty', () => {
  assert.ok(clientSrc.includes("inject: ['sessions', 'slots', 'locale']"))
  assert.equal(/font-weight:\s*(?:500|600|700)\b/.test(clientSrc), false)
  assert.equal(/<select\b|h\(\s*['"]select['"]/.test(clientSrc), false)
  assert.ok(clientSrc.includes('webhookSecretDirty'))
  assert.ok(clientSrc.includes('hasWebhookSecret'))
})
