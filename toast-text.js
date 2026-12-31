// origin: lead/deepseek-v4.1-flash | 2026-12-26T17:52:01+08:00 | toast-text：从 index.js 零行为变化拆出的纯文本/清洗/指标辅助函数（零依赖/无副作用）

// 按码点截断（不会切开代理对）；finalBody 另有 UTF-16 单元上限，用 sliceUtf16Safe 保证不切半。
export function sliceCodePoints(text, n) {
  const s = String(text ?? '')
  const cps = Array.from(s)
  return cps.length > n ? cps.slice(0, n).join('') : s
}
export function sliceUtf16Safe(text, maxUnits) {
  const s = String(text ?? '')
  if (s.length <= maxUnits) return s
  let cut = s.slice(0, maxUnits)
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1) // 去掉被切开的代理对前半
  return cut
}

// 把 assistant/message 的 content 里的 text 块拼成纯文本
export function extractText(message) {
  const content = message?.content
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const block of content) {
    if (block?.type === 'text' && typeof block.text === 'string') out += block.text
  }
  return out
}

// 轻量脱敏：命令预览会显示在 toast 上（可能被截图/被旁人看到），常见密钥形态先抹掉。
// 0.7.4：提升为 Host 公共纯函数（toast-text.js），index.js 的 commandPreview/ptcPreview 与
// webhook.js 的出站字段共用同一套规则。保守替换，不追求完备；宁可多抹一个参数值，也不要漏出 token。
export const SECRET_FLAG_RE = /(--?(?:token|password|passwd|secret|api[-_]?key|access[-_]?key|auth|credential)(?:=|\s+))("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\S+)/gi
export const SECRET_BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi
export const SECRET_BASIC_RE = /\b(Basic\s+)[A-Za-z0-9+/=_-]{6,}/gi
export const SECRET_KEY_VALUE_RE = /(\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|webhook[_-]?secret|password|passwd|token|secret)\s*[=:]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s&,;'"`]+)/gi
export const SECRET_PREFIX_RE = /\b(?:sk|ghp|gho|ghu|ghs|npm|github_pat|xox[abpre])[-_][A-Za-z0-9_-]{6,}/g
export const SECRET_GITLAB_RE = /\bglpat-[0-9A-Za-z_-]{10,}/g
export const SECRET_GOOGLE_API_RE = /\bAIza[0-9A-Za-z_-]{20,}/g
export const SECRET_AKIA_RE = /\bAKIA[0-9A-Z]{16}\b/g
export const SECRET_AWS_STS_RE = /\bASIA[0-9A-Z]{16}\b/g
export const SECRET_JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g
export const SECRET_PEM_RE = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----/g
export function redactSecrets(text) {
  return String(text ?? '')
    .replace(SECRET_FLAG_RE, '$1***')
    .replace(SECRET_BEARER_RE, '$1***')
    .replace(SECRET_BASIC_RE, '$1***')
    .replace(SECRET_KEY_VALUE_RE, '$1***')
    .replace(SECRET_PREFIX_RE, '***')
    .replace(SECRET_GITLAB_RE, '***')
    .replace(SECRET_GOOGLE_API_RE, '***')
    .replace(SECRET_AKIA_RE, '***')
    .replace(SECRET_AWS_STS_RE, '***')
    .replace(SECRET_JWT_RE, '***')
    .replace(SECRET_PEM_RE, '***')
}

// XML 1.0 里非法的字符 + 孤立代理项（审计 R4）。这两类一旦进 toast XML，
// XmlDocument.LoadXml 会抛 0xC00CE508，整条通知静默消失，而失败只写进默认关闭的 diag。
export const XML_ILLEGAL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFE\uFFFF]/g
export const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g
export function xmlSafe(text) {
  return String(text ?? '').replace(LONE_SURROGATE_RE, '').replace(XML_ILLEGAL_RE, '')
}

