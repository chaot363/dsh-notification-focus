// origin: gemini/w080-w2b | 2026-12-30 | Tests for 0.8.0 W2-B: digest-buffer, workspace priority rules, history insights & Markdown export

import test from 'node:test'
import assert from 'node:assert/strict'
import * as path from 'node:path'

import {
  DIGEST_ELIGIBLE_KINDS,
  DIGEST_BYPASS_KINDS,
  DIGEST_MAX_ITEMS,
  DIGEST_MIN_WINDOW_SEC,
  DIGEST_MAX_WINDOW_SEC,
  createDigestBuffer,
} from '../digest-buffer.js'

import {
  WORKSPACE_RULE_VALUES,
  resolveWorkspaceRule,
  applyWorkspaceRuleToGate,
  shouldNotifyNow,
} from '../gating-policy.js'

import {
  ALLOWED_KEYS,
  VALID_SUPPRESSED_REASONS,
  MAX_RESPONSE_MS,
  createHistoryStore,
  computeHistoryInsights,
  exportHistoryMarkdown,
} from '../history-store.js'

// ============================================================================
// Helpers: deterministic fake timers & in-memory fs
// ============================================================================

function createFakeTimers() {
  let nextId = 1
  const scheduled = new Map()
  const cleared = []
  const unrefCalls = []

  function setTimeoutFn(fn, delayMs) {
    const id = nextId++
    const handle = {
      id,
      delayMs,
      fn,
      unref() { unrefCalls.push(id) },
    }
    scheduled.set(id, handle)
    return handle
  }

  function clearTimeoutFn(handle) {
    if (!handle) return
    cleared.push(handle.id)
    scheduled.delete(handle.id)
  }

  function fireAll() {
    const pending = [...scheduled.values()]
    scheduled.clear()
    for (const h of pending) h.fn()
  }

  return {
    setTimeoutFn,
    clearTimeoutFn,
    scheduled,
    cleared,
    unrefCalls,
    fireAll,
  }
}

function createMemFs(initial = {}) {
  const files = new Map(Object.entries(initial))
  const missing = (p) => Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' })
  return {
    files,
    async readFile(p) {
      if (!files.has(String(p))) throw missing(p)
      return files.get(String(p))
    },
    async writeFile(p, data) {
      files.set(String(p), String(data))
    },
    async rename(from, to) {
      if (!files.has(String(from))) throw missing(from)
      files.set(String(to), files.get(String(from)))
      files.delete(String(from))
    },
    async mkdir() {},
    async unlink(p) {
      if (!files.has(String(p))) throw missing(p)
      files.delete(String(p))
    },
  }
}

// ============================================================================
// 1. digest-buffer.js
// ============================================================================

test('digest-buffer: exported constants are frozen and match spec', () => {
  assert.deepEqual([...DIGEST_ELIGIBLE_KINDS], ['success', 'idle', 'error'])
  assert.equal(Object.isFrozen(DIGEST_ELIGIBLE_KINDS), true)
  assert.deepEqual([...DIGEST_BYPASS_KINDS], ['approval', 'needs-input'])
  assert.equal(Object.isFrozen(DIGEST_BYPASS_KINDS), true)
  assert.equal(DIGEST_MAX_ITEMS, 20)
  assert.equal(DIGEST_MIN_WINDOW_SEC, 5)
  assert.equal(DIGEST_MAX_WINDOW_SEC, 60)
})

test('digest-buffer: approval and needs-input ALWAYS bypass immediately', () => {
  const timers = createFakeTimers()
  const singles = []
  const digests = []
  const buf = createDigestBuffer({
    getWindowSec: () => 15,
    onFlushSingle: (it) => singles.push(it),
    onFlushDigest: (sum) => digests.push(sum),
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    nowFn: () => 1000,
  })

  assert.deepEqual(buf.push({ kind: 'approval', sid: 's1', title: 'Approve bash' }), { buffered: false, bypass: true })
  assert.deepEqual(buf.push({ kind: 'needs-input', sid: 's2', title: 'Question' }), { buffered: false, bypass: true })
  assert.equal(buf.pendingCount(), 0)
  assert.equal(timers.scheduled.size, 0)
  assert.equal(singles.length, 0)
  assert.equal(digests.length, 0)
})

