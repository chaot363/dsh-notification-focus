// origin: opencode-agent/hy4-flash-free | 2026-11-26T11:29:12+08:00 | 设置持久化模块：fail-open 读取 / 原子写入（已接入 index.js 的 load/config/动作通道）

// 设计目标（详见 docs/SETTINGS-PERSISTENCE.md）：
//   1. 绝不 throw：文件损坏、权限不足、路径不对一律回退默认值/当前值；
//   2. 只存白名单字段（enabled/types/typesMode/sounds/quiet/snoozeUntil/mutedSessions/language），不存任何凭据；
//   3. 原子写：临时文件 + rename，且写入串行化，不留半截 JSON；
//   4. 严格 schema：逐字段校验，非法字段单独丢弃，不整份作废；
//   5. 默认不接入：本模块只提供能力，集成指引写文档，index.js 保持原样。

import * as nodeFs from 'node:fs'
import * as nodePath from 'node:path'
import { homedir } from 'node:os'
import { SETTING_VALUES } from './i18n.js'
import { resolveStateDir } from './channel.js'
import {
  WEBHOOK_TEMPLATES,
  WEBHOOK_TRIGGERS,
  WEBHOOK_EVENT_KINDS,
  WEBHOOK_PAYLOAD_FORMATS,
  WEBHOOK_QUIET_POLICIES,
  MAX_WEBHOOK_SECRET_LEN,
  MAX_WEBHOOK_TARGETS,
  WEBHOOK_TARGET_ID_RE,
  MAX_WEBHOOK_TARGET_NAME_LEN,
  validateWebhookUrl,
  validateWebhookSecret,
  validateWebhookCustomHeaders,
  validateWebhookCustomTemplate,
  validateWebhookKinds,
  validateWebhookTarget,
  validateWebhookTargets,
  redactWebhookTargetForClient,
  migrateLegacyWebhookToTargets,
} from './webhook-contract.js'

export {
  WEBHOOK_TEMPLATES,
  WEBHOOK_TRIGGERS,
  WEBHOOK_EVENT_KINDS,
  WEBHOOK_PAYLOAD_FORMATS,
  WEBHOOK_QUIET_POLICIES,
  MAX_WEBHOOK_TARGETS,
  WEBHOOK_TARGET_ID_RE,
  MAX_WEBHOOK_TARGET_NAME_LEN,
  validateWebhookKinds,
  validateWebhookTarget,
  validateWebhookTargets,
  redactWebhookTargetForClient,
  migrateLegacyWebhookToTargets,
}

export const SCHEMA_VERSION = 1

// 与 index.js 的 VALID / SOUND_CHOICES 对齐（只读常量，来自该分支的 main 8634797）
export const VALID_TYPES = Object.freeze(['success', 'approval', 'needs-input', 'error', 'idle'])
export const SOUND_CHOICES = Object.freeze([
  'Notification.Default', 'Notification.IM', 'Notification.Mail',
  'Notification.Reminder', 'Notification.LoopingCall', 'Notification.LoopingAlarm',
  'Notification.LoopingAlarm2', 'Notification.LoopingCall2', 'None',
])
// 自定义提示音支持的 8 种本地音频扩展名（小写比较）。
export const AUDIO_EXTENSIONS = Object.freeze(['.wav', '.mp3', '.m4a', '.wma', '.aac', '.flac', '.ogg', '.opus'])

