// 0.8.0 Wave 1B: Webhook Pro Host Backend tests
// Covers validateWebhookWorkspaces, shouldSendWebhook/evalWebhookDecision workspace filter,
// createWebhookTelemetry byTarget (cap 8) + recentFailures (cap 10, sanitized),
// delivery.js per-target telemetry & workspace filtering, state-store 0.4.1 settings + privacy invariant,
// mergeWebhookTargetsPatch, and macOS Sonoma/Sequoia /open-settings allowlist.

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  MAX_WEBHOOK_TARGET_WORKSPACES,
  validateWebhookWorkspaces,
  validateWebhookTarget,
  redactWebhookTargetForClient,
} from '../webhook-contract.js'
import {
  MAX_WEBHOOK_TARGET_WORKSPACES as REEXPORTED_MAX_WORKSPACES,
  validateWebhookWorkspaces as reexportedValidateWorkspaces,
  shouldSendWebhook,
  evalWebhookDecision,
  createWebhookTelemetry,
  dispatchWebhookTargets,
} from '../webhook.js'
import { createDelivery } from '../delivery.js'
import {
  DEFAULT_STATE,
  CUA_QUIET_WINDOW_MAX_MS,
  SCHEDULE_NOTIFY_MODES,
  validateState,
  mergeDefaults,
  exportConfigSnapshot,
  parseImportedConfig,
} from '../state-store.js'
import { registerRoutes } from '../routes.js'
import { mergeWebhookTargetsPatch } from '../routes/config.js'

// ── 1. validateWebhookWorkspaces ────────────────────────────────────────────

test('validateWebhookWorkspaces: empty/valid/normalize/dedupe/cap/invalid inputs', () => {
  assert.equal(MAX_WEBHOOK_TARGET_WORKSPACES, 16)
  assert.equal(REEXPORTED_MAX_WORKSPACES, 16)
  assert.equal(reexportedValidateWorkspaces, validateWebhookWorkspaces)

  assert.deepEqual(validateWebhookWorkspaces(undefined), { ok: true, workspaces: [], error: '' })
  assert.deepEqual(validateWebhookWorkspaces(null), { ok: true, workspaces: [], error: '' })
  assert.deepEqual(validateWebhookWorkspaces([]), { ok: true, workspaces: [], error: '' })

  // Non-array rejected
  for (const bad of ['C:/repo', 42, true, {}, () => {}]) {
    assert.deepEqual(validateWebhookWorkspaces(bad), { ok: false, workspaces: [], error: 'invalid-type' })
  }

  // Non-string or empty entries rejected
  assert.equal(validateWebhookWorkspaces(['/ok', 123]).ok, false)
  assert.equal(validateWebhookWorkspaces(['/ok', null]).ok, false)
  assert.equal(validateWebhookWorkspaces(['   ']).ok, false)

  // Control characters rejected
  for (const ctrl of ['/repo\nbad', '/repo\u0000bad', '/repo\tbad', 'C:\\repo\u001f']) {
    const res = validateWebhookWorkspaces([ctrl])
    assert.equal(res.ok, false, JSON.stringify(ctrl))
    assert.equal(res.error, 'invalid-characters')
  }

  // Normalization & deduplication (POSIX exact, Windows case-insensitive, root preserved)
  const normRes = validateWebhookWorkspaces([
    '  /home/dev/project///  ',
    '/home/dev/project',
    '/',
    '///',
    'C:\\Users\\Dev\\App\\',
    'c:/users/dev/app',
    'D:\\',
    'd:/',
  ])
  assert.equal(normRes.ok, true)
  assert.deepEqual(normRes.workspaces, ['/home/dev/project', '/', 'C:/Users/Dev/App', 'D:/'])

  // Exact cap of 16 passes; 17 rejected
  const sixteen = Array.from({ length: 16 }, (_, i) => `/ws/project-${i}`)
  assert.equal(validateWebhookWorkspaces(sixteen).ok, true)
  assert.equal(validateWebhookWorkspaces(sixteen).workspaces.length, 16)

  const seventeen = Array.from({ length: 17 }, (_, i) => `/ws/project-${i}`)
  const overCap = validateWebhookWorkspaces(seventeen)
  assert.equal(overCap.ok, false)
  assert.equal(overCap.error, 'too-many-workspaces')
})

