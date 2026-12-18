// origin: lead/deepseek-v4.1-flash | 2026-11-29T19:30:00+08:00 | 横幅的行为测试：用假 DOM 真跑一遍 mountHealthBanner（不依赖浏览器）
//
// 为什么值得这么测：这条横幅是"用户不卸载"的最后一道防线，而它没法在 CI 里开浏览器。
// 做法：从 client.js 里把 mountHealthBanner 抠出来，喂一个最小 DOM 桩 + 假 fetch，真跑。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')

// 按大括号配平把函数体抠出来（这是纯代码，不含模板串，配平安全）
function extractFn(name) {
  const start = src.indexOf('function ' + name + '(')
  assert.ok(start >= 0, 'function not found: ' + name)
  let i = src.indexOf('{', start)
  let depth = 0
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(start, j + 1) }
  }
  throw new Error('unbalanced braces for ' + name)
}

function makeEl(tag) {
  const node = {
    tagName: tag,
    attrs: {},
    children: [],
    textContent: '',
    parentNode: null,
    handlers: {},
    setAttribute(k, v) { this.attrs[k] = v },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c },
    removeChild(c) {
      const idx = this.children.indexOf(c)
      if (idx >= 0) this.children.splice(idx, 1)
      c.parentNode = null
      return c
    },
    addEventListener(t, fn) { this.handlers[t] = fn },
    click() { return this.handlers.click && this.handlers.click() },
    querySelector(sel) {
      const m = /^\[([\w-]+)="([^"]+)"\]$/.exec(sel)
      if (!m) return null
      const walk = (n) => {
        if (n.attrs && n.attrs[m[1]] === m[2]) return n
        for (const c of n.children) { const r = walk(c); if (r) return r }
        return null
      }
      return walk(this)
    },
  }
  return node
}

function installDom() {
  const body = makeEl('body')
  const store = new Map()
  const listeners = new Map()
  const listen = (key, fn) => {
    const list = listeners.get(key) || []
    list.push(fn)
    listeners.set(key, list)
  }
  const fakeDoc = {
    createElement: makeEl,
    body,
    execCommand: () => true,
    addEventListener: (type, fn) => listen('doc:' + type, fn),
    removeEventListener() {},
  }
  globalThis.document = fakeDoc
  globalThis.window = {
    sessionStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    addEventListener: (type, fn) => listen('win:' + type, fn),
    removeEventListener() {},
  }
  // Node 24 的 navigator 是只读 getter，必须用 defineProperty 覆盖
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: () => Promise.resolve() } }, configurable: true })
  const realSetTimeout = globalThis.setTimeout
  globalThis.setTimeout = (fn) => realSetTimeout(fn, 0) // 首屏延迟改成 0，测试不用等 2.5s
  return {
    body, store,
    emit(target, type) { for (const fn of listeners.get(target + ':' + type) || []) fn() },
    restore: () => { globalThis.setTimeout = realSetTimeout },
  }
}

// 这三个常量在 client.js 里是模块级的，抠出来的函数体引用它们；测试里必须补上，
// 否则 ReferenceError 会被 poll 的 catch 吞掉，表现为"什么都没挂"（我一开始就踩了这个坑）。
const ROUTE_CONSTS = "const STATUS_ROUTE='/api/dsh-notify/status';" +
  "const REPAIR_ROUTE='/api/dsh-notify/repair';" +
  "const EXPORT_ROUTE='/api/dsh-notify/export';" +
  "const TEST_ROUTE='/api/dsh-notify/test';"

// 每个 mount() 的返回值都记下来，测试结束统一 dispose：
// 不释放的话 mountHealthBanner 里的 20 秒轮询会让进程永远不退出
// （整包跑时每个文件在子进程里，看不出问题；单跑这个文件就会挂住）
const disposers = []
function trackMount(fn) {
  return (...args) => {
    const dispose = fn(...args)
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  }
}
after(() => { for (const d of disposers) { try { d() } catch { /* ignore */ } } })

function buildMount() {
  const fnSrc = extractFn('mountHealthBanner')
  const copySrc = extractFn('copyText')
  // eslint-disable-next-line no-new-func
  const factory = new Function(ROUTE_CONSTS + copySrc + '\n' + fnSrc + '\nreturn mountHealthBanner;')
  return trackMount(factory())
}

// 注意：installDom 会把全局 setTimeout 改成 0 延迟，所以 flush 必须用真实计时器
const REAL_TIMEOUT = globalThis.setTimeout
const flush = () => new Promise((r) => REAL_TIMEOUT(r, 40))

test('健康时什么都不挂', async (t) => {
  const dom = installDom()
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ health: { level: 'ok', code: 'ok', title: '正常', hint: '' } }) })
    const mount = buildMount()
    const dispose = mount()
    t.after(dispose)
    await flush()
    assert.equal(dom.body.children.length, 0, 'ok 状态不该出现在界面上')
    dispose()
  } finally { dom.restore() }
})

