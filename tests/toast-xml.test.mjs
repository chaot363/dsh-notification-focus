// origin: opencode-agent/hy4-flash-free | 2026-11-26T12:10:00+08:00 | 冒烟测试：生成的 toast XML 中 actions 顺序/转义/默认关闭零变化

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { __test, isSuppressedDelivery, TOAST_SUPPRESSED_EXIT } from '../index.js'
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
  // PS 5.1 默认按 GBK 写 stdout，中文会变 ?；显式设 UTF-8 才能断言中文。
  // param(...) 必须是脚本首条语句，所以插入在 $ErrorActionPreference 之后。
  const script = TOAST_SCRIPT
    .replace("$ErrorActionPreference = 'Stop'", "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8")
    .replace('$notifier.Show($toast)', 'Write-Output $xml')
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
  assert.ok(xml.includes('scenario="reminder"'), 'reminder retained as legacy hint (ignored without background activation)')
  assert.ok(xml.includes('duration="long"'), 'long duration (about 25s) is the effective stay cap')
  assert.ok(xml.includes('useButtonStyle="true"'), 'button styles enabled (reject=Critical)')
  assert.ok(TOAST_SCRIPT.includes('$toast.ExpiresOnReboot = $true'), 'stale toasts cleared on reboot')
})

test('non-sticky toasts keep the default toast element', () => {
  const xml = runXml({})
  assert.ok(!xml.includes('scenario='), 'completion/question/error toasts must not become reminders')
  assert.ok(!xml.includes('duration='))
})

test('click-back: CLICK=1 produces launch=dsh://open, audio is present', () => {
  const xml = runXml({ DSH_TOAST_CLICK: '1' })
  assert.ok(xml.includes('activationType="protocol" launch="dsh://open"'),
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
// ── 不再现场编译 C#（2026-11-29 架构调整）──────────────────────────────────
// 旧版脚本第一段用 Add-Type 编译 C# 只为了 SetCurrentProcessExplicitAppUserModelID。
// 实测（干净进程，未声明进程 AUMID）：CreateToastNotifier(显式AUMID) 直接就能用，
// 那段编译是多余的 —— 而它正是用户机器上失败的那一步（LIB/INCLUDE 指向已删除的 VC98）。
// 现在 AUMID 由 Host 解析后经环境变量注入：优先用 DSH 自带的身份。

test('toast 脚本不再依赖运行期 C# 编译', () => {
  assert.ok(!TOAST_SCRIPT.includes('Add-Type -TypeDefinition'), '不许再现场编译 C#')
  assert.ok(!TOAST_SCRIPT.includes('#<AUMID-BLOCK>'), '标记块已删除')
  assert.ok(TOAST_SCRIPT.includes('$notifier.Show($toast)'), '仍要真的 Show')
  assert.ok(TOAST_SCRIPT.includes('$doc.LoadXml($xml)'), '仍要构建 XML')
})

test('toast 脚本的 AUMID 来自环境变量，且缺省时退回自己的身份', () => {
  assert.ok(TOAST_SCRIPT.includes('$env:DSH_TOAST_AUMID'), 'AUMID 必须由 Host 注入')
  assert.ok(/if \(-not \$aumid\) \{ \$aumid = 'DshNotification' \}/.test(TOAST_SCRIPT), '缺省退回 DshNotification')
  assert.ok(TOAST_SCRIPT.includes('CreateToastNotifier($aumid)'), 'CreateToastNotifier 必须用解析出来的 AUMID')
})

test('注入的 AUMID 真的会被拿去做 CreateToastNotifier', () => {
  const script = TOAST_SCRIPT
    .replace("$ErrorActionPreference = 'Stop'", "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8")
    .replace('$notifier.Show($toast)', 'Write-Output ("AUMID=" + $aumid)')
  const path = join(process.env.TEMP || process.cwd(), `dsh-toast-aumid-test-${process.pid}.ps1`)
  writeFileSync(path, '\uFEFF' + script, 'utf8')
  try {
    const out = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path,
    ], {
      encoding: 'utf8',
      env: {
        ...process.env,
        DSH_TOAST_AUMID: 'electron.app.DeepSeek Harness',
        DSH_TOAST_TITLE: esc('任务完成'),
        DSH_TOAST_SUBTITLE: esc('一轮工作已正常结束'),
        DSH_TOAST_BODY: esc('测试'),
        DSH_TOAST_AUDIO: 'Notification.IM',
        DSH_TOAST_CLICK: '0',
        DSH_TOAST_STICKY: '0',
      },
    })
    assert.ok(out.includes('AUMID=electron.app.DeepSeek Harness'), '必须使用注入的 AUMID，实际输出: ' + out.slice(0, 200))
    assert.ok(!out.includes('Add-Type'), '不应该有编译痕迹')
  } finally {
    try { unlinkSync(path) } catch { /* ignore */ }
  }
})

test('脚本自身仍然摘掉 LIB/INCLUDE（历史根因，保留防御）', () => {
  assert.ok(TOAST_SCRIPT.includes("foreach ($v in 'LIB','INCLUDE','LIBPATH')"), '发通知脚本要自己摘掉')
})

// ── Host 加固：静态 send-toast.ps1（不再每条通知写临时脚本）────────────────
test('send-toast.ps1: 纯 ASCII 无 BOM，与内联 TOAST_SCRIPT 的非注释行一致（防漂移）', () => {
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'send-toast.ps1')
  const buf = readFileSync(file)
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
  assert.equal(hasBom, false, '纯 ASCII 脚本不得带 BOM')
  const text = buf.toString('utf8')
  assert.ok(!/[^\x00-\x7F]/.test(text), '必须纯 ASCII（PS 5.1 会按 GBK 解码非 ASCII 无 BOM 脚本）')
  const codeLines = (s) => s.replace(/\r\n/g, '\n').split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
  assert.deepEqual(codeLines(text), codeLines(TOAST_SCRIPT), '静态脚本与内联脚本的可执行行必须逐行相同')
})

