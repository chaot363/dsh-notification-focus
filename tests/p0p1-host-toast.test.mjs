process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import './_test-env.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const { DEFAULT_STATE, validateState, mergeDefaults } = await import('../state-store.js')
const { parseDndLine, createDndWatcher, getParentStartTimeUtcTicks, isDndGated } = await import('../system-dnd.js')
const { buildDiagnosticReport } = await import('../health.js')
const mod = await import('../index.js')
const T = mod.__test

const ps51 = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

function makeCtx() {
  const routes = new Map()
  const listeners = new Map()
  const disposers = []
  const ctx = {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
    effect(fn) {
      try {
        const d = fn()
        if (typeof d === 'function') disposers.push(d)
      } catch { /* ignore */ }
      return () => {}
    },
    logger: { warn() {}, error() {}, info() {}, debug() {} },
    webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => {} } },
    connection: { requestRejection: () => undefined },
    waterfall: async (_n, _p, next) => (next ? next() : []),
    inject() {},
  }
  const dispose = () => {
    for (const d of disposers.splice(0).reverse()) {
      try { d() } catch { /* ignore */ }
    }
  }
  const emit = (event, ...args) => {
    for (const fn of listeners.get(event) || []) fn(...args)
  }
  return { ctx, routes, emit, dispose }
}

function callRoute(routes, path, method, body) {
  const handler = routes.get(path)
  assert.ok(handler, 'route missing: ' + path)
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    let out = ''
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[String(k).toLowerCase()] = v },
      writeHead(c) { this.statusCode = c },
      end(chunk) { if (chunk) out += String(chunk); done({ status: this.statusCode, body: out, headers: this.headers }) },
    }
    Promise.resolve(handler(req, res)).catch((err) => done({ status: 500, body: String(err) }))
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
    req.emit('end')
  })
}

function writeMinimalWav(filePath) {
  // Valid minimal RIFF/WAVE header (44 bytes, 16-bit mono PCM silence).
  const buf = Buffer.alloc(44)
  buf.write('RIFF', 0, 'latin1')
  buf.writeUInt32LE(36, 4)
  buf.write('WAVE', 8, 'latin1')
  buf.write('fmt ', 12, 'latin1')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(8000, 24)
  buf.writeUInt32LE(16000, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'latin1')
  buf.writeUInt32LE(0, 40)
  writeFileSync(filePath, buf)
}

