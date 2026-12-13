// origin: tests-gap-b4/deepseek-v4.1-flash | 2026-12-12T23:05:00+08:00 | D10：runPsFile 输出上限行为测试（源码抽取 + 假 spawn 注入）
//
// 背景：runPsFile（index.js）不导出，既有测试 selfcheck.test.mjs 只做源码串断言，
// 没有验证"输出超过 cap 时到底会怎样"。本文件沿用 banner.test.mjs 的抽取手法：
// 从 index.js 抠出 runPsFile 函数体，用 new Function 注入 spawn / decodeBytes /
// POWERSHELL_EXE / psEnv 四个自由变量，其余实现原样执行，再用 EventEmitter 假子进程
// 真跑数据流。可测边界：覆盖 buffer 截流、decode 后按字符截断、超时、spawn 异常；
// 不覆盖真实 PowerShell 编码/启动（那属于真机验证）。
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeBytes } from '../bytes-decode.js'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')

// 按大括号配平抠函数体；runPsFile 的函数体只有注释与普通字符串，不含模板串，配平安全。
function extractFn(name) {
  const start = src.indexOf('function ' + name + '(')
  assert.ok(start >= 0, 'index.js 里找不到函数：' + name)
  let i = src.indexOf('{', start)
  let depth = 0
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++
    else if (src[j] === '}') {
      depth--
      if (depth === 0) return src.slice(start, j + 1)
    }
  }
  throw new Error('unbalanced braces for ' + name)
}

const RUN_PS_FILE_SRC = extractFn('runPsFile')
// 生产常量：999 字符/输出上限与 4N+4 字节截流策略。断言只依赖行为，不复制实现。
const OUT_MAX_CHARS = 65536
const ERR_MAX_CHARS = 8192

// psEnv 用透传桩：本文件只测 IO 上限行为；环境清理有 __test.psEnv 的独立覆盖。
const factory = new Function(
  'spawn', 'decodeBytes', 'POWERSHELL_EXE', 'psEnv',
  RUN_PS_FILE_SRC + '\nreturn runPsFile',
)

function makeRunner(spawnImpl) {
  const calls = { spawns: [], kills: 0 }
  let child = null
  const spawn = spawnImpl || ((exe, argv, opts) => {
    child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => { calls.kills++ }
    calls.spawns.push({ exe, argv, opts })
    return child
  })
  const runPsFile = factory(spawn, decodeBytes, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', (e) => ({ ...e }))
  return { runPsFile, calls, last: () => child }
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms))

test('小输出：原样返回 { code, out, err }，返回形状与生产语义一致', async () => {
  const { runPsFile, calls, last } = makeRunner()
  const p = runPsFile('C:\\scripts\\probe.ps1', ['-Aumid', 'demo'])
  const child = last()
  assert.ok(child, '必须真的 spawn 子进程')
  // 与真实调用一致：powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <file> <args>
  assert.equal(calls.spawns[0].argv[0], '-NoProfile')
  assert.equal(calls.spawns[0].argv[calls.spawns[0].argv.indexOf('-File') + 1], 'C:\\scripts\\probe.ps1')
  assert.deepEqual(calls.spawns[0].argv.slice(-2), ['-Aumid', 'demo'], '附加参数必须原样透传')
  assert.equal(calls.spawns[0].opts.windowsHide, true, '子进程必须隐藏窗口')
  child.stdout.emit('data', Buffer.from('hello '))
  child.stdout.emit('data', Buffer.from('world'))
  child.stderr.emit('data', Buffer.from('warn'))
  child.emit('close', 0)
  const r = await p
  assert.deepEqual(r, { code: 0, out: 'hello world', err: 'warn' })
  assert.deepEqual(Object.keys(r).sort(), ['code', 'err', 'out'], '调用方只依赖这三个键')
})

test('stdout 超过 262148B 上限：只保留前 65536 字符，不杀子进程、不崩，正常返回退出码', async () => {
  const { runPsFile, calls, last } = makeRunner()
  const p = runPsFile('x.ps1')
  const child = last()
  child.stdout.emit('data', Buffer.alloc(300000, 0x41)) // 'A' × 300000，超过 4N+4
  child.stdout.emit('data', Buffer.from('TAIL')) // 超限后的 chunk 必须被丢掉
  child.stderr.emit('data', Buffer.from('E'.repeat(10000))) // stderr 上限 8192 字符
  assert.equal(calls.kills, 0, '超限只截流不中断：不能杀子进程（否则管道写满）')
  assert.equal(child.stdout.listenerCount('data'), 1, '超限后仍保留 data 监听继续 drain')
  child.emit('close', 0)
  const r = await p
  assert.equal(r.code, 0, '超限不是错误：退出码如实返回')
  assert.equal(r.out.length, OUT_MAX_CHARS, 'stdout 按字符截到 65536')
  assert.equal(r.out, 'A'.repeat(OUT_MAX_CHARS), '保留的是**前** 65536 个字符')
  assert.equal(r.err.length, ERR_MAX_CHARS, 'stderr 按字符截到 8192')
  assert.equal(r.err, 'E'.repeat(ERR_MAX_CHARS))
})

