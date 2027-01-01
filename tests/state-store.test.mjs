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
  AUDIO_EXTENSIONS, validAudioPath, validWebhookUrl, WEBHOOK_TEMPLATES, WEBHOOK_TRIGGERS,
} = mod
const contract = await import('../webhook-contract.js')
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

// ── 0.8.0 W2: ttsRate / AUDIO_EXTENSIONS / webhookCustomHeaders / webhookCustomTemplate ──

test('ttsRate: default 1.0, clamp [0.5, 2.0], round 2 decimals, invalid dropped', () => {
  assert.equal(DEFAULT_STATE.ttsRate, 1.0)
  assert.equal(mergeDefaults({}).ttsRate, 1.0)
  assert.equal(validateState({ ttsRate: 1.25 }).ttsRate, 1.25)
  assert.equal(validateState({ ttsRate: 0.5 }).ttsRate, 0.5)
  assert.equal(validateState({ ttsRate: 2.0 }).ttsRate, 2.0)

  // Clamped to [0.5, 2.0].
  for (const [input, expected] of [
    [0, 0.5], [-5, 0.5], [0.1, 0.5], [0.49, 0.5],
    [3, 2.0], [99, 2.0], [2.001, 2.0],
    [1.234, 1.23], [1.235, 1.24], [0.555, 0.56], [1.999, 2.0],
  ]) {
    assert.equal(validateState({ ttsRate: input }).ttsRate, expected, 'ttsRate=' + input)
    assert.equal(mergeDefaults({ ttsRate: input }).ttsRate, expected, 'merge ttsRate=' + input)
  }

  // Only finite numbers accepted; everything else is dropped -> default 1.0 via mergeDefaults.
  for (const bad of ['1.2', '', 'abc', null, undefined, true, false, {}, [], NaN, Infinity, -Infinity, () => {}]) {
    assert.equal(validateState({ ttsRate: bad }).ttsRate, undefined, 'must drop: ' + String(bad))
    assert.equal(mergeDefaults({ ttsRate: bad }).ttsRate, 1.0, 'must default: ' + String(bad))
  }

  // Persists through save/load.
  const fs = createMemFs()
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  return store.save({ ttsRate: 1.75 }).then(async () => {
    assert.equal(JSON.parse(fs.files.get(TARGET)).ttsRate, 1.75)
    assert.equal((await store.load()).ttsRate, 1.75)
  })
})

test('ttsRate is non-sensitive: included in exportConfigSnapshot and parseImportedConfig', () => {
  const snap = exportConfigSnapshot({ enabled: true, ttsRate: 1.33 }, { pluginVersion: '0.8.0', platform: 'win32' })
  assert.equal(snap.settings.ttsRate, 1.33)
  const parsed = parseImportedConfig(JSON.stringify(snap), { platform: 'win32' })
  assert.equal(parsed.ok, true)
  assert.equal(parsed.settings.ttsRate, 1.33)
  assert.ok(parsed.appliedKeys.includes('ttsRate'))
  assert.ok(!parsed.ignoredKeys.includes('ttsRate'))

  // Explicit clamp on import.
  const clamped = parseImportedConfig({ enabled: true, ttsRate: 9 }, { platform: 'win32' })
  assert.equal(clamped.settings.ttsRate, 2.0)
  // Invalid import falls back to export default 1.0.
  assert.equal(exportConfigSnapshot({ ttsRate: 'fast' }).settings.ttsRate, 1.0)
  const invalid = parseImportedConfig({ enabled: true, ttsRate: 'fast' })
  assert.equal(invalid.ok, true)
  assert.ok(!('ttsRate' in invalid.settings))
  assert.ok(invalid.ignoredKeys.includes('ttsRate'))
})

