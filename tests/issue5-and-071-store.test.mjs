// origin: lead/deepseek-v4.1-flash | 2026-12-25T22:50:00+08:00 | 0.7.1 Stage 1：Issue #5 WPN 失配根因 UX + minDurationSec + 可移植配置导入导出回归测试
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateHealth, buildDiagnosticReport, ACTIONS, NOTIFICATION_SETTINGS } from '../health.js'
import { LOCALES, STRINGS, th } from '../i18n.js'
import {
  SCHEMA_VERSION, DEFAULT_STATE, WEBHOOK_TEMPLATES, WEBHOOK_TRIGGERS,
  validateState, mergeDefaults, validWebhookUrl, exportConfigSnapshot, parseImportedConfig,
} from '../state-store.js'

const goodProbe = {
  aumid: 'DshNotification', shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true,
  toastEnabled: null, appEnabled: null,
  appShowBanner: null, globalToastsEnabled: null, quns: 5, qunsName: 'ACCEPTS_NOTIFICATIONS',
}

// ── Issue #5：os_disabled_app 首次/未开启 ─────────────────────────────────
test('Issue #5: os_disabled_app 首次（appEnabled 0 / null / "0"）→ REPAIR 首选 + OPEN_SETTINGS + EXPORT + 旧 hint', () => {
  const cases = [
    { setting: 'Enabled', appEnabled: 0 },
    { setting: 'DisabledForApplication', appEnabled: 0 },
    { setting: 'DisabledForApplication', appEnabled: null, appShowBanner: null },
    { setting: 'DisabledForApplication', appEnabled: '0' },
  ]
  for (const extra of cases) {
    const h = evaluateHealth({ probe: { ...goodProbe, ...extra }, psOk: true })
    assert.equal(h.code, 'os_disabled_app', JSON.stringify(extra))
    assert.equal(h.level, 'error', JSON.stringify(extra))
    assert.deepEqual(h.actions, [ACTIONS.REPAIR, ACTIONS.OPEN_SETTINGS, ACTIONS.EXPORT], '动作顺序：' + JSON.stringify(extra))
    assert.equal(h.hint, th('zh', 'host.health.osApp.hint'), '首次沿用旧 hint：' + JSON.stringify(extra))
  }
  // appEnabled===0 优先于 appShowBanner===1：不能被误判成注册表已开
  const zeroWithBanner = evaluateHealth({
    probe: { ...goodProbe, setting: 'DisabledForApplication', appEnabled: 0, appShowBanner: 1 }, psOk: true,
  })
  assert.deepEqual(zeroWithBanner.actions, [ACTIONS.REPAIR, ACTIONS.OPEN_SETTINGS, ACTIONS.EXPORT])
  assert.equal(zeroWithBanner.hint, th('zh', 'host.health.osApp.hint'))
})

// ── Issue #5：HKCU 已开但 WinRT/WPN 仍报 DisabledForApplication ────────────
test('Issue #5: HKCU 已开但 WPN 仍报 DisabledForApplication → OPEN_SETTINGS 首位 + REPAIR/EXPORT + WPN hint', () => {
  const cases = [
    { appEnabled: 1 },
    { appEnabled: '1' },
    { appEnabled: 1, appShowBanner: 1 },
    { appEnabled: null, appShowBanner: 1 },
    { appEnabled: null, appShowBanner: '1' },
  ]
  for (const extra of cases) {
    const h = evaluateHealth({
      probe: { ...goodProbe, setting: NOTIFICATION_SETTINGS.DISABLED_FOR_APPLICATION, ...extra }, psOk: true,
    })
    assert.equal(h.code, 'os_disabled_app', JSON.stringify(extra))
    assert.equal(h.level, 'error', JSON.stringify(extra))
    assert.deepEqual(h.actions, [ACTIONS.OPEN_SETTINGS, ACTIONS.REPAIR, ACTIONS.EXPORT], 'Open Settings 必须首位：' + JSON.stringify(extra))
    assert.equal(h.hint, th('zh', 'host.health.osAppWpn.hint'), JSON.stringify(extra))
    assert.notEqual(h.hint, th('zh', 'host.health.osApp.hint'), '不能再提示用户只点自动修复')
  }
})

test('0.7.1: osAppWpn.hint 在 6 语全部存在且驱动 WPN 分支', () => {
  for (const locale of LOCALES) {
    const dict = STRINGS[locale]
    assert.equal(typeof dict['host.health.osAppWpn.hint'], 'string', locale + ' 缺键')
    assert.ok(dict['host.health.osAppWpn.hint'].trim().length > 0, locale + ' 不得为空')
    const h = evaluateHealth({
      probe: { ...goodProbe, setting: NOTIFICATION_SETTINGS.DISABLED_FOR_APPLICATION, appEnabled: 1 }, psOk: true,
    }, locale)
    assert.deepEqual(h.actions, [ACTIONS.OPEN_SETTINGS, ACTIONS.REPAIR, ACTIONS.EXPORT], locale + ' 动作顺序')
    assert.equal(h.hint, dict['host.health.osAppWpn.hint'], locale + ' 必须取本语种 WPN hint')
    assert.notEqual(h.hint, th(locale, 'host.health.osApp.hint'), locale + ' 不得复用旧 hint')
  }
  assert.equal(STRINGS.zh['host.health.osAppWpn.hint'],
    '注册表已设为开启，但 Windows 通知服务仍拦截本应用；请点「打开 Windows 通知设置」，在「系统 → 通知」找到「DSH」打开（若已是开启请先关再开），必要时重启资源管理器后重试')
  assert.equal(STRINGS.en['host.health.osAppWpn.hint'],
    'The HKCU registry switch is already enabled, but Windows notification service still blocks this app. Click "Open Windows notification settings", find "DSH" under System -> Notifications and turn it on (or toggle off then on), then retry.')
  for (const loc of ['zh-Hant', 'ja', 'ru', 'ko']) {
    assert.notEqual(STRINGS[loc]['host.health.osAppWpn.hint'], STRINGS.en['host.health.osAppWpn.hint'], loc + ' 不得是英文假翻译')
  }
})

