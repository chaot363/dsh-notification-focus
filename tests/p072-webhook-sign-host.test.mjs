// origin: deepseek-v4.1-flash/w072-host-wire | 2026-12-26T00:00:00+08:00 | 0.7.2 Host 接线测试：webhookSecret 保存/校验/导出导入剥离、诊断 signed=yes、签名测试路由、deliverTyped 签名与 history webhookResult
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createHmac } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { th, STRINGS, LOCALES } from '../i18n.js'

const mod = await import('../index.js')
const T = mod.__test

const STATE_DIR = process.env.DSH_NOTIFICATION_STATE_DIR
const STATE_FILE = join(STATE_DIR, 'settings.json')
const HISTORY_FILE = join(STATE_DIR, 'history.json')
const CONFIG_PATH = '/api/dsh-notify/config'
const CONFIG_EXPORT_PATH = '/api/dsh-notify/config/export'
const CONFIG_IMPORT_PATH = '/api/dsh-notify/config/import'
const WEBHOOK_TEST_PATH = '/api/dsh-notify/webhook/test'
const FOCUS_PATH = '/api/dsh-notify/focus'
const HISTORY_PATH = '/api/dsh-notify/history'
const EXPORT_PATH = '/api/dsh-notify/export'
const REPORT_PATH = '/api/dsh-notify/report'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function makeCtx() {
  const routes = new Map()
  const listeners = new Map()
  const disposers = []
  const connection = { requestRejection: () => undefined }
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
  return { ctx, routes, listeners, connection, dispose, emit }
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
const getHistory = async (routes) => parseJson(await callRoute(routes, HISTORY_PATH, 'GET'))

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

// ── 1. config webhookSecret: 保存 / 清空 / 校验 / 持久化 / apply 重置 ────────
test('config webhookSecret: saves valid secret, clears on empty, rejects invalid without overwrite and localizes warning', async () => {
  clearState()
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    let cfg = await getConfig(fx.routes)
    assert.equal(cfg.webhookSecret, '', 'default webhookSecret must be empty')

    const savedSecret = 'SIGN-SECRET-ALPHA-123'
    cfg = await postConfig(fx.routes, { webhookSecret: savedSecret })
    assert.equal(cfg.persisted, true)
    assert.equal(cfg.hasWebhookSecret, true, 'response snapshot reports hasWebhookSecret=true')
    assert.equal(cfg.webhookSecret, '', 'response snapshot never echoes plaintext secret')
    assert.deepEqual(cfg.warnings, [], 'valid secret emits no warning')
    assert.equal(JSON.parse(readFileSync(STATE_FILE, 'utf8')).webhookSecret, savedSecret, 'secret must persist to disk')

    // Invalid values (control char / >512 / non-string) never overwrite saved secret.
    const invalidCases = [
      'bad\nsecret',
      'x'.repeat(513),
      123,
      null,
      { nested: 'secret' },
      true,
    ]
    for (const bad of invalidCases) {
      const res = await postConfig(fx.routes, { webhookSecret: bad })
      assert.equal(res.hasWebhookSecret, true, 'invalid secret must not clear saved secret: ' + JSON.stringify(bad))
      assert.equal(res.webhookSecret, '', 'response must not echo plaintext secret: ' + JSON.stringify(bad))
      assert.deepEqual(res.warnings, [th('zh', 'host.webhook.invalidSecret')], 'localized warning expected: ' + JSON.stringify(bad))
      const disk = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
      assert.equal(disk.webhookSecret, savedSecret, 'disk secret must stay unchanged: ' + JSON.stringify(bad))
      if (typeof bad === 'string' && bad.length > 0) {
        assert.ok(!JSON.stringify(res).includes(bad.replace(/\n/g, '\\n')), 'response must not echo invalid secret')
      }
    }

    // Warning follows effectiveLanguage.
    cfg = await postConfig(fx.routes, { languageEffective: 'en', webhookSecret: 'bad\u0001secret' })
    assert.equal(cfg.hasWebhookSecret, true)
    assert.equal(cfg.webhookSecret, '')
    assert.deepEqual(cfg.warnings, [th('en', 'host.webhook.invalidSecret')])
    await postConfig(fx.routes, { languageEffective: 'zh' })

    // Empty string clears the secret without warning.
    cfg = await postConfig(fx.routes, { webhookSecret: '' })
    assert.equal(cfg.hasWebhookSecret, false)
    assert.equal(cfg.webhookSecret, '')
    assert.deepEqual(cfg.warnings, [])
    assert.equal(JSON.parse(readFileSync(STATE_FILE, 'utf8')).webhookSecret, '')

    // Persistence across apply() reload.
    const persistSecret = 'SIGN-SECRET-PERSIST-456'
    cfg = await postConfig(fx.routes, { webhookSecret: persistSecret })
    assert.equal(cfg.hasWebhookSecret, true)
    assert.equal(cfg.webhookSecret, '')
  } finally {
    fx.dispose()
  }

  // Sequential apply() with disk file restores the saved secret.
  let fx2 = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const restored = await getConfig(fx2.routes)
    assert.equal(restored.hasWebhookSecret, true, 'secret must restore from disk across apply()')
    assert.equal(restored.webhookSecret, '', 'GET /config must not echo restored plaintext secret')
  } finally {
    fx2.dispose()
  }

  // Sequential apply() with no disk file resets module-level secret.
  clearState()
  fx2 = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const fresh = await getConfig(fx2.routes)
    assert.equal(fresh.hasWebhookSecret, false, 'apply() must reset secret when disk file is absent')
    assert.equal(fresh.webhookSecret, '', 'apply() must reset secret when disk file is absent')
  } finally {
    fx2.dispose()
  }
})

