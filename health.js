// origin: lead/deepseek-v4.1-flash | 2026-11-29T19:00:00+08:00 | 健康判定：把"不同机器上完全不同的失败"归一成一个用户看得懂的状态 + 一条可执行的动作
//
// 为什么要有这个文件（2026-11-29，真实教训）：
//   一个用户在 0.4.0 上"历史有记录、屏幕上没弹、通知中心也没有"。当时自检只看
//   AUMID / 协议 / 注册表开关，全部正常 → 状态显示绿色，但真正发通知的 PowerShell
//   脚本第一行（现场编译 C#）就在他机器上失败了。**自检说"好的"，投递说"坏的"。**
//   所以健康判定必须同时看两件事：
//     1) 配置面（身份、协议、系统开关）
//     2) 证据面（最近一次真实投递的成败、连续失败次数、能不能 spawn PowerShell）
//   并且给每个状态配一句人话 + 一个能点的动作，用户不需要来问人。

import { th } from './i18n.js'
import { WEBHOOK_TEMPLATES, WEBHOOK_TRIGGERS } from './state-store.js'

/** SHQueryUserNotificationState 的枚举名（探针里的 qunsName 用同一套字符串） */
export const QUNS_NAMES = {
  1: 'NOT_PRESENT',       // 屏幕锁着 / 会话无人
  2: 'BUSY',              // 用户被标记为忙碌（本机会空闲时返回 2，误报风险未排除 → 不判定）
  3: 'D3D_FULL_SCREEN',   // 有 D3D 全屏程序在跑
  4: 'PRESENTATION_MODE', // 演示模式
  5: 'ACCEPTS_NOTIFICATIONS', // 正常
  6: 'QUIET_TIME',        // 免打扰 / 专注助手
  7: 'APP',               // 某个应用在前台
}

/** quns 数字 → 名字；缺失/未知一律 UNKNOWN（只给诊断报告用，不参与判定） */
export function describeQuns(quns) {
  if (quns === null || quns === undefined || quns === '') return 'UNKNOWN'
  return QUNS_NAMES[Number(quns)] || 'UNKNOWN'
}

/**
 * Windows `ToastNotifier.Setting` 的**真实**枚举值（2026-11-30 实测 `[Enum]::GetNames`）：
 *   Enabled, DisabledForApplication, DisabledForUser, DisabledByGroupPolicy, DisabledByManifest
 * 🔴 2026-11-30 用户模拟复核 P0：旧代码四处拼成 `DisabledForManifest`（少一个 y），
 * 于是 Windows 明确以"应用清单不允许"拒发的机器被判成绿色、修复按钮也不出现。
 * 这里把真名集中成常量，判定只引用它，并用回归测试锁死。NoIdentity/Unknown 是探针自己的状态，不是 WinRT 枚举。
 */
export const NOTIFICATION_SETTINGS = Object.freeze({
  ENABLED: 'Enabled',
  DISABLED_FOR_APPLICATION: 'DisabledForApplication',
  DISABLED_FOR_USER: 'DisabledForUser',
  DISABLED_BY_GROUP_POLICY: 'DisabledByGroupPolicy',
  DISABLED_BY_MANIFEST: 'DisabledByManifest',
})
/** 系统明确拒绝发送的 4 个枚举值（不含 Enabled / NoIdentity / Unknown）。 */
export const DISABLED_SETTINGS = Object.freeze([
  NOTIFICATION_SETTINGS.DISABLED_FOR_APPLICATION,
  NOTIFICATION_SETTINGS.DISABLED_FOR_USER,
  NOTIFICATION_SETTINGS.DISABLED_BY_GROUP_POLICY,
  NOTIFICATION_SETTINGS.DISABLED_BY_MANIFEST,
])
/** 已知 setting 取值集合；不在此集合 = 未来 Windows 新增枚举 → 兜底报错，绝不判绿。 */
const KNOWN_SETTINGS = new Set([...DISABLED_SETTINGS, 'Enabled', 'NoIdentity', 'Unknown'])

/** setting 是否是已知取值（含探针自身的 Enabled/NoIdentity/Unknown）。false = 未来 Windows 新增枚举。 */
export function isKnownSetting(setting) {
  return KNOWN_SETTINGS.has(String(setting || 'Unknown'))
}

/**
 * setting 是否"已知且系统没禁用"，供 /test 判断"身份是否真的可能生效"：
 * 未知枚举 / 4 个 Disabled* / NoIdentity 都不算（前者有兜底报错，后者 CreateToastNotifier 返回 null）。
 * Unknown = 刚注册、系统还没给最终判定 → 算可用（由证据面决定，不在这里判死）。
 */
export function isKnownGoodSetting(setting) {
  const s = String(setting || 'Unknown')
  return isKnownSetting(s) && !DISABLED_SETTINGS.includes(s) && s !== 'NoIdentity'
}

/**
 * 从投递脚本的 stderr（`toast suppressed by Windows: Setting=X`）抠出 Windows
 * 当次拒发时报的 Setting 值；抠不到返回 null。探针的 setting 可能缓存或未
 * 判定（Unknown），而这行 stderr 是投递那一刻 WinRT 的现值，才是拒发的真因
 *（issue #3：探针 Unknown + stderr=DisabledForUser 时旧代码把 Unknown 写进界面）。
 */
export function parseSuppressedSetting(stderr) {
  const m = String(stderr || '').match(/Setting=([A-Za-z]+)/)
  return m ? m[1] : null
}

/**
 * 诊断报告脱敏：把用户目录前缀（C:\Users\<name>、Documents and Settings\<name>、
 * 以及本机 $USERPROFILE/$HOME 的实际值）替换成 <USERPROFILE>，绝不把个人用户名
 * 带进可公开粘贴的 issue 正文。纯函数，不读文件、不发网络。
 */
