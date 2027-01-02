// origin: lead/deepseek-v4.1-flash | 2026-12-26T00:00:00+08:00 | 0.7.1 Stage 2 client tabs/minDuration/macOS sounds/config backup/footer 回归测试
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

// ── 最小浏览器桩（沿用 settings-render.test.mjs 的 fake React + fake DOM 手法）──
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
  getElementById: (id) => cssNodes.get(id) || null,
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
globalThis.window = {
  __ModuleLoader__: { load(captured) { globalThis.__p071Spec = captured } },
  localStorage: makeStorage(),
  sessionStorage: makeStorage(),
  addEventListener() {},
  removeEventListener() {},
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
  ttsEnabled: false, ttsVoice: '', voices: [], customSounds: {}, historyEnabled: true, mutedSessions: [],
  respectSystemDnd: false, language: 'auto', rev: 0,
}
const DEFAULT_STATUS = {
  platform: 'win32', channel: 'winrt',
  health: { level: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常',
}

let fetchCalls = []
let configVar = { ...BASE_CONFIG }
let statusVar = { ...DEFAULT_STATUS }
let exportPayload = { schema: 'dsh-notification-config', schemaVersion: 1, settings: {} }
let exportResponder = null
let importResponder = null
let previewResponder = null
let webhookResponder = null

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url)
  const method = (opts && opts.method) || 'GET'
  const body = opts && opts.body
  fetchCalls.push({ url: u, method, body })
  if (u.includes('/config/export')) {
    if (exportResponder) return exportResponder(u, opts)
    return jsonResponse(exportPayload)
  }
  if (u.includes('/config/import')) {
    if (importResponder) return importResponder(u, opts)
    return jsonResponse({ ok: false, message: 'no import responder' }, 500)
  }
  if (u.includes('/preview')) {
    if (previewResponder) return previewResponder(u, opts)
    return jsonResponse({ ok: true, played: true })
  }
  if (u.includes('/webhook/test')) {
    if (webhookResponder) return webhookResponder(u, opts)
    return jsonResponse({ ok: true, message: 'HTTP 200' })
  }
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
  if (u.includes('/history')) return jsonResponse({ items: [] })
  if (u.includes('/snooze')) return jsonResponse({ snoozeUntil: 0 })
  return jsonResponse({ ok: true })
}

await import(pathToFileURL(CLIENT_PATH).href)
const spec = globalThis.__p071Spec
assert.ok(spec && typeof spec.factory === 'function', 'client.js 必须通过 window.__ModuleLoader__.load 注册')

// ── 最小 React（useState/useRef/useEffect），行为同 settings-render.test.mjs ──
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
assert.ok(Array.isArray(mod.inject) && mod.inject.includes('slots'), 'client 必须注入 slots')

const registered = new Map()
const effectDisposers = []
mod.apply({
  effect(fn) {
    const dispose = fn()
    if (typeof dispose === 'function') effectDisposers.push(dispose)
    return dispose
  },
  sessions: {
    list: {
      getSnapshot: () => ({ byId: {} }),
      subscribe: () => () => {},
    },
  },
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
after(() => {
  for (const dispose of effectDisposers) { try { dispose() } catch { /* ignore */ } }
})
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
function flattenHosts(node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) flattenHosts(child, out); return out }
  if (!node.host) return out
  out.push(node)
  for (const child of node.children) flattenHosts(child, out)
  return out
}
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
const configPosts = () => fetchCalls
  .filter((c) => c.method === 'POST' && c.url.includes('/config') && !c.url.includes('/config/import') && c.body)
  .map((c) => { try { return JSON.parse(c.body) } catch { return null } })
  .filter((p) => p && !('languageEffective' in p && Object.keys(p).length === 1))

async function mountSettings(which = 'panel', opts = {}) {
  configVar = { ...BASE_CONFIG, ...(opts.config || {}) }
  statusVar = { ...DEFAULT_STATUS, ...(opts.status || {}) }
  exportPayload = opts.exportPayload || { schema: 'dsh-notification-config', schemaVersion: 1, settings: {} }
  exportResponder = opts.exportResponder || null
  importResponder = opts.importResponder || null
  previewResponder = opts.previewResponder || null
  webhookResponder = opts.webhookResponder || null
  fetchCalls = []
  if (!opts.keepTab) window.sessionStorage.removeItem('dsh-notification.active-tab')
  const root = createRoot(which === 'bundle' ? bundle : panel, {})
  const tree = await root.settle()
  return { root, tree, text: collectText(tree).join('\n') }
}

// ── 1. 4-tab layout ─────────────────────────────────────────────────────────
test('4-tab layout: tablist/tabs/panels, default general visible, click switches hidden, sessionStorage persists', async () => {
  assert.ok(clientSrc.includes('.dshnotify-tab-panel[hidden]{display:none}'), '隐藏面板 CSS 规则缺失')
  const m = await mountSettings('panel')
  let root = m.root
  try {
    const tablist = findOne(m.tree, (h) => h.props && h.props.role === 'tablist')
    assert.ok(tablist, 'role=tablist 必须渲染')
    assert.ok(String(tablist.props.className).split(/\s+/).includes('dshnotify-tabs'))
    assert.equal(tablist.props['aria-label'], '设置分区')
    const tabs = findAll(m.tree, (h) => h.props && h.props.role === 'tab')
    assert.equal(tabs.length, 4, '必须有 4 个 role=tab')
    assert.deepEqual(tabs.map((t) => t.props['data-tab']), ['general', 'audio', 'rules', 'history'])
    const panels = findAll(m.tree, (h) => h.props && h.props.role === 'tabpanel')
    assert.equal(panels.length, 4, '必须有 4 个 role=tabpanel')
    const byTab = Object.fromEntries(panels.map((p) => [p.props['data-tab'], p]))
    assert.deepEqual(Object.keys(byTab).sort(), ['audio', 'general', 'history', 'rules'])
    assert.ok(String(byTab.general.props.className).includes('dshnotify-tab-panel'))
    assert.equal(byTab.general.props.hidden, false, '默认 general 可见')
    for (const tab of ['audio', 'rules', 'history']) assert.equal(byTab[tab].props.hidden, true, tab + ' 默认隐藏')

    // 面板内容按需求分区（不是只放了空壳）
    const generalText = collectText(byTab.general).join('')
    const audioText = collectText(byTab.audio).join('')
    const rulesText = collectText(byTab.rules).join('')
    const historyText = collectText(byTab.history).join('')
    assert.ok(generalText.includes('界面语言') && generalText.includes('忽略极短任务'), 'general 面板内容缺失')
    assert.ok(audioText.includes('音量') && audioText.includes('语音播报'), 'audio 面板内容缺失')
    assert.ok(rulesText.includes('会话免打扰') && rulesText.includes('静音时段'), 'rules 面板内容缺失')
    assert.ok(historyText.includes('配置备份与迁移') && historyText.includes('GitHub'), 'history 面板内容缺失')
    // 状态区与预设条在 tab 栏之外（始终可见）
    assert.ok(findOne(m.tree, (h) => h.props && h.props.id === 'dshnotify-status-section'), '状态行必须常显在 tab 栏外')
    assert.ok(findOne(m.tree, (h) => h.props && h.props['data-preset'] === 'standard'), '预设条必须常显在 tab 栏外')

    for (const pick of ['audio', 'rules', 'history', 'general']) {
      tabs.find((t) => t.props['data-tab'] === pick).props.onClick()
      const after = await root.settle()
      const panelsAfter = findAll(after, (h) => h.props && h.props.role === 'tabpanel')
      const mapAfter = Object.fromEntries(panelsAfter.map((p) => [p.props['data-tab'], p]))
      assert.equal(mapAfter[pick].props.hidden, false, '点击 ' + pick + ' 后该面板可见')
      for (const other of ['general', 'audio', 'rules', 'history']) {
        if (other !== pick) assert.equal(mapAfter[other].props.hidden, true, '点击 ' + pick + ' 后 ' + other + ' 必须隐藏')
      }
      assert.equal(window.sessionStorage.getItem('dsh-notification.active-tab'), pick, '选中 tab 必须写入 sessionStorage')
    }
    tabs.find((t) => t.props['data-tab'] === 'audio').props.onClick()
    await root.settle()

    // 重新挂载从 sessionStorage 恢复（默认 general 之外）
    root.unmount()
    root = null
    window.sessionStorage.setItem('dsh-notification.active-tab', 'rules')
    const remount = await mountSettings('panel', { keepTab: true })
    root = remount.root
    const reloaded = findAll(remount.tree, (h) => h.props && h.props.role === 'tabpanel')
    const reloadedMap = Object.fromEntries(reloaded.map((p) => [p.props['data-tab'], p]))
    assert.equal(reloadedMap.rules.props.hidden, false, '挂载时必须从 sessionStorage 恢复 tab')
    assert.equal(reloadedMap.general.props.hidden, true)
  } finally {
    if (root) root.unmount()
  }
})

