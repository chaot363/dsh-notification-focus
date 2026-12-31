# origin: lead/deepseek-v4.1-flash | 2026-11-29T16:20:00+08:00 | 一次性诊断：收集"历史有记录但屏幕不弹通知"所需的全部证据，输出一个 txt
#
# 用法（必须用 Windows PowerShell 5.1，不要用 PowerShell 7）：
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File <本文件>
# ⚠ 默认会**真发一条测试通知**（第 6 节，这是诊断的一部分，会真的弹一次窗）。
#   不想被打扰 / 不方便弹窗时加 -NoToast 跳过这一步：
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File <本文件> -NoToast
# 身份默认自动判定：先读插件安装标记，再看开始菜单里的 DSH 快捷方式，最后退回 DshNotification。
# 要检查别的身份可显式指定（与 notify-state.ps1 的 -Aumid 同一套语义；值里有空格，**必须加引号**，
# 否则会被拆成两个参数、只拿到 electron.app.DeepSeek）：
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File <本文件> -Aumid "electron.app.DeepSeek Harness"
#
# 它只读系统状态，唯一的写操作是：生成 %TEMP%\dsh-notify-diagnose.txt（可用 -OutFile 覆盖）。
# 不发网络请求、不读凭据、不改注册表（发测试通知只是调用系统 API，不写注册表）。

param([switch]$NoToast, [string]$Aumid = '', [string]$OutFile = '')

$ErrorActionPreference = 'Continue'
# $Aumid（大小写不敏感，即 $AUMID）来自 -Aumid 参数；为空时在第 3 节按
# 插件安装标记 / DSH 快捷方式 / 默认值 的顺序自动解析（0.5.6 起默认用 DSH 自带身份，
# 写死 DshNotification 会把正常用户误诊成"身份未注册"）。不要在这里重新赋值，否则会覆盖参数。
$AumidSource = ''
$script:Lines = New-Object System.Collections.ArrayList