test('digest-buffer: windowSec <= 0 bypasses immediately; positive window clamps to [5, 60] and unrefs timer', () => {
  for (const win of [0, -10, NaN]) {
    const timers = createFakeTimers()
    const buf = createDigestBuffer({
      getWindowSec: () => win,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    })
    assert.deepEqual(buf.push({ kind: 'success', title: 'Done' }), { buffered: false, bypass: true })
    assert.equal(buf.pendingCount(), 0)
    assert.equal(timers.scheduled.size, 0)
  }

  // Clamp below min (2 -> 5s)
  const tMin = createFakeTimers()
  const bMin = createDigestBuffer({
    getWindowSec: () => 2,
    setTimeoutFn: tMin.setTimeoutFn,
    clearTimeoutFn: tMin.clearTimeoutFn,
  })
  bMin.push({ kind: 'success', title: 'A' })
  assert.equal([...tMin.scheduled.values()][0].delayMs, 5000)
  assert.equal(tMin.unrefCalls.length, 1)

  // Clamp above max (120 -> 60s)
  const tMax = createFakeTimers()
  const bMax = createDigestBuffer({
    getWindowSec: () => 120,
    setTimeoutFn: tMax.setTimeoutFn,
    clearTimeoutFn: tMax.clearTimeoutFn,
  })
  bMax.push({ kind: 'idle', title: 'B' })
  assert.equal([...tMax.scheduled.values()][0].delayMs, 60000)
  assert.equal(tMax.unrefCalls.length, 1)
})

test('digest-buffer: single item flushes verbatim via onFlushSingle with zero formatting change', () => {
  const timers = createFakeTimers()
  const singles = []
  const digests = []
  const buf = createDigestBuffer({
    getWindowSec: () => 10,
    onFlushSingle: (it) => singles.push(it),
    onFlushDigest: (sum) => digests.push(sum),
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    nowFn: () => 5000,
  })

  const original = {
    kind: 'success',
    sid: 'sess_1',
    title: 'Build Done',
    subtitle: '0 warnings',
    body: 'All tests passed',
    formatted: { title: 'Build Done', body: 'All tests passed' },
    opts: { sound: true },
    at: 5000,
  }
  assert.deepEqual(buf.push(original), { buffered: true, count: 1 })
  assert.equal(buf.pendingCount(), 1)

  timers.fireAll()
  assert.equal(buf.pendingCount(), 0)
  assert.equal(digests.length, 0)
  assert.equal(singles.length, 1)
  assert.strictEqual(singles[0], original, 'must pass exact original item verbatim')
})

test('digest-buffer: multi-item coalescing counts byKind (including subagent-error) and caps unique titles at 3', () => {
  const timers = createFakeTimers()
  const singles = []
  const digests = []
  let now = 10000
  const buf = createDigestBuffer({
    getWindowSec: () => 15,
    onFlushSingle: (it) => singles.push(it),
    onFlushDigest: (sum) => digests.push(sum),
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    nowFn: () => now,
  })

  buf.push({ kind: 'success', sid: 's1', title: '  Alpha  ', at: 10000 })
  buf.push({ kind: 'error', sid: 's2', title: 'Alpha', at: 10500 }) // duplicate title
  buf.push({ kind: 'subagent-error', sid: 's3', title: '   ', formatted: { title: 'Beta' }, at: 11000 })
  buf.push({ kind: 'idle', sid: 's4', title: 'Gamma', at: 11500 })
  buf.push({ kind: 'success', sid: 's5', title: 'Delta', at: 12000 }) // 4th unique title -> capped at 3

  assert.equal(buf.pendingCount(), 5)
  assert.equal(timers.scheduled.size, 1, 'only one timer started for burst')

  timers.fireAll()
  assert.equal(buf.pendingCount(), 0)
  assert.equal(singles.length, 0)
  assert.equal(digests.length, 1)

  const summary = digests[0]
  assert.equal(summary.count, 5)
  assert.deepEqual(summary.byKind, { success: 2, error: 2, idle: 1 })
  assert.deepEqual(summary.sessionTitles, ['Alpha', 'Beta', 'Gamma'])
  assert.equal(summary.items.length, 5)
  assert.equal(summary.firstAt, 10000)
  assert.equal(summary.lastAt, 12000)
})