test('0.7.1: config.importInvalid / config.importOk 在 6 语齐全且 {count} 占位符一致', () => {
  for (const locale of LOCALES) {
    const dict = STRINGS[locale]
    assert.equal(typeof dict['host.config.importInvalid'], 'string', locale + ' importInvalid 缺键')
    assert.ok(dict['host.config.importInvalid'].trim().length > 0, locale + ' importInvalid 不得为空')
    assert.equal(typeof dict['host.config.importOk'], 'string', locale + ' importOk 缺键')
    assert.ok(dict['host.config.importOk'].includes('{count}'), locale + ' importOk 缺 {count}')
    const rendered = th(locale, 'host.config.importOk', { count: 7 })
    assert.ok(rendered.includes('7'), locale + ' importOk 占位符未替换')
    assert.ok(!rendered.includes('{count}'), locale + ' importOk 残留占位符')
  }
})

// ── Issue #5：诊断报告 appSwitch 三态 ────────────────────────────────────
test('Issue #5: buildDiagnosticReport 的 appSwitch 三态（0/"0"=OFF, 1/"1"=on, null/缺失=not-set）', () => {
  const report = (appEnabled) => buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: { ...goodProbe, appEnabled }, psOk: true, lastDelivery: null,
  })
  assert.match(report(0), /^本应用开关: OFF$/m, '0 → OFF')
  assert.match(report('0'), /^本应用开关: OFF$/m, '"0" → OFF')
  assert.match(report(1), /^本应用开关: on$/m, '1 → on')
  assert.match(report('1'), /^本应用开关: on$/m, '"1" → on')
  assert.match(report(null), /^本应用开关: not-set$/m, 'null → not-set')
  assert.match(report(undefined), /^本应用开关: not-set$/m, '缺失 → not-set')
  assert.match(report(''), /^本应用开关: not-set$/m, '空串 → not-set')
  assert.ok(!/本应用开关: on\/default/.test(report(1)), '不得再输出 on/default')
})

// ── minDurationSec ──────────────────────────────────────────────────────
test('0.7.1: minDurationSec 默认 0、范围校验、四舍五入与非法值清理', () => {
  assert.equal(DEFAULT_STATE.minDurationSec, 0, '默认 0 = 不启用/不破坏旧行为')
  assert.equal(mergeDefaults({}).minDurationSec, 0)
  assert.equal(mergeDefaults({ minDurationSec: 30 }).minDurationSec, 30)

  const accepted = [[0, 0], [15, 15], [3600, 3600], [15.4, 15], [15.5, 16], [0.4, 0], [3599.6, 3600]]
  for (const [input, expected] of accepted) {
    assert.equal(validateState({ minDurationSec: input }).minDurationSec, expected, 'validate input=' + input)
    assert.equal(mergeDefaults({ minDurationSec: input }).minDurationSec, expected, 'merge input=' + input)
  }

  const rejected = [-1, -0.1, 3600.1, 3601, 1e9, NaN, Infinity, -Infinity, '', '15', '0', 'abc', false, true, null, undefined, {}, []]
  for (const bad of rejected) {
    assert.equal(validateState({ minDurationSec: bad }).minDurationSec, undefined, 'validate 必须丢弃：' + String(bad))
    assert.equal(mergeDefaults({ minDurationSec: bad }).minDurationSec, 0, 'merge 回默认 0：' + String(bad))
  }

  // 原型污染与继承属性都不能注入
  const polluted = JSON.parse('{"__proto__":{"minDurationSec":99,"polluted":true}}')
  assert.equal(validateState(polluted).minDurationSec, undefined, 'JSON __proto__ 不得注入 minDurationSec')
  assert.equal(mergeDefaults(polluted).minDurationSec, 0)
  assert.equal({}.polluted, undefined, '不得污染 Object.prototype')
  assert.equal({}.minDurationSec, undefined)
  const inherited = Object.create({ minDurationSec: 42 })
  inherited.enabled = true
  assert.equal(validateState(inherited).minDurationSec, undefined, '只认自身属性，原型链 minDurationSec 丢弃')
  assert.equal(mergeDefaults(inherited).minDurationSec, 0)
})

