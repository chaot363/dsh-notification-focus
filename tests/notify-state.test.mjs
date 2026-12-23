// origin: lead/deepseek-v4.1-flash | 2026-11-29T23:05:00+08:00 | notify-state.ps1 的守卫：纯 ASCII/无 BOM、-Aumid 参数化、aumid 与 quns 字段真的能取到
//
// 这个文件**只读**：脚本自己只读注册表和 shell 状态，测试不写任何注册表键。
// 一条真实运行（powershell.exe 5.1）比静态断言值钱：0xC0000005 崩溃、参数没生效、
// 多打了第二行 JSON —— 这些都只有真跑一次才会暴露。
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { evaluateHealth, QUNS_NAMES, describeQuns, ACTIONS } from '../health.js'

const here = dirname(fileURLToPath(import.meta.url))
const script = resolve(here, '..', 'notify-state.ps1')
const src = readFileSync(script, 'utf8')

// 宿主用 powershell.exe（5.1）；用绝对路径，避免 PATH 里被 pwsh 抢占
const ps51 = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const FIELDS = [
  'aumid', 'shortcut', 'shortcutConflict', 'setting', 'settingSource', 'toastEnabled', 'appEnabled',
  'appShowBanner', 'globalToastsEnabled', 'iconTargetExists', 'quns', 'qunsName',
  'protocolCommand', 'protocolOk', 'protocolTargetExists', 'dshOpenCommand', 'dshOpenTargetExists', 'wscriptExists', 'psVersion', 'osBuild', 'sessionName', 'sessionId',
  'explorerInSession', 'languageMode', 'vbsOk', 'wshDisabled', 'wshDisabledReason', 'error',
]

function runProbe(aumid) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script]
  if (aumid !== undefined) args.push('-Aumid', aumid)
  const run = spawnSync(ps51, args, { encoding: 'utf8', timeout: 90000 })
  const out = String(run.stdout || '')
  let parsed = null
  let error = ''
  try {
    parsed = JSON.parse(out.trim())
  } catch (e) {
    error = 'JSON.parse failed: ' + String(e && e.message) + ' raw=' + JSON.stringify(out.slice(0, 200))
  }
  return { status: run.status, error: error || (run.error ? String(run.error.message) : ''), parsed, raw: out }
}

const LIVE = runProbe('DshNotificationProbeTest')
const liveSkip = () => (!LIVE.parsed ? 'powershell.exe 无法跑探针：' + (LIVE.error || 'no output') : '')

// 从 .ps1 源码里取出一个顶层函数（以列 0 的 } 结束）：测试用 mock 命令执行真实函数体。
function extractPsFunction(source, name) {
  const start = source.indexOf('function ' + name)
  assert.ok(start >= 0, 'notify-state.ps1 里找不到函数 ' + name)
  const end = source.indexOf('\n}', start)
  assert.ok(end > start, '函数 ' + name + ' 的结束括号找不到')
  return source.slice(start, end + 2)
}

test('探针脚本是纯 ASCII 且没有 BOM（PS 5.1 的 GBK 解码坑）', () => {
  const bytes = readFileSync(script)
  assert.ok(bytes.length > 0, '脚本不能为空')
  assert.equal(bytes.filter((b) => b > 127).length, 0, 'notify-state.ps1 必须保持 7-bit ASCII')
  assert.equal(bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF, false, 'ASCII 脚本不能带 BOM')
})

test('-Aumid 参数化：注册表路径和 CreateToastNotifier 都用传入身份', () => {
  assert.ok(src.includes("param([string]$Aumid = 'DshNotification')"), '必须在顶部声明 -Aumid（默认身份不变）')
  assert.ok(src.includes('CreateToastNotifier($Aumid)'), 'CreateToastNotifier 必须用参数')
  assert.ok(!src.includes("CreateToastNotifier('DshNotification')"), '不能又把身份写死')
  assert.ok(src.includes("Notifications\\Settings\\' + $Aumid"), '本应用注册表键必须跟着 Aumid 走')
  // 硬编码的身份只允许出现在 param 默认值、非法值兜底、异常兜底这三处（注释不算）
  const codeOnly = src.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n')
  const literals = (codeOnly.match(/'DshNotification'/g) || []).length
  assert.equal(literals, 3, "除 param 默认值与两处兜底外不应再有写死的 'DshNotification'（实际 " + literals + ' 处）')
})

