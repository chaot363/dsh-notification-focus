# origin: lead/deepseek-v4.1-flash | 2026-11-29T23:05:00+08:00 | self-check probe: one JSON line describing whether DSH toasts can be shown
#
# ASCII ONLY on purpose: no BOM needed, no codepage trap. Do NOT add non-ASCII here.
# (2026-11-29: a Chinese comment in a BOM-less .ps1 was decoded as GBK by PS 5.1 and the
#  process enumeration silently returned 0. Keep this file 7-bit.)
# Fields: aumid, shortcut, shortcutConflict, setting, settingSource, toastEnabled, appEnabled,
#         appShowBanner, globalToastsEnabled, iconTargetExists, quns, qunsName,
#         protocolCommand, protocolOk, protocolTargetExists, dshOpenCommand, dshOpenTargetExists,
#         wscriptExists, psVersion, osBuild, sessionName, sessionId,
#         explorerInSession, languageMode, vbsOk, wshDisabled, wshDisabledReason, error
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
  settingSource    = 'unknown'
  toastEnabled     = $null
  appEnabled       = $null
  appShowBanner    = $null
  globalToastsEnabled = $null
  iconTargetExists = $null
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
  vbsOk            = $null
  wshDisabled      = $null
  wshDisabledReason = $null
  error            = $null
}

