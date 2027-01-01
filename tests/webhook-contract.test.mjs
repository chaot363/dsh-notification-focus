// origin: deepseek-v4.1-flash/w073-w2-webhook | 2026-12-27T00:00:00+08:00 | Tests: single-source webhook-contract.js (SSRF URL corpus, secret, custom headers blocklist, custom JSON template escaping)

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  WEBHOOK_TEMPLATES,
  WEBHOOK_TRIGGERS,
  WEBHOOK_SIGNING_TEMPLATES,
  MAX_WEBHOOK_URL_LEN,
  MAX_WEBHOOK_SECRET_LEN,
  MAX_WEBHOOK_CUSTOM_HEADERS,
  MAX_WEBHOOK_HEADER_NAME_LEN,
  MAX_WEBHOOK_HEADER_VALUE_LEN,
  MAX_WEBHOOK_CUSTOM_TEMPLATE_LEN,
  FORBIDDEN_WEBHOOK_HEADERS,
  WEBHOOK_TEMPLATE_PLACEHOLDERS,
  validateWebhookUrl,
  validateWebhookSecret,
  redactWebhookUrl,
  validateWebhookCustomHeaders,
  validateWebhookCustomTemplate,
  renderWebhookCustomTemplate,
} from '../webhook-contract.js'

test('contract constants are frozen and exact', () => {
  assert.equal(Object.isFrozen(WEBHOOK_TEMPLATES), true)
  assert.equal(Object.isFrozen(WEBHOOK_TRIGGERS), true)
  assert.equal(Object.isFrozen(WEBHOOK_SIGNING_TEMPLATES), true)
  assert.equal(Object.isFrozen(FORBIDDEN_WEBHOOK_HEADERS), true)
  assert.equal(Object.isFrozen(WEBHOOK_TEMPLATE_PLACEHOLDERS), true)

  assert.deepEqual([...WEBHOOK_TEMPLATES], ['generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack', 'telegram', 'serverchan', 'pushplus', 'gotify'])
  assert.deepEqual([...WEBHOOK_TRIGGERS], ['away', 'urgent', 'always'])
  assert.deepEqual([...WEBHOOK_SIGNING_TEMPLATES], ['dingtalk', 'feishu'])
  assert.deepEqual([...WEBHOOK_TEMPLATE_PLACEHOLDERS], ['title', 'body', 'type', 'session', 'timestamp', 'host', 'event'])
  assert.equal(MAX_WEBHOOK_URL_LEN, 2048)
  assert.equal(MAX_WEBHOOK_SECRET_LEN, 512)
  assert.equal(MAX_WEBHOOK_CUSTOM_HEADERS, 8)
  assert.equal(MAX_WEBHOOK_HEADER_NAME_LEN, 64)
  assert.equal(MAX_WEBHOOK_HEADER_VALUE_LEN, 512)
  assert.equal(MAX_WEBHOOK_CUSTOM_TEMPLATE_LEN, 2048)

  for (const name of [
    'host', 'content-length', 'transfer-encoding', 'connection', 'keep-alive', 'cookie', 'set-cookie',
    'proxy-authorization', 'proxy-authenticate', 'proxy-connection', 'upgrade', 'te', 'trailer',
    'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'origin', 'referer', 'content-type',
  ]) {
    assert.ok(FORBIDDEN_WEBHOOK_HEADERS.includes(name), 'missing forbidden header: ' + name)
  }
})

// ── URL / SSRF differential corpus ─────────────────────────────────────────

