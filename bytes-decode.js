// origin: p2-host-fix/deepseek-v4.1-flash | 2026-11-30T17:20:00+08:00 | 探针/toast 共用的字节解码（PowerShell 5.1 中文报错是 GBK）

// 为什么需要单独一个模块（2026-11-30 P2-8）：
// PowerShell 5.1 写 stderr 用的编码是**系统 ANSI 代码页**（简体中文机器上是 GBK），不是 UTF-8。
// 旧代码对 runPsFile 的 stdout/stderr 都直接 buf.toString('utf8')，中文报错变成一堆 ◆◆，
// 设置页「自检没跑通：<乱码>」与诊断报告里的探针报错都不可读，排障直接断线索。
// toast 的 stderr 早就有正确的兜底实现，但它是 index.js 里的私有函数；这里把它抽出来
// 让两条路径共用一份（避免以后再各改各的、行为漂移）。
//
// 解码策略：
//   1. 先按 UTF-8 解；输出里没有替换符 U+FFFD → 说明本来就是合法 UTF-8，直接用
//      （脚本显式声明 UTF-8 输出时优先相信它）。
//   2. 出现替换符 → 调用方显式传了代码页时优先按它解（US-3 P2 的确定性入口）；
//      没传时先按 GBK 解（恢复原契约：中文 Windows 上 PowerShell 报错就是 GBK，
//      且与宿主代码页无关）。
//   3. GBK 解出替换符（字节根本不是 GBK）→ 再按系统 ANSI 代码页试一次；
//      全部失败则返回 GBK 结果或 UTF-8 结果，绝不抛。
// 注意（CI 事故，2026-12-11）：单字节代码页（CP1252 等）几乎永远解不坏出替换符，
// 若让它在无参数时抢在 GBK 前面返回，GBK 字节会被解成一串拉丁乱码——所以无参数
// 时系统代码页只能兜底、不能优先。
// 纯函数、无副作用：sbuffer 为空/非 Buffer 也安全（转成字符串而不是崩）。
import { execFileSync } from 'node:child_process'

// 常见 ANSI 代码页 → TextDecoder 标签（只列常见；未列出的走 GBK 兜底）
const ANSI_DECODER_LABELS = {
  936: 'gbk', 950: 'big5', 932: 'shift_jis', 949: 'euc-kr', 20932: 'euc-jp',
  874: 'windows-874',
  1250: 'windows-1250', 1251: 'windows-1251', 1252: 'windows-1252', 1253: 'windows-1253',
  1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258',
  65001: 'utf-8',
}
let cachedAcp
function systemAnsiCodePage() {
  if (cachedAcp !== undefined) return cachedAcp
  cachedAcp = 0
  try {
    const reg = (process.env.SystemRoot || 'C:\\Windows') + '\\System32\\reg.exe'
    const out = execFileSync(reg, ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage', '/v', 'ACP'], { encoding: 'utf8', timeout: 2000 })
    const m = /ACP\s+REG_SZ\s+(\d+)/.exec(String(out))
    if (m) cachedAcp = Number(m[1])
  } catch { /* non-Windows / blocked: keep 0 */ }
  return cachedAcp
}
function tryDecode(label, buf) {
  try { return new TextDecoder(label).decode(buf) } catch { return null }
}
export function decodeBytes(buf, codePage) {
  if (buf === null || buf === undefined) return ''
  // TextDecoder 与 Buffer#toString 都接受 Uint8Array；非字节输入先降级成字符串，避免抛错。
  if (typeof buf === 'string') return buf
  let utf8
  try { utf8 = Buffer.from(buf).toString('utf8') } catch { return String(buf) }
  if (!utf8.includes('\uFFFD')) return utf8
  const explicit = Number(codePage) > 0 ? Number(codePage) : 0
  if (explicit) {
    const label = ANSI_DECODER_LABELS[explicit]
    if (label && label !== 'utf-8') {
      const s = tryDecode(label, buf)
      if (s !== null && !s.includes('\uFFFD')) return s
    }
  } else {
    const gbkFirst = tryDecode('gbk', buf)
    if (gbkFirst !== null && !gbkFirst.includes('\uFFFD')) return gbkFirst
    const cp = systemAnsiCodePage()
    const label = ANSI_DECODER_LABELS[cp]
    if (label && label !== 'utf-8') {
      const s = tryDecode(label, buf)
      if (s !== null && !s.includes('\uFFFD')) return s
    }
    return gbkFirst !== null ? gbkFirst : utf8
  }
  const gbk = tryDecode('gbk', buf)
  return gbk !== null ? gbk : utf8
}
