# origin: dsh-agent/deepseek-v4.1-flash | 2026-11-29T09:10:00+08:00 | 回滚 install-aumid.ps1 的系统改动；只删本插件创建的快捷方式，不删别人的 DSH.lnk
#
# 归属保护（评审 P0-3）：
#   优先读旁路标记 %LOCALAPPDATA%\dsh-notification\aumid-install.json，只删它记录的 lnk 路径；
#   标记不存在时按历史安装处理：仅当 DSH.lnk / DSH Notification.lnk 的
#   PKEY_AppUserModel_ID 等于本插件 AUMID（DshNotification）才删除。
#   因此别人建的 DSH.lnk 不会被删。
#
# 幂等：什么都没装时输出 NOT_INSTALLED 并返回 0；出错返回 1 且输出中文原因。
$ErrorActionPreference = 'Stop'

$AUMID = 'DshNotification'
$DISPLAY = 'DSH'
$key = "HKCU:\Software\Classes\AppUserModelId\$AUMID"
$markerDir = Join-Path $env:LOCALAPPDATA 'dsh-notification'
$markerFile = Join-Path $markerDir 'aumid-install.json'
$lnkDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$defaultLnk = Join-Path $lnkDir "$DISPLAY.lnk"
$fallbackLnk = Join-Path $lnkDir "$DISPLAY Notification.lnk"

# 读 lnk 的 PKEY_AppUserModel_ID（Shell 属性 System.AppUserModel.ID）。
# 实测：C# 里对 ShellLink 的 IPropertyStore::GetValue 读回 vt=0（拿不到值），
# 而 Shell.Application 的 ExtendedProperty 能稳定读到，所以这里用后者。
$script:ShellApp = $null
function Get-LnkAumid([string]$lnkPath) {
  try {
    if (-not $script:ShellApp) { $script:ShellApp = New-Object -ComObject Shell.Application }
    $folder = $script:ShellApp.Namespace((Split-Path -Parent $lnkPath))
    if (-not $folder) { return $null }
    $item = $folder.ParseName((Split-Path -Leaf $lnkPath))
    if (-not $item) { return $null }
    $v = $item.ExtendedProperty('System.AppUserModel.ID')
    if ($null -eq $v) { return $null }
    $s = ([string]$v).Trim()
    if ($s.Length -eq 0) { return $null }
    return $s
  } catch {
    return $null
  }
}

try {
  if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA 为空，无法定位安装标记（请用当前用户身份运行）' }

  $removed = New-Object System.Collections.ArrayList
  $kept = New-Object System.Collections.ArrayList

  # 1) 清通知中心里本 AUMID 的历史通知（非致命）
  try {
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] | Out-Null
    $hist = [Windows.UI.Notifications.ToastNotificationManager]::History
    $hist.Clear($AUMID)
  } catch { Write-Output 'note: could not clear toast history (non-fatal)' }

  # 2) 删快捷方式：有标记只删标记记录的路径；无标记只删 AUMID 确实是本插件的
  $recorded = $null
  if (Test-Path -LiteralPath $markerFile) {
    try { $recorded = Get-Content -LiteralPath $markerFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $recorded = $null }
  }

  if ($recorded -and $recorded.lnkPath) {
    $p = [string]$recorded.lnkPath
    if (Test-Path -LiteralPath $p) {
      $owner = Get-LnkAumid $p
      if ($owner -eq $AUMID) {
        Remove-Item -LiteralPath $p -Force
        [void]$removed.Add($p)
      } else {
        [void]$kept.Add("$p（AUMID=$owner，已不是本插件的快捷方式，保留）")
      }
    }
  } else {
    # 历史安装没有标记：逐个候选核对 AUMID，只删确实是本插件的
    foreach ($p in @($defaultLnk, $fallbackLnk)) {
      if (Test-Path -LiteralPath $p) {
        $owner = Get-LnkAumid $p
        if ($owner -eq $AUMID) {
          Remove-Item -LiteralPath $p -Force
          [void]$removed.Add($p)
        } else {
          [void]$kept.Add("$p（AUMID=$owner，不是本插件创建的，保留）")
        }
      }
    }
  }

  # 3) 删注册表键（键名就是本插件 AUMID，属于自己）
  if (Test-Path $key) {
    Remove-Item -Path $key -Recurse -Force
    [void]$removed.Add("HKCU:\Software\Classes\AppUserModelId\$AUMID")
  }

  # 4) 清掉 install-aumid.ps1 复制到标记目录的稳定图标；留着会让下面的空目录判定永远不成立
  $stableIcon = Join-Path $markerDir 'icon.ico'
  if (Test-Path -LiteralPath $stableIcon) {
    Remove-Item -LiteralPath $stableIcon -Force
    [void]$removed.Add($stableIcon)
  }

  # 5) 删安装标记（最后一步，失败时标记还在，下次还能重试）
  if (Test-Path -LiteralPath $markerFile) { Remove-Item -LiteralPath $markerFile -Force }
  if ((Test-Path -LiteralPath $markerDir) -and -not (Get-ChildItem -LiteralPath $markerDir -Force | Select-Object -First 1)) {
    Remove-Item -LiteralPath $markerDir -Force
  }

  foreach ($k in $kept) { Write-Output "KEPT=$k" }
  if ($removed.Count -eq 0) { Write-Output 'NOT_INSTALLED: 没有找到本插件的通知身份或快捷方式，无需卸载' }
  else { foreach ($r in $removed) { Write-Output "REMOVED=$r" } }
  Write-Output "AUMID_UNINSTALLED aumid=$AUMID"
  exit 0
} catch {
  [Console]::Error.WriteLine("失败：$($_.Exception.Message)")
  exit 1
}
