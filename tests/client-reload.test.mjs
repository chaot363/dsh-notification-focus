// origin: code-fixer | 2026-12-17T18:50:00+08:00 | task-17 回归：真实 client.js 作为 classic script 在同一 vm realm 二次求值必须仍能注册（修 HMR 顶层 const/let 二次声明 SyntaxError → loaded without registering）
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const PACKAGE_JSON = JSON.parse(readFileSync(resolve(here, '..', 'package.json'), 'utf8'))
const PACKAGE_NAME = PACKAGE_JSON.name // '@local/dsh-notification' (私有) 或 'dsh-notification-focus' (公开镜像)
const CLIENT_PATH = resolve(here, '..', 'client.js')
const CLIENT_SOURCE = readFileSync(CLIENT_PATH, 'utf8')

/**
 * 给「只执行顶层以完成 __ModuleLoader__.load 注册」的 classic script 提供最小浏览器桩。
 * 不调用 factory（factory 的 ctx/React 注入由 settings-render / i18n-client 等测试真跑）；
 * 这里专门验证 DSH client HMR 的二次求值路径。每次执行用全新 context，避免跨用例状态污染。
 */
function makeSandbox(loaded) {
  const noop = () => {}
  const storage = { getItem: () => null, setItem: noop, removeItem: noop, clear: noop }
  const eventTarget = { addEventListener: noop, removeEventListener: noop, dispatchEvent: noop }
  const win = {
    __ModuleLoader__: {
      load(spec) {
        loaded.push(spec)
      },
    },
    addEventListener: noop,
    removeEventListener: noop,
    dispatchEvent: noop,
    localStorage: storage,
    sessionStorage: storage,
    navigator: { languages: ['zh-CN'], language: 'zh-CN' },
    location: { href: 'http://localhost/' },
    innerHeight: 800,
    innerWidth: 1200,
    getComputedStyle: () => ({ overflowY: 'visible' }),
    open: noop,
    Event: class EventStub {
      constructor(type) { this.type = type }
    },
  }
  const doc = {
    hidden: false,
    visibilityState: 'visible',
    hasFocus: () => true,
    ...eventTarget,
    getElementById: () => null,
    createElement: () => ({ style: {}, id: '', isConnected: false, appendChild: noop, setAttribute: noop }),
    head: { appendChild: noop },
    body: { appendChild: noop },
    querySelector: () => null,
    querySelectorAll: () => [],
  }
  return {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    window: win,
    document: doc,
    navigator: win.navigator,
    location: win.location,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    addEventListener: noop,
    removeEventListener: noop,
    Event: win.Event,
    localStorage: storage,
    sessionStorage: storage,
  }
}

test('HMR 二次求值：真实 client.js 在同一 vm context 以 classic script 连续执行两次都能注册 ' + PACKAGE_NAME, () => {
  const loaded = []
  const context = vm.createContext(makeSandbox(loaded))
  const runClassicScript = (code, filename) => vm.runInContext(code, context, { filename })

  // 第 1 次求值 = 首次加载；第 2 次求值 = DSH HMR 检测到文件修改后在同一主 realm 再执行新 rev。
  // 第二次用追加了注释的副本，模拟「不同 rev 的 client.js」。
  const rev2 = CLIENT_SOURCE + '\n// simulated HMR revision 2\n'
  assert.doesNotThrow(() => runClassicScript(CLIENT_SOURCE, 'client.js'), '首次执行不应抛错（含 SyntaxError）')
  assert.equal(loaded.length, 1, '首次执行必须调用一次 window.__ModuleLoader__.load')
  assert.doesNotThrow(() => runClassicScript(rev2, 'client.hmr-rev2.js'), '同一 context 第二次 classic script 求值不得抛 SyntaxError')
  assert.equal(loaded.length, 2, '第二次执行也必须调用 window.__ModuleLoader__.load（否则即 loaded without registering）')
  for (let i = 0; i < 2; i++) {
    assert.equal(loaded[i] && loaded[i].id, PACKAGE_NAME, '第 ' + (i + 1) + ' 次注册 id 必须是 ' + PACKAGE_NAME)
    assert.equal(typeof (loaded[i] && loaded[i].factory), 'function', '第 ' + (i + 1) + ' 次注册 factory 必须是函数')
  }
  assert.notEqual(loaded[1], loaded[0], '二次求值应得到新的注册对象')
  assert.notEqual(loaded[1].factory, loaded[0].factory, '二次求值应得到新的 factory（供 loader 替换旧 rev）')
  // IIFE 内顶层 const 不再泄漏进共享 realm 的词法环境（旧形态会留下 FOCUS_ROUTE 并导致重声明）。
  assert.equal(vm.runInContext('typeof FOCUS_ROUTE', context), 'undefined', '顶层 FOCUS_ROUTE 不应泄漏到共享 realm')
})

test('旧形态自检：把真实文件只在内存里剥掉 IIFE 包装 → 首次注册成功，第二次同 context 执行抛 SyntaxError 且 load 不再执行', () => {
  const openRe = /^;\(\(\) => \{\n/m
  const closeRe = /\n\}\)\(\)\s*$/
  assert.match(CLIENT_SOURCE, openRe, '前置：client.js 应由 ;(() => { 箭头 IIFE 包住（防护移除时此自检会提醒）')
  assert.match(CLIENT_SOURCE, closeRe, '前置：client.js 末尾应由 })() 收尾')
  const legacy = CLIENT_SOURCE.replace(openRe, '').replace(closeRe, '\n')
  assert.equal(openRe.test(legacy), false, '自检脚本应已剥掉开头包装')
  assert.equal(closeRe.test(legacy), false, '自检脚本应已剥掉结尾包装')

  const loaded = []
  const context = vm.createContext(makeSandbox(loaded))
  vm.runInContext(legacy, context, { filename: 'client.legacy.js' })
  assert.equal(loaded.length, 1, '旧形态首次执行可注册（与真实 DSH 首次加载一致）')
  let err = null
  try {
    vm.runInContext(legacy, context, { filename: 'client.legacy.hmr-rev2.js' })
  } catch (e) { err = e }
  assert.ok(err, '旧形态第二次同 context classic script 求值必须抛错（否则本回归的 vm 模型失效）')
  assert.equal(err.name, 'SyntaxError')
  assert.match(err.message, /FOCUS_ROUTE/)
  assert.match(err.message, /already been declared/)
  assert.equal(loaded.length, 1, '第二次 SyntaxError 发生在求值期，__ModuleLoader__.load 不会执行 → 即 loaded without registering 根因')
})