// ── exportConfigSnapshot ───────────────────────────────────────────────
test('0.7.1: exportConfigSnapshot 补全默认、剔除易变/禁用/未知/凭据字段、保留可移植设置', () => {
  const input = {
    enabled: false,
    types: ['success', 'error'],
    typesMode: 'custom',
    sounds: { success: 'None' },
    quiet: { start: '22:00', end: '07:00' },
    snoozeUntil: Date.now() + 60000,
    pauseButtons: true,
    version: 999,
    minDurationSec: 45,
    language: 'ja',
    mutedSessions: ['sess-1', 'sess-2'],
    customSounds: { success: 'C:\\Audio\\ok.wav' },
    apiKey: 'sk-SECRET-VALUE',
    token: 'ghp_SECRET_VALUE',
    password: 'hunter2',
    history: [{ body: 'notification body' }],
    unknownField: { nested: true },
  }
  const before = JSON.stringify(input)
  const snap = exportConfigSnapshot(input, { pluginVersion: '0.7.1', platform: 'win32' })
  assert.equal(JSON.stringify(input), before, '纯函数不得改动输入对象')

  assert.equal(snap.schema, 'dsh-notification-config')
  assert.equal(snap.schemaVersion, SCHEMA_VERSION)
  assert.equal(snap.pluginVersion, '0.7.1')
  assert.equal(typeof snap.exportedAt, 'string')
  assert.ok(!Number.isNaN(Date.parse(snap.exportedAt)), 'exportedAt 必须是可解析 ISO 时间')

  const s = snap.settings
  for (const banned of ['version', 'snoozeUntil', 'pauseButtons', 'apiKey', 'token', 'password', 'history', 'unknownField']) {
    assert.ok(!(banned in s), '导出不得包含：' + banned)
  }
  // 可移植设置保留/补默认
  assert.equal(s.enabled, false)
  assert.deepEqual(s.types, ['success', 'error'])
  assert.equal(s.typesMode, 'custom')
  assert.equal(s.minDurationSec, 45)
  assert.equal(s.language, 'ja')
  assert.deepEqual(s.mutedSessions, ['sess-1', 'sess-2'])
  assert.deepEqual(s.quiet, { start: '22:00', end: '07:00' })
  // 局部 sounds 按既有 mergeDefaults 语义保留（不补未给出的音效键）
  assert.deepEqual(s.sounds, { success: 'None' })
  assert.deepEqual(s.customSounds, { success: 'C:\\Audio\\ok.wav' })
  assert.equal(s.idleMs, DEFAULT_STATE.idleMs, '缺省字段由 mergeDefaults 补全')
  assert.equal(s.historyEnabled, true)
  assert.deepEqual(exportConfigSnapshot({}).settings.sounds, { ...DEFAULT_STATE.sounds }, '未给 sounds 时补默认音效')

  // 跨平台导出：显式传入 platform 时按目标平台校验自定义音频路径（Windows 主机也能导出 POSIX 路径）
  const linuxSnap = exportConfigSnapshot(
    { customSounds: { success: '/tmp/ok.wav' } },
    { platform: 'linux' },
  )
  assert.deepEqual(linuxSnap.settings.customSounds, { success: '/tmp/ok.wav' }, 'linux 平台导出保留 POSIX 自定义音频路径')
  const winSnapOnLinuxPath = exportConfigSnapshot(
    { customSounds: { success: 'C:\\Audio\\ok.wav' } },
    { platform: 'linux' },
  )
  assert.deepEqual(winSnapOnLinuxPath.settings.customSounds, {}, 'linux 平台导出丢弃非 POSIX 路径')

  const json = JSON.stringify(snap)
  assert.ok(!json.includes('SECRET'), '导出不得含任何凭据')
  assert.ok(!json.includes('notification body'), '导出不得含通知正文/历史')

  // pluginVersion 缺省/非法归一为空串
  assert.equal(exportConfigSnapshot({}).pluginVersion, '')
  assert.equal(exportConfigSnapshot({}, { pluginVersion: null }).pluginVersion, '')
  assert.equal(exportConfigSnapshot(undefined).settings.enabled, true, '空/缺省输入也能导出完整默认配置')
})

// ── parseImportedConfig ────────────────────────────────────────────────
test('0.7.1: parseImportedConfig 接受包装快照往返并报告 appliedKeys/ignoredKeys', () => {
  const snap = exportConfigSnapshot({
    enabled: false,
    minDurationSec: 30,
    quiet: { start: '23:00', end: '07:00' },
    language: 'ko',
    mutedSessions: ['sess-a'],
    customSounds: { success: 'C:\\Audio\\x.wav' },
    unknownThing: 'dropped-before-export',
  }, { pluginVersion: '0.7.1', platform: 'win32' })
  const res = parseImportedConfig(JSON.stringify(snap), { platform: 'win32' })
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.error, '')
  assert.deepEqual(res.settings, snap.settings, '往返后设置应与导出快照一致')
  assert.deepEqual(res.appliedKeys.sort(), Object.keys(snap.settings).sort())
  assert.deepEqual(res.ignoredKeys, [])
  assert.ok(!('version' in res.settings) && !('snoozeUntil' in res.settings) && !('pauseButtons' in res.settings))
  assert.equal(res.settings.minDurationSec, 30)
  assert.equal(res.settings.language, 'ko')
})