test('digest-buffer: reaching DIGEST_MAX_ITEMS (20) triggers immediate flush and clears timer', () => {
  const timers = createFakeTimers()
  const digests = []
  const buf = createDigestBuffer({
    getWindowSec: () => 30,
    onFlushDigest: (sum) => digests.push(sum),
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    nowFn: () => 20000,
  })

  for (let i = 1; i < DIGEST_MAX_ITEMS; i += 1) {
    const res = buf.push({ kind: 'success', title: `Task ${i}`, at: 20000 + i })
    assert.deepEqual(res, { buffered: true, count: i })
  }
  assert.equal(digests.length, 0)
  assert.equal(timers.scheduled.size, 1)

  const res20 = buf.push({ kind: 'error', title: 'Task 20', at: 20020 })
  assert.equal(res20.buffered, true)
  assert.equal(res20.count, 0)
  assert.equal(buf.pendingCount(), 0)
  assert.equal(timers.scheduled.size, 0, 'timer cleared on immediate max-items flush')
  assert.equal(timers.cleared.length, 1)
  assert.equal(digests.length, 1)
  assert.equal(digests[0].count, 20)
  assert.deepEqual(digests[0].byKind, { success: 19, error: 1, idle: 0 })
})

test('digest-buffer: dispose clears timer and queue cleanly (with optional flushPending)', () => {
  const timers1 = createFakeTimers()
  const singles1 = []
  const buf1 = createDigestBuffer({
    getWindowSec: () => 10,
    onFlushSingle: (it) => singles1.push(it),
    setTimeoutFn: timers1.setTimeoutFn,
    clearTimeoutFn: timers1.clearTimeoutFn,
  })
  buf1.push({ kind: 'success', title: 'Drop me' })
  assert.equal(buf1.pendingCount(), 1)
  buf1.dispose()
  assert.equal(buf1.pendingCount(), 0)
  assert.equal(timers1.scheduled.size, 0)
  assert.equal(timers1.cleared.length, 1)
  assert.equal(singles1.length, 0)
  // After dispose, pushes bypass safely
  assert.deepEqual(buf1.push({ kind: 'success', title: 'After dispose' }), { buffered: false, bypass: true })

  // dispose({ flushPending: true }) flushes before clearing
  const timers2 = createFakeTimers()
  const singles2 = []
  const buf2 = createDigestBuffer({
    getWindowSec: () => 10,
    onFlushSingle: (it) => singles2.push(it),
    setTimeoutFn: timers2.setTimeoutFn,
    clearTimeoutFn: timers2.clearTimeoutFn,
  })
  buf2.push({ kind: 'idle', title: 'Flush on dispose' })
  buf2.dispose({ flushPending: true })
  assert.equal(buf2.pendingCount(), 0)
  assert.equal(timers2.scheduled.size, 0)
  assert.equal(singles2.length, 1)
  assert.equal(singles2[0].title, 'Flush on dispose')
})

// ============================================================================
// 2. gating-policy.js: workspace priority rules
// ============================================================================