test('validateWebhookUrl accepts public https corpus', () => {
  const accepted = [
    'https://hooks.slack.com/services/T/B/X',
    'https://api.day.app/ABC123/push',
    'https://example.com/hook',
    'https://example.com:8443/a?b=1',
    'https://8.8.8.8/hook',
    'https://[2001:db8::1]/hook',
    'https://172.15.0.1/hook',
    'https://172.32.0.1/hook',
    'https://192.169.1.1/hook',
    'https://1.1.1.1/',
    'https://sub.domain.example.com/path#' + 'x'.repeat(100),
  ]
  for (const raw of accepted) {
    const res = validateWebhookUrl(raw)
    assert.equal(res.ok, true, raw)
    assert.equal(res.error, '', raw)
    assert.ok(typeof res.url === 'string' && res.url.length > 0)
    assert.ok(typeof res.host === 'string' && res.host.length > 0)
  }
  assert.deepEqual(validateWebhookUrl('https://hooks.slack.com/services/T/B/X'), {
    ok: true,
    url: 'https://hooks.slack.com/services/T/B/X',
    host: 'hooks.slack.com',
    error: '',
  })
  // Surrounding whitespace is trimmed for delivery path.
  assert.equal(validateWebhookUrl('  https://example.com/hook  ').url, 'https://example.com/hook')
  assert.equal(validateWebhookUrl('https://example.com:8443/a?b=1').host, 'example.com:8443')
})

