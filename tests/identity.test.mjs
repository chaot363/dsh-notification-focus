// origin: lead/deepseek-v4.1-flash | 2026-11-29T23:2x | 身份自适应单测：路径归一、候选选择、探针解析
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const here = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const mod = await import(pathToFileURL(resolve(here, '..', 'identity.js')).href)

const EXEC = 'D:\\Apps\\DeepSeek Harness\\DeepSeek Harness.exe'
const HOST = 'electron.app.DeepSeek Harness'

function shortcut(over = {}) {
  return Object.assign({
    name: 'DeepSeek Harness.lnk',
    path: 'C:\\Users\\u\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\DeepSeek Harness.lnk',
    scope: 'startmenu',
    target: EXEC,
    aumid: HOST,
  }, over)
}

test('normalizePath: 引号/大小写/斜杠/\\\\?\\ 前缀/尾斜杠都能归一', () => {
  const n = mod.normalizePath
  assert.equal(n('"D:\\A\\b.exe"'), 'd:\\a\\b.exe')
  assert.equal(n("'D:\\A\\B.EXE'"), 'd:\\a\\b.exe')
  assert.equal(n('D:/A/B.exe'), 'd:\\a\\b.exe')
  assert.equal(n('\\\\?\\D:\\A\\B.exe'), 'd:\\a\\b.exe')
  assert.equal(n('D:\\A\\B.exe\\'), 'd:\\a\\b.exe')
  assert.equal(n(''), '')
  assert.equal(n(null), '')
})

test('normalizePath: UNC 路径不被破坏', () => {
  assert.equal(mod.normalizePath('\\\\srv\\share\\a.exe'), '\\\\srv\\share\\a.exe')
})

test('sameAppTarget: 精确匹配才认，别把别人的身份认成自己的', () => {
  const s = mod.sameAppTarget
  assert.equal(s(EXEC, EXEC), true)
  assert.equal(s(EXEC.toLowerCase(), EXEC), true)
  assert.equal(s('"' + EXEC + '"', EXEC), true)
  // 同目录但不同程序：不算
  assert.equal(s('D:\\Apps\\DeepSeek Harness\\Update.exe', EXEC), false)
  // 前缀相同但不同文件：不算
  assert.equal(s(EXEC + '.bak', EXEC), false)
  assert.equal(s('', EXEC), false)
  assert.equal(s(EXEC, ''), false)
})

test('pickIdentity: 自己已注册过时优先用它（老用户升级行为不变）', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [shortcut()],
    probes: [{ id: HOST, setting: 'Enabled' }, { id: 'DshNotification', setting: 'Enabled' }],
  })
  assert.equal(r.mode, 'own')
  assert.equal(r.aumid, 'DshNotification')
  assert.equal(r.zeroWrites, false)
})

test('pickIdentity: 自己没有 → 用指向当前程序的宿主身份（零写入）', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [shortcut()],
    probes: [{ id: HOST, setting: 'Enabled' }, { id: 'DshNotification', setting: null }],
  })
  assert.equal(r.mode, 'host')
  assert.equal(r.aumid, HOST)
  assert.equal(r.zeroWrites, true)
  assert.equal(r.matched, 'exec-path')
})

test('pickIdentity: 宿主身份即使被系统禁用也认它（那是"开关问题"，不是"没有身份"）', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [shortcut()],
    probes: [{ id: HOST, setting: 'DisabledForApplication' }, { id: 'DshNotification', setting: null }],
  })
  assert.equal(r.mode, 'host')
  assert.equal(r.aumid, HOST)
})

test('pickIdentity: Setting 为空或 NoIdentity 一律不算可用', () => {
  for (const bad of ['', 'NoIdentity', null, undefined]) {
    const r = mod.pickIdentity({
      execPath: EXEC,
      shortcuts: [shortcut()],
      probes: [{ id: HOST, setting: bad }, { id: 'DshNotification', setting: bad }],
    })
    assert.equal(r.mode, 'none', 'setting=' + JSON.stringify(bad) + ' 不应被采用')
  }
})

test('pickIdentity: 指向别的程序的快捷方式不能当宿主身份', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [shortcut({ target: 'C:\\Other\\Other.exe' })],
    probes: [{ id: HOST, setting: 'Enabled' }],
  })
  // 精确匹配失败后走"已知线索"（HOST 本身在线索里），所以仍然是 host，但 matched 必须是 hint
  assert.equal(r.mode, 'host')
  assert.equal(r.matched, 'hint')
})

