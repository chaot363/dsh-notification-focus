# origin: lead/deepseek-v4.1-flash | 2026-11-29T23:05:00+08:00 | discover a toast-capable AppUserModelID for the running DSH app (zero-write path)
#
# ASCII ONLY, NO BOM. Reason: a previous probe gained a Chinese comment without a BOM, PowerShell 5.1
# decoded the file as GBK and the process enumeration silently returned 0 rows -- the probe then
# reported "no identity" forever and the fix looked broken. Do not add non-ASCII text here.
#
# Output: ONE line of JSON on stdout:
#   { execPath, winrt, matched:[{name,path,scope,target,aumid}], probes:[{id,setting}], totals:{...} }
# This script only READS. It never writes the registry, never creates shortcuts.
#
# Performance (measured 2026-11-29): enumerating every shortcut via Shell.Application costs ~2.1s
# and the JSON ballooned to 81KB. Instead: read targets with WScript.Shell (~0.6s for 336 files),
# keep only shortcuts pointing at the running executable, and read their AUMID with Shell (a few
# items). Probing a handful of AUMIDs costs ~10ms each. Decision logic lives in identity.js.
$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { $OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

function Normalize-Path([string]$p) {
  if (-not $p) { return '' }
  $s = $p.Trim()
  if ($s.Length -ge 2) {
    if (($s.StartsWith('"') -and $s.EndsWith('"')) -or ($s.StartsWith("'") -and $s.EndsWith("'"))) {
      $s = $s.Substring(1, $s.Length - 2).Trim()
    }
  }
  $s = $s -replace '^\\\\\?\\', ''
  $s = $s -replace '^\\\\\.\\', ''
  $s = $s -replace '/', '\'
  $s = $s.TrimEnd('\')
  return $s.ToLowerInvariant()
}

# Enumerate *.lnk WITHOUT following directory junctions/reparse points.
# Measured 2026-11-29: Get-ChildItem -Recurse over the user Desktop took 6958ms for 34 files
# because this machine has directory junctions there (bridges to other workspaces); the shell
# followed one into a slow target.
# Also: skip "Startup" (it holds autostart entries, not registered apps) and do not scan Desktop
# at all -- independent audit (2026-11-29) proved a desktop shortcut does NOT register an AUMID
# (same exe: Start Menu -> Enabled, Desktop -> empty), so scanning it only adds decoys.
function Get-LnkFiles([string]$root, [bool]$recurse) {
  $out = New-Object System.Collections.ArrayList
  if (-not (Test-Path -LiteralPath $root)) { return $out }
  $stack = New-Object System.Collections.Stack
  $stack.Push($root)
  while ($stack.Count -gt 0) {
    $cur = [string]$stack.Pop()
    try {
      foreach ($f in [System.IO.Directory]::EnumerateFiles($cur, '*.lnk')) { [void]$out.Add($f) }
    } catch { }
    if (-not $recurse) { continue }
    try {
      foreach ($sub in [System.IO.Directory]::EnumerateDirectories($cur)) {
        try {
          if ((Split-Path -Leaf $sub) -ieq 'Startup') { continue }
          $attr = [System.IO.File]::GetAttributes($sub)
          if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
        } catch { continue }
        $stack.Push($sub)
      }
    } catch { }
  }
  return $out
}

$execPath = $env:DSH_RESOLVE_EXEC
if (-not $execPath) { $execPath = '' }
$execNorm = Normalize-Path $execPath
$extraRaw = $env:DSH_RESOLVE_IDS

$winrt = $true
try {
  [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
} catch {
  $winrt = $false
}

$dirs = @(
  @{ path = (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'); scope = 'startmenu'; recurse = $true },
  @{ path = (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs'); scope = 'startmenu'; recurse = $true }
)

$total = 0
$candidates = New-Object System.Collections.ArrayList
$wsh = $null
try { $wsh = New-Object -ComObject WScript.Shell } catch { $wsh = $null }
if ($wsh -and $execNorm) {
  foreach ($d in $dirs) {
    $dirPath = $d.path
    if (-not $dirPath) { continue }
    foreach ($full in (Get-LnkFiles $dirPath $d.recurse)) {
      $total++
      try {
        $sc = $wsh.CreateShortcut($full)
        $tgt = [string]$sc.TargetPath
        if (-not $tgt) { continue }
        if ((Normalize-Path $tgt) -eq $execNorm) {
          [void]$candidates.Add([ordered]@{ name = (Split-Path -Leaf $full); path = $full; scope = $d.scope; target = $tgt; aumid = '' })
        }
      } catch { }
    }
  }
}

# Read the AUMID only for the few shortcuts that point at the running executable.
if ($candidates.Count -gt 0) {
  $shell = $null
  try { $shell = New-Object -ComObject Shell.Application } catch { $shell = $null }
  if ($shell) {
    foreach ($c in $candidates) {
      try {
        $full = [string]$c.path
        $folder = $shell.Namespace((Split-Path -Parent $full))
        if ($folder) {
          $item = $folder.ParseName((Split-Path -Leaf $full))
          if ($item) { $c.aumid = [string]$item.ExtendedProperty('System.AppUserModel.ID') }
        }
      } catch { }
    }
  }
}

# Distinct ids to probe: candidate AUMIDs + caller hints/own id.
$ids = New-Object System.Collections.Generic.List[string]
foreach ($c in $candidates) {
  $id = [string]$c.aumid
  if ($id -and -not $ids.Contains($id)) { $ids.Add($id) }
}
if ($extraRaw) {
  foreach ($x in ($extraRaw -split '\|')) {
    $t = $x.Trim()
    if ($t -and -not $ids.Contains($t)) { $ids.Add($t) }
  }
}

# Authoritative "is this AUMID a registered app?" signal.
# Independent audit (2026-11-29) found a real counterexample: an identity with NO shortcut at all
# ("DshAutoTest") still reported Setting=Enabled, because Windows keeps stale per-app records.
# So Setting alone is NOT proof. Get-StartApps lists actually registered Start Menu apps.
$startAppIds = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$startAppsOk = $false
try {
  foreach ($a in @(Get-StartApps)) {
    $aid = [string]$a.AppID
    if ($aid) { [void]$startAppIds.Add($aid) }
  }
  $startAppsOk = $true
} catch { $startAppsOk = $false }

$probes = New-Object System.Collections.ArrayList
foreach ($id in $ids) {
  $setting = $null
  if ($winrt) {
    try {
      $n = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id)
      if ($n) {
        $sv = $n.Setting
        if ($null -ne $sv) { $setting = [string]$sv }
      } else {
        $setting = 'NoIdentity'
      }
    } catch {
      $setting = $null
    }
  }
  $registered = $null
  if ($startAppsOk) { $registered = [bool]$startAppIds.Contains($id) }
  [void]$probes.Add([ordered]@{ id = $id; setting = $setting; registered = $registered })
}

$result = [ordered]@{
  execPath  = $execPath
  winrt     = $winrt
  startApps = $startAppsOk
  matched   = $candidates
  probes    = $probes
  totals    = [ordered]@{ files = $total; matched = $candidates.Count; idsProbed = $ids.Count }
}
try {
  $result | ConvertTo-Json -Depth 6 -Compress
} catch {
  '{"error":"serialize-failed"}'
}
