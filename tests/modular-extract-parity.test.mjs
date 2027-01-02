// origin: lead/deepseek-v4.1-flash | 2026-12-26T17:52:01+08:00 | w072 模块化拆分回归：index.js 导出/__test 键集 100% 平价 + 三个纯模块直接导入与身份一致性
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as gating from '../gating-policy.js'
import * as toastText from '../toast-text.js'
import * as toastScript from '../toast-script.js'
import * as approvalFlowMod from '../approval-flow.js'
import * as routesMod from '../routes.js'
import * as deliveryMod from '../delivery.js'

process.env.DSH_NOTIFICATION_NO_TOAST = '1'
const index = await import('../index.js')
const T = index.__test

// 提取前基线（2026-12-26，HEAD a633aac）：Object.keys(mod).sort() / Object.keys(mod.__test).sort()
const EXPECTED_EXPORT_KEYS = [
  'TOAST_SUPPRESSED_EXIT',
  '__test',
  'apply',
  'buildTtsText',
  'createGenerationGate',
  'createLimiter',
  'errorSignature',
  'formatAuditLine',
  'gateTtsVoice',
  'identityFailureReason',
  'inject',
  'isSuppressedDelivery',
  'isUsableProbeState',
  'name',
  'normalizeInstalledVoices',
  'normalizeVoiceEntry',
  'pickTtsVoiceForLocale',
  'pickVoiceForLocale',
  'planExternalAudio',
  'resolveTtsGate',
  'resolveTtsVoice',
  'selectVoiceForLocale',
  'shouldReuseProbeShortcut',
  'shouldRunSetupAgain',
  'shouldSkipAsCompletion',
  'shouldSuppressRepeatedError',
  'summarizeVoiceListResult',
  'ttsCulturePrefixForLocale',
  'validatePlayableFile',
  'validatePlayableFileAsync',
]

const EXPECTED_TEST_KEYS = [
  'CLICK_ENABLED',
  'DEFAULT_AUDIO_MAP',
  'FOCUS_FRESH_MS',
  'SOUND_CHOICES',
  'SOUND_VOLUME',
  'TOAST_SCRIPT',
  'TOAST_SCRIPT_BASIC',
  'TOOL_ARGS_TTL_MS',
  'appendIidToActionUrl',
  'appendIidToActionsXml',
  'audioFor',
  'buildApprovalToast',
  'buildCompletionMeta',
  'buildToastTagAndGroup',
  'clampSoundVolume',
  'commandPreview',
  'createGenerationGate',
  'createLimiter',
  'currentActionInstanceId',
  'dedupeKey',
  'dismissInAppApproval',
  'dropPoisonedWaiters',
  'errorSignature',
  'focusFreshByMono',
  'format',
  'formatToolDigest',
  'formatTurnDuration',
  'isFocusFresh',
  'isFocusSuppressed',
  'isQuietNow',
  'isSnoozed',
  'isSubagent',
  'isTypeAllowed',
  'isUsableProbeState',
  'isValidCustomAudioPath',
  'lastClickAction',
  'listInstalledVoicesWithCulture',
  'makeApprovalAnswerer',
  'monotonicNow',
  'normalizeInstalledVoices',
  'onAction',
  'peekToolArgs',
  'pickVoiceForLocale',
  'priorityOf',
  'psEnv',
  'ptcPreview',
  'readJsonBody',
  'recordTurnTool',
  'rememberToolArgs',
  'resetProbeStateForTest',
  'resetVoiceCacheForTest',
  'resolveTtsVoice',
  'sanitizeForToast',
  'shouldNotify',
  'shouldNotifyNow',
  'shouldSkipAsCompletion',
  'shouldSuppressRepeatedError',
  'sliceCodePoints',
  'sliceUtf16Safe',
  'summarizeVoiceListResult',
  'toolArgs',
  'toolArgsKey',
  'toolArgsTombstones',
  'triggerApprove',
  'triggerReject',
  'trimChunkTail',
  'ttsCulturePrefixForLocale',
  'turnStats',
  'waitForStartupForTest',
  'xmlSafe',
]

