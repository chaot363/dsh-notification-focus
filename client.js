// origin: opencode-agent/hy4-flash-free | 2026-11-25 | client 半身：焦点上报（对齐已验证的 dsh-mobile-layout-fix 骨架）
//
// 重写说明（W3 承诺修好焦点）：
//   旧版用 factory(require) + require('react') + inject:['uiSession','slots']，client 半身从未加载。
//   本机同型插件 @local/dsh-mobile-layout-fix 用「factory() 无参 + 不 require + inject:[]」能正常工作。
//   本版对齐该骨架：只做焦点上报（纯 DOM，不需要 react），会话 key 用 ctx.get() 惰性取。
//   验证期 CLIENT_DIAG=true；确认修好后改回 false。浮窗功能独立实验，仍不启用。

const FOCUS_ROUTE = '/api/dsh-notify/focus'
const DIAG_ROUTE = '/api/dsh-notify/diag'
const SNOOZE_ROUTE = '/api/dsh-notify/snooze'
const CONFIG_ROUTE = '/api/dsh-notify/config'
const TEST_ROUTE = '/api/dsh-notify/test'
const STATUS_ROUTE = '/api/dsh-notify/status'
const REPAIR_ROUTE = '/api/dsh-notify/repair'
const OPEN_SETTINGS_ROUTE = '/api/dsh-notify/open-settings'
const EXPORT_ROUTE = '/api/dsh-notify/export'
const REPORT_PATH = '/api/dsh-notify/report'
const PREVIEW_ROUTE = '/api/dsh-notify/preview'
const IDLE_ROUTE = '/api/dsh-notify/idle'
const HISTORY_ROUTE = '/api/dsh-notify/history'
const NAVIGATE_ROUTE = '/api/dsh-notify/navigate'
const VOICES_ROUTE = '/api/dsh-notify/voices'
const RENDER_ERROR_ROUTE = '/api/dsh-notify/render-error'
const CLIENT_DIAG = false // 诊断默认关；排障时改 true 并重启 DSH
function cdiag(msg) {
  if (!CLIENT_DIAG) return
  try { void fetch(DIAG_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ msg: String(msg) }) }).catch(() => {}) } catch { /* ignore */ }
}
const IDLE_DEFAULT_MS = 3 * 60 * 1000
const IDLE_STORAGE_KEY = 'dsh-notification.idleMs'
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']
const ALL_KINDS = ['success', 'approval', 'needs-input', 'error']
const KIND_LABELS = { success: '任务完成', approval: '需要批准', 'needs-input': '等你回答', error: '出错' }
// 保存提示里显示中文名，别把内部字段名（sounds / quietStart …）直接抛给用户
const FIELD_LABELS = {
  enabled: '总开关', types: '提醒类型', typesMode: '提醒类型', sounds: '提示音', quiet: '静音时段', idleEnabled: '空闲提醒',
  idleMs: '空闲时长', approvalGraceMs: '审批等待', alwaysNotify: '在场也提醒', clickEnabled: '点通知回 DSH',
  approvalButtons: '审批按钮', approveEnabled: '允许批准一次', ttsEnabled: '语音播报', ttsVoice: '播报音色',
  customSounds: '自定义音效', historyEnabled: '通知历史', mutedSessions: '会话免打扰', snoozeUntil: '临时静音',
}

// 修复模式：需要动"全局通知总开关"时（health.actions 含 fix-os），要明确告诉后端改全局
// 安装自检报告说人话
function installSummary(install) {
  if (!install) return ''
  const did = Array.isArray(install.steps) ? install.steps : []
  // 只报"报告里真有证据的项"，而且要分清两件事：
  //   ① 用的是哪个身份（没注册新的？还是自己注册的？）
  //   ② 这一次到底**写了什么**（协议 / 应用开关 / 横幅 / 全局开关）
  // 独立复核 P0：旧写法会出现"没有改动系统设置"和"已注册点击协议"同时成立的矛盾。
  const bits = []
  if (install.zeroWrites) bits.push('用 DSH 自带的身份（没有注册新身份）')
  else if (did.indexOf('aumid') >= 0 || install.shortcut) bits.push('已注册通知身份')
  if (did.indexOf('aumid') >= 0 && !install.zeroWrites) bits.push('已建开始菜单快捷方式')
  if (did.indexOf('protocol') >= 0) bits.push('已注册点击协议')
  if (did.indexOf('osapp') >= 0) bits.push('已打开本应用的通知开关')
  if (did.indexOf('banner') >= 0) bits.push('已打开通知横幅')
  if (did.indexOf('global-on') >= 0) bits.push('已自动打开系统通知总开关')
  // 2026-11-30 复核 V8：install.ok 的语义已降级为"投递脚本退出码 0"（Windows 是否真的显示无法确认），
  // 措辞必须与 health 的证据面一致，不能再说成"真发了一条"。
  if (install.ok) bits.push('已尝试真发一条测试通知（系统是否显示无法确认）')
  if (!bits.length) return '本次没有需要改动的地方'
  return bits.join('、')
}

// 系统侧"静默抑制"的一句话说明（横幅开关 / 全局开关 / 专注免打扰）。
// 只在有确切证据时说话：null/未知一律不显示，避免制造焦虑。
function systemStateNote(sc) {
  const ss = sc && sc.systemState
  if (!ss) return ''
  if (ss.globalToasts === false) return '⚠  Windows 的全局通知开关是关的：任何应用都不会弹'
  if (ss.appBanner === false) return '⚠  本应用的通知横幅被关掉了：通知只会进通知中心，不会在屏幕上弹出'
  if (ss.qunsName === 'QUIET_TIME') return '💤  系统当前处于免打扰（专注助手）：通知只会进通知中心'
  if (ss.qunsName === 'NOT_PRESENT') return '🔒  屏幕锁着或会话无人，通知可能不显示'
  return ''
}

// 主按钮跟随 health 的**第一个动作**（2026-11-30 用户截图发现：绿色"安装时已验证通过"状态下
// 右侧仍显示「自动修复」）。根因是旧判定把 `test` 也算"需要修"，于是渲染修复按钮并命名成
// 「自动修复」——点下去只是重跑自检，标签在骗人。现在四种语义各走对应接口：
//   fix-os → 打开系统通知（改全局开关）  repair → 自动修复（重跑自检）
//   test   → 发送测试通知（/test，回显真实结果）  check → 重新检查（/status）
function selfCheckPrimary(sc) {
  const h = sc && sc.health
  const acts = h && Array.isArray(h.actions) ? h.actions : []
  if (acts.indexOf('fix-os') >= 0) return { kind: 'global', label: '打开系统通知' }
  if (acts.indexOf('repair') >= 0) return { kind: 'repair', label: '自动修复' }
  if (acts.indexOf('test') >= 0) return { kind: 'test', label: '发送测试通知' }
  return { kind: 'check', label: '重新检查' }
}

// 每个控件只为自己的点击显示"进行中"（0.5.8 修）：0.5.7 及以前所有按钮共用一个 `checking`
// 布尔，点底部「发送」会让顶栏主按钮显示成「修复中…」——用户截图里"点发送会自动修复"就是这么来的。
// busy ∈ '' | 'primary' | 'test' | 'export' | 'report'；哪个控件在飞，只由它自己设的值决定。
function busyLabelFor(kind) {
  return kind === 'test' ? '发送中…' : kind === 'check' ? '检查中…' : '修复中…'
}

// 控件标签的唯一真相来源：渲染处一律调它，不要再散落三元表达式。
// which ∈ 'primary' | 'test' | 'export' | 'report'；primary = { kind, label }（可选，仅主按钮用）。
function controlLabel(which, busy, primary) {
  if (which === 'primary') {
    if (busy === 'primary') return busyLabelFor(primary && primary.kind)
    return (primary && primary.label) || ''
  }
  if (which === 'test') return busy === 'test' ? '发送中…' : '发送'
  if (which === 'export') return busy === 'export' ? '导出中…' : '导出诊断'
  if (which === 'report') return busy === 'report' ? '准备中…' : '报告问题'
  return ''
}

// ── 四类提醒开关语义（2026-11-30 用户拍板）─────────────────────────────────
// 全关 = 四类都不提醒。三个状态：
//   typesMode='all'    + types=[]      → 四类全开（旧默认，也是"全勾"后的归一键）
//   typesMode='custom' + types=[...]   → 只提醒数组里的类型
//   typesMode='custom' + types=[]      → 四类都不提醒（"全不勾"）
// 向后兼容：老配置没有 typesMode 但 types 非空 = 当年的自定义白名单（Host 也这么解释）。
// 抽成纯函数便于单测；allKinds 显式传入，避免依赖模块级常量（测试可直接调）。
function typesSelection(s, allKinds) {
  const kinds = Array.isArray(allKinds) ? allKinds : ALL_KINDS
  const mode = s && s.typesMode === 'custom' ? 'custom' : 'all'
  const types = s && Array.isArray(s.types) ? s.types : []
  if (mode === 'custom') return new Set(types)
  if (types.length > 0) return new Set(types) // 旧版自定义白名单兼容
  return new Set(kinds) // all + 空 = 全开
}

/** 切换某一类；返回要写回 state 的 { typesMode, types }（全勾归一为 all+[]）。 */
function toggleType(s, kind, allKinds) {
  const kinds = Array.isArray(allKinds) ? allKinds : ALL_KINDS
  const cur = typesSelection(s, kinds)
  if (cur.has(kind)) cur.delete(kind); else cur.add(kind)
  if (cur.size === kinds.length) return { typesMode: 'all', types: [] }
  // 注意：全不勾也是 custom + []（= 四类都不提醒），不能归一成 all
  return { typesMode: 'custom', types: kinds.filter(k => cur.has(k)) }
}

// 复制诊断文本：优先 clipboard API，失败退到 execCommand（Electron 里两条都可用）
function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { void navigator.clipboard.writeText(text); return true }
  } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch { return false }
}

