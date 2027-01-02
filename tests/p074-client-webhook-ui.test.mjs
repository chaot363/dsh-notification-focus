// origin: w3-client-ui-docs/deepseek-v4.1-flash | 2026-12-27T00:00:00+08:00 | 0.7.4 client Webhook UI: payload format, quiet-hours policy, event-kind filter, 6-lang parity, save & test payload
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

// ── 最小浏览器桩（沿用 p072-client-ui.test.mjs 的 fake React + fake DOM 手法）──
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
  __ModuleLoader__: { load(captured) { globalThis.__p074WebhookUiSpec = captured } },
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
  webhookEnabled: true, webhookUrl: 'https://example.com/hook', webhookTemplate: 'generic', webhookTrigger: 'away',
  webhookSecret: '', webhookPayloadFormat: 'text', webhookQuietPolicy: 'follow-local', webhookKinds: [],
}
const DEFAULT_STATUS = {
  platform: 'win32', channel: 'winrt',
  health: { level: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常',
}

let fetchCalls = []
let configVar = { ...BASE_CONFIG }
let importConfigVar = null
let statusVar = { ...DEFAULT_STATUS }
let historyVar = []
let webhookResponder = null

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url)
  const method = (opts && opts.method) || 'GET'
  const body = opts && opts.body
  fetchCalls.push({ url: u, method, body })
  if (u.includes('/webhook/test')) {
    if (webhookResponder) return webhookResponder(u, opts)
    return jsonResponse({ ok: true, message: 'HTTP 200' })
  }
  if (u.includes('/config/import')) {
    if (importConfigVar) return jsonResponse({ ok: true, config: { ...importConfigVar }, message: '配置已导入' })
    return jsonResponse({ ok: true })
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
  if (u.includes('/history')) return jsonResponse({ items: historyVar })
  if (u.includes('/snooze')) return jsonResponse({ snoozeUntil: 0 })
  return jsonResponse({ ok: true })
}

await import(pathToFileURL(CLIENT_PATH).href)
const spec = globalThis.__p074WebhookUiSpec
assert.ok(spec && typeof spec.factory === 'function', 'client.js 必须通过 window.__ModuleLoader__.load 注册')

// ── 最小 React（useState/useRef/useEffect），行为同 p072-client-ui.test.mjs ──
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
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
const configPosts = () => fetchCalls
  .filter((c) => c.method === 'POST' && c.url.includes('/config') && !c.url.includes('/config/import') && c.body)
  .map((c) => { try { return JSON.parse(c.body) } catch { return null } })
  .filter((p) => p && !('languageEffective' in p && Object.keys(p).length === 1))
const isClass = (h, name) => String((h.props && h.props.className) || '').split(/\s+/).includes(name)

async function mountSettings(which = 'panel', opts = {}) {
  configVar = { ...BASE_CONFIG, ...(opts.config || {}) }
  statusVar = { ...DEFAULT_STATUS, ...(opts.status || {}) }
  historyVar = Array.isArray(opts.history) ? opts.history.slice() : []
  importConfigVar = opts.importConfig || null
  webhookResponder = opts.webhookResponder || null
  fetchCalls = []
  window.sessionStorage.removeItem('dsh-notification.active-tab')
  const root = createRoot(which === 'bundle' ? bundle : panel, {})
  const tree = await root.settle()
  return { root, tree, text: collectText(tree).join('\n') }
}

// ── 0. Pure helper extraction ───────────────────────────────────────────────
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
function extractConstArray(src, name) {
  const re = new RegExp('const\\s+' + name + '\\s*=\\s*\\[[^\\]]*\\]')
  const m = re.exec(src)
  assert.ok(m, 'const array not found: ' + name)
  return m[0]
}

const pure = new Function(
  extractConstArray(clientSrc, 'WEBHOOK_PAYLOAD_FORMAT_OPTIONS') + '\n' +
  extractConstArray(clientSrc, 'WEBHOOK_QUIET_POLICY_OPTIONS') + '\n' +
  extractConstArray(clientSrc, 'WEBHOOK_EVENT_KIND_OPTIONS') + '\n' +
  extractFn(clientSrc, 'normalizeWebhookPayloadFormat') + '\n' +
  extractFn(clientSrc, 'normalizeWebhookQuietPolicy') + '\n' +
  extractFn(clientSrc, 'normalizeWebhookKinds') + '\n' +
  'return { normalizeWebhookPayloadFormat, normalizeWebhookQuietPolicy, normalizeWebhookKinds };',
)()

test('normalizers: payload format / quiet policy / kinds fail-open, dedupe and keep canonical order', () => {
  const { normalizeWebhookPayloadFormat, normalizeWebhookQuietPolicy, normalizeWebhookKinds } = pure
  for (const v of ['text', 'card']) assert.equal(normalizeWebhookPayloadFormat(v), v)
  for (const v of [undefined, null, '', 'rich', 'CARD', 42, {}, []]) {
    assert.equal(normalizeWebhookPayloadFormat(v), 'text', 'payload format invalid -> text: ' + String(v))
  }
  for (const v of ['follow-local', 'allow-urgent', 'allow-all', 'block-all']) {
    assert.equal(normalizeWebhookQuietPolicy(v), v)
  }
  for (const v of [undefined, null, '', 'block', 'allow-ALL', 1, {}, []]) {
    assert.equal(normalizeWebhookQuietPolicy(v), 'follow-local', 'quiet policy invalid -> follow-local: ' + String(v))
  }
  for (const v of [undefined, null, '', 'approval', 7, {}, { 0: 'success' }]) {
    assert.deepEqual(normalizeWebhookKinds(v), [], 'non-array kinds -> []: ' + String(v))
  }
  assert.deepEqual(normalizeWebhookKinds([]), [])
  assert.deepEqual(normalizeWebhookKinds(['idle', 'success', 'success']), ['success', 'idle'], '去重并按规范顺序')
  assert.deepEqual(normalizeWebhookKinds(['error', 'bogus', 'approval', 'needs-input']), ['approval', 'needs-input', 'error'])
  assert.deepEqual(normalizeWebhookKinds(['idle', 'error', 'needs-input', 'approval', 'success']),
    ['success', 'approval', 'needs-input', 'error', 'idle'])
})