test('validateWebhookTarget & redactWebhookTargetForClient preserve workspaces safely', () => {
  const res = validateWebhookTarget({
    id: 'ws_target',
    name: 'Workspace Hook',
    enabled: true,
    url: 'https://hooks.example.com/services/SECRET_PATH_999',
    secret: 'SUPER_SECRET_KEY',
    workspaces: ['C:\\Work\\Alpha\\', 'c:/work/alpha', '/srv/beta/'],
  })
  assert.equal(res.ok, true)
  assert.deepEqual(res.target.workspaces, ['C:/Work/Alpha', '/srv/beta'])

  // Invalid workspaces fails target validation
  assert.equal(validateWebhookTarget({ id: 'bad_ws', workspaces: 'not-array' }).ok, false)
  assert.equal(validateWebhookTarget({ id: 'bad_ws', workspaces: ['/ok\nbad'] }).ok, false)

  // Redaction keeps local-only workspaces while stripping url/secret
  const redacted = redactWebhookTargetForClient(res.target)
  assert.deepEqual(redacted.workspaces, ['C:/Work/Alpha', '/srv/beta'])
  assert.equal(redacted.urlHost, 'hooks.example.com')
  assert.ok(!JSON.stringify(redacted).includes('SECRET_PATH_999'))
  assert.ok(!JSON.stringify(redacted).includes('SUPER_SECRET_KEY'))

  // Mutating redacted workspaces does not mutate target
  redacted.workspaces.push('/mutated')
  assert.deepEqual(res.target.workspaces, ['C:/Work/Alpha', '/srv/beta'])
})

// ── 2. shouldSendWebhook / evalWebhookDecision workspace filtering ──────────

test('shouldSendWebhook & evalWebhookDecision enforce workspace filtering and return reasons', () => {
  const base = {
    enabled: true,
    url: 'https://hooks.example.com/notify',
    trigger: 'always',
    kind: 'success',
    isAway: true,
  }

  // Empty workspaces = all workspaces allowed
  assert.equal(shouldSendWebhook({ ...base, workspaces: [], workspacePath: '' }), true)
  assert.deepEqual(evalWebhookDecision({ ...base, workspaces: [], workspacePath: '/any' }), { send: true, reason: 'ok' })

  // Non-empty workspaces: missing or non-matching workspacePath -> blocked with reason 'workspace'
  const wsList = ['/home/dev/repo-a/', 'C:\\Users\\Alice\\ProjB\\']
  assert.equal(shouldSendWebhook({ ...base, workspaces: wsList, workspacePath: '' }), false)
  assert.deepEqual(evalWebhookDecision({ ...base, workspaces: wsList, workspacePath: '' }), { send: false, reason: 'workspace' })
  assert.equal(shouldSendWebhook({ ...base, workspaces: wsList, workspacePath: '/home/dev/other' }), false)
  assert.deepEqual(evalWebhookDecision({ ...base, workspaces: wsList, workspacePath: '/home/dev/other' }), { send: false, reason: 'workspace' })

  // Matching POSIX path (with trailing slash differences)
  assert.equal(shouldSendWebhook({ ...base, workspaces: wsList, workspacePath: '/home/dev/repo-a' }), true)
  assert.deepEqual(evalWebhookDecision({ ...base, workspaces: wsList, workspacePath: '/home/dev/repo-a///' }), { send: true, reason: 'ok' })

  // Matching Windows path (case-insensitive drive/folder + slash normalization)
  assert.equal(shouldSendWebhook({ ...base, workspaces: wsList, workspacePath: 'c:/users/alice/projb' }), true)
  assert.deepEqual(evalWebhookDecision({ ...base, workspaces: wsList, workspacePath: 'C:\\USERS\\ALICE\\PROJB\\' }), { send: true, reason: 'ok' })

  // Earlier gates preserve their reason codes
  assert.deepEqual(evalWebhookDecision({ ...base, enabled: false, workspaces: wsList }), { send: false, reason: 'disabled' })
  assert.deepEqual(evalWebhookDecision({ ...base, url: '', workspaces: wsList }), { send: false, reason: 'no-url' })
  assert.deepEqual(evalWebhookDecision({ ...base, quietActive: true, quietPolicy: 'block-all', workspaces: wsList }), { send: false, reason: 'quiet' })
  assert.deepEqual(evalWebhookDecision({ ...base, kinds: ['error'], kind: 'success', workspaces: wsList }), { send: false, reason: 'kind' })
  assert.deepEqual(evalWebhookDecision({ ...base, trigger: 'away', isAway: false, kind: 'success', workspaces: wsList, workspacePath: '/home/dev/repo-a' }), { send: false, reason: 'trigger' })
})

