// origin: b5-fix/deepseek-v4.1-flash | 2026-12-13T00:20:00+08:00 | B5 系统免打扰门控：JSON 行解析 / 音频门控矩阵 / 监视器生命周期（假 spawn + 假定时器）/ 真机 -Once 与 -Watch 探针
//
// 覆盖四层：
//   1. parseDndLine：合法/非法/超长/未知态规范化；
//   2. isDndGated：设置关 / 未知 / 审批 / 其他类型的完整矩阵（fail-open 是核心）；
//   3. createDndWatcher：正常行→onState、垃圾行→忽略、退出→unknown+重启、连续失败后停、stop 后无定时器泄漏；
//   4. 真 spawn PowerShell 5.1 跑 dnd-state.ps1（-Once 单行 JSON；-Watch 首行 + 父进程消失自退）。
// 机器当前 DND 开关状态不作为硬断言（实测记录），只校验形状与类型。
process.env.DSH_NOTIFICATION_NO_TOAST = '1'

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve, join } from 'node:path'

import {
  parseDndLine, isDndGated, createDndWatcher, DND_UNKNOWN_STATE,
  getParentStartTimeUtcTicks, warmParentStartTimeUtcTicks, readOwnProcessStartTicksFromOs,
} from '../system-dnd.js'
import { validateState, mergeDefaults, DEFAULT_STATE } from '../state-store.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const scriptPath = resolve(root, 'dnd-state.ps1')

// ── 1. parseDndLine ───────────────────────────────────────────────────────────
test('parseDndLine: 合法 wnf 行 → 规范化完整对象（多余字段丢弃）', () => {
  const line = JSON.stringify({
    ok: true, source: 'wnf', active: true, level: 1,
    profile: null, error: null, at: 1797091182346, extra: 'ignored',
  })
  assert.deepEqual(parseDndLine(line), {
    ok: true, active: true, level: 1, profile: null, source: 'wnf', at: 1797091182346, error: null,
  })
})

test('parseDndLine: 合法 com 行（带 profile）与首尾空白/CRLF 都接受', () => {
  const line = '\r\n' + JSON.stringify({
    ok: true, source: 'com', active: true, level: 1,
    profile: 'Microsoft.QuietHoursProfile.PriorityOnly', error: null, at: 1797091182346,
  }) + '\r\n'
  const parsed = parseDndLine(line)
  assert.equal(parsed.source, 'com')
  assert.equal(parsed.profile, 'Microsoft.QuietHoursProfile.PriorityOnly')
  assert.equal(parsed.active, true)
})

test('parseDndLine: ok:false → unknown 形状（active/level/profile 一律 null）', () => {
  const parsed = parseDndLine(JSON.stringify({
    ok: false, source: 'none', active: null, level: null, profile: null,
    error: 'probe failed: wnf 0xC0000022; com 0x80040154', at: 1797091182346,
  }))
  assert.deepEqual(parsed, {
    ok: false, active: null, level: null, profile: null, source: 'none',
    at: 1797091182346, error: 'probe failed: wnf 0xC0000022; com 0x80040154',
  })
})

test('parseDndLine: at 规范化（小数取整/缺失归 0）；error 非字符串归 null', () => {
  const noAt = parseDndLine(JSON.stringify({ ok: true, source: 'wnf', active: false, level: 0, profile: null }))
  assert.equal(noAt.at, 0)
  const fractional = parseDndLine(JSON.stringify({ ok: true, source: 'wnf', active: false, level: 0, profile: null, at: 1797091182346.9 }))
  assert.equal(fractional.at, 1797091182346)
  const badError = parseDndLine(JSON.stringify({ ok: false, error: 42, at: 1 }))
  assert.equal(badError.error, null)
})

test('parseDndLine: 非法输入一律 null（类型/JSON/形状/枚举/超长）', () => {
  const badLines = [
    undefined, null, 42, {}, [], '',
    '   ',
    'not json',
    '{bad json',
    '[]',
    'null',
    '"ok"',
    JSON.stringify({ ok: 'yes', source: 'wnf', active: true, level: 1 }),
  ]
  const invalid = [
    JSON.stringify({ ok: true }), // 缺 active
    JSON.stringify({ ok: true, source: 'wnf', active: 'true', level: 1 }),
    JSON.stringify({ ok: true, source: 'registry', active: true, level: 1 }),
    JSON.stringify({ ok: true, source: 'wnf', active: true, level: 3 }),
    JSON.stringify({ ok: true, source: 'wnf', active: true, level: -1 }),
    JSON.stringify({ ok: true, source: 'wnf', active: true, level: 1.5 }),
    JSON.stringify({ ok: true, source: 'wnf', active: true, level: 1, profile: 42 }),
    JSON.stringify({ ok: true, source: 'wnf', active: true, level: 1, profile: 'x'.repeat(200) }),
    'x'.repeat(4097),
  ]
  for (const bad of badLines.concat(invalid)) {
    assert.equal(parseDndLine(bad), null, '应当拒绝: ' + String(bad).slice(0, 80))
  }
})

