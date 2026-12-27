// origin: opencode-agent/hy4-flash-free | 2026-11-27T09:08:48+08:00 | 通知历史本地存储

// 设计目标（对齐 state-store.js 的成熟模式）：
//   1. 绝不 throw：文件损坏 / 权限不足 / 路径不对一律 fail-open 回 {v:1, items:[]}；
//   2. 只存白名单字段（ts/kind/title/subtitle/sessionId），任何 token/key/secret 等字段一律丢弃；
//   3. 原子写：临时文件 + rename，写入串行化，失败清理临时文件并返回 false；
//   4. 严格 schema：kind 必须合法、ts 必须是有限整数且不超过 now+60000；
//   5. 内部不写日志、不联网、不读凭据。

import * as nodeFs from 'node:fs'
import * as nodePath from 'node:path'
import { homedir } from 'node:os'

export const VALID_KINDS = Object.freeze(['success', 'approval', 'needs-input', 'error', 'idle'])
export const DEFAULT_MAX_ITEMS = 200
export const DEFAULT_RETENTION_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000
const TITLE_LIMIT = 200
const SUBTITLE_LIMIT = 300
const TS_FUTURE_SLACK = 60 * 1000
const SESSION_RE = /^[A-Za-z0-9_.:-]{1,200}$/
// 投递结果（可选字段，向后兼容）：旧文件没有它，读出来就是 undefined。
export const VALID_RESULTS = Object.freeze(['delivered', 'suppressed', 'failed', 'timeout'])
// Webhook 投递结果（0.7.2+，可选字段，向后兼容）：只存离散状态，绝不存 URL/主机/错误体/密钥。
export const VALID_WEBHOOK_RESULTS = Object.freeze(['sent', 'failed', 'timeout'])
const ALLOWED_KEYS = Object.freeze(['ts', 'kind', 'title', 'subtitle', 'sessionId', 'result', 'webhookResult'])

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

// 默认路径在仓库外：Windows 用 %LOCALAPPDATA%\dsh-notification\history.json，
// 其他平台用 $XDG_DATA_HOME/dsh-notification/history.json（逻辑参考 state-store.js）。
export function resolveDefaultPath(pathImpl, env, platform) {
  const P = pathImpl || nodePath
  const E = env || process.env
  const plat = platform || process.platform
  // 显式覆盖：测试/排障把状态放别处（不要用重定向 LOCALAPPDATA 的办法，那会影响 Get-StartApps）
  if (E.DSH_NOTIFICATION_STATE_DIR) return P.join(E.DSH_NOTIFICATION_STATE_DIR, 'history.json')
  let base
  if (plat === 'win32') {
    base = E.LOCALAPPDATA
      || (E.USERPROFILE ? P.join(E.USERPROFILE, 'AppData', 'Local') : P.join(homedir(), 'AppData', 'Local'))
  } else {
    base = E.XDG_DATA_HOME || P.join(E.HOME || homedir(), '.local', 'share')
  }
  return P.join(base, 'dsh-notification', 'history.json')
}

// 同时兼容 promise 风格（fs.promises）和同步替身（内存 fs）。
function pickFn(fs, asyncName, syncName) {
  if (!fs) return null
  if (typeof fs[asyncName] === 'function') return fs[asyncName].bind(fs)
  if (typeof fs[syncName] === 'function') return fs[syncName].bind(fs)
  return null
}

const REAL_FS = {
  readFile: nodeFs.promises.readFile,
  writeFile: nodeFs.promises.writeFile,
  rename: nodeFs.promises.rename,
  mkdir: nodeFs.promises.mkdir,
  unlink: nodeFs.promises.unlink,
}

