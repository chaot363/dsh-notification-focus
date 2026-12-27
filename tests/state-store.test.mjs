// origin: opencode-agent/hy4-flash-free | 2026-11-26T11:29:12+08:00 | 测试：设置持久化模块（fail-open / 原子写 / 并发 / schema / 无凭据）

import test from 'node:test'
import assert from 'node:assert/strict'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const storePath = resolve(here, '..', 'state-store.js')
const mod = await import('file://' + storePath.replace(/\\/g, '/'))

const {
  createStateStore, mergeDefaults, validateState, resolveDefaultPath, DEFAULT_STATE,
  exportConfigSnapshot, parseImportedConfig,
} = mod
const TARGET = path.resolve('/virtual-store', 'dsh-notification', 'settings.json')

// 内存 fs 替身：记录操作顺序，绝不碰真实磁盘。
function createMemFs(initial = {}) {
  const files = new Map(Object.entries(initial))
  const ops = []
  const missing = (p) => {
    const e = new Error('ENOENT: ' + p)
    e.code = 'ENOENT'
    return e
  }
  return {
    files,
    ops,
    async readFile(p) {
      ops.push(['read', String(p)])
      if (!files.has(String(p))) throw missing(p)
      return files.get(String(p))
    },
    async writeFile(p, data) {
      ops.push(['write', String(p), String(data)])
      files.set(String(p), String(data))
    },
    async rename(from, to) {
      ops.push(['rename', String(from), String(to)])
      if (!files.has(String(from))) throw missing(from)
      files.set(String(to), files.get(String(from)))
      files.delete(String(from))
    },
    async mkdir() { ops.push(['mkdir']) },
    async unlink(p) {
      ops.push(['unlink', String(p)])
      if (!files.has(String(p))) throw missing(p)
      files.delete(String(p))
    },
  }
}
const mk = (initial) => createStateStore({ fs: createMemFs(initial), path, filePath: TARGET, now: () => 1000 })
const io = (fs) => fs.ops.filter(o => o[0] === 'write' || o[0] === 'rename')

// 1. 损坏 JSON / 空文件 / 非对象 → fail-open 回退默认，不抛
test('corrupt JSON fails open to defaults', async () => {
  for (const raw of ['{bad json', '', 'null', '[]', '"just a string"']) {
    const fs = createMemFs({ [TARGET]: raw })
    const store = createStateStore({ fs, path, filePath: TARGET })
    const got = await store.load()
    assert.deepEqual(got, mergeDefaults({}), 'raw=' + raw)
  }
})

// 2. 读取时逐字段校验：非法字段单独丢弃，合法字段保留（不整份作废）
test('invalid fields dropped individually, valid fields survive', async () => {
  const fs = createMemFs({
    [TARGET]: JSON.stringify({
      version: 999,
      enabled: 'yes',                                  // 非 boolean → 丢
      types: ['success', 'bogus', 42, 'error', 'success'], // 保留合法去重
      sounds: {
        success: 'Notification.IM',
        approval: 'BogusSound',                        // 非法 → 丢
        'needs-input': 'None',
        error: 7,                                      // 非法 → 丢
      },
      quiet: { start: '25:99', end: '07:00' },          // 非法 → 丢
      snoozeUntil: 'later',                             // 非法 → 丢
      extra: { whatever: true },                        // 非白名单 → 丢
    }),
  })
  const store = createStateStore({ fs, path, filePath: TARGET })
  const got = await store.load()
  assert.equal(got.enabled, true)
  assert.deepEqual(got.types, ['success', 'error'])
  assert.deepEqual(got.sounds, { success: 'Notification.IM', 'needs-input': 'None' })
  assert.deepEqual(got.quiet, { start: '', end: '' })
  assert.equal(got.snoozeUntil, 0)
  assert.equal(got.version, 1)
  assert.ok(!('extra' in got))
})