// ── 2. config export/import defense-in-depth ─────────────────────────────────
test('config export strips webhookSecret; import refuses webhookSecret and reports ignoredKeys without touching saved secret', async () => {
  clearState()
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const savedSecret = 'EXPORT-KEEP-SECRET-789'
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/services/T1/B2/TOKEN3',
      webhookTemplate: 'slack',
      webhookTrigger: 'always',
      webhookSecret: savedSecret,
    })

    const expRes = await callRoute(fx.routes, CONFIG_EXPORT_PATH, 'GET')
    assert.equal(expRes.status, 200)
    const snap = parseJson(expRes)
    assert.equal(snap.schema, 'dsh-notification-config')
    assert.equal('webhookSecret' in snap.settings, false, 'export must never contain webhookSecret')
    assert.equal('webhookUrl' in snap.settings, false, 'export must never contain webhookUrl')
    assert.ok(!expRes.body.includes(savedSecret), 'export must not leak saved secret')

    // Flat import with injected webhookSecret: ignored, existing secret untouched.
    const flatRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', {
      webhookSecret: 'ATTACKER-SECRET-111',
      soundVolume: 42,
    })
    assert.equal(flatRes.status, 200)
    const flat = parseJson(flatRes)
    assert.equal(flat.ok, true)
    assert.ok(flat.ignoredKeys.includes('webhookSecret'), 'webhookSecret must be reported in ignoredKeys')
    assert.ok(!flat.appliedKeys.includes('webhookSecret'), 'webhookSecret must never be applied')
    assert.equal(flat.config.hasWebhookSecret, true, 'import must not clear existing secret')
    assert.equal(flat.config.webhookSecret, '', 'import response must not echo plaintext secret')
    assert.equal(flat.config.soundVolume, 42, 'non-secret settings still import')
    assert.ok(!flatRes.body.includes('ATTACKER-SECRET-111'), 'import response must not echo attacker secret')
    let disk = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    assert.equal(disk.webhookSecret, savedSecret, 'disk secret unchanged after flat import')
    assert.ok(!JSON.stringify(disk).includes('ATTACKER-SECRET-111'))

    // Wrapped import with injected webhookSecret.
    const wrappedRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', {
      schema: 'dsh-notification-config',
      schemaVersion: 1,
      settings: { webhookSecret: 'ATTACKER-SECRET-222', language: 'ja' },
    })
    assert.equal(wrappedRes.status, 200)
    const wrapped = parseJson(wrappedRes)
    assert.equal(wrapped.ok, true)
    assert.ok(wrapped.ignoredKeys.includes('webhookSecret'))
    assert.ok(!wrapped.appliedKeys.includes('webhookSecret'))
    assert.equal(wrapped.config.hasWebhookSecret, true)
    assert.equal(wrapped.config.webhookSecret, '')
    assert.equal(wrapped.config.language, 'ja')
    disk = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    assert.equal(disk.webhookSecret, savedSecret)

    // Import payload containing ONLY webhookSecret → rejected as empty-settings, config unchanged.
    const before = await getConfig(fx.routes)
    const onlyRes = await callRoute(fx.routes, CONFIG_IMPORT_PATH, 'POST', {
      schema: 'dsh-notification-config',
      schemaVersion: 1,
      settings: { webhookSecret: 'ATTACKER-SECRET-333' },
    })
    assert.equal(onlyRes.status, 400)
    const only = parseJson(onlyRes)
    assert.equal(only.ok, false)
    assert.equal(only.error, 'empty-settings')
    assert.ok(!onlyRes.body.includes('ATTACKER-SECRET-333'))
    const after = await getConfig(fx.routes)
    assert.deepEqual(after, before, 'rejected import must not mutate config')
  } finally {
    fx.dispose()
  }
})

