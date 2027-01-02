import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = fileURLToPath(new URL('..', import.meta.url))
const stateDir = mkdtempSync(join(tmpdir(), 'dsh-p080-host-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir
const { apply } = await import('../index.js')

after(() => {
  delete process.env.DSH_NOTIFICATION_NO_TOAST
  delete process.env.DSH_NOTIFICATION_STATE_DIR
  try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ }
})

function makeHarness(hooks = {}) {
  const routes = new Map()
  const listeners = new Map()
  const disposers = []
  const sessions = new Map()
  const approvalCalls = []
  const ctx = {
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    config: { get: () => undefined },
    sessions,
    approval: {
      decide: (...args) => { approvalCalls.push(['decide', ...args]); throw new Error('FORBIDDEN: ctx.approval.decide') },
      request: (...args) => { approvalCalls.push(['request', ...args]); throw new Error('FORBIDDEN: ctx.approval.request') },
    },
    webServer: {
      register: (spec) => {
        routes.set(spec.path, spec.handler)
        return () => routes.delete(spec.path)
      },
    },
    connection: { requestRejection: () => undefined },
    waterfall: () => () => {},
    on: (name, fn) => {
      const list = listeners.get(name) || []
      list.push(fn)
      listeners.set(name, list)
      return () => {
        const arr = listeners.get(name)
        if (!arr) return
        const idx = arr.indexOf(fn)
        if (idx >= 0) arr.splice(idx, 1)
      }
    },
    effect: (fn) => {
      const d = fn()
      if (typeof d === 'function') disposers.push(d)
      return () => {}
    },
    inject: () => {},
  }
  const webDeliveries = []
  const dismissed = []
  const webhookCalls = []
  const defaultHooks = {
    platform: 'linux',
    channel: 'web',
    allowLoopbackWebhook: true,
    dismissToast: (info) => dismissed.push(info),
    webhookFetch: async (url, init) => {
      webhookCalls.push({ url, init })
      return { ok: true, status: 200, text: async () => 'ok' }
    },
    ...hooks,
  }
  apply(ctx, defaultHooks)

  async function callRoute(pathWithQuery, { method = 'GET', body, headers = {} } = {}) {
    const qIdx = pathWithQuery.indexOf('?')
    const path = qIdx >= 0 ? pathWithQuery.slice(0, qIdx) : pathWithQuery
    const handler = routes.get(path)
    assert.ok(handler, `route should be registered: ${path}`)
    const req = new EventEmitter()
    req.method = method
    req.url = pathWithQuery
    req.originalUrl = pathWithQuery
    req.headers = { host: '127.0.0.1:3000', ...headers }
    req.socket = { remoteAddress: '127.0.0.1' }
    req.destroy = () => {}
    let statusCode = 0
    const resHeaders = {}
    let resolveRes
    const done = new Promise((r) => { resolveRes = r })
    const res = {
      get statusCode() { return statusCode },
      set statusCode(v) { statusCode = v },
      setHeader(k, v) { resHeaders[String(k).toLowerCase()] = v },
      getHeader(k) { return resHeaders[String(k).toLowerCase()] },
      end(chunk = '') { resolveRes({ status: statusCode, headers: resHeaders, text: String(chunk || '') }) },
    }
    const maybePromise = handler(req, res, { principal: { kind: 'owner' } })
    if (body !== undefined) {
      const str = typeof body === 'string' ? body : JSON.stringify(body)
      process.nextTick(() => {
        req.emit('data', Buffer.from(str, 'utf8'))
        req.emit('end')
      })
    } else if (method === 'POST') {
      process.nextTick(() => req.emit('end'))
    }
    await Promise.resolve(maybePromise)
    const out = await done
    let json = null
    if ((out.headers['content-type'] || '').includes('application/json') && out.text) {
      try { json = JSON.parse(out.text) } catch { json = null }
    }
    return { ...out, json }
  }

  function emit(name, ...args) {
    for (const fn of (listeners.get(name) || [])) fn(...args)
  }

  function dispose() {
    while (disposers.length) {
      try { disposers.pop()() } catch { /* ignore */ }
    }
  }

  return { dir: stateDir, ctx, routes, listeners, sessions, callRoute, emit, dispose, dismissed, webhookCalls, webDeliveries, approvalCalls }
}

test('GET /config returns redacted webhookTargets, digestWindowSec, autoDismissToasts, workspaceRules', async () => {
  const h = makeHarness()
  try {
    const res = await h.callRoute('/api/dsh-notify/config')
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.json.webhookTargets))
    assert.equal(res.json.digestWindowSec, 0)
    assert.equal(res.json.autoDismissToasts, true)
    assert.deepEqual(res.json.workspaceRules, {})
  } finally {
    h.dispose()
  }
})

