// origin: opencode/subq-savant-1.4-free | 2026-12-15T18:20:00+08:00 | 红队 H-1/M22/H-2：探针短路缓存判定与审计行控制字符净化
process.env.DSH_NOTIFICATION_NO_TOAST = '1'

import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldReuseProbeShortcut, formatAuditLine } from '../index.js'

test('probe shortcut cache: 只桥接一次漏检，且身份必须一致', () => {
  const base = {
    parsedShortcut: null, parsedError: null,
    prevShortcut: 'C:\\Menu\\DshNotification.lnk',
    alreadyReused: false, prevAumid: 'A', currentAumid: 'A',
  }
  assert.equal(shouldReuseProbeShortcut(base), true, '首次漏检可桥接')
  assert.equal(shouldReuseProbeShortcut({ ...base, parsedShortcut: 'fresh.lnk' }), false, '本次探到了就不复用')
  assert.equal(shouldReuseProbeShortcut({ ...base, parsedError: 'probe exploded' }), false, '探针自身出错不得伪装健康')
  assert.equal(shouldReuseProbeShortcut({ ...base, prevShortcut: null }), false)
  assert.equal(shouldReuseProbeShortcut({ ...base, alreadyReused: true }), false, '第二次连续漏检必须如实报告')
  assert.equal(shouldReuseProbeShortcut({ ...base, currentAumid: 'B' }), false, '身份变了不复用')
})

test('audit line strips control chars (ESC) from sid and reason', () => {
  const line = formatAuditLine({
    at: 0, kind: 'error', sid: 'a\u001b[31mb', result: 'failed', reason: 'x\u001b]0;evil\u0007y',
  })
  assert.equal(line.includes('\u001b'), false, '审计行不得带 ESC: ' + JSON.stringify(line))
  assert.equal(line.includes('\u0007'), false, '审计行不得带 BEL: ' + JSON.stringify(line))
  assert.ok(line.includes('sid=a[31mb'), '可打印字符保留、仅控制字符被剥掉: ' + line)
})
