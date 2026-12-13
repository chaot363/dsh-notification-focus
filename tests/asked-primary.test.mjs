// origin: opencode-agent/hy4-flash-free | 2026-11-24T10:06:00+08:00 | 回归测试：answerer 被截胡时 approval/asked 仍能独立触发通知
// 运行：node plugins/dsh-notification/tests/asked-primary.test.mjs
// 背景：内置 answerer（remote 桥接/ACP/UI）会截胡 approval/request waterfall（返回 outcome 不 next），
//       后注册的 answerer 收不到。真机修复后，审批通知改由 durable 的 approval/asked 事件触发。
process.env.DSH_NOTIFICATION_NO_TOAST = '1';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import './_test-env.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const pluginPath = resolve(here, '..', 'index.js');

const handlers = {};
let stateHandler = null;
const ctx = {
  on: (e, fn) => { handlers[e] = fn; return () => {}; },
  effect: (fn) => { fn(); return () => {}; },
  logger: { warn() {}, error() {}, info() {} },
  webServer: { register: (r) => { if (r.path === '/api/dsh-notify/state') stateHandler = r.handler; return () => {}; } },
  connection: { requestRejection: () => undefined },
};
const mod = await import('file://' + pluginPath.replace(/\\/g, '/'));
mod.apply(ctx);
function getState() { let b = ''; stateHandler({ method: 'GET', headers: {} }, { statusCode: 0, setHeader() {}, end(x) { b = x || ''; } }); return JSON.parse(b); }
function fireSession(type, data) { handlers['session/event']({ id: 'sess-1', header: { title: 'S' } }, { type, data }); }

let fail = 0;
const ck = (n, ok, x) => { console.log((ok ? 'PASS' : 'FAIL') + '  ' + n + (x ? '  ' + x : '')); if (!ok) fail++; };

// answerer NOT invoked (pre-empted). Only durable asked event arrives.
fireSession('approval/asked', { id: 'UUID-9', callId: 'c9', toolName: 'Bash', reason: 'escalate sandbox to danger-full-access: create docx on desktop' });
let st = getState();
ck('asked alone creates pending', st.approvals.length === 1, JSON.stringify(st.approvals));
ck('pending has sessionId', st.approvals[0]?.sessionId === 'sess-1');
ck('pending has askedId', st.approvals[0]?.askedId === 'UUID-9');
ck('pending reason kept', (st.approvals[0]?.reason || '').includes('danger-full-access'));

fireSession('approval/decided', { id: 'UUID-9', outcome: 'allowed-once' });
st = getState();
ck('decided removes pending', st.approvals.length === 0);

console.log(`ASKED PRIMARY TEST: ${fail} failed`);
process.exit(fail ? 1 : 0);