// 3. 合法 quiet（对象与 'HH:MM-HH:MM' 字符串）都能校验
test('quiet accepts object and colon-range string', () => {
  assert.deepEqual(validateState({ quiet: { start: '22:00', end: '07:00' } }).quiet, { start: '22:00', end: '07:00' })
  assert.deepEqual(validateState({ quiet: '22:00-07:00' }).quiet, { start: '22:00', end: '07:00' })
  assert.equal(validateState({ quiet: { start: '9:99', end: '07:00' } }).quiet, undefined)
})

// 4. 原子写：先写临时文件，再 rename 到目标；绝不直接写目标
test('atomic write: temp file then rename', async () => {
  const fs = createMemFs()
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  assert.equal(await store.save({ enabled: false, types: ['approval'] }), true)
  const seq = io(fs)
  assert.equal(seq.length, 2)
  assert.match(seq[0][1], /\.tmp-/)
  assert.notEqual(seq[0][1], TARGET)
  assert.deepEqual([seq[1][0], seq[1][2]], ['rename', TARGET])
  assert.equal(seq[1][1], seq[0][1])
  assert.ok(fs.files.has(TARGET))
  assert.ok(![...fs.files.keys()].some(k => k.includes('.tmp-')), 'no leftover temp file')
})

// 5. 并发写：串行 rename，最终文件是最后一次提交，无半截 JSON
test('concurrent saves serialize, leave one coherent file', async () => {
  const fs = createMemFs()
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  const results = await Promise.all([
    store.save({ enabled: false, types: ['success'] }),
    store.save({ enabled: true, snoozeUntil: 12345 }),
    store.save({ enabled: false, types: ['error'] }),
  ])
  assert.deepEqual(results, [true, true, true])
  const seq = io(fs)
  assert.equal(seq.length, 6, 'three write+rename pairs')
  for (let i = 0; i < seq.length; i += 2) {
    assert.equal(seq[i][0], 'write')
    assert.equal(seq[i + 1][0], 'rename')
    assert.equal(seq[i + 1][1], seq[i][1], 'rename uses the matching temp file')
  }
  assert.equal(new Set(seq.filter(o => o[0] === 'write').map(o => o[1])).size, 3, 'unique temp names')
  const final = JSON.parse(fs.files.get(TARGET))
  assert.equal(final.enabled, false)
  assert.deepEqual(final.types, ['error'])
  assert.equal(final.version, 1)
  assert.ok(![...fs.files.keys()].some(k => k.includes('.tmp-')))
})

// 6. 往返一致：save → load 与 mergeDefaults 深相等
test('round-trip save then load preserves state', async () => {
  const fs = createMemFs()
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  const input = {
    enabled: false,
    types: ['approval', 'idle'],
    sounds: { success: 'None', approval: 'Notification.LoopingAlarm' },
    quiet: { start: '22:00', end: '07:00' },
    snoozeUntil: 999999,
  }
  assert.equal(await store.save(input), true)
  assert.deepEqual(await store.load(), mergeDefaults(input))
})

// 7. 默认合并：缺字段补默认，不修改 DEFAULT_STATE 本体
test('mergeDefaults fills missing fields without mutating constants', () => {
  const got = mergeDefaults({ enabled: false })
  assert.equal(got.enabled, false)
  assert.deepEqual(got.types, [])
  assert.deepEqual(got.sounds, { ...DEFAULT_STATE.sounds })
  got.sounds.success = 'MUTATED'
  got.types.push('error')
  assert.equal(DEFAULT_STATE.sounds.success, 'Notification.IM')
  assert.deepEqual(DEFAULT_STATE.types, [])
  assert.notEqual(got.sounds, DEFAULT_STATE.sounds)
})

// 8. 不存敏感字段：写入内容只含白名单；读取也不放凭据出来
test('no credentials persisted or surfaced', async () => {
  const fs = createMemFs()
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  const dirty = {
    enabled: true,
    apiKey: 'sk-SUPERSECRET',
    token: 'ghp_SECRET',
    password: 'hunter2',
    nested: { secret: 'AKIASECRET' },
    sounds: { success: 'Notification.IM', key: 'sk-ANOTHER' },
  }
  assert.equal(await store.save(dirty), true)
  const written = JSON.parse(fs.files.get(TARGET))
  for (const k of ['apiKey', 'token', 'password', 'nested', 'key']) assert.ok(!(k in written), 'field ' + k)
  assert.ok(!/sk-|ghp_|AKIA|hunter2/.test(fs.files.get(TARGET)))
  const loaded = await store.load()
  assert.ok(!('apiKey' in loaded) && !('token' in loaded))

  // 即便磁盘上已有敏感字段，读取时也只保留白名单
  const fs2 = createMemFs({ [TARGET]: JSON.stringify({ enabled: false, apiKey: 'sk-ONDISK' }) })
  const loaded2 = await createStateStore({ fs: fs2, path, filePath: TARGET }).load()
  assert.equal(loaded2.enabled, false)
  assert.ok(!('apiKey' in loaded2))
})