// ── 1. 直接导入三个新模块（零依赖 index.js）与核心行为 ───────────────────────
test('gating-policy.js: 直接导入 + 核心纯函数行为', () => {
  assert.equal(gating.ERROR_COOLDOWN_MS, 60 * 1000)
  assert.equal(gating.FOCUS_FRESH_MS, 5 * 60 * 1000)
  assert.equal(typeof gating.monotonicNow(), 'number')

  const at = (h, m) => new Date(2026, 0, 1, h, m)
  assert.equal(gating.isQuietNow(at(23, 0), '22:00', '07:00'), true, '跨午夜静音内')
  assert.equal(gating.isQuietNow(at(6, 0), '22:00', '07:00'), true)
  assert.equal(gating.isQuietNow(at(12, 0), '22:00', '07:00'), false)
  assert.equal(gating.isQuietNow(at(23, 0), 'bogus', '07:00'), false, '非法配置 fail-open')
  assert.equal(gating.isQuietNow(at(12, 0), '12:00', '12:00'), false)
  assert.equal(gating.isQuietNow(at(23, 0), '25:00', '07:00'), false, '范围非法 fail-open')

  const now = Date.now()
  const focusPresent = { away: false, sessionId: 's1', at: now, atMono: gating.monotonicNow() }
  assert.equal(gating.shouldNotifyNow(now, focusPresent, false, 0, false, 's1'), false, '在场同会话抑制')
  assert.equal(gating.shouldNotifyNow(now, focusPresent, false, 0, false, 's2'), true, '看别的会话照弹')
  assert.equal(gating.shouldNotifyNow(now, focusPresent, true, 0, true, 's1'), false, '静音优先于 always')
  assert.equal(gating.shouldNotifyNow(now, focusPresent, false, now + 60000, true, 's1'), false, 'snooze 优先于 always')
  assert.equal(gating.shouldNotifyNow(now, focusPresent, false, 0, true, 's1'), true, 'always 反选焦点门控')
  const staleFocus = { away: false, sessionId: 's1', at: now, atMono: 1000 }
  assert.equal(gating.shouldNotifyNow(now, staleFocus, false, 0, false, 's1', 1000 + gating.FOCUS_FRESH_MS), true, '陈旧上报 fail-open')

  assert.equal(gating.shouldSkipAsCompletion('success', 's1', 2000, 1000, 5000), true)
  assert.equal(gating.shouldSkipAsCompletion('approval', 's1', 2000, 1000, 5000), false)
  assert.equal(gating.shouldSuppressRepeatedError('error', 1000, 2000), true)
  assert.equal(gating.shouldSuppressRepeatedError('error', 1000, 1000 + gating.ERROR_COOLDOWN_MS), false)
  assert.equal(gating.shouldSuppressRepeatedError('success', 1000, 2000), false)

  const sig1 = gating.errorSignature({ title: '出错 · X', subtitle: '一轮工作失败', body: 'FAILED abc12345 at 1234' })
  const sig2 = gating.errorSignature({ title: '出错 · X', subtitle: '一轮工作失败', body: 'failed def67890 at 5678' })
  assert.equal(sig1, sig2, '归一化后同签名')
  assert.notEqual(sig1, gating.errorSignature({ title: '出错 · Y', subtitle: '一轮工作失败', body: 'failed def67890 at 5678' }))

  let nextCalled = 0
  const answerer = gating.makeApprovalAnswerer(async () => { }, () => { })
  assert.equal(answerer({}, () => { nextCalled++; return 'next-ok' }), 'next-ok')
  assert.equal(nextCalled, 1)
})

test('toast-text.js: 直接导入 + 核心纯函数行为', () => {
  assert.equal(toastText.xmlSafe('a\u0000b\uD800c'), 'abc', '剔除 XML 非法字符和孤立代理项')
  assert.equal(toastText.sanitizeForToast('**hi**\n\u{1F600}'), 'hi', '去 markdown/emoji/换行')
  assert.equal(toastText.formatTurnDuration(500), '')
  assert.equal(toastText.formatTurnDuration(18_000), '18s')
  assert.equal(toastText.formatTurnDuration(135_000), '2m 15s')
  assert.equal(toastText.formatTurnDuration(3_660_000), '1h 1m')
  assert.equal(toastText.isSubagent({ header: { origin: 'subagent' } }), true)
  assert.equal(toastText.isSubagent({ header: { delegationDepth: 1 } }), true)
  assert.equal(toastText.isSubagent({ header: { origin: 'main', delegationDepth: 0 } }), false)
  assert.equal(toastText.isSubagent({}), false)
  assert.equal(toastText.sliceCodePoints('a\u{1F600}b', 2), 'a\u{1F600}')
  assert.equal(toastText.sliceUtf16Safe('abc', 10), 'abc')
  assert.equal(toastText.clampSoundVolume(150), 100)
  assert.equal(toastText.clampSoundVolume(-10), 0)
  assert.equal(toastText.formatToolDigest(new Map([['pwsh', 3], ['edit', 1]])), 'pwsh ×3, edit')
  assert.equal(toastText.buildCompletionMeta({ turnStartedAt: 1000, tools: new Map([['pwsh', 3]]) }, 136_000), '2m 15s · pwsh ×3')
  assert.equal(toastText.extractText({ content: [{ type: 'text', text: 'hi' }, { type: 'image' }] }), 'hi')
})

