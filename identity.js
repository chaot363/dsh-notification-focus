// origin: lead/deepseek-v4.1-flash | 2026-11-29T22:55:00+08:00 | 通知身份自适应：优先复用 DSH 自带的 Windows 通知身份（零写入、零编译）
//
// 为什么（2026-11-29 实测 + 真机反馈驱动）：
//   旧方案要求每个用户机器上都"现场编译 C# 建一个带 AUMID 的快捷方式"。这一步会被
//   VC 环境变量（LIB/INCLUDE 指向已删除目录）、杀软拦编译、AppLocker/受限语言模式打断，
//   而用户侧的表现是"一条通知都不弹"、插件自己也看不出来。
//   实测：DSH 自己的开始菜单快捷方式已经带了一个可用的 AUMID（ToastNotifier Setting=Enabled），
//   直接用它发 toast 即可 —— 不写注册表、不建快捷方式、不编译任何东西。
//   于是"下载就能用"的默认路径变成零系统改动。
//
// 本文件只放纯函数（可单测），不 spawn 任何进程。

/** 本插件自己注册的身份（只在"宿主身份不可用"时才会用到）。 */
export const OWN_AUMID = 'DshNotification'

/**
 * 已知的 DSH 身份线索。**只在快捷方式精确匹配失败时**作为兜底候选人，
 * 且必须先通过"开始菜单里确有该 AUMID 的快捷方式 + ToastNotifier 验证"。
 * 注意：实测同一台机器上 DSH 可能同时存在多个 AUMID 的快捷方式，
 * 其中 com.deepseek.dsh / ai.deepseek.dsh.desktop 并不一定是有效身份 —— 所以必须验证，不能猜。
 */
export const HOST_AUMID_HINTS = Object.freeze([
  'electron.app.DeepSeek Harness',
  'com.deepseek.dsh',
  'ai.deepseek.dsh.desktop',
])

import { th } from './i18n.js'

/** 身份来源的可读标签（给界面用，不暴露内部黑话）。locale 缺省 zh 保既有调用签名。 */
export function describeIdentity(identity, locale = 'zh') {
  const i = identity || {}
  // 措辞必须精确：host 模式"没有注册新的通知身份 / 没建快捷方式"，
  // **不等于**"一个字节都没写"（点击协议、通知开关仍可能要写）。独立复核 P0。
  if (i.mode === 'host') return th(locale, 'host.identity.host')
  if (i.mode === 'own') return th(locale, 'host.identity.own')
  if (i.mode === 'none') return th(locale, 'host.identity.none')
  return th(locale, 'host.identity.detecting')
}

/**
 * 路径规范化：快捷方式返回值可能带引号、大小写/斜杠不一致、带 \\?\ 前缀。
 * 只做"能安全比较"的归一，不改语义。
 */