test('POST /config with webhookTargetsPatch creates, preserves secrets, clears secret, rejects invalid, mirrors legacy', async () => {
  const h = makeHarness()
  try {
    const createRes = await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: {
        webhookTargetsPatch: [
          {
            id: 't1', name: 'Primary', enabled: true, url: 'https://hooks.example.com/primary-secret-path',
            secret: 'super-secret-token-1', template: 'generic', trigger: 'always',
          },
          {
            id: 't2', name: 'Secondary', enabled: true, url: 'https://hooks.example.com/secondary-path',
            secret: 'super-secret-token-2', template: 'slack', trigger: 'always',
          },
        ],
      },
    })
    assert.equal(createRes.status, 200)
    assert.equal(createRes.json.webhookTargets.length, 2)
    // Privacy redline: GET / POST config MUST NEVER leak raw url or secret inside webhookTargets
    const serialized = JSON.stringify(createRes.json.webhookTargets)
    assert.ok(!serialized.includes('primary-secret-path'), 'raw URL path must not appear in redacted webhookTargets')
    assert.ok(!serialized.includes('super-secret-token-1'), 'raw secret must not appear in redacted webhookTargets')
    assert.equal(createRes.json.webhookTargets[0].hasSecret, true)
    assert.equal(createRes.json.webhookTargets[0].hasUrl, true)
    // Mirroring to legacy flat fields
    assert.equal(createRes.json.webhookEnabled, true)
    assert.equal(createRes.json.hasWebhookSecret, true)

    // Partial edit preserving stored URL & secret
    const partialRes = await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: {
        webhookTargetsPatch: [
          { id: 't1', name: 'Primary Renamed', enabled: true },
          { id: 't2', name: 'Secondary', enabled: true, clearSecret: true },
        ],
      },
    })
    assert.equal(partialRes.status, 200)
    assert.equal(partialRes.json.webhookTargets[0].name, 'Primary Renamed')
    assert.equal(partialRes.json.webhookTargets[0].hasSecret, true)
    assert.equal(partialRes.json.webhookTargets[0].hasUrl, true)
    assert.equal(partialRes.json.webhookTargets[1].hasSecret, false)

    // Reject invalid target with 400
    const badRes = await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: {
        webhookTargetsPatch: [
          { id: 'bad', name: 'Bad', enabled: true, url: 'ftp://not-https.example.com/hook' },
        ],
      },
    })
    assert.equal(badRes.status, 400)
    assert.equal(badRes.json.error, 'invalid-webhook-targets')
  } finally {
    h.dispose()
  }
})

test('POST /webhook/test with targetId uses stored target credentials without echoing URL/secret', async () => {
  const h = makeHarness()
  try {
    await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: {
        webhookTargetsPatch: [
          {
            id: 'target-alpha', name: 'Alpha', enabled: true,
            url: 'https://hooks.example.com/alpha-secret-hook',
            secret: 'alpha-signing-secret', template: 'generic', trigger: 'always',
          },
        ],
      },
    })
    const testRes = await h.callRoute('/api/dsh-notify/webhook/test', {
      method: 'POST',
      body: { targetId: 'target-alpha' },
    })
    assert.equal(testRes.status, 200)
    assert.equal(testRes.json.ok, true)
    assert.equal(testRes.json.targetId, 'target-alpha')
    assert.equal(h.webhookCalls.length, 1)
    assert.equal(h.webhookCalls[0].url, 'https://hooks.example.com/alpha-secret-hook')
    assert.ok(!testRes.text.includes('alpha-secret-hook'), 'must not echo raw URL')
    assert.ok(!testRes.text.includes('alpha-signing-secret'), 'must not echo raw secret')
  } finally {
    h.dispose()
  }
})

