// origin: b5-fix/deepseek-v4.1-flash | 2026-12-13T00:05:00+08:00 | B5 系统免打扰（DND）状态：JSON 行解析 + 监视子进程 + 音频门控纯函数（fail-open）
//
// 背景（2026-12-12 真机 A/B 实测）：Windows「请勿打扰」打开时，WNF 状态值=1、
// QuietHours COM 的 UserSelectedProfile=Microsoft.QuietHoursProfile.PriorityOnly；
// 关回时三源一致恢复 0/Unrestricted。本模块只消费 dnd-state.ps1 输出的状态，
// **只门控插件自己播的 TTS / 自定义音**，不门控 toast 本身与审批通知。
//
// 三条硬约束：
//   1. fail-open：设置关、状态未知、解析失败、子进程崩 —— 一律当作「不静音」，宁可多响一声。
//   2. 不引入任何第三方依赖（只用 Node 内建模块）。
//   3. 子进程生命周期可停可清：stop() 幂等、不留定时器；连续失败后降级低频重试，始终 fail-open。

import { spawn } from 'node:child_process'

const DEFAULT_INTERVAL_MS = 5000
const DEFAULT_RESTART_DELAY_MS = 5000
const DEFAULT_MAX_CONSECUTIVE_FAILURES = 3
const MIN_INTERVAL_MS = 500
// 首行到达前的启动宽限：PowerShell 冷启动 + Add-Type 现场编译在慢机上可能远超 3×interval，
// 旧逻辑会把"还没启动完"误判成卡死。至少给 30s，之后才按 staleAfterMs 判断。
const STARTUP_GRACE_MS = 30000
const MAX_LINE_CHARS = 4096
const MAX_PROFILE_CHARS = 128
const MAX_ERROR_CHARS = 160
const MAX_CROSS_CHECK_CHARS = 64
const MAX_STDOUT_BUFFER = 65536
const MAX_STDERR_TAIL = 2048
// .NET DateTime ticks offset from Unix epoch (1970-01-01T00:00:00Z).
const DOTNET_EPOCH_TICKS = 621355968000000000n

// Cache of THIS process's real start time (UTC ticks). Resolved once from the OS so
// repeated watcher restarts pass the same stable value; never recomputed with
// Date.now() - process.uptime() * 1000 (wall-clock subtraction) because a sleep or
// NTP clock jump would shift the result by the jump and make dnd-state.ps1 think the
// parent PID was reused, exiting the watcher in a loop.
//
// F-08: the OS lookup (PowerShell StartTime) is asynchronous and cached as a Promise.
// getParentStartTimeUtcTicks() must never block the Host event loop: it returns a cached
// value immediately (or a one-time wall-clock fallback) and refines the cache in the
// background. If the OS query fails or times out the fallback stays cached (fail-open).
let cachedOwnStartTicks = ''
let ownStartResolved = false
let ownStartPromise = null

function clockFallbackStartTicks(nowMs, uptimeSec) {
  const effNow = nowMs === undefined ? Date.now() : nowMs
  const effUp = uptimeSec === undefined
    ? (typeof process.uptime === 'function' ? process.uptime() : -1)
    : uptimeSec
  if (!Number.isFinite(effNow) || !Number.isFinite(effUp) || effUp < 0) return ''
  const startMs = Math.floor(effNow - effUp * 1000)
  if (!Number.isFinite(startMs) || startMs <= 0) return ''
  return (DOTNET_EPOCH_TICKS + BigInt(startMs) * 10000n).toString()
}