// ── 2. isDndGated 矩阵 ───────────────────────────────────────────────────────
test('isDndGated: 设置关 / 未知 / 审批 / null 全部 false（fail-open）', () => {
  const activeState = { ok: true, active: true, level: 1, profile: 'Microsoft.QuietHoursProfile.PriorityOnly', source: 'com', at: 1, error: null }
  const cases = [
    { settingEnabled: false, dndState: activeState, kind: 'success' },
    { settingEnabled: undefined, dndState: activeState, kind: 'success' },
    { settingEnabled: 'true', dndState: activeState, kind: 'success' },
    { settingEnabled: true, dndState: null, kind: 'success' },
    { settingEnabled: true, dndState: undefined, kind: 'success' },
    { settingEnabled: true, dndState: DND_UNKNOWN_STATE, kind: 'success' },
    { settingEnabled: true, dndState: { ok: true, active: false, level: 0, profile: null, source: 'wnf', at: 1, error: null }, kind: 'success' },
    { settingEnabled: true, dndState: activeState, kind: 'approval' },
    { settingEnabled: true, dndState: { ...activeState, active: 'true' }, kind: 'success' },
  ]
  for (const item of cases) {
    assert.equal(isDndGated(item), false, '不该门控: ' + JSON.stringify(item).slice(0, 120))
  }
})

test('isDndGated: 设置开 + DND 激活 + 非审批 → true（四类通知与空闲提醒都算）', () => {
  const activeState = { ok: true, active: true, level: 1, profile: 'Microsoft.QuietHoursProfile.PriorityOnly', source: 'com', at: 1, error: null }
  for (const kind of ['success', 'needs-input', 'error', 'idle', undefined]) {
    assert.equal(isDndGated({ settingEnabled: true, dndState: activeState, kind }), true, 'kind=' + String(kind))
  }
})

// ── 3. createDndWatcher（假 spawn + 假定时器）────────────────────────────────
function makeFakeSpawn() {
  const calls = []
  const children = []
  const spawnFn = (exe, args, opts) => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.killed = false
    child.kill = () => { child.killed = true; child.emit('exit', null, 'SIGTERM') }
    child.unref = () => {}
    child.exe = exe
    child.args = args
    child.opts = opts
    calls.push({ exe, args, opts, child })
    children.push(child)
    return child
  }
  return { spawnFn, calls, children }
}

function makeFakeTimers() {
  const timers = []
  let seq = 0
  return {
    setTimeoutFn(fn, ms) {
      const timer = { id: ++seq, fn, ms, cleared: false, unref() {} }
      timers.push(timer)
      return timer
    },
    clearTimeoutFn(timer) { if (timer) timer.cleared = true },
    pending() { return timers.filter((t) => !t.cleared).length },
    list() { return timers.filter((t) => !t.cleared) },
    runDue() {
      const due = timers.filter((t) => !t.cleared)
      for (const timer of due) { timer.cleared = true; timer.fn() }
      return due.length
    },
  }
}

const VALID_LINE = JSON.stringify({
  ok: true, source: 'wnf', active: true, level: 1,
  profile: null, error: null, at: 1797091182346,
})

function makeWatcher(overrides = {}) {
  const fake = makeFakeSpawn()
  const timers = makeFakeTimers()
  const states = []
  const diags = []
  const watcher = createDndWatcher({
    spawn: fake.spawnFn,
    powershellExe: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    scriptPath: 'C:\\plugins\\dnd-state.ps1',
    intervalMs: 5000,
    parentPid: 4321,
    restartDelayMs: 5000,
    onState: (s) => states.push(s),
    onDiag: (m) => diags.push(m),
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    ...overrides,
  })
  return { watcher, ...fake, timers, states, diags }
}

