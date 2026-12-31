// origin: dsh/opencode-go/deepseek-v4.1-flash (W2 round-06b) | 2026-12-27T22:41:00+08:00 | 0.7.4 real loopback HTTP end-to-end Webhook wire verification (templates, routing, quiet-hours, signatures, privacy, failures)
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createHmac } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  sendWebhookNotification,
  createWebhookSender,
  createWebhookTelemetry,
} from '../webhook.js'
import { createDelivery } from '../delivery.js'
import { th } from '../i18n.js'

const mod = await import('../index.js')
const T = mod.__test

const STATE_DIR = process.env.DSH_NOTIFICATION_STATE_DIR
const STATE_FILE = join(STATE_DIR, 'settings.json')
const CONFIG_PATH = '/api/dsh-notify/config'
const WEBHOOK_TEST_PATH = '/api/dsh-notify/webhook/test'
const SNOOZE_PATH = '/api/dsh-notify/snooze'
const IDLE_PATH = '/api/dsh-notify/idle'
const STATUS_PATH = '/api/dsh-notify/status'

const FEISHU_SECRET = 'feishu-w2-signing-secret-777'
const DINGTALK_SECRET = 'dingtalk-w2-signing-secret-888'
const FIXED_NOW_MS = 1767225600123
const FIXED_FEISHU_TS = String(Math.floor(FIXED_NOW_MS / 1000))
const FIXED_ISO = '2026-12-27T00:00:00.000Z'
const JSON_OK = '{"code":0,"StatusCode":0,"errcode":0,"ok":true}'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(predicate, { timeoutMs = 3000, intervalMs = 5, label = 'condition' } = {}) {
  const start = process.hrtime.bigint()
  for (;;) {
    if (await predicate()) return
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6
    if (elapsed > timeoutMs) assert.fail('timed out waiting for ' + label)
    await delay(intervalMs)
  }
}

function respondJson(res, status, body) {
  try {
    if (!res.headersSent) {
      res.statusCode = status
      res.setHeader('content-type', 'application/json')
      res.setHeader('connection', 'close')
    }
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
  } catch { /* socket already closed/aborted */ }
}

/**
 * Real local HTTP loopback server bound to 127.0.0.1 on an ephemeral port.
 * Records the exact raw HTTP wire bytes/headers/URL for every request.
 */
async function startLoopbackServer(handler) {
  const requests = []
  const sockets = new Set()
  const timers = new Set()
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks)
      const text = rawBody.toString('utf8')
      let json = null
      try { json = JSON.parse(text) } catch { json = null }
      const parsedUrl = new URL(req.url, 'http://127.0.0.1')
      const record = {
        method: req.method,
        url: req.url,
        pathname: parsedUrl.pathname,
        searchParams: parsedUrl.searchParams,
        headers: { ...req.headers },
        rawHeaders: req.rawHeaders.slice(),
        rawBody,
        text,
        json,
      }
      requests.push(record)
      try {
        const out = (handler || ((_rec, _req, r) => respondJson(r, 200, JSON_OK)))(record, req, res)
        if (out && typeof out.catch === 'function') {
          out.catch(() => { try { res.destroy() } catch { /* ignore */ } })
        }
      } catch {
        try { res.destroy() } catch { /* ignore */ }
      }
    })
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise((resolve, reject) => {
    const onError = (err) => reject(err)
    server.once('error', onError)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', onError)
      resolve()
    })
  })
  const port = server.address().port
  return {
    server,
    port,
    requests,
    trackTimer(timer) {
      timers.add(timer)
      return timer
    },
    async close() {
      for (const t of timers) clearTimeout(t)
      timers.clear()
      try { server.closeAllConnections?.() } catch { /* ignore */ }
      for (const s of sockets) { try { s.destroy() } catch { /* ignore */ } }
      await new Promise((resolve) => server.close(() => resolve()))
    },
  }
}

/**
 * Thin loopback transport bridge passed through webhook.js's existing fetchFn injection:
 * rewrites protocol/host/port to the real local HTTP server while preserving the exact
 * pathname, query string, method, headers, body and abort signal; then forwards directly
 * to real globalThis.fetch over real TCP loopback.
 */
function makeBridge(port) {
  const calls = []
  const fetchFn = async (input, init = {}) => {
    const original = new URL(String(input))
    const target = `http://127.0.0.1:${port}${original.pathname}${original.search}`
    calls.push({ original: String(input), target, init })
    return globalThis.fetch(target, init)
  }
  return { fetchFn, calls }
}

function feishuExpectedSign(timestamp, secret) {
  return createHmac('sha256', `${timestamp}\n${secret}`).update('').digest('base64')
}

function dingtalkExpectedSign(timestamp, secret) {
  return createHmac('sha256', secret).update(`${timestamp}\n${secret}`).digest('base64')
}

function makeFormatted(kind, overrides = {}) {
  return {
    kind,
    title: `Title ${kind}`,
    subtitle: `Subtitle ${kind}`,
    body: `Body ${kind}`,
    ...overrides,
  }
}

/** Minimal createDelivery(host) harness so delivery.js itself performs routing + telemetry + webhook send. */
function makeDeliveryHarness(overrides = {}, senderOptions = {}) {
  const telemetry = createWebhookTelemetry()
  const sender = createWebhookSender({
    maxRetries: 0,
    jitterFn: () => 0,
    sleepFn: async () => {},
    ...senderOptions,
  })
  const host = {
    MUTED_SESSIONS: [],
    ALLOWED_TYPES: ['success', 'approval', 'needs-input', 'error', 'idle'],
    TYPES_MODE: 'all',
    CLICK_ENABLED: false,
    PAUSE_BUTTONS: false,
    HISTORY_ENABLED: false,
    focusState: { at: 0, sessionId: '' },
    errorGovernorBySid: new Map(),
    lastErrorBySig: new Map(),
    capLedger: () => {},
    ERROR_STORM_WINDOW_MS: 60000,
    ERROR_STORM_ATTEMPTS: 5,
    ERROR_RATE_WINDOW_MS: 5000,
    ERROR_RATE_MAX: 2,
    WEBHOOK_ENABLED: true,
    WEBHOOK_URL: 'https://hooks.example.com/e2e/delivery',
    WEBHOOK_TRIGGER: 'always',
    WEBHOOK_TEMPLATE: 'generic',
    WEBHOOK_SECRET: '',
    WEBHOOK_KINDS: [],
    WEBHOOK_PAYLOAD_FORMAT: 'text',
    WEBHOOK_QUIET_POLICY: 'follow-local',
    WEBHOOK_CUSTOM_HEADERS: {},
    WEBHOOK_CUSTOM_TEMPLATE: '',
    webhookTelemetry: telemetry,
    webhookSender: sender,
    webhookFetchOverride: null,
    webhookAllowLoopbackOverride: false,
    actionDiag: () => {},
    diag: () => {},
    auditLine: () => {},
    auditSuppressed: () => {},
    appendIidToActionUrl: (url) => url,
    activeChannel: 'web',
    SOUND_VOLUME: 100,
    audioFor: () => 'none',
    buildToastTagAndGroup: () => ({ tag: 'dshnotify-e2e', group: 'dshnotify-e2e' }),
    webEventQueue: { push: (entry) => ({ ...entry, seq: 1 }) },
    lastDelivery: null,
    ...overrides,
  }
  return { host, telemetry, delivery: createDelivery(host) }
}

function totalCounter(telemetry) {
  return Object.values(telemetry.snapshot().counters).reduce((sum, n) => sum + n, 0)
}

// ── Host (index.js apply) helpers ───────────────────────────────────────────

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

