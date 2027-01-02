// origin: gemini/w080-w1a-tests | 2027-01-01 | 0.8.0 Wave 1A: DSH 0.4.1-alpha.2 contract, event router, CUA/schedule/multi-client gating, presence isolation, health report & codec classification
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { createDshContractProbe, formatDshContractSection } from '../dsh-contract.js'
import {
  createCuaActivityTracker,
  createPassiveWaterfallListener,
  isScheduleSession,
  registerDshEventListeners,
} from '../event-router.js'
import {
  aggregateMultiClientFocus,
  shouldDeferForCua,
  shouldNotifySchedule,
} from '../gating-policy.js'
import { registerPresenceRoutes } from '../routes/presence.js'
import { buildDiagnosticReport, classifyAudioPlaybackFailure } from '../health.js'
import { LOCALES, STRINGS, th } from '../i18n.js'

// ── 1. dsh-contract.js ──────────────────────────────────────────────────────
test('dsh-contract: snapshot & /report formatting inspect host safely with strict privacy', () => {
  let now = 1_767_225_600_000
  const ctx = {
    webServer: { register() {} },
    connection: { admit() {}, tailcatIp: '100.64.99.42' },
    sessions: { list() {} },
    commands: { register() {} },
    typertGateway: { active: true },
    secretPrompt: 'TOP_SECRET_USER_PROMPT',
    workspacePath: 'C:\\Users\\Alice\\SecretRepo',
  }
  const probe = createDshContractProbe(ctx, { now: () => now })
  probe.recordEvent('cua/operation-prepare')
  probe.recordEvent('cua/operation-submit')
  probe.recordCuaDeferral()
  probe.recordEvent('scheduleEvents')
  probe.recordEvent('goal/activation-changed')
  probe.recordEvent('subagentErrors')
  probe.recordEvent('unknown-family-ignored')

  const snap = probe.snapshot()
  assert.equal(snap.authMode, 'webserver')
  assert.equal(snap.hasWebServer, true)
  assert.equal(snap.hasConnection, true)
  assert.equal(snap.hasSessions, true)
  assert.equal(snap.hasCommands, true)
  assert.equal(snap.hasTypertGateway, true)
  assert.equal(snap.protocolHint, 'v5')
  assert.deepEqual(snap.counters, {
    cuaOps: 2,
    cuaDeferred: 1,
    scheduleEvents: 1,
    goalChanges: 1,
    subagentErrors: 1,
  })
  assert.equal(snap.lastEventAt, now)

  // Hostile fields injected into contractSnapshot must never leak into formatted lines
  const hostile = {
    ...snap,
    authMode: 'C:\\Users\\Bob\\evil',
    protocolHint: '100.64.12.34',
    sessionId: 'sess-secret-123456',
    prompt: 'my private prompt',
    path: '/home/bob/private',
    tailcatIp: '100.64.12.34',
  }
  const lines = formatDshContractSection(hostile)
  const joined = lines.join('\n')
  assert.equal(lines[0], '[DSH Host Contract]')
  assert.ok(joined.includes('authMode: unknown'), 'invalid authMode must sanitize to unknown')
  assert.ok(joined.includes('protocolHint: unknown'), 'IP-like protocolHint must sanitize to unknown')
  assert.ok(!joined.includes('100.64.12.34'), 'Tailcat IP must not appear')
  assert.ok(!joined.includes('sess-secret-123456'), 'session ID must not appear')
  assert.ok(!joined.includes('my private prompt'), 'prompt must not appear')
  assert.ok(!joined.includes('/home/bob'), 'POSIX path must not appear')
  assert.ok(!joined.includes('C:\\Users\\Bob'), 'Windows path must not appear')

  // Never throws on null/hostile ctx with throwing getters
  const throwingCtx = {
    get connection() { throw new Error('boom') },
    get webServer() { throw new Error('boom') },
  }
  const safeProbe = createDshContractProbe(throwingCtx)
  assert.equal(safeProbe.snapshot().authMode, 'unknown')
  assert.equal(safeProbe.snapshot().hasWebServer, false)
})

