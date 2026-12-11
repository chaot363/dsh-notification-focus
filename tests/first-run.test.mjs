// origin: lead/deepseek-v4.1-flash | 2026-11-29T23:5x | 首次安装体检的重试策略（失败可重试，但有上限和间隔）
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const here = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const mod = await import(pathToFileURL(resolve(here, '..', 'index.js')).href)
const should = mod.shouldRunSetupAgain

const NOW = 1_800_000_000_000
const MIN = 60 * 1000

test('没有 marker（全新安装）→ 跑', () => {
  assert.equal(should(null, { now: NOW }), true)
  assert.equal(should({}, { now: NOW }), true)
})

test('上次成功过 → 不再打扰', () => {
  assert.equal(should({ testedAt: NOW - 1000, ok: true, attempts: 1 }, { now: NOW }), false)
})

test('上次失败、已经过了 10 分钟 → 允许重试（旧实现会永久放弃）', () => {
  assert.equal(should({ testedAt: NOW - 11 * MIN, ok: false, attempts: 1 }, { now: NOW }), true)
})

test('上次失败、刚过 1 分钟 → 不重试（避免重启循环里反复弹）', () => {
  assert.equal(should({ testedAt: NOW - 1 * MIN, ok: false, attempts: 1 }, { now: NOW }), false)
})

test('失败最多重试 3 次', () => {
  assert.equal(should({ testedAt: NOW - 60 * MIN, ok: false, attempts: 3 }, { now: NOW }), false)
  assert.equal(should({ testedAt: NOW - 60 * MIN, ok: false, attempts: 4 }, { now: NOW }), false)
  assert.equal(should({ testedAt: NOW - 60 * MIN, ok: false, attempts: 2 }, { now: NOW }), true)
})

test('老 marker 没有 attempts 字段时按 1 次算（向后兼容）', () => {
  assert.equal(should({ testedAt: NOW - 60 * MIN, ok: false }, { now: NOW }), true)
})

test('升级后（marker 是旧版本）再验证一次；同版本不重复', () => {
  const marker = { testedAt: NOW - 1000, ok: true, attempts: 1, pluginVersion: '0.5.12' }
  assert.equal(should(marker, { now: NOW, version: '0.5.12' }), false, '同版本不打扰')
  assert.equal(should(marker, { now: NOW, version: '0.5.13' }), true, '升级后跑一次')
  assert.equal(should({ ...marker, attempts: 3 }, { now: NOW, version: '0.5.13' }), false, '仍受 3 次上限')
  assert.equal(should({ testedAt: NOW - 1000, ok: true, attempts: 1 }, { now: NOW, version: '0.5.13' }), false, '老 marker 无版本字段：保持不打扰')
})

test('总开关关着 / 测试模式 → 一律不跑', () => {
  assert.equal(should(null, { now: NOW, enabled: false }), false)
  assert.equal(should(null, { now: NOW, noToast: true }), false)
  assert.equal(should({ testedAt: NOW - 60 * MIN, ok: false, attempts: 1 }, { now: NOW, enabled: false }), false)
})
