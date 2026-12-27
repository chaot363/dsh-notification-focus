// origin: opencode-agent/hy4-flash-free | 2026-11-27T09:08:48+08:00 | 测试：通知历史本地存储（fail-open / 白名单 / 原子写 / 截断 / 保留期）

import test from 'node:test'
import assert from 'node:assert/strict'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const storePath = resolve(here, '..', 'history-store.js')
const mod = await import('file://' + storePath.replace(/\\/g, '/'))

const {
  createHistoryStore, VALID_KINDS, VALID_WEBHOOK_RESULTS,
  DEFAULT_MAX_ITEMS, DEFAULT_RETENTION_DAYS,
} = mod
const TARGET = path.resolve('/virtual-store', 'dsh-notification', 'history.json')
const NOW = 1000000
const WHITELIST = ['kind', 'sessionId', 'subtitle', 'title', 'ts']

// 内存 fs 替身：记录操作顺序，绝不碰真实磁盘（写法对齐 state-store.test.mjs）。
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
const mk = (initial = {}, extra = {}) => createHistoryStore({
  fs: createMemFs(initial), path, filePath: TARGET, now: () => NOW, ...extra,
})

// 1. load 空 / 损坏 / 非对象文件一律 fail-open 回 {v:1, items:[]}，永不 throw
test('load fails open on missing, corrupt, empty and non-object files', async () => {
  for (const raw of [undefined, '{bad json', '', 'null', '[]', '"just a string"', '{"items":"not-array"}']) {
    const initial = raw === undefined ? {} : { [TARGET]: raw }
    const store = mk(initial)
    assert.deepEqual(await store.load(), { v: 1, items: [] }, 'raw=' + raw)
    assert.deepEqual(store.list(), [], 'memory stays empty, raw=' + raw)
  }
  const fsFail = createMemFs()
  fsFail.readFile = async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }) }
  assert.deepEqual(
    await createHistoryStore({ fs: fsFail, path, filePath: TARGET, now: () => NOW }).load(),
    { v: 1, items: [] },
    'read permission error fails open',
  )
})

// 2. 合法项 add → load 往返一致
test('add legal item then load round-trips', async () => {
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  const item = { ts: NOW - 1000, kind: 'success', title: 'Done', subtitle: 'all good', sessionId: 'abc_123' }
  assert.equal(await store.add(item), true)
  assert.deepEqual(store.list(), [item])
  assert.deepEqual(await store.load(), { v: 1, items: [item] })
  assert.equal(fs.files.has(TARGET), true)
  assert.ok(![...fs.files.keys()].some(k => k.includes('.tmp-')), 'no leftover temp file')
})

// 2b. 启动早期：还没 load 就 add，不得用空内存基线覆盖磁盘上已有历史（C1-1/C1-3）
test('add before load keeps existing disk history', async () => {
  const old1 = { ts: NOW - 5000, kind: 'success', title: 'old1', subtitle: 'x' }
  const old2 = { ts: NOW - 4000, kind: 'success', title: 'old2', subtitle: 'y' }
  const fs = createMemFs({ [TARGET]: JSON.stringify({ v: 1, items: [old1, old2] }) })
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  const fresh = { ts: NOW, kind: 'success', title: 'new', subtitle: 'z' }
  assert.equal(await store.add(fresh), true)
  const loaded = await store.load()
  assert.equal(loaded.items.length, 3, 'old history must survive: ' + JSON.stringify(loaded))
  assert.ok(loaded.items.some(i => i.title === 'old1'))
})

// 3. 未知字段（含 token/key/secret）被丢弃；磁盘上已有的也不外泄
test('unknown fields including credentials are dropped', async () => {
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  const dirty = {
    ts: NOW, kind: 'error', title: 'oops', subtitle: 'detail', sessionId: 's1',
    token: 'sk-SECRET', apiKey: 'ghp_SECRET', secret: 'AKIASECRET', password: 'hunter2',
    nested: { key: 'sk-NESTED' },
  }
  assert.equal(await store.add(dirty), true)
  assert.deepEqual(Object.keys(store.list()[0]).sort(), WHITELIST)
  const raw = fs.files.get(TARGET)
  assert.ok(!/sk-|ghp_|AKIA|hunter2/.test(raw), 'no credential-like string written')

  const fs2 = createMemFs({ [TARGET]: JSON.stringify({ v: 1, items: [dirty] }) })
  const loaded = await createHistoryStore({ fs: fs2, path, filePath: TARGET, now: () => NOW }).load()
  assert.deepEqual(Object.keys(loaded.items[0]).sort(), WHITELIST)
  assert.ok(!/sk-|ghp_|AKIA|hunter2/.test(JSON.stringify(loaded)))
})

