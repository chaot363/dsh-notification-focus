// origin: opencode/muse-ember-1.1-free | 2026-12-24T14:40:00+08:00 | P0/P1 客户端 UX：标题角标/失败chip/预设/折叠/浏览/音量/历史升级与六语完备
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

Object.defineProperty(globalThis, 'navigator', { value: { languages: ['zh-CN'], clipboard: { writeText: async () => {} } }, configurable: true })

const here = dirname(fileURLToPath(import.meta.url))
const CLIENT_PATH = resolve(here, '..', 'client.js')
const PACKAGE_NAME = JSON.parse(readFileSync(resolve(here, '..', 'package.json'), 'utf8')).name
const src = readFileSync(CLIENT_PATH, 'utf8').replace(/\r\n/g, '\n')

function extractFn(s, name) {
  const start = s.indexOf('function ' + name + '(')
  assert.ok(start >= 0, 'function not found: ' + name)
  const i = s.indexOf('{', start)
  let depth = 0
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') depth++
    else if (s[j] === '}') { depth--; if (depth === 0) return s.slice(start, j + 1) }
  }
  throw new Error('unbalanced braces for ' + name)
}
const loadPlain = (...names) => new Function(names.map((n) => extractFn(src, n)).join('\n') + '\nreturn { ' + names.join(', ') + ' };')()
const {
  normalizeSoundVolume, chimeNotesFor, playWebAudioChime, closeSharedAudioContext, presetPatch,
  stripPresenceTitlePrefix, presenceMarkerFor, titleWithPresenceMarker,
  countPresenceSessions, createPresenceIndicator, historySessionIds, filterHistoryItems,
} = loadPlain(
  'normalizeSoundVolume', 'chimeNotesFor', 'playWebAudioChime', 'closeSharedAudioContext', 'presetPatch',
  'stripPresenceTitlePrefix', 'presenceMarkerFor', 'titleWithPresenceMarker',
  'countPresenceSessions', 'createPresenceIndicator', 'historySessionIds', 'filterHistoryItems',
)
const { deliveryFailureInfo } = new Function(
  'const tUi = (k, p) => ({ "ui.deliveryChip.title": "通知投递可能被拦截", "ui.deliveryChip.view": "查看状态", "ui.deliveryChip.generic": "通知可能无法显示，请查看下方状态" })[k] || k;\n' +
  extractFn(src, 'deliveryFailureInfo') + '\nreturn { deliveryFailureInfo };',
)()

// ── 纯函数：标题标记 / 计数 / 角标控制器 ──
test('标题标记：急件优先、无双重前缀、剥离还原精确', () => {
  assert.equal(presenceMarkerFor(true, true), '🔔')
  assert.equal(presenceMarkerFor(false, true), '✅')
  assert.equal(presenceMarkerFor(false, false), '')
  assert.equal(titleWithPresenceMarker('DSH', true, false), '🔔 DSH')
  assert.equal(titleWithPresenceMarker('DSH', false, true), '✅ DSH')
  assert.equal(titleWithPresenceMarker('🔔 DSH', false, true), '✅ DSH', '切换标记不得叠加')
  assert.equal(titleWithPresenceMarker('✅ 🔔 DSH', true, false), '🔔 DSH', '多重前缀一并剥离')
  assert.equal(stripPresenceTitlePrefix('🔔 DSH'), 'DSH')
  assert.equal(stripPresenceTitlePrefix('🔔   DSH'), '  DSH', '不得吞掉原标题前导空格（🔔 ）')
  assert.equal(stripPresenceTitlePrefix('✅  DSH'), ' DSH', '不得吞掉原标题前导空格（✅ ）')
  assert.equal(stripPresenceTitlePrefix('✅ 🔔   DSH'), '  DSH', '多重前缀剥离后仍保留原标题前导空格')
  assert.equal(stripPresenceTitlePrefix('  DSH'), '  DSH', '无前缀时前导空格不动')
  assert.equal(stripPresenceTitlePrefix('我的 DSH'), '我的 DSH', '正文里的 emoji 不动')
})

test('countPresenceSessions：待批准/待输入计急件、未读完成计数、正在看的不计未读', () => {
  const counts = countPresenceSessions([
    { id: 'a', pendingApproval: true },
    { id: 'b', status: 'needs-input' },
    { id: 'c', unreadCount: 2 },
    { id: 'd', status: 'completed-unread' },
    { id: 'e', unread: true, retainedBy: { mainView: 1 } },
    { id: 'f', status: 'running' },
    null,
  ])
  assert.deepEqual(counts, { urgent: 2, unread: 2, total: 4 })
  assert.deepEqual(countPresenceSessions({ x: { pendingApprovals: 1 } }), { urgent: 1, unread: 0, total: 1 })
  assert.deepEqual(countPresenceSessions(null), { urgent: 0, unread: 0, total: 0 })
})

