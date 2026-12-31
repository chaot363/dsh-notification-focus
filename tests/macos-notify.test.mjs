// origin: lead/deepseek-v4.1-flash | 2026-12-25T16:20:00+08:00 | Unit tests for macos-notify.js (macOS native backend, pure mocks, cross-OS + darwin live smoke)

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MACOS_SYSTEM_SOUNDS,
  WIN_TO_MACOS_SOUND,
  MACOS_AUDIO_EXTENSIONS,
  MACOS_DSH_BUNDLE_IDS,
  detectMacosEnv,
  escapeAppleScriptString,
  validateMacosAudioPath,
  mapSoundToMacosName,
  resolveMacosSoundPath,
  deliverMacosNotification,
  playMacosAudio,
  previewMacosSound,
  speakMacosText,
  listMacosVoices,
  parseSayVoicesOutput,
  pickMacosAudioFile,
  classifyPickerError,
  isValidBundleId,
  isValidMacosClickUrl,
  normalizeTtsRate,
  ttsRateToWpm,
  probeMacosDnd,
  probeMacosFrontmost,
  probeMacosCapabilities,
  isDshMacosAppName,
} from '../macos-notify.js'

// ---------------------------------------------------------------- helpers

const STAT_OK = { isFile: () => true, size: 1024 }
const statOkFn = () => STAT_OK

function makeChild({ stdout = '', stderr = '', code = 0, neverClose = false, emitError = null } = {}) {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.killed = false
  child.killSignal = null
  child.kill = (signal) => {
    child.killed = true
    child.killSignal = signal || null
    if (!neverClose) queueMicrotask(() => child.emit('close', null, signal || null))
    return true
  }
  if (emitError) {
    setImmediate(() => child.emit('error', emitError))
    return child
  }
  if (!neverClose) {
    setImmediate(() => {
      if (stdout) child.stdout.write(stdout)
      if (stderr) child.stderr.write(stderr)
      child.stdout.end()
      child.stderr.end()
      setImmediate(() => child.emit('close', code, null))
    })
  }
  return child
}

function whichSet(names) {
  const set = new Set(names)
  return (name) => (set.has(name) ? `/usr/bin/${name}` : null)
}

function makeSpawn(responder) {
  const calls = []
  const spawnFn = (cmd, args, options) => {
    const call = { cmd, args, options }
    calls.push(call)
    const out = typeof responder === 'function' ? responder(call, calls.length) : responder
    return out instanceof EventEmitter || (out && typeof out.on === 'function') ? out : makeChild(out)
  }
  return { spawnFn, calls }
}

// ---------------------------------------------------------------- detectMacosEnv

test('detectMacosEnv: all probes present, available, defaults DND source', () => {
  const env = { HOME: '/Users/tester', PATH: '/usr/bin:/bin' }
  const info = detectMacosEnv({
    env,
    whichFn: whichSet(['terminal-notifier', 'osascript', 'afplay', 'say', 'defaults']),
    fsExistsFn: () => false,
  })
  assert.deepEqual(Object.keys(info).sort(), [
    'audioBackend', 'available', 'backend', 'clickCapability', 'dndSource', 'hasAfplay',
    'hasOsascript', 'hasSay', 'hasTerminalNotifier', 'headless', 'pickerBackend', 'ttsBackend',
  ])
  assert.equal(info.available, true)
  assert.equal(info.backend, 'terminal-notifier')
  assert.equal(info.clickCapability, 'terminal-notifier')
  assert.equal(info.hasTerminalNotifier, true)
  assert.equal(info.hasOsascript, true)
  assert.equal(info.hasAfplay, true)
  assert.equal(info.hasSay, true)
  assert.equal(info.audioBackend, 'afplay')
  assert.equal(info.ttsBackend, 'say')
  assert.equal(info.pickerBackend, 'osascript')
  assert.equal(info.dndSource, 'defaults')
  assert.equal(info.headless, false)
})

test('detectMacosEnv: backend fallback order terminal-notifier -> osascript -> none', () => {
  const a = detectMacosEnv({ env: {}, whichFn: whichSet(['osascript', 'say']), fsExistsFn: () => false })
  assert.equal(a.backend, 'osascript')
  assert.equal(a.clickCapability, 'osascript-no-click')
  assert.equal(a.available, true)
  assert.equal(a.hasTerminalNotifier, false)
  assert.equal(a.audioBackend, 'none')
  assert.equal(a.ttsBackend, 'say')
  assert.equal(a.pickerBackend, 'osascript')

  const b = detectMacosEnv({ env: {}, whichFn: whichSet([]), fsExistsFn: () => false })
  assert.equal(b.backend, 'none')
  assert.equal(b.clickCapability, 'none')
  assert.equal(b.available, false)
  assert.equal(b.audioBackend, 'none')
  assert.equal(b.ttsBackend, 'none')
  assert.equal(b.pickerBackend, 'none')
  assert.equal(b.dndSource, 'none')
})

test('detectMacosEnv: headless SSH detection requires no GUI env markers', () => {
  const whichFn = whichSet(['terminal-notifier', 'osascript', 'afplay', 'say'])
  const ssh = { SSH_CONNECTION: '10.0.0.1 50000 10.0.0.2 22' }
  const headless = detectMacosEnv({ env: ssh, whichFn, fsExistsFn: () => false })
  assert.equal(headless.headless, true)
  assert.equal(headless.available, false)
  assert.equal(headless.backend, 'terminal-notifier')

  assert.equal(detectMacosEnv({ env: { ...ssh, TERM_PROGRAM: 'Apple_Terminal' }, whichFn, fsExistsFn: () => false }).headless, false)
  assert.equal(detectMacosEnv({ env: { ...ssh, DISPLAY: ':0' }, whichFn, fsExistsFn: () => false }).headless, false)
  assert.equal(detectMacosEnv({ env: { ...ssh, __CFBundleIdentifier: 'com.apple.Terminal' }, whichFn, fsExistsFn: () => false }).headless, false)
  assert.equal(detectMacosEnv({ env: { SSH_TTY: '/dev/ttys001' }, whichFn, fsExistsFn: () => false }).headless, true)
  assert.equal(detectMacosEnv({ env: {}, whichFn, fsExistsFn: () => false }).headless, false)
})

test('detectMacosEnv: focus DB existence selects focus-db DND source; default which checks standard dirs + PATH', () => {
  const focusPath = '/Users/tester/Library/DoNotDisturb/DB/Assertions.json'
  const info = detectMacosEnv({
    env: { HOME: '/Users/tester', PATH: '/opt/custom/bin' },
    fsExistsFn: (p) => p === focusPath || p === '/usr/bin/osascript' || p === '/opt/custom/bin/terminal-notifier',
  })
  assert.equal(info.dndSource, 'focus-db')
  assert.equal(info.hasOsascript, true)
  assert.equal(info.hasTerminalNotifier, true)
  assert.equal(info.backend, 'terminal-notifier')

  const homebrew = detectMacosEnv({
    env: { HOME: '/Users/tester' },
    fsExistsFn: (p) => p === '/opt/homebrew/bin/afplay',
  })
  assert.equal(homebrew.audioBackend, 'afplay')
  assert.equal(homebrew.hasAfplay, true)
  assert.equal(homebrew.headless, false)
})

// ---------------------------------------------------------------- escapeAppleScriptString

test('escapeAppleScriptString: escapes backslashes and quotes, strips controls, caps length', () => {
  assert.equal(escapeAppleScriptString('a"b\\c'), 'a\\"b\\\\c')
  assert.equal(escapeAppleScriptString('"'), '\\"')
  assert.equal(escapeAppleScriptString('\\'), '\\\\')
  assert.equal(escapeAppleScriptString('a\x00b\x07c\nd\te\x7f'), 'abcde')
  assert.equal(escapeAppleScriptString(null), '')
  assert.equal(escapeAppleScriptString(undefined), '')
  assert.equal(escapeAppleScriptString(42), '42')
  assert.equal(escapeAppleScriptString('x'.repeat(5000)).length, 1000)
  assert.equal(escapeAppleScriptString('abcdefghij', 4), 'abcd')
  assert.equal(escapeAppleScriptString('"'.repeat(10), 5), '\\"'.repeat(5))
})

// ---------------------------------------------------------------- validateMacosAudioPath

test('validateMacosAudioPath: accepts exactly the 8 supported extensions (incl. ogg/opus/wma)', () => {
  assert.deepEqual([...MACOS_AUDIO_EXTENSIONS], ['.wav', '.mp3', '.m4a', '.wma', '.aac', '.flac', '.ogg', '.opus'])
  for (const ext of ['wav', 'mp3', 'm4a', 'wma', 'aac', 'flac', 'ogg', 'opus', 'WAV', 'OPUS']) {
    const p = `/Users/tester/Music/sound.${ext}`
    assert.deepEqual(validateMacosAudioPath(p, { statFn: statOkFn }), { ok: true, path: p, error: '' })
  }
  for (const ext of ['aiff', 'aif', 'caf', 'oga', 'spx']) {
    assert.equal(validateMacosAudioPath(`/Users/tester/Music/sound.${ext}`, { statFn: statOkFn }).error, 'unsupported-extension')
  }
})