// ── 1. 6-language i18n parity for all new keys ──────────────────────────────
const NEW_KEYS = [
  'ui.webhook.payloadFormatTitle', 'ui.webhook.payloadFormatDesc',
  'ui.webhook.payloadFormat.text', 'ui.webhook.payloadFormat.card',
  'ui.webhook.quietPolicyTitle', 'ui.webhook.quietPolicyDesc',
  'ui.webhook.quietPolicy.followLocal', 'ui.webhook.quietPolicy.allowUrgent',
  'ui.webhook.quietPolicy.allowAll', 'ui.webhook.quietPolicy.blockAll',
  'ui.webhook.kindsTitle', 'ui.webhook.kindsDesc',
]
const UX_KEYS = [
  'ui.webhook.intro', 'ui.webhook.privacyShort',
  'ui.webhook.group.destination', 'ui.webhook.group.triggers', 'ui.webhook.group.advanced',
  'ui.webhook.tpl.generic', 'ui.webhook.tpl.bark', 'ui.webhook.tpl.ntfy', 'ui.webhook.tpl.feishu',
  'ui.webhook.tpl.dingtalk', 'ui.webhook.tpl.wecom', 'ui.webhook.tpl.discord', 'ui.webhook.tpl.slack',
  'ui.webhook.hint.generic', 'ui.webhook.hint.bark', 'ui.webhook.hint.ntfy', 'ui.webhook.hint.feishu',
  'ui.webhook.hint.dingtalk', 'ui.webhook.hint.wecom', 'ui.webhook.hint.discord', 'ui.webhook.hint.slack',
  'ui.webhook.urlPlaceholder', 'ui.webhook.urlPlaceholder.bark', 'ui.webhook.testNeedUrl',
  'ui.webhook.err.sign', 'ui.webhook.err.security', 'ui.webhook.err.auth', 'ui.webhook.err.notFound',
  'ui.webhook.err.rateLimit', 'ui.webhook.err.server', 'ui.webhook.err.timeout', 'ui.webhook.err.network',
  'ui.webhook.err.fallback',
  'ui.webhook.tokenTip.title', 'ui.webhook.tokenTip.body', 'ui.webhook.tokenTip.type',
  'ui.webhook.tokenTip.session', 'ui.webhook.tokenTip.timestamp', 'ui.webhook.tokenTip.host', 'ui.webhook.tokenTip.event',
  'ui.webhook.triggerDesc', 'ui.webhook.trigger.away', 'ui.webhook.trigger.urgent', 'ui.webhook.trigger.always',
  'ui.webhook.secretTitle', 'ui.webhook.secretDesc', 'ui.webhook.secretPlaceholder', 'ui.webhook.secretAria',
  'ui.webhook.customTplTitle', 'ui.webhook.testFailed',
  'ui.field.webhookSecret',
]
const i18nBegin = clientSrc.indexOf('// === I18N STRINGS BEGIN ===')
const i18nEnd = clientSrc.indexOf('// === I18N STRINGS END ===')
assert.ok(i18nBegin >= 0 && i18nEnd > i18nBegin, 'client.js 缺少 I18N STRINGS 标记块')
const STRINGS_UI = new Function(clientSrc.slice(i18nBegin + '// === I18N STRINGS BEGIN ==='.length, i18nEnd) + '\nreturn STRINGS_UI;')()
const placeholders = (v) => [...new Set([...String(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()

test('i18n: Webhook UX keys exist with exact 6-locale key symmetry, concise labels and plain-language copy', () => {
  const enKeys = Object.keys(STRINGS_UI.en).sort()
  for (const loc of LOCALES) {
    assert.ok(STRINGS_UI[loc], '缺语言包 ' + loc)
    assert.deepEqual(Object.keys(STRINGS_UI[loc]).sort(), enKeys, loc + ' 键集必须与 en 全等')
    for (const key of NEW_KEYS.concat(UX_KEYS)) {
      const v = STRINGS_UI[loc][key]
      assert.equal(typeof v, 'string', loc + ' 缺键 ' + key)
      assert.ok(v.trim().length > 0, loc + ' ' + key + ' 不得为空')
      assert.deepEqual(placeholders(v), placeholders(STRINGS_UI.en[key]), loc + ' ' + key + ' 占位符须与 en 一致')
    }
    // 消息样式说明只声明脱敏元数据，不再重复英文平台清单
    const hint = STRINGS_UI[loc]['ui.webhook.payloadFormatDesc']
    assert.ok(/metadata|脱敏元数据|去識別化中繼資料|メタデータ|метаданные|메타데이터/i.test(hint),
      loc + ' payloadFormatDesc 必须声明 metadata-only：' + hint)
    assert.equal(/Feishu|DingTalk|WeCom|Discord|Slack/.test(hint), false,
      loc + ' payloadFormatDesc 不得再罗列平台清单：' + hint)
    // 中文/日文正文不出现 HMAC-SHA256 术语
    if (loc === 'zh' || loc === 'ja') {
      for (const key of ['ui.webhook.secretTitle', 'ui.webhook.secretDesc', 'ui.webhook.secretPlaceholder']) {
        assert.equal(/HMAC/i.test(STRINGS_UI[loc][key]), false, loc + ' ' + key + ' 不得暴露 HMAC 术语')
      }
    }
  }
  for (const key of NEW_KEYS) assert.ok(key.startsWith('ui.webhook.'), '新键必须以 ui.webhook. 前缀：' + key)
  assert.equal(NEW_KEYS.length, 12)
  // 中文精简文案 + 本地化平台名
  assert.equal(STRINGS_UI.zh['ui.webhook.payloadFormatTitle'], '消息样式')
  assert.equal(STRINGS_UI.zh['ui.webhook.tpl.generic'], '通用 JSON')
  assert.equal(STRINGS_UI.zh['ui.webhook.tpl.feishu'], '飞书')
  assert.equal(STRINGS_UI.zh['ui.webhook.tpl.dingtalk'], '钉钉')
  assert.equal(STRINGS_UI.zh['ui.webhook.tpl.wecom'], '企业微信')
  assert.equal(STRINGS_UI.zh['ui.webhook.customTplTitle'], '自定义 JSON 模板')
  assert.ok(STRINGS_UI.zh['ui.webhook.intro'].includes('离席时把提醒转发到'))
  assert.ok(STRINGS_UI.zh['ui.webhook.privacyShort'].includes('导出') &&
    STRINGS_UI.zh['ui.webhook.privacyShort'].includes('诊断'))
  assert.ok(STRINGS_UI.zh['ui.webhook.secretTitle'].includes('安全校验密钥'))
  assert.equal(STRINGS_UI.zh['ui.webhook.secretPlaceholder'], '留空表示不启用签名校验')
  assert.deepEqual([
    STRINGS_UI.zh['ui.webhook.trigger.away'],
    STRINGS_UI.zh['ui.webhook.trigger.urgent'],
    STRINGS_UI.zh['ui.webhook.trigger.always'],
  ], ['仅离席/后台', '仅紧急事件', '所有通知'])
  assert.deepEqual([
    STRINGS_UI.zh['ui.webhook.quietPolicy.followLocal'],
    STRINGS_UI.zh['ui.webhook.quietPolicy.allowUrgent'],
    STRINGS_UI.zh['ui.webhook.quietPolicy.allowAll'],
    STRINGS_UI.zh['ui.webhook.quietPolicy.blockAll'],
  ], ['跟随本地静音', '仅紧急事件', '始终推送', '静音时不推送'])
  assert.equal(STRINGS_UI.zh['ui.webhook.err.sign'],
    '签名校验未通过：请核对「安全校验密钥」是否与机器人设置一致')
  assert.ok(STRINGS_UI.zh['ui.webhook.err.security'].includes('触发机器人安全拦截'))
  assert.ok(STRINGS_UI.zh['ui.webhook.err.auth'].includes('鉴权失败'))
  assert.ok(STRINGS_UI.zh['ui.webhook.err.notFound'].includes('地址不存在'))
  assert.ok(STRINGS_UI.zh['ui.webhook.err.rateLimit'].includes('发送过于频繁'))
  assert.ok(STRINGS_UI.zh['ui.webhook.err.timeout'].includes('请求超时'))
  assert.ok(STRINGS_UI.ja['ui.webhook.tpl.feishu'].includes('飛書'))
  assert.ok(STRINGS_UI.ko['ui.webhook.tpl.feishu'].includes('페이슈'))
})

test('wiring: FIELD_LABELS maps the 3 new fields to ui.field.webhook and configFields includes them', () => {
  function extractObjectBlock(src, marker) {
    const start = src.indexOf(marker)
    assert.ok(start >= 0, 'missing marker: ' + marker)
    const brace = src.indexOf('{', start + marker.length - 1)
    let depth = 0
    for (let i = brace; i < src.length; i++) {
      const c = src[i]
      if (c === "'" || c === '"') {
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
  const labelsSrc = extractObjectBlock(clientSrc, 'const FIELD_LABELS = ')
  const requested = []
  const labelObj = new Function('tUi', 'return ' + labelsSrc)((key) => {
    requested.push(key)
    return STRINGS_UI.zh[key] || ('__MISSING__' + key)
  })
  for (const field of ['webhookPayloadFormat', 'webhookQuietPolicy', 'webhookKinds']) {
    assert.ok(Object.prototype.hasOwnProperty.call(labelObj, field), 'FIELD_LABELS missing ' + field)
    requested.length = 0
    const value = labelObj[field]
    assert.deepEqual(requested, ['ui.field.webhook'], field + ' must use ui.field.webhook')
    assert.equal(value, STRINGS_UI.zh['ui.field.webhook'])
  }
  const cfgBlock = extractObjectBlock(clientSrc, 'const configFields = (s) => ')
  for (const field of ['webhookPayloadFormat', 'webhookQuietPolicy', 'webhookKinds']) {
    assert.ok(new RegExp('\\b' + field + '\\s*:').test(cfgBlock), 'configFields missing ' + field)
  }
})

// ── 2. Rendered controls ─────────────────────────────────────────────────────
const listboxByLabel = (tree, label) => findOne(tree, (h) => h.type === 'button' && h.props &&
  h.props['aria-haspopup'] === 'listbox' && h.props['aria-label'] === label)
const triggerLabel = (btn) => collectText(btn).join('').replace(/▾$/, '')
const optionLabel = (opt) => collectText(opt).join('')
const findOptionByTitle = (tree, title) => findOne(tree, (h) => h.type === 'button' && h.props &&
  h.props.role === 'option' && h.props.title === title)
const kindsContainer = (tree) => findOne(tree, (h) => h.props && h.props.role === 'group' && h.props['aria-label'] === '按事件类型筛选')
const kindChips = (tree) => {
  const box = kindsContainer(tree)
  assert.ok(box, '缺按事件类型筛选容器')
  return findAll(box, (h) => h.type === 'button' && h.props && h.props['data-kind'])
}
const chipByKind = (tree, kind) => kindChips(tree).find((c) => c.props['data-kind'] === kind)
const actionBtn = (tree, action) => findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === action)
const formatBtn = (tree, fmt) => findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-format'] === fmt)
const quietPolicyBtn = (tree, qp) => findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-quiet-policy'] === qp)
const makeTarget = (extra = {}) => ({
  id: 'primary', name: '主推送目标', enabled: true, template: 'feishu', trigger: 'away',
  hasUrl: true, urlHost: 'example.com', payloadFormat: 'text', quietPolicy: 'follow-local', kinds: [],
  ...extra,
})
async function openPrimaryMoreRules(m) {
  let tree = await m.root.settle()
  const editBtn = actionBtn(tree, 'webhook-target-edit')
  assert.ok(editBtn, '缺目标编辑按钮')
  editBtn.props.onClick()
  tree = await m.root.settle()
  const moreBtn = actionBtn(tree, 'webhook-target-more-rules')
  assert.ok(moreBtn, '缺更多规则按钮')
  moreBtn.props.onClick()
  return m.root.settle()
}

test('UI: unified target card with platform custom dropdown, payload format + quiet-hours policy chips and 5 kind toggle chips; zero native select', async () => {
  const m = await mountSettings('panel', { config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: 'feishu' })] } })
  try {
    let tree = await openPrimaryMoreRules(m)
    const fullText = collectText(tree).join('\n')
    assert.equal(findAll(tree, (h) => h.type === 'select' || h.type === 'option').length, 0,
      '不得渲染原生 select/option')
    assert.ok(fullText.includes('消息样式'), '缺 message format 标题')
    assert.ok(!fullText.includes('载荷格式'), '旧「载荷格式」标题必须改名')
    assert.ok(fullText.includes('静音时段策略'), '缺 quiet-hours policy 标题')
    assert.ok(fullText.includes('按事件类型筛选'), '缺 event-kind filter 标题')
    assert.ok(fullText.includes('纯文本') || fullText.includes('Plain Text'), '缺默认 payload format 值')
    assert.ok(findOne(tree, (h) => h.props && h.props['data-group'] === 'targets' && h.props['data-role'] === 'webhook-targets'), '缺统一目标列表容器')

    // 平台下拉为自绘下拉（无原生 <select>）
    const tplBtn = listboxByLabel(tree, '推送平台')
    assert.ok(tplBtn, '缺推送平台自绘下拉')
    assert.equal(tplBtn.props['aria-expanded'], 'false')

    // 消息样式分段按钮：text / card
    assert.ok(formatBtn(tree, 'text') && formatBtn(tree, 'card'), '缺消息样式按钮')
    assert.equal(formatBtn(tree, 'text').props['aria-pressed'], 'true', '默认消息样式必须是纯文本')
    assert.equal(formatBtn(tree, 'card').props['aria-pressed'], 'false')
    formatBtn(tree, 'card').props.onClick()
    tree = await m.root.settle()
    assert.equal(formatBtn(tree, 'card').props['aria-pressed'], 'true', '选择后富卡片应高亮')
    assert.equal(formatBtn(tree, 'text').props['aria-pressed'], 'false')

    // 静音策略选项：4 种
    const expectedPolicies = [
      ['follow-local', '跟随本地静音'],
      ['allow-urgent', '仅紧急事件'],
      ['allow-all', '始终推送'],
      ['block-all', '静音时不推送'],
    ]
    for (const [val, label] of expectedPolicies) {
      const btn = quietPolicyBtn(tree, val)
      assert.ok(btn && collectText(btn).join('') === label, '缺静音策略选项：' + label)
    }
    assert.equal(quietPolicyBtn(tree, 'follow-local').props['aria-pressed'], 'true', '默认静音策略必须跟随本地静音')
    quietPolicyBtn(tree, 'allow-urgent').props.onClick()
    tree = await m.root.settle()
    assert.equal(quietPolicyBtn(tree, 'allow-urgent').props['aria-pressed'], 'true')

    // 事件类型 chips：5 个，默认全部 aria-pressed=false，可切换
    const box = kindsContainer(tree)
    assert.equal(box.props.role, 'group')
    assert.equal(box.props['aria-label'], '按事件类型筛选')
    const kinds = kindChips(tree)
    assert.deepEqual(kinds.map((c) => c.props['data-kind']), ['success', 'approval', 'needs-input', 'error', 'idle'])
    assert.deepEqual(kinds.map((c) => collectText(c).join('')), ['任务完成', '需要批准', '等你回答', '出错', '空闲'])
    assert.ok(kinds.every((c) => c.props['aria-pressed'] === 'false'), '默认全部未选中')
    assert.ok(kinds.every((c) => isClass(c, 'dshnotify-mini')), 'chips 复用 dshnotify-mini 样式')

    chipByKind(tree, 'approval').props.onClick()
    tree = await m.root.settle()
    chipByKind(tree, 'idle').props.onClick()
    tree = await m.root.settle()
    assert.equal(chipByKind(tree, 'approval').props['aria-pressed'], 'true')
    assert.equal(chipByKind(tree, 'idle').props['aria-pressed'], 'true')
    assert.equal(chipByKind(tree, 'success').props['aria-pressed'], 'false')
    chipByKind(tree, 'approval').props.onClick()
    tree = await m.root.settle()
    assert.equal(chipByKind(tree, 'approval').props['aria-pressed'], 'false', '再次点击应取消选择')
    assert.equal(chipByKind(tree, 'idle').props['aria-pressed'], 'true')

    assert.equal(findAll(tree, (h) => h.type === 'select' || h.type === 'option').length, 0, '渲染后仍不得出现原生 select')
    assert.equal(/<\s*select\b/.test(clientSrc), false, 'client.js 源码不得含原生 <select>')
  } finally {
    m.root.unmount()
  }
})

// ── 3. GET config load / import refresh / save diff ──────────────────────────
test('config load: non-default target values populate controls and baseline without spurious autosave', async () => {
  const m = await mountSettings('panel', {
    config: {
      webhookEnabled: true,
      webhookTargets: [makeTarget({
        template: 'feishu', payloadFormat: 'card', quietPolicy: 'block-all',
        kinds: ['error', 'success', 'bogus', 'success'],
      })],
    },
  })
  try {
    const tree = await openPrimaryMoreRules(m)
    assert.equal(formatBtn(tree, 'card').props['aria-pressed'], 'true')
    assert.equal(quietPolicyBtn(tree, 'block-all').props['aria-pressed'], 'true')
    assert.equal(chipByKind(tree, 'success').props['aria-pressed'], 'true')
    assert.equal(chipByKind(tree, 'error').props['aria-pressed'], 'true')
    assert.equal(chipByKind(tree, 'approval').props['aria-pressed'], 'false')
    assert.equal(chipByKind(tree, 'idle').props['aria-pressed'], 'false')
    await delay(650)
    await m.root.settle()
    assert.equal(configPosts().length, 0, '加载后的规范化基线与宿主一致时不得自动保存：' + JSON.stringify(configPosts()))
  } finally {
    m.root.unmount()
  }
})

test('save(): changing the 3 target fields POSTs normalized values in webhookTargetsPatch', async () => {
  const m = await mountSettings('panel', { config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: 'feishu' })] } })
  try {
    let tree = await openPrimaryMoreRules(m)
    formatBtn(tree, 'card').props.onClick()
    tree = await m.root.settle()
    quietPolicyBtn(tree, 'allow-urgent').props.onClick()
    tree = await m.root.settle()
    chipByKind(tree, 'approval').props.onClick()
    tree = await m.root.settle()
    chipByKind(tree, 'idle').props.onClick()
    tree = await m.root.settle()
    actionBtn(tree, 'webhook-targets-save').props.onClick()
    await m.root.settle()
    await delay(40)
    tree = await m.root.settle()
    const posts = configPosts().filter((p) => 'webhookTargetsPatch' in p)
    assert.ok(posts.length >= 1, '改动并保存后必须 POST /config webhookTargetsPatch')
    const post = posts[posts.length - 1]
    assert.equal(typeof post.baseRev, 'number', '保存体必须带 baseRev')
    assert.equal(post.webhookTargetsPatch.length, 1)
    assert.equal(post.webhookTargetsPatch[0].payloadFormat, 'card')
    assert.equal(post.webhookTargetsPatch[0].quietPolicy, 'allow-urgent')
    assert.deepEqual(post.webhookTargetsPatch[0].kinds, ['approval', 'idle'])
  } finally {
    m.root.unmount()
  }
})

