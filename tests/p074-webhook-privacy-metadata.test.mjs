// origin: deepseek-v4.1-flash/w1-webhook-privacy | 2026-12-27T00:00:00+08:00 | 0.7.4 W1: redactSecrets + ptcPreview + webhook metadata-only outbound privacy tests
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { redactSecrets } from '../toast-text.js'
import { buildWebhookPayload, sendWebhookNotification, createWebhookSender, createWebhookTelemetry } from '../webhook.js'
import { createDelivery } from '../delivery.js'
import { th } from '../i18n.js'

const mod = await import('../index.js')
const T = mod.__test
const fmt = T.format

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(fn, { label = 'condition', timeoutMs = 3000 } = {}) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return
    await delay(10)
  }
  assert.fail('timed out waiting for ' + label)
}

function makeDeliveryHarness(overrides = {}) {
  const sends = []
  const fetchFn = async (url, init = {}) => {
    sends.push({ url: String(url), init })
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => '' }
  }
  const telemetry = createWebhookTelemetry()
  const sender = createWebhookSender({ maxRetries: 0, jitterFn: () => 0, sleepFn: async () => {} })
  const webEvents = []
  const host = {
    MUTED_SESSIONS: [],
    ALLOWED_TYPES: ['success', 'approval', 'needs-input', 'error', 'idle'],
    TYPES_MODE: 'all',
    CLICK_ENABLED: false,
    PAUSE_BUTTONS: false,
    APPROVAL_BUTTONS: false,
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
    WEBHOOK_URL: 'https://hooks.example.com/privacy',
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
    webhookFetchOverride: fetchFn,
    webhookAllowLoopbackOverride: true,
    actionDiag: () => {},
    diag: () => {},
    auditLine: () => {},
    auditSuppressed: () => {},
    appendIidToActionUrl: (url) => url,
    activeChannel: 'web',
    SOUND_VOLUME: 100,
    effectiveLanguage: 'zh',
    audioFor: () => 'none',
    buildToastTagAndGroup: () => ({ tag: 'dshnotify-test', group: 'dshnotify-test' }),
    webEventQueue: {
      push(entry) {
        const seq = webEvents.length + 1
        const stored = { ...entry, seq }
        webEvents.push(stored)
        return stored
      },
    },
    lastDelivery: null,
    ...overrides,
  }
  const delivery = createDelivery(host)
  return { host, delivery, sends, webEvents, telemetry, sender }
}

async function runDelivery(formatted, { sessionId = 'sess-e2e', hostOverrides, deliverOpts = {} } = {}) {
  const fx = makeDeliveryHarness(hostOverrides)
  try {
    await fx.delivery.deliverTyped(formatted, { sessionId, ...deliverOpts })
    await waitFor(() => fx.sends.length >= 1, { label: 'webhook send' })
    const raw = fx.sends[0].init.body
    return { wire: JSON.parse(raw), raw, webEvents: fx.webEvents, sends: fx.sends }
  } finally {
    fx.sender.dispose()
  }
}

function ptcRec(command) {
  return {
    raw: JSON.stringify({ command }),
    hash: '0123456789abcdef',
    at: Date.now(),
    sessionId: 'sess-ptc-privacy',
    toolName: 'Bash',
    origin: 'ptc',
  }
}

// ── 1. redactSecrets unit coverage ──────────────────────────────────────────

