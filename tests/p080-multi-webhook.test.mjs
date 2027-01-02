// 0.8.0 W2-A: Multi-Webhook Targets (up to 4) + 0.8.0 State Schema + Health Redaction tests

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_WEBHOOK_TARGETS,
  WEBHOOK_TARGET_ID_RE,
  MAX_WEBHOOK_TARGET_NAME_LEN,
  WEBHOOK_TEMPLATES,
  validateWebhookTarget,
  validateWebhookTargets,
  redactWebhookTargetForClient,
  migrateLegacyWebhookToTargets,
} from '../webhook-contract.js'
import {
  buildWebhookPayload,
  dispatchWebhookTargets,
  createWebhookSender,
} from '../webhook.js'
import {
  DEFAULT_STATE,
  WORKSPACE_RULES_MAX,
  WORKSPACE_RULE_VALUES,
  validateState,
  mergeDefaults,
  exportConfigSnapshot,
  parseImportedConfig,
} from '../state-store.js'
import { buildDiagnosticReport } from '../health.js'

// ── 1. webhook-contract.js: multi-target validation & redaction ─────────────

test('0.8.0 constants are exported and exact', () => {
  assert.equal(MAX_WEBHOOK_TARGETS, 4)
  assert.equal(MAX_WEBHOOK_TARGET_NAME_LEN, 32)
  assert.ok(WEBHOOK_TARGET_ID_RE instanceof RegExp)
  assert.ok(WEBHOOK_TARGET_ID_RE.test('ops_1-a'))
  assert.ok(!WEBHOOK_TARGET_ID_RE.test(''))
  assert.ok(!WEBHOOK_TARGET_ID_RE.test('BadUpper'))
  assert.ok(!WEBHOOK_TARGET_ID_RE.test('a'.repeat(25)))
})

