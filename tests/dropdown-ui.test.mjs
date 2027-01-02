// origin: subagent/dropdown-fix | 2026-12-06T13:05+08:00 | task-53 回归护栏：两处原生 select 换自绘下拉（公开仓 issue #1 第 2 点「下拉弹层白底」）
//
// 背景（公开仓 issue #1 第 2 点「下拉弹层白底」，2026-12-06 干净重启后真机复现；公开仓并无 issue #2）：深色主题下提示音下拉弹层是
// Chromium/Electron 的**原生菜单**，只跟 nativeTheme 走，页面 CSS / color-scheme 改不动：
// 弹层 #FFFFFF 白底、未选项 #F9FAFB 近白字（不可读）、选中行 #99C8FF。
// 唯一可靠修法 = 换成组件内自绘下拉（button 触发器 + role=listbox/option 弹层，不 portal）。
//
// 这组测试是纯静态断言（读 client.js 文本），不启动 DSH、不碰设置：
//   a) 不再渲染原生 select/option；
//   b) .dshnotify-menu 弹层存在，背景/描边/圆角/阴影/文字全走 DSH 主题 token，限高 280px 可滚；
//   c) role=listbox/option 与 aria-haspopup/expanded/selected 齐备；
//   d) 两处下拉都走同一个 selectControl 渲染；TTS 禁用态与提示文案保留；
//   e) 提示音选中仍调用 previewSound 且不 await；
//   f) 键盘（方向键/Home/End/Enter/Space/Escape）与点外部关闭都在位；
//   g) 状态只加在 SettingsView 现有 state（openSelect/selectActive），不新增 hooks/子组件。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const client = readFileSync(join(resolve(here, '..'), 'client.js'), 'utf8').replace(/\r\n/g, '\n')

// 取 injectSettingsCss() 里注入的整段设置页 CSS（唯一 style.textContent = ` 模板字符串）。
function settingsCss(src) {
  const marker = 'style.textContent = `'
  const start = src.indexOf(marker)
  assert.ok(start > 0, '找不到设置页 CSS 注入点 style.textContent = `…`')
  const from = start + marker.length
  const end = src.indexOf('`', from)
  assert.ok(end > from, '设置页 CSS 模板字符串未闭合')
  return src.slice(from, end)
}
function ruleBody(src, selector) {
  const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}')
  const m = re.exec(src)
  assert.ok(m, '缺少 CSS 规则 ' + selector)
  return m[1]
}
const css = settingsCss(client)

test('自绘下拉：client.js 不再渲染原生 select/option（公开仓 issue #1 第 2 点根因）', () => {
  assert.ok(!client.includes("h('select'"), '还有原生 select 渲染（深色弹层会白底）')
  assert.ok(!client.includes("h('option'"), '还有原生 option 渲染')
  assert.ok(!client.includes('<select'), '源码里仍出现 select 标签')
  assert.ok(!client.includes('<option'), '源码里仍出现 option 标签')
  assert.ok(!client.includes('createPortal'), '下拉必须留在组件内渲染，不能 portal 到 body')
})

test('自绘下拉：.dshnotify-menu 弹层规则用有效主题 token（深色不再白底）', () => {
  const menu = ruleBody(css, '.dshnotify-menu')
  assert.ok(menu.includes('position:absolute'), '弹层必须绝对定位在触发器下方，实际：' + menu)
  assert.ok(menu.includes('background:var(--dsw-alias-bg-layer-3,'), '弹层底色必须走 bg-layer-3（深色 #2C2C2E 一带），实际：' + menu)
  assert.ok(menu.includes('border:.5px solid var(--dsw-alias-border-l4,'), '弹层描边必须走 border-l4，实际：' + menu)
  assert.ok(menu.includes('border-radius:var(--dsw-radius-md,'), '弹层圆角必须走 radius-md，实际：' + menu)
  assert.ok(menu.includes('box-shadow:var(--dsw-elevation-prominent,'), '弹层阴影必须走 elevation-prominent（深色靠描边分离），实际：' + menu)
  assert.ok(menu.includes('color:var(--dsw-alias-label-primary,'), '弹层文字必须走 label-primary，实际：' + menu)
  assert.ok(menu.includes('max-height:340px'), '弹层要高限 340px（9 项可见），实际：' + menu)
  // P2-2：菜单方向/高度按窗口与滚动容器双侧空间计算，不能只看窗口
  assert.ok(client.includes('menuMetrics'), '必须按容器感知计算菜单方向')
  assert.ok(client.includes('selectMenuMaxH'), '选中高度后限高必须回写到渲染')
  assert.ok(menu.includes('overflow:auto'), '弹层要能滚动，实际：' + menu)
  assert.ok(/\bz-index:60\b/.test(menu), '弹层 z-index 必须高于行/保存条，实际：' + menu)
  // 触发器沿用既有 .dshnotify-select；禁用态 opacity 0.55
  const trigger = ruleBody(css, '.dshnotify-select:disabled')
  assert.ok(trigger.includes('opacity:.55'), '禁用态触发器要置灰，实际：' + trigger)
  const arrow = ruleBody(css, '.dshnotify-select-arrow')
  assert.ok(arrow.includes('var(--dsw-alias-label-tertiary,'), '箭头颜色要走主题 token，实际：' + arrow)
})

