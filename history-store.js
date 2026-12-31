// origin: opencode-agent/hy4-flash-free | 2026-11-27T09:08:48+08:00 | 通知历史本地存储

// 设计目标（对齐 state-store.js 的成熟模式）：
//   1. 绝不 throw：文件损坏 / 权限不足 / 路径不对一律 fail-open 回 {v:2, items:[]}；
//   2. 只存白名单字段（id/ts/kind/title/subtitle/sessionId/result/webhookResult），任何 token/key/secret 等字段一律丢弃；
//   3. 原子写：临时文件 + rename，写入串行化，失败清理临时文件并返回 false；
//   4. 严格 schema：kind 必须合法、ts 必须是有限整数且不超过 now+60000；
//   5. 内部不写日志、不联网、不读凭据。

import * as nodeFs from 'node:fs'
import * as nodePath from 'node:path'
import { homedir } from 'node:os'

export const SCHEMA_VERSION = 2
export const VALID_KINDS = Object.freeze(['success', 'approval', 'needs-input', 'error', 'idle'])
export const DEFAULT_MAX_ITEMS = 200
export const DEFAULT_RETENTION_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000
const TITLE_LIMIT = 200
const SUBTITLE_LIMIT = 300
const TS_FUTURE_SLACK = 60 * 1000
const SESSION_RE = /^[A-Za-z0-9_.:-]{1,200}$/
export const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/
// 投递结果（可选字段，向后兼容）：旧文件没有它，读出来就是 undefined。
export const VALID_RESULTS = Object.freeze(['delivered', 'suppressed', 'failed', 'timeout'])
// Webhook 投递结果（0.7.2+，可选字段，向后兼容）：只存离散状态，绝不存 URL/主机/错误体/密钥。
export const VALID_WEBHOOK_RESULTS = Object.freeze(['sent', 'failed', 'timeout', 'dropped'])
// 0.8.0: 抑制原因离散白名单（可选字段，向后兼容）：仅用于本地洞察统计。
export const VALID_SUPPRESSED_REASONS = Object.freeze([
  'focus', 'quiet', 'snooze', 'muted', 'dnd', 'rate', 'kind', 'workspace-urgent-only', 'min-duration',
])
export const MAX_RESPONSE_MS = DAY_MS
export const ALLOWED_KEYS = Object.freeze([
  'id', 'ts', 'kind', 'title', 'subtitle', 'sessionId', 'result', 'webhookResult', 'responseMs', 'suppressedReason',
])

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
// 合法 id 原样保留；缺失/非法 id 由调用方在去重上下文里生成（保证唯一且确定）。
function sanitizeItem(item, upperTs) {
  if (!isPlainObject(item)) return null
  if (!VALID_KINDS.includes(item.kind)) return null
  if (!Number.isInteger(item.ts) || item.ts < 0 || item.ts > upperTs) return null

  const out = {}
  if (typeof item.id === 'string' && ID_RE.test(item.id)) out.id = item.id
  out.ts = item.ts
  out.kind = item.kind
  out.title = typeof item.title === 'string' ? item.title.slice(0, TITLE_LIMIT) : ''
  out.subtitle = typeof item.subtitle === 'string' ? item.subtitle.slice(0, SUBTITLE_LIMIT) : ''
  if (typeof item.sessionId === 'string' && SESSION_RE.test(item.sessionId)) {
    out.sessionId = item.sessionId
  }
  if (typeof item.result === 'string' && VALID_RESULTS.includes(item.result)) {
    out.result = item.result
  }
  if (typeof item.webhookResult === 'string' && VALID_WEBHOOK_RESULTS.includes(item.webhookResult)) {
    out.webhookResult = item.webhookResult
  }
  if (typeof item.responseMs === 'number' && Number.isFinite(item.responseMs) && item.responseMs >= 0) {
    out.responseMs = Math.min(MAX_RESPONSE_MS, Math.round(item.responseMs))
  }
  if (typeof item.suppressedReason === 'string' && VALID_SUPPRESSED_REASONS.includes(item.suppressedReason)) {
    out.suppressedReason = item.suppressedReason
  }
  // 只输出白名单键，天然挡掉 token / apiKey / password / __proto__ 等。
  for (const k of Object.keys(out)) {
    if (!ALLOWED_KEYS.includes(k)) delete out[k]
  }
  return out
}

