// origin: opencode-agent/hy4-flash-free | 2026-11-26T11:30:00+08:00 | 暂停按钮可测试核心：URL/动作解析、白名单、令牌、toast actions XML、动作文件路径

// pause-actions.js —— 暂停按钮的「纯逻辑核心」。
//
// 设计原则（见 docs/PAUSE-BUTTON-IMPLEMENTATION.md）：
//   1. 零副作用：本模块不 spawn、不写文件、不弹 toast、不碰注册表。
//   2. 已按用户要求撤下：Host 加载后强制 PAUSE_BUTTONS=false，UI 控件亦已移除。
//      本文件保留为代码层历史产物，勿恢复 5 个 toast 按钮。
//   3. 严格白名单：op ∈ {snooze,off,on}，minutes ∈ {10,30,60,120,720}。
//   4. 一次性令牌：createTokenVerifier 可注入 now / random / issued，便于单测重放。
//   5. 文件动作通道：handler 写动作 JSON 到 %TEMP%，插件读后校验再应用；
//      不新增任何无鉴权 HTTP 路由。
//
// 所有涉及时间/路径/随机数的入口都允许注入，测试可完全确定性。

import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// ---- 常量白名单（改动这里必须同步 notify-action-handler.ps1）----
export const ALLOWED_OPS = ['snooze', 'off', 'on']
export const ALLOWED_MINUTES = [10, 30, 60, 120, 720]
export const MAX_ACTIONS = 5 // Windows toast 最多 5 个按钮（实证见 PAUSE-BUTTON-EVIDENCE.md）
export const ACTION_FILE_NAME = 'dsh-notify-action.json'
export const TOKEN_TTL_MS = 5 * 60 * 1000

export const ACTION_LABELS = {
  10: '10 分钟',
  30: '30 分钟',
  60: '1 小时',
  120: '2 小时',
  720: '12 小时',
  off: '永久关闭',
  on: '恢复通知',
}

// 默认关闭：只有 DSH_NOTIFICATION_PAUSE_BUTTONS=1 才生效。
export function isPauseButtonsEnabled(env = process.env) {
  return env?.DSH_NOTIFICATION_PAUSE_BUTTONS === '1'
}

// .NET System.Security.SecurityElement::Escape 的等价语义：
// 先转义 &，再转义 < > " '（顺序不可换，否则会产生 &amp;lt;）。
export function securityElementEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

// Token shape MUST match approval-actions.js TOKEN_RE and notify-action-handler.ps1 (16..128).
function isTokenShape(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(token)
}

// 数字分钟归一化：只接受白名单里的整数（字符串 '010' 会被归一为 10，仍属白名单值）。
function coerceMinutes(raw) {
  if (typeof raw === 'number' && Number.isInteger(raw)) {
    return ALLOWED_MINUTES.includes(raw) ? raw : null
  }
  if (typeof raw === 'string' && /^\d{1,4}$/.test(raw)) {
    const n = Number(raw)
    return ALLOWED_MINUTES.includes(n) ? n : null
  }
  return null
}

function safeDecode(raw) {
  try { return decodeURIComponent(raw) } catch { return raw }
}