// ── 2. event-router.js ──────────────────────────────────────────────────────
test('event-router: passive listeners, fail-open error isolation, and CUA TTL + clock-skew', () => {
  let now = 10_000
  const tracker = createCuaActivityTracker({ now: () => now, cuaQuietWindowMs: 30_000 })
  assert.equal(tracker.isActive(now), false, 'inactive before any CUA op')

  tracker.record(now)
  assert.equal(tracker.isActive(now + 5_000), true, 'active within TTL')
  assert.equal(tracker.isActive(now + 29_999), true, 'active right before TTL boundary')
  assert.equal(tracker.isActive(now + 30_000), false, 'expired at TTL boundary')
  assert.equal(tracker.isActive(now + 5_000, 0), false, 'windowMs <= 0 is fail-open false')
  assert.equal(tracker.isActive(now + 5_000, -500), false, 'negative windowMs is fail-open false')
  // Clock jumped backwards -> strictly fail-open
  assert.equal(tracker.isActive(now - 1_000), false, 'backwards clock jump must be fail-open false')
  // Clamped at 120000ms max
  assert.equal(tracker.isActive(now + 119_999, 999_999), true, 'window clamped to 120000ms')
  assert.equal(tracker.isActive(now + 120_000, 999_999), false, 'window capped at 120000ms')

  // isScheduleSession checks origin === 'schedule' or header.origin === 'schedule'
  assert.equal(isScheduleSession({ origin: 'schedule' }), true)
  assert.equal(isScheduleSession({ header: { origin: 'schedule' } }), true)
  assert.equal(isScheduleSession({ header: { origin: 'user' } }), false)
  assert.equal(isScheduleSession(null), false)

  // registerDshEventListeners: passive, fail-open, never throws, never blocks waterfalls
  const listeners = new Map()
  const errors = []
  const fakeCtx = {
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, [])
      listeners.get(name).push(fn)
      return () => {
        const arr = listeners.get(name) || []
        const idx = arr.indexOf(fn)
        if (idx >= 0) arr.splice(idx, 1)
      }
    },
  }
  const probe = createDshContractProbe({ connection: { admit() {} } }, { now: () => now })
  const reg = registerDshEventListeners(fakeCtx, {
    cuaTracker: tracker,
    contractProbe: probe,
    onCuaPrepare() { throw new Error('handler-prepare-boom') },
    onCuaSubmit() { throw new Error('handler-submit-boom') },
    onGoalActivationChanged() { throw new Error('handler-goal-boom') },
    onApprovalRequest() { throw new Error('handler-approval-boom') },
    onUserQuestionsRequest() { throw new Error('handler-uq-boom') },
    onSessionEvent() { throw new Error('handler-session-boom') },
    onError(label, err) { errors.push(label + ':' + err.message) },
  })

  // Emit all 0.4.1 events: none may throw
  assert.doesNotThrow(() => listeners.get('cua/operation-prepare')[0]({ op: 'click' }))
  assert.doesNotThrow(() => listeners.get('cua/operation-submit')[0]({ op: 'click' }))
  assert.doesNotThrow(() => listeners.get('goal/activation-changed')[0]({ active: true }))
  assert.doesNotThrow(() => listeners.get('session/event')[0]({ header: { origin: 'schedule' } }, { type: 'turn/end' }))

  // Waterfall listeners MUST return next() even when handler throws
  const approvalOutcome = listeners.get('approval/request')[0]({ toolName: 'bash' }, () => 'next-approval-result')
  assert.equal(approvalOutcome, 'next-approval-result')
  const uqOutcome = listeners.get('user-questions/request')[0]({ questions: [] }, () => 'next-uq-result')
  assert.equal(uqOutcome, 'next-uq-result')

  // Direct createPassiveWaterfallListener test
  const wf = createPassiveWaterfallListener(() => { throw new Error('sync-boom') })
  assert.equal(wf({}, () => 'forwarded'), 'forwarded')

  const snap = probe.snapshot()
  assert.equal(snap.counters.cuaOps, 2)
  assert.equal(snap.counters.goalChanges, 1)
  assert.equal(snap.counters.scheduleEvents, 1)
  assert.equal(errors.length, 6)

  reg.dispose()
  assert.equal(listeners.get('cua/operation-prepare').length, 0)
  assert.equal(listeners.get('cua/operation-submit').length, 0)
  assert.equal(listeners.get('goal/activation-changed').length, 0)
})

