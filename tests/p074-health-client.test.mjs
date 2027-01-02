// origin: w2-health-client/deepseek-v4.1-flash | 2026-12-27T18:00:00+08:00 | 0.7.4 regression: troubleshooting guide cards, FIELD_LABELS coverage, config-import webhook metadata, webhook contract constants
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  WEBHOOK_TEMPLATES,
  WEBHOOK_TRIGGERS,
  WEBHOOK_TEMPLATE_PLACEHOLDERS,
  FORBIDDEN_WEBHOOK_HEADERS,
} from '../webhook-contract.js'

const here = dirname(fileURLToPath(import.meta.url))
const CLIENT_PATH = resolve(here, '..', 'client.js')
const PACKAGE_NAME = JSON.parse(readFileSync(resolve(here, '..', 'package.json'), 'utf8')).name
const clientSrc = readFileSync(CLIENT_PATH, 'utf8').replace(/\r\n/g, '\n')
const LOCALES = ['zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko']

// ── i18n / pure client helpers extraction ───────────────────────────────────
const i18nBegin = clientSrc.indexOf('// === I18N STRINGS BEGIN ===')
const i18nEnd = clientSrc.indexOf('// === I18N STRINGS END ===')
assert.ok(i18nBegin >= 0 && i18nEnd > i18nBegin, 'client.js 缺少 I18N STRINGS 标记块')
const STRINGS_UI = new Function(clientSrc.slice(i18nBegin + '// === I18N STRINGS BEGIN ==='.length, i18nEnd) + '\nreturn STRINGS_UI;')()

function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(')
  assert.ok(start >= 0, 'function not found: ' + name)
  const i = src.indexOf('{', start)
  let depth = 0
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(start, j + 1) }
  }
  throw new Error('unbalanced braces for ' + name)
}
function extractObjectBlock(src, marker) {
  const start = src.indexOf(marker)
  assert.ok(start >= 0, 'missing marker: ' + marker)
  const brace = src.indexOf('{', start + marker.length - 1)
  assert.ok(brace >= 0, 'missing object brace: ' + marker)
  let depth = 0
  for (let i = brace; i < src.length; i++) {
    const c = src[i]
    if (c === "'" || c === '"') {
      // skip string literal so braces inside quotes are ignored
      const q = c
      i++
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue }
        if (src[i] === q) break
        i++
      }
      continue
    }
    if (c === '{') depth++
    else if (c === '}') { depth--; if (depth === 0) return src.slice(brace, i + 1) }
  }
  throw new Error('unbalanced object block: ' + marker)
}

const pureGuide = new Function(extractFn(clientSrc, 'buildTroubleshootingGuide') + '\nreturn buildTroubleshootingGuide;')()

// ── 1. buildTroubleshootingGuide: real health codes + click/dsh-open/wscript cards ──
test('guide: real os_disabled_user / os_toasts_off / os_disabled_unknown map to win-global-off', () => {
  const cases = [
    ['os_disabled_user', ['fix-os', 'open-settings'], 'open-settings'],
    ['os_toasts_off', ['fix-os', 'open-settings'], 'open-settings'],
    ['os_disabled_unknown', ['repair', 'export'], 'repair'],
    ['os_disabled_policy', ['open-settings', 'export'], 'open-settings'],
    ['os_disabled_manifest', ['repair', 'export'], 'repair'],
  ]
  for (const [code, actions, expectedAction] of cases) {
    const card = pureGuide({ channel: 'winrt', health: { code, level: 'error', actions } })
    assert.ok(card, code + ' must produce a guide card')
    assert.equal(card.id, 'win-global-off', code + ' card id')
    assert.equal(card.tone, 'error')
    assert.deepEqual(card.actions, [expectedAction], code + ' actions')
    assert.equal(card.titleKey, 'ui.guide.winGlobalOff.title')
    assert.deepEqual(card.stepKeys, ['ui.guide.winGlobalOff.step1', 'ui.guide.winGlobalOff.step2'])
  }
  // Legacy probe/bad setting prefix still maps to global-off (backward compatibility).
  const legacy = pureGuide({ channel: 'winrt', setting: 'DisabledByUser', health: { code: 'whatever', level: 'error' } })
  assert.equal(legacy.id, 'win-global-off')
  assert.deepEqual(legacy.actions, ['open-settings'])
})

