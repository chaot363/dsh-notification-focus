// origin: w2-3-client-polish | 2026-12-30 | 0.7.4 client ErrorBoundary, single-flight save queue, focus-triggered navigate poll, scoped DOM IDs & UX polish
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const CLIENT_PATH = resolve(here, '..', 'client.js')
const PACKAGE_NAME = JSON.parse(readFileSync(resolve(here, '..', 'package.json'), 'utf8')).name
const clientSrc = readFileSync(CLIENT_PATH, 'utf8').replace(/\r\n/g, '\n')
const LOCALES = ['zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko']

const TOKEN_WHITELIST = [
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-layer-3',
  '--dsw-alias-bg-skeleton',
  '--dsw-alias-border-l2',
  '--dsw-alias-border-l3',
  '--dsw-alias-border-l4',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-primary-foreground',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  '--dsw-alias-state-business-primary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-label',
  '--dsw-alias-state-warn-primary',
  '--dsw-alias-interactive-bg-hover',
  '--dsw-elevation-prominent',
  '--dsw-radius-md',
]

// ── 最小浏览器桩 ──
const clipboardState = { writes: [], shouldReject: false }
Object.defineProperty(globalThis, 'navigator', {
  value: {
    languages: ['zh-CN'],
    clipboard: {
      writeText: async (text) => {
        if (clipboardState.shouldReject) throw new Error('clipboard denied')
        clipboardState.writes.push(String(text))
      },
    },
  },
  configurable: true,
})

const cssNodes = new Map()
const headStub = {
  children: [],
  appendChild(node) {
    this.children.push(node)
    if (node.id) cssNodes.set(node.id, node)
    node.isConnected = true
    return node
  },
}
const downloadEvents = []
const docListeners = new Map()
const documentStub = {
  title: 'DSH',
  hidden: false,
  visibilityState: 'visible',
  hasFocus: () => true,
  getElementById: (id) => cssNodes.get(id) || null,
  createElement: (tag) => {
    const node = {
      tagName: tag,
      id: '',
      href: '',
      download: '',
      isConnected: false,
      textContent: '',
      value: '',
      style: {},
      appendChild() {},
      setAttribute(k, v) { this[k] = v },
      select() {},
      click() {
        if (tag === 'a' && this.download) downloadEvents.push({ download: this.download, href: this.href })
      },
      remove() {},
    }
    return node
  },
  head: headStub,
  body: {
    children: [],
    appendChild(node) { this.children.push(node); return node },
    removeChild(node) { this.children = this.children.filter((n) => n !== node) },
  },
  addEventListener(type, fn) {
    if (!docListeners.has(type)) docListeners.set(type, new Set())
    docListeners.get(type).add(fn)
  },
  removeEventListener(type, fn) {
    docListeners.get(type)?.delete(fn)
  },
  execCommand: () => false,
}
globalThis.document = documentStub

const makeStorage = () => {
  const memory = new Map()
  return {
    getItem: (k) => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, String(v)),
    removeItem: (k) => memory.delete(k),
  }
}
const winListeners = new Map()
globalThis.window = {
  __ModuleLoader__: { load(captured) { globalThis.__p074W23Spec = captured } },
  localStorage: makeStorage(),
  sessionStorage: makeStorage(),
  addEventListener(type, fn) {
    if (!winListeners.has(type)) winListeners.set(type, new Set())
    winListeners.get(type).add(fn)
  },
  removeEventListener(type, fn) {
    winListeners.get(type)?.delete(fn)
  },
  dispatchEvent() {},
  Event: class { constructor(type) { this.type = type } },
  innerHeight: 800,
  getComputedStyle: () => ({ overflowY: 'visible' }),
  open() {},
}

const blobUrls = []
const prevCreateObjectURL = globalThis.URL && globalThis.URL.createObjectURL
const prevRevokeObjectURL = globalThis.URL && globalThis.URL.revokeObjectURL
if (globalThis.URL) {
  globalThis.URL.createObjectURL = (blob) => {
    const u = 'blob:mock-' + (blobUrls.length + 1)
    blobUrls.push({ url: u, blob })
    return u
  }
  globalThis.URL.revokeObjectURL = () => {}
}

const jsonResponse = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => payload,
})