test('validateMacosAudioPath: rejects bad shapes, extensions, traversal and size', () => {
  const check = (p, statFn = statOkFn) => validateMacosAudioPath(p, { statFn })
  assert.equal(check(null).ok, false)
  assert.equal(check(null).error, 'invalid-type')
  assert.equal(check(123).ok, false)
  assert.equal(check('').error, 'empty-path')
  assert.equal(check('Music/a.wav').error, 'not-absolute')
  assert.equal(check('/Users/t/a\x00.wav').error, 'control-chars')
  assert.equal(check('/' + 'a'.repeat(4100) + '.wav').error, 'path-too-long')
  assert.equal(check('/Users/../a.wav').error, 'path-traversal')
  assert.equal(check('/a://b.wav').error, 'url-not-allowed')
  assert.equal(check('/Users/t/a.txt').error, 'unsupported-extension')
  assert.equal(check('/Users/t/a.wav', () => { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }).error, 'missing-file')
  assert.equal(check('/Users/t/a.wav', () => ({ isFile: () => false, size: 1 })).error, 'not-a-file')
  assert.equal(check('/Users/t/a.wav', () => ({ isFile: () => true })).error, 'invalid-size')
  assert.equal(check('/Users/t/a.wav', () => ({ isFile: () => true, size: 25 * 1024 * 1024 + 1 })).error, 'file-too-large')
  assert.equal(check('/Users/t/a.wav', () => ({ isFile: () => true, size: 25 * 1024 * 1024 })).ok, true)
})

// ---------------------------------------------------------------- macOS system sounds

test('macOS sound constants: frozen allowlist and Windows mapping', () => {
  assert.equal(Object.isFrozen(MACOS_SYSTEM_SOUNDS), true)
  assert.equal(Object.isFrozen(WIN_TO_MACOS_SOUND), true)
  assert.deepEqual([...MACOS_SYSTEM_SOUNDS], [
    'Glass', 'Ping', 'Pop', 'Hero', 'Submarine', 'Basso', 'Funk',
    'Morse', 'Purr', 'Tink', 'Blow', 'Bottle', 'Frog', 'Sosumi',
  ])
  assert.deepEqual({ ...WIN_TO_MACOS_SOUND }, {
    'Notification.Default': 'Glass',
    'Notification.IM': 'Pop',
    'Notification.Mail': 'Ping',
    'Notification.Reminder': 'Hero',
    'Notification.LoopingCall': 'Submarine',
    'Notification.LoopingAlarm': 'Funk',
    'Notification.LoopingAlarm2': 'Sosumi',
    'Notification.LoopingCall2': 'Morse',
    'None': '',
  })
  for (const value of Object.values(WIN_TO_MACOS_SOUND)) {
    if (value) assert.ok(MACOS_SYSTEM_SOUNDS.includes(value))
  }
})

test('mapSoundToMacosName: maps Windows enum and native sounds, rejects unknown/unsafe', () => {
  for (const [key, expected] of Object.entries(WIN_TO_MACOS_SOUND)) {
    assert.equal(mapSoundToMacosName(key), expected, `mapping ${key}`)
  }
  assert.equal(mapSoundToMacosName('  Notification.Mail  '), 'Ping')
  assert.equal(mapSoundToMacosName('Glass'), 'Glass')
  assert.equal(mapSoundToMacosName('glass'), 'Glass')
  assert.equal(mapSoundToMacosName('  sOsUmI  '), 'Sosumi')
  for (const silent of ['', '   ', null, undefined, 'None', 'none', ' NONE ', 0, false, {}, []]) {
    assert.equal(mapSoundToMacosName(silent), '', 'expected silent for ' + String(silent))
  }
  for (const bad of [
    'Notification.Unknown', 'Notification.', 'default',
    '../Glass', '/System/Library/Sounds/Glass.aiff', 'Glass/../../x',
    'toString', '__proto__', 'constructor',
    'Glass; rm -rf /', 'Glass\x00',
  ]) {
    assert.equal(mapSoundToMacosName(bad), '', 'expected reject for ' + bad)
  }
})

test('resolveMacosSoundPath: resolves mapped/native paths and reports silent/missing', () => {
  const seen = []
  const exists = (p) => {
    seen.push(p)
    return p === '/System/Library/Sounds/Pop.aiff' || p === '/System/Library/Sounds/Glass.aiff'
  }
  assert.deepEqual(resolveMacosSoundPath('Notification.IM', { fsExistsFn: exists }), {
    ok: true, name: 'Pop', path: '/System/Library/Sounds/Pop.aiff', error: '',
  })
  assert.deepEqual(resolveMacosSoundPath('glass', { fsExistsFn: exists }), {
    ok: true, name: 'Glass', path: '/System/Library/Sounds/Glass.aiff', error: '',
  })
  assert.deepEqual(resolveMacosSoundPath('Notification.Mail', { fsExistsFn: exists }), {
    ok: false, name: 'Ping', path: '/System/Library/Sounds/Ping.aiff', error: 'sound-file-missing',
  })
  assert.equal(seen.includes('/System/Library/Sounds/Ping.aiff'), true)
  assert.deepEqual(resolveMacosSoundPath('Bogus', { fsExistsFn: exists }), {
    ok: false, name: '', path: '', error: 'silent-or-unknown',
  })
  assert.deepEqual(resolveMacosSoundPath('None', {
    fsExistsFn: () => { throw new Error('should not be called') },
  }), {
    ok: false, name: '', path: '', error: 'silent-or-unknown',
  })
  assert.deepEqual(resolveMacosSoundPath('Glass', {
    fsExistsFn: () => { throw new Error('EACCES') },
  }), {
    ok: false, name: 'Glass', path: '/System/Library/Sounds/Glass.aiff', error: 'sound-file-missing',
  })
})

// ---------------------------------------------------------------- parseSayVoicesOutput / listMacosVoices

test('parseSayVoicesOutput: parses ASCII, CJK, parenthesized names and locale variants', () => {
  const stdout = [
    'Voice               Locale       Sample',
    'Alex                en_US    # Most people recognize me by my voice.',
    'Ting-Ting           zh_CN    # 您好，我叫婷婷。',
    'Eddy (English (US)) en_US    # Hello! My name is Eddy.',
    'Flo (Chinese (China mainland)) zh_CN    # 您好！我叫Flo。',
    'Monica              es_ES    # Hola',
    'Kyoko               ja-JP    # こんにちは',
    'SomeVoice           zh_Hans  # 你好',
  ].join('\r\n')
  assert.deepEqual(parseSayVoicesOutput(stdout), [
    { name: 'Alex', lang: 'en_US' },
    { name: 'Ting-Ting', lang: 'zh_CN' },
    { name: 'Eddy (English (US))', lang: 'en_US' },
    { name: 'Flo (Chinese (China mainland))', lang: 'zh_CN' },
    { name: 'Monica', lang: 'es_ES' },
    { name: 'Kyoko', lang: 'ja-JP' },
    { name: 'SomeVoice', lang: 'zh_Hans' },
  ])
  assert.deepEqual(parseSayVoicesOutput('   Alex   en_US   # trailing\r\n'), [
    { name: 'Alex', lang: 'en_US' },
  ])
})

test('parseSayVoicesOutput: filters injection lines, dedupes, caps and tolerates malformed input', () => {
  const stdout = [
    '',
    'Voice               Locale       Sample',
    'NoLocale # no locale code',
    'MissingHash en_US no hash',
    'Alex; rm -rf / en_US # semicolon',
    'Alex`id` en_US # backtick',
    'Alex" en_US # quote',
    "Alex' en_US # apostrophe",
    'Alex\x00 en_US # control',
    'Alex\tx en_US # tab in name',
    'Tabbed\ten_US\t# tab separators',
    'Alex en_US # first',
    'Alex en_GB # duplicate name',
    'Samantha en_US # ok',
  ].join('\n')
  assert.deepEqual(parseSayVoicesOutput(stdout), [
    { name: 'Tabbed', lang: 'en_US' },
    { name: 'Alex', lang: 'en_US' },
    { name: 'Samantha', lang: 'en_US' },
  ])

  const many = Array.from({ length: 5 }, (_, i) => `Voice${i} en_US # v${i}`).join('\n')
  assert.deepEqual(parseSayVoicesOutput(many, { maxVoices: 2 }), [
    { name: 'Voice0', lang: 'en_US' },
    { name: 'Voice1', lang: 'en_US' },
  ])
  assert.deepEqual(parseSayVoicesOutput(many, { maxVoices: 0 }), [])
  const over200 = Array.from({ length: 205 }, (_, i) => `Voice${i} en_US # v${i}`).join('\n')
  const capped = parseSayVoicesOutput(over200)
  assert.equal(capped.length, 200)
  assert.equal(capped[199].name, 'Voice199')

  for (const bad of [undefined, null, 123, {}, [], Buffer.from('Alex en_US # x')]) {
    assert.deepEqual(parseSayVoicesOutput(bad), [])
  }
})

