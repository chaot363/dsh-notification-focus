// origin: opencode/muse-ember-1.1-free | 2026-12-16T13:00:00+08:00 | 宿主侧多语言 P1：词表完整性/resolveLocale/th 语义/state-store language 归一往返/config 上报集成（假 ctx 驱动真实 apply，手法同 config-persist.test.mjs）
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as path from 'node:path'
import { EventEmitter } from 'node:events'
import { LOCALES, SETTING_VALUES, STRINGS, resolveLocale, th } from '../i18n.js'
import { DEFAULT_STATE, createStateStore, mergeDefaults, validateState } from '../state-store.js'
import { buildDecisionActionXml, buildFocusActionXml } from '../approval-actions.js'
import { describeIdentity } from '../identity.js'
import { describeRegFix } from '../regfix.js'

const stateDir = mkdtempSync(join(tmpdir(), 'dshnotify-i18n-'))
process.env.DSH_NOTIFICATION_STATE_DIR = stateDir

// 必须在 env 设好之后再 import：状态目录在模块初始化时解析
const mod = await import('../index.js')

after(() => {
  try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ }
})

const routes = new Map()
// P3-3：fake effect 记录异常（不再 try/catch 吞掉），用例尾统一断言为空
const effectErrors = []
const ctx = {
  on() { return () => { } },
  effect(fn) { try { fn() } catch (e) { effectErrors.push(e) } return () => { } },
  logger: { warn() { }, error() { }, info() { }, debug() { } },
  webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => { } } },
  connection: { requestRejection: () => undefined },
  waterfall: async (n, p, next) => (next ? next() : []),
  inject() { },
}
mod.apply(ctx)

function postConfig(body) {
  const handler = routes.get('/api/dsh-notify/config')
  assert.ok(handler, 'config 路由未注册')
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = 'POST'
    req.headers = {}
    let out = ''
    const res = {
      statusCode: 200, setHeader() { }, writeHead(c) { this.statusCode = c },
      end(chunk) { if (chunk) out += String(chunk); done({ status: this.statusCode, body: out }) },
    }
    handler(req, res)
    req.emit('data', JSON.stringify(body))
    req.emit('end')
  })
}

const fmt = mod.__test.format
const completionTitle = () => fmt.formatCompletion('Sess', 'done body').title

test('STRINGS zh/en 键集全等、逐键非空、占位符集合全等', () => {
  const zhKeys = Object.keys(STRINGS.zh).sort()
  const enKeys = Object.keys(STRINGS.en).sort()
  assert.deepEqual(zhKeys, enKeys, 'zh/en 键集必须全等')
  assert.ok(zhKeys.length >= 40, '宿主词条数量过少，疑似漏抽：' + zhKeys.length)
  const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
  for (const k of zhKeys) {
    assert.equal(typeof STRINGS.zh[k], 'string', k + ' zh 必须是字符串')
    assert.equal(typeof STRINGS.en[k], 'string', k + ' en 必须是字符串')
    assert.ok(STRINGS.zh[k].trim().length > 0, k + ' zh 不得空')
    assert.ok(STRINGS.en[k].trim().length > 0, k + ' en 不得空')
    assert.deepEqual(placeholders(STRINGS.zh[k]), placeholders(STRINGS.en[k]), k + ' 占位符集合必须一致：' + STRINGS.zh[k] + ' vs ' + STRINGS.en[k])
  }
  // 键命名一律 host.* 前缀（与 client 的 ui.* 不撞车）
  for (const k of zhKeys) assert.ok(k.startsWith('host.'), '键必须 host.* 前缀：' + k)
})

test('P2: STRINGS 六语逐 locale 与 en 比键集/占位符/非空全等', () => {
  const enKeys = Object.keys(STRINGS.en).sort()
  const placeholders = (s) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
  for (const loc of LOCALES) {
    assert.ok(STRINGS[loc], 'STRINGS 缺语言包：' + loc)
    assert.deepEqual(Object.keys(STRINGS[loc]).sort(), enKeys, loc + ' 与 en 键集必须全等')
    for (const k of enKeys) {
      const v = STRINGS[loc][k]
      assert.equal(typeof v, 'string', loc + ' ' + k + ' 必须是字符串')
      assert.ok(v.trim().length > 0, loc + ' ' + k + ' 不得空')
      assert.deepEqual(placeholders(v), placeholders(STRINGS.en[k]), loc + ' ' + k + ' 占位符集合必须与 en 一致')
    }
  }
})