// 4. kind 非法被拒：add 返回 false 且不落盘、不改内存
test('invalid kind is rejected', async () => {
  for (const kind of ['bogus', 'Success', '', 42, undefined]) {
    const fs = createMemFs()
    const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
    assert.equal(await store.add({ ts: NOW, kind, title: 'x', subtitle: 'y' }), false, 'kind=' + String(kind))
    assert.deepEqual(store.list(), [])
    assert.equal(fs.files.has(TARGET), false)
  }
  assert.deepEqual(VALID_KINDS, ['success', 'approval', 'needs-input', 'error', 'idle'])
  assert.equal(Object.isFrozen(VALID_KINDS), true)
})

// 5. 超长 title / subtitle 被截断到 200 / 300 字
test('overlong title and subtitle are truncated', async () => {
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  const title = 'T'.repeat(250)
  const subtitle = 'S'.repeat(400)
  assert.equal(await store.add({ ts: NOW, kind: 'idle', title, subtitle }), true)
  const item = store.list()[0]
  assert.equal(item.title.length, 200)
  assert.equal(item.subtitle.length, 300)
  assert.equal(item.title, title.slice(0, 200))
  assert.equal(item.subtitle, subtitle.slice(0, 300))
  assert.deepEqual((await store.load()).items[0], item)
})

// 6. sessionId 形状非法被忽略（项仍写入），合法形状保留
test('invalid sessionId shape is ignored, valid shape kept', async () => {
  for (const sid of ['bad id!', 'x'.repeat(201), 42, { evil: 1 }, '', 'a/b']) {
    const store = mk()
    assert.equal(await store.add({ ts: NOW, kind: 'approval', title: 'a', subtitle: 'b', sessionId: sid }), true)
    assert.ok(!('sessionId' in store.list()[0]), 'sid=' + String(sid))
  }
  const store = mk()
  await store.add({ ts: NOW, kind: 'approval', title: 'a', subtitle: 'b', sessionId: 'A_b:1.2-3' })
  assert.equal(store.list()[0].sessionId, 'A_b:1.2-3')
})

// 7. ts 严格校验：非法整数 / 未来超过 60s 一律拒
test('ts must be a finite in-range integer', async () => {
  for (const ts of [1.5, NaN, Infinity, '123', -1, NOW + 60001]) {
    const store = mk()
    assert.equal(await store.add({ ts, kind: 'success', title: 'a', subtitle: 'b' }), false, 'ts=' + String(ts))
    assert.deepEqual(store.list(), [])
  }
  const store = mk()
  assert.equal(await store.add({ ts: NOW + 60000, kind: 'success', title: 'a', subtitle: 'b' }), true)
})

// 8. 超过 maxItems 时截断最旧项（内存与磁盘一致）
test('exceeding maxItems truncates oldest', async () => {
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW, maxItems: 3 })
  for (let i = 0; i < 5; i++) {
    assert.equal(await store.add({ ts: NOW - 100 + i, kind: 'success', title: 't' + i, subtitle: 's' }), true)
  }
  assert.deepEqual(store.list().map(i => i.title), ['t4', 't3', 't2'])
  assert.deepEqual((await store.load()).items.map(i => i.title), ['t4', 't3', 't2'])
  assert.equal(DEFAULT_MAX_ITEMS, 200)
})

// 9. 超过 retentionDays 的项在 load 时被过滤，按 ts 降序
test('items older than retentionDays are filtered on load, sorted descending', async () => {
  const old = NOW - 8 * 86400000
  const recent = NOW - 1000
  const fs = createMemFs({ [TARGET]: JSON.stringify({ v: 1, items: [
    { ts: old, kind: 'success', title: 'old', subtitle: '' },
    { ts: recent, kind: 'error', title: 'recent', subtitle: '' },
  ] }) })
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW, retentionDays: 7 })
  const loaded = await store.load()
  assert.deepEqual(loaded.items.map(i => i.title), ['recent'])
  assert.equal(DEFAULT_RETENTION_DAYS, 7)
})

