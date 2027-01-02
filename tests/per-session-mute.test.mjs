// origin: opencode-agent/hy4-flash-free | 2026-11-27T12:00:00+08:00 | 测试：按会话免打扰（🔔 标识，仅设置页开关，不触发真通知）

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 绝不弹窗、不播声音：import index.js 前后都保持测试开关。
process.env.DSH_NOTIFICATION_NO_TOAST = '1'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const read = (name) => readFileSync(join(root, name), 'utf8')
const host = ['index.js', 'routes.js', 'routes/presence.js', 'routes/config.js', 'routes/health.js', 'routes/media.js', 'routes/history.js', 'delivery.js', 'approval-flow.js'].map((f) => read(f)).join('\n')
const deliverySrc = read('delivery.js')
const client = read('client.js')
const stateSrc = read('state-store.js')

const { validateState, mergeDefaults, DEFAULT_STATE, createStateStore } = await import('../state-store.js')

// ---------- 1. state-store 白名单字段 ----------

test('mutedSessions: legal session ids survive validation and defaults', () => {
  const ids = ['s1', 'a.b:c-d_e', 'SESSION_01']
  assert.deepEqual(DEFAULT_STATE.mutedSessions, [])
  assert.deepEqual(validateState({ mutedSessions: ids }).mutedSessions, ids)
  assert.deepEqual(mergeDefaults({ mutedSessions: ids }).mutedSessions, ids)
  assert.ok(stateSrc.includes('mutedSessions'), 'schema source must whitelist the field')
})

test('mutedSessions: illegal elements are dropped individually', () => {
  const got = validateState({
    mutedSessions: [
      'ok-1', '', 42, null, undefined, {}, ['nested'],
      'bad id', 'bad*id', 'quote"id', 'x'.repeat(201), 'ok-2',
    ],
  })
  assert.deepEqual(got.mutedSessions, ['ok-1', 'ok-2'])
})

test('mutedSessions: dedupe, then cap at 200', () => {
  const many = Array.from({ length: 205 }, (_, i) => 'sid-' + i)
  const capped = validateState({ mutedSessions: many }).mutedSessions
  assert.equal(capped.length, 200)
  assert.equal(capped[0], 'sid-0')
  assert.equal(capped[199], 'sid-199')
  const duplicates = [...many.slice(0, 3), ...many.slice(0, 3)]
  assert.deepEqual(validateState({ mutedSessions: duplicates }).mutedSessions, ['sid-0', 'sid-1', 'sid-2'])
})

test('mutedSessions: missing or non-array falls back to empty array', () => {
  assert.deepEqual(mergeDefaults({}).mutedSessions, [])
  assert.deepEqual(mergeDefaults({ mutedSessions: 'sid-1' }).mutedSessions, [])
  assert.deepEqual(mergeDefaults({ mutedSessions: null }).mutedSessions, [])
  assert.equal(validateState({ mutedSessions: {} }).mutedSessions, undefined)
  // 空数组合法：不能被默认值覆盖成别的东西
  assert.deepEqual(mergeDefaults({ mutedSessions: [] }).mutedSessions, [])
})

test('mutedSessions: survives save/load through an in-memory filesystem', async () => {
  const files = new Map()
  const target = resolve(here, 'virtual-settings.json')
  const memFs = {
    async readFile(p) {
      if (!files.has(String(p))) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }
      return files.get(String(p))
    },
    async writeFile(p, data) { files.set(String(p), String(data)) },
    async rename(from, to) { files.set(String(to), files.get(from)); files.delete(from) },
    async mkdir() {},
    async unlink(p) { files.delete(String(p)) },
  }
  const store = createStateStore({ fs: memFs, filePath: target })
  assert.equal(await store.save({ mutedSessions: ['a-1', 'bad id', 'a-1', 'b-2'] }), true)
  assert.deepEqual((await store.load()).mutedSessions, ['a-1', 'b-2'])
})

// ---------- 2. index.js 源码守卫 ----------