test('resolveLocale：精确命中/繁中特判/主标签/回退', () => {
  const cases = [
    ['zh-TW', undefined, 'zh-Hant'],
    ['zh-HK', undefined, 'zh-Hant'],
    ['zh-MO', undefined, 'zh-Hant'],
    ['zh-TW-x-foo', undefined, 'zh-Hant'],
    ['zh-CN', undefined, 'zh'],
    ['zh-Hans', undefined, 'zh'],
    ['zh-Hant', undefined, 'zh-Hant'],
    ['zh-Hant-TW', undefined, 'zh-Hant'],
    ['JA-JP', undefined, 'ja'],
    ['ru-RU', undefined, 'ru'],
    ['ko-KR', undefined, 'ko'],
    ['en-US', undefined, 'en'],
    ['EN', undefined, 'en'],
    ['fr', undefined, 'en'],
    ['fr', 'zh', 'zh'],
    ['', undefined, 'en'],
    ['', 'zh', 'zh'],
    [null, undefined, 'en'],
    [undefined, 'ja', 'ja'],
    [123, undefined, 'en'],
    [['en'], undefined, 'en'],
  ]
  for (const [raw, fb, expected] of cases) {
    const got = fb === undefined ? resolveLocale(raw) : resolveLocale(raw, fb)
    assert.equal(got, expected, 'resolveLocale(' + JSON.stringify(raw) + (fb !== undefined ? ', ' + JSON.stringify(fb) : '') + ')')
  }
  assert.deepEqual([...LOCALES], ['zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko'])
  assert.deepEqual([...SETTING_VALUES], ['auto', 'zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko'])
})

test('th：替换/缺参保留占位/缺键回 key/语言回退 en', () => {
  assert.equal(th('en', 'host.completion.title', { title: 'X' }), 'Task complete · X')
  assert.equal(th('zh', 'host.completion.title', { title: 'X' }), '任务完成 · X')
  assert.equal(th('en', 'host.completion.title', {}), 'Task complete · {title}', '缺参保留占位')
  assert.equal(th('en', 'host.completion.title'), 'Task complete · {title}', '无 params 返回模板原文')
  assert.equal(th('en', 'host.completion.title', { title: undefined }), 'Task complete · {title}', 'undefined 参数保留占位')
  assert.equal(th('en', 'host.nope.key'), 'host.nope.key', '缺键回 key 本身')
  assert.equal(th('ja', 'host.completion.title', { title: 'X' }), 'タスク完了 · X', 'P2 ja 已注册词条，不再回退 en')
  assert.equal(th('zh-Hant', 'host.completion.title', { title: 'X' }), '任務完成 · X', 'P2 zh-Hant 已注册繁中词条，非简中回退')
  assert.ok(th('ru', 'host.completion.title', { title: 'X' }).endsWith('· X'), 'ru 可取词并替换占位符')
  assert.ok(th('ru', 'host.completion.title') !== th('en', 'host.completion.title'), 'ru 不是英文假翻译复制')
  assert.ok(th('ko', 'host.completion.title') !== th('en', 'host.completion.title'), 'ko 不是英文假翻译复制')
  assert.ok(th('ja', 'host.completion.title') !== th('en', 'host.completion.title'), 'ja 不是英文假翻译复制')
  assert.ok(th('zh-Hant', 'host.completion.title') !== th('zh', 'host.completion.title'), 'zh-Hant 不是简中假翻译复制')
  assert.equal(th('zh', 'host.approval.subtitleMode', { mode: 'danger-full-access' }), 'DSH 请求提升权限：danger-full-access')
})