test('watcher: start 的 spawn 参数含 -Watch/-IntervalMs/-ParentPid，windowsHide + pipes', () => {
  const ctx = makeWatcher()
  assert.equal(ctx.watcher.start(), true)
  assert.equal(ctx.calls.length, 1)
  const call = ctx.calls[0]
  assert.equal(call.exe, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  assert.deepEqual(call.args, [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\plugins\\dnd-state.ps1',
    '-Watch', '-IntervalMs', '5000', '-ParentPid', '4321',
  ])
  assert.equal(call.opts.windowsHide, true)
  assert.equal(call.opts.stdio[0], 'ignore')
  assert.equal(call.opts.stdio[1], 'pipe')
  assert.equal(call.opts.stdio[2], 'pipe')
  assert.equal(ctx.watcher.isRunning(), true)
  ctx.watcher.stop()
})

test('watcher: parentPid 默认取 process.pid；interval 过小被夹到 500', () => {
  const ctx = makeWatcher({ intervalMs: 10, parentPid: undefined })
  ctx.watcher.start()
  const args = ctx.calls[0].args
  assert.equal(args[args.indexOf('-IntervalMs') + 1], '500')
  assert.equal(args[args.indexOf('-ParentPid') + 1], String(process.pid))
  ctx.watcher.stop()
})

test('watcher: 正常行 → onState + 缓存；跨 chunk 半行拼接；一次多行逐行处理', () => {
  const ctx = makeWatcher()
  ctx.watcher.start()
  const child = ctx.children[0]

  child.stdout.emit('data', VALID_LINE.slice(0, 20))
  assert.equal(ctx.states.length, 0, '半行不应触发状态')
  child.stdout.emit('data', VALID_LINE.slice(20) + '\n')
  assert.equal(ctx.states.length, 1)
  assert.equal(ctx.states[0].active, true)
  assert.equal(ctx.states[0].source, 'wnf')
  assert.equal(ctx.watcher.getState().active, true)

  const second = JSON.stringify({ ok: true, source: 'wnf', active: false, level: 0, profile: null, error: null, at: 2 })
  child.stdout.emit('data', second + '\n' + VALID_LINE + '\n')
  assert.equal(ctx.states.length, 3)
  assert.equal(ctx.states[1].active, false)
  ctx.watcher.stop()
})

test('watcher: 垃圾行/空行被忽略（缓存保持上一次有效值），并有诊断', () => {
  const ctx = makeWatcher()
  ctx.watcher.start()
  const child = ctx.children[0]
  child.stdout.emit('data', VALID_LINE + '\n')
  const before = ctx.states.length
  child.stdout.emit('data', 'not a json line\n\n{"broken":\n')
  assert.equal(ctx.states.length, before, '垃圾行不能更新状态')
  assert.equal(ctx.watcher.getState().active, true, '缓存保持上次有效值')
  assert.ok(ctx.diags.some((d) => d.includes('ignored invalid line')), '垃圾行至少留一条诊断')
  ctx.watcher.stop()
})

test('watcher: 子进程退出 → unknown + 退避后自动重启；有效行清零失败计数', () => {
  const ctx = makeWatcher()
  ctx.watcher.start()
  assert.equal(ctx.calls.length, 1)

  ctx.children[0].emit('close', 1, null)
  assert.equal(ctx.watcher.getState().ok, false)
  assert.equal(ctx.watcher.getState().active, null, '退出后缓存必须是 unknown（fail-open）')
  assert.equal(ctx.states.at(-1).active, null)
  assert.equal(ctx.calls.length, 1, '重启必须等退避定时器')
  assert.equal(ctx.timers.pending(), 1)

  ctx.timers.runDue()
  assert.equal(ctx.calls.length, 2, '退避后自动重启')

  // 重启后的子进程正常输出 → 失败计数清零；再退出仍会自动重启
  ctx.children[1].stdout.emit('data', VALID_LINE + '\n')
  ctx.children[1].emit('close', 1, null)
  assert.equal(ctx.timers.pending(), 1)
  ctx.timers.runDue()
  assert.equal(ctx.calls.length, 3, '有效输出后失败计数清零，不提前放弃')
  ctx.watcher.stop()
})

test('watcher: 连续失败后降级为低频重试（不永久放弃，保持 unknown/fail-open）', () => {
  const ctx = makeWatcher()
  ctx.watcher.start()
  assert.equal(ctx.calls.length, 1)

  ctx.children[0].emit('close', 1, null)
  ctx.timers.runDue()
  assert.equal(ctx.calls.length, 2)

  ctx.children[1].emit('error', new Error('spawn EPERM'))
  assert.equal(ctx.timers.pending(), 1)
  // error 之后的 exit 不能重复计数（同一子进程只算一次失败）
  ctx.children[1].emit('close', 1, null)
  assert.equal(ctx.timers.pending(), 1)
  ctx.timers.runDue()
  assert.equal(ctx.calls.length, 3)

  ctx.children[2].emit('close', 1, null)
  assert.equal(ctx.timers.pending(), 1, '第 3 次连续失败后必须排低频重试（不永久放弃）')
  assert.equal(ctx.timers.list()[0].ms, 60000, '降级重试间隔应为 maxRestartDelayMs（默认 60s）')
  assert.equal(ctx.watcher.getState().active, null, '降级期间保持 unknown（fail-open）')
  assert.ok(ctx.diags.some((d) => d.includes('degraded')), '要有降级诊断')
  ctx.timers.runDue()
  assert.equal(ctx.calls.length, 4, '降级重试必须真的重新拉起子进程')
  ctx.watcher.stop()
  assert.equal(ctx.timers.pending(), 0, 'stop 必须清掉降级重试定时器')
})

test('watcher: spawn 同步抛错也走 unknown + 退避，不向调用方抛', () => {
  let attempts = 0
  const timers = makeFakeTimers()
  const states = []
  const watcher = createDndWatcher({
    spawn: () => { attempts += 1; throw new Error('blocked by policy') },
    powershellExe: 'ps.exe',
    scriptPath: 'x.ps1',
    restartDelayMs: 10,
    onState: (s) => states.push(s),
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  })
  assert.equal(watcher.start(), true)
  assert.equal(attempts, 1)
  assert.equal(states.at(-1).active, null)
  assert.equal(timers.pending(), 1)
  timers.runDue()
  assert.equal(attempts, 2)
  watcher.stop()
  assert.equal(timers.pending(), 0)
})

test('watcher: stop 幂等；杀掉存活子进程、取消重启定时器、之后不再重启且 start 不会复活', () => {
  // (a) 子进程还活着时 stop → 必须真的 kill
  const live = makeWatcher()
  live.watcher.start()
  const liveChild = live.children[0]
  live.watcher.stop()
  assert.equal(liveChild.killed, true, 'stop 必须杀掉仍存活的子进程')
  assert.equal(live.watcher.isRunning(), false)
  live.watcher.stop() // 幂等：第二次不抛
  assert.equal(live.watcher.start(), false, '已停止的实例不复活（Host 应重建实例）')
  assert.equal(live.calls.length, 1)

  // (b) 已排了重启定时器时 stop → 取消定时器，之后不得再拉起子进程
  const ctx = makeWatcher()
  ctx.watcher.start()
  ctx.children[0].stdout.emit('data', VALID_LINE + '\n')
  ctx.children[0].emit('close', 1, null)
  assert.equal(ctx.timers.pending(), 1)
  ctx.watcher.stop()
  assert.equal(ctx.timers.pending(), 0, 'stop 必须取消重启定时器')
  const callsBefore = ctx.calls.length
  assert.equal(ctx.timers.runDue(), 0)
  assert.equal(ctx.calls.length, callsBefore, 'stop 后不得再拉起子进程')
})

test('watcher: 没有 spawn 能力时不抛，只保持 unknown', () => {
  const states = []
  const watcher = createDndWatcher({ scriptPath: 'x.ps1', onState: (s) => states.push(s) })
  assert.equal(watcher.start(), true)
  assert.equal(watcher.getState().active, null)
  watcher.stop()
})

// ── 3b. 输出新鲜度看门狗（Host 复查 P2：PowerShell 卡住不退出时不能永久门控）──
test('watcher: 超时无有效输出 → 杀卡住的子进程、unknown（fail-open）并自动重启', () => {
  let now = 1000000
  const ctx = makeWatcher({ staleAfterMs: 3000, nowMs: () => now })
  ctx.watcher.start()
  const child0 = ctx.children[0]
  child0.stdout.emit('data', VALID_LINE + '\n')
  assert.equal(ctx.states.at(-1).active, true, '先有有效状态')

  now += 4000 // 超过 3s 没有任何新行
  ctx.timers.runDue() // 看门狗到期
  assert.equal(child0.killed, true, '卡住的子进程必须被杀掉')
  assert.equal(ctx.watcher.getState().active, null, 'stale 后状态必须是 unknown（fail-open）')
  assert.ok(ctx.diags.some((d) => d.includes('stale')), '要有 stale 诊断')
  assert.equal(ctx.calls.length, 1, '重启必须等退避定时器')
  assert.equal(ctx.timers.pending(), 1, '已排一次重启')

  ctx.timers.runDue()
  assert.equal(ctx.calls.length, 2, '退避后自动重启')
  ctx.watcher.stop()
  assert.equal(ctx.timers.pending(), 0, 'stop 必须清掉看门狗/重启定时器')
})

test('watcher: 有效行持续到达时不误判 stale；stop 清理看门狗', () => {
  let now = 0
  const ctx = makeWatcher({ staleAfterMs: 3000, nowMs: () => now })
  ctx.watcher.start()
  assert.equal(ctx.timers.pending(), 1, '启动后应有看门狗定时器')

  now = 2000
  ctx.timers.runDue() // idle=2000 < 3000 → 重新排期，不判失败
  assert.equal(ctx.children[0].killed, false)
  assert.equal(ctx.calls.length, 1)

  ctx.children[0].stdout.emit('data', VALID_LINE + '\n')
  now = 4000 // lastLineAt=2000，idle=2000 < 3000 → 仍不判失败
  ctx.timers.runDue()
  assert.equal(ctx.children[0].killed, false)
  assert.equal(ctx.calls.length, 1)
  assert.equal(ctx.timers.pending(), 1, '看门狗应继续排期')

  ctx.watcher.stop()
  assert.equal(ctx.timers.pending(), 0, 'stop 后不得残留看门狗定时器')
})

test('watcher: 重启退避期间 start() 不会双 spawn（红队 H-4）', () => {
  const ctx = makeWatcher()
  ctx.watcher.start()
  ctx.children[0].emit('close', 1, null)
  assert.equal(ctx.timers.pending(), 1, '退出后应排一次重启')
  ctx.watcher.start()
  assert.equal(ctx.calls.length, 2, 'start 应立即补一个子进程')
  ctx.timers.runDue()
  assert.equal(ctx.calls.length, 2, '旧重启定时器必须已取消，不得再 spawn 第二个')
  ctx.watcher.stop()
})

test('watcher: 卡死子进程被 kill 后，迟到的 stdout 不得再被消费（红队 H-5）', () => {
  let now = 0
  const ctx = makeWatcher({ staleAfterMs: 3000, nowMs: () => now })
  ctx.watcher.start()
  const child = ctx.children[0]
  child.stdout.emit('data', VALID_LINE + '\n') // 先有有效行：启动宽限结束，回到正常 stale 判定
  now = 4000
  ctx.timers.runDue() // 看门狗判定卡死 → kill + handleFailure
  assert.equal(child.killed, true)
  const activeBefore = ctx.states.filter((s) => s.active === true).length
  child.stdout.emit('data', VALID_LINE + '\n')
  assert.equal(ctx.states.filter((s) => s.active === true).length, activeBefore, '迟到行不得改变状态')
  assert.equal(ctx.watcher.isRunning(), false, '此刻无子进程（重启定时器未跑）')
  ctx.watcher.stop()
})

test('watcher: 时钟倒退（sleep/NTP 回调）重置基线、fail-open 为 unknown 且不误杀探针', () => {
  let now = 1000000
  const ctx = makeWatcher({ staleAfterMs: 3000, nowMs: () => now })
  ctx.watcher.start()
  const child = ctx.children[0]
  child.stdout.emit('data', VALID_LINE + '\n')
  assert.equal(ctx.states.at(-1).active, true)

  now = 500000 // clock jumped backwards by 500s
  ctx.timers.runDue()
  assert.equal(child.killed, false, 'backwards clock jump must not kill the probe')
  assert.equal(ctx.calls.length, 1)
  assert.equal(ctx.timers.pending(), 1, 'watchdog must reschedule itself')
  assert.equal(ctx.watcher.getState().active, null, 'clock jump must fail-open to unknown until the next sample')
  assert.ok(ctx.diags.some((d) => d.includes('clock jumped backwards')), 'clock jump should be diagnosed')

  // Baseline was reset to 500000: +2000 is still fresh, +4000 is stale and retries fail-open.
  now = 502000
  ctx.timers.runDue()
  assert.equal(child.killed, false)
  ctx.watcher.stop()
  assert.equal(ctx.timers.pending(), 0)
})

test('getParentStartTimeUtcTicks: no-arg call is non-blocking, cached/stable; async warm-up resolves OS StartTime', async () => {
  const t0 = Date.now()
  const a = getParentStartTimeUtcTicks()
  const b = getParentStartTimeUtcTicks()
  const elapsed = Date.now() - t0
  assert.match(a, /^[1-9]\d{17}$/, 'no-arg ticks must be a .NET UTC ticks string: ' + a)
  assert.equal(a, b, 'cached start ticks must not drift between calls')
  assert.ok(elapsed < 2000, 'no-arg call must not block the event loop on PowerShell: ' + elapsed + 'ms')

  const keepWarm = setInterval(() => {}, 25)
  let warmed = ''
  try {
    warmed = await warmParentStartTimeUtcTicks()
  } finally {
    clearInterval(keepWarm)
  }
  assert.match(warmed, /^[1-9]\d{17}$/, 'async warm-up must produce a valid ticks string: ' + warmed)
  if (process.platform === 'win32') {
    const r = spawnSync(powershellExe, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      '(Get-Process -Id ' + process.pid + ' -ErrorAction Stop).StartTime.ToUniversalTime().Ticks',
    ], { encoding: 'utf8', timeout: 20000, windowsHide: true })
    if (r && r.status === 0 && /^[1-9]\d{0,19}$/.test(String(r.stdout || '').trim())) {
      const actual = BigInt(String(r.stdout).trim())
      const got = BigInt(warmed)
      const diff = actual > got ? actual - got : got - actual
      assert.ok(diff <= 50_000_000n, 'warmed OS StartTime must match real process StartTime (<=5s drift): ' + warmed + ' vs ' + actual)
    }
  }
  // Explicit args still use the deterministic formula (existing test contract).
  const nowMs = Date.UTC(2026, 11, 24, 6, 0, 0)
  assert.equal(getParentStartTimeUtcTicks(nowMs, 10), (621355968000000000n + BigInt(nowMs - 10_000) * 10000n).toString())
  assert.equal(getParentStartTimeUtcTicks(NaN, 1), '')
})

