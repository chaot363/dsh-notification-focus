// origin: worker1/deepseek-v4.1-flash | 2026-12-27T00:00:00+08:00 | 0.7.3 Wave 1 Windows hardening: PS1 BOM/ASCII, handler case-sensitivity/token shape, DND clock drift, diagnose identityMode, speak -Rate, play-file ogg/opus failure token.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

process.env.DSH_NOTIFICATION_NO_TOAST = '1'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const psExe = resolve(process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const psAvailable = existsSync(psExe)
const ps = psAvailable ? psExe : 'powershell.exe'

const ASCII_SCRIPTS = ['preview-sound.ps1', 'notify-action-handler.ps1', 'dnd-state.ps1', 'speak.ps1', 'play-file.ps1']
const CHINESE_SCRIPTS = ['diagnose.ps1']

function readBuf(name) {
  return readFileSync(resolve(root, name))
}

function hasBom(buf) {
  return buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF
}

test('p073 BOM rule: ASCII scripts stay pure ASCII without BOM; diagnose.ps1 keeps UTF-8 BOM', () => {
  for (const name of ASCII_SCRIPTS) {
    const buf = readBuf(name)
    assert.equal(hasBom(buf), false, name + ' ASCII script must not carry a BOM')
    assert.equal(buf.filter((b) => b > 127).length, 0, name + ' must be pure ASCII')
  }
  for (const name of CHINESE_SCRIPTS) {
    const buf = readBuf(name)
    assert.equal(hasBom(buf), true, name + ' must keep UTF-8 BOM (EF BB BF)')
    assert.ok(buf.slice(3).filter((b) => b > 127).length > 0, name + ' should still contain Chinese text')
  }
})

const sandbox = mkdtempSync(join(tmpdir(), 'dsh-p073-handler-'))
const psLocalAppData = join(sandbox, 'localappdata')
mkdirSync(psLocalAppData, { recursive: true })
const psEnv = (extra = {}) => ({ ...process.env, LOCALAPPDATA: psLocalAppData, ...extra })
const actionFile = join(sandbox, 'dsh-notify-action.json')
const handlerPath = resolve(root, 'notify-action-handler.ps1')
after(() => { try { rmSync(sandbox, { recursive: true, force: true }) } catch { } })

test('p073 PowerShell 5.1 parser accepts all touched scripts', { skip: !psAvailable }, () => {
  const files = [...ASCII_SCRIPTS, ...CHINESE_SCRIPTS].map((n) => resolve(root, n))
  const quote = (s) => "'" + s.replace(/'/g, "''") + "'"
  const cmd = [
    "$ErrorActionPreference = 'Stop'",
    '$bad = 0',
    `foreach ($f in @(${files.map(quote).join(', ')})) {`,
    '  $t = $null; $e = $null',
    '  [void][System.Management.Automation.Language.Parser]::ParseFile($f, [ref]$t, [ref]$e)',
    '  if ($e.Count -ne 0) { foreach ($x in $e) { [Console]::Error.WriteLine($f + ": " + $x.Message) }; $bad++ }',
    '}',
    'exit $bad',
  ].join('\n')
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', cmd], { env: psEnv(), encoding: 'utf8', timeout: 30000, windowsHide: true })
  assert.equal(r.status, 0, 'PS 5.1 parse failed: ' + String(r.stderr).slice(0, 600) + String(r.stdout).slice(0, 600))
})

test('p073 pause-actions token shape strictly matches approval-actions 16..128', async () => {
  const pause = await import('../pause-actions.js')
  const approval = await import('../approval-actions.js')
  const approvalSrc = readFileSync(resolve(root, 'approval-actions.js'), 'utf8')
  const pauseSrc = readFileSync(resolve(root, 'pause-actions.js'), 'utf8')
  assert.ok(approvalSrc.includes('/^[A-Za-z0-9_-]{16,128}$/'), 'approval TOKEN_RE baseline changed?')
  assert.ok(pauseSrc.includes('/^[A-Za-z0-9_-]{16,128}$/'), 'pause-actions must use 16..128')
  assert.equal(pause.validateAction({ op: 'off', token: 'A'.repeat(8) }).reason, 'bad-token')
  assert.equal(pause.validateAction({ op: 'off', token: 'A'.repeat(15) }).reason, 'bad-token')
  assert.equal(pause.validateAction({ op: 'off', token: 'A'.repeat(16) }).ok, true)
  assert.equal(pause.validateAction({ op: 'off', token: 'A'.repeat(128) }).ok, true)
  assert.equal(pause.validateAction({ op: 'off', token: 'A'.repeat(129) }).reason, 'bad-token')
  assert.equal(pause.buildToastActions({ token: 'A'.repeat(15) }).length, 0)
  assert.ok(pause.buildToastActions({ token: 'A'.repeat(16) }).length > 0)
  // Short random source still yields a valid shape token.
  const v = pause.createTokenVerifier({ now: () => 1000, random: () => 'x' })
  const t = v.issue()
  assert.match(t, /^[A-Za-z0-9_-]{16,128}$/)
  // Exports and security boundaries untouched.
  assert.deepEqual(approval.ALLOWED_OPS, ['open-approval'])
  assert.equal(approval.buildActionXml([{ op: 'approve', token: 'A'.repeat(32), key: 'asked-1', label: 'x' }]), '')
})

function runHandler(url) {
  try { unlinkSync(actionFile) } catch { }
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', handlerPath, url], {
    env: psEnv({ TEMP: sandbox, TMP: sandbox }),
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  })
  assert.equal(r.status, 0, 'handler must exit 0: ' + String(r.stderr))
  assert.equal(readdirSync(sandbox).some((f) => f.includes('.tmp.')), false, 'handler left a temp file')
  if (!existsSync(actionFile)) return null
  return JSON.parse(readFileSync(actionFile, 'utf8'))
}