// ── 3. createWebhookTelemetry byTarget (cap 8) + recentFailures (cap 10) ───

test('createWebhookTelemetry: byTarget cap 8, recordSkip, recentFailures cap 10 strictly sanitized', () => {
  const tel = createWebhookTelemetry()

  // Initial snapshot keeps existing top-level shape intact
  const initSnap = tel.snapshot()
  assert.deepEqual(initSnap.byTarget, {})
  assert.deepEqual(initSnap.recentFailures, [])

  // Record success, retry, skip, timeout, dropped, failure
  tel.record({ ok: true, status: 200, reason: 'ok', host: 'https://hooks.example.com/secret/path?token=XYZ', targetId: 't1', kind: 'success', attempts: 3, at: 1000 })
  tel.recordSkip('t1', 'workspace', 1001)
  tel.record({ ok: false, status: 502, reason: 'http-502', host: 'https://user:pass@alerts.example.com:8443/hook/SECRET_TOKEN?api=1', targetId: 't1', kind: 'error', at: 1002 })
  tel.record({ ok: false, status: 0, reason: 'timeout', timeout: true, host: 'slow.example.com', targetId: 't2', kind: 'approval', at: 1003 })
  tel.record({ ok: false, status: 0, reason: 'queue-full', dropped: true, host: 'drop.example.com', targetId: 't2', kind: 'idle', at: 1004 })

  const snap1 = tel.snapshot()
  assert.equal(snap1.byTarget.t1.sent, 1)
  assert.equal(snap1.byTarget.t1.failed, 1)
  assert.equal(snap1.byTarget.t1.retried, 2)
  assert.equal(snap1.byTarget.t1.skippedWorkspace, 1)
  assert.equal(snap1.byTarget.t1.lastStatus, 502)
  assert.equal(snap1.byTarget.t1.lastOk, false)
  assert.equal(snap1.byTarget.t1.lastReason, 'http-502')
  assert.equal(snap1.byTarget.t1.lastAt, 1002)

  assert.equal(snap1.byTarget.t2.timeout, 1)
  assert.equal(snap1.byTarget.t2.dropped, 1)

  // Verify recentFailures strictly sanitized (host-only, no URL path/query/credentials/secrets)
  assert.equal(snap1.recentFailures.length, 3)
  const f502 = snap1.recentFailures.find((f) => f.status === 502)
  assert.ok(f502)
  assert.equal(f502.host, 'alerts.example.com')
  assert.equal(f502.targetId, 't1')
  assert.equal(f502.reason, 'http-502')
  assert.equal(f502.kind, 'error')
  assert.ok(!JSON.stringify(snap1).includes('SECRET_TOKEN'))
  assert.ok(!JSON.stringify(snap1).includes('user:pass'))
  assert.ok(!JSON.stringify(snap1).includes('token=XYZ'))

  // Hostile reason & hostile host/targetId are strictly sanitized
  tel.record({
    ok: false,
    status: 500,
    reason: 'https://evil.example/hook?secret=LEAK_ME Bearer TOKEN',
    host: 'Authorization: Bearer LEAK_HEADER',
    targetId: 'INVALID TARGET!',
    kind: 'error',
    at: 2000,
  })
  const hostileSnap = tel.snapshot()
  const latestFail = hostileSnap.recentFailures[0]
  assert.match(latestFail.reason, /^[a-z0-9_-]{1,48}$/)
  assert.equal(latestFail.targetId, '')
  assert.equal(latestFail.host, '')
  assert.ok(!JSON.stringify(hostileSnap).includes('LEAK_ME'))
  assert.ok(!JSON.stringify(hostileSnap).includes('LEAK_HEADER'))

  // byTarget capped at 8 entries
  for (let i = 3; i <= 12; i += 1) {
    tel.record({ ok: true, status: 200, reason: 'ok', host: `h${i}.example.com`, targetId: `t${i}`, kind: 'success', at: 3000 + i })
  }
  assert.equal(Object.keys(tel.snapshot().byTarget).length, 8)

  // recentFailures ring-buffer capped at 10 entries
  for (let i = 0; i < 15; i += 1) {
    tel.record({ ok: false, status: 500, reason: `err_${i}`, host: `fail${i}.example.com`, targetId: 't1', kind: 'error', at: 4000 + i })
  }
  const capped = tel.snapshot()
  assert.equal(capped.recentFailures.length, 10)
  assert.equal(capped.recentFailures[0].reason, 'err_14')

  // reset clears byTarget and recentFailures
  const afterReset = tel.reset()
  assert.deepEqual(afterReset.byTarget, {})
  assert.deepEqual(afterReset.recentFailures, [])
})

