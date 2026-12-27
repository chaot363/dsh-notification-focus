// origin: lead/deepseek-v4.1-flash | 2026-12-26T17:52:01+08:00 | toast-script：从 index.js 拆出的 Windows toast PowerShell 模板与 suppressed-exit 纯辅助（零依赖/无副作用）

// PowerShell 5.1 脚本：用 WinRT ToastNotificationManager 弹原生 toast。
// 传值走环境变量 + \uXXXX 纯 ASCII，绕开 PS 5.1 的 GBK 管道乱码；
// XML 转义用 SecurityElement::Escape 防注入。自建 AUMID 'DshNotification'（已注册）。
// 三行 text（标题/副标题/正文）+ 可配置音效。
// 🔴 故意不放 <image>：appLogoOverride 会变成正文大圆圈；鲸鱼改由 AUMID 身份链
//    （纯路径 IconUri + 带 AUMID 属性的快捷方式 + 进程声明）显示在标题栏左侧小图标位。
export const TOAST_SCRIPT = `param(
  [string]$Tag = '',
  [string]$Group = ''
)
$ErrorActionPreference = 'Stop'
# 摘掉外部编译器的库路径：用户机器上 LIB/INCLUDE 可能指向已删除的 旧版 VC 目录，
# 会让下面那步现场编译直接失败，整条通知脚本就中止了（真机根因，2026-11-29）。
foreach ($v in 'LIB','INCLUDE','LIBPATH') { try { Remove-Item -Path ('Env:' + $v) -ErrorAction SilentlyContinue } catch { } }
# 让 stderr 走 UTF-8：Node 侧按 UTF-8 解码，否则中文报错会变成一堆 ◆◆（实测踩过）
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
# 通知身份：由 Host 侧解析后注入（优先用 DSH 自带身份，见 identity.js）。
# 实测（2026-11-29）：CreateToastNotifier(显式 AUMID) **不需要**先声明进程 AUMID，
# 所以这里不再现场编译 C# —— 那段编译依赖 csc 与干净的 PATH，正是用户机器上失败的那一步
# （用户的 LIB/INCLUDE 指向已删除的 旧版 VC 目录 → Add-Type 失败 → 整条脚本中止 → 一条都不弹）。
$aumid = $env:DSH_TOAST_AUMID
if (-not $aumid) { $aumid = 'DshNotification' }
function Decode-UE([string]$s) {
  if (-not $s) { return '' }
  return [regex]::Replace($s, '\\\\u([0-9a-fA-F]{4})', {
    param($m) [string][char][Convert]::ToInt32($m.Groups[1].Value, 16)
  })
}
$t = [System.Security.SecurityElement]::Escape((Decode-UE $env:DSH_TOAST_TITLE))
$s = [System.Security.SecurityElement]::Escape((Decode-UE $env:DSH_TOAST_SUBTITLE))
$b = [System.Security.SecurityElement]::Escape((Decode-UE $env:DSH_TOAST_BODY))
$audio = $env:DSH_TOAST_AUDIO
if (-not $audio) { $audio = 'Notification.IM' }
$audioXml = if ($audio -eq 'None') { '<audio silent="true"/>' } else { '<audio src="ms-winsoundevent:' + [System.Security.SecurityElement]::Escape($audio) + '" loop="false"/>' }
# 点击回跳（实验性，默认关）：点 toast 用协议激活拉起 DSH。非打包 AUMID 的协议激活行为
# 需真机验证——设 DSH_NOTIFICATION_CLICK=1 开启。launch 指向已注册的 dsh:// 协议。
$click = $env:DSH_TOAST_CLICK
$launchXml = ''
$launch = $env:DSH_TOAST_LAUNCH
if (-not $launch) { $launch = 'dsh://open' }
if ($click -eq '1') { $launchXml = ' activationType="protocol" launch="' + [System.Security.SecurityElement]::Escape($launch) + '"' }
# 审批通知长显：scenario="reminder" 在没有后台激活按钮的桌面路径上会被系统静默忽略
# （官方文档原话，2026-12-13 平台盘点实证），真实上限是 duration="long" 的约 25 秒；
# reminder 属性保留着不做实际承诺。文案因此只写"长显"，不写"驻留直到处理"。
$stickyXml = ''
if ($env:DSH_TOAST_STICKY -eq '1') { $stickyXml = ' scenario="reminder" duration="long"' }
# toast 按钮（默认关）：XML 已由 Node 侧转义，这里只还原 unicode 转义，不再二次转义。
# 关闭时不追加任何内容，保证默认 toast XML 与改动前逐字节一致。
$bodyXml = $audioXml
if ($env:DSH_TOAST_ACTIONS) { $bodyXml = $audioXml + [Environment]::NewLine + (Decode-UE $env:DSH_TOAST_ACTIONS) }
$xml = @"
<toast useButtonStyle="true"$launchXml$stickyXml>
  <visual><binding template="ToastGeneric">
    <text>$t</text>
    <text>$s</text>
    <text>$b</text>
  </binding></visual>
  $bodyXml
</toast>
"@
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType=WindowsRuntime] | Out-Null
$doc = New-Object Windows.Data.Xml.Dom.XmlDocument
$doc.LoadXml($xml)
$toast = New-Object Windows.UI.Notifications.ToastNotification($doc)
$tagVal = if ($Tag) { $Tag } else { [string]$env:DSH_TOAST_TAG }
$groupVal = if ($Group) { $Group } else { [string]$env:DSH_TOAST_GROUP }
if ($tagVal) {
  $tagSafe = [regex]::Replace($tagVal, '[^A-Za-z0-9._-]', '')
  if ($tagSafe.Length -gt 64) { $tagSafe = $tagSafe.Substring(0, 64) }
  if ($tagSafe) { try { $toast.Tag = $tagSafe } catch { } }
}
if ($groupVal) {
  $groupSafe = [regex]::Replace($groupVal, '[^A-Za-z0-9._-]', '')
  if ($groupSafe.Length -gt 64) { $groupSafe = $groupSafe.Substring(0, 64) }
  if ($groupSafe) { try { $toast.Group = $groupSafe } catch { } }
}
# Tier-1 平台小件：重启后自动清除通知中心里的残留 toast（避免看到过期审批卡误点；1903+ 支持）
try { $toast.ExpiresOnReboot = $true } catch { }
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid)
# 🔴 2026-11-30 用户模拟复核 P0-1/P1-1：系统以 MANIFEST / 用户 / 策略为由禁用时，
# Show() 不抛异常、通知被**静默丢弃** → 旧脚本仍 exit 0，Host 把它当"投递成功"，
# 状态行于是显示绿色"最近一条真发成功"。Show 前先读 Setting：命中已知禁用值就
# 写 stderr 并以退出码 3 结束，把"静默丢弃"变成可见失败（Host 侧据此记确定性失败）。
# 读 Setting 失败时 fail-open（继续 Show），不因为探测异常把正常通知拦掉。
$notifierSetting = $null
try { $notifierSetting = [string]$notifier.Setting } catch { $notifierSetting = $null }
$knownDisabled = @('DisabledForApplication','DisabledForUser','DisabledByGroupPolicy','DisabledByManifest')
if ($notifierSetting -and ($knownDisabled -contains $notifierSetting)) {
  [Console]::Error.WriteLine('toast suppressed by Windows: Setting=' + $notifierSetting)
  exit 3
}
$notifier.Show($toast)
`
// 兜底脚本的概念已取消（2026-11-29）：旧版这里会"去掉现场编译 C# 的标记块再发一次"，
// 但现在 toast 路径不再编译任何东西，失败只可能来自 WinRT/系统侧，重试同一脚本没有意义。
// 保留这个导出名是为了让 __test 与旧测试不炸；它现在与 TOAST_SCRIPT 完全相同。
export const TOAST_SCRIPT_BASIC = TOAST_SCRIPT

// toast 脚本在 Show 前发现"Windows 明确禁用"时的退出码（见 TOAST_SCRIPT 里的 $knownDisabled）。
// 这是**确定性失败**：脚本本身没坏，是系统拒绝显示，再回退 TOAST_SCRIPT_BASIC 重跑同一脚本
// 只会再被拒一次、还会把"静默丢弃"伪装成"发过了"——所以绝不为这个码回退。
export const TOAST_SUPPRESSED_EXIT = 3
/** 纯函数（便于单测）：这次投递结果是不是"系统明确拒发"的确定性失败。 */
export function isSuppressedDelivery(result) {
  return Boolean(result && result.code === TOAST_SUPPRESSED_EXIT)
}
