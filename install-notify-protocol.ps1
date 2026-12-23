# origin: opencode-agent/hy4-flash-free | 2026-11-26T12:00:00+08:00 | register HKCU dshnotify protocol for pause buttons, with ownership guard

# Registers dshnotify:// for the pause-button file-action handler only.
# SAFETY: never overwrite a protocol handler owned by someone else.
#
# Launcher choice:
#   default            -> wscript.exe + notify-action-hidden.vbs (zero console flash)
#   -FallbackPowerShell, or WSH disabled / broken (policy Enabled=0, vbscript.dll
#   missing, wscript.exe missing, or a harmless probe .vbs fails to run)
#                      -> powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -File
# Absolute executable paths in both cases (a bare name would resolve via the
# activator cwd/PATH at click time and could be hijacked).
param([switch]$FallbackPowerShell)

$ErrorActionPreference = 'Stop'
$key = 'HKCU:\Software\Classes\dshnotify'
$markerName = 'DshNotifyManagedBy'
$marker = 'dsh-notification'

if (Test-Path -LiteralPath $key) {
  $existing = (Get-ItemProperty -LiteralPath $key -Name $markerName -ErrorAction SilentlyContinue).$markerName
  if ($existing -ne $marker) {
    Write-Output "REFUSED: dshnotify is already registered by another owner (marker=$existing). No changes made."
    exit 1
  }
}

$pluginDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$handler = Join-Path $pluginDir 'notify-action-handler.ps1'
if (-not (Test-Path -LiteralPath $handler)) {
  Write-Output "REFUSED: handler not found at $handler"
  exit 1
}
# Launch through wscript.exe, not powershell.exe: a protocol command that names
# powershell.exe gets a console allocated for every click, so the user sees a black
# window flash. wscript is a GUI host and starts PowerShell hidden (see the .vbs).
$launcher = Join-Path $pluginDir 'notify-action-hidden.vbs'
# Absolute wscript path (deadcorner P3-11): a bare "wscript.exe" is resolved via the
# activator's cwd/PATH at click time - a writable cwd could plant a fake host exe.
$systemRoot = $env:SystemRoot
if (-not $systemRoot) { $systemRoot = 'C:\Windows' }
$wscriptExe = Join-Path $systemRoot 'System32\wscript.exe'
$powershellExe = Join-Path $systemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'

# ---- launcher decision -------------------------------------------------------
$useFallback = [bool]$FallbackPowerShell
$fallbackReason = ''
if ($FallbackPowerShell) { $fallbackReason = 'explicit -FallbackPowerShell' }
if (-not $useFallback -and -not (Test-Path -LiteralPath $launcher)) {
  $useFallback = $true; $fallbackReason = 'hidden launcher missing'
}
if (-not $useFallback -and -not (Test-Path -LiteralPath $wscriptExe)) {
  $useFallback = $true; $fallbackReason = 'wscript.exe missing'
}
if (-not $useFallback -and -not (Test-Path -LiteralPath (Join-Path $systemRoot 'System32\vbscript.dll'))) {
  $useFallback = $true; $fallbackReason = 'vbscript.dll missing'
}
if (-not $useFallback) {
  foreach ($hive in @('HKLM:\SOFTWARE\Microsoft\Windows Script Host\Settings', 'HKCU:\SOFTWARE\Microsoft\Windows Script Host\Settings')) {
    try {
      if (Test-Path -LiteralPath $hive) {
        $wshEnabled = (Get-ItemProperty -LiteralPath $hive -Name 'Enabled' -ErrorAction SilentlyContinue).Enabled
        if ($null -ne $wshEnabled -and [int]$wshEnabled -eq 0) {
          $useFallback = $true; $fallbackReason = 'WSH disabled by policy'; break
        }
      }
    } catch { }
  }
}
if (-not $useFallback -and $env:TEMP) {
  # WSH can also be broken without the policy flag: run a harmless probe .vbs.
  $probeFile = Join-Path $env:TEMP ('dshnotify-wsh-probe-' + [guid]::NewGuid().ToString('N') + '.vbs')
  try {
    [System.IO.File]::WriteAllText($probeFile, "WScript.Quit 0`r`n", (New-Object System.Text.ASCIIEncoding))
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $wscriptExe
    $psi.Arguments = '//B //Nologo "' + $probeFile + '"'
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $proc = [System.Diagnostics.Process]::Start($psi)
    if ($null -eq $proc) {
      $useFallback = $true; $fallbackReason = 'vbs probe failed'
    } else {
      try {
        if (-not $proc.WaitForExit(5000)) {
          try { $proc.Kill() } catch { }
          $useFallback = $true; $fallbackReason = 'vbs probe timeout'
        } elseif ($proc.ExitCode -ne 0) {
          $useFallback = $true; $fallbackReason = 'vbs probe exit ' + $proc.ExitCode
        }
      } finally {
        try { $proc.Dispose() } catch { }
      }
    }
  } catch {
    $useFallback = $true; $fallbackReason = 'vbs probe failed'
  } finally {
    try { Remove-Item -LiteralPath $probeFile -Force -ErrorAction SilentlyContinue } catch { }
  }
}

if ($useFallback) {
  if (-not (Test-Path -LiteralPath $powershellExe)) {
    Write-Output "REFUSED: powershell.exe not found at $powershellExe"
    exit 1
  }
  $commandLine = '"' + $powershellExe + '" -NoProfile -NonInteractive -WindowStyle Hidden -File "' + $handler + '" "%1"'
} else {
  $commandLine = '"' + $wscriptExe + '" //B //Nologo "' + $launcher + '" "%1"'
}

New-Item -Path $key -Force | Out-Null
Set-Item -LiteralPath $key -Value 'URL:dshnotify protocol' -Force
New-ItemProperty -LiteralPath $key -Name 'URL Protocol' -Value '' -PropertyType String -Force | Out-Null
$cmdKey = Join-Path $key 'shell\open\command'
New-Item -Path $cmdKey -Force | Out-Null
Set-Item -LiteralPath $cmdKey -Value $commandLine -Force
New-ItemProperty -LiteralPath $key -Name $markerName -Value $marker -PropertyType String -Force | Out-Null

Write-Output 'REGISTERED: dshnotify -> notify-action-handler.ps1'
Write-Output ('LAUNCHER=' + $(if ($useFallback) { 'powershell-fallback' } else { 'wscript-vbs' }) + $(if ($fallbackReason) { ' reason=' + $fallbackReason } else { '' }))