// ── 3. Diagnostics: signed=yes non-secret summary ────────────────────────────
test('diagnostic export and report show ", signed=yes" when webhookEnabled && webhookSecret and never leak the secret', async () => {
  clearState()
  const fx = await applyModule({ platform: 'darwin', channel: 'web' })
  try {
    const secret = 'DIAG-SIGNING-SECRET-XYZ'
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/services/DIAG/TOKEN',
      webhookTemplate: 'generic',
      webhookTrigger: 'always',
      webhookSecret: secret,
      languageEffective: 'zh',
    })

    const exp = await callRoute(fx.routes, EXPORT_PATH, 'POST')
    assert.equal(exp.status, 200)
    const expJson = parseJson(exp)
    assert.equal(expJson.ok, true)
    assert.match(expJson.text, /^webhook: on \(template=generic, trigger=always, signed=yes\)$/m)
    assert.ok(!expJson.text.includes(secret), 'diagnostic export must never contain the secret text')
    assert.ok(!expJson.text.includes('hooks.example.com'), 'diagnostic export must not contain webhook host')

    const rep = await callRoute(fx.routes, REPORT_PATH, 'POST')
    assert.equal(rep.status, 200)
    const repJson = parseJson(rep)
    assert.equal(repJson.ok, true)
    const decoded = decodeURIComponent(repJson.url)
    assert.ok(decoded.includes('webhook: on (template=generic, trigger=always, signed=yes)'), 'report must show signed=yes')
    assert.ok(!decoded.includes(secret), 'report must never contain the secret text')

    // Unsigned: signed=yes must be omitted.
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/services/DIAG/TOKEN',
      webhookTemplate: 'generic',
      webhookTrigger: 'always',
      webhookSecret: '',
      languageEffective: 'zh',
    })
    const exp2 = await callRoute(fx.routes, EXPORT_PATH, 'POST')
    const exp2Json = parseJson(exp2)
    assert.equal(exp2Json.ok, true)
    assert.match(exp2Json.text, /^webhook: on \(template=generic, trigger=always\)$/m)
    assert.ok(!exp2Json.text.includes('signed=yes'), 'unsigned export must omit signed=yes')
    assert.ok(!exp2Json.text.includes(secret))

    const rep2 = await callRoute(fx.routes, REPORT_PATH, 'POST')
    const rep2Json = parseJson(rep2)
    assert.equal(rep2Json.ok, true)
    const decoded2 = decodeURIComponent(rep2Json.url)
    assert.ok(decoded2.includes('webhook: on (template=generic, trigger=always)'))
    assert.ok(!decoded2.includes('signed=yes'), 'unsigned report must omit signed=yes')
    assert.ok(!decoded2.includes(secret))
  } finally {
    fx.dispose()
  }
})

