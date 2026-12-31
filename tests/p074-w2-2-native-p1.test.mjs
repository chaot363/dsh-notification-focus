// origin: w2-2-native-p1 | 2026-12-30 | Wave 2-2 regression tests: Windows P1 native hardening & cross-platform audio/voice parity
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import './_test-env.mjs'

import { shouldAutoFix } from '../regfix.js'
import { decodeBytes } from '../bytes-decode.js'
import { VOICE_RE, validateState } from '../state-store.js'
import { createDelivery } from '../delivery.js'
import { registerRoutes } from '../routes.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const isWin = process.platform === 'win32'
const ps51 = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

function makeSilentWav(durationMs = 50) {
  const sampleRate = 8000
  const numSamples = Math.max(1, Math.floor((sampleRate * durationMs) / 1000))
  const dataSize = numSamples
  const buf = Buffer.alloc(44 + dataSize, 0x80) // 8-bit unsigned PCM silence = 0x80
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16) // PCM chunk size
  buf.writeUInt16LE(1, 20)  // PCM format
  buf.writeUInt16LE(1, 22)  // mono
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate, 28) // byte rate
  buf.writeUInt16LE(1, 32)  // block align
  buf.writeUInt16LE(8, 34)  // bits per sample
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataSize, 40)
  return buf
}

function assertPureAsciiNoBom(filePath, label) {
  const bytes = readFileSync(filePath)
  assert.ok(bytes.length > 0, label + ' must not be empty')
  assert.equal(bytes.filter((b) => b > 127).length, 0, label + ' must be pure ASCII')
  const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  assert.equal(hasBom, false, label + ' must not have UTF-8 BOM')
}

// ── 1. play-file.ps1: URI double-escape fix & -Volume 0 fast-exit ────────────
test('play-file.ps1: pure ASCII without BOM, passes $path directly to System.Uri, fast-exits on -Volume 0', () => {
  const file = resolve(root, 'play-file.ps1')
  assertPureAsciiNoBom(file, 'play-file.ps1')
  const src = readFileSync(file, 'utf8')
  assert.ok(src.includes('New-Object System.Uri($path)'), 'must pass $path directly to System.Uri')
  assert.ok(!src.includes("Replace('%', '%25')"), 'must not manually pre-escape % before System.Uri')
  assert.ok(!src.includes("Replace('#', '%23')"), 'must not manually pre-escape # before System.Uri')
  const idxZeroExit = src.indexOf('if ($vol -le 0) { exit 0 }')
  const idxPlayer = src.indexOf('New-Object Windows.Media.Playback.MediaPlayer')
  const idxSoundPlayer = src.indexOf('New-Object System.Media.SoundPlayer')
  assert.ok(idxZeroExit > 0 && idxZeroExit < idxPlayer && idxZeroExit < idxSoundPlayer,
    '-Volume 0 must exit 0 before MediaPlayer and SoundPlayer fallback')
})

