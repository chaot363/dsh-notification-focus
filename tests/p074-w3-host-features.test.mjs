// 0.7.4 Wave 3 Host Product Differentiators test suite
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  DEFAULT_STATE,
  MUTED_WORKSPACES_MAX,
  validateState,
  mergeDefaults,
  exportConfigSnapshot,
  parseImportedConfig,
} from '../state-store.js'
import {
  isQuietNow,
  normalizeWorkspacePath,
  isWorkspaceMuted,
} from '../gating-policy.js'
import { buildDiagnosticReport } from '../health.js'
import { LOCALES, STRINGS, th } from '../i18n.js'
import * as hostMod from '../index.js'

function makeCtx({ sessions } = {}) {
  const routes = new Map()
  const listeners = new Map()
  const disposers = []
  const approvalCalls = []
  const ctx = {
    sessions: sessions || new Map(),
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {
        const arr = listeners.get(event)
        if (arr) {
          const i = arr.indexOf(fn)
          if (i >= 0) arr.splice(i, 1)
        }
      }
    },
    emit(event, ...args) {
      for (const fn of [...(listeners.get(event) || [])]) fn(...args)
    },
    effect(fn) {
      const d = fn()
      if (typeof d === 'function') disposers.push(d)
      return () => {}
    },
    logger: { warn() {}, error() {}, info() {}, debug() {} },
    webServer: {
      register(spec) {
        routes.set(spec.path, spec.handler)
        return () => routes.delete(spec.path)
      },
    },
    connection: { requestRejection: () => undefined },
    waterfall: async (_name, _payload, next) => (next ? next() : []),
    approval: {
      decide(...args) { approvalCalls.push(['decide', ...args]) },
      request(...args) { approvalCalls.push(['request', ...args]) },
    },
    inject() {},
  }
  const dispose = () => {
    while (disposers.length) {
      try { disposers.pop()() } catch { /* ignore */ }
    }
  }
  return { ctx, routes, dispose, approvalCalls }
}

function callRoute(routes, pathName, method, bodyObj) {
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
        resolve({ status: this.statusCode, body: out, json: () => (out ? JSON.parse(out) : null) })
      },
    }
    try {
      Promise.resolve(handler(req, res)).catch(reject)
    } catch (e) {
      reject(e)
      return
    }
    if (bodyObj !== undefined) {
      const raw = typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj)
      req.emit('data', Buffer.from(raw, 'utf8'))
    }
    req.emit('end')
  })
}

function makeSpawnTracker() {
  const calls = []
  const spawnFn = (cmd, args, opts) => {
    calls.push({ cmd, args: [...(args || [])], opts: opts || {} })
    const child = new EventEmitter()
    child.unref = () => {}
    child.kill = () => {}
    queueMicrotask(() => child.emit('exit', 0))
    return child
  }
  return { calls, spawnFn }
}

// ============================================================================
// 1. state-store.js: new W3 settings + export/import privacy
// ============================================================================

