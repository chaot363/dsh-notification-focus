// origin: gemini/p074-w1-2-security-redteam | 2026-12-30 | Wave 1-2 regression suite: CIDR/IPv6 SSRF, DNS lookup SSRF, external abort deadlock, per-attempt HMAC signing, secret redaction, diagnose.ps1 Mask-Text/BOM, action mailbox & VBS/crypto hardening

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

import {
  classifyHost,
  isPublicIpAddress,
  validateWebhookUrl,
  validateWebhookCustomHeaders,
} from '../webhook-contract.js'
import {
  sendWebhookNotification,
  createWebhookSender,
  computeDingtalkSign,
  computeFeishuSign,
} from '../webhook.js'
import { redactSecrets } from '../toast-text.js'
import { createApprovalFlow } from '../approval-flow.js'
import { createTokenVerifier } from '../pause-actions.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

// ---------------------------------------------------------------------------
// 1. Table-driven IPv4 CIDR + IPv6 SSRF classification & URL validation
// ---------------------------------------------------------------------------
test('webhook-contract: blocks extended IPv4 CIDRs and IPv6-embedded IPv4 forms', () => {
  const blockedCases = [
    ['100.64.0.1', 'private', 'https://100.64.0.1/hook'],
    ['100.127.255.254', 'private', 'https://100.127.255.254/hook'],
    ['192.0.0.1', 'private', 'https://192.0.0.1/hook'],
    ['198.18.0.1', 'private', 'https://198.18.0.1/hook'],
    ['198.19.255.254', 'private', 'https://198.19.255.254/hook'],
    ['240.0.0.1', 'private', 'https://240.0.0.1/hook'],
    ['255.255.255.255', 'private', 'https://255.255.255.255/hook'],
    ['::ffff:169.254.169.254', 'metadata', 'https://[::ffff:169.254.169.254]/hook'],
    ['::ffff:a9fe:a9fe', 'metadata', 'https://[::ffff:a9fe:a9fe]/hook'],
    ['::ffff:100.64.0.1', 'private', 'https://[::ffff:100.64.0.1]/hook'],
    ['64:ff9b::127.0.0.1', 'loopback', 'https://[64:ff9b::127.0.0.1]/hook'],
    ['64:ff9b::7f00:1', 'loopback', 'https://[64:ff9b::7f00:1]/hook'],
    ['64:ff9b::169.254.169.254', 'metadata', 'https://[64:ff9b::169.254.169.254]/hook'],
    ['2002:7f00:0001::1', 'loopback', 'https://[2002:7f00:0001::1]/hook'],
    ['2002:a9fe:a9fe::1', 'metadata', 'https://[2002:a9fe:a9fe::1]/hook'],
    ['2002:6440:0001::1', 'private', 'https://[2002:6440:0001::1]/hook'],
  ]

  for (const [host, expectedClass, url] of blockedCases) {
    assert.equal(classifyHost(host), expectedClass, `classifyHost(${host})`)
    assert.equal(isPublicIpAddress(host), false, `isPublicIpAddress(${host}) must be false`)
    const res = validateWebhookUrl(url)
    assert.equal(res.ok, false, `validateWebhookUrl(${url}) must fail`)
    assert.equal(res.error, 'private-host-blocked', `validateWebhookUrl(${url}) error`)
  }

  // Public IPs remain allowed
  assert.equal(classifyHost('8.8.8.8'), 'public')
  assert.equal(isPublicIpAddress('8.8.8.8'), true)
  assert.equal(isPublicIpAddress('2001:4860:4860::8888'), true)
  assert.equal(isPublicIpAddress('127.0.0.1', { allowLoopback: true }), true)
  assert.equal(isPublicIpAddress('example.com'), false)
  assert.equal(validateWebhookUrl('https://100.63.255.254/hook').ok, true)
  assert.equal(validateWebhookUrl('https://100.128.0.1/hook').ok, true)
  assert.equal(validateWebhookUrl('https://198.20.0.1/hook').ok, true)
})

// ---------------------------------------------------------------------------
// 2. C1 controls & non-Latin-1 header value rejection
// ---------------------------------------------------------------------------
test('webhook-contract: validateWebhookCustomHeaders rejects C1 controls and non-Latin-1 values', () => {
  const badValues = [
    'abc\u0080def',
    'abc\u0085def',
    'abc\u009Fdef',
    'token-中文',
    'emoji-🔥',
    'line\r\nbreak',
  ]
  for (const val of badValues) {
    const res = validateWebhookCustomHeaders({ 'X-Custom-Token': val })
    assert.equal(res.ok, false, `header value ${JSON.stringify(val)} must be rejected`)
    assert.equal(res.error, 'invalid-header-value')
  }
  const ok = validateWebhookCustomHeaders({ 'X-Custom-Token': 'ascii-ok-123!~' })
  assert.equal(ok.ok, true)
})

