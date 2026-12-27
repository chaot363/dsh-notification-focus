// origin: opencode-agent/hy4-flash-free | 2026-11-26T00:00:00+08:00 | pure-function tests for one-time approval tokens, navigation-only whitelist and XML escaping
// 运行：node plugins/dsh-notification/tests/approval-actions.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

process.env.DSH_NOTIFICATION_NO_TOAST = '1';

const here = dirname(fileURLToPath(import.meta.url));
const modPath = resolve(here, '..', 'approval-actions.js');
const A = await import('file://' + modPath.replace(/\\/g, '/'));

// Deterministic clock + deterministic 24-byte tokens (base64url, 32 chars).
function makeStore(opts = {}) {
  let t = 1000000;
  let counter = 0;
  const store = A.createApprovalActionStore({
    now: () => t,
    randomBytes: (n) => {
      counter += 1;
      return Buffer.alloc(n, counter);
    },
    ...opts,
  });
  return {
    store,
    advance(ms) { t += ms; },
    setTime(ms) { t = ms; },
    get time() { return t; },
  };
}

test('issue + consume succeeds for a fresh, key-matching token', () => {
  const { store } = makeStore();
  const token = store.issue('asked-abc');
  assert.match(token, /^[A-Za-z0-9_-]{16,128}$/);
  assert.equal(store.size, 1);
  assert.equal(store.consume(token, 'asked-abc'), true);
  assert.equal(store.size, 0);
});

test('forged / guessed token is rejected', () => {
  const { store } = makeStore();
  store.issue('asked-abc');
  assert.equal(store.consume('A'.repeat(32), 'asked-abc'), false);
  assert.equal(store.consume('short', 'asked-abc'), false);
  assert.equal(store.consume(undefined, 'asked-abc'), false);
  assert.equal(store.consume(null, 'asked-abc'), false);
  // bad shape never even reaches the store
  assert.equal(store.consume('"><script>alert(1)</script>', 'asked-abc'), false);
});

test('replay is rejected: token is single-use', () => {
  const { store } = makeStore();
  const token = store.issue('asked-abc');
  assert.equal(store.consume(token, 'asked-abc'), true);
  assert.equal(store.consume(token, 'asked-abc'), false);
  assert.equal(store.consume(token, 'asked-abc'), false);
});

test('expired token is rejected (TTL capped at 2 minutes)', () => {
  const clock = makeStore({ ttlMs: 5000 });
  const { store, advance } = clock;
  const token = store.issue('asked-abc');
  assert.equal(store.consume(token, 'asked-abc'), true); // inside TTL

  const t2 = store.issue('asked-xyz');
  advance(5001);
  assert.equal(store.consume(t2, 'asked-xyz'), false); // expired
  assert.equal(store.size, 0);

  const issuedAt = clock.time;
  const t3 = store.issue('asked-over', 999999999);
  assert.equal(store.snapshot()[0].expiresAt - issuedAt <= A.MAX_TTL_MS, true);
  advance(A.MAX_TTL_MS + 1);
  assert.equal(store.consume(t3, 'asked-over'), false);
});

test('token bound to another key is rejected and NOT burned', () => {
  const { store } = makeStore();
  const token = store.issue('asked-abc');
  assert.equal(store.consume(token, 'asked-other'), false);
  assert.equal(store.size, 1); // still valid for the right key
  assert.equal(store.consume(token, 'asked-abc'), true);
});

test('validateApprovalAction never grants: only navigation, whitelist is closed', () => {
  const { store } = makeStore();
  const good = A.issueApprovalToken('asked-abc', undefined, { store });
  const ok = A.validateApprovalAction({ op: 'open-approval', token: good, key: 'asked-abc' }, { store });
  assert.equal(ok.ok, true);
  assert.equal(ok.op, 'open-approval');
  assert.deepEqual(ok.navigate, { kind: 'open-approval-card' });
  assert.equal('outcome' in ok, false);
  assert.equal('allowed-once' in ok, false);

  // Every privilege-granting / decision op must be rejected, even with a valid token.
  for (const op of ['approve', 'allow', 'allow-once', 'allowed-once', 'reject', 'decide', 'approval/decide', '__proto__', 'constructor', 'toString', '', undefined]) {
    const local = makeStore();
    const tok = A.issueApprovalToken('asked-abc', undefined, { store: local.store });
    const res = A.validateApprovalAction({ op, token: tok, key: 'asked-abc' }, { store: local.store });
    assert.equal(res.ok, false, 'must reject op: ' + String(op));
    assert.equal(local.store.size, 1, 'rejected op must not consume token');
  }
  assert.deepEqual(A.ALLOWED_OPS, ['open-approval']);
  assert.equal(A.OP_OPEN_APPROVAL, 'open-approval');
});