test('state-store: repeatPendingSec / escalatePendingToWebhook / mutedWorkspaces / quietDays defaults & validation', () => {
  assert.equal(DEFAULT_STATE.repeatPendingSec, 0)
  assert.equal(DEFAULT_STATE.escalatePendingToWebhook, false)
  assert.deepEqual(DEFAULT_STATE.mutedWorkspaces, [])
  assert.deepEqual(DEFAULT_STATE.quietDays, [])
  assert.equal(MUTED_WORKSPACES_MAX, 50)

  // repeatPendingSec clamping and rejection of non-numbers
  assert.equal(validateState({ repeatPendingSec: 0 }).repeatPendingSec, 0)
  assert.equal(validateState({ repeatPendingSec: -10 }).repeatPendingSec, 0)
  assert.equal(validateState({ repeatPendingSec: 0.4 }).repeatPendingSec, 0)
  assert.equal(validateState({ repeatPendingSec: 5 }).repeatPendingSec, 30)
  assert.equal(validateState({ repeatPendingSec: 120.6 }).repeatPendingSec, 121)
  assert.equal(validateState({ repeatPendingSec: 9999 }).repeatPendingSec, 1800)
  assert.equal('repeatPendingSec' in validateState({ repeatPendingSec: Number.NaN }), false)
  assert.equal('repeatPendingSec' in validateState({ repeatPendingSec: '60' }), false)
  assert.equal('repeatPendingSec' in validateState({ repeatPendingSec: true }), false)

  // escalatePendingToWebhook boolean only
  assert.equal(validateState({ escalatePendingToWebhook: true }).escalatePendingToWebhook, true)
  assert.equal('escalatePendingToWebhook' in validateState({ escalatePendingToWebhook: 'yes' }), false)

  // quietDays validation, dedupe, sort
  assert.deepEqual(
    validateState({ quietDays: [5, 1, 5, -1, 7, 2.5, '3', 0, 6] }).quietDays,
    [0, 1, 5, 6],
  )

  // mutedWorkspaces normalization, dedupe, bare root preservation, 260-char & 50-item cap
  const winValidated = validateState({
    mutedWorkspaces: [
      '  C:\\Users\\Alice\\Repo\\  ',
      'c:/users/alice/repo',
      'C:\\',
      '/',
      '',
      '   ',
      'x'.repeat(261),
      'bad\x00path',
      '/work/sub///',
    ],
  }, Date.now(), 'win32')
  assert.deepEqual(winValidated.mutedWorkspaces, [
    'C:/Users/Alice/Repo',
    'C:/',
    '/',
    '/work/sub',
  ])

  const linuxValidated = validateState({
    mutedWorkspaces: ['/Work/App/', '/work/app'],
  }, Date.now(), 'linux')
  assert.deepEqual(linuxValidated.mutedWorkspaces, ['/Work/App', '/work/app'])

  const overCap = Array.from({ length: 70 }, (_, i) => `/repo/${i}`)
  const capped = validateState({ mutedWorkspaces: overCap }, Date.now(), 'linux')
  assert.equal(capped.mutedWorkspaces.length, 50)

  const merged = mergeDefaults({})
  assert.equal(merged.repeatPendingSec, 0)
  assert.equal(merged.escalatePendingToWebhook, false)
  assert.deepEqual(merged.mutedWorkspaces, [])
  assert.deepEqual(merged.quietDays, [])
})

test('state-store: exportConfigSnapshot & parseImportedConfig keep non-sensitive W3 keys and strip mutedWorkspaces', () => {
  const exported = exportConfigSnapshot({
    repeatPendingSec: 90,
    escalatePendingToWebhook: true,
    quietDays: [0, 6],
    mutedWorkspaces: ['C:/Users/SecretName/project'],
    webhookUrl: 'https://example.com/hook',
    webhookEnabled: true,
    webhookSecret: 'top-secret',
  })
  assert.equal(exported.settings.repeatPendingSec, 90)
  assert.equal(exported.settings.escalatePendingToWebhook, true)
  assert.deepEqual(exported.settings.quietDays, [0, 6])
  assert.equal('mutedWorkspaces' in exported.settings, false)
  assert.equal('webhookUrl' in exported.settings, false)
  assert.equal('webhookEnabled' in exported.settings, false)
  assert.equal('webhookSecret' in exported.settings, false)

  const imported = parseImportedConfig({
    schema: 'dsh-notification-config',
    settings: {
      repeatPendingSec: 120,
      escalatePendingToWebhook: true,
      quietDays: [1, 2, 3, 4, 5],
      mutedWorkspaces: ['/Users/attacker/private'],
      webhookUrl: 'https://evil.example/steal',
    },
  })
  assert.equal(imported.ok, true)
  assert.equal(imported.settings.repeatPendingSec, 120)
  assert.equal(imported.settings.escalatePendingToWebhook, true)
  assert.deepEqual(imported.settings.quietDays, [1, 2, 3, 4, 5])
  assert.equal('mutedWorkspaces' in imported.settings, false)
  assert.ok(imported.ignoredKeys.includes('mutedWorkspaces'))
  assert.equal('webhookUrl' in imported.settings, false)
})