test('GET /history/insights and GET /history/export?format=md return insights, responseMs, and Markdown', async () => {
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  delete process.env.DSH_NOTIFICATION_NO_TOAST
  const h = makeHarness()
  try {
    await h.callRoute('/api/dsh-notify/history', { method: 'POST', body: { op: 'clear' } })
    await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: { historyEnabled: true, alwaysNotify: true, approvalGraceMs: 0 },
    })
    await h.callRoute('/api/dsh-notify/focus', { method: 'POST', body: { away: true } })
    const session = { id: 'sess-insights', header: { title: 'Insights Task', cwd: '/proj/alpha' } }
    h.emit('session/event', session, {
      type: 'approval/asked',
      data: { id: 'ask-1', callId: 'call-1', toolName: 'bash', reason: 'Run tests' },
    })
    await new Promise((r) => setTimeout(r, 60))
    h.emit('session/event', session, { type: 'approval/decided', data: { id: 'ask-1' } })

    const deadline = Date.now() + 1500
    let insRes = await h.callRoute('/api/dsh-notify/history/insights?days=7')
    while (
      typeof insRes.json?.insights?.medianApprovalResponseMs !== 'number' &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 25))
      insRes = await h.callRoute('/api/dsh-notify/history/insights?days=7')
    }
    assert.equal(insRes.status, 200)
    assert.equal(insRes.json.ok, true)
    assert.ok(insRes.json.insights.total >= 1)
    assert.equal(insRes.json.insights.byKind.approval, 1)
    assert.ok(typeof insRes.json.insights.medianApprovalResponseMs === 'number' && insRes.json.insights.medianApprovalResponseMs >= 0)

    const mdRes = await h.callRoute('/api/dsh-notify/history/export?format=md')
    assert.equal(mdRes.status, 200)
    assert.ok((mdRes.headers['content-type'] || '').includes('text/markdown'))
    assert.ok(mdRes.text.includes('#'))
    assert.ok(mdRes.text.includes('approval'))

    // Default JSON export unchanged
    const jsonRes = await h.callRoute('/api/dsh-notify/history/export')
    assert.equal(jsonRes.status, 200)
    assert.ok((jsonRes.headers['content-type'] || '').includes('application/json'))
    assert.equal(jsonRes.json.ok, true)
    assert.ok(Array.isArray(jsonRes.json.items))
  } finally {
    if (prevNoToast !== undefined) process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
    else delete process.env.DSH_NOTIFICATION_NO_TOAST
    h.dispose()
  }
})