test('play-file.ps1 (PS 5.1 live): handles # and % in path without double-escaping and fast-exits at -Volume 0', (t) => {
  if (!isWin) { t.skip('Windows-only PS 5.1 test'); return }
  const dir = mkdtempSync(join(tmpdir(), 'dsh-w2-2-play-'))
  try {
    const wavPath = join(dir, '100%test#1.wav')
    writeFileSync(wavPath, makeSilentWav(50))

    // Verify .NET System.Uri($path) round-trips # and % cleanly on PS 5.1
    const uriCheck = spawnSync(ps51, [
      '-NoProfile', '-NonInteractive', '-Command',
      `$u = New-Object System.Uri($env:DSH_TEST_PATH); [Console]::Out.Write($u.LocalPath)`,
    ], { encoding: 'utf8', env: { ...process.env, DSH_TEST_PATH: wavPath }, timeout: 15000 })
    assert.equal(uriCheck.status, 0, 'PS 5.1 System.Uri check failed: ' + uriCheck.stderr)
    assert.equal(uriCheck.stdout, wavPath, 'System.Uri($path).LocalPath must preserve # and % without double-escaping')

    // Verify -Volume 0 exits 0 cleanly on a real file with # and % in path
    const run = spawnSync(ps51, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', resolve(root, 'play-file.ps1'), '-Volume', '0',
    ], { encoding: 'utf8', env: { ...process.env, DSH_NOTIFICATION_AUDIO_FILE: wavPath }, timeout: 15000 })
    assert.equal(run.status, 0, 'play-file.ps1 -Volume 0 must exit 0: ' + run.stderr)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ── 2. preview-sound.ps1: -Volume parameter & 5s cold-open deadline ──────────
test('preview-sound.ps1: pure ASCII without BOM, accepts -Volume, clamps 0..100, uses 5000ms deadline', () => {
  const file = resolve(root, 'preview-sound.ps1')
  assertPureAsciiNoBom(file, 'preview-sound.ps1')
  const src = readFileSync(file, 'utf8')
  assert.ok(src.includes('[int]$Volume = 100'), 'must declare optional [int]$Volume = 100')
  assert.ok(src.includes('if ($vol -le 0) { exit 0 }'), 'must exit 0 immediately when volume <= 0')
  assert.ok(src.includes('$player.Volume = [double]$vol / 100.0'), 'must apply volume to MediaPlayer')
  assert.ok(src.includes('AddMilliseconds(5000)'), 'cold-open deadline must be 5000ms')
  assert.ok(!src.includes('AddMilliseconds(2600)'), 'old 2600ms deadline must be replaced')
})

test('preview-sound.ps1 (PS 5.1 live): accepts -Volume and exits 0 on -Volume 0', (t) => {
  if (!isWin) { t.skip('Windows-only PS 5.1 test'); return }
  const script = resolve(root, 'preview-sound.ps1')
  for (const sound of ['Notification.Default', 'Notification.LoopingCall']) {
    const run = spawnSync(ps51, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', script, '-Sound', sound, '-Volume', '0',
    ], { encoding: 'utf8', timeout: 15000 })
    assert.equal(run.status, 0, sound + ' with -Volume 0 must exit 0: ' + run.stderr)
  }
  const bad = spawnSync(ps51, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', script, '-Sound', 'Notification.UnknownBogus', '-Volume', '0',
  ], { encoding: 'utf8', timeout: 15000 })
  assert.equal(bad.status, 2, 'unknown sound must still exit 2 even at -Volume 0')
})

// ── 3. notify-state.ps1 case-insensitive regex & install-aumid.ps1 BOM/IconBackgroundColor ──
test('notify-state.ps1: pure ASCII without BOM and uses case-insensitive regex for .exe/.vbs/.ps1', () => {
  const file = resolve(root, 'notify-state.ps1')
  assertPureAsciiNoBom(file, 'notify-state.ps1')
  const src = readFileSync(file, 'utf8')
  const matches = src.match(/\[System\.Text\.RegularExpressions\.RegexOptions\]::IgnoreCase/g) || []
  assert.ok(matches.length >= 4, 'all 4 protocol/dshOpen [regex]::Match calls must be case-insensitive')
})

test('install-aumid.ps1: UTF-8 with BOM and sets IconBackgroundColor="0"', () => {
  const file = resolve(root, 'install-aumid.ps1')
  const bytes = readFileSync(file)
  assert.equal(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, true,
    'install-aumid.ps1 contains Chinese text and MUST keep UTF-8 BOM')
  const src = bytes.slice(3).toString('utf8')
  assert.ok(src.includes("Name 'IconBackgroundColor' -Value '0' -PropertyType String"),
    'install-aumid.ps1 must set IconBackgroundColor string property to "0"')
})

// ── 4. regfix.js Issue #5 loop guard & bytes-decode.js POSIX guard ───────────
test('regfix.js: shouldAutoFix returns false for Win11 Issue #5 desync (DisabledForApplication + appEnabled=1 + appShowBanner=1)', () => {
  assert.equal(
    shouldAutoFix({ setting: 'DisabledForApplication', appEnabled: 1, appShowBanner: 1 }, { enabled: true }),
    false,
    'must not rewrite registry when HKCU already has Enabled=1 and ShowBanner=1',
  )
  assert.equal(
    shouldAutoFix({ setting: 'DisabledForApplication', appEnabled: 0, appShowBanner: 1 }, { enabled: true }),
    true,
    'must still auto-fix when appEnabled=0',
  )
  assert.equal(
    shouldAutoFix({ setting: 'DisabledForApplication', appEnabled: 1, appShowBanner: 0 }, { enabled: true }),
    true,
    'must still auto-fix when ShowBanner=0',
  )
  assert.equal(
    shouldAutoFix({ setting: 'DisabledForApplication' }, { enabled: true }),
    true,
    'must still auto-fix when registry values are missing/null',
  )
})

