// origin: lead/deepseek-v4.1-flash | 2026-11-26T22:20:00+08:00 | 试听功能：脚本编码/退出码 + 路由鉴权与校验 + 客户端接线

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const hostSrc = readFileSync(resolve(root, 'index.js'), 'utf8').replace(/\r\n/g, '\n') + '\n' +
  readFileSync(resolve(root, 'routes.js'), 'utf8').replace(/\r\n/g, '\n')
const toastScriptSrc = readFileSync(resolve(root, 'toast-script.js'), 'utf8').replace(/\r\n/g, '\n')
const clientSrc = readFileSync(resolve(root, 'client.js'), 'utf8').replace(/\r\n/g, '\n')
const scriptPath = resolve(root, 'preview-sound.ps1')
const scriptSrc = readFileSync(scriptPath, 'utf8')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const PUBLISH_MANIFEST = resolve(root, 'package.publish.json')
// 公开仓里没有 package.publish.json（它只存在于源码仓），缺失时跳过与之相关的断言。
const publishPkg = existsSync(PUBLISH_MANIFEST) ? JSON.parse(readFileSync(PUBLISH_MANIFEST, 'utf8')) : null

const SOUNDS = [
  'Notification.Default', 'Notification.IM', 'Notification.Mail', 'Notification.Reminder',
  'Notification.LoopingCall', 'Notification.LoopingAlarm', 'Notification.LoopingAlarm2',
  'Notification.LoopingCall2',
]
const powershell = join(process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const runPreview = (sound) => spawnSync(
  powershell,
  ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Sound', sound],
  { timeout: 20000 },
)

test('preview script stays ASCII without BOM (PS 5.1 GBK trap)', () => {
  const bytes = readFileSync(scriptPath)
  assert.equal(bytes.filter(b => b > 127).length, 0, 'non-ASCII byte in preview script')
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  assert.equal(hasBom, false, 'ASCII script must not carry a BOM')
})

test('preview script knows every sound choice and the silent option', () => {
  for (const sound of SOUNDS) assert.ok(scriptSrc.includes("'" + sound + "'"), 'missing sound: ' + sound)
  assert.ok(scriptSrc.includes("if ($Sound -eq 'None') { exit 0 }"), 'None must be a silent success')
})

test('preview uses the same ms-winsoundevent source the toast body uses', () => {
  assert.ok(scriptSrc.includes('ms-winsoundevent:$Sound'))
  // toast XML 侧同样是 ms-winsoundevent:<name>，两边同源才叫"听到的就是会响的"
  assert.ok(toastScriptSrc.includes("ms-winsoundevent:' + [System.Security.SecurityElement]::Escape($audio)"), 'toast 音频属性必须转义后拼接（死角审查 P3-12）')
})

test('preview script exit codes: 0 for None, 2 for an unknown sound', () => {
  const silent = runPreview('None')
  assert.equal(silent.status, 0, 'None should exit 0: ' + String(silent.stderr))
  const bogus = runPreview('Notification.Nope')
  assert.equal(bogus.status, 2, 'unknown sound should exit 2: ' + String(bogus.stderr))
})

test('preview route is auth-fenced, POST-only and validates against SOUND_CHOICES', () => {
  assert.ok(hostSrc.includes("const PREVIEW_PATH = '/api/dsh-notify/preview'"))
  const gi = hostSrc.indexOf('const guarded = (spec, label)')
  assert.ok(gi > 0 && hostSrc.slice(gi, gi + 400).includes('gateRequest(req)'), 'single auth wrapper missing')
  const iRoute = hostSrc.indexOf('path: h.PREVIEW_PATH')
  assert.ok(iRoute > 0, 'preview route not registered')
  assert.ok(hostSrc.slice(Math.max(0, iRoute - 120), iRoute).includes('guarded({'), 'preview route must register through guarded wrapper')
  const route = hostSrc.slice(iRoute, iRoute + 2600)
  assert.ok(route.includes("if (req.method !== 'POST')"), 'preview must be POST-only')
  assert.ok(route.includes('!h.SOUND_CHOICES.includes(sound)'), 'sound must be whitelisted')
  assert.ok(route.includes('res.statusCode = 400'), 'invalid sound must be rejected')
})

test('preview plays a sound only, never a toast, and never blocks the request', () => {
  const start = hostSrc.indexOf('function previewSound(')
  assert.ok(start > 0, 'previewSound missing')
  const body = hostSrc.slice(start, hostSrc.indexOf('async function deliver(', start))
  assert.ok(body.includes("'-File', PREVIEW_SCRIPT"), 'must run the dedicated script')
  assert.ok(!body.includes('deliver('), 'preview must not create a notification')
  assert.ok(body.includes('child.unref()'), 'request must not wait for playback')
  assert.ok(body.includes("process.env.DSH_NOTIFICATION_NO_TOAST === '1'"), 'tests must stay silent')
})

test('client previews the sound the user just picked', () => {
  assert.ok(clientSrc.includes("const PREVIEW_ROUTE = '/api/dsh-notify/preview'"))
  assert.ok(clientSrc.includes('function previewSound(sound)'))
  const iSelect = clientSrc.indexOf('dshnotify-select')
  const selectLine = clientSrc.slice(iSelect, clientSrc.indexOf('state.choices.map', iSelect))
  assert.ok(selectLine.includes('previewSound(sound)'), 'changing the sound must preview it')
  assert.ok(!clientSrc.includes('await previewSound'), 'preview must not delay the UI')
})

test('looping sources fall back to an audible tone', () => {
  // MediaPlayer 不接受 Notification.Looping*（实测 PlaybackState=None），四个循环必须走 wav 兜底
  assert.ok(scriptSrc.includes('SoundPlayer'), 'looping preview needs the wav fallback')
  for (const s of ['Notification.LoopingCall', 'Notification.LoopingCall2', 'Notification.LoopingAlarm', 'Notification.LoopingAlarm2']) {
    assert.ok(scriptSrc.includes("'" + s + "'"), 'missing fallback mapping for ' + s)
  }
})

test('both manifests ship the preview script', () => {
  for (const manifest of [pkg, publishPkg].filter(Boolean)) {
    assert.ok(manifest.files.includes('preview-sound.ps1'), 'missing preview-sound.ps1 in ' + manifest.name)
  }
})

test('preview script checks MediaPlayer errors and never exits 0 silently on failure', () => {
  assert.ok(scriptSrc.includes('MediaFailed'), 'must handle MediaFailed')
  assert.ok(scriptSrc.includes('NaturalDuration'), 'must inspect NaturalDuration for open/decode failures')
  assert.ok(scriptSrc.includes('PlaybackSession'), 'must inspect the playback session state/position')
  assert.ok(scriptSrc.includes('[Console]::Error.WriteLine'), 'failures must write a clear stderr reason')
  assert.ok(scriptSrc.includes('MEDIA_FAILED') && scriptSrc.includes('MEDIA_NOT_STARTED'), 'failure tokens missing')
  assert.ok(scriptSrc.includes('exit 3'), 'failure path must exit non-zero')
  // The failure path must not fall through to unconditional success.
  const failBlock = scriptSrc.slice(scriptSrc.indexOf("if ($failure) {"))
  assert.ok(failBlock.includes('exit 3'), 'failure branch must exit 3')
  assert.ok(scriptSrc.includes("Write-PreviewError 'UNKNOWN_SOUND'"), 'unknown sound should explain itself on stderr')
})