test('validateWebhookTarget validates defaults, strict fields, and fails closed', () => {
  const minimal = validateWebhookTarget({ id: 'primary' })
  assert.equal(minimal.ok, true)
  assert.deepEqual(minimal.target, {
    id: 'primary',
    name: 'primary',
    enabled: false,
    url: '',
    secret: '',
    template: 'generic',
    trigger: 'away',
    kinds: [],
    payloadFormat: 'text',
    quietPolicy: 'follow-local',
    customHeaders: {},
    customTemplate: '',
    workspaces: [],
  })

  const full = validateWebhookTarget({
    id: 'ops-urgent',
    name: '  Ops Pager  ',
    enabled: true,
    url: 'https://hooks.slack.com/services/T1/B1/SECRET_TOKEN',
    secret: 'SEC_abc123',
    template: 'slack',
    trigger: 'urgent',
    kinds: ['error', 'approval', 'error'],
    payloadFormat: 'card',
    quietPolicy: 'allow-urgent',
    customHeaders: { 'X-Env': 'prod' },
    customTemplate: '{"text":"{{title}}"}',
  })
  assert.equal(full.ok, true)
  assert.equal(full.target.name, 'Ops Pager')
  assert.deepEqual(full.target.kinds, ['approval', 'error'])

  // Bad inputs fail closed without throwing
  for (const bad of [null, undefined, 'str', 42, [], { id: '' }, { id: 'UPPER' }, { id: 'a'.repeat(25) }]) {
    assert.equal(validateWebhookTarget(bad).ok, false)
  }
  assert.equal(validateWebhookTarget({ id: 't1', name: 'x'.repeat(33) }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', name: 'bad\nname' }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', enabled: 'yes' }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', url: 'http://example.com/hook' }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', url: 'https://169.254.169.254/latest' }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', url: 'https://127.0.0.1/hook' }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', secret: 'bad\nsecret' }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', template: 'unknown' }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', trigger: 'never' }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', kinds: ['bogus'] }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', payloadFormat: 'html' }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', quietPolicy: 'ignore' }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', customHeaders: { Host: 'evil.com' } }).ok, false)
  assert.equal(validateWebhookTarget({ id: 't1', customTemplate: 'not-json' }).ok, false)
})

test('validateWebhookTargets enforces cap 4, unique IDs, and fail-closed on bad entry', () => {
  assert.deepEqual(validateWebhookTargets([]), { ok: true, targets: [], error: '' })
  assert.deepEqual(validateWebhookTargets(undefined), { ok: true, targets: [], error: '' })
  assert.equal(validateWebhookTargets('bad').ok, false)

  const makeTarget = (id) => ({ id, enabled: true, url: `https://example.com/hook/${id}` })
  const four = validateWebhookTargets([makeTarget('t1'), makeTarget('t2'), makeTarget('t3'), makeTarget('t4')])
  assert.equal(four.ok, true)
  assert.equal(four.targets.length, 4)

  // > 4 rejected
  const five = validateWebhookTargets([makeTarget('t1'), makeTarget('t2'), makeTarget('t3'), makeTarget('t4'), makeTarget('t5')])
  assert.equal(five.ok, false)
  assert.equal(five.error, 'too-many-targets')

  // Duplicate IDs rejected
  const dup = validateWebhookTargets([makeTarget('t1'), makeTarget('t1')])
  assert.equal(dup.ok, false)
  assert.equal(dup.error, 'duplicate-target-id')

  // Single bad entry fails whole list
  const badOne = validateWebhookTargets([makeTarget('t1'), { id: 't2', url: 'https://10.0.0.1/ssrf' }])
  assert.equal(badOne.ok, false)
})

test('redactWebhookTargetForClient strips raw url, secret, header values, and customTemplate', () => {
  const rawUrl = 'https://hooks.slack.com/services/T99/B99/ULTRA_SECRET_URL_TOKEN'
  const rawSecret = 'SUPER_SECRET_SIGNING_KEY_999'
  const rawHeaderVal = 'Bearer HEADER_SECRET_XYZ'
  const rawTemplate = '{"text":"TEMPLATE_SECRET_MARKER {{title}}"}'
  const redacted = redactWebhookTargetForClient({
    id: 'ops',
    name: 'Ops Slack',
    enabled: true,
    url: rawUrl,
    secret: rawSecret,
    template: 'slack',
    trigger: 'urgent',
    kinds: ['approval', 'error'],
    payloadFormat: 'card',
    quietPolicy: 'allow-urgent',
    customHeaders: { 'X-Auth-Token': rawHeaderVal, 'X-Team': 'core' },
    customTemplate: rawTemplate,
  })

  assert.deepEqual(redacted, {
    id: 'ops',
    name: 'Ops Slack',
    enabled: true,
    hasUrl: true,
    urlHost: 'hooks.slack.com',
    hasSecret: true,
    headersCount: 2,
    headerNames: ['X-Auth-Token', 'X-Team'],
    templateSet: true,
    template: 'slack',
    trigger: 'urgent',
    kinds: ['approval', 'error'],
    payloadFormat: 'card',
    quietPolicy: 'allow-urgent',
    workspaces: [],
  })

  assert.ok(!('url' in redacted))
  assert.ok(!('secret' in redacted))
  assert.ok(!('customHeaders' in redacted))
  assert.ok(!('customTemplate' in redacted))
  const serialized = JSON.stringify(redacted)
  for (const leak of [rawUrl, 'ULTRA_SECRET_URL_TOKEN', rawSecret, rawHeaderVal, 'TEMPLATE_SECRET_MARKER']) {
    assert.ok(!serialized.includes(leak), `redacted target must not leak ${leak}`)
  }
})

test('migrateLegacyWebhookToTargets migrates 0.7.4 flat state cleanly', () => {
  assert.deepEqual(migrateLegacyWebhookToTargets(null), [])
  assert.deepEqual(migrateLegacyWebhookToTargets({}), [])

  // Existing non-empty webhookTargets takes precedence
  const existing = migrateLegacyWebhookToTargets({
    webhookEnabled: true,
    webhookUrl: 'https://legacy.example.com/hook',
    webhookTargets: [{ id: 'custom1', name: 'Custom', enabled: true, url: 'https://new.example.com/hook' }],
  })
  assert.equal(existing.length, 1)
  assert.equal(existing[0].id, 'custom1')
  assert.equal(existing[0].url, 'https://new.example.com/hook')

  // Legacy flat state synthesizes primary target
  const migrated = migrateLegacyWebhookToTargets({
    webhookEnabled: true,
    webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=abc',
    webhookSecret: 'SEC_legacy',
    webhookTemplate: 'dingtalk',
    webhookTrigger: 'urgent',
    webhookKinds: ['approval', 'error'],
    webhookPayloadFormat: 'card',
    webhookQuietPolicy: 'allow-urgent',
    webhookCustomHeaders: { 'X-Tag': 'v1' },
    webhookCustomTemplate: '{"msg":"{{title}}"}',
  })
  assert.equal(migrated.length, 1)
  assert.deepEqual(migrated[0], {
    id: 'default',
    name: 'Primary',
    enabled: true,
    url: 'https://oapi.dingtalk.com/robot/send?access_token=abc',
    secret: 'SEC_legacy',
    template: 'dingtalk',
    trigger: 'urgent',
    kinds: ['approval', 'error'],
    payloadFormat: 'card',
    quietPolicy: 'allow-urgent',
    customHeaders: { 'X-Tag': 'v1' },
    customTemplate: '{"msg":"{{title}}"}',
    workspaces: [],
  })

  // Invalid legacy URL fails closed
  assert.deepEqual(migrateLegacyWebhookToTargets({ webhookEnabled: true, webhookUrl: 'http://127.0.0.1/bad' }), [])
})

// ── 2. webhook.js: multi-target routing, concurrency & digest payloads ──────

test('dispatchWebhookTargets routes by trigger/kinds/quiet and isolates per-target failures', async () => {
  const calls = []
  const fetchFn = async (url, init) => {
    calls.push({ url, body: init.body })
    if (url.includes('fail.example.com')) {
      return { ok: false, status: 500, headers: new Headers(), text: async () => 'err' }
    }
    return { ok: true, status: 200, headers: new Headers(), text: async () => '{"errcode":0}' }
  }

  const targetA = {
    id: 'pager',
    name: 'Urgent Pager',
    enabled: true,
    url: 'https://pager.example.com/secret/A_TOKEN',
    secret: 'SECRET_A',
    template: 'slack',
    trigger: 'urgent',
    kinds: ['approval', 'error'],
    payloadFormat: 'card',
    quietPolicy: 'allow-urgent',
  }
  const targetB = {
    id: 'status',
    name: 'Status Feed',
    enabled: true,
    url: 'https://status.example.com/secret/B_TOKEN',
    secret: 'SECRET_B',
    template: 'discord',
    trigger: 'always',
    kinds: ['success'],
    payloadFormat: 'text',
    quietPolicy: 'follow-local',
  }

  // Urgent approval -> target A only (even when not away)
  calls.length = 0
  const approvalRes = await dispatchWebhookTargets(
    [targetA, targetB],
    { kind: 'approval', title: 'Approve shell', subtitle: 'proj', body: 'Need approval' },
    { fetchFn, away: false, quietNow: false, maxRetries: 0 },
  )
  assert.equal(calls.length, 1)
  assert.ok(calls[0].url.includes('pager.example.com'))
  assert.equal(approvalRes[0].targetId, 'pager')
  assert.equal(approvalRes[0].ok, true)
  assert.equal(approvalRes[0].host, 'pager.example.com')
  assert.equal(approvalRes[1].targetId, 'status')
  assert.equal(approvalRes[1].skipped, true)

  // Ensure no secret/URL token leaked in summary
  const summaryJson = JSON.stringify(approvalRes)
  assert.ok(!summaryJson.includes('A_TOKEN'))
  assert.ok(!summaryJson.includes('B_TOKEN'))
  assert.ok(!summaryJson.includes('SECRET_A'))
  assert.ok(!summaryJson.includes('SECRET_B'))

  // Success -> target B only
  calls.length = 0
  const successRes = await dispatchWebhookTargets(
    [targetA, targetB],
    { kind: 'success', title: 'Build done', subtitle: 'proj', body: 'All green' },
    { fetchFn, away: false, quietNow: false, maxRetries: 0 },
  )
  assert.equal(calls.length, 1)
  assert.ok(calls[0].url.includes('status.example.com'))
  assert.equal(successRes[0].skipped, true)
  assert.equal(successRes[1].ok, true)

  // Concurrent Promise.allSettled: failing target does not block healthy target
  calls.length = 0
  const failingTarget = {
    id: 'bad',
    enabled: true,
    url: 'https://fail.example.com/hook/FAIL_TOKEN',
    template: 'generic',
    trigger: 'always',
    kinds: [],
  }
  const healthyTarget = {
    id: 'good',
    enabled: true,
    url: 'https://good.example.com/hook/GOOD_TOKEN',
    template: 'generic',
    trigger: 'always',
    kinds: [],
  }
  const concurrentRes = await dispatchWebhookTargets(
    [failingTarget, healthyTarget],
    { kind: 'success', title: 'Parallel test', body: 'ok' },
    { fetchFn, maxRetries: 0 },
  )
  assert.equal(concurrentRes.length, 2)
  assert.equal(concurrentRes[0].targetId, 'bad')
  assert.equal(concurrentRes[0].ok, false)
  assert.equal(concurrentRes[0].status, 500)
  assert.equal(concurrentRes[1].targetId, 'good')
  assert.equal(concurrentRes[1].ok, true)
  assert.equal(concurrentRes[1].status, 200)
  assert.ok(!JSON.stringify(concurrentRes).includes('FAIL_TOKEN'))
  assert.ok(!JSON.stringify(concurrentRes).includes('GOOD_TOKEN'))
})

test('createWebhookSender.enqueueMany dispatches through sender queue', async () => {
  const seen = []
  const sender = createWebhookSender({ maxConcurrent: 2, maxQueue: 8, maxRetries: 0 })
  const res = await sender.enqueueMany(
    [
      { id: 't1', enabled: true, url: 'https://a.example.com/h', trigger: 'always' },
      { id: 't2', enabled: true, url: 'https://b.example.com/h', trigger: 'always' },
    ],
    { kind: 'digest', title: '3 events', body: '2 success, 1 error' },
    {
      fetchFn: async (u) => {
        seen.push(u)
        return { ok: true, status: 200, headers: new Headers(), text: async () => '{}' }
      },
    },
  )
  assert.equal(seen.length, 2)
  assert.equal(res.every((r) => r.ok), true)
})

test('buildWebhookPayload renders kind="digest" cleanly across all 8 templates (text & card) with secret redaction', () => {
  const syntheticToken = ['ghp', '1234567890abcdef1234567890abcdef1234'].join('_')
  const rawSecretBody = `3 notifications: token=${syntheticToken}`
  for (const template of WEBHOOK_TEMPLATES) {
    for (const payloadFormat of ['text', 'card']) {
      const payload = buildWebhookPayload({
        template,
        payloadFormat,
        kind: 'digest',
        title: 'DSH Digest (3)',
        subtitle: '2 completed · 1 error',
        body: rawSecretBody,
        timestamp: '2026-12-30T00:00:00.000Z',
      })
      assert.equal(payload.method, 'POST', `${template}/${payloadFormat}`)
      assert.ok(typeof payload.body === 'string' && payload.body.length > 0, `${template}/${payloadFormat}`)
      assert.ok(!payload.body.includes(syntheticToken), `secret leaked in ${template}/${payloadFormat}`)
      if (template === 'generic') {
        const parsed = JSON.parse(payload.body)
        assert.equal(parsed.kind, 'digest')
      }
      if (template === 'ntfy') {
        assert.equal(payload.headers.Tags, 'inbox_tray')
      }
      if (template === 'feishu' && payloadFormat === 'card') {
        const parsed = JSON.parse(payload.body)
        assert.equal(parsed.card.header.template, 'blue')
      }
      if (template === 'discord' && payloadFormat === 'card') {
        const parsed = JSON.parse(payload.body)
        assert.equal(parsed.embeds[0].color, 0x3b82f6)
      }
    }
  }
})

// ── 3. state-store.js: 0.8.0 schema, caps, export/import privacy ────────────

test('0.8.0 state-store defaults and validation for webhookTargets, digestWindowSec, autoDismissToasts, workspaceRules', () => {
  assert.deepEqual(DEFAULT_STATE.webhookTargets, [])
  assert.equal(DEFAULT_STATE.digestWindowSec, 0)
  assert.equal(DEFAULT_STATE.autoDismissToasts, true)
  assert.deepEqual(DEFAULT_STATE.workspaceRules, {})
  assert.equal(WORKSPACE_RULES_MAX, 50)
  assert.deepEqual([...WORKSPACE_RULE_VALUES], ['muted', 'urgent-only', 'always-notify'])

  // digestWindowSec: 0 = off, > 0 clamped 5..60
  assert.equal(validateState({ digestWindowSec: 0 }).digestWindowSec, 0)
  assert.equal(validateState({ digestWindowSec: -5 }).digestWindowSec, 0)
  assert.equal(validateState({ digestWindowSec: 1 }).digestWindowSec, 5)
  assert.equal(validateState({ digestWindowSec: 15 }).digestWindowSec, 15)
  assert.equal(validateState({ digestWindowSec: 120 }).digestWindowSec, 60)
  assert.equal(validateState({ digestWindowSec: '15' }).digestWindowSec, undefined)
  assert.equal(validateState({ digestWindowSec: NaN }).digestWindowSec, undefined)

  // autoDismissToasts: boolean only
  assert.equal(validateState({ autoDismissToasts: false }).autoDismissToasts, false)
  assert.equal(validateState({ autoDismissToasts: true }).autoDismissToasts, true)
  assert.equal(validateState({ autoDismissToasts: 'false' }).autoDismissToasts, undefined)
  assert.equal(mergeDefaults({ autoDismissToasts: 'bad' }).autoDismissToasts, true)

  // workspaceRules: normalized like mutedWorkspaces, invalid rule values dropped, cap 50
  const manyRules = {}
  for (let i = 0; i < 60; i++) {
    manyRules[`C:\\Users\\Dev\\proj-${i}\\`] = i % 3 === 0 ? 'muted' : (i % 3 === 1 ? 'urgent-only' : 'always-notify')
  }
  manyRules['C:\\Users\\Dev\\bad-rule'] = 'invalid-mode'
  manyRules['C:\\Users\\Dev\\proj-0/'] = 'always-notify' // duplicate of proj-0 on win32
  const validatedWin = validateState({ workspaceRules: manyRules }, Date.now(), 'win32')
  const keys = Object.keys(validatedWin.workspaceRules)
  assert.equal(keys.length, 50)
  assert.equal(validatedWin.workspaceRules['C:/Users/Dev/proj-0'], 'muted')
  assert.ok(!('C:/Users/Dev/bad-rule' in validatedWin.workspaceRules))

  // webhookTargets: valid passes, > 4 fails closed
  const validTargets = [
    { id: 'a', name: 'A', enabled: true, url: 'https://a.example.com/hook' },
    { id: 'b', name: 'B', enabled: false, url: 'https://b.example.com/hook' },
  ]
  const merged = mergeDefaults({ webhookTargets: validTargets })
  assert.equal(merged.webhookTargets.length, 2)
  // Mutating merged does not pollute DEFAULT_STATE
  merged.webhookTargets[0].kinds.push('error')
  assert.deepEqual(DEFAULT_STATE.webhookTargets, [])

  const tooMany = [1, 2, 3, 4, 5].map((i) => ({ id: `t${i}`, url: `https://t${i}.example.com/h` }))
  assert.equal(validateState({ webhookTargets: tooMany }).webhookTargets, undefined)
})

test('0.8.0 security: exportConfigSnapshot & parseImportedConfig KEEP digestWindowSec/autoDismissToasts and STRIP webhookTargets/workspaceRules', () => {
  const secretUrl = 'https://hooks.example.com/services/SENSITIVE_TARGET_URL'
  const secretKey = 'SENSITIVE_TARGET_SECRET_123'
  const secretPath = 'C:\\Users\\Alice\\secret-workspace'

  const state = {
    enabled: true,
    digestWindowSec: 20,
    autoDismissToasts: false,
    webhookTargets: [
      { id: 'ops', name: 'Ops', enabled: true, url: secretUrl, secret: secretKey, trigger: 'urgent' },
    ],
    workspaceRules: {
      [secretPath]: 'urgent-only',
    },
  }

  const exported = exportConfigSnapshot(state, { pluginVersion: '0.8.0', platform: 'win32' })
  assert.equal(exported.settings.digestWindowSec, 20)
  assert.equal(exported.settings.autoDismissToasts, false)
  assert.ok(!('webhookTargets' in exported.settings), 'export must strip webhookTargets')
  assert.ok(!('workspaceRules' in exported.settings), 'export must strip workspaceRules')
  const exportJson = JSON.stringify(exported)
  assert.ok(!exportJson.includes('SENSITIVE_TARGET_URL'))
  assert.ok(!exportJson.includes('SENSITIVE_TARGET_SECRET_123'))
  assert.ok(!exportJson.includes('secret-workspace'))

  const imported = parseImportedConfig({
    schema: 'dsh-notification-config',
    schemaVersion: 1,
    settings: state,
  }, { platform: 'win32' })
  assert.equal(imported.ok, true)
  assert.equal(imported.settings.digestWindowSec, 20)
  assert.equal(imported.settings.autoDismissToasts, false)
  assert.ok(!('webhookTargets' in imported.settings), 'import must strip webhookTargets')
  assert.ok(!('workspaceRules' in imported.settings), 'import must strip workspaceRules')
  assert.ok(imported.appliedKeys.includes('digestWindowSec'))
  assert.ok(imported.appliedKeys.includes('autoDismissToasts'))
  assert.ok(imported.ignoredKeys.includes('webhookTargets'))
  assert.ok(imported.ignoredKeys.includes('workspaceRules'))
  const importJson = JSON.stringify(imported)
  assert.ok(!importJson.includes('SENSITIVE_TARGET_URL'))
  assert.ok(!importJson.includes('SENSITIVE_TARGET_SECRET_123'))
  assert.ok(!importJson.includes('secret-workspace'))
})

// ── 4. health.js: 0.8.0 diagnostic report redaction ─────────────────────────

test('0.8.0 buildDiagnosticReport emits counts/booleans only and never leaks target URLs, secrets, or workspace paths', () => {
  const report = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: 'OK' },
    probe: { aumid: 'DshNotification', setting: 'Enabled' },
    psOk: true,
    lastDelivery: { ok: true, code: 0 },
    pluginVersion: '0.8.0',
    platform: 'win32',
    settingsSummary: {
      webhookTargets: [
        { id: 't1', name: 'PrivateSecretTargetName', enabled: true, url: 'https://hooks.example.com/LEAK_URL_TOKEN', secret: 'LEAK_SECRET_KEY' },
        { id: 't2', name: 'DisabledTarget', enabled: false, url: 'https://hooks.example.com/OTHER_TOKEN', secret: 'OTHER_SECRET' },
        { id: 't3', name: 'SecondEnabled', enabled: true, url: 'https://hooks.example.com/THIRD_TOKEN', secret: 'THIRD_SECRET' },
      ],
      digestWindowSec: 15,
      autoDismissToasts: false,
      workspaceRules: {
        'C:/Users/Alice/super-secret-repo': 'muted',
        '/home/bob/confidential-app': 'urgent-only',
      },
    },
  })

  assert.ok(report.includes('webhookTargetsEnabledCount: 2'), report)
  assert.ok(report.includes('digestWindowSec: 15'), report)
  assert.ok(report.includes('autoDismissToasts: off'), report)
  assert.ok(report.includes('workspaceRulesCount: 2'), report)

  for (const sensitive of [
    'LEAK_URL_TOKEN',
    'LEAK_SECRET_KEY',
    'PrivateSecretTargetName',
    'super-secret-repo',
    'confidential-app',
    'Alice',
    'bob',
  ]) {
    assert.ok(!report.includes(sensitive), `diagnostic report leaked ${sensitive}`)
  }

  // Explicit top-level count overrides work too
  const explicitReport = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: 'OK' },
    probe: { aumid: 'DshNotification' },
    psOk: true,
    lastDelivery: null,
    webhookTargetsEnabledCount: 3,
    digestWindowSec: 30,
    autoDismissToasts: true,
    workspaceRulesCount: 7,
  })
  assert.ok(explicitReport.includes('webhookTargetsEnabledCount: 3'))
  assert.ok(explicitReport.includes('digestWindowSec: 30'))
  assert.ok(explicitReport.includes('autoDismissToasts: on'))
  assert.ok(explicitReport.includes('workspaceRulesCount: 7'))
})
