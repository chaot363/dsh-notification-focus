// origin: subagent/darkmode-fix | 2026-12-05T23:54+08:00 | task-43 深色模式回归护栏：保存条表面 token、color-scheme 兼容兜底、token 白名单、非法 token 清零
//
// 背景（issue #1「深色模式没有完全适配」，审计 task-42 + 真机验证 task-41 已定论）：
//   ① 保存反馈条在深色下纯白底（#FFFFFF 底 / #CFD3D6 字，对比 1.51:1）。根因不是"缺深色覆盖"，
//      而是 L479 用了 DSH 主题表里**不存在**的 token（--dsw-alias-bg-layout），永远回退 #fff。
//   ② 原生 select 弹层白底：task-41 当时判 REFUTED；但 issue #1 第 ② 点在 2026-12-06 干净重启后真机复现
//      （原生弹层是 Chromium 原生菜单，只跟 nativeTheme 走，页面 CSS 改不动）。0.5.12 起两处下拉
//      已换自绘（回归见 dropdown-ui.test.mjs）；这里的 scoped color-scheme 兜底只留给 time 等
//      仍用原生弹层的控件与更老构建。
//   ③ 修好保存条后仍必须"不透明"（sticky 要挡住滚动内容），且要跟随入口表面：全局设置页在
//      .panel（深色 --dsw-alias-bg-layer-2 #2C2C2E）上，插件详情内嵌表单在页面（深色
//      --dsw-alias-bg-base #151517）上。统一用一个 token 会在其中一个入口出现偏亮横带。
//
// 这组测试是纯静态断言（读 client.js 文本），不启动 DSH、不碰系统设置：
//   a) 不再引用主题表里不存在的 token；
//   b) 插件用到的每个 --dsw-* 都在"DSH 0.2.2-rc.5 有效 token 白名单"内（防止再写悬空 token）；
//   c) savebar 用 --dsw-alias-bg-layer-2，且存在 .dshnotify-savebar-base 用 --dsw-alias-bg-base；
//   d) 存在 body[data-ds-dark-theme] .dshnotify-wrap{color-scheme:dark} 兼容旧构建的兜底规则；
//   e) .dshnotify-save / .dshnotify-mini-save 主按钮文字用 --dsw-alias-label-primary-foreground；
//   f) 两个注册点分别把 surface 'panel' / 'base' 传进同一份设置页。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const client = readFileSync(join(root, 'client.js'), 'utf8').replace(/\r\n/g, '\n')

// DSH 0.2.2-rc.5 主题样式表里真实存在的 token（450 个 --dsw-* 定义的全量清单，实测导出于
// %TEMP%\dshnotify-darkmode-20261205\dsh-tokens.txt）。这里只列本插件实际用到的 19 个：
// 以后新增 token 前先确认它在这份清单里，别再用悬空 token 触发"回退色在深色下恒定"的老问题。
const VALID_DSW_TOKENS = new Set([
  // 表面 / 层级
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-layer-3',
  '--dsw-alias-bg-skeleton',
  // 描边
  '--dsw-alias-border-l2',
  '--dsw-alias-border-l3',
  '--dsw-alias-border-l4',
  // 文字
  '--dsw-alias-label-primary',
  '--dsw-alias-label-primary-foreground',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  // 状态色
  '--dsw-alias-state-business-primary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-label',
  '--dsw-alias-state-warn-primary',
  // 交互 / 阴影 / 圆角
  '--dsw-alias-interactive-bg-hover',
  '--dsw-elevation-prominent',
  '--dsw-radius-md',
])

// 主题表里确认不存在的两个名字（历史 bug 根因）：任何位置出现都视为回归。
const DEAD_TOKENS = ['--dsw-alias-bg-layout', '--dsw-alias-bg-l2']

// 取 injectSettingsCss() 里注入的整段设置页 CSS（唯一 `style.textContent = \`` 模板字符串）。
function settingsCss(src) {
  const marker = 'style.textContent = `'
  const start = src.indexOf(marker)
  assert.ok(start > 0, '找不到设置页 CSS 注入点 style.textContent = `…`')
  const from = start + marker.length
  const end = src.indexOf('`', from)
  assert.ok(end > from, '设置页 CSS 模板字符串未闭合')
  return src.slice(from, end)
}

const css = settingsCss(client)

// 取某个选择器的规则体（CSS 是单行一条规则，且同名前缀的 -base/-error 变体不会被误匹配）。
function ruleBody(src, selector) {
  const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}')
  const m = re.exec(src)
  assert.ok(m, '缺少 CSS 规则 ' + selector)
  return m[1]
}