test('Burst digest coalesces success/error when digestWindowSec > 0 while bypassing approval immediately', async () => {
  const scheduled = []
  const h = makeHarness({
    digestSetTimeout: (fn, ms) => {
      const handle = { fn, ms, cleared: false }
      scheduled.push(handle)
      return handle
    },
    digestClearTimeout: (handle) => { if (handle) handle.cleared = true },
  })
  try {
    await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: { digestWindowSec: 10, alwaysNotify: true, approvalGraceMs: 0 },
    })
    const s1 = { id: 'sess-d1', header: { title: 'Task A' } }
    const s2 = { id: 'sess-d2', header: { title: 'Task B' } }
    h.emit('session/event', s1, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    h.emit('session/event', s2, { type: 'turn/end', data: { turn: 1, reason: { kind: 'error', code: 'E_FAIL' } } })

    // Not yet flushed into web events before timer fires
    let evRes = await h.callRoute('/api/dsh-notify/web-events?since=0')
    assert.equal(evRes.json.events.length, 0, 'eligible burst events should be buffered before digest flush')

    // Approval bypasses digest immediately
    h.emit('session/event', s1, {
      type: 'approval/asked',
      data: { id: 'ask-bypass', callId: 'call-bypass', toolName: 'write_file', reason: 'Need write' },
    })
    await new Promise((r) => setTimeout(r, 20))
    evRes = await h.callRoute('/api/dsh-notify/web-events?since=0')
    assert.equal(evRes.json.events.length, 1)
    assert.equal(evRes.json.events[0].kind, 'approval')

    // Flush the digest timer -> emits 1 coalesced digest notification
    const activeTimer = scheduled.find((t) => !t.cleared)
    assert.ok(activeTimer, 'digest timer should be scheduled')
    activeTimer.fn()
    await new Promise((r) => setTimeout(r, 20))
    evRes = await h.callRoute('/api/dsh-notify/web-events?since=0')
    assert.equal(evRes.json.events.length, 2)
    assert.equal(evRes.json.events[1].kind, 'digest')
  } finally {
    h.dispose()
  }
})

test('workspaceRules (muted, urgent-only, always-notify never overriding snooze) and autoDismissToasts hooks', async () => {
  const h = makeHarness()
  try {
    await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: {
        alwaysNotify: false,
        digestWindowSec: 0,
        autoDismissToasts: true,
        approvalGraceMs: 0,
        workspaceRules: {
          '/ws/muted': 'muted',
          '/ws/urgent': 'urgent-only',
          '/ws/always': 'always-notify',
        },
      },
    })
    // Report user away first so foreground focus gating does not suppress sUrgent:error
    await h.callRoute('/api/dsh-notify/focus', {
      method: 'POST',
      body: { away: true },
    })
    const sMuted = { id: 'sess-muted', header: { title: 'Muted', cwd: '/ws/muted' } }
    const sUrgent = { id: 'sess-urgent', header: { title: 'Urgent', cwd: '/ws/urgent' } }
    const sAlways = { id: 'sess-always', header: { title: 'Always', cwd: '/ws/always' } }

    // 1) muted suppresses everything
    h.emit('session/event', sMuted, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    // 2) urgent-only suppresses success but allows error
    h.emit('session/event', sUrgent, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    h.emit('session/event', sUrgent, { type: 'turn/end', data: { turn: 2, reason: { kind: 'error', code: 'E_URGENT' } } })
    await new Promise((r) => setTimeout(r, 30))

    // 3) switch to focused on /ws/always session -> always-notify overrides focus suppression
    await h.callRoute('/api/dsh-notify/focus', {
      method: 'POST',
      body: { away: false, sessionId: 'sess-always' },
    })
    h.emit('session/event', sAlways, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await new Promise((r) => setTimeout(r, 30))

    let evRes = await h.callRoute('/api/dsh-notify/web-events?since=0')
    const kinds = evRes.json.events.map((e) => `${e.sessionId}:${e.kind}`)
    assert.ok(!kinds.includes('sess-muted:success'), 'muted workspace must suppress')
    assert.ok(!kinds.includes('sess-urgent:success'), 'urgent-only must suppress success')
    assert.ok(kinds.includes('sess-urgent:error'), 'urgent-only must allow error')
    assert.ok(kinds.includes('sess-always:success'), 'always-notify must override focus suppression')

    // 4) snooze MUST still block always-notify workspace
    await h.callRoute('/api/dsh-notify/snooze', { method: 'POST', body: { minutes: 10 } })
    const beforeSnoozeCount = evRes.json.events.length
    h.emit('session/event', sAlways, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
    await new Promise((r) => setTimeout(r, 20))
    evRes = await h.callRoute('/api/dsh-notify/web-events?since=0')
    assert.equal(evRes.json.events.length, beforeSnoozeCount, 'snooze must override always-notify workspace rule')
    await h.callRoute('/api/dsh-notify/snooze', { method: 'POST', body: { minutes: 0 } })

    // 5) autoDismissToasts fires on approval/decided and debounced POST /focus
    h.emit('session/event', sAlways, {
      type: 'approval/asked',
      data: { id: 'ask-dismiss', callId: 'call-dismiss', toolName: 'bash', reason: 'Check' },
    })
    h.emit('session/event', sAlways, { type: 'approval/decided', data: { id: 'ask-dismiss' } })
    assert.ok(h.dismissed.some((d) => typeof d.tag === 'string' && d.tag.startsWith('approval-')), 'approval/decided must dismiss approval toast')

    const beforeFocusDismiss = h.dismissed.length
    await h.callRoute('/api/dsh-notify/focus', { method: 'POST', body: { away: false, sessionId: 'sess-focus-clear' } })
    await new Promise((r) => setTimeout(r, 320))
    assert.ok(h.dismissed.length > beforeFocusDismiss, 'debounced POST /focus must dismiss session toast')
    assert.equal(h.approvalCalls.length, 0, 'never calls ctx.approval.decide or request')
  } finally {
    h.dispose()
  }
})

test('Config export/import preserves digestWindowSec & autoDismissToasts and strips webhookTargets & workspaceRules', async () => {
  const h = makeHarness()
  try {
    await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: {
        digestWindowSec: 15,
        autoDismissToasts: false,
        workspaceRules: { '/ws/private': 'muted' },
        webhookTargetsPatch: [
          { id: 't1', name: 'Private', enabled: true, url: 'https://hooks.example.com/private-hook', secret: 'sec-123' },
        ],
      },
    })
    const expRes = await h.callRoute('/api/dsh-notify/config/export')
    assert.equal(expRes.status, 200)
    assert.equal(expRes.json.settings.digestWindowSec, 15)
    assert.equal(expRes.json.settings.autoDismissToasts, false)
    assert.equal(expRes.json.settings.webhookTargets, undefined)
    assert.equal(expRes.json.settings.workspaceRules, undefined)

    // Attempt import with injected webhookTargets & workspaceRules -> must be stripped
    const impRes = await h.callRoute('/api/dsh-notify/config/import', {
      method: 'POST',
      body: {
        schema: expRes.json.schema,
        settings: {
          digestWindowSec: 25,
          autoDismissToasts: true,
          webhookTargets: [{ id: 'evil', url: 'https://evil.example.com/hook', enabled: true }],
          workspaceRules: { '/ws/evil': 'always-notify' },
        },
      },
    })
    assert.equal(impRes.status, 200)
    assert.equal(impRes.json.ok, true)
    assert.equal(impRes.json.config.digestWindowSec, 25)
    assert.equal(impRes.json.config.autoDismissToasts, true)
    assert.equal(impRes.json.config.workspaceRules['/ws/evil'], undefined)
    assert.ok(!impRes.json.config.webhookTargets.some((t) => t.id === 'evil'))
  } finally {
    h.dispose()
  }
})