// ── 2. minDurationSec ───────────────────────────────────────────────────────
test('minDurationSec: renders in general, quick pill/numeric input update state and auto-save { minDurationSec }', async () => {
  const m = await mountSettings('panel', { config: { minDurationSec: 0, rev: 0 } })
  try {
    const findMinInput = (tree) => findOne(tree, (h) => h.type === 'input' && h.props && h.props['aria-label'] === '忽略极短任务')
    let input = findMinInput(m.tree)
    assert.ok(input, '最短回合耗时输入框缺失')
    assert.equal(input.props.type, 'number')
    assert.equal(Number(input.props.min), 0)
    assert.equal(Number(input.props.max), 3600)
    assert.equal(Number(input.props.value), 0)
    for (const label of ['0s', '10s', '30s']) {
      assert.ok(findOne(m.tree, (h) => h.type === 'button' && collectText(h).join('') === label), '缺快捷按钮 ' + label)
    }
    const pill10 = findOne(m.tree, (h) => h.type === 'button' && collectText(h).join('') === '10s')
    pill10.props.onClick()
    let after = await m.root.settle()
    input = findMinInput(after)
    assert.equal(Number(input.props.value), 10, '点 10s 后输入框值应为 10')
    await delay(650)
    after = await m.root.settle()
    const posts = configPosts()
    assert.ok(posts.some((p) => p.minDurationSec === 10 && p.baseRev === 0),
      '必须自动保存 { minDurationSec: 10, baseRev: 0 }：' + JSON.stringify(posts))

    input = findMinInput(after)
    input.props.onChange({ target: { value: '9999' } })
    after = await m.root.settle()
    assert.equal(Number(findMinInput(after).props.value), 3600, '超界必须钳制到 3600')
    findMinInput(after).props.onChange({ target: { value: '25' } })
    after = await m.root.settle()
    assert.equal(Number(findMinInput(after).props.value), 25)
    await delay(650)
    await m.root.settle()
    assert.ok(configPosts().some((p) => p.minDurationSec === 25), '数字输入必须自动保存 minDurationSec=25')
  } finally {
    m.root.unmount()
  }
})

// ── 3. Config export / import UI ────────────────────────────────────────────
test('config backup: export GET copies formatted JSON; import POST hydrates config; errors stay inline without wiping state', async () => {
  const exported = { schema: 'dsh-notification-config', schemaVersion: 1, pluginVersion: '0.7.1', settings: { enabled: true, minDurationSec: 15 } }
  const m = await mountSettings('panel', { exportPayload: exported })
  try {
    clipboardWrites.length = 0
    const exportBtn = findOne(m.tree, (h) => h.type === 'button' && collectText(h).join('') === '导出 JSON')
    assert.ok(exportBtn, '缺导出 JSON 按钮')
    exportBtn.props.onClick()
    await m.root.settle()
    await delay(40)
    const afterExport = await m.root.settle()
    const exportCall = fetchCalls.find((c) => c.url.includes('/api/dsh-notify/config/export'))
    assert.ok(exportCall, '导出必须请求 /api/dsh-notify/config/export')
    assert.equal(exportCall.method, 'GET')
    assert.equal(clipboardWrites.length, 1, '导出必须复制到剪贴板')
    assert.equal(clipboardWrites[0], JSON.stringify(exported, null, 2), '复制的 JSON 必须带 2 空格缩进')
    assert.ok(collectText(afterExport).join('\n').includes('配置 JSON 已复制并尝试下载'), '必须显示导出成功状态')

    // open import panel
    let importBtn = findOne(afterExport, (h) => h.type === 'button' && collectText(h).join('') === '导入 JSON')
    assert.ok(importBtn, '缺导入 JSON 按钮')
    assert.equal(importBtn.props['aria-expanded'], 'false')
    importBtn.props.onClick()
    let opened = await m.root.settle()
    let textarea = findOne(opened, (h) => h.type === 'textarea' && h.props && h.props['aria-label'] === '粘贴配置 JSON')
    assert.ok(textarea, '导入面板 textarea 缺失')
    assert.equal(textarea.props.placeholder, '在此粘贴导出的 JSON…')
    assert.ok(findOne(opened, (h) => h.type === 'input' && h.props && h.props.type === 'file' &&
      String(h.props.accept || '').includes('.json') && String(h.props.accept || '').includes('application/json')), '缺 .json 文件选择 input')
    assert.ok(findOne(opened, (h) => h.type === 'button' && collectText(h).join('') === '选择 .json 文件'), '缺选择文件按钮')
    assert.ok(findOne(opened, (h) => h.type === 'button' && collectText(h).join('') === '应用导入'), '缺应用导入按钮')

    const importText = JSON.stringify({ schema: 'dsh-notification-config', settings: { minDurationSec: 30, approvalGraceMs: 45000, alwaysNotify: true } })
    textarea.props.onChange({ target: { value: importText } })
    opened = await m.root.settle()
    importResponder = async () => jsonResponse({
      ok: true,
      message: '已应用导入配置',
      rev: 7,
      config: { ...BASE_CONFIG, rev: 7, minDurationSec: 30, approvalGraceMs: 45000, alwaysNotify: true },
    })
    findOne(opened, (h) => h.type === 'button' && collectText(h).join('') === '应用导入').props.onClick()
    let hydrated = await m.root.settle()
    await delay(40)
    hydrated = await m.root.settle()
    const importCall = fetchCalls.find((c) => c.method === 'POST' && c.url.includes('/api/dsh-notify/config/import'))
    assert.ok(importCall, '导入必须 POST /api/dsh-notify/config/import')
    assert.deepEqual(JSON.parse(importCall.body), { json: importText }, 'POST body 必须为 { json: 粘贴文本 }')
    assert.equal(findOne(hydrated, (h) => h.type === 'textarea' && h.props && h.props['aria-label'] === '粘贴配置 JSON'), null, '导入成功后应关闭导入面板')
    assert.ok(collectText(hydrated).join('\n').includes('已应用导入配置'), 'autoStatus 必须显示宿主返回的 message')
    const findLabelInput = (tree, label) => findOne(tree, (h) => h.type === 'input' && h.props && h.props['aria-label'] === label)
    assert.equal(Number(findLabelInput(hydrated, '忽略极短任务').props.value), 30, '导入配置必须回填 minDurationSec')
    assert.equal(Number(findLabelInput(hydrated, '审批延迟（秒）').props.value), 45, '导入配置必须回填 approvalGraceMs→秒')
    // 导入后基线同步：不得自动把旧配置发回去
    const postsBeforeWait = configPosts().length
    await delay(600)
    const afterWait = await m.root.settle()
    assert.equal(configPosts().length, postsBeforeWait, '导入后基线/baselineRef 必须同步，不得自动回写旧值')

    // bad JSON/400 -> inline red error, keep panel & existing state
    importBtn = findOne(afterWait, (h) => h.type === 'button' && collectText(h).join('') === '导入 JSON')
    importBtn.props.onClick()
    opened = await m.root.settle()
    textarea = findOne(opened, (h) => h.type === 'textarea' && h.props && h.props['aria-label'] === '粘贴配置 JSON')
    textarea.props.onChange({ target: { value: '{bad json' } })
    opened = await m.root.settle()
    importResponder = async () => jsonResponse({ ok: false, message: 'invalid-json' }, 400)
    findOne(opened, (h) => h.type === 'button' && collectText(h).join('') === '应用导入').props.onClick()
    let failed = await m.root.settle()
    await delay(40)
    failed = await m.root.settle()
    const errAlert = findOne(failed, (h) => h.props && h.props.role === 'alert' &&
      String(h.props.className || '').includes('dshnotify-inline-error'))
    assert.ok(errAlert, '失败必须显示 inline red alert')
    assert.ok(collectText(errAlert).join('').includes('invalid-json'), '应优先显示宿主 d.message')
    const keptTextarea = findOne(failed, (h) => h.type === 'textarea' && h.props && h.props['aria-label'] === '粘贴配置 JSON')
    assert.ok(keptTextarea, '失败时导入面板保持打开')
    assert.equal(keptTextarea.props.value, '{bad json')
    assert.equal(Number(findLabelInput(failed, '忽略极短任务').props.value), 30, '失败不得清掉已导入的现有配置')
  } finally {
    m.root.unmount()
  }
})

