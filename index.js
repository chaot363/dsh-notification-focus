// origin: opencode-agent/hy4-flash-free | 2026-11-23T21:29:00+08:00 | Host 半身（当前：四类通知 + 焦点/静音 + 审批拒绝 + 持久化）

// DSH 桌面通知插件 Host：四类通知 + 空闲/审批按钮 + 焦点门控 + 持久化。
// 权威状态见仓库根 HANDOFF-20261124-status.md；API 在 0.2.2-rc.5 实测核实。

import { spawn as nodeSpawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, writeFileSync, unlinkSync, readFileSync, existsSync, watchFile, unwatchFile, readdirSync, statSync, mkdirSync, openSync, readSync, closeSync, lstatSync, renameSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
// 并行路线集成：全部默认关闭，未开时原有四类通知路径不变。
import { createStateStore, exportConfigSnapshot, parseImportedConfig, AUDIO_EXTENSIONS, DEFAULT_STATE, MUTED_WORKSPACES_MAX } from './state-store.js'
import { createApprovalFlow, createPendingRepeatController, newWaiter, pushWaiter, unclaimedWaiters, claimWaiter, takeWaiter, dropWaitersOwnedBy, removeWaiter, retireWaiter, reassignWaiters, dropPoisonedWaiters } from './approval-flow.js'
import { createDelivery } from './delivery.js'
import { registerRoutes } from './routes.js'
import { createHistoryStore } from './history-store.js'
import {
  isPauseButtonsEnabled, buildToastActions, formatActionXml,
  createTokenVerifier, actionFilePath, parseActionFile, validateAction, resolveActionTempDir,
} from './pause-actions.js'
import {
  buildFocusActionXml, createApprovalActionStore, validateRejectAction, validateApproveAction,
  buildDecisionActionXml, APPROVE_OP, APPROVE_TOKEN_TTL_MS, escapeXmlAttribute, setApprovalLocale,
} from './approval-actions.js'
import { LOCALES, SETTING_VALUES, resolveLocale, th } from './i18n.js'
import { createIdleTracker, DEFAULT_IDLE_THRESHOLD_MS } from './idle-prompt.js'
import { createDndWatcher, isDndGated, DND_UNKNOWN_STATE, getParentStartTimeUtcTicks, warmParentStartTimeUtcTicks } from './system-dnd.js'
import { parseInstallOutput, parseProtocolOutput, decideRepairs, describeSelfCheck, extractJson, shouldAttemptAumidInstall, shouldReprobePowerShell, shouldReprobeIdentity, shouldFallbackToOwnIdentity, shouldRetryProtocolInstall, PROTOCOL_REFUSED_BACKOFF_MS } from './selfcheck.js'

// 子进程一律走绝对路径：Windows 会先在子进程 cwd 里找可执行文件，裸名可能被
// cwd（如 %TEMP%）里的同名假 exe 劫持，进而以 Host 权限执行任意代码（C1-2 F2）。
const SYSTEM_ROOT = process.env.SystemRoot || 'C:\\Windows'
const POWERSHELL_EXE = join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const REG_EXE = join(SYSTEM_ROOT, 'System32', 'reg.exe')
const EXPLORER_EXE = join(SYSTEM_ROOT, 'explorer.exe')
import { evaluateHealth, buildDiagnosticReport, buildIssueUrl, ACTIONS, DISABLED_SETTINGS, isKnownSetting, isKnownGoodSetting, localizeProbeError, parseSuppressedSetting, dndUnknownForHealth, clauseSeparator } from './health.js'
import { decodeBytes } from './bytes-decode.js'
import { buildRegCommands, shouldAutoFix, shouldAutoFixGlobal, describeRegFix } from './regfix.js'
import { OWN_AUMID, HOST_AUMID_HINTS, pickIdentity, describeIdentity, parseResolveOutput, buildIdentityInput } from './identity.js'
import { resolveStateDir, resolveChannel, createWebEventQueue } from './channel.js'
import * as defaultLinuxNotify from './linux-notify.js'
import * as defaultMacosNotify from './macos-notify.js'
import { MACOS_SYSTEM_SOUNDS, mapSoundToMacosName } from './macos-notify.js'
import {
  WEBHOOK_TEMPLATES, WEBHOOK_TRIGGERS,
  validateWebhookUrl, validateWebhookSecret, redactWebhookUrl, shouldSendWebhook,
  sendWebhookNotification, createWebhookSender, createWebhookTelemetry,
} from './webhook.js'
import { validateWebhookCustomHeaders, validateWebhookCustomTemplate, validateWebhookKinds, validateWebhookTargets, migrateLegacyWebhookToTargets, WEBHOOK_PAYLOAD_FORMATS, WEBHOOK_QUIET_POLICIES } from './webhook-contract.js'
import { createDigestBuffer, DIGEST_MIN_WINDOW_SEC, DIGEST_MAX_WINDOW_SEC } from './digest-buffer.js'

// 0.7.2 模块化拆分：纯门控/文本/toast 模板分别独立成零依赖模块；此处重导出保持既有导出面 100% 不变。
import {
  ERROR_COOLDOWN_MS, FOCUS_FRESH_MS, monotonicNow,
  shouldNotify, dedupeKey, isQuietNow, isSnoozed, priorityOf, isFocusSuppressed, isTypeAllowed,
  shouldSkipAsCompletion, shouldSuppressRepeatedError, errorSignature,
  focusFreshByMono, isFocusFresh, shouldNotifyNow, makeApprovalAnswerer,
  normalizeWorkspacePath, isWorkspaceMuted, WORKSPACE_RULE_VALUES, resolveWorkspaceRule,
} from './gating-policy.js'
export { shouldSkipAsCompletion, shouldSuppressRepeatedError, errorSignature }
import {
  sliceCodePoints, sliceUtf16Safe, extractText, xmlSafe, sanitizeForToast,
  redactSecrets, SECRET_FLAG_RE, SECRET_BEARER_RE, SECRET_PREFIX_RE,
  clampSoundVolume, formatTurnDuration, formatToolDigest, buildCompletionMeta, isSubagent,
} from './toast-text.js'
import { TOAST_SCRIPT, TOAST_SCRIPT_BASIC, TOAST_SUPPRESSED_EXIT, isSuppressedDelivery } from './toast-script.js'
export { TOAST_SUPPRESSED_EXIT, isSuppressedDelivery }

// 子进程 spawn 包装：默认走 node:child_process；测试可用 hooks.spawn 捕获/替换（生产恒为 null）。
let spawnOverride = null
function spawn(...args) {
  return spawnOverride ? spawnOverride(...args) : nodeSpawn(...args)
}

// 诊断开关（默认关）：排障时设 DSH_NOTIFICATION_DIAG=1 重启即可开。
const DIAGNOSTICS = process.env.DSH_NOTIFICATION_DIAG === '1'
const DIAG_LOG = join(resolveActionTempDir(), 'dsh-notification-host-diag.log')

// 试听（设置页改提示音时立刻响一次）：独立路由 + 独立播放脚本，不经过 toast，
// 所以不会往通知中心留卡片。播放脚本用 PS 5.1 的 WinRT，和 toast 的 audio src 同源。
const PREVIEW_PATH = '/api/dsh-notify/preview'
const PREVIEW_SCRIPT = fileURLToPath(new URL('./preview-sound.ps1', import.meta.url))
// 本插件目录：toast 子进程的 cwd 不再用 %TEMP%（见 runToastScript）。
const PLUGIN_DIR = fileURLToPath(new URL('.', import.meta.url))
// 静态 toast 脚本（纯 ASCII 无 BOM）：每条通知不必再把脚本写到 %TEMP%。
// 文件缺失时 runToastScript fail-open 回退内联 TOAST_SCRIPT。
const SEND_TOAST_SCRIPT = fileURLToPath(new URL('./send-toast.ps1', import.meta.url))
const DISMISS_TOAST_SCRIPT = fileURLToPath(new URL('./dismiss-toast.ps1', import.meta.url))
// 连按方向键翻下拉时合并成一次，避免多个播放进程叠在一起。
const PREVIEW_MIN_GAP_MS = 250
let lastPreviewAt = 0

// 缺口 6：语音播报 + 本地音频旁路播放（都不是 toast 的 audio src，见调研结论）。
const SPEAK_SCRIPT = fileURLToPath(new URL('./speak.ps1', import.meta.url))
const PLAY_FILE_SCRIPT = fileURLToPath(new URL('./play-file.ps1', import.meta.url))
const PICK_AUDIO_SCRIPT = fileURLToPath(new URL('./pick-audio.ps1', import.meta.url))
const PICK_AUDIO_PATH = '/api/dsh-notify/pick-audio'
// B5 系统免打扰：常驻探针脚本（WNF 优先、QuietHours COM 兜底，只读）。
const DND_SCRIPT = fileURLToPath(new URL('./dnd-state.ps1', import.meta.url))
// 缺口 3/4：跳转具体会话 + 通知历史。
const HISTORY_PATH = '/api/dsh-notify/history'
const HISTORY_DELETE_PATH = '/api/dsh-notify/history/delete'
const HISTORY_EXPORT_PATH = '/api/dsh-notify/history/export'
const HISTORY_INSIGHTS_PATH = '/api/dsh-notify/history/insights'
function historyQueryParams(req) {
  const out = {}
  const read = (name) => {
    try {
      if (req && req.query && req.query[name] !== undefined && req.query[name] !== null) {
        const v = req.query[name]
        return Array.isArray(v) ? String(v[0] ?? '') : String(v)
      }
    } catch { /* ignore */ }
    try {
      const url = typeof req?.url === 'string' ? req.url : (typeof req?.originalUrl === 'string' ? req.originalUrl : '')
      const i = url.indexOf('?')
      if (i < 0) return ''
      return new URLSearchParams(url.slice(i + 1)).get(name) ?? ''
    } catch { return '' }
  }
  const rawLimit = read('limit')
  if (/^\d+$/.test(rawLimit)) {
    const n = Number(rawLimit)
    if (Number.isSafeInteger(n) && n > 0) out.limit = n
  }
  const rawBefore = read('before')
  if (rawBefore !== '' && rawBefore.trim() !== '') {
    const n = Number(rawBefore)
    if (Number.isFinite(n)) out.before = n
  }
  for (const key of ['kind', 'sessionId', 'webhookResult', 'q']) {
    const v = read(key)
    if (v !== '') out[key] = v
  }
  return out
}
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
const WEB_EVENTS_PATH = '/api/dsh-notify/web-events'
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
const DELIVERY_LOG = join(resolveActionTempDir(), 'dsh-notification-delivery.log')
// Tier-1 审计行：每条通知一行流水（投递/被拦原因），回答"刚才为什么没弹"。
// 只记种类/会话 id/结果结论，不记通知正文（与 delivery 日志同口径）。
const AUDIT_LOG = join(resolveActionTempDir(), 'dsh-notification-audit.log')

// 设置页渲染异常上报：始终注册（带 gateRequest 围栏），便于只读日志定位白屏。
const RENDER_ERROR_PATH = '/api/dsh-notify/render-error'
const RENDER_ERROR_LOG = join(resolveActionTempDir(), 'dsh-notification-render-error.log')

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
  rotateLogIfLarge(AUDIT_LOG)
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

// 点击回跳（issue #4 用户拍板 2026-12-23：新用户默认开启）：toast 点击→dsh:// 协议。
// DSH_NOTIFICATION_CLICK=0 可显式关闭（测试/排障）；=1 或未设置即开启。
// 已持久化的旧配置若显式保存过 false，设置加载时仍会把它恢复为 false（尊重用户选择）。
let CLICK_ENABLED = process.env.DSH_NOTIFICATION_CLICK !== '0'

// toast 暂停按钮（默认关）：dshnotify:// → handler → 文件动作通道。
let PAUSE_BUTTONS = isPauseButtonsEnabled(process.env)
// 审批操作按钮（默认关，设置页可开）：拒绝=一次性令牌在原 waterfall 内返回 rejected；
// 去 DSH 确认=仅 dsh://open 聚焦窗口。绝不产生 allowed-once。
let APPROVAL_BUTTONS = process.env.DSH_NOTIFICATION_APPROVAL_BUTTONS === '1'
// 🔴 高级选项：通知内"批准一次"默认关闭。默认只有导航/拒绝按钮，绝不产生授权按钮。
// 用户必须在设置页单独打开这个开关才会签发批准令牌（并在界面看到风险须知）。
let APPROVE_ENABLED = process.env.DSH_NOTIFICATION_APPROVE === '1'

// 多语言（i18n P1）：LANGUAGE_SETTING 是设置页手动语言（auto|六语），随设置落盘；
// effectiveLanguage 是运行时生效语言，只由 client 经 config POST 的 languageEffective
// 上报（经 resolveLocale(raw, null) 映射命中 LOCALES 才接受，不落盘），缺报/非法回退 'zh' 保旧行为。
let LANGUAGE_SETTING = 'auto'
let effectiveLanguage = 'zh'

// 离席 Webhook（0.7.1）：默认全关；URL 常含第三方密钥，绝不进日志/导出/诊断摘要。
let WEBHOOK_ENABLED = false
let WEBHOOK_URL = ''
let WEBHOOK_SECRET = ''
let WEBHOOK_TEMPLATE = 'generic'
let WEBHOOK_TRIGGER = 'away'
// 0.7.4 Webhook 富卡片 / 事件类型过滤 / 静音时段策略（非敏感偏好，默认值与 state-store.js 对齐）。
let WEBHOOK_KINDS = DEFAULT_STATE.webhookKinds.slice()
let WEBHOOK_PAYLOAD_FORMAT = DEFAULT_STATE.webhookPayloadFormat
let WEBHOOK_QUIET_POLICY = DEFAULT_STATE.webhookQuietPolicy
// 扩展 Webhook v2（0.7.3+）：自定义请求头与自定义 JSON 载荷模板属敏感配置，绝不进日志/导出/状态原文。
let WEBHOOK_CUSTOM_HEADERS = {}
let WEBHOOK_CUSTOM_TEMPLATE = ''
let WEBHOOK_TARGETS = []
let DIGEST_WINDOW_SEC = DEFAULT_STATE.digestWindowSec
let AUTO_DISMISS_TOASTS = DEFAULT_STATE.autoDismissToasts
let TAB_TITLE_BADGE = DEFAULT_STATE.tabTitleBadge
let WORKSPACE_RULES = {}
let digestBuffer = null
let dismissToastHook = null
const focusDismissTimers = new Map()
let webhookTelemetry = null
// DSH 0.4.0 子代理出错提醒（默认关）：只报 error/max-tokens/blocked，正常完成与普通中止不报。
let NOTIFY_SUBAGENT_ERRORS = false
// 每次 apply 重建 sender；dispose() 会永久标记 disposed，复用旧实例会导致后续 apply 的 Webhook 全部 dropped。
let webhookSender = createWebhookSender({ maxConcurrent: 2, maxQueue: 8 })
// 测试注入：webhookFetch 替换 fetch（零真实网络）；allowLoopbackWebhook 仅测试/本地调试允许回环 HTTP。
let webhookFetchOverride = null
let webhookAllowLoopbackOverride = false

// 语音播报语速（0.5..2.0，默认 1.0，两位小数）：与 state-store.js 同口径。
let TTS_RATE = 1.0
function normalizeTtsRateInput(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.round(Math.max(0.5, Math.min(2.0, value)) * 100) / 100
}
function windowsTtsRateArg(rate) {
  const r = normalizeTtsRateInput(rate)
  const v = r === null ? 1.0 : r
  const mapped = v < 1 ? Math.round((v - 1) * 10) : Math.round((v - 1) * 5)
  return Math.max(-10, Math.min(10, mapped))
}

// 跨平台能力快照缓存（短 TTL + 频道变更失效；/status 永不无限阻塞）。
const CAPABILITIES_CACHE_TTL_MS = 60 * 1000
let capabilitiesCache = { key: '', at: 0, value: null, inflight: null, inflightKey: '' }
const MACOS_FRONTMOST_FRESH_MS = 5000
const MACOS_FRONTMOST_RETRY_MS = 1500
let macosFrontmostState = { isDshFront: null, at: 0 }
let macosFrontmostInflight = null
let macosFrontmostLastAttempt = 0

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
const IDLE_DIAG_FILE = join(resolveActionTempDir(), 'dsh-notification-idle-diag.log')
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
let QUIET_DAYS = []
let REPEAT_PENDING_SEC = 0
let ESCALATE_PENDING_TO_WEBHOOK = false
let MUTED_WORKSPACES = []
let pendingRepeatCtrl = null
const sessionWorkspaces = new Map() // sid -> workspacePath
let activeCtx = null

function normalizeMutedWorkspacesList(value, platform = runtimePlatform) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const out = []
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed || trimmed.length > 260 || /[\u0000-\u001f\u007f]/.test(trimmed)) continue
    let norm = trimmed.replace(/\\/g, '/')
    while (norm.length > 1 && norm.endsWith('/')) {
      if (/^[A-Za-z]:\/$/.test(norm)) break
      norm = norm.slice(0, -1)
    }
    if (!norm || norm.length > 260) continue
    const key = platform === 'win32' ? norm.toLowerCase() : norm
    if (seen.has(key)) continue
    seen.add(key)
    out.push(norm)
    if (out.length >= MUTED_WORKSPACES_MAX) break
  }
  return out
}

function normalizeQuietDaysList(value) {
  if (!Array.isArray(value)) return []
  const set = new Set()
  for (const d of value) {
    if (typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6) set.add(d)
  }
  return [...set].sort((a, b) => a - b)
}

function normalizeRepeatPendingSecValue(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value >= 1 ? Math.max(30, Math.min(1800, Math.round(value))) : 0
}

function extractWorkspaceFromSession(session) {
  if (!session || typeof session !== 'object') return ''
  const raw = session.cwd || session.workspacePath || session.workspace || session.projectPath
    || session.header?.cwd || session.header?.workspacePath || session.header?.workspace || session.header?.projectPath || ''
  return typeof raw === 'string' ? raw.trim() : ''
}

function rememberSessionWorkspace(session) {
  const sid = typeof session?.id === 'string' ? session.id : ''
  if (!sid) return
  const ws = extractWorkspaceFromSession(session)
  if (!ws) return
  sessionWorkspaces.delete(sid)
  sessionWorkspaces.set(sid, ws)
  capLedger(sessionWorkspaces, 1024)
}

function resolveSessionWorkspace(sid) {
  if (typeof sid !== 'string' || !sid) return ''
  const cached = sessionWorkspaces.get(sid)
  if (cached) return cached
  const sessions = activeCtx?.sessions
  if (!sessions) return ''
  try {
    let s = null
    if (typeof sessions.get === 'function') s = sessions.get(sid)
    else if (Array.isArray(sessions)) s = sessions.find((item) => item && item.id === sid)
    else if (typeof sessions === 'object' && Object.prototype.hasOwnProperty.call(sessions, sid)) s = sessions[sid]
    return extractWorkspaceFromSession(s)
  } catch {
    return ''
  }
}

function isWorkspaceMutedForSession(sid) {
  if (typeof sid !== 'string' || !sid || MUTED_WORKSPACES.length === 0) return false
  const ws = resolveSessionWorkspace(sid)
  return Boolean(ws && isWorkspaceMuted(ws, MUTED_WORKSPACES, runtimePlatform))
}

function isSessionOrWorkspaceMuted(sid) {
  if (typeof sid !== 'string' || !sid) return false
  return MUTED_SESSIONS.includes(sid) || isWorkspaceMutedForSession(sid)
}

function normalizeDigestWindowSec(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value <= 0) return 0
  return Math.max(DIGEST_MIN_WINDOW_SEC, Math.min(DIGEST_MAX_WINDOW_SEC, Math.round(value)))
}

function normalizeWorkspaceRulesMap(value, platform = runtimePlatform) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const out = {}
  let count = 0
  for (const [rawKey, rawRule] of Object.entries(value)) {
    if (count >= 50) break
    if (typeof rawKey !== 'string' || typeof rawRule !== 'string') continue
    if (!WORKSPACE_RULE_VALUES.includes(rawRule)) continue
    const trimmed = rawKey.trim()
    if (!trimmed || trimmed.length > 260 || /[\u0000-\u001f\u007f]/.test(trimmed)) continue
    const norm = normalizeWorkspacePath(trimmed, platform)
    if (!norm || norm.length > 260) continue
    if (!Object.prototype.hasOwnProperty.call(out, norm)) count++
    out[norm] = rawRule
  }
  return out
}

function effectiveWebhookTargets() {
  if (Array.isArray(WEBHOOK_TARGETS) && WEBHOOK_TARGETS.length > 0) return WEBHOOK_TARGETS
  if (WEBHOOK_ENABLED || (typeof WEBHOOK_URL === 'string' && WEBHOOK_URL.trim() !== '')) {
    return migrateLegacyWebhookToTargets({
      webhookEnabled: WEBHOOK_ENABLED, webhookUrl: WEBHOOK_URL, webhookSecret: WEBHOOK_SECRET,
      webhookTemplate: WEBHOOK_TEMPLATE, webhookTrigger: WEBHOOK_TRIGGER, webhookKinds: WEBHOOK_KINDS,
      webhookPayloadFormat: WEBHOOK_PAYLOAD_FORMAT, webhookQuietPolicy: WEBHOOK_QUIET_POLICY,
      webhookCustomHeaders: WEBHOOK_CUSTOM_HEADERS, webhookCustomTemplate: WEBHOOK_CUSTOM_TEMPLATE,
    }, { allowLoopbackHttp: webhookAllowLoopbackOverride })
  }
  return []
}

function resolveWorkspaceRuleForSession(sid) {
  if (typeof sid !== 'string' || !sid) return null
  const ws = resolveSessionWorkspace(sid)
  if (!ws) return null
  return resolveWorkspaceRule(ws, WORKSPACE_RULES, MUTED_WORKSPACES, runtimePlatform)
}

function formatDigestNotification(summary) {
  const s = summary && typeof summary === 'object' ? summary : {}
  const count = Number.isFinite(s.count) ? s.count : 0
  const byKind = s.byKind && typeof s.byKind === 'object' ? s.byKind : {}
  const counts = th(effectiveLanguage, 'host.digest.bodyCounts', {
    success: Number(byKind.success || 0),
    error: Number(byKind.error || 0),
    idle: Number(byKind.idle || 0),
  })
  const titles = Array.isArray(s.sessionTitles) ? s.sessionTitles.filter(Boolean).slice(0, 3) : []
  const body = titles.length > 0
    ? th(effectiveLanguage, 'host.digest.bodyWithSessions', { counts, sessions: titles.join(', ') })
    : counts
  return {
    kind: 'digest',
    title: th(effectiveLanguage, 'host.digest.title', { count }),
    subtitle: th(effectiveLanguage, 'host.digest.subtitle'),
    body,
    webhookBody: counts,
  }
}

function createHostDigestBuffer(hooks) {
  const opts = {
    getWindowSec: () => DIGEST_WINDOW_SEC,
    onFlushSingle: (item) => {
      if (item && item.formatted) void deliveryApi.deliverTyped(item.formatted, { ...(item.opts || {}), _fromDigest: true })
    },
    onFlushDigest: (summary) => {
      const formatted = formatDigestNotification(summary)
      void deliveryApi.deliverTyped(formatted, { _fromDigest: true, skipTypeFilter: true, skipDigest: true })
    },
  }
  if (hooks && typeof hooks.digestSetTimeout === 'function') opts.setTimeoutFn = hooks.digestSetTimeout
  if (hooks && typeof hooks.digestClearTimeout === 'function') opts.clearTimeoutFn = hooks.digestClearTimeout
  return createDigestBuffer(opts)
}

function dismissToastByTagGroup({ tag = '', group = TOAST_GROUP_DEFAULT, allForGroup = false } = {}) {
  if (!AUTO_DISMISS_TOASTS) return false
  if (typeof dismissToastHook === 'function') {
    try { dismissToastHook({ tag, group, allForGroup, platform: runtimePlatform }) } catch { /* fail-open */ }
    return true
  }
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return false
  if (runtimePlatform === 'win32') {
    if (!existsSync(DISMISS_TOAST_SCRIPT)) return false
    try {
      const aumid = (identity && identity.aumid) || OWN_AUMID
      const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', DISMISS_TOAST_SCRIPT, '-Aumid', aumid, '-Group', group || TOAST_GROUP_DEFAULT]
      if (allForGroup) args.push('-AllForGroup')
      else if (tag) args.push('-Tag', tag)
      else return false
      const child = spawn(POWERSHELL_EXE, args, { stdio: 'ignore', windowsHide: true, env: psEnv() })
      const timer = setTimeout(() => { try { child.kill() } catch { /* ignore */ } }, 3000)
      if (timer && typeof timer.unref === 'function') timer.unref()
      child.on('exit', () => clearTimeout(timer))
      child.on('error', () => clearTimeout(timer))
      if (typeof child.unref === 'function') child.unref()
      return true
    } catch { return false }
  }
  if (runtimePlatform === 'linux') {
    try {
      const mod = linuxNotifyHook || defaultLinuxNotify
      if (mod && typeof mod.closeLinuxNotification === 'function') {
        void mod.closeLinuxNotification({ tag, group, env: process.env })
        return true
      }
    } catch { /* fail-open */ }
    return false
  }
  return false
}

function dismissToastForApproval(key, pending) {
  const { tag, group } = buildToastTagAndGroup('approval', pending?.sessionId, key)
  return dismissToastByTagGroup({ tag, group })
}

function dismissToastForSessionOrApproval({ kind = 'success', sessionId, approvalKey, allForGroup = false } = {}) {
  const { tag, group } = buildToastTagAndGroup(kind, sessionId, approvalKey)
  return dismissToastByTagGroup({ tag, group, allForGroup })
}

function clearFocusDismissTimers() {
  for (const t of focusDismissTimers.values()) { try { clearTimeout(t) } catch { /* ignore */ } }
  focusDismissTimers.clear()
}

function scheduleFocusDismiss(sessionId) {
  if (!AUTO_DISMISS_TOASTS || typeof sessionId !== 'string' || !sessionId) return
  const prev = focusDismissTimers.get(sessionId)
  if (prev) clearTimeout(prev)
  const timer = setTimeout(() => {
    focusDismissTimers.delete(sessionId)
    if (applyDisposed || !AUTO_DISMISS_TOASTS) return
    dismissToastForSessionOrApproval({ kind: 'success', sessionId })
  }, 250)
  if (timer && typeof timer.unref === 'function') timer.unref()
  focusDismissTimers.set(sessionId, timer)
}

function recordApprovalResponseMs(payload) {
  if (!HISTORY_ENABLED || !payload || typeof payload !== 'object') return
  try { void historyStore.updateResponseMs(payload).catch(() => { /* fail-open */ }) } catch { /* fail-open */ }
}

function cancelPendingRepeat(key) { pendingRepeatCtrl?.cancelPendingRepeat(key) }
function cancelPendingRepeatsForSession(sid) { pendingRepeatCtrl?.cancelPendingRepeatsForSession(sid) }
function cancelNeedsInputRepeat(sid, callId) { pendingRepeatCtrl?.cancelNeedsInputRepeat(sid, callId) }
function clearAllPendingRepeats() { pendingRepeatCtrl?.clearAllPendingRepeats() }
function schedulePendingRepeat(opts) { pendingRepeatCtrl?.schedulePendingRepeat(opts) }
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

// 最短完成时长过滤（0.7.1，秒；0 = 关闭）：完成通知耗时低于该值时静默跳过。
// 可选 env DSH_NOTIFICATION_MIN_DURATION_SEC（0..3600 整数）作为初始值；
// 仅影响完成通知，错误/审批/提问/空闲/测试通知永不受影响。
function parseMinDurationEnv() {
  const raw = process.env.DSH_NOTIFICATION_MIN_DURATION_SEC
  if (typeof raw !== 'string') return 0
  const trimmed = raw.trim()
  if (!/^\d{1,4}(?:\.\d+)?$/.test(trimmed)) return 0
  const n = Number(trimmed)
  return Number.isFinite(n) && n >= 0 && n <= 3600 ? Math.round(n) : 0
}
let MIN_DURATION_SEC = 0
MIN_DURATION_SEC = parseMinDurationEnv()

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
// 记账 Map 的 TTL/容量上限（Host 加固）：高优先级时间戳只在 5s 冷却窗内有用，
// 但 Map 本身会随会话数无限增长。剪枝在写入时惰性执行，不起定时器。
const HIGH_PRIORITY_TTL_MS = 5 * 60 * 1000
const HIGH_PRIORITY_CAP = 1024
// 重复出错冷却（2026-12-15 实证：单会话失败循环时错误通知可达每秒数条）：
// 按“会话 + 报错签名”去重——同一报错 60 秒内只放行第一条，不同报错互不影响、照常弹；
// 只管 error 类，其余类型节奏不变。
const lastErrorBySig = new Map() // sid -> Map<signature, 最近一次该签名出错通知尝试的时间戳(ms)>
// 同会话出错治理（per-sid 风暴上限 + 速率保险丝）：按签名冷却拦不住正文带递增短数字的变体，
// 与签名无关地按会话计尝试/放行时间戳兜底。sid -> { attempts:number[], delivered:number[], stormUntil:number }(ms)。
// 只管 error 类；success 等其它类型不触碰此状态、也不做限流（2026-12-16 用户拍板撤销 success 保险丝）。
// 成功通知不触碰 error 治理状态（报错→正常→再报错的尝试仍累计）。
const errorGovernorBySid = new Map()
const ERROR_GOVERNOR_CAP = 1024
const ERROR_STORM_WINDOW_MS = 60 * 1000
const ERROR_STORM_ATTEMPTS = 4
const ERROR_RATE_WINDOW_MS = 5 * 1000
const ERROR_RATE_MAX = 2
// 账本容量护栏：超限删最旧键（Map 迭代序即插入序），与 seen 的 MAX_SEEN 同口径。
function capLedger(map, cap = ERROR_GOVERNOR_CAP) {
  while (map.size > cap) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}
// 通用惰性剪枝（Host 加固）：先按 TTL 删过期，再按容量上限删最旧。
// 只在这些 Map 被写入时调用，不引入定时器（Host 不该为记账多跑任务）。
// getAt 默认取数字值或 value.at；未来时间戳（时钟回拨）视为过期，避免负差恒小于 TTL 永不过期。
function pruneLedger(map, { now = Date.now(), maxAgeMs = Infinity, cap = Infinity, getAt = (v) => (typeof v === 'number' ? v : v && v.at) } = {}) {
  if (!(map instanceof Map) || map.size === 0) return
  if (Number.isFinite(maxAgeMs)) {
    for (const [k, v] of [...map]) {
      const at = Number(getAt(v))
      if (!Number.isFinite(at) || at > now || now - at >= maxAgeMs) map.delete(k)
    }
  }
  while (map.size > cap) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}