test('state-store language：默认 auto、白名单归一、往返不丢', async () => {
  assert.equal(DEFAULT_STATE.language, 'auto')
  assert.equal(mergeDefaults({}).language, 'auto', '旧文件缺字段补 auto')
  assert.equal(validateState({}).language, undefined, '缺省不写（mergeDefaults 补默认）')
  for (const v of SETTING_VALUES) {
    assert.equal(validateState({ language: v }).language, v, '合法值保留：' + v)
    assert.equal(mergeDefaults({ language: v }).language, v)
  }
  for (const bad of ['bogus', 'zh-TW', 'EN', '', 123, null, true, {}]) {
    assert.equal(validateState({ language: bad }).language, 'auto', '非法归一 auto：' + JSON.stringify(bad))
  }
  // save → load 往返：language 与其它字段互不影响
  const files = new Map()
  const missing = (p) => { const e = new Error('ENOENT: ' + p); e.code = 'ENOENT'; return e }
  const fs = {
    async readFile(p) { if (!files.has(String(p))) throw missing(p); return files.get(String(p)) },
    async writeFile(p, data) { files.set(String(p), String(data)) },
    async rename(a, b) { files.set(String(b), files.get(String(a))); files.delete(String(a)) },
    async mkdir() { },
    async unlink(p) { if (!files.has(String(p))) throw missing(p); files.delete(String(p)) },
  }
  const TARGET = path.resolve('/virtual-i18n', 'settings.json')
  const store = createStateStore({ fs, path, filePath: TARGET, now: () => 1000 })
  assert.equal(await store.save({ enabled: false, language: 'ja' }), true)
  const loaded = await store.load()
  assert.equal(loaded.language, 'ja', 'language 往返不丢')
  assert.equal(loaded.enabled, false, '其它字段语义不变')
  const onDisk = JSON.parse([...files.values()][0])
  assert.equal(onDisk.language, 'ja')
  assert.ok(!('languageEffective' in onDisk), '生效语言绝不入落盘')
})

test('集成：缺省中文路径逐字等价；languageEffective 合法切换、非法忽略', async () => {
  assert.equal(completionTitle(), '任务完成 · Sess', '缺报回退 zh')
  assert.equal(fmt.formatIdle('Sess').body, '回到 DSH 继续，或开始新任务')

  let r = await postConfig({ languageEffective: 'en' })
  assert.equal(r.status, 200)
  assert.equal(completionTitle(), 'Task complete · Sess', '合法上报切换英文模板')
  assert.equal(fmt.formatCompletion('Sess', 'x').subtitle, 'This round finished successfully')
  assert.equal(fmt.formatIdle('Sess').title, 'Waiting for you to continue · Sess')

  for (const bad of ['fr', 'english', '', 123, null]) {
    await postConfig({ languageEffective: bad })
    assert.equal(completionTitle(), 'Task complete · Sess', '非法上报不得改变生效语言：' + JSON.stringify(bad))
  }
  // P3-1 改版 + P2：zh-TW/zh-HK 经 resolveLocale 映射命中 zh-Hant；P2 后 zh-Hant 有自有繁中词条
  // （不再回退简中 zh 中间档文案），故预期为繁中模板而非简中。
  for (const mapped of ['zh-TW', 'zh-HK']) {
    await postConfig({ languageEffective: mapped })
    assert.equal(completionTitle(), '任務完成 · Sess', 'zh-TW/zh-HK 映射 zh-Hant 后取繁中词条：' + mapped)
  }
  await postConfig({ languageEffective: 'en' })

  await postConfig({ languageEffective: 'JA' })
  assert.equal(completionTitle(), 'タスク完了 · Sess', 'P2 ja 词表已补齐，JA 上报取日文模板')

  await postConfig({ languageEffective: 'ZH' })
  assert.equal(completionTitle(), '任务完成 · Sess', '小写精确命中（大小写不敏感）可切回 zh')
})

test('集成：审批按钮与 TTS 跟随生效语言', async () => {
  const token = 'A'.repeat(32)
  await postConfig({ languageEffective: 'en' })
  const xmlEn = buildDecisionActionXml({ askedId: 'asked-i18n', token })
  assert.ok(xmlEn.includes('content="Reject"'), 'reject 英文标签：' + xmlEn)
  assert.ok(xmlEn.includes('content="Confirm in DSH"'), 'focus 英文标签：' + xmlEn)
  assert.ok(!xmlEn.includes('拒绝'), '英文模式不得残留中文按钮')
  assert.ok(buildFocusActionXml().includes('content="Handle in DSH"'))

  const fEn = fmt.formatCompletion('Sess', 'done body')
  assert.equal(mod.buildTtsText(fEn), [fEn.title, fEn.subtitle, fEn.body].join('. '), '英文 TTS 以 . 连接')

  await postConfig({ languageEffective: 'zh' })
  const xmlZh = buildDecisionActionXml({ askedId: 'asked-i18n', token })
  assert.ok(xmlZh.includes('content="拒绝"'), '切回 zh 中文标签：' + xmlZh)
  assert.ok(buildFocusActionXml().includes('content="回到 DSH 处理"'))
  const fZh = fmt.formatCompletion('Sess', 'done body')
  assert.equal(mod.buildTtsText(fZh), [fZh.title, fZh.subtitle, fZh.body].join('。'), '中文 TTS 以 。 连接')
})