test('guide: clickEnabled === false, dsh_open_target_missing and wscript_missing cards', () => {
  const clickOff = pureGuide({ channel: 'winrt', clickEnabled: false, health: { code: 'ok', level: 'ok', actions: [] } })
  assert.ok(clickOff, 'clickEnabled=false on healthy Windows must show info card')
  assert.equal(clickOff.id, 'win-click-off')
  assert.equal(clickOff.tone, 'info')
  assert.deepEqual(clickOff.actions, ['go-click-setting'])
  assert.equal(clickOff.titleKey, 'ui.guide.winClickOff.title')
  assert.deepEqual(clickOff.stepKeys, ['ui.guide.winClickOff.step1', 'ui.guide.winClickOff.step2'])

  const settingsClickOff = pureGuide({ channel: 'winrt', settingsSummary: { clickEnabled: false }, health: { code: 'ok', level: 'ok', actions: [] } })
  assert.equal(settingsClickOff.id, 'win-click-off')

  const dshMissing = pureGuide({ channel: 'winrt', health: { code: 'dsh_open_target_missing', level: 'warn', actions: [] } })
  assert.ok(dshMissing)
  assert.equal(dshMissing.id, 'win-dsh-open-missing')
  assert.equal(dshMissing.tone, 'warn')
  assert.deepEqual(dshMissing.actions, [])
  assert.equal(dshMissing.titleKey, 'ui.guide.winDshOpenMissing.title')
  assert.deepEqual(dshMissing.stepKeys, ['ui.guide.winDshOpenMissing.step1', 'ui.guide.winDshOpenMissing.step2'])

  const wscriptMissing = pureGuide({ channel: 'winrt', health: { code: 'wscript_missing', level: 'warn', actions: [] } })
  assert.ok(wscriptMissing)
  assert.equal(wscriptMissing.id, 'win-wscript-missing')
  assert.equal(wscriptMissing.tone, 'warn')
  assert.deepEqual(wscriptMissing.actions, [])
  assert.equal(wscriptMissing.titleKey, 'ui.guide.winWscriptMissing.title')
  assert.deepEqual(wscriptMissing.stepKeys, ['ui.guide.winWscriptMissing.step1', 'ui.guide.winWscriptMissing.step2'])

  // Healthy Windows stays silent (no regression from adding cards).
  assert.equal(pureGuide({ channel: 'winrt', health: { code: 'ok', level: 'ok', actions: [] } }), null)
  // Higher-priority error cards keep winning over click-off info.
  const appDisabled = pureGuide({ channel: 'winrt', clickEnabled: false, health: { code: 'os_disabled_app', level: 'error', actions: ['open-settings', 'repair'] } })
  assert.equal(appDisabled.id, 'win-app-disabled')

  // New guide keys exist and are symmetric across all 6 locales.
  const newKeys = [
    'ui.guide.winClickOff.title', 'ui.guide.winClickOff.step1', 'ui.guide.winClickOff.step2',
    'ui.guide.winDshOpenMissing.title', 'ui.guide.winDshOpenMissing.step1', 'ui.guide.winDshOpenMissing.step2',
    'ui.guide.winWscriptMissing.title', 'ui.guide.winWscriptMissing.step1', 'ui.guide.winWscriptMissing.step2',
  ]
  for (const key of newKeys) {
    for (const loc of LOCALES) {
      const v = STRINGS_UI[loc][key]
      assert.equal(typeof v, 'string', loc + ' missing ' + key)
      assert.ok(v.trim().length > 0, loc + ' empty ' + key)
    }
  }
})