// ============================================================================
// 2. gating-policy.js: weekday quiet schedule & workspace mute
// ============================================================================

test('gating-policy: isQuietNow respects quietDays for same-day and midnight-crossing windows', () => {
  // 2026-12-28 is Monday (day 1), 2026-12-29 is Tuesday (day 2), 2026-12-25 is Friday (day 5), 2026-12-26 is Saturday (day 6)
  const mon10 = new Date(2026, 11, 28, 10, 0, 0)
  const tue10 = new Date(2026, 11, 29, 10, 0, 0)
  const mon18 = new Date(2026, 11, 28, 18, 0, 0)
  // Empty array = every day
  assert.equal(isQuietNow(mon10, '09:00', '17:00', []), true)
  assert.equal(isQuietNow(tue10, '09:00', '17:00', []), true)
  // Same-day weekday filter [1, 3, 5]
  assert.equal(isQuietNow(mon10, '09:00', '17:00', [1, 3, 5]), true)
  assert.equal(isQuietNow(tue10, '09:00', '17:00', [1, 3, 5]), false)
  assert.equal(isQuietNow(mon18, '09:00', '17:00', [1, 3, 5]), false)

  // Midnight-crossing 22:00-07:00 anchored to start day [5] (Friday night -> Saturday morning)
  const fri02 = new Date(2026, 11, 25, 2, 0, 0)  // Fri 02:00 -> prev day Thu (4)
  const fri23 = new Date(2026, 11, 25, 23, 0, 0) // Fri 23:00 -> day Fri (5)
  const sat02 = new Date(2026, 11, 26, 2, 0, 0)  // Sat 02:00 -> prev day Fri (5)
  const sat23 = new Date(2026, 11, 26, 23, 0, 0) // Sat 23:00 -> day Sat (6)
  assert.equal(isQuietNow(fri02, '22:00', '07:00', [5]), false)
  assert.equal(isQuietNow(fri23, '22:00', '07:00', [5]), true)
  assert.equal(isQuietNow(sat02, '22:00', '07:00', [5]), true)
  assert.equal(isQuietNow(sat23, '22:00', '07:00', [5]), false)
  // Empty quietDays keeps midnight-crossing active every day
  assert.equal(isQuietNow(sat23, '22:00', '07:00', []), true)
})

test('gating-policy: normalizeWorkspacePath & isWorkspaceMuted exact, nested, win32 case-insensitive, non-prefix sibling', () => {
  assert.equal(normalizeWorkspacePath('  C:\\Users\\Dev\\App\\  ', 'win32'), 'c:/users/dev/app')
  assert.equal(normalizeWorkspacePath('C:\\', 'win32'), 'c:/')
  assert.equal(normalizeWorkspacePath('/', 'linux'), '/')
  assert.equal(normalizeWorkspacePath('x'.repeat(261), 'linux'), '')
  assert.equal(normalizeWorkspacePath('', 'linux'), '')

  // Exact + nested match
  assert.equal(isWorkspaceMuted('/work/app', ['/work/app'], 'linux'), true)
  assert.equal(isWorkspaceMuted('/work/app/packages/core', ['/work/app/'], 'linux'), true)
  // Sibling prefix must NOT match
  assert.equal(isWorkspaceMuted('/work/app2', ['/work/app'], 'linux'), false)
  assert.equal(isWorkspaceMuted('/work/app-other/src', ['/work/app'], 'linux'), false)
  // Win32 case-insensitive + slash normalization
  assert.equal(isWorkspaceMuted('C:\\Users\\Alice\\Repo\\Sub', ['c:/users/alice/repo'], 'win32'), true)
  assert.equal(isWorkspaceMuted('C:\\Users\\Alice\\Repo2', ['c:/users/alice/repo'], 'win32'), false)
  // Root match
  assert.equal(isWorkspaceMuted('C:\\anything\\here', ['C:/'], 'win32'), true)
  assert.equal(isWorkspaceMuted('/anything/here', ['/'], 'linux'), true)
})