test('集成：language 设置落盘往返，languageEffective 不落盘不改设置', async () => {
  const settingsFile = join(stateDir, 'settings.json')
  let r = await postConfig({ language: 'en' })
  assert.equal(r.status, 200)
  assert.equal(JSON.parse(r.body).language, 'en', '响应快照带当前 language 设置')
  assert.ok(existsSync(settingsFile), '设置应已落盘')
  let saved = JSON.parse(readFileSync(settingsFile, 'utf8'))
  assert.equal(saved.language, 'en')
  assert.ok(!('languageEffective' in saved), 'settings.json 不得出现 languageEffective')

  r = await postConfig({ languageEffective: 'zh' })
  assert.equal(JSON.parse(r.body).language, 'en', '仅上报生效语言不得改手动设置')
  saved = JSON.parse(readFileSync(settingsFile, 'utf8'))
  assert.equal(saved.language, 'en', '上报不得落盘成设置')
  assert.ok(!('languageEffective' in saved))

  r = await postConfig({ language: 'bogus' })
  assert.equal(JSON.parse(r.body).language, 'auto', '非法语言设置回退 auto')
  saved = JSON.parse(readFileSync(settingsFile, 'utf8'))
  assert.equal(saved.language, 'auto')
})

test('resolveLocale 跨端矩阵：与 client mapLocaleCandidate 对齐（P3-1）', () => {
  const mapped = [
    ['zh-TW', 'zh-Hant'],
    ['zh-HK', 'zh-Hant'],
    ['zh-Hans', 'zh'],
    ['zh-Hant', 'zh-Hant'],
    ['ZH', 'zh'],
    ['ja-JP', 'ja'],
    ['ko', 'ko'],
    ['ru-RU', 'ru'],
    ['en-US', 'en'],
    ['zh_x_tw', 'zh-Hant'],
    ['zh-x-tw', 'zh-Hant'],
  ]
  for (const [raw, expected] of mapped) {
    assert.equal(resolveLocale(raw), expected, '默认回退：' + raw)
    assert.equal(resolveLocale(raw, null), expected, 'fallback=null 命中同值：' + raw)
  }
  for (const raw of ['', null, 123, 'fr-FR', undefined, '   ']) {
    assert.equal(resolveLocale(raw), 'en', '未映射走默认回退 en：' + JSON.stringify(raw))
    assert.equal(resolveLocale(raw, null), null, 'fallback=null 未映射返回 null（忽略）：' + JSON.stringify(raw))
  }
  // trim + 下划线归一 + 任意后续子标签（大小写不敏感）
  assert.equal(resolveLocale(' ZH_x_TW ', null), 'zh-Hant')
  assert.equal(resolveLocale('zh-x-mo', null), 'zh-Hant')
  assert.equal(resolveLocale('zh-Hans-HK', null), 'zh-Hant', '任意后续子标签 hk 命中即 zh-Hant')
  assert.equal(resolveLocale('---', null), null, '全分隔符无主标签返回 null')
})