test('pickIdentity: 多个快捷方式都指向当前程序时优先开始菜单', () => {
  // 用不在 HOST_AUMID_HINTS 里的身份，确保这里测的是 scopeRank 本身
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [
      shortcut({ scope: 'desktop', aumid: 'dsh-desktop-a', name: 'Desktop.lnk' }),
      shortcut({ scope: 'startmenu', aumid: 'dsh-desktop-z', name: 'Start.lnk' }),
    ],
    probes: [
      { id: 'dsh-desktop-a', setting: 'Enabled', registered: true },
      { id: 'dsh-desktop-z', setting: 'Enabled', registered: true },
    ],
  })
  assert.equal(r.mode, 'host')
  assert.equal(r.aumid, 'dsh-desktop-z')
})

test('Issue #3：多个快捷方式指向同一 DSH exe 时永远选 electron.app.DeepSeek Harness，而不是僵尸 com.deepseek.dsh', () => {
  const host = shortcut({ aumid: HOST, name: 'DeepSeek Harness.lnk' })
  const legacy = shortcut({
    aumid: 'com.deepseek.dsh',
    name: 'DSH.lnk',
    path: 'C:\\Users\\u\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\DSH.lnk',
  })
  const probes = [
    { id: 'com.deepseek.dsh', setting: 'Enabled', registered: true },
    { id: HOST, setting: 'Enabled', registered: true },
  ]
  for (const order of [[legacy, host], [host, legacy]]) {
    const r = mod.pickIdentity({ execPath: EXEC, shortcuts: order, probes })
    assert.equal(r.mode, 'host')
    assert.equal(r.aumid, HOST, '枚举顺序 ' + order.map((s) => s.aumid).join(',') + ' 不能影响结果')
  }
})

test('确定性排序：实际注册（registered=true）优先于未注册/未知', () => {
  const host = shortcut({ aumid: HOST })
  const legacy = shortcut({ aumid: 'com.deepseek.dsh', path: 'C:\\Users\\u\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\DSH.lnk' })
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [host, legacy],
    probes: [
      { id: HOST, setting: 'Enabled', registered: null },
      { id: 'com.deepseek.dsh', setting: 'Enabled', registered: true },
    ],
  })
  assert.equal(r.aumid, 'com.deepseek.dsh', 'Get-StartApps 确认注册的身份优先（registered 是第一优先级）')
})

test('确定性排序：快捷方式 setting 为空串时不遮蔽探针的真实 setting', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [
      shortcut({ path: 'C:\\Start\\z.lnk', setting: '' }),
      shortcut({ path: 'C:\\Start\\a.lnk', setting: 'DisabledForUser' }),
    ],
    probes: [{ id: HOST, setting: 'Enabled', registered: true }],
  })
  // z 的空串回落到探针 Enabled（优先级最高），而不是被当成"非 Enabled"
  assert.equal(r.source, 'shortcut:C:\\Start\\z.lnk')
})

test('确定性排序：同一 AUMID 的重复快捷方式里 Setting=Enabled 优先', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [
      shortcut({ path: 'C:\\Start\\z.lnk', setting: 'Unknown' }),
      shortcut({ path: 'C:\\Start\\a.lnk', setting: 'Enabled' }),
    ],
    probes: [{ id: HOST, setting: 'Unknown', registered: true }],
  })
  assert.equal(r.mode, 'host')
  assert.equal(r.source, 'shortcut:C:\\Start\\a.lnk')
})

test('pickIdentity: 快捷方式里 AUMID 为空时跳过（不能拿空串去发通知）', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [shortcut({ aumid: '' })],
    probes: [{ id: '', setting: '' }],
  })
  assert.equal(r.mode, 'none')
})

test('pickIdentity: 完全没有可用身份 → none', () => {
  const r = mod.pickIdentity({ execPath: EXEC, shortcuts: [], probes: [] })
  assert.equal(r.mode, 'none')
  assert.equal(r.aumid, null)
})

test('describeIdentity: host 模式必须明确说"没有改动系统设置"', () => {
  const text = mod.describeIdentity({ mode: 'host' })
  assert.match(text, /没有注册新的通知身份/)
  assert.match(mod.describeIdentity({ mode: 'own' }), /注册/)
  assert.match(mod.describeIdentity({ mode: 'none' }), /没有找到/)
})

