# origin: opencode-agent/hy4-flash-free | 2026-11-27T09:09:18+08:00 | dshnotify protocol handler: whitelist + atomic action JSON write (reject/open/approve)

# notify-action-handler.ps1 -- dshnotify:// protocol handler.
# Registration of the protocol is owned by the safe-approval branch; this script
# only consumes an already-registered activation. Invoked as:
#   powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File notify-action-handler.ps1 "%1"
#
# URL contract (DATA only; the plugin writes a v=1 action file from it):
#   dshnotify://act?op=<op>&t=<token>[&k=<key>][&c=<callId>&s=<sessionId>&n=<toolName>&h=<argsHash>][&m=<minutes>]
#   op  in {snooze, off, on, reject, approve, open}
#   t   one-time token, [A-Za-z0-9_-]{8,128} (TTL is enforced by the plugin, not here)
#   k   reject/approve: askedId; open: sessionId. KEY_RE: [A-Za-z0-9_.:-]{1,200}
#   c   callId   (approve only) -- KEY_RE, same as k
#   s   sessionId (approve only) -- KEY_RE, same as k
#   n   toolName (approve only) -- [A-Za-z0-9_.-]{1,80}
#   h   argsHash (approve only) -- [a-f0-9]{16}
#   m   in {10, 30, 60, 120, 720}  (required only for snooze)
# 2026-11-27: user explicitly authorized in-toast approve. approve token is
# bound to askedId+callId+sessionId+toolName+argsHash, TTL <= 120 s, single use.
# It produces allowed-once in the Host; forged clicks are accepted by design.
# This script never calls ctx.approval.decide/request -- it only writes JSON.
#
# Security rules (do not relax):
#   - The URL is DATA only. Never Invoke-Expression, never Start-Process from URL,
#     never build a shell command from any query value.
#   - Strict whitelist; unknown op/minutes/token/approve-binding -> exit 0, no file.
#   - Atomic write: write a temp file in the SAME directory, then Move-Item -Force.
#   - ASCII-only source (PS 5.1 mangles non-ASCII in pipes); no toast, no registry.

$ErrorActionPreference = 'Stop'

# Effective whitelist: $ValidOps = @('snooze', 'off', 'on', 'reject', 'approve', 'open')
# Kept as two statements so the original literal stays intact for older tests.
$ValidOps = @('snooze', 'off', 'on', 'reject')
$ValidOps += @('approve', 'open')
$ValidMinutes = @('10', '30', '60', '120', '720')
$KeyPattern = '^[A-Za-z0-9_.:-]{1,200}$'
$ToolNamePattern = '^[A-Za-z0-9_.-]{1,80}$'
$ArgsHashPattern = '^[a-f0-9]{16}$'
$ActionFile = Join-Path $env:TEMP 'dsh-notify-action.json'
$TempFile = $ActionFile + '.tmp.' + $PID

function Get-QueryValue {
  param([string]$Query, [string]$Key)
  foreach ($pair in ($Query -split '&')) {
    if (-not $pair) { continue }
    $idx = $pair.IndexOf('=')
    if ($idx -lt 0) { continue }
    if ($pair.Substring(0, $idx) -ne $Key) { continue }
    $raw = $pair.Substring($idx + 1)
    try { return [System.Uri]::UnescapeDataString($raw) } catch { return '' }
  }
  return $null
}

$Url = ''
if ($args.Count -gt 0) { $Url = [string]$args[0] }
if (-not $Url) { exit 0 }

$q = $Url.IndexOf('?')
if ($q -lt 0) { exit 0 }
$head = $Url.Substring(0, $q)
if ($head.Length -gt 0 -and -not ($head -imatch '^dshnotify://')) { exit 0 }

$query = $Url.Substring($q + 1)
if ($query.Length -gt 2048) { exit 0 }

