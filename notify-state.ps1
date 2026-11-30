# origin: lead/deepseek-v4.1-flash | 2026-11-29T23:05:00+08:00 | self-check probe: one JSON line describing whether DSH toasts can be shown
#
# ASCII ONLY on purpose: no BOM needed, no codepage trap. Do NOT add non-ASCII here.
# (2026-11-29: a Chinese comment in a BOM-less .ps1 was decoded as GBK by PS 5.1 and the
#  process enumeration silently returned 0. Keep this file 7-bit.)
# Fields: aumid, shortcut, shortcutConflict, setting, toastEnabled, appEnabled,
#         appShowBanner, globalToastsEnabled, quns, qunsName,
#         protocolCommand, protocolOk, protocolTargetExists, psVersion, osBuild, sessionName, sessionId,
#         explorerInSession, languageMode, error
#
# -Aumid lets the caller probe another notification identity without editing this file.
# Called with no argument it behaves exactly as before ('DshNotification').
param([string]$Aumid = 'DshNotification')

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { $OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

# ---- AUMID normalization (plain scalars, no locale dependency) --------------------
# An empty AUMID (or one carrying a path separator / quote) would point the registry
# path at a different key and could produce invalid JSON later. Fall back to the default.
try {
  $Aumid = ([string]$Aumid).Trim()
  if ($Aumid -eq '' -or $Aumid -match '[\\/"]') { $Aumid = 'DshNotification' }
} catch { $Aumid = 'DshNotification' }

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
  aumid            = $Aumid
  shortcut         = $null
  shortcutConflict = $false
  setting          = 'Unknown'
  toastEnabled     = $null
  appEnabled       = $null
  appShowBanner    = $null
  globalToastsEnabled = $null
  quns             = $null
  qunsName         = $null
  protocolCommand  = $null
  protocolOk       = $false
  protocolTargetExists = $null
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
    # Recursive on purpose: an app shortcut may live in a subfolder (e.g. Programs\DeepSeek Harness\).
    # The identity resolver (resolve-identity.ps1) is recursive too -- if this probe were not,
    # we would pick the host identity and then report shortcut=null for it (independent review P1).
    # Skip "Startup" and never follow reparse points (this machine has directory junctions on Desktop;
    # a non-safe walk cost 7 seconds there).
    $stack = New-Object System.Collections.Stack
    $stack.Push($d)
    while ($stack.Count -gt 0) {
      $cur = [string]$stack.Pop()
      $files = @()
      try { $files = @(Get-ChildItem -LiteralPath $cur -Filter '*.lnk' -ErrorAction SilentlyContinue) } catch { $files = @() }
      foreach ($f in $files) {
        try {
          $item = $shell.Namespace($f.DirectoryName).ParseName($f.Name)
          $id = $item.ExtendedProperty('System.AppUserModel.ID')
          if ($id -eq $Aumid -and -not $r.shortcut) { $r.shortcut = $f.FullName }
          if ($f.Name -eq 'DSH.lnk' -and $id -and $id -ne $Aumid) { $r.shortcutConflict = $true }
        } catch { }
      }
      try {
        foreach ($sub in [System.IO.Directory]::EnumerateDirectories($cur)) {
          try {
            if ((Split-Path -Leaf $sub) -ieq 'Startup') { continue }
            $attr = [System.IO.File]::GetAttributes($sub)
            if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
          } catch { continue }
          $stack.Push($sub)
        }
      } catch { }
    }
  }
} catch { if (-not $r.error) { $r.error = 'shell: ' + $_.Exception.Message } }

