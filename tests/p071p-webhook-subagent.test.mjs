// origin: deepseek-v4.1-flash/w071p-host-wire | 2026-12-26T00:00:00+08:00 | 0.7.1 Host 接线测试：离席 Webhook 配置/安全/测试路由/投递门控 + DSH 0.4 子代理报错提醒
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

const STATE_FILE = join(process.env.DSH_NOTIFICATION_STATE_DIR, 'settings.json')
const CONFIG_PATH = '/api/dsh-notify/config'
const CONFIG_EXPORT_PATH = '/api/dsh-notify/config/export'
const CONFIG_IMPORT_PATH = '/api/dsh-notify/config/import'
const WEBHOOK_TEST_PATH = '/api/dsh-notify/webhook/test'
const FOCUS_PATH = '/api/dsh-notify/focus'
const WEB_EVENTS_PATH = '/api/dsh-notify/web-events'
const EXPORT_PATH = '/api/dsh-notify/export'
const REPORT_PATH = '/api/dsh-notify/report'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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

async function waitForAsync(predicate, { timeoutMs = 2000, label = 'condition' } = {}) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return
    await delay(5)
  }
  assert.fail('timed out waiting for ' + label)
}

function clearStateFile() {
  try { rmSync(STATE_FILE, { force: true }) } catch { /* ignore */ }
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
const getWebEvents = async (routes) =>
  parseJson(await callRoute(routes, WEB_EVENTS_PATH, 'GET', undefined, { url: WEB_EVENTS_PATH + '?since=0' })).events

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
  historyEnabled: false,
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
  let response = { ok: true, status: 200 }
  const fetchFn = async (url, init) => {
    calls.push({ url, init })
    if (typeof response === 'function') return response(url, init)
    return response
  }
  return {
    calls,
    fetchFn,
    setResponse(next) { response = next },
  }
}

function makeLinuxHook() {
  const deliveries = []
  return {
    deliveries,
    detectLinuxEnv() {
      return {
        hasSessionBus: true, backend: 'gdbus', audioBackend: 'none', dndSource: 'portal',
        desktop: 'GNOME', ttsBackend: 'none', pickerBackend: 'none', hasDisplay: false,
      }
    },
    async deliverLinuxNotification(req) {
      deliveries.push(req)
      return { ok: true, backend: 'gdbus', id: 1, code: 0, unsupported: false, error: '' }
    },
  }
}

function currentQuietRange() {
  const h = new Date().getHours()
  return {
    start: String((h + 23) % 24).padStart(2, '0') + ':00',
    end: String((h + 2) % 24).padStart(2, '0') + ':00',
  }
}

const isSubagentSession = (id, { title = 'Sub ' + id, ...header } = {}) => ({
  id,
  header: { title, origin: 'subagent', ...header },
})

// ── 1. Config GET/POST roundtrip + persistence + reset across apply ──────────
test('config roundtrip: 5 webhook/subagent fields persist across apply and reset without disk', async () => {
  clearStateFile()
  const validUrl = 'https://hooks.example.com/services/T000/B000/SAVED-TOKEN-123'
  let fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const initial = await getConfig(fx.routes)
    assert.equal(initial.webhookEnabled, false)
    assert.equal(initial.webhookUrl, '')
    assert.equal(initial.webhookTemplate, 'generic')
    assert.equal(initial.webhookTrigger, 'away')
    assert.equal(initial.notifySubagentErrors, false)

    const saved = await postConfig(fx.routes, {
      webhookEnabled: true,
      webhookUrl: validUrl,
      webhookTemplate: 'bark',
      webhookTrigger: 'urgent',
      notifySubagentErrors: true,
    })
    assert.equal(saved.persisted, true)
    assert.equal(saved.webhookEnabled, true)
    assert.equal(saved.webhookUrl, validUrl)
    assert.equal(saved.webhookTemplate, 'bark')
    assert.equal(saved.webhookTrigger, 'urgent')
    assert.equal(saved.notifySubagentErrors, true)
    assert.deepEqual(saved.warnings, [])

    const disk = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    assert.equal(disk.webhookEnabled, true)
    assert.equal(disk.webhookUrl, validUrl)
    assert.equal(disk.webhookTemplate, 'bark')
    assert.equal(disk.webhookTrigger, 'urgent')
    assert.equal(disk.notifySubagentErrors, true)

    const got = await getConfig(fx.routes)
    assert.equal(got.webhookEnabled, true)
    assert.equal(got.webhookUrl, validUrl)
    assert.equal(got.webhookTemplate, 'bark')
    assert.equal(got.webhookTrigger, 'urgent')
    assert.equal(got.notifySubagentErrors, true)
  } finally {
    fx.dispose()
  }

  // Sequential apply() with disk file: saved settings still restore cleanly.
  fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const restored = await getConfig(fx.routes)
    assert.equal(restored.webhookEnabled, true)
    assert.equal(restored.webhookUrl, validUrl)
    assert.equal(restored.webhookTemplate, 'bark')
    assert.equal(restored.webhookTrigger, 'urgent')
    assert.equal(restored.notifySubagentErrors, true)
  } finally {
    fx.dispose()
  }

  // Sequential apply() with no disk file: memory state must not leak across runs.
  clearStateFile()
  fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const fresh = await getConfig(fx.routes)
    assert.equal(fresh.webhookEnabled, false)
    assert.equal(fresh.webhookUrl, '')
    assert.equal(fresh.webhookTemplate, 'generic')
    assert.equal(fresh.webhookTrigger, 'away')
    assert.equal(fresh.notifySubagentErrors, false)
  } finally {
    fx.dispose()
  }
})