// ---------------------------------------------------------------------------
// 3. DNS resolution SSRF check in webhook.js
// ---------------------------------------------------------------------------
test('webhook: dnsLookupFn returning private/metadata/loopback IP blocks before fetchFn', async () => {
  const hostileResponses = [
    [{ address: '169.254.169.254', family: 4 }],
    [{ address: '100.64.0.10', family: 4 }],
    [{ address: '127.0.0.1', family: 4 }],
    [{ address: '93.184.216.34', family: 4 }, { address: '::ffff:169.254.169.254', family: 6 }],
    [{ address: '64:ff9b::127.0.0.1', family: 6 }],
    [{ address: '2002:7f00:0001::1', family: 6 }],
  ]

  for (const records of hostileResponses) {
    let fetchCalled = 0
    const res = await sendWebhookNotification({
      url: 'https://hooks.example.com/notify',
      title: 'Test',
      body: 'Body',
      maxRetries: 0,
      dnsLookupFn: async () => records,
      fetchFn: async () => {
        fetchCalled++
        return { ok: true, status: 200 }
      },
    })
    assert.equal(res.ok, false)
    assert.equal(res.error, 'private-host-blocked')
    assert.equal(fetchCalled, 0, 'fetchFn must never be invoked when DNS resolves to private/metadata IP')
  }

  // Public DNS resolution succeeds
  let okCalls = 0
  const okRes = await sendWebhookNotification({
    url: 'https://hooks.example.com/notify',
    title: 'Test',
    body: 'Body',
    maxRetries: 0,
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: async () => {
      okCalls++
      return { ok: true, status: 200 }
    },
  })
  assert.equal(okRes.ok, true)
  assert.equal(okCalls, 1)

  // Loopback DNS resolution permitted only when allowLoopbackHttp === true
  let loopbackCalls = 0
  const loopbackOk = await sendWebhookNotification({
    url: 'http://localhost:8080/hook',
    allowLoopbackHttp: true,
    maxRetries: 0,
    dnsLookupFn: async () => [{ address: '127.0.0.1', family: 4 }],
    fetchFn: async () => {
      loopbackCalls++
      return { ok: true, status: 200 }
    },
  })
  assert.equal(loopbackOk.ok, true)
  assert.equal(loopbackCalls, 1)
})

// ---------------------------------------------------------------------------
// 4. External abort on never-settling fetchFn resolves promptly (no deadlock)
// ---------------------------------------------------------------------------
test('webhook: external abort on never-settling fetchFn resolves promptly with pendingCount() === 0', async () => {
  const sender = createWebhookSender({ maxConcurrent: 1, maxQueue: 4, maxRetries: 0 })
  let fetchStarted
  const startedPromise = new Promise((r) => { fetchStarted = r })

  const p = sender.send({
    url: 'https://hooks.example.com/hang',
    timeoutMs: 60000,
    totalTimeoutMs: 60000,
    // Intentionally ignores AbortSignal and never settles
    fetchFn: () => {
      fetchStarted()
      return new Promise(() => {})
    },
  })

  await startedPromise
  assert.equal(sender.pendingCount(), 1)

  const t0 = Date.now()
  sender.clear()
  const res = await p
  const elapsed = Date.now() - t0

  assert.equal(res.ok, false)
  assert.equal(res.error, 'aborted')
  assert.equal(res.aborted, true)
  assert.equal(sender.pendingCount(), 0, 'sender slot must be freed after external abort')
  assert.ok(elapsed < 2000, `abort must resolve promptly without waiting for timeout (took ${elapsed}ms)`)
})