test('host: muted sessions wired into env, persistence, snapshot and POST', () => {
  assert.ok(host.includes('let MUTED_SESSIONS = normalizeMutedSessions(process.env.DSH_NOTIFICATION_MUTED, true)'), 'env initial value')
  assert.ok(host.includes('DSH_NOTIFICATION_MUTED'))
  // persistSettings + envBaseline 两处快照都要落盘
  assert.equal((host.match(/mutedSessions: MUTED_SESSIONS\.slice\(\)/g) || []).length, 2, 'persist + env baseline')
  assert.ok(host.includes('mutedSessions: [...h.MUTED_SESSIONS]'), 'config GET snapshot')
  assert.ok(host.includes('if (Array.isArray(body.mutedSessions)) h.MUTED_SESSIONS = h.normalizeMutedSessions(body.mutedSessions, false)'), 'config POST strict validation')
  assert.ok(host.includes("if (useDisk('mutedSessions') && Array.isArray(s.mutedSessions)) MUTED_SESSIONS = normalizeMutedSessions(s.mutedSessions, false)"), 'startup load apply（F4 后带字段级合并门控）')
})

test('host: delivery gate drops muted sessions before history, audio and toast', () => {
  const start = deliverySrc.indexOf('async function deliverTyped(')
  const end = deliverySrc.indexOf('const audioJobQueue = []')
  assert.ok(start > 0 && end > start, 'deliverTyped body not found')
  const body = deliverySrc.slice(start, end)
  const gate = body.indexOf('h.MUTED_SESSIONS.includes(sid)')
  assert.ok(gate > -1, 'delivery gate missing')
  assert.ok(body.includes("h.diag('suppressed by muted session: ' + sid.slice(0, 40))"), 'diagnostic line missing')
  assert.ok(body.indexOf('typeof sid === \'string\'') < gate, 'gate must require a string sessionId')
  assert.ok(gate < body.indexOf('h.historyStore.add('), 'muted events must not be recorded')
  assert.ok(gate < body.indexOf('const customPath ='), 'muted events must not reach sound selection')
  assert.ok(gate < body.indexOf('await h.deliver('), 'muted events must not reach toast delivery')
  // 应用内审批卡片 / waterfall 裁决逻辑完全不动
  assert.ok(host.includes('return Promise.race(['))
  assert.equal(host.includes('ctx.approval.decide('), false)
  assert.equal(host.includes('ctx.approval.request('), false)
})

// ---------- 3. client.js 源码守卫 ----------

test('client: mute control lives in settings only, before 更多设置', () => {
  assert.ok(client.includes("kind === 'bell'"), 'bell SVG icon missing')
  assert.ok(client.includes("kind === 'bell-off'"), 'bell-off SVG icon missing')
  assert.ok(client.includes("'ui.sec.mute': '会话免打扰'"), 'section title missing')
  assert.ok(client.indexOf('会话免打扰') < client.indexOf("'更多设置'"), 'mute section must sit before 更多设置')
  assert.ok(client.includes('暂未获取到会话'), 'empty session list must not white-screen')
  assert.ok(client.includes('mutedSessions: s.mutedSessions'), 'config fields must include mutedSessions')
  // CONFIG GET 仍走合并式 setState：mutedSessions 与异步字段都保留
  assert.ok(client.includes('mutedSessions: Array.isArray(d.mutedSessions)'))
  assert.ok(client.includes('voices: Array.isArray(s.voices) ? s.voices : []'))
  assert.ok(client.includes('historyItems: Array.isArray(s.historyItems) ? s.historyItems : []'))
})