# 1) Start Menu shortcuts whose AppUserModelID is ours
try {
  $dirs = @(
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
    (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
  )
  $shell = New-Object -ComObject Shell.Application
  # Fast path (tier-1 probe speedup): check the known shortcut locations first.
  # The recursive COM scan below reads the AUMID property of EVERY .lnk under
  # Start Menu (11-15s on a busy machine) and can transiently miss under load,
  # which surfaced as a false "identity not registered" banner. The known
  # locations cover the layouts our installer and DSH itself use; the full
  # recursive scan remains as fallback when none of them match.
  try {
    foreach ($d in $dirs) {
      if (-not (Test-Path -LiteralPath $d)) { continue }
      # Cover Start Menu subfolders too (e.g. Programs\DeepSeek Harness\DSH.lnk):
      # listing one level of directory names is cheap, unlike the full COM scan below.
      $fastDirs = @($d)
      try {
        $fastDirs += @(Get-ChildItem -LiteralPath $d -Directory -ErrorAction SilentlyContinue |
          Where-Object { -not ($_.Attributes -band [System.IO.FileAttributes]::ReparsePoint) } |
          ForEach-Object { $_.FullName })
      } catch { }
      foreach ($fd in $fastDirs) {
        foreach ($name in @('DSH Notification.lnk', 'DSH.lnk', 'DeepSeek Harness.lnk')) {
          $cand = Join-Path $fd $name
          if (-not (Test-Path -LiteralPath $cand)) { continue }
          $cid = $null
          try {
            $citem = $shell.Namespace($fd).ParseName($name)
            $cid = $citem.ExtendedProperty('System.AppUserModel.ID')
          } catch { $cid = $null }
          if ($name -eq 'DSH.lnk' -and $cid -and $cid -ne $Aumid) { $r.shortcutConflict = $true }
          if ($cid -eq $Aumid -and -not $r.shortcut) { $r.shortcut = $cand }
        }
      }
    }
  } catch { }
  if (-not $r.shortcut) {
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
  }
} catch { if (-not $r.error) { $r.error = 'shell: ' + $_.Exception.Message } }

# 2) WinRT verdict: what does Windows think of this AUMID right now
#    A freshly registered identity can return $null, an empty string, or throw once.
#    Issue #3 showed that treating a single miss as Unknown suppresses the banner,
#    so retry once after a short wait before believing it.
try {
  [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
  $settingValue = $null
  $settingError = $null
  $noIdentity = $false
  for ($attempt = 0; $attempt -lt 2; $attempt++) {
    if ($attempt -gt 0) { Start-Sleep -Milliseconds 200 }
    try {
      $n = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($Aumid)
      if (-not $n) { $noIdentity = $true; break }
      $settingValue = $n.Setting
    } catch {
      if (-not $settingError) { $settingError = $_ }
      $settingValue = $null
    }
    # A freshly registered identity may still report $null or '' here; do not assume Enabled.
    if ($null -ne $settingValue -and ([string]$settingValue) -ne '') { break }
  }
  if ($noIdentity) {
    $r.setting = 'NoIdentity'
  } elseif ($null -eq $settingValue -or ([string]$settingValue) -eq '') {
    $r.setting = 'Unknown'
    if ($settingError -and -not $r.error) { $r.error = 'winrt: ' + $settingError.Exception.Message }
  } else {
    $r.setting = [string]$settingValue
  }
} catch {
  $r.setting = 'Unknown'
  if (-not $r.error) { $r.error = 'winrt: ' + $_.Exception.Message }
}

# 3) Registry toggles (null = not set = system default)
function Get-RegValue([string]$path, [string]$name) {
  try {
    # LiteralPath: registry keys are data, never wildcard patterns.
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    return (Get-ItemProperty -LiteralPath $path -Name $name -ErrorAction Stop).$name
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

# 3b) Where the 'setting' value came from (diagnostics only; 'setting' is never rewritten).
#     'winrt'    = WinRT returned a real enum string;
#     'registry' = WinRT said Unknown but a registry switch is explicitly off (0), which
#                  explains the suppression even though WinRT gave no verdict;
#     'unknown'  = neither source is conclusive.
try {
  $knownSettings = @('Enabled', 'DisabledForApplication', 'DisabledForUser', 'DisabledByGroupPolicy', 'DisabledByManifest')
  if ($knownSettings -contains [string]$r.setting) {
    $r.settingSource = 'winrt'
  } elseif ([string]$r.setting -eq 'Unknown') {
    if ([string]$r.toastEnabled -eq '0' -or [string]$r.globalToastsEnabled -eq '0') {
      $r.settingSource = 'registry'
    } else {
      $r.settingSource = 'unknown'
    }
  } else {
    $r.settingSource = 'unknown'
  }
} catch { $r.settingSource = 'unknown' }

# IconUri points at a file that can disappear after an upgrade (pnpm dirs get cleaned).
# null = no IconUri / unreadable; false = IconUri set but the file is gone (broken icon chain).
# install-aumid.ps1 writes IconUri under AppUserModelId\<AUMID>; Notifications\Settings is only
# a legacy fallback (very old installs), so the primary key MUST be read first.
function Get-IconTargetExists([string]$Aumid, [string]$AppKey) {
  $iconUri = $null
  $iconKey = 'HKCU:\Software\Classes\AppUserModelId\' + $Aumid
  try { $iconUri = (Get-ItemProperty -LiteralPath $iconKey -Name 'IconUri' -ErrorAction SilentlyContinue).IconUri } catch { }
  if (-not $iconUri) {
    try { $iconUri = (Get-ItemProperty -LiteralPath $AppKey -Name 'IconUri' -ErrorAction SilentlyContinue).IconUri } catch { }
  }
  if (-not $iconUri) { return $null }
  $iconPath = [string]$iconUri
  if ($iconPath.StartsWith('file:///')) {
    try { $iconPath = ([System.Uri]$iconPath).LocalPath } catch { }
  }
  if (-not $iconPath) { return $null }
  return [bool](Test-Path -LiteralPath $iconPath)
}
try {
  $r.iconTargetExists = Get-IconTargetExists $Aumid $appKey
} catch { $r.iconTargetExists = $null }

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
  $r.protocolTargetCurrent = $null
  if ($r.protocolCommand) {
    $targetMatch = [regex]::Match($r.protocolCommand, '"([^"]*notify-action-(?:hidden\.vbs|handler\.ps1))"', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
    if (-not $targetMatch.Success) {
      $targetMatch = [regex]::Match($r.protocolCommand, '([A-Za-z]:\\[^"]*notify-action-(?:hidden\.vbs|handler\.ps1))', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
    }
    if ($targetMatch.Success) {
      $targetPath = $targetMatch.Groups[1].Value
      $r.protocolTargetExists = [bool](Test-Path -LiteralPath $targetPath)
      # Deadcorner P2-2: existence is not enough - an old version's handler often
      # still exists after an upgrade (pnpm keeps old dirs) but silently swallows
      # new buttons. The target must live in THIS script's own directory.
      try {
        $targetDir = [System.IO.Path]::GetFullPath((Split-Path -Parent $targetPath)).TrimEnd('\')
        $currentDir = [System.IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\')
        $r.protocolTargetCurrent = [bool]($targetDir -ieq $currentDir)
        # Bare executable name (wscript.exe/powershell.exe without a quoted absolute
        # path) resolves via the activator cwd/PATH at click time - hijackable, and
        # also a marker of an old registration: treat as stale so repair rewrites it.
        if ($r.protocolCommand -notmatch '^\s*"[A-Za-z]:\\') { $r.protocolTargetCurrent = $false }
      } catch { $r.protocolTargetCurrent = $null }
    } else {
      # Command present but no absolute target parsed (bare name / relative path):
      # cannot be proven to be the current install -> treat as stale, force re-register.
      $r.protocolTargetCurrent = $false
    }
  }
} catch { $r.protocolTargetExists = $null; $r.protocolTargetCurrent = $null }

# 5c) dsh:// (focus/open DSH) and wscript.exe (toast buttons launch through VBScript)
#     Both are outside this plugin's control, but when they are broken the toast buttons
#     silently do nothing while everything still looks green:
#     - dsh:// is registered by DSH itself and can point at a stale path after an upgrade/move.
#     - action buttons run wscript.exe + notify-action-hidden.vbs; VBScript can be disabled by policy.
try {
  $r.dshOpenCommand = $null
  $r.dshOpenTargetExists = $null
  foreach ($root in @('HKCU:\Software\Classes\dsh\shell\open\command', 'HKLM:\Software\Classes\dsh\shell\open\command')) {
    if (Test-Path $root) { $r.dshOpenCommand = [string](Get-Item $root).GetValue(''); break }
  }
  if ($r.dshOpenCommand) {
    $dshMatch = [regex]::Match($r.dshOpenCommand, '"([^"]+\.exe)"', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
    if (-not $dshMatch.Success) { $dshMatch = [regex]::Match($r.dshOpenCommand, '([A-Za-z]:\\[^\s"]+\.exe)', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase) }
    if ($dshMatch.Success) { $r.dshOpenTargetExists = [bool](Test-Path -LiteralPath $dshMatch.Groups[1].Value) }
  }
} catch { $r.dshOpenTargetExists = $null }
try {
  $r.wscriptExists = [bool](Test-Path -LiteralPath (Join-Path $env:WINDIR 'System32\wscript.exe'))
} catch { $r.wscriptExists = $null }

# 5d) VBScript/WSH liveness. wscript.exe existing is not enough: WSH can be disabled
#     by policy and vbscript.dll can be missing, in which case every toast button
#     silently does nothing. Write a harmless probe .vbs, run it with a time limit,
#     require exit code 0, then always delete it.
try {
  $r.vbsOk = $null
  $r.wshDisabled = $null
  $r.wshDisabledReason = $null
  $wshReason = $null
  $sysRoot = $env:SystemRoot
  if (-not $sysRoot) { $sysRoot = 'C:\Windows' }
  $wscriptExe = Join-Path $sysRoot 'System32\wscript.exe'
  if (-not (Test-Path -LiteralPath (Join-Path $sysRoot 'System32\vbscript.dll'))) { $wshReason = 'vbscript.dll missing' }
  if (-not $wshReason) {
    foreach ($hive in @('HKLM:\SOFTWARE\Microsoft\Windows Script Host\Settings', 'HKCU:\SOFTWARE\Microsoft\Windows Script Host\Settings')) {
      try {
        if (Test-Path -LiteralPath $hive) {
          $wshEnabled = (Get-ItemProperty -LiteralPath $hive -Name 'Enabled' -ErrorAction SilentlyContinue).Enabled
          if ($null -ne $wshEnabled -and [int]$wshEnabled -eq 0) { $wshReason = 'WSH disabled by policy'; break }
        }
      } catch { }
    }
  }
  if (-not $wshReason -and -not (Test-Path -LiteralPath $wscriptExe)) { $wshReason = 'wscript.exe missing' }
  if (-not $wshReason -and $env:TEMP) {
    $probeFile = Join-Path $env:TEMP ('dsh-wsh-probe-' + [guid]::NewGuid().ToString('N') + '.vbs')
    try {
      [System.IO.File]::WriteAllText($probeFile, "WScript.Quit 0`r`n", (New-Object System.Text.ASCIIEncoding))
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $wscriptExe
      $psi.Arguments = '//B //Nologo "' + $probeFile + '"'
      $psi.UseShellExecute = $false
      $psi.CreateNoWindow = $true
      $proc = [System.Diagnostics.Process]::Start($psi)
      if ($null -eq $proc) {
        $wshReason = 'vbs probe failed'
      } else {
        try {
          if (-not $proc.WaitForExit(5000)) {
            try { $proc.Kill() } catch { }
            $wshReason = 'vbs probe timeout'
          } elseif ($proc.ExitCode -ne 0) {
            $wshReason = 'vbs probe exit ' + $proc.ExitCode
          }
        } finally {
          try { $proc.Dispose() } catch { }
        }
      }
    } catch {
      $wshReason = 'vbs probe failed'
    } finally {
      try { Remove-Item -LiteralPath $probeFile -Force -ErrorAction SilentlyContinue } catch { }
    }
    $r.vbsOk = [bool]($null -eq $wshReason)
    $r.wshDisabled = [bool]($null -ne $wshReason)
  } elseif (-not $wshReason) {
    # No TEMP: the probe could not run at all. That is "unknown", NOT a policy
    # failure - never claim WSH is disabled when we did not observe it.
    $r.vbsOk = $null
    $r.wshDisabled = $null
  } else {
    $r.vbsOk = $false
    $r.wshDisabled = $true
  }
  $r.wshDisabledReason = $wshReason
} catch {
  $r.vbsOk = $null
  $r.wshDisabled = $null
  $r.wshDisabledReason = $null
}

# Always one line of valid JSON. If serialization ever hiccups, emit the full shape anyway
# so the caller gets a parseable object with an error instead of nothing at all.
try {
  $r | ConvertTo-Json -Compress -ErrorAction Stop
} catch {
  # Hand-rolled JSON fallback: escape backslashes and quotes, then strip CR/LF/TAB,
  # so a hostile -Aumid can never break the one-line-JSON contract.
  $safeAumid = ([string]$Aumid) -replace '\\', '\\\\' -replace '"', '\"' -replace '[\r\n\t]', ' '
  '{"aumid":"' + $safeAumid + '","shortcut":null,"shortcutConflict":false,"setting":"Unknown","settingSource":"unknown","toastEnabled":null,"appEnabled":null,"appShowBanner":null,"globalToastsEnabled":null,"iconTargetExists":null,"quns":null,"qunsName":null,"protocolCommand":null,"protocolOk":false,"protocolTargetExists":null,"dshOpenCommand":null,"dshOpenTargetExists":null,"wscriptExists":null,"vbsOk":null,"wshDisabled":null,"wshDisabledReason":null,"psVersion":"","osBuild":null,"sessionName":null,"sessionId":null,"explorerInSession":false,"languageMode":null,"error":"json-serialize-failed"}'
}
