# origin: opencode-agent/hy4-flash-free | 2026-11-26T12:00:00+08:00 | remove HKCU dshnotify protocol only when marked as ours

# Exact rollback: only removes a registration this plugin created.
$ErrorActionPreference = 'Stop'
$key = 'HKCU:\Software\Classes\dshnotify'
$markerName = 'DshNotifyManagedBy'
$marker = 'dsh-notification'

if (-not (Test-Path -LiteralPath $key)) {
  Write-Output 'NOOP: dshnotify was not registered'
  exit 0
}
$existing = (Get-ItemProperty -LiteralPath $key -Name $markerName -ErrorAction SilentlyContinue).$markerName
if ($existing -ne $marker) {
  Write-Output "REFUSED: dshnotify is owned by someone else (marker=$existing). No changes made."
  exit 1
}
Remove-Item -LiteralPath $key -Recurse -Force
Write-Output 'REMOVED: dshnotify registration'
