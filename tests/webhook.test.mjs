// origin: deepseek-v4.1-flash/w071p-webhook-mod | 2026-12-26T00:00:00+08:00 | 测试：离席元数据-only Webhook 模块（URL/SSRF 校验、脱敏、门控、8 模板、硬超时、有界队列）

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  WEBHOOK_TEMPLATES,
  WEBHOOK_TRIGGERS,
  WEBHOOK_EVENT_KINDS,
  WEBHOOK_PAYLOAD_FORMATS,
  WEBHOOK_QUIET_POLICIES,
  validateWebhookKinds,
  MAX_WEBHOOK_URL_LEN,
  MAX_WEBHOOK_SECRET_LEN,
  validateWebhookUrl,
  validateWebhookSecret,
  computeDingtalkSign,
  computeFeishuSign,
  redactWebhookUrl,
  validateWebhookCustomHeaders,
  validateWebhookCustomTemplate,
  renderWebhookCustomTemplate,
  shouldSendWebhook,
  buildWebhookPayload,
  sendWebhookNotification,
  createWebhookSender,
  createWebhookTelemetry,
} from '../webhook.js'

const tick = () => new Promise((resolve) => setImmediate(resolve))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function assertAsciiHeaders(headers) {
  for (const [key, value] of Object.entries(headers)) {
    assert.equal(typeof key, 'string')
    assert.equal(typeof value, 'string')
    assert.match(value, /^[\x00-\xFF]*$/, `header ${key} must be ByteString-safe, got ${JSON.stringify(value)}`)
    assert.ok(!/[\r\n]/.test(value), `header ${key} must not contain CR/LF`)
  }
  // Mirrors what Node fetch does when converting init.headers.
  assert.doesNotThrow(() => new Headers(headers))
}

test('constants are frozen and exact', () => {
  assert.ok(Object.isFrozen(WEBHOOK_TEMPLATES))
  assert.ok(Object.isFrozen(WEBHOOK_TRIGGERS))
  assert.deepEqual([...WEBHOOK_TEMPLATES], ['generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack', 'telegram', 'serverchan', 'pushplus', 'gotify'])
  assert.deepEqual([...WEBHOOK_TRIGGERS], ['away', 'urgent', 'always'])
  assert.equal(MAX_WEBHOOK_URL_LEN, 2048)
})

test('validateWebhookUrl accepts public https URLs', () => {
  assert.deepEqual(validateWebhookUrl('https://hooks.slack.com/services/T/B/X'), {
    ok: true,
    url: 'https://hooks.slack.com/services/T/B/X',
    host: 'hooks.slack.com',
    error: '',
  })
  const trimmed = validateWebhookUrl('  https://example.com/hook  ')
  assert.equal(trimmed.ok, true)
  assert.equal(trimmed.url, 'https://example.com/hook')
  assert.equal(trimmed.host, 'example.com')

  const withPort = validateWebhookUrl('https://example.com:8443/a?b=1')
  assert.equal(withPort.ok, true)
  assert.equal(withPort.host, 'example.com:8443')

  assert.equal(validateWebhookUrl('https://8.8.8.8/hook').ok, true)
  assert.equal(validateWebhookUrl('https://172.15.0.1/hook').ok, true)
  assert.equal(validateWebhookUrl('https://172.32.0.1/hook').ok, true)
  assert.equal(validateWebhookUrl('https://[2001:db8::1]/hook').ok, true)
})

test('validateWebhookUrl rejects malformed input without throwing', () => {
  for (const raw of [undefined, null, 123, true, {}, [], () => {}]) {
    const res = validateWebhookUrl(raw)
    assert.equal(res.ok, false)
    assert.equal(res.url, '')
    assert.equal(res.host, '')
    assert.equal(res.error, 'invalid-type')
  }
  for (const raw of ['', '   ', '\t\n']) {
    const res = validateWebhookUrl(raw)
    assert.equal(res.ok, false)
    assert.equal(res.error, 'empty')
  }
  assert.equal(validateWebhookUrl('https://example.com/' + 'a'.repeat(MAX_WEBHOOK_URL_LEN)).error, 'too-long')

  for (const raw of [
    'https://example.com/a b',
    'https://example.com/a\nb',
    'https://example.com/\u0000',
    'https://example.com/\u0085',
    'https://exa mple.com/hook',
  ]) {
    const res = validateWebhookUrl(raw)
    assert.equal(res.ok, false, raw)
    assert.equal(res.error, 'invalid-characters', raw)
  }
  assert.equal(validateWebhookUrl('not-a-url').error, 'invalid-url')
  assert.equal(validateWebhookUrl('https://').error, 'invalid-url')
  assert.equal(validateWebhookUrl('https://example.com/hook', null).ok, true)
})

test('validateWebhookUrl rejects non-http protocols', () => {
  for (const raw of [
    'ftp://example.com/x',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/plain,hi',
    'ws://example.com/x',
    'wss://example.com/x',
  ]) {
    const res = validateWebhookUrl(raw)
    assert.equal(res.ok, false, raw)
    assert.equal(res.url, '', raw)
    assert.equal(res.host, '', raw)
    assert.equal(res.error, 'invalid-protocol', raw)
  }
})

test('validateWebhookUrl requires https for non-loopback http', () => {
  for (const raw of [
    'http://example.com/hook',
    'http://127.0.0.1:8080/hook',
    'http://localhost:3000/hook',
    'http://[::1]:9000/hook',
    'http://10.0.0.1/hook',
  ]) {
    const res = validateWebhookUrl(raw)
    assert.equal(res.ok, false, raw)
    assert.equal(res.error, 'https-required', raw)
  }
})

test('validateWebhookUrl rejects embedded credentials', () => {
  for (const [raw, options] of [
    ['https://user:pass@example.com/hook', undefined],
    ['https://user@example.com/hook', undefined],
    ['http://user:pass@127.0.0.1:8080/hook', { allowLoopbackHttp: true }],
    ['https://user:pass@127.0.0.1/hook', { allowLoopbackHttp: true }],
  ]) {
    const res = validateWebhookUrl(raw, options)
    assert.equal(res.ok, false, raw)
    assert.equal(res.url, '', raw)
    assert.equal(res.host, '', raw)
    assert.equal(res.error, 'credentials-in-url', raw)
  }
})

test('validateWebhookUrl blocks metadata, link-local and private hosts by default', () => {
  const blocked = [
    'https://169.254.169.254/latest/meta-data',
    'https://169.254.1.1/',
    'https://[fe80::1]/',
    'https://[::ffff:169.254.169.254]/',
    'https://[::ffff:a9fe:a9fe]/',
    'https://[::ffff:10.0.0.1]/',
    'https://0.0.0.0/',
    'https://[::]/',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://metadata.azure.internal/',
    'https://metadata.google.internal./',
    'https://10.0.0.1/',
    'https://10.255.255.255/',
    'https://172.16.0.1/',
    'https://172.31.255.255/',
    'https://192.168.1.1/',
    'https://127.0.0.1/',
    'https://127.1.2.3/',
    'https://[::1]/',
    'https://[::ffff:7f00:1]/',
    'https://[fc00::1]/',
    'https://[fd12:3456::1]/',
    'https://localhost/',
    'https://LOCALHOST/',
    'https://localhost./',
    'https://foo.local/',
    'https://service.internal/',
    'https://2130706433/', // decimal 127.0.0.1
    'https://0x7f000001/', // hex 127.0.0.1
    'https://0177.0.0.1/', // octal 127.0.0.1
  ]
  for (const raw of blocked) {
    const res = validateWebhookUrl(raw)
    assert.equal(res.ok, false, raw)
    assert.equal(res.url, '', raw)
    assert.equal(res.host, '', raw)
    assert.equal(res.error, 'private-host-blocked', raw)
  }
})

test('allowLoopbackHttp permits only loopback hosts (and never metadata/private)', () => {
  for (const raw of [
    'http://127.0.0.1/',
    'http://127.0.0.1:8080/hook',
    'http://localhost:3000/hook',
    'http://[::1]:9000/hook',
    'https://127.0.0.1/hook',
    'https://localhost/hook',
    'https://[::1]/hook',
  ]) {
    const res = validateWebhookUrl(raw, { allowLoopbackHttp: true })
    assert.equal(res.ok, true, raw)
    assert.equal(res.error, '', raw)
  }
  const withPort = validateWebhookUrl('http://127.0.0.1:8080/hook', { allowLoopbackHttp: true })
  assert.equal(withPort.host, '127.0.0.1:8080')
  assert.equal(withPort.url, 'http://127.0.0.1:8080/hook')

  // Protocol gate stays strict: only 127.0.0.1 / localhost / [::1] over http.
  assert.equal(validateWebhookUrl('http://127.0.0.2/hook', { allowLoopbackHttp: true }).error, 'https-required')
  assert.equal(validateWebhookUrl('http://10.0.0.1/hook', { allowLoopbackHttp: true }).error, 'https-required')
  assert.equal(validateWebhookUrl('http://example.com/hook', { allowLoopbackHttp: true }).error, 'https-required')

  // The loopback flag never opens metadata or RFC1918 hosts.
  for (const raw of [
    'https://169.254.169.254/',
    'https://metadata.google.internal/',
    'https://10.0.0.1/',
    'https://192.168.1.1/',
    'https://[::ffff:169.254.169.254]/',
  ]) {
    const res = validateWebhookUrl(raw, { allowLoopbackHttp: true })
    assert.equal(res.ok, false, raw)
    assert.equal(res.error, 'private-host-blocked', raw)
  }
})

test('redactWebhookUrl strips path, query, fragment and credentials', () => {
  assert.equal(
    redactWebhookUrl('https://hooks.slack.com/services/T000/B000/SUPERSECRET?token=TOPSECRET#frag'),
    'https://hooks.slack.com/...',
  )
  assert.equal(
    redactWebhookUrl('http://127.0.0.1:8080/webhook?token=abc'),
    'http://127.0.0.1:8080/...',
  )
  const redacted = redactWebhookUrl('https://user:secret@example.com/path?token=TOPSECRET#frag')
  assert.equal(redacted, 'https://example.com/...')
  for (const secret of ['user', 'secret', 'path', 'TOPSECRET', 'token', 'frag']) {
    assert.ok(!redacted.includes(secret), `redacted URL leaked ${secret}`)
  }
  assert.equal(redactWebhookUrl('https://example.com'), 'https://example.com/...')

  for (const raw of ['', '   ', null, undefined, 123, 'not a url', 'ftp://example.com/x', 'javascript:alert(1)']) {
    assert.equal(redactWebhookUrl(raw), '', String(raw))
  }
})

test('shouldSendWebhook gating matrix', () => {
  const base = { enabled: true, url: 'https://example.com/hook' }

  // Disabled / missing URL.
  assert.equal(shouldSendWebhook({ ...base, enabled: false, trigger: 'always', isAway: true }), false)
  assert.equal(shouldSendWebhook({ ...base, url: '', trigger: 'always', isAway: true }), false)
  assert.equal(shouldSendWebhook({ ...base, url: '   ', trigger: 'always', isAway: true }), false)
  assert.equal(shouldSendWebhook({ enabled: true, trigger: 'always', isAway: true }), false)
  assert.equal(shouldSendWebhook(), false)

  // away: isAway true or kind idle.
  assert.equal(shouldSendWebhook({ ...base, trigger: 'away', kind: 'success', isAway: true }), true)
  assert.equal(shouldSendWebhook({ ...base, trigger: 'away', kind: 'idle', isAway: false }), true)
  assert.equal(shouldSendWebhook({ ...base, trigger: 'away', kind: 'success', isAway: false }), false)
  assert.equal(shouldSendWebhook({ ...base, trigger: 'away', kind: 'approval', isAway: false }), false)
  assert.equal(shouldSendWebhook({ ...base, kind: 'approval', isAway: false }), false) // default trigger is away

  // urgent: approval / error / needs-input only.
  for (const kind of ['approval', 'error', 'needs-input']) {
    assert.equal(shouldSendWebhook({ ...base, trigger: 'urgent', kind, isAway: false }), true, kind)
  }
  for (const kind of ['success', 'idle', 'unknown']) {
    assert.equal(shouldSendWebhook({ ...base, trigger: 'urgent', kind, isAway: false }), false, kind)
  }
  assert.equal(shouldSendWebhook({ ...base, trigger: 'urgent', kind: 'success', isAway: true }), false)

  // always.
  for (const kind of ['success', 'approval', 'error', 'needs-input', 'idle', 'unknown']) {
    assert.equal(shouldSendWebhook({ ...base, trigger: 'always', kind, isAway: false }), true, kind)
  }

  // Unknown trigger falls back to away.
  assert.equal(shouldSendWebhook({ ...base, trigger: 'bogus', kind: 'success', isAway: true }), true)
  assert.equal(shouldSendWebhook({ ...base, trigger: 'bogus', kind: 'idle', isAway: false }), true)
  assert.equal(shouldSendWebhook({ ...base, trigger: 'bogus', kind: 'success', isAway: false }), false)
  assert.equal(shouldSendWebhook({ ...base, trigger: 'bogus', kind: 'approval', isAway: false }), false)
})