// 旧文件迁移：给缺失/重复/非法 id 的条目分配确定性稳定 id（同文件重读结果一致且唯一）。
// 以原始文件下标与 ts 构造候选，并避开文件里所有已声明的合法 id。
function assignLegacyIds(rawItems) {
  const staged = []
  const reserved = new Set()
  for (let i = 0; i < rawItems.length; i += 1) {
    const it = sanitizeItem(rawItems[i], Number.MAX_SAFE_INTEGER)
    if (!it) continue
    staged.push({ it, index: i })
    if (it.id) reserved.add(it.id)
  }
  const used = new Set()
  const out = []
  for (const { it, index } of staged) {
    if (it.id && !used.has(it.id)) {
      used.add(it.id)
      out.push(it)
      continue
    }
    const base = `h_${it.ts}_${index}`
    let candidate = base
    let n = 0
    while (used.has(candidate) || reserved.has(candidate)) {
      n += 1
      candidate = `${base}_${n}`
    }
    it.id = candidate
    used.add(candidate)
    out.push(it)
  }
  return out
}

function sortTruncate(arr, maxItems) {
  return arr.slice().sort((a, b) => b.ts - a.ts).slice(0, maxItems)
}

function filterAndSortItems(rawItems, opts) {
  let out = rawItems.slice().sort((a, b) => b.ts - a.ts)
  if (isPlainObject(opts)) {
    if (typeof opts.before === 'number' && Number.isFinite(opts.before)) {
      const before = opts.before
      out = out.filter((it) => it.ts < before)
    }
    if (typeof opts.kind === 'string' && opts.kind.length > 0) {
      out = out.filter((it) => VALID_KINDS.includes(opts.kind) && it.kind === opts.kind)
    }
    if (typeof opts.sessionId === 'string' && opts.sessionId.length > 0) {
      out = out.filter((it) => it.sessionId === opts.sessionId)
    }
    if (typeof opts.webhookResult === 'string' && opts.webhookResult.length > 0) {
      out = out.filter((it) => VALID_WEBHOOK_RESULTS.includes(opts.webhookResult) && it.webhookResult === opts.webhookResult)
    }
    if (typeof opts.q === 'string' && opts.q.length > 0) {
      const q = opts.q.toLowerCase()
      out = out.filter((it) => {
        const fields = [it.title, it.subtitle, it.sessionId]
        return fields.some((f) => typeof f === 'string' && f.toLowerCase().includes(q))
      })
    }
    if (Number.isInteger(opts.limit) && opts.limit > 0) {
      out = out.slice(0, opts.limit)
    }
  }
  return out
}

function pickWhitelistedEntry(it) {
  const out = {}
  for (const k of ALLOWED_KEYS) {
    if (it[k] !== undefined) out[k] = it[k]
  }
  return out
}

function escapeMarkdownCell(raw) {
  return String(raw ?? '')
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\|/g, '\\|')
    .trim()
}