// ============================================================================
// 3. routes.js: per-type POST /test, TTS POST /preview, /config, /status
// ============================================================================

test('routes: POST /test supports all 5 kinds, rejects invalid kind 400, and approval demo has zero tokens/ctx.approval calls', async () => {
  const fx = makeCtx()
  const delivered = []
  const macosHook = {
    detectMacosEnv: () => ({ available: true, backend: 'osascript', audioBackend: 'afplay', ttsBackend: 'say', pickerBackend: 'osascript', dndSource: 'focus-db', headless: false }),
    deliverMacosNotification: async (req) => { delivered.push(req); return { ok: true, backend: 'osascript', code: 0 } },
  }
  try {
    hostMod.apply(fx.ctx, { platform: 'darwin', macosNotify: macosHook })
    await hostMod.__test.waitForStartupForTest()

    // Empty body defaults to 'success'
    const rDefault = await callRoute(fx.routes, '/api/dsh-notify/test', 'POST')
    assert.equal(rDefault.status, 200)
    assert.equal(rDefault.json().kind, 'success')

    // 'completed' alias -> 'success'
    const rAlias = await callRoute(fx.routes, '/api/dsh-notify/test', 'POST', { kind: 'completed' })
    assert.equal(rAlias.status, 200)
    assert.equal(rAlias.json().kind, 'success')

    // All other kinds
    for (const kind of ['approval', 'needs-input', 'error', 'idle']) {
      const r = await callRoute(fx.routes, '/api/dsh-notify/test', 'POST', { kind })
      assert.equal(r.status, 200)
      assert.equal(r.json().kind, kind)
    }

    // Security invariant: approval demo must NOT create pendingApprovals, tokens, actions, or ctx.approval calls
    assert.equal(fx.approvalCalls.length, 0)
    assert.equal(hostMod.__test.pendingApprovals.size, 0)
    const approvalNotice = delivered.find((d) => String(d.title || '').includes('审批') || String(d.title || '').includes('Approval'))
    assert.ok(approvalNotice, 'approval demo notice should be delivered')
    assert.equal(Boolean(approvalNotice.actionsXml), false)

    // Invalid kind -> 400
    const rBad = await callRoute(fx.routes, '/api/dsh-notify/test', 'POST', { kind: 'not-a-kind' })
    assert.equal(rBad.status, 400)
    assert.deepEqual(rBad.json(), { ok: false, error: 'invalid-kind' })
  } finally {
    fx.dispose()
  }
})

