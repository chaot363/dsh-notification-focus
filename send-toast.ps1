# origin: subq/savant-1.4 | 2026-12-23T00:00:00+08:00 | static toast delivery script (pure-ASCII mirror of the inline TOAST_SCRIPT)
param(
  [string]$Tag = '',
  [string]$Group = ''
)
$ErrorActionPreference = 'Stop'
# Static copy of the inline TOAST_SCRIPT in index.js (keep both in sync; a test compares
# the non-comment lines). Chinese comments are translated to English on purpose: this
# file is shipped raw and must stay pure ASCII without BOM, otherwise PowerShell 5.1
# would decode it as the system ANSI code page (GBK on Chinese Windows) and can corrupt
# following statements.
# Strip external compiler library paths: LIB/INCLUDE may point to a deleted old VC dir.
foreach ($v in 'LIB','INCLUDE','LIBPATH') { try { Remove-Item -Path ('Env:' + $v) -ErrorAction SilentlyContinue } catch { } }
# Make stderr UTF-8: Node decodes it as UTF-8.
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
# Notification identity is resolved by the Host and injected via env (identity.js).
# Measured (2026-11-29): CreateToastNotifier(explicit AUMID) does not require the
# process AUMID to be declared, so no C# is compiled here.
$aumid = $env:DSH_TOAST_AUMID
if (-not $aumid) { $aumid = 'DshNotification' }
function Decode-UE([string]$s) {
  if (-not $s) { return '' }
  return [regex]::Replace($s, '\\u([0-9a-fA-F]{4})', {
    param($m) [string][char][Convert]::ToInt32($m.Groups[1].Value, 16)
  })
}
$t = [System.Security.SecurityElement]::Escape((Decode-UE $env:DSH_TOAST_TITLE))
$s = [System.Security.SecurityElement]::Escape((Decode-UE $env:DSH_TOAST_SUBTITLE))
$b = [System.Security.SecurityElement]::Escape((Decode-UE $env:DSH_TOAST_BODY))
$audio = $env:DSH_TOAST_AUDIO
if (-not $audio) { $audio = 'Notification.IM' }
$audioXml = if ($audio -eq 'None') { '<audio silent="true"/>' } else { '<audio src="ms-winsoundevent:' + [System.Security.SecurityElement]::Escape($audio) + '" loop="false"/>' }
# Click-back (experimental, off by default): protocol activation launches DSH.
$click = $env:DSH_TOAST_CLICK
$launchXml = ''
$launch = $env:DSH_TOAST_LAUNCH
if (-not $launch) { $launch = 'dsh://open' }
if ($click -eq '1') { $launchXml = ' activationType="protocol" launch="' + [System.Security.SecurityElement]::Escape($launch) + '"' }
# Sticky approval toast: scenario="reminder" is silently ignored on the desktop path
# without background activation; the effective cap is duration="long" (~25s).
$stickyXml = ''
if ($env:DSH_TOAST_STICKY -eq '1') { $stickyXml = ' scenario="reminder" duration="long"' }
# Toast buttons (off by default): XML is already escaped by Node; only unicode escapes
# are decoded here. When off nothing is appended, so the default XML is unchanged.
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
# Coalesce / replace in-place in Windows Notification Center when Tag/Group are supplied.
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
# Tier-1: clear stale toasts after reboot (1903+).
try { $toast.ExpiresOnReboot = $true } catch { }
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid)
# Read Setting before Show: when Windows disabled notifications Show() does not throw,
# the toast is silently dropped and the old script still exited 0.
$notifierSetting = $null
try { $notifierSetting = [string]$notifier.Setting } catch { $notifierSetting = $null }
$knownDisabled = @('DisabledForApplication','DisabledForUser','DisabledByGroupPolicy','DisabledByManifest')
if ($notifierSetting -and ($knownDisabled -contains $notifierSetting)) {
  [Console]::Error.WriteLine('toast suppressed by Windows: Setting=' + $notifierSetting)
  exit 3
}
$notifier.Show($toast)