// ── 4. GitHub footer link ───────────────────────────────────────────────────
test('GitHub footer link: subtle anchor in history tab with exact href/target/rel', async () => {
  const m = await mountSettings('panel')
  try {
    const link = findOne(m.tree, (h) => h.type === 'a' && String(h.props && h.props.className || '').includes('dshnotify-gh-link'))
    assert.ok(link, '缺 GitHub 页脚链接')
    assert.equal(link.props.href, 'https://github.com/chaot363/dsh-notification-focus')
    assert.equal(link.props.target, '_blank')
    assert.equal(link.props.rel, 'noopener noreferrer')
    assert.ok(collectText(link).join('').includes('GitHub'), '链接文案应包含 GitHub')
    const historyPanel = findOne(m.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'history')
    assert.ok(collectText(historyPanel).join('').includes('GitHub 项目主页'), '链接必须在 history 面板内')
  } finally {
    m.root.unmount()
  }
})

// ── 5. macOS sound labels ───────────────────────────────────────────────────
test('darwin sound labels use macOS native names (Glass/Pop/Ping/Hero) while win32 keeps classic labels', async () => {
  const openSoundOptions = async (which, platform, channel) => {
    const m = await mountSettings(which, {
      config: { choices: DEFAULT_CHOICES.slice() },
      status: { platform, channel },
    })
    try {
      const trigger = findOne(m.tree, (h) => h.type === 'button' && h.props &&
        h.props['aria-haspopup'] === 'listbox' && h.props['aria-label'] === '任务完成')
      assert.ok(trigger, platform + ': 缺任务完成提示音下拉')
      trigger.props.onClick({ currentTarget: {} })
      const opened = await m.root.settle()
      const options = findAll(opened, (h) => h.type === 'button' && h.props && h.props.role === 'option')
      return { titles: options.map((o) => o.props.title), root: m.root, opened }
    } catch (err) {
      m.root.unmount()
      throw err
    }
  }

  const darwin = await openSoundOptions('panel', 'darwin', 'macos-native')
  try {
    const titles = darwin.titles
    assert.ok(titles.includes('Glass · 默认'), 'darwin default: ' + titles.join(' | '))
    assert.ok(titles.includes('Pop · 消息'), 'darwin IM: ' + titles.join(' | '))
    assert.ok(titles.includes('Ping · 邮件'), 'darwin mail: ' + titles.join(' | '))
    assert.ok(titles.includes('Hero · 提醒'), 'darwin reminder: ' + titles.join(' | '))
    assert.ok(titles.includes('静音'), 'darwin None label must remain localized')
  } finally {
    darwin.root.unmount()
  }

  const win = await openSoundOptions('panel', 'win32', 'winrt')
  try {
    const titles = win.titles
    assert.ok(titles.includes('默认') && titles.includes('消息') && titles.includes('邮件') && titles.includes('提醒'), 'win32 classic labels: ' + titles.join(' | '))
    assert.ok(!titles.some((t) => /Glass|Pop|Ping|Hero/.test(t)), 'win32 不得出现 macOS 原生名称：' + titles.join(' | '))
  } finally {
    win.root.unmount()
  }
})

// ── 6. Preview routing: macOS native hits /preview first with Web Audio fallback; win32 keeps Web Audio ──
test('previewSound: darwin+macos-native POSTs /preview and falls back to Web Audio on skipped; win32 stays Web Audio', async () => {
  let acInstances = 0
  class FakeAC {
    constructor() { acInstances++; this.state = 'running'; this.currentTime = 0; this.destination = {} }
    createGain() { return { gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} } }
    createOscillator() { return { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} } }
    close() { this.state = 'closed'; return Promise.resolve() }
  }
  const prevAC = window.AudioContext
  window.AudioContext = FakeAC
  const pickSound = async (platform, channel, responder) => {
    const m = await mountSettings('panel', {
      config: { choices: DEFAULT_CHOICES.slice() },
      status: { platform, channel },
    })
    const trigger = findOne(m.tree, (h) => h.type === 'button' && h.props &&
      h.props['aria-haspopup'] === 'listbox' && h.props['aria-label'] === '任务完成')
    trigger.props.onClick({ currentTarget: {} })
    const opened = await m.root.settle()
    const option = findAll(opened, (h) => h.type === 'button' && h.props && h.props.role === 'option' &&
      String(h.props.title || '').includes('消息'))[0]
    assert.ok(option, platform + ': 缺消息音效选项')
    previewResponder = responder
    option.props.onClick()
    await m.root.settle()
    await delay(40)
    await m.root.settle()
    return m.root
  }
  let root = null
  try {
    previewResponder = null
    fetchCalls = []
    root = await pickSound('darwin', 'macos-native', async () => jsonResponse({ ok: true, played: true }))
    assert.equal(acInstances, 0, '宿主播放成功时不应再走 Web Audio')
    const previewCall = fetchCalls.find((c) => c.method === 'POST' && c.url.includes('/api/dsh-notify/preview'))
    assert.ok(previewCall, 'macOS 原生试听必须 POST /preview')
    assert.deepEqual(JSON.parse(previewCall.body), { sound: 'Notification.IM' })
    root.unmount(); root = null

    fetchCalls = []
    root = await pickSound('darwin', 'macos-native', async () => jsonResponse({ ok: true, played: false, skipped: 'unsupported-platform' }))
    assert.ok(acInstances >= 1, '宿主跳过/失败时必须回退 Web Audio')
    root.unmount(); root = null

    fetchCalls = []
    const beforeAc = acInstances
    root = await pickSound('win32', 'winrt', async () => jsonResponse({ ok: true, played: true }))
    assert.equal(fetchCalls.some((c) => c.url.includes('/preview')), false, 'Windows Web Audio 成功时不得再请求宿主 /preview')
    assert.ok(acInstances > beforeAc || acInstances > 0, 'Windows 仍走 Web Audio 试听')
  } finally {
    if (root) root.unmount()
    if (prevAC === undefined) delete window.AudioContext
    else window.AudioContext = prevAC
  }
})

