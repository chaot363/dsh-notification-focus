// origin: code-fixer | 2026-12-17T21:45:00+08:00 | task-32 状态行布局回归：非中文全局设置下左列不再被动作组压窄、ru 长按钮组不与容器溢出（CSS 契约 + 简化 flex 宽度推演）
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const client = readFileSync(resolve(here, '..', 'client.js'), 'utf8').replace(/\r\n/g, '\n')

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
function ruleBody(selector) {
  const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}')
  const m = re.exec(css)
  assert.ok(m, '缺少 CSS 规则 ' + selector)
  return m[1]
}

test('task-32 CSS 契约：仅状态行允许换行（flex-wrap + row-gap:12px），首列 flex:1 1 220px/min-width:0；wrap 根防撑破；动作组不再 flexShrink:0', () => {
  const wrap = ruleBody('.dshnotify-wrap')
  assert.match(wrap, /min-width:0(?:;|$)/, 'wrap 需要 min-width:0 防止 flex 子项按 min-content 撑破')
  assert.match(wrap, /width:100%/, 'wrap 应占满宿主给的内容宽度')
  assert.match(wrap, /box-sizing:border-box/, 'wrap 边框盒不额外撑宽')

  // 只对状态行做最小范围覆盖，通用 .dshnotify-row 保持原样（开关/静音/下拉等行不换行）。
  const baseRow = ruleBody('.dshnotify-row')
  assert.ok(!baseRow.includes('flex-wrap'), '通用 .dshnotify-row 不应被整体改成换行（避免影响其它设置行）')
  assert.ok(css.indexOf('.dshnotify-statusrow{') > css.indexOf('.dshnotify-row{'), '状态行覆盖规则须位于 .dshnotify-row 之后')

  const status = ruleBody('.dshnotify-statusrow')
  assert.match(status, /flex-wrap:wrap/, '状态行空间不足时按钮组应能落到下一行')
  assert.match(status, /row-gap:12px/, '换行后的行间距 12px')
  const first = ruleBody('.dshnotify-statusrow>div:first-child')
  assert.match(first, /flex:1 1 220px/, '左列 flex-basis 220px 且可伸缩（与 zh 300px 按钮组相加 544 <= 548 仍同一行）')
  assert.match(first, /min-width:0/, '左列 min-width:0 允许 flex 收缩并正常换行')
  assert.match(first, /overflow-wrap:anywhere/, '超长错误/路径/标识字符串可断行，不反向撑宽')

  const src = client
  assert.ok(src.includes("className: 'dshnotify-row dshnotify-statusrow'"), '状态行 JSX 必须带新 class，且保留 dshnotify-row 原有样式')
  const style = "style: { display: 'flex', gap: 8, flex: '0 1 auto', flexWrap: 'wrap', justifyContent: 'flex-end', minWidth: 0, maxWidth: '100%', marginLeft: 'auto' }"
  assert.ok(src.includes(style), '动作组内联样式必须改为可收缩/可换行/限宽且右对齐')
  assert.ok(!src.includes('flexShrink: 0'), '动作组不得再 flexShrink:0（根因）')
  assert.ok(ruleBody('.dshnotify-save').includes('white-space:nowrap'), '按钮文字仍保持单行不折词')
})

// 以下为简化 flex 宽度推演（非真实浏览器）：按钮宽度取自 2026-12-17 真机 UIA dump
// `%TEMP%\dsh-preverify-20261217-2105\ui-verify\20-lang-*-notify-uia.txt`，容器宽度取实际内容区 548–566px。
const BULLET_GAP = 8
const COL_GAP = 24
const BASIS = 220
const BUTTON_WIDTHS = {
  zh: [112, 86, 86],
  'zh-Hant': [112, 86, 86],
  en: [167, 150, 131],
  ja: [138, 151, 99],
  ko: [147, 117, 90],
  ru: [255, 224, 182],
}
const sum = (arr) => arr.reduce((a, b) => a + b, 0)
const groupWidth = (widths) => sum(widths) + BULLET_GAP * Math.max(0, widths.length - 1)
const buttonLines = (widths, maxWidth) => {
  const lines = []
  let cur = []
  let curWidth = 0
  for (const w of widths) {
    assert.ok(w <= maxWidth, '单个按钮宽度 ' + w + ' 不应超过动作组容器 ' + maxWidth)
    const add = cur.length ? BULLET_GAP + w : w
    if (cur.length && curWidth + add > maxWidth) {
      lines.push({ widths: cur, width: curWidth })
      cur = [w]
      curWidth = w
    } else {
      cur.push(w)
      curWidth += add
    }
  }
  if (cur.length) lines.push({ widths: cur, width: curWidth })
  return lines
}
function simulateStatusRow(locale, container) {
  const widths = BUTTON_WIDTHS[locale]
  const group = groupWidth(widths)
  // 父行 flex-wrap:wrap：首列 hypothetical main size = flex-basis 220；动作组 hypothetical main size = max-content 组宽。
  // 两者 + column-gap 若装得下则同一行；否则动作组换到第二行，占满可用宽的上限 maxWidth:100%。
  const sameLine = BASIS + COL_GAP + group <= container
  const actionWidth = Math.min(group, container)
  const lines = buttonLines(widths, actionWidth)
  const leftWidth = sameLine ? container - COL_GAP - group : container
  return { locale, container, sameLine, leftWidth, group, actionWidth, lines, maxLineWidth: Math.max(...lines.map((l) => l.width)) }
}