test('AUDIO_EXTENSIONS is frozen with exactly the 8 supported formats and validAudioPath enforces it', () => {
  assert.equal(Object.isFrozen(AUDIO_EXTENSIONS), true)
  assert.deepEqual([...AUDIO_EXTENSIONS], ['.wav', '.mp3', '.m4a', '.wma', '.aac', '.flac', '.ogg', '.opus'])

  for (const ext of AUDIO_EXTENSIONS) {
    assert.equal(validAudioPath(`C:\\Audio\\clip${ext}`, 'win32'), true, 'win32 ' + ext)
    assert.equal(validAudioPath(`C:\\Audio\\clip${ext.toUpperCase()}`, 'win32'), true, 'win32 upper ' + ext)
    assert.equal(validAudioPath(`/home/u/audio/clip${ext}`, 'linux'), true, 'linux ' + ext)
    assert.equal(validAudioPath(`/Users/u/audio/clip${ext}`, 'darwin'), true, 'darwin ' + ext)
  }
  for (const bad of [
    'C:\\Audio\\clip.txt', 'C:\\Audio\\clip.exe', 'C:\\Audio\\clip.wave', 'C:\\Audio\\clip.wav.exe',
    'C:\\Audio\\clip', 'C:\\Audio\\.wav', 'C:\\Audio\\', '/home/u/clip.txt', '/home/u/clip',
    '/home/u/.mp3', '/home/u/clip.wav ', ' /home/u/clip.wav',
  ]) {
    assert.equal(validAudioPath(bad, 'win32'), false, 'win32 reject ' + JSON.stringify(bad))
  }
  for (const bad of ['/home/u/clip.txt', '/home/u/clip', '/home/u/../x.wav', 'relative/x.wav', 'file:///home/u/x.wav', '/home/u/x.wav?evil']) {
    assert.equal(validAudioPath(bad, 'linux'), false, 'linux reject ' + JSON.stringify(bad))
  }
  // Existing valid paths stay valid.
  assert.equal(validAudioPath('C:\\Users\\T\\Music\\x.wav', 'win32'), true)
  assert.equal(validAudioPath('/home/t/Music/x.wav', 'linux'), true)
  assert.equal(validAudioPath('C:\\a\\..\\b.wav', 'win32'), true)
})

test('webhookCustomHeaders: default empty, validated via contract, invalid values dropped to default', async () => {
  assert.deepEqual(DEFAULT_STATE.webhookCustomHeaders, {})
  assert.equal(Object.isFrozen(DEFAULT_STATE.webhookCustomHeaders), true)
  assert.deepEqual(mergeDefaults({}).webhookCustomHeaders, {})
  const defMerged = mergeDefaults({})
  defMerged.webhookCustomHeaders['X-Mut'] = '1'
  assert.deepEqual(DEFAULT_STATE.webhookCustomHeaders, {}, 'DEFAULT_STATE must not be mutated')

  const valid = { 'X-Trace-Id': 'abc', 'X-Team': 'notify' }
  assert.deepEqual(validateState({ webhookCustomHeaders: valid }).webhookCustomHeaders, valid)
  assert.deepEqual(mergeDefaults({ webhookCustomHeaders: valid }).webhookCustomHeaders, valid)
  assert.deepEqual(validateState({ webhookCustomHeaders: {} }).webhookCustomHeaders, {})
  assert.notEqual(mergeDefaults({ webhookCustomHeaders: valid }).webhookCustomHeaders, valid, 'returns fresh plain object')
  // null is accepted by contract validator as empty headers.
  assert.deepEqual(validateState({ webhookCustomHeaders: null }).webhookCustomHeaders, {})

  for (const bad of [
    { Host: 'evil.example' },
    { 'Content-Type': 'text/plain' },
    { 'X-Bad': 'line1\r\ninjected: yes' },
    { 'X-Bad': 42 },
    { 'Bad Name': 'v' },
    { 'x-dup': 'a', 'X-Dup': 'b' },
    ['X-A'],
    'X-A: 1',
    42,
    true,
    { ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`X-H${i}`, 'v'])) },
  ]) {
    assert.equal(validateState({ webhookCustomHeaders: bad }).webhookCustomHeaders, undefined, 'dropped: ' + JSON.stringify(bad))
    assert.deepEqual(mergeDefaults({ webhookCustomHeaders: bad }).webhookCustomHeaders, {})
  }

  // Persists through save/load.
  const fs = createMemFs()
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  assert.equal(await store.save({ webhookCustomHeaders: valid }), true)
  assert.deepEqual(JSON.parse(fs.files.get(TARGET)).webhookCustomHeaders, valid)
  assert.deepEqual((await store.load()).webhookCustomHeaders, valid)
})