test('config import refresh: imported webhook format / quiet policy / kinds update baseline and scaffolded target', async () => {
  const m = await mountSettings('panel', {
    config: { webhookEnabled: false, webhookTargets: [] },
    importConfig: {
      ...BASE_CONFIG, rev: 7,
      webhookEnabled: false, webhookTargets: [],
      webhookTemplate: 'feishu',
      webhookPayloadFormat: 'card', webhookQuietPolicy: 'allow-all',
      webhookKinds: ['idle', 'approval'],
    },
  })
  try {
    let tree = await m.root.settle()
    const importToggle = findOne(tree, (h) => h.type === 'button' && collectText(h).join('') === '导入 JSON')
    assert.ok(importToggle, '缺导入 JSON 按钮')
    importToggle.props.onClick()
    tree = await m.root.settle()
    const textarea = findOne(tree, (h) => h.type === 'textarea' && isClass(h, 'dshnotify-import-textarea'))
    assert.ok(textarea, '缺导入文本框')
    textarea.props.onChange({ target: { value: '{"webhookPayloadFormat":"card"}' } })
    tree = await m.root.settle()
    const applyBtn = findOne(tree, (h) => h.type === 'button' && collectText(h).join('') === '应用导入')
    assert.ok(applyBtn, '缺应用导入按钮')
    applyBtn.props.onClick()
    await m.root.settle()
    await delay(60)
    tree = await m.root.settle()
    await delay(650)
    tree = await m.root.settle()
    assert.equal(configPosts().length, 0, '导入刷新的基线不得立即回写宿主：' + JSON.stringify(configPosts()))

    // Enabling master toggle scaffolds primary target from the imported defaults
    findOne(tree, (h) => h.type === 'button' && h.props && h.props.role === 'switch' && h.props['aria-label'] === '启用 Webhook 推送').props.onClick()
    tree = await openPrimaryMoreRules(m)
    assert.equal(formatBtn(tree, 'card').props['aria-pressed'], 'true')
    assert.equal(quietPolicyBtn(tree, 'allow-all').props['aria-pressed'], 'true')
    assert.equal(chipByKind(tree, 'approval').props['aria-pressed'], 'true')
    assert.equal(chipByKind(tree, 'idle').props['aria-pressed'], 'true')
    assert.equal(chipByKind(tree, 'success').props['aria-pressed'], 'false')
  } finally {
    m.root.unmount()
  }
})