function assertPs51Parses(filePath) {
  const escaped = filePath.replace(/'/g, "''")
  const cmd = `$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${escaped}',[ref]$t,[ref]$e);if($e.Count){$e|%{$_.Message};exit 1}`
  const r = spawnSync(ps51, ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', timeout: 20000 })
  assert.equal(r.status, 0, `${filePath} failed PS 5.1 parse: ${r.stdout} ${r.stderr}`)
}

// ── 1. P0: stderrChunks cap ───────────────────────────────────────────────────
test('P0 stderrChunks: trimChunkTail caps accumulated bytes to tail (multi-chunk & single huge chunk)', () => {
  const chunks = []
  let bytes = 0
  const max = 16
  for (const s of ['abcdef', 'ghijkl', 'mnopqr', 'stuv']) {
    const b = Buffer.from(s)
    chunks.push(b)
    bytes = T.trimChunkTail(chunks, bytes + b.length, max)
  }
  assert.equal(bytes, max)
  assert.equal(Buffer.concat(chunks).toString('utf8'), 'ghijklmnopqrstuv')

  // Single oversized chunk keeps only the tail bytes in a copied buffer (does not retain huge backing slab).
  const huge = Buffer.alloc(16384, 0x41)
  Buffer.from('TAIL-END').copy(huge, 16384 - 8)
  const chunks2 = [huge]
  const bytes2 = T.trimChunkTail(chunks2, huge.length, 16)
  assert.equal(bytes2, 16)
  assert.equal(Buffer.concat(chunks2).length, 16)
  assert.ok(Buffer.concat(chunks2).toString('utf8').endsWith('TAIL-END'))
  assert.notEqual(chunks2[0].buffer, huge.buffer, 'tail slice must copy so huge buffer can be GCd')

  const src = readFileSync(resolve(root, 'index.js'), 'utf8')
  const start = src.indexOf('async function runToastScript(')
  const end = src.indexOf('async function deliver(', start)
  const body = src.slice(start, end)
  assert.ok(body.includes('TOAST_STDERR_MAX_BYTES'), 'runToastScript must enforce stderr cap')
  assert.ok(body.includes('trimChunkTail('), 'runToastScript must call trimChunkTail')
})

// ── 2. P0: uninstall-aumid.ps1 $removed accounting ───────────────────────────
test('P0 uninstall-aumid.ps1: records deleted icon.ico in $removed and stays UTF-8 with BOM', () => {
  const file = resolve(root, 'uninstall-aumid.ps1')
  const buf = readFileSync(file)
  assert.equal(buf[0], 0xef)
  assert.equal(buf[1], 0xbb)
  assert.equal(buf[2], 0xbf)
  const text = buf.slice(3).toString('utf8')
  assert.match(text, /Remove-Item -LiteralPath \$stableIcon -Force[\s\S]{0,80}\$removed\.Add\(\$stableIcon\)/)
  assertPs51Parses(file)
})

// ── 3. P0: dnd-state.ps1 -ParentStartTimeUtc & crossCheck ────────────────────
test('P0 system-dnd: getParentStartTimeUtcTicks computes valid .NET UTC ticks string', () => {
  const nowMs = Date.UTC(2026, 11, 24, 6, 0, 0)
  const ticks = getParentStartTimeUtcTicks(nowMs, 10)
  assert.match(ticks, /^[1-9]\d{17}$/)
  // 2026-12-24T05:59:50Z in .NET ticks
  const expected = 621355968000000000n + BigInt(nowMs - 10_000) * 10000n
  assert.equal(ticks, expected.toString())
  assert.equal(getParentStartTimeUtcTicks(NaN, 1), '')
  assert.equal(getParentStartTimeUtcTicks(nowMs, -1), '')
})

test('P0 system-dnd: createDndWatcher passes -ParentStartTimeUtc when provided and omits when invalid', () => {
  const calls = []
  const spawnFn = (_exe, args) => {
    calls.push(args)
    const c = new EventEmitter()
    c.stdout = new EventEmitter()
    c.stderr = new EventEmitter()
    c.kill = () => {}
    c.unref = () => {}
    return c
  }
  const w1 = createDndWatcher({
    spawn: spawnFn,
    scriptPath: 'dnd-state.ps1',
    parentPid: 99,
    parentStartTimeUtc: '639337200000000000',
  })
  w1.start()
  assert.equal(calls[0].includes('-ParentStartTimeUtc'), true)
  assert.equal(calls[0][calls[0].indexOf('-ParentStartTimeUtc') + 1], '639337200000000000')
  w1.stop()

  const w2 = createDndWatcher({
    spawn: spawnFn,
    scriptPath: 'dnd-state.ps1',
    parentPid: 99,
    parentStartTimeUtc: 'invalid',
  })
  w2.start()
  assert.equal(calls[1].includes('-ParentStartTimeUtc'), false)
  w2.stop()
})

test('P0 system-dnd & health: parseDndLine preserves crossCheck and buildDiagnosticReport exposes it', () => {
  const line = JSON.stringify({
    ok: true, source: 'wnf', active: true, level: 1,
    profile: null, error: null, at: 1797091182346, crossCheck: 'com-unrestricted',
  })
  const parsed = parseDndLine(line)
  assert.equal(parsed.crossCheck, 'com-unrestricted')
  assert.equal(isDndGated({ settingEnabled: true, dndState: parsed, kind: 'success' }), true)
  assert.equal(isDndGated({ settingEnabled: true, dndState: { ok: false, active: null, source: 'none', at: 1 }, kind: 'success' }), false)

  const reportWithout = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: 'ok' },
    probe: { setting: 'Enabled' },
    psOk: true,
  }, 'en')
  assert.ok(!reportWithout.includes('system DND probe:'))

  const reportWith = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: 'ok' },
    probe: { setting: 'Enabled' },
    psOk: true,
    dnd: parsed,
  }, 'en')
  assert.ok(reportWith.includes('system DND probe: active=true source=wnf crossCheck=com-unrestricted'))
})