// ── 2. FIELD_LABELS covers every key emitted by configFields ────────────────
test('FIELD_LABELS: covers all configFields keys incl quietStart/quietEnd/minDurationSec and resolves all 6 locales', () => {
  const labelsSrc = extractObjectBlock(clientSrc, 'const FIELD_LABELS = ')
  const requested = []
  const labelObj = new Function('tUi', 'return ' + labelsSrc)((key) => {
    requested.push(key)
    return STRINGS_UI.zh[key] || ('__MISSING__' + key)
  })
  const labelMap = {}
  for (const key of Object.keys(labelObj)) {
    requested.length = 0
    const value = labelObj[key]
    labelMap[key] = { i18nKeys: requested.slice(), value: String(value) }
  }
  const cfgBlock = extractObjectBlock(clientSrc, 'const configFields = (s) => ')
  const cfgKeys = []
  const propRe = /(?:^|,)\s*([A-Za-z_$][\w$]*)\s*:/g
  let m
  while ((m = propRe.exec(cfgBlock))) if (m[1] !== 's') cfgKeys.push(m[1])
  assert.ok(cfgKeys.length >= 25, 'configFields keys parsed: ' + cfgKeys.length)
  for (const k of ['quietStart', 'quietEnd', 'minDurationSec', 'webhookCustomTemplate', 'webhookCustomHeaders']) {
    assert.ok(cfgKeys.includes(k), 'configFields missing expected key ' + k)
  }
  for (const key of cfgKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(labelMap, key), 'FIELD_LABELS missing configFields key: ' + key)
    const info = labelMap[key]
    assert.ok(info.i18nKeys.length > 0, 'FIELD_LABELS.' + key + ' must resolve via tUi')
    assert.ok(!info.value.includes('__MISSING__'), 'FIELD_LABELS.' + key + ' i18n key missing: ' + info.i18nKeys.join(','))
    assert.notEqual(info.value.trim(), key, 'FIELD_LABELS.' + key + ' leaked internal key name')
    assert.ok(!/^ui\./.test(info.value), 'FIELD_LABELS.' + key + ' leaked i18n key')
    for (const i18nKey of info.i18nKeys) {
      for (const loc of LOCALES) {
        assert.equal(typeof STRINGS_UI[loc][i18nKey], 'string', loc + ' missing label key ' + i18nKey)
        assert.ok(STRINGS_UI[loc][i18nKey].trim().length > 0, loc + ' empty label key ' + i18nKey)
      }
    }
  }
  assert.deepEqual(labelMap.quietStart.i18nKeys, ['ui.field.quiet'])
  assert.deepEqual(labelMap.quietEnd.i18nKeys, ['ui.field.quiet'])
  assert.deepEqual(labelMap.minDurationSec.i18nKeys, ['ui.minDuration.title'])
})

// ── 3. Webhook contract constants: client mirrors server ────────────────────
test('webhook contract constants: client mirrors server (20 forbidden headers / 7 placeholders / 12 templates / 3 triggers)', () => {
  const extractSet = (name) => {
    const re = new RegExp('const ' + name + ' = new Set\\(\\[([\\s\\S]*?)\\]\\)')
    const m = clientSrc.match(re)
    assert.ok(m, 'client missing ' + name)
    return new Function('return [' + m[1] + '];')()
  }
  const extractArray = (name) => {
    const re = new RegExp('const ' + name + ' = \\[([^\\]]*)\\]')
    const m = clientSrc.match(re)
    assert.ok(m, 'client missing ' + name)
    return new Function('return [' + m[1] + '];')()
  }
  const clientForbidden = extractSet('WEBHOOK_FORBIDDEN_HEADER_SET')
  const clientPlaceholders = extractSet('WEBHOOK_TEMPLATE_PLACEHOLDER_SET')
  const clientTemplates = extractArray('WEBHOOK_TEMPLATE_OPTIONS')
  const clientTriggers = extractArray('WEBHOOK_TRIGGER_OPTIONS')

  assert.equal(clientForbidden.length, 20)
  assert.equal(clientPlaceholders.length, 7)
  assert.equal(clientTemplates.length, 12)
  assert.equal(clientTriggers.length, 3)

  assert.equal(WEBHOOK_TEMPLATE_PLACEHOLDERS.length, 7)
  assert.equal(WEBHOOK_TEMPLATES.length, 12)
  assert.equal(WEBHOOK_TRIGGERS.length, 3)
  assert.equal(FORBIDDEN_WEBHOOK_HEADERS.length, 20)

  assert.deepEqual([...clientForbidden].sort(), [...FORBIDDEN_WEBHOOK_HEADERS].sort(), 'forbidden header sets must match server')
  assert.deepEqual([...clientPlaceholders].sort(), [...WEBHOOK_TEMPLATE_PLACEHOLDERS].sort(), 'template placeholders must match server')
  assert.deepEqual([...clientTemplates], [...WEBHOOK_TEMPLATES], 'webhook templates must match server order')
  assert.deepEqual([...clientTriggers], [...WEBHOOK_TRIGGERS], 'webhook triggers must match server order')
})