// 9. 权限/路径错误 fail-open：read 抛错不冒泡
test('read error fails open', async () => {
  const fs = createMemFs()
  fs.readFile = async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }) }
  const store = createStateStore({ fs, path, filePath: TARGET })
  assert.deepEqual(await store.load(), mergeDefaults({}))
})

// 10. rename 失败 fail-open：save 返回 false、清理临时文件、不破坏旧文件
test('write failure fails open and cleans temp', async () => {
  const fs = createMemFs({ [TARGET]: JSON.stringify({ enabled: false }) })
  fs.rename = async () => { throw new Error('disk full') }
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  assert.equal(await store.save({ enabled: true }), false)
  assert.equal(JSON.parse(fs.files.get(TARGET)).enabled, false, 'old file intact')
  assert.ok(![...fs.files.keys()].some(k => k.includes('.tmp-')), 'temp cleaned')
})

// 10b. Windows 上 rename 覆盖可能被 AV/索引器短暂占用：EPERM/EBUSY/EACCES 短退避重试（Host 加固）
test('rename transient failure (EPERM/EBUSY) retries with 20/60/150ms backoff', async () => {
  const fs = createMemFs()
  const orig = fs.rename.bind(fs)
  const failures = [
    Object.assign(new Error('locked by AV'), { code: 'EPERM' }),
    Object.assign(new Error('busy'), { code: 'EBUSY' }),
  ]
  let calls = 0
  fs.rename = async (...args) => {
    calls += 1
    if (failures.length) throw failures.shift()
    return orig(...args)
  }
  const sleeps = []
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000, sleep: async (ms) => { sleeps.push(ms) } })
  assert.equal(await store.save({ enabled: true }), true)
  assert.equal(calls, 3, '两次瞬态失败 + 一次成功')
  assert.deepEqual(sleeps, [20, 60], '第一次 20ms、第二次 60ms')
  assert.ok(fs.files.has(TARGET))
})

test('rename non-transient error is not retried (fail-open)', async () => {
  const fs = createMemFs()
  let calls = 0
  fs.rename = async () => { calls += 1; throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }) }
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000, sleep: async () => {} })
  assert.equal(await store.save({ enabled: true }), false)
  assert.equal(calls, 1, '非瞬态错误立即失败')
})

// 11. reset 恢复默认（文件不存在视为成功）
test('reset deletes persisted file, idempotent', async () => {
  const fs = createMemFs()
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  await store.save({ enabled: false })
  assert.equal(await store.reset(), true)
  assert.equal(fs.files.has(TARGET), false)
  assert.deepEqual(await store.load(), mergeDefaults({}))
  assert.equal(await store.reset(), true, 'ENOENT is success')
})

// 13. typesMode（2026-11-30 语义变更）：默认 all；custom 往返不丢；非法值回退 all
test('typesMode: default all, custom round-trips, invalid falls back to all', async () => {
  assert.equal(DEFAULT_STATE.typesMode, 'all')
  assert.equal(mergeDefaults({}).typesMode, 'all', '旧文件缺字段 → all（types=[] 仍是全开）')
  assert.equal(validateState({ typesMode: 'custom' }).typesMode, 'custom')
  assert.equal(validateState({ typesMode: 'bogus' }).typesMode, 'all', '非法值回退 all')
  assert.equal(validateState({ typesMode: null }).typesMode, 'all')

  // custom + 空数组（=四类都不提醒）必须原样往返，不能被默认值"补回全开"
  const fs = createMemFs()
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  assert.equal(await store.save({ types: [], typesMode: 'custom' }), true)
  const got = await store.load()
  assert.equal(got.typesMode, 'custom')
  assert.deepEqual(got.types, [])

  // 旧配置（无 typesMode）读出来是 all + []，语义仍是"四类全开"
  const legacyFs = createMemFs({ [TARGET]: JSON.stringify({ enabled: true, types: [] }) })
  const legacy = await createStateStore({ fs: legacyFs, path, filePath: TARGET }).load()
  assert.equal(legacy.typesMode, 'all')
  assert.deepEqual(legacy.types, [])
})