async function waitForAsync(predicate, { timeoutMs = 3000, label = 'condition' } = {}) {
  const start = process.hrtime.bigint()
  for (;;) {
    if (await predicate()) return
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6
    if (elapsed > timeoutMs) assert.fail('timed out waiting for ' + label)
    await delay(5)
  }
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

const getStatus = async (routes) => parseJson(await callRoute(routes, STATUS_PATH, 'GET'))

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
  const res = await callRoute(routes, CONFIG_PATH, 'POST', { ...BASE_CONFIG, ...overrides })
  assert.equal(res.status, 200, 'config POST failed: ' + res.body)
  return parseJson(res)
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

function quietRangeNow() {
  const d = new Date()
  const cur = d.getHours() * 60 + d.getMinutes()
  const fmt = (m) => {
    const v = ((m % 1440) + 1440) % 1440
    return String(Math.floor(v / 60)).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0')
  }
  return { start: fmt(cur - 1), end: fmt(cur + 2) }
}

// ── 1. Feishu: text + rich card + real HMAC-SHA256 signing ──────────────────

test('0.7.4 real HTTP E2E: Feishu text + rich card wire bodies and HMAC-SHA256 sign verification', async () => {
  const server = await startLoopbackServer((_rec, _req, res) => respondJson(res, 200, { code: 0, msg: 'success' }))
  try {
    const { fetchFn, calls } = makeBridge(server.port)
    const url = 'https://open.feishu.cn/open-apis/bot/v2/hook/w2-e2e'

    const textRes = await sendWebhookNotification({
      url,
      template: 'feishu',
      kind: 'success',
      title: 'Feishu Text Title',
      subtitle: 'Text Sub',
      body: 'Metadata only body',
      secret: FEISHU_SECRET,
      nowMs: FIXED_NOW_MS,
      timestamp: FIXED_ISO,
      fetchFn,
      maxRetries: 0,
    })
    assert.deepEqual(textRes, { ok: true, status: 200, host: 'open.feishu.cn', error: '', timeout: false })
    assert.equal(server.requests.length, 1)
    const rec = server.requests[0]
    assert.equal(rec.method, 'POST')
    assert.equal(rec.pathname, '/open-apis/bot/v2/hook/w2-e2e')
    assert.match(rec.headers['content-type'], /^application\/json/)
    assert.equal(rec.json.msg_type, 'text')
    assert.equal(rec.json.timestamp, FIXED_FEISHU_TS)
    assert.equal(rec.json.sign, feishuExpectedSign(FIXED_FEISHU_TS, FEISHU_SECRET))
    assert.ok(rec.json.content.text.includes('Feishu Text Title'))
    assert.ok(rec.json.content.text.includes('Metadata only body'))
    assert.ok(!rec.text.includes(FEISHU_SECRET), 'raw Feishu text wire body must never include the signing secret')

    const cardRes = await sendWebhookNotification({
      url,
      template: 'feishu',
      kind: 'error',
      title: 'Feishu\u0007 Card',
      subtitle: 'Card Sub',
      body: 'Card Body\u0000',
      secret: FEISHU_SECRET,
      nowMs: FIXED_NOW_MS,
      timestamp: FIXED_ISO,
      payloadFormat: 'card',
      fetchFn,
      maxRetries: 0,
    })
    assert.equal(cardRes.ok, true)
    assert.equal(server.requests.length, 2)
    const cardRec = server.requests[1]
    assert.equal(cardRec.json.msg_type, 'interactive')
    assert.equal(cardRec.json.card.header.template, 'red')
    assert.equal(cardRec.json.card.header.title.content, 'Feishu Card')
    assert.equal(cardRec.pathname, '/open-apis/bot/v2/hook/w2-e2e')
    assert.equal(cardRec.json.timestamp, FIXED_FEISHU_TS)
    assert.equal(cardRec.json.sign, feishuExpectedSign(FIXED_FEISHU_TS, FEISHU_SECRET))
    assert.deepEqual(Object.keys(cardRec.json).sort(), ['card', 'msg_type', 'sign', 'timestamp'])
    assert.equal(cardRec.json.card.elements.length, 2)
    const div = cardRec.json.card.elements.find((e) => e.tag === 'div')
    assert.equal(div.text.tag, 'lark_md')
    assert.equal(div.text.content, 'Card Sub\nCard Body')
    assert.ok(!/[\u0000-\u0008\u000B-\u001F]/.test(div.text.content), 'control characters must be sanitized out of card metadata')
    const note = cardRec.json.card.elements.find((e) => e.tag === 'note')
    assert.equal(note.elements[0].content, 'DSH Notification · error · ' + FIXED_ISO)
    assert.ok(!cardRec.text.includes(FEISHU_SECRET), 'raw Feishu card wire body must never include the signing secret')
    assert.ok(!cardRec.text.includes('\\u0007') && !cardRec.text.includes('\\u0000'), 'raw control-char escapes must not appear')
    assert.equal(calls.length, 2)
    assert.ok(calls.every((c) => c.original.startsWith('https://open.feishu.cn/')), 'bridge must receive the validated HTTPS URL')
  } finally {
    await server.close()
  }
})

// ── 2. DingTalk: text + markdown + real query-string HMAC-SHA256 signature ──

test('0.7.4 real HTTP E2E: DingTalk text + markdown wire query timestamp/sign verification', async () => {
  const server = await startLoopbackServer((_rec, _req, res) => respondJson(res, 200, { errcode: 0, errmsg: 'ok' }))
  try {
    const { fetchFn } = makeBridge(server.port)
    const url = 'https://oapi.dingtalk.com/robot/send?access_token=dt-token-123'
    const expected = dingtalkExpectedSign(String(FIXED_NOW_MS), DINGTALK_SECRET)

    const textRes = await sendWebhookNotification({
      url,
      template: 'dingtalk',
      kind: 'success',
      title: 'DingTalk Text Title',
      subtitle: 'DT Sub',
      body: 'DingTalk Body',
      secret: DINGTALK_SECRET,
      nowMs: FIXED_NOW_MS,
      timestamp: FIXED_ISO,
      fetchFn,
      maxRetries: 0,
    })
    assert.deepEqual(textRes, { ok: true, status: 200, host: 'oapi.dingtalk.com', error: '', timeout: false })
    assert.equal(server.requests.length, 1)
    const rec = server.requests[0]
    assert.equal(rec.method, 'POST')
    assert.equal(rec.pathname, '/robot/send')
    assert.equal(rec.searchParams.get('access_token'), 'dt-token-123')
    assert.equal(rec.searchParams.get('timestamp'), String(FIXED_NOW_MS))
    assert.equal(rec.searchParams.get('sign'), expected)
    const rawSignMatch = /[?&]sign=([^&]*)/.exec(rec.url)
    assert.ok(rawSignMatch, 'raw query string must carry sign')
    assert.equal(decodeURIComponent(rawSignMatch[1]), expected)
    assert.equal(rec.json.msgtype, 'text')
    assert.ok(rec.json.text.content.includes('DingTalk Text Title'))
    assert.ok(rec.json.text.content.includes('DingTalk Body'))
    assert.ok(!rec.text.includes(DINGTALK_SECRET))
    assert.ok(!rec.url.includes(DINGTALK_SECRET), 'signing secret must never appear in the signed URL')

    const cardRes = await sendWebhookNotification({
      url,
      template: 'dingtalk',
      kind: 'error',
      title: 'DingTalk Card Title',
      subtitle: 'Card Sub',
      body: 'Card Body',
      secret: DINGTALK_SECRET,
      nowMs: FIXED_NOW_MS,
      timestamp: FIXED_ISO,
      payloadFormat: 'card',
      fetchFn,
      maxRetries: 0,
    })
    assert.equal(cardRes.ok, true)
    assert.equal(server.requests.length, 2)
    const cardRec = server.requests[1]
    assert.equal(cardRec.searchParams.get('timestamp'), String(FIXED_NOW_MS))
    assert.equal(cardRec.searchParams.get('sign'), expected)
    const rawCardSign = /[?&]sign=([^&]*)/.exec(cardRec.url)
    assert.ok(rawCardSign)
    assert.equal(decodeURIComponent(rawCardSign[1]), expected)
    assert.equal(cardRec.json.msgtype, 'markdown')
    assert.equal(cardRec.json.markdown.title, 'DingTalk Card Title')
    assert.ok(cardRec.json.markdown.text.includes('### DingTalk Card Title'))
    assert.ok(cardRec.json.markdown.text.includes('**error**'))
    assert.ok(cardRec.json.markdown.text.includes('Card Sub'))
    assert.ok(cardRec.json.markdown.text.includes('Card Body'))
    assert.ok(!cardRec.text.includes(DINGTALK_SECRET))
    assert.ok(!cardRec.url.includes(DINGTALK_SECRET))
  } finally {
    await server.close()
  }
})

// ── 3. WeCom: text + markdown ────────────────────────────────────────────────

test('0.7.4 real HTTP E2E: WeCom text + markdown payloads on the wire', async () => {
  const server = await startLoopbackServer((_rec, _req, res) => respondJson(res, 200, { errcode: 0, errmsg: 'ok' }))
  try {
    const { fetchFn } = makeBridge(server.port)
    const url = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=wecom-key-1'

    const textRes = await sendWebhookNotification({
      url,
      template: 'wecom',
      kind: 'success',
      title: 'WeCom Text Title',
      subtitle: 'WeCom Sub',
      body: 'WeCom Body',
      timestamp: FIXED_ISO,
      fetchFn,
      maxRetries: 0,
    })
    assert.deepEqual(textRes, { ok: true, status: 200, host: 'qyapi.weixin.qq.com', error: '', timeout: false })
    assert.equal(server.requests.length, 1)
    const rec = server.requests[0]
    assert.equal(rec.pathname, '/cgi-bin/webhook/send')
    assert.equal(rec.searchParams.get('key'), 'wecom-key-1')
    assert.equal(rec.json.msgtype, 'text')
    assert.ok(rec.json.text.content.includes('WeCom Text Title'))
    assert.ok(rec.json.text.content.includes('WeCom Body'))

    const cardRes = await sendWebhookNotification({
      url,
      template: 'wecom',
      kind: 'error',
      title: 'WeCom Card Title',
      subtitle: 'Card Sub',
      body: 'Card Body',
      timestamp: FIXED_ISO,
      payloadFormat: 'card',
      fetchFn,
      maxRetries: 0,
    })
    assert.equal(cardRes.ok, true)
    assert.equal(server.requests.length, 2)
    const cardRec = server.requests[1]
    assert.equal(cardRec.json.msgtype, 'markdown')
    assert.ok(cardRec.json.markdown.content.includes('<font color="warning">error</font> **WeCom Card Title**'))
    assert.ok(cardRec.json.markdown.content.includes('Card Sub'))
    assert.ok(cardRec.json.markdown.content.includes('Card Body'))
    assert.ok(cardRec.json.markdown.content.includes('DSH Notification · error · ' + FIXED_ISO))
  } finally {
    await server.close()
  }
})

// ── 4. Discord: text + embed ─────────────────────────────────────────────────

test('0.7.4 real HTTP E2E: Discord text + embed structure/color on the wire', async () => {
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)
    const url = 'https://discord.com/api/webhooks/123456/w2-discord-token'

    const textRes = await sendWebhookNotification({
      url,
      template: 'discord',
      kind: 'success',
      title: 'Discord Text',
      subtitle: 'Discord Sub',
      body: 'Discord Body',
      fetchFn,
      maxRetries: 0,
    })
    assert.deepEqual(textRes, { ok: true, status: 200, host: 'discord.com', error: '', timeout: false })
    assert.equal(server.requests.length, 1)
    const rec = server.requests[0]
    assert.equal(rec.pathname, '/api/webhooks/123456/w2-discord-token')
    assert.equal(rec.json.content, 'Discord Text\nDiscord Sub\nDiscord Body')
    assert.equal(rec.json.embeds, undefined)

    const cardRes = await sendWebhookNotification({
      url,
      template: 'discord',
      kind: 'error',
      title: 'Discord Card',
      subtitle: 'Card Sub',
      body: 'Card Body',
      timestamp: FIXED_ISO,
      payloadFormat: 'card',
      fetchFn,
      maxRetries: 0,
    })
    assert.equal(cardRes.ok, true)
    assert.equal(server.requests.length, 2)
    const cardRec = server.requests[1]
    assert.ok(Array.isArray(cardRec.json.embeds))
    assert.equal(cardRec.json.embeds.length, 1)
    const embed = cardRec.json.embeds[0]
    assert.equal(embed.title, 'Discord Card')
    assert.equal(embed.description, 'Card Sub\nCard Body')
    assert.equal(embed.color, 0xef4444)
    assert.deepEqual(embed.footer, { text: 'DSH Notification · error' })
    assert.equal(embed.timestamp, FIXED_ISO)
    assert.ok(!cardRec.text.includes('"content"'))
  } finally {
    await server.close()
  }
})

