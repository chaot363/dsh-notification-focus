# origin: lead/deepseek-v4.1-flash | 2026-11-26T22:10:00+08:00 | Play one Windows notification sound once (settings preview).
#
# Why this file is ASCII-only: PS 5.1 decodes a BOM-less script as GBK, so any non-ASCII
# comment would corrupt the lines after it (the project learned this the hard way with the
# toast script losing its launch attribute). Keeping it ASCII removes the BOM requirement.
#
# Playback goes through WinRT MediaPlayer with the same "ms-winsoundevent:" source that the
# toast XML uses, so the preview is exactly the sound that notification kind would make.
# Must run under powershell.exe (5.1): PowerShell 7 cannot resolve WinRT projections.
#
# Exit codes: 0 = played or intentionally silent (None), 2 = unknown sound, 3 = playback failed.
param([Parameter(Mandatory = $true)][string]$Sound)

$allowed = @(
  'Notification.Default', 'Notification.IM', 'Notification.Mail', 'Notification.Reminder',
  'Notification.LoopingCall', 'Notification.LoopingAlarm', 'Notification.LoopingAlarm2',
  'Notification.LoopingCall2'
)

# The silent option has nothing to play; treat it as success so the UI stays quiet.
if ($Sound -eq 'None') { exit 0 }
if ($allowed -notcontains $Sound) { exit 2 }

# The four Looping* sources are toast-only: MediaPlayer accepts the URI but reports
# PlaybackState=None and stays silent (measured 2026-11-26). For those, fall back to the
# closest built-in system tone so the picker still gives audible feedback. This is an
# approximation, not the exact toast tone -- the real one can only be produced by the
# notification platform itself.
$loopApprox = @{
  'Notification.LoopingCall'   = 'Ring01.wav'
  'Notification.LoopingCall2'  = 'Ring02.wav'
  'Notification.LoopingAlarm'  = 'Alarm01.wav'
  'Notification.LoopingAlarm2' = 'Alarm02.wav'
}
if ($loopApprox.ContainsKey($Sound)) {
  $wav = Join-Path $env:WINDIR ('Media\' + $loopApprox[$Sound])
  if (-not (Test-Path -LiteralPath $wav)) { exit 3 }
  try {
    $p = New-Object System.Media.SoundPlayer $wav
    $p.Play()
    Start-Sleep -Milliseconds 2200
    $p.Stop()
    $p.Dispose()
    exit 0
  } catch {
    exit 3
  }
}

try {
  [void][Windows.Media.Playback.MediaPlayer, Windows.Media.Playback, ContentType = WindowsRuntime]
  [void][Windows.Media.Core.MediaSource, Windows.Media.Core, ContentType = WindowsRuntime]
  $player = New-Object Windows.Media.Playback.MediaPlayer
  $player.Source = [Windows.Media.Core.MediaSource]::CreateFromUri((New-Object System.Uri("ms-winsoundevent:$Sound")))
  $player.Play()
  # Looping* sources repeat, so hold the process open briefly and then stop: a preview must
  # never loop forever in the background.
  Start-Sleep -Milliseconds 2500
  $player.Dispose()
  exit 0
} catch {
  exit 3
}