// ---------------------------------------------------------------------------
// 5. DingTalk & Feishu retry advances signing timestamp with nowFn
// ---------------------------------------------------------------------------
test('webhook: DingTalk and Feishu retries recompute signing timestamp and signature per attempt', async () => {
  // DingTalk
  {
    let clockMs = 1700000000000
    const seenUrls = []
    const secret = 'SEC-dingtalk-retry-secret'
    const res = await sendWebhookNotification({
      url: 'https://oapi.dingtalk.com/robot/send?access_token=abc',
      template: 'dingtalk',
      secret,
      title: 'Hello',
      maxRetries: 1,
      retryBaseMs: 100,
      jitterFn: () => 0,
      nowFn: () => clockMs,
      sleepFn: async (ms) => { clockMs += ms + 5000 },
      fetchFn: async (u) => {
        seenUrls.push(u)
        if (seenUrls.length === 1) return { ok: false, status: 500 }
        return { ok: true, status: 200, text: async () => '{"errcode":0}' }
      },
    })
    assert.equal(res.ok, true)
    assert.equal(seenUrls.length, 2)
    const u1 = new URL(seenUrls[0])
    const u2 = new URL(seenUrls[1])
    assert.notEqual(u1.searchParams.get('timestamp'), u2.searchParams.get('timestamp'))
    assert.notEqual(u1.searchParams.get('sign'), u2.searchParams.get('sign'))
    const expected2 = computeDingtalkSign(secret, Number(u2.searchParams.get('timestamp')))
    assert.equal(u2.searchParams.get('sign'), expected2.sign)
  }

  // Feishu
  {
    let clockMs = 1700000000000
    const seenBodies = []
    const secret = 'feishu-retry-secret'
    const res = await sendWebhookNotification({
      url: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
      template: 'feishu',
      secret,
      title: 'Hello',
      maxRetries: 1,
      retryBaseMs: 100,
      jitterFn: () => 0,
      nowFn: () => clockMs,
      sleepFn: async (ms) => { clockMs += ms + 5000 },
      fetchFn: async (_u, init) => {
        seenBodies.push(JSON.parse(init.body))
        if (seenBodies.length === 1) return { ok: false, status: 502 }
        return { ok: true, status: 200, text: async () => '{"code":0}' }
      },
    })
    assert.equal(res.ok, true)
    assert.equal(seenBodies.length, 2)
    assert.notEqual(seenBodies[0].timestamp, seenBodies[1].timestamp)
    assert.notEqual(seenBodies[0].sign, seenBodies[1].sign)
    const expected2 = computeFeishuSign(secret, Number(seenBodies[1].timestamp))
    assert.equal(seenBodies[1].sign, expected2.sign)
  }
})

