// origin: opencode-agent/hy4-flash-free | 2026-11-25 | 测试：P0 集成纯函数（去重键/静音/冷却/优先级/门控）
process.env.DSH_NOTIFICATION_NO_TOAST = '1';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const pluginPath = resolve(here, '..', 'index.js');
const mod = await import('file://' + pluginPath.replace(/\\/g, '/'));

let fail = 0;
const ck = (n, ok, x) => { console.log((ok ? 'PASS' : 'FAIL') + '  ' + n + (x ? '  ' + x : '')); if (!ok) fail++; };
const t = mod.__test;

// 1. dedupeKey 输出逐字节不变（锁死历史键，防 (sid,kind) 合并回归）
ck('dedupeKey done format', t.dedupeKey('done', 's1', 3) === 'done:s1:3', t.dedupeKey('done', 's1', 3));
ck('dedupeKey need format', t.dedupeKey('need', 's1', 'call-9') === 'need:s1:call-9');
ck('dedupeKey problem format', t.dedupeKey('problem', 's1', 4) === 'problem:s1:4');
ck('dedupeKey distinct turns (no leak)', t.dedupeKey('done', 's1', 3) !== t.dedupeKey('done', 's1', 4));

// 2. 跨 turn 不漏发：同会话两个不同 turn 键不同（审查最强调的回归）
const turn3 = t.dedupeKey('done', 'sess-A', 3);
const turn4 = t.dedupeKey('done', 'sess-A', 4);
ck('same session two turns both deliverable', turn3 !== turn4, turn3 + ' vs ' + turn4);

// 3. isQuietNow（含跨午夜、非法配置 fail-open）
const mk = (h, m) => new Date(2026, 10, 25, h, m).getTime();
ck('quiet within 22-07 (night 23:00)', t.isQuietNow(mk(23, 0), '22:00', '07:00') === true);
ck('quiet within 22-07 (early 06:00)', t.isQuietNow(mk(6, 0), '22:00', '07:00') === true);
ck('quiet outside 22-07 (12:00)', t.isQuietNow(mk(12, 0), '22:00', '07:00') === false);
ck('quiet same-range disabled', t.isQuietNow(mk(12, 0), '12:00', '12:00') === false);
ck('quiet invalid config fail-open', t.isQuietNow(mk(23, 0), 'bogus', '07:00') === false);
ck('quiet empty config fail-open', t.isQuietNow(mk(23, 0), '', '') === false);

// 4. isSnoozed
const now = 1000000;
ck('snoozed active', t.isSnoozed(now, now + 60000) === true);
ck('snoozed expired', t.isSnoozed(now, now - 1) === false);
ck('snoozed invalid fail-open', t.isSnoozed(now, 'bogus') === false);

// 5. priorityOf
ck('priority completion=0', t.priorityOf('success') === 0);
ck('priority approval=1', t.priorityOf('approval') === 1);
ck('priority needs-input=1', t.priorityOf('needs-input') === 1);
ck('priority error=1', t.priorityOf('error') === 1);

// 6. shouldSkipAsCompletion（同步冷却）
const base = 1000000;
ck('completion skipped within cooldown', t.shouldSkipAsCompletion('success', 's1', base + 2000, base, 5000) === true);
ck('completion delivered after cooldown', t.shouldSkipAsCompletion('success', 's1', base + 6000, base, 5000) === false);
ck('approval never skipped by cooldown', t.shouldSkipAsCompletion('approval', 's1', base + 2000, base, 5000) === false);
ck('completion no high-activity -> deliver', t.shouldSkipAsCompletion('success', 's1', base, 0, 5000) === false);

// 7. shouldNotifyNow 优先级链：静音 > 焦点 > always
const focusPresent = { at: base, away: false, sessionId: 's1' };
ck('quiet suppresses even with always', t.shouldNotifyNow(mk(23,0), focusPresent, true, 0, true, 's1') === false);
ck('snooze suppresses even with always', t.shouldNotifyNow(base + 1000, focusPresent, false, base + 60000, true, 's1') === false);
ck('always bypasses focus gate', t.shouldNotifyNow(base + 1000, focusPresent, false, 0, true, 's1') === true);
ck('focus present in-session suppresses', t.shouldNotifyNow(base + 1000, focusPresent, false, 0, false, 's1') === false);
ck('focus other session delivers', t.shouldNotifyNow(base + 1000, focusPresent, false, 0, false, 's2') === true);
ck('stale focus fail-open delivers', t.shouldNotifyNow(base + 1000, { at: 0, away: false, sessionId: 's1' }, false, 0, false, 's1') === true);

