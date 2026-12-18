// origin: opencode/subq-savant-1.4-free | 2026-12-15T18:05:00+08:00 | 红队 B1/M24/M25：整组静默行为测试（200 上限、部分静默、落盘调用）
process.env.DSH_NOTIFICATION_NO_TOAST = '1'

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')

// 与 settings-ux.test.mjs 同一手法：抽函数源码在注入的桩环境里真跑，而不是断言源码串。
function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(')
  assert.ok(start >= 0, 'function not found: ' + name)
  const i = src.indexOf('{', start)
  let depth = 0
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(start, j + 1) }
  }
  throw new Error('unbalanced braces for ' + name)
}

const toggleFactory = new Function('setState', 'saveMuted',
  extractFn(client, 'toggleGroupMute') + '\nreturn toggleGroupMute;')

// 模拟 React：updater 收到当前 state，返回新 state；saveMuted 记录每次落盘请求。
function run({ muted, group }) {
  const state = { mutedSessions: muted.slice(), muteNotice: '' }
  const saved = []
  const toggle = toggleFactory(
    (updater) => { Object.assign(state, updater(state)) },
    (list) => saved.push(list.slice()),
  )
  toggle(group.map((id) => ({ id })))
  return { state, saved }
}

test('B1/M24：部分静默的组点一次 → 补齐整组（不是反向全部恢复）', () => {
  const { state, saved } = run({ muted: ['a'], group: ['a', 'b', 'c'] })
  assert.deepEqual(state.mutedSessions, ['a', 'b', 'c'])
  assert.deepEqual(saved.at(-1), ['a', 'b', 'c'], 'M25：必须把完整列表交给 saveMuted 落盘')
})

test('B1：整组已全静默 → 点一次恢复整组', () => {
  const { state, saved } = run({ muted: ['a', 'b'], group: ['a', 'b'] })
  assert.deepEqual(state.mutedSessions, [])
  assert.deepEqual(saved.at(-1), [])
})

test('B1：空组 → 不调 saveMuted', () => {
  const { saved } = run({ muted: ['a'], group: [] })
  assert.equal(saved.length, 0)
})

test('B1：全局已满 200 且本组全未静默 → 不静默、给出提示（不再无声失败）', () => {
  const full = Array.from({ length: 200 }, (_, i) => 'm' + i)
  const { state, saved } = run({ muted: full, group: ['x', 'y'] })
  assert.equal(state.mutedSessions.length, 200)
  assert.equal(state.mutedSessions.includes('x'), false)
  assert.match(state.muteNotice, /已满/)
  assert.equal(saved.length, 1, '仍会走一次差量通道（差量为空 → 不实际发请求）')
})

test('B1：全局已满且本组部分静默 → 点击改为恢复整组（防死锁）', () => {
  const full = ['a', ...Array.from({ length: 199 }, (_, i) => 'm' + i)]
  const { state } = run({ muted: full, group: ['a', 'b'] })
  assert.equal(state.mutedSessions.includes('a'), false)
  assert.equal(state.mutedSessions.length, 199)
  assert.match(state.muteNotice, /恢复/)
})

test('B1：只剩部分空位 → 只静默能放下的数量并提示', () => {
  const near = Array.from({ length: 199 }, (_, i) => 'n' + i)
  const { state } = run({ muted: near, group: ['g1', 'g2', 'g3', 'g4', 'g5'] })
  assert.equal(state.mutedSessions.length, 200)
  assert.equal(state.mutedSessions.filter((id) => id.startsWith('g')).length, 1)
  assert.match(state.muteNotice, /只静音了 1/)
})
