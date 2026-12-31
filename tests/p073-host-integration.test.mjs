// origin: deepseek-v4.1-flash/w073-w2b-host | 2026-12-27T00:00:00+08:00 | 0.7.3 Wave 2B Host integration: ttsRate, audio extensions, Extended Webhook v2, History v2, Linux L8 approvals, cross-platform capabilities
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { th } from '../i18n.js'
import { AUDIO_EXTENSIONS, validateState, mergeDefaults, exportConfigSnapshot, parseImportedConfig } from '../state-store.js'

const mod = await import('../index.js')
const T = mod.__test

const STATE_DIR = process.env.DSH_NOTIFICATION_STATE_DIR
const STATE_FILE = join(STATE_DIR, 'settings.json')
const HISTORY_FILE = join(STATE_DIR, 'history.json')
const CONFIG_PATH = '/api/dsh-notify/config'
const CONFIG_EXPORT_PATH = '/api/dsh-notify/config/export'
const CONFIG_IMPORT_PATH = '/api/dsh-notify/config/import'
const WEBHOOK_TEST_PATH = '/api/dsh-notify/webhook/test'
const HISTORY_PATH = '/api/dsh-notify/history'
const HISTORY_DELETE_PATH = '/api/dsh-notify/history/delete'
const HISTORY_EXPORT_PATH = '/api/dsh-notify/history/export'
const STATUS_PATH = '/api/dsh-notify/status'
const PREVIEW_PATH = '/api/dsh-notify/preview'
const VOICES_PATH = '/api/dsh-notify/voices'
const EXPORT_PATH = '/api/dsh-notify/export'
const REPORT_PATH = '/api/dsh-notify/report'
const STATE_PATH = '/api/dsh-notify/state'
const FOCUS_PATH = '/api/dsh-notify/focus'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function monoNowMs() {
  return Number(process.hrtime.bigint() / 1000000n)
}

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
    let out
    for (const fn of listeners.get(event) || []) out = fn(...args)
    return out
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
    if (options.query) req.query = options.query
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

async function waitForAsync(predicate, { timeoutMs = 8000, label = 'condition' } = {}) {
  const start = monoNowMs()
  while (monoNowMs() - start < timeoutMs) {
    if (await predicate()) return
    await delay(5)
  }
  assert.fail('timed out waiting for ' + label)
}

