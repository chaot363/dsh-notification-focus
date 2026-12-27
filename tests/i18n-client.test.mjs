// origin: opencode/muse-ember-1.1-free | 2026-12-16T13:00:00+08:00 | 界面侧多语言词表完整性与解析映射测试
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { STRINGS as HOST_STRINGS, LOCALES as HOST_LOCALES } from '../i18n.js'

const here = dirname(fileURLToPath(import.meta.url))
const CLIENT_PATH = resolve(here, '..', 'client.js')
const src = readFileSync(CLIENT_PATH, 'utf8').replace(/\r\n/g, '\n')

function extractBlock(s, begin, end) {
  const i = s.indexOf(begin)
  const j = s.indexOf(end)
  assert.ok(i >= 0 && j > i, '找不到标记块 ' + begin)
  return s.slice(i + begin.length, j)
}
function extractFn(s, name) {
  const start = s.indexOf('function ' + name + '(')
  assert.ok(start >= 0, 'function not found: ' + name)
  const i = s.indexOf('{', start)
  let depth = 0
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') depth++
    else if (s[j] === '}') { depth--; if (depth === 0) return s.slice(start, j + 1) }
  }
  throw new Error('unbalanced braces for ' + name)
}

// ── 1. 词表完整性：zh/en 键集全等、占位符全等、无空值 ──────────────────────
const block = extractBlock(src, '// === I18N STRINGS BEGIN ===', '// === I18N STRINGS END ===')
const STRINGS_UI = new Function(block + '\nreturn STRINGS_UI;')()
const placeholders = (v) => [...new Set([...String(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()

test('STRINGS_UI: zh/en 键集全等、逐键占位符全等、无空值、全 ui.* 前缀', () => {
  const zhKeys = Object.keys(STRINGS_UI.zh).sort()
  const enKeys = Object.keys(STRINGS_UI.en).sort()
  assert.ok(zhKeys.length > 100, '词表条数过少，可能提取错块：' + zhKeys.length)
  assert.deepEqual(enKeys, zhKeys, 'zh/en 键集必须全等')
  for (const k of zhKeys) {
    assert.ok(k.startsWith('ui.'), '键必须 ui.* 前缀：' + k)
    for (const loc of ['zh', 'en']) {
      const v = STRINGS_UI[loc][k]
      assert.equal(typeof v, 'string', loc + ' ' + k + ' 必须是字符串')
      assert.ok(v.trim().length > 0, loc + ' ' + k + ' 不得为空')
    }
    assert.deepEqual(placeholders(STRINGS_UI.en[k]), placeholders(STRINGS_UI.zh[k]), '占位符必须逐键一致：' + k)
  }
})

test('P2: STRINGS_UI 六语逐 locale 与 en 比键集/占位符/非空全等，且与宿主词表同口径完备', () => {
  const enKeys = Object.keys(STRINGS_UI.en).sort()
  const hostEnKeys = Object.keys(HOST_STRINGS.en).sort()
  for (const loc of HOST_LOCALES) {
    assert.ok(STRINGS_UI[loc], 'STRINGS_UI 缺语言包：' + loc)
    assert.deepEqual(Object.keys(STRINGS_UI[loc]).sort(), enKeys, 'client ' + loc + ' 与 client en 键集必须全等')
    assert.ok(HOST_STRINGS[loc], '宿主 STRINGS 缺语言包：' + loc)
    assert.deepEqual(Object.keys(HOST_STRINGS[loc]).sort(), hostEnKeys, 'host ' + loc + ' 与 host en 键集必须全等')
    for (const k of enKeys) {
      const v = STRINGS_UI[loc][k]
      assert.equal(typeof v, 'string', 'client ' + loc + ' ' + k + ' 必须是字符串')
      assert.ok(v.trim().length > 0, 'client ' + loc + ' ' + k + ' 不得空')
      assert.deepEqual(placeholders(v), placeholders(STRINGS_UI.en[k]), 'client ' + loc + ' ' + k + ' 占位符须与 en 一致')
    }
    for (const k of hostEnKeys) {
      assert.ok(HOST_STRINGS[loc][k].trim().length > 0, 'host ' + loc + ' ' + k + ' 不得空')
    }
    assert.ok(STRINGS_UI[loc]['ui.kind.success'] !== STRINGS_UI.en['ui.kind.success'] || loc === 'en', 'client ' + loc + ' kind.success 不得复制英文：' + loc)
  }
})

test('词表卫生：死键 ui.banner.openSystem 已从六语删除（全仓无渲染/测试引用）', () => {
  for (const loc of HOST_LOCALES) {
    assert.equal(Object.prototype.hasOwnProperty.call(STRINGS_UI[loc], 'ui.banner.openSystem'), false, loc + ' 仍残留死键')
  }
})

test('STRINGS_UI: zh 值与改造前关键字面量逐字一致（抽样钉住）', () => {
  assert.equal(STRINGS_UI.zh['ui.row.enabled'], '启用通知提醒')
  assert.equal(STRINGS_UI.zh['ui.savebar.default'], '设置改动会自动保存')
  assert.equal(STRINGS_UI.zh['ui.dnd.title'], '系统免打扰时静音语音/自定义提示音')
  assert.equal(STRINGS_UI.zh['ui.dnd.desc'], '仅影响语音播报与自定义音，不影响通知本身；读取失败时不静音')
  assert.equal(STRINGS_UI.zh['ui.test.desc'], '立刻弹一条示例提醒，只用于确认通知链路；测试通知会绕过静音时段')
  assert.equal(STRINGS_UI.zh['ui.loadFailure.desc'], '设置文件损坏或无法读取，已按默认值加载；保存会重建配置文件')
  assert.equal(STRINGS_UI.zh['ui.mute.ungrouped'], '未分组')
  assert.equal(STRINGS_UI.zh['ui.history.empty'], '还没有通知记录。发生通知后会在这里看到最近 20 条；本机最多保留 200 条、7 天。')
  assert.equal(STRINGS_UI.zh['ui.lang.auto'], '跟随 DSH 全局')
  // P3-3 补钉（2026-12-16）：以下 6 键值以 git HEAD 改造前字面量为准（git show HEAD:plugins/dsh-notification/client.js 核对：
  // '自检超时，请完全退出 DSH 后重试' / '已保存播报音色：' + voice / '系统默认' / '共 ' + n + ' 个对话' / 按钮 '保存'、'取消'）
  assert.equal(STRINGS_UI.zh['ui.timeout.selfcheck'], '自检超时，请完全退出 DSH 后重试')
  assert.equal(STRINGS_UI.zh['ui.voice.saved'], '已保存播报音色：{voice}')
  assert.equal(STRINGS_UI.zh['ui.voice.systemDefault'], '系统默认')
  assert.equal(STRINGS_UI.zh['ui.rename.save'], '保存')
  assert.equal(STRINGS_UI.zh['ui.rename.cancel'], '取消')
  assert.equal(STRINGS_UI.zh['ui.mute.groupCount'], '共 {n} 个对话')
})

// ── 2. resolveEffectiveLocale 映射（合同 §9）──────────────────────────────
const { resolveEffectiveLocale } = new Function(
  'const UI_SUPPORTED_LOCALES = ["zh","en","zh-Hant","ja","ru","ko"];\n' +
  extractFn(src, 'normalizeUiLanguage') + '\n' +
  extractFn(src, 'mapLocaleCandidate') + '\n' +
  extractFn(src, 'resolveEffectiveLocale') + '\nreturn { resolveEffectiveLocale };',
)()

test('resolveEffectiveLocale: 合同映射用例', () => {
  assert.equal(resolveEffectiveLocale('auto', 'zh', []), 'zh')
  assert.equal(resolveEffectiveLocale('auto', 'en', []), 'en')
  assert.equal(resolveEffectiveLocale('auto', 'zh-TW', []), 'zh-Hant')
  assert.equal(resolveEffectiveLocale('auto', 'zh-HK', []), 'zh-Hant')
  assert.equal(resolveEffectiveLocale('auto', 'zh-MO', []), 'zh-Hant')
  assert.equal(resolveEffectiveLocale('auto', 'zh-CN', []), 'zh')
  assert.equal(resolveEffectiveLocale('auto', 'zh-Hant', []), 'zh-Hant')
  assert.equal(resolveEffectiveLocale('auto', 'ja-JP', []), 'ja')
  assert.equal(resolveEffectiveLocale('auto', 'ru-RU', []), 'ru')
  assert.equal(resolveEffectiveLocale('auto', 'fr-FR', []), 'en')
  assert.equal(resolveEffectiveLocale('auto', null, ['ko-KR']), 'ko')
  assert.equal(resolveEffectiveLocale('zh', 'en', ['en-US']), 'zh', '手动优先')
  assert.equal(resolveEffectiveLocale('ja', 'zh', []), 'ja', '手动优先')
  assert.equal(resolveEffectiveLocale('xx', 'en', []), 'en', '非法 manual 按 auto')
  assert.equal(resolveEffectiveLocale('auto', 'ZH-TW', []), 'zh-Hant', '大小写不敏感')
  // 全部空输入的终点：本实现定为 zh（缺省路径保持改造前行为）；有候选但映射不到才回退 en（fr-FR 用例已覆盖）
  assert.equal(resolveEffectiveLocale('auto', null, []), 'zh')
  assert.equal(resolveEffectiveLocale(null, null, null), 'zh')
})

// ── 3. tUi 回退链与占位符语义 ─────────────────────────────────────────────
test('tUi: [生效语言 → (zh-Hant 时) zh → en → key]，缺参保留占位', () => {
  const mk = (loc) => new Function(
    'let uiEffectiveLocale = ' + JSON.stringify(loc) + ';\n' + block + '\n' +
    extractFn(src, 'fmtUiStr') + '\n' + extractFn(src, 'tUi') + '\nreturn tUi;',
  )()
  const tEn = mk('en')
  assert.equal(tEn('ui.kind.success'), 'Task completed')
  assert.equal(tEn('ui.history.showMore', { n: 3 }), 'Show more (3 more)')
  assert.equal(tEn('ui.history.showMore'), 'Show more ({n} more)', '缺参保留占位符')
  const tHant = mk('zh-Hant')
  assert.equal(tHant('ui.kind.success'), '任務完成', 'P2 zh-Hant 自有繁中词条，不再回退简中 zh')
  assert.equal(mk('ja')('ui.kind.success'), 'タスク完了', 'P2 ja 自有日文词条，不再回退 en')
  assert.equal(mk('ru')('ui.kind.success'), STRINGS_UI.ru['ui.kind.success'], 'P2 ru 自有词条')
  assert.ok(mk('ru')('ui.kind.success') !== 'Task completed', 'ru 不得回退英文')
  assert.ok(mk('ko')('ui.kind.success') !== 'Task completed', 'ko 不得回退英文')
  assert.ok(mk('zh-Hant')('ui.kind.success') !== mk('zh')('ui.kind.success'), 'zh-Hant 不得与简中同形回退')
  assert.equal(tEn('ui.nope.key'), 'ui.nope.key', '缺键显示键本身')
})

// ── 4. 源码扫描：全文件不再硬编码中文（P3-2 扩围，2026-12-16）──────────────────
// 检测面：整文件代码行（先剥 // 与 /* */ 注释，注释不算用户可见文案）；命中条件 =
//   连续 ≥2 个 CJK 统一表意字符（[\u3400-\u9fff\uf900-\ufaff]{2,}），或任一 CJK 标点
//   （，。；：、！？「」『』（）【】·…—‘’“”）。单字英文/数字不误报；标点单出现即报，
//   专抓顿号类硬编码分隔符漏网（如 bits.join('、')）。
// 逐项豁免（仅下列四类，理由写死在此，新增豁免须同步在此说明理由）：
//   ① STRINGS 标记块（// === I18N STRINGS BEGIN/END === 之间）：zh/en 双语词条的合法源头。
//   ② _zh 纯函数兜底回退表块（const _zh = { ... }）：tUi/tFn 不可用时的中文兜底镜像块，
//      按花括号深度逐块豁免；块外任何中文不豁免。
//   ③ SafeSettingsView 兜底行（含「设置页渲染失败」）：渲染抛错最后一道防线的兜底提示，
//      tUi 本身若不可用时仍须能显示人话，故保留字面量。
//   ④ 语言中立中点分隔符字面量 ' · '（时间/标题拼接的视觉分隔，zh/en 同形、非文案）：
//      只把该字面量本身从待检代码中剔除，同行其余部分照常检测。
test('源码扫描：全文件（除逐项豁免块外）无硬编码中文串与 CJK 标点', () => {
  const lines = src.split('\n')
  const beginIdx = lines.findIndex((l) => l.includes('// === I18N STRINGS BEGIN ==='))
  const endIdx = lines.findIndex((l) => l.includes('// === I18N STRINGS END ==='))
  assert.ok(beginIdx >= 0 && endIdx > beginIdx, '找不到 STRINGS 标记块边界')
  const offenders = []
  let inBlockComment = false
  let zhBlockDepth = 0
  lines.forEach((line, idx) => {
    if (idx >= beginIdx && idx <= endIdx) return // 豁免①：STRINGS 词表块
    let code = line
    if (inBlockComment) {
      const close = code.indexOf('*/')
      if (close < 0) return
      inBlockComment = false
      code = code.slice(close + 2)
    }
    const trimmed = code.trim()
    if (!trimmed || trimmed.startsWith('//')) return
    if (trimmed.startsWith('/*')) {
      const close = trimmed.indexOf('*/', 2)
      if (close < 0) { inBlockComment = true; return }
      code = trimmed.slice(close + 2)
      if (!code.trim()) return
    }
    code = code.replace(/\/\*.*?\*\//g, '')
    code = code.split(' //')[0]
    if (!code.trim()) return
    if (/const\s+_zh\s*=\s*\{/.test(code) || zhBlockDepth > 0) {
      // 豁免②：_zh 兜底回退表块（按花括号深度跟踪，占位符 {name} 自平衡不影响深度）
      zhBlockDepth = Math.max(0, zhBlockDepth + (code.match(/\{/g) || []).length - (code.match(/\}/g) || []).length)
      return
    }
    if (code.includes('设置页渲染失败')) return // 豁免③：SafeSettingsView 兜底行
    const scanCode = code.split("' · '").join('') // 豁免④：仅剔除中点分隔符字面量本身
    const hasPunct = /[，。；：、！？「」『』（）【】…—‘’“”·]/.test(scanCode)
    const hasRun = /[\u3400-\u9fff\uf900-\ufaff]{2,}/.test(scanCode)
    if (hasPunct || hasRun) offenders.push((idx + 1) + ': ' + line.trim().slice(0, 120))
  })
  assert.deepEqual(offenders, [], '全文件仍有硬编码中文/CJK 标点（豁免见本测试注释①-④）：\n' + offenders.join('\n'))
})

test('合同红线：inject 数组与字体栈', () => {
  assert.ok(src.includes("inject: ['sessions', 'slots', 'locale']"), 'inject 数组只许加已实证在位的 locale（2026-12-16 真机 spike，HANDOFF §0.3.49）')
  assert.ok(src.includes('font-family:system-ui,-apple-system,"SF Pro Text","Segoe UI Variable Text","Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei UI","Microsoft YaHei","Hiragino Kaku Gothic ProN","Yu Gothic UI","Apple SD Gothic Neo","Malgun Gothic","Noto Sans CJK SC","Noto Sans",Arial,sans-serif'), '跨平台字体栈须含 macOS / Windows / Linux 与日韩回退')
})

// ── 5. 无 locale 服务 / 有 locale 服务的假 ctx 真跑（沿用 settings-render 手法）──
const cssNodes = new Map()
const headStub = {
  children: [],
  appendChild(node) { this.children.push(node); if (node.id) cssNodes.set(node.id, node); node.isConnected = true; return node },
}
globalThis.document = {
  getElementById: (id) => cssNodes.get(id) || null,
  createElement: (tag) => ({ tagName: tag, id: '', isConnected: false, textContent: '', appendChild() { }, setAttribute() { } }),
  head: headStub,
  addEventListener() { },
  removeEventListener() { },
  hidden: false,
  visibilityState: 'visible',
  hasFocus: () => true,
}
const makeStorage = () => {
  const memory = new Map()
  return { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) }
}
globalThis.window = {
  __ModuleLoader__: { load(captured) { globalThis.__i18nSpec = captured } },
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
Object.defineProperty(globalThis, 'navigator', { value: { languages: ['zh-CN'], clipboard: { writeText: async () => { } } }, configurable: true })
const response = (payload) => ({ ok: true, status: 200, json: async () => payload })
const BASE_CONFIG = {
  enabled: true, types: [], typesMode: 'all', sounds: {}, choices: ['Notification.IM', 'None'],
  idleEnabled: false, idleMs: 60000, quietStart: '', quietEnd: '', approvalGraceMs: 6000,
  alwaysNotify: false, clickEnabled: false, pauseButtons: false, approvalButtons: false, approveEnabled: false,
  ttsEnabled: false, ttsVoice: '', customSounds: {}, historyEnabled: true, mutedSessions: [],
}
const fetchCalls = []
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url)
  fetchCalls.push({ url: u, method: (opts && opts.method) || 'GET', body: opts && opts.body })
  if (u.includes('/config')) return response(((opts && opts.method) === 'POST') ? { persisted: true } : BASE_CONFIG)
  if (u.includes('/status')) return response({ health: { level: 'ok', title: '通知正常', hint: '', actions: [] }, text: '通知正常' })
  if (u.includes('/voices')) return response({ voices: [] })
  if (u.includes('/history')) return response({ items: [] })
  if (u.includes('/snooze')) return response({ snoozeUntil: 0 })
  return response({})
}
await import(pathToFileURL(CLIENT_PATH).href)
const spec = globalThis.__i18nSpec
assert.ok(spec && typeof spec.factory === 'function', 'client.js 必须通过 __ModuleLoader__.load 注册')

const renderRuntime = { currentInst: null, dirty: false, commitQueue: [] }
const FakeReact = {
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
        const changed = deps === undefined || !slot.deps || deps.length !== slot.deps.length || deps.some((d, i) => !Object.is(d, slot.deps[i]))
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
          if (slot && typeof slot.cleanup === 'function') { try { slot.cleanup() } catch { /* ignore */ } }
        }
      }
    },
  }
}
function collectText(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const c of node) collectText(c, out); return out }
  if (typeof node === 'string') { out.push(node); return out }
  if (typeof node === 'number') { out.push(String(node)); return out }
  if (node.host) for (const c of node.children) collectText(c, out)
  return out
}
const allDisposers = []
function makeCtx(localeSvc) {
  const registered = new Map()
  return {
    registered,
    ctx: {
      effect(fn) { const d = fn(); if (typeof d === 'function') allDisposers.push(d); return d },
      sessions: { list: { getSnapshot: () => ({ byId: {} }) } },
      slots: {
        inject(name, cb) { return cb() },
        register(options, component) { registered.set(options.name + ':' + (options.key || options.id), component); return () => { } },
        entries() { return [] },
      },
      get(name) {
        if (name === 'locale') return localeSvc
        if (name === 'workspaces') return { list: { getSnapshot: () => ({ items: [], archivedSessionIds: [], pinnedSessionIds: [] }) } }
        return undefined
      },
    },
  }
}
after(() => { for (const d of allDisposers) { try { d() } catch { /* ignore */ } } })