test('toast-script.js: 直接导入 + 静态模板/退出码辅助', () => {
  assert.equal(typeof toastScript.TOAST_SCRIPT, 'string')
  assert.ok(toastScript.TOAST_SCRIPT.includes('$env:DSH_TOAST_AUMID'))
  assert.ok(toastScript.TOAST_SCRIPT.includes('$notifier.Show($toast)'))
  assert.ok(toastScript.TOAST_SCRIPT.includes('exit 3'))
  assert.equal(toastScript.TOAST_SCRIPT, toastScript.TOAST_SCRIPT_BASIC)
  assert.equal(toastScript.TOAST_SUPPRESSED_EXIT, 3)
  assert.equal(toastScript.isSuppressedDelivery({ ok: false, code: 3 }), true)
  assert.equal(toastScript.isSuppressedDelivery({ ok: false, code: 1 }), false)
  assert.equal(toastScript.isSuppressedDelivery(null), false)
})

// ── 2. index.js 导出面 / __test 键集 100% 平价（提取前基线） ─────────────────
test('index.js named export keys are 100% identical to pre-extraction baseline', () => {
  assert.deepEqual(Object.keys(index).sort(), EXPECTED_EXPORT_KEYS)
})

test('index.js __test keys preserve 100% of pre-extraction baseline', () => {
  const actualKeys = new Set(Object.keys(T))
  const missing = EXPECTED_TEST_KEYS.filter((k) => !actualKeys.has(k))
  assert.deepEqual(missing, [], 'index.js __test must preserve all pre-extraction baseline keys')
  assert.deepEqual(Object.keys(T.format).sort(), ['formatApproval', 'formatCompletion', 'formatIdle', 'formatNeedsInput', 'formatTurnProblem'])
})

// ── 3. 重导出与 __test 绑定保持对象身份（不是复制实现） ─────────────────────
test('index.js 重导出与三个模块保持引用身份', () => {
  assert.equal(index.shouldSkipAsCompletion, gating.shouldSkipAsCompletion)
  assert.equal(index.shouldSuppressRepeatedError, gating.shouldSuppressRepeatedError)
  assert.equal(index.errorSignature, gating.errorSignature)
  assert.equal(index.TOAST_SUPPRESSED_EXIT, toastScript.TOAST_SUPPRESSED_EXIT)
  assert.equal(index.isSuppressedDelivery, toastScript.isSuppressedDelivery)
})

