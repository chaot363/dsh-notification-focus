// origin: code-fixer | 2026-12-17T20:35:00+08:00 | task-27 F5：/test 探针新鲜度分类（合法 Unknown 采信、失败回退缓存标明 stale/probeCheckedAt/新六语提示）
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EventEmitter } from 'node:events'
import './_test-env.mjs'
import { th } from '../i18n.js'

const here = dirname(fileURLToPath(import.meta.url))
const mod = await import(pathToFileURL(resolve(here, '..', 'index.js')).href)
const delay = (ms) => new Promise((r) => setTimeout(r, ms))

test('F5 isUsableProbeState 纯函数矩阵：只接受无 error/未超时且 setting 为字符串的新探针（合法 Unknown 可用）', () => {
  const usable = mod.isUsableProbeState
  assert.equal(typeof usable, 'function', '必须导出 isUsableProbeState')
  assert.equal(typeof mod.__test.isUsableProbeState, 'function')
  assert.equal(usable(null), false)
  assert.equal(usable(undefined), false)
  assert.equal(usable(true), false)
  assert.equal(usable({}), false, '缺 setting 不可用')
  assert.equal(usable({ setting: 123 }), false, 'setting 非字符串不可用')
  assert.equal(usable({ setting: 'Enabled', error: 'probe-timeout' }), false, '带 error 不可用')
  assert.equal(usable({ setting: 'Unknown', error: 'probe produced no output' }), false, '合成失败态不可用')
  assert.equal(usable({ setting: 'Unknown', timedOut: true }), false, '即使无 error，timedOut=true 也不可用')
  assert.equal(usable({ setting: 'Enabled', error: '' , timedOut: false }), true, 'error 为空串/未超时可采信')
  assert.equal(usable({ setting: 'Enabled' }), true)
  assert.equal(usable({ setting: 'DisabledForUser' }), true, '禁用也是有效新数据')
  assert.equal(usable({ setting: 'Unknown' }), true, '合法 Unknown（无 error、未超时）必须采信')
  assert.equal(usable({ setting: 'Unknown', timedOut: false, error: null }), true)
})

