// origin: opencode-agent/hy4-flash-free | 2026-11-26T11:55:00+08:00 | 回归测试：安全审批最终方案（dsh://open 导航按钮，无裁决/无自建协议）

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildFocusActionXml, FOCUS_PROTOCOL_URL, ALLOWED_OPS,
  buildApprovalActions, buildActionXml, validateApprovalAction,
  createApprovalActionStore,
} from '../approval-actions.js'

test('focus action uses verified dsh://open only', () => {
  assert.equal(FOCUS_PROTOCOL_URL, 'dsh://open')
  const xml = buildFocusActionXml()
  assert.ok(xml.startsWith('<actions><action '))
  assert.ok(xml.includes('arguments="dsh://open"'))
  assert.ok(xml.includes('content="回到 DSH 处理"'))
  assert.ok(xml.endsWith('</actions>'))
})

test('focus action never carries dshnotify handler or capability token', () => {
  const xml = buildFocusActionXml()
  assert.ok(!xml.includes('dshnotify'))
  assert.ok(!xml.includes('token='))
  assert.ok(!xml.includes('approve'))
  assert.ok(!xml.includes('reject'))
})

test('focus action escapes label and rejects invalid labels', () => {
  const xml = buildFocusActionXml({ label: 'a&b"c<d' })
  assert.ok(xml.includes('a&amp;b&quot;c&lt;d'))
  // undefined / {} 走函数默认标签，是有意行为；只测真正非法的值
  for (const bad of ['', 'x'.repeat(41), 42, null]) {
    assert.equal(buildFocusActionXml({ label: bad }), '')
  }
})

test('no decision op exists anywhere in approval ops', () => {
  assert.deepEqual([...ALLOWED_OPS], ['open-approval'])
  for (const forbidden of ['approve', 'allow', 'deny', 'reject', 'decide']) {
    assert.ok(!ALLOWED_OPS.includes(forbidden), forbidden + ' must never be allowed')
  }
})

test('token store remains hardened but is not needed for navigation', () => {
  const store = createApprovalActionStore({ now: () => 1000 })
  const token = store.issue('asked-1')
  assert.equal(token.length >= 16, true)
  assert.equal(validateApprovalAction({ op: 'open-approval', token, key: 'asked-1' }, { store }).ok, true)
  assert.equal(validateApprovalAction({ op: 'open-approval', token, key: 'asked-1' }, { store }).ok, false)
  // navigation builder without a valid token fails closed (legacy path retained for tests)
  assert.equal(buildApprovalActions({ askedId: 'asked-1', token: '' }).length, 0)
  assert.equal(buildActionXml([]), '')
})