// 0.8.0: 纯函数计算本地 N 天通知洞察（零敏感字段外泄，中位数对奇/偶样本精确取整）。
export function computeHistoryInsights(rawItems, { now = Date.now(), windowDays = DEFAULT_RETENTION_DAYS } = {}) {
  const days = Number.isFinite(Number(windowDays)) && Number(windowDays) > 0
    ? Number(windowDays)
    : DEFAULT_RETENTION_DAYS
  const nowTs = Number.isFinite(Number(now)) ? Number(now) : Date.now()
  const minTs = nowTs - days * DAY_MS
  const maxTs = nowTs + TS_FUTURE_SLACK

  const byKind = { success: 0, approval: 0, 'needs-input': 0, error: 0, idle: 0 }
  const suppressedByReason = {}
  let total = 0
  let delivered = 0
  let suppressed = 0
  let failed = 0
  let timeout = 0
  let webhookSent = 0
  let webhookFailed = 0
  let webhookTimeout = 0
  let webhookDropped = 0
  const approvalResponseSamples = []

  const list = Array.isArray(rawItems) ? rawItems : []
  for (const raw of list) {
    const it = sanitizeItem(raw, maxTs)
    if (!it || it.ts < minTs) continue

    total += 1
    byKind[it.kind] += 1

    if (it.result === 'delivered') delivered += 1
    else if (it.result === 'suppressed') suppressed += 1
    else if (it.result === 'failed') failed += 1
    else if (it.result === 'timeout') timeout += 1

    if (it.suppressedReason) {
      suppressedByReason[it.suppressedReason] = (suppressedByReason[it.suppressedReason] || 0) + 1
    }

    if (it.webhookResult === 'sent') webhookSent += 1
    else if (it.webhookResult === 'failed') webhookFailed += 1
    else if (it.webhookResult === 'timeout') webhookTimeout += 1
    else if (it.webhookResult === 'dropped') webhookDropped += 1

    if (it.kind === 'approval' && typeof it.responseMs === 'number') {
      approvalResponseSamples.push(it.responseMs)
    }
  }

  approvalResponseSamples.sort((a, b) => a - b)
  const approvalResponseCount = approvalResponseSamples.length
  let medianApprovalResponseMs = null
  if (approvalResponseCount > 0) {
    const mid = Math.floor(approvalResponseCount / 2)
    medianApprovalResponseMs = approvalResponseCount % 2 === 1
      ? approvalResponseSamples[mid]
      : Math.round((approvalResponseSamples[mid - 1] + approvalResponseSamples[mid]) / 2)
  }

  return {
    windowDays: days,
    total,
    delivered,
    suppressed,
    failed,
    timeout,
    byKind,
    suppressedByReason,
    webhookSent,
    webhookFailed,
    webhookTimeout,
    webhookDropped,
    approvalResponseCount,
    medianApprovalResponseMs,
  }
}

