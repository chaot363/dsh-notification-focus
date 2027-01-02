// origin: lead/deepseek-v4.1-flash | 2026-12-26T00:00:00+08:00 | 0.7.2 Client UI: Helium aesthetic CSS, contextual webhook signing secret, history webhook badges, 6-language parity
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

// ── 最小浏览器桩（沿用 p071-client-ui.test.mjs 的 fake React + fake DOM 手法）──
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
  __ModuleLoader__: { load(captured) { globalThis.__p072Spec = captured } },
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
let historyVar = []

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url)
  const method = (opts && opts.method) || 'GET'
  const body = opts && opts.body
  fetchCalls.push({ url: u, method, body })
  if (u.includes('/webhook/test')) return jsonResponse({ ok: true, message: 'HTTP 200' })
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
const spec = globalThis.__p072Spec
assert.ok(spec && typeof spec.factory === 'function', 'client.js 必须通过 window.__ModuleLoader__.load 注册')

// ── 最小 React（useState/useRef/useEffect），行为同 p071-client-ui.test.mjs ──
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
const isClass = (h, name) => String(h.props && h.props.className || '').split(/\s+/).includes(name)
const hasClass = (node, name) => !!findOne(node, (h) => isClass(h, name))

async function mountSettings(which = 'panel', opts = {}) {
  configVar = { ...BASE_CONFIG, ...(opts.config || {}) }
  statusVar = { ...DEFAULT_STATUS, ...(opts.status || {}) }
  historyVar = Array.isArray(opts.history) ? opts.history.slice() : []
  fetchCalls = []
  if (!opts.keepTab) window.sessionStorage.removeItem('dsh-notification.active-tab')
  const root = createRoot(which === 'bundle' ? bundle : panel, {})
  const tree = await root.settle()
  return { root, tree, text: collectText(tree).join('\n') }
}

function cssRule(css, selector) {
  const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}')
  const m = re.exec(css)
  assert.ok(m, '缺少 CSS 规则 ' + selector)
  return m[1]
}
function settingsCss(src) {
  const marker = 'style.textContent = `'
  const start = src.indexOf(marker)
  assert.ok(start > 0, '找不到设置页 CSS 注入点')
  const from = start + marker.length
  const end = src.indexOf('`', from)
  assert.ok(end > from, '设置页 CSS 模板字符串未闭合')
  return src.slice(from, end)
}

