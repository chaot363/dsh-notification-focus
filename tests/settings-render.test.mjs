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

const here = dirname(fileURLToPath(import.meta.url))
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
const registered = new Map()
const effectDisposers = []
mod.apply({
  effect(fn, label) {
    const dispose = fn()
    if (typeof dispose === 'function') effectDisposers.push(dispose)
    void label
  },
  slots: {
    inject(name, cb) { return cb() },
    register(options, component) {
      registered.set(options.name + ':' + (options.key || options.id), component)
      return () => { }
    },
    entries() { return [] },
  },
  get() { return undefined },
})
after(() => {
  for (const dispose of effectDisposers) { try { dispose() } catch { /* ignore */ } }
})
const panel = registered.get('settings.section:dsh-notification')
const bundle = registered.get('plugins.bundle.config:dsh-notification-focus')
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
    const post = calls.find((call) => call.method === 'POST' && call.url.includes('/config'))
    assert.ok(post, '必须真的发出保存请求')
    assert.deepEqual(JSON.parse(post.body), { enabled: false }, '只提交改动字段（总开关关闭）')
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
      const post = calls.find((call) => call.method === 'POST' && call.url.includes('/config'))
      assert.ok(post, which + '：开启后必须自动保存')
      assert.deepEqual(JSON.parse(post.body), { respectSystemDnd: true }, which + '：只提交改动字段')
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