test('dark-mode: 设置页 CSS 注入点可解析，且是插件唯一的样式注入', () => {
  assert.ok(client.includes("const SETTINGS_CSS_ID = 'dsh-notify-settings-css'"), '样式节点 id 丢失')
  assert.ok(css.length > 5000, 'CSS 块太短，解析可能截断：' + css.length)
  assert.ok(css.includes('.dshnotify-wrap'), 'CSS 块里找不到设置页根类 .dshnotify-wrap')
  assert.ok(css.includes('.dshnotify-savebar'), 'CSS 块里找不到保存条 .dshnotify-savebar')
})

test('dark-mode: 不再引用主题表里不存在的 token（白底保存条/悬空灰底的根因）', () => {
  const hits = DEAD_TOKENS.filter((t) => client.includes(t))
  assert.deepEqual(hits, [], '这些 token 在 DSH 0.2.2-rc.5 里不存在，会永远走 fallback：' + hits.join(', '))
})

test('dark-mode: 插件用到的每个 --dsw-* token 都在有效白名单内', () => {
  const used = [...new Set(client.match(/--dsw-[a-z0-9-]+/g) || [])].sort()
  assert.ok(used.length >= 15, '只扫到 ' + used.length + ' 个 token，client.js 解析可能不对')
  const unknown = used.filter((t) => !VALID_DSW_TOKENS.has(t))
  assert.deepEqual(unknown, [], '出现不在 DSH 0.2.2-rc.5 主题表白名单里的 token：' + unknown.join(', '))
  // 白名单本身也不能留"已不再使用"的僵尸项，否则下一个人会以为它还在被用。
  const stale = [...VALID_DSW_TOKENS].filter((t) => !used.includes(t))
  assert.deepEqual(stale, [], '白名单里有已不再使用的 token（请同步清理）：' + stale.join(', '))
})

test('dark-mode: 保存条跟随入口表面（全局设置 bg-layer-2 / 插件详情 bg-base），且不透明', () => {
  const savebar = ruleBody(css, '.dshnotify-savebar')
  // sticky 必须不透明，否则滚动内容透出；不要换半透明 menu token。
  assert.ok(
    savebar.includes('background:var(--dsw-alias-bg-layer-2,#fff)'),
    '保存条必须用 bg-layer-2（全局设置页 .panel 表面）且保持不透明，实际：' + savebar
  )
  const base = ruleBody(css, '.dshnotify-savebar-base')
  assert.ok(
    base.includes('background:var(--dsw-alias-bg-base,#fff)'),
    '插件详情页内嵌表单要用 bg-base 表面，实际：' + base
  )
  // 错误态红色半透明底必须排在两个表面规则之后（同特异性靠顺序覆盖），否则错误态会被盖掉。
  const iBase = css.indexOf('.dshnotify-savebar-base{')
  const iError = css.indexOf('.dshnotify-savebar-error{')
  assert.ok(iBase > 0 && iError > iBase, 'savebar-error 必须排在 savebar-base 之后，才能覆盖错误态底色')
})

test('dark-mode: 老 DSH 的 color-scheme 兜底规则存在且被作用域收在 .dshnotify-wrap 上', () => {
  assert.ok(
    css.includes('body[data-ds-dark-theme] .dshnotify-wrap{color-scheme:dark}'),
    '缺少 scoped color-scheme 兜底：老 DSH 未把 colorScheme 写到根元素时，原生 select/time 弹层会保持白底'
  )
  // 不允许写成全局 html/body 覆盖（会污染宿主主题）。
  assert.ok(!/body\[data-ds-dark-theme\]\s*\{[^}]*color-scheme/.test(css), 'color-scheme 不能全局覆盖，只能 scoped 到插件根类')
})