// ── 4. delivery.js workspace filtering & per-target telemetry ───────────────

test('delivery.js: filters multi-target webhooks by workspacePath and records per-target telemetry', async () => {
  const telemetry = createWebhookTelemetry()
  const sentUrls = []
  const host = {
    activeChannel: 'web',
    webEventQueue: { push: (e) => ({ ...e, seq: 1 }) },
    buildToastTagAndGroup: () => ({ tag: 't', group: 'g' }),
    audioFor: () => 'None',
    SOUND_VOLUME: 100,
    MUTED_SESSIONS: [],
    ALLOWED_TYPES: null,
    TYPES_MODE: 'all',
    ALWAYS_NOTIFY: false,
    CLICK_ENABLED: false,
    PAUSE_BUTTONS: false,
    HISTORY_ENABLED: false,
    DIGEST_WINDOW_SEC: 0,
    effectiveLanguage: 'en',
    focusState: { away: true, updatedAt: Date.now() },
    diag: () => {},
    actionDiag: () => {},
    auditSuppressed: () => {},
    auditLine: () => {},
    errorGovernorBySid: new Map(),
    lastErrorBySig: new Map(),
    capLedger: () => {},
    ERROR_STORM_WINDOW_MS: 60000,
    ERROR_STORM_ATTEMPTS: 10,
    ERROR_RATE_WINDOW_MS: 5000,
    ERROR_RATE_MAX: 2,
    resolveSessionWorkspace: (sid) => (sid === 's-alpha' ? '/work/alpha' : '/work/other'),
    webhookTelemetry: telemetry,
    webhookFetchOverride: async (url) => {
      sentUrls.push(url)
      if (url.includes('fail')) return { ok: false, status: 503, headers: { get: () => null }, text: async () => '' }
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => '' }
    },
    webhookSender: {
      send: async (opts) => {
        const res = await host.webhookFetchOverride(opts.url)
        return {
          ok: res.ok,
          status: res.status,
          host: new URL(opts.url).host,
          error: res.ok ? '' : 'http-' + res.status,
          timeout: false,
        }
      },
    },
    WEBHOOK_TARGETS: [
      { id: 'alpha_ok', name: 'Alpha', enabled: true, url: 'https://alpha.example.com/hook', trigger: 'always', kinds: [], quietPolicy: 'allow-all', workspaces: ['/work/alpha'] },
      { id: 'beta_only', name: 'Beta', enabled: true, url: 'https://beta.example.com/hook', trigger: 'always', kinds: [], quietPolicy: 'allow-all', workspaces: ['/work/beta'] },
      { id: 'all_fail', name: 'Fail', enabled: true, url: 'https://fail.example.com/hook', trigger: 'always', kinds: [], quietPolicy: 'allow-all', workspaces: [] },
    ],
  }

  const delivery = createDelivery(host)
  await delivery.deliverTyped({ kind: 'error', title: 'Build failed', subtitle: '', body: 'err', webhookBody: 'Error occurred' }, { sessionId: 's-alpha' })
  // Allow fire-and-forget dispatchWebhookTargets microtasks to settle
  await new Promise((r) => setTimeout(r, 40))

  assert.equal(sentUrls.length, 2)
  assert.ok(sentUrls.includes('https://alpha.example.com/hook'))
  assert.ok(sentUrls.includes('https://fail.example.com/hook'))
  assert.ok(!sentUrls.includes('https://beta.example.com/hook'))

  const snap = telemetry.snapshot()
  assert.equal(snap.byTarget.alpha_ok.sent, 1)
  assert.equal(snap.byTarget.beta_only.skippedWorkspace, 1)
  assert.equal(snap.byTarget.all_fail.failed, 1)
  assert.equal(snap.recentFailures.length, 1)
  assert.equal(snap.recentFailures[0].targetId, 'all_fail')
  assert.equal(snap.recentFailures[0].host, 'fail.example.com')

  // When ALL targets are skipped by workspace filter, skippedWorkspace is recorded without sending
  const beforeCount = sentUrls.length
  host.WEBHOOK_TARGETS = [
    { id: 'beta_only', name: 'Beta', enabled: true, url: 'https://beta.example.com/hook', trigger: 'always', kinds: [], quietPolicy: 'allow-all', workspaces: ['/work/beta'] },
  ]
  await delivery.deliverTyped({ kind: 'success', title: 'Done', subtitle: '', body: 'ok', webhookBody: 'Done' }, { sessionId: 's-other' })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(sentUrls.length, beforeCount)
  assert.equal(telemetry.snapshot().byTarget.beta_only.skippedWorkspace, 2)
})