// ── 3. gating-policy.js ─────────────────────────────────────────────────────
test('gating-policy: shouldDeferForCua defers success/idle only; urgent kinds break through', () => {
  assert.equal(shouldDeferForCua({ kind: 'success', cuaActive: true, cuaQuietWindowMs: 15000 }), true)
  assert.equal(shouldDeferForCua({ kind: 'idle', cuaActive: true, cuaQuietWindowMs: 15000 }), true)
  // NEVER defer urgent alerts
  assert.equal(shouldDeferForCua({ kind: 'approval', cuaActive: true, cuaQuietWindowMs: 15000 }), false)
  assert.equal(shouldDeferForCua({ kind: 'needs-input', cuaActive: true, cuaQuietWindowMs: 15000 }), false)
  assert.equal(shouldDeferForCua({ kind: 'error', cuaActive: true, cuaQuietWindowMs: 15000 }), false)
  // Inactive or window disabled -> false
  assert.equal(shouldDeferForCua({ kind: 'success', cuaActive: false, cuaQuietWindowMs: 15000 }), false)
  assert.equal(shouldDeferForCua({ kind: 'success', cuaActive: true, cuaQuietWindowMs: 0 }), false)
  assert.equal(shouldDeferForCua({ kind: 'idle', cuaActive: true, cuaQuietWindowMs: -1 }), false)
})

test('gating-policy: shouldNotifySchedule respects errors-only / all / silent', () => {
  // Non-schedule always allowed
  assert.equal(shouldNotifySchedule({ isSchedule: false, scheduleNotifyMode: 'silent', kind: 'success' }), true)
  // 'all' allows everything
  for (const kind of ['success', 'idle', 'error', 'approval', 'needs-input']) {
    assert.equal(shouldNotifySchedule({ isSchedule: true, scheduleNotifyMode: 'all', kind }), true)
  }
  // 'errors-only' allows error/approval/needs-input, suppresses success/idle
  assert.equal(shouldNotifySchedule({ isSchedule: true, scheduleNotifyMode: 'errors-only', kind: 'error' }), true)
  assert.equal(shouldNotifySchedule({ isSchedule: true, scheduleNotifyMode: 'errors-only', kind: 'approval' }), true)
  assert.equal(shouldNotifySchedule({ isSchedule: true, scheduleNotifyMode: 'errors-only', kind: 'needs-input' }), true)
  assert.equal(shouldNotifySchedule({ isSchedule: true, scheduleNotifyMode: 'errors-only', kind: 'success' }), false)
  assert.equal(shouldNotifySchedule({ isSchedule: true, scheduleNotifyMode: 'errors-only', kind: 'idle' }), false)
  // 'silent' suppresses success/error/idle, never hides explicit approval/needs-input
  assert.equal(shouldNotifySchedule({ isSchedule: true, scheduleNotifyMode: 'silent', kind: 'success' }), false)
  assert.equal(shouldNotifySchedule({ isSchedule: true, scheduleNotifyMode: 'silent', kind: 'error' }), false)
  assert.equal(shouldNotifySchedule({ isSchedule: true, scheduleNotifyMode: 'silent', kind: 'idle' }), false)
  assert.equal(shouldNotifySchedule({ isSchedule: true, scheduleNotifyMode: 'silent', kind: 'approval' }), true)
  assert.equal(shouldNotifySchedule({ isSchedule: true, scheduleNotifyMode: 'silent', kind: 'needs-input' }), true)
})