test('routes: POST /preview mode=tts across WinRT, macOS, Linux, Web + invalid voice 400 + volume 0 skip', async () => {
  // 1) WinRT with NO_TOAST=1 and no spawn hook -> skipped: 'no-toast'
  {
    const fx = makeCtx()
    try {
      hostMod.apply(fx.ctx, { platform: 'win32', channel: 'winrt' })
      await hostMod.__test.waitForStartupForTest()
      const r = await callRoute(fx.routes, '/api/dsh-notify/preview', 'POST', { mode: 'tts' })
      assert.equal(r.status, 200)
      assert.deepEqual(r.json(), { ok: true, mode: 'tts', played: false, skipped: 'no-toast' })

      // Invalid voice -> 400
      const rBad = await callRoute(fx.routes, '/api/dsh-notify/preview', 'POST', { mode: 'tts', voice: '-bad;cmd' })
      assert.equal(rBad.status, 400)
      assert.deepEqual(rBad.json(), { ok: false, error: 'invalid-voice' })
    } finally {
      fx.dispose()
    }
  }

  // 2) WinRT with spawn hook -> spawns speak.ps1 with sample text, voice, rate; volume=0 skips
  {
    const fx = makeCtx()
    const tracker = makeSpawnTracker()
    try {
      hostMod.apply(fx.ctx, { platform: 'win32', channel: 'winrt', spawn: tracker.spawnFn })
      await hostMod.__test.waitForStartupForTest()
      const r = await callRoute(fx.routes, '/api/dsh-notify/preview', 'POST', { mode: 'tts', voice: 'Microsoft Huihui', rate: 1.5 })
      assert.equal(r.status, 200)
      assert.equal(r.json().mode, 'tts')
      assert.equal(r.json().played, true)
      const speakCall = tracker.calls.find((c) => c.args.some((a) => String(a).includes('speak.ps1')))
      assert.ok(speakCall, 'should spawn speak.ps1')
      assert.equal(speakCall.opts.env.DSH_NOTIFICATION_TTS_VOICE, 'Microsoft Huihui')
      assert.ok(speakCall.opts.env.DSH_NOTIFICATION_TTS_TEXT.length > 0)

      // Volume 0 skips cleanly
      await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { soundVolume: 0 })
      const rZero = await callRoute(fx.routes, '/api/dsh-notify/preview', 'POST', { mode: 'tts' })
      assert.equal(rZero.status, 200)
      assert.deepEqual(rZero.json(), { ok: true, mode: 'tts', played: false, skipped: 'volume-zero' })
      // Restore non-zero volume so persisted state does not leak into macOS/Linux/Web sub-cases
      await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', { soundVolume: 100 })
    } finally {
      fx.dispose()
    }
  }

  // 3) macOS native
  {
    const fx = makeCtx()
    const speakCalls = []
    const macosHook = {
      detectMacosEnv: () => ({ available: true, backend: 'osascript', audioBackend: 'afplay', ttsBackend: 'say', pickerBackend: 'osascript', dndSource: 'focus-db', headless: false }),
      deliverMacosNotification: async () => ({ ok: true, backend: 'osascript', code: 0 }),
      speakMacosText: async (req) => { speakCalls.push(req); return { ok: true, backend: 'say', code: 0 } },
    }
    try {
      hostMod.apply(fx.ctx, { platform: 'darwin', macosNotify: macosHook })
      await hostMod.__test.waitForStartupForTest()
      const r = await callRoute(fx.routes, '/api/dsh-notify/preview', 'POST', { mode: 'tts', voice: 'Samantha', rate: 1.25 })
      assert.equal(r.status, 200)
      assert.equal(r.json().played, true)
      assert.equal(speakCalls.length, 1)
      assert.equal(speakCalls[0].voice, 'Samantha')
      assert.equal(speakCalls[0].ttsRate, 1.25)
    } finally {
      fx.dispose()
    }
  }

  // 4) Linux native
  {
    const fx = makeCtx()
    const speakCalls = []
    const linuxHook = {
      detectLinuxEnv: () => ({ hasSessionBus: true, backend: 'notify-send', audioBackend: 'paplay', dndSource: 'portal', desktop: 'GNOME', ttsBackend: 'spd-say', pickerBackend: 'zenity', hasDisplay: true }),
      deliverLinuxNotification: async () => ({ ok: true, backend: 'notify-send', code: 0 }),
      speakLinuxText: async (req) => { speakCalls.push(req); return { ok: true, backend: 'spd-say', code: 0 } },
    }
    try {
      hostMod.apply(fx.ctx, { platform: 'linux', linuxNotify: linuxHook })
      await hostMod.__test.waitForStartupForTest()
      const r = await callRoute(fx.routes, '/api/dsh-notify/preview', 'POST', { mode: 'tts', voice: 'en', rate: 0.75 })
      assert.equal(r.status, 200)
      assert.equal(r.json().played, true)
      assert.equal(speakCalls.length, 1)
      assert.equal(speakCalls[0].voice, 'en')
      assert.equal(speakCalls[0].ttsRate, 0.75)
    } finally {
      fx.dispose()
    }
  }

  // 5) Web / unsupported channel
  {
    const fx = makeCtx()
    try {
      hostMod.apply(fx.ctx, { platform: 'linux', channel: 'web' })
      await hostMod.__test.waitForStartupForTest()
      const r = await callRoute(fx.routes, '/api/dsh-notify/preview', 'POST', { mode: 'tts' })
      assert.equal(r.status, 200)
      assert.deepEqual(r.json(), { ok: true, mode: 'tts', played: false, skipped: 'unsupported-platform' })
    } finally {
      fx.dispose()
    }
  }
})

