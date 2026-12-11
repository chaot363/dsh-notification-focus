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
export function evaluateHealth({ probe, psOk, lastDelivery, failStreak = 0, enabled = true, install = null }) {
  const p = probe || {}
  const setting = String(p.setting || 'Unknown')
  const hasShortcut = Boolean(p.shortcut)
  const protocolOk = Boolean(p.protocolOk)
  // 探针给的是 JSON 数字，这里再 Number() 一次：万一中间层把 6 写成 "6"，判定不能漏。
  // null/undefined/'' 明确表示"探针没拿到"，绝不能当成 0（Number(null) === 0 会误判）。
  const quns = p.quns === null || p.quns === undefined || p.quns === '' ? null : Number(p.quns)

  if (!enabled) {
    return {
      level: 'warn', code: 'disabled', title: '通知总开关是关的，现在不会提醒你',
      hint: '打开上面的「启用通知提醒」即可', actions: [],
    }
  }
  // —— 配置面：这些不修就永远发不出去 ——
  if (psOk === false) {
    return {
      level: 'error', code: 'powershell_blocked',
      title: '系统不允许插件调用 PowerShell，通知发不出去',
      hint: '可能是执行策略被组策略强制（AllSigned/Restricted）、安全软件/AppLocker 拦截脚本，或 PowerShell 被移除。把本插件的 powershell.exe 与脚本目录加白后点「重新检查」',
      actions: [ACTIONS.TEST, ACTIONS.EXPORT],
    }
  }
  // 探针超时（notify-state.ps1 在 20s 内没跑完）≠ 身份未注册：开始菜单很大 / 机器慢 / 杀软扫描时
  // 正常机器也会超时。旧逻辑把它当成 shortcut:null 的合成 state → 报"身份还没注册、点自动修复"，
  // 用户被引向一个永远不会成功的修复（2026-11-30 用户模拟复核 P1-4）。这里单列一级，只说"没测完"。
  if (p.timedOut === true) {
    return {
      level: 'warn', code: 'selfcheck_timeout',
      title: '自检超时，没能在限定时间内读完通知状态',
      hint: '开始菜单很大或机器较慢时可能超时，通知未必有问题。点「重新检查」再试一次；反复超时请点「导出诊断」',
      actions: [ACTIONS.TEST, ACTIONS.EXPORT],
    }
  }
  // 注意（2026-11-29 真机实测）：用户把本应用通知关掉后，ToastNotifier.Setting 仍可能返回
  // Enabled（系统缓存），**只有注册表 Enabled=0 是真值**。所以两个信号都要看。
  // 环境面：没有桌面 shell 的会话，toast 根本没有地方显示（服务会话 / 远程断开 / Server Core）
  if (p.explorerInSession === false) {
    return {
      level: 'error', code: 'no_desktop_session',
      title: '这个会话没有桌面（找不到 explorer），Windows 无处显示通知',
      hint: '常见于：以服务方式启动、远程会话已断开、Windows Server 无桌面体验。请在有桌面的登录会话里运行 DSH',
      actions: [ACTIONS.EXPORT],
    }
  }
  // PowerShell 受限语言模式：注册脚本会被拒绝；注册表那条路仍可用，所以只是警告
  if (String(p.languageMode || '') === 'ConstrainedLanguage') {
    return {
      level: 'warn', code: 'ps_constrained',
      title: 'PowerShell 处于受限语言模式，配置脚本可能被拒绝',
      hint: '插件会用 reg.exe 直接改注册表绕开一部分；若仍失败，需要管理员放开 AppLocker/策略',
      actions: [ACTIONS.TEST, ACTIONS.EXPORT],
    }
  }
  if (setting === 'DisabledForApplication' || p.appEnabled === 0) {
    // 这个开关就在 HKCU 下，属于本用户权限内的事：**插件自己改**，不用用户去设置页找。
    return {
      level: 'error', code: 'os_disabled_app',
      title: 'Windows 把「DSH」这个应用的通知关掉了',
      hint: '点「自动修复」由插件直接打开这个开关（只改 HKCU，不需要管理员）',
      actions: [ACTIONS.REPAIR],
    }
  }
  if (setting === NOTIFICATION_SETTINGS.DISABLED_BY_GROUP_POLICY) {
    // 组策略在 HKLM，改它要管理员——插件不动，只说明白
    return {
      level: 'error', code: 'os_disabled_policy',
      title: '系统层面禁止了通知（' + setting + '）',
      hint: '公司/学校电脑常见，需要 IT 放开策略；个人电脑可检查「设置 → 系统 → 通知」顶部开关',
      actions: [ACTIONS.OPEN_SETTINGS, ACTIONS.EXPORT],
    }
  }
  if (setting === NOTIFICATION_SETTINGS.DISABLED_BY_MANIFEST) {
    // "应用清单不允许"对未打包应用通常等价于"身份没被 Windows 完整识别"：重新注册自己的身份
    // 是有意义的动作，所以给 REPAIR（与 selfcheck.decideRepairs 的可修复判断保持一致），
    // 而不是像组策略那样只给"去设置页看看"。修不好再靠 EXPORT 把证据交出去。
    return {
      level: 'error', code: 'os_disabled_manifest',
      title: '系统以「应用清单不允许」为由拒绝了通知（' + setting + '）',
      hint: '点「自动修复」重新注册一次通知身份；仍不行请点「导出诊断」把报告发给作者',
      actions: [ACTIONS.REPAIR, ACTIONS.EXPORT],
    }
  }
  // 兜底（防未来 Windows 新增枚举）：不在已知集合里的 setting 一律报错，绝不落入下面的绿色分支。
  // 旧代码只认识写死的几个值，新增枚举会被当成"配置正常"静默判绿——这正是 P0-1 的同类风险。
  if (!isKnownSetting(setting)) {
    return {
      level: 'error', code: 'os_disabled_unknown',
      title: '系统以未知原因拒绝了通知（' + setting + '）',
      hint: '点「自动修复」重新注册一次通知身份；若仍不行，点「导出诊断」把报告发给作者',
      actions: [ACTIONS.REPAIR, ACTIONS.EXPORT],
    }
  }
  if (setting === 'DisabledForUser') {
    // 全局总开关：影响整机所有应用，不静默改；给一键修复按钮（用户点了才动）
    return {
      level: 'error', code: 'os_disabled_user',
      title: 'Windows 的通知总开关是关的，所有应用都不会弹',
      hint: '点「打开系统通知」由插件改注册表打开（只改 HKCU）；也可以自己去设置里开',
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
      title: 'Windows 的全局通知开关被关掉了，任何应用都不会弹',
      hint: '点「打开系统通知」由插件改注册表打开（只改 HKCU）；也可以自己去设置里开',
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
      title: '这个应用的通知横幅被关掉了——通知只会进通知中心，不会在屏幕上弹出',
      hint: '点「自动修复」由插件把「显示通知横幅」打开（只改 HKCU，不需要管理员）',
      actions: [ACTIONS.REPAIR],
    }
  }
  // 🔴 独立复核 P0：快捷方式存在 ≠ 身份可用。CreateToastNotifier 返回 null 时探针写
  // 'NoIdentity'，而旧判定只看"快捷方式在不在"，于是一个"快捷方式在、身份却翻译不出来"的
  // 机器会被判成绿色、还不会触发重注册 —— 用户永远收不到通知。这里必须单列一级。
  if (setting === 'NoIdentity') {
    return {
      level: 'error', code: 'no_identity',
      title: 'Windows 不认这个通知身份（通知会被静默丢弃，不报错）',
      hint: '点「自动修复」重新注册一次通知身份；若反复出现，点「导出诊断」把报告发给作者',
      actions: [ACTIONS.REPAIR, ACTIONS.EXPORT],
    }
  }
  if (!hasShortcut) {
    // 与上面 NoIdentity 那条一致：修复之外必须给「导出诊断」出口——修复反复失败时用户才有下一步
    // （2026-11-30 用户模拟复核 P0-2：脚本被组策略/安全软件拦住时，点自动修复永远失败却没有出口）。
    return {
      level: 'error', code: 'no_identity',
      title: '通知身份还没注册（Windows 会静默丢弃通知，不报错）',
      hint: '点「自动修复」即可，插件会自动跑一次注册脚本；若反复失败，点「导出诊断」把报告发给作者',
      actions: [ACTIONS.REPAIR, ACTIONS.EXPORT],
    }
  }
  // —— 证据面：配置看着对，但真发不出去 / 从没真发过 ——
  if (lastDelivery && lastDelivery.ok === false) {
    const why = String(lastDelivery.stderr || '').replace(/\s+/g, ' ').slice(0, 140)
    // suppressed = toast 脚本在 Show 前读到 Windows 禁用并主动 exit 3（stderr 是英文原文）。
    // 给用户看中文结论，别把 "toast suppressed by Windows: Setting=..." 直接糊到界面上。
    const hint = lastDelivery.timeout
      ? '最近一次投递超时（15 秒内没有返回，可能是杀毒软件在扫描脚本或系统卡住）；点「发送测试通知」重试，或点「导出诊断」'
      : lastDelivery.suppressed
        ? 'Windows 明确拒绝了这个通知身份（Setting=' + setting + '），不是脚本报错；点「自动修复」重新注册身份，或点「导出诊断」'
        : why ? '底层报错：' + why : '点「发送测试通知」再试一次，或点「导出诊断」把报告发给作者'
    return {
      level: 'error', code: 'delivery_failed',
      title: '通知发不出去：最近一次发送失败' + (failStreak >= 3 ? '（已连续 ' + failStreak + ' 次）' : ''),
      hint,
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
      title: 'Windows 正开着免打扰（专注助手），通知只会进通知中心',
      hint: '点「打开系统通知」去关掉专注助手；想先确认链路也可以点「发送测试通知」，但它同样只会进通知中心',
      actions: [ACTIONS.OPEN_SETTINGS, ACTIONS.TEST],
    }
  }
  if (quns === 1) {
    return {
      level: 'warn', code: 'suppressed_locked',
      title: '屏幕锁着或会话无人，通知可能不显示',
      hint: '解锁后再点「发送测试通知」确认一次；锁屏期间的通知会在解锁后进通知中心',
      actions: [ACTIONS.TEST],
    }
  }
  if (!protocolOk) {
    return {
      level: 'warn', code: 'no_protocol',
      title: '通知能弹，但点正文/点按钮不会有反应（协议没注册）',
      hint: '点「自动修复」注册一次即可',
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
      title: '通知能弹，但点正文/点按钮不会有反应（协议指向的文件已不存在）',
      hint: '点「自动修复」重新注册一次协议即可（插件升级/移动目录后常见）',
      actions: [ACTIONS.REPAIR],
    }
  }
  // 旧目录的处理器还在（pnpm 升级常保留旧版目录）也会判绿，但点按钮实际跑旧 handler、
  // 新按钮会被静默吞掉。探针明确给出「不是当前目录」时按需重注册处理（死角审查 P2-2）。
  if (p.protocolTargetCurrent === false) {
    return {
      level: 'warn', code: 'protocol_target_stale',
      title: '通知能弹，但点正文/点按钮会跑旧版处理器（协议指向的不是当前插件目录）',
      hint: '点「自动修复」把协议重新注册到当前插件目录即可',
      actions: [ACTIONS.REPAIR],
    }
  }
  // dsh:// 指向的程序不存在：通知里的「去 DSH 确认」和点正文跳转会无反应（US-3 P2）。
  // 这是 DSH 自己注册的协议，插件不替它改，只如实告警。
  if (p.dshOpenTargetExists === false) {
    return {
      level: 'warn', code: 'dsh_open_target_missing',
      title: '通知能弹，但「去 DSH 确认」/点通知跳转可能没反应（dsh:// 指向的程序不存在）',
      hint: '通常重装或升级 DSH 会重新注册；也可以检查 Windows 默认应用里的 dsh 链接',
      actions: [],
    }
  }
  // wscript/VBScript 缺失或被策略禁用：toast 按钮点了没反应（US-3 P2）。
  if (p.wscriptExists === false) {
    return {
      level: 'warn', code: 'wscript_missing',
      title: '通知里的按钮可能点了没反应（系统缺少 wscript.exe 或已禁用 VBScript）',
      hint: '请在 Windows「设置 → 应用 → 可选功能」或组策略里启用 Windows Script Host',
      actions: [],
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
      title: '安装时投递脚本没有报错（Windows 是否显示无法确认）；之后每条通知的结果都会记录',
      hint: '',
      actions: [ACTIONS.TEST],
    }
  }
  if (!lastDelivery) {
    return {
      level: 'warn', code: 'never_verified',
      title: '配置看着正常，但还没真发过一条通知',
      hint: '点「发送测试通知」验证一次。它同时会验证身份、协议和 PowerShell 调用',
      actions: [ACTIONS.TEST],
    }
  }
  if (failStreak > 0) {
    return {
      level: 'warn', code: 'recovered',
      title: '最近这条发出去了，但之前失败过 ' + failStreak + ' 次',
      hint: '如果还有"该弹没弹"的情况，点「导出诊断」把报告发我',
      actions: [ACTIONS.EXPORT],
    }
  }
  return {
    level: 'ok', code: 'ok',
    // 🔴 证据面措辞（2026-11-30 P1-1）：PowerShell 退出码 0 只代表"投递脚本没报错"，
    // Windows 是否真的把卡片显示出来不归插件控制，所以不能写"真发成功"。
    title: lastDelivery.fallback
      ? '通知正常（本次用了兜底脚本：图标可能不是鲸鱼）'
      : '通知正常：身份已注册，最近一次投递脚本没有报错（Windows 是否显示无法确认）',
    hint: '',
    actions: [ACTIONS.TEST],
  }
}

