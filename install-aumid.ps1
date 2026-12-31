# origin: dsh-agent/deepseek-v4.1-flash | 2026-11-29T09:05:00+08:00 | 注册 AUMID + 带 AUMID 属性的快捷方式（完整身份链）；带归属保护，不覆盖别人的 DSH.lnk
# 需以当前用户运行（HKCU，不需管理员）。回滚见 uninstall-aumid.ps1。
# 改编自 kongdexu/dsh-win-notify 的 DshToast.cs（MIT，见 THIRD_PARTY_NOTICES.md）：快捷方式必须写 PKEY_AppUserModel_ID
# 并在 Commit 后二次 Save，否则 Windows 无法解析通知身份，attribution 区显示空白/默认图标。
#
# 归属保护（评审 P0-3）：
#   开始菜单里的 DSH.lnk 可能由别的程序创建，本脚本不能无条件覆盖。判断"是不是本插件建的"用两条证据：
#     1) 旁路标记 %LOCALAPPDATA%\dsh-notification\aumid-install.json（本脚本每次成功后写入）；
#     2) 该 lnk 的 PKEY_AppUserModel_ID 是否等于本插件的 AUMID（DshNotification）。
#   两条都不成立时改用 'DSH Notification.lnk'，并在输出里用 CONFLICT_NOTE 说明。
#
# 幂等：重复运行会复用自己上次建的快捷方式并重写标记文件；失败时退出码为 1 且输出中文原因。
$ErrorActionPreference = 'Stop'

$AUMID = 'DshNotification'
$DISPLAY = 'DSH'
$markerDir = Join-Path $env:LOCALAPPDATA 'dsh-notification'
$markerFile = Join-Path $markerDir 'aumid-install.json'
$key = "HKCU:\Software\Classes\AppUserModelId\$AUMID"
$lnkDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$defaultLnk = Join-Path $lnkDir "$DISPLAY.lnk"
$fallbackLnk = Join-Path $lnkDir "$DISPLAY Notification.lnk"