function queryOwnProcessStartTicksFromOs(options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const platform = typeof opts.platform === 'string' && opts.platform ? opts.platform : process.platform
  if (platform !== 'win32') return Promise.resolve('')
  const pid = Number.isInteger(opts.pid) && opts.pid > 0
    ? opts.pid
    : (Number.isInteger(process.pid) && process.pid > 0 ? process.pid : 0)
  if (!pid) return Promise.resolve('')
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env
  const psExe = env.WINDIR
    ? env.WINDIR + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    : 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  // Read-only query of the current process StartTime; no scripts, no registry writes.
  const cmd = '(Get-Process -Id ' + pid + ' -ErrorAction Stop).StartTime.ToUniversalTime().Ticks'
  const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
    ? Math.floor(opts.timeoutMs)
    : 4000
  const spawnFn = typeof opts.spawnFn === 'function' ? opts.spawnFn : spawn
  return new Promise((resolve) => {
    let settled = false
    let child = null
    let timer = null
    let stdoutText = ''
    const finish = (value) => {
      if (settled) return
      settled = true
      if (timer) {
        try { clearTimeout(timer) } catch { /* ignore */ }
        timer = null
      }
      const s = typeof value === 'string' ? value.trim() : ''
      resolve(/^[1-9]\d{0,19}$/.test(s) ? s : '')
    }
    try {
      child = spawnFn(psExe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd], {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      })
    } catch {
      finish('')
      return
    }
    if (!child) { finish(''); return }
    // Optional refinement must never keep the Host process alive or block exit.
    try { if (typeof child.unref === 'function') child.unref() } catch { /* ignore */ }
    try { if (child.stdout && typeof child.stdout.unref === 'function') child.stdout.unref() } catch { /* ignore */ }
    try { if (child.stderr && typeof child.stderr.unref === 'function') child.stderr.unref() } catch { /* ignore */ }
    try {
      if (child.stdout && typeof child.stdout.setEncoding === 'function') child.stdout.setEncoding('utf8')
      if (child.stdout && typeof child.stdout.on === 'function') {
        child.stdout.on('data', (chunk) => {
          try { stdoutText = (stdoutText + String(chunk)).slice(-256) } catch { /* ignore */ }
        })
      }
    } catch { /* ignore */ }
    if (typeof child.on === 'function') {
      child.on('error', () => finish(''))
      child.on('close', (code) => finish(code === 0 ? stdoutText : ''))
    }
    timer = setTimeout(() => {
      try { if (child && typeof child.kill === 'function') child.kill() } catch { /* ignore */ }
      finish('')
    }, timeoutMs)
    try { if (timer && typeof timer.unref === 'function') timer.unref() } catch { /* ignore */ }
  })
}

/**
 * Resolve THIS process's OS StartTime (UTC ticks) without blocking: spawns PowerShell
 * asynchronously and caches the Promise so all callers share a single lookup.
 * Fail-open: returns '' on non-Windows, errors, invalid output, or timeout.
 */
export function readOwnProcessStartTicksFromOs(options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  if (opts.cache === false) return queryOwnProcessStartTicksFromOs(opts)
  if (!ownStartPromise) ownStartPromise = queryOwnProcessStartTicksFromOs(opts)
  return ownStartPromise
}

/** Async warm-up entry: resolves the OS StartTime and updates the cached ticks. */
export async function warmParentStartTimeUtcTicks() {
  if (!cachedOwnStartTicks) cachedOwnStartTicks = clockFallbackStartTicks()
  try {
    const fromOs = await readOwnProcessStartTicksFromOs()
    if (fromOs) cachedOwnStartTicks = fromOs
  } catch { /* fail-open: keep fallback */ }
  ownStartResolved = true
  return cachedOwnStartTicks
}

/**
 * Compute parent process start time as .NET UTC ticks string (for dnd-state.ps1 -ParentStartTimeUtc).
 * Uses BigInt to avoid IEEE-754 precision loss (~6.39e17 ticks exceeds Number.MAX_SAFE_INTEGER).
 *
 * - Explicit (nowMs, uptimeSec) arguments keep the deterministic legacy calculation (tests).
 * - No-argument call (index.js Host) never blocks: it returns the cached value (or a
 *   one-time wall-clock fallback) and kicks off the cached async OS query for later calls.
 */
export function getParentStartTimeUtcTicks(nowMs, uptimeSec) {
  if (nowMs === undefined && uptimeSec === undefined) {
    if (!cachedOwnStartTicks) cachedOwnStartTicks = clockFallbackStartTicks()
    if (!ownStartResolved) {
      ownStartResolved = true
      readOwnProcessStartTicksFromOs()
        .then((fromOs) => { if (fromOs) cachedOwnStartTicks = fromOs })
        .catch(() => { /* fail-open: keep fallback */ })
    }
    return cachedOwnStartTicks
  }
  return clockFallbackStartTicks(nowMs, uptimeSec)
}

function normalizeStartTimeTicks(value) {
  if (typeof value === 'bigint') return value > 0n ? value.toString() : ''
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) return ''
    return String(value)
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return /^[1-9]\d{0,19}$/.test(trimmed) ? trimmed : ''
  }
  return ''
}

/** 未知状态（Host 应把它当作 active=null：不静音）。 */
export const DND_UNKNOWN_STATE = Object.freeze({
  ok: false,
  active: null,
  level: null,
  profile: null,
  source: 'none',
  at: 0,
  error: null,
})

const VALID_SOURCES = new Set(['wnf', 'com'])