const DEFAULT_CHOICES = ['Notification.Default', 'Notification.IM', 'Notification.Mail', 'Notification.Reminder', 'None']
const BASE_CONFIG = {
  enabled: true, types: [], typesMode: 'all', sounds: {}, soundVolume: 100, choices: DEFAULT_CHOICES.slice(),
  minDurationSec: 0, idleEnabled: false, idleMs: 60000, quietStart: '', quietEnd: '', approvalGraceMs: 6000,
  alwaysNotify: false, clickEnabled: false, pauseButtons: false, approvalButtons: false, approveEnabled: false,
  ttsEnabled: false, ttsVoice: '', voices: [], customSounds: {}, historyEnabled: true, mutedSessions: [],
  respectSystemDnd: false, language: 'auto', rev: 4,
  webhookEnabled: false, webhookUrl: 'https://example.com/hook', webhookTemplate: 'generic', webhookTrigger: 'away',
  webhookSecret: '', webhookPayloadFormat: 'text', webhookQuietPolicy: 'follow-local', webhookKinds: [],
}
const DEFAULT_STATUS = {
  platform: 'win32', channel: 'winrt',
  health: { level: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常',
}

let fetchCalls = []
let configVar = { ...BASE_CONFIG }
let statusVar = { ...DEFAULT_STATUS }
let historyVar = []
let customFetchHandler = null

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url)
  const method = (opts && opts.method) || 'GET'
  const body = opts && opts.body
  fetchCalls.push({ url: u, method, body })
  if (customFetchHandler) {
    const res = await customFetchHandler(u, opts)
    if (res !== undefined) return res
  }
  if (u.includes('/history/export')) {
    return jsonResponse({ ok: true, v: 2, exportedAt: '2026-12-30T00:00:00.000Z', count: historyVar.length, items: historyVar })
  }
  if (u.includes('/config')) {
    if (method === 'POST') {
      let parsed = {}
      try { parsed = JSON.parse(body || '{}') } catch { /* ignore */ }
      if (parsed && typeof parsed.languageEffective === 'string' && Object.keys(parsed).length === 1) return jsonResponse({ ok: true })
      configVar = { ...configVar, rev: Number(configVar.rev || 0) + 1 }
      return jsonResponse({ ok: true, persisted: true, rev: configVar.rev })
    }
    return jsonResponse(configVar)
  }
  if (u.includes('/status')) return jsonResponse(statusVar)
  if (u.includes('/voices')) return jsonResponse({ voices: [] })
  if (u.includes('/history')) return jsonResponse({ items: historyVar })
  if (u.includes('/snooze')) return jsonResponse({ snoozeUntil: 0 })
  if (u.includes('/navigate')) return jsonResponse({ sessionId: null })
  return jsonResponse({ ok: true })
}

await import(pathToFileURL(CLIENT_PATH).href)
const spec = globalThis.__p074W23Spec
assert.ok(spec && typeof spec.factory === 'function', 'client.js 必须通过 window.__ModuleLoader__.load 注册')

// ── 支持函数组件 + 类组件 ErrorBoundary 的最小 React ──
function createFakeReact({ withComponent = false, throwOnUseState = false } = {}) {
  const renderRuntime = { currentInst: null, dirty: false, commitQueue: [] }
  const React = {
    createElement(type, props, ...children) {
      return { $$el: true, type, props: props || {}, children }
    },
    useState(init) {
      if (throwOnUseState) throw new Error('simulated settings render boom')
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
  if (withComponent) {
    React.Component = class Component {
      constructor(props) {
        this.props = props || {}
        this.state = {}
      }
      setState(updater) {
        const next = typeof updater === 'function' ? updater(this.state) : updater
        this.state = { ...this.state, ...(next || {}) }
        renderRuntime.dirty = true
      }
    }
    React.Component.prototype.isReactComponent = true
  }

  function createRoot(Component, props) {
    const instances = new Map()
    const instanceFor = (key) => {
      if (!instances.has(key)) instances.set(key, { hooks: [], effects: [], cursor: 0, pending: [], classInst: null })
      return instances.get(key)
    }
    function renderElement(el, key) {
      if (el === null || el === undefined || typeof el === 'boolean') return el
      if (typeof el === 'string' || typeof el === 'number') return el
      if (Array.isArray(el)) return el.map((child, i) => renderElement(child, key + '/' + i))
      if (!el.$$el) return el
      const { type, props: elProps } = el
      if (typeof type === 'function') {
        const isClass = Boolean(type.prototype && type.prototype.isReactComponent)
        const inst = instanceFor(key + ':' + (type.name || 'anon'))
        if (isClass) {
          const fullProps = { ...elProps, children: el.children.length === 1 ? el.children[0] : el.children }
          if (!inst.classInst) inst.classInst = new type(fullProps)
          else inst.classInst.props = fullProps
          const out = inst.classInst.render()
          try {
            return renderElement(out, key + '>cls')
          } catch (err) {
            if (typeof type.getDerivedStateFromError === 'function') {
              const derived = type.getDerivedStateFromError(err)
              if (derived && typeof derived === 'object') inst.classInst.state = { ...inst.classInst.state, ...derived }
            }
            if (typeof inst.classInst.componentDidCatch === 'function') {
              inst.classInst.componentDidCatch(err, { componentStack: '' })
            }
            return renderElement(inst.classInst.render(), key + '>fallback')
          }
        }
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
  return { React, createRoot }
}

const sampleSessions = {
  s1: { id: 's1', workspaceId: 'ws1', header: { title: 'Alpha Build' }, updatedAt: 1700000000000 },
  s2: { id: 's2', workspaceId: 'ws1', header: { title: 'Beta Deploy' }, updatedAt: 1700000001000 },
}
const sampleWorkspaces = [{ id: 'ws1', name: 'Main Workspace', path: 'C:/repo/main' }]

function applyPlugin(React, opts = {}) {
  const mod = spec.factory((name) => {
    if (name === 'react') return React
    throw new Error('测试环境未提供模块：' + name)
  })
  const registered = new Map()
  const disposers = []
  mod.apply({
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    sessions: {
      list: {
        getSnapshot: () => ({ byId: opts.sessions || sampleSessions }),
        subscribe: () => () => {},
      },
      navigate: opts.navigate || (() => {}),
    },
    slots: {
      inject(_name, cb) { return cb() },
      register(options, component) {
        registered.set(options.name + ':' + (options.key || options.id), component)
        return () => {}
      },
      entries() { return [] },
    },
    get(name) {
      if (name === 'workspaces') {
        return { list: { getSnapshot: () => ({ items: opts.workspaces || sampleWorkspaces, archivedSessionIds: [], pinnedSessionIds: [] }) } }
      }
      return undefined
    },
    on() { return () => {} },
  })
  return {
    mod,
    panel: registered.get('settings.section:dsh-notification'),
    bundle: registered.get('plugins.bundle.config:' + PACKAGE_NAME),
    dispose() { for (const d of disposers) { try { d() } catch { /* ignore */ } } },
  }
}

const mainReact = createFakeReact({ withComponent: true })
const mainApp = applyPlugin(mainReact.React)
after(() => {
  mainApp.dispose()
  if (globalThis.URL) {
    if (prevCreateObjectURL) globalThis.URL.createObjectURL = prevCreateObjectURL
    if (prevRevokeObjectURL) globalThis.URL.revokeObjectURL = prevRevokeObjectURL
  }
})

function collectText(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const child of node) collectText(child, out); return out }
  if (typeof node === 'string') { out.push(node); return out }
  if (typeof node === 'number') { out.push(String(node)); return out }
  if (node.host) for (const child of node.children) collectText(child, out)
  return out
}
function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) findAll(child, predicate, out); return out }
  if (!node.host) return out
  if (predicate(node)) out.push(node)
  for (const child of node.children) findAll(child, predicate, out)
  return out
}
const findOne = (node, predicate) => findAll(node, predicate)[0] || null
const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const isClass = (h, name) => String((h.props && h.props.className) || '').split(/\s+/).includes(name)