test('createPresenceIndicator：失焦加前缀+角标、聚焦还原、dispose 还原并清角标', () => {
  const badgeCalls = []
  let clearCalls = 0
  const fakeDoc = {
    title: 'DSH', hidden: true, visibilityState: 'visible', hasFocus: () => false,
    _handlers: {}, addEventListener(t, fn) { this._handlers[t] = fn }, removeEventListener(t) { delete this._handlers[t] },
  }
  const fakeWin = { _handlers: {}, addEventListener(t, fn) { this._handlers[t] = fn }, removeEventListener(t) { delete this._handlers[t] } }
  const fakeNav = {
    setAppBadge(n) { badgeCalls.push(n) },
    clearAppBadge() { clearCalls++ },
  }
  const ind = createPresenceIndicator({ document: fakeDoc, window: fakeWin, navigator: fakeNav })
  ind.sync({ urgent: 1, unread: 2, total: 3 })
  assert.equal(fakeDoc.title, '🔔 (3) DSH')
  assert.deepEqual(badgeCalls, [3])
  fakeDoc.title = 'DSH 新标题' // DSH 中途改标题：下一次 sync 必须以新标题为底，不得叠加旧前缀
  ind.sync({ urgent: 0, unread: 1, total: 1 })
  assert.equal(fakeDoc.title, '✅ DSH 新标题')
  fakeDoc.hidden = false
  fakeDoc.hasFocus = () => true
  fakeWin._handlers.focus()
  assert.equal(fakeDoc.title, 'DSH 新标题', '聚焦必须还原精确原标题')
  ind.sync({ urgent: 0, unread: 0, total: 0 })
  assert.ok(clearCalls >= 1, '计数归零必须 clearAppBadge')
  fakeDoc.hidden = true
  fakeDoc.hasFocus = () => false
  ind.sync({ urgent: 0, unread: 1, total: 1 })
  assert.equal(fakeDoc.title, '✅ DSH 新标题')
  ind.dispose()
  assert.equal(fakeDoc.title, 'DSH 新标题', 'dispose 必须还原标题')
  assert.equal(fakeWin._handlers.focus, undefined, 'dispose 必须摘掉监听')
  ind.sync({ urgent: 1, unread: 0, total: 1 })
  assert.equal(fakeDoc.title, 'DSH 新标题', 'dispose 后 sync 不得再改标题')
})

test('createPresenceIndicator：setAppBadge/clearAppBadge 异步 reject 不触发 unhandledRejection', async () => {
  const rejections = []
  const onRej = (err) => rejections.push(err)
  process.on('unhandledRejection', onRej)
  try {
    const fakeDoc = {
      title: 'DSH', hidden: true, visibilityState: 'hidden', hasFocus: () => false,
      addEventListener() {}, removeEventListener() {},
    }
    const fakeNav = {
      setAppBadge: () => Promise.reject(new Error('badge denied')),
      clearAppBadge: () => Promise.reject(new Error('clear denied')),
    }
    const ind = createPresenceIndicator({ document: fakeDoc, window: { addEventListener() {}, removeEventListener() {} }, navigator: fakeNav })
    ind.sync({ urgent: 1, unread: 0, total: 1 })
    ind.sync({ urgent: 0, unread: 0, total: 0 })
    ind.dispose()
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(rejections.length, 0, '不得产生 unhandledRejection：' + rejections.map(String).join('; '))
  } finally {
    process.off('unhandledRejection', onRej)
  }
})

// ── 纯函数：投递失败 chip 判定 ──
test('deliveryFailureInfo：error 全报、warn 只报投递抑制/失败类、最近投递失败也报', () => {
  assert.ok(deliveryFailureInfo({ health: { level: 'error', code: 'os_disabled_app', title: '应用通知被关' } }))
  assert.equal(deliveryFailureInfo({ health: { level: 'error', code: 'os_disabled_app', title: '应用通知被关' } }).reason, '应用通知被关')
  assert.ok(deliveryFailureInfo({ health: { level: 'warn', code: 'suppressed_dnd', title: '免打扰中' } }))
  assert.ok(deliveryFailureInfo({ health: { level: 'warn', code: 'delivery_failed', title: '发不出去' } }))
  assert.ok(deliveryFailureInfo({ lastDelivery: { ok: false, suppressed: true } }))
  assert.equal(deliveryFailureInfo({ health: { level: 'warn', code: 'never_verified', title: '还没发过' } }), null)
  assert.equal(deliveryFailureInfo({ health: { level: 'ok', code: 'ok', title: '正常' } }), null)
  assert.equal(deliveryFailureInfo(null), null)
})

// ── 纯函数：预设 / 音量 / Web Audio ──
test('presetPatch：三预设语义正确且都绝不触碰审批按钮两字段', () => {
  assert.deepEqual(presetPatch('standard'), { enabled: true, alwaysNotify: false, clickEnabled: true, typesMode: 'all', types: [] })
  assert.deepEqual(presetPatch('always'), { enabled: true, alwaysNotify: true, typesMode: 'all', types: [] })
  assert.deepEqual(presetPatch('approvalsOnly'), { enabled: true, typesMode: 'custom', types: ['approval', 'needs-input'] })
  assert.deepEqual(presetPatch('bogus'), {})
  for (const name of ['standard', 'always', 'approvalsOnly']) {
    assert.ok(!('approvalButtons' in presetPatch(name)) && !('approveEnabled' in presetPatch(name)), name + ' 不得改审批按钮默认值')
  }
})

test('normalizeSoundVolume：缺失回 100、钳制 0..100 取整', () => {
  assert.equal(normalizeSoundVolume(undefined), 100)
  assert.equal(normalizeSoundVolume(null), 100)
  assert.equal(normalizeSoundVolume(''), 100)
  assert.equal(normalizeSoundVolume('nope'), 100)
  assert.equal(normalizeSoundVolume(0), 0)
  assert.equal(normalizeSoundVolume(42.6), 43)
  assert.equal(normalizeSoundVolume(-5), 0)
  assert.equal(normalizeSoundVolume(250), 100)
})

