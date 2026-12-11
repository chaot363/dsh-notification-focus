// origin: opencode/agent | 2026-12-11T01:30:00+08:00 | 时钟跳变免疫：令牌 TTL 必须走单调时钟（US-3 P2）
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { readFileSync } from 'node:fs'

const here = dirname(fileURLToPath(import.meta.url))
const pluginPath = resolve(here, '..', 'index.js')
const mod = await import('file://' + pluginPath.replace(/\\/g, '/'))
const t = mod.__test

test('monotonicNow 不随系统墙钟前后跳变（令牌不会提前过期或被延长）', () => {
  const orig = Date.now
  try {
    const before = t.monotonicNow()
    Date.now = () => orig() - 3600_000 // 墙钟后跳 1 小时
    const afterBack = t.monotonicNow()
    Date.now = () => orig() + 3600_000 // 墙钟前跳 1 小时
    const afterFwd = t.monotonicNow()
    assert.ok(afterBack >= before, '墙钟后跳不能让单调时钟后退')
    assert.ok(afterFwd >= afterBack, '单调时钟只能前进')
    assert.ok(afterFwd - before < 60_000, '墙钟跳 1 小时不能让单调时钟跟着跳')
  } finally { Date.now = orig }
})

test('审批/拒绝/导航令牌的存储都接在单调时钟上（源码接线证据）', () => {
  const src = readFileSync(pluginPath, 'utf8')
  assert.ok(src.includes('createApprovalActionStore({ ttlMs: REJECT_TOKEN_TTL_MS, now: monotonicNow })'), '拒绝票')
  assert.ok(src.includes('createApprovalActionStore({ ttlMs: APPROVE_TOKEN_TTL_MS, maxTtlMs: APPROVE_TOKEN_TTL_MS, now: monotonicNow })'), '批准票（ttlMs + maxTtlMs 双钳，死角审查后）')
  assert.ok(src.includes('const navVerifier = createTokenVerifier({ now: monotonicNow })'), '导航票')
})