// 10. clear 写空列表（不删文件），内存清空，之后 load 也为空
test('clear writes empty list and empties memory', async () => {
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  await store.add({ ts: NOW, kind: 'success', title: 'a', subtitle: 'b' })
  assert.equal(store.list().length, 1)
  assert.equal(await store.clear(), true)
  assert.deepEqual(store.list(), [])
  assert.equal(fs.files.has(TARGET), true, 'file kept, not deleted')
  assert.deepEqual(JSON.parse(fs.files.get(TARGET)), { v: 1, items: [] })
  assert.deepEqual(await store.load(), { v: 1, items: [] })
})

// 11. 写入失败（mock 抛错）返回 false 且不 throw，内存不变、临时文件清理
test('write failure returns false without throwing', async () => {
  const fs = createMemFs({ [TARGET]: JSON.stringify({ v: 1, items: [
    { ts: NOW, kind: 'success', title: 'keep', subtitle: '' },
  ] }) })
  fs.writeFile = async () => { throw new Error('disk full') }
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  await store.load() // 先把磁盘基线读进内存，再验证写失败不改内存
  assert.equal(await store.add({ ts: NOW + 1, kind: 'error', title: 'new', subtitle: '' }), false)
  assert.deepEqual(store.list().map(i => i.title), ['keep'], 'memory unchanged on failure')
  assert.equal(await store.clear(), false, 'clear also fails open')
  assert.deepEqual(store.list().map(i => i.title), ['keep'])
  assert.ok(![...fs.files.keys()].some(k => k.includes('.tmp-')), 'temp cleaned')

  const fs2 = createMemFs()
  let failRename = false
  const origRename = fs2.rename.bind(fs2)
  fs2.rename = async (...args) => {
    if (failRename) throw new Error('disk full on rename')
    return origRename(...args)
  }
  const store2 = createHistoryStore({ fs: fs2, path, filePath: TARGET, now: () => NOW })
  await store2.add({ ts: NOW, kind: 'success', title: 'a', subtitle: 'b' })
  failRename = true
  assert.equal(await store2.add({ ts: NOW + 1, kind: 'error', title: 'c', subtitle: 'd' }), false)
  assert.ok(![...fs2.files.keys()].some(k => k.includes('.tmp-')), 'temp cleaned after rename failure')
})

// 12. list() 返回降序副本，外部修改不影响内部
test('list returns a descending copy', async () => {
  const store = mk()
  await store.add({ ts: NOW - 10, kind: 'success', title: 'older', subtitle: '' })
  await store.add({ ts: NOW, kind: 'error', title: 'newer', subtitle: '' })
  const snapshot = store.list()
  assert.deepEqual(snapshot.map(i => i.title), ['newer', 'older'])
  snapshot.length = 0
  assert.equal(store.list().length, 2)
  // 条目本身也是浅拷贝：改返回值的字段不能污染内部账本（Host 加固）
  const again = store.list()
  again[0].title = 'MUTATED'
  assert.equal(store.list()[0].title, 'newer')
})

// 12b. result 字段（可选、向后兼容）：合法值往返；非法值读取/写入都丢弃
test('result field is optional and back-compatible', async () => {
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  assert.equal(await store.add({ ts: NOW, kind: 'success', title: 'a', subtitle: '', result: 'delivered' }), true)
  assert.equal(store.list()[0].result, 'delivered')
  assert.equal((await store.load()).items[0].result, 'delivered')
  // 非法 result：add 时丢弃（条目仍保留其它字段）
  const store2 = mk()
  assert.equal(await store2.add({ ts: NOW, kind: 'error', title: 'x', subtitle: '', result: 'pwned' }), true)
  assert.equal('result' in store2.list()[0], false)
  // 磁盘上已有的非法值也在读取时丢弃
  const dirty = createMemFs({ [TARGET]: JSON.stringify({ v: 1, items: [{ ts: NOW, kind: 'error', title: 'x', subtitle: '', result: 'pwned' }] }) })
  assert.equal((await createHistoryStore({ fs: dirty, path, filePath: TARGET, now: () => NOW }).load()).items[0].result, undefined)
  // 旧文件没有 result → 照常读（向后兼容）
  const legacy = createMemFs({ [TARGET]: JSON.stringify({ v: 1, items: [{ ts: NOW, kind: 'idle', title: 'x', subtitle: '' }] }) })
  assert.equal((await createHistoryStore({ fs: legacy, path, filePath: TARGET, now: () => NOW }).load()).items[0].result, undefined)
})

