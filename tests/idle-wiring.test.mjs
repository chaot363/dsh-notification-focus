// origin: opencode-agent/hy4-flash-free | 2026-11-26T12:45:00+08:00 | 空闲提醒接线测试：文案 + Host/client 接线静态锁定

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { __test } from '../index.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const host = ['index.js', 'routes.js', 'routes/presence.js', 'routes/config.js', 'routes/health.js', 'routes/media.js', 'routes/history.js'].map((f) => readFileSync(resolve(root, f), 'utf8').replace(/\r\n/g, '\n')).join('\n')
const client = readFileSync(resolve(root, 'client.js'), 'utf8').replace(/\r\n/g, '\n')

test('idle toast copy is fixed human text, no internal jargon', () => {
  const f = __test.format
  const a = f.formatIdle('写周报')
  assert.equal(a.kind, 'idle')
  assert.equal(a.title, '等你继续 · 写周报')
  assert.equal(a.subtitle, '这轮已经停下一段时间了')
  assert.ok(a.body.includes('回到 DSH'))
  assert.ok(!JSON.stringify(a).includes('idle_prompt'))
  assert.ok(!JSON.stringify(a).includes('60000'))
  assert.ok(!JSON.stringify(a).includes('IDLE_MS'))
})

test('host imports and uses the idle decision core', () => {
  assert.ok(host.includes("from './idle-prompt.js'"))
  assert.ok(host.includes('createIdleTracker('))
  assert.ok(host.includes("'/api/dsh-notify/idle'"))
  assert.ok(host.includes('idleTracker.evaluate('))
  assert.ok(host.includes('idleTracker.markActivity('))
  // gate 必须来自专用门控（绕过焦点但保留静音），不强依赖 sid
  assert.ok(host.includes('const gate = h.idleEnabled && h.shouldDeliverIdle()'))
  assert.ok(host.includes('const shouldDeliverIdle = () => {'))
})

test('idle route has the standard auth fence', () => {
  const gi = host.indexOf('const guarded = (spec, label)')
  assert.ok(gi >= 0, 'single guarded wrapper missing')
  assert.ok(host.slice(gi, gi + 400).includes('gateRequest(req)'), 'wrapper must enforce gateRequest')
  const i = host.indexOf("path: h.IDLE_PATH")
  assert.ok(i > 0, 'idle route missing')
  assert.ok(host.slice(Math.max(0, i - 120), i).includes('guarded({'), 'idle route must register through guarded wrapper')
  const seg = host.slice(i, i + 500)
  assert.ok(seg.includes("req.method !== 'POST'"))
})

test('host config exposes and accepts idle settings', () => {
  assert.ok(host.includes('idleMs: h.idleMs, idleEnabled: h.idleEnabled'))
  assert.ok(host.includes("typeof body.idleEnabled === 'boolean'"))
  assert.ok(host.includes('h.clampIdleMs(body.idleMs)'))
  assert.ok(host.includes('h.rebuildIdleTracker()'))
})

test('client reports activity and idleness, gated by host config', () => {
  assert.ok(client.includes("const IDLE_ROUTE = '/api/dsh-notify/idle'"))
  assert.ok(client.includes('idleNotifyEnabled = d.idleEnabled === true'))
  assert.ok(client.includes('postIdle({ active: false'))
  assert.ok(client.includes('postIdle({ active: true'))
  assert.ok(client.includes('rearmIdleNotify()'))
  // 复用现有活动事件，不新增监听器集合
  assert.ok(client.includes('ACTIVITY_EVENTS'))
})

test('idle has dedicated enable + threshold controls in the shared settings form', () => {
  assert.ok(client.includes('启用空闲提醒'))
  assert.ok(client.includes('等待时间（秒）'))
  assert.ok(client.includes('idleEnabled: s.idleEnabled'))
  assert.ok(client.includes('idleMs: Math.max(1000'))
  // 两个入口共用同一个 SettingsView，所以全局设置页 + 插件详情页都生效
  assert.ok(client.includes("name: 'settings.section'"))
  assert.ok(client.includes("name: 'plugins.bundle.config'"))
})

test('idle fires only after a completed turn resets the window', () => {
  assert.ok(host.includes("reason?.kind === 'completed') idleTracker.markActivity()"))
  // 用户活动不得重新武装令牌（否则会重复弹）
  const start = host.indexOf('if (body.active === true) {')
  const end = host.indexOf('if (body.active !== false)', start)
  const branch = host.slice(start, end)
  assert.ok(!branch.includes('markActivity'), 'user activity must not re-arm idle token')
})

test('one idle toast per turn: repeated idle reports stay silent', () => {
  // 用真实判定核心验证：一次活动窗口里，连续多次 evaluate 只有第一次触发
  return import('../idle-prompt.js').then(({ createIdleTracker }) => {
    let nowMs = 0
    const tracker = createIdleTracker({ thresholdMs: 1000, now: () => nowMs, enabled: true })
    nowMs = 5000
    assert.equal(tracker.evaluate(false, true), true)
    assert.equal(tracker.evaluate(false, true), false)
    assert.equal(tracker.evaluate(false, true), false)
    // 新一轮回复完成才重新武装：刚结束时不是空闲
    tracker.markActivity(5000)
    assert.equal(tracker.evaluate(false, true), false, 'just-marked activity is not idle yet')
    nowMs = 6500
    assert.equal(tracker.evaluate(false, true), true, 'new turn can fire once')
  })
})