// ── 4. POST /api/dsh-notify/webhook/test signing ─────────────────────────────
test('webhook/test route: appended DingTalk signature, Feishu body signature, explicit empty secret, invalid secret, app-error', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    const savedUrl = 'https://oapi.dingtalk.com/robot/send?access_token=TOKEN-ABC-123'
    const dingSecret = 'DING-SAVED-SECRET-555'
    await configure(fx.routes, {
      webhookEnabled: true,
      webhookUrl: savedUrl,
      webhookTemplate: 'dingtalk',
      webhookTrigger: 'always',
      webhookSecret: dingSecret,
      languageEffective: 'zh',
    })

    // 4a. DingTalk with saved secret appends valid timestamp & sign query params.
    let res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', {})
    assert.equal(res.status, 200)
    let json = parseJson(res)
    assert.equal(json.ok, true)
    assert.equal(json.status, 200)
    assert.equal(json.host, 'oapi.dingtalk.com')
    assert.ok(!res.body.includes(dingSecret), 'response must never echo secret')
    assert.ok(!res.body.includes('TOKEN-ABC-123'), 'response must never echo URL token')
    assert.ok(!res.body.includes('sign=') && !res.body.includes('timestamp='), 'response must never echo signed URL')
    assert.equal(mock.calls.length, 1)
    {
      const u = new URL(mock.calls[0].url)
      assert.equal(u.origin + u.pathname, 'https://oapi.dingtalk.com/robot/send')
      assert.equal(u.searchParams.get('access_token'), 'TOKEN-ABC-123')
      const ts = u.searchParams.get('timestamp')
      const sign = u.searchParams.get('sign')
      assert.ok(ts && /^\d+$/.test(ts), 'DingTalk timestamp query param expected')
      assert.ok(sign, 'DingTalk sign query param expected')
      const expected = createHmac('sha256', Buffer.from(dingSecret, 'utf8'))
        .update(ts + '\n' + dingSecret, 'utf8')
        .digest('base64')
      assert.equal(sign, expected, 'DingTalk HMAC-SHA256 signature must match official formula')
    }

    // 4b. Feishu with body secret override puts valid timestamp & sign in JSON body.
    const feishuUrl = 'https://open.feishu.cn/open-apis/bot/v2/hook/FEISHU-HOOK-TOKEN'
    const feishuSecret = 'FEISHU-OVERRIDE-SECRET-666'
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', {
      url: feishuUrl, template: 'feishu', secret: feishuSecret,
    })
    assert.equal(res.status, 200)
    json = parseJson(res)
    assert.equal(json.ok, true)
    assert.equal(json.host, 'open.feishu.cn')
    assert.ok(!res.body.includes(feishuSecret), 'response must never echo Feishu secret')
    assert.ok(!res.body.includes('FEISHU-HOOK-TOKEN'), 'response must never echo Feishu URL token')
    assert.equal(mock.calls.length, 2)
    {
      const call = mock.calls[1]
      assert.equal(call.url, feishuUrl, 'Feishu URL must not carry signing query params')
      const body = JSON.parse(call.init.body)
      assert.equal(body.msg_type, 'text')
      const ts = body.timestamp
      const sign = body.sign
      assert.ok(typeof ts === 'string' && /^\d+$/.test(ts), 'Feishu timestamp string expected')
      assert.ok(typeof sign === 'string' && sign.length > 0, 'Feishu sign expected')
      const expected = createHmac('sha256', Buffer.from(ts + '\n' + feishuSecret, 'utf8'))
        .update('')
        .digest('base64')
      assert.equal(sign, expected, 'Feishu v2 HMAC-SHA256 signature must match official formula')
      assert.ok(!JSON.stringify(body).includes(feishuSecret), 'body must not contain raw secret')
    }

    // 4c. Explicit secret: '' sends unsigned even when a saved secret exists.
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', {
      url: 'https://hooks.example.com/unsigned', template: 'dingtalk', secret: '',
    })
    assert.equal(res.status, 200)
    json = parseJson(res)
    assert.equal(json.ok, true)
    assert.equal(mock.calls.length, 3)
    {
      const u = new URL(mock.calls[2].url)
      assert.equal(u.searchParams.has('timestamp'), false, 'explicit empty secret must send unsigned')
      assert.equal(u.searchParams.has('sign'), false, 'explicit empty secret must send unsigned')
      assert.ok(!mock.calls[2].url.includes(dingSecret))
    }

    // 4d. Invalid secret (control char / >512 / non-string) → localized invalid-secret, no fetch.
    const beforeCalls = mock.calls.length
    for (const bad of ['bad\nsecret', 'y'.repeat(513), 123, null]) {
      res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url: 'https://hooks.example.com/x', secret: bad })
      assert.equal(res.status, 200)
      assert.deepEqual(parseJson(res), {
        ok: false,
        status: 0,
        error: 'invalid-secret',
        message: th('zh', 'host.webhook.invalidSecret'),
      })
      if (typeof bad === 'string' && bad.length > 0) {
        assert.ok(!res.body.includes(bad.replace(/\n/g, '\\n')), 'invalid-secret response must not echo raw secret')
      }
    }
    assert.equal(mock.calls.length, beforeCalls, 'invalid secret must not send any request')

    // Localized message follows effectiveLanguage.
    await postConfig(fx.routes, { languageEffective: 'en' })
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', { url: 'https://hooks.example.com/x', secret: 'bad\u0001' })
    assert.deepEqual(parseJson(res), {
      ok: false,
      status: 0,
      error: 'invalid-secret',
      message: th('en', 'host.webhook.invalidSecret'),
    })
    await postConfig(fx.routes, { languageEffective: 'zh' })

    // 4e. DingTalk HTTP 200 { errcode: 310000 } surfaces ok:false error:'app-error-310000'.
    mock.setResponse(() => ({ ok: true, status: 200, text: async () => JSON.stringify({ errcode: 310000 }) }))
    res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', {
      url: 'https://oapi.dingtalk.com/robot/send?access_token=APP-ERR-TOKEN',
      template: 'dingtalk',
      secret: 'DING-APP-ERR-SECRET',
    })
    assert.equal(res.status, 200)
    json = parseJson(res)
    assert.equal(json.ok, false)
    assert.equal(json.error, 'app-error-310000')
    assert.equal(json.status, 200)
    assert.equal(json.host, 'oapi.dingtalk.com')
    assert.equal(json.message, th('zh', 'host.webhook.testFailed', { reason: 'app-error-310000' }))
    assert.ok(!res.body.includes('DING-APP-ERR-SECRET'), 'app-error response must never echo secret')
    assert.ok(!res.body.includes('APP-ERR-TOKEN'), 'app-error response must never echo URL token')
  } finally {
    fx.dispose()
  }
})