test('webhookCustomTemplate: default empty, validated via contract, invalid values dropped to default', async () => {
  assert.equal(DEFAULT_STATE.webhookCustomTemplate, '')
  assert.equal(mergeDefaults({}).webhookCustomTemplate, '')
  // Valid template with all known placeholders.
  const template = '{"title":"{{title}}","body":"{{body}}","session":"{{session}}"}'
  assert.equal(validateState({ webhookCustomTemplate: template }).webhookCustomTemplate, template)
  assert.equal(mergeDefaults({ webhookCustomTemplate: template }).webhookCustomTemplate, template)
  assert.equal(validateState({ webhookCustomTemplate: '' }).webhookCustomTemplate, '')
  assert.equal(validateState({ webhookCustomTemplate: null }).webhookCustomTemplate, '')
  assert.equal(mergeDefaults({ webhookCustomTemplate: null }).webhookCustomTemplate, '')

  for (const bad of [
    '{"title":"{{unknown}}"}',
    '{"title": {{title}}}',
    '[{"title":"{{title}}"}]',
    'not json',
    '{"title":"\u0000"}',
    'x'.repeat(2049),
    42,
    true,
    {},
    [],
  ]) {
    assert.equal(validateState({ webhookCustomTemplate: bad }).webhookCustomTemplate, undefined, 'dropped: ' + JSON.stringify(bad).slice(0, 80))
    assert.equal(mergeDefaults({ webhookCustomTemplate: bad }).webhookCustomTemplate, '')
  }

  const fs = createMemFs()
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  assert.equal(await store.save({ webhookCustomTemplate: template }), true)
  assert.equal(JSON.parse(fs.files.get(TARGET)).webhookCustomTemplate, template)
  assert.equal((await store.load()).webhookCustomTemplate, template)
})