// 校验 + 白名单裁剪：返回全新对象或 null（表示整项非法）。
// upperTs 由调用方决定：add 用 now+60s，load 用 MAX_SAFE_INTEGER（不因时钟漂移丢旧项）。
function sanitizeItem(item, upperTs) {
  if (!isPlainObject(item)) return null
  if (!VALID_KINDS.includes(item.kind)) return null
  if (!Number.isInteger(item.ts) || item.ts < 0 || item.ts > upperTs) return null

  const out = {
    ts: item.ts,
    kind: item.kind,
    title: typeof item.title === 'string' ? item.title.slice(0, TITLE_LIMIT) : '',
    subtitle: typeof item.subtitle === 'string' ? item.subtitle.slice(0, SUBTITLE_LIMIT) : '',
  }
  if (typeof item.sessionId === 'string' && SESSION_RE.test(item.sessionId)) {
    out.sessionId = item.sessionId
  }
  if (typeof item.result === 'string' && VALID_RESULTS.includes(item.result)) {
    out.result = item.result
  }
  if (typeof item.webhookResult === 'string' && VALID_WEBHOOK_RESULTS.includes(item.webhookResult)) {
    out.webhookResult = item.webhookResult
  }
  // 只输出白名单键，天然挡掉 token / apiKey / password / __proto__ 等。
  for (const k of Object.keys(out)) {
    if (!ALLOWED_KEYS.includes(k)) delete out[k]
  }
  return out
}

function sortTruncate(arr, maxItems) {
  return arr.slice().sort((a, b) => b.ts - a.ts).slice(0, maxItems)
}

