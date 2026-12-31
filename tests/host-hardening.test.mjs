// origin: subq/savant-1.4 | 2026-12-23T00:00:00+08:00 | Host 核心加固横切单测：最小环境白名单 / 请求体读取 / 有界并发 / 命令预览脱敏
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import './_test-env.mjs'

const mod = await import('../index.js')
const { psEnv, readJsonBody, createLimiter, commandPreview } = mod.__test

test('psEnv: 最小白名单，不透传宿主凭据（API Key/Token）', () => {
  const saved = {}
  const set = (k, v) => { saved[k] = process.env[k]; process.env[k] = v }
  set('OPENAI_API_KEY', 'sk-secret')
  set('ANTHROPIC_API_KEY', 'sk-ant-secret')
  set('GITHUB_TOKEN', 'ghp_secret')
  set('MY_RANDOM_VAR', 'x')
  set('LIB', 'E:\\VC98\\lib')
  set('include', 'E:\\VC98\\include') // 大小写混合的编译器变量也要剥
  // Linux/macOS 环境默认没有 SystemRoot，补一个大小写混合的键同时验证跨平台与大小写无关白名单复制
  if (!Object.keys(process.env).some((k) => k.toUpperCase() === 'SYSTEMROOT')) {
    set('systemroot', 'C:\\Windows')
  }
  try {
    const env = psEnv({ DSH_TOAST_TITLE: 'x', PATH: 'C:\\custom' })
    for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GITHUB_TOKEN', 'MY_RANDOM_VAR']) {
      assert.equal(env[k], undefined, k + ' 不得透传给子进程')
    }
    assert.equal(env.LIB, undefined)
    assert.equal(env.include, undefined, '编译器变量按大小写无关剥离')
    assert.equal(env.DSH_TOAST_TITLE, 'x', 'extra 保留')
    assert.equal(env.PATH || env.Path || env.path, 'C:\\custom', 'extra 覆盖系统值')
    assert.ok(Object.keys(env).some((k) => k.toUpperCase() === 'SYSTEMROOT'), '系统变量按大小写无关复制')
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
})

test('psEnv: 白名单内的 DSH_* 测试变量保留', () => {
  const saved = process.env.DSH_NOTIFICATION_STATE_DIR
  process.env.DSH_NOTIFICATION_STATE_DIR = 'D:\\state'
  try {
    assert.equal(psEnv().DSH_NOTIFICATION_STATE_DIR, 'D:\\state')
  } finally {
    if (saved === undefined) delete process.env.DSH_NOTIFICATION_STATE_DIR
    else process.env.DSH_NOTIFICATION_STATE_DIR = saved
  }
})

test('readJsonBody: 多字节 UTF-8 跨 chunk 不劈字符', async () => {
  const req = new EventEmitter()
  const p = readJsonBody(req, 64)
  const text = '{"msg":"' + '中'.repeat(10) + '"}'
  const buf = Buffer.from(text, 'utf8')
  req.emit('data', buf.subarray(0, 5)) // 故意劈在汉字中间
  req.emit('data', buf.subarray(5))
  req.emit('end')
  const r = await p
  assert.equal(r.ok, true)
  assert.equal(r.text, text, '跨 chunk 的多字节字符必须完整还原')
})

test('readJsonBody: 按字节计上限，超限回 tooLarge 但不 destroy（否则 413 发不出去），后续 chunk 继续 drain', async () => {
  const req = new EventEmitter()
  let destroyed = false
  req.destroy = () => { destroyed = true }
  const p = readJsonBody(req, 10)
  req.emit('data', Buffer.from('中中中中', 'utf8')) // 4 个字符，但 UTF-8 是 12 字节 > 10
  const r = await p
  assert.equal(r.ok, false)
  assert.equal(r.tooLarge, true)
  assert.equal(destroyed, false, '不能 destroy：会复位 socket 让 413 写不出去')
  // 超限后的 chunk 继续被消费（不缓存、不抛），请求能正常走完
  req.emit('data', Buffer.from('more'))
  req.emit('end')
})