test('gating-policy: WORKSPACE_RULE_VALUES is frozen and resolveWorkspaceRule applies longest-prefix + fallback + win32 case-insensitivity', () => {
  assert.deepEqual([...WORKSPACE_RULE_VALUES], ['muted', 'urgent-only', 'always-notify'])
  assert.equal(Object.isFrozen(WORKSPACE_RULE_VALUES), true)

  const rules = {
    '/work/monorepo': 'muted',
    '/work/monorepo/prod': 'always-notify',
    '/work/monorepo/staging/': 'urgent-only',
    '/work/invalid-rule': 'super-loud',
  }

  // Exact + nested longest-prefix override
  assert.equal(resolveWorkspaceRule('/work/monorepo', rules, [], 'linux'), 'muted')
  assert.equal(resolveWorkspaceRule('/work/monorepo/dev/api', rules, [], 'linux'), 'muted')
  assert.equal(resolveWorkspaceRule('/work/monorepo/prod', rules, [], 'linux'), 'always-notify')
  assert.equal(resolveWorkspaceRule('/work/monorepo/prod/deploy', rules, [], 'linux'), 'always-notify')
  assert.equal(resolveWorkspaceRule('/work/monorepo/staging/web', rules, [], 'linux'), 'urgent-only')

  // Sibling prefix must NOT match
  assert.equal(resolveWorkspaceRule('/work/monorepo2', rules, [], 'linux'), null)
  assert.equal(resolveWorkspaceRule('/work/monorepo/prod-next', rules, [], 'linux'), 'muted')

  // Invalid rule ignored -> null
  assert.equal(resolveWorkspaceRule('/work/invalid-rule/app', rules, [], 'linux'), null)

  // Fallback to mutedWorkspaces when no workspaceRules entry matches
  assert.equal(resolveWorkspaceRule('/other/muted-repo/src', rules, ['/other/muted-repo'], 'linux'), 'muted')
  // workspaceRules takes precedence over mutedWorkspaces
  assert.equal(
    resolveWorkspaceRule('/work/monorepo/prod/app', rules, ['/work/monorepo'], 'linux'),
    'always-notify',
  )

  // Win32 case-insensitive & slash normalization
  const winRules = {
    'C:\\Users\\Dev\\Mono': 'muted',
    'c:/users/dev/mono/prod': 'always-notify',
  }
  assert.equal(resolveWorkspaceRule('C:\\USERS\\DEV\\MONO\\DEV', winRules, [], 'win32'), 'muted')
  assert.equal(resolveWorkspaceRule('C:\\Users\\Dev\\Mono\\Prod\\Svc', winRules, [], 'win32'), 'always-notify')
  assert.equal(resolveWorkspaceRule('C:\\Users\\Dev\\Mono2', winRules, [], 'win32'), null)
})

test('gating-policy: applyWorkspaceRuleToGate handles muted, urgent-only, always-notify (never overriding quiet/snooze)', () => {
  assert.deepEqual(
    applyWorkspaceRuleToGate({ rule: 'muted', kind: 'approval', alwaysNotify: false }),
    { suppress: true, reason: 'muted', alwaysNotify: false },
  )

  // urgent-only allows approval / needs-input / error, suppresses success / idle
  for (const kind of ['approval', 'needs-input', 'error']) {
    assert.deepEqual(
      applyWorkspaceRuleToGate({ rule: 'urgent-only', kind, alwaysNotify: false }),
      { suppress: false, reason: null, alwaysNotify: false },
      `urgent-only allows ${kind}`,
    )
  }
  for (const kind of ['success', 'idle']) {
    assert.deepEqual(
      applyWorkspaceRuleToGate({ rule: 'urgent-only', kind, alwaysNotify: false }),
      { suppress: true, reason: 'workspace-urgent-only', alwaysNotify: false },
      `urgent-only suppresses ${kind}`,
    )
  }

  // always-notify sets alwaysNotify: true (overrides focus suppression ONLY)
  const gate = applyWorkspaceRuleToGate({ rule: 'always-notify', kind: 'success', alwaysNotify: false })
  assert.deepEqual(gate, { suppress: false, reason: null, alwaysNotify: true })

  // Verify composition with shouldNotifyNow:
  const now = 1_700_000_000_000
  const monoNow = 10_000
  const focusedOnSameSession = { at: now, atMono: monoNow - 1000, away: false, sessionId: 'sess_1' }
  // Without alwaysNotify -> suppressed by focus
  assert.equal(shouldNotifyNow(now, focusedOnSameSession, false, 0, false, 'sess_1', monoNow), false)
  // With workspace always-notify -> bypasses focus suppression
  assert.equal(shouldNotifyNow(now, focusedOnSameSession, false, 0, gate.alwaysNotify, 'sess_1', monoNow), true)
  // NEVER overrides quiet hours or active snooze
  assert.equal(shouldNotifyNow(now, focusedOnSameSession, true, 0, gate.alwaysNotify, 'sess_1', monoNow), false)
  assert.equal(shouldNotifyNow(now, focusedOnSameSession, false, now + 60_000, gate.alwaysNotify, 'sess_1', monoNow), false)

  // null rule -> passthrough
  assert.deepEqual(
    applyWorkspaceRuleToGate({ rule: null, kind: 'success', alwaysNotify: false }),
    { suppress: false, reason: null, alwaysNotify: false },
  )
})