// ── 5. Slack: text + Block Kit ───────────────────────────────────────────────

test('0.7.4 real HTTP E2E: Slack text + Block Kit blocks with mrkdwn escaping on the wire', async () => {
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)
    const url = 'https://hooks.slack.com/services/T000/B000/X000'

    const textRes = await sendWebhookNotification({
      url,
      template: 'slack',
      kind: 'success',
      title: 'Slack Text',
      subtitle: 'Slack Sub',
      body: 'Slack Body',
      fetchFn,
      maxRetries: 0,
    })
    assert.deepEqual(textRes, { ok: true, status: 200, host: 'hooks.slack.com', error: '', timeout: false })
    assert.equal(server.requests.length, 1)
    const rec = server.requests[0]
    assert.equal(rec.pathname, '/services/T000/B000/X000')
    assert.equal(rec.json.text, 'Slack Text\nSlack Sub\nSlack Body')
    assert.equal(rec.json.blocks, undefined)

    const cardRes = await sendWebhookNotification({
      url,
      template: 'slack',
      kind: 'approval',
      title: 'Slack Card',
      subtitle: 'Card Sub',
      body: 'a <b> & c',
      timestamp: FIXED_ISO,
      payloadFormat: 'card',
      fetchFn,
      maxRetries: 0,
    })
    assert.equal(cardRes.ok, true)
    assert.equal(server.requests.length, 2)
    const cardRec = server.requests[1]
    assert.ok(Array.isArray(cardRec.json.blocks))
    assert.deepEqual(cardRec.json.blocks.map((b) => b.type), ['header', 'section', 'context'])
    assert.deepEqual(cardRec.json.blocks[0].text, { type: 'plain_text', text: 'Slack Card' })
    assert.equal(cardRec.json.blocks[1].text.type, 'mrkdwn')
    assert.equal(cardRec.json.blocks[1].text.text, 'Card Sub\na &lt;b&gt; &amp; c')
    assert.ok(cardRec.json.blocks[2].elements[0].text.includes('DSH Notification · `approval` · ' + FIXED_ISO))
    assert.equal(cardRec.json.text, 'Slack Card\nCard Sub\na <b> & c')
  } finally {
    await server.close()
  }
})

// ── 6. Bark: native payload + card fallback ──────────────────────────────────