// 默认值与 index.js 进程内存默认一致：总开关开、类型全开、四种默认音效、无静音、无 snooze。
export const DEFAULT_STATE = Object.freeze({
  enabled: true,
  types: [],
  // 类型开关语义（2026-11-30 用户拍板）：'all' = 四类全开（旧默认）；'custom' = 只看 types，
  // types=[] 表示四类都不提醒。缺省/非法值一律按 'all' 处理，保证旧配置升级后仍是全开。
  typesMode: 'all',
  sounds: Object.freeze({
    success: 'Notification.IM',
    approval: 'Notification.Reminder',
    'needs-input': 'Notification.Mail',
    error: 'Notification.Default',
  }),
  quiet: Object.freeze({ start: '', end: '' }),
  snoozeUntil: 0,
  idleEnabled: false,
  idleMs: 60 * 1000,
  approvalGraceMs: 6000,
  // 最短通知时长（秒，0 = 不启用）：完成任务耗时低于该值时提醒，整数秒。
  // 旧配置缺字段由 mergeDefaults 补 0（完全等价旧行为，零破坏）。
  minDurationSec: 0,
  alwaysNotify: false,
  // 点通知回到 DSH（issue #4 用户拍板 2026-12-23）：新用户默认开启。
  // 旧配置里显式保存的 false 仍原样保留（validateState 只认 boolean，mergeDefaults 优先用文件值），
  // 只有缺失字段才落到这里的 true；DSH_NOTIFICATION_CLICK=0 仍可在 env 层显式关闭。
  clickEnabled: true,
  pauseButtons: false,
  approvalButtons: false,
  // 通知内"批准一次"是高级选项，默认关闭：默认只有导航/拒绝，没有授权按钮。
  approveEnabled: false,
  ttsEnabled: false,
  ttsVoice: '',
  // 语音播报语速：0.5~2.0，默认 1.0，落盘保留两位小数（非敏感，可导出/导入）。
  ttsRate: 1.0,
  customSounds: Object.freeze({}),
  soundVolume: 100,
  historyEnabled: true,
  // 按会话免打扰（🔔）：sessionId 字符串数组，命中者不弹 toast/不写历史/不播音效。
  mutedSessions: [],
  // B5 系统免打扰（Windows「请勿打扰」）时静音语音/自定义音：默认关；
  // 只门控插件自播的旁路音频，toast 与审批通知不受影响；读取失败一律 fail-open。
  respectSystemDnd: false,
  // 离席 Webhook（0.7.1+）：默认关闭；URL 常含第三方密钥，禁止导出/导入（见下方安全不变量）。
  webhookEnabled: false,
  webhookUrl: '',
  // 钉钉/飞书签名密钥（0.7.2+）：与 URL 同级别的凭据，绝不导出/导入，绝不出现在诊断报告。
  webhookSecret: '',
  webhookTemplate: 'generic',
  webhookTrigger: 'away',
  // 0.7.4 Webhook 富卡片与过滤（全部非敏感，可导出/导入）：
  // webhookKinds=[] 表示不过滤（全部事件类型）；webhookPayloadFormat 'text'|'card'；
  // webhookQuietPolicy 控制本机静音时段内的外发策略。
  webhookKinds: [],
  webhookPayloadFormat: 'text',
  webhookQuietPolicy: 'follow-local',
  // 自定义 Webhook 请求头与 JSON 载荷模板（0.8.0+）：与 URL 同属敏感配置，绝不导出/导入。
  webhookCustomHeaders: Object.freeze({}),
  webhookCustomTemplate: '',
  // 0.8.0 多通道 Webhook 目标（最多 4 个，含 URL/密钥，绝不导出/导入）。
  webhookTargets: [],
  // 0.8.0 突发汇总窗口（秒，0=关闭；非零钳制 5..60；非敏感，可导出/导入）。
  digestWindowSec: 0,
  // 0.8.0 自动清除已处理/过期通知（布尔，默认 true；非敏感，可导出/导入）。
  autoDismissToasts: true,
  // 0.7.5+ 标签页标题角标与未读计数（布尔，默认 true；非敏感，可导出/导入）。
  tabTitleBadge: true,
  // 0.8.0 按工作区规则（规范化路径 -> 'muted'|'urgent-only'|'always-notify'，最多 50 条，含本机路径绝不导出/导入）。
  workspaceRules: Object.freeze({}),
  // 0.7.4 W3：待处理提醒重复推一下（秒，0=关闭；非零钳制 30..1800）、离席首次升级 Webhook、
  // 按工作区路径免打扰（仅本机生效，绝不导出/导入）、按星期静音（0=周日..6=周六，空=每天）。
  repeatPendingSec: 0,
  escalatePendingToWebhook: false,
  mutedWorkspaces: [],
  quietDays: [],
  // DSH 0.4 子代理出错提醒：默认关，纯非敏感布尔。
  notifySubagentErrors: false,
  // 0.4.1 / 0.8.0 非敏感偏好：CUA 静默窗口（0..120000ms，0=关）、定时任务通知模式、远端 Web 镜像开关。
  cuaQuietWindowMs: 0,
  scheduleNotifyMode: 'errors-only',
  remoteWebMirror: false,
  // 界面语言设置（i18n P1）：auto=跟随 DSH 全局语言（默认，与旧行为等价），其余为六种手动语言。
  language: 'auto',
})

export const CUA_QUIET_WINDOW_MAX_MS = 120000
export const SCHEDULE_NOTIFY_MODES = Object.freeze(['errors-only', 'all', 'silent'])