function clearState() {
  try { rmSync(STATE_FILE, { force: true }) } catch { /* ignore */ }
  try { rmSync(HISTORY_FILE, { force: true }) } catch { /* ignore */ }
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
const getHistory = async (routes, query = '') => parseJson(await callRoute(routes, HISTORY_PATH, 'GET', undefined, query ? { url: HISTORY_PATH + query } : {}))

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
  historyEnabled: true,
  idleEnabled: false,
  respectSystemDnd: false,
  mutedSessions: [],
  languageEffective: 'zh',
  webhookEnabled: false,
  webhookUrl: '',
  webhookTemplate: 'generic',
  webhookTrigger: 'away',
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

function makeLinuxFixture(overrides = {}) {
  const calls = { detect: 0, deliver: [], monitorCreate: [] }
  const monitors = []
  let deliverResult = { ok: true, backend: 'gdbus', id: 77, code: 0, unsupported: false, error: '' }
  let capsResult = {
    backend: 'gdbus', serverName: 'TestDaemon', serverVendor: 'Test', capabilities: ['actions', 'sound'],
    supportsActions: true, supportsSound: true, supportsBodyMarkup: true,
    hasPicker: false, pickerTool: 'none', hasAudioPlayer: false, audioPlayer: 'none',
    hasTts: false, ttsEngine: 'none', dndSource: 'none', dndStatus: null,
  }
  const spoken = []
  const previews = []
  const voices = []
  const hook = {
    detectLinuxEnv() {
      calls.detect += 1
      return {
        hasSessionBus: true, backend: 'gdbus', audioBackend: 'none', dndSource: 'portal',
        desktop: 'GNOME', ttsBackend: 'none', pickerBackend: 'none', hasDisplay: true,
      }
    },
    async probeLinuxCapabilities() { return capsResult },
    async deliverLinuxNotification(req) {
      calls.deliver.push(req)
      const hasActions = Array.isArray(req.approvalActions) && req.approvalActions.length > 0
      const base = { ...deliverResult }
      if (hasActions) base.approvalActionsAttached = capsResult.supportsActions === true
      return base
    },
    async speakLinuxText(req) { spoken.push(req); return { ok: true, backend: 'spd-say', code: 0, error: '' } },
    async previewLinuxSound(sound, opts) { previews.push({ sound, opts }); return { ok: true, backend: 'canberra-gtk-play', code: 0, error: '', timeout: false } },
    async listLinuxVoices(req) { return voices.length ? { ok: true, backend: 'spd-say', voices, error: '' } : { ok: false, backend: 'none', voices: [], error: 'linux-tts-unavailable' } },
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
    ...overrides,
  }
  return {
    hook, calls, monitors, spoken, previews, voices,
    setDeliverResult(r) { deliverResult = r },
    setCapsResult(c) { capsResult = c },
  }
}

function makeMacFixture(overrides = {}) {
  const delivered = []
  const spoken = []
  const played = []
  let frontResult = { isDshFront: null, reason: 'error' }
  let capsResult = {
    backend: 'osascript', clickCapability: 'osascript', hasTerminalNotifier: false,
    hasOsascript: true, hasAfplay: true, hasSay: true,
    dndStatus: { active: true, source: 'focus-db', reason: null }, dndUnknownReason: null,
  }
  const hook = {
    detectMacosEnv() {
      return {
        available: true, backend: 'osascript', hasTerminalNotifier: false, hasOsascript: true,
        hasAfplay: true, hasSay: true, audioBackend: 'afplay', ttsBackend: 'say',
        pickerBackend: 'osascript', dndSource: 'focus-db', headless: false, clickCapability: 'osascript',
      }
    },
    async probeMacosCapabilities() { return capsResult },
    async probeMacosFrontmost() { return frontResult },
    async deliverMacosNotification(req) { delivered.push(req); return { ok: true, backend: 'osascript', code: 0 } },
    async speakMacosText(req) { spoken.push(req); return { ok: true, backend: 'say', code: 0 } },
    async playMacosAudio(req) { played.push(req); return { ok: true, backend: 'afplay' } },
    async listMacosVoices() { return { ok: true, voices: [], backend: 'say', error: '' } },
    ...overrides,
  }
  return {
    hook, delivered, spoken, played,
    setFrontResult(r) { frontResult = r },
    setCapsResult(c) { capsResult = c },
  }
}

// ── 1. ttsRate: state-store, config GET/POST, status, export/import, Windows/macOS/Linux wiring ──
test('ttsRate: default/clamp/round/ignore-invalid, persist, GET/POST /config, /status, export/import; Windows -Rate mapping', async () => {
  assert.equal(mergeDefaults({}).ttsRate, 1.0)
  assert.equal(validateState({ ttsRate: 2.5 }).ttsRate, 2.0)
  assert.equal(validateState({ ttsRate: 0.1 }).ttsRate, 0.5)
  assert.equal(validateState({ ttsRate: 1.234 }).ttsRate, 1.23)
  assert.equal(validateState({ ttsRate: '1.5' }).ttsRate, undefined)
  assert.equal(validateState({ ttsRate: NaN }).ttsRate, undefined)
  assert.equal('ttsRate' in exportConfigSnapshot({ ttsRate: 1.42 }).settings, true)
  assert.equal(parseImportedConfig({ ttsRate: 1.7 }).settings.ttsRate, 1.7)

  clearState()
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    let cfg = await getConfig(fx.routes)
    assert.equal(cfg.ttsRate, 1.0)

    cfg = await postConfig(fx.routes, { ttsRate: 1.25 })
    assert.equal(cfg.ttsRate, 1.25)
    assert.equal(JSON.parse(readFileSync(STATE_FILE, 'utf8')).ttsRate, 1.25)

    cfg = await postConfig(fx.routes, { ttsRate: 5 })
    assert.equal(cfg.ttsRate, 2.0, 'out-of-range high clamps to 2.0')
    cfg = await postConfig(fx.routes, { ttsRate: 0.1 })
    assert.equal(cfg.ttsRate, 0.5, 'out-of-range low clamps to 0.5')
    cfg = await postConfig(fx.routes, { ttsRate: 0.734 })
    assert.equal(cfg.ttsRate, 0.73, 'rounds to 2 decimals')
    cfg = await postConfig(fx.routes, { ttsRate: 'loud' })
    assert.equal(cfg.ttsRate, 0.73, 'non-number ignored without clobbering')
    cfg = await postConfig(fx.routes, { ttsRate: null })
    assert.equal(cfg.ttsRate, 0.73, 'null ignored without clobbering')

    const status = parseJson(await callRoute(fx.routes, STATUS_PATH, 'GET'))
    assert.equal(status.ttsRate, 0.73)

    const exp = parseJson(await callRoute(fx.routes, CONFIG_EXPORT_PATH, 'GET'))
    assert.equal(exp.settings.ttsRate, 0.73)

    const imp = parseJson(await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', { ttsRate: 1.5, soundVolume: 55 }))
    assert.equal(imp.ok, true)
    assert.equal(imp.config.ttsRate, 1.5)
    assert.equal(imp.appliedKeys.includes('ttsRate'), true)
    assert.equal(JSON.parse(readFileSync(STATE_FILE, 'utf8')).ttsRate, 1.5)

    // Persistence across apply(): disk value restored.
  } finally { fx.dispose() }
  const fx2 = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const restored = await getConfig(fx2.routes)
    assert.equal(restored.ttsRate, 1.5)
  } finally { fx2.dispose() }

  // Windows speak.ps1 -Rate mapping via hook.spawn: 0.5 -> -5, 1.0 -> 0, 2.0 -> +5.
  clearState()
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  delete process.env.DSH_NOTIFICATION_NO_TOAST
  const calls = []
  const fxs = makeCtx()
  try {
    mod.apply(fxs.ctx, { platform: 'win32', channel: 'winrt', spawn: makeFakeSpawn(calls) })
    await T.waitForStartupForTest()
    await getConfig(fxs.routes)
    for (const [rate, expectedArgs] of [[0.5, ['-Rate', '-5']], [1.0, ['-Rate', '0']], [2.0, ['-Rate', '5']]]) {
      await configure(fxs.routes, {
        ttsEnabled: true, ttsVoice: 'TestVoice', ttsRate: rate, historyEnabled: false,
      })
      const before = calls.length
      fxs.emit('session/event', { id: 'sess-tts-' + String(rate).replace('.', ''), header: { title: 'TTS' } }, {
        type: 'turn/end', data: { turn: 'turn-tts-' + rate, reason: { kind: 'completed' } },
      })
      await waitForAsync(() => calls.slice(before).some((c) => c.args.some((a) => String(a).includes('speak.ps1'))), { label: 'speak.ps1 spawn rate=' + rate })
      const speak = calls.slice(before).find((c) => c.args.some((a) => String(a).includes('speak.ps1')))
      const i = speak.args.indexOf('-Rate')
      assert.ok(i >= 0, 'speak.ps1 must receive -Rate')
      assert.equal(speak.args[i + 1], expectedArgs[1], 'rate ' + rate + ' maps to ' + expectedArgs[1])
      await delay(15)
    }
  } finally {
    try { fxs.dispose() } catch { /* ignore */ }
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
  }

  // macOS & Linux receive ttsRate in their TTS backends.
  clearState()
  const mac = makeMacFixture()
  const fxm = await applyModule({ platform: 'darwin', macosNotify: mac.hook, spawn: makeFakeSpawn([]) })
  try {
    await configure(fxm.routes, { ttsEnabled: true, ttsVoice: 'Alex', ttsRate: 1.5, historyEnabled: false })
    fxm.emit('session/event', { id: 'sess-mac-tts', header: { title: 'Mac' } }, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } })
    await waitForAsync(() => mac.spoken.length >= 1, { label: 'mac speakMadcosText' })
    assert.equal(mac.spoken[0].ttsRate, 1.5, 'macOS speakMacosText must receive ttsRate')
  } finally { fxm.dispose() }

  clearState()
  const lf = makeLinuxFixture()
  const fxl = await applyModule({ platform: 'linux', linuxNotify: lf.hook })
  try {
    await configure(fxl.routes, { ttsEnabled: true, ttsVoice: 'Test', ttsRate: 0.75, historyEnabled: false, clickEnabled: false })
    fxl.emit('session/event', { id: 'sess-lin-tts', header: { title: 'Lin' } }, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } })
    await waitForAsync(() => lf.spoken.length >= 1, { label: 'linux speakLinuxText' })
    assert.equal(lf.spoken[0].ttsRate, 0.75, 'Linux speakLinuxText must receive ttsRate')
  } finally { fxl.dispose() }
})