// ── 悬浮健康横幅（0.4.3）──────────────────────────────────────────────────────
// 用户遇到"通知不弹"的第一反应不是去设置页看状态，而是关掉插件（用户 2026-11-29 原话：
// "用户不可能每个都来问，而是直接卸载"）。所以错误要出现在他正在看的地方：
// 右下角一条窄卡片，带「自动修复」「导出诊断」「关闭」。
// 纯 DOM + 内联样式：不依赖 React、不依赖 CSS 变量、不碰 DSH 的 React 树（append 到 body）。
// 只在 health.level === 'error' 时出现；同一个错误码被关掉后不再重复打扰。
function mountHealthBanner() {
  if (typeof document === 'undefined' || !document.body) return () => {}
  const DISMISS_KEY = 'dsh-notification.banner.dismissed'
  const POLL_MS = 20000
  let box = null
  let timer = null
  let busy = false

  function el(tag, style, text) {
    const n = document.createElement(tag)
    if (style) n.setAttribute('style', style)
    if (text !== undefined) n.textContent = text
    return n
  }
  function readDismissed() { try { return window.sessionStorage.getItem(DISMISS_KEY) || '' } catch { return '' } }
  function writeDismissed(code) { try { window.sessionStorage.setItem(DISMISS_KEY, code || '') } catch { /* ignore */ } }
  function remove() { if (box && box.parentNode) box.parentNode.removeChild(box); box = null }

  async function getJson(url, opts) {
    const r = await fetch(url, opts)
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return r.json()
  }

  function render(health) {
    if (!health || health.level !== 'error') { remove(); return }
    const code = String(health.code || 'error')
    if (code === readDismissed()) { remove(); return }
    if (box) {
      const t = box.querySelector('[data-role="title"]')
      const hi = box.querySelector('[data-role="hint"]')
      if (t) t.textContent = health.title || ''
      if (hi) hi.textContent = health.hint || ''
      box.setAttribute('data-dsh-notify-banner', code)
      return
    }
    box = el('div', [
      'position:fixed', 'right:16px', 'bottom:16px', 'z-index:2147483000',
      'max-width:420px', 'padding:12px 14px', 'border-radius:10px',
      'background:#2b1d1d', 'color:#fff', 'box-shadow:0 8px 24px rgba(0,0,0,.35)',
      'font:13px/1.5 "Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif', 'border:1px solid #a33',
    ].join(';'))
    box.setAttribute('data-dsh-notify-banner', code)

    const head = el('div', 'display:flex;align-items:center;gap:8px;margin-bottom:6px')
    head.appendChild(el('span', 'font-weight:700;color:#ff9a9a', '通知提醒'))
    head.appendChild(el('span', 'flex:1'))
    const close = el('button', 'background:transparent;border:0;color:#bbb;cursor:pointer;font-size:16px;line-height:1', '×')
    close.setAttribute('title', '关闭（同类问题不再打扰）')
    close.addEventListener('click', () => { writeDismissed(code); remove() })
    head.appendChild(close)
    box.appendChild(head)

    const title = el('div', 'margin-bottom:4px', health.title || '')
    title.setAttribute('data-role', 'title')
    box.appendChild(title)
    const hint = el('div', 'color:#ddd;margin-bottom:10px', health.hint || '')
    hint.setAttribute('data-role', 'hint')
    box.appendChild(hint)

    const row = el('div', 'display:flex;gap:8px;flex-wrap:wrap')
    const btn = (label, onClick) => {
      const b = el('button', 'padding:5px 10px;border-radius:6px;border:1px solid #666;background:#3a2a2a;color:#fff;cursor:pointer;font:inherit', label)
      b.addEventListener('click', onClick)
      return b
    }
    // 2026-11-29：「打开 Windows 通知设置」原来只是 health 里的一个 action 名，界面从不渲染它 ——
    // 等于告诉用户"你去解决"却不给他入口。现在有真实按钮 + 后端路由（固定打开 ms-settings:notifications）。
    if (health.actions && health.actions.indexOf('open-settings') >= 0) {
      row.appendChild(btn('打开 Windows 通知设置', async () => {
        try {
          const d = await getJson(OPEN_SETTINGS_ROUTE, { method: 'POST' })
          if (hint) hint.textContent = d && d.ok ? '已打开系统通知设置页' : '没能自动打开，请手动打开：设置 → 系统 → 通知'
        } catch {
          if (hint) hint.textContent = '没能自动打开，请手动打开：设置 → 系统 → 通知'
        }
      }))
    }
    // 只在这条 health 真的建议"修"时才给修复按钮（独立复核 P1：以前无条件渲染，
    // 宿主身份/组策略/PowerShell 被拦时会出现一个点了没用的按钮）。
    const acts = Array.isArray(health.actions) ? health.actions : []
    const canRepair = acts.indexOf('repair') >= 0 || acts.indexOf('fix-os') >= 0
    if (canRepair) {
      const repairMode = acts.indexOf('fix-os') >= 0 ? 'global' : ''
      row.appendChild(btn(repairMode ? '打开系统通知' : '自动修复', async () => {
        if (busy) return
        busy = true
        try {
          const d = await getJson(REPAIR_ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: repairMode }),
          })
          if (d && d.health) render(d.health)
          if (d && d.regFix && d.regFix.note && hint) hint.textContent = d.regFix.note
        } catch { /* ignore */ } finally { busy = false }
      }))
    }
    row.appendChild(btn('导出诊断', async () => {
      try {
        const d = await getJson(EXPORT_ROUTE, { method: 'POST' })
        const text = (d && d.text) || ''
        if (text && copyText(text)) { if (hint) hint.textContent = '诊断已复制到剪贴板，直接粘给作者即可' }
      } catch { /* ignore */ }
    }))
    row.appendChild(btn('报告问题', async () => {
      try {
        const d = await getJson(REPORT_PATH, { method: 'POST' })
        if (d && d.url) {
          try { window.open(d.url, '_blank', 'noopener') } catch { /* ignore */ }
          if (hint) hint.textContent = '已打开 GitHub 新建 issue（内容已预填，确认后提交即可）'
        }
      } catch { /* ignore */ }
    }))
    box.appendChild(row)
    document.body.appendChild(box)
  }

  async function poll() {
    try {
      const d = await getJson(STATUS_ROUTE, { headers: { accept: 'application/json' } })
      if (d && d.health) render(d.health)
    } catch { /* 一次网络失败不该弹任何东西 */ }
  }

  timer = setTimeout(() => { void poll() }, 2500) // 首屏稍等，别抢 DSH 自己的加载
  const interval = setInterval(() => { void poll() }, POLL_MS)
  const onFocus = () => { void poll() }
  try { window.addEventListener('focus', onFocus) } catch { /* ignore */ }

  return () => {
    try { clearTimeout(timer) } catch { /* ignore */ }
    try { clearInterval(interval) } catch { /* ignore */ }
    try { window.removeEventListener('focus', onFocus) } catch { /* ignore */ }
    remove()
  }
}

// 自检结论的配色：绿=能用、黄=能用但有缺陷、红=不能用
function selfCheckColor(sc) {
  if (!sc) return 'inherit'
  const level = (sc.health && sc.health.level) || sc.level || 'ok'
  if (level === 'ok') return 'var(--dsw-alias-state-success-primary,#1a7f37)'
  if (level === 'warn') return 'var(--dsw-alias-state-warn-primary,#b26a00)'
  return 'var(--dsw-alias-state-error-primary,#c62828)'
}
const SOUND_LABELS = {
  'Notification.Default': '默认', 'Notification.IM': '消息', 'Notification.Mail': '邮件',
  'Notification.Reminder': '提醒', 'Notification.LoopingCall': '循环来电', 'Notification.LoopingAlarm': '循环闹钟',
  'Notification.LoopingAlarm2': '循环闹钟2', 'Notification.LoopingCall2': '循环来电2', 'None': '静音',
}

// 试听：在下拉里选中某个音效时让它立刻响一次，用户不用等真的通知才知道是什么声音。
// 只发请求不等待；失败静默（试听失败绝不能影响保存设置）。
function previewSound(sound) {
  try {
    void fetch(PREVIEW_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sound: String(sound) }) }).catch(() => {})
  } catch { /* ignore */ }
}

