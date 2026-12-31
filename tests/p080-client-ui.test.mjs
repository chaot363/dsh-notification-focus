// origin: gemlatch-worker/w3-b-client-ui | 2026-12-31 | 0.8.0 W3-B client UI tests: 6-language symmetry, multi-webhook targets, burst digest, OS-adaptive autoDismissToasts, workspace priority rules, 7d history insights + Markdown export, CSS & UI redlines
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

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

const P080_UI_KEYS = [
  'ui.field.digestWindowSec',
  'ui.field.autoDismissToasts',
  'ui.field.workspaceRules',
  'ui.field.webhookTargets',
  'ui.webhook.targets.title',
  'ui.webhook.targets.desc',
  'ui.webhook.targets.add',
  'ui.webhook.targets.empty',
  'ui.webhook.targets.edit',
  'ui.webhook.targets.done',
  'ui.webhook.targets.remove',
  'ui.webhook.targets.test',
  'ui.webhook.targets.testing',
  'ui.webhook.targets.saveBtn',
  'ui.webhook.targets.saving',
  'ui.webhook.targets.saved',
  'ui.webhook.targets.nameLabel',
  'ui.webhook.targets.namePlaceholder',
  'ui.webhook.targets.urlStored',
  'ui.webhook.targets.urlUnset',
  'ui.webhook.targets.urlKeepPlaceholder',
  'ui.webhook.targets.clearUrl',
  'ui.webhook.targets.clearSecret',
  'ui.webhook.targets.enabledAria',
  'ui.webhook.targets.defaultName',
  'ui.webhook.targets.unsavedHint',
  'ui.digest.title',
  'ui.digest.desc',
  'ui.digest.off',
  'ui.autoDismiss.title',
  'ui.autoDismiss.desc',
  'ui.wsRule.aria',
  'ui.wsRule.default',
  'ui.wsRule.muted',
  'ui.wsRule.urgentOnly',
  'ui.wsRule.alwaysNotify',
  'ui.history.insights.aria',
  'ui.history.insights.total',
  'ui.history.insights.delivered',
  'ui.history.insights.suppressed',
  'ui.history.insights.medianApproval',
  'ui.history.insights.na',
  'ui.history.exportMd',
]

// ── Minimal browser stubs ──
let copiedClipboardText = ''
Object.defineProperty(globalThis, 'navigator', {
  value: {
    languages: ['en-US'],
    clipboard: {
      writeText: async (txt) => { copiedClipboardText = String(txt) },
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
  __ModuleLoader__: { load(captured) { globalThis.__p080ClientSpec = captured } },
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
  text: async () => JSON.stringify(payload),
})
const textResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => body,
  json: async () => ({}),
})

const DEFAULT_CHOICES = ['Notification.Default', 'Notification.IM', 'Notification.Mail', 'Notification.Reminder', 'None']
const BASE_CONFIG = {
  enabled: true, types: [], typesMode: 'all', sounds: {}, soundVolume: 100, choices: DEFAULT_CHOICES.slice(),
  minDurationSec: 0, repeatPendingSec: 0, escalatePendingToWebhook: false,
  digestWindowSec: 0, autoDismissToasts: true, workspaceRules: {},
  idleEnabled: false, idleMs: 60000, quietStart: '', quietEnd: '', quietDays: [], approvalGraceMs: 6000,
  alwaysNotify: false, clickEnabled: true, pauseButtons: false, approvalButtons: false, approveEnabled: false,
  ttsEnabled: false, ttsVoice: '', ttsRate: 1.0, voices: [], customSounds: {}, historyEnabled: true,
  mutedSessions: [], mutedWorkspaces: [], respectSystemDnd: false, language: 'en', rev: 20,
  webhookEnabled: false, webhookUrl: '', webhookTemplate: 'generic', webhookTrigger: 'away',
  webhookSecret: '', webhookPayloadFormat: 'text', webhookQuietPolicy: 'follow-local', webhookKinds: [],
  webhookTargets: [],
}
const DEFAULT_STATUS = {
  platform: 'win32', channel: 'windows-toast', ttsAvailable: true,
  health: { level: 'ok', title: 'OK', hint: '', actions: [] }, text: 'OK',
}
const DEFAULT_INSIGHTS = {
  windowDays: 7,
  total: 42,
  delivered: 30,
  suppressed: 10,
  failed: 1,
  timeout: 1,
  byKind: { success: 25, approval: 10, error: 7 },
  suppressedByReason: { quiet: 6, muted: 4 },
  webhookSent: 5,
  webhookFailed: 0,
  webhookTimeout: 0,
  webhookDropped: 0,
  approvalResponseCount: 8,
  medianApprovalResponseMs: 4200,
}

