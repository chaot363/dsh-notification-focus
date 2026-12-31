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
//      没传时优先按系统真实 ANSI 代码页（ACP）解：非中文 Windows（932/1251/…）的
//      本地化报错就是那个代码页，先试 GBK 会把它们解成一串无意义的汉字/假名。
//   3. ACP 无效（读不到/无对应解码器）或解出替换符 → 兜底 GBK（中文机器最常见），
//      仍失败则返回 GBK 结果或 UTF-8 结果，绝不抛。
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
// 读 ACP 失败（非 Windows / 被拦 / 瞬态错误）只短暂退避，不永久缓存失败结果：
// 旧实现把一次失败定死成 0 缓存下来，之后整个进程都按 GBK 兜底。
let acpRetryAt = 0
const ACP_RETRY_MS = 60 * 1000
function systemAnsiCodePage() {
  if (process.platform !== 'win32') return 0
  if (cachedAcp !== undefined) return cachedAcp
  if (Date.now() < acpRetryAt) return 0
  let acp = 0
  try {
    const reg = (process.env.SystemRoot || 'C:\\Windows') + '\\System32\\reg.exe'
    // windowsHide：不让 reg.exe 在用户屏幕上闪一个黑窗。
    const out = execFileSync(reg, ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage', '/v', 'ACP'], { encoding: 'utf8', timeout: 2000, windowsHide: true })
    const m = /ACP\s+REG_SZ\s+(\d+)/.exec(String(out))
    if (m) acp = Number(m[1])
  } catch { /* transient: do not cache */ }
  if (acp > 0) cachedAcp = acp
  else acpRetryAt = Date.now() + ACP_RETRY_MS
  return acp
}
function tryDecode(label, buf) {
  try { return new TextDecoder(label).decode(buf) } catch { return null }
}
// acpOverride 仅供测试注入系统代码页（生产调用方永远不传）。
export function decodeBytes(buf, codePage, acpOverride) {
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
    // 无显式代码页：优先系统真实 ACP，无效/仍含替换符才兜底 GBK。
    const acp = Number(acpOverride) > 0 ? Number(acpOverride) : systemAnsiCodePage()
    const label = ANSI_DECODER_LABELS[acp]
    if (label && label !== 'utf-8') {
      const s = tryDecode(label, buf)
      if (s !== null && !s.includes('\uFFFD')) return s
    }
  }
  const gbk = tryDecode('gbk', buf)
  return gbk !== null ? gbk : utf8
}