test('task-32 宽度推演：548/566px 内容区下 zh/zh-Hant 保持同一行旧观感；en/ja/ko/ru 动作组整行下移，左列占满整行；ru 三按钮在组内换两行且不越界', () => {
  for (const container of [548, 566]) {
    for (const locale of ['zh', 'zh-Hant']) {
      const r = simulateStatusRow(locale, container)
      assert.equal(r.sameLine, true, locale + ' @' + container + '：中文按钮组 ~300px 应与 220px 左列同一行')
      assert.ok(r.leftWidth >= BASIS, locale + '：左列至少保持 flex-basis 220px，实际 ' + r.leftWidth)
      assert.equal(r.lines.length, 1, locale + '：按钮单行')
      assert.equal(r.maxLineWidth, r.group)
    }
    for (const locale of ['en', 'ja', 'ko', 'ru']) {
      const r = simulateStatusRow(locale, container)
      assert.equal(r.sameLine, false, locale + ' @' + container + '：动作组 max-content 超过剩余空间时必须整体换到下一行')
      assert.equal(r.leftWidth, container, locale + '：换行后左列独占首行整宽，不再被压到 79–167px')
      assert.ok(r.leftWidth >= 548, locale + '：左列应获得完整内容宽度')
      assert.equal(r.actionWidth, Math.min(r.group, container))
      assert.ok(r.maxLineWidth <= container, locale + '：动作组任一行（含 ru）右缘都不得超过内容区，实际最大 ' + r.maxLineWidth + ' / ' + container)
      for (const l of r.lines) assert.ok(l.width <= container)
      if (locale === 'ru') {
        assert.equal(r.lines.length, 2, 'ru 三按钮总宽 677 > 548–566，应在动作组内换成两行')
        assert.deepEqual(r.lines[0].widths, [255, 224], '第一行容纳「发送测试 + 导出诊断」= 487')
        assert.deepEqual(r.lines[1].widths, [182], '第二行只放「报告问题」= 182')
        assert.ok(r.maxLineWidth <= 548, 'ru 最长按钮行 487 不超出最小内容区 548')
      } else {
        assert.equal(r.lines.length, 1, locale + '：按钮组下移一整行后本身可单行排下')
      }
    }
  }
})

// ── WS3 精修：分区标题与行间距节奏 ─────────────────────────────────────────────
test('WS3 精修 CSS：分区标题带分隔线/20px 上距、行 12px 节奏、标题行前的行不画重复分隔线、wrap 底部留白', () => {
  const sec = ruleBody('.dshnotify-sec')
  assert.match(sec, /margin-top:20px/)
  assert.ok(sec.includes('border-bottom:.5px solid var(--dsw-alias-border-l3'), '分区标题要有细分隔线，实际：' + sec)
  const row = ruleBody('.dshnotify-row')
  assert.match(row, /padding:12px 0/, '行间距统一 12px')
  assert.match(css, /\.dshnotify-row\+\.dshnotify-row\{margin-top:-12px\}/)
  assert.ok(css.includes('.dshnotify-row:has(+.dshnotify-sec){border-bottom:none}'), '分区标题前的行不再画重复分隔线')
  assert.match(ruleBody('.dshnotify-wrap'), /padding-bottom:16px/)
})

test('安装摘要横幅：独立 class 覆盖 -12px 贴边，间距只由 wrap flex gap:12px 负责，普通行节奏不变', () => {
  const banner = ruleBody('.dshnotify-row.dshnotify-install-banner')
  // P0：横幅不再叠加 margin（旧 margin:12px 0 与 wrap gap:12px 叠成 24/36px）；12px 间距由 gap 提供
  assert.match(banner, /margin:0(?:;|$)/, '横幅不叠加 margin，上下 12px 由 wrap 的 flex gap 提供')
  assert.match(ruleBody('.dshnotify-wrap'), /gap:12px/, 'wrap 根须保留 flex gap:12px 作为行间距来源')
  assert.match(banner, /border-bottom:none/, '带底色的横幅内不再画行分隔线')
  assert.match(ruleBody('.dshnotify-install-banner+.dshnotify-row'), /margin-top:0(?:;|$)/, '下一行也不能再被 -12px 拉回横幅上')
  // 规则必须排在通用 .dshnotify-row+.dshnotify-row 之后，同 specificity 才能后来居上。
  assert.ok(css.indexOf('.dshnotify-row.dshnotify-install-banner{') > css.indexOf('.dshnotify-row+.dshnotify-row{'))
  assert.ok(client.includes("className: 'dshnotify-row dshnotify-install-banner'"), 'JSX 必须带独立 class')
  // 其它行保持紧凑节奏。
  assert.match(ruleBody('.dshnotify-row'), /padding:12px 0/)
  assert.match(css, /\.dshnotify-row\+\.dshnotify-row\{margin-top:-12px\}/)
})