test('P0 system-dnd Host wiring: passes parentStartTimeUtc and exposes crossCheck in /status and /export', async (t) => {
  const { ctx, routes, dispose } = makeCtx()
  const watchers = []
  mod.apply(ctx, {
    createDndWatcher(opts) {
      const w = { opts, start() {}, stop() {}, isRunning() { return true } }
      watchers.push(w)
      return w
    },
  })
  t.after(dispose)

  await callRoute(routes, '/api/dsh-notify/config', 'POST', { respectSystemDnd: true })
  assert.equal(watchers.length, 1)
  assert.match(String(watchers[0].opts.parentStartTimeUtc || ''), /^[1-9]\d{17}$/)

  watchers[0].opts.onState({
    ok: true, active: true, level: 1, profile: null, source: 'wnf',
    at: Date.now(), error: null, crossCheck: 'com-unrestricted',
  })

  const statusRes = await callRoute(routes, '/api/dsh-notify/status', 'GET')
  const statusJson = JSON.parse(statusRes.body)
  assert.equal(statusJson.dnd.crossCheck, 'com-unrestricted')

  const exportRes = await callRoute(routes, '/api/dsh-notify/export', 'POST')
  const exportJson = JSON.parse(exportRes.body)
  assert.ok(exportJson.text.includes('crossCheck=com-unrestricted'))

  await callRoute(routes, '/api/dsh-notify/config', 'POST', { respectSystemDnd: false })
})

// ── 4. P0: iid= param in toast action URLs ───────────────────────────────────
test('P0 iid=: helpers append iid once to dshnotify:// URLs and XML without touching dsh://open', () => {
  const iid = 'inst-abc.123'
  const url = 'dshnotify://act?op=open&t=' + 'a'.repeat(24) + '&k=sess-1'
  assert.equal(T.appendIidToActionUrl(url, iid), url + '&iid=' + iid)
  assert.equal(T.appendIidToActionUrl(url + '&iid=existing', iid), url + '&iid=existing')
  assert.equal(T.appendIidToActionUrl('dsh://open', iid), 'dsh://open')
  assert.equal(T.appendIidToActionUrl(url, 'bad id!'), url)

  const xml = '<actions>'
    + '<action activationType="protocol" arguments="dshnotify://act?op=reject&amp;t=' + 'b'.repeat(24) + '&amp;k=asked-1" content="Reject"/>'
    + '<action activationType="protocol" arguments="dsh://open" content="Open"/>'
    + '</actions>'
  const tagged = T.appendIidToActionsXml(xml, iid)
  assert.ok(tagged.includes('&amp;k=asked-1&amp;iid=' + iid + '"'))
  assert.ok(!tagged.includes('&amp;amp;'))
  assert.ok(tagged.includes('arguments="dsh://open"'))
})

test('P0 iid=: buildApprovalToast emits actionInstanceId on decision buttons and launch URL', async (t) => {
  const { ctx, routes, emit, dispose } = makeCtx()
  mod.apply(ctx)
  t.after(dispose)

  const iid = T.currentActionInstanceId
  assert.match(iid, /^[A-Za-z0-9_.-]{1,64}$/)
  await callRoute(routes, '/api/dsh-notify/config', 'POST', { approvalButtons: true, clickEnabled: true })
  emit('session/event', { id: 'sess-iid', header: { title: 'Test' } }, {
    type: 'approval/asked',
    data: { id: 'asked-iid-1', callId: 'call-iid-1', toolName: 'pwsh', reason: 'test' },
  })
  const built = T.buildApprovalToast('call-iid-1')
  assert.ok(built, 'expected buildApprovalToast result')
  assert.ok(built.actionsXml.includes('&amp;iid=' + iid), 'decision XML must include iid')
  assert.ok(built.launch.includes('&iid=' + iid), 'launch URL must include iid')
})

// ── 5. P1: Toast Tag / Group ─────────────────────────────────────────────────
test('P1 Tag/Group: buildToastTagAndGroup is deterministic, safe, <=64 chars, and distinguishes approval keys', () => {
  const a = T.buildToastTagAndGroup('error', 'sess-123')
  const b = T.buildToastTagAndGroup('error', 'sess-123')
  const c = T.buildToastTagAndGroup('error', 'sess-456')
  assert.deepEqual(a, b)
  assert.notEqual(a.tag, c.tag)
  assert.equal(a.group, 'dsh-notification')
  assert.match(a.tag, /^error-[a-f0-9]{16}$/)
  assert.equal(T.buildToastTagAndGroup('success', '').tag, 'success')

  const ap1 = T.buildToastTagAndGroup('approval', 'sess-123', 'key-1')
  const ap2 = T.buildToastTagAndGroup('approval', 'sess-123', 'key-2')
  assert.notEqual(ap1.tag, ap2.tag)
  assert.ok(ap1.tag.length <= 64)
})