# ---- 脱敏：报告是要复制去发帖的 -------------------------------------------
# 遮蔽用户名、主机名、用户目录前缀和日志里的 sessionId；路径本身仍可读。
$script:MaskUser = [Environment]::UserName
$script:MaskHost = [Environment]::MachineName
$script:MaskProfile = $env:USERPROFILE
function Mask-Text([string]$text) {
  $t = [string]$text
  try {
    # 自定义音频路径只保留 basename，剥离目录层级
    $t = [regex]::Replace($t, '(?:[A-Za-z]:[\\/]|/(?:Users|home|root|opt|var|tmp|mnt|Volumes)/)[^\s"''<>|*?]+[\\/]([^\\/\s"''<>|*?]+\.(?:wav|mp3|ogg|flac|m4a|aiff|wma))', '<AUDIO>/$1', 'IgnoreCase')
    # URL 脱敏：内嵌凭据、已知 Webhook 域名/路径、长不透明路径段整段替换；敏感查询串擦除
    $t = [regex]::Replace($t, 'https?://[^\s"''<>]+', [System.Text.RegularExpressions.MatchEvaluator]{
      param($m)
      $raw = $m.Value
      $um = [regex]::Match($raw, '^(https?://)([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$', 'IgnoreCase')
      if (-not $um.Success) { return $raw }
      $scheme = $um.Groups[1].Value
      $authority = $um.Groups[2].Value
      $pathPart = $um.Groups[3].Value
      $query = $um.Groups[4].Value
      $hash = $um.Groups[5].Value
      $hasCreds = $authority.Contains('@')
      $hostPort = if ($hasCreds) { $authority.Substring($authority.LastIndexOf('@') + 1) } else { $authority }
      $hostOnly = ($hostPort.ToLowerInvariant() -replace '^\[|\]$', '').Split(':')[0]
      $pathLower = $pathPart.ToLowerInvariant()
      $hasOpaque = $false
      foreach ($seg in ($pathPart.Split('/') | Where-Object { $_ })) {
        if ($seg.Length -ge 24 -and $seg -cmatch '^[A-Za-z0-9._~-]+$' -and $seg -cmatch '[A-Za-z]' -and $seg -cmatch '[0-9]') {
          $hasOpaque = $true
          break
        }
      }
      $webhookLike = $hasCreds -or $hasOpaque `
        -or ($hostOnly -eq 'hooks.slack.com') `
        -or ($hostOnly -eq 'ntfy.sh') -or $hostOnly.EndsWith('.ntfy.sh') -or ($hostOnly -match '(^|\.)ntfy\.') `
        -or (($hostOnly -match '(^|\.)discord(app)?\.com$') -and $pathLower.Contains('/api/webhooks')) `
        -or (($hostOnly -eq 'oapi.dingtalk.com') -and $pathLower.Contains('/robot/send')) `
        -or ((($hostOnly -eq 'open.feishu.cn') -or ($hostOnly -eq 'open.larksuite.com')) -and $pathLower.Contains('/open-apis/bot')) `
        -or (($hostOnly -eq 'qyapi.weixin.qq.com') -and $pathLower.Contains('/cgi-bin/webhook')) `
        -or ($hostOnly -eq 'api.day.app') -or ($hostOnly -eq 'api.telegram.org') `
        -or ($pathLower -match '/webhook(/|$)') -or ($pathLower -match '/hooks?/') -or ($pathLower -match '/services/')
      if ($webhookLike) { return '<WEBHOOK_URL>' }
      $sensitiveQuery = $false
      if ($query -and $query.Length -gt 1) {
        foreach ($pair in $query.Substring(1).Split('&')) {
          $qName = $pair.Split('=')[0].ToLowerInvariant()
          if ($qName -and $qName -match '(?:token|secret|key|sign|signature|password|passwd|pwd|auth|authorization|sig|webhook|bearer|credential|cookie)') {
            $sensitiveQuery = $true
            break
          }
        }
      }
      $queryOut = if ($query) { if ($sensitiveQuery) { '?<redacted>' } else { $query } } else { '' }
      return ($scheme + $authority + $pathPart + $queryOut + $hash)
    }, 'IgnoreCase')
    # JSON 引号敏感键值（webhookSecret / webhookUrl / authorization 等）
    $t = [regex]::Replace($t, '("(?i:webhookSecret|webhookUrl|webhookCustomHeaders|webhookCustomTemplate|authorization|proxy-authorization|cookie|set-cookie|api[_-]?key|access[_-]?key|access[_-]?token|client[_-]?secret|password|passwd|secret|token)"\s*:\s*)"(?:\\.|[^"\\])*"', '${1}"<redacted>"')
    # Authorization / Bearer / Basic 与常见 API Key / Token 前缀
    $t = [regex]::Replace($t, '\b((?:proxy-)?authorization\s*:\s*)(?:(?:bearer|basic|digest|token)\s+)?(?:"[^"]*"|''[^'']*''|[^\s,;]+)', '${1}<redacted>', 'IgnoreCase')
    $t = [regex]::Replace($t, '\b(Bearer)\s+[A-Za-z0-9._~+/=-]+', '$1 <redacted>', 'IgnoreCase')
    $t = [regex]::Replace($t, '\b(Basic)\s+[A-Za-z0-9._~+/=-]+', '$1 <redacted>', 'IgnoreCase')
    $t = [regex]::Replace($t, '\b(?:sk|ghp|gho|ghu|ghs|npm|github_pat|glpat|xox[abpre])[-_][A-Za-z0-9_-]{6,}', '<redacted>')
    $t = [regex]::Replace($t, '\bAIza[0-9A-Za-z_-]{20,}', '<redacted>')
    $t = [regex]::Replace($t, '\b(?:AKIA|ASIA)[0-9A-Z]{16}\b', '<redacted>')
    # 用户目录脱敏：任意盘符（扩展原 C:[\\/]Users[\\/] 规则）及 POSIX /Users、/home、/root
    if ($script:MaskProfile) { $t = [regex]::Replace($t, [regex]::Escape($script:MaskProfile), '<USERPROFILE>', 'IgnoreCase') }
    $t = [regex]::Replace($t, '[A-Za-z]:[\\/]Users[\\/][^\\/\s"'']+', '<USERPROFILE>', 'IgnoreCase')
    $t = [regex]::Replace($t, '[A-Za-z]:[\\/]Documents and Settings[\\/][^\\/\s"'']+', '<USERPROFILE>', 'IgnoreCase')
    $t = [regex]::Replace($t, '/Users/(?!Shared(?:/|\s|"|''|\)|$))[^/\\\s"''():,\r\n\t]+', '<USERPROFILE>')
    $t = [regex]::Replace($t, '/home/[^/\\\s"''():,\r\n\t]+', '<USERPROFILE>')
    $t = [regex]::Replace($t, '(?<![A-Za-z0-9_.-])/root(?=/|$|[\s"''(),:;])', '<USERPROFILE>')
    # 词边界 + 最短长度：用户名可能恰好是某个字段名的一部分（如 appEnabled 里的 "app"），
    # 无边界全局替换会把正常字段改花。长度 <3 的名字太容易误伤，宁可不遮。
    if ($script:MaskUser -and $script:MaskUser.Length -ge 3) {
      $t = [regex]::Replace($t, '(?<![A-Za-z0-9_])' + [regex]::Escape($script:MaskUser) + '(?![A-Za-z0-9_])', '<USER>', 'IgnoreCase')
    }
    if ($script:MaskHost) { $t = [regex]::Replace($t, [regex]::Escape($script:MaskHost), '<HOST>', 'IgnoreCase') }
    $t = [regex]::Replace($t, '(?i)session-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'session-<ID>')
    $t = [regex]::Replace($t, '(?i)(sessionId\s*[:=]\s*)[0-9A-Za-z_-]{8,}', '${1}<ID>')
  } catch { }
  return $t
}
function Say([string]$text) {
  $safe = Mask-Text $text
  [void]$script:Lines.Add($safe)
  Write-Host $safe
}
function Section([string]$title) { Say ''; Say ('===== ' + $title + ' =====') }
function KV([string]$k, $v) { Say (('{0,-22} {1}' -f ($k + ':'), [string]$v)) }

function Get-RegValue([string]$path, [string]$name) {
  try {
    if (-not (Test-Path $path)) { return '(键不存在)' }
    $item = Get-ItemProperty -Path $path -Name $name -ErrorAction Stop
    return $item.$name
  } catch { return '(未设置)' }
}

# 递归枚举 *.lnk，但不跟随目录联接/reparse point（桌面上的 junction 曾让扫描慢 7 秒），
# 并跳过 Startup（自启动项，不是注册应用）。与 resolve-identity.ps1 的 Get-LnkFiles 同一策略。
function Get-LnkFiles([string]$root) {
  $out = New-Object System.Collections.ArrayList
  if (-not (Test-Path -LiteralPath $root)) { return $out }
  $stack = New-Object System.Collections.Stack
  $stack.Push($root)
  while ($stack.Count -gt 0) {
    $cur = [string]$stack.Pop()
    try {
      foreach ($f in [System.IO.Directory]::EnumerateFiles($cur, '*.lnk')) { [void]$out.Add($f) }
    } catch { }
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

# 报告头：提醒用户发送前再检查一遍（自动脱敏不能保证覆盖所有敏感信息）。
Say '# 隐私提示：本报告会自动遮蔽用户名/主机名/用户目录/sessionId；发送前请再人工检查一遍。'

Section '1. 环境'
KV '采集时间' (Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')
KV 'PowerShell' ($PSVersionTable.PSVersion.ToString())
KV '进程位数' ([Environment]::Is64BitProcess)
try {
  $os = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
  KV '系统' ($os.Caption + ' / build ' + $os.BuildNumber)
} catch { KV '系统' ([Environment]::OSVersion.VersionString) }
KV '用户' ($env:USERNAME + ' @ ' + $env:COMPUTERNAME)
KV '临时目录' $env:TEMP
$dshProcs = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match 'deepseek|dsh' })
$dshProc = $dshProcs | Select-Object -First 1
$script:DshPaths = @()
foreach ($dp in $dshProcs) {
  try {
    $dpp = [string]$dp.Path
    if ($dpp -and ($script:DshPaths -notcontains $dpp)) { $script:DshPaths += $dpp }
  } catch { }
}
if ($dshProc) {
  KV 'DSH 进程' ($dshProc.ProcessName + '  ' + $dshProc.Path)
  try { KV 'DSH 文件版本' ($dshProc.MainModule.FileVersionInfo.FileVersion) } catch { KV 'DSH 文件版本' '(读不到)' }
  if ($script:DshPaths.Count -gt 0) { KV 'DSH 进程路径' ($script:DshPaths -join '; ') }
} else {
  KV 'DSH 进程' '(没在运行？请先启动 DSH 再跑本脚本，日志部分才有意义)'
}

Section '2. 插件安装位置与版本'
$found = @()
$profilesRoot = Join-Path $env:USERPROFILE '.dsh\profiles'
foreach ($profileDir in @(Get-ChildItem $profilesRoot -Directory -ErrorAction SilentlyContinue)) {
  $nm = Join-Path $profileDir.FullName 'node_modules'
  if (-not (Test-Path $nm)) { continue }
  $cands = @()
  $cands += @(Get-ChildItem $nm -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'notification' })
  $scoped = Join-Path $nm '@local'
  if (Test-Path $scoped) { $cands += @(Get-ChildItem $scoped -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'notification' }) }
  foreach ($c in $cands) {
    $pj = Join-Path $c.FullName 'package.json'
    if (-not (Test-Path $pj)) { continue }
    try {
      $j = Get-Content $pj -Raw -Encoding UTF8 | ConvertFrom-Json
      $link = ''
      try { $link = [string]((Get-Item $c.FullName).Target) } catch { }
      $found += [pscustomobject]@{ Name = $j.name; Version = $j.version; Path = $c.FullName; Link = $link }
    } catch { }
  }
}
if ($found.Count -eq 0) {
  Say '没有在 %USERPROFILE%\.dsh\profiles\*\node_modules 下找到任何名字带 notification 的包。'
  Say '→ 说明插件可能装在别处，或根本没装上（DSH 只从 profile 的 node_modules 加载）。'
} else {
  foreach ($f in $found) {
    KV '插件' ($f.Name + ' @ ' + $f.Version)
    Say ('                       ' + $f.Path + $(if ($f.Link) { '  (link -> ' + $f.Link + ')' } else { '' }))
  }
}