// ── 5. deliverTyped: signed request + history webhookResult ──────────────────
test('deliverTyped: passes saved secret to webhookSender and records history webhookResult sent/failed/timeout (isolated, no OS toast)', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  try {
    // Isolated history test: temporarily disable NO_TOAST so history add/update and audit run
    // on the web channel (never spawns PowerShell or shows any OS toast).
    delete process.env.DSH_NOTIFICATION_NO_TOAST

    const savedSecret = 'E2E-SIGN-SECRET-777'
    await configure(fx.routes, {
      enabled: true,
      historyEnabled: true,
      clickEnabled: false,
      webhookEnabled: true,
      webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=E2E-TOKEN',
      webhookTemplate: 'dingtalk',
      webhookTrigger: 'always',
      webhookSecret: savedSecret,
      languageEffective: 'zh',
    })
    const focusRes = await callRoute(fx.routes, FOCUS_PATH, 'POST', { away: true, sessionId: 'other-session' })
    assert.equal(focusRes.status, 200)

    // sent
    mock.setResponse({ ok: true, status: 200 })
    fx.emit('session/event', { id: 'sess-p072-sent', header: { title: 'Sent' } }, {
      type: 'turn/end', data: { turn: 't-sent', reason: { kind: 'completed' } },
    })
    await waitForAsync(() => mock.calls.length >= 1, { label: 'sent webhook' })
    {
      const u = new URL(mock.calls[0].url)
      const ts = u.searchParams.get('timestamp')
      const sign = u.searchParams.get('sign')
      assert.ok(ts && sign, 'deliverTyped must sign the request with WEBHOOK_SECRET')
      const expected = createHmac('sha256', Buffer.from(savedSecret, 'utf8'))
        .update(ts + '\n' + savedSecret, 'utf8')
        .digest('base64')
      assert.equal(sign, expected, 'deliverTyped DingTalk signature must use saved WEBHOOK_SECRET')
    }
    await waitForAsync(async () => {
      const h = await getHistory(fx.routes)
      return h.items.some((it) => it.sessionId === 'sess-p072-sent' && it.webhookResult === 'sent')
    }, { label: 'history webhookResult sent' })

    // failed (non-2xx)
    mock.setResponse({ ok: false, status: 500 })
    fx.emit('session/event', { id: 'sess-p072-failed', header: { title: 'Failed' } }, {
      type: 'turn/end', data: { turn: 't-failed', reason: { kind: 'completed' } },
    })
    await waitForAsync(() => mock.calls.length >= 2, { label: 'failed webhook call' })
    await waitForAsync(async () => {
      const h = await getHistory(fx.routes)
      return h.items.some((it) => it.sessionId === 'sess-p072-failed' && it.webhookResult === 'failed')
    }, { label: 'history webhookResult failed' })

    // timeout (cap only the webhook's 8000ms timer to 25ms for a fast deterministic timeout)
    const realSetTimeout = globalThis.setTimeout
    globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms === 8000 ? 25 : ms, ...args)
    try {
      mock.setResponse(() => new Promise(() => {}))
      fx.emit('session/event', { id: 'sess-p072-timeout', header: { title: 'Timeout' } }, {
        type: 'turn/end', data: { turn: 't-timeout', reason: { kind: 'completed' } },
      })
      await waitForAsync(async () => {
        const h = await getHistory(fx.routes)
        return h.items.some((it) => it.sessionId === 'sess-p072-timeout' && it.webhookResult === 'timeout')
      }, { timeoutMs: 3000, label: 'history webhookResult timeout' })
    } finally {
      globalThis.setTimeout = realSetTimeout
    }

    // Persisted history carries only safe discrete webhookResult, never the secret or URL.
    await waitForAsync(() => {
      try {
        const disk = JSON.parse(readFileSync(HISTORY_FILE, 'utf8'))
        const bySid = (sid) => disk.items.find((it) => it.sessionId === sid)
        return bySid('sess-p072-sent')?.webhookResult === 'sent'
          && bySid('sess-p072-failed')?.webhookResult === 'failed'
          && bySid('sess-p072-timeout')?.webhookResult === 'timeout'
      } catch { return false }
    }, { label: 'persisted history webhookResult' })
    const diskHistory = JSON.parse(readFileSync(HISTORY_FILE, 'utf8'))
    const rawDisk = JSON.stringify(diskHistory)
    assert.ok(!rawDisk.includes(savedSecret), 'history must never persist the signing secret')
    assert.ok(!rawDisk.includes('E2E-TOKEN'), 'history must never persist the webhook URL token')
    for (const it of diskHistory.items) {
      if (it.webhookResult !== undefined) {
        assert.ok(['sent', 'failed', 'timeout'].includes(it.webhookResult), 'webhookResult whitelist only')
      }
    }
  } finally {
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
    fx.dispose()
  }
})