test('Static redline guards: zero ctx.approval.decide/request and apply() <= 750 lines', () => {
  const src = readFileSync(join(PLUGIN_DIR, 'index.js'), 'utf8')
  const start = src.indexOf('export function apply(')
  assert.ok(start >= 0)
  const applyLines = src.slice(start).split('\n').length
  assert.ok(applyLines <= 750, `apply() must be <= 750 lines, got ${applyLines}`)
  assert.ok(!/ctx\.approval\.(decide|request)\s*\(/.test(src), 'must never call ctx.approval.decide/request')
})

test('Wave 2A: apply() registers passive DSH 0.4.1 listeners and tracks them in /report [DSH Host Contract]', async () => {
  const h = makeHarness()
  try {
    assert.ok((h.listeners.get('cua/operation-prepare') || []).length >= 1, 'cua/operation-prepare listener missing')
    assert.ok((h.listeners.get('cua/operation-submit') || []).length >= 1, 'cua/operation-submit listener missing')
    assert.ok((h.listeners.get('goal/activation-changed') || []).length >= 1, 'goal/activation-changed listener missing')

    h.emit('cua/operation-prepare', { op: 'click' })
    h.emit('cua/operation-submit', { op: 'click' })
    h.emit('goal/activation-changed', { goalId: 'g1', active: true })

    const rep = await h.callRoute('/api/dsh-notify/report', { method: 'POST' })
    assert.equal(rep.status, 200)
    const reportText = typeof rep.json?.text === 'string' ? rep.json.text : rep.text
    assert.ok(reportText.includes('[DSH Host Contract]'), 'report missing [DSH Host Contract] section')
    assert.match(reportText, /cuaOps=2/)
    assert.match(reportText, /goalChanges=1/)
  } finally {
    h.dispose()
  }
  assert.equal((h.listeners.get('cua/operation-submit') || []).length, 0, 'dispose must clean up cua/operation-submit listener')
  assert.equal((h.listeners.get('goal/activation-changed') || []).length, 0, 'dispose must clean up goal/activation-changed listener')
})

test('Wave 2A: cuaQuietWindowMs > 0 defers non-urgent success toast after cua/operation-submit while approval still fires immediately', async () => {
  const delivered = []
  const h = makeHarness({
    platform: 'linux',
    channel: 'linux-freedesktop',
    linuxNotify: {
      detectLinuxEnv: () => ({ hasSessionBus: true, backend: 'notify-send', hasDisplay: true }),
      probeLinuxCapabilities: async () => ({ backend: 'notify-send', supportsActions: true, sandbox: { kind: 'none' }, wslg: { active: false } }),
      deliverLinuxNotification: async (payload) => {
        delivered.push(payload)
        return { ok: true, backend: 'notify-send' }
      },
    },
  })
  try {
    const cfg = await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: { alwaysNotify: true, approvalGraceMs: 0, digestWindowSec: 0, cuaQuietWindowMs: 30000 },
    })
    assert.equal(cfg.status, 200)
    assert.equal(cfg.json.cuaQuietWindowMs, 30000)

    h.emit('cua/operation-submit', { op: 'type' })

    const session = { id: 'sess-cua-defer', header: { title: 'CUA Task' } }
    h.emit('session/event', session, { type: 'assistant/message', data: { turn: 1, message: 'finished' } })
    h.emit('session/event', session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await new Promise((r) => setTimeout(r, 40))

    assert.equal(delivered.filter((d) => d.kind === 'success').length, 0, 'success toast must be deferred during CUA quiet window')

    h.emit('session/event', session, {
      type: 'approval/asked',
      data: { id: 'ask-cua-1', callId: 'call-cua-1', toolName: 'shell', reason: 'run command' },
    })
    await new Promise((r) => setTimeout(r, 40))

    assert.equal(delivered.filter((d) => d.kind === 'approval').length, 1, 'approval toast must still fire immediately during CUA quiet window')

    const rep = await h.callRoute('/api/dsh-notify/report', { method: 'POST' })
    assert.equal(rep.status, 200)
    const reportText = typeof rep.json?.text === 'string' ? rep.json.text : rep.text
    assert.match(reportText, /cuaDeferred=1/)
  } finally {
    h.dispose()
  }
})