test('0.7.1: parseImportedConfig 接受扁平设置对象并剔除 snooze/pause/未知/凭据', () => {
  const res = parseImportedConfig({
    enabled: false,
    minDurationSec: 20,
    quiet: '22:00-06:00',
    unknownField: 123,
    apiKey: 'sk-SECRET',
    snoozeUntil: 5000,
    pauseButtons: true,
  }, { platform: 'win32', now: 1000 })
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.settings.enabled, false)
  assert.equal(res.settings.minDurationSec, 20)
  assert.deepEqual(res.settings.quiet, { start: '22:00', end: '06:00' })
  assert.ok(!('unknownField' in res.settings) && !('apiKey' in res.settings))
  assert.ok(!('snoozeUntil' in res.settings) && !('pauseButtons' in res.settings), '导入绝不能静音或复活暂停按钮')
  assert.deepEqual(res.appliedKeys.sort(), ['enabled', 'minDurationSec', 'quiet'])
  assert.deepEqual(res.ignoredKeys.sort(), ['apiKey', 'pauseButtons', 'snoozeUntil', 'unknownField'])
})

test('0.7.1: parseImportedConfig 包装快照也剥掉 snoozeUntil/pauseButtons（即使它们原本在 settings 里）', () => {
  const res = parseImportedConfig({
    schema: 'dsh-notification-config',
    schemaVersion: 1,
    settings: { enabled: true, snoozeUntil: 5000, pauseButtons: true },
  }, { now: 1000 })
  assert.equal(res.ok, true)
  assert.deepEqual(res.settings, { enabled: true })
  assert.deepEqual(res.appliedKeys, ['enabled'])
  assert.deepEqual(res.ignoredKeys.sort(), ['pauseButtons', 'snoozeUntil'])
})

test('0.7.1: parseImportedConfig 超限（UTF-8 字节）拒绝 → too-large', () => {
  const expected = { ok: false, error: 'too-large', settings: null, appliedKeys: [], ignoredKeys: [] }
  assert.deepEqual(parseImportedConfig(JSON.stringify({ enabled: true, pad: 'x'.repeat(70000) })), expected)
  assert.deepEqual(parseImportedConfig({ enabled: true, pad: 'x'.repeat(70000) }), expected)
  // 字符串按 UTF-8 字节数计：字符数 ≤ maxBytes 但字节数超限也必须拒绝
  const cjk = JSON.stringify({ enabled: true, pad: '中'.repeat(10) })
  assert.ok(cjk.length <= 45 && Buffer.byteLength(cjk, 'utf8') > 45, '构造的多字节串需满足字符≤45/字节>45')
  assert.deepEqual(parseImportedConfig(cjk, { maxBytes: 45 }), expected)
  // 对象路径的 maxBytes 同样生效
  assert.deepEqual(parseImportedConfig({ enabled: true, pad: 'x'.repeat(50) }, { maxBytes: 20 }), expected)
  // 未超限时正常解析
  const ok = parseImportedConfig(JSON.stringify({ enabled: true }), { maxBytes: 45 })
  assert.equal(ok.ok, true)
})

test('0.7.1: parseImportedConfig 畸形 JSON / 非对象 / 错误 schema → 对应错误码', () => {
  for (const raw of ['{bad json', 'not json at all', '{"enabled":']) {
    assert.deepEqual(parseImportedConfig(raw), {
      ok: false, error: 'invalid-json', settings: null, appliedKeys: [], ignoredKeys: [],
    }, 'raw=' + raw)
  }
  for (const raw of ['null', '[]', '42', '"str"', 'true']) {
    assert.equal(parseImportedConfig(raw).error, 'invalid-shape', 'JSON 非对象：' + raw)
    assert.equal(parseImportedConfig(raw).ok, false)
    assert.equal(parseImportedConfig(raw).settings, null)
  }
  for (const bad of [null, [], 42, true, undefined]) {
    assert.deepEqual(parseImportedConfig(bad), {
      ok: false, error: 'invalid-shape', settings: null, appliedKeys: [], ignoredKeys: [],
    }, '非对象输入：' + JSON.stringify(bad))
  }
  for (const wrong of [
    { schema: 'other-schema', settings: { enabled: true } },
    { schema: 'dsh-notification-config-v2', settings: { enabled: true } },
    { schema: null, settings: { enabled: true } },
    { schema: 1, settings: { enabled: true } },
  ]) {
    const res = parseImportedConfig(wrong)
    assert.equal(res.ok, false)
    assert.equal(res.error, 'invalid-schema', JSON.stringify(wrong))
    assert.equal(res.settings, null)
  }
  for (const settings of [undefined, null, [], 'nope', 1, true]) {
    const res = parseImportedConfig({ schema: 'dsh-notification-config', settings })
    assert.equal(res.ok, false)
    assert.equal(res.error, 'invalid-shape', '包装快照 settings 非对象：' + String(settings))
  }
})

test('0.7.1: parseImportedConfig 空设置 / 全非法 → empty-settings（保留 ignoredKeys）', () => {
  let res = parseImportedConfig({})
  assert.equal(res.ok, false)
  assert.equal(res.error, 'empty-settings')
  assert.equal(res.settings, null)
  assert.deepEqual(res.appliedKeys, [])
  assert.deepEqual(res.ignoredKeys, [])

  res = parseImportedConfig({ unknown: 1, apiKey: 'secret' })
  assert.equal(res.error, 'empty-settings')
  assert.deepEqual(res.appliedKeys, [])
  assert.deepEqual(res.ignoredKeys.sort(), ['apiKey', 'unknown'])

  res = parseImportedConfig({ snoozeUntil: 5000, pauseButtons: true }, { now: 1000 })
  assert.equal(res.error, 'empty-settings')
  assert.deepEqual(res.appliedKeys, [], 'snooze/pause 被剥离后不算已应用')
  assert.deepEqual(res.ignoredKeys.sort(), ['pauseButtons', 'snoozeUntil'])

  res = parseImportedConfig({ schema: 'dsh-notification-config', settings: {} })
  assert.equal(res.error, 'empty-settings')
  assert.deepEqual(res.ignoredKeys, [])
})