test('readOwnProcessStartTicksFromOs (F-08): async cached lookup + timeout fail-open', async () => {
  let spawned = 0
  const fakeSpawn = (exe, args, opts) => {
    spawned += 1
    assert.equal(exe, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    assert.ok(String(args.join(' ')).includes('StartTime.ToUniversalTime().Ticks'))
    assert.equal(opts.windowsHide, true)
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.stdout.setEncoding = () => {}
    child.stdout.unref = () => {}
    child.stderr.unref = () => {}
    child.unref = () => {}
    child.killed = false
    child.kill = () => { child.killed = true }
    setTimeout(() => {
      child.stdout.emit('data', '639337200000000000\n')
      child.emit('close', 0)
    }, 25)
    return child
  }
  const t0 = Date.now()
  const pending = readOwnProcessStartTicksFromOs({
    cache: false, platform: 'win32', pid: 1234, env: { WINDIR: 'C:\\Windows' },
    spawnFn: fakeSpawn, timeoutMs: 1000,
  })
  const immediate = Date.now() - t0
  assert.ok(immediate < 200, 'async OS lookup must return immediately: ' + immediate + 'ms')
  assert.equal(spawned, 1)
  assert.equal(await pending, '639337200000000000')

  // Timeout must resolve fail-open to '' (caller keeps its fallback ticks).
  const hangSpawn = () => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.killed = false
    child.kill = () => { child.killed = true }
    return child
  }
  const keepHang = setInterval(() => {}, 10)
  try {
    assert.equal(await readOwnProcessStartTicksFromOs({
      cache: false, platform: 'win32', pid: 1234, env: {}, spawnFn: hangSpawn, timeoutMs: 30,
    }), '')
  } finally {
    clearInterval(keepHang)
  }
  // Non-Windows returns '' without spawning anything.
  let nonWinSpawned = 0
  assert.equal(await readOwnProcessStartTicksFromOs({
    cache: false, platform: 'linux', pid: 1, env: {}, spawnFn: () => { nonWinSpawned += 1 },
  }), '')
  assert.equal(nonWinSpawned, 0)
})