test('routes: GET/POST /config persists all 4 W3 keys and GET /status exposes non-sensitive webhookTelemetry', async () => {
  const fx = makeCtx()
  try {
    hostMod.apply(fx.ctx, { platform: 'linux', channel: 'web' })
    await hostMod.__test.waitForStartupForTest()

    const rPost = await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', {
      repeatPendingSec: 45,
      escalatePendingToWebhook: true,
      mutedWorkspaces: ['/home/dev/secret-proj/'],
      quietDays: [6, 0],
    })
    assert.equal(rPost.status, 200)
    const cfg = rPost.json()
    assert.equal(cfg.repeatPendingSec, 45)
    assert.equal(cfg.escalatePendingToWebhook, true)
    assert.deepEqual(cfg.mutedWorkspaces, ['/home/dev/secret-proj'])
    assert.deepEqual(cfg.quietDays, [0, 6])

    const rGet = await callRoute(fx.routes, '/api/dsh-notify/config', 'GET')
    assert.equal(rGet.status, 200)
    assert.equal(rGet.json().repeatPendingSec, 45)
    assert.deepEqual(rGet.json().quietDays, [0, 6])

    const rStatus = await callRoute(fx.routes, '/api/dsh-notify/status', 'GET')
    assert.equal(rStatus.status, 200)
    const st = rStatus.json()
    assert.ok(st.webhookTelemetry && typeof st.webhookTelemetry === 'object')
    for (const k of ['sent', 'failed', 'dropped', 'retried', 'lastOk', 'lastStatus', 'lastReason', 'lastAt']) {
      assert.ok(k in st.webhookTelemetry, 'missing webhookTelemetry.' + k)
    }
    const rawTelemetry = JSON.stringify(st.webhookTelemetry)
    assert.equal(rawTelemetry.includes('http'), false)
  } finally {
    fx.dispose()
  }
})

// ============================================================================
// 4. index.js: pending repeat nudge, cap 3, auto-cancel, single away escalation
// ============================================================================