// ── 4. /webhook/test passes payloadFormat ────────────────────────────────────
test('Test webhook: POST body carries payloadFormat from target state (default text and selected card)', async () => {
  // 默认 text（generic）
  let m = await mountSettings('panel', { config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: 'generic', payloadFormat: 'text' })] } })
  try {
    const tree = await m.root.settle()
    const btn = actionBtn(tree, 'webhook-target-test')
    assert.ok(btn, '缺测试目标按钮')
    btn.props.onClick()
    await m.root.settle()
    await delay(40)
    await m.root.settle()
    const call = fetchCalls.find((c) => c.method === 'POST' && c.url.includes('/api/dsh-notify/webhook/test'))
    assert.ok(call, '必须 POST /api/dsh-notify/webhook/test')
    const body = JSON.parse(call.body)
    assert.equal(body.targetId, 'primary')
    assert.equal(body.template, 'generic')
    assert.equal('secret' in body, false, '非加签模板不得发送 secret')
    assert.equal(body.payloadFormat, 'text', '默认必须发送 payloadFormat=text')
  } finally {
    m.root.unmount()
  }

  // 选择支持富卡片的平台（如 feishu）+ card 后发送 card
  m = await mountSettings('panel', { config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: 'feishu', payloadFormat: 'card', hasSecret: true })] } })
  try {
    const tree = await m.root.settle()
    const btn = actionBtn(tree, 'webhook-target-test')
    btn.props.onClick()
    await m.root.settle()
    await delay(40)
    await m.root.settle()
    const call = fetchCalls.find((c) => c.method === 'POST' && c.url.includes('/api/dsh-notify/webhook/test'))
    assert.ok(call, '必须 POST /api/dsh-notify/webhook/test')
    const body = JSON.parse(call.body)
    assert.equal(body.payloadFormat, 'card', '富卡片状态必须发送 payloadFormat=card')
    assert.equal(body.targetId, 'primary')
    assert.equal(body.template, 'feishu')
    assert.equal('secret' in body, false, '未修改密钥时不发送 secret，由宿主复用已存密钥')
  } finally {
    m.root.unmount()
  }
})