async function mountView(which = 'panel', opts = {}) {
  configVar = { ...BASE_CONFIG, ...(opts.config || {}) }
  statusVar = { ...DEFAULT_STATUS, ...(opts.status || {}) }
  historyVar = Array.isArray(opts.history) ? opts.history.slice() : []
  customFetchHandler = opts.fetchHandler || null
  fetchCalls = []
  clipboardState.writes = []
  clipboardState.shouldReject = false
  downloadEvents.length = 0
  window.sessionStorage.removeItem('dsh-notification.active-tab')
  const root = mainReact.createRoot(which === 'bundle' ? mainApp.bundle : mainApp.panel, {})
  const tree = await root.settle()
  return { root, tree }
}

// ── 1. Real React ErrorBoundary + synchronous try/catch fallback ──
test('1. ErrorBoundary：React.Component 类边界捕获渲染异常并上报 /render-error；无类组件环境退回同步 try/catch', async () => {
  // 1a. Class ErrorBoundary path
  fetchCalls = []
  const classEnv = createFakeReact({ withComponent: true, throwOnUseState: true })
  const app1 = applyPlugin(classEnv.React)
  const root1 = classEnv.createRoot(app1.panel, {})
  try {
    const tree = root1.render()
    const txt = collectText(tree).join('\n')
    assert.ok(txt.includes('simulated settings render boom'), 'ErrorBoundary 必须渲染降级错误提示：' + txt)
    assert.ok(fetchCalls.some((c) => c.method === 'POST' && c.url.includes('/render-error')), 'ErrorBoundary componentDidCatch 必须上报 /render-error')
  } finally {
    root1.unmount()
    app1.dispose()
  }

  // 1b. Non-class minimal harness fallback path
  fetchCalls = []
  const fnEnv = createFakeReact({ withComponent: false, throwOnUseState: true })
  const app2 = applyPlugin(fnEnv.React)
  const root2 = fnEnv.createRoot(app2.panel, {})
  try {
    const tree = root2.render()
    const txt = collectText(tree).join('\n')
    assert.ok(txt.includes('simulated settings render boom'), '同步 try/catch 兜底必须渲染错误提示：' + txt)
    assert.ok(fetchCalls.some((c) => c.method === 'POST' && c.url.includes('/render-error')), '同步兜底也必须上报 /render-error')
  } finally {
    root2.unmount()
    app2.dispose()
  }
})

