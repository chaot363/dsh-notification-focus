// origin: opencode/muse-ember-1.1-free | 2026-12-16T16:07:34+08:00 | F4 启动期字段级合并回归：慢加载时用户先保存只改字段，其余磁盘字段不被 env 基线整份覆盖
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'

// 状态目录隔离（与 config-persist 同手法）：env 必须在 import index.js 之前设好，
// 因为 STATE_DIR 与 settingsStore 路径都在模块初始化时解析。
const stateDir = mkdtempSync(join(tmpdir(), 'dshnotify-f4merge-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir

// 磁盘上的“旧配置”：sounds / mutedSessions / quiet 都与 env 基线不同，
// 哪一个被 env 基线盖回去都能在下面断言里露出来。
const DISK = {
  enabled: true,
  sounds: { success: 'Notification.Mail', approval: 'Notification.LoopingCall', 'needs-input': 'Notification.Reminder', error: 'None' },
  mutedSessions: ['session-disk1111'],
  quiet: { start: '23:00', end: '07:00' },
}
writeFileSync(join(stateDir, 'settings.json'), JSON.stringify(DISK), 'utf8')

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
const mod = await import('../index.js')
mod.apply(ctx)
after(() => {
  try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ }
})

function callConfig(method, body) {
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

// ── 构造慢加载时序（可控）：apply() 已发起 settingsStore.load（真实文件异步读），
// 本行在同一同步执行块内立即派发用户保存——JS 事件循环不会在同步块中插入 I/O 回调，
// 因此保存的同步部分（字段变更 + 脏字段记录 + generation 自增）必然先于磁盘加载回调完成，
// 与“慢盘上用户赶在读完前先存了一次”完全同序。保存的落盘本身仍等 settingsReady，
// 加载回调随后按字段合并，真实 settings.json 断言合并结果。
const earlySave = callConfig('POST', { enabled: false })

async function withTimeout(promise, ms, label) {
  let timer = null
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('超时: ' + label)), ms) }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

test('F4: 启动期先保存 enabled=false → sounds/mutedSessions/quiet 取磁盘值合并，不被 env 基线覆盖', async () => {
  const r = await withTimeout(earlySave, 10000, '启动期保存未在时限内回复')
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.equal(j.enabled, false, '用户先保存的字段必须保留（不被磁盘 true 反向覆盖）')
  assert.equal(j.persisted, true, '落盘应成功')
  // 响应快照在落盘后生成：非脏字段应已是合并后的磁盘值，而不是 env 默认音效/空名单
  assert.equal(j.sounds.success, 'Notification.Mail', '磁盘 sounds.success 必须合并进来，不能是 env 的 Notification.IM')
  assert.equal(j.sounds.approval, 'Notification.LoopingCall', '磁盘 sounds.approval 必须合并进来')
  assert.ok(Array.isArray(j.mutedSessions) && j.mutedSessions.includes('session-disk1111'),
    '磁盘 mutedSessions 必须合并进来，不能被 env 空名单冲掉: ' + JSON.stringify(j.mutedSessions))
  assert.equal(j.quietStart, '23:00', '磁盘 quiet.start 必须合并进来')
  assert.equal(j.quietEnd, '07:00', '磁盘 quiet.end 必须合并进来')

  // 后续 GET 应保持合并结果（加载已完成、没有第二次整份覆盖）
  const g = JSON.parse((await withTimeout(callConfig('GET'), 5000, 'GET 未回复')).body)
  assert.equal(g.enabled, false)
  assert.equal(g.sounds.success, 'Notification.Mail')
  assert.ok(g.mutedSessions.includes('session-disk1111'))

  // 真实文件断言：这次 pending 落盘写出的应是合并后的整份，而不是 env 基线整份
  const saved = JSON.parse(readFileSync(join(stateDir, 'settings.json'), 'utf8'))
  assert.equal(saved.enabled, false, '文件里用户字段为 false')
  assert.equal(saved.sounds.success, 'Notification.Mail', '文件里 sounds 必须是磁盘值')
  assert.equal(saved.sounds.error, 'None', '文件里 sounds.error 必须是磁盘值')
  assert.ok(Array.isArray(saved.mutedSessions) && saved.mutedSessions.includes('session-disk1111'),
    '文件里 mutedSessions 必须是磁盘名单: ' + JSON.stringify(saved.mutedSessions))
})