test('validateApprovalAction is fail-closed on malformed input, never throws', () => {
  const { store } = makeStore();
  for (const bad of [undefined, null, 42, 'x', [], {}, { op: 'open-approval' }, { op: 'open-approval', token: 'x', key: 'y' }]) {
    const res = A.validateApprovalAction(bad, { store });
    assert.equal(res.ok, false);
    assert.equal(typeof res.reason, 'string');
  }
});

test('buildApprovalActions emits no approve/reject action and fails closed on bad input', () => {
  const token = 'A'.repeat(32);
  const actions = A.buildApprovalActions({ askedId: 'asked-abc', token });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].op, 'open-approval');
  const serialized = JSON.stringify(actions).toLowerCase();
  for (const forbidden of ['approve', 'allow', 'reject', 'decide', 'allowed-once', 'justification', 'arguments']) {
    assert.equal(serialized.includes(forbidden), false, 'no ' + forbidden + ' in actions');
  }
  assert.deepEqual(A.buildApprovalActions({ askedId: '', token }), []);
  assert.deepEqual(A.buildApprovalActions({ askedId: 'asked-abc', token: 'bad token' }), []);
  assert.deepEqual(A.buildApprovalActions(), []);
});

test('buildActionXml escapes attribute values and contains no image or decision verb', () => {
  const token = 'AbCdEf0123456789AbCdEf0123456789';
  const key = 'asked-abc';
  const actions = A.buildApprovalActions({ askedId: key, token });
  const xml = A.buildActionXml(actions);
  assert.match(xml, /^<actions><action activationType="protocol" arguments="dshnotify:\/\/act\?op=open-approval&amp;token=/);
  assert.match(xml, /&amp;t=asked-abc"/);
  assert.match(xml, /content="Open approval in DSH"\/><\/actions>$/);
  assert.equal(xml.includes('<image'), false);
  assert.equal(/allow|approve|reject|decide/i.test(xml.replace('Open approval in DSH', '')), false);
  assert.equal(xml.includes('&amp;'), true); // separators escaped

  // Hostile label/token/key cannot break out of the attribute: escape, do not execute.
  const hostile = A.buildActionXml([{ op: 'open-approval', token, key, label: '"><script>alert(1)</script>' }]);
  assert.match(hostile, /content="&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;"/);
  assert.equal(hostile.includes('<script>'), false);
  assert.equal(A.buildActionXml([{ op: 'open-approval', token, key, label: 'x'.repeat(41) }]), '');
  assert.equal(A.buildActionXml([{ op: 'open-approval', token: '"><script>', key, label: 'x' }]), '');
  assert.equal(A.buildActionXml([{ op: 'open-approval', token, key: 'asked&"<script>', label: 'x' }]), '');
  assert.equal(A.escapeXmlAttribute('a&b<c>d"e\'f'), 'a&amp;b&lt;c&gt;d&quot;e&apos;f');
});

test('buildActionXml refuses unknown ops and empty/oversized lists', () => {
  const token = 'AbCdEf0123456789AbCdEf0123456789';
  assert.equal(A.buildActionXml([]), '');
  assert.equal(A.buildActionXml([{ op: 'approve', token, key: 'asked-abc', label: 'x' }]), '');
  assert.equal(A.buildActionXml([
    { op: 'open-approval', token, key: 'asked-abc', label: 'x' },
    { op: 'open-approval', token, key: 'asked-abc', label: 'y' },
  ]), '');
});

test('parseNotifyUrl accepts canonical URL only', () => {
  const token = 'AbCdEf0123456789AbCdEf0123456789';
  const url = 'dshnotify://act?op=open-approval&token=' + token + '&t=asked-abc';
  assert.deepEqual(A.parseNotifyUrl(url), { op: 'open-approval', token, key: 'asked-abc' });
  assert.equal(A.parseNotifyUrl('dshnotify://act?op=approve&token=' + token + '&t=asked-abc'), null);
  assert.equal(A.parseNotifyUrl('dshnotify://act?token=' + token + '&op=open-approval&t=asked-abc'), null);
  assert.equal(A.parseNotifyUrl('dshnotify://act?op=open-approval&token=' + token + '&t=asked-abc&extra=1'), null);
  assert.equal(A.parseNotifyUrl('javascript:alert(1)'), null);
  assert.equal(A.parseNotifyUrl('dshnotify://act?op=open-approval&token=' + token + '&t=' + encodeURIComponent('"><script>')), null);
});

test('end-to-end: URL from XML -> parse -> validate -> single-use navigation', () => {
  const { store } = makeStore();
  const token = A.issueApprovalToken('asked-abc', undefined, { store });
  const xml = A.buildActionXml(A.buildApprovalActions({ askedId: 'asked-abc', token }));
  // Recover the canonical URL from the escaped attribute (mirror of PS Decode step).
  const m = /arguments="([^"]+)"/.exec(xml);
  assert.ok(m);
  const url = m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  const parsed = A.parseNotifyUrl(url);
  assert.deepEqual(parsed, { op: 'open-approval', token, key: 'asked-abc' });
  assert.equal(A.validateApprovalAction(parsed, { store }).ok, true);
  assert.equal(A.validateApprovalAction(parsed, { store }).ok, false); // replay
});