// ── 2. Invalid URL rejection + warnings + clear ──────────────────────────────
test('config POST invalid webhook URLs are rejected with localized warning and never overwrite saved URL; empty clears', async () => {
  clearStateFile()
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const savedUrl = 'https://hooks.example.com/services/T/B/SAVED-TOKEN-456'
    let cfg = await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: savedUrl,
      webhookTemplate: 'slack',
      webhookTrigger: 'urgent',
      notifySubagentErrors: true,
    })
    assert.equal(cfg.webhookUrl, savedUrl)

    for (const bad of [
      'http://example.com/hook',
      'https://169.254.169.254/latest/meta-data',
      'https://user:pass@example.com/hook',
      'https://localhost/hook',
      'https://10.0.0.9/hook',
    ]) {
      const res = await postConfig(fx.routes, { webhookUrl: bad })
      assert.equal(res.webhookUrl, savedUrl, 'invalid URL must not overwrite saved URL: ' + bad)
      assert.deepEqual(res.warnings, [th('zh', 'host.webhook.invalidUrl')], 'must return localized warning: ' + bad)
      assert.ok(!JSON.stringify(res).includes(bad), 'response must never echo raw URL: ' + bad)
      const disk = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
      assert.equal(disk.webhookUrl, savedUrl, 'disk URL must stay unchanged: ' + bad)
    }

    // Invalid enum / non-boolean values ignored without warnings.
    cfg = await postConfig(fx.routes, {
      webhookTemplate: 'not-a-template',
      webhookTrigger: 'not-a-trigger',
      webhookEnabled: 'yes',
      notifySubagentErrors: 1,
    })
    assert.equal(cfg.webhookTemplate, 'slack')
    assert.equal(cfg.webhookTrigger, 'urgent')
    assert.equal(cfg.webhookEnabled, true)
    assert.equal(cfg.notifySubagentErrors, true)
    assert.deepEqual(cfg.warnings, [])

    // Warning follows effectiveLanguage.
    cfg = await postConfig(fx.routes, { languageEffective: 'en', webhookUrl: 'https://192.168.1.9/hook' })
    assert.equal(cfg.webhookUrl, savedUrl)
    assert.deepEqual(cfg.warnings, [th('en', 'host.webhook.invalidUrl')])
    await postConfig(fx.routes, { languageEffective: 'zh' })

    // Empty/whitespace clears saved URL without warning.
    cfg = await postConfig(fx.routes, { webhookUrl: '   ' })
    assert.equal(cfg.webhookUrl, '')
    assert.deepEqual(cfg.warnings, [])
    assert.equal(JSON.parse(readFileSync(STATE_FILE, 'utf8')).webhookUrl, '')
  } finally {
    fx.dispose()
  }
})

// ── 3. Security redlines ─────────────────────────────────────────────────────
test('security: config export strips webhookUrl/webhookEnabled and keeps webhookTemplate/webhookTrigger/notifySubagentErrors', async () => {
  clearStateFile()
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const secretUrl = 'https://hooks.slack.com/services/T111/B222/SECRET-TOKEN-xyz987'
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: secretUrl,
      webhookTemplate: 'slack',
      webhookTrigger: 'always',
      notifySubagentErrors: true,
    })
    const res = await callRoute(fx.routes, CONFIG_EXPORT_PATH, 'GET')
    assert.equal(res.status, 200)
    const snap = parseJson(res)
    assert.equal(snap.schema, 'dsh-notification-config')
    assert.equal('webhookUrl' in snap.settings, false, 'export must never contain webhookUrl')
    assert.equal('webhookEnabled' in snap.settings, false, 'export must never contain webhookEnabled')
    assert.equal(snap.settings.webhookTemplate, 'slack')
    assert.equal(snap.settings.webhookTrigger, 'always')
    assert.equal(snap.settings.notifySubagentErrors, true)
    assert.ok(!res.body.includes('hooks.slack.com'), 'export must not leak webhook host')
    assert.ok(!res.body.includes('SECRET-TOKEN-xyz987'), 'export must not leak webhook token')
    assert.ok(!res.body.includes(secretUrl), 'export must not leak webhook URL')
  } finally {
    fx.dispose()
  }
})