test('buildWebhookPayload generic template shape and defaults', () => {
  const ts = '2026-01-01T00:00:00.000Z'
  const payload = buildWebhookPayload({
    template: 'generic',
    kind: 'success',
    title: 'Done',
    subtitle: 'Session A',
    body: 'Task finished',
    timestamp: ts,
  })
  assert.equal(payload.method, 'POST')
  assert.deepEqual(payload.headers, { 'content-type': 'application/json' })
  assert.deepEqual(JSON.parse(payload.body), {
    source: 'dsh-notification-focus',
    event: 'notification',
    kind: 'success',
    title: 'Done',
    subtitle: 'Session A',
    summary: 'Task finished',
    timestamp: ts,
  })

  const defaults = buildWebhookPayload()
  assert.equal(defaults.method, 'POST')
  assert.deepEqual(defaults.headers, { 'content-type': 'application/json' })
  const parsedDefaults = JSON.parse(defaults.body)
  assert.equal(parsedDefaults.source, 'dsh-notification-focus')
  assert.equal(parsedDefaults.event, 'notification')
  assert.equal(parsedDefaults.kind, 'success')
  assert.equal(parsedDefaults.title, '')
  assert.equal(parsedDefaults.subtitle, '')
  assert.equal(parsedDefaults.summary, '')
  assert.equal(typeof parsedDefaults.timestamp, 'string')
  assert.ok(!Number.isNaN(Date.parse(parsedDefaults.timestamp)))
  assert.equal(buildWebhookPayload(null).method, 'POST')
})

test('buildWebhookPayload bark template', () => {
  const ts = '2026-01-01T00:00:00.000Z'
  const payload = buildWebhookPayload({ template: 'bark', kind: 'success', title: 'T', subtitle: 'S', body: 'B', timestamp: ts })
  assert.deepEqual(payload.headers, { 'content-type': 'application/json' })
  assert.deepEqual(JSON.parse(payload.body), {
    title: 'T',
    body: 'S · B',
    group: 'DSH',
    level: 'active',
  })

  const urgent = JSON.parse(buildWebhookPayload({ template: 'bark', kind: 'approval', title: 'T' }).body)
  assert.equal(urgent.level, 'timeSensitive')
  assert.equal(urgent.body, 'T')
  assert.equal(JSON.parse(buildWebhookPayload({ template: 'bark', kind: 'error', title: '', subtitle: 'S' }).body).level, 'timeSensitive')

  const empty = JSON.parse(buildWebhookPayload({ template: 'bark' }).body)
  assert.equal(empty.title, 'DSH')
  assert.equal(empty.body, '')
  assert.equal(empty.level, 'active')
})

test('buildWebhookPayload ntfy template keeps headers ASCII-safe with CJK titles', () => {
  const cjkTitle = '构建完成：全部测试通过 ✅'
  const payload = buildWebhookPayload({
    template: 'ntfy',
    kind: 'success',
    title: cjkTitle,
    subtitle: '项目 A',
    body: '摘要内容',
  })
  assert.equal(payload.method, 'POST')
  assert.equal(payload.headers['content-type'], 'text/plain; charset=utf-8')
  assert.equal(payload.headers.Title, 'DSH Notification')
  assert.equal(payload.headers.Priority, 'default')
  assert.equal(payload.headers.Tags, 'white_check_mark')
  assertAsciiHeaders(payload.headers)
  assert.ok(payload.body.includes(cjkTitle))
  assert.ok(payload.body.includes('项目 A'))
  assert.ok(payload.body.includes('摘要内容'))

  const ascii = buildWebhookPayload({ template: 'ntfy', kind: 'approval', title: 'Approve now' })
  assert.equal(ascii.headers.Title, 'Approve now')
  assert.equal(ascii.headers.Priority, 'high')
  assert.equal(ascii.headers.Tags, 'bell')
  assertAsciiHeaders(ascii.headers)

  const err = buildWebhookPayload({ template: 'ntfy', kind: 'error', title: '' })
  assert.equal(err.headers.Title, 'DSH Notification')
  assert.equal(err.headers.Priority, 'high')
  assert.equal(err.headers.Tags, 'warning')
  assertAsciiHeaders(err.headers)

  const empty = buildWebhookPayload({ template: 'ntfy' })
  assert.equal(empty.body, '')
  assert.equal(empty.headers.Title, 'DSH Notification')
  assert.equal(empty.headers.Priority, 'default')
  assert.equal(empty.headers.Tags, 'white_check_mark')
})

test('buildWebhookPayload feishu, dingtalk, wecom, discord, slack templates', () => {
  const summaryText = 'Title\nSubtitle\nBody'
  const args = { kind: 'error', title: 'Title', subtitle: 'Subtitle', body: 'Body' }

  const feishu = buildWebhookPayload({ ...args, template: 'feishu' })
  assert.deepEqual(feishu.headers, { 'content-type': 'application/json' })
  assert.deepEqual(JSON.parse(feishu.body), { msg_type: 'text', content: { text: summaryText } })

  const dingtalk = buildWebhookPayload({ ...args, template: 'dingtalk' })
  assert.deepEqual(dingtalk.headers, { 'content-type': 'application/json' })
  assert.deepEqual(JSON.parse(dingtalk.body), { msgtype: 'text', text: { content: summaryText } })

  const wecom = buildWebhookPayload({ ...args, template: 'wecom' })
  assert.deepEqual(wecom.headers, { 'content-type': 'application/json' })
  assert.deepEqual(JSON.parse(wecom.body), { msgtype: 'text', text: { content: summaryText } })

  const discord = buildWebhookPayload({ ...args, template: 'discord' })
  assert.deepEqual(discord.headers, { 'content-type': 'application/json' })
  assert.deepEqual(JSON.parse(discord.body), { content: summaryText })

  const slack = buildWebhookPayload({ ...args, template: 'slack' })
  assert.deepEqual(slack.headers, { 'content-type': 'application/json' })
  assert.deepEqual(JSON.parse(slack.body), { text: summaryText })
})

test('buildWebhookPayload unknown template falls back to generic', () => {
  const generic = buildWebhookPayload({ template: 'generic', kind: 'success', title: 'T', subtitle: 'S', body: 'B', timestamp: 'fixed' })
  const unknown = buildWebhookPayload({ template: 'does-not-exist', kind: 'success', title: 'T', subtitle: 'S', body: 'B', timestamp: 'fixed' })
  assert.deepEqual(unknown, generic)
})

test('buildWebhookPayload sanitizes control chars and truncates metadata fields', () => {
  const payload = buildWebhookPayload({
    template: 'generic',
    kind: 'approval',
    title: 'A\u0000B\nC\u0085D\u009FE',
    subtitle: 'S'.repeat(200),
    body: 'B'.repeat(300),
    timestamp: '2026-01-01T00:00:00.000Z',
  })
  const obj = JSON.parse(payload.body)
  assert.equal(obj.title, 'ABCDE')
  assert.equal(obj.subtitle.length, 140)
  assert.equal(obj.subtitle, 'S'.repeat(140))
  assert.equal(obj.summary.length, 240)
  assert.equal(obj.summary, 'B'.repeat(240))

  // Only metadata summary fields exist; never raw prompt/response payloads.
  assert.deepEqual(Object.keys(obj).sort(), ['event', 'kind', 'source', 'subtitle', 'summary', 'timestamp', 'title'])

  // Summary text joins non-empty fields with newlines and skips empties.
  const slack = JSON.parse(buildWebhookPayload({ template: 'slack', title: 'T', subtitle: '', body: 'B' }).body)
  assert.equal(slack.text, 'T\nB')
  const onlySub = JSON.parse(buildWebhookPayload({ template: 'discord', subtitle: 'S' }).body)
  assert.equal(onlySub.content, 'S')

  // Truncation does not split surrogate pairs.
  const emoji = JSON.parse(buildWebhookPayload({ template: 'generic', title: '😀'.repeat(150) }).body)
  assert.equal(Array.from(emoji.title).length, 140)
  assert.equal(emoji.title, '😀'.repeat(140))
})

test('sendWebhookNotification rejects invalid URLs without calling fetch', async () => {
  let called = 0
  const fetchFn = async () => {
    called++
    return { ok: true, status: 200 }
  }
  for (const [url, expected] of [
    ['http://example.com/hook', 'https-required'],
    ['https://169.254.169.254/latest/meta-data', 'private-host-blocked'],
    ['https://10.0.0.1/hook', 'private-host-blocked'],
    ['https://user:pass@example.com/hook', 'credentials-in-url'],
    ['ftp://example.com/hook', 'invalid-protocol'],
    ['', 'empty'],
    [undefined, 'invalid-type'],
  ]) {
    const res = await sendWebhookNotification({ url, fetchFn })
    assert.deepEqual(res, { ok: false, status: 0, host: '', error: expected, timeout: false }, String(url))
  }
  assert.equal(called, 0)
})