let fetchCalls = []
let configVar = { ...BASE_CONFIG }
let statusVar = { ...DEFAULT_STATUS }
let insightsVar = { ...DEFAULT_INSIGHTS }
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
  if (u.includes('/voices')) return jsonResponse({ voices: [] })
  if (u.includes('/history/insights')) return jsonResponse({ ok: true, insights: insightsVar })
  if (u.includes('/history/export')) {
    if (u.includes('format=md')) return textResponse('| Time | Kind | Status |\n| --- | --- | --- |\n| 12:00 | success | delivered |\n')
    return jsonResponse({ ok: true, v: 2, exportedAt: '2026-12-31T00:00:00.000Z', count: 0, items: [] })
  }
  if (u.includes('/history')) return jsonResponse({ items: [] })
  if (u.includes('/snooze')) return jsonResponse({ snoozeUntil: 0 })
  if (u.includes('/webhook/test')) {
    let parsed = {}
    try { parsed = JSON.parse(body || '{}') } catch { /* ignore */ }
    return jsonResponse({ ok: true, status: 200, host: 'hooks.example.com', targetId: parsed.targetId || '' })
  }
  if (u.includes('/test')) return jsonResponse({ ok: true, delivered: true, note: 'Sent' })
  if (u.includes('/navigate')) return jsonResponse({ sessionId: null })
  return jsonResponse({ ok: true })
}

await import(pathToFileURL(CLIENT_PATH).href)
const spec = globalThis.__p080ClientSpec
assert.ok(spec && typeof spec.factory === 'function', 'client.js must register via window.__ModuleLoader__.load')

function createFakeReact() {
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
  React.Component = class Component {
    constructor(props) { this.props = props || {}; this.state = {} }
    setState(updater) {
      const next = typeof updater === 'function' ? updater(this.state) : updater
      this.state = { ...this.state, ...(next || {}) }
      renderRuntime.dirty = true
    }
  }
  React.Component.prototype.isReactComponent = true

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
        throw new Error('render did not converge')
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

function applyPlugin(React) {
  const mod = spec.factory((name) => {
    if (name === 'react') return React
    throw new Error('missing module: ' + name)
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
        getSnapshot: () => ({ byId: sampleSessions }),
        subscribe: () => () => {},
      },
      navigate: () => {},
    },
    slots: {
      inject(_name, cb) { return cb() },
      register(options, component) {
        const key = options.name + ':' + (options.key || options.id)
        registered.set(key, component)
        return () => {}
      },
      entries() { return [] },
    },
    get(name) {
      if (name === 'workspaces') {
        return { list: { getSnapshot: () => ({ items: sampleWorkspaces, archivedSessionIds: [], pinnedSessionIds: [] }) } }
      }
      return undefined
    },
    on() { return () => {} },
  })
  return {
    panel: registered.get('settings.section:dsh-notification'),
    bundle: registered.get('plugins.bundle.config:' + PACKAGE_NAME),
    dispose() { for (const d of disposers) { try { d() } catch { /* ignore */ } } },
  }
}

const mainReact = createFakeReact()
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