// 被焦点门控抑制的审批：挂起，等用户离开(away=true)时补发——修审计"漏报"bug。
// 静音(quiet/snooze)抑制的不入队（用户显式静音不该被绕过）。key -> {formatted, sid, at}
const suppressedApprovals = new Map()
const SUPPRESSED_APPROVAL_TTL_MS = 30 * 60 * 1000
const SUPPRESSED_APPROVAL_CAP = 256
function diag(line) {
  if (!DIAGNOSTICS) return
  try { appendFileSync(DIAG_LOG, `[${new Date().toISOString()}] ${line}\n`, 'utf8') } catch { /* ignore */ }
}

// 动作通道的诊断**常开**（不受 DIAGNOSTICS 控制）：这是唯一一条"用户点了按钮却什么都不发生"
// 的路径，2026-11-26 首次真人点击拒绝时它静默失败，事后无法定位。只在处理动作文件时写一行，
// 频率等于用户点按钮的次数，不会刷日志。
const ACTION_DIAG_LOG = join(resolveActionTempDir(), 'dsh-notification-action-diag.log')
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
  // issue #4：点击回跳默认值与最近一次点击摘要（只读，便于回归测试）。
  get CLICK_ENABLED() { return CLICK_ENABLED },
  get lastClickAction() { return lastClickAction ? { ...lastClickAction } : null },
  get monotonicNow() { return monotonicNow },
  xmlSafe, createGenerationGate,
  dedupeKey, isQuietNow, isSnoozed, priorityOf, shouldNotifyNow, shouldSkipAsCompletion, shouldSuppressRepeatedError, errorSignature,
  isTypeAllowed, audioFor, isFocusSuppressed, isFocusFresh, focusFreshByMono,
  get FOCUS_FRESH_MS() { return FOCUS_FRESH_MS },
  SOUND_CHOICES, DEFAULT_AUDIO_MAP,
  dismissInAppApproval, // 仅测试：验证卡片卸载只依赖网关那一个形状
  psEnv, // 仅测试：验证子进程环境里不会带外部编译器的库路径
  readJsonBody, // 仅测试：POST 路由共用的请求体读取器（按字节计、超限 413）
  createLimiter, // 仅测试：有界并发队列（toast 投递上限 4）
  get TOAST_SCRIPT() { return TOAST_SCRIPT }, // getter：TOAST_SCRIPT 在本对象之后才初始化
  get TOAST_SCRIPT_BASIC() { return TOAST_SCRIPT_BASIC }, // 兜底脚本（不含 C# 编译段）
  trimChunkTail, appendIidToActionUrl, appendIidToActionsXml,
  buildToastTagAndGroup, clampSoundVolume,
  formatTurnDuration, formatToolDigest, buildCompletionMeta, recordTurnTool,
  isValidCustomAudioPath,
  get turnStats() { return turnStats },
  get SOUND_VOLUME() { return SOUND_VOLUME },
  get currentActionInstanceId() { return currentActionInstanceId },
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
  resolveTtsVoice, pickVoiceForLocale, ttsCulturePrefixForLocale, normalizeInstalledVoices, listInstalledVoicesWithCulture,
  isUsableProbeState, summarizeVoiceListResult,
  resetProbeStateForTest() { selfState = null; selfCheckAt = 0 },
  waitForStartupForTest() { return startupReady },
  resetVoiceCacheForTest() {
    cachedVoiceCultures = null
    cachedVoiceCulturesAt = 0
    cachedVoiceListError = null
    lastVoiceListError = null
    voiceCultureInflight = null
  },
  get pendingApprovals() { return pendingApprovals },
  get suppressedApprovals() { return suppressedApprovals },
  get sessionApprovalPolicy() { return sessionApprovalPolicy },
  effectiveLinuxEnv,
  effectiveMacosEnv,
  resolveDisplayReason,
  get DIAG_LOG() { return DIAG_LOG },
  get DELIVERY_LOG() { return DELIVERY_LOG },
  get AUDIT_LOG() { return AUDIT_LOG },
  get RENDER_ERROR_LOG() { return RENDER_ERROR_LOG },
  get ACTION_DIAG_LOG() { return ACTION_DIAG_LOG },
  get IDLE_DIAG_FILE() { return IDLE_DIAG_FILE },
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
// F4 启动期字段级合并：记录启动加载完成前用户改过的顶层设置字段。
// 加载回调 generation>0（或脏字段非空）时只跳过脏字段、其余取磁盘归一值，
// 不再整份放弃磁盘值。粒度为顶层字段（sounds/quiet 整体级）：同字段子键
// 在加载窗口内的先后以内存现值为准，本批不做子键级合并。
const dirtySettingFields = new Set()
// F12(a)：磁盘设置应用中途失败的进程级标记（原因只记首次，防刷屏）；
// payload 以 settingsApplyFailed:true 合同字段暴露，与 loadFailure 并存。
let settingsApplyFailed = false
let settingsApplyFailureReason = ''
function noteSettingsApplyFailure(where, e) {
  if (settingsApplyFailed) return
  settingsApplyFailed = true
  settingsApplyFailureReason = String((e && e.message) || e || 'unknown').slice(0, 200)
  try { actionDiag('settings apply failed (' + where + '): ' + settingsApplyFailureReason) } catch { /* ignore */ }
}
// config POST 按 body 字段记脏字段（映射见任务 F4）：typesDelta→types+typesMode；
// types→types；typesMode→typesMode；sounds 子键任一→sounds；quietStart/quietEnd/quiet→quiet；
// mutedAdd/mutedRemove/mutedSessions→mutedSessions；languageEffective 不记录；其余同名顶层字段同名记录。
// snoozeUntil 由 /snooze 与 /quiet handler 单独记录（config body 不含该写入路径）。
function markDirtyFieldsFromConfigBody(body) {
  if (!body || typeof body !== 'object') return
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k)
  if (has('typesDelta')) { dirtySettingFields.add('types'); dirtySettingFields.add('typesMode') }
  if (has('types')) dirtySettingFields.add('types')
  if (has('typesMode')) dirtySettingFields.add('typesMode')
  if (has('sounds')) dirtySettingFields.add('sounds')
  if (has('quietStart') || has('quietEnd') || has('quiet')) dirtySettingFields.add('quiet')
  if (has('quietDays')) dirtySettingFields.add('quietDays')
  if (has('mutedSessions') || has('mutedAdd') || has('mutedRemove')) dirtySettingFields.add('mutedSessions')
  if (has('mutedWorkspaces')) dirtySettingFields.add('mutedWorkspaces')
  if (has('webhookCustomHeadersPatch')) dirtySettingFields.add('webhookCustomHeaders')
  if (has('webhookTargetsPatch')) {
    for (const wk of ['webhookTargets', 'webhookEnabled', 'webhookUrl', 'webhookSecret', 'webhookTemplate', 'webhookTrigger', 'webhookKinds', 'webhookPayloadFormat', 'webhookQuietPolicy', 'webhookCustomHeaders', 'webhookCustomTemplate']) {
      dirtySettingFields.add(wk)
    }
  }
  for (const k of ['enabled', 'idleEnabled', 'idleMs', 'approvalGraceMs', 'minDurationSec', 'alwaysNotify', 'clickEnabled', 'pauseButtons', 'approvalButtons', 'approveEnabled', 'ttsEnabled', 'ttsVoice', 'ttsRate', 'language', 'customSounds', 'soundVolume', 'historyEnabled', 'respectSystemDnd', 'webhookEnabled', 'webhookUrl', 'webhookSecret', 'webhookTemplate', 'webhookTrigger', 'webhookKinds', 'webhookPayloadFormat', 'webhookQuietPolicy', 'webhookCustomHeaders', 'webhookCustomTemplate', 'webhookTargets', 'digestWindowSec', 'autoDismissToasts', 'tabTitleBadge', 'workspaceRules', 'notifySubagentErrors', 'repeatPendingSec', 'escalatePendingToWebhook']) {
    if (has(k)) dirtySettingFields.add(k)
  }
}
// 启动期竞态修复：磁盘快照读完之前不写盘，否则会把 env 基线整份覆盖掉，
// 导致用户之前持久化的 quiet/sounds 等字段丢失（复查 P1）。
let settingsReady = Promise.resolve()
// opts.reserved === true：调用方（config POST 的 F15 TOCTOU 预约）已在首个 await 前同步自增过
// settingsGeneration，这里只落盘、不再二次 bump（版本号每次成功写入只前进 1）。
const persistSettings = (opts = {}) => {
  // 🔴 竞态修复：generation 必须同步自增，否则启动期 load().then 会先跑（generation 仍为 0），
  // 用磁盘旧值覆盖用户刚改的设置，随后又把被覆盖的值写回盘。
  if (!(opts && opts.reserved === true)) settingsGeneration++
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
        minDurationSec: MIN_DURATION_SEC,
        alwaysNotify: ALWAYS_NOTIFY,
        clickEnabled: CLICK_ENABLED,
        pauseButtons: PAUSE_BUTTONS,
        approvalButtons: APPROVAL_BUTTONS,
        approveEnabled: APPROVE_ENABLED,
        ttsEnabled: TTS_ENABLED,
        ttsVoice: TTS_VOICE,
        ttsRate: TTS_RATE,
        customSounds: { ...CUSTOM_SOUNDS },
        soundVolume: SOUND_VOLUME,
        historyEnabled: HISTORY_ENABLED,
        mutedSessions: MUTED_SESSIONS.slice(),
        respectSystemDnd: RESPECT_SYSTEM_DND,
        webhookEnabled: WEBHOOK_ENABLED,
        webhookUrl: WEBHOOK_URL,
        webhookSecret: WEBHOOK_SECRET,
        webhookTemplate: WEBHOOK_TEMPLATE,
        webhookTrigger: WEBHOOK_TRIGGER,
        webhookKinds: WEBHOOK_KINDS.slice(),
        webhookPayloadFormat: WEBHOOK_PAYLOAD_FORMAT,
        webhookQuietPolicy: WEBHOOK_QUIET_POLICY,
        webhookCustomHeaders: { ...WEBHOOK_CUSTOM_HEADERS },
        webhookCustomTemplate: WEBHOOK_CUSTOM_TEMPLATE,
        repeatPendingSec: REPEAT_PENDING_SEC,
        escalatePendingToWebhook: ESCALATE_PENDING_TO_WEBHOOK,
        mutedWorkspaces: MUTED_WORKSPACES.slice(),
        quietDays: QUIET_DAYS.slice(),
        webhookTargets: Array.isArray(WEBHOOK_TARGETS) ? WEBHOOK_TARGETS : [],
        digestWindowSec: DIGEST_WINDOW_SEC,
        autoDismissToasts: AUTO_DISMISS_TOASTS,
        tabTitleBadge: TAB_TITLE_BADGE,
        workspaceRules: { ...WORKSPACE_RULES },
        notifySubagentErrors: NOTIFY_SUBAGENT_ERRORS,
        language: LANGUAGE_SETTING,
      })
    } catch { return false /* fail-open：落盘失败不影响通知 */ }
  })
}
// 暂停按钮的一次性令牌：只防重放，伪造最坏后果是改自己的静音/启停。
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

// 最近一次点击/动作摘要（issue #4 诊断）：只记事件名与时刻，绝不存 sessionId/令牌/命令。
// 导出诊断里用来回答"用户点了通知，是排了队、被开关拦下，还是令牌过期"。
let lastClickAction = null
function recordClickAction(event) {
  try { lastClickAction = { event: String(event || 'unknown').slice(0, 40), at: Date.now() } } catch { /* ignore */ }
}

// 缺口 4/6：本地历史 + 语音播报/自定义音（均默认安全，历史只存固定模板结果）。
const historyStore = createHistoryStore()
let TTS_ENABLED = process.env.DSH_NOTIFICATION_TTS === '1'
let TTS_VOICE = process.env.DSH_NOTIFICATION_TTS_VOICE || ''
let CUSTOM_SOUNDS = {}
let SOUND_VOLUME = 100
let currentActionInstanceId = ''
let pickAudioOverride = null
let pickAudioInflight = null
const turnStats = new Map() // sid -> { turnStartedAt:number, tools:Map<string, number>, at:number }
const TURN_STATS_TTL_MS = 2 * 60 * 60 * 1000
const TURN_STATS_CAP = 256
const TURN_STATS_MAX_TOOLS = 64
const TOAST_STDERR_MAX_BYTES = 16 * 1024
const TOAST_GROUP_DEFAULT = 'dsh-notification'
const IID_RE = /^[A-Za-z0-9_.-]{1,64}$/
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
// task-27（F5）：测试可注入 /test 的探针（仅 /test 使用；生产不传 = 真实只读探针）。
let testProbeOverride = null
// 卸载后禁止再起 watcher：config POST 可能在卸载瞬间还在飞的 Promise 里到达。
let applyDisposed = false
// 生命周期 epoch：每次 apply / dispose 各推进一次。异步任务在关键 await 之后比对 epoch，
// 旧生命周期的结果绝不写进新生命周期（测试会反复 apply；生产 dispose 后也不再投递/写注册表）。
let applyEpoch = 0
function lifecycleStale(epoch) {
  return applyDisposed || epoch !== applyEpoch
}

// ── WS-2 跨平台通道状态（apply 按 hooks/platform/env 解析）──────────────────
let runtimePlatform = process.platform
let activeChannel = 'winrt'
let activeChannelInfo = { channel: 'winrt', requested: 'auto', fallbackReason: null }
let linuxEnv = null
let webEventQueue = createWebEventQueue()
let linuxNotifyMod = defaultLinuxNotify
let linuxNotifyLoadPromise = null
let linuxNotifyHook = null
let linuxDndTimer = null
let linuxActionMonitor = null
let macosEnv = null
let macosNotifyHook = null
let macosDndTimer = null

async function loadLinuxNotify() {
  if (linuxNotifyHook) return linuxNotifyHook
  if (linuxNotifyMod) return linuxNotifyMod
  if (!linuxNotifyLoadPromise) {
    linuxNotifyLoadPromise = import('./linux-notify.js')
      .then((m) => {
        if (m && typeof m.deliverLinuxNotification === 'function') linuxNotifyMod = m
        return linuxNotifyMod
      })
      .catch(() => null)
  }
  return (await linuxNotifyLoadPromise) || linuxNotifyMod || null
}

function activeLinuxNotify() {
  return linuxNotifyHook || linuxNotifyMod || null
}

function activeMacosNotify() {
  return macosNotifyHook || defaultMacosNotify
}

// Linux L8 安全审批动作回调：apply() 里注入真实校验/收口管线（使用 apply 内 waiter 辅助）。
let linuxApprovalActionHandler = null

function withBoundedTimeout(promise, ms, fallback = null) {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => { if (!settled) { settled = true; resolve(fallback) } }, Math.max(1, ms))
    try { if (timer && typeof timer.unref === 'function') timer.unref() } catch { /* ignore */ }
    Promise.resolve(promise).then((value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }, () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(fallback)
    })
  })
}

function buildWin32Capabilities() {
  return {
    backend: 'winrt',
    clickCapability: CLICK_ENABLED ? 'protocol' : 'disabled',
    supportsActions: true,
    supportsSound: true,
    supportsBodyMarkup: true,
    dndStatus: dndState && dndState.ok === true ? (dndState.active === true ? true : dndState.active === false ? false : null) : null,
  }
}

async function ensureCapabilities({ force = false } = {}) {
  if (activeChannel === 'winrt') return buildWin32Capabilities()
  if (activeChannel === 'web') return null
  const channel = activeChannel
  if (channel !== 'macos-native' && channel !== 'linux-freedesktop') return null
  const key = channel + '|' + runtimePlatform + '|' + (channel === 'macos-native' ? 'mac' : 'linux')
  const now = Date.now()
  if (!force && capabilitiesCache.key === key && capabilitiesCache.value
    && now - capabilitiesCache.at < CAPABILITIES_CACHE_TTL_MS) {
    return capabilitiesCache.value
  }
  if (capabilitiesCache.inflight && capabilitiesCache.inflightKey === key) {
    return capabilitiesCache.inflight
  }
  let prober = null
  if (channel === 'macos-native') {
    const mod = macosNotifyHook || defaultMacosNotify
    if (typeof mod?.probeMacosCapabilities === 'function') {
      prober = () => mod.probeMacosCapabilities({ env: process.env, timeoutMs: 2000 })
    }
  } else {
    const mod = linuxNotifyHook || defaultLinuxNotify
    if (typeof mod?.probeLinuxCapabilities === 'function') {
      prober = () => mod.probeLinuxCapabilities({
        env: process.env, timeoutMs: 2000, dndTimeoutMs: 800, cacheTtlMs: CAPABILITIES_CACHE_TTL_MS,
      })
    }
  }
  if (!prober) return null
  const inflight = withBoundedTimeout(
    Promise.resolve().then(prober).catch(() => null),
    3000,
    null,
  ).then((value) => {
    const safe = value && typeof value === 'object' && !Array.isArray(value) ? value : null
    if (capabilitiesCache.inflight === inflight) capabilitiesCache.inflight = null
    if (capabilitiesCache.inflightKey === key) capabilitiesCache.inflightKey = ''
    if (activeChannel === channel) {
      capabilitiesCache = { key, at: Date.now(), value: safe, inflight: null, inflightKey: '' }
    }
    return safe
  })
  capabilitiesCache.inflight = inflight
  capabilitiesCache.inflightKey = key
  return inflight
}

function currentCapabilitiesSnapshot() {
  if (activeChannel === 'winrt') return buildWin32Capabilities()
  if (activeChannel === 'web') return null
  if (activeChannel === 'macos-native' || activeChannel === 'linux-freedesktop') {
    const key = activeChannel + '|' + runtimePlatform + '|' + (activeChannel === 'macos-native' ? 'mac' : 'linux')
    if (capabilitiesCache.key !== key || !capabilitiesCache.value) return null
    const v = capabilitiesCache.value
    return { ...v, ...(Array.isArray(v.capabilities) ? { capabilities: v.capabilities.slice() } : {}) }
  }
  return null
}

function currentClickCapability(caps) {
  if (activeChannel === 'winrt') return CLICK_ENABLED ? 'protocol' : 'disabled'
  if (activeChannel === 'macos-native') {
    return (caps && typeof caps.clickCapability === 'string' && caps.clickCapability)
      || (macosEnv && typeof macosEnv.clickCapability === 'string' && macosEnv.clickCapability)
      || 'unknown'
  }
  if (activeChannel === 'linux-freedesktop') {
    if (caps && caps.supportsActions === true) return 'actions'
    if (CLICK_ENABLED) return 'default'
    return (APPROVAL_BUTTONS && caps && caps.supportsActions === true) ? 'actions' : 'disabled'
  }
  return 'none'
}

function currentDndUnknownReason(caps) {
  if (activeChannel === 'macos-native') {
    const reason = (caps && caps.dndUnknownReason) || (caps?.dndStatus && caps.dndStatus.reason)
      || (macosEnv && macosEnv.dndUnknownReason)
    return typeof reason === 'string' && reason ? reason.slice(0, 120) : null
  }
  if (RESPECT_SYSTEM_DND && dndState && dndState.ok !== true) {
    const reason = dndState.error || dndState.reason || (activeChannel === 'linux-freedesktop' ? 'linux-dnd-unknown' : 'unknown')
    return String(reason).slice(0, 120)
  }
  return null
}

function effectiveLinuxEnv() {
  if (!linuxEnv && runtimePlatform !== 'linux' && activeChannel !== 'linux-freedesktop') return null
  const base = linuxEnv && typeof linuxEnv === 'object' ? { ...linuxEnv } : {}
  const caps = activeChannel === 'linux-freedesktop' ? currentCapabilitiesSnapshot() : null
  if (caps && typeof caps === 'object') {
    if (Array.isArray(caps.capabilities)) base.capabilities = caps.capabilities.slice()
    if (typeof caps.supportsActions === 'boolean') base.supportsActions = caps.supportsActions
    if (typeof caps.supportsBodyMarkup === 'boolean') base.supportsBodyMarkup = caps.supportsBodyMarkup
    if (typeof caps.supportsSound === 'boolean') base.supportsSound = caps.supportsSound
    if (typeof caps.backend === 'string' && caps.backend && !base.backend) base.backend = caps.backend
    if (caps.hasSessionBus === false || caps.sessionBus === false || caps.dbusAvailable === false) {
      base.hasSessionBus = false
    }
  }
  let monStatus = null
  try { monStatus = linuxActionMonitor && typeof linuxActionMonitor.status === 'function' ? linuxActionMonitor.status() : null } catch { monStatus = null }
  if (monStatus && typeof monStatus === 'object') {
    const degraded = Boolean(monStatus.degraded === true)
    base.actionMonitorDegraded = degraded
    if (degraded) base.actionDaemonState = 'degraded'
    else if (monStatus.running) base.actionDaemonState = 'running'
    else if (typeof linuxActionMonitor?.isRetrying === 'function' && linuxActionMonitor.isRetrying()) base.actionDaemonState = 'retrying'
    else if (monStatus.stopped) base.actionDaemonState = 'stopped'
  }
  if (RESPECT_SYSTEM_DND && dndState && typeof dndState === 'object') {
    if (dndState.ok === true) {
      base.dndActive = Boolean(dndState.active)
      if (dndState.source) base.dndSource = dndState.source
      delete base.dndUnknownReason
    } else {
      const reason = currentDndUnknownReason(caps)
      if (reason) base.dndUnknownReason = reason
    }
  } else {
    const reason = currentDndUnknownReason(caps)
    if (reason) base.dndUnknownReason = reason
  }
  return Object.keys(base).length > 0 ? base : linuxEnv
}

function effectiveMacosEnv() {
  if (!macosEnv && runtimePlatform !== 'darwin' && activeChannel !== 'macos-native') return null
  const base = macosEnv && typeof macosEnv === 'object' ? { ...macosEnv } : {}
  const caps = activeChannel === 'macos-native' ? currentCapabilitiesSnapshot() : null
  if (caps && typeof caps === 'object') {
    if (typeof caps.backend === 'string' && caps.backend && !base.backend) base.backend = caps.backend
    if (typeof caps.clickCapability === 'string' && caps.clickCapability) base.clickCapability = caps.clickCapability
    if (typeof caps.supportsActions === 'boolean') base.supportsActions = caps.supportsActions
    if (typeof caps.supportsSound === 'boolean') base.supportsSound = caps.supportsSound
    if (typeof caps.permissionHint === 'string' && caps.permissionHint) base.permissionHint = caps.permissionHint
    if (typeof caps.dndActive === 'boolean') base.dndActive = caps.dndActive
    else if (caps.dndStatus && typeof caps.dndStatus === 'object' && typeof caps.dndStatus.active === 'boolean') {
      base.dndActive = caps.dndStatus.active
    }
  }
  if (RESPECT_SYSTEM_DND && dndState && typeof dndState === 'object') {
    if (dndState.ok === true) {
      base.dndActive = Boolean(dndState.active)
      delete base.dndUnknownReason
    } else {
      const reason = currentDndUnknownReason(caps)
      if (reason) base.dndUnknownReason = reason
    }
  } else {
    const reason = currentDndUnknownReason(caps)
    if (reason) base.dndUnknownReason = reason
  }
  return Object.keys(base).length > 0 ? base : macosEnv
}

function macosFrontmostFocused(now = Date.now()) {
  return macosFrontmostState.isDshFront === true
    && Number.isFinite(macosFrontmostState.at)
    && now >= macosFrontmostState.at
    && now - macosFrontmostState.at < MACOS_FRONTMOST_FRESH_MS
}

function refreshMacosFrontmost(now = Date.now(), { force = false } = {}) {
  if (activeChannel !== 'macos-native' || runtimePlatform !== 'darwin') return macosFrontmostInflight
  if (macosFrontmostInflight) return macosFrontmostInflight
  if (!force && now - macosFrontmostLastAttempt < MACOS_FRONTMOST_RETRY_MS) return null
  const mod = activeMacosNotify()
  if (typeof mod?.probeMacosFrontmost !== 'function') return null
  macosFrontmostLastAttempt = now
  const p = withBoundedTimeout(
    Promise.resolve().then(() => mod.probeMacosFrontmost({ env: process.env, timeoutMs: 1200 })).catch(() => null),
    1600,
    null,
  ).then((r) => {
    // STRICTLY fail-open: only explicit isDshFront === true counts as focused; null/error/timeout => not focused.
    const state = r && r.isDshFront === true ? true : r && r.isDshFront === false ? false : null
    macosFrontmostState = { isDshFront: state, at: Date.now() }
    if (macosFrontmostInflight === p) macosFrontmostInflight = null
    return r
  })
  macosFrontmostInflight = p
  return p
}

function stopLinuxActionMonitor() {
  if (!linuxActionMonitor) return
  const mon = linuxActionMonitor
  linuxActionMonitor = null
  try { mon.stop() } catch { /* ignore */ }
}

function syncLinuxActionMonitor() {
  if (activeChannel !== 'linux-freedesktop' || (!CLICK_ENABLED && !APPROVAL_BUTTONS) || applyDisposed) {
    stopLinuxActionMonitor()
    return
  }
  // 单测（NO_TOAST）下只有注入的显式 hook 才能起 monitor，绝不 spawn 真实 gdbus monitor。
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1'
    && !(linuxNotifyHook && typeof linuxNotifyHook.createLinuxActionMonitor === 'function')) {
    stopLinuxActionMonitor()
    return
  }
  try {
    if (linuxActionMonitor && linuxActionMonitor.status?.().running) return
    // F-11：首次 spawn 失败/退出后正在退避重试时保留同一实例，不 stop() 丢弃（否则会取消重试定时器）。
    if (linuxActionMonitor && typeof linuxActionMonitor.isRetrying === 'function' && linuxActionMonitor.isRetrying()) return
  } catch { /* ignore status failure and recreate */ }
  if (linuxActionMonitor) stopLinuxActionMonitor()
  const mod = activeLinuxNotify() || defaultLinuxNotify
  if (typeof mod?.createLinuxActionMonitor !== 'function') return
  try {
    const mon = mod.createLinuxActionMonitor({
      env: process.env,
      onAction: ({ id, actionKey, action, meta } = {}) => {
        if (applyDisposed) return
        if (actionKey === 'default') {
          if (!CLICK_ENABLED) return
          const sid = meta && typeof meta.sessionId === 'string' ? meta.sessionId : ''
          if (!sid || !SESSION_ID_RE.test(sid)) return
          pendingNavigation.sessionId = sid
          pendingNavigation.at = Date.now()
          lastClickAction = { event: 'linux-open', at: Date.now() }
          actionDiag('linux action invoked -> queued navigation id=' + id)
          return
        }
        if (typeof linuxApprovalActionHandler === 'function') {
          try { linuxApprovalActionHandler({ id, actionKey, action, meta }) } catch { /* fail-open */ }
        }
      },
      logger: (msg) => diag('linux-monitor: ' + String(msg || '').slice(0, 200)),
    })
    const started = mon.start()
    if (started && (started.ok || started.retrying === true)) linuxActionMonitor = mon
    else try { mon.stop() } catch { /* ignore */ }
  } catch { /* fail-open：monitor 起不来不影响通知投递 */ }
}

function pickerAvailableNow() {
  if (runtimePlatform === 'win32' && activeChannel === 'winrt') return true
  if (runtimePlatform === 'darwin' || activeChannel === 'macos-native') {
    return Boolean(macosEnv && macosEnv.available === true && macosEnv.pickerBackend === 'osascript')
  }
  if (runtimePlatform === 'linux' || activeChannel === 'linux-freedesktop') {
    const mod = activeLinuxNotify()
    return Boolean(
      mod && typeof mod.pickLinuxAudioFile === 'function'
      && linuxEnv && linuxEnv.pickerBackend && linuxEnv.pickerBackend !== 'none'
      && linuxEnv.hasDisplay !== false
    )
  }
  return false
}

function ttsAvailableNow() {
  if (runtimePlatform === 'win32' && activeChannel === 'winrt') return true
  if (runtimePlatform === 'darwin' || activeChannel === 'macos-native') {
    return Boolean(macosEnv && macosEnv.ttsBackend === 'say')
  }
  if (runtimePlatform === 'linux' || activeChannel === 'linux-freedesktop') {
    const mod = activeLinuxNotify()
    return Boolean(
      mod && typeof mod.speakLinuxText === 'function'
      && linuxEnv && linuxEnv.ttsBackend && linuxEnv.ttsBackend !== 'none'
    )
  }
  return false
}

function setSyntheticNonWinrtState(trigger = 'channel') {
  selfState = {
    state: { aumid: '', setting: 'Unknown', shortcut: null, protocolOk: false, error: null, synthetic: true, channel: activeChannel },
    repair: { done: [], at: Date.now(), trigger },
  }
  selfCheckAt = Date.now()
  psOk = null
  failStreak = 0
}

async function pollLinuxDndOnce() {
  if (applyDisposed || activeChannel !== 'linux-freedesktop') return
  try {
    const mod = activeLinuxNotify() || await loadLinuxNotify()
    if (!mod || typeof mod.probeLinuxDnd !== 'function') return
    const res = await mod.probeLinuxDnd({ env: process.env })
    if (applyDisposed || activeChannel !== 'linux-freedesktop') return
    if (res && typeof res === 'object') {
      applyDndState({
        ...res,
        ok: res.ok === true,
        at: Number(res.at) || Date.now(),
        source: String(res.source || 'linux'),
      })
    }
  } catch { /* fail-open：探测失败按未知处理，不静音、不阻断投递 */ }
}

function stopLinuxDndWatcher() {
  if (!linuxDndTimer) return
  try { clearInterval(linuxDndTimer) } catch { /* ignore */ }
  linuxDndTimer = null
}

function syncLinuxDndWatcher() {
  if (applyDisposed) return
  if (RESPECT_SYSTEM_DND) {
    if (!linuxDndTimer) {
      void pollLinuxDndOnce()
      const t = setInterval(() => { void pollLinuxDndOnce() }, 15000)
      try { if (t && typeof t.unref === 'function') t.unref() } catch { /* ignore */ }
      linuxDndTimer = t
    }
    return
  }
  stopLinuxDndWatcher()
  dndState = { ...DND_UNKNOWN_STATE }
  dndLastActive = null
}