test('__test 绑定与三个模块保持引用身份', () => {
  const gatingBindings = {
    shouldNotify: 'shouldNotify',
    makeApprovalAnswerer: 'makeApprovalAnswerer',
    dedupeKey: 'dedupeKey',
    isQuietNow: 'isQuietNow',
    isSnoozed: 'isSnoozed',
    priorityOf: 'priorityOf',
    isFocusSuppressed: 'isFocusSuppressed',
    isTypeAllowed: 'isTypeAllowed',
    shouldSkipAsCompletion: 'shouldSkipAsCompletion',
    shouldSuppressRepeatedError: 'shouldSuppressRepeatedError',
    errorSignature: 'errorSignature',
    focusFreshByMono: 'focusFreshByMono',
    isFocusFresh: 'isFocusFresh',
    shouldNotifyNow: 'shouldNotifyNow',
    monotonicNow: 'monotonicNow',
  }
  for (const [key, modKey] of Object.entries(gatingBindings)) {
    assert.equal(T[key], gating[modKey], `__test.${key} 必须与 gating-policy.js 同引用`)
  }
  assert.equal(T.FOCUS_FRESH_MS, gating.FOCUS_FRESH_MS)

  const toastTextBindings = [
    'isSubagent', 'sanitizeForToast', 'xmlSafe', 'sliceCodePoints', 'sliceUtf16Safe',
    'clampSoundVolume', 'formatTurnDuration', 'formatToolDigest', 'buildCompletionMeta',
  ]
  for (const key of toastTextBindings) {
    assert.equal(T[key], toastText[key], `__test.${key} 必须与 toast-text.js 同引用`)
  }

  assert.equal(T.TOAST_SCRIPT, toastScript.TOAST_SCRIPT)
  assert.equal(T.TOAST_SCRIPT_BASIC, toastScript.TOAST_SCRIPT_BASIC)
  // 高层 format* 仍留在 index.js 且正常工作（依赖可变 effectiveLanguage / th）
  assert.equal(typeof T.format.formatCompletion, 'function')
  const dirty = '\u{1F3CB}\uFE0F **周三** \u{1F600}'
  const c = T.format.formatCompletion('MySession', dirty)
  assert.equal(c.kind, 'success')
  assert.ok(!c.body.includes('**'))
})

// ── 4. 两份清单均包含拆分模块且保持对齐 ─────────────────────────────────────
test('package.json 与 package.publish.json files 都包含全部 Host 模块', (t) => {
  const root = dirname(dirname(fileURLToPath(import.meta.url)))
  const local = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const pubPath = join(root, 'package.publish.json')
  const pub = existsSync(pubPath) ? JSON.parse(readFileSync(pubPath, 'utf8')) : null
  const requiredModules = ['gating-policy.js', 'toast-text.js', 'toast-script.js', 'webhook-contract.js', 'approval-flow.js', 'routes.js', 'delivery.js', 'digest-buffer.js', 'dsh-contract.js', 'event-router.js', 'linux/**', 'dismiss-toast.ps1']
  for (const f of requiredModules) {
    assert.ok(local.files.includes(f), 'package.json files missing ' + f)
    if (!pub) continue
    assert.ok(pub.files.includes(f), 'package.publish.json files missing ' + f)
  }
  if (pub) {
    const localSet = [...local.files].sort()
    const pubSet = pub.files.filter((f) => f !== 'LICENSE').sort()
    assert.equal(pub.files.length, 52, 'package.publish.json files must stay 52 entries')
    assert.deepEqual(localSet, pubSet, 'package.json and package.publish.json files must stay aligned')
  }
  if (!pub) t.diagnostic('package.publish.json absent (public mirror) - publish manifest assertions skipped')
})

// ── 5. Commit 2 拆分模块：直接导入 + 零环依赖 + apply 行数预算 ─────────────
test('approval-flow.js / routes.js / delivery.js: direct import + stable factory surface', () => {
  assert.equal(typeof approvalFlowMod.createApprovalFlow, 'function')
  assert.equal(typeof approvalFlowMod.takeWaiter, 'function')
  assert.equal(typeof approvalFlowMod.pushWaiter, 'function')
  assert.equal(typeof approvalFlowMod.dropPoisonedWaiters, 'function')
  assert.equal(typeof routesMod.registerRoutes, 'function')
  assert.equal(typeof deliveryMod.createDelivery, 'function')
  // waiter helpers are pure and usable standalone
  const m = new Map()
  const w = approvalFlowMod.pushWaiter(m, 'k', () => {}, 'owner-1')
  assert.equal(approvalFlowMod.unclaimedWaiters(m, 'k').length, 0)
  assert.equal(approvalFlowMod.takeWaiter(m, 'k', 'owner-1'), w)
  assert.equal(approvalFlowMod.takeWaiter(m, 'k', 'owner-1'), null)
})

