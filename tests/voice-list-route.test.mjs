// origin: code-fixer | 2026-12-17T20:40:00+08:00 | task-27 F12c：语音枚举结果分类 + 真实 /voices 路由错误形状/回退语义/缓存 + 降级诊断源码守卫
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EventEmitter } from 'node:events'
import './_test-env.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const INDEX_PATH = resolve(here, '..', 'index.js')
const mod = await import(pathToFileURL(INDEX_PATH).href)
const { summarizeVoiceListResult, __test } = mod

test('F12c summarizeVoiceListResult 纯函数矩阵：ok=code0&&!timedOut&&!signal；空结果 degraded；error=timeout/exit-N/empty', () => {
  assert.deepEqual(
    summarizeVoiceListResult({ lines: ['Microsoft Huihui'], code: 0, timedOut: false, signal: null }),
    { ok: true, degraded: false, error: null },
  )
  assert.deepEqual(
    summarizeVoiceListResult({ lines: [], code: 0, timedOut: false, signal: null }),
    { ok: true, degraded: true, error: 'empty' },
    '退出码 0 但空列表也视为 degraded（仍 fail-open）',
  )
  assert.deepEqual(
    summarizeVoiceListResult({ lines: [], code: null, timedOut: true, signal: 'SIGTERM' }),
    { ok: false, degraded: true, error: 'timeout' },
    '超时优先归类 timeout',
  )
  assert.deepEqual(
    summarizeVoiceListResult({ lines: ['Microsoft Huihui|zh-CN'], code: null, timedOut: true, signal: null }),
    { ok: false, degraded: true, error: 'timeout' },
    '即使已有部分输出，超时仍不算 ok',
  )
  assert.deepEqual(
    summarizeVoiceListResult({ lines: [], code: 1, timedOut: false, signal: null }),
    { ok: false, degraded: true, error: 'exit-1' },
    '非 0 退出码归 exit-N',
  )
  assert.deepEqual(
    summarizeVoiceListResult({ lines: [], code: 0, timedOut: false, signal: 'SIGTERM' }),
    { ok: false, degraded: true, error: 'exit-0' },
    '被信号终止不能算 ok',
  )
  assert.deepEqual(
    summarizeVoiceListResult({ lines: [], code: null, timedOut: false, signal: null }),
    { ok: false, degraded: true, error: 'exit-null' },
    'spawn 失败无退出码归 exit-null',
  )
  assert.deepEqual(
    summarizeVoiceListResult(null),
    { ok: false, degraded: true, error: 'exit-null' },
    '空结果对象 fail-closed 分类（仍由调用方 fail-open 返回空列表）',
  )
})