test('listMacosVoices: parses say -v ? output via argv-only spawn', async () => {
  const { spawnFn, calls } = makeSpawn({
    code: 0,
    stdout: 'Alex                en_US    # Most people recognize me by my voice.\nTing-Ting           zh_CN    # 您好，我叫婷婷。\n',
  })
  const res = await listMacosVoices({ env: {}, whichFn: whichSet(['say']), spawnFn })
  assert.deepEqual(res, {
    ok: true,
    voices: [
      { name: 'Alex', lang: 'en_US' },
      { name: 'Ting-Ting', lang: 'zh_CN' },
    ],
    backend: 'say',
    error: '',
    timeout: false,
    unsupported: false,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, '/usr/bin/say')
  assert.deepEqual(calls[0].args, ['-v', '?'])
  assert.equal(calls[0].options.shell, false)
})

test('listMacosVoices: headless or missing say is unsupported without spawning', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0, stdout: 'Alex en_US # x' })
  const missing = await listMacosVoices({ env: {}, whichFn: whichSet(['afplay']), spawnFn })
  assert.deepEqual(missing, {
    ok: false, voices: [], backend: 'none', error: 'macos-tts-unavailable', unsupported: true,
  })
  const headless = await listMacosVoices({
    env: { SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' },
    whichFn: whichSet(['say']),
    spawnFn,
  })
  assert.deepEqual(headless, {
    ok: false, voices: [], backend: 'none', error: 'macos-headless', unsupported: true,
  })
  assert.equal(calls.length, 0)
})

test('listMacosVoices: timeout kills say, non-zero exit and spawn failure', async () => {
  const child = makeChild({ neverClose: true })
  const timedOut = await listMacosVoices({
    env: {}, whichFn: whichSet(['say']), spawnFn: () => child, timeoutMs: 20,
  })
  assert.deepEqual(timedOut, {
    ok: false, voices: [], backend: 'say', error: 'timeout', timeout: true, unsupported: false,
  })
  assert.equal(child.killed, true)
  assert.equal(child.killSignal, 'SIGKILL')

  const failing = makeSpawn({ code: 2, stderr: 'say: invalid option' })
  const failed = await listMacosVoices({ env: {}, whichFn: whichSet(['say']), spawnFn: failing.spawnFn })
  assert.equal(failed.ok, false)
  assert.deepEqual(failed.voices, [])
  assert.equal(failed.backend, 'say')
  assert.ok(failed.error.includes('say: invalid option'))
  assert.equal(failed.timeout, false)
  assert.equal(failed.unsupported, false)

  const thrown = await listMacosVoices({
    env: {}, whichFn: whichSet(['say']), spawnFn: () => { throw new Error('spawn boom') },
  })
  assert.equal(thrown.ok, false)
  assert.deepEqual(thrown.voices, [])
  assert.equal(thrown.backend, 'say')
  assert.ok(thrown.error.includes('spawn boom'))
  assert.equal(thrown.timeout, false)
})

// ---------------------------------------------------------------- previewMacosSound

test('previewMacosSound: None and volume 0 skip without resolving or spawning', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const fsExistsFn = () => { throw new Error('should not resolve') }
  for (const soundName of ['', null, undefined, 'None', 'none', '  NONE  ']) {
    const res = await previewMacosSound({
      soundName, env: {}, whichFn: whichSet(['afplay']), fsExistsFn, spawnFn,
    })
    assert.deepEqual(res, { ok: true, skipped: true, backend: 'none', name: '', error: '' })
  }
  const zero = await previewMacosSound({
    soundName: 'Notification.IM', soundVolume: 0, env: {},
    whichFn: whichSet(['afplay']), fsExistsFn, spawnFn,
  })
  assert.deepEqual(zero, { ok: true, skipped: true, backend: 'none', name: 'Pop', error: '' })
  const negative = await previewMacosSound({
    soundName: 'glass', soundVolume: -50, env: {},
    whichFn: whichSet(['afplay']), fsExistsFn, spawnFn,
  })
  assert.deepEqual(negative, { ok: true, skipped: true, backend: 'none', name: 'Glass', error: '' })
  assert.equal(calls.length, 0)
})

test('previewMacosSound: maps Windows sound and native sound, includes canonical name', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const fsExistsFn = (p) => p === '/System/Library/Sounds/Pop.aiff' || p === '/System/Library/Sounds/Glass.aiff'
  const win = await previewMacosSound({
    soundName: 'Notification.IM', soundVolume: 50, env: {},
    whichFn: whichSet(['afplay']), fsExistsFn, statFn: statOkFn, spawnFn,
  })
  assert.equal(win.ok, true)
  assert.equal(win.skipped, false)
  assert.equal(win.name, 'Pop')
  assert.equal(win.backend, 'afplay')
  assert.equal(calls[0].cmd, '/usr/bin/afplay')
  assert.deepEqual(calls[0].args, ['-v', '0.50', '--', '/System/Library/Sounds/Pop.aiff'])
  assert.equal(calls[0].options.shell, false)

  const native = await previewMacosSound({
    soundName: 'glass', soundVolume: 250, env: {},
    whichFn: whichSet(['afplay']), fsExistsFn, statFn: statOkFn, spawnFn,
  })
  assert.equal(native.ok, true)
  assert.equal(native.name, 'Glass')
  assert.deepEqual(calls[1].args, ['-v', '1.00', '--', '/System/Library/Sounds/Glass.aiff'])
})

test('previewMacosSound: missing file, unknown sound and missing afplay fail cleanly', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const missing = await previewMacosSound({
    soundName: 'Notification.Mail', env: {}, whichFn: whichSet(['afplay']),
    fsExistsFn: () => false, statFn: statOkFn, spawnFn,
  })
  assert.deepEqual(missing, {
    ok: false, skipped: false, backend: 'none', name: 'Ping', error: 'sound-file-missing', unsupported: false,
  })
  const unknown = await previewMacosSound({
    soundName: 'Notification.Unknown', env: {}, whichFn: whichSet(['afplay']),
    fsExistsFn: () => true, statFn: statOkFn, spawnFn,
  })
  assert.deepEqual(unknown, {
    ok: false, skipped: false, backend: 'none', name: '', error: 'silent-or-unknown', unsupported: false,
  })
  const traversal = await previewMacosSound({
    soundName: '../Notification.IM', env: {}, whichFn: whichSet(['afplay']),
    fsExistsFn: () => true, statFn: statOkFn, spawnFn,
  })
  assert.equal(traversal.ok, false)
  assert.equal(traversal.error, 'silent-or-unknown')
  assert.equal(traversal.name, '')
  assert.equal(calls.length, 0)

  const noAfplay = await previewMacosSound({
    soundName: 'Notification.IM', env: {}, whichFn: () => null,
    fsExistsFn: (p) => p === '/System/Library/Sounds/Pop.aiff', statFn: statOkFn, spawnFn,
  })
  assert.equal(noAfplay.ok, false)
  assert.equal(noAfplay.name, 'Pop')
  assert.equal(noAfplay.backend, 'none')
  assert.equal(noAfplay.error, 'macos-audio-unavailable')
  assert.equal(noAfplay.unsupported, true)
  assert.equal(calls.length, 0)
})

// ---------------------------------------------------------------- deliverMacosNotification

test('deliverMacosNotification: maps Windows Notification.* sounds and silences None/unknown', async () => {
  const whichFn = whichSet(['terminal-notifier'])
  const soundArg = (args) => {
    const i = args.indexOf('-sound')
    return i >= 0 ? args[i + 1] : ''
  }
  for (const [soundName, expected] of Object.entries(WIN_TO_MACOS_SOUND)) {
    const { spawnFn, calls } = makeSpawn({ code: 0 })
    await deliverMacosNotification({ title: 'T', body: 'B', soundName, env: {}, whichFn, spawnFn })
    assert.equal(soundArg(calls[0].args), expected, `sound mapping for ${soundName}`)
  }

  const { spawnFn, calls } = makeSpawn({ code: 0 })
  await deliverMacosNotification({ title: 'T', body: 'B', soundName: 'Notification.IM', env: {}, whichFn, spawnFn })
  assert.equal(soundArg(calls[0].args), 'Pop')
  assert.ok(!calls[0].args.includes('Notification.IM'))

  await deliverMacosNotification({ title: 'T', body: 'B', soundName: 'none', env: {}, whichFn, spawnFn })
  assert.ok(!calls[1].args.includes('-sound'))

  await deliverMacosNotification({ title: 'T', body: 'B', soundName: 'Notification.Unknown', env: {}, whichFn, spawnFn })
  assert.ok(!calls[2].args.includes('-sound'))

  await deliverMacosNotification({ title: 'T', body: 'B', soundName: 'default', env: {}, whichFn, spawnFn })
  assert.equal(soundArg(calls[3].args), 'default')

  await deliverMacosNotification({ title: 'T', body: 'B', soundName: 'glass', env: {}, whichFn, spawnFn })
  assert.equal(soundArg(calls[4].args), 'Glass')

  const osa = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', soundName: 'Notification.Mail', env: {},
    whichFn: whichSet(['osascript']), spawnFn: osa.spawnFn,
  })
  assert.equal(osa.calls[0].args[6], 'Ping')
})

test('deliverMacosNotification: terminal-notifier primary args, argv only, shell disabled', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const res = await deliverMacosNotification({
    title: 'Title "quoted"\n',
    body: 'Body text',
    subtitle: 'Sub',
    soundName: 'Glass',
    group: 'grp',
    clickUrl: 'dshnotify://act?op=open&k=sess-1',
    env: {},
    whichFn: whichSet(['terminal-notifier', 'defaults']),
    spawnFn,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, '/usr/bin/terminal-notifier')
  assert.deepEqual(calls[0].args, [
    '-title', 'Title "quoted"', '-message', 'Body text', '-group', 'grp',
    '-subtitle', 'Sub', '-sound', 'Glass', '-open', 'dshnotify://act?op=open&k=sess-1',
    '-activate', 'com.deepseek.dsh',
  ])
  assert.equal(calls[0].options.shell, false)
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'terminal-notifier')
  assert.equal(res.code, 0)
})