test('deliverTyped: NO_TOAST=1 still skips history writes while signed webhook still fires (existing guard preserved)', async () => {
  clearState()
  const mock = makeWebhookFetch()
  const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: mock.fetchFn })
  try {
    assert.equal(process.env.DSH_NOTIFICATION_NO_TOAST, '1')
    await configure(fx.routes, {
      enabled: true,
      historyEnabled: true,
      webhookEnabled: true,
      webhookUrl: 'https://hooks.example.com/no-toast',
      webhookTemplate: 'generic',
      webhookTrigger: 'always',
      webhookSecret: 'NO-TOAST-SECRET',
    })
    fx.emit('session/event', { id: 'sess-p072-notoast', header: { title: 'NoToast' } }, {
      type: 'turn/end', data: { turn: 't-notoast', reason: { kind: 'completed' } },
    })
    await waitForAsync(() => mock.calls.length >= 1, { label: 'NO_TOAST webhook still fires with override' })
    await delay(80)
    const history = await getHistory(fx.routes)
    assert.deepEqual(history.items, [], 'NO_TOAST=1 must keep historyStore.add/updateWebhookResult skipped')
  } finally {
    fx.dispose()
  }
})

// ── 6. 6-language i18n key parity ────────────────────────────────────────────
test('i18n: host.webhook.invalidSecret present and non-empty in all 6 locales with identical placeholders', () => {
  const key = 'host.webhook.invalidSecret'
  assert.equal(typeof STRINGS.zh[key], 'string')
  assert.equal(STRINGS.zh[key], 'Webhook 加签密钥无效（最长 512 字符，不能包含控制字符）')
  assert.equal(STRINGS.en[key], 'Invalid Webhook signing secret (max 512 chars, no control characters)')
  assert.equal(STRINGS['zh-Hant'][key], 'Webhook 加簽金鑰無效（最長 512 字元，不可包含控制字元）')
  assert.equal(STRINGS.ja[key], 'Webhook 署名シークレットが無効です（最大 512 文字、制御文字は不可）')
  assert.equal(STRINGS.ru[key], 'Недопустимый секрет подписи Webhook (до 512 символов, без управляющих символов)')
  assert.equal(STRINGS.ko[key], 'Webhook 서명 시크릿이 올바르지 않아요(최대 512자, 제어 문자 불가)')
  const placeholders = (s) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
  for (const loc of LOCALES) {
    assert.ok(STRINGS[loc][key], loc + ' missing ' + key)
    assert.ok(STRINGS[loc][key].trim().length > 0, loc + ' empty ' + key)
    assert.deepEqual(placeholders(STRINGS[loc][key]), [], loc + ' placeholders must be empty')
    if (loc !== 'en') assert.notEqual(STRINGS[loc][key], STRINGS.en[key], loc + ' must not reuse English text')
  }
})