// ── 5. Round-06B & Unified Target-First redesign: progressive disclosure, conditional fields, error mapping ──
function flattenHosts(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) flattenHosts(child, out); return out }
  if (!node.host) return out
  out.push(node)
  for (const child of node.children) flattenHosts(child, out)
  return out
}
const rulesPanelOf = (tree) => findOne(tree, (h) => h.props && h.props.role === 'tabpanel' && h.props['data-tab'] === 'rules')
const testButtonOf = (tree) => actionBtn(tree, 'webhook-target-test')

test('progressive disclosure: disabled state shows only intro + switch + privacy note; enabling scaffolds target card', async () => {
  const m = await mountSettings('panel', { config: { webhookEnabled: false, webhookTargets: [] } })
  try {
    let tree = await m.root.settle()
    let rules = rulesPanelOf(tree)
    const offText = collectText(rules).join('\n')
    assert.ok(offText.includes('离席时把提醒转发到'), '关闭态缺通俗价值介绍')
    assert.ok(offText.includes('绝不发送对话正文') && offText.includes('导出') && offText.includes('诊断'),
      '关闭态缺 1 行隐私说明')
    assert.ok(findOne(rules, (h) => h.type === 'button' && h.props && h.props.role === 'switch' &&
      h.props['aria-label'] === '启用 Webhook 推送'), '关闭态缺启用开关')
    assert.equal(findOne(rules, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址'), null,
      '关闭态必须隐藏 URL 输入')
    assert.equal(findOne(rules, (h) => h.type === 'button' && h.props && h.props['aria-haspopup'] === 'listbox'), null,
      '关闭态必须隐藏全部下拉')
    assert.equal(testButtonOf(rules), null, '关闭态必须隐藏测试按钮')
    assert.equal(findOne(rules, (h) => h.props && h.props['data-role'] === 'webhook-targets'), null, '关闭态不得渲染目标列表')
    assert.equal(findOne(rules, (h) => h.props && h.props['data-role'] === 'webhook-telemetry'), null, '关闭态不得渲染遥测条')

    findOne(rules, (h) => h.type === 'button' && h.props && h.props.role === 'switch' &&
      h.props['aria-label'] === '启用 Webhook 推送').props.onClick()
    tree = await m.root.settle()
    rules = rulesPanelOf(tree)
    assert.ok(findOne(rules, (h) => h.props && h.props['data-role'] === 'webhook-targets'), '启用后显示统一目标列表')
    assert.ok(testButtonOf(rules), '启用后显示目标测试按钮')
    actionBtn(rules, 'webhook-target-edit').props.onClick()
    tree = await m.root.settle()
    rules = rulesPanelOf(tree)
    assert.ok(findOne(rules, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址'), '展开编辑后显示 URL 输入')
    assert.ok(actionBtn(rules, 'webhook-target-more-rules'), '展开编辑后显示更多规则按钮')
    const onText = collectText(rules).join('\n')
    assert.equal(onText.includes('配置备份'), false, 'Webhook 区域术语统一用「配置导出」，不得出现「配置备份」')
  } finally {
    m.root.unmount()
  }
})

test('conditional visibility: message format only on supported platforms; secret only for feishu/dingtalk; dynamic placeholder + localized names', async () => {
  for (const tpl of ['feishu', 'dingtalk', 'wecom', 'discord', 'slack']) {
    const m = await mountSettings('panel', { config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: tpl })] } })
    try {
      const tree = await openPrimaryMoreRules(m)
      assert.ok(formatBtn(tree, 'text') && formatBtn(tree, 'card'), tpl + ': 应显示「消息样式」按钮')
      const secret = findOne(tree, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 安全校验密钥')
      assert.equal(Boolean(secret), tpl === 'feishu' || tpl === 'dingtalk', tpl + ': 安全校验密钥仅 feishu/dingtalk 显示')
    } finally {
      m.root.unmount()
    }
  }
  for (const tpl of ['bark', 'ntfy', 'generic']) {
    const m = await mountSettings('panel', { config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: tpl })] } })
    try {
      const tree = await openPrimaryMoreRules(m)
      assert.equal(formatBtn(tree, 'text'), null, tpl + ': 必须完全隐藏「消息样式」')
      assert.equal(findOne(tree, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 安全校验密钥'), null,
        tpl + ': 必须隐藏安全校验密钥')
    } finally {
      m.root.unmount()
    }
  }

  const m = await mountSettings('panel', {
    config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: 'feishu', hasUrl: false, urlHost: '' })] },
  })
  try {
    let tree = await openPrimaryMoreRules(m)
    let rules = rulesPanelOf(tree)
    let text = collectText(rules).join('\n')
    assert.ok(text.includes('在飞书群'), '飞书应显示平台专属设置提示')
    let urlInput = findOne(rules, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址')
    assert.equal(urlInput.props.placeholder, 'https://open.feishu.cn/open-apis/bot/v2/hook/...', '飞书动态占位符')
    const secretInput = findOne(rules, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 安全校验密钥')
    assert.equal(secretInput.props.placeholder, '留空表示不启用签名校验')
    assert.ok(text.includes('安全校验密钥（可选）'), '飞书密钥行需用通俗中文标题')
    assert.equal(text.includes('HMAC-SHA256'), false, '中文主文案不得出现 HMAC-SHA256')

    listboxByLabel(tree, '推送平台').props.onClick({ currentTarget: {} })
    tree = await m.root.settle()
    const titles = findAll(tree, (h) => h.type === 'button' && h.props && h.props.role === 'option').map((o) => o.props.title)
    for (const t of ['通用 JSON', 'Bark', 'ntfy', '飞书', '钉钉', '企业微信', 'Discord', 'Slack']) {
      assert.ok(titles.includes(t), '缺本地化平台名 ' + t + '：' + titles.join(' | '))
    }
    assert.equal(titles.includes('Feishu') || titles.includes('DingTalk') || titles.includes('WeCom'), false,
      '中文下拉不得泄漏英文平台名：' + titles.join(' | '))
    findOptionByTitle(tree, '钉钉').props.onClick()
    tree = await m.root.settle()
    rules = rulesPanelOf(tree)
    text = collectText(rules).join('\n')
    assert.ok(text.includes('在钉钉群'), '切到钉钉后设置提示更新')
    urlInput = findOne(rules, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址')
    assert.equal(urlInput.props.placeholder, 'https://oapi.dingtalk.com/robot/send?access_token=...', '钉钉动态占位符')
  } finally {
    m.root.unmount()
  }

  const barkMount = await mountSettings('panel', {
    config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: 'bark', hasUrl: false, urlHost: '' })] },
  })
  try {
    const tree = await openPrimaryMoreRules(barkMount)
    const urlInput = findOne(rulesPanelOf(tree), (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址')
    assert.equal(urlInput.props.placeholder, 'https://api.day.app/<设备密钥>', 'Bark 占位符需本地化设备密钥提示')
  } finally {
    barkMount.root.unmount()
  }
})