// ── 1. CSS invariants (Helium aesthetic spec) ────────────────────────────────
test('CSS invariants: exact 19 --dsw tokens, font-weight 400 only, Helium urlrow/history/badge/secret rules present', () => {
  const css = settingsCss(clientSrc)

  const tokens = [...new Set(clientSrc.match(/--dsw-[a-z0-9-]+/g) || [])].sort()
  assert.equal(tokens.length, 19, '必须恰好 19 个 --dsw-* token：' + tokens.join(', '))
  assert.deepEqual(tokens, [
    '--dsw-alias-bg-base',
    '--dsw-alias-bg-layer-2',
    '--dsw-alias-bg-layer-3',
    '--dsw-alias-bg-skeleton',
    '--dsw-alias-border-l2',
    '--dsw-alias-border-l3',
    '--dsw-alias-border-l4',
    '--dsw-alias-interactive-bg-hover',
    '--dsw-alias-label-primary',
    '--dsw-alias-label-primary-foreground',
    '--dsw-alias-label-secondary',
    '--dsw-alias-label-tertiary',
    '--dsw-alias-state-business-primary',
    '--dsw-alias-state-error-primary',
    '--dsw-alias-state-success-primary',
    '--dsw-alias-state-warn-label',
    '--dsw-alias-state-warn-primary',
    '--dsw-elevation-prominent',
    '--dsw-radius-md',
  ])

  assert.equal(/font-weight:\s*(?:500|600|700)\b/.test(clientSrc), false, '禁止 font-weight 500/600/700')
  const weights = [...clientSrc.matchAll(/font-weight:\s*(\d+)/g)].map((m) => m[1])
  assert.ok(weights.length > 0, '应有 font-weight:400 声明')
  assert.deepEqual([...new Set(weights)], ['400'], 'client.js 只允许 font-weight:400')

  const urlrow = cssRule(css, '.dshnotify-urlrow')
  assert.ok(urlrow.includes('flex-wrap:nowrap'), '.dshnotify-urlrow 必须 flex-wrap:nowrap：' + urlrow)
  assert.ok(!urlrow.includes('flex-wrap:wrap'), '.dshnotify-urlrow 不得再 wrap')
  const urlrowInput = cssRule(css, '.dshnotify-urlrow input')
  assert.ok(urlrowInput.includes('flex:1 1 auto'), '.dshnotify-urlrow input 必须 flex:1 1 auto：' + urlrowInput)
  assert.ok(urlrowInput.includes('min-width:0'), '.dshnotify-urlrow input 必须 min-width:0')
  assert.ok(urlrowInput.includes('width:auto'), '.dshnotify-urlrow input 必须 width:auto')

  const history = cssRule(css, '.dshnotify-history')
  assert.ok(history.includes('max-height:360px'), '.dshnotify-history 必须 max-height:360px：' + history)
  const hitem = cssRule(css, '.dshnotify-hitem')
  assert.ok(hitem.includes('border-radius:8px'), '.dshnotify-hitem 必须 border-radius:8px：' + hitem)
  assert.ok(hitem.includes('border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08))'),
    '.dshnotify-hitem 必须带 border：' + hitem)
  assert.ok(hitem.includes('background:var(--dsw-alias-bg-skeleton,'), '.dshnotify-hitem 必须保留 bg-skeleton')

  assert.ok(css.includes('.dshnotify-hmain{flex:1;min-width:0;display:flex;'), '缺少 .dshnotify-hmain 规则')
  assert.ok(css.includes('.dshnotify-htext{min-width:0;overflow-wrap:anywhere}'), '缺少 .dshnotify-htext 规则')
  assert.ok(css.includes('.dshnotify-whbadge{'), '缺少 .dshnotify-whbadge 规则')
  const badgeBase = cssRule(css, '.dshnotify-whbadge')
  assert.ok(badgeBase.includes('font-weight:400') && badgeBase.includes('border-radius:999px'), 'badge 基础规则不符：' + badgeBase)
  assert.ok(cssRule(css, '.dshnotify-whbadge-sent').includes('--dsw-alias-state-success-primary'), 'sent badge 用 success token')
  assert.ok(cssRule(css, '.dshnotify-whbadge-failed').includes('--dsw-alias-state-error-primary'), 'failed badge 用 error token')
  const timeoutRule = cssRule(css, '.dshnotify-whbadge-timeout')
  assert.ok(timeoutRule.includes('--dsw-alias-state-warn-label') && timeoutRule.includes('--dsw-alias-state-warn-primary'),
    'timeout badge 用 warn tokens：' + timeoutRule)
  assert.ok(!css.includes('.dshnotify-hitem>span'), '旧 .dshnotify-hitem>span 规则必须替换为 .dshnotify-hmain')
  assert.ok(css.includes('.dshnotify-hitem button:focus-visible'), '必须保留 .dshnotify-hitem button:focus-visible')

  const fieldRow = cssRule(css, '.dshnotify-webhook-field-row')
  assert.ok(fieldRow.includes('flex-wrap:wrap') && fieldRow.includes('row-gap:8px'), 'webhook-field-row 规则不符：' + fieldRow)
  const secretRow = cssRule(css, '.dshnotify-secretrow')
  assert.ok(secretRow.includes('display:flex') && secretRow.includes('flex-wrap:nowrap'), 'secretrow 规则不符：' + secretRow)
  assert.ok(cssRule(css, '.dshnotify-secretrow input').includes('flex:1 1 auto'), 'secretrow input 必须 flex:1 1 auto')
  assert.ok(cssRule(css, '.dshnotify-secretrow button').includes('flex:none'), 'secretrow button 必须 flex:none')
  const secretWrap = cssRule(css, '.dshnotify-webhook-secret-row')
  assert.ok(secretWrap.includes('padding-left:12px') && secretWrap.includes('border-left:2px solid color-mix('),
    'webhook-secret-row 规则不符：' + secretWrap)
  assert.ok(cssRule(css, '.dshnotify-secret-input[type="password"]').includes('letter-spacing:.08em'),
    'password secret input 需要 letter-spacing:.08em')
  const secretText = cssRule(css, '.dshnotify-secret-input[type="text"]')
  assert.ok(secretText.includes('ui-monospace') && secretText.includes('font-size:12px'), 'text secret input 规则不符：' + secretText)
})