function dndStateSource() {
  return readFileSync(resolve(root, 'dnd-state.ps1'), 'utf8')
}

test('dnd-state.ps1: transient parent-start-time/access errors do not kill the watcher', () => {
  const src = dndStateSource()
  assert.ok(src.includes('GetProcessById'), 'must distinguish definitely-gone process from transient errors')
  assert.ok(src.includes('catch [System.ArgumentException]'), 'ArgumentException = process gone -> exit')
  assert.ok(src.includes('catch {\n    # Access denied') || src.includes('Access denied / transient Win32 error'), 'StartTime read failures must be fail-open')
  assert.ok(src.includes('if ($proc.HasExited) { return $false }'), 'must check HasExited explicitly')
  // Must not revert to the old blanket catch returning false.
  assert.ok(!src.includes("$proc = Get-Process -Id $ParentPid -ErrorAction Stop"), 'old killing probe must be gone')
})

// ── 3c. Host 加固：启动宽限 / 失败原因透传 / ok:false 走退避 ────────────────
test('watcher: 首行到达前至少 30s 启动宽限，不会把慢启动判成卡死', () => {
  let now = 0
  const ctx = makeWatcher({ staleAfterMs: 3000, nowMs: () => now })
  ctx.watcher.start()
  assert.equal(ctx.timers.list()[0].ms, 30000, '首行前看门狗间隔至少 30s')
  now = 20000
  ctx.timers.runDue()
  assert.equal(ctx.children[0].killed, false, '20s 无输出不代表卡死（PowerShell 冷启动）')
  // 有效行到达后恢复正常的 staleAfterMs 节奏
  ctx.children[0].stdout.emit('data', VALID_LINE + '\n')
  now = 22000 // 距最后一行 2s < 3s：不判卡死，但排期间隔回到 3000
  ctx.timers.runDue()
  assert.equal(ctx.children[0].killed, false)
  assert.equal(ctx.timers.list()[0].ms, 3000, '首行之后回到 staleAfterMs=3000 排期')
  ctx.watcher.stop()
})