async function pollMacosDndOnce() {
  if (applyDisposed || activeChannel !== 'macos-native') return
  try {
    const mod = activeMacosNotify()
    if (!mod || typeof mod.probeMacosDnd !== 'function') return
    const res = await mod.probeMacosDnd({ env: process.env })
    if (applyDisposed || activeChannel !== 'macos-native') return
    if (res && typeof res === 'object') {
      const unknown = res.unknown === true
      applyDndState({
        ...res,
        ok: res.ok === true && !unknown,
        active: unknown ? null : res.active === true,
        at: Number(res.at) || Date.now(),
        source: String(res.source || 'macos'),
      })
    }
  } catch { /* fail-open: probe failure is treated as unknown, never gates audio */ }
}

function stopMacosDndWatcher() {
  if (!macosDndTimer) return
  try { clearInterval(macosDndTimer) } catch { /* ignore */ }
  macosDndTimer = null
}

function syncMacosDndWatcher() {
  if (applyDisposed) return
  if (RESPECT_SYSTEM_DND) {
    if (!macosDndTimer) {
      void pollMacosDndOnce()
      const t = setInterval(() => { void pollMacosDndOnce() }, 15000)
      try { if (t && typeof t.unref === 'function') t.unref() } catch { /* ignore */ }
      macosDndTimer = t
    }
    return
  }
  stopMacosDndWatcher()
  dndState = { ...DND_UNKNOWN_STATE }
  dndLastActive = null
}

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
    if (activeChannel === 'linux-freedesktop') { stopMacosDndWatcher(); syncLinuxDndWatcher(); return }
    if (activeChannel === 'macos-native') { stopLinuxDndWatcher(); syncMacosDndWatcher(); return }
    if (activeChannel === 'web') { stopLinuxDndWatcher(); stopMacosDndWatcher(); return }
    stopMacosDndWatcher()
    if (RESPECT_SYSTEM_DND && !dndWatcher) {
      const makeWatcher = typeof dndWatcherFactory === 'function' ? dndWatcherFactory : createDndWatcher
      dndWatcher = makeWatcher({
        spawn,
        powershellExe: POWERSHELL_EXE,
        scriptPath: DND_SCRIPT,
        intervalMs: 5000,
        parentStartTimeUtc: Object.defineProperty(
          () => getParentStartTimeUtcTicks(),
          'toString',
          { value: () => getParentStartTimeUtcTicks() },
        ),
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
    // F14：启动失败也是“探针失败”的实证（at>0）；否则仍留初值 at:0，会被当成“尚未首次采样”永不提示。
    if (RESPECT_SYSTEM_DND) {
      dndState = { ...DND_UNKNOWN_STATE, at: Date.now(), error: String((e && e.message) || e || 'watcher sync failed').slice(0, 160) }
      dndLastActive = null
    }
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
function rawTooLarge(raw) {
  try {
    let s
    if (typeof raw === 'string') s = raw
    else if (raw !== null && typeof raw === 'object') s = JSON.stringify(raw)
    else return false
    return typeof s === 'string' && Buffer.byteLength(s, 'utf8') > TOOL_ARGS_MAX_BYTES
  } catch { return false }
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
    if (rawStr === null) {
      // 新参数超 64KB/非法且同键已有旧记录：旧参数已不能代表本次调用（参数变了），
      // 继续留着会被审批预览/批准绑定当成当前参数用 → 删旧并置 tombstone。
      if (rawTooLarge(raw) && toolArgs.has(key)) {
        toolArgs.delete(key)
        toolArgsTombstones.set(key, { at: now })
        evictToolArgsOverflow()
      }
      return
    }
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
// 轻量脱敏：命令预览会显示在 toast 上（可能被截图/被旁人看到），常见密钥形态先抹掉。
// 0.7.4：redactSecrets 与三个正则已提升到 toast-text.js（index.js 从那里导入并保留原 host/__test 接口）。
// 只展示净化后的命令摘要；模型/用户原文绝不直接进 toast XML。
// 直连非 run_code 逐字沿用此路径（command/cmd/input，不含 code）。
function commandPreview(raw) {
  try {
    const obj = JSON.parse(String(raw || '{}'))
    const cmd = obj.command ?? obj.cmd ?? obj.input ?? ''
    // 先脱敏再按码点截断：截断恰好落在密钥中间时也不能留下半个可识别前缀。
    return typeof cmd === 'string' ? sliceCodePoints(redactSecrets(sanitizeForToast(cmd)), 80) : ''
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
      // 与 commandPreview 同口径：先脱敏再按码点截断，密钥被截断在边界也不留下可识别前缀。
      return sliceCodePoints(redactSecrets(sanitizeForToast(obj[f])), 80)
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
const CONFIG_EXPORT_PATH = '/api/dsh-notify/config/export'
const CONFIG_IMPORT_PATH = '/api/dsh-notify/config/import'
const WEBHOOK_TEST_PATH = '/api/dsh-notify/webhook/test'
const IDLE_PATH = '/api/dsh-notify/idle'
// config POST 里会真正改动设置快照、需要落盘的字段（report-only 的 languageEffective 不在列）。
// F15：放在模块级供「首个 await 前预约版本号」与「是否调用 persistSettings」共用同一份名单。
const SETTING_FIELDS = ['enabled', 'types', 'typesMode', 'typesDelta', 'sounds', 'idleEnabled', 'idleMs', 'quietStart', 'quietEnd', 'quietDays', 'approvalGraceMs', 'minDurationSec', 'alwaysNotify', 'clickEnabled', 'pauseButtons', 'approvalButtons', 'approveEnabled', 'ttsEnabled', 'ttsVoice', 'ttsRate', 'language', 'customSounds', 'soundVolume', 'historyEnabled', 'respectSystemDnd', 'mutedSessions', 'mutedAdd', 'mutedRemove', 'mutedWorkspaces', 'repeatPendingSec', 'escalatePendingToWebhook', 'webhookEnabled', 'webhookUrl', 'webhookSecret', 'webhookTemplate', 'webhookTrigger', 'webhookKinds', 'webhookPayloadFormat', 'webhookQuietPolicy', 'webhookCustomHeaders', 'webhookCustomHeadersPatch', 'webhookCustomTemplate', 'webhookTargets', 'webhookTargetsPatch', 'digestWindowSec', 'autoDismissToasts', 'tabTitleBadge', 'workspaceRules', 'notifySubagentErrors']
const clientDiag = [] // client 上报的诊断（ring buffer，最多 50 条）

// 阶段三：观察到的待处理审批（仅用于浮窗展示，不参与裁决）
// B2：键改为与 toolArgs 同口径的复合键 JSON.stringify([sessionId, callId])，
// 双会话恰好同 callId 时各自独立记账、各自弹通知。记录里保留可读的 key（callId/toolName 兜底）
// 与 callId 字段：/state 输出可读，waiter/令牌关联仍用裸 callId。
const pendingApprovals = new Map() // compositeKey -> { key, callId, toolName, reason, at, sessionId, askedId }
// DSH 0.4：按会话跟踪 approval/policy（如 'never'），避免 grace=0 时自动拒绝的会话闪现假审批通知。
const sessionApprovalPolicy = new Map() // sessionId -> string

function resolveDisplayReason(req, locale = effectiveLanguage) {
  const dr = req && req.displayReason
  if (typeof dr === 'string' && dr.trim()) return dr.trim()
  if (dr && typeof dr === 'object' && !Array.isArray(dr)) {
    const loc = typeof locale === 'string' && locale ? locale : effectiveLanguage
    const baseLoc = loc.includes('-') ? loc.split('-')[0] : loc
    const picked = dr[loc] || dr[baseLoc] || dr.en
    if (typeof picked === 'string' && picked.trim()) return picked.trim()
  }
  return ''
}

// 按通知类型选音效（per-event 差异化）。
function audioFor(kind) {
  return AUDIO_MAP[kind] || 'Notification.IM'
}


// 状态：按会话缓冲最后一轮回复文本（turn/end 不带文本，必须从 assistant/message 取）
const drafts = new Map() // sessionId -> { turn, text, at }
const DRAFTS_TTL_MS = 30 * 60 * 1000
const DRAFTS_CAP = 512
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


// 把 DSH 的审批 reason 翻译成人话三元组（标题/副标题/正文），供 toast 分层显示。
// 纯函数，便于测试。输入示例：
//   "escalate sandbox to danger-full-access: 用户明确要求在桌面创建 Word 文件，桌面路径在会话工作区之外"
// 输出：{ kind:'approval', title:'需要批准 · pwsh', subtitle:'DSH 想在工作区外写入文件', body:'用户请求在桌面创建 Word 文件' }
function formatApproval(toolName, reason, locale) {
  // P3-5：可选 locale 为 pending 记录的语言快照（asked 时构造）；非法/缺省回退当前生效语言。
  const loc = typeof locale === 'string' && LOCALES.includes(locale) ? locale : effectiveLanguage
  const tool = String(toolName || 'tool')
  const raw = String(reason || '')
  const modeMatch = raw.match(/escalate sandbox to\s+([\w-]+)\s*:\s*([\s\S]*)/i)
  const mode = modeMatch ? modeMatch[1] : ''
  const justification = sanitizeForToast(modeMatch ? modeMatch[2] : raw)
  const modeText = {
    'danger-full-access': th(loc, 'host.approval.subtitleDangerFullAccess'),
    'workspace-write': th(loc, 'host.approval.subtitleWorkspaceWrite'),
  }
  const subtitle = modeText[mode] || (mode ? th(loc, 'host.approval.subtitleMode', { mode }) : th(loc, 'host.approval.subtitleGeneric'))

  // 正文按行业惯例输出固定人话模板，不逐字展示模型自由生成的 justification
  // （模型会写出"你再次要求提权…所以要一次 danger-full-access 批准"这类流水账+黑话）。
  // 策略：识别意图关键词 → 固定模板；长路径/黑话一律不进正文。
  let body
  const j = justification
  if (/桌面|desktop/i.test(j)) {
    body = th(loc, 'host.approval.bodyDesktop')
  } else if (/工作区外|outside.*workspace|workspace.*outside/i.test(j)) {
    body = th(loc, 'host.approval.bodyOutsideWorkspace')
  } else if (/网络|network|联网/i.test(j)) {
    body = th(loc, 'host.approval.bodyNetwork')
  } else if (j.length > 0 && !/\b(danger|full-access|escalat|sandbox|提权|批准|permission)\b/i.test(j)) {
    // 没有黑话、也不是长流水账：保留清洗后的简短理由（截断到 80 字）
    body = j.length > 80 ? j.slice(0, 80) + '…' : j
  } else {
    body = ''
  }
  return {
    kind: 'approval',
    title: th(loc, 'host.approval.title', { tool }),
    subtitle,
    body: body || th(loc, 'host.approval.bodyFallback'),
    // 离席 Webhook 只外发固定元数据模板：绝不带自由 justification / 命令预览（预览由 approval-flow 只拼到本机 body）。
    webhookBody: th(loc, 'host.approval.bodyFallback'),
  }
}



function isValidCustomAudioPath(p, { rejectTraversal = false } = {}) {
  if (typeof p !== 'string' || p.length === 0 || p.length > 4096) return false
  if (p.includes('://') || /[\u0000-\u001f\u007f*?"<>|]/.test(p)) return false
  if (runtimePlatform === 'win32') {
    if (p.startsWith('\\\\')) return false
    if (!/^[A-Za-z]:[\\/][^\u0000-\u001f\u007f*?"<>|]+$/.test(p)) return false
    if (rejectTraversal && p.split(/[\\/]/).includes('..')) return false
    return true
  }
  if (!p.startsWith('/')) return false
  if (p.split('/').includes('..')) return false
  return true
}

function trimChunkTail(chunks, totalBytes, maxBytes = TOAST_STDERR_MAX_BYTES) {
  let bytes = totalBytes
  const cap = Number.isFinite(maxBytes) && maxBytes >= 1 ? Math.floor(maxBytes) : TOAST_STDERR_MAX_BYTES
  while (bytes > cap && chunks.length > 0) {
    const overflow = bytes - cap
    const head = chunks[0]
    if (head.length <= overflow) {
      chunks.shift()
      bytes -= head.length
    } else {
      // Copy slice so an oversized backing ArrayBuffer can be garbage-collected.
      chunks[0] = Buffer.from(head.subarray(overflow))
      bytes -= overflow
    }
  }
  return bytes
}

function appendIidToActionUrl(url, iid) {
  if (typeof url !== 'string' || !url.startsWith('dshnotify://act?')) return url
  if (typeof iid !== 'string' || !IID_RE.test(iid)) return url
  if (/[?&]iid=/.test(url)) return url
  const next = url + '&iid=' + encodeURIComponent(iid)
  return next.length <= 2048 ? next : url
}

function appendIidToActionsXml(xml, iid) {
  if (typeof xml !== 'string' || !xml || typeof iid !== 'string' || !IID_RE.test(iid)) return xml
  return xml.replace(/arguments="(dshnotify:\/\/act\?[^"]+)"/g, (whole, encodedUrl) => {
    if (/(?:&amp;|\?)iid=/.test(encodedUrl)) return whole
    const rawLen = encodedUrl.replace(/&amp;/g, '&').length
    if (rawLen + 5 + iid.length > 2048) return whole
    return 'arguments="' + encodedUrl + '&amp;iid=' + encodeURIComponent(iid) + '"'
  })
}

function buildToastTagAndGroup(kind, sessionId, approvalKey) {
  const safeKind = String(kind || 'info').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) || 'info'
  let tag = safeKind
  if (typeof sessionId === 'string' && sessionId) {
    const seed = safeKind === 'approval' && typeof approvalKey === 'string' && approvalKey
      ? sessionId + ':' + approvalKey
      : sessionId
    const hash = createHash('sha256').update(seed).digest('hex').slice(0, 16)
    tag = safeKind + '-' + hash
  }
  return { tag: tag.slice(0, 64), group: TOAST_GROUP_DEFAULT }
}


function recordTurnTool(map, sid, toolName, now = Date.now()) {
  if (!(map instanceof Map) || typeof sid !== 'string' || !sid) return
  let rec = map.get(sid)
  if (!rec) {
    rec = { turnStartedAt: now, tools: new Map(), at: now }
    map.set(sid, rec)
  } else {
    rec.at = now
  }
  const name = String(toolName || '').replace(/[\s\u0000-\u001f\u007f]+/g, '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 24)
  if (name) {
    if (rec.tools.has(name)) rec.tools.set(name, rec.tools.get(name) + 1)
    else if (rec.tools.size < TURN_STATS_MAX_TOOLS) rec.tools.set(name, 1)
  }
  pruneLedger(map, { now, maxAgeMs: TURN_STATS_TTL_MS, cap: TURN_STATS_CAP })
}

// 完成任务的三元组：标题=状态，副标题=会话名，正文=回复摘要（可选附加耗时/工具摘要）
function formatCompletion(title, body, meta) {
  const cleanBody = sanitizeForToast(body) || th(effectiveLanguage, 'host.completion.bodyFallback')
  let metaText = ''
  if (typeof meta === 'string') metaText = sanitizeForToast(meta)
  else if (meta && typeof meta === 'object') {
    const now = Number.isFinite(meta.now) ? meta.now : Date.now()
    metaText = sanitizeForToast(buildCompletionMeta(meta, now))
  }
  let metaPart = ''
  if (metaText) metaPart = sliceCodePoints(metaText, 48).trim()
  let finalBody = cleanBody
  if (metaPart) finalBody = sliceCodePoints(sanitizeForToast(metaPart + ' · ' + cleanBody), 140)
  return {
    kind: 'success',
    title: th(effectiveLanguage, 'host.completion.title', { title: String(title || 'DSH').slice(0, 40) }),
    subtitle: th(effectiveLanguage, 'host.completion.subtitle'),
    body: finalBody,
    // 离席 Webhook 只外发结构化元数据（耗时/工具摘要）；meta 缺失时用固定兜底文案，绝不外发 AI 回复正文。
    webhookBody: metaPart || th(effectiveLanguage, 'host.completion.bodyFallback'),
  }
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
  const options = opts.length ? th(effectiveLanguage, 'host.needsInput.optionsSuffix', { options: opts.slice(0, 3).join(' / ') }) : ''
  const tool = String(toolName || 'tool')
  const subtitle = isPlan ? th(effectiveLanguage, 'host.needsInput.subtitlePlan') : th(effectiveLanguage, 'host.needsInput.subtitleQuestion')
  return {
    kind: 'needs-input',
    title: th(effectiveLanguage, 'host.needsInput.title', { title: String(sessionTitle || 'DSH') }).slice(0, 40),
    subtitle,
    body: sanitizeForToast(detail + options) || th(effectiveLanguage, 'host.needsInput.bodyFallback', { tool }),
    // 离席 Webhook 只外发含工具名的固定模板，绝不含提问正文或选项文案。
    webhookBody: th(effectiveLanguage, 'host.needsInput.bodyFallback', { tool }),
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
    title = code && code !== 'UNKNOWN'
      ? th(effectiveLanguage, 'host.problem.errorTitleCode', { code: code.slice(0, 24) })
      : th(effectiveLanguage, 'host.problem.errorTitleSession', { title: st })
    subtitle = th(effectiveLanguage, 'host.problem.errorSubtitle')
    body = String(reason?.error?.message || '').replace(/\s+/g, ' ').trim()
  } else if (k === 'max-tokens') {
    title = th(effectiveLanguage, 'host.problem.maxTokensTitle', { title: st })
    subtitle = th(effectiveLanguage, 'host.problem.maxTokensSubtitle')
    body = th(effectiveLanguage, 'host.problem.maxTokensBody')
  } else if (k === 'blocked') {
    title = th(effectiveLanguage, 'host.problem.blockedTitle', { title: st })
    subtitle = th(effectiveLanguage, 'host.problem.blockedSubtitle')
    body = String(draftText || '').slice(0, 140)
  } else if (k === 'aborted') {
    title = th(effectiveLanguage, 'host.problem.attentionTitle', { title: st })
    subtitle = th(effectiveLanguage, 'host.problem.abortedSubtitle')
    body = String(reason?.reason?.reason || th(effectiveLanguage, 'host.problem.bodyFallback'))
  } else {
    title = th(effectiveLanguage, 'host.problem.attentionTitle', { title: st })
    subtitle = th(effectiveLanguage, 'host.problem.unknownSubtitle')
    body = th(effectiveLanguage, 'host.problem.bodyFallback')
  }
  return {
    kind: 'error',
    title: sanitizeForToast(title).slice(0, 40),
    subtitle,
    body: sanitizeForToast(body) || th(effectiveLanguage, 'host.problem.bodyFallback'),
    // 离席 Webhook 只外发固定模板：绝不外发原始 error.message / blocked 草稿 / 中断原因文本。
    webhookBody: k === 'max-tokens'
      ? th(effectiveLanguage, 'host.problem.maxTokensBody')
      : th(effectiveLanguage, 'host.problem.bodyFallback'),
  }
}

// 空闲提醒的固定人话三元组：不给模型自由文本，不暴露内部阈值/黑话。
function formatIdle(sessionTitle) {
  return {
    kind: 'idle',
    title: th(effectiveLanguage, 'host.idle.title', { title: String(sessionTitle || 'DSH') }).slice(0, 40),
    subtitle: th(effectiveLanguage, 'host.idle.subtitle'),
    body: th(effectiveLanguage, 'host.idle.body'),
    webhookBody: th(effectiveLanguage, 'host.idle.body'),
  }
}


/**
 * 语音播报念什么（纯函数，便于单测，P2-7）。
 * 审批通知的 body 会被调用方拼上「· 将执行：<命令>」预览（fireApprovalNotice），
 * 直接朗读等于把马上要执行的命令念出来：噪声大，也让人担心隐私。所以审批只念
 * title + subtitle（摘要），其余类型保持原行为（title/subtitle/body 全念）。
 */
export function buildTtsText(formatted, locale) {
  const f = formatted || {}
  const parts = [f.title, f.subtitle]
  if (String(f.kind) !== 'approval') parts.push(f.body)
  return parts
    .map((p) => (typeof p === 'string' ? p : ''))
    .filter(Boolean)
    .join(th(resolveLocale(locale, null) || effectiveLanguage, 'host.tts.joiner'))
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

// TTS 试听（Windows WinRT 路径）：独立调用 speak.ps1，不走通知投递与历史记录。
function previewTts({ text, voice = '', rate = TTS_RATE } = {}) {
  if (!text || typeof text !== 'string') return false
  if (SOUND_VOLUME === 0) return false
  if (!existsSync(SPEAK_SCRIPT)) return false
  try {
    const child = spawn(
      POWERSHELL_EXE,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SPEAK_SCRIPT, '-Rate', String(windowsTtsRateArg(rate))],
      {
        stdio: 'ignore',
        windowsHide: true,
        env: {
          ...psEnv(),
          DSH_NOTIFICATION_TTS_TEXT: toUnicodeEscapes(text),
          DSH_NOTIFICATION_TTS_VOICE: voice || '',
        },
      },
    )
    child.on('error', (e) => diag('preview tts spawn error: ' + e.message))
    child.on('exit', (code) => diag('preview tts exit code=' + code))
    if (typeof child.unref === 'function') child.unref()
    return true
  } catch (e) {
    diag('preview tts FAILED: ' + (e?.message || String(e)))
    return false
  }
}

/**
 * F12c：语音枚举结果分类（纯函数，便于单测）。
 * 输入 { lines, code, timedOut, signal }；ok = 进程正常结束(code===0)且未超时、未被信号终止。
 * 空 lines 即便 ok 也视为 degraded（UI 仍显示系统默认，但需要可诊断并提示用户）。
 * 返回 { ok, degraded, error }；error 仅 null 或 'timeout' | 'exit-N' | 'empty'。
 */
export function summarizeVoiceListResult(result) {
  const lines = result && Array.isArray(result.lines) ? result.lines : []
  const code = result && Number.isInteger(result.code) ? result.code : null
  const timedOut = Boolean(result && result.timedOut === true)
  const signal = result && result.signal ? String(result.signal) : null
  const ok = code === 0 && !timedOut && !signal
  let error = null
  if (!ok) {
    if (timedOut) error = 'timeout'
    else error = 'exit-' + (code === null ? 'null' : code)
  } else if (lines.length === 0) error = 'empty'
  return { ok, degraded: error !== null, error }
}

// 枚举本机已安装语音（TTS 下拉 + 门控用）。读 stdout，超时 4s；始终 resolve（fail-open），
// 但把退出码/超时/信号/空结果作为结果对象返回，供 /voices 透出 error 与 actionDiag 诊断。
// -List 与 -ListCulture 共用这一个 spawn 点；下拉仍只取名列表（-List 旧输出不变）。
function runSpeakList(scriptArg) {
  if (typeof voiceListRunnerOverride === 'function') {
    return Promise.resolve().then(() => voiceListRunnerOverride(scriptArg))
  }
  return new Promise((resolve) => {
    let settled = false
    const outChunks = []
    let outBytes = 0
    let timedOut = false
    const linesFromOut = () => Buffer.concat(outChunks).toString('utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 32)
    const finish = (result) => { if (!settled) { settled = true; resolve(result) } }
    const logDegraded = (result) => {
      try {
        if (!summarizeVoiceListResult(result).degraded) return
        actionDiag('voice list degraded: ' + scriptArg + ' code=' + (result.code === null || result.code === undefined ? 'null' : result.code) +
          ' timedOut=' + (result.timedOut === true) + ' signal=' + (result.signal || 'null') + ' lines=' + result.lines.length)
      } catch { /* ignore */ }
    }
    try {
      const child = spawn(POWERSHELL_EXE, [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SPEAK_SCRIPT, scriptArg,
      ], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: psEnv() })
      child.stdout?.on('data', (c) => {
        const buf = Buffer.isBuffer(c) ? c : Buffer.from(String(c))
        if (!buf.length) return
        outChunks.push(buf)
        outBytes += buf.length
        if (outBytes > 8192) try { child.kill() } catch { /* ignore */ }
      })
      const timer = setTimeout(() => { timedOut = true; try { child.kill() } catch { /* ignore */ } }, 4000)
      timer?.unref?.()
      child.on('error', (e) => {
        clearTimeout(timer)
        try { actionDiag('voice list spawn failed: ' + String((e && e.message) || e).slice(0, 200)) } catch { /* ignore */ }
        finish({ lines: linesFromOut(), ok: false, code: null, timedOut, signal: null, error: 'spawn-failed' })
      })
      child.on('close', (code, signal) => {
        clearTimeout(timer)
        const lines = linesFromOut()
        const normalizedCode = Number.isInteger(code) ? code : null
        const normalizedSignal = signal ? String(signal) : null
        const result = {
          lines, ok: normalizedCode === 0 && !timedOut && !normalizedSignal, code: normalizedCode,
          timedOut, signal: normalizedSignal, error: null,
        }
        logDegraded(result)
        finish(result)
      })
    } catch (e) {
      try { actionDiag('voice list spawn failed: ' + String((e && e.message) || e).slice(0, 200)) } catch { /* ignore */ }
      finish({ lines: [], ok: false, code: null, timedOut, signal: null, error: 'spawn-failed' })
    }
  })
}
function listVoices() {
  return runSpeakList('-List')
}

// ── TTS 音色门控（P2 i18n）：文本语言与音色文化不匹配时，外语会被系统默认音色硬读成乱码。
// 规则：用户显式选了音色（TTS_VOICE 非空）→ 尊重不拦；未显式选 → 按当前生效语言取
// 第一个文化匹配的已装音色（zh/zh-Hant→zh*、en→en*、ja→ja*、ru→ru*、ko→ko*）；
// 无匹配 → 跳过本次 TTS（toast/历史不受影响）。文化信息不可用（旧名列表回退）→ fail-open 旧行为。
const VOICE_CACHE_TTL_MS = 5 * 60 * 1000
let cachedVoiceCultures = null
let cachedVoiceCulturesAt = 0
let voiceCultureInflight = null
let cachedVoiceListError = null
let lastVoiceListError = null
// task-27（F12c）：测试可注入语音列表结果（仅替换 runSpeakList 的返回；生产为 null）。
let voiceListRunnerOverride = null

export function normalizeVoiceEntry(entry) {
  if (typeof entry === 'string') {
    const text = entry.trim()
    if (!text) return null
    const pipe = text.lastIndexOf('|')
    if (pipe > 0) {
      const name = text.slice(0, pipe).trim()
      if (name) return { name, culture: text.slice(pipe + 1).trim() }
    }
    return { name: text, culture: '' }
  }
  if (entry && typeof entry === 'object') {
    let name = String(entry.name ?? entry.Name ?? entry.voice ?? entry.voiceName ?? '').trim()
    let culture = String(entry.culture ?? entry.Culture ?? entry.cultureName ?? entry.lang ?? entry.locale ?? '').trim()
    if (!culture && name.includes('|')) {
      const parsed = normalizeVoiceEntry(name)
      if (parsed) { name = parsed.name; culture = parsed.culture }
    }
    return name ? { name, culture } : null
  }
  return null
}

export function normalizeInstalledVoices(voices) {
  if (!Array.isArray(voices)) return []
  const out = []
  for (const entry of voices) {
    const normalized = normalizeVoiceEntry(entry)
    if (normalized) out.push(normalized)
  }
  return out
}

export function ttsCulturePrefixForLocale(locale) {
  const resolved = resolveLocale(locale, null)
  if (resolved) return resolved === 'zh-Hant' ? 'zh' : resolved
  if (typeof locale === 'string' && locale.trim()) return locale.trim().toLowerCase().split(/[-_]/).filter(Boolean)[0] || 'zh'
  return 'zh'
}

export function pickVoiceForLocale(voices, locale) {
  const prefix = ttsCulturePrefixForLocale(locale)
  for (const entry of normalizeInstalledVoices(voices)) {
    if (!entry.culture) continue
    const primary = entry.culture.toLowerCase().replace(/_/g, '-').split('-')[0]
    if (primary === prefix) return entry.name
  }
  return null
}
export const pickTtsVoiceForLocale = pickVoiceForLocale
export const selectVoiceForLocale = pickVoiceForLocale

/**
 * TTS 音色裁定（纯函数，便于单测，假音色列表直接注入、不真调 speak.ps1）。
 * 入参对象：{ explicitVoice|ttsVoice|voice, voices|voiceCultures|installedVoices, locale|effectiveLanguage|language }；
 * 也支持位置参数 resolveTtsVoice(voices, locale)。返回 { voice, speak }：
 * 显式音色 → {voice: 显式值, speak: true}（不拦）；未提供音色列表 → 旧行为放行（系统默认）；
 * 已知空列表 → 跳过；纯名列表（无 culture 信息，旧回退）→ 放行旧行为；
 * 带 culture 的列表 → 按 locale 文化前缀取第一个匹配音色，无匹配跳过。
 */
export function resolveTtsVoice(arg, argLocale, argExplicit) {
  let opts = {}
  if (Array.isArray(arg)) opts = { voices: arg, locale: argLocale, explicitVoice: argExplicit }
  else if (arg && typeof arg === 'object') opts = arg
  const explicit = [opts.explicitVoice, opts.ttsVoice, opts.voice, opts.explicit]
    .find((v) => typeof v === 'string' && v.trim()) || ''
  if (explicit) return { voice: explicit, speak: true }
  const voicesRaw = opts.voices !== undefined ? opts.voices
    : opts.voiceCultures !== undefined ? opts.voiceCultures
    : opts.installedVoices !== undefined ? opts.installedVoices
    : opts.voiceList
  if (voicesRaw === undefined || voicesRaw === null) return { voice: '', speak: true }
  const entries = normalizeInstalledVoices(voicesRaw)
  if (entries.length === 0) return { voice: '', speak: false }
  if (!entries.some((e) => e.culture)) return { voice: '', speak: true }
  const locale = opts.locale !== undefined ? opts.locale
    : opts.effectiveLanguage !== undefined ? opts.effectiveLanguage
    : opts.language !== undefined ? opts.language : 'zh'
  const picked = pickVoiceForLocale(entries, locale)
  return picked ? { voice: picked, speak: true } : { voice: '', speak: false }
}
export const gateTtsVoice = resolveTtsVoice
export const resolveTtsGate = resolveTtsVoice

async function listInstalledVoicesWithCulture() {
  const now = Date.now()
  if (cachedVoiceCultures && now - cachedVoiceCulturesAt < VOICE_CACHE_TTL_MS) {
    lastVoiceListError = cachedVoiceListError
    return cachedVoiceCultures
  }
  if (voiceCultureInflight) return voiceCultureInflight
  voiceCultureInflight = (async () => {
    try {
      const cultureResult = await runSpeakList('-ListCulture')
      const parsed = normalizeInstalledVoices(cultureResult && cultureResult.lines)
      if (parsed.some((v) => v.culture)) {
        cachedVoiceCultures = parsed
        cachedVoiceCulturesAt = Date.now()
        cachedVoiceListError = summarizeVoiceListResult(cultureResult).error
        lastVoiceListError = cachedVoiceListError
        return parsed
      }
      // 失败回退旧列表（纯名、culture 未知）：门控按「无文化信息」fail-open，TTL 内不重复 spawn。
      const fallbackResult = await listVoices()
      const fallbackLines = fallbackResult && Array.isArray(fallbackResult.lines) ? fallbackResult.lines : []
      const fallback = fallbackLines.map((name) => ({ name, culture: '' }))
      cachedVoiceCultures = fallback
      cachedVoiceCulturesAt = Date.now()
      cachedVoiceListError = summarizeVoiceListResult(fallbackResult).error
      lastVoiceListError = cachedVoiceListError
      return fallback
    } catch {
      lastVoiceListError = cachedVoiceCultures ? cachedVoiceListError : 'exit-null'
      return cachedVoiceCultures || []
    } finally {
      voiceCultureInflight = null
    }
  })()
  return voiceCultureInflight
}

/**
 * 外部旁路音频的互斥策略（纯函数，便于单测，P2-7）。
 * 旧实现把「自定义音/循环 wav」与「语音播报」两个旁路 job 各自 unref 并行 spawn：
 * 用户同时开启两者时会两段声音叠在一起、互相盖住。产品契约（与 client 设置页文案一致）：
 * **语音播报优先** —— 同时可用时只播 TTS，自定义音让位。
 * 为什么不让自定义音先播、TTS 后播：play-file.ps1 固定 Start-Sleep 5s 才退出，串行会把
 * 语音推迟 5 秒，比少播一段提示音更糟。
 * @param {{audioFile?: string, ttsText?: string, ttsVoice?: string, voices?: Array, locale?: string}} opts
 * 音色门控（P2）：未显式选音且传入带 culture 的已装音色列表时，无文化匹配音色则 speak=false。
 * @returns {{playFile: boolean, speak: boolean, suppressedFile: boolean}}
 */
// 旁路音频文件可用性校验（C1 第 2 轮 F2）：toast 是否为旁路静音，取决于文件真的能播，
// 不能只看 existsSync——.txt/名为 dir.wav 的目录都能通过存在性检查、播放时才失败，
// 那时 toast 已被静音，通知就完全无声。校验：真实文件、非空、扩展白名单（与 play-file.ps1 一致）、
// 关键格式做魔数嗅探（wav=RIFF/WAVE、mp3=ID3 或帧同步、m4a=ftyp、flac=fLaC、
// wma=ASF GUID、aac=ADTS 同步/ID3/ftyp）。死角审查补：25MB 上限、符号链接拒绝
//（映射死网盘/junction 指向死 UNC 时同步 stat 可冻住事件循环数十秒）。
// 无头裸 AAC 无法可靠解码，按无效回退默认音。任何异常一律 false（回退 toast 默认音）。
const PLAYABLE_AUDIO_EXTS = new Set(AUDIO_EXTENSIONS)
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
  if (ext === '.ogg' || ext === '.opus') return s4(0) === 'OggS'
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
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(TIMEOUT), 3000)
          timer?.unref?.()
        }),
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
    let timedOut = false
    const openPromise = fsp.open(p, 'r')
    openPromise.then((h) => { if (timedOut) h.close().catch(() => {}) }, () => {})
    const opened = await withTimeout(openPromise)
    if (opened === TIMEOUT || !opened) {
      timedOut = true
      handle = null
      return false
    }
    handle = opened
    const head = Buffer.alloc(16)
    const readRes = await withTimeout(handle.read(head, 0, 16, 0))
    if (readRes === TIMEOUT || !readRes || !readRes.bytesRead) return false
    return playableHeadOk(ext, head, readRes.bytesRead)
  } catch {
    return false
  } finally {
    if (handle) { try { await handle.close() } catch { /* ignore */ } }
  }
}

export function planExternalAudio({ audioFile, ttsText, ttsVoice, explicitVoice, voice, voices, voiceCultures, installedVoices, locale, effectiveLanguage, language } = {}) {
  let speak = typeof ttsText === 'string' && ttsText.length > 0
  if (speak) {
    const voicesRaw = voices !== undefined ? voices : voiceCultures !== undefined ? voiceCultures : installedVoices
    const gateLocale = locale !== undefined ? locale : effectiveLanguage !== undefined ? effectiveLanguage : language
    const explicit = [explicitVoice, ttsVoice, voice].find((v) => typeof v === 'string' && v.trim()) || ''
    if (!explicit && voicesRaw !== undefined) {
      speak = resolveTtsVoice({ voices: voicesRaw, locale: gateLocale }).speak
    }
  }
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
// 清掉上次进程异常退出留下的 toast 脚本/动作临时文件（审计 #21）。只删 24 小时前的，
// 避免误删同机另一个实例正在解析的文件。
function cleanupStaleToastScripts() {
  if (runtimePlatform !== 'win32') return
  try {
    const dir = resolveActionTempDir({ platform: runtimePlatform })
    // toast 临时脚本 + PowerShell 探针临时脚本（2026-11-30 复核顺手项）：
    // 两者都是 24h 前遗留就清掉；探针脚本正常路径会在 finally 里删，进程被杀才会残留。
    // dsh-notify-action.json.tmp.<pid>：handler 原子写动作文件的中间产物，进程崩溃才会留下。
    const staleName = /^dsh-notification-(?:toast-\d+-[a-z0-9]+|psprobe-\d+)-[a-f0-9-]{8,36}\.ps1$/
    const staleActionTmp = /^dsh-notify-action\.json\.tmp\./
    for (const name of readdirSync(dir)) {
      if (!staleName.test(name) && !staleActionTmp.test(name)) continue
      const p = join(dir, name)
      try {
        if (Date.now() - statSync(p).mtimeMs > 86400000) unlinkSync(p)
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

// 收子进程输出：PowerShell 5.1 的中文报错是**系统 ANSI（GBK）**编码，直接按 UTF-8 解会变成一堆 ◆◆。
// 解码实现统一放在 bytes-decode.js（toast 的 stderr 与探针的 stdout/stderr 共用一份，P2-8）。

// 有界并发队列：toast 投递是 spawn 一个 PowerShell，进程启动不便宜。多会话同时爆发
// （一个 turn 结束、多个子代理/审批齐响）时不能无上限地起进程。上限内直接跑，满了排队。
// 纯逻辑、可单测；clear() 供卸载时丢弃排队项（正在跑的由子进程自身超时收尾）。
export function createLimiter(max = 4) {
  const limit = Number.isFinite(max) && max >= 1 ? Math.floor(max) : 1
  let running = 0
  const queue = []
  function next() {
    if (running >= limit) return
    const entry = queue.shift()
    if (!entry) return
    running += 1
    entry.start()
  }
  return {
    get running() { return running },
    get pending() { return queue.length },
    get limit() { return limit },
    run(task) {
      return new Promise((resolve, reject) => {
        const entry = {
          start: () => {
            Promise.resolve()
              .then(task)
              .then(resolve, reject)
              .finally(() => { running -= 1; next() })
          },
          // clear() 的结算方式：排队项永远不会开始，用约定结果 resolve（不 reject），
          // 调用方无需额外 catch，也不会产生 unhandledRejection。
          abort: () => resolve({ ok: false, code: null, aborted: true }),
        }
        queue.push(entry)
        next()
      })
    },
    // 卸载/热重载时丢弃排队项：每一项都必须 settle，否则等待中的 Promise 永久挂起。
    clear() {
      while (queue.length) {
        const entry = queue.shift()
        try { entry.abort() } catch { /* ignore */ }
      }
    },
  }
}
const TOAST_MAX_CONCURRENCY = 4
const toastLimiter = createLimiter(TOAST_MAX_CONCURRENCY)

// 跑一次 toast 脚本：优先用静态 send-toast.ps1（cwd=插件目录），缺失时回退
// 「写临时脚本 + 执行 + 清理」。抽出来是为了一处管理脚本路径与 stderr 收集。
async function runToastScript(scriptText, env) {
  let scriptPath
  let tempScript = false
  try {
    // 🔴 静态脚本优先（纯 ASCII 无 BOM，PS 5.1 不会按 GBK 误解码）。只有脚本内容不是
    //    当前的 TOAST_SCRIPT（未来变体）或文件缺失时才退回临时脚本。
    // 🔴 临时脚本每次用独立文件名（审计 #3）：共用文件名时后一条会截断前一条正在被
    //    PowerShell 解析的脚本，先退出的 finally 又会删掉后一条还要用的文件。
    // 🔴 PS 5.1 无 BOM + 非 ASCII 会按 GBK 解码，临时脚本必须写 UTF-8 BOM。
    if (scriptText === TOAST_SCRIPT && existsSync(SEND_TOAST_SCRIPT)) {
      scriptPath = SEND_TOAST_SCRIPT
    } else {
      scriptPath = join(
        resolveActionTempDir({ platform: runtimePlatform }),
        `dsh-notification-toast-${process.pid}-${Date.now().toString(36)}-${randomUUID()}.ps1`,
      )
      writeFileSync(scriptPath, '\uFEFF' + scriptText, { encoding: 'utf8', flag: 'wx' })
      tempScript = true
    }
    const child = spawn(
      POWERSHELL_EXE,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      {
        env, // 最小环境白名单（见 psEnv）
        // cwd 用插件目录而不是 %TEMP%：TEMP 目录用户可写，cd 在那里会让裸名可执行文件
        // 有被同名假 exe 劫持的面（C1-2 F2 的同类问题）；插件目录是安装目录、可信。
        cwd: PLUGIN_DIR,
        // 2026-11-29：原来 stdio:'ignore' 把 PowerShell 的报错整个吞掉，"没弹"永远查不出原因。
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
      },
    )
    const stderrChunks = []
    let stderrBytes = 0
    try {
      // 与 runPsFile 同一手法：先累积原始 Buffer，进程结束后一次 decode，并限制尾部 <=16 KB 防内存无限增长。
      // 按 chunk 单独 decode 会把跨 chunk 的 GBK/UTF-8 多字节字符劈成替换符。
      child.stderr.on('data', (d) => {
        const buf = Buffer.isBuffer(d) ? d : Buffer.from(String(d))
        if (!buf.length) return
        stderrChunks.push(buf)
        stderrBytes = trimChunkTail(stderrChunks, stderrBytes + buf.length, TOAST_STDERR_MAX_BYTES)
      })
    } catch { /* ignore */ }
    const result = await new Promise((resolve) => {
      // 超时必须杀掉子进程：否则 PowerShell 与临时脚本会一直挂着（C1-1）
      const timer = setTimeout(() => {
        try { child.kill() } catch { /* ignore */ }
        resolve({ ok: false, code: null, timeout: true })
      }, 15000)
      timer?.unref?.()
      child.on('error', (e) => { diag('spawn error: ' + e.message); clearTimeout(timer); resolve({ ok: false, code: null, error: e.message }) })
      // 'close' 而非 'exit'：exit 先于 stdio 关闭结算会丢尾部 stderr chunk（死角审查 P3-2）
      child.on('close', (code) => { diag('spawn exit code=' + code); clearTimeout(timer); resolve({ ok: code === 0, code }) })
    })
    result.stderrTail = decodeBytes(Buffer.concat(stderrChunks)).slice(-2000)
    return result
  } catch (e) {
    return { ok: false, code: null, error: String(e?.message || e), stderrTail: String(e?.message || e).slice(0, 800) }
  } finally {
    if (tempScript && scriptPath) {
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
  // WS-2：非 winrt 通道直接路由（绝不触碰 Windows toast / PowerShell）。
  if (activeChannel !== 'winrt') {
    return deliveryApi.deliverCrossPlatform({ kind: opts.kind || 'success', title, subtitle, body }, opts)
  }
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
    ...(opts.tag ? { DSH_TOAST_TAG: String(opts.tag).slice(0, 64) } : {}),
    ...(opts.group ? { DSH_TOAST_GROUP: String(opts.group).slice(0, 64) } : {}),
    // 关闭时连变量都不写入，保证默认态 env 与改动前一致
    ...(actionsXml ? { DSH_TOAST_ACTIONS: toUnicodeEscapes(actionsXml) } : {}),
  })
  // 整个函数体都在 try 里：任何同步抛错（含 spawn 本身）都不能冲进 cordis fiber，
  // 否则 Host 会 fatal load failure（已踩两次坑：inject 缺失、subprocess spec 形状）。
  try {
    diag('deliver spawn: ' + title.slice(0, 60))
    const result = await toastLimiter.run(() => runToastScript(TOAST_SCRIPT, env))
    // 卸载/热重载时排队项被 clear() 结算为 aborted：这不是一次真实投递，
    // 不更新 lastDelivery/failStreak，直接把约定结果还给调用方。
    if (result && result.aborted) return result
    // 兜底重试已取消（2026-11-29）：脚本不再现场编译 C#，同样的脚本再跑一次不会变好。
    // 2026-11-30 再钉一次：即使未来恢复"脚本编译/执行类错误"的兜底，也**绝不为退出码 3
    // （Windows 明确禁用、脚本在 Show 前主动退出）回退**——那是确定性失败，重试只会再被拒，
    // 还会把静默丢弃伪装成投递成功。lastDelivery.suppressed 让界面/诊断能直接看出这一层。
    const suppressed = isSuppressedDelivery(result)
    const suppressedSetting = suppressed ? parseSuppressedSetting(result.stderrTail || '') : null
    lastDelivery = {
      at: Date.now(), kind: 'toast', ok: result.ok, code: result.code, aumid, suppressedSetting,
      stderr: (result.stderrTail || '').slice(0, 800), fallback: false, suppressed,
      // 死角审查 P3-1：超时必须透传给界面/健康判定，否则 code=null 会被误归因成"PowerShell 无法启动"
      timeout: Boolean(result.timeout),
      // spawn 级错误（ENOENT/EACCES/被策略拦）的原文：排障时不能丢
      error: (result.error ? String(result.error) : '').slice(0, 300),
    }
    result.suppressed = suppressed // 返回值自带归因字段，调用方（如 /test）不读全局单槽防张冠李戴
    result.suppressedSetting = suppressedSetting
    result.aumid = aumid
    // 证据面：成功清零、失败累加；spawn 层面直接失败（找不到 powershell / 被拦）时记下来，
    // 免得自检还去跑注册脚本、然后报一堆误导性的错误。
    // P2-9：投递成功本身就证明 PowerShell 可用 → 恢复 psOk（并记时间供 30s 限频逻辑使用）。
    // _keepFailStreak：旁路音频失败后的"默认音重投"不是一次新的用户可见投递，
    // 不能把主投递刚累加的失败计数清零/再加一（否则健康判定被重投掩盖或放大）。
    if (!opts._keepFailStreak) {
      if (result.ok) { failStreak = 0; psOk = true; psOkAt = Date.now() } else { failStreak += 1 }
    }
    if (!result.ok && result.code === null && !opts._keepFailStreak) {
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
    // 旁路音频（TTS/自定义音）只在 toast 真的走了 Show 之后再启动：
    // Windows 明确拒发（exit 3）时用户根本看不到通知，此时再放语音/音效只会让人莫名其妙。
    if (!suppressed) {
      deliveryApi.spawnExternalAudio(opts, (why) => {
        // 旁路播放失败且 toast 已被静音（fallbackAudio 存在）时，用默认音效重投一条，
        // 避免通知完全无声。重投不带 audioFile/tts（不会再触发旁路），actionsXml 原样
        // 复用（令牌仍在库里，点任意一条都能兑现，兑现后另一条的票自动失效）。
        if (!opts.fallbackAudio || opts._fallbackDone) return
        // 重投前复核现场：卸载/关总开关/进入静音或免打扰会话/审批已裁决，都不该再弹。
        if (applyDisposed || !enabled) return
        const now = Date.now()
        if (QUIET_DAYS.length
          ? (isQuietNow(now, QUIET_START, QUIET_END, QUIET_DAYS) || isSnoozed(now, snoozeUntil))
          : (isQuietNow(now, QUIET_START, QUIET_END) || isSnoozed(now, snoozeUntil))) return
        if (typeof opts.sessionId === 'string' && (MUTED_SESSIONS.includes(opts.sessionId) || isSessionOrWorkspaceMuted(opts.sessionId))) return
        if (opts._approvalKey && !pendingApprovals.has(opts._approvalKey)) return
        actionDiag('external audio failed (' + why + '), redelivering toast with default sound')
        void deliver(title, subtitle, body, {
          ...opts, audio: opts.fallbackAudio, audioFile: undefined, tts: undefined,
          _fallbackDone: true, _keepFailStreak: true,
        })
      })
    }
    return result
  } catch (e) {
    diag('deliver FAILED: ' + (e?.message || String(e)))
    lastDelivery = { at: Date.now(), kind: 'toast', ok: false, code: null, aumid, stderr: String(e?.message || e).slice(0, 800) }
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
// 红队 H-1/F1：shortcut 缓存最多只桥接一次漏检。第二次连续漏检就如实报告缺失，
// 既不无限期掩盖真实删除，也不因为固定 TTL 小于自检间隔而让防误报保护永不生效。
let shortcutCacheReused = false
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
let startupReady = Promise.resolve()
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
  if (activeChannel !== 'winrt') {
    identity = { mode: 'none', aumid: null, source: '', zeroWrites: true, matched: 'non-winrt' }
    identityResolvedAt = Date.now()
    return identity
  }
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
// F2：探针失败定格的 none（probe-failed）超过 30s 后允许重探一次——重置回 unknown
// 初始形态并清掉旧的 identityReady promise，走下面既有的 resolveIdentity 路径
// （含 3s race 上限不变）。探针成功选出的 own/host/none 永不重探（纯函数判定）。
async function ensureIdentity() {
  if (activeChannel !== 'winrt') return identity
  if (shouldReprobeIdentity({ mode: identity.mode, matched: identity.matched, resolvedAt: identityResolvedAt, now: Date.now() })) {
    identity = { mode: 'unknown', aumid: OWN_AUMID, source: '', zeroWrites: false, matched: 'none' }
    identityReady = null
  }
  if (identity.mode !== 'unknown') return identity
  if (!identityReady) identityReady = resolveIdentity('lazy')
  await withBoundedTimeout(identityReady, 3000, identity)
  return identity
}

function deliveryLog(line) {
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return // 测试期不写生产日志
  try { appendFileSync(DELIVERY_LOG, `[${new Date().toISOString()}] ${line}\n`, 'utf8') } catch { /* ignore */ }
}

export function formatAuditLine({ at, kind, sid, result, reason } = {}) {
  const t = new Date(at || Date.now()).toISOString()
  // 控制字符（含 ESC）一律去掉：审计行是纯文本日志，不能让 ANSI 序列污染终端/日志（红队 H-2）。
  const sidSafe = String(sid || '-').replace(/[\s\u0000-\u001f\u007f]+/g, '').slice(0, 40) || '-'
  const reasonSafe = reason ? ' reason=' + String(reason).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80) : ''
  return `[${t}] kind=${kind || '-'} sid=${sidSafe} result=${result || '-'}${reasonSafe}`
}
function auditLine(kind, sid, result, reason) {
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return // 测试期不写生产审计行
  try { appendFileSync(AUDIT_LOG, formatAuditLine({ kind, sid, result, reason }) + '\n', 'utf8') } catch { /* ignore */ }
}

// 抑制类审计行窗内去重（M3）：失败循环 ~5次/秒时逐条落盘会把审计文件撑爆（轮转只在启动时查）。
// 同 (sid,result) 60 秒窗内首条照常写、其余只计数；窗过期后下一次抑制先补一行汇总
// （reason 带被吞条数，审计里可找回），再开新窗写本条。窗口锚定首条、被吞不续窗
// （照 render-error 先例）。计数 Map 设上限 1024，超限先剪过期再删最旧。
const suppressedAudit = new Map() // sid|result -> { at:number, count:number, kind, sid, result }
const SUPPRESSED_AUDIT_WINDOW_MS = 60 * 1000
const SUPPRESSED_AUDIT_CAP = 1024
function flushSuppressedAuditEntry(key, entry) {
  if (!entry || !entry.count) return
  const idx = String(key).lastIndexOf('|')
  const entrySid = entry.sid !== undefined ? entry.sid : (idx >= 0 ? String(key).slice(0, idx) : '')
  const entryResult = entry.result !== undefined ? entry.result : (idx >= 0 ? String(key).slice(idx + 1) : '')
  auditLine(entry.kind, entrySid, entryResult, 'suppressed x' + entry.count + ' in prior 60s window')
}
function flushSuppressedAuditForSid(sid) {
  // 键含 kind（红队 A2），不能再按 sid|result 拼键查找：直接按 entry 里的 sid 匹配。
  const target = String(sid || '')
  for (const [key, entry] of [...suppressedAudit]) {
    const entrySid = entry && entry.sid !== undefined ? String(entry.sid) : ''
    if (entrySid !== target) continue
    flushSuppressedAuditEntry(key, entry)
    suppressedAudit.delete(key)
  }
}
function flushAllSuppressedAudit() {
  for (const [k, v] of [...suppressedAudit]) flushSuppressedAuditEntry(k, v)
}
function auditSuppressed(kind, sid, result, reason) {
  const now = Date.now()
  // 去重键必须含 kind（红队 A2）：不同 kind 的同名抑制结果各自计数、互不吞行。
  const key = String(kind || '') + '|' + String(sid || '') + '|' + String(result || '')
  const entry = suppressedAudit.get(key)
  if (entry && entry.at <= now && now - entry.at < SUPPRESSED_AUDIT_WINDOW_MS) {
    entry.count++
    return
  }
  if (entry && entry.count > 0) {
    // 汇总行用 entry 自己的 kind/sid/result，而不是本次调用的（红队 A2）。
    flushSuppressedAuditEntry(key, entry)
  }
  if (!entry) {
    if (suppressedAudit.size >= SUPPRESSED_AUDIT_CAP) {
      for (const [k, v] of [...suppressedAudit]) if (!(v.at <= now && now - v.at < SUPPRESSED_AUDIT_WINDOW_MS)) { flushSuppressedAuditEntry(k, v); suppressedAudit.delete(k) }
      while (suppressedAudit.size >= SUPPRESSED_AUDIT_CAP) {
        const oldest = suppressedAudit.keys().next().value
        if (oldest === undefined) break
        flushSuppressedAuditEntry(oldest, suppressedAudit.get(oldest))
        suppressedAudit.delete(oldest)
      }
    }
    suppressedAudit.set(key, { at: now, count: 0, kind, sid: String(sid || ''), result: String(result || '') })
  } else {
    suppressedAudit.delete(key)
    suppressedAudit.set(key, { at: now, count: 0, kind, sid: String(sid || ''), result: String(result || '') })
  }
  auditLine(kind, sid, result, reason)
}

// 跑一个 ps1，收 stdout/stderr/退出码。超时就 kill，绝不让自检把 Host 挂住。
// 每个 PowerShell 子进程都用的干净环境：最小 Windows 系统白名单（不再整份透传 process.env）。
// 为什么：DSH 进程里带着 API Key / Token 等凭据，整份透传给 PowerShell（以及它再拉起的
// 一切子进程）等于把凭据暴露给每次通知投递。只保留跑脚本真正需要的系统变量。
// 按 key.toUpperCase() 大小写无关查找/复制/剥离：Windows 环境变量名不区分大小写，
// 只删小写键名（旧实现）在 Path/Lib 之类混合大小写下会漏。
const PS_ENV_ALLOWLIST = Object.freeze([
  'SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'LOCALAPPDATA', 'APPDATA', 'ProgramData',
  'USERPROFILE', 'PATHEXT', 'COMSPEC', 'PROCESSOR_ARCHITECTURE', 'SESSIONNAME', 'USERNAME',
  'USERDOMAIN', 'SystemDrive', 'HOMEDRIVE', 'HOMEPATH', 'NUMBER_OF_PROCESSORS', 'OS',
  'DSH_NOTIFICATION_NO_TOAST', 'DSH_NOTIFICATION_NO_AUTOREG', 'DSH_NOTIFICATION_STATE_DIR', 'DSH_NOTIFICATION_CHANNEL',
])
const PS_ENV_STRIP = Object.freeze(['LIB', 'INCLUDE', 'LIBPATH', 'CL', '_CL_'])
function psEnv(extra = {}) {
  const e = {}
  for (const wanted of PS_ENV_ALLOWLIST) {
    const upper = wanted.toUpperCase()
    for (const key of Object.keys(process.env)) {
      if (key.toUpperCase() !== upper) continue
      if (process.env[key] !== undefined) e[key] = process.env[key]
      break
    }
  }
  for (const [k, v] of Object.entries(extra || {})) {
    if (v !== undefined) e[k] = v
  }
  for (const k of Object.keys(e)) {
    if (PS_ENV_STRIP.includes(k.toUpperCase())) delete e[k]
  }
  return e
}

const activeProbeChildren = new Set()
function trackProbeChild(child) {
  if (!child) return () => {}
  activeProbeChildren.add(child)
  let removed = false
  const untrack = () => {
    if (removed) return
    removed = true
    activeProbeChildren.delete(child)
  }
  child.once?.('close', untrack)
  child.once?.('exit', untrack)
  child.once?.('error', untrack)
  return untrack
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
      if (typeof trackProbeChild === 'function') trackProbeChild(child)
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
        const buf = Buffer.isBuffer(d) ? d : Buffer.from(String(d))
        if (!buf.length) return
        outChunks.push(buf)
        outBytes += buf.length
      })
      child.stderr.on('data', (d) => {
        if (errBytes >= ERR_MAX_CHARS * 4 + 4) return
        const buf = Buffer.isBuffer(d) ? d : Buffer.from(String(d))
        if (!buf.length) return
        errChunks.push(buf)
        errBytes += buf.length
      })
    } catch { /* ignore */ }
    child.on('error', (e) => { clearTimeout(timer); finish((t) => ({ code: -1, out: t.out, err: t.err + '\n' + String(e?.message || e) })) })
    child.on('close', (code) => { clearTimeout(timer); finish((t) => ({ code, out: t.out, err: t.err })) })
  })
}

// 读取 HTTP 请求体（9 条 POST 路由共用）。旧实现是 `raw += chunk`（字符串拼接）：
// ① 按 UTF-16 字符数计长度，多字节 UTF-8 正文的实际字节数被低估，上限形同虚设；
// ② chunk 是 Buffer，`raw += chunk` 隐式 toString('utf8')，多字节字符跨 chunk 时会被劈成替换符。
// 现在按 Buffer 累计字节、超限立即停止接收（返回 tooLarge，由路由回 413），结束时一次性 UTF-8 解码。
// 永不 reject：路由只需要 { ok, tooLarge, text }。
function readJsonBody(req, maxBytes = 65536) {
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : 65536
  return new Promise((resolve) => {
    const chunks = []
    let bytes = 0
    let done = false
    const finish = (result) => {
      if (done) return
      done = true
      resolve(result)
    }
    try {
      req.on('data', (chunk) => {
        if (done) return
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
        bytes += buf.length
        if (bytes > limit) {
          // 不 destroy：destroy 会复位 socket，路由随后写的 413 可能根本发不出去。
          // 只标记超限并停止缓存；后续 chunk 继续被本监听器消费（drain），由路由回 413。
          finish({ ok: false, tooLarge: true, text: '' })
          return
        }
        chunks.push(buf)
      })
      req.on('end', () => finish({ ok: true, tooLarge: false, text: Buffer.concat(chunks).toString('utf8') }))
      req.on('error', () => finish({ ok: false, tooLarge: false, text: '' }))
      req.on('close', () => finish({ ok: false, tooLarge: false, text: '' }))
    } catch {
      finish({ ok: false, tooLarge: false, text: '' })
    }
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
        resolveActionTempDir({ platform: runtimePlatform }),
        `dsh-notification-psprobe-${process.pid}-${randomUUID()}.ps1`,
      )
      // 与真实投递一致：PS 5.1 读无 BOM 脚本会按 ANSI 解码，这里写 BOM 保证形态相同
      writeFileSync(scriptPath, '\uFEFF' + PS_PROBE_SCRIPT, { encoding: 'utf8', flag: 'wx' })
      child = spawn(POWERSHELL_EXE, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
        windowsHide: true, stdio: 'ignore', env: psEnv(),
      })
      trackProbeChild(child)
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
    timer?.unref?.()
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
      trackProbeChild(child)
    } catch (e) {
      resolve({ ok: false, why: String(e?.message || e).slice(0, 120) })
      return
    }
    const timer = setTimeout(() => { try { child.kill() } catch { /* ignore */ } resolve({ ok: false, why: 'timeout' }) }, timeoutMs)
    timer?.unref?.()
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, why: String(e?.message || e).slice(0, 120) }) })
    child.on('exit', (code) => { clearTimeout(timer); resolve({ ok: code === 0, why: code === 0 ? '' : 'exit ' + code }) })
  })
}