test('0.7.4 real HTTP E2E: Bark native payload and payloadFormat card safe fallback', async () => {
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)
    const url = 'https://api.day.app/w2-bark-device-key'

    const textRes = await sendWebhookNotification({
      url,
      template: 'bark',
      kind: 'error',
      title: 'Bark Native',
      subtitle: 'Bark Sub',
      body: 'Bark Body',
      fetchFn,
      maxRetries: 0,
    })
    assert.deepEqual(textRes, { ok: true, status: 200, host: 'api.day.app', error: '', timeout: false })
    assert.equal(server.requests.length, 1)
    const rec = server.requests[0]
    assert.equal(rec.pathname, '/w2-bark-device-key')
    assert.deepEqual(rec.json, {
      title: 'Bark Native',
      body: 'Bark Sub · Bark Body',
      group: 'DSH',
      level: 'timeSensitive',
    })

    const cardRes = await sendWebhookNotification({
      url,
      template: 'bark',
      kind: 'error',
      title: 'Bark Card Fallback',
      subtitle: '',
      body: 'Card Body',
      payloadFormat: 'card',
      fetchFn,
      maxRetries: 0,
    })
    assert.equal(cardRes.ok, true)
    assert.equal(server.requests.length, 2)
    const cardRec = server.requests[1]
    assert.deepEqual(Object.keys(cardRec.json).sort(), ['body', 'group', 'level', 'title'])
    assert.deepEqual(cardRec.json, {
      title: 'Bark Card Fallback',
      body: 'Card Body',
      group: 'DSH',
      level: 'timeSensitive',
    })
    assert.equal(cardRec.json.embeds, undefined)
    assert.equal(cardRec.json.blocks, undefined)
    assert.equal(cardRec.json.card, undefined)
  } finally {
    await server.close()
  }
})

// ── 7. ntfy: real HTTP headers/body + ASCII header fallback ──────────────────

test('0.7.4 real HTTP E2E: ntfy headers/body and CJK title ASCII header fallback', async () => {
  const server = await startLoopbackServer((_rec, _req, res) => respondJson(res, 200, { ok: true }))
  try {
    const { fetchFn } = makeBridge(server.port)
    const url = 'https://ntfy.example.com/dsh-topic'

    const textRes = await sendWebhookNotification({
      url,
      template: 'ntfy',
      kind: 'error',
      title: 'Ntfy Title',
      subtitle: 'Ntfy Sub',
      body: 'Ntfy Body',
      fetchFn,
      maxRetries: 0,
    })
    assert.deepEqual(textRes, { ok: true, status: 200, host: 'ntfy.example.com', error: '', timeout: false })
    assert.equal(server.requests.length, 1)
    const rec = server.requests[0]
    assert.equal(rec.method, 'POST')
    assert.equal(rec.pathname, '/dsh-topic')
    assert.equal(rec.headers['title'], 'Ntfy Title')
    assert.equal(rec.headers['priority'], 'high')
    assert.equal(rec.headers['tags'], 'warning')
    assert.match(rec.headers['content-type'], /^text\/plain/)
    assert.equal(rec.text, 'Ntfy Title\nNtfy Sub\nNtfy Body')

    const cjkRes = await sendWebhookNotification({
      url,
      template: 'ntfy',
      kind: 'success',
      title: '中文标题',
      subtitle: '',
      body: '中文正文',
      fetchFn,
      maxRetries: 0,
    })
    assert.equal(cjkRes.ok, true)
    assert.equal(server.requests.length, 2)
    const cjkRec = server.requests[1]
    assert.equal(cjkRec.headers['title'], 'DSH Notification')
    assert.equal(cjkRec.headers['priority'], 'default')
    assert.equal(cjkRec.headers['tags'], 'white_check_mark')
    assert.equal(cjkRec.text, '中文标题\n中文正文')
  } finally {
    await server.close()
  }
})

// ── 8. Generic + custom JSON template + custom safe/blocked headers ──────────

test('0.7.4 real HTTP E2E: Generic payload, custom JSON template escaping, safe custom headers and blocked headers fail closed', async () => {
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)

    const genericRes = await sendWebhookNotification({
      url: 'https://example.com/api/hook?tenant=acme',
      template: 'generic',
      kind: 'approval',
      title: 'Generic Title',
      subtitle: 'Generic Sub',
      body: 'Generic Body',
      timestamp: FIXED_ISO,
      fetchFn,
      maxRetries: 0,
    })
    assert.deepEqual(genericRes, { ok: true, status: 200, host: 'example.com', error: '', timeout: false })
    assert.equal(server.requests.length, 1)
    const rec0 = server.requests[0]
    assert.equal(rec0.pathname, '/api/hook')
    assert.equal(rec0.searchParams.get('tenant'), 'acme')
    assert.deepEqual(rec0.json, {
      source: 'dsh-notification-focus',
      event: 'notification',
      kind: 'approval',
      title: 'Generic Title',
      subtitle: 'Generic Sub',
      summary: 'Generic Body',
      timestamp: FIXED_ISO,
    })

    const customTemplate = '{"title":"{{title}}","body":"{{body}}","type":"{{type}}","event":"{{event}}"}'
    const hostileTitle = 'He said "hi"\u0007 and more'
    const hostileBody = 'line1\nline2 "quoted" \\ slash'
    const customRes = await sendWebhookNotification({
      url: 'https://example.com/api/custom',
      template: 'generic',
      kind: 'error',
      title: hostileTitle,
      body: hostileBody,
      customTemplate,
      customHeaders: { 'X-Custom-Tag': 'w2-real-http', 'X-Trace-Id': 'trace-123' },
      fetchFn,
      maxRetries: 0,
    })
    assert.equal(customRes.ok, true)
    assert.equal(server.requests.length, 2)
    const rec1 = server.requests[1]
    assert.equal(rec1.pathname, '/api/custom')
    assert.equal(rec1.json.title, 'He said "hi" and more')
    assert.equal(rec1.json.body, 'line1line2 "quoted" \\ slash')
    assert.equal(rec1.json.type, 'error')
    assert.equal(rec1.json.event, 'notification')
    assert.ok(rec1.text.includes('He said \\"hi\\" and more'), 'quotes must be JSON-escaped on the wire')
    assert.ok(rec1.text.includes('line1line2 \\"quoted\\" \\\\ slash'), 'quotes and backslashes must be JSON-escaped on the wire')
    assert.equal(rec1.headers['x-custom-tag'], 'w2-real-http')
    assert.equal(rec1.headers['x-trace-id'], 'trace-123')
    assert.equal(rec1.headers['cookie'], undefined)
    assert.match(rec1.headers['content-type'], /^application\/json/)
    assert.equal(rec1.headers['host'], `127.0.0.1:${server.port}`)
    assert.ok(!rec1.text.includes('\u0007'))

    // Blocked headers are forbidden by the shared validator and fail closed before any wire request.
    for (const [name, value] of [['Host', 'evil.example'], ['Cookie', 'session=secret'], ['Content-Type', 'text/plain']]) {
      const before = server.requests.length
      const blocked = await sendWebhookNotification({
        url: 'https://example.com/api/blocked',
        template: 'generic',
        title: 'T',
        body: 'B',
        customHeaders: { [name]: value },
        fetchFn,
        maxRetries: 0,
      })
      assert.deepEqual(blocked, { ok: false, status: 0, host: 'example.com', error: 'invalid-headers', timeout: false })
      assert.equal(server.requests.length, before, name + ' must never reach the real HTTP server')
    }
  } finally {
    await server.close()
  }
})

// ── 9. Privacy invariant on raw wire bytes ───────────────────────────────────

