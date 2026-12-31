// origin: lead/deepseek-v4.1-flash | 2026-11-29T19:50:00+08:00 | 直接改注册表把"通知被关掉"修好（不经 PowerShell，也不需管理员）
//
// 为什么要有这个文件（用户 2026-11-29 原话："关键在于是不是能帮用户配置好"）：
//   0.4.2/0.4.3 只会**告诉**用户"Windows 关掉了本应用的通知，请去设置里打开"。
//   但那个开关就是 `HKCU\...\Notifications\Settings\<AUMID>\Enabled`，写它是本用户权限内的事，
//   完全不需要管理员、也不需要 PowerShell —— 那就该由插件自己改好，而不是让用户去找。
//   只有"全局通知总开关/勿扰"这种影响整个系统的，才只在用户点按钮时改（明确授权），
//   组策略（HKLM）则根本不改，只如实说明。
//
// 用 reg.exe 而不是 PowerShell：这样连"PowerShell 被安全软件拦掉"的机器也能修注册表。

export const APP_AUMID = 'DshNotification'

const NOTIF_SETTINGS = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings'
const PUSH = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications'

/** 本应用的通知开关（我们自己的身份，改它等于替用户把"这个插件的通知"打开） */
export const APP_KEY = NOTIF_SETTINGS + '\\' + APP_AUMID

/**
 * 合法的 AUMID → 注册表子键名。
 * AUMID 来自调用方（未来可能是打包身份），拼进注册表路径前必须挡掉路径分隔符和引号，
 * 否则一条参数数组会把值写到别的键上。非法值一律退回默认身份，绝不猜。
 */
export function appKeyFor(aumid) {
  const raw = aumid === null || aumid === undefined ? '' : String(aumid).trim()
  const safe = raw && !/[\\/"]/.test(raw) ? raw : APP_AUMID
  return NOTIF_SETTINGS + '\\' + safe
}

/** 一条 reg add 参数数组。全部走数组形式交给 spawn，绝不拼命令字符串。 */
const dword = (key, name) => ['add', key, '/v', name, '/t', 'REG_DWORD', '/d', '1', '/f']

/**
 * 生成 reg.exe 的参数列表（纯函数，便于单测）。
 * mode:
 *   'app'    —— 打开本应用的通知开关（Enabled / 通知中心 / 横幅），可自动执行
 *   'banner' —— 只打开本应用的横幅（用户只被横幅挡住时，别顺手改别的）
 *   'global' —— 打开全局通知总开关 + 清掉全局抑制位（必须由用户点按钮触发）
 * @param {'app'|'banner'|'global'|string} mode
 * @param {{aumid?: string}} [opts]
 */
export function buildRegCommands(mode, { aumid = APP_AUMID, includeApp = true } = {}) {
  const key = appKeyFor(aumid)
  if (mode === 'app') {
    return [
      dword(key, 'Enabled'),
      dword(key, 'ShowInActionCenter'),
      // 横幅是这个应用独有的开关：Enabled=1 只保证"进通知中心"，ShowBanner=1 才保证"屏幕上弹"。
      dword(key, 'ShowBanner'),
    ]
  }
  if (mode === 'banner') {
    return [dword(key, 'ShowBanner')]
  }
  if (mode === 'global') {
    const cmds = [
      dword(PUSH, 'ToastEnabled'),
      // 注册表里"全局通知"的真值位，和 ToastEnabled 是两个开关，缺一个仍可能不弹
      dword(NOTIF_SETTINGS, 'NOC_GLOBAL_SETTING_TOASTS_ENABLED'),
    ]
    // includeApp=false：用宿主（DSH 自己的）身份时，绝不顺手打开 DSH 的通知开关
    // （独立复核 P0：那等于替用户改了别的应用的决定）
    if (includeApp) cmds.push(dword(key, 'Enabled'))
    return cmds
  }
  return []
}

/**
 * 该不该自动改注册表？
 * 只在"本应用被系统关掉、而插件自己是开着的"这一种情况下自动动手。
 * 全局关闭/组策略一律不自动改（那是用户的全局决定，或需要管理员权限）。
 */
export function shouldAutoFix(probe, { enabled = true } = {}) {
  if (!enabled) return false
  const setting = String(probe?.setting || '')
  if (setting === 'DisabledForApplication') {
    // Issue #5（Win11 wpndatabase.db 脱节）：HKCU 已 Enabled=1 且 ShowBanner=1 时再写注册表无效，避免无限循环写入
    if (probe?.appEnabled === 1 && probe?.appShowBanner === 1) return false
    return true
  }
  // 有的系统不报 DisabledForApplication，而是直接把本应用键写成 Enabled=0
  if (probe && probe.appEnabled === 0) return true
  // 横幅（ShowBanner=0）**故意不在这里自动改**：有人就是只要通知中心、不要横幅，
  // 静默改会把用户的主动选择抹掉。横幅只在用户点了「自动修复」时用 mode='banner' 修。
  return false
}

import { th } from './i18n.js'

/** 修复结果的用户可见说明（写进设置页那一行）。locale 缺省 zh 保既有调用签名。 */
export function describeRegFix(mode, result, locale = 'zh') {
  const okCount = Array.isArray(result?.ok) ? result.ok.length : 0
  const failCount = Array.isArray(result?.failed) ? result.failed.length : 0
  if (okCount === 0 && failCount === 0) return ''
  if (failCount === 0) {
    if (mode === 'global') return th(locale, 'host.regfix.globalOk')
    if (mode === 'banner') return th(locale, 'host.regfix.bannerOk')
    return th(locale, 'host.regfix.appOk')
  }
  return th(locale, 'host.regfix.failed', { n: failCount })
}
/**
 * 装的时候要不要连"全局通知总开关"一起打开？
 * 判断依据很窄，避免乱动用户的系统设置：
 *   - 插件自己是开着的；
 *   - 全局确实关着（EnabledForUser / ToastEnabled=0）；
 *   - **这台机器从来没成功投递过**（说明不是"用户故意关掉但还是想要弹窗"的奇怪状态）；
 *   - 本次安装还没自动开过（globalFixedAt 空）。
 * 满足了才动，而且会在安装报告里写明"已自动打开系统通知总开关"。
 */
export function shouldAutoFixGlobal(probe, { enabled = true, everDelivered = false, marker = null } = {}) {
  if (!enabled) return false
  if (everDelivered) return false
  if (marker && marker.globalFixedAt) return false
  const setting = String(probe?.setting || '')
  // 真实枚举名是 DisabledByManifest（旧代码拼错成 DisabledForManifest 导致这条永远不生效）
  if (setting === 'DisabledByGroupPolicy' || setting === 'DisabledByManifest') return false // 改不动
  if (setting === 'DisabledForUser') return true
  if (probe && probe.toastEnabled === 0) return true
  return false
}