test('Web Audio：每种内置音效音高互不相同、无 AudioContext 回 false、假上下文按音量缩放', () => {
  const sounds = ['Notification.Default', 'Notification.IM', 'Notification.Mail', 'Notification.Reminder', 'Notification.LoopingCall', 'Notification.LoopingAlarm', 'Notification.LoopingAlarm2', 'Notification.LoopingCall2']
  const signatures = sounds.map((s) => chimeNotesFor(s).map((n) => n.freq).join(','))
  assert.equal(new Set(signatures).size, sounds.length, '每个内置音效必须有独立琶音：' + signatures.join(' | '))
  assert.deepEqual(chimeNotesFor('Notification.Nope'), [])
  assert.equal(playWebAudioChime('Notification.IM', 100), false, '无 AudioContext 必须回 false 让调用方走宿主回退')
  const gains = []
  class FakeAC {
    constructor() { this.currentTime = 10; this.destination = {}; this.allGains = []; gains.push(this) }
    resume() {}
    createGain() { const g = { gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; this.allGains.push(g); return g }
    createOscillator() { return { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} } }
  }
  assert.equal(playWebAudioChime('Notification.IM', 50, FakeAC), true)
  assert.equal(gains.length, 1)
  assert.equal(gains[0].allGains[0].gain.value, 0.09, 'master 增益必须按 volume 缩放（50% → 0.09）')
  assert.equal(playWebAudioChime('Notification.IM', 50, FakeAC), true)
  assert.equal(gains.length, 2, '注入自定义 Ctor 时每次新建实例，保证测试隔离')
  assert.equal(playWebAudioChime('None', 100, FakeAC), false)

  // 默认 AudioContext：缓存复用、suspended 调 resume、closed 时重建、closeSharedAudioContext 关闭清理
  const prevAC = globalThis.AudioContext
  const instances = []
  class DefaultFakeAC {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = {}; this.resumed = 0; this.closed = 0; instances.push(this) }
    resume() { this.resumed++; this.state = 'running'; return Promise.resolve() }
    close() { this.closed++; this.state = 'closed'; return Promise.resolve() }
    createGain() { return { gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} } }
    createOscillator() { return { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} } }
  }
  globalThis.AudioContext = DefaultFakeAC
  try {
    closeSharedAudioContext()
    assert.equal(playWebAudioChime('Notification.IM', 100), true)
    assert.equal(instances.length, 1)
    assert.equal(instances[0].resumed, 1, 'suspended 状态必须 resume')
    assert.equal(playWebAudioChime('Notification.Mail', 80), true)
    assert.equal(instances.length, 1, '二次调用必须复用同一默认 AudioContext')
    assert.equal(instances[0].resumed, 1, '已 running 时不重复 resume')
    closeSharedAudioContext()
    assert.equal(instances[0].closed, 1, 'dispose 清理必须 close 缓存的 AudioContext')
    assert.equal(playWebAudioChime('Notification.Default', 100), true)
    assert.equal(instances.length, 2, '关闭后再次试听必须新建 AudioContext')
    closeSharedAudioContext()
  } finally {
    closeSharedAudioContext()
    if (prevAC === undefined) delete globalThis.AudioContext
    else globalThis.AudioContext = prevAC
  }
})

test('filterHistoryItems 第四参按会话筛选 + historySessionIds 去重保序', () => {
  const items = [
    { kind: 'success', title: 'A', sessionId: 's1' },
    { kind: 'error', title: 'B', sessionId: 's2' },
    { kind: 'error', title: 'C', sessionId: 's1' },
    { kind: 'error', title: 'D' },
  ]
  assert.deepEqual(historySessionIds(items), ['s1', 's2'])
  assert.deepEqual(filterHistoryItems(items, 'error', '', 's1').map((i) => i.title), ['C'])
  assert.deepEqual(filterHistoryItems(items, 'all', '', 'all').length, 4, 'all 不过滤')
  assert.deepEqual(filterHistoryItems(items, 'all', '').length, 4, '旧三参调用兼容')
})

// ── 源码守卫 ──
test('源码守卫：P0 双修、pick-audio 路由、角标、滑杆接线、字体权重红线', () => {
  assert.ok(src.includes("const PICK_AUDIO_ROUTE = '/api/dsh-notify/pick-audio'"))
  assert.ok(!src.includes('configSignature(configFields(host))'), '冗余三元调用必须消除')
  assert.ok(src.includes('configSignature(baselineSource)'))
  assert.ok(src.includes('soundVolume: normalizeSoundVolume(s.soundVolume)'), 'configFields 必须带 soundVolume')
  assert.ok(src.includes('s.soundVolume'), '自动保存指纹必须含 soundVolume')
  assert.ok(src.includes('nav.setAppBadge'), '角标必须走 navigator.setAppBadge')
  assert.ok(src.includes('closeSharedAudioContext()'), 'AudioContext 必须在 dispose/cleanup 关闭')
  assert.ok(/\.dshnotify-session-chip\{[^}]*max-width:220px/.test(src), '会话筛选 chip 须限制 max-width:220px')
  assert.ok(/\.dshnotify-session-chip\{[^}]*text-overflow:ellipsis/.test(src), '会话筛选 chip 须启用 ellipsis 截断')
  assert.ok(/\.dshnotify-session-chip\{[^}]*white-space:nowrap/.test(src), '会话筛选 chip 须单行不换行')
  assert.ok(src.includes("inject: ['sessions', 'slots', 'locale']"), 'inject 数组红线')
  assert.ok(!/font-weight:\s*(500|600)/.test(src), 'font-weight 500/600 红线')
  assert.ok(!src.includes('ctx.approval.decide(') && !src.includes('ctx.approval.request('), '审批红线')
  const banner = /\.dshnotify-row\.dshnotify-install-banner\{([^}]*)\}/.exec(src)
  assert.ok(banner && /margin:0/.test(banner[1]), '横幅 margin 不得再叠加 gap')
  assert.ok(/\.dshnotify-wrap\{[^}]*gap:12px/.test(src), 'wrap 须保留 gap:12px')
})