test('0.7.4 real HTTP E2E privacy: raw wire bodies never contain chat transcript sentinel, webhookSecret or webhookUrl secrets', async () => {
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)
    const sentinel = 'SUPER_SECRET_CHAT_TRANSCRIPT_9999'
    const signingSecret = 'W2-PRIVACY-SIGNING-SECRET'
    const pathSecret = 'W2-URL-PATH-SECRET'
    const querySecret = 'W2-URL-QUERY-SECRET'
    const baseUrl = `https://hooks.example.com/private/${pathSecret}?access_token=${querySecret}`
    const templates = ['generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack']

    for (const template of templates) {
      const url = template === 'dingtalk' ? baseUrl + '&robot=1' : baseUrl
      const res = await sendWebhookNotification({
        url,
        template,
        kind: 'approval',
        title: `Title ${template}`,
        subtitle: 'Subtitle',
        body: 'Metadata body only',
        session: 'sess-metadata',
        secret: signingSecret,
        nowMs: FIXED_NOW_MS,
        timestamp: FIXED_ISO,
        payloadFormat: template === 'feishu' || template === 'dingtalk' ? 'card' : 'text',
        fetchFn,
        maxRetries: 0,
        // Hostile non-metadata fields must never be serialized into any payload.
        transcript: sentinel,
        messages: [{ role: 'user', content: sentinel }],
        chatText: sentinel,
        toolOutput: sentinel,
        rawChat: sentinel,
        fullTranscript: sentinel,
      })
      assert.equal(res.ok, true, template + ' should deliver')
      assert.equal(res.host, 'hooks.example.com')
      const serializedResult = JSON.stringify(res)
      assert.ok(!serializedResult.includes(sentinel), template + ': result must not leak transcript sentinel')
      assert.ok(!serializedResult.includes(signingSecret), template + ': result must not leak webhookSecret')
      assert.ok(!serializedResult.includes(pathSecret), template + ': result must not leak URL path')
      assert.ok(!serializedResult.includes(querySecret), template + ': result must not leak URL query')
    }

    assert.equal(server.requests.length, templates.length)
    for (const rec of server.requests) {
      assert.ok(!rec.text.includes(sentinel), 'raw body bytes must never contain transcript sentinel')
      assert.ok(!rec.text.includes(signingSecret), 'raw body bytes must never contain webhookSecret')
      assert.ok(!rec.text.includes(pathSecret), 'raw body bytes must never leak webhookUrl path')
      assert.ok(!rec.text.includes(querySecret), 'raw body bytes must never leak webhookUrl query')
      assert.ok(!rec.text.includes(baseUrl), 'raw body bytes must never include webhookUrl')
      for (const [name, value] of Object.entries(rec.headers)) {
        const str = String(value)
        assert.ok(!str.includes(sentinel), `wire header ${name} must not contain transcript sentinel`)
        assert.ok(!str.includes(signingSecret), `wire header ${name} must not contain webhookSecret`)
        assert.ok(!str.includes(pathSecret), `wire header ${name} must not leak webhookUrl path`)
        assert.ok(!str.includes(querySecret), `wire header ${name} must not leak webhookUrl query`)
      }
    }
  } finally {
    await server.close()
  }
})

// ── 10. Security invariants stay unchanged (no production weakening) ────────

test('0.7.4 real HTTP E2E security: loopback http/loopback https/metadata/private hosts remain rejected without wire hits', async () => {
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)
    const cases = [
      ['http://127.0.0.1:' + server.port + '/x', 'https-required'],
      ['http://localhost:' + server.port + '/x', 'https-required'],
      ['https://127.0.0.1:' + server.port + '/x', 'private-host-blocked'],
      ['https://169.254.169.254/latest/meta-data', 'private-host-blocked'],
      ['https://10.0.0.5/hook', 'private-host-blocked'],
      ['https://192.168.1.20/hook', 'private-host-blocked'],
      ['https://metadata.google.internal/computeMetadata/v1', 'private-host-blocked'],
    ]
    for (const [url, expectedError] of cases) {
      const res = await sendWebhookNotification({
        url,
        template: 'generic',
        title: 'T',
        body: 'B',
        fetchFn,
        maxRetries: 0,
      })
      assert.equal(res.ok, false, url)
      assert.equal(res.error, expectedError, url)
    }
    assert.equal(server.requests.length, 0, 'blocked targets must never reach the real loopback server')
  } finally {
    await server.close()
  }
})

// ── 11. delivery.js routing + quiet-hours policy over real HTTP ─────────────

test('0.7.4 delivery.js real HTTP E2E: webhookKinds [approval,error] sends approval/error and records skippedKind for success/idle/needs-input', async () => {
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)
    const { delivery, telemetry } = makeDeliveryHarness({
      WEBHOOK_KINDS: ['approval', 'error'],
      WEBHOOK_URL: 'https://hooks.example.com/kinds-e2e',
      webhookFetchOverride: fetchFn,
    })
    const kinds = ['success', 'approval', 'needs-input', 'error', 'idle']
    let expectedSent = 0
    let expectedSkippedKind = 0
    for (const kind of kinds) {
      const beforeReq = server.requests.length
      const beforeCounter = totalCounter(telemetry)
      await delivery.deliverTyped(makeFormatted(kind), {
        sessionId: 'sess-kinds-' + kind,
        quietLocalOnly: true,
        quietActive: false,
      })
      const allowed = kind === 'approval' || kind === 'error'
      if (allowed) {
        await waitFor(() => server.requests.length > beforeReq, { label: kind + ' real HTTP hit' })
        expectedSent += 1
        await waitFor(() => telemetry.snapshot().counters.sent >= expectedSent, { label: kind + ' sent telemetry' })
      } else {
        expectedSkippedKind += 1
        await waitFor(() => telemetry.snapshot().counters.skippedKind >= expectedSkippedKind, { label: kind + ' skippedKind telemetry' })
      }
      assert.ok(totalCounter(telemetry) > beforeCounter, kind + ' must record exactly one webhook telemetry decision')
    }
    assert.equal(server.requests.length, 2)
    assert.deepEqual(server.requests.map((r) => JSON.parse(r.text).kind).sort(), ['approval', 'error'])
    const counters = telemetry.snapshot().counters
    assert.equal(counters.sent, 2)
    assert.equal(counters.skippedKind, 3)
    assert.equal(counters.skippedQuiet, 0)
    assert.equal(counters.failed, 0)
    assert.equal(telemetry.snapshot().lastDecision.kind, 'skippedKind')
  } finally {
    await server.close()
  }
})

test('0.7.4 delivery.js real HTTP E2E: quiet-hours policies follow-local / allow-urgent / allow-all with real HTTP count assertions', async () => {
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)
    const kinds = ['success', 'approval', 'needs-input', 'error', 'idle']
    const policyExpected = {
      'follow-local': new Set(),
      'allow-urgent': new Set(['approval', 'error', 'needs-input']),
      'allow-all': new Set(['success', 'approval', 'needs-input', 'error', 'idle']),
    }
    for (const policy of ['follow-local', 'allow-urgent', 'allow-all']) {
      server.requests.length = 0
      const expected = policyExpected[policy]
      const { delivery, telemetry } = makeDeliveryHarness({
        WEBHOOK_QUIET_POLICY: policy,
        WEBHOOK_URL: 'https://hooks.example.com/quiet-' + policy,
        webhookFetchOverride: fetchFn,
      })
      let expectedSent = 0
      let expectedSkippedQuiet = 0
      for (const kind of kinds) {
        const beforeReq = server.requests.length
        await delivery.deliverTyped(makeFormatted(kind), {
          sessionId: 'sess-' + policy + '-' + kind,
          quietLocalOnly: true,
          quietActive: true,
        })
        if (expected.has(kind)) {
          await waitFor(() => server.requests.length > beforeReq, { label: `${policy}/${kind} real HTTP hit` })
          expectedSent += 1
          await waitFor(() => telemetry.snapshot().counters.sent >= expectedSent, { label: `${policy}/${kind} sent telemetry` })
        } else {
          expectedSkippedQuiet += 1
          await waitFor(() => telemetry.snapshot().counters.skippedQuiet >= expectedSkippedQuiet, { label: `${policy}/${kind} skippedQuiet telemetry` })
        }
      }
      await delay(30)
      assert.equal(server.requests.length, expected.size, policy + ': exact real HTTP hit count')
      const wireKinds = server.requests.map((r) => JSON.parse(r.text).kind).sort()
      assert.deepEqual(wireKinds, [...expected].sort(), policy + ': exact kinds on the wire')
      const counters = telemetry.snapshot().counters
      assert.equal(counters.sent, expected.size, policy + ': sent counter')
      assert.equal(counters.skippedQuiet, 5 - expected.size, policy + ': skippedQuiet counter')
      assert.equal(counters.skippedKind, 0, policy + ': kind filter not active')
      assert.equal(counters.failed, 0, policy + ': no failures')
    }
  } finally {
    await server.close()
  }
})

