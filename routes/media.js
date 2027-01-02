// origin: gemini/w080-w1b-routes | 2026-12-30 | Media, audio preview, picker & TTS voices routes (preview, pick-audio, voices)
import { existsSync } from 'node:fs'
import { th } from '../i18n.js'
import { decodeBytes } from '../bytes-decode.js'
import { extractJson } from '../selfcheck.js'
import { MACOS_SYSTEM_SOUNDS } from '../macos-notify.js'
import { VOICE_RE } from '../state-store.js'
import { classifyAudioPlaybackFailure } from '../health.js'

export function registerMediaRoutes(shared) {
  const {
    h,
    guarded,
    safeJsonParse,
    sendInternalError,
    checkRateLimit,
    sendRateLimited,
    defaultLinuxNotify,
    defaultMacosNotify,
  } = shared

  const handleTtsPreview = async (body, isMacosNative, isLinuxNative, isWinrtNative, res) => {
    const sendJson = (status, obj) => {
      res.statusCode = status
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(obj))
    }
    let voice = h.TTS_VOICE || ''
    if (Object.prototype.hasOwnProperty.call(body, 'voice') && body.voice !== undefined && body.voice !== null) {
      if (typeof body.voice !== 'string' || !VOICE_RE.test(body.voice)) {
        sendJson(400, { ok: false, error: 'invalid-voice' })
        return
      }
      voice = body.voice
    }
    let rate = h.TTS_RATE
    if (Object.prototype.hasOwnProperty.call(body, 'rate') && body.rate !== undefined && body.rate !== null) {
      if (typeof body.rate !== 'number' || !Number.isFinite(body.rate)) {
        sendJson(400, { ok: false, error: 'invalid-rate' })
        return
      }
      rate = Math.round(Math.max(0.5, Math.min(2.0, body.rate)) * 100) / 100
    }
    if (h.SOUND_VOLUME === 0) {
      sendJson(200, { ok: true, mode: 'tts', played: false, skipped: 'volume-zero' })
      return
    }
    const sampleText = th(h.effectiveLanguage, 'host.preview.ttsSample')
    if (isMacosNative) {
      if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && !h.macosNotifyHook) {
        sendJson(200, { ok: true, mode: 'tts', played: false, skipped: 'no-toast' })
        return
      }
      const mod = h.activeMacosNotify()
      if (typeof mod?.speakMacosText !== 'function') {
        sendJson(200, { ok: true, mode: 'tts', played: false, skipped: 'unsupported-platform' })
        return
      }
      try {
        const r = await mod.speakMacosText({ text: sampleText, voice, ttsRate: rate, env: process.env })
        sendJson(200, {
          ok: true, mode: 'tts',
          played: Boolean(r?.ok && !r?.skipped),
          ...(r?.backend ? { backend: String(r.backend).slice(0, 60) } : {}),
          ...(r?.skipped ? { skipped: r.skipped === true ? 'skipped' : String(r.skipped).slice(0, 60) } : {}),
          ...(r?.error ? { error: String(r.error).slice(0, 200) } : {}),
        })
      } catch {
        sendJson(200, { ok: true, mode: 'tts', played: false, skipped: 'error' })
      }
      return
    }
    if (isLinuxNative) {
      if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && !h.linuxNotifyHook) {
        sendJson(200, { ok: true, mode: 'tts', played: false, skipped: 'no-toast' })
        return
      }
      const mod = h.activeLinuxNotify()
      if (typeof mod?.speakLinuxText !== 'function') {
        sendJson(200, { ok: true, mode: 'tts', played: false, skipped: 'unsupported-platform' })
        return
      }
      try {
        const r = await mod.speakLinuxText({ text: sampleText, lang: h.effectiveLanguage, voice, ttsRate: rate, env: process.env })
        sendJson(200, {
          ok: true, mode: 'tts',
          played: Boolean(r?.ok && !r?.skipped),
          ...(r?.backend ? { backend: String(r.backend).slice(0, 60) } : {}),
          ...(r?.skipped ? { skipped: r.skipped === true ? 'skipped' : String(r.skipped).slice(0, 60) } : {}),
          ...(r?.error ? { error: String(r.error).slice(0, 200) } : {}),
        })
      } catch {
        sendJson(200, { ok: true, mode: 'tts', played: false, skipped: 'error' })
      }
      return
    }
    if (isWinrtNative) {
      if (process.env.DSH_NOTIFICATION_NO_TOAST === '1' && !h.hasSpawnOverride) {
        sendJson(200, { ok: true, mode: 'tts', played: false, skipped: 'no-toast' })
        return
      }
      const played = h.previewTts({ text: sampleText, voice, rate })
      sendJson(200, { ok: true, mode: 'tts', played, ...(played ? {} : { skipped: 'unavailable' }) })
      return
    }
    sendJson(200, { ok: true, mode: 'tts', played: false, skipped: 'unsupported-platform' })
  }

  // 试听：设置页改提示音时让用户立刻听到"这是什么声音"。只播声音，不产生通知。
  // 与其它路由同一套鉴权围栏；只接受已知音效，非法值 400，绝不把用户输入拼进命令行。
  guarded({
    kind: 'exact',
    path: h.PREVIEW_PATH,
    handler: (req, res) => {
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        if (!checkRateLimit(h.PREVIEW_PATH)) { sendRateLimited(res); return }
        const isMacosNative = h.runtimePlatform === 'darwin' && h.activeChannel === 'macos-native'
        const isLinuxNative = h.runtimePlatform === 'linux' && h.activeChannel === 'linux-freedesktop'
        const isWinrtNative = h.runtimePlatform === 'win32' && h.activeChannel === 'winrt'
        void h.readJsonBody(req, 1024).then(async (payload) => {
          if (!payload.ok) { res.statusCode = payload.tooLarge ? 413 : 400; res.end(); return }
          try {
            const body = safeJsonParse(payload.text || '{}')
            if (body && typeof body === 'object' && body.mode === 'tts') {
              await handleTtsPreview(body, isMacosNative, isLinuxNative, isWinrtNative, res)
              return
            }
            // WS-2：非 win32/非 winrt 通道不 spawn preview-sound.ps1（macOS/Linux 原生走各自试听）。
            if (!isMacosNative && !isLinuxNative && !isWinrtNative) {
              res.statusCode = 200
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify({ ok: true, sound: '', played: false, skipped: 'unsupported-platform' }))
              return
            }
            const sound = String(body.sound || '')
            if (isLinuxNative) {
              if (!h.SOUND_CHOICES.includes(sound) && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(sound)) { res.statusCode = 400; res.end(); return }
              const mod = h.activeLinuxNotify()
              let result = { ok: true, sound: '', played: false, skipped: 'unsupported-platform' }
              if (typeof mod?.previewLinuxSound === 'function') {
                try {
                  const r = await mod.previewLinuxSound(sound, { env: process.env, soundVolume: h.SOUND_VOLUME })
                  if (r?.ok && !r?.skipped) h.lastAudioError = null
                  else if (r && !r.ok) {
                    const c = classifyAudioPlaybackFailure({ error: r.error, stderr: r.stderrTail, platform: h.runtimePlatform })
                    if (c && c.code === 'UNSUPPORTED_CODEC_OR_DECODE_FAILED') {
                      h.lastAudioError = { code: 'UNSUPPORTED_CODEC_OR_DECODE_FAILED', ext: '', at: Date.now() }
                    }
                  }
                  result = {
                    ok: true,
                    sound,
                    played: Boolean(r?.ok && !r?.skipped),
                    ...(r?.backend ? { backend: String(r.backend).slice(0, 60) } : {}),
                    ...(r?.skipped ? { skipped: r.skipped === true ? 'skipped' : String(r.skipped).slice(0, 60) } : {}),
                    ...(r?.error ? { error: String(r.error).slice(0, 200) } : {}),
                  }
                } catch { /* fail-open: keep unsupported-platform shape */ }
              }
              res.statusCode = 200
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify(result))
              return
            }
            if (!h.SOUND_CHOICES.includes(sound) && !(isMacosNative && MACOS_SYSTEM_SOUNDS.includes(sound))) { res.statusCode = 400; res.end(); return }
            if (isMacosNative) {
              const mod = h.activeMacosNotify()
              let result = { ok: true, sound, played: false, skipped: 'unsupported-platform' }
              if (typeof mod?.previewMacosSound === 'function') {
                try {
                  const r = await mod.previewMacosSound({ soundName: sound, soundVolume: h.SOUND_VOLUME, env: process.env })
                  if (r?.ok && !r?.skipped) h.lastAudioError = null
                  else if (r && !r.ok) {
                    const c = classifyAudioPlaybackFailure({ error: r.error, stderr: r.stderrTail, platform: h.runtimePlatform })
                    if (c && c.code === 'UNSUPPORTED_CODEC_OR_DECODE_FAILED') {
                      h.lastAudioError = { code: 'UNSUPPORTED_CODEC_OR_DECODE_FAILED', ext: '', at: Date.now() }
                    }
                  }
                  result = { ok: true, sound, played: Boolean(r?.ok && !r?.skipped), name: r?.name || '', ...(r?.skipped ? { skipped: true } : {}) }
                } catch { /* fail-open: keep unsupported-platform shape */ }
              }
              res.statusCode = 200
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify(result))
              return
            }
            const played = h.previewSound(sound, { soundVolume: h.SOUND_VOLUME })
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ ok: true, sound, played }))
          } catch { res.statusCode = 400; res.end() }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: preview route')

  // 原生音频文件选择（STA WinForms OpenFileDialog）：单飞保护 + 路径/魔数/大小校验 + 测试守卫。
  const runPickAudioScript = () => new Promise((resolve) => {
    if (!existsSync(h.PICK_AUDIO_SCRIPT)) {
      resolve({ ok: false, error: 'picker-script-missing' })
      return
    }
    let child
    let settled = false
    const outChunks = []
    let outBytes = 0
    const MAX_OUT = 16 * 1024
    const finish = (val) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(val)
    }
    const timer = setTimeout(() => {
      try { if (child) child.kill() } catch { /* ignore */ }
      finish({ ok: false, error: 'picker-timeout' })
    }, 2 * 60 * 1000)
    try { if (timer && typeof timer.unref === 'function') timer.unref() } catch { /* ignore */ }
    try {
      child = h.spawn(h.POWERSHELL_EXE, [
        '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', h.PICK_AUDIO_SCRIPT,
      ], { cwd: h.PLUGIN_DIR, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: h.psEnv() })
    } catch (e) {
      finish({ ok: false, error: String(e?.message || e).slice(0, 160) })
      return
    }
    try {
      child.stdout.on('data', (d) => {
        const buf = Buffer.isBuffer(d) ? d : Buffer.from(String(d))
        if (!buf.length) return
        if (outBytes >= MAX_OUT) return
        const slice = buf.length > MAX_OUT - outBytes ? Buffer.from(buf.subarray(0, MAX_OUT - outBytes)) : buf
        outChunks.push(slice)
        outBytes += slice.length
      })
    } catch { /* ignore */ }
    child.on('error', (e) => finish({ ok: false, error: String(e?.message || e).slice(0, 160) }))
    child.on('close', () => {
      try {
        const text = decodeBytes(Buffer.concat(outChunks)).trim()
        const parsed = extractJson(text)
        if (!parsed || typeof parsed !== 'object') {
          finish({ ok: false, error: 'picker-bad-output' })
          return
        }
        finish(parsed)
      } catch {
        finish({ ok: false, error: 'picker-bad-output' })
      }
    })
  })

  guarded({
    kind: 'exact',
    path: h.PICK_AUDIO_PATH,
    handler: async (req, res) => {
      const sendJson = (status, obj) => {
        res.statusCode = status
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(obj))
      }
      try {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        // WS-2：按平台分发原生文件选择器（win32 WinForms / macOS osascript / Linux zenity|kdialog）。
        const onWin32 = h.runtimePlatform === 'win32'
        const onDarwin = h.runtimePlatform === 'darwin'
        const onLinux = h.runtimePlatform === 'linux'
        if (!onWin32 && !onDarwin && !onLinux) {
          sendJson(400, { ok: false, error: 'unsupported-platform' })
          return
        }
        if (h.activeChannel === 'web') {
          sendJson(400, { ok: false, error: 'unsupported-platform' })
          return
        }
        let pickRunner = null
        let pickerIsHook = false
        if (onWin32) {
          pickRunner = h.pickAudioOverride ? h.pickAudioOverride : runPickAudioScript
          pickerIsHook = Boolean(h.pickAudioOverride)
        } else if (onDarwin) {
          if (h.macosNotifyHook && typeof h.macosNotifyHook.pickMacosAudioFile === 'function') {
            pickRunner = () => h.macosNotifyHook.pickMacosAudioFile({ env: process.env })
            pickerIsHook = true
          } else if (h.macosEnv && h.macosEnv.available === true && h.macosEnv.pickerBackend === 'osascript' && h.macosEnv.headless !== true) {
            pickRunner = () => defaultMacosNotify.pickMacosAudioFile({ env: process.env })
          } else {
            sendJson(400, { ok: false, error: 'unsupported-platform' })
            return
          }
        } else if (onLinux) {
          if (h.linuxNotifyHook && typeof h.linuxNotifyHook.pickLinuxAudioFile === 'function') {
            pickRunner = () => h.linuxNotifyHook.pickLinuxAudioFile({ env: process.env })
            pickerIsHook = true
          } else if (typeof defaultLinuxNotify.pickLinuxAudioFile === 'function') {
            if (h.linuxEnv && h.linuxEnv.pickerBackend && h.linuxEnv.pickerBackend !== 'none' && h.linuxEnv.hasDisplay !== false) {
              pickRunner = () => defaultLinuxNotify.pickLinuxAudioFile({ env: process.env })
            } else {
              sendJson(400, { ok: false, error: 'unsupported-platform' })
              return
            }
          } else {
            sendJson(400, { ok: false, error: 'unsupported-platform' })
            return
          }
        }
        if (!pickRunner) {
          sendJson(400, { ok: false, error: 'unsupported-platform' })
          return
        }
        if (h.pickAudioInflight) {
          sendJson(409, { ok: false, error: 'picker-busy' })
          return
        }
        if (!pickerIsHook && process.env.DSH_NOTIFICATION_NO_TOAST === '1') {
          sendJson(200, { ok: true, cancelled: true })
          return
        }
        const inflightToken = {}
        h.pickAudioInflight = inflightToken
        try {
          const raw = await pickRunner()
          if (!raw || typeof raw !== 'object') {
            sendJson(200, { ok: false, error: 'picker-bad-output' })
            return
          }
          if (raw.ok === false) {
            sendJson(200, { ok: false, error: String(raw.error || 'picker-failed').slice(0, 160) })
            return
          }
          if (raw.cancelled === true || !raw.path) {
            sendJson(200, { ok: true, cancelled: true })
            return
          }
          const pickedPath = typeof raw.path === 'string' ? raw.path.trim() : ''
          if (!h.isValidCustomAudioPath(pickedPath, { rejectTraversal: true })) {
            sendJson(200, { ok: false, error: 'invalid-audio-path' })
            return
          }
          const playable = await h.validatePlayableFileAsync(pickedPath)
          if (!playable) {
            sendJson(200, { ok: false, error: 'invalid-audio-file' })
            return
          }
          sendJson(200, { ok: true, path: pickedPath })
        } finally {
          if (h.pickAudioInflight === inflightToken) h.pickAudioInflight = null
        }
      } catch (e) {
        sendInternalError(res, 'pick-audio POST', e)
      }
    },
  }, 'dsh-notification: pick-audio route')

  // TTS 语音列表：只从本机已安装语音读取，不联网。
  guarded({
    kind: 'exact',
    path: h.VOICES_PATH,
    handler: async (req, res) => {
      try {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        if (h.runtimePlatform === 'darwin' && h.activeChannel === 'macos-native') {
          const mod = h.activeMacosNotify()
          if (typeof mod?.listMacosVoices === 'function') {
            let r = null
            try { r = await mod.listMacosVoices({ env: process.env }) } catch { r = null }
            if (r && r.ok === true) {
              const list = Array.isArray(r.voices) ? r.voices : []
              res.statusCode = 200
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify({ voices: list.map((v) => v.name), voicesMeta: list }))
              return
            }
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ voices: [], error: (r && r.error) || 'empty' }))
            return
          }
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ voices: [], error: 'unsupported-platform' }))
          return
        }
        if (h.runtimePlatform === 'linux' && h.activeChannel === 'linux-freedesktop') {
          const mod = h.activeLinuxNotify()
          if (typeof mod?.listLinuxVoices === 'function') {
            let r = null
            try { r = await mod.listLinuxVoices({ env: process.env }) } catch { r = null }
            if (r && r.ok === true) {
              const list = Array.isArray(r.voices) ? r.voices : []
              res.statusCode = 200
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify({ voices: list.map((v) => v.name), voicesMeta: list }))
              return
            }
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ voices: [], error: (r && r.error) || 'empty' }))
            return
          }
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ voices: [], error: 'unsupported-platform' }))
          return
        }
        // WS-2：非 win32/非 winrt 通道不 spawn PowerShell 枚举 Windows 语音。
        if (h.runtimePlatform !== 'win32' || h.activeChannel !== 'winrt') {
          res.statusCode = 200
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ voices: [], error: 'unsupported-platform' }))
          return
        }
        void h.listInstalledVoicesWithCulture().then((installed) => {
          try {
            const list = Array.isArray(installed) ? installed : []
            const payload = { voices: list.map((v) => v.name) }
            if (list.some((v) => v && v.culture)) {
              payload.voicesMeta = list.map((v) => ({ name: v.name, lang: v.culture || '' }))
            }
            // F12c：枚举失败/超时/退出码非 0/空列表仍 200 返回（fail-open），但带可判的 error 供界面提示。
            if (h.lastVoiceListError) payload.error = h.lastVoiceListError
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify(payload))
          } catch { /* ignore */ }
        }).catch(() => {
          try {
            res.statusCode = 200
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ voices: [], error: 'exit-null' }))
          } catch { /* ignore */ }
        })
      } catch { try { res.statusCode = 500; res.end() } catch { /* ignore */ } }
    },
  }, 'dsh-notification: voices route')
}