test('custom JSON template: hidden for feishu, shown for generic with localized token tooltips; no duplicate security box', async () => {
  const gen = await mountSettings('panel', {
    config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: 'generic' })] },
    status: {
      webhookTelemetry: { sent: 3, failed: 1, dropped: 0, retried: 0, lastOk: true, lastStatus: 200 },
    },
  })
  try {
    let tree = await gen.root.settle()
    assert.equal(findOne(tree, (h) => h.props && h.props['data-role'] === 'webhook-target-advanced'), null, '更多规则默认收起')
    tree = await openPrimaryMoreRules(gen)
    const advBody = findOne(tree, (h) => h.props && h.props['data-role'] === 'webhook-target-advanced')
    assert.ok(advBody, '展开后渲染更多规则正文')
    assert.ok(findOne(advBody, (h) => h.type === 'textarea' && h.props && h.props['aria-label'] === '自定义 JSON 模板'),
      'generic 显示自定义 JSON 模板')
    const chips = findAll(advBody, (h) => isClass(h, 'dshnotify-token-chip'))
    assert.equal(chips.length, 7, '7 个变量 chips')
    for (const tok of ['title', 'body', 'type', 'session', 'timestamp', 'host', 'event']) {
      const chip = chips.find((c) => collectText(c).join('') === '{{' + tok + '}}')
      assert.ok(chip, '缺变量 chip {{' + tok + '}}')
      assert.ok(typeof chip.props.title === 'string' && chip.props.title.trim().length > 0,
        '变量 ' + tok + ' 缺本地化 title 提示')
    }
    const advText = collectText(advBody).join('\n')
    assert.equal(advText.includes('安全提示：Webhook 地址'), false, '高级选项中不得重复安全提示框')
    const telemetry = findOne(tree, (h) => h.props && h.props['data-role'] === 'webhook-telemetry')
    assert.ok(telemetry && collectText(telemetry).join(' ').includes('已发送 3') && collectText(telemetry).join(' ').includes('失败 1'),
      '统计区保留紧凑投递统计')
    assert.equal(collectText(tree).join('\n').includes('仅 Generic'), false, '中文界面不得出现「仅 Generic」')
    assert.equal(collectText(tree).join('\n').includes('自定义 JSON 模板（仅 Generic）'), false, '中文标题不得带（仅 Generic）')
  } finally {
    gen.root.unmount()
  }

  const fs = await mountSettings('panel', { config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: 'feishu' })] } })
  try {
    const tree = await openPrimaryMoreRules(fs)
    assert.equal(findOne(tree, (h) => h.type === 'textarea'), null, 'feishu 必须完全隐藏自定义 JSON 模板')
    const fsText = collectText(rulesPanelOf(tree)).join('\n')
    assert.equal(fsText.includes('仅适用于「通用 JSON」模板'), false, '非 generic 不再显示「仅适用于」提示')
    assert.equal(fsText.includes('配置备份'), false, '术语不得出现配置备份')
  } finally {
    fs.root.unmount()
  }
})

