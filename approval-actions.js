// origin: opencode-agent/hy4-flash-free | 2026-11-27T09:09:18+08:00 | approval-notification actions: one-time bound tokens, reject/open/approve ops, strict XML/URL builders

// Approval toast actions. HISTORY: this module used to be navigation-only and
// explicitly refused to grant. On 2026-11-27 the USER explicitly authorized
// overriding that red line: a real in-toast "approve once" action now exists.
// Consequences of that authorization (do not "fix" them back):
//   - approve now produces an allowed-once decision in the Host;
//   - a forged/spoofed approve click is therefore accepted -- the original
//     forensic objection (approval/asked carries no tool arguments) is waived
//     by binding the token to askedId+callId+sessionId+toolName+argsHash;
//   - this module NEVER calls ctx.approval.decide() or ctx.approval.request();
//     the Host resolves the outcome inside the existing approval waterfall.
// Supported ops:
//   - reject:  FAIL-DIRECTION op validated by a one-time token (2026-11-26)
//   - open:    dsh://open navigation only, focuses DSH for in-app confirmation
//   - approve: allowed-once, one-time token, TTL <= 120 s, strict 5-field binding
//
// Source-forensic basis (app.asar, read-only, 2026-11-26):
//   @deepseek-ai/dsh-user-approval/src/types.ts:62-76  ApprovalRequestEvent
//     carries agent / toolName / callId? / reason? / displayReason? / signal?
//     -- NO tool arguments. The user waived this objection on 2026-11-27.
//   @deepseek-ai/dsh-user-approval/src/index.ts:293-318  decide() is PRIVATE,
//     dispatches ctx.waterfall('approval/request', ...) and normalises any
//     non-vocabulary answer to 'unavailable'. No public 'approval/decide' API.
//   README.md:166 / docs/subsystems/approval.md:53 state the request omits tool
//     arguments; the Host must supply them from the tool/call event by callId.

import { randomBytes as nodeRandomBytes } from 'node:crypto'
import { resolveLocale, th } from './i18n.js'

/** Legacy navigation op. Frozen: validateApprovalAction still only accepts this. */
export const OP_OPEN_APPROVAL = 'open-approval'
export const ALLOWED_OPS = Object.freeze([OP_OPEN_APPROVAL])

/**
 * 2026-11-27 用户明确授权：通知内真就地批准。
 * APPROVE_OP is intentionally NOT part of ALLOWED_OPS: legacy navigation
 * validation stays closed; approve has its own validator with a 5-field binding.
 */
export const APPROVE_OP = 'approve'
export const APPROVE_TOKEN_TTL_MS = 120 * 1000

/**
 * One-time token lifetime: 30 minutes.
 *
 * It used to be 2 minutes, which made the whole in-toast reject button useless for
 * the user it is meant for. Measured on the real machine 2026-11-26: the approval
 * fired while the user was away, they came back and clicked "拒绝", and by then the
 * token had expired -- the click silently did nothing and the app card stayed open.
 *
 * A longer window grants nothing extra: this token can only ever produce 'rejected'
 * (never a grant), it is bound to exactly one askedId, and approval/decided revokes
 * it immediately (`revokeKey`). The TTL is only a backstop for approvals that are
 * never decided at all, so it should match a realistic "away, come back, click" gap.
 */
export const MAX_TTL_MS = 30 * 60 * 1000
export const DEFAULT_TTL_MS = MAX_TTL_MS

/** Callback used by a validated action. Navigation only -- never an outcome. */
export const NAVIGATION_TARGET = Object.freeze({ kind: 'open-approval-card' })

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/
const KEY_RE = /^[A-Za-z0-9_.:-]{1,200}$/
const OP_RE = /^[a-z][a-z0-9-]{0,31}$/
const TOOL_NAME_RE = /^[A-Za-z0-9_.-]{1,80}$/
const ARGS_HASH_RE = /^[a-f0-9]{16}$/
const MAX_ACTIONS = 1
const APPROVE_BINDING_FIELDS = Object.freeze(['callId', 'sessionId', 'toolName', 'argsHash'])

