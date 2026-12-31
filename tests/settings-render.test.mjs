// origin: tests-gap-b4/deepseek-v4.1-flash | 2026-12-12T23:05:00+08:00 | D10：设置页真实渲染测试（fake React + fake DOM，真跑 client.js 的 SettingsView）
//
// 背景：banner.test.mjs 只对 mountHealthBanner 做假 DOM 冒烟；设置页（SettingsView）此前只有
// 源码串断言，没有"状态 → 文本节点出现/消失"的行为测试。本文件不引入任何依赖：
//   1. 先装最小 window/document 桩，动态 import client.js（它通过 window.__ModuleLoader__ 注册），
//      截获 factory 并用最小 React（useState/useRef/useEffect）执行；
//   2. 用一个极小渲染器把 SettingsView 渲染成 {host, type, props, children} 树并跑 effect/setState，
//      断言树里的文本节点——不是源码包含关系，而是真的调用了渲染函数；
//   3. 覆盖：settingsLoadFailure 合法对象→两入口都渲染、缺失/非法形状→不渲染、保存成功后清除、
//      保存响应仍带字段→保留；以及示例提醒行的「测试通知会绕过静音时段」说明。
// 可测边界：只测条件渲染与文案，不做 DOM 事件仿真（onClick 等只按需直接调用 props 回调）。
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// CI（en-US 环境）下客户端会按 navigator.languages 选英文，而本文件断言中文文案：
// 钉死 zh-CN（同 i18n-client.test.mjs 手法；Node 的 navigator 是只读 getter，必须 defineProperty）。
Object.defineProperty(globalThis, 'navigator', { value: { languages: ['zh-CN'] }, configurable: true })

const here = dirname(fileURLToPath(import.meta.url))
const PACKAGE_JSON = JSON.parse(readFileSync(resolve(here, '..', 'package.json'), 'utf8'))
const PACKAGE_NAME = PACKAGE_JSON.name // '@local/dsh-notification' (私有) 或 'dsh-notification-focus' (公开镜像)
const CLIENT_PATH = resolve(here, '..', 'client.js')

// ── 最小浏览器桩（client.js 顶层只用 window.__ModuleLoader__；apply/render 期间用下列 API）──
const cssNodes = new Map()
const head = {
  children: [],
  appendChild(node) {
    this.children.push(node)
    if (node.id) cssNodes.set(node.id, node)
    node.isConnected = true
    return node
  },
}
const documentStub = {
  getElementById(id) { return cssNodes.get(id) || null },
  createElement(tag) {
    return { tagName: tag, id: '', isConnected: false, textContent: '', appendChild() { }, setAttribute() { } }
  },
  head,
  addEventListener() { },
  removeEventListener() { },
  hidden: false,
  visibilityState: 'visible',
  hasFocus: () => true,
}
const makeStorage = () => {
  const memory = new Map()
  return {
    getItem: (k) => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, String(v)),
    removeItem: (k) => memory.delete(k),
  }
}
globalThis.document = documentStub
let spec = null
globalThis.window = {
  __ModuleLoader__: { load(captured) { spec = captured } },
  localStorage: makeStorage(),
  sessionStorage: makeStorage(),
  addEventListener() { },
  removeEventListener() { },
  dispatchEvent() { },
  Event: class { constructor(type) { this.type = type } },
  innerHeight: 800,
  getComputedStyle: () => ({ overflowY: 'visible' }),
  open() { },
}
const response = (payload) => ({ ok: true, status: 200, json: async () => payload })
globalThis.fetch = async () => response({})

await import(pathToFileURL(CLIENT_PATH).href)
assert.ok(spec && typeof spec.factory === 'function', 'client.js 必须通过 window.__ModuleLoader__.load 注册')

// ── 最小 React：只实现 client.js 用到的四个 API（createElement/useState/useRef/useEffect）──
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
    const i = inst.cursor++
    inst.pending.push({ i, fn, deps })
  },
}
const mod = spec.factory((name) => {
  if (name === 'react') return React
  throw new Error('测试环境未提供模块：' + name) // primitives 拿不到 → client 走原生控件回退，正是我们要测的路径之一
})
assert.ok(Array.isArray(mod.inject) && mod.inject.includes('slots'), 'client 必须注入 slots（否则设置页不注册）')

// ── fake ctx：只实现 client.js 实际调用的 effect/get/slots ──
// G4 用例需要真实会话分组：sessions/workspaces 快照做成可变变量（默认空，与原 get()=undefined 行为一致），
// 用例内赋值、finally 还原，不影响其它用例。listMuteSessions 走 viewCtx.sessions.list.getSnapshot().byId
// + viewCtx.get('workspaces').list.getSnapshot()，这里按同一形状提供。
let fakeSessionsById = {}
let fakeWorkspacesSnap = { items: [], archivedSessionIds: [], pinnedSessionIds: [] }
const registered = new Map()
const effectDisposers = []
mod.apply({
  effect(fn, label) {
    const dispose = fn()
    if (typeof dispose === 'function') effectDisposers.push(dispose)
    void label
  },
  sessions: {
    list: { getSnapshot: () => ({ byId: fakeSessionsById }) },
  },
  slots: {
    inject(name, cb) { return cb() },
    register(options, component) {
      registered.set(options.name + ':' + (options.key || options.id), component)
      return () => { }
    },
    entries() { return [] },
  },
  get(name) {
    if (name === 'workspaces') return { list: { getSnapshot: () => fakeWorkspacesSnap } }
    return undefined
  },
})
after(() => {
  for (const dispose of effectDisposers) { try { dispose() } catch { /* ignore */ } }
})
const panel = registered.get('settings.section:dsh-notification')
const bundle = registered.get('plugins.bundle.config:' + PACKAGE_NAME)
assert.ok(panel, 'settings.section 必须注册设置页组件')
assert.ok(bundle, 'plugins.bundle.config 必须注册插件详情组件')

// ── 极小渲染器：函数组件递归展开、收集 effect 并按 deps 提交（够跑 SettingsView 即可）──
function createRoot(Component, props) {
  const instances = new Map()
  const instanceFor = (key) => {
    if (!instances.has(key)) instances.set(key, { hooks: [], effects: [], cursor: 0, pending: [] })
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
        const slot = inst.effects[pending.i] || (inst.effects[pending.i] = { deps: undefined, cleanup: null })
        const deps = pending.deps
        const changed = deps === undefined || !slot.deps || deps.length !== slot.deps.length ||
          deps.some((d, i) => !Object.is(d, slot.deps[i]))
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
    // 反复渲染直到没有 setState 排队（fetch 的 then 在微任务里落地）
    async settle(maxTurns = 40) {
      let tree
      for (let i = 0; i < maxTurns; i++) {
        tree = this.render()
        await new Promise((resolveNext) => setImmediate(resolveNext))
        if (!renderRuntime.dirty) return tree
      }
      throw new Error('渲染未收敛：setState 一直在排队')
    },
    unmount() {
      for (const inst of instances.values()) {
        for (const slot of inst.effects) {
          if (slot && typeof slot.cleanup === 'function') {
            try { slot.cleanup() } catch { /* ignore */ }
            slot.cleanup = null
          }
        }
      }
    },
  }
}
function collectText(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const child of node) collectText(child, out); return out }
  if (typeof node === 'string') { out.push(node); return out }
  if (typeof node === 'number') { out.push(String(node)); return out }
  if (node.host) for (const child of node.children) collectText(child, out)
  return out
}
function findHost(node, predicate) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) { const found = findHost(child, predicate); if (found) return found }
    return null
  }
  if (!node.host) return null
  if (predicate(node)) return node
  for (const child of node.children) { const found = findHost(child, predicate); if (found) return found }
  return null
}