test('SECURITY: all 5 sensitive webhook keys are STRICTLY stripped from exportConfigSnapshot and parseImportedConfig', () => {
  const sensitive = {
    webhookUrl: 'https://hooks.example.com/services/T/B/SECRET_URL_TOKEN',
    webhookEnabled: true,
    webhookSecret: 'TOP_SECRET_SIGNING_KEY_9f8e7d',
    webhookCustomHeaders: { 'X-API-Key': 'HEADER_SECRET_VALUE' },
    webhookCustomTemplate: '{"title":"SECRET_TEMPLATE_MARKER {{title}}"}',
  }
  const keys = Object.keys(sensitive)

  // Export snapshot: none of the 5 keys, no values leak; non-sensitive fields stay.
  const snap = exportConfigSnapshot({
    enabled: true,
    ttsRate: 1.25,
    webhookTemplate: 'dingtalk',
    webhookTrigger: 'always',
    ...sensitive,
  }, { pluginVersion: '0.8.0', platform: 'win32' })
  for (const key of keys) {
    assert.ok(!(key in snap.settings), 'export must not contain ' + key)
  }
  assert.equal(snap.settings.ttsRate, 1.25)
  assert.equal(snap.settings.webhookTemplate, 'dingtalk')
  assert.equal(snap.settings.webhookTrigger, 'always')
  const exportJson = JSON.stringify(snap)
  for (const leak of ['SECRET_URL_TOKEN', 'TOP_SECRET_SIGNING_KEY_9f8e7d', 'HEADER_SECRET_VALUE', 'SECRET_TEMPLATE_MARKER', 'hooks.example.com']) {
    assert.ok(!exportJson.includes(leak), 'export leaked ' + leak)
  }
  const defSnap = exportConfigSnapshot({})
  for (const key of keys) assert.ok(!(key in defSnap.settings), 'default export must not contain ' + key)

  // Wrapped import: stripped keys listed in ignoredKeys, never applied, no leak.
  const wrapped = parseImportedConfig({
    schema: 'dsh-notification-config',
    schemaVersion: 1,
    settings: {
      enabled: false,
      ttsRate: 1.5,
      webhookTemplate: 'feishu',
      webhookTrigger: 'urgent',
      ...sensitive,
      webhookSecret: 'ATTACKER_SECRET_123',
    },
  }, { platform: 'win32' })
  assert.equal(wrapped.ok, true)
  for (const key of keys) {
    assert.ok(!(key in wrapped.settings), 'wrapped import must not contain ' + key)
    assert.ok(wrapped.ignoredKeys.includes(key), 'wrapped ignoredKeys must report ' + key)
    assert.ok(!wrapped.appliedKeys.includes(key), 'wrapped appliedKeys must not include ' + key)
  }
  assert.equal(wrapped.settings.enabled, false)
  assert.equal(wrapped.settings.ttsRate, 1.5)
  assert.equal(wrapped.settings.webhookTemplate, 'feishu')
  assert.equal(wrapped.settings.webhookTrigger, 'urgent')
  const wrappedJson = JSON.stringify(wrapped)
  for (const leak of ['ATTACKER_SECRET_123', 'HEADER_SECRET_VALUE', 'SECRET_TEMPLATE_MARKER', 'SECRET_URL_TOKEN', 'hooks.example.com']) {
    assert.ok(!wrappedJson.includes(leak), 'wrapped import leaked ' + leak)
  }

  // Flat import.
  const flat = parseImportedConfig({ enabled: true, ...sensitive }, { platform: 'win32' })
  assert.equal(flat.ok, true)
  assert.deepEqual(flat.settings, { enabled: true })
  assert.deepEqual(flat.appliedKeys, ['enabled'])
  assert.deepEqual(flat.ignoredKeys.slice().sort(), keys.slice().sort())
  assert.ok(!JSON.stringify(flat).includes('SECRET'))

  // Only sensitive fields -> empty-settings with all 5 ignored.
  const only = parseImportedConfig({ ...sensitive })
  assert.equal(only.ok, false)
  assert.equal(only.error, 'empty-settings')
  assert.deepEqual(only.ignoredKeys.slice().sort(), keys.slice().sort())
  assert.ok(!JSON.stringify(only).includes('SECRET'))

  // Export -> import round-trip never carries any of the 5 keys.
  const back = parseImportedConfig(JSON.stringify(snap), { platform: 'win32' })
  assert.equal(back.ok, true)
  for (const key of keys) {
    assert.ok(!(key in back.settings))
    assert.ok(!back.ignoredKeys.includes(key), 'absent from snapshot => not ignored: ' + key)
  }
  assert.equal(back.settings.ttsRate, 1.25)
  assert.ok(!JSON.stringify(back).includes('SECRET'))
})