test('多字节输出：先 decode 再按字符截断（65536 个汉字不被按字节腰斩）', async () => {
  const { runPsFile, last } = makeRunner()
  const p = runPsFile('x.ps1')
  const child = last()
  // 210000 字节 < 4N+4，不会触发缓冲截流；字符数 70000 > 65536，只能靠 decode 后 slice 截。
  child.stdout.emit('data', Buffer.from('中'.repeat(70000)))
  child.emit('close', 0)
  const r = await p
  assert.equal(r.out.length, OUT_MAX_CHARS, '上限是字符数')
  assert.equal(r.out, '中'.repeat(OUT_MAX_CHARS), '截断后仍是完整汉字')
  assert.ok(!r.out.includes('\uFFFD'), '不能留下替换符')
})

test('多字节字符跨 chunk 边界：先累积 Buffer 再一次性解码，不被劈成替换符', async () => {
  const { runPsFile, last } = makeRunner()
  const p = runPsFile('x.ps1')
  const child = last()
  const bytes = Buffer.from('中'.repeat(5)) // 15 字节，每个汉字 3 字节
  child.stdout.emit('data', bytes.subarray(0, 2)) // 第一个汉字只到 2/3
  child.stdout.emit('data', bytes.subarray(2)) // 剩余字节在下一个 chunk
  child.emit('close', 0)
  const r = await p
  assert.equal(r.out, '中中中中中', '跨 chunk 的汉字必须完整还原')
  assert.ok(!r.out.includes('\uFFFD'))
})

test('超时：杀进程、code=null、err 末尾带 (timeout)，已收到的输出保留', async () => {
  const { runPsFile, calls, last } = makeRunner()
  const p = runPsFile('x.ps1', [], 25)
  const child = last()
  child.stdout.emit('data', Buffer.from('partial'))
  const r = await p
  assert.equal(r.code, null, '超时不是正常退出，code 必须是 null')
  assert.equal(r.out, 'partial', '超时前收到的输出不能丢')
  assert.ok(r.err.endsWith('(timeout)'), 'err 必须写明超时，便于排障')
  assert.equal(calls.kills, 1, '超时必须 kill 子进程，不能把 Host 挂住')
})

test('spawn 抛错（安全软件/AppLocker）：不抛异常，返回 code=-1 且 err 带原因', async () => {
  const { runPsFile } = makeRunner(() => { throw new Error('blocked by AppLocker') })
  const r = await runPsFile('x.ps1')
  assert.deepEqual(Object.keys(r).sort(), ['code', 'err', 'out'], '异常路径也保持三键形状')
  assert.equal(r.code, -1)
  assert.equal(r.out, '')
  assert.match(r.err, /AppLocker/, '真实原因要透传，界面才能提示')
})

test('子进程 error 事件（如 EPIPE）：code=-1，err 追加原因，已收输出保留', async () => {
  const { runPsFile, last } = makeRunner()
  const p = runPsFile('x.ps1')
  const child = last()
  child.stdout.emit('data', Buffer.from('pre'))
  child.emit('error', new Error('EPIPE'))
  const r = await p
  assert.equal(r.code, -1)
  assert.equal(r.out, 'pre')
  assert.ok(r.err.includes('EPIPE'), 'error 事件原因必须写进 err')
})

test('结算只发生一次：timeout 后再来 close 事件不会二次 resolve/二次杀进程', async () => {
  const { runPsFile, calls, last } = makeRunner()
  const p = runPsFile('x.ps1', [], 20)
  const child = last()
  const r = await p
  assert.equal(r.code, null)
  child.emit('close', 0) // 迟到的 close：done 守卫必须丢掉
  assert.equal(calls.kills, 1, 'kill 只应发生一次')
  await delay(10) // 给潜在的二段结算留出时间；此刻没有 reject 即通过
})
