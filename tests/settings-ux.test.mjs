// origin: code-fix/deepseek-v4.1-flash | 2026-11-30T17:20:00+08:00 | P2-A 设置页 UX 回归：保存反馈位置/忙碌最小化/横幅记忆/秒数越界提示/历史空态/免打扰过滤/TTS 文案
//
// 这些修复都在 client.js（Host 接口与配置形状不变）。测试策略：纯逻辑用 extractFn 真执行，
// 结构类改动用源码守卫（client 没有浏览器可跑，banner.test 是唯一用假 DOM 的特例）。
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

const here = dirname(fileURLToPath(import.meta.url))
const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')
// D3：身份回退真值表直接跑 selfcheck 纯函数（不用 Host 进程）
const { shouldFallbackToOwnIdentity } = await import('../selfcheck.js')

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
const load = (...names) => new Function(
  names.map(n => extractFn(client, n)).join('\n') + '\nreturn { ' + names.join(', ') + ' };',
)()
const {
  ctlDisabled, canStartInflight, busyMarker, withoutInflight, inflightOf, clampGrace, filterMuteGroups, normalizeTimeInput, deliveryStateLine, filterHistoryItems, selfCheckColor,
} = load('ctlDisabled', 'canStartInflight', 'busyMarker', 'withoutInflight', 'inflightOf', 'clampGrace', 'filterMuteGroups', 'normalizeTimeInput', 'deliveryStateLine', 'filterHistoryItems', 'selfCheckColor')
// install 记忆函数引用模块级常量 INSTALL_DISMISSED_KEY，测试里补上同一个字面量（源码守卫另测 key）
const { installDismissToken, readInstallDismissed, writeInstallDismissed } = new Function(
  "const INSTALL_DISMISSED_KEY = 'dsh-notification.install-dismissed';" +
  extractFn(client, 'installDismissToken') + '\n' +
  extractFn(client, 'readInstallDismissed') + '\n' +
  extractFn(client, 'writeInstallDismissed') +
  '\nreturn { installDismissToken, readInstallDismissed, writeInstallDismissed };',
)()

// ── 1. 忙碌禁用：按动作在飞集合（D2，2026-11-30 发版前复核） ────────────────
test('ctlDisabled：自己 kind 在飞才禁自己；primary↔test 互斥；export/report 互不阻塞', () => {
  for (const k of ['primary', 'test', 'export', 'report']) {
    assert.equal(ctlDisabled(k, { [k]: true }), true, k + ' 自己的请求在飞要禁')
  }
  assert.equal(ctlDisabled('export', { test: true }), false, '发送在飞时导出诊断仍可点')
  assert.equal(ctlDisabled('report', { test: true }), false, '发送在飞时报告问题仍可点')
  assert.equal(ctlDisabled('export', { primary: true }), false, '修复在飞时导出仍可点')
  assert.equal(ctlDisabled('primary', { test: true }), true, 'primary 与 test 串行（都触碰系统/投递）')
  assert.equal(ctlDisabled('test', { primary: true }), true)
  assert.equal(ctlDisabled('report', { primary: true }), false)
  for (const k of ['primary', 'test', 'export', 'report']) assert.equal(ctlDisabled(k, {}), false, k + ' 空闲时必须可点')
  assert.equal(ctlDisabled('open-settings', { test: true }), false, '打开系统设置不该被发送阻塞')
  // D2 核心场景：test 在飞 → 点导出（busy 不会被覆盖）→ test 仍然禁、同 kind 重复仍被拦
  const afterExportStarted = { test: true, export: true }
  assert.equal(ctlDisabled('test', afterExportStarted), true, '导出开始后发送按钮必须仍然禁用')
  assert.equal(ctlDisabled('export', afterExportStarted), true, '导出自己也不可连点')
  assert.equal(ctlDisabled('primary', afterExportStarted), true, 'primary 与 test 互斥')
  assert.equal(ctlDisabled('report', afterExportStarted), false)
})

test('canStartInflight：同 kind 幂等拦下；请求结束只移除自己（D2 并发守卫）', () => {
  assert.equal(canStartInflight('test', {}), true)
  assert.equal(canStartInflight('test', { test: true }), false, '同 kind 在飞时重复触发必须被拦（幂等）')
  assert.equal(canStartInflight('test', { primary: true }), false, 'primary 在飞时 test 不能开始')
  assert.equal(canStartInflight('primary', { test: true }), false)
  assert.equal(canStartInflight('export', { test: true }), true, '发送在飞不影响导出')
  assert.equal(canStartInflight('export', { export: true }), false)
  assert.equal(canStartInflight('report', { export: true }), true)
  assert.equal(canStartInflight('open-settings', { test: true }), true)
})