window.__ModuleLoader__.load({
  id: '@local/dsh-notification',
  factory(require) {
    cdiag('factory called')
    // React 是宿主静态 seed，try/catch 防御；失败不影响焦点/静音等核心功能。
    let React = null
    // DSH 0.2.2 实测：rename 会按 80 UTF-8 字节静默截断（约 26 汉字）。
    // 这里复刻一个预览用规范化，实时显示已用字节；真正写回仍交给 DSH Host。
    const TITLE_MAX_BYTES = 80
    const cleanTitle = (s) => String(s ?? '')
      .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g, '')
      .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '')
      .replace(/\u001B[@-_]/g, '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
      .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u206F]/g, '')
      .replace(/\s+/gu, ' ').trim()
    const previewTitleBytes = (s) => {
      const clean = cleanTitle(s)
      const enc = new TextEncoder()
      let used = 0, out = ''
      for (const ch of clean) {
        const n = enc.encode(ch).length
        if (used + n > TITLE_MAX_BYTES) break
        out += ch; used += n
      }
      let total = 0
      for (const ch of clean) total += enc.encode(ch).length
      return { bytes: used, text: out.trimEnd(), over: total > TITLE_MAX_BYTES }
    }

    let viewCtx = null // 供设置页的"打开会话"调用 uiWorkspace.openSession
    // uiWorkspace 不进 inject（硬门卫会让整个 client 停摆）；惰性取，取不到只影响跳会话
    function openSessionSafe(sessionId) {
      try {
        const ws = viewCtx?.get?.('uiWorkspace')
        if (ws && typeof ws.openSession === 'function') { ws.openSession(sessionId); return true }
      } catch { /* ignore */ }
      return false
    }
    try { React = require('react') } catch { cdiag('react unavailable') }

    // DSH 原生 UI 原语（Switch/Button）；拿不到就回退美化过的原生控件，不白屏。
    let P = null
    try { P = require('@deepseek-ai/dsh-client-ui-primitives') } catch { cdiag('primitives unavailable') }

    // 设置页样式：一次注入、带命名空间、全用 DSH token（跟随主题），不用逐元素 inline。
    const SETTINGS_CSS_ID = 'dsh-notify-settings-css'
    function injectSettingsCss() {
      if (document.getElementById(SETTINGS_CSS_ID)) return
      const style = document.createElement('style')
      style.id = SETTINGS_CSS_ID
      style.textContent = `
.dshnotify-wrap{display:flex;flex-direction:column;gap:12px;max-width:760px;color:var(--dsw-alias-label-primary,#0f1115);font-family:"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Hiragino Sans GB","Segoe UI",Arial,sans-serif;font-synthesis-weight:none}
.dshnotify-sec{font-size:12px;line-height:18px;font-weight:400;letter-spacing:.02em;color:var(--dsw-alias-label-secondary,#61666b)}
.dshnotify-row{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1))}
.dshnotify-row:last-child{border-bottom:none}
.dshnotify-rowtitle{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-rowdesc{margin-top:4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#61666b)}
.dshnotify-select{display:inline-flex;align-items:center;justify-content:space-between;gap:12px;min-width:130px;height:34px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-3,#fff);font:inherit;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,#0f1115);cursor:pointer}
.dshnotify-select:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary,#4176e6)}
@media (hover:hover){.dshnotify-select:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}}
.dshnotify-save{height:34px;padding:0 16px;border:none;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-state-business-primary,#4176e6);color:#fff;font:inherit;font-size:13px;font-weight:400;cursor:pointer}
.dshnotify-save:hover{filter:brightness(1.08)}
.dshnotify-save:disabled{opacity:.55;cursor:default}
.dshnotify-save:disabled:hover{filter:none}
.dshnotify-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-check{width:18px;height:18px;accent-color:var(--dsw-alias-state-business-primary,#4176e6);cursor:pointer}
.dshnotify-history{display:flex;flex-direction:column;gap:6px;max-height:220px;overflow:auto}
.dshnotify-hitem{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 10px;border-radius:6px;background:var(--dsw-alias-bg-l2,rgba(127,127,127,.08));font-size:12px}
.dshnotify-hitem button{cursor:pointer;background:none;border:none;color:var(--dsw-alias-state-business-primary,#4176e6)}
.dshnotify-risk{font-size:11px;line-height:16px;color:var(--dsw-alias-state-warn-primary,#b26a00);opacity:.9}
.dshnotify-wsgroup{display:flex;align-items:center;gap:8px;min-height:28px;padding:8px 0 2px;border-bottom:2px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));cursor:pointer;font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-wsgroup-open{border-bottom:none;padding-bottom:0}
.dshnotify-mute-row{position:relative;padding-left:20px}
/* 子会话之间细线；每组最后一项用粗线分隔下一个工作区 */
.dshnotify-mute-row:not(.dshnotify-mute-row-last)::after{content:"";position:absolute;left:20px;right:0;bottom:0;height:1px;background:var(--dsw-alias-border-l3,rgba(0,0,0,.06))}
.dshnotify-mute-row-last::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--dsw-alias-border-l4,rgba(0,0,0,.16))}
.dshnotify-name-editor input{font-size:14px;line-height:22px}
.dshnotify-wsgroup-name{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshnotify-wsgroup-count{margin-left:auto;flex:none;text-align:right;font-size:12px;font-weight:400;line-height:16px;color:var(--dsw-alias-label-tertiary,#81858c);font-variant-numeric:tabular-nums}
.dshnotify-folder{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-folder-active{color:var(--dsw-alias-state-business-primary,#4176e6)}
.dshnotify-chevron{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-mute-title{font-size:14px;line-height:22px;font-weight:400;color:var(--dsw-alias-label-primary,#0f1115);word-break:break-word;overflow-wrap:anywhere}
.dshnotify-mute-line{position:relative;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}
.dshnotify-name-bubble{position:absolute;left:0;top:100%;margin-top:6px;z-index:5;max-width:280px;padding:6px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff);border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));box-shadow:0 4px 14px rgba(0,0,0,.12);font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#61666b)}
.dshnotify-name-btn{flex:none;padding:0 2px;border:none;background:none;color:var(--dsw-alias-state-business-primary,#4176e6);font:inherit;font-size:11px;line-height:18px;cursor:pointer;opacity:.85}
.dshnotify-name-btn:hover{opacity:1;text-decoration:underline}
.dshnotify-name-editor{display:flex;align-items:center;gap:8px;flex:1;min-width:0}
.dshnotify-name-editor input{flex:1;min-width:0;height:28px;padding:0 10px;font:inherit;font-size:14px;line-height:22px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-mini{flex:none;min-width:0;height:28px;padding:0 10px;font:inherit;font-size:12px;line-height:20px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115);cursor:pointer}
.dshnotify-mini-save{border:none;background:var(--dsw-alias-state-business-primary,#4176e6);color:#fff}
.dshnotify-name-count{font-size:11px;line-height:16px;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#81858c)}
`
      document.head.appendChild(style)
    }

    // 🔔 会话免打扰：按「工作区目录名 → 底下各对话」分组。
    // DSH 0.2.2 源码实证：session 行没有 header.title，标题走 s.title / s.displayTitle；
    // 工作区可读名不在 session 上，要用 ctx.get('workspaces') 的 sessionIds 反查，
    // 拿不到就用 s.cwd 的目录名回退。动态 get + try/catch，避免把 workspaces 加进 inject
    // 触发硬门卫（那会让整个 client 停摆）。
    function baseNameOf(path) {
      if (typeof path !== 'string' || !path) return ''
      const t = path.replace(/[/\\]+$/, '')
      const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'))
      return t.slice(i + 1)
    }
    const MUTE_EXPANDED_KEY = 'dsh-notification.mute-expanded'
    function readMuteExpanded() {
      try {
        const raw = window.localStorage.getItem(MUTE_EXPANDED_KEY)
        const o = raw ? JSON.parse(raw) : {}
        return o && typeof o === 'object' && !Array.isArray(o) ? o : {}
      } catch { return {} }
    }
    function writeMuteExpanded(map) {
      try { window.localStorage.setItem(MUTE_EXPANDED_KEY, JSON.stringify(map || {})) } catch { /* ignore */ }
    }
    // DSH 侧栏自己的视图偏好（用于读取 orderBy / 手动排序），读不到就用默认值。
    function readWorkspaceView() {
      try {
        const raw = window.localStorage.getItem('dsh.workspace.view.v5')
        const o = raw ? JSON.parse(raw) : {}
        return o && typeof o === 'object' ? o : {}
      } catch { return {} }
    }

    // 会话名从 session/title 事件取（这才是名字），绝不拿首条用户消息当名字。
    // DSH 入库时会截断标题（回退 5 词/40 字节，用户改名上限 80 字节），这里能拿到事件里存的名字；
    // 拿不到就退回 byId.title。用 sessions.retain 打开事件窗口，读完立刻释放。
    async function loadSessionTitle(sessionId) {
      let ref = null
      try {
        if (!viewCtx?.sessions?.retain || typeof sessionId !== 'string') return null
        ref = viewCtx.sessions.retain(sessionId, { source: 'dsh-notification-mute' })
        const binding = await ref.ready
        const entries = binding?.eventSource?.getSnapshot?.()?.entries
        if (!Array.isArray(entries)) return null
        let name = null
        for (const entry of entries) {
          if (entry?.event?.type === 'session/title' && typeof entry.event.data?.title === 'string') {
            name = entry.event.data.title // 取最后一条，即当前会话名
          }
        }
        return name
      } catch { return null } finally {
        try { if (ref && typeof ref.release === 'function') ref.release() } catch { /* ignore */ }
      }
    }

    // 🔴 用户点「保存」后才写回 DSH 的 session/title；ref.rename 是 0.2.2 实测 API。
    async function renameSessionTitle(sessionId, title) {
      let ref = null
      try {
        if (!viewCtx?.sessions?.retain || typeof title !== 'string' || !title.trim()) return null
        ref = viewCtx.sessions.retain(sessionId, { source: 'dsh-notification-rename' })
        await ref.ready
        const res = await ref.rename?.(title)
        return res && res.ok && res.value ? res.value : null
      } catch { return null } finally {
        try { if (ref && typeof ref.release === 'function') ref.release() } catch { /* ignore */ }
      }
    }

    function listMuteSessions() {
      const byId = viewCtx?.sessions?.list?.getSnapshot?.()?.byId
      if (!byId || typeof byId !== 'object') return []

      let wsSnap = null
      try { wsSnap = viewCtx?.get?.('workspaces')?.list?.getSnapshot?.() } catch { /* 工作区服务不可用 */ }
      const items = Array.isArray(wsSnap?.items) ? wsSnap.items : []
      // 归档/置顶都是数组（DSH 源码实证），转成 Set 过滤
      const archived = new Set(Array.isArray(wsSnap?.archivedSessionIds) ? wsSnap.archivedSessionIds : [])
      const pinned = new Set(Array.isArray(wsSnap?.pinnedSessionIds) ? wsSnap.pinnedSessionIds : [])
      const view = readWorkspaceView()
      const manual = view.orderBy === 'manual'
      const manualOrders = view.sessionOrderByAccount && typeof view.sessionOrderByAccount === 'object'
        ? view.sessionOrderByAccount : {}
      const currentId = Object.keys(byId).find(id => (byId[id]?.retainedBy?.mainView ?? 0) > 0)

      const recency = (ids) => ids
        .map(id => ({ id, at: Number(byId[id]?.updatedAt) || 0 }))
        .sort((a, b) => (b.at - a.at) || (a.id < b.id ? -1 : 1))
        .map(x => x.id)

      const groups = []
      const accounted = new Set()
      // 工作区之间的顺序 = DSH 自己的 items 数组顺序（Host 持久化顺序），不按标题重排
      for (const ws of items) {
        const key = ws.workspaceId || ws.title || ''
        const workspace = (typeof ws.title === 'string' && ws.title && ws.title !== 'default-workspace')
          ? ws.title : (baseNameOf(ws.path) || '工作区')
        let ids = Array.isArray(ws.sessionIds) ? ws.sessionIds.slice() : []
        if (manual) {
          const saved = Array.isArray(manualOrders[ws.workspaceId]) ? manualOrders[ws.workspaceId] : []
          const ordered = []
          for (const id of saved) if (ids.includes(id) && !ordered.includes(id)) ordered.push(id)
          for (const id of pinned) if (ids.includes(id) && !ordered.includes(id)) ordered.push(id)
          for (const id of recency(ids)) if (!ordered.includes(id)) ordered.push(id)
          ids = ordered
        } else {
          const base = recency(ids)
          const pins = base.filter(id => pinned.has(id) && !archived.has(id))
          ids = [...pins, ...base.filter(id => !pins.includes(id))]
        }
        // 空白的当前会话永远置顶（DSH 的 pinCurrentBlank）
        if (currentId && ids.includes(currentId) && byId[currentId]?.blank === true) {
          ids = [currentId, ...ids.filter(id => id !== currentId)]
        }
        const sessions = []
        for (const id of ids) {
          const s = byId[id]
          if (!s || accounted.has(id)) continue
          accounted.add(id)
          if (archived.has(id)) continue // 用户要求：归档会话不显示
          if (s.origin === 'subagent') continue
          if (s.blank === true && id !== currentId) continue
          sessions.push({
            id,
            title: typeof s.title === 'string' && s.title.trim() ? s.title.trim()
              : (typeof s.displayTitle === 'string' && s.displayTitle && s.displayTitle !== s.id ? s.displayTitle : '未命名对话'),
            current: id === currentId,
          })
        }
        groups.push({ key, workspace, sessions, containsCurrent: sessions.some(s => s.current) })
      }
      // 没有归属工作区的会话放最后，同样按 DSH 默认 recency 排
      const strayIds = recency(Object.keys(byId).filter(id => !accounted.has(id)))
      // 工作区服务不可用时，回退按会话 cwd 的目录名分组（DSH 源码的 workspaceLabel 做法）
      const strayGroups = new Map()
      for (const id of strayIds) {
        const s = byId[id]
        if (!s || archived.has(id) || s.origin === 'subagent' || (s.blank === true && id !== currentId)) continue
        const label = baseNameOf(s.cwd) || '未分组'
        if (!strayGroups.has(label)) strayGroups.set(label, [])
        strayGroups.get(label).push({
          id,
          title: typeof s.title === 'string' && s.title.trim() ? s.title.trim()
            : (typeof s.displayTitle === 'string' && s.displayTitle && s.displayTitle !== s.id ? s.displayTitle : '未命名对话'),
          current: id === currentId,
        })
      }
      for (const [label, sessions] of strayGroups) {
        groups.push({ key: 'stray-' + label, workspace: label, sessions, containsCurrent: sessions.some(s => s.current) })
      }
      return groups.slice(0, 30)
    }

    // 设置页组件（React.createElement，不用 JSX）
    function SettingsView() {
      const [state, setState] = React.useState({ enabled: true, types: [], typesMode: 'all', sounds: {}, choices: [], idleEnabled: false, idleSeconds: 60, quietStart: '', quietEnd: '', graceSeconds: 6, alwaysNotify: false, clickEnabled: false, pauseButtons: false, approvalButtons: false, approveEnabled: false, ttsEnabled: false, ttsVoice: '', voices: [], customSounds: {}, historyEnabled: true, historyItems: [], mutedSessions: [], muteExpanded: readMuteExpanded(), fullTitles: {}, renameDraft: null, renameNotice: null, loading: true, saved: false, saveError: '', autoStatus: '', selfCheck: null, busy: '' })
      // 兜底：任何请求 90 秒没回来（fetch 同步抛错、后端卡死）就放开按钮。
      // 只清"当时那个值"：前一次的计时器不能把后一次操作的 busy 清掉。
      React.useEffect(() => {
        if (!state.busy) return
        const armed = state.busy
        const t = setTimeout(() => setState(s => (s.busy === armed ? { ...s, busy: '', saveError: '操作超时，请重试' } : s)), 90000)
        return () => clearTimeout(t)
      }, [state.busy])
      // 自动保存定时器不能捕获旧 render 的 state；ref 永远指向最新值
      // 🔴 必须是真正的 React.useRef：普通对象字面量每次 render 都重建，
      // GET 写入的 ready/baseline 根本到不了用户改设置的那一轮 render（自动保存永不触发）。
      const stateRef = React.useRef(state)
      stateRef.current = state
      const aliveFlag = React.useRef(true)
      const dirtyRef = React.useRef(false) // 用户在启动 GET 返回前已改过，则 GET 不得覆盖
      const noticeTimer = React.useRef(null)
      // 命名反馈：只在名字旁边弹一个气泡，2.6 秒后自动消失，不占列表高度
      const showRenameNotice = (sessionId, text) => {
        if (noticeTimer.current) clearTimeout(noticeTimer.current)
        setState(prev => ({ ...prev, renameNotice: { sessionId, text } }))
        noticeTimer.current = setTimeout(() => {
          noticeTimer.current = null
          if (!aliveFlag.current) return
          setState(prev => prev.renameNotice && prev.renameNotice.sessionId === sessionId
            ? { ...prev, renameNotice: null } : prev)
        }, 2600)
      }
      React.useEffect(() => () => {
        aliveFlag.current = false
        if (noticeTimer.current) clearTimeout(noticeTimer.current)
      }, [])
      React.useEffect(() => {
        injectSettingsCss()
        let alive = true
        // 装完就先知道"通知能不能用"：后端启动时已经自动注册/自检过，这里只取结论。
        fetch(STATUS_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => r.ok ? r.json() : null)
          .then(d => { if (alive && d) setState(s => ({ ...s, selfCheck: d })) })
          .catch(() => { })
        fetch(CONFIG_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => r.ok ? r.json() : null)
          // 🔴 白屏根因：这里原来用 setState({...}) 整体替换 state，丢掉了 voices / historyItems，
          // 导致 state.voices.map(...) 抛 "Cannot read properties of undefined (reading 'map')"。
          // 必须合并进旧 state，并对两个异步字段做兜底。
          .then(d => { if (alive && d) setState(s => {
            const merged = {
            ...s,
            enabled: d.enabled !== false, types: d.types || [], typesMode: d.typesMode === 'custom' ? 'custom' : 'all', sounds: d.sounds || {}, choices: d.choices || [],
            idleEnabled: d.idleEnabled === true, idleSeconds: Math.max(1, Math.min(86400, Math.round(Number(d.idleMs) / 1000) || 60)),
            quietStart: d.quietStart || '', quietEnd: d.quietEnd || '',
            graceSeconds: Math.max(0, Math.min(60, Math.round(Number(d.approvalGraceMs) / 1000) || 0)),
            alwaysNotify: d.alwaysNotify === true, clickEnabled: d.clickEnabled === true, pauseButtons: false,
            approvalButtons: d.approvalButtons === true, approveEnabled: d.approveEnabled === true,
            ttsEnabled: d.ttsEnabled === true, ttsVoice: d.ttsVoice || '', customSounds: d.customSounds || {},
            historyEnabled: d.historyEnabled !== false,
            // 🔔 免打扰列表随配置一起读回；合并式 setState 不能丢掉 voices/historyItems
            mutedSessions: Array.isArray(d.mutedSessions) ? d.mutedSessions : (Array.isArray(s.mutedSessions) ? s.mutedSessions : []),
            voices: Array.isArray(s.voices) ? s.voices : [],
            historyItems: Array.isArray(s.historyItems) ? s.historyItems : [],
            // 用户已在 GET 返回前改过这些字段，保留本地值（typesMode 与 types 必须一起保留，否则语义错位）
            ...(dirtyRef.current ? { types: s.types, typesMode: s.typesMode, mutedSessions: s.mutedSessions } : {}),
            loading: false, saved: false,
            }
            // 以磁盘值为自动保存基线，避免刚加载完就回写一次
            baselineRef.current = configFields(merged)
            autoSaveRef.current.last = configSignature(merged)
            autoSaveRef.current.ready = true
            return merged
          }) })
          .catch(() => { if (alive) setState(s => {
            baselineRef.current = configFields(s)
            autoSaveRef.current.last = configSignature(s)
            autoSaveRef.current.ready = true
            return { ...s, loading: false }
          }) })
        void fetch(VOICES_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => r.ok ? r.json() : null)
          .then(d => { if (alive && d && Array.isArray(d.voices)) setState(s => ({ ...s, voices: d.voices })) })
          .catch(() => {})
        void fetch(HISTORY_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => r.ok ? r.json() : null)
          .then(d => { if (alive && d && Array.isArray(d.items)) setState(s => ({ ...s, historyItems: d.items })) })
          .catch(() => {})
        return () => { alive = false }
      }, [])
      // 自动保存：只提交"相对磁盘基线真正变化"的字段。两个设置入口同时开着时，
      // 未改过的那个实例不会用旧值覆盖另一个实例刚保存的新值（这是之前不生效的主因）。
      const configFields = (s) => ({
        enabled: s.enabled, types: s.types, typesMode: s.typesMode, sounds: s.sounds,
        idleEnabled: s.idleEnabled, idleMs: Math.max(1000, Math.min(86400000, Math.round(s.idleSeconds) * 1000)),
        quietStart: s.quietStart, quietEnd: s.quietEnd,
        approvalGraceMs: Math.max(0, Math.min(60000, Math.round(s.graceSeconds) * 1000)),
        alwaysNotify: s.alwaysNotify, clickEnabled: s.clickEnabled,
        approvalButtons: s.approvalButtons, approveEnabled: s.approveEnabled,
        ttsEnabled: s.ttsEnabled, ttsVoice: s.ttsVoice, customSounds: s.customSounds,
        historyEnabled: s.historyEnabled, mutedSessions: s.mutedSessions,
      })
      const configSignature = (s) => JSON.stringify(configFields(s))
      const baselineRef = React.useRef(null)
      const autoSaveRef = React.useRef({ ready: false, last: '', timer: null })
      const changedFields = () => {
        const now = configFields(stateRef.current)
        const base = baselineRef.current || {}
        const changed = {}
        for (const k of Object.keys(now)) {
          if (JSON.stringify(now[k]) !== JSON.stringify(base[k])) changed[k] = now[k]
        }
        return changed
      }
      const save = () => {
        const changed = changedFields()
        const keys = Object.keys(changed)
        if (!keys.length) return // 没改动就不 POST，避免旧实例覆盖新值
        dirtyRef.current = true
        fetch(CONFIG_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(changed) })
          .then(r => {
            if (!r.ok) throw new Error('HTTP ' + r.status)
            // 2026-11-30 用户模拟复核 P1-5：Host 现在等落盘结果再响应。persisted=false 说明
            // 设置没能写进磁盘（%LOCALAPPDATA% 只读/重定向/磁盘满/杀软锁文件），内存里生效但重启会丢。
            // 旧版只写诊断日志，界面照旧显示"已保存" —— 这里必须让用户看到。
            return r.json().catch(() => ({}))
          })
          .then(d => {
            baselineRef.current = { ...(baselineRef.current || {}), ...changed }
            autoSaveRef.current.last = configSignature(stateRef.current)
            if (d && d.persisted === false) {
              setState(s => ({ ...s, saved: false, saveError: '设置没能写入磁盘（权限或空间不足），重启后可能丢失' }))
            } else {
              // types 和 typesMode 总是一起变，提示里只显示一次"提醒类型"
              const labels = [...new Set(keys.map(k => FIELD_LABELS[k] || k))]
              setState(s => ({ ...s, saved: true, saveError: '',
                autoStatus: '已保存 ' + labels.join('、') + ' @ ' + new Date().toLocaleTimeString() }))
            }
            // 🔴 审计 #5：空闲提醒的开关/阈值只在页面加载时读过一次，改了不生效（等于默认失效）。
            //    保存成功后广播一个本地事件，让焦点上报那半边立刻重读 config。
            try { window.dispatchEvent(new window.Event('dsh-notification:config-saved')) } catch { /* ignore */ }
          })
          .catch(() => setState(s => ({ ...s, saved: false, saveError: '保存失败，请重试', autoStatus: '保存失败' })))
      }
      React.useEffect(() => {
        if (!autoSaveRef.current.ready) return
        const sig = configSignature(stateRef.current)
        if (sig === autoSaveRef.current.last) return
        autoSaveRef.current.last = sig
        if (autoSaveRef.current.timer) clearTimeout(autoSaveRef.current.timer)
        autoSaveRef.current.timer = setTimeout(() => save(), 400)
      })
      // 自定义音效路径：本地绝对路径 + 合法扩展名；无效时立刻给可见反馈，不静默丢弃
      const validAudioPath = (v) => typeof v === 'string' && v.length > 0 && v.length <= 4096
        && /^[A-Za-z]:[\\\/]/.test(v) && !v.includes('://') && !v.startsWith('\\\\')
        && !/[\u0000-\u001f\u007f*?"<>|]/.test(v)
        && /\.(wav|mp3|m4a|wma|aac|flac)$/i.test(v)
      const saveCustomSounds = (next) => {
        dirtyRef.current = true
        void fetch(CONFIG_ROUTE, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ customSounds: next }),
        }).then(r => {
          if (!r.ok) throw new Error('HTTP ' + r.status)
          setState(s => ({ ...s, saveError: '' }))
        }).catch(() => setState(s => ({ ...s, saveError: '自定义音效保存失败，请重试' })))
      }
      // 铃铛是即时开关：点一下就写盘，否则图标变了但通知照弹
      const saveMuted = (list) => {
        dirtyRef.current = true
        void fetch(CONFIG_ROUTE, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mutedSessions: list }),
        }).then(r => {
          if (!r.ok) throw new Error('HTTP ' + r.status)
        }).catch(() => setState(s => ({ ...s, saveError: '免打扰设置保存失败，请重试' })))
      }
      // 2026-11-30：类型开关语义改由 typesSelection/toggleType（模块级纯函数）决定；
      // 全勾→all+[]，全不勾→custom+[]（=四类都不提醒），部分勾→custom+显式数组。
      const toggle = (k) => setState(s => {
        dirtyRef.current = true
        return { ...s, ...toggleType(s, k, ALL_KINDS), saved: false }
      })
      const h = React.createElement
      // DSH 原生文件夹图标（与侧栏同一套 primitives 导出），当前工作区用蓝色 token。
      const folderIcon = (expanded, active) => {
        const Icon = P && (expanded ? P.IconFolderOpenRegular : P.IconFolderCloseRegular)
        return h('span', { className: 'dshnotify-folder' + (active ? ' dshnotify-folder-active' : '') },
          Icon ? h(Icon, { size: 16 }) : h('span', null, '📁'))
      }
      // 展开工作区时懒加载完整首句（DSH 的 s.title 已在入库时被截断）
      const toggleGroup = (g, expanded) => {
        const cur = state.muteExpanded || {}
        const next = { ...cur, [g.key]: !expanded }
        writeMuteExpanded(next)
        setState(prev => ({ ...prev, muteExpanded: next }))
        if (!expanded) {
          for (const s of g.sessions) {
            if (state.fullTitles[s.id] !== undefined) continue
            void loadSessionTitle(s.id).then(name => {
              if (name && aliveFlag.current) {
                setState(prev => ({ ...prev, fullTitles: { ...prev.fullTitles, [s.id]: name } }))
              }
            })
          }
        }
      }
      if (state.loading) return h('div', { className: 'dshnotify-note' }, '加载中…')
      const Switch = P && P.Switch
      const toggleSwitch = (checked, onChange) => Switch
        ? h(Switch, { checked, label: '', onChange })
        : h('input', { type: 'checkbox', className: 'dshnotify-check', checked, onChange })
      return h('div', { className: 'dshnotify-wrap' },
        // 总开关（一句说明，克制）
        h('div', { className: 'dshnotify-row' },
          h('div', { className: 'dshnotify-rowtitle' }, '启用通知提醒'),
          toggleSwitch(state.enabled, () => setState(s => ({ ...s, enabled: !s.enabled, saved: false })))),
        !state.enabled && h('div', { className: 'dshnotify-note', style: { color: 'var(--dsw-alias-state-warn-primary,#b26a00)' } }, '通知已关闭'),
        // 自检入口：新用户装完不用等真实任务，点一下就能确认通知链路是否通
        // 安装自检报告（装的时候已经自动配好什么，只显示一次）
        // 安装自检报告：只要报告存在且（通过 或 真做过改动）就显示。
        // 🔴 不能只用 install.ok 门控：首启那条验证通知失败时 ok=false，
        // 于是"已自动打开系统通知总开关"这句披露永远不会出现 —— 那就成了静默改用户设置。
        state.enabled && state.selfCheck && state.selfCheck.install && !state.installDismissed &&
          h('div', { className: 'dshnotify-row', style: { background: state.selfCheck.install.ok ? 'rgba(26,127,55,0.08)' : 'rgba(255,180,0,0.10)', borderRadius: 8, padding: '8px 10px' } },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle', style: { color: state.selfCheck.install.ok ? 'var(--dsw-alias-state-success-primary,#1a7f37)' : '#b8860b' } },
                state.selfCheck.install.ok ? '✅ 安装自检已完成' : '⚠️ 安装自检没通过，但下面这些已经动过了'),
              h('div', { className: 'dshnotify-rowdesc' }, installSummary(state.selfCheck.install))),
            h('button', {
              type: 'button', className: 'dshnotify-save',
              onClick: () => setState(s => ({ ...s, installDismissed: true })),
            }, '知道了')),
        // 自检状态（0.4.2 起由后端 health 驱动）：一眼看到"能不能发、为什么不能发、下一步点什么"
        state.enabled && h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '通知状态'),
            h('div', { className: 'dshnotify-rowdesc', style: { color: selfCheckColor(state.selfCheck) } },
              (state.selfCheck && state.selfCheck.health && state.selfCheck.health.title) || (state.selfCheck && state.selfCheck.text) || '正在检查…'),
            (state.selfCheck && state.selfCheck.health && state.selfCheck.health.hint)
              ? h('div', { className: 'dshnotify-rowdesc' }, state.selfCheck.health.hint)
              : null,
            // 2026-11-29：身份披露与系统抑制说明。都是"有确切证据才显示"，没有就整行不出现。
            (state.selfCheck && state.selfCheck.identity && state.selfCheck.identity.text)
              ? h('div', { className: 'dshnotify-rowdesc' }, state.selfCheck.identity.text)
              : null,
            systemStateNote(state.selfCheck)
              ? h('div', { className: 'dshnotify-rowdesc' }, systemStateNote(state.selfCheck))
              : null),
          h('div', { style: { display: 'flex', gap: 8 } },
            // 宿主身份的通知开关/横幅不归我们改 → 给"打开系统设置"入口（见后端 selfCheckPayload 的动作改写）
            state.selfCheck && state.selfCheck.health && Array.isArray(state.selfCheck.health.actions) &&
              state.selfCheck.health.actions.indexOf('open-settings') >= 0 && h('button', {
                type: 'button', className: 'dshnotify-save', disabled: state.busy !== '',
                onClick: () => {
                  void fetch(OPEN_SETTINGS_ROUTE, { method: 'POST' })
                    .then(r => r.ok ? r.json() : null)
                    .then(d => setState(s => ({ ...s, autoStatus: d && d.ok ? '已打开 Windows 通知设置' : '没能自动打开，请手动打开：设置 → 系统 → 通知' })))
                    .catch(() => setState(s => ({ ...s, autoStatus: '没能自动打开，请手动打开：设置 → 系统 → 通知' })))
                },
              }, '打开 Windows 通知设置'),
            // 主按钮：跟随 health 的第一个动作。四种语义各自走对应接口，
            // 不再出现"绿色状态却写自动修复"这种自相矛盾的标签（2026-11-30 修）。
            // 忙碌文案只由 controlLabel 决定：点底部「发送」时这里必须仍是「发送测试通知」。
            (() => {
              const primary = selfCheckPrimary(state.selfCheck)
              const label = controlLabel('primary', state.busy, primary)
              const onClick = () => {
                if (primary.kind === 'check') {
                  setState(s => ({ ...s, busy: 'primary' }))
                  void fetch(STATUS_ROUTE, { headers: { accept: 'application/json' } })
                    .then(r => r.ok ? r.json() : null)
                    .then(d => setState(s => ({ ...s, busy: '', selfCheck: d || s.selfCheck, autoStatus: '已重新检查' })))
                    .catch(() => setState(s => ({ ...s, busy: '', saveError: '自检失败' })))
                  return
                }
                if (primary.kind === 'test') {
                  setState(s => ({ ...s, busy: 'primary' }))
                  void fetch(TEST_ROUTE, { method: 'POST' })
                    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() })
                    .then(d => setState(s => ({
                      ...s, busy: '', saveError: '',
                      selfCheck: (d && d.check) || s.selfCheck,
                      autoStatus: '测试通知：' + ((d && d.note) || (d && d.delivered ? '已发送' : '没有发出')),
                    })))
                    .catch(() => setState(s => ({ ...s, busy: '', saveError: '测试通知发送失败' })))
                  return
                }
                setState(s => ({ ...s, busy: 'primary' }))
                // 看门狗只守"主按钮走 repair"这条路径：后端挂住时界面也不能永远停在「修复中…」。
                // 导出另有自己的 30 秒看门狗；测试路径不设，要立刻回显结果。
                setTimeout(() => setState(s => (s.busy === 'primary' ? { ...s, busy: '', saveError: '自检超时，请完全退出 DSH 后重试' } : s)), 60000)
                void fetch(REPAIR_ROUTE, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ mode: primary.kind === 'global' ? 'global' : '' }),
                })
                  .then(r => r.ok ? r.json() : null)
                  .then(d => setState(s => ({ ...s, busy: '', selfCheck: d || s.selfCheck, autoStatus: '已重新检查' })))
                  .catch(() => setState(s => ({ ...s, busy: '', saveError: '自检失败' })))
              }
              return h('button', { type: 'button', className: 'dshnotify-save', disabled: state.busy !== '', onClick }, label)
            })(),
            h('button', {
              type: 'button', className: 'dshnotify-save',
              disabled: state.busy !== '',
              onClick: () => {
                setState(s => ({ ...s, busy: 'export' }))
                // 导出也可能挂住：30 秒后放手，别让按钮永远停在「导出中…」
                setTimeout(() => setState(s => (s.busy === 'export' ? { ...s, busy: '', saveError: '导出诊断超时，请重试' } : s)), 30000)
                void fetch(EXPORT_ROUTE, { method: 'POST' })
                  .then(r => r.ok ? r.json() : null)
                  .then(d => {
                    const text = (d && d.text) || ''
                    const copied = text ? copyText(text) : false
                    setState(s => ({
                      ...s, busy: '', saveError: '',
                      autoStatus: copied ? '诊断已复制到剪贴板，直接粘给作者即可' : '诊断已生成（复制失败，请到 %TEMP% 找 dsh-notification-delivery.log）',
                    }))
                  })
                  .catch(() => setState(s => ({ ...s, busy: '', saveError: '导出诊断失败' })))
              },
            }, controlLabel('export', state.busy)),
            h('button', {
              type: 'button', className: 'dshnotify-save',
              disabled: state.busy !== '',
              onClick: () => {
                setState(s => ({ ...s, busy: 'report' }))
                void fetch(REPORT_PATH, { method: 'POST' })
                  .then(r => r.ok ? r.json() : null)
                  .then(d => {
                    if (d && d.url) { try { window.open(d.url, '_blank', 'noopener') } catch { /* ignore */ } }
                    setState(s => ({ ...s, busy: '', autoStatus: d && d.url ? '已打开 GitHub 新建 issue（内容已预填，确认后提交即可）' : '生成报告链接失败' }))
                  })
                  .catch(() => setState(s => ({ ...s, busy: '', saveError: '生成报告链接失败' })))
              },
            }, controlLabel('report', state.busy)))),
        // 测试入口：发一条示例提醒，并把真实结果（成功 / 失败原因）回显出来
        state.enabled && h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '发送测试通知'),
            h('div', { className: 'dshnotify-rowdesc' }, '立刻弹一条示例提醒，只用于确认通知链路')),
          h('button', {
            type: 'button', className: 'dshnotify-save', disabled: state.busy !== '',
            onClick: () => {
              setState(s => ({ ...s, busy: 'test' }))
              void fetch(TEST_ROUTE, { method: 'POST' })
                .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() })
                .then(d => {
                  const note = d && d.note ? d.note : (d && d.delivered ? '已发送' : '没有发出')
                  setState(s => ({
                    ...s, busy: '', saveError: '',
                    selfCheck: (d && d.check) || s.selfCheck,
                    autoStatus: '测试通知：' + note + ' @ ' + new Date().toLocaleTimeString(),
                  }))
                })
                .catch(() => setState(s => ({ ...s, busy: '', saveError: '测试通知发送失败' })))
            },
          }, controlLabel('test', state.busy))),
        // 类型 + 提示音合并成紧凑表格：一行 = 类型名 / 开关 / 提示音下拉（无重复说明文）
        state.enabled && h('div', { className: 'dshnotify-sec' }, '提醒类型与提示音'),
        state.enabled && h('div', { className: 'dshnotify-note' }, '四类都关 = 这四类都不提醒（不会退化成「全开」）；要连空闲提醒等一起关，请用上面的总开关'),
        ...(state.enabled ? ALL_KINDS.map(k => h('div', { className: 'dshnotify-row', key: k },
          h('div', { className: 'dshnotify-rowtitle' }, KIND_LABELS[k] || k),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 12 } },
            h('select', { className: 'dshnotify-select', value: state.sounds[k] || 'Notification.IM', onChange: (e) => { const sound = e.target.value; setState(s => ({ ...s, sounds: { ...s.sounds, [k]: sound }, saved: false })); previewSound(sound) } },
              ...state.choices.map(c => h('option', { key: c, value: c }, SOUND_LABELS[c] || c))),
            toggleSwitch(typesSelection(state, ALL_KINDS).has(k), () => toggle(k))))) : []),
        // 静音时段 / 审批等待 / 在场也提醒：原来是环境变量，普通用户根本用不了，现在直接可配。
        h('div', { className: 'dshnotify-sec' }, '提醒时机'),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '静音时段'),
            h('div', { className: 'dshnotify-rowdesc' }, '留空表示不静音；这段时间内不通知，结束后不补发')),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('input', { type: 'time', className: 'dshnotify-select', value: state.quietStart, onChange: (e) => setState(s => ({ ...s, quietStart: e.target.value, saved: false })) }),
            h('span', { className: 'dshnotify-note' }, '至'),
            h('input', { type: 'time', className: 'dshnotify-select', value: state.quietEnd, onChange: (e) => setState(s => ({ ...s, quietEnd: e.target.value, saved: false })) }))),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '审批等待（秒）'),
            h('div', { className: 'dshnotify-rowdesc' }, '请求审批后等几秒；期间你已处理就不弹通知')),
          h('input', {
            type: 'number', min: 0, max: 60, className: 'dshnotify-select', value: state.graceSeconds,
            onChange: (e) => setState(s => ({ ...s, graceSeconds: Math.max(0, Math.min(60, Number(e.target.value) || 0)), saved: false })),
          })),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '在场也提醒'),
            h('div', { className: 'dshnotify-rowdesc' }, '你正看着会话时也弹系统通知；静音时段仍优先')),
          toggleSwitch(state.alwaysNotify, () => setState(s => ({ ...s, alwaysNotify: !s.alwaysNotify, saved: false })))),
        // 空闲提醒：独立开关 + 等待秒数（每轮结束后最多提醒一次，用户活动只推迟计时）
        h('div', { className: 'dshnotify-sec' }, '空闲提醒'),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '启用空闲提醒'),
            h('div', { className: 'dshnotify-rowdesc' }, '一轮结束后一直没回来时提醒一次')),
          toggleSwitch(state.idleEnabled, () => setState(s => ({ ...s, idleEnabled: !s.idleEnabled, saved: false })))),
        ...(state.idleEnabled ? [h('div', { className: 'dshnotify-row' },
          h('div', { className: 'dshnotify-rowtitle' }, '等待时间（秒）'),
          h('input', {
            type: 'number', min: 1, max: 86400, className: 'dshnotify-select',
            value: state.idleSeconds,
            onChange: (e) => setState(s => ({ ...s, idleSeconds: Math.max(1, Math.min(86400, Number(e.target.value) || 1)), saved: false })),
          }))] : []),
        // 🔔 按会话免打扰：只做在设置页，不给 toast 加任何按钮
        // （用户明确反对全局药丸控件和 toast 按钮太多）。
        h('div', { className: 'dshnotify-sec' }, '🔔 会话免打扰'),
        h('div', { className: 'dshnotify-note' }, '免打扰的会话不弹系统通知、不写历史、不播音效；应用内审批卡片不受影响'),
        h('div', { className: 'dshnotify-risk' }, '点「✎ 命名」可编辑当前会话名，点保存才会写回 DSH（最长 80 字节，约 26 个汉字）；这会覆盖原名字、DSH 不再自动改名，且无法撤销。不点不会改任何数据。'),
        ...(() => {
          const groups = listMuteSessions()
          if (groups.length === 0) return [h('div', { className: 'dshnotify-row' },
            h('div', { className: 'dshnotify-note' }, '暂未获取到会话'))]
          const rows = []
          for (const g of groups) {
            // 工作区标题只显示目录名（用户选择），不显示完整路径；默认折叠，点击展开。
            const expanded = !!(state.muteExpanded && state.muteExpanded[g.key])
            rows.push(h('div', {
              className: 'dshnotify-wsgroup' + (expanded ? ' dshnotify-wsgroup-open' : ''), key: 'ws-' + g.key,
              role: 'button', tabIndex: 0,
              onClick: () => toggleGroup(g, expanded),
            },
              h('span', { className: 'dshnotify-chevron' }, expanded ? '▾' : '▸'),
              folderIcon(expanded, !!g.containsCurrent),
              h('span', { className: 'dshnotify-wsgroup-name' }, g.workspace),
              // 数量按 Apple/Huawei 惯例放行尾、灰色小字、无括号；静态总数显示精确值
              h('span', {
                className: 'dshnotify-wsgroup-count',
                'aria-label': '共 ' + g.sessions.length + ' 个对话',
              }, String(g.sessions.length))))
            if (!expanded) continue // 折叠时不渲染里面任何会话
            for (const s of g.sessions) {
              const isLast = s === g.sessions[g.sessions.length - 1]
              const muted = Array.isArray(state.mutedSessions) && state.mutedSessions.includes(s.id)
              const draft = state.renameDraft && state.renameDraft.sessionId === s.id ? state.renameDraft : null
              const currentName = String(state.fullTitles[s.id] || s.title)
              const notice = state.renameNotice && state.renameNotice.sessionId === s.id ? state.renameNotice.text : ''
              const titleInfo = draft ? previewTitleBytes(draft.value) : null
              // 预填当前会话名（真正的名字），用户自己编辑；不再从首条消息生成建议
              const openDraft = () => setState(prev => ({
                ...prev, renameDraft: { sessionId: s.id, value: currentName }, renameNotice: null,
              }))
              const saveDraft = () => {
                const next = draft.value.trim()
                if (!next) {
                  showRenameNotice(s.id, '名字不能为空，未修改 DSH')
                  return
                }
                // 用规范化后的值比较，避免输入一个会被截断成当前名的长文本还写一条新事件
                if (previewTitleBytes(next).text === previewTitleBytes(currentName).text) {
                  setState(prev => ({ ...prev, renameDraft: null }))
                  showRenameNotice(s.id, '和当前名字相同，未写入 DSH')
                  return
                }
                void renameSessionTitle(s.id, next).then(res => {
                  if (!aliveFlag.current) return
                  if (res && res.title) {
                    setState(prev => ({ ...prev, fullTitles: { ...prev.fullTitles, [s.id]: res.title }, renameDraft: null }))
                    // DSH 可能静默截断；如实告知实际保存成什么
                    showRenameNotice(s.id, res.title === next
                      ? '已保存为 DSH 会话名'
                      : 'DSH 已按 80 字节截断，实际保存为：' + res.title)
                  } else {
                    setState(prev => ({ ...prev, renameDraft: null }))
                    showRenameNotice(s.id, '保存失败，未修改 DSH 会话名')
                  }
                })
              }
              rows.push(h('div', {
                className: 'dshnotify-row dshnotify-mute-row' + (isLast ? ' dshnotify-mute-row-last' : ''),
                key: 'mute-' + s.id,
              },
                h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 0 } },
                  // 编辑态在同一行内替换名字：输入框 + 紧凑「保存/取消」，静音按钮保持在右侧原位
                  h('div', { className: 'dshnotify-mute-line' },
                    draft
                      ? h('div', { className: 'dshnotify-name-editor' },
                        h('input', {
                          type: 'text', value: draft.value,
                          onChange: (e) => setState(prev => ({ ...prev, renameDraft: { ...prev.renameDraft, value: e.target.value } })),
                        }),
                        h('button', { type: 'button', className: 'dshnotify-mini dshnotify-mini-save', onClick: saveDraft }, '保存'),
                        h('button', { type: 'button', className: 'dshnotify-mini', onClick: () => setState(prev => ({ ...prev, renameDraft: null })) }, '取消'),
                        titleInfo && h('span', {
                          className: 'dshnotify-name-count',
                          style: titleInfo.over ? { color: 'var(--dsw-alias-state-warn-primary,#b26a00)' } : undefined,
                        }, '已用 ' + titleInfo.bytes + '/80' + (titleInfo.over ? '（将截断）' : '')))
                      : h('span', { className: 'dshnotify-mute-title' }, currentName),
                    !draft && h('button', { type: 'button', className: 'dshnotify-name-btn', onClick: openDraft }, '✎ 命名'),
                    notice && h('span', { className: 'dshnotify-name-bubble', role: 'status' }, notice))),
                h('button', {
                  type: 'button', className: 'dshnotify-select',
                  'aria-pressed': muted ? 'true' : 'false',
                  onClick: () => setState(prev => {
                    const next = new Set(Array.isArray(prev.mutedSessions) ? prev.mutedSessions : [])
                    if (next.has(s.id)) next.delete(s.id); else next.add(s.id)
                    const list = [...next].slice(0, 200)
                    saveMuted(list)
                    return { ...prev, mutedSessions: list }
                  }),
                }, muted ? '🔕 免打扰中' : '🔔 提醒中')))
            }
          }
          return rows
        })(),
        // 实验功能：默认关。措辞克制，不承诺未真机验证的行为。
        h('div', { className: 'dshnotify-sec' }, '其他'),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '点通知回到 DSH'),
            h('div', { className: 'dshnotify-rowdesc' }, '点击通知正文时把 DSH 窗口放到前面')),
          toggleSwitch(state.clickEnabled, () => setState(s => ({ ...s, clickEnabled: !s.clickEnabled, saved: false })))),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '审批通知显示操作按钮'),
            h('div', { className: 'dshnotify-rowdesc' }, '开启后显示「拒绝 / 去 DSH 确认」；默认不含批准按钮')),
          toggleSwitch(state.approvalButtons, () => setState(s => ({ ...s, approvalButtons: !s.approvalButtons, saved: false })))),
        // 🔴 高级选项：批准默认关闭，单独开关；小字风险须知常驻这一栏。
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '允许通知内「批准一次」（高级）'),
            h('div', { className: 'dshnotify-rowdesc' }, '默认关闭；开启后，能看到实际命令的通知才会出现批准按钮'),
            h('div', { className: 'dshnotify-risk' }, '风险须知：批准令牌保存在系统通知记录中，同一账号下的其他程序可能读取并伪造点击；仅在你信任本机环境时开启。')),
          toggleSwitch(state.approveEnabled, () => setState(s => ({ ...s, approveEnabled: !s.approveEnabled, saved: false })))),
        // 缺口 6：语音播报 + 本地自定义音效（都不改系统通知的声音标识，失败静默降级）
        h('div', { className: 'dshnotify-sec' }, '语音与自定义音'),
        h('div', { className: 'dshnotify-note' }, '注意：上面下拉里的「循环2」等是内置系统音效；要用自己的音频文件，请在下面对应类型的「本地音频文件」框里填完整路径'),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '语音播报'),
            h('div', { className: 'dshnotify-rowdesc' }, '通知时用中文读出摘要；开启后系统提示音不重复播放')),
          toggleSwitch(state.ttsEnabled, () => setState(s => ({ ...s, ttsEnabled: !s.ttsEnabled, saved: false })))),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '朗读语音'),
            h('div', { className: 'dshnotify-rowdesc' }, '留空使用系统默认中文语音')),
          h('select', { className: 'dshnotify-select', value: state.ttsVoice, onChange: (e) => setState(s => ({ ...s, ttsVoice: e.target.value, saved: false })) },
            h('option', { value: '' }, '系统默认'),
            ...state.voices.map(v => h('option', { key: v, value: v }, v)))),
        ...(state.enabled ? ALL_KINDS.map(k => h('div', { className: 'dshnotify-row', key: 'custom-' + k },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, KIND_LABELS[k] + '·本地音频文件'),
            h('div', { className: 'dshnotify-rowdesc' }, '填自己的 .wav/.mp3 完整路径（可含中文），例如 C:\\音效\\提示.wav；留空则用上面下拉里的内置音效，失焦即保存')),
          h('input', {
            type: 'text', className: 'dshnotify-select', placeholder: '留空用系统音',
            value: state.customSounds[k] || '',
            onChange: (e) => setState(s => ({ ...s, customSounds: { ...s.customSounds, [k]: e.target.value }, saved: false })),
            onBlur: (e) => {
              const v = e.target.value
              if (!v) {
                const next = { ...state.customSounds }; delete next[k]
                setState(s => ({ ...s, customSounds: next }))
                saveCustomSounds(next)
                return
              }
              if (!validAudioPath(v)) {
                setState(s => ({ ...s, saveError: '路径无效：需为本地绝对路径且以 .wav/.mp3/.m4a/.wma/.aac/.flac 结尾' }))
                return
              }
              const next = { ...state.customSounds, [k]: v }
              saveCustomSounds(next)
            },
          }))) : []),
        // 缺口 4：通知历史（只存固定模板结果，不存原文；仅本机可见）
        h('div', { className: 'dshnotify-sec' }, '通知历史'),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '记录通知'),
            h('div', { className: 'dshnotify-rowdesc' }, '只记录提醒摘要，不记录会话正文；最多 200 条、保留 7 天')),
          toggleSwitch(state.historyEnabled, () => setState(s => ({ ...s, historyEnabled: !s.historyEnabled, saved: false })))),
        h('div', { className: 'dshnotify-history' },
          ...state.historyItems.slice(0, 20).map((it, i) => {
            // 🔴 体验修复：标题本身已经带「任务完成 · …」「需要批准 · Bash」，再拼一次类型
            // 会出现「任务完成 · 任务完成 · DSH」这种看着像拼接 bug 的行。
            const label = KIND_LABELS[it.kind] || it.kind
            const rawTitle = String(it.title || '').slice(0, 40)
            const text = rawTitle.startsWith(label) ? rawTitle : label + ' · ' + rawTitle
            return h('div', { className: 'dshnotify-hitem', key: (it.ts || 0) + '-' + i },
              h('span', null, new Date(it.ts || Date.now()).toLocaleString() + ' · ' + text),
              it.sessionId ? h('button', {
                type: 'button',
                onClick: () => { void openSessionSafe(it.sessionId) },
              }, '打开') : null)
          })),
        h('div', { className: 'dshnotify-row' },
          h('div', { className: 'dshnotify-note', style: { position: 'sticky', bottom: 0, background: 'var(--dsw-alias-bg-layout, #fff)', paddingTop: 4, paddingBottom: 4 } }, state.saveError || state.autoStatus || '设置改动会自动保存'),
          h('div', { style: { display: 'flex', gap: 8 } },
            h('button', {
              type: 'button', className: 'dshnotify-save',
              onClick: () => {
                // 🔴 体验修复：清空历史原来一点就没、没有二次确认也没有撤销。
                if (!state.clearPending) {
                  setState(s => ({ ...s, clearPending: true }))
                  setTimeout(() => { try { setState(s => ({ ...s, clearPending: false })) } catch { /* ignore */ } }, 4000)
                  return
                }
                setState(s => ({ ...s, clearPending: false }))
                void fetch(HISTORY_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'clear' }) })
                  .then(r => {
                    if (!r.ok) throw new Error('HTTP ' + r.status)
                    setState(s => ({ ...s, historyItems: [], saveError: '' }))
                  })
                  .catch(() => setState(s => ({ ...s, saveError: '清空失败，请重试' })))
              },
            }, state.clearPending ? '再点一次确认清空' : '清空历史')))
      )
    }

    // 设置页兜底：DSH 真实 React 环境里若某个子组件抛错，整个面板会白屏且无提示。
    // 包一层 try/catch，把错误直接显示在面板上并写诊断，便于定位而不靠用户开 DevTools。
    const SafeSettingsView = () => {
      try {
        return SettingsView()
      } catch (err) {
        const msg = '设置页渲染失败：' + String((err && err.message) || err)
        try { console.error('[dsh-notification] settings render failed', err) } catch { /* ignore */ }
        try { cdiag('settings render failed: ' + msg.slice(0, 300)) } catch { /* ignore */ }
        try {
          void fetch(RENDER_ERROR_ROUTE, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ msg: String(err && err.stack || msg).slice(0, 2000) }),
          }).catch(() => {})
        } catch { /* ignore */ }
        return React.createElement('div', { className: 'dshnotify-wrap' },
          React.createElement('div', { className: 'dshnotify-note', style: { color: '#b26a00' } }, msg))
      }
    }

    return {
      // 不含 uiSession / uiWorkspace：两者都是硬门卫，缺服务会让整个 client 停摆。
      // uiWorkspace 改为惰性 ctx.get + try/catch，只影响"跳具体会话"。
      inject: ['sessions', 'slots'],
      apply(ctx) {
        viewCtx = ctx
        cdiag('apply called; effect=' + (ctx && typeof ctx.effect))
        if (!ctx || typeof ctx.effect !== 'function') return

        // 0.4.3：把"通知坏了"直接摆到用户眼前，而不是等他去设置页发现
        ctx.effect(() => mountHealthBanner(), 'dsh-notification: health banner')

        ctx.effect(() => {
          cdiag('focus effect started')
          let idleMs = IDLE_DEFAULT_MS
          try {
            const stored = Number(window.localStorage.getItem(IDLE_STORAGE_KEY))
            if (Number.isFinite(stored) && stored >= 0) idleMs = stored
          } catch { /* ignore */ }
          let lastActivityAt = Date.now()
          let idleTimer = null
          let disposed = false
          let lastReport = null
          // 空闲提醒（默认由 Host 配置决定；Host 未开时这里完全不POST）
          let idleNotifyMs = 60 * 1000
          let idleNotifyEnabled = false
          let idleNotifyTimer = null
          let lastActivePost = 0
          function currentSessionId() {
            // 当前会话 = byId 里 retainedBy.mainView > 0 的项（0.2.2 起 `current` 字段已废弃，
            // 见 dsh-web-mobile sessions_compat.currentSessionIdOf）。取不到返回 undefined → fail-open。
            try {
              const snap = ctx.sessions?.list?.getSnapshot?.()
              const byId = snap?.byId
              if (!byId || typeof byId !== 'object') return undefined
              for (const key in byId) {
                const s = byId[key]
                if (!s || typeof s !== 'object') continue
                const mv = s.retainedBy?.mainView
                if (typeof mv === 'number' && mv > 0 && typeof s.id === 'string') return s.id
              }
              return undefined
            } catch { return undefined }
          }
          function currentSessionTitle() {
            try {
              const byId = ctx.sessions?.list?.getSnapshot?.()?.byId
              if (!byId || typeof byId !== 'object') return undefined
              for (const key in byId) {
                const s = byId[key]
                // DSH 0.2.2 的 session 行没有 header.title；标题走 s.title / s.displayTitle
                if (s?.retainedBy?.mainView > 0) {
                  if (typeof s.title === 'string' && s.title.trim()) return s.title
                  if (typeof s.displayTitle === 'string' && s.displayTitle) return s.displayTitle
                }
              }
            } catch { /* ignore */ }
            return undefined
          }
          function postIdle(payload) {
            if (disposed) return
            try {
              void fetch(IDLE_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }).catch(() => {})
            } catch { /* ignore */ }
          }
          function notifyActive() {
            const now = Date.now()
            if (now - lastActivePost < 1000) return // 节流：活动事件很密集
            lastActivePost = now
            postIdle({ active: true, at: now })
          }
          function rearmIdleNotify() {
            if (idleNotifyTimer) clearTimeout(idleNotifyTimer)
            if (!idleNotifyEnabled || idleNotifyMs <= 0) return
            const remain = idleNotifyMs - (Date.now() - lastActivityAt)
            idleNotifyTimer = setTimeout(() => {
              if (disposed || !idleNotifyEnabled) return
              postIdle({ active: false, at: Date.now(), sessionId: currentSessionId(), sessionTitle: currentSessionTitle() })
            }, remain > 0 ? remain : 0)
          }
          function report() {
            if (disposed) return
            const hidden = document.hidden || document.visibilityState === 'hidden'
            const focused = document.hasFocus ? document.hasFocus() : true
            const idleExpired = idleMs > 0 && (Date.now() - lastActivityAt >= idleMs)
            const away = hidden || !focused || idleExpired
            const payload = { away, sessionId: currentSessionId(), idleExpired, hidden, focused, at: Date.now() }
            const sig = JSON.stringify([away, payload.sessionId, idleExpired])
            if (sig === lastReport) return
            lastReport = sig
            cdiag('report away=' + away + ' sid=' + payload.sessionId)
            try {
              void fetch(FOCUS_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }).catch(() => {})
            } catch { /* ignore */ }
          }
          function onActivity() { lastActivityAt = Date.now(); report(); notifyActive(); rearmIdleNotify() }
          function rearmIdleTimer() {
            if (idleTimer) clearTimeout(idleTimer)
            if (idleMs <= 0) return
            const remain = idleMs - (Date.now() - lastActivityAt)
            idleTimer = setTimeout(report, remain > 0 ? remain : 0)
          }
          for (const ev of ACTIVITY_EVENTS) document.addEventListener(ev, onActivity, { passive: true })
          window.addEventListener('focus', onActivity)
          window.addEventListener('blur', report)
          document.addEventListener('visibilitychange', report)
          // 🔴 关键：启动时 sessions 可能晚就绪，currentSessionId() 先返回 undefined；
          // 若此时 sig 去重锁住，sessionId 之后变真实值也不会重报 → 焦点门控永远 fail-open（打开应用也弹）。
          // 订阅 sessions.list + 延迟重试，确保 sessionId 一就绪就强制重报。
          let unsubSessions = null
          try {
            unsubSessions = ctx.sessions?.list?.subscribe?.(() => { lastReport = null; report() })
          } catch { /* ignore */ }
          const retryTimers = []
          for (const delay of [500, 1500, 3000]) {
            retryTimers.push(setTimeout(() => { lastReport = null; report() }, delay))
          }
          // 空闲阈值/开关由 Host 下发，便于用 env 改小做快速验证；拿不到就保持默认关。
          const refreshIdleConfig = () => {
            if (disposed) return
            void fetch(CONFIG_ROUTE, { headers: { accept: 'application/json' } })
              .then(r => r.ok ? r.json() : null)
              .then(d => {
                if (disposed || !d) return
                if (Number.isFinite(d.idleMs) && d.idleMs >= 1000) idleNotifyMs = d.idleMs
                idleNotifyEnabled = d.idleEnabled === true
                rearmIdleNotify()
              })
              .catch(() => {})
          }
          refreshIdleConfig()
          // 🔴 审计 #5：设置页改完在同一个页面里立刻生效——保存成功会广播 config-saved 事件；
          //    另外每 20 秒兜底重读一次（另一个窗口/远端改了设置也能跟上）。
          const idleCfgTimer = setInterval(refreshIdleConfig, 20000)
          const onCfgSaved = () => refreshIdleConfig()
          window.addEventListener('dsh-notification:config-saved', onCfgSaved)
          rearmIdleTimer()
          report()
          // 启动信标：同时重置 Host 空闲起点，也用于验证 client 半身是否真的加载
          postIdle({ active: true, at: Date.now() })
          return () => {
            disposed = true
            if (idleTimer) clearTimeout(idleTimer)
            if (idleNotifyTimer) clearTimeout(idleNotifyTimer)
            clearInterval(idleCfgTimer)
            try { window.removeEventListener('dsh-notification:config-saved', onCfgSaved) } catch { /* ignore */ }
            for (const t of retryTimers) clearTimeout(t)
            try { if (typeof unsubSessions === 'function') unsubSessions() } catch { /* ignore */ }
            for (const ev of ACTIVITY_EVENTS) document.removeEventListener(ev, onActivity)
            window.removeEventListener('focus', onActivity)
            window.removeEventListener('blur', report)
            document.removeEventListener('visibilitychange', report)
          }
        }, 'dsh-notification: focus reporter')

        // 缺口 3：点通知正文时 Host 记下目标会话，client 轮询后打开具体会话。
        // openSession 是同步导航；失败只记诊断，绝不影响焦点上报等核心功能。
        ctx.effect(() => {
          let navDisposed = false
          const poll = () => {
            if (navDisposed) return
            void fetch(NAVIGATE_ROUTE, { headers: { accept: 'application/json' } })
              .then(r => r.ok ? r.json() : null)
              .then(d => {
                if (navDisposed || !d || typeof d.sessionId !== 'string' || !d.sessionId) return
                if (!openSessionSafe(d.sessionId)) cdiag('uiWorkspace.openSession unavailable')
              })
              .catch(() => {})
          }
          const timer = setInterval(poll, 2000)
          return () => { navDisposed = true; clearInterval(timer) }
        }, 'dsh-notification: session navigation')

        // 注册设置页（全局设置的 settings.section）+ 插件卡片配置按钮（plugins.row.config）。
        // 竞品验证写法，inject 不含 uiSession。保存 disposer 并在 cleanup 释放（不再丢弃）。
        if (React && ctx.slots) ctx.effect(() => {
          cdiag('registering settings slots')
          const disposeSection = ctx.slots.inject('settings.section', () => {
            cdiag('settings.section callback fired')
            return ctx.slots.register({
              name: 'settings.section',
              id: 'dsh-notification',
              order: 100,
              label: () => '通知提醒',
            }, SafeSettingsView)
          })
          // 插件详情页内嵌配置表单（key = 完整包名）：点进插件卡片后，描述与行列表之间显示。
          const disposeBundle = ctx.slots.inject('plugins.bundle.config', () => {
            cdiag('plugins.bundle.config callback fired')
            const dispose = ctx.slots.register({
              name: 'plugins.bundle.config',
              key: '@local/dsh-notification',
            }, SafeSettingsView)
            // 诊断打在 register 之后 + 打印真实账本，验证真的进了账本
            try {
              cdiag('bundle.config ledger=' + JSON.stringify(ctx.slots.entries('plugins.bundle.config').map(e => e.options.key)))
            } catch (e) { cdiag('bundle.config ledger read failed') }
            return dispose
          })
          cdiag('settings slots registered')
          return () => {
            try { if (typeof disposeBundle === 'function') disposeBundle() } catch { /* ignore */ }
            try { if (typeof disposeSection === 'function') disposeSection() } catch { /* ignore */ }
          }
        }, 'dsh-notification: settings section')
      },
    }
  },
})