test('watcher (F-16): 首行有效输出到达后立即把 30s 启动宽限重置为正常 stale 窗口（默认 15s）', () => {
  let now = 0
  // intervalMs=5000 => staleAfterMs=15000 (=3x interval), startup grace=30000
  const ctx = makeWatcher({ nowMs: () => now })
  ctx.watcher.start()
  assert.equal(ctx.timers.list()[0].ms, 30000, '首行前看门狗按 30s 启动宽限排期')

  now = 1000
  ctx.children[0].stdout.emit('data', VALID_LINE + '\n')
  assert.equal(ctx.timers.list().length, 1, '首行到达后应只保留一个看门狗定时器')
  assert.equal(ctx.timers.list()[0].ms, 15000, '首行到达后立即切回正常 stale 窗口 15s')

  // 距首行 15s 无新行即判 stale，无需等到 30s 启动宽限结束。
  now = 16001
  ctx.timers.runDue()
  assert.equal(ctx.children[0].killed, true, '首行后 15s 无新行就必须判 stale')
  assert.equal(ctx.watcher.getState().active, null, 'stale 后 fail-open 为 unknown')

  // 后续有效行同样按最新采样时间重置 stale 截止点。
  ctx.timers.runDue() // 走退避重启
  assert.equal(ctx.calls.length, 2)
  now = 30000
  ctx.children[1].stdout.emit('data', VALID_LINE + '\n')
  assert.equal(ctx.timers.list()[0].ms, 15000, '重启后首行也立即回到 15s 窗口')
  now = 44999
  ctx.timers.runDue()
  assert.equal(ctx.children[1].killed, false, '未满 15s 不得误杀')
  assert.equal(ctx.timers.list()[0].ms, 15000, '继续按正常窗口排期')
  ctx.watcher.stop()
})

test('watcher: 子进程退出把截断后的原因透传到 error（诊断可读）', () => {
  const ctx = makeWatcher()
  ctx.watcher.start()
  ctx.children[0].stderr.emit('data', Buffer.from('boom detail'))
  ctx.children[0].emit('close', 1, null)
  const last = ctx.states.at(-1)
  assert.equal(last.active, null)
  assert.ok(String(last.error).includes('watch exited code=1'), 'error 必须带退出原因: ' + last.error)
  assert.ok(String(last.error).includes('stderr=boom detail'), 'stderr 尾巴也要带上: ' + last.error)
  assert.ok(String(last.error).length <= 160, 'error 必须截断: ' + String(last.error).length)
  ctx.watcher.stop()
})

