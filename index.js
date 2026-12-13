// origin: opencode-agent/hy4-flash-free | 2026-11-23T21:29:00+08:00 | Host 半身（当前：四类通知 + 焦点/静音 + 审批拒绝 + 持久化）

// DSH 桌面通知插件 Host：四类通知 + 空闲/审批按钮 + 焦点门控 + 持久化。
// 权威状态见仓库根 HANDOFF-20261124-status.md；API 在 0.2.2-rc.5 实测核实。

import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, writeFileSync, unlinkSync, readFileSync, existsSync, watchFile, unwatchFile, readdirSync, statSync, mkdirSync, openSync, readSync, closeSync, lstatSync, renameSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
// 并行路线集成：全部默认关闭，未开时原有四类通知路径不变。
import { createStateStore } from './state-store.js'
import { createHistoryStore } from './history-store.js'
import {
  isPauseButtonsEnabled, buildToastActions, formatActionXml,
  createTokenVerifier, actionFilePath, parseActionFile, validateAction,
} from './pause-actions.js'
import {
  buildFocusActionXml, createApprovalActionStore, validateRejectAction, validateApproveAction,
  buildDecisionActionXml, APPROVE_OP, APPROVE_TOKEN_TTL_MS, escapeXmlAttribute,
} from './approval-actions.js'
import { createIdleTracker, DEFAULT_IDLE_THRESHOLD_MS } from './idle-prompt.js'
import { createDndWatcher, isDndGated, DND_UNKNOWN_STATE } from './system-dnd.js'
import { parseInstallOutput, parseProtocolOutput, decideRepairs, describeSelfCheck, extractJson, shouldAttemptAumidInstall, shouldReprobePowerShell, shouldFallbackToOwnIdentity, shouldRetryProtocolInstall, PROTOCOL_REFUSED_BACKOFF_MS } from './selfcheck.js'

// 子进程一律走绝对路径：Windows 会先在子进程 cwd 里找可执行文件，裸名可能被
// cwd（如 %TEMP%）里的同名假 exe 劫持，进而以 Host 权限执行任意代码（C1-2 F2）。
const SYSTEM_ROOT = process.env.SystemRoot || 'C:\\Windows'
const POWERSHELL_EXE = join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const REG_EXE = join(SYSTEM_ROOT, 'System32', 'reg.exe')
const EXPLORER_EXE = join(SYSTEM_ROOT, 'explorer.exe')
import { evaluateHealth, buildDiagnosticReport, buildIssueUrl, ACTIONS, DISABLED_SETTINGS, isKnownSetting, isKnownGoodSetting } from './health.js'
import { decodeBytes } from './bytes-decode.js'
import { buildRegCommands, shouldAutoFix, shouldAutoFixGlobal, describeRegFix } from './regfix.js'
import { OWN_AUMID, HOST_AUMID_HINTS, pickIdentity, describeIdentity, parseResolveOutput, buildIdentityInput } from './identity.js'

// 诊断开关（默认关）：排障时设 DSH_NOTIFICATION_DIAG=1 重启即可开。
const DIAGNOSTICS = process.env.DSH_NOTIFICATION_DIAG === '1'
const DIAG_LOG = join(process.env.TEMP || process.cwd(), 'dsh-notification-host-diag.log')

// 试听（设置页改提示音时立刻响一次）：独立路由 + 独立播放脚本，不经过 toast，
// 所以不会往通知中心留卡片。播放脚本用 PS 5.1 的 WinRT，和 toast 的 audio src 同源。
const PREVIEW_PATH = '/api/dsh-notify/preview'
const PREVIEW_SCRIPT = fileURLToPath(new URL('./preview-sound.ps1', import.meta.url))
// 连按方向键翻下拉时合并成一次，避免多个播放进程叠在一起。
const PREVIEW_MIN_GAP_MS = 250
let lastPreviewAt = 0

// 缺口 6：语音播报 + 本地音频旁路播放（都不是 toast 的 audio src，见调研结论）。
const SPEAK_SCRIPT = fileURLToPath(new URL('./speak.ps1', import.meta.url))
const PLAY_FILE_SCRIPT = fileURLToPath(new URL('./play-file.ps1', import.meta.url))
// B5 系统免打扰：常驻探针脚本（WNF 优先、QuietHours COM 兜底，只读）。
const DND_SCRIPT = fileURLToPath(new URL('./dnd-state.ps1', import.meta.url))
// 缺口 3/4：跳转具体会话 + 通知历史。
const HISTORY_PATH = '/api/dsh-notify/history'
const TEST_PATH = '/api/dsh-notify/test'
const NAVIGATE_PATH = '/api/dsh-notify/navigate'
const VOICES_PATH = '/api/dsh-notify/voices'
// 自检 + 自动注册（2026-11-29，用户要求"别让用户自己问怎么开始用"）：
// 装完插件什么都不会弹，是因为 Windows 只认注册过"通知身份"的应用，而且丢弃时**不报错**。
// 以前这一步要用户手动跑 install-aumid.ps1 / install-notify-protocol.ps1，实测有用户
// 没跑 → 历史里有记录、屏幕上什么都没有、连通知中心都没有，且完全没有线索。
// 现在：启动时自动探、缺什么补什么，并把结论显示在设置页。
const STATUS_PATH = '/api/dsh-notify/status'
const REPAIR_PATH = '/api/dsh-notify/repair'
const OPEN_SETTINGS_PATH = '/api/dsh-notify/open-settings'
const EXPORT_PATH = '/api/dsh-notify/export'
const REPORT_PATH = '/api/dsh-notify/report'
// 从自己的 package.json 读版本：诊断报告里写死版本号迟早会漂
let PLUGIN_VERSION = 'unknown'
try { PLUGIN_VERSION = JSON.parse(readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8')).version } catch { /* ignore */ }
const STATE_SCRIPT = fileURLToPath(new URL('./notify-state.ps1', import.meta.url))
const RESOLVE_SCRIPT = fileURLToPath(new URL('./resolve-identity.ps1', import.meta.url))
const INSTALL_AUMID_SCRIPT = fileURLToPath(new URL('./install-aumid.ps1', import.meta.url))
const INSTALL_PROTOCOL_SCRIPT = fileURLToPath(new URL('./install-notify-protocol.ps1', import.meta.url))
// 关掉自动注册的开关：测试期（NO_TOAST=1）一律不跑，避免测试往真机写注册表；
// 用户也可以显式 DSH_NOTIFICATION_NO_AUTOREG=1 关掉。
const AUTOREG = process.env.DSH_NOTIFICATION_NO_AUTOREG !== '1' && process.env.DSH_NOTIFICATION_NO_TOAST !== '1'
// 自检结论的缓存时长：超过就重探，避免界面卡在旧状态。
// 2026-11-30 用户模拟复核 P1-4：实测评探针 11–15s，而客户端轮询是 20s、旧 TTL 只有 15s →
// 每次轮询都判定过期、全量重跑探针+COM；慢机上还会撞 20s 探针超时被误判成"身份未注册"。
// 3 分钟足够覆盖一次界面会话，也不至于让状态太久不刷新。
const SELF_TTL_MS = 180000
// 死角审查 P2-3：上一轮自检全绿（health.level==='ok'）时把缓存拉长到 10 分钟——
// 慢探针是 PowerShell 启动 + COM 递归扫开始菜单（实测 11–15s），正常态没必要每 3 分钟重跑一遍。
const SELF_TTL_MS_HEALTHY = 600000
// 单次自检/修复的总超时：脚本挂住时也必须给界面一个答复，不能永远转圈
const SELF_TIMEOUT_MS = 45000
// 投递结果日志**常开**（不受 DIAGNOSTICS 控制）：这是"用户说没弹"时唯一的现场证据。
// 只记成败与 PowerShell 的 stderr 尾巴，不记通知正文。
const DELIVERY_LOG = join(process.env.TEMP || process.cwd(), 'dsh-notification-delivery.log')

// 设置页渲染异常上报：始终注册（带 gateRequest 围栏），便于只读日志定位白屏。
const RENDER_ERROR_PATH = '/api/dsh-notify/render-error'
const RENDER_ERROR_LOG = join(process.env.TEMP || process.cwd(), 'dsh-notification-render-error.log')

// 日志轮转（死角审查 P3-4）：三份常开日志裸 append 无上限（实测投递日志 12 天 525KB、
// 约 44KB/天，重度期更高）。启动时超过 1MB 就改名留一档 .old，本次进程写新文件。
function rotateLogIfLarge(path) {
  try {
    const st = statSync(path)
    if (!st.isFile() || st.size <= 1024 * 1024) return
    try { unlinkSync(path + '.old') } catch { /* ignore */ }
    renameSync(path, path + '.old')
  } catch { /* ignore */ }
}
function rotatePluginLogs() {
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return // 测试不碰生产日志
  rotateLogIfLarge(DELIVERY_LOG)
  rotateLogIfLarge(ACTION_DIAG_LOG)
  rotateLogIfLarge(DIAG_LOG)
  rotateLogIfLarge(RENDER_ERROR_LOG)
}
// render-error 去重（死角审查 P3-4）：设置页持续渲染抛错时每次 render 都 POST，
// 同一条错误 60 秒内只写第一行，其余计数在窗口结束后的下一行里带上。
let lastRenderErrorMsg = ''
let lastRenderErrorAt = 0
let renderErrorSuppressed = 0

// 审批卡片自动卸载（2026-11-26 复核子代理实证的路径）：
// 我们从 prepend answerer 里 race 胜出返回 'rejected' 时，DSH 已经把这条 approval/request
// 转发给客户端（应用内卡片就是客户端 answerer），但那条远端事件永远没人结算 —— 所以卡片挂着。
// 网关自己就有取消链路：cancelRemoteEvent → 向客户端推 {type:'cancel'} → 客户端 abort 投递
// signal → PendingApproval.abort() → answerApproval 的 finally remove() → 卡片卸载。
// 这条路径正是 DSH 为"另一个客户端已裁决"设计的，所以不会重复审计、也不会二次弹窗。
// typertGateway 用可选注入拿（不写进顶层 inject，避免整插件被它门禁）；拿不到就 fail-open。
let typertGateway = null
// 卡片取消失败计数（死角审查 P3-11）：网关形状漂移时不再只写临时日志，
// 失败会进 /status 供设置页状态行披露（见 status 路由的 dismissFailures 字段）。
let dismissFailures = 0
// 网关内部字段是 Map + 类方法，DSH 升级可能改名 → 每次调用前自检形状，不对就放弃（卡片维持现状）。
function dismissInAppApproval(req, gateway = typertGateway) {
  try {
    const gw = gateway
    const map = gw?.pendingRemoteEvents
    if (!(map instanceof Map) || typeof gw.cancelRemoteEvent !== 'function') {
      actionDiag('in-app card dismiss skipped: gateway shape unknown')
      dismissFailures++
      return false
    }
    const callId = req?.callId
    if (callId === undefined) { actionDiag('in-app card dismiss skipped: no callId'); return false }
    // 死角审查 P2-1：同 callId 可能有两帧并存在飞（F1 前提），按首匹配取消会收错卡。
    // 先收集全部命中：恰好一帧才取消；多帧歧义时跳过（fail-closed）并留痕。
    const matches = []
    for (const pending of [...map.values()]) {
      const frame = pending?.frame
      if (!frame || frame.event !== 'approval/request') continue
      if (frame.request?.callId !== callId) continue
      matches.push(pending)
    }
    if (matches.length > 1) {
      actionDiag('in-app card dismiss skipped: ambiguous callId=' + String(callId).slice(0, 40) + ' frames=' + matches.length)
      dismissFailures++
      return false
    }
    if (matches.length === 1) {
      gw.cancelRemoteEvent(matches[0], new Error('dsh-notification: approval decided from the toast'))
      actionDiag('in-app card dismissed for callId=' + String(callId).slice(0, 40))
      return true
    }
    actionDiag('in-app card dismiss: no forwarded request for callId=' + String(callId).slice(0, 40))
  } catch (e) {
    actionDiag('in-app card dismiss failed (fail-open): ' + (e?.message || String(e)))
    dismissFailures++
  }
  return false
}

// 焦点门控反向开关（默认关=行业惯例）：设 DSH_NOTIFICATION_ALWAYS_NOTIFY=1 时，
// 审批/提问类通知也无视焦点、总是弹（对齐 Claude Code always / Codex notification_condition=always）。
// 默认按行业惯例：用户正看着该会话时不弹 OS toast（应用内卡片照常显示，不静默丢弃请求）。
let ALWAYS_NOTIFY = process.env.DSH_NOTIFICATION_ALWAYS_NOTIFY === '1'

// 点击回跳（实验性，默认关）：设 DSH_NOTIFICATION_CLICK=1 开启 toast 点击→dsh:// 协议。
// 非打包 AUMID 的协议激活行为需真机验证，默认关避免影响已稳定通知。
let CLICK_ENABLED = process.env.DSH_NOTIFICATION_CLICK === '1'

// toast 暂停按钮（默认关）：dshnotify:// → handler → 文件动作通道。
let PAUSE_BUTTONS = isPauseButtonsEnabled(process.env)
// 审批操作按钮（默认关，设置页可开）：拒绝=一次性令牌在原 waterfall 内返回 rejected；
// 去 DSH 确认=仅 dsh://open 聚焦窗口。绝不产生 allowed-once。
let APPROVAL_BUTTONS = process.env.DSH_NOTIFICATION_APPROVAL_BUTTONS === '1'
// 🔴 高级选项：通知内"批准一次"默认关闭。默认只有导航/拒绝按钮，绝不产生授权按钮。
// 用户必须在设置页单独打开这个开关才会签发批准令牌（并在界面看到风险须知）。
let APPROVE_ENABLED = process.env.DSH_NOTIFICATION_APPROVE === '1'

// 空闲提醒（默认关）：60s 无用户活动且无后台任务才提醒；阈值可用 env 改小便于验证。
let idleEnabled = process.env.DSH_NOTIFICATION_IDLE === '1'
let idleMs = (() => {
  const v = Number(process.env.DSH_NOTIFICATION_IDLE_MS)
  return Number.isFinite(v) && v >= 1000 && v <= 24 * 60 * 60 * 1000 ? v : DEFAULT_IDLE_THRESHOLD_MS
})()
const clampIdleMs = (v) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 1000 && n <= 24 * 60 * 60 * 1000 ? n : DEFAULT_IDLE_THRESHOLD_MS
}
// 空闲接线诊断（默认关）：排障时 DSH_NOTIFICATION_IDLE_DIAG=1，写独立临时日志。
const IDLE_DIAG = process.env.DSH_NOTIFICATION_IDLE_DIAG === '1'
const IDLE_DIAG_FILE = join(process.env.TEMP || process.cwd(), 'dsh-notification-idle-diag.log')
function idleDiag(line) {
  if (!IDLE_DIAG) return
  try { appendFileSync(IDLE_DIAG_FILE, `[${new Date().toISOString()}] ${line}\n`, 'utf8') } catch { /* ignore */ }
}

// quiet hours：加载时解析一次，格式 'HH:MM-HH:MM'（如 '22:00-07:00'），非法则关闭。
// 死角审查：env 路径过去只验形状不验范围（25:00 也被当合法起点），与 isQuietNow 注释的
// 「非法 fail-open」矛盾——这里与 POST/落盘同口径验 hour<=23、min<=59。
const QUIET_RAW = process.env.DSH_NOTIFICATION_QUIET || ''
const QUIET_PARTS = /^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(QUIET_RAW)
const quietPartValid = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return !!m && +m[1] <= 23 && +m[2] <= 59 }
let QUIET_START = QUIET_PARTS && quietPartValid(QUIET_PARTS[1]) ? QUIET_PARTS[1] : ''
let QUIET_END = QUIET_PARTS && quietPartValid(QUIET_PARTS[2]) ? QUIET_PARTS[2] : ''
// 类型可配：逗号分隔的 kind 白名单（success/approval/needs-input/error）。
// 2026-11-30 用户拍板改语义：typesMode='custom' 时 types=[] 表示**四类都不提醒**；
// typesMode='all' + types=[] 才是四类全开（旧默认）。旧配置没有 typesMode 字段 → 视为 'all'，
// 但 types 非空仍按当年的自定义白名单解释（见 isTypeAllowed），保证升级后老用户配置不变。
const TYPES_RAW = process.env.DSH_NOTIFICATION_TYPES || ''
let ALLOWED_TYPES = TYPES_RAW ? new Set(TYPES_RAW.split(',').map(s => s.trim()).filter(Boolean)) : null
// env 里显式给了非空白名单 = 用户要自定义；否则默认全开。
let TYPES_MODE = ALLOWED_TYPES && ALLOWED_TYPES.size > 0 ? 'custom' : 'all'

// per-event 音效映射（Windows 系统音 ms-winsoundevent；两家官方都没有差异化，做成卖点）。
// 9 种可选音效（对标 BillCx330 的 9 种），None=静音。
const SOUND_CHOICES = [
  'Notification.Default', 'Notification.IM', 'Notification.Mail',
  'Notification.Reminder', 'Notification.LoopingCall', 'Notification.LoopingAlarm',
  'Notification.LoopingAlarm2', 'Notification.LoopingCall2', 'None',
]
// 🔴 四个 Looping* 是 toast 专用音源，系统播放器放不出来（试听早就用系统 wav 近似兜底）。
// 通知投递路径也做同样兜底：选这些音效时 toast 设静音，后台播对应 %WINDIR%\Media\*.wav。
const LOOP_SOUND_FALLBACK = {
  'Notification.LoopingCall': 'Ring01.wav',
  'Notification.LoopingCall2': 'Ring02.wav',
  'Notification.LoopingAlarm': 'Alarm01.wav',
  'Notification.LoopingAlarm2': 'Alarm02.wav',
}
const DEFAULT_AUDIO_MAP = {
  success: 'Notification.IM',         // 完成：轻提示
  approval: 'Notification.Reminder',  // 审批：提醒感
  'needs-input': 'Notification.Mail', // 提问：邮件感
  error: 'Notification.Default',      // 错误：标准警示
}
// 环境变量覆盖初始值（设置页已实现，运行时可改并落盘）：DSH_NOTIFICATION_SOUNDS="success=Notification.IM,error=None"
let AUDIO_MAP = { ...DEFAULT_AUDIO_MAP }
try {
  const rawSounds = process.env.DSH_NOTIFICATION_SOUNDS || ''
  for (const pair of rawSounds.split(',')) {
    const [k, v] = pair.split('=').map(s => s.trim())
    if (k && SOUND_CHOICES.includes(v)) AUDIO_MAP[k] = v
  }
} catch { /* fail-open：配置错误用默认 */ }

// 审批 6s 宽限（对齐 Claude permission_prompt）：审批出现后等 6s，期间若已裁决则不弹。
// 设 DSH_NOTIFICATION_APPROVAL_GRACE_MS=0 可关闭。仅影响 toast，不影响应用内卡片。
let APPROVAL_GRACE_MS = (() => {
  const v = Number(process.env.DSH_NOTIFICATION_APPROVAL_GRACE_MS)
  // 死角审查：与落盘/POST 同口径加 <=60000 上界——env 无界时误填毫秒数能把 toast 推迟数天
  return Number.isFinite(v) && v >= 0 && v <= 60000 ? v : 6000
})()

// snooze：临时静音截止时间（毫秒时间戳）。随设置落盘、重启后保留至到期（设置页会显示剩余时间）。
let snoozeUntil = 0
// 插件启停总开关：设 false 时所有通知静默（设置页总开关 / 永久暂停共用）。
// 默认从环境变量读，进程内存态。
let enabled = process.env.DSH_NOTIFICATION_ENABLED !== '0'

// 🔔 按会话免打扰（只在设置页开关，不给 toast 加任何按钮）：
// 命中会话的通知像全局静音一样直接丢弃——不弹 toast、不写历史、不播 TTS/自定义音。
// env 初值 DSH_NOTIFICATION_MUTED 逗号分隔（如 "sid-a,sid-b"）；设置页可改并落盘。
const SESSION_ID_RE = /^[A-Za-z0-9_.:-]{1,200}$/
const MAX_MUTED_SESSIONS = 200
function normalizeMutedSessions(value, trim) {
  const out = []
  const seen = new Set()
  const list = Array.isArray(value) ? value : String(value || '').split(',')
  for (const item of list) {
    const sid = trim && typeof item === 'string' ? item.trim() : item
    if (typeof sid !== 'string' || !SESSION_ID_RE.test(sid) || seen.has(sid)) continue
    seen.add(sid)
    out.push(sid)
    if (out.length >= MAX_MUTED_SESSIONS) break
  }
  return out
}
let MUTED_SESSIONS = normalizeMutedSessions(process.env.DSH_NOTIFICATION_MUTED, true)

// 同步冷却窗：每会话最近一次"高优先级活动"(审批/needs-input/错误)时间戳。
// 完成通知(prio=0)投递前检查：若同会话 N ms 内有高优先级活动，跳过本次完成——
// 等价于"审批赢"但零定时器、零延迟。非完成类一律立即投递、不受此限。
const highPriorityAt = new Map() // sid -> timestamp(ms)
const COOLDOWN_MS = 5 * 1000
// 被焦点门控抑制的审批：挂起，等用户离开(away=true)时补发——修审计"漏报"bug。
// 静音(quiet/snooze)抑制的不入队（用户显式静音不该被绕过）。key -> {formatted, sid, at}
const suppressedApprovals = new Map()
function diag(line) {
  if (!DIAGNOSTICS) return
  try { appendFileSync(DIAG_LOG, `[${new Date().toISOString()}] ${line}\n`, 'utf8') } catch { /* ignore */ }
}

// 动作通道的诊断**常开**（不受 DIAGNOSTICS 控制）：这是唯一一条"用户点了按钮却什么都不发生"
// 的路径，2026-11-26 首次真人点击拒绝时它静默失败，事后无法定位。只在处理动作文件时写一行，
// 频率等于用户点按钮的次数，不会刷日志。
const ACTION_DIAG_LOG = join(process.env.TEMP || process.cwd(), 'dsh-notification-action-diag.log')
function actionDiag(line) {
  // 测试模式不写生产诊断文件，避免夹具污染真人点击日志
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return
  try { appendFileSync(ACTION_DIAG_LOG, `[${new Date().toISOString()}] ${line}\n`, 'utf8') } catch { /* ignore */ }
}

export const name = 'dsh-notification'
// 🔴 每会话独立的「待投递代」计数器（审计 #2）。原来是全局变量：两个会话在同一 tick
// 完成时，后一个会把前一个的待投递回调作废 → 前一条完成通知永久丢失（实测 2 条只弹 1 条）。
export function createGenerationGate() {
  const map = new Map()
  const key = (sid) => String(sid ?? '')
  return {
    bump(sid) { const k = key(sid); const n = (map.get(k) || 0) + 1; map.set(k, n); return n },
    now(sid) { return map.get(key(sid)) || 0 },
    drop(sid) { map.delete(key(sid)) },
    clear() { map.clear() },
    size() { return map.size },
  }
}
// issue2 PTC 核心：apply() 里定义的 buildApprovalToast 通过此钩子供测试调用（生产路径不经此钩子）。
let buildApprovalToastHook = null
// 死角审查集成测试钩子：apply() 里定义的 onAction 通过此钩子在沙箱 TEMP 下直接驱动（生产仍走 watchFile）。
let onActionHook = null

// ==== C1-2 F1：审批 waiter 归属表 ====
// 旧实现是 Map<裸 callId, [resolve]>：两会话恰好同 callId 时，两条审批共享同一个数组，
// A 的按钮点击 shift() 到 B 的 resolve，把 B 的审批兑现掉（沙箱实测 pA=PENDING pB=RESOLVED）。
// 现在每个 waiter 是独立对象 { resolve, owner(askedId), done }：
//   - 数组永不在键之间共享；同一 waiter 最多被 callId 池和它的 askedId 索引到；
//   - answerer 先到时进 callId 池（owner=null）；approval/asked 到达时 FIFO 认领一个并记 owner；
//   - 点击/测试钩子只兑现 owner 匹配（或尚未认领）的 waiter，绝不跨审批兑现。
const newWaiter = (resolve, owner) => ({ resolve, owner: owner || null, done: false })
const pushWaiter = (map, key, resolve, owner = null) => {
  let arr = map.get(key)
  if (!Array.isArray(arr)) { arr = []; map.set(key, arr) }
  const waiter = newWaiter(resolve, owner)
  arr.push(waiter)
  return waiter
}
const unclaimedWaiters = (map, key) => {
  const arr = map.get(key)
  if (!Array.isArray(arr)) return []
  return arr.filter((w) => w && !w.done && !w.owner)
}
// answerer-first：callId 池里恰好只有一个未认领 waiter 时才关联到 askedId（只挂对象，不共享数组）。
// 多个未认领时无法判断哪个属于本条审批（answerer 与 asked 之间没有共享身份字段），
// 宁可放弃兑现（按钮静默无效、应用内卡片仍可裁决），也绝不按 FIFO 把 A 的 asked 认领到 B 的 waiter
// ——否则 A 的点击会兑现 B 的 waterfall（round3 P1-1）。
const claimWaiter = (map, poolKey, askedId) => {
  const unclaimed = unclaimedWaiters(map, poolKey)
  const waiter = unclaimed.length === 1 ? unclaimed[0] : null
  if (waiter) {
    waiter.owner = askedId
    let own = map.get(askedId)
    if (!Array.isArray(own)) { own = []; map.set(askedId, own) }
    if (!own.includes(waiter)) own.push(waiter)
  } else if (!map.has(askedId)) {
    map.set(askedId, [])
  }
  return waiter
}
// 兑现：优先取 owner 就是本次点击 askedId 的 waiter；别的审批的 waiter 原样保留。
// 未认领的 waiter 只有在整个数组里唯一时才可取：多个未认领时无法证明它是谁的，
// 宁可这次点击无效（fail-closed），也绝不把另一个同 callId 审批兑现掉。
const takeWaiter = (map, key, clickedAskedId) => {
  const arr = map.get(key)
  if (!Array.isArray(arr)) return null
  for (let i = 0; i < arr.length; i++) {
    const w = arr[i]
    if (!w || w.done || w.owner !== clickedAskedId) continue
    w.done = true
    arr.splice(i, 1)
    return w
  }
  const unclaimed = arr.filter((w) => w && !w.done && !w.owner)
  if (unclaimed.length !== 1) return null
  const w = unclaimed[0]
  w.done = true
  arr.splice(arr.indexOf(w), 1)
  return w
}
// 裁决/卸载：只清掉属于该 askedId 的 waiter，同 callId 的其它审批不受影响。
const dropWaitersOwnedBy = (map, askedId) => {
  for (const [key, arr] of map) {
    if (!Array.isArray(arr)) continue
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i] && arr[i].owner === askedId) arr.splice(i, 1)
    }
    if (arr.length === 0 && key !== askedId) map.delete(key)
  }
  map.delete(askedId)
}
// 同会话 askedId 变更：旧 askedId 的 waiter 转给新 askedId（旧令牌已吊销，旧 toast 点不动）。
const reassignWaiters = (map, fromId, toId) => {
  const own = map.get(fromId)
  if (Array.isArray(own)) {
    let target = map.get(toId)
    if (!Array.isArray(target)) { target = []; map.set(toId, target) }
    for (const w of own) {
      if (!w || w.done) continue
      w.owner = toId
      if (!target.includes(w)) target.push(w)
    }
  }
  map.delete(fromId)
}
// 毒化回填：丢弃该 pending 自己的（含未认领池）waiter，但保留别的 live askedId 的。
// keepUnclaimed（round3 P2-3）：同裸 callId 还有别的 live pending 时，未认领 waiter
// 可能属于对方——保留不删。安全性：认领要求未认领恰好 1 个，多留一个只会让双方都
// fail-closed（按钮失效），绝不会跨审批兑现；删掉则对方的 waiter 直接变死票。
const dropPoisonedWaiters = (map, key, poisonOwners, keepUnclaimed = false) => {
  const arr = map.get(key)
  if (!Array.isArray(arr)) return
  for (let i = arr.length - 1; i >= 0; i--) {
    const w = arr[i]
    if (!w) { arr.splice(i, 1); continue }
    if (w.owner && !poisonOwners.includes(w.owner)) continue
    if (!w.owner && keepUnclaimed) continue
    w.done = true
    arr.splice(i, 1)
  }
  if (arr.length === 0) map.delete(key)
}

export const __test = {
  shouldNotify, makeApprovalAnswerer, isSubagent, sanitizeForToast, dropPoisonedWaiters,
  // issue2 PTC 核心测试钩子：复合键记账 / 诚实显示组合 / 审批 toast 构造
  rememberToolArgs, peekToolArgs, toolArgsKey, commandPreview, sliceCodePoints, sliceUtf16Safe,
  ptcPreview,
  get toolArgs() { return toolArgs },
  get toolArgsTombstones() { return toolArgsTombstones },
  get TOOL_ARGS_TTL_MS() { return TOOL_ARGS_TTL_MS },
  buildApprovalToast(pendingKey) { return buildApprovalToastHook ? buildApprovalToastHook(pendingKey) : null },
  onAction() { return onActionHook ? onActionHook() : false },
  get monotonicNow() { return monotonicNow },
  xmlSafe, createGenerationGate,
  dedupeKey, isQuietNow, isSnoozed, priorityOf, shouldNotifyNow, shouldSkipAsCompletion,
  isTypeAllowed, audioFor, isFocusSuppressed, isFocusFresh, focusFreshByMono,
  get FOCUS_FRESH_MS() { return FOCUS_FRESH_MS },
  SOUND_CHOICES, DEFAULT_AUDIO_MAP,
  dismissInAppApproval, // 仅测试：验证卡片卸载只依赖网关那一个形状
  psEnv, // 仅测试：验证子进程环境里不会带外部编译器的库路径
  get TOAST_SCRIPT() { return TOAST_SCRIPT }, // getter：TOAST_SCRIPT 在本对象之后才初始化
  get TOAST_SCRIPT_BASIC() { return TOAST_SCRIPT_BASIC }, // 兜底脚本（不含 C# 编译段）
  // 仅供测试：模拟一次已通过令牌校验的拒绝点击，验证 prepend answerer 的 veto 真的生效
  triggerReject(askedId) {
    const waiter = takeWaiter(rejectWaiters, askedId, askedId)
    if (!waiter) return false
    if (!rejectWaiters.get(askedId)?.length) rejectWaiters.delete(askedId)
    try { waiter.resolve('rejected') } catch { /* ignore */ }
    return true
  },
  // 仅供测试：模拟一次已通过令牌校验的批准点击，验证 prepend answerer 真的返回 allowed-once
  triggerApprove(askedId) {
    const waiter = takeWaiter(approveWaiters, askedId, askedId)
    if (!waiter) return false
    if (!approveWaiters.get(askedId)?.length) approveWaiters.delete(askedId)
    try { waiter.resolve('allowed-once') } catch { /* ignore */ }
    return true
  },
  format: { formatApproval, formatCompletion, formatNeedsInput, formatTurnProblem, formatIdle },
}

