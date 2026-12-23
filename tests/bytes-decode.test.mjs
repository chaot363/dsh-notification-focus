// origin: p2-host-fix/deepseek-v4.1-flash | 2026-11-30T17:32:00+08:00 | P2-8 探针/toast 共用的 GBK 兜底解码
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodeBytes } from '../bytes-decode.js'

test('decodeBytes: 真实 GBK 字节解成中文（PowerShell 5.1 中文报错的真实形态）', () => {
  // “中文”的 GBK 编码是 D6 D0 CE C4。这组字节按 UTF-8 解会得到替换符 U+FFFD，
  // 正是旧 runPsFile 直接把 stderr 当 UTF-8 解时设置页里显示的那串乱码。
  // 显式传 936：无参数时优先系统 ACP，非中文 Windows 上同一组字节会按本地代码页解。
  const gbk = Buffer.from([0xD6, 0xD0, 0xCE, 0xC4])
  assert.equal(gbk.toString('utf8').includes('\uFFFD'), true, '前提：这组字节按 UTF-8 解会坏')
  assert.equal(decodeBytes(gbk, 936), '中文')
})

test('decodeBytes: 合法 UTF-8 中文与 ASCII 原样返回（行为不变）', () => {
  assert.equal(decodeBytes(Buffer.from('中文报错', 'utf8')), '中文报错')
  assert.equal(decodeBytes(Buffer.from('Access is denied.', 'utf8')), 'Access is denied.')
})

test('decodeBytes: ASCII + GBK 混排整段走 GBK（错误尾巴里常见）', () => {
  const mixed = Buffer.concat([Buffer.from('err: '), Buffer.from([0xD6, 0xD0, 0xCE, 0xC4])])
  assert.equal(decodeBytes(mixed, 936), 'err: 中文')
})

test('decodeBytes: 空/怪输入不抛错（fail-open，绝不把解码变成新故障）', () => {
  assert.equal(decodeBytes(Buffer.alloc(0)), '')
  assert.equal(decodeBytes(null), '')
  assert.equal(decodeBytes(undefined), '')
  assert.equal(decodeBytes('已经是字符串'), '已经是字符串')
  assert.equal(typeof decodeBytes(Buffer.from([0xFF, 0xFE, 0x00])), 'string')
})

test('decodeBytes: 非 GBK 代码页按传入代码页解码（US-3 P2）', () => {
  // CP932 日语「日本語」= 93 FA 96 7B 8C EA
  assert.equal(decodeBytes(Buffer.from([0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]), 932), '日本語')
  // CP1251 俄语「Привет」= CF F0 E8 E2 E5 F2
  assert.equal(decodeBytes(Buffer.from([0xCF, 0xF0, 0xE8, 0xE2, 0xE5, 0xF2]), 1251), 'Привет')
  // CP1252 「café」= 63 61 66 E9
  assert.equal(decodeBytes(Buffer.from([0x63, 0x61, 0x66, 0xE9]), 1252), 'café')
})

test('decodeBytes: 无显式代码页时优先系统 ACP，非中文 ACP 不被 GBK 抢走', () => {
  // 第三个参数是测试注入的 ACP（生产不传，读真实注册表值）。
  const sjis = Buffer.from([0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]) // CP932「日本語」
  assert.equal(decodeBytes(sjis, undefined, 932), '日本語')
  const cyr = Buffer.from([0xCF, 0xF0, 0xE8, 0xE2, 0xE5, 0xF2]) // CP1251「Привет」
  assert.equal(decodeBytes(cyr, undefined, 1251), 'Привет')
  // 同一组 GBK 字节在 ACP=932 下按 Shift_JIS 解（半角片假名），而不是被 GBK 抢先
  const gbk = Buffer.from([0xD6, 0xD0, 0xCE, 0xC4])
  assert.notEqual(decodeBytes(gbk, undefined, 932), '中文', 'ACP 必须优先于 GBK')
  assert.equal(decodeBytes(gbk, undefined, 932), new TextDecoder('shift_jis').decode(gbk))
})

test('decodeBytes: ACP 无效或解出替换符时兜底 GBK', () => {
  const gbk = Buffer.from([0xD6, 0xD0, 0xCE, 0xC4])
  // 437 没有对应解码器 → 直接走 GBK 兜底
  assert.equal(decodeBytes(gbk, undefined, 437), '中文')
  // ACP=932 时 0xFD 是非法 Shift_JIS 单字节 → 出现 U+FFFD → 兜底 GBK（FD 41 在 GBK 里合法）
  const bytes = Buffer.from([0xFD, 0x41])
  const out = decodeBytes(bytes, undefined, 932)
  assert.ok(!out.includes('\uFFFD'), '兜底后不能留替换符: ' + out)
  assert.equal(out, new TextDecoder('gbk').decode(bytes))
})

test('bytes-decode.js 源码护栏：reg.exe 隐藏窗口、失败不永久缓存 ACP', () => {
  const src = readFileSync(new URL('../bytes-decode.js', import.meta.url), 'utf8')
  assert.ok(src.includes('windowsHide: true'), 'reg.exe 子进程必须 windowsHide（不闪黑窗）')
  assert.ok(!/cachedAcp\s*=\s*0/.test(src), '瞬态失败不能永久缓存 cachedAcp = 0')
  const acpFn = src.slice(src.indexOf('function systemAnsiCodePage'), src.indexOf('function tryDecode'))
  assert.ok(acpFn.includes('acpRetryAt'), '失败应短暂退避后重试，而不是永久放弃')
})

test('bytes-decode.js 只导出 decodeBytes（跨批契约：不扩散其它 API）', async () => {
  const mod = await import('../bytes-decode.js')
  assert.deepEqual(Object.keys(mod), ['decodeBytes'])
})

// ── 2026-11-30 复核 N5：多字节字符可能跨 chunk 边界，必须"先累积再一次性解码" ──
// 旧 runPsFile 对每个 chunk 单独 decodeBytes 再 += 拼接：下面这组 GBK 字节一旦被劈成两段，
// 前半段单独解（UTF-8 失败 → GBK 解出半个字符）就永久丢了信息；先 Buffer.concat 再解才不会。
test('decodeBytes: 跨 chunk 劈开的多字节字符在 concat 后仍能完整还原（N5 回归依据）', () => {
  const gbk = Buffer.from([0xD6, 0xD0, 0xCE, 0xC4]) // “中文”的 GBK 编码
  const chunks = [gbk.subarray(0, 1), gbk.subarray(1, 3), gbk.subarray(3)] // 故意劈在最坏位置
  // 错误做法（旧实现）：逐 chunk 解码再拼 → 不是“中文”
  const perChunk = chunks.map(c => decodeBytes(c, 936)).join('')
  assert.notEqual(perChunk, '中文', '前提：逐 chunk 解码确实会劈坏（这条注释化验证旧缺陷）')
  // 正确做法（runPsFile 新实现）：先 Buffer.concat，再一次性 decode
  assert.equal(decodeBytes(Buffer.concat(chunks), 936), '中文')

  // UTF-8 同理：3 字节中文字符被劈成 1+2
  const utf8 = Buffer.from('中文报错', 'utf8')
  const split = [utf8.subarray(0, 1), utf8.subarray(1)]
  assert.equal(decodeBytes(Buffer.concat(split)), '中文报错')
})