// ── fetch 桩：GET config 返回可配坏的配置；POST config 返回保存结果 ──
const BASE_CONFIG = {
  enabled: true, types: [], typesMode: 'all', sounds: {},
  choices: ['Notification.IM', 'Notification.Default', 'None'],
  idleEnabled: false, idleMs: 60000, quietStart: '', quietEnd: '', approvalGraceMs: 6000,
  alwaysNotify: false, clickEnabled: false, pauseButtons: false, approvalButtons: false, approveEnabled: false,
  ttsEnabled: false, ttsVoice: '', customSounds: {}, historyEnabled: true, mutedSessions: [],
}
function makeFetch(config, calls, postReply) {
  return async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    calls.push({ url: u, method, body: opts && opts.body })
    if (u.includes('/config')) return response(method === 'POST' ? (postReply || { persisted: true }) : config)
    if (u.includes('/status')) return response({ health: { level: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常' })
    if (u.includes('/voices')) return response({ voices: [] })
    if (u.includes('/history')) return response({ items: [] })
    if (u.includes('/snooze')) return response({ snoozeUntil: 0 })
    return response({})
  }
}
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
const BANNER_TITLE = '设置文件读取失败'
const BANNER_DESC = '设置文件损坏或无法读取，已按默认值加载；保存会重建配置文件'
const SAMPLE_NOTE = '测试通知会绕过静音时段'

async function mountSettings(which, patch = {}, opts = {}) {
  const calls = []
  globalThis.fetch = makeFetch({ ...BASE_CONFIG, ...patch }, calls, opts.postReply)
  const root = createRoot(which === 'bundle' ? bundle : panel, {})
  const tree = await root.settle()
  return { root, tree, calls, text: collectText(tree).join('\n') }
}
const isEnabledToggle = (host) => host.type === 'input' && host.props && host.props['aria-label'] === '启用通知提醒'

test('渲染函数真的被执行：GET 返回前显示「加载中…」，不是源码串匹配', async () => {
  globalThis.fetch = makeFetch({ ...BASE_CONFIG }, [])
  const root = createRoot(panel, {})
  const loadingTree = root.render() // 第一帧 state.loading=true
  assert.ok(collectText(loadingTree).join('\n').includes('加载中…'), '首帧必须是加载态')
  await root.settle()
  const loadedTree = await root.settle()
  assert.ok(collectText(loadedTree).join('\n').includes('示例提醒'), 'GET 落地后必须渲染真实设置页')
  root.unmount()
})

test('settingsLoadFailure 为合法对象：两处入口都渲染常驻提示；示例提醒行说明含「测试通知会绕过静音时段」', async () => {
  for (const which of ['panel', 'bundle']) {
    const { root, tree, text } = await mountSettings(which, {
      settingsLoadFailure: { reason: 'corrupt', at: 1700000000000 },
    })
    try {
      assert.ok(text.includes(BANNER_TITLE), which + '：缺少常驻提示标题')
      assert.ok(text.includes(BANNER_DESC), which + '：缺少常驻提示说明')
      assert.ok(text.includes(SAMPLE_NOTE), which + '：示例提醒行必须说明测试通知会绕过静音时段')
      if (which === 'bundle') {
        const baseBar = findHost(tree, (host) => String(host.props && host.props.className).includes('dshnotify-savebar-base'))
        assert.ok(baseBar, '插件详情入口保存条必须带 dshnotify-savebar-base（bg-base 表面）')
      } else {
        const panelBar = findHost(tree, (host) => String(host.props && host.props.className).includes('dshnotify-savebar') &&
          !String(host.props.className).includes('dshnotify-savebar-base'))
        assert.ok(panelBar, '全局设置入口保存条是 panel 表面（不带 base 类）')
      }
    } finally { root.unmount() }
  }
})

test('settingsLoadFailure 缺失（正常配置）：不渲染常驻提示', async () => {
  const { root, text } = await mountSettings('panel')
  try {
    assert.ok(!text.includes(BANNER_TITLE), '正常配置不该出现损坏提示')
    assert.ok(text.includes(SAMPLE_NOTE), '功能行仍在（避免测试因为整页没渲染而假绿）')
  } finally { root.unmount() }
})

test('settingsLoadFailure 形状非法：不渲染常驻提示', async () => {
  const badShapes = [{ reason: 42, at: 'x' }, { reason: null }, 'corrupt', []]
  for (const bad of badShapes) {
    const { root, text } = await mountSettings('panel', { settingsLoadFailure: bad })
    try {
      assert.ok(!text.includes(BANNER_TITLE), '非法形状不应渲染：' + JSON.stringify(bad))
    } finally { root.unmount() }
  }
})

test('保存成功且 Host 不再返回该字段：提示消失，保存条反馈「已保存」', async () => {
  const { root, tree, calls, text } = await mountSettings('panel', {
    settingsLoadFailure: { reason: 'corrupt', at: 1700000000000 },
  })
  try {
    assert.ok(text.includes(BANNER_TITLE), '前置条件：挂载时应有提示')
    const toggle = findHost(tree, isEnabledToggle)
    assert.ok(toggle, '设置页缺少总开关（无法触发一次真实保存）')
    assert.equal(toggle.props.checked, true, '配置 enabled=true，总开关应为选中')
    toggle.props.onChange() // 改一个字段 → 自动保存 effect 会在 400ms 后真的 POST
    await root.settle()
    await delay(650)
    const afterSave = await root.settle()
    const joined = collectText(afterSave).join('\n')
    assert.ok(!joined.includes(BANNER_TITLE), '保存成功 = 配置文件已重建，提示必须消失')
    assert.ok(joined.includes('已保存'), '保存条要反馈成功（实际文案：已保存 总开关 @ …）')
    // GET 完成后 client 会 force 补报一次 {languageEffective}（独立 POST，非保存），定位保存 POST 时须排除它
    const post = calls.find((call) => call.method === 'POST' && call.url.includes('/config') && !(() => { try { const b = JSON.parse(call.body); return b && typeof b === 'object' && 'languageEffective' in b } catch { return false } })())
    assert.ok(post, '必须真的发出保存请求')
    assert.deepEqual(JSON.parse(post.body), { enabled: false, baseRev: 0 }, '只提交改动字段（总开关关闭；baseRev 为并发版本号）')
  } finally { root.unmount() }
})

test('保存响应仍带 settingsLoadFailure：提示保留，不误清', async () => {
  const { root, tree, text } = await mountSettings('panel', {
    settingsLoadFailure: { reason: 'corrupt', at: 1700000000000 },
  }, {
    postReply: { persisted: true, settingsLoadFailure: { reason: 'read-error', at: 1700000001000 } },
  })
  try {
    assert.ok(text.includes(BANNER_TITLE), '前置条件：挂载时应有提示')
    const toggle = findHost(tree, isEnabledToggle)
    assert.ok(toggle, '设置页缺少总开关')
    toggle.props.onChange()
    await root.settle()
    await delay(650)
    const afterSave = await root.settle()
    const joined = collectText(afterSave).join('\n')
    assert.ok(joined.includes(BANNER_TITLE), 'Host 仍报告读失败时，提示必须保留')
    assert.ok(joined.includes('已保存'), '落盘成功仍要反馈已保存')
  } finally { root.unmount() }
})

// ── B5 系统免打扰门控开关（2026-12-12 新增）────────────────────────────────
const DND_LABEL = '系统免打扰时静音语音/自定义提示音'
const DND_DESC = '仅影响语音播报与自定义音，不影响通知本身；读取失败时不静音'

test('B5 系统免打扰开关：两入口都渲染、默认关、开启后自动保存 respectSystemDnd=true', async () => {
  for (const which of ['panel', 'bundle']) {
    const { root, tree, calls, text } = await mountSettings(which, {})
    try {
      assert.ok(text.includes(DND_LABEL), which + '：缺少开关文案')
      assert.ok(text.includes(DND_DESC), which + '：缺少说明文案')
      const toggle = findHost(tree, (host) => host.type === 'input' && host.props && host.props['aria-label'] === DND_LABEL)
      assert.ok(toggle, which + '：开关未渲染')
      assert.equal(toggle.props.checked, false, which + '：默认必须关闭（fail-open）')
      toggle.props.onChange()
      await root.settle()
      await delay(650)
      const afterSave = await root.settle()
      assert.ok(collectText(afterSave).join('\n').includes('已保存'), which + '：保存条必须反馈已保存')
      // GET 完成后 client 会 force 补报一次 {languageEffective}（独立 POST，非保存），定位保存 POST 时须排除它
      const post = calls.find((call) => call.method === 'POST' && call.url.includes('/config') && !(() => { try { const b = JSON.parse(call.body); return b && typeof b === 'object' && 'languageEffective' in b } catch { return false } })())
      assert.ok(post, which + '：开启后必须自动保存')
      assert.deepEqual(JSON.parse(post.body), { respectSystemDnd: true, baseRev: 0 }, which + '：只提交改动字段（含并发版本号）')
    } finally { root.unmount() }
  }
})

// ── DSH 0.3 会话重命名兼容（2026-12-13 复查 P2）────────────────────────────
test('DSH 0.3 会话重命名：保留 ref.rename 旧路径 + 走 binding.session.rename 新路径并取 value.title', () => {
  const src = readFileSync(CLIENT_PATH, 'utf8')
  assert.ok(src.includes("typeof ref.rename === 'function'"), '必须保留 0.2.x 的 SessionReference.rename 路径')
  assert.ok(src.includes('binding.session'), '0.3 必须改走 binding.session')
  assert.ok(src.includes('rename.call(binding.session, title)'), '0.3 调用必须绑定 session 上下文')
  assert.ok(src.includes('return { title: res.value.title }'), '0.3 的 RemoteResult 必须取 value.title 交给 UI')
})

// ── B10 提示清理（2026-12-13 复查 P3）──────────────────────────────────────
test('B10：自定义音效/免打扰保存成功时也清 settingsLoadFailure（与主保存一致）', () => {
  const src = readFileSync(CLIENT_PATH, 'utf8')
  const csStart = src.indexOf('const saveCustomSounds')
  const muStart = src.indexOf('const saveMuted')
  const histStart = src.indexOf('const refreshHistory')
  assert.ok(csStart > 0 && muStart > csStart && histStart > muStart, '找不到保存函数切片边界')
  assert.ok(src.slice(csStart, muStart).includes('settingsLoadFailure'), 'saveCustomSounds 成功路径要清 settingsLoadFailure')
  assert.ok(src.slice(muStart, histStart).includes('settingsLoadFailure'), 'saveMuted 成功路径要清 settingsLoadFailure')
})

// ── 历史筛选渲染（红队 M26）：chip 过滤必须真的少渲染行，而不只是改计数 ──
test('历史筛选：点「出错」chip 后只渲染匹配条目', async () => {
  const items = [
    { kind: 'success', title: '任务完成 · A', ts: 1700000000000 },
    { kind: 'error', title: '出错 · B', ts: 1700000001000 },
    { kind: 'idle', title: '午休结束', ts: 1700000002000 },
  ]
  const calls = []
  const baseFetch = makeFetch({ ...BASE_CONFIG }, calls)
  globalThis.fetch = async (url, opts) => (String(url).includes('/history') ? response({ items }) : baseFetch(url, opts))
  const root = createRoot(panel, {})
  const countRows = (tree) => {
    let n = 0
    const walk = (node) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) { for (const child of node) walk(child); return }
      if (!node.host) return
      if (String(node.props && node.props.className).includes('dshnotify-hitem')) n++
      for (const child of node.children) walk(child)
    }
    walk(tree)
    return n
  }
  try {
    const tree = await root.settle()
    assert.equal(countRows(tree), 3, '前置条件：未筛选时三条都要渲染')
    // 红队 G1：idle 必须显示中文「空闲」，不能漏出内部英文 kind
    assert.ok(collectText(tree).join('\n').includes('空闲 · 午休结束'), 'idle 历史条目应显示「空闲 · …」')
    assert.equal(collectText(tree).join('\n').includes('idle · '), false, '不得显示英文 idle 前缀')
    const errorChip = findHost(tree, (host) => host.type === 'button' &&
      host.props && host.props['aria-pressed'] !== undefined &&
      Array.isArray(host.children) && host.children.includes('出错'))
    assert.ok(errorChip, '找不到「出错」筛选 chip')
    errorChip.props.onClick()
    const filtered = await root.settle()
    assert.equal(countRows(filtered), 1, '筛选后必须只渲染匹配的 1 条（只改计数不改列表会被抓住）')
  } finally {
    root.unmount()
  }
})

// ── 系统免打扰开关保存后状态行跟上（红队 G2）──────────────────────────────
test('B5：切换「系统免打扰时静音」保存后重拉 /status', async () => {
  const { root, tree, calls } = await mountSettings('panel')
  try {
    const statusBefore = calls.filter((call) => call.method === 'GET' && call.url.includes('/status')).length
    const toggle = findHost(tree, (host) => host.type === 'input' && host.props &&
      host.props['aria-label'] === '系统免打扰时静音语音/自定义提示音')
    assert.ok(toggle, '缺少系统免打扰静音开关')
    toggle.props.onChange()
    await root.settle()
    await delay(650) // 自动保存 debounce 400ms
    await root.settle()
    const statusAfter = calls.filter((call) => call.method === 'GET' && call.url.includes('/status')).length
    assert.ok(statusAfter > statusBefore, '保存 respectSystemDnd 后必须重拉 /status（前 ' + statusBefore + ' 后 ' + statusAfter + '）')
  } finally {
    root.unmount()
  }
})