test('无 locale 服务：factory/apply 不抛错，默认渲染中文（含界面语言行=跟随 DSH 全局）', async () => {
  const mod = spec.factory((name) => {
    if (name === 'react') return FakeReact
    throw new Error('测试环境未提供模块：' + name)
  })
  const { ctx, registered } = makeCtx(undefined)
  assert.doesNotThrow(() => mod.apply(ctx), '无 locale 服务不得让 apply 抛错')
  const panel = registered.get('settings.section:dsh-notification')
  assert.ok(panel, '设置页必须注册')
  const root = createRoot(panel, {})
  try {
    const tree = await root.settle()
    const text = collectText(tree).join('\n')
    assert.ok(text.includes('启用通知提醒'), '缺省须渲染中文开关文案')
    assert.ok(text.includes('界面语言'), '须渲染新增的界面语言行')
    assert.ok(text.includes('跟随 DSH 全局'), 'auto 选项须显示「跟随 DSH 全局」')
    assert.ok(text.includes('当前生效：简体中文'), '说明行须显示当前生效语言名（navigator zh-CN → zh）')
  } finally { root.unmount() }
})

test('有 locale 服务：register 字典 + 上报 languageEffective + 订阅切换后重渲染英文', async () => {
  const mod = spec.factory((name) => {
    if (name === 'react') return FakeReact
    throw new Error('测试环境未提供模块：' + name)
  })
  const registerCalls = []
  let fakeActive = 'zh'
  let subscribeCb = null
  const localeSvc = {
    register(ns, dict) { registerCalls.push({ ns, dict }); return () => { } },
    bind() { return (k) => k },
    subscribe(fn) { subscribeCb = fn; return () => { } },
    getSnapshot() { return { active: fakeActive } },
  }
  const { ctx, registered } = makeCtx(localeSvc)
  fetchCalls.length = 0
  assert.doesNotThrow(() => mod.apply(ctx))
  assert.equal(registerCalls.length, 1, '须经 effect 注册一次字典')
  assert.equal(registerCalls[0].ns, 'dsh-notification')
  assert.deepEqual(Object.keys(registerCalls[0].dict).sort(), ['en', 'zh'])
  assert.deepEqual(Object.keys(registerCalls[0].dict.zh).sort(), Object.keys(STRINGS_UI.zh).sort())
  assert.ok(subscribeCb, '须订阅语言变化')
  const reportedZh = fetchCalls.filter((c) => c.method === 'POST' && c.url.includes('/config'))
  assert.ok(reportedZh.some((c) => { try { return JSON.parse(c.body).languageEffective === 'zh' } catch { return false } }),
    'apply 后须上报 languageEffective=zh（实际：' + JSON.stringify(reportedZh.map((c) => c.body)) + '）')

  const panel = registered.get('settings.section:dsh-notification')
  const root = createRoot(panel, {})
  try {
    let tree = await root.settle()
    assert.ok(collectText(tree).join('\n').includes('启用通知提醒'), '切换前中文')
    fakeActive = 'en'
    subscribeCb()
    tree = await root.settle()
    const textEn = collectText(tree).join('\n')
    assert.ok(textEn.includes('Enable notification reminders'), '订阅切换后须重渲染英文（实际前 200 字：' + textEn.slice(0, 200) + '）')
    assert.ok(!textEn.includes('启用通知提醒'), '英文界面不得残留中文开关文案')
    const reportedEn = fetchCalls.filter((c) => c.method === 'POST' && c.url.includes('/config'))
    assert.ok(reportedEn.some((c) => { try { return JSON.parse(c.body).languageEffective === 'en' } catch { return false } }),
      '生效语言变化时须上报 languageEffective=en')
  } finally { root.unmount() }
})