test('bytes-decode.js: guards systemAnsiCodePage with process.platform !== win32', () => {
  const src = readFileSync(resolve(root, 'bytes-decode.js'), 'utf8')
  assert.ok(src.includes("if (process.platform !== 'win32') return 0"),
    'systemAnsiCodePage must short-circuit on non-win32 platforms')
  const origDesc = Object.getOwnPropertyDescriptor(process, 'platform')
  try {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
    // Invalid UTF-8 bytes (GBK "测试") should decode cleanly via GBK fallback without spawning reg.exe
    const gbkBytes = Buffer.from([0xb2, 0xe2, 0xca, 0xd4])
    const decoded = decodeBytes(gbkBytes)
    assert.equal(decoded, '测试')
  } finally {
    if (origDesc) Object.defineProperty(process, 'platform', origDesc)
  }
})

// ── 5. state-store.js Unicode VOICE_RE ───────────────────────────────────────
test('state-store.js: VOICE_RE accepts accented, CJK, underscore, plus voices and rejects leading dash / metachars', () => {
  for (const good of ['', 'Amélie', 'Microsoft 晓晓', 'en+f3', 'zh_CN', 'Samantha (Enhanced)', 'Voice 1.2-beta']) {
    assert.equal(VOICE_RE.test(good), true, 'VOICE_RE should accept: ' + JSON.stringify(good))
    const st = validateState({ ttsVoice: good })
    assert.equal(st.ttsVoice, good, 'validateState should preserve valid ttsVoice: ' + JSON.stringify(good))
  }
  for (const bad of ['-bad', '--flag', 'a;b', 'a|b', 'a"b', "a'b", 'a\nb', 'a\x00b', 'x'.repeat(101)]) {
    assert.equal(VOICE_RE.test(bad), false, 'VOICE_RE should reject: ' + JSON.stringify(bad))
    const st = validateState({ ttsVoice: bad })
    assert.equal('ttsVoice' in st, false, 'validateState should drop invalid ttsVoice: ' + JSON.stringify(bad))
  }
})

