# origin: opencode-agent/hy4-flash-free | 2026-11-27T09:08:33+08:00 | Play one local audio file (env-only input).
#
# Purpose: play a single local notification sound named by DSH_NOTIFICATION_AUDIO_FILE.
# The path is validated strictly before playback: length, extension whitelist, existence as a
# real file, and explicit rejection of UNC paths, URL schemes, wildcards, quotes and control
# characters. Invalid input exits 2; playback failure exits 3.
#
# Only local files are played. No network, no URL execution, no credential reads, no registry
# writes, no popups. Text never comes from the command line: env vars are the only input.
#
# Why ASCII-only: PowerShell 5.1 decodes a BOM-less script as GBK, so any non-ASCII byte here
# would corrupt the lines after it. Keeping this file plain ASCII removes the BOM requirement.
#
# 0.7.3: added .ogg/.opus to the whitelist. Windows MediaPlayer needs an installed Ogg/Opus
# codec for them; when open/decode fails we emit a structured stderr reason containing
# UNSUPPORTED_CODEC_OR_DECODE_FAILED and exit 3 (never hang, never silent exit 0).
# Also switched PlaybackState checks to PlaybackSession.PlaybackState: $player.PlaybackState
# projects as null under PowerShell 5.1 and made every non-wav playback fail.
#
# Exit codes: 0 = played, 2 = invalid path, 3 = playback failed.
param(
  [double]$Volume = 1.0
)

$ErrorActionPreference = 'Stop'

$path = $env:DSH_NOTIFICATION_AUDIO_FILE
$ext = ''
$isOggExt = $false

function Write-PlayError([string]$code, [string]$detail) {
  try {
    if ($isOggExt) {
      [Console]::Error.WriteLine('play-file: UNSUPPORTED_CODEC_OR_DECODE_FAILED: ' + $code + ': ' + $detail)
    } else {
      [Console]::Error.WriteLine('play-file: ' + $code + ': ' + $detail)
    }
  } catch { }
}

try {
  if ([string]::IsNullOrEmpty($path)) { exit 2 }
  if ($path.Length -gt 4096) { exit 2 }
  if ($path.StartsWith('\\')) { exit 2 }
  if ($path.Contains('://')) { exit 2 }
  if ($path.Contains('*') -or $path.Contains('?')) { exit 2 }
  # Quotes (double and single) and C0/DEL control characters must never reach a file API.
  if ($path -match '[\x00-\x1f\x7f\x22\x27]') { exit 2 }

  $ext = [System.IO.Path]::GetExtension($path).ToLowerInvariant()
  $allowed = @('.wav', '.mp3', '.m4a', '.wma', '.aac', '.flac', '.ogg', '.opus')
  if ($allowed -notcontains $ext) { exit 2 }
  $isOggExt = ($ext -eq '.ogg' -or $ext -eq '.opus')

  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { exit 2 }
  $item = Get-Item -LiteralPath $path -ErrorAction Stop
  if ($item.PSIsContainer) { exit 2 }
} catch {
  exit 2
}

# Clamp volume to [0.0, 1.0] and ignore NaN/Infinity.
# Short-circuit exit 0 before creating MediaPlayer or falling back to SoundPlayer
# so volume=0 never blasts at 100% via SoundPlayer.PlaySync().
$vol = $Volume
if ([double]::IsNaN($vol) -or [double]::IsInfinity($vol)) { $vol = 1.0 }
$vol = [Math]::Max(0.0, [Math]::Min(1.0, $vol))
if ($vol -le 0) { exit 0 }