// ============================================================================
// 3. history-store.js: responseMs, suppressedReason, insights & Markdown export
// ============================================================================

test('history-store: responseMs and suppressedReason persist, clamp, validate, and keep v1/v2 compat', async () => {
  assert.equal(Object.isFrozen(VALID_SUPPRESSED_REASONS), true)
  assert.deepEqual([...VALID_SUPPRESSED_REASONS], [
    'focus', 'quiet', 'snooze', 'muted', 'dnd', 'rate', 'kind', 'workspace-urgent-only', 'min-duration',
  ])
  assert.ok(ALLOWED_KEYS.includes('responseMs'))
  assert.ok(ALLOWED_KEYS.includes('suppressedReason'))

  const NOW = 1_700_000_000_000
  const TARGET = path.resolve('/virtual-store', 'dsh-notification', 'history.json')
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })

  // Valid responseMs + clamping > 86400000 + rounding
  assert.equal(await store.add({
    ts: NOW - 3000, kind: 'approval', title: 'Approve A', subtitle: '', result: 'delivered', responseMs: 4250.4,
  }), true)
  assert.equal(await store.add({
    ts: NOW - 2000, kind: 'approval', title: 'Approve Clamped', subtitle: '', result: 'delivered', responseMs: MAX_RESPONSE_MS + 99999,
  }), true)
  assert.equal(await store.add({
    ts: NOW - 1000, kind: 'success', title: 'Suppressed', subtitle: '', result: 'suppressed', suppressedReason: 'workspace-urgent-only',
  }), true)

  // Invalid responseMs & suppressedReason are dropped while keeping the item
  assert.equal(await store.add({
    ts: NOW - 500, kind: 'approval', title: 'Bad Fields', subtitle: '', responseMs: -10, suppressedReason: 'not-a-reason',
  }), true)

  const loaded = await store.load()
  const byTitle = Object.fromEntries(loaded.items.map((it) => [it.title, it]))
  assert.equal(byTitle['Approve A'].responseMs, 4250)
  assert.equal(byTitle['Approve Clamped'].responseMs, 86400000)
  assert.equal(byTitle['Suppressed'].suppressedReason, 'workspace-urgent-only')
  assert.equal('responseMs' in byTitle['Bad Fields'], false)
  assert.equal('suppressedReason' in byTitle['Bad Fields'], false)
})

test('history-store: computeHistoryInsights aggregates counts, suppressedByReason, odd/even median, null when empty, and window cutoff', () => {
  const NOW = 1_700_000_000_000
  const DAY = 86400000

  // Empty -> medianApprovalResponseMs is null
  const empty = computeHistoryInsights([], { now: NOW, windowDays: 7 })
  assert.equal(empty.windowDays, 7)
  assert.equal(empty.total, 0)
  assert.equal(empty.approvalResponseCount, 0)
  assert.equal(empty.medianApprovalResponseMs, null)
  assert.deepEqual(empty.byKind, { success: 0, approval: 0, 'needs-input': 0, error: 0, idle: 0 })
  assert.deepEqual(empty.suppressedByReason, {})

  const items = [
    // Outside 7d window (8 days old) -> excluded
    { ts: NOW - 8 * DAY, kind: 'approval', title: 'Old', result: 'delivered', responseMs: 99999 },
    // Future > 60s -> excluded
    { ts: NOW + 120000, kind: 'success', title: 'Future', result: 'delivered' },
    // Inside window
    { ts: NOW - 6 * DAY, kind: 'approval', title: 'A1', result: 'delivered', webhookResult: 'sent', responseMs: 1000 },
    { ts: NOW - 5 * DAY, kind: 'approval', title: 'A2', result: 'delivered', webhookResult: 'failed', responseMs: 5000 },
    { ts: NOW - 4 * DAY, kind: 'approval', title: 'A3', result: 'timeout', webhookResult: 'timeout', responseMs: 3000 },
    { ts: NOW - 3 * DAY, kind: 'success', title: 'S1', result: 'suppressed', suppressedReason: 'focus', webhookResult: 'dropped', responseMs: 50 }, // non-approval responseMs ignored
    { ts: NOW - 2 * DAY, kind: 'idle', title: 'I1', result: 'suppressed', suppressedReason: 'focus' },
    { ts: NOW - 1 * DAY, kind: 'error', title: 'E1', result: 'failed', suppressedReason: 'quiet' },
    { ts: NOW - 1000, kind: 'needs-input', title: 'N1', result: 'delivered' },
  ]

  // Odd approval samples: [1000, 3000, 5000] -> median 3000
  const odd = computeHistoryInsights(items, { now: NOW, windowDays: 7 })
  assert.equal(odd.windowDays, 7)
  assert.equal(odd.total, 7)
  assert.equal(odd.delivered, 3)
  assert.equal(odd.suppressed, 2)
  assert.equal(odd.failed, 1)
  assert.equal(odd.timeout, 1)
  assert.deepEqual(odd.byKind, { success: 1, approval: 3, 'needs-input': 1, error: 1, idle: 1 })
  assert.deepEqual(odd.suppressedByReason, { focus: 2, quiet: 1 })
  assert.equal(odd.webhookSent, 1)
  assert.equal(odd.webhookFailed, 1)
  assert.equal(odd.webhookTimeout, 1)
  assert.equal(odd.webhookDropped, 1)
  assert.equal(odd.approvalResponseCount, 3)
  assert.equal(odd.medianApprovalResponseMs, 3000)

  // Even approval samples: [1000, 3000, 5000, 8001] -> round((3000 + 5000) / 2) = 4000
  const even = computeHistoryInsights(
    [...items, { ts: NOW - 500, kind: 'approval', title: 'A4', result: 'delivered', responseMs: 8001 }],
    { now: NOW, windowDays: 7 },
  )
  assert.equal(even.approvalResponseCount, 4)
  assert.equal(even.medianApprovalResponseMs, 4000)
})

