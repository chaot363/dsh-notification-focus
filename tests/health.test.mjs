// origin: lead/deepseek-v4.1-flash | 2026-11-29T19:10:00+08:00 | 健康判定 + 导出诊断的回归测试
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { evaluateHealth, buildDiagnosticReport, buildIssueUrl, scrubUserPaths, scrubDiagnosticText, clauseSeparator, ACTIONS, QUNS_NAMES, describeQuns, NOTIFICATION_SETTINGS, DISABLED_SETTINGS, isKnownSetting, isKnownGoodSetting, parseSuppressedSetting, dndUnknownForHealth } from '../health.js'
import { th } from '../i18n.js'
import { shouldReprobePowerShell } from '../selfcheck.js'
import './_test-env.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const goodProbe = {
  aumid: 'DshNotification', shortcut: 'C:\\x\\DSH.lnk', setting: 'Enabled', protocolOk: true,
  toastEnabled: null, appEnabled: null,
  // 新增字段的"正常"取值：没设过（null）+ 系统接受通知（5）
  appShowBanner: null, globalToastsEnabled: null, quns: 5, qunsName: 'ACCEPTS_NOTIFICATIONS',
}

// ── 判定优先级：每条都要归到"用户能照着做"的那一档 ──────────────────────
test('关闭总开关时只说关闭，不吓人', () => {
  const h = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null, enabled: false })
  assert.equal(h.code, 'disabled')
  assert.equal(h.level, 'warn')
})

test('PowerShell 被拦优先于其它一切（否则会给出误导性的修复建议）', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, shortcut: null }, psOk: false, lastDelivery: null })
  assert.equal(h.code, 'powershell_blocked')
  assert.equal(h.level, 'error')
  assert.ok(h.actions.includes(ACTIONS.EXPORT))
})

test('系统关掉本应用通知 → 插件自己改注册表修好（用户不用去设置页）', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, setting: 'DisabledForApplication' }, psOk: true })
  assert.equal(h.code, 'os_disabled_app')
  assert.ok(h.actions.includes(ACTIONS.REPAIR), '这个开关在 HKCU 下，插件应该自己修')
  assert.ok(h.hint.includes('自动修复'))
})

test('全局总开关被关 → 给一键修复（点了才动），不静默改', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, setting: 'DisabledForUser' }, psOk: true })
  assert.equal(h.code, 'os_disabled_user')
  assert.ok(h.actions.includes(ACTIONS.FIX_OS))
  assert.ok(h.actions.includes(ACTIONS.OPEN_SETTINGS))
})

test('组策略禁用 → 只说明，不给假希望', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, setting: 'DisabledByGroupPolicy' }, psOk: true })
  assert.equal(h.code, 'os_disabled_policy')
  assert.ok(!h.actions.includes(ACTIONS.FIX_OS), '组策略需要管理员，按钮会骗人')
  assert.ok(h.actions.includes(ACTIONS.EXPORT))
})

test('缺身份 → 给「自动修复」动作', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, shortcut: null }, psOk: true, lastDelivery: null })
  assert.equal(h.code, 'no_identity')
  assert.ok(h.actions.includes(ACTIONS.REPAIR))
})

test('测试模式合成态（testMode:true）→ warn test_mode，不报 no_identity 红字', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, shortcut: null, setting: 'Unknown', testMode: true }, psOk: true, lastDelivery: null })
  assert.equal(h.code, 'test_mode')
  assert.equal(h.level, 'warn')
  assert.deepEqual(h.actions, [])
  assert.ok(h.title.includes('测试模式'))
})

test('testMode 但非合成态形状（Enabled+快捷方式在）→ 不走 test_mode，继续正常判定', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, testMode: true }, psOk: true, lastDelivery: null })
  assert.equal(h.code, 'never_verified')
  assert.notEqual(h.code, 'test_mode')
})

test('同形合成态但无 testMode 标记 → 仍 no_identity（没有标记不放宽）', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, shortcut: null, setting: 'Unknown' }, psOk: true, lastDelivery: null })
  assert.equal(h.code, 'no_identity')
  assert.equal(h.level, 'error')
  assert.ok(h.actions.includes(ACTIONS.REPAIR))
})

// ── 系统抑制面：横幅 / 全局开关 / 专注免打扰 / 锁屏 ────────────────────
test('全局通知开关（注册表真值）=0 → error + 一键修复，不静默改', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, globalToastsEnabled: 0 }, psOk: true })
  assert.equal(h.code, 'os_toasts_off')
  assert.equal(h.level, 'error')
  assert.ok(h.title.includes('全局'), '要说清是全局，不是这个应用')
  assert.ok(h.actions.includes(ACTIONS.FIX_OS), '影响整机，必须用户点一下')
  assert.ok(h.actions.includes(ACTIONS.OPEN_SETTINGS))
})

test('横幅被关 → error + 自动修复（最像"历史里有、屏幕上没弹"的那条）', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, appShowBanner: 0 }, psOk: true })
  assert.equal(h.code, 'banner_off')
  assert.equal(h.level, 'error')
  assert.ok(h.title.includes('横幅'), '标题要点明横幅')
  assert.ok(h.title.includes('通知中心'), '要解释"去哪了"')
  assert.deepEqual(h.actions, [ACTIONS.REPAIR])
  assert.ok(h.hint.includes('自动修复'))
})

test('横幅判定排在 no_identity 之前：两条都指向同一个 REPAIR，先报更具体的现象', () => {
  const withId = evaluateHealth({ probe: { ...goodProbe, appShowBanner: 0 }, psOk: true })
  assert.equal(withId.code, 'banner_off')
  const noId = evaluateHealth({ probe: { ...goodProbe, shortcut: null, appShowBanner: 0 }, psOk: true })
  assert.equal(noId.code, 'banner_off', '横幅先报；修复动作与缺身份相同，不会把人带偏')
  assert.deepEqual(noId.actions, [ACTIONS.REPAIR])
})

test('免打扰/专注（quns=6）→ warn，不能让界面报正常', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, quns: 6 }, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(h.code, 'suppressed_dnd')
  assert.equal(h.level, 'warn')
  assert.ok(h.title.includes('免打扰') || h.title.includes('专注'))
  assert.ok(h.title.includes('通知中心'))
  assert.ok(h.actions.includes(ACTIONS.OPEN_SETTINGS) && h.actions.includes(ACTIONS.TEST))
})

test('锁屏/无人会话（quns=1）→ warn + 测试', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, quns: 1 }, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(h.code, 'suppressed_locked')
  assert.equal(h.level, 'warn')
  assert.deepEqual(h.actions, [ACTIONS.TEST])
})

test('quns 2/3/4/5 一律不判定（本机空闲时就返回 2，误报风险没排除）', () => {
  for (const q of [2, 3, 4, 5]) {
    const h = evaluateHealth({ probe: { ...goodProbe, quns: q }, psOk: true, lastDelivery: { ok: true, code: 0 } })
    assert.equal(h.code, 'ok', 'quns=' + q + ' 不该改判定')
    assert.equal(h.level, 'ok')
  }
})

test('quns 缺失/null 不会被当成 0 或误判（Number(null)===0 的坑）', () => {
  for (const q of [null, undefined, '']) {
    const h = evaluateHealth({ probe: { ...goodProbe, quns: q }, psOk: true, lastDelivery: { ok: true, code: 0 } })
    assert.equal(h.code, 'ok', 'quns=' + String(q) + ' 应当完全忽略')
  }
})

test('探针把 quns 写成字符串 "6" 也要认（序列化差异不该漏判）', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, quns: '6' }, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(h.code, 'suppressed_dnd')
})

test('横幅/全局开关"没设过"或"开着"都不触发新判定', () => {
  for (const v of [null, undefined, 1]) {
    const h = evaluateHealth({
      probe: { ...goodProbe, appShowBanner: v, globalToastsEnabled: v },
      psOk: true, lastDelivery: { ok: true, code: 0 },
    })
    assert.equal(h.code, 'ok', 'value=' + String(v) + ' 不该触发')
  }
})

test('真发失败比环境抑制更硬：delivery_failed 优先于免打扰', () => {
  const h = evaluateHealth({
    probe: { ...goodProbe, quns: 6 }, psOk: true,
    lastDelivery: { ok: false, code: 1, stderr: 'boom' },
  })
  assert.equal(h.code, 'delivery_failed', '发不出去是更硬的证据')
})

test('配置面错误仍然优先于系统抑制（先修发不出去的）', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, quns: 6, appShowBanner: 0 }, psOk: true })
  assert.equal(h.code, 'banner_off')
})

test('quns 枚举表覆盖 1..7 且名字唯一', () => {
  assert.deepEqual(Object.keys(QUNS_NAMES).map(Number), [1, 2, 3, 4, 5, 6, 7])
  assert.equal(new Set(Object.values(QUNS_NAMES)).size, 7)
  assert.equal(describeQuns(6), 'QUIET_TIME')
  assert.equal(describeQuns(1), 'NOT_PRESENT')
  assert.equal(describeQuns(0), 'UNKNOWN')
  assert.equal(describeQuns(99), 'UNKNOWN')
  assert.equal(describeQuns(null), 'UNKNOWN')
  assert.equal(describeQuns(undefined), 'UNKNOWN')
  assert.equal(describeQuns('5'), 'ACCEPTS_NOTIFICATIONS', '字符串数字也要认')
})

test('配置全对但从没真发过 → 不算 ok，要提示去验证', () => {
  const h = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null })
  assert.equal(h.code, 'never_verified')
  assert.equal(h.level, 'warn')
  assert.ok(h.actions.includes(ACTIONS.TEST))
})

test('真发失败 → 报错并带上底层原因（这是 0.4.0 完全看不见的那类）', () => {
  const h = evaluateHealth({
    probe: goodProbe, psOk: true, failStreak: 3,
    lastDelivery: { ok: false, code: 1, stderr: 'Add-Type : (0) : 编译失败' },
  })
  assert.equal(h.code, 'delivery_failed')
  assert.equal(h.level, 'error')
  assert.ok(h.title.includes('连续 3 次'), '连续失败要写进标题')
  assert.ok(h.hint.includes('编译失败'), '底层报错要透出给用户/作者')
  assert.ok(h.actions.includes(ACTIONS.EXPORT))
})

test('配置对、真发成功 → ok；用兜底脚本时要说明图标可能不对', () => {
  const plain = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(plain.code, 'ok')
  assert.equal(plain.hint, '', '无附加信号时 ok 态没有 hint')
  const fallback = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0, fallback: true } })
  assert.equal(fallback.code, 'ok')
  assert.ok(fallback.title.includes('兜底'))
})

test('F14: 系统免打扰探针失败（unknown）→ ok 态带提示，不装全绿无感', () => {
  const h = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 }, dndUnknown: true })
  assert.equal(h.code, 'ok', 'unknown 不改变判定（fail-open）')
  assert.ok(h.hint.includes('系统免打扰状态未知'), '必须提示探针失败：' + h.hint)
  const en = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 }, dndUnknown: true }, 'en')
  assert.ok(/Do Not Disturb state is unknown/.test(en.hint), 'en 也要有提示')
})