test('th zh-Hant 回退链含 zh 中间档（P2-3）；P2 后命中繁中自有词条', () => {
  assert.equal(th('zh-Hant', 'host.completion.title', { title: 'X' }), '任務完成 · X', 'P2 zh-Hant 自有繁中词条优先于 zh 中间档')
  assert.equal(th('zh-Hant', 'host.test.noteDisabled'), '通知總開關是關閉的，沒有傳送')
  assert.equal(th('zh-Hant', 'host.config.warningInvalidAudio', { kind: '任務完成' }), '「任務完成」通知的本機音訊檔案不存在或無效，通知將改用預設音效')
  assert.equal(th('zh-Hant', 'host.nope.key'), 'host.nope.key', '全链缺键回 key 本身')
  assert.equal(th('ja', 'host.completion.title', { title: 'X' }), 'タスク完了 · X', 'P2 ja 自有词条')
  for (const loc of ['zh-Hant', 'ja', 'ru', 'ko']) {
    assert.ok(th(loc, 'host.completion.title') !== 'host.completion.title', loc + ' 必须命中自有词条而非键名')
    assert.ok(th(loc, 'host.completion.title') !== th('en', 'host.completion.title'), loc + ' 不得回退英文假冒')
  }
})

test('集成：仅 languageEffective 上报不落盘（P2-1）', async () => {
  const settingsFile = join(stateDir, 'settings.json')
  // 先以设置字段 POST 建立落盘基线（language=en）
  let r = await postConfig({ language: 'en' })
  assert.equal(r.status, 200)
  assert.ok(existsSync(settingsFile), '设置字段 POST 应已落盘')
  const beforeContent = readFileSync(settingsFile, 'utf8')
  const beforeMtime = statSync(settingsFile).mtimeMs

  // report-only：仅 languageEffective——内存生效语言切换、响应带 warnings，但文件内容/mtime 不变
  r = await postConfig({ languageEffective: 'zh' })
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.equal(j.persisted, true, 'report-only 无需落盘，persisted=true（client 以 !==false 判成功）')
  assert.equal(j.language, 'en', 'report-only 不得改手动 language 设置')
  assert.ok(Array.isArray(j.warnings), 'warnings 字段保持不变（数组）')
  assert.equal(completionTitle(), '任务完成 · Sess', '生效语言仅内存切换')
  assert.equal(readFileSync(settingsFile, 'utf8'), beforeContent, 'report-only POST 后 settings 文件内容不变')
  assert.equal(statSync(settingsFile).mtimeMs, beforeMtime, 'report-only POST 后 settings 文件 mtime 不变（未重写/未 bump）')

  // 无任何设置字段的空 POST 同样不落盘
  r = await postConfig({})
  assert.equal(r.status, 200)
  assert.equal(readFileSync(settingsFile, 'utf8'), beforeContent, '空 POST 不得重写 settings 文件')
  assert.equal(statSync(settingsFile).mtimeMs, beforeMtime, '空 POST mtime 不变')

  // 混合 POST（languageEffective + language 设置字段）必须落盘
  r = await postConfig({ languageEffective: 'en', language: 'zh' })
  assert.equal(r.status, 200)
  assert.equal(JSON.parse(r.body).language, 'zh', '混合 POST 的设置字段生效')
  const saved = JSON.parse(readFileSync(settingsFile, 'utf8'))
  assert.equal(saved.language, 'zh', '混合 POST 已落盘（language=zh）')
})

test('formatApproval 可选 locale 参数（P3-5 formatted 快照路径）', async () => {
  await postConfig({ languageEffective: 'zh' })
  const en = fmt.formatApproval('pwsh', 'escalate sandbox to danger-full-access: x', 'en')
  assert.equal(en.title, 'Approval needed · pwsh', '显式 locale=en 用英文模板')
  assert.equal(en.subtitle, 'DSH wants to write files outside the workspace')
  const def = fmt.formatApproval('pwsh', 'escalate sandbox to danger-full-access: x')
  assert.equal(def.title, '需要批准 · pwsh', '缺省回退当前生效语言（zh）')
})

test('fake ctx.effect 未吞掉 apply 异常（P3-3）', () => {
  assert.deepEqual(effectErrors.map((e) => String((e && e.message) || e)), [], 'ctx.effect 捕获的异常应为空')
})