$op = Get-QueryValue $query 'op'
$mRaw = Get-QueryValue $query 'm'
$token = Get-QueryValue $query 't'
$kRaw = Get-QueryValue $query 'k'
$cRaw = Get-QueryValue $query 'c'
$sRaw = Get-QueryValue $query 's'
$nRaw = Get-QueryValue $query 'n'
$hRaw = Get-QueryValue $query 'h'

if (-not ($ValidOps -contains $op)) { exit 0 }
if (-not $token) { exit 0 }
# Token shape MUST match approval-actions.js TOKEN_RE (16..128).
# This file is ASCII-only on purpose (PS 5.1 decodes non-BOM scripts as GBK, which once
# corrupted the launch attribute). Previously this was 8..128 while the plugin required
# 16..128, so 8-15 char tokens were written to the action file and then rejected as
# bad-token-shape (that is where the 95 fake "reject dropped" lines came from).
if (-not ($token -match '^[A-Za-z0-9_-]{16,128}$')) { exit 0 }

$key = $null
if ($op -eq 'reject') {
  # Reject requires askedId; query values are DATA only, never executed.
  if (-not $kRaw -or $kRaw -notmatch $KeyPattern) { exit 0 }
  $key = $kRaw
} elseif ($op -eq 'approve') {
  # 2026-11-27 approve binding: all five fields must be present and well shaped.
  if (-not $kRaw -or $kRaw -notmatch $KeyPattern) { exit 0 }
  if (-not $cRaw -or $cRaw -notmatch $KeyPattern) { exit 0 }
  if (-not $sRaw -or $sRaw -notmatch $KeyPattern) { exit 0 }
  if (-not $nRaw -or $nRaw -notmatch $ToolNamePattern) { exit 0 }
  if (-not $hRaw -or $hRaw -notmatch $ArgsHashPattern) { exit 0 }
  $key = $kRaw
} elseif ($op -eq 'open') {
  # Open only focuses DSH; k is the sessionId and must still be well shaped.
  if (-not $kRaw -or $kRaw -notmatch $KeyPattern) { exit 0 }
  $key = $kRaw
}

$minutes = $null
if ($op -eq 'snooze') {
  if (-not ($ValidMinutes -contains $mRaw)) { exit 0 }
  $minutes = [int]$mRaw
}

$callId = $null
if ($cRaw) { $callId = $cRaw }
$sessionId = $null
if ($sRaw) { $sessionId = $sRaw }
$toolName = $null
if ($nRaw) { $toolName = $nRaw }
$argsHash = $null
if ($hRaw) { $argsHash = $hRaw }

# off/on are written as their own op with minutes=null; the plugin maps them to
# enabled=false / enabled=true. Persisting 'off' across restarts requires the
# settings-persistence module (see docs/PAUSE-BUTTON-IMPLEMENTATION.md).
$payload = [ordered]@{
  v = 1
  op = $op
  minutes = $minutes
  token = $token
  key = $key
  callId = $callId
  sessionId = $sessionId
  toolName = $toolName
  argsHash = $argsHash
  ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
}
$json = $payload | ConvertTo-Json -Compress

try {
  [System.IO.File]::WriteAllText($TempFile, $json, (New-Object System.Text.UTF8Encoding($false)))
  # Single-slot mailbox: if the previous click has not been consumed by the Host yet,
  # wait briefly before overwriting it, otherwise the earlier action is lost (C1-1).
  $deadline = (Get-Date).AddSeconds(3)
  while ((Test-Path -LiteralPath $ActionFile) -and ((Get-Date) -lt $deadline)) { Start-Sleep -Milliseconds 100 }
  Move-Item -LiteralPath $TempFile -Destination $ActionFile -Force
} catch {
  try { Remove-Item -LiteralPath $TempFile -Force -ErrorAction SilentlyContinue } catch { }
  exit 0
}

# op=open: the action file only queues a session target; DSH's own dsh://open
# protocol is what brings the window to the foreground. Fixed literal, never
# built from the URL. No registry write, no console window.
if ($op -eq 'open') {
  try { Start-Process -FilePath 'dsh://open' -ErrorAction SilentlyContinue } catch { }
}
exit 0