test('P1 Tag/Group: send-toast.ps1 is pure ASCII no BOM, parses in PS 5.1, accepts -Tag/-Group and env fallback', () => {
  const file = resolve(root, 'send-toast.ps1')
  const buf = readFileSync(file)
  assert.equal(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false)
  assert.equal(buf.filter((b) => b > 127).length, 0)
  const text = buf.toString('utf8')
  assert.ok(text.includes('[string]$Tag = \'\''))
  assert.ok(text.includes('[string]$Group = \'\''))
  assert.ok(text.includes('$env:DSH_TOAST_TAG'))
  assert.ok(text.includes('$env:DSH_TOAST_GROUP'))
  assert.ok(text.includes('$toast.Tag = $tagSafe'))
  assert.ok(text.includes('$toast.Group = $groupSafe'))
  assert.ok(text.includes('Substring(0, 64)'))
  assertPs51Parses(file)
})

// ── 6. P1: Richer Completion Toast (duration + tool digest) ──────────────────
test('P1 completion meta: duration, tool digest, sanitization, backward compat, and 140-cp cap', () => {
  assert.equal(T.formatTurnDuration(500), '')
  assert.equal(T.formatTurnDuration(18_000), '18s')
  assert.equal(T.formatTurnDuration(120_000), '2m')
  assert.equal(T.formatTurnDuration(135_000), '2m 15s')
  assert.equal(T.formatTurnDuration(3_660_000), '1h 1m')

  const digest = T.formatToolDigest(new Map([['pwsh', 3], ['edit', 1], ['read_file', 2], ['grep', 1]]))
  assert.equal(digest, 'pwsh ×3, read_file ×2, edit')

  const meta = T.buildCompletionMeta({ turnStartedAt: 1000, tools: new Map([['pwsh', 3], ['edit', 1]]) }, 136_000)
  assert.equal(meta, '2m 15s · pwsh ×3, edit')

  // Backward compatibility: no meta keeps exact body.
  const plain = T.format.formatCompletion('MySession', 'Done writing report.')
  assert.equal(plain.body, 'Done writing report.')

  // With meta: concise prefix + sanitized excerpt, <=140 codepoints.
  const rich = T.format.formatCompletion('MySession', 'x'.repeat(200), meta)
  assert.ok(rich.body.startsWith('2m 15s · pwsh ×3, edit · '), rich.body)
  assert.ok(Array.from(rich.body).length <= 140, 'length=' + Array.from(rich.body).length)

  const richObj = T.format.formatCompletion('MySession', '**OK** \u{1F600}', { turnStartedAt: 1000, tools: new Map([['pwsh', 2]]), now: 19_000 })
  assert.ok(richObj.body.includes('18s · pwsh ×2'))
  assert.ok(richObj.body.includes('OK'))
  assert.ok(!richObj.body.includes('**'))
})

test('P1 completion meta: session/event tracks turn/start + tools and clears on turn/end & session/disposed', async (t) => {
  const { ctx, emit, dispose } = makeCtx()
  mod.apply(ctx)
  t.after(dispose)

  const sid = 'sess-turn-stats'
  const session = { id: sid, header: { title: 'Stats' } }
  emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  emit('session/event', session, { type: 'tool/call', data: { callId: 'c1', name: 'pwsh', arguments: '{}' } })
  emit('session/event', session, { type: 'tool/call', data: { callId: 'c2', name: 'pwsh', arguments: '{}' } })
  emit('session/event', session, { type: 'tool/ptc-dispatch-start', data: { subCallId: 'p1', name: 'edit', arguments: '{}' } })
  const rec = T.turnStats.get(sid)
  assert.ok(rec, 'turnStats should track session')
  assert.equal(rec.tools.get('pwsh'), 2)
  assert.equal(rec.tools.get('edit'), 1)

  emit('session/event', session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'interrupted' } } })
  assert.equal(T.turnStats.has(sid), false, 'turn/end must clean up turnStats')

  emit('session/event', session, { type: 'turn/start', data: { turn: 2 } })
  assert.equal(T.turnStats.has(sid), true)
  emit('session/disposed', session)
  assert.equal(T.turnStats.has(sid), false, 'session/disposed must clean up turnStats')

  emit('session/event', session, { type: 'turn/start', data: { turn: 3 } })
  assert.equal(T.turnStats.has(sid), true)
  dispose()
  assert.equal(T.turnStats.size, 0, 'dispose must clear turnStats')
})