// ── 2. Six-language key parity for all 0.7.2 UI copy keys ────────────────────
const EXPECTED_COPY = {
  'ui.field.webhookSecret': {
    zh: 'Webhook 安全校验密钥',
    en: 'Webhook signing secret',
    'zh-Hant': 'Webhook 安全校驗金鑰',
    ja: 'Webhook 署名シークレット',
    ru: 'Секрет подписи Webhook',
    ko: 'Webhook 서명 시크릿',
  },
  'ui.webhook.secretTitle': {
    zh: '安全校验密钥（可选）',
    en: 'Signing secret (optional)',
    'zh-Hant': '安全校驗金鑰（可選）',
    ja: '署名シークレット（任意）',
    ru: 'Секрет подписи (необязательно)',
    ko: '서명 시크릿 (선택)',
  },
  'ui.webhook.secretDesc': {
    zh: '若{provider}机器人开启了签名校验，请填写此处密钥；不会写入配置导出或诊断报告。',
    en: 'If your {provider} bot uses signature verification, enter the signing secret here; never included in Config Export or diagnostic reports.',
    'zh-Hant': '若{provider}機器人開啟了簽名校驗，請填寫此處金鑰；不會寫入設定匯出或診斷報告。',
    ja: '{provider} のボットで署名検証を有効にしている場合は、ここに署名シークレットを入力します。設定のエクスポートや診断レポートには含まれません。',
    ru: 'Если у бота {provider} включена проверка подписи, укажите здесь секрет; он не попадает в экспорт настроек и диагностические отчёты.',
    ko: '{provider} 봇에서 서명 검증을 사용하는 경우 여기에 서명 시크릿을 입력하세요. 설정 내보내기와 진단 보고서에는 포함되지 않아요.',
  },
  'ui.webhook.secretPlaceholder': {
    zh: '留空表示不启用签名校验',
    en: 'Optional signing secret',
    'zh-Hant': '留空表示不啟用簽名校驗',
    ja: '空欄で署名なし',
    ru: 'Пусто — без подписи',
    ko: '비워 두면 서명 없음',
  },
  'ui.webhook.secretAria': {
    zh: 'Webhook 安全校验密钥',
    en: 'Webhook signing secret',
    'zh-Hant': 'Webhook 安全校驗金鑰',
    ja: 'Webhook 署名シークレット',
    ru: 'Секрет подписи Webhook',
    ko: 'Webhook 서명 시크릿',
  },
  'ui.webhook.secretWarn': {
    zh: '密钥无效（最长 512 字符，不能包含控制字符），未保存',
    en: 'Invalid secret (max 512 chars, no control characters); not saved',
    'zh-Hant': '金鑰無效（最長 512 字元，不可包含控制字元），未儲存',
    ja: 'シークレットが無効です（最大 512 文字、制御文字不可）。保存されませんでした',
    ru: 'Недопустимый секрет (до 512 символов, без управляющих символов); не сохранено',
    ko: '시크릿이 올바르지 않아(최대 512자, 제어 문자 불가) 저장되지 않았어요',
  },
  'ui.history.webhookBadge.sent': { zh: 'Webhook ✓', en: 'Webhook ✓', 'zh-Hant': 'Webhook ✓', ja: 'Webhook ✓', ru: 'Webhook ✓', ko: 'Webhook ✓' },
  'ui.history.webhookBadge.failed': { zh: 'Webhook ×', en: 'Webhook ×', 'zh-Hant': 'Webhook ×', ja: 'Webhook ×', ru: 'Webhook ×', ko: 'Webhook ×' },
  'ui.history.webhookBadge.timeout': {
    zh: 'Webhook 超时',
    en: 'Webhook timeout',
    'zh-Hant': 'Webhook 逾時',
    ja: 'Webhook タイムアウト',
    ru: 'Webhook таймаут',
    ko: 'Webhook 시간 초과',
  },
  'ui.history.webhookTip.sent': {
    zh: 'Webhook 推送成功',
    en: 'Webhook delivered',
    'zh-Hant': 'Webhook 推送成功',
    ja: 'Webhook の送信に成功しました',
    ru: 'Webhook доставлен',
    ko: 'Webhook 전송 성공',
  },
  'ui.history.webhookTip.failed': {
    zh: 'Webhook 推送失败',
    en: 'Webhook delivery failed',
    'zh-Hant': 'Webhook 推送失敗',
    ja: 'Webhook の送信に失敗しました',
    ru: 'Ошибка доставки Webhook',
    ko: 'Webhook 전송 실패',
  },
  'ui.history.webhookTip.timeout': {
    zh: 'Webhook 推送超时',
    en: 'Webhook delivery timed out',
    'zh-Hant': 'Webhook 推送逾時',
    ja: 'Webhook の送信がタイムアウトしました',
    ru: 'Превышено время ожидания Webhook',
    ko: 'Webhook 전송 시간 초과',
  },
}
const LOCALES = ['zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko']

