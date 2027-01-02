// origin: w073-w3-client/deepseek-v4.1-flash | 2026-12-27T13:00:00+08:00 | 0.7.3 Wave 3 client UI regression: OS-adaptive gating (X-1..X-5), ttsRate, Webhook v2, History v2, guided diagnostics, a11y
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

Object.defineProperty(globalThis, 'navigator', {
  value: { languages: ['zh-CN'], clipboard: { writeText: async () => {} } },
  configurable: true,
})

// ── browser stubs (same conventions as p072-client-ui.test.mjs) ──────────────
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
const focusCalls = []
const documentStub = {
  title: 'DSH',
  hidden: false,
  visibilityState: 'visible',
  hasFocus: () => true,
  _handlers: {},
  getElementById(id) {
    if (cssNodes.has(id)) return cssNodes.get(id)
    if (String(id).startsWith('dshnotify-tab-')) return { focus() { focusCalls.push(id) } }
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
  __ModuleLoader__: { load(captured) { globalThis.__p073Spec = captured } },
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
  alwaysNotify: false, clickEnabled: true, pauseButtons: false, approvalButtons: false, approveEnabled: false,
  ttsEnabled: true, ttsVoice: '', ttsRate: 1.0, voices: [], customSounds: {}, historyEnabled: true, mutedSessions: [],
  respectSystemDnd: false, language: 'auto', rev: 0,
  webhookEnabled: false, webhookUrl: '', webhookTemplate: 'generic', webhookTrigger: 'away', webhookSecret: '',
}
const HEALTHY = { level: 'ok', code: 'ok', title: '通知正常', hint: '', actions: ['test'] }
const BASE_STATUS = {
  platform: 'win32', channel: 'winrt', health: HEALTHY, text: '通知正常',
  identity: { mode: 'own', text: '已注册本插件自己的通知身份' },
  pickerAvailable: true, ttsAvailable: true, audioExtCount: 8, ttsRate: 1.0,
  protocolOk: true, systemState: { appBanner: true, globalToasts: true }, lastDelivery: null,
  webhookStats: { counters: { sent: 0, failed: 0, timeout: 0, dropped: 0 }, lastDecision: null },
}

let fetchCalls = []
let overrides = {}
let configVar = { ...BASE_CONFIG }
let statusVar = { ...BASE_STATUS }
let historyVar = []
let voicesVar = []

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url)
  const method = (opts && opts.method) || 'GET'
  const body = opts && opts.body
  fetchCalls.push({ url: u, method, body })
  for (const [needle, handler] of Object.entries(overrides)) {
    if (u.includes(needle)) {
      const out = await handler({ url: u, method, body })
      if (out !== undefined) return out
    }
  }
  if (u.includes('/webhook/test')) return jsonResponse({ ok: true, message: 'HTTP 200' })
  if (u.includes('/config/import')) return jsonResponse({ ok: false, message: 'not used' })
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
  if (u.includes('/voices')) return jsonResponse({ voices: voicesVar })
  if (u.includes('/history/export')) return jsonResponse({ ok: true, v: 2, exportedAt: '2026-12-27T00:00:00.000Z', count: historyVar.length, items: historyVar })
  if (u.includes('/history/delete')) {
    let parsed = {}
    try { parsed = JSON.parse(body || '{}') } catch { /* ignore */ }
    const before = historyVar.length
    historyVar = historyVar.filter((it) => it && it.id !== parsed.id)
    return jsonResponse({ ok: true, removed: historyVar.length < before, count: historyVar.length })
  }
  if (u.includes('/history')) {
    if (method === 'POST') {
      let parsed = {}
      try { parsed = JSON.parse(body || '{}') } catch { /* ignore */ }
      if (parsed && parsed.op === 'clear') { historyVar = []; return jsonResponse({ enabled: true, items: [], persisted: true }) }
      return jsonResponse({ ok: true })
    }
    return jsonResponse({ enabled: true, items: historyVar, readFailed: false })
  }
  if (u.includes('/snooze')) return jsonResponse({ snoozeUntil: 0 })
  if (u.includes('/report')) return jsonResponse({ ok: true, url: 'https://github.com/chaot363/dsh-notification-focus/issues/new' })
  if (u.includes('/export')) return jsonResponse({ ok: true, text: 'SCRUBBED DIAGNOSTIC REPORT' })
  return jsonResponse({ ok: true })
}

await import(pathToFileURL(CLIENT_PATH).href)
const spec = globalThis.__p073Spec
assert.ok(spec && typeof spec.factory === 'function', 'client.js 必须通过 window.__ModuleLoader__.load 注册')

// ── minimal React (same fake hooks as p072) ──────────────────────────────────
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
const bundle = registered.get('plugins.bundle.config:' + PACKAGE_NAME)
assert.ok(panel && bundle, '两处设置入口都必须注册')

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
const isClass = (h, name) => String(h.props && h.props.className || '').split(/\s+/).includes(name)
const hasClass = (node, name) => !!findOne(node, (h) => isClass(h, name))
const configPosts = () => fetchCalls
  .filter((c) => c.method === 'POST' && c.url.includes('/config') && !c.url.includes('/config/import') && c.body)
  .map((c) => { try { return JSON.parse(c.body) } catch { return null } })
  .filter((p) => p && !('languageEffective' in p && Object.keys(p).length === 1))

async function mountSettings(which = 'panel', opts = {}) {
  configVar = { ...BASE_CONFIG, ...(opts.config || {}) }
  statusVar = { ...BASE_STATUS, ...(opts.status || {}) }
  historyVar = Array.isArray(opts.history) ? opts.history.slice() : []
  voicesVar = Array.isArray(opts.voices) ? opts.voices.slice() : []
  overrides = opts.overrides || {}
  fetchCalls = []
  if (!opts.keepTab) window.sessionStorage.removeItem('dsh-notification.active-tab')
  const root = createRoot(which === 'bundle' ? bundle : panel, {})
  const tree = await root.settle()
  return { root, tree, text: collectText(tree).join('\n') }
}
const click = (node) => { assert.ok(node, 'missing clickable node'); node.props.onClick() }
const buttonByAction = (tree, action) => findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === action)

// ── 1. Static redlines & new CSS rules ───────────────────────────────────────
function settingsCss(src) {
  const marker = 'style.textContent = `'
  const start = src.indexOf(marker)
  assert.ok(start > 0, '找不到设置页 CSS 注入点')
  const from = start + marker.length
  const end = src.indexOf('`', from)
  assert.ok(end > from, '设置页 CSS 模板字符串未闭合')
  return src.slice(from, end)
}
function cssRule(css, selector) {
  const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}')
  const m = re.exec(css)
  assert.ok(m, '缺少 CSS 规则 ' + selector)
  return m[1]
}