// 12c. updateResult：投递结束后补录真实结果并落盘
test('updateResult backfills the real delivery result', async () => {
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  assert.equal(await store.add({ ts: NOW, kind: 'success', title: 'a', subtitle: 'b', sessionId: 's1' }), true)
  assert.equal('result' in store.list()[0], false, 'add 时还不知道结果')
  assert.equal(await store.updateResult({ ts: NOW, kind: 'success', sessionId: 's1' }, 'delivered'), true)
  assert.equal(store.list()[0].result, 'delivered')
  assert.equal((await store.load()).items[0].result, 'delivered', '结果必须落盘')
  // 非法结果 / 找不到条目 → false，不写盘
  assert.equal(await store.updateResult({ ts: NOW, kind: 'success' }, 'bogus'), false)
  assert.equal(await store.updateResult({ ts: NOW - 1, kind: 'success' }, 'failed'), false)
  // 会话不匹配也不更新
  assert.equal(await store.updateResult({ ts: NOW, kind: 'success', sessionId: 'other' }, 'failed'), false)
  assert.equal(store.list()[0].result, 'delivered')
  // 空串/非法 sessionId 与"没有 sessionId 的条目"同口径（复用 sanitize 规则，不会 '' vs undefined 失配）
  assert.equal(await store.updateResult({ ts: NOW, kind: 'success', sessionId: '' }, 'timeout'), true)
  assert.equal(store.list()[0].result, 'timeout')
})

// 12d. rename 瞬态失败短退避重试（Host 加固）
test('rename transient failure retries before failing', async () => {
  const fs = createMemFs()
  const orig = fs.rename.bind(fs)
  let calls = 0
  fs.rename = async (...args) => {
    calls += 1
    if (calls === 1) throw Object.assign(new Error('locked by AV'), { code: 'EPERM' })
    return orig(...args)
  }
  const sleeps = []
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW, sleep: async (ms) => { sleeps.push(ms) } })
  assert.equal(await store.add({ ts: NOW, kind: 'success', title: 'a', subtitle: '' }), true)
  assert.equal(calls, 2)
  assert.deepEqual(sleeps, [20])
})

// 13. 默认路径可在仓库外，且 filePath 可注入
test('default path is outside repo and injectable', () => {
  const p = mod.resolveDefaultPath(path, { LOCALAPPDATA: 'C:\\Users\\T\\AppData\\Local' }, 'win32')
  assert.equal(p, path.join('C:\\Users\\T\\AppData\\Local', 'dsh-notification', 'history.json'))
  assert.ok(!p.toLowerCase().includes('projects'))
  const p2 = mod.resolveDefaultPath(path, { XDG_DATA_HOME: '/home/t/.local/share' }, 'linux')
  assert.equal(p2, path.join('/home/t/.local/share', 'dsh-notification', 'history.json'))
  const store = createHistoryStore({ fs: createMemFs(), path, filePath: 'D:\\elsewhere\\history.json' })
  assert.equal(store.filePath, 'D:\\elsewhere\\history.json')
})

test('non-ENOENT read failure blocks writes instead of overwriting history (C1 R3)', async () => {
  const keep = { ts: NOW - 1000, kind: 'success', title: 'keep', subtitle: '' }
  const fs = createMemFs({ [TARGET]: JSON.stringify({ v: 1, items: [keep] }) })
  const origRead = fs.readFile
  let fail = true
  fs.readFile = async (p) => {
    if (fail) { const e = new Error('EACCES'); e.code = 'EACCES'; throw e }
    return origRead(p)
  }
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  await store.load() // 读失败
  assert.equal(await store.add({ ts: NOW, kind: 'success', title: 'new', subtitle: '' }), false, '读失败时拒绝写')
  fail = false
  // 不需要手动 load：下一次 add 会在队列内自动重试读盘并恢复（round3 P2-2）
  assert.equal(await store.add({ ts: NOW, kind: 'success', title: 'new', subtitle: '' }), true)
  const loaded = await store.load()
  assert.ok(loaded.items.some(i => i.title === 'keep'), '旧历史必须还在')
})