test('自绘下拉：选项 hover/高亮/选中态用主题 token，无硬编码字体粗细', () => {
  const option = ruleBody(css, '.dshnotify-option')
  assert.ok(option.includes('color:var(--dsw-alias-label-primary,'), '选项文字色必须走主题 token，实际：' + option)
  assert.ok(option.includes("background:transparent"), '选项默认透明底（不能默认白底），实际：' + option)
  const hover = ruleBody(css, '.dshnotify-option:hover,.dshnotify-option-active')
  assert.ok(hover.includes('background:var(--dsw-alias-interactive-bg-hover,'), 'hover/键盘高亮必须走 interactive-bg-hover，实际：' + hover)
  const current = ruleBody(css, '.dshnotify-option-current')
  assert.ok(current.includes('var(--dsw-alias-state-business-primary,'), '当前选中项要用 business-primary 标记，实际：' + current)
  // 用户偏好：不要 500/600 字重（CJK 会渲染成 700，行高抖动）——选中态改用 ✓ 标记。
  assert.ok(!css.includes('font-weight:500') && !css.includes('font-weight:600'), '下拉 CSS 不许用 500/600 字重')
  assert.ok(client.includes('✓'), '选中项要有 ✓ 标记（替代加粗）')
})

test('自绘下拉：role=listbox/option 与 aria 属性齐备（可被读屏识别）', () => {
  for (const needle of [
    "'aria-haspopup': 'listbox'",
    "'aria-expanded':",
    "'aria-controls':",
    "'aria-activedescendant':",
    "role: 'listbox'",
    "role: 'option'",
    "'aria-selected':",
    'aria-hidden',
  ]) {
    assert.ok(client.includes(needle), '缺少无障碍属性：' + needle)
  }
  // 触发器仍是 .dshnotify-select（沿用既有样式），并且是 button 不是 div
  assert.ok(client.includes("className: 'dshnotify-select',"), '触发器必须沿用 .dshnotify-select')
  assert.ok(client.includes("h('button', {\n            type: 'button',\n            className: 'dshnotify-select',"), '触发器必须是 button')
  // 0.8.0: 统一自绘下拉实现（selectControl + renderInlineSelect + webhook-pro fallback + 双列时间弹层）全部零原生 <select>、走 role=listbox/option
  const listboxTriggers = (client.match(/'aria-haspopup': 'listbox'/g) || []).length
  assert.ok(listboxTriggers >= 3 && listboxTriggers <= 4, '应仅由 selectControl / renderInlineSelect / 双列时间弹层提供 listbox 触发器，实际：' + listboxTriggers)
  assert.ok(client.includes('const selectControl ='), '缺少主自绘下拉 selectControl')
  assert.ok(client.includes('const renderInlineSelect ='), '缺少统一 Webhook 目标自绘下拉 renderInlineSelect')
  assert.ok(client.includes("'data-action': 'time-dropdown-toggle'"), '缺少双列自绘时间弹层触发器')
})

test('自绘下拉：两处原生 select 都换成 selectControl（提示音 + TTS 语音）', () => {
  assert.ok(client.includes("const TTS_SELECT = 'tts'"), '缺少 TTS 下拉的 kind 常量')
  assert.ok(
    client.includes('selectControl(k, { label: KIND_LABELS[k] || k })') ||
    client.includes('selectControl(k, { label: KIND_LABELS[k] || k, disabled: !kindOn })'),
    '每类提示音下拉没有换成自绘',
  )
  assert.ok(client.includes('selectControl(TTS_SELECT, {'), '朗读语音下拉没有换成自绘')
  // 数据源不变：提示音 = state.choices + SOUND_LABELS；TTS = 系统默认 + state.voices
  assert.ok(client.includes('state.choices.map(c => ({ value: c, label: SOUND_LABELS[c] || c }))'), '提示音选项数据源丢失')
  assert.ok(client.includes("'系统默认'"), 'TTS 缺「系统默认」选项')
  assert.ok(client.includes('state.voices.map(v => ({ value: v, label: v }))'), 'TTS 选项没有用 state.voices')
})

test('自绘下拉：TTS 关闭语音播报时隐藏朗读语音与语速控件（严格渐进披露）', () => {
  assert.ok(client.includes("ttsEffectiveAvailable && state.ttsEnabled && h('div', { className: 'dshnotify-row' }"), '朗读语音与语速控件必须受 ttsEnabled 门控')
  assert.ok(!client.includes('disabled: !state.ttsEnabled'), 'TTS 关闭时不再渲染禁用的下拉/滑杆')
  assert.ok(!client.includes("tUi('ui.voice.disabledHint')"), '不再重复渲染「先开启语音播报」提示')
  assert.ok(client.includes("tUi('ui.tts.desc')"), 'TTS 开关必须保留一句话说明')
})