try {
  [void][Windows.Media.Playback.MediaPlayer, Windows.Media.Playback, ContentType = WindowsRuntime]
  [void][Windows.Media.Core.MediaSource, Windows.Media.Core, ContentType = WindowsRuntime]
  $player = New-Object Windows.Media.Playback.MediaPlayer
  try { $player.Volume = $vol } catch { }
  $script:PlayMediaFailed = ''
  $mediaFailedHandler = $null
  try {
    # Best-effort WinRT MediaFailed subscription (PS 5.1 cannot Register-ObjectEvent on WinRT
    # events). The polling loop below still detects open/decode failures via session state.
    $mediaFailedHandler = [Windows.Foundation.TypedEventHandler[Windows.Media.Playback.MediaPlayer, Windows.Media.Playback.MediaPlayerFailedEventArgs]]{
      param($sender, $args)
      $script:PlayMediaFailed = [string]$args.ErrorMessage
    }
    $player.add_MediaFailed($mediaFailedHandler)
  } catch { $mediaFailedHandler = $null }
  # Pass $path directly to System.Uri so .NET encodes local paths with # and % without double-escaping.
  $player.Source = [Windows.Media.Core.MediaSource]::CreateFromUri((New-Object System.Uri($path)))
  $session = $player.PlaybackSession
  $player.Play()
  # Deadcorner fix: never report success without real playback. WinRT open/decode
  # failures do not throw - the state falls back without reaching Playing.
  # Wait for the sound to finish naturally, capped at 25s (the Host kills this
  # child at 30s): disposing at 5s used to cut every custom sound longer than 5s.
  # Very short sounds can start AND end between two 50ms polls; the playback
  # position is then the only proof it really ran (state may already be Paused/
  # None again), so a non-zero position also counts as "started".
  $sawPlaying = $false
  $firstSeen = [DateTime]::UtcNow
  $deadline = $firstSeen.AddSeconds(25)
  # F-10: cold MediaPlayer open/state transitions can stay None or non-Playing for
  # several seconds on loaded machines. Give the pipeline 8s for None and 10s for
  # other non-Playing states before giving up. MediaFailed still breaks immediately
  # and the 25s deadline remains the hard upper bound.
  $noneGraceSeconds = 8
  $nonPlayingGraceSeconds = 10
  while ([DateTime]::UtcNow -lt $deadline) {
    if ($script:PlayMediaFailed) { break }
    $stateName = ''
    try { $stateName = [string]$session.PlaybackState } catch { }
    try { if ($player.PlaybackSession.Position.Ticks -gt 0) { $sawPlaying = $true } } catch { }
    if ($stateName -eq 'Playing') { $sawPlaying = $true }
    elseif ($sawPlaying -and ($stateName -eq 'Paused' -or $stateName -eq 'None')) { break }
    elseif ($sawPlaying -and $stateName -eq 'Ended') { break }
    elseif (-not $sawPlaying -and $stateName -eq 'None' -and ([DateTime]::UtcNow - $firstSeen).TotalSeconds -gt $noneGraceSeconds) { break }
    elseif (-not $sawPlaying -and ([DateTime]::UtcNow - $firstSeen).TotalSeconds -gt $nonPlayingGraceSeconds) { break }
    Start-Sleep -Milliseconds 50
  }
  try { if ($player -and $mediaFailedHandler) { $player.remove_MediaFailed($mediaFailedHandler) } } catch { }
  try { $player.Dispose() } catch { }
  if ($sawPlaying) { exit 0 }
  $why = 'playback never started'
  if ($script:PlayMediaFailed) { $why = 'MediaFailed: ' + [string]$script:PlayMediaFailed }
  throw $why
} catch {
  # WinRT projections are missing on some systems; .wav has a managed fallback.
  if ($ext -eq '.wav') {
    try {
      $sound = New-Object System.Media.SoundPlayer $path
      $sound.PlaySync()
      $sound.Dispose()
      exit 0
    } catch {
      Write-PlayError 'WAV_PLAYBACK_FAILED' ([string]$_.Exception.Message)
      exit 3
    }
  }
  $msg = [string]$_.Exception.Message
  if (-not $msg) { $msg = 'playback failed' }
  Write-PlayError 'PLAYBACK_FAILED' $msg
  exit 3
}