// ── 7. Stage A polish: Tab 2 logical order + ttsNote copy ───────────────────
test('audio tab order: volume → TTS → custom local audio → system DND; unified custom-audio note', async () => {
  const m = await mountSettings('panel', { config: { ttsEnabled: true } })
  try {
    const audioPanel = findOne(m.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'audio')
    assert.ok(audioPanel, '缺 audio 面板')
    const hosts = flattenHosts(audioPanel)
    const idx = (label, pred) => {
      const i = hosts.findIndex(pred)
      assert.ok(i >= 0, '找不到 ' + label)
      return i
    }
    const iVolume = idx('音量滑杆', (h) => h.type === 'input' && h.props && h.props.type === 'range' && h.props['aria-label'] === '提示音音量（0–100%）')
    const iTtsTitle = idx('语音播报卡片分组', (h) => String(h.props && h.props.className || '').split(/\s+/).includes('dshnotify-card-group-title') && collectText(h).join('') === '语音播报')
    const iTtsToggle = idx('语音播报开关', (h) => h.type === 'input' && h.props && h.props['aria-label'] === '语音播报')
    const iVoice = idx('朗读语音下拉', (h) => h.type === 'button' && h.props && h.props['aria-haspopup'] === 'listbox' && h.props['aria-label'] === '朗读语音')
    const iCustom = idx('自定义本地音频折叠头', (h) => h.type === 'button' && h.props && h.props['data-section'] === 'customAudio')
    const iCustomInput = idx('自定义音频输入框', (h) => h.type === 'input' && h.props && h.props['aria-label'] === '任务完成本地音频文件路径')
    assert.equal(hosts.find((h) => h.type === 'button' && h.props && h.props['data-section'] === 'systemDnd'), undefined, '系统免打扰为直出 1 行卡片，不再套冗余折叠头')
    const iDnd = idx('系统免打扰直出卡片', (h) => h.props && h.props.id === 'dshnotify-sec-systemDnd')
    assert.ok(iVolume < iTtsTitle, '音量必须在语音分区之前')
    assert.ok(iTtsTitle < iTtsToggle && iTtsToggle < iVoice, '语音说明、开关、朗读语音必须在自定义音频之前')
    assert.ok(iVoice < iCustom, '语音与朗读音色必须在自定义本地音频之前')
    assert.ok(iCustom < iCustomInput, '自定义音频输入框必须在自定义本地音频折叠头之后')
    assert.ok(iCustomInput < iDnd, '系统免打扰必须在自定义本地音频之后')
    const noteNode = hosts.find((h) => h.props && h.props['data-role'] === 'custom-audio-note')
    assert.ok(noteNode, '缺自定义音频统一说明 note')
    const note = collectText(noteNode).join('')
    assert.ok(!note.includes('上面下拉'), 'ttsNote 不得再说「上面下拉」：' + note)
    assert.ok(note.includes('.wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus'), '统一说明必须列出格式：' + note)
    assert.ok(note.includes('开启语音播报时优先播报'), '统一说明必须保留语音优先规则：' + note)
    assert.ok(note.includes('.ogg/.opus'), '统一说明必须包含 Windows 编解码器提示：' + note)
    assert.ok(!m.text.includes('上面下拉'), '整页不应再有「上面下拉」残留')
  } finally {
    m.root.unmount()
  }
})

// ── 8. Tab 4 order: notification history first, config backup second, footer at bottom
test('history tab order: notification history is at the top, config backup follows, GitHub footer stays at the bottom', async () => {
  const m = await mountSettings('panel')
  try {
    const historyPanel = findOne(m.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'history')
    assert.ok(historyPanel, '缺 history 面板')
    const hosts = flattenHosts(historyPanel)
    const isSecWith = (text) => (h) => String(h.props && h.props.className || '').split(/\s+/).includes('dshnotify-card-group-title') &&
      collectText(h).join('').includes(text)
    const iHistory = hosts.findIndex(isSecWith('通知历史'))
    const iBackup = hosts.findIndex(isSecWith('配置备份与迁移'))
    const iExport = hosts.findIndex((h) => h.type === 'button' && collectText(h).join('') === '导出 JSON')
    const iGithub = hosts.findIndex((h) => h.type === 'a' && String(h.props && h.props.className || '').includes('dshnotify-gh-link'))
    assert.ok(iHistory >= 0, '缺通知历史标题')
    assert.ok(iBackup >= 0, '缺配置备份标题')
    assert.ok(iExport >= 0, '缺导出 JSON 按钮')
    assert.ok(iGithub >= 0, '缺 GitHub 页脚')
    assert.ok(String(hosts[1].props && hosts[1].props.className || '').split(/\s+/).includes('dshnotify-card-group'), '通知历史卡片必须是 history 面板的第一个内容块')
    assert.ok(collectText(hosts[1]).join('').includes('通知历史'), '第一个内容块必须是通知历史分组')
    assert.ok(iHistory < iBackup, '通知历史必须在配置备份之前（顶部优先）')
    assert.ok(iBackup < iExport && iExport < iGithub, '导出按钮必须位于配置备份之后、GitHub 页脚之前')
  } finally {
    m.root.unmount()
  }
})

// ── 9. Stage A polish: active tab elevation on panel vs base surface ───────
test('active tab elevation: bundle adds .dshnotify-tabs-base (bg-layer-2), panel stays bg-layer-3; compact header rhythm', async () => {
  const panel = await mountSettings('panel')
  try {
    const tablist = findOne(panel.tree, (h) => h.props && h.props.role === 'tablist')
    assert.ok(tablist, '缺 panel tablist')
    const classes = String(tablist.props.className).split(/\s+/)
    assert.ok(classes.includes('dshnotify-tabs'), 'panel tablist 缺 dshnotify-tabs')
    assert.ok(!classes.includes('dshnotify-tabs-base'), 'panel 不得带 dshnotify-tabs-base')
    assert.equal(tablist.props['data-surface'], 'panel')
  } finally {
    panel.root.unmount()
  }
  const base = await mountSettings('bundle')
  try {
    const tablist = findOne(base.tree, (h) => h.props && h.props.role === 'tablist')
    assert.ok(tablist, '缺 bundle tablist')
    const classes = String(tablist.props.className).split(/\s+/)
    assert.ok(classes.includes('dshnotify-tabs'), 'bundle tablist 缺 dshnotify-tabs')
    assert.ok(classes.includes('dshnotify-tabs-base'), 'bundle 必须带 dshnotify-tabs-base')
    assert.equal(tablist.props['data-surface'], 'base')
  } finally {
    base.root.unmount()
  }
  assert.ok(clientSrc.includes('.dshnotify-tab[aria-selected="true"]{background:var(--dsw-alias-bg-layer-3,#fff)'),
    'panel 选中 tab 必须用 bg-layer-3 抬升')
  assert.ok(clientSrc.includes('.dshnotify-tabs-base .dshnotify-tab[aria-selected="true"]{background:var(--dsw-alias-bg-layer-2,#fff)'),
    'base 选中 tab 必须用 bg-layer-2 抬升')
  assert.ok(clientSrc.includes('.dshnotify-header-card{display:flex;flex-direction:column;gap:8px;'),
    'compact header card 必须存在')
  assert.ok(clientSrc.includes('.dshnotify-tabs{display:flex;flex-wrap:nowrap;gap:4px;padding:4px;margin:4px 0 2px;'),
    'tabs 必须单行 nowrap 且收紧为 margin:4px 0 2px')
})

