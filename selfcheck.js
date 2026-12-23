// origin: lead/deepseek-v4.1-flash | 2026-11-29T17:00:00+08:00 | 自检的纯逻辑：判断要不要自动注册、怎么把结果说成人话
//
// 为什么单独一个文件：这些判断是"自动化不误伤"的关键（不能覆盖别人的 DSH.lnk、
// 不能在系统已经禁用通知时假装修好了），必须能脱离 PowerShell 单测。

// Windows NotificationSetting 的真实枚举名集中放在 health.js，避免两处各写一份再漂移
// （2026-11-30：旧代码把 DisabledByManifest 拼成 DisabledForManifest，漏判就是这么来的）。
import { DISABLED_SETTINGS, NOTIFICATION_SETTINGS, isKnownSetting, localizeProbeError } from './health.js'
import { th } from './i18n.js'

/**
 * 解析 install-aumid.ps1 的标准输出。
 * 脚本契约（install-aumid.ps1 末尾）：
 *   CONFLICT_NOTE=...   （可选）
 *   AUMID_REGISTERED aumid=... display=...
 *   SHORTCUT_PATH=...
 *   MARKER_PATH=...
 */
export function parseInstallOutput(text) {
  const s = String(text || '')
  const pick = (key) => {
    const m = s.match(new RegExp('^' + key + '=(.*)$', 'm'))
    return m ? m[1].trim() : null
  }
  return {
    registered: /AUMID_REGISTERED\b/.test(s),
    conflictNote: pick('CONFLICT_NOTE'),
    shortcutPath: pick('SHORTCUT_PATH'),
    markerPath: pick('MARKER_PATH'),
  }
}

/**
 * 解析 install-notify-protocol.ps1 的输出：
 *   REGISTERED: dshnotify -> ...
 *   REFUSED: ...   （占用保护，绝不覆盖别人的协议）
 */
export function parseProtocolOutput(text) {
  const s = String(text || '')
  const refusedLine = (s.match(/^REFUSED:.*$/m) || [null])[0]
  return {
    registered: /^REGISTERED:/m.test(s),
    refused: Boolean(refusedLine),
    reason: refusedLine ? refusedLine.replace(/^REFUSED:\s*/, '').trim() : null,
  }
}

/**
 * 根据探针结果决定要做什么。**只在确实缺失时才动**：
 * - 已经有指向我们的快捷方式（shortcut 非空）→ 绝不重跑安装脚本
 *   （重跑会覆盖用户可能手动改过的图标/位置，也没必要）
 * - setting 明确是 DisabledForApplication / DisabledForUser / DisabledByGroupPolicy
 *   → 这是用户在系统里关的，或组策略关的，**不是我们能自动修的**，只报告
 * - DisabledByManifest：对未打包应用通常等价于"身份没被 Windows 完整识别"，重新注册有意义，
 *   所以算可修（与 health 给的 REPAIR 动作一致，2026-11-30 用户模拟复核 P0-1）
 * - 协议已经指向我们的处理程序 → 不重注册；但注册时写死的路径已不存在时也要重注册（P1-2）
 */
export function decideRepairs(state) {
  const s = state || {}
  const hasShortcut = typeof s.shortcut === 'string' && s.shortcut.length > 0
  const setting = String(s.setting || 'Unknown')
  // NoIdentity = CreateToastNotifier 返回 null：Windows 还不认这个身份。
  // 🔴 独立复核 P0：只有"快捷方式在"不够 —— 快捷方式在但翻译不成身份时，旧逻辑不重注册，
  // 健康判定又给绿色，用户就永远收不到通知。所以 NoIdentity 必须算"缺身份"。
  // MANIFEST 禁用与"未来新增的未知枚举"同理：重注册身份是我们唯一能做的动作，不能当成死路。
  const repairableSystemSetting = setting === NOTIFICATION_SETTINGS.DISABLED_BY_MANIFEST
    || !isKnownSetting(setting)
  // AUMID 图标目标缺失：通知身份链不完整（标题栏图标空白、部分系统版本直接丢弃通知）。
  // 修它的动作就是重跑 install-aumid.ps1，所以并进 needsAumid。
  const iconMissing = s.iconTargetExists === false
  const needsAumid = !hasShortcut || setting === 'NoIdentity' || repairableSystemSetting || iconMissing
  // needsAumid 的成因（2026-11-30 复核 V2）：'system' = 系统持续拒绝（manifest/未知枚举），
  // 再注册不会变好，调用方要据此做"每进程只自动尝试一次"的护栏，避免每个 TTL 反复写注册表。
  const needsAumidReason = repairableSystemSetting
    ? 'system'
    : setting === 'NoIdentity' ? 'no-identity' : iconMissing ? 'icon-missing' : (hasShortcut ? '' : 'missing')
  // 协议文件已经被删/被搬走时，"字符串还匹配"不算数：必须重注册（否则点正文永远无反应还判绿）
  const needsProtocol = !s.protocolOk || s.protocolTargetExists === false || s.protocolTargetCurrent === false
  // NoIdentity = 还没注册过身份（CreateToastNotifier 返回 null），正是我们要自动补的情况
  const blockedBySystem = DISABLED_SETTINGS.includes(setting) && !repairableSystemSetting
  return {
    needsAumid,
    needsAumidReason,
    needsProtocol,
    blockedBySystem,
    // 能自己修的：缺快捷方式、缺协议、身份没被系统完整识别。被系统禁用的只能告诉用户去开。
    actionable: !blockedBySystem && (needsAumid || needsProtocol),
  }
}

