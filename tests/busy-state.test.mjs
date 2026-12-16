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
const { ctlDisabled } = new Function(
  extractFn(client, 'inflightOf') + '\n' + extractFn(client, 'ctlDisabled') +
  '\nreturn { ctlDisabled };')()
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

test('源码守卫：共享 checking/busy 已删除，控件按 inflight 集合各自忙碌', () => {
  assert.ok(!/state\.checking/.test(client), '旧的共享状态 state.checking 必须彻底消失')
  assert.ok(!/\bchecking\s*:/.test(client), '不允许再出现 checking 状态字段')
  assert.ok(!/\bstate\.busy\b/.test(client), '单 busy 槽位必须彻底消失（D2 改为 inflight 集合）')
  // 渲染处必须调 controlLabel（唯一真相来源），忙碌标记由 busyMarker 按 kind 决定
  assert.ok(client.includes("controlLabel('primary', busyMarker('primary', state.inflight), primary)"), '主按钮标签必须走 controlLabel')
  assert.ok(client.includes("controlLabel('test', busyMarker('test', state.inflight))"), '发送按钮标签必须走 controlLabel')
  assert.ok(client.includes("controlLabel('export', busyMarker('export', state.inflight))"), '导出按钮标签必须走 controlLabel')
  assert.ok(client.includes("controlLabel('report', busyMarker('report', state.inflight))"), '报告按钮标签必须走 controlLabel')

  // 主按钮的 onClick 只许 startInflight('primary')，不许碰 test
  const mainStart = client.indexOf('const primary = selfCheckPrimary(state.selfCheck)')
  assert.ok(mainStart >= 0, '找不到主按钮渲染块')
  const mainEnd = client.indexOf('})(),', mainStart)
  const main = client.slice(mainStart, mainEnd)
  assert.ok(main.includes("startInflight('primary'"), '主按钮点击必须 startInflight(primary)')
  assert.ok(!main.includes("startInflight('test'"), '主按钮绝不能动 test 的在飞状态（旧缺陷就是这么来的）')
  // 60 秒看门狗只守主按钮的修复路径
  // i18n（2026-12-16）：超时文案走词表 key（zh 值 '自检超时，请完全退出 DSH 后重试' 在 STRINGS_UI）
  assert.ok(main.includes("startInflight('primary', 60000, tUi('ui.timeout.selfcheck')"), '主按钮修复路径要有自己的 60s 看门狗')
  assert.ok(!main.includes('s.checking'), '看门狗不许再引用 checking')

  // 底部发送按钮只 startInflight('test')
  const testBtn = before(client, "controlLabel('test', busyMarker('test', state.inflight))", 1600)
  assert.ok(testBtn.includes("startInflight('test'"), '底部发送按钮必须 startInflight(test)')
  assert.ok(!testBtn.includes("startInflight('primary'"), '底部发送按钮不许动主按钮的在飞状态')

  // 导出 / 报告各自设各自的
  const exportBtn = before(client, "controlLabel('export', busyMarker('export', state.inflight))", 1600)
  assert.ok(exportBtn.includes("startInflight('export'"), '导出按钮必须 startInflight(export)')
  assert.ok(exportBtn.includes("startInflight('export', 30000"), '导出看门狗 30s 独立')
  const reportBtn = before(client, "controlLabel('report', busyMarker('report', state.inflight))", 1600)
  assert.ok(reportBtn.includes("startInflight('report'"), '报告按钮必须 startInflight(report)')

  // 禁用统一由 ctlDisabled 决定（D2：按 inflight 集合）
  assert.ok(!/disabled:\s*state\.busy !== ''/.test(client), '旧的一刀切 disabled 表达式必须消失')
  const ctlUses = (client.match(/ctlDisabled\('/g) || []).length
  assert.ok(ctlUses >= 5, '五个控件都要走 ctlDisabled，实际 ' + ctlUses)
})

// ── D2（发版前复核）：按动作在飞集合，只禁自己；primary↔test 互斥 ──────────
test('ctlDisabled(inflight)：test 在飞 → 导出可点但 test 仍禁；同 kind 重复被挡', () => {
  assert.deepEqual(ctlDisabled('test', { test: true }), true)
  assert.deepEqual(ctlDisabled('export', { test: true, export: true }), true)
  assert.equal(ctlDisabled('test', { test: true, export: true }), true,
    '导出已开始后发送按钮必须仍禁用（旧 busy 槽位被覆盖 = 双发缺陷）')
  assert.equal(ctlDisabled('export', { test: true }), false)
  assert.equal(ctlDisabled('report', { test: true }), false)
  assert.equal(ctlDisabled('primary', { test: true }), true, 'primary 与 test 互斥')
  assert.equal(ctlDisabled('test', { primary: true }), true)
  assert.equal(ctlDisabled('report', { primary: true }), false)
  for (const k of ['primary', 'test', 'export', 'report']) assert.equal(ctlDisabled(k, {}), false, k + ' 空闲时必须可点')
  assert.equal(ctlDisabled('open-settings', { test: true }), false)
})

test('源码守卫：每个请求独立看门狗，只清自己的 kind；90s 兜底仍在', () => {
  assert.ok(client.includes('const watchdogRef = React.useRef({})'), '看门狗按 kind 分别持有')
  assert.ok(client.includes('const clearWatchdog = (kind)'), '每个请求只清自己的计时器')
  assert.ok(client.includes('watchdogRef.current[kind]'), '按 kind 存取看门狗')
  assert.ok(client.includes("finishInflight(kind, { saveError: timeoutMsg"), '超时只 finish 自己的 kind')
  assert.ok(!/\[state\.busy\]/.test(client), '旧的 busy effect 兜底必须删除')
  assert.ok(client.includes('90000'), '90 秒兜底必须保留')
  // disabled 没有视觉反馈 = 用户以为还能点
  assert.ok(client.includes('.dshnotify-save:disabled'), '禁用态要有视觉反馈（opacity/cursor）')
  assert.ok(client.includes('.dshnotify-save:disabled:hover'), '禁用时 hover 不能变亮')
})

