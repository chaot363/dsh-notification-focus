// origin: opencode-agent/hy4-flash-free | 2026-11-25 | client 半身：焦点上报（对齐已验证的 dsh-mobile-layout-fix 骨架）
//
// 结构说明：factory() 无参、不 require react，只做焦点上报（纯 DOM），会话 key 用 ctx.get() 惰性取；
// 设置页 UI 用 h() 手写元素。CLIENT_DIAG 控制客户端诊断上报（默认 false）。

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
  customSounds: '自定义音效', historyEnabled: '通知历史', mutedSessions: '会话免打扰', mutedAdd: '会话免打扰', mutedRemove: '会话免打扰', typesDelta: '提醒类型', snoozeUntil: '临时静音',
  respectSystemDnd: '系统免打扰静音',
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

// ── B7 焦点感知安全子集（①②；纯函数，可单测）──────────────────────────────
// ① 多命中选择 fail-open：当前会话 = retainedBy.mainView > 0 的会话里**恰好一个**才算
//    "确定在看它"。0 个 = 不知道（旧行为）；≥2 个 = 瞬时双命中/异常，同样按未知处理。
//    绝不在多候选里取第一个——猜错会"看着 A 却抑制 B"，或把 B 的提醒误判为在场。
//    返回 { session, matches }；matches 供调用方写节流诊断（≥2 才值得报）。
function pickMainViewSession(summaries) {
  const hits = []
  if (Array.isArray(summaries)) {
    for (const s of summaries) {
      if (!s || typeof s !== 'object') continue
      const mv = s.retainedBy?.mainView
      if (typeof mv === 'number' && mv > 0) hits.push(s)
    }
  }
  return { session: hits.length === 1 ? hits[0] : undefined, matches: hits.length }
}

// 标题口径与旧实现一致：title 优先、displayTitle 兜底（DSH 0.2.2 会话行没有 header.title）。
// 与 id 从**同一个**命中会话取，避免 id/title 来自不同会话的错配。
function sessionTitleOf(s) {
  if (!s || typeof s !== 'object') return undefined
  if (typeof s.title === 'string' && s.title.trim()) return s.title
  if (typeof s.displayTitle === 'string' && s.displayTitle) return s.displayTitle
  return undefined
}

// ② 心跳重报：长盯同一会话时签名不变，report() 的签名去重会不再上报；Host 端上报
//    超过 5 分钟就视为陈旧 → 焦点抑制失效（多弹）。用**单个** interval 每 50s
//    （45–60s 区间内）强制重报一次，刷新 Host 的接收时间。
//    · 只在窗口确实在前台时发（hasFocus 注入便于单测）
//    · 是否"有有效焦点状态"由调用方 onTick 判断（未知会话 fail-open，不续期）
//    · start 幂等（绝不重复创建 interval）；stop 幂等，stop 后 tick 空转
function createFocusHeartbeat(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const intervalMs = Number(o.intervalMs) > 0 ? Number(o.intervalMs) : 50 * 1000
  const setI = typeof o.setIntervalFn === 'function' ? o.setIntervalFn : setInterval
  const clearI = typeof o.clearIntervalFn === 'function' ? o.clearIntervalFn : clearInterval
  const hasFocus = typeof o.hasFocus === 'function' ? o.hasFocus : () => true
  const onTick = typeof o.onTick === 'function' ? o.onTick : () => {}
  let timer = null
  let stopped = false
  const tick = () => {
    if (stopped) return false
    let focused = false
    try { focused = hasFocus() === true } catch { focused = false }
    if (!focused) return false
    try { onTick() } catch { /* 心跳失败绝不影响焦点上报主链 */ }
    return true
  }
  const start = () => {
    if (stopped || timer !== null) return
    timer = setI(tick, intervalMs)
  }
  const stop = () => {
    stopped = true
    if (timer !== null) { clearI(timer); timer = null }
  }
  return { start, stop, tick, isRunning: () => timer !== null }
}

// ── 忙碌禁用语义（2026-11-30 P2；发版前复核 D2 改为"按动作在飞集合"）────────────
// 旧版单 busy 槽位会被覆盖：test 在飞 → 点导出把 busy 改成 export → 发送按钮解禁 →
// 再点发送就与在飞的 test 并发（两个 /test = 两条真通知），看门狗还会互相清理。
// 现在用 inflight 集合（{ test: true, export: true, ... }）：
//   · 自己 kind 在飞 → 禁（同 kind 级联重复被幂等拦下）
//   · primary 与 test 互斥（都会动系统/投递），但要能各自被禁用
//   · export / report 只看自己，互不阻塞
// 纯函数，测试直接引用；渲染处不得再散落一刀切 disabled。
function inflightOf(inflight, kind) {
  return Boolean(inflight && typeof inflight === 'object' && inflight[kind])
}
function ctlDisabled(kind, inflight) {
  if (kind === 'primary') return inflightOf(inflight, 'primary') || inflightOf(inflight, 'test')
  if (kind === 'test') return inflightOf(inflight, 'test') || inflightOf(inflight, 'primary')
  return inflightOf(inflight, kind)
}
/** 某个请求能不能开始（幂等守卫）：同 kind 在飞或互斥动作在飞时返回 false。 */
function canStartInflight(kind, inflight) {
  const cur = inflight && typeof inflight === 'object' ? inflight : {}
  if (cur[kind]) return false
  if (kind === 'primary' && cur.test) return false
  if (kind === 'test' && cur.primary) return false
  return true
}
/** 每个控件自己的忙碌标记（传给 controlLabel，只有自己 kind 在飞时才有值）。 */
function busyMarker(kind, inflight) {
  return inflightOf(inflight, kind) ? kind : ''
}
/** 只移除目标 kind（每个看门狗/请求完成只清自己，绝不把别人的在飞状态清掉）。 */
function withoutInflight(inflight, kind) {
  const next = { ...(inflight && typeof inflight === 'object' ? inflight : {}) }
  delete next[kind]
  return next
}

// ── 审批等待秒数（2026-11-30 P2）───────────────────────────────────────────
// 上限 60s 是 Host（0..60000ms）与 120s 审批令牌语义的有意设计，不放宽；但超界不能静默改值。
// 返回 { value, notice }：超过 60 时钳到 60，并给出"已按 60 秒保存"的行内提示。
function clampGrace(raw, maxSec = 60) {
  const max = Number.isFinite(Number(maxSec)) ? Number(maxSec) : 60
  const n = Number(raw)
  // 非数字/留空不能静默变 0（2026-12-11 体验官 P3：0=立即弹，与"留空"直觉相反，必须提示）
  // 注意 Number('')===0 是有限数，空串必须显式先判。
  if (String(raw ?? '').trim() === '' || !Number.isFinite(n)) return { value: 0, notice: '未填写数字，已按 0 秒保存（0 表示立即弹通知）' }
  const value = Math.max(0, Math.min(max, Math.round(n)))
  // 文案要与"0 表示关闭/不等待"的语义一致，不能只说"允许 2–60"（与 0 合法相矛盾）。
  const notice = n > max ? '0 表示关闭；最多 ' + max + ' 秒，已按 ' + max + ' 秒保存'
    : n < 0 ? '不能为负数，已按 0 秒保存' : ''
  return { value, notice }
}

// ── 安装自检横幅的"知道了"记忆（2026-11-30 P2）────────────────────────────
// key 定死（Host 永不读写，纯客户端）；值存报告的 testedAt token，新安装/重试产生新 token → 横幅再出现。
// localStorage 不可用时 fail-open（read 返回空 = 旧行为每次显示）。
const INSTALL_DISMISSED_KEY = 'dsh-notification.install-dismissed'
function installDismissToken(install) {
  if (!install || typeof install !== 'object') return ''
  // 2026-11-30 复核 N3：token 必须对**任何**安装报告都非空，否则「知道了」写入空串 = 横幅关不掉。
  // 逐个回退：testedAt（正常报告）→ pluginVersion（老报告/手写报告）→ 固定 'legacy'。
  const testedAt = install.testedAt
  if (testedAt !== undefined && testedAt !== null && String(testedAt) !== '') return String(testedAt)
  const version = install.pluginVersion
  if (version !== undefined && version !== null && String(version) !== '') return 'v:' + String(version)
  return 'legacy'
}
function readInstallDismissed() {
  try { return String(window.localStorage.getItem(INSTALL_DISMISSED_KEY) || '') } catch { return '' }
}
function writeInstallDismissed(token) {
  try {
    if (token) window.localStorage.setItem(INSTALL_DISMISSED_KEY, String(token))
    else window.localStorage.removeItem(INSTALL_DISMISSED_KEY)
  } catch { /* ignore */ }
}

// ── 时间输入归一化（US-3 P2：自绘时间输入，避免原生弹层在深色下白底）────────
// 接受 H:mm / HH:mm / Hmm / HHmm，返回 HH:mm；非法返回 ''。与 Host 的校验同口径
// （index.js: /^([01]?\d|2[0-3]):[0-5]\d$/），保证存进配置的一定是合法值。
function normalizeTimeInput(value) {
  const s = String(value ?? '').trim()
  if (!s) return ''
  // 冒号形式分钟可一位（9:5 → 09:05，体验官 P3）；紧凑形式分钟必须两位（930 → 09:30）
  const m = /^(?:(\d{1,2}):(\d{1,2})|(\d{1,2})(\d{2})?)$/.exec(s)
  if (!m) return ''
  const hh = Number(m[1] ?? m[3])
  const mm = Number(m[2] ?? m[4] ?? 0)
  if (!Number.isInteger(hh) || hh > 23 || mm > 59) return ''
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0')
}