// 执行一组注册表修复；返回 {ok:[...], failed:[...]}，交给界面说人话。
async function applyRegFix(mode) {
  // 测试模式绝不写注册表（否则跑一次测试就改了本机真实配置）
  if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') return { ok: [], failed: [], skipped: true }
  if (activeChannel !== 'winrt') return { ok: [], failed: [], skipped: true }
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

// 纯函数（红队 H-1/M22/F1）：探针瞬时漏检时是否可复用上次的 shortcut。
// 只有「本次没探到、上次有、本次无自身错误、还没复用过的、身份没变」才复用；
// 同一缓存值最多桥接一次漏检，第二次连续缺失就如实报告，让真实删除走修复路径。
export function shouldReuseProbeShortcut({
  parsedShortcut, parsedError, prevShortcut, alreadyReused, prevAumid, currentAumid,
} = {}) {
  if (parsedShortcut || !prevShortcut || parsedError || alreadyReused) return false
  if (prevAumid && currentAumid && prevAumid !== currentAumid) return false
  return true
}

/**
 * F5：判断本次只读探针结果是否可用（可采信并覆盖缓存）。
 * - 必须含字符串 setting；合法 'Unknown'（无 error、未超时）也是有效新数据，不能当坏数据退回陈旧缓存。
 * - error 或 timedOut 是合成失败态，不可覆盖缓存。
 */
export function isUsableProbeState(fresh) {
  return Boolean(fresh) && typeof fresh === 'object' && !fresh.error && fresh.timedOut !== true && typeof fresh.setting === 'string'
}

// aumidOverride：只探指定身份、不改模块级 identity（宿主回退确认时用）。
async function probeNotificationState(aumidOverride) {
  // 死角审查 P3-9：顺带复清 >24h 的残留临时脚本（过去只在 apply 跑一次，长运行进程永不复清）
  cleanupStaleToastScripts()
  const probeAumid = typeof aumidOverride === 'string' && aumidOverride ? aumidOverride : activeAumid()
  // -Aumid：探针要检查"当前实际使用的这个身份"的开关与快捷方式，不再写死 DshNotification。
  const run = await runPsFile(STATE_SCRIPT, ['-Aumid', probeAumid], 20000)
  const parsed = extractJson(run.out)
  if (!parsed) {
    // 2026-11-30 用户模拟复核 P1-4：超时（kill 后 code=null + err 里带 (timeout)）必须与
    // "身份未注册"区分开。慢机/大开始菜单下探针可能正常超时，旧逻辑返回 shortcut:null 的
    // 合成 state → health 报 no_identity、还去跑注册脚本，用户被引向错误方向。
    const timedOut = run.code === null && /\(timeout\)/.test(String(run.err || ''))
    const rawErr = (run.err || run.out || 'probe produced no output').replace(/\s+/g, ' ').slice(0, 200)
    return {
      aumid: probeAumid, shortcut: null, setting: 'Unknown', protocolOk: false,
      timedOut,
      error: timedOut ? 'probe-timeout' : rawErr,
    }
  }
  if (run.err && run.err.trim()) diag('probe stderr: ' + run.err.replace(/\s+/g, ' ').slice(0, 200))
  // Tier-1 防误报：探针完整跑完却漏检 shortcut（COM 扫描忙时瞬时漏检）时，
  // 若上一次已知有快捷方式且本次探针无自身错误，沿用上次值，避免闪现假的
  // 「通知身份还没注册」横幅。真实删除会在后续探针持续缺失时经自动修复路径暴露。
  if (parsed.shortcut) shortcutCacheReused = false
  if (shouldReuseProbeShortcut({
    parsedShortcut: parsed.shortcut,
    parsedError: parsed.error,
    prevShortcut: selfState?.state?.shortcut,
    alreadyReused: shortcutCacheReused,
    prevAumid: selfState?.state?.aumid,
    currentAumid: probeAumid,
  })) {
    parsed.shortcut = selfState.state.shortcut
    shortcutCacheReused = true
    diag('probe shortcut reused from cache (transient miss suspected; next consecutive miss will be reported)')
  }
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
  // 单个 async 生命周期内串行执行：补跑的修复全部跑完才清 selfRunning，
  // 返回**最后一次**（修复后）的结果。旧实现把补跑挂在 .then 里，后完成的旧结果
  // 会覆盖新结果，而且 finally 先于补跑清锁，第三个调用者又能插进来。
  const run = async () => {
    try {
      let result = await runSelfCheck(trigger)
      while (selfQueuedRepair) {
        selfQueuedRepair = false
        result = await runSelfCheck('repair')
      }
      return result
    } finally {
      selfQueuedRepair = false
    }
  }
  // 防 dispose 重入误清锁：finally 只清"自己"那一个 promise。卸载会先置 selfRunning = null，
  // 旧生命周期结束时不能把新生命周期刚设的锁清掉。
  const p = run().finally(() => { if (selfRunning === p) selfRunning = null })
  selfRunning = p
  return p
}

async function runSelfCheck(trigger) {
  if (activeChannel !== 'winrt') { setSyntheticNonWinrtState(trigger); return selfState }
  const epoch = applyEpoch
  // 身份先定下来：探针、投递、注册决策全部依赖"当前用的是哪个 AUMID"。
  await ensureIdentity()
  if (lifecycleStale(epoch)) return selfState
  if (!AUTOREG) {
    psOk = null // 合成态不代表真实探针结论：清掉残留 psOk，避免 health 先报 powershell_blocked 盖过 test_mode
    const state = { aumid: activeAumid(), setting: 'Unknown', shortcut: null, protocolOk: false, testMode: true, error: 'autoreg-disabled' }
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
  if (lifecycleStale(epoch)) return selfState
  if (psOk === false) {
    const state = { aumid: activeAumid(), setting: 'Unknown', shortcut: null, protocolOk: false, error: 'powershell-blocked' }
    selfState = { state, repair: { done: [], at: Date.now(), trigger, psBlocked: true } }
    selfCheckAt = Date.now()
    deliveryLog('selfcheck aborted: powershell not spawnable')
    return selfState
  }
  let state = await probeNotificationState()
  if (lifecycleStale(epoch)) return selfState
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
    // 直接用自己的 AUMID 探（aumidOverride），**不在 await 期间改模块级 identity**：
    // 旧实现先临时写 mode:'none'，探针在飞时并发的投递/状态读取都会拿到错误身份；
    // 确认结果可用后才真正覆盖，瞬态超时/失败绝不让 mode 被锁死成 none。
    const ownState = await probeNotificationState(OWN_AUMID)
    if (lifecycleStale(epoch)) return selfState
    const prevState = state
    state = ownState
    if (!ownState || ownState.timedOut === true || ownState.error) {
      deliveryLog('host fallback probe unusable (' + String((ownState && (ownState.error || (ownState.timedOut ? 'timeout' : ''))) || 'no state') + ') -> keep previous identity')
      if (abortOnTimeout(state)) return selfState // 超时仍中止本轮（合成 state 不能拿去跑注册脚本）
      state = prevState // 非超时的失败：继续用上一份可用状态（identity 从未被改动）
    } else if (state.shortcut && String(state.setting) !== 'NoIdentity') {
      // 复核 V1：如果自有身份**其实已经注册过**（快捷方式在、系统并非 NoIdentity），身份必须如实变回 own。
      // 否则 identity 定格在 {mode:'none',aumid:null}：activeAumid 退回自己的身份、通知能发，
      // 但状态行会显示"没有找到可用的通知身份"，与绿色"通知正常"自相矛盾。
      identity = { ...identity, mode: 'own', aumid: OWN_AUMID, zeroWrites: false, matched: 'host-disabled-fallback-existing' }
      deliveryLog('host fallback: own identity already registered -> mode=own')
    } else {
      // 自有身份确实不可用（探针可用但没有快捷方式/NoIdentity）：才定格为 none，
      // 后续 decideRepairs 会去注册我们自己的身份。
      identity = {
        ...identity, mode: 'none', aumid: null, zeroWrites: false,
        matched: 'host-disabled-fallback', source: identity.source,
        reason: '宿主通知身份不可用（' + String(state.setting || 'Unknown') + '），改用本插件自己的身份',
      }
    }
  }
  // 系统把本应用的通知关掉了？这个开关在 HKCU 下，插件自己就能打开 —— 不必让用户去设置页找。
  // （2026-11-29 起 regfix 的 'app' 模式同时补 ShowBanner=1：横幅被关掉时通知只进通知中心、
  //   屏幕上看不到，这是用户报"没弹"最常见的一种。）
  // 🔴 只在"这个身份是我们自己的"时才自动改；宿主身份的开关绝不代用户翻动。
  // 🔴 enabled 必须严格尊重：插件自己关着时绝不写 HKCU 注册表（旧代码的 banner 分支漏了这个判断）。
  // 横幅（ShowBanner=0）只在用户手动点「自动修复」（trigger='repair'）时才改：有人就是只要
  // 通知中心、不要横幅，常规自检静默改写等于抹掉用户的主动选择（与 regfix.shouldAutoFix 同策略）。
  if (identity.mode !== 'host') {
    const needApp = shouldAutoFix(state, { enabled })
    const needBanner = enabled && trigger === 'repair' && state.appShowBanner === 0
    if (needApp || needBanner) {
      if (lifecycleStale(epoch)) return selfState
      const fix = await applyRegFix(needApp ? 'app' : 'banner')
      if (lifecycleStale(epoch)) return selfState
      if (fix.ok.length) done.push(needApp ? 'osapp' : 'banner')
      state = await probeNotificationState()
      if (lifecycleStale(epoch)) return selfState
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
      if (lifecycleStale(epoch)) return selfState
      const run = await runPsFile(INSTALL_AUMID_SCRIPT, [], 30000)
      if (lifecycleStale(epoch)) return selfState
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
      if (lifecycleStale(epoch)) return selfState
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
      if (lifecycleStale(epoch)) return selfState
      const run = await runPsFile(INSTALL_PROTOCOL_SCRIPT, [], 20000)
      if (lifecycleStale(epoch)) return selfState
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
      if (lifecycleStale(epoch)) return selfState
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
const STATE_DIR = resolveStateDir(process.env, process.platform)
const FIRST_RUN_FILE = join(STATE_DIR, 'first-run.json')

function readFirstRun() {
  try { return JSON.parse(readFileSync(FIRST_RUN_FILE, 'utf8')) } catch { return null }
}

// F12(b)：first-run 报告写失败（状态目录不可写）时置进程级标记并留痕一次；
// payload 以 firstRunWriteFailed:true 合同字段暴露。进程内已有
// firstRunAttemptedThisProcess 护栏防重复弹已确认，本处不重复处理。
let firstRunWriteFailed = false
function writeFirstRun(obj) {
  try {
    mkdirSync(STATE_DIR, { recursive: true })
    writeFileSync(FIRST_RUN_FILE, JSON.stringify(obj), 'utf8')
  } catch (e) {
    if (!firstRunWriteFailed) {
      try { actionDiag('first-run write failed: ' + String((e && e.message) || e).slice(0, 200)) } catch { /* ignore */ }
    }
    firstRunWriteFailed = true
  }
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
  if (activeChannel !== 'winrt') return
  const epoch = applyEpoch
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
  if (lifecycleStale(epoch)) return
  if (psOk === false) {
    writeFirstRun({
      testedAt: Date.now(), ok: false, steps: ['powershell-blocked'],
      attempts: (Number(marker && marker.attempts) || 0) + 1,
      identityMode: identity.mode, identityAumid: identity.aumid || '',
      identityText: describeIdentity(identity, effectiveLanguage), zeroWrites: Boolean(identity.zeroWrites),
      pluginVersion: PLUGIN_VERSION,
    })
    deliveryLog('first-run: powershell blocked, abort setup')
    return
  }
  let state = await probeNotificationState()
  if (lifecycleStale(epoch)) return
  // 探针超时：不要据此"验证"（会把慢机记成失败并重试 3 次）。如实记一条超时，等下次再测。
  if (state.timedOut) {
    writeFirstRun({
      testedAt: Date.now(), ok: false, steps: ['probe-timeout'],
      attempts: (Number(marker && marker.attempts) || 0) + 1,
      identityMode: identity.mode, identityAumid: identity.aumid || '',
      identityText: describeIdentity(identity, effectiveLanguage), zeroWrites: Boolean(identity.zeroWrites),
      pluginVersion: PLUGIN_VERSION,
    })
    deliveryLog('first-run: probe timed out, skip verification')
    return
  }
  // 全局总开关关着时，这个插件按定义完全不可能弹。只在"从没成功过 + 本次安装还没开过"时开一次，
  // 并在安装报告里写明——用户随时可以在 Windows 设置里关回去。
  if (shouldAutoFixGlobal(state, { enabled, everDelivered: Boolean(lastDelivery && lastDelivery.ok), marker })) {
    const fix = await applyRegFix('global')
    if (lifecycleStale(epoch)) return
    if (fix.ok.length) steps.push('global-on')
    state = await probeNotificationState()
    if (lifecycleStale(epoch)) return
  }
  if (lifecycleStale(epoch)) return
  const r = await deliver(th(effectiveLanguage, 'host.firstRun.title'), th(effectiveLanguage, 'host.firstRun.subtitle'), th(effectiveLanguage, 'host.firstRun.body'))
  if (lifecycleStale(epoch)) return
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
    identityText: describeIdentity(identity, effectiveLanguage),
    zeroWrites: Boolean(identity.zeroWrites),
    writes: steps.slice(),
    attempts: (Number(marker && marker.attempts) || 0) + 1,
    pluginVersion: PLUGIN_VERSION,
  }
  writeFirstRun(report)
  deliveryLog('first-run setup ok=' + report.ok + ' steps=' + (steps.join('+') || 'none') +
    ' identity=' + report.identityMode + ' attempts=' + report.attempts)
}
function hostReportOptions(payload) {
  const snapshot = webhookTelemetry ? webhookTelemetry.snapshot() : null
  const fallbackReason = activeChannelInfo.fallbackReason || null
  // 0.7.4：只把敏感值本身（URL/加签密钥/自定义头名值/自定义模板）交给诊断报告做入口级精确擦除；
  // 它们绝不进入 settingsSummary 的可输出字段，只用于 buildDiagnosticReport 前置脱敏。
  const sensitiveValues = []
  if (typeof WEBHOOK_URL === 'string' && WEBHOOK_URL) sensitiveValues.push(WEBHOOK_URL)
  if (typeof WEBHOOK_SECRET === 'string' && WEBHOOK_SECRET) sensitiveValues.push(WEBHOOK_SECRET)
  if (WEBHOOK_CUSTOM_HEADERS && typeof WEBHOOK_CUSTOM_HEADERS === 'object') {
    for (const [name, value] of Object.entries(WEBHOOK_CUSTOM_HEADERS)) {
      if (typeof name === 'string' && name) sensitiveValues.push(name)
      if (typeof value === 'string' && value) sensitiveValues.push(value)
    }
  }
  if (typeof WEBHOOK_CUSTOM_TEMPLATE === 'string' && WEBHOOK_CUSTOM_TEMPLATE) sensitiveValues.push(WEBHOOK_CUSTOM_TEMPLATE)
  if (Array.isArray(MUTED_WORKSPACES)) {
    for (const ws of MUTED_WORKSPACES) {
      if (typeof ws === 'string' && ws) sensitiveValues.push(ws)
    }
  }
  if (Array.isArray(WEBHOOK_TARGETS)) {
    for (const t of WEBHOOK_TARGETS) {
      if (!t || typeof t !== 'object') continue
      if (typeof t.url === 'string' && t.url) sensitiveValues.push(t.url)
      if (typeof t.secret === 'string' && t.secret) sensitiveValues.push(t.secret)
      if (t.customHeaders && typeof t.customHeaders === 'object') {
        for (const [name, value] of Object.entries(t.customHeaders)) {
          if (typeof name === 'string' && name) sensitiveValues.push(name)
          if (typeof value === 'string' && value) sensitiveValues.push(value)
        }
      }
      if (typeof t.customTemplate === 'string' && t.customTemplate) sensitiveValues.push(t.customTemplate)
    }
  }
  if (WORKSPACE_RULES && typeof WORKSPACE_RULES === 'object') {
    for (const ws of Object.keys(WORKSPACE_RULES)) {
      if (typeof ws === 'string' && ws) sensitiveValues.push(ws)
    }
  }
  // 0.7.4：抑制原因计数摘要（只输出原因枚举 + 计数，绝不带 sessionId/正文/令牌）。
  const lastSuppressed = []
  {
    const counts = new Map()
    for (const entry of suppressedAudit.values()) {
      if (!entry || typeof entry !== 'object') continue
      const reason = String(entry.result || '').toLowerCase()
      if (!/^[a-z][a-z0-9-]{0,32}$/.test(reason)) continue
      const n = Math.max(1, Math.floor(Number(entry.count) || 0) + 1)
      counts.set(reason, (counts.get(reason) || 0) + n)
    }
    for (const reason of [...counts.keys()].sort()) lastSuppressed.push({ reason, count: counts.get(reason) })
  }
  return {
    health: payload.health,
    probe: selfState?.state || null,
    psOk,
    lastDelivery,
    pluginVersion: PLUGIN_VERSION,
    failStreak,
    platform: runtimePlatform + ' ' + (typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : ''),
    nodeVersion: process.version,
    checkedAt: selfCheckAt || null,
    osBuild: selfState?.state?.osBuild || null,
    channel: activeChannel,
    linuxEnv: effectiveLinuxEnv(),
    macosEnv: effectiveMacosEnv(),
    webhookStats: webhookReportStats(snapshot),
    audioExtCount: AUDIO_EXTENSIONS.length,
    ttsAvailable: ttsAvailableNow(),
    fallbackReason,
    channelFallbackReason: fallbackReason,
    // 只输出安全摘要：绝不包含 webhookUrl / webhookSecret / 自定义头值 / 模板正文。
    settingsSummary: {
      clickEnabled: CLICK_ENABLED,
      approvalButtons: APPROVAL_BUTTONS,
      approveEnabled: APPROVE_ENABLED,
      webhookEnabled: WEBHOOK_ENABLED,
      webhookSigned: Boolean(WEBHOOK_SECRET),
      webhookTemplate: WEBHOOK_TEMPLATE,
      webhookTrigger: WEBHOOK_TRIGGER,
      webhookCustomHeadersCount: Object.keys(WEBHOOK_CUSTOM_HEADERS).length,
      webhookCustomTemplateSet: WEBHOOK_CUSTOM_TEMPLATE.length > 0,
      notifySubagentErrors: NOTIFY_SUBAGENT_ERRORS,
      // 0.7.4：配置与抑制摘要（安全排障字段；全部为布尔/枚举/纯数字计数）。
      enabled: Boolean(enabled),
      typesMode: TYPES_MODE === 'custom' ? 'custom' : 'all',
      types: ALLOWED_TYPES ? [...ALLOWED_TYPES].filter((k) => typeof k === 'string').sort() : [],
      alwaysNotify: Boolean(ALWAYS_NOTIFY),
      minDurationSec: Math.max(0, Math.min(3600, Math.round(Number(MIN_DURATION_SEC) || 0))),
      quietNow: typeof payload?.quietNow === 'boolean' ? payload.quietNow : isQuietNow(Date.now(), QUIET_START, QUIET_END, QUIET_DAYS),
      quietStart: typeof QUIET_START === 'string' ? QUIET_START : '',
      quietEnd: typeof QUIET_END === 'string' ? QUIET_END : '',
      snoozeActive: Boolean(snoozeUntil && Number(snoozeUntil) > Date.now()),
      respectSystemDnd: Boolean(RESPECT_SYSTEM_DND),
      mutedSessionsCount: Array.isArray(MUTED_SESSIONS) ? MUTED_SESSIONS.length : 0,
      mutedWorkspacesCount: Array.isArray(MUTED_WORKSPACES) ? MUTED_WORKSPACES.length : 0,
      webhookTargetsEnabledCount: effectiveWebhookTargets().filter((t) => t && t.enabled && t.url).length,
      digestWindowSec: Number.isFinite(DIGEST_WINDOW_SEC) ? DIGEST_WINDOW_SEC : 0,
      autoDismissToasts: Boolean(AUTO_DISMISS_TOASTS),
      tabTitleBadge: Boolean(TAB_TITLE_BADGE),
      workspaceRulesCount: WORKSPACE_RULES && typeof WORKSPACE_RULES === 'object' ? Object.keys(WORKSPACE_RULES).length : 0,
      lastSuppressed,
    },
    sensitiveValues,
    lastClickAction,
    identity: { mode: identity.mode, aumid: identity.aumid, source: identity.source, matched: identity.matched },
    dnd: RESPECT_SYSTEM_DND ? dndState : null,
  }
}

function statusCapabilityFields() {
  const capabilities = currentCapabilitiesSnapshot()
  return {
    capabilities,
    clickCapability: currentClickCapability(capabilities),
    dndUnknownReason: currentDndUnknownReason(capabilities),
    supportsActions: Boolean(capabilities && capabilities.supportsActions === true),
  }
}

let webhookRetriedCount = 0
let webhookLastOk = null
let webhookLastStatus = null
let webhookLastReason = ''
let webhookLastAt = null

function recordWebhookOutcome({ ok, status, reason, attempts } = {}) {
  if (typeof attempts === 'number' && Number.isFinite(attempts) && attempts > 1) {
    webhookRetriedCount += Math.floor(attempts - 1)
  }
  if (typeof ok === 'boolean') webhookLastOk = ok
  webhookLastStatus = typeof status === 'number' && Number.isFinite(status) ? status : null
  webhookLastReason = String(reason || '').slice(0, 80)
  webhookLastAt = Date.now()
}

function webhookTelemetrySnapshot() {
  const snap = webhookTelemetry ? webhookTelemetry.snapshot() : createWebhookTelemetry().snapshot()
  const c = snap && snap.counters ? snap.counters : {}
  return {
    sent: Number(c.sent) || 0,
    failed: (Number(c.failed) || 0) + (Number(c.timeout) || 0),
    dropped: Number(c.dropped) || 0,
    retried: webhookRetriedCount,
    lastOk: webhookLastOk,
    lastStatus: webhookLastStatus,
    lastReason: webhookLastReason || (snap?.lastDecision?.reason ? String(snap.lastDecision.reason) : ''),
    lastAt: webhookLastAt || (snap?.lastDecision?.at ? Number(snap.lastDecision.at) : null),
  }
}

function webhookReportStats(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return undefined
  const counters = {}
  let hasActivity = Boolean(snapshot.lastDecision)
  for (const [k, v] of Object.entries(snapshot.counters && typeof snapshot.counters === 'object' ? snapshot.counters : {})) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
      counters[k] = Math.floor(v)
      hasActivity = true
    }
  }
  if (!hasActivity) return undefined
  return { counters, lastDecision: snapshot.lastDecision ? { ...snapshot.lastDecision } : null }
}

function selfCheckPayload() {
  const state = selfState?.state || null
  const repair = selfState?.repair || { done: [] }
  const plan = activeChannel === 'winrt' ? decideRepairs(state || {}) : { actionable: false }
  const effLinuxEnv = effectiveLinuxEnv()
  const effMacosEnv = effectiveMacosEnv()
  const health = evaluateHealth({
    probe: state, psOk, lastDelivery, failStreak, enabled, install: readFirstRun(),
    dndUnknown: dndUnknownForHealth({ settingEnabled: RESPECT_SYSTEM_DND, state: dndState }),
    channel: activeChannel, platform: runtimePlatform, linuxEnv: effLinuxEnv, macosEnv: effMacosEnv,
  }, effectiveLanguage)
  const desc = activeChannel === 'winrt'
    ? describeSelfCheck(state || {}, repair, effectiveLanguage)
    : { ok: health.level === 'ok', level: health.level, text: health.title, hint: health.hint }
  // 2026-11-29：用宿主身份时，"本应用通知/横幅被关掉"动的是 **DSH 自己的**设置。
  // 我们不替用户改别人的应用条目 —— 把动作换成"打开 Windows 设置"，并说清楚原因。
  // 否则界面会给一个点了也不动的「自动修复」按钮（独立审查指出的坑）。
  const hostMode = identity.mode === 'host'
  if (hostMode && (health.code === 'os_disabled_app' || health.code === 'banner_off')) {
    health.actions = [ACTIONS.OPEN_SETTINGS]
    health.hint = th(effectiveLanguage, 'host.health.hostIdentityHint', { aumid: identity.aumid || 'DeepSeek Harness' })
  }
  // P2 候选：`dshnotify:` 被别的程序占用（REFUSED）时，把原因追加到 hint —— 否则界面只说
  // "点自动修复注册一次即可"，用户点多少次都不会好，也看不到为什么。
  // 对外只暴露这一个可选字段（repair.protocolRefused），既有 payload 字段名/语义一个不变，
  // client 不读也不坏。只在这次自检确实撞到 REFUSED 时出现，下次成功自检自然消失。
  const protocolRefused = repair.protocolRefused && typeof repair.protocolRefused.reason === 'string'
    ? { reason: repair.protocolRefused.reason, at: Number(repair.protocolRefused.at) || null }
    : null
  if (protocolRefused && (health.code === 'no_protocol' || health.code === 'protocol_target_missing' || health.code === 'protocol_target_stale')) {
    health.hint = String(health.hint || '') + th(effectiveLanguage, 'host.health.protocolRefusedHint', { reason: protocolRefused.reason.slice(0, 160) })
  }
  // 死角审查 P3-11：卡片取消失败不再只写临时日志——状态行给一行计数提示，
  // 用户至少能把"卡还挂着"与插件侧失败对上（DSH 升级改网关形状时最先露头）。
  if (dismissFailures > 0) {
    health.hint = String(health.hint || '') + th(effectiveLanguage, 'host.health.dismissFailuresHint', { n: dismissFailures })
  }
  return {
    ok: Boolean(desc.ok),
    // 用户真正需要的：一眼看到「能不能发、为什么不能发、下一步点什么」
    health,
    evidence: { failStreak, psOk, lastDelivery, dismissFailures },
    // 能不能"一键修好"由后端判定：缺身份/缺协议=能修；系统禁用=只能告诉用户去开。
    // 宿主身份下恒为 false：修复动作会注册**我们自己的**身份/开关，而界面此时已把动作
    // 换成「打开 Windows 设置」（hostMode），说"可修复"会给出点了也没用的按钮。
    repairable: hostMode ? false : Boolean(plan.actionable),
    level: desc.level,
    text: desc.text,
    hint: desc.hint || '',
    repaired: repair.done || [],
    checkedAt: selfCheckAt || null,
    trigger: repair.trigger || null,
    // B3/F13：静音时段当前是否生效——与投递门控共享同一个 isQuietNow(now, QUIET_START, QUIET_END) 语义
    // （含跨午夜；配置为空/非法时 fail-open false）。客户端状态行 deliveryStateLine 读顶层 quietNow；
    // /status、/repair、/test 的 check、/export、/report 都复用 selfCheckPayload，字段一处齐处处齐。
    quietNow: isQuietNow(Date.now(), QUIET_START, QUIET_END, QUIET_DAYS),
    setting: state?.setting || 'Unknown',
    shortcut: Boolean(state?.shortcut),
    protocolOk: Boolean(state?.protocolOk),
    error: localizeProbeError(state?.error, effectiveLanguage) || null,
    autoRegister: AUTOREG,
    clickEnabled: CLICK_ENABLED,
    tabTitleBadge: Boolean(TAB_TITLE_BADGE),
    // WS-2：跨平台通道与平台信息（严格新增字段，旧 client 忽略不坏）
    platform: runtimePlatform,
    channel: activeChannel,
    channelFallbackReason: activeChannelInfo.fallbackReason || null,
    hasWebFallbackEvents: Boolean(webEventQueue && ((typeof webEventQueue.size === 'number' ? webEventQueue.size : Number(webEventQueue.length || 0)) > 0)),
    ...(runtimePlatform === 'linux' || activeChannel === 'linux-freedesktop' ? { linuxEnv: effLinuxEnv } : {}),
    ...(runtimePlatform === 'darwin' || activeChannel === 'macos-native' ? { macosEnv: effMacosEnv } : {}),
    pickerAvailable: pickerAvailableNow(),
    ttsAvailable: ttsAvailableNow(),
    audioExtCount: AUDIO_EXTENSIONS.length,
    ttsRate: TTS_RATE,
    webhookStats: webhookTelemetry ? webhookTelemetry.snapshot() : createWebhookTelemetry().snapshot(),
    webhookTelemetry: webhookTelemetrySnapshot(),
    ...statusCapabilityFields(),
    // 身份披露（2026-11-29）：用的是 DSH 自带身份还是自己注册的，以及有没有改动系统。
    // client 的安装卡片与状态行据此显示"没有改动你的系统设置"。
    identity: {
      mode: identity.mode,
      aumid: identity.aumid || '',
      source: identity.source || '',
      zeroWrites: Boolean(identity.zeroWrites),
      text: describeIdentity(identity, effectiveLanguage),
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
            ...(dndState.crossCheck ? { crossCheck: dndState.crossCheck } : {}),
          },
        }
      : {}),
    ...(protocolRefused ? { repair: { protocolRefused } } : {}),
    // F12 合同字段（仅失败时出现，与既有字段并存）：磁盘设置应用失败 / first-run 写失败。
    ...(settingsApplyFailed ? { settingsApplyFailed: true } : {}),
    ...(firstRunWriteFailed ? { firstRunWriteFailed: true } : {}),
  }
}