// ── Mounted client harness for copyScrubbedReport & applyImportJson ──────────
Object.defineProperty(globalThis, 'navigator', {
  value: { languages: ['zh-CN'], clipboard: { writeText: async () => {} } },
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
const documentStub = {
  title: 'DSH',
  hidden: false,
  visibilityState: 'visible',
  hasFocus: () => true,
  _handlers: {},
  getElementById(id) {
    if (cssNodes.has(id)) return cssNodes.get(id)
    if (String(id).startsWith('dshnotify-tab-')) return { focus() {} }
    return null
  },
  createElement: (tag) => ({
    tagName: tag, id: '', isConnected: false, textContent: '', value: '', style: {},
    appendChild() {}, setAttribute() {}, select() {}, click() {},
  }),
  head: headStub,
  body: { children: [], appendChild(node) { this.children.push(node) }, removeChild(node) { this.children = this.children.filter((n) => n !== node) } },
  addEventListener(type, fn) { this._handlers[type] = fn },
  removeEventListener(type) { delete this._handlers[type] },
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
const windowHandlers = {}
globalThis.window = {
  __ModuleLoader__: { load(captured) { globalThis.__p074Spec = captured } },
  localStorage: makeStorage(),
  sessionStorage: makeStorage(),
  addEventListener(type, fn) { (windowHandlers[type] || (windowHandlers[type] = [])).push(fn) },
  removeEventListener(type, fn) { windowHandlers[type] = (windowHandlers[type] || []).filter((x) => x !== fn) },
  dispatchEvent() {},
  Event: class { constructor(type) { this.type = type } },
  innerHeight: 800,
  getComputedStyle: () => ({ overflowY: 'visible' }),
  open() {},
}
const clipboardWrites = []
globalThis.navigator.clipboard = { writeText: async (text) => { clipboardWrites.push(String(text)) } }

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
  ttsEnabled: false, ttsVoice: '', ttsRate: 1.0, voices: [], customSounds: {}, historyEnabled: true, mutedSessions: [],
  respectSystemDnd: false, language: 'auto', rev: 0,
  webhookEnabled: false, webhookUrl: '', webhookTemplate: 'generic', webhookTrigger: 'away', webhookSecret: '',
}
const HEALTHY = { level: 'ok', code: 'ok', title: '通知正常', hint: '', actions: ['test'] }
const BASE_STATUS = {
  platform: 'win32', channel: 'winrt', health: HEALTHY, text: '通知正常',
  identity: { mode: 'own', text: '已注册本插件自己的通知身份' },
  pickerAvailable: true, ttsAvailable: true, audioExtCount: 8, ttsRate: 1.0,
  protocolOk: true, systemState: { appBanner: true, globalToasts: true }, lastDelivery: null,
}

let fetchCalls = []
let configVar = { ...BASE_CONFIG }
let statusVar = { ...BASE_STATUS }
let reportResponder = null
let importResponder = null

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url)
  const method = (opts && opts.method) || 'GET'
  const body = opts && opts.body
  fetchCalls.push({ url: u, method, body })
  if (u.includes('/config/import')) {
    if (importResponder) return importResponder(u, opts)
    return jsonResponse({ ok: false, message: 'not used' }, 500)
  }
  if (u.includes('/config/export')) return jsonResponse({ ok: true })
  if (u.includes('/config')) {
    if (method === 'POST') {
      let parsed = {}
      try { parsed = JSON.parse(body || '{}') } catch { /* ignore */ }
      if (parsed && typeof parsed.languageEffective === 'string' && Object.keys(parsed).length === 1) return jsonResponse({ ok: true })
      return jsonResponse({ ok: true, persisted: true, rev: Number(configVar.rev || 0) + 1 })
    }
    return jsonResponse(configVar)
  }
  if (u.includes('/status')) return jsonResponse(statusVar)
  if (u.includes('/voices')) return jsonResponse({ voices: [] })
  if (u.includes('/history/export')) return jsonResponse({ ok: true, v: 2, exportedAt: '2026-12-27T00:00:00.000Z', count: 0, items: [] })
  if (u.includes('/history/delete')) return jsonResponse({ ok: true, removed: false, count: 0 })
  if (u.includes('/history')) {
    if (method === 'POST') return jsonResponse({ ok: true })
    return jsonResponse({ enabled: true, items: [], readFailed: false })
  }
  if (u.includes('/snooze')) return jsonResponse({ snoozeUntil: 0 })
  if (u.includes('/report')) {
    if (reportResponder) return reportResponder(u, opts)
    return jsonResponse({ ok: true, url: 'https://github.com/chaot363/dsh-notification-focus/issues/new' })
  }
  if (u.includes('/export')) return jsonResponse({ ok: true, text: 'EXPORTED FALLBACK TEXT' })
  return jsonResponse({ ok: true })
}