test('F14: dndUnknown 提示覆盖所有“其余正常”的 level=ok / 未验证 / 恢复分支，不只在最终 ok', () => {
  const HINT = '系统免打扰状态未知'
  // 重启后 lastDelivery=null 常走 installOk（level=ok）——旧实现只有最终 ok 分支带 hint，这里是主要缺口。
  const installOk = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null, install: { ok: true }, dndUnknown: true })
  assert.equal(installOk.code, 'ok')
  assert.equal(installOk.level, 'ok')
  assert.ok(installOk.title.includes('安装时发送脚本没有报错'), '前置：installOk 分支标题')
  assert.ok(installOk.hint.includes(HINT), 'installOk 必须带 dndUnknown 提示: ' + installOk.hint)
  // 无 dndUnknown 时 installOk 的 hint 保持空串（旧行为/旧断言不变）
  assert.equal(evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null, install: { ok: true } }).hint, '')
  const installOkEn = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null, install: { ok: true }, dndUnknown: true }, 'en')
  assert.ok(/Do Not Disturb state is unknown/.test(installOkEn.hint), 'installOk en 也要有提示')
  assert.equal(installOk.actions[0], ACTIONS.TEST, 'fail-open 本体：unknown 不改变动作')

  // never_verified（warn）与 recovered（warn）也要带提示，且原 hint 不能被吞掉。
  const never = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null, dndUnknown: true })
  assert.equal(never.code, 'never_verified')
  assert.ok(never.hint.includes('发送测试通知'), '原 never_verified hint 必须保留: ' + never.hint)
  assert.ok(never.hint.includes(HINT), 'never_verified 必须带 dndUnknown 提示: ' + never.hint)
  const neverNoDnd = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null })
  assert.ok(!neverNoDnd.hint.includes(HINT), '无 dndUnknown 时不得出现该提示')
  assert.ok(!neverNoDnd.hint.includes('；'), '无 dndUnknown 时不得多拼分隔符')

  const recovered = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 }, failStreak: 2, dndUnknown: true })
  assert.equal(recovered.code, 'recovered')
  assert.ok(recovered.hint.includes('导出诊断'), '原 recovered hint 必须保留: ' + recovered.hint)
  assert.ok(recovered.hint.includes(HINT), 'recovered 必须带 dndUnknown 提示: ' + recovered.hint)
  assert.ok(!evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 }, failStreak: 2 }).hint.includes(HINT))

  // 最终 ok（成功投递/兜底）仍带提示；dndUnknown=false 时为空。
  const finalOk = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 }, dndUnknown: true })
  assert.equal(finalOk.code, 'ok')
  assert.ok(finalOk.hint.includes(HINT))
  assert.equal(evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 } }).hint, '')
})

test('F14: dndUnknownForHealth 区分“尚未首次采样”与真正 unknown/失败；初始态/关闭门控不得报警', () => {
  const INITIAL = { ok: false, active: null, level: null, profile: null, source: 'none', at: 0, error: null }
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: INITIAL }), false, 'at===0 且无 error = watcher 尚未首采样，不算探针失败')
  assert.equal(dndUnknownForHealth({ settingEnabled: false, state: INITIAL }), false, '门控未开启永远不算 unknown')
  assert.equal(dndUnknownForHealth({ settingEnabled: false, state: { ...INITIAL, at: Date.now(), error: 'boom' } }), false, '门控关闭时即使有失败证据也不提示')
  // 已成功采样：ok:true（active true/false 都不算 unknown）
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: { ok: true, active: true, at: 1700000000000, error: null } }), false)
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: { ok: true, active: false, at: 1700000000000, error: null } }), false)
  // watcher 运行失败 handleFailure：DND_UNKNOWN_STATE + at=Date.now()
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: { ...INITIAL, at: Date.now() } }), true, 'at>0 的 unknown = 失败，应提示')
  // dnd-state.ps1 输出 ok:false + error + at
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: { ...INITIAL, at: Date.now(), error: 'probe failed: wnf; com' } }), true)
  // watcher 启动失败：Host 写入 at>0 + error
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: { ...INITIAL, at: Date.now(), error: 'watcher sync failed' } }), true)
  // 仅有 error（哪怕 at=0）也算失败证据
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: { ...INITIAL, error: 'add-type failed' } }), true)
  // 空/缺失状态：无证据不报警
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: null }), false)
  // fail-open：门控纯函数仍把 unknown 当不静音（unknown 绝不等于 active）
  assert.equal(dndUnknownForHealth({ settingEnabled: true, state: { ...INITIAL, at: 1 } }), true)
})

test('失败过又恢复了 → warn，并提示导出报告', () => {
  const h = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 }, failStreak: 2 })
  assert.equal(h.code, 'recovered')
  assert.equal(h.level, 'warn')
})

test('协议没注册 → warn + 自动修复', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, protocolOk: false }, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(h.code, 'no_protocol')
  assert.ok(h.actions.includes(ACTIONS.REPAIR))
})

// ── 诊断报告：能贴出去，但不能泄露内容 ──────────────────────────────────
test('诊断报告包含关键事实，且不包含通知正文/会话 id', () => {
  const text = buildDiagnosticReport({
    health: { code: 'delivery_failed', level: 'error', title: '发送失败' },
    probe: goodProbe,
    psOk: true,
    lastDelivery: { ok: false, code: 1, at: 1700000000000, stderr: 'boom', fallback: false },
    pluginVersion: '0.4.2',
    failStreak: 2,
    platform: 'win32',
    nodeVersion: 'v24.0.0',
  })
  assert.ok(text.includes('0.4.2'), '要写版本号')
  assert.ok(text.includes('delivery_failed'), '要写状态码')
  assert.ok(text.includes('boom'), '要带底层报错尾巴')
  assert.ok(text.includes('AUMID'), '要有探针信息')
  assert.ok(!/session-|对话|通知正文/.test(text.replace(/\n/g, ' ')) || text.includes('不含通知正文'), '要么不含内容，要么写明不含')
})

// ── 诊断报告的"系统抑制状态"段 ──────────────────────────────────────────
test('诊断报告包含系统抑制状态：横幅 OFF / 全局 not-set / quns 带名字', () => {
  const text = buildDiagnosticReport({
    health: { code: 'banner_off', level: 'error', title: '横幅关了' },
    probe: { ...goodProbe, appShowBanner: 0, globalToastsEnabled: null, quns: 6, qunsName: 'QUIET_TIME' },
    psOk: true, lastDelivery: null,
  })
  assert.ok(text.includes('== 系统抑制状态 =='), '要有独立一段')
  assert.ok(/应用横幅\(appShowBanner\): OFF/.test(text))
  assert.ok(/全局通知\(globalToastsEnabled\): not-set/.test(text), '没设过要写 not-set，不能写 OFF')
  assert.ok(/系统状态\(quns\): 6 QUIET_TIME/.test(text))
})

test('探针完全没有新字段时报告也不崩，四项都写 not-set', () => {
  const text = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: { aumid: 'DshNotification' }, psOk: true, lastDelivery: null,
  })
  assert.ok(text.includes('== 系统抑制状态 =='))
  // issue #5：appSwitch 也改为三态（BG/状态报告与 appBanner 同口径），缺失写 not-set；
  // 本段 appBanner / globalNotifications / appSwitch / quns 共四项。
  assert.equal((text.match(/not-set/g) || []).length, 4, '四个值都缺失 → 四个 not-set')
})

test('qunsName 缺失时用枚举表补，抑制段不含正文/会话 id', () => {
  const text = buildDiagnosticReport({
    health: { code: 'suppressed_dnd', level: 'warn', title: '免打扰' },
    probe: { ...goodProbe, quns: 6, qunsName: null }, psOk: true, lastDelivery: null,
  })
  assert.ok(text.includes('6 QUIET_TIME'), '名字缺失也要能翻译')
  const section = text.split('== 系统抑制状态 ==')[1].split('\n\n')[0]
  assert.ok(!/sess-|对话|正文/.test(section), '这一段不能带会话 id 或通知正文')
})

test('诊断报告消费 vbsOk / iconTargetExists，并给 QUNS 2/3/4 非阻断提示', () => {
  const text = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: { ...goodProbe, wscriptExists: true, vbsOk: false, iconTargetExists: false, quns: 3, qunsName: 'D3D_FULL_SCREEN' },
    psOk: true, lastDelivery: null,
  })
  assert.ok(/VBScript: DISABLED/.test(text), 'VBScript 被禁用要写明')
  assert.ok(/icon target: NO/.test(text), '图标目标缺失要写明')
  assert.ok(text.includes('informational only'), 'QUNS 2/3/4 要给非阻断提示')
  assert.ok(text.includes('D3D_FULL_SCREEN'))
  // 正常值/缺失时不刷噪声行
  const clean = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: { ...goodProbe, vbsOk: true, iconTargetExists: true, quns: 5 }, psOk: true, lastDelivery: null,
  })
  assert.ok(!clean.includes('informational only'), 'QUNS 5 不提示')
  assert.ok(clean.includes('VBScript: enabled'))
})

// ── 路由 ────────────────────────────────────────────────────────────────
const routes = new Map()
const ctx = {
  on() { return () => { } },
  effect(fn) { try { fn() } catch { /* ignore */ } return () => { } },
  logger: { warn() { }, error() { }, info() { }, debug() { } },
  webServer: { register(spec) { routes.set(spec.path, spec.handler); return () => { } } },
  connection: { requestRejection: () => undefined },
  waterfall: async (n, p, next) => (next ? next() : []),
  inject() { },
}
const mod = await import('file://' + resolve(here, '..', 'index.js').replace(/\\/g, '/'))
mod.apply(ctx)

function call(path, method) {
  const handler = routes.get(path)
  assert.ok(handler, 'route missing: ' + path)
  return new Promise((done) => {
    const req = new EventEmitter()
    req.method = method
    req.headers = {}
    let body = ''
    const res = {
      statusCode: 200, setHeader() { }, writeHead(c) { this.statusCode = c },
      end(chunk) { if (chunk) body += String(chunk); done({ status: this.statusCode, body }) },
    }
    handler(req, res)
    req.emit('end')
  })
}

test('status 载荷带上 health 与证据面', async () => {
  const r = await call('/api/dsh-notify/status', 'GET')
  const j = JSON.parse(r.body)
  assert.ok(j.health && typeof j.health.code === 'string', '必须给出可执行的状态码')
  assert.equal(typeof j.health.level, 'string')
  assert.ok(Array.isArray(j.health.actions), '要给动作列表')
  assert.ok(j.evidence && typeof j.evidence.failStreak === 'number', '要带失败计数')
})

test('export 路由：POST 返回可粘贴的文本，GET 拒绝', async () => {
  const bad = await call('/api/dsh-notify/export', 'GET')
  assert.equal(bad.status, 405)
  const ok = await call('/api/dsh-notify/export', 'POST')
  assert.equal(ok.status, 200)
  const j = JSON.parse(ok.body)
  assert.equal(j.ok, true)
  assert.ok(j.text.includes('DSH Notification 诊断报告'))
})

test('export 路由也在鉴权围栏后面', async () => {
  const saved = ctx.connection.requestRejection
  ctx.connection.requestRejection = () => 403
  const r = await call('/api/dsh-notify/export', 'POST')
  ctx.connection.requestRejection = saved
  assert.equal(r.status, 403)
})
// ── 首次安装的主动验证（shouldRunFirstCheck 已删除：它是 health.js 里无人调用的死函数；
// 生产用 index.js 的 shouldRunSetupAgain，测试覆盖在 first-run.test.mjs）──────────
test('注册表 Enabled=0 但系统仍报 Enabled 时，也必须认定"本应用被关掉"', () => {
  // 2026-11-29 真机实测：ToastNotifier.Setting 会缓存，用户把开关关掉它仍返回 Enabled
  const h = evaluateHealth({ probe: { ...goodProbe, setting: 'Enabled', appEnabled: 0 }, psOk: true })
  assert.equal(h.code, 'os_disabled_app')
  assert.ok(h.actions.includes(ACTIONS.REPAIR))
})
// ── 设备/会话环境：这一类"不能用"根本不是插件的问题 ────────────────────
test('没有桌面 shell 的会话 → 直接说明"无处显示"，别再让用户查插件', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, explorerInSession: false }, psOk: true, lastDelivery: { ok: false } })
  assert.equal(h.code, 'no_desktop_session')
  assert.ok(h.hint.includes('桌面'))
})

test('PowerShell 受限语言模式 → 警告并说明会绕开一部分', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, languageMode: 'ConstrainedLanguage' }, psOk: true, lastDelivery: { ok: true } })
  assert.equal(h.code, 'ps_constrained')
  assert.equal(h.level, 'warn')
})