test('新增字段都从注册表读，且 ShowBanner / 全局开关读的是各自的键', () => {
  assert.ok(src.includes("Get-RegValue $appKey 'ShowBanner'"), 'appShowBanner 要读本应用键的 ShowBanner')
  assert.ok(src.includes("Get-RegValue $appKey 'Enabled'"), 'appEnabled 仍然读本应用键')
  assert.ok(src.includes("Get-RegValue 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings' 'NOC_GLOBAL_SETTING_TOASTS_ENABLED'"),
    'globalToastsEnabled 要读 Notifications\\Settings 根键（不带 AUMID）')
  // 没设过 = null，不能拿 0 当默认值
  assert.ok(/appShowBanner\s*=\s*\$null/.test(src) && /globalToastsEnabled\s*=\s*\$null/.test(src))
})

test('Issue #3：setting 首次读不到时 200ms 后重试一次，并透出 settingSource 来源', () => {
  assert.ok(src.includes('for ($attempt = 0; $attempt -lt 2; $attempt++)'),
    'setting 为 null/空串/异常时必须再尝试一次（共两次）')
  assert.ok(src.includes('Start-Sleep -Milliseconds 200'), '重试前必须短暂等待 200ms')
  assert.ok(src.includes("([string]$settingValue) -ne ''"), '空串也必须视为未取到并重试')
  assert.ok(src.includes("settingSource = 'winrt'"), '有效枚举时必须标记 winrt')
  assert.ok(src.includes("settingSource = 'registry'"), 'Unknown 且注册表明确关闭时标记 registry')
  assert.ok(src.includes("settingSource = 'unknown'"), '无结论时必须标记 unknown')
  // 注册表只解释来源，不能改写 setting 本身
  assert.ok(!/\$r\.setting\s*=\s*\$r\.(toastEnabled|globalToastsEnabled)/.test(src))
  assert.ok(src.includes('protocolCommand') && src.includes('dshOpenCommand'), '点击协议两条 command 必须继续透出')
})

test('SHQueryUserNotificationState 的 P/Invoke 必须是 out 参数（否则进程崩 0xC0000005）', () => {
  assert.ok(src.includes('public static extern int SHQueryUserNotificationState(out int state);'),
    '签名必须是 HRESULT SHQueryUserNotificationState(out int state)')
  assert.ok(src.includes('SHQueryUserNotificationState([ref]$qunsState)'), '调用时要传 [ref]')
  // best-effort：整段在 try/catch 里，失败只能是 null，不能中断探针
  assert.ok(src.includes('} catch { $qunsRaw = $null }'), 'P/Invoke 失败要落到 null')
  assert.ok(!/quns[^\n]*\$r\.error\s*=/.test(src), 'QUNS 失败不该污染 error 字段（会被当成探针故障）')
})

test('真跑一次：输出一行合法 JSON，aumid 回显传入值', (t) => {
  if (liveSkip()) { t.skip(liveSkip()); return }
  assert.equal(LIVE.status, 0, '退出码必须是 0（P/Invoke 签名写错会直接崩成非 0）')
  const lines = LIVE.raw.trim().split(/\r?\n/)
  assert.equal(lines.length, 1, '只能有输出一行，实际 ' + lines.length)
  assert.equal(LIVE.parsed.aumid, 'DshNotificationProbeTest', '-Aumid 必须生效（也证明没有写死身份）')
})

test('真跑一次：20 个字段齐全，新旧字段都在同一份 JSON 里', (t) => {
  if (liveSkip()) { t.skip(liveSkip()); return }
  for (const key of FIELDS) assert.ok(key in LIVE.parsed, '缺字段：' + key)
})

