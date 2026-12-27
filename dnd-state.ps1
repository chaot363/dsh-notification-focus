# origin: b5-fix/deepseek-v4.1-flash | 2026-12-13T00:02:00+08:00 | B5 system DND state probe/watch: WNF first, QuietHours COM fallback; JSON lines, read-only
#
# READ-ONLY probe: only queries WNF (NtQueryWnfStateData) and the QuietHours COM getter.
# It never calls put_UserSelectedProfile and never writes the registry.
#
# Output contract (one JSON line per sample, flushed immediately):
#   {"ok":true,"source":"wnf|com","active":true|false,"level":0|1|2,"profile":"..."|null,"error":null,"at":<unix-ms>}
#   {"ok":false,"source":"none","active":null,"level":null,"profile":null,"error":"...","at":<unix-ms>}
#   ok=false means "unknown" and the Host must treat it as fail-open (never mute).
#
# Modes:
#   -Once                          : print one JSON line and exit
#   -Watch -IntervalMs 5000        : print one JSON line every interval until killed
#   -Watch ... -ParentPid <pid>    : additionally exit by itself when the parent process is gone
#
# The file must stay pure ASCII (PowerShell 5.1 decodes non-BOM files as ANSI/GBK).

param(
  [switch]$Once,
  [switch]$Watch,
  [int]$IntervalMs = 5000,
  [int]$ParentPid = 0,
  # Optional parent start time (UTC ticks): guards against PID reuse when watching.
  [long]$ParentStartTimeUtc = 0
)

[Console]::OutputEncoding = [System.Text.Encoding]::ASCII
$ErrorActionPreference = 'Continue'

$script:AddTypeOk = $false
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential)]
public struct DndWnfStateName
{
    public uint Data0;
    public uint Data1;
}

public static class DndWnfProbe
{
    [DllImport("ntdll.dll", ExactSpelling = true)]
    private static extern uint NtQueryWnfStateData(
        ref DndWnfStateName stateName, IntPtr typeId, IntPtr scope,
        out uint changeStamp, byte[] buffer, ref uint bufferSize);

    // WNF state used by the Windows Focus assist / Do Not Disturb toggle.
    private const uint WNF_DND_STATE_DATA0 = 0xA3BF1C75;
    private const uint WNF_DND_STATE_DATA1 = 0x0D83063E;

    // Returns 0 and stores the DWORD value on success; otherwise returns the raw NTSTATUS.
    public static int Query(out uint value)
    {
        value = 0;
        var name = new DndWnfStateName();
        name.Data0 = WNF_DND_STATE_DATA0;
        name.Data1 = WNF_DND_STATE_DATA1;
        uint stamp;
        uint size = 16;
        byte[] buffer = new byte[16];
        uint hr = NtQueryWnfStateData(ref name, IntPtr.Zero, IntPtr.Zero, out stamp, buffer, ref size);
        if (hr == 0xC0000023) // STATUS_BUFFER_TOO_SMALL: retry with the reported size
        {
            uint need = size > 4096 ? 4096 : (size < 4 ? 16 : size);
            buffer = new byte[need];
            size = need;
            hr = NtQueryWnfStateData(ref name, IntPtr.Zero, IntPtr.Zero, out stamp, buffer, ref size);
        }
        if (hr != 0) return unchecked((int)hr);
        if (size < 4) return -2;
        value = BitConverter.ToUInt32(buffer, 0);
        return 0;
    }
}

