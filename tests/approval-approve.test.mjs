// origin: opencode-agent/hy4-flash-free | 2026-11-27T09:09:18+08:00 | 2026-11-27 授权的 approve 绑定令牌 / 决策按钮 XML 纯函数测试

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import {
  APPROVE_OP,
  APPROVE_TOKEN_TTL_MS,
  MAX_TTL_MS,
  createApprovalActionStore,
  validateApproveAction,
  buildDecisionActionXml,
} from '../approval-actions.js'

const here = dirname(fileURLToPath(import.meta.url))

function makeStore(opts = {}) {
  let t = 1000000
  let counter = 0
  const store = createApprovalActionStore({
    now: () => t,
    randomBytes: (n) => { counter += 1; return Buffer.alloc(n, counter) },
    ...opts,
  })
  return { store, advance(ms) { t += ms }, get time() { return t } }
}

function binding(over = {}) {
  return {
    callId: 'call-7f3a',
    sessionId: 'sess-9c1',
    toolName: 'Bash',
    argsHash: '0123456789abcdef',
    ...over,
  }
}

function approveAction(token, key, b) {
  return { op: APPROVE_OP, token, key, ...b }
}

test('approve constants: op=approve, TTL exactly 120s, within global cap', () => {
  assert.equal(APPROVE_OP, 'approve')
  assert.equal(APPROVE_TOKEN_TTL_MS, 120 * 1000)
  assert.ok(APPROVE_TOKEN_TTL_MS <= MAX_TTL_MS)
})

test('issue stores the binding and validateApproveAction consumes it on full success', () => {
  const { store } = makeStore()
  const b = binding()
  const token = store.issue('asked-1', APPROVE_TOKEN_TTL_MS, b)
  assert.match(token, /^[A-Za-z0-9_-]{16,128}$/)
  assert.deepEqual(store.snapshot()[0].binding, b)

  const res = validateApproveAction(approveAction(token, 'asked-1', b), { store })
  assert.deepEqual(res, { ok: true, op: 'approve', key: 'asked-1', binding: b })
  assert.equal(store.size, 0)
  assert.equal('navigate' in res, false)
  assert.equal('outcome' in res, false)
})

test('each binding field mismatch is rejected and keeps the token unconsumed', () => {
  const base = binding()
  for (const field of Object.keys(base)) {
    const { store } = makeStore()
    const token = store.issue('asked-1', APPROVE_TOKEN_TTL_MS, base)
    const tampered = binding({ [field]: field === 'argsHash' ? 'fedcba9876543210' : 'tampered-value' })
    const bad = validateApproveAction(approveAction(token, 'asked-1', tampered), { store })
    assert.equal(bad.ok, false, 'must reject tampered field: ' + field)
    assert.equal(bad.reason, 'token-invalid')
    assert.equal(store.size, 1, 'mismatch must not burn the token: ' + field)
    assert.equal(validateApproveAction(approveAction(token, 'asked-1', base), { store }).ok, true)
  }
})

test('extra own keys on either side break binding equality', () => {
  const { store } = makeStore()
  const b = binding()
  const t1 = store.issue('asked-1', APPROVE_TOKEN_TTL_MS, binding({ extra: 'x' }))
  assert.equal(store.consume(t1, 'asked-1', b), false)
  assert.equal(store.size, 1)

  const t2 = store.issue('asked-2', APPROVE_TOKEN_TTL_MS, b)
  assert.equal(store.consume(t2, 'asked-2', binding({ extra: 'x' })), false)
  assert.equal(store.size, 2)
  assert.equal(store.consume(t2, 'asked-2', b), true)
})

test('approve token expires after APPROVE_TOKEN_TTL_MS and is burned', () => {
  const clock = makeStore()
  const b = binding()
  const token = clock.store.issue('asked-1', APPROVE_TOKEN_TTL_MS, b)
  assert.equal(clock.store.snapshot()[0].expiresAt - clock.time, APPROVE_TOKEN_TTL_MS)
  clock.advance(APPROVE_TOKEN_TTL_MS + 1)
  const res = validateApproveAction(approveAction(token, 'asked-1', b), { store: clock.store })
  assert.equal(res.ok, false)
  assert.equal(clock.store.size, 0)
})

test('approve token is single-use: replay is rejected', () => {
  const { store } = makeStore()
  const b = binding()
  const token = store.issue('asked-1', APPROVE_TOKEN_TTL_MS, b)
  const act = approveAction(token, 'asked-1', b)
  assert.equal(validateApproveAction(act, { store }).ok, true)
  assert.equal(validateApproveAction(act, { store }).ok, false)
  assert.equal(store.size, 0)
})

test('revokeKey invalidates an outstanding approve token', () => {
  const { store } = makeStore()
  const b = binding()
  const token = store.issue('asked-1', APPROVE_TOKEN_TTL_MS, b)
  assert.equal(store.revokeKey('asked-1'), 1)
  assert.equal(validateApproveAction(approveAction(token, 'asked-1', b), { store }).ok, false)
  assert.equal(store.size, 0)
})