// ── 2. AUDIO_EXTENSIONS 8 formats ───────────────────────────────────────────
test('AUDIO_EXTENSIONS: 8 formats accepted by validatePlayableFile and audioExtCount===8 on /status', async () => {
  assert.deepEqual([...AUDIO_EXTENSIONS], ['.wav', '.mp3', '.m4a', '.wma', '.aac', '.flac', '.ogg', '.opus'])
  const dir = mkdtempSync(join(tmpdir(), 'dsh-p073-audio-'))
  try {
    const asf = Buffer.from([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c, 0, 0, 0, 0])
    const samples = {
      '.wav': Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(4)]),
      '.mp3': Buffer.concat([Buffer.from('ID3'), Buffer.alloc(16)]),
      '.m4a': Buffer.concat([Buffer.alloc(4), Buffer.from('ftyp'), Buffer.alloc(8)]),
      '.wma': asf,
      '.aac': Buffer.from([0xff, 0xf1, 0x50, 0x80, 0, 0x1f, 0xfc, 0, 0, 0, 0, 0]),
      '.flac': Buffer.concat([Buffer.from('fLaC'), Buffer.alloc(12)]),
      '.ogg': Buffer.concat([Buffer.from('OggS'), Buffer.alloc(20)]),
      '.opus': Buffer.concat([Buffer.from('OggS'), Buffer.alloc(20)]),
    }
    for (const ext of AUDIO_EXTENSIONS) {
      const p = join(dir, 'sample' + ext)
      writeFileSync(p, samples[ext])
      assert.equal(mod.validatePlayableFile(p), true, 'validatePlayableFile must accept ' + ext)
    }
    assert.equal(mod.validatePlayableFile(join(dir, 'nope.txt')), false)
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
  clearState()
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const status = parseJson(await callRoute(fx.routes, STATUS_PATH, 'GET'))
    assert.equal(status.audioExtCount, 8)
  } finally { fx.dispose() }
})

// ── 3. Extended Webhook v2: headers/template, safe metadata, stripping, test overrides ──
test('webhook v2 config: save/invalid/omit, safe metadata only, 5 sensitive fields stripped everywhere, /webhook/test overrides', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    const SECRET_HEADER = 'SECRET-HEADER-VALUE-999'
    const SAVED_TEMPLATE = '{"title":"{{title}}","body":"{{body}}","session":"{{session}}","marker":"SECRET-TEMPLATE-BODY-777"}'
    const savedUrl = 'https://hooks.example.com/services/T/SECRET-URL-TOKEN?k=URL-LEAK'
    const savedSecret = 'SECRET-SIGN-KEY-123'

    let res = await callRoute(fx.routes, CONFIG_PATH, 'POST', {
      ...BASE_CONFIG,
      webhookEnabled: true,
      webhookUrl: savedUrl,
      webhookSecret: savedSecret,
      webhookTemplate: 'generic',
      webhookTrigger: 'always',
      webhookCustomHeaders: { 'X-Trace': 'abc', 'X-Api-Key': SECRET_HEADER },
      webhookCustomTemplate: SAVED_TEMPLATE,
    })
    assert.equal(res.status, 200)
    let cfg = parseJson(res)
    assert.deepEqual(cfg.warnings, [])
    assert.equal(cfg.webhookCustomHeadersCount, 2)
    assert.deepEqual(cfg.webhookCustomHeaderNames, ['X-Api-Key', 'X-Trace'])
    assert.equal(cfg.webhookCustomTemplateSet, true)
    assert.equal(cfg.webhookCustomTemplateLength, SAVED_TEMPLATE.length)
    assert.equal('webhookCustomHeaders' in cfg, false, 'GET/POST config must not echo raw headers')
    assert.equal('webhookCustomTemplate' in cfg, false, 'GET/POST config must not echo raw template')
    assert.ok(!res.body.includes(SECRET_HEADER), 'snapshot must not leak header values')
    assert.ok(!res.body.includes('SECRET-TEMPLATE-BODY-777'), 'snapshot must not leak template body')
    const disk1 = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    assert.equal(disk1.webhookCustomHeaders['X-Api-Key'], SECRET_HEADER)
    assert.equal(disk1.webhookCustomTemplate, SAVED_TEMPLATE)

    // Invalid headers/template: localized warning, no clobber, no raw echo.
    res = await callRoute(fx.routes, CONFIG_PATH, 'POST', { webhookCustomHeaders: { Host: 'DO-NOT-ECHO-BAD', 'X-Ok': 5 } })
    cfg = parseJson(res)
    assert.deepEqual(cfg.warnings, [th('zh', 'host.webhook.invalidHeaders')])
    assert.equal(cfg.webhookCustomHeadersCount, 2)
    assert.ok(!res.body.includes('DO-NOT-ECHO-BAD'))
    res = await callRoute(fx.routes, CONFIG_PATH, 'POST', { webhookCustomTemplate: '{bad json DO-NOT-ECHO-TPL' })
    cfg = parseJson(res)
    assert.deepEqual(cfg.warnings, [th('zh', 'host.webhook.invalidCustomTemplate')])
    assert.equal(cfg.webhookCustomTemplateSet, true)
    assert.equal(cfg.webhookCustomTemplateLength, SAVED_TEMPLATE.length)
    assert.ok(!res.body.includes('DO-NOT-ECHO-TPL'))

    // Omitted keys never wipe saved values.
    cfg = await postConfig(fx.routes, { soundVolume: 37 })
    assert.equal(cfg.webhookCustomHeadersCount, 2)
    assert.equal(cfg.webhookCustomTemplateSet, true)
    const disk2 = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    assert.equal(disk2.webhookCustomHeaders['X-Api-Key'], SECRET_HEADER)
    assert.equal(disk2.webhookCustomTemplate, SAVED_TEMPLATE)

    // Defense-in-depth: all 5 sensitive fields absent across export/import/report/status/history.
    const leaks = [SECRET_HEADER, 'SECRET-TEMPLATE-BODY-777', 'SECRET-URL-TOKEN', 'URL-LEAK', savedSecret]
    const assertNoLeaks = (label, text) => {
      for (const s of leaks) assert.ok(!String(text).includes(s), label + ' leaked: ' + s)
    }
    const configExport = await callRoute(fx.routes, CONFIG_EXPORT_PATH, 'GET')
    const exportSnap = parseJson(configExport)
    for (const k of ['webhookUrl', 'webhookEnabled', 'webhookSecret', 'webhookCustomHeaders', 'webhookCustomTemplate']) {
      assert.equal(k in exportSnap.settings, false, 'config/export must strip ' + k)
    }
    assertNoLeaks('config/export', configExport.body)

    const importRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', {
      webhookUrl: 'https://attacker.example/x?SECRET-URL-TOKEN',
      webhookEnabled: true,
      webhookSecret: 'ATTACKER-SECRET',
      webhookCustomHeaders: { 'X-Attacker': 'ATTACKER-HEADER' },
      webhookCustomTemplate: '{"attacker":"ATTACKER-TPL"}',
      soundVolume: 44,
    })
    const imp = parseJson(importRes)
    assert.equal(imp.ok, true)
    for (const k of ['webhookUrl', 'webhookEnabled', 'webhookSecret', 'webhookCustomHeaders', 'webhookCustomTemplate']) {
      assert.ok(imp.ignoredKeys.includes(k), 'import must report ignored ' + k)
      assert.ok(!imp.appliedKeys.includes(k), 'import must never apply ' + k)
    }
    assert.ok(!importRes.body.includes('ATTACKER-SECRET') && !importRes.body.includes('ATTACKER-HEADER') && !importRes.body.includes('ATTACKER-TPL'))
    assert.equal(imp.config.webhookCustomHeadersCount, 2)
    assert.equal(imp.config.webhookCustomTemplateSet, true)
    assert.equal(JSON.parse(readFileSync(STATE_FILE, 'utf8')).webhookSecret, savedSecret)

    const diagExport = await callRoute(fx.routes, EXPORT_PATH, 'POST')
    assert.equal(diagExport.status, 200)
    const exportText = parseJson(diagExport).text
    assertNoLeaks('diagnostic /export', exportText)
    assert.ok(exportText.includes('customHeaders=2'), 'report shows header count only')
    assert.ok(exportText.includes('customTemplate=yes'), 'report shows template-set flag only')
    assert.ok(!exportText.includes('X-Api-Key'), 'report must not include custom header names/values')

    const reportRes = await callRoute(fx.routes, REPORT_PATH, 'POST')
    assert.equal(reportRes.status, 200)
    const decodedReport = decodeURIComponent(parseJson(reportRes).url)
    assertNoLeaks('diagnostic /report', decodedReport)
    assert.ok(decodedReport.includes('customHeaders=2'))

    const statusRes = await callRoute(fx.routes, STATUS_PATH, 'GET')
    assertNoLeaks('status', statusRes.body)
    const statusJson = parseJson(statusRes)
    assert.ok(statusJson.webhookStats && statusJson.webhookStats.counters && typeof statusJson.webhookStats.counters.sent === 'number')

    const historyRes = await callRoute(fx.routes, HISTORY_PATH, 'GET')
    assertNoLeaks('history', historyRes.body)
    const historyExp = await callRoute(fx.routes, HISTORY_EXPORT_PATH, 'GET')
    assertNoLeaks('history/export', historyExp.body)

    // POST /webhook/test: valid overrides used for live test WITHOUT persisting.
    mock.calls.length = 0
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', {
      customHeaders: { 'X-Test-Override': 'override-value' },
      customTemplate: '{"override":true,"title":"{{title}}"}',
    })
    assert.equal(res.status, 200)
    let testJson = parseJson(res)
    assert.equal(testJson.ok, true)
    assert.equal(mock.calls.length, 1)
    assert.equal(mock.calls[0].init.headers['X-Test-Override'], 'override-value')
    assert.equal(mock.calls[0].init.headers['X-Api-Key'], undefined, 'override headers replace saved headers for this test')
    const sentBody = JSON.parse(mock.calls[0].init.body)
    assert.equal(sentBody.override, true)
    assert.ok(typeof sentBody.title === 'string' && sentBody.title.length > 0)
    assert.ok(!res.body.includes('override-value'), 'test response must not echo header value')
    assert.ok(!res.body.includes('override":true') && !res.body.includes('"override":true'))
    cfg = await getConfig(fx.routes)
    assert.equal(cfg.webhookCustomHeadersCount, 2)
    assert.equal(cfg.webhookCustomHeaderNames.includes('X-Test-Override'), false, 'override must not persist')
    assert.equal(JSON.parse(readFileSync(STATE_FILE, 'utf8')).webhookCustomHeaders['X-Api-Key'], SECRET_HEADER)

    // Invalid overrides rejected cleanly, no fetch, no raw echo.
    const before = mock.calls.length
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { customHeaders: { Cookie: 'BAD-NO-ECHO' } })
    testJson = parseJson(res)
    assert.deepEqual(testJson, { ok: false, status: 0, error: 'invalid-headers', message: th('zh', 'host.webhook.invalidHeaders') })
    assert.ok(!res.body.includes('BAD-NO-ECHO'))
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { customTemplate: '{not-json BAD-TPL-ECHO' })
    testJson = parseJson(res)
    assert.deepEqual(testJson, { ok: false, status: 0, error: 'invalid-custom-template', message: th('zh', 'host.webhook.invalidCustomTemplate') })
    assert.ok(!res.body.includes('BAD-TPL-ECHO'))
    assert.equal(mock.calls.length, before, 'invalid overrides must not send')

    // Default /webhook/test (no overrides) uses saved headers/template.
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', {})
    assert.equal(res.status, 200)
    assert.equal(parseJson(res).ok, true)
    assert.equal(mock.calls.length, before + 1)
    assert.equal(mock.calls[before].init.headers['X-Api-Key'], SECRET_HEADER)
    const savedBody = JSON.parse(mock.calls[before].init.body)
    assert.equal(savedBody.marker, 'SECRET-TEMPLATE-BODY-777')
  } finally { fx.dispose() }
})