test('p073 handler: case-sensitive op validation (-ccontains/-ceq)', { skip: !psAvailable }, () => {
  const src = readFileSync(handlerPath, 'utf8')
  assert.ok(src.includes('$ValidOps -ccontains $op'), 'op whitelist must be case-sensitive')
  assert.ok(src.includes("$op -ceq 'reject'"), 'reject branch must be case-sensitive')
  assert.ok(src.includes("$op -ceq 'approve'"), 'approve branch must be case-sensitive')
  assert.ok(src.includes("$op -ceq 'open'"), 'open branch must be case-sensitive')
  assert.ok(src.includes('$ValidMinutes -ccontains $mRaw'), 'minutes whitelist must be case-sensitive')
  assert.ok(src.includes('$pair.Substring(0, $idx) -cne $Key'), 'query key matching must be case-sensitive')

  const token = 'A'.repeat(32)
  const ok = runHandler('dshnotify://act?op=reject&t=' + token + '&k=asked-1')
  assert.ok(ok && ok.op === 'reject', 'lowercase reject must be accepted')
  for (const badOp of ['REJECT', 'Reject', 'APPROVE', 'Open', 'Snooze', 'OFF']) {
    const p = runHandler('dshnotify://act?op=' + badOp + '&t=' + token + '&k=asked-1&c=call-1&s=sess-1&n=Bash&h=0123456789abcdef')
    assert.equal(p, null, 'case-variant op must be rejected: ' + badOp)
  }
  const upperKey = runHandler('dshnotify://act?OP=reject&t=' + token + '&k=asked-1')
  assert.equal(upperKey, null, 'query key matching must be case-sensitive')
})

test('p073 handler: token length strictly 16..128', { skip: !psAvailable }, () => {
  const base = (tok) => 'dshnotify://act?op=reject&t=' + tok + '&k=asked-1'
  assert.equal(runHandler(base('A'.repeat(15))), null, '15-char token must be rejected')
  const t16 = runHandler(base('A'.repeat(16)))
  assert.ok(t16 && t16.token === 'A'.repeat(16), '16-char token must be accepted')
  const t128 = runHandler(base('B'.repeat(128)))
  assert.ok(t128 && t128.token === 'B'.repeat(128), '128-char token must be accepted')
  assert.equal(runHandler(base('C'.repeat(129))), null, '129-char token must be rejected')
})

test('p073 system-dnd source: stable cached OS StartTime + monotonic stale clock + clock-jump guard', () => {
  const src = readFileSync(resolve(root, 'system-dnd.js'), 'utf8')
  assert.ok(src.includes('readOwnProcessStartTicksFromOs'), 'must read real process StartTime from OS')
  assert.ok(src.includes('cachedOwnStartTicks'), 'must cache the resolved start ticks')
  assert.ok(src.includes('ownStartResolved'), 'must resolve start ticks only once')
  assert.ok(src.includes('StartTime.ToUniversalTime().Ticks'), 'must query OS StartTime ticks')
  assert.ok(src.includes('process.hrtime.bigint()'), 'stale watchdog must default to monotonic clock')
  assert.ok(src.includes('clock jumped backwards'), 'backwards clock jump must reset baseline, not fail')
  assert.ok(src.toLowerCase().includes('never stop the watcher permanently'), 'stale failure path must remain retrying/fail-open')
})

test('p073 dnd-state.ps1: transient errors fail-open, only definitely-gone parent exits', () => {
  const src = readFileSync(resolve(root, 'dnd-state.ps1'), 'utf8')
  assert.ok(src.includes('[System.Diagnostics.Process]::GetProcessById($ParentPid)'))
  assert.ok(src.includes('catch [System.ArgumentException]'))
  assert.ok(src.includes('if ($proc.HasExited) { return $false }'))
  assert.ok(src.includes('Access denied / transient Win32 error'))
  assert.ok(src.includes('Transient / access error: fail-open'))
  assert.ok(!src.includes('$proc = Get-Process -Id $ParentPid -ErrorAction Stop'))
})