/**
 * /test 的"通知身份没生效"归因（纯函数，便于单测）。
 * 为什么单列（2026-11-30 task-12）：identityOk 现在用 isKnownGoodSetting，除了 4 个已知禁用值，
 * 也覆盖"未来新增的未知枚举"和 NoIdentity —— 旧实现一律写成"系统开关关闭"，
 * 会把"Windows 不认可这个身份"错说成"用户关了开关"，与 health 的 os_disabled_unknown 矛盾。
 * 优先级：缺快捷方式 > 未知枚举 > 已知禁用值 > NoIdentity >（appEnabled=0 但 Setting 缓存 Enabled）。
 */
export function identityFailureReason(state, locale = 'zh') {
  const s = state || {}
  const setting = String(s.setting || 'Unknown')
  if (!s.shortcut) return th(locale, 'host.test.reasonShortcutMissing')
  if (!isKnownSetting(setting)) return th(locale, 'host.test.reasonUnknownSetting', { setting })
  if (DISABLED_SETTINGS.includes(setting)) return th(locale, 'host.test.reasonSystemOffSetting', { setting })
  if (setting === 'NoIdentity') return th(locale, 'host.test.reasonNoIdentity')
  // 真机实测：用户关掉本应用通知后 ToastNotifier.Setting 仍可能缓存为 Enabled，
  // 只有注册表 Enabled=0 是真值（identityOk 里的 appEnabled!==0 就是为这个准备的）。
  return th(locale, 'host.test.reasonSystemOff')
}


