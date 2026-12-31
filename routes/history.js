// origin: gemini/w080-w1b-routes | 2026-12-30 | Notification history routes (history, history-delete, history-export, history-insights)
import { computeHistoryInsights } from '../history-store.js'

export function registerHistoryRoutes(shared) {
  const { h, guarded, safeJsonParse, awaitSettingsReady } = shared

  // 缺口 4：通知历史。GET 读列表；POST {op:'clear'} 清空。同一 gateRequest 围栏。
  guarded({
    kind: 'exact',
    path: h.HISTORY_PATH,
    handler: async (req, res) => {
      try {
        res.setHeader('content-type', 'application/json')
        if (req.method === 'GET') {
          await awaitSettingsReady()
          const opts = h.historyQueryParams(req)
          res.statusCode = 200
          res.end(JSON.stringify({ enabled: h.HISTORY_ENABLED, items: h.historyStore.list(opts), readFailed: Boolean(h.historyStore.readFailed) }))
          return
        }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        void h.readJsonBody(req, 512).then(async (payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          let body
          try { body = safeJsonParse(payload.text || '{}') } catch { res.statusCode = 400; res.end(); return }
          if (!body || body.op !== 'clear') { res.statusCode = 400; res.end(); return }
          // B4/F8：必须 await 并检查 clear() 的 Promise<boolean>——旧实现 void 后立刻回 items:[]，
          // 写失败时客户端以为已清空（persisted===false 分支永远到不了），随后 GET 旧记录复活。
          // 失败：clear 不修改内存项，回真实列表 + persisted:false；诊断只记条数，不含任何标题/会话 id。
          let cleared = false
          try { cleared = (await h.historyStore.clear()) === true } catch { cleared = false }
          if (cleared) {
            res.statusCode = 200
            res.end(JSON.stringify({ enabled: h.HISTORY_ENABLED, items: [], persisted: true }))
            return
          }
          const kept = h.historyStore.list()
          try { h.actionDiag('history clear failed: persisted=false kept=' + kept.length) } catch { /* ignore */ }
          res.statusCode = 200
          res.end(JSON.stringify({ enabled: h.HISTORY_ENABLED, items: kept, persisted: false }))
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: history route')

  // History v2：删除单条记录（按唯一 id 精确删除，串行原子写，失败如实返回 removed:false）。
  guarded({
    kind: 'exact',
    path: h.HISTORY_DELETE_PATH,
    handler: (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        const sendJson = (status, obj) => {
          res.statusCode = status
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(obj))
        }
        void h.readJsonBody(req, 2048).then(async (payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          let body
          try { body = safeJsonParse(payload.text || '{}') } catch { sendJson(400, { ok: false, error: 'invalid-json' }); return }
          if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.id !== 'string' || body.id.length === 0) {
            sendJson(400, { ok: false, error: 'invalid-id' })
            return
          }
          let result = { removed: false, count: 0 }
          try {
            const r = await h.historyStore.remove(body.id)
            if (r && typeof r === 'object') {
              result = {
                removed: r.removed === true,
                count: Number.isFinite(r.count) ? Math.max(0, Math.floor(r.count)) : 0,
              }
            }
          } catch { result = { removed: false, count: h.historyStore.list().length } }
          sendJson(200, { ok: true, removed: result.removed, count: result.count })
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: history delete route')

  // History v2：导出过滤后的历史信封（白名单字段，零凭据/URL/密钥）。
  guarded({
    kind: 'exact',
    path: h.HISTORY_EXPORT_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        await awaitSettingsReady()
        const opts = h.historyQueryParams(req)
        let format = ''
        try {
          const url = typeof req.url === 'string' ? req.url : (typeof req.originalUrl === 'string' ? req.originalUrl : '')
          const q = url.indexOf('?') >= 0 ? url.slice(url.indexOf('?') + 1) : ''
          const raw = (req.query && req.query.format !== undefined) ? String(req.query.format) : new URLSearchParams(q).get('format')
          if (typeof raw === 'string') format = raw.trim().toLowerCase()
        } catch { format = '' }
        if (format === 'md' && typeof h.historyStore.exportMarkdown === 'function') {
          const md = h.historyStore.exportMarkdown(opts)
          res.statusCode = 200
          res.setHeader('content-type', 'text/markdown; charset=utf-8')
          res.end(md)
          return
        }
        const envelope = h.historyStore.exportEntries(opts)
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, ...envelope }))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: history export route')

  // 0.8.0: 本地 7 天通知洞察统计（只读聚合，零原始内容/凭据）。
  if (h.HISTORY_INSIGHTS_PATH) {
    const insightsRoute = {
      kind: 'exact',
      path: h.HISTORY_INSIGHTS_PATH,
      handler: async (req, res) => {
        try {
          if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
          await awaitSettingsReady()
          let windowDays = 7
          try {
            const url = typeof req.url === 'string' ? req.url : (typeof req.originalUrl === 'string' ? req.originalUrl : '')
            const q = url.indexOf('?') >= 0 ? url.slice(url.indexOf('?') + 1) : ''
            const raw = (req.query && req.query.days !== undefined) ? String(req.query.days) : new URLSearchParams(q).get('days')
            if (raw !== null && raw !== '') {
              const n = Math.floor(Number(raw))
              if (Number.isFinite(n)) windowDays = Math.min(30, Math.max(1, n))
            }
          } catch { windowDays = 7 }
          const insights = computeHistoryInsights(h.historyStore.list({ limit: 500 }), { windowDays })
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ok: true, insights }))
        } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
      },
    }
    guarded(insightsRoute, 'dsh-notification: history insights route')
  }
}
