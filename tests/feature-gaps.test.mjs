// origin: opencode-agent/hy4-flash-free | 2026-11-27T10:30:00+08:00 | 四项缺口集成守卫：批准/跳会话/历史/TTS 与自定义音的接线
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (name) => readFileSync(join(root, name), 'utf8')
const host = ['index.js', 'approval-flow.js', 'routes.js', 'routes/presence.js', 'routes/config.js', 'routes/health.js', 'routes/media.js', 'routes/history.js', 'delivery.js'].map(read).join('\n')
const client = read('client.js')
const state = read('state-store.js')
const pkg = JSON.parse(read('package.json'))
const PUBLISH_MANIFEST = join(root, 'package.publish.json')
// 公开仓里没有 package.publish.json（它只存在于源码仓），缺失时跳过与之相关的断言。
const pub = existsSync(PUBLISH_MANIFEST) ? JSON.parse(readFileSync(PUBLISH_MANIFEST, 'utf8')) : null

test('gap 2: in-toast approve stays inside the original waterfall', () => {
  assert.ok(host.includes("return 'allowed-once'"))
  assert.ok(host.includes('validateApproveAction('))
  assert.ok(host.includes('APPROVE_TOKEN_TTL_MS'))
  assert.ok(host.includes('approveStore.issue('))
  assert.ok(host.includes('parseApproveActionFile(raw)'))
  // issue2: 尾参扩展 (callId, raw, sessionId, origin, toolName) 后等价更新（旧两参子串无法原样保留，行为断言不变）
  assert.ok(host.includes("rememberToolArgs(event.data?.callId, event.data?.arguments, session?.id, 'direct', event.data?.name)"))
  // 修复：waiter 必须无条件创建，否则 6s 宽限内点击承诺被丢弃、批准点了无效
  // F1：创建时带 owner 记录（同一 promise 语义不变），不按裸 callId 共享 resolve。
  assert.ok(host.includes('const grant = new Promise((resolve) => { pushWaiter(h.approveWaiters, waiterKey, resolve, askedId || null) })'))
  assert.ok(!host.includes('approveEnabledFor'))
  // 修复：看不到实际命令就不签发批准令牌
  assert.ok(host.includes('preview && argsRec'))
  // 默认退回导航/拒绝：批准是独立高级开关，未开启时不签发令牌、toast 无批准按钮
  assert.ok(host.includes('let APPROVE_ENABLED ='))
  assert.ok(host.includes('if (binding && h.APPROVE_ENABLED && (waiterRestorable(h.approveWaiters) || hasRealCallId))'), '批准签票除双开关外还要求 waiter 可兑现或有真实 callId（死角审查）')
  assert.ok(host.includes('!h.APPROVE_ENABLED'))
  assert.ok(state.includes('approveEnabled: false'))
  assert.ok(client.includes('approveEnabled: s.approveEnabled'))
  assert.ok(client.includes('风险须知'))
  assert.ok(!host.includes('ctx.approval.decide('))
  assert.ok(!host.includes('ctx.approval.request('))
  // 拿不到参数就不签批准令牌：builder 在没有 binding 时不产生批准按钮
  // i18n P3-5：尾参追加 locale 快照（按钮语言随 pending 记录语言），无 binding 不产生批准按钮语义不变
  assert.ok(host.includes('buildDecisionActionXml({ askedId, token, approveToken, binding, locale: loc })'))
})

test('gap 3: notification body click can queue a specific session', () => {
  assert.ok(host.includes("path: h.NAVIGATE_PATH"))
  assert.ok(host.includes("pendingNavigation.sessionId = key"))
  assert.ok(host.includes('dshnotify://act?op=open&t='))
  // 修复：所有通知类型都在 deliverTyped 统一生成 launch，不只审批
  assert.ok(host.includes('h.CLICK_ENABLED && !rest.launch'))
  assert.ok(host.includes("rest.launch = 'dshnotify://act?op=open&t='"))
  // 修复：uiWorkspace 不再硬 inject，改为惰性取，避免缺服务时整个 client 停摆
  assert.ok(client.includes('function openSessionSafe('))
  // inject 必须用数组形式：DSH ModuleLoader 不认 {required, optional} 对象形式，
  // 对象形式会让整个 client 永久 pending（2026-12-11 真机复验：两处设置入口都不注册）
  // locale 已真机实证在位（2026-12-16，HANDOFF §0.3.49）：数组含 locale，形状仍为数组
  assert.ok(client.includes("inject: ['sessions', 'slots', 'locale']"))
  assert.ok(!client.includes("inject: { required: []"))
  assert.ok(!client.includes("inject: ['sessions', 'slots', 'uiWorkspace']"))
  // dsh://open cannot carry a sessionId; the fallback must still exist
  assert.ok(host.includes("launch || 'dsh://open'"))
  // 点击 dshnotify op=open 只写动作文件；handler 必须用固定的 dsh://open 激活窗口
  const handler = read('notify-action-handler.ps1')
  assert.ok(handler.includes("Start-Process -FilePath 'dsh://open'"), 'focus-on-open missing in handler')
  assert.ok(!/Start-Process\s+\$/.test(handler), 'URL values must never be executed')
})

test('gap 4: history is local-only, fixed-template and queryable', () => {
  assert.ok(host.includes('createHistoryStore()'))
  assert.ok(host.includes('void h.historyStore.add('))
  // 复查修复：启动时必须 load()，否则重启后历史被下一条通知覆盖、保留期失效
  assert.ok(host.includes('.then(() => historyStore.load())'))
  assert.ok(host.includes('path: h.HISTORY_PATH'))
  assert.ok(host.includes("body.op !== 'clear'"))
  assert.ok(client.includes('HISTORY_ROUTE'))
  assert.ok(client.includes('清空历史'))
  assert.ok(!client.includes('historyItems.map(it => it.body'))
})