test('history-store: exportHistoryMarkdown and store.exportMarkdown escape pipes/newlines and leak zero secrets/URLs/paths', async () => {
  const NOW = 1_700_000_000_000
  const TARGET = path.resolve('/virtual-store', 'dsh-notification', 'history.json')
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })

  const dirty = {
    ts: NOW - 2000,
    kind: 'error',
    title: 'Build | Failed\nLine 2\r\nLine 3',
    subtitle: 'sub',
    sessionId: 'sess_md',
    result: 'failed',
    webhookResult: 'dropped',
    webhookUrl: 'https://hooks.example.com/services/SECRET_TOKEN',
    webhookHost: 'hooks.example.com',
    webhookSecret: 'SUPER_SECRET_KEY',
    token: 'sk-LEAKED',
    body: 'Unredacted raw body with C:\\Users\\Alice\\secret.env',
    localPath: '/home/alice/.ssh/id_rsa',
  }
  await store.add(dirty)
  await store.add({
    ts: NOW - 1000,
    kind: 'success',
    title: 'Clean Run',
    subtitle: '',
    result: 'suppressed',
    suppressedReason: 'quiet',
  })

  const md = store.exportMarkdown()
  assert.match(md, /^# Notification History \(2 items, last 7d\)/)
  assert.ok(md.includes('| Time | Kind | Result | Webhook | Title |'))
  assert.ok(md.includes('Build \\| Failed Line 2 Line 3'), 'pipes and newlines escaped')
  assert.ok(md.includes('suppressed (quiet)'))
  assert.ok(md.includes('Clean Run'))

  for (const forbidden of [
    'hooks.example.com', 'SECRET_TOKEN', 'SUPER_SECRET_KEY', 'sk-LEAKED',
    'Unredacted raw body', 'secret.env', 'id_rsa',
  ]) {
    assert.ok(!md.includes(forbidden), `markdown leaked ${forbidden}`)
  }

  // Standalone pure exportHistoryMarkdown also strips dirty fields and supports filtering
  const directMd = exportHistoryMarkdown([dirty], { kind: 'error', windowDays: 14 })
  assert.match(directMd, /^# Notification History \(1 items, last 14d\)/)
  assert.ok(directMd.includes('Build \\| Failed Line 2 Line 3'))
  assert.ok(!directMd.includes('SECRET_TOKEN'))
  assert.ok(!directMd.includes('Unredacted raw body'))
})
