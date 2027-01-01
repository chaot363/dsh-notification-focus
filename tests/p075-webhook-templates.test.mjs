// origin: gemini/p075-webhook-templates | 2027-01-01T00:00:00+08:00 | Unit tests for 4 new Webhook templates (telegram, serverchan, pushplus, gotify), token-secret handling, redaction, and SSRF protection

import test from 'node:test'
import assert from 'node:assert/strict'
import * as contract from '../webhook-contract.js'
import {
  WEBHOOK_TEMPLATES,
  WEBHOOK_SIGNING_TEMPLATES,
  WEBHOOK_TOKEN_SECRET_TEMPLATES,
  validateWebhookUrl,
  redactWebhookUrl,
  buildWebhookPayload,
  sendWebhookNotification,
  createWebhookTelemetry,
} from '../webhook.js'

const NEW_TEMPLATES = ['telegram', 'serverchan', 'pushplus', 'gotify']
const ALL_KINDS = ['success', 'approval', 'needs-input', 'error', 'idle']
const FIXED_TS = '2027-01-01T08:00:00.000Z'

test('contract exports 12 frozen templates, unchanged signing templates, and pushplus/gotify token-secret templates', () => {
  assert.equal(Object.isFrozen(WEBHOOK_TEMPLATES), true)
  assert.equal(Object.isFrozen(WEBHOOK_SIGNING_TEMPLATES), true)
  assert.equal(Object.isFrozen(WEBHOOK_TOKEN_SECRET_TEMPLATES), true)

  assert.equal(WEBHOOK_TEMPLATES, contract.WEBHOOK_TEMPLATES)
  assert.equal(WEBHOOK_SIGNING_TEMPLATES, contract.WEBHOOK_SIGNING_TEMPLATES)
  assert.equal(WEBHOOK_TOKEN_SECRET_TEMPLATES, contract.WEBHOOK_TOKEN_SECRET_TEMPLATES)

  assert.deepEqual([...WEBHOOK_TEMPLATES], [
    'generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack',
    'telegram', 'serverchan', 'pushplus', 'gotify',
  ])
  assert.deepEqual([...WEBHOOK_SIGNING_TEMPLATES], ['dingtalk', 'feishu'])
  assert.deepEqual([...WEBHOOK_TOKEN_SECRET_TEMPLATES], ['pushplus', 'gotify'])
})

test('telegram buildWebhookPayload: text and card formats across all event kinds', () => {
  for (const kind of ALL_KINDS) {
    const textPayload = buildWebhookPayload({
      template: 'telegram',
      kind,
      title: 'Build Finished',
      subtitle: 'workspace-a',
      body: 'All checks passed (100%) _special_ *chars* [ok]',
      timestamp: FIXED_TS,
      payloadFormat: 'text',
    })
    assert.equal(textPayload.method, 'POST')
    assert.equal(textPayload.headers['content-type'], 'application/json')
    const parsedText = JSON.parse(textPayload.body)
    assert.equal(parsedText.disable_web_page_preview, true)
    assert.equal(parsedText.parse_mode, undefined)
    assert.match(parsedText.text, /Build Finished/)
    assert.match(parsedText.text, /workspace-a/)
    assert.match(parsedText.text, /All checks passed/)

    const cardPayload = buildWebhookPayload({
      template: 'telegram',
      kind,
      title: 'Build Finished',
      subtitle: 'workspace-a',
      body: 'Special chars _*[]()~`>#+-=|{}.!',
      timestamp: FIXED_TS,
      payloadFormat: 'card',
    })
    assert.equal(cardPayload.method, 'POST')
    assert.equal(cardPayload.headers['content-type'], 'application/json')
    const parsedCard = JSON.parse(cardPayload.body)
    assert.equal(parsedCard.disable_web_page_preview, true)
    assert.equal(parsedCard.parse_mode, undefined)
    assert.ok(parsedCard.text.includes('Build Finished'))
    assert.ok(parsedCard.text.includes('workspace-a'))
    assert.ok(parsedCard.text.includes(`[${kind}]`))
  }

  // Empty fields fallback to cardDisplayTitle
  const emptyText = JSON.parse(buildWebhookPayload({ template: 'telegram', payloadFormat: 'text' }).body)
  assert.equal(emptyText.text, 'DSH Notification')
})