// ── 4. dropped webhook recorded into history + telemetry ────────────────────
test('webhook dropped: history webhookResult=dropped and /status webhookStats.counters.dropped', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  delete process.env.DSH_NOTIFICATION_NO_TOAST
  let fx = null
  try {
    fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
    await configure(fx.routes, {
      historyEnabled: true,
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/dropped-test',
      webhookTemplate: 'generic',
      webhookTrigger: 'always',
      webhookSecret: '',
    })
    const pending = []
    mock.setResponder(() => new Promise((resolve) => { pending.push(resolve) }))
    // 2 active + 8 queued accepted; the 11th hits queue-full → dropped.
    for (let i = 1; i <= 11; i++) {
      fx.emit('session/event', { id: 'sess-drop-' + i, header: { title: 'Drop ' + i } }, {
        type: 'turn/end', data: { turn: 'td-' + i, reason: { kind: 'completed' } },
      })
    }
    await waitForAsync(async () => {
      const h = await getHistory(fx.routes)
      return h.items.some((it) => it.sessionId === 'sess-drop-11' && it.webhookResult === 'dropped')
    }, { timeoutMs: 3000, label: 'history webhookResult dropped' })
    const status = parseJson(await callRoute(fx.routes, STATUS_PATH, 'GET'))
    assert.ok(status.webhookStats.counters.dropped >= 1, 'telemetry dropped counter must increment')
    assert.equal(status.webhookStats.lastDecision && status.webhookStats.lastDecision.kind, 'dropped')
    // Restore test mode BEFORE settling mocks/dispose so no old async history/log writes race later tests.
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
    // Settle the two in-flight mocks so no 8s timeout timer lingers into later tests.
    for (const resolve of pending.splice(0)) resolve({ ok: false, status: 500 })
    await delay(20)
  } finally {
    // Restore test mode BEFORE dispose so queued dropped results never write history/logs into later tests.
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
    if (fx) { try { fx.dispose() } catch { /* ignore */ } }
    await delay(20)
  }
})

