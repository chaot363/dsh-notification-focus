// 0.8.0 Red Team, Real-User Simulation & Architecture Remediation tests
// Covers:
// 1. Reserved webhook target.id prototype manipulation blocking (webhook-contract.js + webhook.js)
// 2. Defense-in-depth /report scrubbing of WEBHOOK_TARGETS[].workspaces (index.js)
// 3. mergeWebhookTargetsPatch hardening + non-destructive per-target customHeadersPatch (routes/config.js)
// 4. Explicit shell: false on macOS /open-settings spawn (routes/health.js)
// 5. /status?forceProbe=1 bypasses SELF_TTL_MS with 3s cooldown (routes/health.js)
// 6. Windows .ogg/.opus codec failure end-to-end surfacing via bounded stderr -> lastAudioError -> /status (delivery.js + routes/media.js + index.js)
// 7. currentCapabilitiesSnapshot() preserves non-enumerable object installHint (index.js)

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  RESERVED_WEBHOOK_TARGET_IDS,
  validateWebhookTarget,
  validateWebhookTargets,
  redactWebhookTargetForClient,
} from '../webhook-contract.js'
import {
  RESERVED_WEBHOOK_TARGET_IDS as REEXPORTED_RESERVED_IDS,
  createWebhookTelemetry,
} from '../webhook.js'
import { createDelivery } from '../delivery.js'
import { registerRoutes } from '../routes.js'
import { mergeWebhookTargetsPatch } from '../routes/config.js'