test('deliverMacosNotification: -activate bundle id default/custom/env and argv injection defense', async () => {
  assert.deepEqual([...MACOS_DSH_BUNDLE_IDS], ['com.deepseek.dsh', 'ai.deepseek.dsh.desktop'])
  assert.equal(isValidBundleId('com.deepseek.dsh'), true)
  assert.equal(isValidBundleId('ai.deepseek.dsh.desktop'), true)
  for (const bad of [
    '', '-com.evil.app', 'com.evil; rm -rf /', 'com.evil app', 'com..evil', 'x', 'com.evil\n',
    'com.evil$(id)', 'com.evil`id`', 'com.evil"x"', null, undefined, 42,
  ]) {
    assert.equal(isValidBundleId(bad), false, 'bundle id must reject ' + String(bad))
  }

  // Caller-provided valid bundle id: dsh://open omits conflicting -activate; without dsh://open, -activate is passed
  const custom = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', clickUrl: 'dsh://open', activateBundleId: 'ai.deepseek.dsh.desktop',
    env: {}, whichFn: whichSet(['terminal-notifier']), spawnFn: custom.spawnFn,
  })
  assert.deepEqual(custom.calls[0].args.slice(-2), ['-open', 'dsh://open'])
  assert.equal(custom.calls[0].args.includes('-activate'), false)
  assert.equal(custom.calls[0].options.shell, false)

  const customActivate = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', activateBundleId: 'ai.deepseek.dsh.desktop',
    env: {}, whichFn: whichSet(['terminal-notifier']), spawnFn: customActivate.spawnFn,
  })
  assert.deepEqual(customActivate.calls[0].args.slice(-2), ['-activate', 'ai.deepseek.dsh.desktop'])

  // Invalid caller bundle id is omitted, never falling back to an attacker string
  const badBundle = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', clickUrl: 'dsh://open', activateBundleId: 'com.evil; touch /tmp/pwn',
    env: {}, whichFn: whichSet(['terminal-notifier']), spawnFn: badBundle.spawnFn,
  })
  assert.equal(badBundle.calls[0].args.includes('-activate'), false)
  assert.equal(badBundle.calls[0].args.some((a) => a.includes('touch')), false)
  assert.equal(badBundle.calls[0].args.includes('-open'), true)

  // Environment override is validated too (dsh://open suppresses conflicting -activate; non-dsh://open uses env bundle id)
  const envOk = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', clickUrl: 'dsh://open',
    env: { DSH_NOTIFICATION_MACOS_BUNDLE_ID: 'com.deepseek.dsh' },
    whichFn: whichSet(['terminal-notifier']), spawnFn: envOk.spawnFn,
  })
  assert.deepEqual(envOk.calls[0].args.slice(-2), ['-open', 'dsh://open'])
  assert.equal(envOk.calls[0].args.includes('-activate'), false)

  const envOkNoOpen = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', activate: true,
    env: { DSH_NOTIFICATION_MACOS_BUNDLE_ID: 'com.deepseek.dsh' },
    whichFn: whichSet(['terminal-notifier']), spawnFn: envOkNoOpen.spawnFn,
  })
  assert.deepEqual(envOkNoOpen.calls[0].args.slice(-2), ['-activate', 'com.deepseek.dsh'])

  const envBad = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', activate: true,
    env: { DSH_NOTIFICATION_MACOS_BUNDLE_ID: 'com.evil --activate' },
    whichFn: whichSet(['terminal-notifier']), spawnFn: envBad.spawnFn,
  })
  assert.deepEqual(envBad.calls[0].args.slice(-2), ['-activate', 'com.deepseek.dsh'])

  // Invalid click URLs are omitted and never passed to -open
  assert.equal(isValidMacosClickUrl('dsh://open'), true)
  assert.equal(isValidMacosClickUrl('dshnotify://act?op=open&k=sess-1'), true)
  for (const bad of [
    'https://evil.example/x', 'dsh://', 'dsh://x y', 'dsh://x\n--activate', 'file:///etc/passwd',
    'dsh://user:pass@evil.example/x', 'dshnotify://a"b', '-open', '', null, 42,
  ]) {
    assert.equal(isValidMacosClickUrl(bad), false, 'click url must reject ' + String(bad))
  }
  const badUrl = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', clickUrl: 'dsh://x\n--activate', activateBundleId: 'com.deepseek.dsh',
    env: {}, whichFn: whichSet(['terminal-notifier']), spawnFn: badUrl.spawnFn,
  })
  assert.equal(badUrl.calls[0].args.includes('-open'), false)
  assert.equal(badUrl.calls[0].args.includes('dsh://x\n--activate'), false)
  // Explicit validated activate still passes even without -open
  assert.deepEqual(badUrl.calls[0].args.slice(-2), ['-activate', 'com.deepseek.dsh'])
})

test('deliverMacosNotification: optional fields are allowlist-validated and omitted when unsafe', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T',
    body: 'B',
    soundName: 'Glass; rm -rf /',
    group: '   ',
    clickUrl: 'https://evil.example/x',
    subtitle: '',
    env: {},
    whichFn: whichSet(['terminal-notifier']),
    spawnFn,
  })
  assert.deepEqual(calls[0].args, ['-title', 'T', '-message', 'B', '-group', 'dsh-notification'])
  assert.ok(!calls[0].args.includes('-sound'))
  assert.ok(!calls[0].args.includes('-open'))
  assert.ok(!calls[0].args.includes('-subtitle'))

  await deliverMacosNotification({
    title: 'T', body: 'B', clickUrl: 'dshnotify://x y', env: {},
    whichFn: whichSet(['terminal-notifier']), spawnFn,
  })
  assert.deepEqual(calls[1].args, ['-title', 'T', '-message', 'B', '-group', 'dsh-notification'])
})

test('deliverMacosNotification: tag is sanitized and appended to -group (with MAX_GROUP_LEN truncation)', async () => {
  const groupArg = (args) => args[args.indexOf('-group') + 1]

  // tag 正常拼接：避免同 group 下跨会话通知互相顶掉
  const normal = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', group: 'dsh-notification', tag: 'success-abcdef0123456789',
    env: {}, whichFn: whichSet(['terminal-notifier']), spawnFn: normal.spawnFn,
  })
  assert.equal(groupArg(normal.calls[0].args), 'dsh-notification:success-abcdef0123456789')

  // group / tag 都只保留 [A-Za-z0-9_.-]，控制字符与空白/符号被剥离
  const unsafe = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', group: 'dsh notification; rm -rf /', tag: 'ev:il/ tag\n$(x)--',
    env: {}, whichFn: whichSet(['terminal-notifier']), spawnFn: unsafe.spawnFn,
  })
  assert.equal(groupArg(unsafe.calls[0].args), 'dshnotificationrm-rf:eviltagx--')

  // 空 tag 或全部非法字符 → 退回基础 group
  const emptyTag = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', group: 'grp', tag: '  \n "`;$( )',
    env: {}, whichFn: whichSet(['terminal-notifier']), spawnFn: emptyTag.spawnFn,
  })
  assert.equal(groupArg(emptyTag.calls[0].args), 'grp')

  // 总长度上限 MAX_GROUP_LEN=120（保留 :tag 后缀，截断 tag）
  const long = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', group: 'grp', tag: 't'.repeat(500),
    env: {}, whichFn: whichSet(['terminal-notifier']), spawnFn: long.spawnFn,
  })
  const combined = groupArg(long.calls[0].args)
  assert.equal(combined.length, 120)
  assert.equal(combined, 'grp:' + 't'.repeat(116))

  // 拼接后的 group 与 dsh://open 一起传给 terminal-notifier，绝不出现 dshnotify://
  const click = makeSpawn({ code: 0 })
  await deliverMacosNotification({
    title: 'T', body: 'B', group: 'dsh-notification', tag: 'success-abc123',
    clickUrl: 'dsh://open', env: {}, whichFn: whichSet(['terminal-notifier']), spawnFn: click.spawnFn,
  })
  const args = click.calls[0].args
  assert.equal(groupArg(args), 'dsh-notification:success-abc123')
  assert.deepEqual(args.slice(args.indexOf('-open'), args.indexOf('-open') + 2), ['-open', 'dsh://open'])
  assert.equal(args.includes('-activate'), false)
  assert.ok(!args.some((a) => String(a).includes('dshnotify://')))
})