test('index: pending repeat nudge caps at 3, sends single away webhook escalation on #1, and auto-cancels on approval/decided or focus return', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const fx = makeCtx()
  const delivered = []
  const webhookRequests = []
  const macosHook = {
    detectMacosEnv: () => ({ available: true, backend: 'osascript', audioBackend: 'afplay', ttsBackend: 'say', pickerBackend: 'osascript', dndSource: 'focus-db', headless: false }),
    deliverMacosNotification: async (req) => { delivered.push(req); return { ok: true, backend: 'osascript', code: 0 } },
  }
  const webhookFetch = async (url, init) => {
    webhookRequests.push({ url, body: init?.body })
    return { ok: true, status: 200, text: async () => 'ok' }
  }
  try {
    hostMod.apply(fx.ctx, {
      platform: 'darwin',
      macosNotify: macosHook,
      webhookFetch,
      allowLoopbackWebhook: true,
    })
    await hostMod.__test.waitForStartupForTest()

    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', {
      approvalGraceMs: 0,
      repeatPendingSec: 30,
      escalatePendingToWebhook: true,
      webhookEnabled: true,
      webhookUrl: 'https://example.com/w3-hook',
      webhookTrigger: 'away',
    })
    await callRoute(fx.routes, '/api/dsh-notify/focus', 'POST', { away: true, sessionId: 'sid-rep' })

    const flushMicrotasks = async (n = 8) => {
      for (let i = 0; i < n; i++) await Promise.resolve()
    }

    // Trigger approval/asked
    fx.ctx.emit('session/event', { id: 'sid-rep', cwd: '/work/active', header: { title: 'Demo' } }, {
      type: 'approval/asked',
      data: { id: 'asked-1', callId: 'call-1', toolName: 'bash', reason: 'run script' },
    })
    await flushMicrotasks()
    assert.equal(delivered.length, 1, 'initial approval notice delivered')
    const initialWebhookCount = webhookRequests.length
    assert.equal(initialWebhookCount, 1, 'initial away approval triggers 1 normal webhook')

    // Tick 1 (30s): repeat #1 + single away webhook escalation
    t.mock.timers.tick(30_000)
    await flushMicrotasks()
    assert.equal(delivered.length, 2, 'repeat #1 delivered')
    assert.ok(delivered[1].body.includes('1/3'), 'repeat #1 should include 1/3 hint')
    assert.equal(webhookRequests.length, initialWebhookCount + 1, 'single webhook escalation on repeat #1')
    assert.equal(fx.approvalCalls.length, 0, 'never call ctx.approval.* on repeats')

    // Tick 2 (30s): repeat #2, NO extra webhook escalation
    t.mock.timers.tick(30_000)
    await flushMicrotasks()
    assert.equal(delivered.length, 3, 'repeat #2 delivered')
    assert.ok(delivered[2].body.includes('2/3'))
    assert.equal(webhookRequests.length, initialWebhookCount + 1, 'no second webhook escalation on repeat #2')

    // Tick 3 (30s): repeat #3 (cap reached), NO extra webhook escalation
    t.mock.timers.tick(30_000)
    await flushMicrotasks()
    assert.equal(delivered.length, 4, 'repeat #3 delivered')
    assert.ok(delivered[3].body.includes('3/3'))
    assert.equal(webhookRequests.length, initialWebhookCount + 1, 'no third webhook escalation on repeat #3')

    // Tick 4 (30s): capped at 3, no repeat #4
    t.mock.timers.tick(30_000)
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(delivered.length, 4, 'capped at 3 repeats')

    // Auto-cancel on approval/decided
    fx.ctx.emit('session/event', { id: 'sid-rep', cwd: '/work/active', header: { title: 'Demo' } }, {
      type: 'approval/asked',
      data: { id: 'asked-2', callId: 'call-2', toolName: 'bash', reason: 'run 2' },
    })
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(delivered.length, 5)
    fx.ctx.emit('session/event', { id: 'sid-rep' }, { type: 'approval/decided', data: { id: 'asked-2', outcome: 'approved' } })
    t.mock.timers.tick(60_000)
    await Promise.resolve()
    assert.equal(delivered.length, 5, 'approval/decided cancels pending repeat')

    // Auto-cancel on focus return
    fx.ctx.emit('session/event', { id: 'sid-rep', cwd: '/work/active', header: { title: 'Demo' } }, {
      type: 'approval/asked',
      data: { id: 'asked-3', callId: 'call-3', toolName: 'bash', reason: 'run 3' },
    })
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(delivered.length, 6)
    await callRoute(fx.routes, '/api/dsh-notify/focus', 'POST', { away: false, sessionId: 'sid-rep' })
    t.mock.timers.tick(60_000)
    await Promise.resolve()
    assert.equal(delivered.length, 6, 'focus return cancels pending repeat')
  } finally {
    fx.dispose()
    t.mock.timers.reset()
  }
})

