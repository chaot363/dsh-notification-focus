// origin: p2-host-fix/deepseek-v4.1-flash | 2026-11-30T17:20:00+08:00 | 探针/toast 共用的字节解码（PowerShell 5.1 中文报错是 GBK）

// 为什么需要单独一个模块（2026-11-30 P2-8）：
// PowerShell 5.1 写 stderr 用的编码是**系统 ANSI（简体中文机器上是 GBK）**，不是 UTF-8。
// 旧代码对 runPsFile 的 stdout/stderr 都直接 buf.toString('utf8')，中文报错变成一堆 ◆◆，
// 设置页「自检没跑通：<乱码>」与诊断报告里的探针报错都不可读，排障直接断线索。
// toast 的 stderr 早就有正确的兜底实现，但它是 index.js 里的私有函数；这里把它抽出来
// 让两条路径共用一份（避免以后再各改各的、行为漂移）。
//
// 解码策略（保持 toast 旧行为不变）：
//   1. 先按 UTF-8 解；输出里没有替换符 U+FFFD → 说明本来就是合法 UTF-8，直接用。
//   2. 出现替换符 → 用 TextDecoder('gbk') 再解一次（Node 24 自带 full-icu，可用）；
//      gbk 解码器缺失/抛错（少见：小 icu 构建）→ 退回 UTF-8 结果，绝不抛。
// 纯函数、无副作用：sbuffer 为空/非 Buffer 也安全（转成字符串而不是崩）。
export function decodeBytes(buf) {
  if (buf === null || buf === undefined) return ''
  // TextDecoder 与 Buffer#toString 都接受 Uint8Array；非字节输入先降级成字符串，避免抛错。
  if (typeof buf === 'string') return buf
  let utf8
  try { utf8 = Buffer.from(buf).toString('utf8') } catch { return String(buf) }
  if (!utf8.includes('\uFFFD')) return utf8
  try { return new TextDecoder('gbk').decode(buf) } catch { return utf8 }
}