// ── 六语完备：新增键逐 locale 非空且占位符一致 ──
const NEW_KEYS = [
  'ui.field.soundVolume', 'ui.volume.title', 'ui.volume.desc', 'ui.volume.aria', 'ui.volume.preview',
  'ui.preset.title', 'ui.preset.standard', 'ui.preset.always', 'ui.preset.approvalsOnly', 'ui.preset.applied',
  'ui.deliveryChip.title', 'ui.deliveryChip.view', 'ui.deliveryChip.generic',
  'ui.section.active', 'ui.sec.customAudio', 'ui.sec.systemDnd',
  'ui.custom.browse', 'ui.custom.browsing', 'ui.custom.pickFailed', 'ui.custom.picked',
  'ui.history.copy', 'ui.history.copied', 'ui.history.copyFailed', 'ui.history.sessionFilter', 'ui.history.allSessions',
]
test('i18n：全部新增键在六语齐备、非空、占位符一致', () => {
  const begin = src.indexOf('// === I18N STRINGS BEGIN ===')
  const end = src.indexOf('// === I18N STRINGS END ===')
  const STRINGS_UI = new Function(src.slice(begin + '// === I18N STRINGS BEGIN ==='.length, end) + '\nreturn STRINGS_UI;')()
  const placeholders = (v) => [...new Set([...String(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
  for (const loc of ['zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko']) {
    assert.ok(STRINGS_UI[loc], '缺语言包 ' + loc)
    for (const k of NEW_KEYS) {
      const v = STRINGS_UI[loc][k]
      assert.equal(typeof v, 'string', loc + ' 缺键 ' + k)
      assert.ok(v.trim().length > 0, loc + ' ' + k + ' 不得空')
      assert.deepEqual(placeholders(v), placeholders(STRINGS_UI.en[k]), loc + ' ' + k + ' 占位符须与 en 一致')
    }
  }
})

// ── 渲染集成（fake React + fake DOM，同 settings-render 手法）──
const cssNodes = new Map()
const headStub = {
  children: [],
  appendChild(node) { this.children.push(node); if (node.id) cssNodes.set(node.id, node); node.isConnected = true; return node },
}
const documentStub = {
  title: 'DSH', hidden: false, visibilityState: 'visible', hasFocus: () => true,
  _handlers: {},
  getElementById: (id) => cssNodes.get(id) || null,
  createElement: (tag) => ({ tagName: tag, id: '', isConnected: false, textContent: '', value: '', style: {}, appendChild() {}, setAttribute() {}, select() {} }),
  head: headStub,
  body: { appendChild() {}, removeChild() {} },
  addEventListener(t, fn) { this._handlers[t] = fn },
  removeEventListener(t) { delete this._handlers[t] },
  execCommand: () => false,
}
globalThis.document = documentStub
const makeStorage = () => {
  const memory = new Map()
  return { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) }
}
const winHandlers = {}
const badgeSetCalls = []
let badgeClearCalls = 0
globalThis.window = {
  __ModuleLoader__: { load(captured) { globalThis.__p0p1Spec = captured } },
  localStorage: makeStorage(), sessionStorage: makeStorage(),
  addEventListener(t, fn) { (winHandlers[t] = winHandlers[t] || []).push(fn) },
  removeEventListener(t, fn) { winHandlers[t] = (winHandlers[t] || []).filter((f) => f !== fn) },
  dispatchEvent() {}, Event: class { constructor(type) { this.type = type } },
  innerHeight: 800, getComputedStyle: () => ({ overflowY: 'visible' }), open() {},
}
Object.defineProperty(globalThis.navigator, 'setAppBadge', { value: (n) => { badgeSetCalls.push(n) }, configurable: true })
Object.defineProperty(globalThis.navigator, 'clearAppBadge', { value: () => { badgeClearCalls++ }, configurable: true })
const clipboardWrites = []
globalThis.navigator.clipboard = { writeText: async (t) => { clipboardWrites.push(String(t)) } }

const response = (payload, ok = true, status = 200) => ({ ok, status, json: async () => payload })
const BASE_CONFIG = {
  enabled: true, types: [], typesMode: 'all', sounds: {}, choices: ['Notification.IM', 'Notification.Default', 'None'],
  idleEnabled: false, idleMs: 60000, quietStart: '', quietEnd: '', approvalGraceMs: 6000,
  alwaysNotify: false, clickEnabled: false, pauseButtons: false, approvalButtons: false, approveEnabled: false,
  ttsEnabled: false, ttsVoice: '', customSounds: {}, historyEnabled: true, mutedSessions: [],
}
let configVar = { ...BASE_CONFIG }
let statusVar = { health: { level: 'ok', code: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常' }
let historyVar = []
let pickResponder = async () => response({ ok: true, cancelled: true })
let fetchCalls = []
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url)
  const method = (opts && opts.method) || 'GET'
  fetchCalls.push({ url: u, method, body: opts && opts.body })
  if (u.includes('/pick-audio')) return pickResponder(url, opts)
  if (u.includes('/config')) return response(method === 'POST' ? { persisted: true } : configVar)
  if (u.includes('/status')) return response(statusVar)
  if (u.includes('/voices')) return response({ voices: [] })
  if (u.includes('/history')) return response({ items: historyVar })
  if (u.includes('/snooze')) return response({ snoozeUntil: 0 })
  return response({})
}
await import(pathToFileURL(CLIENT_PATH).href)
const spec = globalThis.__p0p1Spec
assert.ok(spec && typeof spec.factory === 'function', 'client.js 必须通过 __ModuleLoader__.load 注册')

const renderRuntime = { currentInst: null, dirty: false, commitQueue: [] }
const React = {
  createElement(type, props, ...children) { return { $$el: true, type, props: props || {}, children } },
  useState(init) {
    const inst = renderRuntime.currentInst
    const i = inst.cursor++
    if (!(i in inst.hooks)) inst.hooks[i] = typeof init === 'function' ? init() : init
    const setState = (updater) => {
      const prev = inst.hooks[i]
      const next = typeof updater === 'function' ? updater(prev) : updater
      if (Object.is(next, prev)) return
      inst.hooks[i] = next
      renderRuntime.dirty = true
    }
    return [inst.hooks[i], setState]
  },
  useRef(init) {
    const inst = renderRuntime.currentInst
    const i = inst.cursor++
    if (!(i in inst.hooks)) inst.hooks[i] = { current: init }
    return inst.hooks[i]
  },
  useEffect(fn, deps) {
    const inst = renderRuntime.currentInst
    inst.pending.push({ i: inst.pending.length + 1000 + inst.cursor++, fn, deps })
  },
}
// useEffect 槽位与 useState 共用 cursor 计数：用独立偏移避免与 state 槽冲突（顺序稳定即可）
React.useEffect = function useEffectImpl(fn, deps) {
  const inst = renderRuntime.currentInst
  const i = inst.cursor++ + 5000
  inst.pending.push({ i, fn, deps })
}
function createRoot(Component, props) {
  const instances = new Map()
  const instanceFor = (key) => {
    if (!instances.has(key)) instances.set(key, { hooks: {}, effectsSlots: {}, cursor: 0, pending: [] })
    return instances.get(key)
  }
  function renderElement(el, key) {
    if (el === null || el === undefined || typeof el === 'boolean') return el
    if (typeof el === 'string' || typeof el === 'number') return el
    if (Array.isArray(el)) return el.map((child, i) => renderElement(child, key + '/' + i))
    if (!el.$$el) return el
    const { type, props: elProps } = el
    if (typeof type === 'function') {
      const inst = instanceFor(key + ':' + (type.name || 'anon'))
      if (!renderRuntime.commitQueue.includes(inst)) renderRuntime.commitQueue.push(inst)
      const prev = renderRuntime.currentInst
      renderRuntime.currentInst = inst
      inst.cursor = 0
      inst.pending = []
      let out
      try { out = type({ ...elProps, children: el.children }) } finally { renderRuntime.currentInst = prev }
      return renderElement(out, key + '>out')
    }
    return { host: true, type, props: elProps, children: el.children.map((child, i) => renderElement(child, key + '/' + i)) }
  }
  function commitEffects() {
    for (const inst of renderRuntime.commitQueue) {
      for (const pending of inst.pending) {
        const slot = inst.effectsSlots[pending.i] || (inst.effectsSlots[pending.i] = { deps: undefined, cleanup: null })
        const deps = pending.deps
        const changed = deps === undefined || !slot.deps || deps.length !== slot.deps.length || deps.some((d, i) => !Object.is(d, slot.deps[i]))
        if (!changed) continue
        if (typeof slot.cleanup === 'function') { try { slot.cleanup() } catch { /* ignore */ } slot.cleanup = null }
        const cleanup = pending.fn()
        slot.cleanup = typeof cleanup === 'function' ? cleanup : null
        slot.deps = Array.isArray(deps) ? deps.slice() : undefined
      }
      inst.pending = []
    }
    renderRuntime.commitQueue = []
  }
  return {
    render() {
      renderRuntime.dirty = false
      renderRuntime.commitQueue = []
      const tree = renderElement({ $$el: true, type: Component, props: props || {}, children: [] }, 'root')
      commitEffects()
      return tree
    },
    async settle(maxTurns = 40) {
      let tree
      for (let i = 0; i < maxTurns; i++) {
        tree = this.render()
        await new Promise((r) => setImmediate(r))
        if (!renderRuntime.dirty) return tree
      }
      throw new Error('渲染未收敛')
    },
    unmount() {
      for (const inst of instances.values()) {
        for (const slot of Object.values(inst.effectsSlots || {})) {
          if (slot && typeof slot.cleanup === 'function') { try { slot.cleanup() } catch { /* ignore */ } }
        }
      }
    },
  }
}
function collectText(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const c of node) collectText(c, out); return out }
  if (typeof node === 'string') { out.push(node); return out }
  if (typeof node === 'number') { out.push(String(node)); return out }
  if (node.host) for (const c of node.children) collectText(c, out)
  return out
}
function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const c of node) findAll(c, predicate, out); return out }
  if (!node.host) return out
  if (predicate(node)) out.push(node)
  for (const c of node.children) findAll(c, predicate, out)
  return out
}
const findOne = (node, p) => findAll(node, p)[0] || null
const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const configPosts = () => fetchCalls.filter((c) => c.method === 'POST' && c.url.includes('/config') && c.body &&
  !(() => { try { return 'languageEffective' in JSON.parse(c.body) } catch { return false } })()).map((c) => JSON.parse(c.body))