// ── 5. History v2: filters, delete, export, same-ms exact id updates ─────────
test('History v2: GET /history filters, POST /history/delete, GET /history/export (zero secrets), concurrent same-ms exact id', async () => {
  clearState()
  const now = Date.now()
  writeFileSync(HISTORY_FILE, JSON.stringify({
    v: 2,
    items: [
      { id: 'hist-a', ts: now - 1000, kind: 'success', title: 'Alpha done', subtitle: 'sub one', sessionId: 'sess-a', result: 'delivered', webhookResult: 'sent' },
      { id: 'hist-b', ts: now - 2000, kind: 'error', title: 'Beta failed', subtitle: 'alpha note', sessionId: 'sess-b', result: 'failed', webhookResult: 'failed' },
      { id: 'hist-c', ts: now - 3000, kind: 'error', title: 'Gamma failed', subtitle: 'sub three', sessionId: 'sess-a', result: 'delivered', webhookResult: 'dropped' },
      { id: 'hist-d', ts: now - 4000, kind: 'idle', title: 'Delta idle', subtitle: 'sub four', sessionId: 'sess-d', result: 'delivered' },
    ],
  }), 'utf8')
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    await waitForAsync(async () => (await getHistory(fx.routes)).items.length === 4, { label: 'history preload', timeoutMs: 25000 })

    let h = await getHistory(fx.routes, '?kind=error')
    assert.deepEqual(h.items.map((i) => i.id), ['hist-b', 'hist-c'])
    h = await getHistory(fx.routes, '?q=alpha')
    assert.deepEqual(h.items.map((i) => i.id).sort(), ['hist-a', 'hist-b'], 'q matches title/subtitle case-insensitively')
    h = await getHistory(fx.routes, '?sessionId=sess-a&kind=error')
    assert.deepEqual(h.items.map((i) => i.id), ['hist-c'])
    h = await getHistory(fx.routes, '?webhookResult=dropped')
    assert.deepEqual(h.items.map((i) => i.id), ['hist-c'])
    h = await getHistory(fx.routes, '?limit=2')
    assert.equal(h.items.length, 2)
    assert.deepEqual(h.items.map((i) => i.id), ['hist-a', 'hist-b'])
    h = await getHistory(fx.routes, '?before=' + (now - 1500))
    assert.deepEqual(h.items.map((i) => i.id), ['hist-b', 'hist-c', 'hist-d'])
    assert.deepEqual(Object.keys(h).sort(), ['enabled', 'items', 'readFailed'], 'existing GET /history response shape preserved')

    // query via req.query object also supported
    h = parseJson(await callRoute(fx.routes, HISTORY_PATH, 'GET', undefined, { query: { q: 'gamma' } }))
    assert.deepEqual(h.items.map((i) => i.id), ['hist-c'])

    // GET /history/export
    let expRes = await callRoute(fx.routes, HISTORY_EXPORT_PATH, 'GET', undefined, { url: HISTORY_EXPORT_PATH + '?kind=error&webhookResult=failed' })
    assert.equal(expRes.status, 200)
    let exp = parseJson(expRes)
    assert.equal(exp.ok, true)
    assert.equal(typeof exp.v, 'number')
    assert.equal(typeof exp.exportedAt, 'string')
    assert.equal(exp.count, 1)
    assert.deepEqual(exp.items.map((i) => i.id), ['hist-b'])
    for (const it of exp.items) {
      assert.deepEqual(Object.keys(it).sort(), ['id', 'kind', 'result', 'sessionId', 'subtitle', 'title', 'ts', 'webhookResult'])
    }
    assert.equal((await callRoute(fx.routes, HISTORY_EXPORT_PATH, 'POST')).status, 405)

    // POST /history/delete
    let del = await callRoute(fx.routes, HISTORY_DELETE_PATH, 'POST', { id: 'hist-b' })
    assert.equal(del.status, 200)
    assert.deepEqual(parseJson(del), { ok: true, removed: true, count: 3 })
    h = await getHistory(fx.routes)
    assert.equal(h.items.length, 3)
    assert.equal(h.items.some((i) => i.id === 'hist-b'), false)
    del = await callRoute(fx.routes, HISTORY_DELETE_PATH, 'POST', { id: 'hist-b' })
    assert.deepEqual(parseJson(del), { ok: true, removed: false, count: 3 })
    del = await callRoute(fx.routes, HISTORY_DELETE_PATH, 'POST', { id: 'bad id!' })
    assert.equal(del.status, 200)
    assert.deepEqual(parseJson(del), { ok: true, removed: false, count: 3 })
    assert.equal((await callRoute(fx.routes, HISTORY_DELETE_PATH, 'POST', {})).status, 400)
    assert.equal((await callRoute(fx.routes, HISTORY_DELETE_PATH, 'POST', '{broken', { raw: true })).status, 400)
    assert.equal((await callRoute(fx.routes, HISTORY_DELETE_PATH, 'GET')).status, 405)
    // disk reflects deletion
    const disk = JSON.parse(readFileSync(HISTORY_FILE, 'utf8'))
    assert.deepEqual(disk.items.map((i) => i.id).sort(), ['hist-a', 'hist-c', 'hist-d'])
  } finally { fx.dispose() }

  // Concurrent same-millisecond entries update exact ids (both result and webhookResult).
  clearState()
  const mock = makeWebhookFetch()
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  delete process.env.DSH_NOTIFICATION_NO_TOAST
  let fxSame = null
  const realDateNow = Date.now
  try {
    fxSame = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
    await configure(fxSame.routes, {
      historyEnabled: true,
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/same-ms',
      webhookTrigger: 'always',
      webhookTemplate: 'generic',
      webhookSecret: '',
    })
    const fixed = realDateNow()
    Date.now = () => fixed
    fxSame.emit('session/event', { id: 'sess-same-1', header: { title: 'Same 1' } }, { type: 'turn/end', data: { turn: 'same-a', reason: { kind: 'completed' } } })
    fxSame.emit('session/event', { id: 'sess-same-2', header: { title: 'Same 2' } }, { type: 'turn/end', data: { turn: 'same-b', reason: { kind: 'completed' } } })
    await waitForAsync(async () => {
      const h = await getHistory(fxSame.routes)
      const a = h.items.find((i) => i.sessionId === 'sess-same-1')
      const b = h.items.find((i) => i.sessionId === 'sess-same-2')
      return Boolean(a && b && a.result === 'delivered' && b.result === 'delivered' && a.webhookResult === 'sent' && b.webhookResult === 'sent')
    }, { timeoutMs: 3000, label: 'same-ms entries both updated' })
    const h = await getHistory(fxSame.routes)
    const a = h.items.find((i) => i.sessionId === 'sess-same-1')
    const b = h.items.find((i) => i.sessionId === 'sess-same-2')
    assert.ok(a && b)
    assert.notEqual(a.id, b.id, 'same-ms entries must have distinct explicit ids')
    assert.equal(a.ts, b.ts, 'both entries share the same millisecond timestamp')
    assert.equal(a.result, 'delivered')
    assert.equal(b.result, 'delivered')
    assert.equal(a.webhookResult, 'sent')
    assert.equal(b.webhookResult, 'sent')
  } finally {
    Date.now = realDateNow
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
    if (fxSame) { try { fxSame.dispose() } catch { /* ignore */ } }
    await delay(20)
  }
})