test('F12c /voices 路由行为：正常列表无 error 且缓存；退化/空/退出码非 0 仍 200 并带 error；culture 失败但名称回退成功仍返回可用列表', async () => {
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
  const calls = []
  const queue = []
  mod.apply(ctx, { runSpeakList: async (arg) => { calls.push(arg); return queue.shift() } })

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
  const getVoices = () => call('/api/dsh-notify/voices', 'GET')
  const ok = (lines) => ({ lines, ok: true, code: 0, timedOut: false, signal: null, error: null })
  const timeout = { lines: [], ok: false, code: null, timedOut: true, signal: 'SIGTERM', error: null }

  try {
    // ① 正常路径：-ListCulture 成功带 culture → 列表与 voicesMeta 返回；二次请求走缓存不重复枚举。
    __test.resetVoiceCacheForTest(); calls.length = 0
    queue.push(ok(['Microsoft Huihui|zh-CN', 'Microsoft David|en-US']))
    const expectedOkPayload = {
      voices: ['Microsoft Huihui', 'Microsoft David'],
      voicesMeta: [
        { name: 'Microsoft Huihui', lang: 'zh-CN' },
        { name: 'Microsoft David', lang: 'en-US' },
      ],
    }
    let r = await getVoices()
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, expectedOkPayload, '正常路径应返回 voices 与 voicesMeta 且不应带 error')
    assert.deepEqual(calls, ['-ListCulture'])
    r = await getVoices()
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, expectedOkPayload)
    assert.deepEqual(calls, ['-ListCulture'], 'TTL 缓存命中不得重复 spawn')

    // ② 超时且回退 -List 也超时：仍 200，voices=[] + error=timeout；缓存后继续返回同 error。
    __test.resetVoiceCacheForTest(); calls.length = 0
    queue.push(timeout, timeout)
    r = await getVoices()
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, { voices: [], error: 'timeout' })
    assert.deepEqual(calls, ['-ListCulture', '-List'], 'culture 失败保持回退 -List 语义')
    r = await getVoices()
    assert.deepEqual(r.json, { voices: [], error: 'timeout' }, '缓存空结果仍需保留 error 供界面提示')
    assert.deepEqual(calls, ['-ListCulture', '-List'], '缓存命中不重复枚举')

    // ③ 非 0 退出码（回退也失败）：error=exit-1。
    __test.resetVoiceCacheForTest(); calls.length = 0
    queue.push({ lines: [], ok: false, code: 1, timedOut: false, signal: null, error: null }, { lines: [], ok: false, code: 1, timedOut: false, signal: null, error: null })
    r = await getVoices()
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, { voices: [], error: 'exit-1' })

    // ④ 退出码 0 但空列表：degraded=empty。
    __test.resetVoiceCacheForTest(); calls.length = 0
    queue.push(ok([]), ok([]))
    r = await getVoices()
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, { voices: [], error: 'empty' })
    assert.deepEqual(calls, ['-ListCulture', '-List'])

    // ⑤ -ListCulture 失败但 -List 成功给出纯名列表：保持 fail-open 回退，下拉有可用名称且不误报读取失败。
    __test.resetVoiceCacheForTest(); calls.length = 0
    queue.push(timeout, ok(['Microsoft Huihui', 'Microsoft David']))
    r = await getVoices()
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, { voices: ['Microsoft Huihui', 'Microsoft David'] }, '回退 -List 成功时不应带 error')
    assert.deepEqual(calls, ['-ListCulture', '-List'])
    // 文化信息缺失的回退缓存仍供 TTS 门控 fail-open（不做失败拦截）
    const installed = await __test.listInstalledVoicesWithCulture()
    assert.deepEqual(installed, [{ name: 'Microsoft Huihui', culture: '' }, { name: 'Microsoft David', culture: '' }])
  } finally {
    for (const d of disposers.splice(0)) { try { d() } catch { /* ignore */ } }
  }
})

test('F12c 诊断/日志源码守卫：close degraded 写 actionDiag voice list（code/timedOut/signal/lines 元数据），不给 /voices 吞错', () => {
  const src = readFileSync(INDEX_PATH, 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes("actionDiag('voice list degraded: ' + scriptArg + ' code='"), 'degraded 必须写 actionDiag')
  assert.ok(src.includes("' timedOut=' + (result.timedOut === true) + ' signal=' + (result.signal || 'null') + ' lines=' + result.lines.length"), '诊断必须含退出码/超时/信号/行数元数据')
  assert.ok(src.includes("child.on('close', (code, signal) => {"), 'close 回调必须接收 code/signal')
  assert.ok(src.includes('logDegraded(result)'), 'close 必须对 degraded 结果记诊断')
  const routesSrc = ['routes.js', 'routes/media.js']
    .map((f) => readFileSync(resolve(here, '..', f), 'utf8').replace(/\r\n/g, '\n'))
    .join('\n')
  assert.ok(routesSrc.includes('if (h.lastVoiceListError) payload.error = h.lastVoiceListError'), '/voices 必须把枚举 error 透出到响应')
  assert.ok(src.includes('const cultureResult = await runSpeakList(\'-ListCulture\')'), '文化列表仍走 -ListCulture')
  assert.ok(src.includes('const fallbackResult = await listVoices()'), '失败仍回退 -List')
})