// ── 6. delivery.js: SOUND_VOLUME === 0 skip, Linux voice wiring, serialized cross-platform queue + TTS fallback ──
function makeDeliveryHost(overrides = {}) {
  const diags = []
  const delivered = []
  const spawned = []
  return {
    diags,
    delivered,
    spawned,
    activeChannel: 'winrt',
    activeChannelInfo: { channel: 'winrt' },
    MUTED_SESSIONS: [],
    ALLOWED_TYPES: [],
    TYPES_MODE: 'all',
    HISTORY_ENABLED: false,
    WEBHOOK_ENABLED: false,
    WEBHOOK_URL: '',
    WEBHOOK_TEMPLATE: 'generic',
    WEBHOOK_TRIGGER: 'away',
    WEBHOOK_KINDS: [],
    WEBHOOK_PAYLOAD_FORMAT: 'text',
    WEBHOOK_QUIET_POLICY: 'follow-local',
    WEBHOOK_SECRET: '',
    WEBHOOK_CUSTOM_HEADERS: {},
    WEBHOOK_CUSTOM_TEMPLATE: '',
    CLICK_ENABLED: false,
    PAUSE_BUTTONS: false,
    APPROVAL_BUTTONS: false,
    RESPECT_SYSTEM_DND: false,
    dndState: null,
    CUSTOM_SOUNDS: {},
    LOOP_SOUND_FALLBACK: {},
    SOUND_VOLUME: 100,
    TTS_ENABLED: false,
    TTS_VOICE: '',
    TTS_RATE: 1.0,
    effectiveLanguage: 'en',
    SESSION_ID_RE: /^[A-Za-z0-9_.:-]{1,200}$/,
    PLAY_FILE_SCRIPT: resolve(root, 'play-file.ps1'),
    SPEAK_SCRIPT: resolve(root, 'speak.ps1'),
    POWERSHELL_EXE: ps51,
    focusState: { away: false, ts: Date.now() },
    lastDelivery: null,
    errorGovernorBySid: new Map(),
    lastErrorBySig: new Map(),
    ERROR_STORM_WINDOW_MS: 60000,
    ERROR_STORM_ATTEMPTS: 5,
    ERROR_RATE_WINDOW_MS: 5000,
    ERROR_RATE_MAX: 2,
    audioFor: () => 'Notification.IM',
    buildToastTagAndGroup: (kind) => ({ tag: 't-' + kind, group: 'g-' + kind }),
    buildTtsText: (f) => String(f.title || 'Done'),
    validatePlayableFileAsync: async () => true,
    listInstalledVoicesWithCulture: async () => [],
    resolveTtsVoice: () => ({ speak: true, voice: '' }),
    planExternalAudio: ({ audioFile, ttsText }) => ({
      playFile: Boolean(audioFile && !ttsText),
      speak: Boolean(ttsText),
      suppressedFile: Boolean(audioFile && ttsText),
    }),
    psEnv: (extra) => ({ ...process.env, ...(extra || {}) }),
    toUnicodeEscapes: (s) => String(s),
    windowsTtsRateArg: () => 0,
    spawn: (cmd, args, opts) => {
      spawned.push({ cmd, args, opts })
      const child = new EventEmitter()
      child.kill = () => {}
      child.unref = () => {}
      setImmediate(() => child.emit('exit', 0))
      return child
    },
    deliver: async (title, subtitle, body, opts) => {
      delivered.push({ title, subtitle, body, opts })
      return { ok: true, code: 0 }
    },
    diag: (m) => diags.push(m),
    actionDiag: (m) => diags.push(m),
    auditLine: () => {},
    auditSuppressed: () => {},
    capLedger: () => {},
    appendIidToActionUrl: (u) => u,
    appendIidToActionsXml: (x) => x,
    navVerifier: { issue: () => 'tok' },
    actionVerifier: { issue: () => 'act' },
    webEventQueue: { push: (e) => ({ seq: 1, ...e }) },
    activeLinuxNotify: () => null,
    loadLinuxNotify: async () => null,
    activeMacosNotify: () => null,
    syncLinuxActionMonitor: () => {},
    stopLinuxDndWatcher: () => {},
    stopLinuxActionMonitor: () => {},
    stopMacosDndWatcher: () => {},
    setSyntheticNonWinrtState: () => {},
    ...overrides,
  }
}

test('delivery.js: skips play-file.ps1 and keeps audio: None when SOUND_VOLUME === 0', async () => {
  const host = makeDeliveryHost({
    SOUND_VOLUME: 0,
    CUSTOM_SOUNDS: { success: 'C:\\Windows\\Media\\chimes.wav' },
  })
  const delivery = createDelivery(host)
  const res = await delivery.deliverTyped({ kind: 'success', title: 'Done', subtitle: '', body: 'ok' })
  assert.equal(res.ok, true)
  assert.equal(host.delivered.length, 1)
  assert.equal(host.delivered[0].opts.audio, 'None', 'toast audio must stay None at volume 0')
  assert.equal(host.delivered[0].opts.audioFile, undefined, 'must not attach audioFile at volume 0')

  // Direct spawnExternalAudio call at volume 0 must also skip spawning play-file.ps1
  const prevNoToast = process.env.DSH_NOTIFICATION_NO_TOAST
  try {
    process.env.DSH_NOTIFICATION_NO_TOAST = '0'
    let failCalled = false
    delivery.spawnExternalAudio({ audioFile: 'C:\\Windows\\Media\\chimes.wav', volume: 0 }, () => { failCalled = true })
    assert.equal(host.spawned.length, 0, 'play-file.ps1 must not be spawned when volume is 0')
    assert.equal(failCalled, false, 'volume=0 skip must not trigger fallback failure')
  } finally {
    process.env.DSH_NOTIFICATION_NO_TOAST = prevNoToast
  }
})