test('security: config import strips injected webhookUrl/webhookEnabled in flat, wrapped and empty-only payloads', async () => {
  clearStateFile()
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    await configure(fx.routes, { enabled: true, clickEnabled: false })
    const baseline = await postConfig(fx.routes, { webhookEnabled: false, webhookUrl: '' })
    assert.equal(baseline.webhookEnabled, false)
    assert.equal(baseline.webhookUrl, '')

    const attackerUrl = 'https://evil.example/hook/STEAL-TOKEN-111'
    const flatRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', {
      webhookEnabled: true,
      webhookUrl: attackerUrl,
      webhookTemplate: 'discord',
      webhookTrigger: 'urgent',
      notifySubagentErrors: true,
      soundVolume: 55,
    })
    assert.equal(flatRes.status, 200)
    const flat = parseJson(flatRes)
    assert.equal(flat.ok, true)
    assert.ok(!flat.appliedKeys.includes('webhookUrl'))
    assert.ok(!flat.appliedKeys.includes('webhookEnabled'))
    assert.ok(flat.ignoredKeys.includes('webhookUrl'))
    assert.ok(flat.ignoredKeys.includes('webhookEnabled'))
    assert.equal(flat.config.enabled, true, 'normal non-webhook setting may still import')
    assert.equal(flat.config.webhookEnabled, false, 'import must never enable webhook')
    assert.equal(flat.config.webhookUrl, '', 'import must never inject webhook URL')
    assert.equal(flat.config.webhookTemplate, 'discord')
    assert.equal(flat.config.webhookTrigger, 'urgent')
    assert.equal(flat.config.notifySubagentErrors, true)
    assert.equal(flat.config.soundVolume, 55)
    const disk1 = readFileSync(STATE_FILE, 'utf8')
    assert.equal(JSON.parse(disk1).webhookEnabled, false)
    assert.equal(JSON.parse(disk1).webhookUrl, '')
    assert.ok(!disk1.includes('evil.example') && !disk1.includes('STEAL-TOKEN-111'))

    const attackerUrl2 = 'https://evil2.example/hook/STEAL-TOKEN-222'
    const wrappedRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', {
      schema: 'dsh-notification-config',
      schemaVersion: 1,
      settings: {
        webhookEnabled: true,
        webhookUrl: attackerUrl2,
        webhookTemplate: 'ntfy',
        webhookTrigger: 'always',
        notifySubagentErrors: false,
        language: 'ja',
      },
    })
    assert.equal(wrappedRes.status, 200)
    const wrapped = parseJson(wrappedRes)
    assert.equal(wrapped.ok, true)
    assert.ok(!wrapped.appliedKeys.includes('webhookUrl'))
    assert.ok(!wrapped.appliedKeys.includes('webhookEnabled'))
    assert.ok(wrapped.ignoredKeys.includes('webhookUrl'))
    assert.ok(wrapped.ignoredKeys.includes('webhookEnabled'))
    assert.equal(wrapped.config.webhookEnabled, false)
    assert.equal(wrapped.config.webhookUrl, '')
    assert.equal(wrapped.config.webhookTemplate, 'ntfy')
    assert.equal(wrapped.config.webhookTrigger, 'always')
    assert.equal(wrapped.config.notifySubagentErrors, false)
    assert.equal(wrapped.config.language, 'ja')
    const disk2 = readFileSync(STATE_FILE, 'utf8')
    assert.ok(!disk2.includes('evil2.example') && !disk2.includes('STEAL-TOKEN-222'))

    const before = await getConfig(fx.routes)
    const emptyRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', {
      schema: 'dsh-notification-config',
      schemaVersion: 1,
      settings: { webhookEnabled: true, webhookUrl: 'https://evil3.example/hook/STEAL-333' },
    })
    assert.equal(emptyRes.status, 400)
    const emptyJson = parseJson(emptyRes)
    assert.equal(emptyJson.ok, false)
    assert.equal(emptyJson.error, 'empty-settings')
    assert.equal(emptyJson.message, th('zh', 'host.config.importInvalid'))
    assert.ok(!emptyRes.body.includes('evil3.example'), 'rejected import must not echo attacker URL')
    const after = await getConfig(fx.routes)
    assert.deepEqual(after, before, 'rejected import must not change config/rev')
  } finally {
    fx.dispose()
  }
})

test('security: diagnostic export and report show non-secret webhook summary and never leak secret URL/host/token', async () => {
  clearStateFile()
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const secretUrl = 'https://hooks.slack.com/services/DIAG-SECRET-111/222/333'
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: secretUrl,
      webhookTemplate: 'slack',
      webhookTrigger: 'always',
      notifySubagentErrors: true,
    })
    const exp = await callRoute(fx.routes, EXPORT_PATH, 'POST')
    assert.equal(exp.status, 200)
    const expJson = parseJson(exp)
    assert.equal(expJson.ok, true)
    assert.equal(typeof expJson.text, 'string')
    assert.match(expJson.text, /^webhook: on \(template=slack, trigger=always\)$/m)
    assert.match(expJson.text, /^subagentErrors: on$/m)
    assert.ok(!expJson.text.includes('hooks.slack.com'), 'diagnostic export must not contain webhook host')
    assert.ok(!expJson.text.includes('DIAG-SECRET-111'), 'diagnostic export must not contain webhook path/token')
    assert.ok(!expJson.text.includes(secretUrl), 'diagnostic export must not contain webhook URL')

    const rep = await callRoute(fx.routes, REPORT_PATH, 'POST')
    assert.equal(rep.status, 200)
    const repJson = parseJson(rep)
    assert.equal(repJson.ok, true)
    assert.equal(typeof repJson.url, 'string')
    const decoded = decodeURIComponent(repJson.url)
    assert.ok(decoded.includes('webhook: on (template=slack, trigger=always)'), 'report link diagnostic body must include safe webhook summary')
    assert.ok(!decoded.includes('hooks.slack.com'), 'report link must not contain webhook host')
    assert.ok(!decoded.includes('DIAG-SECRET-111'), 'report link must not contain webhook path/token')
    assert.ok(!decoded.includes(secretUrl), 'report link must not contain webhook URL')
  } finally {
    fx.dispose()
  }
})

