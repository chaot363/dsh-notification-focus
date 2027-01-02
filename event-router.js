// origin: gemini/w080-w1a-router | 2027-01-01 | Passive DSH 0.4.1+ Cordis event router & CUA activity tracker (zero external deps, pure ESM)

export const MAX_CUA_QUIET_WINDOW_MS = 120_000

function clampCuaQuietWindowMs(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(MAX_CUA_QUIET_WINDOW_MS, Math.floor(n))
}

/**
 * Checks whether a DSH session or session header represents a scheduled run.
 * Empirical DSH 0.4.1-alpha.2 fact: schedule sessions carry header.origin === 'schedule'.
 */
export function isScheduleSession(sessionOrHeader) {
  if (!sessionOrHeader || typeof sessionOrHeader !== 'object') return false
  try {
    if (sessionOrHeader.origin === 'schedule') return true
    if (sessionOrHeader.header && typeof sessionOrHeader.header === 'object' && sessionOrHeader.header.origin === 'schedule') {
      return true
    }
    if (sessionOrHeader.meta && typeof sessionOrHeader.meta === 'object' && sessionOrHeader.meta.origin === 'schedule') {
      return true
    }
  } catch { /* fail-open */ }
  return false
}

/**
 * Tracks recent CUA (Computer Use Agent) native desktop operations with a bounded TTL.
 * Strictly fail-open: returns false when windowMs <= 0, no op recorded, or clock jumps backwards.
 */
export function createCuaActivityTracker(opts = {}) {
  const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now()
  const defaultWindowMs = clampCuaQuietWindowMs(opts.cuaQuietWindowMs)
  let lastCuaOpAtMs = null

  function record(atMs) {
    try {
      const t = atMs !== undefined ? Number(atMs) : Number(nowFn())
      if (Number.isFinite(t) && t >= 0) {
        lastCuaOpAtMs = t
      }
    } catch { /* fail-open */ }
  }

  function isActive(nowMs, windowMs) {
    try {
      const win = clampCuaQuietWindowMs(windowMs !== undefined ? windowMs : defaultWindowMs)
      if (win <= 0) return false
      if (lastCuaOpAtMs === null || !Number.isFinite(lastCuaOpAtMs)) return false
      const n = nowMs !== undefined ? Number(nowMs) : Number(nowFn())
      if (!Number.isFinite(n)) return false
      // Clock jumped backwards -> strictly fail-open (never suppress indefinitely)
      if (n < lastCuaOpAtMs) return false
      return (n - lastCuaOpAtMs) < win
    } catch {
      return false
    }
  }

  function lastAt() {
    return lastCuaOpAtMs
  }

  function reset() {
    lastCuaOpAtMs = null
  }

  return {
    record,
    isActive,
    lastAt,
    reset,
  }
}

function invokeSafe(fn, args, onError, label) {
  if (typeof fn !== 'function') return
  try {
    const res = fn(...args)
    if (res && typeof res.then === 'function' && typeof res.catch === 'function') {
      res.catch((err) => {
        if (typeof onError === 'function') {
          try { onError(label, err) } catch { /* ignore */ }
        }
      })
    }
  } catch (err) {
    if (typeof onError === 'function') {
      try { onError(label, err) } catch { /* ignore */ }
    }
  }
}

/**
 * Reusable passive waterfall listener wrapper for Cordis events like
 * 'approval/request' and 'user-questions/request'.
 * Never throws, never blocks Cordis waterfalls, and always returns next() in finally.
 */
export function createPassiveWaterfallListener(handler, onError, label = 'waterfall') {
  return function passiveWaterfallListener(req, next) {
    try {
      invokeSafe(handler, [req], onError, label)
    } finally {
      if (typeof next === 'function') {
        return next()
      }
    }
  }
}

/**
 * Registers strictly passive listeners for DSH 0.4.1+ Cordis events
 * ('cua/operation-prepare', 'cua/operation-submit', 'goal/activation-changed')
 * and optional reusable routing helpers for 'session/event', 'approval/request',
 * and 'user-questions/request'.
 *
 * Hard invariants:
 * - Strictly passive: try/catch fail-open, NEVER throws, NEVER blocks Cordis waterfalls.
 * - NEVER calls ctx.approval.decide / ctx.approval.request.
 */