$src = @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class DshShortcut {
  [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellLinkW {
    void GetPath(StringBuilder pszFile, int cch, IntPtr pfd, uint fFlags);
    void GetIDList(out IntPtr ppidl);
    void SetIDList(IntPtr pidl);
    void GetDescription(StringBuilder pszName, int cch);
    void SetDescription(string pszName);
    void GetWorkingDirectory(StringBuilder pszDir, int cch);
    void SetWorkingDirectory(string pszDir);
    void GetArguments(StringBuilder pszArgs, int cch);
    void SetArguments(string pszArgs);
    void GetHotkey(out short pwHotkey);
    void SetHotkey(short wHotkey);
    void GetShowCmd(out int piShowCmd);
    void SetShowCmd(int iShowCmd);
    void GetIconLocation(StringBuilder pszIconPath, int cch, out int piIcon);
    void SetIconLocation(string pszIconPath, int iIcon);
    void SetRelativePath(string pszPathRel, uint dwReserved);
    void Resolve(IntPtr hwnd, uint fFlags);
    void SetPath(string pszFile);
  }
  [ComImport, Guid("0000010B-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPersistFile {
    void GetClassID(out Guid pClassID);
    void IsDirty();
    void Load(string pszFileName, uint dwMode);
    void Save(string pszFileName, bool fRemember);
    void SaveCompleted(string pszFileName);
    void GetCurFile(out string ppszFileName);
  }
  [StructLayout(LayoutKind.Sequential)]
  struct PROPERTYKEY { public Guid fmtid; public uint pid; }
  [StructLayout(LayoutKind.Explicit)]
  struct PROPVARIANT {
    [FieldOffset(0)] public ushort vt;
    [FieldOffset(8)] public IntPtr pwszVal;
    public void SetString(string s) { vt = 31; pwszVal = Marshal.StringToCoTaskMemUni(s); }
    public void Clear() { if (pwszVal != IntPtr.Zero) { Marshal.FreeCoTaskMem(pwszVal); pwszVal = IntPtr.Zero; } vt = 0; }
  }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    void GetCount(out uint cProps);
    void GetAt(uint iProp, out PROPERTYKEY pkey);
    void GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
    void SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
    void Commit();
  }

  static PROPERTYKEY AumidKey() {
    return new PROPERTYKEY { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
  }

  public static string Create(string lnkPath, string target, string args, string icon, string aumid) {
    try {
      Type t = Type.GetTypeFromCLSID(new Guid("00021401-0000-0000-C000-000000000046"));
      object obj = Activator.CreateInstance(t);
      IShellLinkW sl = (IShellLinkW)obj;
      sl.SetPath(target);
      sl.SetArguments(args);
      sl.SetIconLocation(icon, 0);
      IPersistFile pf = (IPersistFile)obj;
      pf.Save(lnkPath, true);
      IPropertyStore ps = (IPropertyStore)obj;
      PROPERTYKEY pkey = AumidKey();
      PROPVARIANT v = new PROPVARIANT();
      v.SetString(aumid);
      ps.SetValue(ref pkey, ref v);
      ps.Commit();
      v.Clear();
      // AUMID 只有在 Commit 之后再 Save 一次才会真正落盘（实测：只 Save 一次读回 vt=0）
      pf.Save(lnkPath, true);
      Marshal.ReleaseComObject(ps);
      Marshal.ReleaseComObject(pf);
      Marshal.ReleaseComObject(sl);
      Marshal.ReleaseComObject(obj);
      return "OK";
    } catch (Exception e) {
      return "FAIL: " + e.GetType().Name + ": " + e.Message;
    }
  }
}
'@

function Stop-WithReason([string]$reason) {
  [Console]::Error.WriteLine("失败：$reason")
  exit 1
}

# 读 lnk 的 PKEY_AppUserModel_ID（Shell 属性 System.AppUserModel.ID）。
# 实测：C# 里对 ShellLink 的 IPropertyStore::GetValue 读回 vt=0（拿不到值），
# 而 Shell.Application 的 ExtendedProperty 能稳定读到，所以这里用后者。
$script:ShellApp = $null
function Get-LnkAumid([string]$lnkPath) {
  try {
    if (-not $script:ShellApp) { $script:ShellApp = New-Object -ComObject Shell.Application }
    $folder = $script:ShellApp.Namespace((Split-Path -Parent $lnkPath))
    if (-not $folder) { return $null }
    $item = $folder.ParseName((Split-Path -Leaf $lnkPath))
    if (-not $item) { return $null }
    $v = $item.ExtendedProperty('System.AppUserModel.ID')
    if ($null -eq $v) { return $null }
    $s = ([string]$v).Trim()
    if ($s.Length -eq 0) { return $null }
    return $s
  } catch {
    return $null
  }
}

try {
  if (-not $env:LOCALAPPDATA) { Stop-WithReason 'LOCALAPPDATA 为空，无法保存安装标记（请用当前用户身份运行）' }

    # 2026-11-29 真机根因：用户的 LIB/INCLUDE 指向已不存在的编译器目录（如 旧版 VC 目录），
  # Add-Type 编译 C# 时会继承它们并失败 → 整个注册脚本失败 → 通知身份从来没注册上。
  # 这里只影响本进程，不会改动用户的环境变量。
  foreach ($evilEnv in 'LIB', 'INCLUDE', 'LIBPATH') {
    try { Remove-Item -Path ('Env:' + $evilEnv) -ErrorAction SilentlyContinue } catch { }
  }
  # 2026-11-29：优先加载**开发期预编译**的 assets\ShortcutAumid.dll —— 它不调用 csc，
  # 所以对 LIB/INCLUDE/被杀软拦编译 完全免疫。加载失败才退回现场编译（保底）。
  $dllPath = Join-Path $PSScriptRoot 'assets\ShortcutAumid.dll'
  $typeSource = 'none'
  if (Test-Path -LiteralPath $dllPath) {
    try {
      Add-Type -Path $dllPath -ErrorAction Stop
      $typeSource = 'dll'
    } catch {
      $typeSource = 'dll-failed'
    }
  }
  if ($typeSource -ne 'dll') {
    Add-Type -TypeDefinition $src -Language CSharp
    $typeSource = 'compile'
  }

  $iconSource = Join-Path $PSScriptRoot 'assets\icon.ico'
  if (-not (Test-Path -LiteralPath $iconSource)) { Stop-WithReason "找不到图标文件：$iconSource" }
  # 升级后图标坏链（P2-3）：pnpm 会清理旧版本目录，IconUri/快捷方式不能指向插件目录本身。
  # 复制到稳定的 %LOCALAPPDATA%\dsh-notification\icon.ico；目录不可写时退回插件目录路径。
  $iconPath = $iconSource
  try {
    if (-not (Test-Path -LiteralPath $markerDir)) { New-Item -ItemType Directory -Path $markerDir -Force | Out-Null }
    $stableIcon = Join-Path $markerDir 'icon.ico'
    Copy-Item -LiteralPath $iconSource -Destination $stableIcon -Force -ErrorAction Stop
    if (Test-Path -LiteralPath $stableIcon) { $iconPath = $stableIcon }
  } catch { $iconPath = $iconSource }

  # 0) 读上次的安装标记（存在且格式坏了就忽略，继续按 AUMID 判断）
  $recorded = $null
  if (Test-Path -LiteralPath $markerFile) {
    try { $recorded = Get-Content -LiteralPath $markerFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $recorded = $null }
  }

  # 1) 选目标 lnk：优先复用自己上次建的；否则 DSH.lnk 空闲就占；被占则退到 DSH Notification.lnk
  $lnk = $null
  $conflictNote = ''
  if ($recorded -and $recorded.aumid -eq $AUMID -and $recorded.lnkPath -and (Test-Path -LiteralPath $recorded.lnkPath)) {
    $recordedOwner = Get-LnkAumid($recorded.lnkPath)
    if ($recordedOwner -eq $AUMID) { $lnk = $recorded.lnkPath }
  }
  if (-not $lnk) {
    if (-not (Test-Path -LiteralPath $defaultLnk)) {
      $lnk = $defaultLnk
    } else {
      $existingOwner = Get-LnkAumid($defaultLnk)
      if ($existingOwner -eq $AUMID) {
        $lnk = $defaultLnk
      } else {
        $lnk = $fallbackLnk
        $conflictNote = "开始菜单里已有他人的 $defaultLnk（AUMID=$existingOwner），为不覆盖别人的快捷方式，改用 $fallbackLnk"
      }
    }
  }
  # 退路名字也被别人占了，就停下（不猜、不覆盖）
  if ($lnk -eq $fallbackLnk -and (Test-Path -LiteralPath $lnk)) {
    $fallbackOwner = Get-LnkAumid($lnk)
    if ($fallbackOwner -ne $AUMID) {
      Stop-WithReason "开始菜单里的 DSH.lnk 和 DSH Notification.lnk 都不是本插件创建的（AUMID=$fallbackOwner）。为避免覆盖别人的快捷方式已停止；请手动改名或删除后重试。"
    }
  }

  # 2) 注册应用身份（DisplayName 让用户在 设置→通知 里能找到并开关）
  if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
  New-ItemProperty -Path $key -Name 'DisplayName' -Value $DISPLAY -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $key -Name 'ShowInSettings' -Value 1 -PropertyType DWord -Force | Out-Null
  # 🔴 IconUri 必须是纯本地路径：file:/// 和 ?v=2 查询串都会让图标加载器放弃
  New-ItemProperty -Path $key -Name 'IconUri' -Value $iconPath -PropertyType String -Force | Out-Null
  # 透明背景色 "0"，避免 Windows 10/11 通知中心给透明鲸鱼图标套一层不透明主题色底块
  New-ItemProperty -Path $key -Name 'IconBackgroundColor' -Value '0' -PropertyType String -Force | Out-Null

  # 3) 建/覆盖快捷方式（只动上面选定的那一个路径）
  # -Command exit：旧参数会留下一个隐藏的僵尸 powershell 进程（P2-1）。
  # Create() 总是覆盖选定的 lnk，所以已存在的本插件旧快捷方式也会被升级成新参数。
  $target = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
  $arguments = '-NoProfile -WindowStyle Hidden -Command exit'
  $res = [DshShortcut]::Create($lnk, $target, $arguments, $iconPath, $AUMID)
  if ($res -notlike 'OK*') { Stop-WithReason "创建快捷方式失败：$res" }

  # 4) 回读校验，写安装标记（旁路记录：卸载只删这里记录的路径）
  # Shell 属性可能有短暂缓存，回读失败时重试几次再判定，避免误报失败。
  $writtenOwner = $null
  for ($i = 0; $i -lt 5; $i++) {
    $writtenOwner = Get-LnkAumid($lnk)
    if ($writtenOwner -eq $AUMID) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($writtenOwner -ne $AUMID) { Stop-WithReason "快捷方式已写出但回读 AUMID=$writtenOwner，不等于 $AUMID（身份链未生效）" }

  if (-not (Test-Path -LiteralPath $markerDir)) { New-Item -ItemType Directory -Path $markerDir -Force | Out-Null }
  $marker = [ordered]@{
    aumid       = $AUMID
    displayName = $DISPLAY
    lnkPath     = $lnk
    createdBy   = 'dsh-notification/install-aumid.ps1'
    updatedAt   = (Get-Date).ToString('o')
  }
  [System.IO.File]::WriteAllText($markerFile, ($marker | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))

  $verify = Get-ItemProperty $key
  if ($conflictNote) { Write-Output "CONFLICT_NOTE=$conflictNote" }
  Write-Output "SHORTCUT=$res"
  Write-Output "AUMID_REGISTERED aumid=$AUMID display=$DISPLAY"
  Write-Output "TYPE_SOURCE=$typeSource"
  Write-Output "ICON_URI=$($verify.IconUri)"
  Write-Output "SHORTCUT_PATH=$lnk"
  Write-Output "MARKER_PATH=$markerFile"
  exit 0
} catch {
  [Console]::Error.WriteLine("失败：$($_.Exception.Message)")
  exit 1
}