// dshnotify://act?op=snooze&m=10&t=TOKEN → 'op=snooze&m=10&t=TOKEN'
// 只认 dshnotify: 协议；空 head 允许测试直接传 '?op=...'。
export function extractQuery(url) {
  const s = String(url ?? '')
  const i = s.indexOf('?')
  if (i < 0) return null
  const head = s.slice(0, i)
  if (head && !/^dshnotify:\/\//i.test(head)) return null
  return s.slice(i + 1)
}

export function parseQuery(query) {
  const out = Object.create(null)
  const q = String(query ?? '')
  if (!q) return out
  for (const pair of q.split('&')) {
    if (!pair) continue
    const eq = pair.indexOf('=')
    const k = eq < 0 ? pair : pair.slice(0, eq)
    const v = eq < 0 ? '' : pair.slice(eq + 1)
    out[safeDecode(k)] = safeDecode(v)
  }
  return out
}

// 统一归一化：URL query 用 {op,m,t}，动作文件 JSON 用 {op,minutes,token}。
// 两者都接受，后续 validateAction 只认一种形状。
export function parseActionObject(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const op = typeof obj.op === 'string' ? obj.op : null
  const rawMinutes = obj.minutes !== undefined ? obj.minutes : obj.m
  const minutes = coerceMinutes(rawMinutes)
  const rawToken = obj.token !== undefined ? obj.token : obj.t
  const token = typeof rawToken === 'string' ? rawToken : null
  // k/askedId 只用于审批"拒绝"动作；其余动作不带也不会受影响
  const rawKey = obj.key !== undefined ? obj.key : obj.k
  const key = typeof rawKey === 'string' ? rawKey : null
  return { op, minutes, token, key }
}

export function parseActionUrl(url) {
  const query = extractQuery(url)
  return query === null ? null : parseActionObject(parseQuery(query))
}

// 插件侧读动作文件：限长 + JSON.parse + 归一化；任何异常返回 null（fail-closed）。
export function parseActionFile(raw, { maxBytes = 2048 } = {}) {
  const text = typeof raw === 'string' ? raw : String(raw ?? '')
  if (!text || text.length > maxBytes) return null
  let obj
  try { obj = JSON.parse(text) } catch { return null }
  return parseActionObject(obj)
}

// 校验 + 消费令牌。verifier 可选：不传时只做令牌形状检查；
// 传入时 consume 一次即销毁，重放必失败。
export function validateAction(parsed, opts = {}) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'malformed' }
  }
  const op = parsed.op
  if (!ALLOWED_OPS.includes(op)) return { ok: false, reason: 'bad-op' }

  let minutes = null
  if (op === 'snooze') {
    minutes = coerceMinutes(parsed.minutes)
    if (minutes === null) return { ok: false, reason: 'bad-minutes' }
  }

  const token = typeof parsed.token === 'string' ? parsed.token : null
  const verifier = opts.verifier
  if (verifier && typeof verifier.consume === 'function') {
    if (!verifier.consume(token, opts.now)) return { ok: false, reason: 'bad-token' }
  } else if (!isTokenShape(token)) {
    return { ok: false, reason: 'bad-token' }
  }
  return { ok: true, action: { op, minutes, token } }
}

export function validateActionFile(raw, opts = {}) {
  return validateAction(parseActionFile(raw, opts), opts)
}

function defaultRandom() {
  const g = globalThis.crypto
  if (g && typeof g.randomUUID === 'function') return g.randomUUID().replace(/-/g, '')
  return randomBytes(16).toString('hex')
}

// 一次性令牌：短 TTL，伪造的最坏后果只是给自己静音，绝不授予能力。
// now / random / issued 全部可注入，测试可模拟重放与过期。
export function createTokenVerifier({
  now = () => Date.now(),
  ttlMs = TOKEN_TTL_MS,
  random = defaultRandom,
  issued = new Map(), // token -> expiresAt(ms)
} = {}) {
  const clock = () => {
    const n = Number(now())
    return Number.isFinite(n) ? n : Date.now()
  }
  const prune = (at) => {
    for (const [k, exp] of issued) if (!(Number(at) < Number(exp))) issued.delete(k)
  }
  return {
    issue(at = clock()) {
      const t = Number(at)
      prune(t)
      const generated = String(random()).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128)
      let token = isTokenShape(generated) ? generated : ''
      if (!token) {
        const seed = ('tok' + t.toString(36) + randomBytes(16).toString('hex')).replace(/[^A-Za-z0-9_-]/g, '')
        token = seed.slice(0, 128)
        while (token.length < 16) token += '0'
      }
      issued.set(token, t + ttlMs)
      return token
    },
    consume(token, at = clock()) {
      if (!isTokenShape(token)) return false
      const exp = issued.get(token)
      if (exp === undefined) return false
      issued.delete(token) // 先销毁：无论是否过期，重放一律失败
      return Number(at) < Number(exp)
    },
    prune,
    size() { return issued.size },
    pending() { return [...issued.keys()] },
  }
}