test('sendWebhookNotification posts payload with redirect error and success result', async () => {
  const calls = []
  const fetchFn = async (url, init) => {
    calls.push({ url, init })
    return { ok: true, status: 200 }
  }
  const res = await sendWebhookNotification({
    url: '  https://hooks.slack.com/services/T/B/X  ',
    template: 'slack',
    kind: 'success',
    title: 'Done',
    subtitle: 'Sub',
    body: 'Body',
    fetchFn,
  })
  assert.deepEqual(res, {
    ok: true,
    status: 200,
    host: 'hooks.slack.com',
    error: '',
    timeout: false,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://hooks.slack.com/services/T/B/X')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.redirect, 'error')
  assert.equal(calls[0].init.body, JSON.stringify({ text: 'Done\nSub\nBody' }))
  assert.deepEqual(calls[0].init.headers, { 'content-type': 'application/json' })
  assert.ok(calls[0].init.signal instanceof AbortSignal)
  assert.equal(calls[0].init.signal.aborted, false)
})

test('sendWebhookNotification supports loopback http only with explicit flag', async () => {
  const calls = []
  const fetchFn = async (url, init) => {
    calls.push({ url, init })
    return { ok: true, status: 204 }
  }
  const denied = await sendWebhookNotification({ url: 'http://127.0.0.1:1234/hook', fetchFn })
  assert.deepEqual(denied, { ok: false, status: 0, host: '', error: 'https-required', timeout: false })
  assert.equal(calls.length, 0)

  const allowed = await sendWebhookNotification({
    url: 'http://127.0.0.1:1234/hook',
    allowLoopbackHttp: true,
    fetchFn,
  })
  assert.deepEqual(allowed, {
    ok: true,
    status: 204,
    host: '127.0.0.1:1234',
    error: '',
    timeout: false,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'http://127.0.0.1:1234/hook')
})

test('sendWebhookNotification returns http-<status> for non-2xx responses', async () => {
  for (const status of [400, 403, 404, 429, 500, 503]) {
    const res = await sendWebhookNotification({
      url: 'https://example.com/hook',
      maxRetries: 0,
      fetchFn: async () => ({ ok: false, status }),
    })
    assert.deepEqual(res, {
      ok: false,
      status,
      host: 'example.com',
      error: `http-${status}`,
      timeout: false,
    })
  }
})

test('sendWebhookNotification network errors never leak URL secrets and never throw', async () => {
  const secretUrl = 'https://hooks.slack.com/services/T000/B000/SuperSecretToken?token=TOPSECRET#frag'
  const res = await sendWebhookNotification({
    url: secretUrl,
    maxRetries: 0,
    fetchFn: async () => {
      throw new Error(`connect failed for ${secretUrl} password=hunter2`)
    },
  })
  assert.deepEqual(res, {
    ok: false,
    status: 0,
    host: 'hooks.slack.com',
    error: 'network-error',
    timeout: false,
  })
  const serialized = JSON.stringify(res)
  for (const leak of ['SuperSecretToken', 'TOPSECRET', 'hunter2', '/services', 'token=', 'connect failed']) {
    assert.ok(!serialized.includes(leak), `result leaked ${leak}`)
  }

  // Synchronous throw from injected fetchFn is also contained.
  const syncThrow = await sendWebhookNotification({
    url: secretUrl,
    maxRetries: 0,
    fetchFn: () => {
      throw new Error('sync boom ' + secretUrl)
    },
  })
  assert.deepEqual(syncThrow, {
    ok: false,
    status: 0,
    host: 'hooks.slack.com',
    error: 'network-error',
    timeout: false,
  })
  assert.ok(!JSON.stringify(syncThrow).includes('SuperSecretToken'))
})

test('sendWebhookNotification hard timeout aborts signal and resolves timeout result', async () => {
  let aborted = false
  const started = Date.now()
  const res = await sendWebhookNotification({
    url: 'https://example.com/hook?token=TOPSECRET',
    timeoutMs: 25,
    maxRetries: 0,
    fetchFn: (url, init) => new Promise(() => {
      // Hold a ref'd handle like a real HTTP socket until aborted; otherwise Node 20/22
      // exits early because sendWebhookNotification unrefs its timeout timer.
      const keepalive = setTimeout(() => {}, 5000)
      init.signal.addEventListener('abort', () => {
        clearTimeout(keepalive)
        aborted = true
      })
    }),
  })
  assert.deepEqual(res, {
    ok: false,
    status: 0,
    host: 'example.com',
    error: 'timeout',
    timeout: true,
  })
  assert.equal(aborted, true)
  assert.ok(Date.now() - started < 2000, 'timeout should fire promptly')

  // Fetch that rejects with AbortError on abort still maps to timeout.
  const rejected = await sendWebhookNotification({
    url: 'https://example.com/hook',
    timeoutMs: 20,
    maxRetries: 0,
    fetchFn: (url, init) => new Promise((resolve, reject) => {
      const keepalive = setTimeout(() => {}, 5000)
      init.signal.addEventListener('abort', () => {
        clearTimeout(keepalive)
        reject(new Error('AbortError'))
      })
    }),
  })
  assert.equal(rejected.timeout, true)
  assert.equal(rejected.error, 'timeout')
  assert.equal(rejected.status, 0)
})

test('sendWebhookNotification emits zero unhandledRejection when fetch rejects after timeout', async () => {
  const unhandled = []
  const onUnhandled = (reason) => { unhandled.push(reason) }
  process.on('unhandledRejection', onUnhandled)
  try {
    const res = await sendWebhookNotification({
      url: 'https://example.com/hook',
      timeoutMs: 20,
      maxRetries: 0,
      fetchFn: () => new Promise((resolve, reject) => {
        // Reject asynchronously ~20ms AFTER the timeout has already won the race.
        setTimeout(() => reject(new Error('late AbortError after timeout')), 40)
      }),
    })
    assert.deepEqual(res, {
      ok: false,
      status: 0,
      host: 'example.com',
      error: 'timeout',
      timeout: true,
    })
    // Wait well past the late rejection so an unhandled rejection would surface.
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.deepEqual(unhandled, [])
  } finally {
    process.removeListener('unhandledRejection', onUnhandled)
  }
})

test('sendWebhookNotification uses globalThis.fetch when fetchFn is not provided', async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init })
    return { ok: true, status: 200 }
  }
  try {
    const res = await sendWebhookNotification({
      url: 'https://example.com/hook',
      title: 'T',
      dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    })
    assert.equal(res.ok, true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://example.com/hook')
    assert.equal(calls[0].init.redirect, 'error')
  } finally {
    globalThis.fetch = originalFetch
  }

  const saved = globalThis.fetch
  globalThis.fetch = undefined
  try {
    const res = await sendWebhookNotification({ url: 'https://example.com/hook', maxRetries: 0 })
    assert.deepEqual(res, {
      ok: false,
      status: 0,
      host: 'example.com',
      error: 'network-error',
      timeout: false,
    })
  } finally {
    globalThis.fetch = saved
  }
})

test('sendWebhookNotification ntfy CJK title works with real Header semantics', async () => {
  let seen = null
  const res = await sendWebhookNotification({
    url: 'https://ntfy.example.com/dsh-topic',
    template: 'ntfy',
    kind: 'approval',
    title: '构建完成：全部测试通过 ✅',
    subtitle: '项目 A',
    body: '摘要内容',
    fetchFn: async (url, init) => {
      seen = init
      // Emulate ByteString conversion performed by Node fetch on header values.
      for (const value of Object.values(init.headers)) {
        assert.doesNotThrow(() => Buffer.from(value, 'latin1'))
        assert.match(value, /^[\x00-\xFF]*$/)
      }
      return { ok: true, status: 200 }
    },
  })
  assert.equal(res.ok, true)
  assert.equal(seen.method, 'POST')
  assert.equal(seen.redirect, 'error')
  assert.equal(seen.headers.Title, 'DSH Notification')
  assert.equal(seen.headers.Priority, 'high')
  assert.equal(seen.headers.Tags, 'bell')
  assert.ok(seen.body.includes('构建完成：全部测试通过 ✅'))
})

test('createWebhookSender enforces bounded concurrency and bounded queue', async () => {
  const deferreds = []
  const calls = []
  const fetchFn = (url) => {
    calls.push(url)
    const d = deferred()
    deferreds.push(d)
    return d.promise
  }
  const sender = createWebhookSender({ maxConcurrent: 2, maxQueue: 2 })

  const p1 = sender.send({ url: 'https://example.com/1', fetchFn })
  const p2 = sender.send({ url: 'https://example.com/2', fetchFn })
  const p3 = sender.send({ url: 'https://example.com/3', fetchFn })
  const p4 = sender.send({ url: 'https://example.com/4', fetchFn })
  await tick()
  assert.equal(calls.length, 2)
  assert.equal(sender.pendingCount(), 4)

  const dropped = await sender.send({ url: 'https://example.com/5', fetchFn })
  assert.deepEqual(dropped, {
    ok: false, dropped: true, dropReason: 'queue-full', status: 0, host: 'example.com', error: 'queue-full', timeout: false,
  })
  await tick()
  assert.equal(calls.length, 2)
  assert.equal(sender.pendingCount(), 4)

  // Finish active request #1 -> third queued request starts.
  deferreds.shift().resolve({ ok: true, status: 200 })
  const r1 = await p1
  assert.deepEqual(r1, { ok: true, status: 200, host: 'example.com', error: '', timeout: false })
  await tick()
  assert.equal(calls.length, 3)
  assert.equal(sender.pendingCount(), 3)

  for (let i = 0; i < 3; i++) {
    while (deferreds.length === 0) await tick()
    deferreds.shift().resolve({ ok: true, status: 200 })
    await tick()
  }
  const results = await Promise.all([p1, p2, p3, p4])
  assert.ok(results.every((r) => r.ok === true && r.status === 200))
  assert.equal(calls.length, 4)
  assert.deepEqual(calls, [
    'https://example.com/1',
    'https://example.com/2',
    'https://example.com/3',
    'https://example.com/4',
  ])
  assert.equal(sender.pendingCount(), 0)
})

test('createWebhookSender clear() drops queued tasks and aborts active fetch', async () => {
  const d = deferred()
  let calls = 0
  const fetchFn = () => {
    calls++
    return d.promise
  }
  const sender = createWebhookSender({ maxConcurrent: 1, maxQueue: 3 })
  const p1 = sender.send({ url: 'https://example.com/1', fetchFn })
  const p2 = sender.send({ url: 'https://example.com/2', fetchFn })
  const p3 = sender.send({ url: 'https://example.com/3', fetchFn })
  await tick()
  assert.equal(sender.pendingCount(), 3)
  assert.equal(calls, 1)

  assert.equal(sender.clear(), 2)
  assert.deepEqual(await p2, {
    ok: false, dropped: true, dropReason: 'cleared', status: 0, host: 'example.com', error: 'cleared', timeout: false,
  })
  assert.deepEqual(await p3, {
    ok: false, dropped: true, dropReason: 'cleared', status: 0, host: 'example.com', error: 'cleared', timeout: false,
  })
  assert.deepEqual(await p1, {
    ok: false, status: 0, host: 'example.com', error: 'aborted', timeout: false, aborted: true,
  })
  assert.equal(calls, 1)

  d.resolve({ ok: true, status: 200 })
  await tick()
  assert.equal(sender.pendingCount(), 0)
  assert.equal(sender.clear(), 0)
  assert.equal(calls, 1)
})

test('createWebhookSender drops burst excess cleanly and drains all accepted work', async () => {
  const pending = []
  let calls = 0
  const fetchFn = () => {
    calls++
    return new Promise((resolve) => { pending.push(resolve) })
  }
  const sender = createWebhookSender({ maxConcurrent: 3, maxQueue: 4 })
  const promises = Array.from({ length: 20 }, (_, i) =>
    sender.send({ url: `https://example.com/${i}`, fetchFn }))

  await tick()
  assert.equal(calls, 3)
  assert.equal(sender.pendingCount(), 7)

  const dropped = await Promise.all(promises.slice(7))
  assert.equal(dropped.length, 13)
  for (const r of dropped) {
    assert.deepEqual(r, {
      ok: false, dropped: true, dropReason: 'queue-full', status: 0, host: 'example.com', error: 'queue-full', timeout: false,
    })
  }
  assert.equal(sender.pendingCount(), 7)

  for (let i = 0; i < 7; i++) {
    while (pending.length === 0) await tick()
    pending.shift()({ ok: true, status: 200 })
    await tick()
  }
  const accepted = await Promise.all(promises.slice(0, 7))
  assert.ok(accepted.every((r) => r.ok === true && r.status === 200))
  assert.equal(calls, 7)
  assert.equal(sender.pendingCount(), 0)
})

test('createWebhookSender default limits are maxConcurrent=2 and maxQueue=8', async () => {
  let calls = 0
  const fetchFn = async () => {
    calls++
    return { ok: true, status: 200 }
  }
  const sender = createWebhookSender()
  const promises = Array.from({ length: 12 }, (_, i) =>
    sender.send({ url: `https://example.com/${i}`, fetchFn }))
  const results = await Promise.all(promises)
  assert.equal(results.filter((r) => r.dropped === true).length, 2)
  assert.equal(results.filter((r) => r.ok === true).length, 10)
  assert.equal(calls, 10)
  assert.equal(sender.pendingCount(), 0)
  for (const dropped of results.filter((r) => r.dropped)) {
    assert.deepEqual(dropped, {
      ok: false, dropped: true, dropReason: 'queue-full', status: 0, host: 'example.com', error: 'queue-full', timeout: false,
    })
  }
})

test('createWebhookSender validates URLs through sendWebhookNotification', async () => {
  let called = false
  const sender = createWebhookSender({ maxConcurrent: 1, maxQueue: 1 })
  const res = await sender.send({
    url: 'http://example.com/hook',
    fetchFn: () => {
      called = true
      return { ok: true, status: 200 }
    },
  })
  assert.deepEqual(res, {
    ok: false,
    status: 0,
    host: '',
    error: 'https-required',
    timeout: false,
  })
  assert.equal(called, false)
  assert.equal(sender.pendingCount(), 0)
})

// ── 0.7.2: signing secrets + DingTalk/Feishu HMAC + app-level JSON errors ──