// ---------------------------------------------------------------------------
// 6. redactSecrets expanded coverage & linear-time ReDoS safety
// ---------------------------------------------------------------------------
test('toast-text: redactSecrets covers Google, GitLab, AWS STS, Slack xox[abpre], Basic, JWT, and PEM headers', () => {
  const tokGoogle = 'AIzaSy' + 'A1234567890abcdefghijKLMNOP'
  const tokGitlab = ['glpat', 'abcdefghij1234567890'].join('-')
  const tokAwsSts = 'ASIA' + 'IOSFODNN7EXAMPLE'
  const tokSlackR = ['xoxr', '1234567890', 'abcdef'].join('-')
  const tokSlackE = ['xoxe', '1', 'MyTokenValue12345'].join('-')
  const fixtures = [
    ['google', `key ${tokGoogle} done`, tokGoogle],
    ['gitlab', tokGitlab, tokGitlab],
    ['aws-sts', tokAwsSts, tokAwsSts],
    ['slack-r', tokSlackR, tokSlackR],
    ['slack-e', tokSlackE, tokSlackE],
    ['basic', 'Authorization: Basic dXNlcjpzZWNyZXRwYXNz', 'dXNlcjpzZWNyZXRwYXNz'],
    ['jwt', 'tok eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c', 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'],
    ['pem-rsa', '-----BEGIN ' + 'RSA PRIVATE KEY-----\nabc', '-----BEGIN ' + 'RSA PRIVATE KEY-----'],
    ['pem-generic', '-----BEGIN ' + 'PRIVATE KEY-----', '-----BEGIN ' + 'PRIVATE KEY-----'],
  ]

  for (const [label, input, secret] of fixtures) {
    const out = redactSecrets(input)
    assert.equal(out.includes(secret), false, `${label}: secret must be redacted from ${out}`)
    assert.ok(out.includes('***'), `${label}: redacted output should contain ***`)
  }

  // Linear-time ReDoS smoke check on 50KB adversarial input
  const hostile = '-----BEGIN ' + 'A '.repeat(10000) + 'eyJ' + 'a'.repeat(10000)
  const t0 = Date.now()
  redactSecrets(hostile)
  assert.ok(Date.now() - t0 < 250, 'redactSecrets must remain linear-time on large adversarial input')
})

// ---------------------------------------------------------------------------
// 7. approval-flow rejects >2048B action file without reading/parsing body
// ---------------------------------------------------------------------------
test('approval-flow: onAction rejects >2048B action file before reading body', () => {
  const sandbox = mkdtempSync(join(tmpdir(), 'dsh-w12-approval-'))
  try {
    const actionFile = join(sandbox, 'dsh-notify-action.json')
    const token = 'a'.repeat(32)
    // Oversized valid JSON (> 2048 bytes)
    const oversized = JSON.stringify({
      v: 1,
      op: 'off',
      token,
      pad: 'x'.repeat(3000),
    })
    assert.ok(Buffer.byteLength(oversized, 'utf8') > 2048)
    writeFileSync(actionFile, oversized, 'utf8')

    let clickRecorded = 0
    let persisted = 0
    const host = {
      PAUSE_BUTTONS: true,
      APPROVAL_BUTTONS: true,
      CLICK_ENABLED: true,
      APPROVE_ENABLED: false,
      enabled: true,
      dirtySettingFields: new Set(),
      pauseVerifier: createTokenVerifier(),
      rejectStore: new Map(),
      approveStore: new Map(),
      rejectWaiters: new Map(),
      approveWaiters: new Map(),
      actionDiag: () => {},
      recordClickAction: () => { clickRecorded++ },
      persistSettings: () => { persisted++ },
      syncLinuxActionMonitor: () => {},
      dismissInAppApproval: () => {},
    }
    const flow = createApprovalFlow(host)
    const ctx = { effect: (fn) => { const d = fn(); return () => { if (typeof d === 'function') d() } } }
    const channel = flow.createActionChannel(ctx, {
      actionFile,
      watchFile: () => {},
      unwatchFile: () => {},
    })

    channel.onAction()
    assert.equal(host.enabled, true, 'oversized action file must not mutate enabled state')
    assert.equal(clickRecorded, 0, 'oversized action file must be rejected before processing')
    assert.equal(persisted, 0)
    assert.equal(existsSync(actionFile), true, 'oversized file should be ignored safely')
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 8. diagnose.ps1 Mask-Text, BOM, Section 9 DSH_NOTIFICATION_STATE_DIR & PS 5.1 check
// ---------------------------------------------------------------------------
test('diagnose.ps1: UTF-8 BOM, DSH_NOTIFICATION_STATE_DIR support, and Mask-Text scrubbing', () => {
  const buf = readFileSync(join(root, 'diagnose.ps1'))
  assert.equal(buf[0], 0xEF, 'diagnose.ps1 must have UTF-8 BOM byte 0')
  assert.equal(buf[1], 0xBB, 'diagnose.ps1 must have UTF-8 BOM byte 1')
  assert.equal(buf[2], 0xBF, 'diagnose.ps1 must have UTF-8 BOM byte 2')
  const text = buf.slice(3).toString('utf8')
  assert.ok(text.includes('DSH_NOTIFICATION_STATE_DIR'), 'Section 9 must respect $env:DSH_NOTIFICATION_STATE_DIR')

  if (process.platform === 'win32') {
    const psExe = resolve(process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    // Extract Mask-Text definition and test it in Windows PowerShell 5.1
    const startIdx = text.indexOf('function Mask-Text([string]$text)')
    const endIdx = text.indexOf('function Say([string]$text)')
    assert.ok(startIdx > 0 && endIdx > startIdx, 'Mask-Text function boundaries must exist')
    const maskFn = text.slice(startIdx, endIdx)

    const sampleInput = [
      'winPath=D:\\Users\\Alice\\Documents\\note.txt',
      'macPath=/Users/bob/Library/Logs/dsh.log',
      'linuxPath=/home/carol/.config/dsh',
      'rootPath=/root/.ssh/id_rsa',
      'hook=https://hooks.slack.com/services/T000/B000/XXXX',
      'opaque=https://example.com/p/AbCdEfGhIjKlMnOpQrStUvWx1234',
      'query=https://example.com/api?token=supersecret123',
      'auth=Bearer my-secret-bearer-token-999',
      'basic=Basic dXNlcjpwYXNzMTIz',
      'keys=' + [
        ['sk', 'live12345678'].join('-'),
        ['ghp', '1234567890abcdef'].join('_'),
        ['npm', 'abcdef123456'].join('_'),
        'AIzaSy' + 'A1234567890abcdefghijKLMNOP',
        'AKIA' + 'IOSFODNN7EXAMPLE',
        'ASIA' + 'IOSFODNN7EXAMPLE',
      ].join(' '),
      'json={"webhookSecret":"my-wh-secret","webhookUrl":"https://ntfy.sh/mytopic","authorization":"Bearer xyz123"}',
      'audio=D:\\Private\\Sounds\\chime-bell.wav',
    ].join('\n')

    const sandbox = mkdtempSync(join(tmpdir(), 'dsh-w12-diag-'))
    try {
      const harnessPath = join(sandbox, 'test-mask.ps1')
      const inputPath = join(sandbox, 'input.txt')
      writeFileSync(inputPath, sampleInput, 'utf8')
      const psScript = [
        '$script:MaskUser = "TestUser"',
        '$script:MaskHost = "TESTHOST"',
        '$script:MaskProfile = "C:\\Users\\TestUser"',
        maskFn,
        `$raw = [System.IO.File]::ReadAllText('${inputPath.replace(/'/g, "''")}', [System.Text.Encoding]::UTF8)`,
        'Mask-Text $raw',
      ].join('\n')
      // Write with UTF-8 BOM for PS 5.1
      writeFileSync(harnessPath, Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(psScript, 'utf8')]))
      const r = spawnSync(psExe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', harnessPath], {
        encoding: 'utf8',
        timeout: 20000,
      })
      assert.equal(r.status, 0, 'Mask-Text must execute cleanly in PS 5.1: ' + String(r.stderr))
      const out = r.stdout
      for (const leaked of [
        'Alice',
        'bob',
        'carol',
        '/root/',
        'hooks.slack.com',
        'AbCdEfGhIjKlMnOpQrStUvWx1234',
        'supersecret123',
        'my-secret-bearer-token-999',
        'dXNlcjpwYXNzMTIz',
        ['sk', 'live12345678'].join('-'),
        ['ghp', '1234567890abcdef'].join('_'),
        ['npm', 'abcdef123456'].join('_'),
        'AIzaSy' + 'A1234567890abcdefghijKLMNOP',
        'AKIA' + 'IOSFODNN7EXAMPLE',
        'ASIA' + 'IOSFODNN7EXAMPLE',
        'my-wh-secret',
        'ntfy.sh/mytopic',
        'xyz123',
        'D:\\Private\\Sounds',
      ]) {
        assert.equal(out.includes(leaked), false, `Mask-Text leaked "${leaked}" in:\n${out}`)
      }
      assert.ok(out.includes('chime-bell.wav'), 'custom audio basename should be preserved')
    } finally {
      rmSync(sandbox, { recursive: true, force: true })
    }
  }
})

// ---------------------------------------------------------------------------
// 9. Hardening invariants: notify-action-handler.ps1, notify-action-hidden.vbs, pause-actions.js
// ---------------------------------------------------------------------------
test('action mailbox, VBS quoting, and pause-actions crypto fallback invariants', () => {
  const handlerBuf = readFileSync(join(root, 'notify-action-handler.ps1'))
  const hasBom = handlerBuf.length >= 3 && handlerBuf[0] === 0xEF && handlerBuf[1] === 0xBB && handlerBuf[2] === 0xBF
  assert.equal(hasBom, false, 'notify-action-handler.ps1 must NOT have BOM')
  assert.equal(handlerBuf.filter((b) => b > 127).length, 0, 'notify-action-handler.ps1 must remain pure ASCII')
  const handlerText = handlerBuf.toString('utf8')
  assert.ok(handlerText.includes('ReparsePoint'), 'notify-action-handler.ps1 must check ReparsePoint')

  const vbsBuf = readFileSync(join(root, 'notify-action-hidden.vbs'))
  assert.equal(vbsBuf.filter((b) => b > 127).length, 0, 'notify-action-hidden.vbs must remain pure ASCII')
  const vbsText = vbsBuf.toString('utf8')
  assert.ok(vbsText.includes('chCode < 32 Or chCode = 127'), 'VBS must reject control characters')
  assert.ok(vbsText.includes('String(bsCount, "\\")'), 'VBS must double trailing backslashes')

  const pauseSrc = readFileSync(join(root, 'pause-actions.js'), 'utf8')
  assert.ok(pauseSrc.includes("from 'node:crypto'"), 'pause-actions.js must import randomBytes from node:crypto')
  assert.equal(pauseSrc.includes('Math.random'), false, 'pause-actions.js must not use Math.random()')
})