test('serverchan buildWebhookPayload: text and card formats across all event kinds', () => {
  for (const kind of ALL_KINDS) {
    const textPayload = buildWebhookPayload({
      template: 'serverchan',
      kind,
      title: 'Task Done',
      subtitle: 'repo-main',
      body: 'Completed 4 tests',
      timestamp: FIXED_TS,
      payloadFormat: 'text',
    })
    assert.equal(textPayload.method, 'POST')
    assert.equal(textPayload.headers['content-type'], 'application/json')
    const parsedText = JSON.parse(textPayload.body)
    assert.equal(parsedText.title, 'Task Done')
    assert.equal(parsedText.desp, 'repo-main\nCompleted 4 tests')

    const cardPayload = buildWebhookPayload({
      template: 'serverchan',
      kind,
      title: 'Task Done',
      subtitle: 'repo-main',
      body: 'Completed 4 tests',
      timestamp: FIXED_TS,
      payloadFormat: 'card',
    })
    const parsedCard = JSON.parse(cardPayload.body)
    assert.equal(parsedCard.title, 'Task Done')
    assert.equal(
      parsedCard.desp,
      `**Task Done**\n\nrepo-main\nCompleted 4 tests\n\n\`${kind}\` · ${FIXED_TS}`,
    )
  }
})

test('pushplus buildWebhookPayload: text/card formats and optional secret token in JSON body', () => {
  for (const kind of ALL_KINDS) {
    const textNoSecret = buildWebhookPayload({
      template: 'pushplus',
      kind,
      title: 'Approval Needed',
      subtitle: 'deploy-prod',
      body: 'Confirm release',
      timestamp: FIXED_TS,
      payloadFormat: 'text',
    })
    assert.equal(textNoSecret.method, 'POST')
    assert.equal(textNoSecret.headers['content-type'], 'application/json')
    const parsedText = JSON.parse(textNoSecret.body)
    assert.equal(parsedText.title, 'Approval Needed')
    assert.equal(parsedText.content, 'deploy-prod\nConfirm release')
    assert.equal(parsedText.template, 'txt')
    assert.equal(Object.prototype.hasOwnProperty.call(parsedText, 'token'), false)

    const cardWithSecret = buildWebhookPayload({
      template: 'pushplus',
      kind,
      title: 'Approval Needed',
      subtitle: 'deploy-prod',
      body: 'Confirm release',
      timestamp: FIXED_TS,
      payloadFormat: 'card',
      secret: 'pp_test_token_98765',
    })
    const parsedCard = JSON.parse(cardWithSecret.body)
    assert.equal(parsedCard.title, 'Approval Needed')
    assert.equal(
      parsedCard.content,
      `### Approval Needed\n\ndeploy-prod\nConfirm release\n\n> ${kind} · ${FIXED_TS}`,
    )
    assert.equal(parsedCard.template, 'markdown')
    assert.equal(parsedCard.token, 'pp_test_token_98765')
  }

  // Empty secret omits token
  const emptySecret = JSON.parse(buildWebhookPayload({
    template: 'pushplus',
    title: 'Hello',
    secret: '',
  }).body)
  assert.equal(Object.prototype.hasOwnProperty.call(emptySecret, 'token'), false)
})