// ── 5. state-store.js: 0.4.1 settings + privacy invariants ──────────────────

test('state-store: cuaQuietWindowMs, scheduleNotifyMode, remoteWebMirror defaults/validation/export/import & webhookTargets privacy', () => {
  assert.equal(DEFAULT_STATE.cuaQuietWindowMs, 0)
  assert.equal(DEFAULT_STATE.scheduleNotifyMode, 'errors-only')
  assert.equal(DEFAULT_STATE.remoteWebMirror, false)
  assert.equal(CUA_QUIET_WINDOW_MAX_MS, 120000)
  assert.deepEqual([...SCHEDULE_NOTIFY_MODES], ['errors-only', 'all', 'silent'])

  const defMerged = mergeDefaults({})
  assert.equal(defMerged.cuaQuietWindowMs, 0)
  assert.equal(defMerged.scheduleNotifyMode, 'errors-only')
  assert.equal(defMerged.remoteWebMirror, false)

  // Validation & clamping
  assert.equal(validateState({ cuaQuietWindowMs: 15000 }).cuaQuietWindowMs, 15000)
  assert.equal(validateState({ cuaQuietWindowMs: -50 }).cuaQuietWindowMs, 0)
  assert.equal(validateState({ cuaQuietWindowMs: 999999 }).cuaQuietWindowMs, 120000)
  assert.equal(validateState({ cuaQuietWindowMs: '15000' }).cuaQuietWindowMs, undefined)
  assert.equal(validateState({ cuaQuietWindowMs: NaN }).cuaQuietWindowMs, undefined)

  assert.equal(validateState({ scheduleNotifyMode: 'all' }).scheduleNotifyMode, 'all')
  assert.equal(validateState({ scheduleNotifyMode: 'silent' }).scheduleNotifyMode, 'silent')
  assert.equal(validateState({ scheduleNotifyMode: 'bogus' }).scheduleNotifyMode, 'errors-only')

  assert.equal(validateState({ remoteWebMirror: true }).remoteWebMirror, true)
  assert.equal(validateState({ remoteWebMirror: 'yes' }).remoteWebMirror, undefined)

  // Export & import preserve the 3 new non-sensitive settings AND strip webhookTargets (including workspaces)
  const snap = exportConfigSnapshot({
    enabled: true,
    cuaQuietWindowMs: 45000,
    scheduleNotifyMode: 'all',
    remoteWebMirror: true,
    webhookTargets: [
      {
        id: 'priv',
        enabled: true,
        url: 'https://hooks.example.com/PRIVATE_HOOK_TOKEN',
        secret: 'PRIVATE_SECRET',
        customHeaders: { 'X-Key': 'PRIVATE_HEADER' },
        customTemplate: '{"text":"PRIVATE_TPL {{title}}"}',
        workspaces: ['/Users/secret-owner/private-repo'],
      },
    ],
  }, { pluginVersion: '0.8.0' })

  assert.equal(snap.settings.cuaQuietWindowMs, 45000)
  assert.equal(snap.settings.scheduleNotifyMode, 'all')
  assert.equal(snap.settings.remoteWebMirror, true)
  assert.equal('webhookTargets' in snap.settings, false)
  const exportedJson = JSON.stringify(snap)
  assert.ok(!exportedJson.includes('private-repo'))
  assert.ok(!exportedJson.includes('PRIVATE_HOOK_TOKEN'))
  assert.ok(!exportedJson.includes('PRIVATE_SECRET'))

  const imported = parseImportedConfig(exportedJson)
  assert.equal(imported.ok, true)
  assert.equal(imported.settings.cuaQuietWindowMs, 45000)
  assert.equal(imported.settings.scheduleNotifyMode, 'all')
  assert.equal(imported.settings.remoteWebMirror, true)

  // Importing a payload attempting to inject webhookTargets.workspaces must strip it completely
  const malicious = parseImportedConfig({
    enabled: true,
    cuaQuietWindowMs: 30000,
    webhookTargets: [{ id: 'evil', enabled: true, url: 'https://evil.example.com/h', workspaces: ['/etc/secret'] }],
  })
  assert.equal(malicious.ok, true)
  assert.equal('webhookTargets' in malicious.settings, false)
  assert.ok(malicious.ignoredKeys.includes('webhookTargets'))
})