test('Tier-1 探针提速：已知路径优先 + 宿主缓存兜底防瞬时漏检误报', () => {
  assert.ok(src.includes("'DSH Notification.lnk'"), '已知快捷方式候选必须先查')
  assert.ok(src.includes('if (-not $r.shortcut) {'), '全递归扫描必须降级为兜底（找到即跳过）')
  const host = readFileSync(resolve(here, '..', 'index.js'), 'utf8')
  assert.ok(host.includes('probe shortcut reused from cache'), '宿主必须有漏检缓存兜底（防假横幅）')
})

test('协议目标文件校验：解析 command 里的路径并 Test-Path，失败时保持 null（向后兼容）', () => {
  assert.ok(src.includes('protocolTargetExists'), '探针要输出 protocolTargetExists 字段')
  assert.ok(src.includes('Test-Path -LiteralPath $targetPath'),
    '必须对解析出来的脚本路径做 Test-Path（升级/搬迁后 command 字符串还在、文件没了）')
  // 解析不出路径时存在性保持 $null（旧行为：只看 protocolOk），不能自作主张判 false；
  // 但"当前目录"比对在 command 存在却解析不出绝对路径时必须判 false 触发重注册（死角 P2-2）
  assert.ok(/protocolTargetExists\s*=\s*\$null/.test(src))
  assert.ok(src.includes('$r.protocolTargetCurrent = $false'), '解析不出绝对路径必须判"不是当前版本"')
  assert.ok(src.includes('$targetDir -ieq $currentDir'), '必须与当前探针所在目录比对，不能只看文件存在')
  assert.ok(src.includes('notify-action-(?:hidden\\.vbs|handler\\.ps1)'), '只校验本插件自己的处理程序路径')
})

test('VBS/WSH 探针：真跑一次无害 .vbs、限时、清理，并输出 vbsOk/wshDisabled', () => {
  assert.ok(src.includes('vbsOk') && src.includes('wshDisabled'), '必须输出 vbsOk / wshDisabled')
  assert.ok(src.includes("WScript.Quit 0"), '探针必须是极简无害的 WScript.Quit 0')
  assert.ok(src.includes('WaitForExit(5000)'), '探针必须限时，不能挂住整个探针')
  assert.ok(src.includes('Remove-Item -LiteralPath $probeFile'), '临时 .vbs 必须清理')
  assert.ok(src.includes('vbscript.dll'), '必须检查 vbscript.dll 存在性')
  assert.ok(src.includes("Windows Script Host\\Settings"), '必须读 HKLM/HKCU 的 WSH Enabled 策略')
})

test('图标目标探针：IconUri 指向的文件不存在时要能报出来', () => {
  assert.ok(src.includes('iconTargetExists'), '必须输出 iconTargetExists')
  assert.ok(src.includes("'IconUri'"), '必须读当前 AUMID 键的 IconUri')
  assert.ok(src.includes('Test-Path -LiteralPath $iconPath'), '必须检测图标路径是否存在')
})

test('图标探针：主路径读 AppUserModelId 键（install-aumid.ps1 的写入处），Settings 只作兼容回退', () => {
  const iPrimary = src.indexOf("'HKCU:\\Software\\Classes\\AppUserModelId\\' + $Aumid")
  assert.ok(iPrimary >= 0, '主路径必须是 HKCU:\\Software\\Classes\\AppUserModelId\\<AUMID>')
  const iFallback = src.indexOf('Get-ItemProperty -LiteralPath $AppKey -Name')
  assert.ok(iFallback > iPrimary, 'Notifications\\Settings 的读取必须排在主路径之后（仅兼容旧安装）')
})

