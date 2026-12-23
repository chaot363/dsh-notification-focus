// origin: code-fix/deepseek-v4.1-flash | 2026-11-30T13:15:00+08:00 | config POST 落盘结果（persisted）回归：写盘失败不能再假装"已保存"
//
// 2026-11-30 用户模拟复核 P1-5：旧版 config POST 先回 200 + 快照、再异步落盘，写盘失败只进日志，
// 界面永远显示"已保存"，重启后设置悄悄回默认。现在 Host 等落盘结果再响应并带上 persisted，
// client 读到 false 时提示"重启后可能丢失"。这里真跑路由验证两种结果都能拿到。
//
// 隔离：用 DSH_NOTIFICATION_STATE_DIR 把 settings.json 指到 %TEMP%，绝不碰用户真实配置。
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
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

test('P1 双实例: sounds/customSounds 按子键增量合并，互不覆盖（2026-12-11 体验官）', async () => {
  // 实例 A 改 success 提示音；实例 B（旧草稿）只改 error——A 的改动必须保留
  let r = await postConfig({ sounds: { success: 'Notification.Mail' } })
  assert.equal(JSON.parse(r.body).sounds.success, 'Notification.Mail')
  r = await postConfig({ sounds: { error: 'None' } })
  let j = JSON.parse(r.body)
  assert.equal(j.sounds.error, 'None')
  assert.equal(j.sounds.success, 'Notification.Mail', 'B 的增量不能回滚 A 改的 success')
  // customSounds：A 设 success 路径，B 设 approval 路径，两者共存；空串只删自己的子键
  r = await postConfig({ customSounds: { success: 'C:\\a\\x.wav' } })
  assert.equal(JSON.parse(r.body).customSounds.success, 'C:\\a\\x.wav')
  r = await postConfig({ customSounds: { approval: 'C:\\b\\y.wav' } })
  j = JSON.parse(r.body)
  assert.equal(j.customSounds.approval, 'C:\\b\\y.wav')
  assert.equal(j.customSounds.success, 'C:\\a\\x.wav', 'B 的增量不能清掉 A 的自定义路径')
  r = await postConfig({ customSounds: { success: '' } })
  j = JSON.parse(r.body)
  assert.ok(!('success' in j.customSounds), '空串删除该子键')
  assert.equal(j.customSounds.approval, 'C:\\b\\y.wav', '删 success 不影响 approval')
  const saved = JSON.parse(readFileSync(join(stateDir, 'settings.json'), 'utf8'))
  assert.equal(saved.sounds.success, 'Notification.Mail', '合并结果必须落盘一致')
  assert.equal(saved.sounds.error, 'None')
})

test('P3-7: 自定义音路径无效时响应带 warnings，清空后消失', async () => {
  // 先清掉上一例留下的 approval 路径，得到干净基线
  let r = await postConfig({ customSounds: { approval: '' } })
  let j = JSON.parse(r.body)
  assert.deepEqual(j.warnings, [], '无自定义音时不应有警告')
  r = await postConfig({ customSounds: { success: 'C:\\nope\\x.wav' } })
  j = JSON.parse(r.body)
  assert.ok(Array.isArray(j.warnings) && j.warnings.some((w) => w.includes('任务完成')), '坏路径必须在响应里告警：' + JSON.stringify(j.warnings))
  r = await postConfig({ customSounds: { success: '' } })
  j = JSON.parse(r.body)
  assert.deepEqual(j.warnings, [], '清空后警告消失')
})

test('死角 P2: typesDelta 按种类差量合并，另一实例的关闭不被旧基线复活', async () => {
  // 起点应是全开（前序用例未动 types）；A 关 success，B 关 error，两次差量必须叠加
  let r = await postConfig({ typesDelta: { success: false } })
  let j = JSON.parse(r.body)
  assert.equal(j.typesMode, 'custom')
  assert.deepEqual([...j.types].sort(), ['approval', 'error', 'needs-input'], 'A 关 success')
  r = await postConfig({ typesDelta: { error: false } })
  j = JSON.parse(r.body)
  assert.deepEqual([...j.types].sort(), ['approval', 'needs-input'], 'B 关 error 不能复活 A 关的 success')
  r = await postConfig({ typesDelta: { success: true } })
  j = JSON.parse(r.body)
  assert.deepEqual([...j.types].sort(), ['approval', 'needs-input', 'success'], '重新打开 success 不影响 error 的关闭')
  // 全开归一：四类都在 → all + []
  r = await postConfig({ typesDelta: { error: true } })
  j = JSON.parse(r.body)
  assert.equal(j.typesMode, 'all', '四类全开归一为 all')
  assert.deepEqual(j.types, [])
  // 非布尔值忽略，不许用垃圾值改语义
  r = await postConfig({ typesDelta: { success: 'off' } })
  j = JSON.parse(r.body)
  assert.equal(j.typesMode, 'all', '非布尔差量应被忽略')
})