// 12. 默认路径在仓库外，且可注入 filePath 覆盖
test('default path is outside repo and injectable', () => {
  const p = resolveDefaultPath(path, { LOCALAPPDATA: 'C:\\Users\\T\\AppData\\Local' }, 'win32')
  assert.equal(p, path.join('C:\\Users\\T\\AppData\\Local', 'dsh-notification', 'settings.json'))
  assert.ok(!p.toLowerCase().includes('projects'))
  const fs = createMemFs()
  const custom = createStateStore({ fs, path, filePath: 'D:\\elsewhere\\custom.json' })
  assert.equal(custom.filePath, 'D:\\elsewhere\\custom.json')
})

test('snoozeUntil 是绝对时间戳：真实静音保留，超 30 天或非安全整数丢弃（C1 第 2 轮 R1）', () => {
  const now = 1_790_000_000_000
  const real = now + 60 * 60 * 1000
  assert.equal(validateState({ snoozeUntil: real }, now).snoozeUntil, real)
  assert.equal(validateState({ snoozeUntil: now + 31 * 864e5 }, now).snoozeUntil, undefined)
  assert.equal(validateState({ snoozeUntil: 1e300 }, now).snoozeUntil, undefined)
  assert.equal(validateState({ snoozeUntil: -1 }, now).snoozeUntil, undefined)
})

// 14. 0.7.2：webhookSecret 白名单/默认/保存/清空/非法值丢弃
test('0.7.2: webhookSecret defaults to empty and validates length/control chars', async () => {
  assert.equal(DEFAULT_STATE.webhookSecret, '')
  assert.equal(mergeDefaults({}).webhookSecret, '')

  // '' is valid (clear) and safe strings round-trip exactly (no trimming).
  assert.equal(validateState({ webhookSecret: '' }).webhookSecret, '')
  assert.equal(validateState({ webhookSecret: 'my-secret-key' }).webhookSecret, 'my-secret-key')
  assert.equal(validateState({ webhookSecret: '  keep spaces  ' }).webhookSecret, '  keep spaces  ')
  const max = 'k'.repeat(512)
  assert.equal(validateState({ webhookSecret: max }).webhookSecret, max)

  // Invalid values are dropped (never persisted, fall back to default '').
  for (const bad of ['k'.repeat(513), 'bad\u0000key', 'bad\u001fkey', 'bad\u007fkey', 'line\nbreak', 'cr\rkey', 42, null, true, {}, []]) {
    assert.equal(validateState({ webhookSecret: bad }).webhookSecret, undefined, 'dropped: ' + JSON.stringify(bad))
    assert.equal(mergeDefaults({ webhookSecret: bad }).webhookSecret, '')
  }

  const fs = createMemFs()
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  assert.equal(await store.save({ webhookSecret: 'secret-1' }), true)
  assert.equal(JSON.parse(fs.files.get(TARGET)).webhookSecret, 'secret-1')
  assert.equal((await store.load()).webhookSecret, 'secret-1')
  // Clear with ''.
  assert.equal(await store.save({ webhookSecret: '' }), true)
  const cleared = await store.load()
  assert.equal(cleared.webhookSecret, '')
  assert.ok('webhookSecret' in cleared, 'empty secret key is preserved explicitly')

  // Invalid secret is never written to disk.
  const fs2 = createMemFs()
  const store2 = createStateStore({ fs: fs2, path, filePath: TARGET, now: () => 1000 })
  assert.equal(await store2.save({ webhookSecret: 'bad\nsecret' }), true)
  assert.equal(JSON.parse(fs2.files.get(TARGET)).webhookSecret, '')
  assert.ok(!fs2.files.get(TARGET).includes('bad\\nsecret'))
})

