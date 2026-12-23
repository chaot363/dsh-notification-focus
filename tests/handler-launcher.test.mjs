// origin: lead/deepseek-v4.1-flash | 2026-11-26T23:05:00+08:00 | 按钮点击不再闪黑窗：协议经 wscript 隐藏启动
//
// 事故：协议 command 直接写 powershell.exe，Windows 每次点击都分配一个控制台，用户看到黑框闪一下。
// 修法：command 改指 wscript.exe + notify-action-hidden.vbs，由 GUI 宿主以窗口样式 0 启动 PowerShell。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const vbsPath = resolve(root, 'notify-action-hidden.vbs')
const vbs = readFileSync(vbsPath, 'utf8')
const install = readFileSync(resolve(root, 'install-notify-protocol.ps1'), 'utf8')
const uninstall = readFileSync(resolve(root, 'uninstall-notify-protocol.ps1'), 'utf8')
const handler = readFileSync(resolve(root, 'notify-action-handler.ps1'), 'utf8')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const PUBLISH_MANIFEST = resolve(root, 'package.publish.json')
// 公开仓里没有 package.publish.json（它只存在于源码仓），缺失时跳过与之相关的断言。
const publishPkg = existsSync(PUBLISH_MANIFEST) ? JSON.parse(readFileSync(PUBLISH_MANIFEST, 'utf8')) : null