test('delivery macOS branch: no dshnotify:// navToken issuance; only dsh://open / -activate focus', () => {
  const src = readFileSync(new URL('../delivery.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const start = src.indexOf('async function deliverMacosNative(')
  const end = src.indexOf('async function deliverCrossPlatform(')
  assert.ok(start > 0 && end > start, 'deliverMacosNative block must exist')
  const block = src.slice(start, end)
  // 去掉注释行后检查真实代码（注释里允许说明"为什么不再签发"）
  const code = block.split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n')
  assert.ok(!code.includes('dshnotify://'), 'macOS delivery must not build dshnotify:// URLs')
  assert.ok(!code.includes('navVerifier'), 'macOS delivery must not issue navTokens')
  assert.ok(code.includes("'dsh://open'"), 'macOS click focus must use dsh://open')
})

test('deliverMacosNotification: osascript fallback passes all user content via argv (no injection)', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const payload = 'x"; do shell script "id"; --'
  const res = await deliverMacosNotification({
    title: payload,
    body: 'Body $(rm -rf /)',
    subtitle: 'Sub',
    soundName: 'Ping',
    clickUrl: 'dshnotify://ignored-in-osascript',
    env: {},
    whichFn: whichSet(['osascript']),
    spawnFn,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, '/usr/bin/osascript')
  const { args } = calls[0]
  assert.equal(args[0], '-e')
  const script = args[1]
  assert.ok(script.includes('on run argv'))
  assert.ok(script.includes('display notification b with title t subtitle s sound name snd'))
  assert.ok(!script.includes('do shell script'))
  assert.ok(!script.includes('rm -rf'))
  assert.equal(args[2], '--')
  assert.deepEqual(args.slice(3), [payload, 'Body $(rm -rf /)', 'Sub', 'Ping'])
  assert.equal(calls[0].options.shell, false)
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'osascript')
})

test('deliverMacosNotification: no backend and headless return unsupported without spawning', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const none = await deliverMacosNotification({ title: 'T', body: 'B', env: {}, whichFn: () => null, spawnFn })
  assert.deepEqual(none, {
    ok: false, backend: 'none', code: null, error: 'macos-backend-unavailable',
    timeout: false, unsupported: true, stderrTail: '',
  })
  const headless = await deliverMacosNotification({
    title: 'T', body: 'B',
    env: { SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' },
    whichFn: whichSet(['terminal-notifier']),
    spawnFn,
  })
  assert.equal(headless.ok, false)
  assert.equal(headless.unsupported, true)
  assert.equal(headless.error, 'macos-headless')
  assert.equal(calls.length, 0)
})

test('deliverMacosNotification: GUI-denied errors are flagged unsupported', async () => {
  for (const msg of [
    'execution error: ... (-10810)',
    'execution error: No user interaction allowed. (-1743)',
    'The window server is not available',
    'Connection invalid',
  ]) {
    const { spawnFn } = makeSpawn({ code: 1, stderr: msg })
    const res = await deliverMacosNotification({
      title: 'T', body: 'B', env: {}, whichFn: whichSet(['osascript']), spawnFn,
    })
    assert.equal(res.ok, false)
    assert.equal(res.unsupported, true)
    assert.equal(res.code, 1)
    assert.ok(res.error.includes(msg.slice(0, 12)))
  }
})

test('deliverMacosNotification: timeout kills child, spawn throw and stderr cap are handled', async () => {
  let killed = null
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = (sig) => { killed = sig; return true }
  const res = await deliverMacosNotification({
    title: 'T', body: 'B', env: {}, whichFn: whichSet(['osascript']),
    spawnFn: () => child, timeoutMs: 20,
  })
  assert.equal(res.ok, false)
  assert.equal(res.timeout, true)
  assert.equal(res.error, 'timeout')
  assert.equal(killed, 'SIGKILL')

  const thrown = await deliverMacosNotification({
    title: 'T', body: 'B', env: {}, whichFn: whichSet(['osascript']),
    spawnFn: () => { throw new Error('spawn boom') },
  })
  assert.equal(thrown.ok, false)
  assert.ok(thrown.error.includes('spawn boom'))

  const { spawnFn } = makeSpawn({ code: 1, stderr: 'E'.repeat(20000) + 'TAIL' })
  const capped = await deliverMacosNotification({
    title: 'T', body: 'B', env: {}, whichFn: whichSet(['osascript']), spawnFn,
  })
  assert.equal(capped.ok, false)
  assert.ok(capped.stderrTail.length <= 16384)
  assert.ok(capped.stderrTail.endsWith('TAIL'))
})

// ---------------------------------------------------------------- playMacosAudio

test('playMacosAudio: valid file plays via afplay with mapped volume', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const res = await playMacosAudio({
    audioFile: '/Users/tester/Music/sound.wav',
    soundVolume: 42,
    env: {},
    whichFn: whichSet(['afplay']),
    statFn: statOkFn,
    spawnFn,
  })
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'afplay')
  assert.equal(calls[0].cmd, '/usr/bin/afplay')
  assert.deepEqual(calls[0].args, ['-v', '0.42', '--', '/Users/tester/Music/sound.wav'])
  assert.equal(calls[0].options.shell, false)
})

test('playMacosAudio: volume 0 skips without spawn; volume clamps to 1.00', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const zero = await playMacosAudio({
    audioFile: '/Users/tester/Music/sound.wav', soundVolume: 0, env: {},
    whichFn: whichSet(['afplay']), statFn: statOkFn, spawnFn,
  })
  assert.deepEqual(zero, { ok: true, skipped: true })
  assert.equal(calls.length, 0)

  await playMacosAudio({
    audioFile: '/Users/tester/Music/sound.wav', soundVolume: 250, env: {},
    whichFn: whichSet(['afplay']), statFn: statOkFn, spawnFn,
  })
  assert.deepEqual(calls[0].args, ['-v', '1.00', '--', '/Users/tester/Music/sound.wav'])
})

test('playMacosAudio: invalid path, missing backend, failure and timeout', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const bad = await playMacosAudio({
    audioFile: '/Users/tester/Music/sound.txt', soundVolume: 50, env: {},
    whichFn: whichSet(['afplay']), statFn: statOkFn, spawnFn,
  })
  assert.equal(bad.ok, false)
  assert.equal(bad.error, 'unsupported-extension')
  assert.equal(calls.length, 0)

  const noBackend = await playMacosAudio({
    audioFile: '/Users/tester/Music/sound.wav', env: {}, whichFn: () => null, statFn: statOkFn, spawnFn,
  })
  assert.equal(noBackend.ok, false)
  assert.equal(noBackend.unsupported, true)
  assert.equal(noBackend.error, 'macos-audio-unavailable')

  const failing = makeSpawn({ code: 2, stderr: 'afplay failed' })
  const failed = await playMacosAudio({
    audioFile: '/Users/tester/Music/sound.wav', env: {}, whichFn: whichSet(['afplay']),
    statFn: statOkFn, spawnFn: failing.spawnFn,
  })
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 2)
  assert.ok(failed.error.includes('afplay failed'))

  let killed = null
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = (sig) => { killed = sig; return true }
  const timedOut = await playMacosAudio({
    audioFile: '/Users/tester/Music/sound.wav', env: {}, whichFn: whichSet(['afplay']),
    statFn: statOkFn, spawnFn: () => child, timeoutMs: 20,
  })
  assert.equal(timedOut.timeout, true)
  assert.equal(timedOut.error, 'timeout')
  assert.equal(killed, 'SIGKILL')
})

// ---------------------------------------------------------------- speakMacosText

test('speakMacosText: strips controls, passes text after -- with no shell', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const res = await speakMacosText({
    text: '  hello\x00 world\n\t-flag  ',
    env: {},
    whichFn: whichSet(['say']),
    spawnFn,
  })
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'say')
  assert.equal(calls[0].cmd, '/usr/bin/say')
  assert.deepEqual(calls[0].args, ['--', 'hello world-flag'])
  assert.equal(calls[0].options.shell, false)
})

test('speakMacosText: voice allowlist and rate clamping', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  await speakMacosText({
    text: 'hi', voice: 'Samantha', rate: 220, env: {}, whichFn: whichSet(['say']), spawnFn,
  })
  assert.deepEqual(calls[0].args, ['-v', 'Samantha', '-r', '220', '--', 'hi'])

  await speakMacosText({
    text: 'hi', voice: 'bad"; rm -rf /', rate: 10, env: {}, whichFn: whichSet(['say']), spawnFn,
  })
  assert.deepEqual(calls[1].args, ['-r', '80', '--', 'hi'])

  await speakMacosText({
    text: 'hi', rate: 9999, env: {}, whichFn: whichSet(['say']), spawnFn,
  })
  assert.deepEqual(calls[2].args, ['-r', '400', '--', 'hi'])

  await speakMacosText({
    text: '-v --danger', env: {}, whichFn: whichSet(['say']), spawnFn,
  })
  assert.deepEqual(calls[3].args, ['--', '-v --danger'])
})