export function scrubUserPaths(text) {
  let s = String(text == null ? '' : text)
  const profiles = []
  try { if (process.env.USERPROFILE) profiles.push(process.env.USERPROFILE) } catch { /* ignore */ }
  try { if (process.env.HOME) profiles.push(process.env.HOME) } catch { /* ignore */ }
  for (const profile of profiles) {
    if (!profile || profile.length < 4) continue
    try {
      const escaped = profile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      s = s.replace(new RegExp(escaped, 'gi'), '<USERPROFILE>')
    } catch { /* ignore：非法正则绝不阻断报告 */ }
  }
  s = s.replace(/[A-Za-z]:[\\/]Users[\\/][^\\/"'\r\n\t]+/gi, '<USERPROFILE>')
  s = s.replace(/[A-Za-z]:[\\/]Documents and Settings[\\/][^\\/"'\r\n\t]+/gi, '<USERPROFILE>')
  return s.replace(/\s+/g, ' ').trim()
}

/**
 * F14：多段提示拼接分隔符按语体选择（中文/繁中/日文用全角分号；英文/俄文/韩文用半角分号+空格）。
 * 仅用于「原提示 + 新观察提示」这类并列短句，不改变各语言原提示本身的标点。
 */
export function clauseSeparator(locale = 'zh') {
  return (locale === 'zh' || locale === 'zh-Hant' || locale === 'ja') ? '；' : '; '
}

/**
 * F14：DND 探针缓存状态 → evaluateHealth 的 dndUnknown 输入。
 * 只有「门控设置开启 + 当前状态未知 + 已有失败/探针故障证据」才算真正 unknown。
 * `DND_UNKNOWN_STATE` 初值（ok:false, at:0, error:null）表示 watcher 尚未首次采样：
 * 刚保存开启门控后的 POST→GET 窗口不得误报“探针失败”；watcher 启动/运行失败会带 at>0 或 error。
 * fail-open 本体不在本函数：unknown 只影响提示，绝不会被当作 active 静音。
 */
export function dndUnknownForHealth({ settingEnabled = false, state = null } = {}) {
  if (settingEnabled !== true) return false
  if (!state || typeof state !== 'object') return false
  if (state.ok === true) return false
  return Number(state.at) > 0 || Boolean(state.error)
}

/**
 * 合成探针态的 error 哨兵码 → 显示文案（P1 第二批）。
 * index.js 合成 state 时只写语言中立的码（probe-timeout / autoreg-disabled /
 * powershell-blocked），用户可见处（selfcheck 文案、诊断报告、status.error）
 * 统一经此按当时 locale 取词；未知 error（外部脚本原文/动态信息）原样透传。
 */
const PROBE_ERROR_KEYS = Object.freeze({
  'probe-timeout': 'host.selfcheck.errorProbeTimeout',
  'autoreg-disabled': 'host.selfcheck.errorAutoregDisabled',
  'powershell-blocked': 'host.selfcheck.errorPowershellBlocked',
})
export function localizeProbeError(error, locale = 'zh') {
  if (error === null || error === undefined || error === '') return error
  const key = Object.prototype.hasOwnProperty.call(PROBE_ERROR_KEYS, String(error)) ? PROBE_ERROR_KEYS[String(error)] : undefined
  return key ? th(locale, key) : error
}

/** 动作 id（client 据此渲染按钮） */
export const ACTIONS = {
  REPAIR: 'repair',      // 补注册（缺身份/缺协议）
  TEST: 'test',          // 真发一条测试通知
  OPEN_SETTINGS: 'open-settings', // 去 Windows 设置里打开通知
  EXPORT: 'export',      // 导出诊断文件
  FIX_OS: 'fix-os',      // 改注册表把系统通知开关打开（全局的，需用户点一下）
  RELOAD: 'reload',      // 重启 DSH（改了系统设置之后）
}

/**
 * 判定健康状态。
 * @param {object} input
 * @param {object|null} input.probe    notify-state.ps1 的结果（失败时可为 null）
 * @param {boolean} input.psOk         能不能 spawn powershell.exe（null = 还没测）
 * @param {object|null} input.lastDelivery  最近一次真实投递 { ok, code, stderr, fallback, at }
 * @param {number} input.failStreak    连续失败次数
 * @param {boolean} input.enabled      插件总开关
 * @returns {{level:'ok'|'warn'|'error', code:string, title:string, hint:string, actions:string[]}}
 */
export function evaluateHealth({ probe, psOk, lastDelivery, failStreak = 0, enabled = true, install = null, dndUnknown = false, channel = 'winrt', platform = 'win32', linuxEnv = null, macosEnv = null }, locale = 'zh') {
  const p = probe || {}
  const setting = String(p.setting || 'Unknown')
  // 投递被拒时 stderr 里的 Setting 是投递那一刻的真值（issue #3）：探针
  // Unknown（或缓存成 Enabled）时旧代码拿探针值拼 hint、还只给 test/export；
  // 命中已知禁用枚举时让它走下面对应的 os_disabled_* 分支（动作与文案不变）。
  const isSuppressedDeliveryRecord = Boolean(lastDelivery && (lastDelivery.suppressed || lastDelivery.code === 3))
  const suppressedSettingRaw = isSuppressedDeliveryRecord
    ? (parseSuppressedSetting(lastDelivery.stderr || lastDelivery.stderrTail || '')
      || parseSuppressedSetting(lastDelivery.suppressedSetting || '')
      || (DISABLED_SETTINGS.includes(String(lastDelivery.suppressedSetting || '')) ? String(lastDelivery.suppressedSetting) : null))
    : null
  const suppressedDisabledSetting = suppressedSettingRaw && DISABLED_SETTINGS.includes(suppressedSettingRaw)
    ? suppressedSettingRaw : null
  const effectiveSetting = suppressedDisabledSetting || setting
  const hasShortcut = Boolean(p.shortcut)
  const protocolOk = Boolean(p.protocolOk)
  // 探针给的是 JSON 数字，这里再 Number() 一次：万一中间层把 6 写成 "6"，判定不能漏。
  // null/undefined/'' 明确表示"探针没拿到"，绝不能当成 0（Number(null) === 0 会误判）。
  const quns = p.quns === null || p.quns === undefined || p.quns === '' ? null : Number(p.quns)
  // F14：系统免打扰探针未知（仅当 Host 确认“已开启门控且有失败/未知证据”才为 true）时，
  // 不改变 ok/warn 判定（fail-open 本体），但要在所有“其余都正常”的分支把原因说给用户。
  const dndUnknownHint = dndUnknown ? th(locale, 'host.health.dndUnknownHint') : ''

  if (!enabled) {
    return {
      level: 'warn', code: 'disabled', title: th(locale, 'host.health.disabled.title'),
      hint: th(locale, 'host.health.disabled.hint'), actions: [],
    }
  }
  // 跨平台通道（WS-2）：web / linux-freedesktop 有独立就绪语义，绝不报 PowerShell 被拦/缺 Windows 身份。
  if (channel === 'web') {
    return {
      level: 'ok', code: 'web_fallback',
      title: th(locale, 'host.health.webFallback.title'),
      hint: th(locale, 'host.health.webFallback.hint'),
      actions: [ACTIONS.TEST, ACTIONS.EXPORT],
    }
  }
  if (channel === 'linux-freedesktop') {
    return {
      level: 'ok', code: 'linux_ready',
      title: th(locale, 'host.health.linuxReady.title'),
      hint: th(locale, 'host.health.linuxReady.hint', { backend: (linuxEnv && linuxEnv.backend) || 'freedesktop' }) + (dndUnknownHint ? clauseSeparator(locale) + dndUnknownHint : ''),
      actions: [ACTIONS.TEST, ACTIONS.EXPORT],
    }
  }
  if (channel === 'macos-native') {
    return {
      level: 'ok', code: 'macos_ready',
      title: th(locale, 'host.health.macosReady.title'),
      hint: th(locale, 'host.health.macosReady.hint', { backend: (macosEnv && macosEnv.backend) || 'osascript' }) + (dndUnknownHint ? clauseSeparator(locale) + dndUnknownHint : ''),
      actions: [ACTIONS.TEST, ACTIONS.EXPORT],
    }
  }
  // channel === 'winrt'（缺省）：以下保持原有 Windows 逻辑逐字节不变。
  // —— 配置面：这些不修就永远发不出去 ——
  if (psOk === false) {
    return {
      level: 'error', code: 'powershell_blocked',
      title: th(locale, 'host.health.psBlocked.title'),
      hint: th(locale, 'host.health.psBlocked.hint'),
      actions: [ACTIONS.TEST, ACTIONS.EXPORT],
    }
  }
  // 注意（2026-11-29 真机实测）：用户把本应用通知关掉后，ToastNotifier.Setting 仍可能返回
  // Enabled（系统缓存），**只有注册表 Enabled=0 是真值**。所以两个信号都要看。
  // 环境面：没有桌面 shell 的会话，toast 根本没有地方显示（服务会话 / 远程断开 / Server Core）
  if (p.explorerInSession === false) {
    return {
      level: 'error', code: 'no_desktop_session',
      title: th(locale, 'host.health.noDesktop.title'),
      hint: th(locale, 'host.health.noDesktop.hint'),
      actions: [ACTIONS.EXPORT],
    }
  }
  if (effectiveSetting === 'DisabledForApplication' || p.appEnabled === 0) {
    // Issue #5（Win11 Build 26300 实测）：HKCU 注册表已 Enabled=1/ShowBanner=1，
    // 但 WpnUserService 的 wpndatabase.db（WinRT）仍报 DisabledForApplication。
    // Windows 11 不会把 HKCU 注册表写入同步回 wpndatabase.db，继续让用户点「自动修复」
    // 只会陷入死循环——此时 Open Windows Settings 才是真正出路，REPAIR/EXPORT 仍保留。
    const hkcuAlreadyOn = effectiveSetting === NOTIFICATION_SETTINGS.DISABLED_FOR_APPLICATION
      && p.appEnabled !== 0 && p.appEnabled !== '0'
      && (p.appEnabled === 1 || p.appEnabled === '1' || p.appShowBanner === 1 || p.appShowBanner === '1')
    if (hkcuAlreadyOn) {
      return {
        level: 'error', code: 'os_disabled_app',
        title: th(locale, 'host.health.osApp.title'),
        hint: th(locale, 'host.health.osAppWpn.hint'),
        actions: [ACTIONS.OPEN_SETTINGS, ACTIONS.REPAIR, ACTIONS.EXPORT],
      }
    }
    // 首次/确实未开：这个开关就在 HKCU 下，属于本用户权限内的事：**插件自己改**，
    // 同时给 Windows 设置与导出诊断两个出口，避免修复无效时没有下一步。
    return {
      level: 'error', code: 'os_disabled_app',
      title: th(locale, 'host.health.osApp.title'),
      hint: th(locale, 'host.health.osApp.hint'),
      actions: [ACTIONS.REPAIR, ACTIONS.OPEN_SETTINGS, ACTIONS.EXPORT],
    }
  }
  if (effectiveSetting === NOTIFICATION_SETTINGS.DISABLED_BY_GROUP_POLICY) {
    // 组策略在 HKLM，改它要管理员——插件不动，只说明白
    return {
      level: 'error', code: 'os_disabled_policy',
      title: th(locale, 'host.health.osPolicy.title', { setting: effectiveSetting }),
      hint: th(locale, 'host.health.osPolicy.hint'),
      actions: [ACTIONS.OPEN_SETTINGS, ACTIONS.EXPORT],
    }
  }
  if (effectiveSetting === NOTIFICATION_SETTINGS.DISABLED_BY_MANIFEST) {
    // "应用清单不允许"对未打包应用通常等价于"身份没被 Windows 完整识别"：重新注册自己的身份
    // 是有意义的动作，所以给 REPAIR（与 selfcheck.decideRepairs 的可修复判断保持一致），
    // 而不是像组策略那样只给"去设置页看看"。修不好再靠 EXPORT 把证据交出去。
    return {
      level: 'error', code: 'os_disabled_manifest',
      title: th(locale, 'host.health.osManifest.title', { setting: effectiveSetting }),
      hint: th(locale, 'host.health.osManifest.hint'),
      actions: [ACTIONS.REPAIR, ACTIONS.EXPORT],
    }
  }
  // 兜底（防未来 Windows 新增枚举）：不在已知集合里的 setting 一律报错，绝不落入下面的绿色分支。
  // 旧代码只认识写死的几个值，新增枚举会被当成"配置正常"静默判绿——这正是 P0-1 的同类风险。
  if (!isKnownSetting(setting)) {
    return {
      level: 'error', code: 'os_disabled_unknown',
      title: th(locale, 'host.health.osUnknown.title', { setting }),
      hint: th(locale, 'host.health.osUnknown.hint'),
      actions: [ACTIONS.REPAIR, ACTIONS.EXPORT],
    }
  }
  if (effectiveSetting === 'DisabledForUser') {
    // 全局总开关：影响整机所有应用，不静默改；给一键修复按钮（用户点了才动）
    return {
      level: 'error', code: 'os_disabled_user',
      title: th(locale, 'host.health.osUser.title'),
      hint: th(locale, 'host.health.osUser.hint'),
      actions: [ACTIONS.FIX_OS, ACTIONS.OPEN_SETTINGS],
    }
  }
  // 注册表里 NOC_GLOBAL_SETTING_TOASTS_ENABLED=0：这是"全局通知被关"的另一种真值。
  // 为什么单列一条：ToastNotifier.Setting 会缓存（2026-11-29 真机实测过缓存行为），
  // 用户刚关掉全局开关时它仍可能报 Enabled，只有注册表这个 0 骗不了人。
  // 2026-11-30 用户模拟复核 P1-3：PushNotifications\ToastEnabled 是**另一个**全局开关
  // （regfix 的 shouldAutoFixGlobal 一直把它当真值位用），health 旧版漏看它 → 该值为 0 时仍判绿。
  // 两个字段都要覆盖；null/'' 表示"没设过"，绝不能当 0（Number(null)===0 的坑）。
  const globalToastsOff = p.globalToastsEnabled === 0 || p.globalToastsEnabled === '0'
  const toastEnabledOff = p.toastEnabled === 0 || p.toastEnabled === '0'
  if (globalToastsOff || toastEnabledOff) {
    return {
      level: 'error', code: 'os_toasts_off',
      title: th(locale, 'host.health.osToastsOff.title'),
      hint: th(locale, 'host.health.osToastsOff.hint'),
      actions: [ACTIONS.FIX_OS, ACTIONS.OPEN_SETTINGS],
    }
  }
  // 横幅被关（ShowBanner=0）：通知照样进通知中心、历史里也留着，就是不在屏幕上弹 ——
  // 用户嘴里"历史里有、屏幕上没弹"最常见的成因，而且只影响本应用，改它不需要管理员。
  //
  // 顺序选择（放在 no_identity 之前，按需求方指示）：横幅给出的是"为什么看不见"的具体解释，
  // 对得上用户描述的现象；缺身份时 Windows 会整条丢弃通知，而两条都收敛到同一个 REPAIR 动作上，
  // 所以先报横幅不会把人引到别的修法上。反过来的话，用户修好身份还会再撞一次横幅。
  // 注：真正写 ShowBanner=1 由 regfix 的 mode='banner' 负责；index.js 的 repair 路由目前
  // 只跑 mode='app'/'global'，把 'banner' 接进去是 Host 侧（index.js）的活，不在本文件范围。
  if (p.appShowBanner === 0) {
    return {
      level: 'error', code: 'banner_off',
      title: th(locale, 'host.health.bannerOff.title'),
      hint: th(locale, 'host.health.bannerOff.hint'),
      actions: [ACTIONS.REPAIR],
    }
  }
  // 🔴 独立复核 P0：快捷方式存在 ≠ 身份可用。CreateToastNotifier 返回 null 时探针写
  // 'NoIdentity'，而旧判定只看"快捷方式在不在"，于是一个"快捷方式在、身份却翻译不出来"的
  // 机器会被判成绿色、还不会触发重注册 —— 用户永远收不到通知。这里必须单列一级。
  if (setting === 'NoIdentity') {
    return {
      level: 'error', code: 'no_identity',
      title: th(locale, 'host.health.noIdentitySetting.title'),
      hint: th(locale, 'host.health.noIdentitySetting.hint'),
      actions: [ACTIONS.REPAIR, ACTIONS.EXPORT],
    }
  }
  // 测试模式合成态（AUTOREG 关闭时 runSelfCheck 造的假探针，shortcut=null/setting=Unknown）：
  // 不是真缺身份，别报 no_identity 红字误导人去点永远不会成功的「自动修复」（2026-12-15 事故）。
  // 放在 NoIdentity 之后、!hasShortcut 之前：真 NoIdentity 仍优先报 error，合成态在此单列 warn。
  // 作用域须与合成态形状对齐（setting==='Unknown' && !p.shortcut）：带真实探针形状的 testMode 标记不放宽，继续走正常判定。
  if (p.testMode === true && setting === 'Unknown' && !p.shortcut) {
    return {
      level: 'warn', code: 'test_mode',
      title: th(locale, 'host.health.testMode.title'),
      hint: th(locale, 'host.health.testMode.hint'),
      actions: [],
    }
  }
  // F6 顺序说明：探针超时（timedOut）时 shortcut=null 是合成态、不可信，不能据此判 no_identity；
  // 下面的超时 warn 已移到 delivery_failed 之后（error 优先），这里先跳过缺快捷方式判定，
  // 单信号超时仍由后面的 selfcheck_timeout 分支给出，不会落回 no_identity。
  if (!hasShortcut && p.timedOut !== true) {
    // 与上面 NoIdentity 那条一致：修复之外必须给「导出诊断」出口——修复反复失败时用户才有下一步
    // （2026-11-30 用户模拟复核 P0-2：脚本被组策略/安全软件拦住时，点自动修复永远失败却没有出口）。
    return {
      level: 'error', code: 'no_identity',
      title: th(locale, 'host.health.noIdentity.title'),
      hint: th(locale, 'host.health.noIdentity.hint'),
      actions: [ACTIONS.REPAIR, ACTIONS.EXPORT],
    }
  }
  // —— 证据面：配置看着对，但真发不出去 / 从没真发过 ——
  if (lastDelivery && lastDelivery.ok === false) {
    const why = String(lastDelivery.stderr || '').replace(/\s+/g, ' ').slice(0, 140)
    // suppressed = toast 脚本在 Show 前读到 Windows 禁用并主动 exit 3（stderr 是英文原文）。
    // 给用户看中文结论，别把 "toast suppressed by Windows: Setting=..." 直接糊到界面上。
    const hint = lastDelivery.timeout
      ? th(locale, 'host.health.deliveryFailed.hintTimeout')
      : lastDelivery.suppressed
        ? th(locale, 'host.health.deliveryFailed.hintSuppressed', { setting: (suppressedSettingRaw || setting) })
        : why ? th(locale, 'host.health.deliveryFailed.hintWhy', { why }) : th(locale, 'host.health.deliveryFailed.hintGeneric')
    return {
      level: 'error', code: 'delivery_failed',
      title: th(locale, 'host.health.deliveryFailed.title') + (failStreak >= 3 ? th(locale, 'host.health.deliveryFailed.titleStreakSuffix', { n: failStreak }) : ''),
      hint,
      actions: [ACTIONS.TEST, ACTIONS.EXPORT],
    }
  }
  // F6：环境面 warn（探针超时 / PowerShell 受限语言）移到全部 error 分支
  // （powershell_blocked、Disabled*、banner_off、no_identity、delivery_failed 等）之后：
  // 多信号时硬错误优先出横幅，不再被次要环境信号盖成黄字。单信号时上面的硬错误都不触发，
  // 输出与旧顺序一致（超时单信号靠 !hasShortcut 处的 timedOut 守卫不落回 no_identity）。
  // 探针超时（notify-state.ps1 在 20s 内没跑完）≠ 身份未注册：开始菜单很大 / 机器慢 / 杀软扫描时
  // 正常机器也会超时。旧逻辑把它当成 shortcut:null 的合成 state → 报"身份还没注册、点自动修复"，
  // 用户被引向一个永远不会成功的修复（2026-11-30 用户模拟复核 P1-4）。这里单列一级，只说"没测完"。
  if (p.timedOut === true) {
    return {
      level: 'warn', code: 'selfcheck_timeout',
      title: th(locale, 'host.health.timeout.title'),
      hint: th(locale, 'host.health.timeout.hint'),
      actions: [ACTIONS.TEST, ACTIONS.EXPORT],
    }
  }
  // PowerShell 受限语言模式：注册脚本会被拒绝；注册表那条路仍可用，所以只是警告
  if (String(p.languageMode || '') === 'ConstrainedLanguage') {
    return {
      level: 'warn', code: 'ps_constrained',
      title: th(locale, 'host.health.psConstrained.title'),
      hint: th(locale, 'host.health.psConstrained.hint'),
      actions: [ACTIONS.TEST, ACTIONS.EXPORT],
    }
  }
  // —— 系统抑制面：配置和投递都正常，但 Windows 现在就是不往屏幕上弹 ——
  // 位置：在 delivery_failed 之后（真发失败是更硬的证据，先报它），但在 ok 分支之前 ——
  // 免打扰开着时"发送成功"也只进通知中心，这时候报绿色等于骗人。
  // 也必须早于"去点测试通知"那几条：免打扰下测试通知同样不弹，先让用户把免打扰关掉。
  // 只判 6(QUIET_TIME) 和 1(NOT_PRESENT)。2/3/4 不判：本机空闲时就会返回 2（实测），
  // 误报风险没排除，它们只出现在诊断报告里。
  if (quns === 6) {
    return {
      level: 'warn', code: 'suppressed_dnd',
      title: th(locale, 'host.health.suppressedDnd.title'),
      hint: th(locale, 'host.health.suppressedDnd.hint'),
      actions: [ACTIONS.OPEN_SETTINGS, ACTIONS.TEST],
    }
  }
  if (quns === 1) {
    return {
      level: 'warn', code: 'suppressed_locked',
      title: th(locale, 'host.health.suppressedLocked.title'),
      hint: th(locale, 'host.health.suppressedLocked.hint'),
      actions: [ACTIONS.TEST],
    }
  }
  if (!protocolOk) {
    return {
      level: 'warn', code: 'no_protocol',
      title: th(locale, 'host.health.noProtocol.title'),
      hint: th(locale, 'host.health.noProtocol.hint'),
      actions: [ACTIONS.REPAIR],
    }
  }
  // 协议键还在、command 字符串也还匹配，但注册时写死的绝对路径已经不存在了
  // （插件升级/安装目录搬迁后的典型现场，2026-11-30 用户模拟复核 P1-2）：
  // 点通知正文/按钮会永久无反应，wscript 带 //B 连黑窗都没有，而旧逻辑仍判绿。
  // 只有探针明确输出 false 才判（旧探针没有这个字段 = undefined，按原逻辑处理，向后兼容）。
  if (p.protocolTargetExists === false) {
    return {
      level: 'warn', code: 'protocol_target_missing',
      title: th(locale, 'host.health.protocolTargetMissing.title'),
      hint: th(locale, 'host.health.protocolTargetMissing.hint'),
      actions: [ACTIONS.REPAIR],
    }
  }
  // 旧目录的处理器还在（pnpm 升级常保留旧版目录）也会判绿，但点按钮实际跑旧 handler、
  // 新按钮会被静默吞掉。探针明确给出「不是当前目录」时按需重注册处理（死角审查 P2-2）。
  if (p.protocolTargetCurrent === false) {
    return {
      level: 'warn', code: 'protocol_target_stale',
      title: th(locale, 'host.health.protocolTargetStale.title'),
      hint: th(locale, 'host.health.protocolTargetStale.hint'),
      actions: [ACTIONS.REPAIR],
    }
  }
  // dsh:// 指向的程序不存在：通知里的「去 DSH 确认」和点正文跳转会无反应（US-3 P2）。
  // 这是 DSH 自己注册的协议，插件不替它改，只如实告警。
  if (p.dshOpenTargetExists === false) {
    return {
      level: 'warn', code: 'dsh_open_target_missing',
      title: th(locale, 'host.health.dshOpenTargetMissing.title'),
      hint: th(locale, 'host.health.dshOpenTargetMissing.hint'),
      actions: [],
    }
  }
  // wscript/VBScript 缺失或被策略禁用：toast 按钮点了没反应（US-3 P2）。
  // wscript.exe 存在不等于 VBScript 可用：企业策略可以只禁用 WSH 的 VBScript 引擎（vbsOk=false），
  // 症状与缺 wscript 完全相同（按钮静默无效），所以两条信号并到同一分支。
  if (p.wscriptExists === false || p.vbsOk === false) {
    // 例外：WSH 不可用但协议已正常回退到 notify-action-handler.ps1（PowerShell 版处理器），
    // 且目标存在、是当前版本时，按钮并不依赖 wscript/VBScript，不能再报 wscript_missing。
    // 只有三项都明确为 true 才放行（null/undefined = 探针没证实，按原逻辑告警）。
    const fellBackToPsHandler = p.protocolOk === true &&
      p.protocolTargetExists === true &&
      p.protocolTargetCurrent === true &&
      /notify-action-handler\.ps1/i.test(String(p.protocolCommand || ''))
    if (!fellBackToPsHandler) {
      return {
        level: 'warn', code: 'wscript_missing',
        title: th(locale, 'host.health.wscriptMissing.title'),
        hint: th(locale, 'host.health.wscriptMissing.hint'),
        actions: [],
      }
    }
  }
  // 安装时刚验证通过、进程又刚重启（还没有本进程的投递记录）：别一上来就报黄制造焦虑。
  // 🔴 2026-11-30 用户模拟复核 P1-1：install.ok 只等于"安装时那条 PowerShell 退出码 0"，
  // Windows 是否真的显示了无法从退出码得知；而且系统明确禁用时它也可能为 true（静默丢弃）。
  // 所以 ① 文案降级成"脚本没报错"；② setting 属于已知禁用值时绝不拿它当"已验证"依据——
  // 那种情况上面几条更硬的 error 分支已经先返回了，这里再挡一次防止未来分支顺序被改坏。
  if (!lastDelivery && install && install.ok && !DISABLED_SETTINGS.includes(setting)) {
    return {
      level: 'ok', code: 'ok',
      title: th(locale, 'host.health.installOk.title'),
      hint: dndUnknownHint,
      actions: [ACTIONS.TEST],
    }
  }
  if (!lastDelivery) {
    return {
      level: 'warn', code: 'never_verified',
      title: th(locale, 'host.health.neverVerified.title'),
      hint: [th(locale, 'host.health.neverVerified.hint'), dndUnknownHint].filter(Boolean).join(clauseSeparator(locale)),
      actions: [ACTIONS.TEST],
    }
  }
  if (failStreak > 0) {
    return {
      level: 'warn', code: 'recovered',
      title: th(locale, 'host.health.recovered.title', { n: failStreak }),
      hint: [th(locale, 'host.health.recovered.hint'), dndUnknownHint].filter(Boolean).join(clauseSeparator(locale)),
      actions: [ACTIONS.EXPORT],
    }
  }
  return {
    level: 'ok', code: 'ok',
    // 🔴 证据面措辞（2026-11-30 P1-1）：PowerShell 退出码 0 只代表"投递脚本没报错"，
    // Windows 是否真的把卡片显示出来不归插件控制，所以不能写"真发成功"。
    title: lastDelivery.fallback
      ? th(locale, 'host.health.okFallback.title')
      : th(locale, 'host.health.okNormal.title'),
    // F14：系统免打扰探针失败（unknown）时 fail-open 不静音，但要让用户知道原因，而不是全绿无感。
    hint: dndUnknownHint,
    actions: [ACTIONS.TEST],
  }
}

/** 给「导出诊断」用的纯文本报告：不含通知正文、不含凭据、不含会话 id */
export function buildDiagnosticReport({ health, probe, psOk, lastDelivery, pluginVersion, failStreak, platform, nodeVersion, checkedAt, osBuild, settingsSummary, lastClickAction, identity, dnd }, locale = 'zh') {
  const lines = []
  // 中文是双宽字符，padEnd 按字符数会在终端里歪掉；直接 key: value 最稳
  const put = (k, v) => lines.push(String(k) + ': ' + String(v))
  // 探针时刻单独输出（issue #3）：探针可能取自缓存，与投递不在同一时刻，
  // 没有这个时间点就看不出「探针 Unknown」和「投递被拒」的时间错位。
  const fmtTime = (v) => {
    if (v === null || v === undefined || v === '') return 'unknown'
    const d = new Date(v)
    return Number.isNaN(d.getTime()) ? String(v) : d.toISOString()
  }
  lines.push(th(locale, 'host.health.report.title'))
  lines.push(th(locale, 'host.health.report.generatedAt', { time: new Date().toISOString() }))
  lines.push('')
  lines.push(th(locale, 'host.health.report.conclusion'))
  put(th(locale, 'host.health.report.statusCode'), health?.code || 'unknown')
  put(th(locale, 'host.health.report.level'), health?.level || 'unknown')
  put(th(locale, 'host.health.report.description'), health?.title || '')
  lines.push('')
  lines.push(th(locale, 'host.health.report.environment'))
  put(th(locale, 'host.health.report.pluginVersion'), pluginVersion || 'unknown')
  put('Node', nodeVersion || '')
  put(th(locale, 'host.health.report.platform'), platform || '')
  put(th(locale, 'host.health.report.osBuild'), osBuild || probe?.osBuild || 'unknown')
  put('PowerShell', psOk === true ? 'available' : psOk === false ? 'BLOCKED' : 'not-tested')
  lines.push('')
  lines.push(th(locale, 'host.health.report.notificationConfig'))
  put('AUMID', probe?.aumid || '')
  put(th(locale, 'host.health.report.checkedAt'), fmtTime(checkedAt || probe?.checkedAt))
  put(th(locale, 'host.health.report.shortcut'), probe?.shortcut ? 'yes' : 'NO')
  put(th(locale, 'host.health.report.systemSetting'), probe?.setting || 'Unknown')
  // settingSource（WS4B 探针会提供）：Setting 是系统实时判定还是缓存，缺失时整行不输出（兼容旧探针）。
  if (probe?.settingSource) put(th(locale, 'host.health.report.settingSource'), String(probe.settingSource).slice(0, 120))
  put(th(locale, 'host.health.report.masterSwitch'), probe?.toastEnabled === 0 ? 'OFF' : 'on/default')
  // 三态与 appBanner 同口径（issue #5）：0=OFF，1=on，缺值/null/''=not-set（没设过 ≠ 开着）
  const tri = (v) => (v === 0 || v === '0' ? 'OFF' : v === 1 || v === '1' ? 'on' : 'not-set')
  put(th(locale, 'host.health.report.appSwitch'), tri(probe?.appEnabled))
  put(th(locale, 'host.health.report.protocolRegistered'), probe?.protocolOk ? 'yes' : 'NO')
  // 协议指向的脚本还在不在：升级/移动目录后 command 字符串还在、文件没了 → 点正文/按钮永久无反应
  // （2026-11-30 用户模拟复核 P1-2）。旧探针没有这个字段时写 unknown，不猜。
  put(th(locale, 'host.health.report.protocolTargetExists'), probe?.protocolTargetExists === true ? 'yes'
    : probe?.protocolTargetExists === false ? th(locale, 'host.health.report.protocolTargetExistsNo') : 'unknown')
  put(th(locale, 'host.health.report.protocolTargetCurrent'), probe?.protocolTargetCurrent === true ? 'yes'
    : probe?.protocolTargetCurrent === false ? th(locale, 'host.health.report.protocolTargetCurrentNo') : 'unknown')
  put(th(locale, 'host.health.report.dshTargetExists'), probe?.dshOpenTargetExists === true ? 'yes'
    : probe?.dshOpenTargetExists === false ? th(locale, 'host.health.report.dshTargetNo') : 'unknown')
  put(th(locale, 'host.health.report.wscriptAvailable'), probe?.wscriptExists === true ? 'yes'
    : probe?.wscriptExists === false ? th(locale, 'host.health.report.wscriptNo') : 'unknown')
  // VBScript 永远输出一行（issue #4）：wscript.exe 在但 VBScript 引擎被策略禁用时同样是
  // "按钮点了没反应"。非布尔（旧探针/未测）写 unknown；有 wshDisabledReason 时一并输出。
  {
    const vbs = probe?.vbsOk === true
      ? th(locale, 'host.health.report.vbscriptEnabled')
      : probe?.vbsOk === false
        ? th(locale, 'host.health.report.vbscriptDisabled')
        : th(locale, 'host.health.report.vbscriptUnknown')
    const reason = probe?.wshDisabledReason
      ? th(locale, 'host.health.report.wshDisabledReason', { reason: scrubUserPaths(probe.wshDisabledReason).slice(0, 160) })
      : ''
    put(th(locale, 'host.health.report.vbscript'), vbs + reason)
  }
  // AUMID 图标目标缺失：toast 标题栏图标空白 / 通知身份链不完整，selfcheck 会重注册修它。
  if (probe?.iconTargetExists !== undefined && probe?.iconTargetExists !== null) {
    put('icon target', probe.iconTargetExists === true ? 'yes'
      : probe.iconTargetExists === false ? 'NO (AUMID icon missing; re-register identity)' : 'unknown')
  }
  // 协议命令摘要（issue #4）：只摘录并脱敏用户目录，绝不带个人用户名。
  if (probe?.protocolCommand) {
    put(th(locale, 'host.health.report.protocolCommand'), scrubUserPaths(probe.protocolCommand).slice(0, 300))
  }
  if (probe?.dshOpenCommand) {
    put(th(locale, 'host.health.report.dshOpenCommand'), scrubUserPaths(probe.dshOpenCommand).slice(0, 300))
  }
  put(th(locale, 'host.health.report.probeError'), localizeProbeError(probe?.error || '', locale))
  lines.push('')
  // 插件自身的开关与最近动作（issue #4 诊断盲区）：用户点通知没反应时，先分清是
  // 开关关着、动作没被消费、还是令牌过期。只输出摘要，绝不含 sessionId/令牌/命令全文。
  lines.push(th(locale, 'host.health.report.pluginSettings'))
  const onOff = (v) => (v === true ? 'on' : v === false ? 'off' : 'unknown')
  put(th(locale, 'host.health.report.clickEnabled'), onOff(settingsSummary?.clickEnabled))
  put(th(locale, 'host.health.report.approvalButtons'), onOff(settingsSummary?.approvalButtons))
  put(th(locale, 'host.health.report.approveEnabled'), onOff(settingsSummary?.approveEnabled))
  // 离席 Webhook 只输出非敏感摘要：绝不输出 webhookUrl（含 token/路径/主机），只输出模板与触发条件。
  // 仅在开启时追加一行，未开启/旧调用不新增任何行，保持既有报告逐字节不变。
  if (settingsSummary?.webhookEnabled === true) {
    const safeTemplate = WEBHOOK_TEMPLATES.includes(settingsSummary.webhookTemplate) ? settingsSummary.webhookTemplate : 'generic'
    const safeTrigger = WEBHOOK_TRIGGERS.includes(settingsSummary.webhookTrigger) ? settingsSummary.webhookTrigger : 'away'
    const signedPart = settingsSummary.webhookSigned === true ? ', signed=yes' : ''
    put('webhook', 'on (template=' + safeTemplate + ', trigger=' + safeTrigger + signedPart + ')')
  }
  if (settingsSummary?.notifySubagentErrors === true) {
    put('subagentErrors', 'on')
  }
  {
    const id = identity && typeof identity === 'object' ? identity : {}
    put(th(locale, 'host.health.report.identity'),
      'mode=' + (id.mode || 'unknown') +
      ' source=' + (id.source ? scrubUserPaths(id.source) : '-') +
      ' matched=' + (id.matched || 'none'))
  }
  put(th(locale, 'host.health.report.lastClickAction'),
    lastClickAction && lastClickAction.event
      ? String(lastClickAction.event).slice(0, 40) + ' @ ' + fmtTime(lastClickAction.at)
      : 'none')
  lines.push('')
  // 系统抑制状态：这三项决定"通知进了通知中心但屏幕上没弹"。
  // 缺值一律写 not-set（不是 OFF）：没设过 = 用系统默认，不能当成"用户关掉了"。
  lines.push(th(locale, 'host.health.report.suppressionState'))
  put(th(locale, 'host.health.report.appBanner'), tri(probe?.appShowBanner))
  put(th(locale, 'host.health.report.globalNotifications'), tri(probe?.globalToastsEnabled))
  const qunsText = probe?.quns === null || probe?.quns === undefined || probe?.quns === ''
    ? 'not-set'
    : String(probe.quns) + ' ' + (probe.qunsName || describeQuns(probe.quns))
  put(th(locale, 'host.health.report.systemState'), qunsText)
  // QUNS 2/3/4（忙碌/全屏/演示）只是信息性提示：实测本机空闲也会返回 2，
  // 判定层刻意不用它们阻断，报告里也写明"非阻断"，避免用户误以为通知被它们挡住。
  const qunsNum = qunsText === 'not-set' ? null : Number(probe.quns)
  if (qunsNum === 2 || qunsNum === 3 || qunsNum === 4) {
    lines.push('quns note: ' + qunsNum + ' (' + describeQuns(qunsNum) + ') is informational only; it does not block notifications')
  }
  if (dnd && typeof dnd === 'object') {
    const dndActive = dnd.ok === true ? String(Boolean(dnd.active)) : 'unknown'
    const dndParts = ['active=' + dndActive, 'source=' + String(dnd.source || 'none')]
    if (typeof dnd.crossCheck === 'string' && dnd.crossCheck.trim()) {
      dndParts.push('crossCheck=' + dnd.crossCheck.replace(/[\r\n]+/g, ' ').trim().slice(0, 64))
    }
    put('system DND probe', dndParts.join(' '))
  }
  lines.push('')
  lines.push(th(locale, 'host.health.report.lastDelivery'))
  if (lastDelivery) {
    put(th(locale, 'host.health.report.success'), lastDelivery.ok ? 'yes' : 'NO')
    put(th(locale, 'host.health.report.exitCode'), String(lastDelivery.code))
    put(th(locale, 'host.health.report.timeout15s'), lastDelivery.timeout ? 'yes' : 'no')
    put(th(locale, 'host.health.report.fallbackScript'), lastDelivery.fallback ? 'yes' : 'no')
    put(th(locale, 'host.health.report.time'), new Date(lastDelivery.at).toISOString())
    put(th(locale, 'host.health.report.deliveryAumid'), lastDelivery.aumid || probe?.aumid || 'unknown')
    put(th(locale, 'host.health.report.deliverySuppressedSetting'), parseSuppressedSetting(lastDelivery.stderr || lastDelivery.stderrTail || '')
      || (DISABLED_SETTINGS.includes(String(lastDelivery.suppressedSetting || '')) ? String(lastDelivery.suppressedSetting) : '')
      || parseSuppressedSetting(lastDelivery.suppressedSetting || '') || 'unknown')
    put(th(locale, 'host.health.report.errorTail'), String(lastDelivery.stderr || '').replace(/\s+/g, ' ').slice(0, 400))
  } else {
    lines.push(th(locale, 'host.health.report.notDeliveredYet'))
  }
  put(th(locale, 'host.health.report.consecutiveFailures'), String(failStreak || 0))
  return lines.join('\n')
}
/**
 * 生成"一键报错"的 GitHub issue 链接：把诊断摘要塞进 body，用户点一下就到作者仓库。
 * 不做任何网络上传——是否发出去由用户在浏览器里确认。
 * health.level==='ok' 时用中性的"反馈"标题（不是"通知无法显示"），并在正文顶部
 * 放一句症状引导（issue #4：全绿时也可能是点击/审批/声音问题）。
 */
export function buildIssueUrl(text, repo = 'chaot363/dsh-notification-focus', locale = 'zh', health = null) {
  const title = th(locale, health && health.level === 'ok'
    ? 'host.health.report.issueTitleFeedback'
    : 'host.health.report.issueTitle')
  const hint = th(locale, 'host.health.report.issueBodyHint')
  const clipped = String(text || '').slice(0, 6000)
  const body = hint ? hint + '\n\n' + clipped : clipped
  return 'https://github.com/' + repo + '/issues/new?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(body)
}
