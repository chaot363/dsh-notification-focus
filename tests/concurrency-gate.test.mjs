// origin: lead/deepseek-v4.1-flash | 2026-11-29T09:25:00+08:00 | 审计 #2：两会话重叠完成时，待投递代必须互不作废
//
// 原实现用一个全局 bgGeneration：会话 A 排队的完成通知还没投递，会话 B 完成时把计数器 +1，
// A 的 retry 回调醒来发现 gen 不匹配就直接 return —— A 的完成通知永久丢失（历史里也没有）。

process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const mod = await import('file://' + resolve(here, '..', 'index.js').replace(/\\/g, '/'))
const { createGenerationGate } = mod.__test

test('bumping one session must not invalidate another session', () => {
  const gate = createGenerationGate()
  const genA = gate.bump('sess-A')
  const genB = gate.bump('sess-B')
  // 关键断言：B 的 bump 没有改变 A 的当前代
  assert.equal(gate.now('sess-A'), genA)
  assert.equal(gate.now('sess-B'), genB)
  // A 的回调醒来仍然有效（旧实现这里是 false → 通知丢失）
  assert.equal(genA === gate.now('sess-A'), true)
})

test('a newer completion in the same session invalidates the older one', () => {
  const gate = createGenerationGate()
  const first = gate.bump('s1')
  const second = gate.bump('s1')
  assert.notEqual(first, second)
  assert.equal(first === gate.now('s1'), false, 'older callback must be stale')
  assert.equal(second === gate.now('s1'), true)
})

test('disposing one session only drops that session', () => {
  const gate = createGenerationGate()
  const a = gate.bump('a')
  const b = gate.bump('b')
  gate.drop('a')
  assert.equal(a === gate.now('a'), false, 'dropped session is invalidated')
  assert.equal(b === gate.now('b'), true, 'other session survives')
})

test('clear() invalidates every pending callback', () => {
  const gate = createGenerationGate()
  const a = gate.bump('a')
  const b = gate.bump('b')
  gate.clear()
  assert.equal(a === gate.now('a'), false)
  assert.equal(b === gate.now('b'), false)
  assert.equal(gate.size(), 0)
})

test('undefined session ids are isolated from real ones', () => {
  const gate = createGenerationGate()
  const g1 = gate.bump(undefined)
  const g2 = gate.bump('real')
  assert.equal(g1 === gate.now(undefined), true)
  assert.equal(g2 === gate.now('real'), true)
  assert.equal(g1, g2, 'counters are per-key, both start at 1')
})