test('client: archived hidden, no session id, DSH order, collapsed workspaces', () => {
  // DSH 源码实证：session 行没有 header.title，必须用 s.title / s.displayTitle
  assert.ok(!client.includes('s.header?.title'), 'obsolete header.title must not be used')
  assert.ok(client.includes('s.title.trim()'), 'durable session title missing')
  assert.ok(client.includes('s.displayTitle'), 'displayTitle fallback missing')
  assert.ok(client.includes("'未命名对话'"), 'untitled fallback missing')
  // 用户要求：会话 ID 完全不显示
  assert.ok(!client.includes('对话 ID'), 'session id must not be rendered')

  // 工作区名走 ctx.get('workspaces') 动态获取，失败回退 cwd 目录名；不加 inject 硬门卫
  assert.ok(client.includes("viewCtx?.get?.('workspaces')"), 'workspace service lookup missing')
  assert.ok(!client.includes('baseNameOf(s.cwd)'), 'stray sessions must not be grouped by cwd basename (评审：与侧边栏对不上)')
  // i18n（2026-12-16）：分组名走词表 key；zh 值仍在 STRINGS_UI 里（'未分组'）
  assert.ok(client.includes("workspace: tUi('ui.mute.ungrouped')"), 'stray sessions must live in the single ungrouped bucket')
  assert.ok(client.includes("'默认工作区'"), 'default-workspace must display its localized name')
  // 标题完整显示：不再 slice(0,60)
  assert.ok(!client.includes("slice(0, 60)"), 'session title must not be truncated')
  assert.ok(client.includes('dshnotify-mute-title'), 'wrappable session title class missing')

  // 会话名从 session/title 事件取；绝不能用首条用户消息当名字（用户输入是内容不是名字）
  assert.ok(client.includes('async function loadSessionTitle('), 'session title loader missing')
  assert.ok(client.includes('sessions.retain(sessionId'), 'session retain missing')
  assert.ok(client.includes('await ref.ready'), 'history ready wait missing')
  assert.ok(client.includes("entry?.event?.type === 'session/title'"), 'session/title lookup missing')
  // 首条消息只作为「生成短名的输入」，绝不直接当显示名
  assert.ok(client.includes('String(state.fullTitles[s.id] || s.title)'), 'display must use session title only')
  assert.ok(!client.includes('parts.join'), 'raw message text must not be rendered as a name')
  assert.ok(client.includes('ref.release()'), 'reference must be released')

  // 真正的解法：生成短名 -> 预览 -> 用户点保存才写回 session/title（0.2.2 实测 API）
  assert.ok(client.includes('async function renameSessionTitle('), 'rename helper missing')
  // 双内核：0.2.x 用 ref.rename，0.3+ 用 binding.session.rename（2026-12-13 修复）
  assert.ok(client.includes("typeof ref.rename === 'function'"), 'legacy rename API missing')
  assert.ok(client.includes('binding.session'), '0.3 rename API missing')
  assert.ok(client.includes('renameDraft: null'), 'rename draft state missing')
  // i18n（2026-12-16）：按钮文案走词表 key（zh 值 '保存'/'取消' 在 STRINGS_UI）
  assert.ok(client.includes("className: 'dshnotify-mini dshnotify-mini-save', onClick: saveDraft }, tUi('ui.rename.save'))"), 'compact save button missing')
  assert.ok(client.includes("className: 'dshnotify-mini', onClick: () => setState(prev => ({ ...prev, renameDraft: null })) }, tUi('ui.rename.cancel'))"), 'compact cancel button missing')
  assert.ok(client.includes('保存后生效且不再自动重命名'), 'consent notice missing')
  // UI：小标签跟在名字右边，点了才展开；同名保存和中途失败都要有反馈
  assert.ok(client.includes('dshnotify-mute-line'), 'inline name line missing')
  assert.ok(client.includes("className: 'dshnotify-name-btn'"), 'inline rename label missing')
  assert.ok(client.includes('!draft && h('), 'rename editor must stay closed until clicked')
  assert.ok(client.includes('和当前名字相同，未写入 DSH'), 'same-name feedback missing')
  assert.ok(client.includes('已保存为 DSH 会话名'), 'success feedback missing')
  assert.ok(client.includes('保存失败，未修改 DSH 会话名'), 'failure feedback missing')
  // 反馈是名字旁的气泡，2.6 秒自动消失，不占列表高度
  assert.ok(client.includes('const showRenameNotice ='), 'rename notice helper missing')
  assert.ok(client.includes('}, 2600)'), 'notice auto-dismiss timer missing')
  assert.ok(client.includes("className: 'dshnotify-name-bubble'"), 'inline bubble missing')
  assert.ok(client.includes('clearTimeout(noticeTimer.current)'), 'notice timer cleanup missing')

  // 排版：编辑态替换标题行；子项缩进；展开时工作区不再有分隔线，最后一项无线
  assert.ok(client.includes('!draft && h('), 'name line must be hidden while editing')
  assert.ok(client.includes('dshnotify-mute-row'), 'indented child row class missing')
  assert.ok(client.includes('dshnotify-wsgroup-open'), 'expanded group class missing')
  assert.ok(client.includes('dshnotify-wsgroup-open{border-bottom:none'), 'expanded group border must be removed')
  assert.ok(client.includes('dshnotify-mute-row-last'), 'last child border class missing')
  // 工作区之间粗线、子会话之间细线；编辑器默认用当前名字，建议需主动点 ✨
  assert.ok(client.includes('.dshnotify-wsgroup{display:flex;align-items:center;gap:8px;min-height:42px;padding:6px 6px;border-radius:9px;border-bottom:.5px solid'), 'group divider missing')
  assert.ok(client.includes('.dshnotify-mute-row-last::after'), 'thick group boundary on last child missing')
  assert.ok(client.includes('renameDraft: { sessionId: s.id, value: currentName }'), 'editor must prefill current name')
  assert.ok(!client.includes('deriveShortTitle'), 'auto-suggestion must be removed')
  assert.ok(!client.includes('loadFirstUserText'), 'first-message naming source must be removed')
  assert.ok(!client.includes('✨'), 'suggestion button must be removed')

  // 自定义音：失焦即保存，无效路径有可见反馈；Host 侧写可观测日志
  assert.ok(client.includes('const validAudioPath ='), 'audio path validator missing')
  assert.ok(client.includes('const saveCustomSounds ='), 'immediate audio save missing')
  assert.ok(client.includes('onBlur: (e) =>'), 'audio path must save on blur')
  assert.ok(client.includes('路径无效：需为本地绝对路径'), 'invalid path feedback missing')
  assert.ok(host.includes('custom audio spawn:'), 'audio spawn diag missing')
  assert.ok(host.includes('external audio exit='), 'audio exit diag missing')
  // 内置 Looping* 音源 toast 专用、播放器放不出；投递路径要有系统 wav 兜底
  assert.ok(host.includes('LOOP_SOUND_FALLBACK'), 'loop sound fallback map missing')
  assert.ok(host.includes("'Notification.LoopingAlarm2': 'Alarm02.wav'"), 'loop2 fallback missing')
  assert.ok(host.includes('loop sound fallback:'), 'loop fallback diag missing')

  // 所有设置改动自动保存：签名对比 + 400ms 防抖；底部不再有「保存」按钮
  assert.ok(client.includes('const configSignature ='), 'config signature missing')
  assert.ok(client.includes('autoSaveRef.current.timer = setTimeout(() => save(), 400)'), 'debounced autosave missing')
  assert.ok(client.includes('const stateRef = React.useRef(state)'), 'state must persist across renders via useRef')
  assert.ok(client.includes('const autoSaveRef = React.useRef('), 'autosave refs must survive re-renders')
  // 差异保存：只提交相对基线变化的字段，避免两个设置入口互相覆盖
  assert.ok(client.includes('const baselineRef = React.useRef('), 'autosave baseline ref missing')
  assert.ok(client.includes('const changedFields ='), 'diff helper missing')
  assert.ok(client.includes('if (!keys.length) return'), 'no-op must not POST')
  assert.ok(host.includes('config POST keys:'), 'config POST diagnostic missing')
  assert.ok(client.includes('设置改动会自动保存'), 'autosave status text missing')
  assert.ok(!client.includes("className: 'dshnotify-save', onClick: save"), 'bottom save button must be gone')
  assert.ok(client.includes('state.fullTitles[s.id] || s.title'), 'full title must be rendered')
  assert.ok(client.includes('toggleGroup(g, expanded)'), 'lazy load must run on expand')

  // 归档会话不显示（DSH 快照里 archivedSessionIds 是数组 → Set）
  assert.ok(client.includes('wsSnap?.archivedSessionIds'), 'archived list missing')
  assert.ok(client.includes('archived.has(id)'), 'archived sessions not filtered')

  // 顺序贴近 DSH：工作区按 items 顺序，组内默认 updatedAt 降序 + 置顶提前，manual 读本地偏好
  assert.ok(client.includes('for (const ws of items)'), 'workspace order must follow DSH items')
  assert.ok(client.includes('const recency ='), 'recency ordering missing')
  assert.ok(client.includes("view.orderBy === 'manual'"), 'manual order preference missing')
  assert.ok(client.includes('pinned.has(id)'), 'pinned sessions not moved up')

  // 默认折叠 + 记住展开状态（本机 localStorage）
  assert.ok(client.includes('MUTE_EXPANDED_KEY'), 'expansion storage key missing')
  assert.ok(client.includes('writeMuteExpanded('), 'expansion persistence missing')
  assert.ok(client.includes('if (!expanded) continue'), 'groups must be collapsed by default')
  assert.ok(client.includes("'▸'"), 'collapsed marker missing')
  assert.ok(!client.includes('（当前）'), 'current-session text marker must not be rendered')

  // DSH 原生文件夹图标（primitives 导出），当前工作区用蓝色 token
  assert.ok(client.includes('P.IconFolderOpenRegular'), 'native folder icon missing')
  assert.ok(client.includes('P.IconFolderCloseRegular'), 'native folder icon missing')
  assert.ok(client.includes('dshnotify-folder-active'), 'active folder color class missing')
  assert.ok(client.includes('--dsw-alias-state-business-primary'), 'active color token missing')
  assert.ok(client.includes('containsCurrent'), 'current workspace marker missing')

  // 字体统一：中英文必须走同一个字体家族（CJK 字体放最前，英文也用它）+ 统一 400
  assert.ok(client.includes('font-weight:400;line-height:22px'), 'group title must be 400/22')
  assert.ok(client.includes('font-family:"Microsoft YaHei UI","Microsoft YaHei"'), 'CJK-first font stack missing')
  assert.ok(client.includes('font-synthesis-weight:none'), 'synthetic bold guard missing')
  assert.ok(!client.includes('font-weight:500'), '500 splits Segoe UI and YaHei')
  assert.ok(!client.includes('font-weight:600'), '600 must not be used (CJK renders as 700)')

  // 数量：行尾灰色小字，无括号；静态总数显示精确值
  assert.ok(client.includes('dshnotify-wsgroup-count'), 'trailing count element missing')
  // i18n（2026-12-16）：计数 aria-label 走模板 key（zh 值 '共 {n} 个对话' 在 STRINGS_UI）
  assert.ok(client.includes("'aria-label': tUi('ui.mute.groupCount', { n: g.sessions.length })"), 'count aria-label missing')
  assert.ok(!client.includes("'（' + g.sessions.length + '）'"), 'parenthesized count must be gone')
})