test('i18n: 0.7.2 keys exist with exact copy in all 6 locales and matching placeholders', () => {
  const begin = clientSrc.indexOf('// === I18N STRINGS BEGIN ===')
  const end = clientSrc.indexOf('// === I18N STRINGS END ===')
  assert.ok(begin >= 0 && end > begin, '找不到 STRINGS_UI 标记块')
  const STRINGS_UI = new Function(clientSrc.slice(begin + '// === I18N STRINGS BEGIN ==='.length, end) + '\nreturn STRINGS_UI;')()
  const placeholders = (v) => [...new Set([...String(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()

  const enKeys = Object.keys(STRINGS_UI.en).sort()
  for (const loc of LOCALES) {
    assert.ok(STRINGS_UI[loc], '缺语言包 ' + loc)
    assert.deepEqual(Object.keys(STRINGS_UI[loc]).sort(), enKeys, 'locale ' + loc + ' 键集必须与 en 全等')
  }
  for (const [key, expected] of Object.entries(EXPECTED_COPY)) {
    assert.equal(expected.en.length > 0, true)
    for (const loc of LOCALES) {
      const actual = STRINGS_UI[loc][key]
      assert.equal(typeof actual, 'string', loc + ' 缺键 ' + key)
      assert.ok(actual.trim().length > 0, loc + ' ' + key + ' 不得为空')
      assert.equal(actual, expected[loc], loc + ' ' + key + ' 文案必须逐字匹配规格')
      assert.deepEqual(placeholders(actual), placeholders(STRINGS_UI.en[key]),
        loc + ' ' + key + ' 占位符必须与 en 一致')
    }
  }
  assert.deepEqual(placeholders(STRINGS_UI.zh['ui.webhook.secretDesc']), ['provider'])
  assert.deepEqual(placeholders(STRINGS_UI.en['ui.webhook.secretDesc']), ['provider'])
})

// ── 3. Contextual webhook signing secret in Tab 3 (rules, unified target edit + moreRules) ──
const secretInputOf = (tree) => findOne(tree, (h) => h.type === 'input' && h.props && h.props['aria-label'] === 'Webhook 安全校验密钥')
const secretRowOf = (tree) => findOne(tree, (h) => isClass(h, 'dshnotify-secretrow'))
const secretToggleOf = (tree) => findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-toggle-secret')
const templateButtonOf = (tree) => findOne(tree, (h) => h.type === 'button' && h.props &&
  h.props['aria-haspopup'] === 'listbox' && h.props['aria-label'] === '推送平台')
const targetCfg = (tpl, extra = {}) => ({
  rev: 0,
  webhookEnabled: true,
  webhookTargets: [{
    id: 'primary', name: '主推送目标', enabled: true, hasUrl: true, urlHost: 'example.com',
    template: tpl, trigger: 'away', hasSecret: false, ...extra,
  }],
})
const openTargetEditAndMore = async (root) => {
  let tree = await root.settle()
  const editBtn = findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-edit')
  assert.ok(editBtn, '缺目标编辑按钮')
  if (editBtn.props['aria-expanded'] !== 'true') {
    editBtn.props.onClick()
    tree = await root.settle()
  }
  const moreBtn = findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-more-rules')
  assert.ok(moreBtn, '缺更多规则与高级设置按钮')
  if (moreBtn.props['aria-expanded'] !== 'true') {
    moreBtn.props.onClick()
    tree = await root.settle()
  }
  return tree
}
const openTemplateOption = async (root, title) => {
  let tree = await root.settle()
  templateButtonOf(tree).props.onClick({ currentTarget: {} })
  tree = await root.settle()
  const option = findOne(tree, (h) => h.type === 'button' && h.props && h.props.role === 'option' && h.props.title === title)
  assert.ok(option, '缺模板选项 ' + title)
  option.props.onClick()
  return root.settle()
}

test('webhookSecret UI: hidden for all non-DingTalk/Feishu templates, shown with full contract for dingtalk/feishu', async () => {
  for (const tpl of ['generic', 'bark', 'ntfy', 'wecom', 'discord', 'slack']) {
    const m = await mountSettings('panel', { config: targetCfg(tpl, { hasSecret: true }) })
    try {
      const tree = await openTargetEditAndMore(m.root)
      assert.equal(secretRowOf(tree), null, tpl + ': 不得渲染加签密钥行')
      assert.equal(secretInputOf(tree), null, tpl + ': 不得渲染加签密钥输入框')
      const urlRow = findOne(tree, (h) => isClass(h, 'dshnotify-urlrow'))
      assert.ok(urlRow, tpl + ': 缺 Webhook URL 行')
    } finally {
      m.root.unmount()
    }
  }

  for (const [tpl] of [['dingtalk', '钉钉'], ['feishu', '飞书']]) {
    const m = await mountSettings('panel', { config: targetCfg(tpl, { hasSecret: true }) })
    try {
      let tree = await openTargetEditAndMore(m.root)
      let row = secretRowOf(tree)
      assert.ok(row, tpl + ': 必须渲染加签密钥行')
      const advDrawer = findOne(tree, (h) => h.props && h.props['data-role'] === 'webhook-target-advanced')
      assert.ok(advDrawer && collectText(advDrawer).join('\n').includes('安全校验密钥（可选）'), tpl + ': 缺 secretTitle')
      let input = secretInputOf(tree)
      assert.ok(input, tpl + ': 缺密钥输入框')
      assert.equal(input.props.type, 'password', tpl + ': 默认必须 password 掩码')
      assert.ok(isClass(input, 'dshnotify-select') && isClass(input, 'dshnotify-secret-input'), '输入框必须带 dshnotify-select + dshnotify-secret-input')
      assert.equal(input.props.autoComplete, 'off')
      assert.equal(input.props.spellCheck, false)
      assert.equal(input.props.maxLength, 512)
      assert.equal(input.props['aria-label'], 'Webhook 安全校验密钥')
      assert.equal(input.props.placeholder, '留空表示不启用签名校验')
      assert.equal(input.props.value, '', tpl + ': GET 不回明文密钥，write-only 输入框必须为空')
      const clearBtn = findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-clear-secret')
      assert.ok(clearBtn, tpl + ': hasSecret=true 时必须显示清除密钥按钮')
      let toggle = secretToggleOf(tree)
      assert.ok(toggle, tpl + ': 缺显示/隐藏按钮')
      assert.equal(toggle.props.type, 'button')
      assert.equal(toggle.props['aria-pressed'], 'false')
      assert.equal(collectText(toggle).join(''), '显示')
      toggle.props.onClick()
      let after = await m.root.settle()
      input = secretInputOf(after)
      assert.equal(input.props.type, 'text', tpl + ': 点显示后必须 text')
      toggle = secretToggleOf(after)
      assert.equal(toggle.props['aria-pressed'], 'true')
      assert.equal(collectText(toggle).join(''), '隐藏')
      toggle.props.onClick()
      after = await m.root.settle()
      assert.equal(secretInputOf(after).props.type, 'password', tpl + ': 点隐藏后必须回到 password')
      assert.equal(secretToggleOf(after).props['aria-pressed'], 'false')
    } finally {
      m.root.unmount()
    }
  }
})

test('webhookSecret template switch: hides secret row on other templates and updates platform hint on dingtalk/feishu', async () => {
  const m = await mountSettings('panel', { config: targetCfg('dingtalk', { hasSecret: true }) })
  try {
    let tree = await openTargetEditAndMore(m.root)
    assert.ok(secretRowOf(tree), '前置：钉钉显示密钥行')
    assert.ok(collectText(findOne(tree, (h) => h.props && h.props['data-role'] === 'target-template-hint')).join('').includes('钉钉'))

    tree = await openTemplateOption(m.root, '通用 JSON')
    assert.equal(secretRowOf(tree), null, '切到 generic 后密钥行必须消失')
    assert.equal(secretInputOf(tree), null)

    tree = await openTemplateOption(m.root, '钉钉')
    assert.ok(secretRowOf(tree), '切回 DingTalk 后密钥行必须回来')
    assert.equal(secretInputOf(tree).props.type, 'password', '密钥输入框保持 password 掩码')

    tree = await openTemplateOption(m.root, '飞书')
    assert.ok(secretRowOf(tree), '切到飞书后密钥行保持显示')
    assert.ok(collectText(findOne(tree, (h) => h.props && h.props['data-role'] === 'target-template-hint')).join('').includes('飞书'), '切到飞书后平台提示更新为飞书')
  } finally {
    m.root.unmount()
  }
})

test('webhookSecret target save + clear + validation: valid secret saves via webhookTargetsPatch and scrubs draft; clearSecret sends clear flag', async () => {
  const m = await mountSettings('panel', { config: targetCfg('dingtalk', { hasSecret: false }) })
  try {
    let tree = await openTargetEditAndMore(m.root)
    let input = secretInputOf(tree)
    assert.equal(input.props.value, '')
    input.props.onChange({ target: { value: 'SEC-new-123' } })
    tree = await m.root.settle()
    assert.equal(secretInputOf(tree).props.value, 'SEC-new-123')
    const saveBtn = findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-targets-save')
    assert.ok(saveBtn && !saveBtn.props.disabled)
    saveBtn.props.onClick()
    await m.root.settle()
    await delay(40)
    tree = await m.root.settle()
    const saved = configPosts().filter((p) => Array.isArray(p.webhookTargetsPatch))
    assert.equal(saved.length, 1, '必须只保存一次 webhookTargetsPatch：' + JSON.stringify(configPosts()))
    assert.equal(saved[0].webhookTargetsPatch[0].secret, 'SEC-new-123', '保存体必须携带新密钥')
    assert.equal(saved[0].baseRev, 0, '保存体必须携带 baseRev')
    assert.equal(secretInputOf(tree).props.value, '', '保存成功后草稿密钥必须立即清空防残留')

    // Clear stored secret -> sends clearSecret: true
    const clearBtn = findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-clear-secret')
    assert.ok(clearBtn, '保存后 hasSecret=true 必须显示清除密钥按钮')
    clearBtn.props.onClick()
    tree = await m.root.settle()
    findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-targets-save').props.onClick()
    await m.root.settle()
    await delay(40)
    tree = await m.root.settle()
    const cleared = configPosts().filter((p) => Array.isArray(p.webhookTargetsPatch))
    assert.equal(cleared.length, 2, '清除密钥必须再次提交 webhookTargetsPatch：' + JSON.stringify(configPosts()))
    assert.equal(cleared[1].webhookTargetsPatch[0].clearSecret, true)
    assert.equal('secret' in cleared[1].webhookTargetsPatch[0], false, '清除密钥时不得再发送旧密钥')
  } finally {
    m.root.unmount()
  }
  // Pure secret validation guard still rejects control chars and >512 length
  const fnStart = clientSrc.indexOf('function webhookSecretValid(')
  assert.ok(fnStart >= 0, 'client.js 缺少 webhookSecretValid')
  const fnEnd = clientSrc.indexOf('\n}', fnStart) + 2
  const webhookSecretValid = new Function(clientSrc.slice(fnStart, fnEnd) + '\nreturn webhookSecretValid;')()
  assert.equal(webhookSecretValid(''), true)
  assert.equal(webhookSecretValid('SEC-new-123'), true)
  assert.equal(webhookSecretValid('bad\nsecret'), false, '控制字符密钥必须判非法')
  assert.equal(webhookSecretValid('x'.repeat(513)), false, '超长密钥必须判非法')
})

test('Test webhook: POST body carries targetId/template/payloadFormat; dingtalk/feishu send draft secret (omit when unchanged), others never leak secret', async () => {
  for (const [tpl, expectedSecret] of [['dingtalk', 'SEC_D'], ['feishu', 'SEC_F']]) {
    const m = await mountSettings('panel', { config: targetCfg(tpl, { hasSecret: true }) })
    try {
      let tree = await openTargetEditAndMore(m.root)
      // Unchanged secret -> omitted from body so Host reuses stored secret
      findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-test').props.onClick()
      await m.root.settle()
      await delay(40)
      await m.root.settle()
      let call = fetchCalls.filter((c) => c.method === 'POST' && c.url.includes('/api/dsh-notify/webhook/test')).slice(-1)[0]
      assert.ok(call, tpl + ': 必须 POST /api/dsh-notify/webhook/test')
      assert.deepEqual(JSON.parse(call.body), { targetId: 'primary', template: tpl, payloadFormat: 'text' })

      // Typing a draft secret -> sends draft secret in test POST
      secretInputOf(tree).props.onChange({ target: { value: expectedSecret } })
      tree = await m.root.settle()
      findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-test').props.onClick()
      await m.root.settle()
      await delay(40)
      await m.root.settle()
      call = fetchCalls.filter((c) => c.method === 'POST' && c.url.includes('/api/dsh-notify/webhook/test')).slice(-1)[0]
      assert.deepEqual(JSON.parse(call.body), {
        targetId: 'primary', template: tpl, payloadFormat: 'text', secret: expectedSecret,
      })
    } finally {
      m.root.unmount()
    }
  }

  for (const [tpl, label] of [['generic', '通用 JSON'], ['bark', 'Bark'], ['ntfy', 'ntfy'], ['wecom', '企业微信'], ['discord', 'Discord'], ['slack', 'Slack']]) {
    const m = await mountSettings('panel', { config: targetCfg('dingtalk', { hasSecret: true }) })
    try {
      let tree = await openTargetEditAndMore(m.root)
      secretInputOf(tree).props.onChange({ target: { value: 'SHOULD_NOT_LEAK' } })
      tree = await m.root.settle()
      tree = await openTemplateOption(m.root, label)
      findOne(tree, (h) => h.type === 'button' && h.props && h.props['data-action'] === 'webhook-target-test').props.onClick()
      await m.root.settle()
      await delay(40)
      await m.root.settle()
      const call = fetchCalls.filter((c) => c.method === 'POST' && c.url.includes('/api/dsh-notify/webhook/test')).slice(-1)[0]
      assert.ok(call, tpl + ': 必须 POST /api/dsh-notify/webhook/test')
      const body = JSON.parse(call.body)
      assert.equal('secret' in body, false, tpl + ': 非加签模板绝不得泄露 secret：' + JSON.stringify(body))
      assert.deepEqual(body, { targetId: 'primary', template: tpl, payloadFormat: 'text' })
    } finally {
      m.root.unmount()
    }
  }
})

// ── 4. Tab 4 History webhook delivery badges ─────────────────────────────────
const badgeOf = (tree, result) => findOne(tree, (h) => h.props && h.props['data-webhook-result'] === result)
const badgesOf = (tree) => findAll(tree, (h) => isClass(h, 'dshnotify-whbadge'))

test('history webhook badges: renders sent/failed/timeout with localized label/title/aria-label; absent or invalid result renders zero badge', async () => {
  const history = [
    { ts: 1700000005000, kind: 'success', title: '任务完成 · SentRow', subtitle: 'sent subtitle', sessionId: 's1', webhookResult: 'sent' },
    { ts: 1700000004000, kind: 'error', title: '出错 · FailedRow', subtitle: 'failed subtitle', sessionId: 's2', webhookResult: 'failed' },
    { ts: 1700000003000, kind: 'success', title: '任务完成 · TimeoutRow', subtitle: 'timeout subtitle', webhookResult: 'timeout' },
    { ts: 1700000002000, kind: 'success', title: '任务完成 · NoResultRow', subtitle: 'none' },
    { ts: 1700000001000, kind: 'success', title: '任务完成 · DeliveredRow', subtitle: 'invalid legacy', webhookResult: 'delivered' },
    { ts: 1700000000000, kind: 'error', title: '出错 · BogusRow', subtitle: 'invalid', webhookResult: 'bogus' },
  ]
  const m = await mountSettings('panel', { history })
  try {
    const tree = await m.root.settle()
    const badges = badgesOf(tree)
    assert.equal(badges.length, 3, '只有 sent/failed/timeout 三类合法结果应渲染徽标：' + badges.map((b) => collectText(b).join('')).join(','))

    const sent = badgeOf(tree, 'sent')
    assert.ok(sent, '缺 sent 徽标')
    assert.ok(isClass(sent, 'dshnotify-whbadge-sent'), 'sent 徽标类名缺失')
    assert.equal(collectText(sent).join(''), 'Webhook ✓')
    assert.equal(sent.props.title, 'Webhook 推送成功')
    assert.equal(sent.props['aria-label'], 'Webhook 推送成功')

    const failed = badgeOf(tree, 'failed')
    assert.ok(failed, '缺 failed 徽标')
    assert.ok(isClass(failed, 'dshnotify-whbadge-failed'), 'failed 徽标类名缺失')
    assert.equal(collectText(failed).join(''), 'Webhook ×')
    assert.equal(failed.props.title, 'Webhook 推送失败')
    assert.equal(failed.props['aria-label'], 'Webhook 推送失败')

    const timeout = badgeOf(tree, 'timeout')
    assert.ok(timeout, '缺 timeout 徽标')
    assert.ok(isClass(timeout, 'dshnotify-whbadge-timeout'), 'timeout 徽标类名缺失')
    assert.equal(collectText(timeout).join(''), 'Webhook 超时')
    assert.equal(timeout.props.title, 'Webhook 推送超时')
    assert.equal(timeout.props['aria-label'], 'Webhook 推送超时')

    // Invalid/absent rows render no badge at all.
    const invalidRows = history.filter((it) => !['sent', 'failed', 'timeout'].includes(it.webhookResult))
    for (const item of invalidRows) {
      const row = findOne(tree, (h) => isClass(h, 'dshnotify-hitem') && collectText(h).join('\n').includes(item.title))
      assert.ok(row, '找不到历史行 ' + item.title)
      assert.equal(badgesOf(row).length, 0, item.title + ': 非法/缺失 webhookResult 不得渲染徽标')
    }

    // Badge sits inside .dshnotify-hmain next to .dshnotify-htext.
    const sentRow = findOne(tree, (h) => isClass(h, 'dshnotify-hitem') && collectText(h).join('\n').includes('SentRow'))
    assert.ok(findOne(sentRow, (h) => isClass(h, 'dshnotify-hmain')), '历史行必须用 .dshnotify-hmain 容器')
    assert.ok(findOne(sentRow, (h) => isClass(h, 'dshnotify-htext')), '历史行必须保留 .dshnotify-htext')
    assert.ok(findOne(sentRow, (h) => isClass(h, 'dshnotify-whbadge-sent')), '徽标必须在 .dshnotify-hitem 内')

    // copyPayload stays unchanged (text summary only, no badge glyph/tip).
    clipboardWrites.length = 0
    const copyBtns = findAll(sentRow, (h) => h.type === 'button' && h.props && h.props['aria-label'] === '复制')
    assert.equal(copyBtns.length, 1)
    copyBtns[0].props.onClick()
    await delay(30)
    await m.root.settle()
    assert.equal(clipboardWrites.length, 1)
    assert.ok(clipboardWrites[0].includes('SentRow') && clipboardWrites[0].includes('sent subtitle'),
      '复制内容必须仍为时间+标题+副标题：' + clipboardWrites[0])
    assert.equal(clipboardWrites[0].includes('Webhook'), false, '复制内容不得混入 Webhook 徽标：' + clipboardWrites[0])
    assert.equal(clipboardWrites[0].includes('✓'), false, '复制内容不得混入 ✓')
  } finally {
    m.root.unmount()
  }
})

test('history webhook badges: English locale shows Webhook timeout + English tooltip', async () => {
  const history = [
    { ts: 1700000003000, kind: 'success', title: 'Task · TimeoutRow', webhookResult: 'timeout' },
    { ts: 1700000002000, kind: 'error', title: 'Error · FailedRow', webhookResult: 'failed' },
    { ts: 1700000001000, kind: 'success', title: 'Task · SentRow', webhookResult: 'sent' },
  ]
  const m = await mountSettings('panel', { config: { language: 'en' }, history })
  try {
    const tree = await m.root.settle()
    const timeout = badgeOf(tree, 'timeout')
    assert.ok(timeout, '英文界面缺 timeout 徽标')
    assert.equal(collectText(timeout).join(''), 'Webhook timeout')
    assert.equal(timeout.props.title, 'Webhook delivery timed out')
    assert.equal(timeout.props['aria-label'], 'Webhook delivery timed out')
    assert.equal(collectText(badgeOf(tree, 'failed')).join(''), 'Webhook ×')
    assert.equal(badgeOf(tree, 'failed').props.title, 'Webhook delivery failed')
    assert.equal(collectText(badgeOf(tree, 'sent')).join(''), 'Webhook ✓')
    assert.equal(badgeOf(tree, 'sent').props.title, 'Webhook delivered')
  } finally {
    m.root.unmount()
  }
})

// ── 5. Zero native <select>, preserved checkbox count ───────────────────────
test('no native select/option; checkbox count preserved (15) with and without secret row', async () => {
  for (const tpl of ['generic', 'dingtalk']) {
    const m = await mountSettings('panel', {
      config: { rev: 0, webhookTemplate: tpl, webhookUrl: 'https://example.com/hook', webhookEnabled: true },
    })
    try {
      const tree = await m.root.settle()
      assert.equal(findAll(tree, (h) => h.type === 'select' || h.type === 'option').length, 0,
        tpl + ': 不得渲染原生 select/option')
      const checkboxes = findAll(tree, (h) => h.type === 'input' && h.props && h.props.type === 'checkbox')
      assert.equal(checkboxes.length, 15, tpl + ': checkbox 数量必须保持 15（实际 ' + checkboxes.length + '）')
    } finally {
      m.root.unmount()
    }
  }
  assert.equal(/h\('select'/.test(clientSrc), false, 'client.js 源码不得渲染 <select>')
})