test('validator rejects malformed shapes without throwing and without consuming', () => {
  const { store } = makeStore()
  const b = binding()
  const token = store.issue('asked-1', APPROVE_TOKEN_TTL_MS, b)
  const cases = [
    undefined,
    null,
    42,
    'x',
    [],
    {},
    { op: 'open-approval', token, key: 'asked-1', ...b },
    { op: 'approve', token: 'short', key: 'asked-1', ...b },
    { op: 'approve', token, key: 'bad key', ...b },
    { op: 'approve', token, key: 'asked-1', ...binding({ callId: 'bad call' }) },
    { op: 'approve', token, key: 'asked-1', ...binding({ toolName: 'bad tool' }) },
    { op: 'approve', token, key: 'asked-1', ...binding({ argsHash: 'ABCDEF0123456789' }) },
  ]
  for (const bad of cases) {
    const res = validateApproveAction(bad, { store })
    assert.equal(res.ok, false)
    assert.equal(typeof res.reason, 'string')
  }
  assert.equal(store.size, 1, 'no malformed attempt consumed the token')
  assert.equal(validateApproveAction(approveAction(token, 'asked-1', b), { store }).ok, true)
})

test('buildDecisionActionXml omits approve when binding is absent or invalid', () => {
  const token = 'A'.repeat(32)
  const approveToken = 'B'.repeat(32)
  const b = binding()
  const variants = [
    {},
    { approveToken, binding: undefined },
    { approveToken: 'short', binding: b },
    { approveToken, binding: { callId: 'c', sessionId: 's', toolName: 'Bash' } },
    { approveToken, binding: binding({ argsHash: 'xyz' }) },
    { approveToken, binding: binding({ extra: 'x' }) },
    { approveToken, binding: 'not-an-object' },
  ]
  for (const extra of variants) {
    const xml = buildDecisionActionXml({ askedId: 'asked-1', token, ...extra })
    assert.equal((xml.match(/<action /g) || []).length, 2, 'reject + focus only')
    assert.ok(xml.includes('op=reject&amp;t=' + token + '&amp;k=asked-1'))
    assert.ok(xml.includes('arguments="dsh://open"'))
    assert.ok(xml.includes('拒绝'))
    assert.ok(xml.includes('去 DSH 确认'))
    assert.equal(xml.includes('op=approve'), false)
  }
})

test('buildDecisionActionXml emits 3 escaped buttons with all approve URL fields', () => {
  const token = 'A'.repeat(32)
  const approveToken = 'B'.repeat(32)
  const b = binding()
  const xml = buildDecisionActionXml({
    askedId: 'asked:1.2',
    token,
    approveToken,
    binding: b,
    rejectLabel: '拒&绝',
    approveLabel: '批准<一次>',
    focusLabel: '去确认"',
  })

  const buttons = xml.match(/<action /g) || []
  assert.equal(buttons.length, 3)
  assert.ok(buttons.length <= 5)

  const urls = [...xml.matchAll(/arguments="([^"]+)"/g)]
    .map((m) => m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'))
  assert.equal(urls.length, 3)
  for (const url of urls) assert.ok(url.length <= 2048)

  const approveUrl = urls.find((u) => u.startsWith('dshnotify://act?op=approve&'))
  assert.ok(approveUrl, 'approve URL must exist')
  assert.equal(approveUrl,
    'dshnotify://act?op=approve&t=' + approveToken
    + '&k=asked%3A1.2&c=call-7f3a&s=sess-9c1&n=Bash&h=0123456789abcdef')

  // XML escaping: no bare ampersand, labels cannot inject markup or attributes.
  assert.equal(/&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml), false)
  assert.ok(xml.includes('content="拒&amp;绝"'))
  assert.ok(xml.includes('content="批准&lt;一次&gt;"'))
  assert.ok(xml.includes('content="去确认&quot;"'))
  assert.equal(xml.includes('<script'), false)
})

test('approve path produces no grant wording and never calls decide/request', () => {
  const token = 'A'.repeat(32)
  const b = binding()
  const xml = buildDecisionActionXml({ askedId: 'asked-1', token, approveToken: 'B'.repeat(32), binding: b })
  assert.equal(/allow|decide|grant|outcome|allowed-once/i.test(xml), false)

  const { store } = makeStore()
  const t = store.issue('asked-1', APPROVE_TOKEN_TTL_MS, b)
  const res = validateApproveAction(approveAction(t, 'asked-1', b), { store })
  assert.deepEqual(Object.keys(res).sort(), ['binding', 'key', 'ok', 'op'])

  const src = readFileSync(resolve(here, '..', 'approval-actions.js'), 'utf8')
  const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
  assert.equal(/ctx\.approval\.(decide|request)\s*\(/.test(code), false)
  assert.equal(/["']allowed-once["']/.test(code), false)
})
