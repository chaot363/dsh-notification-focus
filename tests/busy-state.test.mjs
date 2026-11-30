// origin: fix-busy/deepseek-v4.1-flash | 2026-11-30T09:40:00+08:00 | 0.5.8 回归：每个按钮只为自己的点击显示"进行中"
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

const here = dirname(fileURLToPath(import.meta.url))
const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')

// 与 selfcheck.test.mjs 同一个取函数方式：把纯逻辑从 client.js 抠出来真执行，而不是只匹配字符串。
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
const { busyLabelFor, controlLabel } = new Function(
  extractFn(client, 'busyLabelFor') + '\n' + extractFn(client, 'controlLabel') +
  '\nreturn { busyLabelFor, controlLabel };')()
const TEST_PRIMARY = { kind: 'test', label: '发送测试通知' }

// ── 纯逻辑：标签的唯一真相来源 ─────────────────────────────────────────────
test('点底部「发送」时顶栏主按钮必须保持「发送测试通知」', () => {
  // 用户截图里的缺陷：底部发送在飞，顶栏却写「修复中…」（旧版按 primary.kind 推忙碌文案）
  assert.equal(controlLabel('primary', 'test', TEST_PRIMARY), '发送测试通知')
  // 同一时刻，底部按钮自己显示进行中
  assert.equal(controlLabel('test', 'test', TEST_PRIMARY), '发送中…')
  assert.equal(controlLabel('test', '', TEST_PRIMARY), '发送')
})

test('busyLabelFor 按主按钮语义给忙碌文案', () => {
  assert.equal(busyLabelFor('test'), '发送中…')
  assert.equal(busyLabelFor('check'), '检查中…')
  assert.equal(busyLabelFor('repair'), '修复中…')
  assert.equal(busyLabelFor('global'), '修复中…')
})

test('主按钮只有自己点击时才进入忙碌文案', () => {
  assert.equal(controlLabel('primary', 'primary', TEST_PRIMARY), '发送中…')
  assert.equal(controlLabel('primary', 'primary', { kind: 'check', label: '重新检查' }), '检查中…')
  assert.equal(controlLabel('primary', 'primary', { kind: 'repair', label: '自动修复' }), '修复中…')
  assert.equal(controlLabel('primary', 'primary', { kind: 'global', label: '打开系统通知' }), '修复中…')
  // 空闲时永远是它自己的标签，不按 kind 编造
  assert.equal(controlLabel('primary', '', { kind: 'repair', label: '自动修复' }), '自动修复')
  assert.equal(controlLabel('primary', '', { kind: 'check', label: '重新检查' }), '重新检查')
})

test('导出/报告只改自己的标签，主按钮与测试按钮都不受影响', () => {
  assert.equal(controlLabel('export', 'export', TEST_PRIMARY), '导出中…')
  assert.equal(controlLabel('export', '', TEST_PRIMARY), '导出诊断')
  assert.equal(controlLabel('report', 'report', TEST_PRIMARY), '准备中…')
  assert.equal(controlLabel('report', '', TEST_PRIMARY), '报告问题')
  // 别的控件在飞时，它们仍显示自己的静态标签
  assert.equal(controlLabel('primary', 'export', TEST_PRIMARY), '发送测试通知')
  assert.equal(controlLabel('primary', 'report', TEST_PRIMARY), '发送测试通知')
  assert.equal(controlLabel('test', 'export', TEST_PRIMARY), '发送')
})

// ── 源码守卫：状态字段与渲染都必须按"自己做自己的" ─────────────────────────
function before(src, marker, len) {
  const i = src.indexOf(marker)
  assert.ok(i >= 0, '源码里找不到：' + marker)
  return src.slice(Math.max(0, i - len), i)
}

test('源码守卫：共享 checking 已删除，四个控件各设各的 busy', () => {
  assert.ok(!/state\.checking/.test(client), '旧的共享状态 state.checking 必须彻底消失')
  assert.ok(!/\bchecking\s*:/.test(client), '不允许再出现 checking 状态字段')
  // 渲染处必须调 controlLabel（唯一真相来源），不再散落三元表达式
  assert.ok(client.includes("controlLabel('primary', state.busy, primary)"), '主按钮标签必须走 controlLabel')
  assert.ok(client.includes("controlLabel('test', state.busy)"), '发送按钮标签必须走 controlLabel')
  assert.ok(client.includes("controlLabel('export', state.busy)"), '导出按钮标签必须走 controlLabel')
  assert.ok(client.includes("controlLabel('report', state.busy)"), '报告按钮标签必须走 controlLabel')

  // 主按钮的 onClick 只许设 'primary'，不许碰 'test'
  const mainStart = client.indexOf('const primary = selfCheckPrimary(state.selfCheck)')
  assert.ok(mainStart >= 0, '找不到主按钮渲染块')
  const mainEnd = client.indexOf('})(),', mainStart)
  const main = client.slice(mainStart, mainEnd)
  assert.ok(main.includes("busy: 'primary'"), '主按钮点击必须设 busy=primary')
  assert.ok(!main.includes("busy: 'test'"), '主按钮绝不能设 busy=test（旧缺陷就是这么来的）')
  // 60 秒看门狗只守主按钮的修复路径
  assert.ok(main.includes("s.busy === 'primary'"), '主按钮看门狗必须判 busy=primary 再清')
  assert.ok(!main.includes('s.checking'), '看门狗不许再引用 checking')

  // 底部发送按钮只设 'test'
  const testBtn = before(client, "controlLabel('test', state.busy)", 1200)
  assert.ok(testBtn.includes("busy: 'test'"), '底部发送按钮必须设 busy=test')
  assert.ok(!testBtn.includes("busy: 'primary'"), '底部发送按钮不许动主按钮的 busy')

  // 导出 / 报告各自设各自的
  const exportBtn = before(client, "controlLabel('export', state.busy)", 1200)
  assert.ok(exportBtn.includes("busy: 'export'"), '导出按钮必须设 busy=export')
  assert.ok(exportBtn.includes("s.busy === 'export'"), '导出看门狗必须判 busy=export 再清')
  const reportBtn = before(client, "controlLabel('report', state.busy)", 1200)
  assert.ok(reportBtn.includes("busy: 'report'"), '报告按钮必须设 busy=report')

  // 会发请求的按钮在忙时都要 disabled（防连点）
  const disabledCount = (client.match(/disabled: state\.busy !== ''/g) || []).length
  assert.ok(disabledCount >= 4, '四个动作按钮都要在忙时 disabled，实际 ' + disabledCount)
})

test('源码守卫：busy 有 90 秒全局兜底，禁用态有视觉反馈', () => {
  // 兜底只清"当时那个值"，否则会把后一次操作的 busy 误清
  assert.ok(client.includes('s.busy === armed'), '兜底必须只清当时那个 busy 值')
  assert.ok(client.includes('90000'), '兜底超时应为 90 秒')
  assert.ok(client.includes('}, [state.busy])'), '兜底必须跟随 busy 重新计时')
  // disabled 没有视觉反馈 = 用户以为还能点
  assert.ok(client.includes('.dshnotify-save:disabled'), '禁用态要有视觉反馈（opacity/cursor）')
  assert.ok(client.includes('.dshnotify-save:disabled:hover'), '禁用时 hover 不能变亮')
})