/** 给「导出诊断」用的纯文本报告：不含通知正文、不含凭据、不含会话 id */
export function buildDiagnosticReport({ health, probe, psOk, lastDelivery, pluginVersion, failStreak, platform, nodeVersion }) {
  const lines = []
  // 中文是双宽字符，padEnd 按字符数会在终端里歪掉；直接 key: value 最稳
  const put = (k, v) => lines.push(String(k) + ': ' + String(v))
  lines.push('DSH Notification 诊断报告（可整段贴给作者，不含通知正文与会话内容）')
  lines.push('生成时间: ' + new Date().toISOString())
  lines.push('')
  lines.push('== 结论 ==')
  put('状态码', health?.code || 'unknown')
  put('级别', health?.level || 'unknown')
  put('说明', health?.title || '')
  lines.push('')
  lines.push('== 环境 ==')
  put('插件版本', pluginVersion || 'unknown')
  put('Node', nodeVersion || '')
  put('平台', platform || '')
  put('PowerShell', psOk === true ? 'available' : psOk === false ? 'BLOCKED' : 'not-tested')
  lines.push('')
  lines.push('== 通知配置（探针） ==')
  put('AUMID', probe?.aumid || '')
  put('快捷方式', probe?.shortcut ? 'yes' : 'NO')
  put('系统判定', probe?.setting || 'Unknown')
  put('总开关', probe?.toastEnabled === 0 ? 'OFF' : 'on/default')
  put('本应用开关', probe?.appEnabled === 0 ? 'OFF' : 'on/default')
  put('协议已注册', probe?.protocolOk ? 'yes' : 'NO')
  // 协议指向的脚本还在不在：升级/移动目录后 command 字符串还在、文件没了 → 点正文/按钮永久无反应
  // （2026-11-30 用户模拟复核 P1-2）。旧探针没有这个字段时写 unknown，不猜。
  put('协议目标文件存在', probe?.protocolTargetExists === true ? 'yes'
    : probe?.protocolTargetExists === false ? 'NO（点通知正文/按钮会没反应，需重新注册）' : 'unknown')
  put('协议目标是当前版本', probe?.protocolTargetCurrent === true ? 'yes'
    : probe?.protocolTargetCurrent === false ? 'NO（指向旧目录的处理器，点按钮会跑旧版，需重新注册）' : 'unknown')
  put('dsh:// 目标程序存在', probe?.dshOpenTargetExists === true ? 'yes'
    : probe?.dshOpenTargetExists === false ? 'NO（「去 DSH 确认」/跳转可能没反应）' : 'unknown')
  put('wscript.exe 可用', probe?.wscriptExists === true ? 'yes'
    : probe?.wscriptExists === false ? 'NO（通知按钮可能点击无效）' : 'unknown')
  put('探针报错', probe?.error || '')
  lines.push('')
  // 系统抑制状态：这三项决定"通知进了通知中心但屏幕上没弹"。
  // 缺值一律写 not-set（不是 OFF）：没设过 = 用系统默认，不能当成"用户关掉了"。
  lines.push('== 系统抑制状态 ==')
  const tri = (v) => (v === 0 || v === '0' ? 'OFF' : v === 1 || v === '1' ? 'on' : 'not-set')
  put('应用横幅(appShowBanner)', tri(probe?.appShowBanner))
  put('全局通知(globalToastsEnabled)', tri(probe?.globalToastsEnabled))
  const qunsText = probe?.quns === null || probe?.quns === undefined || probe?.quns === ''
    ? 'not-set'
    : String(probe.quns) + ' ' + (probe.qunsName || describeQuns(probe.quns))
  put('系统状态(quns)', qunsText)
  lines.push('')
  lines.push('== 最近一次真实投递 ==')
  if (lastDelivery) {
    put('成功', lastDelivery.ok ? 'yes' : 'NO')
    put('退出码', String(lastDelivery.code))
    put('超时(15s)', lastDelivery.timeout ? 'yes' : 'no')
    put('兜底脚本', lastDelivery.fallback ? 'yes' : 'no')
    put('时间', new Date(lastDelivery.at).toISOString())
    put('报错尾巴', String(lastDelivery.stderr || '').replace(/\s+/g, ' ').slice(0, 400))
  } else {
    lines.push('（还没真发过）')
  }
  put('连续失败', String(failStreak || 0))
  return lines.join('\n')
}
/**
 * 首次安装后要不要主动真发一条验证？
 * 只在"这台机器还没主动验过"时做一次：装完就能知道通不通，而不是等用户某天发现不弹。
 * 失败也只做一次（marker 会记下），否则每次启动都弹一条失败通知，反而变成骚扰。
 */
export function shouldRunFirstCheck(marker, { enabled = true, noToast = false } = {}) {
  if (!enabled || noToast) return false
  if (marker && marker.testedAt) return false
  return true
}
/**
 * 生成"一键报错"的 GitHub issue 链接：把诊断摘要塞进 body，用户点一下就到作者仓库。
 * 不做任何网络上传——是否发出去由用户在浏览器里确认。
 */
export function buildIssueUrl(text, repo = 'chaot363/dsh-notification-focus') {
  const title = '[自动诊断] 通知无法显示'
  const clipped = String(text || '').slice(0, 6000)
  return 'https://github.com/' + repo + '/issues/new?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(clipped)
}