test('speakMacosText: ttsRate multiplier 0.5..2.0 maps to say -r WPM and explicit rate still wins', async () => {
  assert.equal(normalizeTtsRate(undefined), 1)
  assert.equal(normalizeTtsRate('abc'), 1)
  assert.equal(normalizeTtsRate(0.1), 0.5)
  assert.equal(normalizeTtsRate(0.5), 0.5)
  assert.equal(normalizeTtsRate(1), 1)
  assert.equal(normalizeTtsRate(2), 2)
  assert.equal(normalizeTtsRate(9), 2)
  assert.equal(ttsRateToWpm(undefined), 180)
  assert.equal(ttsRateToWpm(0.5), 90)
  assert.equal(ttsRateToWpm(1), 180)
  assert.equal(ttsRateToWpm(1.5), 270)
  assert.equal(ttsRateToWpm(2), 360)
  assert.equal(ttsRateToWpm(0.01), 90)
  assert.equal(ttsRateToWpm(99), 360)

  const { spawnFn, calls } = makeSpawn({ code: 0 })
  await speakMacosText({ text: 'hi', ttsRate: 1.5, env: {}, whichFn: whichSet(['say']), spawnFn })
  assert.deepEqual(calls[0].args, ['-r', '270', '--', 'hi'])

  await speakMacosText({ text: 'hi', ttsRate: 0.5, voice: 'Samantha', env: {}, whichFn: whichSet(['say']), spawnFn })
  assert.deepEqual(calls[1].args, ['-v', 'Samantha', '-r', '90', '--', 'hi'])

  await speakMacosText({ text: 'hi', ttsRate: 2, env: {}, whichFn: whichSet(['say']), spawnFn })
  assert.deepEqual(calls[2].args, ['-r', '360', '--', 'hi'])

  await speakMacosText({ text: 'hi', ttsRate: 0.1, env: {}, whichFn: whichSet(['say']), spawnFn })
  assert.deepEqual(calls[3].args, ['-r', '90', '--', 'hi'])

  await speakMacosText({ text: 'hi', ttsRate: 99, env: {}, whichFn: whichSet(['say']), spawnFn })
  assert.deepEqual(calls[4].args, ['-r', '360', '--', 'hi'])

  await speakMacosText({ text: 'hi', ttsRate: 1, env: {}, whichFn: whichSet(['say']), spawnFn })
  assert.deepEqual(calls[5].args, ['-r', '180', '--', 'hi'])

  await speakMacosText({ text: 'hi', ttsRate: 'not-a-number', env: {}, whichFn: whichSet(['say']), spawnFn })
  assert.deepEqual(calls[6].args, ['-r', '180', '--', 'hi'])

  // Explicit rate (WPM) takes precedence for backwards compatibility
  await speakMacosText({ text: 'hi', rate: 220, ttsRate: 2, env: {}, whichFn: whichSet(['say']), spawnFn })
  assert.deepEqual(calls[7].args, ['-r', '220', '--', 'hi'])
})

test('speakMacosText: caps 500 chars, empty skips, missing say and failures', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  await speakMacosText({ text: 'a'.repeat(600), env: {}, whichFn: whichSet(['say']), spawnFn })
  assert.equal(calls[0].args[calls[0].args.length - 1].length, 500)

  const skipped = await speakMacosText({ text: ' \x00\n ', env: {}, whichFn: whichSet(['say']), spawnFn })
  assert.equal(skipped.ok, true)
  assert.equal(skipped.skipped, true)
  assert.equal(calls.length, 1)

  const noBackend = await speakMacosText({ text: 'hi', env: {}, whichFn: () => null, spawnFn })
  assert.equal(noBackend.ok, false)
  assert.equal(noBackend.unsupported, true)
  assert.equal(noBackend.error, 'macos-tts-unavailable')

  const failing = makeSpawn({ code: 1, stderr: 'say error' })
  const failed = await speakMacosText({ text: 'hi', env: {}, whichFn: whichSet(['say']), spawnFn: failing.spawnFn })
  assert.equal(failed.ok, false)
  assert.ok(failed.error.includes('say error'))

  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = () => true
  const timedOut = await speakMacosText({ text: 'hi', env: {}, whichFn: whichSet(['say']), spawnFn: () => child, timeoutMs: 20 })
  assert.equal(timedOut.timeout, true)
  assert.equal(timedOut.error, 'timeout')
})

// ---------------------------------------------------------------- pickMacosAudioFile

test('pickMacosAudioFile: headless or missing osascript returns unsupported without spawning', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const headless = await pickMacosAudioFile({
    env: { SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' },
    whichFn: whichSet(['osascript']),
    spawnFn,
  })
  assert.deepEqual(headless, { ok: false, unsupported: true, error: 'macos-picker-unavailable', errorKind: 'unsupported' })
  const missing = await pickMacosAudioFile({ env: {}, whichFn: () => null, spawnFn })
  assert.deepEqual(missing, { ok: false, unsupported: true, error: 'macos-picker-unavailable', errorKind: 'unsupported' })
  assert.equal(calls.length, 0)
})

test('pickMacosAudioFile: success uses argv prompt and returns chosen POSIX path', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0, stdout: '/Users/tester/Music/voice note.wav\n' })
  const prompt = 'Pick "file"; do shell script "id"'
  const res = await pickMacosAudioFile({ prompt, env: {}, whichFn: whichSet(['osascript']), spawnFn })
  assert.equal(res.ok, true)
  assert.equal(res.cancelled, false)
  assert.equal(res.path, '/Users/tester/Music/voice note.wav')
  assert.equal(res.backend, 'osascript')
  assert.equal(res.errorKind, null)
  const { args } = calls[0]
  assert.equal(args[0], '-e')
  assert.ok(args[1].includes('POSIX path of (choose file of type {"public.audio", "org.xiph.ogg-audio", "org.xiph.opus"} with prompt (item 1 of argv))'))
  assert.ok(!args[1].includes('do shell script'))
  assert.equal(args[2], '--')
  assert.equal(args[3], prompt)
  assert.equal(calls[0].options.shell, false)

  const emptyPrompt = makeSpawn({ code: 0, stdout: '/Users/tester/a.wav\n' })
  await pickMacosAudioFile({ prompt: '   ', env: {}, whichFn: whichSet(['osascript']), spawnFn: emptyPrompt.spawnFn })
  assert.equal(emptyPrompt.calls[0].args[3], 'Select an audio file')

  for (const ext of ['ogg', 'opus']) {
    const picked = makeSpawn({ code: 0, stdout: `/Users/tester/Music/voice.${ext}\n` })
    const ok = await pickMacosAudioFile({ env: {}, whichFn: whichSet(['osascript']), spawnFn: picked.spawnFn })
    assert.equal(ok.ok, true)
    assert.equal(ok.path, `/Users/tester/Music/voice.${ext}`)
  }
})

test('pickMacosAudioFile: cancel, empty output, error and timeout', async () => {
  const cancel1 = makeSpawn({ code: 1, stderr: 'execution error: User canceled. (-128)' })
  const r1 = await pickMacosAudioFile({ env: {}, whichFn: whichSet(['osascript']), spawnFn: cancel1.spawnFn })
  assert.deepEqual(r1, { ok: true, cancelled: true, path: '', errorKind: 'cancelled' })

  const cancel2 = makeSpawn({ code: 1, stderr: 'osascript: -128' })
  const r2 = await pickMacosAudioFile({ env: {}, whichFn: whichSet(['osascript']), spawnFn: cancel2.spawnFn })
  assert.deepEqual(r2, { ok: true, cancelled: true, path: '', errorKind: 'cancelled' })

  const empty = makeSpawn({ code: 0, stdout: '  \n' })
  const r3 = await pickMacosAudioFile({ env: {}, whichFn: whichSet(['osascript']), spawnFn: empty.spawnFn })
  assert.equal(r3.ok, false)
  assert.equal(r3.error, 'picker-empty-output')
  assert.equal(r3.errorKind, 'error')

  const broken = makeSpawn({ code: 1, stderr: 'boom' })
  const r4 = await pickMacosAudioFile({ env: {}, whichFn: whichSet(['osascript']), spawnFn: broken.spawnFn })
  assert.equal(r4.ok, false)
  assert.ok(r4.error.includes('boom'))
  assert.equal(r4.errorKind, 'error')

  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = () => true
  const r5 = await pickMacosAudioFile({ env: {}, whichFn: whichSet(['osascript']), spawnFn: () => child, timeoutMs: 20 })
  assert.equal(r5.ok, false)
  assert.equal(r5.timeout, true)
  assert.equal(r5.error, 'timeout')
  assert.equal(r5.errorKind, 'timeout')
})

test('pickMacosAudioFile + classifyPickerError: TCC denial, unsupported and all error kinds', async () => {
  for (const stderr of [
    'execution error: Not authorized to send Apple events to System Events. (-1743)',
    'osascript: not authorized (-1743)',
    'execution error: Not authorized. (-1743)',
  ]) {
    const denied = makeSpawn({ code: 1, stderr })
    const res = await pickMacosAudioFile({ env: {}, whichFn: whichSet(['osascript']), spawnFn: denied.spawnFn })
    assert.equal(res.ok, false)
    assert.equal(res.cancelled, false)
    assert.equal(res.unsupported, false)
    assert.equal(res.errorKind, 'tcc-denied')
    assert.ok(res.error.includes('-1743') || /not authorized/i.test(res.error))
  }
  const guiDenied = makeSpawn({ code: 1, stderr: 'execution error: No user interaction allowed. (-10810)' })
  const rGui = await pickMacosAudioFile({ env: {}, whichFn: whichSet(['osascript']), spawnFn: guiDenied.spawnFn })
  assert.equal(rGui.ok, false)
  assert.equal(rGui.errorKind, 'unsupported')
  assert.equal(rGui.unsupported, true)

  assert.equal(classifyPickerError('User canceled. (-128)'), 'cancelled')
  assert.equal(classifyPickerError({ code: -128 }), 'cancelled')
  assert.equal(classifyPickerError('Not authorized. (-1743)'), 'tcc-denied')
  assert.equal(classifyPickerError({ code: -1743 }), 'tcc-denied')
  assert.equal(classifyPickerError({ timeout: true }), 'timeout')
  assert.equal(classifyPickerError({ error: 'timed out' }), 'timeout')
  assert.equal(classifyPickerError({ unsupported: true }), 'unsupported')
  assert.equal(classifyPickerError('boom'), 'error')
  assert.equal(classifyPickerError(null), 'error')
})

// ---------------------------------------------------------------- probeMacosDnd