/**
 * 身份注册尝试的一次性护栏（2026-11-30 复核 V2）。
 * 场景：setting=DisabledByManifest / 未来未知枚举时 decideRepairs 恒 needsAumid=true（这是对的，
 * 重注册身份是唯一可修动作），但系统会持续拒绝 —— 不去护栏的话每个 SELF_TTL_MS(180s) 的
 * 自动自检都会重跑 install-aumid.ps1（反复写 HKCU/开始菜单快捷方式），纯属折腾。
 * 规则：'system' 成因在同一进程内只自动尝试一次；用户手动点「自动修复」(/repair, trigger='repair')
 * 可以再试一次，但同样不会在一轮里循环。缺快捷方式 / NoIdentity 仍按旧逻辑自动补。
 * @param {{reason?: string, trigger?: string, attempted?: boolean}} opts
 */
export function shouldAttemptAumidInstall({ reason = '', trigger = '', attempted = false } = {}) {
  if (reason !== 'system') return true // 普通缺身份：自动补（旧行为）
  if (trigger === 'repair') return true // 用户手动修复：允许再试一次
  return !attempted // 系统持续拒绝：本进程只自动试一次
}

/**
 * 用宿主（DSH 自己）的通知身份时，什么时候必须改回"本插件自己的身份"。
 * 背景（2026-11-30 P2-10）：host 身份不可用时（系统报 NoIdentity / 本应用开关被关 /
 * MANIFEST 拒绝 / 未知枚举），旧代码在 index.js 里内联判断，但**没包含 NoIdentity**：
 * 探针说"Windows 不认这个身份"时，install-aumid 又被"host 身份绝不注册"的规则跳过 →
 * 修复按钮永远空转、界面一直红。这里把判断抽成纯函数，index.js 只调用它。
 *
 * 规则：
 * - 只有 mode==='host' 才谈回退（own/none/unknown 本来就用自有身份）。
 * - 探针自身失败（超时 / error 非空）→ 不回退：合成 state 缺一切字段，据此改写身份会让
 *   一次探针抖动永久改掉本轮身份选择，而且下一次装配又会反弹。
 * - NoIdentity / 没有快捷方式 / 本应用通知被关 / MANIFEST / 未知枚举 → 回退。
 * - 其余（Enabled / Unknown / 全局禁用）不回退：全局禁用换身份也没用；Unknown 是"刚注册等判定"。
 * 🔴 回退后注册的是**插件自有 AUMID**，绝不改 DSH 自己的通知开关。
 * @param {{identityMode?: string, probe?: object|null}} opts
 */
export function shouldFallbackToOwnIdentity({ identityMode, probe } = {}) {
  if (String(identityMode || '') !== 'host') return false
  const p = probe || {}
  // 探针没跑通时它的字段是合成的（shortcut:null / setting:'Unknown'），不代表宿主身份真坏了。
  if (p.timedOut === true) return false
  if (p.error) return false
  const setting = String(p.setting || 'Unknown')
  // 🔴 D3（2026-11-30 发版前复核）：全局禁用 / 组策略在 `!shortcut` **之前**判。
  // 这两种是"换身份也没用"：组策略由 HKLM 强制、DisabledForUser 是整机总开关，未打包应用
  // 自己注册身份同样被拒。若先看 !shortcut，会在"宿主快捷方式缺失 + 全局禁用"时误回退，
  // 白跑 install-aumid（写 HKCU/快捷方式）却仍然发不出通知。
  if (setting === NOTIFICATION_SETTINGS.DISABLED_FOR_USER
    || setting === NOTIFICATION_SETTINGS.DISABLED_BY_GROUP_POLICY) return false
  if (setting === 'NoIdentity') return true
  if (!p.shortcut) return true
  if (setting === 'DisabledForApplication' || p.appEnabled === 0) return true
  if (setting === NOTIFICATION_SETTINGS.DISABLED_BY_MANIFEST) return true
  // 未来 Windows 新增的未知枚举：health 给了 REPAIR，不并进来修复按钮就会空转（复核 V4）。
  if (!isKnownSetting(setting)) return true
  return false
}