// ── 6. P1-1：首报失败不被去重锁死（假 fetch 手法同上）─────────────────────
// 场景：apply 时的 force 上报第一次 reject、第二次非 ok(500)，之后 ok。
// 合同：仅 ok 后才记已报；失败清除标记，故紧随的非 force 调用（订阅回调路径）
// 必须能继续尝试并最终成功；成功后同一 locale 的非 force 调用重新去重。
test('reportLanguageEffective：首报失败（reject/非 ok）后非 force 调用最终成功上报', async () => {
  const mod = spec.factory((name) => {
    if (name === 'react') return FakeReact
    throw new Error('测试环境未提供模块：' + name)
  })
  const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)) }
  const realFetch = globalThis.fetch
  let configPosts = 0
  const bodies = []
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    if (u.includes('/config') && ((opts && opts.method) || 'GET') === 'POST') {
      configPosts++
      bodies.push(opts.body)
      if (configPosts === 1) throw new Error('network down') // reject：网络错
      if (configPosts === 2) return { ok: false, status: 500, json: async () => ({}) } // 非 ok
      return { ok: true, status: 200, json: async () => ({ persisted: true }) }
    }
    return realFetch(url, opts)
  }
  let fakeActive = 'zh'
  let subscribeCb = null
  // 注意：此假服务故意不给 bind —— P3-4(a) 要求 register/subscribe/getSnapshot 齐全即可接入
  const localeSvc = {
    register() { return () => { } },
    subscribe(fn) { subscribeCb = fn; return () => { } },
    getSnapshot() { return { active: fakeActive } },
  }
  const { ctx } = makeCtx(localeSvc)
  try {
    assert.doesNotThrow(() => mod.apply(ctx))
    await flush()
    assert.ok(configPosts >= 1, 'apply 时必须尝试上报（实际 POST 数：' + configPosts + '）')
    assert.ok(subscribeCb, '无 bind 也须订阅语言变化（P3-4a）')
    // 非 force 调用 1：走订阅回调 → refreshUiEffectiveLocale() 非 force 路径
    subscribeCb()
    await flush()
    assert.ok(configPosts >= 2, '首报 reject 后非 force 调用必须重试（实际 POST 数：' + configPosts + '）')
    // 非 force 调用 2：此时应发出并成功（第三次 POST ok）
    subscribeCb()
    await flush()
    assert.ok(configPosts >= 3, '非 ok(500) 后非 force 调用必须再重试并成功（实际 POST 数：' + configPosts + '）')
    const parsed = bodies.map((b) => { try { return JSON.parse(b) } catch { return null } })
    assert.ok(parsed.some((p) => p && p.languageEffective === 'zh'), '成功上报体须 languageEffective=zh（实际：' + JSON.stringify(parsed) + '）')
    for (const p of parsed) {
      if (!p) continue
      assert.deepEqual(Object.keys(p), ['languageEffective'], '上报须为独立 POST，每次 body 只有 languageEffective 一个字段，绝不混入 changed 落盘对象')
    }
    // ok 后去重恢复：同一 locale 的非 force 调用不再新发
    const before = configPosts
    subscribeCb()
    await flush()
    assert.equal(configPosts, before, 'ok 后非 force 同 locale 应去重，不得重复上报')
  } finally { globalThis.fetch = realFetch }
})