test('probeMacosDnd: Focus DB active/inactive readings without spawning', async () => {
  const { spawnFn, calls } = makeSpawn({ code: 0 })
  const seenPaths = []
  const active = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: (p) => {
      seenPaths.push(p)
      return JSON.stringify({ data: [{ storeAssertionRecords: [{ uuid: 'a' }] }] })
    },
    spawnFn,
  })
  assert.equal(active.ok, true)
  assert.equal(active.active, true)
  assert.equal(active.unknown, false)
  assert.equal(active.source, 'focus-db')
  assert.equal(active.reason, null)
  assert.equal(active.dndUnknownReason, null)
  assert.equal(seenPaths[0], '/Users/tester/Library/DoNotDisturb/DB/Assertions.json')
  assert.equal(seenPaths.length, 1, 'known reading must not touch ModeConfigurations fallback')
  assert.equal(calls.length, 0)

  const inactive = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: () => JSON.stringify({ data: [{ storeAssertionRecords: [] }] }),
    spawnFn,
  })
  assert.equal(inactive.ok, true)
  assert.equal(inactive.active, false)
  assert.equal(inactive.source, 'focus-db')

  const empty = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: () => JSON.stringify({ data: [] }),
    spawnFn,
  })
  assert.equal(empty.ok, true)
  assert.equal(empty.active, false)
  assert.equal(empty.source, 'focus-db')
})

test('probeMacosDnd: falls back to defaults when Focus DB missing or malformed, and stops immediately on EPERM', async () => {
  const readMissing = () => { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }
  for (const argv of ['1\n', '"1"\n']) {
    const { spawnFn, calls } = makeSpawn({ code: 0, stdout: argv })
    const res = await probeMacosDnd({ env: { HOME: '/Users/tester' }, fsReadFn: readMissing, fsExistsFn: () => false, spawnFn })
    assert.equal(res.ok, true)
    assert.equal(res.active, true)
    assert.equal(res.unknown, false)
    assert.equal(res.source, 'defaults')
    assert.equal(calls[0].cmd, 'defaults')
    assert.deepEqual(calls[0].args, ['-currentHost', 'read', 'com.apple.notificationcenterui', 'doNotDisturb'])
    assert.equal(calls[0].options.shell, false)
  }

  const off = makeSpawn({ code: 0, stdout: '0\n' })
  const resOff = await probeMacosDnd({ env: { HOME: '/Users/tester' }, fsReadFn: readMissing, spawnFn: off.spawnFn })
  assert.equal(resOff.ok, true)
  assert.equal(resOff.active, false)
  assert.equal(resOff.source, 'defaults')

  // TCC denial (EPERM) returns tcc-denied immediately without spawning obsolete defaults
  const epermSpawn = makeSpawn({ code: 0, stdout: '1\n' })
  const readEperm = () => { const e = new Error('EPERM'); e.code = 'EPERM'; throw e }
  const resEperm = await probeMacosDnd({ env: { HOME: '/Users/tester' }, fsReadFn: readEperm, spawnFn: epermSpawn.spawnFn })
  assert.equal(resEperm.ok, false)
  assert.equal(resEperm.active, null)
  assert.equal(resEperm.unknown, true)
  assert.equal(resEperm.source, 'none')
  assert.equal(resEperm.reason, 'tcc-denied')
  assert.equal(epermSpawn.calls.length, 0)

  const malformed = makeSpawn({ code: 0, stdout: '1\n' })
  const resMalformed = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: () => 'not json at all',
    spawnFn: malformed.spawnFn,
  })
  assert.equal(resMalformed.source, 'defaults')
  assert.equal(resMalformed.active, true)

  const badShape = makeSpawn({ code: 0, stdout: '1\n' })
  const resBadShape = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: () => JSON.stringify({ nope: true }),
    spawnFn: badShape.spawnFn,
  })
  assert.equal(resBadShape.source, 'defaults')
})

test('probeMacosDnd: all failures and permission denials fail-open as unknown', async () => {
  const readThrows = () => { throw new Error('Operation not permitted') }
  const assertUnknown = (res, reason) => {
    assert.equal(res.ok, false)
    assert.equal(res.active, null, 'unknown must be active:null, never false')
    assert.equal(res.unknown, true)
    assert.equal(res.source, 'none')
    assert.equal(res.reason, reason)
    assert.equal(res.dndUnknownReason, reason)
    assert.equal(res.error, reason)
    assert.equal(typeof res.at, 'number')
  }

  const denied = makeSpawn({ code: 1, stderr: 'Domain com.apple.notificationcenterui does not exist' })
  const r1 = await probeMacosDnd({ env: { HOME: '/Users/tester' }, fsReadFn: readThrows, spawnFn: denied.spawnFn })
  assertUnknown(r1, 'tcc-denied')

  const garbage = makeSpawn({ code: 0, stdout: 'maybe\n' })
  const r2 = await probeMacosDnd({ env: { HOME: '/Users/tester' }, fsReadFn: readThrows, spawnFn: garbage.spawnFn })
  assertUnknown(r2, 'tcc-denied')

  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = () => true
  const r3 = await probeMacosDnd({ env: { HOME: '/Users/tester' }, fsReadFn: readThrows, spawnFn: () => child, timeoutMs: 20 })
  assertUnknown(r3, 'tcc-denied')

  const spawnThrows = () => { throw new Error('spawn failure') }
  const r4 = await probeMacosDnd({ env: { HOME: '/Users/tester' }, fsReadFn: readThrows, spawnFn: spawnThrows })
  assertUnknown(r4, 'tcc-denied')
})

test('probeMacosDnd: distinguishes EACCES, EPERM, ENOENT and malformed JSON; ModeConfigurations fallback is read-only', async () => {
  const keys = {
    assertions: '/Users/tester/Library/DoNotDisturb/DB/Assertions.json',
    modeConfigs: '/Users/tester/Library/DoNotDisturb/DB/ModeConfigurations.json',
  }
  const err = (code) => { const e = new Error(code); e.code = code; throw e }

  for (const code of ['EACCES', 'EPERM']) {
    const seen = []
    const denied = makeSpawn({ code: 1, stderr: 'domain does not exist' })
    const res = await probeMacosDnd({
      env: { HOME: '/Users/tester' },
      fsReadFn: (p) => { seen.push(p); return err(code) },
      spawnFn: denied.spawnFn,
    })
    assert.equal(res.active, null)
    assert.equal(res.reason, 'tcc-denied')
    assert.equal(res.dndUnknownReason, 'tcc-denied')
    assert.deepEqual(seen, [keys.assertions], 'should stop immediately on TCC denial without ModeConfigurations or defaults fallback')
    assert.equal(denied.calls.length, 0)
  }

  // Assertions missing, ModeConfigurations readable but no live state => still fail-open unknown not-found
  const seenMissing = []
  const missingDefaults = makeSpawn({ code: 1, stderr: 'The domain/default pair of (com.apple.notificationcenterui, doNotDisturb) does not exist' })
  const missing = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: (p) => {
      seenMissing.push(p)
      if (p === keys.assertions) return err('ENOENT')
      return JSON.stringify({ data: [{ modeConfigurations: { 'com.apple.donotdisturb.mode.default': { mode: { name: 'Do Not Disturb' } } } }] })
    },
    spawnFn: missingDefaults.spawnFn,
  })
  assert.equal(missing.ok, false)
  assert.equal(missing.active, null)
  assert.equal(missing.source, 'none')
  assert.equal(missing.reason, 'not-found')
  assert.equal(missing.dndUnknownReason, 'not-found')
  assert.deepEqual(seenMissing, [keys.assertions, keys.modeConfigs])

  // Assertions malformed JSON + ModeConfigurations readable => parse-error, active null
  const malformedDefaults = makeSpawn({ code: 1, stderr: 'domain does not exist' })
  const malformed = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: (p) => (p === keys.assertions ? '{not json' : JSON.stringify({ data: [{ modeConfigurations: {} }] })),
    spawnFn: malformedDefaults.spawnFn,
  })
  assert.equal(malformed.ok, false)
  assert.equal(malformed.active, null)
  assert.equal(malformed.reason, 'parse-error')
  assert.equal(malformed.dndUnknownReason, 'parse-error')

  // Assertions malformed + ModeConfigurations also malformed => parse-error
  const bothMalformed = makeSpawn({ code: 1, stderr: 'domain does not exist' })
  const malformed2 = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: () => '{not json',
    spawnFn: bothMalformed.spawnFn,
  })
  assert.equal(malformed2.active, null)
  assert.equal(malformed2.reason, 'parse-error')

  // Assertions missing + ModeConfigurations TCC denied => tcc-denied wins
  const modeDenied = makeSpawn({ code: 1, stderr: 'domain does not exist' })
  const denied2 = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: (p) => { if (p === keys.assertions) return err('ENOENT'); return err('EPERM') },
    spawnFn: modeDenied.spawnFn,
  })
  assert.equal(denied2.active, null)
  assert.equal(denied2.reason, 'tcc-denied')

  // Unknown filesystem error + no defaults available => unsupported, still active null
  const seenUnsupported = []
  const unsupported = await probeMacosDnd({
    env: { HOME: '/Users/tester' },
    fsReadFn: (p) => { seenUnsupported.push(p); throw new Error('EIO') },
    whichFn: whichSet(['osascript']),
  })
  assert.equal(unsupported.active, null)
  assert.equal(unsupported.reason, 'unsupported')
  assert.equal(unsupported.dndUnknownReason, 'unsupported')
  assert.deepEqual(seenUnsupported, [keys.assertions, keys.modeConfigs])
})

// ---------------------------------------------------------------- probeMacosFrontmost