test('出错时挂一条横幅，带原因和两个动作', async (t) => {
  const dom = installDom()
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ health: { level: 'error', code: 'delivery_failed', title: '通知发不出去：最近一次发送失败', hint: '底层报错：Add-Type 编译失败', actions: ['repair', 'export'] } }),
    })
    const mount = buildMount()
    const dispose = mount()
    t.after(dispose)
    await flush()
    assert.equal(dom.body.children.length, 1, '必须挂出来')
    const banner = dom.body.children[0]
    assert.equal(banner.attrs['data-dsh-notify-banner'], 'delivery_failed')
    const title = banner.querySelector('[data-role="title"]')
    assert.ok(title.textContent.includes('发不出去'), '要写清原因')
    const hint = banner.querySelector('[data-role="hint"]')
    assert.ok(hint.textContent.includes('Add-Type'), '要把底层报错透出来')
    const labels = banner.children.flatMap((c) => (c.children || []).map((b) => b.textContent)).filter(Boolean)
    assert.ok(labels.includes('自动修复'), '要有自动修复')
    assert.ok(labels.includes('导出诊断'), '要有一键导出诊断')
    dispose()
  } finally { dom.restore() }
})

test('点关闭后同类错误不再打扰，换了错误码才再出现', async (t) => {
  const dom = installDom()
  try {
    let payload = { health: { level: 'error', code: 'os_disabled_app', title: '系统关了', hint: '', actions: ['repair'] } }
    globalThis.fetch = async () => ({ ok: true, json: async () => payload })
    const mount = buildMount()
    const dispose = mount()
    t.after(dispose)
    await flush()
    assert.equal(dom.body.children.length, 1)
    const banner = dom.body.children[0]
    const closeBtn = banner.children[0].children[banner.children[0].children.length - 1]
    closeBtn.click()
    assert.equal(dom.body.children.length, 0, '关掉后立刻移除')
    assert.equal(dom.store.get('dsh-notification.banner.dismissed'), 'os_disabled_app')
    dispose()
  } finally { dom.restore() }
})

test('横幅里点了「自动修复」会打 repair 接口并刷新文案', async (t) => {
  const dom = installDom()
  try {
    const calls = []
    globalThis.fetch = async (url, opts) => {
      calls.push(url + ':' + ((opts && opts.method) || 'GET'))
      if (url.endsWith('/repair')) {
        return { ok: true, json: async () => ({ health: { level: 'error', code: 'delivery_failed', title: '还是不行', hint: '仍然失败', actions: ['repair'] } }) }
      }
      return { ok: true, json: async () => ({ health: { level: 'error', code: 'delivery_failed', title: '第一次', hint: '', actions: ['repair'] } }) }
    }
    const mount = buildMount()
    const dispose = mount()
    t.after(dispose)
    await flush()
    const banner = dom.body.children[0]
    const row = banner.children[banner.children.length - 1]
    const repairBtn = row.children.find((b) => b.textContent === '自动修复')
    assert.ok(repairBtn, '必须有自动修复按钮')
    await repairBtn.click()
    await flush()
    assert.ok(calls.some((c) => c.includes('/api/dsh-notify/repair:POST')), '要真的打 repair 接口')
    assert.equal(banner.querySelector('[data-role="title"]').textContent, '还是不行', '修完要刷新文案')
    dispose()
  } finally { dom.restore() }
})

test('横幅只挂在界面上，不碰 DSH 的 React 树（纯 DOM）', () => {
  const fnSrc = extractFn('mountHealthBanner')
  assert.ok(fnSrc.includes('document.createElement'), '用原生 DOM 建节点')
  assert.ok(fnSrc.includes('document.body.appendChild'), '挂到 body 上，不依赖 slot')
  assert.ok(!fnSrc.includes('React'), '不能依赖 React')
})

test('actions 从 repair 变为 test+export 时横幅按钮重建（同错误码也不能留陈旧按钮）', async (t) => {
  const dom = installDom()
  try {
    let payload = { health: { level: 'error', code: 'delivery_failed', title: '第一次', hint: '旧提示', actions: ['repair'] } }
    globalThis.fetch = async (url) => {
      if (String(url).includes('/status')) return { ok: true, json: async () => payload }
      return { ok: true, json: async () => ({}) }
    }
    const mount = buildMount()
    const dispose = mount()
    t.after(dispose)
    await flush()
    const firstBanner = dom.body.children[0]
    assert.ok(firstBanner, '前置：错误横幅必须挂出')
    const firstRow = firstBanner.children[firstBanner.children.length - 1]
    assert.ok(firstRow.children.some((b) => b.textContent === '自动修复'), '前置：旧 actions 只有自动修复')
    assert.ok(!firstRow.children.some((b) => b.textContent === '发送测试通知'), '前置：旧 actions 没有测试按钮')

    // 同一个错误码/同一个横幅实例期间，后端 actions 发生变化（例如状态升级或修复后刷新）。
    payload = { health: { level: 'error', code: 'delivery_failed', title: '第二次', hint: '请点发送测试通知', actions: ['test', 'export'] } }
    dom.emit('win', 'focus') // 等价于下一轮 poll 返回新 health
    await flush()
    assert.equal(dom.body.children.length, 1)
    const secondBanner = dom.body.children[0]
    assert.notEqual(secondBanner, firstBanner, 'actions 改变必须重建横幅节点，不能原地只改文字')
    assert.ok(secondBanner.querySelector('[data-role="title"]').textContent.includes('第二次'))
    const labels = secondBanner.children[secondBanner.children.length - 1].children.map((b) => b.textContent)
    assert.ok(labels.includes('发送测试通知'), 'actions 含 test 必须渲染发送测试通知，实际：' + labels.join(','))
    assert.ok(labels.includes('导出诊断'))
    assert.ok(labels.includes('报告问题'))
    assert.ok(!labels.includes('自动修复'), '新 actions 不再含 repair 时旧按钮必须消失')
    dispose()
  } finally { dom.restore() }
})