// ── G4 单条静默清 muteNotice（红队第三轮 G 路 R3）：整组满额提示出现后行内解除应清提示 ──
test('G4：整组静默满额提示出现后，行内解除一条会话应清掉 muteNotice', async () => {
  const FULL_NOTICE = '免打扰列表已满'
  const prevFetch = globalThis.fetch
  const warnTexts = (node, out = []) => {
    if (!node || typeof node !== 'object') return out
    if (Array.isArray(node)) { for (const child of node) warnTexts(child, out); return out }
    if (node.host && String(node.props && node.props.className).includes('dshnotify-inline-warn')) {
      out.push(collectText(node).join(''))
    }
    if (node.host) for (const child of node.children) warnTexts(child, out)
    return out
  }
  const countHosts = (node, predicate) => {
    let n = 0
    const walk = (cur) => {
      if (!cur || typeof cur !== 'object') return
      if (Array.isArray(cur)) { for (const child of cur) walk(child); return }
      if (!cur.host) return
      if (predicate(cur)) n++
      for (const child of cur.children) walk(child)
    }
    walk(node)
    return n
  }
  const isMutedInlineBtn = (host) => host.type === 'button' && host.props &&
    host.props['aria-pressed'] === 'true' && collectText(host).join('').includes('免打扰中')
  // 假会话快照：满额组（x/y 均未静音）触发 200 上限提示；待解除组（a 已静音、b 未静音）供行内解除。
  fakeSessionsById = {
    'sess-x': { title: '满额组会话甲', updatedAt: 3000 },
    'sess-y': { title: '满额组会话乙', updatedAt: 2000 },
    'sess-a': { title: '被静音会话', updatedAt: 4000 },
    'sess-b': { title: '普通会话', updatedAt: 1000 },
  }
  fakeWorkspacesSnap = {
    items: [
      { workspaceId: 'ws-full', title: '满额组', sessionIds: ['sess-x', 'sess-y'] },
      { workspaceId: 'ws-muted', title: '待解除组', sessionIds: ['sess-a', 'sess-b'] },
    ],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  }
  let root = null
  try {
    const filler = Array.from({ length: 199 }, (_, i) => 'filler-' + i)
    const mounted = await mountSettings('panel', { mutedSessions: ['sess-a', ...filler] })
    root = mounted.root
    const { tree, calls } = mounted
    assert.ok(collectText(tree).join('\n').includes('满额组'), '前置：满额组标题应渲染（假 sessions/workspaces 快照生效）')
    assert.ok(collectText(tree).join('\n').includes('待解除组'), '前置：待解除组标题应渲染')
    assert.ok(!warnTexts(tree).some((txt) => txt.includes(FULL_NOTICE)), '前置：挂载时不应有满额提示')
    // ① 点满额组的整组静默（200 已满、本组全未静音）→ muteNotice 出现
    const groupBtn = findHost(tree, (host) => host.type === 'button' && host.props &&
      host.props['aria-label'] === '本组全部静音：满额组')
    assert.ok(groupBtn, '找不到「本组全部静音：满额组」按钮')
    groupBtn.props.onClick({ stopPropagation() { } })
    const warned = await root.settle()
    assert.ok(warnTexts(warned).some((txt) => txt.includes(FULL_NOTICE)),
      '前置：整组静默满额后 muteNotice 应渲染为 inline-warn（否则后文断言无意义）')
    // ② 展开待解除组，行内按钮应显示 sess-a 已静音
    const header = findHost(warned, (host) => host.type === 'button' && host.props &&
      String(host.props.className).includes('dshnotify-wsgroup-toggle') &&
      collectText(host).join('\n').includes('待解除组'))
    assert.ok(header, '找不到「待解除组」组标题行（展开入口）')
    header.props.onClick()
    const expanded = await root.settle()
    assert.equal(countHosts(expanded, isMutedInlineBtn), 1, '前置：展开后应恰有一条已静音行内按钮（sess-a）')
    const inlineMutedBtn = findHost(expanded, isMutedInlineBtn)
    assert.ok(inlineMutedBtn, '展开后找不到已静音会话的行内按钮（🔕 免打扰中）')
    // ③ 行内解除这一条（走真实 onClick → updater → saveMuted）
    inlineMutedBtn.props.onClick()
    const after = await root.settle()
    // 证明点的是解除路径：sess-a 已不再静音、且已发出 mutedRemove
    assert.equal(countHosts(after, isMutedInlineBtn), 0, '行内点击后 sess-a 应解除静音（不再有 🔕 免打扰中行内按钮）')
    assert.ok(calls.some((call) => call.method === 'POST' && call.url.includes('/config') &&
      (() => { try { return (JSON.parse(call.body).mutedRemove || []).includes('sess-a') } catch { return false } })()),
    '行内解除应经 saveMuted 发出 mutedRemove=sess-a')
    // G4 本体：旧的整组满额提示必须被清掉（删掉行内 updater 的 muteNotice: '' 后此处应失败）
    assert.ok(!warnTexts(after).some((txt) => txt.includes(FULL_NOTICE)),
      'G4：行内解除静默后旧的整组满额提示必须被清掉（muteNotice 已清空）')
    assert.ok(!collectText(after).join('\n').includes(FULL_NOTICE), 'G4：满额提示文本不应再出现在页面上')
  } finally {
    fakeSessionsById = {}
    fakeWorkspacesSnap = { items: [], archivedSessionIds: [], pinnedSessionIds: [] }
    try { window.localStorage.removeItem('dsh-notification.mute-expanded.v2') } catch { /* ignore */ }
    globalThis.fetch = prevFetch
    if (root) root.unmount()
  }
})

