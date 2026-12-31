// origin: gemini/w080-w2b | 2026-12-30 | Burst digest buffer: pure in-memory notification coalescing with injectable timers (zero external deps / zero fs)

export const DIGEST_ELIGIBLE_KINDS = Object.freeze(['success', 'idle', 'error'])
export const DIGEST_BYPASS_KINDS = Object.freeze(['approval', 'needs-input'])
export const DIGEST_MAX_ITEMS = 20
export const DIGEST_MIN_WINDOW_SEC = 5
export const DIGEST_MAX_WINDOW_SEC = 60

const MAX_SESSION_TITLES = 3

function normalizeDigestKind(kind) {
  if (typeof kind !== 'string') return ''
  if (kind === 'subagent-error') return 'error'
  return kind
}

function clampWindowSec(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(DIGEST_MAX_WINDOW_SEC, Math.max(DIGEST_MIN_WINDOW_SEC, n))
}

function extractTitle(item) {
  if (item && typeof item.title === 'string' && item.title.trim()) {
    return item.title.trim()
  }
  if (item && item.formatted && typeof item.formatted.title === 'string' && item.formatted.title.trim()) {
    return item.formatted.title.trim()
  }
  return ''
}

/**
 * Pure burst digest buffer with deterministic injectable timers.
 *
 * Hard invariants:
 * - `approval` and `needs-input` ALWAYS bypass immediately (never delayed).
 * - `windowSec <= 0` bypasses immediately.
 * - Single item flushes verbatim via `onFlushSingle(item)` (zero formatting change).
 * - 2+ items coalesce via `onFlushDigest(summary)` with up to 3 unique non-empty session titles.
 * - Reaching `DIGEST_MAX_ITEMS` (20) triggers an immediate flush.
 */
export function createDigestBuffer({
  getWindowSec = () => 0,
  onFlushSingle = () => {},
  onFlushDigest = () => {},
  setTimeoutFn = globalThis.setTimeout,
  clearTimeoutFn = globalThis.clearTimeout,
  nowFn = () => Date.now(),
} = {}) {
  let entries = []
  let timer = null
  let disposed = false

  function safeNow() {
    try {
      const n = Number(typeof nowFn === 'function' ? nowFn() : Date.now())
      return Number.isFinite(n) ? n : 0
    } catch {
      return 0
    }
  }

  function currentWindowSec() {
    try {
      const raw = typeof getWindowSec === 'function' ? getWindowSec() : getWindowSec
      return clampWindowSec(raw)
    } catch {
      return 0
    }
  }

  function clearTimer() {
    if (timer !== null) {
      const handle = timer
      timer = null
      if (typeof clearTimeoutFn === 'function') {
        clearTimeoutFn(handle)
      }
    }
  }

  function buildSummary(batch) {
    const byKind = { success: 0, error: 0, idle: 0 }
    const seenTitles = new Set()
    const sessionTitles = []
    let firstAt = batch[0].at
    let lastAt = batch[0].at

    for (let i = 0; i < batch.length; i += 1) {
      const entry = batch[i]
      if (Object.prototype.hasOwnProperty.call(byKind, entry.normKind)) {
        byKind[entry.normKind] += 1
      }
      if (entry.at < firstAt) firstAt = entry.at
      if (entry.at > lastAt) lastAt = entry.at

      const title = extractTitle(entry.item)
      if (title && !seenTitles.has(title)) {
        seenTitles.add(title)
        if (sessionTitles.length < MAX_SESSION_TITLES) {
          sessionTitles.push(title)
        }
      }
    }

    return {
      count: batch.length,
      byKind,
      sessionTitles,
      items: batch.map((e) => e.item),
      firstAt,
      lastAt,
    }
  }

  function flush() {
    clearTimer()
    if (entries.length === 0) return null

    const batch = entries
    entries = []

    if (batch.length === 1) {
      onFlushSingle(batch[0].item)
      return { mode: 'single', count: 1 }
    }

    const summary = buildSummary(batch)
    onFlushDigest(summary)
    return { mode: 'digest', count: batch.length, summary }
  }

  function push(item) {
    if (disposed || !item || typeof item !== 'object') {
      return { buffered: false, bypass: true }
    }

    const rawKind = typeof item.kind === 'string' ? item.kind : ''
    if (DIGEST_BYPASS_KINDS.includes(rawKind)) {
      return { buffered: false, bypass: true }
    }

    const normKind = normalizeDigestKind(rawKind)
    if (!DIGEST_ELIGIBLE_KINDS.includes(normKind)) {
      return { buffered: false, bypass: true }
    }

    const windowSec = currentWindowSec()
    if (windowSec <= 0) {
      return { buffered: false, bypass: true }
    }

    const rawAt = Number(item.at)
    const at = Number.isFinite(rawAt) ? rawAt : safeNow()
    entries.push({ item, normKind, at })

    if (entries.length >= DIGEST_MAX_ITEMS) {
      flush()
      return { buffered: true, count: 0, flushed: true }
    }

    if (timer === null && typeof setTimeoutFn === 'function') {
      const handle = setTimeoutFn(() => {
        timer = null
        flush()
      }, windowSec * 1000)
      handle?.unref?.()
      timer = handle
    }

    return { buffered: true, count: entries.length }
  }

  function dispose({ flushPending = false } = {}) {
    disposed = true
    if (flushPending) {
      flush()
      return
    }
    clearTimer()
    entries = []
  }

  function pendingCount() {
    return entries.length
  }

  return {
    push,
    flush,
    dispose,
    pendingCount,
  }
}