test('validateWebhookUrl rejects malformed/protocol/credential/SSRF corpus without throwing', () => {
  for (const raw of [undefined, null, 123, true, {}, [], () => {}, Symbol('x')]) {
    assert.deepEqual(validateWebhookUrl(raw), { ok: false, url: '', host: '', error: 'invalid-type' })
  }
  for (const raw of ['', '   ', '\t\n']) {
    assert.equal(validateWebhookUrl(raw).error, 'empty', JSON.stringify(raw))
  }
  assert.equal(validateWebhookUrl('https://example.com/' + 'a'.repeat(MAX_WEBHOOK_URL_LEN)).error, 'too-long')

  for (const raw of ['https://example.com/a b', 'https://example.com/a\nb', 'https://example.com/\u0000', 'https://example.com/\u0085']) {
    assert.equal(validateWebhookUrl(raw).ok, false, raw)
    assert.equal(validateWebhookUrl(raw).error, 'invalid-characters', raw)
  }
  assert.equal(validateWebhookUrl('not-a-url').error, 'invalid-url')
  assert.equal(validateWebhookUrl('https://').error, 'invalid-url')

  for (const raw of ['ftp://example.com/x', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/plain,hi', 'ws://example.com/x', 'wss://example.com/x']) {
    assert.equal(validateWebhookUrl(raw).error, 'invalid-protocol', raw)
    assert.equal(validateWebhookUrl(raw).host, '', raw)
  }

  for (const raw of [
    'http://example.com/hook',
    'http://127.0.0.1:8080/hook',
    'http://localhost:3000/hook',
    'http://[::1]:9000/hook',
    'http://10.0.0.1/hook',
  ]) {
    assert.equal(validateWebhookUrl(raw).error, 'https-required', raw)
  }

  for (const [raw, opts] of [
    ['https://user:pass@example.com/hook', undefined],
    ['https://user@example.com/hook', undefined],
    ['http://user:pass@127.0.0.1:8080/hook', { allowLoopbackHttp: true }],
    ['https://user:pass@127.0.0.1/hook', { allowLoopbackHttp: true }],
  ]) {
    const res = validateWebhookUrl(raw, opts)
    assert.equal(res.ok, false, raw)
    assert.equal(res.error, 'credentials-in-url', raw)
    assert.equal(res.url, '', raw)
    assert.equal(res.host, '', raw)
  }

  const blocked = [
    'https://169.254.169.254/latest/meta-data',
    'https://169.254.1.1/',
    'https://[fe80::1]/',
    'https://[::ffff:169.254.169.254]/',
    'https://[::ffff:a9fe:a9fe]/',
    'https://[::ffff:10.0.0.1]/',
    'https://0.0.0.0/',
    'https://0.1.2.3/',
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
    'https://foo.localhost/',
    'https://foo.local/',
    'https://service.internal/',
    'https://2130706433/',
    'https://0x7f000001/',
    'https://0177.0.0.1/',
  ]
  for (const raw of blocked) {
    const res = validateWebhookUrl(raw)
    assert.equal(res.ok, false, raw)
    assert.equal(res.error, 'private-host-blocked', raw)
    assert.equal(res.url, '', raw)
    assert.equal(res.host, '', raw)
  }
})

test('validateWebhookUrl allowLoopbackHttp only opens loopback http/https, never metadata/private', () => {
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

  assert.equal(validateWebhookUrl('http://127.0.0.2/hook', { allowLoopbackHttp: true }).error, 'https-required')
  assert.equal(validateWebhookUrl('http://10.0.0.1/hook', { allowLoopbackHttp: true }).error, 'https-required')
  assert.equal(validateWebhookUrl('http://example.com/hook', { allowLoopbackHttp: true }).error, 'https-required')

  for (const raw of [
    'https://169.254.169.254/',
    'https://metadata.google.internal/',
    'https://10.0.0.1/',
    'https://192.168.1.1/',
    'https://[::ffff:169.254.169.254]/',
    'https://foo.local/',
    'https://api.internal/',
  ]) {
    const res = validateWebhookUrl(raw, { allowLoopbackHttp: true })
    assert.equal(res.ok, false, raw)
    assert.equal(res.error, 'private-host-blocked', raw)
  }
  // Non-object options degrade safely to defaults.
  assert.equal(validateWebhookUrl('https://example.com/hook', null).ok, true)
  assert.equal(validateWebhookUrl('http://127.0.0.1/hook', null).ok, false)
})

test('redactWebhookUrl strips path, query, fragment, credentials and non-http inputs', () => {
  assert.equal(redactWebhookUrl('https://hooks.slack.com/services/T000/B000/SUPERSECRET?token=TOPSECRET#frag'), 'https://hooks.slack.com/...')
  assert.equal(redactWebhookUrl('http://127.0.0.1:8080/webhook?token=abc'), 'http://127.0.0.1:8080/...')
  const redacted = redactWebhookUrl('https://user:secret@example.com/path?token=TOPSECRET#frag')
  assert.equal(redacted, 'https://example.com/...')
  for (const leak of ['user', 'secret', 'path', 'TOPSECRET', 'token', 'frag']) {
    assert.ok(!redacted.includes(leak))
  }
  assert.equal(redactWebhookUrl('https://example.com'), 'https://example.com/...')
  for (const raw of ['', '   ', null, undefined, 123, 'not a url', 'ftp://example.com/x', 'javascript:alert(1)']) {
    assert.equal(redactWebhookUrl(raw), '', String(raw))
  }
})

// ── Secrets ────────────────────────────────────────────────────────────────

test('validateWebhookSecret accepts empty/safe strings and rejects invalid input', () => {
  assert.deepEqual(validateWebhookSecret(''), { ok: true, secret: '', error: '' })
  assert.deepEqual(validateWebhookSecret('  SecRET-with spaces  '), { ok: true, secret: '  SecRET-with spaces  ', error: '' })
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

// ── Custom headers ─────────────────────────────────────────────────────────

test('validateWebhookCustomHeaders: undefined/null ok empty; non-plain types rejected', () => {
  assert.deepEqual(validateWebhookCustomHeaders(undefined), { ok: true, headers: {}, error: '' })
  assert.deepEqual(validateWebhookCustomHeaders(null), { ok: true, headers: {}, error: '' })
  for (const bad of [[], ['X-A'], 'X-A: 1', 42, true, () => {}, new Date(), new Map()]) {
    const res = validateWebhookCustomHeaders(bad)
    assert.equal(res.ok, false, String(bad))
    assert.equal(res.error, 'invalid-type', String(bad))
    assert.deepEqual(res.headers, {})
  }
})

test('validateWebhookCustomHeaders: accepts up to 8 safe headers preserving name and value', () => {
  const input = {}
  for (let i = 0; i < 8; i += 1) input[`X-Custom-${i}`] = `value-${i}`
  const before = JSON.stringify(input)
  const res = validateWebhookCustomHeaders(input)
  assert.equal(res.ok, true)
  assert.equal(res.error, '')
  assert.deepEqual(res.headers, input)
  assert.equal(JSON.stringify(input), before, 'input must not be mutated')

  // Exact value preserved (no trimming), empty value allowed, Latin-1 allowed; non-Latin-1 rejected.
  const exact = validateWebhookCustomHeaders({ 'X-Space': '  keep spaces  ', 'X-Empty': '', 'X-Token': 'abc-123' })
  assert.deepEqual(exact, {
    ok: true,
    headers: { 'X-Space': '  keep spaces  ', 'X-Empty': '', 'X-Token': 'abc-123' },
    error: '',
  })
  const nonLatin1 = validateWebhookCustomHeaders({ 'X-Uni': '值' })
  assert.equal(nonLatin1.ok, false)
  assert.equal(nonLatin1.error, 'invalid-header-value')

  const nine = { ...input, 'X-Custom-8': 'value-8' }
  assert.equal(validateWebhookCustomHeaders(nine).error, 'too-many-headers')
})

test('validateWebhookCustomHeaders: rejects invalid names, forbidden headers, case-dupes and bad values', () => {
  for (const name of ['', 'Bad Name', 'Bad_Name', 'Bad:Name', 'X-Ünicode', 'a'.repeat(65)]) {
    const res = validateWebhookCustomHeaders({ [name]: 'v' })
    assert.equal(res.ok, false, JSON.stringify(name))
    assert.equal(res.error, 'invalid-header-name', JSON.stringify(name))
  }

  const forbiddenUpper = ['Host', 'CONTENT-TYPE', 'Proxy-X-Custom', 'proxy-', 'Sec-Fetch-Site', 'sec-websocket-key', 'SEC-FOO']
  for (const name of new Set([...FORBIDDEN_WEBHOOK_HEADERS, ...forbiddenUpper])) {
    if (!/^[A-Za-z0-9-]+$/.test(name)) continue
    const res = validateWebhookCustomHeaders({ [name]: 'v' })
    const lower = name.toLowerCase()
    const expected = FORBIDDEN_WEBHOOK_HEADERS.includes(lower) || lower.startsWith('proxy-') || lower.startsWith('sec-')
      ? 'forbidden-header'
      : null
    if (expected) {
      assert.equal(res.ok, false, name)
      assert.equal(res.error, expected, name)
    }
  }

  // Mixed-case forbidden variants.
  for (const name of ['HOST', 'Content-Type', 'CoOkIe', 'X-Forwarded-For', 'Proxy-Authorization', 'Sec-WebSocket-Key']) {
    assert.equal(validateWebhookCustomHeaders({ [name]: 'v' }).error, 'forbidden-header', name)
  }

  // Case-insensitive duplicate detection.
  const dupe = validateWebhookCustomHeaders({ 'X-Trace-Id': '1', 'x-trace-id': '2' })
  assert.equal(dupe.ok, false)
  assert.equal(dupe.error, 'duplicate-header')

  // Prototype-pollution-ish keys rejected (even when created as own JSON keys).
  for (const raw of [
    JSON.parse('{"__proto__":"v"}'),
    JSON.parse('{"constructor":"v"}'),
    JSON.parse('{"prototype":"v"}'),
  ]) {
    const res = validateWebhookCustomHeaders(raw)
    assert.equal(res.ok, false)
    assert.equal(res.error, 'invalid-header-name')
    assert.equal({}.polluted, undefined)
  }

  // Values: non-string, too long, CR/LF/control characters.
  for (const value of [42, true, null, undefined, {}, [], 'x'.repeat(513), 'a\rb', 'a\nb', 'a\r\nb', 'a\tb', 'a\u0000b', 'a\u007fb']) {
    const res = validateWebhookCustomHeaders({ 'X-Ok': value })
    assert.equal(res.ok, false, JSON.stringify(value))
    assert.equal(res.error, 'invalid-header-value', JSON.stringify(value))
  }
})

// ── Custom JSON payload templates ──────────────────────────────────────────

test('validateWebhookCustomTemplate: empty forms valid, type/length/control/placeholder rules enforced', () => {
  assert.deepEqual(validateWebhookCustomTemplate(undefined), { ok: true, template: '', error: '' })
  assert.deepEqual(validateWebhookCustomTemplate(null), { ok: true, template: '', error: '' })
  assert.deepEqual(validateWebhookCustomTemplate(''), { ok: true, template: '', error: '' })

  for (const bad of [42, true, {}, [], () => {}]) {
    assert.deepEqual(validateWebhookCustomTemplate(bad), { ok: false, template: '', error: 'invalid-type' })
  }
  assert.deepEqual(validateWebhookCustomTemplate('x'.repeat(2049)), { ok: false, template: '', error: 'too-long' })

  for (const bad of ['{"t":"\u0000"}', '{"t":"\u0001"}', '{"t":"\u000b"}', '{"t":"\u000c"}', '{"t":"\r"}', '{"t":"\u001f"}', '{"t":"\u007f"}']) {
    assert.equal(validateWebhookCustomTemplate(bad).error, 'invalid-characters', JSON.stringify(bad))
  }

  const allPlaceholders = '{"title":"{{title}}","body":"{{body}}","type":"{{type}}","session":"{{session}}","timestamp":"{{timestamp}}","host":"{{host}}","event":"{{event}}"}'
  const ok = validateWebhookCustomTemplate(allPlaceholders)
  assert.deepEqual(ok, { ok: true, template: allPlaceholders, error: '' })

  // Formatting newlines/tabs are allowed.
  const pretty = '{\n\t"title": "{{title}}",\n\t"body": "{{body}}"\n}'
  assert.equal(validateWebhookCustomTemplate(pretty).ok, true)
  assert.equal(validateWebhookCustomTemplate(pretty).template, pretty)

  for (const bad of [
    '{"title":"{{unknown}}"}',
    '{"title":"{{ title }}"}',
    '{"title":"{{}}"}',
    '{"title":"{{title"}',
    '{"title":"{{__proto__}}"}',
    '{"title":"{{constructor}}"}',
    '{"a":"{{{title}}}"}',
  ]) {
    const res = validateWebhookCustomTemplate(bad)
    assert.equal(res.ok, false, bad)
    assert.equal(res.error, 'unknown-placeholder', bad)
  }

  // Must render to a valid plain JSON object (not invalid JSON / array / scalar).
  for (const bad of [
    '{"title": {{title}}}',
    '{{title}}',
    '{"title":"unterminated}',
    '[{"title":"{{title}}"}]',
    '[]',
    '"{{title}}"',
    '123',
    'null',
    'true',
    '   ',
  ]) {
    const res = validateWebhookCustomTemplate(bad)
    assert.equal(res.ok, false, JSON.stringify(bad))
    assert.ok(['invalid-json', 'invalid-template'].includes(res.error), bad + ' -> ' + res.error)
  }
})

test('renderWebhookCustomTemplate: strict JSON escaping blocks quote/backslash/newline/brace injection', () => {
  const template = '{"title":"{{title}}","body":"{{body}}","session":"{{session}}","host":"{{host}}","event":"{{event}}"}'
  const hostile = {
    title: 'done "x" \\ } {"injected":true}',
    body: 'line1\nline2\r\n\tend',
    session: 'sid" , "admin": true',
    host: 'example.com',
    event: 'notification',
  }
  const res = renderWebhookCustomTemplate(template, hostile)
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.error, '')
  const parsed = JSON.parse(res.body)
  assert.deepEqual(Object.keys(parsed).sort(), ['body', 'event', 'host', 'session', 'title'])
  assert.equal(parsed.title, hostile.title)
  assert.equal(parsed.body, hostile.body)
  assert.equal(parsed.session, hostile.session)
  assert.equal(parsed.host, 'example.com')
  assert.equal(parsed.event, 'notification')
  assert.equal('injected' in parsed, false)
  assert.equal('admin' in parsed, false)

  // Missing vars become empty strings; null/undefined become empty strings.
  const empty = renderWebhookCustomTemplate('{"a":"{{title}}","b":"{{body}}"}', { title: null })
  assert.equal(empty.ok, true)
  assert.deepEqual(JSON.parse(empty.body), { a: '', b: '' })

  // Errors are structured and never include hostile values.
  assert.equal(renderWebhookCustomTemplate(42, {}).error, 'invalid-type')
  assert.equal(renderWebhookCustomTemplate('{"a":"{{nope}}"}', {}).error, 'unknown-placeholder')
  assert.equal(renderWebhookCustomTemplate('not json', {}).error, 'invalid-json')
  assert.equal(renderWebhookCustomTemplate('["{{title}}"]', { title: 'x' }).error, 'invalid-template')
  const leak = renderWebhookCustomTemplate('{"a":"{{title}}"}', { title: 'SECRET"', bad: 1 })
  assert.equal(leak.ok, true)
  assert.ok(leak.body.includes('SECRET'))
})