// ── 7. P1: pick-audio.ps1 & POST /api/dsh-notify/pick-audio ──────────────────
test('P1 pick-audio: script is pure ASCII no BOM, parses in PS 5.1, and is in package.publish.json (semver aligned with package.json)', () => {
  const file = resolve(root, 'pick-audio.ps1')
  assert.ok(existsSync(file))
  const buf = readFileSync(file)
  assert.equal(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false)
  assert.equal(buf.filter((b) => b > 127).length, 0)
  const text = buf.toString('utf8')
  assert.ok(text.includes('OpenFileDialog'))
  assert.ok(text.includes('Audio Files (*.wav;*.mp3;*.m4a;*.wma;*.aac;*.flac;*.ogg;*.opus)|*.wav;*.mp3;*.m4a;*.wma;*.aac;*.flac;*.ogg;*.opus'))
  assertPs51Parses(file)

  const pubPath = resolve(root, 'package.publish.json')
  const pkgPath = resolve(root, 'package.json')
  const pub = JSON.parse(readFileSync(existsSync(pubPath) ? pubPath : pkgPath, 'utf8'))
  assert.match(pub.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/)
  assert.ok(pub.files.includes('pick-audio.ps1'))
  if (existsSync(pubPath)) {
    const local = JSON.parse(readFileSync(pkgPath, 'utf8'))
    assert.equal(pub.version, local.version, 'package.publish.json version must match package.json')
    assert.ok(local.files.includes('pick-audio.ps1'), 'package.json files must also include pick-audio.ps1')
  }
})

test('P1 pick-audio route: auth gate, method guard, NO_TOAST guard, validation, and single-flight', async (t) => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-pick-audio-'))
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }))
  const goodWav = join(tmpDir, 'ok.wav')
  const fakeWav = join(tmpDir, 'fake.wav')
  const badExt = join(tmpDir, 'bad.txt')
  writeMinimalWav(goodWav)
  writeFileSync(fakeWav, 'not a real wav')
  writeFileSync(badExt, 'hello')

  // Unauthenticated context must fail-closed 403.
  const deniedCtx = makeCtx()
  deniedCtx.ctx.connection = { requestRejection: () => 403 }
  mod.apply(deniedCtx.ctx)
  const denied = await callRoute(deniedCtx.routes, '/api/dsh-notify/pick-audio', 'POST')
  assert.equal(denied.status, 403)
  deniedCtx.dispose()

  // NO_TOAST=1 without hook returns cancelled without opening WinForms.
  const noToastCtx = makeCtx()
  mod.apply(noToastCtx.ctx)
  const getMethod = await callRoute(noToastCtx.routes, '/api/dsh-notify/pick-audio', 'GET')
  assert.equal(getMethod.status, 405)
  const guarded = await callRoute(noToastCtx.routes, '/api/dsh-notify/pick-audio', 'POST')
  assert.equal(guarded.status, 200)
  assert.deepEqual(JSON.parse(guarded.body), { ok: true, cancelled: true })
  noToastCtx.dispose()

  // Hooked cases + single-flight guard.
  let nextResult = async () => ({ ok: true, path: goodWav })
  const { ctx, routes, dispose } = makeCtx()
  mod.apply(ctx, { pickAudio: () => nextResult() })
  t.after(dispose)

  const okRes = JSON.parse((await callRoute(routes, '/api/dsh-notify/pick-audio', 'POST')).body)
  assert.deepEqual(okRes, { ok: true, path: goodWav })

  nextResult = async () => ({ ok: true, cancelled: true })
  assert.deepEqual(JSON.parse((await callRoute(routes, '/api/dsh-notify/pick-audio', 'POST')).body), { ok: true, cancelled: true })

  nextResult = async () => ({ ok: true, path: fakeWav })
  assert.equal(JSON.parse((await callRoute(routes, '/api/dsh-notify/pick-audio', 'POST')).body).ok, false)

  nextResult = async () => ({ ok: true, path: badExt })
  assert.equal(JSON.parse((await callRoute(routes, '/api/dsh-notify/pick-audio', 'POST')).body).ok, false)

  nextResult = async () => ({ ok: true, path: `${tmpDir}\\sub\\..\\ok.wav` })
  assert.equal(JSON.parse((await callRoute(routes, '/api/dsh-notify/pick-audio', 'POST')).body).ok, false)

  nextResult = async () => ({ ok: true, path: '\\\\server\\share\\x.wav' })
  assert.equal(JSON.parse((await callRoute(routes, '/api/dsh-notify/pick-audio', 'POST')).body).ok, false)

  // Single-flight guard.
  let release
  nextResult = () => new Promise((r) => { release = () => r({ ok: true, path: goodWav }) })
  const p1 = callRoute(routes, '/api/dsh-notify/pick-audio', 'POST')
  await new Promise((r) => setImmediate(r))
  const busy = await callRoute(routes, '/api/dsh-notify/pick-audio', 'POST')
  assert.equal(busy.status, 409)
  assert.equal(JSON.parse(busy.body).error, 'picker-busy')
  release()
  assert.deepEqual(JSON.parse((await p1).body), { ok: true, path: goodWav })
})