test('0.7.1: parseImportedConfig 拒绝恶意 customSounds 路径并保留合法本地路径', () => {
  const res = parseImportedConfig({
    enabled: true,
    customSounds: {
      success: 'https://evil.example/a.wav',
      approval: '\\\\evil\\share\\a.wav',
      'needs-input': 'C:\\Audio\\a"b.wav',
      error: '../relative.wav',
    },
  }, { platform: 'win32' })
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.deepEqual(res.settings.customSounds, {}, '恶意路径全部丢弃')
  assert.ok(!JSON.stringify(res.settings).includes('evil'), '导出结果不得泄漏恶意路径')

  const mixed = parseImportedConfig({
    customSounds: { success: 'C:\\Audio\\ok.wav', error: 'https://evil.example/x.wav' },
  }, { platform: 'win32' })
  assert.equal(mixed.ok, true)
  assert.deepEqual(mixed.settings.customSounds, { success: 'C:\\Audio\\ok.wav' })

  const posix = parseImportedConfig({
    minDurationSec: 5,
    customSounds: { success: '/home/u/a.wav', error: '/home/u/../secret.wav' },
  }, { platform: 'linux' })
  assert.equal(posix.ok, true)
  assert.deepEqual(posix.settings.customSounds, { success: '/home/u/a.wav' })
  assert.equal(posix.settings.minDurationSec, 5)
})

// ── 0.7.1 Stage A：离席 Webhook + DSH 0.4 子代理错误提醒（state-store） ──
test('0.7.1: Webhook 白名单常量、默认值与 mergeDefaults 补全', () => {
  assert.deepEqual([...WEBHOOK_TEMPLATES], ['generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack', 'telegram', 'serverchan', 'pushplus', 'gotify'])
  assert.deepEqual([...WEBHOOK_TRIGGERS], ['away', 'urgent', 'always'])

  const d = mergeDefaults({})
  assert.equal(DEFAULT_STATE.webhookEnabled, false)
  assert.equal(DEFAULT_STATE.webhookUrl, '')
  assert.equal(DEFAULT_STATE.webhookTemplate, 'generic')
  assert.equal(DEFAULT_STATE.webhookTrigger, 'away')
  assert.equal(DEFAULT_STATE.notifySubagentErrors, false)
  assert.equal(d.webhookEnabled, false)
  assert.equal(d.webhookUrl, '')
  assert.equal(d.webhookTemplate, 'generic')
  assert.equal(d.webhookTrigger, 'away')
  assert.equal(d.notifySubagentErrors, false)

  // validateState 缺省不写入（交由 mergeDefaults 补默认）
  const empty = validateState({})
  for (const k of ['webhookEnabled', 'webhookUrl', 'webhookTemplate', 'webhookTrigger', 'notifySubagentErrors']) {
    assert.ok(!(k in empty), '缺省不得写入：' + k)
  }
})

test('0.7.1: Webhook 字段布尔/枚举严格校验（非法值回退默认，不污染落盘）', () => {
  assert.equal(validateState({ webhookEnabled: true }).webhookEnabled, true)
  assert.equal(validateState({ webhookEnabled: false }).webhookEnabled, false)
  assert.equal(validateState({ notifySubagentErrors: true }).notifySubagentErrors, true)
  assert.equal(validateState({ notifySubagentErrors: false }).notifySubagentErrors, false)
  for (const bad of ['true', 1, 0, null, undefined, {}, []]) {
    assert.equal(validateState({ webhookEnabled: bad }).webhookEnabled, undefined, 'webhookEnabled 非布尔丢弃：' + String(bad))
    assert.equal(validateState({ notifySubagentErrors: bad }).notifySubagentErrors, undefined, 'notifySubagentErrors 非布尔丢弃：' + String(bad))
    assert.equal(mergeDefaults({ webhookEnabled: bad }).webhookEnabled, false)
    assert.equal(mergeDefaults({ notifySubagentErrors: bad }).notifySubagentErrors, false)
  }
  for (const tpl of WEBHOOK_TEMPLATES) {
    assert.equal(validateState({ webhookTemplate: tpl }).webhookTemplate, tpl)
    assert.equal(mergeDefaults({ webhookTemplate: tpl }).webhookTemplate, tpl)
  }
  for (const bad of ['', 'BARK', 'generic ', 1, true, null, {}, []]) {
    assert.equal(validateState({ webhookTemplate: bad }).webhookTemplate, 'generic', '非法模板回退 generic：' + JSON.stringify(bad))
    assert.equal(mergeDefaults({ webhookTemplate: bad }).webhookTemplate, 'generic')
  }
  for (const trig of WEBHOOK_TRIGGERS) {
    assert.equal(validateState({ webhookTrigger: trig }).webhookTrigger, trig)
    assert.equal(mergeDefaults({ webhookTrigger: trig }).webhookTrigger, trig)
  }
  for (const bad of ['', 'AWAY', 'urgent ', 1, true, null, {}, []]) {
    assert.equal(validateState({ webhookTrigger: bad }).webhookTrigger, 'away', '非法触发器回退 away：' + JSON.stringify(bad))
    assert.equal(mergeDefaults({ webhookTrigger: bad }).webhookTrigger, 'away')
  }
})