// ── 2. Single-flight save queue serializes cross-channel & rapid immediate writes without 409 ──
test('2. 单飞写队列：saveMuted 与 debounced save、连续两次 saveMuted 严格串行并携带最新 rev，无自触发 409', async () => {
  let serverRev = 4
  const pendingPosts = []
  const seenPosts = []
  const m = await mountView('panel', {
    config: { rev: 4, approvalGraceMs: 6000, mutedSessions: [] },
    fetchHandler: (u, opts = {}) => {
      if (u.includes('/config') && opts.method === 'POST') {
        const b = JSON.parse(opts.body || '{}')
        if ('languageEffective' in b && Object.keys(b).length === 1) return jsonResponse({ ok: true })
        seenPosts.push(b)
        return new Promise((resolvePost) => {
          pendingPosts.push({
            body: b,
            release: () => {
              assert.equal(b.baseRev, serverRev, '每次写请求必须携带当前最新 serverRev，杜绝自触发 409')
              serverRev += 1
              resolvePost(jsonResponse({ ok: true, persisted: true, rev: serverRev }))
            },
          })
        })
      }
      return undefined
    },
  })
  try {
    let tree = m.tree
    // 切到规则标签，先改审批等待（触发 400ms 自动保存定时器）
    findOne(tree, (h) => h.type === 'button' && h.props['data-tab'] === 'rules').props.onClick()
    tree = await m.root.settle()
    const timingBtn = findOne(tree, (h) => h.type === 'button' && h.props['data-section'] === 'timing')
    if (timingBtn && timingBtn.props['aria-expanded'] === 'false') {
      timingBtn.props.onClick()
      tree = await m.root.settle()
    }
    const graceInput = findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '审批延迟（秒）')
    assert.ok(graceInput, '应找到审批等待输入框')
    graceInput.props.onChange({ target: { value: '9' } })
    tree = await m.root.settle()

    // 在 400ms 定时器未触发前立刻展开工作区并点静音铃铛（saveMuted 立即写盘，取消待发 auto-save 并入队）
    const wsToggle = findOne(tree, (h) => h.type === 'button' && isClass(h, 'dshnotify-wsgroup-toggle'))
    assert.ok(wsToggle, '应找到工作区分组折叠按钮')
    wsToggle.props.onClick()
    tree = await m.root.settle()
    const muteBtns = findAll(tree, (h) => h.type === 'button' && isClass(h, 'dshnotify-mutebtn') && h.props['aria-pressed'] !== undefined)
    assert.ok(muteBtns.length >= 2, '应渲染至少两个会话静音铃铛')
    muteBtns[0].props.onClick()
    tree = await m.root.settle()

    // 立刻点第二个会话的静音铃铛（此时第一个 saveMuted 仍在途 → 应排队合并，不得并发发出）
    muteBtns[1].props.onClick()
    tree = await m.root.settle()

    assert.equal(pendingPosts.length, 1, '在途期间只能有 1 个 POST /config，实际=' + pendingPosts.length)
    assert.deepEqual(pendingPosts[0].body.mutedAdd, ['s2'])
    assert.equal(pendingPosts[0].body.baseRev, 4)

    // 放行第 1 个 POST → 队列立即发出第 2 个（mutedAdd: ['s1'], baseRev: 5）
    pendingPosts[0].release()
    await delay(20)
    await m.root.settle()
    assert.equal(pendingPosts.length, 2, '第 1 个写完后应立即放出排队的第 2 个静音写请求')
    assert.deepEqual(pendingPosts[1].body.mutedAdd, ['s1'])
    assert.equal(pendingPosts[1].body.baseRev, 5)

    // 放行第 2 个 POST → 队列继续放出先前被取消入队的 debounced save（approvalGraceMs: 9000, baseRev: 6）
    pendingPosts[1].release()
    await delay(20)
    await m.root.settle()
    assert.equal(pendingPosts.length, 3, '静音写队列排空后应紧接着补发被取消的常规编辑 save')
    assert.equal(pendingPosts[2].body.approvalGraceMs, 9000)
    assert.equal(pendingPosts[2].body.baseRev, 6)
    pendingPosts[2].release()
    await delay(20)
    await m.root.settle()
    assert.equal(serverRev, 7)
  } finally {
    m.root.unmount()
  }
})

// ── 3. Focus-triggered /navigate poll & clean listener removal on dispose ──
test('3. 焦点触发 /navigate 立即轮询：window focus 与 visibilitychange(!hidden) 触发 poll，dispose 彻底移除监听', async () => {
  const focusBefore = new Set(winListeners.get('focus') || [])
  const visBefore = new Set(docListeners.get('visibilitychange') || [])
  let navPolls = 0
  customFetchHandler = (u) => {
    if (u.includes('/navigate')) {
      navPolls += 1
      return jsonResponse({ sessionId: null })
    }
    return undefined
  }
  const isolatedReact = createFakeReact({ withComponent: false })
  const app = applyPlugin(isolatedReact.React)
  try {
    const addedFocus = [...(winListeners.get('focus') || [])].filter((fn) => !focusBefore.has(fn))
    const addedVis = [...(docListeners.get('visibilitychange') || [])].filter((fn) => !visBefore.has(fn))
    assert.ok(addedFocus.length >= 1, '必须至少注册 1 个 window focus 监听')
    assert.ok(addedVis.length >= 1, '必须至少注册 1 个 document visibilitychange 监听')

    navPolls = 0
    for (const fn of addedFocus) fn()
    await delay(10)
    assert.equal(navPolls, 1, 'window focus 必须立即触发一次 /navigate poll')

    documentStub.hidden = true
    for (const fn of addedVis) fn()
    await delay(10)
    assert.equal(navPolls, 1, 'document.hidden === true 时不得触发 /navigate poll')

    documentStub.hidden = false
    for (const fn of addedVis) fn()
    await delay(10)
    assert.equal(navPolls, 2, 'document.hidden === false 时 visibilitychange 必须立即触发 /navigate poll')

    app.dispose()
    const remainingFocus = [...(winListeners.get('focus') || [])].filter((fn) => !focusBefore.has(fn))
    const remainingVis = [...(docListeners.get('visibilitychange') || [])].filter((fn) => !visBefore.has(fn))
    assert.equal(remainingFocus.length, 0, 'dispose 后必须移除所有 window focus 监听')
    assert.equal(remainingVis.length, 0, 'dispose 后必须移除所有 document visibilitychange 监听')
  } finally {
    customFetchHandler = null
    documentStub.hidden = false
    app.dispose()
  }
})