test('0.7.2 security: exportConfigSnapshot strips webhookSecret', () => {
  const secret = 'TOP_SECRET_SIGNING_KEY_9f8e7d'
  const snap = exportConfigSnapshot({
    enabled: true,
    webhookEnabled: true,
    webhookUrl: 'https://api.day.app/SECRET_DEVICE_KEY/push',
    webhookSecret: secret,
    webhookTemplate: 'dingtalk',
    webhookTrigger: 'always',
  }, { pluginVersion: '0.7.2', platform: 'win32' })
  assert.ok(!('webhookSecret' in snap.settings), 'export must never contain webhookSecret')
  assert.equal(snap.settings.webhookTemplate, 'dingtalk')
  const json = JSON.stringify(snap)
  assert.ok(!json.includes(secret), 'export JSON must not contain the signing secret')
  assert.ok(!json.includes('SECRET_DEVICE_KEY'))

  const defSnap = exportConfigSnapshot({}, { pluginVersion: '0.7.2' })
  assert.ok(!('webhookSecret' in defSnap.settings))
})

test('0.7.2 security: parseImportedConfig strips webhookSecret and reports it in ignoredKeys', () => {
  const attackerSecret = 'INJECTED_SECRET_bad123'

  const wrapped = parseImportedConfig({
    schema: 'dsh-notification-config',
    schemaVersion: 1,
    settings: {
      enabled: false,
      webhookSecret: attackerSecret,
      webhookTemplate: 'feishu',
      webhookTrigger: 'urgent',
    },
  }, { platform: 'win32' })
  assert.equal(wrapped.ok, true)
  assert.equal(wrapped.settings.enabled, false)
  assert.ok(!('webhookSecret' in wrapped.settings), 'imported settings must never contain webhookSecret')
  assert.equal(wrapped.settings.webhookTemplate, 'feishu')
  assert.ok(!wrapped.appliedKeys.includes('webhookSecret'))
  assert.ok(wrapped.ignoredKeys.includes('webhookSecret'), 'stripped secret must appear in ignoredKeys')
  assert.ok(!JSON.stringify(wrapped).includes(attackerSecret))

  const flat = parseImportedConfig({
    enabled: true,
    webhookSecret: attackerSecret,
  }, { platform: 'win32' })
  assert.equal(flat.ok, true)
  assert.deepEqual(flat.settings, { enabled: true })
  assert.deepEqual(flat.appliedKeys, ['enabled'])
  assert.deepEqual(flat.ignoredKeys, ['webhookSecret'])
  assert.ok(!JSON.stringify(flat).includes(attackerSecret))

  // Only a secret → stripped to empty → empty-settings, still listed in ignoredKeys.
  const only = parseImportedConfig({ webhookSecret: attackerSecret })
  assert.equal(only.ok, false)
  assert.equal(only.error, 'empty-settings')
  assert.deepEqual(only.ignoredKeys, ['webhookSecret'])
  assert.ok(!JSON.stringify(only).includes(attackerSecret))

  // Export → import round-trip never carries the secret.
  const snap = exportConfigSnapshot({
    enabled: false,
    webhookSecret: attackerSecret,
    webhookEnabled: true,
    webhookUrl: 'https://api.day.app/SECRET_DEVICE_KEY/push',
    webhookTemplate: 'feishu',
    webhookTrigger: 'always',
  }, { platform: 'win32' })
  const back = parseImportedConfig(JSON.stringify(snap), { platform: 'win32' })
  assert.equal(back.ok, true)
  assert.ok(!('webhookSecret' in back.settings))
  assert.ok(!back.ignoredKeys.includes('webhookSecret'), 'absent in snapshot → not reported as ignored')
  assert.ok(!JSON.stringify(back).includes(attackerSecret))
  assert.equal(back.settings.webhookTemplate, 'feishu')
  assert.equal(back.settings.webhookTrigger, 'always')
})
