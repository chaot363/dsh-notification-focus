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
  if (u.includes('/history')) return jsonResponse({ items: historyVar })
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
  historyVar = Array.isArray(opts.historyItems) ? opts.historyItems : []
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

    // Remove one target via 2-click confirmation: 1st click enters confirm state, 2nd click removes & persists
    fetchCalls = []
    const removeBtn1 = findOne(curTree, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-remove' && n.props['data-target-id'] === 'target-1')
    assert.ok(removeBtn1, 'remove button must exist')
    assert.ok(!String(removeBtn1.props.className || '').split(/\s+/).includes('dshnotify-danger-confirm'), 'remove button must not start in confirm state')
    removeBtn1.props.onClick()
    curTree = await root.settle()
    const removeBtnConfirm = findOne(curTree, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-remove' && n.props['data-target-id'] === 'target-1')
    assert.ok(removeBtnConfirm, 'remove button must remain after 1st click')
    assert.ok(String(removeBtnConfirm.props.className || '').split(/\s+/).includes('dshnotify-danger-confirm'), '1st click must enter dshnotify-danger-confirm state')
    assert.equal(removeBtnConfirm.props['data-confirm'], 'true', '1st click must set data-confirm="true"')
    assert.equal(findAll(curTree, (n) => n.type === 'div' && n.props && n.props.className === 'dshnotify-wh-target').length, 4, '1st click must NOT remove target yet')
    assert.equal(findConfigSavePosts().length, 0, '1st click must NOT POST /config')

    // 2nd click confirms removal -> 3 targets remain, Add button reappears, and immediately persists webhookTargetsPatch
    removeBtnConfirm.props.onClick()
    curTree = await root.settle()
    const targetsAt3 = findAll(curTree, (n) => n.type === 'div' && n.props && n.props.className === 'dshnotify-wh-target')
    assert.equal(targetsAt3.length, 3, '2nd click must remove target leaving 3 targets')
    assert.ok(findOne(curTree, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-add'), 'Add button must reappear below 4')
    const removeSaveReq = await waitForConfigSave(800)
    assert.ok(removeSaveReq, '2nd click remove must persist via POST /config')
    const removeSaveBody = JSON.parse(removeSaveReq.body)
    assert.ok(Array.isArray(removeSaveBody.webhookTargetsPatch), 'remove POST body must include webhookTargetsPatch array')
    assert.equal(removeSaveBody.webhookTargetsPatch.length, 3)
    const opsPatch = removeSaveBody.webhookTargetsPatch.find((t) => t.id === 'ops')
    assert.ok(opsPatch && !('url' in opsPatch) && !('secret' in opsPatch), 'unedited stored target must omit url/secret to preserve stored credentials')
    const addedPatch = removeSaveBody.webhookTargetsPatch.find((t) => t.url === 'https://alerts.example.com/hook/secret123')
    assert.ok(addedPatch, 'edited target URL must be sent in webhookTargetsPatch')

    // Click explicit "Save targets" after editing target name -> POST /config with webhookTargetsPatch
    curTree = await root.settle()
    const nameInput = findOne(curTree, (n) => n.type === 'input' && n.props['data-field'] === 'target-name')
    assert.ok(nameInput, 'open target edit form must render target-name input')
    nameInput.props.onChange({ target: { value: 'Alerts Prod' } })
    curTree = await root.settle()
    const saveBtn = findOne(curTree, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-targets-save')
    assert.ok(saveBtn && !saveBtn.props.disabled, 'Save targets button must be enabled for valid targets')
    fetchCalls = []
    saveBtn.props.onClick()
    const saveReq = await waitForConfigSave(800)
    assert.ok(saveReq, 'Save targets must POST /config')
    const saveBody = JSON.parse(saveReq.body)
    assert.ok(Array.isArray(saveBody.webhookTargetsPatch), 'POST body must include webhookTargetsPatch array')
    assert.equal(saveBody.webhookTargetsPatch.length, 3)
    const renamedPatch = saveBody.webhookTargetsPatch.find((t) => t.name === 'Alerts Prod')
    assert.ok(renamedPatch, 'explicit Save targets must send updated target name in webhookTargetsPatch')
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
test('7. History 7-day insights strip (hidden when history empty, 4 KPIs when non-empty, numeric ms & null median -> em-dash, fail-open on 404) & Markdown export', async () => {
  const sampleHistory = [
    { id: 'h1', kind: 'success', title: 'Build done', ts: 1700000000000, result: 'delivered' },
  ]

  // 7a-empty. Empty historyItems hides insights strip cleanly (no 4 empty 0 / — boxes)
  const { root: rEmpty, tree: tEmpty } = await mountView('panel', {
    historyItems: [],
    insights: { total: 0, delivered: 0, suppressed: 0, medianApprovalResponseMs: null },
  })
  try {
    assert.equal(findOne(tEmpty, (n) => n.props && n.props['data-role'] === 'history-insights'), null, 'insights strip must stay hidden when historyItems is empty')
  } finally {
    rEmpty.unmount()
  }

  // 7a. Populated history & insights (4200ms -> 4.2s) + Markdown export
  const { root, tree: t0 } = await mountView('panel', {
    historyItems: sampleHistory,
    insights: { total: 42, delivered: 30, suppressed: 10, medianApprovalResponseMs: 4200 },
  })
  try {
    const strip = findOne(t0, (n) => n.props && n.props['data-role'] === 'history-insights')
    assert.ok(strip, 'history-insights strip must render when historyItems is non-empty and insights loaded')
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
  const { root: r2, tree: t2 } = await mountView('panel', {
    historyItems: sampleHistory,
    insights: { total: 5, delivered: 5, suppressed: 0, medianApprovalResponseMs: 72000 },
  })
  try {
    const valNode = findOne(findOne(t2, (n) => n.props && n.props['data-kpi'] === 'median-approval'), (n) => n.props && n.props.className === 'dshnotify-insight-val')
    assert.equal(collectText(valNode).join(''), '1m 12s')
  } finally {
    r2.unmount()
  }

  const { root: r3, tree: t3 } = await mountView('panel', {
    historyItems: sampleHistory,
    insights: { total: 3, delivered: 2, suppressed: 1, medianApprovalResponseMs: null },
  })
  try {
    const valNode = findOne(findOne(t3, (n) => n.props && n.props['data-kpi'] === 'median-approval'), (n) => n.props && n.props.className === 'dshnotify-insight-val')
    assert.equal(collectText(valNode).join(''), '—')
  } finally {
    r3.unmount()
  }

  // 7c. Fail-open on 404 from /history/insights
  const { root: r4, tree: t4 } = await mountView('panel', {
    historyItems: sampleHistory,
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
  const cssBody = clientSrc.slice(cssOpen, cssClose)
  assert.equal(/\banimation\s*:[^;}]*\binfinite\b/i.test(cssBody), false, 'zero infinite CSS animations allowed (prevents Electron renderer/GPU idle CPU burn)')
  assert.equal(/backdrop-filter\s*:/i.test(cssBody), false, 'zero backdrop-filter blur allowed (prevents Electron GPU offscreen framebuffer overhead)')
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

// ── 9. Wave 2B: renderWebhookTemplateDryRun (all 12 templates, text & card, static placeholders, zero secret leakage) ──
test('9. Wave 2B: renderWebhookTemplateDryRun covers all 12 templates (text & card) with static redaction placeholders', () => {
  const extractHelperBlock = (startMarker, endMarker) => {
    const s = clientSrc.indexOf(startMarker)
    const e = clientSrc.indexOf(endMarker, s + 1)
    assert.ok(s >= 0 && e > s, `missing helper slice ${startMarker} -> ${endMarker}`)
    return clientSrc.slice(s, e)
  }
  const helperCode = extractHelperBlock('const WEBHOOK_TEMPLATE_OPTIONS =', 'function filterHistoryItems(')
  const sandbox = {}
  vm.runInNewContext(
    helperCode +
      '\nthis.__api = { renderWebhookTemplateDryRun, normalizeWebhookTargetsForUi, buildWebhookTargetsPatch, WEBHOOK_TEMPLATE_OPTIONS };',
    sandbox,
  )
  const { renderWebhookTemplateDryRun, WEBHOOK_TEMPLATE_OPTIONS } = sandbox.__api
  assert.equal(typeof renderWebhookTemplateDryRun, 'function')
  assert.equal(WEBHOOK_TEMPLATE_OPTIONS.length, 12, 'must have all 12 webhook templates')

  const templates = ['generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack', 'telegram', 'serverchan', 'pushplus', 'gotify']
  for (const tpl of templates) {
    for (const fmt of ['text', 'card']) {
      const out = renderWebhookTemplateDryRun(tpl, fmt, '')
      assert.equal(typeof out, 'string', `${tpl}/${fmt} must return string`)
      assert.ok(out.trim().length > 10, `${tpl}/${fmt} dry-run must be non-empty`)
      assert.ok(!out.includes('sk_live_'), `${tpl}/${fmt} must never leak secrets`)
    }
  }

  // Signing / token templates must use static placeholders
  const feishuOut = renderWebhookTemplateDryRun('feishu', 'card', '')
  assert.ok(feishuOut.includes('[HMAC-SHA256-SIGN]'), 'feishu dry-run must show static [HMAC-SHA256-SIGN] placeholder')
  const pushplusOut = renderWebhookTemplateDryRun('pushplus', 'text', '')
  assert.ok(pushplusOut.includes('[TOKEN-REDACTED]'), 'pushplus dry-run must show static [TOKEN-REDACTED] placeholder')

  // Generic custom JSON template renders sample variables cleanly
  const customOut = renderWebhookTemplateDryRun('generic', 'text', '{"msg":"{{title}}: {{type}}"}')
  const parsed = JSON.parse(customOut)
  assert.ok(typeof parsed.msg === 'string' && parsed.msg.length > 0)
})

// ── 10. Wave 2B: normalizeWebhookTargetsForUi & buildWebhookTargetsPatch (workspaces, customHeaders, customTemplate) ──
test('10. Wave 2B: normalizeWebhookTargetsForUi & buildWebhookTargetsPatch support workspaces, customHeaders, customTemplate', () => {
  const s = clientSrc.indexOf('const WEBHOOK_TEMPLATE_OPTIONS =')
  const e = clientSrc.indexOf('function filterHistoryItems(', s + 1)
  const sandbox = {}
  vm.runInNewContext(
    clientSrc.slice(s, e) +
      '\nthis.__api = { normalizeWebhookTargetsForUi, buildWebhookTargetsPatch };',
    sandbox,
  )
  const { normalizeWebhookTargetsForUi, buildWebhookTargetsPatch } = sandbox.__api

  const uiList = normalizeWebhookTargetsForUi([
    {
      id: 't1',
      name: 'Ops',
      enabled: true,
      hasUrl: true,
      urlHost: 'hooks.example.com',
      template: 'generic',
      trigger: 'away',
      kinds: ['error'],
      payloadFormat: 'text',
      quietPolicy: 'follow-local',
      workspaces: ['C:/repo/alpha', '/home/user/beta'],
      headerNames: ['X-Env'],
      headersCount: 1,
      templateSet: true,
    },
  ])
  assert.equal(uiList.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(uiList[0].workspaces)), ['C:/repo/alpha', '/home/user/beta'])
  assert.equal(uiList[0].headerRows.length, 1)
  assert.equal(uiList[0].headerRows[0].name, 'X-Env')
  assert.equal(uiList[0].headerRows[0].stored, true)

  // Patch with updated workspaces, customHeaders, customTemplate
  uiList[0].workspaces = ['C:/repo/alpha']
  uiList[0].workspacesDirty = true
  uiList[0].headerRows = [{ name: 'X-Team', value: 'core', stored: false }]
  uiList[0].headersDirty = true
  uiList[0].customTemplateDraft = '{"text":"{{title}}"}'
  uiList[0].customTemplateDirty = true
  const patch1 = buildWebhookTargetsPatch(uiList)
  assert.deepEqual(JSON.parse(JSON.stringify(patch1[0].workspaces)), ['C:/repo/alpha'])
  assert.deepEqual(JSON.parse(JSON.stringify(patch1[0].customHeadersPatch)), { keep: [], set: { 'X-Team': 'core' } })
  assert.equal(patch1[0].customTemplate, '{"text":"{{title}}"}')

  // Item 7: per-target customHeadersPatch preserves sibling stored headers & propagates deletions
  const uiHeaders = normalizeWebhookTargetsForUi([
    {
      id: 't2',
      name: 'HeadersTest',
      enabled: true,
      hasUrl: true,
      urlHost: 'hooks.example.com',
      template: 'generic',
      trigger: 'away',
      kinds: ['error'],
      payloadFormat: 'text',
      quietPolicy: 'follow-local',
      headerNames: ['X-Keep', 'X-Edit'],
      headersCount: 2,
    },
  ])
  uiHeaders[0].headerRows[1] = { ...uiHeaders[0].headerRows[1], value: 'v2', stored: false }
  uiHeaders[0].headersDirty = true
  const patchEditSibling = buildWebhookTargetsPatch(uiHeaders)
  assert.deepEqual(JSON.parse(JSON.stringify(patchEditSibling[0].customHeadersPatch)), {
    keep: ['X-Keep'],
    set: { 'X-Edit': 'v2' },
  })
  uiHeaders[0].headerRows = [uiHeaders[0].headerRows[0]]
  uiHeaders[0].headersDirty = true
  const patchDeleteOne = buildWebhookTargetsPatch(uiHeaders)
  assert.deepEqual(JSON.parse(JSON.stringify(patchDeleteOne[0].customHeadersPatch)), {
    keep: ['X-Keep'],
    set: {},
  })

  // Item 8: reject reserved prototype target IDs
  const protoFiltered = normalizeWebhookTargetsForUi([
    { id: '__proto__', name: 'bad1' },
    { id: 'constructor', name: 'bad2' },
    { id: 'prototype', name: 'bad3' },
    { id: 'toString', name: 'bad4' },
    { id: 'valueOf', name: 'bad5' },
    { id: 'hasOwnProperty', name: 'bad6' },
    { id: 'valid-target', name: 'good' },
  ])
  assert.deepEqual(Array.from(protoFiltered, (x) => x.id), ['valid-target'])

  // Patch with clear flags
  uiList[0].workspaces = []
  uiList[0].clearWorkspaces = true
  uiList[0].headerRows = []
  uiList[0].clearCustomHeaders = true
  uiList[0].customTemplateDraft = ''
  uiList[0].clearCustomTemplate = true
  const patch2 = buildWebhookTargetsPatch(uiList)
  assert.equal(patch2[0].clearWorkspaces, true)
  assert.equal(patch2[0].clearCustomHeaders, true)
  assert.equal(patch2[0].clearCustomTemplate, true)
})

// ── 11. Wave 2B: 6-Language i18n Parity & macOS M1 Truthfulness ──
test('11. Wave 2B: 6-language key & placeholder parity for all new Wave 2B keys + macOS M1 truthfulness', () => {
  const WAVE2B_KEYS = [
    'ui.onboarding.title', 'ui.onboarding.dismiss', 'ui.onboarding.step1Title', 'ui.onboarding.step1Desc',
    'ui.onboarding.step1DescWeb', 'ui.onboarding.step1Btn', 'ui.onboarding.step2Title', 'ui.onboarding.step2Desc',
    'ui.onboarding.presetDesktop', 'ui.onboarding.presetWeb', 'ui.onboarding.presetAway', 'ui.onboarding.presetApplied',
    'ui.onboarding.step3Title', 'ui.onboarding.step3Desc', 'ui.onboarding.step3Btn',
    'ui.webBanner.title', 'ui.webBanner.defaultTitle', 'ui.webBanner.defaultDesc', 'ui.webBanner.deniedTitle',
    'ui.webBanner.deniedSteps', 'ui.webBanner.insecureTip', 'ui.webBanner.unsupportedTitle', 'ui.webBanner.unsupportedDesc',
    'ui.webBanner.jumpWebhook',
    'ui.webhook.targets.primaryName', 'ui.webhook.targetPill', 'ui.webhook.failures.toggle', 'ui.webhook.failures.title',
    'ui.webhook.adv.workspacesTitle', 'ui.webhook.adv.workspacesDesc', 'ui.webhook.adv.workspacesEmpty',
    'ui.webhook.dryRun.title', 'ui.webhook.dryRun.desc',
    'ui.macos.brewTitle', 'ui.macos.brewDesc', 'ui.macos.brewCopy', 'ui.macos.brewCopied',
    'ui.macos.tccTitle', 'ui.macos.tccDesc', 'ui.macos.openSettings',
    'ui.linux.sandboxTitle', 'ui.linux.sandboxDesc', 'ui.linux.wslgTitle', 'ui.linux.wslgDesc', 'ui.linux.wslNoGuiDesc',
    'ui.win.codecErrTitle', 'ui.win.codecErrDesc',
    'ui.dsh041.cuaQuietTitle', 'ui.dsh041.cuaQuietDesc', 'ui.dsh041.cuaQuietOff',
    'ui.dsh041.scheduleModeTitle', 'ui.dsh041.scheduleModeDesc', 'ui.dsh041.scheduleMode.errorsOnly',
    'ui.dsh041.scheduleMode.all', 'ui.dsh041.scheduleMode.silent',
    'ui.dsh041.remoteWebMirrorTitle', 'ui.dsh041.remoteWebMirrorDesc',
  ]
  const begin = clientSrc.indexOf('// === I18N STRINGS BEGIN ===')
  const end = clientSrc.indexOf('// === I18N STRINGS END ===')
  const sandbox = {}
  vm.runInNewContext(clientSrc.slice(begin, end) + '\nthis.__S = STRINGS_UI;', sandbox)
  const S = sandbox.__S
  const ph = (str) => [...new Set((String(str).match(/\{[a-zA-Z0-9_]+\}/g) || []))].sort()

  for (const key of WAVE2B_KEYS) {
    const refPh = ph(S.en[key])
    for (const loc of LOCALES) {
      assert.equal(typeof S[loc][key], 'string', `missing ${loc}.${key}`)
      assert.ok(S[loc][key].trim().length > 0, `empty ${loc}.${key}`)
      assert.deepEqual(ph(S[loc][key]), refPh, `placeholder mismatch ${loc}.${key}`)
    }
  }
  assert.ok(S['zh-Hant']['ui.webhook.failures.title'].includes('去識別化'), 'zh-Hant must use 去識別化')
  assert.ok(!/auto-dismiss/i.test(S.en['ui.macos.brewDesc']), 'macOS brewDesc must not claim auto-dismiss')
  assert.ok(!/approve.*in.*toast/i.test(S.en['ui.macos.brewDesc']), 'macOS brewDesc must not claim in-toast approvals')
})

// ── 12. Wave 2B Rendered UI: Onboarding Strip, Web Permission Banner, Webhook Pro, Platform Hints, DSH 0.4.1 ──
test('12. Wave 2B UI: onboarding strip, promoted web banner, Webhook Pro drawer/telemetry/failures, platform hints & DSH 0.4.1 controls', async () => {
  // 12a. Onboarding strip renders & dismisses to localStorage
  window.localStorage.removeItem('dsh-notification.onboarding-dismissed.v1')
  const m1 = await mountView('panel', { config: { enabled: true, webhookEnabled: false, webhookTargets: [] } })
  try {
    const strip = findOne(m1.tree, (n) => n.props && n.props['data-role'] === 'onboarding-strip')
    assert.ok(strip, 'onboarding-strip must render on first run')
    const dismissBtn = findOne(strip, (n) => n.type === 'button' && n.props['data-action'] === 'onboarding-dismiss')
    assert.ok(dismissBtn)
    dismissBtn.props.onClick()
    const tAfter = await m1.root.settle()
    assert.equal(window.localStorage.getItem('dsh-notification.onboarding-dismissed.v1'), '1')
    assert.equal(findOne(tAfter, (n) => n.props && n.props['data-role'] === 'onboarding-strip'), null)
  } finally {
    m1.root.unmount()
  }

  // 12b. Promoted Web Permission Banner (denied + insecure context tip + webhook jump)
  const prevNotification = globalThis.Notification
  const prevIsSecure = window.isSecureContext
  const MockNotification = function Notification() {}
  MockNotification.permission = 'denied'
  MockNotification.requestPermission = async () => 'denied'
  globalThis.Notification = MockNotification
  window.isSecureContext = false
  const m2 = await mountView('panel', { status: { platform: 'win32', channel: 'web' } })
  try {
    const banner = findOne(m2.tree, (n) => n.props && n.props['data-role'] === 'web-permission-banner')
    assert.ok(banner, 'web-permission-banner must render on web channel when permission !== granted')
    assert.equal(banner.props['data-perm'], 'denied')
    assert.ok(findOne(banner, (n) => n.props && n.props['data-role'] === 'web-banner-insecure-tip'), 'must show insecure context tip')
    assert.ok(findOne(banner, (n) => n.type === 'button' && n.props['data-action'] === 'web-banner-jump-webhook'))
  } finally {
    m2.root.unmount()
    if (prevNotification === undefined) delete globalThis.Notification
    else globalThis.Notification = prevNotification
    if (prevIsSecure === undefined) delete window.isSecureContext
    else window.isSecureContext = prevIsSecure
  }

  // 12c. Webhook Pro: telemetry pill, recent failures drawer, per-target Advanced drawer (workspace basename only + live dry-run)
  const m3 = await mountView('panel', {
    config: {
      webhookEnabled: true,
      webhookTargets: [
        {
          id: 'primary',
          name: 'Primary',
          enabled: true,
          hasUrl: true,
          urlHost: 'open.feishu.cn',
          template: 'feishu',
          trigger: 'away',
          kinds: ['approval'],
          payloadFormat: 'card',
          quietPolicy: 'follow-local',
          workspaces: ['C:/secret-user/my-project'],
        },
      ],
    },
    status: {
      platform: 'darwin',
      channel: 'macos-osascript',
      capabilities: { terminalNotifierAvailable: false },
      webhookTelemetry: {
        sent: 5,
        failed: 2,
        dropped: 0,
        retried: 1,
        lastOk: false,
        lastReason: 'HTTP 502',
        byTarget: { primary: { sent: 5, failed: 2, lastStatus: 502 } },
        recentFailures: [{ at: Date.now(), targetId: 'primary', host: 'open.feishu.cn', status: 502, reason: 'bad_gateway' }],
      },
    },
  })
  try {
    // macOS brew hint & TCC open-settings button
    const macHint = findOne(m3.tree, (n) => n.props && n.props['data-role'] === 'macos-platform-hint')
    assert.ok(macHint, 'macos-platform-hint must render on darwin')
    assert.ok(collectText(macHint).join(' ').includes('brew install terminal-notifier'))
    assert.ok(findOne(macHint, (n) => n.type === 'button' && n.props['data-action'] === 'macos-open-settings'))

    // DSH 0.4.1 controls
    assert.ok(findOne(m3.tree, (n) => n.props && n.props['data-role'] === 'cua-quiet-window'))
    assert.ok(findOne(m3.tree, (n) => n.props && n.props['data-role'] === 'schedule-notify-mode'))
    assert.ok(findOne(m3.tree, (n) => n.props && n.props['data-role'] === 'remote-web-mirror'))

    // Recent failures toggle opens sanitized list
    const failToggle = findOne(m3.tree, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-toggle-failures')
    assert.ok(failToggle)
    failToggle.props.onClick()
    let t1 = await m3.root.settle()
    const failDrawer = findOne(t1, (n) => n.props && n.props['data-role'] === 'webhook-recent-failures')
    assert.ok(failDrawer)
    assert.ok(collectText(failDrawer).join(' ').includes('open.feishu.cn'))

    // Open target edit -> moreRules -> dryRun toggle -> verify basename-only workspace chip & live dry-run preview
    findOne(t1, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-edit').props.onClick()
    t1 = await m3.root.settle()
    findOne(t1, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-more-rules').props.onClick()
    t1 = await m3.root.settle()
    const advDrawer = findOne(t1, (n) => n.props && n.props['data-role'] === 'webhook-target-advanced')
    assert.ok(advDrawer, 'webhook-target-advanced drawer must open')
    const wsBox = findOne(advDrawer, (n) => n.props && n.props['data-role'] === 'target-workspaces')
    const wsText = collectText(wsBox).join(' ')
    assert.ok(wsText.includes('my-project'), 'must display workspace basename')
    assert.ok(!wsText.includes('C:/secret-user'), 'must NEVER expose full local workspace path in visible text')
    assert.equal(findOne(advDrawer, (n) => n.props && n.props['data-role'] === 'dry-run-code'), null, 'dry-run preview must be collapsed by default')
    findOne(advDrawer, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-dry-run-toggle').props.onClick()
    t1 = await m3.root.settle()
    const dryRunPre = findOne(t1, (n) => n.props && n.props['data-role'] === 'dry-run-code')
    assert.ok(dryRunPre && collectText(dryRunPre).join('').includes('[HMAC-SHA256-SIGN]'))

    // Zero native <select>
    assert.equal(findAll(t1, (n) => n.type === 'select').length, 0)
  } finally {
    m3.root.unmount()
  }

  // 12d. Linux Flatpak + WSLg hints
  const m4 = await mountView('panel', {
    status: {
      platform: 'linux',
      channel: 'linux-dbus',
      capabilities: { sandbox: { inSandbox: true, kind: 'flatpak' }, wslg: { isWsl: true, isWslg: true } },
    },
  })
  try {
    assert.ok(findOne(m4.tree, (n) => n.props && n.props['data-role'] === 'linux-sandbox-hint'))
    assert.ok(findOne(m4.tree, (n) => n.props && n.props['data-role'] === 'linux-wslg-hint'))
  } finally {
    m4.root.unmount()
  }
})

// ── 13. Audit Remediation Regressions (Items 1, 4, 8, 9) ──
test('13. Audit regressions: DSH 0.4.1 auto-save & 120s clamp, insecure web-banner default/unsupported, prototype guards, per-target template error mapping', async () => {
  // Item 1: remoteWebMirror toggle triggers auto-save POST /config, and cuaQuietWindowMs clamps to 120000
  const m1 = await mountView('panel', {
    config: { enabled: true, cuaQuietWindowMs: 250000, scheduleNotifyMode: 'errors-only', remoteWebMirror: false },
  })
  try {
    const mirrorRow = findOne(m1.tree, (n) => n.props && n.props['data-role'] === 'remote-web-mirror')
    assert.ok(mirrorRow, 'remote-web-mirror row must render')
    const mirrorToggle = findOne(mirrorRow, (n) => n.type === 'button' && n.props.role === 'switch')
    assert.ok(mirrorToggle, 'remote-web-mirror toggle must render')
    fetchCalls = []
    mirrorToggle.props.onClick()
    await m1.root.settle()
    await new Promise((r) => setTimeout(r, 480))
    const postCall = fetchCalls.find((c) => c.url.includes('/config') && c.method === 'POST')
    assert.ok(postCall, 'toggling remoteWebMirror must trigger auto-save POST /config')
    const payload = JSON.parse(postCall.body || '{}')
    assert.equal(payload.remoteWebMirror, true)
    assert.ok(!('cuaQuietWindowMs' in payload) || payload.cuaQuietWindowMs <= 120000)
    assert.ok(!clientSrc.includes('Math.min(300000, Math.round(Number(d.cuaQuietWindowMs)'), 'cuaQuietWindowMs must clamp to 120000, not 300000')
  } finally {
    m1.root.unmount()
  }

  // Item 4: Web Permission Banner shows insecureTip & jumpWebhook in 'default' and 'unsupported' when !isSecureContext
  const prevNotification = globalThis.Notification
  const prevIsSecure = window.isSecureContext
  try {
    window.isSecureContext = false
    const DefaultNotif = function Notification() {}
    DefaultNotif.permission = 'default'
    DefaultNotif.requestPermission = async () => 'default'
    globalThis.Notification = DefaultNotif
    const mDef = await mountView('panel', { status: { platform: 'win32', channel: 'web' } })
    try {
      const banner = findOne(mDef.tree, (n) => n.props && n.props['data-role'] === 'web-permission-banner')
      assert.ok(banner && banner.props['data-perm'] === 'default')
      assert.ok(findOne(banner, (n) => n.props && n.props['data-role'] === 'web-banner-insecure-tip'), 'default + insecure must show insecureTip')
      assert.ok(findOne(banner, (n) => n.type === 'button' && n.props['data-action'] === 'web-banner-jump-webhook'), 'default + insecure must show jumpWebhook')
    } finally {
      mDef.root.unmount()
    }

    delete globalThis.Notification
    const mUnsup = await mountView('panel', { status: { platform: 'win32', channel: 'web' } })
    try {
      const banner = findOne(mUnsup.tree, (n) => n.props && n.props['data-role'] === 'web-permission-banner')
      assert.ok(banner && banner.props['data-perm'] === 'unsupported')
      assert.ok(findOne(banner, (n) => n.props && n.props['data-role'] === 'web-banner-insecure-tip'), 'unsupported + insecure must show insecureTip')
      assert.ok(findOne(banner, (n) => n.type === 'button' && n.props['data-action'] === 'web-banner-jump-webhook'), 'unsupported + insecure must show jumpWebhook')
    } finally {
      mUnsup.root.unmount()
    }
  } finally {
    if (prevNotification === undefined) delete globalThis.Notification
    else globalThis.Notification = prevNotification
    if (prevIsSecure === undefined) delete window.isSecureContext
    else window.isSecureContext = prevIsSecure
  }

  // Item 9: Per-target custom JSON template maps tTplCheck.error to specific ui.webhook.tplErr.* message
  const mTpl = await mountView('panel', {
    config: {
      webhookEnabled: true,
      webhookTargets: [
        {
          id: 'primary',
          name: 'GenericTarget',
          enabled: true,
          hasUrl: true,
          urlHost: 'hooks.example.com',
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
    findOne(mTpl.tree, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-edit').props.onClick()
    let t = await mTpl.root.settle()
    findOne(t, (n) => n.type === 'button' && n.props['data-action'] === 'webhook-target-more-rules').props.onClick()
    t = await mTpl.root.settle()
    const tplArea = findOne(t, (n) => n.type === 'textarea' && n.props['data-field'] === 'target-custom-template')
    assert.ok(tplArea, 'target custom template textarea must render for generic target')
    tplArea.props.onChange({ target: { value: '{"msg":"{{unknown_var}}"}' } })
    t = await mTpl.root.settle()
    const tplBox = findOne(t, (n) => n.props && n.props['data-role'] === 'target-custom-template')
    const errText = collectText(tplBox).join(' ')
    assert.ok(errText.includes('unsupported placeholder'), `expected unknownPlaceholder message, got: ${errText}`)
  } finally {
    mTpl.root.unmount()
  }
})

// ── 14. Dual-Column Scroll-Wheel Quiet Hours Time Picker ──
test('14. Quiet hours dual-column scroll-wheel time picker: 00-23 x 00-59 cells, 00/15/30/45 anchors, night preset, inline clear, overnight badge, zero <select>', async () => {
  const m = await mountView('panel', { config: { enabled: true, quietStart: '', quietEnd: '' } })
  try {
    let tree = m.tree
    findOne(tree, (n) => n.type === 'button' && n.props['data-tab'] === 'rules').props.onClick()
    tree = await m.root.settle()
    const timingHead = findOne(tree, (n) => n.type === 'button' && n.props['data-section'] === 'timing')
    if (timingHead && timingHead.props['aria-expanded'] === 'false') {
      timingHead.props.onClick()
      tree = await m.root.settle()
    }

    const getPicker = (t, field) => findOne(t, (n) => n.props && n.props['data-role'] === 'time-picker' && n.props['data-time-field'] === field)

    // Both start & end pickers render with hour/minute segments & popover trigger, zero native <select>
    const startPicker = getPicker(tree, 'start')
    const endPicker = getPicker(tree, 'end')
    assert.ok(startPicker, 'start time-picker must render')
    assert.ok(endPicker, 'end time-picker must render')
    assert.ok(findOne(startPicker, (n) => n.type === 'input' && n.props['data-time-part'] === 'hour'))
    assert.ok(findOne(startPicker, (n) => n.type === 'input' && n.props['data-time-part'] === 'minute'))
    assert.ok(findOne(startPicker, (n) => n.type === 'button' && n.props['data-action'] === 'time-dropdown-toggle'))
    assert.ok(findOne(endPicker, (n) => n.type === 'input' && n.props['data-time-part'] === 'hour'))
    assert.ok(findOne(endPicker, (n) => n.type === 'input' && n.props['data-time-part'] === 'minute'))
    assert.ok(findOne(endPicker, (n) => n.type === 'button' && n.props['data-action'] === 'time-dropdown-toggle'))
    assert.equal(findOne(startPicker, (n) => n.type === 'button' && n.props['data-action'] === 'time-clear'), null, 'inline clear hidden when empty')
    assert.equal(findOne(endPicker, (n) => n.props && n.props['data-role'] === 'time-nextday'), null, 'overnight badge hidden when empty')
    assert.equal(findAll(tree, (n) => n.type === 'select').length, 0, 'zero native <select>')

    // Segmented typing: 2 digits in hour -> 2 digits in minute commits 22:30 and triggers save
    fetchCalls = []
    findOne(startPicker, (n) => n.type === 'input' && n.props['data-time-part'] === 'hour').props.onChange({ target: { value: '22' } })
    tree = await m.root.settle()
    findOne(getPicker(tree, 'start'), (n) => n.type === 'input' && n.props['data-time-part'] === 'minute').props.onChange({ target: { value: '30' } })
    tree = await m.root.settle()
    await new Promise((r) => setTimeout(r, 550))
    const postTyped = fetchCalls.find((c) => c.url.includes('/config') && c.method === 'POST')
    assert.ok(postTyped, 'typing HH + mm must trigger auto-save POST /config')
    assert.equal(JSON.parse(postTyped.body || '{}').quietStart, '22:30')

    // Dual-column scroll-wheel popover on end picker: 24 hour cells (00-23) + 60 minute cells (00-59) + 00/15/30/45 anchors
    fetchCalls = []
    findOne(getPicker(tree, 'end'), (n) => n.type === 'button' && n.props['data-action'] === 'time-dropdown-toggle').props.onClick({ currentTarget: null })
    tree = await m.root.settle()
    const endPopover = findOne(tree, (n) => n.props && n.props['data-role'] === 'time-popover' && String(n.props.className || '').includes('dshnotify-time-popover'))
    assert.ok(endPopover, 'dual-column .dshnotify-time-popover must open')
    const hourCells = findAll(endPopover, (n) => n.type === 'button' && typeof n.props['data-time-hour'] === 'string')
    const minCells = findAll(endPopover, (n) => n.type === 'button' && typeof n.props['data-time-min'] === 'string')
    assert.equal(hourCells.length, 24, 'must render 24 hour cells (00-23)')
    assert.equal(hourCells[0].props['data-time-hour'], '00')
    assert.equal(hourCells[23].props['data-time-hour'], '23')
    assert.equal(minCells.length, 60, 'must render 60 minute cells (00-59)')
    assert.equal(minCells[0].props['data-time-min'], '00')
    assert.equal(minCells[59].props['data-time-min'], '59')
    const anchorMins = minCells
      .filter((n) => String(n.props.className || '').split(/\s+/).includes('dshnotify-time-cell-anchor'))
      .map((n) => n.props['data-time-min'])
    assert.deepEqual(anchorMins, ['00', '15', '30', '45'], 'must highlight 00/15/30/45 minute anchors')

    // Click hour 08 (keeps popover open) then minute 15 -> commits 08:15, closes popover, shows overnight badge (end < start)
    findOne(endPopover, (n) => n.type === 'button' && n.props['data-time-hour'] === '08').props.onClick()
    tree = await m.root.settle()
    const stillOpen = findOne(tree, (n) => n.props && n.props['data-role'] === 'time-popover')
    assert.ok(stillOpen, 'selecting hour must keep popover open for minute selection')
    findOne(stillOpen, (n) => n.type === 'button' && n.props['data-time-min'] === '15').props.onClick()
    tree = await m.root.settle()
    assert.equal(findOne(tree, (n) => n.props && n.props['data-role'] === 'time-popover'), null, 'selecting minute must close popover')
    assert.ok(findOne(getPicker(tree, 'end'), (n) => n.props && n.props['data-role'] === 'time-nextday'), 'must render overnight next-day badge when end < start')
    assert.equal(findOne(getPicker(tree, 'start'), (n) => n.props && n.props['data-role'] === 'time-nextday'), null, 'start picker must not show next-day badge')
    await new Promise((r) => setTimeout(r, 550))
    const postDrop = fetchCalls.find((c) => c.url.includes('/config') && c.method === 'POST')
    assert.ok(postDrop, 'wheel selection must trigger auto-save POST /config')
    assert.equal(JSON.parse(postDrop.body || '{}').quietEnd, '08:15')

    // Night preset quick button (22:00-08:00) sets both start & end and keeps overnight badge
    fetchCalls = []
    findOne(getPicker(tree, 'start'), (n) => n.type === 'button' && n.props['data-action'] === 'time-dropdown-toggle').props.onClick({ currentTarget: null })
    tree = await m.root.settle()
    const nightBtn = findOne(tree, (n) => n.type === 'button' && n.props['data-action'] === 'time-night-preset')
    assert.ok(nightBtn, 'night preset quick button must render in popover footer')
    nightBtn.props.onClick()
    tree = await m.root.settle()
    assert.equal(findOne(tree, (n) => n.props && n.props['data-role'] === 'time-popover'), null, 'night preset must close popover')
    assert.ok(findOne(getPicker(tree, 'end'), (n) => n.props && n.props['data-role'] === 'time-nextday'), '22:00-08:00 must render overnight badge')
    await new Promise((r) => setTimeout(r, 550))
    const postNight = fetchCalls.find((c) => c.url.includes('/config') && c.method === 'POST')
    assert.ok(postNight, 'night preset must trigger auto-save POST /config')
    const nightBody = JSON.parse(postNight.body || '{}')
    assert.equal(nightBody.quietStart, '22:00')
    assert.equal(nightBody.quietEnd, '08:00')

    // Inline × clear button resets quietStart to '' and clears overnight badge
    fetchCalls = []
    const inlineClear = findOne(getPicker(tree, 'start'), (n) => n.type === 'button' && n.props['data-action'] === 'time-clear')
    assert.ok(inlineClear, 'inline × clear button must render when time is set')
    inlineClear.props.onClick()
    tree = await m.root.settle()
    assert.equal(findOne(getPicker(tree, 'start'), (n) => n.type === 'button' && n.props['data-action'] === 'time-clear'), null, 'inline clear hides after reset')
    assert.equal(findOne(getPicker(tree, 'end'), (n) => n.props && n.props['data-role'] === 'time-nextday'), null, 'overnight badge clears when start is cleared')
    await new Promise((r) => setTimeout(r, 550))
    const postClear = fetchCalls.find((c) => c.url.includes('/config') && c.method === 'POST')
    assert.ok(postClear, 'inline clear must trigger auto-save POST /config')
    assert.equal(JSON.parse(postClear.body || '{}').quietStart, '')
  } finally {
    m.root.unmount()
  }
})