test('自绘下拉：提示音选中仍触发 previewSound，且不阻塞 UI / 不额外保存', () => {
  assert.ok(client.includes('const chooseSound = (kind, sound) =>'), '缺少提示音选中处理')
  assert.ok(client.includes('previewSound(sound)'), '选中提示音必须试听')
  assert.ok(!client.includes('await previewSound'), '试听不能阻塞界面')
  // 选中只改自己的字段 + 关闭弹层 + 标记未保存，自动保存逻辑不变
  assert.ok(client.includes('{ ...s, sounds: { ...s.sounds, [kind]: sound }, openSelect: null, saved: false, previewNote: note }'), '提示音选中必须走原 setState 形状（+试听反馈 previewNote，体验官 P3-3）')
  // i18n（2026-12-16）：音色反馈文案走词表 key（zh 值 '已保存播报音色：{voice}' 在 STRINGS_UI）；setState 形状不变
  assert.ok(client.includes("{ ...s, ttsVoice: voice, openSelect: null, saved: false, previewNote: tUi('ui.voice.saved', { voice: voice || tUi('ui.voice.systemDefault') }) }"), 'TTS 选中必须走原 setState 形状（+音色反馈）')
  assert.ok(!client.includes('额外触发保存'), '不应额外触发保存')
})

test('自绘下拉：点击开/关、点选项关闭、点外部失焦关闭', () => {
  assert.ok(client.includes('closeSelectMenu'), '需要关闭弹层的统一入口')
  assert.ok(client.includes('e.currentTarget.contains(next)') || client.includes('e.currentTarget.contains(e.relatedTarget)'), '点击外部（失焦到 wrap 外）必须关闭')
  assert.ok(client.includes('onMouseDown: (e) => e.preventDefault()'), '选项 mousedown 阻止默认，避免点选项时焦点先丢导致误关')
  assert.ok(client.includes("s.openSelect === key\n                ? { ...s, openSelect: null }"), '再次点击触发器必须能关闭弹层')
})

test('自绘下拉：键盘 ArrowUp/Down/Home/End/Enter/Space/Escape 都在位', () => {
  for (const key of ["'ArrowDown'", "'ArrowUp'", "'Home'", "'End'", "'Enter'", "'Escape'", "' '"]) {
    assert.ok(client.includes('e.key === ' + key), '缺少键盘处理：' + key)
  }
  assert.ok(client.includes('selectActive'), '键盘高亮需要 selectActive 下标')
  assert.ok(client.includes('% count'), '方向键必须循环移动高亮')
  assert.ok(client.includes('selectActiveIndex(key)'), '打开时高亮当前值')
  // Escape 关闭时不能把事件冒泡给设置面板（否则会连设置弹窗一起关）
  assert.ok(client.includes('e.stopPropagation()'), 'Escape 关闭必须阻止冒泡')
})

test('自绘下拉：状态只加在 SettingsView 现有 state，不新增 hooks/子组件', () => {
  assert.ok(client.includes('openSelect: null, selectActive: 0'), 'state 初始值缺 openSelect/selectActive')
  assert.ok(client.includes('const selectControl = (key, opts = {}) =>'))
  const start = client.indexOf('const selectControl = (key, opts = {}) =>')
  const block = client.slice(start, start + 5000)
  assert.ok(!block.includes('React.use'), '下拉实现不许新增 hooks（避免 hooks 顺序问题）')
  assert.ok(!block.includes('function Select'), '下拉实现不许新增 React 子组件')
  assert.ok(!block.includes('class Select'), '下拉实现不许新增 React class 组件')
})

// ── WS3 精修：箭头旋转、细滚动条、菜单入场动画（尊重 reduced-motion）、当前项淡蓝底 ─────────
test('WS3: 下拉箭头展开旋转、菜单细滚动条与入场动画（reduce 关闭）、当前项淡蓝底', () => {
  const arrow = ruleBody(css, '.dshnotify-select-arrow')
  assert.ok(arrow.includes('transition:transform'), '箭头要有旋转过渡，实际：' + arrow)
  assert.ok(css.includes('.dshnotify-select-arrow-open{transform:rotate(180deg)}'), '展开时箭头旋转 180deg')
  const menu = ruleBody(css, '.dshnotify-menu')
  assert.ok(menu.includes('scrollbar-width:thin'), '菜单要用细滚动条，实际：' + menu)
  assert.ok(menu.includes('animation:dshnotify-menu-in'), '菜单轻入场动画，实际：' + menu)
  assert.ok(css.includes('@media (prefers-reduced-motion:reduce){.dshnotify-menu{animation:none}}'), 'reduce 时必须关闭动画')
  const current = ruleBody(css, '.dshnotify-option-current')
  assert.ok(current.includes('color-mix('), '当前项要有淡蓝底区分，实际：' + current)
})