// ── 12. Full Host E2E over real HTTP: webhookKinds filter ───────────────────

test('0.7.4 Host E2E real HTTP: webhookKinds [approval,error] sends approval/error, blocks success/idle/needs-input with skippedKind', async () => {
  clearState()
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)
    const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: fetchFn, spawn: makeFakeSpawn([]) })
    try {
      await configure(fx.routes, {
        webhookEnabled: true,
        webhookUrl: 'https://hooks.example.com/host-kinds',
        webhookTrigger: 'always',
        webhookKinds: ['approval', 'error'],
        idleEnabled: true,
        idleMs: 1000,
        historyEnabled: false,
        clickEnabled: false,
        approvalGraceMs: 0,
      })

      fx.emit('session/event', { id: 'sess-k-ok', header: { title: 'K OK' } }, {
        type: 'turn/end', data: { turn: 'k-ok-1', reason: { kind: 'completed' } },
      })
      await waitForAsync(async () => (await getStatus(fx.routes)).webhookStats.counters.skippedKind >= 1, { label: 'skippedKind for success' })
      assert.equal(server.requests.length, 0, 'success must be blocked by webhookKinds')

      fx.emit('session/event', { id: 'sess-k-need', header: { title: 'K Need' } }, {
        type: 'tool/call',
        data: {
          name: 'ask_user_question',
          callId: 'call-k-need-1',
          arguments: JSON.stringify({ questions: [{ question: 'Pick one?' }] }),
        },
      })
      await waitForAsync(async () => (await getStatus(fx.routes)).webhookStats.counters.skippedKind >= 2, { label: 'skippedKind for needs-input' })
      assert.equal(server.requests.length, 0, 'needs-input must be blocked by webhookKinds')

      fx.emit('session/event', { id: 'sess-k-appr', header: { title: 'K Appr' } }, {
        type: 'approval/asked',
        data: { id: 'asked-k-1', callId: 'call-k-1', toolName: 'Bash', reason: 'needs approval' },
      })
      await waitFor(() => server.requests.length >= 1, { label: 'approval real HTTP hit' })
      assert.equal(JSON.parse(server.requests.at(-1).text).kind, 'approval')

      fx.emit('session/event', { id: 'sess-k-err', header: { title: 'K Err' } }, {
        type: 'turn/end', data: { turn: 'k-err-1', reason: { kind: 'error', error: { code: 'E_K', message: 'boom' } } },
      })
      await waitFor(() => server.requests.length >= 2, { label: 'error real HTTP hit' })
      assert.equal(JSON.parse(server.requests.at(-1).text).kind, 'error')

      await delay(1100)
      const idleRes = await callRoute(fx.routes, IDLE_PATH, 'POST', { active: false, sessionTitle: 'Idle Kind' })
      assert.equal(idleRes.status, 200)
      await waitForAsync(async () => (await getStatus(fx.routes)).webhookStats.counters.skippedKind >= 3, { label: 'skippedKind for idle' })
      await delay(80)

      assert.equal(server.requests.length, 2, 'only approval and error may reach real HTTP')
      assert.deepEqual(server.requests.map((r) => JSON.parse(r.text).kind).sort(), ['approval', 'error'])
      const st = await getStatus(fx.routes)
      assert.ok(st.webhookStats.counters.skippedKind >= 3)
      assert.ok(st.webhookStats.counters.sent >= 2)

      fx.emit('session/event', { id: 'sess-k-appr', header: { title: 'K Appr' } }, {
        type: 'approval/decided', data: { id: 'asked-k-1', outcome: 'rejected' },
      })
    } finally {
      fx.dispose()
    }
  } finally {
    await server.close()
  }
})

// ── 13. Full Host E2E over real HTTP: quiet policy allow-urgent ─────────────

test('0.7.4 Host E2E real HTTP: quiet allow-urgent sends approval/error/needs-input, suppresses success/idle with skippedQuiet', async () => {
  clearState()
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)
    const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: fetchFn, spawn: makeFakeSpawn([]) })
    try {
      const q = quietRangeNow()
      await configure(fx.routes, {
        quietStart: q.start,
        quietEnd: q.end,
        webhookEnabled: true,
        webhookUrl: 'https://hooks.example.com/host-quiet-urgent',
        webhookTrigger: 'always',
        webhookQuietPolicy: 'allow-urgent',
        idleEnabled: true,
        idleMs: 1000,
        historyEnabled: false,
        clickEnabled: false,
        approvalGraceMs: 0,
      })

      fx.emit('session/event', { id: 'sess-qu-appr', header: { title: 'QU Appr' } }, {
        type: 'approval/asked',
        data: { id: 'asked-qu-1', callId: 'call-qu-1', toolName: 'Bash', reason: 'needs approval' },
      })
      await waitFor(() => server.requests.length >= 1, { label: 'quiet allow-urgent approval hit' })
      assert.equal(JSON.parse(server.requests[0].text).kind, 'approval')

      fx.emit('session/event', { id: 'sess-qu-err', header: { title: 'QU Err' } }, {
        type: 'turn/end', data: { turn: 'qu-err-1', reason: { kind: 'error', error: { code: 'E_QU', message: 'quiet' } } },
      })
      await waitFor(() => server.requests.length >= 2, { label: 'quiet allow-urgent error hit' })
      assert.equal(JSON.parse(server.requests[1].text).kind, 'error')

      fx.emit('session/event', { id: 'sess-qu-need', header: { title: 'QU Need' } }, {
        type: 'tool/call',
        data: {
          name: 'ask_user_question',
          callId: 'call-qu-need-1',
          arguments: JSON.stringify({ questions: [{ question: 'Quiet question?' }] }),
        },
      })
      await waitFor(() => server.requests.length >= 3, { label: 'quiet allow-urgent needs-input hit' })
      assert.equal(JSON.parse(server.requests[2].text).kind, 'needs-input')

      fx.emit('session/event', { id: 'sess-qu-ok', header: { title: 'QU OK' } }, {
        type: 'turn/end', data: { turn: 'qu-ok-1', reason: { kind: 'completed' } },
      })
      await waitForAsync(async () => (await getStatus(fx.routes)).webhookStats.counters.skippedQuiet >= 1, { label: 'skippedQuiet for success' })
      assert.equal(server.requests.length, 3, 'success must not reach HTTP under allow-urgent')

      await delay(1100)
      const idleRes = await callRoute(fx.routes, IDLE_PATH, 'POST', { active: false, sessionTitle: 'Quiet Idle' })
      assert.equal(idleRes.status, 200)
      await waitForAsync(async () => (await getStatus(fx.routes)).webhookStats.counters.skippedQuiet >= 2, { label: 'skippedQuiet for idle' })
      await delay(60)

      assert.equal(server.requests.length, 3, 'only approval/error/needs-input may reach real HTTP under allow-urgent')
      assert.deepEqual(server.requests.map((r) => JSON.parse(r.text).kind).sort(), ['approval', 'error', 'needs-input'])
      const st = await getStatus(fx.routes)
      assert.ok(st.webhookStats.counters.sent >= 3)
      assert.ok(st.webhookStats.counters.skippedQuiet >= 2)

      fx.emit('session/event', { id: 'sess-qu-appr', header: { title: 'QU Appr' } }, {
        type: 'approval/decided', data: { id: 'asked-qu-1', outcome: 'rejected' },
      })
    } finally {
      fx.dispose()
    }
  } finally {
    await server.close()
  }
})

