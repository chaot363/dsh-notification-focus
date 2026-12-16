// origin: opencode/muse-ember-1.1-free | 2026-12-16T15:00:00+08:00 | /quiet 命令多语言（P1 第二批）：注册快照取注册时生效语言、handler 返回实时取词
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { rmSync, writeFileSync, readFileSync } from 'node:fs'
import './_test-env.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const routes = new Map()
let quietSpec = null
const ctx = {
  on() { return () => { } },
  effect(fn) { try { fn() } catch { /* ignore */ } return () => { } },
  logger: { warn() { }, error() { }, info() { }, debug() { } },
  webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => { } } },
  connection: { requestRejection: () => undefined },
  waterfall: async (n, p, next) => (next ? next() : []),
  inject(_deps, cb) {
    const scoped = {
      effect(fn) { fn(); return () => { } },
      commands: { register(spec) { quietSpec = spec; return () => { } } },
    }
    cb(scoped)
  },
}
const mod = await import('file://' + resolve(here, '..', 'index.js').replace(/\\/g, '/'))
mod.apply(ctx)

function postConfig(body) {
  const handler = routes.get('/api/dsh-notify/config')
  assert.ok(handler, 'config 路由未注册')
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = 'POST'
    req.headers = {}
    let out = ''
    const res = {
      statusCode: 200, setHeader() { }, writeHead(c) { this.statusCode = c },
      end(chunk) { if (chunk) out += String(chunk); done({ status: this.statusCode, body: out }) },
    }
    handler(req, res)
    req.emit('data', JSON.stringify(body))
    req.emit('end')
  })
}

function postSnooze(body) {
  const handler = routes.get('/api/dsh-notify/snooze')
  assert.ok(handler, 'snooze 路由未注册')
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = 'POST'
    req.headers = {}
    let out = ''
    const res = {
      statusCode: 200, setHeader() { }, writeHead(c) { this.statusCode = c },
      end(chunk) { if (chunk) out += String(chunk); done({ status: this.statusCode, body: out }) },
    }
    handler(req, res)
    req.emit('data', JSON.stringify(body))
    req.emit('end')
  })
}

test('/quiet：注册文案为注册时快照（zh），handler 返回随生效语言实时切换', async () => {
  assert.ok(quietSpec, 'quiet 命令应已注册')
  assert.equal(quietSpec.name, 'quiet')
  assert.equal(quietSpec.description, '静音 DSH 通知 N 分钟（默认 30；/quiet 0 取消）', '注册时生效语言为缺省 zh，description 为注册快照')

  assert.equal((await quietSpec.handler({ rawInput: '15' })).text, '已静音 15 分钟')
  assert.equal((await quietSpec.handler({ rawInput: '0' })).text, '已取消静音')

  await postConfig({ languageEffective: 'en' })
  assert.equal((await quietSpec.handler({ rawInput: '15' })).text, 'Muted for 15 minutes', 'handler 实时取词切英文')
  assert.equal((await quietSpec.handler({ rawInput: '0' })).text, 'Mute cancelled')
  assert.equal(quietSpec.description, '静音 DSH 通知 N 分钟（默认 30；/quiet 0 取消）', '注册快照不随语言切换更新（已知限制）')

  await postConfig({ languageEffective: 'zh' })
  assert.equal((await quietSpec.handler({ rawInput: '15' })).text, '已静音 15 分钟', '切回 zh 逐字不变')
})

test('F9: /snooze 落盘成功 → 响应带 persisted=true 且已写入 settings.json', async () => {
  const before = Date.now()
  const r = await postSnooze({ minutes: 15 })
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.equal(j.persisted, true, '落盘成功必须如实回报 persisted=true（与 config POST 同款）')
  assert.ok(j.snoozeUntil >= before + 15 * 60 * 1000 - 5000 && j.snoozeUntil <= Date.now() + 15 * 60 * 1000 + 5000,
    'snoozeUntil 应为约 15 分钟后：' + j.snoozeUntil)
  const saved = JSON.parse(readFileSync(join(process.env.DSH_NOTIFICATION_STATE_DIR, 'settings.json'), 'utf8'))
  assert.equal(saved.snoozeUntil, j.snoozeUntil, '磁盘上的 snoozeUntil 必须与响应一致')
})

test('F9: 落盘失败 → /snooze persisted=false、/quiet 回“仅本次会话生效”（host.quiet.notPersisted）', async () => {
  const stateDir = process.env.DSH_NOTIFICATION_STATE_DIR
  assert.ok(stateDir, '测试状态目录必须存在')
  // 把状态目录换成同名文件：save() 的 mkdir 必失败 → persistSettings 返回 false（与 config-persist 同手法）
  rmSync(stateDir, { recursive: true, force: true })
  writeFileSync(stateDir, 'blocker', 'utf8')
  try {
    const r = await postSnooze({ minutes: 20 })
    assert.equal(r.status, 200, '落盘失败仍回 200（内存已生效），用 persisted 说明没落盘')
    const j = JSON.parse(r.body)
    assert.equal(j.persisted, false, '写盘失败必须如实回报 false，不能假装已保存')
    assert.equal(typeof j.snoozeUntil, 'number', '失败时仍回 snoozeUntil 旧形状字段')

    const muted = await quietSpec.handler({ rawInput: '15' })
    assert.equal(muted.text, '静音设置只在本次会话生效，未能保存（重启后会恢复）',
      '落盘失败时 /quiet 文案必须降级为仅本次会话生效：' + muted.text)
    const cancelled = await quietSpec.handler({ rawInput: '0' })
    assert.equal(cancelled.text, '静音设置只在本次会话生效，未能保存（重启后会恢复）',
      '取消静音落盘失败同样只能承诺仅本次会话：' + cancelled.text)
  } finally {
    try { rmSync(stateDir, { force: true }) } catch { /* ignore */ }
  }
})