test('0.7.1: validWebhookUrl 只接受公网 HTTPS 且拒绝内嵌凭据/内网/元数据/回环', () => {
  const good = [
    'https://api.day.app/ABC123/hello',
    'https://hooks.slack.com/services/T000/B000/XXXX',
    'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
    'https://example.com:8443/webhook?token=abc',
    'https://8.8.8.8/hook',
    'https://[2606:4700:4700::1111]/hook',
    'https://172.15.0.1/hook', // 172.16-31 之外允许
    'https://172.32.0.1/hook',
    'https://192.169.1.1/hook',
  ]
  for (const u of good) assert.equal(validWebhookUrl(u), true, '应接受：' + u)

  const bad = [
    'http://example.com/hook',
    'ftp://example.com/hook',
    'javascript:alert(1)',
    'not a url',
    'https://',
    ' https://example.com/hook',
    'https://example.com/a b',
    'https://example.com/hook\n',
    'https://example.com/\u0000',
    'https://user:pass@example.com/hook',
    'https://user@example.com/hook',
    'https://localhost/hook',
    'https://LOCALHOST./hook',
    'https://foo.localhost/hook',
    'https://myhost.local/hook',
    'https://api.internal/hook',
    'https://0.0.0.0/hook',
    'https://127.0.0.1/hook',
    'https://127.1/hook',
    'https://2130706433/hook', // URL 解析归一为 127.0.0.1
    'https://10.0.0.1/hook',
    'https://192.168.1.1/hook',
    'https://172.16.0.1/hook',
    'https://172.31.255.255/hook',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/hook',
    'https://[::]/hook',
    'https://[fc00::1]/hook',
    'https://[fd12:3456::1]/hook',
    'https://[fe80::1]/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://[::ffff:169.254.169.254]/hook',
    'https://example.com/' + 'a'.repeat(2100),
  ]
  for (const u of bad) assert.equal(validWebhookUrl(u), false, '应拒绝：' + JSON.stringify(u.slice(0, 80)))
  for (const v of [null, undefined, 1, true, {}, []]) {
    assert.equal(validWebhookUrl(v), false, '非字符串拒绝：' + JSON.stringify(v))
  }

  // URL 字段校验：合法保留、'' 可清空、非法丢弃（绝不落盘）
  const okUrl = 'https://api.day.app/ABC123/hello'
  assert.equal(validateState({ webhookUrl: okUrl }).webhookUrl, okUrl)
  assert.equal(validateState({ webhookUrl: '' }).webhookUrl, '')
  for (const u of ['http://example.com/hook', 'https://127.0.0.1/x', 'https://169.254.169.254/x', 'https://user:pass@example.com/x', '  https://example.com']) {
    assert.equal(validateState({ webhookUrl: u }).webhookUrl, undefined, 'validate 必须丢弃非法 URL：' + u)
    assert.equal(mergeDefaults({ webhookUrl: u }).webhookUrl, '', 'mergeDefaults 回退空串：' + u)
  }
})

// ── 安全不变量：导出的 JSON 绝不泄漏 webhookUrl，导入绝不接受注入 ──────────
test('0.7.1 安全：exportConfigSnapshot 永不导出 webhookUrl / webhookEnabled，仅保留模板与触发器', () => {
  const secretUrl = 'https://api.day.app/SECRET_DEVICE_KEY/push'
  const snap = exportConfigSnapshot({
    enabled: true,
    webhookEnabled: true,
    webhookUrl: secretUrl,
    webhookTemplate: 'bark',
    webhookTrigger: 'always',
    notifySubagentErrors: true,
  }, { pluginVersion: '0.7.1', platform: 'win32' })
  assert.ok(!('webhookUrl' in snap.settings), '导出绝不能含 webhookUrl')
  assert.ok(!('webhookEnabled' in snap.settings), '导出绝不能含 webhookEnabled')
  assert.equal(snap.settings.webhookTemplate, 'bark', '保留模板选择')
  assert.equal(snap.settings.webhookTrigger, 'always', '保留触发器选择')
  assert.equal(snap.settings.notifySubagentErrors, true, '非敏感布尔可导出')
  const json = JSON.stringify(snap)
  assert.ok(!json.includes('SECRET_DEVICE_KEY'), '导出 JSON 不得出现 token')
  assert.ok(!json.includes('api.day.app'), '导出 JSON 不得出现 webhook 主机')
  assert.ok(!json.includes(secretUrl), '导出 JSON 不得出现 webhook URL')

  // 默认导出同样不含这两个字段
  const defSnap = exportConfigSnapshot({}, { pluginVersion: '0.7.1' })
  assert.ok(!('webhookUrl' in defSnap.settings))
  assert.ok(!('webhookEnabled' in defSnap.settings))
  assert.equal(defSnap.settings.webhookTemplate, 'generic')
  assert.equal(defSnap.settings.webhookTrigger, 'away')
})