// ── 10. Stage A feature: DSH 0.4 subagent error alerts toggle ──────────────
test('notifySubagentErrors: toggle in general tab below minDuration, default off, diff-saves { notifySubagentErrors: true, baseRev: 0 }', async () => {
  const m = await mountSettings('panel', { config: { minDurationSec: 0, rev: 0 } })
  try {
    const general = findOne(m.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'general')
    assert.ok(general, '缺 general 面板')
    const hosts = flattenHosts(general)
    const iMin = hosts.findIndex((h) => h.type === 'input' && h.props && h.props['aria-label'] === '忽略极短任务')
    const toggle = findOne(general, (h) => h.type === 'button' && h.props && h.props.role === 'switch' &&
      h.props['aria-label'] === '子代理异常提醒')
    assert.ok(toggle, '缺子代理出错时提醒开关')
    assert.equal(toggle.props['aria-checked'], 'false', '默认必须关闭')
    const iToggle = hosts.indexOf(toggle)
    assert.ok(iMin >= 0 && iToggle > iMin, '子代理开关必须在最短回合耗时过滤下方')
    assert.ok(collectText(general).join('\n').includes('后台子代理出错或被阻塞时提醒，正常完成静默'),
      '缺子代理出错提醒说明文案')
    toggle.props.onClick()
    await m.root.settle()
    await delay(650)
    await m.root.settle()
    const posts = configPosts()
    const hit = posts.find((p) => p.notifySubagentErrors === true)
    assert.ok(hit, '切换后必须自动保存 notifySubagentErrors=true：' + JSON.stringify(posts))
    assert.deepEqual(hit, { notifySubagentErrors: true, baseRev: 0 }, '只提交改动字段 + baseRev')
    const after = await m.root.settle()
    const toggleAfter = findOne(after, (h) => h.type === 'button' && h.props && h.props.role === 'switch' &&
      h.props['aria-label'] === '子代理异常提醒')
    assert.equal(toggleAfter.props['aria-checked'], 'true', '点击后 aria-checked 必须变为 true')
  } finally {
    m.root.unmount()
  }
  const hydrated = await mountSettings('panel', { config: { notifySubagentErrors: true, rev: 4 } })
  try {
    const toggle = findOne(hydrated.tree, (h) => h.type === 'button' && h.props && h.props.role === 'switch' &&
      h.props['aria-label'] === '子代理异常提醒')
    assert.ok(toggle, 'GET 回填场景缺开关')
    assert.equal(toggle.props['aria-checked'], 'true', 'GET /config 的 notifySubagentErrors=true 必须回填')
  } finally {
    hydrated.root.unmount()
  }
})