// 0.8.0: 纯函数导出脱敏 Markdown 表格（复用严格白名单与过滤规则，绝不泄露 URL/密钥/路径/正文）。
export function exportHistoryMarkdown(rawItems, opts = {}) {
  const safeOpts = isPlainObject(opts) ? opts : {}
  const days = Number.isFinite(Number(safeOpts.windowDays)) && Number(safeOpts.windowDays) > 0
    ? Number(safeOpts.windowDays)
    : DEFAULT_RETENTION_DAYS
  const cleaned = []
  if (Array.isArray(rawItems)) {
    for (const raw of rawItems) {
      const it = sanitizeItem(raw, Number.MAX_SAFE_INTEGER)
      if (it) cleaned.push(pickWhitelistedEntry(it))
    }
  }
  const rows = filterAndSortItems(cleaned, safeOpts)
  const lines = [
    `# Notification History (${rows.length} items, last ${days}d)`,
    '',
    '| Time | Kind | Result | Webhook | Title |',
    '| --- | --- | --- | --- | --- |',
  ]
  for (const it of rows) {
    const timeCell = new Date(it.ts).toISOString()
    const kindCell = escapeMarkdownCell(it.kind)
    const resultCell = it.result
      ? escapeMarkdownCell(it.result === 'suppressed' && it.suppressedReason ? `${it.result} (${it.suppressedReason})` : it.result)
      : '-'
    const webhookCell = it.webhookResult ? escapeMarkdownCell(it.webhookResult) : '-'
    const titleCell = escapeMarkdownCell(it.title) || '-'
    lines.push(`| ${timeCell} | ${kindCell} | ${resultCell} | ${webhookCell} | ${titleCell} |`)
  }
  return lines.join('\n')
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
  let idCounter = 0
  let items = []
  let queue = Promise.resolve() // 写入串行化：并发 add/remove/clear 不会互相踩踏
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
    const json = JSON.stringify({ v: SCHEMA_VERSION, items: listItems })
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

  const empty = () => ({ v: SCHEMA_VERSION, items: [] })

  function activeItems() {
    const cutoff = currentTime() - retention * DAY_MS
    return items.filter((it) => it.ts >= cutoff)
  }

  function activeCount() {
    return activeItems().length
  }

  // 为新增条目生成唯一 id：调用方提供且未占用则保留，否则单调生成并避开现有全部 id。
  function assignNewId(clean) {
    const used = new Set()
    for (const it of items) {
      if (it && typeof it.id === 'string') used.add(it.id)
    }
    if (typeof clean.id === 'string' && ID_RE.test(clean.id) && !used.has(clean.id)) return clean.id
    let candidate = ''
    do {
      idCounter += 1
      candidate = `h_${clean.ts}_${idCounter}`
    } while (used.has(candidate) || !ID_RE.test(candidate))
    return candidate
  }

  // 实际读盘（不排队）：load 与 add/update/remove 的失败恢复共用。调用方必须保证已在写队列内串行执行，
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
      // 兼容 v1 / v2 / 未带版本的 { items: [...] }；null / [] / 字符串 / { foo: 1 } 仍视为损坏。
      if (!isPlainObject(parsed) || !Array.isArray(parsed.items)) {
        items = []; readFailed = true; return empty() // null / [] / 字符串 / 非数组 items
      }
      readFailed = false // 读到合法结构 = 恢复，允许后续写入
      const cutoff = currentTime() - retention * DAY_MS
      const withIds = assignLegacyIds(parsed.items)
      const cleaned = withIds.filter((it) => it.ts >= cutoff)
      items = sortTruncate(cleaned, limit)
      return { v: SCHEMA_VERSION, items: items.slice() }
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
      const finalId = assignNewId(clean)
      const base = { ...clean }
      delete base.id
      const withId = { id: finalId, ...base }
      // 死角审查 P3-5：保留期过滤过去只在 load 做，长运行进程里 add 落盘的
      // 旧条目永不过期、界面承诺的"7 天"在显示与落盘两侧都要成立。
      const cutoff = currentTime() - retention * DAY_MS
      const next = sortTruncate([...items, withId].filter((it) => it.ts >= cutoff), limit)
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

  // 删除单条：按 id 精确定位；串行化、原子写、遵守 readFailed 保护，永不 throw。
  // 返回 { removed, count }，count 为剩余未过期条目数。
  function remove(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) {
      return Promise.resolve({ removed: false, count: activeCount() })
    }
    if (!everLoaded && !loadInFlight) void load()
    const job = queue.then(async () => {
      try {
        if (readFailed) {
          await readFromDisk()
          if (readFailed) return { removed: false, count: items.length }
        }
        const idx = items.findIndex((it) => it.id === id)
        if (idx < 0) return { removed: false, count: activeCount() }
        const next = items.slice()
        next.splice(idx, 1)
        const ok = await writeItems(next)
        if (!ok) return { removed: false, count: activeCount() }
        items = next
        return { removed: true, count: activeCount() }
      } catch {
        return { removed: false, count: activeCount() }
      }
    })
    queue = job.catch(() => true)
    return job
  }

  // 解析更新定位条件：有非空 id 时按 id 精确匹配（即使 ts/kind 缺失）；
  // 否则维持旧版 { ts, kind, sessionId } 回退匹配。
  function buildMatcher(match) {
    const ref = match && typeof match === 'object' ? match : {}
    if (typeof ref.id === 'string' && ref.id.length > 0) {
      return { byId: true, id: ref.id }
    }
    if (!Number.isInteger(ref.ts) || !VALID_KINDS.includes(ref.kind)) return null
    const matchSid = typeof ref.sessionId === 'string' && SESSION_RE.test(ref.sessionId) ? ref.sessionId : undefined
    return { byId: false, ts: ref.ts, kind: ref.kind, sessionId: matchSid }
  }

  function findMatchIndex(m) {
    if (m.byId) return items.findIndex((it) => it.id === m.id)
    return items.findIndex((it) => it.ts === m.ts && it.kind === m.kind
      && (m.sessionId === undefined || it.sessionId === m.sessionId))
  }

  // 补录投递结果（可选字段，向后兼容）：add 时还不知道真实结果，投递结束后再回填。
  // 优先按 id 定位；无 id 时回退 ts+kind(+sessionId)。找不到（被截断/已清空/损坏保护）返回 false，绝不 throw。
  function updateResult(match, result) {
    if (!VALID_RESULTS.includes(String(result))) return Promise.resolve(false)
    const m = buildMatcher(match)
    if (!m) return Promise.resolve(false)
    if (!everLoaded && !loadInFlight) void load()
    const job = queue.then(async () => {
      if (readFailed) {
        await readFromDisk() // 与 add 同口径：读失败时绝不用空基线覆盖磁盘历史
        if (readFailed) return false
      }
      const idx = findMatchIndex(m)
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
    if (!VALID_WEBHOOK_RESULTS.includes(String(webhookResult))) return Promise.resolve(false)
    const m = buildMatcher(match)
    if (!m) return Promise.resolve(false)
    if (!everLoaded && !loadInFlight) void load()
    const job = queue.then(async () => {
      if (readFailed) {
        await readFromDisk()
        if (readFailed) return false
      }
      const idx = findMatchIndex(m)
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
  // opts 可选过滤：limit / before / kind / sessionId / webhookResult / q（不区分大小写子串）。
  function list(opts) {
    return filterAndSortItems(activeItems(), opts).map((it) => ({ ...it }))
  }

  // 导出：内部走 list(opts)，只输出白名单字段的新副本，并包成稳定 JSON 信封。
  // 绝不含 URL / 密钥 / 请求头 / 原始错误 / 用户路径。
  function exportEntries(opts) {
    const exported = list(opts).map(pickWhitelistedEntry)
    return {
      v: SCHEMA_VERSION,
      exportedAt: new Date(currentTime()).toISOString(),
      count: exported.length,
      items: exported,
    }
  }

  // 0.8.0: 导出脱敏 Markdown 表格（与 exportEntries 共享白名单与过滤规则）。
  function exportMarkdown(opts) {
    const exported = exportEntries(opts)
    const windowDays = isPlainObject(opts) && Number.isFinite(Number(opts.windowDays)) && Number(opts.windowDays) > 0
      ? Number(opts.windowDays)
      : retention
    return exportHistoryMarkdown(exported.items, { windowDays })
  }

  // 0.8.0: 补录审批响应耗时（毫秒，0..MAX_RESPONSE_MS），定位最近一条未记录 responseMs 的审批条目。
  function updateResponseMs(opts) {
    if (!opts || typeof opts !== 'object') return Promise.resolve(false)
    const raw = opts.responseMs
    if (typeof raw !== 'number' && typeof raw !== 'string') return Promise.resolve(false)
    const num = Number(raw)
    if (!Number.isFinite(num) || num < 0) return Promise.resolve(false)
    const clamped = Math.round(Math.min(MAX_RESPONSE_MS, Math.max(0, num)))
    const sessionId = typeof opts.sessionId === 'string' && opts.sessionId ? opts.sessionId : undefined
    if (!everLoaded && !loadInFlight) void load()
    const job = queue.then(async () => {
      if (readFailed) {
        await readFromDisk()
        if (readFailed) return false
      }
      let bestIdx = -1
      let bestTs = -1
      for (let i = 0; i < items.length; i++) {
        const it = items[i]
        if (!it || it.kind !== 'approval' || it.responseMs !== undefined) continue
        if (sessionId !== undefined && it.sessionId !== sessionId) continue
        const ts = Number.isFinite(it.ts) ? it.ts : 0
        if (ts >= bestTs) { bestTs = ts; bestIdx = i }
      }
      if (bestIdx < 0) return false
      const next = items.slice()
      next[bestIdx] = { ...next[bestIdx], responseMs: clamped }
      const ok = await writeItems(next)
      if (ok) items = next
      return ok
    })
    queue = job.catch(() => true)
    return job
  }

  return {
    filePath: target, load, add, clear, list, remove, exportEntries, exportMarkdown, updateResult, updateWebhookResult, updateResponseMs,
    // 诊断用：最近一次读盘是否失败（损坏/被锁）。调用方据此把"空历史"与"读失败"分开显示。
    get readFailed() { return readFailed },
  }
}