// ── 7. P3-4：bind 可选 + 注册标志闭包化（不误清他人、apply 不抛错）──────────
test('locale 接入：register 成功才置位并自毁；already has locale 静默且不 disposer 他人', async () => {
  const mod = spec.factory((name) => {
    if (name === 'react') return FakeReact
    throw new Error('测试环境未提供模块：' + name)
  })
  // 每实例独立 ctx：effect 按 label 捕获 locale cleanup，便于隔离断言；
  // 其余 effect 的 cleanup 一并收集，测试尾部统一回收（focus 心跳 interval 不回收会挂住进程）
  const makeIsolatedCtx = (svc) => {
    let localeCleanup = null
    const restCleanups = []
    const ctx = {
      effect(fn, label) {
        const d = fn()
        if (label === 'dsh-notification: locale' && typeof d === 'function') localeCleanup = d
        else if (typeof d === 'function') restCleanups.push(d)
        return d
      },
      sessions: { list: { getSnapshot: () => ({ byId: {} }) } },
      slots: { inject(name, cb) { return cb() }, register() { return () => { } }, entries() { return [] } },
      get(name) { return name === 'locale' ? svc : undefined },
    }
    return {
      ctx,
      getLocaleCleanup: () => localeCleanup,
      runRestCleanups() { for (const d of restCleanups) { try { d() } catch { /* ignore */ } } restCleanups.length = 0 },
    }
  }
  // 第一实例：注册成功，拿到自己的 disposer
  let ownDisposeCalls = 0
  const svcOk = {
    register() { return () => { ownDisposeCalls++ } },
    subscribe() { return () => { } },
    getSnapshot() { return { active: 'zh' } },
  }
  const a = makeIsolatedCtx(svcOk)
  assert.doesNotThrow(() => mod.apply(a.ctx), '首实例 apply 不得抛错')
  // 第二实例（热重载）：同命名空间已被注册 → register 抛 'already has locale'，须静默视为已注册
  const svcDup = {
    register() { throw new Error('namespace dsh-notification already has locale "zh"') },
    subscribe() { return () => { } },
    getSnapshot() { return { active: 'zh' } },
  }
  const b = makeIsolatedCtx(svcDup)
  assert.doesNotThrow(() => mod.apply(b.ctx), 'already has locale 不得让 apply 抛错')
  const bCleanup = b.getLocaleCleanup()
  assert.equal(typeof bCleanup, 'function', '第二实例须有 locale cleanup')
  assert.doesNotThrow(() => bCleanup())
  assert.equal(ownDisposeCalls, 0, '他人已注册时 cleanup 绝不得 disposer 第一实例的字典')
  // 第三实例：其它抛错 → 不置位、不抛错，其 cleanup 同样不得动他人状态
  const svcBoom = {
    register() { throw new Error('boom') },
    subscribe() { return () => { } },
    getSnapshot() { return { active: 'zh' } },
  }
  const c = makeIsolatedCtx(svcBoom)
  assert.doesNotThrow(() => mod.apply(c.ctx), 'register 其它抛错不得让 apply 抛错')
  const cCleanup = c.getLocaleCleanup()
  assert.equal(typeof cCleanup, 'function', '第三实例须有 locale cleanup')
  assert.doesNotThrow(() => cCleanup())
  assert.equal(ownDisposeCalls, 0, 'register 失败实例 cleanup 不得清他人状态')
  // 第一实例自己的 cleanup 应 disposer 自己的注册恰一次
  const aCleanup = a.getLocaleCleanup()
  assert.equal(typeof aCleanup, 'function', '第一实例须有 locale cleanup')
  aCleanup()
  assert.equal(ownDisposeCalls, 1, '注册成功实例 cleanup 须 disposer 自己恰一次')
  // 回收其余 effect（心跳/横幅等），不留常驻定时器挂住测试进程
  a.runRestCleanups(); b.runRestCleanups(); c.runRestCleanups()
})