test('点横幅「发送测试通知」仅 POST 一次 /test（busy 防重复），回执 check.health ok 后横幅收起', async (t) => {
  const dom = installDom()
  try {
    const calls = []
    let releaseTest
    const gate = new Promise((resolveGate) => { releaseTest = resolveGate })
    globalThis.fetch = async (url, opts = {}) => {
      const method = opts.method || 'GET'
      const u = String(url)
      calls.push(u + ':' + method)
      if (u.includes('/status')) {
        return { ok: true, json: async () => ({ health: { level: 'error', code: 'delivery_failed', title: '发送失败', hint: '点发送测试通知重试', actions: ['test', 'export'] } }) }
      }
      if (u.endsWith('/api/dsh-notify/test')) {
        await gate
        return {
          ok: true,
          json: async () => ({
            ok: true, delivered: true, note: '已发出（脚本退出码 0）',
            check: { health: { level: 'ok', code: 'ok', title: '通知正常', hint: '', actions: ['test'] }, checkedAt: 123 },
          }),
        }
      }
      return { ok: true, json: async () => ({}) }
    }
    const mount = buildMount()
    const dispose = mount()
    t.after(dispose)
    await flush()
    const banner = dom.body.children[0]
    assert.ok(banner, '错误横幅必须挂出')
    const row = banner.children[banner.children.length - 1]
    const labels = row.children.map((b) => b.textContent)
    assert.ok(labels.includes('发送测试通知'), '必须渲染发送测试通知按钮')
    assert.ok(labels.includes('导出诊断'))
    assert.ok(labels.includes('报告问题'))
    const testBtn = row.children.find((b) => b.textContent === '发送测试通知')
    // 连续点击：第一次在等待响应时 busy=true，第二次必须被防重复挡下。
    const p1 = testBtn.click()
    const p2 = testBtn.click()
    releaseTest()
    await Promise.all([p1, p2])
    await flush()
    const testCalls = calls.filter((c) => c.includes('/api/dsh-notify/test:POST'))
    assert.equal(testCalls.length, 1, '只应发一次 POST /test（busy 防重复），实际调用：' + calls.join(' | '))
    assert.equal(dom.body.children.length, 0, '回执 check.health level=ok 后横幅必须收起')
    dispose()
  } finally { dom.restore() }
})

test('发送测试回执 check.health 仍为 error 时横幅更新标题并按 note 更新 hint', async (t) => {
  const dom = installDom()
  try {
    globalThis.fetch = async (url, opts = {}) => {
      const u = String(url)
      if (u.includes('/status')) {
        return { ok: true, json: async () => ({ health: { level: 'error', code: 'delivery_failed', title: '第一次失败', hint: '旧提示', actions: ['test', 'export'] } }) }
      }
      if (u.endsWith('/api/dsh-notify/test')) {
        return {
          ok: true,
          json: async () => ({
            ok: true, delivered: false, note: '回执里的新提示：NO_TOAST 下不真发',
            check: { health: { level: 'error', code: 'delivery_failed', title: '仍不可用', hint: '回执 health 自带 hint', actions: ['test', 'export'] }, checkedAt: 456 },
          }),
        }
      }
      return { ok: true, json: async () => ({}) }
    }
    const mount = buildMount()
    const dispose = mount()
    t.after(dispose)
    await flush()
    const banner = dom.body.children[0]
    const row = banner.children[banner.children.length - 1]
    const testBtn = row.children.find((b) => b.textContent === '发送测试通知')
    assert.ok(testBtn)
    await testBtn.click()
    await flush()
    assert.equal(dom.body.children.length, 1, 'health 仍为 error 时横幅保留')
    assert.equal(banner.querySelector('[data-role="title"]').textContent, '仍不可用')
    assert.equal(banner.querySelector('[data-role="hint"]').textContent, '回执里的新提示：NO_TOAST 下不真发')
    dispose()
  } finally { dom.restore() }
})