// ── F6 优先级重排：环境面 warn 不得盖过硬错误（多信号组合）──────────────────
test('F6: ConstrainedLanguage + 本应用被禁用 → os_disabled_app(error) 优先于 ps_constrained', () => {
  const h = evaluateHealth({
    probe: { ...goodProbe, languageMode: 'ConstrainedLanguage', setting: 'DisabledForApplication' },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.equal(h.code, 'os_disabled_app', '硬错误必须优先，横幅只认 error')
  assert.equal(h.level, 'error')
  assert.notEqual(h.code, 'ps_constrained')
})

test('F6: 探针超时 + delivery_failed → delivery_failed 优先于 selfcheck_timeout', () => {
  const h = evaluateHealth({
    probe: { ...goodProbe, timedOut: true },
    psOk: true, lastDelivery: { ok: false, code: 1, stderr: 'boom' },
  })
  assert.equal(h.code, 'delivery_failed', '真发失败是更硬的证据，须盖过超时 warn')
  assert.equal(h.level, 'error')
  assert.notEqual(h.code, 'selfcheck_timeout')
})

test('F6: 单信号不变——仅超时仍 selfcheck_timeout（合成 shortcut=null 不落回 no_identity）、仅受限仍 ps_constrained', () => {
  const t = evaluateHealth({
    probe: { aumid: 'DshNotification', shortcut: null, setting: 'Unknown', protocolOk: false, timedOut: true, error: '探针超时（20s 内未跑完）' },
    psOk: true, lastDelivery: null,
  })
  assert.equal(t.code, 'selfcheck_timeout')
  assert.equal(t.level, 'warn')
  const c = evaluateHealth({ probe: { ...goodProbe, languageMode: 'ConstrainedLanguage' }, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(c.code, 'ps_constrained')
  assert.equal(c.level, 'warn')
})

test('正常的会话不会被误判成"没有桌面"', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, explorerInSession: true, languageMode: 'FullLanguage' }, psOk: true, lastDelivery: { ok: true } })
  assert.equal(h.code, 'ok')
})

// ── 一键报错：只生成链接，不上传 ────────────────────────────────────────
test('一键报错生成预填好的 issue 链接，且把内容编码进去', () => {
  const url = buildIssueUrl('DSH Notification 诊断报告\n状态: delivery_failed')
  assert.ok(url.startsWith('https://github.com/chaot363/dsh-notification-focus/issues/new?'), '指向作者仓库的 issues')
  assert.ok(url.includes('title=') && url.includes('body='))
  const body = decodeURIComponent(url.split('&body=')[1])
  assert.ok(body.includes('delivery_failed'), '诊断内容要带上')
  assert.ok(!url.includes('\n'), 'URL 里不能有裸换行')
})

test('超长诊断会被截断，避免 URL 过长导致 GitHub 拒绝', () => {
  const url = buildIssueUrl('x'.repeat(20000))
  assert.ok(url.length < 12000, 'URL 不能无限长')
})

test('report 路由返回 issue 链接', async () => {
  const r = await call('/api/dsh-notify/report', 'POST')
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.equal(j.ok, true)
  assert.ok(j.url.includes('/issues/new?'), '要给出可点的链接')
})

// ── 独立复核 P0/P1（2026-11-29 深夜）─────────────────────────────────────
test('health: NoIdentity + 快捷方式在 → 必须报错，不能判绿（实测反例）', () => {
  const probe = { aumid: 'DshNotification', shortcut: 'C:\\x\\DSH.lnk', setting: 'NoIdentity', protocolOk: true, explorerInSession: true }
  const h = evaluateHealth({ probe, psOk: true, lastDelivery: { ok: true, code: 0 }, failStreak: 0, enabled: true, install: { ok: true } })
  assert.equal(h.level, 'error', 'NoIdentity 不能判绿')
  assert.equal(h.code, 'no_identity')
  assert.ok(h.actions.includes('repair'), '要能一键修')
})

// ── 2026-11-30 用户模拟 + 对抗复核：真实枚举名 / 未知枚举 / 证据面 ─────────
// Windows 实测枚举（[Enum]::GetNames）：Enabled, DisabledForApplication, DisabledForUser,
// DisabledByGroupPolicy, DisabledByManifest。旧代码四处拼成 DisabledForManifest → 该状态永久判绿。
test('用真实 5 个 NotificationSetting 枚举值逐个验证判定（防再次拼错）', () => {
  assert.deepEqual([...DISABLED_SETTINGS].sort(), [
    'DisabledByGroupPolicy', 'DisabledByManifest', 'DisabledForApplication', 'DisabledForUser',
  ])
  assert.equal(NOTIFICATION_SETTINGS.DISABLED_BY_MANIFEST, 'DisabledByManifest')

  const cases = [
    { setting: 'Enabled', code: 'ok', level: 'ok' },
    { setting: 'DisabledForApplication', code: 'os_disabled_app', level: 'error' },
    { setting: 'DisabledForUser', code: 'os_disabled_user', level: 'error' },
    { setting: 'DisabledByGroupPolicy', code: 'os_disabled_policy', level: 'error' },
    { setting: 'DisabledByManifest', code: 'os_disabled_manifest', level: 'error' },
  ]
  for (const c of cases) {
    const h = evaluateHealth({
      probe: { ...goodProbe, setting: c.setting },
      psOk: true, lastDelivery: { ok: true, code: 0 }, install: { ok: true },
    })
    assert.equal(h.code, c.code, c.setting + ' 必须判成 ' + c.code + '，实际 ' + h.code)
    assert.equal(h.level, c.level, c.setting + ' 的级别')
  }
})

test('源码里不再出现拼错的 DisabledForManifest（4 处历史漂移）', () => {
  const root = resolve(here, '..')
  for (const f of ['health.js', 'selfcheck.js', 'regfix.js', 'index.js']) {
    const src = readFileSync(resolve(root, f), 'utf8')
    // 只查代码行：注释里保留"历史拼错说明"是刻意的，必须允许
    const codeOnly = src.split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
    assert.ok(!codeOnly.includes('DisabledForManifest'), f + ' 的代码里仍有拼错的 DisabledForManifest')
  }
})

test('MANIFEST 禁用：不能判绿，要报错 + 可修复 + 导出（重注册自己的身份）', () => {
  const h = evaluateHealth({
    probe: { ...goodProbe, setting: 'DisabledByManifest' },
    psOk: true, lastDelivery: null,
  })
  assert.equal(h.level, 'error')
  assert.equal(h.code, 'os_disabled_manifest')
  assert.ok(h.title.includes('应用清单'), '要说明系统以"应用清单不允许"拒发')
  assert.ok(h.actions.includes(ACTIONS.REPAIR), '重注册身份是唯一可修的动作')
  assert.ok(h.actions.includes(ACTIONS.EXPORT))
})

test('安装自检 ok + MANIFEST 禁用：仍必须报 error，不能拿 install.ok 当"已验证"', () => {
  const h = evaluateHealth({
    probe: { ...goodProbe, setting: 'DisabledByManifest' },
    psOk: true, lastDelivery: null, install: { ok: true },
  })
  assert.equal(h.level, 'error')
  assert.equal(h.code, 'os_disabled_manifest')
  assert.ok(!h.title.includes('发送脚本没有报错'), '禁用状态下不能再说"已验证"')
})

test('未来新增枚举值（不在已知集合）→ error + repair/export 兜底，绝不判绿', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, setting: 'DisabledBySomethingNew' }, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(h.level, 'error')
  assert.equal(h.code, 'os_disabled_unknown')
  assert.ok(h.title.includes('DisabledBySomethingNew'))
  assert.ok(h.actions.includes(ACTIONS.REPAIR) && h.actions.includes(ACTIONS.EXPORT))
})

test('ok 文案降级：退出码 0 只代表"投递脚本没有报错"，不写"真发成功"', () => {
  const h = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(h.code, 'ok')
  assert.ok(h.title.includes('没有报错'), '实际文案：' + h.title)
  assert.ok(h.title.includes('无法确认'), '要承认 Windows 是否显示不可确认')
  assert.ok(!h.title.includes('真发成功'), '旧的"真发成功"措辞必须消失')
})

test('install.ok 文案同样降级成"投递脚本没有报错（是否显示无法确认）"', () => {
  const h = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null, install: { ok: true } })
  assert.equal(h.code, 'ok')
  assert.ok(h.title.includes('没有报错'), '实际文案：' + h.title)
  assert.ok(!h.title.includes('安装时已验证通过'))
})

test('ToastEnabled=0（PushNotifications 另一个全局开关）也要并入 os_toasts_off', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, toastEnabled: 0 }, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(h.code, 'os_toasts_off')
  assert.equal(h.level, 'error')
  assert.ok(h.actions.includes(ACTIONS.FIX_OS))
  // 字符串 "0"、以及"没设过"的 null 都不能误判
  assert.equal(evaluateHealth({ probe: { ...goodProbe, toastEnabled: '0' }, psOk: true }).code, 'os_toasts_off')
  assert.equal(evaluateHealth({ probe: { ...goodProbe, toastEnabled: null }, psOk: true, lastDelivery: { ok: true } }).code, 'ok')
})

test('探针超时 → warn「自检超时」，不能判成"身份未注册"', () => {
  const h = evaluateHealth({
    probe: { aumid: 'DshNotification', shortcut: null, setting: 'Unknown', protocolOk: false, timedOut: true, error: '探针超时（20s 内未跑完）' },
    psOk: true, lastDelivery: null,
  })
  assert.equal(h.code, 'selfcheck_timeout')
  assert.equal(h.level, 'warn')
  assert.notEqual(h.code, 'no_identity')
  assert.ok(h.title.includes('超时'))
  assert.ok(h.actions.includes(ACTIONS.TEST) || h.actions.includes(ACTIONS.EXPORT))
})

test('缺身份的 no_identity 也要给「导出诊断」出口（修复反复失败时有下一步）', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, shortcut: null }, psOk: true })
  assert.equal(h.code, 'no_identity')
  assert.ok(h.actions.includes(ACTIONS.REPAIR))
  assert.ok(h.actions.includes(ACTIONS.EXPORT), 'no_identity 也要能导出诊断')
})

test('PowerShell 被拦的文案要点出"执行策略被组策略强制/安全软件拦脚本"', () => {
  const h = evaluateHealth({ probe: { ...goodProbe, shortcut: null }, psOk: false })
  assert.equal(h.code, 'powershell_blocked')
  assert.ok(/执行策略|组策略/.test(h.hint), '实际文案：' + h.hint)
  assert.ok(/脚本|拦/.test(h.hint))
})