// 阶段二要用 ctx.webServer / ctx.connection，必须声明 inject（Cordis 护栏：
// 直接读未声明的服务会抛 "cannot get property without inject" → Host fatal）。
// 通知投递仍用 node:child_process，不依赖 ctx.subprocess。
// inject 必须用数组形式：2026-12-11 真机复验实测，DSH 加载器不认
// {required, optional} 对象形式，插件永久 pending、apply 不执行、
// 设置接口整体不可用（与 client 端同一根因）。数组形式为 Dec 10 实测可用形状。
export const inject = ['webServer', 'connection']

// 网关是可选依赖：拿不到（或版本里没这个字段）只影响"卡片自动收掉"，不影响通知与拒绝本身。
function wireOptionalGateway(ctx) {
  try {
    if (typeof ctx?.inject !== 'function') return // 测试替身没有 inject：保持现状
    ctx.inject(['typertGateway'], (scope) => {
      typertGateway = scope?.typertGateway || null
    })
  } catch { /* fail-open */ }
}

// ==== 并行路线集成：持久化 + 动作令牌（默认零行为变化）====
// 持久化文件在 %LOCALAPPDATA% 外置，不存在/损坏时保留 env 基线（fail-open）。
const settingsStore = createStateStore()
let settingsGeneration = 0 // 启动期竞态守卫：用户先改过配置就不让旧磁盘值覆盖
// 启动期竞态修复：磁盘快照读完之前不写盘，否则会把 env 基线整份覆盖掉，
// 导致用户之前持久化的 quiet/sounds 等字段丢失（复查 P1）。
let settingsReady = Promise.resolve()
const persistSettings = () => {
  // 🔴 竞态修复：generation 必须同步自增，否则启动期 load().then 会先跑（generation 仍为 0），
  // 用磁盘旧值覆盖用户刚改的设置，随后又把被覆盖的值写回盘。
  settingsGeneration++
  return settingsReady.then(() => {
    try {
      return settingsStore.save({
        enabled,
        types: ALLOWED_TYPES ? [...ALLOWED_TYPES] : [],
        typesMode: TYPES_MODE,
        sounds: { ...AUDIO_MAP },
        quiet: { start: QUIET_START, end: QUIET_END },
        snoozeUntil,
        idleEnabled,
        idleMs,
        approvalGraceMs: APPROVAL_GRACE_MS,
        alwaysNotify: ALWAYS_NOTIFY,
        clickEnabled: CLICK_ENABLED,
        pauseButtons: PAUSE_BUTTONS,
        approvalButtons: APPROVAL_BUTTONS,
        approveEnabled: APPROVE_ENABLED,
        ttsEnabled: TTS_ENABLED,
        ttsVoice: TTS_VOICE,
        customSounds: { ...CUSTOM_SOUNDS },
        historyEnabled: HISTORY_ENABLED,
        mutedSessions: MUTED_SESSIONS.slice(),
        respectSystemDnd: RESPECT_SYSTEM_DND,
      })
    } catch { return false /* fail-open：落盘失败不影响通知 */ }
  })
}
// 暂停按钮的一次性令牌：只防重放，伪造最坏后果是改自己的静音/启停。
// 单调时钟（US-3 P2）：系统时钟被改/被校准时，一次性令牌的 TTL 不应提前失效或被延长。
// 令牌全部是本进程内存态，用 process.hrtime 的单调毫秒即可免疫墙钟跳变；拿不到时退回 Date.now。
const monotonicNow = () => {
  try { return Number(process.hrtime.bigint() / 1000000n) } catch { return Date.now() }
}
const actionVerifier = createTokenVerifier({ now: monotonicNow })
// 审批"拒绝"：一次性令牌只绑定 askedId，裁决后立即 revoke；TTL 是"未裁决"时的兜底。
// 30 分钟而不是 2 分钟：这个按钮是给"人不在"的场景用的，真机实测 2 分钟时用户回来点已经过期，
// 点击静默无效（2026-11-26 首次真人点击事故）。
const REJECT_TOKEN_TTL_MS = 30 * 60 * 1000
const rejectStore = createApprovalActionStore({ ttlMs: REJECT_TOKEN_TTL_MS, now: monotonicNow })
const rejectWaiters = new Map() // key(askedId/callId) -> [{ resolve, owner, done }]（F1：不共享 resolve）
// 🔴 2026-11-27 用户明确授权"真就地批准"：批准只走下面这条短 TTL、强绑定的通道，
// 仍然只在原 waterfall 内兑现 'allowed-once'，绝不调用 ctx.approval.decide/request。
// 风险已告知：令牌在 toast URI 里，同权限本机进程可重放；这是用户知情后的选择。
const approveStore = createApprovalActionStore({ ttlMs: APPROVE_TOKEN_TTL_MS, maxTtlMs: APPROVE_TOKEN_TTL_MS, now: monotonicNow })
const approveWaiters = new Map() // key(askedId/callId) -> [{ resolve, owner, done }]（F1：不共享 resolve）
// tool/call 的 arguments 是批准按钮唯一的参数来源（approval/asked 没有参数）。
// issue2 PTC 核心：改复合键 JSON.stringify([sessionId,callId])，避免双会话同 callId 串账；
// 记录扩展 {raw,hash,at,sessionId,toolName,origin}；TTL 360s 惰性过期；语义冲突置 tombstone。
const TOOL_ARGS_TTL_MS = 360000
const TOOL_ARGS_MAX_ENTRIES = 512 // 含 tombstone 的总上限，FIFO
const TOOL_ARGS_MAX_BYTES = 65536 // 源字节上限（Buffer.byteLength），超限不落账
const toolArgs = new Map() // compositeKey -> { raw, hash, at, sessionId, toolName, origin }
const toolArgsTombstones = new Map() // compositeKey -> { at }（同窗 360s，期内拒写）
const pendingToolArgsCapture = new Map() // askedId -> { sessionId, callId }（回填段捕获，decided 时删复合键记录）
const PENDING_CAPTURE_MAX = 512 // 与 toolArgs FIFO 同量级，防 decided 丢失时无界增长
let approvalAskedIdChangeCount = 0

// 跳具体会话：dsh://open 只全等匹配并聚焦窗口，不能带 sessionId。
// toast 正文改走 dshnotify://act?op=open&t=<token>&k=<sessionId>，Host 校验后交给 client 的
// uiWorkspace.openSession(id)。令牌只防重放，最坏后果是跳到一个会话，不授予任何能力。
const navVerifier = createTokenVerifier({ now: monotonicNow })
const pendingNavigation = { sessionId: '', at: 0 }

// 缺口 4/6：本地历史 + 语音播报/自定义音（均默认安全，历史只存固定模板结果）。
const historyStore = createHistoryStore()
let TTS_ENABLED = process.env.DSH_NOTIFICATION_TTS === '1'
let TTS_VOICE = process.env.DSH_NOTIFICATION_TTS_VOICE || ''
let CUSTOM_SOUNDS = {}
let HISTORY_ENABLED = true
// B5 系统免打扰门控（默认关）：只静音插件自播的 TTS/自定义音，不门控 toast 本身与审批通知。
// 探针是常驻 PowerShell 进程，所以只有设置显式开启才起监视器；解析失败/未知状态一律
// fail-open（照常发声）——「探测不出来」绝不能变成静音，否则用户会以为通知坏了。
let RESPECT_SYSTEM_DND = false
let dndState = { ...DND_UNKNOWN_STATE }
let dndWatcher = null
let dndLastActive = null
// apply(ctx, hooks) 的测试注入点：生产恒为 null（用 createDndWatcher）。
let dndWatcherFactory = null
// 卸载后禁止再起 watcher：config POST 可能在卸载瞬间还在飞的 Promise 里到达。
let applyDisposed = false

// 状态变化才写常开诊断（5s 一次采样，不能每拍都刷日志）。
function applyDndState(next) {
  if (!next || typeof next !== 'object') return
  dndState = next
  const active = next.ok === true ? next.active === true : null
  if (active !== dndLastActive) {
    dndLastActive = active
    actionDiag('system dnd: ' + (active === null ? 'unknown' : (active ? 'active' : 'inactive')) + ' source=' + String(next.source || 'none'))
  }
}

// 按当前设置启动/停止监视器（幂等；config POST 与启动加载后都调用）。
function syncDndWatcher() {
  try {
    if (applyDisposed) return
    if (RESPECT_SYSTEM_DND && !dndWatcher) {
      const makeWatcher = typeof dndWatcherFactory === 'function' ? dndWatcherFactory : createDndWatcher
      dndWatcher = makeWatcher({
        spawn,
        powershellExe: POWERSHELL_EXE,
        scriptPath: DND_SCRIPT,
        intervalMs: 5000,
        // Add-Type 现场编译 C#：必须清掉 LIB/INCLUDE 等编译器库路径（历史根因）
        env: psEnv(),
        onState: applyDndState,
        onDiag: (m) => diag('dnd watcher: ' + m),
      })
      dndWatcher.start()
      actionDiag('system dnd watcher started')
    } else if (!RESPECT_SYSTEM_DND && dndWatcher) {
      dndWatcher.stop()
      dndWatcher = null
      dndState = { ...DND_UNKNOWN_STATE }
      dndLastActive = null
      actionDiag('system dnd watcher stopped (setting off)')
    }
  } catch (e) {
    // fail-open：监视器起不来只影响"免打扰时是否静音"，绝不影响通知本身
    diag('dnd watcher sync failed: ' + (e && e.message ? e.message : e))
  }
}

function argsHash(raw) {
  try { return createHash('sha256').update(String(raw ?? '')).digest('hex').slice(0, 16) } catch { return '' }
}
function toolArgsKey(sessionId, callId) {
  // D5：非字符串统一归一为 ''，与记录 sessionId 字段同口径（字符串入参的键公式不变；decided 兜底 '' 与之自洽）
  return JSON.stringify([
    typeof sessionId === 'string' ? sessionId : '',
    typeof callId === 'string' ? callId : '',
  ])
}
function isPlainArgsObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}
function canonicalArgsJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonicalArgsJson).join(',') + ']'
  return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canonicalArgsJson(value[k])).join(',') + '}'
}
function semanticArgsKey(rawStr) {
  try { return canonicalArgsJson(JSON.parse(rawStr)) } catch { return String(rawStr) }
}
function pruneToolArgsExpired(now) {
  // 与令牌存储同一口径：恰好到达 TTL 即失效（>=，不是 >）
  for (const [k, rec] of toolArgs) {
    if (!Number.isFinite(rec?.at) || now - rec.at >= TOOL_ARGS_TTL_MS) toolArgs.delete(k)
  }
  for (const [k, rec] of toolArgsTombstones) {
    if (!Number.isFinite(rec?.at) || now - rec.at >= TOOL_ARGS_TTL_MS) toolArgsTombstones.delete(k)
  }
}
function evictToolArgsOverflow() {
  while (toolArgs.size + toolArgsTombstones.size > TOOL_ARGS_MAX_ENTRIES) {
    const tKey = toolArgsTombstones.keys().next().value
    const rKey = toolArgs.keys().next().value
    if (tKey === undefined && rKey === undefined) break
    if (rKey === undefined) { toolArgsTombstones.delete(tKey); continue }
    if (tKey === undefined) { toolArgs.delete(rKey); continue }
    const tAt = toolArgsTombstones.get(tKey)?.at || 0
    const rAt = toolArgs.get(rKey)?.at || 0
    if (tAt <= rAt) toolArgsTombstones.delete(tKey); else toolArgs.delete(rKey)
  }
}
function normalizeToolArgsRaw(raw) {
  try {
    let rawStr
    if (typeof raw === 'string') {
      rawStr = raw // 字符串原始参数直存，不重新 stringify
    } else if (raw !== null && typeof raw === 'object') {
      rawStr = JSON.stringify(raw) // 对象同步单次 stringify（环形/BigInt 在此抛错→不落账）
      if (typeof rawStr !== 'string') return null
    } else {
      return null // 标量/null 根不落账
    }
    if (rawStr === '' || rawStr.trim() === '') return null
    if (Buffer.byteLength(rawStr, 'utf8') > TOOL_ARGS_MAX_BYTES) return null
    let parsed
    try { parsed = JSON.parse(rawStr) } catch {
      return typeof raw === 'string' ? rawStr : null // 非 JSON 字符串保留原文（预览解析失败→无 preview）
    }
    if (!isPlainArgsObject(parsed)) return null // 数组/标量/null 根不落账
    return rawStr
  } catch { return null }
}
// 尾参扩展签名：(callId, raw, sessionId?, origin?, toolName?)。入口先惰性过期同键再判冲突。
function rememberToolArgs(callId, raw, sessionId, origin, toolName) {
  try {
    if (typeof callId !== 'string' || !/^[A-Za-z0-9_.:-]{1,200}$/.test(callId)) return
    const now = Date.now()
    pruneToolArgsExpired(now)
    const key = toolArgsKey(sessionId, callId)
    if (toolArgsTombstones.has(key)) return // tombstone 期内拒写
    const rawStr = normalizeToolArgsRaw(raw)
    if (rawStr === null) return
    const existing = toolArgs.get(key)
    if (existing) {
      if (semanticArgsKey(existing.raw) === semanticArgsKey(rawStr)) return // 语义相等：忽略，保留首条 at
      toolArgs.delete(key)
      toolArgsTombstones.set(key, { at: now })
      evictToolArgsOverflow()
      return
    }
    toolArgs.set(key, {
      raw: rawStr,
      hash: argsHash(rawStr),
      at: now,
      sessionId: typeof sessionId === 'string' ? sessionId : '',
      toolName: typeof toolName === 'string' ? toolName : '',
      origin: origin === 'ptc' ? 'ptc' : 'direct',
    })
    evictToolArgsOverflow()
  } catch { /* fail-open */ }
}
function peekToolArgs(sessionId, callId) {
  try {
    pruneToolArgsExpired(Date.now())
    return toolArgs.get(toolArgsKey(sessionId, callId)) || null
  } catch { return null }
}
function forgetToolArgs(sessionId, callId) {
  try { toolArgs.delete(toolArgsKey(sessionId, callId)) } catch { /* ignore：不置 tombstone */ }
}
// 按码点截断（不会切开代理对）；finalBody 另有 UTF-16 单元上限，用 sliceUtf16Safe 保证不切半。
function sliceCodePoints(text, n) {
  const s = String(text ?? '')
  const cps = Array.from(s)
  return cps.length > n ? cps.slice(0, n).join('') : s
}
function sliceUtf16Safe(text, maxUnits) {
  const s = String(text ?? '')
  if (s.length <= maxUnits) return s
  let cut = s.slice(0, maxUnits)
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1) // 去掉被切开的代理对前半
  return cut
}
// 只展示净化后的命令摘要；模型/用户原文绝不直接进 toast XML。
// 直连非 run_code 逐字沿用此路径（command/cmd/input，不含 code）。
function commandPreview(raw) {
  try {
    const obj = JSON.parse(String(raw || '{}'))
    const cmd = obj.command ?? obj.cmd ?? obj.input ?? ''
    return typeof cmd === 'string' ? sanitizeForToast(cmd).slice(0, 80) : ''
  } catch { return '' }
}
// PTC 预览与直连同一口径：源字段逐字选（内层 command/cmd/input；外层仅加 code 回退）→
// sanitizeForToast → slice(0,80)；空/非字符串字段跳过取下一字段（仅本路径，直连 commandPreview 原样不动）。
function ptcPreview(argsRec, outer) {
  try {
    if (!isPlainArgsObject(argsRec)) return ''
    let obj
    try { obj = JSON.parse(String(argsRec.raw || '')) } catch { return '' }
    if (!isPlainArgsObject(obj)) return ''
    const fields = outer ? ['command', 'cmd', 'input', 'code'] : ['command', 'cmd', 'input']
    for (const f of fields) {
      if (typeof obj[f] !== 'string' || obj[f] === '') continue
      return sliceCodePoints(sanitizeForToast(obj[f]), 80)
    }
    return ''
  } catch { return '' }
}

// 空闲提醒状态机：只由 client 活动上报 / 一轮回复完成重置，默认关。
let idleTracker = createIdleTracker({ thresholdMs: idleMs, enabled: idleEnabled })
// 设置页改了开关/阈值时重建状态机（createIdleTracker 的 enabled 在构造时捕获）
const rebuildIdleTracker = () => { idleTracker = createIdleTracker({ thresholdMs: idleMs, enabled: idleEnabled }) }

// 焦点状态：client 半身通过 POST /api/dsh-notify/focus 上报，Host 存内存。
// 结构 { away, sessionId, at, atMono }；缺省 away=false（fail-open：拿不到上报就照弹，
// 绝不因为焦点探测失败而把该提醒的吞掉）。
// B7 ④：at = 接收时刻墙钟（只作日志/展示），atMono = 接收时刻单调毫秒（新鲜度门控唯一依据）。
let focusState = { away: false, sessionId: undefined, at: 0, atMono: 0 }
const FOCUS_PATH = '/api/dsh-notify/focus'
const STATE_PATH = '/api/dsh-notify/state'
const DIAG_PATH = '/api/dsh-notify/diag'
const SNOOZE_PATH = '/api/dsh-notify/snooze'
const CONFIG_PATH = '/api/dsh-notify/config'
const IDLE_PATH = '/api/dsh-notify/idle'
const clientDiag = [] // client 上报的诊断（ring buffer，最多 50 条）
const FOCUS_FRESH_MS = 5 * 60 * 1000 // 上报超过 5 分钟视为陈旧，退化为 fail-open

// 阶段三：观察到的待处理审批（仅用于浮窗展示，不参与裁决）
// B2：键改为与 toolArgs 同口径的复合键 JSON.stringify([sessionId, callId])，
// 双会话恰好同 callId 时各自独立记账、各自弹通知。记录里保留可读的 key（callId/toolName 兜底）
// 与 callId 字段：/state 输出可读，waiter/令牌关联仍用裸 callId。
const pendingApprovals = new Map() // compositeKey -> { key, callId, toolName, reason, at, sessionId, askedId }

// B2：按"本会话精确键 → 未知会话键（answerer 先到）→ toolName 兜底"顺序查找 pending 键。
// 只匹配本会话或未知会话，绝不跨会话抓别人的 pending。
function findPendingApprovalKey(sessionId, callId, toolName) {
  const sid = typeof sessionId === 'string' ? sessionId : ''
  const bases = []
  if (typeof callId === 'string' && callId) bases.push(callId)
  if (typeof toolName === 'string' && toolName) bases.push(toolName)
  for (const base of bases) {
    const exact = toolArgsKey(sid, base)
    if (pendingApprovals.has(exact)) return exact
    if (sid) {
      const unknown = toolArgsKey('', base)
      if (pendingApprovals.has(unknown)) return unknown
    }
  }
  return undefined
}

// 焦点门控纯函数（便于独立测试）：返回 true = 该弹，false = 抑制。
// 规则：只有"焦点上报新鲜 + 用户明确在场 + 正在看的就是这个会话"才抑制；
// 其余一切情况（离开 / 看别的会话 / 状态陈旧 / 无上报）都返回 true（fail-open）。
function shouldNotify(fresh, away, focusSid, eventSid) {
  if (!fresh) return true
  if (away) return true
  if (!focusSid || focusSid !== eventSid) return true
  return false
}

// ==== P0 集成的纯函数（可单测，不碰 fs/ctx/定时器）====

// 去重键纯封装：输出与历史逐字节一致，锁死"同会话不同 turn 都投递"的语义。
function dedupeKey(kind, sid, instance) {
  return kind + ':' + sid + ':' + instance
}

// 静音时段判定（支持跨午夜，如 22:00-07:00）。now 为 Date 实例或毫秒时间戳。
function isQuietNow(now, startHHMM, endHHMM) {
  if (!startHHMM || !endHHMM) return false
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(startHHMM))
  const n = /^(\d{1,2}):(\d{2})$/.exec(String(endHHMM))
  if (!m || !n) return false // 配置非法 → fail-open（不静音）
  // 死角审查：范围必须验——25:00/99:99 这类形状合法但时刻非法的值过去会被当合法时段
  if (+m[1] > 23 || +m[2] > 59 || +n[1] > 23 || +n[2] > 59) return false
  const d = now instanceof Date ? now : new Date(now)
  const cur = d.getHours() * 60 + d.getMinutes()
  const s = (+m[1]) * 60 + (+m[2])
  const e = (+n[1]) * 60 + (+n[2])
  if (s === e) return false
  return s < e ? (cur >= s && cur < e) : (cur >= s || cur < e) // 跨午夜
}

// snooze 判定：now < until 即静音；until 非法/过期 → false（fail-open）。
function isSnoozed(now, snoozeUntil) {
  const t = Number(snoozeUntil)
  return Number.isFinite(t) && t > 0 && Number(now) < t
}

// 通知优先级：完成=0，审批/needs-input/错误=1。非完成类永不被完成类覆盖。
function priorityOf(kind) {
  return kind === 'success' || kind === 'completion' ? 0 : 1
}

// 判断抑制是否由焦点造成（供"离开后补发"用）：静音造成的抑制不补发。
// monoNow 是单调毫秒（缺省取 process.hrtime 时基），传入它是为了与上报的 atMono 同基比较。
function isFocusSuppressed(now, focus, quietActive, snoozeUntil, always, sid, monoNow) {
  if (quietActive || isSnoozed(now, snoozeUntil)) return false
  if (always) return false
  return shouldNotifyNow(now, focus, quietActive, snoozeUntil, always, sid, monoNow) === false
}

// 类型白名单判定（2026-11-30 语义变更：全关 = 四类都不提醒，向后兼容旧配置）：
//   mode='custom'                → 只允许 allowed 里的类型；allowed 为空/缺失 = 一个都不允许（全关）
//   mode!=='custom' + allowed 非空 → 兼容 0.5.8 及更早写入的自定义白名单（老配置没有 typesMode）
//   mode!=='custom' + allowed 空/缺失 → 四类全允许（旧默认）
function isTypeAllowed(kind, allowed, mode = 'all') {
  const set = allowed instanceof Set ? allowed : null
  if (mode === 'custom') return Boolean(set && set.has(String(kind)))
  if (set && set.size > 0) return set.has(String(kind))
  return true
}

// 按通知类型选音效（per-event 差异化）。
function audioFor(kind) {
  return AUDIO_MAP[kind] || 'Notification.IM'
}

// 同步冷却窗判定：完成通知是否应因同会话最近的高优先级活动而跳过。
function shouldSkipAsCompletion(kind, sid, now, lastHighAt, cooldownMs) {
  if (priorityOf(kind) !== 0) return false // 只有完成类受冷却
  const t = Number(lastHighAt)
  return Number.isFinite(t) && t > 0 && (Number(now) - t) < cooldownMs
}

// B7 ④ 焦点新鲜度：用单调时基判「上报是否还新鲜」。
// Host 收到上报时同时记墙钟 at（日志/展示）与单调 atMono（门控）——墙钟被回拨/校准
// 不会让旧上报"永远新鲜"（抑制一直不失效），也不会让新上报提前过期。
// 纯函数便于单测；monoNow/atMono 非法 = 无有效上报 → 不新鲜（fail-open 照弹）。
// n < a（时间倒流/跨进程残留的极端组合）同样判不新鲜——宁可 fail-open 多弹，也不要错误抑制。
function focusFreshByMono(monoNow, monoAt, ttlMs = FOCUS_FRESH_MS) {
  const n = Number(monoNow)
  const a = Number(monoAt)
  if (!Number.isFinite(n) || !Number.isFinite(a) || a <= 0) return false
  return n >= a && (n - a) < ttlMs
}

// 兼容仅有墙钟 at 的旧形状（升级前残留内存态 / 旧测试构造）：退回墙钟差值。
// Host 正常路径（/focus 路由）永远写 atMono，生产不会走到这条兜底。
function isFocusFresh(now, focus, monoNow) {
  const atMono = Number(focus?.atMono)
  if (Number.isFinite(atMono) && atMono > 0) {
    return focusFreshByMono(monoNow === undefined ? monotonicNow() : monoNow, atMono)
  }
  const at = Number(focus?.at)
  const n = Number(now)
  // 旧墙钟形状同样要求 now>=at（时间倒流/跨进程残留下宁可 fail-open 多弹，不要错误抑制）
  return Number.isFinite(at) && Number.isFinite(n) && n >= at && (n - at) < FOCUS_FRESH_MS
}

// 组合门控：静音(quiet/snooze) > 焦点门控 > ALWAYS_NOTIFY。
// snoozeUntil/quiet 由调用方传入当前值；now 是墙钟（静音时段用），monoNow 是单调毫秒
// （焦点新鲜度用，缺省由 isFocusFresh 现取）。返回 true=该弹，false=抑制。
function shouldNotifyNow(now, focus, quietActive, snoozeUntil, always, sid, monoNow) {
  if (quietActive) return false
  if (isSnoozed(now, snoozeUntil)) return false
  if (always) return true // ALWAYS_NOTIFY 只反选焦点门控，不能反选静音
  const fresh = isFocusFresh(now, focus, monoNow)
  return shouldNotify(fresh, focus?.away === true, focus?.sessionId, sid)
}

// 阶段三：approval/request waterfall 的"只观察 + 委派"answerer 工厂（纯函数，便于测试）。
// 硬约束（健康审核员 FINAL 放行条件）：
//   - fire-and-forget：绝不 await 通知，否则永不 settle 的通知会把 next() 挡住 → 审批卡死
//   - catch 必须留痕（不能空吞）
//   - finally 里必须 `return next()`：只调不 return → outcome=undefined → normalize 成
//     'unavailable' → 所有审批被意外否决（C2 测试 T9 已锁死此变体）
//   - next() 每轮只调一次（cordis 有 called 守卫，调两次会抛错）
function makeApprovalAnswerer(send, log) {
  return function approvalAnswerer(req, next) {
    try {
      void send(req).catch((err) => log('notify failed', err))
    } catch (err) {
      log('sync notify error', err)
    } finally {
      return next()
    }
  }
}

// 状态：按会话缓冲最后一轮回复文本（turn/end 不带文本，必须从 assistant/message 取）
const drafts = new Map() // sessionId -> { turn, text }
// 去重账本：key = done:<sessionId>:<turn>，带 TTL + 容量上限
const seen = new Map() // key -> timestamp(ms)
const DEDUPE_TTL_MS = 30 * 60 * 1000
const MAX_SEEN = 1024

function isDuplicate(key) {
  const now = Date.now()
  const t = seen.get(key)
  if (t !== undefined && now - t < DEDUPE_TTL_MS) return true
  if (seen.size >= MAX_SEEN) {
    for (const [k, v] of seen) if (now - v >= DEDUPE_TTL_MS) seen.delete(k)
    if (seen.size >= MAX_SEEN) {
      const oldest = seen.keys().next().value
      if (oldest !== undefined) seen.delete(oldest)
    }
  }
  seen.set(key, now)
  return false
}

// 把 assistant/message 的 content 里的 text 块拼成纯文本
function extractText(message) {
  const content = message?.content
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const block of content) {
    if (block?.type === 'text' && typeof block.text === 'string') out += block.text
  }
  return out
}

// 把 DSH 的审批 reason 翻译成人话三元组（标题/副标题/正文），供 toast 分层显示。
// 纯函数，便于测试。输入示例：
//   "escalate sandbox to danger-full-access: 用户明确要求在桌面创建 Word 文件，桌面路径在会话工作区之外"
// 输出：{ kind:'approval', title:'需要批准 · pwsh', subtitle:'DSH 想在工作区外写入文件', body:'用户请求在桌面创建 Word 文件' }
function formatApproval(toolName, reason) {
  const tool = String(toolName || 'tool')
  const raw = String(reason || '')
  const modeMatch = raw.match(/escalate sandbox to\s+([\w-]+)\s*:\s*([\s\S]*)/i)
  const mode = modeMatch ? modeMatch[1] : ''
  const justification = sanitizeForToast(modeMatch ? modeMatch[2] : raw)
  const modeText = {
    'danger-full-access': 'DSH 想在工作区外写入文件',
    'workspace-write': 'DSH 想扩大写入范围',
  }
  const subtitle = modeText[mode] || (mode ? 'DSH 请求提升权限：' + mode : 'DSH 需要你批准一项操作')

  // 正文按行业惯例输出固定人话模板，不逐字展示模型自由生成的 justification
  // （模型会写出"你再次要求提权…所以要一次 danger-full-access 批准"这类流水账+黑话）。
  // 策略：识别意图关键词 → 固定模板；长路径/黑话一律不进正文。
  let body
  const j = justification
  if (/桌面|desktop/i.test(j)) {
    body = '目标：桌面（工作区外）'
  } else if (/工作区外|outside.*workspace|workspace.*outside/i.test(j)) {
    body = '目标：工作区外的路径'
  } else if (/网络|network|联网/i.test(j)) {
    body = '目标：网络访问'
  } else if (j.length > 0 && !/\b(danger|full-access|escalat|sandbox|提权|批准|permission)\b/i.test(j)) {
    // 没有黑话、也不是长流水账：保留清洗后的简短理由（截断到 80 字）
    body = j.length > 80 ? j.slice(0, 80) + '…' : j
  } else {
    body = ''
  }
  return {
    kind: 'approval',
    title: '需要批准 · ' + tool,
    subtitle,
    body: body || '请回到 DSH 查看审批卡片',
  }
}