test('withoutInflight / busyMarker：每个请求只清自己的在飞状态，标签只看自己', () => {
  assert.deepEqual(withoutInflight({ test: true, export: true }, 'export'), { test: true },
    '导出结束不能把还在飞的 test 清掉（旧看门狗互相清理的缺陷）')
  assert.deepEqual(withoutInflight({ test: true }, 'test'), {})
  assert.deepEqual(withoutInflight(null, 'test'), {})
  assert.equal(busyMarker('test', { test: true }), 'test')
  assert.equal(busyMarker('export', { test: true }), '', '别的动作在飞时不能给自己贴忙碌文案')
  assert.equal(busyMarker('primary', { test: true }), '', 'test 在飞时主按钮保持静态标签')
  assert.equal(busyMarker('primary', { primary: true }), 'primary')
  assert.equal(inflightOf({ export: true }, 'export'), true)
  assert.equal(inflightOf(null, 'test'), false)
})

// ── 2. 审批等待秒数：上限不放宽，但超界要给可见提示 ───────────────────────
test('clampGrace：120 → 60 且提示"0 表示关闭；最多 60 秒，已按 60 秒保存"；合法值静默', () => {
  const over = clampGrace('120', 60)
  assert.equal(over.value, 60, '上限仍是 60（Host 与 120s 令牌语义不放宽）')
  assert.ok(over.notice.includes('0 表示关闭'), '要说明 0 的语义，别再写"允许 2–60"这种与 0 矛盾的表述：' + over.notice)
  assert.ok(over.notice.includes('最多 60 秒'), '实际：' + over.notice)
  assert.ok(over.notice.includes('已按 60 秒保存'), '要明确告诉用户实际保存值')
  assert.ok(!over.notice.includes('允许 2–60'), '旧的矛盾表述必须消失')

  assert.deepEqual(clampGrace('45', 60), { value: 45, notice: '' })
  assert.deepEqual(clampGrace('60', 60), { value: 60, notice: '' })
  // D5（发版前复核）：旧断言 {value:60, notice: clampGrace(...).notice} 恒真（拿自己比自己），
  // 改为校验提示关键词：61 也要落到 60 并给出与 0 语义一致的提示。
  const over61 = clampGrace('61', 60)
  assert.equal(over61.value, 60)
  assert.ok(over61.notice.includes('0 表示关闭'), '实际：' + over61.notice)
  assert.ok(over61.notice.includes('60 秒'), '实际：' + over61.notice)
  assert.ok(over61.notice.includes('已按 60 秒保存'))
  // 非数字 / 留空 / 负值落 0，但必须提示（体验官 P3-1：0=立即弹，与"留空"直觉相反，不能静默）
  assert.deepEqual(clampGrace('abc', 60), { value: 0, notice: '未填写数字，已按 0 秒保存（0 表示立即弹通知）' })
  assert.deepEqual(clampGrace('', 60), { value: 0, notice: '未填写数字，已按 0 秒保存（0 表示立即弹通知）' })
  assert.deepEqual(clampGrace('-5', 60), { value: 0, notice: '不能为负数，已按 0 秒保存' })
})

// ── 3. 安装自检横幅记忆：token = testedAt；localStorage 往返 ───────────────
test('installDismissToken：testedAt 优先，缺失时回退 pluginVersion → legacy（任何报告都关得掉）', () => {
  assert.equal(installDismissToken(null), '')
  // 2026-11-30 复核 N3：报告缺 testedAt 时旧实现返回空串 → 「知道了」写空 = 横幅永远关不掉。
  assert.equal(installDismissToken({}), 'legacy', '兜底必须有非空 token')
  assert.equal(installDismissToken({ pluginVersion: '0.5.10' }), 'v:0.5.10', '有版本号用版本号')
  assert.equal(installDismissToken({ testedAt: '', pluginVersion: '0.5.10' }), 'v:0.5.10', '空 testedAt 也回退')
  assert.equal(installDismissToken({ testedAt: 0, pluginVersion: '0.5.10' }), '0', '0 是合法 testedAt，优先于版本号')
  assert.equal(installDismissToken({ testedAt: 1796000000000 }), '1796000000000')
  assert.notEqual(installDismissToken({ testedAt: 1 }), installDismissToken({ testedAt: 2 }), '新报告的 token 必须不同')
  // 不变量：只要 install 是对象，token 就不能为空（否则「知道了」等于没记）
  for (const install of [{}, { pluginVersion: '' }, { testedAt: null, pluginVersion: null }, { testedAt: '', pluginVersion: '' }]) {
    assert.ok(installDismissToken(install).length > 0, 'token 不能为空：' + JSON.stringify(install))
  }
})