test('toast 投递优先静态脚本 + 插件目录 cwd，缺失才回退临时脚本', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.js'), 'utf8')
  assert.ok(src.includes("const SEND_TOAST_SCRIPT = fileURLToPath(new URL('./send-toast.ps1'"), '必须引用静态脚本')
  assert.ok(src.includes('scriptText === TOAST_SCRIPT && existsSync(SEND_TOAST_SCRIPT)'), '静态脚本优先且 fail-open')
  assert.ok(src.includes('cwd: PLUGIN_DIR'), 'cwd 不再用 %TEMP%')
  assert.ok(src.includes('tempScript = true'), '静态脚本缺失时回退临时脚本')
})

// ── 2026-11-30 用户模拟复核 P0-1/P1-1：Show 前检查 Setting，把"静默丢弃"变成可见失败 ──
test('toast 脚本在 Show 前读 $notifier.Setting，命中已知禁用值时以非零退出码结束', () => {
  const iRead = TOAST_SCRIPT.indexOf('$notifier.Setting')
  const iShow = TOAST_SCRIPT.indexOf('$notifier.Show($toast)')
  assert.ok(iRead > 0, '必须在 Show 之前读 Setting')
  assert.ok(iShow > iRead, 'Setting 检查必须排在 Show 之前（实际 read=' + iRead + ' show=' + iShow + '）')
  // 4 个真实禁用枚举值都要覆盖（拼错一个就等于漏判）
  for (const v of ['DisabledForApplication', 'DisabledForUser', 'DisabledByGroupPolicy', 'DisabledByManifest']) {
    assert.ok(TOAST_SCRIPT.includes("'" + v + "'"), '缺已知禁用值：' + v)
  }
  assert.ok(!TOAST_SCRIPT.includes('DisabledForManifest'), '不许再出现拼错的值')
  assert.ok(/exit 3/.test(TOAST_SCRIPT), '命中禁用值要写 stderr + 退出码 3（非 0 = 可见失败）')
  assert.ok(TOAST_SCRIPT.includes('[Console]::Error.WriteLine('), '失败原因必须写 stderr，否则诊断看不到')
  assert.ok(TOAST_SCRIPT.indexOf('$notifier.Show($toast)') > TOAST_SCRIPT.indexOf('$knownDisabled'),
    '禁用检查必须在 Show 之前')
})

test('退出码 3 = 系统明确拒发的确定性失败（deliver 不回退兜底脚本）', () => {
  assert.equal(TOAST_SUPPRESSED_EXIT, 3)
  assert.equal(isSuppressedDelivery({ ok: false, code: 3 }), true)
  assert.equal(isSuppressedDelivery({ ok: false, code: 1 }), false, '普通失败才允许考虑兜底')
  assert.equal(isSuppressedDelivery({ ok: false, code: null }), false)
  assert.equal(isSuppressedDelivery({ ok: true, code: 0 }), false)
  assert.equal(isSuppressedDelivery(null), false)
  // 行为守卫：deliver 里对 suppressed 结果只记录、绝不重跑兜底脚本（TOAST_SCRIPT_BASIC）
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  const start = src.indexOf('async function deliver(')
  assert.ok(start > 0, '找不到 deliver')
  const body = src.slice(start, src.indexOf('\nasync function ', start + 10) > 0
    ? src.indexOf('\nasync function ', start + 10) : src.length)
  assert.ok(body.includes('isSuppressedDelivery(result)'), 'deliver 必须识别这个退出码')
  assert.ok(body.includes('suppressed'), 'lastDelivery 要记录 suppressed（诊断能看出是系统拒发）')
  assert.ok(!body.includes('TOAST_SCRIPT_BASIC'), 'deliver 不得回退兜底脚本掩盖确定性失败')
  // 「发送测试通知」也要如实说"Windows 拒绝了"，不能写成"调用成功了"
  // （P2-2 改版：zh 字面量移入 i18n.js 词表，index.js 按生效语言取词，见报告偏离）
  const i18nSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'i18n.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(i18nSrc.includes('Windows 明确拒绝了通知'), '/test 的 note 要说明是系统拒发（zh 词表逐字保留）')
  const routesSrc = ['routes.js', 'routes/health.js']
    .map((f) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', f), 'utf8').replace(/\r\n/g, '\n'))
    .join('\n')
  assert.ok(routesSrc.includes("'host.test.noteRejected'"), "/test 的 note 应按生效语言取词")
})

