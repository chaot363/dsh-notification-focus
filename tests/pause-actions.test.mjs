// origin: opencode-agent/hy4-flash-free | 2026-11-26T11:30:00+08:00 | 测试：暂停按钮核心（白名单/令牌重放/XML 转义/动作文件/off 语义）
process.env.DSH_NOTIFICATION_NO_TOAST = '1';

// 运行：node plugins/dsh-notification/tests/pause-actions.test.mjs
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const modPath = resolve(here, '..', 'pause-actions.js');
const p = await import('file://' + modPath.replace(/\\/g, '/'));

let fail = 0;
const ck = (n, ok, x) => { console.log((ok ? 'PASS' : 'FAIL') + '  ' + n + (x ? '  ' + x : '')); if (!ok) fail++; };
const U = (op, m, t) => 'dshnotify://act?op=' + op + (m === null ? '' : '&m=' + m) + '&t=' + (t || 'TOKEN1234567890AB');

// ---- 1. 默认关闭（env 门控）----
ck('gate default off', p.isPauseButtonsEnabled({}) === false);
ck('gate off with 0', p.isPauseButtonsEnabled({ DSH_NOTIFICATION_PAUSE_BUTTONS: '0' }) === false);
ck('gate on with 1', p.isPauseButtonsEnabled({ DSH_NOTIFICATION_PAUSE_BUTTONS: '1' }) === true);

// ---- 2. URL 解析 ----
const parsed = p.parseActionUrl(U('snooze', 10));
ck('parse snooze op', parsed.op === 'snooze', JSON.stringify(parsed));
ck('parse snooze minutes number', parsed.minutes === 10, JSON.stringify(parsed));
ck('parse snooze token', parsed.token === 'TOKEN1234567890AB');
ck('parse wrong scheme rejected', p.parseActionUrl('https://act?op=snooze&m=10&t=TOKEN1234567890AB') === null);
ck('parse no query rejected', p.parseActionUrl('dshnotify://act') === null);
ck('parse query decode', p.parseQuery('op=snooze&x=a%26b').x === 'a&b');

// ---- 3. 非法 op ----
ck('bad op rejected', p.validateAction(p.parseActionUrl(U('evil', 10))).reason === 'bad-op');
ck('empty op rejected', p.validateAction(p.parseActionUrl(U('', 10))).reason === 'bad-op');
ck('missing op rejected', p.validateAction(p.parseActionObject({ m: 10, t: 'TOKEN1234567890AB' })).reason === 'bad-op');

// ---- 4. 非法 minutes ----
for (const bad of [15, 9999, 'abc', '-5', '10.5']) {
  ck('bad minutes ' + bad + ' rejected', p.validateAction(p.parseActionUrl(U('snooze', bad))).reason === 'bad-minutes');
}
ck('missing minutes rejected', p.validateAction(p.parseActionUrl(U('snooze', null))).reason === 'bad-minutes');
for (const good of p.ALLOWED_MINUTES) {
  const r = p.validateAction(p.parseActionUrl(U('snooze', good)));
  ck('allowed minutes ' + good, r.ok === true && r.action.minutes === good, JSON.stringify(r));
}

// ---- 5. off / on 语义（不携带 minutes，不设置 snoozeUntil）----
const offParsed = p.parseActionUrl(U('off', null));
const offRes = p.validateAction(offParsed);
ck('off op accepted', offRes.ok === true && offRes.action.op === 'off', JSON.stringify(offRes));
ck('off has null minutes', offRes.action.minutes === null);
ck('off url has no m=', !p.buildActionUrl({ op: 'off', token: 'TOKEN1234567890AB' }).includes('m='));
const onRes = p.validateAction(p.parseActionUrl(U('on', null)));
ck('on op accepted', onRes.ok === true && onRes.action.op === 'on' && onRes.action.minutes === null);
ck('off file JSON accepted', p.validateAction({ op: 'off', minutes: null, token: 'TOKEN1234567890AB' }).ok === true);
ck('buildActionUrl rejects bad op', (() => { try { p.buildActionUrl({ op: 'rm', token: 'TOKEN1234567890AB' }); return false } catch (e) { return e instanceof RangeError } })());
ck('buildActionUrl rejects bad minutes', (() => { try { p.buildActionUrl({ op: 'snooze', minutes: 15, token: 'TOKEN1234567890AB' }); return false } catch (e) { return e instanceof RangeError } })());

// ---- 6. 一次性令牌：重放、过期、未知、形状 ----
const T0 = 1000000;
let calls = 0;
const verifier = p.createTokenVerifier({ now: () => T0 + calls * 1000, random: () => 'fixedtoken000001', ttlMs: 5 * 60 * 1000 });
const token = verifier.issue();
ck('token has whitelist shape', /^[A-Za-z0-9_-]{16,128}$/.test(token), token);
ck('token exactly 16 accepted', p.validateAction({ op: 'off', token: 'A'.repeat(16) }).ok === true);
ck('token 15 rejected', p.validateAction({ op: 'off', token: 'A'.repeat(15) }).reason === 'bad-token');
ck('token exactly 128 accepted', p.validateAction({ op: 'off', token: 'A'.repeat(128) }).ok === true);
ck('token 129 rejected', p.validateAction({ op: 'off', token: 'A'.repeat(129) }).reason === 'bad-token');
const first = p.validateAction(p.parseActionUrl(U('snooze', 10, token)), { verifier, now: T0 });
ck('token first use ok', first.ok === true, JSON.stringify(first));
const replay = p.validateAction(p.parseActionUrl(U('snooze', 10, token)), { verifier, now: T0 + 1 });
ck('token replay rejected', replay.ok === false && replay.reason === 'bad-token', JSON.stringify(replay));
ck('verifier size drained', verifier.size() === 0);
const expVerifier = p.createTokenVerifier({ now: () => T0, random: () => 'expiringtoken0002', ttlMs: 1000 });
const expToken = expVerifier.issue();
ck('token expired rejected', expVerifier.consume(expToken, T0 + 1001) === false);
const freshVerifier = p.createTokenVerifier({ now: () => T0, random: () => 'freshtoken000003', ttlMs: 1000 });
const freshToken = freshVerifier.issue();
ck('token valid before ttl', freshVerifier.consume(freshToken, T0 + 999) === true);
ck('unknown token rejected', p.createTokenVerifier({ now: () => T0 }).consume('unknown-token-99', T0) === false);
ck('short token shape rejected', p.validateAction({ op: 'off', token: 'abc' }).reason === 'bad-token');
ck('no verifier valid shape ok', p.validateAction({ op: 'off', token: 'TOKEN1234567890AB' }).ok === true);