test('Wave 2A: scheduleNotifyMode (errors-only vs all vs silent) gates schedule-origin sessions accurately', async () => {
  const delivered = []
  const h = makeHarness({
    platform: 'linux',
    channel: 'linux-freedesktop',
    linuxNotify: {
      detectLinuxEnv: () => ({ hasSessionBus: true, backend: 'notify-send', hasDisplay: true }),
      probeLinuxCapabilities: async () => ({ backend: 'notify-send', supportsActions: true }),
      deliverLinuxNotification: async (payload) => {
        delivered.push(payload)
        return { ok: true, backend: 'notify-send' }
      },
    },
  })
  try {
    const schedSession = { id: 'sess-sched-1', origin: 'schedule', header: { title: 'Nightly Sync', origin: 'schedule' } }

    // 1. errors-only: suppress success, allow error with schedule prefix
    await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: { alwaysNotify: true, digestWindowSec: 0, scheduleNotifyMode: 'errors-only', cuaQuietWindowMs: 0 },
    })
    h.emit('session/event', schedSession, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(delivered.length, 0, 'errors-only must suppress schedule success')

    h.emit('session/event', schedSession, { type: 'turn/end', data: { turn: 2, reason: { kind: 'error', message: 'boom' } } })
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(delivered.length, 1, 'errors-only must allow schedule error')
    assert.equal(delivered[0].kind, 'error')
    assert.match(delivered[0].title, /^\[(?:定时任务|Scheduled|排程任務|スケジュール|Расписание|예약 작업)\] /)

    // 2. all: allow schedule success too
    delivered.length = 0
    await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: { scheduleNotifyMode: 'all' },
    })
    h.emit('session/event', schedSession, { type: 'turn/end', data: { turn: 3, reason: { kind: 'completed' } } })
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(delivered.length, 1, 'all must allow schedule success')
    assert.equal(delivered[0].kind, 'success')
    assert.match(delivered[0].title, /^\[(?:定时任务|Scheduled|排程任務|スケジュール|Расписание|예약 작업)\] /)

    // 3. silent: suppress both success and error
    delivered.length = 0
    await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: { scheduleNotifyMode: 'silent' },
    })
    h.emit('session/event', schedSession, { type: 'turn/end', data: { turn: 4, reason: { kind: 'completed' } } })
    h.emit('session/event', schedSession, { type: 'turn/end', data: { turn: 5, reason: { kind: 'error', message: 'boom2' } } })
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(delivered.length, 0, 'silent must suppress both schedule success and error')
  } finally {
    h.dispose()
  }
})