test('redactSecrets: CLI flags, Bearer, known secret prefixes, key=value/key: value', () => {
  // CLI flags (including escaped quotes with spaces)
  assert.equal(redactSecrets('curl --token=SECRET123 https://x'), 'curl --token=*** https://x')
  assert.equal(redactSecrets('run --api-key abcd1234 --password hunter2 --secret "two words"'), 'run --api-key *** --password *** --secret ***')
  assert.equal(redactSecrets('mysql -p x --passwd=hunter2'), 'mysql -p x --passwd=***')
  assert.equal(redactSecrets('cli --access-key=AK123456 --auth abcdef --credential cred123'), 'cli --access-key=*** --auth *** --credential ***')
  const bs = String.fromCharCode(92)
  assert.equal(redactSecrets(`curl --token="a${bs}" bSecret99" https://x`), 'curl --token=*** https://x')
  assert.equal(redactSecrets(`curl --auth="a${bs}" bSecret99" https://x`), 'curl --auth=*** https://x')

  // Bearer tokens
  assert.equal(redactSecrets('Authorization: Bearer abcdef123456'), 'Authorization: Bearer ***')
  assert.equal(redactSecrets('header bearer A1b2C3d4E5f6G7'), 'header bearer ***')

  // Known prefix shapes
  assert.equal(redactSecrets('sk-abcdefgh12345678'), '***')
  assert.equal(redactSecrets('gho_ABCDEF123456'), '***')
  assert.equal(redactSecrets('ghu_ABCDEF123456'), '***')
  assert.equal(redactSecrets('ghs_ABCDEF123456'), '***')
  assert.equal(redactSecrets('github_pat_11ABCDEF1234567890'), '***')
  assert.equal(redactSecrets('xoxb-123-456-abcdef'), '***')
  assert.equal(redactSecrets('xoxp-123-456-abcdef'), '***')
  assert.equal(redactSecrets('AKIAABCDEFGHIJKLMNOP'), '***')

  // Inline key=value and key: value
  assert.equal(redactSecrets('password=hunter2'), 'password=***')
  assert.equal(redactSecrets('secret: topsecret'), 'secret: ***')
  assert.equal(redactSecrets('API_KEY=abc123'), 'API_KEY=***')
  assert.equal(redactSecrets('access_token=tok123 refresh-token: ref456'), 'access_token=*** refresh-token: ***')
  assert.equal(redactSecrets('auth_token=aaa client_secret=bbb webhook_secret=ccc'), 'auth_token=*** client_secret=*** webhook_secret=***')
  assert.equal(redactSecrets('passwd=xyz token=abc secret="quoted value"'), 'passwd=*** token=*** secret=***')
  assert.equal(redactSecrets('https://api.example.com/x?token=URLSECRET123&api_key=URLKEY456'), 'https://api.example.com/x?token=***&api_key=***')

  // Normal CJK / ASCII prose must stay untouched (careful prefix boundaries)
  const prose = '已完成 3 个文件；npm run test 通过，curl https://example.com/get 正常，task manager 无异常。'
  assert.equal(redactSecrets(prose), prose)
  assert.equal(redactSecrets('npm install && npm run build'), 'npm install && npm run build')
  assert.equal(redactSecrets('dataset-task-scheduler'), 'dataset-task-scheduler')
  assert.equal(redactSecrets(null), '')
  assert.equal(redactSecrets(undefined), '')
})

test('redactSecrets: multiple secrets in one string all masked while prose survives', () => {
  const input = 'ERROR: login failed for alice using Bearer ABCDEF123456 and password=topsecret99 (sk-abcdef12345678, AKIAABCDEFGHIJKLMNOP)'
  const out = redactSecrets(input)
  for (const leak of ['ABCDEF123456', 'topsecret99', 'sk-abcdef12345678', 'AKIAABCDEFGHIJKLMNOP']) {
    assert.ok(!out.includes(leak), 'leaked ' + leak + ' -> ' + out)
  }
  assert.ok(out.includes('login failed for alice'), 'normal prose preserved: ' + out)
  assert.ok(out.includes('***'))
})

// ── 2. ptcPreview redaction before truncation ───────────────────────────────

test('ptcPreview: redacts secrets before 80-char truncation (same caliber as commandPreview)', () => {
  const secretCmd = 'curl -H "Authorization: Bearer abcdefgh12345678" --token=SUPERSECRET123 https://example.com'
  const preview = T.ptcPreview(ptcRec(secretCmd), false)
  assert.ok(preview.includes('Bearer ***'), preview)
  assert.ok(preview.includes('--token=***'), preview)
  assert.ok(!preview.includes('abcdefgh12345678'))
  assert.ok(!preview.includes('SUPERSECRET123'))
  assert.ok(Array.from(preview).length <= 80)
  assert.equal(preview, T.commandPreview(JSON.stringify({ command: secretCmd })), 'ptcPreview matches commandPreview caliber')

  // Normal non-secret strings are unchanged vs sanitizeForToast + slice.
  const normal = 'echo hello world'
  assert.equal(T.ptcPreview(ptcRec(normal), false), T.sanitizeForToast(normal).slice(0, 80))

  // Secret crossing the 80-codepoint boundary must not leak its prefix.
  const boundaryCmd = 'a'.repeat(55) + ' --token=' + 'X'.repeat(40)
  const boundaryPreview = T.ptcPreview(ptcRec(boundaryCmd), false)
  assert.ok(boundaryPreview.includes('--token=***'), boundaryPreview)
  assert.ok(!boundaryPreview.includes('X'), 'boundary secret must not leak partial prefix: ' + boundaryPreview)
})