function shortText(value, max) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null
  return text.slice(0, max)
}

function normalizeAt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Math.floor(value)
}

/**
 * 解析并规范化 dnd-state.ps1 输出的一行 JSON。
 * 合法返回统一形状 {ok, active, level, profile, source, at, error}；非法/超长返回 null。
 * - ok:true  ：必须带 boolean active + source(wnf|com) + level(0|1|2)
 * - ok:false ：未知状态，active/level/profile 一律 null（Host 侧 fail-open）
 */
export function parseDndLine(line) {
  if (typeof line !== 'string') return null
  const text = line.trim()
  if (!text || text.length > MAX_LINE_CHARS) return null
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (typeof raw.ok !== 'boolean') return null
  const at = normalizeAt(raw.at)
  if (raw.ok === false) {
    return {
      ok: false,
      active: null,
      level: null,
      profile: null,
      source: 'none',
      at,
      error: shortText(raw.error, MAX_ERROR_CHARS),
    }
  }
  if (typeof raw.active !== 'boolean') return null
  if (!VALID_SOURCES.has(raw.source)) return null
  if (!Number.isInteger(raw.level) || raw.level < 0 || raw.level > 2) return null
  let profile = null
  if (raw.profile !== null && raw.profile !== undefined) {
    if (typeof raw.profile !== 'string' || raw.profile.length > MAX_PROFILE_CHARS) return null
    profile = raw.profile.trim() || null
  }
  const crossCheck = shortText(raw.crossCheck, MAX_CROSS_CHECK_CHARS)
  return {
    ok: true,
    active: raw.active,
    level: raw.level,
    profile,
    source: raw.source,
    at,
    error: raw.error === null || raw.error === undefined ? null : shortText(raw.error, MAX_ERROR_CHARS),
    ...(crossCheck ? { crossCheck } : {}),
  }
}

/**
 * 音频门控（纯函数）：是否因为「系统免打扰」而跳过插件自播的 TTS / 自定义音。
 * 仅当：设置显式开启 + 状态明确 active=true + 不是审批通知 才返回 true。
 * 其余（设置关 / 未知 / null / 审批）一律 false —— fail-open，审批永远发声。
 */
export function isDndGated({ settingEnabled, dndState, kind } = {}) {
  if (settingEnabled !== true) return false
  if (!dndState || typeof dndState !== 'object') return false
  if (dndState.active !== true) return false
  if (kind === 'approval') return false
  return true
}

/**
 * 创建 DND 状态监视器：起一个常驻 PowerShell 跑 dnd-state.ps1 -Watch，逐行解析。
 * @param {object} options
 * @param {Function} options.spawn             必填：node:child_process.spawn 或测试替身
 * @param {string}   options.powershellExe     powershell.exe 绝对路径
 * @param {string}   options.scriptPath        dnd-state.ps1 绝对路径
 * @param {number}   [options.intervalMs=5000] 采样间隔（>=500）
 * @param {number}   [options.parentPid]       传给脚本 -ParentPid（默认 process.pid）
 * @param {number}   [options.restartDelayMs=5000] 失败重启退避
 * @param {number}   [options.maxConsecutiveFailures=3] 连续失败上限，达到后停止重启（fail-open）
 * @param {Function} [options.onState]         (state) => void，每次状态更新（含 unknown）
 * @param {Function} [options.onDiag]          (message) => void，诊断（低频）
 * @param {object}   [options.env]             子进程环境（Host 传 psEnv()：清掉 LIB/INCLUDE，历史上会破坏 Add-Type 编译）
 * @param {number}   [options.staleAfterMs]    超过这么久没有任何有效输出即判定探针卡死（默认 3×interval）
 * @param {Function} [options.nowMs]           测试注入：当前时间源（默认 Date.now）
 * @param {Function} [options.setTimeoutFn]    测试注入
 * @param {Function} [options.clearTimeoutFn]  测试注入
 */
