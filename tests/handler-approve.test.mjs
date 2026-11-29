// origin: opencode-agent/hy4-flash-free | 2026-11-27T09:09:18+08:00 | 用受控 TEMP 目录实测 handler 的 approve/open/reject 动作文件写入

import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const handler = resolve(root, 'notify-action-handler.ps1')
const defaultPs = resolve(process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const psExe = existsSync(defaultPs) ? defaultPs : 'powershell.exe'

const sandbox = mkdtempSync(join(tmpdir(), 'dsh-approve-handler-'))
const actionFile = join(sandbox, 'dsh-notify-action.json')
const env = { ...process.env, TEMP: sandbox, TMP: sandbox }
const token = 'A'.repeat(32)

after(() => {
  try { rmSync(sandbox, { recursive: true, force: true }) } catch { }
})

/** Run the REAL PowerShell 5.1 handler with an isolated TEMP; no UI, no registry. */
function run(url) {
  try { unlinkSync(actionFile) } catch { }
  const r = spawnSync(psExe, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', handler, url,
  ], { env, encoding: 'utf8', timeout: 30000, windowsHide: true })
  assert.equal(r.status, 0, 'handler must exit 0: ' + String(r.stderr))
  assert.equal(readdirSync(sandbox).some((f) => f.includes('.tmp.')), false, 'no temp file left behind')
  if (!existsSync(actionFile)) return null
  return JSON.parse(readFileSync(actionFile, 'utf8'))
}

test('approve URL writes v=1 JSON with all five binding fields', () => {
  const p = run('dshnotify://act?op=approve&t=' + token
    + '&k=asked-1&c=call-7f3a&s=sess-9c1&n=Bash&h=0123456789abcdef')
  assert.ok(p)
  assert.equal(p.v, 1)
  assert.equal(p.op, 'approve')
  assert.equal(p.token, token)
  assert.equal(p.key, 'asked-1')
  assert.equal(p.callId, 'call-7f3a')
  assert.equal(p.sessionId, 'sess-9c1')
  assert.equal(p.toolName, 'Bash')
  assert.equal(p.argsHash, '0123456789abcdef')
  assert.equal(p.minutes, null)
  assert.ok(Number.isFinite(p.ts))
})

test('approve URL query values are percent-decoded before validation', () => {
  const p = run('dshnotify://act?op=approve&t=' + token
    + '&k=asked%3A1&c=call%2E7f3a&s=sess%3A9c1&n=Bash&h=0123456789abcdef')
  assert.ok(p)
  assert.equal(p.key, 'asked:1')
  assert.equal(p.callId, 'call.7f3a')
  assert.equal(p.sessionId, 'sess:9c1')
})

test('malformed approve URLs write no action file at all', () => {
  const base = 'dshnotify://act?op=approve&t=' + token + '&k=asked-1&c=call&s=sess&n=Bash&h=0123456789abcdef'
  const bad = [
    base.replace('&c=call', '&c=bad%20call'),
    base.replace('&s=sess', '&s=bad%20session'),
    base.replace('&n=Bash', '&n=bad%20tool'),
    base.replace('h=0123456789abcdef', 'h=xyz'),
    base.replace('&h=0123456789abcdef', ''),
    base.replace('k=asked-1', 'k=bad%20key'),
    base.replace('t=' + token, 't=short'),
    'dshnotify://act?op=unknown&t=' + token + '&k=asked-1',
  ]
  for (const url of bad) {
    assert.equal(run(url), null, 'must not write: ' + url)
  }
})

test('open URL writes key=sessionId and null approve fields', () => {
  const p = run('dshnotify://act?op=open&t=' + token + '&k=sess-9c1')
  assert.ok(p)
  assert.equal(p.v, 1)
  assert.equal(p.op, 'open')
  assert.equal(p.key, 'sess-9c1')
  assert.equal(p.token, token)
  assert.equal(p.callId, null)
  assert.equal(p.sessionId, null)
  assert.equal(p.toolName, null)
  assert.equal(p.argsHash, null)
  assert.equal(run('dshnotify://act?op=open&t=' + token + '&k=bad%20session'), null)
})

test('legacy reject URL still works with key=askedId', () => {
  const p = run('dshnotify://act?op=reject&t=' + token + '&k=asked-1')
  assert.ok(p)
  assert.equal(p.v, 1)
  assert.equal(p.op, 'reject')
  assert.equal(p.key, 'asked-1')
  assert.equal(p.callId, null)
  assert.equal(p.sessionId, null)
  assert.equal(p.toolName, null)
  assert.equal(p.argsHash, null)
})

test('handler source stays ASCII, no BOM, and never evaluates the URL', () => {
  const bytes = readFileSync(handler)
  assert.equal(bytes.filter((b) => b > 127).length, 0, 'handler must be ASCII-only')
  assert.equal(bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF, false, 'no BOM')
  const code = bytes.toString('utf8').split('\n').filter((l) => !l.trim().startsWith('#')).join('\n')
  assert.equal(/Invoke-Expression|System\.Windows\.Forms/i.test(code), false)
  // 唯一允许的 Start-Process 是固定字面量 dsh://open（聚焦窗口），URL 变量不可执行
  assert.equal(/Start-Process\s+\$/.test(code), false)
  assert.ok(code.includes("Start-Process -FilePath 'dsh://open'"))
  assert.ok(code.includes("Get-QueryValue $query 'c'"))
  assert.ok(code.includes("Get-QueryValue $query 'h'"))
})