let fakeSessionsById = {}
const sessionsSubscribers = new Set()
const fireSessionsChange = () => { for (const cb of [...sessionsSubscribers]) { try { cb() } catch { /* ignore */ } } }
const registered = new Map()
const effectDisposers = []
const mod = spec.factory((name) => {
  if (name === 'react') return React
  throw new Error('测试环境未提供模块：' + name)
})
mod.apply({
  effect(fn, label) {
    const dispose = fn()
    if (typeof dispose === 'function') effectDisposers.push(dispose)
    return dispose
  },
  sessions: {
    list: {
      getSnapshot: () => ({ byId: fakeSessionsById }),
      subscribe: (cb) => { sessionsSubscribers.add(cb); return () => { sessionsSubscribers.delete(cb) } },
    },
  },
  slots: {
    inject(name, cb) { return cb() },
    register(options, component) { registered.set(options.name + ':' + (options.key || options.id), component); return () => {} },
    entries() { return [] },
  },
  get(name) {
    if (name === 'workspaces') return { list: { getSnapshot: () => ({ items: [], archivedSessionIds: [], pinnedSessionIds: [] }) } }
    return undefined
  },
})
after(() => {
  for (const d of effectDisposers) { try { d() } catch { /* ignore */ } }
  documentStub.title = 'DSH'
  documentStub.hidden = false
  documentStub.hasFocus = () => true
})
const panel = registered.get('settings.section:dsh-notification')
const bundle = registered.get(`plugins.bundle.config:${PACKAGE_NAME}`)
assert.ok(panel && bundle, '两处设置入口都必须注册')