const shouldDeliver = (sid) => {
  if (!enabled) return false // 插件总开关关闭（设置页/永久暂停）——最高优先级，ALWAYS_NOTIFY 不能反选
  const wsRule = resolveWorkspaceRuleForSession(sid)
  if (wsRule === 'muted') return false
  const effectiveAlways = ALWAYS_NOTIFY || wsRule === 'always-notify'
  const now = Date.now()
  const quietActive = isQuietNow(now, QUIET_START, QUIET_END, QUIET_DAYS)
  // now 是墙钟（静音用），monotonicNow() 给焦点新鲜度（与 focusState.atMono 同基）
  const base = wsRule === 'always-notify'
    ? shouldNotifyNow(now, focusState, quietActive, snoozeUntil, true, sid, monotonicNow())
    : shouldNotifyNow(now, focusState, quietActive, snoozeUntil, ALWAYS_NOTIFY, sid, monotonicNow())
  // macOS 可选前端探测：仅当 client 焦点缺失/过期时咨询只读 probeMacosFrontmost；
  // STRICTLY fail-open：只有 isDshFront === true 才视为聚焦，null/错误/超时一律照常投递。
  if (base && !effectiveAlways && activeChannel === 'macos-native' && runtimePlatform === 'darwin') {
    const mono = monotonicNow()
    const focusMissingOrStale = !focusState.sessionId || !isFocusFresh(now, focusState, mono)
    if (focusMissingOrStale) {
      refreshMacosFrontmost(now)
      if (macosFrontmostFocused(Date.now())) return false
    }
  }
  return base
}
// 空闲提醒专用门控：不经过焦点门控——"看着会话但没输入"正是要提醒的场景。
// 但仍受总开关 / quiet / snooze 约束，静音优先级不变。
const shouldDeliverIdle = () => {
  if (!enabled) return false
  const now = Date.now()
  return !isQuietNow(now, QUIET_START, QUIET_END, QUIET_DAYS) && !isSnoozed(now, snoozeUntil)
}
// 0.7.4 静音时段独立 Webhook 策略（优先级：enabled/snooze 全局静音 > 静音时段 > Webhook 策略）：
// 仅当总开关开、URL 非空且策略为 allow-urgent / allow-all 时，远端 Webhook 才可绕过本机静音时段。
const webhookQuietBypassAllowed = () => {
  if (Array.isArray(WEBHOOK_TARGETS) && WEBHOOK_TARGETS.length > 0) {
    return WEBHOOK_TARGETS.some((t) => Boolean(t && t.enabled && t.url && (t.quietPolicy === 'allow-urgent' || t.quietPolicy === 'allow-all')))
  }
  return Boolean(
    WEBHOOK_ENABLED && WEBHOOK_URL
    && (WEBHOOK_QUIET_POLICY === 'allow-urgent' || WEBHOOK_QUIET_POLICY === 'allow-all')
  )
}
// 仅因静音时段被拦（未停用、未 snooze、未被焦点/前端探测抑制）时返回 true。
const isQuietOnlyBlocked = (sid) => {
  if (!enabled) return false
  const wsRule = resolveWorkspaceRuleForSession(sid)
  if (wsRule === 'muted') return false
  const effectiveAlways = ALWAYS_NOTIFY || wsRule === 'always-notify'
  const now = Date.now()
  if (isSnoozed(now, snoozeUntil)) return false
  if (!isQuietNow(now, QUIET_START, QUIET_END, QUIET_DAYS)) return false
  if (!shouldNotifyNow(now, focusState, false, snoozeUntil, effectiveAlways, sid, monotonicNow())) return false
  if (!effectiveAlways && activeChannel === 'macos-native' && runtimePlatform === 'darwin') {
    const mono = monotonicNow()
    const focusMissingOrStale = !focusState.sessionId || !isFocusFresh(now, focusState, mono)
    if (focusMissingOrStale) {
      refreshMacosFrontmost(now)
      if (macosFrontmostFocused(Date.now())) return false
    }
  }
  return true
}
const shouldDeliverQuietWebhook = (sid) => webhookQuietBypassAllowed() && isQuietOnlyBlocked(sid)
const shouldDeliverQuietWebhookIdle = () => {
  if (!enabled || !idleEnabled) return false
  const now = Date.now()
  if (isSnoozed(now, snoozeUntil)) return false
  if (!isQuietNow(now, QUIET_START, QUIET_END, QUIET_DAYS)) return false
  return webhookQuietBypassAllowed()
}
// 高优先级活动投递前打时间戳（审批/needs-input/错误），供完成通知冷却窗判断。
const markHighPriority = (sid) => {
  if (!sid) return
  highPriorityAt.set(sid, Date.now())
  pruneLedger(highPriorityAt, { maxAgeMs: HIGH_PRIORITY_TTL_MS, cap: HIGH_PRIORITY_CAP })
}


const pendingGraceTimers = new Set()
const scheduleGraceTimer = (fn, ms) => {
  const t = setTimeout(() => { pendingGraceTimers.delete(t); fn() }, ms)
  try { if (t && typeof t.unref === 'function') t.unref() } catch { /* ignore */ }
  pendingGraceTimers.add(t)
  return t
}
let approvalFlow = null
let deliveryApi = null
const host = {
  get SYSTEM_ROOT() { return SYSTEM_ROOT },
  get POWERSHELL_EXE() { return POWERSHELL_EXE },
  get REG_EXE() { return REG_EXE },
  get EXPLORER_EXE() { return EXPLORER_EXE },
  get spawnOverride() { return spawnOverride },
  set spawnOverride(v) { spawnOverride = v },
  get spawn() { return spawn },
  get DIAGNOSTICS() { return DIAGNOSTICS },
  get DIAG_LOG() { return DIAG_LOG },
  get PREVIEW_PATH() { return PREVIEW_PATH },
  get PREVIEW_SCRIPT() { return PREVIEW_SCRIPT },
  get PLUGIN_DIR() { return PLUGIN_DIR },
  get SEND_TOAST_SCRIPT() { return SEND_TOAST_SCRIPT },
  get PREVIEW_MIN_GAP_MS() { return PREVIEW_MIN_GAP_MS },
  get lastPreviewAt() { return lastPreviewAt },
  set lastPreviewAt(v) { lastPreviewAt = v },
  get SPEAK_SCRIPT() { return SPEAK_SCRIPT },
  get PLAY_FILE_SCRIPT() { return PLAY_FILE_SCRIPT },
  get PICK_AUDIO_SCRIPT() { return PICK_AUDIO_SCRIPT },
  get PICK_AUDIO_PATH() { return PICK_AUDIO_PATH },
  get DND_SCRIPT() { return DND_SCRIPT },
  get HISTORY_PATH() { return HISTORY_PATH },
  get HISTORY_DELETE_PATH() { return HISTORY_DELETE_PATH },
  get HISTORY_EXPORT_PATH() { return HISTORY_EXPORT_PATH },
  get HISTORY_INSIGHTS_PATH() { return HISTORY_INSIGHTS_PATH },
  get historyQueryParams() { return historyQueryParams },
  get TEST_PATH() { return TEST_PATH },
  get NAVIGATE_PATH() { return NAVIGATE_PATH },
  get VOICES_PATH() { return VOICES_PATH },
  get STATUS_PATH() { return STATUS_PATH },
  get REPAIR_PATH() { return REPAIR_PATH },
  get OPEN_SETTINGS_PATH() { return OPEN_SETTINGS_PATH },
  get EXPORT_PATH() { return EXPORT_PATH },
  get REPORT_PATH() { return REPORT_PATH },
  get WEB_EVENTS_PATH() { return WEB_EVENTS_PATH },
  get PLUGIN_VERSION() { return PLUGIN_VERSION },
  set PLUGIN_VERSION(v) { PLUGIN_VERSION = v },
  get STATE_SCRIPT() { return STATE_SCRIPT },
  get RESOLVE_SCRIPT() { return RESOLVE_SCRIPT },
  get INSTALL_AUMID_SCRIPT() { return INSTALL_AUMID_SCRIPT },
  get INSTALL_PROTOCOL_SCRIPT() { return INSTALL_PROTOCOL_SCRIPT },
  get AUTOREG() { return AUTOREG },
  get SELF_TTL_MS() { return SELF_TTL_MS },
  get SELF_TTL_MS_HEALTHY() { return SELF_TTL_MS_HEALTHY },
  get SELF_TIMEOUT_MS() { return SELF_TIMEOUT_MS },
  get DELIVERY_LOG() { return DELIVERY_LOG },
  get AUDIT_LOG() { return AUDIT_LOG },
  get RENDER_ERROR_PATH() { return RENDER_ERROR_PATH },
  get RENDER_ERROR_LOG() { return RENDER_ERROR_LOG },
  get rotateLogIfLarge() { return rotateLogIfLarge },
  get rotatePluginLogs() { return rotatePluginLogs },
  get lastRenderErrorMsg() { return lastRenderErrorMsg },
  set lastRenderErrorMsg(v) { lastRenderErrorMsg = v },
  get lastRenderErrorAt() { return lastRenderErrorAt },
  set lastRenderErrorAt(v) { lastRenderErrorAt = v },
  get renderErrorSuppressed() { return renderErrorSuppressed },
  set renderErrorSuppressed(v) { renderErrorSuppressed = v },
  get typertGateway() { return typertGateway },
  set typertGateway(v) { typertGateway = v },
  get dismissFailures() { return dismissFailures },
  set dismissFailures(v) { dismissFailures = v },
  get dismissInAppApproval() { return dismissInAppApproval },
  get ALWAYS_NOTIFY() { return ALWAYS_NOTIFY },
  set ALWAYS_NOTIFY(v) { ALWAYS_NOTIFY = v },
  get CLICK_ENABLED() { return CLICK_ENABLED },
  set CLICK_ENABLED(v) { CLICK_ENABLED = v },
  get PAUSE_BUTTONS() { return PAUSE_BUTTONS },
  set PAUSE_BUTTONS(v) { PAUSE_BUTTONS = v },
  get APPROVAL_BUTTONS() { return APPROVAL_BUTTONS },
  set APPROVAL_BUTTONS(v) { APPROVAL_BUTTONS = v },
  get APPROVE_ENABLED() { return APPROVE_ENABLED },
  set APPROVE_ENABLED(v) { APPROVE_ENABLED = v },
  get LANGUAGE_SETTING() { return LANGUAGE_SETTING },
  set LANGUAGE_SETTING(v) { LANGUAGE_SETTING = v },
  get effectiveLanguage() { return effectiveLanguage },
  set effectiveLanguage(v) { effectiveLanguage = v },
  get WEBHOOK_ENABLED() { return WEBHOOK_ENABLED },
  set WEBHOOK_ENABLED(v) { WEBHOOK_ENABLED = v },
  get WEBHOOK_URL() { return WEBHOOK_URL },
  set WEBHOOK_URL(v) { WEBHOOK_URL = v },
  get WEBHOOK_SECRET() { return WEBHOOK_SECRET },
  set WEBHOOK_SECRET(v) { WEBHOOK_SECRET = v },
  get WEBHOOK_TEMPLATE() { return WEBHOOK_TEMPLATE },
  set WEBHOOK_TEMPLATE(v) { WEBHOOK_TEMPLATE = v },
  get WEBHOOK_TRIGGER() { return WEBHOOK_TRIGGER },
  set WEBHOOK_TRIGGER(v) { WEBHOOK_TRIGGER = v },
  get WEBHOOK_KINDS() { return WEBHOOK_KINDS },
  set WEBHOOK_KINDS(v) { WEBHOOK_KINDS = v },
  get WEBHOOK_PAYLOAD_FORMAT() { return WEBHOOK_PAYLOAD_FORMAT },
  set WEBHOOK_PAYLOAD_FORMAT(v) { WEBHOOK_PAYLOAD_FORMAT = v },
  get WEBHOOK_QUIET_POLICY() { return WEBHOOK_QUIET_POLICY },
  set WEBHOOK_QUIET_POLICY(v) { WEBHOOK_QUIET_POLICY = v },
  get WEBHOOK_CUSTOM_HEADERS() { return WEBHOOK_CUSTOM_HEADERS },
  set WEBHOOK_CUSTOM_HEADERS(v) { WEBHOOK_CUSTOM_HEADERS = v },
  get WEBHOOK_CUSTOM_TEMPLATE() { return WEBHOOK_CUSTOM_TEMPLATE },
  set WEBHOOK_CUSTOM_TEMPLATE(v) { WEBHOOK_CUSTOM_TEMPLATE = v },
  get WEBHOOK_TARGETS() { return WEBHOOK_TARGETS },
  set WEBHOOK_TARGETS(v) { WEBHOOK_TARGETS = Array.isArray(v) ? v : [] },
  get DIGEST_WINDOW_SEC() { return DIGEST_WINDOW_SEC },
  set DIGEST_WINDOW_SEC(v) { DIGEST_WINDOW_SEC = v },
  get AUTO_DISMISS_TOASTS() { return AUTO_DISMISS_TOASTS },
  set AUTO_DISMISS_TOASTS(v) { AUTO_DISMISS_TOASTS = Boolean(v) },
  get TAB_TITLE_BADGE() { return TAB_TITLE_BADGE },
  set TAB_TITLE_BADGE(v) { TAB_TITLE_BADGE = Boolean(v) },
  get WORKSPACE_RULES() { return WORKSPACE_RULES },
  set WORKSPACE_RULES(v) { WORKSPACE_RULES = v && typeof v === 'object' ? v : {} },
  get digestBuffer() { return digestBuffer },
  get effectiveWebhookTargets() { return effectiveWebhookTargets },
  get normalizeDigestWindowSec() { return normalizeDigestWindowSec },
  get normalizeWorkspaceRulesMap() { return normalizeWorkspaceRulesMap },
  get resolveWorkspaceRuleForSession() { return resolveWorkspaceRuleForSession },
  get dismissToastForSessionOrApproval() { return dismissToastForSessionOrApproval },
  get dismissToastForApproval() { return dismissToastForApproval },
  get scheduleFocusDismiss() { return scheduleFocusDismiss },
  get recordApprovalResponseMs() { return recordApprovalResponseMs },
  get webhookTelemetry() { return webhookTelemetry },
  set webhookTelemetry(v) { webhookTelemetry = v },
  get NOTIFY_SUBAGENT_ERRORS() { return NOTIFY_SUBAGENT_ERRORS },
  set NOTIFY_SUBAGENT_ERRORS(v) { NOTIFY_SUBAGENT_ERRORS = v },
  get webhookSender() { return webhookSender },
  set webhookSender(v) { webhookSender = v },
  get webhookFetchOverride() { return webhookFetchOverride },
  set webhookFetchOverride(v) { webhookFetchOverride = v },
  get webhookAllowLoopbackOverride() { return webhookAllowLoopbackOverride },
  set webhookAllowLoopbackOverride(v) { webhookAllowLoopbackOverride = v },
  get TTS_RATE() { return TTS_RATE },
  set TTS_RATE(v) { TTS_RATE = v },
  get normalizeTtsRateInput() { return normalizeTtsRateInput },
  get windowsTtsRateArg() { return windowsTtsRateArg },
  get CAPABILITIES_CACHE_TTL_MS() { return CAPABILITIES_CACHE_TTL_MS },
  get capabilitiesCache() { return capabilitiesCache },
  set capabilitiesCache(v) { capabilitiesCache = v },
  get MACOS_FRONTMOST_FRESH_MS() { return MACOS_FRONTMOST_FRESH_MS },
  get MACOS_FRONTMOST_RETRY_MS() { return MACOS_FRONTMOST_RETRY_MS },
  get macosFrontmostState() { return macosFrontmostState },
  set macosFrontmostState(v) { macosFrontmostState = v },
  get macosFrontmostInflight() { return macosFrontmostInflight },
  set macosFrontmostInflight(v) { macosFrontmostInflight = v },
  get macosFrontmostLastAttempt() { return macosFrontmostLastAttempt },
  set macosFrontmostLastAttempt(v) { macosFrontmostLastAttempt = v },
  get idleEnabled() { return idleEnabled },
  set idleEnabled(v) { idleEnabled = v },
  get idleMs() { return idleMs },
  set idleMs(v) { idleMs = v },
  get clampIdleMs() { return clampIdleMs },
  get IDLE_DIAG() { return IDLE_DIAG },
  get IDLE_DIAG_FILE() { return IDLE_DIAG_FILE },
  get idleDiag() { return idleDiag },
  get QUIET_RAW() { return QUIET_RAW },
  get QUIET_PARTS() { return QUIET_PARTS },
  get quietPartValid() { return quietPartValid },
  get QUIET_START() { return QUIET_START },
  set QUIET_START(v) { QUIET_START = v },
  get QUIET_END() { return QUIET_END },
  set QUIET_END(v) { QUIET_END = v },
  get QUIET_DAYS() { return QUIET_DAYS },
  set QUIET_DAYS(v) { QUIET_DAYS = v },
  get REPEAT_PENDING_SEC() { return REPEAT_PENDING_SEC },
  set REPEAT_PENDING_SEC(v) { REPEAT_PENDING_SEC = v },
  get ESCALATE_PENDING_TO_WEBHOOK() { return ESCALATE_PENDING_TO_WEBHOOK },
  set ESCALATE_PENDING_TO_WEBHOOK(v) { ESCALATE_PENDING_TO_WEBHOOK = v },
  get MUTED_WORKSPACES() { return MUTED_WORKSPACES },
  set MUTED_WORKSPACES(v) { MUTED_WORKSPACES = v },
  get normalizeMutedWorkspacesList() { return normalizeMutedWorkspacesList },
  get normalizeQuietDaysList() { return normalizeQuietDaysList },
  get normalizeRepeatPendingSecValue() { return normalizeRepeatPendingSecValue },
  get isWorkspaceMutedForSession() { return isWorkspaceMutedForSession },
  get isSessionOrWorkspaceMuted() { return isSessionOrWorkspaceMuted },
  get schedulePendingRepeat() { return schedulePendingRepeat },
  get cancelPendingRepeat() { return cancelPendingRepeat },
  get cancelPendingRepeatsForSession() { return cancelPendingRepeatsForSession },
  get recordWebhookOutcome() { return recordWebhookOutcome },
  get hasSpawnOverride() { return Boolean(spawnOverride) },
  get TYPES_RAW() { return TYPES_RAW },
  get ALLOWED_TYPES() { return ALLOWED_TYPES },
  set ALLOWED_TYPES(v) { ALLOWED_TYPES = v },
  get TYPES_MODE() { return TYPES_MODE },
  set TYPES_MODE(v) { TYPES_MODE = v },
  get SOUND_CHOICES() { return SOUND_CHOICES },
  get LOOP_SOUND_FALLBACK() { return LOOP_SOUND_FALLBACK },
  get DEFAULT_AUDIO_MAP() { return DEFAULT_AUDIO_MAP },
  get AUDIO_MAP() { return AUDIO_MAP },
  set AUDIO_MAP(v) { AUDIO_MAP = v },
  get APPROVAL_GRACE_MS() { return APPROVAL_GRACE_MS },
  set APPROVAL_GRACE_MS(v) { APPROVAL_GRACE_MS = v },
  get parseMinDurationEnv() { return parseMinDurationEnv },
  get MIN_DURATION_SEC() { return MIN_DURATION_SEC },
  set MIN_DURATION_SEC(v) { MIN_DURATION_SEC = v },
  get snoozeUntil() { return snoozeUntil },
  set snoozeUntil(v) { snoozeUntil = v },
  get enabled() { return enabled },
  set enabled(v) { enabled = v },
  get SESSION_ID_RE() { return SESSION_ID_RE },
  get MAX_MUTED_SESSIONS() { return MAX_MUTED_SESSIONS },
  get normalizeMutedSessions() { return normalizeMutedSessions },
  get MUTED_SESSIONS() { return MUTED_SESSIONS },
  set MUTED_SESSIONS(v) { MUTED_SESSIONS = v },
  get highPriorityAt() { return highPriorityAt },
  get COOLDOWN_MS() { return COOLDOWN_MS },
  get HIGH_PRIORITY_TTL_MS() { return HIGH_PRIORITY_TTL_MS },
  get HIGH_PRIORITY_CAP() { return HIGH_PRIORITY_CAP },
  get lastErrorBySig() { return lastErrorBySig },
  get errorGovernorBySid() { return errorGovernorBySid },
  get ERROR_GOVERNOR_CAP() { return ERROR_GOVERNOR_CAP },
  get ERROR_STORM_WINDOW_MS() { return ERROR_STORM_WINDOW_MS },
  get ERROR_STORM_ATTEMPTS() { return ERROR_STORM_ATTEMPTS },
  get ERROR_RATE_WINDOW_MS() { return ERROR_RATE_WINDOW_MS },
  get ERROR_RATE_MAX() { return ERROR_RATE_MAX },
  get capLedger() { return capLedger },
  get pruneLedger() { return pruneLedger },
  get suppressedApprovals() { return suppressedApprovals },
  get SUPPRESSED_APPROVAL_TTL_MS() { return SUPPRESSED_APPROVAL_TTL_MS },
  get SUPPRESSED_APPROVAL_CAP() { return SUPPRESSED_APPROVAL_CAP },
  get diag() { return diag },
  get ACTION_DIAG_LOG() { return ACTION_DIAG_LOG },
  get actionDiag() { return actionDiag },
  get name() { return name },
  get createGenerationGate() { return createGenerationGate },
  get buildApprovalToastHook() { return buildApprovalToastHook },
  set buildApprovalToastHook(v) { buildApprovalToastHook = v },
  get onActionHook() { return onActionHook },
  set onActionHook(v) { onActionHook = v },
  get __test() { return __test },
  get inject() { return inject },
  get wireOptionalGateway() { return wireOptionalGateway },
  get settingsStore() { return settingsStore },
  get settingsGeneration() { return settingsGeneration },
  set settingsGeneration(v) { settingsGeneration = v },
  get dirtySettingFields() { return dirtySettingFields },
  get settingsApplyFailed() { return settingsApplyFailed },
  set settingsApplyFailed(v) { settingsApplyFailed = v },
  get settingsApplyFailureReason() { return settingsApplyFailureReason },
  set settingsApplyFailureReason(v) { settingsApplyFailureReason = v },
  get noteSettingsApplyFailure() { return noteSettingsApplyFailure },
  get markDirtyFieldsFromConfigBody() { return markDirtyFieldsFromConfigBody },
  get settingsReady() { return settingsReady },
  set settingsReady(v) { settingsReady = v },
  get persistSettings() { return persistSettings },
  get actionVerifier() { return actionVerifier },
  get REJECT_TOKEN_TTL_MS() { return REJECT_TOKEN_TTL_MS },
  get rejectStore() { return rejectStore },
  get rejectWaiters() { return rejectWaiters },
  get approveStore() { return approveStore },
  get approveWaiters() { return approveWaiters },
  get TOOL_ARGS_TTL_MS() { return TOOL_ARGS_TTL_MS },
  get TOOL_ARGS_MAX_ENTRIES() { return TOOL_ARGS_MAX_ENTRIES },
  get TOOL_ARGS_MAX_BYTES() { return TOOL_ARGS_MAX_BYTES },
  get toolArgs() { return toolArgs },
  get toolArgsTombstones() { return toolArgsTombstones },
  get pendingToolArgsCapture() { return pendingToolArgsCapture },
  get PENDING_CAPTURE_MAX() { return PENDING_CAPTURE_MAX },
  get approvalAskedIdChangeCount() { return approvalAskedIdChangeCount },
  set approvalAskedIdChangeCount(v) { approvalAskedIdChangeCount = v },
  get navVerifier() { return navVerifier },
  get pendingNavigation() { return pendingNavigation },
  get lastClickAction() { return lastClickAction },
  set lastClickAction(v) { lastClickAction = v },
  get recordClickAction() { return recordClickAction },
  get historyStore() { return historyStore },
  get TTS_ENABLED() { return TTS_ENABLED },
  set TTS_ENABLED(v) { TTS_ENABLED = v },
  get TTS_VOICE() { return TTS_VOICE },
  set TTS_VOICE(v) { TTS_VOICE = v },
  get CUSTOM_SOUNDS() { return CUSTOM_SOUNDS },
  set CUSTOM_SOUNDS(v) { CUSTOM_SOUNDS = v },
  get SOUND_VOLUME() { return SOUND_VOLUME },
  set SOUND_VOLUME(v) { SOUND_VOLUME = v },
  get currentActionInstanceId() { return currentActionInstanceId },
  set currentActionInstanceId(v) { currentActionInstanceId = v },
  get pickAudioOverride() { return pickAudioOverride },
  set pickAudioOverride(v) { pickAudioOverride = v },
  get pickAudioInflight() { return pickAudioInflight },
  set pickAudioInflight(v) { pickAudioInflight = v },
  get turnStats() { return turnStats },
  get TURN_STATS_TTL_MS() { return TURN_STATS_TTL_MS },
  get TURN_STATS_CAP() { return TURN_STATS_CAP },
  get TURN_STATS_MAX_TOOLS() { return TURN_STATS_MAX_TOOLS },
  get TOAST_STDERR_MAX_BYTES() { return TOAST_STDERR_MAX_BYTES },
  get TOAST_GROUP_DEFAULT() { return TOAST_GROUP_DEFAULT },
  get IID_RE() { return IID_RE },
  get HISTORY_ENABLED() { return HISTORY_ENABLED },
  set HISTORY_ENABLED(v) { HISTORY_ENABLED = v },
  get RESPECT_SYSTEM_DND() { return RESPECT_SYSTEM_DND },
  set RESPECT_SYSTEM_DND(v) { RESPECT_SYSTEM_DND = v },
  get dndState() { return dndState },
  set dndState(v) { dndState = v },
  get dndWatcher() { return dndWatcher },
  set dndWatcher(v) { dndWatcher = v },
  get dndLastActive() { return dndLastActive },
  set dndLastActive(v) { dndLastActive = v },
  get dndWatcherFactory() { return dndWatcherFactory },
  set dndWatcherFactory(v) { dndWatcherFactory = v },
  get testProbeOverride() { return testProbeOverride },
  set testProbeOverride(v) { testProbeOverride = v },
  get applyDisposed() { return applyDisposed },
  set applyDisposed(v) { applyDisposed = v },
  get applyEpoch() { return applyEpoch },
  set applyEpoch(v) { applyEpoch = v },
  get lifecycleStale() { return lifecycleStale },
  get runtimePlatform() { return runtimePlatform },
  set runtimePlatform(v) { runtimePlatform = v },
  get activeChannel() { return activeChannel },
  set activeChannel(v) { activeChannel = v },
  get activeChannelInfo() { return activeChannelInfo },
  set activeChannelInfo(v) { activeChannelInfo = v },
  get linuxEnv() { return linuxEnv },
  set linuxEnv(v) { linuxEnv = v },
  get webEventQueue() { return webEventQueue },
  set webEventQueue(v) { webEventQueue = v },
  get linuxNotifyMod() { return linuxNotifyMod },
  set linuxNotifyMod(v) { linuxNotifyMod = v },
  get linuxNotifyLoadPromise() { return linuxNotifyLoadPromise },
  set linuxNotifyLoadPromise(v) { linuxNotifyLoadPromise = v },
  get linuxNotifyHook() { return linuxNotifyHook },
  set linuxNotifyHook(v) { linuxNotifyHook = v },
  get linuxDndTimer() { return linuxDndTimer },
  set linuxDndTimer(v) { linuxDndTimer = v },
  get linuxActionMonitor() { return linuxActionMonitor },
  set linuxActionMonitor(v) { linuxActionMonitor = v },
  get macosEnv() { return macosEnv },
  set macosEnv(v) { macosEnv = v },
  get macosNotifyHook() { return macosNotifyHook },
  set macosNotifyHook(v) { macosNotifyHook = v },
  get macosDndTimer() { return macosDndTimer },
  set macosDndTimer(v) { macosDndTimer = v },
  get loadLinuxNotify() { return loadLinuxNotify },
  get activeLinuxNotify() { return activeLinuxNotify },
  get activeMacosNotify() { return activeMacosNotify },
  get linuxApprovalActionHandler() { return linuxApprovalActionHandler },
  set linuxApprovalActionHandler(v) { linuxApprovalActionHandler = v },
  get withBoundedTimeout() { return withBoundedTimeout },
  get buildWin32Capabilities() { return buildWin32Capabilities },
  get ensureCapabilities() { return ensureCapabilities },
  get currentCapabilitiesSnapshot() { return currentCapabilitiesSnapshot },
  get currentClickCapability() { return currentClickCapability },
  get currentDndUnknownReason() { return currentDndUnknownReason },
  get macosFrontmostFocused() { return macosFrontmostFocused },
  get refreshMacosFrontmost() { return refreshMacosFrontmost },
  get stopLinuxActionMonitor() { return stopLinuxActionMonitor },
  get syncLinuxActionMonitor() { return syncLinuxActionMonitor },
  get pickerAvailableNow() { return pickerAvailableNow },
  get ttsAvailableNow() { return ttsAvailableNow },
  get setSyntheticNonWinrtState() { return setSyntheticNonWinrtState },
  get pollLinuxDndOnce() { return pollLinuxDndOnce },
  get stopLinuxDndWatcher() { return stopLinuxDndWatcher },
  get syncLinuxDndWatcher() { return syncLinuxDndWatcher },
  get pollMacosDndOnce() { return pollMacosDndOnce },
  get stopMacosDndWatcher() { return stopMacosDndWatcher },
  get syncMacosDndWatcher() { return syncMacosDndWatcher },
  get applyDndState() { return applyDndState },
  get syncDndWatcher() { return syncDndWatcher },
  get argsHash() { return argsHash },
  get toolArgsKey() { return toolArgsKey },
  get isPlainArgsObject() { return isPlainArgsObject },
  get canonicalArgsJson() { return canonicalArgsJson },
  get semanticArgsKey() { return semanticArgsKey },
  get pruneToolArgsExpired() { return pruneToolArgsExpired },
  get evictToolArgsOverflow() { return evictToolArgsOverflow },
  get normalizeToolArgsRaw() { return normalizeToolArgsRaw },
  get rawTooLarge() { return rawTooLarge },
  get rememberToolArgs() { return rememberToolArgs },
  get peekToolArgs() { return peekToolArgs },
  get forgetToolArgs() { return forgetToolArgs },
  get SECRET_FLAG_RE() { return SECRET_FLAG_RE },
  get SECRET_BEARER_RE() { return SECRET_BEARER_RE },
  get SECRET_PREFIX_RE() { return SECRET_PREFIX_RE },
  get redactSecrets() { return redactSecrets },
  get commandPreview() { return commandPreview },
  get ptcPreview() { return ptcPreview },
  get idleTracker() { return idleTracker },
  set idleTracker(v) { idleTracker = v },
  get rebuildIdleTracker() { return rebuildIdleTracker },
  get focusState() { return focusState },
  set focusState(v) { focusState = v },
  get FOCUS_PATH() { return FOCUS_PATH },
  get STATE_PATH() { return STATE_PATH },
  get DIAG_PATH() { return DIAG_PATH },
  get SNOOZE_PATH() { return SNOOZE_PATH },
  get CONFIG_PATH() { return CONFIG_PATH },
  get CONFIG_EXPORT_PATH() { return CONFIG_EXPORT_PATH },
  get CONFIG_IMPORT_PATH() { return CONFIG_IMPORT_PATH },
  get WEBHOOK_TEST_PATH() { return WEBHOOK_TEST_PATH },
  get IDLE_PATH() { return IDLE_PATH },
  get SETTING_FIELDS() { return SETTING_FIELDS },
  get clientDiag() { return clientDiag },
  get pendingApprovals() { return pendingApprovals },
  get audioFor() { return audioFor },
  get drafts() { return drafts },
  get DRAFTS_TTL_MS() { return DRAFTS_TTL_MS },
  get DRAFTS_CAP() { return DRAFTS_CAP },
  get seen() { return seen },
  get DEDUPE_TTL_MS() { return DEDUPE_TTL_MS },
  get MAX_SEEN() { return MAX_SEEN },
  get isDuplicate() { return isDuplicate },
  get formatApproval() { return formatApproval },
  get isValidCustomAudioPath() { return isValidCustomAudioPath },
  get trimChunkTail() { return trimChunkTail },
  get appendIidToActionUrl() { return appendIidToActionUrl },
  get appendIidToActionsXml() { return appendIidToActionsXml },
  get buildToastTagAndGroup() { return buildToastTagAndGroup },
  get recordTurnTool() { return recordTurnTool },
  get formatCompletion() { return formatCompletion },
  get formatNeedsInput() { return formatNeedsInput },
  get formatTurnProblem() { return formatTurnProblem },
  get formatIdle() { return formatIdle },
  get buildTtsText() { return buildTtsText },
  get toUnicodeEscapes() { return toUnicodeEscapes },
  get previewSound() { return previewSound },
  get previewTts() { return previewTts },
  get summarizeVoiceListResult() { return summarizeVoiceListResult },
  get runSpeakList() { return runSpeakList },
  get listVoices() { return listVoices },
  get VOICE_CACHE_TTL_MS() { return VOICE_CACHE_TTL_MS },
  get cachedVoiceCultures() { return cachedVoiceCultures },
  set cachedVoiceCultures(v) { cachedVoiceCultures = v },
  get cachedVoiceCulturesAt() { return cachedVoiceCulturesAt },
  set cachedVoiceCulturesAt(v) { cachedVoiceCulturesAt = v },
  get voiceCultureInflight() { return voiceCultureInflight },
  set voiceCultureInflight(v) { voiceCultureInflight = v },
  get cachedVoiceListError() { return cachedVoiceListError },
  set cachedVoiceListError(v) { cachedVoiceListError = v },
  get lastVoiceListError() { return lastVoiceListError },
  set lastVoiceListError(v) { lastVoiceListError = v },
  get voiceListRunnerOverride() { return voiceListRunnerOverride },
  set voiceListRunnerOverride(v) { voiceListRunnerOverride = v },
  get normalizeVoiceEntry() { return normalizeVoiceEntry },
  get normalizeInstalledVoices() { return normalizeInstalledVoices },
  get ttsCulturePrefixForLocale() { return ttsCulturePrefixForLocale },
  get pickVoiceForLocale() { return pickVoiceForLocale },
  get pickTtsVoiceForLocale() { return pickTtsVoiceForLocale },
  get selectVoiceForLocale() { return selectVoiceForLocale },
  get resolveTtsVoice() { return resolveTtsVoice },
  get gateTtsVoice() { return gateTtsVoice },
  get resolveTtsGate() { return resolveTtsGate },
  get listInstalledVoicesWithCulture() { return listInstalledVoicesWithCulture },
  get PLAYABLE_AUDIO_EXTS() { return PLAYABLE_AUDIO_EXTS },
  get MAX_AUDIO_BYTES() { return MAX_AUDIO_BYTES },
  get ASF_HEADER_GUID() { return ASF_HEADER_GUID },
  get playableHeadOk() { return playableHeadOk },
  get playableExtOf() { return playableExtOf },
  get validatePlayableFile() { return validatePlayableFile },
  get validatePlayableFileAsync() { return validatePlayableFileAsync },
  get planExternalAudio() { return planExternalAudio },
  get cleanupStaleToastScripts() { return cleanupStaleToastScripts },
  get createLimiter() { return createLimiter },
  get TOAST_MAX_CONCURRENCY() { return TOAST_MAX_CONCURRENCY },
  get toastLimiter() { return toastLimiter },
  get runToastScript() { return runToastScript },
  get deliver() { return deliver },
  get lastDelivery() { return lastDelivery },
  set lastDelivery(v) { lastDelivery = v },
  get selfState() { return selfState },
  set selfState(v) { selfState = v },
  get shortcutCacheReused() { return shortcutCacheReused },
  set shortcutCacheReused(v) { shortcutCacheReused = v },
  get selfCheckAt() { return selfCheckAt },
  set selfCheckAt(v) { selfCheckAt = v },
  get protocolRefusedAt() { return protocolRefusedAt },
  set protocolRefusedAt(v) { protocolRefusedAt = v },
  get selfRunning() { return selfRunning },
  set selfRunning(v) { selfRunning = v },
  get failStreak() { return failStreak },
  set failStreak(v) { failStreak = v },
  get psOk() { return psOk },
  set psOk(v) { psOk = v },
  get psOkAt() { return psOkAt },
  set psOkAt(v) { psOkAt = v },
  get systemSettingInstallAttempted() { return systemSettingInstallAttempted },
  set systemSettingInstallAttempted(v) { systemSettingInstallAttempted = v },
  get IDENTITY_OVERRIDE() { return IDENTITY_OVERRIDE },
  get identity() { return identity },
  set identity(v) { identity = v },
  get identityReady() { return identityReady },
  set identityReady(v) { identityReady = v },
  get startupReady() { return startupReady },
  set startupReady(v) { startupReady = v },
  get identityResolvedAt() { return identityResolvedAt },
  set identityResolvedAt(v) { identityResolvedAt = v },
  get activeAumid() { return activeAumid },
  get applyIdentityOverride() { return applyIdentityOverride },
  get resolveIdentity() { return resolveIdentity },
  get ensureIdentity() { return ensureIdentity },
  get deliveryLog() { return deliveryLog },
  get formatAuditLine() { return formatAuditLine },
  get auditLine() { return auditLine },
  get suppressedAudit() { return suppressedAudit },
  get SUPPRESSED_AUDIT_WINDOW_MS() { return SUPPRESSED_AUDIT_WINDOW_MS },
  get SUPPRESSED_AUDIT_CAP() { return SUPPRESSED_AUDIT_CAP },
  get flushSuppressedAuditEntry() { return flushSuppressedAuditEntry },
  get flushSuppressedAuditForSid() { return flushSuppressedAuditForSid },
  get flushAllSuppressedAudit() { return flushAllSuppressedAudit },
  get auditSuppressed() { return auditSuppressed },
  get PS_ENV_ALLOWLIST() { return PS_ENV_ALLOWLIST },
  get PS_ENV_STRIP() { return PS_ENV_STRIP },
  get psEnv() { return psEnv },
  get runPsFile() { return runPsFile },
  get readJsonBody() { return readJsonBody },
  get PS_PROBE_SCRIPT() { return PS_PROBE_SCRIPT },
  get probePowerShell() { return probePowerShell },
  get refreshPsOk() { return refreshPsOk },
  get runRegCommand() { return runRegCommand },
  get applyRegFix() { return applyRegFix },
  get shouldReuseProbeShortcut() { return shouldReuseProbeShortcut },
  get isUsableProbeState() { return isUsableProbeState },
  get probeNotificationState() { return probeNotificationState },
  get selfQueuedRepair() { return selfQueuedRepair },
  set selfQueuedRepair(v) { selfQueuedRepair = v },
  get ensureNotificationReady() { return ensureNotificationReady },
  get runSelfCheck() { return runSelfCheck },
  get STATE_DIR() { return STATE_DIR },
  get FIRST_RUN_FILE() { return FIRST_RUN_FILE },
  get readFirstRun() { return readFirstRun },
  get firstRunWriteFailed() { return firstRunWriteFailed },
  set firstRunWriteFailed(v) { firstRunWriteFailed = v },
  get writeFirstRun() { return writeFirstRun },
  get FIRST_RUN_MAX_ATTEMPTS() { return FIRST_RUN_MAX_ATTEMPTS },
  get FIRST_RUN_RETRY_GAP_MS() { return FIRST_RUN_RETRY_GAP_MS },
  get shouldRunSetupAgain() { return shouldRunSetupAgain },
  get firstRunAttemptedThisProcess() { return firstRunAttemptedThisProcess },
  set firstRunAttemptedThisProcess(v) { firstRunAttemptedThisProcess = v },
  get firstRunSetup() { return firstRunSetup },
  get hostReportOptions() { return hostReportOptions },
  get statusCapabilityFields() { return statusCapabilityFields },
  get webhookReportStats() { return webhookReportStats },
  get selfCheckPayload() { return selfCheckPayload },
  get identityFailureReason() { return identityFailureReason },
  get shouldDeliver() { return shouldDeliver },
  get shouldDeliverIdle() { return shouldDeliverIdle },
  get shouldDeliverQuietWebhook() { return shouldDeliverQuietWebhook },
  get shouldDeliverQuietWebhookIdle() { return shouldDeliverQuietWebhookIdle },
  get webhookQuietBypassAllowed() { return webhookQuietBypassAllowed },
  get isQuietOnlyBlocked() { return isQuietOnlyBlocked },
  get markHighPriority() { return markHighPriority },
  get pendingGraceTimers() { return pendingGraceTimers },
  get scheduleGraceTimer() { return scheduleGraceTimer },
  get approvalFlow() { return approvalFlow },
  set approvalFlow(v) { approvalFlow = v },
  get deliveryApi() { return deliveryApi },
  set deliveryApi(v) { deliveryApi = v },
}
deliveryApi = createDelivery(host)
approvalFlow = createApprovalFlow(host)
pendingRepeatCtrl = createPendingRepeatController(host)
Object.assign(host, {
  deliverTyped: async (formatted, opts = {}) => {
    if (formatted?.kind === 'approval' && opts && typeof opts._approvalKey === 'string' && APPROVAL_GRACE_MS === 0) {
      await Promise.resolve()
      if (!pendingApprovals.has(opts._approvalKey)) return { ok: false, suppressed: true }
    }
    return deliveryApi.deliverTyped(formatted, opts)
  },
  deliverCrossPlatform: (...a) => deliveryApi.deliverCrossPlatform(...a),
  deliverLinuxFreedesktop: (...a) => deliveryApi.deliverLinuxFreedesktop(...a),
  deliverMacosNative: (...a) => deliveryApi.deliverMacosNative(...a),
  enqueueWebEvent: (...a) => deliveryApi.enqueueWebEvent(...a),
  buildApprovalToast: (...a) => approvalFlow.buildApprovalToast(...a),
  fireApprovalNotice: (...a) => approvalFlow.fireApprovalNotice(...a),
  notifyApproval: (...a) => approvalFlow.notifyApproval(...a),
  findPendingApprovalKey: (...a) => approvalFlow.findPendingApprovalKey(...a),
})