await import(pathToFileURL(CLIENT_PATH).href)
const spec = globalThis.__p074Spec
assert.ok(spec && typeof spec.factory === 'function', 'client.js 必须通过 window.__ModuleLoader__.load 注册')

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
  throw new Error('测试环境未提供模块：' + name)
})
assert.ok(Array.isArray(mod.inject) && mod.inject.includes('slots'))
const registered = new Map()
const effectDisposers = []
mod.apply({
  effect(fn) {
    const dispose = fn()
    if (typeof dispose === 'function') effectDisposers.push(dispose)
    return dispose
  },
  sessions: { list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} } },
  slots: {
    inject(name, cb) { return cb() },
    register(options, component) {
      registered.set(options.name + ':' + (options.key || options.id), component)
      return () => {}
    },
    entries() { return [] },
  },
  get(name) {
    if (name === 'workspaces') return { list: { getSnapshot: () => ({ items: [], archivedSessionIds: [], pinnedSessionIds: [] }) } }
    return undefined
  },
  on() { return () => {} },
})
after(() => { for (const dispose of effectDisposers) { try { dispose() } catch { /* ignore */ } } })
const panel = registered.get('settings.section:dsh-notification')
assert.ok(panel, 'settings.section:dsh-notification 必须注册')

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
function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) findAll(child, predicate, out); return out }
  if (!node.host) return out
  if (predicate(node)) out.push(node)
  for (const child of node.children) findAll(child, predicate, out)
  return out
}
const findOne = (node, predicate) => findAll(node, predicate)[0] || null
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
const configPosts = () => fetchCalls
  .filter((c) => c.method === 'POST' && c.url.includes('/config') && !c.url.includes('/config/import') && c.body)
  .map((c) => { try { return JSON.parse(c.body) } catch { return null } })
  .filter((p) => p && !('languageEffective' in p && Object.keys(p).length === 1))

async function mountSettings(opts = {}) {
  configVar = { ...BASE_CONFIG, ...(opts.config || {}) }
  statusVar = { ...BASE_STATUS, ...(opts.status || {}) }
  reportResponder = opts.reportResponder || null
  importResponder = opts.importResponder || null
  fetchCalls = []
  window.sessionStorage.removeItem('dsh-notification.active-tab')
  const root = createRoot(panel, {})
  const tree = await root.settle()
  return { root, tree, text: collectText(tree).join('\n') }
}

// ── 4. copyScrubbedReport consumes /report text directly (no /export fallback) ──
test('copyScrubbedReport: /report text is consumed directly with no second /export request', async () => {
  const m = await mountSettings({
    reportResponder: () => jsonResponse({ ok: true, url: 'https://github.com/issue', text: 'SCRUBBED_ONCE_TEXT' }),
  })
  try {
    clipboardWrites.length = 0
    const copyBtn = findOne(m.tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'copy-report')
    assert.ok(copyBtn, '缺少 copy-report 按钮')
    copyBtn.props.onClick()
    await delay(30)
    await m.root.settle()
    assert.equal(clipboardWrites.length, 1, '只复制一次')
    assert.equal(clipboardWrites[0], 'SCRUBBED_ONCE_TEXT')
    const reportCalls = fetchCalls.filter((c) => c.method === 'POST' && c.url.includes('/api/dsh-notify/report'))
    const exportCalls = fetchCalls.filter((c) => c.method === 'POST' && c.url.includes('/api/dsh-notify/export'))
    assert.equal(reportCalls.length, 1, '只请求一次 /report')
    assert.equal(exportCalls.length, 0, '/report 已返回 text 时不得再请求 /export')
  } finally {
    m.root.unmount()
  }
})