test('dark-mode: 主按钮黑白反色令牌（浅黑深白，与 DSH 原生一致）；mini-save 保持前景令牌', () => {
  const body = ruleBody(css, '.dshnotify-save')
  assert.ok(
    body.includes('background:var(--dsw-alias-label-primary,#0f1115)'),
    '.dshnotify-save 背景必须用 label-primary（浅色黑、深色白），实际：' + body
  )
  assert.ok(
    body.includes('color:var(--dsw-alias-bg-base,#fff)'),
    '.dshnotify-save 文字必须用 bg-base（与背景反色），实际：' + body
  )
  assert.ok(!/color:#fff(?=[;}])/.test(body), '.dshnotify-save 残留硬编码 color:#fff')
  const mini = ruleBody(css, '.dshnotify-mini-save')
  assert.ok(
    mini.includes('color:var(--dsw-alias-label-primary-foreground,#fff)'),
    '.dshnotify-mini-save 文字色必须用 label-primary-foreground，实际：' + mini
  )
  assert.ok(!/color:#fff(?=[;}])/.test(mini), '.dshnotify-mini-save 残留硬编码 color:#fff')
})

test('dark-mode: surface 入参经 SafeSettingsView 透传到 SettingsView，两个注册点分别传 panel/base', () => {
  assert.ok(client.includes('function SettingsView(props = {})'), 'SettingsView 必须接收 props')
  assert.ok(client.includes("const surface = props && props.surface === 'base' ? 'base' : 'panel'"), '缺少 surface 归一化')
  assert.ok(client.includes('const SafeSettingsView = (props = {}) => {'), 'SafeSettingsView 必须转发 props')
  assert.ok(client.includes('return SettingsView(props)'), 'SafeSettingsView 必须把 props 传给 SettingsView')
  assert.ok(client.includes('(surface === \'base\' ? \' dshnotify-savebar-base\' : \'\')'), '保存条 DOM 必须按 surface 加变体类')

  // 注册点顺序：settings.section 在 plugins.bundle.config 之前；两者的组件参数各自正确。
  const iSection = client.indexOf("name: 'settings.section'")
  const iBundle = client.indexOf("name: 'plugins.bundle.config'")
  const iPanelReg = client.indexOf('}, SettingsViewForPanel)')
  const iBundleReg = client.indexOf('}, SettingsViewForBundle)')
  assert.ok(iSection > 0 && iBundle > iSection, '两个 slot 注册点顺序/名称异常')
  assert.ok(iPanelReg > iSection && iPanelReg < iBundle, 'settings.section（全局设置 .panel 表面）必须注册 SettingsViewForPanel')
  assert.ok(iBundleReg > iBundle, 'plugins.bundle.config（插件详情 bg-base 表面）必须注册 SettingsViewForBundle')
  assert.ok(client.includes("surface: 'panel'") && client.includes("surface: 'base'"), '两个包装组件的 surface 值必须是 panel / base')
})

test('dark-mode: 兜底视图（渲染异常）仍可显示，且不破坏 try/catch 兜底', () => {
  const iSafe = client.indexOf('const SafeSettingsView')
  assert.ok(iSafe > 0, 'SafeSettingsView 兜底组件丢失')
  const tail = client.slice(iSafe, iSafe + 1600)
  assert.ok(tail.includes('try {') && tail.includes('catch (err)'), '兜底 try/catch 被破坏')
  assert.ok(tail.includes('设置页渲染失败'), '兜底错误文案丢失')
})

test('dark-mode P2: 历史项用 bg-layer-2、命名气泡用 elevation-prominent 阴影', () => {
  const hitem = ruleBody(css, '.dshnotify-hitem')
  assert.ok(hitem.includes('background:var(--dsw-alias-bg-skeleton,'), '历史项必须用 bg-skeleton（浅色黑 4% / 深色白 8%，两主题都能与父表面区分），实际：' + hitem)
  const bubble = ruleBody(css, '.dshnotify-name-bubble')
  assert.ok(bubble.includes('box-shadow:var(--dsw-elevation-prominent,'), '气泡阴影必须走 elevation token（深色下靠描边分离），实际：' + bubble)
  assert.ok(!bubble.includes('box-shadow:0 4px 14px'), '气泡残留旧的固定黑阴影')
})

test('dark-mode P2: 两处硬编码警告色改为 warn-label token（保留原色作 fallback）', () => {
  for (const fallback of ['#b8860b', '#b26a00']) {
    assert.ok(
      client.includes("'var(--dsw-alias-state-warn-label," + fallback + ")'"),
      '硬编码 ' + fallback + ' 应换成 var(--dsw-alias-state-warn-label,' + fallback + ')'
    )
  }
})

// ── WS3 精修：保存条状态化（成功绿点）、错误底改 color-mix、重试按钮靠右 ─────────────────
test('WS3: 保存条错误底用 color-mix 与表面混合（sticky 不透字），成功态绿点，重试按钮靠右', () => {
  const err = ruleBody(css, '.dshnotify-savebar-error')
  assert.ok(
    err.includes('color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 10%,var(--dsw-alias-bg-layer-2,#fff))'),
    '错误底必须是与该表面混合的不透明色（半透明 rgba 会透出滚动文字），实际：' + err
  )
  const errBase = ruleBody(css, '.dshnotify-savebar-base.dshnotify-savebar-error')
  assert.ok(
    errBase.includes('color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 12%,var(--dsw-alias-bg-base,#fff))'),
    '插件详情表面错误底同样按 bg-base 混合，实际：' + errBase
  )
  const retry = ruleBody(css, '.dshnotify-savebar-retry')
  assert.ok(retry.includes('margin-left:auto'), '重试按钮必须靠右，实际：' + retry)
  const saved = ruleBody(css, '.dshnotify-savebar[data-state="saved"]')
  assert.ok(saved.includes('var(--dsw-alias-state-success-primary,'), '成功态边框走 success token，实际：' + saved)
  const dot = ruleBody(css, '.dshnotify-savebar[data-state="saved"]::before')
  assert.ok(dot.includes('width:6px') && dot.includes('border-radius:50%'), '成功态前置 6px 圆点，实际：' + dot)
})
