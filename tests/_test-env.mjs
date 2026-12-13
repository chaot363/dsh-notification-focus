// origin: lead/deepseek-v4.1-flash | 2026-12-13T11:15:00+08:00 | 测试隔离：Host 测试统一使用临时 DSH_NOTIFICATION_STATE_DIR，避免读到真实设置（真实设置开启 DND 时会起真实 watcher 挂住测试进程）
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

if (!process.env.DSH_NOTIFICATION_STATE_DIR) {
  process.env.DSH_NOTIFICATION_STATE_DIR = mkdtempSync(join(tmpdir(), 'dshnotify-test-state-'))
}