test('parseResolveOutput: 容忍 PowerShell 在 JSON 前后打日志', () => {
  const body = JSON.stringify({ matched: [], probes: [], totals: { files: 3 } })
  assert.deepEqual(mod.parseResolveOutput(body), JSON.parse(body))
  assert.deepEqual(mod.parseResolveOutput('WARNING: x\r\n' + body + '\r\n'), JSON.parse(body))
  assert.deepEqual(mod.parseResolveOutput(body + ' trailing junk'), JSON.parse(body))
})

test('parseResolveOutput: 没有 JSON / 坏 JSON 返回 null，不抛', () => {
  assert.equal(mod.parseResolveOutput(''), null)
  assert.equal(mod.parseResolveOutput('not json at all'), null)
  assert.equal(mod.parseResolveOutput('{ broken'), null)
  assert.equal(mod.parseResolveOutput(null), null)
})

test('buildIdentityInput: 适配探针的 matched 字段，并兼容旧 shortcuts 字段', () => {
  const a = mod.buildIdentityInput({ matched: [shortcut()], probes: [{ id: HOST, setting: 'Enabled' }] }, { execPath: EXEC })
  assert.equal(a.shortcuts.length, 1)
  assert.equal(a.execPath, EXEC)
  const b = mod.buildIdentityInput({ shortcuts: [shortcut()] })
  assert.equal(b.shortcuts.length, 1)
  const c = mod.buildIdentityInput(null)
  assert.deepEqual(c.shortcuts, [])
  assert.deepEqual(c.probes, [])
})

// ── 独立审查（2026-11-29）抓到的两个真实风险 ────────────────────────────────
// 1) Setting=Enabled 不能证明身份存在：实测一个没有任何快捷方式的 "DshAutoTest" 仍返回 Enabled
//    （Windows 留有陈旧记录）。必须用 Get-StartApps 的 registered 交叉验证。
// 2) 同用户可以往开始菜单放一个 target 指向 DSH、AUMID 借用别人（如 Explorer）的快捷方式，
//    朴素"精确匹配"会以别人的身份弹通知 → 必须做 AUMID 形状白名单。

test('僵尸身份：Setting=Enabled 但没注册（registered=false）不能被当成自己的身份', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [],
    probes: [{ id: 'DshNotification', setting: 'Enabled', registered: false }],
  })
  assert.equal(r.mode, 'none')
})

test('僵尸线索：registered=false 的已知 AUMID 不能被采用', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [],
    probes: [
      { id: HOST, setting: 'Enabled', registered: false },
      { id: 'com.deepseek.dsh', setting: 'Enabled', registered: false },
    ],
  })
  assert.equal(r.mode, 'none')
})

test('registered=true 的正常身份可用', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [shortcut()],
    probes: [{ id: HOST, setting: 'Enabled', registered: true }],
  })
  assert.equal(r.mode, 'host')
  assert.equal(r.aumid, HOST)
})

test('AUMID 形状白名单：指向 DSH 的快捷方式借用 Explorer 身份时不能被采用', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [shortcut({ aumid: 'Microsoft.Windows.Explorer', name: 'AAA.lnk' })],
    probes: [{ id: 'Microsoft.Windows.Explorer', setting: 'Enabled', registered: true }],
  })
  assert.equal(r.mode, 'none', '不能以别人的身份发通知')
})

test('AUMID 形状白名单：不相关的名字也不能被采用', () => {
  const r = mod.pickIdentity({
    execPath: EXEC,
    shortcuts: [shortcut({ aumid: 'com.example.other' })],
    probes: [{ id: 'com.example.other', setting: 'Enabled', registered: true }],
  })
  assert.equal(r.mode, 'none')
})

test('isPlausibleHostAumid: 只接受看起来是 DSH 自己的身份', () => {
  assert.equal(mod.isPlausibleHostAumid('electron.app.DeepSeek Harness'), true)
  assert.equal(mod.isPlausibleHostAumid('com.deepseek.dsh'), true)
  assert.equal(mod.isPlausibleHostAumid('dsh-desktop'), true)
  assert.equal(mod.isPlausibleHostAumid('Microsoft.Windows.Explorer'), false)
  assert.equal(mod.isPlausibleHostAumid(''), false)
  assert.equal(mod.isPlausibleHostAumid(null), false)
})

