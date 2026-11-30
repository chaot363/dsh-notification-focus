// origin: lead/deepseek-v4.1-flash | 2026-11-29T17:00:00+08:00 | 自检的纯逻辑：判断要不要自动注册、怎么把结果说成人话
//
// 为什么单独一个文件：这些判断是"自动化不误伤"的关键（不能覆盖别人的 DSH.lnk、
// 不能在系统已经禁用通知时假装修好了），必须能脱离 PowerShell 单测。

// Windows NotificationSetting 的真实枚举名集中放在 health.js，避免两处各写一份再漂移
// （2026-11-30：旧代码把 DisabledByManifest 拼成 DisabledForManifest，漏判就是这么来的）。
import { DISABLED_SETTINGS, NOTIFICATION_SETTINGS, isKnownSetting } from './health.js'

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
  const needsAumid = !hasShortcut || setting === 'NoIdentity' || repairableSystemSetting
  // needsAumid 的成因（2026-11-30 复核 V2）：'system' = 系统持续拒绝（manifest/未知枚举），
  // 再注册不会变好，调用方要据此做"每进程只自动尝试一次"的护栏，避免每个 TTL 反复写注册表。
  const needsAumidReason = repairableSystemSetting
    ? 'system'
    : setting === 'NoIdentity' ? 'no-identity' : (hasShortcut ? '' : 'missing')
  // 协议文件已经被删/被搬走时，"字符串还匹配"不算数：必须重注册（否则点正文永远无反应还判绿）
  const needsProtocol = !s.protocolOk || s.protocolTargetExists === false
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
 * 把探针结果 + 修复结果说成一句人话（给设置页直接显示，用户不用问"怎么开始用"）。
 * 返回 { ok, level, text, hint }
 */
export function describeSelfCheck(state, repair) {
  const s = state || {}
  const r = repair || {}
  const setting = String(s.setting || 'Unknown')
  const repaired = Array.isArray(r.done) ? r.done : []

  if (setting === 'DisabledForApplication') {
    return {
      ok: false, level: 'error',
      text: 'Windows 已关闭本应用的通知，所以一条都不会弹',
      hint: '打开「设置 → 系统 → 通知」，找到 DSH，把开关打开；然后点「重新检查」',
    }
  }
  if (setting === 'DisabledForUser') {
    return {
      ok: false, level: 'error',
      text: 'Windows 的「通知」总开关被关了，所有应用都不会弹',
      hint: '打开「设置 → 系统 → 通知」，把最上面的总开关打开，然后点「重新检查」',
    }
  }
  if (setting === 'DisabledByGroupPolicy') {
    return {
      ok: false, level: 'error',
      text: '组策略关掉了通知（公司或学校的电脑常见），插件无法绕过',
      hint: '让 IT 放开「通知」策略，或换一台没有被策略限制的电脑',
    }
  }
  if (setting === NOTIFICATION_SETTINGS.DISABLED_BY_MANIFEST) {
    // 真实枚举名是 DisabledByManifest（旧代码拼错成 DisabledForManifest → 这条分支永远进不来）。
    // 对未打包应用，重新注册身份通常能解决；所以不再说"链路正常"，而是指到修复/导出。
    return {
      ok: false, level: 'error',
      text: '系统以「应用清单不允许」为由拒绝了通知（' + setting + '）',
      hint: '点「自动修复」重新注册一次通知身份；仍不行就点「导出诊断」把报告发给作者',
    }
  }
  // 兜底：未来 Windows 新增枚举值时，绝不能落进最后的"链路正常"分支（P0-1 的同类风险）。
  if (!isKnownSetting(setting)) {
    return {
      ok: false, level: 'error',
      text: '系统以未知原因拒绝了通知（' + setting + '）',
      hint: '点「自动修复」重新注册一次通知身份；若仍不行，点「导出诊断」把报告发给作者',
    }
  }
  if (s.error && !s.protocolOk && !s.shortcut) {
    return { ok: false, level: 'warn', text: '自检没跑通：' + String(s.error).slice(0, 120), hint: '可以手动跑插件目录里的 diagnose.ps1 收集证据' }
  }
  if (!s.shortcut) {
    return {
      ok: false, level: 'error',
      text: '通知身份还没注册（Windows 会静默丢弃通知）',
      hint: replacedText(repaired, 'AUMID') || '点「自动修复」注册一次即可',
    }
  }
  if (!s.protocolOk) {
    return {
      ok: false, level: 'warn',
      text: '通知能弹，但点通知正文和按钮不会有反应（协议没注册）',
      hint: replacedText(repaired, 'protocol') || '点「自动修复」注册一次即可',
    }
  }
  // 协议键还在、字符串也匹配，但注册时写入的绝对路径已不存在（升级/移动目录后的典型现场）：
  // 点击会静默失败，所以不能算"链路正常"。
  if (s.protocolTargetExists === false) {
    return {
      ok: false, level: 'warn',
      text: '通知能弹，但点通知正文和按钮不会有反应（协议指向的文件已不存在）',
      hint: replacedText(repaired, 'protocol') || '点「自动修复」重新注册一次协议即可',
    }
  }
  if (setting === 'Unknown') {
    // 刚注册的身份，Windows 的判定要等第一条通知才落定：如实说，别假装已确认
    return {
      ok: true, level: 'ok',
      text: '通知身份已注册（系统要在第一条通知之后才给出最终判定）',
      hint: repaired.length ? '（本次已自动修复：' + repaired.join('、') + '）点「发送测试通知」确认' : '点「发送测试通知」确认',
    }
  }
  return {
    ok: true, level: 'ok',
    text: '通知链路正常：身份已注册，系统允许弹窗',
    hint: repaired.length ? '（本次已自动修复：' + repaired.join('、') + '）' : '',
  }
}

function replacedText(done, kind) {
  if (kind === 'AUMID' && done.includes('aumid')) return '已自动注册，若仍不弹请重启 DSH'
  if (kind === 'protocol' && done.includes('protocol')) return '已自动注册，现在点通知应该能回来了'
  return ''
}

/**
 * 从 PowerShell 输出里抠出 JSON（脚本可能带上 warning/杂行）。
 * 找不到就返回 null —— 调用方据此报"自检没跑通"，绝不假装成功。
 */
export function extractJson(text) {
  const s = String(text || '')
  const start = s.lastIndexOf('{')
  if (start < 0) return null
  // 从最后一个 { 往前退着找能解析的起点（输出里可能有多行 JSON 片段）
  for (let i = start; i >= 0; i--) {
    if (s[i] !== '{') continue
    const candidate = s.slice(i)
    try { return JSON.parse(candidate) } catch { /* keep looking */ }
  }
  return null
}