test('delivery.js: Linux passes voice: h.TTS_VOICE to speakLinuxText, serializes audio queue, and falls back on TTS failure', async () => {
  const speakCalls = []
  const previewCalls = []
  const deliverCalls = []
  let activeCount = 0
  let maxConcurrent = 0
  let firstRelease
  let callIdx = 0

  const linuxMod = {
    deliverLinuxNotification: async (req) => {
      deliverCalls.push(req)
      return { ok: true, backend: 'notify-send', code: 0 }
    },
    speakLinuxText: async (req) => {
      speakCalls.push(req)
      activeCount += 1
      maxConcurrent = Math.max(maxConcurrent, activeCount)
      const myIdx = callIdx++
      if (myIdx === 0) {
        await new Promise((r) => { firstRelease = r })
        activeCount -= 1
        return { ok: false, error: 'playback-failed', code: 1 }
      }
      activeCount -= 1
      return { ok: true, code: 0 }
    },
    previewLinuxSound: async (sound, opts) => {
      previewCalls.push({ sound, opts })
      return { ok: true }
    },
  }

  const host = makeDeliveryHost({
    activeChannel: 'linux-freedesktop',
    linuxNotifyHook: linuxMod,
    activeLinuxNotify: () => linuxMod,
    TTS_ENABLED: true,
    TTS_VOICE: 'en+f3',
    TTS_RATE: 1.25,
    SOUND_VOLUME: 80,
    effectiveLanguage: 'en',
  })
  const delivery = createDelivery(host)

  await delivery.deliverTyped({ kind: 'success', title: 'First', subtitle: '', body: '' })
  await delivery.deliverTyped({ kind: 'success', title: 'Second', subtitle: '', body: '' })

  // Second TTS must wait in queue until first completes
  assert.equal(speakCalls.length, 1, 'second Linux TTS must be queued until first finishes')
  assert.equal(speakCalls[0].voice, 'en+f3', 'speakLinuxText must receive h.TTS_VOICE')
  assert.equal(deliverCalls[0].sound, 'None', 'notification sound should be silenced while TTS is active')

  firstRelease()
  await new Promise((r) => setTimeout(r, 25))

  assert.equal(speakCalls.length, 2, 'second queued Linux TTS must run after first finishes')
  assert.equal(speakCalls[1].voice, 'en+f3')
  assert.equal(maxConcurrent, 1, 'cross-platform audio queue must serialize playback (maxConcurrent === 1)')
  assert.equal(previewCalls.length, 1, 'failed Linux TTS must fall back to default system sound')
  assert.equal(previewCalls[0].sound, 'Notification.IM')
  assert.equal(previewCalls[0].opts.soundVolume, 80)
})

test('delivery.js: macOS TTS failure falls back to default system sound', async () => {
  const previewCalls = []
  const macosMod = {
    deliverMacosNotification: async () => ({ ok: true, backend: 'osascript', code: 0 }),
    speakMacosText: async () => ({ ok: false, error: 'playback-failed', code: 1 }),
    previewMacosSound: async (req) => { previewCalls.push(req); return { ok: true } },
  }
  const host = makeDeliveryHost({
    activeChannel: 'macos-native',
    macosNotifyHook: macosMod,
    activeMacosNotify: () => macosMod,
    TTS_ENABLED: true,
    TTS_VOICE: 'Amélie',
    SOUND_VOLUME: 65,
  })
  const delivery = createDelivery(host)
  await delivery.deliverTyped({ kind: 'success', title: 'Done', subtitle: '', body: '' })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(previewCalls.length, 1, 'failed macOS TTS must trigger default system sound fallback')
  assert.equal(previewCalls[0].soundName, 'Notification.IM')
  assert.equal(previewCalls[0].soundVolume, 65)
})