/** Strict URL shape shared with the PowerShell protocol handler. */
const NOTIFY_URL_RE = /^dshnotify:\/\/act\?op=([^&#/?]+)&token=([^&#/?]+)&t=([^&#/?]+)$/

// 多语言（i18n P1）：审批按钮文案的生效语言。index.js 在接受 client 上报的
// languageEffective 后调用 setApprovalLocale 同步进来；各 builder 也接受可选
// locale 选项覆盖（优先）。两者都缺时回退 'zh'（改造前行为，保旧测试逐字绿）。
let approvalLocale = 'zh'

/**
 * 同步宿主生效语言（P3-1）：统一走 resolveLocale(raw, null)——命中已注册 id 才接受，
 * 映射不到（null）忽略、保持当前生效语言不变。返回实际生效值。
 */
export function setApprovalLocale(locale) {
  const hit = resolveLocale(locale, null)
  if (hit) approvalLocale = hit
  return approvalLocale
}

function resolveButtonLocale(locale) {
  const hit = resolveLocale(locale, null)
  return hit || approvalLocale
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validKey(key) {
  return typeof key === 'string' && KEY_RE.test(key)
}

function validTokenShape(token) {
  return typeof token === 'string' && TOKEN_RE.test(token)
}

function randomToken(randomBytes) {
  const buf = randomBytes(24)
  if (!buf || typeof buf.toString !== 'function') return ''
  return buf.toString('base64url')
}

/** Strict own-key-set + strictly-equal-values comparison (no coercion, no prototypes). */
function sameBinding(a, b) {
  if (!isPlainObject(a) || !isPlainObject(b)) return false
  const ak = Reflect.ownKeys(a)
  const bk = Reflect.ownKeys(b)
  if (ak.length !== bk.length) return false
  for (const k of ak) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false
    if (a[k] !== b[k]) return false
  }
  return true
}

/** Exact shape required for an approve binding: five fields, no extras. */
function validApproveBinding(binding) {
  if (!isPlainObject(binding)) return false
  const keys = Reflect.ownKeys(binding)
  if (keys.length !== APPROVE_BINDING_FIELDS.length) return false
  if (!APPROVE_BINDING_FIELDS.every((f) => Object.prototype.hasOwnProperty.call(binding, f))) return false
  return validKey(binding.callId)
    && validKey(binding.sessionId)
    && TOOL_NAME_RE.test(binding.toolName)
    && ARGS_HASH_RE.test(binding.argsHash)
}

/**
 * Create an isolated, testable token store.
 *
 * `now` and `randomBytes` are injectable so tests are deterministic. Tokens
 * are one-time: consume() deletes them on success, and every failure path
 * returns false without throwing.
 */
export function createApprovalActionStore(options = {}) {
  const cfg = isPlainObject(options) ? options : {}
  const now = typeof cfg.now === 'function' ? cfg.now : Date.now
  const randomBytes = typeof cfg.randomBytes === 'function' ? cfg.randomBytes : nodeRandomBytes
  const defaultTtl = Number.isFinite(cfg.ttlMs) ? Math.min(MAX_TTL_MS, Math.max(1, cfg.ttlMs)) : DEFAULT_TTL_MS
  // per-store 硬上限（死角审查 P3）：approveStore 传 120s 后，任何调用方显式传大 TTL
  // 也不能放大到全局 30min——"批准 ≤120s"红线不能只靠调用方纪律。
  const maxTtl = Number.isFinite(cfg.maxTtlMs) ? Math.min(MAX_TTL_MS, Math.max(1, cfg.maxTtlMs)) : MAX_TTL_MS
  const maxEntries = Number.isFinite(cfg.maxEntries) ? Math.max(1, Math.min(4096, cfg.maxEntries)) : 512
  /** token -> { key, expiresAt, binding? } (binding added 2026-11-27 for approve) */
  const entries = new Map()

  function prune() {
    const t = Number(now())
    for (const [token, rec] of entries) {
      if (!Number.isFinite(rec.expiresAt) || t >= rec.expiresAt) entries.delete(token)
    }
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value
      if (oldest === undefined) break
      entries.delete(oldest)
    }
  }

  /**
   * Issue a random token bound to one approval key.
   * Optional third argument `binding` (2026-11-27) is stored by value and later
   * compared field-by-field by consume(). Returns '' on bad input.
   */
  function issue(key, ttlMs, binding) {
    try {
      if (!validKey(key)) return ''
      prune()
      const ttl = ttlMs === undefined ? defaultTtl : Number(ttlMs)
      if (!Number.isFinite(ttl) || ttl <= 0) return ''
      const token = randomToken(randomBytes)
      if (!validTokenShape(token) || entries.has(token)) return ''
      const expiresAt = Number(now()) + Math.min(maxTtl, ttl)
      if (!Number.isFinite(expiresAt)) return ''
      const storedBinding = isPlainObject(binding) ? { ...binding } : undefined
      entries.set(token, { key, expiresAt, binding: storedBinding })
      return token
    } catch {
      return '' // fail-closed: never throw into a cordis fiber
    }
  }

  /**
   * Consume a token. Returns true only for a fresh, unexpired, key-matching token.
   * Optional third argument `binding` must match the stored binding exactly
   * (same own keys, strictly equal values); a mismatch keeps the token usable.
   */
  function consume(token, key, binding) {
    try {
      if (!validTokenShape(token) || !validKey(key)) return false
      const rec = entries.get(token)
      if (!rec) return false
      const t = Number(now())
      if (!Number.isFinite(t) || !Number.isFinite(rec.expiresAt) || t >= rec.expiresAt) {
        entries.delete(token) // expired: burn it
        return false
      }
      if (rec.key !== key) return false // bound to a different approval: reject, keep token
      if (binding !== undefined && !sameBinding(rec.binding, binding)) return false // keep token
      entries.delete(token) // single use -- replay from here on is always false
      return true
    } catch {
      return false
    }
  }

  /**
   * Non-consuming validity check (死角审查 P3-2): same shape/expiry/key/binding
   * checks as consume(), but never deletes. Host peeks first and only consumes
   * once a deliverable waiter exists, so a click whose waiter is unavailable
   * (ambiguous pool / missing pending) does not burn the one-time token.
   */
  function peek(token, key, binding) {
    try {
      if (!validTokenShape(token) || !validKey(key)) return false
      const rec = entries.get(token)
      if (!rec) return false
      const t = Number(now())
      if (!Number.isFinite(t) || !Number.isFinite(rec.expiresAt) || t >= rec.expiresAt) return false
      if (rec.key !== key) return false
      if (binding !== undefined && !sameBinding(rec.binding, binding)) return false
      return true
    } catch {
      return false
    }
  }

  /** Revoke all tokens for a key (called on approval/decided). */
  function revokeKey(key) {
    try {
      if (!validKey(key)) return 0
      let n = 0
      for (const [token, rec] of entries) {
        if (rec.key === key) { entries.delete(token); n++ }
      }
      return n
    } catch {
      return 0
    }
  }

  return {
    issue,
    consume,
    peek,
    revokeKey,
    prune,
    get size() { return entries.size },
    /**
     * TEST / DIAGNOSTIC VIEW ONLY -- contains live one-time tokens.
     * NEVER write this to a log, toast body, model context or HTTP response.
     */
    snapshot() {
      const out = []
      for (const [token, rec] of entries) {
        out.push({ token, key: rec.key, expiresAt: rec.expiresAt, binding: rec.binding })
      }
      return out
    },
  }
}

// Module-level default store. Production callers (index.js) should create their
// own store and pass it explicitly; these helpers are convenience wrappers.
const defaultStore = createApprovalActionStore()

export function issueApprovalToken(key, ttlMs, deps = {}) {
  const store = isPlainObject(deps) && deps.store ? deps.store : defaultStore
  return store.issue(key, ttlMs)
}

export function consumeApprovalToken(token, key, deps = {}) {
  const store = isPlainObject(deps) && deps.store ? deps.store : defaultStore
  return store.consume(token, key)
}

/**
 * Authoritative validation. Returns a normalized navigation descriptor or a
 * fail-closed rejection. It NEVER returns an ApprovalOutcome and never
 * grants a capability. The token is consumed only on full success.
 */
export function validateApprovalAction(action, deps = {}) {
  try {
    if (!isPlainObject(action)) return { ok: false, reason: 'malformed-action' }
    const { op, token, key } = action
    if (typeof op !== 'string' || !OP_RE.test(op) || !ALLOWED_OPS.includes(op)) {
      return { ok: false, reason: 'op-not-allowed' }
    }
    if (!validTokenShape(token)) return { ok: false, reason: 'bad-token-shape' }
    if (!validKey(key)) return { ok: false, reason: 'bad-key' }
    const store = isPlainObject(deps) && deps.store ? deps.store : defaultStore
    const peekOnly = isPlainObject(deps) && deps.peekOnly === true
    const valid = peekOnly
      ? (typeof store.peek === 'function' ? store.peek(token, key) : false)
      : store.consume(token, key)
    if (!valid) return { ok: false, reason: 'token-invalid' }
    return { ok: true, op, key, navigate: NAVIGATION_TARGET, ...(peekOnly ? { peeked: true } : {}) }
  } catch {
    return { ok: false, reason: 'rejected' }
  }
}

/**
 * 2026-11-27 用户授权的 approve 校验：令牌必须同时绑定
 * askedId(key) + callId + sessionId + toolName + argsHash，TTL 由签发方限制到
 * <=120s，单次消费。成功只返回 {ok, op, key, binding}：没有 navigate/outcome，
 * 不产生 allowed-once 之外的任何文案，也绝不调用 decide/request。
 * 永不 throw。
 */
export function validateApproveAction(action, deps = {}) {
  try {
    if (!isPlainObject(action)) return { ok: false, reason: 'malformed-action' }
    const { op, token, key, callId, sessionId, toolName, argsHash } = action
    if (op !== APPROVE_OP) return { ok: false, reason: 'op-not-allowed' }
    if (!validTokenShape(token)) return { ok: false, reason: 'bad-token-shape' }
    if (!validKey(key)) return { ok: false, reason: 'bad-key' }
    const binding = { callId, sessionId, toolName, argsHash }
    if (!validApproveBinding(binding)) return { ok: false, reason: 'bad-binding' }
    const store = isPlainObject(deps) && deps.store ? deps.store : defaultStore
    const peekOnly = isPlainObject(deps) && deps.peekOnly === true
    const valid = peekOnly
      ? (typeof store.peek === 'function' ? store.peek(token, key, binding) : false)
      : store.consume(token, key, binding)
    if (!valid) return { ok: false, reason: 'token-invalid' }
    return { ok: true, op: APPROVE_OP, key, binding, ...(peekOnly ? { peeked: true } : {}) }
  } catch {
    return { ok: false, reason: 'rejected' }
  }
}

/** Build the (navigation-only) action list for one approval. */
export function buildApprovalActions({ askedId, token, label, locale } = {}) {
  try {
    if (!validKey(askedId) || !validTokenShape(token)) return Object.freeze([])
    const effLabel = label !== undefined ? label : th(resolveButtonLocale(locale), 'host.approval.open')
    if (typeof effLabel !== 'string' || effLabel.length === 0 || effLabel.length > 40) return Object.freeze([])
    return Object.freeze([Object.freeze({
      op: OP_OPEN_APPROVAL,
      token,
      key: askedId,
      label: effLabel,
    })])
  } catch {
    return Object.freeze([])
  }
}

/** Escape every character that could break a double-quoted XML attribute. */
export function escapeXmlAttribute(value) {
  // 死角审查 P3-12：只转义不够——XML 非法码点/孤立代理项会让整条 LoadXml 失败。
  // 与 index.js 的 xmlSafe 同口径先剥掉，再做属性转义。
  return String(value ?? '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * Build the Windows toast <actions> fragment.
 *
 * The fragment is ALREADY XML-escaped by this function: the integration must
 * inject it verbatim and must NOT run SecurityElement::Escape over it.
 * Returns '' (no actions at all) on any anomaly -- fail closed.
 *
 * @deprecated LEGACY / TEST-ONLY. No production caller in this repo uses this
 * builder: approval toasts are emitted by buildDecisionActionXml() and
 * buildFocusActionXml(). It only accepts ALLOWED_OPS (`open-approval`) and is
 * kept solely for export parity with legacy tests. Do NOT widen ALLOWED_OPS,
 * wire this into production, or relax its validation while keeping it exported.
 */
export function buildActionXml(actions) {
  try {
    if (!Array.isArray(actions) || actions.length === 0 || actions.length > MAX_ACTIONS) return ''
    let xml = '<actions>'
    for (const action of actions) {
      if (!isPlainObject(action)) return ''
      const { op, token, key, label } = action
      if (typeof op !== 'string' || !OP_RE.test(op) || !ALLOWED_OPS.includes(op)) return ''
      if (!validTokenShape(token) || !validKey(key)) return ''
      if (typeof label !== 'string' || label.length === 0 || label.length > 40) return ''
      // Canonical query order is part of the protocol contract.
      const query = 'op=' + encodeURIComponent(op)
        + '&token=' + encodeURIComponent(token)
        + '&t=' + encodeURIComponent(key)
      const uri = 'dshnotify://act?' + query
      xml += '<action activationType="protocol" arguments="' + escapeXmlAttribute(uri)
        + '" content="' + escapeXmlAttribute(label) + '"/>'
    }
    return xml + '</actions>'
  } catch {
    return ''
  }
}

/**
 * FINAL DESIGN (after adversarial audit 2026-11-26):
 * The in-toast approval button is a plain navigation action using the ALREADY
 * VERIFIED `dsh://open` protocol. No custom protocol, no handler process, no
 * HTTP loopback (which would be rejected 401/403 by requestRejection), and no
 * capability token is needed: focusing the DSH window grants nothing.
 *
 * DSH's `open-url` handler only matches `dsh://open` and calls
 * focusPrimaryWindow() -- it CANNOT jump to a specific approval card. The label
 * therefore says "回到 DSH 处理", not "打开审批卡片".
 */
export const FOCUS_PROTOCOL_URL = Object.freeze('dsh://open')

export function buildFocusActionXml({ label, locale } = {}) {
  try {
    const effLabel = label !== undefined ? label : th(resolveButtonLocale(locale), 'host.approval.focusHandle')
    if (typeof effLabel !== 'string' || effLabel.length === 0 || effLabel.length > 40) return ''
    return '<actions><action activationType="protocol" arguments="'
      + escapeXmlAttribute(FOCUS_PROTOCOL_URL)
      + '" content="' + escapeXmlAttribute(effLabel) + '"/></actions>'
  } catch {
    return '' // fail closed
  }
}

/**
 * 2026-11-26 用户授权的最小失败方向 op。2026-11-27 起 approve 是独立 op，
 * 不修改 reject 的任何既有语义与导出。
 */
export const REJECT_OP = 'reject'

export function validateRejectAction(action, deps = {}) {
  try {
    if (!isPlainObject(action)) return { ok: false, reason: 'malformed-action' }
    const { op, token, key } = action
    if (op !== REJECT_OP) return { ok: false, reason: 'op-not-allowed' }
    if (!validTokenShape(token)) return { ok: false, reason: 'bad-token-shape' }
    if (!validKey(key)) return { ok: false, reason: 'bad-key' }
    const store = isPlainObject(deps) && deps.store ? deps.store : defaultStore
    const peekOnly = isPlainObject(deps) && deps.peekOnly === true
    const valid = peekOnly
      ? (typeof store.peek === 'function' ? store.peek(token, key) : false)
      : store.consume(token, key)
    if (!valid) return { ok: false, reason: 'token-invalid' }
    return { ok: true, op: REJECT_OP, key, ...(peekOnly ? { peeked: true } : {}) } // 无 grant 语义
  } catch {
    return { ok: false, reason: 'rejected' }
  }
}

/**
 * 决策按钮 XML。基础两按钮始终是 reject + dsh://open（聚焦，不授权）。
 * 2026-11-27 用户授权：仅当 approveToken 形状合法且 binding 五字段全部合法时，
 * 才追加第三个按钮 approve（一次性、<=120s、Host 端兑现 allowed-once）。
 * 任何 approve 相关的异常都只省略该按钮，绝不丢掉 reject+focus（grant fail-closed）。
 * 返回值已 XML 转义，Host 直接注入；label <=20 字，URL <=2048，按钮 <=5。
 */
export function buildDecisionActionXml({
  askedId,
  token,
  approveToken,
  binding,
  rejectLabel,
  approveLabel,
  focusLabel,
  locale,
} = {}) {
  try {
    if (!validKey(askedId) || !validTokenShape(token)) return ''
    const loc = resolveButtonLocale(locale)
    const effRejectLabel = rejectLabel !== undefined ? rejectLabel : th(loc, 'host.approval.reject')
    const effApproveLabel = approveLabel !== undefined ? approveLabel : th(loc, 'host.approval.approveOnce')
    const effFocusLabel = focusLabel !== undefined ? focusLabel : th(loc, 'host.approval.focusConfirm')
    const validLabel = (s) => typeof s === 'string' && s.length > 0 && s.length <= 20
    if (!validLabel(effRejectLabel) || !validLabel(effApproveLabel) || !validLabel(effFocusLabel)) return ''
    const action = (uri, label, style) => '<action activationType="protocol" arguments="'
      + escapeXmlAttribute(uri) + '" content="' + escapeXmlAttribute(label) + '"'
      + (style ? ' hint-buttonStyle="' + escapeXmlAttribute(style) + '"' : '') + '/>'
    const rejectUri = 'dshnotify://act?op=' + encodeURIComponent(REJECT_OP)
      + '&t=' + encodeURIComponent(token) + '&k=' + encodeURIComponent(askedId)

    // Approve is strictly opt-in: any anomaly here only removes this button.
    let approveUri = ''
    try {
      if (validTokenShape(approveToken) && validApproveBinding(binding)) {
        const candidate = 'dshnotify://act?op=' + encodeURIComponent(APPROVE_OP)
          + '&t=' + encodeURIComponent(approveToken)
          + '&k=' + encodeURIComponent(askedId)
          + '&c=' + encodeURIComponent(binding.callId)
          + '&s=' + encodeURIComponent(binding.sessionId)
          + '&n=' + encodeURIComponent(binding.toolName)
          + '&h=' + encodeURIComponent(binding.argsHash)
        if (candidate.length <= 2048) approveUri = candidate
      }
    } catch {
      approveUri = ''
    }

    // Tier-1 平台小件：拒绝按钮红色（hint-buttonStyle=Critical，需 toast 根 useButtonStyle="true"）；
    // 批准按钮保持默认色，避免绿色暗示"安全"。
    const buttons = [action(rejectUri, effRejectLabel, 'Critical'), action(FOCUS_PROTOCOL_URL, effFocusLabel)]
    if (approveUri) buttons.push(action(approveUri, effApproveLabel))
    // Hard cap: never emit more than five buttons, even if this builder changes.
    return '<actions>' + buttons.slice(0, 5).join('') + '</actions>'
  } catch {
    return '' // fail closed：任何异常都不产生按钮
  }
}

/**
 * ⚠️ HISTORICAL / TEST-ONLY — DO NOT WIRE INTO PRODUCTION.
 * This parser only accepts the obsolete `op=open-approval&token=&t=` shape and
 * rejects every real button URL we emit (`op=reject|approve|open`, `t=`, `k=`).
 * It is exported solely because legacy tests assert its shape; production uses
 * createApprovalActionStore + validateRejectAction/validateApproveAction and
 * the action-file channel. Wiring this in would silently invalidate all buttons.
 */
export function parseNotifyUrl(url) {
  try {
    if (typeof url !== 'string' || url.length > 512) return null
    const m = NOTIFY_URL_RE.exec(url)
    if (!m) return null
    const op = decodeURIComponent(m[1])
    const token = decodeURIComponent(m[2])
    const key = decodeURIComponent(m[3])
    if (typeof op !== 'string' || !OP_RE.test(op)) return null
    // Approval-specific defense in depth: Host validation stays authoritative,
    // but this parser must never hand a grant-style op back to a caller.
    if (!ALLOWED_OPS.includes(op)) return null
    if (!validTokenShape(token) || !validKey(key)) return null
    return { op, token, key }
  } catch {
    return null
  }
}

/**
 * Optional body helper: a FIXED hint, deliberately accepting no model input.
 * Tool arguments and model-generated justification are never passed to toast
 * actions or URLs by this module.
 */
export function formatApprovalBody(locale) {
  return th(resolveButtonLocale(locale), 'host.approval.bodyHint')
}

export default {
  OP_OPEN_APPROVAL,
  ALLOWED_OPS,
  APPROVE_OP,
  APPROVE_TOKEN_TTL_MS,
  MAX_TTL_MS,
  NAVIGATION_TARGET,
  createApprovalActionStore,
  issueApprovalToken,
  consumeApprovalToken,
  validateApprovalAction,
  validateApproveAction,
  REJECT_OP,
  validateRejectAction,
  buildDecisionActionXml,
  buildApprovalActions,
  buildActionXml,
  FOCUS_PROTOCOL_URL,
  buildFocusActionXml,
  parseNotifyUrl,
  escapeXmlAttribute,
  formatApprovalBody,
  setApprovalLocale,
}