// ── 6. Linux L8 safe opt-in approvals + pendingApprovals cleanup ─────────────
test('Linux L8 approvals: opt-in localized actions, reject/approve token+binding pipeline, no decide/request, pending cleanup on muted/type-filtered', async () => {
  clearState()
  const lf = makeLinuxFixture()
  const fx = makeCtx()
  const approvalCalls = { decide: 0, request: 0 }
  fx.ctx.approval = {
    decide() { approvalCalls.decide++; throw new Error('must never call approval.decide') },
    request() { approvalCalls.request++; throw new Error('must never call approval.request') },
  }
  mod.apply(fx.ctx, { platform: 'linux', linuxNotify: lf.hook, spawn: makeFakeSpawn([]) })
  try {
    await T.waitForStartupForTest()
    await getConfig(fx.routes)
    await configure(fx.routes, {
      approvalButtons: true,
      approveEnabled: true,
      clickEnabled: false,
      approvalGraceMs: 0,
      historyEnabled: false,
    })
    assert.ok(lf.monitors.length >= 1, 'approvalButtons=true must start Linux action monitor even when clickEnabled=false')

    // Approval 1: reject via Linux D-Bus action
    const sid1 = 'sess-l8-reject'
    fx.emit('session/event', { id: sid1, header: { title: 'L8 One' } }, {
      type: 'tool/call', data: { callId: 'call-l8-1', name: 'Bash', arguments: JSON.stringify({ command: 'echo hi' }) },
    })
    fx.emit('session/event', { id: sid1, header: { title: 'L8 One' } }, {
      type: 'approval/asked', data: { id: 'asked-l8-1', callId: 'call-l8-1', toolName: 'Bash', reason: 'needs approval' },
    })
    await waitForAsync(() => lf.calls.deliver.length >= 1, { label: 'linux approval delivered' })
    const req1 = lf.calls.deliver[0]
    assert.equal(req1.kind, 'approval')
    assert.ok(Array.isArray(req1.approvalActions) && req1.approvalActions.length === 3, 'reject+open+approve actions expected')
    const byOp1 = Object.fromEntries(req1.approvalActions.map((a) => [a.action.op, a]))
    assert.equal(byOp1.reject.label, th('zh', 'host.linux.actionReject'))
    assert.equal(byOp1.open.label, th('zh', 'host.linux.actionOpen'))
    assert.equal(byOp1.approve.label, th('zh', 'host.linux.actionApprove'))
    assert.equal(byOp1.reject.action.key, 'asked-l8-1')
    assert.ok(typeof byOp1.reject.action.token === 'string' && byOp1.reject.action.token.length >= 16)
    assert.ok(byOp1.approve.action.token && byOp1.approve.action.token !== byOp1.reject.action.token)
    assert.equal(byOp1.approve.action.callId, 'call-l8-1')
    assert.equal(byOp1.approve.action.sessionId, sid1)
    assert.equal(byOp1.approve.action.toolName, 'Bash')
    assert.match(byOp1.approve.action.argsHash, /^[a-f0-9]{16}$/)
    assert.ok(req1.openLabel)
    assert.equal(lf.monitors[lf.monitors.length - 1].tracked.length >= 1, true, 'notification id tracked for actions')

    // Create the waterfall waiter as the real approval/request handler would.
    let uiResolve1
    const ui1 = new Promise((r) => { uiResolve1 = r })
    const vetoListener = fx.listeners.get('approval/request')[0]
    const race1 = vetoListener({ callId: 'call-l8-1', toolName: 'Bash' }, () => ui1)
    // Simulate Linux ActionInvoked('reject') with the opaque action payload.
    const mon = lf.monitors[lf.monitors.length - 1]
    mon.opts.onAction({ id: 77, actionKey: 'reject', action: byOp1.reject.action, meta: { sessionId: sid1, kind: 'approval' } })
    assert.equal(await race1, 'rejected', 'valid Linux reject action must resolve waterfall rejected')
    assert.equal(T.lastClickAction && T.lastClickAction.event, 'reject-delivered')
    uiResolve1('ui')
    // Replay of same action payload must fail (single-use token already consumed).
    const replayRace = vetoListener({ callId: 'call-l8-1-b', toolName: 'Bash' }, () => Promise.resolve('ui2'))
    // (No pending asked for call-l8-1-b so askedId empty -> waiter keyed call-l8-1-b; old action key asked-l8-1 cannot consume it.)
    mon.opts.onAction({ id: 78, actionKey: 'reject', action: byOp1.reject.action, meta: { sessionId: sid1, kind: 'approval' } })
    assert.equal(await replayRace, 'ui2', 'replayed token must not resolve another waiter')
    fx.emit('session/event', { id: sid1, header: { title: 'L8 One' } }, { type: 'approval/decided', data: { id: 'asked-l8-1', outcome: 'rejected' } })

    // Approval 2: approve once via Linux action
    const sid2 = 'sess-l8-approve'
    fx.emit('session/event', { id: sid2, header: { title: 'L8 Two' } }, {
      type: 'tool/call', data: { callId: 'call-l8-2', name: 'Bash', arguments: JSON.stringify({ command: 'echo approve' }) },
    })
    fx.emit('session/event', { id: sid2, header: { title: 'L8 Two' } }, {
      type: 'approval/asked', data: { id: 'asked-l8-2', callId: 'call-l8-2', toolName: 'Bash', reason: 'needs approval' },
    })
    await waitForAsync(() => lf.calls.deliver.length >= 2, { label: 'second linux approval delivered' })
    const req2 = lf.calls.deliver[1]
    const byOp2 = Object.fromEntries(req2.approvalActions.map((a) => [a.action.op, a]))
    assert.ok(byOp2.approve, 'approve action present when approveEnabled=true and binding valid')
    let uiResolve2
    const ui2 = new Promise((r) => { uiResolve2 = r })
    const race2 = vetoListener({ callId: 'call-l8-2', toolName: 'Bash' }, () => ui2)
    mon.opts.onAction({ id: 79, actionKey: 'approve', action: byOp2.approve.action, meta: { sessionId: sid2, kind: 'approval' } })
    assert.equal(await race2, 'allowed-once', 'valid Linux approve action resolves allowed-once')
    assert.equal(T.lastClickAction && T.lastClickAction.event, 'approve-delivered')
    uiResolve2('ui')
    fx.emit('session/event', { id: sid2, header: { title: 'L8 Two' } }, { type: 'approval/decided', data: { id: 'asked-l8-2', outcome: 'allowed-once' } })

    // Linux open action queues navigation (approval action, explicit opt-in).
    const openReq = byOp2.open.action
    assert.equal(openReq.op, 'open')
    mon.opts.onAction({ id: 80, actionKey: 'open', action: openReq, meta: { sessionId: sid2, kind: 'approval' } })
    const nav = parseJson(await callRoute(fx.routes, '/api/dsh-notify/navigate', 'GET'))
    assert.equal(nav.sessionId, sid2)

    // approveEnabled=false → approve action absent, reject/open still present.
    await configure(fx.routes, { approvalButtons: true, approveEnabled: false, approvalGraceMs: 0, historyEnabled: false })
    fx.emit('session/event', { id: 'sess-l8-noapprove', header: { title: 'L8 NA' } }, {
      type: 'tool/call', data: { callId: 'call-l8-3', name: 'Bash', arguments: JSON.stringify({ command: 'echo x' }) },
    })
    fx.emit('session/event', { id: 'sess-l8-noapprove', header: { title: 'L8 NA' } }, {
      type: 'approval/asked', data: { id: 'asked-l8-3', callId: 'call-l8-3', toolName: 'Bash', reason: 'needs approval' },
    })
    await waitForAsync(() => lf.calls.deliver.length >= 3, { label: 'third linux approval delivered' })
    const req3 = lf.calls.deliver[2]
    assert.deepEqual(req3.approvalActions.map((a) => a.action.op), ['reject', 'open'], 'approve action must be opt-in')
    fx.emit('session/event', { id: 'sess-l8-noapprove', header: { title: 'L8 NA' } }, { type: 'approval/decided', data: { id: 'asked-l8-3', outcome: 'rejected' } })
  } finally { fx.dispose() }

  // supportsActions=false path (fresh apply to reset capability cache).
  clearState()
  const lf2 = makeLinuxFixture()
  lf2.setCapsResult({ backend: 'gdbus', capabilities: [], supportsActions: false, supportsSound: true, supportsBodyMarkup: true })
  const fx2 = await applyModule({ platform: 'linux', linuxNotify: lf2.hook, spawn: makeFakeSpawn([]) })
  try {
    await configure(fx2.routes, { approvalButtons: true, approveEnabled: true, clickEnabled: false, approvalGraceMs: 0, historyEnabled: false })
    fx2.emit('session/event', { id: 'sess-l8-nocaps', header: { title: 'NoCaps' } }, {
      type: 'tool/call', data: { callId: 'call-l8-nc', name: 'Bash', arguments: JSON.stringify({ command: 'echo x' }) },
    })
    fx2.emit('session/event', { id: 'sess-l8-nocaps', header: { title: 'NoCaps' } }, {
      type: 'approval/asked', data: { id: 'asked-l8-nc', callId: 'call-l8-nc', toolName: 'Bash', reason: 'x' },
    })
    await waitForAsync(() => lf2.calls.deliver.length >= 1, { label: 'linux delivery no actions capability' })
    const reqNc = lf2.calls.deliver[0]
    assert.ok(!Array.isArray(reqNc.approvalActions) || reqNc.approvalActions.length === 0, 'no actions passed when daemon lacks actions capability')
    fx2.emit('session/event', { id: 'sess-l8-nocaps', header: { title: 'NoCaps' } }, { type: 'approval/decided', data: { id: 'asked-l8-nc', outcome: 'rejected' } })
  } finally { fx2.dispose() }

  // pendingApprovals cleanup when muted / type-filtered early return.
  clearState()
  const lf3 = makeLinuxFixture()
  const fx3 = await applyModule({ platform: 'linux', linuxNotify: lf3.hook, spawn: makeFakeSpawn([]) })
  try {
    await configure(fx3.routes, {
      approvalButtons: true, approveEnabled: true, clickEnabled: false, approvalGraceMs: 0,
      mutedSessions: ['sess-muted-l8'], typesMode: 'custom', types: ['success', 'error', 'needs-input', 'idle', 'approval'],
    })
    fx3.emit('session/event', { id: 'sess-muted-l8', header: { title: 'Muted' } }, {
      type: 'approval/asked', data: { id: 'asked-muted-l8', callId: 'call-muted-l8', toolName: 'Bash', reason: 'x' },
    })
    await delay(30)
    let state = parseJson(await callRoute(fx3.routes, STATE_PATH, 'GET'))
    assert.equal(state.approvals.some((p) => p.askedId === 'asked-muted-l8'), false, 'muted early return must not leak pendingApprovals')
    assert.equal(lf3.calls.deliver.length, 0, 'muted approval must not deliver Linux toast')
    // No leaked token either: rejectStore snapshot not exposed; verify state empty suffices.

    await configure(fx3.routes, {
      mutedSessions: [], typesMode: 'custom', types: ['success'], approvalGraceMs: 0,
    })
    fx3.emit('session/event', { id: 'sess-filtered-l8', header: { title: 'Filtered' } }, {
      type: 'approval/asked', data: { id: 'asked-filtered-l8', callId: 'call-filtered-l8', toolName: 'Bash', reason: 'x' },
    })
    await delay(30)
    state = parseJson(await callRoute(fx3.routes, STATE_PATH, 'GET'))
    assert.equal(state.approvals.some((p) => p.askedId === 'asked-filtered-l8'), false, 'type-filtered early return must not leak pendingApprovals')
    assert.equal(lf3.calls.deliver.length, 0, 'type-filtered approval must not deliver Linux toast')
  } finally { fx3.dispose() }

  assert.equal(approvalCalls.decide, 0, 'approval.decide must never be called')
  assert.equal(approvalCalls.request, 0, 'approval.request must never be called')

  // Linux /preview & /voices wired through hook.
  clearState()
  const lf4 = makeLinuxFixture()
  lf4.voices.push({ name: 'English', lang: 'en' }, { name: 'Chinese', lang: 'zh' })
  const fx4 = await applyModule({ platform: 'linux', linuxNotify: lf4.hook, spawn: makeFakeSpawn([]) })
  try {
    let res = await callRoute(fx4.routes, PREVIEW_PATH, 'POST', { sound: 'Notification.IM' })
    assert.equal(res.status, 200)
    const pv = parseJson(res)
    assert.equal(pv.ok, true)
    assert.equal(pv.sound, 'Notification.IM')
    assert.equal(pv.played, true)
    assert.equal(lf4.previews.length, 1)
    assert.equal(lf4.previews[0].sound, 'Notification.IM')
    assert.equal((await callRoute(fx4.routes, PREVIEW_PATH, 'POST', { sound: 'bad sound;' })).status, 400)
    res = await callRoute(fx4.routes, VOICES_PATH, 'GET')
    assert.equal(res.status, 200)
    assert.deepEqual(parseJson(res), {
      voices: ['English', 'Chinese'],
      voicesMeta: [{ name: 'English', lang: 'en' }, { name: 'Chinese', lang: 'zh' }],
    })
  } finally { fx4.dispose() }
})