test('0.7.2: validateWebhookSecret accepts empty/safe strings and rejects bad input', () => {
  assert.equal(MAX_WEBHOOK_SECRET_LEN, 512)

  assert.deepEqual(validateWebhookSecret(''), { ok: true, secret: '', error: '' })
  // Exact string is preserved (never silently trimmed).
  assert.deepEqual(validateWebhookSecret('  SecRET-with spaces  '), {
    ok: true, secret: '  SecRET-with spaces  ', error: '',
  })
  const max = 's'.repeat(512)
  assert.deepEqual(validateWebhookSecret(max), { ok: true, secret: max, error: '' })
  assert.deepEqual(validateWebhookSecret('密钥🔑-unicode'), { ok: true, secret: '密钥🔑-unicode', error: '' })

  for (const raw of [undefined, null, 42, true, {}, [], () => {}]) {
    assert.deepEqual(validateWebhookSecret(raw), { ok: false, secret: '', error: 'invalid-type' }, String(raw))
  }
  assert.deepEqual(validateWebhookSecret('s'.repeat(513)), { ok: false, secret: '', error: 'too-long' })
  for (const bad of ['a\u0000b', 'a\u001fb', 'a\u007fb', 'line1\nline2', 'tab\there', 'cr\rhere']) {
    assert.deepEqual(validateWebhookSecret(bad), { ok: false, secret: '', error: 'invalid-characters' }, JSON.stringify(bad))
  }
})

test('0.7.2: computeDingtalkSign matches the official HMAC-SHA256 vector', () => {
  const secret = 'SECtest-secret-123'
  const out = computeDingtalkSign(secret, 1700000000123)
  assert.deepEqual(out, {
    timestamp: '1700000000123',
    sign: 'UpkgH+UCstoUxQk66kLkq1VswGHbdr7Mxnd/Mhi+5Js=',
  })
  // Fractional milliseconds are floored into the timestamp string.
  assert.deepEqual(computeDingtalkSign(secret, 1700000000123.987), out)
})

test('0.7.2: computeFeishuSign matches the official HMAC-SHA256 vector (key=stringToSign, data="")', () => {
  const secret = 'SECtest-secret-123'
  const out = computeFeishuSign(secret, 1700000000)
  assert.deepEqual(out, {
    timestamp: '1700000000',
    sign: 'QoYX4FZW4G1EXK2I7ralnC+a8vFNj8k//bUsu4yvLR8=',
  })
  // Different secret proves the HMAC key is `${timestamp}\n${secret}`, not secret alone.
  assert.deepEqual(computeFeishuSign('feishu-secret-abc', 1700000000), {
    timestamp: '1700000000',
    sign: 'BNrkOVH4bA8eR8idZQa7kA3h/NvtShFdUuNud4zr1mw=',
  })
  // Fractional seconds are floored.
  assert.deepEqual(computeFeishuSign(secret, 1700000000.999), out)
})

test('0.7.2: buildWebhookPayload feishu signs only with a non-empty secret; other templates unchanged', () => {
  const args = { kind: 'error', title: 'T', subtitle: 'S', body: 'B' }
  const unsignedFeishu = buildWebhookPayload({ ...args, template: 'feishu', nowMs: 1700000000123 })
  assert.equal(
    unsignedFeishu.body,
    JSON.stringify({ msg_type: 'text', content: { text: 'T\nS\nB' } }),
    'unsigned feishu payload must stay byte-identical to 0.7.1',
  )
  const emptySecret = buildWebhookPayload({ ...args, template: 'feishu', secret: '', nowMs: 1700000000123 })
  assert.equal(emptySecret.body, unsignedFeishu.body)
  // Invalid secret is ignored here (sendWebhookNotification rejects it earlier).
  const invalidSecret = buildWebhookPayload({ ...args, template: 'feishu', secret: 'bad\nkey', nowMs: 1700000000123 })
  assert.equal(invalidSecret.body, unsignedFeishu.body)

  const signed = buildWebhookPayload({
    ...args, template: 'feishu', secret: 'SECtest-secret-123', nowMs: 1700000000123,
  })
  assert.deepEqual(signed.headers, { 'content-type': 'application/json' })
  assert.equal(signed.method, 'POST')
  assert.deepEqual(JSON.parse(signed.body), {
    msg_type: 'text',
    content: { text: 'T\nS\nB' },
    timestamp: '1700000000',
    sign: 'QoYX4FZW4G1EXK2I7ralnC+a8vFNj8k//bUsu4yvLR8=',
  })
  assert.deepEqual(Object.keys(JSON.parse(signed.body)), ['msg_type', 'content', 'timestamp', 'sign'])

  // Non-feishu templates never embed signing fields in the body.
  for (const template of ['dingtalk', 'wecom', 'slack', 'generic']) {
    const base = buildWebhookPayload({ ...args, template, timestamp: 'fixed' })
    const withSecret = buildWebhookPayload({
      ...args, template, timestamp: 'fixed', secret: 'SECtest-secret-123', nowMs: 1700000000123,
    })
    assert.equal(withSecret.body, base.body, template + ' body must stay byte-identical')
  }
})

test('0.7.2: sendWebhookNotification DingTalk signing appends query params and never leaks the secret', async () => {
  const secret = 'SECtest-secret-123'
  const calls = []
  const res = await sendWebhookNotification({
    url: 'https://oapi.dingtalk.com/robot/send?access_token=TOKEN123&foo=bar',
    template: 'dingtalk',
    kind: 'error',
    title: 'Alert',
    subtitle: 'Sub',
    body: 'Body',
    secret,
    nowMs: 1700000000123,
    fetchFn: async (url, init) => {
      calls.push({ url, init })
      return { ok: true, status: 200, text: async () => '{"errcode":0,"errmsg":"ok"}' }
    },
  })
  assert.deepEqual(res, { ok: true, status: 200, host: 'oapi.dingtalk.com', error: '', timeout: false })
  assert.equal(calls.length, 1)
  const called = new URL(calls[0].url)
  assert.equal(called.origin + called.pathname, 'https://oapi.dingtalk.com/robot/send')
  assert.equal(called.searchParams.get('access_token'), 'TOKEN123', 'existing query params preserved')
  assert.equal(called.searchParams.get('foo'), 'bar', 'existing query params preserved')
  assert.equal(called.searchParams.get('timestamp'), '1700000000123')
  assert.equal(called.searchParams.get('sign'), 'UpkgH+UCstoUxQk66kLkq1VswGHbdr7Mxnd/Mhi+5Js=')
  // Payload body shape stays the same as 0.7.1 (signing lives in the URL).
  assert.equal(calls[0].init.body, JSON.stringify({ msgtype: 'text', text: { content: 'Alert\nSub\nBody' } }))
  assert.equal(calls[0].init.redirect, 'error')

  const serialized = JSON.stringify(res)
  for (const leak of [secret, 'TOKEN123', 'sign=', 'UpkgH+UCstoUxQk66kLkq1VswGHbdr7Mxnd/Mhi+5Js=', 'access_token', 'robot/send']) {
    assert.ok(!serialized.includes(leak), `result leaked ${leak}`)
  }
})

test('0.7.2: sendWebhookNotification DingTalk without secret leaves the URL untouched', async () => {
  let calledUrl = ''
  const res = await sendWebhookNotification({
    url: 'https://oapi.dingtalk.com/robot/send?access_token=TOKEN123',
    template: 'dingtalk',
    title: 'T',
    fetchFn: async (url) => {
      calledUrl = url
      return { ok: true, status: 200 }
    },
  })
  assert.equal(res.ok, true)
  assert.equal(calledUrl, 'https://oapi.dingtalk.com/robot/send?access_token=TOKEN123')
})

test('0.7.2: sendWebhookNotification Feishu signing embeds timestamp/sign in JSON body', async () => {
  const secret = 'SECtest-secret-123'
  const calls = []
  const res = await sendWebhookNotification({
    url: 'https://open.feishu.cn/open-apis/bot/v2/hook/TOKEN-abc',
    template: 'feishu',
    kind: 'success',
    title: 'Done',
    subtitle: 'Sub',
    body: 'Body',
    secret,
    nowMs: 1700000000123,
    fetchFn: async (url, init) => {
      calls.push({ url, init })
      return { ok: true, status: 200, text: async () => '{"code":0,"msg":"success"}' }
    },
  })
  assert.deepEqual(res, { ok: true, status: 200, host: 'open.feishu.cn', error: '', timeout: false })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://open.feishu.cn/open-apis/bot/v2/hook/TOKEN-abc')
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    msg_type: 'text',
    content: { text: 'Done\nSub\nBody' },
    timestamp: '1700000000',
    sign: 'QoYX4FZW4G1EXK2I7ralnC+a8vFNj8k//bUsu4yvLR8=',
  })
  const serialized = JSON.stringify(res)
  for (const leak of [secret, 'TOKEN-abc', 'hook/v2', 'sign']) {
    assert.ok(!serialized.includes(leak), `result leaked ${leak}`)
  }
})

test('0.7.2: sendWebhookNotification rejects invalid secrets before fetching (signing templates only)', async () => {
  let called = 0
  const fetchFn = async () => {
    called++
    return { ok: true, status: 200 }
  }
  for (const template of ['dingtalk', 'feishu']) {
    for (const secret of [
      'bad\u0000secret',
      'bad\nsecret',
      'bad\u007fsecret',
      's'.repeat(513),
      null,
      42,
      {},
    ]) {
      const res = await sendWebhookNotification({
        url: 'https://example.com/hook', template, secret, fetchFn,
      })
      assert.deepEqual(res, {
        ok: false,
        status: 0,
        host: 'example.com',
        error: 'invalid-secret',
        timeout: false,
      }, template + ' secret=' + JSON.stringify(secret))
      const serialized = JSON.stringify(res)
      assert.ok(!serialized.includes('bad') && !serialized.includes('ssss'))
    }
  }
  assert.equal(called, 0)

  // URL validation still runs first (host stays '' for invalid URLs).
  const badUrl = await sendWebhookNotification({
    url: 'http://example.com/hook',
    secret: 'bad\nsecret',
    fetchFn,
  })
  assert.deepEqual(badUrl, { ok: false, status: 0, host: '', error: 'https-required', timeout: false })
  assert.equal(called, 0)
})

test('0.7.2: HTTP 200 application-level JSON errors are detected for DingTalk and WeCom', async () => {
  for (const [template, errcode] of [['dingtalk', 310000], ['wecom', 93000]]) {
    for (const body of [
      { errcode, errmsg: 'sign not match; token=TOPSECRET' },
      JSON.stringify({ errcode, errmsg: 'internal failure' }),
    ]) {
      const res = await sendWebhookNotification({
        url: 'https://example.com/hook?token=TOPSECRET',
        template,
        title: 'T',
        fetchFn: async () => ({
          ok: true,
          status: 200,
          text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
        }),
      })
      assert.deepEqual(res, {
        ok: false,
        status: 200,
        host: 'example.com',
        error: 'app-error-' + errcode,
        timeout: false,
      }, `${template} ${errcode}`)
      assert.ok(!JSON.stringify(res).includes('TOPSECRET'), 'never leak URL token or error body')
    }
  }
})

test('0.7.2: HTTP 200 application-level JSON errors are detected for Feishu code and StatusCode', async () => {
  for (const payload of [
    { code: 19021, msg: 'sign match fail' },
    { StatusCode: 19021, StatusMessage: 'sign match fail' },
    { code: 0, StatusCode: 19021, msg: 'mixed' },
  ]) {
    const res = await sendWebhookNotification({
      url: 'https://open.feishu.cn/open-apis/bot/v2/hook/SECRET',
      template: 'feishu',
      title: 'T',
      fetchFn: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) }),
    })
    assert.deepEqual(res, {
      ok: false,
      status: 200,
      host: 'open.feishu.cn',
      error: 'app-error-19021',
      timeout: false,
    }, JSON.stringify(payload))
    assert.ok(!JSON.stringify(res).includes('SECRET'))
  }
  // code has priority over StatusCode when non-zero.
  const both = await sendWebhookNotification({
    url: 'https://example.com/hook',
    template: 'feishu',
    fetchFn: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ code: 11111, StatusCode: 22222 }),
    }),
  })
  assert.equal(both.error, 'app-error-11111')
  assert.equal(both.ok, false)
})

