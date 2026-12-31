# origin: gemlatch/w080-w2c | 2026-12-30T00:00:00+08:00 | Windows Action Center toast dismissal helper (pure ASCII, no BOM)
param(
  [string]$Aumid = '',
  [string]$Tag = '',
  [string]$Group = '',
  [switch]$AllForGroup
)
$ErrorActionPreference = 'Stop'

# Strict fail-closed input validation (exit 2 on invalid input, zero injection).
if ([string]::IsNullOrWhiteSpace($Aumid) -or $Aumid.Length -gt 128 -or $Aumid -match '[\x00-\x1f\x7f]') {
  exit 2
}
if ([string]::IsNullOrEmpty($Group) -or $Group -notmatch '^[A-Za-z0-9._-]{1,64}\z') {
  exit 2
}
if ($AllForGroup) {
  if (-not [string]::IsNullOrEmpty($Tag) -and $Tag -notmatch '^[A-Za-z0-9._-]{1,64}\z') {
    exit 2
  }
} else {
  if ([string]::IsNullOrEmpty($Tag) -or $Tag -notmatch '^[A-Za-z0-9._-]{1,64}\z') {
    exit 2
  }
}

try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  if ($AllForGroup) {
    [Windows.UI.Notifications.ToastNotificationManager]::History.RemoveGroup($Group, $Aumid)
  } else {
    [Windows.UI.Notifications.ToastNotificationManager]::History.Remove($Tag, $Group, $Aumid)
  }
  exit 0
} catch {
  exit 1
}
