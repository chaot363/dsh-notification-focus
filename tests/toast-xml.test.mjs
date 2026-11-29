// origin: opencode-agent/hy4-flash-free | 2026-11-26T12:10:00+08:00 | 冒烟测试：生成的 toast XML 中 actions 顺序/转义/默认关闭零变化

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { __test } from '../index.js'
import { buildFocusActionXml } from '../approval-actions.js'
import { formatActionXml, buildToastActions, createTokenVerifier } from '../pause-actions.js'

const TOAST_SCRIPT = __test.TOAST_SCRIPT

function esc(s) {
  let out = ''
  const str = String(s ?? '')
  for (let i = 0; i < str.length; i++) out += '\\u' + str.charCodeAt(i).toString(16).padStart(4, '0')
  return out
}

// 把"显示 toast"替换成"打印 XML"，避免测试弹窗；其余脚本原样执行。
function runXml(env) {
  // PS 5.1 默认按 GBK 写 stdout，中文会变 ?；显式设 UTF-8 才能断言中文
  const script = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n'
    + TOAST_SCRIPT.replace('$notifier.Show($toast)', 'Write-Output $xml')
  const path = join(process.env.TEMP || process.cwd(), `dsh-toast-xml-test-${process.pid}.ps1`)
  // 与 index.js deliver() 一致：PS 5.1 必须带 UTF-8 BOM，否则中文注释会破坏后续代码
  writeFileSync(path, '\uFEFF' + script, 'utf8')
  try {
    return execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path,
    ], {
      encoding: 'utf8',
      env: {
        ...process.env,
        DSH_TOAST_TITLE: esc('需要批准 · pwsh'),
        DSH_TOAST_SUBTITLE: esc('DSH 想在工作区外写入文件'),
        DSH_TOAST_BODY: esc('目标：桌面（工作区外）'),
        DSH_TOAST_AUDIO: 'Notification.Reminder',
        DSH_TOAST_CLICK: '0',
        ...env,
      },
    })
  } finally {
    try { unlinkSync(path) } catch { /* ignore */ }
  }
}

test('default: no actions element, XML unchanged in shape', () => {
  const xml = runXml({})
  assert.ok(xml.includes('<visual>'))
  assert.ok(xml.includes('需要批准 · pwsh'))
  assert.ok(!xml.includes('<actions>'), 'no actions when all gates off')
  assert.ok(!xml.includes('&amp;amp;'))
})

test('sticky: approval toasts ask the platform to stay on screen', () => {
  const xml = runXml({ DSH_TOAST_STICKY: '1' })
  assert.ok(xml.includes('scenario="reminder"'), 'reminder keeps the toast on screen until handled')
  assert.ok(xml.includes('duration="long"'), 'long duration is the fallback when reminder is ignored')
})

test('non-sticky toasts keep the default toast element', () => {
  const xml = runXml({})
  assert.ok(!xml.includes('scenario='), 'completion/question/error toasts must not become reminders')
  assert.ok(!xml.includes('duration='))
})

test('click-back: CLICK=1 produces launch=dsh://open, audio is present', () => {
  const xml = runXml({ DSH_TOAST_CLICK: '1' })
  assert.ok(xml.includes('<toast activationType="protocol" launch="dsh://open">'),
    'launch attribute must survive PS 5.1 decoding (BOM fix)')
  assert.ok(xml.includes('<audio src="ms-winsoundevent:'))
})

test('approval: focus button appears after visual and audio', () => {
  const xml = runXml({ DSH_TOAST_ACTIONS: esc(buildFocusActionXml()) })
  assert.ok(xml.includes('arguments="dsh://open"'))
  assert.ok(xml.includes('content="回到 DSH 处理"'))
  const iVisual = xml.indexOf('<visual>')
  const iAudio = xml.indexOf('<audio ')
  const iActions = xml.indexOf('<actions>')
  assert.ok(iVisual >= 0 && iAudio > iVisual && iActions > iAudio,
    `order visual<audio<actions: ${iVisual}/${iAudio}/${iActions}`)
  assert.ok(!xml.includes('&amp;amp;'), 'no double escaping')
})

test('pause: five buttons render with single-escaped ampersands', () => {
  const verifier = createTokenVerifier({ now: () => 1000 })
  const xmlText = formatActionXml(buildToastActions({ token: verifier.issue() }))
  const xml = runXml({ DSH_TOAST_ACTIONS: esc(xmlText) })
  assert.equal((xml.match(/<action /g) || []).length, 5)
  assert.ok(xml.includes('op=snooze&amp;m=10'))
  assert.ok(!xml.includes('&amp;amp;'))
})
// ── 兜底脚本（2026-11-29 真机反馈驱动）─────────────────────────────────────
// 用户机器上 Add-Type（现场编译 C# 声明进程 AUMID）失败会让整条脚本停、一条通知都不弹。
// 因此：完整脚本里那段必须包在 try/catch 里；另有一个不含 C# 的等价脚本作为兜底。

test('AUMID 的 C# 编译必须包在 try/catch 里（编不出来也要发通知）', () => {
  assert.match(TOAST_SCRIPT, /try \{\s*\r?\nAdd-Type -TypeDefinition/, 'Add-Type 必须可失败而不中断')
  assert.ok(TOAST_SCRIPT.includes('#<AUMID-BLOCK>'), '标记块用于生成兜底脚本')
})

test('兜底脚本不带任何现场编译，仍然渲染同一份 toast', () => {
  const basic = __test.TOAST_SCRIPT_BASIC
  assert.ok(!basic.includes('Add-Type'), '兜底脚本不能再依赖 C# 编译器')
  assert.ok(!basic.includes('#<AUMID-BLOCK>'), '标记块必须被整段剔除')
  assert.ok(basic.includes('$notifier.Show($toast)'), '兜底脚本仍要真的 Show')
  assert.ok(basic.includes('$doc.LoadXml($xml)'), '兜底脚本仍要构建 XML')
})

test('兜底脚本在真 PowerShell 里能跑出合法 toast XML', () => {
  const basic = __test.TOAST_SCRIPT_BASIC
  const script = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n'
    + basic.replace('$notifier.Show($toast)', 'Write-Output $xml')
  const path = join(process.env.TEMP || process.cwd(), `dsh-toast-basic-test-${process.pid}.ps1`)
  writeFileSync(path, '\uFEFF' + script, 'utf8')
  try {
    const out = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path,
    ], {
      encoding: 'utf8',
      env: {
        ...process.env,
        DSH_TOAST_TITLE: esc('任务完成 · 兜底'),
        DSH_TOAST_SUBTITLE: esc('一轮工作已正常结束'),
        DSH_TOAST_BODY: esc('测试'),
        DSH_TOAST_AUDIO: 'Notification.IM',
        DSH_TOAST_CLICK: '0',
        DSH_TOAST_STICKY: '0',
      },
    })
    assert.ok(out.includes('<toast>'), '必须是 toast XML')
    assert.ok(out.includes('任务完成 · 兜底'), '中文必须正确解码')
    assert.ok(!out.includes('Add-Type'), '不应该有编译痕迹')
  } finally {
    try { unlinkSync(path) } catch { /* ignore */ }
  }
})