test('死角 P2: mutedAdd/mutedRemove 差量合并，双实例互不整表覆盖', async () => {
  let r = await postConfig({ mutedAdd: ['session-aaaa1111'] })
  let j = JSON.parse(r.body)
  assert.ok(j.mutedSessions.includes('session-aaaa1111'), 'A 免打扰 X')
  r = await postConfig({ mutedAdd: ['session-bbbb2222'] })
  j = JSON.parse(r.body)
  assert.ok(j.mutedSessions.includes('session-aaaa1111'), 'B 加 Y 不能整表冲掉 A 的 X')
  assert.ok(j.mutedSessions.includes('session-bbbb2222'), 'B 的 Y 在')
  r = await postConfig({ mutedRemove: ['session-aaaa1111'] })
  j = JSON.parse(r.body)
  assert.ok(!j.mutedSessions.includes('session-aaaa1111'), 'A 取消 X')
  assert.ok(j.mutedSessions.includes('session-bbbb2222'), '取消 X 不影响 Y')
  // 清理现场给后续用例
  await postConfig({ mutedRemove: ['session-bbbb2222'] })
})

test('死角 P2: client 只发差量（typesDelta/mutedAdd/saveCustomSounds delta）且查 persisted', async () => {
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(client.includes('changed.typesDelta = delta'), '自动保存必须按种类发差量')
  assert.ok(client.includes('changed.mutedAdd = add'), '自动保存必须按增量发免打扰')
  assert.ok(client.includes('JSON.stringify({ customSounds: delta, baseRev: revRef.current })'), 'saveCustomSounds 只发差量子键（带并发版本号）')
  assert.ok(!client.includes('JSON.stringify({ customSounds: next })'), '整对象发送必须消失')
  assert.ok(client.includes('payload.mutedAdd = add'), 'saveMuted 只发增删差量')
  assert.ok(client.includes("d.persisted === false"), '即时保存必须查写盘结果')
  assert.ok(client.includes('重试保存'), '保存失败必须给手动重试入口')
})

test('F15 并发守卫: baseRev 过期 → 409 且不改设置；带当前 rev 才生效并前进', async () => {
  const handler = routes.get('/api/dsh-notify/config')
  const getRes = await new Promise((done) => {
    const req = new EventEmitter(); req.method = 'GET'; req.headers = {}
    let out = ''
    const res = { statusCode: 200, setHeader() { }, end(chunk) { if (chunk) out += String(chunk); done({ status: this.statusCode, body: out }) } }
    handler(req, res)
  })
  const rev0 = JSON.parse(getRes.body).rev
  assert.equal(typeof rev0, 'number', 'GET 快照必须带 rev')
  // 旧视图（另一处挂载的设置页）拿过期 rev 发差量：必须 409 且不生效
  const stale = await postConfig({ enabled: false, baseRev: rev0 - 1 })
  assert.equal(stale.status, 409, '过期 baseRev 必须被拒')
  assert.equal(JSON.parse(stale.body).conflict, true)
  // 带当前 rev 的同一次写入应成功，并让 rev 前进
  const ok = await postConfig({ enabled: false, baseRev: rev0 })
  assert.equal(ok.status, 200)
  const j = JSON.parse(ok.body)
  assert.equal(j.enabled, false, '带当前 rev 才生效')
  assert.ok(j.rev > rev0, '成功写入后 rev 必须前进')
  // 还原 enabled，避免影响后续用例
  const back = await postConfig({ enabled: true, baseRev: j.rev })
  assert.equal(back.status, 200)
})

test('issue4: clickEnabled 默认开启；POST false 落盘为 false（重启后仍尊重）；再 POST true 恢复', async () => {
  const expectedDefault = process.env.DSH_NOTIFICATION_CLICK !== '0'
  const def = JSON.parse((await postConfig({})).body)
  assert.equal(def.clickEnabled, expectedDefault, '新默认开启（env=0 时除外）')
  const off = JSON.parse((await postConfig({ clickEnabled: false })).body)
  assert.equal(off.clickEnabled, false, '用户显式关闭必须立即生效')
  const saved = JSON.parse(readFileSync(join(stateDir, 'settings.json'), 'utf8'))
  assert.equal(saved.clickEnabled, false, '显式 false 必须落盘，重启加载时仍保持 false')
  const on = JSON.parse((await postConfig({ clickEnabled: true })).body)
  assert.equal(on.clickEnabled, true, '再次开启恢复 true')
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
