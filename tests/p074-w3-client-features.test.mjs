// origin: w3-1b-client-features | 2026-12-30 | 0.7.4 Wave 3 client UI: settings.section.icon, per-type test selector, repeatPendingSec + escalatePendingToWebhook, TTS audition, in-settings quick snooze, quietDays, mutedWorkspaces, webhookTelemetry & redlines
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
Object.defineProperty(globalThis, 'navigator', {
  value: {
    languages: ['zh-CN'],
    clipboard: { writeText: async () => {} },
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
const docListeners = new Map()
globalThis.document = {
  title: 'DSH',
  hidden: false,
  visibilityState: 'visible',
  hasFocus: () => true,
  getElementById: (id) => cssNodes.get(id) || null,
  createElement: (tag) => ({
    tagName: tag,
    id: '',
    isConnected: false,
    textContent: '',
    value: '',
    style: {},
    appendChild() {},
    setAttribute(k, v) { this[k] = v },
    select() {},
    click() {},
    remove() {},
  }),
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
  __ModuleLoader__: { load(captured) { globalThis.__p074W3Spec = captured } },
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

const jsonResponse = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => payload,
})

const DEFAULT_CHOICES = ['Notification.Default', 'Notification.IM', 'Notification.Mail', 'Notification.Reminder', 'None']
const BASE_CONFIG = {
  enabled: true, types: [], typesMode: 'all', sounds: {}, soundVolume: 100, choices: DEFAULT_CHOICES.slice(),
  minDurationSec: 0, repeatPendingSec: 0, escalatePendingToWebhook: false,
  idleEnabled: false, idleMs: 60000, quietStart: '', quietEnd: '', quietDays: [], approvalGraceMs: 6000,
  alwaysNotify: false, clickEnabled: false, pauseButtons: false, approvalButtons: false, approveEnabled: false,
  ttsEnabled: false, ttsVoice: '', ttsRate: 1.0, voices: [], customSounds: {}, historyEnabled: true,
  mutedSessions: [], mutedWorkspaces: [], respectSystemDnd: false, language: 'auto', rev: 10,
  webhookEnabled: false, webhookUrl: 'https://example.com/hook', webhookTemplate: 'generic', webhookTrigger: 'away',
  webhookSecret: '', webhookPayloadFormat: 'text', webhookQuietPolicy: 'follow-local', webhookKinds: [],
}
const DEFAULT_STATUS = {
  platform: 'win32', channel: 'winrt', ttsAvailable: true,
  health: { level: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常',
}

let fetchCalls = []
let configVar = { ...BASE_CONFIG }
let statusVar = { ...DEFAULT_STATUS }
let snoozeUntilVar = 0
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
  if (u.includes('/config')) {
    if (method === 'POST') {
      let parsed = {}
      try { parsed = JSON.parse(body || '{}') } catch { /* ignore */ }
      if (parsed && typeof parsed.languageEffective === 'string' && Object.keys(parsed).length === 1) return jsonResponse({ ok: true })
      configVar = { ...configVar, ...parsed, rev: Number(configVar.rev || 0) + 1 }
      return jsonResponse({ ok: true, persisted: true, rev: configVar.rev })
    }
    return jsonResponse(configVar)
  }
  if (u.includes('/status')) return jsonResponse(statusVar)
  if (u.includes('/voices')) return jsonResponse({ voices: ['Microsoft Xiaoxiao', 'Microsoft Yunxi'] })
  if (u.includes('/history')) return jsonResponse({ items: [] })
  if (u.includes('/snooze')) {
    if (method === 'POST') {
      let parsed = {}
      try { parsed = JSON.parse(body || '{}') } catch { /* ignore */ }
      const mins = Number(parsed.minutes) || 0
      snoozeUntilVar = mins > 0 ? Date.now() + mins * 60000 : 0
      return jsonResponse({ ok: true, snoozeUntil: snoozeUntilVar })
    }
    return jsonResponse({ snoozeUntil: snoozeUntilVar })
  }
  if (u.includes('/test')) return jsonResponse({ ok: true, delivered: true, note: '已发送' })
  if (u.includes('/preview')) return jsonResponse({ ok: true, mode: 'tts', played: true })
  if (u.includes('/navigate')) return jsonResponse({ sessionId: null })
  return jsonResponse({ ok: true })
}

await import(pathToFileURL(CLIENT_PATH).href)
const spec = globalThis.__p074W3Spec
assert.ok(spec && typeof spec.factory === 'function', 'client.js 必须通过 window.__ModuleLoader__.load 注册')

function createFakeReact({ withComponent = true } = {}) {
  const renderRuntime = { currentInst: null, dirty: false, commitQueue: [] }
  const React = {
    createElement(type, props, ...children) {
      return { $$el: true, type, props: props || {}, children }
    },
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
  if (withComponent) {
    React.Component = class Component {
      constructor(props) { this.props = props || {}; this.state = {} }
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
          return renderElement(inst.classInst.render(), key + '>cls')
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
          await new Promise((r) => setImmediate(r))
          if (!renderRuntime.dirty) return tree
        }
        throw new Error('渲染未收敛')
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
  s1: { id: 's1', title: 'Alpha Build', updatedAt: 1700000000000 },
  s2: { id: 's2', title: 'Beta Deploy', updatedAt: 1700000001000 },
}
const sampleWorkspaces = [
  { workspaceId: 'ws1', title: 'Main Workspace', path: 'C:/repo/main', sessionIds: ['s1', 's2'] },
]

function applyPlugin(React, opts = {}) {
  const mod = spec.factory((name) => {
    if (name === 'react') return React
    throw new Error('测试环境未提供模块：' + name)
  })
  const registered = new Map()
  const slotDisposed = []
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
      navigate: () => {},
    },
    slots: {
      inject(name, cb) {
        if (opts.throwOnIconSlot && name === 'settings.section.icon') {
          throw new Error('unsupported slot: settings.section.icon')
        }
        return cb()
      },
      register(options, component) {
        const key = options.name + ':' + (options.key || options.id)
        registered.set(key, component)
        return () => { slotDisposed.push(key) }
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
    registered,
    slotDisposed,
    panel: registered.get('settings.section:dsh-notification'),
    icon: registered.get('settings.section.icon:dsh-notification'),
    bundle: registered.get('plugins.bundle.config:' + PACKAGE_NAME),
    dispose() { for (const d of disposers) { try { d() } catch { /* ignore */ } } },
  }
}

const mainReact = createFakeReact({ withComponent: true })
const mainApp = applyPlugin(mainReact.React)
after(() => { mainApp.dispose() })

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
function findConfigSavePost() {
  return [...fetchCalls].reverse().find((c) => {
    if (!c.url.includes('/config') || c.method !== 'POST') return false
    try {
      const parsed = JSON.parse(c.body || '{}')
      const keys = Object.keys(parsed)
      return !(keys.length === 1 && keys[0] === 'languageEffective')
    } catch { return false }
  })
}
async function waitForConfigSave(timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const req = findConfigSavePost()
    if (req) return req
    await delay(25)
  }
  return findConfigSavePost()
}

async function mountView(which = 'panel', opts = {}) {
  configVar = { ...BASE_CONFIG, ...(opts.config || {}) }
  statusVar = { ...DEFAULT_STATUS, ...(opts.status || {}) }
  snoozeUntilVar = Number(opts.snoozeUntil || 0)
  customFetchHandler = opts.fetchHandler || null
  fetchCalls = []
  window.localStorage.removeItem('dsh-notification:settings-tab')
  const comp = which === 'bundle' ? mainApp.bundle : mainApp.panel
  const root = mainReact.createRoot(comp, {})
  const tree = await root.settle()
  return { root, tree }
}

// ── 1. settings.section.icon registration, SVG shape, 0.3.x fallback & disposer cleanup ──
test('1. settings.section.icon 注册、SVG 结构、0.3.x 异常兜底与卸载清理', () => {
  const { React, createRoot } = createFakeReact({ withComponent: true })
  const app = applyPlugin(React)
  assert.ok(typeof app.icon === 'function', '应注册 settings.section.icon 组件')
  const iconRoot = createRoot(app.icon, { size: 18, active: true })
  const svg = iconRoot.render()
  assert.equal(svg.type, 'svg', 'icon 根元素必须是 svg')
  assert.equal(svg.props.viewBox, '0 0 16 16')
  assert.equal(svg.props.width, 18)
  assert.equal(svg.props.height, 18)
  assert.equal(svg.props.stroke, 'currentColor')
  assert.equal(svg.props.fill, 'none')
  assert.equal(svg.props.strokeWidth, 1.4)
  assert.equal(svg.props['aria-hidden'], 'true')
  app.dispose()
  assert.ok(app.slotDisposed.includes('settings.section.icon:dsh-notification'), 'dispose() 必须释放 settings.section.icon disposer')

  // 0.3.x compatibility: throwing on settings.section.icon must not break settings.section or bundle
  const app03 = applyPlugin(React, { throwOnIconSlot: true })
  assert.equal(app03.icon, undefined, '不支持时不得注册 icon')
  assert.ok(typeof app03.panel === 'function', 'settings.section 仍必须成功注册')
  assert.ok(typeof app03.bundle === 'function', 'plugins.bundle.config 仍必须成功注册')
  app03.dispose()
})

// ── 2. Per-type test selector (CustomSelect, zero <select>) sending { kind } to POST /test ──
test('2. 按类型测试下拉（自绘零 <select>）并向 POST /test 发送 { kind }', async () => {
  const m = await mountView('panel', { config: { enabled: true } })
  try {
    let tree = m.tree
    assert.equal(findAll(tree, (n) => n.type === 'select').length, 0, '严禁原生 <select>')
    const selectWrap = findOne(tree, (n) => n.props && n.props['data-role'] === 'test-kind-select')
    assert.ok(selectWrap, '应渲染 data-role="test-kind-select" 自绘下拉')
    const trigger = findOne(selectWrap, (n) => n.type === 'button' && n.props['aria-haspopup'] === 'listbox')
    assert.ok(trigger, '应找到触发按钮')
    trigger.props.onClick({ currentTarget: { getBoundingClientRect: () => ({ top: 100, bottom: 130 }), parentElement: null } })
    tree = await m.root.settle()

    const openWrap = findOne(tree, (n) => n.props && n.props['data-role'] === 'test-kind-select')
    const options = findAll(openWrap, (n) => n.type === 'button' && n.props.role === 'option')
    assert.equal(options.length, 5, '应包含 5 种测试类型选项')
    // Select 'approval' (2nd option)
    options[1].props.onClick()
    tree = await m.root.settle()

    const sendBtn = findOne(tree, (n) => n.type === 'button' && n.props['data-action'] === 'send-test')
    assert.ok(sendBtn, '应找到发送测试通知按钮')
    sendBtn.props.onClick()
    await delay(30)
    tree = await m.root.settle()

    const testReq = fetchCalls.find((c) => c.url.includes('/test') && c.method === 'POST')
    assert.ok(testReq, '应发起 POST /test')
    assert.deepEqual(JSON.parse(testReq.body), { kind: 'approval' }, 'POST /test body 必须包含选中的 { kind }')
  } finally {
    m.root.unmount()
  }
})

// ── 3. repeatPendingSec presets + numeric input + progressive disclosure of escalatePendingToWebhook ──
test('3. repeatPendingSec 预设与数字输入，及 escalatePendingToWebhook 渐进披露', async () => {
  // Hidden when repeatPendingSec === 0 even if webhookEnabled === true
  const m = await mountView('panel', { config: { enabled: true, repeatPendingSec: 0, webhookEnabled: true } })
  try {
    let tree = m.tree
    const presets = findOne(tree, (n) => n.props && n.props['data-role'] === 'repeat-pending-presets')
    assert.ok(presets, '应渲染 repeat-pending-presets')
    assert.equal(findOne(tree, (n) => n.props && n.props['data-role'] === 'escalate-pending-row'), null, 'repeatPendingSec=0 时不得显示升级子行')

    // Click 3m (180s) preset
    const btn180 = findOne(presets, (n) => n.type === 'button' && n.props['data-repeat-sec'] === '180')
    assert.ok(btn180)
    btn180.props.onClick()
    tree = await m.root.settle()

    const escalateRow = findOne(tree, (n) => n.props && n.props['data-role'] === 'escalate-pending-row')
    assert.ok(escalateRow, 'repeatPendingSec>0 且 webhookEnabled=true 时应显示升级子行')
    assert.equal(escalateRow.props['data-webhook-ready'], 'true', 'webhookEnabled=true 时 data-webhook-ready 必须为 true')
    assert.ok(!String(escalateRow.props.className || '').split(/\s+/).includes('dshnotify-row-dim'), 'webhookEnabled=true 时升级子行不应置灰')

    // Numeric input draft-on-edit & clamp-on-blur (e.g. 10 -> clamps to 30)
    const numInput = findOne(tree, (n) => n.type === 'input' && n.props['data-role'] === 'repeat-pending-input')
    assert.ok(numInput)
    numInput.props.onChange({ target: { value: '10' } })
    tree = await m.root.settle()
    assert.equal(findOne(tree, (n) => n.type === 'input' && n.props['data-role'] === 'repeat-pending-input').props.value, '10')
    findOne(tree, (n) => n.type === 'input' && n.props['data-role'] === 'repeat-pending-input').props.onBlur()
    tree = await m.root.settle()
    assert.equal(Number(findOne(tree, (n) => n.type === 'input' && n.props['data-role'] === 'repeat-pending-input').props.value), 30, '小于 30 的正数失焦应钳制为 30')

    // Toggle escalatePendingToWebhook
    const escToggle = findOne(findOne(tree, (n) => n.props && n.props['data-role'] === 'escalate-pending-row'), (n) => n.type === 'button' && n.props.role === 'switch')
    assert.ok(escToggle && !escToggle.props.disabled, 'webhookEnabled=true 时升级开关必须可用')
    escToggle.props.onClick()
    tree = await m.root.settle()

    const saveReq = await waitForConfigSave()
    assert.ok(saveReq, '应自动保存 POST /config')
    const savedBody = JSON.parse(saveReq.body)
    assert.equal(savedBody.repeatPendingSec, 30)
    assert.equal(savedBody.escalatePendingToWebhook, true)
  } finally {
    m.root.unmount()
  }

  // Dimmed & disabled with hint when webhookEnabled === false and repeatPendingSec > 0 (discoverability)
  const m2 = await mountView('panel', { config: { enabled: true, repeatPendingSec: 120, webhookEnabled: false } })
  try {
    const dimRow = findOne(m2.tree, (n) => n.props && n.props['data-role'] === 'escalate-pending-row')
    assert.ok(dimRow, 'webhookEnabled=false 且 repeatPendingSec>0 时应渲染置灰升级子行以提高可发现性')
    assert.equal(dimRow.props['data-webhook-ready'], 'false', 'webhookEnabled=false 时 data-webhook-ready 必须为 false')
    assert.ok(String(dimRow.props.className || '').split(/\s+/).includes('dshnotify-row-dim'), 'webhookEnabled=false 时升级子行应带 dshnotify-row-dim')
    const dimSwitch = findOne(dimRow, (n) => n.type === 'button' && n.props.role === 'switch')
    assert.ok(dimSwitch && dimSwitch.props.disabled === true, 'webhookEnabled=false 时升级开关必须 disabled')
    assert.equal(dimSwitch.props['aria-checked'], 'false')
    const dimText = collectText(dimRow).join(' ')
    assert.ok(dimText.includes('需先在「静默与规则」启用 Webhook') || dimText.includes('Enable Webhook in Rules first'), '未启用 Webhook 时应展示 escalateNeedWebhook 提示：' + dimText)
  } finally {
    m2.root.unmount()
  }
})

// ── 4. TTS preview button sending { mode: 'tts', voice, rate } and hidden on Web / headless Linux ──
test('4. 语音试听按钮调用 POST /preview { mode: "tts", voice, rate }，Web/无 TTS Linux 隐藏', async () => {
  const m = await mountView('panel', {
    config: { enabled: true, ttsEnabled: true, ttsVoice: 'Microsoft Xiaoxiao', ttsRate: 1.3 },
    status: { platform: 'win32', channel: 'winrt', ttsAvailable: true, health: { level: 'ok', title: 'OK', hint: '', actions: [] } },
  })
  try {
    let tree = m.tree
    findOne(tree, (n) => n.type === 'button' && n.props['data-tab'] === 'audio').props.onClick()
    tree = await m.root.settle()
    const previewBtn = findOne(tree, (n) => n.type === 'button' && n.props['data-action'] === 'preview-tts')
    assert.ok(previewBtn, '原生支持 TTS 且开启时应显示试听语音按钮')
    previewBtn.props.onClick()
    await delay(30)
    tree = await m.root.settle()

    const previewReq = fetchCalls.find((c) => c.url.includes('/preview') && c.method === 'POST')
    assert.ok(previewReq, '应发起 POST /preview')
    assert.deepEqual(JSON.parse(previewReq.body), { mode: 'tts', voice: 'Microsoft Xiaoxiao', rate: 1.3 })
    const statusNote = findOne(tree, (n) => n.props && n.props['data-role'] === 'tts-preview-status')
    assert.ok(statusNote, '试听后应显示行内状态反馈')
  } finally {
    m.root.unmount()
  }

  // Hidden on Web channel
  const mWeb = await mountView('panel', {
    config: { enabled: true, ttsEnabled: true },
    status: { platform: 'linux', channel: 'web', ttsAvailable: false, health: { level: 'ok', title: 'OK', hint: '', actions: [] } },
  })
  try {
    let tree = mWeb.tree
    findOne(tree, (n) => n.type === 'button' && n.props['data-tab'] === 'audio').props.onClick()
    tree = await mWeb.root.settle()
    assert.equal(findOne(tree, (n) => n.type === 'button' && n.props['data-action'] === 'preview-tts'), null, 'Web 通道不得显示试听语音按钮')
  } finally {
    mWeb.root.unmount()
  }

  // Hidden on headless Linux without TTS
  const mLinux = await mountView('panel', {
    config: { enabled: true, ttsEnabled: true },
    status: { platform: 'linux', channel: 'linux-freedesktop', ttsAvailable: false, health: { level: 'ok', title: 'OK', hint: '', actions: [] } },
  })
  try {
    let tree = mLinux.tree
    findOne(tree, (n) => n.type === 'button' && n.props['data-tab'] === 'audio').props.onClick()
    tree = await mLinux.root.settle()
    assert.equal(findOne(tree, (n) => n.type === 'button' && n.props['data-action'] === 'preview-tts'), null, '无 TTS 的 Linux 不得显示试听语音按钮')
  } finally {
    mLinux.root.unmount()
  }
})

// ── 5. In-Settings quick snooze (15m/30m/1h/2h + cancel) & zero topbar/toast buttons ──
test('5. Rules 页内快速临时静音（15m/30m/1h/2h + 取消）发送 POST /snooze，无顶栏药丸', async () => {
  const m = await mountView('panel', { config: { enabled: true } })
  try {
    let tree = m.tree
    findOne(tree, (n) => n.type === 'button' && n.props['data-tab'] === 'rules').props.onClick()
    tree = await m.root.settle()
    const timingHead = findOne(tree, (n) => n.type === 'button' && n.props['data-section'] === 'timing')
    if (timingHead.props['aria-expanded'] === 'false') { timingHead.props.onClick(); tree = await m.root.settle() }

    const quickSnooze = findOne(tree, (n) => n.props && n.props['data-role'] === 'quick-snooze')
    assert.ok(quickSnooze, 'Rules 页 timing 卡内应有 quick-snooze')
    for (const min of ['15', '30', '60', '120']) {
      assert.ok(findOne(quickSnooze, (n) => n.type === 'button' && n.props['data-snooze-min'] === min), '应有 ' + min + 'm 静音按钮')
    }
    // Trigger 30m snooze
    findOne(quickSnooze, (n) => n.type === 'button' && n.props['data-snooze-min'] === '30').props.onClick()
    await delay(30)
    tree = await m.root.settle()

    const snoozePost = fetchCalls.find((c) => c.url.includes('/snooze') && c.method === 'POST')
    assert.ok(snoozePost)
    assert.deepEqual(JSON.parse(snoozePost.body), { minutes: 30 })
    const cancelBtn = findOne(tree, (n) => n.type === 'button' && n.props['data-action'] === 'cancel-snooze')
    assert.ok(cancelBtn, '生效后应显示取消临时静音按钮')

    // Cancel snooze
    cancelBtn.props.onClick()
    await delay(30)
    tree = await m.root.settle()
    const snoozePosts = fetchCalls.filter((c) => c.url.includes('/snooze') && c.method === 'POST')
    assert.deepEqual(JSON.parse(snoozePosts[snoozePosts.length - 1].body), { minutes: 0 })
    assert.equal(findOne(tree, (n) => n.type === 'button' && n.props['data-action'] === 'cancel-snooze'), null, '取消后应隐藏取消按钮')
  } finally {
    m.root.unmount()
  }
  assert.ok(!clientSrc.includes('topbar.actions') && !clientSrc.includes('header.actions'), '绝不注册顶栏静音药丸')
})

// ── 6. quietDays weekday chips toggling sorted 0..6 array & saving via POST /config ──
test('6. quietDays 星期静音 chips 切换有序 0..6 数组并保存至 POST /config', async () => {
  const m = await mountView('panel', { config: { enabled: true, quietStart: '22:00', quietEnd: '07:00', quietDays: [] } })
  try {
    let tree = m.tree
    findOne(tree, (n) => n.type === 'button' && n.props['data-tab'] === 'rules').props.onClick()
    tree = await m.root.settle()
    const timingHead = findOne(tree, (n) => n.type === 'button' && n.props['data-section'] === 'timing')
    if (timingHead.props['aria-expanded'] === 'false') { timingHead.props.onClick(); tree = await m.root.settle() }

    const qdRow = findOne(tree, (n) => n.props && n.props['data-role'] === 'quiet-days')
    assert.ok(qdRow, '应渲染 quiet-days 行')
    const everyDayBtn = findOne(qdRow, (n) => n.type === 'button' && n.props['data-action'] === 'quiet-days-everyday')
    assert.ok(everyDayBtn, '应渲染「每天」快捷按钮')
    assert.equal(everyDayBtn.props['aria-pressed'], 'true', 'quietDays=[] 时「每天」应高亮选中')
    const dayBtns = findAll(qdRow, (n) => n.type === 'button' && n.props['data-weekday'] !== undefined)
    assert.equal(dayBtns.length, 7, '应有 7 个星期按钮')

    // Click Fri (5), then Mon (1) -> should produce sorted [1, 5] and unpress 「每天」
    findOne(qdRow, (n) => n.props['data-weekday'] === '5').props.onClick()
    tree = await m.root.settle()
    findOne(findOne(tree, (n) => n.props && n.props['data-role'] === 'quiet-days'), (n) => n.props['data-weekday'] === '1').props.onClick()
    tree = await m.root.settle()
    const everyDayAfter = findOne(findOne(tree, (n) => n.props && n.props['data-role'] === 'quiet-days'), (n) => n.props['data-action'] === 'quiet-days-everyday')
    assert.equal(everyDayAfter.props['aria-pressed'], 'false', '勾选具体星期后「每天」应取消高亮')

    const saveReq = await waitForConfigSave()
    assert.ok(saveReq)
    assert.deepEqual(JSON.parse(saveReq.body).quietDays, [1, 5], 'quietDays 应为升序唯一整数数组 [1, 5]')

    // Clicking 「每天」 resets back to []
    everyDayAfter.props.onClick()
    tree = await m.root.settle()
    assert.equal(findOne(findOne(tree, (n) => n.props && n.props['data-role'] === 'quiet-days'), (n) => n.props['data-action'] === 'quiet-days-everyday').props['aria-pressed'], 'true')
  } finally {
    m.root.unmount()
  }
  // When quietStart / quietEnd are empty, quiet-days row stays progressively hidden
  const mEmpty = await mountView('panel', { config: { enabled: true, quietStart: '', quietEnd: '', quietDays: [] } })
  try {
    let tree = mEmpty.tree
    findOne(tree, (n) => n.type === 'button' && n.props['data-tab'] === 'rules').props.onClick()
    tree = await mEmpty.root.settle()
    assert.equal(findOne(tree, (n) => n.props && n.props['data-role'] === 'quiet-days'), null, '未配置静音时段时应渐进隐藏静音生效日')
  } finally {
    mEmpty.root.unmount()
  }
})

// ── 7. mutedWorkspaces workspace header toggle + offline muted workspace chip unmute ──
test('7. mutedWorkspaces 工作区头切换与离线工作区 chip 取消静音', async () => {
  const m = await mountView('panel', {
    config: { enabled: true, mutedWorkspaces: ['C:/repo/offline-proj'] },
  })
  try {
    let tree = m.tree
    findOne(tree, (n) => n.type === 'button' && n.props['data-tab'] === 'rules').props.onClick()
    tree = await m.root.settle()

    // Offline muted workspace chip should be visible with basename 'offline-proj'
    const offlineBox = findOne(tree, (n) => n.props && n.props['data-role'] === 'offline-muted-workspaces')
    assert.ok(offlineBox, '应显示离线已静音工作区列表')
    assert.ok(collectText(offlineBox).join('').includes('offline-proj'), '离线工作区应显示目录 basename')

    // Toggle active workspace C:/repo/main on
    const wsBtn = findOne(tree, (n) => n.type === 'button' && n.props['data-action'] === 'mute-workspace' && n.props['data-workspace-path'] === 'C:/repo/main')
    assert.ok(wsBtn, '活动工作区组头应有 mute-workspace 按钮')
    assert.equal(wsBtn.props['aria-pressed'], 'false')
    wsBtn.props.onClick({ stopPropagation() {} })
    tree = await m.root.settle()
    const wsBtnAfter = findOne(tree, (n) => n.type === 'button' && n.props['data-action'] === 'mute-workspace' && n.props['data-workspace-path'] === 'C:/repo/main')
    assert.equal(wsBtnAfter.props['aria-pressed'], 'true')

    // Unmute offline workspace via × button
    const unmuteOff = findOne(tree, (n) => n.type === 'button' && n.props['data-action'] === 'unmute-offline-workspace')
    assert.ok(unmuteOff)
    unmuteOff.props.onClick()
    tree = await m.root.settle()
    assert.equal(findOne(tree, (n) => n.props && n.props['data-role'] === 'offline-muted-workspaces'), null, '取消静音后离线工作区列表应消失')

    const saveReq = await waitForConfigSave()
    assert.ok(saveReq)
    assert.deepEqual(JSON.parse(saveReq.body).mutedWorkspaces, ['C:/repo/main'])
  } finally {
    m.root.unmount()
  }
})

// ── 8. Webhook live telemetry strip (shown when webhookEnabled && webhookTelemetry, hidden when disabled) ──
test('8. Webhook 实时遥测条：启用且有数据时渲染计数，禁用时隐藏且不泄 URL', async () => {
  const telemetry = { sent: 12, failed: 2, dropped: 1, retried: 3, lastOk: true, lastStatus: 200, lastReason: '', lastAt: Date.now() }
  const m = await mountView('panel', {
    config: { enabled: true, webhookEnabled: true, webhookUrl: 'https://secret.example.com/hook?token=abc' },
    status: { ...DEFAULT_STATUS, webhookTelemetry: telemetry },
  })
  try {
    let tree = m.tree
    findOne(tree, (n) => n.type === 'button' && n.props['data-tab'] === 'rules').props.onClick()
    tree = await m.root.settle()
    const whHead = findOne(tree, (n) => n.type === 'button' && n.props['data-section'] === 'webhook')
    if (whHead.props['aria-expanded'] === 'false') { whHead.props.onClick(); tree = await m.root.settle() }

    const strip = findOne(tree, (n) => n.props && n.props['data-role'] === 'webhook-telemetry')
    assert.ok(strip, '应渲染 data-role="webhook-telemetry" 遥测条')
    const txt = collectText(strip).join(' ')
    assert.ok(txt.includes('12') && txt.includes('2') && txt.includes('1') && txt.includes('3'), '应展示 sent/failed/dropped/retried 计数：' + txt)
    assert.ok(txt.includes('HTTP 200'), '应展示最近状态：' + txt)
    assert.ok(!txt.includes('secret.example.com') && !txt.includes('token='), '遥测条绝不得泄露 URL 或密钥')
  } finally {
    m.root.unmount()
  }

  // Hidden when webhookEnabled === false
  const mOff = await mountView('panel', {
    config: { enabled: true, webhookEnabled: false },
    status: { ...DEFAULT_STATUS, webhookTelemetry: telemetry },
  })
  try {
    let tree = mOff.tree
    findOne(tree, (n) => n.type === 'button' && n.props['data-tab'] === 'rules').props.onClick()
    tree = await mOff.root.settle()
    const whHead = findOne(tree, (n) => n.type === 'button' && n.props['data-section'] === 'webhook')
    if (whHead.props['aria-expanded'] === 'false') { whHead.props.onClick(); tree = await mOff.root.settle() }
    assert.equal(findOne(tree, (n) => n.props && n.props['data-role'] === 'webhook-telemetry'), null, 'webhook 禁用时不得显示遥测条')
  } finally {
    mOff.root.unmount()
  }
})

// ── 9. Redline self-check: 19 --dsw-* tokens, font-weight 400 only, 0 <select>, 6-lang symmetry & 0 dead keys ──
test('9. 红线自检：19 个 --dsw-* 白名单、font-weight 全 400、零 <select>、六语全对称且无死键', () => {
  const usedTokens = new Set([...clientSrc.matchAll(/--dsw-[a-z0-9-]+/g)].map((m) => m[0]))
  const allowed = new Set(TOKEN_WHITELIST)
  for (const tok of usedTokens) assert.ok(allowed.has(tok), '白名单外 token：' + tok)
  for (const tok of TOKEN_WHITELIST) assert.ok(usedTokens.has(tok), '缺少白名单 token：' + tok)

  for (const m of clientSrc.matchAll(/font-weight\s*:\s*([^;}"']+)/gi)) {
    assert.equal(m[1].trim(), '400', '发现非 400 font-weight：' + m[0])
  }
  for (const m of clientSrc.matchAll(/fontWeight\s*:\s*([^,}\s]+)/g)) {
    assert.equal(m[1].replace(/['"]/g, '').trim(), '400', '发现非 400 fontWeight：' + m[0])
  }
  assert.ok(!/<select\b|createElement\(['"]select['"]|\bh\(['"]select['"]/.test(clientSrc), '严禁使用原生 <select>')

  const begin = '// === I18N STRINGS BEGIN ==='
  const end = '// === I18N STRINGS END ==='
  const block = clientSrc.slice(clientSrc.indexOf(begin) + begin.length, clientSrc.indexOf(end))
  const STRINGS_UI = new Function(block + '\nreturn STRINGS_UI;')()
  const placeholders = (v) => [...new Set([...String(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
  const enKeys = Object.keys(STRINGS_UI.en).sort()
  for (const loc of LOCALES) {
    assert.deepEqual(Object.keys(STRINGS_UI[loc]).sort(), enKeys, loc + ' 键集必须与 en 完全一致')
    for (const k of enKeys) {
      assert.ok(typeof STRINGS_UI[loc][k] === 'string' && STRINGS_UI[loc][k].trim().length > 0, loc + ' ' + k + ' 不得为空')
      assert.deepEqual(placeholders(STRINGS_UI[loc][k]), placeholders(STRINGS_UI.en[k]), loc + ' ' + k + ' 占位符必须一致')
    }
  }
  assert.ok(!STRINGS_UI['zh-Hant']['ui.repeatPending.escalateDesc'].includes('脫敏'), 'zh-Hant 须用去識別化，不得用脫敏')

  const codeAfterI18n = clientSrc.slice(clientSrc.indexOf(end))
  const newKeys = [
    'ui.test.kindAria', 'ui.field.repeatPendingSec', 'ui.field.escalatePendingToWebhook',
    'ui.repeatPending.title', 'ui.repeatPending.desc', 'ui.repeatPending.off', 'ui.repeatPending.inputAria',
    'ui.repeatPending.escalateTitle', 'ui.repeatPending.escalateDesc',
    'ui.tts.previewBtn', 'ui.tts.previewing', 'ui.tts.previewPlayed', 'ui.tts.previewSkipped', 'ui.tts.previewFailed',
    'ui.snooze.quickTitle', 'ui.snooze.quickDesc', 'ui.snooze.cancel', 'ui.snooze.remaining',
    'ui.snooze.applied', 'ui.snooze.cancelled', 'ui.snooze.failed',
    'ui.field.quietDays', 'ui.quietDays.title', 'ui.quietDays.desc',
    'ui.weekday.0', 'ui.weekday.1', 'ui.weekday.2', 'ui.weekday.3', 'ui.weekday.4', 'ui.weekday.5', 'ui.weekday.6',
    'ui.field.mutedWorkspaces', 'ui.mute.wsMuteBtn', 'ui.mute.wsMutedBtn', 'ui.mute.wsMuteAria', 'ui.mute.wsUnmuteAria',
    'ui.mute.offlineWsLabel',
    'ui.webhook.telemetrySummary', 'ui.webhook.telemetryLastOk', 'ui.webhook.telemetryLastFail',
  ]
  for (const key of newKeys) {
    assert.ok(enKeys.includes(key), '缺少新增 key：' + key)
    assert.ok(codeAfterI18n.includes("'" + key + "'") || codeAfterI18n.includes('"' + key + '"'), '新增 key 不得为死键：' + key)
  }
})