// ── 14. Full Host E2E over real HTTP: quiet policy allow-all ────────────────

test('0.7.4 Host E2E real HTTP: quiet allow-all sends all allowed kinds including success and idle', async () => {
  clearState()
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)
    const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: fetchFn, spawn: makeFakeSpawn([]) })
    try {
      const q = quietRangeNow()
      await configure(fx.routes, {
        quietStart: q.start,
        quietEnd: q.end,
        webhookEnabled: true,
        webhookUrl: 'https://hooks.example.com/host-quiet-all',
        webhookTrigger: 'always',
        webhookQuietPolicy: 'allow-all',
        idleEnabled: true,
        idleMs: 1000,
        historyEnabled: false,
        clickEnabled: false,
        approvalGraceMs: 0,
      })

      fx.emit('session/event', { id: 'sess-qa-ok', header: { title: 'QA OK' } }, {
        type: 'turn/end', data: { turn: 'qa-ok-1', reason: { kind: 'completed' } },
      })
      await waitFor(() => server.requests.length >= 1, { label: 'quiet allow-all success hit' })
      assert.equal(JSON.parse(server.requests[0].text).kind, 'success')

      fx.emit('session/event', { id: 'sess-qa-appr', header: { title: 'QA Appr' } }, {
        type: 'approval/asked',
        data: { id: 'asked-qa-1', callId: 'call-qa-1', toolName: 'Bash', reason: 'needs approval' },
      })
      await waitFor(() => server.requests.length >= 2, { label: 'quiet allow-all approval hit' })
      assert.equal(JSON.parse(server.requests[1].text).kind, 'approval')

      fx.emit('session/event', { id: 'sess-qa-err', header: { title: 'QA Err' } }, {
        type: 'turn/end', data: { turn: 'qa-err-1', reason: { kind: 'error', error: { code: 'E_QA', message: 'all' } } },
      })
      await waitFor(() => server.requests.length >= 3, { label: 'quiet allow-all error hit' })
      assert.equal(JSON.parse(server.requests[2].text).kind, 'error')

      fx.emit('session/event', { id: 'sess-qa-need', header: { title: 'QA Need' } }, {
        type: 'tool/call',
        data: {
          name: 'ask_user_question',
          callId: 'call-qa-need-1',
          arguments: JSON.stringify({ questions: [{ question: 'All modes question?' }] }),
        },
      })
      await waitFor(() => server.requests.length >= 4, { label: 'quiet allow-all needs-input hit' })
      assert.equal(JSON.parse(server.requests[3].text).kind, 'needs-input')

      await delay(1100)
      const idleRes = await callRoute(fx.routes, IDLE_PATH, 'POST', { active: false, sessionTitle: 'All Idle' })
      assert.equal(idleRes.status, 200)
      await waitFor(() => server.requests.length >= 5, { label: 'quiet allow-all idle hit' })
      assert.equal(JSON.parse(server.requests[4].text).kind, 'idle')
      await delay(60)

      assert.equal(server.requests.length, 5)
      assert.deepEqual(
        server.requests.map((r) => JSON.parse(r.text).kind).sort(),
        ['approval', 'error', 'idle', 'needs-input', 'success'],
      )
      const st = await getStatus(fx.routes)
      assert.ok(st.webhookStats.counters.sent >= 5)
      assert.equal(st.webhookStats.counters.skippedQuiet, 0)

      fx.emit('session/event', { id: 'sess-qa-appr', header: { title: 'QA Appr' } }, {
        type: 'approval/decided', data: { id: 'asked-qa-1', outcome: 'rejected' },
      })
    } finally {
      fx.dispose()
    }
  } finally {
    await server.close()
  }
})

// ── 15. Full Host E2E over real HTTP: follow-local quiet + snooze override ──

test('0.7.4 Host E2E real HTTP: quiet follow-local emits zero requests and active snooze overrides allow-all with zero requests', async () => {
  clearState()
  const server = await startLoopbackServer()
  try {
    const { fetchFn } = makeBridge(server.port)
    const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: fetchFn, spawn: makeFakeSpawn([]) })
    try {
      const q = quietRangeNow()
      await configure(fx.routes, {
        quietStart: q.start,
        quietEnd: q.end,
        webhookEnabled: true,
        webhookUrl: 'https://hooks.example.com/host-quiet-follow',
        webhookTrigger: 'always',
        webhookQuietPolicy: 'follow-local',
        historyEnabled: false,
        clickEnabled: false,
        approvalGraceMs: 0,
      })

      fx.emit('session/event', { id: 'sess-fl-ok', header: { title: 'FL OK' } }, {
        type: 'turn/end', data: { turn: 'fl-ok-1', reason: { kind: 'completed' } },
      })
      fx.emit('session/event', { id: 'sess-fl-appr', header: { title: 'FL Appr' } }, {
        type: 'approval/asked',
        data: { id: 'asked-fl-1', callId: 'call-fl-1', toolName: 'Bash', reason: 'r' },
      })
      fx.emit('session/event', { id: 'sess-fl-err', header: { title: 'FL Err' } }, {
        type: 'turn/end', data: { turn: 'fl-err-1', reason: { kind: 'error', error: { code: 'E_FL', message: 'quiet' } } },
      })
      fx.emit('session/event', { id: 'sess-fl-need', header: { title: 'FL Need' } }, {
        type: 'tool/call',
        data: {
          name: 'ask_user_question',
          callId: 'call-fl-need-1',
          arguments: JSON.stringify({ questions: [{ question: 'Follow local?' }] }),
        },
      })
      await delay(180)
      assert.equal(server.requests.length, 0, 'follow-local quiet hours must block all real HTTP webhook requests')

      // Now switch to allow-all and activate snooze: snooze must override allow-all.
      await configure(fx.routes, {
        quietStart: q.start,
        quietEnd: q.end,
        webhookEnabled: true,
        webhookUrl: 'https://hooks.example.com/host-snooze',
        webhookTrigger: 'always',
        webhookQuietPolicy: 'allow-all',
        historyEnabled: false,
        clickEnabled: false,
        approvalGraceMs: 0,
      })
      const snoozeRes = await callRoute(fx.routes, SNOOZE_PATH, 'POST', { minutes: 15 })
      assert.equal(snoozeRes.status, 200)
      const snoozeState = parseJson(await callRoute(fx.routes, SNOOZE_PATH, 'GET'))
      assert.ok(snoozeState.snoozeUntil > Date.now(), 'snooze must be active')

      fx.emit('session/event', { id: 'sess-sn-ok', header: { title: 'SN OK' } }, {
        type: 'turn/end', data: { turn: 'sn-ok-1', reason: { kind: 'completed' } },
      })
      fx.emit('session/event', { id: 'sess-sn-appr', header: { title: 'SN Appr' } }, {
        type: 'approval/asked',
        data: { id: 'asked-sn-1', callId: 'call-sn-1', toolName: 'Bash', reason: 'r' },
      })
      fx.emit('session/event', { id: 'sess-sn-err', header: { title: 'SN Err' } }, {
        type: 'turn/end', data: { turn: 'sn-err-1', reason: { kind: 'error', error: { code: 'E_SN', message: 'snooze' } } },
      })
      await delay(180)
      assert.equal(server.requests.length, 0, 'active snooze must override allow-all and block all real HTTP webhook requests')
      const st = await getStatus(fx.routes)
      assert.equal(st.webhookStats.counters.sent, 0)

      await callRoute(fx.routes, SNOOZE_PATH, 'POST', { minutes: 0 })
      fx.emit('session/event', { id: 'sess-fl-appr', header: { title: 'FL Appr' } }, {
        type: 'approval/decided', data: { id: 'asked-fl-1', outcome: 'rejected' },
      })
      fx.emit('session/event', { id: 'sess-sn-appr', header: { title: 'SN Appr' } }, {
        type: 'approval/decided', data: { id: 'asked-sn-1', outcome: 'rejected' },
      })
    } finally {
      fx.dispose()
    }
  } finally {
    await server.close()
  }
})