const stateDir = mkdtempSync(join(tmpdir(), 'dsh-p080-redteam-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
const { apply } = await import('../index.js')

after(() => {
  delete process.env.DSH_NOTIFICATION_NO_TOAST
  delete process.env.DSH_NOTIFICATION_STATE_DIR
  try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ }
})

function makeHarness(hooks = {}) {
  const routes = new Map()
  const disposers = []
  const ctx = {
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    config: { get: () => undefined },
    sessions: new Map(),
    approval: {
      decide: () => { throw new Error('FORBIDDEN') },
      request: () => { throw new Error('FORBIDDEN') },
    },
    webServer: {
      register: (spec) => {
        routes.set(spec.path, spec.handler)
        return () => routes.delete(spec.path)
      },
    },
    connection: { requestRejection: () => undefined },
    waterfall: () => () => {},
    on: () => () => {},
    effect: (fn) => {
      const d = fn()
      if (typeof d === 'function') disposers.push(d)
      return () => {}
    },
    inject: () => {},
  }
  apply(ctx, {
    platform: 'linux',
    channel: 'web',
    allowLoopbackWebhook: true,
    ...hooks,
  })

  async function callRoute(pathWithQuery, { method = 'GET', body, headers = {}, peer = { principal: { kind: 'owner' } } } = {}) {
    const qIdx = pathWithQuery.indexOf('?')
    const path = qIdx >= 0 ? pathWithQuery.slice(0, qIdx) : pathWithQuery
    const handler = routes.get(path)
    assert.ok(handler, `route should be registered: ${path}`)
    const req = Object.assign(new EventEmitter(), { method, url: pathWithQuery, headers })
    let status = 200
    let outBody = ''
    const res = {
      set statusCode(v) { status = v },
      get statusCode() { return status },
      setHeader() {},
      end(chunk) { if (chunk) outBody += String(chunk) },
    }
    const p = handler(req, res, peer)
    if (body !== undefined) {
      const str = typeof body === 'string' ? body : JSON.stringify(body)
      queueMicrotask(() => {
        req.emit('data', Buffer.from(str, 'utf8'))
        req.emit('end')
      })
    } else if (method === 'POST') {
      queueMicrotask(() => req.emit('end'))
    }
    await p
    let json = null
    try { json = outBody ? JSON.parse(outBody) : null } catch { /* ignore */ }
    return { status, body: outBody, json }
  }

  function dispose() {
    for (const d of disposers.splice(0)) {
      try { d() } catch { /* ignore */ }
    }
  }

  return { routes, callRoute, dispose }
}

// ── 1. Red Team P1: Reserved target.id prototype manipulation ─────────────────

test('Red Team P1: reserved webhook target IDs blocked in contract, redaction & telemetry', () => {
  assert.ok(Object.isFrozen(RESERVED_WEBHOOK_TARGET_IDS))
  assert.equal(REEXPORTED_RESERVED_IDS, RESERVED_WEBHOOK_TARGET_IDS)
  for (const id of ['__proto__', 'constructor', 'prototype', 'tostring', 'valueof', 'hasownproperty']) {
    assert.ok(RESERVED_WEBHOOK_TARGET_IDS.includes(id), `missing reserved id: ${id}`)
  }

  for (const badId of ['__proto__', 'constructor', 'prototype', 'tostring', 'valueof', 'hasownproperty', 'toString', 'CONSTRUCTOR']) {
    const res = validateWebhookTarget({ id: badId, name: 'Test', enabled: true, url: 'https://hooks.example.com/a' })
    assert.equal(res.ok, false, `validateWebhookTarget must reject ${badId}`)
    assert.equal(res.error, 'invalid-id')

    const listRes = validateWebhookTargets([{ id: badId, name: 'Test' }])
    assert.equal(listRes.ok, false)
    assert.equal(listRes.error, 'invalid-id')

    const redacted = redactWebhookTargetForClient({ id: badId, name: 'SafeName' })
    assert.equal(redacted.id, '', `redactWebhookTargetForClient must scrub ${badId}`)
  }

  // Telemetry ignores reserved targetIds and uses null-prototype copyByTarget
  const telemetry = createWebhookTelemetry()
  telemetry.record({ ok: true, targetId: '__proto__', status: 200, host: 'hooks.example.com', kind: 'success' })
  telemetry.record({ ok: false, targetId: 'constructor', status: 500, reason: 'http-500', host: 'hooks.example.com', kind: 'error' })
  telemetry.recordSkip('prototype', 'workspace')
  telemetry.record({ ok: true, targetId: 'prod-1', status: 200, host: 'hooks.example.com', kind: 'success' })

  const snap = telemetry.snapshot()
  assert.equal(Object.getPrototypeOf(snap.byTarget), null)
  assert.equal(snap.byTarget['__proto__'], undefined)
  assert.equal(snap.byTarget['constructor'], undefined)
  assert.equal(snap.byTarget['prototype'], undefined)
  assert.equal(snap.byTarget['prod-1']?.sent, 1)
  assert.equal(({}).sent, undefined, 'Object.prototype must not be polluted')
})

// ── 2. Red Team P2: Defense-in-depth /report scrubbing of target workspaces ─

test('Red Team P2: /report scrubs WEBHOOK_TARGETS[].workspaces from diagnostic output', async () => {
  const secretWs = 'C:/ConfidentialClient/SecretRepo2026'
  const h = makeHarness()
  try {
    const saveRes = await h.callRoute('/api/dsh-notify/config', {
      method: 'POST',
      body: {
        webhookTargetsPatch: [{
          id: 'ws-scrub-1',
          name: 'Work Hook',
          enabled: true,
          url: 'https://hooks.example.com/secret-endpoint',
          workspaces: [secretWs],
        }],
      },
    })
    assert.equal(saveRes.status, 200)

    const reportRes = await h.callRoute('/api/dsh-notify/report', {
      method: 'POST',
      body: { note: `Issue happened in ${secretWs} while testing` },
    })
    assert.equal(reportRes.status, 200)
    assert.ok(reportRes.body.length > 0)
    assert.equal(reportRes.body.includes('ConfidentialClient'), false, 'workspace path must be scrubbed from /report')
    assert.equal(reportRes.body.includes('SecretRepo2026'), false, 'workspace repo name must be scrubbed from /report')
  } finally {
    h.dispose()
  }
})

// ── 3. Red Team P2 + User Sim P1 #7: mergeWebhookTargetsPatch hardening + customHeadersPatch ─

test('Red Team P2 + User Sim P1 #7: mergeWebhookTargetsPatch rejects proto keys & supports non-destructive customHeadersPatch', () => {
  const fakeHost = {
    webhookAllowLoopbackOverride: false,
    WEBHOOK_TARGETS: [{
      id: 'primary',
      name: 'Primary',
      enabled: true,
      url: 'https://hooks.example.com/v1',
      secret: 'top-secret-token',
      template: 'generic',
      trigger: 'away',
      kinds: ['success'],
      payloadFormat: 'text',
      quietPolicy: 'follow-local',
      customHeaders: {
        'X-Auth-Token': 'secret-auth-val',
        'X-Remove-Me': 'old-val',
        'X-Update-Me': 'v1',
      },
      customTemplate: '',
      workspaces: [],
    }],
    effectiveWebhookTargets() { return this.WEBHOOK_TARGETS },
  }

  // Non-plain objects rejected
  assert.equal(mergeWebhookTargetsPatch(fakeHost, [new Date()]).ok, false)
  class CustomTarget { constructor() { this.id = 'primary' } }
  assert.equal(mergeWebhookTargetsPatch(fakeHost, [new CustomTarget()]).ok, false)

  // Own reserved keys rejected
  const protoPayload = JSON.parse('[{"__proto__":{"polluted":true},"id":"primary"}]')
  assert.equal(mergeWebhookTargetsPatch(fakeHost, protoPayload).ok, false)
  assert.equal(mergeWebhookTargetsPatch(fakeHost, [{ constructor: {}, id: 'primary' }]).ok, false)
  assert.equal(mergeWebhookTargetsPatch(fakeHost, [{ prototype: {}, id: 'primary' }]).ok, false)

  // Non-destructive customHeadersPatch keeps existing secret header, drops unkept, updates & adds new
  const patched = mergeWebhookTargetsPatch(fakeHost, [{
    id: 'primary',
    customHeadersPatch: {
      keep: ['X-Auth-Token', 'X-Update-Me'],
      set: { 'X-Update-Me': 'v2', 'X-Added': 'fresh-val' },
    },
  }])
  assert.equal(patched.ok, true)
  assert.equal(patched.targets.length, 1)
  assert.deepEqual(patched.targets[0].customHeaders, {
    'X-Auth-Token': 'secret-auth-val',
    'X-Update-Me': 'v2',
    'X-Added': 'fresh-val',
  })
  assert.equal(Object.prototype.hasOwnProperty.call(patched.targets[0], 'customHeadersPatch'), false)

  // Invalid customHeadersPatch rejected
  assert.equal(mergeWebhookTargetsPatch(fakeHost, [{ id: 'primary', customHeadersPatch: 'bad' }]).ok, false)
  assert.equal(mergeWebhookTargetsPatch(fakeHost, [{
    id: 'primary',
    customHeadersPatch: { keep: [], set: { Host: 'evil.com' } },
  }]).ok, false)

  // clearCustomHeaders still clears
  const cleared = mergeWebhookTargetsPatch(fakeHost, [{ id: 'primary', clearCustomHeaders: true }])
  assert.equal(cleared.ok, true)
  assert.deepEqual(cleared.targets[0].customHeaders, {})
})

// ── 4 & 5. Red Team P3 (shell: false) + User Sim P1 #3 (/status?forceProbe=1) ─

test('Red Team P3 & User Sim P1 #3: macOS /open-settings uses shell:false and /status?forceProbe=1 bypasses TTL with 3s cooldown', async () => {
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  delete process.env.DSH_NOTIFICATION_NO_TOAST
  const routes = new Map()
  const spawned = []
  let probeCount = 0

  const host = {
    runtimePlatform: 'darwin',
    activeChannel: 'macos-native',
    OPEN_SETTINGS_PATH: '/api/dsh-notify/open-settings',
    STATUS_PATH: '/api/dsh-notify/status',
    CONFIG_PATH: '/api/dsh-notify/config',
    CONFIG_EXPORT_PATH: '/api/dsh-notify/config-export',
    CONFIG_IMPORT_PATH: '/api/dsh-notify/config-import',
    WEBHOOK_TEST_PATH: '/api/dsh-notify/webhook-test',
    TEST_PATH: '/api/dsh-notify/test',
    REPAIR_PATH: '/api/dsh-notify/repair',
    REPORT_PATH: '/api/dsh-notify/report',
    EXPORT_PATH: '/api/dsh-notify/export',
    RENDER_ERROR_PATH: '/api/dsh-notify/render-error',
    DIAG_PATH: '/api/dsh-notify/diag',
    HISTORY_PATH: '/api/dsh-notify/history',
    HISTORY_CLEAR_PATH: '/api/dsh-notify/history-clear',
    FOCUS_PATH: '/api/dsh-notify/focus',
    SNOOZE_PATH: '/api/dsh-notify/snooze',
    EVENTS_PATH: '/api/dsh-notify/events',
    PREVIEW_PATH: '/api/dsh-notify/preview',
    PICK_AUDIO_PATH: '/api/dsh-notify/pick-audio',
    VOICES_PATH: '/api/dsh-notify/voices',
    SELF_TTL_MS: 180000,
    SELF_TTL_MS_HEALTHY: 600000,
    selfState: { state: { setting: 'Enabled' }, repair: {} },
    selfCheckAt: Date.now(),
    psOk: true,
    lastDelivery: null,
    failStreak: 0,
    enabled: true,
    RESPECT_SYSTEM_DND: false,
    dndState: { ok: true, active: false },
    effectiveLanguage: 'en',
    readFirstRun: () => null,
    ensureNotificationReady: async () => { probeCount += 1 },
    ensureCapabilities: async () => null,
    selfCheckPayload: () => ({ ok: true, probeCount, lastAudioError: null }),
    readJsonBody: async () => ({ ok: true, text: '{}' }),
    settingsReady: Promise.resolve(),
    settingsGeneration: 1,
    AUDIO_MAP: {},
    CUSTOM_AUDIO_MAP: {},
    SOUND_CHOICES: ['Default'],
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
    spawn: (cmd, args, opts) => {
      spawned.push({ cmd, args, opts })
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

    const invoke = async (path, method, url) => {
      const spec = routes.get(path)
      const req = Object.assign(new EventEmitter(), { method, url, headers: {} })
      let status = 200
      let body = ''
      const res = {
        set statusCode(v) { status = v },
        get statusCode() { return status },
        setHeader() {},
        end(chunk) { if (chunk) body += String(chunk) },
      }
      await spec.handler(req, res, { principal: { kind: 'owner' } })
      return { status, json: JSON.parse(body) }
    }

    // Item 4: explicit shell: false on macOS /open-settings
    const openRes = await invoke('/api/dsh-notify/open-settings', 'POST', '/api/dsh-notify/open-settings')
    assert.equal(openRes.status, 200)
    assert.equal(openRes.json.ok, true)
    assert.equal(spawned.length, 1)
    assert.equal(spawned[0].opts.shell, false)
    assert.equal(spawned[0].opts.stdio, 'ignore')
    assert.equal(spawned[0].opts.detached, true)

    // Item 5: /status cached vs /status?forceProbe=1 vs 3s cooldown
    const cachedRes = await invoke('/api/dsh-notify/status', 'GET', '/api/dsh-notify/status')
    assert.equal(cachedRes.status, 200)
    assert.equal(probeCount, 0, 'fresh /status without forceProbe must use cache')

    const forced1 = await invoke('/api/dsh-notify/status', 'GET', '/api/dsh-notify/status?forceProbe=1')
    assert.equal(forced1.status, 200)
    assert.equal(probeCount, 1, '/status?forceProbe=1 must bypass SELF_TTL_MS')

    const forced2 = await invoke('/api/dsh-notify/status', 'GET', '/api/dsh-notify/status?forceProbe=1')
    assert.equal(forced2.status, 200)
    assert.equal(probeCount, 1, 'second /status?forceProbe=1 within 3s cooldown must not re-probe')
  } finally {
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
  }
})

// ── 6. User Sim P1 #2: Windows .ogg/.opus codec failure end-to-end surfacing ─

test('User Sim P1 #2: delivery.js captures bounded stderr, records sanitized lastAudioError on codec failure, clears on success', async () => {
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  delete process.env.DSH_NOTIFICATION_NO_TOAST

  const fakeScript = join(stateDir, 'fake-play-file.ps1')
  writeFileSync(fakeScript, '# fake\n')

  const spawnCalls = []
  let nextOutcome = { code: 1, stderr: 'MediaFailed: unsupported codec for C:\\Users\\Secret\\alert.ogg' }

  const fakeHost = {
    runtimePlatform: 'win32',
    POWERSHELL_EXE: 'powershell.exe',
    PLAY_FILE_SCRIPT: fakeScript,
    SPEAK_SCRIPT: join(stateDir, 'missing-speak.ps1'),
    SOUND_VOLUME: 80,
    TTS_RATE: 1,
    lastAudioError: null,
    planExternalAudio: ({ audioFile }) => ({ playFile: Boolean(audioFile), speak: false, suppressedFile: false }),
    psEnv: (extra) => ({ ...(extra || {}) }),
    diag: () => {},
    actionDiag: () => {},
    spawn: (cmd, args, opts) => {
      spawnCalls.push({ cmd, args, opts })
      const child = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = () => {}
      child.unref = () => {}
      const outcome = nextOutcome
      queueMicrotask(() => {
        if (outcome.stderr) child.stderr.emit('data', Buffer.from(outcome.stderr, 'utf8'))
        child.emit('exit', outcome.code)
      })
      return child
    },
  }

  try {
    const delivery = createDelivery(fakeHost)
    await new Promise((resolve, reject) => {
      delivery.spawnExternalAudio({ audioFile: 'C:\\Users\\Secret\\alert.ogg', volume: 80 }, () => {
        try {
          assert.equal(spawnCalls.length, 1)
          assert.deepEqual(spawnCalls[0].opts.stdio, ['ignore', 'ignore', 'pipe'])
          assert.ok(fakeHost.lastAudioError, 'lastAudioError must be populated on codec failure')
          assert.equal(fakeHost.lastAudioError.code, 'UNSUPPORTED_CODEC_OR_DECODE_FAILED')
          assert.equal(fakeHost.lastAudioError.ext, '.ogg')
          assert.equal(typeof fakeHost.lastAudioError.at, 'number')
          // Ensure no raw path or stderr leaked into lastAudioError
          assert.equal(JSON.stringify(fakeHost.lastAudioError).includes('Secret'), false)

          // Next successful playback clears lastAudioError
          nextOutcome = { code: 0, stderr: '' }
          delivery.spawnExternalAudio({ audioFile: 'C:\\Users\\Secret\\ok.wav', volume: 80 })
          setTimeout(() => {
            try {
              assert.equal(fakeHost.lastAudioError, null, 'lastAudioError must clear on next successful play')
              resolve()
            } catch (e) { reject(e) }
          }, 20)
        } catch (e) { reject(e) }
      })
    })
  } finally {
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
  }
})

// ── 7. Arch P2: currentCapabilitiesSnapshot() preserves object installHint ───

test('Arch P2: /status preserves non-enumerable object installHint from probeMacosCapabilities', async () => {
  const macosNotify = {
    detectMacosEnv: () => ({
      available: true,
      backend: 'osascript',
      pickerBackend: 'osascript',
      ttsBackend: 'say',
      headless: false,
      clickCapability: 'none',
    }),
    deliverMacosNotification: async () => ({ ok: true }),
    probeMacosCapabilities: async () => {
      const cap = {
        backend: 'osascript',
        clickCapability: 'none',
        capabilities: ['banner'],
      }
      Object.defineProperty(cap, 'installHint', {
        value: {
          recommended: true,
          command: 'brew install terminal-notifier',
          settingsUrl: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
          reason: 'terminal-notifier-missing',
        },
        enumerable: false,
        configurable: true,
      })
      return cap
    },
  }

  const h = makeHarness({
    platform: 'darwin',
    channel: 'macos-native',
    macosNotify,
  })
  try {
    const res = await h.callRoute('/api/dsh-notify/status', { method: 'GET' })
    assert.equal(res.status, 200)
    assert.ok(res.json.capabilities, 'capabilities should be present in /status')
    assert.deepEqual(res.json.capabilities.installHint, {
      recommended: true,
      command: 'brew install terminal-notifier',
      settingsUrl: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
      reason: 'terminal-notifier-missing',
    })
    assert.equal(res.json.lastAudioError, null, '/status should expose lastAudioError field')
  } finally {
    h.dispose()
  }
})