// ── 7. Cross-platform /status capability payload + macOS frontmost fail-open ─
test('cross-platform /status capability fields (web/macOS/Linux) and macOS frontmost fail-open', async () => {
  clearState()
  const fxWeb = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const st = parseJson(await callRoute(fxWeb.routes, STATUS_PATH, 'GET'))
    for (const k of ['capabilities', 'clickCapability', 'dndUnknownReason', 'ttsAvailable', 'audioExtCount', 'channelFallbackReason', 'ttsRate', 'webhookStats']) {
      assert.ok(Object.prototype.hasOwnProperty.call(st, k), '/status missing field ' + k)
    }
    assert.equal(st.capabilities, null)
    assert.equal(st.clickCapability, 'none')
    assert.equal(st.dndUnknownReason, null)
    assert.equal(st.audioExtCount, 8)
    assert.equal(typeof st.ttsAvailable, 'boolean')
    assert.equal(typeof st.ttsRate, 'number')
    assert.equal(st.channelFallbackReason, null)
    assert.ok(st.webhookStats && st.webhookStats.counters && Array.isArray(Object.keys(st.webhookStats.counters)))
    for (const kind of ['sent', 'failed', 'timeout', 'dropped', 'skippedDisabled', 'skippedNoUrl', 'skippedTrigger', 'skippedNotAway']) {
      assert.equal(typeof st.webhookStats.counters[kind], 'number')
    }
    assert.equal('lastDecision' in st.webhookStats, true)
  } finally { fxWeb.dispose() }

  clearState()
  const mac = makeMacFixture()
  mac.setCapsResult({
    backend: 'osascript', clickCapability: 'osascript', hasTerminalNotifier: false,
    hasOsascript: true, hasAfplay: true, hasSay: true,
    dndStatus: { active: null, source: 'none', reason: 'tcc-denied' }, dndUnknownReason: 'tcc-denied',
  })
  const fxMac = await applyModule({ platform: 'darwin', macosNotify: mac.hook, spawn: makeFakeSpawn([]) })
  try {
    const st = parseJson(await callRoute(fxMac.routes, STATUS_PATH, 'GET'))
    assert.ok(st.capabilities && typeof st.capabilities === 'object')
    assert.equal(st.capabilities.backend, 'osascript')
    assert.equal(st.capabilities.clickCapability, 'osascript')
    assert.equal(st.clickCapability, 'osascript')
    assert.equal(st.dndUnknownReason, 'tcc-denied')
    assert.equal(st.supportsActions, false)
    assert.equal(st.ttsAvailable, true)
    assert.equal(st.channelFallbackReason, null)
  } finally { fxMac.dispose() }

  clearState()
  const lf = makeLinuxFixture()
  const fxLin = await applyModule({ platform: 'linux', linuxNotify: lf.hook, spawn: makeFakeSpawn([]) })
  try {
    const st = parseJson(await callRoute(fxLin.routes, STATUS_PATH, 'GET'))
    assert.ok(st.capabilities && typeof st.capabilities === 'object')
    assert.equal(st.capabilities.supportsActions, true)
    assert.equal(st.supportsActions, true)
    assert.equal(st.clickCapability, 'actions')
    assert.equal(st.dndUnknownReason, null)
    assert.equal(st.audioExtCount, 8)
  } finally { fxLin.dispose() }

  // macOS frontmost: true suppresses when client focus absent; null/error FAILS OPEN (delivers).
  clearState()
  const macTrue = makeMacFixture()
  macTrue.setFrontResult({ isDshFront: true })
  const fxTrue = await applyModule({ platform: 'darwin', macosNotify: macTrue.hook, spawn: makeFakeSpawn([]) })
  try {
    await configure(fxTrue.routes, { historyEnabled: false, clickEnabled: false })
    fxTrue.emit('session/event', { id: 'sess-front-true', header: { title: 'Front' } }, { type: 'turn/end', data: { turn: 'ft', reason: { kind: 'completed' } } })
    await delay(40)
    assert.equal(macTrue.delivered.length, 0, 'isDshFront===true must be treated as focused (suppressed)')
  } finally { fxTrue.dispose() }

  for (const front of [null, 'error']) {
    clearState()
    const macFail = makeMacFixture()
    macFail.setFrontResult({ isDshFront: null, reason: front || 'error' })
    const fxFail = await applyModule({ platform: 'darwin', macosNotify: macFail.hook, spawn: makeFakeSpawn([]) })
    try {
      await configure(fxFail.routes, { historyEnabled: false, clickEnabled: false })
      fxFail.emit('session/event', { id: 'sess-front-fail', header: { title: 'FrontFail' } }, { type: 'turn/end', data: { turn: 'ff', reason: { kind: 'completed' } } })
      await waitForAsync(() => macFail.delivered.length >= 1, { label: 'macOS frontmost fail-open delivery' })
    } finally { fxFail.dispose() }
  }

  // Frontmost probe throwing must fail open too.
  clearState()
  const macThrow = makeMacFixture({
    async probeMacosFrontmost() { throw new Error('lsappinfo missing') },
  })
  const fxThrow = await applyModule({ platform: 'darwin', macosNotify: macThrow.hook, spawn: makeFakeSpawn([]) })
  try {
    await configure(fxThrow.routes, { historyEnabled: false, clickEnabled: false })
    fxThrow.emit('session/event', { id: 'sess-front-throw', header: { title: 'Throw' } }, { type: 'turn/end', data: { turn: 'fa', reason: { kind: 'completed' } } })
    await waitForAsync(() => macThrow.delivered.length >= 1, { label: 'macOS frontmost throw fail-open delivery' })
  } finally { fxThrow.dispose() }
})

