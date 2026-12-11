// origin: opencode-agent/hy4-flash-free | 2026-11-26T11:45:00+08:00 | 回归测试：持久化对抗审查修复（env 基线保留 / snoozeUntil 上界 / 原型污染 / now 抛错）

import test from 'node:test'
import assert from 'node:assert/strict'
import * as path from 'node:path'
import { createStateStore, mergeDefaults } from '../state-store.js'

const TARGET = path.resolve('/virtual-store', 'dsh-notification', 'settings.json')

function memFs(initial = {}, overrides = {}) {
  const files = new Map(Object.entries(initial))
  return {
    files,
    async readFile(p) {
      if (!files.has(String(p))) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }
      return files.get(String(p))
    },
    async writeFile(p, data) {
      if (overrides.writeFail) throw new Error('disk full')
      files.set(String(p), String(data))
    },
    async rename(from, to) {
      if (overrides.renameFail) throw new Error('locked')
      files.set(String(to), files.get(String(from)))
      files.delete(String(from))
    },
    async mkdir() {},
    async unlink(p) { files.delete(String(p)) },
  }
}

const baseline = {
  enabled: false,
  types: ['approval'],
  sounds: { success: 'Notification.LoopingAlarm' },
  quiet: { start: '22:00', end: '07:00' },
  snoozeUntil: 1234,
}

// P0: 文件不存在 / 损坏 / 非法 JSON 时必须保留 env 基线，不能回退默认值冲掉用户配置
test('load(fallback) preserves env baseline when file missing or corrupt', async () => {
  for (const raw of [undefined, '{bad', '', 'null']) {
    const initial = raw === undefined ? {} : { [TARGET]: raw }
    const store = createStateStore({ fs: memFs(initial), path, filePath: TARGET })
    const got = await store.load(baseline)
    assert.equal(got.enabled, false, 'raw=' + raw)
    assert.deepEqual(got.types, ['approval'], 'raw=' + raw)
    assert.equal(got.quiet.start, '22:00', 'raw=' + raw)
    assert.equal(got.quiet.end, '07:00', 'raw=' + raw)
    assert.equal(got.sounds.success, 'Notification.LoopingAlarm', 'raw=' + raw)
  }
})

// P2-2: 上界存在，篡改文件里的超大时间戳不能造成永久静音
test('snoozeUntil huge value rejected', () => {
  // 上界相对 now（snoozeUntil 是绝对时间戳）：C1 第 2 轮 R1
  const now = Date.now()
  for (const v of [1e300, Number.MAX_SAFE_INTEGER, -1, NaN, Infinity, now + 30 * 864e5 + 60_000]) {
    assert.equal(mergeDefaults({ snoozeUntil: v }).snoozeUntil, 0, 'v=' + v)
  }
  const ok = now + 60 * 60 * 1000
  assert.equal(mergeDefaults({ snoozeUntil: ok }).snoozeUntil, ok)
})

// P3: 原型污染 / 未知 key 不能进入 sounds
test('prototype pollution and unknown keys cannot enter sounds', () => {
  const hostile = JSON.parse('{"sounds":{"__proto__":{"polluted":true},"success":"Notification.IM","bogus":"Notification.Mail"}}')
  const got = mergeDefaults(hostile)
  assert.equal({}.polluted, undefined)
  assert.deepEqual(got.sounds, { success: 'Notification.IM' })
})

// P2-3: now() 抛错不能让 save 冒泡
test('now throwing never rejects save', async () => {
  const store = createStateStore({
    fs: memFs(), path, filePath: TARGET,
    now: () => { throw new Error('clock broken') },
  })
  assert.equal(await store.save({ enabled: true }), true)
})

// P2-1/P2-3: 写失败 / 改名失败必须返回 false 且不留下目标文件
test('write and rename failures fail closed without touching target', async () => {
  for (const overrides of [{ writeFail: true }, { renameFail: true }]) {
    const fs = memFs({}, overrides)
    const store = createStateStore({ fs, path, filePath: TARGET })
    assert.equal(await store.save({ enabled: false }), false)
    assert.equal(fs.files.has(TARGET), false)
  }
})