# 2) WinRT verdict: what does Windows think of this AUMID right now
try {
  [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
  $n = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($Aumid)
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
# Per-app switches live under the AUMID key. Enabled=0 kills the app globally;
# ShowBanner=0 keeps it in the Action Center only -- the classic "history has it, screen
# never showed it" case, and the single most common silent-suppression cause.
$appKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\' + $Aumid
$r.appEnabled = Get-RegValue $appKey 'Enabled'
$r.appShowBanner = Get-RegValue $appKey 'ShowBanner'
# Global toast switch (Notifications\Settings root, *without* an AUMID).
$r.globalToastsEnabled = Get-RegValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings' 'NOC_GLOBAL_SETTING_TOASTS_ENABLED'

# 4) Shell notification state (SHQueryUserNotificationState) -- best effort only.
#    It is the only way to see quiet hours / focus assist, fullscreen D3D, presentation
#    mode and a locked session. Values: 1 NOT_PRESENT, 2 BUSY, 3 D3D_FULL_SCREEN,
#    4 PRESENTATION_MODE, 5 ACCEPTS_NOTIFICATIONS, 6 QUIET_TIME, 7 APP.
#    The P/Invoke signature MUST be: HRESULT SHQueryUserNotificationState(out int state).
#    Declaring it without the out parameter ("int SHQueryUserNotificationState()") makes
#    the native call write through a garbage pointer and kills this whole PowerShell
#    process with 0xC0000005 -- that crash was hit for real, so: out param + try/catch.
#    Any failure leaves quns null; it must never break the probe or touch $r.error.
try {
  $qunsRaw = $null
  if (-not ('Dsh.QunsApi' -as [type])) {
    Add-Type -Namespace Dsh -Name QunsApi -ErrorAction Stop -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("shell32.dll")]
public static extern int SHQueryUserNotificationState(out int state);
'@
  }
  $qunsState = 0
  $qunsHr = [Dsh.QunsApi]::SHQueryUserNotificationState([ref]$qunsState)
  if ($qunsHr -eq 0) { $qunsRaw = [int]$qunsState }
} catch { $qunsRaw = $null }
$r.quns = $qunsRaw
if ($null -ne $qunsRaw) {
  try {
    $r.qunsName = switch ([int]$qunsRaw) {
      1 { 'NOT_PRESENT' }
      2 { 'BUSY' }
      3 { 'D3D_FULL_SCREEN' }
      4 { 'PRESENTATION_MODE' }
      5 { 'ACCEPTS_NOTIFICATIONS' }
      6 { 'QUIET_TIME' }
      7 { 'APP' }
      default { 'UNKNOWN' }
    }
  } catch { $r.qunsName = 'UNKNOWN' }
}

# 5) Protocol registration
try {
  $proto = 'HKCU:\Software\Classes\dshnotify\shell\open\command'
  if (Test-Path $proto) { $r.protocolCommand = [string](Get-Item $proto).GetValue('') }
} catch { }
if ($r.protocolCommand) { $r.protocolOk = [bool]($r.protocolCommand -match 'notify-action-hidden\.vbs|notify-action-handler\.ps1') }

# 5b) Does the command's target file still exist?
#     protocolOk only pattern-matches the string. install-notify-protocol.ps1 writes the ABSOLUTE
#     path that existed at install time; after an upgrade / directory move that file can be gone
#     while the string still matches -> clicking the toast body/buttons silently does nothing, yet
#     the probe (and everything downstream) still looks green (2026-11-30 user-simulation P1-2).
#     null = path could not be parsed (or field absent in old output) -> consumers keep old behaviour.
try {
  $r.protocolTargetExists = $null
  if ($r.protocolCommand) {
    $targetMatch = [regex]::Match($r.protocolCommand, '"([^"]*notify-action-(?:hidden\.vbs|handler\.ps1))"')
    if (-not $targetMatch.Success) {
      $targetMatch = [regex]::Match($r.protocolCommand, '([A-Za-z]:\\[^"]*notify-action-(?:hidden\.vbs|handler\.ps1))')
    }
    if ($targetMatch.Success) {
      $r.protocolTargetExists = [bool](Test-Path -LiteralPath $targetMatch.Groups[1].Value)
    }
  }
} catch { $r.protocolTargetExists = $null }

# Always one line of valid JSON. If serialization ever hiccups, emit the full shape anyway
# so the caller gets a parseable object with an error instead of nothing at all.
try {
  $r | ConvertTo-Json -Compress -ErrorAction Stop
} catch {
  '{"aumid":"' + $Aumid + '","shortcut":null,"shortcutConflict":false,"setting":"Unknown","toastEnabled":null,"appEnabled":null,"appShowBanner":null,"globalToastsEnabled":null,"quns":null,"qunsName":null,"protocolCommand":null,"protocolOk":false,"protocolTargetExists":null,"psVersion":"","osBuild":null,"sessionName":null,"sessionId":null,"explorerInSession":false,"languageMode":null,"error":"json-serialize-failed"}'
}