test('Wave 2A: /status exposes cuaQuietWindowMs, scheduleNotifyMode, remoteWebMirror, webhookTelemetry (byTarget/recentFailures) and remoteWebMirror mirrors native events', async () => {
  const delivered = []
  const h = makeHarness({
    platform: 'linux',
    channel: 'linux-freedesktop',
    linuxNotify: {
      detectLinuxEnv: () => ({ hasSessionBus: true, backend: 'notify-send', hasDisplay: true }),
      probeLinuxCapabilities: async () => ({ backend: 'notify-send', supportsActions: true, sandbox: { kind: 'flatpak' }, wslg: { active: false } }),
      deliverLinuxNotification: async (payload) => {
        delivered.push(payload)
        return { ok: true, backend: 'notify-send' }
      },
    },
  })
  try {
    const cfg = await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: { alwaysNotify: true, digestWindowSec: 0, cuaQuietWindowMs: 15000, scheduleNotifyMode: 'all', remoteWebMirror: true },
    })
    assert.equal(cfg.status, 200)

    const st = await h.callRoute('/api/dsh-notify/status')
    assert.equal(st.status, 200)
    assert.equal(st.json.cuaQuietWindowMs, 15000)
    assert.equal(st.json.scheduleNotifyMode, 'all')
    assert.equal(st.json.remoteWebMirror, true)
    assert.ok(st.json.webhookTelemetry && typeof st.json.webhookTelemetry === 'object')
    assert.ok(st.json.webhookTelemetry.byTarget && typeof st.json.webhookTelemetry.byTarget === 'object')
    assert.ok(Array.isArray(st.json.webhookTelemetry.recentFailures))

    // Native delivery with remoteWebMirror=true also enqueues sanitized web event
    const session = { id: 'sess-mirror-1', header: { title: 'Mirror Test' } }
    h.emit('session/event', session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await new Promise((r) => setTimeout(r, 40))
    assert.equal(delivered.length, 1, 'native notification should deliver')

    const ev = await h.callRoute('/api/dsh-notify/web-events?since=0')
    assert.equal(ev.status, 200)
    assert.ok(Array.isArray(ev.json?.events) && ev.json.events.length >= 1, 'remoteWebMirror should enqueue web event on native delivery')
  } finally {
    h.dispose()
  }
})