test('client: no new toast action buttons were introduced', () => {
  for (const forbidden of [
    'dshnotify://act', 'buildToastActions', 'formatActionXml',
    'DSH_TOAST_ACTIONS', '静音药丸', '停止提醒按钮',
  ]) {
    assert.equal(client.includes(forbidden), false, 'forbidden toast control: ' + forbidden)
  }
})

// ---------- 4. 模块可安全加载（NO_TOAST 下不真通知） ----------

test('host module loads with NO_TOAST on and no notification is emitted', async () => {
  const mod = await import('../index.js')
  assert.equal(mod.name, 'dsh-notification')
  assert.equal(typeof mod.__test.shouldNotify, 'function')
})

test('Tier-1: 工作区整组静默开关（组级一键，走同一 saveMuted 差量通道）', () => {
  // 2026-12-15：改为函数声明以便行为测试抽取（见 group-mute.test.mjs；红队 M24/M25）
  assert.ok(client.includes('function toggleGroupMute('), '组级静默函数缺失')
  assert.ok(client.includes('本组全部静音'), '组级静默按钮文案缺失')
  assert.ok(client.includes('恢复本组提醒'), '组级恢复文案缺失')
  assert.ok(client.includes('e.stopPropagation(); toggleGroupMute(fullSessions)'), '组按钮点击必须阻止冒泡到组展开')
  assert.ok(client.includes('fullSessions.every((s) => groupMutedSet.has(s.id))'), '整组判定必须按未过滤完整组')
  // 评审修复：图标必须是状态语义（单色线性 SVG：默认 bell 提醒中，全静默 bell-off），不能反过来误导为默认不通知
  assert.ok(client.includes("uiIcon(groupAllMuted ? 'bell-off' : 'bell')"), '组按钮图标必须是状态语义')
  assert.ok(!client.includes('muteShowAllGroups'), '不再有前30截断/显示全部机制（评审改为全量折叠）')
  assert.ok(client.includes('mute-expanded.v2'), '展开状态 key 必须已升版（首次打开默认全折叠）')
  assert.ok(client.includes('for (const g of groups)'), '工作区分组必须全量渲染')
  assert.ok(client.includes('.dshnotify-wsgroup-open + .dshnotify-mute-row'), '展开后首行会话间距必须收窄（评审）')
})