async function mount(which = 'panel') {
  fetchCalls = []
  const root = createRoot(which === 'bundle' ? bundle : panel, {})
  const tree = await root.settle()
  return { root, tree, text: collectText(tree).join('\n') }
}
const FIFTEEN_LABELS = [
  '启用通知提醒', '任务完成', '需要批准', '等你回答', '出错', '在场也提醒', '启用空闲提醒',
  '点通知回到 DSH', '审批通知显示操作按钮', '允许通知内批准一次', '语音播报',
  '跟随系统免打扰', '记录通知', '自动清除已处理的系统通知',
  '标签页未读角标',
]

test('渲染：15 个开关齐备、预设条三钮在位、折叠分区默认展开', async () => {
  configVar = { ...BASE_CONFIG }
  statusVar = { health: { level: 'ok', code: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常' }
  historyVar = []
  const { root, tree, text } = await mount('panel')
  try {
    const toggles = findAll(tree, (h) => h.type === 'input' && h.props && h.props.type === 'checkbox')
      .map((h) => h.props['aria-label'])
    assert.deepEqual([...toggles].sort(), [...FIFTEEN_LABELS].sort(), '15 个开关无障碍名必须全等（实际：' + toggles.join(',') + '）')
    for (const p of ['standard', 'always', 'approvalsOnly']) {
      assert.ok(findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-preset'] === p), '预设钮缺失：' + p)
    }
    assert.ok(text.includes('快速预设'))
    const timingHead = findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-section'] === 'timing')
    assert.ok(timingHead && timingHead.props['aria-expanded'] === 'true', '折叠分区默认展开')
    assert.ok(findOne(tree, (h) => h.props && h.props['aria-label'] === '审批延迟（秒）'), '默认展开时审批秒数输入可见')
  } finally { root.unmount() }
})

test('渲染：点预设「仅审批」走自动保存且不带审批按钮字段；「始终通知」开 alwaysNotify', async () => {
  configVar = { ...BASE_CONFIG }
  const { root, tree } = await mount('panel')
  try {
    const btn = findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-preset'] === 'approvalsOnly')
    btn.props.onClick()
    await root.settle()
    await delay(650)
    const mid = await root.settle()
    const posts = configPosts()
    assert.ok(posts.length >= 1, '预设必须真的发出保存 POST')
    assert.deepEqual(posts[0].typesDelta, { success: false, error: false }, '仅审批差量：关任务完成与出错')
    assert.ok(!('approvalButtons' in posts[0]) && !('approveEnabled' in posts[0]), '预设绝不改审批按钮字段')
    const alwaysBtn = findOne(mid, (h) => h.type === 'button' && h.props && h.props['data-preset'] === 'always')
    alwaysBtn.props.onClick()
    await root.settle()
    await delay(650)
    await root.settle()
    const posts2 = configPosts()
    assert.ok(posts2.some((p) => p.alwaysNotify === true), '始终通知必须保存 alwaysNotify=true：' + JSON.stringify(posts2))
  } finally { root.unmount() }
})

test('渲染：折叠分区点开合后内容收起再展开，开关始终可达', async () => {
  configVar = { ...BASE_CONFIG }
  const { root, tree } = await mount('panel')
  try {
    const head = findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-section'] === 'timing')
    head.props.onClick()
    const collapsed = await root.settle()
    const head2 = findOne(collapsed, (h) => h.type === 'button' && h.props && h.props['data-section'] === 'timing')
    assert.equal(head2.props['aria-expanded'], 'false')
    assert.equal(findOne(collapsed, (h) => h.props && h.props['aria-label'] === '审批延迟（秒）'), null, '收起后内容不渲染')
    assert.ok(findOne(collapsed, (h) => h.props && h.props['aria-label'] === '启用通知提醒'), '核心开关不受影响')
    head2.props.onClick()
    const reopened = await root.settle()
    assert.ok(findOne(reopened, (h) => h.props && h.props['aria-label'] === '审批延迟（秒）'), '再点恢复展开')
  } finally { root.unmount() }
})

test('渲染：投递失败时两处入口都显示 chip 且可跳转状态区；健康时不显示', async () => {
  configVar = { ...BASE_CONFIG }
  statusVar = {
    health: { level: 'error', code: 'delivery_failed', title: '通知发不出去：最近一次发送失败', hint: '', actions: ['test'] },
    text: 'x', lastDelivery: { ok: false, timeout: true },
  }
  for (const which of ['panel', 'bundle']) {
    const { root, tree, text } = await mount(which)
    try {
      const chip = findOne(tree, (h) => String(h.props && h.props.className || '').includes('dshnotify-delivery-chip'))
      assert.ok(chip, which + ' 必须显示投递失败 chip')
      assert.ok(text.includes('通知发不出去'), which + ' chip 必须带简洁原因：' + text.slice(0, 200))
      const expectedStatusId = which === 'bundle' ? 'dshnotify-status-section-base' : 'dshnotify-status-section'
      const statusRow = findOne(tree, (h) => h.props && h.props.id === expectedStatusId)
      assert.ok(statusRow, which + ' 状态行必须有可跳转的 id')
    } finally { root.unmount() }
  }
  statusVar = { health: { level: 'ok', code: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常' }
  const okMount = await mount('panel')
  try {
    assert.equal(findOne(okMount.tree, (h) => String(h.props && h.props.className || '').includes('dshnotify-delivery-chip')), null, '健康时不得显示 chip')
  } finally { okMount.root.unmount() }

  // P2：总开关关闭时隐藏投递失败 chip 与 customAudio 折叠头（避免死锚点与空折叠头）
  configVar = { ...BASE_CONFIG, enabled: false }
  statusVar = {
    health: { level: 'error', code: 'delivery_failed', title: '通知发不出去：最近一次发送失败', hint: '', actions: ['test'] },
    text: 'x', lastDelivery: { ok: false, timeout: true },
  }
  const offMount = await mount('panel')
  try {
    assert.equal(findOne(offMount.tree, (h) => String(h.props && h.props.className || '').includes('dshnotify-delivery-chip')), null, '总开关关闭时不得显示 deliveryChip')
    assert.equal(findOne(offMount.tree, (h) => h.type === 'button' && h.props && h.props['data-section'] === 'customAudio'), null, '总开关关闭时不得显示空的 customAudio 折叠头')
  } finally { offMount.root.unmount() }
  configVar = { ...BASE_CONFIG }
  statusVar = { health: { level: 'ok', code: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常' }
})

test('渲染：音量滑杆缺失回 100、配置 30 时回 30、拖动后保存 soundVolume', async () => {
  configVar = { ...BASE_CONFIG }
  let m = await mount('panel')
  try {
    const slider = findOne(m.tree, (h) => h.type === 'input' && h.props && h.props.type === 'range')
    assert.ok(slider, '音量滑杆必须渲染')
    assert.equal(slider.props['aria-label'], '提示音音量（0–100%）')
    assert.equal(Number(slider.props.value), 100, '后端缺 soundVolume 时按 100')
    slider.props.onChange({ target: { value: '40' } })
    await m.root.settle()
    await delay(650)
    await m.root.settle()
    assert.ok(configPosts().some((p) => p.soundVolume === 40), '拖动后必须保存 soundVolume=40：' + JSON.stringify(configPosts()))
  } finally { m.root.unmount() }
  configVar = { ...BASE_CONFIG, soundVolume: 30 }
  m = await mount('panel')
  try {
    const slider = findOne(m.tree, (h) => h.type === 'input' && h.props && h.props.type === 'range')
    assert.equal(Number(slider.props.value), 30, '后端回传 30 时滑杆为 30')
  } finally { m.root.unmount() }
})

test('渲染：Browse 按钮调 pick-audio 成功回填并保存、取消不改、失败就近报错', async () => {
  configVar = { ...BASE_CONFIG }
  pickResponder = async () => response({ ok: true, path: 'C:\\sounds\\pick.wav' })
  let m = await mount('panel')
  try {
    const browse = findOne(m.tree, (h) => h.type === 'button' && h.props && h.props['data-kind'] === 'success')
    assert.ok(browse, '每个自定义音输入旁必须有 Browse 按钮')
    assert.ok(collectText(browse).join('').includes('浏览'), '按钮文案须本地化 Browse')
    browse.props.onClick()
    await m.root.settle()
    await delay(60)
    const after = await m.root.settle()
    assert.ok(fetchCalls.some((c) => c.method === 'POST' && c.url.includes('/pick-audio')), '必须 POST pick-audio')
    const input = findOne(after, (h) => h.type === 'input' && h.props && h.props['aria-label'] === '任务完成本地音频文件路径')
    assert.equal(input.props.value, 'C:\\sounds\\pick.wav', '选中路径必须回填输入框')
    assert.ok(configPosts().some((p) => p.customSounds && p.customSounds.success === 'C:\\sounds\\pick.wav'), '回填路径必须保存：' + JSON.stringify(configPosts()))
  } finally { m.root.unmount() }

  pickResponder = async () => response({ ok: true, cancelled: true })
  m = await mount('panel')
  try {
    const browse = findOne(m.tree, (h) => h.type === 'button' && h.props && h.props['data-kind'] === 'success')
    browse.props.onClick()
    const after = await (async () => { await m.root.settle(); await delay(60); return m.root.settle() })()
    const input = findOne(after, (h) => h.type === 'input' && h.props && h.props['aria-label'] === '任务完成本地音频文件路径')
    assert.equal(input.props.value, '', '取消不得改动路径')
  } finally { m.root.unmount() }

  pickResponder = async () => response({ ok: false, error: 'no picker' }, false, 404)
  m = await mount('panel')
  try {
    const browse = findOne(m.tree, (h) => h.type === 'button' && h.props && h.props['data-kind'] === 'success')
    browse.props.onClick()
    await m.root.settle()
    await delay(60)
    const after = await m.root.settle()
    assert.ok(collectText(after).join('\n').includes('no picker'), '4xx/5xx 带 error 字段时须透传 d.error：' + collectText(after).join('\n').slice(0, 300))
  } finally { m.root.unmount() }

  pickResponder = async () => response({}, false, 404)
  m = await mount('panel')
  try {
    const browse = findOne(m.tree, (h) => h.type === 'button' && h.props && h.props['data-kind'] === 'success')
    browse.props.onClick()
    await m.root.settle()
    await delay(60)
    const after = await m.root.settle()
    assert.ok(collectText(after).join('\n').includes('打开文件选择失败'), '404 无 error 字段时须回退通用错误：' + collectText(after).join('\n').slice(0, 300))
  } finally { m.root.unmount() }

  pickResponder = async () => response({ ok: true, path: 'C:\\sounds\\bad.wav' }, false, 500)
  m = await mount('panel')
  try {
    const browse = findOne(m.tree, (h) => h.type === 'button' && h.props && h.props['data-kind'] === 'success')
    browse.props.onClick()
    await m.root.settle()
    await delay(60)
    const after = await m.root.settle()
    const input = findOne(after, (h) => h.type === 'input' && h.props && h.props['aria-label'] === '任务完成本地音频文件路径')
    assert.equal(input.props.value, '', '非 2xx 状态即使返回 ok:true 也不得回填')
    assert.ok(collectText(after).join('\n').includes('打开文件选择失败'))
  } finally { m.root.unmount() }
  pickResponder = async () => response({ ok: true, cancelled: true })
})

test('渲染：历史总数标题、按会话筛选、逐条复制', async () => {
  configVar = { ...BASE_CONFIG }
  historyVar = [
    { ts: 1700000000000, kind: 'success', title: '任务完成 · Alpha', subtitle: '第一条正文', sessionId: 'sess-alpha' },
    { ts: 1700000001000, kind: 'error', title: '出错 · Beta', subtitle: '第二条正文', sessionId: 'sess-beta' },
    { ts: 1700000002000, kind: 'success', title: '任务完成 · Gamma', subtitle: '第三条正文', sessionId: 'sess-alpha' },
  ]
  const { root, tree, text } = await mount('panel')
  try {
    assert.ok(text.includes('通知历史 (3)'), '历史分区标题必须带总数：' + text.slice(0, 200))
    const items = findAll(tree, (h) => String(h.props && h.props.className || '').split(/\s+/).includes('dshnotify-hitem'))
    assert.equal(items.length, 3)
    // 会话筛选 chip：点 sess-beta 后只剩 Beta 一条
    const chip = findOne(tree, (h) => h.type === 'button' && h.props && h.props.title === 'sess-beta' && collectText(h).join('') === 'Beta')
    assert.ok(chip, '会话筛选 chip 必须由历史条目生成')
    chip.props.onClick()
    const filtered = await root.settle()
    const fItems = findAll(filtered, (h) => String(h.props && h.props.className || '').split(/\s+/).includes('dshnotify-hitem'))
    assert.equal(fItems.length, 1, '按会话筛选后只保留该会话的历史条目')
    const fText = fItems.map((n) => collectText(n).join(' ')).join('\n')
    assert.ok(fText.includes('Beta') && !fText.includes('Alpha'), '按会话筛选后只显示该会话条目')
    // 切回全部后再测复制：点「全部会话」
    const allChip = findOne(filtered, (h) => h.type === 'button' && collectText(h).join('') === '全部会话')
    allChip.props.onClick()
    const all = await root.settle()
    clipboardWrites.length = 0
    const copyBtn = findOne(all, (h) => h.type === 'button' && h.props && h.props['aria-label'] === '复制')
    assert.ok(copyBtn, '每条历史必须有复制按钮')
    copyBtn.props.onClick()
    await delay(30)
    const afterCopy = await root.settle()
    assert.equal(clipboardWrites.length, 1, '必须经 navigator.clipboard.writeText 复制')
    assert.ok(clipboardWrites[0].includes('任务完成'), '复制内容须含类型/标题：' + clipboardWrites[0])
    assert.ok(clipboardWrites[0].includes('第一条正文'), '复制内容须含正文：' + clipboardWrites[0])
    assert.ok(clipboardWrites[0].split('\n').length >= 2, '复制内容须按行含时间戳')
    const saveBarAfter = findOne(afterCopy, (h) => String(h.props && h.props.className || '').includes('dshnotify-savebar'))
    assert.ok(!collectText(saveBarAfter).join('').includes('已复制'), '复制反馈不得覆盖顶部保存条：' + collectText(saveBarAfter).join(''))
    const copyBtnsAfter = findAll(afterCopy, (h) => h.type === 'button' && h.props && h.props['aria-label'] === '复制')
    assert.equal(collectText(copyBtnsAfter[0]).join(''), '已复制', '仅被点击条目的按钮文案变为已复制')
    assert.equal(collectText(copyBtnsAfter[1]).join(''), '复制', '其他条目按钮文案不受影响')
    await delay(1600)
    const reverted = await root.settle()
    const copyBtnsRev = findAll(reverted, (h) => h.type === 'button' && h.props && h.props['aria-label'] === '复制')
    assert.equal(collectText(copyBtnsRev[0]).join(''), '复制', '1.5s 后按钮文案须恢复为复制')
  } finally { root.unmount() }

  // P2：会话筛选 chip 优先显示友好标题并保留 title=sid 与截断 class
  fakeSessionsById = { '11111111-2222-3333-4444-555555555555': { id: '11111111-2222-3333-4444-555555555555', title: '友好会话名' } }
  historyVar = [{ ts: 1700000003000, kind: 'success', title: '任务完成 · Z', sessionId: '11111111-2222-3333-4444-555555555555' }]
  const titled = await mount('panel')
  try {
    const chip = findOne(titled.tree, (h) => h.type === 'button' && h.props && h.props.title === '11111111-2222-3333-4444-555555555555')
    assert.ok(chip, '必须渲染带 title=sid 的会话筛选 chip')
    assert.equal(collectText(chip).join(''), '友好会话名', '应优先显示 sessions 中的友好标题')
    assert.ok(String(chip.props.className || '').includes('dshnotify-session-chip'), '应带单行截断 class')
  } finally {
    titled.root.unmount()
    fakeSessionsById = {}
  }
  historyVar = []
})

test('集成：失焦时标题变 🔔 且角标置数、聚焦还原、归零清角标（经 apply 的真实 effect）', async () => {
  documentStub.title = 'DSH'
  documentStub.hidden = true
  documentStub.hasFocus = () => false
  badgeSetCalls.length = 0
  const clearBefore = badgeClearCalls
  fakeSessionsById = { s1: { id: 's1', pendingApproval: true } }
  fireSessionsChange()
  await delay(20)
  assert.equal(documentStub.title, '🔔 DSH', '失焦+待批准必须加 🔔 前缀，实际：' + documentStub.title)
  assert.ok(badgeSetCalls.includes(1), 'setAppBadge(1) 必须被调用：' + badgeSetCalls.join(','))
  documentStub.hidden = false
  documentStub.hasFocus = () => true
  for (const fn of (winHandlers.focus || [])) { try { fn() } catch { /* ignore */ } }
  assert.equal(documentStub.title, 'DSH', '聚焦必须还原原标题')
  fakeSessionsById = {}
  fireSessionsChange()
  await delay(20)
  assert.ok(badgeClearCalls > clearBefore, '计数归零必须 clearAppBadge')
  documentStub.title = 'DSH'
})