test('index: mutedWorkspaces suppresses notifications for matching session cwd', async () => {
  const sessions = new Map([['sid-muted-ws', { id: 'sid-muted-ws', cwd: '/work/secret-repo/subdir' }]])
  const fx = makeCtx({ sessions })
  const delivered = []
  const macosHook = {
    detectMacosEnv: () => ({ available: true, backend: 'osascript', audioBackend: 'afplay', ttsBackend: 'say', pickerBackend: 'osascript', dndSource: 'focus-db', headless: false }),
    deliverMacosNotification: async (req) => { delivered.push(req); return { ok: true, backend: 'osascript', code: 0 } },
  }
  try {
    hostMod.apply(fx.ctx, { platform: 'darwin', macosNotify: macosHook })
    await hostMod.__test.waitForStartupForTest()
    await callRoute(fx.routes, '/api/dsh-notify/config', 'POST', {
      mutedWorkspaces: ['/work/secret-repo'],
      approvalGraceMs: 0,
    })
    await callRoute(fx.routes, '/api/dsh-notify/focus', 'POST', { away: true })

    fx.ctx.emit('session/event', { id: 'sid-muted-ws', cwd: '/work/secret-repo/subdir', header: { title: 'Muted' } }, {
      type: 'approval/asked',
      data: { id: 'asked-ws', callId: 'call-ws', toolName: 'bash', reason: 'muted' },
    })
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(delivered.length, 0, 'muted workspace suppresses notification')
  } finally {
    fx.dispose()
  }
})

// ============================================================================
// 5. health.js: mutedWorkspaces privacy contract
// ============================================================================

test('health: buildDiagnosticReport exposes only mutedWorkspacesCount and never leaks raw workspace paths', () => {
  const secretPath = '/Users/supersecretuser/private-workspace'
  const report = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: 'OK' },
    platform: 'linux',
    channel: 'linux-freedesktop',
    pluginVersion: '0.7.4',
    nodeVersion: process.version,
    settingsSummary: {
      mutedWorkspacesCount: 2,
      mutedWorkspaces: [secretPath],
    },
    sensitiveValues: [secretPath],
  }, 'en')
  assert.ok(report.includes('mutedWorkspacesCount: 2'))
  assert.equal(report.includes(secretPath), false)
  assert.equal(report.includes('supersecretuser'), false)
})

// ============================================================================
// 6. 6-Language Host i18n key & placeholder symmetry
// ============================================================================

test('i18n: all 6 locales natively include every new W3 host key with identical placeholders', () => {
  const newKeys = [
    'host.pending.repeatHint',
    'host.preview.ttsSample',
    'host.test.kind.approval.title',
    'host.test.kind.approval.body',
    'host.test.kind.needsInput.title',
    'host.test.kind.needsInput.body',
    'host.test.kind.error.title',
    'host.test.kind.error.body',
    'host.test.kind.idle.title',
    'host.test.kind.idle.body',
  ]
  const extractPlaceholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
  const baseKeys = Object.keys(STRINGS.zh).sort()

  for (const locale of LOCALES) {
    assert.ok(STRINGS[locale], 'missing locale pack: ' + locale)
    assert.deepEqual(Object.keys(STRINGS[locale]).sort(), baseKeys, 'key set mismatch for locale: ' + locale)
    for (const k of newKeys) {
      const val = STRINGS[locale][k]
      assert.equal(typeof val, 'string', `${locale}.${k} must be string`)
      assert.ok(val.trim().length > 0, `${locale}.${k} must be non-empty`)
      assert.deepEqual(
        extractPlaceholders(val),
        extractPlaceholders(STRINGS.zh[k]),
        `placeholder mismatch for ${locale}.${k}`,
      )
    }
    const rendered = th(locale, 'host.pending.repeatHint', { n: 2, max: 3 })
    assert.ok(rendered.includes('2') && rendered.includes('3'), `${locale} repeatHint should render n/max`)
  }
})