export function createHistoryStore(options = {}) {
  const {
    fs = REAL_FS,
    path = nodePath,
    filePath,
    now = () => Date.now(),
    maxItems,
    retentionDays,
    pid = process.pid,
    // Windows rename 覆盖目标时可能被短暂占用（EPERM/EBUSY/EACCES）：短退避重试。测试可注入 sleep。
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = options
  const target = filePath || resolveDefaultPath(path, process.env, process.platform)

  const limit = Number.isFinite(maxItems) && maxItems > 0 ? Math.floor(maxItems) : DEFAULT_MAX_ITEMS
  const retention = Number.isFinite(retentionDays) && retentionDays >= 0
    ? retentionDays
    : DEFAULT_RETENTION_DAYS

  const readFn = pickFn(fs, 'readFile', 'readFileSync')
  const writeFn = pickFn(fs, 'writeFile', 'writeFileSync')
  const renameFn = pickFn(fs, 'rename', 'renameSync')
  const mkdirFn = pickFn(fs, 'mkdir', 'mkdirSync')
  const unlinkFn = pickFn(fs, 'unlink', 'unlinkSync')

  const RENAME_RETRY_DELAYS_MS = [20, 60, 150]
  const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
  async function renameWithRetry(from, to) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await renameFn(from, to)
      } catch (err) {
        const code = String((err && err.code) || '')
        if (attempt >= RENAME_RETRY_DELAYS_MS.length || !TRANSIENT_RENAME_CODES.has(code)) throw err
        await sleep(RENAME_RETRY_DELAYS_MS[attempt])
      }
    }
  }

  let seq = 0
  let items = []
  let queue = Promise.resolve() // 写入串行化：并发 add/clear 不会互相踩踏
  let loadInFlight = null
  let everLoaded = false // 磁盘历史是否至少读过一次（防止启动早期 add 用空基线覆盖）
  let readFailed = false // 非 ENOENT 的读失败（权限/被锁）：拒绝写入，避免覆盖磁盘历史

  function currentTime() {
    try {
      const n = typeof now === 'function' ? now() : now
      return Number.isFinite(n) ? n : 0
    } catch {
      return 0
    }
  }

  function tempPath() {
    seq += 1
    return `${target}.tmp-${pid}-${currentTime()}-${seq}`
  }

  async function ensureDir() {
    if (!mkdirFn) return // 内存替身不需要建目录
    await mkdirFn(path.dirname(target), { recursive: true })
  }

  // 原子写：临时文件 + rename；失败清理临时文件，返回 false（不抛）。
  async function writeItems(listItems) {
    if (!writeFn || !renameFn) return false
    const json = JSON.stringify({ v: 1, items: listItems })
    const tmp = tempPath()
    try {
      await ensureDir()
      await writeFn(tmp, json, { encoding: 'utf8', mode: 0o600, flush: true })
      await renameWithRetry(tmp, target)
      return true
    } catch {
      try { if (unlinkFn) await unlinkFn(tmp) } catch { /* ignore */ }
      return false
    }
  }

  const empty = () => ({ v: 1, items: [] })

  // 实际读盘（不排队）：load 与 add 的失败恢复共用。调用方必须保证已在写队列内串行执行，
  // 这样 add 失败重试时直接调本函数，不会触发 load() 的自等待（load 会排到当前 job 后面）。
  async function readFromDisk() {
    try {
      if (!readFn) { items = []; return empty() }
      const raw = await readFn(target, 'utf8')
      if (typeof raw !== 'string' || raw.length === 0) { items = []; readFailed = false; return empty() }
      let parsed
      try {
        parsed = JSON.parse(raw)
      } catch {
        // 死角审查 P3-5：损坏 JSON 也置 readFailed——否则下一次 add 以空基线
        // 原子覆盖整份历史（文件里也许还躺着能抢救的记录）。add 会先重试直读，
        // 仍损坏就放弃写入、保住原文件；显式 clear 仍可覆盖（用户意图明确）。
        items = []; readFailed = true; return empty()
      }
      if (!isPlainObject(parsed) || !Array.isArray(parsed.items)) {
        items = []; readFailed = true; return empty() // null / [] / 字符串 / 非数组 items
      }
      readFailed = false // 读到合法结构 = 恢复，允许后续写入
      const cutoff = currentTime() - retention * DAY_MS
      const cleaned = []
      for (const rawItem of parsed.items) {
        const it = sanitizeItem(rawItem, Number.MAX_SAFE_INTEGER)
        if (it && it.ts >= cutoff) cleaned.push(it)
      }
      items = sortTruncate(cleaned, limit)
      return { v: 1, items: items.slice() }
    } catch (e) {
      // 只有“文件不存在”才能当成空历史；权限/被锁等失败若也清空，
      // 下一次 add 会用空基线把整份历史覆盖掉（C1 第 2 轮 R3）。
      if (String(e?.code || '') === 'ENOENT') { items = []; readFailed = false }
      else readFailed = true
      return empty()
    }
  }

  // 读取：任何错误都 fail-open 回空列表，绝不 reject。
  // 走同一个写队列：不会与 add/clear 交错（C1-1/C1-3：启动早期 add 会把历史覆盖成 1 条）。
  async function load() {
    const job = queue.then(() => readFromDisk())
    queue = job.catch(() => true)
    loadInFlight = job
    try { return await job } finally {
      if (loadInFlight === job) loadInFlight = null
      everLoaded = true
    }
  }

  // 新增：先同步校验（非法项直接 false），再排队原子写；写失败不修改内存基线。
  function add(item) {
    const clean = sanitizeItem(item, currentTime() + TS_FUTURE_SLACK)
    if (!clean) return Promise.resolve(false)
    // 还没读过磁盘就先发起一次读取（load 会把自己排进 queue），再排到它后面，
    // 否则会用空内存基线覆盖整份历史。注意：不能在这里读 `queue` 变量本身，
    // 因为本函数随后会改写 queue，会形成自等待。
    if (!everLoaded && !loadInFlight) void load()
    const job = queue.then(async () => {
      // 上次读盘失败（权限/被锁）：先在队列内重试一次直读；仍失败就放弃本次写入，
      // 绝不用空基线覆盖磁盘历史。瞬态故障会在下一次 add 自行恢复，不再需要等重启/手动 load。
      if (readFailed) {
        await readFromDisk()
        if (readFailed) return false
      }
      // 死角审查 P3-5：保留期过滤过去只在 load 做，长运行进程里 add 落盘的
      // 旧条目永不过期、界面承诺的"7 天"在显示与落盘两侧都要成立。
      const cutoff = currentTime() - retention * DAY_MS
      const next = sortTruncate([...items, clean].filter((it) => it.ts >= cutoff), limit)
      const ok = await writeItems(next)
      if (ok) items = next
      return ok
    })
    queue = job.catch(() => true) // 双保险：即便未来引入 reject 也不阻塞队列
    return job
  }

  // 清空：写空列表（不删文件），串行化，永不 throw。
  function clear() {
    const job = queue.then(async () => {
      const ok = await writeItems([])
      if (ok) { items = []; readFailed = false } // 显式清空成功后解除失败态（与 add 的保护不对称是有意的）
      return ok
    })
    queue = job.catch(() => true)
    return job
  }

  // 补录投递结果（可选字段，向后兼容）：add 时还不知道真实结果，投递结束后再回填。
  // 用 ts+kind(+sessionId) 定位条目；找不到（被截断/已清空/损坏保护）返回 false，绝不 throw。
  function updateResult(match, result) {
    const ref = match && typeof match === 'object' ? match : {}
    if (!Number.isInteger(ref.ts) || !VALID_KINDS.includes(ref.kind)) return Promise.resolve(false)
    if (!VALID_RESULTS.includes(String(result))) return Promise.resolve(false)
    const job = queue.then(async () => {
      if (readFailed) {
        await readFromDisk() // 与 add 同口径：读失败时绝不用空基线覆盖磁盘历史
        if (readFailed) return false
      }
      const matchSid = typeof ref.sessionId === 'string' && SESSION_RE.test(ref.sessionId) ? ref.sessionId : undefined
      const idx = items.findIndex((it) => it.ts === ref.ts && it.kind === ref.kind
        && (matchSid === undefined || it.sessionId === matchSid))
      if (idx < 0) return false
      const next = items.slice()
      next[idx] = { ...next[idx], result }
      const ok = await writeItems(next)
      if (ok) items = next
      return ok
    })
    queue = job.catch(() => true)
    return job
  }

  // 补录 Webhook 投递结果（可选字段，向后兼容）：只记录离散状态，
  // 定位/落盘/readFailed 保护语义与 updateResult 完全一致，绝不 throw。
  function updateWebhookResult(match, webhookResult) {
    const ref = match && typeof match === 'object' ? match : {}
    if (!Number.isInteger(ref.ts) || !VALID_KINDS.includes(ref.kind)) return Promise.resolve(false)
    if (!VALID_WEBHOOK_RESULTS.includes(String(webhookResult))) return Promise.resolve(false)
    const job = queue.then(async () => {
      if (readFailed) {
        await readFromDisk()
        if (readFailed) return false
      }
      const matchSid = typeof ref.sessionId === 'string' && SESSION_RE.test(ref.sessionId) ? ref.sessionId : undefined
      const idx = items.findIndex((it) => it.ts === ref.ts && it.kind === ref.kind
        && (matchSid === undefined || it.sessionId === matchSid))
      if (idx < 0) return false
      const next = items.slice()
      next[idx] = { ...next[idx], webhookResult }
      const ok = await writeItems(next)
      if (ok) items = next
      return ok
    })
    queue = job.catch(() => true)
    return job
  }

  // 当前内存项的降序副本；外部修改返回值不会影响存储内部。
  // 展示侧同样过滤过期项（内存基线可能来自数天前的 load）。
  // 条目本身也浅拷贝：调用方改 it.title 之类的字段不能污染内部账本。
  function list() {
    const cutoff = currentTime() - retention * DAY_MS
    return items.filter((it) => it.ts >= cutoff).map((it) => ({ ...it }))
  }

  return {
    filePath: target, load, add, clear, list, updateResult, updateWebhookResult,
    // 诊断用：最近一次读盘是否失败（损坏/被锁）。调用方据此把"空历史"与"读失败"分开显示。
    get readFailed() { return readFailed },
  }
}