test('probeMacosFrontmost: DSH front vs other app front via injectable runner (read-only argv)', async () => {
  const calls = []
  const runner = async (cmd, args) => {
    calls.push({ cmd, args })
    if (args[0] === 'front') return { code: 0, stdout: 'ASN:0x0-0x1234:\n' }
    if (args[0] === 'info') return { code: 0, stdout: '"LSDisplayName"="DeepSeek Harness"\n' }
    return { code: 1, stderr: 'unexpected' }
  }
  const dsh = await probeMacosFrontmost({ env: {}, runner, fsExistsFn: () => false })
  assert.deepEqual(dsh, { isDshFront: true, appName: 'DeepSeek Harness' })
  assert.deepEqual(calls, [
    { cmd: 'lsappinfo', args: ['front'] },
    { cmd: 'lsappinfo', args: ['info', '-only', 'name', '-app', 'ASN:0x0-0x1234:'] },
  ])

  const other = await probeMacosFrontmost({
    env: {},
    runner: async (cmd, args) => (args[0] === 'front'
      ? 'ASN:0x0-0x9999:\n'
      : { code: 0, stdout: '"name"="Safari"\n' }),
  })
  assert.deepEqual(other, { isDshFront: false, appName: 'Safari' })

  // Tolerant parsing of common lsappinfo output variants
  const nameEquals = await probeMacosFrontmost({
    env: {},
    runner: async (cmd, args) => (args[0] === 'front'
      ? { code: 0, stdout: 'ASN:0x0-0x42:\n' }
      : { code: 0, stdout: '"name"="DSH"\n' }),
  })
  assert.deepEqual(nameEquals, { isDshFront: true, appName: 'DSH' })

  assert.equal(isDshMacosAppName('DeepSeek Harness'), true)
  assert.equal(isDshMacosAppName('deepseek harness.app'), true)
  assert.equal(isDshMacosAppName('DSH'), true)
  assert.equal(isDshMacosAppName('Safari'), false)
  assert.equal(isDshMacosAppName(null), false)
})

test('probeMacosFrontmost: timeout, error, malformed output and unsupported fail open without throwing', async () => {
  const timeout = await probeMacosFrontmost({
    env: {},
    runner: async () => ({ timeout: true, code: null, stdout: '', stderrTail: '' }),
  })
  assert.deepEqual(timeout, { isDshFront: null, reason: 'timeout' })

  // A hanging injected runner is still bounded by timeoutMs
  const hanging = await probeMacosFrontmost({
    env: {},
    runner: () => new Promise(() => {}),
    timeoutMs: 20,
  })
  assert.deepEqual(hanging, { isDshFront: null, reason: 'timeout' })

  const thrown = await probeMacosFrontmost({
    env: {},
    runner: async () => { throw new Error('boom') },
  })
  assert.deepEqual(thrown, { isDshFront: null, reason: 'error' })

  const nonzero = await probeMacosFrontmost({
    env: {},
    runner: async () => ({ code: 1, stdout: '', stderrTail: 'lsappinfo: failed' }),
  })
  assert.deepEqual(nonzero, { isDshFront: null, reason: 'error' })

  const malformedFront = await probeMacosFrontmost({
    env: {},
    runner: async () => ({ code: 0, stdout: '   \n' }),
  })
  assert.deepEqual(malformedFront, { isDshFront: null, reason: 'parse-error' })

  const injectionFront = await probeMacosFrontmost({
    env: {},
    runner: async () => ({ code: 0, stdout: '--flag\n' }),
  })
  assert.deepEqual(injectionFront, { isDshFront: null, reason: 'parse-error' })

  const malformedInfo = await probeMacosFrontmost({
    env: {},
    runner: async (cmd, args) => (args[0] === 'front'
      ? { code: 0, stdout: 'ASN:0x0-0x42:\n' }
      : { code: 0, stdout: '' }),
  })
  assert.deepEqual(malformedInfo, { isDshFront: null, reason: 'parse-error' })

  const missingBinary = await probeMacosFrontmost({ env: {}, whichFn: whichSet(['osascript']) })
  assert.deepEqual(missingBinary, { isDshFront: null, reason: 'unsupported' })

  const ssh = await probeMacosFrontmost({ env: { SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' } })
  assert.deepEqual(ssh, { isDshFront: null, reason: 'unsupported' })

  // Default runner path with injected spawnFn uses shell:false argv arrays
  const { spawnFn, calls } = makeSpawn((call) => (call.args[0] === 'front'
    ? { code: 0, stdout: '"ASN:0x0-0xabc:"\n' }
    : { code: 0, stdout: '"LSDisplayName"="Terminal"\n' }))
  const viaSpawn = await probeMacosFrontmost({ env: {}, spawnFn, fsExistsFn: () => false, timeoutMs: 100 })
  assert.deepEqual(viaSpawn, { isDshFront: false, appName: 'Terminal' })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].cmd, 'lsappinfo')
  assert.deepEqual(calls[0].args, ['front'])
  assert.equal(calls[0].options.shell, false)
  assert.deepEqual(calls[1].args, ['info', '-only', 'name', '-app', 'ASN:0x0-0xabc:'])
})

// ---------------------------------------------------------------- probeMacosCapabilities

test('probeMacosCapabilities: exact shape, terminal-notifier click capability and DND status', async () => {
  const caps = await probeMacosCapabilities({
    env: { HOME: '/Users/tester' },
    whichFn: whichSet(['terminal-notifier', 'osascript', 'afplay', 'say', 'defaults']),
    fsExistsFn: () => false,
    fsReadFn: () => JSON.stringify({ data: [{ storeAssertionRecords: [{ uuid: 'a' }] }] }),
    spawnFn: makeSpawn({ code: 0 }).spawnFn,
  })
  assert.deepEqual(Object.keys(caps).sort(), [
    'backend', 'clickCapability', 'dndStatus', 'dndUnknownReason', 'hasAfplay',
    'hasOsascript', 'hasSay', 'hasTerminalNotifier',
  ])
  assert.equal(caps.backend, 'terminal-notifier')
  assert.equal(caps.clickCapability, 'terminal-notifier')
  assert.equal(caps.hasTerminalNotifier, true)
  assert.equal(caps.hasOsascript, true)
  assert.equal(caps.hasAfplay, true)
  assert.equal(caps.hasSay, true)
  assert.deepEqual(caps.dndStatus, { active: true, source: 'focus-db', reason: null })
  assert.equal(caps.dndUnknownReason, null)
})

test('probeMacosCapabilities: osascript-no-click/none and TCC-denied DND fail-open', async () => {
  const osa = await probeMacosCapabilities({
    env: { HOME: '/Users/tester' },
    whichFn: whichSet(['osascript']),
    fsExistsFn: () => false,
    fsReadFn: () => JSON.stringify({ data: [] }),
    spawnFn: makeSpawn({ code: 1 }).spawnFn,
  })
  assert.equal(osa.backend, 'osascript')
  assert.equal(osa.clickCapability, 'osascript-no-click')
  assert.equal(osa.hasTerminalNotifier, false)
  assert.equal(osa.hasOsascript, true)
  assert.equal(osa.hasAfplay, false)
  assert.equal(osa.hasSay, false)
  assert.deepEqual(osa.dndStatus, { active: false, source: 'focus-db', reason: null })
  assert.equal(osa.dndUnknownReason, null)

  const deniedErr = () => { const e = new Error('Operation not permitted'); e.code = 'EPERM'; throw e }
  const none = await probeMacosCapabilities({
    env: { HOME: '/Users/tester' },
    whichFn: () => null,
    fsExistsFn: () => false,
    fsReadFn: deniedErr,
    spawnFn: makeSpawn({ code: 1, stderr: 'domain does not exist' }).spawnFn,
  })
  assert.equal(none.backend, 'none')
  assert.equal(none.clickCapability, 'none')
  assert.equal(none.hasTerminalNotifier, false)
  assert.equal(none.hasOsascript, false)
  assert.equal(none.hasAfplay, false)
  assert.equal(none.hasSay, false)
  assert.deepEqual(none.dndStatus, { active: null, source: 'none', reason: 'tcc-denied' })
  assert.equal(none.dndUnknownReason, 'tcc-denied')
})

// ---------------------------------------------------------------- darwin live smoke

test('live macOS smoke: real detectMacosEnv + temp wav validation + escaping', { skip: process.platform !== 'darwin' }, () => {
  const info = detectMacosEnv({ env: process.env })
  assert.equal(typeof info.available, 'boolean')
  assert.ok(['terminal-notifier', 'osascript', 'none'].includes(info.backend))
  assert.equal(info.hasOsascript, existsSync('/usr/bin/osascript'))
  assert.equal(info.available, true)
  assert.equal(info.pickerBackend, 'osascript')
  assert.ok(info.dndSource === 'focus-db' || info.dndSource === 'defaults')

  const dir = mkdtempSync(join(tmpdir(), 'dsh-macos-smoke-'))
  try {
    const wav = join(dir, 'tone.wav')
    writeFileSync(wav, Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(40)]))
    const v = validateMacosAudioPath(wav)
    assert.equal(v.ok, true, 'real temp wav must validate: ' + v.error)
    assert.equal(v.path, wav)
    assert.equal(validateMacosAudioPath(join(dir, 'missing.wav')).ok, false)
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }

  assert.equal(escapeAppleScriptString('a"b\\c'), 'a\\"b\\\\c')
})