// ── F15 客户端 409 → 重载（2026-12-16 复核缺陷）──────────────────────────────
// 旧实现：save/saveCustomSounds/saveMuted 的 409 只 setReloadTick，dirtyRef 一旦置真从不清零，
// 重载 GET 的 2408 分支把本地 types/typesMode/mutedSessions/language 原样保留并当成新基线，
// 被拒的差量仍在 UI 上显示「已生效」。这里用可控 fetch 真跑 409 → GET 重载 → 渲染断言。
const statusJson = (status, payload) => ({ ok: status >= 200 && status < 300, status, json: async () => payload })
const findKindToggle = (tree, label) => findHost(tree, (host) => host.type === 'input' && host.props && host.props['aria-label'] === label)
const basicFetchReply = (u) => {
  if (u.includes('/status')) return statusJson(200, { health: { level: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常' })
  if (u.includes('/voices')) return statusJson(200, { voices: [] })
  if (u.includes('/history')) return statusJson(200, { items: [], readFailed: false })
  if (u.includes('/snooze')) return statusJson(200, { snoozeUntil: 0 })
  return statusJson(200, {})
}

test('F15 客户端 409→reload（types）：被拒的关闭差量被宿主真值覆盖，UI 显示服务器值而非旧本地值', async () => {
  const calls = []
  let configGets = 0
  const prevFetch = globalThis.fetch
  const hostTruth = { ...BASE_CONFIG, rev: 4, types: [], typesMode: 'all' }
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    calls.push({ url: u, method, body: opts && opts.body })
    if (!u.includes('/config')) return basicFetchReply(u)
    if (method === 'POST') {
      const b = JSON.parse(opts.body || '{}')
      if ('languageEffective' in b) return statusJson(200, { ...hostTruth }) // 生效语言上报（report-only）
      // 模拟另一处设置视图已把 rev 推进：旧视图的保存差量一律 409，且服务器值不变。
      return statusJson(409, { ok: false, conflict: true, rev: 9 })
    }
    configGets += 1
    // 重载 GET 返回宿主真值：任务完成仍是开的（rev 已到 9）。
    return statusJson(200, configGets === 1 ? hostTruth : { ...hostTruth, rev: 9 })
  }
  const root = createRoot(panel, {})
  try {
    const first = await root.settle()
    assert.ok(collectText(first).join('\n').includes('示例提醒'), '前置：设置页应加载完成')
    const t0 = findKindToggle(first, '任务完成')
    assert.ok(t0, '找不到「任务完成」类型开关')
    assert.equal(t0.props.checked, true, '前置：宿主真值为全开')
    t0.props.onChange() // 用户关闭「任务完成」
    await root.settle()
    await delay(650) // 等自动保存 debounce 400ms、409 回执与重载 GET
    const after = await root.settle()
    const t1 = findKindToggle(after, '任务完成')
    assert.ok(t1, '重载后类型开关应仍在')
    assert.equal(t1.props.checked, true, '409 重载后必须反映宿主真值（任务完成仍开启），不得保留被拒的关闭差量')
    assert.equal(configGets, 2, '409 应触发一次配置重载 GET（初始 1 + 重载 1）')
    const savePosts = calls.filter((c) => c.method === 'POST' && c.url.includes('/config') && c.body &&
      !(() => { try { return 'languageEffective' in JSON.parse(c.body) } catch { return false } })())
    assert.equal(savePosts.length, 1, '被拒差量不得被自动保存循环重发（应只有那次 409 的保存）')
    assert.deepEqual(JSON.parse(savePosts[0].body), { typesDelta: { success: false }, baseRev: 4 }, '保存差量携带旧 baseRev=4')
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── task-27 F12c：语音枚举失败可见提示（fail-open，不阻断通知）──────────────────
const VOICE_LIST_FAILED = '未能读取已安装的语音列表（可能没有可用语音），下拉仅显示系统默认音色；稍后重新打开设置页可重试'

async function mountWithVoiceFetch(voiceFetch) {
  const calls = []
  const base = makeFetch({ ...BASE_CONFIG, ttsEnabled: true }, calls)
  globalThis.fetch = async (url, opts) => {
    const u = String(url)
    if (u.includes('/voices')) {
      calls.push({ url: u, method: (opts && opts.method) || 'GET', body: opts && opts.body })
      return voiceFetch()
    }
    return base(url, opts)
  }
  const root = createRoot(panel, {})
  const tree = await root.settle()
  return { root, tree, calls, text: collectText(tree).join('\n') }
}

test('F12c：/voices 正常列表不显示失败提示，朗读语音保留系统默认选项', async () => {
  const prevFetch = globalThis.fetch
  const { root, tree, text } = await mountWithVoiceFetch(async () => response({ voices: ['Microsoft Huihui', 'Microsoft David'] }))
  try {
    assert.ok(!text.includes(VOICE_LIST_FAILED), '正常列表不得显示语音读取失败提示')
    assert.ok(text.includes('朗读语音'), '朗读语音行仍在')
    assert.ok(text.includes('系统默认'), '默认 ttsVoice 空值应显示「系统默认」选项标签')
    assert.equal(findHost(tree, (host) => host.props && host.props.role === 'alert' && collectText(host).join('').includes(VOICE_LIST_FAILED)), null)
  } finally {
    root.unmount()
    globalThis.fetch = prevFetch
  }
})

test('F12c：/voices 返回 {voices:[],error:"empty"} / 非 2xx / reject / 解析失败 都显示常驻语音失败提示且系统默认仍在', async () => {
  const prevFetch = globalThis.fetch
  const cases = [
    ['error:empty', async () => response({ voices: [], error: 'empty' })],
    ['error:timeout', async () => response({ voices: [], error: 'timeout' })],
    ['http-503', async () => ({ ok: false, status: 503, json: async () => ({}) })],
    ['reject', async () => { throw new Error('network down') }],
    ['parse-fail', async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json') } })],
  ]
  try {
    for (const [name, voiceFetch] of cases) {
      const { root, tree, text } = await mountWithVoiceFetch(voiceFetch)
      try {
        assert.ok(text.includes(VOICE_LIST_FAILED), name + '：必须显示语音读取失败提示，实际文本：' + text.slice(0, 200))
        assert.ok(text.includes('朗读语音'), name + '：朗读语音行仍在（局部降级）')
        assert.ok(text.includes('系统默认'), name + '：失败后系统默认选项仍在')
        const alert = findHost(tree, (host) => host.props && host.props.role === 'alert' && collectText(host).join('').includes(VOICE_LIST_FAILED))
        assert.ok(alert, name + '：提示必须是 role=alert 的常驻节点')
        assert.ok(String(alert.props.className).includes('dshnotify-note'), name + '：提示用 dshnotify-note 样式')
        assert.ok(!text.includes('Microsoft Huihui'), name + '：失败时不应信任旧/部分语音列表')
      } finally { root.unmount() }
    }
  } finally {
    globalThis.fetch = prevFetch
  }
})

// ── task-27 B3：保存静音时段后状态行立刻重拉 /status ─────────────────────────
test('B3：修改 quietStart / quietEnd 自动保存成功后重拉 /status 并渲染「静音时段：生效中」', async () => {
  const prevFetch = globalThis.fetch
  const calls = []
  const base = makeFetch({ ...BASE_CONFIG }, calls)
  let statusGets = 0
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    if (u.includes('/status')) {
      statusGets++
      calls.push({ url: u, method, body: opts && opts.body })
      return response({ quietNow: statusGets > 1, health: { level: 'ok', code: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常' })
    }
    return base(url, opts)
  }
  const root = createRoot(panel, {})
  try {
    let tree = await root.settle()
    assert.equal(statusGets, 1, '挂载时应先拉一次 /status')
    assert.ok(!collectText(tree).join('\n').includes('静音时段：生效中'), '初始 quietNow=false 不显示生效中')

    const startInput = findHost(tree, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '静音开始时间')
    assert.ok(startInput, '找不到静音开始时间输入')
    startInput.props.onBlur({ currentTarget: { value: '08:30' } })
    await root.settle()
    await delay(650) // 自动保存 400ms debounce + 保存后重拉
    tree = await root.settle()
    assert.equal(statusGets, 2, '保存 quietStart 成功后必须立刻重拉 /status')
    assert.ok(collectText(tree).join('\n').includes('静音时段：生效中'), '重拉 quietNow=true 后状态行必须渲染「静音时段：生效中」')

    const endInput = findHost(tree, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '静音结束时间')
    assert.ok(endInput, '找不到静音结束时间输入')
    endInput.props.onBlur({ currentTarget: { value: '17:45' } })
    await root.settle()
    await delay(650)
    tree = await root.settle()
    assert.equal(statusGets, 3, '保存 quietEnd 成功后同样必须重拉 /status')
    assert.ok(collectText(tree).join('\n').includes('静音时段：生效中'))

    const bodies = calls.filter((c) => c.method === 'POST' && c.url.includes('/config')).map((c) => JSON.parse(c.body))
    assert.ok(bodies.some((b) => b.quietStart === '08:30'), '首次保存应提交 quietStart=08:30')
    assert.ok(bodies.some((b) => b.quietEnd === '17:45'), '第二次保存应提交 quietEnd=17:45')
  } finally {
    root.unmount()
    globalThis.fetch = prevFetch
  }
})

test('F15 客户端 409→reload（mutedSessions）：被拒的免打扰不留在列表/按钮上，重载后恢复服务器列表', async () => {
  const calls = []
  let configGets = 0
  const prevFetch = globalThis.fetch
  const prevSessions = fakeSessionsById
  const prevWorkspaces = fakeWorkspacesSnap
  fakeSessionsById = { 'sess-a': { title: '待静音会话', updatedAt: 4000 } }
  fakeWorkspacesSnap = {
    items: [{ workspaceId: 'ws-mute', title: '静音测试组', sessionIds: ['sess-a'] }],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  }
  const hostTruth = { ...BASE_CONFIG, rev: 3, mutedSessions: [] }
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    calls.push({ url: u, method, body: opts && opts.body })
    if (!u.includes('/config')) return basicFetchReply(u)
    if (method === 'POST') {
      const b = JSON.parse(opts.body || '{}')
      if ('languageEffective' in b) return statusJson(200, { ...hostTruth })
      // 另一处视图已推进 rev：mutedAdd 的保存被 409 拒绝，服务器免打扰列表保持为空。
      return statusJson(409, { ok: false, conflict: true, rev: 6 })
    }
    configGets += 1
    return statusJson(200, configGets === 1 ? hostTruth : { ...hostTruth, rev: 6 })
  }
  let root = null
  try {
    root = createRoot(panel, {})
    const first = await root.settle()
    assert.ok(collectText(first).join('\n').includes('静音测试组'), '前置：假工作区应渲染')
    const header = findHost(first, (host) => host.type === 'button' && host.props &&
      String(host.props.className).includes('dshnotify-wsgroup-toggle') && collectText(host).join('\n').includes('静音测试组'))
    assert.ok(header, '找不到工作区组标题（展开入口）')
    header.props.onClick()
    const expanded = await root.settle()
    const muteBtn = findHost(expanded, (host) => host.type === 'button' && host.props &&
      String(host.props.className).includes('dshnotify-select') && String(host.props['aria-pressed']) === 'false' &&
      collectText(host).join('').includes('提醒中'))
    assert.ok(muteBtn, '找不到未静音会话的「提醒中」按钮')
    muteBtn.props.onClick() // 走真实 onClick → saveMuted(['sess-a']) → POST mutedAdd → 409 → 重载
    await root.settle()
    await delay(150)
    const after = await root.settle()
    const mutedBtn = findHost(after, (host) => host.type === 'button' && host.props &&
      String(host.props.className).includes('dshnotify-select') && String(host.props['aria-pressed']) === 'true')
    assert.equal(mutedBtn, null, '409 重载后被拒的会话不得仍显示为「免打扰中」')
    const reminding = findHost(after, (host) => host.type === 'button' && host.props &&
      String(host.props.className).includes('dshnotify-select') && String(host.props['aria-pressed']) === 'false')
    assert.ok(reminding, '重载后应回到宿主真值「提醒中」状态')
    assert.ok(collectText(reminding).join('').includes('提醒中'))
    assert.equal(configGets, 2, 'mutedSessions 的 409 也必须触发一次配置重载 GET')
    const firstGetBlock = calls.filter((c) => c.method === 'GET' && c.url.includes('/config'))
    assert.equal(firstGetBlock.length, 2)
    const ambiguousPosts = calls.filter((c) => c.method === 'POST' && c.url.includes('/config') && c.body &&
      (() => { try { const b = JSON.parse(c.body); return Array.isArray(b.mutedAdd) || Array.isArray(b.mutedRemove) } catch { return false } })() && !('languageEffective' in JSON.parse(c.body)))
    assert.equal(ambiguousPosts.length, 1, '被拒的 mutedAdd 不应被自动保存重发')
    assert.deepEqual(JSON.parse(ambiguousPosts[0].body), { mutedAdd: ['sess-a'], baseRev: 3 })
  } finally {
    fakeSessionsById = prevSessions
    fakeWorkspacesSnap = prevWorkspaces
    globalThis.fetch = prevFetch
    if (root) root.unmount()
  }
})

test('F15 客户端 409 后重载期间的新编辑：保留新编辑（叠在宿主真值上），只自动保存新差量且用新 rev', async () => {
  const calls = []
  let configGets = 0
  let releaseReloadGet = null
  let serverRev = 7 // 另一处视图已把服务器 rev 推到 7；客户端初始 GET 看到的是旧快照 rev=4
  const prevFetch = globalThis.fetch
  const hostBefore = { ...BASE_CONFIG, rev: 4, types: [], typesMode: 'all' }
  const hostAfter = { ...BASE_CONFIG, rev: 7, types: [], typesMode: 'all' }
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    calls.push({ url: u, method, body: opts && opts.body })
    if (!u.includes('/config')) return basicFetchReply(u)
    if (method === 'POST') {
      const b = JSON.parse(opts.body || '{}')
      if ('languageEffective' in b) return statusJson(200, { ...hostAfter })
      if (b.baseRev !== serverRev) return statusJson(409, { ok: false, conflict: true, rev: serverRev })
      serverRev += 1
      return statusJson(200, { ...hostAfter, rev: serverRev, persisted: true, warnings: [] })
    }
    configGets += 1
    if (configGets === 1) return statusJson(200, hostBefore)
    // 第二次 GET 是 409 重载：先挂起，等测试在重载途中插入一次新的 UI 编辑，再放行宿主真值。
    return new Promise((resolveOut) => { releaseReloadGet = () => resolveOut(statusJson(200, hostAfter)) })
  }
  const root = createRoot(panel, {})
  try {
    const first = await root.settle()
    const successToggle = findKindToggle(first, '任务完成')
    assert.ok(successToggle)
    successToggle.props.onChange() // 第一次编辑（会被 409 拒绝）：关掉「任务完成」
    await root.settle()
    await delay(650) // 自动保存 → 409 → 触发重载 GET（挂起）
    const midReload = await root.settle() // 409 的 setReloadTick 在此次渲染里生效并发出重载 GET
    assert.equal(typeof releaseReloadGet, 'function', '前置：应已发起 409 后的配置重载 GET 且被挂起')
    // 重载 GET 尚未返回，用户又改了一个类型（新编辑）：关掉「出错」。
    const errorToggle = findKindToggle(midReload, '出错')
    assert.ok(errorToggle, '重载途中应仍可渲染类型开关')
    errorToggle.props.onChange()
    // 同时改一个换算型普通字段（审批等待秒数 6→9）：验证新编辑覆盖不只对 types 生效，
    // 且 graceSeconds→approvalGraceMs 的 state/config 映射在重载叠加时正确。
    const graceInput = findHost(midReload, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '审批等待（秒）')
    assert.ok(graceInput, '重载途中应仍可渲染审批等待秒数输入框')
    graceInput.props.onChange({ target: { value: '9' } })
    await root.settle()
    // 放行宿主真值（全部类型开启、rev=7）。
    releaseReloadGet()
    const afterReload = await root.settle()
    const successAfter = findKindToggle(afterReload, '任务完成')
    const errorAfter = findKindToggle(afterReload, '出错')
    assert.equal(successAfter.props.checked, true, '被拒的旧差量（关任务完成）必须被宿主真值覆盖回开启')
    assert.equal(errorAfter.props.checked, false, '409 后重载期间的新编辑（关出错）必须保留')
    const graceAfter = findHost(afterReload, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '审批等待（秒）')
    assert.equal(String(graceAfter.props.value), '9', '重载途中改的审批等待秒数（换算型字段）也必须保留')
    // 自动保存 effect 应在保留新编辑后按新 rev 只补发新差量。
    await delay(650)
    await root.settle()
    const savePosts = calls.filter((c) => c.method === 'POST' && c.url.includes('/config') && c.body &&
      !(() => { try { return 'languageEffective' in JSON.parse(c.body) } catch { return false } })())
    const parsed = savePosts.map((c) => JSON.parse(c.body))
    assert.equal(parsed.length, 2, '应恰有两次保存 POST：首次被拒的 409 + 重载后补发新编辑（被拒差量不得重发）')
    assert.deepEqual(parsed[0], { typesDelta: { success: false }, baseRev: 4 }, '首次保存带旧 rev=4')
    assert.deepEqual(parsed[1], { typesDelta: { error: false }, approvalGraceMs: 9000, baseRev: 7 }, '重载后只补发新编辑差量（类型差量 + 审批秒数），并用新 rev=7')
    assert.equal(configGets, 2, '只应重载一次')
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── B4/F8 客户端：清空历史失败（Host 回 persisted:false）→ 提示 clearFailed 且列表仍保留 ─────────
test('B4/F8 客户端：清空历史收到 persisted:false → 显示「清空历史失败，记录仍保留」且不假清空列表', async () => {
  const prevFetch = globalThis.fetch
  const items = [
    { kind: 'success', title: '任务完成 · 保留甲', ts: 1700000000000 },
    { kind: 'error', title: '出错 · 保留乙', ts: 1700000001000 },
  ]
  let clearPosts = 0
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    if (u.includes('/history') && method === 'POST') {
      clearPosts += 1
      // Host 新版真实失败形状：写盘失败时回真实列表 + persisted:false。
      return statusJson(200, { enabled: true, items, persisted: false })
    }
    if (u.includes('/history')) return statusJson(200, { enabled: true, items, readFailed: false })
    if (u.includes('/config')) {
      if (method === 'POST') {
        const b = JSON.parse(opts.body || '{}')
        if ('languageEffective' in b) return statusJson(200, { ...BASE_CONFIG, rev: 0 })
      }
      return statusJson(200, { ...BASE_CONFIG, rev: 0 })
    }
    return basicFetchReply(u)
  }
  const root = createRoot(panel, {})
  try {
    const first = await root.settle()
    assert.ok(collectText(first).join('\n').includes('保留甲'), '前置：两条历史都应渲染')
    assert.ok(collectText(first).join('\n').includes('保留乙'))
    const clearBtn1 = findHost(first, (host) => host.type === 'button' && collectText(host).join('').includes('清空历史'))
    assert.ok(clearBtn1, '找不到「清空历史」按钮')
    clearBtn1.props.onClick() // 第一次：进入二次确认态
    const confirming = await root.settle()
    const clearBtn2 = findHost(confirming, (host) => host.type === 'button' && collectText(host).join('').includes('再点一次确认清空'))
    assert.ok(clearBtn2, '第一次点击后应进入确认态')
    clearBtn2.props.onClick() // 第二次：真正 POST clear → Host 回 persisted:false
    await delay(50)
    const after = await root.settle()
    const text = collectText(after).join('\n')
    assert.equal(clearPosts, 1, '确认后应发出一次清空 POST')
    assert.ok(text.includes('清空历史失败，记录仍保留'), 'persisted:false 必须显示 clearFailed 提示（不能静默当成功）')
    assert.ok(text.includes('保留甲') && text.includes('保留乙'), '失败后历史列表必须原样保留，不得假清空')
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── F14 客户端时机：开启门控后首探针未到（dnd.at=0）→ 待首探针结果到达自动刷新一次 /status ──
test('F14 客户端：保存开启门控后首探针未到显示未知，待首探针到达后自动重拉 /status 更新为「关」', async () => {
  const prevFetch = globalThis.fetch
  let statusCalls = 0
  const hostHealthy = { health: { level: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常' }
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    if (u.includes('/config')) {
      if (method === 'POST') {
        const b = JSON.parse(opts.body || '{}')
        if ('languageEffective' in b) return statusJson(200, { ...BASE_CONFIG, rev: 0 })
        return statusJson(200, { ...BASE_CONFIG, rev: 1, respectSystemDnd: true, persisted: true, warnings: [] })
      }
      return statusJson(200, { ...BASE_CONFIG, rev: 0 })
    }
    if (u.includes('/status')) {
      statusCalls += 1
      if (statusCalls === 1) return statusJson(200, { ...hostHealthy }) // 挂载时门控未开：无 dnd 字段
      if (statusCalls === 2) return statusJson(200, { ...hostHealthy, dnd: { active: null, profile: null, source: 'none', at: 0 } }) // 保存后立即拉：首探针未到
      return statusJson(200, { ...hostHealthy, dnd: { active: false, profile: null, source: 'wnf', at: 1700000000000 } }) // 轮询：首探针已到
    }
    return basicFetchReply(u)
  }
  const root = createRoot(panel, {})
  try {
    const first = await root.settle()
    assert.equal(statusCalls, 1, '前置：挂载时拉一次 /status')
    const dndToggle = findHost(first, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '系统免打扰时静音语音/自定义提示音')
    assert.ok(dndToggle, '找不到系统免打扰门控开关')
    dndToggle.props.onChange()
    await root.settle()
    await delay(650) // 自动保存 400ms + 保存后立即拉 /status（此时 at=0）
    const mid = await root.settle()
    const midText = collectText(mid).join('\n')
    assert.equal(statusCalls, 2, '保存成功后应立刻重拉一次 /status')
    assert.ok(midText.includes('系统免打扰：未知'), '首探针未到应显示未知（而非伪造开/关）：' + midText.split('\n').filter((l) => l.includes('系统免打扰')).join(' | '))
    await delay(1400) // 等客户端轮询定时器（1200ms）触发的 /status 返回首探针结果
    const done = await root.settle()
    const doneText = collectText(done).join('\n')
    assert.ok(statusCalls >= 3, '首探针到达后客户端应再自动刷新一次 /status（实际调用数 ' + statusCalls + '）')
    assert.ok(doneText.includes('系统免打扰：关'), '轮询拿到 active=false 后状态行应更新为「系统免打扰：关」：' + doneText.split('\n').filter((l) => l.includes('系统免打扰')).join(' | '))
    assert.ok(!doneText.includes('系统免打扰：未知'), '首探针已到，不得仍停留在未知')
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── task-9：F15 409 对象字段按叶子差量叠加（被拒子键不得复活/重发）──────────────────────
test('F15 409 对象子键（customSounds）：被拒 success 不复活，重载期间新改的 approval 保留并只补发新子键（新 rev）', async () => {
  const prevFetch = globalThis.fetch
  const calls = []
  let configGets = 0
  let releaseReloadGet = null
  let serverRev = 9 // 另一处视图已把服务器 rev 推到 9；客户端初始 GET 看到旧快照 rev=4
  const hostBefore = { ...BASE_CONFIG, rev: 4, sounds: {}, customSounds: {} }
  // 宿主真值里 customSounds 已有另一视图写入的 error 子键（验证叠加在非空对象上也正确）。
  const hostAfter = { ...BASE_CONFIG, rev: 9, sounds: {}, customSounds: { error: 'C:\\host\\err.wav' } }
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    calls.push({ url: u, method, body: opts && opts.body })
    if (!u.includes('/config')) return basicFetchReply(u)
    if (method === 'POST') {
      const b = JSON.parse(opts.body || '{}')
      if ('languageEffective' in b) return statusJson(200, { ...hostAfter })
      if (b.baseRev !== serverRev) return statusJson(409, { ok: false, conflict: true, rev: serverRev })
      serverRev += 1
      return statusJson(200, { ...hostAfter, rev: serverRev, persisted: true, warnings: [] })
    }
    configGets += 1
    if (configGets === 1) return statusJson(200, hostBefore)
    // 409 重载 GET：挂起，等测试在重载途中改另一子键后再放行宿主真值。
    return new Promise((resolveOut) => { releaseReloadGet = () => resolveOut(statusJson(200, hostAfter)) })
  }
  const findCustomInput = (tree, label) => findHost(tree, (host) => host.type === 'input' && host.props && host.props['aria-label'] === label)
  const SUCCESS_LABEL = '任务完成本地音频文件路径'
  const APPROVAL_LABEL = '需要批准本地音频文件路径'
  const ERROR_LABEL = '出错本地音频文件路径'
  const root = createRoot(panel, {})
  try {
    const first = await root.settle()
    const input0 = findCustomInput(first, SUCCESS_LABEL)
    assert.ok(input0, '找不到任务完成本地音频输入框')
    input0.props.onChange({ target: { value: 'C:\\a\\x.wav' } })
    const typed = await root.settle()
    const input1 = findCustomInput(typed, SUCCESS_LABEL)
    assert.equal(input1.props.value, 'C:\\a\\x.wav', '前置：输入值已进入 state')
    input1.props.onBlur({ target: { value: 'C:\\a\\x.wav' } }) // saveCustomSounds → 被拒 409
    await root.settle()
    await delay(40)
    const mid = await root.settle()
    assert.equal(typeof releaseReloadGet, 'function', '前置：409 后应发起重载 GET 并挂起')
    // 重载 GET 挂起期间：用户改另一个子键（approval），不 blur、不等自动保存。
    const approvalInput = findCustomInput(mid, APPROVAL_LABEL)
    assert.ok(approvalInput, '找不到需要批准本地音频输入框')
    approvalInput.props.onChange({ target: { value: 'C:\\b\\y.wav' } })
    await root.settle()
    // 放行宿主真值（customSounds 只有另一视图写入的 error 子键）。
    releaseReloadGet()
    const afterReload = await root.settle()
    assert.equal(findCustomInput(afterReload, SUCCESS_LABEL).props.value, '', '被拒的 success 子键必须回到宿主真值（空），不得复活')
    assert.equal(findCustomInput(afterReload, APPROVAL_LABEL).props.value, 'C:\\b\\y.wav', '重载期间新改的 approval 子键必须保留')
    assert.equal(findCustomInput(afterReload, ERROR_LABEL).props.value, 'C:\\host\\err.wav', '宿主真值的 error 子键必须保留')
    // 等自动保存（400ms）补发新差量。
    await delay(650)
    await root.settle()
    const savePosts = calls.filter((c) => c.method === 'POST' && c.url.includes('/config') && c.body &&
      !(() => { try { return 'languageEffective' in JSON.parse(c.body) } catch { return false } })())
    const parsed = savePosts.map((c) => JSON.parse(c.body))
    assert.equal(parsed.length, 2, '应恰有两次保存 POST：首次被拒 409 + 重载后补发新编辑')
    assert.deepEqual(parsed[0], { customSounds: { success: 'C:\\a\\x.wav' }, baseRev: 4 }, '首次保存只含被拒 success 子键、旧 rev=4')
    assert.deepEqual(parsed[1], { customSounds: { approval: 'C:\\b\\y.wav' }, baseRev: 9 }, '重载后只补发新改的 approval 子键（不得复活 success），用新 rev=9')
    assert.equal(configGets, 2, '应只重载一次')
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── task-32 真机回归：状态行 DOM 结构与动作组样式（配合 status-layout.test.mjs 的 CSS/宽度推演）──
test('task-32：渲染出的「通知状态」行带 dshnotify-statusrow；动作组 flex:0 1 auto/wrap/maxWidth 100% 且不再 flexShrink:0；普通行不误加', async () => {
  const { root, tree } = await mountSettings('panel')
  try {
    const statusRow = findHost(tree, (host) => host.type === 'div' &&
      String(host.props && host.props.className || '').split(/\s+/).includes('dshnotify-statusrow'))
    assert.ok(statusRow, '通知状态行必须带 dshnotify-statusrow class')
    const rowClasses = String(statusRow.props.className).split(/\s+/)
    assert.ok(rowClasses.includes('dshnotify-row'), '状态行仍保留通用 dshnotify-row 基础样式/边框行为')
    assert.equal(statusRow.children.length, 2, '状态行结构应为 [左侧说明列, 右侧动作组]')

    const actionGroup = statusRow.children[1]
    assert.ok(actionGroup && actionGroup.host, '第二列动作组必须是真实 host 节点')
    const style = actionGroup.props.style || {}
    assert.equal(style.display, 'flex')
    assert.equal(style.gap, 8)
    assert.equal(style.flex, '0 1 auto', '动作组可随容器收缩，不再 flex:0 0 auto')
    assert.equal(style.flexWrap, 'wrap', '动作组内按钮允许换行')
    assert.equal(style.justifyContent, 'flex-end', '按钮组右对齐')
    assert.equal(style.minWidth, 0, '动作组允许收缩到容器宽度以下参与换行')
    assert.equal(style.maxWidth, '100%', '动作组最大宽度不超过行内容区')
    assert.equal(style.marginLeft, 'auto', '动作组换到下一行时靠右')
    assert.equal(style.flexShrink, undefined, '不再有 flexShrink:0 的旧内联样式')

    const buttons = actionGroup.children.filter((child) => child && child.host && child.type === 'button')
    assert.ok(buttons.length >= 3, '默认健康态应有主按钮 + 导出诊断 + 报告问题，实际 ' + buttons.length)
    for (const b of buttons) {
      assert.ok(String(b.props.className).includes('dshnotify-save'), '动作按钮继续使用 dshnotify-save（white-space:nowrap）')
    }
    // 代入实际中文字符串（默认 zh-CN）：三个按钮都带真实 label，说明按钮组并非空壳。
    const labels = buttons.map((b) => collectText(b).join(''))
    assert.ok(labels.every((s) => s.trim().length > 0), '每个动作按钮都应有可见文案，实际：' + labels.join(' | '))
    assert.ok(labels.some((s) => s.includes('重新检查') || s.includes('发送测试通知')), '应含主状态动作（检查或测试通知），实际：' + labels.join(' | '))
    assert.ok(labels.some((s) => s.includes('导出诊断')))
    assert.ok(labels.some((s) => s.includes('报告问题')))

    // 其它设置行（如示例提醒）仍是普通 dshnotify-row，不套状态行换行规则。
    const exampleRow = findHost(tree, (host) => host.type === 'div' && String(host.props && host.props.className) === 'dshnotify-row' &&
      collectText(host).join(' ').includes('示例提醒'))
    assert.ok(exampleRow, '普通行「示例提醒」应存在且仅用 dshnotify-row')
    assert.equal(String(exampleRow.props.className).includes('dshnotify-statusrow'), false, '不得把全部行改成状态行')
  } finally {
    root.unmount()
  }
})

// ── task-9：同类对象字段 sounds 也按叶子差量叠加（不是只修 customSounds）──────────────────────
test('F15 409 对象子键（sounds）：被拒 success 音效不复活，重载期间新改的 error 音效保留并只补发新子键（新 rev）', async () => {
  const prevFetch = globalThis.fetch
  const calls = []
  let configGets = 0
  let releaseReloadGet = null
  let serverRev = 9
  const hostBefore = { ...BASE_CONFIG, rev: 4, sounds: {}, customSounds: {} }
  const hostAfter = { ...BASE_CONFIG, rev: 9, sounds: { approval: 'Notification.Default' }, customSounds: {} }
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    calls.push({ url: u, method, body: opts && opts.body })
    if (!u.includes('/config')) return basicFetchReply(u)
    if (method === 'POST') {
      const b = JSON.parse(opts.body || '{}')
      if ('languageEffective' in b) return statusJson(200, { ...hostAfter })
      if (b.baseRev !== serverRev) return statusJson(409, { ok: false, conflict: true, rev: serverRev })
      serverRev += 1
      return statusJson(200, { ...hostAfter, rev: serverRev, persisted: true, warnings: [] })
    }
    configGets += 1
    if (configGets === 1) return statusJson(200, hostBefore)
    return new Promise((resolveOut) => { releaseReloadGet = () => resolveOut(statusJson(200, hostAfter)) })
  }
  const findSoundTrigger = (tree, label) => findHost(tree, (host) => host.type === 'button' && host.props &&
    host.props['aria-haspopup'] === 'listbox' && host.props['aria-label'] === label && String(host.props.className).includes('dshnotify-select'))
  const pickSound = async (tree, kindLabel, optionTitle) => {
    const trigger = findSoundTrigger(tree, kindLabel)
    assert.ok(trigger, '找不到提示音下拉：' + kindLabel)
    trigger.props.onClick({ currentTarget: null })
    const opened = await root.settle()
    const option = findHost(opened, (host) => host.type === 'button' && host.props && host.props.role === 'option' && host.props.title === optionTitle)
    assert.ok(option, '找不到选项：' + optionTitle)
    option.props.onClick()
    return root.settle()
  }
  const root = createRoot(panel, {})
  try {
    let tree = await root.settle()
    // 第一次改 success 的提示音（IM→Default）：自动保存被 409 拒绝。
    tree = await pickSound(tree, '任务完成', '默认')
    await delay(650)
    tree = await root.settle()
    assert.equal(typeof releaseReloadGet, 'function', '前置：409 后应发起重载 GET 并挂起')
    // 重载 GET 挂起期间：用户改另一个子键 error 的提示音（IM→None）。
    tree = await pickSound(tree, '出错', '静音')
    releaseReloadGet()
    const afterReload = await root.settle()
    // 被拒的 success 必须回宿主真值（宿主无 success → 默认显示「消息」），error 新编辑保留为「静音」。
    assert.ok(collectText(findSoundTrigger(afterReload, '任务完成')).join('').includes('消息'), '被拒的 success 音效（默认）不得复活，应显示宿主真值「消息」')
    assert.ok(collectText(findSoundTrigger(afterReload, '出错')).join('').includes('静音'), '重载期间新改的 error 音效「静音」必须保留')
    assert.ok(collectText(findSoundTrigger(afterReload, '需要批准')).join('').includes('默认'), '宿主真值的 approval 音效「默认」必须保留')
    await delay(650)
    await root.settle()
    const savePosts = calls.filter((c) => c.method === 'POST' && c.url.includes('/config') && c.body &&
      !(() => { try { return 'languageEffective' in JSON.parse(c.body) } catch { return false } })())
    const parsed = savePosts.map((c) => JSON.parse(c.body))
    assert.equal(parsed.length, 2, '应恰有两次保存 POST：首次被拒 409 + 重载后补发新编辑；实际 ' + JSON.stringify(parsed))
    assert.deepEqual(parsed[0], { sounds: { success: 'Notification.Default' }, baseRev: 4 }, '首次保存只含被拒的 success 叶子、旧 rev=4')
    assert.deepEqual(parsed[1], { sounds: { error: 'None' }, baseRev: 9 }, '重载后只补发新改的 error 叶子（不得复活 success），用新 rev=9')
    assert.equal(configGets, 2, '应只重载一次')
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── task-9 保护：连续 409 收敛 + 沿用最初发送时边界（不要因第二个 409 把新编辑并进快照）──────────
test('F15 连续 409 收敛：重载在飞时新编辑的保存再遇 409 → 沿用最初发送边界重拉，新编辑最终只补发一次（新 rev）', async () => {
  const prevFetch = globalThis.fetch
  const calls = []
  let configGets = 0
  let serverRev = 7
  const reloadResolvers = []
  const hostBefore = { ...BASE_CONFIG, rev: 4, types: [], typesMode: 'all', approvalGraceMs: 6000 }
  const hostAfter = { ...BASE_CONFIG, rev: 7, types: [], typesMode: 'all', approvalGraceMs: 6000 }
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    calls.push({ url: u, method, body: opts && opts.body })
    if (!u.includes('/config')) return basicFetchReply(u)
    if (method === 'POST') {
      const b = JSON.parse(opts.body || '{}')
      if ('languageEffective' in b) return statusJson(200, { ...hostAfter })
      if (b.baseRev !== serverRev) return statusJson(409, { ok: false, conflict: true, rev: serverRev })
      serverRev += 1
      return statusJson(200, { ...hostAfter, rev: serverRev, persisted: true, warnings: [] })
    }
    configGets += 1
    if (configGets === 1) return statusJson(200, hostBefore)
    return new Promise((resolveOut) => { reloadResolvers.push((payload) => resolveOut(statusJson(200, payload || hostAfter))) })
  }
  const root = createRoot(panel, {})
  try {
    const first = await root.settle()
    findKindToggle(first, '任务完成').props.onChange() // 第一次编辑：关任务完成
    await root.settle()
    await delay(650) // POST1（types success off，baseRev=4）→ 409 → 重载 GET #1 挂起
    let tree = await root.settle()
    assert.equal(configGets, 2, '前置：第一次 409 应触发重载 GET #1')
    assert.equal(reloadResolvers.length, 1, '前置：GET #1 应处于挂起状态')
    // GET #1 仍挂起时改审批秒数 6→9；400ms 后自动保存仍用旧 revRef=4 → 再 409 → 触发 GET #2
    const graceInput = findHost(tree, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '审批等待（秒）')
    assert.ok(graceInput, '找不到审批等待输入框')
    graceInput.props.onChange({ target: { value: '9' } })
    await root.settle()
    await delay(650)
    tree = await root.settle()
    assert.ok(configGets >= 3, '第二次 409 应再次触发重载 GET（连续 409 继续收敛），实际 configGets=' + configGets)
    // 只放行最后一个 GET（GET #1 的 alive 已失效会被忽略）；返回宿主真值 rev7。
    reloadResolvers[reloadResolvers.length - 1](hostAfter)
    await delay(20)
    const after = await root.settle()
    assert.equal(findKindToggle(after, '任务完成').props.checked, true, '被拒的旧差量（关任务完成）必须被宿主真值覆盖回开启')
    const graceAfter = findHost(after, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '审批等待（秒）')
    assert.equal(String(graceAfter.props.value), '9', '连续 409 收敛后，在途新编辑（审批秒数 9）仍必须保留')
    await delay(650)
    await root.settle()
    const savePosts = calls.filter((c) => c.method === 'POST' && c.url.includes('/config') && c.body &&
      !(() => { try { return 'languageEffective' in JSON.parse(c.body) } catch { return false } })())
    const parsed = savePosts.map((c) => JSON.parse(c.body))
    assert.equal(parsed.length, 3, '应恰有 3 次保存 POST：POST1 被拒 + 在飞 POST2 再被拒 + 收敛后只补发新编辑；实际 ' + JSON.stringify(parsed))
    assert.deepEqual(parsed[0], { typesDelta: { success: false }, baseRev: 4 })
    assert.deepEqual(parsed[1], { typesDelta: { success: false }, approvalGraceMs: 9000, baseRev: 4 }, '在飞 POST2 仍带旧 rev=4 与两处本地差量')
    assert.deepEqual(parsed[2], { approvalGraceMs: 9000, baseRev: 7 }, '收敛后只补发新编辑，用最新 rev=7')
    assert.equal(findKindToggle(await root.settle(), '任务完成').props.checked, true)
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── task-9 保护：陈旧回执（rev 已被成功响应推进）不回滚本地，未入基线的差量按新 rev 自动重试──────────
test('F15 陈旧 409 回执：前一个保存成功后旧请求才回 409 → 不触发重载丢弃，未入基线的新编辑按新 rev 自动补发', async () => {
  const prevFetch = globalThis.fetch
  const calls = []
  const postResolvers = []
  let configGets = 0
  const hostInitial = { ...BASE_CONFIG, rev: 4, types: [], typesMode: 'all', approvalGraceMs: 6000 }
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    calls.push({ url: u, method, body: opts && opts.body })
    if (!u.includes('/config')) return basicFetchReply(u)
    if (method === 'POST') {
      const b = JSON.parse(opts.body || '{}')
      if ('languageEffective' in b) return statusJson(200, { ...hostInitial })
      return new Promise((resolveOut) => {
        postResolvers.push({ body: b, resolve: (status, payload) => resolveOut(statusJson(status, payload)) })
      })
    }
    configGets += 1
    return statusJson(200, hostInitial)
  }
  const root = createRoot(panel, {})
  try {
    const first = await root.settle()
    findKindToggle(first, '任务完成').props.onChange() // 编辑 A：关任务完成
    await root.settle()
    await delay(650) // POST1 发出并挂起
    assert.equal(postResolvers.length, 1, '前置：POST1 应已发出并挂起')
    assert.deepEqual(postResolvers[0].body, { typesDelta: { success: false }, baseRev: 4 })
    let tree = await root.settle()
    // POST1 仍未回包时编辑 B：关出错 → 400ms 后 POST2 也发出（仍用旧 rev=4，两处差量）
    findKindToggle(tree, '出错').props.onChange()
    await root.settle()
    await delay(500)
    tree = await root.settle()
    assert.equal(postResolvers.length, 2, '前置：在途编辑 B 应触发第二个保存 POST')
    assert.deepEqual(postResolvers[1].body, { typesDelta: { success: false, error: false }, baseRev: 4 })
    // POST1 先成功（rev=5）：基线只推进 A；revRef 前进到 5。
    postResolvers[0].resolve(200, { rev: 5, persisted: true, warnings: [] })
    await delay(20)
    await root.settle()
    // 旧请求 POST2 才回 409：sentRev=4 !== revRef=5 → 陈旧回执，不得重载丢弃 B，应按 rev=5 重试 B。
    postResolvers[1].resolve(409, { ok: false, conflict: true, rev: 5 })
    await delay(20)
    await root.settle()
    await delay(650)
    await root.settle()
    assert.equal(postResolvers.length, 3, '陈旧 409 后应自动按新 rev 补发未入基线的差量，实际 POST 数=' + postResolvers.length)
    assert.deepEqual(postResolvers[2].body, { typesDelta: { error: false }, baseRev: 5 }, '只重试 B（error false），baseRev 用已推进的 5')
    postResolvers[2].resolve(200, { rev: 6, persisted: true, warnings: [] })
    await delay(20)
    const after = await root.settle()
    assert.equal(configGets, 1, '陈旧回执不得触发配置重载 GET')
    assert.equal(findKindToggle(after, '任务完成').props.checked, false, 'A 已成功保存，保持关闭')
    assert.equal(findKindToggle(after, '出错').props.checked, false, 'B 的新编辑保留（未因陈旧回执被吞）')
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── task-9：F15 409 冲突边界取 POST 发送时快照（RTT 内的新编辑不得被吞）──────────────────────
test('F15 409 在途编辑边界：POST 挂起期间改的另一字段不被吞，409 重载后保留并只补发新差量（新 rev）', async () => {
  const prevFetch = globalThis.fetch
  const calls = []
  let configGets = 0
  let serverRev = 7 // 另一处视图已把服务器 rev 推到 7；客户端初始 GET 看到旧快照 rev=4
  let releaseFirstPost = null
  const hostBefore = { ...BASE_CONFIG, rev: 4, types: [], typesMode: 'all', approvalGraceMs: 6000 }
  const hostAfter = { ...BASE_CONFIG, rev: 7, types: [], typesMode: 'all', approvalGraceMs: 6000 }
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    calls.push({ url: u, method, body: opts && opts.body })
    if (!u.includes('/config')) return basicFetchReply(u)
    if (method === 'POST') {
      const b = JSON.parse(opts.body || '{}')
      if ('languageEffective' in b) return statusJson(200, { ...hostAfter })
      if (b.baseRev !== serverRev) {
        // 首次保存（旧 rev=4）挂起，模拟 RTT 内用户继续编辑；由测试手动放行 409。
        if (typeof releaseFirstPost !== 'function') {
          return new Promise((resolveOut) => { releaseFirstPost = () => resolveOut(statusJson(409, { ok: false, conflict: true, rev: serverRev })) })
        }
        return statusJson(409, { ok: false, conflict: true, rev: serverRev })
      }
      serverRev += 1
      return statusJson(200, { ...hostAfter, rev: serverRev, persisted: true, warnings: [] })
    }
    configGets += 1
    return statusJson(200, configGets === 1 ? hostBefore : hostAfter)
  }
  const root = createRoot(panel, {})
  try {
    const first = await root.settle()
    const successToggle = findKindToggle(first, '任务完成')
    assert.ok(successToggle, '找不到任务完成类型开关')
    successToggle.props.onChange() // 第一次编辑（将被 409 拒绝）：关掉任务完成
    await root.settle()
    await delay(650) // 自动保存发出并被挂起
    assert.equal(typeof releaseFirstPost, 'function', '前置：第一次保存 POST 应已发出并挂起')
    const pendingTree = await root.settle()
    // POST 还在途（尚未回 409）→ 用户改另一字段：审批等待 6→9
    const graceInput = findHost(pendingTree, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '审批等待（秒）')
    assert.ok(graceInput, '找不到审批等待输入框')
    graceInput.props.onChange({ target: { value: '9' } })
    await root.settle()
    // 才回 409：旧实现把含 grace=9 的当前状态当快照 → 重载时会把 9 也吞掉。
    releaseFirstPost()
    await delay(30)
    const afterReload = await root.settle()
    const successAfter = findKindToggle(afterReload, '任务完成')
    const graceAfter = findHost(afterReload, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '审批等待（秒）')
    assert.equal(successAfter.props.checked, true, '被拒的旧差量（关任务完成）必须被宿主真值覆盖回开启')
    assert.equal(String(graceAfter.props.value), '9', 'POST 在途 RTT 内改的另一字段（审批秒数 9）必须保留，不得被 409 快照吞掉')
    await delay(650) // 重载后自动补发新编辑
    await root.settle()
    const savePosts = calls.filter((c) => c.method === 'POST' && c.url.includes('/config') && c.body &&
      !(() => { try { return 'languageEffective' in JSON.parse(c.body) } catch { return false } })())
    const parsed = savePosts.map((c) => JSON.parse(c.body))
    assert.equal(parsed.length, 2, '应恰有两次保存 POST：被拒的首次保存 + 重载后补发新编辑')
    assert.deepEqual(parsed[0], { typesDelta: { success: false }, baseRev: 4 }, '首次保存含旧差量与旧 rev=4')
    assert.deepEqual(parsed[1], { approvalGraceMs: 9000, baseRev: 7 }, '重载后只补发 RTT 内新编辑，用新 rev=7（不重发被拒 typesDelta）')
    assert.equal(configGets, 2, '应只重载一次')
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── WS3 P1：保存错误结构化 key（六语下重试按钮不丢；saveMuted 成功清错）────────────────────
test('P1：zh-Hant/ja/ko/ru 下保存失败必显示重试按钮，saveMuted 成功必清错', async () => {
  const clientSrc = readFileSync(CLIENT_PATH, 'utf8')
  const b0 = clientSrc.indexOf('// === I18N STRINGS BEGIN ===')
  const b1 = clientSrc.indexOf('// === I18N STRINGS END ===')
  assert.ok(b0 >= 0 && b1 > b0, '找不到 client 词表块')
  // 从 client.js 抽出六语词表，按各语言真实译文断言（不复制文案）
  const STR = new Function(clientSrc.slice(clientSrc.indexOf('\n', b0) + 1, b1) + '\nreturn STRINGS_UI;')()
  const prevFetch = globalThis.fetch
  const prevSessions = fakeSessionsById
  const prevWorkspaces = fakeWorkspacesSnap
  fakeSessionsById = { 'sess-ws3': { title: '待静音会话', updatedAt: 2000 }, 'sess-ws3b': { title: '第二条会话', updatedAt: 1000 } }
  fakeWorkspacesSnap = {
    items: [{ workspaceId: 'ws-ws3', title: '精修组', sessionIds: ['sess-ws3', 'sess-ws3b'] }],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  }
  let failSave = true
  const baseFetch = makeFetch({ ...BASE_CONFIG }, [])
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    if (u.includes('/config') && method === 'POST') {
      const b = JSON.parse(opts.body || '{}')
      if ('languageEffective' in b) return response({ persisted: true })
      if (failSave) return response({ persisted: false })
      return response({ persisted: true, rev: 1 })
    }
    return baseFetch(url, opts)
  }
  const findRetry = (tree) => findHost(tree, (host) => host.type === 'button' && host.props &&
    String(host.props.className).includes('dshnotify-savebar-retry'))
  const findLangTrigger = (tree) => findHost(tree, (host) => host.type === 'button' && host.props &&
    host.props['aria-haspopup'] === 'listbox')
  const root = createRoot(panel, {})
  let tree = null
  let curLoc = 'zh'
  try {
    tree = await root.settle()
    const pickLang = async (loc) => {
      const trigger = findLangTrigger(tree)
      assert.ok(trigger, '找不到语言下拉触发器')
      trigger.props.onClick({ currentTarget: null })
      const opened = await root.settle()
      // 选项文案按「当前界面语言」的词典取值（各语言包对同一语言的写法可能不同）
      const label = STR[curLoc]['ui.lang.name.' + (loc === 'zh-Hant' ? 'zhHant' : loc)]
      const option = findHost(opened, (host) => host.type === 'button' && host.props && host.props.role === 'option' && host.props.title === label)
      assert.ok(option, '找不到语言选项：' + label)
      option.props.onClick()
      curLoc = loc
      tree = await root.settle()
      await delay(650) // 自动保存 debounce 400ms + 回执
      tree = await root.settle()
    }
    for (const loc of ['zh-Hant', 'ja', 'ko', 'ru']) {
      await pickLang(loc)
      const retry = findRetry(tree)
      assert.ok(retry, loc + '：保存失败后必须显示重试按钮（旧实现按中文子串比对，四语下消失）')
      assert.ok(collectText(tree).join('\n').includes(STR[loc]['ui.err.savePersist']),
        loc + '：保存条应按当前语言显示写盘失败文案')
    }
    // saveMuted 失败 → 错误；再成功一次 → 必须清错（按钮与红色状态一起消失）
    const header = findHost(tree, (host) => host.type === 'button' && host.props &&
      String(host.props.className).includes('dshnotify-wsgroup-toggle'))
    assert.ok(header, '找不到工作区分组折叠按钮')
    header.props.onClick()
    tree = await root.settle()
    const muteOn = findHost(tree, (host) => host.type === 'button' && host.props &&
      String(host.props.className).includes('dshnotify-mutebtn') && host.props['aria-pressed'] === 'false')
    assert.ok(muteOn, '找不到未静音会话的行内按钮')
    muteOn.props.onClick() // 失败（failSave 仍为 true）
    tree = await root.settle()
    assert.ok(findRetry(tree), 'saveMuted 失败也要给重试出口')
    failSave = false
    // 另一条未静音会话：成功保存后必须把上面的错误清掉
    const muteNext = findHost(tree, (host) => host.type === 'button' && host.props &&
      String(host.props.className).includes('dshnotify-mutebtn') && host.props['aria-pressed'] === 'false')
    assert.ok(muteNext, '找不到另一条未静音会话的行内按钮')
    muteNext.props.onClick() // 成功
    tree = await root.settle()
    assert.equal(findRetry(tree), null, 'saveMuted 成功后重试按钮必须消失')
    const bar = findHost(tree, (host) => String(host.props && host.props.className).includes('dshnotify-savebar'))
    assert.ok(bar && !String(bar.props.className).includes('dshnotify-savebar-error'), 'saveMuted 成功后保存条不再处于错误态')
  } finally {
    try {
      const fresh = await root.settle()
      const trigger = findLangTrigger(fresh)
      if (trigger) {
        trigger.props.onClick({ currentTarget: null })
        const opened = await root.settle()
        const zhOption = findHost(opened, (host) => host.type === 'button' && host.props && host.props.role === 'option' &&
          host.props.title === STR[curLoc]['ui.lang.name.zh'])
        if (zhOption) { zhOption.props.onClick(); await root.settle(); await delay(650); await root.settle() }
      }
    } catch { /* ignore */ }
    fakeSessionsById = prevSessions
    fakeWorkspacesSnap = prevWorkspaces
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── WS3 P2：初始 GET /config 失败不把默认值当自动保存基线 ──────────────────────────────
test('P2：初始 GET /config 失败不设自动保存基线，显示错误与重试；未加载前改设置不发保存差量', async () => {
  const prevFetch = globalThis.fetch
  let configGets = 0
  const posts = []
  const baseFetch = makeFetch({ ...BASE_CONFIG }, [])
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    if (u.includes('/config')) {
      if (method === 'POST') { posts.push(opts.body); return response({ persisted: true }) }
      configGets += 1
      if (configGets === 1) throw new Error('network down')
      return response({ ...BASE_CONFIG })
    }
    return baseFetch(url, opts)
  }
  const root = createRoot(panel, {})
  try {
    const failed = await root.settle()
    const text = collectText(failed).join('\n')
    assert.ok(text.includes('设置接口不可用'), '加载失败必须给出明确提示，实际：' + text.slice(0, 200))
    const retry = findHost(failed, (host) => host.type === 'button' && host.props &&
      String(host.props.className).includes('dshnotify-savebar-retry'))
    assert.ok(retry, '加载失败应提供重试按钮')
    // 加载失败后改一个设置：ready 必须仍为 false，不得把未加载的默认值当基线发差量
    const toggle = findHost(failed, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '启用通知提醒')
    assert.ok(toggle, '找不到总开关')
    toggle.props.onChange()
    await root.settle()
    await delay(650)
    assert.equal(posts.length, 0, '配置未加载成功前不得自动保存（会把默认值当已同步基线）')
    // 点重试 = 重新加载配置（不是按默认值保存）
    const getsBeforeRetry = configGets
    retry.props.onClick()
    const reloaded = await root.settle()
    assert.ok(collectText(reloaded).join('\n').includes('示例提醒'), '重试成功后应渲染完整设置页')
    assert.ok(configGets > getsBeforeRetry, '重试必须重新 GET 配置（后台空闲配置轮询可能另有 GET，故只断言增加）')
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── WS3 P2：重命名框键盘 Enter/Escape ─────────────────────────────────────────────
test('P2：重命名框 Enter 保存、Escape 取消并 stopPropagation（不连关设置弹窗）', async () => {
  const prevSessions = fakeSessionsById
  const prevWorkspaces = fakeWorkspacesSnap
  fakeSessionsById = { 'sess-rn': { title: '原会话名', updatedAt: 3000 } }
  fakeWorkspacesSnap = {
    items: [{ workspaceId: 'ws-rn', title: '重命名组', sessionIds: ['sess-rn'] }],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  }
  const { root, tree } = await mountSettings('panel')
  const findInput = (t) => findHost(t, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '会话名称')
  const findNameBtn = (t) => findHost(t, (host) => host.type === 'button' && host.props && String(host.props.className).includes('dshnotify-name-btn'))
  try {
    const expand = findHost(tree, (host) => host.type === 'button' && host.props && String(host.props.className).includes('dshnotify-wsgroup-toggle'))
    assert.ok(expand, '找不到分组折叠按钮')
    expand.props.onClick()
    let cur = await root.settle()
    findNameBtn(cur).props.onClick()
    cur = await root.settle()
    let input = findInput(cur)
    assert.ok(input, '找不到重命名输入框')
    input.props.onChange({ target: { value: '改了一半' } })
    cur = await root.settle()
    input = findInput(cur)
    let stopped = false
    let prevented = false
    input.props.onKeyDown({ key: 'Escape', preventDefault() { prevented = true }, stopPropagation() { stopped = true } })
    cur = await root.settle()
    assert.equal(findInput(cur), null, 'Escape 应关闭编辑框')
    assert.ok(stopped, 'Escape 必须 stopPropagation（否则连设置弹窗一起关）')
    assert.ok(prevented)
    // Enter：名字未改 → 关闭编辑框并提示同名
    findNameBtn(cur).props.onClick()
    cur = await root.settle()
    findInput(cur).props.onKeyDown({ key: 'Enter', preventDefault() { }, stopPropagation() { } })
    cur = await root.settle()
    assert.equal(findInput(cur), null, 'Enter 应保存并关闭编辑框')
    assert.ok(collectText(cur).join('\n').includes('和当前名字相同'), '未改名时 Enter 应提示同名')
  } finally {
    fakeSessionsById = prevSessions
    fakeWorkspacesSnap = prevWorkspaces
    root.unmount()
  }
})

// ── WS3 a11y：工作区标题不再是 div[role=button] 嵌套 button ──────────────────────────
test('a11y：工作区组外层不再是 role=button，折叠区是 button[aria-expanded]，整组静音按钮为兄弟', async () => {
  const prevSessions = fakeSessionsById
  const prevWorkspaces = fakeWorkspacesSnap
  fakeSessionsById = { 'sess-ax': { title: '无障碍会话', updatedAt: 1000 } }
  fakeWorkspacesSnap = {
    items: [{ workspaceId: 'ws-ax', title: '无障碍组', sessionIds: ['sess-ax'] }],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  }
  const { root, tree } = await mountSettings('panel')
  try {
    const group = findHost(tree, (host) => host.type === 'div' && String(host.props && host.props.className).includes('dshnotify-wsgroup'))
    assert.ok(group, '找不到工作区分组容器')
    assert.equal(group.props.role, undefined, '外层容器不得再声明 role=button')
    const toggle = group.children.find((c) => c && c.host && c.type === 'button' && String(c.props.className).includes('dshnotify-wsgroup-toggle'))
    assert.ok(toggle, '折叠区必须是 button.dshnotify-wsgroup-toggle')
    assert.equal(toggle.props['aria-expanded'], 'false')
    assert.ok(toggle.children.every((c) => !c || !c.host || c.type !== 'button'), '折叠按钮内不得再嵌套按钮')
    const muteBtn = group.children.find((c) => c && c.host && c.type === 'button' && String(c.props.className).includes('dshnotify-mini'))
    assert.ok(muteBtn, '整组静音按钮必须是折叠按钮的兄弟节点')
  } finally {
    fakeSessionsById = prevSessions
    fakeWorkspacesSnap = prevWorkspaces
    root.unmount()
  }
})

// ── WS3 复审 Must-Fix 1：自定义音 onBlur trim 后必须写回 state ─────────────────────────
test('复审：自定义音 onBlur 先 trim 并把 trim 后的值写回 state，自动保存不得写回未 trim 旧值', async () => {
  const prevFetch = globalThis.fetch
  const calls = []
  const base = makeFetch({ ...BASE_CONFIG }, calls)
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    if (u.includes('/config') && method === 'POST') {
      calls.push({ url: u, method, body: opts.body })
      return response({ persisted: true, rev: 1 })
    }
    return base(url, opts)
  }
  const root = createRoot(panel, {})
  const findCustomInput = (t) => findHost(t, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '任务完成本地音频文件路径')
  try {
    let tree = await root.settle()
    assert.ok(findCustomInput(tree), '找不到自定义音输入框')
    findCustomInput(tree).props.onChange({ target: { value: '  C:\\a\\x.wav  ' } })
    tree = await root.settle()
    assert.equal(findCustomInput(tree).props.value, '  C:\\a\\x.wav  ', '前置：输入中的原值先进 state')
    findCustomInput(tree).props.onBlur({ target: { value: '  C:\\a\\x.wav  ' } })
    tree = await root.settle()
    assert.equal(findCustomInput(tree).props.value, 'C:\\a\\x.wav', 'onBlur 后 state 必须是 trim 后的值')
    await delay(650) // 等自动保存 debounce：不得再把未 trim 的旧值写回服务端
    await root.settle()
    const bodies = calls.filter((c) => c.method === 'POST' && c.url.includes('/config')).map((c) => JSON.parse(c.body))
    const customPosts = bodies.filter((b) => b.customSounds)
    assert.ok(customPosts.length >= 1, '必须发出自定义音保存，实际：' + JSON.stringify(bodies))
    for (const b of customPosts) {
      assert.equal(b.customSounds.success, 'C:\\a\\x.wav', '服务端只能收到 trim 后的路径，实际：' + JSON.stringify(b))
    }
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── WS3 复审 Must-Fix 2：finishInflight 的非保存错误默认清 saveErrorKey ────────────────
test('复审：finishInflight 非保存错误清掉 saveErrorKey，切语言后不复活重试按钮', async () => {
  const prevFetch = globalThis.fetch
  const base = makeFetch({ ...BASE_CONFIG }, [])
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    const method = (opts && opts.method) || 'GET'
    if (u.includes('/config') && method === 'POST') {
      const b = JSON.parse(opts.body || '{}')
      if ('languageEffective' in b) return response({ persisted: true })
      return response({ persisted: false }) // 制造可重试的保存错误
    }
    if (u.endsWith('/api/dsh-notify/test')) return { ok: false, status: 500, json: async () => ({}) }
    return base(url, opts)
  }
  const root = createRoot(panel, {})
  const findRetry = (t) => findHost(t, (host) => host.type === 'button' && host.props &&
    String(host.props.className).includes('dshnotify-savebar-retry'))
  const findLangTrigger = (t) => findHost(t, (host) => host.type === 'button' && host.props && host.props['aria-haspopup'] === 'listbox')
  try {
    let tree = await root.settle()
    const toggle = findHost(tree, (host) => host.type === 'input' && host.props && host.props['aria-label'] === '在场也提醒')
    assert.ok(toggle, '找不到「在场也提醒」开关')
    toggle.props.onChange()
    await root.settle()
    await delay(650)
    tree = await root.settle()
    assert.ok(findRetry(tree), '前置：保存失败应有重试按钮')
    // 非保存错误（示例提醒发送失败 → finishInflight('test', { saveError })）
    const sendBtn = findHost(tree, (host) => host.type === 'button' && collectText(host).join('') === '发送')
    assert.ok(sendBtn, '找不到示例提醒发送按钮')
    sendBtn.props.onClick()
    await root.settle()
    await delay(50)
    tree = await root.settle()
    assert.equal(findRetry(tree), null, '非保存错误覆盖后不应再显示重试按钮')
    // 切语言：旧实现会按陈旧 saveErrorKey 取词，把重试按钮复活
    const trigger = findLangTrigger(tree)
    assert.ok(trigger, '找不到语言下拉')
    trigger.props.onClick({ currentTarget: null })
    const opened = await root.settle()
    const jaOption = findHost(opened, (host) => host.type === 'button' && host.props && host.props.role === 'option' && host.props.title === '日本語')
    assert.ok(jaOption, '找不到日本語选项')
    jaOption.props.onClick()
    tree = await root.settle()
    assert.equal(findRetry(tree), null, '切语言后陈旧 saveErrorKey 不得复活重试按钮')
  } finally {
    globalThis.fetch = prevFetch
    root.unmount()
  }
})

// ── issue #4：clickEnabled 新默认开启 + 测试通知提示 ─────────────────────────
const CLICK_LABEL = '点通知回到 DSH'

test('issue4：clickEnabled 缺字段时默认开启；Host 显式 false 时保持关闭', async () => {
  const cases = [[{ clickEnabled: undefined }, true, '缺字段'], [{ clickEnabled: false }, false, '显式 false']]
  for (const [patch, expected, why] of cases) {
    const { root, tree } = await mountSettings('panel', patch)
    try {
      const toggle = findHost(tree, (host) => host.type === 'input' && host.props && host.props['aria-label'] === CLICK_LABEL)
      assert.ok(toggle, why + '：找不到「点通知回到 DSH」开关')
      assert.equal(toggle.props.checked, expected, why + '：开关状态')
    } finally { root.unmount() }
  }
})

test('issue4：发送测试通知回执 clickEnabled=false 时追加"不会切窗"提示', async () => {
  const { root, tree } = await mountSettings('panel', { clickEnabled: true })
  try {
    const btn = findHost(tree, (host) => host.type === 'button' && collectText(host).join('') === '发送')
    assert.ok(btn, '找不到示例提醒发送按钮')
    globalThis.fetch = async (url) => {
      const u = String(url)
      if (u.endsWith('/api/dsh-notify/test')) {
        return response({ ok: true, delivered: true, note: '已发出', clickEnabled: false, check: { health: { level: 'ok', title: '', hint: '', actions: [] } } })
      }
      if (u.includes('/history')) return response({ items: [] })
      return response({})
    }
    btn.props.onClick()
    await root.settle()
    await delay(20)
    const text = collectText(await root.settle()).join('\n')
    assert.ok(text.includes('当前未开启「点通知回到 DSH」'), '回执后必须说明点击不会切窗，实际尾部：' + text.slice(-400))
  } finally {
    root.unmount()
  }
})