test('readJsonBody: 恰好等于上限可通过；空体安全', async () => {
  const exact = new EventEmitter()
  const p1 = readJsonBody(exact, 4)
  exact.emit('data', Buffer.from('abcd'))
  exact.emit('end')
  assert.equal((await p1).ok, true)
  const empty = new EventEmitter()
  const p2 = readJsonBody(empty, 4)
  empty.emit('end')
  const r = await p2
  assert.deepEqual([r.ok, r.text], [true, ''])
})

test('createLimiter: 上限内有界并发，释放后按队列 FIFO 补齐', async () => {
  const limiter = createLimiter(2)
  const started = []
  const deferred = []
  const task = (id) => () => new Promise((resolve) => {
    started.push(id)
    deferred.push(() => { resolve(id) })
  })
  const a = limiter.run(task('a'))
  const b = limiter.run(task('b'))
  const c = limiter.run(task('c'))
  await new Promise((r) => setImmediate(r)) // 任务在微任务里启动
  assert.deepEqual(started, ['a', 'b'], '上限 2：第三个必须排队')
  assert.equal(limiter.pending, 1)
  deferred.shift()()
  await a
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(started, ['a', 'b', 'c'])
  deferred.shift()(); deferred.shift()()
  assert.deepEqual(await Promise.all([b, c]), ['b', 'c'])
  assert.equal(limiter.running, 0)
})

test('createLimiter: 任务抛错不阻塞队列；clear 结算排队项并保留正在跑的任务', async () => {
  const limiter = createLimiter(1)
  await assert.rejects(limiter.run(async () => { throw new Error('boom') }), /boom/)
  const ran = []
  let release
  const runningTask = limiter.run(() => new Promise((resolve) => { release = resolve }))
  const dropped = limiter.run(async () => { ran.push('dropped') })
  assert.equal(limiter.pending, 1, '第二个任务必须真的在排队')
  limiter.clear()
  assert.equal(limiter.pending, 0)
  // clear() 必须把排队中的 Promise 结算成约定结果，不能让它永久挂起（卸载/热重载会泄漏等待者）。
  let timer
  const settled = await Promise.race([
    dropped.then((value) => ({ settled: true, value })),
    new Promise((r) => { timer = setTimeout(() => r({ settled: false }), 2000) }),
  ])
  clearTimeout(timer)
  assert.equal(settled.settled, true, 'clear 后排队 Promise 必须及时 settle，不能永久挂起')
  assert.deepEqual(settled.value, { ok: false, code: null, aborted: true }, '结算结果必须是约定的 aborted 形状')
  assert.deepEqual(ran, [], '被 clear 的排队任务不得再开始')
  release('done')
  assert.equal(await runningTask, 'done', '正在跑的任务不受 clear 影响')
  assert.equal(await limiter.run(async () => 'next'), 'next', 'clear 后队列仍可继续使用')
})

test('runToastScript: stderr 先累积 Buffer 再一次性 decode（与 runPsFile 对齐）', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const start = src.indexOf('async function runToastScript')
  const end = src.indexOf('async function deliver(', start)
  assert.ok(start > 0 && end > start, '找不到 runToastScript 函数体')
  const body = src.slice(start, end)
  assert.ok(body.includes('stderrChunks.push('), '必须累积原始 Buffer')
  assert.ok(body.includes('Buffer.concat(stderrChunks)'), '进程结束后一次 concat')
  assert.ok(!body.includes('decodeBytes(d)'), '不得按 chunk 单独 decode（跨 chunk 多字节字符会被劈开）')
})

test('commandPreview: 按码点截断 80，不切开代理对', () => {
  assert.equal(commandPreview(JSON.stringify({ command: 'x'.repeat(200) })).length, 80)
  const astral = commandPreview(JSON.stringify({ command: '𠀀'.repeat(100) }))
  assert.equal(Array.from(astral).length, 80, '按码点截断')
  assert.equal(astral, '𠀀'.repeat(80), '保留完整的补充平面字符')
})

