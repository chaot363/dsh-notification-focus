// origin: p2-host-fix/deepseek-v4.1-flash | 2026-11-30T17:34:00+08:00 | P2-7 音频互斥 + 审批 TTS 不念命令预览
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildTtsText, planExternalAudio } from '../index.js'

const here = dirname(fileURLToPath(import.meta.url))

test('buildTtsText: 审批通知只念 title+subtitle，不念「将执行：<命令>」预览', () => {
  // fireApprovalNotice 会把预览拼到 body 上（index.js fireApprovalNotice 的 shown.body）。
  const formatted = {
    kind: 'approval',
    title: '需要批准 · pwsh',
    subtitle: 'DSH 想在工作区外写入文件',
    body: '目标：桌面（工作区外） · 将执行：rm -rf C:\\temp\\x',
  }
  const text = buildTtsText(formatted)
  assert.equal(text, '需要批准 · pwsh。DSH 想在工作区外写入文件')
  assert.ok(!text.includes('将执行'), '不能把"将执行"念出来')
  assert.ok(!text.includes('rm -rf'), '不能把命令正文念出来')
})

test('buildTtsText: 非审批类型保持旧行为（title/subtitle/body 全念）', () => {
  assert.equal(buildTtsText({ kind: 'success', title: 'T', subtitle: 'S', body: 'B' }), 'T。S。B')
  assert.equal(buildTtsText({ kind: 'error', title: 'T' }), 'T', '缺字段不产生空段')
  assert.equal(buildTtsText({ kind: 'success', title: 'T', body: 'B' }), 'T。B')
  assert.equal(buildTtsText({}), '')
  assert.equal(buildTtsText(null), '')
})

test('planExternalAudio: 同时可用时只播 TTS，自定义音跳过（与设置页文案契约一致）', () => {
  assert.deepEqual(
    planExternalAudio({ audioFile: 'C:\\x\\a.wav', ttsText: '你好' }),
    { playFile: false, speak: true, suppressedFile: true },
  )
  assert.deepEqual(
    planExternalAudio({ audioFile: 'C:\\x\\a.wav' }),
    { playFile: true, speak: false, suppressedFile: false },
    'TTS 关闭时自定义音照旧播',
  )
  assert.deepEqual(
    planExternalAudio({ ttsText: '你好' }),
    { playFile: false, speak: true, suppressedFile: false },
  )
  assert.deepEqual(planExternalAudio({}), { playFile: false, speak: false, suppressedFile: false })
  assert.deepEqual(planExternalAudio(), { playFile: false, speak: false, suppressedFile: false })
})

test('接线守卫: spawnExternalAudio 由 planExternalAudio 单点决策，且 TTS 优先有诊断留痕', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('const policy = planExternalAudio({'), '策略必须由纯函数决定')
  assert.ok(src.includes("actionDiag('custom audio suppressed: tts enabled')"), '让位时要写诊断')
  assert.ok(src.includes('if (policy.playFile && existsSync(PLAY_FILE_SCRIPT))'))
  assert.ok(src.includes('if (policy.speak && existsSync(SPEAK_SCRIPT))'))
  // 旧行为：两路各自无条件 push（jobs 里两次 push 互不感知）—— 必须已被策略收口
  assert.ok(!src.includes('if (opts.audioFile && typeof opts.audioFile === \'string\''),
    '旧的"有文件就 spawn 文件"分支必须消失')
})
