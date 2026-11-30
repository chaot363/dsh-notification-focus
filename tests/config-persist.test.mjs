// origin: code-fix/deepseek-v4.1-flash | 2026-11-30T13:15:00+08:00 | config POST 落盘结果（persisted）回归：写盘失败不能再假装"已保存"
//
// 2026-11-30 用户模拟复核 P1-5：旧版 config POST 先回 200 + 快照、再异步落盘，写盘失败只进日志，
// 界面永远显示"已保存"，重启后设置悄悄回默认。现在 Host 等落盘结果再响应并带上 persisted，
// client 读到 false 时提示"重启后可能丢失"。这里真跑路由验证两种结果都能拿到。
//
// 隔离：用 DSH_NOTIFICATION_STATE_DIR 把 settings.json 指到 %TEMP%，绝不碰用户真实配置。
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'

const stateDir = mkdtempSync(join(tmpdir(), 'dshnotify-cfg-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir

// 必须在 env 设好之后再 import：状态目录是在模块初始化时解析的
const mod = await import('../index.js')

after(() => {
  try {
    rmSync(stateDir, { recursive: true, force: true })
  } catch { /* ignore */ }
})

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

test('config POST 落盘成功：返回 persisted=true，且原有快照字段一个不少', async () => {
  const r = await postConfig({ idleEnabled: true, idleMs: 45000 })
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.equal(j.persisted, true, '落盘成功必须如实回报')
  // 旧字段保持兼容（client / 其它测试都依赖这些）
  for (const k of ['enabled', 'types', 'sounds', 'choices', 'idleEnabled', 'quietStart', 'customSounds', 'mutedSessions']) {
    assert.ok(k in j, '缺旧字段：' + k)
  }
  assert.ok(existsSync(join(stateDir, 'settings.json')), '落盘成功时 settings.json 应该真的写出来了')
  const saved = JSON.parse(readFileSync(join(stateDir, 'settings.json'), 'utf8'))
  assert.equal(saved.idleMs, 45000, '写进去的必须是这次提交的值')
})

test('config POST 写盘失败：返回 persisted=false（不再静默假装已保存）', async () => {
  // 把状态目录换成一个同名文件 → mkdir(dirname) 必然失败，save() 走 fail-open 返回 false
  rmSync(stateDir, { recursive: true, force: true })
  writeFileSync(stateDir, 'blocker', 'utf8')
  const r = await postConfig({ idleEnabled: false })
  assert.equal(r.status, 200, '写盘失败仍要 200（内存里的设置已生效），但要用 persisted 说明没落盘')
  const j = JSON.parse(r.body)
  assert.equal(j.persisted, false, '写盘失败必须如实回报 false')
  assert.equal(typeof j.enabled, 'boolean', '失败时也要回快照，旧字段形状不变')
})