export function createDndWatcher(options = {}) {
  const opts = options || {}
  const spawnFn = typeof opts.spawn === 'function' ? opts.spawn : null
  const powershellExe = typeof opts.powershellExe === 'string' && opts.powershellExe
    ? opts.powershellExe
    : (process.env.WINDIR
      ? process.env.WINDIR + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
      : 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  const scriptPath = typeof opts.scriptPath === 'string' ? opts.scriptPath : ''
  const rawInterval = Number(opts.intervalMs)
  const intervalMs = Number.isFinite(rawInterval) && rawInterval > 0
    ? Math.max(MIN_INTERVAL_MS, Math.floor(rawInterval))
    : DEFAULT_INTERVAL_MS
  const rawRestart = Number(opts.restartDelayMs)
  const restartDelayMs = Number.isFinite(rawRestart) && rawRestart >= 0
    ? Math.floor(rawRestart)
    : DEFAULT_RESTART_DELAY_MS
  const rawMaxRestart = Number(opts.maxRestartDelayMs)
  const maxRestartDelayMs = Number.isFinite(rawMaxRestart) && rawMaxRestart >= restartDelayMs
    ? Math.floor(rawMaxRestart)
    : Math.max(restartDelayMs, 60_000)
  const rawMax = Number(opts.maxConsecutiveFailures)
  const maxConsecutiveFailures = Number.isFinite(rawMax) && rawMax >= 1
    ? Math.floor(rawMax)
    : DEFAULT_MAX_CONSECUTIVE_FAILURES
  const rawStale = Number(opts.staleAfterMs)
  const staleAfterMs = Number.isFinite(rawStale) && rawStale > 0
    ? Math.max(1000, Math.floor(rawStale))
    : intervalMs * 3
  // Stale-output watchdog uses a monotonic clock by default: a wall-clock forward jump
  // (sleep/resume, NTP) must not be mistaken for a hung probe. Tests inject nowMs.
  const defaultNowMs = () => {
    try {
      if (typeof process.hrtime === 'function' && typeof process.hrtime.bigint === 'function') {
        return Number(process.hrtime.bigint() / 1000000n)
      }
    } catch { /* fall back below */ }
    return Date.now()
  }
  const nowMs = typeof opts.nowMs === 'function' ? opts.nowMs : defaultNowMs
  const parentPid = Number.isInteger(opts.parentPid) && opts.parentPid > 0
    ? opts.parentPid
    : (Number.isInteger(process.pid) && process.pid > 0 ? process.pid : 0)
  const resolveParentStartTimeUtc = typeof opts.parentStartTimeUtc === 'function'
    ? () => {
        try { return normalizeStartTimeTicks(opts.parentStartTimeUtc()) } catch { return '' }
      }
    : () => normalizeStartTimeTicks(opts.parentStartTimeUtc)
  const setTimeoutFn = typeof opts.setTimeoutFn === 'function' ? opts.setTimeoutFn : setTimeout
  const clearTimeoutFn = typeof opts.clearTimeoutFn === 'function' ? opts.clearTimeoutFn : clearTimeout
  const onState = typeof opts.onState === 'function' ? opts.onState : () => {}
  const onDiag = typeof opts.onDiag === 'function' ? opts.onDiag : () => {}
  const spawnEnv = opts.env && typeof opts.env === 'object' ? opts.env : null

  let child = null
  let stopped = false
  let restartTimer = null
  let staleTimer = null
  let lastLineAt = 0
  let hasLine = false
  let consecutiveFailures = 0
  let stdoutBuffer = ''
  let stderrTail = ''
  let state = { ...DND_UNKNOWN_STATE }

  function clearStaleTimer() {
    if (!staleTimer) return
    try { clearTimeoutFn(staleTimer) } catch { /* ignore */ }
    staleTimer = null
  }

  // 探针输出新鲜度看门狗（Host 复核 P2）：PowerShell 被 AV/系统卡住但进程不退出时，
  // 只看 exit/error 会让最后一次 active=true 永久生效（TTS/自定义音一直静音）。
  // 超过 staleAfterMs 没有任何有效行 → 杀掉卡住的子进程、判 unknown（fail-open）并走正常重启/放弃逻辑。
  function scheduleStaleCheck() {
    clearStaleTimer()
    if (stopped || !child) return
    // 首行到达前用启动宽限（至少 30s）：慢机上 PowerShell 冷启动+现场编译不该被判卡死。
    // 判定与排期都动态取当前值：有效行到达后立刻回到正常 staleAfterMs。
    const limitNow = () => (hasLine ? staleAfterMs : Math.max(staleAfterMs, STARTUP_GRACE_MS))
    staleTimer = setTimeoutFn(() => {
      staleTimer = null
      if (stopped || !child) return
      const limit = limitNow()
      const now = nowMs()
      const idle = now - lastLineAt
      // Backwards clock jump (e.g. injected wall clock moved back): reset the baseline
      // and retry instead of treating the probe as hung. Fail-open stays unknown if needed.
      if (idle < 0) {
        lastLineAt = now
        // Fail-open: drop any cached active=true verdict until the next real sample.
        emitState({ ...DND_UNKNOWN_STATE, at: Date.now(), error: 'clock jumped backwards; retrying' })
        diag('clock jumped backwards; resetting stale baseline')
        scheduleStaleCheck()
        return
      }
      if (idle < limit) {
        scheduleStaleCheck()
        return
      }
      // Stale output: drop the stuck child, publish unknown (fail-open) and retry via
      // the normal restart/degraded-retry path. Never stop the watcher permanently.
      const proc = child
      child = null
      stdoutBuffer = ''
      try { if (proc && typeof proc.kill === 'function') proc.kill() } catch { /* ignore */ }
      handleFailure('watch output stale for ' + idle + 'ms')
    }, limitNow())
    if (staleTimer && typeof staleTimer.unref === 'function') {
      try { staleTimer.unref() } catch { /* ignore */ }
    }
  }

  function emitState(next) {
    state = next
    try { onState(next) } catch { /* 回调异常不得影响监视器 */ }
  }

  function diag(message) {
    try { onDiag(String(message)) } catch { /* ignore */ }
  }

  function handleLine(line) {
    const parsed = parseDndLine(line)
    if (!parsed) {
      const preview = line.trim().slice(0, 120)
      if (preview) diag('ignored invalid line: ' + preview)
      return
    }
    hasLine = true
    lastLineAt = nowMs()
    // F-16: reset the watchdog immediately when a valid line arrives. The first line
    // replaces the 30s startup grace with the normal stale window (so the first stale
    // check is not delayed to 30s); later lines keep the deadline anchored to the
    // latest sample instead of letting a reschedule fire up to two windows late.
    scheduleStaleCheck()
    if (parsed.ok === true) {
      // 子进程还活着且按协议输出成功状态 → 失败计数清零
      consecutiveFailures = 0
      emitState(parsed)
      return
    }
    // ok:false = 探针自报失败（如 add-type failed / 权限错误）：这是不可恢复错误，
    // 绝不能清零失败计数，否则一个永远失败的探针会被当成"健康"永远重试。
    emitState(parsed)
    consecutiveFailures += 1
    diag('probe reported failure: ' + String(parsed.error || 'unknown') + ' (consecutive=' + consecutiveFailures + ')')
    if (consecutiveFailures >= maxConsecutiveFailures && child) {
      // 达到上限：杀掉仍活着的探针并走正常退避/降级重启，避免每分钟刷同一个错误。
      // counted：这里已经记过失败，handleFailure 不再双加；reason 带具体 parsed.error，诊断不丢。
      const proc = child
      child = null
      stdoutBuffer = ''
      try { if (proc && typeof proc.kill === 'function') proc.kill() } catch { /* ignore */ }
      handleFailure('probe reported unrecoverable failure: ' + String(parsed.error || 'unknown'), { counted: true })
    }
  }

  function onStdoutChunk(chunk) {
    try { stdoutBuffer += String(chunk) } catch { return }
    if (stdoutBuffer.length > MAX_STDOUT_BUFFER) stdoutBuffer = stdoutBuffer.slice(-MAX_LINE_CHARS)
    let idx = stdoutBuffer.indexOf('\n')
    while (idx >= 0) {
      const line = stdoutBuffer.slice(0, idx)
      stdoutBuffer = stdoutBuffer.slice(idx + 1)
      handleLine(line)
      idx = stdoutBuffer.indexOf('\n')
    }
  }

  function scheduleRestart(delayMs = restartDelayMs) {
    if (stopped || restartTimer) return
    restartTimer = setTimeoutFn(() => {
      restartTimer = null
      if (stopped) return
      spawnChild()
    }, delayMs)
    if (restartTimer && typeof restartTimer.unref === 'function') {
      try { restartTimer.unref() } catch { /* ignore */ }
    }
  }

  function handleFailure(reason, { counted = false } = {}) {
    child = null
    clearStaleTimer()
    stdoutBuffer = ''
    // counted=true：调用方（ok:false 达上限）已经加过一次，不能双加。
    if (!counted) consecutiveFailures += 1
    // 把失败原因（截断）透传到 error：Host 的 /status 与诊断报告才能看出为什么是 unknown，
    // 而不是只有一句"未知状态"。
    emitState({ ...DND_UNKNOWN_STATE, at: Date.now(), error: String(reason || 'unknown failure').slice(0, MAX_ERROR_CHARS) })
    diag(reason + ' (consecutive=' + consecutiveFailures + ')')
    if (stopped) return
    if (consecutiveFailures >= maxConsecutiveFailures) {
      // 连续失败后不永久放弃（否则用户必须重开开关才能恢复）；降级为低频重试，保持 unknown/fail-open。
      diag('degraded after ' + consecutiveFailures + ' consecutive failures; retrying every ' + maxRestartDelayMs + 'ms (fail-open unknown)')
      scheduleRestart(maxRestartDelayMs)
      return
    }
    scheduleRestart()
  }

  function spawnChild() {
    if (stopped) return
    if (!spawnFn) {
      diag('spawn unavailable; staying fail-open (unknown)')
      return
    }
    stdoutBuffer = ''
    stderrTail = ''
    let proc = null
    try {
      const spawnOptions = { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
      if (spawnEnv) spawnOptions.env = spawnEnv
      const args = [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
        '-Watch', '-IntervalMs', String(intervalMs), '-ParentPid', String(parentPid),
      ]
      const startTimeUtc = resolveParentStartTimeUtc()
      if (startTimeUtc) args.push('-ParentStartTimeUtc', startTimeUtc)
      proc = spawnFn(powershellExe, args, spawnOptions)
    } catch (err) {
      proc = null
      handleFailure('spawn threw: ' + (err && err.message ? err.message : String(err)))
      return
    }
    if (!proc) {
      handleFailure('spawn returned no process')
      return
    }
    child = proc
    hasLine = false
    lastLineAt = nowMs()
    scheduleStaleCheck()
    try { if (typeof proc.unref === 'function') proc.unref() } catch { /* ignore */ }
    const stdout = proc.stdout
    if (stdout && typeof stdout.on === 'function') {
      if (typeof stdout.setEncoding === 'function') {
        try { stdout.setEncoding('utf8') } catch { /* ignore */ }
      }
      // 只消费“当前子进程”的输出（红队 H-5）：卡死被 kill 后 child 已置 null，
      // 旧进程管道里迟到的 stdout 不能再被当成有效行（会清零失败计数、误报 active）。
      stdout.on('data', (chunk) => { if (child !== proc) return; onStdoutChunk(chunk) })
    }
    const stderr = proc.stderr
    if (stderr && typeof stderr.on === 'function') {
      stderr.on('data', (chunk) => {
        if (child !== proc) return
        try { stderrTail = (stderrTail + String(chunk)).slice(-MAX_STDERR_TAIL) } catch { /* ignore */ }
      })
    }
    if (typeof proc.on === 'function') {
      proc.on('error', (err) => {
        if (child !== proc) return
        handleFailure('spawn error: ' + (err && err.message ? err.message : String(err)))
      })
      // 'close' 而非 'exit'：exit 先于 stdio 关闭结算，尾部 stderr 可能还没到（与 runPsFile 同口径）。
      proc.on('close', (code, signal) => {
        if (child !== proc) return
        const tail = stderrTail ? ' stderr=' + stderrTail.replace(/\s+/g, ' ').slice(-200) : ''
        handleFailure('watch exited code=' + code + (signal ? ' signal=' + signal : '') + tail)
      })
    }
  }

  return {
    /** 启动监视（幂等；已停止的实例不会复活，Host 应重建实例）。 */
    start() {
      if (stopped) return false
      if (child) return true
      // 重启退避期间再 start() 必须先取消待触发的重启（红队 H-4）：否则这里立刻 spawn 一个，
      // 旧 restartTimer 到点又 spawn 一个，形成双探针且旧子进程无人管理。
      if (restartTimer) {
        try { clearTimeoutFn(restartTimer) } catch { /* ignore */ }
        restartTimer = null
      }
      consecutiveFailures = 0
      spawnChild()
      return true
    },
    /** 停止并清理（幂等）：清重启定时器 + 杀子进程，之后不会再有任何重启/定时器。 */
    stop() {
      if (stopped) return
      stopped = true
      clearStaleTimer()
      if (restartTimer) {
        try { clearTimeoutFn(restartTimer) } catch { /* ignore */ }
        restartTimer = null
      }
      const proc = child
      child = null
      stdoutBuffer = ''
      stderrTail = ''
      if (proc && typeof proc.kill === 'function') {
        try { proc.kill() } catch { /* ignore */ }
      }
    },
    /** 是否有活着的子进程（测试/诊断用）。 */
    isRunning() {
      return Boolean(child) && !stopped
    },
    /** 当前缓存状态（浅拷贝，测试/诊断用）。 */
    getState() {
      return { ...state }
    },
  }
}