// ---- 7. XML 转义（SecurityElement::Escape 语义）----
ck('escape amp first', p.securityElementEscape('a&b<c>d"e\'f') === 'a&amp;b&lt;c&gt;d&quot;e&apos;f', p.securityElementEscape('a&b<c>d"e\'f'));
const evilLabel = 'A&B"<\' >';
const evilXml = p.formatActionXml([{
  op: 'off', minutes: null, label: evilLabel,
  arguments: 'dshnotify://act?op=off&t=TOKEN1234567890AB', activationType: 'protocol',
}]);
ck('xml escapes label', evilXml.includes('A&amp;B&quot;&lt;&apos; &gt;'), evilXml);
ck('xml escapes url ampersand', evilXml.includes('op=off&amp;t=TOKEN1234567890AB'), evilXml);
ck('xml has no raw ampersand', !/&(?!amp;|lt;|gt;|quot;|apos;)/.test(evilXml), evilXml);

// ---- 8. 动作对象 → <actions> XML ----
const acts = p.buildToastActions({ token: 'TOKEN1234567890AB' });
ck('default 5 buttons', acts.length === 5, String(acts.length));
ck('default last is off', acts[4].op === 'off' && acts[4].minutes === null, JSON.stringify(acts[4]));
ck('all protocol activation', acts.every(a => a.activationType === 'protocol'));
const xml = p.formatActionXml(acts);
ck('xml opens and closes', xml.startsWith('<actions>') && xml.trimEnd().endsWith('</actions>'), xml.slice(0, 40));
ck('xml has 5 actions', (xml.match(/<action /g) || []).length === 5);
ck('xml first has escaped m=10', xml.includes('op=snooze&amp;m=10&amp;t=TOKEN1234567890AB'), xml);
ck('xml off without m=', (xml.match(/op=off&amp;t=/g) || []).length === 1);
ck('format caps at 5', (p.formatActionXml(Array.from({ length: 8 }, () => acts[0])).match(/<action /g) || []).length === 5);
ck('format rejects bad op', p.formatActionXml([{ op: 'evil', arguments: 'x', label: 'x' }]) === '');
ck('format rejects bad minutes', p.formatActionXml([{ op: 'snooze', minutes: 15, arguments: 'x', label: 'x' }]) === '');
ck('format empty input', p.formatActionXml([]) === '' && p.formatActionXml(null) === '');
const twelve = p.buildToastActions({ token: 'TOKEN1234567890AB', durations: [10, 30, 60, 120, 720], includeOff: false });
ck('720 duration available', twelve.length === 5 && twelve[4].minutes === 720 && twelve[4].label === '12 小时', JSON.stringify(twelve[4]));
ck('invalid token yields no buttons', p.buildToastActions({ token: 'x' }).length === 0);

// ---- 9. 动作文件路径约定 ----
const fakeTemp = join('X:', 'Tmp');
ck('action file path', p.actionFilePath({ temp: fakeTemp }) === join(fakeTemp, 'dsh-notify-action.json'), p.actionFilePath({ temp: fakeTemp }));
ck('action temp path has pid', p.actionTempFilePath({ temp: fakeTemp, pid: 4242 }) === join(fakeTemp, 'dsh-notify-action.json.tmp.4242'), p.actionTempFilePath({ temp: fakeTemp, pid: 4242 }));

// ---- 10. 动作文件 JSON 通道（含重放）----
const fileJson = JSON.stringify({ v: 1, op: 'snooze', minutes: 30, token: 'TOKEN1234567890AB', ts: T0 });
const fileParsed = p.parseActionFile(fileJson);
ck('file parse normalizes', fileParsed.op === 'snooze' && fileParsed.minutes === 30 && fileParsed.token === 'TOKEN1234567890AB', JSON.stringify(fileParsed));
ck('file parse malformed null', p.parseActionFile('{bad') === null);
ck('file parse oversized null', p.parseActionFile('x'.repeat(2049)) === null);
const fv = p.createTokenVerifier({ now: () => T0, random: () => 'filetoken0000001' });
const ft = fv.issue();
const fileRes = p.validateActionFile(JSON.stringify({ op: 'snooze', minutes: 60, token: ft }), { verifier: fv, now: T0 });
ck('file validate ok', fileRes.ok === true, JSON.stringify(fileRes));
const fileReplay = p.validateActionFile(JSON.stringify({ op: 'snooze', minutes: 60, token: ft }), { verifier: fv, now: T0 });
ck('file replay rejected', fileReplay.ok === false && fileReplay.reason === 'bad-token', JSON.stringify(fileReplay));

console.log(`PAUSE ACTIONS TEST: ${fail} failed`);
process.exit(fail ? 1 : 0);