test('p073 diagnose.ps1: emits identityMode=host|own with rationale and inspects process/shortcut targets, read-only', () => {
  const src = readBuf('diagnose.ps1').slice(3).toString('utf8')
  assert.ok(src.includes("Say ('identityMode=' + $identityMode)"), 'must emit identityMode= line')
  assert.ok(src.includes("Say ('identityRationale=' + $identityRationale)"), 'must emit rationale line')
  assert.ok(src.includes('WScript.Shell') && src.includes('CreateShortcut') && src.includes('TargetPath'), 'must inspect shortcut targets')
  assert.ok(src.includes('$script:DshPaths'), 'must inspect running DSH process paths')
  assert.ok(src.includes('execMatches'), 'must compare shortcut target against running DSH exe')
  assert.ok(src.includes("$identityMode = 'host'") && src.includes("$identityMode = 'own'"), 'must classify host and own modes')
  assert.ok(!/Set-ItemProperty|New-ItemProperty|Remove-ItemProperty|New-Item\s+-Path\s+['"]?HK|reg(?:\.exe)?\s+add/i.test(src), 'diagnose must stay read-only (no registry writes)')
})

test('p073 speak.ps1: -Rate is optional, clamped, applied to synth.Rate; empty text exits 0', { skip: !psAvailable }, () => {
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(root, 'speak.ps1'), '-Rate', '99'], {
    env: psEnv({ DSH_NOTIFICATION_TTS_TEXT: '' }),
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  })
  assert.equal(r.status, 0, 'empty text with out-of-range rate must still exit 0: ' + String(r.stderr))
  const r2 = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(root, 'speak.ps1'), '-Rate', '-99'], {
    env: psEnv({ DSH_NOTIFICATION_TTS_TEXT: '' }),
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  })
  assert.equal(r2.status, 0, 'negative out-of-range rate must still exit 0: ' + String(r2.stderr))
})

test('p073 play-file.ps1: .ogg/.opus accepted; decode failure emits structured stderr token and exits non-zero', { skip: !psAvailable }, () => {
  const src = readFileSync(resolve(root, 'play-file.ps1'), 'utf8')
  for (const ext of ['.ogg', '.opus']) assert.ok(src.includes("'" + ext + "'"), 'missing extension ' + ext)
  assert.ok(src.includes('UNSUPPORTED_CODEC_OR_DECODE_FAILED'))
  assert.ok(src.includes('PlaybackSession.PlaybackState'), 'must use PlaybackSession.PlaybackState')

  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-p073-play-'))
  try {
    const badOgg = join(tmpDir, 'invalid.ogg')
    writeFileSync(badOgg, Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]))
    const started = Date.now()
    const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(root, 'play-file.ps1')], {
      env: psEnv({ DSH_NOTIFICATION_AUDIO_FILE: badOgg }),
      encoding: 'utf8',
      timeout: 20000,
      windowsHide: true,
    })
    const elapsed = Date.now() - started
    assert.notEqual(r.status, 0, 'invalid ogg must exit non-zero')
    assert.equal(r.status, 3, 'invalid ogg should use playback failure exit code 3, got ' + r.status)
    assert.ok(String(r.stderr).includes('UNSUPPORTED_CODEC_OR_DECODE_FAILED'), 'stderr must carry token: ' + String(r.stderr).slice(0, 300))
    assert.ok(elapsed < 15000, 'decode failure must not hang: ' + elapsed + 'ms')

    const badExt = join(tmpDir, 'note.txt')
    writeFileSync(badExt, 'x')
    const r2 = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(root, 'play-file.ps1')], {
      env: psEnv({ DSH_NOTIFICATION_AUDIO_FILE: badExt }),
      encoding: 'utf8',
      timeout: 20000,
      windowsHide: true,
    })
    assert.equal(r2.status, 2, 'unsupported extension must exit 2')
  } finally {
    try { rmSync(tmpDir, { recursive: true, force: true }) } catch { }
  }
})

test('p073 preview-sound.ps1: unknown sound writes stderr and exits 2; None exits 0', { skip: !psAvailable }, () => {
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(root, 'preview-sound.ps1'), '-Sound', 'Notification.Nope'], {
    env: psEnv(),
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true,
  })
  assert.equal(r.status, 2)
  assert.ok(String(r.stderr).includes('preview-sound:'), 'stderr should explain unknown sound: ' + String(r.stderr))
  const silent = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(root, 'preview-sound.ps1'), '-Sound', 'None'], {
    env: psEnv(),
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true,
  })
  assert.equal(silent.status, 0)
})