/**
 * 现在要不要重新探一次"PowerShell 能不能跑"。
 * 背景（2026-11-30 P2-9）：psOk 一旦被置 false 就在进程内**粘滞**——一次瞬时 spawn 失败
 * （杀软锁文件 / 系统繁忙 / 策略短暂生效）之后，整个进程永远报"PowerShell 被拦"，
 * 明明测试通知已经能发也不恢复，用户只能重启 DSH。
 * 策略：null（还没测）→ 探；true → 不必探；false → 距上次判定超过 minIntervalMs 才重探一次，
 * 防止每个 180s TTL 自检 / 每次状态轮询都 spawn（探针自身最长 12s，频繁跑会拖慢界面）。
 * @param {{psOk?: boolean|null, psOkAt?: number, now?: number, minIntervalMs?: number}} opts
 */
export function shouldReprobePowerShell({ psOk = null, psOkAt = 0, now = Date.now(), minIntervalMs = 30000 } = {}) {
  if (psOk === null || psOk === undefined) return true
  if (psOk === true) return false
  const last = Number(psOkAt)
  const at = Number(now)
  if (!Number.isFinite(last)) return true
  if (!Number.isFinite(at)) return false
  return at - last > minIntervalMs
}

/**
 * 身份探针失败（mode='none' 且 matched='probe-failed'）后要不要重新解析一次。
 * 背景（F2）：探针在系统忙时超时/无 JSON 会把身份定格成 none，ensureIdentity
 * 开头 `mode !== 'unknown'` 直接早退，本进程再不重探——只能重启 DSH。
 * 策略与 shouldReprobePowerShell 同构：只有“探针失败型 none”才可重探，且须距上次
 * 解析超过 minIntervalMs（默认 30s）；探针成功选出的 own/host/none（matched 非
 * probe-failed）永不重探，成功路径行为不变。
 * @param {{mode?: string, matched?: string, resolvedAt?: number, now?: number, minIntervalMs?: number}} opts
 */
export function shouldReprobeIdentity({ mode = '', matched = '', resolvedAt = 0, now = Date.now(), minIntervalMs = 30000 } = {}) {
  if (String(mode || '') !== 'none') return false
  if (String(matched || '') !== 'probe-failed') return false
  const last = Number(resolvedAt)
  const at = Number(now)
  if (!Number.isFinite(last) || !Number.isFinite(at)) return false
  return at - last > minIntervalMs
}

/**
 * 把探针结果 + 修复结果说成一句人话（给设置页直接显示，用户不用问"怎么开始用"）。
 * 返回 { ok, level, text, hint }
 */
