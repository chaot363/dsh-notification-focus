// origin: lead/deepseek-v4.1-flash | 2026-11-29T09:20:00+08:00 | 审计 R4：非法码点/孤立代理项会让整条 toast 静默消失
//
// 事故面：toast XML 由 PowerShell 的 XmlDocument.LoadXml 解析，正文/标题里一旦出现
// U+0001、U+FFFE 或 140 字截断切出的孤立代理项，解析就抛 0xC00CE508，整条通知消失，
// 而失败只写进默认关闭的 diag 日志 —— 用户只看到"没有通知"，无从排查。

process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const mod = await import('file://' + resolve(here, '..', 'index.js').replace(/\\/g, '/'))
const { xmlSafe, sanitizeForToast } = mod.__test

const hasIllegal = (s) => /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFE\uFFFF]/.test(s)
const hasLoneSurrogate = (s) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s)

test('xmlSafe strips C0/C1 controls and lone surrogates but keeps CJK', () => {
  const input = '任务\u0001完成\u0000 · \u009B好\uD83D'
  const out = xmlSafe(input)
  assert.equal(hasIllegal(out), false, 'no illegal XML chars')
  assert.equal(hasLoneSurrogate(out), false, 'no lone surrogates')
  assert.ok(out.includes('任务'), 'CJK kept')
  assert.ok(out.includes('好'), 'CJK kept after C1 control')
})

test('xmlSafe keeps valid surrogate pairs (emoji) intact', () => {
  const out = xmlSafe('完成 🎉 了')
  assert.ok(out.includes('🎉'), 'valid pair must survive')
  assert.equal(hasLoneSurrogate(out), false)
})

test('sanitizeForToast never leaves an illegal char behind', () => {
  for (const bad of ['a\u0001b', 'c\u0000d', 'e\u009Bf', 'g\uFFFEG', 'h\uD83Di']) {
    const out = sanitizeForToast(bad)
    assert.equal(hasIllegal(out), false, 'illegal char in ' + JSON.stringify(bad))
    assert.equal(hasLoneSurrogate(out), false, 'lone surrogate in ' + JSON.stringify(bad))
  }
})

test('140-char truncation is code-point safe (no half surrogate pair)', () => {
  // 139 个 ASCII + 一个代理对开头的数学粗体字母：按 UTF-16 slice 切会留下孤立高代理项
  const text = 'A'.repeat(139) + '\u{1D400}' + 'B'.repeat(20)
  const out = sanitizeForToast(text)
  assert.equal(hasLoneSurrogate(out), false)
  assert.equal(hasIllegal(out), false)
  assert.ok(Array.from(out).length <= 141, 'truncated within 140 code points plus ellipsis')
})

test('normal text is unchanged by xmlSafe', () => {
  const s = '任务完成 · DSH-Notification <ok> & done'
  assert.equal(xmlSafe(s), s)
})