test('协议目标文件不存在 → warn + 自动修复（旧探针没有该字段时保持原逻辑）', () => {
  const missing = evaluateHealth({
    probe: { ...goodProbe, protocolOk: true, protocolTargetExists: false },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.equal(missing.code, 'protocol_target_missing')
  assert.equal(missing.level, 'warn')
  assert.ok(missing.actions.includes(ACTIONS.REPAIR))
  assert.ok(missing.title.includes('不存在') || missing.title.includes('没反应'))

  // 向后兼容：没有 protocolTargetExists 字段（旧探针）= 按原 protocolOk 逻辑处理
  const legacy = evaluateHealth({ probe: { ...goodProbe, protocolOk: true }, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(legacy.code, 'ok')
  const legacyBad = evaluateHealth({ probe: { ...goodProbe, protocolOk: false }, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(legacyBad.code, 'no_protocol')
})

test('死角 P2-2: 协议指向旧目录 → warn protocol_target_stale；指向当前目录 → ok', () => {
  const stale = evaluateHealth({
    probe: { ...goodProbe, protocolOk: true, protocolTargetExists: true, protocolTargetCurrent: false },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.equal(stale.code, 'protocol_target_stale')
  assert.equal(stale.level, 'warn')
  assert.ok(stale.actions.includes(ACTIONS.REPAIR))
  const current = evaluateHealth({
    probe: { ...goodProbe, protocolOk: true, protocolTargetExists: true, protocolTargetCurrent: true },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.equal(current.code, 'ok', '存在且是当前目录才判绿')
})

test('死角 P3-1: 最近投递超时时健康提示走超时分支（不误报脚本错误）', () => {
  const h = evaluateHealth({
    probe: { ...goodProbe },
    psOk: true,
    lastDelivery: { ok: false, code: null, timeout: true, stderr: '' },
  })
  assert.equal(h.code, 'delivery_failed')
  assert.ok(h.hint.includes('超时'), '提示必须点明超时：' + h.hint)
})

test('dsh:// 目标程序缺失或 wscript 缺失 → warn（US-3 P2）', () => {
  const dshMissing = evaluateHealth({
    probe: { ...goodProbe, protocolOk: true, dshOpenTargetExists: false },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.equal(dshMissing.code, 'dsh_open_target_missing')
  assert.equal(dshMissing.level, 'warn')

  const noWscript = evaluateHealth({
    probe: { ...goodProbe, protocolOk: true, wscriptExists: false },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.equal(noWscript.code, 'wscript_missing')
  assert.equal(noWscript.level, 'warn')

  // 旧探针没有这些字段时不误报
  const legacy = evaluateHealth({ probe: { ...goodProbe, protocolOk: true }, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(legacy.code, 'ok')
})

test('vbsOk=false（wscript 在但 VBScript/WSH 被禁用）与 wscript 缺失同样告警', () => {
  const vbsDisabled = evaluateHealth({
    probe: { ...goodProbe, protocolOk: true, wscriptExists: true, vbsOk: false },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.equal(vbsDisabled.code, 'wscript_missing', '按钮点不动与缺 wscript 同一症状')
  assert.equal(vbsDisabled.level, 'warn')
  const ok = evaluateHealth({
    probe: { ...goodProbe, protocolOk: true, wscriptExists: true, vbsOk: true },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.equal(ok.code, 'ok', '两项都正常时不误报')
})

test('WSH 禁用但已回退到 notify-action-handler.ps1 且目标为当前版 → 不误报 wscript_missing', () => {
  const fallback = evaluateHealth({
    probe: {
      ...goodProbe, protocolOk: true, wscriptExists: false, vbsOk: false,
      protocolCommand: '"C:\\plugins\\dsh-notification\\notify-action-handler.ps1" %1',
      protocolTargetExists: true, protocolTargetCurrent: true,
    },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.notEqual(fallback.code, 'wscript_missing', '已回退到 PowerShell 处理器时按钮不依赖 WSH')
  assert.equal(fallback.code, 'ok')
  assert.equal(fallback.level, 'ok')
})

test('WSH 禁用且未回退成功 → 保持 wscript_missing 告警', () => {
  // 协议仍指向 .vbs：按钮只能靠 wscript/VBScript。
  const stillVbs = evaluateHealth({
    probe: {
      ...goodProbe, protocolOk: true, wscriptExists: false,
      protocolCommand: '"C:\\plugins\\dsh-notification\\notify-action-hidden.vbs" %1',
      protocolTargetExists: true, protocolTargetCurrent: true,
    },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.equal(stillVbs.code, 'wscript_missing')
  // 已指 .ps1 但目标缺失或不是当前版：不能当成回退成功。
  const targetMissing = evaluateHealth({
    probe: {
      ...goodProbe, protocolOk: true, vbsOk: false,
      protocolCommand: '"C:\\plugins\\dsh-notification\\notify-action-handler.ps1" %1',
      protocolTargetExists: false, protocolTargetCurrent: true,
    },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.notEqual(targetMissing.code, 'wscript_missing', '目标缺失由更前面的 protocol_target_missing 分支负责')
  assert.equal(targetMissing.code, 'protocol_target_missing')
  const unknownTarget = evaluateHealth({
    probe: {
      ...goodProbe, protocolOk: true, wscriptExists: false,
      protocolCommand: '"C:\\plugins\\dsh-notification\\notify-action-handler.ps1" %1',
      protocolTargetExists: null, protocolTargetCurrent: null,
    },
    psOk: true, lastDelivery: { ok: true, code: 0 },
  })
  assert.equal(unknownTarget.code, 'wscript_missing', '探针没证实时按原逻辑告警')
})

// ── 2026-11-30 复核 V3/V4：导出"已知/已知且非禁用"判定，供 index.js 复用 ─────
test('V3/V4: isKnownSetting / isKnownGoodSetting 的边界与真实枚举一致', () => {
  for (const s of ['Enabled', 'NoIdentity', 'Unknown', ...DISABLED_SETTINGS]) {
    assert.equal(isKnownSetting(s), true, s + ' 应是已知值')
  }
  assert.equal(isKnownSetting('DisabledByFancyNewPolicy'), false, '未来新增枚举 = 未知')
  assert.equal(isKnownSetting(''), true, '空串按 Unknown 处理（探针没给值）')
  assert.equal(isKnownSetting(null), true, 'null 视为 Unknown → 已知')

  assert.equal(isKnownGoodSetting('Enabled'), true)
  assert.equal(isKnownGoodSetting('Unknown'), true, '刚注册未判定 → 算可用（由证据面决定）')
  assert.equal(isKnownGoodSetting('NoIdentity'), false, 'CreateToastNotifier 返回 null → 不算可用')
  assert.equal(isKnownGoodSetting('DisabledByFancyNewPolicy'), false, '/test 不能在未知枚举时报"已发出"')
  for (const s of DISABLED_SETTINGS) assert.equal(isKnownGoodSetting(s), false, s + ' 不算可用')
})

// ── 顺手项：suppressed 投递失败的 hint 用中文（不把英文 stderr 糊给用户） ──
test('系统明确拒发的投递失败：hint 用中文说明，不透出英文 stderr 原文', () => {
  const h = evaluateHealth({
    probe: { ...goodProbe, setting: 'DisabledByManifest' }, psOk: true,
    lastDelivery: { ok: false, code: 3, suppressed: true, stderr: 'toast suppressed by Windows: Setting=DisabledByManifest' },
  })
  // setting 命中 MANIFEST 时配置面分支先返回 error，这里用 Enabled 验证 delivery_failed 的文案
  const h2 = evaluateHealth({
    probe: goodProbe, psOk: true,
    lastDelivery: { ok: false, code: 3, suppressed: true, stderr: 'toast suppressed by Windows: Setting=DisabledByApplication' },
  })
  assert.equal(h2.code, 'delivery_failed')
  assert.ok(h2.hint.includes('Windows 明确拒绝'), '实际 hint：' + h2.hint)
  // 必须带 stderr 解析出的值（goodProbe 是 Enabled，旧代码写的是 Setting=Enabled）
  assert.ok(h2.hint.includes('Setting=DisabledByApplication'), '要带上 stderr 里的 Setting，实际：' + h2.hint)
  assert.ok(!h2.hint.includes('Setting=Enabled'), '不能拿探针值冒充拒发原因，实际：' + h2.hint)
  assert.ok(!h2.hint.includes('toast suppressed by Windows'), '不能把英文 stderr 原样糊给用户')
  assert.equal(h.code, 'os_disabled_manifest', '配置面更硬的证据优先于投递证据')
})

// ── issue #3：探针 Unknown/缓存 与投递 stderr 不一致时，以 stderr 的 Setting 为准 ──
test('issue3: parseSuppressedSetting 从拒发 stderr 抠值，抠不到为 null', () => {
  assert.equal(parseSuppressedSetting('toast suppressed by Windows: Setting=DisabledForUser'), 'DisabledForUser')
  assert.equal(parseSuppressedSetting('Setting=DisabledByManifest 加噪音'), 'DisabledByManifest')
  assert.equal(parseSuppressedSetting(''), null)
  assert.equal(parseSuppressedSetting(null), null)
  assert.equal(parseSuppressedSetting('boom'), null)
})

test('issue3: 探针 Unknown + stderr=DisabledForUser → os_disabled_user + fix-os/open-settings（不显示 Setting=Unknown）', () => {
  const h = evaluateHealth({
    probe: { ...goodProbe, setting: 'Unknown' }, psOk: true,
    lastDelivery: { ok: false, code: 3, suppressed: true, stderr: 'toast suppressed by Windows: Setting=DisabledForUser' },
  })
  assert.equal(h.code, 'os_disabled_user', '实际：' + JSON.stringify(h))
  assert.equal(h.level, 'error')
  assert.ok(h.actions.includes(ACTIONS.FIX_OS), '要给 fix-os 动作，实际：' + h.actions.join(','))
  assert.ok(h.actions.includes(ACTIONS.OPEN_SETTINGS), '要给 open-settings 动作')
  assert.ok(!h.hint.includes('Unknown') && !h.title.includes('Unknown'), '不能把探针 Unknown 当真因显示')
})

test('issue3: 探针缓存 Enabled + stderr=DisabledForUser → 同样走 os_disabled_user', () => {
  const h = evaluateHealth({
    probe: goodProbe, psOk: true,
    lastDelivery: { ok: false, code: 3, suppressed: true, stderr: 'toast suppressed by Windows: Setting=DisabledForUser' },
  })
  assert.equal(h.code, 'os_disabled_user', '实际：' + JSON.stringify(h))
  assert.ok(h.actions.includes(ACTIONS.FIX_OS))
})

test('issue3: 探针 Unknown + stderr=DisabledForApplication → os_disabled_app + repair', () => {
  const h = evaluateHealth({
    probe: { ...goodProbe, setting: 'Unknown' }, psOk: true,
    lastDelivery: { ok: false, code: 3, suppressed: true, stderrTail: 'toast suppressed by Windows: Setting=DisabledForApplication' },
  })
  assert.equal(h.code, 'os_disabled_app', '实际：' + JSON.stringify(h))
  // issue #5：非 WPN 漂移场景保留 REPAIR 首选，同时给 OPEN_SETTINGS 与 EXPORT 出口
  assert.deepEqual(h.actions, [ACTIONS.REPAIR, ACTIONS.OPEN_SETTINGS, ACTIONS.EXPORT])
})

test('issue3: 诊断报告输出探针时刻/osBuild/投递 AUMID 与拒发 Setting；缺失时写 unknown 不写 not-set', () => {
  const checkedAt = Date.UTC(2026, 11, 15, 18, 48, 58)
  const text = buildDiagnosticReport({
    health: { code: 'os_disabled_user', level: 'error', title: '总开关关了' },
    probe: { ...goodProbe, setting: 'Unknown', osBuild: '26100' },
    psOk: true,
    lastDelivery: { ok: false, code: 3, at: checkedAt, suppressed: true, aumid: 'DshNotification', stderr: 'toast suppressed by Windows: Setting=DisabledForUser', fallback: false },
    pluginVersion: '0.6.1', failStreak: 1, platform: 'win32', nodeVersion: 'v24.0.0', checkedAt,
  })
  assert.ok(text.includes('探针检查时间(checkedAt): ' + new Date(checkedAt).toISOString()), '要输出探针时刻，实际报告见上')
  assert.ok(text.includes('系统Build(osBuild): 26100'), '要输出 osBuild')
  assert.ok(text.includes('投递时AUMID: DshNotification'), '要输出投递时 AUMID')
  assert.ok(text.includes('投递拒发Setting: DisabledForUser'), '要输出 stderr 解析的拒发 Setting')

  const bare = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: { aumid: 'DshNotification' }, psOk: true, lastDelivery: null,
  })
  assert.ok(bare.includes('探针检查时间(checkedAt): unknown'), '没探针时刻写 unknown')
  assert.ok(bare.includes('系统Build(osBuild): unknown'), '没 osBuild 写 unknown')
})

// ── 2026-11-30 P2-9：psOk 一旦 false 不再粘滞（恢复后状态要能自动转绿） ──────
test('psOk=false 超 30s 重探成功 → 同一个 probe 从 powershell_blocked 恢复成 ok', () => {
  const t0 = 5_000_000
  // 30s 内：不重探（继续报告被拦，但这是"刚判定"的正常态）
  assert.equal(shouldReprobePowerShell({ psOk: false, psOkAt: t0, now: t0 + 5_000 }), false)
  // 超过 30s：允许重探；假设重探成功 → psOk=true
  assert.equal(shouldReprobePowerShell({ psOk: false, psOkAt: t0, now: t0 + 31_000 }), true)
  const blocked = evaluateHealth({ probe: goodProbe, psOk: false, lastDelivery: null })
  assert.equal(blocked.code, 'powershell_blocked')
  const recovered = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(recovered.code, 'ok', '重探恢复后 health 不能再报 powershell_blocked')
  assert.equal(recovered.level, 'ok')
  // health 文案本身不变（恢复路径不引入新状态码）
  assert.ok(blocked.title.includes('PowerShell'))
  assert.ok(recovered.title.includes('通知正常'))
})

// ── P1 第二批：evaluateHealth/buildDiagnosticReport 按 locale 取词 ──────────
const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/
test('en 烟测：evaluateHealth 各分支标题/提示不含 CJK 整句（动态参数均为英文测试值）', () => {
  const cases = [
    { probe: goodProbe, psOk: true, lastDelivery: null, enabled: false },
    { probe: { ...goodProbe, shortcut: null }, psOk: false, lastDelivery: null },
    { probe: { ...goodProbe, timedOut: true }, psOk: true, lastDelivery: null },
    { probe: { ...goodProbe, explorerInSession: false }, psOk: true },
    { probe: { ...goodProbe, languageMode: 'ConstrainedLanguage' }, psOk: true },
    { probe: { ...goodProbe, setting: 'DisabledForApplication' }, psOk: true },
    { probe: { ...goodProbe, setting: 'DisabledByGroupPolicy' }, psOk: true },
    { probe: { ...goodProbe, setting: 'DisabledByManifest' }, psOk: true },
    { probe: { ...goodProbe, setting: 'DisabledBySomethingNew' }, psOk: true },
    { probe: { ...goodProbe, setting: 'DisabledForUser' }, psOk: true },
    { probe: { ...goodProbe, globalToastsEnabled: 0 }, psOk: true },
    { probe: { ...goodProbe, appShowBanner: 0 }, psOk: true },
    { probe: { ...goodProbe, setting: 'NoIdentity' }, psOk: true },
    { probe: { ...goodProbe, shortcut: null, setting: 'Unknown', testMode: true }, psOk: true },
    { probe: { ...goodProbe, shortcut: null }, psOk: true },
    { probe: goodProbe, psOk: true, lastDelivery: { ok: false, code: 1, stderr: 'boom' }, failStreak: 3 },
    { probe: goodProbe, psOk: true, lastDelivery: { ok: false, code: null, timeout: true } },
    { probe: goodProbe, psOk: true, lastDelivery: { ok: false, code: 3, suppressed: true } },
    { probe: { ...goodProbe, quns: 6 }, psOk: true, lastDelivery: { ok: true, code: 0 } },
    { probe: { ...goodProbe, quns: 1 }, psOk: true, lastDelivery: { ok: true, code: 0 } },
    { probe: { ...goodProbe, protocolOk: false }, psOk: true, lastDelivery: { ok: true, code: 0 } },
    { probe: { ...goodProbe, protocolTargetExists: false }, psOk: true, lastDelivery: { ok: true, code: 0 } },
    { probe: { ...goodProbe, protocolTargetCurrent: false }, psOk: true, lastDelivery: { ok: true, code: 0 } },
    { probe: { ...goodProbe, dshOpenTargetExists: false }, psOk: true, lastDelivery: { ok: true, code: 0 } },
    { probe: { ...goodProbe, wscriptExists: false }, psOk: true, lastDelivery: { ok: true, code: 0 } },
    { probe: goodProbe, psOk: true, lastDelivery: null, install: { ok: true } },
    { probe: goodProbe, psOk: true, lastDelivery: null },
    { probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 }, failStreak: 2 },
    { probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 } },
    { probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0, fallback: true } },
  ]
  for (const input of cases) {
    const h = evaluateHealth(input, 'en')
    assert.ok(!CJK_RE.test(h.title + '\n' + h.hint), '英文分支不得残留 CJK：[' + h.code + '] ' + h.title + ' / ' + h.hint)
  }
})

test('zh 路径逐字等价抽样 + en 诊断报告无 CJK 且探针错误码按 locale 显示', () => {
  const zhDisabled = evaluateHealth({ probe: goodProbe, psOk: true, enabled: false })
  assert.equal(zhDisabled.title, '通知总开关是关的，现在不会提醒你')
  const zhWhy = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: false, code: 1, stderr: 'boom' }, failStreak: 3 })
  assert.equal(zhWhy.title, '通知发不出去：最近一次发送失败（已连续 3 次）')
  assert.equal(zhWhy.hint, '底层报错：boom')

  const enHealth = evaluateHealth({ probe: { ...goodProbe, setting: 'DisabledByManifest', error: 'probe-timeout' }, psOk: true }, 'en')
  const enReport = buildDiagnosticReport({
    health: enHealth, probe: { ...goodProbe, setting: 'DisabledByManifest', error: 'probe-timeout' },
    psOk: true, lastDelivery: null, pluginVersion: '0.0.0', failStreak: 0, platform: 'win32', nodeVersion: 'v0',
  }, 'en')
  assert.ok(!CJK_RE.test(enReport), '英文诊断报告不得残留 CJK：\n' + enReport)
  assert.ok(enReport.includes('Probe timed out (did not finish within 20s)'), '探针错误码应按 locale 显示')

  const zhReport = buildDiagnosticReport({
    health: { code: 'x', level: 'warn', title: '' }, probe: { ...goodProbe, error: 'probe-timeout' },
    psOk: true, lastDelivery: null,
  })
  assert.ok(zhReport.includes('探针报错: 探针超时（20s 内未跑完）'), 'zh 路径探针错误文案逐字不变')

  const urlEn = buildIssueUrl('x', undefined, 'en')
  assert.ok(decodeURIComponent(urlEn.split('?title=')[1].split('&')[0]).startsWith('[Auto-diagnosis]'), 'issue 标题应按 locale 取词')
})

test('F14: 多句提示分隔符按 locale（zh/zh-Hant/ja 用「；」，en/ru/ko 用「; 」）；无附加提示时不多拼分隔符', () => {
  assert.equal(clauseSeparator('zh'), '；')
  assert.equal(clauseSeparator('zh-Hant'), '；')
  assert.equal(clauseSeparator('ja'), '；')
  assert.equal(clauseSeparator('en'), '; ')
  assert.equal(clauseSeparator('ru'), '; ')
  assert.equal(clauseSeparator('ko'), '; ')
  const cases = [
    ['zh', '；', '; '],
    ['zh-Hant', '；', '; '],
    ['ja', '；', '; '],
    ['en', '; ', '；'],
    ['ru', '; ', '；'],
    ['ko', '; ', '；'],
  ]
  for (const [locale, sep, forbidden] of cases) {
    const baseNever = th(locale, 'host.health.neverVerified.hint')
    const baseRecovered = th(locale, 'host.health.recovered.hint')
    const dnd = th(locale, 'host.health.dndUnknownHint')
    const never = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null, dndUnknown: true }, locale)
    assert.equal(never.code, 'never_verified')
    assert.ok(never.hint.startsWith(baseNever), locale + '：原 never_verified 提示必须保留')
    assert.ok(never.hint.endsWith(dnd), locale + '：dndUnknown 提示必须完整保留')
    assert.ok(never.hint.includes(sep), locale + '：多句拼接必须用本语体分隔符 ' + JSON.stringify(sep) + '，实际：' + never.hint)
    assert.ok(!never.hint.includes(forbidden), locale + '：不得混用另一种分隔符 ' + JSON.stringify(forbidden))
    assert.ok(never.hint.includes(baseNever + sep + dnd), locale + '：拼接形状应为「原提示 + 分隔符 + dnd 提示」')

    const recovered = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 }, failStreak: 2, dndUnknown: true }, locale)
    assert.equal(recovered.code, 'recovered')
    assert.ok(recovered.hint.includes(baseRecovered + sep + dnd), locale + '：recovered 分支同样按语体拼接')
    assert.ok(!recovered.hint.includes(forbidden), locale + '：recovered 不得混用另一种分隔符')

    const noDnd = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: null }, locale)
    assert.equal(noDnd.hint, baseNever, locale + '：无 dndUnknown 时原提示逐字不变、不追加分隔符')
    assert.ok(!noDnd.hint.includes('；') && !noDnd.hint.includes('; '), locale + '：无附加提示不得出现任一拼接分隔符')
  }
})

// ── issue #4：诊断报告补全 + 动态 issue 标题 ─────────────────────────────
test('issue4: 诊断报告补全开关/身份/最近点击/VBScript/协议命令，并脱敏用户目录', () => {
  const at = 1700000000000
  const text = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: {
      ...goodProbe,
      protocolCommand: '"C:\\Users\\alice\\AppData\\Local\\dsh-notification\\notify-action-hidden.vbs" "%1"',
      dshOpenCommand: 'C:\\Users\\alice\\AppData\\Local\\Programs\\DSH\\DeepSeek Harness.exe',
      vbsOk: false,
      wshDisabledReason: 'WSH policy blocked VBScript',
      settingSource: 'registry-live',
    },
    psOk: true, lastDelivery: null,
    settingsSummary: { clickEnabled: true, approvalButtons: false, approveEnabled: false },
    identity: { mode: 'host', source: 'shortcut:C:\\Users\\alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\DSH.lnk', matched: 'exec-path' },
    lastClickAction: { event: 'open-dropped-token', at },
  })
  assert.ok(text.includes('== 插件设置与最近动作 =='), '要有插件设置/最近动作段')
  assert.ok(text.includes('点通知回到 DSH(clickEnabled): on'))
  assert.ok(text.includes('审批按钮(approvalButtons): off'))
  assert.ok(text.includes('批准一次(approveEnabled): off'))
  assert.ok(text.includes('最近点击动作(lastClickAction): open-dropped-token @ ' + new Date(at).toISOString()))
  assert.ok(text.includes('Setting 来源(settingSource): registry-live'), '探针给了 settingSource 要显示')
  assert.ok(text.includes('VBScript: DISABLED'), 'VBScript 行必须永远输出，实际：\n' + text)
  assert.ok(text.includes('WSH policy blocked VBScript'), 'wshDisabledReason 要一并输出')
  assert.ok(text.includes('dshnotify:// 命令(脱敏):'), '要输出协议命令摘要')
  assert.ok(text.includes('dsh:// 命令(脱敏):'), '要输出 dsh:// 命令摘要')
  assert.ok(text.includes('<USERPROFILE>'), '用户目录必须脱敏成 <USERPROFILE>')
  assert.ok(!text.includes('alice'), '绝不能泄露个人用户名，实际：\n' + text)
  assert.ok(text.includes('mode=host') && text.includes('matched=exec-path'), '身份要有 mode/source/matched')
})

test('issue4: 旧探针/旧调用缺新字段时报告不崩：VBScript=unknown、lastClickAction=none、identity 兜底', () => {
  const text = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: { aumid: 'DshNotification' }, psOk: true, lastDelivery: null,
  })
  assert.ok(text.includes('VBScript: unknown'), '非布尔/缺失一律 unknown')
  assert.ok(text.includes('最近点击动作(lastClickAction): none'), '没有动作写 none')
  assert.ok(text.includes('通知身份(identity): mode=unknown source=- matched=none'), '身份缺失要有兜底')
  assert.ok(text.includes('点通知回到 DSH(clickEnabled): unknown'), '开关摘要缺失写 unknown，不能猜 off')
  assert.ok(!text.includes('dshnotify:// 命令'), '探针没给命令时不输出该行')
  assert.ok(!text.includes('Setting 来源'), '探针没给 settingSource 时不输出该行')
})

test('issue4: scrubUserPaths 把本机 USERPROFILE 与任意 C:\\Users\\<name> 都替换成 <USERPROFILE>', () => {
  const profile = process.env.USERPROFILE || ''
  const out = scrubUserPaths('a C:\\Users\\bob\\x.wav b ' + profile + ' c')
  assert.ok(out.includes('<USERPROFILE>'))
  assert.ok(!out.includes('bob'), '任意用户名都要脱敏：' + out)
  if (profile) assert.ok(!out.includes(profile), '本机 USERPROFILE 必须脱敏：' + out)
})

test('issue4: buildIssueUrl 标题随健康级别动态变化，正文顶部带症状引导', () => {
  const okUrl = buildIssueUrl('诊断正文', undefined, 'zh', { level: 'ok' })
  assert.equal(decodeURIComponent(okUrl.split('?title=')[1].split('&')[0]), '[自动诊断] 通知问题反馈', '全绿时用中性反馈标题')
  const okBody = decodeURIComponent(okUrl.split('&body=')[1])
  assert.ok(okBody.startsWith('请勾选/补充实际症状'), '正文顶部要有症状引导，实际：' + okBody.slice(0, 80))
  assert.ok(okBody.includes('诊断正文'), '原诊断摘要必须保留')

  const badUrl = buildIssueUrl('诊断正文', undefined, 'zh', { level: 'error' })
  assert.equal(decodeURIComponent(badUrl.split('?title=')[1].split('&')[0]), '[自动诊断] 通知无法显示', '非 ok 沿用原标题')

  const enUrl = buildIssueUrl('body', undefined, 'en', { level: 'ok' })
  assert.equal(decodeURIComponent(enUrl.split('?title=')[1].split('&')[0]), '[Auto-diagnosis] Notification issue feedback')
  assert.ok(!CJK_RE.test(decodeURIComponent(enUrl.split('&body=')[1])), '英文 issue 正文不得残留 CJK')
})

// ── 0.7.2: webhook signing summary (signed=yes) must never leak the secret ──
test('0.7.2: buildDiagnosticReport shows signed=yes only when webhookEnabled && webhookSigned, never leaks secret', () => {
  const secret = 'TOP_SECRET_SIGNING_KEY_12345'
  const base = {
    health: { code: 'ok', level: 'ok', title: '' },
    probe: { ...goodProbe },
    psOk: true,
    lastDelivery: null,
  }

  // Both flags true → signed=yes appended to the exact existing line shape.
  const signed = buildDiagnosticReport({
    ...base,
    settingsSummary: {
      webhookEnabled: true,
      webhookTemplate: 'dingtalk',
      webhookTrigger: 'always',
      webhookSigned: true,
      // Extra fields that a careless host might pass must never be rendered.
      webhookSecret: secret,
      webhookSecretLength: 987654,
    },
  })
  const signedLines = signed.split('\n').filter((l) => l.startsWith('webhook:'))
  assert.equal(signedLines.length, 1)
  assert.equal(signedLines[0], 'webhook: on (template=dingtalk, trigger=always, signed=yes)')
  assert.ok(!signed.includes(secret), 'report must never include the signing secret')
  assert.ok(!signed.includes('987654'), 'report must never include the secret length')
  const section = signed.split('== 插件设置与最近动作 ==')[1]
  assert.ok(section.includes('webhook: on (template=dingtalk, trigger=always, signed=yes)'))

  // webhookEnabled true but webhookSigned false/missing → exact 0.7.1 format.
  for (const summary of [
    { webhookEnabled: true, webhookTemplate: 'dingtalk', webhookTrigger: 'always' },
    { webhookEnabled: true, webhookTemplate: 'dingtalk', webhookTrigger: 'always', webhookSigned: false },
    { webhookEnabled: true, webhookTemplate: 'dingtalk', webhookTrigger: 'always', webhookSigned: 'yes' },
    { webhookEnabled: true, webhookTemplate: 'dingtalk', webhookTrigger: 'always', webhookSigned: 1 },
  ]) {
    const text = buildDiagnosticReport({ ...base, settingsSummary: summary })
    const lines = text.split('\n').filter((l) => l.startsWith('webhook:'))
    assert.equal(lines.length, 1, JSON.stringify(summary))
    assert.equal(lines[0], 'webhook: on (template=dingtalk, trigger=always)', JSON.stringify(summary))
    assert.ok(!/signed=/.test(text))
  }

  // webhookSigned true but webhookEnabled not true → no webhook line at all.
  for (const summary of [
    { webhookSigned: true, webhookTemplate: 'dingtalk', webhookTrigger: 'away' },
    { webhookEnabled: false, webhookSigned: true, webhookTemplate: 'dingtalk', webhookTrigger: 'away' },
    { webhookEnabled: 'true', webhookSigned: true },
  ]) {
    const text = buildDiagnosticReport({ ...base, settingsSummary: summary })
    assert.ok(!/^webhook:/m.test(text), JSON.stringify(summary))
    assert.ok(!/signed=yes/.test(text))
  }

  // Signed summary appears in every locale and the secret never leaks.
  for (const locale of ['zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko']) {
    const text = buildDiagnosticReport({
      ...base,
      settingsSummary: {
        webhookEnabled: true, webhookTemplate: 'feishu', webhookTrigger: 'away',
        webhookSigned: true, webhookSecret: secret,
      },
    }, locale)
    assert.ok(text.includes('webhook: on (template=feishu, trigger=away, signed=yes)'), 'locale=' + locale)
    assert.ok(!text.includes(secret), 'locale=' + locale + ' leaked secret')
  }
})

// ── 0.8.0 Wave 1：P0 privacy scrubbing, cross-platform health & partitioned report ──
test('0.8.0: scrubUserPaths scrubs Windows/POSIX paths and preserves /Users/Shared, bare /home and system dirs', () => {
  assert.equal(scrubUserPaths('C:\\Users\\Alice\\AppData\\Local\\x'), '<USERPROFILE>\\AppData\\Local\\x')
  assert.equal(scrubUserPaths('"C:\\Users\\Alice)"'), '"<USERPROFILE>)"', 'terminators must stay intact')
  assert.equal(scrubUserPaths('/Users/Alice/Library/Application Support/x'), '<USERPROFILE>/Library/Application Support/x')
  assert.equal(scrubUserPaths('/home/alice/.config/dsh/x'), '<USERPROFILE>/.config/dsh/x')
  assert.equal(scrubUserPaths('see (/Users/Alice/x): done'), 'see (<USERPROFILE>/x): done')
  assert.equal(scrubUserPaths('path=/home/alice:"x"'), 'path=<USERPROFILE>:"x"')

  // Protected paths stay untouched
  assert.equal(scrubUserPaths('/Users/Shared/Dropbox/file'), '/Users/Shared/Dropbox/file')
  assert.equal(scrubUserPaths('"/Users/Shared"'), '"/Users/Shared"')
  assert.equal(scrubUserPaths('bare /home path'), 'bare /home path')
  assert.equal(
    scrubUserPaths('/usr/bin/node /var/log/x /opt/app /etc/hosts /tmp/x'),
    '/usr/bin/node /var/log/x /opt/app /etc/hosts /tmp/x',
  )
  // /Users/shared (lowercase) is a username, not the protected Shared dir
  assert.equal(scrubUserPaths('/Users/shared/x'), '<USERPROFILE>/x')
})

test('0.8.0: scrubDiagnosticText redacts secrets/URL queries/headers while preserving normal URLs', () => {
  assert.equal(scrubDiagnosticText('visit https://example.com/docs?page=2 ok'), 'visit https://example.com/docs?page=2 ok')
  assert.equal(scrubDiagnosticText('post https://hooks.slack.com/services/T000/B000/SECRET_TOKEN failed'), 'post <WEBHOOK_URL> failed')
  assert.equal(
    scrubDiagnosticText('https://host/path?token=abc&foo=bar rest'),
    'https://host/path?<redacted> rest',
  )
  assert.equal(
    scrubDiagnosticText('https://host/path?foo=1&api_key=abc'),
    'https://host/path?<redacted>',
  )
  assert.equal(scrubDiagnosticText('Authorization: Bearer top.secret.value more'), 'Authorization: <redacted> more')
  assert.equal(scrubDiagnosticText('Bearer abc.def'), 'Bearer <redacted>')
  assert.equal(scrubDiagnosticText('Basic dXNlcjpwYXNz'), 'Basic <redacted>')
  assert.equal(scrubDiagnosticText('X-Api-Key: KEY_123 tail'), 'X-Api-Key: <redacted> tail')
  assert.equal(scrubDiagnosticText('webhookSecret=WH123 ok'), 'webhookSecret=<redacted> ok')
  const mixed = scrubDiagnosticText('C:\\Users\\Alice\\x /Users/Alice/y /home/alice/z https://h/p?token=S1')
  assert.equal(mixed, '<USERPROFILE>\\x <USERPROFILE>/y <USERPROFILE>/z https://h/p?<redacted>')
})

test('0.8.0: buildDiagnosticReport scrubs errorTail (Windows/POSIX paths, URL query secret, Bearer, Authorization)', () => {
  const stderr = 'failed at C:\\Users\\Alice\\AppData\\x and /Users/Alice/Library/y and /home/alice/z; '
    + 'see https://hooks.example.com/cb?token=TOPSECRET&x=1 and Authorization: Bearer abc.def.ghi '
    + 'X-Api-Key: KEYVAL webhookSecret=SK123'
  const report = buildDiagnosticReport({
    health: { code: 'delivery_failed', level: 'error', title: 'fail' },
    probe: goodProbe, psOk: true,
    lastDelivery: { ok: false, code: 1, at: 1700000000000, stderr, fallback: false },
    pluginVersion: '0.8.0', failStreak: 3, platform: 'win32', nodeVersion: 'v24.0.0',
  })
  const line = report.split('\n').find((l) => l.startsWith('报错尾巴'))
  assert.ok(line, 'report must contain errorTail line:\n' + report)
  for (const leak of ['Alice', 'alice', 'TOPSECRET', 'abc.def.ghi', 'KEYVAL', 'SK123']) {
    assert.ok(!report.includes(leak), 'report leaked secret/path: ' + leak)
  }
  assert.ok(line.includes('<USERPROFILE>'), 'errorTail must show redacted user path: ' + line)
  assert.ok(line.includes('?<redacted>'), 'errorTail must redact sensitive query string: ' + line)
  assert.ok(line.includes('Authorization: <redacted>'), 'errorTail must redact Authorization header: ' + line)
})

test('0.8.0: evaluateHealth macos-native delivery failure -> error/delivery_failed, TCC DND hint stays ok', () => {
  const failed = evaluateHealth({
    enabled: true, channel: 'macos-native', platform: 'darwin',
    lastDelivery: { ok: false, code: 1, stderr: '/Users/Alice/Library/x failed' }, failStreak: 3,
    macosEnv: { backend: 'terminal-notifier' },
  })
  assert.equal(failed.level, 'error')
  assert.equal(failed.code, 'delivery_failed')
  assert.ok(failed.title.includes('连续 3 次'), 'streak suffix expected: ' + failed.title)
  assert.ok(failed.hint.includes('底层报错'), 'localized why hint expected: ' + failed.hint)
  assert.ok(!failed.hint.includes('Alice'), 'why must be scrubbed: ' + failed.hint)
  assert.ok(failed.hint.includes('<USERPROFILE>'))
  assert.deepEqual(failed.actions, [ACTIONS.TEST, ACTIONS.EXPORT])

  const timeout = evaluateHealth({
    enabled: true, channel: 'macos-native', platform: 'darwin',
    lastDelivery: { ok: false, code: null, timeout: true }, macosEnv: { backend: 'osascript' },
  })
  assert.equal(timeout.code, 'delivery_failed')
  assert.equal(timeout.hint, th('zh', 'host.health.deliveryFailed.hintTimeout'))

  const tcc = evaluateHealth({
    enabled: true, channel: 'macos-native', platform: 'darwin',
    lastDelivery: { ok: true, code: 0 },
    macosEnv: { backend: 'terminal-notifier', dndUnknownReason: 'tcc-denied' },
  }, 'en')
  assert.equal(tcc.level, 'ok', 'fail-open: TCC DND unknown must not block')
  assert.equal(tcc.code, 'macos_ready')
  assert.ok(tcc.hint.includes('terminal-notifier'))
  assert.ok(tcc.hint.includes('tcc-denied'))
  assert.ok(tcc.hint.includes(th('en', 'host.health.macosDndTccHint', { reason: 'tcc-denied' })))

  const unavailable = evaluateHealth({
    enabled: true, channel: 'macos-native', platform: 'darwin',
    macosEnv: { backend: 'unsupported', available: false },
  }, 'en')
  assert.equal(unavailable.level, 'warn')
  assert.equal(unavailable.code, 'macos_unavailable')
  assert.deepEqual(unavailable.actions, [ACTIONS.EXPORT])
  assert.equal(unavailable.title, th('en', 'host.health.macosUnavailable.title'))
})

test('0.8.0: evaluateHealth linux-freedesktop delivery failure / no D-Bus / daemon degraded', () => {
  const failed = evaluateHealth({
    enabled: true, channel: 'linux-freedesktop', platform: 'linux',
    lastDelivery: { ok: false, code: 1, stderr: '/home/alice/a failed' }, failStreak: 3,
    linuxEnv: { backend: 'gdbus', hasSessionBus: true },
  })
  assert.equal(failed.level, 'error')
  assert.equal(failed.code, 'delivery_failed')
  assert.ok(failed.title.includes('连续 3 次'))
  assert.ok(!failed.hint.includes('alice'))
  assert.ok(failed.hint.includes('<USERPROFILE>'))
  assert.deepEqual(failed.actions, [ACTIONS.TEST, ACTIONS.EXPORT])

  const noBus = evaluateHealth({
    enabled: true, channel: 'linux-freedesktop', platform: 'linux', lastDelivery: null,
    linuxEnv: { sessionBus: false, backend: 'none' },
  }, 'en')
  assert.equal(noBus.level, 'error')
  assert.equal(noBus.code, 'linux_no_bus')
  assert.equal(noBus.title, th('en', 'host.health.linuxNoBus.title'))
  assert.equal(noBus.hint, th('en', 'host.health.linuxNoBus.hint'))
  assert.deepEqual(noBus.actions, [ACTIONS.TEST, ACTIONS.EXPORT])
  for (const env of [{ hasSessionBus: false }, { dbusAvailable: false }, { available: false }]) {
    const h = evaluateHealth({ enabled: true, channel: 'linux-freedesktop', platform: 'linux', linuxEnv: env })
    assert.equal(h.code, 'linux_no_bus', JSON.stringify(env))
  }

  const degraded = evaluateHealth({
    enabled: true, channel: 'linux-freedesktop', platform: 'linux', lastDelivery: { ok: true, code: 0 },
    linuxEnv: { backend: 'gdbus', hasSessionBus: true, actionDaemonState: 'degraded' },
  }, 'en')
  assert.equal(degraded.level, 'warn')
  assert.equal(degraded.code, 'linux_daemon_degraded')
  assert.equal(degraded.title, th('en', 'host.health.linuxDaemonDegraded.title'))
  assert.equal(degraded.hint, th('en', 'host.health.linuxDaemonDegraded.hint'))
  assert.deepEqual(degraded.actions, [ACTIONS.TEST, ACTIONS.EXPORT])
  for (const env of [
    { backend: 'gdbus', daemonState: 'degraded' },
    { backend: 'gdbus', actionMonitorDegraded: true },
  ]) {
    const h = evaluateHealth({ enabled: true, channel: 'linux-freedesktop', platform: 'linux', linuxEnv: env })
    assert.equal(h.code, 'linux_daemon_degraded', JSON.stringify(env))
  }

  // clean linux stays ok/linux_ready
  const ready = evaluateHealth({
    enabled: true, channel: 'linux-freedesktop', platform: 'linux',
    lastDelivery: { ok: true, code: 0 }, linuxEnv: { backend: 'gdbus', hasSessionBus: true },
  })
  assert.equal(ready.level, 'ok')
  assert.equal(ready.code, 'linux_ready')
})

test('0.8.0: evaluateHealth web delivery failure -> delivery_failed; clean web remains web_fallback', () => {
  const failed = evaluateHealth({
    enabled: true, channel: 'web', platform: 'darwin',
    lastDelivery: { ok: false, code: 1, stderr: 'boom' }, failStreak: 3,
  }, 'en')
  assert.equal(failed.code, 'delivery_failed')
  assert.ok(failed.level === 'warn' || failed.level === 'error')
  assert.ok(failed.title.includes('3'), 'streak suffix expected')
  assert.deepEqual(failed.actions, [ACTIONS.TEST, ACTIONS.EXPORT])
  const clean = evaluateHealth({ enabled: true, channel: 'web', platform: 'darwin', lastDelivery: { ok: true, code: 0 } })
  assert.equal(clean.level, 'ok')
  assert.equal(clean.code, 'web_fallback')
})

test('0.8.0: Windows settingSource cache/stale adds localized non-blocking hint without changing ok/code', () => {
  const stale = evaluateHealth({
    probe: { ...goodProbe, settingSource: 'cache-stale' }, psOk: true,
    lastDelivery: { ok: true, code: 0 },
  }, 'en')
  assert.equal(stale.level, 'ok')
  assert.equal(stale.code, 'ok')
  assert.equal(stale.hint, th('en', 'host.health.winSettingCacheLagHint'))

  const staleZh = evaluateHealth({
    probe: { ...goodProbe, settingSource: 'stale' }, psOk: true,
    lastDelivery: null, install: { ok: true },
  })
  assert.equal(staleZh.level, 'ok')
  assert.equal(staleZh.code, 'ok')
  assert.equal(staleZh.hint, th('zh', 'host.health.winSettingCacheLagHint'))

  // clean probe keeps exact empty hint
  const clean = evaluateHealth({ probe: goodProbe, psOk: true, lastDelivery: { ok: true, code: 0 } })
  assert.equal(clean.hint, '')
})

test('0.8.0: banner_off contract: appShowBanner===0 -> error/banner_off with ACTIONS.REPAIR', () => {
  const h = evaluateHealth({
    probe: { ...goodProbe, appShowBanner: 0 }, psOk: true,
    lastDelivery: { ok: true, code: 0 },
  })
  assert.equal(h.level, 'error')
  assert.equal(h.code, 'banner_off')
  assert.deepEqual(h.actions, [ACTIONS.REPAIR])
})

test('0.8.0: buildDiagnosticReport partitions Windows/macOS/Linux/Web and never leaks Windows-only fields', () => {
  const common = {
    health: { code: 'ok', level: 'ok', title: '' },
    probe: goodProbe, psOk: true, lastDelivery: null,
    pluginVersion: '0.8.0', failStreak: 0, nodeVersion: 'v24.0.0',
    settingsSummary: { clickEnabled: true, approvalButtons: false, approveEnabled: false },
  }
  const forbid = [/AUMID/i, /VBScript/i, /PowerShell/i, /wscript/i, /appShowBanner/i, /globalToastsEnabled/i, /quns/i, /ShowBanner/i, /protocolRegistered/i, /protocolTarget/i, /wshDisabled/i, /DshNotification/]

  const win = buildDiagnosticReport({ ...common, platform: 'win32', channel: 'winrt' })
  assert.ok(win.includes('AUMID'))
  assert.ok(win.includes('VBScript'))
  assert.ok(win.includes('PowerShell'))
  assert.ok(win.includes('== 系统抑制状态 =='))
  assert.ok(win.includes('系统状态(quns)'))

  const mac = buildDiagnosticReport({
    ...common, platform: 'darwin', channel: 'macos-native',
    macosEnv: {
      available: true, backend: 'terminal-notifier', clickCapability: 'click-url',
      dndUnknownReason: 'tcc-denied', permissionHint: 'Allow Full Disk Access',
      pickerBackend: 'osascript', audioBackend: 'afplay', ttsBackend: 'say',
    },
    audioExtCount: 8, ttsAvailable: true,
  })
  assert.ok(mac.includes(th('zh', 'host.health.report.macosSection')))
  assert.ok(mac.includes('macos-native'))
  assert.ok(mac.includes('terminal-notifier'))
  assert.ok(mac.includes('click-url'))
  assert.ok(mac.includes('tcc-denied'))
  assert.ok(mac.includes('Allow Full Disk Access'))
  assert.ok(mac.includes('osascript') && mac.includes('afplay') && mac.includes('say'))
  for (const re of forbid) assert.ok(!re.test(mac), 'macOS report leaked Windows field: ' + re + '\n' + mac)

  const linux = buildDiagnosticReport({
    ...common, platform: 'linux', channel: 'linux-freedesktop',
    linuxEnv: {
      backend: 'gdbus', hasSessionBus: true, serverName: 'org.freedesktop.Notifications', serverVersion: '1.2',
      capabilities: ['actions', 'body'], daemonState: 'degraded', dndSource: 'portal', dndActive: false,
      pickerBackend: 'zenity', audioBackend: 'paplay', ttsBackend: 'spd-say',
    },
    audioExtCount: 8, ttsAvailable: true,
  })
  assert.ok(linux.includes(th('zh', 'host.health.report.linuxSection')))
  assert.ok(linux.includes('linux-freedesktop'))
  assert.ok(linux.includes('gdbus'))
  assert.ok(linux.includes('org.freedesktop.Notifications'))
  assert.ok(linux.includes('1.2'))
  assert.ok(linux.includes('actions') && linux.includes('body'))
  assert.ok(linux.includes('degraded') && linux.includes('portal'))
  assert.ok(linux.includes('zenity') && linux.includes('paplay') && linux.includes('spd-say'))
  for (const re of forbid) assert.ok(!re.test(linux), 'Linux report leaked Windows field: ' + re + '\n' + linux)

  const web = buildDiagnosticReport({
    ...common, platform: 'darwin', channel: 'web', fallbackReason: 'macos-backend-unavailable',
  })
  assert.ok(web.includes(th('zh', 'host.health.report.webSection')))
  assert.ok(web.includes('web'))
  assert.ok(web.includes('macos-backend-unavailable'))
  for (const re of forbid) assert.ok(!re.test(web), 'Web report leaked Windows field: ' + re + '\n' + web)

  // platform inference without explicit channel
  const inferredLinux = buildDiagnosticReport({ ...common, platform: 'linux', linuxEnv: { backend: 'gdbus' } })
  assert.ok(inferredLinux.includes(th('zh', 'host.health.report.linuxSection')))
  assert.ok(!/AUMID/i.test(inferredLinux) && !/PowerShell/i.test(inferredLinux))
  const inferredMac = buildDiagnosticReport({ ...common, platform: 'darwin', macosEnv: { backend: 'osascript' } })
  assert.ok(inferredMac.includes(th('zh', 'host.health.report.macosSection')))
  assert.ok(!/AUMID/i.test(inferredMac) && !/PowerShell/i.test(inferredMac))
})

test('0.8.0: buildDiagnosticReport webhook summary shows only safe metadata, never leaks URL/secret/headers/template body', () => {
  const SECRET = 'SUPER_SECRET_SIGN_KEY_42'
  const URL = 'https://oapi.dingtalk.com/robot/send?access_token=URLTOKEN999'
  const HEADER_NAME = 'X-Private-Tenant'
  const HEADER_VAL = 'HEADER_VALUE_SHOULD_NOT_LEAK'
  const TPL_BODY = '{"msgtype":"text","text":"TEMPLATE_BODY_SHOULD_NOT_LEAK {{title}}"}'
  const report = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: goodProbe, psOk: true, lastDelivery: null,
    settingsSummary: {
      clickEnabled: true, approvalButtons: false, approveEnabled: false,
      webhookEnabled: true, webhookUrl: URL, webhookSecret: SECRET,
      webhookTemplate: 'dingtalk', webhookTrigger: 'always', webhookSigned: true,
      webhookCustomHeaders: { [HEADER_NAME]: HEADER_VAL },
      webhookCustomHeadersCount: 2,
      webhookCustomTemplate: TPL_BODY,
      webhookCustomTemplateSet: true,
    },
    webhookStats: {
      counters: { sent: 4, failed: 2, timeout: 1, dropped: 3 },
      lastDecision: { kind: 'failed', reason: 'http_500', at: 1700000000000 },
    },
  })
  const lines = report.split('\n').filter((l) => l.startsWith('webhook:'))
  assert.equal(lines.length, 1)
  assert.equal(
    lines[0],
    'webhook: on (template=dingtalk, trigger=always, signed=yes, customHeaders=2, customTemplate=yes, lastDecision=failed(http_500), sent=4, failed=2, timeout=1, dropped=3)',
  )
  for (const leak of [SECRET, URL, 'URLTOKEN999', 'oapi.dingtalk.com', HEADER_NAME, HEADER_VAL, 'TEMPLATE_BODY_SHOULD_NOT_LEAK']) {
    assert.ok(!report.includes(leak), 'report leaked webhook secret metadata: ' + leak)
  }

  // stats-only report still emits safe summary; malicious template/trigger/reason are neutralized
  const statsOnly = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: goodProbe, psOk: true, lastDelivery: null,
    webhookStats: { counters: { sent: 1 }, lastDecision: { kind: 'sent', reason: 'ok' } },
  })
  assert.ok(statsOnly.includes('lastDecision=sent(ok)'))
  assert.ok(statsOnly.includes('sent=1'))

  const evil = buildDiagnosticReport({
    health: { code: 'ok', level: 'ok', title: '' },
    probe: goodProbe, psOk: true, lastDelivery: null,
    settingsSummary: {
      webhookEnabled: true,
      webhookTemplate: 'evil\nwebhook: on (x)',
      webhookTrigger: 'https://evil.example/SECRET',
      webhookSigned: 'yes',
      webhookCustomHeadersCount: 0,
      webhookCustomTemplate: '',
    },
    webhookStats: { lastDecision: { kind: 'bad reason!', reason: 'https://evil.example/SECRET' } },
  })
  const evilLines = evil.split('\n').filter((l) => l.startsWith('webhook:'))
  assert.equal(evilLines.length, 1)
  assert.ok(!evil.includes('SECRET') && !evil.includes('evil.example'))
  assert.ok(evilLines[0].includes('template=generic, trigger=away'), evilLines[0])
  assert.ok(evilLines[0].includes('lastDecision=unknown()'), evilLines[0])
  assert.ok(!evilLines[0].includes('signed='))
})

// ── 0.7.4：脱敏加固（UNC / 带空格 Windows 用户名 / /root / ~ / JSON 引号键 / Cookie / 查询凭据 / 自定义 Webhook URL）──
test('0.7.4: scrubUserPaths covers spaced Windows user, UNC, /root and ~/ while keeping system dirs', () => {
  const spaced = scrubUserPaths('C:\\Users\\John Doe\\AppData\\Local\\Temp')
  assert.equal(spaced, '<USERPROFILE>\\AppData\\Local\\Temp')
  assert.ok(!spaced.includes('John') && !spaced.includes('Doe'), '带空格用户名不得残留：' + spaced)

  const unc = scrubUserPaths('\\\\fileserver\\Users\\Bob\\share\\secret.txt')
  assert.equal(unc, '<USERPROFILE>\\share\\secret.txt')
  assert.ok(!unc.includes('Bob'), 'UNC 用户名不得残留：' + unc)

  const root = scrubUserPaths('/root/alice-root-marker/file')
  assert.ok(!root.includes('/root/') && root.startsWith('<USERPROFILE>/'), '/root 必须脱敏：' + root)
  const tilde = scrubUserPaths('~/alice-tilde-marker/file')
  assert.ok(!tilde.includes('~/') && tilde.startsWith('<USERPROFILE>/'), '~/ 必须脱敏：' + tilde)

  // 0.7.4：不得误杀版本号或系统目录
  assert.equal(scrubUserPaths('version 0.7.4 /usr/bin/env /etc/passwd /usr/rooted/x'), 'version 0.7.4 /usr/bin/env /etc/passwd /usr/rooted/x')
})

test('0.7.4: scrubDiagnosticText parameterized secret groups while preserving ordinary URLs/versions', () => {
  const cases = [
    ['json webhookSecret', '{"webhookSecret":"JSON_SECRET_77"}', ['JSON_SECRET_77']],
    ['json webhookUrl + customHeaders', '{"webhookUrl":"https://alerts.example.test/hook/JSON_URL_77","customHeaders":{"X-Tenant":"HEADER_77"}}', ['JSON_URL_77', 'HEADER_77']],
    ['webhookUrl= assignment', 'webhookUrl=https://alerts.example.test/hook/ASSIGN_77 tail', ['ASSIGN_77']],
    ['webhookUrl: colon', 'webhookUrl: https://alerts.example.test/hook/COLON_77 tail', ['COLON_77']],
    ['query access_key', 'https://api.example.test/v1?access_key=QACCESS_77&x=1', ['QACCESS_77']],
    ['query client_secret', 'https://api.example.test/v1?client_secret=QCLIENT_77', ['QCLIENT_77']],
    ['query x-api-key', 'https://api.example.test/v1?x-api-key=QXAPI_77', ['QXAPI_77']],
    ['Cookie header', 'Cookie: session=COOKIE_77', ['COOKIE_77']],
    ['Cookie header multiline', 'Cookie: session=COOKIE_ML_77\nnext line', ['COOKIE_ML_77']],
    ['Set-Cookie header', 'Set-Cookie: sid=SETCOOKIE_77', ['SETCOOKIE_77']],
    ['ntfy.sh webhook URL', 'see https://ntfy.sh/NTFY_77 done', ['NTFY_77']],
    ['opaque long-path webhook URL', 'https://alerts.example.test/abcdefghijklmnop9876543210xyz end', ['abcdefghijklmnop9876543210xyz']],
    ['embedded-credentials URL', 'https://user:PASS_77@example.test/path', ['PASS_77']],
    ['Authorization header', 'Authorization: Bearer AUTH_77', ['AUTH_77']],
    ['X-Api-Key header', 'X-Api-Key: XKEY_77 tail', ['XKEY_77']],
    ['webhookSecret assignment', 'webhookSecret=SECRET_77 ok', ['SECRET_77']],
  ]
  for (const [name, input, leaks] of cases) {
    const out = scrubDiagnosticText(input)
    for (const leak of leaks) assert.ok(!out.includes(leak), name + ' leaked ' + leak + ' -> ' + out)
  }
  for (const keep of ['version 0.7.4', '/usr/bin/env', '/etc/passwd', 'https://example.com/docs?page=2']) {
    assert.ok(scrubDiagnosticText(keep).includes(keep), '过度脱敏：' + keep)
  }
})

test('0.7.4: buildDiagnosticReport lastDelivery.at invalid values never throw RangeError', () => {
  const base = {
    health: { code: 'delivery_failed', level: 'error', title: 'fail' },
    probe: goodProbe, psOk: true, pluginVersion: '0.7.4', failStreak: 1,
    platform: 'win32', nodeVersion: 'v24.15.0', checkedAt: Date.UTC(2026, 11, 27),
  }
  const inputs = [NaN, Infinity, -Infinity, 1e20, 'not-a-date', new Date(NaN), Symbol('bad'), {}]
  for (const at of inputs) {
    let text = ''
    assert.doesNotThrow(() => {
      text = buildDiagnosticReport({ ...base, lastDelivery: { ok: false, code: 1, at, stderr: 'boom' } })
    }, 'at=' + (typeof at === 'symbol' ? 'symbol' : String(at)))
    const line = text.split('\n').find((l) => l.startsWith(th('zh', 'host.health.report.time') + ':'))
    assert.ok(line, '时间行必须存在')
    assert.ok(line.length <= 80, '非法日期必须安全截断/降级：' + line)
    assert.ok(!/RangeError/i.test(text), '绝不抛 RangeError：' + line)
  }
  const validAt = 1700000000000
  const valid = buildDiagnosticReport({ ...base, lastDelivery: { ok: true, code: 0, at: validAt } })
  assert.ok(valid.includes(new Date(validAt).toISOString()), '合法时间仍按 ISO 输出')
})

test('0.7.4: buildDiagnosticReport exposes health.hint/actions, probe fields and safe config/suppression summary', () => {
  const text = buildDiagnosticReport({
    health: { code: 'delivery_failed', level: 'error', title: '发送失败', hint: '提示：请检查 C:\\Users\\Alice\\x', actions: ['test', 'export', 'evil-action'] },
    probe: { ...goodProbe, psVersion: '7.4.6', languageMode: 'ConstrainedLanguage', shortcutConflict: true, explorerInSession: true },
    psOk: true, lastDelivery: { ok: false, code: 1, at: 1700000000000, stderr: 'boom' },
    pluginVersion: '0.7.4', failStreak: 2, platform: 'win32', nodeVersion: 'v24.15.0',
    settingsSummary: {
      clickEnabled: false, approvalButtons: true, approveEnabled: false,
      enabled: true, typesMode: 'custom', types: ['error', 'success', 'bogus'],
      alwaysNotify: true, minDurationSec: 45,
      quietNow: true, quietStart: '22:00', quietEnd: '07:30', snoozeActive: false,
      respectSystemDnd: true, mutedSessionsCount: 3,
      lastSuppressed: [{ reason: 'muted-session', count: 2 }, { reason: 'type-filtered', count: 1 }, { reason: 'bad reason!', count: 9 }],
      sessionId: 'sess-marker-123', token: 'TOKEN_MARKER_123',
      webhookUrl: 'https://hooks.example.test/services/LEAK_URL_123', webhookSecret: 'LEAK_SECRET_123',
    },
  })
  assert.ok(text.includes('health.hint: 提示：请检查 <USERPROFILE>\\x'), 'hint 必须脱敏输出')
  assert.ok(text.includes('health.actions: test,export'), 'action 只允许白名单')
  assert.ok(!text.includes('evil-action'), '非法 action 不得输出')
  assert.ok(text.includes('probe.psVersion: 7.4.6'))
  assert.ok(text.includes('probe.languageMode: ConstrainedLanguage'))
  assert.ok(text.includes('probe.shortcutConflict: yes'))
  assert.ok(text.includes('probe.explorerInSession: yes'))
  assert.ok(text.includes('enabled: on'))
  assert.ok(text.includes('typesMode: custom'))
  assert.ok(text.includes('types: error,success'))
  assert.ok(text.includes('alwaysNotify: on'))
  assert.ok(text.includes('minDurationSec: 45'))
  assert.ok(text.includes('quietNow: on'))
  assert.ok(text.includes('quietStart: 22:00'))
  assert.ok(text.includes('quietEnd: 07:30'))
  assert.ok(text.includes('snoozeActive: off'))
  assert.ok(text.includes('respectSystemDnd: on'))
  assert.ok(text.includes('mutedSessionsCount: 3'))
  assert.ok(text.includes('lastSuppressed: muted-session=2, type-filtered=1'))
  for (const leak of ['sess-marker-123', 'TOKEN_MARKER_123', 'LEAK_URL_123', 'LEAK_SECRET_123', 'bad reason']) {
    assert.ok(!text.includes(leak), '安全字段不得泄漏：' + leak)
  }
})

test('0.7.4: buildDiagnosticReport sensitiveValues exact erasure preserves ordinary versions and system dirs', () => {
  const text = buildDiagnosticReport({
    health: { code: 'delivery_failed', level: 'error', title: 'fail' },
    probe: goodProbe, psOk: true,
    lastDelivery: {
      ok: false, code: 3, at: 1700000000000, suppressed: true,
      stderr: 'THUMBPRINT_OPAQUE_98765 at /usr/bin/env version 0.7.4 and 1.2.3',
      // 系统目录对照样本（下方 /etc/passwd 也要保留）
      error: '/etc/passwd',
    },
    pluginVersion: '0.7.4', failStreak: 1, platform: 'win32', nodeVersion: 'v24.15.0',
    sensitiveValues: ['THUMBPRINT_OPAQUE_98765', '0.7.4', '1.2.3', '/usr/bin/env', '/etc/passwd'],
  })
  assert.ok(!text.includes('THUMBPRINT_OPAQUE_98765'), '已知敏感值必须精确擦除')
  assert.ok(text.includes('<redacted>'), '擦除占位符必须出现')
  assert.ok(text.includes('0.7.4'), '普通版本号不得误删')
  assert.ok(text.includes('1.2.3'), '普通版本号不得误删')
  assert.ok(text.includes('/usr/bin/env'), '系统目录不得误删')
  assert.ok(text.includes('/etc/passwd'), '系统目录不得误删')

  const hint = buildDiagnosticReport({
    health: { code: 'x', level: 'warn', title: '', hint: 'value SECRETVAL_555 appears' },
    probe: goodProbe, psOk: true, lastDelivery: null, sensitiveValues: ['SECRETVAL_555'],
  })
  assert.ok(!hint.includes('SECRETVAL_555') && hint.includes('health.hint: value <redacted> appears'))
})

test('0.7.4: /export through hostReportOptions exposes safe config/suppression/probe fields', async () => {
  const r = await call('/api/dsh-notify/export', 'POST')
  assert.equal(r.status, 200)
  const j = JSON.parse(r.body)
  assert.equal(j.ok, true)
  const text = String(j.text || '')
  assert.match(text, /^health\.hint:/m)
  assert.match(text, /^health\.actions:/m)
  if (process.platform === 'win32') {
    assert.match(text, /^probe\.psVersion:/m)
    assert.match(text, /^probe\.languageMode:/m)
    assert.match(text, /^probe\.shortcutConflict:/m)
    assert.match(text, /^probe\.explorerInSession:/m)
  }
  assert.match(text, /^enabled: (on|off|unknown)$/m)
  assert.match(text, /^typesMode: (all|custom|unknown)$/m)
  assert.match(text, /^types: /m)
  assert.match(text, /^alwaysNotify: (on|off|unknown)$/m)
  assert.match(text, /^minDurationSec: /m)
  assert.match(text, /^quietNow: (on|off|unknown)$/m)
  assert.match(text, /^quietStart: /m)
  assert.match(text, /^quietEnd: /m)
  assert.match(text, /^snoozeActive: (on|off|unknown)$/m)
  assert.match(text, /^respectSystemDnd: (on|off|unknown)$/m)
  assert.match(text, /^mutedSessionsCount: \d+$/m)
  assert.match(text, /^lastSuppressed: /m)
})