test('0.7.2: HTTP 200 success / non-JSON / missing-or-throwing text() stay ok:true', async () => {
  for (const template of ['dingtalk', 'wecom', 'feishu']) {
    const successBodies = template === 'feishu'
      ? ['{"code":0,"msg":"success"}', '{"StatusCode":0}', 'not json at all', '', '{"code":0,"extra":'] // last is truncated JSON
      : ['{"errcode":0,"errmsg":"ok"}', 'not json at all', '', '{"errcode":0']
    for (const body of successBodies) {
      const res = await sendWebhookNotification({
        url: 'https://example.com/hook',
        template,
        fetchFn: async () => ({ ok: true, status: 200, text: async () => body }),
      })
      assert.deepEqual(res, { ok: true, status: 200, host: 'example.com', error: '', timeout: false }, template + ' body=' + body)
    }
  }

  // Mock without .text() (legacy stubs) stays ok:true.
  const noText = await sendWebhookNotification({
    url: 'https://example.com/hook',
    template: 'dingtalk',
    fetchFn: async () => ({ ok: true, status: 200 }),
  })
  assert.deepEqual(noText, { ok: true, status: 200, host: 'example.com', error: '', timeout: false })

  // .text() that rejects is ignored.
  const throwingText = await sendWebhookNotification({
    url: 'https://example.com/hook',
    template: 'feishu',
    fetchFn: async () => ({
      ok: true,
      status: 200,
      text: async () => { throw new Error('body stream broke') },
    }),
  })
  assert.deepEqual(throwingText, { ok: true, status: 200, host: 'example.com', error: '', timeout: false })

  // Response bodies are bounded to the first 4096 chars before JSON.parse.
  const padded = await sendWebhookNotification({
    url: 'https://example.com/hook',
    template: 'dingtalk',
    fetchFn: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ pad: 'x'.repeat(5000), errcode: 310000 }),
    }),
  })
  assert.equal(padded.ok, true, 'truncated JSON past 4096 chars is ignored')

  // App-error fields only apply to dingtalk/wecom/feishu, never generic/other templates.
  for (const template of ['generic', 'slack', 'bark', 'discord', 'ntfy']) {
    let textCalled = 0
    const other = await sendWebhookNotification({
      url: 'https://example.com/hook',
      template,
      fetchFn: async () => ({
        ok: true,
        status: 200,
        text: async () => {
          textCalled++
          return JSON.stringify({ errcode: 310000, code: 19021 })
        },
      }),
    })
    assert.equal(other.ok, true, template)
    assert.equal(textCalled, 0, template + ' must not consume the response body')
  }

  // Non-2xx still maps to http-<status>.
  let textCalledOnError = 0
  const httpErr = await sendWebhookNotification({
    url: 'https://example.com/hook',
    template: 'dingtalk',
    maxRetries: 0,
    fetchFn: async () => ({
      ok: false,
      status: 500,
      text: async () => {
        textCalledOnError++
        return JSON.stringify({ errcode: 310000 })
      },
    }),
  })
  assert.deepEqual(httpErr, { ok: false, status: 500, host: 'example.com', error: 'http-500', timeout: false })
  assert.equal(textCalledOnError, 0)
})

test('0.7.2: hanging resp.text() on HTTP 200 is bounded by timeoutMs (dingtalk/wecom/feishu)', async () => {
  const unhandled = []
  const onUnhandled = (reason) => { unhandled.push(reason) }
  process.on('unhandledRejection', onUnhandled)
  try {
    for (const template of ['dingtalk', 'wecom', 'feishu']) {
      let aborted = false
      const started = Date.now()
      const res = await sendWebhookNotification({
        url: 'https://example.com/hook?token=TOPSECRET',
        template,
        title: 'T',
        secret: template === 'wecom' ? '' : 'SECtest-secret-123',
        timeoutMs: 25,
        maxRetries: 0,
        fetchFn: (url, init) => {
          // Ref'd keepalive cleared on abort so Node 20/22/24 stay alive long enough
          // for the (unref'd) timeout timer to win the race.
          const keepalive = setTimeout(() => {}, 5000)
          init.signal.addEventListener('abort', () => {
            clearTimeout(keepalive)
            aborted = true
          })
          return Promise.resolve({
            ok: true,
            status: 200,
            // 200 headers arrived, but the body stream stalls; the late rejection
            // after the timeout fires proves zero UnhandledRejection.
            text: () => new Promise((resolve, reject) => {
              const bodyTimer = setTimeout(() => reject(new Error('late body failure after timeout')), 40)
              init.signal.addEventListener('abort', () => {
                clearTimeout(bodyTimer)
                setTimeout(() => reject(new Error('late body AbortError')), 20)
              })
            }),
          })
        },
      })
      assert.deepEqual(res, {
        ok: false,
        status: 0,
        host: 'example.com',
        error: 'timeout',
        timeout: true,
      }, template)
      assert.equal(aborted, true, template + ' must abort the request signal on timeout')
      assert.ok(Date.now() - started < 2000, template + ' timeout should fire promptly')
      assert.ok(!JSON.stringify(res).includes('TOPSECRET'))
      assert.ok(!JSON.stringify(res).includes('SECtest-secret-123'))
    }
    // Wait past the late body rejections so any unhandled rejection would surface.
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.deepEqual(unhandled, [])
  } finally {
    process.removeListener('unhandledRejection', onUnhandled)
  }
})

// ── 0.8.0 W2: dropped observability / retry v2 / custom headers & template / telemetry ──

async function waitUntil(predicate, timeoutMs = 1000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return false
}

test('v2 dropped results carry queue-full/cleared with dropReason, safe host and never URLs', async () => {
  const d = deferred()
  const fetchFn = () => d.promise
  const sender = createWebhookSender({ maxConcurrent: 1, maxQueue: 1 })
  const secretUrl = 'https://example.com/secret-path?token=TOPSECRET'
  const p1 = sender.send({ url: secretUrl, fetchFn })
  const p2 = sender.send({ url: 'https://example.org/queued?key=SECRET', fetchFn })
  const full = await sender.send({ url: 'https://hooks.slack.com/services/T/B/SECRET_TOKEN', fetchFn })
  assert.deepEqual(full, {
    ok: false,
    dropped: true,
    dropReason: 'queue-full',
    status: 0,
    host: 'hooks.slack.com',
    error: 'queue-full',
    timeout: false,
  })
  assert.ok(!JSON.stringify(full).includes('SECRET_TOKEN') && !JSON.stringify(full).includes('https://'))

  // Invalid URL is still validated normally when it is not dropped.
  const invalidResult = await sendWebhookNotification({
    url: 'http://127.0.0.1/hook?token=SECRET', maxRetries: 0,
  })
  assert.deepEqual(invalidResult, { ok: false, status: 0, host: '', error: 'https-required', timeout: false })
  assert.ok(!JSON.stringify(invalidResult).includes('SECRET'))

  // A queued invalid-URL task dropped by clear() still reports host '' safely.
  const pending = deferred()
  const dropSender = createWebhookSender({ maxConcurrent: 1, maxQueue: 1 })
  const active = dropSender.send({ url: 'https://example.com/active', fetchFn: () => pending.promise })
  const badQueued = dropSender.send({ url: 'http://127.0.0.1/hook?token=SECRET' })
  assert.equal(dropSender.clear(), 1)
  const bad = await badQueued
  assert.deepEqual(bad, {
    ok: false,
    dropped: true,
    dropReason: 'cleared',
    status: 0,
    host: '',
    error: 'cleared',
    timeout: false,
  })
  // 0.7.4 F-07: clear() aborts the already-reserved active task before its
  // first fetch is dispatched, so the pre-aborted signal skips fetch entirely.
  pending.resolve({ ok: true, status: 200 })
  assert.deepEqual(await active, {
    ok: false,
    status: 0,
    host: 'example.com',
    error: 'aborted',
    timeout: false,
    aborted: true,
  })

  assert.equal(sender.clear(), 1)
  const cleared = await p2
  assert.deepEqual(cleared, {
    ok: false,
    dropped: true,
    dropReason: 'cleared',
    status: 0,
    host: 'example.org',
    error: 'cleared',
    timeout: false,
  })
  assert.ok(!JSON.stringify(cleared).includes('SECRET') && !JSON.stringify(cleared).includes('queued'))
  d.resolve({ ok: true, status: 200 })
  const r1 = await p1
  assert.deepEqual(r1, {
    ok: false,
    status: 0,
    host: 'example.com',
    error: 'aborted',
    timeout: false,
    aborted: true,
  })
  assert.equal(sender.pendingCount(), 0)
})

test('v2 retry: 5xx retries with bounded backoff 300/900ms then succeeds; jitter injectable', async () => {
  const statuses = [500, 502, 200]
  const calls = []
  const sleeps = []
  const jitterArgs = []
  const res = await sendWebhookNotification({
    url: 'https://example.com/hook',
    title: 'T',
    fetchFn: async (url, init) => {
      calls.push({ url, init })
      return { ok: statuses[calls.length - 1] === 200, status: statuses[calls.length - 1] }
    },
    sleepFn: async (ms) => { sleeps.push(ms) },
    jitterFn: (delay) => { jitterArgs.push(delay); return 0 },
  })
  assert.deepEqual(res, { ok: true, status: 200, host: 'example.com', error: '', timeout: false })
  assert.equal(calls.length, 3)
  assert.deepEqual(sleeps, [300, 900])
  assert.deepEqual(jitterArgs, [300, 900])
})

test('v2 retry: network error retries then succeeds; maxRetries can disable retries', async () => {
  let calls = 0
  const sleeps = []
  const res = await sendWebhookNotification({
    url: 'https://example.com/hook',
    maxRetries: 2,
    retryBaseMs: 5,
    jitterFn: () => 0,
    sleepFn: async (ms) => { sleeps.push(ms) },
    fetchFn: async () => {
      calls += 1
      if (calls < 3) throw new Error('network down')
      return { ok: true, status: 200 }
    },
  })
  assert.equal(res.ok, true)
  assert.equal(calls, 3)
  assert.deepEqual(sleeps, [5, 15])

  // maxRetries: 0 performs exactly one attempt.
  let singleCalls = 0
  const singleSleeps = []
  const single = await sendWebhookNotification({
    url: 'https://example.com/hook',
    maxRetries: 0,
    sleepFn: async (ms) => { singleSleeps.push(ms) },
    fetchFn: async () => {
      singleCalls += 1
      throw new Error('boom')
    },
  })
  assert.deepEqual(single, { ok: false, status: 0, host: 'example.com', error: 'network-error', timeout: false })
  assert.equal(singleCalls, 1)
  assert.deepEqual(singleSleeps, [])
})

test('v2 retry: timeout retries (within budget) then succeeds', async () => {
  let calls = 0
  const sleeps = []
  const res = await sendWebhookNotification({
    url: 'https://example.com/hook',
    timeoutMs: 10,
    maxRetries: 1,
    retryBaseMs: 1,
    jitterFn: () => 0,
    sleepFn: async (ms) => { sleeps.push(ms) },
    fetchFn: (url, init) => {
      calls += 1
      if (calls === 1) {
        return new Promise(() => {
          const keepalive = setTimeout(() => {}, 1000)
          init.signal.addEventListener('abort', () => clearTimeout(keepalive))
        })
      }
      return Promise.resolve({ ok: true, status: 204 })
    },
  })
  assert.deepEqual(res, { ok: true, status: 204, host: 'example.com', error: '', timeout: false })
  assert.equal(calls, 2)
  assert.deepEqual(sleeps, [1])
})

test('v2 retry: Retry-After integer seconds on 429 is honored', async () => {
  let calls = 0
  const sleeps = []
  const res = await sendWebhookNotification({
    url: 'https://example.com/hook',
    fetchFn: async () => {
      calls += 1
      if (calls === 1) {
        return {
          ok: false,
          status: 429,
          headers: { get: (name) => (String(name).toLowerCase() === 'retry-after' ? '2' : null) },
        }
      }
      return { ok: true, status: 200 }
    },
    sleepFn: async (ms) => { sleeps.push(ms) },
    jitterFn: () => 0,
  })
  assert.equal(res.ok, true)
  assert.equal(calls, 2)
  assert.deepEqual(sleeps, [2000])
})

test('v2 retry: Retry-After HTTP-date on 503 is honored with injectable clock', async () => {
  const t0 = Date.UTC(2026, 0, 1, 0, 0, 0)
  let fakeNow = t0
  let calls = 0
  const sleeps = []
  const res = await sendWebhookNotification({
    url: 'https://example.com/hook',
    nowFn: () => fakeNow,
    fetchFn: async () => {
      calls += 1
      if (calls === 1) {
        return {
          ok: false,
          status: 503,
          headers: { get: (name) => (String(name).toLowerCase() === 'retry-after' ? new Date(t0 + 3000).toUTCString() : null) },
        }
      }
      return { ok: true, status: 200 }
    },
    sleepFn: async (ms) => { sleeps.push(ms); fakeNow += ms },
  })
  assert.equal(res.ok, true)
  assert.equal(calls, 2)
  assert.deepEqual(sleeps, [3000])
})