test('commandPreview: 常见密钥形态脱敏', () => {
  assert.ok(!commandPreview(JSON.stringify({ command: 'curl --token=SECRET123 https://x' })).includes('SECRET123'))
  assert.ok(!commandPreview(JSON.stringify({ command: 'curl -H "Authorization: Bearer abcdef123456"' })).includes('abcdef123456'))
  assert.ok(!commandPreview(JSON.stringify({ command: 'git push https://ghp_ABCDEF123456@github.com/x/y' })).includes('ghp_ABCDEF123456'))
  assert.ok(!commandPreview(JSON.stringify({ command: 'npm publish --//registry.npmjs.org/:_authToken=npm_ABCDEF123456' })).includes('npm_ABCDEF123456'))
  assert.ok(!commandPreview(JSON.stringify({ command: 'mysql --password=hunter2' })).includes('hunter2'))
  assert.ok(!commandPreview(JSON.stringify({ command: 'tool --api-key=abcd1234efgh' })).includes('abcd1234efgh'))
  // 正常命令不受影响
  assert.equal(commandPreview(JSON.stringify({ command: 'npm run test' })), 'npm run test')
})

test('9 条 POST 路由统一用 readJsonBody，不再手写字符串拼接', () => {
  const src = ['../index.js', '../routes.js', '../routes/presence.js', '../routes/config.js', '../routes/health.js', '../routes/media.js', '../routes/history.js']
    .map((p) => readFileSync(new URL(p, import.meta.url), 'utf8'))
    .join('\n')
  const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
  const uses = code.match(/(?:h\.)?readJsonBody\(req, /g) || []
  assert.ok(uses.length >= 9, '至少 9 条 POST 路由使用公共读取器，实际 ' + uses.length)
  assert.ok(!/raw \+= (chunk|c)/.test(code), '不得再 raw += chunk（按 UTF-16 计长且会劈多字节字符）')
  assert.ok(!/buf \+= c/.test(code), 'repair 路由也不得手写读取器')
})

test('rememberToolArgs: 同键新参数超 64KB 时删旧记录并置 tombstone', () => {
  const key = mod.__test.toolArgsKey('s-big', 'call-big')
  mod.__test.rememberToolArgs('call-big', JSON.stringify({ command: 'echo small' }), 's-big', 'direct', 'Bash')
  const toolArgs = mod.__test.toolArgs
  assert.ok(toolArgs.has(key), '前置：小参数已落账')
  mod.__test.rememberToolArgs('call-big', JSON.stringify({ command: 'x'.repeat(70000) }), 's-big', 'direct', 'Bash')
  assert.equal(toolArgs.has(key), false, '超限的新参数与旧记录冲突：旧参数不能再被当成本次调用的参数')
  assert.ok(mod.__test.toolArgsTombstones.has(key), '必须置 tombstone')
  // tombstone 期内拒写
  mod.__test.rememberToolArgs('call-big', JSON.stringify({ command: 'echo again' }), 's-big', 'direct', 'Bash')
  assert.equal(toolArgs.has(key), false, 'tombstone 期内不得写回')
})

test('Host 加固接线守卫：生命周期 epoch / 历史结果补录 / 动作临时文件清理 / 懒签发令牌', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8') + '\n' +
    readFileSync(new URL('../delivery.js', import.meta.url), 'utf8') + '\n' +
    readFileSync(new URL('../approval-flow.js', import.meta.url), 'utf8')
  assert.ok(src.includes('function lifecycleStale(epoch)'), 'epoch 守卫必须存在')
  const staleChecks = src.match(/lifecycleStale\(epoch\)/g) || []
  assert.ok(staleChecks.length >= 6, '自检/首装的关键 await 后都要检查，实际 ' + staleChecks.length)
  assert.ok(src.includes('historyStore.updateResult('), '投递后要补录真实结果')
  assert.ok(src.includes('staleActionTmp'), '启动时清理动作临时文件')
  const iMuteGate = src.indexOf('approval toast skipped: muted session')
  const iBuild = src.indexOf('buildApprovalToast(liveKey)')
  assert.ok(iMuteGate > 0 && iBuild > iMuteGate, '先确认不被静音/类型拦截再签发审批令牌')
})