test('state-store re-exports WEBHOOK_TEMPLATES / WEBHOOK_TRIGGERS / validWebhookUrl aligned with webhook-contract', () => {
  assert.equal(WEBHOOK_TEMPLATES, contract.WEBHOOK_TEMPLATES)
  assert.equal(WEBHOOK_TRIGGERS, contract.WEBHOOK_TRIGGERS)
  assert.deepEqual([...WEBHOOK_TEMPLATES], ['generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack', 'telegram', 'serverchan', 'pushplus', 'gotify'])
  assert.deepEqual([...WEBHOOK_TRIGGERS], ['away', 'urgent', 'always'])

  const good = [
    'https://api.day.app/ABC123/hello',
    'https://hooks.slack.com/services/T000/B000/XXXX',
    'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
    'https://example.com:8443/webhook?token=abc',
    'https://8.8.8.8/hook',
    'https://[2606:4700:4700::1111]/hook',
    'https://172.15.0.1/hook',
    'https://172.32.0.1/hook',
    'https://192.169.1.1/hook',
  ]
  for (const u of good) {
    assert.equal(validWebhookUrl(u), true, 'should accept ' + u)
    assert.equal(validWebhookUrl(u), contract.validateWebhookUrl(u).ok, u)
  }
  const bad = [
    'http://example.com/hook',
    'ftp://example.com/hook',
    'javascript:alert(1)',
    'not a url',
    'https://',
    ' https://example.com/hook',
    'https://example.com/hook ',
    'https://example.com/a b',
    'https://example.com/hook\n',
    'https://example.com/\u0000',
    'https://user:pass@example.com/hook',
    'https://user@example.com/hook',
    'https://localhost/hook',
    'https://LOCALHOST./hook',
    'https://foo.localhost/hook',
    'https://myhost.local/hook',
    'https://api.internal/hook',
    'https://0.0.0.0/hook',
    'https://127.0.0.1/hook',
    'https://127.1/hook',
    'https://2130706433/hook',
    'https://10.0.0.1/hook',
    'https://192.168.1.1/hook',
    'https://172.16.0.1/hook',
    'https://172.31.255.255/hook',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/hook',
    'https://[::]/hook',
    'https://[fc00::1]/hook',
    'https://[fd12:3456::1]/hook',
    'https://[fe80::1]/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://[::ffff:169.254.169.254]/hook',
    'https://example.com/' + 'a'.repeat(2100),
  ]
  for (const u of bad) {
    assert.equal(validWebhookUrl(u), false, 'should reject ' + JSON.stringify(u.slice(0, 80)))
    if (!/\s/.test(u)) assert.equal(validWebhookUrl(u), contract.validateWebhookUrl(u).ok, u)
  }
  for (const v of [null, undefined, 1, true, {}, []]) {
    assert.equal(validWebhookUrl(v), false)
  }
})

// ── 0.7.4 W1: webhookKinds / webhookPayloadFormat / webhookQuietPolicy ──

test('0.7.4: webhookKinds / payloadFormat / quietPolicy defaults are stable and merge does not mutate constants', () => {
  assert.deepEqual(DEFAULT_STATE.webhookKinds, [])
  assert.equal(DEFAULT_STATE.webhookPayloadFormat, 'text')
  assert.equal(DEFAULT_STATE.webhookQuietPolicy, 'follow-local')

  const merged = mergeDefaults({})
  assert.deepEqual(merged.webhookKinds, [])
  assert.equal(merged.webhookPayloadFormat, 'text')
  assert.equal(merged.webhookQuietPolicy, 'follow-local')

  // Fresh arrays per call; DEFAULT_STATE never mutated.
  merged.webhookKinds.push('error')
  assert.deepEqual(DEFAULT_STATE.webhookKinds, [])
  assert.deepEqual(mergeDefaults({}).webhookKinds, [])

  // Legacy config without the 3 fields loads with defaults.
  assert.deepEqual(mergeDefaults({ enabled: false, webhookTemplate: 'slack' }).webhookKinds, [])
  assert.equal(mergeDefaults({ enabled: false }).webhookPayloadFormat, 'text')
  assert.equal(mergeDefaults({ enabled: false }).webhookQuietPolicy, 'follow-local')
})