// ── 4. Scoped DOM IDs across panel and base surfaces ──
test('4. 双入口 DOM ID 作用域隔离：panel 保持原 ID，base 对称追加 -base 后缀，零碰撞', async () => {
  const mPanel = await mountView('panel', { config: { enabled: true } })
  const mBase = await mountView('bundle', { config: { enabled: true } })
  try {
    const panelIds = new Set(findAll(mPanel.tree, (h) => Boolean(h.props && h.props.id)).map((h) => h.props.id))
    const baseIds = new Set(findAll(mBase.tree, (h) => Boolean(h.props && h.props.id)).map((h) => h.props.id))
    assert.ok(panelIds.has('dshnotify-tab-general'), 'panel 必须保留原 dshnotify-tab-general')
    assert.ok(panelIds.has('dshnotify-tabpanel-general'), 'panel 必须保留原 dshnotify-tabpanel-general')
    assert.ok(panelIds.has('dshnotify-diagnostics'), 'panel 必须保留原 dshnotify-diagnostics')
    assert.ok(panelIds.has('dshnotify-status-section'), 'panel 必须保留原 dshnotify-status-section')

    assert.ok(baseIds.has('dshnotify-tab-general-base'), 'base 必须使用 dshnotify-tab-general-base')
    assert.ok(baseIds.has('dshnotify-tabpanel-general-base'), 'base 必须使用 dshnotify-tabpanel-general-base')
    assert.ok(baseIds.has('dshnotify-diagnostics-base'), 'base 必须使用 dshnotify-diagnostics-base')
    assert.ok(baseIds.has('dshnotify-status-section-base'), 'base 必须使用 dshnotify-status-section-base')

    const baseTab = findOne(mBase.tree, (h) => h.props && h.props.id === 'dshnotify-tab-general-base')
    const basePanel = findOne(mBase.tree, (h) => h.props && h.props.id === 'dshnotify-tabpanel-general-base')
    assert.equal(baseTab.props['aria-controls'], 'dshnotify-tabpanel-general-base')
    assert.equal(basePanel.props['aria-labelledby'], 'dshnotify-tab-general-base')

    const panelTimingHead = findOne(mPanel.tree, (h) => h.type === 'button' && h.props['data-section'] === 'timing')
    const baseTimingHead = findOne(mBase.tree, (h) => h.type === 'button' && h.props['data-section'] === 'timing')
    assert.equal(panelTimingHead.props['aria-controls'], 'dshnotify-sec-timing')
    assert.equal(baseTimingHead.props['aria-controls'], 'dshnotify-sec-timing-base')

    for (const id of panelIds) {
      assert.ok(!baseIds.has(id), 'panel 与 base 之间不得出现重复 DOM ID：' + id)
    }
  } finally {
    mPanel.root.unmount()
    mBase.root.unmount()
  }
})