test('gating-policy: aggregateMultiClientFocus handles fresh, stale, future, and sessionId matching', () => {
  const now = 100_000
  const map = new Map([
    ['desktop', { focused: false, viewingSessionId: 's1', at: now - 1000 }],
    ['tailcat-web', { focused: true, viewingSessionId: 's1', at: now - 500 }],
  ])
  const r1 = aggregateMultiClientFocus(map, now, { freshMs: 60_000, sessionId: 's1' })
  assert.equal(r1.focused, true)
  assert.equal(r1.away, false)
  assert.equal(r1.freshCount, 2)

  // Different sessionId -> focused=false for s2, though user is not away
  const rOther = aggregateMultiClientFocus(map, now, { freshMs: 60_000, sessionId: 's2' })
  assert.equal(rOther.focused, false)
  assert.equal(rOther.away, false)

  // Stale & clock-skewed future entries discarded
  const staleMap = new Map([
    ['stale', { focused: true, viewingSessionId: 's1', at: now - 120_000 }],
    ['future', { focused: true, viewingSessionId: 's1', at: now + 5_000 }],
  ])
  const rStale = aggregateMultiClientFocus(staleMap, now, { freshMs: 60_000, sessionId: 's1' })
  assert.equal(rStale.focused, false)
  assert.equal(rStale.away, true)
  assert.equal(rStale.freshCount, 0)
  assert.equal(rStale.fallbackToLegacy, true)
})

// ── 4. routes/presence.js multi-client focus isolation ──────────────────────
test('routes/presence: multi-client focus isolation, cap at 8 clients, and backward compatibility', async () => {
  const routes = new Map()
  const focusClients = new Map()
  const h = {
    FOCUS_PATH: '/api/dsh-notify/focus',
    STATE_PATH: '/api/dsh-notify/state',
    SNOOZE_PATH: '/api/dsh-notify/snooze',
    IDLE_PATH: '/api/dsh-notify/idle',
    WEB_EVENTS_PATH: '/api/dsh-notify/web-events',
    NAVIGATE_PATH: '/api/dsh-notify/navigate',
    SESSION_ID_RE: /^[a-zA-Z0-9_-]{1,64}$/,
    focusState: { away: false, sessionId: undefined, at: 0, atMono: 0 },
    focusClients,
    suppressedApprovals: new Map(),
    pendingApprovals: new Map(),
    pendingNavigation: { sessionId: '', at: 0 },
    webEventQueue: { since: () => ({ latestSeq: 0, events: [] }) },
    readJsonBody(req) {
      return new Promise((resolve) => {
        let text = ''
        req.on('data', (c) => { text += String(c) })
        req.on('end', () => resolve({ ok: true, text }))
      })
    },
  }
  registerPresenceRoutes({
    h,
    guarded(spec) { routes.set(spec.path, spec.handler) },
    safeJsonParse: (t) => JSON.parse(t),
    configPost: async (fn) => fn(),
    sendInternalError() {},
    hasLiveBackground: async () => false,
  })

  const postFocus = (body) => new Promise((resolve) => {
    const req = new EventEmitter()
    req.method = 'POST'
    let out = ''
    const res = {
      statusCode: 200,
      setHeader() {},
      end(chunk) { if (chunk) out += String(chunk); resolve({ status: this.statusCode, body: out }) },
    }
    routes.get('/api/dsh-notify/focus')(req, res)
    req.emit('data', JSON.stringify(body))
    req.emit('end')
  })

  // Backward-compatible without clientId -> uses 'default'
  let res = await postFocus({ away: false, sessionId: 'sess_1' })
  assert.equal(res.status, 200)
  assert.equal(h.focusState.away, false)
  assert.equal(h.focusState.focused, true)
  assert.equal(h.focusState.sessionId, 'sess_1')
  assert.ok(focusClients.has('default'))

  // Clear default before multi-client isolation check
  focusClients.clear()

  // Client A (desktop) unfocused + Client B (remote Web) focused -> focused=true, away=false
  await postFocus({ clientId: 'desktop-win', away: true, sessionId: 'sess_1' })
  assert.equal(h.focusState.away, true)
  assert.equal(h.focusState.focused, false)

  await postFocus({ clientId: 'tailcat-web', away: false, sessionId: 'sess_1' })
  assert.equal(h.focusState.focused, true)
  assert.equal(h.focusState.away, false)

  // Client A re-posts unfocused -> must NOT overwrite Client B's focused state
  await postFocus({ clientId: 'desktop-win', away: true, sessionId: 'sess_1' })
  assert.equal(h.focusState.focused, true)
  assert.equal(h.focusState.away, false)

  // Both unfocused -> away=true
  await postFocus({ clientId: 'tailcat-web', away: true, sessionId: 'sess_1' })
  assert.equal(h.focusState.focused, false)
  assert.equal(h.focusState.away, true)

  // Cap at 8 tracked clients
  focusClients.clear()
  for (let i = 1; i <= 12; i++) {
    await postFocus({ clientId: 'client-' + i, away: true, sessionId: 'sess_1' })
  }
  assert.equal(focusClients.size, 8, 'tracked clients must be capped at 8')
  assert.equal(h.focusState.clientCount, 8)
})

