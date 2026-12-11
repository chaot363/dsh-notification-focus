# origin: opencode-agent/hy4-flash-free | 2026-11-26T12:00:00+08:00 | register HKCU dshnotify protocol for pause buttons, with ownership guard

# Registers dshnotify:// for the pause-button file-action handler only.
# SAFETY: never overwrite a protocol handler owned by someone else.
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
if (-not (Test-Path -LiteralPath $launcher)) {
  Write-Output "REFUSED: hidden launcher not found at $launcher"
  exit 1
}
# Absolute wscript path (deadcorner P3-11): a bare "wscript.exe" is resolved via the
# activator's cwd/PATH at click time - a writable cwd could plant a fake host exe.
$systemRoot = $env:SystemRoot
if (-not $systemRoot) { $systemRoot = 'C:\Windows' }
$wscriptExe = Join-Path $systemRoot 'System32\wscript.exe'
$commandLine = '"' + $wscriptExe + '" //B //Nologo "' + $launcher + '" "%1"'

New-Item -Path $key -Force | Out-Null
Set-Item -LiteralPath $key -Value 'URL:dshnotify protocol' -Force
New-ItemProperty -LiteralPath $key -Name 'URL Protocol' -Value '' -PropertyType String -Force | Out-Null
$cmdKey = Join-Path $key 'shell\open\command'
New-Item -Path $cmdKey -Force | Out-Null
Set-Item -LiteralPath $cmdKey -Value $commandLine -Force
New-ItemProperty -LiteralPath $key -Name $markerName -Value $marker -PropertyType String -Force | Out-Null

Write-Output 'REGISTERED: dshnotify -> notify-action-handler.ps1'