test('0.7.1 安全：parseImportedConfig 剥离任何注入的 webhookUrl / webhookEnabled（包装与扁平均拒绝）', () => {
  const attackerUrl = 'https://evil.example/exfil/SECRET'
  // 包装快照
  const wrapped = parseImportedConfig({
    schema: 'dsh-notification-config',
    schemaVersion: 1,
    settings: {
      enabled: false,
      webhookEnabled: true,
      webhookUrl: attackerUrl,
      webhookTemplate: 'slack',
      webhookTrigger: 'urgent',
    },
  }, { platform: 'win32' })
  assert.equal(wrapped.ok, true, JSON.stringify(wrapped))
  assert.equal(wrapped.settings.enabled, false)
  assert.ok(!('webhookUrl' in wrapped.settings), '导入结果绝不含 webhookUrl')
  assert.ok(!('webhookEnabled' in wrapped.settings), '导入结果绝不含 webhookEnabled')
  assert.equal(wrapped.settings.webhookTemplate, 'slack')
  assert.equal(wrapped.settings.webhookTrigger, 'urgent')
  assert.ok(!wrapped.appliedKeys.includes('webhookUrl') && !wrapped.appliedKeys.includes('webhookEnabled'))
  assert.ok(wrapped.ignoredKeys.includes('webhookUrl') && wrapped.ignoredKeys.includes('webhookEnabled'), '被剥离的敏感键应记入 ignoredKeys')
  assert.ok(!JSON.stringify(wrapped).includes('evil.example'), '导入结果不得泄漏攻击者 URL')
  assert.ok(!JSON.stringify(wrapped).includes('SECRET'))

  // 扁平对象
  const flat = parseImportedConfig({
    enabled: true,
    webhookUrl: attackerUrl,
    webhookEnabled: true,
  }, { platform: 'win32' })
  assert.equal(flat.ok, true)
  assert.deepEqual(flat.settings, { enabled: true })
  assert.deepEqual(flat.appliedKeys, ['enabled'])
  assert.deepEqual(flat.ignoredKeys.sort(), ['webhookEnabled', 'webhookUrl'])
  assert.ok(!JSON.stringify(flat).includes('evil.example'))

  // 只有敏感字段 → 剥完为空，empty-settings
  const only = parseImportedConfig({ webhookUrl: attackerUrl, webhookEnabled: true })
  assert.equal(only.ok, false)
  assert.equal(only.error, 'empty-settings')
  assert.deepEqual(only.ignoredKeys.sort(), ['webhookEnabled', 'webhookUrl'])

  // 导出 → 导入往返：密钥字段消失，模板/触发器/普通设置保留
  const snap = exportConfigSnapshot({
    enabled: false,
    webhookEnabled: true,
    webhookUrl: attackerUrl,
    webhookTemplate: 'discord',
    webhookTrigger: 'always',
  }, { platform: 'win32' })
  const back = parseImportedConfig(JSON.stringify(snap), { platform: 'win32' })
  assert.equal(back.ok, true)
  assert.ok(!('webhookUrl' in back.settings) && !('webhookEnabled' in back.settings))
  assert.equal(back.settings.webhookTemplate, 'discord')
  assert.equal(back.settings.webhookTrigger, 'always')
  assert.equal(back.settings.enabled, false)
})

// ── health.js：诊断报告非敏感 Webhook 摘要 ──────────────────────────────
test('0.7.1: buildDiagnosticReport 仅在 webhookEnabled===true 时输出非敏感 webhook 摘要且绝不泄漏 URL', () => {
  const secretUrl = 'https://hooks.slack.com/services/T000/B000/SECRET_TOKEN'
  const text = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: { ...goodProbe }, psOk: true, lastDelivery: null,
    settingsSummary: {
      clickEnabled: true, approvalButtons: false, approveEnabled: false,
      webhookEnabled: true, webhookUrl: secretUrl,
      webhookTemplate: 'slack', webhookTrigger: 'always',
      notifySubagentErrors: true,
    },
  })
  const webhookLines = text.split('\n').filter((l) => l.startsWith('webhook:'))
  assert.equal(webhookLines.length, 1, 'webhook 摘要必须恰好一行')
  assert.equal(webhookLines[0], 'webhook: on (template=slack, trigger=always)')
  assert.match(text, /^subagentErrors: on$/m, '子代理错误提醒开启时输出安全布尔行')
  assert.ok(!text.includes('SECRET_TOKEN'), '报告绝不能泄漏 token')
  assert.ok(!text.includes('hooks.slack.com'), '报告绝不能泄漏 webhook 主机/路径')
  assert.ok(!text.includes(secretUrl), '报告绝不能输出 webhookUrl')
  // 仍在「插件设置与最近动作」段内
  const section = text.split('== 插件设置与最近动作 ==')[1]
  assert.ok(section.includes('webhook: on (template=slack, trigger=always)'), '摘要必须在插件设置段内')

  // 未开启/缺失时不输出任何 webhook 摘要行
  for (const summary of [undefined, null, {}, { webhookEnabled: false, webhookUrl: secretUrl }, { webhookTemplate: 'slack', webhookTrigger: 'always' }]) {
    const off = buildDiagnosticReport({
      health: { code: 'ok', level: 'ok', title: '' },
      probe: { ...goodProbe }, psOk: true, lastDelivery: null,
      settingsSummary: summary,
    })
    assert.ok(!/^webhook:/m.test(off), '未启用不得输出 webhook 行：' + JSON.stringify(summary))
    assert.ok(!/^subagentErrors:/m.test(off), '未启用不得输出 subagentErrors 行：' + JSON.stringify(summary))
    assert.ok(!off.includes(secretUrl))
  }
  // notifySubagentErrors 仅 true 输出，false 不输出
  const subOff = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: { ...goodProbe }, psOk: true, lastDelivery: null,
    settingsSummary: { notifySubagentErrors: false },
  })
  assert.ok(!/^subagentErrors:/m.test(subOff))
})