function resetRuntimeStateForApply() {
  MIN_DURATION_SEC = parseMinDurationEnv()
  // W1-3：热重载/顺序 apply() 清空每生命周期模块级运行态，防止旧实例状态泄漏到新实例。
  lastPreviewAt = 0
  settingsGeneration = 0
  settingsApplyFailed = false
  settingsApplyFailureReason = ''
  lastDelivery = null
  selfState = null
  shortcutCacheReused = false
  selfCheckAt = 0
  protocolRefusedAt = 0
  failStreak = 0
  psOk = null
  psOkAt = 0
  systemSettingInstallAttempted = false
  identity = { mode: 'unknown', aumid: OWN_AUMID, source: '', zeroWrites: false, matched: 'none' }
  identityResolvedAt = 0
  identityReady = null
  firstRunWriteFailed = false
  firstRunAttemptedThisProcess = false
  cachedVoiceCultures = null
  cachedVoiceCulturesAt = 0
  voiceCultureInflight = null
  cachedVoiceListError = null
  lastVoiceListError = null
  sessionApprovalPolicy.clear()
  // 顺序 apply()（热重载/测试）绝不继承上一次的 Webhook / 子代理设置；磁盘保存值随后由
  // settingsStore.load(envBaseline) 恢复（缺失/损坏时保持默认基线）。
  dirtySettingFields.clear()
  WEBHOOK_ENABLED = false
  WEBHOOK_URL = ''
  WEBHOOK_SECRET = ''
  WEBHOOK_TEMPLATE = 'generic'
  WEBHOOK_TRIGGER = 'away'
  WEBHOOK_KINDS = DEFAULT_STATE.webhookKinds.slice()
  WEBHOOK_PAYLOAD_FORMAT = DEFAULT_STATE.webhookPayloadFormat
  WEBHOOK_QUIET_POLICY = DEFAULT_STATE.webhookQuietPolicy
  WEBHOOK_CUSTOM_HEADERS = {}
  WEBHOOK_CUSTOM_TEMPLATE = ''
  WEBHOOK_TARGETS = []
  DIGEST_WINDOW_SEC = DEFAULT_STATE.digestWindowSec
  AUTO_DISMISS_TOASTS = DEFAULT_STATE.autoDismissToasts
  TAB_TITLE_BADGE = DEFAULT_STATE.tabTitleBadge
  WORKSPACE_RULES = {}
  try { digestBuffer?.dispose({ flushPending: false }) } catch { /* ignore */ }
  digestBuffer = null
  dismissToastHook = null
  clearFocusDismissTimers()
  REPEAT_PENDING_SEC = DEFAULT_STATE.repeatPendingSec
  ESCALATE_PENDING_TO_WEBHOOK = DEFAULT_STATE.escalatePendingToWebhook
  MUTED_WORKSPACES = DEFAULT_STATE.mutedWorkspaces.slice()
  QUIET_DAYS = DEFAULT_STATE.quietDays.slice()
  NOTIFY_SUBAGENT_ERRORS = false
  webhookRetriedCount = 0
  webhookLastOk = null
  webhookLastStatus = null
  webhookLastReason = ''
  webhookLastAt = null
  capabilitiesCache = { key: '', at: 0, value: null, inflight: null, inflightKey: '' }
  macosFrontmostState = { isDshFront: null, at: 0 }
  macosFrontmostInflight = null
  macosFrontmostLastAttempt = 0
  linuxApprovalActionHandler = null
}

function buildEnvBaseline() {
  return {
    enabled,
    types: ALLOWED_TYPES ? [...ALLOWED_TYPES] : [],
    typesMode: TYPES_MODE,
    sounds: { ...AUDIO_MAP },
    quiet: { start: QUIET_START, end: QUIET_END },
    snoozeUntil,
    idleEnabled,
    idleMs,
    approvalGraceMs: APPROVAL_GRACE_MS,
    minDurationSec: MIN_DURATION_SEC,
    alwaysNotify: ALWAYS_NOTIFY,
    clickEnabled: CLICK_ENABLED,
    pauseButtons: PAUSE_BUTTONS,
    approvalButtons: APPROVAL_BUTTONS,
    approveEnabled: APPROVE_ENABLED,
    ttsEnabled: TTS_ENABLED,
    ttsVoice: TTS_VOICE,
    ttsRate: TTS_RATE,
    customSounds: { ...CUSTOM_SOUNDS },
    soundVolume: SOUND_VOLUME,
    historyEnabled: HISTORY_ENABLED,
    mutedSessions: MUTED_SESSIONS.slice(),
    respectSystemDnd: RESPECT_SYSTEM_DND,
    webhookEnabled: WEBHOOK_ENABLED,
    webhookUrl: WEBHOOK_URL,
    webhookSecret: WEBHOOK_SECRET,
    webhookTemplate: WEBHOOK_TEMPLATE,
    webhookTrigger: WEBHOOK_TRIGGER,
    webhookKinds: WEBHOOK_KINDS.slice(),
    webhookPayloadFormat: WEBHOOK_PAYLOAD_FORMAT,
    webhookQuietPolicy: WEBHOOK_QUIET_POLICY,
    webhookCustomHeaders: { ...WEBHOOK_CUSTOM_HEADERS },
    webhookCustomTemplate: WEBHOOK_CUSTOM_TEMPLATE,
    repeatPendingSec: REPEAT_PENDING_SEC,
    escalatePendingToWebhook: ESCALATE_PENDING_TO_WEBHOOK,
    mutedWorkspaces: MUTED_WORKSPACES.slice(),
    quietDays: QUIET_DAYS.slice(),
    webhookTargets: Array.isArray(WEBHOOK_TARGETS) ? WEBHOOK_TARGETS : [],
    digestWindowSec: DIGEST_WINDOW_SEC,
    autoDismissToasts: AUTO_DISMISS_TOASTS,
    tabTitleBadge: TAB_TITLE_BADGE,
    workspaceRules: { ...WORKSPACE_RULES },
    notifySubagentErrors: NOTIFY_SUBAGENT_ERRORS,
    language: LANGUAGE_SETTING,
  }
}

function applyLoadedSettings(s, mergeMode) {
  const useDisk = (field) => !mergeMode || !dirtySettingFields.has(field)
  if (useDisk('enabled')) enabled = s.enabled
  // 2026-11-30：先恢复语义模式再恢复类型数组。旧文件没有 typesMode → state-store 补 'all'，
  // 配合"非空 types = 旧白名单"的兼容分支，types=[] 仍是四类全开（不会突然全关）。
  if (useDisk('typesMode')) TYPES_MODE = s.typesMode === 'custom' ? 'custom' : 'all'
  if (useDisk('types')) ALLOWED_TYPES = s.types.length ? new Set(s.types) : null
  if (useDisk('sounds')) AUDIO_MAP = { ...s.sounds }
  if (useDisk('quiet')) { QUIET_START = s.quiet.start; QUIET_END = s.quiet.end }
  if (useDisk('snoozeUntil')) snoozeUntil = s.snoozeUntil
  if (useDisk('idleEnabled') && typeof s.idleEnabled === 'boolean') idleEnabled = s.idleEnabled
  if (useDisk('idleMs') && Number.isFinite(s.idleMs)) idleMs = clampIdleMs(s.idleMs)
  if (useDisk('approvalGraceMs') && Number.isFinite(s.approvalGraceMs) && s.approvalGraceMs >= 0 && s.approvalGraceMs <= 60000) APPROVAL_GRACE_MS = s.approvalGraceMs
  if (useDisk('minDurationSec') && typeof s.minDurationSec === 'number' && Number.isFinite(s.minDurationSec)) MIN_DURATION_SEC = Math.max(0, Math.min(3600, Math.round(s.minDurationSec)))
  if (useDisk('alwaysNotify') && typeof s.alwaysNotify === 'boolean') ALWAYS_NOTIFY = s.alwaysNotify
  if (useDisk('clickEnabled') && typeof s.clickEnabled === 'boolean') CLICK_ENABLED = s.clickEnabled
  PAUSE_BUTTONS = false // 用户认为 5 个按钮太丑：界面已撤掉，配置文件也不能打开它（既有强制口径，合并时同样强制）
  if (useDisk('approvalButtons') && typeof s.approvalButtons === 'boolean') APPROVAL_BUTTONS = s.approvalButtons
  if (useDisk('approveEnabled') && typeof s.approveEnabled === 'boolean') APPROVE_ENABLED = s.approveEnabled
  if (useDisk('ttsEnabled') && typeof s.ttsEnabled === 'boolean') TTS_ENABLED = s.ttsEnabled
  if (useDisk('ttsVoice') && typeof s.ttsVoice === 'string') TTS_VOICE = s.ttsVoice
  if (useDisk('ttsRate')) {
    const rate = normalizeTtsRateInput(s.ttsRate)
    if (rate !== null) TTS_RATE = rate
  }
  if (useDisk('customSounds') && s.customSounds && typeof s.customSounds === 'object') CUSTOM_SOUNDS = { ...s.customSounds }
  if (useDisk('soundVolume') && typeof s.soundVolume === 'number' && Number.isFinite(s.soundVolume)) SOUND_VOLUME = clampSoundVolume(s.soundVolume)
  if (useDisk('historyEnabled') && typeof s.historyEnabled === 'boolean') HISTORY_ENABLED = s.historyEnabled
  // 🔔 免打扰会话从磁盘恢复（load 以 envBaseline 为基线，文件缺失时保留 env 初值）
  if (useDisk('mutedSessions') && Array.isArray(s.mutedSessions)) MUTED_SESSIONS = normalizeMutedSessions(s.mutedSessions, false)
  // B5 系统免打扰开关：默认关，只有磁盘里显式开过才起常驻探针
  if (useDisk('respectSystemDnd') && typeof s.respectSystemDnd === 'boolean') RESPECT_SYSTEM_DND = s.respectSystemDnd
  // 离席 Webhook 与 DSH 0.4 子代理出错提醒（0.7.1）：按白名单恢复
  if (useDisk('webhookEnabled') && typeof s.webhookEnabled === 'boolean') WEBHOOK_ENABLED = s.webhookEnabled
  if (useDisk('webhookUrl') && typeof s.webhookUrl === 'string') WEBHOOK_URL = s.webhookUrl
  if (useDisk('webhookSecret') && typeof s.webhookSecret === 'string') WEBHOOK_SECRET = s.webhookSecret
  if (useDisk('webhookTemplate') && typeof s.webhookTemplate === 'string' && WEBHOOK_TEMPLATES.includes(s.webhookTemplate)) WEBHOOK_TEMPLATE = s.webhookTemplate
  if (useDisk('webhookTrigger') && typeof s.webhookTrigger === 'string' && WEBHOOK_TRIGGERS.includes(s.webhookTrigger)) WEBHOOK_TRIGGER = s.webhookTrigger
  if (useDisk('webhookKinds') && Array.isArray(s.webhookKinds)) {
    const kc = validateWebhookKinds(s.webhookKinds)
    if (kc.ok) WEBHOOK_KINDS = kc.kinds.slice()
  }
  if (useDisk('webhookPayloadFormat') && typeof s.webhookPayloadFormat === 'string' && WEBHOOK_PAYLOAD_FORMATS.includes(s.webhookPayloadFormat)) WEBHOOK_PAYLOAD_FORMAT = s.webhookPayloadFormat
  if (useDisk('webhookQuietPolicy') && typeof s.webhookQuietPolicy === 'string' && WEBHOOK_QUIET_POLICIES.includes(s.webhookQuietPolicy)) WEBHOOK_QUIET_POLICY = s.webhookQuietPolicy
  if (useDisk('webhookCustomHeaders') && s.webhookCustomHeaders && typeof s.webhookCustomHeaders === 'object') {
    const hc = validateWebhookCustomHeaders(s.webhookCustomHeaders)
    if (hc.ok) WEBHOOK_CUSTOM_HEADERS = { ...hc.headers }
  }
  if (useDisk('webhookCustomTemplate') && typeof s.webhookCustomTemplate === 'string') {
    const tc = validateWebhookCustomTemplate(s.webhookCustomTemplate)
    if (tc.ok) WEBHOOK_CUSTOM_TEMPLATE = tc.template
  }
  if (useDisk('repeatPendingSec')) {
    const rp = normalizeRepeatPendingSecValue(s.repeatPendingSec)
    if (rp !== null) REPEAT_PENDING_SEC = rp
  }
  if (useDisk('escalatePendingToWebhook') && typeof s.escalatePendingToWebhook === 'boolean') {
    ESCALATE_PENDING_TO_WEBHOOK = s.escalatePendingToWebhook
  }
  if (useDisk('mutedWorkspaces') && Array.isArray(s.mutedWorkspaces)) {
    MUTED_WORKSPACES = normalizeMutedWorkspacesList(s.mutedWorkspaces, runtimePlatform)
  }
  if (useDisk('quietDays') && Array.isArray(s.quietDays)) {
    QUIET_DAYS = normalizeQuietDaysList(s.quietDays)
  }
  if (useDisk('webhookTargets') && Array.isArray(s.webhookTargets)) {
    const wt = validateWebhookTargets(s.webhookTargets, { allowLoopbackHttp: webhookAllowLoopbackOverride })
    if (wt.ok) WEBHOOK_TARGETS = wt.targets
  }
  if (useDisk('digestWindowSec')) {
    const dw = normalizeDigestWindowSec(s.digestWindowSec)
    if (dw !== null) DIGEST_WINDOW_SEC = dw
  }
  if (useDisk('autoDismissToasts') && typeof s.autoDismissToasts === 'boolean') {
    AUTO_DISMISS_TOASTS = s.autoDismissToasts
  }
  if (useDisk('tabTitleBadge') && typeof s.tabTitleBadge === 'boolean') {
    TAB_TITLE_BADGE = s.tabTitleBadge
  }
  if (useDisk('workspaceRules') && s.workspaceRules && typeof s.workspaceRules === 'object') {
    const wr = normalizeWorkspaceRulesMap(s.workspaceRules, runtimePlatform)
    if (wr !== null) WORKSPACE_RULES = wr
  }
  if (useDisk('notifySubagentErrors') && typeof s.notifySubagentErrors === 'boolean') NOTIFY_SUBAGENT_ERRORS = s.notifySubagentErrors
  // 界面语言设置从磁盘恢复（state-store 已白名单归一；生效语言仍只认 client 上报）
  if (useDisk('language') && typeof s.language === 'string' && SETTING_VALUES.includes(s.language)) LANGUAGE_SETTING = s.language
}