// ── 5. UX Polish Pack: smart dimming, dual-surface contrast, responsive CSS, mute clear + badge ──
test('5. UX 抛光包：关闭总开关不置灰语言/备份/历史、双表面卡片对比、响应 CSS、静音搜索清除与计数徽标', async () => {
  const mOff = await mountView('panel', { config: { enabled: false, mutedSessions: ['s1'] } })
  try {
    const groupNode = (g) => findOne(mOff.tree, (h) => h.type === 'section' && h.props['data-group'] === g)
    assert.ok(groupNode('basics') && !isClass(groupNode('basics'), 'dshnotify-panel-muted'), '关闭总开关时语言区 basics 不得置灰')
    assert.ok(groupNode('backup') && !isClass(groupNode('backup'), 'dshnotify-panel-muted'), '关闭总开关时备份区 backup 不得置灰')
    assert.ok(groupNode('history') && !isClass(groupNode('history'), 'dshnotify-panel-muted'), '关闭总开关时历史区 history 不得置灰')
    assert.ok(groupNode('systemDnd') && isClass(groupNode('systemDnd'), 'dshnotify-panel-muted'), '关闭总开关时通知投递卡片 systemDnd 应置灰')
    assert.ok(groupNode('timing') && isClass(groupNode('timing'), 'dshnotify-panel-muted'), '关闭总开关时通知投递卡片 timing 应置灰')
    assert.ok(groupNode('webhook') && isClass(groupNode('webhook'), 'dshnotify-panel-muted'), '关闭总开关时通知投递卡片 webhook 应置灰')
    assert.ok(groupNode('sessionDnd') && isClass(groupNode('sessionDnd'), 'dshnotify-panel-muted'), '关闭总开关时通知投递卡片 sessionDnd 应置灰')

    // Per-session mute badge + search clear button
    const badge = findOne(mOff.tree, (h) => h.props && h.props['data-role'] === 'muted-count')
    assert.ok(badge, '存在已静音会话时应显示 muted-count 徽标')
    assert.ok(collectText(badge).join('').includes('1'), 'muted-count 徽标应显示当前静音数量 1')

    const muteSearch = findOne(mOff.tree, (h) => h.type === 'input' && h.props['aria-label'] === '搜索工作区或会话名')
    assert.ok(muteSearch, '应找到静音列表搜索框')
    assert.equal(findOne(mOff.tree, (h) => h.props && h.props['data-action'] === 'mute-clear-search'), null, '搜索为空时不显示 × 清除按钮')
    muteSearch.props.onChange({ target: { value: 'Alpha' } })
    let tree = await mOff.root.settle()
    const clearBtn = findOne(tree, (h) => h.props && h.props['data-action'] === 'mute-clear-search')
    assert.ok(clearBtn, '输入搜索词后应显示 × 清除按钮')
    clearBtn.props.onClick()
    tree = await mOff.root.settle()
    assert.equal(findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '搜索工作区或会话名').props.value, '', '点击 × 必须清空搜索框')
  } finally {
    mOff.root.unmount()
  }

  const mBase = await mountView('bundle', { config: { enabled: true } })
  try {
    const cards = findAll(mBase.tree, (h) => isClass(h, 'dshnotify-card-surface'))
    assert.ok(cards.length > 0 && cards.every((c) => isClass(c, 'dshnotify-card-surface-base')), 'base 表面卡片必须携带 dshnotify-card-surface-base')
  } finally {
    mBase.root.unmount()
  }

  assert.ok(clientSrc.includes('.dshnotify-tabs{display:flex;flex-wrap:nowrap;gap:4px;padding:4px;margin:4px 0 2px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:10px;background:var(--dsw-alias-bg-skeleton,rgba(127,127,127,.08));overflow-x:auto;scrollbar-width:none}'))
  assert.ok(clientSrc.includes('.dshnotify-backup-row{gap:12px 16px;flex-wrap:wrap}'))
})

// ── 6. History v2 filtered export + resilient download when clipboard fails ──
test('6. 历史导出：透传当前 kind/q 筛选参数，且剪贴板失败时仍触发文件下载并提示仅下载成功', async () => {
  const m = await mountView('panel', {
    history: [
      { id: 'h1', ts: 1700000000000, kind: 'error', title: 'Build failed', sessionId: 's1' },
      { id: 'h2', ts: 1700000001000, kind: 'success', title: 'All green', sessionId: 's2' },
    ],
  })
  try {
    let tree = m.tree
    findOne(tree, (h) => h.type === 'button' && h.props['data-tab'] === 'history').props.onClick()
    tree = await m.root.settle()

    // 选 error 过滤 + 搜 build
    const errFilterBtn = findOne(tree, (h) => h.type === 'button' && isClass(h, 'dshnotify-mini') && collectText(h).join('') === '出错')
    assert.ok(errFilterBtn, '应找到历史出错筛选按钮')
    errFilterBtn.props.onClick()
    tree = await m.root.settle()

    const histSearch = findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '搜索历史记录')
    assert.ok(histSearch, '应找到历史搜索框')
    histSearch.props.onChange({ target: { value: 'build' } })
    tree = await m.root.settle()

    // 模拟剪贴板拒绝，验证仍触发 downloadJsonFile 且提示 exportedDownloadOnly
    clipboardState.shouldReject = true
    const exportBtn = findOne(tree, (h) => h.type === 'button' && h.props['data-action'] === 'history-export')
    assert.ok(exportBtn, '应找到历史导出按钮')
    exportBtn.props.onClick()
    await delay(20)
    tree = await m.root.settle()

    const exportReq = fetchCalls.find((c) => c.method === 'GET' && c.url.includes('/history/export'))
    assert.ok(exportReq, '应调用 GET /history/export')
    assert.ok(exportReq.url.includes('kind=error') && exportReq.url.includes('q=build'), '导出 URL 必须透传 kind 与 q 参数：' + exportReq.url)
    assert.equal(downloadEvents.length, 1, '剪贴板失败时仍必须触发 downloadJsonFile')
    assert.equal(downloadEvents[0].download, 'dsh-notification-history.json')
    const txt = collectText(tree).join('\n')
    assert.ok(txt.includes('已下载脱敏历史 JSON（剪贴板不可用）'), '应提示仅下载成功：' + txt)
  } finally {
    m.root.unmount()
  }
})