// ── 4. POST /api/dsh-notify/webhook/test ─────────────────────────────────────
test('webhook/test route: auth 403, method 405, body validation, invalid URL no echo, NO_TOAST skipped', async () => {
  clearStateFile()
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/saved',
      webhookTemplate: 'generic',
      languageEffective: 'zh',
    })

    // Unauthenticated (legacy rejection) → 403.
    fx.connection.requestRejection = () => 403
    let res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url: 'https://hooks.example.com/x' })
    assert.equal(res.status, 403)
    fx.connection.requestRejection = () => undefined

    // Non-POST → 405.
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'GET')
    assert.equal(res.status, 405)
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'PUT', {})
    assert.equal(res.status, 405)

    // Invalid URLs → 200 { ok:false, status:0, error, localized message }, raw URL never echoed.
    for (const [bad, errorCode] of [
      ['http://127.0.0.1:8080/hook', 'https-required'],
      ['https://169.254.169.254/latest/meta-data', 'private-host-blocked'],
      ['https://user:pass@example.com/hook', 'credentials-in-url'],
    ]) {
      res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url: bad })
      assert.equal(res.status, 200)
      assert.deepEqual(parseJson(res), {
        ok: false, status: 0, error: errorCode, message: th('zh', 'host.webhook.invalidUrl'),
      })
      assert.ok(!res.body.includes(bad), 'response must never echo raw target URL')
      assert.ok(!res.body.includes('127.0.0.1') && !res.body.includes('169.254.169.254') && !res.body.includes('user:pass'))
    }

    // Invalid JSON / non-object body → 400; oversized → 413.
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', '{broken', { raw: true })
    assert.equal(res.status, 400)
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', null, { raw: true })
    assert.equal(res.status, 400)
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', [], { raw: false })
    assert.equal(res.status, 400)
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { pad: 'x'.repeat(5000) })
    assert.equal(res.status, 413)

    // Test mode without injected fetch → skipped, no real network request.
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', {})
    assert.equal(res.status, 200)
    assert.deepEqual(parseJson(res), {
      ok: true,
      skipped: true,
      status: 0,
      host: 'hooks.example.com',
      message: th('zh', 'host.test.noteNoToast'),
    })
  } finally {
    fx.dispose()
  }
})

test('webhook/test route: valid HTTPS sends selected template with redirect:error and localized success; non-2xx/network fail', async () => {
  clearStateFile()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/saved-default',
      webhookTemplate: 'bark',
      languageEffective: 'zh',
    })

    const testUrl = 'https://hooks.example.com/test-endpoint'
    let res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url: testUrl, template: 'slack' })
    assert.equal(res.status, 200)
    assert.deepEqual(parseJson(res), {
      ok: true,
      status: 200,
      host: 'hooks.example.com',
      error: '',
      message: th('zh', 'host.webhook.testOk', { status: 200 }),
    })
    assert.equal(mock.calls.length, 1)
    let call = mock.calls[0]
    assert.equal(call.url, testUrl)
    assert.equal(call.init.method, 'POST')
    assert.equal(call.init.redirect, 'error')
    assert.equal(call.init.headers['content-type'], 'application/json')
    assert.ok(call.init.signal && typeof call.init.signal.aborted === 'boolean', 'must pass abort signal')
    assert.deepEqual(JSON.parse(call.init.body), {
      text: th('zh', 'host.webhook.testTitle') + '\n' + th('zh', 'host.webhook.testBody'),
    })

    // Empty body uses saved URL + saved template (bark payload shape).
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', {})
    assert.equal(res.status, 200)
    assert.equal(parseJson(res).ok, true)
    assert.equal(mock.calls.length, 2)
    call = mock.calls[1]
    assert.equal(call.url, 'https://hooks.example.com/saved-default')
    const barkPayload = JSON.parse(call.init.body)
    assert.equal(barkPayload.title, th('zh', 'host.webhook.testTitle'))
    assert.equal(barkPayload.group, 'DSH')
    assert.equal(barkPayload.level, 'active')

    // Localized English success message.
    await postConfig(fx.routes, { languageEffective: 'en' })
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url: testUrl, template: 'generic' })
    assert.equal(res.status, 200)
    assert.equal(parseJson(res).message, th('en', 'host.webhook.testOk', { status: 200 }))

    // Non-2xx → 200 { ok:false, status:500, error:'http-500' } with localized failure message.
    mock.setResponse({ ok: false, status: 500 })
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url: testUrl, template: 'generic' })
    assert.equal(res.status, 200)
    let json = parseJson(res)
    assert.equal(json.ok, false)
    assert.equal(json.status, 500)
    assert.equal(json.host, 'hooks.example.com')
    assert.equal(json.error, 'http-500')
    assert.equal(json.message, th('en', 'host.webhook.testFailed', { reason: 'http-500' }))

    // Fetch rejection → network-error without throwing.
    mock.setResponse(() => { throw new Error('network down') })
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url: testUrl, template: 'generic' })
    assert.equal(res.status, 200)
    json = parseJson(res)
    assert.equal(json.ok, false)
    assert.equal(json.status, 0)
    assert.equal(json.error, 'network-error')
    assert.equal(json.message, th('en', 'host.webhook.testFailed', { reason: 'network-error' }))
  } finally {
    fx.dispose()
  }
})