export function apply(ctx, hooks = {}) {
  activeCtx = ctx
  clearAllPendingRepeats()
  sessionWorkspaces.clear()
  resetRuntimeStateForApply()
  webhookFetchOverride = hooks && typeof hooks.webhookFetch === 'function' ? hooks.webhookFetch : null
  webhookAllowLoopbackOverride = Boolean(hooks && hooks.allowLoopbackWebhook === true)
  dismissToastHook = hooks && typeof hooks.dismissToast === 'function' ? hooks.dismissToast : null
  digestBuffer = createHostDigestBuffer(hooks)
  try { webhookSender.dispose() } catch { /* ignore */ }
  webhookSender = createWebhookSender({ maxConcurrent: 2, maxQueue: 8 })
  webhookTelemetry = createWebhookTelemetry()
  // 测试可注入假 DND watcher 工厂（不注入时用生产 createDndWatcher）
  dndWatcherFactory = hooks && typeof hooks.createDndWatcher === 'function' ? hooks.createDndWatcher : null
  // task-27：测试注入只读 /test 探针与语音枚举结果；生产不传时走真实实现
  testProbeOverride = hooks && typeof hooks.probeNotificationState === 'function' ? hooks.probeNotificationState : null
  voiceListRunnerOverride = hooks && typeof hooks.runSpeakList === 'function' ? hooks.runSpeakList : null
  pickAudioOverride = hooks && typeof hooks.pickAudio === 'function' ? hooks.pickAudio : null
  linuxNotifyHook = hooks && hooks.linuxNotify && typeof hooks.linuxNotify === 'object' ? hooks.linuxNotify : null
  macosNotifyHook = hooks && hooks.macosNotify && typeof hooks.macosNotify === 'object' ? hooks.macosNotify : null
  spawnOverride = hooks && typeof hooks.spawn === 'function' ? hooks.spawn : null
  // WS-2：平台 / 通道确定性注入（生产取真实平台与 DSH_NOTIFICATION_CHANNEL）
  runtimePlatform = hooks && typeof hooks.platform === 'string' && hooks.platform ? hooks.platform : process.platform
  const channelOverride = hooks && typeof hooks.channel === 'string' && hooks.channel ? hooks.channel : null
  stopLinuxDndWatcher()
  stopMacosDndWatcher()
  stopLinuxActionMonitor()
  linuxEnv = null
  macosEnv = null
  let linuxAvailable = false
  if (runtimePlatform === 'linux') {
    const probeMod = linuxNotifyHook || defaultLinuxNotify
    if (probeMod && typeof probeMod.detectLinuxEnv === 'function') {
      try { linuxEnv = probeMod.detectLinuxEnv({ env: process.env }) || null } catch { linuxEnv = null }
      if (linuxEnv && typeof linuxEnv === 'object') {
        const busOk = linuxEnv.hasSessionBus !== false
        const backendOk = Boolean(linuxEnv.backend) && linuxEnv.backend !== 'none'
        const headlessRemote = linuxEnv.hasDisplay === false && Boolean(process.env.SSH_CONNECTION || process.env.SSH_TTY || process.env.WSL_DISTRO_NAME)
        const forcedLinux = String(channelOverride || process.env.DSH_NOTIFICATION_CHANNEL || '').trim().toLowerCase() === 'linux-freedesktop'
        linuxAvailable = busOk && backendOk && (!headlessRemote || forcedLinux)
      } else {
        linuxAvailable = Boolean(linuxNotifyHook)
      }
    } else {
      linuxAvailable = Boolean(linuxNotifyHook)
    }
  }
  let macosAvailable = false
  if (runtimePlatform === 'darwin' || macosNotifyHook) {
    const probeMod = macosNotifyHook || defaultMacosNotify
    if (probeMod && typeof probeMod.detectMacosEnv === 'function') {
      try { macosEnv = probeMod.detectMacosEnv({ env: process.env }) || null } catch { macosEnv = null }
      macosAvailable = Boolean(macosEnv && macosEnv.available === true)
      if (!macosAvailable && macosNotifyHook && !macosEnv && typeof macosNotifyHook.deliverMacosNotification === 'function') {
        macosAvailable = true
      }
    } else {
      macosAvailable = Boolean(macosNotifyHook && typeof macosNotifyHook.deliverMacosNotification === 'function')
    }
  }
  activeChannelInfo = resolveChannel({ platform: runtimePlatform, env: process.env, linuxAvailable, macosAvailable })
  if (channelOverride) {
    activeChannelInfo = resolveChannel({ platform: runtimePlatform, env: { ...process.env, DSH_NOTIFICATION_CHANNEL: channelOverride }, linuxAvailable, macosAvailable })
  }
  activeChannel = activeChannelInfo.channel
  webEventQueue = createWebEventQueue()
  applyDisposed = false
  applyEpoch += 1
  if (runtimePlatform === 'win32' && process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
    void warmParentStartTimeUtcTicks().catch(() => { /* fail-open */ })
  }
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
  // config POST 串行队列：异步校验（自定义音 I/O）窗口里不允许两个请求交错改内存/版本号，
  // 否则响应里的 rev/snapshot 可能属于另一次写入（TOCTOU 检查仍在每个请求的开头做）。
  let configPostTail = Promise.resolve()
  const configPost = (task) => {
    const job = configPostTail.then(task)
    configPostTail = job.catch(() => true)
    return job
  }
  // 审批动作通道（文件 watcher / Linux L8 动作回调）与审批流工厂接线。
  const actionChannel = approvalFlow.createActionChannel(ctx)
  currentActionInstanceId = actionChannel.actionInstanceId
  onActionHook = actionChannel.onAction
  buildApprovalToastHook = approvalFlow.buildApprovalToast
  linuxApprovalActionHandler = approvalFlow.handleLinuxApprovalAction
  const syncActionWatcher = actionChannel.syncActionWatcher
  // 启动即自检：缺通知身份 / 缺协议就自动补，用户不用先问"怎么开始用"。
  // 2026-11-29：先解析"用哪个通知身份"——优先复用 DSH 自带的身份（零写入、零编译）。
  // 异步、不阻塞加载；失败只写日志，绝不抛进 cordis fiber。
  // WS-2：非 winrt 通道绝不解析 Windows 身份 / 跑 PowerShell 自检 / 首启弹 toast / 起 Windows DND watcher。
  const initCrossPlatform = async () => {
    if (disposed) return
    if (activeChannel === 'web') { setSyntheticNonWinrtState('startup'); return }
    if (activeChannel === 'linux-freedesktop') {
      const mod = await loadLinuxNotify()
      if (disposed) return
      if (!mod || typeof mod.deliverLinuxNotification !== 'function') {
        activeChannel = 'web'
        activeChannelInfo = { ...activeChannelInfo, channel: 'web', fallbackReason: 'linux-backend-unavailable' }
        setSyntheticNonWinrtState('startup')
        return
      }
      if (!linuxEnv && typeof mod.detectLinuxEnv === 'function') {
        try { linuxEnv = mod.detectLinuxEnv({ env: process.env }) || null } catch { linuxEnv = null }
      }
      setSyntheticNonWinrtState('startup')
      syncDndWatcher()
      try { await ensureCapabilities() } catch { /* fail-open */ }
      return
    }
    if (activeChannel === 'macos-native') {
      const mod = activeMacosNotify()
      if (!mod || typeof mod.deliverMacosNotification !== 'function') {
        activeChannel = 'web'
        activeChannelInfo = { ...activeChannelInfo, channel: 'web', fallbackReason: 'macos-backend-unavailable' }
        setSyntheticNonWinrtState('startup')
        return
      }
      if (!macosEnv && typeof mod.detectMacosEnv === 'function') {
        try { macosEnv = mod.detectMacosEnv({ env: process.env }) || null } catch { macosEnv = null }
      }
      setSyntheticNonWinrtState('startup')
      syncDndWatcher()
      try { await Promise.allSettled([ensureCapabilities(), refreshMacosFrontmost(Date.now(), { force: true })]) } catch { /* fail-open */ }
    }
  }
  if (activeChannel === 'winrt') {
    if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && hooks.allowIdentityProbeInNoToast !== true) {
      identity = applyIdentityOverride({ mode: 'own', aumid: OWN_AUMID, source: '', zeroWrites: true, matched: 'no-toast-skip' })
      identityResolvedAt = Date.now()
      identityReady = Promise.resolve(identity)
      startupReady = Promise.resolve()
    } else {
      identityReady = resolveIdentity('startup')
      startupReady = identityReady
        .then(() => (disposed ? undefined : ensureNotificationReady('startup')))
        .then(() => (disposed ? undefined : firstRunSetup()))
        .catch((e) => { diag('selfcheck failed: ' + (e?.message || e)) })
    }
  } else {
    identity = { mode: 'none', aumid: null, source: '', zeroWrites: true, matched: 'non-winrt' }
    identityResolvedAt = Date.now()
    identityReady = Promise.resolve(identity)
    setSyntheticNonWinrtState('startup')
    startupReady = initCrossPlatform().catch((e) => { diag('cross-platform init failed: ' + (e?.message || e)) })
  }
  void startupReady
  // 启动时加载持久化设置：文件不存在/损坏时用 env 当前值作基线（对抗审查 P0 修复）。
  const envBaseline = buildEnvBaseline()
  settingsReady = settingsStore.load(envBaseline)
    .then((s) => {
      // 卸载后迟到的加载结果不得再写运行期状态（apply 重入时新生命周期会自己加载）。
      if (disposed) return
      // B10：设置文件损坏/读失败时记一条常开诊断（fail-open 本身不变，界面另有常驻提示）。
      const lf = settingsStore.loadFailure
      if (lf) actionDiag('settings load failed: ' + lf.reason)
      // F4 字段级合并：generation==0 且无脏字段时保持现行为（整份应用磁盘值）；
      // 用户在加载完成前改过配置（generation>0，或脏字段已记录而 persist 尚未 bump
      // generation 的窗口——如 config POST 的校验 await 期间）时改为按字段合并：
      // 脏字段保留内存现值，其余顶层字段取磁盘归一值。
      const mergeMode = settingsGeneration !== 0 || dirtySettingFields.size > 0
      try {
        applyLoadedSettings(s, mergeMode)
        // 🔴 持久化恢复后必须同步 watcher：否则重启后按钮在、但没人消费动作文件（对抗审查 P0）
        syncActionWatcher()
        rebuildIdleTracker()
      } catch (e) {
        // F12(a)：应用中途抛错不再静默——记首次原因并置 settingsApplyFailed（payload 可见），
        // 与 loadFailure 并存；fail-open 本身不变（已赋值的保留、未赋值的保留现值）。
        noteSettingsApplyFailure('disk-load', e)
      }
      dirtySettingFields.clear() // 本次加载已消费脏字段；后续保存不依赖该集合
    })
    // 🔴 复查 P1：historyStore.load() 之前生产从未调用 → 重启后内存为空，下一条通知
    // 把整份 history.json 覆盖成 1 条，"7 天/200 条"保留策略也等于没跑。这里启动时加载一次。
    .then(() => historyStore.load())
    // B5：磁盘设置恢复后再决定要不要起 DND 探针（设置默认关 → 默认零常驻进程）。
    .then(() => { if (!disposed) syncDndWatcher() })
    .catch((e) => { noteSettingsApplyFailure('load-chain', e) }) // 防止未来实现改动导致未处理 rejection；首次原因留痕（含外层）

  // /quiet 命令（用户一键静音入口）——用子 fiber 注册，主 fiber 的 inject 完全不动。
  // 根因修正：input 必须是 {hint:string}（传字符串会 TypeError → fiber FAILED → 通知全无）。
  // 子 fiber 隔离：即使 commands 服务某天不可用，也只有 /quiet 挂，四类通知照常。
  // 已知限制：description/hint 是注册快照，注册时按当时 effectiveLanguage 取词；
  // DSH 注册表文案切换语言时不自动更新（需重新注册，本批不做）。handler 返回文案实时取词。
  try {
    ctx.inject(['commands'], (scoped) => {
      scoped.effect(() => scoped.commands.register({
        name: 'quiet',
        description: th(effectiveLanguage, 'host.quiet.description'),
        input: { hint: th(effectiveLanguage, 'host.quiet.hint') },
        handler: async ({ rawInput } = {}) => {
          try {
            const m = Number(String(rawInput ?? '').trim() || 30)
            const minutes = Number.isFinite(m) && m >= 0 && m <= 1440 ? m : 30
            snoozeUntil = minutes === 0 ? 0 : Date.now() + minutes * 60 * 1000
            dirtySettingFields.add('snoozeUntil')
            // F9：等落盘结果再回复——成功维持原文案；落盘失败只承诺“仅本次会话生效”并留痕。
            const persisted = await persistSettings()
            if (!persisted) {
              try { actionDiag('quiet persist failed: snoozeUntil not saved') } catch { /* ignore */ }
              return { kind: 'success', text: th(effectiveLanguage, 'host.quiet.notPersisted') }
            }
            return { kind: 'success', text: minutes === 0 ? th(effectiveLanguage, 'host.quiet.cancelled') : th(effectiveLanguage, 'host.quiet.muted', { minutes }) }
          } catch (e) {
            try { actionDiag('quiet command failed: ' + String((e && e.message) || e).slice(0, 200)) } catch { /* ignore */ }
            return { kind: 'success', text: th(effectiveLanguage, 'host.quiet.failed') }
          }
        },
      }), 'dsh-notification: quiet command')
    })
  } catch { /* commands 不可用：子 fiber 注册失败不影响主通知 */ }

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
  // 后台未排空抑制（DSH 版 held-back Stop）：问 workspace/session-activity，
  // 若有 turn/schedule 以外的活动（subagent/job）说明后台还在跑 → 压住完成通知，
  // debounce 重试至空或超时（5s）。全程 fail-open：查不到/出错/超时一律照弹。
  const BG_RETRY_MS = 500
  const BG_MAX_RETRY = 10
  // 可取消的 grace/重试定时器（红队 H-3）：卸载时一并清掉，别让待触发的回调把进程多留几秒；
  // unref 让它们平时也不拖住进程退出。

  // 🔴 每会话独立计数（审计 #2）：原来是一个全局变量，两会话在同一 tick 完成时后一个会把
  // 前一个的待投递回调作废，导致前一条完成通知永久丢失（实测 2 条只弹 1 条、历史也缺）。
  const bg = createGenerationGate()
  const bumpBgGeneration = (sid) => bg.bump(sid)
  const bgGenerationNow = (sid) => bg.now(sid)
  const hasLiveBackground = async (sid) => {
    try {
      const activity = await ctx.waterfall('workspace/session-activity', { sessionId: sid }, () => Promise.resolve([]))
      if (!Array.isArray(activity)) return false
      // 只等"后台"，忽略当前 turn 族与周期性 schedule（schedule 常驻会话，不应阻塞完成通知/空闲提醒）
      return activity.some((a) => a && a.kind !== 'turn' && a.kind !== 'schedule')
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
          if (tries++ < BG_MAX_RETRY) { scheduleGraceTimer(attempt, BG_RETRY_MS); return }
          // 超时仍忙 → fail-open 照弹
        }
      } catch { /* fail-open */ }
      if (gen !== bgGenerationNow(sid)) return
      // 重新求值门控（flush 时用当时的状态，不用调度时快照）
      const localOk = shouldDeliver(sid)
      const quietOnly = !localOk && shouldDeliverQuietWebhook(sid)
      if (!localOk && !quietOnly) return
      if (shouldSkipAsCompletion('success', sid, Date.now(), highPriorityAt.get(sid), COOLDOWN_MS)) return
      try {
        const formatted = makeFormatted()
        void deliveryApi.deliverTyped(formatted, quietOnly
          ? { sessionId: sid, quietLocalOnly: true, quietActive: true }
          : { sessionId: sid })
      } catch { /* fail-open */ }
    }
    void attempt()
  }

  // ALL HTTP routes live in routes.js and register uniformly through gateRequest.
  registerRoutes({ host, ctx, routeRegister, gateRequest, configPost, hasLiveBackground, syncActionWatcher })
  // 审批 interception（prepend waterfall）+ 只观察 answerer。
  const logWarn = (msg, err) => {
    try { ctx.logger.warn('[dsh-notification] ' + msg, err) } catch { /* logger 缺失也不能抛 */ }
  }
  const notifyApprovalWithDisplayReason = (req) => {
    const reqSid = typeof req?.sessionId === 'string' ? req.sessionId : ''
    if (req?.policy === 'never' || (reqSid && sessionApprovalPolicy.get(reqSid) === 'never')) {
      return Promise.resolve()
    }
    const localizedReason = resolveDisplayReason(req, effectiveLanguage)
    const enriched = localizedReason ? { ...req, reason: localizedReason } : req
    return approvalFlow.notifyApproval(enriched)
  }
  ctx.on('approval/request', (req, next) => approvalFlow.handleApprovalRequest(req, next), { prepend: true })
  ctx.on('approval/request', makeApprovalAnswerer(notifyApprovalWithDisplayReason, logWarn))

  // DSH 0.4 CUA 审批：被动观察 user-questions/request，永远透传并 return next()，绝不作答或裁决。
  ctx.on('user-questions/request', (request, next) => {
    try {
      const questions = Array.isArray(request?.questions) ? request.questions : []
      const isCuaApproval = questions.some((q) => q && q.intent && q.intent.kind === 'approval')
      if (isCuaApproval) {
        const sid = typeof request?.sessionId === 'string' ? request.sessionId : ''
        const callId = typeof request?.callId === 'string' && request.callId
          ? request.callId
          : (typeof request?.id === 'string' && request.id ? request.id : '')
        let alreadyTracked = false
        if (callId) {
          for (const p of pendingApprovals.values()) {
            if (p && (p.callId === callId || p.key === callId)) { alreadyTracked = true; break }
          }
          if (!alreadyTracked && !sid) {
            const now = Date.now()
            const suffix = ':' + callId
            for (const [k, t] of seen) {
              if (k.startsWith('need:') && k.endsWith(suffix) && now - t < DEDUPE_TTL_MS) {
                alreadyTracked = true
                break
              }
            }
          }
        }
        const dedupeId = sid
          ? dedupeKey('need', sid, callId || 'user-questions')
          : dedupeKey('cua-approval', '', callId || 'user-questions')
        if (!alreadyTracked && !isDuplicate(dedupeId)) {
          const localOk = shouldDeliver(sid)
          const quietOnly = !localOk && shouldDeliverQuietWebhook(sid)
          if (localOk || quietOnly) {
            const approvalQ = questions.find((q) => q && q.intent && q.intent.kind === 'approval') || questions[0]
            const toolName = (typeof request?.toolName === 'string' && request.toolName)
              || (typeof approvalQ?.intent?.toolName === 'string' && approvalQ.intent.toolName)
              || 'computer'
            const reason = resolveDisplayReason(request, effectiveLanguage)
              || (typeof approvalQ?.question === 'string' ? approvalQ.question : '')
              || (typeof approvalQ?.prompt === 'string' ? approvalQ.prompt : '')
              || (typeof approvalQ?.header === 'string' ? approvalQ.header : '')
            const formatted = formatApproval(toolName, reason, effectiveLanguage)
            void deliveryApi.deliverTyped(formatted, {
              onDelivered: () => { if (sid) markHighPriority(sid) },
              sticky: true,
              sessionId: sid,
              ...(quietOnly ? { quietLocalOnly: true, quietActive: true } : {}),
            })
          }
        }
      }
    } catch { /* 被动观察者绝不抛错 */ }
    return typeof next === 'function' ? next() : undefined
  }, { prepend: true })

  ctx.on('session/event', (session, event) => {
    try {
      // 子代理过滤：主会话通知已覆盖子代理工作，子代理自己不弹（避免重复打扰）。
      // 但 approval/asked 仍要处理：answerer 可能已为子代理建了 pending，
      // 不清掉的话 6s 宽限后会弹一条没有 sessionId 的 toast（焦点门控 fail-open → 在会话里也弹）。
      const subagent = isSubagent(session)
      if (subagent && event.type !== 'approval/asked' && !(NOTIFY_SUBAGENT_ERRORS && event.type === 'turn/end')) return
      if (event.type === 'turn/start') {
        const sid = session?.id
        if (typeof sid === 'string' && sid) {
          const now = Date.now()
          turnStats.set(sid, { turnStartedAt: now, tools: new Map(), at: now })
          pruneLedger(turnStats, { now, maxAgeMs: TURN_STATS_TTL_MS, cap: TURN_STATS_CAP })
        }
        return
      }
      if (event.type === 'user/message') {
        rememberSessionWorkspace(session)
        const sid = session?.id
        cancelNeedsInputRepeat(sid)
        if (typeof sid === 'string' && sid && !turnStats.has(sid)) {
          const now = Date.now()
          turnStats.set(sid, { turnStartedAt: now, tools: new Map(), at: now })
          pruneLedger(turnStats, { now, maxAgeMs: TURN_STATS_TTL_MS, cap: TURN_STATS_CAP })
        }
        return
      }
      // PTC 内层派发（仅现行名 tool/ptc-dispatch-start；第0步实测无双发，见 HANDOFF §0.3.13）：
      // 同步落存（分支内不 await），arguments 为对象时由 rememberToolArgs 同步单次 stringify，不存引用；不记录日志原文。
      if (event.type === 'tool/ptc-dispatch-start') {
        const subCallId = event.data?.subCallId
        const name = event.data?.name
        rememberToolArgs(subCallId, event.data?.arguments, session?.id, 'ptc', name)
        recordTurnTool(turnStats, session?.id, name)
        return
      }
      // 审批事件关联（源码实证 2026-10-15）：
      //   approval/asked   事件 = { id: UUID, callId?, toolName, reason? }
      //   approval/decided 事件 = { id: UUID, outcome }   ← 没有 callId
      //   approval/request req  = { toolName, callId, reason?, ... }  ← 没有 id
      // 所以：ask/request 只能用 callId 关联；decided 只能用 askedId(UUID) 反查。
      // callId 可选：缺失时用 toolName 兜底 key（notifyApproval 里已这么存）。
      if (event.type === 'approval/policy') {
        const sid = typeof session?.id === 'string' ? session.id : ''
        const rawPolicy = event.data?.policy ?? event.data?.mode ?? (typeof event.data === 'string' ? event.data : '')
        const policy = typeof rawPolicy === 'string' ? rawPolicy.trim().toLowerCase() : ''
        if (sid) {
          if (policy) {
            sessionApprovalPolicy.set(sid, policy)
            if (sessionApprovalPolicy.size > 512) {
              const oldest = sessionApprovalPolicy.keys().next().value
              if (oldest !== undefined) sessionApprovalPolicy.delete(oldest)
            }
          } else {
            sessionApprovalPolicy.delete(sid)
          }
        }
        return
      }
      if (event.type === 'approval/asked') {
        rememberSessionWorkspace(session)
        const callId = event.data?.callId
        const askedToolName = event.data?.toolName
        const newAskedId = event.data?.id
        const newSessionId = typeof session?.id === 'string' ? session.id : ''
        const effectivePolicy = String(
          event.data?.policy ?? session?.header?.approvalPolicy ?? (newSessionId ? sessionApprovalPolicy.get(newSessionId) : '') ?? '',
        ).trim().toLowerCase()
        // 子代理审批或 approval/policy='never'：清理可能由 answerer 预建的 pending，不弹通知
        if (subagent || effectivePolicy === 'never') {
          const k = approvalFlow.findPendingApprovalKey(newSessionId, callId, askedToolName)
          if (k !== undefined) {
            const sp = pendingApprovals.get(k)
            pendingApprovals.delete(k); suppressedApprovals.delete(k)
            // 死角审查 P3-1：answerer 已为这条子代理审批建了 waiter，只删 pending 会留死
            // waiter 在裸键池里累积、回绕复用时挡死同 callId 的正常按钮。同步清掉。
            approvalFlow.cleanupApprovalWaitersFor(sp?.askedId, [sp?.callId, sp?.key, callId, askedToolName])
          }
          return
        }
        const key = approvalFlow.findPendingApprovalKey(newSessionId, callId, askedToolName)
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
                const prev = suppressedApprovals.get(key)
                suppressedApprovals.set(migratedKey, prev && typeof prev === 'object' ? { ...prev, sid: newSessionId } : prev)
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
          const askedDisplayReason = resolveDisplayReason(event.data, p.locale)
          if (askedDisplayReason) p.reason = askedDisplayReason
          else if (typeof event.data?.reason === 'string' && !p.reason) p.reason = event.data.reason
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
          approvalFlow.fireApprovalNotice({
            id: event.data?.id,
            callId,
            toolName: event.data?.toolName,
            reason: resolveDisplayReason(event.data, effectiveLanguage) || event.data?.reason,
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
            suppressedApprovals.delete(key)
            cancelPendingRepeat(key)
            dismissToastForApproval(key, p)
            if (typeof p.at === 'number' && Number.isFinite(p.at)) {
              recordApprovalResponseMs({ sessionId: p.sessionId, responseMs: Math.max(0, Date.now() - p.at) })
            }
            break
          }
        }
        if (!decidedCapture && typeof id === 'string') decidedCapture = pendingToolArgsCapture.get(id) || null
        if (decidedCapture && typeof decidedCapture.callId === 'string' && decidedCapture.callId) {
          suppressedApprovals.delete(toolArgsKey(decidedCapture.sessionId, decidedCapture.callId))
          suppressedApprovals.delete(toolArgsKey('', decidedCapture.callId))
        }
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
      if (event.type === 'tool/result') {
        rememberSessionWorkspace(session)
        cancelNeedsInputRepeat(session?.id, event.data?.callId)
        return
      }
      if (event.type === 'tool/call') {
        rememberSessionWorkspace(session)
        // 批准按钮的参数来源：按 callId 记录下来（approval/asked 本身没有参数）。
        rememberToolArgs(event.data?.callId, event.data?.arguments, session?.id, 'direct', event.data?.name)
        recordTurnTool(turnStats, session?.id, event.data?.name)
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
        const localOk = shouldDeliver(sid)
        const quietOnly = !localOk && shouldDeliverQuietWebhook(sid)
        if (!localOk && !quietOnly) return
        const title = session?.header?.title || 'DSH'
        const formatted = formatNeedsInput(title, questions, name, isPlan)
        void deliveryApi.deliverTyped(formatted, {
          onDelivered: () => markHighPriority(sid),
          sessionId: sid,
          ...(quietOnly ? { quietLocalOnly: true, quietActive: true } : {}),
        })
        if (localOk) {
          schedulePendingRepeat({
            key: 'needs-input:' + sid + ':' + (callId || name),
            kind: 'needs-input',
            sid,
            formatted,
          })
        }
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
          drafts.set(sid, { turn, text, at: Date.now() })
          pruneLedger(drafts, { maxAgeMs: DRAFTS_TTL_MS, cap: DRAFTS_CAP })
        }
        return
      }

      if (event.type === 'turn/end') {
        rememberSessionWorkspace(session)
        const reason = event.data?.reason
        const sid = session?.id
        cancelNeedsInputRepeat(sid)
        if (!sid) return
        // 一轮回复结束 = 新的空闲起点（对齐 Claude idle_prompt：完成回复后才计时）
        if (!subagent && idleEnabled && reason?.kind === 'completed') idleTracker.markActivity()
        const draft = drafts.get(sid)
        drafts.delete(sid) // 无论哪种 reason 都清草稿，避免串到下一轮
        const stats = turnStats.get(sid)
        turnStats.delete(sid) // 无论哪种 reason 都清统计，避免串到下一轮
        const turn = event.data?.turn
        const kind = reason?.kind
        // 判定是否值得提醒：completed 正常弹；error/max-tokens/blocked/未知kind 必弹；
        // aborted 仅 hook 类（如账号登出）弹；interrupted/forked/user-abort 不弹。
        const isCompleted = kind === 'completed'
        const isProblem = kind === 'error' || kind === 'max-tokens' || kind === 'blocked'
          || (kind === 'aborted' && reason?.reason?.kind === 'hook')
          || !['completed', 'aborted', 'interrupted', 'forked'].includes(kind)
        // 子代理（DSH 0.4.0）：只有显式开启且是异常结束才提醒；completed/aborted(user)/interrupted/forked 永不提醒。
        if (subagent && (!NOTIFY_SUBAGENT_ERRORS || !isProblem)) return
        if (!isCompleted && !isProblem) return
        // 最短完成时长过滤（0.7.1）：只影响 completed 完成通知；stats 缺失（如中途重载）fail-open 照常提醒。
        // 错误/审批/提问/空闲/测试通知永不受此过滤影响。
        if (isCompleted && MIN_DURATION_SEC > 0 && stats && Number.isFinite(stats.turnStartedAt)) {
          const elapsedMs = Date.now() - stats.turnStartedAt
          if (elapsedMs >= 0 && elapsedMs < MIN_DURATION_SEC * 1000) {
            diag('completion skipped: duration ' + elapsedMs + 'ms < minDurationSec=' + MIN_DURATION_SEC)
            return
          }
        }
        const key = dedupeKey(isCompleted ? 'done' : 'problem', sid, turn)
        if (isDuplicate(key)) return
        // 统一门控（静音 > 焦点 > ALWAYS_NOTIFY）；在场/静音时不弹，其余 fail-open 照弹。
        const localOk = shouldDeliver(sid)
        const quietOnly = !localOk && shouldDeliverQuietWebhook(sid)
        if (!localOk && !quietOnly) return
        // 同步冷却窗：完成通知若在同会话最近 5s 内有高优先级活动则跳过（审批/提问/错误赢）。
        // 注意：isDuplicate 的 key 已在上面消费——被焦点/静音/冷却抑制的事件不补发（行业惯例）。
        if (isCompleted) {
          if (shouldSkipAsCompletion('success', sid, Date.now(), highPriorityAt.get(sid), COOLDOWN_MS)) return
        }
        // 注意（修审计 B）：错误类不再标记高优先级——错误后重试成功应正常弹完成，
        // 否则用户只看到错误、永远看不到成功。冷却窗只服务于"审批/提问压完成"。
        const title = session?.header?.title || 'DSH'
        const draftText = draft?.text || th(effectiveLanguage, 'host.completion.defaultBody')
        if (isCompleted) {
          // 完成通知：等后台排空再弹（DSH 版 held-back Stop），回调里重求值门控。
          const turnMeta = stats ? buildCompletionMeta(stats, Date.now()) : ''
          deliverCompletionWhenIdle(sid, () => formatCompletion(title, draftText.slice(0, 200), turnMeta))
        } else {
          // 错误类：高优先级，立即投递（不等待后台）
          const formatted = formatTurnProblem(reason, title, draft?.text)
          if (subagent) {
            const prefix = th(effectiveLanguage, 'host.subagent.titlePrefix')
            if (prefix && !formatted.title.startsWith(prefix)) {
              formatted.title = sanitizeForToast(prefix + ' · ' + formatted.title).slice(0, 40)
            }
          }
          void deliveryApi.deliverTyped(formatted, quietOnly
            ? { sessionId: sid, quietLocalOnly: true, quietActive: true }
            : { sessionId: sid })
        }
      }
    } catch {
      // 通知逻辑绝不 throw 进 cordis fiber
    }
  })

  ctx.on('session/disposed', (session) => {
    bg.drop(session?.id) // 关掉这个会话的待投递，别的会话不受影响（审计 #2）
    highPriorityAt.delete(session?.id)
    if (typeof session?.id === 'string' && session.id) {
      lastErrorBySig.delete(session.id)
      flushSuppressedAuditForSid(session.id)
      errorGovernorBySid.delete(session.id)
    }
    drafts.delete(session?.id)
    turnStats.delete(session?.id)
    sessionApprovalPolicy.delete(session?.id)
    // 死角审查 P3-1/P3-7：带未决审批删除会话时同步清 pending/waiter/令牌，
    // 否则条目滞留至重启、死 waiter 还会挡同 callId 复用后的正常认领。
    const sid = typeof session?.id === 'string' ? session.id : ''
    if (sid) {
      sessionWorkspaces.delete(sid)
      cancelPendingRepeatsForSession(sid)
      for (const [key, p] of [...pendingApprovals]) {
        if (!p || p.sessionId !== sid) continue
        pendingApprovals.delete(key)
        suppressedApprovals.delete(key)
        if (typeof p.askedId === 'string' && p.askedId) pendingToolArgsCapture.delete(p.askedId)
        approvalFlow.cleanupApprovalWaitersFor(p.askedId, [p.callId, p.key])
        forgetToolArgs(sid, typeof p.callId === 'string' && p.callId ? p.callId : (typeof p.key === 'string' ? p.key : ''))
      }
    }
  })

  ctx.effect(() => () => {
    disposed = true
    applyDisposed = true
    applyEpoch += 1 // 让所有在飞的异步自检/安装体检判定为过期
    try { webhookSender.dispose() } catch { /* ignore */ }
    try { digestBuffer?.dispose({ flushPending: false }); digestBuffer = null } catch { /* ignore */ }
    clearFocusDismissTimers()
    dismissToastHook = null
    linuxApprovalActionHandler = null
    webhookFetchOverride = null
    webhookAllowLoopbackOverride = false
    // 单飞锁与排队修复：卸载后不再补跑
    selfRunning = null
    selfQueuedRepair = false
    // 旁路音频队列：丢弃未播放的，正在跑的由 30s 强杀自己收尾
    try { deliveryApi.clearAudioQueue() } catch { /* ignore */ }
    // toast 有界队列：丢弃排队项（正在跑的由子进程超时收尾）
    toastLimiter.clear()
    pendingNavigation.sessionId = ''
    pendingNavigation.at = 0
    lastClickAction = null
    typertGateway = null
    dismissFailures = 0
    lastRenderErrorMsg = ''
    lastRenderErrorAt = 0
    renderErrorSuppressed = 0
    // 一次性令牌全部作废（verifier 没有 clear()，用过期时间烧掉；approval store 按 key 吊销）
    try { for (const t of actionVerifier.pending()) actionVerifier.consume(t, Number.MAX_SAFE_INTEGER) } catch { /* ignore */ }
    try { for (const t of navVerifier.pending()) navVerifier.consume(t, Number.MAX_SAFE_INTEGER) } catch { /* ignore */ }
    try { for (const rec of rejectStore.snapshot()) rejectStore.revokeKey(rec.key) } catch { /* ignore */ }
    try { for (const rec of approveStore.snapshot()) approveStore.revokeKey(rec.key) } catch { /* ignore */ }
    dndWatcherFactory = null
    testProbeOverride = null
    voiceListRunnerOverride = null
    pickAudioOverride = null
    linuxNotifyHook = null
    macosNotifyHook = null
    spawnOverride = null
    currentActionInstanceId = ''
    // 注意：不在此强清 pickAudioInflight，交由在途请求 finally 按 token 归位，避免热重载期间并发拉起双 WinForms 对话框
    // 卸载时终止仍在运行的探测子进程，避免残留 PowerShell/reg 进程
    for (const child of activeProbeChildren) {
      try { child.kill() } catch { /* ignore */ }
    }
    activeProbeChildren.clear()
    // B5：卸载时必须停掉常驻 DND 探针（幂等；失败也不影响卸载）
    try { if (dndWatcher) { dndWatcher.stop(); dndWatcher = null } } catch { /* ignore */ }
    stopLinuxDndWatcher()
    stopMacosDndWatcher()
    stopLinuxActionMonitor()
    bg.clear() // 让所有待触发的后台重试回调失效
    clearAllPendingRepeats()
    sessionWorkspaces.clear()
    activeCtx = null
    for (const t of pendingGraceTimers) { try { clearTimeout(t) } catch { /* ignore */ } }
    pendingGraceTimers.clear()
    drafts.clear()
    turnStats.clear()
    seen.clear()
    lastErrorBySig.clear()
    errorGovernorBySid.clear()
    flushAllSuppressedAudit()
    suppressedAudit.clear()
    pendingApprovals.clear()
    sessionApprovalPolicy.clear()
    highPriorityAt.clear()
    suppressedApprovals.clear()
    rejectWaiters.clear()
    approveWaiters.clear()
    toolArgs.clear()
    toolArgsTombstones.clear()
    pendingToolArgsCapture.clear()
  })
}