// ── 8. P1: soundVolume persistence & play-file.ps1 -Volume ───────────────────
test('P1 soundVolume: state-store defaults, clamping, rounding, and config GET/POST persistence', async (t) => {
  assert.equal(DEFAULT_STATE.soundVolume, 100)
  assert.equal(mergeDefaults({}).soundVolume, 100)
  assert.equal(mergeDefaults({ soundVolume: 0 }).soundVolume, 0)
  assert.equal(validateState({ soundVolume: 150 }).soundVolume, 100)
  assert.equal(validateState({ soundVolume: -10 }).soundVolume, 0)
  assert.equal(validateState({ soundVolume: 42.6 }).soundVolume, 43)
  assert.equal(validateState({ soundVolume: '50' }).soundVolume, undefined)
  assert.equal(validateState({ soundVolume: true }).soundVolume, undefined)
  assert.equal(validateState({ soundVolume: NaN }).soundVolume, undefined)

  const { ctx, routes, dispose } = makeCtx()
  mod.apply(ctx)
  t.after(dispose)

  const post1 = JSON.parse((await callRoute(routes, '/api/dsh-notify/config', 'POST', { soundVolume: 140 })).body)
  assert.equal(post1.soundVolume, 100)
  const post2 = JSON.parse((await callRoute(routes, '/api/dsh-notify/config', 'POST', { soundVolume: 37.4 })).body)
  assert.equal(post2.soundVolume, 37)
  const get1 = JSON.parse((await callRoute(routes, '/api/dsh-notify/config', 'GET')).body)
  assert.equal(get1.soundVolume, 37)
  const persisted = JSON.parse(readFileSync(join(process.env.DSH_NOTIFICATION_STATE_DIR, 'settings.json'), 'utf8'))
  assert.equal(persisted.soundVolume, 37)

  const post3 = JSON.parse((await callRoute(routes, '/api/dsh-notify/config', 'POST', { soundVolume: -5 })).body)
  assert.equal(post3.soundVolume, 0)
})

test('P1 soundVolume: play-file.ps1 accepts [double]$Volume, clamps [0.0,1.0], stays pure ASCII no BOM, parses in PS 5.1', () => {
  const file = resolve(root, 'play-file.ps1')
  const buf = readFileSync(file)
  assert.equal(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false)
  assert.equal(buf.filter((b) => b > 127).length, 0)
  const text = buf.toString('utf8')
  assert.ok(text.includes('[double]$Volume = 1.0'))
  assert.ok(text.includes('[Math]::Max(0.0, [Math]::Min(1.0, $vol))'))
  assert.ok(text.includes('$player.Volume = $vol'))
  assertPs51Parses(file)

  const idxSrc = readFileSync(resolve(root, 'index.js'), 'utf8') + '\n' + readFileSync(resolve(root, 'delivery.js'), 'utf8')
  assert.ok(idxSrc.includes("['-Volume', String(vol)]"), 'host must pass -Volume to play-file.ps1')
})