test('the launcher exists, is ASCII and never evaluates the URL', () => {
  assert.ok(existsSync(vbsPath))
  assert.equal(readFileSync(vbsPath).filter(b => b > 127).length, 0, 'VBS must stay ASCII')
  const code = vbs.split('\n').filter(l => !l.trim().startsWith("'")).join('\n')
  // 只认真正的求值调用；"-ExecutionPolicy Bypass" 这类参数不是求值
  assert.ok(!/\b(Eval|Execute)\s*\(/i.test(code), 'URL is data only: no Eval/Execute')
  assert.ok(!/\.Exec\s*\(/i.test(code), 'URL is data only: no Shell.Exec')
  assert.ok(vbs.includes('Replace(url, """", "")'), 'quotes must be stripped before building the command')
  assert.ok(vbs.includes('System32\\WindowsPowerShell\\v1.0\\powershell.exe'), 'powershell.exe must be absolute (deadcorner P3-11)')
  assert.ok(!vbs.includes('cmd = "powershell.exe'), 'bare powershell.exe launch must be gone')
  assert.ok(vbs.includes(', 0, False'), 'must start hidden and not wait')
})

test('protocol command goes through wscript, not powershell', () => {
  assert.ok(install.includes("'\" //B //Nologo \"' + $launcher + '\" \"%1\"'"), 'install must register wscript')
  assert.ok(install.includes("Join-Path $systemRoot 'System32\\wscript.exe'"), 'wscript must be an absolute System32 path (deadcorner P3-11)')
  assert.ok(!install.includes("$commandLine = 'wscript.exe"), 'bare wscript.exe registration must be gone')
  assert.ok(!install.includes("'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"' + $handler"), 'no console host in the command')
  assert.ok(install.includes('notify-action-hidden.vbs'))
  // 仍然保留占用保护与标记位
  assert.ok(install.includes('DshNotifyManagedBy'))
  assert.ok(uninstall.includes('DshNotifyManagedBy'))
})

test('install-notify-protocol: VBScript 不可用时安全回退到直调 powershell.exe（零闪窗默认不变）', () => {
  assert.ok(install.includes('param([switch]$FallbackPowerShell)'), '必须支持显式 -FallbackPowerShell')
  assert.ok(install.includes("$powershellExe = Join-Path $systemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'"),
    '回退命令必须用绝对 powershell.exe 路径（裸名可被 cwd 劫持）')
  assert.ok(install.includes('-NoProfile -NonInteractive -WindowStyle Hidden -File'), '回退命令必须隐藏窗口')
  assert.ok(install.includes("Windows Script Host\\Settings"), '必须检测 WSH 被策略禁用')
  assert.ok(install.includes('vbscript.dll'), '必须检测 vbscript.dll')
  assert.ok(install.includes('WaitForExit(5000)'), '.vbs 可执行性探测必须限时')
  assert.ok(install.includes('DshNotifyManagedBy'), '回退路径也必须保留归属保护')
  assert.ok(install.includes('notify-action-hidden.vbs'), '默认主路径仍是隐藏 VBS')
})

const psExe = resolve(process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const handlerPath = resolve(root, 'notify-action-handler.ps1')
function runHandler(url, tempDir) {
  return spawnSync(psExe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', handlerPath, url], {
    timeout: 30000,
    env: { ...process.env, TEMP: tempDir, TMP: tempDir },
  })
}

test('handler: 重复参数键被拒绝（不写动作文件）', () => {
  const sandbox = mkdtempSync(join(tmpdir(), 'dshnotify-dup-'))
  try {
    const url = 'dshnotify://act?op=reject&t=' + 'b'.repeat(32) + '&k=dup-one&k=dup-two'
    const r = runHandler(url, sandbox)
    assert.equal(r.status, 0, 'handler must exit 0: ' + String(r.stderr))
    assert.equal(existsSync(join(sandbox, 'dsh-notify-action.json')), false, '重复键必须整体拒绝')
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})

test('handler: iid 白名单透传（合法写入 payload，非法拒绝）', () => {
  const sandbox = mkdtempSync(join(tmpdir(), 'dshnotify-iid-'))
  try {
    const ok = runHandler('dshnotify://act?op=reject&t=' + 'c'.repeat(32) + '&k=iid-ok&iid=inst-42', sandbox)
    assert.equal(ok.status, 0)
    const payload = JSON.parse(readFileSync(join(sandbox, 'dsh-notify-action.json'), 'utf8'))
    assert.equal(payload.iid, 'inst-42')
    rmSync(join(sandbox, 'dsh-notify-action.json'), { force: true })
    const bad = runHandler('dshnotify://act?op=reject&t=' + 'd'.repeat(32) + '&k=iid-bad&iid=bad%20id', sandbox)
    assert.equal(bad.status, 0)
    assert.equal(existsSync(join(sandbox, 'dsh-notify-action.json')), false, '非法 iid 必须拒绝')
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})

test('handler: 原子写与清理（File.Replace 优先、finally 清理、TEMP 校验）', () => {
  assert.ok(handler.includes('IsNullOrWhiteSpace($env:TEMP)'), 'TEMP 为空必须直接退出')
  assert.ok(handler.includes('[System.IO.File]::Replace'), '目标存在时必须优先原子替换')
  assert.ok(handler.includes('Move-Item -LiteralPath $TempFile -Destination $ActionFile -Force'), '保留 Move-Item 兜底')
  assert.ok(/\}\s*finally\s*\{/.test(handler), '临时文件清理必须在 finally 里')
  assert.ok(handler.includes('if ($written -and $op -eq \'open\')'), 'op=open 只能在参数校验通过且动作文件写出后触发')
})

test('the handler itself never opens a window', () => {
  // 注释里写着 "never Start-Process" 属于说明文字，要排除后再断言
  const code = handler.split('\n').filter(l => !l.trim().startsWith('#')).join('\n')
  // 唯一例外：op=open 时用固定字面量 dsh://open 激活 DSH 窗口（不是从 URL 拼命令，也不弹控制台）
  assert.ok(!/Start-Process\s+\$/.test(code))
  assert.ok(!/System\.Windows\.Forms/i.test(code))
  assert.ok(code.includes("Start-Process -FilePath 'dsh://open'"))
})

test('op=open 失败不静默：固定字面量不变，异常写一行动作日志', () => {
  const code = handler.split('\n').filter(l => !l.trim().startsWith('#')).join('\n')
  assert.ok(code.includes("Start-Process -FilePath 'dsh://open' -ErrorAction Stop"))
  assert.ok(!/Start-Process\s+\$/.test(code), 'open 只能启动固定字面量，不能从 URL 拼命令')
  assert.ok(code.includes("'dsh-notification-action-diag.log'"), 'op=open 失败必须留痕，不能静默吞错')
  assert.ok(/\$written\s*-and\s*\$op\s*-eq\s*'open'/.test(code), '只有动作文件写成功才尝试 open')
})

test('a hidden activation still delivers the action payload', () => {
  // 🔴 必须把 TEMP 指向沙箱目录（审计 C）：以前直接用真实 %TEMP%，会写进生产动作文件
  //    %TEMP%\dsh-notify-action.json，被常驻 Host 读到 → 生产日志出现 95 条假的
  //    "reject dropped: verdict=bad-token-shape"，还把真人的点击覆盖掉。
  const sandbox = mkdtempSync(join(tmpdir(), 'dshnotify-launcher-'))
  try {
    const url = 'dshnotify://act?op=reject&t=' + 'a'.repeat(32) + '&k=launcher-test'
    const r = spawnSync(resolve(process.env.WINDIR || 'C:\\Windows', 'System32', 'wscript.exe'),
      ['//B', '//Nologo', vbsPath, url], { timeout: 15000, env: { ...process.env, TEMP: sandbox, TMP: sandbox } })
    assert.equal(r.status, 0, 'wscript must exit cleanly: ' + String(r.stderr))
    const written = join(sandbox, 'dsh-notify-action.json')
    // VBS 用 Run(..., 0, False) 异步启动 PowerShell，wscript 立刻返回 → 必须轮询等文件落地
    for (let i = 0; i < 100 && !existsSync(written); i++) {
      const until = Date.now() + 100
      while (Date.now() < until) { /* busy wait 100ms */ }
    }
    assert.ok(existsSync(written), 'handler must write the action payload into TEMP')
    const payload = JSON.parse(readFileSync(written, 'utf8'))
    assert.equal(payload.op, 'reject')
    assert.equal(payload.key, 'launcher-test')
    assert.equal(String(payload.token).length, 32)
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})

test('handler and plugin agree on token shape (no half-written actions)', () => {
  // 评审：handler 曾放行 8-15 字符令牌，插件却要 16+，导致「写进去的一定被判非法」。
  // 现在两边都必须是 16..128：短令牌必须被 handler 直接丢弃、不落文件。
  const sandbox = mkdtempSync(join(tmpdir(), 'dshnotify-shape-'))
  try {
    const url = 'dshnotify://act?op=reject&t=abcdefgh1234&k=launcher-test' // 12 字符
    const r = spawnSync(resolve(process.env.WINDIR || 'C:\\Windows', 'System32', 'wscript.exe'),
      ['//B', '//Nologo', vbsPath, url], { timeout: 15000, env: { ...process.env, TEMP: sandbox, TMP: sandbox } })
    assert.equal(r.status, 0)
    assert.equal(existsSync(join(sandbox, 'dsh-notify-action.json')), false, 'short token must never reach the plugin')
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})

test('both manifests ship the launcher', () => {
  for (const manifest of [pkg, publishPkg].filter(Boolean)) {
    assert.ok(manifest.files.includes('notify-action-hidden.vbs'), 'missing vbs in ' + manifest.name)
  }
})
