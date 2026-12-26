// origin: deepseek-v4.1-flash/w071p-webhook-mod | 2026-12-26T00:00:00+08:00 | 测试：离席元数据-only Webhook 模块（URL/SSRF 校验、脱敏、门控、8 模板、硬超时、有界队列）

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  WEBHOOK_TEMPLATES,
  WEBHOOK_TRIGGERS,
  MAX_WEBHOOK_URL_LEN,
  validateWebhookUrl,
  redactWebhookUrl,
  shouldSendWebhook,
  buildWebhookPayload,
  sendWebhookNotification,
  createWebhookSender,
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
  assert.deepEqual([...WEBHOOK_TEMPLATES], ['generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack'])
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
    const res = await sendWebhookNotification({ url: 'https://example.com/hook', title: 'T' })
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
    const res = await sendWebhookNotification({ url: 'https://example.com/hook' })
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
  assert.deepEqual(dropped, { ok: false, dropped: true, error: 'queue-full' })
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

test('createWebhookSender clear() drops queued tasks but lets active finish', async () => {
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
  assert.deepEqual(await p2, { ok: false, dropped: true, error: 'cleared' })
  assert.deepEqual(await p3, { ok: false, dropped: true, error: 'cleared' })
  assert.equal(sender.pendingCount(), 1)
  assert.equal(calls, 1)

  d.resolve({ ok: true, status: 200 })
  assert.deepEqual(await p1, { ok: true, status: 200, host: 'example.com', error: '', timeout: false })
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
    assert.deepEqual(r, { ok: false, dropped: true, error: 'queue-full' })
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
    assert.deepEqual(dropped, { ok: false, dropped: true, error: 'queue-full' })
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