// ── 8. gateRequest auth enforced on ALL new routes ───────────────────────────
test('gateRequest auth enforced on new routes (/history/delete, /history/export) + legacy 401/fail-closed 403', async () => {
  clearState()
  const denied = makeCtx({ connection: { requestRejection: () => 401 } })
  mod.apply(denied.ctx, { platform: 'darwin', channel: 'web' })
  try {
    await T.waitForStartupForTest()
    assert.equal((await callRoute(denied.routes, HISTORY_DELETE_PATH, 'POST', { id: 'hist-x' })).status, 401)
    assert.equal((await callRoute(denied.routes, HISTORY_EXPORT_PATH, 'GET')).status, 401)
    assert.equal((await callRoute(denied.routes, HISTORY_PATH, 'GET')).status, 401)
    // Rejected request must not delete anything / touch store.
    assert.equal(existsSync(HISTORY_FILE), false)
  } finally { denied.dispose() }

  clearState()
  const failClosed = makeCtx({ connection: {} })
  mod.apply(failClosed.ctx, { platform: 'darwin', channel: 'web' })
  try {
    await T.waitForStartupForTest()
    assert.equal((await callRoute(failClosed.routes, HISTORY_DELETE_PATH, 'POST', { id: 'hist-x' })).status, 403)
    assert.equal((await callRoute(failClosed.routes, HISTORY_EXPORT_PATH, 'GET')).status, 403)
    assert.equal(failClosed.routeSpecs.get(HISTORY_DELETE_PATH).auth, undefined)
  } finally { failClosed.dispose() }

  // DSH 0.3+ webserver auth mode: route spec must explicitly declare auth:'required'.
  clearState()
  const ws = makeCtx({ connection: { admit: () => true } })
  mod.apply(ws.ctx, { platform: 'darwin', channel: 'web' })
  try {
    await T.waitForStartupForTest()
    for (const p of [HISTORY_PATH, HISTORY_DELETE_PATH, HISTORY_EXPORT_PATH, CONFIG_PATH, STATUS_PATH]) {
      assert.equal(ws.routeSpecs.get(p) && ws.routeSpecs.get(p).auth, 'required', 'route must declare auth required: ' + p)
    }
  } finally { ws.dispose() }
})