test('gotify buildWebhookPayload: priority mapping, X-Gotify-Key header, and markdown card extras', () => {
  const expectedPriorities = {
    approval: 8,
    error: 8,
    'needs-input': 6,
    success: 4,
    idle: 4,
    digest: 4,
  }

  for (const [kind, expectedPriority] of Object.entries(expectedPriorities)) {
    const textNoSecret = buildWebhookPayload({
      template: 'gotify',
      kind,
      title: 'Agent Alert',
      subtitle: 'sess-1',
      body: 'Needs review',
      timestamp: FIXED_TS,
      payloadFormat: 'text',
    })
    assert.equal(textNoSecret.method, 'POST')
    assert.equal(textNoSecret.headers['content-type'], 'application/json')
    assert.equal(Object.prototype.hasOwnProperty.call(textNoSecret.headers, 'X-Gotify-Key'), false)
    const parsedText = JSON.parse(textNoSecret.body)
    assert.equal(parsedText.title, 'Agent Alert')
    assert.equal(parsedText.message, 'sess-1\nNeeds review')
    assert.equal(parsedText.priority, expectedPriority)
    assert.equal(parsedText.extras, undefined)

    const cardWithSecret = buildWebhookPayload({
      template: 'gotify',
      kind,
      title: 'Agent Alert',
      subtitle: 'sess-1',
      body: 'Needs review',
      timestamp: FIXED_TS,
      payloadFormat: 'card',
      secret: 'AGotifyAppToken123',
    })
    assert.equal(cardWithSecret.headers['X-Gotify-Key'], 'AGotifyAppToken123')
    const parsedCard = JSON.parse(cardWithSecret.body)
    assert.equal(parsedCard.title, 'Agent Alert')
    assert.equal(parsedCard.priority, expectedPriority)
    assert.deepEqual(parsedCard.extras, { 'client::display': { contentType: 'text/markdown' } })
    assert.equal(
      parsedCard.message,
      `**Agent Alert**\n\nsess-1\nNeeds review\n\n\`${kind}\` · ${FIXED_TS}`,
    )
  }
})

test('secret redaction in title/subtitle/body and URL redaction for all 4 new templates', () => {
  const syntheticGhp = ['ghp', '1234567890abcdef1234567890abcdef1234'].join('_')
  const syntheticSk = ['sk', '1234567890abcdef1234567890abcdef'].join('-')

  for (const template of NEW_TEMPLATES) {
    for (const payloadFormat of ['text', 'card']) {
      const payload = buildWebhookPayload({
        template,
        kind: 'error',
        title: `Failed with ${syntheticGhp}`,
        subtitle: `Key ${syntheticSk}`,
        body: `Leak check ${syntheticGhp} and ${syntheticSk}`,
        timestamp: FIXED_TS,
        payloadFormat,
      })
      assert.equal(payload.body.includes(syntheticGhp), false, `${template}/${payloadFormat} must redact ghp token`)
      assert.equal(payload.body.includes(syntheticSk), false, `${template}/${payloadFormat} must redact sk token`)
    }
  }

  // URL redaction must strip bot tokens, chat_id, SendKey, and ?token= completely
  const tgUrl = 'https://api.telegram.org/bot123456789:AAH_super_secret_bot_token/sendMessage?chat_id=-100999888'
  assert.equal(redactWebhookUrl(tgUrl), 'https://api.telegram.org/...')
  assert.equal(redactWebhookUrl(tgUrl).includes('AAH_super_secret_bot_token'), false)
  assert.equal(redactWebhookUrl(tgUrl).includes('-100999888'), false)

  const scUrl = 'https://sctapi.ftqq.com/SCT999888secretSendKey.send'
  assert.equal(redactWebhookUrl(scUrl), 'https://sctapi.ftqq.com/...')
  assert.equal(redactWebhookUrl(scUrl).includes('SCT999888secretSendKey'), false)

  const ppUrl = 'https://www.pushplus.plus/send?token=pushplus_secret_xyz'
  assert.equal(redactWebhookUrl(ppUrl), 'https://www.pushplus.plus/...')
  assert.equal(redactWebhookUrl(ppUrl).includes('pushplus_secret_xyz'), false)

  const gotifyUrl = 'https://gotify.example.com/message?token=gotify_secret_abc'
  assert.equal(redactWebhookUrl(gotifyUrl), 'https://gotify.example.com/...')
  assert.equal(redactWebhookUrl(gotifyUrl).includes('gotify_secret_abc'), false)
})

