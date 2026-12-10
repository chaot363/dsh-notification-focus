// origin: opencode-agent/hy4-flash-free | 2026-11-27T10:30:00+08:00 | 四项缺口集成守卫：批准/跳会话/历史/TTS 与自定义音的接线
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (name) => readFileSync(join(root, name), 'utf8')
const host = read('index.js')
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
  assert.ok(host.includes('const grant = new Promise((resolve) => { approvers.push(resolve) })'))
  assert.ok(!host.includes('approveEnabledFor'))
  // 修复：看不到实际命令就不签发批准令牌
  assert.ok(host.includes('preview && argsRec'))
  // 默认退回导航/拒绝：批准是独立高级开关，未开启时不签发令牌、toast 无批准按钮
  assert.ok(host.includes('let APPROVE_ENABLED ='))
  assert.ok(host.includes('if (binding && APPROVE_ENABLED)'))
  assert.ok(host.includes('!APPROVE_ENABLED'))
  assert.ok(state.includes('approveEnabled: false'))
  assert.ok(client.includes('approveEnabled: s.approveEnabled'))
  assert.ok(client.includes('风险须知'))
  assert.ok(!host.includes('ctx.approval.decide('))
  assert.ok(!host.includes('ctx.approval.request('))
  // 拿不到参数就不签批准令牌：builder 在没有 binding 时不产生批准按钮
  assert.ok(host.includes('buildDecisionActionXml({ askedId, token, approveToken, binding })'))
})

test('gap 3: notification body click can queue a specific session', () => {
  assert.ok(host.includes("path: NAVIGATE_PATH"))
  assert.ok(host.includes("pendingNavigation.sessionId = key"))
  assert.ok(host.includes('dshnotify://act?op=open&t='))
  // 修复：所有通知类型都在 deliverTyped 统一生成 launch，不只审批
  assert.ok(host.includes('if (CLICK_ENABLED && !rest.launch'))
  assert.ok(host.includes("rest.launch = 'dshnotify://act?op=open&t='"))
  // 修复：uiWorkspace 不再硬 inject，改为惰性取，避免缺服务时整个 client 停摆
  assert.ok(client.includes('function openSessionSafe('))
  assert.ok(client.includes("inject: ['sessions', 'slots']"))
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
  assert.ok(host.includes('void historyStore.add('))
  // 复查修复：启动时必须 load()，否则重启后历史被下一条通知覆盖、保留期失效
  assert.ok(host.includes('.then(() => historyStore.load())'))
  assert.ok(host.includes('path: HISTORY_PATH'))
  assert.ok(host.includes("body.op !== 'clear'"))
  assert.ok(client.includes('HISTORY_ROUTE'))
  assert.ok(client.includes('清空历史'))
  assert.ok(!client.includes('historyItems.map(it => it.body'))
})

test('gap 6: TTS and custom audio are opt-in side channels', () => {
  assert.ok(host.includes("SPEAK_SCRIPT = fileURLToPath(new URL('./speak.ps1'"))
  assert.ok(host.includes("PLAY_FILE_SCRIPT = fileURLToPath(new URL('./play-file.ps1'"))
  assert.ok(host.includes('spawnExternalAudio(opts)'))
  assert.ok(host.includes('DSH_NOTIFICATION_TTS_TEXT'))
  assert.ok(host.includes('DSH_NOTIFICATION_AUDIO_FILE'))
  assert.ok(host.includes('existsSync(PLAY_FILE_SCRIPT)'))
  assert.ok(host.includes('existsSync(SPEAK_SCRIPT)'))
  assert.ok(host.includes('skipTypeFilter: true'), 'idle notice must use deliverTyped for history/TTS')
  assert.ok(host.includes("path: VOICES_PATH"))
  assert.ok(client.includes('ttsEnabled: s.ttsEnabled'))
  assert.ok(client.includes('customSounds: s.customSounds'))
})

test('settings state merge keeps async-loaded fields (settings white-screen regression)', () => {
  // CONFIG_ROUTE 的 setState 必须合并旧 state，不能整体替换掉 voices/historyItems，
  // 否则渲染里的 .map 会抛 "Cannot read properties of undefined (reading 'map')"。
  assert.ok(client.includes('.then(d => { if (alive && d) setState(s => {'))
  assert.ok(client.includes('voices: Array.isArray(s.voices) ? s.voices : []'))
  assert.ok(client.includes('historyItems: Array.isArray(s.historyItems) ? s.historyItems : []'))
  assert.ok(client.includes('SafeSettingsView'))
  assert.ok(host.includes('RENDER_ERROR_PATH'))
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

test('both manifests ship every runtime file added for the gaps', () => {
  const required = ['history-store.js', 'speak.ps1', 'play-file.ps1']
  for (const file of required) {
    assert.ok(pkg.files.includes(file), 'package.json missing ' + file)
    if (pub) assert.ok(pub.files.includes(file), 'package.publish.json missing ' + file)
  }
})