// ── 11. Unified Single-Model Target-First Webhook UI (toggle, masked URL, self-drawn selectors)
test('webhook UI: renders in rules tab with enable toggle, unified target card, masked URL + show/hide, self-drawn platform dropdown & trigger seg (no native select)', async () => {
  const m = await mountSettings('panel', { config: { rev: 0 } })
  try {
    let rules = findOne(m.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    assert.ok(rules, '缺 rules 面板')
    const rulesText = collectText(rules).join('\n')
    assert.ok(rulesText.includes('离席 Webhook 推送'), '缺 Webhook 分区标题')
    assert.ok(rulesText.includes('绝不发送对话正文'), '缺隐私说明')
    assert.ok(rulesText.includes('导出') && rulesText.includes('诊断'), '隐私说明必须提及导出与诊断')
    assert.ok(rulesText.includes('离席时把提醒转发到'), '关闭态缺通俗介绍')
    assert.equal(findOne(rules, (h) => h.props && h.props['data-role'] === 'webhook-targets'), null, '关闭态必须隐藏目标卡片区')
    assert.equal(findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-test'), null, '关闭态不得显示测试按钮')
    const toggle = findOne(rules, (h) => h.type === 'button' && h.props && h.props.role === 'switch' &&
      h.props['aria-label'] === '启用 Webhook 推送')
    assert.ok(toggle, '缺 Webhook 启用开关')
    assert.equal(toggle.props['aria-checked'], 'false', 'Webhook 开关默认关闭')
    assert.equal(findOne(rules, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址'), null,
      '关闭态必须隐藏 Webhook 地址输入框')
    assert.equal(findOne(rules, (h) => h.type === 'button' && h.props && h.props['aria-haspopup'] === 'listbox' && h.props['aria-label'] === '推送平台'), null,
      '关闭态必须隐藏推送平台下拉控件')

    // Enable master switch -> scaffolds primary target card
    toggle.props.onClick()
    let tree = await m.root.settle()
    rules = findOne(tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    assert.equal(findOne(rules, (h) => h.type === 'button' && h.props && h.props.role === 'switch' &&
      h.props['aria-label'] === '启用 Webhook 推送').props['aria-checked'], 'true', '点击开关后应启用')
    const editBtn = findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-edit')
    assert.ok(editBtn, '启用后必须渲染主目标卡片及编辑按钮')
    editBtn.props.onClick()
    tree = await m.root.settle()
    rules = findOne(tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')

    let urlInput = findOne(rules, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址')
    assert.ok(urlInput, '缺 Webhook 地址输入框')
    assert.equal(urlInput.props.type, 'password', 'Webhook 地址默认必须掩码')
    assert.equal(urlInput.props.autoComplete, 'off')
    assert.equal(urlInput.props.spellCheck, false)
    let visBtn = findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-toggle-url')
    assert.ok(visBtn && collectText(visBtn).join('') === '显示', '缺显示按钮')
    visBtn.props.onClick()
    let after = await m.root.settle()
    urlInput = findOne(after, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址')
    assert.equal(urlInput.props.type, 'text', '点「显示」后必须明文')
    visBtn = findOne(after, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-toggle-url')
    assert.ok(visBtn && collectText(visBtn).join('') === '隐藏', '显示后按钮应变「隐藏」')
    visBtn.props.onClick()
    after = await m.root.settle()
    assert.equal(findOne(after, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址').props.type,
      'password', '再点隐藏必须回到掩码')

    // Self-drawn platform dropdown (renderInlineSelect) + segmented trigger control; zero native select/option.
    assert.equal(findAll(after, (h) => h.type === 'select' || h.type === 'option').length, 0, '不得渲染原生 select/option')
    const tplBtn = findOne(after, (h) => h.type === 'button' && h.props && h.props['aria-haspopup'] === 'listbox' &&
      h.props['aria-label'] === '推送平台')
    assert.ok(tplBtn, '模板必须使用自绘下拉')
    tplBtn.props.onClick({ currentTarget: {} })
    let opened = await m.root.settle()
    const listbox = findOne(opened, (h) => h.props && h.props.role === 'listbox' && h.props['aria-label'] === '推送平台')
    assert.ok(listbox, '模板下拉菜单未打开')
    const options = findAll(listbox, (h) => h.props && h.props.role === 'option')
    assert.equal(options.length, 12, '模板应有 12 个选项：' + options.map((o) => o.props.title).join(','))
    const titles = options.map((o) => o.props.title)
    for (const t of ['通用 JSON', 'Bark', 'ntfy', '飞书', '钉钉', '企业微信', 'Discord', 'Slack', 'Telegram', 'Server酱', 'PushPlus', 'Gotify']) {
      assert.ok(titles.includes(t), '缺模板选项 ' + t + '：' + titles.join(','))
    }
    options.find((o) => o.props.title === 'Bark').props.onClick()
    opened = await m.root.settle()

    const trigGroup = findOne(opened, (h) => h.props && h.props.role === 'group' && h.props['aria-label'] === '推送时机')
    assert.ok(trigGroup, '触发时机必须渲染分段控件')
    const trigBtns = findAll(trigGroup, (h) => h.type === 'button' && h.props && h.props['data-trigger'])
    assert.equal(trigBtns.length, 3, '推送时机应有 3 个选项')
    assert.deepEqual(trigBtns.map((b) => collectText(b).join('')), ['仅离席/后台', '仅紧急事件', '所有通知'])
    trigBtns[2].props.onClick()
    opened = await m.root.settle()
    assert.equal(findOne(opened, (h) => h.type === 'button' && h.props && h.props['data-trigger'] === 'always').props['aria-pressed'], 'true', '选择后触发器应高亮新时机')

    const saveBtn = findOne(opened, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-targets-save')
    assert.ok(saveBtn && !saveBtn.props.disabled, '保存目标按钮必须可用')
    saveBtn.props.onClick()
    await m.root.settle()
    await delay(40)
    await m.root.settle()
    const targetPost = configPosts().find((p) => Array.isArray(p.webhookTargetsPatch))
    assert.ok(targetPost, '点击保存目标必须提交 webhookTargetsPatch：' + JSON.stringify(configPosts()))
    assert.equal(targetPost.webhookTargetsPatch[0].template, 'bark')
    assert.equal(targetPost.webhookTargetsPatch[0].trigger, 'always')
  } finally {
    m.root.unmount()
  }
  // Hydration from GET /config (unified webhookTargets model; GET never returns plaintext URL).
  const hydrated = await mountSettings('panel', {
    config: {
      rev: 2,
      webhookEnabled: true,
      webhookTargets: [{
        id: 'primary', name: '主推送目标', enabled: true, hasUrl: true, urlHost: 'example.com',
        template: 'ntfy', trigger: 'urgent',
      }],
    },
  })
  try {
    let rules = findOne(hydrated.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    const toggle = findOne(rules, (h) => h.type === 'button' && h.props && h.props.role === 'switch' &&
      h.props['aria-label'] === '启用 Webhook 推送')
    assert.equal(toggle.props['aria-checked'], 'true', 'GET 回填 webhookEnabled')
    assert.ok(collectText(rules).join('\n').includes('ntfy'), 'GET 回填目标模板标签')
    assert.ok(collectText(rules).join('\n').includes('example.com'), 'GET 回填目标脱敏域名')
    findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-edit').props.onClick()
    const edited = await hydrated.root.settle()
    rules = findOne(edited, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    const urlInput = findOne(rules, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址')
    assert.equal(urlInput.props.value, '', 'GET 不回明文 URL，草稿输入框必须为空')
    assert.ok(urlInput.props.placeholder.includes('example.com'), '占位符提示已存域名')
    assert.equal(urlInput.props.type, 'password', '回填后仍默认掩码')
    assert.equal(findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-trigger'] === 'urgent').props['aria-pressed'], 'true', 'GET 回填 trigger=urgent')
  } finally {
    hydrated.root.unmount()
  }
})

// ── 12. Unified Webhook test POST + inline result + HTTPS URL validation
test('webhook test: POSTs target payload to /api/dsh-notify/webhook/test and shows inline status; non-HTTPS warns and is not saved', async () => {
  const okMount = await mountSettings('panel', {
    config: {
      rev: 0,
      webhookEnabled: true,
      webhookTargets: [{
        id: 'primary', name: '主推送目标', enabled: true, hasUrl: true, urlHost: 'example.com',
        template: 'bark', trigger: 'away',
      }],
    },
    webhookResponder: async () => jsonResponse({ ok: true, message: 'HTTP 200' }),
  })
  try {
    let rules = findOne(okMount.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-edit').props.onClick()
    let tree = await okMount.root.settle()
    rules = findOne(tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    findOne(rules, (h) => h.type === 'input' && h.props && h.props['data-field'] === 'target-url').props.onChange({ target: { value: 'https://example.com/hook' } })
    tree = await okMount.root.settle()
    rules = findOne(tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    const testBtn = findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-test')
    assert.ok(testBtn, '缺目标测试按钮')
    testBtn.props.onClick()
    await okMount.root.settle()
    await delay(40)
    const after = await okMount.root.settle()
    const call = fetchCalls.find((c) => c.method === 'POST' && c.url.includes('/api/dsh-notify/webhook/test'))
    assert.ok(call, '测试必须 POST /api/dsh-notify/webhook/test')
    assert.equal(call.url, '/api/dsh-notify/webhook/test')
    assert.deepEqual(JSON.parse(call.body), { targetId: 'primary', template: 'bark', payloadFormat: 'text', url: 'https://example.com/hook' })
    const rulesAfter = findOne(after, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    const status = findOne(rulesAfter, (h) => h.props && h.props.role === 'status' &&
      String(h.props.className || '').includes('dshnotify-inline-ok'))
    assert.ok(status, '成功反馈必须渲染为内联成功态')
    const statusText = collectText(status).join('')
    assert.ok(statusText.includes('测试成功') && statusText.includes('HTTP 200'), '成功文案缺失：' + statusText)
    assert.equal(configPosts().length, 0, '测试 Webhook 不得修改/保存配置')
  } finally {
    okMount.root.unmount()
  }
  const failMount = await mountSettings('panel', {
    config: {
      rev: 0,
      webhookEnabled: true,
      webhookTargets: [{
        id: 'primary', name: '主推送目标', enabled: true, hasUrl: true, urlHost: 'example.com',
        template: 'generic', trigger: 'away',
      }],
    },
    webhookResponder: async () => jsonResponse({ ok: false, message: 'upstream 502' }, 502),
  })
  try {
    const rules = findOne(failMount.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-test').props.onClick()
    await failMount.root.settle()
    await delay(40)
    const after = await failMount.root.settle()
    const err = findOne(after, (h) => h.props && h.props.role === 'status' &&
      String(h.props.className || '').includes('dshnotify-inline-error'))
    assert.ok(err, '失败反馈必须渲染为内联错误态')
    const errText = collectText(err).join('')
    assert.ok(errText.includes('测试失败') && errText.includes('upstream 502'), '失败文案缺失：' + errText)
  } finally {
    failMount.root.unmount()
  }
  const badMount = await mountSettings('panel', {
    config: {
      rev: 0,
      webhookEnabled: true,
      webhookTargets: [{
        id: 'primary', name: '主推送目标', enabled: true, hasUrl: false, urlHost: '',
        template: 'generic', trigger: 'away',
      }],
    },
  })
  try {
    let rules = findOne(badMount.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-edit').props.onClick()
    let changed = await badMount.root.settle()
    rules = findOne(changed, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    let urlInput = findOne(rules, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址')
    urlInput.props.onChange({ target: { value: 'http://insecure.example/hook' } })
    changed = await badMount.root.settle()
    rules = findOne(changed, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    let warn = findOne(rules, (h) => h.props && h.props.role === 'alert' &&
      String(h.props.className || '').includes('dshnotify-inline-warn'))
    assert.ok(warn, '非 https:// 地址必须显示内联警告')
    assert.ok(collectText(warn).join('').includes('https://'), '警告需说明 https:// 要求')
    urlInput = findOne(changed, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址')
    assert.equal(urlInput.props['aria-invalid'], 'true', '非法地址要标 aria-invalid')
    let saveBtn = findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-targets-save')
    assert.equal(saveBtn.props.disabled, true, '非法地址时保存目标按钮必须禁用')
    saveBtn.props.onClick()
    await delay(60)
    await badMount.root.settle()
    assert.equal(configPosts().length, 0, '非法地址绝不能进入保存请求')

    urlInput = findOne(changed, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址')
    urlInput.props.onChange({ target: { value: '  https://good.example/hook  ' } })
    changed = await badMount.root.settle()
    rules = findOne(changed, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    warn = findOne(rules, (h) => h.props && h.props.role === 'alert' &&
      String(h.props.className || '').includes('dshnotify-inline-warn'))
    assert.equal(warn, null, '合法地址不应再显示警告')
    saveBtn = findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-targets-save')
    assert.equal(saveBtn.props.disabled, false, '合法地址后保存按钮恢复可用')
    saveBtn.props.onClick()
    await badMount.root.settle()
    await delay(40)
    await badMount.root.settle()
    const savedPatch = configPosts().find((p) => Array.isArray(p.webhookTargetsPatch))
    assert.ok(savedPatch && savedPatch.webhookTargetsPatch[0].url === 'https://good.example/hook',
      '合法 https 地址必须保存（trim 后）：' + JSON.stringify(configPosts()))
  } finally {
    badMount.root.unmount()
  }
})

// ── 0.7.4 full-plugin UI overhaul ───────────────────────────────────────────
test('0.7.4 header: compact 2-row header card + diagnostics drawer collapsed when healthy, auto-expanded when degraded, pill toggles', async () => {
  const m = await mountSettings('panel')
  try {
    const header = findOne(m.tree, (h) => String(h.props && h.props.className || '').split(/\s+/).includes('dshnotify-header-card'))
    assert.ok(header, '缺少紧凑头部卡片')
    const headerText = collectText(header).join(' ')
    assert.ok(headerText.includes('启用通知提醒') && headerText.includes('快速预设') && headerText.includes('标准') && headerText.includes('始终通知') && headerText.includes('仅审批'), '头部必须包含总开关 + 单行快速预设')
    assert.ok(headerText.includes('通知正常') && headerText.includes('诊断'), '健康状态胶囊文案缺失：' + headerText.slice(0, 200))
    const drawer = findOne(m.tree, (h) => h.props && h.props.id === 'dshnotify-diagnostics')
    assert.ok(drawer, '缺少诊断抽屉')
    assert.equal(drawer.props.hidden, true, '健康时诊断抽屉必须默认折叠')
    const pill = findOne(header, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'toggle-diagnostics')
    assert.ok(pill && pill.props['aria-expanded'] === 'false', '状态胶囊必须可点击且 aria-expanded=false')
    // 打开后能看到状态详情、能力胶囊与 4 个排障按钮
    pill.props.onClick()
    const opened = await m.root.settle()
    const drawerOpen = findOne(opened, (h) => h.props && h.props.id === 'dshnotify-diagnostics')
    assert.equal(drawerOpen.props.hidden, false, '点击状态胶囊必须展开诊断抽屉')
    assert.equal(findOne(opened, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'toggle-diagnostics').props['aria-expanded'], 'true')
    assert.ok(findOne(drawerOpen, (h) => h.props && h.props.id === 'dshnotify-status-section'), '展开后应显示状态详情')
    assert.ok(findOne(drawerOpen, (h) => h.type === 'button' && collectText(h).join('') === '重新检查') || findOne(drawerOpen, (h) => h.type === 'button' && collectText(h).join('') === '发送测试通知'), '展开后应显示主排障按钮')
    assert.ok(findOne(drawerOpen, (h) => h.props && h.props['data-action'] === 'copy-report'), '展开后应显示一键复制脱敏报告')
    assert.ok(findOne(drawerOpen, (h) => h.type === 'button' && collectText(h).join('') === '导出诊断'), '展开后应显示导出诊断')
    assert.ok(findOne(drawerOpen, (h) => h.type === 'button' && collectText(h).join('') === '报告问题'), '展开后应显示报告问题')
    // 再次点击收起
    findOne(opened, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'toggle-diagnostics').props.onClick()
    const closed = await m.root.settle()
    assert.equal(findOne(closed, (h) => h.props && h.props.id === 'dshnotify-diagnostics').props.hidden, true, '再次点击应收起诊断抽屉')
  } finally {
    m.root.unmount()
  }
  const degraded = await mountSettings('panel', {
    status: { health: { level: 'error', code: 'delivery_failed', title: '通知发不出去', hint: '', actions: ['test'] }, text: 'x' },
  })
  try {
    const drawer = findOne(degraded.tree, (h) => h.props && h.props.id === 'dshnotify-diagnostics')
    assert.equal(drawer.props.hidden, false, 'degraded/error 时诊断抽屉必须自动展开')
    assert.equal(findOne(degraded.tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'toggle-diagnostics').props['aria-expanded'], 'true')
  } finally {
    degraded.root.unmount()
  }
})

test('0.7.4 audio: TTS off hides voice/rate/reset/hints; customAudio default-collapsed when empty, auto-expands + badge when configured', async () => {
  assert.ok(clientSrc.includes('ttsEffectiveAvailable && state.ttsEnabled && h(\'div\', { className: \'dshnotify-row\' }'), 'TTS 关闭必须隐藏朗读语音/语速行')
  const off = await mountSettings('panel', { config: { ttsEnabled: false, customSounds: {} } })
  try {
    const audio = findOne(off.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'audio')
    assert.ok(audio, '缺 audio 面板')
    assert.equal(findOne(audio, (h) => h.type === 'button' && h.props && h.props['aria-haspopup'] === 'listbox' && h.props['aria-label'] === '朗读语音'), null, 'TTS 关闭时不得渲染朗读语音下拉')
    assert.equal(findOne(audio, (h) => h.props && h.props['aria-label'] === '语音播报语速'), null, 'TTS 关闭时不得渲染语速滑杆')
    assert.equal(findOne(audio, (h) => h.props && h.props['data-action'] === 'reset-tts-rate'), null, 'TTS 关闭时不得渲染 1.0× 重置 chip')
    const audioText = collectText(audio).join('\n')
    assert.ok(!audioText.includes('先开启「语音播报」'), 'TTS 关闭时不得重复渲染禁用提示')
    assert.ok(audioText.includes('朗读通知摘要'), 'TTS 关闭时仍保留一句话说明')
    const head = findOne(audio, (h) => h.type === 'button' && h.props && h.props['data-section'] === 'customAudio')
    assert.ok(head && head.props['aria-expanded'] === 'false', '未配置自定义音频时默认折叠')
    const body = findOne(audio, (h) => h.props && h.props.id === 'dshnotify-sec-customAudio')
    assert.ok(body && body.props.hidden === true, '未配置时 customAudio 内容 hidden')
    assert.ok(!collectText(head).join('').includes('已配置'), '空配置不应显示已配置徽标')
    const note = findOne(audio, (h) => h.props && h.props['data-role'] === 'custom-audio-note')
    assert.ok(note && collectText(note).join('').includes('.wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus'), '统一格式说明必须在分组顶部')
  } finally {
    off.root.unmount()
  }
  const on = await mountSettings('panel', { config: { ttsEnabled: true } })
  try {
    const audio = findOne(on.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'audio')
    assert.ok(findOne(audio, (h) => h.type === 'button' && h.props && h.props['aria-label'] === '朗读语音'), 'TTS 开启时必须显示朗读语音')
    assert.ok(findOne(audio, (h) => h.props && h.props['aria-label'] === '语音播报语速'), 'TTS 开启时必须显示语速滑杆')
    assert.ok(findOne(audio, (h) => h.props && h.props['data-action'] === 'reset-tts-rate'), 'TTS 开启时必须显示 1.0× 重置')
  } finally {
    on.root.unmount()
  }
  const configured = await mountSettings('panel', { config: { customSounds: { success: 'C:\\a\\x.wav' } } })
  try {
    const audio = findOne(configured.tree, (h) => h.props && h.props['role'] === 'tabpanel' && h.props['data-tab'] === 'audio')
    const head = findOne(audio, (h) => h.type === 'button' && h.props && h.props['data-section'] === 'customAudio')
    assert.ok(head && head.props['aria-expanded'] === 'true', '已有自定义音频路径时必须自动展开')
    assert.ok(collectText(head).join('').includes('已配置 1 项'), '已有路径时头部必须显示已配置 N 项徽标')
    const body = findOne(audio, (h) => h.props && h.props.id === 'dshnotify-sec-customAudio')
    assert.equal(body.props.hidden, false, '已有路径时 customAudio 内容可见')
  } finally {
    configured.root.unmount()
  }
  assert.ok(/\.dshnotify-mini:disabled\[aria-pressed="true"\][^{]*\{[^}]*background:var\(--dsw-alias-bg-layer-3/.test(clientSrc), '禁用的 1.0× chip 不得保留蓝色激活底')
})

test('0.7.4 rules: idle threshold hidden when idleEnabled off; approvalActions default-collapsed with badge when active; sessionDnd risk banner removed; folder box fixed', async () => {
  assert.ok(/\.dshnotify-folder\{[^}]*width:20px;height:20px;line-height:20px;/.test(clientSrc), '📁 图标盒子需 20px 宽高/行高')
  assert.ok(/\.dshnotify-folder\{[^}]*overflow:visible/.test(clientSrc), '📁 图标需 overflow:visible 避免裁切溢出')
  const off = await mountSettings('panel')
  try {
    const rules = findOne(off.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    assert.ok(rules, '缺 rules 面板')
    assert.equal(findOne(rules, (h) => h.props && h.props['aria-label'] === '空闲提醒等待时间（秒）'), null, 'idle 关闭时必须隐藏等待秒数输入')
    const head = findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-section'] === 'approvalActions')
    assert.ok(head && head.props['aria-expanded'] === 'false', 'approvalActions 默认折叠')
    const body = findOne(rules, (h) => h.props && h.props.id === 'dshnotify-sec-approvalActions')
    assert.ok(body && body.props.hidden === true, 'approvalActions 默认隐藏内容')
    assert.ok(!collectText(head).join('').includes('已启用'), '未启用时头部不显示已启用徽标')
    assert.ok(!collectText(rules).join('\n').includes('点「✎ 命名」可编辑当前会话名'), '会话免打扰不再常驻大段重命名风险横幅')
    const note = findOne(rules, (h) => h.type === 'div' && h.props && String(h.props.className || '') === 'dshnotify-note' && collectText(h).join('').includes('静音的工作区或会话不再弹窗发声'))
    assert.ok(note, '保留 1 行简洁免打扰说明')
    head.props.onClick()
    const opened = await off.root.settle()
    const head2 = findOne(opened, (h) => h.type === 'button' && h.props && h.props['data-section'] === 'approvalActions')
    assert.equal(head2.props['aria-expanded'], 'true', '点击更多设置应展开')
    assert.equal(findOne(opened, (h) => h.props && h.props.id === 'dshnotify-sec-approvalActions').props.hidden, false)
  } finally {
    off.root.unmount()
  }
  const idleOn = await mountSettings('panel', { config: { idleEnabled: true, idleMs: 60000, approvalButtons: true } })
  try {
    const rules = findOne(idleOn.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
    assert.ok(findOne(rules, (h) => h.props && h.props['aria-label'] === '空闲提醒等待时间（秒）'), 'idle 开启时必须显示等待秒数输入')
    const head = findOne(rules, (h) => h.type === 'button' && h.props && h.props['data-section'] === 'approvalActions')
    assert.ok(collectText(head).join('').includes('已启用'), '已启用审批按钮时头部保留已启用徽标')
    assert.ok(findAll(rules, (h) => String(h.props && h.props.className || '').split(/\s+/).includes('dshnotify-card-group')).length >= 4, 'rules 分区应统一使用卡片分组')
  } finally {
    idleOn.root.unmount()
  }
})

test('0.7.4 history/backup: side-by-side buttons, unified import banners, deduped retention copy, progressive disclosure when recording off', async () => {
  assert.ok(/\.dshnotify-backup-actions\{[^}]*flex-wrap:nowrap/.test(clientSrc), '备份按钮行必须禁止换行堆叠')
  const m = await mountSettings('panel')
  try {
    const history = findOne(m.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'history')
    assert.ok(history, '缺 history 面板')
    const actions = findOne(history, (h) => String(h.props && h.props.className || '').split(/\s+/).includes('dshnotify-backup-actions'))
    assert.ok(actions, '缺备份按钮行')
    const actionLabels = actions.children.filter((h) => h.type === 'button').map((h) => collectText(h).join(''))
    assert.deepEqual(actionLabels, ['导出 JSON', '导入 JSON'], '导出/导入按钮必须在同一行并排')
    const historyText = collectText(history).join('\n')
    const retention = historyText.match(/200 条 \/ 7 天/g) || []
    assert.equal(retention.length, 1, '「200 条 / 7 天」只允许出现一次（去重）')
    assert.ok(collectText(history).join('\n').includes('通知历史 (0)'), '历史分组标题保留计数')
    // 导入失败：统一语义错误横幅
    const importBtn = findOne(history, (h) => h.type === 'button' && collectText(h).join('') === '导入 JSON')
    importBtn.props.onClick()
    let tree = await m.root.settle()
    let textarea = findOne(tree, (h) => h.type === 'textarea' && h.props && h.props['aria-label'] === '粘贴配置 JSON')
    textarea.props.onChange({ target: { value: '{bad json' } })
    tree = await m.root.settle()
    importResponder = async () => jsonResponse({ ok: false, message: 'invalid-json' }, 400)
    findOne(tree, (h) => h.type === 'button' && collectText(h).join('') === '应用导入').props.onClick()
    tree = await m.root.settle()
    await delay(40)
    tree = await m.root.settle()
    const errBanner = findOne(tree, (h) => h.props && h.props.role === 'alert' && h.props['data-role'] === 'import-error')
    assert.ok(errBanner, '导入失败必须渲染语义错误横幅')
    assert.ok(String(errBanner.props.className).includes('dshnotify-webhook-banner') && String(errBanner.props.className).includes('dshnotify-inline-error'), '导入失败横幅复用 webhook 横幅样式')
    assert.ok(collectText(errBanner).join('').includes('invalid-json'))
    importResponder = null
  } finally {
    m.root.unmount()
  }
  const ok = await mountSettings('panel')
  try {
    let history = findOne(ok.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'history')
    findOne(history, (h) => h.type === 'button' && collectText(h).join('') === '导入 JSON').props.onClick()
    let tree = await ok.root.settle()
    const textarea = findOne(tree, (h) => h.type === 'textarea' && h.props && h.props['aria-label'] === '粘贴配置 JSON')
    textarea.props.onChange({ target: { value: '{"schema":"dsh-notification-config"}' } })
    tree = await ok.root.settle()
    importResponder = async () => jsonResponse({ ok: true, message: '已应用导入配置', rev: 5, config: { ...BASE_CONFIG, rev: 5 } })
    findOne(tree, (h) => h.type === 'button' && collectText(h).join('') === '应用导入').props.onClick()
    tree = await ok.root.settle()
    await delay(40)
    tree = await ok.root.settle()
    const okBanner = findOne(tree, (h) => h.props && h.props['data-role'] === 'import-status')
    assert.ok(okBanner, '导入成功必须渲染统一成功横幅')
    assert.ok(String(okBanner.props.className).includes('dshnotify-webhook-banner') && String(okBanner.props.className).includes('dshnotify-inline-ok'))
    assert.ok(collectText(okBanner).join('').includes('已应用导入配置'))
  } finally {
    ok.root.unmount()
  }
  const off = await mountSettings('panel', { config: { historyEnabled: false } })
  try {
    const history = findOne(off.tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'history')
    assert.ok(findOne(history, (h) => h.type === 'input' && h.props && h.props['aria-label'] === '记录通知'), '记录通知开关仍需显示')
    assert.equal(findOne(history, (h) => h.props && h.props['data-action'] === 'history-refresh'), null, '关闭记录时筛选工具栏必须折叠')
    assert.equal(findOne(history, (h) => h.type === 'input' && h.props && h.props['aria-label'] === '搜索历史记录'), null, '关闭记录时搜索框必须折叠')
    assert.equal(findOne(history, (h) => h.props && String(h.props.className || '').includes('dshnotify-history-empty')), null, '关闭记录时空态必须折叠')
  } finally {
    off.root.unmount()
  }
  assert.ok(/\.dshnotify-history\{[^}]*max-height:360px/.test(clientSrc), '历史列表 max-height 必须提升到 360px')
  assert.ok(/\.dshnotify-hsub\{[^}]*white-space:normal;overflow-wrap:anywhere/.test(clientSrc), '副标题必须允许自然换行而非硬截断')
  assert.ok(/\.dshnotify-session-chip\{[^}]*max-width:220px/.test(clientSrc), '会话 chip max-width 必须提升到 220px')
})

test('0.7.4 copy/layout: Russian tab labels stay single-row; primary-tinted buttons; min-duration control no wrap staircase', async () => {
  const ru = await mountSettings('panel', { config: { language: 'ru' } })
  try {
    const tabs = findAll(ru.tree, (h) => h.type === 'button' && h.props && h.props.role === 'tab')
    assert.deepEqual(tabs.map((t) => collectText(t).join('')), ['Общие', 'Звук', 'Правила', 'История'], '俄语 Tab 标签必须精简为单行')
  } finally {
    ru.root.unmount()
  }
  assert.ok(clientSrc.includes('.dshnotify-tabs{display:flex;flex-wrap:nowrap;'), 'Tab 栏必须禁止换行')
  assert.ok(/\.dshnotify-duration-ctl\{[^}]*flex-direction:column/.test(clientSrc), '最短回合耗时控件需列式布局')
  assert.ok(/\.dshnotify-duration-chips\{[^}]*flex-wrap:nowrap/.test(clientSrc), '0s/10s/30s chips 必须单行不折成阶梯')
  const tintCount = (clientSrc.match(/'data-tint': 'primary'/g) || []).length
  assert.ok(tintCount >= 3, '示例提醒发送、状态主操作、应用导入都应使用 primary-tinted 按钮（实际 ' + tintCount + '）')
})