// ── 8. P2：四语言包 addLanguage + 单语言 register（顺序/跳过/托管）──────────────
test('P2 locale packs: addLanguage 先行、逐语言注册、ru addLanguage 抛错只跳过 ru、cleanup 全托管', async () => {
  const mod = spec.factory((name) => {
    if (name === 'react') return FakeReact
    throw new Error('测试环境未提供模块：' + name)
  })
  const order = []
  let packDisposeCalls = 0
  const localeSvc = {
    addLanguage(specLang) {
      order.push(['addLanguage', specLang.id, specLang.label, specLang.fallback])
      if (specLang.id === 'ru') throw new Error('invalid language id: ru')
    },
    register(ns, dictOrId, maybeDict) {
      order.push(['register', ns, typeof dictOrId === 'string' ? dictOrId : Object.keys(dictOrId).sort().join('+')])
      if (typeof dictOrId === 'string') {
        assert.equal(ns, 'dsh-notification')
        assert.ok(maybeDict && typeof maybeDict === 'object', '单语言注册须带词表：' + dictOrId)
      }
      return () => { packDisposeCalls++ }
    },
    subscribe() { return () => { } },
    getSnapshot() { return { active: 'zh' } },
  }
  // 沿用本文件 makeIsolatedCtx 式隔离收集（复制最小版，避免依赖上节闭包）
  let localeCleanup = null
  const restCleanups = []
  const ctx = {
    effect(fn, label) {
      const d = fn()
      if (label === 'dsh-notification: locale' && typeof d === 'function') localeCleanup = d
      else if (typeof d === 'function') restCleanups.push(d)
      return d
    },
    sessions: { list: { getSnapshot: () => ({ byId: {} }) } },
    slots: { inject(name, cb) { return cb() }, register() { return () => { } }, entries() { return [] } },
    get(name) { return name === 'locale' ? localeSvc : undefined },
  }
  try {
    assert.doesNotThrow(() => mod.apply(ctx), 'P2 packs 注册不得让 apply 抛错')
    const addCalls = order.filter((o) => o[0] === 'addLanguage')
    assert.deepEqual(addCalls.map((o) => o[1]), ['zh-Hant', 'ja', 'ru', 'ko'], 'addLanguage 顺序与合同一致')
    assert.deepEqual(addCalls[0].slice(2), ['繁體中文', 'zh'], 'zh-Hant label/fallback')
    assert.deepEqual(addCalls[1].slice(2), ['日本語', 'en'], 'ja label/fallback')
    assert.deepEqual(addCalls[3].slice(2), ['한국어', 'en'], 'ko label/fallback')
    const singleRegs = order.filter((o) => o[0] === 'register' && typeof o[2] === 'string' && o[2] !== 'en+zh').map((o) => o[2])
    assert.deepEqual(singleRegs, ['zh-Hant', 'ja', 'ko'], 'ru addLanguage 抛错只跳过 ru，其余照常注册')
    const bulkRegs = order.filter((o) => o[0] === 'register' && o[2] === 'en+zh')
    assert.equal(bulkRegs.length, 1, 'zh/en 基础注册恰一次')
    assert.equal(typeof localeCleanup, 'function', '须有 locale cleanup')
    localeCleanup()
    assert.equal(packDisposeCalls, 4, 'cleanup 须托管 zh/en 与三份 P2 成功注册的 disposer（1+3）')
  } finally {
    for (const d of restCleanups) { try { d() } catch { /* ignore */ } }
  }
})