// 14. 死角审查 P3-5：损坏 JSON 不得被下一次 add 用空基线覆盖；修复文件后自动恢复；显式 clear 仍可清空
test('corrupt JSON is preserved across add attempts until fixed (deadcorner P3-5)', async () => {
  const corrupt = '{"v":1,"items":[{"ts":1,"kind":"success","title":"truncat'
  const fs = createMemFs({ [TARGET]: corrupt })
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  assert.deepEqual(await store.load(), { v: 1, items: [] }, '损坏时 load 仍 fail-open')
  assert.equal(store.readFailed, true, '损坏必须置失败态，供界面/诊断区分"空历史"与"读失败"')
  assert.equal(await store.add({ ts: NOW, kind: 'success', title: 'new', subtitle: '' }), false, '损坏期间 add 拒绝写入')
  assert.equal(fs.files.get(TARGET), corrupt, '原损坏文件必须原样保留，不得被空基线覆盖')
  // 文件被外部修复后下一次 add 自动恢复
  const keep = { ts: NOW - 1000, kind: 'success', title: 'keep', subtitle: '' }
  fs.files.set(TARGET, JSON.stringify({ v: 1, items: [keep] }))
  assert.equal(await store.add({ ts: NOW, kind: 'success', title: 'new', subtitle: '' }), true)
  assert.equal(store.readFailed, false)
  assert.ok(store.list().some(i => i.title === 'keep'))
  // 显式 clear 在损坏态下仍可执行（用户意图明确，与 add 保护不对称）
  const fs2 = createMemFs({ [TARGET]: corrupt })
  const store2 = createHistoryStore({ fs: fs2, path, filePath: TARGET, now: () => NOW })
  await store2.load()
  assert.equal(store2.readFailed, true)
  assert.equal(await store2.clear(), true, '显式清空损坏文件应允许')
  assert.equal(fs2.files.get(TARGET), JSON.stringify({ v: 1, items: [] }))
  assert.equal(store2.readFailed, false, '清空成功后失败态解除')
})

// 15. 死角审查 P3-5：保留期在 add 落盘与 list 展示两侧都过滤（过去只在 load 过滤）
test('retention filters on add and list, not only on load (deadcorner P3-5)', async () => {
  let nowVal = NOW
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => nowVal, retentionDays: 7 })
  await store.add({ ts: NOW, kind: 'success', title: 'fresh', subtitle: '' })
  assert.equal(store.list().length, 1)
  nowVal = NOW + 8 * 24 * 60 * 60 * 1000 // 8 天后
  assert.deepEqual(store.list(), [], 'list 必须过滤过期项（内存基线不能靠 load 才过期）')
  await store.add({ ts: nowVal, kind: 'success', title: 'newer', subtitle: '' })
  const loaded = await store.load()
  assert.deepEqual(loaded.items.map(i => i.title), ['newer'], 'add 落盘时过期项应一并剔除，不只靠下次 load')
})

// 16. 0.7.2：webhookResult 白名单/可选/向后兼容，绝不落 URL/主机/错误体/密钥
test('0.7.2: VALID_WEBHOOK_RESULTS is frozen and webhookResult sanitizes to the whitelist', async () => {
  assert.deepEqual(VALID_WEBHOOK_RESULTS, ['sent', 'failed', 'timeout'])
  assert.equal(Object.isFrozen(VALID_WEBHOOK_RESULTS), true)

  for (const wr of ['sent', 'failed', 'timeout']) {
    const fs = createMemFs()
    const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
    assert.equal(await store.add({ ts: NOW, kind: 'success', title: 'a', subtitle: 'b', webhookResult: wr }), true, wr)
    assert.equal(store.list()[0].webhookResult, wr)
    assert.equal((await store.load()).items[0].webhookResult, wr)
  }

  // Invalid values are dropped on add (item kept) and on load.
  for (const bad of ['delivered', 'sent ', 'SENT', 'pwned', '', 42, null, {}, ['sent']]) {
    const store = mk()
    assert.equal(await store.add({ ts: NOW, kind: 'error', title: 'x', subtitle: '', webhookResult: bad }), true, String(bad))
    assert.equal('webhookResult' in store.list()[0], false, 'add dropped invalid: ' + JSON.stringify(bad))
  }
  const dirty = createMemFs({
    [TARGET]: JSON.stringify({ v: 1, items: [
      { ts: NOW, kind: 'error', title: 'x', subtitle: '', webhookResult: 'pwned' },
      { ts: NOW - 1, kind: 'success', title: 'y', subtitle: '', webhookResult: 'sent' },
    ] }),
  })
  const loaded = await createHistoryStore({ fs: dirty, path, filePath: TARGET, now: () => NOW }).load()
  assert.equal('webhookResult' in loaded.items[0], false, 'load dropped invalid')
  assert.equal(loaded.items[1].webhookResult, 'sent')

  // Legacy items without webhookResult still load unchanged.
  const legacy = createMemFs({ [TARGET]: JSON.stringify({ v: 1, items: [{ ts: NOW, kind: 'idle', title: 'x', subtitle: '' }] }) })
  assert.equal('webhookResult' in (await createHistoryStore({ fs: legacy, path, filePath: TARGET, now: () => NOW }).load()).items[0], false)
})