test('SSRF guard blocks loopback/private/metadata URLs for all 4 new templates unless allowLoopbackHttp is enabled', async () => {
  const blockedAlways = [
    'https://10.0.0.5/message',
    'https://192.168.1.10/send',
    'https://169.254.169.254/latest/meta-data',
    'https://metadata.google.internal/computeMetadata/v1/',
  ]
  const loopbackUrl = 'http://127.0.0.1:8080/message'

  for (const template of NEW_TEMPLATES) {
    for (const badUrl of [...blockedAlways, loopbackUrl]) {
      let fetchCalled = false
      const res = await sendWebhookNotification({
        url: badUrl,
        template,
        title: 'Test',
        fetchFn: async () => {
          fetchCalled = true
          return { ok: true, status: 200 }
        },
      })
      assert.equal(res.ok, false, `${template} should block ${badUrl}`)
      assert.equal(fetchCalled, false, `${template} must not call fetch for ${badUrl}`)
    }

    // With allowLoopbackHttp: true, loopback is allowed, while private/metadata remain blocked
    assert.equal(validateWebhookUrl(loopbackUrl, { allowLoopbackHttp: true }).ok, true)
    assert.equal(validateWebhookUrl('https://169.254.169.254/latest', { allowLoopbackHttp: true }).ok, false)
    assert.equal(validateWebhookUrl('https://10.0.0.5/message', { allowLoopbackHttp: true }).ok, false)

    let loopbackCalled = false
    const okRes = await sendWebhookNotification({
      url: loopbackUrl,
      template,
      title: 'Local Dev Test',
      allowLoopbackHttp: true,
      fetchFn: async () => {
        loopbackCalled = true
        return { ok: true, status: 200 }
      },
    })
    assert.equal(okRes.ok, true, `${template} should allow loopback when allowLoopbackHttp=true`)
    assert.equal(loopbackCalled, true)
  }
})

test('sendWebhookNotification sends clean headers/body and never leaks secrets in errors or telemetry', async () => {
  const pushplusSecret = 'pp_ultra_secret_token_999'
  const gotifySecret = 'gt_ultra_secret_key_888'
  const captured = []

  // 1. PushPlus success: token sent in JSON body, not in returned result
  const ppRes = await sendWebhookNotification({
    url: 'https://www.pushplus.plus/send',
    template: 'pushplus',
    kind: 'approval',
    title: 'Approve Command',
    body: 'npm test',
    payloadFormat: 'card',
    secret: pushplusSecret,
    fetchFn: async (url, init) => {
      captured.push({ url, init })
      return { ok: true, status: 200 }
    },
  })
  assert.equal(ppRes.ok, true)
  assert.equal(ppRes.host, 'www.pushplus.plus')
  assert.equal(JSON.stringify(ppRes).includes(pushplusSecret), false)
  const ppBody = JSON.parse(captured[0].init.body)
  assert.equal(ppBody.token, pushplusSecret)
  assert.equal(ppBody.template, 'markdown')

  // 2. Gotify HTTP 401 failure: X-Gotify-Key sent in header, zero leakage in error result or telemetry
  const gotifyRes = await sendWebhookNotification({
    url: 'https://gotify.example.com/message',
    template: 'gotify',
    kind: 'error',
    title: 'Build Failed',
    body: 'Exit code 1',
    payloadFormat: 'card',
    secret: gotifySecret,
    maxRetries: 0,
    fetchFn: async (url, init) => {
      captured.push({ url, init })
      return { ok: false, status: 401 }
    },
  })
  assert.equal(gotifyRes.ok, false)
  assert.equal(gotifyRes.status, 401)
  assert.equal(gotifyRes.error, 'http-401')
  assert.equal(gotifyRes.host, 'gotify.example.com')
  assert.equal(JSON.stringify(gotifyRes).includes(gotifySecret), false)
  assert.equal(captured[1].init.headers['X-Gotify-Key'], gotifySecret)
  const gotifyBody = JSON.parse(captured[1].init.body)
  assert.equal(gotifyBody.priority, 8)
  assert.deepEqual(gotifyBody.extras, { 'client::display': { contentType: 'text/markdown' } })

  // 3. Invalid secret (control chars) fails closed with invalid-secret and no secret leakage
  const badSecret = `bad\n${gotifySecret}`
  const invalidRes = await sendWebhookNotification({
    url: 'https://gotify.example.com/message',
    template: 'gotify',
    title: 'Test',
    secret: badSecret,
    fetchFn: async () => {
      throw new Error('should not be called')
    },
  })
  assert.equal(invalidRes.ok, false)
  assert.equal(invalidRes.error, 'invalid-secret')
  assert.equal(JSON.stringify(invalidRes).includes(gotifySecret), false)

  // 4. Telemetry never stores raw secret
  const telemetry = createWebhookTelemetry()
  telemetry.recordDecision('failed', gotifyRes.error)
  const snap = telemetry.snapshot()
  assert.equal(snap.counters.failed, 1)
  assert.equal(JSON.stringify(snap).includes(gotifySecret), false)
})