test('v2 retry: Retry-After exceeding remaining totalTimeoutMs stops without sleeping', async () => {
  let calls = 0
  const sleeps = []
  const res = await sendWebhookNotification({
    url: 'https://example.com/hook',
    totalTimeoutMs: 500,
    maxRetries: 4,
    fetchFn: async () => {
      calls += 1
      return { ok: false, status: 429, headers: { 'retry-after': '10' } }
    },
    sleepFn: async (ms) => { sleeps.push(ms) },
  })
  assert.deepEqual(res, { ok: false, status: 429, host: 'example.com', error: 'http-429', timeout: false })
  assert.equal(calls, 1)
  assert.deepEqual(sleeps, [])
})

test('v2 retry: overall totalTimeoutMs deadline caps backoff sleeps (no attempt past deadline)', async () => {
  let fakeNow = 0
  let calls = 0
  const sleeps = []
  const res = await sendWebhookNotification({
    url: 'https://example.com/hook',
    maxRetries: 5,
    retryBaseMs: 300,
    totalTimeoutMs: 1000,
    nowFn: () => fakeNow,
    jitterFn: () => 0,
    sleepFn: async (ms) => { sleeps.push(ms); fakeNow += ms },
    fetchFn: async () => {
      calls += 1
      return { ok: false, status: 500 }
    },
  })
  assert.deepEqual(res, { ok: false, status: 500, host: 'example.com', error: 'http-500', timeout: false })
  assert.equal(calls, 2, 'attempt 1 at t=0; after 300ms attempt 2; next 900ms would exceed deadline')
  assert.deepEqual(sleeps, [300])
})

test('v2 retry: non-429 4xx and app-level errors are never retried', async () => {
  for (const status of [400, 401, 403, 404, 418]) {
    let calls = 0
    const sleeps = []
    const res = await sendWebhookNotification({
      url: 'https://example.com/hook',
      fetchFn: async () => { calls += 1; return { ok: false, status } },
      sleepFn: async (ms) => { sleeps.push(ms) },
    })
    assert.equal(res.ok, false)
    assert.equal(res.error, 'http-' + status)
    assert.equal(calls, 1, 'status ' + status)
    assert.deepEqual(sleeps, [], 'status ' + status)
  }

  let appCalls = 0
  const appSleeps = []
  const appRes = await sendWebhookNotification({
    url: 'https://example.com/hook',
    template: 'dingtalk',
    fetchFn: async () => {
      appCalls += 1
      return { ok: true, status: 200, text: async () => JSON.stringify({ errcode: 310000, errmsg: 'bad' }) }
    },
    sleepFn: async (ms) => { appSleeps.push(ms) },
  })
  assert.deepEqual(appRes, { ok: false, status: 200, host: 'example.com', error: 'app-error-310000', timeout: false })
  assert.equal(appCalls, 1)
  assert.deepEqual(appSleeps, [])
})

test('v2 custom headers: validated headers merged without overwriting content-type; invalid fails closed', async () => {
  let seen = null
  const res = await sendWebhookNotification({
    url: 'https://example.com/hook',
    customHeaders: { 'X-Trace-Id': 'abc-123', 'X-Team': 'notify' },
    fetchFn: async (url, init) => {
      seen = init
      return { ok: true, status: 200 }
    },
  })
  assert.equal(res.ok, true)
  assert.deepEqual(seen.headers, {
    'content-type': 'application/json',
    'X-Trace-Id': 'abc-123',
    'X-Team': 'notify',
  })

  for (const customHeaders of [
    { Host: 'evil.example' },
    { 'Content-Type': 'text/plain' },
    { 'Proxy-Authorization': 'secret' },
    { 'X-Bad': 'line1\r\nInjected: yes' },
    { 'X-Bad': 42 },
    { 'Bad Name': 'v' },
    { 'x-dup': 'a', 'X-Dup': 'b' },
  ]) {
    let called = 0
    const bad = await sendWebhookNotification({
      url: 'https://example.com/hook',
      customHeaders,
      fetchFn: async () => { called += 1; return { ok: true, status: 200 } },
    })
    assert.deepEqual(bad, {
      ok: false, status: 0, host: 'example.com', error: 'invalid-headers', timeout: false,
    }, JSON.stringify(customHeaders))
    assert.ok(!JSON.stringify(bad).includes('evil.example') && !JSON.stringify(bad).includes('secret'))
    assert.equal(called, 0)
  }
})

test('v2 custom template: generic renders escaped JSON with hostile title/body/session; invalid fails closed', async () => {
  const safeTemplate = '{"event":"{{event}}","type":"{{type}}","title":"{{title}}","body":"{{body}}","session":"{{session}}","timestamp":"{{timestamp}}","host":"{{host}}"}'
  assert.equal(validateWebhookCustomTemplate(safeTemplate).ok, true)
  let seen = null
  const res = await sendWebhookNotification({
    url: 'https://example.com/hook',
    template: 'generic',
    kind: 'error',
    title: 'Done "x" \\ } {"injected":true}',
    body: 'Body "quoted"\nline2',
    session: 'sess-1\n"evil"',
    timestamp: '2026-01-01T00:00:00.000Z',
    customTemplate: safeTemplate,
    customHeaders: { 'X-Trace': 'ok' },
    fetchFn: async (url, init) => {
      seen = init
      return { ok: true, status: 200 }
    },
  })
  assert.equal(res.ok, true)
  assert.equal(seen.headers['content-type'], 'application/json')
  assert.equal(seen.headers['X-Trace'], 'ok')
  const parsed = JSON.parse(seen.body)
  assert.deepEqual(Object.keys(parsed).sort(), ['body', 'event', 'host', 'session', 'timestamp', 'title', 'type'])
  assert.equal(parsed.event, 'notification')
  assert.equal(parsed.type, 'error')
  assert.equal(parsed.title, 'Done "x" \\ } {"injected":true}')
  assert.equal(parsed.body, 'Body "quoted"line2')
  assert.equal(parsed.session, 'sess-1"evil"')
  assert.equal(parsed.timestamp, '2026-01-01T00:00:00.000Z')
  assert.equal(parsed.host, 'example.com')
  assert.equal('injected' in parsed, false)
  assert.equal(Object.keys(parsed).length, 7)

  // Invalid templates fail closed before fetch with no template echo.
  for (const customTemplate of [
    '{"title": "{{unknown}}"}',
    '{"title": "{{title}}"} trailing',
    '{"title": {{title}}}',
    '[{"title":"{{title}}"}]',
    '{"title": "{{title}}"',
    'x'.repeat(2049),
  ]) {
    let called = 0
    const bad = await sendWebhookNotification({
      url: 'https://example.com/hook',
      customTemplate,
      fetchFn: async () => { called += 1; return { ok: true, status: 200 } },
    })
    assert.deepEqual(bad, {
      ok: false, status: 0, host: 'example.com', error: 'invalid-custom-template', timeout: false,
    }, JSON.stringify(customTemplate).slice(0, 80))
    assert.equal(called, 0)
  }

  // Non-generic templates ignore customTemplate.
  let slackBody = ''
  const slack = await sendWebhookNotification({
    url: 'https://example.com/hook',
    template: 'slack',
    title: 'Hello',
    customTemplate: '{"bad": "{{unknown}}"}',
    fetchFn: async (url, init) => { slackBody = init.body; return { ok: true, status: 200 } },
  })
  assert.equal(slack.ok, true)
  assert.deepEqual(JSON.parse(slackBody), { text: 'Hello' })
})

test('v2 non-signing templates ignore stale/invalid secrets and never fail delivery', async () => {
  for (const template of ['generic', 'bark', 'ntfy', 'wecom', 'discord', 'slack']) {
    for (const secret of ['bad\nsecret', 'bad\u0000secret', 's'.repeat(513), 42, null, {}]) {
      let called = 0
      const res = await sendWebhookNotification({
        url: 'https://example.com/hook',
        template,
        title: 'T',
        secret,
        fetchFn: async () => { called += 1; return { ok: true, status: 200 } },
      })
      assert.deepEqual(res, { ok: true, status: 200, host: 'example.com', error: '', timeout: false }, `${template} ${JSON.stringify(secret)}`)
      assert.equal(called, 1, `${template} must still deliver`)
    }
  }

  // A valid secret with generic is accepted but unused (never signed).
  let captured = null
  const generic = await sendWebhookNotification({
    url: 'https://example.com/hook',
    template: 'generic',
    title: 'T',
    secret: 'valid-secret',
    fetchFn: async (url, init) => { captured = { url, init }; return { ok: true, status: 200 } },
  })
  assert.equal(generic.ok, true)
  assert.equal(captured.url, 'https://example.com/hook')
  assert.ok(!captured.init.body.includes('sign'))
  assert.ok(!captured.init.body.includes('valid-secret'))
})

test('v2 sender clear()/dispose() abort in-flight retry sleeps promptly and drop queued tasks with dropReason', async () => {
  let calls = 0
  const fetchFn = async () => {
    calls += 1
    return { ok: false, status: 500 }
  }
  const sender = createWebhookSender({ maxConcurrent: 1, maxQueue: 2, maxRetries: 5, retryBaseMs: 5000 })
  const started = Date.now()
  const p1 = sender.send({ url: 'https://example.com/slow?token=SECRET1', fetchFn })
  assert.equal(await waitUntil(() => calls >= 1), true, 'first attempt should start')
  await new Promise((resolve) => setTimeout(resolve, 15))
  const p2 = sender.send({ url: 'https://example.org/queued?token=SECRET2', fetchFn })
  const p3 = sender.send({ url: 'https://example.net/queued?token=SECRET3', fetchFn })
  assert.equal(sender.pendingCount(), 3)

  assert.equal(sender.dispose(), 2)
  const [r1, r2, r3] = await Promise.all([p1, p2, p3])
  assert.ok(Date.now() - started < 1000, 'sleep must abort promptly, not wait 5000ms')
  assert.deepEqual(r1, { ok: false, status: 500, host: 'example.com', error: 'http-500', timeout: false })
  assert.deepEqual(r2, {
    ok: false, dropped: true, dropReason: 'cleared', status: 0, host: 'example.org', error: 'cleared', timeout: false,
  })
  assert.deepEqual(r3, {
    ok: false, dropped: true, dropReason: 'cleared', status: 0, host: 'example.net', error: 'cleared', timeout: false,
  })
  assert.equal(calls, 1, 'no retry after dispose')
  assert.equal(sender.pendingCount(), 0)

  // After dispose new work is dropped with structured cleared result.
  const after = await sender.send({ url: 'https://example.com/after', fetchFn })
  assert.equal(after.dropped, true)
  assert.equal(after.dropReason, 'cleared')
  assert.equal(after.host, 'example.com')
  assert.equal(calls, 1)

  // clear() also aborts a sleeping retry without dropping an active first attempt.
  let clearCalls = 0
  const clearSender = createWebhookSender({ maxConcurrent: 1, maxQueue: 1, maxRetries: 3, retryBaseMs: 5000 })
  const t0 = Date.now()
  const active = clearSender.send({
    url: 'https://example.com/active',
    fetchFn: async () => { clearCalls += 1; return { ok: false, status: 503 } },
  })
  assert.equal(await waitUntil(() => clearCalls >= 1), true)
  await new Promise((resolve) => setTimeout(resolve, 15))
  assert.equal(clearSender.clear(), 0)
  const clearedResult = await active
  assert.ok(Date.now() - t0 < 1000, 'clear must abort retry sleep promptly')
  assert.deepEqual(clearedResult, { ok: false, status: 503, host: 'example.com', error: 'http-503', timeout: false })
  assert.equal(clearCalls, 1)
  assert.equal(clearSender.pendingCount(), 0)
})

test('0.7.4 F-07: pre-aborted signal returns aborted result without calling fetch', async () => {
  const controller = new AbortController()
  controller.abort()
  let calls = 0
  const res = await sendWebhookNotification({
    url: 'https://example.com/hook?token=SECRET',
    title: 'T',
    signal: controller.signal,
    fetchFn: async () => {
      calls += 1
      return { ok: true, status: 200 }
    },
  })
  assert.equal(calls, 0, 'pre-aborted signal must not issue the first fetch')
  assert.deepEqual(res, {
    ok: false,
    status: 0,
    host: 'example.com',
    error: 'aborted',
    timeout: false,
    aborted: true,
  })
  assert.ok(!JSON.stringify(res).includes('SECRET'))
})

