// origin: lead/deepseek-v4.1-flash | 2026-11-29T23:5x | 脚本编码护栏：含非 ASCII 的 .ps1 必须有 BOM，纯 ASCII 的必须没有
//
// 为什么（本机红线 + 刚刚踩过）：
//   PowerShell 5.1 读**无 BOM** 的 .ps1 时按系统 ANSI（中文机器 = GBK）解码。UTF-8 的中文注释
//   被当成 GBK 后可能吞掉下一行、破坏字符串边界，症状是"脚本还能跑，但某些赋值静默失效"
//   （实测：一个临时探针里的中文注释让下一行的 $env:LIB 赋值被吞掉，LIB 变成空）。
//   反过来，纯 ASCII 脚本加 BOM 又会让某些工具/比对失真。本文件把这两条都固化成测试。
//
//   2026-11-29 真实事故：edit 工具改写 install-aumid.ps1 后 BOM 丢失 → 中文注释变乱码风险。
//   这条测试就是防止它再悄悄发生。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const scripts = readdirSync(root).filter((f) => f.toLowerCase().endsWith('.ps1'))
const BOM = [0xEF, 0xBB, 0xBF]

function readScript(name) {
  const buf = readFileSync(join(root, name))
  const hasBom = buf.length >= 3 && buf[0] === BOM[0] && buf[1] === BOM[1] && buf[2] === BOM[2]
  const text = buf.slice(hasBom ? 3 : 0).toString('utf8')
  return { buf, hasBom, text, nonAscii: /[^\x00-\x7F]/.test(text) }
}

test('scripts-encoding: 至少扫到了预期的脚本数量（防止目录写错导致空跑）', () => {
  assert.ok(scripts.length >= 10, '只扫到 ' + scripts.length + ' 个 .ps1，路径可能不对')
})

test('scripts-encoding: 含非 ASCII 的 .ps1 必须是 UTF-8 with BOM', () => {
  const bad = []
  for (const name of scripts) {
    const s = readScript(name)
    if (s.nonAscii && !s.hasBom) bad.push(name)
  }
  assert.deepEqual(bad, [], '这些脚本含中文却没有 BOM，PS 5.1 会按 GBK 解码: ' + bad.join(', '))
})

test('scripts-encoding: 纯 ASCII 的 .ps1 不要 BOM', () => {
  const bad = []
  for (const name of scripts) {
    const s = readScript(name)
    if (!s.nonAscii && s.hasBom) bad.push(name)
  }
  assert.deepEqual(bad, [], '纯 ASCII 脚本不该带 BOM: ' + bad.join(', '))
})

test('scripts-encoding: 探针脚本必须纯 ASCII（历史回归：加中文注释导致进程枚举返回 0）', () => {
  for (const name of ['notify-state.ps1', 'resolve-identity.ps1', 'dnd-state.ps1']) {
    const s = readScript(name)
    assert.equal(s.nonAscii, false, name + ' 必须保持纯 ASCII')
  }
})

test('install-aumid.ps1: 优先加载预编译 DLL，取不到才现场编译', () => {
  const s = readScript('install-aumid.ps1')
  assert.ok(s.text.includes('ShortcutAumid.dll'), '必须尝试加载预编译 DLL')
  assert.ok(s.text.includes('Add-Type -Path'), '必须用 Add-Type -Path 而不是编译')
  const iDll = s.text.indexOf('Add-Type -Path')
  const iCompile = s.text.indexOf('Add-Type -TypeDefinition')
  assert.ok(iDll >= 0 && iCompile > iDll, 'DLL 路径必须在现场编译之前')
})

test('预编译产物随包存在且非空', () => {
  const dll = join(root, 'assets', 'ShortcutAumid.dll')
  assert.ok(existsSync(dll), '缺少 assets/ShortcutAumid.dll（用 node tools/build-aumid-dll.mjs 生成）')
  assert.ok(statSync(dll).size > 1024, 'DLL 太小，可能是空文件')
  assert.ok(existsSync(join(root, 'assets', 'ShortcutAumid.cs')), '缺少源码，无法复现构建')
})

test('toast 脚本不再现场编译 C#（用户机器上的历史失败根因）', () => {
  const src = readFileSync(join(root, 'toast-script.js'), 'utf8')
  const start = src.indexOf('const TOAST_SCRIPT = `')
  const end = src.indexOf('const TOAST_SCRIPT_BASIC')
  assert.ok(start > 0 && end > start, '找不到 TOAST_SCRIPT 定义')
  const toast = src.slice(start, end)
  assert.ok(!toast.includes('Add-Type -TypeDefinition'), 'toast 脚本不许再现场编译')
  assert.ok(toast.includes('$env:DSH_TOAST_AUMID'), 'AUMID 必须由 Host 注入')
})