Section '3. 通知身份（AUMID）'
$startMenus = @(
  (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
  (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
)
$hits = @()
$execMatches = @()
$wshShortcut = $null
try { $wshShortcut = New-Object -ComObject WScript.Shell } catch { }
function Get-NormalTarget([string]$p) {
  $t = [string]$p
  if (-not $t) { return '' }
  $t = $t.Trim().Trim('"').Trim("'")
  $t = $t -replace '^\\\\\?\\', '' -replace '^\\\\\.\\', ''
  return $t.Replace('/', '\').TrimEnd('\').ToLowerInvariant()
}
$dshNormTargets = @()
foreach ($dp in @($script:DshPaths)) {
  $n = Get-NormalTarget $dp
  if ($n) { $dshNormTargets += $n }
}
try {
  $shell = New-Object -ComObject Shell.Application
  foreach ($dir in $startMenus) {
    if (-not (Test-Path $dir)) { continue }
    # 递归（2026-11-30 用户模拟复核 P1-6）：快捷方式可能在子目录里
    # （例如 Programs\DeepSeek Harness\），非递归扫描会把正常用户误报成"身份未注册"，
    # 再把人引去跑 install-aumid.ps1、多注册一个身份。notify-state.ps1 也是递归的。
    # Get-LnkFiles 安全遍历：不跟随 junction/reparse point。
    foreach ($f in (Get-LnkFiles $dir)) {
      try {
        $target = ''
        if ($wshShortcut) {
          try { $target = [string]$wshShortcut.CreateShortcut($f).TargetPath } catch { $target = '' }
        }
        $item = $shell.Namespace((Split-Path -Parent $f)).ParseName((Split-Path -Leaf $f))
        $id = $item.ExtendedProperty('System.AppUserModel.ID')
        if ($id) {
          $rec = [pscustomobject]@{ File = $f; AppId = $id; Target = $target }
          $hits += $rec
          $tn = Get-NormalTarget $target
          if ($tn -and ($dshNormTargets -contains $tn)) { $execMatches += $rec }
        }
      } catch { }
    }
  }
} catch { Say ('读快捷方式失败: ' + $_.Exception.Message) }

# 身份解析：-Aumid 优先；否则插件安装标记（最可信的"实际身份"）；再否则开始菜单里
# 目标指向正在运行的 DSH 进程的快捷方式；再否则 DSH 身份线索；全都没有才退回 DshNotification。
$markerAumid = ''
if (-not $AUMID) {
  $markerFile = Join-Path (Join-Path $env:LOCALAPPDATA 'dsh-notification') 'aumid-install.json'
  if (Test-Path -LiteralPath $markerFile) {
    try {
      $mk = Get-Content -LiteralPath $markerFile -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($mk.aumid) { $AUMID = [string]$mk.aumid; $markerAumid = $AUMID; $AumidSource = '插件安装标记 ' + $markerFile }
    } catch { }
  }
  if (-not $AUMID -and @($execMatches).Count -gt 0) {
    $pick = $execMatches | Where-Object { $_.AppId -and ($_.AppId -match 'dsh|deepseek') } | Select-Object -First 1
    if ($pick) {
      $AUMID = [string]$pick.AppId
      $AumidSource = '开始菜单快捷方式目标匹配运行中的 DSH 进程（' + $pick.File + '）'
    }
  }
  if (-not $AUMID) {
    foreach ($hint in @('electron.app.DeepSeek Harness', 'com.deepseek.dsh', 'ai.deepseek.dsh.desktop')) {
      $hit = $hits | Where-Object { $_.AppId -eq $hint } | Select-Object -First 1
      if ($hit) { $AUMID = [string]$hit.AppId; $AumidSource = '开始菜单里的 DSH 快捷方式（已知 host AUMID 线索）'; break }
    }
  }
  if (-not $AUMID) { $AUMID = 'DshNotification'; $AumidSource = '默认值（没找到插件标记或 DSH 快捷方式）' }
} else {
  $AumidSource = '-Aumid 参数'
}

# 显式身份模式 + 理由（#3/#4 诊断关键字段）：host = 使用 DSH 自带身份；own = 使用插件自己的 DshNotification。
$identityMode = 'own'
$identityRationale = ''
if ($AumidSource -eq '-Aumid 参数') {
  if ($AUMID -eq 'DshNotification') {
    $identityMode = 'own'
    $identityRationale = 'explicit -Aumid is the plugin own identity (DshNotification)'
  } else {
    $identityMode = 'host'
    $identityRationale = 'explicit -Aumid supplied on the command line: ' + $AUMID
  }
} elseif ($markerAumid) {
  if ($AUMID -eq 'DshNotification') {
    $identityMode = 'own'
    $identityRationale = 'plugin install marker exists (' + $markerFile + ') -> own identity DshNotification is installed/registered'
  } else {
    $identityMode = 'host'
    $identityRationale = 'plugin install marker specifies ' + $AUMID
  }
} elseif (@($execMatches).Count -gt 0) {
  $identityMode = 'host'
  $firstMatch = @($execMatches)[0]
  $identityRationale = 'Start Menu shortcut target matches running DSH process: ' + $firstMatch.File + ' -> ' + $firstMatch.Target + ' (AppUserModelID=' + $firstMatch.AppId + ')'
} elseif ($AumidSource -like '开始菜单里的 DSH 快捷方式*') {
  $identityMode = 'host'
  $identityRationale = 'known host AUMID hint found on a Start Menu shortcut (' + $AUMID + '); no running-process target match required'
} else {
  $identityMode = 'own'
  $identityRationale = 'no host shortcut target match / known host hint found; falling back to plugin own identity DshNotification'
}
Say ('要检查的 AUMID: ' + $AUMID + '（来源：' + $AumidSource + '）')
Say ('identityMode=' + $identityMode)
Say ('identityAumid=' + $AUMID)
Say ('identityRationale=' + $identityRationale)
if ($script:DshPaths.Count -gt 0) {
  Say ('正在运行的 DSH 进程路径: ' + ($script:DshPaths -join '; '))
} else {
  Say '正在运行的 DSH 进程路径: (无)'
}
Say ('开始菜单目标匹配运行中 DSH 进程的快捷方式: ' + @($execMatches).Count + ' 个')
foreach ($em in @($execMatches)) {
  Say ('  目标匹配: ' + $em.File + ' -> ' + $em.Target + '  [' + $em.AppId + ']')
}
Say ('开始菜单共找到 ' + @($hits).Count + ' 个带 AppUserModelID 的快捷方式（递归扫描）')

$match = $hits | Where-Object { $_.AppId -eq $AUMID }
if ($match) {
  foreach ($m in $match) { KV '匹配到快捷方式' ($m.File + '  ->  ' + $m.AppId) }
  Say '✔ 通知身份已注册。'
} else {
  KV '匹配到快捷方式' '无'
  Say ('✘ 开始菜单里没有任何快捷方式的 AppUserModelID 等于 ' + $AUMID + '。')
  Say '   这就是"通知被 Windows 静默丢弃"最常见的原因：没有身份 → 横幅不显示，而且不报错。'
  Say '   修法：运行插件目录下的 install-aumid.ps1，然后重新登录或在「设置 → 系统 → 通知」里确认出现了 DSH。'
  if ($hits.Count -gt 0) { Say '   （顺带列出开始菜单里其它带 AppUserModelID 的快捷方式，便于看名字冲突）'; foreach ($h in $hits) { Say ('     ' + $h.AppId + '  <-  ' + $h.File) } }
}

Section '4. Windows 通知开关（注册表）'
$push = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications'
$notif = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'
$app = $notif + '\' + $AUMID
KV '全局 ToastEnabled' (Get-RegValue $push 'ToastEnabled')
KV 'NOC_GLOBAL_SETTING_TOASTS_ENABLED' (Get-RegValue $notif 'NOC_GLOBAL_SETTING_TOASTS_ENABLED')
KV ($AUMID + '\Enabled') (Get-RegValue $app 'Enabled')
KV ($AUMID + '\ShowInActionCenter') (Get-RegValue $app 'ShowInActionCenter')
Say '（Enabled=0 表示这个应用被用户关掉了通知；ToastEnabled=0 表示全局关掉了）'
Say ''
Say 'Notifications\Settings 下与本插件相关的应用开关（Enabled=0 就是被关掉了）：'
foreach ($sub in (@($AUMID) + @(Get-ChildItem $notif -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match 'deepseek|dsh' } | Select-Object -ExpandProperty PSChildName)) | Select-Object -Unique) {
  $sp = $notif + '\' + $sub
  if (Test-Path $sp) { KV ('  ' + $sub) ((Get-RegValue $sp 'Enabled') | ForEach-Object { 'Enabled=' + $_ }) } else { KV ('  ' + $sub) '(没有这个键 = 用系统默认，通常等于开着)' }
}
try {
  $k = Get-Item $notif -ErrorAction Stop
  foreach ($n in ($k.GetValueNames() | Sort-Object)) {
    $v = $k.GetValue($n)
    if ($n -match 'Enabled|Toast|NOC' -or $n -eq '') { Say ('  ' + $(if ($n) { $n } else { '(默认值)' }) + ' = ' + $v) }
  }
} catch { Say '  (读不到)' }

Section '5. Windows 自己的判断：ToastNotifier.Setting'
Say '这个值由系统给出，比翻设置页准：Enabled / DisabledForApplication / DisabledForUser / DisabledByGroupPolicy / DisabledByManifest'
$notifier = $null
try {
  [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
  [void][Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]
  [void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType = WindowsRuntime]
  $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($AUMID)
  KV 'Setting' ($notifier.Setting.ToString())
  if ($notifier.Setting.ToString() -ne 'Enabled') {
    Say '✘ 系统明确说：这个 AUMID 现在不许弹通知。上面的值就是原因类别。'
  }
} catch {
  KV 'Setting' ('读取失败: ' + $_.Exception.Message)
  Say 'WinRT 接口不可用通常是"用了 PowerShell 7 跑本脚本"或系统组件异常；请用 powershell.exe(5.1) 重跑。'
}

Section '6. 真发一条测试通知'
if ($NoToast) {
  Say '（-NoToast 指定，跳过）'
} elseif ($null -eq $notifier) {
  Say '（拿不到 notifier，跳过）'
} else {
  try {
    $title = 'DSH 诊断测试'
    $body = '如果你看到这条，说明通知身份和系统开关都正常。'
    $xmlText = @"
<toast><visual><binding template="ToastGeneric">
<text>$title</text><text>$body</text>
</binding></visual>
<audio src="ms-winsoundevent:Notification.IM" /></toast>
"@
    $doc = New-Object Windows.Data.Xml.Dom.XmlDocument
    $doc.LoadXml($xmlText)
    $toast = New-Object Windows.UI.Notifications.ToastNotification -ArgumentList $doc
    $notifier.Show($toast)
    Say '✔ Show() 调用没有抛异常（注意：Windows 可能在调用之后仍然把通知丢掉，所以"没抛异常"不等于"你看到了"）'
    Start-Sleep -Seconds 3
    Say '→ 现在做两件事（这一步能把问题劈成两半）：'
    Say '   ① 看屏幕右下角有没有出现「DSH 诊断测试」；'
    Say '   ② 按 Win+A 打开通知中心，看这条在不在里面。'
    Say ''
    Say '   在通知中心、但屏幕没弹 → Windows 把横幅压掉了：开了勿扰 / 正在跑全屏游戏（Windows 会自动进勿扰）/ 通知总开关被关。插件是发出去了的。'
    Say '   通知中心里也没有         → 通知根本没被系统接受：AUMID 没注册（没跑 install-aumid.ps1）/ 被安全软件拦了 powershell / 通知总开关关着。'
  } catch {
    Say ('✘ Show() 抛异常: ' + $_.Exception.Message)
  }
}

Section '7. 插件的诊断日志（投递/动作两份常开，host-diag 需开环境变量）'
$logs = @(
  (Join-Path $env:TEMP 'dsh-notification-delivery.log'),
  (Join-Path $env:TEMP 'dsh-notification-audit.log'),
  (Join-Path $env:TEMP 'dsh-notification-action-diag.log'),
  (Join-Path $env:TEMP 'dsh-notification-render-error.log'),
  (Join-Path $env:TEMP 'dsh-notification-host-diag.log'),
  (Join-Path $env:TEMP 'dsh-notification-idle-diag.log')
)
foreach ($log in $logs) {
  if (Test-Path $log) {
    KV '日志' $log
    $tail = Get-Content $log -Tail 25 -Encoding UTF8 -ErrorAction SilentlyContinue
    foreach ($l in $tail) { Say ('  ' + $l) }
  } else {
    KV '日志' ($log + '  (不存在)')
  }
}
Say '（投递日志 delivery 与动作日志 action-diag 是常开的，最有价值；host-diag 要先把环境变量 DSH_NOTIFICATION_DIAG 设为 1 再完全重启 DSH。日志超过 1MB 会自动轮转留一份 .old）'

Section '8. 残留的 toast 脚本'
$left = Get-ChildItem $env:TEMP -Filter 'dsh-notification-toast-*.ps1' -ErrorAction SilentlyContinue
KV '残留脚本数' ($left | Measure-Object).Count
$left | Select-Object -First 5 | ForEach-Object { Say ('  ' + $_.Name + '  ' + $_.LastWriteTime) }

Section '9. 最近一条通知的落点'
$stateDir = if (-not [string]::IsNullOrWhiteSpace($env:DSH_NOTIFICATION_STATE_DIR)) { $env:DSH_NOTIFICATION_STATE_DIR } else { Join-Path $env:LOCALAPPDATA 'dsh-notification' }
$historyFile = Join-Path $stateDir 'history.json'
if (Test-Path $historyFile) {
  KV '历史文件' $historyFile
  try {
    $h = Get-Content $historyFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $items = if ($h.PSObject.Properties.Name -contains 'entries') { $h.entries } elseif ($h.PSObject.Properties.Name -contains 'items') { $h.items } else { $h }
    Say ('  条数: ' + @($items).Count)
    # 只打时间与类型、不打标题：诊断输出是要复制去发帖的，会话标题可能含敏感信息（与插件自有诊断报告同一口径）
    @($items) | Select-Object -First 3 | ForEach-Object { Say ('  ' + $_.ts + '  ' + $_.kind) }
  } catch { Say ('  解析失败: ' + $_.Exception.Message) }
} else {
  KV '历史文件' ($historyFile + '  (不存在)')
}

Say ''
Say '===== 采集完成 ====='

# 默认写 %TEMP%：插件目录在 DSH 安装目录里，升级/安装后可能是只读的。-OutFile 可覆盖。
$outFile = if ($OutFile) { $OutFile } else { Join-Path $env:TEMP 'dsh-notify-diagnose.txt' }
try {
  $script:Lines | Set-Content -Path $outFile -Encoding UTF8
  Write-Host ''
  Write-Host ('报告已保存到：' + $outFile) -ForegroundColor Green
  Write-Host '把这个 txt 文件发回给我即可。'
} catch {
  Write-Host ('保存报告失败: ' + $_.Exception.Message) -ForegroundColor Red
  Write-Host '请把上面窗口里的内容截图发回来。'
}
