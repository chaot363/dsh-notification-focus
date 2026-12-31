// origin: gemini/w080-w1b-routes | 2026-12-30 | 0.8.0 W1-B routes.js split verification: isolation, acyclicity, line budgets, uniform auth fence
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EventEmitter } from 'node:events'
import { registerRoutes } from '../routes.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const DOMAIN_MODULES = [
  { file: 'routes/presence.js', exportName: 'registerPresenceRoutes', expectedRoutes: 6 },
  { file: 'routes/config.js', exportName: 'registerConfigRoutes', expectedRoutes: 4 },
  { file: 'routes/health.js', exportName: 'registerHealthRoutes', expectedRoutes: 8 },
  { file: 'routes/media.js', exportName: 'registerMediaRoutes', expectedRoutes: 3 },
  { file: 'routes/history.js', exportName: 'registerHistoryRoutes', expectedRoutes: 3 },
]

const ALL_PATHS = {
  FOCUS_PATH: '/api/dsh-notify/focus',
  STATE_PATH: '/api/dsh-notify/state',
  SNOOZE_PATH: '/api/dsh-notify/snooze',
  IDLE_PATH: '/api/dsh-notify/idle',
  NAVIGATE_PATH: '/api/dsh-notify/navigate',
  WEB_EVENTS_PATH: '/api/dsh-notify/web-events',
  CONFIG_PATH: '/api/dsh-notify/config',
  CONFIG_EXPORT_PATH: '/api/dsh-notify/config/export',
  CONFIG_IMPORT_PATH: '/api/dsh-notify/config/import',
  WEBHOOK_TEST_PATH: '/api/dsh-notify/webhook/test',
  TEST_PATH: '/api/dsh-notify/test',
  STATUS_PATH: '/api/dsh-notify/status',
  REPAIR_PATH: '/api/dsh-notify/repair',
  OPEN_SETTINGS_PATH: '/api/dsh-notify/open-settings',
  REPORT_PATH: '/api/dsh-notify/report',
  EXPORT_PATH: '/api/dsh-notify/export',
  RENDER_ERROR_PATH: '/api/dsh-notify/render-error',
  DIAG_PATH: '/api/dsh-notify/diag',
  PREVIEW_PATH: '/api/dsh-notify/preview',
  PICK_AUDIO_PATH: '/api/dsh-notify/pick-audio',
  VOICES_PATH: '/api/dsh-notify/voices',
  HISTORY_PATH: '/api/dsh-notify/history',
  HISTORY_DELETE_PATH: '/api/dsh-notify/history/delete',
  HISTORY_EXPORT_PATH: '/api/dsh-notify/history/export',
}

test('all 5 routes/*.js modules import cleanly in isolation with expected registrar exports', async () => {
  for (const modInfo of DOMAIN_MODULES) {
    const url = pathToFileURL(join(root, modInfo.file)).href
    const mod = await import(url)
    assert.equal(typeof mod[modInfo.exportName], 'function', `${modInfo.file} must export ${modInfo.exportName}()`)
  }
})

test('zero circular imports and zero imports of ../index.js or ../routes.js in routes/*.js', () => {
  const graph = new Map()
  const readImports = (relPath) => {
    const src = readFileSync(join(root, relPath), 'utf8')
    const inRoutes = relPath.startsWith('routes/')
    const out = []
    for (const re of [/import\s+[^;]*?from\s+['"](\.\.?\/[^'"]+)['"]/g, /import\s*\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g]) {
      for (const m of src.matchAll(re)) {
        const spec = m[1]
        if (inRoutes && spec.startsWith('../')) out.push(spec.slice(3))
        else if (inRoutes && spec.startsWith('./')) out.push('routes/' + spec.slice(2))
        else if (spec.startsWith('./')) out.push(spec.slice(2))
      }
    }
    return [...new Set(out)]
  }

  graph.set('routes.js', readImports('routes.js'))
  for (const { file } of DOMAIN_MODULES) {
    const deps = readImports(file)
    graph.set(file, deps)
    assert.equal(deps.includes('index.js'), false, `${file} must not import ../index.js`)
    assert.equal(deps.includes('routes.js'), false, `${file} must not import ../routes.js`)
    for (const other of DOMAIN_MODULES) {
      if (other.file !== file) {
        assert.equal(deps.includes(other.file), false, `${file} must not cross-import ${other.file}`)
      }
    }
  }
  assert.equal(graph.get('routes.js').includes('index.js'), false, 'routes.js must not import ./index.js')

  const visiting = new Set()
  const visited = new Set()
  const dfs = (node, chain) => {
    if (visiting.has(node)) assert.fail('circular import detected: ' + [...chain, node].join(' -> '))
    if (visited.has(node)) return
    visiting.add(node)
    for (const dep of graph.get(node) || []) {
      if (graph.has(dep)) dfs(dep, [...chain, node])
    }
    visiting.delete(node)
    visited.add(node)
  }
  for (const key of graph.keys()) dfs(key, [])
})