test('0.7.4: validateState sanitizes kinds (contract rules), payloadFormat and quietPolicy (fail-open)', () => {
  // Kinds: undefined/null -> empty; valid dedupe + canonical order; invalid dropped.
  assert.deepEqual(validateState({ webhookKinds: null }).webhookKinds, [])
  assert.deepEqual(validateState({ webhookKinds: [] }).webhookKinds, [])
  assert.deepEqual(
    validateState({ webhookKinds: ['idle', 'error', 'success', 'error'] }).webhookKinds,
    ['success', 'error', 'idle'],
  )
  assert.deepEqual(
    validateState({ webhookKinds: ['needs-input', 'approval', 'error', 'success', 'idle'] }).webhookKinds,
    ['success', 'approval', 'needs-input', 'error', 'idle'],
  )
  for (const bad of ['success', 42, true, {}, ['bogus'], ['success', 'bogus'], ['success', 42], ['APPROVAL']]) {
    assert.equal(validateState({ webhookKinds: bad }).webhookKinds, undefined, 'dropped: ' + JSON.stringify(bad))
    assert.deepEqual(mergeDefaults({ webhookKinds: bad }).webhookKinds, [], 'default: ' + JSON.stringify(bad))
  }
  // Field absent in old config stays absent from validateState (so mergeDefaults supplies default).
  assert.equal(Object.prototype.hasOwnProperty.call(validateState({ enabled: true }), 'webhookKinds'), false)

  // payloadFormat: whitelist, invalid falls back to 'text'.
  assert.equal(validateState({ webhookPayloadFormat: 'card' }).webhookPayloadFormat, 'card')
  assert.equal(validateState({ webhookPayloadFormat: 'text' }).webhookPayloadFormat, 'text')
  for (const bad of ['html', '', 42, null, true, {}]) {
    assert.equal(validateState({ webhookPayloadFormat: bad }).webhookPayloadFormat, 'text', 'fallback: ' + JSON.stringify(bad))
    assert.equal(mergeDefaults({ webhookPayloadFormat: bad }).webhookPayloadFormat, 'text')
  }
  assert.equal(Object.prototype.hasOwnProperty.call(validateState({ enabled: true }), 'webhookPayloadFormat'), false)

  // quietPolicy: whitelist, invalid falls back to 'follow-local'.
  for (const policy of ['follow-local', 'allow-urgent', 'allow-all', 'block-all']) {
    assert.equal(validateState({ webhookQuietPolicy: policy }).webhookQuietPolicy, policy)
  }
  for (const bad of ['allow', '', 42, null, true, {}]) {
    assert.equal(validateState({ webhookQuietPolicy: bad }).webhookQuietPolicy, 'follow-local', 'fallback: ' + JSON.stringify(bad))
    assert.equal(mergeDefaults({ webhookQuietPolicy: bad }).webhookQuietPolicy, 'follow-local')
  }
  assert.equal(Object.prototype.hasOwnProperty.call(validateState({ enabled: true }), 'webhookQuietPolicy'), false)
})

test('0.7.4: webhookKinds / payloadFormat / quietPolicy persist and load round-trip (including invalid persisted values)', async () => {
  const fs = createMemFs()
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  const input = {
    enabled: true,
    webhookKinds: ['error', 'approval'],
    webhookPayloadFormat: 'card',
    webhookQuietPolicy: 'allow-urgent',
  }
  assert.equal(await store.save(input), true)
  const onDisk = JSON.parse(fs.files.get(TARGET))
  assert.deepEqual(onDisk.webhookKinds, ['approval', 'error'], 'canonical order preserved')
  assert.equal(onDisk.webhookPayloadFormat, 'card')
  assert.equal(onDisk.webhookQuietPolicy, 'allow-urgent')
  const loaded = await store.load()
  assert.deepEqual(loaded.webhookKinds, ['approval', 'error'])
  assert.equal(loaded.webhookPayloadFormat, 'card')
  assert.equal(loaded.webhookQuietPolicy, 'allow-urgent')

  // Corrupt persisted values fail open to defaults instead of rejecting the whole file.
  const badFs = createMemFs({
    [TARGET]: JSON.stringify({
      enabled: false,
      webhookKinds: ['bogus', 'success'],
      webhookPayloadFormat: 'pdf',
      webhookQuietPolicy: 'nope',
    }),
  })
  const badLoaded = await createStateStore({ fs: badFs, path, filePath: TARGET }).load()
  assert.equal(badLoaded.enabled, false, 'valid sibling fields survive')
  assert.deepEqual(badLoaded.webhookKinds, [])
  assert.equal(badLoaded.webhookPayloadFormat, 'text')
  assert.equal(badLoaded.webhookQuietPolicy, 'follow-local')

  // Invalid values are never persisted as-is.
  const fs2 = createMemFs()
  const store2 = createStateStore({ fs: fs2, path, filePath: TARGET, now: () => 1000 })
  assert.equal(await store2.save({ webhookKinds: ['nope'], webhookPayloadFormat: 'pdf', webhookQuietPolicy: 'x' }), true)
  const disk2 = JSON.parse(fs2.files.get(TARGET))
  assert.deepEqual(disk2.webhookKinds, [])
  assert.equal(disk2.webhookPayloadFormat, 'text')
  assert.equal(disk2.webhookQuietPolicy, 'follow-local')
})