// ── 5. applyImportJson preserves Webhook metadata from response config ───────
test('applyImportJson: reads webhookCustomHeadersCount / webhookCustomTemplateSet / webhookCustomTemplateLength from response cfg', async () => {
  const sampleTarget = {
    id: 'primary',
    name: 'Primary',
    enabled: true,
    hasUrl: true,
    urlHost: 'example.com',
    hasSecret: false,
    headersCount: 2,
    headerNames: ['X-One', 'X-Two'],
    templateSet: true,
    template: 'generic',
    trigger: 'away',
    kinds: ['success'],
    payloadFormat: 'text',
    quietPolicy: 'follow-local',
  }
  const importedConfig = {
    ...BASE_CONFIG,
    rev: 9,
    webhookEnabled: true,
    webhookUrl: 'https://example.com/hook',
    webhookTemplate: 'generic',
    webhookTrigger: 'away',
    webhookSecret: '',
    webhookCustomHeadersCount: 2,
    webhookCustomHeaderNames: ['X-One', 'X-Two'],
    webhookCustomTemplateSet: true,
    webhookCustomTemplateLength: 42,
    webhookTargets: [sampleTarget],
  }
  const m = await mountSettings({
    config: { webhookTargets: [sampleTarget] },
    importResponder: () => jsonResponse({ ok: true, message: '已应用导入配置', rev: 9, config: importedConfig }),
  })
  try {
    let tree = m.tree
    const importBtn = findOne(tree, (h) => h.type === 'button' && collectText(h).join('') === '导入 JSON')
    assert.ok(importBtn, '缺少导入 JSON 按钮')
    importBtn.props.onClick()
    tree = await m.root.settle()
    const textarea = findOne(tree, (h) => h.type === 'textarea' && h.props && h.props['aria-label'] === '粘贴配置 JSON')
    assert.ok(textarea, '缺少导入 textarea')
    textarea.props.onChange({ target: { value: JSON.stringify({ schema: 'dsh-notification-config', settings: {} }) } })
    tree = await m.root.settle()
    const applyBtn = findOne(tree, (h) => h.type === 'button' && collectText(h).join('') === '应用导入')
    assert.ok(applyBtn, '缺少应用导入按钮')
    applyBtn.props.onClick()
    tree = await m.root.settle()
    await delay(40)
    tree = await m.root.settle()

    const importCall = fetchCalls.find((c) => c.method === 'POST' && c.url.includes('/api/dsh-notify/config/import'))
    assert.ok(importCall, '必须 POST /config/import')
    assert.ok(collectText(tree).join('\n').includes('已应用导入配置'))

    // Verify applyImportJson hydrates legacy/response webhook metadata without leaking secrets
    const importFnStart = clientSrc.indexOf('const applyImportJson = () =>')
    assert.ok(importFnStart >= 0, 'client.js 必须包含 applyImportJson')
    const importFnEnd = clientSrc.indexOf('const focusStatusSection =', importFnStart)
    const importFnSlice = importFnEnd > importFnStart
      ? clientSrc.slice(importFnStart, importFnEnd)
      : clientSrc.slice(importFnStart, importFnStart + 8000)
    assert.ok(importFnSlice.includes('cfg.webhookCustomHeadersCount'), 'applyImportJson 必须读取 webhookCustomHeadersCount')
    assert.ok(importFnSlice.includes('cfg.webhookCustomTemplateSet'), 'applyImportJson 必须读取 webhookCustomTemplateSet')
    assert.ok(importFnSlice.includes('cfg.webhookCustomTemplateLength'), 'applyImportJson 必须读取 webhookCustomTemplateLength')

    // Unified target-first Webhook Pro UI: verify target list + per-target header names & redacted secrets
    const targetsSection = findOne(tree, (h) => h.props && h.props['data-role'] === 'webhook-targets')
    assert.ok(targetsSection, '导入启用 Webhook 后应渲染统一目标列表')
    const targetsText = collectText(targetsSection).join(' ')
    assert.ok(targetsText.includes('example.com'), '目标列表应展示脱敏 host')
    assert.ok(!targetsText.includes('https://example.com/hook'), '目标列表不得泄露完整 Webhook URL')

    const editBtn = findOne(targetsSection, (h) => h.type === 'button' && h.props['data-action'] === 'webhook-target-edit' && h.props['data-target-id'] === 'primary')
    assert.ok(editBtn, '缺少目标编辑按钮')
    editBtn.props.onClick()
    tree = await m.root.settle()
    const moreBtn = findOne(tree, (h) => h.type === 'button' && h.props['data-action'] === 'webhook-target-more-rules' && h.props['data-target-id'] === 'primary')
    assert.ok(moreBtn, '缺少目标更多规则折叠入口')
    moreBtn.props.onClick()
    tree = await m.root.settle()

    const rows = findAll(tree, (h) => h.props && String(h.props.className || '').split(/\s+/).includes('dshnotify-wh-header-row'))
    assert.equal(rows.length, 2, '应恢复 2 个已存自定义头名称')
    const nameVals = rows.map((r) => {
      const inp = findOne(r, (h) => h.type === 'input' && h.props && h.props['aria-label'] === '自定义请求头名称')
      return inp && inp.props.value
    }).sort()
    assert.deepEqual(nameVals, ['X-One', 'X-Two'], '自定义头元数据应从配置恢复')
    for (const r of rows) {
      const valInp = findOne(r, (h) => h.type === 'input' && h.props && h.props.type === 'password')
      assert.ok(valInp, '自定义请求头值输入框必须为 password 类型')
      assert.equal(valInp.props.value, '', '已存自定义请求头值不得以明文回填')
    }
    const tplArea = findOne(tree, (h) => h.type === 'textarea' && h.props && h.props['data-field'] === 'target-custom-template')
    assert.ok(tplArea, 'generic 目标展开更多规则后应渲染自定义模板输入框')
    assert.equal(tplArea.props.value, '', '已存自定义模板不得以明文回填')

    // Baseline sync: imported config must not auto-save old values back.
    const before = configPosts().length
    await delay(600)
    await m.root.settle()
    assert.equal(configPosts().length, before, '导入后基线同步，不得自动回写旧配置')
    const statusGets = fetchCalls.filter((c) => c.method === 'GET' && c.url.includes('/api/dsh-notify/status'))
    assert.ok(statusGets.length >= 2, '导入配置成功后必须刷新 /status')
  } finally {
    m.root.unmount()
  }
})

