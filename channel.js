// origin: lead/deepseek-v4.1-flash | 2026-12-24T00:00:00+08:00 | 跨平台投递通道解析、状态目录解析与 L1 Web 通知事件队列（WS-2）

// 纯 ESM 辅助模块：不触碰 fs / 子进程 / 全局状态，便于 Host 与单测复用。
import path from 'node:path'
import { homedir } from 'node:os'

export const VALID_CHANNELS = Object.freeze(['auto', 'winrt', 'linux-freedesktop', 'macos-native', 'web'])

/**
 * 跨平台状态目录：
 * - DSH_NOTIFICATION_STATE_DIR 显式覆盖优先；
 * - Windows: %LOCALAPPDATA%\dsh-notification（保持原行为）
 * - macOS: ~/Library/Application Support/dsh-notification
 * - 其它（Linux/BSD）: ${XDG_CONFIG_HOME:-~/.config}/dsh-notification
 */
export function resolveStateDir(env = process.env, platform = process.platform, pathImpl = path, homedirFn = homedir) {
  const E = env || {}
  const P = pathImpl || path
  const home = () => (typeof homedirFn === 'function' ? homedirFn() : '')
  if (E.DSH_NOTIFICATION_STATE_DIR) return E.DSH_NOTIFICATION_STATE_DIR
  if (platform === 'win32') {
    const base = E.LOCALAPPDATA
      || (E.USERPROFILE ? P.join(E.USERPROFILE, 'AppData', 'Local') : P.join(home(), 'AppData', 'Local'))
    return P.join(base, 'dsh-notification')
  }
  if (platform === 'darwin') {
    return P.join(E.HOME || home(), 'Library', 'Application Support', 'dsh-notification')
  }
  const base = E.XDG_CONFIG_HOME || P.join(E.HOME || home(), '.config')
  return P.join(base, 'dsh-notification')
}

/**
 * 解析实际投递通道：
 * - 用户显式请求不可用时安全退回 web 并带 fallbackReason；
 * - auto：Windows→winrt、Linux 且后端可用→linux-freedesktop、
 *   macOS 且后端可用→macos-native、否则 web。
 */
export function resolveChannel({ platform = process.platform, env = process.env, linuxAvailable = false, macosAvailable = false } = {}) {
  const E = env || {}
  const raw = String(E.DSH_NOTIFICATION_CHANNEL || 'auto').trim().toLowerCase()
  if (raw === 'web') return { channel: 'web', requested: 'web', fallbackReason: null }
  if (raw === 'winrt') {
    if (platform === 'win32') return { channel: 'winrt', requested: 'winrt', fallbackReason: null }
    return { channel: 'web', requested: 'winrt', fallbackReason: 'non-win32' }
  }
  if (raw === 'linux-freedesktop') {
    if (platform === 'linux' && linuxAvailable) {
      return { channel: 'linux-freedesktop', requested: 'linux-freedesktop', fallbackReason: null }
    }
    return {
      channel: 'web',
      requested: 'linux-freedesktop',
      fallbackReason: platform !== 'linux' ? 'non-linux' : 'linux-backend-unavailable',
    }
  }
  if (raw === 'macos-native') {
    if (platform === 'darwin' && macosAvailable) {
      return { channel: 'macos-native', requested: 'macos-native', fallbackReason: null }
    }
    return {
      channel: 'web',
      requested: 'macos-native',
      fallbackReason: platform !== 'darwin' ? 'non-darwin' : 'macos-backend-unavailable',
    }
  }
  // auto（含未知值：按 auto 安全回退）
  if (platform === 'win32') return { channel: 'winrt', requested: 'auto', fallbackReason: null }
  if (platform === 'linux') {
    if (linuxAvailable) return { channel: 'linux-freedesktop', requested: 'auto', fallbackReason: null }
    return { channel: 'web', requested: 'auto', fallbackReason: 'linux-backend-unavailable' }
  }
  if (platform === 'darwin') {
    if (macosAvailable) return { channel: 'macos-native', requested: 'auto', fallbackReason: null }
    return { channel: 'web', requested: 'auto', fallbackReason: 'macos-backend-unavailable' }
  }
  return { channel: 'web', requested: 'auto', fallbackReason: 'unsupported-native-os' }
}

/**
 * 有界单调事件队列（L1 Web 回退投递用）：
 * - seq 单调递增，清空后也不回卷（客户端按游标增量拉取不会重放或漏号）；
 * - 超过 cap 丢最旧；超过 ttlMs 的事件在读写时惰性剪枝。
 */
export function createWebEventQueue({ cap = 50, ttlMs = 60_000, now = () => Date.now() } = {}) {
  const max = Number.isFinite(cap) && cap >= 0 ? Math.floor(cap) : 50
  const ttl = Number.isFinite(ttlMs) && ttlMs >= 0 ? ttlMs : 60_000
  const clock = typeof now === 'function' ? now : () => Date.now()
  let nextSeq = 0
  let items = []
  const prune = () => {
    if (items.length === 0) return
    const at = clock()
    items = items.filter((e) => at - e.at < ttl)
    while (items.length > max) items.shift()
  }
  return {
    push(event) {
      const at = clock()
      const entry = { ...(event && typeof event === 'object' ? event : {}), seq: ++nextSeq, at }
      items.push(entry)
      prune()
      return entry
    },
    since(cursor = 0) {
      prune()
      const c = Number.isFinite(Number(cursor)) && Number(cursor) >= 0 ? Math.floor(Number(cursor)) : 0
      return { latestSeq: nextSeq, events: items.filter((e) => e.seq > c) }
    },
    clear() {
      items = []
    },
    get latestSeq() {
      return nextSeq
    },
    get size() {
      prune()
      return items.length
    },
  }
}