function findConfigSavePosts() {
  return fetchCalls.filter((c) => {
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
    const posts = findConfigSavePosts()
    if (posts.length > 0) return posts[posts.length - 1]
    await delay(25)
  }
  const posts = findConfigSavePosts()
  return posts[posts.length - 1] || null
}

async function mountView(which = 'panel', opts = {}) {
  configVar = { ...BASE_CONFIG, ...(opts.config || {}) }
  statusVar = { ...DEFAULT_STATUS, ...(opts.status || {}) }
  insightsVar = opts.insights === null ? null : { ...DEFAULT_INSIGHTS, ...(opts.insights || {}) }
  customFetchHandler = opts.fetchHandler || null
  fetchCalls = []
  copiedClipboardText = ''
  window.localStorage.removeItem('dsh-notification:settings-tab')
  const comp = which === 'bundle' ? mainApp.bundle : mainApp.panel
  const root = mainReact.createRoot(comp, {})
  let tree = await root.settle()
  await delay(10)
  tree = await root.settle()
  return { root, tree }
}

// ── 1. 6-Language Symmetry for 0.8.0 UI Keys ──
test('1. 6-language UI key & placeholder symmetry for all 0.8.0 keys', () => {
  const begin = clientSrc.indexOf('// === I18N STRINGS BEGIN ===')
  const end = clientSrc.indexOf('// === I18N STRINGS END ===')
  assert.ok(begin >= 0 && end > begin, 'client.js must contain I18N STRINGS markers')
  const sandbox = {}
  vm.runInNewContext(clientSrc.slice(begin, end) + '\nthis.__S = STRINGS_UI;', sandbox)
  const S = sandbox.__S
  assert.ok(S && typeof S === 'object')

  const placeholdersOf = (str) => [...new Set((String(str).match(/\{[a-zA-Z0-9_]+\}/g) || []))].sort()

  for (const key of P080_UI_KEYS) {
    const refPh = placeholdersOf(S.en[key])
    for (const loc of LOCALES) {
      assert.equal(typeof S[loc][key], 'string', `locale ${loc} missing key ${key}`)
      assert.ok(S[loc][key].trim().length > 0, `locale ${loc} empty key ${key}`)
      assert.deepEqual(placeholdersOf(S[loc][key]), refPh, `placeholder mismatch for ${loc}.${key}`)
    }
  }
  assert.ok(S['zh-Hant']['ui.webhook.targets.desc'].includes('去識別化'), 'zh-Hant must use Traditional Chinese terminology (去識別化)')
  assert.equal(S['zh-Hant']['ui.history.exportMd'], '匯出 Markdown')
})

// ── 2. Multi-Webhook Targets (Redacted Host, Add up to 4, Remove, Test, Explicit Save) ──
test('2. Multi-webhook targets: redacted host, add up to 4, remove, per-target test, explicit webhookTargetsPatch save', async () => {
  const initialTargets = [
    {
      id: 'ops',
      name: 'Ops Pager',
      enabled: true,
      hasUrl: true,
      urlHost: 'hooks.slack.com',
      hasSecret: true,
      headersCount: 1,
      headerNames: ['X-Env'],
      templateSet: false,
      template: 'slack',
      trigger: 'away',
      kinds: ['error', 'approval'],
      payloadFormat: 'text',
      quietPolicy: 'always-send',
    },
  ]
  // Progressive disclosure: disabled webhook hides multi-webhook targets cleanly
  const disabledMount = await mountView('panel', { config: { webhookEnabled: false, webhookTargets: initialTargets } })
  try {
    assert.equal(findOne(disabledMount.tree, (n) => n.props && n.props['data-role'] === 'webhook-targets'), null, 'disabled webhook must hide multi-webhook targets')
  } finally {
    disabledMount.root.unmount()
  }

  const { root, tree: t0 } = await mountView('panel', { config: { webhookEnabled: true, webhookTargets: initialTargets } })
  try {
    const section = findOne(t0, (n) => n.props && n.props['data-role'] === 'webhook-targets')
    assert.ok(section, 'webhook-targets section must render')
    const sectionText = collectText(section).join(' ')
    assert.ok(sectionText.includes('Ops Pager'), 'must show target name')
    assert.ok(sectionText.includes('hooks.slack.com'), 'must show redacted urlHost')
    assert.ok(!sectionText.includes('https://'), 'must never render raw URL in target list')

    // Per-target test button POSTs { targetId: 'ops' }
    const testBtn = findOne(section, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-test' && n.props['data-target-id'] === 'ops')
    assert.ok(testBtn && !testBtn.props.disabled, 'stored target with hasUrl=true must allow Test')
    fetchCalls = []
    testBtn.props.onClick()
    await delay(30)
    await root.settle()
    const testCall = fetchCalls.find((c) => c.url.includes('/webhook/test') && c.method === 'POST')
    assert.ok(testCall, 'per-target Test must POST /api/dsh-notify/webhook/test')
    const testBody = JSON.parse(testCall.body)
    assert.equal(testBody.targetId, 'ops')

    // Add 3 more targets -> total 4, "+ Add target" button must disappear at 4
    let curTree = await root.settle()
    for (let i = 0; i < 3; i++) {
      const addBtn = findOne(curTree, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-add')
      assert.ok(addBtn, `add button must exist when count=${i + 1}`)
      addBtn.props.onClick()
      curTree = await root.settle()
    }
    const targetsAt4 = findAll(curTree, (n) => n.type === 'div' && n.props && typeof n.props['data-target-id'] === 'string' && n.props.className === 'dshnotify-wh-target')
    assert.equal(targetsAt4.length, 4, 'must allow up to 4 targets')
    assert.equal(findOne(curTree, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-add'), null, 'must hide Add button at 4 targets')

    // Typing a URL in the inline edit form must NOT auto-POST /config
    const urlInput = findOne(curTree, (n) => n.type === 'input' && n.props['data-field'] === 'target-url')
    assert.ok(urlInput, 'newly added target must open inline edit form with target-url input')
    fetchCalls = []
    urlInput.props.onChange({ target: { value: 'https://alerts.example.com/hook/secret123' } })
    curTree = await root.settle()
    await delay(600)
    assert.equal(findConfigSavePosts().length, 0, 'editing webhook target must NOT auto-POST /config')

    // Remove one target -> 3 targets remain, Add button reappears
    const removeBtn = findOne(curTree, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-remove' && n.props['data-target-id'] === 'target-1')
    assert.ok(removeBtn, 'remove button must exist')
    removeBtn.props.onClick()
    curTree = await root.settle()
    const targetsAt3 = findAll(curTree, (n) => n.type === 'div' && n.props && n.props.className === 'dshnotify-wh-target')
    assert.equal(targetsAt3.length, 3, 'removing target must leave 3 targets')
    assert.ok(findOne(curTree, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-add'), 'Add button must reappear below 4')

    // Click explicit "Save targets" -> POST /config with webhookTargetsPatch
    const saveBtn = findOne(curTree, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-targets-save')
    assert.ok(saveBtn && !saveBtn.props.disabled, 'Save targets button must be enabled for valid targets')
    fetchCalls = []
    saveBtn.props.onClick()
    const saveReq = await waitForConfigSave(800)
    assert.ok(saveReq, 'Save targets must POST /config')
    const saveBody = JSON.parse(saveReq.body)
    assert.ok(Array.isArray(saveBody.webhookTargetsPatch), 'POST body must include webhookTargetsPatch array')
    assert.equal(saveBody.webhookTargetsPatch.length, 3)
    const opsPatch = saveBody.webhookTargetsPatch.find((t) => t.id === 'ops')
    assert.ok(opsPatch && !('url' in opsPatch) && !('secret' in opsPatch), 'unedited stored target must omit url/secret to preserve stored credentials')
    const addedPatch = saveBody.webhookTargetsPatch.find((t) => t.url === 'https://alerts.example.com/hook/secret123')
    assert.ok(addedPatch, 'edited target URL must be sent in webhookTargetsPatch')
  } finally {
    root.unmount()
  }
})

// ── 3. Dual-Surface DOM ID Isolation for Target Edit Form ──
test('3. Dual-surface DOM ID isolation for webhook target edit form', async () => {
  const { root: pRoot, tree: pTree0 } = await mountView('panel', { config: { webhookEnabled: true, webhookTargets: [] } })
  const { root: bRoot, tree: bTree0 } = await mountView('bundle', { config: { webhookEnabled: true, webhookTargets: [] } })
  try {
    findOne(pTree0, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-add').props.onClick()
    findOne(bTree0, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-add').props.onClick()
    const pTree = await pRoot.settle()
    const bTree = await bRoot.settle()
    const pForm = findOne(pTree, (n) => n.props && n.props.className === 'dshnotify-wh-target-form')
    const bForm = findOne(bTree, (n) => n.props && n.props.className === 'dshnotify-wh-target-form')
    assert.ok(pForm && bForm)
    assert.notEqual(pForm.props.id, bForm.props.id, 'panel and bundle target form IDs must differ via domId()')
    assert.ok(bForm.props.id.endsWith('-base'), 'bundle surface form ID must carry -base suffix')
  } finally {
    pRoot.unmount()
    bRoot.unmount()
  }
})

// ── 4. Burst Digest Chips & Auto-Save ──
test('4. Burst digest chips (0/10/15/30/60) render with aria-pressed and auto-save digestWindowSec', async () => {
  const { root, tree: t0 } = await mountView('panel', { config: { digestWindowSec: 0 } })
  try {
    const row = findOne(t0, (n) => n.props && n.props['data-role'] === 'digest-window')
    assert.ok(row, 'digest-window row must render in timing section')
    const chips = findAll(row, (n) => n.type === 'button' && typeof n.props['data-digest-sec'] === 'string')
    assert.deepEqual(chips.map((c) => c.props['data-digest-sec']), ['0', '10', '15', '30', '60'])
    assert.equal(chips[0].props['aria-pressed'], 'true', '0s must be active initially')

    fetchCalls = []
    chips.find((c) => c.props['data-digest-sec'] === '30').props.onClick()
    const t1 = await root.settle()
    const activeChip = findOne(t1, (n) => n.type === 'button' && n.props['data-digest-sec'] === '30')
    assert.equal(activeChip.props['aria-pressed'], 'true')
    const saveReq = await waitForConfigSave(1000)
    assert.ok(saveReq, 'changing digestWindowSec must trigger auto-save')
    assert.equal(JSON.parse(saveReq.body).digestWindowSec, 30)
  } finally {
    root.unmount()
  }
})

// ── 5. M1 Capability Truthfulness: autoDismissToasts OS-Adaptive Visibility ──
test('5. autoDismissToasts shown on windows-toast/winrt/linux-freedesktop and hidden on macos-notification/web-notification', async () => {
  const shownCases = [
    { platform: 'win32', channel: 'windows-toast' },
    { platform: 'win32', channel: 'winrt' },
    { platform: 'linux', channel: 'linux-freedesktop' },
  ]
  for (const st of shownCases) {
    const { root, tree } = await mountView('panel', { status: { ...DEFAULT_STATUS, ...st } })
    try {
      const row = findOne(tree, (n) => n.props && n.props['data-role'] === 'auto-dismiss-toasts')
      assert.ok(row, `autoDismissToasts must be visible for channel=${st.channel}`)
    } finally {
      root.unmount()
    }
  }

  const hiddenCases = [
    { platform: 'darwin', channel: 'macos-notification' },
    { platform: 'darwin', channel: 'macos-native' },
    { platform: 'linux', channel: 'web-notification' },
    { platform: 'linux', channel: 'web' },
  ]
  for (const st of hiddenCases) {
    const { root, tree } = await mountView('panel', { status: { ...DEFAULT_STATUS, ...st } })
    try {
      const row = findOne(tree, (n) => n.props && n.props['data-role'] === 'auto-dismiss-toasts')
      assert.equal(row, null, `autoDismissToasts must be hidden for channel=${st.channel}`)
    } finally {
      root.unmount()
    }
  }

  // Toggling autoDismissToasts auto-saves false
  const { root, tree } = await mountView('panel', { config: { autoDismissToasts: true }, status: { ...DEFAULT_STATUS, channel: 'windows-toast' } })
  try {
    const row = findOne(tree, (n) => n.props && n.props['data-role'] === 'auto-dismiss-toasts')
    const sw = findOne(row, (n) => (n.type === 'input' && n.props.type === 'checkbox') || (n.type === 'button' && n.props.role === 'switch'))
    assert.ok(sw)
    fetchCalls = []
    if (sw.props.onChange) sw.props.onChange({ target: { checked: false } })
    else sw.props.onClick()
    await root.settle()
    const saveReq = await waitForConfigSave(1000)
    assert.ok(saveReq, 'toggling autoDismissToasts must trigger auto-save')
    assert.equal(JSON.parse(saveReq.body).autoDismissToasts, false)
  } finally {
    root.unmount()
  }
})

// ── 6. Per-Workspace Priority Rule Chips ──
test('6. Per-workspace priority rule chips (default/muted/urgent-only/always-notify) sync with workspaceRules & mutedWorkspaces', async () => {
  const { root, tree: t0 } = await mountView('panel', { config: { workspaceRules: {}, mutedWorkspaces: [] } })
  try {
    const group = findOne(t0, (n) => n.props && n.props['data-role'] === 'workspace-rule-group')
    assert.ok(group, 'workspace-rule-group must render for workspace with path')
    assert.equal(group.props['data-workspace'], 'C:/repo/main')
    const chips = findAll(group, (n) => n.type === 'button' && typeof n.props['data-rule'] === 'string')
    assert.deepEqual(chips.map((c) => c.props['data-rule']), ['default', 'muted', 'urgent-only', 'always-notify'])
    assert.equal(chips[0].props['aria-pressed'], 'true', 'default must be active initially')

    // Switch to urgent-only (mutedWorkspaces remains unchanged empty array -> omitted from delta patch)
    fetchCalls = []
    chips.find((c) => c.props['data-rule'] === 'urgent-only').props.onClick()
    let t1 = await root.settle()
    let saveReq = await waitForConfigSave(1000)
    assert.ok(saveReq)
    let saved = JSON.parse(saveReq.body)
    assert.equal(saved.workspaceRules['C:/repo/main'], 'urgent-only')
    assert.ok(saved.mutedWorkspaces === undefined || saved.mutedWorkspaces.length === 0)

    // Switch to muted -> syncs both workspaceRules and mutedWorkspaces
    fetchCalls = []
    findOne(t1, (n) => n.type === 'button' && n.props['data-rule'] === 'muted').props.onClick()
    t1 = await root.settle()
    saveReq = await waitForConfigSave(1000)
    saved = JSON.parse(saveReq.body)
    assert.equal(saved.workspaceRules['C:/repo/main'], 'muted')
    assert.deepEqual(saved.mutedWorkspaces, ['C:/repo/main'])

    // Switch to always-notify -> removes from mutedWorkspaces, sets workspaceRules
    fetchCalls = []
    findOne(t1, (n) => n.type === 'button' && n.props['data-rule'] === 'always-notify').props.onClick()
    t1 = await root.settle()
    saveReq = await waitForConfigSave(1000)
    saved = JSON.parse(saveReq.body)
    assert.equal(saved.workspaceRules['C:/repo/main'], 'always-notify')
    assert.deepEqual(saved.mutedWorkspaces, [])

    // Switch back to default -> removes key from workspaceRules
    fetchCalls = []
    findOne(t1, (n) => n.type === 'button' && n.props['data-rule'] === 'default').props.onClick()
    await root.settle()
    saveReq = await waitForConfigSave(1000)
    saved = JSON.parse(saveReq.body)
    assert.deepEqual(saved.workspaceRules, {})
    assert.ok(saved.mutedWorkspaces === undefined || saved.mutedWorkspaces.length === 0)
  } finally {
    root.unmount()
  }
})

// ── 7. History 7-Day Insights 4-KPI Strip & Markdown Export ──
test('7. History 7-day insights strip (4 KPIs, numeric ms & null median -> em-dash, fail-open on 404) & Markdown export', async () => {
  // 7a. Populated insights (4200ms -> 4.2s) + Markdown export
  const { root, tree: t0 } = await mountView('panel', { insights: { total: 42, delivered: 30, suppressed: 10, medianApprovalResponseMs: 4200 } })
  try {
    const strip = findOne(t0, (n) => n.props && n.props['data-role'] === 'history-insights')
    assert.ok(strip, 'history-insights strip must render when insights loaded')
    const kpiVal = (k) => {
      const card = findOne(strip, (n) => n.props && n.props['data-kpi'] === k)
      assert.ok(card, `missing KPI card ${k}`)
      const valNode = findOne(card, (n) => n.props && n.props.className === 'dshnotify-insight-val')
      return collectText(valNode).join('')
    }
    assert.equal(kpiVal('total'), '42')
    assert.equal(kpiVal('delivered'), '30')
    assert.equal(kpiVal('suppressed'), '10')
    assert.equal(kpiVal('median-approval'), '4.2s')

    // Markdown export button fetches ?format=md
    const mdBtn = findOne(t0, (n) => n.type === 'button' && n.props['data-action'] === 'history-export-md')
    assert.ok(mdBtn, 'history-export-md button must render')
    fetchCalls = []
    mdBtn.props.onClick()
    await delay(30)
    await root.settle()
    const mdCall = fetchCalls.find((c) => c.url.includes('/history/export') && c.url.includes('format=md'))
    assert.ok(mdCall, 'Export Markdown must call GET /api/dsh-notify/history/export?format=md')
    assert.ok(copiedClipboardText.includes('| Time | Kind | Status |'), 'Markdown content must be copied to clipboard')
  } finally {
    root.unmount()
  }

  // 7b. Minutes formatting (72000ms -> 1m 12s) and null median -> '—'
  const { root: r2, tree: t2 } = await mountView('panel', { insights: { total: 5, delivered: 5, suppressed: 0, medianApprovalResponseMs: 72000 } })
  try {
    const valNode = findOne(findOne(t2, (n) => n.props && n.props['data-kpi'] === 'median-approval'), (n) => n.props && n.props.className === 'dshnotify-insight-val')
    assert.equal(collectText(valNode).join(''), '1m 12s')
  } finally {
    r2.unmount()
  }

  const { root: r3, tree: t3 } = await mountView('panel', { insights: { total: 3, delivered: 2, suppressed: 1, medianApprovalResponseMs: null } })
  try {
    const valNode = findOne(findOne(t3, (n) => n.props && n.props['data-kpi'] === 'median-approval'), (n) => n.props && n.props.className === 'dshnotify-insight-val')
    assert.equal(collectText(valNode).join(''), '—')
  } finally {
    r3.unmount()
  }

  // 7c. Fail-open on 404 from /history/insights
  const { root: r4, tree: t4 } = await mountView('panel', {
    fetchHandler: async (u) => (u.includes('/history/insights') ? jsonResponse({ error: 'not found' }, 404) : undefined),
  })
  try {
    assert.equal(findOne(t4, (n) => n.props && n.props['data-role'] === 'history-insights'), null, 'insights strip must fail-open and stay hidden on 404')
  } finally {
    r4.unmount()
  }
})

// ── 8. CSS & UI Redlines ──
test('8. CSS & UI redlines: exact 19 --dsw-* tokens, font-weight 400 only, zero <select>, zero inline rgba', async () => {
  // Exact 19 --dsw-* tokens
  const foundTokens = [...new Set(clientSrc.match(/--dsw-[a-z0-9-]+/g) || [])].sort()
  assert.deepEqual(foundTokens, [...TOKEN_WHITELIST].sort(), 'client.js must use ONLY the exact 19 existing --dsw-* tokens')

  // All font-weight / fontWeight must be 400
  const badCssWeights = clientSrc.match(/font-weight\s*:\s*(?!400\b)[a-z0-9-]+/gi) || []
  assert.deepEqual(badCssWeights, [], `forbidden CSS font-weight found: ${badCssWeights.join(', ')}`)
  const badJsWeights = clientSrc.match(/fontWeight\s*:\s*(?!400\b)[^,}\n]+/g) || []
  assert.deepEqual(badJsWeights, [], `forbidden JS fontWeight found: ${badJsWeights.join(', ')}`)

  // Zero raw inline rgba(...) in JS/JSX style props outside styles.css and var(--dsw-*, ...) fallbacks
  const cssOpen = clientSrc.indexOf('style.textContent = `')
  const cssClose = clientSrc.indexOf('\n`', cssOpen + 20)
  const nonCssSrc = clientSrc.slice(0, cssOpen) + clientSrc.slice(cssClose + 2)
  const withoutTokenFallbacks = nonCssSrc.replace(/var\(--dsw-[a-z0-9-]+,[^)]*rgba\([^)]*\)[^)]*\)/gi, 'var(--dsw-token)')
  assert.equal(/rgba\s*\(/i.test(withoutTokenFallbacks), false, 'zero raw inline rgba(...) allowed outside styles.css and --dsw-* fallbacks')
  assert.equal(/style\s*:\s*\{[^}]*rgba\s*\(/i.test(nonCssSrc), false, 'zero raw inline rgba(...) allowed in JSX style objects')

  // Zero native <select> in rendered UI (including expanded target edit form)
  const { root, tree: t0 } = await mountView('panel', { config: { webhookEnabled: true, webhookTargets: [] } })
  try {
    findOne(t0, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-add').props.onClick()
    const t1 = await root.settle()
    const selects = findAll(t1, (n) => n.type === 'select')
    assert.equal(selects.length, 0, 'zero native <select> elements allowed')
  } finally {
    root.unmount()
  }
})