// ── P1 第二批：identity/regfix 描述与 /test 归因按 locale 取词 ──────────────
test('describeIdentity/describeRegFix/identityFailureReason：en 无 CJK、zh 缺省逐字', () => {
  const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/
  for (const mode of ['host', 'own', 'none', 'unknown']) {
    assert.ok(!CJK_RE.test(describeIdentity({ mode }, 'en')), 'identity en 不得残留 CJK：' + mode)
  }
  assert.equal(describeIdentity({ mode: 'host' }), '使用 DSH 自带的 Windows 通知身份（没有注册新的通知身份、没有新建快捷方式）')
  assert.equal(describeIdentity({ mode: 'own' }, 'en'), 'This plugin has registered its own notification identity')

  assert.equal(describeRegFix('global', { ok: ['a'], failed: [] }), '已打开系统通知总开关')
  assert.equal(describeRegFix('global', { ok: ['a'], failed: [] }, 'en'), 'System notification master switch turned on')
  assert.equal(describeRegFix('app', { ok: [], failed: ['x', 'y'] }), '有 2 项改不动（可能需要管理员权限）')
  assert.ok(!CJK_RE.test(describeRegFix('app', { ok: [], failed: ['x'] }, 'en')), 'regfix en 不得残留 CJK')

  const reason = mod.identityFailureReason
  assert.equal(reason({ shortcut: null, setting: 'Enabled' }), '快捷方式缺失')
  assert.equal(reason({ shortcut: null, setting: 'Enabled' }, 'en'), 'Shortcut missing')
  assert.equal(
    reason({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledForApplication' }, 'en'),
    'System notification switch is off (DisabledForApplication)',
  )
  assert.ok(!CJK_RE.test(reason({ shortcut: 'C:\\x\\DSH.lnk', setting: 'DisabledByFancyNewPolicy' }, 'en')))
})

// ── 0.8.0 Wave 1: 32 new host keys in all 6 languages + placeholder parity ──
test('0.8.0: new host keys exist in all 6 languages with placeholder parity; Linux action labels match approval labels', () => {
  const newKeys = [
    'host.linux.actionOpen', 'host.linux.actionReject', 'host.linux.actionApprove',
    'host.health.linuxNoBus.title', 'host.health.linuxNoBus.hint',
    'host.health.linuxDaemonDegraded.title', 'host.health.linuxDaemonDegraded.hint',
    'host.health.macosUnavailable.title', 'host.health.macosUnavailable.hint',
    'host.health.macosDndTccHint', 'host.health.winSettingCacheLagHint',
    'host.health.report.channel', 'host.health.report.macosSection', 'host.health.report.linuxSection',
    'host.health.report.webSection', 'host.health.report.backend', 'host.health.report.clickCapability',
    'host.health.report.dndState', 'host.health.report.dndUnknownReason', 'host.health.report.dbusServer',
    'host.health.report.dbusCapabilities', 'host.health.report.actionDaemon', 'host.health.report.picker',
    'host.health.report.audio', 'host.health.report.tts', 'host.health.report.fallbackReason',
    'host.webhook.invalidHeaders', 'host.webhook.invalidCustomTemplate',
    'host.webhook.statusDropped', 'host.webhook.statusSent', 'host.webhook.statusFailed', 'host.webhook.statusTimeout',
  ]
  const placeholders = (s) => [...new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
  assert.deepEqual(placeholders(STRINGS.en['host.health.macosDndTccHint']), ['reason'])
  for (const key of newKeys) {
    assert.equal(typeof STRINGS.en[key], 'string', 'en missing ' + key)
    assert.deepEqual(placeholders(STRINGS.en[key]), key === 'host.health.macosDndTccHint' ? ['reason'] : [], key + ' unexpected placeholder')
    for (const loc of LOCALES) {
      const v = STRINGS[loc][key]
      assert.equal(typeof v, 'string', loc + ' missing ' + key)
      assert.ok(v.trim().length > 0, loc + ' empty ' + key)
      assert.deepEqual(placeholders(v), placeholders(STRINGS.en[key]), loc + ' placeholder mismatch ' + key)
      if (loc !== 'en') assert.notEqual(v, STRINGS.en[key], loc + ' must not be English copy for ' + key)
    }
  }
  for (const loc of LOCALES) {
    assert.equal(STRINGS[loc]['host.linux.actionReject'], STRINGS[loc]['host.approval.reject'], loc + ' reject label must match')
    assert.equal(STRINGS[loc]['host.linux.actionApprove'], STRINGS[loc]['host.approval.approveOnce'], loc + ' approve label must match')
    assert.ok(STRINGS[loc]['host.linux.actionOpen'].trim().length > 0, loc + ' actionOpen empty')
  }
})
