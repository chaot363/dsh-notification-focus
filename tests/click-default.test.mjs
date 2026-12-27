// origin: opencode/subq-savant-1.4-free | 2026-12-23T00:00:00+08:00 | issue #4：clickEnabled 默认开启（向后兼容 + env=0）与 client 默认值回归
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import './_test-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { DEFAULT_STATE, createStateStore, mergeDefaults, validateState } from '../state-store.js'

const here = dirname(fileURLToPath(import.meta.url))
const mod = await import(pathToFileURL(resolve(here, '..', 'index.js')).href)

test('DEFAULT_STATE.clickEnabled 默认 true；显式 false 保留；非布尔丢弃回默认', () => {
  assert.equal(DEFAULT_STATE.clickEnabled, true, '新用户默认开启点通知回 DSH')
  assert.equal(mergeDefaults({}).clickEnabled, true, '缺字段 → 新默认开启')
  assert.equal(mergeDefaults({ clickEnabled: false }).clickEnabled, false, '用户显式保存的 false 必须尊重')
  assert.equal(mergeDefaults({ clickEnabled: true }).clickEnabled, true)
  assert.equal('clickEnabled' in validateState({ clickEnabled: 'no' }), false, '非布尔值不进入白名单')
  assert.equal(mergeDefaults({ clickEnabled: 'no' }).clickEnabled, true, '坏值回默认开启（fail-open）')
})

test('加载已有 settings.json：显式 false 保持 false，缺字段按默认 true', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dshnotify-click-store-'))
  try {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ clickEnabled: false }), 'utf8')
    const store = createStateStore({ filePath: file })
    assert.equal((await store.load()).clickEnabled, false, '旧配置显式关闭必须保持关闭')
    writeFileSync(file, JSON.stringify({ enabled: false }), 'utf8')
    assert.equal((await store.load()).clickEnabled, true, '缺字段 = 新默认开启')
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})

test('index：进程内 CLICK_ENABLED 与 env 公式一致（默认未设置 = 开启）', () => {
  assert.equal(mod.__test.CLICK_ENABLED, process.env.DSH_NOTIFICATION_CLICK !== '0')
})

function runClickEnv(value) {
  const stateDir = mkdtempSync(join(tmpdir(), 'dshnotify-click-env-'))
  try {
    const code = "import('" + pathToFileURL(resolve(here, '..', 'index.js')).href + "').then((m) => { process.stdout.write(String(m.__test.CLICK_ENABLED)) })"
    const env = { ...process.env, DSH_NOTIFICATION_NO_TOAST: '1', DSH_NOTIFICATION_STATE_DIR: stateDir }
    if (value === undefined) delete env.DSH_NOTIFICATION_CLICK
    else env.DSH_NOTIFICATION_CLICK = value
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8', timeout: 60000 })
    assert.equal(r.status, 0, '子进程失败：' + String(r.stderr || '').slice(0, 500))
    return String(r.stdout).trim()
  } finally {
    try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

test('DSH_NOTIFICATION_CLICK：未设置/1 开启，0 显式关闭（回归）', () => {
  assert.equal(runClickEnv(undefined), 'true', '未设置 = 默认开启')
  assert.equal(runClickEnv('1'), 'true')
  assert.equal(runClickEnv('0'), 'false', 'env=0 必须能显式关闭（测试/排障）')
})

test('client：初始 state clickEnabled=true，GET /config 用 !== false 兼容老服务端', () => {
  const src = readFileSync(resolve(here, '..', 'client.js'), 'utf8')
  assert.ok(src.includes('alwaysNotify: false, clickEnabled: true, pauseButtons: false'), '初始 useState 必须默认开启')
  assert.ok(src.includes('clickEnabled: d.clickEnabled !== false'), '老服务端缺字段时按开启处理')
  assert.ok(!src.includes('clickEnabled: d.clickEnabled === true'), '旧的 === true 覆盖必须消失')
})

test('index：动作通道记录脱敏的 lastClickAction，并在 dispose 清空', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8') + '\n' + readFileSync(resolve(here, '..', 'approval-flow.js'), 'utf8')
  for (const event of ['open-queued', 'open-ignored-off', 'open-dropped-token', 'reject-delivered', 'approve-delivered', 'action-dropped']) {
    assert.ok(src.includes("recordClickAction('" + event + "')"), '缺少事件记录：' + event)
  }
  assert.ok(/function recordClickAction[\s\S]{0,300}lastClickAction = \{ event: [^}]*at: Date\.now\(\) \}/.test(src),
    'lastClickAction 只能记 {event, at}（不存 sessionId/令牌/命令）')
  assert.ok(src.includes('lastClickAction = null'), 'dispose 必须清空 lastClickAction')
})