export function registerDshEventListeners(ctx, handlers = {}) {
  const disposers = []
  const registered = []
  const h = handlers && typeof handlers === 'object' ? handlers : {}
  const onError = typeof h.onError === 'function'
    ? h.onError
    : (typeof h.log === 'function' ? h.log : null)

  if (!ctx || typeof ctx.on !== 'function') {
    return {
      registered,
      dispose() {},
    }
  }

  const subscribe = (eventName, listener, options) => {
    try {
      const off = options ? ctx.on(eventName, listener, options) : ctx.on(eventName, listener)
      registered.push(eventName)
      if (typeof off === 'function') disposers.push(off)
    } catch (err) {
      if (onError) {
        try { onError('subscribe:' + eventName, err) } catch { /* ignore */ }
      }
    }
  }

  // 1. DSH 0.4.1+ CUA prepare (parallel)
  subscribe('cua/operation-prepare', (...args) => {
    try {
      if (h.cuaTracker && typeof h.cuaTracker.record === 'function') h.cuaTracker.record()
    } catch (err) {
      if (onError) { try { onError('cua/operation-prepare:tracker', err) } catch { /* ignore */ } }
    }
    try {
      if (h.contractProbe && typeof h.contractProbe.recordEvent === 'function') {
        h.contractProbe.recordEvent('cuaOps')
      }
    } catch (err) {
      if (onError) { try { onError('cua/operation-prepare:probe', err) } catch { /* ignore */ } }
    }
    invokeSafe(h.onCuaPrepare, args, onError, 'cua/operation-prepare')
  })

  // 2. DSH 0.4.1+ CUA submit (emit)
  subscribe('cua/operation-submit', (...args) => {
    try {
      if (h.cuaTracker && typeof h.cuaTracker.record === 'function') h.cuaTracker.record()
    } catch (err) {
      if (onError) { try { onError('cua/operation-submit:tracker', err) } catch { /* ignore */ } }
    }
    try {
      if (h.contractProbe && typeof h.contractProbe.recordEvent === 'function') {
        h.contractProbe.recordEvent('cuaOps')
      }
    } catch (err) {
      if (onError) { try { onError('cua/operation-submit:probe', err) } catch { /* ignore */ } }
    }
    invokeSafe(h.onCuaSubmit, args, onError, 'cua/operation-submit')
  })

  // 3. DSH 0.4.1+ goal activation changed (emit)
  subscribe('goal/activation-changed', (...args) => {
    try {
      if (h.contractProbe && typeof h.contractProbe.recordEvent === 'function') {
        h.contractProbe.recordEvent('goalChanges')
      }
    } catch (err) {
      if (onError) { try { onError('goal/activation-changed:probe', err) } catch { /* ignore */ } }
    }
    invokeSafe(h.onGoalActivationChanged, args, onError, 'goal/activation-changed')
  })

  // 4. Optional reusable session/event routing
  if (typeof h.onSessionEvent === 'function') {
    subscribe('session/event', (session, event) => {
      try {
        if (isScheduleSession(session) && h.contractProbe && typeof h.contractProbe.recordEvent === 'function') {
          h.contractProbe.recordEvent('scheduleEvents')
        }
      } catch (err) {
        if (onError) { try { onError('session/event:probe', err) } catch { /* ignore */ } }
      }
      invokeSafe(h.onSessionEvent, [session, event], onError, 'session/event')
    })
  }

  // 5. Optional reusable passive approval/request waterfall observer
  if (typeof h.onApprovalRequest === 'function') {
    subscribe(
      'approval/request',
      createPassiveWaterfallListener(h.onApprovalRequest, onError, 'approval/request'),
      h.approvalOptions,
    )
  }

  // 6. Optional reusable passive user-questions/request waterfall observer
  if (typeof h.onUserQuestionsRequest === 'function') {
    subscribe(
      'user-questions/request',
      createPassiveWaterfallListener(h.onUserQuestionsRequest, onError, 'user-questions/request'),
      h.userQuestionsOptions || { prepend: true },
    )
  }

  return {
    registered,
    dispose() {
      while (disposers.length > 0) {
        const off = disposers.pop()
        try { off() } catch { /* ignore */ }
      }
    },
  }
}