test('watcher: ok:false（如 add-type failed）不清零失败计数，达到上限杀探针并退避重启', () => {
  const ctx = makeWatcher()
  ctx.watcher.start()
  const child = ctx.children[0]
  const failLine = JSON.stringify({ ok: false, source: 'none', active: null, level: null, profile: null, error: 'add-type failed', at: 1 })
  child.stdout.emit('data', failLine + '\n')
  child.stdout.emit('data', failLine + '\n')
  assert.equal(child.killed, false, '未到上限前不杀')
  assert.equal(ctx.states.at(-1).ok, false)
  assert.equal(ctx.states.at(-1).error, 'add-type failed', '探针错误要透传')
  child.stdout.emit('data', failLine + '\n')
  assert.equal(child.killed, true, '连续 3 次失败必须杀掉探针')
  assert.equal(ctx.timers.pending(), 1, '必须走退避重启而不是清零计数')
  // 达上限走 handleFailure 时：计数不双加（counted），且具体探针错误仍保留在 state.error 里
  assert.ok(String(ctx.states.at(-1).error).includes('add-type failed'), '保留具体探针错误: ' + ctx.states.at(-1).error)
  assert.ok(ctx.diags.some((d) => d.includes('consecutive=3')), '计数不能双加（应为 3，不是 4）: ' + ctx.diags.join(' | '))
  assert.ok(!ctx.diags.some((d) => d.includes('consecutive=4')), '不得出现双加后的 4: ' + ctx.diags.join(' | '))
  ctx.timers.runDue()
  assert.equal(ctx.calls.length, 2, '退避后重新拉起')
  // 之后一条成功行恢复计数
  ctx.children[1].stdout.emit('data', VALID_LINE + '\n')
  ctx.children[1].emit('close', 1, null)
  assert.equal(ctx.timers.pending(), 1, '成功行清零后普通失败仍按正常退避')
  ctx.watcher.stop()
})

// ── 4. 真机脚本：编码 + -Once + -Watch ─────────────────────────────────────
const powershellExe = (() => {
  const candidate = join(process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return existsSync(candidate) ? candidate : 'powershell.exe'
})()

test('dnd-state.ps1: 纯 ASCII、无 BOM（PS 5.1 GBK 红线）', () => {
  const bytes = readFileSync(scriptPath)
  assert.ok(bytes.length > 0, '脚本不能为空')
  assert.equal(bytes.filter((b) => b > 127).length, 0, '脚本必须纯 ASCII')
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  assert.equal(hasBom, false, '纯 ASCII 脚本不要 BOM')
})

test('dnd-state.ps1 -Once：输出单行合法 JSON，形状/类型正确（当前 DND 状态仅记录不硬断言）', () => {
  const run = spawnSync(powershellExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Once'], {
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  })
  assert.equal(run.status, 0, '脚本退出码必须是 0: ' + String(run.stderr).slice(0, 300))
  const lines = String(run.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  assert.equal(lines.length, 1, '-Once 必须只输出一行 JSON: ' + JSON.stringify(lines).slice(0, 300))
  const raw = JSON.parse(lines[0])
  for (const key of ['ok', 'source', 'active', 'level', 'profile', 'error', 'at']) {
    assert.ok(key in raw, '缺 JSON 字段: ' + key)
  }
  assert.equal(typeof raw.ok, 'boolean')
  assert.ok(['wnf', 'com', 'none'].includes(raw.source), 'source 非法: ' + raw.source)
  assert.equal(typeof raw.at, 'number')
  assert.ok(raw.at > 1_600_000_000_000, 'at 必须是 unix-ms: ' + raw.at)

  const parsed = parseDndLine(lines[0])
  assert.ok(parsed, '真实输出必须能被 parseDndLine 接受: ' + lines[0])
  assert.equal(parsed.source, raw.source)
  if (parsed.ok) {
    // 失败时 source 必须是真实探测源，active 必须是布尔
    assert.notEqual(parsed.source, 'none')
    assert.equal(typeof parsed.active, 'boolean')
    assert.ok(Number.isInteger(parsed.level) && parsed.level >= 0 && parsed.level <= 2)
    assert.ok(parsed.profile === null || typeof parsed.profile === 'string')
  } else {
    assert.equal(parsed.active, null, '探测失败必须是 unknown（fail-open）')
    assert.equal(typeof parsed.error, 'string')
  }
  // 实测记录（不硬断言）：2026-12-12 本机 DND Off 基线为 wnf active=false
  console.log('[b5-dnd-observed] ' + lines[0])
})

// 等待脚本输出第一行；超时/提前退出都把现场带回来，避免测试挂死。
function runWatchFirstLine(extraArgs, timeoutMs = 20000) {
  return new Promise((done) => {
    let child
    try {
      child = spawn(powershellExe, [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
        '-Watch', '-IntervalMs', '500', ...extraArgs,
      ], { windowsHide: true })
    } catch (err) {
      done({ error: err, out: '' })
      return
    }
    let out = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { child.kill() } catch { /* ignore */ }
      done(result)
    }
    const timer = setTimeout(() => finish({ timedOut: true, out }), timeoutMs)
    try { child.stdout.setEncoding('utf8') } catch { /* ignore */ }
    child.stdout.on('data', (chunk) => {
      out += chunk
      if (out.includes('\n')) finish({ line: out.split(/\r?\n/)[0], out })
    })
    child.stderr.on('data', () => { /* 不刷屏，失败看退出码/输出 */ })
    child.on('error', (err) => finish({ error: err, out }))
    child.on('exit', (code) => { if (!settled) finish({ exitCode: code, out }) })
  })
}