test('0.7.4 F-07: sender clear()/dispose() aborts in-flight fetch signal and settles cleanly', async () => {
  const unhandled = []
  const onUnhandled = (reason) => { unhandled.push(reason) }
  process.on('unhandledRejection', onUnhandled)
  try {
    for (const method of ['dispose', 'clear']) {
      let fetchCalls = 0
      let seenSignal = null
      const keepalives = []
      const fetchFn = (url, init) => {
        fetchCalls += 1
        seenSignal = init.signal
        return new Promise((resolve, reject) => {
          const keepalive = setTimeout(() => {}, 5000)
          keepalives.push(keepalive)
          init.signal.addEventListener('abort', () => {
            clearTimeout(keepalive)
            reject(new Error('AbortError'))
          }, { once: true })
        })
      }
      const sender = createWebhookSender({ maxConcurrent: 1, maxQueue: 1 })
      const pending = sender.send({ url: 'https://example.com/in-flight?token=SECRET', fetchFn })
      assert.equal(await waitUntil(() => fetchCalls >= 1), true, method + ': fetch should start')
      assert.ok(seenSignal instanceof AbortSignal)
      assert.equal(seenSignal.aborted, false)

      const droppedCount = method === 'dispose' ? sender.dispose() : sender.clear()
      assert.equal(droppedCount, 0)
      const res = await pending
      assert.equal(seenSignal.aborted, true, method + ' must abort the in-flight fetch signal')
      assert.deepEqual(res, {
        ok: false,
        status: 0,
        host: 'example.com',
        error: 'aborted',
        timeout: false,
        aborted: true,
      })
      assert.ok(!JSON.stringify(res).includes('SECRET'))
      assert.equal(fetchCalls, 1, method + ' must not retry after abort')
      assert.equal(sender.pendingCount(), 0)
      for (const keepalive of keepalives) clearTimeout(keepalive)
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.deepEqual(unhandled, [])
  } finally {
    process.removeListener('unhandledRejection', onUnhandled)
  }
})

test('v2 sender retry defaults apply to queued tasks and task options override them', async () => {
  const sleeps = []
  let calls = 0
  const fetchFn = async () => {
    calls += 1
    return { ok: false, status: 500 }
  }
  const sender = createWebhookSender({
    maxConcurrent: 1,
    maxQueue: 1,
    maxRetries: 1,
    retryBaseMs: 10,
    jitterFn: () => 0,
    sleepFn: async (ms) => { sleeps.push(ms) },
  })
  const res = await sender.send({ url: 'https://example.com/hook', fetchFn })
  assert.deepEqual(res, { ok: false, status: 500, host: 'example.com', error: 'http-500', timeout: false })
  assert.equal(calls, 2)
  assert.deepEqual(sleeps, [10])

  // Task-level maxRetries: 0 overrides sender default.
  let overrideCalls = 0
  const override = await sender.send({
    url: 'https://example.com/hook',
    maxRetries: 0,
    fetchFn: async () => { overrideCalls += 1; return { ok: false, status: 500 } },
  })
  assert.equal(override.error, 'http-500')
  assert.equal(overrideCalls, 1)
})

test('v2 createWebhookTelemetry: normalized counters, sanitized discrete reasons, snapshots and reset', () => {
  const telemetry = createWebhookTelemetry()
  const initial = telemetry.snapshot()
  assert.deepEqual(initial, {
    counters: {
      sent: 0,
      failed: 0,
      timeout: 0,
      dropped: 0,
      skippedDisabled: 0,
      skippedNoUrl: 0,
      skippedTrigger: 0,
      skippedNotAway: 0,
      skippedKind: 0,
      skippedQuiet: 0,
    },
    lastDecision: null,
  })

  assert.deepEqual(telemetry.recordDecision('sent', 'http-200', 1000), { kind: 'sent', at: 1000, reason: 'http-200' })
  telemetry.recordDecision('failed', 'http-500', 1001)
  telemetry.recordDecision('timeout', 'deadline', 1002)
  telemetry.recordDecision('dropped', 'queue-full', 1003)
  telemetry.recordDecision('skipped-disabled', '', 1004)
  telemetry.recordDecision('skipped_no_url', '', 1005)
  telemetry.recordDecision('SKIPPEDTRIGGER', '', 1006)
  telemetry.recordDecision('skippedNotAway', 'focus_fresh', 1007)
  telemetry.recordDecision('skipped-kind', 'kind', 1008)
  telemetry.recordDecision('skipped_quiet', 'quiet', 1009)

  const snap = telemetry.snapshot()
  assert.deepEqual(snap.counters, {
    sent: 1,
    failed: 1,
    timeout: 1,
    dropped: 1,
    skippedDisabled: 1,
    skippedNoUrl: 1,
    skippedTrigger: 1,
    skippedNotAway: 1,
    skippedKind: 1,
    skippedQuiet: 1,
  })
  assert.deepEqual(snap.lastDecision, { kind: 'skippedQuiet', at: 1009, reason: 'quiet' })

  // Unknown kinds are ignored; no arbitrary counter keys or lastDecision overwrite.
  assert.equal(telemetry.recordDecision('bogus', 'whatever', 2000), null)
  assert.equal(telemetry.recordDecision('', '', 2000), null)
  assert.deepEqual(telemetry.snapshot().lastDecision, { kind: 'skippedQuiet', at: 1009, reason: 'quiet' })

  // Reasons are sanitized discrete codes only: URLs/secrets/control text never enter telemetry.
  const hostile = [
    'https://evil.example/hook?token=SUPERSECRET',
    'header Authorization: Bearer SECRET',
    'payload {"title":"secret"}',
    'a/b:c',
    'secret token with spaces',
  ]
  for (let i = 0; i < hostile.length; i += 1) {
    telemetry.recordDecision('failed', hostile[i], 3000 + i)
    const s = telemetry.snapshot()
    assert.equal(s.lastDecision.reason, '', 'hostile reason must be dropped: ' + hostile[i])
    assert.ok(!JSON.stringify(s).includes('SUPERSECRET') && !JSON.stringify(s).includes('SECRET'))
  }
  // Overlong alnum code is truncated to 48 chars; valid regex passes.
  const longCode = 'a'.repeat(80)
  telemetry.recordDecision('failed', longCode, 4000)
  assert.equal(telemetry.snapshot().lastDecision.reason.length, 48)
  assert.equal(telemetry.snapshot().lastDecision.reason, 'a'.repeat(48))

  // Snapshot copies are isolated from later recording / caller mutation.
  const copy = telemetry.snapshot()
  copy.counters.sent = 999
  copy.lastDecision.reason = 'mutated'
  const fresh = telemetry.snapshot()
  assert.equal(fresh.counters.sent, 1)
  assert.notEqual(fresh.lastDecision.reason, 'mutated')

  const reset = telemetry.reset()
  assert.equal(reset.counters.sent, 0)
  assert.equal(reset.lastDecision, null)
  assert.deepEqual(telemetry.snapshot().counters, initial.counters)
})

// ── 0.7.4 W1: event kinds, quiet policy, payload formats (card engine) ──

test('0.7.4: WEBHOOK_EVENT_KINDS / PAYLOAD_FORMATS / QUIET_POLICIES are frozen and exact', () => {
  assert.ok(Object.isFrozen(WEBHOOK_EVENT_KINDS))
  assert.ok(Object.isFrozen(WEBHOOK_PAYLOAD_FORMATS))
  assert.ok(Object.isFrozen(WEBHOOK_QUIET_POLICIES))
  assert.deepEqual([...WEBHOOK_EVENT_KINDS], ['success', 'approval', 'needs-input', 'error', 'idle'])
  assert.deepEqual([...WEBHOOK_PAYLOAD_FORMATS], ['text', 'card'])
  assert.deepEqual([...WEBHOOK_QUIET_POLICIES], ['follow-local', 'allow-urgent', 'allow-all', 'block-all'])
  assert.equal(typeof validateWebhookKinds, 'function')
})

test('0.7.4: validateWebhookKinds matrix (empty/undefined/null, type, unknown, dedupe/canonical order)', () => {
  assert.deepEqual(validateWebhookKinds(undefined), { ok: true, kinds: [], error: '' })
  assert.deepEqual(validateWebhookKinds(null), { ok: true, kinds: [], error: '' })
  assert.deepEqual(validateWebhookKinds([]), { ok: true, kinds: [], error: '' })

  for (const bad of ['success', 42, true, {}, { kinds: ['error'] }, () => {}]) {
    assert.deepEqual(validateWebhookKinds(bad), { ok: false, kinds: [], error: 'invalid-type' }, String(bad))
  }
  for (const bad of [['bogus'], ['success', 'bogus'], ['error', 42], ['success', null], ['approval', 'APPROVAL']]) {
    assert.deepEqual(validateWebhookKinds(bad), { ok: false, kinds: [], error: 'invalid-kind' }, JSON.stringify(bad))
  }

  assert.deepEqual(validateWebhookKinds(['success']), { ok: true, kinds: ['success'], error: '' })
  // Deduplicates and preserves canonical WEBHOOK_EVENT_KINDS order regardless of input order.
  assert.deepEqual(validateWebhookKinds(['idle', 'error', 'success', 'error', 'idle']), {
    ok: true, kinds: ['success', 'error', 'idle'], error: '',
  })
  assert.deepEqual(validateWebhookKinds(['needs-input', 'approval', 'success', 'idle', 'error', 'approval']), {
    ok: true,
    kinds: ['success', 'approval', 'needs-input', 'error', 'idle'],
    error: '',
  })
})

test('0.7.4: shouldSendWebhook quiet-hours policies gate correctly', () => {
  const base = { enabled: true, url: 'https://example.com/hook', trigger: 'always', kind: 'success' }

  // Quiet inactive: all policies pass.
  for (const policy of WEBHOOK_QUIET_POLICIES) {
    assert.equal(shouldSendWebhook({ ...base, quietActive: false, quietPolicy: policy }), true, policy)
  }

  // Quiet active + follow-local/block-all: nothing is sent.
  for (const policy of ['follow-local', 'block-all']) {
    for (const kind of WEBHOOK_EVENT_KINDS) {
      assert.equal(shouldSendWebhook({ ...base, kind, quietActive: true, quietPolicy: policy }), false, policy + ' ' + kind)
    }
  }

  // Quiet active + allow-urgent: only approval / error / needs-input.
  for (const kind of ['approval', 'error', 'needs-input']) {
    assert.equal(shouldSendWebhook({ ...base, kind, quietActive: true, quietPolicy: 'allow-urgent' }), true, kind)
  }
  for (const kind of ['success', 'idle']) {
    assert.equal(shouldSendWebhook({ ...base, kind, quietActive: true, quietPolicy: 'allow-urgent' }), false, kind)
  }

  // Quiet active + allow-all: everything passes.
  for (const kind of WEBHOOK_EVENT_KINDS) {
    assert.equal(shouldSendWebhook({ ...base, kind, quietActive: true, quietPolicy: 'allow-all' }), true, kind)
  }

  // Unknown/missing policy falls back to follow-local (block).
  for (const quietPolicy of ['bogus', '', undefined, null, 42]) {
    assert.equal(shouldSendWebhook({ ...base, quietActive: true, quietPolicy }), false, JSON.stringify(quietPolicy))
  }
  // quietActive must be strictly true.
  assert.equal(shouldSendWebhook({ ...base, quietActive: 1, quietPolicy: 'block-all' }), true)
  assert.equal(shouldSendWebhook({ ...base, quietActive: 'true', quietPolicy: 'block-all' }), true)
})

test('0.7.4: shouldSendWebhook event-kind filter composes with trigger and quiet gates', () => {
  const base = { enabled: true, url: 'https://example.com/hook', trigger: 'always', isAway: true }

  // Empty/absent list = no filtering.
  assert.equal(shouldSendWebhook({ ...base, kind: 'success', kinds: [] }), true)
  assert.equal(shouldSendWebhook({ ...base, kind: 'success', kinds: undefined }), true)
  assert.equal(shouldSendWebhook({ ...base, kind: 'success', kinds: 'not-array' }), true)

  // Matching kind passes, non-matching fails.
  const kinds = ['error', 'approval']
  assert.equal(shouldSendWebhook({ ...base, kind: 'error', kinds }), true)
  assert.equal(shouldSendWebhook({ ...base, kind: 'approval', kinds }), true)
  for (const kind of ['success', 'needs-input', 'idle']) {
    assert.equal(shouldSendWebhook({ ...base, kind, kinds }), false, kind)
  }

  // Kind filter AND trigger gate: away trigger only sends idle/away, so error while focused is blocked.
  assert.equal(shouldSendWebhook({
    enabled: true, url: 'https://example.com/hook', trigger: 'away', kind: 'error', isAway: false, kinds: ['error'],
  }), false)
  assert.equal(shouldSendWebhook({
    enabled: true, url: 'https://example.com/hook', trigger: 'away', kind: 'error', isAway: true, kinds: ['error'],
  }), true)

  // Quiet gate applies before kind filter (block-all wins even if kind matches).
  assert.equal(shouldSendWebhook({
    ...base, kind: 'error', kinds: ['error'], quietActive: true, quietPolicy: 'block-all',
  }), false)
  // allow-urgent + matching kind + quiet active passes.
  assert.equal(shouldSendWebhook({
    ...base, kind: 'error', kinds: ['error'], quietActive: true, quietPolicy: 'allow-urgent',
  }), true)
  // Disabled / missing URL still win over everything.
  assert.equal(shouldSendWebhook({ ...base, enabled: false, kinds: ['error'] }), false)
  assert.equal(shouldSendWebhook({ ...base, url: '  ', kinds: ['error'] }), false)
})

test('0.7.4: buildWebhookPayload card format - Feishu interactive card colors, content and signing', () => {
  const ts = '2026-01-01T00:00:00.000Z'
  const colors = {
    success: 'green', approval: 'orange', 'needs-input': 'orange', error: 'red', idle: 'grey',
  }
  for (const [kind, color] of Object.entries(colors)) {
    const payload = buildWebhookPayload({
      template: 'feishu', payloadFormat: 'card', kind,
      title: 'Build done', subtitle: 'Session A', body: 'All tests pass', timestamp: ts,
    })
    assert.equal(payload.method, 'POST')
    assert.deepEqual(payload.headers, { 'content-type': 'application/json' })
    const parsed = JSON.parse(payload.body)
    assert.equal(parsed.msg_type, 'interactive')
    assert.equal(parsed.card.config.wide_screen_mode, true)
    assert.equal(parsed.card.header.template, color, kind)
    assert.deepEqual(parsed.card.header.title, { tag: 'plain_text', content: 'Build done' })
    const elements = parsed.card.elements
    assert.equal(elements[0].tag, 'div')
    assert.ok(elements[0].text.content.includes('Session A'))
    assert.ok(elements[0].text.content.includes('All tests pass'))
    assert.equal(elements[1].tag, 'note')
    assert.equal(elements[1].elements[0].tag, 'plain_text')
    assert.equal(elements[1].elements[0].content, `DSH Notification · ${kind} · ${ts}`)
  }

  // Empty title falls back to DSH Notification; no raw control chars leak.
  const clean = JSON.parse(buildWebhookPayload({
    template: 'feishu', payloadFormat: 'card', kind: 'success',
    title: 'A\u0000B\nC', subtitle: '', body: '', timestamp: ts,
  }).body)
  assert.ok(!/[\u0000-\u001F\u007F-\u009F]/.test(clean.card.header.title.content))
  const untitled = JSON.parse(buildWebhookPayload({
    template: 'feishu', payloadFormat: 'card', timestamp: ts,
  }).body)
  assert.equal(untitled.card.header.title.content, 'DSH Notification')
  assert.equal(untitled.card.header.template, 'green')

  // Signing fields preserved at the top level alongside msg_type/card.
  const signed = JSON.parse(buildWebhookPayload({
    template: 'feishu', payloadFormat: 'card', kind: 'error', title: 'T', timestamp: ts,
    secret: 'SECtest-secret-123', nowMs: 1700000000123,
  }).body)
  assert.equal(signed.timestamp, '1700000000')
  assert.equal(signed.sign, 'QoYX4FZW4G1EXK2I7ralnC+a8vFNj8k//bUsu4yvLR8=')
  assert.equal(signed.msg_type, 'interactive')
  assert.equal(signed.card.header.template, 'red')
  // Invalid secret is ignored in card mode too (never embedded).
  const bogusSecret = JSON.parse(buildWebhookPayload({
    template: 'feishu', payloadFormat: 'card', secret: 'bad\nkey', nowMs: 1700000000123,
  }).body)
  assert.ok(!('sign' in bogusSecret) && !('timestamp' in bogusSecret))
})

test('0.7.4: buildWebhookPayload card format - DingTalk / WeCom / Discord / Slack shape', () => {
  const ts = '2026-01-01T00:00:00.000Z'
  const args = {
    payloadFormat: 'card', kind: 'error',
    title: 'Alert', subtitle: 'Session S', body: 'Something failed', timestamp: ts,
  }

  const dingtalk = JSON.parse(buildWebhookPayload({ ...args, template: 'dingtalk' }).body)
  assert.equal(dingtalk.msgtype, 'markdown')
  assert.equal(dingtalk.markdown.title, 'Alert')
  assert.ok(dingtalk.markdown.text.includes('Alert'))
  assert.ok(dingtalk.markdown.text.includes('error'))
  assert.ok(dingtalk.markdown.text.includes('Session S'))
  assert.ok(dingtalk.markdown.text.includes('Something failed'))
  assert.ok(dingtalk.markdown.text.includes(ts))

  const wecom = JSON.parse(buildWebhookPayload({ ...args, template: 'wecom' }).body)
  assert.equal(wecom.msgtype, 'markdown')
  assert.match(wecom.markdown.content, /<font color="warning">/)
  assert.ok(wecom.markdown.content.includes('Alert'))
  assert.ok(wecom.markdown.content.includes('Something failed'))
  assert.ok(wecom.markdown.content.includes(ts))
  assert.match(JSON.parse(buildWebhookPayload({ ...args, kind: 'success', template: 'wecom' }).body).markdown.content, /<font color="info">/)
  assert.match(JSON.parse(buildWebhookPayload({ ...args, kind: 'idle', template: 'wecom' }).body).markdown.content, /<font color="comment">/)

  const discord = JSON.parse(buildWebhookPayload({ ...args, template: 'discord' }).body)
  assert.equal(Array.isArray(discord.embeds), true)
  assert.equal(discord.embeds.length, 1)
  assert.equal(discord.embeds[0].title, 'Alert')
  assert.equal(discord.embeds[0].description, 'Session S\nSomething failed')
  assert.equal(discord.embeds[0].color, 0xef4444)
  assert.deepEqual(discord.embeds[0].footer, { text: 'DSH Notification · error' })
  assert.equal(discord.embeds[0].timestamp, ts)
  // Color mapping per kind.
  for (const [kind, color] of [['success', 0x22c55e], ['approval', 0xf59e0b], ['needs-input', 0xf59e0b], ['error', 0xef4444], ['idle', 0x64748b]]) {
    const emb = JSON.parse(buildWebhookPayload({ template: 'discord', payloadFormat: 'card', kind, title: 'T', timestamp: ts }).body).embeds[0]
    assert.equal(emb.color, color, kind)
  }
  // Description falls back to safeTitle when subtitle/body empty.
  const discordTitleOnly = JSON.parse(buildWebhookPayload({
    template: 'discord', payloadFormat: 'card', title: 'OnlyTitle', timestamp: ts,
  }).body).embeds[0]
  assert.equal(discordTitleOnly.description, 'OnlyTitle')

  const slack = JSON.parse(buildWebhookPayload({ ...args, template: 'slack' }).body)
  assert.equal(slack.text, 'Alert\nSession S\nSomething failed')
  assert.equal(slack.blocks[0].type, 'header')
  assert.deepEqual(slack.blocks[0].text, { type: 'plain_text', text: 'Alert' })
  assert.equal(slack.blocks[1].type, 'section')
  assert.equal(slack.blocks[1].text.type, 'mrkdwn')
  assert.equal(slack.blocks[slack.blocks.length - 1].type, 'context')
  assert.equal(
    slack.blocks[slack.blocks.length - 1].elements[0].text,
    'DSH Notification · `error` · ' + ts,
  )
  // Header plain_text is capped at 150 chars; mrkdwn section escapes Slack control chars.
  const longSlack = JSON.parse(buildWebhookPayload({
    template: 'slack', payloadFormat: 'card', title: 'T'.repeat(200),
    subtitle: 'a <b> & <!channel>', timestamp: ts,
  }).body)
  assert.equal(longSlack.blocks[0].text.text.length, 140, 'sanitized title is capped at 140 chars')
  assert.ok(longSlack.blocks[1].text.text.includes('&lt;b&gt; &amp; &lt;!channel&gt;'))
  assert.ok(!longSlack.blocks[1].text.text.includes('<b>'))
})

test('0.7.4: payloadFormat invalid/unknown falls back to text; bark/ntfy/generic preserve native payloads', () => {
  const args = { kind: 'error', title: 'T', subtitle: 'S', body: 'B', timestamp: 'fixed' }

  // Text output is byte-identical to pre-0.7.4 for every template.
  for (const template of WEBHOOK_TEMPLATES) {
    const text = buildWebhookPayload({ ...args, template, payloadFormat: 'text' })
    const omitted = buildWebhookPayload({ ...args, template })
    const bogus = buildWebhookPayload({ ...args, template, payloadFormat: 'bogus' })
    const nonString = buildWebhookPayload({ ...args, template, payloadFormat: 42 })
    assert.equal(omitted.body, text.body, template + ' default = text')
    assert.equal(bogus.body, text.body, template + ' bogus = text')
    assert.equal(nonString.body, text.body, template + ' non-string = text')
  }

  // Bark / ntfy / generic keep their existing native structured payloads in card mode.
  for (const template of ['bark', 'ntfy', 'generic']) {
    const text = buildWebhookPayload({ ...args, template, payloadFormat: 'text' })
    const card = buildWebhookPayload({ ...args, template, payloadFormat: 'card' })
    assert.deepEqual(card, text, template + ' card must preserve native payload')
  }
})

test('0.7.4: sendWebhookNotification passes payloadFormat through and generic customTemplate still wins', async () => {
  let seenCard = null
  const res = await sendWebhookNotification({
    url: 'https://open.feishu.cn/open-apis/bot/v2/hook/TOKEN',
    template: 'feishu',
    kind: 'error',
    title: 'Alert',
    subtitle: 'Sub',
    body: 'Body',
    timestamp: '2026-01-01T00:00:00.000Z',
    payloadFormat: 'card',
    fetchFn: async (url, init) => {
      seenCard = init
      return { ok: true, status: 200, text: async () => '{"code":0}' }
    },
  })
  assert.equal(res.ok, true)
  assert.equal(seenCard.headers['content-type'], 'application/json')
  const cardBody = JSON.parse(seenCard.body)
  assert.equal(cardBody.msg_type, 'interactive')
  assert.equal(cardBody.card.header.template, 'red')
  assert.equal(cardBody.card.header.title.content, 'Alert')

  // Default (no payloadFormat) stays text for backwards compatibility.
  let seenText = null
  await sendWebhookNotification({
    url: 'https://example.com/hook',
    template: 'slack',
    title: 'T',
    fetchFn: async (url, init) => {
      seenText = init
      return { ok: true, status: 200 }
    },
  })
  assert.deepEqual(JSON.parse(seenText.body), { text: 'T' })

  // Generic + customTemplate still renders the custom JSON template even with card format.
  let seenCustom = null
  const template = '{"title":"{{title}}","kind":"{{type}}"}'
  const custom = await sendWebhookNotification({
    url: 'https://example.com/hook',
    template: 'generic',
    kind: 'approval',
    title: 'Custom',
    payloadFormat: 'card',
    customTemplate: template,
    fetchFn: async (url, init) => {
      seenCustom = init
      return { ok: true, status: 200 }
    },
  })
  assert.equal(custom.ok, true)
  assert.deepEqual(JSON.parse(seenCustom.body), { title: 'Custom', kind: 'approval' })
})
