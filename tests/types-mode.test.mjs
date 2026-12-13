// origin: code-fix/deepseek-v4.1-flash | 2026-11-30T14:20:00+08:00 | 四类提醒开关新语义（全关=四类都不提醒）回归：Host 过滤 / Client 推导 / 持久化 / config 路由
//
// 用户 2026-11-30 拍板：四类开关从「全关=全开」改为「全关=四类都不提醒」。
// 向后兼容是硬要求：旧配置没有 typesMode 且 types=[] 必须继续是"四类全开"。
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { createStateStore, mergeDefaults, validateState, DEFAULT_STATE } from '../state-store.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const KINDS = ['success', 'approval', 'needs-input', 'error']

// 隔离持久化目录，绝不碰用户真实 settings.json
const stateDir = mkdtempSync(join(tmpdir(), 'dshnotify-types-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir
after(() => { try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ } })

// env 设好后再 import：状态目录在 index.js 初始化时解析
const mod = await import('../index.js')
const isTypeAllowed = mod.__test.isTypeAllowed

// ── Client 纯函数：从 client.js 抠出来真跑（与 banner.test 同一手法） ─────────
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
const clientSrc = readFileSync(join(root, 'client.js'), 'utf8').replace(/\r\n/g, '\n')
const clientFns = new Function(
  extractFn(clientSrc, 'typesSelection') + '\n' + extractFn(clientSrc, 'toggleType') +
  '\nreturn { typesSelection, toggleType };',
)()
const { typesSelection, toggleType } = clientFns
const selected = (s) => [...typesSelection(s, KINDS)].sort()
const ALL_SORTED = [...KINDS].sort()

// ── 1. Host 语义矩阵（isTypeAllowed(kind, allowed, mode)） ────────────────
test('Host: 旧默认（typesMode 缺省/all + 空 types）= 四类全开', () => {
  for (const mode of ['all', undefined]) {
    for (const kinds of [null, new Set()]) {
      for (const k of KINDS) assert.equal(isTypeAllowed(k, kinds, mode), true, k + ' mode=' + String(mode))
    }
  }
})

test('Host: 旧配置非空 types（无 typesMode）= 当年的自定义白名单，升级后行为不变', () => {
  const legacy = new Set(['success'])
  assert.equal(isTypeAllowed('success', legacy), true)
  assert.equal(isTypeAllowed('error', legacy), false, '旧白名单之外的类型仍被过滤')
  assert.equal(isTypeAllowed('approval', legacy, 'all'), false)
})

test('Host: custom + 空 types = 四类都不提醒（本次语义变更核心）', () => {
  for (const k of KINDS) assert.equal(isTypeAllowed(k, new Set(), 'custom'), false, k + ' 应被关闭')
  for (const k of KINDS) assert.equal(isTypeAllowed(k, null, 'custom'), false, 'custom 缺集合时 fail-closed')
})

test('Host: custom + 非空 types = 只允许数组内', () => {
  const set = new Set(['error', 'approval'])
  assert.equal(isTypeAllowed('error', set, 'custom'), true)
  assert.equal(isTypeAllowed('approval', set, 'custom'), true)
  assert.equal(isTypeAllowed('success', set, 'custom'), false)
  assert.equal(isTypeAllowed('needs-input', set, 'custom'), false)
})

// ── 2. Client 推导：渲染状态（哪些勾） ───────────────────────────────────
test('Client typesSelection: 三种状态与旧配置兼容', () => {
  assert.deepEqual(selected({ typesMode: 'all', types: [] }), ALL_SORTED, 'all+空=全勾')
  assert.deepEqual(selected({ types: [] }), ALL_SORTED, '旧配置（无 typesMode）+空=全勾')
  assert.deepEqual(selected({ typesMode: 'custom', types: [] }), [], 'custom+空=全不勾（全关）')
  assert.deepEqual(selected({ typesMode: 'custom', types: ['error'] }), ['error'])
  assert.deepEqual(selected({ types: ['success'] }), ['success'], '旧版非空白名单=按白名单勾')
  assert.deepEqual(selected({ typesMode: 'all', types: ['success'] }), ['success'], '旧文件 typesMode=all 但 types 非空也要尊重')
})

// ── 3. Client 切换：勾/取消的归一规则 ───────────────────────────────────
test('Client toggleType: 取消一类 → custom+显式数组；重新勾满 → all+[]', () => {
  const off = toggleType({ typesMode: 'all', types: [] }, 'error', KINDS)
  assert.equal(off.typesMode, 'custom')
  assert.deepEqual([...off.types].sort(), ['approval', 'needs-input', 'success'])

  const back = toggleType({ typesMode: 'custom', types: off.types }, 'error', KINDS)
  assert.deepEqual(back, { typesMode: 'all', types: [] }, '四类全勾归一为 all+[]')
})

test('Client toggleType: 全不勾 = custom+[]（不再退化成全开）', () => {
  let s = { typesMode: 'all', types: [] }
  for (const k of KINDS) s = { ...s, ...toggleType(s, k, KINDS) }
  assert.deepEqual(s, { typesMode: 'custom', types: [] }, '连点四次关掉 = 四类都不提醒')
  assert.deepEqual(selected(s), [], 'UI 应显示四个都没勾')
  // 再从全关勾一个 → custom+单元素
  const one = { ...s, ...toggleType(s, 'success', KINDS) }
  assert.deepEqual(one, { typesMode: 'custom', types: ['success'] })
})

// ── 4. 持久化：schema / 往返 / 非法回退 ─────────────────────────────────
function memStore(initial = {}) {
  const files = new Map(Object.entries(initial))
  const fs = {
    files,
    async readFile(p) { if (!files.has(String(p))) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e } return files.get(String(p)) },
    async writeFile(p, d) { files.set(String(p), String(d)) },
    async rename(a, b) { files.set(String(b), files.get(String(a))); files.delete(String(a)) },
    async mkdir() { },
    async unlink(p) { files.delete(String(p)) },
  }
  return { fs, files, target: join(stateDir, 'settings.json') }
}
const mkStore = (initial) => {
  const h = memStore(initial)
  return { ...h, store: createStateStore({ fs: h.fs, filePath: h.target, now: () => 1000 }) }
}