// ── 7. Smooth numeric inputs (draft-on-edit + clamp-on-blur) ──
test('7. 平滑数字输入：idleSeconds / graceSeconds / minDurationSec 清空不抢填，失焦时再归位并提示', async () => {
  const m = await mountView('panel', { config: { enabled: true, idleEnabled: true, idleMs: 60000, approvalGraceMs: 6000, minDurationSec: 15 } })
  try {
    let tree = m.tree
    // minDurationSec in general tab
    const minInput = findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '忽略极短任务')
    assert.ok(minInput)
    minInput.props.onChange({ target: { value: '' } })
    tree = await m.root.settle()
    assert.equal(findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '忽略极短任务').props.value, '', 'minDurationSec 清空时不得立刻抢填 0')
    findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '忽略极短任务').props.onBlur()
    tree = await m.root.settle()
    assert.equal(Number(findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '忽略极短任务').props.value), 0, 'minDurationSec 失焦后应归位为 0')

    // Rules tab: graceSeconds & idleSeconds
    findOne(tree, (h) => h.type === 'button' && h.props['data-tab'] === 'rules').props.onClick()
    tree = await m.root.settle()
    const timingHead = findOne(tree, (h) => h.type === 'button' && h.props['data-section'] === 'timing')
    if (timingHead.props['aria-expanded'] === 'false') { timingHead.props.onClick(); tree = await m.root.settle() }
    // idle is now a direct non-collapsible card (no collapsible header needed)
    assert.equal(findOne(tree, (h) => h.type === 'button' && h.props['data-section'] === 'idle'), null, 'idle 卡片现为直接非折叠卡片')
    const idleCard = findOne(tree, (h) => h.type === 'section' && h.props && h.props['data-group'] === 'idle')
    assert.ok(idleCard, '应直接渲染 data-group="idle" 卡片')
    const findIdleSwitch = (root) => {
      const card = findOne(root, (h) => h.type === 'section' && h.props && h.props['data-group'] === 'idle')
      return card && findOne(card, (h) => (h.type === 'input' && h.props && h.props.type === 'checkbox') || (h.type === 'button' && h.props && h.props.role === 'switch'))
    }
    const triggerSwitch = (sw) => {
      if (sw.props.onChange) sw.props.onChange({ target: { checked: !sw.props.checked } })
      else sw.props.onClick()
    }
    const idleSwitch = findIdleSwitch(tree)
    assert.ok(idleSwitch, 'idle 卡片应包含空闲提醒总开关')
    // Toggle idleEnabled off -> hides idleSeconds; toggle back on -> reveals idleSeconds cleanly
    triggerSwitch(idleSwitch)
    tree = await m.root.settle()
    assert.equal(findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '空闲提醒等待时间（秒）'), null, '关闭 idleEnabled 后应隐藏等待秒数输入框')
    triggerSwitch(findIdleSwitch(tree))
    tree = await m.root.settle()

    // graceSeconds: typing '90' stays '90' until blur -> clamps to 60 + graceNotice
    const graceInput = findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '审批延迟（秒）')
    graceInput.props.onChange({ target: { value: '90' } })
    tree = await m.root.settle()
    assert.equal(findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '审批延迟（秒）').props.value, '90')
    findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '审批延迟（秒）').props.onBlur()
    tree = await m.root.settle()
    assert.equal(Number(findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '审批延迟（秒）').props.value), 60)
    assert.ok(collectText(tree).join('\n').includes('已按 60 秒保存'), 'graceSeconds 失焦超界应显示提示')

    // idleSeconds: typing '' stays '' until blur -> clamps to 1
    const idleInput = findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '空闲提醒等待时间（秒）')
    idleInput.props.onChange({ target: { value: '' } })
    tree = await m.root.settle()
    assert.equal(findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '空闲提醒等待时间（秒）').props.value, '', 'idleSeconds 清空时不得立刻抢填 1')
    findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '空闲提醒等待时间（秒）').props.onBlur()
    tree = await m.root.settle()
    assert.equal(Number(findOne(tree, (h) => h.type === 'input' && h.props['aria-label'] === '空闲提醒等待时间（秒）').props.value), 1)
  } finally {
    m.root.unmount()
  }
})