test('token store never throws on hostile input and revokes on decision', () => {
  const { store } = makeStore();
  assert.equal(store.issue(''), '');
  assert.equal(store.issue('bad key with spaces'), '');
  assert.equal(store.issue('asked-abc', -1), '');
  const token = store.issue('asked-abc');
  assert.equal(store.revokeKey('asked-other'), 0);
  assert.equal(store.revokeKey('asked-abc'), 1);
  assert.equal(store.consume(token, 'asked-abc'), false);
  assert.equal(store.revokeKey('asked-abc'), 0);
});

test('fixed body hint accepts no model input', () => {
  assert.equal(A.formatApprovalBody(), A.formatApprovalBody('injected justification'));
  assert.equal(/allow|approve|reject|decide/i.test(A.formatApprovalBody()), false);
});

test('deadcorner: peek validates without burning the token; validators honour peekOnly', () => {
  const { store } = makeStore();
  const token = store.issue('asked-peek');
  assert.equal(store.peek(token, 'asked-peek'), true);
  assert.equal(store.size, 1, 'peek 绝不能消费');
  assert.equal(store.peek(token, 'asked-other'), false);
  assert.equal(store.peek('A'.repeat(32), 'asked-peek'), false);
  const peeked = A.validateRejectAction({ op: 'reject', token, key: 'asked-peek' }, { store, peekOnly: true });
  assert.equal(peeked.ok, true);
  assert.equal(peeked.peeked, true);
  assert.equal(store.size, 1, 'peekOnly 校验后票仍在');
  const consumed = A.validateRejectAction({ op: 'reject', token, key: 'asked-peek' }, { store });
  assert.equal(consumed.ok, true);
  assert.equal(consumed.peeked, undefined, '真消费结果不带 peeked 标记');
  assert.equal(store.size, 0);
  assert.equal(A.validateRejectAction({ op: 'reject', token, key: 'asked-peek' }, { store, peekOnly: true }).ok, false, '已消费的票 peek 也失败');
});

test('deadcorner: per-store maxTtlMs caps explicit TTL (approve store cannot be inflated to 30min)', () => {
  const clock = makeStore({ ttlMs: 120000, maxTtlMs: 120000 });
  const token = clock.store.issue('asked-cap', 1800000);
  assert.ok(token);
  const exp = clock.store.snapshot()[0].expiresAt - clock.time;
  assert.equal(exp, 120000, '显式 30min 传参必须被本店上限钳回 120s');
  clock.advance(120001);
  assert.equal(clock.store.consume(token, 'asked-cap'), false, '120s 后到期');
});

test('deadcorner: escapeXmlAttribute strips illegal XML codepoints and lone surrogates', () => {
  const dirty = "a<b>&\"'\u0001\u000B\uFFFEc\ud800d\udc00e";
  const out = A.escapeXmlAttribute(dirty);
  assert.equal(out, 'a&lt;b&gt;&amp;&quot;&apos;cde');
  assert.ok(!/[\u0000-\u001F\uFFFE\uFFFF]/.test(out), '输出不得残留 XML 非法码点');
});

test('buildActionXml is annotated legacy/test-only while keeping export parity and closed whitelist', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../approval-actions.js', import.meta.url), 'utf8');
  assert.ok(src.includes('@deprecated LEGACY / TEST-ONLY'), 'buildActionXml must carry a deprecation annotation');
  assert.equal(typeof A.buildActionXml, 'function', 'export parity: buildActionXml stays exported for legacy tests');
  assert.ok(Object.prototype.hasOwnProperty.call(A.default, 'buildActionXml'), 'default export parity');
  // Security is not relaxed: only the legacy open-approval op is accepted.
  const token = 'AbCdEf0123456789AbCdEf0123456789';
  assert.equal(A.buildActionXml([{ op: 'approve', token, key: 'asked-abc', label: 'x' }]), '');
  assert.equal(A.buildActionXml([{ op: 'reject', token, key: 'asked-abc', label: 'x' }]), '');
  assert.deepEqual(A.ALLOWED_OPS, ['open-approval']);
});