// 8. 类型可配（isTypeAllowed）
ck('type allowed null = all', t.isTypeAllowed('approval', null) === true);
ck('type allowed empty set = all', t.isTypeAllowed('error', new Set()) === true);
ck('type allowed in set', t.isTypeAllowed('approval', new Set(['approval', 'success'])) === true);
ck('type blocked not in set', t.isTypeAllowed('needs-input', new Set(['approval', 'success'])) === false);
// 2026-11-30 用户拍板新语义：custom = 只看 types（空数组 = 四类都不提醒）；all+空 = 全开。
ck('custom empty = none allowed', t.isTypeAllowed('success', new Set(), 'custom') === false);
ck('custom empty blocks every kind', ['success','approval','needs-input','error'].every(k => t.isTypeAllowed(k, new Set(), 'custom') === false));
ck('custom set allows member', t.isTypeAllowed('error', new Set(['error']), 'custom') === true);
ck('custom set blocks non-member', t.isTypeAllowed('success', new Set(['error']), 'custom') === false);
ck('custom null fails closed', t.isTypeAllowed('success', null, 'custom') === false);
ck('all + empty = every kind', ['success','approval','needs-input','error'].every(k => t.isTypeAllowed(k, new Set(), 'all') === true));
// 向后兼容：0.5.8 及更早没有 typesMode，非空 types 视作自定义白名单
ck('legacy non-empty whitelist still works', t.isTypeAllowed('success', new Set(['success']), 'all') === true && t.isTypeAllowed('error', new Set(['success']), 'all') === false);

// 9. per-event 音效（audioFor）
ck('audio success', t.audioFor('success') === 'Notification.IM');
ck('audio approval distinct', t.audioFor('approval') === 'Notification.Reminder');
ck('audio error distinct', t.audioFor('error') === 'Notification.Default');
ck('sound choices count 9', Array.isArray(t.SOUND_CHOICES) && t.SOUND_CHOICES.length === 9, String(t.SOUND_CHOICES && t.SOUND_CHOICES.length));
ck('sound choices include None', t.SOUND_CHOICES.includes('None'));
ck('default sounds all distinct', new Set(Object.values(t.DEFAULT_AUDIO_MAP)).size === 4, JSON.stringify(t.DEFAULT_AUDIO_MAP));
ck('audio unknown fallback', t.audioFor('weird') === 'Notification.IM');

// 10. 焦点抑制补发判定（修审计漏报）
const fp = { at: base, away: false, sessionId: 's1' };
ck('focus suppressed at in-session', t.isFocusSuppressed(base + 1000, fp, false, 0, false, 's1') === true);
ck('quiet not focus-suppressed (no catchup)', t.isFocusSuppressed(base + 1000, fp, true, 0, false, 's1') === false);
ck('snooze not focus-suppressed', t.isFocusSuppressed(base + 1000, fp, false, base + 60000, false, 's1') === false);
ck('always not focus-suppressed', t.isFocusSuppressed(base + 1000, fp, false, 0, true, 's1') === false);
ck('away not focus-suppressed', t.isFocusSuppressed(base + 1000, { at: base, away: true, sessionId: 's1' }, false, 0, false, 's1') === false);

// 11. 冷却窗语义（修审计 A/B）：错误类不被当作完成的高优先级标记由调用方保证（代码层移除）；
//     这里锁死 priorityOf 与 shouldSkipAsCompletion 的组合语义。
ck('error never skipped as completion', t.shouldSkipAsCompletion('error', 's1', base + 1000, base, 5000) === false);
ck('needs-input never skipped as completion', t.shouldSkipAsCompletion('needs-input', 's1', base + 1000, base, 5000) === false);

// 12. 重复出错冷却（2026-12-15 实证：单会话失败循环每秒多条错误通知）：
ck('repeated error suppressed within 60s', t.shouldSuppressRepeatedError('error', base, base + 59000) === true);
ck('repeated error allowed after 60s', t.shouldSuppressRepeatedError('error', base, base + 60000) === false);
ck('repeated error no history delivers', t.shouldSuppressRepeatedError('error', 0, base) === false);
ck('clock rollback fail-open delivers', t.shouldSuppressRepeatedError('error', base + 10000, base) === false);
ck('success never suppressed by error cooldown', t.shouldSuppressRepeatedError('success', base, base + 1000) === false);
ck('approval never suppressed by error cooldown', t.shouldSuppressRepeatedError('approval', base, base + 1000) === false);
// 签名：同报错只差时间戳/编号/大小写 → 同签名；不同报错 → 不同签名（不误吞）
ck('same error signature ignoring id/time noise',
  t.errorSignature({ title: '出错 · X', subtitle: '一轮工作失败', body: 'FAILED speak 123e4567-e89b at 2026-12-15T07:00:01Z retry 1200' })
  === t.errorSignature({ title: '出错 · X', subtitle: '一轮工作失败', body: 'failed speak abcdef99 at 2026-12-15T07:00:02Z retry 1201' }));
ck('different error bodies have different signatures',
  t.errorSignature({ title: '出错 · X', subtitle: '一轮工作失败', body: 'network timeout' })
  !== t.errorSignature({ title: '出错 · X', subtitle: '一轮工作失败', body: 'permission denied' }));
ck('different error codes have different signatures',
  t.errorSignature({ title: '出错 · RATE_LIMIT', subtitle: '一轮工作失败', body: 'slow down' })
  !== t.errorSignature({ title: '出错 · AUTH', subtitle: '一轮工作失败', body: 'slow down' }));
ck('errorSignature missing fields no throw', typeof t.errorSignature({}) === 'string');

console.log(`INTEGRATION TEST: ${fail} failed`);
process.exit(fail ? 1 : 0);