// ── 5. deliverTyped Webhook integration ──────────────────────────────────────
test('deliverTyped webhook trigger away: respects fresh focus on web and works on linux-freedesktop', async () => {
  clearStateFile()
  const mock = makeWebhookFetch()
  let fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/away',
      webhookTemplate: 'generic',
      webhookTrigger: 'away',
    })

    // Fresh focus says user is present on another session → isAway=false → not sent.
    let focusRes = await callRoute(fx.routes, FOCUS_PATH, 'POST', { away: false, sessionId: 'other-session' })
    assert.equal(focusRes.status, 200)
    fx.emit('session/event', { id: 'sess-away-false', header: { title: 'Away False' } }, {
      type: 'turn/end',
      data: { turn: 't1', reason: { kind: 'error', error: { code: 'E_A1', message: 'not away' } } },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= 1, { label: 'web event for away=false' })
    await delay(40)
    assert.equal(mock.calls.length, 0, 'away=false must not fire webhook')

    // Fresh focus says user is away → isAway=true → sent.
    focusRes = await callRoute(fx.routes, FOCUS_PATH, 'POST', { away: true, sessionId: 'other-session' })
    assert.equal(focusRes.status, 200)
    fx.emit('session/event', { id: 'sess-away-true', header: { title: 'Away True' } }, {
      type: 'turn/end',
      data: { turn: 't2', reason: { kind: 'error', error: { code: 'E_A2', message: 'away' } } },
    })
    await waitForAsync(() => mock.calls.length >= 1, { label: 'away webhook' })
    assert.equal(mock.calls.length, 1)
    assert.equal(mock.calls[0].url, 'https://hooks.example.com/away')
    assert.equal(mock.calls[0].init.redirect, 'error')
    const payload = JSON.parse(mock.calls[0].init.body)
    assert.equal(payload.source, 'dsh-notification-focus')
    assert.equal(payload.kind, 'error')
    assert.match(payload.title, /E_A2/)
  } finally {
    fx.dispose()
  }

  // linux-freedesktop (non-winrt native channel) also gets Webhook support.
  const linuxHook = makeLinuxHook()
  fx = await applyModule({
    platform: 'linux',
    channel: 'linux-freedesktop',
    linuxNotify: linuxHook,
    webhookFetch: mock.fetchFn,
  })
  try {
    // GET config awaits settingsReady → persisted webhook settings restored from disk.
    const restored = await getConfig(fx.routes)
    assert.equal(restored.webhookEnabled, true)
    assert.equal(restored.webhookUrl, 'https://hooks.example.com/away')
    assert.equal(restored.webhookTrigger, 'away')
    const focusRes = await callRoute(fx.routes, FOCUS_PATH, 'POST', { away: true, sessionId: 'other-session' })
    assert.equal(focusRes.status, 200)
    fx.emit('session/event', { id: 'sess-linux-away', header: { title: 'Linux Away' } }, {
      type: 'turn/end',
      data: { turn: 'tl1', reason: { kind: 'error', error: { code: 'E_L1', message: 'linux away' } } },
    })
    await waitForAsync(() => linuxHook.deliveries.length >= 1, { label: 'linux delivery' })
    await waitForAsync(() => mock.calls.length >= 2, { label: 'linux webhook' })
    assert.equal(mock.calls[1].url, 'https://hooks.example.com/away')
    assert.equal(linuxHook.deliveries[0].kind, 'error')
  } finally {
    fx.dispose()
  }
})