// ── 6. mergeWebhookTargetsPatch + macOS /open-settings allowlist ────────────

test('mergeWebhookTargetsPatch handles workspaces, customHeaders, clearCustomHeaders, customTemplate, clearCustomTemplate', () => {
  const hostStub = {
    webhookAllowLoopbackOverride: false,
    WEBHOOK_TARGETS: [
      {
        id: 'ops',
        name: 'Ops',
        enabled: true,
        url: 'https://hooks.example.com/ops',
        secret: 's1',
        template: 'generic',
        trigger: 'away',
        kinds: [],
        payloadFormat: 'text',
        quietPolicy: 'follow-local',
        customHeaders: { 'X-Env': 'prod' },
        customTemplate: '{"text":"{{title}}"}',
        workspaces: ['/work/a'],
      },
    ],
  }

  // Omitting fields preserves existing workspaces, customHeaders, customTemplate
  const keepRes = mergeWebhookTargetsPatch(hostStub, [{ id: 'ops', name: 'Ops v2' }])
  assert.equal(keepRes.ok, true)
  assert.deepEqual(keepRes.targets[0].workspaces, ['/work/a'])
  assert.deepEqual(keepRes.targets[0].customHeaders, { 'X-Env': 'prod' })
  assert.equal(keepRes.targets[0].customTemplate, '{"text":"{{title}}"}')

  // Updating workspaces, customHeaders, customTemplate
  const updateRes = mergeWebhookTargetsPatch(hostStub, [{
    id: 'ops',
    workspaces: ['C:\\Work\\B\\', 'c:/work/b'],
    customHeaders: { 'X-Team': 'core' },
    customTemplate: '{"msg":"{{body}}"}',
  }])
  assert.equal(updateRes.ok, true)
  assert.deepEqual(updateRes.targets[0].workspaces, ['C:/Work/B'])
  assert.deepEqual(updateRes.targets[0].customHeaders, { 'X-Team': 'core' })
  assert.equal(updateRes.targets[0].customTemplate, '{"msg":"{{body}}"}')

  // Clearing customHeaders, customTemplate, workspaces
  const clearRes = mergeWebhookTargetsPatch(hostStub, [{
    id: 'ops',
    clearCustomHeaders: true,
    clearCustomTemplate: true,
    clearWorkspaces: true,
  }])
  assert.equal(clearRes.ok, true)
  assert.deepEqual(clearRes.targets[0].customHeaders, {})
  assert.equal(clearRes.targets[0].customTemplate, '')
  assert.deepEqual(clearRes.targets[0].workspaces, [])

  // Rejecting invalid workspaces or forbidden headers
  assert.equal(mergeWebhookTargetsPatch(hostStub, [{ id: 'ops', workspaces: ['/bad\npath'] }]).ok, false)
  assert.equal(mergeWebhookTargetsPatch(hostStub, [{ id: 'ops', customHeaders: { Host: 'evil.com' } }]).ok, false)
  assert.equal(mergeWebhookTargetsPatch(hostStub, [{ id: 'ops', customTemplate: 'not-json' }]).ok, false)
})

