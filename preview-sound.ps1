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
# Failure handling (0.7.3): the old script slept 2.5s and exited 0 even when MediaPlayer
# silently failed to open or decode the source. We now watch the playback session and
# MediaFailed: no Playing state, zero Position and zero NaturalDuration (or an open that
# falls back to None) exits non-zero with a clear stderr reason. Never silent exit 0.
#
# Exit codes: 0 = played or intentionally silent (None), 2 = unknown sound, 3 = playback failed.
param(
  [Parameter(Mandatory = $true)][string]$Sound,
  [int]$Volume = 100
)

function Write-PreviewError([string]$code, [string]$detail) {
  try { [Console]::Error.WriteLine('preview-sound: ' + $code + ': ' + $detail) } catch { }
}

$allowed = @(
  'Notification.Default', 'Notification.IM', 'Notification.Mail', 'Notification.Reminder',
  'Notification.LoopingCall', 'Notification.LoopingAlarm', 'Notification.LoopingAlarm2',
  'Notification.LoopingCall2'
)

# The silent option has nothing to play; treat it as success so the UI stays quiet.
if ($Sound -eq 'None') { exit 0 }
if ($allowed -notcontains $Sound) {
  Write-PreviewError 'UNKNOWN_SOUND' ('not in allowed list: ' + $Sound)
  exit 2
}

$vol = [Math]::Max(0, [Math]::Min(100, $Volume))
if ($vol -le 0) { exit 0 }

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
  if (-not (Test-Path -LiteralPath $wav)) {
    Write-PreviewError 'SOUND_FILE_MISSING' ('built-in tone not found: ' + $wav)
    exit 3
  }
  try {
    $p = New-Object System.Media.SoundPlayer $wav
    # Load() validates the WAV header/file before Play(); a broken file throws here.
    $p.Load()
    $p.Play()
    Start-Sleep -Milliseconds 2200
    $p.Stop()
    $p.Dispose()
    exit 0
  } catch {
    Write-PreviewError 'PLAYBACK_FAILED' ([string]$_.Exception.Message)
    exit 3
  }
}

try {
  [void][Windows.Media.Playback.MediaPlayer, Windows.Media.Playback, ContentType = WindowsRuntime]
  [void][Windows.Media.Core.MediaSource, Windows.Media.Core, ContentType = WindowsRuntime]
  $player = New-Object Windows.Media.Playback.MediaPlayer
  try { $player.Volume = [double]$vol / 100.0 } catch { }
  $script:PreviewMediaFailed = ''
  $mediaFailedHandler = $null
  try {
    # Best-effort MediaFailed subscription. PowerShell 5.1 cannot Register-ObjectEvent on
    # WinRT events, so this uses the projected add_MediaFailed delegate; the polling loop
    # below still detects open failures via state/NaturalDuration when the callback is not
    # delivered into this runspace.
    $mediaFailedHandler = [Windows.Foundation.TypedEventHandler[Windows.Media.Playback.MediaPlayer, Windows.Media.Playback.MediaPlayerFailedEventArgs]]{
      param($sender, $args)
      $script:PreviewMediaFailed = [string]$args.ErrorMessage
    }
    $player.add_MediaFailed($mediaFailedHandler)
  } catch { $mediaFailedHandler = $null }
  $player.Source = [Windows.Media.Core.MediaSource]::CreateFromUri((New-Object System.Uri("ms-winsoundevent:$Sound")))
  $session = $player.PlaybackSession
  $player.Play()
  $sawOpening = $false
  $sawPlayback = $false
  $failure = ''
  $firstSeen = [DateTime]::UtcNow
  $deadline = $firstSeen.AddMilliseconds(5000)
  while ([DateTime]::UtcNow -lt $deadline) {
    $stateName = ''
    try { $stateName = [string]$session.PlaybackState } catch { }
    $posTicks = [long]0
    try { $posTicks = [long]$session.Position.Ticks } catch { }
    $durMs = [double]0
    try { $durMs = [double]$session.NaturalDuration.TotalMilliseconds } catch { }
    if ($stateName -eq 'Opening' -or $stateName -eq 'Buffering') { $sawOpening = $true }
    if ($stateName -eq 'Playing' -or $stateName -eq 'Paused' -or $stateName -eq 'Ended') { $sawPlayback = $true }
    if ($posTicks -gt 0) { $sawPlayback = $true }
    if ($durMs -gt 0) { $sawPlayback = $true }
    if ($script:PreviewMediaFailed) { $failure = 'MediaFailed: ' + [string]$script:PreviewMediaFailed; break }
    if (-not $sawPlayback -and $sawOpening -and ($stateName -eq 'None' -or $stateName -eq '')) {
      $failure = 'open failed (state Opening -> None, Position=' + [string]$posTicks + ', NaturalDuration=' + [string]$durMs + 'ms)'
      break
    }
    if ($sawPlayback -and $stateName -eq 'Ended') { break }
    Start-Sleep -Milliseconds 50
  }
  try { if ($player -and $mediaFailedHandler) { $player.remove_MediaFailed($mediaFailedHandler) } } catch { }
  try { $player.Dispose() } catch { }
  if ($failure) {
    Write-PreviewError 'MEDIA_FAILED' $failure
    exit 3
  }
  if (-not $sawPlayback) {
    Write-PreviewError 'MEDIA_NOT_STARTED' 'MediaPlayer never reached Playing and Position/NaturalDuration stayed zero (open or decode failure)'
    exit 3
  }
  exit 0
} catch {
  Write-PreviewError 'PLAYBACK_EXCEPTION' ([string]$_.Exception.Message)
  exit 3
}