// ── 2026-11-30 用户模拟复核 P1-6：diagnose.ps1 与"零配置身份"设计对齐 ──────────
test('diagnose.ps1：-Aumid 自动解析身份、递归扫描、历史字段 ts、默认真发需 -NoToast', () => {
  const s = readScript('diagnose.ps1')
  assert.ok(s.hasBom, 'diagnose.ps1 含中文，必须 UTF-8 with BOM')
  assert.ok(s.text.includes('param([switch]$NoToast, [string]$Aumid'), '必须支持 -NoToast 与 -Aumid')
  // 递归扫描必须走防 junction 的安全遍历（Get-ChildItem -Recurse 会跟进目录联接，实测慢 7 秒）
  assert.ok(s.text.includes('function Get-LnkFiles'), '开始菜单扫描必须递归（子目录里的快捷方式也要找到）')
  assert.ok(s.text.includes('EnumerateDirectories'), '安全遍历用 .NET 枚举目录')
  assert.ok(s.text.includes('ReparsePoint'), '递归扫描不得跟随 junction/reparse point')
  assert.ok(s.text.includes('aumid-install.json'), '默认应先读插件安装标记里的实际身份')
  assert.ok(s.text.includes('$_.ts'), '历史条目的时间字段是 ts（旧代码读 at → 时间列空白）')
  assert.ok(!/\$_\s*\.at\b/.test(s.text), '不许再读不存在的 at 字段')
  assert.ok(s.text.includes('-NoToast'), '文件头要写明默认会真发测试通知、-NoToast 可跳过')
  assert.ok(s.text.includes('electron.app.DeepSeek Harness'), '宿主身份要作为自动解析的候选')
  // 2026-11-30 复核 V9：示例值含空格，必须加引号，否则实测被拆成两个参数、只剩 electron.app.DeepSeek
  assert.ok(s.text.includes('-Aumid "electron.app.DeepSeek Harness"'), '-Aumid 示例必须带引号')
})

test('diagnose.ps1：默认写 %TEMP%、可 -OutFile 覆盖、导出脱敏', () => {
  const s = readScript('diagnose.ps1')
  assert.ok(s.text.includes('[string]$OutFile'), '必须支持 -OutFile')
  assert.ok(s.text.includes("Join-Path $env:TEMP 'dsh-notify-diagnose.txt'"), '默认输出必须是 %TEMP%\\dsh-notify-diagnose.txt（插件目录可能只读）')
  assert.ok(!s.text.includes("$outDir = if ($PSScriptRoot)"), '不许再默认写向 $PSScriptRoot')
  assert.ok(s.text.includes('function Mask-Text'), '必须脱敏用户名/主机名/用户目录/sessionId')
  assert.ok(s.text.includes('<USERPROFILE>') && s.text.includes('<HOST>'), '脱敏占位符要齐全')
  assert.ok(s.text.includes('隐私提示'), '报告头必须有敏感信息检查提示')
  assert.ok(s.text.includes("Say ('  解析失败: ' + $_.Exception.Message)"), '字符串拼接必须加括号（L251 笔误）')
  assert.ok(!s.text.includes("[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument"), '程序集名笔误必须修掉')
  assert.ok(s.text.includes('[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType = WindowsRuntime]'))
})

test('diagnose.ps1：用户路径脱敏同时兼容正斜杠与反斜杠', () => {
  const s = readScript('diagnose.ps1')
  assert.ok(s.hasBom, 'diagnose.ps1 含中文，必须 UTF-8 with BOM')
  assert.ok(s.text.includes('C:[\\\\/]Users[\\\\/]'), '正则必须写成 C:[\\\\/]Users[\\\\/] 才能同时命中 C:\\Users 与 C:/Users')
  assert.ok(s.text.includes("[^\\\\/\\s\"'']"), '用户名段也必须同时排除正/反斜杠')
})

test('uninstall-aumid.ps1：卸载时清理稳定图标，不留下孤立 icon.ico', () => {
  const s = readScript('uninstall-aumid.ps1')
  assert.ok(s.hasBom, 'uninstall-aumid.ps1 含中文，必须 UTF-8 with BOM')
  assert.ok(s.text.includes("Join-Path $markerDir 'icon.ico'"), '必须定位 %LOCALAPPDATA%\\dsh-notification\\icon.ico')
  assert.ok(s.text.includes('Remove-Item -LiteralPath $stableIcon'), '图标必须用 -LiteralPath 删除')
  const iIcon = s.text.indexOf('Remove-Item -LiteralPath $stableIcon')
  const iMarker = s.text.indexOf('Remove-Item -LiteralPath $markerFile')
  assert.ok(iIcon > 0 && iMarker > iIcon, '先清图标再删标记：图标删除失败时标记还在，下次还能重试')
})