// ── 7. routes.js: Windows /voices voicesMeta, /preview soundVolume, Unicode ttsVoice ──
function makeRouteHarness(hostOverrides = {}) {
  const routes = new Map()
  const host = {
    runtimePlatform: 'win32',
    activeChannel: 'winrt',
    SOUND_CHOICES: ['Notification.Default', 'Notification.IM', 'None'],
    SOUND_VOLUME: 45,
    TTS_VOICE: '',
    VOICES_PATH: '/api/dsh-notify/voices',
    PREVIEW_PATH: '/api/dsh-notify/preview',
    CONFIG_PATH: '/api/dsh-notify/config',
    STATUS_PATH: '/api/dsh-notify/status',
    TEST_PATH: '/api/dsh-notify/test',
    SNOOZE_PATH: '/api/dsh-notify/snooze',
    HISTORY_PATH: '/api/dsh-notify/history',
    HISTORY_CLEAR_PATH: '/api/dsh-notify/history/clear',
    MUTE_SESSION_PATH: '/api/dsh-notify/mute-session',
    SELF_CHECK_PATH: '/api/dsh-notify/self-check',
    REPAIR_PATH: '/api/dsh-notify/repair',
    DIAG_REPORT_PATH: '/api/dsh-notify/diagnostic-report',
    EXPORT_CONFIG_PATH: '/api/dsh-notify/config/export',
    IMPORT_CONFIG_PATH: '/api/dsh-notify/config/import',
    PICK_AUDIO_PATH: '/api/dsh-notify/pick-audio',
    RENDER_ERROR_PATH: '/api/dsh-notify/render-error',
    FOCUS_PATH: '/api/dsh-notify/focus',
    EVENTS_PATH: '/api/dsh-notify/events',
    WEBHOOK_TEST_PATH: '/api/dsh-notify/webhook/test',
    OPEN_SETTINGS_PATH: '/api/dsh-notify/open-settings',
    lastVoiceListError: null,
    listInstalledVoicesWithCulture: async () => [
      { name: 'Microsoft 晓晓', culture: 'zh-CN' },
      { name: 'Microsoft David', culture: 'en-US' },
    ],
    previewSound: () => true,
    readJsonBody: async (req) => ({ ok: true, text: req._rawBody || '{}' }),
    actionDiag: () => {},
    diag: () => {},
    ...hostOverrides,
  }
  const disposers = []
  registerRoutes({
    host,
    ctx: {
      effect(fn) {
        const d = fn()
        if (typeof d === 'function') disposers.push(d)
        return () => {}
      },
    },
    routeRegister: (spec) => { routes.set(spec.path, spec.handler); return () => {} },
    gateRequest: () => undefined,
    configPost: null,
    hasLiveBackground: () => false,
    syncActionWatcher: () => {},
  })
  const call = (path, method, body) => new Promise((resolveOut, rejectOut) => {
    const handler = routes.get(path)
    assert.ok(handler, 'missing route: ' + path)
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    req._rawBody = body ? JSON.stringify(body) : '{}'
    let status = 200
    const res = {
      get statusCode() { return status },
      set statusCode(v) { status = v },
      setHeader() {},
      end(chunk) {
        let json = null
        try { json = chunk ? JSON.parse(chunk) : null } catch { json = null }
        resolveOut({ status, json, text: chunk || '' })
      },
    }
    try {
      const ret = handler(req, res)
      if (ret && typeof ret.then === 'function') ret.catch(rejectOut)
    } catch (e) {
      rejectOut(e)
    }
  })
  const dispose = () => {
    for (const d of disposers.splice(0)) {
      try { d() } catch { /* ignore */ }
    }
  }
  return { host, call, dispose }
}

test('routes.js: Windows GET /voices includes voicesMeta matching macOS/Linux shape', async () => {
  const { call, dispose } = makeRouteHarness()
  try {
    const r = await call('/api/dsh-notify/voices', 'GET')
    assert.equal(r.status, 200)
    assert.deepEqual(r.json.voices, ['Microsoft 晓晓', 'Microsoft David'])
    assert.deepEqual(r.json.voicesMeta, [
      { name: 'Microsoft 晓晓', lang: 'zh-CN' },
      { name: 'Microsoft David', lang: 'en-US' },
    ])
  } finally {
    dispose()
  }
})

test('routes.js: POST /preview passes soundVolume: h.SOUND_VOLUME to Windows previewSound helper', async () => {
  const seen = []
  const { call, dispose } = makeRouteHarness({
    SOUND_VOLUME: 35,
    previewSound: (sound, opts) => { seen.push({ sound, opts }); return true },
  })
  try {
    const r = await call('/api/dsh-notify/preview', 'POST', { sound: 'Notification.IM' })
    assert.equal(r.status, 200)
    assert.equal(r.json.played, true)
    assert.deepEqual(seen, [{ sound: 'Notification.IM', opts: { soundVolume: 35 } }])
  } finally {
    dispose()
  }
})
