// origin: opencode-agent/hy4-flash-free | 2026-11-27T09:08:33+08:00 | Static guards for speak.ps1 / play-file.ps1 (ASCII, BOM, syntax, env contract).

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const scripts = {
  speak: resolve(root, 'speak.ps1'),
  play: resolve(root, 'play-file.ps1'),
}
const source = (name) => readFileSync(scripts[name], 'utf8')

// ParseFile only reads and parses the target; it never executes it.
const psQuote = (s) => `'${s.replace(/'/g, "''")}'`
const parseCommand = (file) => `
$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
[void][System.Management.Automation.Language.Parser]::ParseFile(${psQuote(file)}, [ref]$tokens, [ref]$errors)
if ($errors.Count -ne 0) {
  foreach ($e in $errors) { [Console]::WriteLine($e.Message) }
  exit 1
}
exit 0
`

const pwshCandidates = [
  process.env.PWSH_PATH,
  'pwsh',
  join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'),
].filter(Boolean)
const pwsh = pwshCandidates.find((candidate) => {
  try { return spawnSync(candidate, ['--version'], { timeout: 10000 }).status === 0 } catch { return false }
})

test('both media scripts exist, are pure ASCII and have no BOM', () => {
  for (const [name, file] of Object.entries(scripts)) {
    assert.ok(existsSync(file), name + ' script is missing: ' + file)
    const bytes = readFileSync(file)
    assert.ok(bytes.length > 0, name + ' script must not be empty')
    assert.equal(bytes.filter(b => b > 127).length, 0, name + ' must be ASCII-only (PS 5.1 GBK trap)')
    const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
    assert.equal(hasBom, false, name + ' ASCII script must not carry a BOM')
  }
})

test('both media scripts parse with zero PowerShell syntax errors', () => {
  assert.ok(pwsh, 'pwsh (PowerShell 7) is required for the read-only Parser check')
  for (const [name, file] of Object.entries(scripts)) {
    const result = spawnSync(pwsh, ['-NoProfile', '-NonInteractive', '-Command', parseCommand(file)], {
      encoding: 'utf8',
      timeout: 30000,
    })
    assert.equal(result.status, 0, name + ' PowerShell parse failed: ' + String(result.stdout) + String(result.stderr))
  }
})

test('speak.ps1 reads text from env, validates voices and supports -List', () => {
  const s = source('speak')
  assert.ok(s.includes('DSH_NOTIFICATION_TTS_TEXT'))
  assert.ok(s.includes('DSH_NOTIFICATION_TTS_VOICE'))
  assert.ok(s.includes('GetInstalledVoices'))
  assert.ok(s.includes('-List'))
  assert.ok(s.includes('-ListCulture'), 'P2: -ListCulture 输出 Name|culture 供音色门控')
  assert.ok(s.includes('Culture.Name'), 'culture 须取 VoiceInfo.Culture.Name')
  assert.ok(s.includes('[regex]::Replace'))
  assert.ok(s.includes('System.Speech'))
  assert.ok(s.includes('Speak($text)'))
  assert.ok(s.includes('Dispose()'))
  assert.ok(s.includes('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8'), 'stdout must be UTF-8 for non-ASCII voice names')
  assert.ok(s.includes('if (-not $iv.Enabled) { continue }'), '-List/-ListCulture 只枚举已启用音色')
  // Text must never be assembled from a command-line parameter.
  assert.ok(!/param\([^)]*TTS_TEXT/s.test(s))
})

test('speak.ps1 supports optional -Rate clamped to [-10, 10]', () => {
  const s = source('speak')
  assert.ok(s.includes('[int]$Rate = 0'), 'must accept optional -Rate with default 0')
  assert.ok(s.includes('$synth.Rate = $effRate'), 'must apply clamped rate to SpeechSynthesizer.Rate')
  assert.ok(s.includes('$effRate -lt -10') && s.includes('$effRate -gt 10'), 'must clamp to [-10, 10]')
  // Host mapping contract documented for Wave 1B wiring.
  assert.ok(s.includes('1.0 -> 0') && s.includes('0.5 -> -5') && s.includes('2.0 -> +5'), 'ttsRate mapping comment missing')
})

test('play-file.ps1 validates the local path before any playback', () => {
  const s = source('play')
  assert.ok(s.includes('DSH_NOTIFICATION_AUDIO_FILE'))
  for (const ext of ['.wav', '.mp3', '.m4a', '.wma', '.aac', '.flac', '.ogg', '.opus']) {
    assert.ok(s.includes("'" + ext + "'"), 'missing whitelist extension ' + ext)
  }
  assert.ok(s.includes('-LiteralPath'))
  assert.ok(s.includes('PSIsContainer'))
  assert.ok(s.includes("StartsWith('\\\\')"), 'UNC paths must be rejected')
  assert.ok(s.includes("Contains('://')"), 'URL schemes must be rejected')
  assert.ok(s.includes('-match'), 'quotes/control characters must be rejected by regex')
  assert.ok(s.includes('MediaSource') && s.includes('MediaPlayer'))
  assert.ok(s.includes('SoundPlayer'), 'wav fallback required')
  assert.ok(s.includes('AddSeconds(25)'), 'playback cap is 25s (Host kills at 30s); 5s used to truncate longer custom sounds')
  assert.ok(!s.includes('AddSeconds(5)'), 'the old 5s cap must be gone')
  assert.ok(s.includes('PlaybackState') && s.includes('sawPlaying'), 'success must require actually reaching Playing (deadcorner P2-1: no fake success)')
  assert.ok(s.includes('PlaybackSession.PlaybackState'), 'must read PlaybackSession.PlaybackState (player.PlaybackState is null in PS 5.1)')
  assert.ok(s.includes('PlaybackSession.Position'), 'very short sounds can finish between polls: position counts as proof of playback')
  assert.ok(s.includes("($stateName -eq 'Paused' -or $stateName -eq 'None')"), 'wait for natural end instead of cutting at 5s')
  assert.ok(s.includes('New-Object System.Uri($path)') && !s.includes("Replace('%', '%25')"), 'path passed directly to System.Uri without double-escaping %')
  assert.ok(s.includes('MediaFailed'), 'must observe MediaFailed for decode/open failures')
  assert.ok(s.includes('UNSUPPORTED_CODEC_OR_DECODE_FAILED'), 'ogg/opus failures need the structured stderr token')
  assert.ok(s.includes("[Console]::Error.WriteLine"), 'failures must write a clear stderr reason')
})