test('图标探针（mock 注册表）：从 AppUserModelId 读 IconUri 并正确输出 iconTargetExists', (t) => {
  if (liveSkip()) { t.skip(liveSkip()); return }
  const dir = mkdtempSync(join(tmpdir(), 'dsh-notify-state-icon-'))
  try {
    const iconFile = join(dir, 'icon.ico')
    const missingFile = join(dir, 'gone.ico')
    writeFileSync(iconFile, 'x')
    const fn = extractPsFunction(src, 'Get-IconTargetExists')
    const q = (s) => "'" + String(s).replace(/'/g, "''") + "'"
    const fileUri = 'file:///' + iconFile.replace(/\\/g, '/')
    const harness = [
      '$ErrorActionPreference = "Continue"',
      '# 只 mock 探针函数会调用的两个命令：绝不触碰真实 HKCU 注册表。',
      'function Get-ItemProperty {',
      '  param([string]$LiteralPath, [string]$Name, $ErrorAction)',
      '  if ($Name -ne "IconUri") { return $null }',
      '  if ($LiteralPath -like "*AppUserModelId*") {',
      '    if ($env:MOCK_PRIMARY) { return [pscustomobject]@{ IconUri = $env:MOCK_PRIMARY } }',
      '  } elseif ($LiteralPath -like "*Notifications\\Settings*") {',
      '    if ($env:MOCK_FALLBACK) { return [pscustomobject]@{ IconUri = $env:MOCK_FALLBACK } }',
      '  }',
      '  return $null',
      '}',
      'function Test-Path { param([string]$LiteralPath) return ($LiteralPath -eq $env:MOCK_EXISTING) }',
      fn,
      '$appKey = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings\\MockAumid"',
      '$env:MOCK_EXISTING = ' + q(iconFile),
      '$out = [ordered]@{}',
      '$env:MOCK_PRIMARY = ' + q(iconFile) + '; $env:MOCK_FALLBACK = ""',
      '$out.primaryExists = Get-IconTargetExists "MockAumid" $appKey',
      '$env:MOCK_PRIMARY = ""; $env:MOCK_FALLBACK = ' + q(iconFile),
      '$out.fallbackOnly = Get-IconTargetExists "MockAumid" $appKey',
      '$env:MOCK_PRIMARY = ' + q(missingFile) + '; $env:MOCK_FALLBACK = ' + q(iconFile),
      '$out.primaryMissing = Get-IconTargetExists "MockAumid" $appKey',
      '$env:MOCK_PRIMARY = ""; $env:MOCK_FALLBACK = ""',
      '$out.none = Get-IconTargetExists "MockAumid" $appKey',
      '$env:MOCK_PRIMARY = ' + q(fileUri) + '; $env:MOCK_FALLBACK = ""',
      '$out.fileUri = Get-IconTargetExists "MockAumid" $appKey',
      '$out | ConvertTo-Json -Compress',
    ].join('\r\n')
    const harnessPath = join(dir, 'icon-probe-mock.ps1')
    writeFileSync(harnessPath, harness, 'utf8')
    const run = spawnSync(ps51, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', harnessPath], { encoding: 'utf8', timeout: 60000 })
    let parsed = null
    try { parsed = JSON.parse(String(run.stdout || '').trim()) } catch { parsed = null }
    assert.ok(parsed, 'mock harness 必须输出一行 JSON，实际 stdout=' + JSON.stringify(String(run.stdout || '').slice(0, 300)) + ' stderr=' + JSON.stringify(String(run.stderr || '').slice(0, 300)))
    assert.equal(parsed.primaryExists, true, '主键 IconUri 指向存在的文件 → true')
    assert.equal(parsed.fallbackOnly, true, '主键没有 IconUri 时兼容回退仍生效')
    assert.equal(parsed.primaryMissing, false, '主键有值（哪怕文件没了）就不得回退到兼容键')
    assert.equal(parsed.none, null, '两处都没有 IconUri → null（未知，不是 false）')
    assert.equal(parsed.fileUri, true, 'file:/// URI 必须先转成本地路径再检测')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('探针细节回归：注册表路径用 LiteralPath、快速路径覆盖开始菜单子目录、兜底 JSON 过滤控制字符', () => {
  assert.ok(!src.includes('-not (Test-Path $path)'), 'Get-RegValue 必须用 Test-Path -LiteralPath')
  assert.ok(src.includes('-not (Test-Path -LiteralPath $path)'))
  assert.ok(src.includes('Get-ChildItem -LiteralPath $d -Directory'), '快速路径必须覆盖开始菜单子目录')
  assert.ok(src.includes("'[\\r\\n\\t]'"), '兜底 JSON 拼接必须过滤 CR/LF/TAB')
  assert.ok(src.includes("-replace '\"', '\\\"'"), '兜底 JSON 拼接必须转义引号')
  assert.ok(src.includes("-replace '\\\\', '\\\\\\\\'"), '兜底 JSON 拼接必须转义反斜杠')
  assert.ok(src.includes('$proc.Dispose()'), '探针进程对象必须 Dispose')
  // TEMP 缺失 = 探针没跑成 = 未知：vbsOk 与 wshDisabled 都必须是 null，绝不能断言被禁用。
  assert.ok(!src.includes('$r.wshDisabled = $false'), 'TEMP 缺失时不能断言 WSH 被禁用（未知≠禁用）')
  assert.match(src, /\$r\.vbsOk = \$null\s*\r?\n\s*\$r\.wshDisabled = \$null/, 'TEMP 缺失时 vbsOk 与 wshDisabled 同为 null（语义一致）')
})

test('真跑一次：新字段取值类型合理，quns 与枚举表自洽', (t) => {
  if (liveSkip()) { t.skip(liveSkip()); return }
  const j = LIVE.parsed
  for (const key of ['appShowBanner', 'globalToastsEnabled']) {
    assert.ok(j[key] === null || j[key] === 0 || j[key] === 1, key + ' 只能是 null/0/1，实际 ' + JSON.stringify(j[key]))
  }
  for (const key of ['vbsOk', 'wshDisabled', 'iconTargetExists']) {
    assert.ok(j[key] === null || typeof j[key] === 'boolean', key + ' 只能是 null/boolean，实际 ' + JSON.stringify(j[key]))
  }
  if (j.vbsOk === true) assert.equal(j.wshDisabled, false, 'vbsOk=true 时 wshDisabled 必须为 false')
  // settingSource 必须与 setting/注册表取值自洽（只是来源标注，不改写 setting）
  assert.ok(['winrt', 'registry', 'unknown'].includes(j.settingSource), 'settingSource 只能是三值之一，实际 ' + JSON.stringify(j.settingSource))
  if (['Enabled', 'DisabledForApplication', 'DisabledForUser', 'DisabledByGroupPolicy', 'DisabledByManifest'].includes(j.setting)) {
    assert.equal(j.settingSource, 'winrt')
  }
  if (j.setting === 'Unknown') {
    const regOff = String(j.toastEnabled) === '0' || String(j.globalToastsEnabled) === '0'
    assert.equal(j.settingSource, regOff ? 'registry' : 'unknown')
  }
  if (j.quns !== null) {
    assert.equal(Number.isInteger(j.quns), true, 'quns 必须是整数')
    assert.ok(j.quns >= 1 && j.quns <= 7, 'quns 必须在 1..7，实际 ' + j.quns)
    assert.equal(j.qunsName, describeQuns(j.quns), 'PowerShell 的映射和 health.js 的枚举表必须一致')
    assert.ok(Object.values(QUNS_NAMES).includes(j.qunsName))
  } else {
    // 拿不到就只能是 null；名字也跟着是 null，且 error 不能被它污染
    assert.equal(j.qunsName, null)
  }
})

test('真跑一次：探针结果能直接喂给 evaluateHealth，不抛异常且给出已知状态码', (t) => {
  if (liveSkip()) { t.skip(liveSkip()); return }
  const h = evaluateHealth({ probe: LIVE.parsed, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(typeof h.code, 'string')
  assert.equal(typeof h.level, 'string')
  assert.ok(Array.isArray(h.actions) && h.actions.length >= 0)
  assert.ok(['ok', 'never_verified', 'no_identity', 'os_disabled_app', 'os_disabled_policy', 'os_disabled_user',
    'os_disabled_manifest', 'os_disabled_unknown', 'os_toasts_off', 'banner_off', 'no_protocol',
    'protocol_target_missing', 'selfcheck_timeout', 'recovered', 'suppressed_dnd', 'suppressed_locked',
    'delivery_failed', 'no_desktop_session', 'ps_constrained', 'disabled'].includes(h.code), '未知状态码：' + h.code)
  if (h.code === 'suppressed_dnd' || h.code === 'suppressed_locked') {
    assert.ok(h.actions.length > 0, '抑制类状态必须给动作')
    assert.ok(h.actions.includes(ACTIONS.TEST) || h.actions.includes(ACTIONS.OPEN_SETTINGS))
  }
})