// ── 16. routes.js /webhook/test real HTTP ────────────────────────────────────

test('0.7.4 routes /webhook/test real HTTP: sends signed Feishu card, honors safe custom header, blocks forbidden headers', async () => {
  clearState()
  const server = await startLoopbackServer((_rec, _req, res) => respondJson(res, 200, { code: 0, msg: 'success' }))
  try {
    const { fetchFn } = makeBridge(server.port)
    const fx = await applyModule({ platform: 'darwin', channel: 'web', webhookFetch: fetchFn, spawn: makeFakeSpawn([]) })
    try {
      const url = 'https://open.feishu.cn/open-apis/bot/v2/hook/route-w2'
      let res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', {
        url,
        template: 'feishu',
        payloadFormat: 'card',
        secret: FEISHU_SECRET,
        customHeaders: { 'X-Custom-Tag': 'route-w2' },
      })
      assert.equal(res.status, 200, res.body)
      const body = parseJson(res)
      assert.equal(body.ok, true)
      assert.equal(body.status, 200)
      assert.equal(body.host, 'open.feishu.cn')
      assert.equal(body.error, '')
      assert.equal(server.requests.length, 1)
      const rec = server.requests[0]
      assert.equal(rec.json.msg_type, 'interactive')
      assert.equal(rec.headers['x-custom-tag'], 'route-w2')
      const ts = String(rec.json.timestamp)
      assert.equal(rec.json.sign, createHmac('sha256', `${ts}\n${FEISHU_SECRET}`).update('').digest('base64'))
      assert.ok(!res.body.includes(FEISHU_SECRET), 'route response must not echo the secret')
      assert.ok(!rec.text.includes(FEISHU_SECRET))

      res = await callRoute(fx.routes, WEBHOOK_TEST_PATH, 'POST', {
        url,
        template: 'feishu',
        customHeaders: { Cookie: 'session=secret' },
      })
      assert.equal(res.status, 200, res.body)
      const blocked = parseJson(res)
      assert.equal(blocked.ok, false)
      assert.equal(blocked.error, 'invalid-headers')
      assert.equal(server.requests.length, 1, 'forbidden custom header must fail closed before HTTP')
      assert.ok(!res.body.includes('session=secret'))
      assert.ok(typeof th('zh', 'host.webhook.testFailed') === 'string')
    } finally {
      fx.dispose()
    }
  } finally {
    await server.close()
  }
})

// ── 17. Real HTTP failure modes & error codes ───────────────────────────────

test('0.7.4 real HTTP failure: Feishu HTTP 200 business error code 19024 reports app-error-19024', async () => {
  const server = await startLoopbackServer((_rec, _req, res) => respondJson(res, 200, { code: 19024, msg: 'sign match fail' }))
  try {
    const { fetchFn } = makeBridge(server.port)
    const res = await sendWebhookNotification({
      url: 'https://open.feishu.cn/open-apis/bot/v2/hook/w2-fail',
      template: 'feishu',
      kind: 'error',
      title: 'Feishu Fail',
      body: 'Body',
      secret: FEISHU_SECRET,
      nowMs: FIXED_NOW_MS,
      fetchFn,
      maxRetries: 0,
    })
    assert.deepEqual(res, { ok: false, status: 200, host: 'open.feishu.cn', error: 'app-error-19024', timeout: false })
    assert.ok(res.error.includes('app-error-19024'))
    assert.equal(server.requests.length, 1)
    const rec = server.requests[0]
    assert.equal(rec.json.timestamp, FIXED_FEISHU_TS)
    assert.equal(rec.json.sign, feishuExpectedSign(FIXED_FEISHU_TS, FEISHU_SECRET))
    assert.ok(!rec.text.includes(FEISHU_SECRET))
  } finally {
    await server.close()
  }
})

test('0.7.4 real HTTP failure: 401/404/429/500 report status/http errors and delivery records failed telemetry', async () => {
  let next = { status: 200, body: JSON_OK }
  const server = await startLoopbackServer((_rec, _req, res) => respondJson(res, next.status, next.body))
  try {
    const { fetchFn } = makeBridge(server.port)
    for (const status of [401, 404, 429, 500]) {
      next = { status, body: { ok: false } }
      const beforeReq = server.requests.length
      const res = await sendWebhookNotification({
        url: 'https://hooks.example.com/status-' + status,
        template: 'generic',
        kind: 'error',
        title: 'HTTP ' + status,
        body: 'Body',
        fetchFn,
        maxRetries: 0,
      })
      assert.deepEqual(res, { ok: false, status, host: 'hooks.example.com', error: 'http-' + status, timeout: false })
      assert.equal(server.requests.length, beforeReq + 1)

      const { delivery, telemetry } = makeDeliveryHarness({
        WEBHOOK_URL: 'https://hooks.example.com/status-telemetry-' + status,
        webhookFetchOverride: fetchFn,
      })
      const beforeTelemetryReq = server.requests.length
      await delivery.deliverTyped(makeFormatted('success'), {
        sessionId: 'sess-status-' + status,
        quietLocalOnly: true,
        quietActive: false,
      })
      await waitFor(
        () => server.requests.length > beforeTelemetryReq && telemetry.snapshot().counters.failed >= 1,
        { label: 'failed telemetry for HTTP ' + status },
      )
      const snap = telemetry.snapshot()
      assert.equal(snap.counters.failed, 1)
      assert.equal(snap.counters.sent, 0)
      assert.equal(snap.lastDecision.kind, 'failed')
      assert.equal(snap.lastDecision.reason, 'http-' + status)
    }
  } finally {
    await server.close()
  }
})

test('0.7.4 real HTTP failure: delayed response aborts cleanly at timeoutMs and records timeout telemetry without hanging', async () => {
  let server
  server = await startLoopbackServer((_rec, _req, res) => {
    server.trackTimer(setTimeout(() => respondJson(res, 200, JSON_OK), 3000))
  })
  try {
    const { fetchFn } = makeBridge(server.port)
    const { delivery, telemetry } = makeDeliveryHarness(
      { WEBHOOK_URL: 'https://hooks.example.com/slow-e2e', webhookFetchOverride: fetchFn },
      { timeoutMs: 80, maxRetries: 0, jitterFn: () => 0 },
    )
    const started = Date.now()
    await delivery.deliverTyped(makeFormatted('success'), {
      sessionId: 'sess-timeout',
      quietLocalOnly: true,
      quietActive: false,
    })
    await waitFor(() => telemetry.snapshot().counters.timeout >= 1, { label: 'timeout telemetry' })
    const elapsed = Date.now() - started
    assert.ok(elapsed < 2000, 'timeout delivery must resolve promptly, elapsed=' + elapsed)
    assert.equal(server.requests.length, 1)
    const snap = telemetry.snapshot()
    assert.equal(snap.counters.timeout, 1)
    assert.equal(snap.counters.failed, 0)
    assert.equal(snap.counters.sent, 0)
    assert.equal(snap.lastDecision.kind, 'timeout')

    const directStart = Date.now()
    const direct = await sendWebhookNotification({
      url: 'https://hooks.example.com/slow-direct',
      template: 'generic',
      title: 'Slow',
      body: 'Body',
      timeoutMs: 60,
      maxRetries: 0,
      fetchFn,
    })
    assert.deepEqual(direct, { ok: false, status: 0, host: 'hooks.example.com', error: 'timeout', timeout: true })
    assert.ok(Date.now() - directStart < 2000, 'direct timeout must resolve promptly')
    assert.equal(server.requests.length, 2)
  } finally {
    await server.close()
  }
})