export function describeSelfCheck(state, repair, locale = 'zh') {
  const s = state || {}
  const r = repair || {}
  const setting = String(s.setting || 'Unknown')
  const repaired = Array.isArray(r.done) ? r.done : []

  if (setting === 'DisabledForApplication') {
    return {
      ok: false, level: 'error',
      text: th(locale, 'host.selfcheck.appDisabled.text'),
      hint: th(locale, 'host.selfcheck.appDisabled.hint'),
    }
  }
  if (setting === 'DisabledForUser') {
    return {
      ok: false, level: 'error',
      text: th(locale, 'host.selfcheck.userDisabled.text'),
      hint: th(locale, 'host.selfcheck.userDisabled.hint'),
    }
  }
  if (setting === 'DisabledByGroupPolicy') {
    return {
      ok: false, level: 'error',
      text: th(locale, 'host.selfcheck.groupPolicy.text'),
      hint: th(locale, 'host.selfcheck.groupPolicy.hint'),
    }
  }
  if (setting === NOTIFICATION_SETTINGS.DISABLED_BY_MANIFEST) {
    // 真实枚举名是 DisabledByManifest（旧代码拼错成 DisabledForManifest → 这条分支永远进不来）。
    // 对未打包应用，重新注册身份通常能解决；所以不再说"链路正常"，而是指到修复/导出。
    return {
      ok: false, level: 'error',
      text: th(locale, 'host.selfcheck.manifest.text', { setting }),
      hint: th(locale, 'host.selfcheck.manifest.hint'),
    }
  }
  // 兜底：未来 Windows 新增枚举值时，绝不能落进最后的"链路正常"分支（P0-1 的同类风险）。
  if (!isKnownSetting(setting)) {
    return {
      ok: false, level: 'error',
      text: th(locale, 'host.selfcheck.unknownSetting.text', { setting }),
      hint: th(locale, 'host.selfcheck.unknownSetting.hint'),
    }
  }
  if (s.error && !s.protocolOk && !s.shortcut) {
    return { ok: false, level: 'warn', text: th(locale, 'host.selfcheck.error.text', { error: String(localizeProbeError(s.error, locale)).slice(0, 120) }), hint: th(locale, 'host.selfcheck.error.hint') }
  }
  if (!s.shortcut) {
    return {
      ok: false, level: 'error',
      text: th(locale, 'host.selfcheck.noShortcut.text'),
      hint: replacedText(repaired, 'AUMID', locale) || th(locale, 'host.selfcheck.hintRegister'),
    }
  }
  if (!s.protocolOk) {
    return {
      ok: false, level: 'warn',
      text: th(locale, 'host.selfcheck.noProtocol.text'),
      hint: replacedText(repaired, 'protocol', locale) || th(locale, 'host.selfcheck.hintRegister'),
    }
  }
  // 协议键还在、字符串也匹配，但注册时写入的绝对路径已不存在（升级/移动目录后的典型现场）：
  // 点击会静默失败，所以不能算"链路正常"。
  if (s.protocolTargetExists === false) {
    return {
      ok: false, level: 'warn',
      text: th(locale, 'host.selfcheck.protocolTargetMissing.text'),
      hint: replacedText(repaired, 'protocol', locale) || th(locale, 'host.selfcheck.protocolTargetMissing.hint'),
    }
  }
  if (s.protocolTargetCurrent === false) {
    return {
      ok: false, level: 'warn',
      text: th(locale, 'host.selfcheck.protocolTargetStale.text'),
      hint: replacedText(repaired, 'protocol', locale) || th(locale, 'host.selfcheck.protocolTargetStale.hint'),
    }
  }
  if (setting === 'Unknown') {
    // 刚注册的身份，Windows 的判定要等第一条通知才落定：如实说，别假装已确认
    return {
      ok: true, level: 'ok',
      text: th(locale, 'host.selfcheck.unknownOk.text'),
      hint: repaired.length ? th(locale, 'host.selfcheck.hintRepairedTest', { list: repaired.join(th(locale, 'host.selfcheck.listSep')) }) : th(locale, 'host.selfcheck.hintTest'),
    }
  }
  return {
    ok: true, level: 'ok',
    text: th(locale, 'host.selfcheck.healthy.text'),
    hint: repaired.length ? th(locale, 'host.selfcheck.hintRepaired', { list: repaired.join(th(locale, 'host.selfcheck.listSep')) }) : '',
  }
}

function replacedText(done, kind, locale = 'zh') {
  if (kind === 'AUMID' && done.includes('aumid')) return th(locale, 'host.selfcheck.replacedAumid')
  if (kind === 'protocol' && done.includes('protocol')) return th(locale, 'host.selfcheck.replacedProtocol')
  return ''
}

/**
 * 从 PowerShell 输出里抠出 JSON（脚本可能带上 warning/杂行）。
 * 找不到就返回 null —— 调用方据此报"自检没跑通"，绝不假装成功。
 *
 * 2026-11-30 P2：旧实现从**最后一个** `{` 一直 parse 到字符串末尾，脚本在 JSON 之后多打
 * 一行（新版 PowerShell 的 warning / 更新提示 / 多输出一个对象）就整段解析失败 → 自检被
 * 误报成"没跑通"。现在按花括号配对截取候选片段（跳过字符串里的括号），逐段尝试解析，
 * 尾部多出来的垃圾不影响。与 identity.js 的 parseResolveOutput 口径一致。
 */
export function extractJson(text) {
  const s = String(text || '')
  // 有界尝试：探针输出最多 64KB，万一混进大量不配对的 '{'，逐段配对最坏是 O(n²)，
  // 会把自检/状态路由拖住。真实 JSON 总在前面几个候选里，试 64 次足够且不会卡住。
  let tries = 0
  for (let start = s.indexOf('{'); start >= 0 && tries < 64; start = s.indexOf('{', start + 1)) {
    tries += 1
    const end = matchClosingBrace(s, start)
    if (end < 0) continue
    try { return JSON.parse(s.slice(start, end + 1)) } catch { /* keep looking */ }
  }
  return null
}

/** 从 start（必须是 '{'）开始找配对的 '}'；跳过 JSON 字符串里的括号与转义。找不到返回 -1。 */
function matchClosingBrace(s, start) {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < s.length; i++) {
    const c = s[i]
    if (inString) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === '{') depth++
    else if (c === '}') { depth--; if (depth === 0) return i }
  }
  return -1
}

// 协议被别的程序占用（REFUSED）后的退避：避免 /status 每 180s TTL 就重复
// 探针 -> 安装脚本(必然 REFUSED) -> 探针 的 spawn 循环（US-3 P2）。
export const PROTOCOL_REFUSED_BACKOFF_MS = 15 * 60 * 1000
export function shouldRetryProtocolInstall(refusedAt, now = Date.now(), backoffMs = PROTOCOL_REFUSED_BACKOFF_MS) {
  const at = Number(refusedAt) || 0
  return !at || now - at >= backoffMs
}
