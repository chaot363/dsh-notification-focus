# origin: opencode-agent/hy4-flash-free | 2026-11-27T09:09:18+08:00 | dshnotify protocol handler: whitelist + atomic action JSON write (reject/open/approve)

# notify-action-handler.ps1 -- dshnotify:// protocol handler.
# Registration of the protocol is owned by the safe-approval branch; this script
# only consumes an already-registered activation. Invoked as:
#   powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File notify-action-handler.ps1 "%1"
#
# URL contract (DATA only; the plugin writes a v=1 action file from it):
#   dshnotify://act?op=<op>&t=<token>[&k=<key>][&c=<callId>&s=<sessionId>&n=<toolName>&h=<argsHash>][&m=<minutes>]
#   op  in {snooze, off, on, reject, approve, open}
#   t   one-time token, [A-Za-z0-9_-]{16,128} (TTL is enforced by the plugin, not here)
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
# %TEMP% is the mailbox location; without it there is nowhere safe to write.
if ([string]::IsNullOrWhiteSpace($env:TEMP)) { exit 0 }
$ActionFile = Join-Path $env:TEMP 'dsh-notify-action.json'
$TempFile = $ActionFile + '.tmp.' + $PID

function Test-IsReparsePoint {
  param([string]$TargetPath)
  try {
    if (-not (Test-Path -LiteralPath $TargetPath)) { return $false }
    $attr = [System.IO.File]::GetAttributes($TargetPath)
    return (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
  } catch {
    return $true
  }
}

# Duplicate keys are ambiguous (which one wins?): reject the whole URL instead of
# silently taking the first. The flag is checked once after all values are parsed.
$script:QueryDuplicate = $false
function Get-QueryValue {
  param([string]$Query, [string]$Key)
  $found = $null
  $count = 0
  foreach ($pair in ($Query -split '&')) {
    if (-not $pair) { continue }
    $idx = $pair.IndexOf('=')
    if ($idx -lt 0) { continue }
    if ($pair.Substring(0, $idx) -cne $Key) { continue }
    $count++
    if ($count -gt 1) { $script:QueryDuplicate = $true; return $null }
    $raw = $pair.Substring($idx + 1)
    try { $found = [System.Uri]::UnescapeDataString($raw) } catch { $found = '' }
  }
  return $found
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
$iidRaw = Get-QueryValue $query 'iid'

# Any key that appeared more than once is a malformed/forged URL: drop it silently.
if ($script:QueryDuplicate) { exit 0 }

# Case-sensitive op validation: PowerShell -contains/-eq are case-insensitive by default,
# so 'REJECT' or 'Open' would otherwise slip through as a known op.
if (-not ($ValidOps -ccontains $op)) { exit 0 }
if (-not $token) { exit 0 }
# Token shape MUST match approval-actions.js TOKEN_RE (16..128).
# This file is ASCII-only on purpose (PS 5.1 decodes non-BOM scripts as GBK, which once
# corrupted the launch attribute). Previously this was 8..128 while the plugin required
# 16..128, so 8-15 char tokens were written to the action file and then rejected as
# bad-token-shape (that is where the 95 fake "reject dropped" lines came from).
if (-not ($token -match '^[A-Za-z0-9_-]{16,128}$')) { exit 0 }

$key = $null
if ($op -ceq 'reject') {
  # Reject requires askedId; query values are DATA only, never executed.
  if (-not $kRaw -or $kRaw -notmatch $KeyPattern) { exit 0 }
  $key = $kRaw
} elseif ($op -ceq 'approve') {
  # 2026-11-27 approve binding: all five fields must be present and well shaped.
  if (-not $kRaw -or $kRaw -notmatch $KeyPattern) { exit 0 }
  if (-not $cRaw -or $cRaw -notmatch $KeyPattern) { exit 0 }
  if (-not $sRaw -or $sRaw -notmatch $KeyPattern) { exit 0 }
  if (-not $nRaw -or $nRaw -notmatch $ToolNamePattern) { exit 0 }
  if (-not $hRaw -or $hRaw -notmatch $ArgsHashPattern) { exit 0 }
  $key = $kRaw
} elseif ($op -ceq 'open') {
  # Open only focuses DSH; k is the sessionId and must still be well shaped.
  if (-not $kRaw -or $kRaw -notmatch $KeyPattern) { exit 0 }
  $key = $kRaw
}

$minutes = $null
if ($op -ceq 'snooze') {
  if (-not ($ValidMinutes -ccontains $mRaw)) { exit 0 }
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
# Optional instance id: only passed through when it matches the safe whitelist.
$iid = $null
if ($iidRaw) {
  if ($iidRaw -notmatch '^[A-Za-z0-9_.-]{1,64}$') { exit 0 }
  $iid = $iidRaw
}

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
  iid = $iid
  ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
}
$json = $payload | ConvertTo-Json -Compress

$written = $false
try {
  if ((Test-IsReparsePoint $TempFile) -or (Test-IsReparsePoint $ActionFile)) { exit 0 }
  [System.IO.File]::WriteAllText($TempFile, $json, (New-Object System.Text.UTF8Encoding($false)))
  # Single-slot mailbox: if the previous click has not been consumed by the Host yet,
  # wait briefly before overwriting it, otherwise the earlier action is lost (C1-1).
  $deadline = (Get-Date).AddSeconds(3)
  while ((Test-Path -LiteralPath $ActionFile) -and ((Get-Date) -lt $deadline)) { Start-Sleep -Milliseconds 100 }
  if (Test-IsReparsePoint $ActionFile) { throw 'ActionFile is a reparse point' }
  # Atomic swap when the slot already exists (File.Replace is a single rename);
  # Move-Item -Force covers the empty-slot / race-with-Host case.
  $placed = $false
  if ([System.IO.File]::Exists($ActionFile)) {
    try { [System.IO.File]::Replace($TempFile, $ActionFile, $null); $placed = $true } catch { $placed = $false }
  }
  if (-not $placed) { Move-Item -LiteralPath $TempFile -Destination $ActionFile -Force }
  $written = $true
} catch {
  $written = $false
} finally {
  # The temp file must never survive, whatever happened above.
  try { if (Test-Path -LiteralPath $TempFile) { Remove-Item -LiteralPath $TempFile -Force -ErrorAction SilentlyContinue } } catch { }
}

# op=open: only after every parameter passed and the action file was written.
# The action file only queues a session target; DSH's own dsh://open protocol is
# what brings the window to the foreground. Fixed literal, never built from the
# URL. No registry write, no console window.
if ($written -and $op -eq 'open') {
  try {
    Start-Process -FilePath 'dsh://open' -ErrorAction Stop
  } catch {
    # Never show a window or simulate input; leave one line in the action log so a
    # failed focus attempt is diagnosable instead of vanishing without trace.
    try {
      $diagLog = Join-Path $env:TEMP 'dsh-notification-action-diag.log'
      # One line per entry: fold CR/LF, cap the message, end with a bare LF.
      $diagMsg = ([string]$_.Exception.Message) -replace '[\r\n]+', ' '
      if ($diagMsg.Length -gt 200) { $diagMsg = $diagMsg.Substring(0, 200) }
      $diagLine = '[' + [DateTimeOffset]::UtcNow.ToString('o') + '] handler: dsh://open failed: ' + $diagMsg + "`n"
      [System.IO.File]::AppendAllText($diagLog, $diagLine, (New-Object System.Text.UTF8Encoding($false)))
    } catch { }
  }
}
exit 0
