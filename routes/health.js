// origin: gemini/w080-w1b-routes | 2026-12-30 | Health, diagnostics, test & repair routes (test, status, repair, open-settings, report, export, render-error, diag)
import { appendFileSync } from 'node:fs'
import { th } from '../i18n.js'
import { decideRepairs } from '../selfcheck.js'
import { evaluateHealth, buildDiagnosticReport, buildIssueUrl, dndUnknownForHealth, clauseSeparator, parseSuppressedSetting, isKnownGoodSetting } from '../health.js'
import { describeRegFix } from '../regfix.js'

const MACOS_NOTIFICATIONS_SETTINGS_URL = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'

export function registerHealthRoutes(shared) {
  const { h, guarded, safeJsonParse, sendInternalError, checkRateLimit, sendRateLimited } = shared
  let lastForcedProbeAt = 0

  // 「发送测试通知」：不只是"发一条"，而是**当场把链路查清楚**再发。
  // 2026-11-29 之前这里先回 ok:true 再异步发，失败也不告诉用户 —— 用户只能来问"为什么没弹"。
  guarded({
    kind: 'exact',
    path: h.TEST_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        if (!checkRateLimit(h.TEST_PATH)) { sendRateLimited(res); return }
        const testPayload = typeof req?.on === 'function'
          ? await h.readJsonBody(req, 1024)
          : { ok: true, tooLarge: false, text: '' }
        if (!testPayload.ok) { res.statusCode = testPayload.tooLarge ? 413 : 400; res.end(); return }
        let testKind = 'success'
        if (testPayload.text && testPayload.text.trim()) {
          let parsedBody
          try { parsedBody = safeJsonParse(testPayload.text) } catch {
            res.statusCode = 400
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ ok: false, error: 'invalid-json' }))
            return
          }
          if (parsedBody && typeof parsedBody === 'object' && Object.prototype.hasOwnProperty.call(parsedBody, 'kind')) {
            const rawKind = parsedBody.kind
            if (rawKind === undefined || rawKind === null || rawKind === '') {
              testKind = 'success'
            } else if (rawKind === 'success' || rawKind === 'completed') {
              testKind = 'success'
            } else if (rawKind === 'approval' || rawKind === 'needs-input' || rawKind === 'error' || rawKind === 'idle') {
              testKind = rawKind
            } else {
              res.statusCode = 400
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify({ ok: false, error: 'invalid-kind' }))
              return
            }
          }
        }
        // 按类型构造演示通知：approval 演示严格只读（零令牌、零 actionsXml、零 ctx.approval.* 调用）。
        const buildTestFormatted = (kind) => {
          const lang = h.effectiveLanguage
          if (kind === 'approval') {
            return { kind: 'approval', title: th(lang, 'host.test.kind.approval.title'), subtitle: '', body: th(lang, 'host.test.kind.approval.body') }
          }
          if (kind === 'needs-input') {
            return { kind: 'needs-input', title: th(lang, 'host.test.kind.needsInput.title'), subtitle: '', body: th(lang, 'host.test.kind.needsInput.body') }
          }
          if (kind === 'error') {
            return { kind: 'error', title: th(lang, 'host.test.kind.error.title'), subtitle: '', body: th(lang, 'host.test.kind.error.body') }
          }
          if (kind === 'idle') {
            return { kind: 'idle', title: th(lang, 'host.test.kind.idle.title'), subtitle: '', body: th(lang, 'host.test.kind.idle.body') }
          }
          return h.formatCompletion(th(lang, 'host.test.title'), th(lang, 'host.test.body'))
        }
        const testFormatted = buildTestFormatted(testKind)
        // WS-2：非 winrt 通道的测试通知完全不触碰 PowerShell / Windows 身份探针。
        if (h.activeChannel !== 'winrt') {
          const sendJson = (status, obj) => {
            res.statusCode = status
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify(obj))
          }
          if (!h.enabled) {
            sendJson(200, {
              ok: true, delivered: false, kind: testKind, channel: h.activeChannel, platform: h.runtimePlatform,
              note: th(h.effectiveLanguage, 'host.test.noteDisabled'),
              clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
            })
            return
          }
          if (h.activeChannel === 'web') {
            h.enqueueWebEvent(testFormatted, { skipTypeFilter: true, tag: 'test' })
            sendJson(200, {
              ok: true, delivered: true, kind: testKind, channel: 'web', platform: h.runtimePlatform,
              note: th(h.effectiveLanguage, 'host.test.webQueued'),
              clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
            })
            return
          }
          if (h.activeChannel === 'linux-freedesktop') {
            if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && !h.linuxNotifyHook) {
              sendJson(200, {
                ok: true, delivered: false, kind: testKind, channel: 'linux-freedesktop', platform: h.runtimePlatform,
                note: th(h.effectiveLanguage, 'host.test.noteNoToast'),
                clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
              })
              return
            }
            const result = await h.deliverLinuxFreedesktop(testFormatted, { skipTypeFilter: true })
            const delivered = Boolean(result && (result.ok || result.degraded))
            const note = result && result.degraded
              ? th(h.effectiveLanguage, 'host.test.webQueued')
              : delivered
                ? th(h.effectiveLanguage, 'host.test.linuxSent')
                : th(h.effectiveLanguage, 'host.test.linuxFailed', { reason: String((result && (result.error || result.code)) || 'unknown').slice(0, 160) })
            sendJson(200, {
              ok: delivered, delivered, kind: testKind, channel: 'linux-freedesktop', platform: h.runtimePlatform,
              note, clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
            })
            return
          }
          if (h.activeChannel === 'macos-native') {
            if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && !h.macosNotifyHook) {
              sendJson(200, {
                ok: true, delivered: false, kind: testKind, channel: 'macos-native', platform: h.runtimePlatform,
                note: th(h.effectiveLanguage, 'host.test.noteNoToast'),
                clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
              })
              return
            }
            const result = await h.deliverMacosNative(testFormatted, { skipTypeFilter: true })
            const delivered = Boolean(result && (result.ok || result.degraded))
            const note = result && result.degraded
              ? th(h.effectiveLanguage, 'host.test.webQueued')
              : delivered
                ? th(h.effectiveLanguage, 'host.test.macosSent')
                : th(h.effectiveLanguage, 'host.test.macosFailed', { reason: String((result && (result.error || result.code)) || 'unknown').slice(0, 160) })
            sendJson(200, {
              ok: delivered, delivered, kind: testKind, channel: 'macos-native', platform: h.runtimePlatform,
              note, clickEnabled: h.CLICK_ENABLED, check: h.selfCheckPayload(),
            })
            return
          }
        }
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
        await h.ensureIdentity()
        let state = h.selfState?.state || null
        // 探针不会抛错：脚本失败时它返回合成 state（setting:'Unknown' + error），
        // 所以这里按内容判断"这次探针可不可信"，不可信就退回上次缓存，别用坏数据覆盖好数据。
        // F5：合法的 Unknown（无 error、未超时）是新数据，必须采信并刷新 selfState/selfCheckAt；
        // 不可用（error/timedOut）时才退回缓存尝试发送，并用 probeFresh/probeStale/probeCheckedAt 如实回执。
        const probe = typeof h.testProbeOverride === 'function' ? h.testProbeOverride : h.probeNotificationState
        const fresh = await probe().catch(() => null)
        const probeOk = h.isUsableProbeState(fresh)
        const probeAt = Date.now()
        if (probeOk) {
          state = fresh
          h.selfState = { state, repair: { done: [], at: probeAt, trigger: 'test-button' } }
          h.selfCheckAt = probeAt
        } else {
          h.diag('test probe unusable, fall back to cached state: ' + ((fresh && fresh.error) || 'no state'))
        }
        const probeFresh = probeOk
        const probeStale = !probeOk && Boolean(state)
        const probeCheckedAt = probeFresh ? probeAt : (probeStale && typeof h.selfCheckAt === 'number' && h.selfCheckAt > 0 ? h.selfCheckAt : null)
        if (!state) {
          // 探针超时/不可用且没有缓存状态：返回 200 + 可读原因，不要 500。
          // 设置页把 note 显示给用户；高负载下也不会再把"探针超时"误判成"发送失败"（测试稳定性同理）。
          h.actionDiag('test probe unavailable (no cached state)')
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({
            ok: false,
            delivered: false,
            kind: testKind,
            note: th(h.effectiveLanguage, 'host.test.noteProbeUnavailable'),
            check: null,
            clickEnabled: h.CLICK_ENABLED,
            probeSetting: null,
            deliverySetting: null,
            probeFresh: false,
            probeStale: false,
            probeCheckedAt: null,
          }))
          return
        }
        const plan = decideRepairs(state)
        let delivered = false
        let note = ''
        let testSetting = state.setting
        // issue #4：回执分开报告探针值与本次投递解析出的拒发 Setting，便于分辨"探针缓存 vs 投递真因"。
        let deliverySetting = null
        if (!h.enabled) {
          note = th(h.effectiveLanguage, 'host.test.noteDisabled')
        } else if (process.env.DSH_NOTIFICATION_NO_TOAST === '1') {
          note = th(h.effectiveLanguage, 'host.test.noteNoToast')
        } else if (plan.blockedBySystem) {
          note = th(h.effectiveLanguage, 'host.test.noteSystemOff', { setting: state.setting })
        } else {
          // 死角审查 P3-8：用本次投递自己的返回值归因，不读全局 lastDelivery 单槽——
          // 并发背景通知（另一会话完成/音频失败重投）可能在 await 间隙覆盖它、张冠李戴。
          const testResult = await h.deliverTyped(testFormatted, { skipTypeFilter: true })
          const ld = (testResult && typeof testResult === 'object') ? testResult : (h.lastDelivery || {})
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
            note = th(h.effectiveLanguage, 'host.test.noteIdentityIneffective', { reason: h.identityFailureReason(state, h.effectiveLanguage) })
          } else if (!delivered) {
            // 系统明确拒发（toast 脚本退出码 3）是确定性失败：不要说成"调用成功了"，
            // 直接把"Windows 拒绝了"告诉用户（2026-11-30 P0-1/P1-1 的证据面修复）。
            // spawn 级失败（PowerShell 根本没起来）：不能说成"调用成功了"
            // 死角审查 P3-1：超时单列一档——过去 code=null 被误报成"PowerShell 无法启动"，把用户引去折腾白名单。
            const ldSuppressed = Boolean(ld.suppressed)
            // 投递被拒时以本次 stderr 的 Setting 为准（issue #3）：探针可能
            // Unknown/缓存，回执里再写探针值会把真因藏成 Setting=Unknown。
            const ldSuppressedSetting = ldSuppressed
              ? (ld.suppressedSetting || parseSuppressedSetting(ld.stderr || ld.stderrTail || ''))
              : null
            if (ldSuppressedSetting) { testSetting = ldSuppressedSetting; deliverySetting = ldSuppressedSetting }
            const spawnFailed = !ldSuppressed && !ld.timeout && ld.code === null && !(ld.stderr || ld.stderrTail)
            const why = ldSuppressed
              ? th(h.effectiveLanguage, 'host.test.noteRejected', { setting: (ldSuppressedSetting || state.setting) })
              : ld.timeout
                ? th(h.effectiveLanguage, 'host.test.noteTimeout')
                : ((ld.stderr || ld.stderrTail) ? String(ld.stderr || ld.stderrTail).replace(/\s+/g, ' ').slice(0, 160)
                  : (spawnFailed
                    ? th(h.effectiveLanguage, 'host.test.noteSpawnFailed') + (ld.error ? th(h.effectiveLanguage, 'host.test.noteSpawnFailedDetail', { error: String(ld.error).slice(0, 120) }) : '')
                    : th(h.effectiveLanguage, 'host.test.noteExitCode', { code: ld.code })))
            note = ((ldSuppressed || spawnFailed || ld.timeout) ? th(h.effectiveLanguage, 'host.test.noteSendFailedPrefix') : th(h.effectiveLanguage, 'host.test.noteCalledPrefix')) + why
          } else {
            note = th(h.effectiveLanguage, 'host.test.noteSent') +
              (h.identity.zeroWrites ? th(h.effectiveLanguage, 'host.test.noteSentHostIdentity') : '')
          }
        }
        if (probeStale) {
          const staleNote = th(h.effectiveLanguage, 'host.test.noteProbeStale')
          if (note) {
            const trimmed = String(note).replace(/[\s。．.!！?？;；:：,，、]+$/u, '')
            note = trimmed ? trimmed + clauseSeparator(h.effectiveLanguage) + staleNote : staleNote
          } else note = staleNote
        }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, delivered, kind: testKind, setting: testSetting, probeSetting: state.setting, deliverySetting, clickEnabled: h.CLICK_ENABLED, note, aumid: h.activeAumid(), identity: { mode: h.identity.mode || '', aumid: h.identity.aumid || '', source: h.identity.source || '', zeroWrites: Boolean(h.identity.zeroWrites), matched: h.identity.matched || '', setting: h.identity.setting || '' }, check: h.selfCheckPayload(), probeFresh, probeStale, probeCheckedAt }))
      } catch (e) {
        sendInternalError(res, 'test POST', e)
      }
    },
  }, 'dsh-notification: test route')

  // 设置页自检状态：直接回答"通知能不能用、为什么不能用"。
  guarded({
    kind: 'exact',
    path: h.STATUS_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        // 2026-11-29 真机事故：只用 `!selfState` 判断，会让界面永远显示旧结论
        // （探针修好了、环境修好了，状态还是红的）。超过 TTL 就重新探一次。
        // 死角审查 P2-3：全绿时有效 TTL 拉长（见 SELF_TTL_MS_HEALTHY），其余状态维持 180s。
        let effectiveTtl = h.SELF_TTL_MS
        if (h.selfState) {
          try {
            const healthInfo = evaluateHealth({ probe: h.selfState.state || null, psOk: h.psOk, lastDelivery: h.lastDelivery, failStreak: h.failStreak, enabled: h.enabled, install: h.readFirstRun(), dndUnknown: dndUnknownForHealth({ settingEnabled: h.RESPECT_SYSTEM_DND, state: h.dndState }), channel: h.activeChannel, platform: h.runtimePlatform, linuxEnv: h.linuxEnv, macosEnv: h.macosEnv }, h.effectiveLanguage)
            if (healthInfo && healthInfo.level === 'ok') effectiveTtl = h.SELF_TTL_MS_HEALTHY
          } catch { /* ignore：判定失败按原 TTL */ }
        }
        let forceProbe = false
        let fastMode = false
        try {
          const rawUrl = typeof req.url === 'string' ? req.url : ''
          if (rawUrl.includes('?')) {
            const parsed = new URL(rawUrl, 'http://localhost')
            forceProbe = parsed.searchParams.get('forceProbe') === '1'
            fastMode = parsed.searchParams.get('fast') === '1'
          }
        } catch { forceProbe = false; fastMode = false }
        const nowMs = Date.now()
        const allowForced = forceProbe && (nowMs - lastForcedProbeAt >= 3000)
        const stale = allowForced || !h.selfState || (nowMs - h.selfCheckAt > effectiveTtl)
        let probing = false
        if (stale) {
          if (allowForced) lastForcedProbeAt = nowMs
          if (fastMode && !allowForced) {
            probing = true
            try { void Promise.resolve(h.ensureNotificationReady('status')).catch(() => {}) } catch { /* ignore */ }
          } else {
            try { await h.ensureNotificationReady('status') } catch { /* ignore */ }
          }
        }
        try { await h.ensureCapabilities() } catch { /* fail-open */ }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        const outPayload = h.selfCheckPayload()
        res.end(JSON.stringify(probing ? { ...outPayload, probing: true } : outPayload))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: status route')

  // 「自动修复」：重跑自检（缺什么补什么）。系统级禁用不会被"修好"，只会如实报告。
  guarded({
    kind: 'exact',
    path: h.REPAIR_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        if (!checkRateLimit(h.REPAIR_PATH)) { sendRateLimited(res); return }
        // WS-2：非 winrt 通道没有 Windows 注册表/自检可修，直接给出干净 no-op。
        if (h.runtimePlatform !== 'win32' || h.activeChannel !== 'winrt') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ok: false, unsupported: true }))
          return
        }
        // 可选 body：{ mode: 'global' } = 用户点「打开系统通知」，需要改全局开关（影响整机，只在明确点击时做）
        const payload = await h.readJsonBody(req, 2048)
        if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
        let mode = ''
        try { mode = String(safeJsonParse(payload.text || '{}').mode || '') } catch { /* ignore */ }
        // 不清空 selfState：旧实现开跑前置 null，一旦本轮超时/失败，界面就只剩空白，
        // 连上一次的诊断（身份/协议/投递证据）都丢了。新结果成功后会自然覆盖旧值。
        // 整体超时保护：任何一步（探针/注册脚本/reg）挂住，都必须给界面一个答复，
        // 否则按钮永远停在"修复中…"（2026-11-29 用户真机遇到）
        const withTimeout = (p) => {
          let timer = null
          const timeout = new Promise((resolve) => {
            timer = setTimeout(() => resolve(null), h.SELF_TIMEOUT_MS)
            if (h.SELF_TIMEOUT_MS > 1000 && timer && typeof timer.unref === 'function') timer.unref()
          })
          return Promise.race([p, timeout]).finally(() => {
            if (timer) clearTimeout(timer)
          })
        }
        if (mode === 'global') {
          const fix = (await withTimeout(h.applyRegFix('global'))) || { ok: [], failed: ['timeout'] }
          const note = describeRegFix('global', fix, h.effectiveLanguage)
          await withTimeout(h.ensureNotificationReady('repair'))
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ...h.selfCheckPayload(), regFix: { mode: 'global', note, ok: fix.ok.length, failed: fix.failed.length } }))
          return
        }
        await withTimeout(h.ensureNotificationReady('repair'))
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(h.selfCheckPayload()))
      } catch (e) {
        sendInternalError(res, 'repair POST', e)
      }
    },
  }, 'dsh-notification: repair route')

  // 「打开系统通知设置」：Windows (winrt) 与 macOS Sonoma/Sequoia (macos-native) 白名单硬编码目标，不接受任何用户输入 → 没有注入面。
  guarded({
    kind: 'exact',
    path: h.OPEN_SETTINGS_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        if (h.runtimePlatform === 'darwin' && h.activeChannel === 'macos-native') {
          let ok = false
          if (process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
            try {
              const child = h.spawn('/usr/bin/open', [MACOS_NOTIFICATIONS_SETTINGS_URL], { stdio: 'ignore', detached: true, shell: false })
              if (child && typeof child.unref === 'function') child.unref()
              ok = true
            } catch { ok = false }
          }
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ok, opened: ok ? MACOS_NOTIFICATIONS_SETTINGS_URL : 'skipped' }))
          return
        }
        // WS-2：非 win32/非 winrt 通道不打开 Windows 设置页，返回干净 no-op。
        if (h.runtimePlatform !== 'win32' || h.activeChannel !== 'winrt') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ok: false, unsupported: true }))
          return
        }
        let ok = false
        // 测试模式不真的弹系统设置（否则跑一次测试就抢焦点）
        if (process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
          try {
            h.spawn(h.EXPLORER_EXE, ['ms-settings:notifications'], { windowsHide: true, stdio: 'ignore', detached: true }).unref()
            ok = true
          } catch { ok = false }
        }
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok, opened: ok ? 'ms-settings:notifications' : 'skipped' }))
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: open-settings route')

  // 「报告问题」：生成一条预填好的 GitHub issue 链接（诊断摘要塞进 body）。
  // 不做任何静默上传——发不发、发什么，由用户在浏览器里看到并确认。
  guarded({
    kind: 'exact',
    path: h.REPORT_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        const payload = h.selfCheckPayload()
        try { await h.ensureCapabilities() } catch { /* fail-open */ }
        const text = buildDiagnosticReport(h.hostReportOptions(payload), h.effectiveLanguage)
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, url: buildIssueUrl(text, undefined, h.effectiveLanguage, payload.health), text }))
      } catch (e) {
        sendInternalError(res, 'report POST', e)
      }
    },
  }, 'dsh-notification: report route')

  // 「导出诊断」：把结论 + 探针 + 最近一次真实投递拼成纯文本，界面复制给用户贴到 issue。
  // 不含通知正文、不含会话 id、不发网络请求、不读凭据。
  guarded({
    kind: 'exact',
    path: h.EXPORT_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        if (!h.selfState) { try { await h.ensureNotificationReady('export') } catch { /* ignore */ } }
        const payload = h.selfCheckPayload()
        try { await h.ensureCapabilities() } catch { /* fail-open */ }
        const text = buildDiagnosticReport(h.hostReportOptions(payload), h.effectiveLanguage)
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, text }))
      } catch (e) {
        sendInternalError(res, 'export POST', e)
      }
    },
  }, 'dsh-notification: export route')

  // 设置页渲染异常上报：白屏时从只读日志就能看到堆栈，不用用户开 DevTools。
  guarded({
    kind: 'exact',
    path: h.RENDER_ERROR_PATH,
    handler: (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        void h.readJsonBody(req, 4096).then((payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          try {
            const body = safeJsonParse(payload.text || '{}')
            const msg = String(body.msg || '').replace(/[\r\n]+/g, ' ').slice(0, 2000)
            if (msg) {
              const now = Date.now()
              if (msg === h.lastRenderErrorMsg && now - h.lastRenderErrorAt < 60000) {
                h.renderErrorSuppressed++
              } else {
                const suffix = h.renderErrorSuppressed > 0 ? ' (同上错误此前 60s 内被去重 ' + h.renderErrorSuppressed + ' 次)' : ''
                if (process.env.DSH_NOTIFICATION_NO_TOAST !== '1') {
                  appendFileSync(h.RENDER_ERROR_LOG, `[${new Date().toISOString()}] ${msg}${suffix}\n`, 'utf8')
                }
                h.lastRenderErrorMsg = msg
                h.lastRenderErrorAt = now
                h.renderErrorSuppressed = 0
              }
            }
            res.statusCode = 200
            res.end('ok')
          } catch { res.statusCode = 400; res.end() }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: render-error route')

  // 诊断：client 半身上报关键节点；GET 读取（仅 DIAGNOSTICS 开启时注册）
  if (h.DIAGNOSTICS) guarded({
    kind: 'exact',
    path: h.DIAG_PATH,
    handler: (req, res) => {
      try {
        if (req.method === 'GET') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ lines: h.clientDiag, at: Date.now() }))
          return
        }
        if (req.method === 'POST') {
          void h.readJsonBody(req, 4096).then((payload) => {
            if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
            try {
              const b = safeJsonParse(payload.text)
              h.clientDiag.push(String(b.msg || '').replace(/[\r\n]+/g, ' ').slice(0, 200))
              if (h.clientDiag.length > 50) h.clientDiag.shift()
              h.diag('CLIENT: ' + String(b.msg || '').slice(0, 200))
              res.statusCode = 200; res.end('ok')
            } catch { res.statusCode = 400; res.end() }
          })
          return
        }
        res.statusCode = 405; res.end()
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: diag route')
}
