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
      hint: '常见原因：安全软件拦截、AppLocker/组策略限制、PowerShell 被移除。把本插件的 powershell.exe 调用加白后点「重新检查」',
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
  if (setting === 'DisabledByGroupPolicy' || setting === 'DisabledForManifest') {
    // 组策略在 HKLM，改它要管理员——插件不动，只说明白
    return {
      level: 'error', code: 'os_disabled_policy',
      title: '系统层面禁止了通知（' + setting + '）',
      hint: '公司/学校电脑常见，需要 IT 放开策略；个人电脑可检查「设置 → 系统 → 通知」顶部开关',
      actions: [ACTIONS.OPEN_SETTINGS, ACTIONS.EXPORT],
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
  if (!hasShortcut) {
    return {
      level: 'error', code: 'no_identity',
      title: '通知身份还没注册（Windows 会静默丢弃通知，不报错）',
      hint: '点「自动修复」即可，插件会自动跑一次注册脚本',
      actions: [ACTIONS.REPAIR],
    }
  }
  // —— 证据面：配置看着对，但真发不出去 / 从没真发过 ——
  if (lastDelivery && lastDelivery.ok === false) {
    const why = String(lastDelivery.stderr || '').replace(/\s+/g, ' ').slice(0, 140)
    return {
      level: 'error', code: 'delivery_failed',
      title: '通知发不出去：最近一次发送失败' + (failStreak >= 3 ? '（已连续 ' + failStreak + ' 次）' : ''),
      hint: why ? '底层报错：' + why : '点「发送测试通知」再试一次，或点「导出诊断」把报告发给作者',
      actions: [ACTIONS.TEST, ACTIONS.EXPORT],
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
  // 安装时刚验证通过、进程又刚重启（还没有本进程的投递记录）：别一上来就报黄制造焦虑
  if (!lastDelivery && install && install.ok) {
    return {
      level: 'ok', code: 'ok',
      title: '安装时已验证通过；之后每条通知的结果都会记录',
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
    title: lastDelivery.fallback ? '通知正常（本次用了兜底脚本：图标可能不是鲸鱼）' : '通知正常：身份已注册，最近一条真发成功',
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
  put('探针报错', probe?.error || '')
  lines.push('')
  lines.push('== 最近一次真实投递 ==')
  if (lastDelivery) {
    put('成功', lastDelivery.ok ? 'yes' : 'NO')
    put('退出码', String(lastDelivery.code))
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