test('redlines: exact 19 --dsw tokens, font-weight 400 only, zero native select, cross-platform font stack', () => {
  const css = settingsCss(clientSrc)
  const tokens = [...new Set(clientSrc.match(/--dsw-[a-z0-9-]+/g) || [])].sort()
  assert.equal(tokens.length, 19, '必须恰好 19 个 --dsw-* token：' + tokens.join(', '))
  for (const dead of ['--dsw-alias-bg-layout', '--dsw-alias-bg-l2']) assert.equal(clientSrc.includes(dead), false)
  const weights = [...clientSrc.matchAll(/font-weight:\s*(\d+)/g)].map((m) => m[1])
  assert.deepEqual([...new Set(weights)], ['400'], 'client.js 只允许 font-weight:400')
  assert.equal(/font-weight:\s*(?:500|600|700|bold|semibold)/i.test(clientSrc), false, '禁止非 400 字重')
  assert.equal(/<\s*select\b/i.test(clientSrc), false, '不得出现原生 select')
  assert.equal(/h\('select'/.test(clientSrc), false, '源码不得渲染 h(select)')
  const wrap = cssRule(css, '.dshnotify-wrap')
  assert.ok(wrap.includes('font-family:system-ui,-apple-system,"SF Pro Text"'), '必须使用跨平台 system-ui 字体栈：' + wrap)
  assert.ok(wrap.includes('font-synthesis-weight:none'), '保留 font-synthesis-weight:none')
  assert.ok(css.includes('.dshnotify-code-textarea{') && cssRule(css, '.dshnotify-code-textarea').includes('ui-monospace'))
})

test('CSS: capability strip, Webhook v2, History v2, guide card and a11y rules present', () => {
  const css = settingsCss(clientSrc)
  for (const sel of [
    '.dshnotify-capstrip', '.dshnotify-cap', '.dshnotify-cap[data-state="ok"]', '.dshnotify-cap[data-state="warn"]', '.dshnotify-cap[data-state="off"]',
    '.dshnotify-adv-toggle', '.dshnotify-adv-body', '.dshnotify-adv-caption', '.dshnotify-wh-stats',
    '.dshnotify-kv-list', '.dshnotify-kv-row', '.dshnotify-kv-name', '.dshnotify-kv-val',
    '.dshnotify-chip-bar', '.dshnotify-token-chip', '.dshnotify-code-textarea',
    '.dshnotify-searchwrap', '.dshnotify-searchwrap-has-val .dshnotify-search', '.dshnotify-search-clear', '.dshnotify-inline-banner-warn',
    '.dshnotify-hcol', '.dshnotify-hsub', '.dshnotify-resbadge', '.dshnotify-resbadge-delivered', '.dshnotify-resbadge-suppressed',
    '.dshnotify-resbadge-failed', '.dshnotify-resbadge-timeout', '.dshnotify-whbadge-dropped',
    '.dshnotify-hitem button[data-confirm="true"]',
    '.dshnotify-guide-card', '.dshnotify-guide-card[data-tone="info"]', '.dshnotify-guide-card[data-tone="error"]',
    '.dshnotify-guide-title', '.dshnotify-guide-steps', '.dshnotify-guide-actions',
  ]) assert.ok(css.includes(sel), '缺少 CSS 规则 ' + sel)
  const dropped = cssRule(css, '.dshnotify-whbadge-dropped')
  assert.ok(dropped.includes('border-style:dashed') && dropped.includes('--dsw-alias-state-warn-label'), 'dropped pill 必须虚线警告色：' + dropped)
  // The exact focus rule is one large selector group; grab the full line instead.
  assert.ok(css.includes('.dshnotify-adv-toggle:focus-visible') && css.includes('.dshnotify-token-chip:focus-visible') &&
    css.includes('.dshnotify-search-clear:focus-visible') && css.includes('.dshnotify-code-textarea:focus-visible') &&
    css.includes('.dshnotify-import-textarea:focus-visible') && css.includes('.dshnotify-collapsible-head:focus-visible') &&
    css.includes('.dshnotify-gh-link:focus-visible') && css.includes('.dshnotify-volume input[type="range"]:focus-visible'), '焦点环必须覆盖全部新控件')
  assert.ok(/@media \(prefers-reduced-motion:reduce\)\{[\s\S]*?\.dshnotify-adv-toggle[\s\S]*?\.dshnotify-token-chip\{transition:none\}/.test(css), '扩展的 reduced-motion 规则缺失')
  assert.ok(clientSrc.includes("@media (prefers-reduced-motion:reduce){.dshnotify-menu{animation:none}}"), '保留旧 reduced-motion 菜单守卫')
})

test('i18n: all 0.7.3 new keys exist symmetrically in all 6 locales with matching placeholders', () => {
  const begin = clientSrc.indexOf('// === I18N STRINGS BEGIN ===')
  const end = clientSrc.indexOf('// === I18N STRINGS END ===')
  const STRINGS_UI = new Function(clientSrc.slice(begin + '// === I18N STRINGS BEGIN ==='.length, end) + '\nreturn STRINGS_UI;')()
  const LOCALES = ['zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko']
  const placeholders = (v) => [...new Set([...String(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
  const required = [
    'ui.cap.aria', 'ui.cap.backend', 'ui.cap.pickerOn', 'ui.cap.pickerOff', 'ui.cap.ttsOn', 'ui.cap.ttsOff',
    'ui.cap.clickOk', 'ui.cap.clickLimited', 'ui.cap.clickOff', 'ui.cap.dndOn', 'ui.cap.dndOff', 'ui.cap.dndUnknown',
    'ui.cap.dndTcc', 'ui.cap.dndGateOff', 'ui.cap.fallback',
    'ui.delivery.backend', 'ui.delivery.daemonDegraded', 'ui.delivery.dndTccShort', 'ui.delivery.fallbackShort',
    'ui.tts.webUnavailable', 'ui.custom.webUnavailable', 'ui.dnd.webUnavailable',
    'ui.field.ttsRate', 'ui.ttsRate.title', 'ui.ttsRate.desc', 'ui.ttsRate.aria', 'ui.ttsRate.resetAria',
    'ui.custom.winCodecNote', 'ui.row.linuxActionsNote', 'ui.row.linuxActionsUnsupported',
    'ui.webhook.advTitle', 'ui.webhook.advBadge', 'ui.webhook.advPrivacyNote',
    'ui.webhook.headersTitle', 'ui.webhook.headersDesc', 'ui.webhook.headerNameAria', 'ui.webhook.headerValueAria',
    'ui.webhook.headerStoredPlaceholder', 'ui.webhook.headerAdd', 'ui.webhook.headerRemoveAria',
    'ui.webhook.headerErr.name', 'ui.webhook.headerErr.forbidden', 'ui.webhook.headerErr.duplicate', 'ui.webhook.headerErr.value',
    'ui.webhook.customTplTitle', 'ui.webhook.customTplDesc', 'ui.webhook.customTplGenericOnly', 'ui.webhook.customTplAria',
    'ui.webhook.placeholdersAria', 'ui.webhook.tplErr.invalidJson', 'ui.webhook.tplErr.unknownPlaceholder',
    'ui.webhook.tplErr.tooLong', 'ui.webhook.tplErr.chars', 'ui.webhook.statsSummary', 'ui.webhook.lastDecision',
    'ui.webhook.decision.disabled', 'ui.webhook.decision.noUrl', 'ui.webhook.decision.triggerMismatch', 'ui.webhook.decision.awayGating',
    'ui.webhook.decision.sent', 'ui.webhook.decision.failed', 'ui.webhook.decision.timeout', 'ui.webhook.decision.dropped', 'ui.webhook.decision.unknown',
    'ui.history.result.delivered', 'ui.history.result.suppressed', 'ui.history.result.failed', 'ui.history.result.timeout',
    'ui.history.resultTip.delivered', 'ui.history.resultTip.suppressed', 'ui.history.resultTip.failed', 'ui.history.resultTip.timeout',
    'ui.history.webhookBadge.dropped', 'ui.history.webhookTip.dropped',
    'ui.history.refresh', 'ui.history.refreshing', 'ui.history.refreshAria', 'ui.history.clearSearchAria', 'ui.history.retry',
    'ui.history.delete', 'ui.history.deleteConfirm', 'ui.history.deleteFailed',
    'ui.history.copyItemAria', 'ui.history.openItemAria', 'ui.history.deleteItemAria', 'ui.history.deleteConfirmAria',
    'ui.history.export', 'ui.history.exported', 'ui.history.exportFailed',
    'ui.guide.aria', 'ui.guide.copyReport', 'ui.guide.copiedReport', 'ui.guide.copyReportFailed', 'ui.guide.scrubNote',
    ...['winAppDisabled', 'winBannerOff', 'winProtocol', 'winHostMode', 'winGlobalOff', 'macTcc', 'macOsascript', 'linuxNoBus', 'linuxNotifySend', 'linuxDaemon']
      .flatMap((g) => [`ui.guide.${g}.title`, `ui.guide.${g}.step1`, `ui.guide.${g}.step2`]),
  ]
  const enKeys = Object.keys(STRINGS_UI.en).sort()
  for (const loc of LOCALES) assert.deepEqual(Object.keys(STRINGS_UI[loc]).sort(), enKeys, loc + ' 键集必须与 en 全等')
  for (const key of required) {
    for (const loc of LOCALES) {
      const v = STRINGS_UI[loc][key]
      assert.equal(typeof v, 'string', loc + ' 缺 ' + key)
      assert.ok(v.trim().length > 0, loc + ' ' + key + ' 不得为空')
      assert.deepEqual(placeholders(v), placeholders(STRINGS_UI.en[key]), loc + ' ' + key + ' 占位符不一致')
    }
  }
  for (const loc of LOCALES) {
    for (const key of ['ui.custom.desc', 'ui.custom.invalid']) {
      for (const ext of ['.wav', '.mp3', '.m4a', '.wma', '.aac', '.flac', '.ogg', '.opus']) {
        assert.ok(STRINGS_UI[loc][key].toLowerCase().includes(ext), loc + ' ' + key + ' 缺少格式 ' + ext)
      }
    }
    assert.ok(STRINGS_UI[loc]['ui.webhook.privacyNote'].includes('Webhook') || STRINGS_UI[loc]['ui.webhook.privacyNote'].includes('webhook'))
  }
})

// ── 2. Pure helpers ──────────────────────────────────────────────────────────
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
const pure = new Function(
  extractFn(clientSrc, 'normalizeTtsRate') + '\n' +
  extractFn(clientSrc, 'hintInitialPlatform') + '\n' +
  extractFn(clientSrc, 'deliveryStateLine') + '\n' +
  extractFn(clientSrc, 'buildTroubleshootingGuide') + '\n' +
  extractFn(clientSrc, 'webhookHeaderNameError') + '\n' +
  extractFn(clientSrc, 'webhookHeaderValueError') + '\n' +
  extractFn(clientSrc, 'validateWebhookCustomTemplateClient') + '\n' +
  'const WEBHOOK_FORBIDDEN_HEADER_SET = new Set(["host","content-length","transfer-encoding","connection","keep-alive","cookie","set-cookie","proxy-authorization","proxy-authenticate","proxy-connection","upgrade","te","trailer","x-forwarded-for","x-forwarded-host","x-forwarded-proto","x-real-ip","origin","referer","content-type"]);\n' +
  'const WEBHOOK_TEMPLATE_PLACEHOLDER_SET = new Set(["title","body","type","session","timestamp","host","event"]);\n' +
  'const WEBHOOK_TEMPLATE_SAMPLE_VARS = { title: "title", body: "body", type: "success", session: "session", timestamp: "2026-01-01T00:00:00.000Z", host: "example.com", event: "notification" };\n' +
  'return { normalizeTtsRate, hintInitialPlatform, deliveryStateLine, buildTroubleshootingGuide, webhookHeaderNameError, webhookHeaderValueError, validateWebhookCustomTemplateClient };'
)()

test('pure: hintInitialPlatform defaults & OS mapping', () => {
  assert.deepEqual(pure.hintInitialPlatform({ userAgentData: { platform: 'macOS' } }), { platform: 'darwin', channel: 'macos-native' })
  assert.deepEqual(pure.hintInitialPlatform({ platform: 'MacIntel' }), { platform: 'darwin', channel: 'macos-native' })
  assert.deepEqual(pure.hintInitialPlatform({ platform: 'Linux x86_64' }), { platform: 'linux', channel: 'linux-freedesktop' })
  assert.deepEqual(pure.hintInitialPlatform({ platform: 'Win32' }), { platform: 'win32', channel: 'winrt' })
  assert.deepEqual(pure.hintInitialPlatform({}), { platform: 'win32', channel: 'winrt' }, '缺 platform 必须回落 win32/winrt')
  assert.deepEqual(pure.hintInitialPlatform(null), { platform: 'win32', channel: 'winrt' })
})

test('pure: normalizeTtsRate clamps 0.5..2.0, rounds to 0.1, defaults 1.0', () => {
  assert.equal(pure.normalizeTtsRate(undefined), 1.0)
  assert.equal(pure.normalizeTtsRate(null), 1.0)
  assert.equal(pure.normalizeTtsRate('abc'), 1.0)
  assert.equal(pure.normalizeTtsRate(0.1), 0.5)
  assert.equal(pure.normalizeTtsRate(9), 2.0)
  assert.equal(pure.normalizeTtsRate('1.46'), 1.5)
  assert.equal(pure.normalizeTtsRate('1.04'), 1.0)
})

test('pure: deliveryStateLine splits by channel and never lies about Windows banners on macOS/Linux/Web', () => {
  assert.equal(pure.deliveryStateLine({}), '横幅：未知 · 系统免打扰联动：关 · 上条：还没发过', '默认 winrt 行为不变')
  const mac = pure.deliveryStateLine({ platform: 'darwin', channel: 'macos-native', macosEnv: { backend: 'terminal-notifier' }, dnd: { active: false }, lastDelivery: { ok: true } })
  assert.ok(mac.includes('后端：terminal-notifier') && mac.includes('系统免打扰：关') && mac.includes('上条：已发送'), mac)
  assert.ok(!mac.includes('横幅') && !mac.includes('全局通知'), 'macOS 绝不出现横幅/全局通知段：' + mac)
  const macTcc = pure.deliveryStateLine({ channel: 'macos-native', macosEnv: { backend: 'osascript', dndUnknownReason: 'tcc-denied' }, dnd: { active: null } })
  assert.ok(macTcc.includes('需完全磁盘访问权限'), macTcc)
  const linux = pure.deliveryStateLine({ platform: 'linux', channel: 'linux-freedesktop', linuxEnv: { backend: 'gdbus', actionDaemonState: 'degraded' }, dnd: { active: true }, quietNow: true })
  assert.ok(linux.includes('后端：gdbus') && linux.includes('动作监听：降级重试中') && linux.includes('系统免打扰：开') && linux.includes('静音时段：生效中'), linux)
  assert.ok(!linux.includes('横幅'), linux)
  const web = pure.deliveryStateLine({ platform: 'linux', channel: 'web', channelFallbackReason: 'linux-backend-unavailable', lastDelivery: { ok: false, timeout: true } })
  assert.ok(web.includes('浏览器通知（Web 回退）') && web.includes('已回退：linux-backend-unavailable') && web.includes('超时失败'), web)
  assert.ok(!web.includes('横幅') && !web.includes('系统免打扰'), 'web 不输出 Windows 横幅/DND 门控：' + web)
})

test('pure: buildTroubleshootingGuide condition matrix + healthy silence', () => {
  assert.equal(pure.buildTroubleshootingGuide({ channel: 'winrt', health: { code: 'ok', level: 'ok' } }), null)
  assert.equal(pure.buildTroubleshootingGuide(null), null)
  assert.equal(pure.buildTroubleshootingGuide({ channel: 'winrt', health: { code: 'os_disabled_app', level: 'error', actions: ['open-settings'] } }).id, 'win-app-disabled')
  assert.equal(pure.buildTroubleshootingGuide({ channel: 'winrt', setting: 'DisabledByUser', health: { code: 'whatever', level: 'error' } }).id, 'win-global-off')
  assert.equal(pure.buildTroubleshootingGuide({ channel: 'winrt', health: { code: 'os_disabled_policy', level: 'error', actions: ['open-settings'] } }).actions[0], 'open-settings')
  assert.equal(pure.buildTroubleshootingGuide({ channel: 'winrt', systemState: { appBanner: false }, health: { code: 'os_disabled_global', level: 'warn', actions: [] } }).id, 'win-global-off')
  assert.equal(pure.buildTroubleshootingGuide({ channel: 'macos-native', macosEnv: { backend: 'terminal-notifier', dndUnknownReason: 'tcc-denied' } }).id, 'mac-tcc')
  assert.equal(pure.buildTroubleshootingGuide({ channel: 'macos-native', macosEnv: { backend: 'osascript', clickCapability: 'osascript-no-click' } }).id, 'mac-osascript')
  assert.equal(pure.buildTroubleshootingGuide({ channel: 'linux-freedesktop', health: { code: 'linux_no_bus' } }).id, 'linux-no-bus')
  assert.equal(pure.buildTroubleshootingGuide({ channel: 'linux-freedesktop', linuxEnv: { backend: 'notify-send' } }).id, 'linux-notify-send')
  assert.equal(pure.buildTroubleshootingGuide({ channel: 'linux-freedesktop', linuxEnv: { actionDaemonState: 'degraded' } }).actions[0], 'recheck')
})

test('pure: Webhook v2 header & template validators mirror host contract', () => {
  assert.equal(pure.webhookHeaderNameError('X-Trace-Id'), '')
  assert.equal(pure.webhookHeaderNameError('bad name'), 'ui.webhook.headerErr.name')
  assert.equal(pure.webhookHeaderNameError('Host'), 'ui.webhook.headerErr.forbidden')
  assert.equal(pure.webhookHeaderNameError('Proxy-Foo'), 'ui.webhook.headerErr.forbidden')
  assert.equal(pure.webhookHeaderNameError('Sec-WebSocket-Key'), 'ui.webhook.headerErr.forbidden')
  assert.equal(pure.webhookHeaderNameError('constructor'), 'ui.webhook.headerErr.forbidden')
  assert.equal(pure.webhookHeaderValueError('ok'), '')
  assert.equal(pure.webhookHeaderValueError('bad\nvalue'), 'ui.webhook.headerErr.value')
  assert.equal(pure.webhookHeaderValueError('x'.repeat(513)), 'ui.webhook.headerErr.value')
  assert.deepEqual(pure.validateWebhookCustomTemplateClient(''), { ok: true, error: '' })
  assert.equal(pure.validateWebhookCustomTemplateClient('{"text":"{{title}} - {{body}}"}').ok, true)
  assert.equal(pure.validateWebhookCustomTemplateClient('{"text":"{{nope}}"}').error, 'unknown-placeholder')
  assert.equal(pure.validateWebhookCustomTemplateClient('not json').error, 'invalid-json')
  assert.equal(pure.validateWebhookCustomTemplateClient('[1,2]').error, 'invalid-template')
  assert.equal(pure.validateWebhookCustomTemplateClient('x'.repeat(2049)).error, 'too-long')
  assert.equal(pure.validateWebhookCustomTemplateClient('{"a":"\u0001"}').error, 'invalid-characters')
})

// ── 3. OS-adaptive gating (X-1..X-5) across 4 channels ──────────────────────
const voiceSelectOf = (tree) => findOne(tree, (h) => h.type === 'button' && h.props && h.props['aria-haspopup'] === 'listbox' && h.props['aria-label'] === '朗读语音')
const ttsRateInputOf = (tree) => findOne(tree, (h) => h.type === 'input' && h.props && h.props.type === 'range' && h.props['aria-label'] === '语音播报语速')
const channelBoxOf = (tree) => findOne(tree, (h) => isClass(h, 'dshnotify-channelbox'))
const capPillOf = (tree, cap) => findOne(tree, (h) => isClass(h, 'dshnotify-cap') && h.props && h.props['data-cap'] === cap)

test('winrt: delivers full Windows controls, capability strip, Windows codec note; no web-only permission box', async () => {
  const m = await mountSettings('panel', { config: { clickEnabled: true } })
  try {
    const tree = await m.root.settle()
    assert.ok(voiceSelectOf(tree), 'Windows 显示朗读语音选择')
    assert.ok(ttsRateInputOf(tree), 'Windows 显示 ttsRate 滑杆')
    assert.ok(channelBoxOf(tree) === null, 'Windows 不显示浏览器通知权限框')
    const pills = findAll(tree, (h) => isClass(h, 'dshnotify-cap'))
    assert.ok(pills.length >= 5 && pills.length <= 6, '能力胶囊 5–6 个：' + pills.length)
    const strip = findOne(tree, (h) => isClass(h, 'dshnotify-capstrip'))
    assert.ok(strip && strip.props.role === 'list' && strip.props['aria-label'] === '平台能力摘要')
    assert.equal(capPillOf(tree, 'backend').props['data-state'], 'ok')
    assert.ok(collectText(capPillOf(tree, 'backend')).join('').includes('WinRT'))
    const audioNote = findOne(tree, (h) => h.props && h.props['data-role'] === 'custom-audio-note')
    assert.ok(audioNote && collectText(audioNote).join('').includes('.ogg/.opus'), 'Windows 统一自定义音频说明含 .ogg/.opus 解码器提示')
    assert.ok(findOne(tree, (h) => h.props && h.props['data-role'] === 'dnd-web-unavailable') === null)
  } finally { m.root.unmount() }
})

test('macos-native (X-1/X-2/X-3/X-4): voice unlocked with ttsAvailable, no banner lie, no browser permission box, approval hidden', async () => {
  const m = await mountSettings('panel', {
    status: {
      platform: 'darwin', channel: 'macos-native', ttsAvailable: true, pickerAvailable: true,
      macosEnv: { backend: 'terminal-notifier', clickCapability: 'terminal-notifier', dndUnknownReason: null },
      dnd: { active: false, source: 'pmset' }, health: { level: 'ok', code: 'ok', title: '通知正常', hint: '', actions: ['test'] },
    },
    config: { clickEnabled: true },
  })
  try {
    const tree = await m.root.settle()
    assert.ok(voiceSelectOf(tree), 'X-1: macOS ttsAvailable=true 必须显示语音选择（旧实现仅 winNative）')
    assert.ok(ttsRateInputOf(tree), 'macOS 显示 ttsRate')
    assert.equal(channelBoxOf(tree), null, 'X-3: macOS 原生通道不显示浏览器通知权限框')
    const text = collectText(tree).join('\n')
    assert.ok(text.includes('后端：terminal-notifier'), 'deliveryStateLine macOS 后端：' + text.slice(0, 400))
    assert.ok(!text.includes('横幅：未知'), 'X-2: macOS 绝不出现「横幅：未知」')
    assert.ok(!text.includes('全局通知：关'))
    assert.equal(findOne(tree, (h) => h.props && h.props['aria-label'] === '审批通知显示操作按钮'), null, 'macOS 隐藏审批按钮开关')
    assert.equal(capPillOf(tree, 'backend').props['data-state'], 'ok')
    assert.equal(capPillOf(tree, 'click').props['data-state'], 'ok')
    assert.equal(capPillOf(tree, 'dnd').props['data-state'], 'ok')
    assert.ok(collectText(capPillOf(tree, 'dnd')).join('').includes('免打扰：关'))
  } finally { m.root.unmount() }
})

test('macos-native legacy / unavailable TTS (X-4): missing field keeps legacy voice; explicit false hides TTS controls', async () => {
  const legacy = await mountSettings('panel', { status: { platform: 'darwin', channel: 'macos-native', pickerAvailable: true, macosEnv: { backend: 'osascript', clickCapability: 'osascript-no-click' } } })
  try {
    const tree = await legacy.root.settle()
    assert.ok(voiceSelectOf(tree), '旧 Host 缺 ttsAvailable 时 macOS 保持可用')
    const text = collectText(tree).join('\n')
    assert.ok(text.includes('当前 osascript 后端不支持点击回跳'))
    const guide = findOne(tree, (h) => isClass(h, 'dshnotify-guide-card'))
    assert.ok(guide && guide.props['data-guide-id'] === 'mac-osascript', 'osascript 触发 mac 引导卡')
    assert.equal(capPillOf(tree, 'backend').props['data-state'], 'warn')
  } finally { legacy.root.unmount() }

  const off = await mountSettings('panel', { status: { platform: 'darwin', channel: 'macos-native', ttsAvailable: false, macosEnv: { backend: 'terminal-notifier', clickCapability: 'terminal-notifier' } } })
  try {
    const tree = await off.root.settle()
    assert.equal(voiceSelectOf(tree), null, 'ttsAvailable=false 隐藏语音选择')
    assert.equal(ttsRateInputOf(tree), null, 'ttsAvailable=false 隐藏 ttsRate')
    assert.equal(findOne(tree, (h) => h.props && h.props['aria-label'] === '语音播报'), null, 'ttsAvailable=false 隐藏 TTS 开关')
    assert.equal(capPillOf(tree, 'tts').props['data-state'], 'muted')
  } finally { off.root.unmount() }
})

test('linux-freedesktop L8: actions capability shows approval rows + note; unsupported shows calm note only; no banner lie', async () => {
  const supported = await mountSettings('panel', {
    status: {
      platform: 'linux', channel: 'linux-freedesktop', ttsAvailable: true, pickerAvailable: true,
      linuxEnv: { backend: 'gdbus', capabilities: ['actions', 'body'], actionDaemonState: 'ok' },
      dnd: { active: true, source: 'gnome' }, supportsActions: true,
      health: { level: 'ok', code: 'linux_ready', title: '通知正常', hint: '', actions: ['test'] },
    },
    config: { clickEnabled: true },
  })
  try {
    const tree = await supported.root.settle()
    assert.ok(voiceSelectOf(tree), 'Linux ttsAvailable=true 显示语音选择')
    assert.ok(ttsRateInputOf(tree), 'Linux 显示 ttsRate')
    assert.ok(ttsRateInputOf(tree) && findOne(tree, (h) => h.props && h.props['aria-label'] === '审批通知显示操作按钮'), 'L8 显示审批按钮开关')
    assert.ok(findOne(tree, (h) => h.props && h.props['aria-label'] === '允许通知内批准一次'), 'L8 显示批准一次开关')
    assert.ok(findOne(tree, (h) => h.props && h.props['data-role'] === 'linux-actions-note'), 'L8 显示桌面守护进程说明')
    const text = collectText(tree).join('\n')
    assert.ok(text.includes('后端：gdbus') && text.includes('系统免打扰：开'), text.slice(0, 300))
    assert.ok(!text.includes('横幅：未知'), 'Linux 绝不出现横幅未知')
    assert.equal(capPillOf(tree, 'click').props['data-state'], 'ok')
    assert.equal(capPillOf(tree, 'dnd').props['data-state'], 'warn')
    assert.equal(channelBoxOf(tree), null, 'Linux 原生不显示浏览器权限框')
  } finally { supported.root.unmount() }

  const unsupported = await mountSettings('panel', {
    status: {
      platform: 'linux', channel: 'linux-freedesktop', ttsAvailable: true, pickerAvailable: true,
      linuxEnv: { backend: 'notify-send', capabilities: [], actionDaemonState: 'ok' }, supportsActions: false,
      health: { level: 'ok', code: 'ok', title: '通知正常', hint: '', actions: ['test'] },
    },
  })
  try {
    const tree = await unsupported.root.settle()
    assert.equal(findOne(tree, (h) => h.props && h.props['aria-label'] === '审批通知显示操作按钮'), null, '无 actions 不渲染破碎开关')
    const note = findOne(tree, (h) => h.props && h.props['data-role'] === 'linux-actions-unavailable')
    assert.ok(note && isClass(note, 'dshnotify-note'), '渲染 calm disabled note row')
    assert.ok(collectText(note).join('').includes('不支持操作按钮'))
    assert.ok(findOne(tree, (h) => h.props && h.props['aria-label'] === '点通知回到 DSH'), 'click 设置仍保留')
    assert.equal(capPillOf(tree, 'click').props['data-state'], 'off')
    assert.ok(findOne(tree, (h) => isClass(h, 'dshnotify-guide-card') && h.props['data-guide-id'] === 'linux-notify-send'), 'notify-send 触发引导卡')
  } finally { unsupported.root.unmount() }
})

test('web fallback (X-2/X-3/X-5): calm unavailable notes, browser permission box shown, no Windows controls', async () => {
  const m = await mountSettings('panel', {
    status: {
      platform: 'linux', channel: 'web', channelFallbackReason: 'linux-backend-unavailable',
      pickerAvailable: false, ttsAvailable: false, capabilities: null, health: { level: 'warn', code: 'web_fallback', title: '浏览器通知', hint: '', actions: ['test'] },
    },
  })
  try {
    const tree = await m.root.settle()
    assert.ok(channelBoxOf(tree), 'X-3: web 通道显示浏览器通知权限框')
    assert.ok(findOne(tree, (h) => h.props && h.props['data-action'] === 'enable-browser-notifications') || findOne(tree, (h) => h.props && h.props['aria-label'] === '朗读语音') === null)
    assert.equal(voiceSelectOf(tree), null)
    assert.equal(ttsRateInputOf(tree), null)
    assert.equal(findOne(tree, (h) => h.props && h.props['aria-label'] === '语音播报'), null)
    assert.ok(findOne(tree, (h) => h.props && h.props['data-role'] === 'tts-web-unavailable'), 'TTS web 不可用说明')
    assert.ok(findOne(tree, (h) => h.props && h.props['data-role'] === 'custom-audio-web-unavailable'), 'X-5: 自定义音频收起并提示')
    assert.equal(findOne(tree, (h) => h.props && String(h.props['aria-label'] || '').includes('本地音频文件路径')), null, 'web 不显示破损路径输入')
    assert.ok(findOne(tree, (h) => h.props && h.props['data-role'] === 'dnd-web-unavailable'), 'X-5: DND web 不可用说明')
    assert.equal(findOne(tree, (h) => h.props && h.props['aria-label'] === '跟随系统免打扰'), null)
    assert.equal(findOne(tree, (h) => h.props && h.props['aria-label'] === '审批通知显示操作按钮'), null)
    const text = collectText(tree).join('\n')
    assert.ok(text.includes('浏览器通知（Web 回退）') && text.includes('已回退：linux-backend-unavailable'), text.slice(0, 400))
    assert.ok(!text.includes('横幅：未知') && !text.includes('系统免打扰联动'), 'web 不输出 Windows DND 门控')
    assert.equal(capPillOf(tree, 'backend').props['data-state'], 'warn')
    assert.equal(capPillOf(tree, 'fallback').props['data-state'], 'warn')
    assert.equal(findOne(tree, (h) => h.props && h.props['data-role'] === 'win-codec-note'), null)
  } finally { m.root.unmount() }
})

// ── 4. ttsRate control & 8 audio formats ─────────────────────────────────────
test('ttsRate: slider 0.5..2.0 step 0.1 default 1.0, live save, reset button, disabled when TTS off', async () => {
  const m = await mountSettings('panel', { config: { ttsEnabled: true, ttsRate: 1.0 } })
  try {
    let tree = await m.root.settle()
    let range = ttsRateInputOf(tree)
    assert.equal(range.props.min, 0.5)
    assert.equal(range.props.max, 2.0)
    assert.equal(range.props.step, 0.1)
    assert.equal(range.props.value, 1.0)
    assert.equal(range.props['aria-valuetext'], '1.0×')
    assert.notEqual(range.props.disabled, true, 'TTS 开启时语速滑杆可用')
    let reset = buttonByAction(tree, 'reset-tts-rate')
    assert.ok(reset && isClass(reset, 'dshnotify-mini'), '缺 1.0× 重置按钮')
    assert.equal(reset.props.disabled, true, '1.0× 时重置按钮禁用')
    assert.equal(reset.props['aria-label'], '重置语速为 1.0 倍')
    range.props.onChange({ target: { value: '1.5' } })
    tree = await m.root.settle()
    assert.ok(collectText(tree).join('\n').includes('1.5×'), '数值显示 1.5×')
    await delay(650)
    tree = await m.root.settle()
    assert.ok(configPosts().some((p) => p.ttsRate === 1.5), '自动保存必须提交 ttsRate=1.5：' + JSON.stringify(configPosts()))
    reset = buttonByAction(tree, 'reset-tts-rate')
    assert.equal(reset.props.disabled, false)
    click(reset)
    tree = await m.root.settle()
    assert.equal(ttsRateInputOf(tree).props.value, 1.0)
    assert.ok(collectText(tree).join('\n').includes('1.0×'))
    await delay(650)
    tree = await m.root.settle()
    assert.equal(configPosts().slice(-1)[0].ttsRate, 1.0, '重置为 1.0 也必须保存')
    const off = await mountSettings('panel', { config: { ttsEnabled: false, ttsRate: 1.2 } })
    try {
      const offTree = await off.root.settle()
      assert.equal(ttsRateInputOf(offTree), null, 'TTS 关闭时隐藏语速滑杆')
      assert.equal(voiceSelectOf(offTree), null, 'TTS 关闭时隐藏朗读语音下拉')
      const offText = collectText(offTree).join('\n')
      assert.ok(offText.includes('朗读通知摘要'), 'TTS 关闭时保留一句话说明')
      assert.ok(!offText.includes('先开启「语音播报」'), 'TTS 关闭时不再重复禁用提示')
    } finally { off.root.unmount() }
  } finally { m.root.unmount() }
})
test('audio 8 formats: regex + copy list all 8, Windows codec note only on Windows', async () => {
  assert.ok(clientSrc.includes('/\\.(wav|mp3|m4a|wma|aac|flac|ogg|opus)$/i.test(v)'), 'validAudioPath 必须包含 ogg/opus')
  const win = await mountSettings('panel')
  try {
    const tree = await win.root.settle()
    const note = findOne(tree, (h) => h.props && h.props['data-role'] === 'custom-audio-note')
    assert.ok(note, 'Windows 显示统一自定义音频说明')
    const text = collectText(note).join('\n')
    assert.ok(text.includes('.wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus') || text.includes('.ogg/.opus'), '文案列全 8 种格式')
    assert.ok(!text.includes('Windows'), '通用格式说明不得写死 Windows 编解码器提示')
    const winCodec = findOne(tree, (h) => h.props && h.props['data-role'] === 'win-codec-note')
    assert.ok(winCodec && collectText(winCodec).join('\n').includes('Windows'), 'Windows 必须显示独立解码器提示')
  } finally { win.root.unmount() }
  const mac = await mountSettings('panel', { status: { platform: 'darwin', channel: 'macos-native', ttsAvailable: true, macosEnv: { backend: 'terminal-notifier', clickCapability: 'terminal-notifier' } } })
  try {
    const tree = await mac.root.settle()
    assert.equal(findOne(tree, (h) => h.props && h.props['data-role'] === 'win-codec-note'), null, 'macOS 不得显示 Windows 解码器提示')
    const macNote = findOne(tree, (h) => h.props && h.props['data-role'] === 'custom-audio-note')
    assert.ok(macNote, 'macOS 仍显示统一自定义音频说明')
    assert.ok(!collectText(macNote).join('\n').includes('Windows'), 'macOS 不得泄漏 Windows 解码器文案')
  } finally { mac.root.unmount() }
})

// ── 5. Extended Webhook v2 UI ────────────────────────────────────────────────
const targetEditBtnOf = (tree) => buttonByAction(tree, 'webhook-target-edit')
const moreRulesBtnOf = (tree) => buttonByAction(tree, 'webhook-target-more-rules')
const webhookRowsOf = (tree) => findAll(tree, (h) => isClass(h, 'dshnotify-wh-header-row'))

test('Webhook v2: More Rules drawer collapsed by default, telemetry + failures drawer, stored header names masked, template generic-only', async () => {
  const m = await mountSettings('panel', {
    config: {
      webhookEnabled: true,
      webhookTargets: [{
        id: 'primary', name: '主推送目标', enabled: true, template: 'generic', trigger: 'away',
        hasUrl: true, urlHost: 'example.com',
        headersCount: 1, headerNames: ['X-Stored'],
        templateSet: true,
      }],
    },
    status: {
      webhookTelemetry: {
        sent: 3, failed: 1, dropped: 4, retried: 2,
        lastOk: false, lastStatus: 500, lastReason: 'HTTP 500',
        recentFailures: [{ at: 1700000000000, targetId: 'primary', host: 'example.com', status: 500, reason: 'HTTP 500' }],
      },
    },
  })
  try {
    let tree = await m.root.settle()
    const telemetry = findOne(tree, (h) => h.props && h.props['data-role'] === 'webhook-telemetry')
    assert.ok(telemetry, '缺遥测摘要条')
    const telemetryText = collectText(telemetry).join('\n')
    assert.ok(telemetryText.includes('已发送 3') && telemetryText.includes('失败 1') && telemetryText.includes('丢弃 4') && telemetryText.includes('重试 2'),
      '非敏感投递统计：' + telemetryText)
    assert.ok(telemetryText.includes('HTTP 500'), '最近失败状态：' + telemetryText)
    const failToggle = buttonByAction(tree, 'webhook-toggle-failures')
    assert.ok(failToggle && failToggle.props['aria-expanded'] === 'false', '失败明细默认收起')
    assert.equal(findOne(tree, (h) => h.props && h.props['data-role'] === 'webhook-recent-failures'), null)
    click(failToggle)
    tree = await m.root.settle()
    const failDrawer = findOne(tree, (h) => h.props && h.props['data-role'] === 'webhook-recent-failures')
    assert.ok(failDrawer && collectText(failDrawer).join(' ').includes('example.com'), '展开失败明细应展示脱敏 host')
    const privacyNote = findOne(tree, (h) => h.props && h.props['data-role'] === 'webhook-privacy')
    assert.ok(privacyNote && collectText(privacyNote).join('').includes('绝不发送对话正文') && collectText(privacyNote).join('').includes('不写入导出或诊断'),
      '统一隐私说明保留在启用开关下方')

    const editBtn = targetEditBtnOf(tree)
    assert.ok(editBtn && editBtn.props['aria-expanded'] === 'false', '目标编辑抽屉默认收起')
    click(editBtn)
    tree = await m.root.settle()
    let moreBtn = moreRulesBtnOf(tree)
    assert.ok(moreBtn, '缺更多规则触发器')
    assert.equal(moreBtn.props.type, 'button')
    assert.equal(moreBtn.props['aria-expanded'], 'false', '更多规则默认必须收起')
    assert.equal(findOne(tree, (h) => h.props && h.props['data-role'] === 'webhook-target-advanced'), null, '默认不渲染高级规则正文')
    click(moreBtn)
    tree = await m.root.settle()
    moreBtn = moreRulesBtnOf(tree)
    assert.equal(moreBtn.props['aria-expanded'], 'true')
    const body = findOne(tree, (h) => h.props && h.props['data-role'] === 'webhook-target-advanced')
    assert.ok(body && isClass(body, 'dshnotify-wh-adv-drawer'), '展开后渲染高级规则抽屉')
    const bodyText = collectText(body).join('\n')
    assert.equal(bodyText.includes('安全提示：'), false, '高级规则内不重复渲染安全提示框')

    const rows = webhookRowsOf(tree)
    assert.equal(rows.length, 1)
    const nameInput = findOne(rows[0], (h) => h.type === 'input' && h.props && h.props['aria-label'] === '自定义请求头名称')
    const valInput = findOne(rows[0], (h) => h.type === 'input' && h.props && h.props['aria-label'] === '自定义请求头值')
    assert.equal(nameInput.props.value, 'X-Stored')
    assert.equal(nameInput.props.maxLength, 64)
    assert.equal(valInput.props.value, '', 'GET 不回明文头值 → 输入框必须为空')
    assert.equal(valInput.props.placeholder, '已保存（输入覆盖）')
    assert.equal(valInput.props.type, 'password', '自定义头值默认掩码')

    const tplArea = findOne(tree, (h) => h.type === 'textarea' && h.props && h.props['aria-label'] === '自定义 JSON 模板')
    assert.ok(tplArea, 'generic 显示自定义模板编辑器')
    assert.equal(tplArea.props.value, '', 'GET 不回模板正文 → 初始为空')
    assert.equal(tplArea.props.placeholder, '{"title":"{{title}}","body":"{{body}}"}')
    const chips = findAll(tree, (h) => isClass(h, 'dshnotify-token-chip'))
    assert.equal(chips.length, 7, '7 个占位符 chips')
    for (const tok of ['{{title}}', '{{body}}', '{{type}}', '{{session}}', '{{timestamp}}', '{{host}}', '{{event}}']) {
      assert.ok(chips.some((c) => collectText(c).join('') === tok), '缺 chip ' + tok)
    }

    const dryRunToggle = buttonByAction(tree, 'webhook-target-dry-run-toggle')
    assert.ok(dryRunToggle && dryRunToggle.props['aria-expanded'] === 'false', 'Dry-run 预览默认收起')
    assert.equal(findOne(tree, (h) => h.props && h.props['data-role'] === 'dry-run-code'), null)
    click(dryRunToggle)
    tree = await m.root.settle()
    assert.ok(findOne(tree, (h) => h.props && h.props['data-role'] === 'dry-run-code'), '展开 Dry-run 应渲染预览代码')
  } finally { m.root.unmount() }
})

test('Webhook v2 replace-only: unrelated save never sends headers/template/targetsPatch; stored metadata safe', async () => {
  const m = await mountSettings('panel', {
    config: {
      webhookEnabled: true,
      webhookTargets: [{
        id: 'primary', name: '主推送目标', enabled: true, template: 'generic', trigger: 'away',
        hasUrl: true, urlHost: 'example.com',
        headersCount: 1, headerNames: ['X-Stored'],
        templateSet: true,
      }],
    },
  })
  try {
    let tree = await m.root.settle()
    click(targetEditBtnOf(tree))
    tree = await m.root.settle()
    click(moreRulesBtnOf(tree))
    tree = await m.root.settle()
    const histories = findAll(tree, (h) => h.type === 'input' && h.props && h.props['aria-label'] === '记录通知')
    assert.ok(histories.length > 0)
    histories[0].props.onChange({ target: { checked: false } })
    tree = await m.root.settle()
    await delay(650)
    tree = await m.root.settle()
    const posts = configPosts()
    assert.ok(posts.length > 0, '无关设置应触发保存')
    for (const p of posts) {
      assert.equal('webhookCustomHeaders' in p, false, '无关保存绝不能带 webhookCustomHeaders：' + JSON.stringify(p))
      assert.equal('webhookCustomHeadersPatch' in p, false, '无关保存绝不能带 webhookCustomHeadersPatch：' + JSON.stringify(p))
      assert.equal('webhookCustomTemplate' in p, false, '无关保存绝不能带 webhookCustomTemplate：' + JSON.stringify(p))
      assert.equal('webhookTargetsPatch' in p, false, '无关保存绝不能带 webhookTargetsPatch：' + JSON.stringify(p))
    }
  } finally { m.root.unmount() }
})

test('Webhook v2 headers: edit saves replace map via webhookTargetsPatch, invalid stays local with role=alert, 8-row cap, test uses targetId', async () => {
  const m = await mountSettings('panel', {
    config: {
      webhookEnabled: true,
      webhookTargets: [{
        id: 'primary', name: '主推送目标', enabled: true, template: 'generic', trigger: 'away',
        hasUrl: true, urlHost: 'example.com',
        headersCount: 1, headerNames: ['X-Stored'],
        templateSet: false,
      }],
    },
  })
  try {
    let tree = await m.root.settle()
    click(targetEditBtnOf(tree))
    tree = await m.root.settle()
    click(moreRulesBtnOf(tree))
    tree = await m.root.settle()
    let row = webhookRowsOf(tree)[0]
    const valInput = findOne(row, (h) => h.props && h.props['aria-label'] === '自定义请求头值')
    valInput.props.onChange({ target: { value: 'new-secret-value' } })
    tree = await m.root.settle()
    click(buttonByAction(tree, 'webhook-targets-save'))
    await m.root.settle()
    await delay(40)
    tree = await m.root.settle()
    let saved = configPosts().filter((p) => 'webhookTargetsPatch' in p)
    assert.equal(saved.length, 1, '编辑头值并点击保存后应保存一次')
    assert.deepEqual(saved[0].webhookTargetsPatch[0].customHeadersPatch, { keep: [], set: { 'X-Stored': 'new-secret-value' } })
    assert.equal('customTemplate' in saved[0].webhookTargetsPatch[0], false)

    // ensure target editor + more rules drawer remain open
    if (webhookRowsOf(tree).length === 0) {
      if (!moreRulesBtnOf(tree)) { click(targetEditBtnOf(tree)); tree = await m.root.settle() }
      click(moreRulesBtnOf(tree))
      tree = await m.root.settle()
    }
    // invalid protected header name shows role=alert and stays local
    const before = configPosts().length
    row = webhookRowsOf(tree)[0]
    const nameInput = findOne(row, (h) => h.props && h.props['aria-label'] === '自定义请求头名称')
    nameInput.props.onChange({ target: { value: 'Host' } })
    tree = await m.root.settle()
    const warn = findOne(tree, (h) => h.props && h.props.role === 'alert' && isClass(h, 'dshnotify-inline-error'))
    assert.ok(warn && collectText(warn).join('').includes('受保护头'), '受保护头名必须行内告警')
    await delay(650)
    tree = await m.root.settle()
    assert.equal(configPosts().length, before, '非法头名绝不自动进入保存差量')

    // restore valid name, add second header row
    findOne(webhookRowsOf(tree)[0], (h) => h.props && h.props['aria-label'] === '自定义请求头名称').props.onChange({ target: { value: 'X-Stored' } })
    tree = await m.root.settle()
    const addBtn = buttonByAction(tree, 'webhook-target-add-header')
    assert.ok(addBtn)
    click(addBtn)
    tree = await m.root.settle()
    assert.equal(webhookRowsOf(tree).length, 2)

    // chip insert into template + valid JSON explicit save
    let tplArea = findOne(tree, (h) => h.type === 'textarea' && h.props && h.props['data-field'] === 'target-custom-template')
    const titleChip = findAll(tree, (h) => isClass(h, 'dshnotify-token-chip')).find((c) => collectText(c).join('') === '{{title}}')
    click(titleChip)
    tree = await m.root.settle()
    tplArea = findOne(tree, (h) => h.type === 'textarea' && h.props && h.props['data-field'] === 'target-custom-template')
    assert.equal(tplArea.props.value, '{{title}}', 'chip 点击必须插入占位符')
    tplArea.props.onChange({ target: { value: '{"text":"{{title}} - {{body}}"}' } })
    tree = await m.root.settle()
    click(buttonByAction(tree, 'webhook-targets-save'))
    await m.root.settle()
    await delay(40)
    tree = await m.root.settle()
    saved = configPosts().filter((p) => 'webhookTargetsPatch' in p)
    assert.ok(saved.length >= 2 && saved[saved.length - 1].webhookTargetsPatch[0].customTemplate === '{"text":"{{title}} - {{body}}"}', '有效模板可保存')

    // invalid template shows role=alert and disables save button
    if (!findOne(tree, (h) => h.type === 'textarea' && h.props && h.props['data-field'] === 'target-custom-template')) {
      if (!moreRulesBtnOf(tree)) { click(targetEditBtnOf(tree)); tree = await m.root.settle() }
      click(moreRulesBtnOf(tree))
      tree = await m.root.settle()
    }
    const postsBeforeInvalid = configPosts().length
    const tpl2 = findOne(tree, (h) => h.type === 'textarea' && h.props && h.props['data-field'] === 'target-custom-template')
    tpl2.props.onChange({ target: { value: '{"text":"{{nope}}"}' } })
    tree = await m.root.settle()
    const errs = findAll(tree, (h) => h.props && h.props.role === 'alert' && isClass(h, 'dshnotify-inline-error'))
    assert.ok(errs.some((w) => collectText(w).join('').includes('不支持的占位符')), '未知占位符必须行内告警')
    assert.equal(buttonByAction(tree, 'webhook-targets-save').props.disabled, true, '非法模板必须禁用保存按钮')
    await delay(650)
    tree = await m.root.settle()
    assert.equal(configPosts().length, postsBeforeInvalid, '非法模板绝不进入保存差量')

    // test webhook body carries targetId + template
    const testBtn = buttonByAction(tree, 'webhook-target-form-test')
    assert.ok(testBtn)
    click(testBtn)
    await m.root.settle()
    await delay(40)
    const testCall = fetchCalls.filter((c) => c.method === 'POST' && c.url.includes('/webhook/test')).slice(-1)[0]
    assert.ok(testCall)
    const testBody = JSON.parse(testCall.body)
    assert.equal(testBody.targetId, 'primary')
    assert.equal(testBody.template, 'generic')
  } finally { m.root.unmount() }

  // 8-row cap: add button hidden once 8 rows exist
  const names = ['X-A', 'X-B', 'X-C', 'X-D', 'X-E', 'X-F', 'X-G', 'X-H']
  const full = await mountSettings('panel', {
    config: {
      webhookEnabled: true,
      webhookTargets: [{
        id: 'primary', name: '主推送目标', enabled: true, template: 'generic', trigger: 'away',
        hasUrl: true, urlHost: 'example.com',
        headersCount: 8, headerNames: names,
      }],
    },
  })
  try {
    let tree = await full.root.settle()
    click(targetEditBtnOf(tree))
    tree = await full.root.settle()
    click(moreRulesBtnOf(tree))
    tree = await full.root.settle()
    assert.equal(webhookRowsOf(tree).length, 8)
    assert.equal(buttonByAction(tree, 'webhook-target-add-header'), null, '8 行后隐藏添加按钮')
  } finally { full.root.unmount() }

  // non-generic hides custom JSON template
  const nonGeneric = await mountSettings('panel', {
    config: {
      webhookEnabled: true,
      webhookTargets: [{
        id: 'primary', name: '主推送目标', enabled: true, template: 'dingtalk', trigger: 'away',
        hasUrl: true, urlHost: 'oapi.dingtalk.com',
      }],
    },
  })
  try {
    let tree = await nonGeneric.root.settle()
    click(targetEditBtnOf(tree))
    tree = await nonGeneric.root.settle()
    click(moreRulesBtnOf(tree))
    tree = await nonGeneric.root.settle()
    assert.equal(collectText(tree).join('\n').includes('仅适用于「通用 JSON」模板'), false, '非 generic 完全隐藏自定义 JSON 模板区块')
    assert.equal(findOne(tree, (h) => h.type === 'textarea'), null)
  } finally { nonGeneric.root.unmount() }
})

// ── 6. History v2 UI ─────────────────────────────────────────────────────────
const historyRowsOf = (tree) => findAll(tree, (h) => isClass(h, 'dshnotify-hitem'))

test('History v2 rows: list/listitem roles, result pills, dropped webhook pill, subtitle truncation, no emoji tofu', async () => {
  const history = [
    { id: 'evt-1', ts: 1700000005000, kind: 'success', title: '任务完成 · Delivered', subtitle: 'first subtitle', sessionId: 's1', result: 'delivered', webhookResult: 'sent' },
    { id: 'evt-2', ts: 1700000004000, kind: 'success', title: '任务完成 · Suppressed', subtitle: 'suppressed subtitle', result: 'suppressed', webhookResult: 'dropped' },
    { id: 'evt-3', ts: 1700000003000, kind: 'error', title: '出错 · Failed', result: 'failed', webhookResult: 'failed' },
    { id: 'evt-4', ts: 1700000002000, kind: 'approval', title: '需要批准 · Timeout', result: 'timeout', webhookResult: 'timeout' },
    { id: 'evt-5', ts: 1700000001000, kind: 'success', title: '任务完成 · Legacy', webhookResult: 'bogus' },
  ]
  const m = await mountSettings('panel', { history })
  try {
    const tree = await m.root.settle()
    const list = findOne(tree, (h) => isClass(h, 'dshnotify-history'))
    assert.ok(list && list.props.role === 'list' && list.props['aria-label'] === '通知历史')
    const rows = historyRowsOf(tree)
    assert.equal(rows.length, 5)
    assert.ok(rows.every((r) => r.props.role === 'listitem'))
    assert.deepEqual(rows.map((r) => r.props['data-history-id']), ['evt-1', 'evt-2', 'evt-3', 'evt-4', 'evt-5'])
    const resultOf = (id) => findOne(rows.find((r) => r.props['data-history-id'] === id), (h) => isClass(h, 'dshnotify-resbadge'))
    for (const [id, res, label] of [['evt-1', 'delivered', '已送达'], ['evt-2', 'suppressed', '已抑制'], ['evt-3', 'failed', '失败'], ['evt-4', 'timeout', '超时']]) {
      const badge = resultOf(id)
      assert.ok(badge, '缺 result pill ' + id)
      assert.ok(isClass(badge, 'dshnotify-resbadge-' + res))
      assert.equal(badge.props['data-result'], res)
      assert.equal(collectText(badge).join(''), label)
      assert.ok(badge.props.title && badge.props['aria-label'])
    }
    assert.equal(resultOf('evt-5'), null, '无 result 不渲染 pill')
    const droppedRow = rows.find((r) => r.props['data-history-id'] === 'evt-2')
    const dropped = findOne(droppedRow, (h) => h.props && h.props['data-webhook-result'] === 'dropped')
    assert.ok(dropped && isClass(dropped, 'dshnotify-whbadge-dropped'), 'dropped webhook pill')
    assert.equal(collectText(dropped).join(''), 'Webhook 已丢弃')
    assert.ok(dropped.props.title.includes('队列已满或被清空'))
    const legacy = rows.find((r) => r.props['data-history-id'] === 'evt-5')
    assert.equal(findOne(legacy, (h) => isClass(h, 'dshnotify-whbadge')), null, 'bogus webhookResult 不渲染')
    const sub = findOne(rows[0], (h) => isClass(h, 'dshnotify-hsub'))
    assert.ok(sub && collectText(sub).join('') === 'first subtitle' && sub.props.title === 'first subtitle')
    assert.equal(findOne(rows[2], (h) => isClass(h, 'dshnotify-hsub')), null, '空副标题不渲染 hsub')
    // delete buttons exist only when id present; all rows have id here
    assert.ok(rows.every((r) => findOne(r, (h) => h.type === 'button' && h.props['data-action'] === 'history-delete')))
  } finally { m.root.unmount() }
})

test('History v2 refresh/error/retry, search clear, per-row 2-step delete and sanitized export', async () => {
  const m1 = await mountSettings('panel', {
    history: [{ id: 'evt-a', ts: 1700000001000, kind: 'success', title: '任务完成 · Alpha', subtitle: 'a' }],
    overrides: {
      '/history/delete': ({ body }) => {
        const parsed = JSON.parse(body || '{}')
        historyVar = historyVar.filter((x) => x.id !== parsed.id)
        return jsonResponse({ ok: true, removed: true, count: historyVar.length })
      },
      '/history/export': () => jsonResponse({ ok: true, v: 2, exportedAt: '2026-12-27T00:00:00.000Z', count: 1, items: [{ id: 'evt-a', ts: 1700000001000, kind: 'success', title: '任务完成 · Alpha', subtitle: 'a', secret: 'LEAK', webhookUrl: 'https://leak' }] }),
    },
  })
  try {
    let tree = await m1.root.settle()
    // refresh button exists + search clear
    assert.ok(buttonByAction(tree, 'history-refresh'))
    const search = findOne(tree, (h) => h.type === 'input' && h.props && h.props['aria-label'] === '搜索历史记录')
    assert.ok(search)
    search.props.onChange({ target: { value: 'Alpha' } })
    tree = await m1.root.settle()
    const clearBtn = findOne(tree, (h) => isClass(h, 'dshnotify-search-clear'))
    assert.ok(clearBtn && clearBtn.props['aria-label'] === '清空搜索')
    click(clearBtn)
    tree = await m1.root.settle()
    assert.equal(findOne(tree, (h) => h.type === 'input' && h.props && h.props['aria-label'] === '搜索历史记录').props.value, '')
    assert.equal(findOne(tree, (h) => isClass(h, 'dshnotify-search-clear')), null)

    // refresh success replaces items
    historyVar = [{ id: 'evt-b', ts: 1700000002000, kind: 'error', title: '出错 · Beta', result: 'failed' }]
    click(buttonByAction(tree, 'history-refresh'))
    await m1.root.settle()
    tree = await m1.root.settle()
    assert.ok(historyRowsOf(tree).some((r) => r.props['data-history-id'] === 'evt-b'), '刷新后显示新记录')

    // refresh failure -> structured banner + retry, stale rows remain
    overrides['/history'] = () => jsonResponse({ ok: false, error: 'boom' }, 500)
    click(buttonByAction(tree, 'history-refresh'))
    await delay(20)
    tree = await m1.root.settle()
    const banner = findOne(tree, (h) => h.props && h.props['data-role'] === 'history-error')
    assert.ok(banner && banner.props.role === 'alert' && isClass(banner, 'dshnotify-inline-banner-warn'), '结构化错误横幅')
    assert.ok(collectText(banner).join('').includes('HTTP 500'))
    assert.equal(historyRowsOf(tree).length, 1, '失败时保留旧缓存行')
    const retryBtn = buttonByAction(tree, 'history-retry')
    assert.ok(retryBtn && collectText(retryBtn).join('') === '重试')
    delete overrides['/history']
    historyVar = [{ id: 'evt-b', ts: 1700000002000, kind: 'error', title: '出错 · Beta', result: 'failed' }]
    click(retryBtn)
    await delay(20)
    tree = await m1.root.settle()
    assert.equal(findOne(tree, (h) => h.props && h.props['data-role'] === 'history-error'), null, '重试成功清错误')

    // per-row two-step delete
    let del = buttonByAction(tree, 'history-delete')
    assert.ok(del && collectText(del).join('') === '删除')
    click(del)
    tree = await m1.root.settle()
    del = buttonByAction(tree, 'history-delete')
    assert.equal(del.props['data-confirm'], 'true')
    assert.equal(collectText(del).join(''), '确认删除')
    click(del)
    await delay(20)
    tree = await m1.root.settle()
    const deleteCall = fetchCalls.find((c) => c.method === 'POST' && c.url.includes('/history/delete'))
    assert.ok(deleteCall && JSON.parse(deleteCall.body).id === 'evt-b', '删除请求携带 id')
    assert.equal(historyRowsOf(tree).length, 0, '删除成功后移除该行')

    // sanitized export (endpoint response includes host-secret fields; UI whitelists)
    clipboardWrites.length = 0
    fetchCalls = []
    const exp = buttonByAction(tree, 'history-export')
    assert.ok(exp)
    click(exp)
    await delay(30)
    tree = await m1.root.settle()
    assert.ok(fetchCalls.some((c) => c.method === 'GET' && c.url.includes('/history/export')), '导出调用 /history/export')
    assert.equal(clipboardWrites.length, 1)
    const exported = JSON.parse(clipboardWrites[0])
    assert.equal(exported.ok, true)
    assert.equal(exported.v, 2)
    assert.equal(exported.count, 1)
    assert.equal('secret' in exported.items[0], false, '导出必须按白名单剥离未知字段')
    assert.equal('webhookUrl' in exported.items[0], false)
    assert.ok(collectText(tree).join('\n').includes('已导出脱敏历史 JSON'))
  } finally { m1.root.unmount() }

  // delete failure keeps row + shows deleteFailed
  const m2 = await mountSettings('panel', {
    history: [{ id: 'evt-c', ts: 1700000003000, kind: 'success', title: '任务完成 · Gamma' }],
    overrides: { '/history/delete': () => jsonResponse({ ok: true, removed: false, count: 1 }) },
  })
  try {
    let tree = await m2.root.settle()
    click(buttonByAction(tree, 'history-delete'))
    tree = await m2.root.settle()
    click(buttonByAction(tree, 'history-delete'))
    await delay(20)
    tree = await m2.root.settle()
    assert.equal(historyRowsOf(tree).length, 1, '删除失败保留行')
    assert.ok(collectText(tree).join('\n').includes('删除失败'))
  } finally { m2.root.unmount() }
})

// ── 7. Guided troubleshooting + copy scrubbed report ────────────────────────
test('guide (#3/#4): Windows os_disabled_app card, user-click repair/open-settings, copy report with 1.5s feedback', async () => {
  const m = await mountSettings('panel', {
    status: {
      platform: 'win32', channel: 'winrt', setting: 'Enabled', protocolOk: true,
      health: { level: 'error', code: 'os_disabled_app', title: '应用通知被关闭', hint: '打开系统设置', actions: ['open-settings', 'repair'] },
      identity: { mode: 'own', text: '已注册本插件自己的通知身份' },
    },
    overrides: {
      '/report': () => jsonResponse({ ok: true, url: 'https://github.com/issue', text: 'SCRUBBED REPORT TEXT' }),
    },
  })
  try {
    let tree = await m.root.settle()
    const card = findOne(tree, (h) => isClass(h, 'dshnotify-guide-card'))
    assert.ok(card, '应显示引导卡')
    assert.equal(card.props.role, 'region')
    assert.equal(card.props['aria-label'], '故障排查引导')
    assert.equal(card.props['data-guide-id'], 'win-app-disabled')
    assert.equal(card.props['data-tone'], 'error')
    assert.ok(findOne(card, (h) => isClass(h, 'dshnotify-guide-title')))
    const steps = findAll(card, (h) => h.type === 'li')
    assert.equal(steps.length, 2)
    assert.ok(collectText(card).join('\n').includes('已自动移除个人路径、Webhook 地址、加签密钥、自定义请求头与模板正文'))
    // mount must never auto-run repair/open-settings
    assert.equal(fetchCalls.some((c) => c.method === 'POST' && (c.url.includes('/repair') || c.url.includes('/open-settings'))), false)
    const openBtn = findOne(card, (h) => h.type === 'button' && h.props['data-action'] === 'guide-open-settings')
    const repairBtn = findOne(card, (h) => h.type === 'button' && h.props['data-action'] === 'guide-repair')
    assert.ok(openBtn && repairBtn)
    click(openBtn)
    await delay(20)
    assert.ok(fetchCalls.some((c) => c.method === 'POST' && c.url.includes('/open-settings')))
    click(repairBtn)
    await delay(20)
    assert.ok(fetchCalls.some((c) => c.method === 'POST' && c.url.includes('/repair')))

    // copy scrubbed report (uses d.text from /report)
    clipboardWrites.length = 0
    const copyBtns = findAll(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'copy-report')
    assert.ok(copyBtns.length >= 1, 'copy-report 按钮必须可达')
    click(copyBtns[0])
    await delay(30)
    tree = await m.root.settle()
    assert.ok(fetchCalls.some((c) => c.method === 'POST' && c.url.includes('/report')))
    assert.equal(clipboardWrites.length, 1)
    assert.equal(clipboardWrites[0], 'SCRUBBED REPORT TEXT')
    assert.ok(collectText(tree).join('\n').includes('已复制脱敏报告'), '1.5s 复制反馈')
    await delay(1600)
    tree = await m.root.settle()
    assert.equal(collectText(tree).join('\n').includes('已复制脱敏报告'), false, '1.5s 后反馈复位')
  } finally { m.root.unmount() }

  // fallback from /report (no text) to /export
  const m2 = await mountSettings('panel', {
    overrides: {
      '/report': () => jsonResponse({ ok: true, url: 'https://github.com/issue' }),
      '/export': () => jsonResponse({ ok: true, text: 'EXPORTED FALLBACK TEXT' }),
    },
  })
  try {
    const tree = await m2.root.settle()
    assert.equal(findOne(tree, (h) => isClass(h, 'dshnotify-guide-card')), null, '健康机器不显示引导卡')
    clipboardWrites.length = 0
    const copyBtn = findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'copy-report')
    assert.ok(copyBtn, '无引导卡时状态区仍能复制脱敏报告')
    click(copyBtn)
    await delay(30)
    await m2.root.settle()
    assert.ok(fetchCalls.some((c) => c.method === 'POST' && c.url.includes('/report')))
    assert.ok(fetchCalls.some((c) => c.method === 'POST' && c.url.includes('/export')), '/report 无 text 时透明回退 /export')
    assert.equal(clipboardWrites[0], 'EXPORTED FALLBACK TEXT')
  } finally { m2.root.unmount() }

  // copy failure feedback
  const m3 = await mountSettings('panel', {
    overrides: {
      '/report': () => jsonResponse({ ok: true, url: 'https://github.com/issue', text: 'X' }),
      '/export': () => jsonResponse({ ok: true, text: 'X' }),
    },
  })
  try {
    const origWrite = globalThis.navigator.clipboard.writeText
    globalThis.navigator.clipboard.writeText = async () => { throw new Error('denied') }
    try {
      const tree = await m3.root.settle()
      click(findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'copy-report'))
      await delay(30)
      const after = await m3.root.settle()
      assert.ok(collectText(after).join('\n').includes('复制诊断报告失败'))
    } finally { globalThis.navigator.clipboard.writeText = origWrite }
  } finally { m3.root.unmount() }
})

test('guide (macOS TCC & osascript, Linux degraded recheck): platform-specific guidance', async () => {
  const mac = await mountSettings('panel', {
    status: { platform: 'darwin', channel: 'macos-native', ttsAvailable: true, macosEnv: { backend: 'terminal-notifier', clickCapability: 'terminal-notifier', dndUnknownReason: 'tcc-denied' }, health: { level: 'ok', code: 'ok', title: 'ok', hint: '', actions: [] } },
  })
  try {
    const tree = await mac.root.settle()
    const card = findOne(tree, (h) => isClass(h, 'dshnotify-guide-card'))
    assert.ok(card && card.props['data-guide-id'] === 'mac-tcc')
    assert.equal(findOne(card, (h) => h.props && h.props['data-action'] === 'guide-repair'), null, 'macOS 不提供自动修复')
    assert.equal(capPillOf(tree, 'dnd').props['data-state'], 'warn')
    assert.ok(collectText(capPillOf(tree, 'dnd')).join('').includes('TCC 受限'))
  } finally { mac.root.unmount() }

  const linux = await mountSettings('panel', {
    status: { platform: 'linux', channel: 'linux-freedesktop', ttsAvailable: true, linuxEnv: { backend: 'gdbus', capabilities: ['actions'], actionDaemonState: 'degraded' }, supportsActions: true, health: { level: 'warn', code: 'linux_daemon_degraded', title: '降级', hint: '', actions: [] } },
  })
  try {
    let tree = await linux.root.settle()
    const card = findOne(tree, (h) => isClass(h, 'dshnotify-guide-card'))
    assert.ok(card && card.props['data-guide-id'] === 'linux-daemon')
    const text = collectText(tree).join('\n')
    assert.ok(text.includes('动作监听：降级重试中'))
    assert.equal(capPillOf(tree, 'click').props['data-state'], 'warn')
    const recheck = findOne(card, (h) => h.type === 'button' && h.props['data-action'] === 'guide-recheck')
    assert.ok(recheck)
    click(recheck)
    await delay(20)
    assert.ok(fetchCalls.some((c) => c.method === 'POST' && c.url.includes('/repair')))
  } finally { linux.root.unmount() }
})

// ── 8. a11y: tablist keyboard nav + aria-controls ───────────────────────────
test('a11y: tablist ArrowLeft/Right/Home/End selects and focuses tabs; collapsibles carry aria-controls + body ids', async () => {
  const m = await mountSettings('panel')
  try {
    let tree = await m.root.settle()
    const tabBtn = (t, tab) => findOne(t, (h) => h.type === 'button' && h.props && h.props.role === 'tab' && h.props['data-tab'] === tab)
    const key = (tab, k) => {
      let prevented = false
      focusCalls.length = 0
      tab.props.onKeyDown({ key: k, preventDefault() { prevented = true } })
      assert.equal(prevented, true, 'Arrow/Home/End 必须 preventDefault')
      return focusCalls.slice()
    }
    assert.ok(tabBtn(tree, 'general'))
    key(tabBtn(tree, 'general'), 'ArrowRight')
    tree = await m.root.settle()
    assert.equal(tabBtn(tree, 'audio').props['aria-selected'], 'true')
    assert.deepEqual(focusCalls, ['dshnotify-tab-audio'])
    key(tabBtn(tree, 'audio'), 'End')
    tree = await m.root.settle()
    assert.equal(tabBtn(tree, 'history').props['aria-selected'], 'true')
    assert.deepEqual(focusCalls, ['dshnotify-tab-history'])
    key(tabBtn(tree, 'history'), 'ArrowRight')
    tree = await m.root.settle()
    assert.equal(tabBtn(tree, 'general').props['aria-selected'], 'true', 'ArrowRight 从最后回绕到第一')
    key(tabBtn(tree, 'general'), 'ArrowLeft')
    tree = await m.root.settle()
    assert.equal(tabBtn(tree, 'history').props['aria-selected'], 'true', 'ArrowLeft 从第一回绕到最后')
    key(tabBtn(tree, 'history'), 'Home')
    tree = await m.root.settle()
    assert.equal(tabBtn(tree, 'general').props['aria-selected'], 'true')

    // collapsible headers aria-controls + matching body ids (customAudio / approvalActions default collapsed)
    // systemDnd and idle are direct non-collapsible cards
    const heads = findAll(tree, (h) => h.type === 'button' && isClass(h, 'dshnotify-collapsible-head'))
    assert.deepEqual(heads.map((h) => h.props['data-section']).sort(), ['approvalActions', 'customAudio', 'timing', 'webhook'])
    const defaultClosed = new Set(['customAudio', 'approvalActions'])
    for (const head of heads) {
      const sec = head.props['data-section']
      assert.equal(head.props['aria-controls'], 'dshnotify-sec-' + sec, sec + ' aria-controls')
      assert.equal(head.props['aria-expanded'], defaultClosed.has(sec) ? 'false' : 'true', sec + ' default expanded')
      assert.ok(findOne(tree, (h) => h.props && h.props.id === 'dshnotify-sec-' + sec), sec + ' 缺受控容器 id')
    }
    assert.ok(findOne(tree, (h) => h.props && h.props.id === 'dshnotify-sec-systemDnd'), 'systemDnd 直接渲染卡片')
    const customHead = heads.find((h) => h.props['data-section'] === 'customAudio')
    click(customHead)
    tree = await m.root.settle()
    assert.equal(findOne(tree, (h) => h.type === 'button' && h.props['data-section'] === 'customAudio').props['aria-expanded'], 'true', 'customAudio 可展开')
    assert.equal(findOne(tree, (h) => h.props && h.props.id === 'dshnotify-sec-customAudio').props.hidden, false, 'customAudio 展开后 hidden=false')
    // collapse webhook -> body id disappears
    const webhookHead = heads.find((h) => h.props['data-section'] === 'webhook')
    click(webhookHead)
    tree = await m.root.settle()
    assert.equal(findOne(tree, (h) => h.props && h.props.id === 'dshnotify-sec-webhook'), null)
    assert.equal(findOne(tree, (h) => h.type === 'button' && h.props['data-section'] === 'webhook').props['aria-expanded'], 'false')
  } finally { m.root.unmount() }
})

test('Webhook v2 headers patch: preserves untouched stored headers via keep[], scrubs saved rows and resets dirty', async () => {
  const m = await mountSettings('panel', {
    config: {
      webhookEnabled: true,
      webhookTargets: [{
        id: 'primary', name: '主推送目标', enabled: true, template: 'generic', trigger: 'away',
        hasUrl: true, urlHost: 'example.com',
        headersCount: 1, headerNames: ['X-Existing'],
      }],
    },
    overrides: {
      '/config': async ({ method, body }) => {
        if (method === 'POST') {
          let parsed = {}
          try { parsed = JSON.parse(body || '{}') } catch { /* ignore */ }
          if ('webhookTargetsPatch' in parsed) {
            return jsonResponse({
              ok: true, persisted: true, rev: 1,
              webhookTargets: [{
                id: 'primary', name: '主推送目标', enabled: true, template: 'generic', trigger: 'away',
                hasUrl: true, urlHost: 'example.com',
                headersCount: 2, headerNames: ['X-Existing', 'X-Added'],
              }],
            })
          }
        }
        return undefined
      },
    },
  })
  try {
    let tree = await m.root.settle()
    click(targetEditBtnOf(tree))
    tree = await m.root.settle()
    click(moreRulesBtnOf(tree))
    tree = await m.root.settle()
    const addBtn = buttonByAction(tree, 'webhook-target-add-header')
    click(addBtn)
    tree = await m.root.settle()
    const rows = webhookRowsOf(tree)
    assert.equal(rows.length, 2)
    findOne(rows[1], (h) => h.props && h.props['aria-label'] === '自定义请求头名称').props.onChange({ target: { value: 'X-Added' } })
    tree = await m.root.settle()
    const rows2 = webhookRowsOf(tree)
    findOne(rows2[1], (h) => h.props && h.props['aria-label'] === '自定义请求头值').props.onChange({ target: { value: 'secret-v2' } })
    tree = await m.root.settle()
    click(buttonByAction(tree, 'webhook-targets-save'))
    await m.root.settle()
    await delay(40)
    tree = await m.root.settle()
    const patchPosts = configPosts().filter((p) => 'webhookTargetsPatch' in p)
    assert.equal(patchPosts.length, 1, '新增请求头应以 webhookTargetsPatch 保存')
    assert.deepEqual(patchPosts[0].webhookTargetsPatch[0].customHeadersPatch, { keep: ['X-Existing'], set: { 'X-Added': 'secret-v2' } })
    // Saved row values must be scrubbed back to empty & masked
    if (webhookRowsOf(tree).length === 0) {
      if (!moreRulesBtnOf(tree)) { click(targetEditBtnOf(tree)); tree = await m.root.settle() }
      click(moreRulesBtnOf(tree))
      tree = await m.root.settle()
    }
    const scrubbedRows = webhookRowsOf(tree)
    assert.equal(scrubbedRows.length, 2)
    const addedVal = findOne(scrubbedRows[1], (h) => h.props && h.props['aria-label'] === '自定义请求头值')
    assert.equal(addedVal.props.value, '', '保存成功后明文请求头值必须清空')
    assert.equal(addedVal.props.placeholder, '已保存（输入覆盖）')
    // Subsequent unrelated save must not re-send webhookTargetsPatch
    const hist = findAll(tree, (h) => h.type === 'input' && h.props && h.props['aria-label'] === '记录通知')[0]
    hist.props.onChange({ target: { checked: false } })
    tree = await m.root.settle()
    await delay(650)
    tree = await m.root.settle()
    assert.equal(configPosts().filter((p) => 'webhookTargetsPatch' in p).length, 1, '后续无关保存不得重发 webhookTargetsPatch')
  } finally { m.root.unmount() }
})

test('Audio tab: omits TTS cardGroup on headless Linux and splits systemDnd into its own cardGroup', async () => {
  const headless = await mountSettings('panel', {
    status: { platform: 'linux', channel: 'linux-freedesktop', ttsAvailable: false, linuxEnv: { sessionBus: true, backend: 'dbus' } },
  })
  try {
    const tree = await headless.root.settle()
    const audio = findOne(tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'audio')
    assert.ok(audio)
    assert.equal(findOne(audio, (h) => h.props && h.props['data-group'] === 'tts'), null, 'Linux 无 TTS 时不得渲染空 TTS 卡片')
    assert.ok(findOne(audio, (h) => h.props && h.props['data-group'] === 'custom'), '自定义本地音频卡片必须存在')
    assert.ok(findOne(audio, (h) => h.props && h.props['data-group'] === 'systemDnd'), '系统免打扰必须独立成卡片分组')
  } finally { headless.root.unmount() }
})
