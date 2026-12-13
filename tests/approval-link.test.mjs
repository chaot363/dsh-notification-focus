// origin: opencode-agent/hy4-flash-free | 2026-11-24T02:22:00+08:00 | 回归测试：approval asked/request/decided 的 key 关联链
// 运行：node plugins/dsh-notification/tests/approval-link.test.mjs
// 证明：request(callId) -> asked(callId+id) -> decided(id) 正确关联与清理。
// 背景：审核发现 approval/asked.id(UUID) 与 approval/request.callId 是两个字段，
//       用错 key 会导致浮窗补不上 sessionId、审批已决也不消失——本测试锁死此 bug。
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import './_test-env.mjs';

// 测试时跳过真实 toast（避免弹窗污染）；必须在 import 插件前设置
process.env.DSH_NOTIFICATION_NO_TOAST = '1';

const here = dirname(fileURLToPath(import.meta.url));
const pluginPath = resolve(here, '..', 'index.js');

const handlers = {};
let stateHandler = null;
const ctx = {
  // 多个 answerer 必须存成数组：之前用对象覆盖导致 prepend 的否决 handler 从未被测试执行
  on: (e, fn) => { (handlers[e] ||= []).push(fn); return () => {}; },
  effect: (fn) => { fn(); return () => {}; },
  logger: { warn() {}, error() {}, info() {} },
  webServer: {
    register: (r) => {
      if (r.path === '/api/dsh-notify/state') stateHandler = r.handler
      return () => {}
    },
  },
  connection: { requestRejection: () => undefined },
};
const mod = await import('file://' + pluginPath.replace(/\\/g, '/'));
mod.apply(ctx);

function getState() {
  let body = '';
  const res = { statusCode: 0, setHeader() {}, end(b) { body = b || ''; } };
  stateHandler({ method: 'GET', headers: {} }, res);
  return JSON.parse(body);
}
function fire(event, data) {
  for (const fn of handlers['session/event'] || []) fn({ id: 'sess-1', header: { title: 'S' } }, { type: event, data });
}
async function waterfallRequest(req, downstream = 'allowed-once') {
  const hs = handlers['approval/request'] || [];
  let i = 0;
  const next = async () => (i < hs.length ? hs[i++](req, next) : downstream);
  return next();
}

let fail = 0;
function ck(name, ok, extra) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (extra ? '  ' + extra : ''));
  if (!ok) fail++;
}

await waterfallRequest({ callId: 'c1', toolName: 'Bash', reason: 'delete env' });
let st = getState();
ck('request -> 1 pending', st.approvals.length === 1, JSON.stringify(st.approvals));

fire('approval/asked', { id: 'UUID-1', callId: 'c1', toolName: 'Bash', reason: 'delete env' });
st = getState();
ck('asked links by callId, sets askedId', st.approvals[0]?.askedId === 'UUID-1', JSON.stringify(st.approvals[0]));
ck('asked sets sessionId', st.approvals[0]?.sessionId === 'sess-1');

fire('approval/decided', { id: 'UUID-1', outcome: 'allowed-once' });
st = getState();
ck('decided removes pending by askedId', st.approvals.length === 0, JSON.stringify(st.approvals));

await waterfallRequest({ toolName: 'Write', reason: 'edit file' });
fire('approval/asked', { id: 'UUID-2', toolName: 'Write' });
st = getState();
ck('missing callId falls back to toolName', st.approvals[0]?.sessionId === 'sess-1' && st.approvals[0]?.askedId === 'UUID-2');

console.log(`APPROVAL LINK TEST: ${fail} failed`);
process.exit(fail ? 1 : 0);