test('Test button disabled for empty/invalid URL; error banner below header; actionable 19024 mapping', async () => {
  const m = await mountSettings('panel', {
    config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: 'feishu', hasUrl: false, urlHost: '' })] },
  })
  try {
    let tree = await m.root.settle()
    actionBtn(tree, 'webhook-target-edit').props.onClick()
    tree = await m.root.settle()
    let btn = testButtonOf(rulesPanelOf(tree))
    assert.ok(btn, '缺测试目标按钮')
    assert.equal(btn.props.disabled, true, '空地址时测试按钮必须禁用')
    assert.equal(actionBtn(rulesPanelOf(tree), 'webhook-target-form-test').props.disabled, true, '空地址时表单测试按钮必须禁用')

    let input = findOne(rulesPanelOf(tree), (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址')
    input.props.onChange({ target: { value: 'http://insecure.example/hook' } })
    tree = await m.root.settle()
    btn = testButtonOf(rulesPanelOf(tree))
    assert.equal(btn.props.disabled, true, '非 https 地址时测试按钮必须禁用')
    const warn = findOne(rulesPanelOf(tree), (h) => h.props && h.props.role === 'alert' && isClass(h, 'dshnotify-inline-warn'))
    assert.ok(warn && collectText(warn).join('').includes('https://'), '非 https 地址时显示行内告警')

    input = findOne(rulesPanelOf(tree), (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 地址')
    input.props.onChange({ target: { value: 'https://open.feishu.cn/open-apis/bot/v2/hook/ok' } })
    tree = await m.root.settle()
    btn = testButtonOf(rulesPanelOf(tree))
    assert.equal(btn.props.disabled, false, '合法 https 地址后按钮恢复可点')
    assert.equal(findOne(rulesPanelOf(tree), (h) => h.props && h.props.role === 'alert' && isClass(h, 'dshnotify-inline-warn')), null, '合法地址后告警消失')
  } finally {
    m.root.unmount()
  }

  const fail = await mountSettings('panel', {
    config: { webhookEnabled: true, webhookTargets: [makeTarget({ template: 'feishu', urlHost: 'open.feishu.cn' })] },
    webhookResponder: async () => jsonResponse({ ok: false, status: 200, error: 'app-error-19024', message: 'Webhook 测试推送失败：app-error-19024' }),
  })
  try {
    let tree = await fail.root.settle()
    testButtonOf(rulesPanelOf(tree)).props.onClick()
    await fail.root.settle()
    await delay(40)
    tree = await fail.root.settle()
    const rules = rulesPanelOf(tree)
    const banner = findOne(rules, (h) => h.props && h.props['data-role'] === 'webhook-target-test-status')
    assert.ok(banner, '缺独立状态反馈条')
    assert.equal(banner.props.role, 'status')
    assert.ok(isClass(banner, 'dshnotify-webhook-banner'), '状态反馈需使用全宽横幅样式')
    assert.ok(isClass(banner, 'dshnotify-inline-error'), '失败状态需错误态')
    const bannerText = collectText(banner).join('')
    assert.ok(bannerText.includes('测试失败') && bannerText.includes('签名校验未通过') &&
      bannerText.includes('安全校验密钥') && bannerText.includes('(app-error-19024)'),
    '19024 错误应映射为可执行中文建议：' + bannerText)
    const hosts = flattenHosts(rules)
    const idxBtn = hosts.findIndex((h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-test')
    const idxBanner = hosts.findIndex((h) => h.props && h.props['data-role'] === 'webhook-target-test-status')
    assert.ok(idxBtn >= 0 && idxBanner > idxBtn, '状态反馈条必须渲染在测试按钮下方')
  } finally {
    fail.root.unmount()
  }
})

test('formatWebhookTestError: maps 19024/310000/401/404/429/5xx/timeout/network/fallback in all 6 locales', () => {
  const formatWebhookTestError = new Function(
    'STRINGS_UI',
    extractFn(clientSrc, 'formatWebhookTestError') + '\nreturn formatWebhookTestError;',
  )(STRINGS_UI)
  const zh = (detail, status) => formatWebhookTestError(detail, status, 'zh')
  assert.equal(zh('app-error-19024', 200),
    '签名校验未通过：请核对「安全校验密钥」是否与机器人设置一致 (app-error-19024)')
  assert.ok(zh('app-error-310000', 200).includes('触发机器人安全拦截') && zh('app-error-310000', 200).includes('(app-error-310000)'))
  assert.ok(zh('HTTP 401', 401).includes('鉴权失败') && zh('HTTP 401', 401).includes('(HTTP 401)'))
  assert.ok(zh('HTTP 403', 403).includes('鉴权失败'))
  assert.ok(zh('HTTP 404', 404).includes('地址不存在'))
  assert.ok(zh('HTTP 429', 429).includes('发送过于频繁'))
  assert.ok(zh('upstream 502', 502).includes('目标服务暂时异常') && zh('upstream 502', 502).includes('(upstream 502)'))
  assert.ok(zh('HTTP 500', 500).includes('目标服务暂时异常'))
  assert.ok(zh('timeout', 0).includes('请求超时'))
  assert.ok(zh('abort', 0).includes('请求超时'))
  assert.ok(zh('ENOTFOUND', 0).includes('无法连接到目标服务'))
  assert.ok(zh('TLS handshake failed', 0).includes('无法连接到目标服务'))
  const fallback = zh('weird-upstream-problem', 0)
  assert.ok(fallback.includes('测试请求未成功') && fallback.includes('(weird-upstream-problem)'))

  const en = formatWebhookTestError('app-error-19024', 200, 'en')
  assert.ok(en.includes('Signature verification failed') && en.includes('(app-error-19024)'))
  for (const loc of ['zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko']) {
    for (const detail of ['app-error-19024', 'app-error-310000', 'HTTP 401', 'HTTP 404', 'HTTP 429', 'HTTP 503', 'timeout', 'ENOTFOUND', 'odd']) {
      const mapped = formatWebhookTestError(detail, 0, loc)
      assert.ok(typeof mapped === 'string' && mapped.trim().length > 0, loc + ' 映射为空：' + detail)
      assert.equal(mapped.includes('ui.webhook.err.'), false, loc + ' 返回了未翻译 key：' + mapped)
    }
  }
})

test('Webhook telemetry & testWebhook: telemetry strip + failures drawer, normalizes non-card payloadFormat, prefers rawError', async () => {
  const m = await mountSettings('panel', {
    config: {
      webhookEnabled: true,
      webhookTargets: [makeTarget({ template: 'generic', payloadFormat: 'card' })],
    },
    status: {
      webhookTelemetry: {
        sent: 2, failed: 1, dropped: 1, retried: 0,
        lastOk: false, lastStatus: 404, lastReason: 'HTTP 404',
        recentFailures: [{ at: Date.now(), targetId: 'primary', host: 'example.com', status: 404, reason: 'HTTP 404' }],
      },
    },
    webhookResponder: async () => jsonResponse({ ok: false, status: 404, error: 'HTTP 404', message: '测试请求未成功：HTTP 404' }),
  })
  try {
    let tree = await m.root.settle()
    const statsNode = findOne(rulesPanelOf(tree), (h) => h.props && h.props['data-role'] === 'webhook-telemetry')
    assert.ok(statsNode && collectText(statsNode).join('').includes('已发送 2') && collectText(statsNode).join('').includes('丢弃 1'),
      '遥测条必须展示计数')
    actionBtn(rulesPanelOf(tree), 'webhook-toggle-failures').props.onClick()
    tree = await m.root.settle()
    const failDrawer = findOne(rulesPanelOf(tree), (h) => h.props && h.props['data-role'] === 'webhook-recent-failures')
    assert.ok(failDrawer && collectText(failDrawer).join('').includes('HTTP 404'), '失败明细抽屉展示最近失败')

    testButtonOf(rulesPanelOf(tree)).props.onClick()
    await m.root.settle()
    await delay(40)
    tree = await m.root.settle()
    const testCall = fetchCalls.filter((c) => c.method === 'POST' && c.url.includes('/webhook/test')).slice(-1)[0]
    assert.ok(testCall)
    assert.equal(JSON.parse(testCall.body).payloadFormat, 'text', '非卡片平台测试请求必须把 payloadFormat 归一化为 text')
    const banner = findOne(rulesPanelOf(tree), (h) => h.props && h.props['data-role'] === 'webhook-target-test-status')
    const text = collectText(banner).join('')
    assert.ok(text.includes('地址不存在') && text.includes('(HTTP 404)'), '应优先用 rawError 映射，避免重复前缀：' + text)
    assert.ok(!text.includes('测试请求未成功：HTTP 404'), '不得把已本地化的 message 前缀原样塞进错误后缀：' + text)
  } finally { m.root.unmount() }
})