test('deliverTyped webhook trigger urgent: sends error/approval/needs-input, skips success', async () => {
  clearStateFile()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/urgent',
      webhookTemplate: 'generic',
      webhookTrigger: 'urgent',
    })
    await callRoute(fx.routes, FOCUS_PATH, 'POST', { away: true, sessionId: 'other-session' })

    // success → skipped
    fx.emit('session/event', { id: 'sess-urgent-success', header: { title: 'Success' } }, {
      type: 'turn/end',
      data: { turn: 'ts', reason: { kind: 'completed' } },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= 1, { label: 'urgent success web event' })
    await delay(40)
    assert.equal(mock.calls.length, 0, 'urgent trigger must skip success')

    // approval → sent
    fx.emit('session/event', { id: 'sess-urgent-approval', header: { title: 'Approval' } }, {
      type: 'approval/asked',
      data: { id: 'asked-urgent-1', callId: 'call-urgent-1', toolName: 'pwsh', reason: 'run it' },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= 2, { label: 'urgent approval web event' })
    await waitForAsync(() => mock.calls.length >= 1, { label: 'urgent approval webhook' })

    // needs-input → sent
    fx.emit('session/event', { id: 'sess-urgent-ask', header: { title: 'Ask' } }, {
      type: 'tool/call',
      data: {
        callId: 'call-urgent-ask',
        name: 'ask_user_question',
        arguments: JSON.stringify({ questions: [{ question: 'Proceed?' }] }),
      },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= 3, { label: 'urgent needs-input web event' })
    await waitForAsync(() => mock.calls.length >= 2, { label: 'urgent needs-input webhook' })

    // error → sent
    fx.emit('session/event', { id: 'sess-urgent-error', header: { title: 'Error' } }, {
      type: 'turn/end',
      data: { turn: 'te', reason: { kind: 'error', error: { code: 'E_U', message: 'urgent err' } } },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= 4, { label: 'urgent error web event' })
    await waitForAsync(() => mock.calls.length >= 3, { label: 'urgent error webhook' })
    await delay(40)

    assert.equal(mock.calls.length, 3, 'urgent trigger sends exactly 3 of 4 kinds')
    assert.deepEqual(
      mock.calls.map((c) => JSON.parse(c.init.body).kind),
      ['approval', 'needs-input', 'error'],
    )
  } finally {
    fx.dispose()
  }
})

test('deliverTyped webhook trigger always: sends all delivered types and respects muted/type filter/enabled/quiet hours', async () => {
  clearStateFile()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    const alwaysBase = {
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/always',
      webhookTemplate: 'generic',
      webhookTrigger: 'always',
    }
    await configure(fx.routes, alwaysBase)
    await callRoute(fx.routes, FOCUS_PATH, 'POST', { away: false, sessionId: 'other-session' })

    // All four delivered kinds send.
    fx.emit('session/event', { id: 'sess-always-success', header: { title: 'S' } }, {
      type: 'turn/end', data: { turn: 'a-s', reason: { kind: 'completed' } },
    })
    fx.emit('session/event', { id: 'sess-always-approval', header: { title: 'A' } }, {
      type: 'approval/asked', data: { id: 'asked-always-1', callId: 'call-always-1', toolName: 'pwsh', reason: 'r' },
    })
    fx.emit('session/event', { id: 'sess-always-ask', header: { title: 'Q' } }, {
      type: 'tool/call',
      data: { callId: 'call-always-ask', name: 'ask_user_question', arguments: JSON.stringify({ questions: [{ question: 'Q?' }] }) },
    })
    fx.emit('session/event', { id: 'sess-always-error', header: { title: 'E' } }, {
      type: 'turn/end',
      data: { turn: 'a-e', reason: { kind: 'error', error: { code: 'E_ALWAYS', message: 'always err' } } },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= 4, { label: 'always 4 web events' })
    await waitForAsync(() => mock.calls.length >= 4, { label: 'always 4 webhooks' })
    assert.deepEqual(
      mock.calls.map((c) => JSON.parse(c.init.body).kind).sort(),
      ['approval', 'error', 'needs-input', 'success'],
    )

    // Muted session → no delivery, no webhook.
    await configure(fx.routes, { ...alwaysBase, mutedSessions: ['sess-always-muted'] })
    let eventsBefore = (await getWebEvents(fx.routes)).length
    let callsBefore = mock.calls.length
    fx.emit('session/event', { id: 'sess-always-muted', header: { title: 'Muted' } }, {
      type: 'turn/end', data: { turn: 'a-m', reason: { kind: 'error', error: { code: 'E_M', message: 'muted' } } },
    })
    await delay(50)
    assert.equal((await getWebEvents(fx.routes)).length, eventsBefore, 'muted session must not deliver')
    assert.equal(mock.calls.length, callsBefore, 'muted session must not fire webhook')

    // Type filter → error blocked, success allowed.
    await configure(fx.routes, { ...alwaysBase, typesMode: 'custom', types: ['success'] })
    eventsBefore = (await getWebEvents(fx.routes)).length
    callsBefore = mock.calls.length
    fx.emit('session/event', { id: 'sess-always-type', header: { title: 'Type' } }, {
      type: 'turn/end', data: { turn: 'a-t', reason: { kind: 'error', error: { code: 'E_T', message: 'filtered' } } },
    })
    await delay(50)
    assert.equal((await getWebEvents(fx.routes)).length, eventsBefore, 'type-filtered error must not deliver')
    assert.equal(mock.calls.length, callsBefore, 'type-filtered error must not fire webhook')
    fx.emit('session/event', { id: 'sess-always-type-ok', header: { title: 'TypeOk' } }, {
      type: 'turn/end', data: { turn: 'a-t2', reason: { kind: 'completed' } },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= eventsBefore + 1, { label: 'allowed success event' })
    await waitForAsync(() => mock.calls.length >= callsBefore + 1, { label: 'allowed success webhook' })
    assert.equal(JSON.parse(mock.calls[mock.calls.length - 1].init.body).kind, 'success')

    // Master enabled=false → no delivery, no webhook.
    await configure(fx.routes, { ...alwaysBase, enabled: false })
    eventsBefore = (await getWebEvents(fx.routes)).length
    callsBefore = mock.calls.length
    fx.emit('session/event', { id: 'sess-always-off', header: { title: 'Off' } }, {
      type: 'turn/end', data: { turn: 'a-o', reason: { kind: 'completed' } },
    })
    await delay(50)
    assert.equal((await getWebEvents(fx.routes)).length, eventsBefore, 'enabled=false must not deliver')
    assert.equal(mock.calls.length, callsBefore, 'enabled=false must not fire webhook')

    // Quiet hours → no delivery, no webhook.
    const quiet = currentQuietRange()
    await configure(fx.routes, { ...alwaysBase, quietStart: quiet.start, quietEnd: quiet.end })
    eventsBefore = (await getWebEvents(fx.routes)).length
    callsBefore = mock.calls.length
    fx.emit('session/event', { id: 'sess-always-quiet', header: { title: 'Quiet' } }, {
      type: 'turn/end', data: { turn: 'a-q', reason: { kind: 'completed' } },
    })
    await delay(50)
    assert.equal((await getWebEvents(fx.routes)).length, eventsBefore, 'quiet hours must not deliver')
    assert.equal(mock.calls.length, callsBefore, 'quiet hours must not fire webhook')
  } finally {
    fx.dispose()
  }
})

// ── 6. DSH 0.4.0 subagent errors ─────────────────────────────────────────────
test('notifySubagentErrors default false: subagent turn/end error/max-tokens/blocked are silent (origin and delegationDepth)', async () => {
  clearStateFile()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    const cfg = await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/sub-off',
      webhookTrigger: 'always',
      notifySubagentErrors: false,
    })
    assert.equal(cfg.notifySubagentErrors, false)

    const reasons = [
      { kind: 'error', error: { code: 'E_SUB_OFF', message: 'boom' } },
      { kind: 'error' },
      { kind: 'max-tokens' },
      { kind: 'blocked' },
    ]
    reasons.forEach((reason, i) => {
      fx.emit('session/event', isSubagentSession('sess-sub-off-' + i), {
        type: 'turn/end', data: { turn: 'to' + i, reason },
      })
    })
    fx.emit('session/event', isSubagentSession('sess-sub-depth', { origin: undefined, delegationDepth: 2 }), {
      type: 'turn/end', data: { turn: 'td', reason: { kind: 'error', error: { code: 'E_DEPTH', message: 'depth' } } },
    })
    await delay(60)
    assert.equal((await getWebEvents(fx.routes)).length, 0, 'default false must keep subagent errors silent')
    assert.equal(mock.calls.length, 0, 'default false must not fire webhook for subagent errors')
  } finally {
    fx.dispose()
  }
})