test('0.7.2: history never stores webhook URL, hostname, error body or secrets', async () => {
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  const dirty = {
    ts: NOW,
    kind: 'error',
    title: 'oops',
    subtitle: 'detail',
    webhookResult: 'failed',
    webhookUrl: 'https://hooks.example.com/services/SECRET_TOKEN?token=TOPSECRET',
    webhookHost: 'hooks.example.com',
    webhookError: 'app-error-310000 sign not match',
    webhookSecret: 'TOP_SECRET_SIGN_KEY',
    secret: 'RAW_SECRET',
  }
  assert.equal(await store.add(dirty), true)
  const item = store.list()[0]
  assert.deepEqual(Object.keys(item).sort(), ['kind', 'subtitle', 'title', 'ts', 'webhookResult'])
  assert.equal(item.webhookResult, 'failed')
  const raw = fs.files.get(TARGET)
  for (const leak of ['SECRET_TOKEN', 'TOPSECRET', 'hooks.example.com', 'app-error', 'TOP_SECRET_SIGN_KEY', 'RAW_SECRET', 'webhookUrl', 'webhookHost', 'webhookError', 'webhookSecret']) {
    assert.ok(!raw.includes(leak), `persisted history leaked ${leak}`)
  }

  const loaded = await createHistoryStore({
    fs: createMemFs({ [TARGET]: JSON.stringify({ v: 1, items: [dirty] }) }),
    path, filePath: TARGET, now: () => NOW,
  }).load()
  assert.deepEqual(Object.keys(loaded.items[0]).sort(), ['kind', 'subtitle', 'title', 'ts', 'webhookResult'])
  assert.ok(!JSON.stringify(loaded).includes('SECRET_TOKEN'))
})