// ── 8. Live generic custom webhook template JSON preview (zero network calls) ──
test('8. Webhook 自定义 JSON 模板实时预览：合法模板零网络渲染示例 JSON，非法模板显示错误提示', async () => {
  const m = await mountView('panel', {
    config: {
      enabled: true,
      webhookEnabled: true,
      webhookTemplate: 'generic',
      webhookUrl: 'https://example.com/hook',
      webhookTargets: [
        {
          id: 'primary',
          name: 'Primary',
          enabled: true,
          hasUrl: true,
          urlHost: 'example.com',
          template: 'generic',
          trigger: 'away',
          kinds: ['success'],
          payloadFormat: 'text',
          quietPolicy: 'follow-local',
        },
      ],
    },
  })
  try {
    let tree = m.tree
    findOne(tree, (h) => h.type === 'button' && h.props['data-tab'] === 'rules').props.onClick()
    tree = await m.root.settle()
    const whHead = findOne(tree, (h) => h.type === 'button' && h.props['data-section'] === 'webhook')
    if (whHead.props['aria-expanded'] === 'false') { whHead.props.onClick(); tree = await m.root.settle() }

    // Open target edit -> moreRules -> dryRun toggle
    const editBtn = findOne(tree, (h) => h.type === 'button' && h.props['data-action'] === 'webhook-target-edit' && h.props['data-target-id'] === 'primary')
    assert.ok(editBtn, '应找到目标编辑按钮')
    editBtn.props.onClick()
    tree = await m.root.settle()

    const moreBtn = findOne(tree, (h) => h.type === 'button' && h.props['data-action'] === 'webhook-target-more-rules' && h.props['data-target-id'] === 'primary')
    assert.ok(moreBtn, '应找到更多规则折叠按钮')
    moreBtn.props.onClick()
    tree = await m.root.settle()

    assert.equal(findOne(tree, (h) => h.props && h.props['data-role'] === 'dry-run-code'), null, 'Dry-Run 预览默认应折叠')
    const dryRunToggle = findOne(tree, (h) => h.type === 'button' && h.props['data-action'] === 'webhook-target-dry-run-toggle' && h.props['data-target-id'] === 'primary')
    assert.ok(dryRunToggle, '应找到 Dry-Run 折叠切换按钮')
    dryRunToggle.props.onClick()
    tree = await m.root.settle()

    const testCallsBefore = fetchCalls.filter((c) => c.url.includes('/webhook/test')).length
    const tplArea = findOne(tree, (h) => h.type === 'textarea' && h.props['data-field'] === 'target-custom-template')
    assert.ok(tplArea, '应找到自定义模板输入框')
    tplArea.props.onChange({ target: { value: '{"msg":"{{title}}","kind":"{{type}}"}' } })
    tree = await m.root.settle()

    const preview = findOne(tree, (h) => h.props && h.props['data-role'] === 'dry-run-code')
    assert.ok(preview, '合法自定义模板应渲染 Dry-Run 实时预览框')
    const previewTxt = collectText(preview).join('\n')
    assert.ok(previewTxt.includes('"msg": "title"') && previewTxt.includes('"kind": "success"'), '预览内容应包含替换后的脱敏示例 JSON：' + previewTxt)
    assert.equal(fetchCalls.filter((c) => c.url.includes('/webhook/test')).length, testCallsBefore, '实时预览不得发起任何网络请求')

    // Invalid JSON shows inline error and disables save without rendering unvalidated template
    findOne(tree, (h) => h.type === 'textarea' && h.props['data-field'] === 'target-custom-template').props.onChange({ target: { value: '{invalid' } })
    tree = await m.root.settle()
    const tplBox = findOne(tree, (h) => h.props && h.props['data-role'] === 'target-custom-template')
    const errNode = findOne(tplBox, (h) => h.props && h.props.role === 'alert' && isClass(h, 'dshnotify-inline-error'))
    assert.ok(errNode, '非法 JSON 模板应显示行内错误提示')
    const badPreviewTxt = collectText(findOne(tree, (h) => h.props && h.props['data-role'] === 'dry-run-code')).join('\n')
    assert.ok(!badPreviewTxt.includes('{invalid') && !badPreviewTxt.includes('"msg"'), '非法模板不得将无效内容渲染进 Dry-Run 预览')
    const saveBtn = findOne(tree, (h) => h.type === 'button' && h.props['data-action'] === 'webhook-targets-save')
    assert.ok(saveBtn && saveBtn.props.disabled === true, '非法模板应禁用保存按钮')
    assert.equal(fetchCalls.filter((c) => c.url.includes('/webhook/test')).length, testCallsBefore, '非法模板校验不得发起任何网络请求')
  } finally {
    m.root.unmount()
  }
})

// ── 9. Redline guardrails: 19 --dsw-* whitelist, font-weight 400, zero <select>, 6-lang parity ──
test('9. 视觉与国际化红线守卫：19 个 --dsw-* 白名单、font-weight 全 400、零 <select>、新增 3 个 key 六语对称', () => {
  const usedTokens = new Set([...clientSrc.matchAll(/--dsw-[a-z0-9-]+/g)].map((m) => m[0]))
  const allowed = new Set(TOKEN_WHITELIST)
  for (const tok of usedTokens) {
    assert.ok(allowed.has(tok), '检测到白名单外 token：' + tok)
  }
  for (const tok of TOKEN_WHITELIST) {
    assert.ok(usedTokens.has(tok), '19 个白名单 token 缺失：' + tok)
  }
  for (const m of clientSrc.matchAll(/font-weight\s*:\s*([^;}"']+)/gi)) {
    assert.equal(m[1].trim(), '400', '发现非 400 font-weight：' + m[0])
  }
  for (const m of clientSrc.matchAll(/fontWeight\s*:\s*([^,}\s]+)/g)) {
    assert.equal(m[1].replace(/['"]/g, '').trim(), '400', '发现非 400 fontWeight：' + m[0])
  }
  assert.ok(!/<select\b|createElement\(['"]select['"]|\bh\(['"]select['"]/.test(clientSrc), '严禁使用原生 <select>')

  const newKeys = ['ui.webhook.customTplPreview', 'ui.history.exportedDownloadOnly', 'ui.mute.mutedCount']
  for (const key of newKeys) {
    const matches = [...clientSrc.matchAll(new RegExp('"' + key.replace(/\./g, '\\.') + '"\\s*:', 'g'))]
    assert.equal(matches.length, LOCALES.length, '新增 key 必须在 6 种语言中各出现一次：' + key)
    assert.ok(clientSrc.includes("tUi('" + key + "'"), '新增 key 必须在代码中使用：' + key)
  }
})