export function normalizePath(p) {
  let s = String(p == null ? '' : p).trim()
  if (s.length >= 2) {
    const first = s[0]
    const last = s[s.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) s = s.slice(1, -1)
  }
  s = s.trim()
  s = s.replace(/^\\\\\?\\/, '').replace(/^\\\\\.\\/, '')
  s = s.replace(/\//g, '\\')
  s = s.replace(/\\+$/, '') // 只去尾部反斜杠；UNC 前缀 \\server 原样保留
  return s.toLowerCase()
}

/** 快捷方式指向的是不是"当前正在运行的这个程序"。精确匹配，避免把别人的身份认成自己的。 */
export function sameAppTarget(target, execPath) {
  const t = normalizePath(target)
  const e = normalizePath(execPath)
  if (!t || !e) return false
  return t === e
}

function scopeRank(shortcut) {
  // 开始菜单的快捷方式才是 Windows 认的"已安装应用"身份；桌面快捷方式只是线索。
  return String(shortcut && shortcut.scope) === 'startmenu' ? 0 : 1
}

function hintRank(aumid, hints) {
  const i = hints.indexOf(aumid)
  return i >= 0 ? i : hints.length
}

/**
 * 多个快捷方式都精确指向当前 DSH 时的确定性排序（Issue #3：不能靠文件系统枚举顺序）。
 * 同一台机器上常有升级前的僵尸身份（com.deepseek.dsh）和现役身份
 * （electron.app.DeepSeek Harness）并存，枚举顺序一变就可能选中旧的。
 * 优先级（高 → 低）：
 *   1. 实际注册（registered === true）优先；
 *   2. HOST_AUMID_HINTS 顺序（electron.app.DeepSeek Harness 最优先）；
 *   3. 开始菜单优先于桌面；
 *   4. Setting === 'Enabled' 优先于 'Unknown' / 禁用态；
 *   5. AUMID、路径字典序兜底（彻底与输入顺序无关）。
 */
function compareHostCandidates(a, b, settings, hints) {
  const meta = (s) => {
    const p = settings.get(s.aumid) || {}
    const shortcutSetting = typeof s.setting === 'string' ? s.setting : ''
    const probeSetting = typeof p.setting === 'string' ? p.setting : ''
    return {
      registered: typeof p.registered === 'boolean' ? p.registered : (typeof s.registered === 'boolean' ? s.registered : null),
      // 非空优先：快捷方式自带的 setting 为空串时不能遮蔽探针里的真实值。
      setting: shortcutSetting || probeSetting,
    }
  }
  const ma = meta(a)
  const mb = meta(b)
  const ra = ma.registered === true ? 0 : 1
  const rb = mb.registered === true ? 0 : 1
  if (ra !== rb) return ra - rb
  const ha = hintRank(a.aumid, hints)
  const hb = hintRank(b.aumid, hints)
  if (ha !== hb) return ha - hb
  const sa = scopeRank(a)
  const sb = scopeRank(b)
  if (sa !== sb) return sa - sb
  const ea = ma.setting === 'Enabled' ? 0 : 1
  const eb = mb.setting === 'Enabled' ? 0 : 1
  if (ea !== eb) return ea - eb
  const ka = String(a.aumid || '')
  const kb = String(b.aumid || '')
  if (ka !== kb) return ka < kb ? -1 : 1
  const pa = normalizePath(a.path || a.name || '')
  const pb = normalizePath(b.path || b.name || '')
  if (pa !== pb) return pa < pb ? -1 : 1
  return 0
}

function settingMap(probes) {
  const map = new Map()
  for (const p of Array.isArray(probes) ? probes : []) {
    if (!p || typeof p.id !== 'string' || !p.id) continue
    map.set(p.id, {
      setting: typeof p.setting === 'string' ? p.setting : null,
      // true = Get-StartApps 确认它是个注册过的应用；false = 明确没注册；null = 查不到（老系统）
      registered: typeof p.registered === 'boolean' ? p.registered : null,
    })
  }
  return map
}

/**
 * 宿主身份的"形状"白名单。
 * 独立审查（2026-11-29）指出的真实风险：同用户进程可以在开始菜单放一个 target 指向 DSH 的
 * 快捷方式、但 AUMID 借用别的应用（例如 Explorer），从而让插件以别人的身份弹通知。
 * 我们只接受"看起来就是 DSH 自己"的 AUMID。
 */
export function isPlausibleHostAumid(id) {
  return typeof id === 'string' && /dsh|deepseek/i.test(id)
}

/**
 * 从探针结果里挑一个"真的能用"的身份。
 *
 * 顺序（2026-11-29 决策）：
 *   1. 自己已经注册过 → 继续用它（老用户升级后行为不变，也不留下孤立的旧快捷方式）
 *   2. 快捷方式精确指向当前进程 → 用宿主身份（新用户零写入路径）
 *   3. 已知 DSH 身份线索（必须有对应快捷方式 + 验证通过）
 *   4. 都没有 → none（调用方去注册自己的身份）
 *
 * 注：第 1 步优先于第 2 步是有意的。已装过旧版的用户，其身份已经存在且能用，
 *     贸然切到宿主身份会让设置里的应用条目变来变去。
 */
export function pickIdentity({ execPath = '', shortcuts = [], probes = [], ownAumid = OWN_AUMID, hints = HOST_AUMID_HINTS } = {}) {
  const settings = settingMap(probes)
  // "可用"= Windows 认识它（Setting 非空）+ 它确实是个注册过的应用（Get-StartApps）。
  // 只靠 Setting 会被僵尸身份骗过（实测 DshAutoTest：没有快捷方式，Setting 仍 Enabled）。
  const usable = (id) => {
    if (!id || typeof id !== 'string') return false
    const p = settings.get(id)
    if (!p) return false
    if (typeof p.setting !== 'string' || p.setting.length === 0) return false
    if (p.setting === 'NoIdentity') return false
    if (p.registered === false) return false // 明确没注册 → 一定是僵尸
    return true
  }
  const list = (Array.isArray(shortcuts) ? shortcuts : []).filter((s) => s && typeof s.aumid === 'string' && s.aumid)
  const hintList = Array.isArray(hints) ? hints : []

  const found = (s) => (s.path || s.name || s.aumid || '')

  // 1) 自己已经注册过
  if (usable(ownAumid)) {
    const own = list.filter((s) => s.aumid === ownAumid).sort((a, b) => compareHostCandidates(a, b, settings, hintList))[0]
    return {
      mode: 'own', aumid: ownAumid, source: own ? 'shortcut:' + found(own) : 'registered',
      zeroWrites: false, matched: 'own', setting: settings.get(ownAumid).setting,
    }
  }

  // 2) 快捷方式精确指向当前正在运行的程序（且 AUMID 形状像 DSH）
  const exact = list
    .filter((s) => sameAppTarget(s.target, execPath) && isPlausibleHostAumid(s.aumid) && usable(s.aumid))
    .sort((a, b) => compareHostCandidates(a, b, settings, hintList))
  if (exact.length) {
    const hit = exact[0]
    return {
      mode: 'host', aumid: hit.aumid, source: 'shortcut:' + found(hit),
      zeroWrites: true, matched: 'exec-path', setting: settings.get(hit.aumid).setting,
      candidates: exact.map((s) => s.aumid),
    }
  }

  // 3) 已知线索。必须：形状像 DSH + 已注册（Get-StartApps 或旧系统的 Setting 兜底）。
  for (const id of hintList) {
    if (!isPlausibleHostAumid(id)) continue
    if (!usable(id)) continue
    return {
      mode: 'host', aumid: id, source: 'hint:' + id,
      zeroWrites: true, matched: 'hint', setting: settings.get(id).setting,
    }
  }

  // 4) 没有
  return { mode: 'none', aumid: null, source: '', zeroWrites: false, matched: 'none' }
}

/**
 * 从探针 stdout 里取出 JSON（PS 有时会在前面打 WARNING）。
 * 容忍尾部垃圾：从第一个 '{' 到最后一个 '}'。
 */
export function parseResolveOutput(out) {
  const raw = String(out == null ? '' : out)
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const obj = JSON.parse(raw.slice(start, end + 1))
    return obj && typeof obj === 'object' ? obj : null
  } catch {
    return null
  }
}

/** 把 resolve-identity.ps1 的原始输出整理成 pickIdentity 的入参。 */
export function buildIdentityInput(parsed, { execPath = '', ownAumid = OWN_AUMID, hints = HOST_AUMID_HINTS } = {}) {
  const p = parsed || {}
  return {
    execPath,
    ownAumid,
    hints,
    // resolve-identity.ps1 只返回"指向当前程序"的快捷方式（字段名 matched）；
    // 兼容旧字段名 shortcuts，便于单测与将来改动。
    shortcuts: Array.isArray(p.matched) ? p.matched : (Array.isArray(p.shortcuts) ? p.shortcuts : []),
    probes: Array.isArray(p.probes) ? p.probes : [],
  }
}