// ── 3. webhook.js payload + custom template redaction ───────────────────────

test('buildWebhookPayload: redacts title/subtitle/body across all templates and text/card formats', () => {
  const titleSecret = 'TITLESECRET123'
  const subtitleSecret = 'SUBSECRET456'
  const bodySecret = 'BODYSECRET789'
  const skSecret = 'sk-SKLEAK12345678'
  const templates = ['generic', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack', 'bark', 'ntfy']
  const formats = ['text', 'card']
  for (const template of templates) {
    for (const payloadFormat of formats) {
      const payload = buildWebhookPayload({
        template,
        payloadFormat,
        kind: 'success',
        title: 'Title --token=' + titleSecret,
        subtitle: 'Sub Bearer ' + subtitleSecret,
        body: 'Body password=' + bodySecret + ' ' + skSecret,
        timestamp: '2026-12-27T00:00:00.000Z',
      })
      const wire = payload.body
      for (const leak of [titleSecret, subtitleSecret, bodySecret, skSecret]) {
        assert.ok(!wire.includes(leak), `${template}/${payloadFormat} leaked ${leak}: ${wire}`)
      }
      assert.ok(wire.includes('***'), `${template}/${payloadFormat} must show masking marker: ${wire}`)
    }
  }
})

test('buildWebhookPayload: redacts before truncation so boundary secrets never leak prefixes', () => {
  const payload = buildWebhookPayload({
    template: 'generic',
    kind: 'success',
    title: 't'.repeat(120) + ' --token=' + 'Z'.repeat(40),
    subtitle: '',
    body: 'b'.repeat(220) + ' password=' + 'Q'.repeat(40),
    timestamp: 'fixed',
  })
  const parsed = JSON.parse(payload.body)
  assert.ok(!parsed.title.includes('Z'), 'title boundary secret leaked: ' + parsed.title)
  assert.ok(parsed.title.includes('--token=***'), parsed.title)
  assert.ok(!parsed.summary.includes('Q'), 'body boundary secret leaked: ' + parsed.summary)
  assert.ok(parsed.summary.includes('password=***'), parsed.summary)

  // kind / timestamp outbound display fields are also redacted.
  const other = JSON.parse(buildWebhookPayload({
    template: 'generic',
    kind: 'error secret:KINDSECRET999',
    title: 'T',
    timestamp: 'password=TIMESECRET999',
  }).body)
  assert.ok(!other.kind.includes('KINDSECRET999'))
  assert.ok(!other.timestamp.includes('TIMESECRET999'))
})

test('sendWebhookNotification custom template: redacts title/body/type/session before rendering', async () => {
  const captures = []
  const fetchFn = async (url, init = {}) => {
    captures.push({ url: String(url), init })
    return { ok: true, status: 200, headers: { get: () => null } }
  }
  const result = await sendWebhookNotification({
    url: 'https://hooks.example.com/custom-privacy',
    template: 'generic',
    customTemplate: '{"title":"{{title}}","body":"{{body}}","type":"{{type}}","session":"{{session}}"}',
    title: 'T --token=TITLETOK999',
    subtitle: 'S',
    body: 'Body password=BODYTOK999 sk-BODYSK12345678',
    kind: 'success token=KINDTOK999',
    session: 'sess sk-SESSIONSK12345678',
    fetchFn,
    maxRetries: 0,
  })
  assert.equal(result.ok, true)
  assert.equal(captures.length, 1)
  const raw = captures[0].init.body
  for (const leak of ['TITLETOK999', 'BODYTOK999', 'BODYSK12345678', 'KINDTOK999', 'SESSIONSK12345678']) {
    assert.ok(!raw.includes(leak), 'custom template leaked ' + leak + ': ' + raw)
  }
  assert.ok(raw.includes('***'), raw)
})

// ── 4. format* -> deliverTyped -> Webhook capture (metadata-only body) ──────

test('E2E success: webhook sends duration + tool digest metadata only; local toast keeps reply preview', async () => {
  const draft = 'AI reply body DRAFT_SECRET_REPLY sk-DRAFTLEAK12345678'
  const formatted = fmt.formatCompletion('MySession', draft, '1m 12s · pwsh ×2')
  assert.ok(formatted.body.includes('DRAFT_SECRET_REPLY'), 'local toast body must keep AI reply preview')
  assert.ok(formatted.body.includes('1m 12s · pwsh ×2'))
  assert.equal(formatted.webhookBody, '1m 12s · pwsh ×2')

  const { wire, raw, webEvents } = await runDelivery(formatted, { sessionId: 'sess-success-e2e' })
  assert.equal(wire.kind, 'success')
  assert.equal(wire.summary, '1m 12s · pwsh ×2')
  assert.ok(!raw.includes('DRAFT_SECRET_REPLY'), 'webhook must never send AI reply text: ' + raw)
  assert.ok(!raw.includes('DRAFTLEAK'), 'webhook must not leak secret from reply')
  assert.equal(webEvents.length, 1, 'local web queue still receives the notification')
  assert.ok(webEvents[0].body.includes('DRAFT_SECRET_REPLY'), 'local delivery keeps reply preview')
})

test('E2E success: no meta uses fixed localized fallback; reply text never leaves', async () => {
  const fallback = th('zh', 'host.completion.bodyFallback')
  const formatted = fmt.formatCompletion('MySession', 'PLAIN_REPLY_SECRET_TEXT')
  assert.ok(formatted.body.includes('PLAIN_REPLY_SECRET_TEXT'))
  assert.equal(formatted.webhookBody, fallback)
  assert.ok(!formatted.webhookBody.includes('PLAIN_REPLY_SECRET_TEXT'))

  const { wire, raw } = await runDelivery(formatted, { sessionId: 'sess-success-fallback-e2e' })
  assert.equal(wire.summary, fallback)
  assert.ok(!raw.includes('PLAIN_REPLY_SECRET_TEXT'))
})

test('E2E needs-input: question text and option labels never reach Webhook; fixed tool template only', async () => {
  const question = 'SECRET_QUESTION_TEXT 确认删除生产数据？'
  const optionA = 'SECRET_OPTION_LABEL_A'
  const optionB = 'SECRET_OPTION_LABEL_B'
  const expected = th('zh', 'host.needsInput.bodyFallback', { tool: 'ask_user_question' })
  const formatted = fmt.formatNeedsInput(
    'AskSession',
    [{ question, options: [{ label: optionA }, { label: optionB }] }],
    'ask_user_question',
    false,
  )
  assert.ok(formatted.body.includes('SECRET_QUESTION_TEXT'), 'local toast keeps question')
  assert.ok(formatted.body.includes(optionA), 'local toast keeps options')
  assert.equal(formatted.webhookBody, expected)
  assert.ok(!formatted.webhookBody.includes('SECRET_QUESTION_TEXT'))
  assert.ok(!formatted.webhookBody.includes(optionA))

  const { wire, raw, webEvents } = await runDelivery(formatted, { sessionId: 'sess-needs-input-e2e' })
  assert.equal(wire.summary, expected)
  for (const leak of ['SECRET_QUESTION_TEXT', optionA, optionB]) {
    assert.ok(!raw.includes(leak), 'webhook leaked needs-input content ' + leak + ': ' + raw)
  }
  assert.ok(webEvents[0].body.includes('SECRET_QUESTION_TEXT'), 'local delivery keeps question preview')
})

test('E2E approval: justification and appended command preview never reach Webhook; fixed fallback only', async () => {
  const justification = 'SECRET_APPROVAL_JUSTIFICATION'
  const fallback = th('zh', 'host.approval.bodyFallback')
  const formatted = fmt.formatApproval('Bash', 'escalate sandbox to danger-full-access: ' + justification, 'zh')
  assert.equal(formatted.body, justification, 'local approval toast may keep a short non-jargon reason')
  assert.equal(formatted.webhookBody, fallback)
  assert.ok(!formatted.webhookBody.includes(justification))

  // approval-flow.js appends the redacted preview into `body` only via spread; webhookBody stays fixed.
  const preview = 'curl -H "Authorization: Bearer RAW_APPROVAL_SECRET" https://api.example.com/private'
  const withPreview = { ...formatted, body: formatted.body + ' · 将执行：' + preview }
  assert.ok(withPreview.body.includes('RAW_APPROVAL_SECRET'), 'local toast keeps command preview')
  assert.equal(withPreview.webhookBody, fallback)

  const { wire, raw, webEvents } = await runDelivery(withPreview, { sessionId: 'sess-approval-e2e' })
  assert.equal(wire.summary, fallback)
  for (const leak of [justification, 'RAW_APPROVAL_SECRET', 'curl', 'api.example.com', '将执行']) {
    assert.ok(!raw.includes(leak), 'webhook leaked approval content ' + leak + ': ' + raw)
  }
  assert.equal(webEvents[0].body, withPreview.body, 'local delivery keeps preview body unchanged')
})

test('E2E error/blocked/max-tokens/aborted: raw error.message, draftText and hook reason never reach Webhook', async () => {
  const fallback = th('zh', 'host.problem.bodyFallback')
  const maxTokensBody = th('zh', 'host.problem.maxTokensBody')

  // error : raw reason.error.message + secret-bearing draft
  const rawErrorMessage = 'RAW_ERROR_MESSAGE_SECRET password=ERRPASS123456'
  const errFormatted = fmt.formatTurnProblem(
    { kind: 'error', error: { code: 'E_PRIV', message: rawErrorMessage } },
    'ErrSession',
    'ERROR_DRAFT_SECRET',
  )
  assert.ok(errFormatted.body.includes('RAW_ERROR_MESSAGE_SECRET'), 'local toast keeps raw error message')
  assert.equal(errFormatted.webhookBody, fallback)
  assert.ok(!errFormatted.webhookBody.includes('RAW_ERROR_MESSAGE_SECRET'))
  assert.ok(!errFormatted.webhookBody.includes('ERROR_DRAFT_SECRET'))

  const errRun = await runDelivery(errFormatted, { sessionId: 'sess-error-e2e' })
  assert.equal(errRun.wire.summary, fallback)
  assert.ok(errRun.wire.title.includes('E_PRIV'), 'error code stays in title')
  for (const leak of ['RAW_ERROR_MESSAGE_SECRET', 'ERROR_DRAFT_SECRET', 'ERRPASS123456']) {
    assert.ok(!errRun.raw.includes(leak), 'webhook leaked error content ' + leak + ': ' + errRun.raw)
  }

  // blocked : draftText is local-only
  const blockedFormatted = fmt.formatTurnProblem({ kind: 'blocked' }, 'BlockSession', 'BLOCKED_DRAFT_SECRET')
  assert.ok(blockedFormatted.body.includes('BLOCKED_DRAFT_SECRET'), 'local toast keeps blocked draft text')
  assert.equal(blockedFormatted.webhookBody, fallback)
  const blockedRun = await runDelivery(blockedFormatted, { sessionId: 'sess-blocked-e2e' })
  assert.equal(blockedRun.wire.summary, fallback)
  assert.ok(!blockedRun.raw.includes('BLOCKED_DRAFT_SECRET'))

  // max-tokens : fixed localizable body both locally and outbound
  const mtFormatted = fmt.formatTurnProblem({ kind: 'max-tokens' }, 'MtSession', 'MT_DRAFT_SECRET')
  assert.equal(mtFormatted.body, maxTokensBody)
  assert.equal(mtFormatted.webhookBody, maxTokensBody)
  assert.ok(!mtFormatted.webhookBody.includes('MT_DRAFT_SECRET'))

  // aborted hook : local reason text preserved locally, fixed fallback outbound
  const abortedFormatted = fmt.formatTurnProblem(
    { kind: 'aborted', reason: { kind: 'hook', reason: 'deepseek-account/signed-out' } },
    'AbortedSession',
    'ABORT_DRAFT_SECRET',
  )
  assert.ok(abortedFormatted.body.includes('signed-out'), 'local toast keeps hook reason')
  assert.equal(abortedFormatted.webhookBody, fallback)
  const abortedRun = await runDelivery(abortedFormatted, { sessionId: 'sess-aborted-e2e' })
  assert.equal(abortedRun.wire.summary, fallback)
  assert.ok(!abortedRun.raw.includes('signed-out'))
})

test('E2E idle: fixed localized body is safe and unchanged outbound', async () => {
  const formatted = fmt.formatIdle('IdleSession')
  assert.equal(formatted.webhookBody, formatted.body)
  assert.equal(formatted.body, th('zh', 'host.idle.body'))
  const { wire } = await runDelivery(formatted, { sessionId: 'sess-idle-e2e' })
  assert.equal(wire.kind, 'idle')
  assert.equal(wire.summary, th('zh', 'host.idle.body'))
})

// ── 5. delivery.js defense in depth: redaction + safe fallback ──────────────

test('delivery.js: redacts title/subtitle/webhookBody and never leaks synthetic raw formatted.body', async () => {
  // Plain synthetic object without webhookBody: raw body must NOT be forwarded.
  const syntheticError = {
    kind: 'error',
    title: 'Err --token=TITLETOK999',
    subtitle: 'Sub Bearer SUBSECRET999',
    body: 'SYNTHETIC_RAW_BODY_SECRET password=RAWPASS999',
  }
  const errRun = await runDelivery(syntheticError, { sessionId: 'sess-synthetic-error' })
  assert.equal(errRun.wire.summary, th('zh', 'host.problem.bodyFallback'))
  for (const leak of ['TITLETOK999', 'SUBSECRET999', 'SYNTHETIC_RAW_BODY_SECRET', 'RAWPASS999']) {
    assert.ok(!errRun.raw.includes(leak), 'delivery leaked ' + leak + ': ' + errRun.raw)
  }
  assert.ok(errRun.wire.title.includes('--token=***'), errRun.wire.title)
  assert.ok(errRun.wire.subtitle.includes('Bearer ***'), errRun.wire.subtitle)

  // Explicit webhookBody carrying a secret is still redacted at delivery time.
  const syntheticSuccess = {
    kind: 'success',
    title: 'Title --token=TITLESECRET999',
    subtitle: 'Sub Bearer SUBSECRET999',
    body: 'LOCAL_BODY_SHOULD_NOT_GO_OUT',
    webhookBody: 'meta password=WEBHOOKPASS999 sk-WEBHOOKSK12345678',
  }
  const okRun = await runDelivery(syntheticSuccess, { sessionId: 'sess-synthetic-success' })
  assert.equal(okRun.wire.summary, 'meta password=*** ***')
  for (const leak of ['TITLESECRET999', 'SUBSECRET999', 'LOCAL_BODY_SHOULD_NOT_GO_OUT', 'WEBHOOKPASS999', 'WEBHOOKSK12345678']) {
    assert.ok(!okRun.raw.includes(leak), 'delivery leaked ' + leak + ': ' + okRun.raw)
  }

  // idle synthetic (no webhookBody) keeps its fixed-template body for backward compatibility.
  const idleRun = await runDelivery(
    { kind: 'idle', title: 'Idle', subtitle: 'Sub', body: 'fixed idle body' },
    { sessionId: 'sess-synthetic-idle' },
  )
  assert.equal(idleRun.wire.summary, 'fixed idle body')
})

test('delivery.js: redacts title and subtitle before persisting to historyStore', async () => {
  const savedHistory = []
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  delete process.env.DSH_NOTIFICATION_NO_TOAST
  const fx = makeDeliveryHarness({
    HISTORY_ENABLED: true,
    historyStore: {
      readFailed: false,
      add: async (entry) => { savedHistory.push(entry); return true },
      updateResult: async () => true,
      updateWebhookResult: async () => true,
    },
  })
  try {
    await fx.delivery.deliverTyped(
      {
        kind: 'success',
        title: 'Task sk-HISTSK12345678 --token=HISTTOK999',
        subtitle: 'Bearer HISTBEARER999 password=HISTPASS999',
        body: 'LOCAL_BODY_ONLY',
        webhookBody: '12s · edit ×1',
      },
      { sessionId: 'sess-history-redact' },
    )
    await waitFor(() => savedHistory.length >= 1, { label: 'historyStore.add' })
    const entry = savedHistory[0]
    for (const leak of ['HISTSK12345678', 'HISTTOK999', 'HISTBEARER999', 'HISTPASS999', 'LOCAL_BODY_ONLY']) {
      assert.ok(!entry.title.includes(leak), 'history title leaked ' + leak + ': ' + entry.title)
      assert.ok(!entry.subtitle.includes(leak), 'history subtitle leaked ' + leak + ': ' + entry.subtitle)
    }
    assert.ok(entry.title.includes('***'), entry.title)
    assert.ok(entry.title.includes('--token=***'), entry.title)
    assert.ok(entry.subtitle.includes('Bearer ***'), entry.subtitle)
    assert.ok(entry.subtitle.includes('password=***'), entry.subtitle)
  } finally {
    if (prevNoToast === undefined) delete process.env.DSH_NOTIFICATION_NO_TOAST
    else process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
    fx.sender.dispose()
  }
})