test('routes.js: /open-settings allowlists macOS Sonoma/Sequoia Notifications URL strictly on darwin + owner-only auth', async () => {
  const routes = new Map()
  const spawned = []
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  process.env.DSH_NOTIFICATION_NO_TOAST = '0'

  const host = {
    OPEN_SETTINGS_PATH: '/api/dsh-notify/open-settings',
    CONFIG_PATH: '/api/dsh-notify/config',
    CONFIG_EXPORT_PATH: '/api/dsh-notify/config/export',
    CONFIG_IMPORT_PATH: '/api/dsh-notify/config/import',
    WEBHOOK_TEST_PATH: '/api/dsh-notify/webhook/test',
    STATUS_PATH: '/api/dsh-notify/status',
    REPAIR_PATH: '/api/dsh-notify/repair',
    REPORT_PATH: '/api/dsh-notify/report',
    EXPORT_PATH: '/api/dsh-notify/export',
    TEST_PATH: '/api/dsh-notify/test',
    RENDER_ERROR_PATH: '/api/dsh-notify/render-error',
    DIAG_PATH: '/api/dsh-notify/diag',
    PRESENCE_PATH: '/api/dsh-notify/presence',
    SNOOZE_PATH: '/api/dsh-notify/snooze',
    EVENTS_PATH: '/api/dsh-notify/web-events',
    PREVIEW_PATH: '/api/dsh-notify/preview',
    VOICES_PATH: '/api/dsh-notify/voices',
    PICK_AUDIO_PATH: '/api/dsh-notify/pick-audio',
    HISTORY_PATH: '/api/dsh-notify/history',
    HISTORY_CLEAR_PATH: '/api/dsh-notify/history/clear',
    runtimePlatform: 'darwin',
    activeChannel: 'macos-native',
    settingsStore: { loadFailure: null },
    SOUND_CHOICES: ['None'],
    AUDIO_MAP: {},
    CUSTOM_SOUNDS: {},
    MUTED_SESSIONS: [],
    SETTING_FIELDS: ['enabled'],
    dirtySettingFields: new Set(),
    markDirtyFieldsFromConfigBody: () => {},
    persistSettings: async () => true,
    syncDndWatcher: () => {},
    syncLinuxActionMonitor: () => {},
    rebuildIdleTracker: () => {},
    validatePlayableFileAsync: async () => true,
    actionDiag: () => {},
    spawn: (cmd, args) => {
      spawned.push({ cmd, args })
      return { unref() {} }
    },
  }

  try {
    registerRoutes({
      host,
      ctx: { effect: (fn) => fn() },
      routeRegister: (spec) => { routes.set(spec.path, spec) },
      gateRequest: () => undefined,
      configPost: (fn) => fn(),
      hasLiveBackground: () => false,
      syncActionWatcher: () => {},
    })

    const spec = routes.get('/api/dsh-notify/open-settings')
    assert.ok(spec)

    const callOpen = async (method, peer) => {
      const req = Object.assign(new EventEmitter(), { method, url: '/api/dsh-notify/open-settings', headers: {} })
      let status = 200
      let body = ''
      const res = {
        set statusCode(v) { status = v },
        get statusCode() { return status },
        setHeader() {},
        end(chunk) { if (chunk) body += String(chunk) },
      }
      await spec.handler(req, res, peer)
      return { status, body }
    }

    // Non-owner peer is rejected with 403 (owner-only auth fencing intact)
    const nonOwner = await callOpen('POST', { principal: { kind: 'guest' } })
    assert.equal(nonOwner.status, 403)
    assert.equal(spawned.length, 0)

    // Owner on darwin + macos-native opens hardcoded Sonoma/Sequoia Notifications URL
    const ownerRes = await callOpen('POST', { principal: { kind: 'owner' } })
    assert.equal(ownerRes.status, 200)
    const parsed = JSON.parse(ownerRes.body)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.opened, 'x-apple.systempreferences:com.apple.Notifications-Settings.extension')
    assert.equal(spawned.length, 1)
    assert.equal(spawned[0].cmd, '/usr/bin/open')
    assert.deepEqual(spawned[0].args, ['x-apple.systempreferences:com.apple.Notifications-Settings.extension'])

    // On linux, returns unsupported no-op
    host.runtimePlatform = 'linux'
    host.activeChannel = 'linux-freedesktop'
    const linuxRes = await callOpen('POST', { principal: { kind: 'owner' } })
    assert.equal(linuxRes.status, 200)
    assert.deepEqual(JSON.parse(linuxRes.body), { ok: false, unsupported: true })
  } finally {
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
  }
})