test('readInstallDismissed / writeInstallDismissed：localStorage 往返，不可用时 fail-open', () => {
  const store = new Map()
  const prev = globalThis.window
  globalThis.window = { localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  } }
  try {
    assert.equal(readInstallDismissed(), '', '没有记录时返回空串（旧行为：显示横幅）')
    writeInstallDismissed('12345')
    assert.equal(store.get('dsh-notification.install-dismissed'), '12345', 'key 必须定死')
    assert.equal(readInstallDismissed(), '12345')
    writeInstallDismissed('')
    assert.equal(readInstallDismissed(), '', '清空 token = 下次仍显示')
  } finally {
    globalThis.window = prev
  }
  // localStorage 抛错（隐私模式/禁用）→ fail-open，不崩、返回空
  globalThis.window = { localStorage: { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') } } }
  try {
    assert.equal(readInstallDismissed(), '')
    assert.doesNotThrow(() => writeInstallDismissed('x'))
  } finally {
    globalThis.window = prev
  }
})

// ── 4. 免打扰列表过滤（纯前端）────────────────────────────────────────────
const GROUPS = [
  { key: 'w1', workspace: 'DSH-Notification', sessions: [{ id: 's1', title: '修复通知样式' }, { id: 's2', title: 'Docs' }] },
  { key: 'w2', workspace: '健身', sessions: [{ id: 's3', title: '训练计划' }] },
]
test('filterMuteGroups：按工作区/会话名过滤，支持中文与大小写，空查询原样返回', () => {
  assert.deepEqual(filterMuteGroups(GROUPS, ''), GROUPS, '空查询不改变列表')
  assert.deepEqual(filterMuteGroups(GROUPS, '   '), GROUPS)
  // 工作区命中 → 保留整组
  assert.equal(filterMuteGroups(GROUPS, 'notification').length, 1)
  assert.equal(filterMuteGroups(GROUPS, 'notification')[0].workspace, 'DSH-Notification')
  // 会话名命中 → 只保留命中的会话（组名也保留）
  const bySession = filterMuteGroups(GROUPS, 'docs')
  assert.equal(bySession.length, 1)
  assert.deepEqual(bySession[0].sessions.map(s => s.id), ['s2'])
  // 中文
  assert.equal(filterMuteGroups(GROUPS, '训练')[0].key, 'w2')
  // 无命中
  assert.deepEqual(filterMuteGroups(GROUPS, '不存在的名字'), [])
  assert.deepEqual(filterMuteGroups(null, 'x'), [])
  assert.deepEqual(filterMuteGroups(GROUPS, 'DSH'), filterMuteGroups(GROUPS, 'dsh'), '大小写不敏感')
})

test('deliveryStateLine：状态行常驻去向只拼有证据的部分（Tier-1）', () => {
  assert.equal(deliveryStateLine(null), '')
  // 数据缺失时也常驻显示（横幅未知/门控关），不再整行消失——用户反馈看不到此行后的修正；
  // 无证据就是未知（红队 B9），不能声称 Windows 默认值「开」。
  assert.equal(deliveryStateLine({}), '横幅：未知 · 系统免打扰联动：关 · 上条：还没发过')
  const full = deliveryStateLine({
    systemState: { appBanner: true, globalToasts: true },
    dnd: { active: false },
    lastDelivery: { ok: true, at: Date.UTC(2026, 11, 13, 3, 32) },
  })
  assert.ok(full.includes('横幅：开'), full)
  assert.ok(full.includes('系统免打扰：关'), full)
  assert.ok(full.includes('上条：已发送'), full)
  // 红队 M29：globalToasts=true 时绝不能说「全局通知：关」（条件取反会被抓住）
  assert.equal(full.includes('全局通知'), false, 'globalToasts=true 不应出现全局通知告警：' + full)
  assert.ok(deliveryStateLine({ systemState: { globalToasts: false } }).includes('全局通知：关'), 'globalToasts=false 必须告警')
  const bad = deliveryStateLine({ systemState: { appBanner: false }, lastDelivery: { ok: false, timeout: true, at: Date.UTC(2026, 11, 13, 3, 32) } })
  assert.ok(bad.includes('横幅：关') && bad.includes('超时失败'), bad)
  const supp = deliveryStateLine({ lastDelivery: { ok: false, suppressed: true } })
  assert.ok(supp.includes('被系统拒绝'), supp)
  const unknownDnd = deliveryStateLine({ dnd: { active: null } })
  assert.ok(unknownDnd.includes('系统免打扰：未知'), unknownDnd)
  assert.ok(client.includes('deliveryStateLine(state.selfCheck)'), '渲染处必须调用状态行纯函数')
  assert.ok(client.includes("setAttribute('data-role', 'delivery')"), '浮动横幅必须带去向行')
  // 评审成套配色：主按钮黑白反色令牌（浅黑深白，与 DSH 原生一致）、状态次级按钮描边式、重试钮有样式
  assert.ok(client.includes('background:var(--dsw-alias-label-primary,#0f1115)'), '主按钮必须是中性反色令牌而非饱和蓝')
  assert.ok(client.includes("className: 'dshnotify-save', disabled: ctlDisabled('primary'"), '状态行主操作保持主按钮（与其余次级拉开层级）')
  assert.ok(client.includes('.dshnotify-savebar-retry{'), '保存条重试按钮必须有样式规则')
  assert.ok(client.includes('dshnotify-statusdot'), '状态色必须是小圆点而非整段绿字（评审）')
  assert.ok(client.includes('dshnotify-save-plain'), '状态行动作按钮必须是次级样式（评审）')
  assert.ok(client.includes('render(d.health, d)'), '横幅轮询必须把整份 payload 交给渲染（去向行数据源）')
})

test('filterHistoryItems：类型/关键词筛选（Tier-1），空筛选原样透传', () => {
  const items = [
    { kind: 'success', title: '任务完成 · DSH', subtitle: '一轮结束', sessionId: 's1' },
    { kind: 'approval', title: '需要批准 · Bash', subtitle: '将执行命令', sessionId: 's2' },
    { kind: 'error', title: '出错 · Docs', subtitle: '登录失效', sessionId: 's3' },
  ]
  assert.deepEqual(filterHistoryItems(items, 'all', ''), items)
  assert.deepEqual(filterHistoryItems(items, 'approval', '').map(i => i.kind), ['approval'])
  assert.deepEqual(filterHistoryItems(items, '', 'docs').map(i => i.kind), ['error'], '标题大小写不敏感')
  assert.deepEqual(filterHistoryItems(items, '', 'S2').map(i => i.kind), ['approval'], '会话 id 可搜')
  assert.deepEqual(filterHistoryItems(items, 'success', '登录'), [], '类型与关键词同时命中才保留')
  assert.deepEqual(filterHistoryItems(null, 'all', ''), [])
  assert.ok(client.includes("filterHistoryItems(state.historyItems, state.historyKindFilter, state.historyQuery)"), '渲染处必须走纯函数过滤')
})

test('normalizeTimeInput：H:mm/HH:mm/HHmm 归一化，非法回空（自绘时间输入）', () => {
  assert.equal(normalizeTimeInput('9:30'), '09:30')
  assert.equal(normalizeTimeInput('9:5'), '09:05', '分钟一位也要归一化（体验官 P3-2）')
  assert.equal(normalizeTimeInput('22:00'), '22:00')
  assert.equal(normalizeTimeInput('930'), '09:30')
  assert.equal(normalizeTimeInput('2200'), '22:00')
  assert.equal(normalizeTimeInput('7'), '07:00')
  assert.equal(normalizeTimeInput('00:05'), '00:05')
  assert.equal(normalizeTimeInput(''), '')
  assert.equal(normalizeTimeInput('24:00'), '')
  assert.equal(normalizeTimeInput('12:60'), '')
  assert.equal(normalizeTimeInput('abc'), '')
})

// ── 5. 源码守卫：结构与文案改动都在位 ───────────────────────────────────
test('设置页 CSS 热重载会更新内容而不是跳过', () => {
  assert.ok(!client.includes('if (document.getElementById(SETTINGS_CSS_ID)) return'))
  assert.ok(client.includes('if (!style.isConnected) document.head.appendChild(style)'))
})

test('persisted=false 不推进保存基线（失败字段下次重试）', () => {
  assert.ok(client.includes("const persisted = !(d && d.persisted === false)"))
  assert.ok(client.includes('if (persisted) {'), '基线推进必须在 persisted 判断之后')
  assert.ok(client.includes('baselineRef.current = mergedBase'), '基线推进必须是叶子合并后的 mergedBase')
})
test('保存反馈条：吸顶提示且空闲静默折叠不占位', () => {
  assert.ok(client.includes("className: 'dshnotify-savebar'"), '反馈条节点必须存在')
  assert.ok(client.includes('role: \'status\''), '反馈条要可被读屏识别')
  assert.ok(client.includes('.dshnotify-header-card{'), '紧凑头部卡片必须存在')
  assert.ok(client.includes('position:sticky;top:0'), '非空闲反馈条必须吸顶可见')
  assert.ok(client.includes('.dshnotify-savebar[data-idle="true"]'), '空闲态保存条必须静默折叠隐藏')
  assert.ok(client.includes("role: 'status'"), '反馈条要可被读屏识别')
  // i18n（2026-12-16）：缺省文案走词表 key（zh 值 '设置改动会自动保存' 在 STRINGS_UI）
  assert.ok(client.includes("state.saveError || state.stickyNote || state.autoStatus || tUi('ui.savebar.default')"), '三态文案（+stickyNote 常驻态，体验官 P3-4）')
  assert.ok(!/position:\s*'sticky',\s*bottom:\s*0/.test(client), '旧的页底 sticky（无效实现）必须删除')
  assert.ok(client.includes('}, 2500)'), '成功反馈 2.5s 自动隐')
})

test('自定义音非法路径：错误就近显示在输入框下（红字），不再塞进全局反馈', () => {
  assert.ok(client.includes('customSoundError'), '需要独立的就近错误状态')
  assert.ok(client.includes("className: 'dshnotify-inline-error'"), '输入框下方红字')
  assert.ok(!client.includes("saveError: '路径无效"), '非法路径不许再写全局 saveError（会跑到别处）')
})

test('审批秒数：内联提示用 clampGrace，输入框 max 仍为 60', () => {
  assert.ok(/clampGrace\([^,]+,\s*60\)/.test(client), '输入必须过 clampGrace')
  assert.ok(client.includes("className: 'dshnotify-inline-warn'"), '超界提示必须可见')
  assert.ok(client.includes('max: 60'), '上限 60 不得放宽')
})

test('历史：空态 + 明示最近 20 条/200 条/7 天 + 显示更多', () => {
  assert.ok(client.includes('还没有通知记录'), '空列表要有空态')
  assert.ok(client.includes('这里显示最近 '), '必须明示当前显示条数（随展开更新，体验官 P3-5）')
  assert.ok(client.includes('最多保留 200 条 / 7 天'), '保留策略要写清')
  assert.ok(client.includes('显示更多'), '超过 20 条要有"显示更多"')
  assert.ok(client.includes('state.historyShown'), '分页展示条数要可增')
})

test('免打扰：过滤框 + 收起全部对话，默认折叠语义与既有断言不冲突', () => {
  assert.ok(client.includes('搜索工作区或会话名'), '过滤输入框')
  assert.ok(client.includes('收起全部对话'), '一键收起全部对话按钮（评审改名：收的是对话不是工作区）')
  assert.ok(client.includes('filterMuteGroups(allGroups, state.muteFilter)'), '过滤必须走纯函数')
  assert.ok(client.includes('暂未获取到会话'), '原有空态文案保留（per-session-mute 测试依赖）')
  assert.ok(client.includes('没有匹配的工作区或会话'), '过滤无命中要单独提示')
  assert.ok(client.includes('writeMuteExpanded({})'), '全部收起要清空展开记忆')
})

test('语音与自定义音：严格渐进披露（TTS 关闭隐藏控件）+ 统一说明保留语音优先规则', () => {
  assert.ok(client.includes('只播放语音播报，自定义音被忽略'), '同时开启规则说明')
  assert.ok(client.includes("ttsEffectiveAvailable && state.ttsEnabled && h('div', { className: 'dshnotify-row' }"), 'TTS 关闭隐藏朗读语音与语速控件')
  assert.ok(!client.includes('disabled: !state.ttsEnabled'), '不再渲染被禁用的下拉/滑杆')
  assert.ok(!client.includes("tUi('ui.voice.disabledHint')"), '不再重复渲染禁用提示')
  assert.ok(client.includes("tUi('ui.audio.customNote')"), '统一自定义音频说明必须在 customAudio 分组顶部渲染')
})

test('忙碌禁用：五个控件统一走 ctlDisabled，90 秒兜底保留', () => {
  for (const kind of ['primary', 'test', 'export', 'report', 'open-settings']) {
    assert.ok(client.includes("ctlDisabled('" + kind + "'"), '缺 ctlDisabled(' + kind + ')')
  }
  assert.ok(!/disabled:\s*state\.busy !== ''/.test(client), '旧的一刀切 disabled 表达式必须消失')
  assert.ok(!/\bstate\.busy\b/.test(client), '单 busy 槽位必须彻底消失（改为 inflight 集合）')
  assert.ok(client.includes('90000'), '90 秒兜底必须保留')
})

// ── D2（发版前复核）：按动作在飞集合 + 每请求独立看门狗 ─────────────────────
test('D2：请求生命周期用 inflight 集合，start/finish 都只动自己的 kind', () => {
  assert.ok(client.includes('const inflightRef = React.useRef({})'), '需要同步镜像挡住同一 tick 连点')
  assert.ok(client.includes('const watchdogRef = React.useRef({})'), '每个 kind 一个看门狗槽位')
  assert.ok(client.includes('const startInflight = (kind, timeoutMs, timeoutMsg)'), '统一 start 入口')
  assert.ok(client.includes('if (!canStartInflight(kind, inflightRef.current)) return false'),
    'start 要用 canStartInflight 做幂等/互斥守卫')
  assert.ok(client.includes("const finishInflight = (kind, patch = {})"), '统一 finish 入口')
  assert.ok(client.includes('withoutInflight(s.inflight, kind)'), 'finish 只移除自己的 kind')
  assert.ok(client.includes('const clearWatchdog = (kind)'), '看门狗按 kind 独立清理')
  assert.ok(client.includes('watchdogRef.current[kind]'), '看门狗按 kind 持有')
  // 每个请求都在 start 时显式声明自己的超时与文案（不再共用一个全局 effect）
  for (const [kind, ms] of [['export', '30000'], ['test', '90000'], ['report', '90000']]) {
    assert.ok(client.includes("startInflight('" + kind + "', " + ms), kind + ' 必须有独立看门狗 ' + ms)
  }
  // i18n（2026-12-16）：超时文案走词表 key（zh 值 '自检超时，请完全退出 DSH 后重试' 在 STRINGS_UI）
  assert.ok(client.includes("startInflight('primary', 60000, tUi('ui.timeout.selfcheck')"), '主按钮修复路径 60s 看门狗')
  assert.ok(!/\[state\.busy\]/.test(client), '旧的 busy effect 兜底必须删除')
})

// ── D4（发版前复核）：/test 成功写历史后重拉，空态不再骗人 ──────────────────
test('D4：/test 成功后调用 refreshHistory 重拉 HISTORY_ROUTE（两条测试路径都覆盖）', () => {
  assert.ok(client.includes('const refreshHistory = () => {'), '需要 refreshHistory helper')
  assert.ok(client.includes("fetch(HISTORY_ROUTE, { headers: { accept: 'application/json' } })"), '要真的重拉历史')
  const calls = (client.match(/refreshHistory\(\)/g) || []).length
  assert.ok(calls >= 2, '主按钮 test 路径 + 底部发送路径都要重拉，实际 ' + calls + ' 处')
  assert.ok(client.includes('// D4：测试通知会写历史'), '主按钮路径要重拉')
  assert.ok(client.includes('// D4：/test 写入了历史'), '底部发送路径要重拉')
})

// ── D3（发版前复核）：host 回退把全局禁用/组策略判定放在 !shortcut 之前 ─────
test('D3 shouldFallbackToOwnIdentity：全局禁用/组策略即使无快捷方式也不回退', () => {
  const f = shouldFallbackToOwnIdentity
  // 🔴 核心：无快捷方式 + 全局禁用/组策略 → 不得回退（换身份没用，白写注册表/快捷方式）
  for (const setting of ['DisabledForUser', 'DisabledByGroupPolicy']) {
    assert.equal(f({ identityMode: 'host', probe: { setting, shortcut: null } }), false, setting + ' 不得回退')
    assert.equal(f({ identityMode: 'host', probe: { setting, shortcut: null, appEnabled: 0 } }), false)
    assert.equal(f({ identityMode: 'host', probe: { setting, shortcut: 'C:\\x\\DSH.lnk' } }), false)
  }
  // 其它情况保持原语义
  assert.equal(f({ identityMode: 'host', probe: { setting: 'Enabled', shortcut: null } }), true, '宿主快捷方式缺失仍要补自有身份')
  assert.equal(f({ identityMode: 'host', probe: { setting: 'NoIdentity', shortcut: null } }), true)
  assert.equal(f({ identityMode: 'host', probe: { setting: 'DisabledForApplication', shortcut: null } }), true)
  assert.equal(f({ identityMode: 'host', probe: { setting: 'DisabledByManifest', shortcut: null } }), true)
  assert.equal(f({ identityMode: 'host', probe: { setting: 'DisabledByFancyNewPolicy', shortcut: null } }), true)
  assert.equal(f({ identityMode: 'own', probe: { setting: 'DisabledForUser', shortcut: null } }), false, '非 host 一律不回退')
  assert.equal(f({ identityMode: 'host', probe: { setting: 'DisabledForUser', shortcut: null, timedOut: true } }), false, '超时合成 state 不判定')
  assert.equal(f({ identityMode: 'host', probe: { setting: 'DisabledForUser', shortcut: null, error: 'x' } }), false)
})

test('安装横幅：知道了 → 写 localStorage token；新 token 才再显示', () => {
  assert.ok(client.includes("const INSTALL_DISMISSED_KEY = 'dsh-notification.install-dismissed'"), 'key 必须定死')
  assert.ok(client.includes('writeInstallDismissed(installToken)'), '点知道了要持久化 token')
  assert.ok(client.includes('state.installDismissed !== installToken'), '只有新报告 token 才重新显示')
  assert.ok(client.includes('installDismissed: readInstallDismissed()'), '初始 state 要从 localStorage 读')
})

// ── B9 / B10（2026-12-12）：/test 绕过静音时段的界面标注 + 设置文件损坏常驻提示 ──
test('B9：示例提醒行如实标注"测试通知会绕过静音时段"（只改文案，不改 /test 行为）', () => {
  assert.ok(client.includes('立刻弹一条示例提醒，只用于确认通知链路；测试通知会绕过静音时段'),
    '示例提醒行必须补上"绕过静音时段"的如实提示')
  assert.ok(!client.includes('测试通知会绕过静音时段！'), '文案不带感叹号')
  // 行为不动：仍是 TEST_ROUTE 的 POST，只读断言在 test-route.test.mjs 里另测
  assert.ok(client.includes("fetch(TEST_ROUTE, { method: 'POST' })"), '/test 调用方式不变')
})

test('B10：设置文件损坏 → 两处入口共用的设置页显示常驻提示；保存成功后清除', () => {
  assert.ok(client.includes('settingsLoadFailure: null'), '初始 state 要有该字段')
  assert.ok(client.includes("d.settingsLoadFailure && typeof d.settingsLoadFailure.reason === 'string'"),
    'GET 快照只接受合法形状的 settingsLoadFailure')
  assert.ok(client.includes('state.settingsLoadFailure && h('), '读到失败态要条件渲染常驻提示')
  assert.ok(client.includes('设置文件损坏或无法读取，已按默认值加载；保存会重建配置文件'), '提示文案要如实')
  assert.ok(client.includes('role: \'status\''), '提示要能被读屏识别')
  const hits = (client.match(/settingsLoadFailure/g) || []).length
  assert.ok(hits >= 4, '初始 state / GET 合并 / 保存成功清除 / 渲染 四处都要处理，实际 ' + hits)
})

// ── 发布后遗留排查（2026-12-16）：F7/F8/F11/F13 客户端侧 ─────────────────────
test('F11：selfCheckColor 兜底链最终默认 warn（不再默认绿），health/level 优先不变', () => {
  const WARN = 'var(--dsw-alias-state-warn-primary,#b26a00)'
  const OK = 'var(--dsw-alias-state-success-primary,#1a7f37)'
  assert.equal(selfCheckColor({}), WARN, 'health 与 level 都缺失时必须落 warn，不得默认绿')
  assert.equal(selfCheckColor({ health: {}, level: undefined }), WARN)
  assert.equal(selfCheckColor({ level: 'ok' }), OK, 'sc.level=ok 仍绿（兜底链第二级不变）')
  assert.equal(selfCheckColor({ health: { level: 'ok' }, level: 'error' }), OK, 'health.level 优先于 sc.level')
  assert.equal(selfCheckColor(null), 'inherit')
  assert.ok(client.includes("const level = (sc.health && sc.health.level) || sc.level || 'warn'"), '源码兜底链必须钉死为 warn')
  assert.ok(!client.includes("|| sc.level || 'ok'"), '旧默认绿必须消失')
})

test('F13：deliveryStateLine quietNow=true 时拼「静音时段：生效中」段，false/缺失不拼（与免打扰门控段并存）', () => {
  const on = deliveryStateLine({ quietNow: true })
  assert.ok(on.includes('静音时段：生效中'), on)
  assert.ok(on.includes('系统免打扰联动：关'), '门控段必须仍在、不得混淆：' + on)
  assert.ok(!deliveryStateLine({ quietNow: false }).includes('静音时段'), 'quietNow=false 不得显示静音时段段')
  assert.ok(!deliveryStateLine({}).includes('静音时段'), '缺 quietNow 不得显示')
})

test('F7：重新检查走 POST REPAIR 强制自检→拉 /status，「已重新检查」只在 repair 回执后，失败走 recheckFailed', () => {
  const checkStart = client.indexOf("if (primary.kind === 'check')")
  assert.ok(checkStart >= 0, '找不到重新检查分支')
  const checkEnd = client.indexOf("if (primary.kind === 'test')", checkStart)
  const seg = client.slice(checkStart, checkEnd)
  assert.ok(seg.includes('fetch(REPAIR_ROUTE'), '重新检查必须先 POST REPAIR_ROUTE')
  assert.ok(seg.indexOf('fetch(REPAIR_ROUTE') < seg.indexOf('fetch(STATUS_ROUTE'), '必须 repair 在前、/status 拉取在后')
  assert.ok(seg.includes('method: \'POST\''), 'repair 必须 POST')
  assert.ok(seg.includes("tUi('ui.status.recheckFailed')"), 'repair 失败必须显示 recheckFailed')
  assert.ok(seg.indexOf("tUi('ui.status.rechecked')") > seg.indexOf('fetch(REPAIR_ROUTE'), '已重新检查文案只能出现在 repair 之后')
  assert.ok(seg.includes("finishInflight('primary'"), 'busy 必须保持到回执才 finish')
})

test('F8：两处历史拉取都读 readFailed；清空按 persisted=false 保留列表并提示 clearFailed', () => {
  const rfHits = (client.match(/d\.readFailed === true/g) || []).length
  assert.ok(rfHits >= 2, '挂载拉取 + refreshHistory 两处都要读 readFailed，实际 ' + rfHits)
  assert.ok(client.includes('historyReadFailed: false'), '初始 state 要有 historyReadFailed')
  assert.ok(client.includes("state.historyReadFailed ? tUi('ui.history.readFailedNotice') : tUi('ui.history.empty')"),
    '空列表且 readFailed 时须显示告警行而非空态文案')
  const clearStart = client.indexOf("body: JSON.stringify({ op: 'clear' })")
  assert.ok(clearStart >= 0, '找不到清空历史请求')
  const clearSeg = client.slice(clearStart, clearStart + 900)
  assert.ok(clearSeg.includes('d.persisted === false'), '清空必须等待并检查 persisted')
  assert.ok(clearSeg.includes("tUi('ui.history.clearFailed')"), 'persisted=false 必须提示 clearFailed')
  const falseBranch = clearSeg.slice(clearSeg.indexOf('d.persisted === false'), clearSeg.indexOf('historyItems: []'))
  assert.ok(!falseBranch.includes('historyItems: []'), 'persisted=false 分支绝不能先清空列表')
})

test('F13：settingsApplyFailed / firstRunWriteFailed 在状态行区域各显常驻提示（status 与 config 两源）', () => {
  assert.ok(client.includes("tUi('ui.loadFailure.applyFailed')"), '状态行须渲染 applyFailed 提示')
  assert.ok(client.includes("tUi('ui.firstRunWriteFailed')"), '状态行须渲染 firstRunWriteFailed 提示')
  assert.ok(client.includes('state.selfCheck.settingsApplyFailed === true'), '须读 status payload 的 settingsApplyFailed')
  assert.ok(client.includes('state.selfCheck.firstRunWriteFailed === true'), '须读 status payload 的 firstRunWriteFailed')
  assert.ok(client.includes('state.settingsApplyFailed === true'), '须读 config 快照的 settingsApplyFailed')
  assert.ok(client.includes('state.firstRunWriteFailed === true'), '须读 config 快照的 firstRunWriteFailed')
})

test('F13：snooze 行到期后 +1s 自动重渲染定时器，卸载清理在位', () => {
  assert.ok(client.includes('const snoozeTimer = React.useRef(null)'), 'snooze 定时器须用 ref 持有（沿用既有 timer 模式）')
  assert.ok(client.includes('}, [state.snoozeUntil])'), '到期刷新 effect 须以 snoozeUntil 为依赖')
  assert.ok(client.includes('Math.max(0, until - Date.now()) + 1000'), '须在到期后 +1s 触发')
  assert.ok(client.includes('if (snoozeTimer.current) clearTimeout(snoozeTimer.current)'), '卸载/清理须清 snooze 定时器')
})