test('extracted modules have zero circular imports and never import ./index.js', () => {
  const root = dirname(dirname(fileURLToPath(import.meta.url)))
  const graph = new Map()
  const routeModules = ['routes/presence.js', 'routes/config.js', 'routes/health.js', 'routes/media.js', 'routes/history.js']
  const files = ['index.js', 'approval-flow.js', 'routes.js', ...routeModules, 'delivery.js', 'dsh-contract.js', 'event-router.js', 'gating-policy.js', 'toast-text.js', 'toast-script.js', 'state-store.js', 'history-store.js', 'channel.js', 'health.js', 'regfix.js', 'selfcheck.js', 'identity.js', 'linux-notify.js', 'macos-notify.js', 'i18n.js', 'pause-actions.js', 'approval-actions.js', 'idle-prompt.js', 'system-dnd.js', 'webhook.js', 'webhook-contract.js', 'bytes-decode.js']
  for (const f of files) {
    const src = readFileSync(join(root, f), 'utf8')
    const inSubdir = f.includes('/')
    const imports = []
    for (const m of src.matchAll(/import\s+[^;]*?from\s+['"](\.\.?\/[^'"]+)['"]/g)) {
      const rel = m[1]
      if (inSubdir && rel.startsWith('../')) imports.push(rel.slice(3))
      else if (inSubdir && rel.startsWith('./')) imports.push('routes/' + rel.slice(2))
      else if (rel.startsWith('./')) imports.push(rel.slice(2))
    }
    for (const m of src.matchAll(/import\s*\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g)) {
      const rel = m[1]
      if (inSubdir && rel.startsWith('../')) imports.push(rel.slice(3))
      else if (inSubdir && rel.startsWith('./')) imports.push('routes/' + rel.slice(2))
      else if (rel.startsWith('./')) imports.push(rel.slice(2))
    }
    graph.set(f, [...new Set(imports)])
  }
  for (const extracted of ['approval-flow.js', 'routes.js', ...routeModules, 'delivery.js']) {
    assert.equal(graph.get(extracted).includes('index.js'), false, extracted + ' must not import index.js')
  }
  for (const rm of routeModules) {
    assert.equal(graph.get(rm).includes('routes.js'), false, rm + ' must not import routes.js')
  }
  // Extracted modules must not import each other at all (host wiring is injected).
  for (const [a, deps] of graph) {
    if (!['approval-flow.js', 'routes.js', 'delivery.js'].includes(a)) continue
    for (const b of ['approval-flow.js', 'routes.js', 'delivery.js']) {
      if (a !== b) assert.equal(deps.includes(b), false, a + ' must not import ' + b)
    }
  }
  // Full DFS acyclicity check across local module graph.
  const visiting = new Set()
  const visited = new Set()
  const visit = (node, chain) => {
    if (visiting.has(node)) assert.fail('circular import: ' + [...chain, node].join(' -> '))
    if (visited.has(node)) return
    visiting.add(node)
    for (const dep of graph.get(node) || []) {
      if (graph.has(dep)) visit(dep, [...chain, node])
    }
    visiting.delete(node)
    visited.add(node)
  }
  for (const f of files) visit(f, [])
})

test('apply() in index.js stays under the 1000-line budget', () => {
  const root = dirname(dirname(fileURLToPath(import.meta.url)))
  const src = readFileSync(join(root, 'index.js'), 'utf8')
  const start = src.indexOf('export function apply(')
  assert.ok(start >= 0, 'apply() not found')
  const startLine = src.slice(0, start).split('\n').length
  // Token-aware matching-brace scan (strings/comments/templates skipped).
  let i = src.indexOf('{', src.indexOf(') {', start))
  let depth = 0
  let endLine = startLine
  let line = startLine
  const n = src.length
  let prevSig = ''
  while (i < n) {
    const c = src[i], c2 = src[i + 1]
    if (c === '\n') { line++; i++; continue }
    if (c === '/' && c2 === '/') { const j = src.indexOf('\n', i); if (j < 0) break; i = j; continue }
    if (c === '/' && c2 === '*') { const j = src.indexOf('*/', i + 2); line += src.slice(i, j).split('\n').length - 1; i = j + 2; continue }
    if (c === "'" || c === '"' || c === '`') {
      const q = c; i++
      while (i < n) {
        if (src[i] === '\\') { i += 2; continue }
        if (src[i] === '\n') line++
        if (src[i] === q) { i++; break }
        i++
      }
      prevSig = 'str'; continue
    }
    if (c === '{') depth++
    else if (c === '}') { depth--; if (depth === 0) { endLine = line; break } }
    if (!/\s/.test(c)) prevSig = c
    i++
  }
  assert.ok(depth === 0 && endLine >= startLine, 'apply() end not found')
  const applyLines = endLine - startLine + 1
  assert.ok(applyLines <= 1000, 'apply() line count ' + applyLines + ' exceeds 1000-line budget')
})
