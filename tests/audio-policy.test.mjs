// origin: p2-host-fix/deepseek-v4.1-flash | 2026-11-30T17:34:00+08:00 | P2-7 音频互斥 + 审批 TTS 不念命令预览
process.env.DSH_NOTIFICATION_NO_TOAST = '1'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, symlinkSync, rmSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { buildTtsText, planExternalAudio, validatePlayableFile, validatePlayableFileAsync } from '../index.js'

const here = dirname(fileURLToPath(import.meta.url))
// 测试创建的临时音频目录统一清理（此前每轮残留 2 个 dshnotify-audioval* 目录）
const tmpDirs = []
after(() => {
  for (const dir of tmpDirs) { try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } }
})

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
  assert.ok(src.includes('if (policy.playFile) {'), 'playFile 必须先进策略分支')
  assert.ok(src.includes('existsSync(PLAY_FILE_SCRIPT)'), '脚本存在性仍要查（TOCTOU 时走 notifyFail）')
  assert.ok(src.includes('if (policy.speak) {'), 'speak 必须先进策略分支')
  assert.ok(src.includes('existsSync(SPEAK_SCRIPT)'), 'TTS 脚本存在性仍要查')
  // 旧行为：两路各自无条件 push（jobs 里两次 push 互不感知）—— 必须已被策略收口
  assert.ok(!src.includes('if (opts.audioFile && typeof opts.audioFile === \'string\''),
    '旧的"有文件就 spawn 文件"分支必须消失')
})

test('validatePlayableFile: 真实文件 + 魔数校验（C1 第 2 轮 F2）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dshnotify-audioval-'))
  tmpDirs.push(dir)
  const wav = join(dir, 'ok.wav')
  writeFileSync(wav, Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WAVE', 'latin1'), Buffer.alloc(16)]))
  assert.equal(validatePlayableFile(wav), true, '真 wav 应通过')
  const txt = join(dir, 'fake.txt')
  writeFileSync(txt, 'not audio')
  assert.equal(validatePlayableFile(txt), false, '.txt 不在白名单')
  const dirWav = join(dir, 'dir.wav')
  mkdirSync(dirWav)
  assert.equal(validatePlayableFile(dirWav), false, '目录（名为 .wav）必须拒绝，existsSync 旧检查会放行')
  const empty = join(dir, 'empty.wav')
  writeFileSync(empty, Buffer.alloc(0))
  assert.equal(validatePlayableFile(empty), false, '空文件拒绝')
  const garbage = join(dir, 'garbage.wav')
  writeFileSync(garbage, Buffer.from('GARBAGEGARBAGE!!', 'latin1'))
  assert.equal(validatePlayableFile(garbage), false, '无 RIFF 头的假 wav 拒绝（播放脚本会假成功）')
  const mp3 = join(dir, 'ok.mp3')
  writeFileSync(mp3, Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.alloc(13)]))
  assert.equal(validatePlayableFile(mp3), true, 'ID3 头 mp3 应通过')
  const mp3Sync = join(dir, 'sync.mp3')
  writeFileSync(mp3Sync, Buffer.from([0xff, 0xfb, 0x90, 0x00, 0, 0, 0, 0]))
  assert.equal(validatePlayableFile(mp3Sync), true, '帧同步 mp3 应通过')
  const badMp3 = join(dir, 'bad.mp3')
  writeFileSync(badMp3, Buffer.from('plain text here', 'latin1'))
  assert.equal(validatePlayableFile(badMp3), false, '无 ID3/帧同步的假 mp3 拒绝')
  assert.equal(validatePlayableFile(join(dir, 'missing.wav')), false, '不存在拒绝')
  assert.equal(validatePlayableFile(''), false)
  assert.equal(validatePlayableFile(null), false)
})

test('接线守卫: 音频校验门 + 旁路失败用默认音重投（F2 回退）', () => {
  const src = readFileSync(resolve(here, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(src.includes('await validatePlayableFileAsync(effectivePath)'), 'canPlayFile 必须走异步文件校验（死网盘不冻事件循环），旧同步单检必须消失')
  assert.ok(src.includes('...(canPlayFile ? { audioFile: effectivePath } : {})'), '校验不过不把路径交给播放脚本')
  assert.ok(src.includes('fallbackAudio: selectedSound'), 'toast 静音时必须带默认音回退项')
  assert.ok(src.includes('redelivering toast with default sound'), '旁路失败重投必须有诊断留痕')
  assert.ok(src.includes("if (code !== 0) job.notifyFail('exit=' + code)"), '播放脚本非零退出必须触发回退（串行队列 pump 内）')
  assert.ok(src.includes('function pumpAudioQueue()'), '外部音频必须串行（死角审查 P3-3：叠音防线）')
  assert.ok(src.includes("notifyFail('play script missing')"), '脚本 TOCTOU 缺失必须走默认音回退')
})

test('validatePlayableFile: wma/aac 魔数 + 大小上限 + 符号链接拒绝 + 异步版一致（死角审查）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dshnotify-audioval2-'))
  tmpDirs.push(dir)
  const ASF = Buffer.from([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c])
  const wma = join(dir, 'ok.wma')
  writeFileSync(wma, Buffer.concat([ASF, Buffer.alloc(32)]))
  assert.equal(validatePlayableFile(wma), true, '真 ASF 头 wma 应通过')
  const badWma = join(dir, 'bad.wma')
  writeFileSync(badWma, Buffer.from('GARBAGEGARBAGE!!', 'latin1'))
  assert.equal(validatePlayableFile(badWma), false, '无 ASF 头的假 wma 拒绝（过去只查非空）')
  const aac = join(dir, 'ok.aac')
  writeFileSync(aac, Buffer.from([0xff, 0xf1, 0x50, 0x80, 0, 0, 0, 0]))
  assert.equal(validatePlayableFile(aac), true, 'ADTS 同步头 aac 应通过')
  const badAac = join(dir, 'bad.aac')
  writeFileSync(badAac, Buffer.from('plain text here', 'latin1'))
  assert.equal(validatePlayableFile(badAac), false, '无头假 aac 拒绝（过去只查非空）')
  const big = join(dir, 'big.wav')
  const bigBuf = Buffer.alloc(25 * 1024 * 1024 + 1)
  Buffer.from('RIFF', 'latin1').copy(bigBuf, 0)
  Buffer.from('WAVE', 'latin1').copy(bigBuf, 8)
  writeFileSync(big, bigBuf)
  assert.equal(validatePlayableFile(big), false, '超过 25MB 拒绝（魔数对也拒）')
  // 符号链接/junction：指向死目标的链接在真实环境会卡同步 stat；这里建到真目录的 junction 验证拒绝逻辑
  const linkPath = join(dir, 'link.wav')
  let linked = false
  try {
    symlinkSync(dir, linkPath, 'junction')
    linked = true
  } catch { /* 无权限环境跳过 */ }
  if (linked) {
    assert.equal(validatePlayableFile(linkPath), false, '符号链接/junction 一律拒绝')
    assert.equal(await validatePlayableFileAsync(linkPath), false, '异步版同样拒绝链接')
  }
  assert.equal(await validatePlayableFileAsync(wma), true, '异步版真 wma 通过')
  assert.equal(await validatePlayableFileAsync(badAac), false, '异步版假 aac 拒绝')
  assert.equal(await validatePlayableFileAsync(join(dir, 'missing.wav')), false, '异步版不存在拒绝')
})