export const VOICE_RE = /^(?!-)[\p{L}\p{M}\p{N} ._()+-]{0,100}$/u
// 允许中文路径；只挡控制字符/URL/通配符/UNC/引号，要求 Windows 绝对路径
const LOCAL_PATH_RE = /^[A-Za-z]:[\\\/][^\u0000-\u001f\u007f*?"<>|]+$/
// non-win32（Linux/macOS）安全 POSIX 绝对路径：拒绝控制字符/通配符/引号/URL 形状
const POSIX_PATH_RE = /^\/[^\u0000-\u001f\u007f*?"<>|]+$/
// 会话 ID 形状与 index.js 的导航/审批键一致；按会话免打扰用它逐元素过滤。
const SESSION_ID_RE = /^[A-Za-z0-9_.:-]{1,200}$/
const MAX_MUTED_SESSIONS = 200
export const MUTED_WORKSPACES_MAX = 50
export const WORKSPACE_RULES_MAX = 50
export const WORKSPACE_RULE_VALUES = Object.freeze(['muted', 'urgent-only', 'always-notify'])

function normalizeWorkspacePath(raw) {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 260 || /[\u0000-\u001f\u007f]/.test(trimmed)) return ''
  let norm = trimmed.replace(/\\/g, '/')
  while (norm.length > 1 && norm.endsWith('/')) {
    if (/^[A-Za-z]:\/$/.test(norm)) break
    norm = norm.slice(0, -1)
  }
  if (!norm || norm.length > 260) return ''
  return norm
}

// 自定义音只接受本地路径的白名单字符；不允许 URL、通配符或引号。
// Windows 保持原严格规则；non-win32 接受安全 POSIX 绝对路径（无 .. 段）。
export function validAudioPath(value, platform = process.platform) {
  if (typeof value !== 'string' || value.length > 4096) return false
  if (value.includes('://')) return false
  if (/[\u0000-\u001f\u007f*?"<>|]/.test(value)) return false
  // 扩展名必须属于 8 种受支持音频格式（大小写不敏感）。
  const lastSlash = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'))
  const baseName = value.slice(lastSlash + 1)
  const dot = baseName.lastIndexOf('.')
  if (dot <= 0) return false
  const ext = baseName.slice(dot).toLowerCase()
  if (!AUDIO_EXTENSIONS.includes(ext)) return false
  if (platform === 'win32') {
    return LOCAL_PATH_RE.test(value) && !value.startsWith('\\\\')
  }
  if (!POSIX_PATH_RE.test(value)) return false
  if (value.split('/').includes('..')) return false
  return true
}

// Webhook URL 安全校验（离席推送）：与 webhook-contract.js 同源（零重复 SSRF 规则）。
// 设置页/状态校验更严格：原始字符串含任意空白/控制字符（含首尾空白）一律拒绝；
// 而 sendWebhookNotification 可 trim 用户输入，两者各自保持既有契约。
export function validWebhookUrl(value) {
  if (typeof value !== 'string') return false
  if (/[\u0000-\u001f\u007f\s]/.test(value)) return false
  return validateWebhookUrl(value).ok
}

const HHMM_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/
const QUIET_RAW_RE = /^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function validHHMM(s) {
  return typeof s === 'string' && (s === '' || HHMM_RE.test(s))
}

// quiet 接受两种形状：{start,end} 或 env 风的 'HH:MM-HH:MM'；空串表示关闭。
function normalizeQuiet(value) {
  if (typeof value === 'string') {
    if (value === '') return { start: '', end: '' }
    const m = QUIET_RAW_RE.exec(value)
    if (!m || !validHHMM(m[1]) || !validHHMM(m[2])) return null
    return { start: m[1], end: m[2] }
  }
  if (!isPlainObject(value)) return null
  if (!validHHMM(value.start) || !validHHMM(value.end)) return null
  return { start: value.start, end: value.end }
}

// 只保留白名单字段；每个字段独立判断，非法字段丢弃、其余照常保留。
export function validateState(state, now = Date.now(), platform = process.platform) {
  const out = {}
  if (!isPlainObject(state)) return out

  if (typeof state.enabled === 'boolean') out.enabled = state.enabled

  if (Array.isArray(state.types)) {
    const seen = new Set()
    const types = []
    for (const t of state.types) {
      if (typeof t === 'string' && VALID_TYPES.includes(t) && !seen.has(t)) {
        seen.add(t)
        types.push(t)
      }
    }
    out.types = types // 空数组合法（= 全开/全关，取决于 typesMode），保留以免被默认值覆盖
  }

  // 类型开关语义：只接受 'all'|'custom'。缺省（旧文件）不写入 → mergeDefaults 补 'all'（旧语义）；
  // 非法值按约束回退 'all'，绝不因为一个坏值让用户的通知突然全关。
  if (state.typesMode === 'all' || state.typesMode === 'custom') out.typesMode = state.typesMode
  else if (state.typesMode !== undefined) out.typesMode = 'all'

  // 🔔 按会话免打扰：只接受 sessionId 形状的字符串，非法元素单独丢弃、去重、最多 200 个。
  if (Array.isArray(state.mutedSessions)) {
    const seen = new Set()
    const mutedSessions = []
    for (const sid of state.mutedSessions) {
      if (typeof sid !== 'string' || !SESSION_ID_RE.test(sid) || seen.has(sid)) continue
      seen.add(sid)
      mutedSessions.push(sid)
      if (mutedSessions.length >= MAX_MUTED_SESSIONS) break
    }
    out.mutedSessions = mutedSessions // 空数组合法（= 无人免打扰），保留以免被默认值覆盖
  }

  if (isPlainObject(state.sounds)) {
    const sounds = {}
    // 只遍历白名单 key，天然挡掉 __proto__ / constructor 之类的原型污染
    for (const k of VALID_TYPES) {
      if (!Object.prototype.hasOwnProperty.call(state.sounds, k)) continue
      const v = state.sounds[k]
      if (typeof v === 'string' && SOUND_CHOICES.includes(v)) sounds[k] = v
    }
    // 全无效 → 丢弃整个字段，回退默认音效
    if (Object.keys(sounds).length > 0) out.sounds = sounds
  }

  const quiet = normalizeQuiet(state.quiet)
  if (quiet) out.quiet = quiet

  // 上界必须存在：否则损坏/篡改文件里的 1e300 会让 isSnoozed() 恒真 = 永久静音（对抗审查 P2-2）。
  // snoozeUntil 是**绝对时间戳**（毫秒），所以上界必须相对 now：上限 30 天，
  // 远超 snooze 路由自身允许的 1440 分钟（C1 第 2 轮 R1：旧上界 30*864e5 是 1970 年起的 30 天，
  // 任何真实静音都会被丢弃，静音永远不跨重启）。
  if (Number.isSafeInteger(state.snoozeUntil) && state.snoozeUntil >= 0 && state.snoozeUntil <= now + 30 * 864e5) {
    out.snoozeUntil = state.snoozeUntil
  }

  // 空闲提醒：开关必须 boolean；阈值 1 秒 ~ 24 小时，超界丢弃回默认
  if (typeof state.idleEnabled === 'boolean') out.idleEnabled = state.idleEnabled
  const im = Number(state.idleMs)
  if (state.idleMs !== undefined && Number.isFinite(im) && im >= 1000 && im <= 24 * 60 * 60 * 1000) {
    out.idleMs = im
  }
  const ag = Number(state.approvalGraceMs)
  if (state.approvalGraceMs !== undefined && Number.isFinite(ag) && ag >= 0 && ag <= 60000) {
    out.approvalGraceMs = ag
  }
  // minDurationSec：只认真正的 number（拒 boolean/null/''/对象等 Number() 强转陷阱），
  // 范围 [0, 3600] 秒，四舍五入成整数；越界/NaN/非法一律丢弃回默认 0。
  if (Object.prototype.hasOwnProperty.call(state, 'minDurationSec')
    && typeof state.minDurationSec === 'number' && Number.isFinite(state.minDurationSec)
    && state.minDurationSec >= 0 && state.minDurationSec <= 3600) {
    const rounded = Math.round(state.minDurationSec)
    out.minDurationSec = rounded === 0 ? 0 : rounded
  }
  if (typeof state.alwaysNotify === 'boolean') out.alwaysNotify = state.alwaysNotify
  for (const key of ['clickEnabled', 'pauseButtons', 'approvalButtons', 'approveEnabled', 'ttsEnabled', 'historyEnabled']) {
    if (typeof state[key] === 'boolean') out[key] = state[key]
  }
  if (typeof state.ttsVoice === 'string' && VOICE_RE.test(state.ttsVoice)) out.ttsVoice = state.ttsVoice
  // 语音播报语速：只认有限 number，钳制到 [0.5, 2.0] 并四舍五入到两位小数；非法值丢弃回默认 1.0。
  if (typeof state.ttsRate === 'number' && Number.isFinite(state.ttsRate)) {
    out.ttsRate = Math.round(Math.max(0.5, Math.min(2.0, state.ttsRate)) * 100) / 100
  }
  // B5：系统免打扰静音开关，默认关；坏值直接丢弃（保持默认关），绝不因坏值变成开
  if (typeof state.respectSystemDnd === 'boolean') out.respectSystemDnd = state.respectSystemDnd
  // 离席 Webhook 与 DSH 0.4 子代理错误提醒（0.7.1+）：
  // 布尔只认 boolean；枚举只认白名单（非法回退默认）；URL 仅接受 ''（清空）或严格公网 HTTPS，
  // 非法 URL 直接丢弃不落盘（绝不把坏地址或内网地址存进设置）。
  if (typeof state.webhookEnabled === 'boolean') out.webhookEnabled = state.webhookEnabled
  if (typeof state.notifySubagentErrors === 'boolean') out.notifySubagentErrors = state.notifySubagentErrors
  if (state.webhookTemplate !== undefined) {
    out.webhookTemplate = WEBHOOK_TEMPLATES.includes(state.webhookTemplate) ? state.webhookTemplate : 'generic'
  }
  if (state.webhookTrigger !== undefined) {
    out.webhookTrigger = WEBHOOK_TRIGGERS.includes(state.webhookTrigger) ? state.webhookTrigger : 'away'
  }
  // 0.7.4：事件类型过滤白名单（共享契约校验，非法整组丢弃回默认 []）。
  if (state.webhookKinds !== undefined) {
    const kindsCheck = validateWebhookKinds(state.webhookKinds)
    if (kindsCheck.ok) out.webhookKinds = kindsCheck.kinds
  }
  if (state.webhookPayloadFormat !== undefined) {
    out.webhookPayloadFormat = WEBHOOK_PAYLOAD_FORMATS.includes(state.webhookPayloadFormat)
      ? state.webhookPayloadFormat
      : 'text'
  }
  if (state.webhookQuietPolicy !== undefined) {
    out.webhookQuietPolicy = WEBHOOK_QUIET_POLICIES.includes(state.webhookQuietPolicy)
      ? state.webhookQuietPolicy
      : 'follow-local'
  }
  if (state.webhookUrl === '') out.webhookUrl = ''
  else if (validWebhookUrl(state.webhookUrl)) out.webhookUrl = state.webhookUrl
  // 签名密钥：'' 合法（= 不签名，允许清空）；共享 webhook-contract.js 校验（<=512、无控制字符、不 trim）。
  if (state.webhookSecret !== undefined) {
    const secretCheck = validateWebhookSecret(state.webhookSecret)
    if (secretCheck.ok) out.webhookSecret = secretCheck.secret
  }
  // 自定义 Webhook 请求头/模板：共享校验器；非法值单独丢弃回默认。
  if (state.webhookCustomHeaders !== undefined) {
    const headersCheck = validateWebhookCustomHeaders(state.webhookCustomHeaders)
    if (headersCheck.ok) out.webhookCustomHeaders = { ...headersCheck.headers }
  }
  if (state.webhookCustomTemplate !== undefined) {
    const templateCheck = validateWebhookCustomTemplate(state.webhookCustomTemplate)
    if (templateCheck.ok) out.webhookCustomTemplate = templateCheck.template
  }
  // 界面语言（i18n P1）：只接受 auto|六语白名单；非法值（含非字符串）归一为 'auto'（跟随全局，安全回退）。
  // 缺省（旧文件）不写入 → mergeDefaults 补 'auto'。
  if (state.language !== undefined) out.language = SETTING_VALUES.includes(state.language) ? state.language : 'auto'
  if (isPlainObject(state.customSounds)) {
    const sounds = {}
    for (const k of VALID_TYPES) {
      if (!Object.prototype.hasOwnProperty.call(state.customSounds, k)) continue
      if (validAudioPath(state.customSounds[k], platform)) sounds[k] = state.customSounds[k]
    }
    out.customSounds = sounds
  }
  if (typeof state.soundVolume === 'number' && Number.isFinite(state.soundVolume)) {
    out.soundVolume = Math.max(0, Math.min(100, Math.round(state.soundVolume)))
  }

  // 0.7.4 W3：待处理提醒重复间隔（秒）：0=关；>=1 四舍五入并钳制到 [30, 1800]；非有限/非 number 丢弃。
  if (typeof state.repeatPendingSec === 'number' && Number.isFinite(state.repeatPendingSec)) {
    out.repeatPendingSec = state.repeatPendingSec >= 1
      ? Math.max(30, Math.min(1800, Math.round(state.repeatPendingSec)))
      : 0
  }
  if (typeof state.escalatePendingToWebhook === 'boolean') {
    out.escalatePendingToWebhook = state.escalatePendingToWebhook
  }
  if (Array.isArray(state.mutedWorkspaces)) {
    const seen = new Set()
    const mutedWorkspaces = []
    for (const raw of state.mutedWorkspaces) {
      const norm = normalizeWorkspacePath(raw)
      if (!norm) continue
      const dedupeKey = platform === 'win32' ? norm.toLowerCase() : norm
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      mutedWorkspaces.push(norm)
      if (mutedWorkspaces.length >= MUTED_WORKSPACES_MAX) break
    }
    out.mutedWorkspaces = mutedWorkspaces
  }
  // 0.8.0 多通道 Webhook 目标（最多 4 个，非法整组丢弃回默认 []）。
  if (state.webhookTargets !== undefined) {
    const targetsCheck = validateWebhookTargets(state.webhookTargets)
    if (targetsCheck.ok) out.webhookTargets = targetsCheck.targets
  }
  // 0.8.0 突发汇总窗口（秒）：0=关闭；>0 四舍五入并钳制到 [5, 60]；非有限/非 number 丢弃。
  if (typeof state.digestWindowSec === 'number' && Number.isFinite(state.digestWindowSec)) {
    out.digestWindowSec = state.digestWindowSec > 0
      ? Math.max(5, Math.min(60, Math.round(state.digestWindowSec)))
      : 0
  }
  if (typeof state.autoDismissToasts === 'boolean') {
    out.autoDismissToasts = state.autoDismissToasts
  }
  if (typeof state.tabTitleBadge === 'boolean') {
    out.tabTitleBadge = state.tabTitleBadge
  }
  if (typeof state.cuaQuietWindowMs === 'number' && Number.isFinite(state.cuaQuietWindowMs)) {
    const clamped = Math.max(0, Math.min(CUA_QUIET_WINDOW_MAX_MS, Math.round(state.cuaQuietWindowMs)))
    out.cuaQuietWindowMs = clamped === 0 ? 0 : clamped
  }
  if (state.scheduleNotifyMode !== undefined) {
    out.scheduleNotifyMode = SCHEDULE_NOTIFY_MODES.includes(state.scheduleNotifyMode)
      ? state.scheduleNotifyMode
      : 'errors-only'
  }
  if (typeof state.remoteWebMirror === 'boolean') {
    out.remoteWebMirror = state.remoteWebMirror
  }
  // 0.8.0 按工作区规则（规范化路径 -> 'muted'|'urgent-only'|'always-notify'，最多 50 条）。
  if (isPlainObject(state.workspaceRules)) {
    const seen = new Set()
    const workspaceRules = {}
    let count = 0
    for (const rawKey of Object.keys(state.workspaceRules)) {
      if (rawKey === '__proto__' || rawKey === 'constructor' || rawKey === 'prototype') continue
      const val = state.workspaceRules[rawKey]
      if (typeof val !== 'string' || !WORKSPACE_RULE_VALUES.includes(val)) continue
      const norm = normalizeWorkspacePath(rawKey)
      if (!norm) continue
      const dedupeKey = platform === 'win32' ? norm.toLowerCase() : norm
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      workspaceRules[norm] = val
      count += 1
      if (count >= WORKSPACE_RULES_MAX) break
    }
    out.workspaceRules = workspaceRules
  }
  if (Array.isArray(state.quietDays)) {
    const days = new Set()
    for (const d of state.quietDays) {
      if (typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6) days.add(d)
    }
    out.quietDays = [...days].sort((a, b) => a - b)
  }

  return out
}

// 校验 + 补默认，返回全新的普通对象（调用方改它不会污染 DEFAULT_STATE）。
export function mergeDefaults(partial, platform = process.platform) {
  const clean = validateState(partial, Date.now(), platform)
  return {
    version: SCHEMA_VERSION,
    enabled: clean.enabled !== undefined ? clean.enabled : DEFAULT_STATE.enabled,
    types: clean.types !== undefined ? clean.types.slice() : DEFAULT_STATE.types.slice(),
    typesMode: clean.typesMode !== undefined ? clean.typesMode : DEFAULT_STATE.typesMode,
    sounds: clean.sounds !== undefined ? { ...clean.sounds } : { ...DEFAULT_STATE.sounds },
    quiet: clean.quiet !== undefined ? { ...clean.quiet } : { ...DEFAULT_STATE.quiet },
    snoozeUntil: clean.snoozeUntil !== undefined ? clean.snoozeUntil : DEFAULT_STATE.snoozeUntil,
    idleEnabled: clean.idleEnabled !== undefined ? clean.idleEnabled : DEFAULT_STATE.idleEnabled,
    idleMs: clean.idleMs !== undefined ? clean.idleMs : DEFAULT_STATE.idleMs,
    approvalGraceMs: clean.approvalGraceMs !== undefined ? clean.approvalGraceMs : DEFAULT_STATE.approvalGraceMs,
    minDurationSec: clean.minDurationSec !== undefined ? clean.minDurationSec : DEFAULT_STATE.minDurationSec,
    alwaysNotify: clean.alwaysNotify !== undefined ? clean.alwaysNotify : DEFAULT_STATE.alwaysNotify,
    clickEnabled: clean.clickEnabled !== undefined ? clean.clickEnabled : DEFAULT_STATE.clickEnabled,
    pauseButtons: clean.pauseButtons !== undefined ? clean.pauseButtons : DEFAULT_STATE.pauseButtons,
    approvalButtons: clean.approvalButtons !== undefined ? clean.approvalButtons : DEFAULT_STATE.approvalButtons,
    approveEnabled: clean.approveEnabled !== undefined ? clean.approveEnabled : DEFAULT_STATE.approveEnabled,
    ttsEnabled: clean.ttsEnabled !== undefined ? clean.ttsEnabled : DEFAULT_STATE.ttsEnabled,
    ttsVoice: clean.ttsVoice !== undefined ? clean.ttsVoice : DEFAULT_STATE.ttsVoice,
    ttsRate: clean.ttsRate !== undefined ? clean.ttsRate : DEFAULT_STATE.ttsRate,
    customSounds: clean.customSounds !== undefined ? { ...clean.customSounds } : { ...DEFAULT_STATE.customSounds },
    soundVolume: clean.soundVolume !== undefined ? clean.soundVolume : DEFAULT_STATE.soundVolume,
    historyEnabled: clean.historyEnabled !== undefined ? clean.historyEnabled : DEFAULT_STATE.historyEnabled,
    mutedSessions: clean.mutedSessions !== undefined ? clean.mutedSessions.slice() : DEFAULT_STATE.mutedSessions.slice(),
    respectSystemDnd: clean.respectSystemDnd !== undefined ? clean.respectSystemDnd : DEFAULT_STATE.respectSystemDnd,
    webhookEnabled: clean.webhookEnabled !== undefined ? clean.webhookEnabled : DEFAULT_STATE.webhookEnabled,
    webhookUrl: clean.webhookUrl !== undefined ? clean.webhookUrl : DEFAULT_STATE.webhookUrl,
    webhookSecret: clean.webhookSecret !== undefined ? clean.webhookSecret : DEFAULT_STATE.webhookSecret,
    webhookTemplate: clean.webhookTemplate !== undefined ? clean.webhookTemplate : DEFAULT_STATE.webhookTemplate,
    webhookTrigger: clean.webhookTrigger !== undefined ? clean.webhookTrigger : DEFAULT_STATE.webhookTrigger,
    webhookKinds: clean.webhookKinds !== undefined ? clean.webhookKinds.slice() : DEFAULT_STATE.webhookKinds.slice(),
    webhookPayloadFormat: clean.webhookPayloadFormat !== undefined ? clean.webhookPayloadFormat : DEFAULT_STATE.webhookPayloadFormat,
    webhookQuietPolicy: clean.webhookQuietPolicy !== undefined ? clean.webhookQuietPolicy : DEFAULT_STATE.webhookQuietPolicy,
    webhookCustomHeaders: clean.webhookCustomHeaders !== undefined ? { ...clean.webhookCustomHeaders } : { ...DEFAULT_STATE.webhookCustomHeaders },
    webhookCustomTemplate: clean.webhookCustomTemplate !== undefined ? clean.webhookCustomTemplate : DEFAULT_STATE.webhookCustomTemplate,
    webhookTargets: clean.webhookTargets !== undefined
      ? clean.webhookTargets.map((t) => ({
        ...t,
        kinds: t.kinds.slice(),
        workspaces: Array.isArray(t.workspaces) ? t.workspaces.slice() : [],
        customHeaders: { ...t.customHeaders },
      }))
      : DEFAULT_STATE.webhookTargets.slice(),
    digestWindowSec: clean.digestWindowSec !== undefined ? clean.digestWindowSec : DEFAULT_STATE.digestWindowSec,
    autoDismissToasts: clean.autoDismissToasts !== undefined ? clean.autoDismissToasts : DEFAULT_STATE.autoDismissToasts,
    tabTitleBadge: clean.tabTitleBadge !== undefined ? clean.tabTitleBadge : DEFAULT_STATE.tabTitleBadge,
    workspaceRules: clean.workspaceRules !== undefined ? { ...clean.workspaceRules } : { ...DEFAULT_STATE.workspaceRules },
    repeatPendingSec: clean.repeatPendingSec !== undefined ? clean.repeatPendingSec : DEFAULT_STATE.repeatPendingSec,
    escalatePendingToWebhook: clean.escalatePendingToWebhook !== undefined ? clean.escalatePendingToWebhook : DEFAULT_STATE.escalatePendingToWebhook,
    mutedWorkspaces: clean.mutedWorkspaces !== undefined ? clean.mutedWorkspaces.slice() : DEFAULT_STATE.mutedWorkspaces.slice(),
    quietDays: clean.quietDays !== undefined ? clean.quietDays.slice() : DEFAULT_STATE.quietDays.slice(),
    notifySubagentErrors: clean.notifySubagentErrors !== undefined ? clean.notifySubagentErrors : DEFAULT_STATE.notifySubagentErrors,
    cuaQuietWindowMs: clean.cuaQuietWindowMs !== undefined ? clean.cuaQuietWindowMs : DEFAULT_STATE.cuaQuietWindowMs,
    scheduleNotifyMode: clean.scheduleNotifyMode !== undefined ? clean.scheduleNotifyMode : DEFAULT_STATE.scheduleNotifyMode,
    remoteWebMirror: clean.remoteWebMirror !== undefined ? clean.remoteWebMirror : DEFAULT_STATE.remoteWebMirror,
    language: clean.language !== undefined ? clean.language : DEFAULT_STATE.language,
  }
}

const CONFIG_EXPORT_SCHEMA = 'dsh-notification-config'

// 可移植配置导出快照（纯函数）：mergeDefaults 补全后剔除易变/禁用字段。
// 永不导出 snoozeUntil（临时静音时间戳）、pauseButtons（已下线的暂停按钮开关）、
// version（schema 由 schemaVersion 表达），也不含凭据/历史/会话数据。
// 🔒 安全不变量：webhookUrl 常内嵌第三方密钥（Bark device key、Slack/Discord/飞书 token），
// 绝不导出；webhookEnabled 同样删除（否则导入一个空 URL 却启用开关会产生误导状态）。
// mutedWorkspaces 包含本机绝对路径，同属本机隐私，绝不导出/导入。
// 只保留非敏感的 webhookTemplate/webhookTrigger 以便用户迁移模板选择。
export function exportConfigSnapshot(state, { pluginVersion = '', platform = process.platform } = {}) {
  const settings = mergeDefaults(state, platform)
  delete settings.version
  delete settings.snoozeUntil
  delete settings.pauseButtons
  delete settings.webhookUrl
  delete settings.webhookEnabled
  delete settings.webhookSecret
  delete settings.webhookCustomHeaders
  delete settings.webhookCustomTemplate
  delete settings.webhookTargets
  delete settings.workspaceRules
  delete settings.mutedWorkspaces
  return {
    schema: CONFIG_EXPORT_SCHEMA,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    pluginVersion: String(pluginVersion || ''),
    settings,
  }
}

function failImport(error, ignoredKeys = []) {
  return { ok: false, error, settings: null, appliedKeys: [], ignoredKeys }
}

// 解析/校验导入的配置（纯函数）：接受包装快照（schema+settings）或扁平设置对象，
// 严格走 validateState 白名单并剔除 snoozeUntil/pauseButtons（导入绝不静音或复活下线开关）。
// 🔒 安全不变量：导入的 JSON 可能来自他人，绝不允许它注入 webhookUrl（否则通知会被外发到攻击者地址），
// 也绝不接受 webhookEnabled（开关只能由用户在本机亲手打开并填写自己的 URL）。
export function parseImportedConfig(rawInput, { platform = process.platform, now = Date.now(), maxBytes = 65536 } = {}) {
  let parsed
  if (typeof rawInput === 'string') {
    if (Buffer.byteLength(rawInput, 'utf8') > maxBytes) return failImport('too-large')
    try {
      parsed = JSON.parse(rawInput)
    } catch {
      return failImport('invalid-json')
    }
  } else if (isPlainObject(rawInput)) {
    let size
    try {
      size = Buffer.byteLength(JSON.stringify(rawInput), 'utf8')
    } catch {
      return failImport('invalid-shape')
    }
    if (size > maxBytes) return failImport('too-large')
    parsed = rawInput
  } else {
    return failImport('invalid-shape')
  }
  if (!isPlainObject(parsed)) return failImport('invalid-shape')

  let sourceObj = parsed
  if (parsed.schema !== undefined) {
    if (parsed.schema !== CONFIG_EXPORT_SCHEMA) return failImport('invalid-schema')
    if (!isPlainObject(parsed.settings)) return failImport('invalid-shape')
    sourceObj = parsed.settings
  }

  const clean = validateState(sourceObj, now, platform)
  delete clean.snoozeUntil
  delete clean.pauseButtons
  delete clean.webhookUrl
  delete clean.webhookEnabled
  delete clean.webhookSecret
  delete clean.webhookCustomHeaders
  delete clean.webhookCustomTemplate
  delete clean.webhookTargets
  delete clean.workspaceRules
  delete clean.mutedWorkspaces
  const appliedKeys = Object.keys(clean)
  const ignoredKeys = Object.keys(sourceObj).filter((k) => !Object.prototype.hasOwnProperty.call(clean, k))
  if (appliedKeys.length === 0) return failImport('empty-settings', ignoredKeys)
  return { ok: true, error: '', settings: clean, appliedKeys, ignoredKeys }
}

// 默认路径在仓库外：与 channel.js 的 resolveStateDir 对齐（Windows / macOS / Linux）。
export function resolveDefaultPath(pathImpl, env, platform) {
  const P = pathImpl || nodePath
  const E = env || process.env
  const plat = platform || process.platform
  return P.join(resolveStateDir(E, plat, P, homedir), 'settings.json')
}

// 同时兼容 promise 风格（fs.promises）和同步替身（内存 fs）。
function pickFn(fs, asyncName, syncName) {
  if (!fs) return null
  if (typeof fs[asyncName] === 'function') return fs[asyncName].bind(fs)
  if (typeof fs[syncName] === 'function') return fs[syncName].bind(fs)
  return null
}

const REAL_FS = {
  readFile: nodeFs.promises.readFile,
  writeFile: nodeFs.promises.writeFile,
  rename: nodeFs.promises.rename,
  mkdir: nodeFs.promises.mkdir,
  unlink: nodeFs.promises.unlink,
}

function looksNotFound(err) {
  return err && (err.code === 'ENOENT' || /ENOENT|no such file/i.test(String(err.message || err)))
}

export function createStateStore(options = {}) {
  const {
    fs = REAL_FS,
    path = nodePath,
    filePath,
    now = () => Date.now(),
    pid = process.pid,
    // Windows 上 rename 覆盖目标时可能被 AV/索引器/另一个句柄短暂占用（EPERM/EBUSY/EACCES）：
    // 短退避重试而不是直接失败丢设置。sleep 可注入，测试不必真的等。
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = options
  const target = filePath || resolveDefaultPath(path, process.env, process.platform)

  const readFn = pickFn(fs, 'readFile', 'readFileSync')
  const writeFn = pickFn(fs, 'writeFile', 'writeFileSync')
  const renameFn = pickFn(fs, 'rename', 'renameSync')
  const mkdirFn = pickFn(fs, 'mkdir', 'mkdirSync')
  const unlinkFn = pickFn(fs, 'unlink', 'unlinkSync')

  const RENAME_RETRY_DELAYS_MS = [20, 60, 150]
  const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
  async function renameWithRetry(from, to) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await renameFn(from, to)
      } catch (err) {
        const code = String((err && err.code) || '')
        if (attempt >= RENAME_RETRY_DELAYS_MS.length || !TRANSIENT_RENAME_CODES.has(code)) throw err
        await sleep(RENAME_RETRY_DELAYS_MS[attempt])
      }
    }
  }

  let seq = 0
  let queue = Promise.resolve() // 写入串行化：并发 save 不会互相踩踏
  // 最近一次 load 的失败原因（B10）：{reason:'corrupt'|'non-object'|'read-error'|'empty', at}。
  // 只用于诊断/界面提示，load 本身仍是 fail-open（返回内存基线）；读成功或写成功即清除。
  let loadFailure = null

  function stamp() {
    try {
      const n = Number(now())
      return Number.isFinite(n) ? n : 0
    } catch {
      return 0
    }
  }

  function markLoadFailure(reason) {
    loadFailure = { reason, at: stamp() }
  }

  function tempPath() {
    seq += 1
    return `${target}.tmp-${pid}-${stamp()}-${seq}`
  }

  async function ensureDir() {
    if (!mkdirFn) return // 内存替身不需要建目录
    await mkdirFn(path.dirname(target), { recursive: true })
  }

  // 读取：任何错误都返回「调用方给的当前内存基线」，绝不 reject。
  // 🔴 基线必须是 env 初始化后的当前值：否则文件不存在/损坏时返回 mergeDefaults({})
  //    会把用户用 DSH_NOTIFICATION_QUIET/TYPES 等设置的配置冲掉（对抗审查 P0）。
  // B10：失败时额外记录 loadFailure（供 Host 暴露给设置页提示），但不改变返回值/不抛错。
  // W1-3：走同一个串行 queue（镜像 history-store.js），避免并发 load() 与 save()/reset() 交错引发假 read-error。
  async function readFromDisk(base) {
    try {
      if (!readFn) return mergeDefaults(base)
      const raw = await readFn(target, 'utf8')
      if (typeof raw !== 'string' || raw.length === 0) {
        markLoadFailure('empty') // 空文件（写入中断/被清空）同样视为不可用
        return mergeDefaults(base)
      }
      let parsed
      try {
        parsed = JSON.parse(raw)
      } catch {
        markLoadFailure('corrupt')
        return mergeDefaults(base) // 损坏 JSON：fail-open，保留 env 值
      }
      // JSON 合法但不是对象（null / [] / 字符串）＝没有可用配置，保留 env 基线
      if (!isPlainObject(parsed)) {
        markLoadFailure('non-object')
        return mergeDefaults(base)
      }
      loadFailure = null // 读到合法配置 = 失败态恢复
      return mergeDefaults(parsed) // 逐字段校验，非法字段丢弃
    } catch (err) {
      // 文件不存在是正常首启，不算失败；权限/路径/磁盘错误才算 read-error
      if (looksNotFound(err)) loadFailure = null
      else markLoadFailure('read-error')
      return mergeDefaults(base) // 权限/路径/磁盘错误：fail-open，保留 env 值
    }
  }

  function load(fallback = null) {
    const base = fallback && typeof fallback === 'object' ? fallback : mergeDefaults({})
    const job = queue.then(() => readFromDisk(base))
    queue = job.catch(() => true)
    return job
  }

  // 原子写：先写临时文件，再 rename 覆盖；失败清理临时文件并返回 false（不抛）。
  function save(state) {
    let json
    try {
      json = JSON.stringify(mergeDefaults(state))
    } catch {
      return Promise.resolve(false)
    }
    const tmp = tempPath()
    const job = queue.then(async () => {
      try {
        if (!writeFn || !renameFn) return false
        await ensureDir()
        await writeFn(tmp, json, { encoding: 'utf8', mode: 0o600, flush: true })
        await renameWithRetry(tmp, target)
        loadFailure = null // B10：成功写出完整配置 = 磁盘上已是合法文件，失败态解除
        return true
      } catch {
        try { if (unlinkFn) await unlinkFn(tmp) } catch { /* ignore */ }
        return false
      }
    })
    queue = job.catch(() => true) // 双保险：即便未来改动引入 reject 也不阻塞队列
    return job
  }

  // 恢复默认：删掉持久化文件；不存在视为成功，其余错误 fail-open 返回 false。
  function reset() {
    const job = queue.then(async () => {
      if (!unlinkFn) { loadFailure = null; return true }
      try {
        await unlinkFn(target)
        loadFailure = null // 恢复默认成功后，磁盘上不再有坏文件，B10 失败态解除
        return true
      } catch (err) {
        const gone = looksNotFound(err)
        if (gone) loadFailure = null
        return gone
      }
    })
    queue = job.catch(() => true)
    return job
  }

  return {
    filePath: target,
    load,
    save,
    reset,
    validate: validateState,
    mergeDefaults,
    // 诊断用：最近一次 load 是否失败（损坏/非对象/读失败/空文件）。成功读取或成功保存后为 null。
    get loadFailure() { return loadFailure ? { reason: loadFailure.reason, at: loadFailure.at } : null },
  }
}