test('F5 真实 /test 路由：无缓存失败→三字段 false/false/null；fresh → 刷新缓存；error/timedOut → 保留旧缓存并附 stale 提示；合法 Unknown → 采信', async () => {
  const routes = new Map()
  const disposers = []
  const ctx = {
    on() { return () => {} },
    effect(fn) { try { const d = fn(); if (typeof d === 'function') disposers.push(d) } catch { /* ignore */ } return () => {} },
    logger: { warn() {}, error() {}, info() {}, debug() {} },
    webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => {} } },
    connection: { requestRejection: () => undefined },
    waterfall: async (n, p, next) => (next ? next() : []),
    inject() {},
  }
  let probeResult = null
  mod.apply(ctx, { probeNotificationState: async () => probeResult })
  const call = (path, method) => new Promise((resolveOut, rejectOut) => {
    const handler = routes.get(path)
    assert.ok(handler, '路由未注册: ' + path)
    try {
      let status = 200
      const req = new EventEmitter()
      req.method = method
      req.headers = {}
      const res = {
        get statusCode() { return status },
        set statusCode(v) { status = v },
        setHeader() {},
        end(body) { resolveOut({ status, json: body ? JSON.parse(body) : null }) },
      }
      const ret = handler(req, res)
      if (ret && typeof ret.then === 'function') ret.catch(rejectOut)
      req.emit('data', Buffer.from(''))
      req.emit('end')
    } catch (e) { rejectOut(e) }
  })

  try {
    // 等启动期合成自检落完，再清空探针缓存，保证「无缓存」场景确定（测试钩子等启动链，不靠 sleep）。
    await mod.__test.waitForStartupForTest()
    mod.__test.resetProbeStateForTest()
    const noteUnavailable = th('zh', 'host.test.noteProbeUnavailable')
    const noteNoToast = th('zh', 'host.test.noteNoToast')
    const noteStale = th('zh', 'host.test.noteProbeStale')
    assert.match(noteStale, /本次未能重新读取通知状态/)

    // ① 无缓存 + 探针失败（error/timedOut）：不出 ok，回执三字段为 false/false/null。
    probeResult = { aumid: 'x', shortcut: null, setting: 'Unknown', protocolOk: false, timedOut: true, error: 'probe-timeout' }
    let r = await call('/api/dsh-notify/test', 'POST')
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, false)
    assert.equal(r.json.delivered, false)
    assert.equal(r.json.note, noteUnavailable)
    assert.equal(r.json.check, null)
    assert.equal(r.json.probeFresh, false)
    assert.equal(r.json.probeStale, false)
    assert.equal(r.json.probeCheckedAt, null)
    assert.ok(!r.json.note.includes(noteStale), '无缓存不算 stale，不追加缓存提示')

    // ② 新探针可用（Enabled）：probeFresh=true，刷新 selfState/selfCheckAt，check.checkedAt 同步更新。
    const t0 = Date.now()
    probeResult = { aumid: 'x', shortcut: 'C:\\Start Menu\\DSH.lnk', setting: 'Enabled', protocolOk: true }
    r = await call('/api/dsh-notify/test', 'POST')
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.equal(r.json.delivered, false)
    assert.equal(r.json.note, noteNoToast)
    assert.equal(r.json.probeFresh, true)
    assert.equal(r.json.probeStale, false)
    assert.equal(typeof r.json.probeCheckedAt, 'number')
    assert.ok(r.json.probeCheckedAt >= t0 && r.json.probeCheckedAt <= Date.now())
    assert.equal(r.json.check.checkedAt, r.json.probeCheckedAt, 'fresh 时 check.checkedAt 必须等于 probeCheckedAt')
    assert.equal(r.json.check.setting, 'Enabled')
    const freshAt = r.json.probeCheckedAt

    // ③ 新探针不可用（error + timedOut）但有缓存：仍按旧缓存尝试（NO_TOAST 分支回执 ok:true），
    //    不覆盖旧 setting、不更新 selfCheckAt，回执标 stale + 旧时间戳，note 末尾追加新提示。
    await delay(20)
    probeResult = { aumid: 'x', shortcut: null, setting: 'Unknown', protocolOk: false, timedOut: true, error: 'probe-timeout' }
    r = await call('/api/dsh-notify/test', 'POST')
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.equal(r.json.probeFresh, false)
    assert.equal(r.json.probeStale, true)
    assert.equal(r.json.probeCheckedAt, freshAt, 'stale 时 probeCheckedAt 必须是上次成功探针时间')
    assert.equal(r.json.check.checkedAt, freshAt, 'stale 时不得更新 selfCheckAt')
    assert.equal(r.json.check.setting, 'Enabled', '失败探针不能覆盖旧 setting')
    assert.equal(r.json.setting, 'Enabled')
    assert.equal(r.json.note, noteNoToast + '；' + noteStale, 'stale 提示应统一追加在分支 note 末尾并去掉重复标点')

    // ④ timedOut=true 但无 error 也不能当新数据（旧实现只检查 error 会误采信/或错误回退）。
    await delay(20)
    probeResult = { aumid: 'x', shortcut: null, setting: 'Unknown', protocolOk: false, timedOut: true }
    r = await call('/api/dsh-notify/test', 'POST')
    assert.equal(r.json.probeFresh, false)
    assert.equal(r.json.probeStale, true)
    assert.equal(r.json.probeCheckedAt, freshAt)
    assert.equal(r.json.check.setting, 'Enabled')
    assert.equal(r.json.note, noteNoToast + '；' + noteStale)

    // ⑤ 合法 Unknown（无 error、未超时）：是新可用探针，必须采信为缓存并刷新 checkedAt；不追加 stale。
    await delay(20)
    probeResult = { aumid: 'x', shortcut: 'C:\\Start Menu\\DSH.lnk', setting: 'Unknown', protocolOk: true }
    r = await call('/api/dsh-notify/test', 'POST')
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.equal(r.json.probeFresh, true, '合法 Unknown 必须被采信')
    assert.equal(r.json.probeStale, false)
    assert.ok(r.json.probeCheckedAt > freshAt, '合法 Unknown 必须刷新 selfCheckAt')
    assert.equal(r.json.check.checkedAt, r.json.probeCheckedAt)
    assert.equal(r.json.check.setting, 'Unknown')
    assert.equal(r.json.setting, 'Unknown')
    assert.equal(r.json.note, noteNoToast, 'fresh 不再追加 stale 提示')
    assert.ok(!r.json.note.includes(noteStale))
  } finally {
    for (const d of disposers.splice(0)) { try { d() } catch { /* ignore */ } }
  }
})
