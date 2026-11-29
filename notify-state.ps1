# origin: lead/deepseek-v4.1-flash | 2026-11-29T21:30:00+08:00 | self-check probe: one JSON line describing whether DSH toasts can be shown
#
# ASCII ONLY on purpose: no BOM needed, no codepage trap. Do NOT add non-ASCII here.
# Fields: aumid, shortcut, shortcutConflict, setting, toastEnabled, appEnabled,
#         protocolCommand, protocolOk, psVersion, osBuild, sessionName, sessionId,
#         explorerInSession, languageMode, error
$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { $OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$AUMID = 'DshNotification'

# ---- environment facts first (plain scalars, no hashtable yet) -------------------
# Rationale: "cannot work on this device" is often not the plugin's fault but the
# session having no desktop shell (service session / headless / RDP disconnected).
$mySid = $null
try { $mySid = (Get-Process -Id $PID).SessionId } catch { }

$hasExplorer = $false
try {
  $explorerProcs = @(Get-Process explorer -ErrorAction SilentlyContinue)
  foreach ($proc in $explorerProcs) {
    if ([int]$proc.SessionId -eq [int]$mySid) { $hasExplorer = $true }
  }
} catch { }

$langMode = $null
try { $langMode = [string]$ExecutionContext.SessionState.LanguageMode } catch { }

$osBuild = $null
try { $osBuild = [string][Environment]::OSVersion.Version.Build } catch { }

$r = [ordered]@{
  aumid            = $AUMID
  shortcut         = $null
  shortcutConflict = $false
  setting          = 'Unknown'
  toastEnabled     = $null
  appEnabled       = $null
  protocolCommand  = $null
  protocolOk       = $false
  psVersion        = $PSVersionTable.PSVersion.ToString()
  osBuild          = $osBuild
  sessionName      = $env:SESSIONNAME
  sessionId        = $mySid
  explorerInSession = $hasExplorer
  languageMode     = $langMode
  error            = $null
}

# 1) Start Menu shortcuts whose AppUserModelID is ours
try {
  $dirs = @(
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
    (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
  )
  $shell = New-Object -ComObject Shell.Application
  foreach ($d in $dirs) {
    if (-not (Test-Path $d)) { continue }
    Get-ChildItem $d -Filter '*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
      try {
        $item = $shell.Namespace($_.DirectoryName).ParseName($_.Name)
        $id = $item.ExtendedProperty('System.AppUserModel.ID')
        if ($id -eq $AUMID -and -not $r.shortcut) { $r.shortcut = $_.FullName }
        if ($_.Name -eq 'DSH.lnk' -and $id -and $id -ne $AUMID) { $r.shortcutConflict = $true }
      } catch { }
    }
  }
} catch { if (-not $r.error) { $r.error = 'shell: ' + $_.Exception.Message } }

# 2) WinRT verdict: what does Windows think of this AUMID right now
try {
  [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
  $n = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($AUMID)
  if (-not $n) {
    $r.setting = 'NoIdentity'
  } else {
    # A freshly registered identity may still report $null here; do not assume Enabled.
    $settingValue = $n.Setting
    if ($null -eq $settingValue) { $r.setting = 'Unknown' } else { $r.setting = [string]$settingValue }
  }
} catch {
  $r.setting = 'Unknown'
  if (-not $r.error) { $r.error = 'winrt: ' + $_.Exception.Message }
}

# 3) Registry toggles (null = not set = system default)
function Get-RegValue([string]$path, [string]$name) {
  try {
    if (-not (Test-Path $path)) { return $null }
    return (Get-ItemProperty -Path $path -Name $name -ErrorAction Stop).$name
  } catch { return $null }
}
$r.toastEnabled = Get-RegValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications' 'ToastEnabled'
$r.appEnabled = Get-RegValue ('HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\' + $AUMID) 'Enabled'

# 4) Protocol registration
try {
  $proto = 'HKCU:\Software\Classes\dshnotify\shell\open\command'
  if (Test-Path $proto) { $r.protocolCommand = [string](Get-Item $proto).GetValue('') }
} catch { }
if ($r.protocolCommand) { $r.protocolOk = [bool]($r.protocolCommand -match 'notify-action-hidden\.vbs|notify-action-handler\.ps1') }

$r | ConvertTo-Json -Compress