// ── 5. health.js report & codec classification ──────────────────────────────
test('health: buildDiagnosticReport includes [DSH Host Contract], scrubs hostile secrets/paths, and classifies ogg/opus failure', () => {
  const probe = createDshContractProbe({
    webServer: {},
    connection: { admit() {} },
    sessions: {},
    commands: {},
  }, { now: () => 1_767_225_600_000 })
  probe.recordEvent('cua/operation-submit')
  probe.recordCuaDeferral()

  const report = buildDiagnosticReport({
    health: { level: 'ok', code: 'ok', title: 'OK', hint: '', actions: [] },
    pluginVersion: '0.8.0',
    platform: 'win32',
    nodeVersion: process.version,
    dshContract: {
      ...probe.snapshot(),
      hostilePath: 'C:\\Users\\SecretUser\\Desktop\\keys.txt',
      hostileIp: '100.64.88.99',
      hostileSecret: 'SUPER_SECRET_TOKEN_XYZ',
    },
    sensitiveValues: ['SUPER_SECRET_TOKEN_XYZ'],
  }, 'en')

  assert.ok(report.includes('[DSH Host Contract]'), 'report must include [DSH Host Contract]')
  assert.ok(report.includes('authMode: webserver'))
  assert.ok(report.includes('cuaOps=1'))
  assert.ok(report.includes('cuaDeferred=1'))
  assert.ok(!report.includes('SecretUser'), 'hostile path must not appear')
  assert.ok(!report.includes('100.64.88.99'), 'hostile IP must not appear')
  assert.ok(!report.includes('SUPER_SECRET_TOKEN_XYZ'), 'hostile secret must not appear')

  // classifyAudioPlaybackFailure
  const c1 = classifyAudioPlaybackFailure('play-file: UNSUPPORTED_CODEC_OR_DECODE_FAILED: MediaFailed: alert.ogg')
  assert.ok(c1)
  assert.equal(c1.code, 'UNSUPPORTED_CODEC_OR_DECODE_FAILED')
  assert.equal(c1.guidanceKey, 'host.codec.oggOpusHint')

  const c2 = classifyAudioPlaybackFailure({ stderr: 'MediaFailed decode error', ext: '.opus', platform: 'win32' })
  assert.ok(c2)
  assert.equal(c2.code, 'UNSUPPORTED_CODEC_OR_DECODE_FAILED')
  assert.equal(c2.guidanceKey, 'host.codec.oggOpusHint')

  assert.equal(classifyAudioPlaybackFailure('generic unrelated error'), null)
  assert.equal(classifyAudioPlaybackFailure(null), null)

  // Verify new i18n keys resolve across all 6 languages
  for (const key of ['host.schedule.prefix', 'host.codec.oggOpusHint', 'host.cua.deferredNote']) {
    for (const loc of LOCALES) {
      assert.ok(typeof STRINGS[loc][key] === 'string' && STRINGS[loc][key].trim().length > 0, loc + ' missing ' + key)
      assert.notEqual(th(loc, key), key)
    }
  }
})