// XML 1.0 里非法的字符 + 孤立代理项（审计 R4）。这两类一旦进 toast XML，
// XmlDocument.LoadXml 会抛 0xC00CE508，整条通知静默消失，而失败只写进默认关闭的 diag。
const XML_ILLEGAL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFE\uFFFF]/g
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g
function xmlSafe(text) {
  return String(text ?? '').replace(LONE_SURROGATE_RE, '').replace(XML_ILLEGAL_RE, '')
}

// 把 DSH 回复原文清洗成适合原生 toast 的纯文本摘要（对齐 Claude/Codex 的克制风格）。
// 去掉：emoji（各种 unicode 符号/表情区）、markdown 强调符、换行/制表、多余空白。
// 纯函数便于测试。注意：中文/日文等表意文字保留，只剥装饰性符号。
function sanitizeForToast(text) {
  let s = String(text ?? '')
  // 先剔除 XML 非法码点与孤立代理项（审计 R4：否则整条 toast 解析失败、静默丢失）
  s = xmlSafe(s)
  // 去 emoji / 装饰符号：用 unicode property escape（Node 支持），删掉 Extended_Pictographic + 杂项符号
  try {
    s = s.replace(/[\p{Extended_Pictographic}\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{2190}-\u{21FF}\u{2900}-\u{297F}\u{2B00}-\u{2BFF}\u{1F1E6}-\u{1F1FF}]/gu, '')
  } catch { /* 老 Node 不支持 property escape：退化为只删常见 emoji 区 */ s = s.replace(/[\uD83C-\uDBFF][\uDC00-\uDFFF]/g, '') }
  s = s
    .replace(/\*\*|__|`/g, '')        // markdown 强调/代码符
    .replace(/^#{1,6}\s*/gm, '')      // markdown 标题符
    .replace(/^\s*[-*+]\s+/gm, '')    // markdown 列表符
    .replace(/[\r\n\t]+/g, ' ')       // 换行/制表 → 空格
    .replace(/\s{2,}/g, ' ')          // 连续空白压成一个
    .trim()
  // 截到 140 个码点（审计 R4：按 UTF-16 单元切会把代理对切成孤立代理项，XML 直接失败）
  const cps = Array.from(s)
  if (cps.length > 140) {
    let cut = cps.slice(0, 140).join('')
    const lastStop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('. '), cut.lastIndexOf(' '))
    if (lastStop > 80) cut = cut.slice(0, lastStop + (cut[lastStop] === ' ' ? 0 : 1))
    s = cut.trim() + '…'
  }
  return s
}

// 完成任务的三元组：标题=状态，副标题=会话名，正文=回复摘要
function formatCompletion(title, body) {
  return {
    kind: 'success',
    title: '任务完成 · ' + String(title || 'DSH').slice(0, 40),
    subtitle: '一轮工作已正常结束',
    body: sanitizeForToast(body) || '回到 DSH 查看结果',
  }
}

// 子代理过滤（源码实证 SessionHeader：origin==='subagent' || delegationDepth>0）。
// 主会话通知已覆盖子代理工作，子代理自己不再弹，避免重复打扰。纯函数便于测试。
function isSubagent(session) {
  const h = session?.header
  return h?.origin === 'subagent' || ((h?.delegationDepth ?? 0) > 0)
}

// needs-input（用户在场外提问 / 计划审阅）的三元组。
// 数据源：tool/call 的 arguments（JSON 文本）。纯函数便于测试。
function formatNeedsInput(sessionTitle, questions, toolName, isPlan) {
  const first = Array.isArray(questions) ? questions[0] : undefined
  const opts = Array.isArray(first?.options)
    ? first.options.map(o => o?.label).filter(Boolean) : []
  const detail = String(first?.question || first?.detail || '')
    .replace(/^\s*#+\s*/, '') // 计划标题行可能残留 markdown #（fail-safe）
    .replace(/\s+/g, ' ').trim()
  const options = opts.length ? '（' + opts.slice(0, 3).join(' / ') + '）' : ''
  const tool = String(toolName || 'tool')
  const subtitle = isPlan ? '计划待你审阅' : 'DSH 在等你输入'
  return {
    kind: 'needs-input',
    title: ('等你回答 · ' + String(sessionTitle || 'DSH')).slice(0, 40),
    subtitle,
    body: sanitizeForToast(detail + options) || '请回到 DSH 查看提问（' + tool + '）',
  }
}

// 异常结束（error / max-tokens / blocked / aborted-hook / 未知 kind）的三元组。
// error 按 code 路由，不解析 message 文本（源码实证 dsh-llm/README.md:73）。纯函数便于测试。
function formatTurnProblem(reason, sessionTitle, draftText) {
  const k = reason?.kind
  const st = String(sessionTitle || 'DSH').slice(0, 24)
  let title, subtitle, body
  if (k === 'error') {
    const code = String(reason?.error?.code || '')
    // DSH 对非 HarnessError 返回 code='UNKNOWN'（dsh-llm harnessErrorCode）；
    // 此时标题显示会话名，避免难看的"出错 · UNKNOWN"
    title = '出错 · ' + (code && code !== 'UNKNOWN' ? code.slice(0, 24) : st)
    subtitle = '一轮工作失败'
    body = String(reason?.error?.message || '').replace(/\s+/g, ' ').trim()
  } else if (k === 'max-tokens') {
    title = 'Token 用尽 · ' + st
    subtitle = '一轮工作因长度上限停止'
    body = '请回到 DSH 续写或换模型'
  } else if (k === 'blocked') {
    title = '被阻塞 · ' + st
    subtitle = '一轮工作无法继续'
    body = String(draftText || '').slice(0, 140)
  } else if (k === 'aborted') {
    title = '需要你关注 · ' + st
    subtitle = 'DSH 工作被中断'
    body = String(reason?.reason?.reason || '请回到 DSH 查看')
  } else {
    title = '需要你关注 · ' + st
    subtitle = '一轮工作异常结束'
    body = '请回到 DSH 查看'
  }
  return {
    kind: 'error',
    title: sanitizeForToast(title).slice(0, 40),
    subtitle,
    body: sanitizeForToast(body) || '请回到 DSH 查看',
  }
}

// 空闲提醒的固定人话三元组：不给模型自由文本，不暴露内部阈值/黑话。
function formatIdle(sessionTitle) {
  return {
    kind: 'idle',
    title: ('等你继续 · ' + String(sessionTitle || 'DSH')).slice(0, 40),
    subtitle: '这轮已经停下一段时间了',
    body: '回到 DSH 继续，或开始新任务',
  }
}

// PowerShell 5.1 脚本：用 WinRT ToastNotificationManager 弹原生 toast。
// 传值走环境变量 + \uXXXX 纯 ASCII，绕开 PS 5.1 的 GBK 管道乱码；
// XML 转义用 SecurityElement::Escape 防注入。自建 AUMID 'DshNotification'（已注册）。
// 三行 text（标题/副标题/正文）+ 可配置音效。
// 🔴 故意不放 <image>：appLogoOverride 会变成正文大圆圈；鲸鱼改由 AUMID 身份链
//    （纯路径 IconUri + 带 AUMID 属性的快捷方式 + 进程声明）显示在标题栏左侧小图标位。
const TOAST_SCRIPT = `$ErrorActionPreference = 'Stop'
# 摘掉外部编译器的库路径：用户机器上 LIB/INCLUDE 可能指向已删除的 旧版 VC 目录，
# 会让下面那步现场编译直接失败，整条通知脚本就中止了（真机根因，2026-11-29）。
foreach ($v in 'LIB','INCLUDE','LIBPATH') { try { Remove-Item -Path ('Env:' + $v) -ErrorAction SilentlyContinue } catch { } }
# 让 stderr 走 UTF-8：Node 侧按 UTF-8 解码，否则中文报错会变成一堆 ◆◆（实测踩过）
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
# 通知身份：由 Host 侧解析后注入（优先用 DSH 自带身份，见 identity.js）。
# 实测（2026-11-29）：CreateToastNotifier(显式 AUMID) **不需要**先声明进程 AUMID，
# 所以这里不再现场编译 C# —— 那段编译依赖 csc 与干净的 PATH，正是用户机器上失败的那一步
# （用户的 LIB/INCLUDE 指向已删除的 旧版 VC 目录 → Add-Type 失败 → 整条脚本中止 → 一条都不弹）。
$aumid = $env:DSH_TOAST_AUMID
if (-not $aumid) { $aumid = 'DshNotification' }
function Decode-UE([string]$s) {
  if (-not $s) { return '' }
  return [regex]::Replace($s, '\\\\u([0-9a-fA-F]{4})', {
    param($m) [string][char][Convert]::ToInt32($m.Groups[1].Value, 16)
  })
}
$t = [System.Security.SecurityElement]::Escape((Decode-UE $env:DSH_TOAST_TITLE))
$s = [System.Security.SecurityElement]::Escape((Decode-UE $env:DSH_TOAST_SUBTITLE))
$b = [System.Security.SecurityElement]::Escape((Decode-UE $env:DSH_TOAST_BODY))
$audio = $env:DSH_TOAST_AUDIO
if (-not $audio) { $audio = 'Notification.IM' }
$audioXml = if ($audio -eq 'None') { '<audio silent="true"/>' } else { '<audio src="ms-winsoundevent:' + [System.Security.SecurityElement]::Escape($audio) + '" loop="false"/>' }
# 点击回跳（实验性，默认关）：点 toast 用协议激活拉起 DSH。非打包 AUMID 的协议激活行为
# 需真机验证——设 DSH_NOTIFICATION_CLICK=1 开启。launch 指向已注册的 dsh:// 协议。
$click = $env:DSH_TOAST_CLICK
$launchXml = ''
$launch = $env:DSH_TOAST_LAUNCH
if (-not $launch) { $launch = 'dsh://open' }
if ($click -eq '1') { $launchXml = ' activationType="protocol" launch="' + [System.Security.SecurityElement]::Escape($launch) + '"' }
# 审批通知驻留：scenario="reminder" 让 toast 停在屏幕上直到用户处理；duration="long" 是兜底（约 25s）。
# 未打包应用上平台可能忽略 reminder，此时至少 long 生效——fail-open，不影响投递本身。
$stickyXml = ''
if ($env:DSH_TOAST_STICKY -eq '1') { $stickyXml = ' scenario="reminder" duration="long"' }
# toast 按钮（默认关）：XML 已由 Node 侧转义，这里只还原 unicode 转义，不再二次转义。
# 关闭时不追加任何内容，保证默认 toast XML 与改动前逐字节一致。
$bodyXml = $audioXml
if ($env:DSH_TOAST_ACTIONS) { $bodyXml = $audioXml + [Environment]::NewLine + (Decode-UE $env:DSH_TOAST_ACTIONS) }
$xml = @"
<toast$launchXml$stickyXml>
  <visual><binding template="ToastGeneric">
    <text>$t</text>
    <text>$s</text>
    <text>$b</text>
  </binding></visual>
  $bodyXml
</toast>
"@
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType=WindowsRuntime] | Out-Null
$doc = New-Object Windows.Data.Xml.Dom.XmlDocument
$doc.LoadXml($xml)
$toast = New-Object Windows.UI.Notifications.ToastNotification($doc)
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid)
# 🔴 2026-11-30 用户模拟复核 P0-1/P1-1：系统以 MANIFEST / 用户 / 策略为由禁用时，
# Show() 不抛异常、通知被**静默丢弃** → 旧脚本仍 exit 0，Host 把它当"投递成功"，
# 状态行于是显示绿色"最近一条真发成功"。Show 前先读 Setting：命中已知禁用值就
# 写 stderr 并以退出码 3 结束，把"静默丢弃"变成可见失败（Host 侧据此记确定性失败）。
# 读 Setting 失败时 fail-open（继续 Show），不因为探测异常把正常通知拦掉。
$notifierSetting = $null
try { $notifierSetting = [string]$notifier.Setting } catch { $notifierSetting = $null }
$knownDisabled = @('DisabledForApplication','DisabledForUser','DisabledByGroupPolicy','DisabledByManifest')
if ($notifierSetting -and ($knownDisabled -contains $notifierSetting)) {
  [Console]::Error.WriteLine('toast suppressed by Windows: Setting=' + $notifierSetting)
  exit 3
}
$notifier.Show($toast)
`
// 兜底脚本的概念已取消（2026-11-29）：旧版这里会"去掉现场编译 C# 的标记块再发一次"，
// 但现在 toast 路径不再编译任何东西，失败只可能来自 WinRT/系统侧，重试同一脚本没有意义。
// 保留这个导出名是为了让 __test 与旧测试不炸；它现在与 TOAST_SCRIPT 完全相同。
const TOAST_SCRIPT_BASIC = TOAST_SCRIPT

// toast 脚本在 Show 前发现"Windows 明确禁用"时的退出码（见 TOAST_SCRIPT 里的 $knownDisabled）。
// 这是**确定性失败**：脚本本身没坏，是系统拒绝显示，再回退 TOAST_SCRIPT_BASIC 重跑同一脚本
// 只会再被拒一次、还会把"静默丢弃"伪装成"发过了"——所以绝不为这个码回退。
export const TOAST_SUPPRESSED_EXIT = 3
/** 纯函数（便于单测）：这次投递结果是不是"系统明确拒发"的确定性失败。 */
export function isSuppressedDelivery(result) {
  return Boolean(result && result.code === TOAST_SUPPRESSED_EXIT)
}

/**
 * 语音播报念什么（纯函数，便于单测，P2-7）。
 * 审批通知的 body 会被调用方拼上「· 将执行：<命令>」预览（fireApprovalNotice），
 * 直接朗读等于把马上要执行的命令念出来：噪声大，也让人担心隐私。所以审批只念
 * title + subtitle（摘要），其余类型保持原行为（title/subtitle/body 全念）。
 */
export function buildTtsText(formatted) {
  const f = formatted || {}
  const parts = [f.title, f.subtitle]
  if (String(f.kind) !== 'approval') parts.push(f.body)
  return parts
    .map((p) => (typeof p === 'string' ? p : ''))
    .filter(Boolean)
    .join('。')
}

// 统一投递入口：类型白名单过滤 + per-event 音效。三处通知共用。
// onDelivered 仅在类型通过白名单、真的要投递时调用——用于冷却窗标记（修审计 A：
// 被过滤掉的类型不能标记高优先级，否则会静默吞掉后续完成通知）。
async function deliverTyped(formatted, opts = {}) {
  if (!formatted) return
  // 🔔 按会话免打扰：命中会话的通知像全局静音一样直接丢弃——不弹 toast、不写历史、
  // 不播 TTS/自定义音，也不排队补发。只拦 OS toast；审批/提问的应用内卡片由 DSH 自己管，
  // waterfall 与裁决逻辑完全不动。
  const sid = opts.sessionId
  if (typeof sid === 'string' && MUTED_SESSIONS.includes(sid)) {
    diag('suppressed by muted session: ' + sid.slice(0, 40))
    return
  }
  // 空闲提醒有自己的开关，不该被四类类型白名单误杀；其它类型照旧过滤。
  if (!opts.skipTypeFilter && !isTypeAllowed(formatted.kind, ALLOWED_TYPES, TYPES_MODE)) return
  if (typeof opts.onDelivered === 'function') {
    try { opts.onDelivered() } catch { /* fail-open */ }
  }
  const { onDelivered, actionsXml, skipTypeFilter, ...rest } = opts
  // 🔴 跳具体会话：所有通知类型统一生成 launch（审批 builder 传入的显式值优先）。
  // 之前只有审批通知带 sessionId，完成/提问/出错/空闲都只聚焦窗口。
  if (CLICK_ENABLED && !rest.launch && typeof sid === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(sid)) {
    const navToken = navVerifier.issue()
    if (navToken) {
      rest.launch = 'dshnotify://act?op=open&t=' + encodeURIComponent(navToken) + '&k=' + encodeURIComponent(sid)
    }
  }
  let resolvedActions = actionsXml || ''
  // 暂停按钮默认关；审批通知若显式传了"回到 DSH"按钮则以显式值为准（避免超过 5 个按钮）。
  if (!resolvedActions && PAUSE_BUTTONS) {
    try { resolvedActions = formatActionXml(buildToastActions({ token: actionVerifier.issue() })) } catch { /* fail-open */ }
  }
  // 历史：只记录固定人话模板的结果，禁止把模型/用户原文、token、凭据写进文件。
  if (HISTORY_ENABLED && process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
    try {
      // 写失败不再静默（死角审查 P3-5）：条目在内存基线里本就不存在，至少留一行诊断，
      // 下一次 add 会重试直读恢复；这里不重试以免放大故障。
      void historyStore.add({
        ts: Date.now(),
        kind: formatted.kind,
        title: String(formatted.title || '').slice(0, 200),
        subtitle: String(formatted.subtitle || '').slice(0, 300),
        sessionId: opts.sessionId,
      }).then((ok) => {
        if (!ok) actionDiag('history add failed (dropped): kind=' + formatted.kind + ' readFailed=' + String(historyStore.readFailed))
      }).catch(() => { /* ignore */ })
    } catch { /* fail-open */ }
  }
  // 外部音/TTS 与 toast 同源会双响：启用任一就把 toast 音设为静音，由旁路脚本发声。
  // 🔴 复查 P2：脚本文件缺失时不能把 toast 也静音（否则通知完全无声）。
  const customPath = typeof CUSTOM_SOUNDS[formatted.kind] === 'string' ? CUSTOM_SOUNDS[formatted.kind] : ''
  const selectedSound = audioFor(formatted.kind)
  const loopWav = LOOP_SOUND_FALLBACK[selectedSound]
  const loopPath = loopWav ? join(process.env.WINDIR || 'C:\\Windows', 'Media', loopWav) : ''
  // 用户选了自定义文件优先；否则 Looping* 走系统 wav 近似（和试听一致），保证真有声音
  const effectivePath = customPath || loopPath
  // 异步校验（死角审查 P3-6）：自定义音在死网盘上时同步 stat 会冻住事件循环；
  // 系统 wav（Looping 近似）也在本地盘，统一走异步+超时，失败回退默认音。
  // B5 系统免打扰门控：只跳过插件自播的旁路音频（TTS / 自定义音 / Looping 音近似），
  // toast 本身的提示音照常（audio 回落到 selectedSound）；审批通知不过门控、永远发声；
  // 状态未知（读不到 DND）时 isDndGated 返回 false = fail-open，照常发声。
  const dndGated = isDndGated({ settingEnabled: RESPECT_SYSTEM_DND, dndState, kind: formatted.kind })
  const canPlayFile = !dndGated && !!effectivePath && existsSync(PLAY_FILE_SCRIPT) && await validatePlayableFileAsync(effectivePath)
  const ttsWanted = TTS_ENABLED && !dndGated
  const canSpeak = ttsWanted && existsSync(SPEAK_SCRIPT)
  // P2-7：语音文本由纯函数生成（审批不念命令预览）。
  const ttsText = canSpeak ? buildTtsText(formatted) : ''
  const tts = ttsText ? { text: ttsText, voice: TTS_VOICE } : null
  if (dndGated) {
    const skipped = []
    if (TTS_ENABLED) skipped.push('tts')
    if (effectivePath) skipped.push('audio')
    if (skipped.length) actionDiag('dnd gate: skip ' + skipped.join('|') + ' kind=' + formatted.kind)
  }
  if (ttsWanted && !canSpeak) actionDiag('TTS skipped: speak.ps1 missing, keeping toast sound')
  if (!dndGated && customPath && !canPlayFile) actionDiag('custom audio skipped: script or audio file missing/invalid, keeping toast sound')
  // NO_TOAST=1 是测试模式，不能把假日志写进生产诊断文件
  if (loopPath && canPlayFile && !customPath && process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
    actionDiag('loop sound fallback: ' + selectedSound + ' -> ' + loopPath)
  }
  return deliver(formatted.title, formatted.subtitle, formatted.body, {
    audio: (canPlayFile || canSpeak) ? 'None' : selectedSound,
    ...rest,
    actionsXml: resolvedActions,
    // 只有校验通过才把旁路交给播放脚本（旧接法校验不过也 spawn 一次注定失败的播放）；
    // toast 被静音时带上 fallbackAudio，旁路真的播失败就用默认音效重投一条（见 deliver）。
    ...(canPlayFile ? { audioFile: effectivePath } : {}),
    ...((canPlayFile || canSpeak) ? { fallbackAudio: selectedSound } : {}),
    ...(tts ? { tts } : {}),
  })
}

// 把字符串编码成 \uXXXX 纯 ASCII（UTF-16 码元逐个编码）
function toUnicodeEscapes(s) {
  let out = ''
  const str = String(s ?? '')
  for (let i = 0; i < str.length; i++) {
    out += '\\u' + str.charCodeAt(i).toString(16).padStart(4, '0')
  }
  return out
}

// 试听：响一次就够，不等子进程（最多 2.5s），失败只写诊断，绝不 throw 进 cordis fiber。
function previewSound(sound) {
  if (sound === 'None') return false // 静音选项没有声音可试听，静默成功
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return false // 测试期不真出声
  const now = Date.now()
  if (now - lastPreviewAt < PREVIEW_MIN_GAP_MS) return false // 快速翻选项时合并
  lastPreviewAt = now
  try {
    const child = spawn(
      POWERSHELL_EXE,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PREVIEW_SCRIPT, '-Sound', sound],
      { stdio: 'ignore', windowsHide: true, env: psEnv() },
    )
    child.on('error', (e) => diag('preview spawn error: ' + e.message))
    child.on('exit', (code) => diag('preview exit code=' + code))
    if (typeof child.unref === 'function') child.unref()
    return true
  } catch (e) {
    diag('preview FAILED: ' + (e?.message || String(e)))
    return false
  }
}

// 枚举本机已安装语音（TTS 下拉用）。读 stdout，超时 4s，失败返回空数组（fail-open）。
function listVoices() {
  return new Promise((resolve) => {
    let settled = false
    const finish = (voices) => { if (!settled) { settled = true; resolve(voices) } }
    try {
      const child = spawn(POWERSHELL_EXE, [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SPEAK_SCRIPT, '-List',
      ], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: psEnv() })
      let out = ''
      child.stdout?.on('data', (c) => { out += c; if (out.length > 8192) child.kill() })
      const timer = setTimeout(() => { try { child.kill() } catch { /* ignore */ } }, 4000)
      child.on('error', () => { clearTimeout(timer); finish([]) })
      child.on('close', () => {
        clearTimeout(timer)
        const names = String(out).split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 32)
        finish(names)
      })
    } catch { finish([]) }
  })
}

/**
 * 外部旁路音频的互斥策略（纯函数，便于单测，P2-7）。
 * 旧实现把「自定义音/循环 wav」与「语音播报」两个旁路 job 各自 unref 并行 spawn：
 * 用户同时开启两者时会两段声音叠在一起、互相盖住。产品契约（与 client 设置页文案一致）：
 * **语音播报优先** —— 同时可用时只播 TTS，自定义音让位。
 * 为什么不让自定义音先播、TTS 后播：play-file.ps1 固定 Start-Sleep 5s 才退出，串行会把
 * 语音推迟 5 秒，比少播一段提示音更糟。
 * @param {{audioFile?: string, ttsText?: string}} opts
 * @returns {{playFile: boolean, speak: boolean, suppressedFile: boolean}}
 */
// 旁路音频文件可用性校验（C1 第 2 轮 F2）：toast 是否为旁路静音，取决于文件真的能播，
// 不能只看 existsSync——.txt/名为 dir.wav 的目录都能通过存在性检查、播放时才失败，
// 那时 toast 已被静音，通知就完全无声。校验：真实文件、非空、扩展白名单（与 play-file.ps1 一致）、
// 关键格式做魔数嗅探（wav=RIFF/WAVE、mp3=ID3 或帧同步、m4a=ftyp、flac=fLaC、
// wma=ASF GUID、aac=ADTS 同步/ID3/ftyp）。死角审查补：25MB 上限、符号链接拒绝
//（映射死网盘/junction 指向死 UNC 时同步 stat 可冻住事件循环数十秒）。
// 无头裸 AAC 无法可靠解码，按无效回退默认音。任何异常一律 false（回退 toast 默认音）。
const PLAYABLE_AUDIO_EXTS = new Set(['.wav', '.mp3', '.m4a', '.wma', '.aac', '.flac'])
const MAX_AUDIO_BYTES = 25 * 1024 * 1024
const ASF_HEADER_GUID = [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c]
function playableHeadOk(ext, head, n) {
  if (n < 4) return false
  const s4 = (o) => head.toString('latin1', o, o + 4)
  if (ext === '.wav') return n >= 12 && s4(0) === 'RIFF' && s4(8) === 'WAVE'
  if (ext === '.mp3') return head.toString('latin1', 0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)
  if (ext === '.m4a') return n >= 8 && s4(4) === 'ftyp'
  if (ext === '.flac') return s4(0) === 'fLaC'
  if (ext === '.wma') return n >= 16 && ASF_HEADER_GUID.every((b, i) => head[i] === b)
  if (ext === '.aac') return (head[0] === 0xff && (head[1] & 0xf6) === 0xf0) || s4(0) === 'ID3' || (n >= 8 && s4(4) === 'ftyp')
  return false
}
function playableExtOf(p) {
  if (typeof p !== 'string' || !p) return ''
  const m = /\.([a-z0-9]+)$/i.exec(p.trim())
  return m ? '.' + m[1].toLowerCase() : ''
}
export function validatePlayableFile(p) {
  let fd = null
  try {
    const ext = playableExtOf(p)
    if (!PLAYABLE_AUDIO_EXTS.has(ext)) return false
    const lst = lstatSync(p)
    if (lst.isSymbolicLink()) return false // 符号链接/junction 一律拒绝（死网盘防冻）
    if (!lst.isFile() || lst.size <= 0 || lst.size > MAX_AUDIO_BYTES) return false
    fd = openSync(p, 'r')
    const head = Buffer.alloc(16)
    const n = readSync(fd, head, 0, 16, 0)
    return playableHeadOk(ext, head, n)
  } catch {
    return false
  } finally {
    if (fd !== null) { try { closeSync(fd) } catch { /* ignore */ } }
  }
}
// 异步版本：投递路径用它——stat/open 走线程池并加 3s 超时，死网盘只会让这一条
// 回退默认音，不会冻住 Host 事件循环（同步版本仅供测试/探针）。
export async function validatePlayableFileAsync(p) {
  const ext = playableExtOf(p)
  if (!PLAYABLE_AUDIO_EXTS.has(ext)) return false
  const TIMEOUT = Symbol('timeout')
  const withTimeout = async (promise) => {
    let timer = null
    try {
      return await Promise.race([
        promise,
        new Promise((resolve) => { timer = setTimeout(() => resolve(TIMEOUT), 3000) }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  let handle = null
  try {
    const lst = await withTimeout(fsp.lstat(p))
    if (lst === TIMEOUT || !lst || lst.isSymbolicLink()) return false
    if (!lst.isFile() || lst.size <= 0 || lst.size > MAX_AUDIO_BYTES) return false
    handle = await withTimeout(fsp.open(p, 'r'))
    if (handle === TIMEOUT || !handle) return false
    const head = Buffer.alloc(16)
    const { bytesRead } = await withTimeout(handle.read(head, 0, 16, 0))
    if (bytesRead === TIMEOUT || !bytesRead) return false
    return playableHeadOk(ext, head, bytesRead)
  } catch {
    return false
  } finally {
    if (handle) { try { await handle.close() } catch { /* ignore */ } }
  }
}

export function planExternalAudio({ audioFile, ttsText } = {}) {
  const speak = typeof ttsText === 'string' && ttsText.length > 0
  const hasFile = typeof audioFile === 'string' && audioFile.length > 0
  return {
    playFile: hasFile && !speak,
    speak,
    suppressedFile: hasFile && speak,
  }
}

// 外部音频/TTS：与 toast 完全解耦的旁路播放。失败只写诊断；不 await、不占住 fiber。
// 文本/路径只走环境变量（不拼命令行），路径由 play-file.ps1 自己再校验一次。
// 死角审查 P3-3：跨通知串行队列——旧实现每条通知各 spawn 一个，两个会话同时完成时
// 两段 TTS 叠音互相盖住；speak.ps1 同步阻塞无超时，设备挂起时进程可无限滞留累积。
// 现在同一时刻只跑一个 job（队列上限 4，满了丢弃并触发默认音重投），每个 job 30s 强杀。
const audioJobQueue = []
let audioJobRunning = false
function pumpAudioQueue() {
  if (audioJobRunning) return
  const job = audioJobQueue.shift()
  if (!job) return
  audioJobRunning = true
  let settled = false
  let timer = null
  const done = () => {
    if (settled) return
    settled = true
    if (timer) clearTimeout(timer)
    audioJobRunning = false
    pumpAudioQueue()
  }
  let child
  try {
    child = spawn(POWERSHELL_EXE, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', job.script,
    ], { stdio: 'ignore', windowsHide: true, env: psEnv(job.extra) })
  } catch (e) {
    diag('external audio FAILED: ' + (e?.message || String(e)))
    job.notifyFail('spawn throw')
    done()
    return
  }
  timer = setTimeout(() => {
    actionDiag('external audio timeout kill: ' + job.script)
    try { child.kill() } catch { /* ignore */ }
    job.notifyFail('timeout')
    done()
  }, 30000)
  if (timer && typeof timer.unref === 'function') timer.unref()
  child.on('error', (e) => {
    diag('external audio spawn error: ' + e.message)
    actionDiag('external audio spawn error: ' + e.message)
    job.notifyFail('spawn error')
    done()
  })
  child.on('exit', (code) => {
    actionDiag('external audio exit=' + code)
    // 播放失败（退出码非 0）若 toast 已被静音，通知会完全无声——回调让 deliver 用默认音重投。
    if (code !== 0) job.notifyFail('exit=' + code)
    done()
  })
  if (typeof child.unref === 'function') child.unref()
}
function spawnExternalAudio(opts, onFail) {
  // 旁路失败回调只触发一次（策略保证至多一个 job；双保险防重复重投）。
  let failNotified = false
  const notifyFail = (why) => {
    if (failNotified) return
    failNotified = true
    try { if (typeof onFail === 'function') onFail(why) } catch { /* ignore */ }
  }
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return
  const policy = planExternalAudio({
    audioFile: opts.audioFile,
    ttsText: opts.tts && opts.tts.text,
  })
  if (policy.suppressedFile) actionDiag('custom audio suppressed: tts enabled')
  const jobs = []
  if (policy.playFile) {
    if (existsSync(PLAY_FILE_SCRIPT)) {
      actionDiag('custom audio spawn: ' + String(opts.audioFile).slice(0, 120))
      jobs.push([PLAY_FILE_SCRIPT, { DSH_NOTIFICATION_AUDIO_FILE: opts.audioFile }])
    } else {
      // 死角审查 TOCTOU：投递时脚本还在、spawn 时被删——toast 已静音，必须触发默认音重投
      actionDiag('custom audio script missing at spawn, keeping toast sound via fallback')
      notifyFail('play script missing')
    }
  }
  if (policy.speak) {
    if (existsSync(SPEAK_SCRIPT)) {
      jobs.push([SPEAK_SCRIPT, {
        DSH_NOTIFICATION_TTS_TEXT: toUnicodeEscapes(opts.tts.text),
        DSH_NOTIFICATION_TTS_VOICE: opts.tts.voice || '',
      }])
    } else {
      actionDiag('tts script missing at spawn, keeping toast sound via fallback')
      notifyFail('speak script missing')
    }
  }
  for (const [script, extra] of jobs) {
    if (audioJobQueue.length >= 4) {
      actionDiag('external audio dropped: queue full')
      notifyFail('queue full')
      continue
    }
    audioJobQueue.push({ script, extra, notifyFail })
  }
  if (jobs.length) pumpAudioQueue()
}

// 清掉上次进程异常退出留下的 toast 脚本（审计 #21）。只删 24 小时前的，
// 避免误删同机另一个实例正在解析的文件。
function cleanupStaleToastScripts() {
  try {
    const dir = process.env.TEMP || process.cwd()
    // toast 临时脚本 + PowerShell 探针临时脚本（2026-11-30 复核顺手项）：
    // 两者都是 24h 前遗留就清掉；探针脚本正常路径会在 finally 里删，进程被杀才会残留。
    const staleName = /^dsh-notification-(?:toast-\d+-[a-z0-9]+|psprobe-\d+)-[a-f0-9]{8}\.ps1$/
    for (const name of readdirSync(dir)) {
      if (!staleName.test(name)) continue
      const p = join(dir, name)
      try {
        if (Date.now() - statSync(p).mtimeMs > 86400000) unlinkSync(p)
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

// 收子进程输出：PowerShell 5.1 的中文报错是**系统 ANSI（GBK）**编码，直接按 UTF-8 解会变成一堆 ◆◆。
// 解码实现统一放在 bytes-decode.js（toast 的 stderr 与探针的 stdout/stderr 共用一份，P2-8）。

// 跑一次 toast 脚本：独立临时文件 → spawn → 收 stderr → 清理。
// 抽出来是为了"失败后用不含 C# 的脚本再发一次"这条兜底路径（见 deliver）。
async function runToastScript(scriptText, env) {
  let scriptPath
  try {
    // 🔴 每次投递一个独立脚本文件（审计 #3）：共用文件名时，后一条会截断前一条正在被
    //    PowerShell 解析的脚本，先退出的 finally 又会删掉后一条还要用的文件。
    scriptPath = join(
      process.env.TEMP || process.cwd(),
      `dsh-notification-toast-${process.pid}-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}.ps1`,
    )
    // 🔴 PS 5.1 无 BOM + 非 ASCII 会按 GBK 解码：脚本里含中文注释时后面的 $launchXml /
    //    $audioXml 会被破坏（实测 launch 消失 = 点击回跳一直没生效）。必须写 UTF-8 BOM。
    writeFileSync(scriptPath, '\uFEFF' + scriptText, 'utf8')
    const child = spawn(
      POWERSHELL_EXE,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      {
        cwd: process.env.TEMP || process.cwd(),
        // 2026-11-29：原来 stdio:'ignore' 把 PowerShell 的报错整个吞掉，"没弹"永远查不出原因。
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
        env,
      },
    )
    let stderrTail = ''
    try {
      child.stderr.on('data', (d) => { stderrTail = (stderrTail + decodeBytes(d)).slice(-2000) })
    } catch { /* ignore */ }
    const result = await new Promise((resolve) => {
      // 超时必须杀掉子进程：否则 PowerShell 与临时脚本会一直挂着（C1-1）
      const timer = setTimeout(() => {
        try { child.kill() } catch { /* ignore */ }
        resolve({ ok: false, code: null, timeout: true })
      }, 15000)
      child.on('error', (e) => { diag('spawn error: ' + e.message); clearTimeout(timer); resolve({ ok: false, code: null, error: e.message }) })
      // 'close' 而非 'exit'：exit 先于 stdio 关闭结算会丢尾部 stderr chunk（死角审查 P3-2）
      child.on('close', (code) => { diag('spawn exit code=' + code); clearTimeout(timer); resolve({ ok: code === 0, code }) })
    })
    result.stderrTail = stderrTail
    return result
  } catch (e) {
    return { ok: false, code: null, error: String(e?.message || e), stderrTail: String(e?.message || e).slice(0, 800) }
  } finally {
    if (scriptPath) {
      try {
        unlinkSync(scriptPath)
      } catch {
        // timeout-kill 后进程未完全退出时句柄可能还占着文件：延迟重试一次（死角审查 P3-9）
        const retryTimer = setTimeout(() => { try { unlinkSync(scriptPath) } catch { /* ignore */ } }, 500)
        if (retryTimer && typeof retryTimer.unref === 'function') retryTimer.unref()
      }
    }
  }
}

async function deliver(title, subtitle, body, opts = {}) {
  // 兼容旧调用：deliver(title, body) 两参数时，第二个其实是 body
  if (subtitle !== undefined && body === undefined) { body = subtitle; subtitle = '' }
  // 兜底：标题（含会话名）/副标题/正文都可能绕过 sanitizeForToast（审批预览、空闲提醒等），
  // 统一过一遍 XML 非法字符过滤，否则一条含 U+0001 的标题就能让整条 toast 静默消失（审计 R4）。
  title = xmlSafe(title)
  subtitle = xmlSafe(subtitle)
  body = xmlSafe(body)
  const audio = opts.audio || 'Notification.IM'
  const actionsXml = opts.actionsXml || '' // 已由调用方生成并转义；空串=无按钮
  // 测试开关：设 DSH_NOTIFICATION_NO_TOAST=1 时跳过 spawn（避免测试时真弹窗污染）
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return
  // 身份解析可能还没完成（启动竞态）：最多等 3 秒，拿不到就退到自己的 AUMID（旧行为）。
  await ensureIdentity()
  const aumid = activeAumid()
  // psEnv()：去掉 LIB/INCLUDE 之类的编译器库路径（历史根因；现在 toast 路径已不编译，
  // 但 PowerShell 仍可能被这些变量影响，保留清理没有坏处）
  const env = psEnv({
    DSH_TOAST_TITLE: toUnicodeEscapes(title),
    DSH_TOAST_SUBTITLE: toUnicodeEscapes(subtitle || ''),
    DSH_TOAST_BODY: toUnicodeEscapes(body),
    DSH_TOAST_AUMID: aumid,
    DSH_TOAST_AUDIO: audio || 'Notification.IM',
    DSH_TOAST_CLICK: CLICK_ENABLED ? '1' : '0',
    DSH_TOAST_LAUNCH: opts.launch || 'dsh://open',
    DSH_TOAST_STICKY: opts.sticky ? '1' : '0',
    // 关闭时连变量都不写入，保证默认态 env 与改动前一致
    ...(actionsXml ? { DSH_TOAST_ACTIONS: toUnicodeEscapes(actionsXml) } : {}),
  })
  // 整个函数体都在 try 里：任何同步抛错（含 spawn 本身）都不能冲进 cordis fiber，
  // 否则 Host 会 fatal load failure（已踩两次坑：inject 缺失、subprocess spec 形状）。
  try {
    diag('deliver spawn: ' + title.slice(0, 60))
    // TTS / 本地自定义音：与 toast 并行、不等待；音频由脚本自己校验，失败不影响通知。
    spawnExternalAudio(opts, (why) => {
      // 旁路播放失败且 toast 已被静音（fallbackAudio 存在）时，用默认音效重投一条，
      // 避免通知完全无声。重投不带 audioFile/tts（不会再触发旁路），actionsXml 原样
      // 复用（令牌仍在库里，点任意一条都能兑现，兑现后另一条的票自动失效）。
      if (!opts.fallbackAudio || opts._fallbackDone) return
      actionDiag('external audio failed (' + why + '), redelivering toast with default sound')
      void deliver(title, subtitle, body, {
        ...opts, audio: opts.fallbackAudio, audioFile: undefined, tts: undefined, _fallbackDone: true,
      })
    })
    let result = await runToastScript(TOAST_SCRIPT, env)
    // 兜底重试已取消（2026-11-29）：脚本不再现场编译 C#，同样的脚本再跑一次不会变好。
    // 2026-11-30 再钉一次：即使未来恢复"脚本编译/执行类错误"的兜底，也**绝不为退出码 3
    // （Windows 明确禁用、脚本在 Show 前主动退出）回退**——那是确定性失败，重试只会再被拒，
    // 还会把静默丢弃伪装成投递成功。lastDelivery.suppressed 让界面/诊断能直接看出这一层。
    const suppressed = isSuppressedDelivery(result)
    lastDelivery = {
      at: Date.now(), kind: 'toast', ok: result.ok, code: result.code,
      stderr: (result.stderrTail || '').slice(0, 800), fallback: false, suppressed,
      // 死角审查 P3-1：超时必须透传给界面/健康判定，否则 code=null 会被误归因成"PowerShell 无法启动"
      timeout: Boolean(result.timeout),
      // spawn 级错误（ENOENT/EACCES/被策略拦）的原文：排障时不能丢
      error: (result.error ? String(result.error) : '').slice(0, 300),
    }
    result.suppressed = suppressed // 返回值自带归因字段，调用方（如 /test）不读全局单槽防张冠李戴
    // 证据面：成功清零、失败累加；spawn 层面直接失败（找不到 powershell / 被拦）时记下来，
    // 免得自检还去跑注册脚本、然后报一堆误导性的错误。
    // P2-9：投递成功本身就证明 PowerShell 可用 → 恢复 psOk（并记时间供 30s 限频逻辑使用）。
    if (result.ok) { failStreak = 0; psOk = true; psOkAt = Date.now() } else { failStreak += 1 }
    if (!result.ok && result.code === null) {
      const why = String(result.stderrTail || '') + ' ' + String(result.error || '')
      if (/ENOENT|EPERM|EACCES|spawn/i.test(why)) { psOk = false; psOkAt = Date.now() }
    }
    if (!result.ok) {
      deliveryLog('FAILED code=' + result.code + (suppressed ? ' (windows-suppressed)' : '') +
        (result.timeout ? ' (timeout)' : '') +
        (result.stderrTail ? ' stderr=' + result.stderrTail.replace(/\s+/g, ' ').slice(0, 300) : '') +
        (result.error ? ' error=' + String(result.error).replace(/\s+/g, ' ').slice(0, 200) : ''))
    } else if (result.fallback) {
      deliveryLog('delivered via fallback (AUMID 段编译失败，已退化发送)')
    }
    return result
  } catch (e) {
    diag('deliver FAILED: ' + (e?.message || String(e)))
    lastDelivery = { at: Date.now(), kind: 'toast', ok: false, code: null, stderr: String(e?.message || e).slice(0, 800) }
    deliveryLog('FAILED throw: ' + String(e?.message || e).slice(0, 300))
    // fail-open：通知失败不影响会话，绝不 throw 进 cordis fiber
  }
}

// ── 自检 / 自动注册 ───────────────────────────────────────────────────────────
// 目标（用户 2026-11-29 明确要求）：装完就能用，不该让用户先问"怎么开始"。
// Windows 的行为是：没注册通知身份的应用，toast 会被**静默丢弃**——不报错、不进通知中心，
// 所以"历史里有、屏幕上没有"这种报告以前没有任何线索。这里把它变成自动修复 + 明说原因。
let lastDelivery = null   // 最近一次投递结果（只留成败与 stderr 尾巴，不含通知正文）
let selfState = null      // 最近一次自检：{ state, repair }
let selfCheckAt = 0
let protocolRefusedAt = 0 // 上次协议被占用（REFUSED）的时间：退避期内不重复 spawn
let selfRunning = null
// 证据面（2026-11-29 真机教训）：自检说「配置正常」不等于真能发出去。
// 一个用户 AUMID / 协议 / 开关全对，但发通知的脚本第一行就崩了 —— 自检绿、投递死。
// 所以健康判定必须同时看「最近一次真实投递的成败」与「能不能 spawn PowerShell」。
let failStreak = 0      // 连续投递失败次数
let psOk = null         // 能不能 spawn powershell.exe（null = 还没测）
// P2-9：psOk=false 原来在本进程内粘滞（一次瞬时 spawn 失败 → 永远报"PowerShell 被拦"）。
// 记下最后一次判定时间，超过 30s 允许在自检/状态路径上重探一次（见 refreshPsOk）。
let psOkAt = 0
// 2026-11-30 复核 V2：setting=DisabledByManifest / 未知枚举时 decideRepairs 恒 needsAumid=true，
// 但系统会持续拒绝 —— 加一个进程内一次性护栏，避免每个 180s TTL 的自动自检都重跑
// install-aumid.ps1（反复写 HKCU/快捷方式）。用户手动「自动修复」时允许再试一次。
let systemSettingInstallAttempted = false

// ── 通知身份（2026-11-29）───────────────────────────────────────────────────
// 旧方案：每个用户机器上都现场编译 C# 建一个带 AUMID 的快捷方式。这条路会被 VC 环境变量、
// 杀软拦编译、AppLocker 打断，用户侧表现是"一条通知都不弹"。实测 DSH 自己的开始菜单快捷方式
// 就带了一个可用的 AUMID —— 直接用它即可：不写注册表、不建快捷方式、不编译任何东西。
// 顺序（见 identity.js）：自己已注册过 > 指向当前程序的快捷方式 > 已知线索 > 都没有。
const IDENTITY_OVERRIDE = String(process.env.DSH_NOTIFICATION_IDENTITY || 'auto').toLowerCase()
let identity = { mode: 'unknown', aumid: OWN_AUMID, source: '', zeroWrites: false, matched: 'none' }
let identityReady = null
let identityResolvedAt = 0

function activeAumid() { return identity.aumid || OWN_AUMID }

function applyIdentityOverride(picked) {
  if (IDENTITY_OVERRIDE === 'own') {
    // 验证/排障用：强制走"自己的身份"（会注册）。默认 auto 不会走到这里。
    return { ...picked, mode: 'own', aumid: OWN_AUMID, zeroWrites: false, matched: 'forced-own', forced: true }
  }
  if (IDENTITY_OVERRIDE === 'host') {
    if (picked.mode === 'host') return { ...picked, forced: true }
    return { ...picked, mode: 'none', aumid: null, zeroWrites: false, matched: 'forced-host-unavailable', forced: true, reason: '宿主通知身份不可用' }
  }
  return picked
}

// 解析一次身份。失败不抛：通知逻辑必须 fail-open（退到自己的 AUMID，反正旧路径还在）。
async function resolveIdentity(trigger = 'startup') {
  const started = Date.now()
  let picked = null
  try {
    const run = await runPsFile(RESOLVE_SCRIPT, [], 20000, {
      DSH_RESOLVE_EXEC: process.execPath || '',
      DSH_RESOLVE_IDS: [OWN_AUMID, ...HOST_AUMID_HINTS].join('|'),
    })
    const parsed = parseResolveOutput(run.out)
    if (!parsed) {
      deliveryLog('identity probe returned no JSON code=' + run.code +
        (run.err ? ' err=' + String(run.err).replace(/\s+/g, ' ').slice(0, 200) : ''))
    } else {
      // DSH_NOTIFICATION_IDENTITY=host 时把"自己的身份"从候选里剔除，模拟"全新机器"：
      // 这样才能验证"没有任何旧身份时，是否真的会自动用上 DSH 自带的身份"。
      const identityOpts = IDENTITY_OVERRIDE === 'host'
        ? { execPath: process.execPath || '', ownAumid: null }
        : { execPath: process.execPath || '' }
      picked = pickIdentity(buildIdentityInput(parsed, identityOpts))
      deliveryLog('identity raw matched=' + (parsed.matched || []).length +
        ' probes=' + JSON.stringify((parsed.probes || []).map((p) => [p.id, p.setting, p.registered])).slice(0, 400))
    }
  } catch (e) {
    deliveryLog('identity resolve threw: ' + String(e?.message || e).slice(0, 200))
  }
  if (!picked) picked = { mode: 'none', aumid: null, source: '', zeroWrites: false, matched: 'probe-failed' }
  // 排障用：把"候选 → 结论"留痕（不含通知正文）。用户报"用了别人的身份/没识别出来"时先看这行。
  deliveryLog('identity picked=' + JSON.stringify(picked).slice(0, 300) + ' override=' + IDENTITY_OVERRIDE)
  identity = applyIdentityOverride(picked)
  identityResolvedAt = Date.now()
  deliveryLog('identity mode=' + identity.mode + ' aumid=' + (identity.aumid || '-') +
    ' matched=' + identity.matched + ' source=' + String(identity.source || '-').slice(0, 120) +
    ' trigger=' + trigger + ' ms=' + (Date.now() - started))
  return identity
}

// 已解析过就直接用；没解析过就等（最多等 3 秒，绝不因为探测慢而卡住通知）。
async function ensureIdentity() {
  if (identity.mode !== 'unknown') return identity
  if (!identityReady) identityReady = resolveIdentity('lazy')
  const timeout = new Promise((resolve) => setTimeout(() => resolve(identity), 3000))
  await Promise.race([identityReady, timeout])
  return identity
}

function deliveryLog(line) {
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return // 测试期不写生产日志
  try { appendFileSync(DELIVERY_LOG, `[${new Date().toISOString()}] ${line}\n`, 'utf8') } catch { /* ignore */ }
}

// 跑一个 ps1，收 stdout/stderr/退出码。超时就 kill，绝不让自检把 Host 挂住。
// 每个 PowerShell 子进程都用的干净环境：摘掉外部编译器的库路径。
// 为什么在宿主侧也做一次：脚本里的清理要等脚本跑起来才生效，而"起不来"也要防。
function psEnv(extra = {}) {
  const e = { ...process.env }
  for (const k of ['LIB', 'INCLUDE', 'LIBPATH', 'CL', '_CL_']) {
    delete e[k]
    delete e[k.toLowerCase()]
  }
  return { ...e, ...extra }
}

function runPsFile(file, args = [], timeoutMs = 25000, extraEnv = null) {
  return new Promise((resolve) => {
    // 2026-11-30 复核 N5：旧实现按 chunk 单独 decodeBytes 再拼字符串 —— GBK/UTF-8 的多字节字符
    // 一旦跨 chunk 边界（PowerShell 输出大、管道 flush 时机不定时很常见）就会被劈成两个替换符。
    // 现在只累积原始 Buffer，进程结束（close/timeout/error）时一次 Buffer.concat + decodeBytes。
    // 死角审查 P3-2：结算事件用 'close' 而非 'exit'——exit 先于 stdio 关闭，尾部 chunk 可能还没到。
    // 截断上限保持"最多 N 个字符"的原语义：先按 4N+4 字节截流（UTF-8/GBK 单字符最多 4 字节，
    // 4N 字节必定覆盖前 N 个字符），decode 后再 slice(0, N)，与旧 `out.length < 65536` 等效。
    const OUT_MAX_CHARS = 65536
    const ERR_MAX_CHARS = 8192
    const outChunks = []
    const errChunks = []
    let outBytes = 0
    let errBytes = 0
    let child
    let done = false
    const decodeAll = () => ({
      out: decodeBytes(Buffer.concat(outChunks)).slice(0, OUT_MAX_CHARS),
      err: decodeBytes(Buffer.concat(errChunks)).slice(0, ERR_MAX_CHARS),
    })
    const finish = (payload) => {
      if (done) return
      done = true
      const text = decodeAll()
      resolve(payload(text))
    }
    try {
      child = spawn(POWERSHELL_EXE, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { windowsHide: true, env: psEnv(extraEnv || {}) })
    } catch (e) {
      resolve({ code: -1, out: '', err: String(e?.message || e) })
      return
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      finish((t) => ({ code: null, out: t.out, err: t.err + '\n(timeout)' }))
    }, timeoutMs)
    try {
      child.stdout.on('data', (d) => {
        if (outBytes >= OUT_MAX_CHARS * 4 + 4) return // 只截流不中断：继续 drain，避免子进程管道写满
        outChunks.push(d)
        outBytes += d.length
      })
      child.stderr.on('data', (d) => {
        if (errBytes >= ERR_MAX_CHARS * 4 + 4) return
        errChunks.push(d)
        errBytes += d.length
      })
    } catch { /* ignore */ }
    child.on('error', (e) => { clearTimeout(timer); finish((t) => ({ code: -1, out: t.out, err: t.err + '\n' + String(e?.message || e) })) })
    child.on('close', (code) => { clearTimeout(timer); finish((t) => ({ code, out: t.out, err: t.err })) })
  })
}

// 能不能跑 **脚本文件**：这是"通知发不出去"最常见的一类（安全软件 / AppLocker / 组策略）。
// 🔴 2026-11-30 用户模拟复核 P0-2：旧探针只跑 `-Command 'exit 0'`，而内联命令**不受执行策略限制**。
// 组策略强制 AllSigned/Restricted 或 AppLocker 拦 .ps1 的机器上，-Command 照样 exit 0 → 探针说"正常"，
// 随后 notify-state / 注册 / 投递这些真正用 `-File` 的脚本全被拦，health 却报"身份未注册、点自动修复"，
// 用户点一辈子也修不好。所以探针必须与真实投递同形态：写一个临时 .ps1（纯 ASCII + UTF-8 BOM）用 -File 跑。
// 退出 0 才算可用；非 0 / 超时 / spawn 错误一律 false（health 据此报 powershell_blocked）。
const PS_PROBE_SCRIPT = 'exit 0\r\n'
function probePowerShell(timeoutMs = 12000) {
  return new Promise((resolve) => {
    let scriptPath = ''
    let child
    let settled = false
    const finish = (ok) => {
      if (settled) return
      settled = true
      if (scriptPath) { try { unlinkSync(scriptPath) } catch { /* ignore */ } }
      resolve(ok)
    }
    try {
      scriptPath = join(
        process.env.TEMP || process.cwd(),
        `dsh-notification-psprobe-${process.pid}-${randomUUID().slice(0, 8)}.ps1`,
      )
      // 与真实投递一致：PS 5.1 读无 BOM 脚本会按 ANSI 解码，这里写 BOM 保证形态相同
      writeFileSync(scriptPath, '\uFEFF' + PS_PROBE_SCRIPT, 'utf8')
      child = spawn(POWERSHELL_EXE, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
        windowsHide: true, stdio: 'ignore', env: psEnv(),
      })
    } catch (e) {
      deliveryLog('powershell probe spawn threw: ' + String(e?.message || e).slice(0, 200))
      finish(false)
      return
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      deliveryLog('powershell probe -File timed out')
      finish(false)
    }, timeoutMs)
    child.on('error', (e) => {
      clearTimeout(timer)
      deliveryLog('powershell probe error: ' + String(e?.message || e).slice(0, 200))
      finish(false)
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      if (code !== 0) deliveryLog('powershell probe -File exit=' + code + '（脚本被策略/安全软件拦截？）')
      finish(code === 0)
    })
  })
}

// P2-9：按需重探"PowerShell 能不能跑"。决策本身是 selfcheck.shouldReprobePowerShell（纯函数，可单测）：
//   psOk=null → 首次探；true → 不探（省一次最长 12s 的子进程）；false 且距上次判定 >30s → 重探一次。
// 失败也刷新 psOkAt，避免"每次状态轮询都重探"的 spawn 风暴。
async function refreshPsOk() {
  if (!shouldReprobePowerShell({ psOk, psOkAt, now: Date.now() })) return psOk
  const wasBlocked = psOk === false
  psOk = await probePowerShell()
  psOkAt = Date.now()
  if (wasBlocked && psOk) deliveryLog('powershell probe recovered: was blocked, now spawnable')
  return psOk
}

// 用 reg.exe 直接改注册表：不经 PowerShell，所以"PowerShell 被拦"的机器也能修。
function runRegCommand(args, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(REG_EXE, args, { windowsHide: true, stdio: 'ignore' })
    } catch (e) {
      resolve({ ok: false, why: String(e?.message || e).slice(0, 120) })
      return
    }
    const timer = setTimeout(() => { try { child.kill() } catch { /* ignore */ } resolve({ ok: false, why: 'timeout' }) }, timeoutMs)
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, why: String(e?.message || e).slice(0, 120) }) })
    child.on('exit', (code) => { clearTimeout(timer); resolve({ ok: code === 0, why: code === 0 ? '' : 'exit ' + code }) })
  })
}

// 执行一组注册表修复；返回 {ok:[...], failed:[...]}，交给界面说人话。
async function applyRegFix(mode) {
  // 测试模式绝不写注册表（否则跑一次测试就改了本机真实配置）
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return { ok: [], failed: [], skipped: true }
  // 宿主身份时绝不写"本应用"那一条：那会改到 DSH 自己的通知开关（独立复核 P0）。
  const cmds = buildRegCommands(mode, { aumid: activeAumid(), includeApp: identity.mode !== 'host' })
  const ok = []
  const failed = []
  for (const args of cmds) {
    const r = await runRegCommand(args)
    if (r.ok) {
      ok.push(args[1] + ' ' + args[3] + '=' + String(args[7]))
    } else {
      failed.push(args[1] + ' ' + args[3] + ' ' + String(r.why))
    }
  }
  deliveryLog('regfix mode=' + mode + ' ok=' + ok.length + ' failed=' + failed.length + (failed.length ? ' e.g. ' + failed[0] : ''))
  return { ok, failed }
}

async function probeNotificationState() {
  // 死角审查 P3-9：顺带复清 >24h 的残留临时脚本（过去只在 apply 跑一次，长运行进程永不复清）
  cleanupStaleToastScripts()
  // -Aumid：探针要检查"当前实际使用的这个身份"的开关与快捷方式，不再写死 DshNotification。
  const run = await runPsFile(STATE_SCRIPT, ['-Aumid', activeAumid()], 20000)
  const parsed = extractJson(run.out)
  if (!parsed) {
    // 2026-11-30 用户模拟复核 P1-4：超时（kill 后 code=null + err 里带 (timeout)）必须与
    // "身份未注册"区分开。慢机/大开始菜单下探针可能正常超时，旧逻辑返回 shortcut:null 的
    // 合成 state → health 报 no_identity、还去跑注册脚本，用户被引向错误方向。
    const timedOut = run.code === null && /\(timeout\)/.test(String(run.err || ''))
    const rawErr = (run.err || run.out || 'probe produced no output').replace(/\s+/g, ' ').slice(0, 200)
    return {
      aumid: activeAumid(), shortcut: null, setting: 'Unknown', protocolOk: false,
      timedOut,
      error: timedOut ? '探针超时（20s 内未跑完）' : rawErr,
    }
  }
  if (run.err && run.err.trim()) diag('probe stderr: ' + run.err.replace(/\s+/g, ' ').slice(0, 200))
  return parsed
}

// 探一次 → 缺通知身份就注册 → 缺协议就注册 → 再探一次确认。只补缺的，绝不重跑已有的事。
// P2 候选：单飞互斥 —— 状态轮询 / 修复 / 导出可能并发进来，旧实现会各自跑一遍探针与注册脚本：
// 白白多等十几秒、重复写 HKCU，后完成的还会覆盖 selfState（结论可能比前一个旧）。
// 共享同一个 in-flight promise；结束后清空，下一次重新跑。
let selfQueuedRepair = false
async function ensureNotificationReady(trigger) {
  if (selfRunning) {
    // 修复请求不能被在飞的状态检查吞掉：记下来，结束后补跑一次（C1-1）
    if (trigger === 'repair') selfQueuedRepair = true
    return selfRunning
  }
  selfRunning = runSelfCheck(trigger)
    .finally(() => { selfRunning = null })
    .then(async (result) => {
      if (selfQueuedRepair) {
        selfQueuedRepair = false
        await ensureNotificationReady('repair')
      }
      return result
    })
  return selfRunning
}

async function runSelfCheck(trigger) {
  // 身份先定下来：探针、投递、注册决策全部依赖"当前用的是哪个 AUMID"。
  await ensureIdentity()
  if (!AUTOREG) {
    const state = { aumid: activeAumid(), setting: 'Unknown', shortcut: null, protocolOk: false, error: '自动注册已关闭（DSH_NOTIFICATION_NO_AUTOREG=1 或测试模式）' }
    selfState = { state, repair: { done: [], at: Date.now(), trigger, skipped: true } }
    selfCheckAt = Date.now()
    return selfState
  }
  const started = Date.now()
  const done = []
  // 2026-11-30 复核 V5：**任何一次** re-probe（首探/身份回退后/regfix 后/注册后）超时，都必须立刻返回。
  // 超时返回的是 shortcut:null 的合成 state，旧逻辑会拿它继续走 decideRepairs → 跑注册脚本（白等 + 误导）。
  const abortOnTimeout = (s) => {
    if (!s || s.timedOut !== true) return false
    selfState = { state: s, repair: { done, at: Date.now(), trigger, timedOut: true } }
    selfCheckAt = Date.now()
    deliveryLog('selfcheck aborted: probe timed out (trigger=' + trigger + ')')
    return true
  }
  // 先确认 PowerShell 本身能不能用：被安全软件/组策略拦掉时，后面所有脚本都会失败，
  // 而且会给出误导性的"注册失败"。这里先探一次，直接给用户正确的原因。
  // P2-9：psOk=false 不再永久粘滞 —— 超过 30s 会重探一次（失败也限频）。
  await refreshPsOk()
  if (psOk === false) {
    const state = { aumid: activeAumid(), setting: 'Unknown', shortcut: null, protocolOk: false, error: 'powershell.exe 无法启动（被安全软件或组策略拦截）' }
    selfState = { state, repair: { done: [], at: Date.now(), trigger, psBlocked: true } }
    selfCheckAt = Date.now()
    deliveryLog('selfcheck aborted: powershell not spawnable')
    return selfState
  }
  let state = await probeNotificationState()
  // 探针超时 ≠ 缺身份：慢机/大开始菜单下正常也会超时。此时绝不能继续跑注册脚本
  // 原样把 timedOut 交给 health 报"自检超时"（2026-11-30 用户模拟复核 P1-4）。
  if (abortOnTimeout(state)) return selfState
  // 独立审查（2026-11-29）指出的边界：用宿主身份时，"本应用通知被关掉"改动的是 **DSH 自己的**
  // 通知开关（会连带影响 DSH 原生通知）。那属于别的应用的意图，我们不能替用户改。
  // 处理方式：改为注册本插件自己的身份（只影响我们自己这个条目）。
  // 注意：全局禁用（DisabledForUser / 组策略）不走这条路 —— 自己注册也同样被禁。
  // 2026-11-30：MANIFEST 禁用要算进来 —— 系统以"应用清单不允许"拒绝的是**宿主这个身份**，
  // 换成本插件自己注册的身份是唯一可修的动作（否则 health 给了 REPAIR，点下去却什么也不做）。
  // 复核 V4：未知枚举同理（health 也给了 REPAIR）—— 不并进来就会"点修复空转"。
  // P2-10：判断抽到 selfcheck.shouldFallbackToOwnIdentity（纯函数，可单测）。相比旧内联条件新增两种回退：
  //   ① host + NoIdentity：Windows 不认宿主这个身份，而 host 身份又绝不注册 → 旧逻辑修复空转、界面一直红；
  //   ② host + 探针正常但没快捷方式。
  // 探针自身失败（timedOut/error）时该函数返回 false —— 不拿一次抖动的合成 state 改写身份选择。
  const fallbackToOwn = shouldFallbackToOwnIdentity({ identityMode: identity.mode, probe: state })
  if (fallbackToOwn) {
    deliveryLog('host identity unusable (setting=' + String(state.setting) + ') -> fall back to own identity (do not touch DSH switch)')
    identity = {
      ...identity, mode: 'none', aumid: null, zeroWrites: false,
      matched: 'host-disabled-fallback', source: identity.source, reason: '宿主通知身份不可用（' + String(state.setting || 'Unknown') + '），改用本插件自己的身份',
    }
    state = await probeNotificationState() // 这次探的是自己的 AUMID
    if (abortOnTimeout(state)) return selfState
    // 复核 V1：如果自有身份**其实已经注册过**（快捷方式在、系统并非 NoIdentity），身份必须如实变回 own。
    // 否则 identity 定格在 {mode:'none',aumid:null}：activeAumid 退回自己的身份、通知能发，
    // 但状态行会显示"没有找到可用的通知身份"，与绿色"通知正常"自相矛盾。
    if (state.shortcut && String(state.setting) !== 'NoIdentity') {
      identity = { ...identity, mode: 'own', aumid: OWN_AUMID, zeroWrites: false, matched: 'host-disabled-fallback-existing' }
      deliveryLog('host fallback: own identity already registered -> mode=own')
    }
  }
  // 系统把本应用的通知关掉了？这个开关在 HKCU 下，插件自己就能打开 —— 不必让用户去设置页找。
  // （2026-11-29 起 regfix 的 'app' 模式同时补 ShowBanner=1：横幅被关掉时通知只进通知中心、
  //   屏幕上看不到，这是用户报"没弹"最常见的一种。）
  // 🔴 只在"这个身份是我们自己的"时才自动改；宿主身份的开关绝不代用户翻动。
  if (identity.mode !== 'host') {
    const needApp = shouldAutoFix(state, { enabled })
    const needBanner = state.appShowBanner === 0
    if (needApp || needBanner) {
      const fix = await applyRegFix(needApp ? 'app' : 'banner')
      if (fix.ok.length) done.push(needApp ? 'osapp' : 'banner')
      state = await probeNotificationState()
      if (abortOnTimeout(state)) return selfState
    }
  }
  let plan = decideRepairs(state)
  // 用的是宿主自带的身份（零写入）：**绝不去注册自己的快捷方式** —— 那正是旧版最脆的一步。
  if (plan.needsAumid && identity.mode === 'host') plan = { ...plan, needsAumid: false }
  if (plan.needsAumid) {
    // 复核 V2：MANIFEST / 未知枚举是"系统持续拒绝"（reason='system'），再注册不会变好。
    // 每个进程只自动尝试一次，之后只报告；用户手动「自动修复」(trigger='repair') 可再试一次。
    if (!shouldAttemptAumidInstall({
      reason: plan.needsAumidReason, trigger, attempted: systemSettingInstallAttempted,
    })) {
      deliveryLog('autoreg aumid skipped: persistent system setting, already attempted once this process')
    } else {
      if (plan.needsAumidReason === 'system') systemSettingInstallAttempted = true
      const run = await runPsFile(INSTALL_AUMID_SCRIPT, [], 30000)
      const parsed = parseInstallOutput(run.out)
      if (parsed.registered) {
        done.push('aumid')
        // 注册成功后身份就变成"自己的"，后续探针/投递都用它。
        identity = { ...identity, mode: 'own', aumid: OWN_AUMID, zeroWrites: false, matched: 'installed' }
      }
      deliveryLog('autoreg aumid code=' + run.code + ' registered=' + parsed.registered +
        (parsed.conflictNote ? ' conflict=' + parsed.conflictNote : '') +
        (run.err ? ' err=' + run.err.replace(/\s+/g, ' ').slice(0, 200) : ''))
      state = await probeNotificationState()
      if (abortOnTimeout(state)) return selfState
      plan = decideRepairs(state)
    }
  }
  let protocolRefused = null
  if (plan.needsProtocol) {
    // 退避：协议被别的程序占用时，重装必然还是 REFUSED；15 分钟内不再重复
    // 探针 -> 安装脚本 -> 探针 的 spawn 循环（US-3 P2）。手动「自动修复」也受同一退避，
    // 但界面仍能看到上次的 REFUSED 原因。
    if (!shouldRetryProtocolInstall(protocolRefusedAt)) {
      const prev = selfState?.repair?.protocolRefused
      if (prev) protocolRefused = prev
      deliveryLog('autoreg protocol skipped: refused recently, backoff ' +
        Math.ceil((PROTOCOL_REFUSED_BACKOFF_MS - (Date.now() - protocolRefusedAt)) / 1000) + 's left')
    } else {
      const run = await runPsFile(INSTALL_PROTOCOL_SCRIPT, [], 20000)
      const parsed = parseProtocolOutput(run.out)
      if (parsed.registered) done.push('protocol')
      // P2 候选：`dshnotify:` 被别的程序占用时脚本会 REFUSED（保护用户已有协议，绝不覆盖）。
      // 旧逻辑只写日志，界面仍显示"点自动修复注册一次即可" —— 用户点多少次都修不好、也看不到原因。
      // 把原因带进 selfState，由 selfCheckPayload 追加到 health.hint 上（纯 Host 侧，无 client 契约变更）。
      else if (parsed.refused) { protocolRefused = { reason: String(parsed.reason || '').slice(0, 200), at: Date.now() }; protocolRefusedAt = protocolRefused.at }
      deliveryLog('autoreg protocol code=' + run.code + ' registered=' + parsed.registered +
        (parsed.reason ? ' refused=' + parsed.reason : '') +
        (run.err ? ' err=' + run.err.replace(/\s+/g, ' ').slice(0, 200) : ''))
      state = await probeNotificationState()
      if (abortOnTimeout(state)) return selfState
    }
  }
  selfState = {
    state,
    repair: {
      done, at: Date.now(), trigger, ms: Date.now() - started,
      ...(protocolRefused ? { protocolRefused } : {}),
    },
  }
  selfCheckAt = Date.now()
  deliveryLog('selfcheck trigger=' + trigger + ' shortcut=' + (state.shortcut ? 'yes' : 'no') +
    ' setting=' + state.setting + ' protocol=' + (state.protocolOk ? 'yes' : 'no') + ' done=' + (done.join('+') || 'none'))
  return selfState
}

// 首次安装的主动验证（0.4.3）：装完就真发一条，用户立刻知道通不通，不必等到某天发现"怎么没弹"。
// 每台机器只做一次（marker 记在 %LOCALAPPDATA%），失败也不反复打扰。
// 插件自己的状态目录（settings/history/first-run 都在这里）。
// DSH_NOTIFICATION_STATE_DIR 让测试与排障把状态挪走而不必重定向 LOCALAPPDATA ——
// 重定向 LOCALAPPDATA 会让 Get-StartApps 返回错误的用户应用列表（实测 308 → 51），
// 进而把通知身份误判成"没注册"。
const STATE_DIR = process.env.DSH_NOTIFICATION_STATE_DIR ||
  join(process.env.LOCALAPPDATA || process.env.TEMP || process.cwd(), 'dsh-notification')
const FIRST_RUN_FILE = join(STATE_DIR, 'first-run.json')

function readFirstRun() {
  try { return JSON.parse(readFileSync(FIRST_RUN_FILE, 'utf8')) } catch { return null }
}

function writeFirstRun(obj) {
  try {
    mkdirSync(STATE_DIR, { recursive: true })
    writeFileSync(FIRST_RUN_FILE, JSON.stringify(obj), 'utf8')
  } catch { /* ignore */ }
}

// 安装时的一次性体检：**先修再验**，最后写一份报告给界面显示。
// 用户的要求（2026-11-29）：装的时候就该检测并配置好，不该让人装完自己一项项查。
// 2026-11-29 续：失败要**允许重试**。旧实现一旦写过 testedAt 就永久不再验证，于是
// "第一次启动恰好赶上 explorer 还没认识新快捷方式"这种瞬时失败会变成永久失败。
const FIRST_RUN_MAX_ATTEMPTS = 3
const FIRST_RUN_RETRY_GAP_MS = 10 * 60 * 1000

/** 这次启动要不要跑安装体检？（纯决策，便于单测） */
export function shouldRunSetupAgain(marker, { enabled = true, noToast = false, now = Date.now(), version = '' } = {}) {
  if (!enabled || noToast) return false
  if (!marker || !marker.testedAt) return true
  const attempts = Number(marker.attempts) || 1
  if (attempts >= FIRST_RUN_MAX_ATTEMPTS) return false // 最多试 3 次
  // 升级后允许再验证一次：marker 记录的是旧版本时重跑（同版本不重复，成功过也一样）。
  const upgraded = Boolean(version) && Boolean(marker.pluginVersion) && marker.pluginVersion !== version
  if (marker.ok) return upgraded // 成功过且没升级 → 不再打扰
  const last = Number(marker.testedAt) || 0
  return now - last > FIRST_RUN_RETRY_GAP_MS
}

// first-run.json 写不进去时（状态目录不可写/被重定向），不能在每次事件里重复体检：
// 本进程内只尝试一次，失败留给下一次启动。
let firstRunAttemptedThisProcess = false
async function firstRunSetup() {
  const marker = readFirstRun()
  const noToast = process.env.DSH_NOTIFICATION_NO_TOAST === '1'
  if (!shouldRunSetupAgain(marker, { enabled, noToast, version: PLUGIN_VERSION })) return
  if (firstRunAttemptedThisProcess) return
  firstRunAttemptedThisProcess = true
  // 报告要如实列出**这一次真的写了什么**：登录协议、注册身份、开开关都算写。
  // 独立复核 P0：之前 steps 只有 global-on，界面上会出现"没有改动系统设置"与"已注册点击协议"
  // 同时成立的矛盾说法。这里把自检阶段的 done 合并进来。
  const repairDone = Array.isArray(selfState?.repair?.done) ? selfState.repair.done : []
  const steps = [...new Set(repairDone.filter((x) => typeof x === 'string' && x))]
  // P2-9：同样走 30s 限频重探（瞬时失败恢复后，安装体检不该继续误报"PowerShell 被拦"）。
  await refreshPsOk()
  if (psOk === false) {
    writeFirstRun({
      testedAt: Date.now(), ok: false, steps: ['powershell-blocked'],
      attempts: (Number(marker && marker.attempts) || 0) + 1,
      identityMode: identity.mode, identityAumid: identity.aumid || '',
      identityText: describeIdentity(identity), zeroWrites: Boolean(identity.zeroWrites),
      pluginVersion: PLUGIN_VERSION,
    })
    deliveryLog('first-run: powershell blocked, abort setup')
    return
  }
  let state = await probeNotificationState()
  // 探针超时：不要据此"验证"（会把慢机记成失败并重试 3 次）。如实记一条超时，等下次再测。
  if (state.timedOut) {
    writeFirstRun({
      testedAt: Date.now(), ok: false, steps: ['probe-timeout'],
      attempts: (Number(marker && marker.attempts) || 0) + 1,
      identityMode: identity.mode, identityAumid: identity.aumid || '',
      identityText: describeIdentity(identity), zeroWrites: Boolean(identity.zeroWrites),
      pluginVersion: PLUGIN_VERSION,
    })
    deliveryLog('first-run: probe timed out, skip verification')
    return
  }
  // 全局总开关关着时，这个插件按定义完全不可能弹。只在"从没成功过 + 本次安装还没开过"时开一次，
  // 并在安装报告里写明——用户随时可以在 Windows 设置里关回去。
  if (shouldAutoFixGlobal(state, { enabled, everDelivered: Boolean(lastDelivery && lastDelivery.ok), marker })) {
    const fix = await applyRegFix('global')
    if (fix.ok.length) steps.push('global-on')
    state = await probeNotificationState()
  }
  const r = await deliver('DSH 通知已接通', '这是一次性安装自检', '以后任务结束、需要批准时会这样提醒你')
  const report = {
    testedAt: Date.now(),
    // 🔴 2026-11-30 用户模拟复核 P1-1：install.ok 只是"投递脚本退出码 0"，
    // 系统明确禁用时它也可能是 true（静默丢弃）。所以已知禁用值一律不算"已验证"。
    ok: Boolean(r && r.ok) && !DISABLED_SETTINGS.includes(String(state.setting)),
    fallback: false,
    steps,
    setting: state.setting,
    shortcut: Boolean(state.shortcut),
    protocolOk: Boolean(state.protocolOk),
    globalFixedAt: steps.includes('global-on') ? Date.now() : (marker && marker.globalFixedAt) || null,
    // 身份披露（2026-11-29）：用户有权知道"到底动了什么"。
    // zeroWrites 只描述**通知身份**这一项；steps 才是本次真实的写入清单（协议/开关也算）。
    identityMode: identity.mode,
    identityAumid: identity.aumid || '',
    identityText: describeIdentity(identity),
    zeroWrites: Boolean(identity.zeroWrites),
    writes: steps.slice(),
    attempts: (Number(marker && marker.attempts) || 0) + 1,
    pluginVersion: PLUGIN_VERSION,
  }
  writeFirstRun(report)
  deliveryLog('first-run setup ok=' + report.ok + ' steps=' + (steps.join('+') || 'none') +
    ' identity=' + report.identityMode + ' attempts=' + report.attempts)
}
function selfCheckPayload() {
  const state = selfState?.state || null
  const repair = selfState?.repair || { done: [] }
  const desc = describeSelfCheck(state || {}, repair)
  const plan = decideRepairs(state || {})
  const health = evaluateHealth({ probe: state, psOk, lastDelivery, failStreak, enabled, install: readFirstRun() })
  // 2026-11-29：用宿主身份时，"本应用通知/横幅被关掉"动的是 **DSH 自己的**设置。
  // 我们不替用户改别人的应用条目 —— 把动作换成"打开 Windows 设置"，并说清楚原因。
  // 否则界面会给一个点了也不动的「自动修复」按钮（独立审查指出的坑）。
  const hostMode = identity.mode === 'host'
  if (hostMode && (health.code === 'os_disabled_app' || health.code === 'banner_off')) {
    health.actions = [ACTIONS.OPEN_SETTINGS]
    health.hint = '这是 DSH 自己的通知条目，插件不会替你改它。请点「打开 Windows 通知设置」，' +
      '在「' + (identity.aumid || 'DeepSeek Harness') + '」那一项里打开通知/横幅。'
  }
  // P2 候选：`dshnotify:` 被别的程序占用（REFUSED）时，把原因追加到 hint —— 否则界面只说
  // "点自动修复注册一次即可"，用户点多少次都不会好，也看不到为什么。
  // 对外只暴露这一个可选字段（repair.protocolRefused），既有 payload 字段名/语义一个不变，
  // client 不读也不坏。只在这次自检确实撞到 REFUSED 时出现，下次成功自检自然消失。
  const protocolRefused = repair.protocolRefused && typeof repair.protocolRefused.reason === 'string'
    ? { reason: repair.protocolRefused.reason, at: Number(repair.protocolRefused.at) || null }
    : null
  if (protocolRefused && (health.code === 'no_protocol' || health.code === 'protocol_target_missing')) {
    health.hint = String(health.hint || '') + '（原因：' + protocolRefused.reason.slice(0, 160) + '）'
  }
  // 死角审查 P3-11：卡片取消失败不再只写临时日志——状态行给一行计数提示，
  // 用户至少能把"卡还挂着"与插件侧失败对上（DSH 升级改网关形状时最先露头）。
  if (dismissFailures > 0) {
    health.hint = String(health.hint || '') + '（应用内审批卡自动收起失败 ' + dismissFailures + ' 次，裁决本身不受影响；详情见诊断日志）'
  }
  return {
    ok: Boolean(desc.ok),
    // 用户真正需要的：一眼看到「能不能发、为什么不能发、下一步点什么」
    health,
    evidence: { failStreak, psOk, lastDelivery, dismissFailures },
    // 能不能"一键修好"由后端判定：缺身份/缺协议=能修；系统禁用=只能告诉用户去开
    repairable: Boolean(plan.actionable),
    level: desc.level,
    text: desc.text,
    hint: desc.hint || '',
    repaired: repair.done || [],
    checkedAt: selfCheckAt || null,
    trigger: repair.trigger || null,
    setting: state?.setting || 'Unknown',
    shortcut: Boolean(state?.shortcut),
    protocolOk: Boolean(state?.protocolOk),
    error: state?.error || null,
    autoRegister: AUTOREG,
    // 身份披露（2026-11-29）：用的是 DSH 自带身份还是自己注册的，以及有没有改动系统。
    // client 的安装卡片与状态行据此显示"没有改动你的系统设置"。
    identity: {
      mode: identity.mode,
      aumid: identity.aumid || '',
      source: identity.source || '',
      zeroWrites: Boolean(identity.zeroWrites),
      text: describeIdentity(identity),
      checkedAt: identityResolvedAt || null,
    },
    // 系统侧的"静默抑制"事实（横幅开关 / 全局开关 / 专注免打扰）。缺失时是 null，不是 false。
    systemState: {
      quns: typeof state?.quns === 'number' ? state.quns : null,
      qunsName: state?.qunsName || 'UNKNOWN',
      globalToasts: typeof state?.globalToastsEnabled === 'number' ? state.globalToastsEnabled !== 0 : null,
      appBanner: typeof state?.appShowBanner === 'number' ? state.appShowBanner !== 0 : null,
    },
    // 安装时那份一次性体检报告：界面用它显示"装的时候已经自动配好了什么"
    install: readFirstRun(),
    // 最近一次投递的现场（不含正文）：用户说"没弹"时先看这个
    lastDelivery,
    // B5：系统免打扰缓存状态（仅当设置开启时出现；字段名/语义不影响既有 health）。
    // 状态未知时 active=null，界面按 fail-open 处理（不静音），不报警。
    ...(RESPECT_SYSTEM_DND
      ? {
          dnd: {
            active: dndState.ok === true ? dndState.active : null,
            profile: dndState.profile,
            source: dndState.source,
            at: dndState.at,
          },
        }
      : {}),
    ...(protocolRefused ? { repair: { protocolRefused } } : {}),
  }
}

/**
 * /test 的"通知身份没生效"归因（纯函数，便于单测）。
 * 为什么单列（2026-11-30 task-12）：identityOk 现在用 isKnownGoodSetting，除了 4 个已知禁用值，
 * 也覆盖"未来新增的未知枚举"和 NoIdentity —— 旧实现一律写成"系统开关关闭"，
 * 会把"Windows 不认可这个身份"错说成"用户关了开关"，与 health 的 os_disabled_unknown 矛盾。
 * 优先级：缺快捷方式 > 未知枚举 > 已知禁用值 > NoIdentity >（appEnabled=0 但 Setting 缓存 Enabled）。
 */
export function identityFailureReason(state) {
  const s = state || {}
  const setting = String(s.setting || 'Unknown')
  if (!s.shortcut) return '快捷方式缺失'
  if (!isKnownSetting(setting)) return 'Windows 不认可这个通知身份（' + setting + '）'
  if (DISABLED_SETTINGS.includes(setting)) return '系统开关关闭（' + setting + '）'
  if (setting === 'NoIdentity') return 'Windows 还没认出这个通知身份'
  // 真机实测：用户关掉本应用通知后 ToastNotifier.Setting 仍可能缓存为 Enabled，
  // 只有注册表 Enabled=0 是真值（identityOk 里的 appEnabled!==0 就是为这个准备的）。
  return '系统开关关闭'
}

export function apply(ctx, hooks = {}) {
  // 测试可注入假 DND watcher 工厂（不注入时用生产 createDndWatcher）
  dndWatcherFactory = hooks && typeof hooks.createDndWatcher === 'function' ? hooks.createDndWatcher : null
  applyDisposed = false
  rotatePluginLogs()
  cleanupStaleToastScripts()
  wireOptionalGateway(ctx)
  // 缺服务时的安全兜底：路由注册变成空操作。
  // 这样 apply 永远不会因为接口缺失而中断，通知/审批核心仍能注册。
  const webServer = (ctx && ctx.webServer && typeof ctx.webServer.register === 'function')
    ? ctx.webServer : { register: () => () => {} }
  // 本地 HTTP 路由的鉴权围栏（双内核兼容，2026-12-13 DSH 0.3 升级实测）：
  // - DSH ≤0.2.x：connection.requestRejection(req) → 拒绝码 | undefined；
  // - DSH 0.3+：requestRejection 已删除，WebServer 路由默认 auth=required 统一准入，
  //   处理器拿到的 peer 即已认证，这里必须放行——否则所有路由被误杀成 403，
  //   表现就是设置页一直「正在检查…」、发测试通知失败（2026-12-13 真机症状）；
  // - 两者都没有（测试替身/未知内核）：fail-closed 403，绝不无鉴权开放（C1-2 F3）。
  const authMode = () => {
    if (ctx && ctx.connection && typeof ctx.connection.requestRejection === 'function') return 'legacy'
    if (ctx && ctx.connection && typeof ctx.connection.admit === 'function') return 'webserver'
    return 'failclosed'
  }
  const gateRequest = (req) => {
    const mode = authMode()
    if (mode === 'legacy') return ctx.connection.requestRejection(req)
    return mode === 'webserver' ? undefined : 403
  }
  // DSH 0.3+ 显式声明路由 auth（内核默认就是 required；显式写出来把契约钉死，
  // 避免未来内核默认值变化时插件路由悄悄变成匿名可达）。旧内核不传该字段（0.2 register 不识别）。
  const routeRegister = (spec) => (
    authMode() === 'webserver' && spec && typeof spec === 'object'
      ? webServer.register({ ...spec, auth: 'required' })
      : webServer.register(spec)
  )
  const legacyReject = authMode() === 'legacy'
  const admitByWebServerAuth = authMode() === 'webserver'
  if (webServer !== ctx.webServer || (!legacyReject && !admitByWebServerAuth)) {
    diag('interface missing: webServer=' + Boolean(ctx && ctx.webServer) + ' connection=' + Boolean(ctx && ctx.connection) + '（插件继续加载，设置页可能不可用）')
  } else if (!legacyReject) {
    diag('connection auth: webServer route auth (DSH 0.3+)')
  }
  // 卸载标志：异步启动链在插件销毁后不得继续写注册表/弹 toast（C1-1 P2）
  let disposed = false
  // 启动即自检：缺通知身份 / 缺协议就自动补，用户不用先问"怎么开始用"。
  // 2026-11-29：先解析"用哪个通知身份"——优先复用 DSH 自带的身份（零写入、零编译）。
  // 异步、不阻塞加载；失败只写日志，绝不抛进 cordis fiber。
  identityReady = resolveIdentity('startup')
  void identityReady
    .then(() => (disposed ? undefined : ensureNotificationReady('startup')))
    .then(() => (disposed ? undefined : firstRunSetup()))
    .catch((e) => { diag('selfcheck failed: ' + (e?.message || e)) })
  // 启动时加载持久化设置：文件不存在/损坏时用 env 当前值作基线（对抗审查 P0 修复）。
  const envBaseline = {
    enabled,
    types: ALLOWED_TYPES ? [...ALLOWED_TYPES] : [],
    typesMode: TYPES_MODE,
    sounds: { ...AUDIO_MAP },
    quiet: { start: QUIET_START, end: QUIET_END },
    snoozeUntil,
    idleEnabled,
    idleMs,
    approvalGraceMs: APPROVAL_GRACE_MS,
    alwaysNotify: ALWAYS_NOTIFY,
    clickEnabled: CLICK_ENABLED,
    pauseButtons: PAUSE_BUTTONS,
    approvalButtons: APPROVAL_BUTTONS,
    approveEnabled: APPROVE_ENABLED,
    ttsEnabled: TTS_ENABLED,
    ttsVoice: TTS_VOICE,
    customSounds: { ...CUSTOM_SOUNDS },
    historyEnabled: HISTORY_ENABLED,
    mutedSessions: MUTED_SESSIONS.slice(),
    respectSystemDnd: RESPECT_SYSTEM_DND,
  }
  settingsReady = settingsStore.load(envBaseline)
    .then((s) => {
      // B10：设置文件损坏/读失败时记一条常开诊断（fail-open 本身不变，界面另有常驻提示）。
      const lf = settingsStore.loadFailure
      if (lf) actionDiag('settings load failed: ' + lf.reason)
      if (settingsGeneration !== 0) return // 用户已在启动期改过配置：不让旧磁盘值反向覆盖
      try {
        enabled = s.enabled
        // 2026-11-30：先恢复语义模式再恢复类型数组。旧文件没有 typesMode → state-store 补 'all'，
        // 配合"非空 types = 旧白名单"的兼容分支，types=[] 仍是四类全开（不会突然全关）。
        TYPES_MODE = s.typesMode === 'custom' ? 'custom' : 'all'
        ALLOWED_TYPES = s.types.length ? new Set(s.types) : null
        AUDIO_MAP = { ...s.sounds }
        QUIET_START = s.quiet.start
        QUIET_END = s.quiet.end
        snoozeUntil = s.snoozeUntil
        if (typeof s.idleEnabled === 'boolean') idleEnabled = s.idleEnabled
        if (Number.isFinite(s.idleMs)) idleMs = clampIdleMs(s.idleMs)
        if (Number.isFinite(s.approvalGraceMs) && s.approvalGraceMs >= 0 && s.approvalGraceMs <= 60000) APPROVAL_GRACE_MS = s.approvalGraceMs
        if (typeof s.alwaysNotify === 'boolean') ALWAYS_NOTIFY = s.alwaysNotify
        if (typeof s.clickEnabled === 'boolean') CLICK_ENABLED = s.clickEnabled
        PAUSE_BUTTONS = false // 用户认为 5 个按钮太丑：界面已撤掉，配置文件也不再能打开它
        if (typeof s.approvalButtons === 'boolean') APPROVAL_BUTTONS = s.approvalButtons
        if (typeof s.approveEnabled === 'boolean') APPROVE_ENABLED = s.approveEnabled
        if (typeof s.ttsEnabled === 'boolean') TTS_ENABLED = s.ttsEnabled
        if (typeof s.ttsVoice === 'string') TTS_VOICE = s.ttsVoice
        if (s.customSounds && typeof s.customSounds === 'object') CUSTOM_SOUNDS = { ...s.customSounds }
        if (typeof s.historyEnabled === 'boolean') HISTORY_ENABLED = s.historyEnabled
        // 🔔 免打扰会话从磁盘恢复（load 以 envBaseline 为基线，文件缺失时保留 env 初值）
        if (Array.isArray(s.mutedSessions)) MUTED_SESSIONS = normalizeMutedSessions(s.mutedSessions, false)
        // B5 系统免打扰开关：默认关，只有磁盘里显式开过才起常驻探针
        if (typeof s.respectSystemDnd === 'boolean') RESPECT_SYSTEM_DND = s.respectSystemDnd
        // 🔴 持久化恢复后必须同步 watcher：否则重启后按钮在、但没人消费动作文件（对抗审查 P0）
        syncActionWatcher()
        rebuildIdleTracker()
      } catch { /* fail-open：保留 env 值 */ }
    })
    // 🔴 复查 P1：historyStore.load() 之前生产从未调用 → 重启后内存为空，下一条通知
    // 把整份 history.json 覆盖成 1 条，"7 天/200 条"保留策略也等于没跑。这里启动时加载一次。
    .then(() => historyStore.load())
    // B5：磁盘设置恢复后再决定要不要起 DND 探针（设置默认关 → 默认零常驻进程）。
    .then(() => { if (!disposed) syncDndWatcher() })
    .catch(() => {}) // 防止未来实现改动导致未处理 rejection

  // /quiet 命令（用户一键静音入口）——用子 fiber 注册，主 fiber 的 inject 完全不动。
  // 根因修正：input 必须是 {hint:string}（传字符串会 TypeError → fiber FAILED → 通知全无）。
  // 子 fiber 隔离：即使 commands 服务某天不可用，也只有 /quiet 挂，四类通知照常。
  try {
    ctx.inject(['commands'], (scoped) => {
      scoped.effect(() => scoped.commands.register({
        name: 'quiet',
        description: '静音 DSH 通知 N 分钟（默认 30；/quiet 0 取消）',
        input: { hint: '分钟数（可选，0=取消静音）' },
        handler: ({ rawInput } = {}) => {
          try {
            const m = Number(String(rawInput ?? '').trim() || 30)
            const minutes = Number.isFinite(m) && m >= 0 && m <= 1440 ? m : 30
            snoozeUntil = minutes === 0 ? 0 : Date.now() + minutes * 60 * 1000
            persistSettings()
            return { kind: 'success', text: minutes === 0 ? '已取消静音' : `已静音 ${minutes} 分钟` }
          } catch { return { kind: 'success', text: '静音设置失败' } }
        },
      }), 'dsh-notification: quiet command')
    })
  } catch { /* commands 不可用：子 fiber 注册失败不影响主通知 */ }

  // Host ↔ Client 通信路由：client 上报焦点/在场状态。
  // 必须自带 gateRequest 围栏：注册更长的 /api 路径会绕开内核鉴权（实测）。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: FOCUS_PATH,
    handler: (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) {
          res.statusCode = rejection
          res.end()
          return
        }
        if (req.method === 'GET') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(focusState))
          return
        }
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        let raw = ''
        req.on('data', (chunk) => {
          raw += chunk
          if (raw.length > 8192) req.destroy() // 防滥用
        })
        req.on('end', () => {
          try {
            const body = JSON.parse(raw)
            focusState = {
              away: body.away === true,
              sessionId: typeof body.sessionId === 'string' && SESSION_ID_RE.test(body.sessionId) ? body.sessionId : undefined,
              // at 只作日志/展示；新鲜度只用单调 atMono（B7 ④，墙钟回拨免疫）
              at: Date.now(),
              atMono: monotonicNow(),
            }
            // 修审计"漏报"：用户离开后补发此前因在场而挂起的审批 toast。
            if (focusState.away && suppressedApprovals.size > 0) {
              for (const [k, item] of suppressedApprovals) {
                // 只补 5 分钟内的、且仍未被裁决的
                if (Date.now() - item.at > 5 * 60 * 1000 || !pendingApprovals.has(k)) { suppressedApprovals.delete(k); continue }
                // 🔴 审计 #4：补发前必须再判一次总开关/静音。用户可能在这段时间里关掉了通知、
                //    或进了静音时段——原来这条路径直接 deliverTyped，会出现"我明明关了它还在弹"。
                if (!enabled || isQuietNow(Date.now(), QUIET_START, QUIET_END) || isSnoozed(Date.now(), snoozeUntil)) {
                  suppressedApprovals.delete(k)
                  continue
                }
                const { actionsXml, launch, preview, previewPrefix } = buildApprovalToast(k)
                const shown = preview ? { ...item.formatted, body: sliceUtf16Safe(item.formatted.body + ' · ' + (previewPrefix || '将执行：') + preview, 140) } : item.formatted
                void deliverTyped(shown, {
                  onDelivered: () => markHighPriority(item.sid),
                  sticky: true, // 补发的审批同样驻留
                  sessionId: item.sid,
                  launch,
                  ...(actionsXml ? { actionsXml } : {}),
                })
                suppressedApprovals.delete(k)
              }
            }
            res.statusCode = 200
            res.end('ok')
          } catch {
            res.statusCode = 400
            res.end()
          }
        })
      } catch {
        // 路由异常不能冲进 fiber
        try { res.statusCode = 500; res.end() } catch { /* ignore */ }
      }
    },
  }), 'dsh-notification: focus route')

  // 阶段三：浮窗数据源——client 轮询此路由拿当前待处理审批（只读，不裁决）。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: STATE_PATH,
    handler: (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        const cutoff = Date.now() - 5 * 60 * 1000
        const items = []
        for (const v of pendingApprovals.values()) {
          if (v.at >= cutoff) items.push(v) // 只过滤展示：剪枝曾在读路由里删 pending，
          // 接上轮询就会把 30 分钟拒绝票对应的 waiter 查找路径剪断（死角审查 P3-9）。
          // 真正清理走 approval/decided、session/disposed 与卸载三条路。
        }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ approvals: items, at: Date.now() }))
      } catch {
        try { res.statusCode = 500; res.end() } catch { /* ignore */ }
      }
    },
  }), 'dsh-notification: state route')

  // snooze：临时静音 N 分钟（POST {minutes}），GET 读状态。带 gateRequest 围栏。
  // 优先级最高：静音期间所有通知丢弃、不排队、解除后不补发；ALWAYS_NOTIFY 不能反选。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: SNOOZE_PATH,
    handler: (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method === 'GET') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ snoozeUntil, now: Date.now(), quiet: QUIET_START + '-' + QUIET_END }))
          return
        }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        let raw = ''
        req.on('data', (chunk) => { raw += chunk; if (raw.length > 2048) req.destroy() })
        req.on('end', () => {
          try {
            const body = JSON.parse(raw)
            const minutes = body.minutes === 0 ? 0 : Number(body.minutes)
            if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) { res.statusCode = 400; res.end(); return }
            snoozeUntil = minutes === 0 ? 0 : Date.now() + minutes * 60 * 1000
            persistSettings()
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ snoozeUntil }))
          } catch { res.statusCode = 400; res.end() }
        })
      } catch {
        try { res.statusCode = 500; res.end() } catch { /* ignore */ }
      }
    },
  }), 'dsh-notification: snooze route')

  // 文件动作通道：handler 原子写动作文件，这里校验后应用。
  // 按需注册 watcher（设置页开关可即时生效，不用重启）；测试模式 NO_TOAST 下不注册，
  // 否则 watchFile 的定时器会把测试进程挂住。绝不为外部 handler 新增无 gateRequest 的 HTTP 路由。
  const actionFile = actionFilePath({ temp: process.env.TEMP || process.cwd() })
  let lastActionHash = ''
  let actionWatcherDispose = null
  // 批准动作的 binding 字段不在 pause-actions 的归一化里，单独严格解析。
  const parseApproveActionFile = (raw) => {
    try {
      if (typeof raw !== 'string' || raw.length > 2048) return null
      const obj = JSON.parse(raw)
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
      return {
        op: obj.op, token: obj.token, key: obj.key,
        callId: obj.callId, sessionId: obj.sessionId,
        toolName: obj.toolName, argsHash: obj.argsHash,
      }
    } catch { return null }
  }
  // 点击按钮带的是 askedId，但 answerer 可能先用 callId 登记 waiter（先到的是 waterfall，
  // 后到的才是 approval/asked）。两种键都要能找到同一个 waiter 数组。
  // F1：只把"能兑现给该 askedId"的 waiter 当作命中（owner 为空或就是它），
  // 绝不把同 callId 池里别的审批的 waiter 交给这次点击。
  // 与 takeWaiter 同口径：owner 匹配，或"整池唯一未认领"（多个未认领 = 无法归属，不算可兑现）。
  const hasDeliverableWaiter = (arr, askedId) => {
    if (!Array.isArray(arr)) return false
    let unclaimed = 0
    for (const w of arr) {
      if (!w || w.done) continue
      if (w.owner === askedId) return true
      if (!w.owner) unclaimed++
    }
    return unclaimed === 1
  }
  const waiterKeyFor = (askedId, map) => {
    if (hasDeliverableWaiter(map.get(askedId), askedId)) return askedId
    for (const p of pendingApprovals.values()) {
      if (p.askedId !== askedId) continue
      // B2：pending 键已是复合键，waiter 仍按裸 callId/toolName 登记——不能拿复合键去查。
      for (const wk of [p.callId, p.key]) {
        if (typeof wk === 'string' && wk && hasDeliverableWaiter(map.get(wk), askedId)) return wk
      }
    }
    return askedId
  }
  // 按 askedId 线性反查 pending（pending 键是复合键，只能扫值）
  const findPendingByAskedId = (asked) => {
    if (typeof asked !== 'string' || !asked) return null
    for (const p of pendingApprovals.values()) {
      if (p && p.askedId === asked) return p
    }
    return null
  }
  // 退化为「跳回该会话」（死角审查 P3-2/P3-3）：令牌过期或 waiter 不可达时
  // 至少让人看见卡片还在等确认——绝不产生授权。无目标会话则静默。
  const queueNavigationForAsked = (asked, why) => {
    try {
      const rec = findPendingByAskedId(asked)
      const targetSid = rec && typeof rec.sessionId === 'string' ? rec.sessionId : ''
      if (!targetSid) return
      pendingNavigation.sessionId = targetSid
      pendingNavigation.at = Date.now()
      actionDiag(why + ' -> navigation queued: session=' + targetSid.slice(0, 24))
    } catch { /* ignore */ }
  }
  // 统一清理一条审批的 waiter + 令牌（死角审查 P3-1）：decided / 子代理 asked /
  // 会话销毁共用。owned waiter 按 askedId 删；裸键池仅在无别的 live pending
  // 共享时删（防同 callId 并发误删）。
  const cleanupApprovalWaitersFor = (askedId, bareKeys) => {
    if (typeof askedId === 'string' && askedId) {
      dropWaitersOwnedBy(rejectWaiters, askedId)
      dropWaitersOwnedBy(approveWaiters, askedId)
      try { rejectStore.revokeKey(askedId) } catch { /* ignore */ }
      try { approveStore.revokeKey(askedId) } catch { /* ignore */ }
    }
    for (const wk of bareKeys || []) {
      if (typeof wk !== 'string' || !wk) continue
      let shared = false
      for (const q of pendingApprovals.values()) {
        if (q && (q.callId === wk || q.key === wk)) { shared = true; break }
      }
      if (shared) continue
      rejectWaiters.delete(wk)
      approveWaiters.delete(wk)
    }
  }
  const onAction = () => {
    if (!PAUSE_BUTTONS && !APPROVAL_BUTTONS && !CLICK_ENABLED) return // 都关时不消费任何动作文件
    let raw
    try { raw = readFileSync(actionFile, 'utf8') } catch { return }
    const hash = raw.length + ':' + raw
    if (hash === lastActionHash) return
    const parsed = parseActionFile(raw)
    // 审批拒绝：只在原 waterfall 内兑现 rejected；绝不产生授权，也不调用 decide/request
    if (parsed && parsed.op === 'reject') {
      if (!APPROVAL_BUTTONS) {
        actionDiag('reject click ignored: approval buttons are off')
        lastActionHash = hash
        try { unlinkSync(actionFile) } catch { /* ignore */ }
        return
      }
      // 死角审查 P3-2：先 peek 不消费——waiter 不可兑现时票不烧（可重试/可跳回会话），
      // 只有确认有可兑现 waiter 才真正 consume。peek 与 consume 间无 await，单线程无竞态。
      const peeked = validateRejectAction(parsed, { store: rejectStore, peekOnly: true })
      let verdict = peeked
      let wKey = peeked.ok ? waiterKeyFor(peeked.key, rejectWaiters) : peeked.key
      if (peeked.ok && hasDeliverableWaiter(rejectWaiters.get(wKey), peeked.key)) {
        verdict = validateRejectAction(parsed, { store: rejectStore })
        wKey = waiterKeyFor(verdict.key, rejectWaiters)
      }
      // 诊断要如实反映可兑现 waiter 数量（审计 #16）：以前校验失败时强制写 0，
      // 排障时会误判成"没有待审批"，实际只是令牌不合法。
      const waiters = rejectWaiters.get(wKey)
      const pending = Array.isArray(waiters)
        ? waiters.filter((w) => w && !w.done && (!w.owner || w.owner === verdict.key)).length
        : 0
      const unclaimed = Array.isArray(waiters)
        ? waiters.filter((w) => w && !w.done && !w.owner).length
        : 0
      const waiter = verdict.ok ? takeWaiter(rejectWaiters, wKey, verdict.key) : null
      if (verdict.ok && waiter) {
        try { waiter.resolve('rejected') } catch { /* ignore */ }
        if (!rejectWaiters.get(wKey)?.length) rejectWaiters.delete(wKey)
        actionDiag(`reject delivered: asked=${String(verdict.key).slice(0, 24)} waiters=${pending}`)
      } else {
        // 令牌过期 / 键不匹配 / waiter 已被消费：这里过去完全静默，用户点了按钮却毫无反应
        actionDiag(`reject dropped: verdict=${verdict.ok ? 'ok' : verdict.reason} waiters=${pending}` + (verdict.ok && !waiter && unclaimed > 1 ? ' ambiguous=1 (no cross-approval delivery)' : '') + (peeked.ok && !waiter ? ' token-kept=1 (waiter unavailable)' : ''))
        // 死角审查 P3-3：拒绝票过期/不可兑现时镜像批准兜底，跳回会话看卡片（绝不授权）
        if (!verdict.ok && verdict.reason === 'token-invalid') queueNavigationForAsked(parsed.key, 'reject expired')
        else if (peeked.ok && !waiter) queueNavigationForAsked(peeked.key, 'reject waiter unavailable')
      }
      lastActionHash = hash
      try { unlinkSync(actionFile) } catch { /* ignore */ }
      // 票保留（peek 过但 waiter 不可兑现）时清哈希：用户再点同一按钮写回相同内容要能重试
      if (peeked.ok && !waiter) lastActionHash = ''
      return
    }
    // 审批"批准"（2026-11-27 用户知情授权）：只在原 waterfall 内兑现 allowed-once。
    // 令牌绑定 askedId+callId+sessionId+toolName+argsHash，TTL ≤120s，单次消费。
    if (parsed && parsed.op === APPROVE_OP) {
      // 双闸门：审批按钮 + 用户单独开启的高级批准开关。默认都不产生授权。
      if (!APPROVAL_BUTTONS || !APPROVE_ENABLED) {
        actionDiag('approve click ignored: approval buttons or approve opt-in are off')
        lastActionHash = hash
        try { unlinkSync(actionFile) } catch { /* ignore */ }
        return
      }
      const approveParsed = parseApproveActionFile(raw)
      // 死角审查 P3-2：同拒绝路径——先 peek 确认可兑现 waiter 再 consume，票不先烧
      const peekedA = validateApproveAction(approveParsed, { store: approveStore, peekOnly: true })
      let verdict = peekedA
      let wKey = peekedA.ok ? waiterKeyFor(peekedA.key, approveWaiters) : peekedA.key
      if (peekedA.ok && hasDeliverableWaiter(approveWaiters.get(wKey), peekedA.key)) {
        verdict = validateApproveAction(approveParsed, { store: approveStore })
        wKey = waiterKeyFor(verdict.key, approveWaiters)
      }
      const waiters = approveWaiters.get(wKey)
      const pending = Array.isArray(waiters)
        ? waiters.filter((w) => w && !w.done && (!w.owner || w.owner === verdict.key)).length
        : 0
      const unclaimed = Array.isArray(waiters)
        ? waiters.filter((w) => w && !w.done && !w.owner).length
        : 0
      const waiter = verdict.ok ? takeWaiter(approveWaiters, wKey, verdict.key) : null
      if (verdict.ok && waiter) {
        try { waiter.resolve('allowed-once') } catch { /* ignore */ }
        if (!approveWaiters.get(wKey)?.length) approveWaiters.delete(wKey)
        actionDiag(`approve delivered: asked=${String(verdict.key).slice(0, 24)} waiters=${pending}`)
      } else {
        actionDiag(`approve dropped: verdict=${verdict.ok ? 'ok' : verdict.reason} waiters=${pending}` + (verdict.ok && !waiter && unclaimed > 1 ? ' ambiguous=1 (no cross-approval delivery)' : '') + (peekedA.ok && !waiter ? ' token-kept=1 (waiter unavailable)' : ''))
        // 🔴 审计 #6：批准令牌 TTL 120s，但审批 toast 是驻留的。用户 2 分钟后才点「批准」时
        //    令牌已过期，原先完全静默（点了没反应、卡片也不收）。这里退化为「跳回该会话」，
        //    至少让人看见卡片还在等自己确认——绝不产生授权。
        // 死角审查 P3-2：票有效但 waiter 不可兑现时同样跳回（票未被烧，日后可再点）。
        if (!verdict.ok && verdict.reason === 'token-invalid') queueNavigationForAsked(parsed.key, 'approve expired')
        else if (peekedA.ok && !waiter) queueNavigationForAsked(peekedA.key, 'approve waiter unavailable')
      }
      lastActionHash = hash
      try { unlinkSync(actionFile) } catch { /* ignore */ }
      if (peekedA.ok && !waiter) lastActionHash = '' // 票保留时清哈希，允许再点重试（同拒绝路径）
      return
    }
    // 跳具体会话：令牌只防重放；sessionId 形状严格校验，只作为数据交给 client。
    if (parsed && parsed.op === 'open') {
      if (!CLICK_ENABLED) {
        actionDiag('open click ignored: click-back is off')
        lastActionHash = hash
        try { unlinkSync(actionFile) } catch { /* ignore */ }
        return
      }
      const key = parsed.key
      const okKey = typeof key === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(key)
      // 与签发同一个单调时钟（C1-2 F4：混用 Date.now 会让导航票永远判过期）
      const okToken = typeof parsed.token === 'string' && navVerifier.consume(parsed.token, monotonicNow())
      if (okKey && okToken) {
        pendingNavigation.sessionId = key
        pendingNavigation.at = Date.now()
        actionDiag('navigation target queued: session=' + String(key).slice(0, 24))
      } else {
        actionDiag('navigation dropped: bad-key=' + !okKey + ' bad-token=' + !okToken)
      }
      lastActionHash = hash
      try { unlinkSync(actionFile) } catch { /* ignore */ }
      return
    }
    const res = validateAction(parsed, { verifier: actionVerifier, now: monotonicNow() })
    if (!res.ok) {
      // 死角审查 P3-4：过去直接 return 不记哈希不删文件——残留占单槽，
      // 下一次真实点击要等 handler 的 3 秒到期才覆盖。留痕后删（与三路一致）。
      actionDiag('pause action dropped: reason=' + (res.reason || 'invalid'))
      lastActionHash = hash
      try { unlinkSync(actionFile) } catch { /* ignore */ }
      return // fail-closed：非法/重放一律忽略
    }
    lastActionHash = hash
    const a = res.action
    if (a.op === 'snooze') {
      snoozeUntil = Date.now() + a.minutes * 60 * 1000
    } else if (a.op === 'off') {
      enabled = false
    } else if (a.op === 'on') {
      enabled = true
    }
    // 校验通过、应用之后才删：避免误删非法文件或并发写入的新动作。
    try { unlinkSync(actionFile) } catch { /* ignore */ }
    persistSettings() // 与设置页共用同一快照，off 才能跨重启真正永久
  }
  onActionHook = onAction
  const syncActionWatcher = () => {
    const want = (PAUSE_BUTTONS || APPROVAL_BUTTONS || CLICK_ENABLED) && process.env.DSH_NOTIFICATION_NO_TOAST !== '1'
    try {
      if (want && !actionWatcherDispose) {
        actionWatcherDispose = ctx.effect(() => {
          // 只注销自己的监听器：unwatchFile(file) 无 listener 会把别处（其它实例/其它功能）的监听一并摘掉
          const listener = () => onAction()
          watchFile(actionFile, { interval: 1000 }, listener)
          return () => { try { unwatchFile(actionFile, listener) } catch { /* ignore */ } }
        })
      } else if (!want && actionWatcherDispose) {
        const dispose = actionWatcherDispose
        actionWatcherDispose = null
        try { dispose() } catch { /* ignore */ }
      }
    } catch { actionWatcherDispose = null } // fail-open：监听失败只影响按钮，不影响通知
  }
  syncActionWatcher()

  // 空闲提醒：client 上报活动/空闲，Host 用同一状态机判定。带 gateRequest 围栏。
  // active=true → 重置空闲起点；active=false → 在门控通过后判定是否弹一次。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: IDLE_PATH,
    handler: (req, res) => {
      idleDiag('request ' + req.method + ' ' + req.url)
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { idleDiag('rejected ' + rejection); res.statusCode = rejection; res.end(); return }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        let raw = ''
        req.on('data', (chunk) => { raw += chunk; if (raw.length > 2048) req.destroy() })
        req.on('end', () => {
          try {
            const body = JSON.parse(raw)
            const sid = typeof body.sessionId === 'string' && SESSION_ID_RE.test(body.sessionId) ? body.sessionId : undefined
            idleDiag('recv active=' + body.active + ' sid=' + sid + ' idleEnabled=' + idleEnabled)
            if (body.active === true) {
              // 🔴 用户活动只用来让 client 推迟计时，**不重新武装一次性令牌**。
              // 否则"动一下鼠标 → 又停 3 秒 → 再弹"会变成骚扰（Claude 社区 issue #486
              // 把 idle_prompt 每 60 秒重复触发明确判为 bug 并加了去重）。
              // 重新武装只发生在下一轮 turn/end completed（见下方会话事件）。
              idleDiag('activity ignored for rearm')
              res.statusCode = 200
              res.end('ok')
              return
            }
            if (body.active !== false) { res.statusCode = 400; res.end(); return }
            // gate 唯一来源：总开关/静音/焦点门控；后台忙另查，且后台忙不消费一次性令牌。
            // 不强依赖 sid：当前没有可识别会话时也应能提醒（标题退化为 DSH）。
            const gate = idleEnabled && shouldDeliverIdle()
            idleDiag('gate=' + gate + ' snapshot=' + JSON.stringify(idleTracker.snapshot()))
            void (async () => {
              try {
                const backgroundActive = sid ? await hasLiveBackground(sid) : false
                const fired = idleTracker.evaluate(backgroundActive, gate)
                idleDiag('background=' + backgroundActive + ' fired=' + fired)
                if (!fired) return
                const title = typeof body.sessionTitle === 'string' && body.sessionTitle
                  ? body.sessionTitle.slice(0, 40) : 'DSH'
                const idleFormatted = formatIdle(title)
                // 空闲提醒由自己的开关控制（不经过类型白名单），但要和其它通知一样
                // 写历史、支持 TTS/自定义音（复查 P2：之前走裸 deliver() 三者都不生效）
                void deliverTyped(idleFormatted, {
                  skipTypeFilter: true,
                  sessionId: body.sessionId,
                })
              } catch { /* fail-open：空闲提醒失败不影响会话 */ }
            })()
            res.statusCode = 200
            res.end('ok')
          } catch { res.statusCode = 400; res.end() }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), 'dsh-notification: idle route')

  // 配置：设置页读写类型白名单 + 音效（内存态，重启失效）。带 gateRequest 围栏。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: CONFIG_PATH,
    handler: (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (req.method === 'POST') {
          actionDiag('config req method=POST rejection=' + (rejection === undefined ? 'none' : rejection))
        }
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        // B10：只新增一个可选字段，仅在最近一次 load 失败时出现；既有字段名/语义一个不变。
        // client 读到后显示常驻提示（设置文件已按默认值加载，保存会重建文件）。
        const snapshot = () => {
          // 每次取快照时现读：POST 内部落盘成功后失败态已清除，响应里不能再带旧失败。
          const loadFailure = settingsStore.loadFailure
          return {
            enabled, types: ALLOWED_TYPES ? [...ALLOWED_TYPES] : [], typesMode: TYPES_MODE, sounds: { ...AUDIO_MAP },
            choices: SOUND_CHOICES, snoozeUntil, idleMs, idleEnabled,
            quietStart: QUIET_START, quietEnd: QUIET_END,
            approvalGraceMs: APPROVAL_GRACE_MS, alwaysNotify: ALWAYS_NOTIFY,
            clickEnabled: CLICK_ENABLED, pauseButtons: PAUSE_BUTTONS, approvalButtons: APPROVAL_BUTTONS,
            approveEnabled: APPROVE_ENABLED,
            ttsEnabled: TTS_ENABLED, ttsVoice: TTS_VOICE, customSounds: { ...CUSTOM_SOUNDS },
            historyEnabled: HISTORY_ENABLED, mutedSessions: [...MUTED_SESSIONS],
            respectSystemDnd: RESPECT_SYSTEM_DND,
            ...(loadFailure ? { settingsLoadFailure: { reason: loadFailure.reason, at: loadFailure.at } } : {}),
          }
        }
        if (req.method === 'GET') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(snapshot()))
          return
        }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        let raw = ''
        // 🔔 免打扰列表最多 200 个 sessionId（单个最长 200 字符），放宽上限避免多会话保存被截断
        req.on('data', (chunk) => { raw += chunk; if (raw.length > 65536) req.destroy() })
        // 2026-11-30 用户模拟复核 P1-5：旧版先回 200 + 快照、再异步落盘，写盘失败只进日志，
        // 界面永远显示"已保存"，重启后设置悄悄回默认。现在等落盘结果再响应，并带上 persisted。
        req.on('end', async () => {
          try {
            const body = JSON.parse(raw)
            const VALID = ['success', 'approval', 'needs-input', 'error', 'idle']
            if (typeof body.enabled === 'boolean') enabled = body.enabled
            if (Array.isArray(body.types)) {
              ALLOWED_TYPES = body.types.length ? new Set(body.types.filter(t => VALID.includes(t))) : null
            }
            // 2026-11-30 语义变更：typesMode 只接受 'all'|'custom'；非法值回退 'all'（fail-open，
            // 绝不因为一个坏值把用户的通知全关或全开）。注意它与 types 是**两个独立字段**：
            // 'custom'+[] = 四类都不提醒；'all'+[] = 四类全开；'all'+非空 = 旧版白名单兼容。
            if (body.typesMode !== undefined) {
              TYPES_MODE = body.typesMode === 'custom' ? 'custom' : 'all'
            }
            // 类型差量（死角审查 2026-12-11 P2）：客户端按种类发 {success:false,...}，
            // 只动这次点过的开关，另一实例刚关的种类不会被旧基线整组回滚。须排在整组字段之后。
            if (body.typesDelta && typeof body.typesDelta === 'object' && !Array.isArray(body.typesDelta)) {
              const FOUR_KINDS = ['success', 'approval', 'needs-input', 'error']
              const curSel = TYPES_MODE === 'custom'
                ? new Set(ALLOWED_TYPES || [])
                : (ALLOWED_TYPES && ALLOWED_TYPES.size > 0 ? new Set(ALLOWED_TYPES) : new Set(FOUR_KINDS))
              for (const kind of FOUR_KINDS) {
                if (!Object.prototype.hasOwnProperty.call(body.typesDelta, kind)) continue
                const on = body.typesDelta[kind]
                if (typeof on !== 'boolean') continue
                if (on) curSel.add(kind); else curSel.delete(kind)
              }
              if (curSel.size === FOUR_KINDS.length) { TYPES_MODE = 'all'; ALLOWED_TYPES = null }
              else { TYPES_MODE = 'custom'; ALLOWED_TYPES = curSel.size ? curSel : null }
            }
            if (body.sounds && typeof body.sounds === 'object') {
              for (const k of VALID) if (SOUND_CHOICES.includes(body.sounds[k])) AUDIO_MAP[k] = body.sounds[k]
            }
            // 空闲提醒：界面可开关 + 改阈值（默认仍由 env 决定初始状态）
            let idleChanged = false
            if (typeof body.idleEnabled === 'boolean' && body.idleEnabled !== idleEnabled) {
              idleEnabled = body.idleEnabled
              idleChanged = true
            }
            if (body.idleMs !== undefined) {
              const next = clampIdleMs(body.idleMs)
              if (next !== idleMs) { idleMs = next; idleChanged = true }
            }
            if (idleChanged) rebuildIdleTracker()
            // 静音时段 / 审批宽限 / 在场也提醒：界面可改，严格校验
            if (typeof body.quietStart === 'string') QUIET_START = /^([01]?\d|2[0-3]):[0-5]\d$/.test(body.quietStart) ? body.quietStart : ''
            if (typeof body.quietEnd === 'string') QUIET_END = /^([01]?\d|2[0-3]):[0-5]\d$/.test(body.quietEnd) ? body.quietEnd : ''
            if (body.approvalGraceMs !== undefined) {
              const g = Number(body.approvalGraceMs)
              if (Number.isFinite(g) && g >= 0 && g <= 60000) APPROVAL_GRACE_MS = g
            }
            if (typeof body.alwaysNotify === 'boolean') ALWAYS_NOTIFY = body.alwaysNotify
            if (typeof body.clickEnabled === 'boolean') CLICK_ENABLED = body.clickEnabled
            if (typeof body.approvalButtons === 'boolean') APPROVAL_BUTTONS = body.approvalButtons
            if (typeof body.approveEnabled === 'boolean') APPROVE_ENABLED = body.approveEnabled
            if (typeof body.ttsEnabled === 'boolean') TTS_ENABLED = body.ttsEnabled
            if (typeof body.ttsVoice === 'string' && /^[A-Za-z0-9 .()\-]{0,100}$/.test(body.ttsVoice)) TTS_VOICE = body.ttsVoice
            if (body.customSounds && typeof body.customSounds === 'object') {
              // 合并语义（P1 双实例）：只动本次提交里出现的子键——有路径置值、空串删键、
              // 未出现的子键保留（另一个设置实例刚存的别误删）。
              const next = { ...CUSTOM_SOUNDS }
              for (const k of VALID) {
                if (!Object.prototype.hasOwnProperty.call(body.customSounds, k)) continue
                const p = body.customSounds[k]
                if (typeof p !== 'string') continue
                if (p.length === 0) { delete next[k]; continue }
                // 允许中文路径；只挡控制字符、URL、通配符、UNC、引号，并要求绝对路径
                if (p.length <= 4096
                  && !p.includes('://') && !p.startsWith('\\\\')
                  && !/[\u0000-\u001f\u007f*?"<>|]/.test(p)
                  && /^[A-Za-z]:[\\\/][^\u0000-\u001f*?"<>|]+$/.test(p)) next[k] = p
              }
              CUSTOM_SOUNDS = next
            }
            if (typeof body.historyEnabled === 'boolean') HISTORY_ENABLED = body.historyEnabled
            // B5 系统免打扰：默认关；只接受 boolean（坏值丢弃 = 保持当前值，绝不因坏值变成开）
            if (typeof body.respectSystemDnd === 'boolean') RESPECT_SYSTEM_DND = body.respectSystemDnd
            // 🔔 按会话免打扰：必须是数组；元素按 sessionId 形状严格过滤、去重、最多 200 个
            if (Array.isArray(body.mutedSessions)) MUTED_SESSIONS = normalizeMutedSessions(body.mutedSessions, false)
            // 免打扰差量（死角审查 P2）：只增删本次点过的会话，另一实例的免打扰名单不被整表冲掉
            if (Array.isArray(body.mutedAdd) || Array.isArray(body.mutedRemove)) {
              const curMuted = new Set(MUTED_SESSIONS)
              for (const id of normalizeMutedSessions(body.mutedRemove || [], false)) curMuted.delete(id)
              for (const id of normalizeMutedSessions(body.mutedAdd || [], false)) curMuted.add(id)
              MUTED_SESSIONS = [...curMuted].slice(0, 200)
            }
            syncActionWatcher() // 开关变化时立即注册/注销动作文件监听
            // B5：DND 开关变化时立即起/停常驻探针（其余字段的保存不产生额外进程）
            syncDndWatcher()
            // 自定义音路径保存时即校验（体验官 P3-7）：填错不再静默，响应带 warnings，
            // 界面在保存反馈里告诉用户「这条通知将改用默认声」。
            const KIND_CN_INFO = { success: '任务完成', approval: '需要批准', 'needs-input': '等你回答', error: '出错' }
            const warnings = []
            for (const k of Object.keys(CUSTOM_SOUNDS)) {
              if (!await validatePlayableFileAsync(CUSTOM_SOUNDS[k])) {
                warnings.push((KIND_CN_INFO[k] || k) + '的本地音频文件不存在或无效，通知将改用默认声')
              }
            }
            const keys = Object.keys(body).join(',')
            // await：落盘结果必须随响应告诉界面（旧字段保持原样，只新增 persisted；
            // 写盘失败时 persisted=false，client 会提示"重启后可能丢失"）。
            const persisted = await persistSettings()
            actionDiag('config persist ok=' + persisted + ' keys=' + keys)
            actionDiag('config POST keys: ' + keys + ' sounds=' + JSON.stringify(AUDIO_MAP))
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ ...snapshot(), persisted, warnings }))
          } catch {
            actionDiag('config POST parse FAILED rawLen=' + raw.length)
            res.statusCode = 400; res.end()
          }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), 'dsh-notification: config route')

  // 「发送测试通知」：不只是"发一条"，而是**当场把链路查清楚**再发。
  // 2026-11-29 之前这里先回 ok:true 再异步发，失败也不告诉用户 —— 用户只能来问"为什么没弹"。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: TEST_PATH,
    handler: async (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        // 🔴 /test 对**系统配置**只读（2026-11-30 修）：旧版这里先跑一次"缺什么补什么"的自检，
        // 身份缺失时会建快捷方式/写注册表 —— 用户点「发送」却看到系统被改、顶栏写「修复中…」就是这么来的。
        // 现在只做只读探针（notify-state.ps1 只读），用它刷新 selfState 缓存，再决定"发不发、为什么没发"。
        // 注意：/test 仍会写 TEMP 里的 toast 脚本、投递日志、历史 JSON —— 那是"投递本身"，不是改系统配置。
        // 写系统配置的是 /repair，以及 /status 状态过期、/export 首启时的那次自检；/test 自身不碰。
        // 身份没注册时这里**有意**不自愈：状态行会显示「自动修复」，由用户自己点。
        // selfCheckPayload() 整条链路只读（读内存里的 selfState/identity/lastDelivery + first-run 文件 + 纯函数），
        // 内部不碰注册表/安装脚本，所以下面直接复用它拿到 check 是安全的。
        // 身份先定下来：探针用 activeAumid()，投递时也会解析身份，两边必须一致（冷启动点得快时会不一致）。
        // ensureIdentity() 只读（解析脚本不写注册表/快捷方式），且身份已解析时立即早退。
        await ensureIdentity()
        let state = selfState?.state || null
        // 探针不会抛错：脚本失败时它返回合成 state（setting:'Unknown' + error），
        // 所以这里按内容判断"这次探针可不可信"，不可信就退回上次缓存，别用坏数据覆盖好数据。
        const fresh = await probeNotificationState().catch(() => null)
        const probeOk = Boolean(fresh) && !fresh.error && fresh.setting !== 'Unknown'
        if (probeOk) {
          state = fresh
          selfState = { state, repair: { done: [], at: Date.now(), trigger: 'test-button' } }
          selfCheckAt = Date.now()
        } else {
          diag('test probe unusable, fall back to cached state: ' + ((fresh && fresh.error) || 'no state'))
        }
        if (!state) {
          // 探针超时/不可用且没有缓存状态：返回 200 + 可读原因，不要 500。
          // 设置页把 note 显示给用户；高负载下也不会再把"探针超时"误判成"发送失败"（测试稳定性同理）。
          actionDiag('test probe unavailable (no cached state)')
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({
            ok: false,
            delivered: false,
            note: '通知状态检查超时/不可用，没有发送；请稍后再试',
            check: null,
          }))
          return
        }
        const plan = decideRepairs(state)
        let delivered = false
        let note = ''
        if (!enabled) {
          note = '通知总开关是关的，没有发送'
        } else if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') {
          note = '测试模式（NO_TOAST）下不真发'
        } else if (plan.blockedBySystem) {
          note = 'Windows 侧关掉了通知（' + state.setting + '），发了也不会显示'
        } else {
          // 死角审查 P3-8：用本次投递自己的返回值归因，不读全局 lastDelivery 单槽——
          // 并发背景通知（另一会话完成/音频失败重投）可能在 await 间隙覆盖它、张冠李戴。
          const testResult = await deliverTyped(formatCompletion('测试通知（来自设置页）', '看到这条说明通知链路是通的。'), { skipTypeFilter: true })
          const ld = (testResult && typeof testResult === 'object') ? testResult : (lastDelivery || {})
          delivered = Boolean(ld.ok)
          // 🔴 2026-11-29 外部用户指出的缺陷：脚本退出码 0 只代表"PowerShell 跑完了"，
          // 不代表团建/显示成功。身份没注册或系统开关关着时 Windows 会**静默丢弃**。
          // 知道这一点还敢报"已发送"，就是把"没弹"伪装成"发了"——所以这里必须降级成"未验证"。
          // 复核 V3：白名单只排除 4 个已知禁用值不够 —— 未知枚举（health 已报 os_disabled_unknown）
          // 仍会被当成"已发出"，与红色状态行矛盾。改为复用 health 的"已知且非禁用"判定。
          const identityOk = Boolean(state.shortcut) && state.appEnabled !== 0 && isKnownGoodSetting(state.setting)
          if (delivered && !identityOk) {
            delivered = false
            // 归因按原因分支（task-12）：isKnownGoodSetting=false 现在也覆盖"未知枚举 / NoIdentity"，
            // 不能再一律说成"系统开关关闭"（那会把 Windows 不认可身份说成用户关了开关）。
            note = '脚本跑完了，但通知身份没生效（' + identityFailureReason(state) + '），Windows 会静默丢弃——这不算发送成功'
          } else if (!delivered) {
            // 系统明确拒发（toast 脚本退出码 3）是确定性失败：不要说成"调用成功了"，
            // 直接把"Windows 拒绝了"告诉用户（2026-11-30 P0-1/P1-1 的证据面修复）。
            // spawn 级失败（PowerShell 根本没起来）：不能说成"调用成功了"
            // 死角审查 P3-1：超时单列一档——过去 code=null 被误报成"PowerShell 无法启动"，把用户引去折腾白名单。
            const ldSuppressed = Boolean(ld.suppressed)
            const spawnFailed = !ldSuppressed && !ld.timeout && ld.code === null && !(ld.stderr || ld.stderrTail)
            const why = ldSuppressed
              ? 'Windows 明确拒绝了通知（' + state.setting + '），不是脚本错误'
              : ld.timeout
                ? '发送超时（15 秒内脚本没有返回，可能是杀毒软件在扫描或系统卡住，稍后再试一次）'
                : ((ld.stderr || ld.stderrTail) ? String(ld.stderr || ld.stderrTail).replace(/\s+/g, ' ').slice(0, 160)
                  : (spawnFailed
                    ? 'PowerShell 无法启动（系统可能拦了 powershell.exe）' + (ld.error ? '：' + String(ld.error).slice(0, 120) : '')
                    : ('退出码 ' + ld.code)))
            note = ((ldSuppressed || spawnFailed || ld.timeout) ? '发送失败：' : '调用成功了，但发送失败：') + why
          } else {
            note = '已发出（脚本退出码 0）。注意：Windows 是否真的显示不在插件的可控范围，若没看到请看上面的状态行' +
              (identity.zeroWrites ? '（本次用的是 DSH 自带通知身份，没有改动系统设置）' : '')
          }
        }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, delivered, setting: state.setting, note, aumid: activeAumid(), identity, check: selfCheckPayload() }))
      } catch (e) {
        try {
          res.statusCode = 500
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ok: false, error: String(e?.message || e).slice(0, 200) }))
        } catch { /* ignore */ }
      }
    },
  }), 'dsh-notification: test route')

  // 设置页自检状态：直接回答"通知能不能用、为什么不能用"。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: STATUS_PATH,
    handler: async (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        // 2026-11-29 真机事故：只用 `!selfState` 判断，会让界面永远显示旧结论
        // （探针修好了、环境修好了，状态还是红的）。超过 TTL 就重新探一次。
        // 死角审查 P2-3：全绿时有效 TTL 拉长（见 SELF_TTL_MS_HEALTHY），其余状态维持 180s。
        let effectiveTtl = SELF_TTL_MS
        if (selfState) {
          try {
            const h = evaluateHealth({ probe: selfState.state || null, psOk, lastDelivery, failStreak, enabled, install: readFirstRun() })
            if (h && h.level === 'ok') effectiveTtl = SELF_TTL_MS_HEALTHY
          } catch { /* ignore：判定失败按原 TTL */ }
        }
        const stale = !selfState || (Date.now() - selfCheckAt > effectiveTtl)
        if (stale) { try { await ensureNotificationReady('status') } catch { /* ignore */ } }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(selfCheckPayload()))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), 'dsh-notification: status route')

  // 「自动修复」：重跑自检（缺什么补什么）。系统级禁用不会被"修好"，只会如实报告。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: REPAIR_PATH,
    handler: async (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        // 可选 body：{ mode: 'global' } = 用户点「打开系统通知」，需要改全局开关（影响整机，只在明确点击时做）
        const raw = await new Promise((resolve) => {
          let buf = ''
          try {
            req.on('data', (c) => { buf += c; if (buf.length > 2048) req.destroy() })
            req.on('end', () => resolve(buf))
            req.on('error', () => resolve(''))
          } catch { resolve('') }
        })
        let mode = ''
        try { mode = String(JSON.parse(raw || '{}').mode || '') } catch { /* ignore */ }
        selfState = null
        // 整体超时保护：任何一步（探针/注册脚本/reg）挂住，都必须给界面一个答复，
        // 否则按钮永远停在"修复中…"（2026-11-29 用户真机遇到）
        const withTimeout = (p) => Promise.race([
          p,
          new Promise((resolve) => setTimeout(() => resolve(null), SELF_TIMEOUT_MS)),
        ])
        if (mode === 'global') {
          const fix = (await withTimeout(applyRegFix('global'))) || { ok: [], failed: ['timeout'] }
          const note = describeRegFix('global', fix)
          await withTimeout(ensureNotificationReady('repair'))
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ...selfCheckPayload(), regFix: { mode: 'global', note, ok: fix.ok.length, failed: fix.failed.length } }))
          return
        }
        await withTimeout(ensureNotificationReady('repair'))
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(selfCheckPayload()))
      } catch (e) {
        try { res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String(e?.message || e) })) } catch { /* ignore */ }
      }
    },
  }), 'dsh-notification: repair route')

  // 「打开 Windows 通知设置」：有些状态只能由用户自己决定（宿主身份的通知开关、组策略、免打扰）。
  // 只做一件事：用系统设置协议打开通知页。目标写死、不接受任何用户输入 → 没有注入面。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: OPEN_SETTINGS_PATH,
    handler: async (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        let ok = false
        // 测试模式不真的弹系统设置（否则跑一次测试就抢焦点）
        if (process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
          try {
            spawn(EXPLORER_EXE, ['ms-settings:notifications'], { windowsHide: true, stdio: 'ignore', detached: true }).unref()
            ok = true
          } catch { ok = false }
        }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok, opened: ok ? 'ms-settings:notifications' : 'skipped' }))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), 'dsh-notification: open-settings route')

  // 「报告问题」：生成一条预填好的 GitHub issue 链接（诊断摘要塞进 body）。
  // 不做任何静默上传——发不发、发什么，由用户在浏览器里看到并确认。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: REPORT_PATH,
    handler: async (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        const payload = selfCheckPayload()
        const text = buildDiagnosticReport({
          health: payload.health,
          probe: selfState?.state || null,
          psOk,
          lastDelivery,
          pluginVersion: PLUGIN_VERSION,
          failStreak,
          platform: process.platform + ' ' + (typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : ''),
          nodeVersion: process.version,
        })
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, url: buildIssueUrl(text) }))
      } catch (e) {
        try { res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String(e?.message || e) })) } catch { /* ignore */ }
      }
    },
  }), 'dsh-notification: report route')

  // 「导出诊断」：把结论 + 探针 + 最近一次真实投递拼成纯文本，界面复制给用户贴到 issue。
  // 不含通知正文、不含会话 id、不发网络请求、不读凭据。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: EXPORT_PATH,
    handler: async (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        if (!selfState) { try { await ensureNotificationReady('export') } catch { /* ignore */ } }
        const payload = selfCheckPayload()
        const text = buildDiagnosticReport({
          health: payload.health,
          probe: selfState?.state || null,
          psOk,
          lastDelivery,
          pluginVersion: PLUGIN_VERSION,
          failStreak,
          platform: process.platform + ' ' + (typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : ''),
          nodeVersion: process.version,
        })
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, text }))
      } catch (e) {
        try { res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String(e?.message || e) })) } catch { /* ignore */ }
      }
    },
  }), 'dsh-notification: export route')
  // 试听：设置页改提示音时让用户立刻听到"这是什么声音"。只播声音，不产生通知。
  // 与其它路由同一套鉴权围栏；只接受已知音效，非法值 400，绝不把用户输入拼进命令行。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: PREVIEW_PATH,
    handler: (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        let raw = ''
        req.on('data', (c) => { raw += c; if (raw.length > 1024) req.destroy() })
        req.on('end', () => {
          try {
            const body = JSON.parse(raw || '{}')
            const sound = String(body.sound || '')
            if (!SOUND_CHOICES.includes(sound)) { res.statusCode = 400; res.end(); return }
            const played = previewSound(sound)
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ ok: true, sound, played }))
          } catch { res.statusCode = 400; res.end() }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), 'dsh-notification: preview route')

  // 缺口 4：通知历史。GET 读列表；POST {op:'clear'} 清空。同一 gateRequest 围栏。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: HISTORY_PATH,
    handler: (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        res.setHeader('content-type', 'application/json')
        if (req.method === 'GET') {
          res.statusCode = 200
          res.end(JSON.stringify({ enabled: HISTORY_ENABLED, items: historyStore.list(), readFailed: Boolean(historyStore.readFailed) }))
          return
        }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        let raw = ''
        req.on('data', (c) => { raw += c; if (raw.length > 512) req.destroy() })
        req.on('end', () => {
          try {
            const body = JSON.parse(raw || '{}')
            if (body.op !== 'clear') { res.statusCode = 400; res.end(); return }
            void historyStore.clear()
            res.statusCode = 200
            res.end(JSON.stringify({ enabled: HISTORY_ENABLED, items: [] }))
          } catch { res.statusCode = 400; res.end() }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), 'dsh-notification: history route')

  // 缺口 3：client 轮询待跳转会话（一次性消费）。只放 sessionId，不放任何权限信息。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: NAVIGATE_PATH,
    handler: (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        const sid = Date.now() - pendingNavigation.at < 60000 ? pendingNavigation.sessionId : ''
        pendingNavigation.sessionId = ''
        pendingNavigation.at = 0
        res.end(JSON.stringify({ sessionId: sid }))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), 'dsh-notification: navigate route')

  // TTS 语音列表：只从本机已安装语音读取，不联网。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: VOICES_PATH,
    handler: (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        void listVoices().then((voices) => {
          try {
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ voices }))
          } catch { /* ignore */ }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), 'dsh-notification: voices route')

  // 设置页渲染异常上报：白屏时从只读日志就能看到堆栈，不用用户开 DevTools。
  ctx.effect(() => routeRegister({
    kind: 'exact',
    path: RENDER_ERROR_PATH,
    handler: (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        let raw = ''
        req.on('data', (c) => { raw += c; if (raw.length > 4096) req.destroy() })
        req.on('end', () => {
          try {
            const body = JSON.parse(raw || '{}')
            const msg = String(body.msg || '').replace(/[\r\n]+/g, ' ').slice(0, 2000)
            if (msg) {
              const now = Date.now()
              if (msg === lastRenderErrorMsg && now - lastRenderErrorAt < 60000) {
                renderErrorSuppressed++
              } else {
                const suffix = renderErrorSuppressed > 0 ? ' (同上错误此前 60s 内被去重 ' + renderErrorSuppressed + ' 次)' : ''
                appendFileSync(RENDER_ERROR_LOG, `[${new Date().toISOString()}] ${msg}${suffix}\n`, 'utf8')
                lastRenderErrorMsg = msg
                lastRenderErrorAt = now
                renderErrorSuppressed = 0
              }
            }
            res.statusCode = 200
            res.end('ok')
          } catch { res.statusCode = 400; res.end() }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), 'dsh-notification: render-error route')

  // 诊断：client 半身上报关键节点；GET 读取（仅 DIAGNOSTICS 开启时注册）
  if (DIAGNOSTICS) ctx.effect(() => routeRegister({
    kind: 'exact',
    path: DIAG_PATH,
    handler: (req, res) => {
      try {
        const rejection = gateRequest(req)
        if (rejection !== undefined) { res.statusCode = rejection; res.end(); return }
        if (req.method === 'GET') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ lines: clientDiag, at: Date.now() }))
          return
        }
        if (req.method === 'POST') {
          let raw = ''
          req.on('data', (c) => { raw += c; if (raw.length > 4096) req.destroy() })
          req.on('end', () => {
            try {
              const b = JSON.parse(raw)
              clientDiag.push(String(b.msg || '').replace(/[\r\n]+/g, ' ').slice(0, 200))
              if (clientDiag.length > 50) clientDiag.shift()
              diag('CLIENT: ' + String(b.msg || '').slice(0, 200))
              res.statusCode = 200; res.end('ok')
            } catch { res.statusCode = 400; res.end() }
          })
          return
        }
        res.statusCode = 405; res.end()
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }), 'dsh-notification: diag route')

  // 阶段三审批通知的核心：弹 toast + 记 pending。
  // 真机修复（2026-11-24）：
  //   ① 焦点门控按行业惯例：在场抑制、离开后补发（见 suppressedApprovals）——审批仍记 pending 不丢；
  //   ② 触发源从 approval/request answerer 改为 session/event 的 approval/asked（durable）。
  //      原因：内置 answerer（remote 桥接 / ACP / 默认 UI）会截胡 waterfall——它们返回 outcome
  //      而不调 next()，后注册的 answerer 根本轮不到（源码实证 dsh-api-remotes/lib/index.js:245+、
  //      README "sibling listener order is not a policy-priority mechanism"）。
  //      approval/asked 是 session.append 的审计事件，不经 waterfall，一定能收到。
  // 统一投递门控：静音(quiet/snooze) > 焦点 > ALWAYS_NOTIFY。三处投递共用。
  // 静音期间事件丢弃、不排队、解除后不补发（Industry: quiet catch-up 要避免爆发补发）。
  const shouldDeliver = (sid) => {
    if (!enabled) return false // 插件总开关关闭（设置页/永久暂停）——最高优先级，ALWAYS_NOTIFY 不能反选
    const now = Date.now()
    const quietActive = isQuietNow(now, QUIET_START, QUIET_END)
    // now 是墙钟（静音用），monotonicNow() 给焦点新鲜度（与 focusState.atMono 同基）
    return shouldNotifyNow(now, focusState, quietActive, snoozeUntil, ALWAYS_NOTIFY, sid, monotonicNow())
  }
  // 空闲提醒专用门控：不经过焦点门控——"看着会话但没输入"正是要提醒的场景。
  // 但仍受总开关 / quiet / snooze 约束，静音优先级不变。
  const shouldDeliverIdle = () => {
    if (!enabled) return false
    const now = Date.now()
    return !isQuietNow(now, QUIET_START, QUIET_END) && !isSnoozed(now, snoozeUntil)
  }
  // 高优先级活动投递前打时间戳（审批/needs-input/错误），供完成通知冷却窗判断。
  const markHighPriority = (sid) => { if (sid) highPriorityAt.set(sid, Date.now()) }

  // 后台未排空抑制（DSH 版 held-back Stop）：问 workspace/session-activity，
  // 若有 turn 以外的活动（subagent/job/schedule）说明后台还在跑 → 压住完成通知，
  // debounce 重试至空或超时（5s）。全程 fail-open：查不到/出错/超时一律照弹。
  const BG_RETRY_MS = 500
  const BG_MAX_RETRY = 10
  // 🔴 每会话独立计数（审计 #2）：原来是一个全局变量，两会话在同一 tick 完成时后一个会把
  // 前一个的待投递回调作废，导致前一条完成通知永久丢失（实测 2 条只弹 1 条、历史也缺）。
  const bg = createGenerationGate()
  const bumpBgGeneration = (sid) => bg.bump(sid)
  const bgGenerationNow = (sid) => bg.now(sid)
  const hasLiveBackground = async (sid) => {
    try {
      const activity = await ctx.waterfall('workspace/session-activity', { sessionId: sid }, () => Promise.resolve([]))
      if (!Array.isArray(activity)) return false
      // 只等"后台"，忽略当前 turn 族（turn/end 时它通常已 idle）
      return activity.some((a) => a && a.kind !== 'turn')
    } catch { return false } // fail-open：拿不到活动状态就当没有后台
  }
  // 完成通知等后台排空后投递；回调里重新求值门控（焦点/静音可能已变）。
  const deliverCompletionWhenIdle = (sid, makeFormatted) => {
    const gen = bumpBgGeneration(sid)
    let tries = 0
    const attempt = async () => {
      if (gen !== bgGenerationNow(sid)) return // 已失效（同一会话被处置/被新通知取代）
      try {
        if (await hasLiveBackground(sid)) {
          if (tries++ < BG_MAX_RETRY) { setTimeout(attempt, BG_RETRY_MS); return }
          // 超时仍忙 → fail-open 照弹
        }
      } catch { /* fail-open */ }
      if (gen !== bgGenerationNow(sid)) return
      // 重新求值门控（flush 时用当时的状态，不用调度时快照）
      if (!shouldDeliver(sid)) return
      if (shouldSkipAsCompletion('success', sid, Date.now(), highPriorityAt.get(sid), COOLDOWN_MS)) return
      try {
        const formatted = makeFormatted()
        void deliverTyped(formatted, { sessionId: sid })
      } catch { /* fail-open */ }
    }
    void attempt()
  }

  // B2：pending 键是复合键；兼容裸 callId/toolName 入参（旧测试钩子/旧调用），优先未知会话键。
  const resolvePendingKey = (key) => {
    if (pendingApprovals.has(key)) return key
    if (typeof key !== 'string' || !key) return key
    const unknownKey = toolArgsKey('', key)
    if (pendingApprovals.has(unknownKey)) return unknownKey
    for (const [k, p] of pendingApprovals) {
      if (p.callId === key || p.key === key) return k
    }
    return key
  }
  // 审批 toast 的按钮/回跳参数统一构造。批准令牌只有在拿到 tool/call 参数时才签发；
  // 参数缺失就 fail-closed 不出批准按钮（绝不盲批）。
  const buildApprovalToast = (pendingKey) => {
    const p = pendingApprovals.get(resolvePendingKey(pendingKey)) || {}
    const askedId = p.askedId
    const sid = p.sessionId
    // B2：callId 从记录取（复合键不可读）；记录缺失时退回裸键入参，工具名兜底键沿用旧行为。
    const rawCallId = typeof p.callId === 'string' && p.callId
      ? p.callId
      : (typeof p.key === 'string' && p.key ? p.key : (typeof pendingKey === 'string' ? pendingKey : ''))
    const callId = /^[A-Za-z0-9_.:-]{1,200}$/.test(rawCallId) ? rawCallId : ''
    let argsRec = callId ? peekToolArgs(sid, callId) : null
    // answerer 先到时 pending 还没有 sessionId，复合键查不到：仅在会话未知时按 callId 线性回退（旧行为）
    if (!argsRec && callId && !sid) {
      // 死角审查 P3-8：会话未知时扫到的同 callId 记录多于一条就放弃预览
      //（grace=0+双会话同 callId 时会显示别会话的命令串；只影响预览、不授信，
      // 绑定因 sid 非字符串本就被排除）。恰好一条才沿用旧回退行为。
      const scanned = []
      for (const [k, rec] of toolArgs) {
        try {
          const parts = JSON.parse(k)
          if (Array.isArray(parts) && parts[1] === callId) scanned.push(rec)
        } catch { /* ignore malformed key */ }
      }
      if (scanned.length === 1) argsRec = scanned[0]
    }
    const toolName = String(p.toolName || '')
    // PTC 范围仅：origin=ptc 记录，或直连 toolName=run_code 的外层；其余直连逐字沿用旧路径。
    // D7 外层名校验口径：pending 是 run_code 的直连记录也纳入本范围判名（记录名≠pending 名时撤预览，见下）
    const isOuterPending = !!(argsRec && argsRec.origin === 'direct' && toolName === 'run_code')
    const isOuterRecord = !!(argsRec && argsRec.origin === 'direct' && argsRec.toolName === 'run_code')
    const inPtcScope = !!(argsRec && (argsRec.origin === 'ptc' || isOuterRecord || isOuterPending))
    let preview = ''
    let previewPrefix = '将执行：'
    let approveWithdrawn = false
    if (argsRec && inPtcScope) {
      // name 等值校验：ptc origin、D7 直连 pending=run_code 外层，或 R1 反方向直连 record=run_code 外层（且 pending 名非空），且 record 工具名非空时启用：不等→无 preview 无 binding，只拒绝/聚焦
      const nameMismatch = !!argsRec.toolName && argsRec.toolName !== toolName
        && (argsRec.origin === 'ptc' || isOuterPending || (isOuterRecord && !!toolName))
      if (nameMismatch) {
        approveWithdrawn = true
      } else {
        const outer = isOuterRecord || isOuterPending
        previewPrefix = outer ? '将运行程序：' : '将执行：'
        preview = ptcPreview(argsRec, outer)
      }
    } else {
      preview = argsRec ? commandPreview(argsRec.raw) : ''
    }
    // 🔴 看不到实际命令就不签发批准令牌、不显示批准按钮（防止盲批）
    const binding = (preview && argsRec && !approveWithdrawn && typeof askedId === 'string' && typeof sid === 'string'
      && /^[A-Za-z0-9_.-]{1,80}$/.test(toolName) && /^[a-f0-9]{16}$/.test(argsRec.hash))
      ? { callId, sessionId: sid, toolName, argsHash: argsRec.hash }
      : null
    let token = ''
    let approveToken = ''
    // 死角审查 P2-2：没有可兑现 waiter 就不签票不出按钮。asked 事件不带 callId（或请求侧
    // 不带）时 answerer 根本没建 waiter，旧逻辑照样签拒绝票——按钮点了必死、票还被烧。
    // waiter 可能在 askedId / 裸 callId / 工具名兜底键任一池里（认领语义与 hasDeliverableWaiter 同口径）。
    const waiterRestorable = (map) => typeof askedId === 'string' && (
      hasDeliverableWaiter(map.get(askedId), askedId)
      || (!!callId && hasDeliverableWaiter(map.get(callId), askedId))
      || (typeof p.key === 'string' && p.key !== callId && hasDeliverableWaiter(map.get(p.key), askedId)))
    // 有真实 callId（记录里 p.callId，非工具名兜底键推导的 callId）：answerer 按它建 waiter
    // 或将来在 waterfall 里建（asked 先到的时序），peek-then-consume 已保证不可兑现时不烧票。
    // 完全没有 callId 身份时 answerer 根本不会建 waiter——那才是必死的按钮，必须不出。
    const hasRealCallId = typeof p.callId === 'string' && p.callId.length > 0
    if (APPROVAL_BUTTONS && typeof askedId === 'string') {
      if (waiterRestorable(rejectWaiters) || hasRealCallId) {
        token = rejectStore.issue(askedId, REJECT_TOKEN_TTL_MS)
      } else {
        diag('approval toast: no deliverable veto waiter and no callId, decision buttons withheld asked=' + String(askedId).slice(0, 8))
      }
      // 🔴 高级开关默认关：没打开就绝不签发批准令牌，toast 上不会出现批准按钮。
      if (binding && APPROVE_ENABLED && (waiterRestorable(approveWaiters) || hasRealCallId)) approveToken = approveStore.issue(askedId, APPROVE_TOKEN_TTL_MS, binding)
    }
    const actionsXml = token
      ? buildDecisionActionXml({ askedId, token, approveToken, binding })
      : (APPROVAL_BUTTONS ? buildFocusActionXml() : '')
    let launch = 'dsh://open'
    if (CLICK_ENABLED && typeof sid === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(sid)) {
      const navToken = navVerifier.issue()
      if (navToken) {
        launch = 'dshnotify://act?op=open&t=' + encodeURIComponent(navToken) + '&k=' + encodeURIComponent(sid)
      }
    }
    return { actionsXml, launch, preview, previewPrefix }
  }
  buildApprovalToastHook = buildApprovalToast

  const fireApprovalNotice = (info) => {
    const baseKey = info.callId || info.toolName || 'unknown'
    const key = toolArgsKey(info.sessionId, baseKey)
    if (pendingApprovals.has(key)) return // asked 与 request 可能都触发，去重（同会话同键）
    // answerer 没有 sessionId：别的会话已跟踪同一 callId 时，不再建 ['', callId] 幽灵 pending。
    if (!info.sessionId) {
      for (const p of pendingApprovals.values()) {
        if (p.callId === baseKey || p.key === baseKey) return
      }
    }
    diag('approval notice fired: ' + JSON.stringify({ key: baseKey, sessionId: info.sessionId || '', toolName: info.toolName }))
    const record = {
      key: baseKey,
      callId: typeof info.callId === 'string' ? info.callId : '',
      toolName: info.toolName || 'tool',
      reason: typeof info.reason === 'string' ? info.reason : '',
      at: Date.now(),
      sessionId: info.sessionId,
      askedId: info.id,
    }
    pendingApprovals.set(key, record)
    // 门控在 fire() 里求值（grace 后状态可能已变）；审批仍记 pending——绝不静默丢弃请求。
    // approval/asked.reason 含 "escalate sandbox to danger-full-access: ..." → formatApproval 翻成人话
    const formatted = formatApproval(info.toolName, info.reason)
    const fire = () => {
      // B2：宽限期内 asked 回填可能把 ['', callId] 迁移成 [sessionId, callId]；
      // 以记录对象身份找到当前键（也防同 callId 新记录顶替），不能死盯创建时的旧键。
      let liveKey = null
      for (const [k, v] of pendingApprovals) if (v === record) { liveKey = k; break }
      // 宽限期内用户可能已裁决（pending 被 decided 删除）→ 不再弹
      if (liveKey === null) { diag('approval toast skipped: already decided during grace'); return }
      // answerer 先到时没有 sessionId；6s 后 approval/asked 已把它补进 pending——
      // 必须从 pending 取最新值，否则焦点门控拿到 undefined 会 fail-open（在会话里也弹）。
      const sid = pendingApprovals.get(liveKey)?.sessionId ?? info.sessionId
      if (!shouldDeliver(sid)) {
        // 修审计"漏报"：若仅因焦点抑制（用户在场），挂起，等离开后补发；静音抑制不挂起。
        const now = Date.now()
        const quietActive = isQuietNow(now, QUIET_START, QUIET_END)
        if (isFocusSuppressed(now, focusState, quietActive, snoozeUntil, ALWAYS_NOTIFY, sid, monotonicNow())) {
          suppressedApprovals.set(liveKey, { formatted, sid, at: now })
          diag('approval toast parked (in-session), will deliver on away')
        }
        return
      }
      // 审批按钮（默认关）：拒绝 + 去 DSH 确认；拿到实际参数时才追加「批准一次」。
      const { actionsXml, launch, preview, previewPrefix } = buildApprovalToast(liveKey)
      const shown = preview ? { ...formatted, body: sliceUtf16Safe(formatted.body + ' · ' + (previewPrefix || '将执行：') + preview, 140) } : formatted
      void deliverTyped(shown, {
        onDelivered: () => markHighPriority(sid),
        sticky: true, // 审批：驻留到用户处理，别几秒就滑走
        sessionId: sid,
        launch,
        ...(actionsXml ? { actionsXml } : {}),
      })
    }
    if (APPROVAL_GRACE_MS > 0) setTimeout(fire, APPROVAL_GRACE_MS)
    else fire()
  }
  // answerer 仅作备用观察（可能被截胡，不依赖它）：只补 pending，不重复弹 toast
  const notifyApproval = (req) => {
    diag('approval/request(answerer, may be pre-empted): ' + JSON.stringify({ callId: req?.callId, toolName: req?.toolName }))
    // B2：answerer 没有 sessionId，按"任意会话是否已跟踪该 callId/toolName"去重（旧行为是全局裸键去重）。
    const callId = req?.callId
    let tracked = false
    if (typeof callId === 'string' && callId) {
      for (const p of pendingApprovals.values()) {
        if (p.callId === callId || p.key === callId) { tracked = true; break }
      }
    }
    if (!tracked) {
      fireApprovalNotice({ callId: req?.callId, toolName: req?.toolName, reason: req?.reason })
    }
    return Promise.resolve()
  }
  const logWarn = (msg, err) => {
    try { ctx.logger.warn('[dsh-notification] ' + msg, err) } catch { /* logger 缺失也不能抛 */ }
  }
  // 审批"拒绝"通道（用户已授权推翻方案 A）：prepend 排在所有内置 answerer 前。
  // 只对"本插件弹了带拒绝按钮的 toast"的请求生效；其余一律 next()，零行为变化。
  // 🔴 只在原 waterfall 内返回 'rejected'；绝不调用 ctx.approval.decide/request（会重复审计）。
  // next() 立即启动原链（应用内卡片照常显示），所以没有任何审批会卡住等 toast 点击。
  ctx.on('approval/request', (req, next) => {
    try {
      const key = req?.callId
      // 🔴 不能要求 pendingApprovals 已存在：answerer 常常先于 approval/asked 事件运行，
      // 之前这里直接 next() 导致 waiter 永不创建（点击后 waiters=0）。
      if (!key || !APPROVAL_BUTTONS) return next()
      // B2：pending 键是复合键；answerer 没有 sessionId，优先未知会话键，其次唯一匹配的会话键。
      // 多会话同 callId 且无未知键时不做猜测（askedId 留空，waiter 仍按裸 callId 建）。
      const unknownPending = pendingApprovals.get(toolArgsKey('', key))
      const matches = []
      for (const p of pendingApprovals.values()) {
        if (p.callId === key || p.key === key) matches.push(p)
      }
      const askedId = (unknownPending || (matches.length === 1 ? matches[0] : null))?.askedId
      // 🔴 不要求 waiters 已非空：这里就是创建 waiter 的地方。
      //    之前 `waiters.length === 0 → next()` 让否决分支成为死代码（对抗审查 P0）。
      // askedId 可能还没出现，先用 callId 建 waiter；asked 事件到达后认领同一个 waiter 对象到 askedId。
      // F1：不按裸 callId 共享数组/resolve，每条审批各建自己的 waiter。
      const waiterKey = askedId || key
      const ui = Promise.resolve().then(next) // 只调一次 next()
      const veto = new Promise((resolve) => { pushWaiter(rejectWaiters, waiterKey, resolve, askedId || null) })
      // 🔴 无条件创建 waiter：审批请求到达时 toast 还没弹（6s 宽限），不能在这时用
      // "是否已签发令牌"做时序闸门，否则批准承诺会被丢弃、按钮点了无效。
      // 真正的闸门是 onAction 里的 validateApproveAction（令牌只在双开关+绑定合法时签发）。
      const grant = new Promise((resolve) => { pushWaiter(approveWaiters, waiterKey, resolve, askedId || null) })
      return Promise.race([
        ui,
        veto.then(() => {
          // 通知里点了拒绝：顺手把已经弹出来的应用内卡片收掉（否则它挂着等一次永远不会发生的点击）
          dismissInAppApproval(req)
          return 'rejected'
        }),
        grant.then(() => {
          // 通知里点了「批准一次」：同样收掉应用内卡片；裁决只在原 waterfall 内兑现。
          dismissInAppApproval(req)
          return 'allowed-once'
        }),
      ])
    } catch { return next() } // fail-open：异常一律透传
  }, { prepend: true })

  ctx.on('approval/request', makeApprovalAnswerer(notifyApproval, logWarn))

  ctx.on('session/event', (session, event) => {
    try {
      // 子代理过滤：主会话通知已覆盖子代理工作，子代理自己不弹（避免重复打扰）。
      // 但 approval/asked 仍要处理：answerer 可能已为子代理建了 pending，
      // 不清掉的话 6s 宽限后会弹一条没有 sessionId 的 toast（焦点门控 fail-open → 在会话里也弹）。
      const subagent = isSubagent(session)
      if (subagent && event.type !== 'approval/asked') return
      // PTC 内层派发（仅现行名 tool/ptc-dispatch-start；第0步实测无双发，见 HANDOFF §0.3.13）：
      // 同步落存（分支内不 await），arguments 为对象时由 rememberToolArgs 同步单次 stringify，不存引用；不记录日志原文。
      if (event.type === 'tool/ptc-dispatch-start') {
        const subCallId = event.data?.subCallId
        const name = event.data?.name
        rememberToolArgs(subCallId, event.data?.arguments, session?.id, 'ptc', name)
        return
      }
      // 审批事件关联（源码实证 2026-10-15）：
      //   approval/asked   事件 = { id: UUID, callId?, toolName, reason? }
      //   approval/decided 事件 = { id: UUID, outcome }   ← 没有 callId
      //   approval/request req  = { toolName, callId, reason?, ... }  ← 没有 id
      // 所以：ask/request 只能用 callId 关联；decided 只能用 askedId(UUID) 反查。
      // callId 可选：缺失时用 toolName 兜底 key（notifyApproval 里已这么存）。
      if (event.type === 'approval/asked') {
        const callId = event.data?.callId
        const askedToolName = event.data?.toolName
        const newAskedId = event.data?.id
        const newSessionId = typeof session?.id === 'string' ? session.id : ''
        // 子代理审批：answerer 路径拿不到 session.header，只能靠这里清掉它建的 pending
        if (subagent) {
          const k = findPendingApprovalKey(newSessionId, callId, askedToolName)
          if (k !== undefined) {
            const sp = pendingApprovals.get(k)
            pendingApprovals.delete(k); suppressedApprovals.delete(k)
            // 死角审查 P3-1：answerer 已为这条子代理审批建了 waiter，只删 pending 会留死
            // waiter 在裸键池里累积、回绕复用时挡死同 callId 的正常按钮。同步清掉。
            cleanupApprovalWaitersFor(sp?.askedId, [sp?.callId, sp?.key, callId, askedToolName])
          }
          return
        }
        const key = findPendingApprovalKey(newSessionId, callId, askedToolName)
        if (key !== undefined) {
          // answerer 先收到过：补 askedId + sessionId
          const p = pendingApprovals.get(key)
          // 毒化回填判定（覆写前）：会话双非空且不等，或工具名不等（哨兵 'tool'/asked 无 toolName 不触发工具名项）
          const oldAskedId = p.askedId
          const oldSessionId = typeof p.sessionId === 'string' ? p.sessionId : ''
          const oldToolName = typeof p.toolName === 'string' ? p.toolName : ''
          const newToolName = typeof askedToolName === 'string' ? askedToolName : ''
          const sessionMismatch = !!oldSessionId && !!newSessionId && oldSessionId !== newSessionId
          const toolMismatch = !!oldToolName && oldToolName !== 'tool' && !!newToolName && oldToolName !== newToolName
          if (sessionMismatch || toolMismatch) {
            pendingApprovals.delete(key)
            suppressedApprovals.delete(key)
            if (typeof oldAskedId === 'string') pendingToolArgsCapture.delete(oldAskedId)
            if (typeof newAskedId === 'string') pendingToolArgsCapture.delete(newAskedId)
            for (const wid of [oldAskedId, newAskedId]) {
              if (typeof wid !== 'string' || !wid) continue
              try { rejectStore.revokeKey(wid) } catch { /* ignore */ }
              try { approveStore.revokeKey(wid) } catch { /* ignore */ }
            }
            const poisonOwners = [oldAskedId, newAskedId].filter((w) => typeof w === 'string' && w)
            // P2-3：同裸 callId 还有别的 live pending（本条已删）时，裸池里的未认领 waiter
            // 可能属于对方，保留不删（多留只会 fail-closed，不会跨审批兑现）。
            const bareCallId = (typeof p.callId === 'string' && p.callId) || (typeof p.key === 'string' ? p.key : '')
            let keepUnclaimed = false
            if (bareCallId) {
              for (const other of pendingApprovals.values()) {
                if (other && (other.callId === bareCallId || other.key === bareCallId)) { keepUnclaimed = true; break }
              }
            }
            for (const wid of [p.callId, p.key, oldAskedId, newAskedId]) {
              if (typeof wid !== 'string' || !wid) continue
              // F1：只丢弃这条 pending 自己的 waiter（含未认领池），同 callId 的其它审批保留。
              dropPoisonedWaiters(rejectWaiters, wid, poisonOwners, keepUnclaimed)
              dropPoisonedWaiters(approveWaiters, wid, poisonOwners, keepUnclaimed)
            }
            diag('approval poisoned backfill dropped: old=' + String(oldAskedId || '').slice(0, 8) + ' new=' + String(newAskedId || '').slice(0, 8) + ' key=' + String(p.callId || p.key || '').slice(0, 8))
            return // 不落入新建 pending
          }
          // B2：answerer 先到（sessionId 未知）→ asked 回填时把键从 ['', callId] 迁移到 [sessionId, callId]，
          // 记录对象原地保留（askedId/waiter/令牌都不丢）。只在同 callId 且非毒化时发生。
          if (newSessionId && oldSessionId !== newSessionId) {
            const migratedKey = toolArgsKey(newSessionId, typeof p.key === 'string' && p.key ? p.key : (callId || askedToolName || 'unknown'))
            if (migratedKey !== key) {
              pendingApprovals.delete(key)
              pendingApprovals.set(migratedKey, p)
              if (suppressedApprovals.has(key)) {
                suppressedApprovals.set(migratedKey, suppressedApprovals.get(key))
                suppressedApprovals.delete(key)
              }
              diag('approval pending migrated: from=' + String(key) + ' to=' + String(migratedKey))
            }
          }
          // D2：哨兵 toolName 回填更新（不记 diag 原文）：'tool' 且新 asked 工具名非空 → 更新为新工具名
          if (oldToolName === 'tool' && !!newToolName) p.toolName = newToolName
          // 同会话 askedId 变更：更新并 diag 计数（同 askedId 重送不触发）
          if (typeof oldAskedId === 'string' && oldAskedId && typeof newAskedId === 'string' && newAskedId && oldAskedId !== newAskedId) {
            approvalAskedIdChangeCount++
            if (pendingToolArgsCapture.has(oldAskedId)) pendingToolArgsCapture.delete(oldAskedId)
            // 旧 askedId 已作废：吊销它的令牌，waiter 转给新 askedId（旧 toast 点不动，新 toast 可用）
            try { rejectStore.revokeKey(oldAskedId) } catch { /* ignore */ }
            try { approveStore.revokeKey(oldAskedId) } catch { /* ignore */ }
            reassignWaiters(rejectWaiters, oldAskedId, newAskedId)
            reassignWaiters(approveWaiters, oldAskedId, newAskedId)
            diag('approval askedId changed (same session): count=' + approvalAskedIdChangeCount + ' old=' + oldAskedId.slice(0, 8) + ' new=' + newAskedId.slice(0, 8))
          }
          p.askedId = newAskedId
          p.sessionId = session?.id
          if (typeof callId === 'string' && callId) p.callId = callId
          if (typeof event.data?.reason === 'string') p.reason = event.data.reason
          // 回填段捕获 pending 的 sessionId + 裸 callId，供 decided 时删除复合键 toolArgs 记录
          if (typeof p.askedId === 'string' && p.askedId) {
            pendingToolArgsCapture.set(p.askedId, {
              sessionId: typeof p.sessionId === 'string' ? p.sessionId : '',
              callId: typeof p.callId === 'string' && p.callId ? p.callId : (typeof p.key === 'string' ? p.key : ''),
            })
            // 有界：与审批 pending 同寿命，但不能无限增长（FIFO 上限）
            while (pendingToolArgsCapture.size > PENDING_CAPTURE_MAX) {
              const oldest = pendingToolArgsCapture.keys().next().value
              if (oldest === undefined) break
              pendingToolArgsCapture.delete(oldest)
            }
          }
          // 拒绝通道：askedId 一出现就登记 waiter，answerer 紧接着就会被 waterfall 调用。
          // F1：answerer 可能已用 callId 建好 waiter；认领最老的一个到 askedId（只挂对象、不共享数组，
          // 也不会覆盖已存在的 resolve）。没有可认领的就补一个空数组（保持 has() 语义）。
          if (APPROVAL_BUTTONS && typeof p.askedId === 'string') {
            // B2：waiter 仍按裸 callId/toolName 登记（不是 pending 的复合键）
            const waiterKey = typeof p.callId === 'string' && p.callId ? p.callId : p.key
            // P1-1：同 callId 池里多个未认领 waiter 时无法归属 → 不认领（fail-closed），并留诊断。
            const unclaimedVeto = unclaimedWaiters(rejectWaiters, waiterKey).length
            const unclaimedGrant = unclaimedWaiters(approveWaiters, waiterKey).length
            claimWaiter(rejectWaiters, waiterKey, p.askedId)
            claimWaiter(approveWaiters, waiterKey, p.askedId)
            if (unclaimedVeto > 1 || unclaimedGrant > 1) {
              diag('approval waiter ambiguous: callId=' + String(waiterKey).slice(0, 8) + ' veto=' + unclaimedVeto + ' grant=' + unclaimedGrant + ' asked=' + p.askedId.slice(0, 8) + ' (fail-closed, no cross-approval delivery)')
            }
          }
        } else {
          // 🔴 关键：answerer 被截胡时，asked 是唯一信号——用它新建 pending 并弹 toast
          diag('approval/asked as primary source (answerer was pre-empted): ' + JSON.stringify({ id: event.data?.id, callId, toolName: event.data?.toolName }))
          fireApprovalNotice({
            id: event.data?.id,
            callId,
            toolName: event.data?.toolName,
            reason: event.data?.reason,
            sessionId: session?.id,
          })
          if (APPROVAL_BUTTONS && typeof event.data?.id === 'string' && !rejectWaiters.has(event.data.id)) rejectWaiters.set(event.data.id, [])
          if (APPROVAL_BUTTONS && typeof event.data?.id === 'string' && !approveWaiters.has(event.data.id)) approveWaiters.set(event.data.id, [])
        }
        return
      }
      if (event.type === 'approval/decided') {
        const id = event.data?.id
        // decided 不带 callId → 用 askedId 线性反查；先记下裸 callId 再删 pending
        const decidedWaiterKeys = []
        let decidedCapture = null
        for (const [key, p] of pendingApprovals) {
          if (p.askedId === id) {
            decidedWaiterKeys.push(p.callId, p.key)
            decidedCapture = pendingToolArgsCapture.get(id) || {
              sessionId: typeof p.sessionId === 'string' ? p.sessionId : '',
              callId: typeof p.callId === 'string' && p.callId ? p.callId : (typeof p.key === 'string' ? p.key : ''),
            }
            pendingApprovals.delete(key)
            break
          }
        }
        if (!decidedCapture && typeof id === 'string') decidedCapture = pendingToolArgsCapture.get(id) || null
        // 死角审查 P3-1③：pending 没找到（decided 先落账）时用回填捕获的裸 callId 补键，
        // 否则裸池清理整段跳过、未认领死 waiter 留在池里（owned 已按 askedId 删）。
        if (decidedWaiterKeys.length === 0 && decidedCapture && typeof decidedCapture.callId === 'string' && decidedCapture.callId) {
          decidedWaiterKeys.push(decidedCapture.callId)
        }
        if (typeof id === 'string' && pendingToolArgsCapture.has(id)) pendingToolArgsCapture.delete(id)
        // 删除复合键 toolArgs 记录（不置 tombstone，删除后可再写）
        if (decidedCapture) forgetToolArgs(decidedCapture.sessionId, decidedCapture.callId)
        // 拒绝/批准通道收口：裁决后令牌和 waiter（askedId + callId 两种键）立即失效
        if (typeof id === 'string') {
          // F1：只清掉属于这条审批的 waiter；同 callId 的其它审批的 waiter 不受影响。
          dropWaitersOwnedBy(rejectWaiters, id)
          dropWaitersOwnedBy(approveWaiters, id)
          // B2：waiter 按裸 callId/toolName 登记，pending 的复合键不是 waiter 键。
          // 仅当没有别的 pending 仍共享该键时才清池，否则会误删同 callId 的另一条审批。
          for (const wk of decidedWaiterKeys) {
            if (typeof wk !== 'string' || !wk) continue
            let shared = false
            for (const q of pendingApprovals.values()) {
              if (q.callId === wk || q.key === wk) { shared = true; break }
            }
            if (shared) continue
            rejectWaiters.delete(wk)
            approveWaiters.delete(wk)
          }
          try { rejectStore.revokeKey(id) } catch { /* ignore */ }
          try { approveStore.revokeKey(id) } catch { /* ignore */ }
        }
        return
      }
      // needs-input：DSH 没有专用提问事件，唯一信号是 tool/call + 工具名。
      // 官方 UI 同款分类（dsh-client-ui-chat/lib/client.js:10516）：ask_user_question /
      // request_user_input 是提问，exit_plan_mode 是计划审阅。旧版阻塞式提问也走 tool/call。
      if (event.type === 'tool/call') {
        // 批准按钮的参数来源：按 callId 记录下来（approval/asked 本身没有参数）。
        rememberToolArgs(event.data?.callId, event.data?.arguments, session?.id, 'direct', event.data?.name)
        const name = event.data?.name
        const isQuestion = name === 'ask_user_question' || name === 'request_user_input'
        const isPlan = name === 'exit_plan_mode'
        if (!isQuestion && !isPlan) return
        const sid = session?.id
        if (!sid) return
        const callId = event.data?.callId
        // callId 可能缺失（旧版提问）→ 用 toolName 兜底，避免同会话多个无 callId 提问被误去重（修审计 E）
        const key = dedupeKey('need', sid, callId || name)
        if (isDuplicate(key)) return
        let questions, detail
        try {
          const args = JSON.parse(event.data?.arguments || '{}')
          questions = args.questions || args.question
          detail = args.plan || args.detail
        } catch { /* args 不是 JSON：fail-open，用兜底文案 */ }
        // 计划审阅取 plan 的首个 # 标题行；普通提问取 questions[0].question。
        if (isPlan && typeof detail === 'string') {
          const heading = detail.split('\n').find(l => /^\s*#\s+/.test(l))
          questions = [{ question: (heading || detail).replace(/^\s*#+\s*/, '').slice(0, 140) }]
        }
        // 统一门控（同审批）：在场/静音时不弹 OS toast（应用内提问卡片照常显示）。
        if (!shouldDeliver(sid)) return
        const title = session?.header?.title || 'DSH'
        const formatted = formatNeedsInput(title, questions, name, isPlan)
        void deliverTyped(formatted, { onDelivered: () => markHighPriority(sid), sessionId: sid })
        return
      }

      if (event.type === 'assistant/message') {
        const text = extractText(event.data?.message)
        if (!text) return
        const turn = event.data?.turn
        const sid = session?.id
        if (!sid) return
        const prev = drafts.get(sid)
        // 同一轮多条 assistant/message 取最后一个有文本的（与官方折叠逻辑一致）
        if (!prev || prev.turn !== turn || text.length >= prev.text.length) {
          drafts.set(sid, { turn, text })
        }
        return
      }

      if (event.type === 'turn/end') {
        const reason = event.data?.reason
        const sid = session?.id
        if (!sid) return
        // 一轮回复结束 = 新的空闲起点（对齐 Claude idle_prompt：完成回复后才计时）
        if (idleEnabled && reason?.kind === 'completed') idleTracker.markActivity()
        const draft = drafts.get(sid)
        drafts.delete(sid) // 无论哪种 reason 都清草稿，避免串到下一轮
        const turn = event.data?.turn
        const kind = reason?.kind
        // 判定是否值得提醒：completed 正常弹；error/max-tokens/blocked/未知kind 必弹；
        // aborted 仅 hook 类（如账号登出）弹；interrupted/forked/user-abort 不弹。
        const isCompleted = kind === 'completed'
        const isProblem = kind === 'error' || kind === 'max-tokens' || kind === 'blocked'
          || (kind === 'aborted' && reason?.reason?.kind === 'hook')
          || !['completed', 'aborted', 'interrupted', 'forked'].includes(kind)
        if (!isCompleted && !isProblem) return
        const key = dedupeKey(isCompleted ? 'done' : 'problem', sid, turn)
        if (isDuplicate(key)) return
        // 统一门控（静音 > 焦点 > ALWAYS_NOTIFY）；在场/静音时不弹，其余 fail-open 照弹。
        if (!shouldDeliver(sid)) return
        // 同步冷却窗：完成通知若在同会话最近 5s 内有高优先级活动则跳过（审批/提问/错误赢）。
        // 注意：isDuplicate 的 key 已在上面消费——被焦点/静音/冷却抑制的事件不补发（行业惯例）。
        if (isCompleted) {
          if (shouldSkipAsCompletion('success', sid, Date.now(), highPriorityAt.get(sid), COOLDOWN_MS)) return
        }
        // 注意（修审计 B）：错误类不再标记高优先级——错误后重试成功应正常弹完成，
        // 否则用户只看到错误、永远看不到成功。冷却窗只服务于"审批/提问压完成"。
        const title = session?.header?.title || 'DSH'
        const draftText = draft?.text || '任务已完成'
        if (isCompleted) {
          // 完成通知：等后台排空再弹（DSH 版 held-back Stop），回调里重求值门控。
          deliverCompletionWhenIdle(sid, () => formatCompletion(title, draftText.slice(0, 200)))
        } else {
          // 错误类：高优先级，立即投递（不等待后台）
          const formatted = formatTurnProblem(reason, title, draft?.text)
          void deliverTyped(formatted, { sessionId: sid })
        }
      }
    } catch {
      // 通知逻辑绝不 throw 进 cordis fiber
    }
  })

  ctx.on('session/disposed', (session) => {
    bg.drop(session?.id) // 关掉这个会话的待投递，别的会话不受影响（审计 #2）
    highPriorityAt.delete(session?.id)
    drafts.delete(session?.id)
    // 死角审查 P3-1/P3-7：带未决审批删除会话时同步清 pending/waiter/令牌，
    // 否则条目滞留至重启、死 waiter 还会挡同 callId 复用后的正常认领。
    const sid = typeof session?.id === 'string' ? session.id : ''
    if (sid) {
      for (const [key, p] of [...pendingApprovals]) {
        if (!p || p.sessionId !== sid) continue
        pendingApprovals.delete(key)
        suppressedApprovals.delete(key)
        if (typeof p.askedId === 'string' && p.askedId) pendingToolArgsCapture.delete(p.askedId)
        cleanupApprovalWaitersFor(p.askedId, [p.callId, p.key])
        forgetToolArgs(sid, typeof p.callId === 'string' && p.callId ? p.callId : (typeof p.key === 'string' ? p.key : ''))
      }
    }
  })

  ctx.effect(() => () => {
    disposed = true
    applyDisposed = true
    dndWatcherFactory = null
    // B5：卸载时必须停掉常驻 DND 探针（幂等；失败也不影响卸载）
    try { if (dndWatcher) { dndWatcher.stop(); dndWatcher = null } } catch { /* ignore */ }
    bg.clear() // 让所有待触发的后台重试回调失效
    drafts.clear()
    seen.clear()
    pendingApprovals.clear()
    highPriorityAt.clear()
    suppressedApprovals.clear()
    rejectWaiters.clear()
    approveWaiters.clear()
    toolArgs.clear()
    toolArgsTombstones.clear()
    pendingToolArgsCapture.clear()
  })
}