test('持久化: 默认 typesMode=all，缺省/非法值回退 all', () => {
  assert.equal(DEFAULT_STATE.typesMode, 'all')
  assert.equal(mergeDefaults({}).typesMode, 'all', '旧文件没有该字段 → all（types=[] 仍是全开）')
  assert.equal(validateState({ typesMode: 'custom' }).typesMode, 'custom')
  assert.equal(validateState({ typesMode: 'all' }).typesMode, 'all')
  assert.equal(validateState({ typesMode: 'bogus' }).typesMode, 'all', '非法值回退 all')
  assert.equal(validateState({ typesMode: 42 }).typesMode, 'all')
})

test('持久化: custom+空 往返后仍是 custom+空（全关语义不会丢）', async () => {
  const { store } = mkStore()
  assert.equal(await store.save({ types: [], typesMode: 'custom' }), true)
  const got = await store.load()
  assert.equal(got.typesMode, 'custom')
  assert.deepEqual(got.types, [])
  assert.equal(await store.save({ types: ['error'], typesMode: 'custom' }), true)
  const got2 = await store.load()
  assert.equal(got2.typesMode, 'custom')
  assert.deepEqual(got2.types, ['error'])
})

test('持久化: 旧文件（无 typesMode + types=[]）读出来是 all+[] = 全开（向后兼容）', async () => {
  const legacy = JSON.stringify({ enabled: true, types: [], sounds: {}, version: 1 })
  const { store } = mkStore({ [join(stateDir, 'settings.json')]: legacy })
  const got = await store.load()
  assert.equal(got.typesMode, 'all')
  assert.deepEqual(got.types, [])
})

// ── 5. config 路由：GET 快照 / POST 校验 / 非法回退 ─────────────────────
const routes = new Map()
const ctx = {
  on() { return () => { } },
  effect(fn) { try { fn() } catch { /* ignore */ } return () => { } },
  logger: { warn() { }, error() { }, info() { }, debug() { } },
  webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => { } } },
  connection: { requestRejection: () => undefined },
  waterfall: async (n, p, next) => (next ? next() : []),
  inject() { },
}
mod.apply(ctx)

function configCall(method, body) {
  const handler = routes.get('/api/dsh-notify/config')
  assert.ok(handler, 'config 路由未注册')
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    let out = ''
    const res = {
      statusCode: 200, setHeader() { }, writeHead(c) { this.statusCode = c },
      end(chunk) { if (chunk) out += String(chunk); done({ status: this.statusCode, body: out }) },
    }
    handler(req, res)
    if (body !== undefined) req.emit('data', JSON.stringify(body))
    req.emit('end')
  })
}

test('config 路由: GET 带 typesMode；旧默认 all+[]', async () => {
  const r = await configCall('GET')
  const j = JSON.parse(r.body)
  assert.ok(j.typesMode === 'all' || j.typesMode === 'custom', 'GET 必须暴露 typesMode')
})

test('config 路由: POST custom+[] 生效且响应正确；非法值回退 all', async () => {
  const off = await configCall('POST', { types: [], typesMode: 'custom' })
  const j = JSON.parse(off.body)
  assert.equal(j.typesMode, 'custom')
  assert.deepEqual(j.types, [])
  assert.equal(isTypeAllowed('success', new Set(j.types), j.typesMode), false, 'POST 后 Host 真的全关')

  const bad = await configCall('POST', { types: ['error'], typesMode: 'weird' })
  const jb = JSON.parse(bad.body)
  assert.equal(jb.typesMode, 'all', '非法 typesMode 回退 all')
  assert.deepEqual(jb.types, ['error'])
  // all + 非空 types = 旧白名单兼容：只有 error 允许
  assert.equal(isTypeAllowed('error', new Set(jb.types), jb.typesMode), true)
  assert.equal(isTypeAllowed('success', new Set(jb.types), jb.typesMode), false)
})

// ── 6. Client 界面文案：旧「全关仍全开」提示必须消失 ─────────────────────
test('Client 提示语改为新语义，旧的"全关仍然四类都提醒"必须消失', () => {
  assert.ok(!clientSrc.includes('把四个都关掉仍然是四类都提醒'), '旧的误导提示必须删除')
  assert.ok(clientSrc.includes('四类都关 = 这四类都不提醒'), '要有新语义说明')
  assert.ok(clientSrc.includes('typesMode'), 'client 必须读写 typesMode')
})