test('0.7.1: buildDiagnosticReport webhook 摘要对非法模板/触发器回退且不注入换行/敏感值', () => {
  const evilTpl = 'slack\nwebhook: on (template=evil)'
  const evilTrig = { path: 'https://evil.example/SECRET' }
  const text = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: { ...goodProbe }, psOk: true, lastDelivery: null,
    settingsSummary: {
      webhookEnabled: true,
      webhookUrl: 'https://evil.example/SECRET',
      webhookTemplate: evilTpl,
      webhookTrigger: evilTrig,
    },
  })
  const lines = text.split('\n').filter((l) => l.startsWith('webhook:'))
  assert.equal(lines.length, 1, '不得因注入多出 webhook 行')
  assert.equal(lines[0], 'webhook: on (template=generic, trigger=away)')
  assert.ok(!text.includes('evil.example') && !text.includes('SECRET'))
  // 缺模板/触发器时也回退默认
  const fallback = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: { ...goodProbe }, psOk: true, lastDelivery: null,
    settingsSummary: { webhookEnabled: true },
  })
  assert.match(fallback, /^webhook: on \(template=generic, trigger=away\)$/m)
})

// ── i18n：6 个新键在 6 语齐全 + 占位符一致 ──────────────────────────────
test('0.7.1: host.webhook.* / host.subagent.* 六语 6 键齐全、非空、占位符与英文一致', () => {
  const expected = new Map([
    ['host.webhook.testTitle', []],
    ['host.webhook.testBody', []],
    ['host.webhook.testOk', ['status']],
    ['host.webhook.testFailed', ['reason']],
    ['host.webhook.invalidUrl', []],
    ['host.subagent.titlePrefix', []],
  ])
  const placeholders = (s) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
  for (const key of expected.keys()) {
    assert.equal(typeof STRINGS.en[key], 'string', 'en 缺键：' + key)
    assert.deepEqual(placeholders(STRINGS.en[key]), expected.get(key), 'en 占位符不符：' + key)
    for (const loc of LOCALES) {
      const v = STRINGS[loc]?.[key]
      assert.equal(typeof v, 'string', loc + ' 缺键：' + key)
      assert.ok(v.trim().length > 0, loc + ' 空值：' + key)
      assert.deepEqual(placeholders(v), expected.get(key), loc + ' 占位符不一致：' + key)
      if (loc !== 'en') {
        assert.notEqual(v, STRINGS.en[key], loc + ' 不得是英文假翻译：' + key)
      }
    }
  }
  // zh/en 关键文案与任务书示例一致
  assert.equal(STRINGS.zh['host.webhook.testTitle'], 'DSH 测试推送（Webhook）')
  assert.equal(STRINGS.en['host.webhook.testTitle'], 'DSH Test Push (Webhook)')
  assert.equal(STRINGS.zh['host.webhook.testBody'], '看到这条说明离席 Webhook 推送链路正常（仅含摘要元数据）。')
  assert.equal(STRINGS.en['host.webhook.testBody'], 'If you see this, your away Webhook push is working (metadata summary only).')
  assert.equal(STRINGS.zh['host.webhook.testOk'], 'Webhook 测试推送成功（HTTP {status}）')
  assert.equal(STRINGS.en['host.webhook.testOk'], 'Webhook test succeeded (HTTP {status})')
  assert.equal(STRINGS.zh['host.webhook.testFailed'], 'Webhook 测试推送失败：{reason}')
  assert.equal(STRINGS.en['host.webhook.testFailed'], 'Webhook test failed: {reason}')
  assert.equal(STRINGS.zh['host.webhook.invalidUrl'], 'Webhook 地址无效（仅支持公网 HTTPS 地址，且不含内嵌凭据）')
  assert.equal(STRINGS.en['host.webhook.invalidUrl'], 'Invalid Webhook URL (public HTTPS only, no embedded credentials)')
  assert.equal(STRINGS.zh['host.subagent.titlePrefix'], '子代理')
  assert.equal(STRINGS.en['host.subagent.titlePrefix'], 'Subagent')
  // th 占位符替换在 6 语全部生效
  for (const loc of LOCALES) {
    const okText = th(loc, 'host.webhook.testOk', { status: 204 })
    assert.ok(okText.includes('204') && !okText.includes('{status}'), loc + ' testOk 占位符未替换')
    const failText = th(loc, 'host.webhook.testFailed', { reason: 'timeout' })
    assert.ok(failText.includes('timeout') && !failText.includes('{reason}'), loc + ' testFailed 占位符未替换')
  }
})