[ComImport, Guid("6bff4732-81ec-4ffb-ae67-b6c1bc29631f"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDndQuietHoursSettings
{
    // Getter only: this probe must never change the user profile (no put_UserSelectedProfile).
    [PreserveSig]
    int get_UserSelectedProfile([MarshalAs(UnmanagedType.LPWStr)] out string profileId);
}

public static class DndQuietHoursProbe
{
    private static IDndQuietHoursSettings _settings;

    // Returns 0 and stores the selected profile id on success; otherwise the raw HRESULT (or -3/-4).
    public static int Query(out string profile)
    {
        profile = null;
        try
        {
            if (_settings == null)
            {
                Type t = Type.GetTypeFromCLSID(new Guid("f53321fa-34f8-4b7f-b9a3-361877cb94cf"));
                if (t == null) return -3;
                _settings = (IDndQuietHoursSettings)Activator.CreateInstance(t);
            }
            return _settings.get_UserSelectedProfile(out profile);
        }
        catch (Exception ex)
        {
            _settings = null;
            return ex.HResult != 0 ? ex.HResult : -4;
        }
    }
}
'@
  $script:AddTypeOk = $true
} catch {
  $script:AddTypeOk = $false
}

function Get-DndNowMs {
  try {
    return [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  } catch {
    return [long]([DateTime]::UtcNow - [DateTime]'1970-01-01').TotalMilliseconds
  }
}

# $err, not $error: $Error is an automatic variable and must not be shadowed.
function New-DndSample([string]$source, [object]$active, [object]$level, [object]$profile, [object]$err, [long]$at) {
  return [ordered]@{
    ok      = ($source -ne 'none')
    source  = $source
    active  = $active
    level   = $level
    profile = $profile
    error   = $err
    at      = $at
  }
}

function Get-DndSample {
  $at = Get-DndNowMs
  if (-not $script:AddTypeOk) {
    return (New-DndSample 'none' $null $null $null 'add-type failed' $at)
  }

  $wnfErr = 'unknown'
  try {
    $value = [uint32]0
    $hr = [DndWnfProbe]::Query([ref]$value)
    if ($hr -eq 0) {
      $active = ($value -ne 0)
      $level = [int]$value
      if ($level -lt 0) { $level = 0 }
      if ($level -gt 2) { $level = 2 }
      $sample = New-DndSample 'wnf' $active $level $null $null $at
      # Cross-check against the QuietHours COM API when WNF says "active", for
      # diagnostics only: Win11 quick-settings DND is driven by WNF while the
      # legacy COM profile can legitimately stay Unrestricted. Never overwrite
      # WNF's verdict here - doing so would break the Win11 DND gate.
      if ($active) {
        try {
          $crossProfile = $null
          $hrX = [DndQuietHoursProbe]::Query([ref]$crossProfile)
          if ($hrX -eq 0 -and $crossProfile -eq 'Microsoft.QuietHoursProfile.Unrestricted') {
            $sample.crossCheck = 'com-unrestricted'
          }
        } catch { }
      }
      return $sample
    }
    $wnfErr = 'wnf 0x{0:X8}' -f $hr
  } catch {
    $wnfErr = 'wnf exception'
  }

  $comErr = 'unknown'
  try {
    $profile = $null
    $hr2 = [DndQuietHoursProbe]::Query([ref]$profile)
    if ($hr2 -eq 0 -and $null -ne $profile -and $profile.Length -gt 0) {
      $active2 = ($profile -ne 'Microsoft.QuietHoursProfile.Unrestricted')
      $level2 = 0
      if ($profile -eq 'Microsoft.QuietHoursProfile.PriorityOnly') { $level2 = 1 }
      elseif ($profile -eq 'Microsoft.QuietHoursProfile.AlarmsOnly') { $level2 = 2 }
      elseif ($active2) { $level2 = 1 }
      return (New-DndSample 'com' $active2 $level2 $profile $null $at)
    }
    $comErr = 'com 0x{0:X8}' -f $hr2
  } catch {
    $comErr = 'com exception'
  }

  $msg = 'probe failed: ' + $wnfErr + '; ' + $comErr
  if ($msg.Length -gt 160) { $msg = $msg.Substring(0, 160) }
  return (New-DndSample 'none' $null $null $null $msg $at)
}

function Write-DndSample {
  $json = $null
  try {
    $sample = Get-DndSample
    $json = ($sample | ConvertTo-Json -Compress -Depth 3)
  } catch {
    $json = $null
  }
  if ($null -eq $json -or $json.Length -eq 0) {
    $json = '{"ok":false,"source":"none","active":null,"level":null,"profile":null,"error":"json failed","at":' + [string](Get-DndNowMs) + '}'
  } else {
    $json = ($json -replace '[\r\n]+', ' ')
  }
  Write-Output $json
  [Console]::Out.Flush()
}

function Test-ParentAlive {
  if ($ParentPid -le 0) { return $true }
  $proc = $null
  try {
    # GetProcessById throws ArgumentException only when the process is definitely gone.
    $proc = [System.Diagnostics.Process]::GetProcessById($ParentPid)
  } catch [System.ArgumentException] {
    return $false
  } catch {
    # Transient / access error: fail-open (keep watching) instead of killing the watcher.
    return $true
  }
  if ($null -eq $proc) { return $false }
  try {
    if ($proc.HasExited) { return $false }
  } catch {
    # HasExited can transiently throw; treat as alive and retry on the next tick.
  }
  # Optional start-time check: a recycled PID would otherwise keep this watcher
  # alive forever. A few seconds of tolerance covers rounding noise; StartTime is a
  # fixed creation timestamp (not affected by wall-clock jumps).
  if ($ParentStartTimeUtc -gt 0) {
    try {
      $actual = $proc.StartTime.ToUniversalTime().Ticks
      $drift = [Math]::Abs($actual - $ParentStartTimeUtc)
      if ($drift -gt ([TimeSpan]::FromMinutes(2)).Ticks) { return $false }
    } catch {
      # Access denied / transient Win32 error reading StartTime: do not kill the watcher;
      # keep the probe running (unknown/fail-open on real probe failures elsewhere).
    }
  }
  return $true
}

$interval = $IntervalMs
if ($interval -lt 500) { $interval = 500 }

if ($Once -or (-not $Watch)) {
  Write-DndSample
  exit 0
}

while ($true) {
  if (-not (Test-ParentAlive)) { break }
  Write-DndSample
  Start-Sleep -Milliseconds $interval
}
exit 0