export function buildActionUrl({ op, minutes = null, token }) {
  if (!ALLOWED_OPS.includes(op)) throw new RangeError('op not whitelisted: ' + op)
  let url = 'dshnotify://act?op=' + op
  if (op === 'snooze') {
    const m = coerceMinutes(minutes)
    if (m === null) throw new RangeError('minutes not whitelisted: ' + minutes)
    url += '&m=' + m
  }
  url += '&t=' + encodeURIComponent(String(token ?? ''))
  return url
}

// 默认 4 个时长 + 永久关闭 = 5 个按钮（Windows 上限）。
// 需要 720（12 小时）时用 { durations:[10,30,60,120,720], includeOff:false }。
export function buildToastActions({
  token,
  durations = [10, 30, 60, 120],
  includeOff = true,
  includeOn = false,
} = {}) {
  if (!isTokenShape(token)) return [] // fail-closed：无合法令牌就不给 toast 加按钮
  const specs = []
  for (const d of durations) {
    const m = coerceMinutes(d)
    if (m !== null && !specs.some(s => s.op === 'snooze' && s.minutes === m)) {
      specs.push({ op: 'snooze', minutes: m, label: ACTION_LABELS[m] })
    }
  }
  if (includeOff) specs.push({ op: 'off', minutes: null, label: ACTION_LABELS.off })
  if (includeOn) specs.push({ op: 'on', minutes: null, label: ACTION_LABELS.on })
  return specs.slice(0, MAX_ACTIONS).map(s => ({
    op: s.op,
    minutes: s.minutes,
    label: s.label,
    activationType: 'protocol',
    arguments: buildActionUrl({ op: s.op, minutes: s.minutes, token }),
  }))
}

// 动作对象 → toast <actions> XML。属性值全部走 SecurityElement::Escape 等价转义。
export function formatActionXml(actions) {
  if (!Array.isArray(actions) || actions.length === 0) return ''
  const lines = ['<actions>']
  let count = 0
  for (const a of actions.slice(0, MAX_ACTIONS)) {
    if (!a || !ALLOWED_OPS.includes(a.op)) continue
    if (a.op === 'snooze' && coerceMinutes(a.minutes) === null) continue
    const label = (typeof a.label === 'string' && a.label)
      ? a.label
      : (a.op === 'snooze' ? ACTION_LABELS[a.minutes] : ACTION_LABELS[a.op])
    let args = typeof a.arguments === 'string' ? a.arguments : ''
    if (!args) {
      try { args = buildActionUrl({ op: a.op, minutes: a.minutes, token: a.token }) } catch { continue }
    }
    if (!label || !args) continue
    lines.push(
      '  <action activationType="protocol" arguments="' + securityElementEscape(args) +
      '" content="' + securityElementEscape(label) + '"/>',
    )
    count++
  }
  if (count === 0) return ''
  lines.push('</actions>')
  return lines.join('\n')
}

// F-15: action mailbox directory resolution. On POSIX never fall back to the
// current working directory (the Host cwd can be read-only or arbitrary): prefer
// TMPDIR, then the platform temp env vars, then os.tmpdir(). Windows keeps TEMP first.
export function resolveActionTempDir({ env = process.env, platform = process.platform } = {}) {
  const e = env && typeof env === 'object' ? env : process.env
  const p = typeof platform === 'string' && platform ? platform : process.platform
  const pick = (...values) => {
    for (const value of values) {
      if (typeof value === 'string' && value) return value
    }
    return ''
  }
  if (p === 'win32') return pick(e.TEMP, e.TMP) || tmpdir()
  return pick(e.TMPDIR, e.TMP, e.TEMP) || tmpdir()
}

// 文件动作通道路径约定：handler 与插件必须用同一个 %TEMP% 文件名。
export function actionFilePath({ temp = resolveActionTempDir(), name = ACTION_FILE_NAME } = {}) {
  return join(temp, name)
}

export function actionTempFilePath({
  temp = resolveActionTempDir(),
  pid = process.pid,
  name = ACTION_FILE_NAME,
} = {}) {
  return join(temp, name + '.tmp.' + pid)
}