test('line-count budgets: routes.js < 260 lines and every routes/*.js < 650 lines', () => {
  const orchestratorLines = readFileSync(join(root, 'routes.js'), 'utf8').replace(/\r\n/g, '\n').split('\n').length
  assert.ok(orchestratorLines < 260, `routes.js must stay < 260 lines, got ${orchestratorLines}`)
  for (const { file } of DOMAIN_MODULES) {
    const lines = readFileSync(join(root, file), 'utf8').replace(/\r\n/g, '\n').split('\n').length
    assert.ok(lines < 650, `${file} must stay < 650 lines, got ${lines}`)
  }
})

test('single uniform auth fence: every route registers through guarded(...) with zero direct routeRegister in routes/*.js', () => {
  const orchestratorSrc = readFileSync(join(root, 'routes.js'), 'utf8').replace(/\r\n/g, '\n')
  const gateMatches = orchestratorSrc.match(/const rejection = gateRequest\(req\)/g) || []
  const rawRegisterMatches = orchestratorSrc.match(/ctx\.effect\(\(\) => routeRegister\(\{/g) || []
  assert.equal(gateMatches.length, 1, 'exactly one gateRequest(req) fence in routes.js')
  assert.equal(rawRegisterMatches.length, 1, 'only guarded() in routes.js may call routeRegister')

  let totalGuarded = 0
  for (const { file, expectedRoutes } of DOMAIN_MODULES) {
    const src = readFileSync(join(root, file), 'utf8').replace(/\r\n/g, '\n')
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
    assert.equal(code.includes('routeRegister'), false, `${file} must not call routeRegister directly`)
    assert.equal(code.includes('gateRequest'), false, `${file} must rely on shared.guarded, not duplicate gateRequest`)
    const guardedCount = (src.match(/guarded\(\{/g) || []).length
    const labelCount = (src.match(/\}, 'dsh-notification:/g) || []).length
    assert.equal(guardedCount, expectedRoutes, `${file} expected ${expectedRoutes} guarded routes, got ${guardedCount}`)
    assert.equal(guardedCount, labelCount, `${file} guarded/label count mismatch`)
    totalGuarded += guardedCount
  }
  assert.equal(totalGuarded, 24, 'all 24 routes (23 unconditional + diag) must be registered through guarded()')
})

function makeMockReq(method) {
  const req = new EventEmitter()
  req.method = method
  req.url = '/'
  req.headers = {}
  return req
}

function invokeHandler(handler, method, peer) {
  return new Promise((resolveOut) => {
    const req = makeMockReq(method)
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[String(k).toLowerCase()] = v },
      writeHead(c) { this.statusCode = c },
      end(chunk) { resolveOut({ status: this.statusCode, body: String(chunk || '') }) },
    }
    handler(req, res, peer)
  })
}

test('all registered routes reject unauthenticated (401) and non-owner (403) requests identically', async () => {
  const registered = new Map()
  let gateStatus = undefined
  const host = {
    ...ALL_PATHS,
    DIAGNOSTICS: true,
    settingsStore: { loadFailure: null },
    focusState: { away: false, at: 0, atMono: 0 },
    pendingApprovals: new Map(),
    pendingNavigation: { sessionId: '', at: 0 },
    webEventQueue: { since: () => ({ latestSeq: 0, events: [] }) },
    clientDiag: [],
    historyStore: { list: () => [], exportEntries: () => ({ entries: [] }) },
    historyQueryParams: () => ({}),
    readJsonBody: async () => ({ ok: true, tooLarge: false, text: '{}' }),
    actionDiag: () => {},
    idleDiag: () => {},
    diag: () => {},
  }
  registerRoutes({
    host,
    ctx: { effect(fn) { fn(); return () => {} } },
    routeRegister(spec) { registered.set(spec.path, spec.handler); return () => {} },
    gateRequest: () => gateStatus,
    configPost: (fn) => fn(),
    hasLiveBackground: async () => false,
    syncActionWatcher: () => {},
  })

  const allPaths = Object.values(ALL_PATHS)
  assert.equal(registered.size, allPaths.length, `expected ${allPaths.length} routes registered, got ${registered.size}`)

  for (const path of allPaths) {
    const handler = registered.get(path)
    assert.ok(handler, 'missing route handler: ' + path)

    // 1. Unauthenticated request rejected by gateRequest -> 401
    gateStatus = 401
    const r401 = await invokeHandler(handler, 'DELETE', { principal: { kind: 'owner' } })
    assert.equal(r401.status, 401, `${path} must return 401 when gateRequest rejects`)

    // 2. Authenticated non-owner peer -> 403
    gateStatus = undefined
    const r403 = await invokeHandler(handler, 'DELETE', { principal: { kind: 'guest' } })
    assert.equal(r403.status, 403, `${path} must return 403 for non-owner peer`)

    // 3. Authenticated owner peer passes auth fence (DELETE reaches handler -> 405 Method Not Allowed)
    const rOwner = await invokeHandler(handler, 'DELETE', { principal: { kind: 'owner' } })
    assert.equal(rOwner.status, 405, `${path} must pass auth fence for owner peer and reject DELETE with 405`)
  }
})