test('guide win-click-off: respects live clickEnabledOpt and go-click-setting jumps to rules tab + expands approvalActions', async () => {
  const hiddenByLive = pureGuide({ channel: 'winrt', clickEnabled: false, health: { code: 'ok', level: 'ok', actions: [] } }, true)
  assert.equal(hiddenByLive, null, '实时 clickEnabled=true 时必须隐藏 win-click-off 引导卡')
  const shownByLive = pureGuide({ channel: 'winrt', clickEnabled: true, health: { code: 'ok', level: 'ok', actions: [] } }, false)
  assert.ok(shownByLive && shownByLive.id === 'win-click-off')
  assert.deepEqual(shownByLive.actions, ['go-click-setting'])

  const m = await mountSettings({
    config: { clickEnabled: false },
    status: { platform: 'win32', channel: 'winrt', clickEnabled: false, health: { code: 'ok', level: 'ok', actions: [] } },
  })
  try {
    let tree = m.tree
    const goBtn = findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'guide-go-click-setting')
    assert.ok(goBtn, 'win-click-off 引导卡必须提供一键跳转按钮')
    goBtn.props.onClick()
    tree = await m.root.settle()
    const rulesTab = findOne(tree, (h) => h.type === 'button' && h.props && h.props.id === 'dshnotify-tab-rules')
    assert.equal(rulesTab && rulesTab.props['aria-selected'], 'true', '点击前往设置必须切换到 rules 标签页')
    const approvalHead = findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-section'] === 'approvalActions')
    assert.equal(approvalHead && approvalHead.props['aria-expanded'], 'true', '点击前往设置必须展开 approvalActions 分组')
  } finally {
    m.root.unmount()
  }
})