test('gap 6: TTS and custom audio are opt-in side channels', () => {
  assert.ok(host.includes("SPEAK_SCRIPT = fileURLToPath(new URL('./speak.ps1'"))
  assert.ok(host.includes("PLAY_FILE_SCRIPT = fileURLToPath(new URL('./play-file.ps1'"))
  assert.ok(host.includes('spawnExternalAudio(opts,'))
  assert.ok(host.includes('DSH_NOTIFICATION_TTS_TEXT'))
  assert.ok(host.includes('DSH_NOTIFICATION_AUDIO_FILE'))
  assert.ok(host.includes('existsSync(h.PLAY_FILE_SCRIPT)'))
  assert.ok(host.includes('existsSync(h.SPEAK_SCRIPT)'))
  assert.ok(host.includes('skipTypeFilter: true'), 'idle notice must use deliverTyped for history/TTS')
  assert.ok(host.includes("path: h.VOICES_PATH"))
  assert.ok(client.includes('ttsEnabled: s.ttsEnabled'))
  assert.ok(client.includes('customSounds: s.customSounds'))
})

test('settings state merge keeps async-loaded fields (settings white-screen regression)', () => {
  // CONFIG_ROUTE 的 setState 必须合并旧 state，不能整体替换掉 voices/historyItems，
  // 否则渲染里的 .map 会抛 "Cannot read properties of undefined (reading 'map')"。
  assert.ok(client.includes('.then(d => {'), 'CONFIG_ROUTE still loads in a then block')
  assert.ok(client.includes('setState(s => {'), 'setState must merge into old state (function form)')
  assert.ok(client.includes('voices: Array.isArray(s.voices) ? s.voices : []'))
  assert.ok(client.includes('historyItems: Array.isArray(s.historyItems) ? s.historyItems : []'))
  assert.ok(client.includes('SafeSettingsView'))
  assert.ok(host.includes('RENDER_ERROR_PATH'))
})

test('子进程绝对路径 + 鉴权缺失 fail-closed + 令牌同一时钟（C1-2 F2/F3/F4）', () => {
  assert.ok(host.includes("const POWERSHELL_EXE = join(SYSTEM_ROOT"))
  assert.ok(!/spawn\('powershell\.exe'/.test(host), '不得裸名 spawn powershell.exe（cwd 劫持）')
  assert.ok(!/spawn\('reg\.exe'/.test(host), '不得裸名 spawn reg.exe')
  assert.ok(!/spawn\('explorer\.exe'/.test(host), '不得裸名 spawn explorer.exe')
  assert.ok(host.includes('const gateRequest'), '鉴权必须收敛到 gateRequest 双版本围栏')
  assert.ok(host.includes("return mode === 'webserver' ? undefined : 403"), '未知内核时所有本地路由必须 403（fail-closed）')
  assert.ok(host.includes('h.navVerifier.consume(parsed.token, monotonicNow())'), '导航票签发/消费同一时钟')
  assert.ok(host.includes('verifier: h.actionVerifier, now: monotonicNow()'), '暂停动作票签发/消费同一时钟')
})

test('dispose 后异步启动链不再继续（自检/首装体检有 disposed 守卫）', () => {
  assert.ok(host.includes('disposed ? undefined : ensureNotificationReady'))
  assert.ok(host.includes('disposed ? undefined : firstRunSetup'))
})

test('startup write race is fixed by deferring saves until the disk snapshot is read', () => {
  assert.ok(host.includes('let settingsReady = Promise.resolve()'))
  assert.ok(host.includes('return settingsReady.then(() => {'))
  assert.ok(host.includes('settingsReady = settingsStore.load(envBaseline)'))
})

test('settings schema persists every new field', () => {
  for (const field of ['approveEnabled', 'ttsEnabled', 'ttsVoice', 'customSounds', 'historyEnabled']) {
    assert.ok(state.includes(field), 'state-store missing ' + field)
    assert.ok(host.includes(field), 'index.js missing ' + field)
    assert.ok(client.includes(field), 'client.js missing ' + field)
  }
})

test('P1 dual-instance: sounds/customSounds leaf-level delta on client + merge on host', () => {
  // client 只发变更子键（整对象发会把另一实例的改动整包回滚）
  assert.ok(client.includes("k === 'sounds' || k === 'customSounds'"), 'changedFields must leaf-diff nested objects')
  assert.ok(client.includes("leaf[sub] = ''"), 'cleared leaf must be sent as empty string')
  // host customSounds 合并语义：未出现的子键保留、空串删键
  assert.ok(host.includes("{ ...CUSTOM_SOUNDS }"), 'host must merge customSounds onto current, not replace')
  assert.ok(host.includes("delete next[k]"), 'empty leaf deletes only that key')
})

test('both manifests ship every runtime file added for the gaps', (t) => {
  // B4/B5 新增的运行时文件也必须进两份 manifest（漏了 = 发布包缺文件，安装后功能静默失效）
  const required = ['history-store.js', 'speak.ps1', 'play-file.ps1', 'system-dnd.js', 'dnd-state.ps1']
  for (const file of required) {
    assert.ok(pkg.files.includes(file), 'package.json missing ' + file)
  }
  if (!pub) { t.skip('package.publish.json absent (public mirror) - publish manifest assertions skipped'); return }
  for (const file of required) {
    assert.ok(pub.files.includes(file), 'package.publish.json missing ' + file)
  }
})
