# origin: opencode-agent/hy4-flash-free | 2026-11-27T09:08:33+08:00 | Speak notification text via System.Speech (env-only input).
#
# Purpose: read DSH_NOTIFICATION_TTS_TEXT (pure-ASCII \uXXXX escapes), decode it to Unicode,
# and speak it once through System.Speech.Synthesis.SpeechSynthesizer. An optional
# DSH_NOTIFICATION_TTS_VOICE selects an installed voice by exact VoiceInfo.Name; when the voice
# is unknown, the script degrades silently to the system default instead of failing.
#
# Why ASCII-only: PowerShell 5.1 decodes a BOM-less script as GBK, so any non-ASCII byte here
# would corrupt the lines after it. Keeping this file plain ASCII removes the BOM requirement.
#
# -List only prints installed voice names (one per line, stdout) and never speaks.
# -ListCulture prints "Name|culture" per line (for example Microsoft Huihui|zh-CN) and never speaks.
# No network, no credential reads, no URL execution, no registry writes, no popups.
# Text never comes from the command line: environment variables are the only input channel.
# Optional -Rate sets System.Speech SpeechSynthesizer.Rate, clamped to [-10, 10], default 0.
# Host mapping contract for the float setting ttsRate (0.5..2.0): the Host maps it to this
# integer -10..10 range with 1.0 -> 0, 0.5 -> -5, 2.0 -> +5 (values are clamped by this
# script too, so out-of-range input can never throw or distort playback).
# Exit codes: 0 = spoken / empty text / listed, 3 = speech engine error.
param([switch]$List, [switch]$ListCulture, [int]$Rate = 0)

$ErrorActionPreference = 'Stop'
# Voice names/cultures can be non-ASCII; keep stdout UTF-8 so the Host reads them intact.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Decode-UE([string]$s) {
  if ([string]::IsNullOrEmpty($s)) { return '' }
  return [regex]::Replace($s, '\\u([0-9a-fA-F]{4})', {
    param($m) [string][char][Convert]::ToInt32($m.Groups[1].Value, 16)
  })
}

try {
  Add-Type -AssemblyName System.Speech
  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer

  if ($ListCulture) {
    # Only voices Windows actually enabled: disabled ones cannot be selected for synthesis.
    foreach ($iv in $synth.GetInstalledVoices()) {
      if (-not $iv.Enabled) { continue }
      [Console]::WriteLine($iv.VoiceInfo.Name + '|' + $iv.VoiceInfo.Culture.Name)
    }
    $synth.Dispose()
    exit 0
  }

  if ($List) {
    foreach ($iv in $synth.GetInstalledVoices()) {
      if (-not $iv.Enabled) { continue }
      [Console]::WriteLine($iv.VoiceInfo.Name)
    }
    $synth.Dispose()
    exit 0
  }

  $text = Decode-UE $env:DSH_NOTIFICATION_TTS_TEXT
  if ([string]::IsNullOrEmpty($text)) {
    $synth.Dispose()
    exit 0
  }

  $voice = $env:DSH_NOTIFICATION_TTS_VOICE
  if ($voice) {
    $found = $false
    foreach ($iv in $synth.GetInstalledVoices()) {
      if ($iv.VoiceInfo.Name -ceq $voice) { $found = $true; break }
    }
    # Unknown voice: ignore it silently and keep the system default.
    if ($found) { $synth.SelectVoice($voice) }
  }

  # Clamp rate to the System.Speech valid range [-10, 10]; default 0 is normal speed.
  $effRate = $Rate
  if ($effRate -lt -10) { $effRate = -10 }
  if ($effRate -gt 10) { $effRate = 10 }
  $synth.Rate = $effRate

  $synth.Speak($text)
  $synth.Dispose()
  exit 0
} catch {
  exit 3
}