test('dnd-state.ps1 -Watch：持续输出合法 JSON 行（以真实 DSH 进程 pid 作 -ParentPid）', async () => {
  const result = await runWatchFirstLine(['-ParentPid', String(process.pid)])
  assert.ok(!result.timedOut, '-Watch 20s 内必须输出首行: ' + JSON.stringify(result).slice(0, 300))
  assert.equal(result.line !== undefined, true, '-Watch 必须输出一行: ' + JSON.stringify(result).slice(0, 300))
  const parsed = parseDndLine(result.line)
  assert.ok(parsed, '-Watch 首行必须可解析: ' + result.line)
  assert.equal(parsed.ok, true, '正常环境第一次采样应成功: ' + result.line)
})

test('dnd-state.ps1 -Watch -ParentPid <已死亡进程>：脚本自行退出，不输出/不残留', async () => {
  const victim = spawnSync(powershellExe, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { timeout: 20000 })
  assert.ok(victim.pid > 0, '拿不到死亡进程 pid')
  let alive = true
  try { process.kill(victim.pid, 0) } catch { alive = false }
  if (alive) return // 极端情况下 pid 被立刻复用：跳过而不误报

  const result = await runWatchFirstLine(['-ParentPid', String(victim.pid)], 20000)
  assert.equal(result.exitCode, 0, '父进程消失后脚本应自行退出（code=0）: ' + JSON.stringify(result).slice(0, 300))
  assert.equal(String(result.out || '').trim(), '', '父进程已消失时不应再输出采样行')
})

// ── 5. state-store 校验 + Host/Client 接线（源码守卫）───────────────────────
test('state-store: respectSystemDnd 默认 false，只接受 boolean，坏值丢弃', () => {
  assert.equal(DEFAULT_STATE.respectSystemDnd, false)
  assert.equal(mergeDefaults({}).respectSystemDnd, false)
  assert.equal(mergeDefaults({ refresh: 1 }).respectSystemDnd, false)
  assert.equal(mergeDefaults({ respectSystemDnd: true }).respectSystemDnd, true)
  assert.equal(mergeDefaults({ respectSystemDnd: false }).respectSystemDnd, false)
  for (const bad of ['true', 1, 0, null, {}, [], undefined]) {
    assert.equal(mergeDefaults({ respectSystemDnd: bad }).respectSystemDnd, false, '坏值必须回默认关: ' + String(bad))
  }
  assert.deepEqual(validateState({ respectSystemDnd: true }), { respectSystemDnd: true })
  assert.deepEqual(validateState({ respectSystemDnd: 'yes' }), {})
})

test('Host 接线：设置字段/生命周期/门控调用/status 形状都在', () => {
  const host = ['index.js', 'routes.js', 'routes/presence.js', 'routes/config.js', 'routes/health.js', 'routes/media.js', 'routes/history.js', 'delivery.js']
    .map((f) => readFileSync(resolve(root, f), 'utf8'))
    .join('\n')
  assert.ok(host.includes("from './system-dnd.js'"), '必须接入 system-dnd.js')
  assert.ok(host.includes("const DND_SCRIPT = fileURLToPath(new URL('./dnd-state.ps1'"), '必须指向 dnd-state.ps1')
  assert.ok(host.includes('let RESPECT_SYSTEM_DND = false'), '设置默认关')
  assert.ok(host.includes('function syncDndWatcher()'), '缺 DND 生命周期函数')
  assert.ok(host.includes('dndWatcher.start()'), '设置开启时必须启动监视器')
  assert.ok(host.includes('if (dndWatcher) { dndWatcher.stop(); dndWatcher = null }'), '卸载必须 stop')
  assert.ok(host.includes('respectSystemDnd: h.RESPECT_SYSTEM_DND'), '持久化/GET 快照必须带字段')
  assert.ok(host.includes("if (typeof body.respectSystemDnd === 'boolean') h.RESPECT_SYSTEM_DND = body.respectSystemDnd"), 'POST 校验必须是 boolean')
  assert.ok(host.includes('const dndGated = isDndGated('), '音频门控必须调用 isDndGated')
  assert.ok(host.includes('kind: formatted.kind'), '门控必须带通知类型')
  assert.ok(host.includes("'dnd gate: skip '"), '跳过音频必须写诊断')
  assert.ok(host.includes('const ttsWanted = h.TTS_ENABLED && !dndGated'), 'TTS 必须受门控')
  assert.ok(host.includes('const canPlayFile = !dndGated'), '自定义音必须受门控')
  assert.ok(host.includes('dnd: {'), '/status 必须带可选 dnd 字段')
})

test('Client 接线：开关文案/说明/读回/自动保存字段都在，且两入口共用渲染', () => {
  const client = readFileSync(resolve(root, 'client.js'), 'utf8')
  assert.ok(client.includes('系统免打扰时静音语音/自定义提示音'), '缺开关文案')
  assert.ok(client.includes('仅影响语音播报与自定义音，不影响通知本身；读取失败时不静音'), '缺说明文案')
  assert.ok(client.includes('respectSystemDnd: d.respectSystemDnd === true'), 'GET 必须读回')
  assert.ok(client.includes('respectSystemDnd: s.respectSystemDnd'), '自动保存 diff 必须包含该字段')
  assert.ok(client.includes('respectSystemDnd: false'), '初始 state 默认关')
})