test('0.7.4: export/import include the 3 new portable prefs while still stripping all 5 sensitive webhook keys', () => {
  const sensitive = {
    webhookUrl: 'https://hooks.example.com/services/T/B/SECRET_URL_TOKEN',
    webhookEnabled: true,
    webhookSecret: 'TOP_SECRET_SIGNING_KEY_9f8e7d',
    webhookCustomHeaders: { 'X-API-Key': 'HEADER_SECRET_VALUE' },
    webhookCustomTemplate: '{"title":"SECRET_TEMPLATE_MARKER {{title}}"}',
  }
  const snap = exportConfigSnapshot({
    enabled: true,
    webhookTemplate: 'feishu',
    webhookTrigger: 'always',
    webhookKinds: ['error', 'approval'],
    webhookPayloadFormat: 'card',
    webhookQuietPolicy: 'allow-all',
    ...sensitive,
  }, { pluginVersion: '0.7.4', platform: 'win32' })

  assert.deepEqual(snap.settings.webhookKinds, ['approval', 'error'])
  assert.equal(snap.settings.webhookPayloadFormat, 'card')
  assert.equal(snap.settings.webhookQuietPolicy, 'allow-all')
  for (const key of Object.keys(sensitive)) {
    assert.ok(!(key in snap.settings), 'export must not contain ' + key)
  }
  const exportJson = JSON.stringify(snap)
  for (const leak of ['SECRET_URL_TOKEN', 'TOP_SECRET_SIGNING_KEY_9f8e7d', 'HEADER_SECRET_VALUE', 'SECRET_TEMPLATE_MARKER', 'hooks.example.com']) {
    assert.ok(!exportJson.includes(leak), 'export leaked ' + leak)
  }

  // Export -> import round-trip keeps portable prefs and never carries credentials.
  const back = parseImportedConfig(JSON.stringify(snap), { platform: 'win32' })
  assert.equal(back.ok, true)
  assert.deepEqual(back.settings.webhookKinds, ['approval', 'error'])
  assert.equal(back.settings.webhookPayloadFormat, 'card')
  assert.equal(back.settings.webhookQuietPolicy, 'allow-all')
  assert.ok(back.appliedKeys.includes('webhookKinds'))
  assert.ok(back.appliedKeys.includes('webhookPayloadFormat'))
  assert.ok(back.appliedKeys.includes('webhookQuietPolicy'))
  for (const key of Object.keys(sensitive)) {
    assert.ok(!(key in back.settings), 'round-trip settings must not contain ' + key)
    assert.ok(!back.ignoredKeys.includes(key), 'absent from snapshot => not ignored: ' + key)
  }
  assert.ok(!JSON.stringify(back).includes('SECRET'))

  // Flat import of new pref fields works; invalid values go to ignoredKeys.
  const flat = parseImportedConfig({
    enabled: true,
    webhookKinds: ['error'],
    webhookPayloadFormat: 'card',
    webhookQuietPolicy: 'block-all',
  }, { platform: 'win32' })
  assert.equal(flat.ok, true)
  assert.deepEqual(flat.settings.webhookKinds, ['error'])
  assert.equal(flat.settings.webhookPayloadFormat, 'card')
  assert.equal(flat.settings.webhookQuietPolicy, 'block-all')
  assert.ok(flat.appliedKeys.includes('webhookKinds'))

  const invalid = parseImportedConfig({
    enabled: true,
    webhookKinds: ['bogus'],
    webhookPayloadFormat: 'pdf',
    webhookQuietPolicy: 'nope',
  }, { platform: 'win32' })
  assert.equal(invalid.ok, true)
  assert.ok(!('webhookKinds' in invalid.settings), 'invalid kinds dropped on import')
  assert.equal(invalid.settings.webhookPayloadFormat, 'text', 'invalid payloadFormat falls back to default')
  assert.equal(invalid.settings.webhookQuietPolicy, 'follow-local')
  assert.ok(invalid.ignoredKeys.includes('webhookKinds'))
})