// ── 会话免打扰列表过滤（2026-11-30 P2）─────────────────────────────────────
// 纯前端过滤：按工作区名或会话名匹配（大小写不敏感，中文直接 includes）。空查询返回原数组引用。
function filterMuteGroups(groups, query) {
  const list = Array.isArray(groups) ? groups : []
  const q = String(query || '').trim().toLowerCase()
  if (!q) return list
  const out = []
  for (const g of list) {
    if (!g) continue
    const wsHit = String(g.workspace || '').toLowerCase().includes(q)
    if (wsHit) { out.push(g); continue } // 工作区命中：保留整组，方便继续展开
    const sessions = (Array.isArray(g.sessions) ? g.sessions : [])
      .filter(s => s && String(s.title || '').toLowerCase().includes(q))
    if (sessions.length) out.push({ ...g, sessions })
  }
  return out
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
    // 死角审查 P2-3：窗口隐藏时跳过轮询（横幅看不见也没必要每 20s 打一次 /status，
    // 叠加 Host 侧慢探针缓存就是常开期间的周期耗电）；可见回来时由 visibility 监听立刻补一轮。
    if (typeof document !== 'undefined' && document.hidden) return
    try {
      const d = await getJson(STATUS_ROUTE, { headers: { accept: 'application/json' } })
      if (d && d.health) render(d.health)
    } catch { /* 一次网络失败不该弹任何东西 */ }
  }

  timer = setTimeout(() => { void poll() }, 2500) // 首屏稍等，别抢 DSH 自己的加载
  const interval = setInterval(() => { void poll() }, POLL_MS)
  const onFocus = () => { void poll() }
  const onVis = () => { if (!document.hidden) void poll() }
  try { window.addEventListener('focus', onFocus) } catch { /* ignore */ }
  try { document.addEventListener('visibilitychange', onVis) } catch { /* ignore */ }

  return () => {
    try { clearTimeout(timer) } catch { /* ignore */ }
    try { clearInterval(interval) } catch { /* ignore */ }
    try { window.removeEventListener('focus', onFocus) } catch { /* ignore */ }
    try { document.removeEventListener('visibilitychange', onVis) } catch { /* ignore */ }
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
  id: 'dsh-notification-focus',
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
      // 热重载时节点已存在也要更新内容（旧实现直接 return，改了 CSS 不生效）
      let style = document.getElementById(SETTINGS_CSS_ID)
      if (!style) {
        style = document.createElement('style')
        style.id = SETTINGS_CSS_ID
      }
      style.textContent = `
.dshnotify-wrap{display:flex;flex-direction:column;gap:12px;max-width:760px;color:var(--dsw-alias-label-primary,#0f1115);font-family:"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Hiragino Sans GB","Segoe UI",Arial,sans-serif;font-synthesis-weight:none}
/* 兼容旧 DSH 构建：0.2.2 起主题层已把 colorScheme 写到根元素，原生弹层自动深色；
   早期构建没写，这里在插件作用域内兜底（当前版本同值，无副作用）。
   0.5.12 起两处下拉已改自绘（.dshnotify-menu 全走主题 token），这条兜底只剩 time 等原生控件需要。 */
body[data-ds-dark-theme] .dshnotify-wrap{color-scheme:dark}
.dshnotify-sec{font-size:12px;line-height:18px;font-weight:400;letter-spacing:.02em;color:var(--dsw-alias-label-secondary,#61666b)}
.dshnotify-row{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1))}
.dshnotify-row:last-child{border-bottom:none}
.dshnotify-rowtitle{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-rowdesc{margin-top:4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#61666b)}
.dshnotify-select{display:inline-flex;align-items:center;justify-content:space-between;gap:12px;min-width:130px;height:34px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-3,#fff);font:inherit;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,#0f1115);cursor:pointer}
.dshnotify-select:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary,#4176e6)}
@media (hover:hover){.dshnotify-select:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}}
/* 自绘下拉（issue #1 第 ② 点：深色下原生 select 弹层白底/近白字）。触发器沿用 .dshnotify-select；
   弹层在组件内绝对定位渲染（不 portal），颜色全部走 DSH 主题 token，跟随主题切换。 */
.dshnotify-selectwrap{position:relative;display:inline-flex;flex-direction:column;min-width:130px;max-width:100%}
.dshnotify-selectwrap>.dshnotify-select{width:100%}
.dshnotify-select:disabled{opacity:.55;cursor:default}
.dshnotify-select:disabled:hover{background:var(--dsw-alias-bg-layer-3,#fff)}
.dshnotify-select-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
.dshnotify-select-arrow{flex:none;font-size:10px;line-height:1;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-menu{position:absolute;top:calc(100% + 6px);right:0;left:auto;z-index:60;min-width:100%;max-width:320px;max-height:340px;overflow:auto;display:flex;flex-direction:column;gap:2px;padding:6px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-3,#fff);box-shadow:var(--dsw-elevation-prominent,rgba(0,0,0,.2));color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-menu-up{top:auto;bottom:calc(100% + 6px)}
.dshnotify-option{display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;border:none;border-radius:8px;background:transparent;font:inherit;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,#0f1115);text-align:left;cursor:pointer}
.dshnotify-option:hover,.dshnotify-option-active{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}
.dshnotify-option-current{color:var(--dsw-alias-state-business-primary,#4176e6)}
.dshnotify-option-check{flex:none;width:12px;font-size:11px;line-height:1;color:var(--dsw-alias-state-business-primary,#4176e6)}
.dshnotify-option-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshnotify-save{height:34px;padding:0 16px;border:none;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-state-business-primary,#4176e6);color:var(--dsw-alias-label-primary-foreground,#fff);font:inherit;font-size:13px;font-weight:400;cursor:pointer}
.dshnotify-save:hover{filter:brightness(1.08)}
.dshnotify-save:disabled{opacity:.55;cursor:default}
.dshnotify-save:disabled:hover{filter:none}
.dshnotify-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#81858c)}
/* 2026-11-30 P2：保存反馈条提到 wrap 顶层（sticky top）。旧写法挂在 flex 行里，包含块只有行高，sticky 无效。 */
.dshnotify-savebar{position:sticky;top:0;z-index:6;display:flex;align-items:center;gap:8px;min-height:28px;padding:6px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,#fff);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#61666b);box-shadow:0 1px 0 var(--dsw-alias-border-l2,rgba(0,0,0,.06))}
/* 插件详情页内嵌表单挂在 bg-base 页面上（深色 #151517），保存条跟随该表面；全局设置页用上面的 bg-layer-2（深色 #2C2C2E）。两者都必须不透明，sticky 才能挡住滚动内容。 */
.dshnotify-savebar-base{background:var(--dsw-alias-bg-base,#fff)}
.dshnotify-savebar-error{color:var(--dsw-alias-state-error-primary,#c62828);background:rgba(198,40,40,.06)}
.dshnotify-inline-error{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#c62828)}
.dshnotify-inline-warn{font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-primary,#b26a00)}
.dshnotify-search{flex:1;min-width:0;height:32px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff);font:inherit;font-size:13px;color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-check{width:18px;height:18px;accent-color:var(--dsw-alias-state-business-primary,#4176e6);cursor:pointer}
.dshnotify-history{display:flex;flex-direction:column;gap:6px;max-height:220px;overflow:auto}
.dshnotify-hitem{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 10px;border-radius:6px;background:var(--dsw-alias-bg-skeleton,rgba(127,127,127,.08));font-size:12px}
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
.dshnotify-name-bubble{position:absolute;left:0;top:100%;margin-top:6px;z-index:5;max-width:280px;padding:6px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff);border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));box-shadow:var(--dsw-elevation-prominent,rgba(0,0,0,.2));font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#61666b)}
.dshnotify-name-btn{flex:none;padding:0 2px;border:none;background:none;color:var(--dsw-alias-state-business-primary,#4176e6);font:inherit;font-size:11px;line-height:18px;cursor:pointer;opacity:.85}
.dshnotify-name-btn:hover{opacity:1;text-decoration:underline}
.dshnotify-name-editor{display:flex;align-items:center;gap:8px;flex:1;min-width:0}
.dshnotify-name-editor input{flex:1;min-width:0;height:28px;padding:0 10px;font:inherit;font-size:14px;line-height:22px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-mini{flex:none;min-width:0;height:28px;padding:0 10px;font:inherit;font-size:12px;line-height:20px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115);cursor:pointer}
.dshnotify-mini-save{border:none;background:var(--dsw-alias-state-business-primary,#4176e6);color:var(--dsw-alias-label-primary-foreground,#fff)}
.dshnotify-name-count{font-size:11px;line-height:16px;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#81858c)}
`
      if (!style.isConnected) document.head.appendChild(style)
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

    // 🔴 用户点「保存」后才写回 DSH 的 session/title（双内核，2026-12-13 DSH 0.3 实测）：
    // - DSH ≤0.2.x：SessionReference.rename(title)（旧 API，返回 RemoteResult）；
    // - DSH 0.3+：reference 上已无 rename，改走 reference.binding.session.rename(title)
    //   （0.3 client Session 对象层公共方法，同样返回 RemoteResult<{ title, seq }>）；
    // - 两条路都失败/不存在时返回 null（UI 显示「保存失败，未修改 DSH 会话名」，绝不假装成功）。
    async function renameSessionTitle(sessionId, title) {
      let ref = null
      try {
        if (!viewCtx?.sessions?.retain || typeof title !== 'string' || !title.trim()) return null
        ref = viewCtx.sessions.retain(sessionId, { source: 'dsh-notification-rename' })
        let res = null
        if (typeof ref.rename === 'function') {
          res = await ref.rename(title)
          return res && res.ok && res.value ? res.value : null
        }
        const binding = await ref.ready
        const rename = binding && binding.session && binding.session.rename
        if (typeof rename !== 'function') return null
        res = await rename.call(binding.session, title)
        if (res && res.ok && res.value && typeof res.value.title === 'string') {
          return { title: res.value.title }
        }
        return null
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
        // 没有可见会话的工作区不渲染（避免「共 0 个对话」的空分组）
        if (sessions.length) groups.push({ key, workspace, sessions, containsCurrent: sessions.some(s => s.current) })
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
      // 不在源头截断：先交给搜索过滤，渲染时再限制显示条数并提示（US-2 P2）
      return groups
    }

    // 设置页组件（React.createElement，不用 JSX）
    // surface：保存条所在表面。两个入口不同 —— 全局设置 settings.section 在 DSH 设置面板 .panel
    // （深色 = --dsw-alias-bg-layer-2 #2C2C2E）上；插件详情 plugins.bundle.config 内嵌在页面
    // （深色 = --dsw-alias-bg-base #151517）上。保存条跟随入口表面，避免深色下出现偏亮横带。
    function SettingsView(props = {}) {
      const surface = props && props.surface === 'base' ? 'base' : 'panel'
      const [state, setState] = React.useState({ enabled: true, types: [], typesMode: 'all', sounds: {}, choices: [], idleEnabled: false, idleSeconds: 60, quietStart: '', quietEnd: '', graceSeconds: 6, alwaysNotify: false, clickEnabled: false, pauseButtons: false, approvalButtons: false, approveEnabled: false, ttsEnabled: false, ttsVoice: '', voices: [], customSounds: {}, historyEnabled: true, historyItems: [], mutedSessions: [], respectSystemDnd: false, muteExpanded: readMuteExpanded(), fullTitles: {}, renameDraft: null, renameNotice: null, loading: true, saved: false, saveError: '', autoStatus: '', selfCheck: null, inflight: {}, installDismissed: readInstallDismissed(), graceNotice: '', customSoundError: null, historyShown: 20, muteFilter: '', openSelect: null, selectActive: 0, previewNote: '', stickyNote: '', timeNotice: '', snoozeUntil: 0, settingsLoadFailure: null })
      // D2（2026-11-30 发版前复核）：请求生命周期按动作管理，不再共用一个 busy 槽位。
      // inflightRef 是同步镜像（setState 异步：同一 tick 连点也要被挡）；watchdogRef 每个 kind 一个，
      // 只清自己的计时器；完成/超时都走 finishInflight(kind) → withoutInflight(只删自己)。
      const inflightRef = React.useRef({})
      const watchdogRef = React.useRef({})
      const clearWatchdog = (kind) => {
        const t = watchdogRef.current[kind]
        if (t) { clearTimeout(t); delete watchdogRef.current[kind] }
      }
      const finishInflight = (kind, patch = {}) => {
        clearWatchdog(kind)
        inflightRef.current = withoutInflight(inflightRef.current, kind)
        setState(s => {
          const next = withoutInflight(s.inflight, kind)
          return { ...s, inflight: next, ...patch }
        })
      }
      const startInflight = (kind, timeoutMs, timeoutMsg) => {
        if (!canStartInflight(kind, inflightRef.current)) return false // 同 kind/互斥动作在飞 → 幂等拦下
        inflightRef.current = { ...inflightRef.current, [kind]: true }
        setState(s => ({ ...s, inflight: { ...(s.inflight || {}), [kind]: true } }))
        clearWatchdog(kind)
        watchdogRef.current[kind] = setTimeout(() => {
          delete watchdogRef.current[kind]
          if (inflightRef.current[kind]) finishInflight(kind, { saveError: timeoutMsg || '操作超时，请重试' })
        }, timeoutMs)
        return true
      }
      // 自动保存定时器不能捕获旧 render 的 state；ref 永远指向最新值
      // 🔴 必须是真正的 React.useRef：普通对象字面量每次 render 都重建，
      // GET 写入的 ready/baseline 根本到不了用户改设置的那一轮 render（自动保存永不触发）。
      const stateRef = React.useRef(state)
      stateRef.current = state
      const aliveFlag = React.useRef(true)
      const dirtyRef = React.useRef(false) // 用户在启动 GET 返回前已改过，则 GET 不得覆盖
      const noticeTimer = React.useRef(null)
      const feedbackTimer = React.useRef(null) // 保存成功反馈 2.5s 自动隐
      const graceNoticeTimer = React.useRef(null) // 审批秒数超界提示 2.5s 自动隐
      const timeNoticeTimer = React.useRef(null) // 静音时段非法输入提示 4s 自动隐
      const showTimeNotice = (raw) => {
        if (timeNoticeTimer.current) clearTimeout(timeNoticeTimer.current)
        setState(s => ({ ...s, timeNotice: '「' + raw + '」不是有效的时间，请填写 HH:mm（如 08:30）' }))
        timeNoticeTimer.current = setTimeout(() => {
          if (!aliveFlag.current) return
          setState(s => (s.timeNotice ? { ...s, timeNotice: '' } : s))
        }, 4000)
      }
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
        if (feedbackTimer.current) clearTimeout(feedbackTimer.current)
        if (graceNoticeTimer.current) clearTimeout(graceNoticeTimer.current)
        if (timeNoticeTimer.current) clearTimeout(timeNoticeTimer.current)
        for (const t of Object.values(watchdogRef.current)) { try { clearTimeout(t) } catch { /* ignore */ } }
        watchdogRef.current = {}
      }, [])
      // 2026-11-30 P2：保存成功的反馈 2.5 秒后自动隐；失败（saveError）常驻到下次成功。
      // 只清"当时那条"：期间出现新提示时不误清（比对字符串）。
      React.useEffect(() => {
        if (!state.autoStatus || state.saveError) return
        const armed = state.autoStatus
        if (feedbackTimer.current) clearTimeout(feedbackTimer.current)
        feedbackTimer.current = setTimeout(() => {
          if (!aliveFlag.current) return
          setState(s => (s.autoStatus === armed && !s.saveError ? { ...s, autoStatus: '' } : s))
        }, 2500)
        return () => { if (feedbackTimer.current) clearTimeout(feedbackTimer.current) }
      }, [state.autoStatus, state.saveError])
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
          .then(d => {
            if (!alive) return
            // Host 路由缺失（插件 Host 没加载 / DSH 接口不兼容）时不能永远停在「加载中…」
            if (!d) { setState(s => ({ ...s, loading: false, saveError: '设置接口不可用（Host 未加载或 DSH 接口不兼容），请完全重启 DSH 后重试' })); return }
            setState(s => {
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
            // B5 系统免打扰静音：Host 只回 boolean；字段缺失/旧 Host → 默认关（fail-open）
            respectSystemDnd: d.respectSystemDnd === true,
            // 🔔 免打扰列表随配置一起读回；合并式 setState 不能丢掉 voices/historyItems
            mutedSessions: Array.isArray(d.mutedSessions) ? d.mutedSessions : (Array.isArray(s.mutedSessions) ? s.mutedSessions : []),
            // B10：Host 最近一次读设置文件失败时会带可选字段 settingsLoadFailure → 显示常驻提示；
            // 字段缺失（正常读/已重建）时清掉旧提示。
            settingsLoadFailure: (d.settingsLoadFailure && typeof d.settingsLoadFailure.reason === 'string')
              ? { reason: d.settingsLoadFailure.reason, at: Number(d.settingsLoadFailure.at) || 0 } : null,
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
            })
          })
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
        // 临时静音可见性（死角审查 P3-7）：snooze 会随设置落盘、重启保留至到期，
        // 过去设置页只字不提，用户看到总开关开着却全程静默。挂载时读一次截止时间并显示。
        void fetch(SNOOZE_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => r.ok ? r.json() : null)
          .then(d => { if (alive && d && typeof d.snoozeUntil === 'number') setState(s => ({ ...s, snoozeUntil: d.snoozeUntil })) })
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
        respectSystemDnd: s.respectSystemDnd,
      })
      const configSignature = (s) => JSON.stringify(configFields(s))
      const baselineRef = React.useRef(null)
      const autoSaveRef = React.useRef({ ready: false, last: '', timer: null })
      const changedFields = () => {
        const now = configFields(stateRef.current)
        const base = baselineRef.current || {}
        const changed = {}
        for (const k of Object.keys(now)) {
          // sounds/customSounds 必须按子键增量发：整对象发会把另一个实例刚改的
          // 其它类别一起回滚（2026-12-11 体验官 P1：双表单同时挂载时整草稿互相覆盖）。
          if (k === 'sounds' || k === 'customSounds') {
            const leaf = {}
            const nv = now[k] || {}
            const bv = base[k] || {}
            for (const sub of Object.keys(nv)) {
              if (JSON.stringify(nv[sub]) !== JSON.stringify(bv[sub])) leaf[sub] = nv[sub]
            }
            // 基线里有、当前已删（customSounds 清空）→ 发空串让服务端删除该子键
            for (const sub of Object.keys(bv)) {
              if (!(sub in nv)) leaf[sub] = ''
            }
            if (Object.keys(leaf).length) changed[k] = leaf
            continue
          }
          // types/typesMode 必须按种类差量发（死角审查 2026-12-11 P2）：整组发会把另一实例
          // 刚关掉的种类用旧基线整组回滚（B 关「出错」会复活 A 关掉的「任务完成」）。
          if (k === 'types' || k === 'typesMode') {
            if (k === 'typesMode') continue // 与 types 成对，只在 types 上算一次
            const nowSel = typesSelection(now, ALL_KINDS)
            const baseSel = typesSelection(base, ALL_KINDS)
            const delta = {}
            for (const kind of ALL_KINDS) {
              const nv = nowSel.has(kind)
              if (nv !== baseSel.has(kind)) delta[kind] = nv
            }
            if (Object.keys(delta).length) changed.typesDelta = delta
            continue
          }
          // mutedSessions 按增删差量发（同上 P2）：整表发会把另一实例刚加的免打扰整表覆盖。
          if (k === 'mutedSessions') {
            const baseList = Array.isArray(base.mutedSessions) ? base.mutedSessions : []
            const nowList = Array.isArray(now.mutedSessions) ? now.mutedSessions : []
            const baseSet = new Set(baseList)
            const nowSet = new Set(nowList)
            const add = nowList.filter(id => !baseSet.has(id))
            const remove = baseList.filter(id => !nowSet.has(id))
            if (add.length) changed.mutedAdd = add
            if (remove.length) changed.mutedRemove = remove
            continue
          }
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
            // 只有真正落盘才推进基线：persisted=false 的字段必须下次重试，不能被当成已保存
            const persisted = !(d && d.persisted === false)
            if (persisted) {
              // 基线按同样的叶子粒度推进（sounds/customSounds 只并子键，不能整对象替换）
              const mergedBase = { ...(baselineRef.current || {}) }
              for (const ck of Object.keys(changed)) {
                if ((ck === 'sounds' || ck === 'customSounds') && changed[ck] && typeof changed[ck] === 'object') {
                  const leafMerged = { ...(mergedBase[ck] || {}) }
                  for (const sub of Object.keys(changed[ck])) {
                    if (changed[ck][sub] === '') delete leafMerged[sub] // 清空的子键别留在基线里
                    else leafMerged[sub] = changed[ck][sub]
                  }
                  mergedBase[ck] = leafMerged
                } else if (ck === 'typesDelta') {
                  // 基线按差量推进：只动 delta 里的种类，在途的后续编辑不提前进基线
                  const sel = typesSelection(mergedBase, ALL_KINDS)
                  for (const kind of Object.keys(changed.typesDelta)) {
                    if (changed.typesDelta[kind]) sel.add(kind); else sel.delete(kind)
                  }
                  if (sel.size === ALL_KINDS.length) { mergedBase.types = []; mergedBase.typesMode = 'all' }
                  else { mergedBase.types = ALL_KINDS.filter(kind => sel.has(kind)); mergedBase.typesMode = 'custom' }
                } else if (ck === 'mutedAdd' || ck === 'mutedRemove') {
                  const cur = new Set(Array.isArray(mergedBase.mutedSessions) ? mergedBase.mutedSessions : [])
                  if (ck === 'mutedRemove') for (const id of changed.mutedRemove) cur.delete(id)
                  if (ck === 'mutedAdd') for (const id of changed.mutedAdd) cur.add(id)
                  mergedBase.mutedSessions = [...cur].slice(0, 200)
                } else {
                  mergedBase[ck] = changed[ck]
                }
              }
              baselineRef.current = mergedBase
              autoSaveRef.current.last = configSignature(stateRef.current)
            }
            const warnText = (d && Array.isArray(d.warnings) && d.warnings.length) ? d.warnings.join('；') : ''
            if (!persisted) {
              setState(s => ({ ...s, saved: false, previewNote: warnText || s.previewNote, saveError: '设置没能写入磁盘（权限或空间不足），重启后可能丢失' }))
            } else {
              // types 和 typesMode 总是一起变，提示里只显示一次"提醒类型"
              const labels = [...new Set(keys.map(k => FIELD_LABELS[k] || k))]
              setState(s => ({ ...s, saved: true, saveError: '', stickyNote: '', previewNote: warnText || s.previewNote,
                // B10：保存成功 = 配置文件已重建，Host 不再返回 settingsLoadFailure → 提示随之消失
                settingsLoadFailure: (d && d.settingsLoadFailure && typeof d.settingsLoadFailure.reason === 'string')
                  ? { reason: d.settingsLoadFailure.reason, at: Number(d.settingsLoadFailure.at) || 0 } : null,
                autoStatus: '已保存 ' + labels.join('、') + ' @ ' + new Date().toLocaleTimeString() }))
            }
            // 🔴 审计 #5：空闲提醒的开关/阈值只在页面加载时读过一次，改了不生效（等于默认失效）。
            //    保存成功后广播一个本地事件，让焦点上报那半边立刻重读 config。
            try { window.dispatchEvent(new window.Event('dsh-notification:config-saved')) } catch { /* ignore */ }
            // 总开关切换后状态行必须立刻跟上：Host 健康文案按当前 enabled 实时计算，
            // 不重查就会出现「开关开着、状态行却说已关闭」的矛盾（2026-12-11 体验官 P2）。
            if (keys.includes('enabled')) {
              void fetch(STATUS_ROUTE, { headers: { accept: 'application/json' } })
                .then(r => r.ok ? r.json() : null)
                .then(d => { if (d) setState(s => ({ ...s, selfCheck: d })) })
                .catch(() => {})
            }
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
        // 死角审查 P2：只发相对本实例基线的差量子键。整对象发会把另一实例刚存的
        // 其它类别路径以旧值覆盖（服务端合并只跳过未出现的子键，抵消不掉整发）。
        const baseCs = (baselineRef.current && baselineRef.current.customSounds) || {}
        const delta = {}
        for (const sub of Object.keys(next || {})) if (next[sub] !== baseCs[sub]) delta[sub] = next[sub]
        for (const sub of Object.keys(baseCs)) if (!((next || {})[sub] !== undefined)) delta[sub] = ''
        if (!Object.keys(delta).length) return
        void fetch(CONFIG_ROUTE, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ customSounds: delta }),
        }).then(r => {
          if (!r.ok) throw new Error('HTTP ' + r.status)
          return r.json().catch(() => ({}))
        }).then(d => {
          const warnText = (d && Array.isArray(d.warnings) && d.warnings.length) ? d.warnings.join('；') : ''
          // 死角审查 P3：写盘失败不能当成功——不推进基线、不清错，自动保存/重试按钮还能补发
          if (d && d.persisted === false) {
            setState(s => ({ ...s, previewNote: warnText || s.previewNote, saveError: '自定义音效没能写入磁盘（权限或空间不足），重启后可能丢失' }))
            return
          }
          // 推进基线（按差量合并，空串删键）：下一次自动保存的 diff 以这里为起点
          try {
            const b = baselineRef.current || {}
            const cs = { ...(b.customSounds || {}) }
            for (const sub of Object.keys(delta)) { if (delta[sub] === '') delete cs[sub]; else cs[sub] = delta[sub] }
            baselineRef.current = { ...b, customSounds: cs }
          } catch { /* ignore */ }
          // B10：写盘成功 = 配置文件已重建，Host 不再返回 settingsLoadFailure → 提示随其他保存路径一起清掉
          setState(s => ({ ...s, saveError: '', previewNote: warnText || s.previewNote,
            settingsLoadFailure: (d && d.settingsLoadFailure && typeof d.settingsLoadFailure.reason === 'string')
              ? { reason: d.settingsLoadFailure.reason, at: Number(d.settingsLoadFailure.at) || 0 } : null }))
        }).catch(() => setState(s => ({ ...s, saveError: '自定义音效保存失败，请重试' })))
      }
      // 铃铛是即时开关：点一下就写盘，否则图标变了但通知照弹。
      // 死角审查 P2：只发相对基线的增删差量，整表发会覆盖另一实例刚加的免打扰。
      const saveMuted = (list) => {
        dirtyRef.current = true
        const baseList = (baselineRef.current && Array.isArray(baselineRef.current.mutedSessions)) ? baselineRef.current.mutedSessions : []
        const nextList = Array.isArray(list) ? list : []
        const baseSet = new Set(baseList)
        const nextSet = new Set(nextList)
        const add = nextList.filter(id => !baseSet.has(id))
        const remove = baseList.filter(id => !nextSet.has(id))
        if (!add.length && !remove.length) return
        const payload = {}
        if (add.length) payload.mutedAdd = add
        if (remove.length) payload.mutedRemove = remove
        void fetch(CONFIG_ROUTE, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(r => {
          if (!r.ok) throw new Error('HTTP ' + r.status)
          return r.json().catch(() => ({}))
        }).then(d => {
          // 写盘失败不推进基线、不清错：之后自动保存仍会按差量补发
          if (d && d.persisted === false) {
            setState(s => ({ ...s, saveError: '免打扰设置没能写入磁盘（权限或空间不足），重启后可能丢失' }))
            return
          }
          try {
            const b = baselineRef.current || {}
            const cur = new Set(Array.isArray(b.mutedSessions) ? b.mutedSessions : [])
            for (const id of remove) cur.delete(id)
            for (const id of add) cur.add(id)
            baselineRef.current = { ...b, mutedSessions: [...cur].slice(0, 200) }
          } catch { /* ignore */ }
          // B10：写盘成功时同样清掉设置文件读取失败提示（Host 已完成重建）
          setState(s => ({
            ...s,
            ...(s.saveError && s.saveError.indexOf('免打扰') >= 0 ? { saveError: '' } : {}),
            settingsLoadFailure: (d && d.settingsLoadFailure && typeof d.settingsLoadFailure.reason === 'string')
              ? { reason: d.settingsLoadFailure.reason, at: Number(d.settingsLoadFailure.at) || 0 } : null,
          }))
        }).catch(() => setState(s => ({ ...s, saveError: '免打扰设置保存失败，请重试' })))
      }
      // D4（2026-11-30 发版前复核）：历史列表原来只在挂载时拉一次，点「发送测试」成功写进了历史，
      // 界面却还显示"还没有通知记录。发生通知后会在这里看到…" —— 空态在骗人。测试成功后重拉一次。
      const refreshHistory = () => {
        void fetch(HISTORY_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => r.ok ? r.json() : null)
          .then(d => {
            if (!aliveFlag.current) return
            if (d && Array.isArray(d.items)) setState(s => ({ ...s, historyItems: d.items }))
          })
          .catch(() => {})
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
      // ── 自绘下拉（issue #1 第 ② 点：深色下原生 select 弹层白底 + 近白字）──────────────
      // Chromium/Electron 的原生 select 弹层是操作系统原生菜单，只跟 nativeTheme 走，
      // 页面 CSS / color-scheme 都改不动 → 唯一可靠修法是换成组件内自绘下拉。
      // 状态沿用 SettingsView 现有 state（openSelect / selectActive），不新增子组件或 hooks。
      const TTS_SELECT = 'tts'
      const chooseSound = (kind, sound) => {
        // 试听/静音选择给一行可见反馈（体验官 P3-3：以前选中后界面无任何变化）
        const note = sound === 'None' ? '已选「静音」：该类通知不发声' : '已试听：' + (SOUND_LABELS[sound] || sound)
        setState(s => ({ ...s, sounds: { ...s.sounds, [kind]: sound }, openSelect: null, saved: false, previewNote: note }))
        previewSound(sound) // 选中即试听，和原生下拉时的行为一致
      }
      const chooseVoice = (voice) => setState(s => ({ ...s, ttsVoice: voice, openSelect: null, saved: false, previewNote: '已保存播报音色：' + (voice || '系统默认') }))
      const commitSelect = (key, value) => { if (key === TTS_SELECT) chooseVoice(value); else chooseSound(key, value) }
      // 选项来自现有数据源：提示音 = state.choices + SOUND_LABELS；TTS = 系统默认 + state.voices
      const selectOptions = (key) => key === TTS_SELECT
        ? [{ value: '', label: '系统默认' }].concat(state.voices.map(v => ({ value: v, label: v })))
        : state.choices.map(c => ({ value: c, label: SOUND_LABELS[c] || c }))
      const selectValue = (key) => key === TTS_SELECT ? (state.ttsVoice || '') : (state.sounds[key] || 'Notification.IM')
      const selectActiveIndex = (key) => {
        const options = selectOptions(key)
        const i = options.findIndex(o => o.value === selectValue(key))
        return i < 0 ? 0 : i
      }
      // 菜单方向与高度：看窗口和最近滚动容器的可用空间（取较小一侧），避免被容器裁剪
      // （2026-12-11 体验官 P2：只看窗口时选项区底部附近仍向下开、被对话框吞掉；
      //  菜单还要装得下 9 项，高度不够就内部滚动）。空间不够上翻时向下开并限高。
      const menuMetrics = (el) => {
        try {
          const r = el.getBoundingClientRect()
          let below = window.innerHeight - r.bottom
          let above = r.top
          let anc = el.parentElement
          while (anc) {
            const cs = window.getComputedStyle(anc)
            if (/(auto|scroll)/.test(cs.overflowY || '')) {
              const ar = anc.getBoundingClientRect()
              below = Math.min(below, ar.bottom - r.bottom)
              above = Math.min(above, r.top - ar.top)
              break
            }
            anc = anc.parentElement
          }
          const flip = below < 320 && above > 320
          const avail = Math.floor(flip ? above : below) - 12
          return { flip, maxH: Math.max(180, Math.min(340, avail)) }
        } catch { return { flip: false, maxH: 340 } }
      }
      const openSelectMenu = (key, active, anchorEl) => {
        const m = anchorEl ? menuMetrics(anchorEl) : { flip: false, maxH: 340 }
        return setState(s => ({ ...s, openSelect: key, selectFlipUp: m.flip, selectMenuMaxH: m.maxH, selectActive: typeof active === 'number' ? active : selectActiveIndex(key) }))
      }
      const closeSelectMenu = () => setState(s => (s.openSelect === null ? s : { ...s, openSelect: null }))
      // 键盘：ArrowUp/Down 循环移动高亮、Home/End 到首尾、Enter/Space 选中、Escape 关闭（不冒泡给设置面板）
      const selectKeyDown = (e, key) => {
        const options = selectOptions(key)
        const count = options.length
        const open = state.openSelect === key
        const active = open ? Math.min(Math.max(Number(state.selectActive) || 0, 0), Math.max(count - 1, 0)) : selectActiveIndex(key)
        if (e.key === 'Escape') {
          if (open) { e.preventDefault(); e.stopPropagation(); closeSelectMenu() }
          return
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          if (!open) { openSelectMenu(key, e.key === 'ArrowUp' ? Math.max(count - 1, 0) : active, e.currentTarget); return }
          const delta = e.key === 'ArrowDown' ? 1 : -1
          setState(s => ({ ...s, selectActive: (active + delta + count) % count }))
          return
        }
        if (e.key === 'Home' || e.key === 'End') {
          if (!open) return
          e.preventDefault()
          setState(s => ({ ...s, selectActive: e.key === 'Home' ? 0 : Math.max(count - 1, 0) }))
          return
        }
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault()
          if (!open) { openSelectMenu(key, active, e.currentTarget); return }
          const option = options[active]
          if (option) commitSelect(key, option.value)
          return
        }
        if (e.key === 'Tab' && open) closeSelectMenu()
      }
      // 时间输入（US-3 P2）：原生 input[type=time] 的弹层在深色下不可控，改成文本输入 HH:mm。
      // 非受控：输入过程不写 state（避免半截值被自动保存成空），失焦/回车才归一化提交；
      // 非法值回退到原值，不静默清空设置。
      const timeInput = (label, value, onCommit, onInvalid) => h('input', {
        type: 'text', inputMode: 'numeric', className: 'dshnotify-select', 'aria-label': label,
        placeholder: 'HH:mm', maxLength: 5, defaultValue: value, key: 'time-' + label + '-' + value,
        onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur() },
        onBlur: (e) => {
          const raw = String(e.currentTarget.value || '').trim()
          if (!raw) { onCommit(''); return }
          const v = normalizeTimeInput(raw)
          if (!v) {
            e.currentTarget.value = value
            // 非法输入不再静默还原：行内提示（体验官 P3-2）
            if (onInvalid) onInvalid(raw)
            return
          }
          e.currentTarget.value = v
          onCommit(v)
        },
      })
      // 触发器 + 弹层渲染在同一 wrap 里；点外部/失焦关闭（选项 mousedown 阻止默认，避免点选项时焦点先丢）
      const selectControl = (key, opts = {}) => {
        const disabled = opts.disabled === true
        const open = state.openSelect === key && !disabled
        const options = selectOptions(key)
        const value = selectValue(key)
        const hit = options.find(o => o.value === value)
        const listId = 'dshnotify-list-' + key
        return h('div', {
          className: 'dshnotify-selectwrap',
          onBlur: (e) => {
            if (!open) return
            const next = e.relatedTarget
            if (next && e.currentTarget.contains(next)) return
            closeSelectMenu()
          },
        },
          h('button', {
            type: 'button',
            className: 'dshnotify-select',
            'aria-haspopup': 'listbox',
            'aria-expanded': open ? 'true' : 'false',
            'aria-controls': open ? listId : undefined,
            'aria-activedescendant': open ? listId + '-' + state.selectActive : undefined,
            'aria-label': opts.label || '选择',
            disabled,
            style: disabled ? { opacity: 0.55, cursor: 'default' } : undefined,
            onClick: (e) => {
              if (disabled) return
              const m = menuMetrics(e.currentTarget)
              setState(s => s.openSelect === key
                ? { ...s, openSelect: null }
                : { ...s, openSelect: key, selectFlipUp: m.flip, selectMenuMaxH: m.maxH, selectActive: selectActiveIndex(key) })
            },
            onKeyDown: (e) => selectKeyDown(e, key),
          },
            h('span', { className: 'dshnotify-select-label' }, hit ? hit.label : value),
            h('span', { className: 'dshnotify-select-arrow', 'aria-hidden': 'true' }, '▾')),
          open && h('div', {
            className: 'dshnotify-menu' + (state.selectFlipUp ? ' dshnotify-menu-up' : ''),
            role: 'listbox',
            id: listId,
            'aria-label': opts.label || '选择',
            style: state.selectMenuMaxH ? { maxHeight: state.selectMenuMaxH + 'px' } : undefined,
          },
            ...options.map((o, i) => h('button', {
              type: 'button',
              role: 'option',
              key: o.value || 'none',
              id: listId + '-' + i,
              'aria-selected': o.value === value ? 'true' : 'false',
              tabIndex: -1,
              title: o.label,
              className: 'dshnotify-option' + (i === state.selectActive ? ' dshnotify-option-active' : '') +
                (o.value === value ? ' dshnotify-option-current' : ''),
              onMouseDown: (e) => e.preventDefault(),
              onClick: () => { if (!disabled) commitSelect(key, o.value) },
            },
              h('span', { className: 'dshnotify-option-check', 'aria-hidden': 'true' }, o.value === value ? '✓' : ''),
              h('span', { className: 'dshnotify-option-label' }, o.label)))),
        )
      }
      const Switch = P && P.Switch
      // label 用作无障碍名称（屏幕阅读器读得出是哪个开关）；空值保持旧行为
      const toggleSwitch = (checked, onChange, label) => Switch
        ? h(Switch, { checked, label: label || '', onChange })
        : h('input', { type: 'checkbox', className: 'dshnotify-check', checked, onChange, 'aria-label': label || undefined })
      // 2026-11-30 P2：安装自检横幅按报告 token 记忆（localStorage）。新报告（新 testedAt）→ token 变 → 再显示。
      const installToken = installDismissToken(state.selfCheck && state.selfCheck.install)
      const showInstall = Boolean(state.enabled && state.selfCheck && state.selfCheck.install &&
        (installToken ? state.installDismissed !== installToken : true))
      return h('div', { className: 'dshnotify-wrap' },
        // 2026-11-30 P2：保存反馈条搬到 wrap 顶层 sticky（旧位置在 flex 行里，sticky 无包含块高度 = 实际不粘）。
        // 三态：失败红字常驻 → 成功灰字 2.5s 自动回默认 → 默认"设置改动会自动保存"。
        h('div', {
          className: 'dshnotify-savebar' + (surface === 'base' ? ' dshnotify-savebar-base' : '') +
            (state.saveError ? ' dshnotify-savebar-error' : ''),
          role: 'status',
        }, state.saveError || state.stickyNote || state.autoStatus || '设置改动会自动保存',
          // 保存失败给个明确出路（死角审查 P3）：不自动循环重试，只让用户点一次按当前差量重发
          state.saveError && (state.saveError.includes('保存失败') || state.saveError.includes('没能写入磁盘'))
            ? h('button', { type: 'button', className: 'dshnotify-savebar-retry', style: { marginLeft: '8px' }, onClick: () => save() }, '重试保存')
            : null),
        // B10：设置文件损坏/无法读取 → 常驻提示（两处设置入口共用本渲染，都能看到）。
        // 只在 Host 真的回报最近一次 load 失败时出现；保存成功后 Host 不再返回该字段，提示自动消失。
        state.settingsLoadFailure && h('div', {
          className: 'dshnotify-row', role: 'status',
          style: { background: 'rgba(255,180,0,0.12)', borderRadius: 8, padding: '8px 10px' },
        },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle', style: { color: 'var(--dsw-alias-state-warn-label,#b8860b)' } }, '设置文件读取失败'),
            h('div', { className: 'dshnotify-rowdesc' }, '设置文件损坏或无法读取，已按默认值加载；保存会重建配置文件'))),
        // 总开关（一句说明，克制）
        h('div', { className: 'dshnotify-row' },
          h('div', { className: 'dshnotify-rowtitle' }, '启用通知提醒'),
          toggleSwitch(state.enabled, () => setState(s => ({ ...s, enabled: !s.enabled, saved: false })), '启用通知提醒')),
        !state.enabled && h('div', { className: 'dshnotify-note', style: { color: 'var(--dsw-alias-state-warn-primary,#b26a00)' } }, '通知已关闭'),
        // 自检入口：新用户装完不用等真实任务，点一下就能确认通知链路是否通
        // 安装自检报告（装的时候已经自动配好什么，只显示一次）
        // 安装自检报告：只要报告存在且（通过 或 真做过改动）就显示。
        // 🔴 不能只用 install.ok 门控：首启那条验证通知失败时 ok=false，
        // 于是"已自动打开系统通知总开关"这句披露永远不会出现 —— 那就成了静默改用户设置。
        showInstall &&
          h('div', { className: 'dshnotify-row', style: { background: state.selfCheck.install.ok ? 'rgba(26,127,55,0.08)' : 'rgba(255,180,0,0.10)', borderRadius: 8, padding: '8px 10px' } },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle', style: { color: state.selfCheck.install.ok ? 'var(--dsw-alias-state-success-primary,#1a7f37)' : 'var(--dsw-alias-state-warn-label,#b8860b)' } },
                state.selfCheck.install.ok ? '✅ 安装自检已完成' : '⚠️ 安装自检没通过，但下面这些已经动过了'),
              h('div', { className: 'dshnotify-rowdesc' }, installSummary(state.selfCheck.install))),
            h('button', {
              type: 'button', className: 'dshnotify-save',
              onClick: () => {
                // 记住这条报告的 token；重开设置/重启 DSH 不再重复出现（新报告才会再弹）
                writeInstallDismissed(installToken)
                setState(s => ({ ...s, installDismissed: installToken }))
              },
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
                type: 'button', className: 'dshnotify-save', disabled: ctlDisabled('open-settings', state.inflight),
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
              const label = controlLabel('primary', busyMarker('primary', state.inflight), primary)
              const onClick = () => {
                if (primary.kind === 'check') {
                  // D2：同 kind 已在飞 / test 在飞时直接拦下（幂等），不会并发发两条请求
                  if (!startInflight('primary', 90000, '操作超时，请重试')) return
                  void fetch(STATUS_ROUTE, { headers: { accept: 'application/json' } })
                    .then(r => r.ok ? r.json() : null)
                    .then(d => finishInflight('primary', { selfCheck: d || stateRef.current.selfCheck, autoStatus: '已重新检查' }))
                    .catch(() => finishInflight('primary', { saveError: '自检失败' }))
                  return
                }
                if (primary.kind === 'test') {
                  if (!startInflight('primary', 90000, '操作超时，请重试')) return
                  void fetch(TEST_ROUTE, { method: 'POST' })
                    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() })
                    .then(d => {
                      finishInflight('primary', {
                        saveError: '',
                        selfCheck: (d && d.check) || stateRef.current.selfCheck,
                        autoStatus: '测试通知：' + ((d && d.note) || (d && d.delivered ? '已发送' : '没有发出')),
                      })
                      // D4：测试通知会写历史；重拉一次，避免空态"发生通知后会看到"继续骗人
                      refreshHistory()
                    })
                    .catch(() => finishInflight('primary', { saveError: '测试通知发送失败' }))
                  return
                }
                // repair/global 路径给 60s 看门狗（后端挂住时界面不能永远停在「修复中…」）；
                // 其它请求各有自己的看门狗，互不覆盖/互不清理（D2）。
                if (!startInflight('primary', 60000, '自检超时，请完全退出 DSH 后重试')) return
                void fetch(REPAIR_ROUTE, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ mode: primary.kind === 'global' ? 'global' : '' }),
                })
                  .then(r => r.ok ? r.json() : null)
                  .then(d => finishInflight('primary', { selfCheck: d || stateRef.current.selfCheck, autoStatus: '已重新检查' }))
                  .catch(() => finishInflight('primary', { saveError: '自检失败' }))
              }
              return h('button', { type: 'button', className: 'dshnotify-save', disabled: ctlDisabled('primary', state.inflight), onClick }, label)
            })(),
            h('button', {
              type: 'button', className: 'dshnotify-save',
              disabled: ctlDisabled('export', state.inflight),
              onClick: () => {
                if (!startInflight('export', 30000, '导出诊断超时，请重试')) return
                void fetch(EXPORT_ROUTE, { method: 'POST' })
                  .then(r => r.ok ? r.json() : null)
                  .then(d => {
                    const text = (d && d.text) || ''
                    const copied = text ? copyText(text) : false
                    finishInflight('export', {
                      saveError: '',
                      autoStatus: copied ? '诊断已复制到剪贴板，直接粘给作者即可' : '诊断已生成（复制失败，请到 %TEMP% 找 dsh-notification-delivery.log）',
                      // 常驻不自动隐（2.5s 一闪太易错过，体验官 P3-4）；下次任意保存成功再切换
                      stickyNote: copied ? '诊断已复制到剪贴板，直接粘给作者即可' : '',
                    })
                  })
                  .catch(() => finishInflight('export', { saveError: '导出诊断失败' }))
              },
            }, controlLabel('export', busyMarker('export', state.inflight))),
            h('button', {
              type: 'button', className: 'dshnotify-save',
              disabled: ctlDisabled('report', state.inflight),
              onClick: () => {
                if (!startInflight('report', 90000, '操作超时，请重试')) return
                void fetch(REPORT_PATH, { method: 'POST' })
                  .then(r => r.ok ? r.json() : null)
                  .then(d => {
                    if (d && d.url) { try { window.open(d.url, '_blank', 'noopener') } catch { /* ignore */ } }
                    finishInflight('report', { autoStatus: d && d.url ? '已打开 GitHub 新建 issue（内容已预填，确认后提交即可）' : '生成报告链接失败' })
                  })
                  .catch(() => finishInflight('report', { saveError: '生成报告链接失败' }))
              },
            }, controlLabel('report', busyMarker('report', state.inflight))))),
        // 测试入口：发一条示例提醒，并把真实结果（成功 / 失败原因）回显出来
        state.enabled && h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '示例提醒'),
            h('div', { className: 'dshnotify-rowdesc' }, '立刻弹一条示例提醒，只用于确认通知链路；测试通知会绕过静音时段')),
          h('button', {
            type: 'button', className: 'dshnotify-save', disabled: ctlDisabled('test', state.inflight),
            onClick: () => {
              if (!startInflight('test', 90000, '操作超时，请重试')) return
              void fetch(TEST_ROUTE, { method: 'POST' })
                .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() })
                .then(d => {
                  const note = d && d.note ? d.note : (d && d.delivered ? '已发送' : '没有发出')
                  finishInflight('test', {
                    saveError: '',
                    selfCheck: (d && d.check) || stateRef.current.selfCheck,
                    autoStatus: '测试通知：' + note + ' @ ' + new Date().toLocaleTimeString(),
                  })
                  // D4：/test 写入了历史 → 重拉，空态立即变成真实记录
                  refreshHistory()
                })
                .catch(() => finishInflight('test', { saveError: '测试通知发送失败' }))
            },
          }, controlLabel('test', busyMarker('test', state.inflight)))),
        // 类型 + 提示音合并成紧凑表格：一行 = 类型名 / 开关 / 提示音下拉（无重复说明文）
        state.enabled && h('div', { className: 'dshnotify-sec' }, '提醒类型与提示音'),
        state.enabled && h('div', { className: 'dshnotify-note' }, '四类都关 = 这四类都不提醒（不会退化成「全开」）；要连空闲提醒等一起关，请用上面的总开关'),
        ...(state.enabled ? ALL_KINDS.map(k => h('div', { className: 'dshnotify-row', key: k },
          h('div', { className: 'dshnotify-rowtitle' }, KIND_LABELS[k] || k),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 12 } },
            selectControl(k, { label: KIND_LABELS[k] || k }),
            toggleSwitch(typesSelection(state, ALL_KINDS).has(k), () => toggle(k), KIND_LABELS[k] || k)))) : []),
        // 静音时段 / 审批等待 / 在场也提醒：原来是环境变量，普通用户根本用不了，现在直接可配。
        h('div', { className: 'dshnotify-sec' }, '提醒时机'),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '静音时段'),
            h('div', { className: 'dshnotify-rowdesc' }, '两边都填才生效（HH:mm，如 08:30），留空表示不静音；起止填成同一个时间等于不静音；这段时间内不通知，结束后不补发'),
            state.timeNotice ? h('div', { className: 'dshnotify-inline-warn', role: 'status' }, state.timeNotice) : null),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            timeInput('静音开始时间', state.quietStart, (v) => setState(s => ({ ...s, quietStart: v, saved: false })), showTimeNotice),
            h('span', { className: 'dshnotify-note' }, '至'),
            timeInput('静音结束时间', state.quietEnd, (v) => setState(s => ({ ...s, quietEnd: v, saved: false })), showTimeNotice))),
        // 临时静音生效行：只有截止时间在未来才显示，解释"总开关开着却不响"的落差
        state.snoozeUntil && state.snoozeUntil > Date.now()
          ? h('div', { className: 'dshnotify-row' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' }, '临时静音生效中'),
              h('div', { className: 'dshnotify-rowdesc' }, '已静默至 ' + new Date(state.snoozeUntil).toLocaleTimeString() + '；重启后仍有效，到期自动结束')))
          : null,
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '审批等待（秒）'),
            h('div', { className: 'dshnotify-rowdesc' }, '请求审批后等几秒；0–60 秒，0 表示立即弹；期间你已处理就不弹通知')),
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' } },
            h('input', {
              type: 'number', min: 0, max: 60, className: 'dshnotify-select', 'aria-label': '审批等待（秒）', value: state.graceSeconds,
              onChange: (e) => {
                // 2026-11-30 P2：上限 60 是有意设计（Host 0..60000ms + 120s 令牌），不放宽；
                // 但超界不能静默改值 —— 行内提示"已按 60 秒保存"，2.5s 后自动隐。
                const r = clampGrace(e.target.value, 60)
                setState(s => ({ ...s, graceSeconds: r.value, graceNotice: r.notice, saved: false }))
                if (graceNoticeTimer.current) clearTimeout(graceNoticeTimer.current)
                if (r.notice) {
                  graceNoticeTimer.current = setTimeout(() => {
                    if (!aliveFlag.current) return
                    setState(s => (s.graceNotice === r.notice ? { ...s, graceNotice: '' } : s))
                  }, 2500)
                }
              },
            }),
            state.graceNotice ? h('div', { className: 'dshnotify-inline-warn', role: 'status' }, state.graceNotice) : null)),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '在场也提醒'),
            h('div', { className: 'dshnotify-rowdesc' }, '你正看着会话时也弹系统通知；静音时段仍优先')),
          toggleSwitch(state.alwaysNotify, () => setState(s => ({ ...s, alwaysNotify: !s.alwaysNotify, saved: false })), '在场也提醒')),
        // 空闲提醒：独立开关 + 等待秒数（每轮结束后最多提醒一次，用户活动只推迟计时）
        h('div', { className: 'dshnotify-sec' }, '空闲提醒'),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '启用空闲提醒'),
            h('div', { className: 'dshnotify-rowdesc' }, '一轮结束后一直没回来时提醒一次')),
          toggleSwitch(state.idleEnabled, () => setState(s => ({ ...s, idleEnabled: !s.idleEnabled, saved: false })), '启用空闲提醒')),
        ...(state.idleEnabled ? [h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '等待时间（秒）'),
            h('div', { className: 'dshnotify-rowdesc' }, '1–86400 秒（最长一天），超出自动限制')),
          h('input', {
            type: 'number', min: 1, max: 86400, className: 'dshnotify-select', 'aria-label': '空闲提醒等待时间（秒）',
            value: state.idleSeconds,
            onChange: (e) => setState(s => ({ ...s, idleSeconds: Math.max(1, Math.min(86400, Number(e.target.value) || 1)), saved: false })),
          }))] : []),
        // 🔔 按会话免打扰：只做在设置页，不给 toast 加任何按钮
        // （用户明确反对全局药丸控件和 toast 按钮太多）。
        h('div', { className: 'dshnotify-sec' }, '🔔 会话免打扰'),
        h('div', { className: 'dshnotify-note' }, '免打扰的会话不弹系统通知、不写历史、不播音效；应用内审批卡片不受影响'),
        h('div', { className: 'dshnotify-risk' }, '点「✎ 命名」可编辑当前会话名，点保存才会写回 DSH（最长 80 字节，约 26 个汉字）；这会覆盖原名字、DSH 不再自动改名，且无法撤销。不点不会改任何数据。'),
        // 2026-11-30 P2：工作区多时列表很长 —— 纯前端过滤 + 一键全部收起（默认折叠语义不变）。
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 } },
          h('input', {
            type: 'search', className: 'dshnotify-search', placeholder: '搜索工作区或会话名…',
            'aria-label': '搜索工作区或会话名',
            value: state.muteFilter || '',
            onChange: (e) => setState(s => ({ ...s, muteFilter: e.target.value })),
          }),
          h('button', {
            type: 'button', className: 'dshnotify-mini',
            onClick: () => { writeMuteExpanded({}); setState(s => ({ ...s, muteExpanded: {} })) },
          }, '全部收起')),
        ...(() => {
          const groups = filterMuteGroups(listMuteSessions(), state.muteFilter)
          if (groups.length === 0) {
            // 过滤无命中 vs 本来就没有会话：提示不同，避免用户以为功能坏了
            if (String(state.muteFilter || '').trim()) {
              return [h('div', { className: 'dshnotify-row' },
                h('div', { className: 'dshnotify-note' }, '没有匹配的工作区或会话；清空搜索框可看全部'))]
            }
            return [h('div', { className: 'dshnotify-row' },
              h('div', { className: 'dshnotify-note' }, '暂未获取到会话'))]
          }
          const rows = []
          for (const g of groups.slice(0, 30)) {
            // 工作区标题只显示目录名（用户选择），不显示完整路径；默认折叠，点击展开。
            const expanded = !!(state.muteExpanded && state.muteExpanded[g.key])
            rows.push(h('div', {
              className: 'dshnotify-wsgroup' + (expanded ? ' dshnotify-wsgroup-open' : ''), key: 'ws-' + g.key,
              role: 'button', tabIndex: 0,
              onClick: () => toggleGroup(g, expanded),
              // 键盘可达：Enter/空格与点击等价（C1-3）
              onKeyDown: (e) => {
                if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return
                e.preventDefault()
                toggleGroup(g, expanded)
              },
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
                          type: 'text', value: draft.value, 'aria-label': '会话名称',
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
          if (groups.length > 30) {
            rows.push(h('div', { className: 'dshnotify-row', key: 'mute-truncated' },
              h('div', { className: 'dshnotify-note' }, '工作区太多，仅显示前 30 个；用上面的搜索框可找到其余工作区/会话')))
          }
          return rows
        })(),
        // 实验功能：默认关。措辞克制，不承诺未真机验证的行为。
        h('div', { className: 'dshnotify-sec' }, '其他'),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '点通知回到 DSH'),
            h('div', { className: 'dshnotify-rowdesc' }, '点击通知正文时把 DSH 窗口放到前面')),
          toggleSwitch(state.clickEnabled, () => setState(s => ({ ...s, clickEnabled: !s.clickEnabled, saved: false })), '点通知回到 DSH')),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '审批通知显示操作按钮'),
            h('div', { className: 'dshnotify-rowdesc' }, '开启后显示「拒绝 / 去 DSH 确认」；默认不含批准按钮')),
          toggleSwitch(state.approvalButtons, () => setState(s => ({ ...s, approvalButtons: !s.approvalButtons, saved: false })), '审批通知显示操作按钮')),
        // 🔴 高级选项：批准默认关闭，单独开关；小字风险须知常驻这一栏。
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '允许通知内「批准一次」（高级）'),
            h('div', { className: 'dshnotify-rowdesc' }, '默认关闭；开启后，能看到实际命令的通知才会出现批准按钮'),
            h('div', { className: 'dshnotify-risk' }, '风险须知：批准令牌保存在系统通知记录中，同一账号下的其他程序可能读取并伪造点击；仅在你信任本机环境时开启。')),
          toggleSwitch(state.approveEnabled, () => setState(s => ({ ...s, approveEnabled: !s.approveEnabled, saved: false })), '允许通知内批准一次')),
        // 缺口 6：语音播报 + 本地自定义音效（都不改系统通知的声音标识，失败静默降级）
        h('div', { className: 'dshnotify-sec' }, '语音与自定义音'),
        h('div', { className: 'dshnotify-note' }, '注意：上面下拉里的「循环来电2」「循环闹钟2」等是内置系统音效；要用自己的音频文件，请在下面对应类型的「本地音频文件」框里填完整路径。同时开启语音播报与自定义音时，只播放语音播报，自定义音被忽略（避免两种声音叠在一起）'),
        state.previewNote ? h('div', { className: 'dshnotify-note', role: 'status' }, state.previewNote) : null,
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '语音播报'),
            h('div', { className: 'dshnotify-rowdesc' }, '通知时用中文读出摘要；开启后系统提示音不重复播放')),
          toggleSwitch(state.ttsEnabled, () => setState(s => ({ ...s, ttsEnabled: !s.ttsEnabled, saved: false })), '语音播报')),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '朗读语音'),
            h('div', { className: 'dshnotify-rowdesc' }, '留空使用系统默认中文语音')),
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' } },
            selectControl(TTS_SELECT, {
              // 候选 U12：语音播报关闭时此项不生效 → 置灰禁用，并说明原因（不要给一个点了没效果的下拉）
              disabled: !state.ttsEnabled,
              label: '朗读语音',
            }),
            !state.ttsEnabled ? h('div', { className: 'dshnotify-note' }, '先开启「语音播报」，这里的选择才会生效') : null)),
        // B5 系统免打扰：只静音插件自播的语音/自定义音，toast 与审批通知不受影响；
        // 读取系统状态失败时 Host 返回 unknown → 这里照常发声（fail-open）。
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '系统免打扰时静音语音/自定义提示音'),
            h('div', { className: 'dshnotify-rowdesc' }, '仅影响语音播报与自定义音，不影响通知本身；读取失败时不静音')),
          toggleSwitch(state.respectSystemDnd, () => setState(s => ({ ...s, respectSystemDnd: !s.respectSystemDnd, saved: false })), '系统免打扰时静音语音/自定义提示音')),
        ...(state.enabled ? ALL_KINDS.map(k => h('div', { className: 'dshnotify-row', key: 'custom-' + k },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, KIND_LABELS[k] + '·本地音频文件'),
            h('div', { className: 'dshnotify-rowdesc' }, '填自己的 .wav/.mp3 完整路径（可含中文），例如 C:\\音效\\提示.wav；留空则用上面下拉里的内置音效，失焦即保存；开启语音播报时此项不生效')),
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: '1 1 auto' } },
            h('input', {
              type: 'text', className: 'dshnotify-select', placeholder: '留空=系统音', 'aria-label': (KIND_LABELS[k] || k) + '本地音频文件路径',
              style: { width: '100%', minWidth: 0, boxSizing: 'border-box' },
              value: state.customSounds[k] || '',
              onChange: (e) => {
                const v = e.target.value
                setState(s => ({
                  ...s,
                  customSounds: { ...s.customSounds, [k]: v },
                  // 2026-11-30 P2：非法路径错误只挂在这一行输入框下面（就近红字），不污染全局反馈条
                  customSoundError: null,
                  saved: false,
                }))
              },
              onBlur: (e) => {
                const v = e.target.value
                if (!v) {
                  const next = { ...state.customSounds }; delete next[k]
                  setState(s => ({ ...s, customSounds: next, customSoundError: null }))
                  saveCustomSounds(next)
                  return
                }
                if (!validAudioPath(v)) {
                  setState(s => ({ ...s, customSoundError: { kind: k, msg: '路径无效：需为本地绝对路径且以 .wav/.mp3/.m4a/.wma/.aac/.flac 结尾' } }))
                  return
                }
                const next = { ...state.customSounds, [k]: v }
                setState(s => ({ ...s, customSoundError: null }))
                saveCustomSounds(next)
              },
            }),
            state.customSoundError && state.customSoundError.kind === k
              ? h('div', { className: 'dshnotify-inline-error', role: 'alert' }, state.customSoundError.msg)
              : null))) : []),
        // 缺口 4：通知历史（只存固定模板结果，不存原文；仅本机可见）
        h('div', { className: 'dshnotify-sec' }, '通知历史'),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, '记录通知'),
            h('div', { className: 'dshnotify-rowdesc' }, '只记录提醒摘要，不记录会话正文；最多保留 200 条 / 7 天')),
          toggleSwitch(state.historyEnabled, () => setState(s => ({ ...s, historyEnabled: !s.historyEnabled, saved: false })), '记录通知')),
        // 2026-11-30 P2：明示"这里只显示最近 20 条"（后端返回 ≤200 条，前端分页展示），空列表给空态。
        h('div', { className: 'dshnotify-note' }, '这里显示最近 ' + Math.min(state.historyShown || 20, state.historyItems.length) + ' 条（共 ' + state.historyItems.length + ' 条），最多保留 200 条 / 7 天' +
          (state.historyItems.length > (state.historyShown || 20) ? '；点「显示更多」可看更早的记录' : '')),
        state.historyItems.length === 0
          ? h('div', { className: 'dshnotify-note', style: { padding: '8px 0' } }, '还没有通知记录。发生通知后会在这里看到最近 20 条；本机最多保留 200 条、7 天。')
          : h('div', { className: 'dshnotify-history' },
            ...state.historyItems.slice(0, state.historyShown || 20).map((it, i) => {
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
        state.historyItems.length > (state.historyShown || 20)
          ? h('div', { style: { display: 'flex', justifyContent: 'flex-end' } },
            h('button', {
              type: 'button', className: 'dshnotify-mini',
              onClick: () => setState(s => ({ ...s, historyShown: (s.historyShown || 20) + 20 })),
            }, '显示更多（还有 ' + (state.historyItems.length - (state.historyShown || 20)) + ' 条）'))
          : null,
        // 保存反馈条已提到页面顶部（sticky），这里只保留"清空历史"按钮。
        h('div', { className: 'dshnotify-row' },
          h('div', { style: { display: 'flex', gap: 8, marginLeft: 'auto' } },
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
    const SafeSettingsView = (props = {}) => {
      try {
        return SettingsView(props)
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
          React.createElement('div', { className: 'dshnotify-note', style: { color: 'var(--dsw-alias-state-warn-label,#b26a00)' } }, msg))
      }
    }

    // 两个注册点的包装组件：把入口表面类型透传给设置页（slot 传入的 props 原样转发，不丢）。
    const SettingsViewForPanel = (props) => React.createElement(SafeSettingsView, { ...(props || {}), surface: 'panel' })
    const SettingsViewForBundle = (props) => React.createElement(SafeSettingsView, { ...(props || {}), surface: 'base' })

    return {
      // inject 必须用数组形式：DSH 0.2.2-rc.5 的 ModuleLoader 只认数组；对象形式
      // {required, optional} 会被当成未知依赖名，整个 client 永久 pending（组件行显示
      // 「等待依赖」、设置页两处入口都不注册）。2026-12-11 真机复验实测回退（US-3 P1 的
      // 可选注入诉求在客户 loader 上不可行；本机 DSH 的 sessions/slots 服务存在）。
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
          // ① 当前会话：恰好一个 mainView 命中才算"确定在看它"；0 个/多个命中都返回未知
          // → fail-open（不抑制）。多命中只写节流诊断，不猜、不刷屏（60s 一条）。
          let lastMultiMatchDiagAt = 0
          let lastMultiMatchCount = -1
          function noteMultiMatch(n) {
            const now = Date.now()
            if (n === lastMultiMatchCount && now - lastMultiMatchDiagAt < 60000) return
            lastMultiMatchDiagAt = now
            lastMultiMatchCount = n
            cdiag('focus multi-match: ' + n)
          }
          function currentSessionInfo() {
            try {
              // 0.2.2 起 `current` 字段已废弃，用 retainedBy.mainView（见 dsh-web-mobile
              // sessions_compat.currentSessionIdOf）。取不到 = 未知 → fail-open。
              const byId = ctx.sessions?.list?.getSnapshot?.()?.byId
              if (!byId || typeof byId !== 'object') return { id: undefined, title: undefined }
              const picked = pickMainViewSession(Object.values(byId))
              if (picked.matches >= 2) noteMultiMatch(picked.matches)
              const s = picked.session
              if (!s || typeof s.id !== 'string') return { id: undefined, title: undefined }
              return { id: s.id, title: sessionTitleOf(s) }
            } catch { return { id: undefined, title: undefined } }
          }
          function currentSessionId() { return currentSessionInfo().id }
          function currentSessionTitle() { return currentSessionInfo().title }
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
          function report(force) {
            if (disposed) return
            const hidden = document.hidden || document.visibilityState === 'hidden'
            const focused = document.hasFocus ? document.hasFocus() : true
            const idleExpired = idleMs > 0 && (Date.now() - lastActivityAt >= idleMs)
            const away = hidden || !focused || idleExpired
            const payload = { away, sessionId: currentSessionId(), idleExpired, hidden, focused, at: Date.now() }
            const sig = JSON.stringify([away, payload.sessionId, idleExpired])
            // force=true 是心跳续期：同一 payload 也照发，让 Host 刷新接收时间（绕过去重）。
            if (force !== true && sig === lastReport) return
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
            idleTimer = setTimeout(() => report(), remain > 0 ? remain : 0)
          }
          // ② 心跳续期（单个 interval，默认 50s；见 createFocusHeartbeat 注释）。
          // 窗口在前台且能确定"在看哪个会话"时强制重报；未知会话（0 个或多个命中）不续期。
          const focusHeartbeat = createFocusHeartbeat({
            hasFocus: () => {
              try {
                if (document.hidden || document.visibilityState === 'hidden') return false
                return document.hasFocus ? document.hasFocus() === true : false
              } catch { return false }
            },
            onTick: () => {
              if (disposed) return
              if (!currentSessionInfo().id) return
              report(true)
            },
          })
          focusHeartbeat.start()
          const onBlur = () => report()
          const onVisibilityChange = () => report()
          for (const ev of ACTIVITY_EVENTS) document.addEventListener(ev, onActivity, { passive: true })
          window.addEventListener('focus', onActivity)
          window.addEventListener('blur', onBlur)
          document.addEventListener('visibilitychange', onVisibilityChange)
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
            try { focusHeartbeat.stop() } catch { /* ignore */ }
            if (idleTimer) clearTimeout(idleTimer)
            if (idleNotifyTimer) clearTimeout(idleNotifyTimer)
            clearInterval(idleCfgTimer)
            try { window.removeEventListener('dsh-notification:config-saved', onCfgSaved) } catch { /* ignore */ }
            for (const t of retryTimers) clearTimeout(t)
            try { if (typeof unsubSessions === 'function') unsubSessions() } catch { /* ignore */ }
            for (const ev of ACTIVITY_EVENTS) document.removeEventListener(ev, onActivity)
            window.removeEventListener('focus', onActivity)
            window.removeEventListener('blur', onBlur)
            document.removeEventListener('visibilitychange', onVisibilityChange)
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
            }, SettingsViewForPanel)
          })
          // 插件详情页内嵌配置表单（key = 完整包名）：点进插件卡片后，描述与行列表之间显示。
          const disposeBundle = ctx.slots.inject('plugins.bundle.config', () => {
            cdiag('plugins.bundle.config callback fired')
            const dispose = ctx.slots.register({
              name: 'plugins.bundle.config',
              key: 'dsh-notification-focus',
            }, SettingsViewForBundle)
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