// 把 DSH 回复原文清洗成适合原生 toast 的纯文本摘要（对齐 Claude/Codex 的克制风格）。
// 去掉：emoji（各种 unicode 符号/表情区）、markdown 强调符、换行/制表、多余空白。
// 纯函数便于测试。注意：中文/日文等表意文字保留，只剥装饰性符号。
export function sanitizeForToast(text) {
  let s = String(text ?? '')
  // 先剔除 XML 非法码点与孤立代理项（审计 R4：否则整条 toast 解析失败、静默丢失）
  s = xmlSafe(s)
  // 去 emoji / 装饰符号：用 unicode property escape（Node 支持），删掉 Extended_Pictographic + 杂项符号
  try {
    s = s.replace(/[\p{Extended_Pictographic}\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{2190}-\u{21FF}\u{2900}-\u{297F}\u{2B00}-\u{2BFF}\u{1F1E6}-\u{1F1FF}]/gu, '')
  } catch { /* 老 Node 不支持 property escape：退化为只删常见 emoji 区 */ s = s.replace(/[\uD83C-\uDBFF][\uDC00-\uDFFF]/g, '') }
  s = s
    .replace(/\*\*|__|`/g, '')        // markdown 强调/代码符
    .replace(/^#{1,6}\s*/gm, '')      // markdown 标题符
    .replace(/^\s*[-*+]\s+/gm, '')    // markdown 列表符
    .replace(/[\r\n\t]+/g, ' ')       // 换行/制表 → 空格
    .replace(/\s{2,}/g, ' ')          // 连续空白压成一个
    .trim()
  // 截到 140 个码点（审计 R4：按 UTF-16 单元切会把代理对切成孤立代理项，XML 直接失败）
  const cps = Array.from(s)
  if (cps.length > 140) {
    let cut = cps.slice(0, 140).join('')
    const lastStop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('. '), cut.lastIndexOf(' '))
    if (lastStop > 80) cut = cut.slice(0, lastStop + (cut[lastStop] === ' ' ? 0 : 1))
    s = cut.trim() + '…'
  }
  return s
}

export function clampSoundVolume(value, fallback = 100) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(0, Math.min(100, Math.round(value)))
}

export function formatTurnDuration(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs < 1000) return ''
  const sec = Math.floor(durationMs / 1000)
  if (sec < 60) return sec + 's'
  const min = Math.floor(sec / 60)
  if (min < 60) {
    const remSec = sec % 60
    return remSec > 0 ? min + 'm ' + remSec + 's' : min + 'm'
  }
  const hrs = Math.floor(min / 60)
  const remMin = min % 60
  return remMin > 0 ? hrs + 'h ' + remMin + 'm' : hrs + 'h'
}

export function formatToolDigest(tools) {
  let entries = []
  if (tools instanceof Map) entries = [...tools.entries()]
  else if (tools && typeof tools === 'object' && !Array.isArray(tools)) entries = Object.entries(tools)
  if (!entries.length) return ''
  const clean = []
  for (const [rawName, rawCount] of entries) {
    const name = String(rawName || '').replace(/[\s\u0000-\u001f\u007f]+/g, '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 24)
    const count = Number(rawCount)
    if (!name || !Number.isFinite(count) || count <= 0) continue
    clean.push([name, Math.floor(count)])
  }
  if (!clean.length) return ''
  clean.sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
  return clean.slice(0, 3).map(([name, count]) => (count > 1 ? name + ' ×' + count : name)).join(', ')
}

export function buildCompletionMeta(stats, now = Date.now()) {
  if (!stats || typeof stats !== 'object') return ''
  const duration = Number.isFinite(stats.turnStartedAt) && now >= stats.turnStartedAt
    ? formatTurnDuration(now - stats.turnStartedAt)
    : (Number.isFinite(stats.durationMs) ? formatTurnDuration(stats.durationMs) : '')
  const digest = stats.tools ? formatToolDigest(stats.tools) : ''
  return [duration, digest].filter(Boolean).join(' · ')
}

// 子代理过滤（源码实证 SessionHeader：origin==='subagent' || delegationDepth>0）。
// 主会话通知已覆盖子代理工作，子代理自己不再弹，避免重复打扰。纯函数便于测试。
export function isSubagent(session) {
  const h = session?.header
  return h?.origin === 'subagent' || ((h?.delegationDepth ?? 0) > 0)
}