test('0.7.2: updateWebhookResult backfills and persists webhookResult', async () => {
  const fs = createMemFs()
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  assert.equal(await store.add({ ts: NOW, kind: 'success', title: 'a', subtitle: 'b', sessionId: 's1' }), true)
  assert.equal('webhookResult' in store.list()[0], false, 'unknown at add time')

  assert.equal(await store.updateWebhookResult({ ts: NOW, kind: 'success', sessionId: 's1' }, 'sent'), true)
  assert.equal(store.list()[0].webhookResult, 'sent')
  assert.equal(store.list()[0].result, undefined, 'webhookResult must not disturb result')
  assert.equal((await store.load()).items[0].webhookResult, 'sent', 'must persist to disk')

  // Update again (sent → failed → timeout).
  assert.equal(await store.updateWebhookResult({ ts: NOW, kind: 'success' }, 'failed'), true)
  assert.equal(store.list()[0].webhookResult, 'failed')
  assert.equal(await store.updateWebhookResult({ ts: NOW, kind: 'success', sessionId: '' }, 'timeout'), true)
  assert.equal((await store.load()).items[0].webhookResult, 'timeout')

  // Invalid webhookResult / missing entry / mismatched kind / mismatched session → false, no change.
  assert.equal(await store.updateWebhookResult({ ts: NOW, kind: 'success' }, 'bogus'), false)
  assert.equal(await store.updateWebhookResult({ ts: NOW, kind: 'success' }, 'delivered'), false)
  assert.equal(await store.updateWebhookResult({ ts: NOW, kind: 'success' }, ''), false)
  assert.equal(await store.updateWebhookResult({ ts: NOW - 1, kind: 'success' }, 'sent'), false)
  assert.equal(await store.updateWebhookResult({ ts: NOW, kind: 'error' }, 'sent'), false)
  assert.equal(await store.updateWebhookResult({ ts: NOW, kind: 'success', sessionId: 'other' }, 'failed'), false)
  assert.equal(await store.updateWebhookResult({ ts: 'now', kind: 'success' }, 'sent'), false)
  assert.equal(await store.updateWebhookResult({ ts: NOW, kind: 'bogus' }, 'sent'), false)
  assert.equal(await store.updateWebhookResult(null, 'sent'), false)
  assert.equal(await store.updateWebhookResult({ ts: NOW, kind: 'success' }, null), false)
  assert.equal(store.list()[0].webhookResult, 'timeout', 'failed updates left state untouched')
  assert.equal((await store.load()).items[0].webhookResult, 'timeout')

  // Coexists with updateResult.
  assert.equal(await store.updateResult({ ts: NOW, kind: 'success' }, 'delivered'), true)
  assert.equal(store.list()[0].result, 'delivered')
  assert.equal(store.list()[0].webhookResult, 'timeout')
  const persisted = JSON.parse(fs.files.get(TARGET)).items[0]
  assert.equal(persisted.result, 'delivered')
  assert.equal(persisted.webhookResult, 'timeout')
})

test('0.7.2: updateWebhookResult preserves readFailed protection and never throws', async () => {
  const keep = { ts: NOW - 1000, kind: 'success', title: 'keep', subtitle: '' }
  const fs = createMemFs({ [TARGET]: JSON.stringify({ v: 1, items: [keep] }) })
  const origRead = fs.readFile
  let fail = true
  fs.readFile = async (p) => {
    if (fail) { const e = new Error('EACCES'); e.code = 'EACCES'; throw e }
    return origRead(p)
  }
  const store = createHistoryStore({ fs, path, filePath: TARGET, now: () => NOW })
  await store.load()
  assert.equal(store.readFailed, true)
  assert.equal(await store.updateWebhookResult({ ts: NOW - 1000, kind: 'success' }, 'sent'), false, 'readFailed blocks update')
  assert.equal(fs.files.get(TARGET), JSON.stringify({ v: 1, items: [keep] }), 'disk untouched while readFailed')

  // Read recovers → updateWebhookResult retries in-queue and succeeds while preserving old history.
  fail = false
  assert.equal(await store.updateWebhookResult({ ts: NOW - 1000, kind: 'success' }, 'sent'), true)
  const loaded = await store.load()
  assert.equal(loaded.items.length, 1)
  assert.equal(loaded.items[0].title, 'keep')
  assert.equal(loaded.items[0].webhookResult, 'sent')

  // Corrupt JSON is preserved (update refuses to overwrite with an empty baseline).
  const corrupt = '{"v":1,"items":[{"ts":1,"kind":"success","title":"truncat'
  const fs2 = createMemFs({ [TARGET]: corrupt })
  const store2 = createHistoryStore({ fs: fs2, path, filePath: TARGET, now: () => NOW })
  assert.deepEqual(await store2.load(), { v: 1, items: [] })
  assert.equal(await store2.updateWebhookResult({ ts: 1, kind: 'success' }, 'sent'), false)
  assert.equal(fs2.files.get(TARGET), corrupt)

  // Write failure returns false without rejecting or changing memory.
  const fs3 = createMemFs({ [TARGET]: JSON.stringify({ v: 1, items: [
    { ts: NOW, kind: 'success', title: 'a', subtitle: '' },
  ] }) })
  fs3.writeFile = async () => { throw new Error('disk full') }
  const store3 = createHistoryStore({ fs: fs3, path, filePath: TARGET, now: () => NOW })
  await store3.load() // seed memory before the failing write
  assert.equal(await store3.updateWebhookResult({ ts: NOW, kind: 'success' }, 'failed'), false)
  assert.equal('webhookResult' in store3.list()[0], false, 'memory unchanged on write failure')
  assert.ok(![...fs3.files.keys()].some(k => k.includes('.tmp-')), 'temp cleaned')
})