test('notifySubagentErrors=true: normal outcomes stay silent; errors deliver with localized prefix and obeys governor/mute/enabled', async () => {
  clearStateFile()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    const PREFIX_ZH = th('zh', 'host.subagent.titlePrefix')
    const PREFIX_EN = th('en', 'host.subagent.titlePrefix')
    const SUB_ON = {
      notifySubagentErrors: true,
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/subagent',
      webhookTemplate: 'generic',
      webhookTrigger: 'always',
      languageEffective: 'zh',
    }
    await configure(fx.routes, SUB_ON)

    // Completed and non-problem aborted/interrupted/forked subagent outcomes stay silent.
    fx.emit('session/event', isSubagentSession('sub-done'), {
      type: 'turn/end', data: { turn: 'sd1', reason: { kind: 'completed' } },
    })
    for (const [i, kind] of ['aborted', 'interrupted', 'forked'].entries()) {
      fx.emit('session/event', isSubagentSession('sub-skip-' + kind), {
        type: 'turn/end', data: { turn: 'ss' + i, reason: kind === 'aborted' ? { kind, reason: { kind: 'user' } } : { kind } },
      })
    }
    await delay(50)
    assert.equal((await getWebEvents(fx.routes)).length, 0, 'non-problem subagent outcomes must never notify')
    assert.equal(mock.calls.length, 0)

    // Explicit error code delivers with localized prefix (+ webhook).
    fx.emit('session/event', isSubagentSession('sub-err-code', { title: 'Sub Code' }), {
      type: 'turn/end',
      data: { turn: 'se1', reason: { kind: 'error', error: { code: 'E_SUB', message: 'sub boom' } } },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= 1, { label: 'subagent code error event' })
    await waitForAsync(() => mock.calls.length >= 1, { label: 'subagent code error webhook' })
    let events = await getWebEvents(fx.routes)
    assert.equal(events[0].kind, 'error')
    assert.equal(events[0].sessionId, 'sub-err-code')
    assert.ok(events[0].title.startsWith(PREFIX_ZH + ' · '), 'title must have localized prefix: ' + events[0].title)
    assert.ok(events[0].title.includes('E_SUB'), 'title should keep error code: ' + events[0].title)
    assert.ok(JSON.parse(mock.calls[0].init.body).title.startsWith(PREFIX_ZH + ' · '))

    // Error without explicit code delivers with prefix.
    fx.emit('session/event', isSubagentSession('sub-err-nocode', { title: 'Sub NoCode' }), {
      type: 'turn/end',
      data: { turn: 'se2', reason: { kind: 'error', error: { message: 'no code' } } },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= 2, { label: 'subagent no-code error event' })
    await waitForAsync(() => mock.calls.length >= 2, { label: 'subagent no-code error webhook' })
    events = await getWebEvents(fx.routes)
    assert.equal(events[1].kind, 'error')
    assert.ok(events[1].title.startsWith(PREFIX_ZH + ' · '), 'no-code error must have prefix: ' + events[1].title)
    assert.ok(events[1].title.includes('Sub NoCode'))

    // max-tokens and blocked deliver with prefix.
    fx.emit('session/event', isSubagentSession('sub-max'), {
      type: 'turn/end', data: { turn: 'se3', reason: { kind: 'max-tokens' } },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= 3, { label: 'subagent max-tokens event' })
    await waitForAsync(() => mock.calls.length >= 3, { label: 'subagent max-tokens webhook' })
    fx.emit('session/event', isSubagentSession('sub-blocked'), {
      type: 'turn/end', data: { turn: 'se4', reason: { kind: 'blocked' } },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= 4, { label: 'subagent blocked event' })
    await waitForAsync(() => mock.calls.length >= 4, { label: 'subagent blocked webhook' })
    events = await getWebEvents(fx.routes)
    assert.ok(events[2].title.startsWith(PREFIX_ZH + ' · '), 'max-tokens title: ' + events[2].title)
    assert.ok(events[3].title.startsWith(PREFIX_ZH + ' · '), 'blocked title: ' + events[3].title)
    assert.equal(events[2].kind, 'error')
    assert.equal(events[3].kind, 'error')

    // Error Governor rate fuse still applies: 3 distinct errors in <5s → only first 2 delivered.
    let eventsBefore = (await getWebEvents(fx.routes)).length
    let callsBefore = mock.calls.length
    for (let i = 1; i <= 3; i++) {
      fx.emit('session/event', isSubagentSession('sub-gov'), {
        type: 'turn/end',
        data: { turn: 'sg' + i, reason: { kind: 'error', error: { code: 'E_GOV', message: 'burst ' + i } } },
      })
    }
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= eventsBefore + 2, { label: 'governor first 2 errors' })
    await waitForAsync(() => mock.calls.length >= callsBefore + 2, { label: 'governor first 2 webhooks' })
    await delay(50)
    assert.equal((await getWebEvents(fx.routes)).length, eventsBefore + 2, 'third rapid error must be rate-fused')
    assert.equal(mock.calls.length, callsBefore + 2, 'rate-fused subagent error must not fire webhook')

    // 60s same-signature cooldown applies: identical error twice → only 1 delivered.
    eventsBefore = (await getWebEvents(fx.routes)).length
    callsBefore = mock.calls.length
    for (let i = 1; i <= 2; i++) {
      fx.emit('session/event', isSubagentSession('sub-sig'), {
        type: 'turn/end',
        data: { turn: 'ssig' + i, reason: { kind: 'error', error: { code: 'E_SIG', message: 'same message' } } },
      })
    }
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= eventsBefore + 1, { label: 'signature first error' })
    await waitForAsync(() => mock.calls.length >= callsBefore + 1, { label: 'signature first webhook' })
    await delay(50)
    assert.equal((await getWebEvents(fx.routes)).length, eventsBefore + 1, 'same-signature error within 60s must be suppressed')
    assert.equal(mock.calls.length, callsBefore + 1)

    // Muted session suppresses subagent errors (no event, no webhook).
    await configure(fx.routes, { ...SUB_ON, mutedSessions: ['sub-muted'] })
    eventsBefore = (await getWebEvents(fx.routes)).length
    callsBefore = mock.calls.length
    fx.emit('session/event', isSubagentSession('sub-muted'), {
      type: 'turn/end', data: { turn: 'sm1', reason: { kind: 'error', error: { code: 'E_MUTE', message: 'muted' } } },
    })
    await delay(50)
    assert.equal((await getWebEvents(fx.routes)).length, eventsBefore, 'muted subagent session must not deliver')
    assert.equal(mock.calls.length, callsBefore, 'muted subagent session must not fire webhook')

    // Master enabled=false suppresses subagent errors (no event, no webhook).
    await configure(fx.routes, { ...SUB_ON, enabled: false, mutedSessions: [] })
    eventsBefore = (await getWebEvents(fx.routes)).length
    callsBefore = mock.calls.length
    fx.emit('session/event', isSubagentSession('sub-disabled'), {
      type: 'turn/end', data: { turn: 'sd2', reason: { kind: 'error', error: { code: 'E_OFF', message: 'off' } } },
    })
    await delay(50)
    assert.equal((await getWebEvents(fx.routes)).length, eventsBefore, 'enabled=false must suppress subagent errors')
    assert.equal(mock.calls.length, callsBefore, 'enabled=false must not fire webhook')

    // Localized English prefix.
    await configure(fx.routes, { ...SUB_ON, languageEffective: 'en' })
    eventsBefore = (await getWebEvents(fx.routes)).length
    callsBefore = mock.calls.length
    fx.emit('session/event', isSubagentSession('sub-en'), {
      type: 'turn/end', data: { turn: 'sen', reason: { kind: 'error', error: { code: 'E_EN', message: 'english' } } },
    })
    await waitForAsync(async () => (await getWebEvents(fx.routes)).length >= eventsBefore + 1, { label: 'subagent en event' })
    await waitForAsync(() => mock.calls.length >= callsBefore + 1, { label: 'subagent en webhook' })
    events = await getWebEvents(fx.routes)
    const last = events[events.length - 1]
    assert.ok(last.title.startsWith(PREFIX_EN + ' · '), 'English prefix expected: ' + last.title)
    assert.ok(JSON.parse(mock.calls[mock.calls.length - 1].init.body).title.startsWith(PREFIX_EN + ' · '))
  } finally {
    fx.dispose()
  }
})
