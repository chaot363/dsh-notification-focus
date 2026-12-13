// origin: opencode-agent/hy4-flash-free | 2026-11-24T16:40:00+08:00 | 测试：通知文案格式化（去黑话/分层/截断）
process.env.DSH_NOTIFICATION_NO_TOAST = '1';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const pluginPath = resolve(here, '..', 'index.js');
const mod = await import('file://' + pluginPath.replace(/\\/g, '/'));

let fail = 0;
const ck = (n, ok, x) => { console.log((ok ? 'PASS' : 'FAIL') + '  ' + n + (x ? '  ' + x : '')); if (!ok) fail++; };

// 需要导出 formatApproval / formatCompletion
const fmt = mod.__test && mod.__test.format;
if (!fmt) {
  // 缺导出 = 契约被破坏：必须让测试失败，不能静默 exit(0) 假装通过（2026-12-13 复查）
  console.log('FAIL: __test.format not exported（测试应失败而不是跳过）')
  process.exit(1)
}

const a = fmt.formatApproval('pwsh', 'escalate sandbox to danger-full-access: 用户明确要求在桌面创建 Word 文件，桌面路径在会话工作区之外');
ck('approval title', a.title === '需要批准 · pwsh', JSON.stringify(a));
ck('approval subtitle is human', a.subtitle.includes('工作区外') && !a.subtitle.includes('escalate'), a.subtitle);
ck('approval body is fixed template', a.body.includes('桌面') && !a.body.includes('escalate'), a.body);

const a2 = fmt.formatApproval('Write', 'some other reason without prefix');
ck('approval no-prefix fallback', a2.subtitle.length > 0 && a2.body.includes('some other reason'), JSON.stringify(a2));

// 用户真机反馈的流水账：黑话 + 长路径 + "你再次要求提权" → 应输出固定模板，无黑话无路径
const a2b = fmt.formatApproval('pwsh', 'escalate sandbox to danger-full-access: 你再次要求提权：需要写到工作区之外的桌面 C:\\Users\\Lenovo\\Desktop，所以要一次 danger-full-access 批准。');
ck('approval no jargon', !/danger|提权|批准|escalat/i.test(a2b.body), a2b.body);
ck('approval no raw path', !a2b.body.includes('Users') && !a2b.body.includes('Desktop\\'), a2b.body);
ck('approval fixed desktop template', a2b.body.includes('桌面'), a2b.body);

const long = 'x'.repeat(300);
const a3 = fmt.formatApproval('Bash', 'escalate sandbox to danger-full-access: ' + long);
ck('approval truncates body', a3.body.length <= 121, String(a3.body.length));

const c = fmt.formatCompletion('我的会话', '已生成 4 张图并写入 docs 目录');
ck('completion title', c.title.includes('任务完成') && c.title.includes('我的会话'), JSON.stringify(c));
ck('completion body', c.body.includes('生成'), c.body);

// needs-input（W2）：普通提问 / 计划审阅 / 选项列表
const q = fmt.formatNeedsInput('研究会话', [{ question: '用哪种方案？', options: [{ label: '方案 A' }, { label: '方案 B' }] }], 'ask_user_question', false);
ck('needs-input title', q.title.includes('等你回答') && q.title.includes('研究会话'), JSON.stringify(q));
ck('needs-input subtitle', q.subtitle.includes('等你输入'), q.subtitle);
ck('needs-input body has question+options', q.body.includes('哪种方案') && q.body.includes('方案 A'), q.body);
const qp = fmt.formatNeedsInput('研究会话', [{ question: '# 实施计划\n第一步' }], 'exit_plan_mode', true);
ck('needs-input plan subtitle', qp.subtitle.includes('审阅'), qp.subtitle);
ck('needs-input plan strips heading', !qp.body.includes('#'), qp.body);
const qe = fmt.formatNeedsInput('无问题会话', [], 'ask_user_question', false);
ck('needs-input empty fallback', qe.body.includes('回到 DSH'), qe.body);

// turn/end 问题（W2）：error 按 code / max-tokens / blocked / aborted-hook / 未知 kind
const e = fmt.formatTurnProblem({ kind: 'error', error: { code: 'AUTH', message: 'invalid credential' } }, '会话X', 'draft text');
ck('problem error title uses code', e.title.includes('出错') && e.title.includes('AUTH'), JSON.stringify(e));
ck('problem error body uses message', e.body.includes('invalid credential'), e.body);
const eu = fmt.formatTurnProblem({ kind: 'error', error: { code: 'UNKNOWN', message: '登录态已过期，请重新登录' } }, '我的会话', '');
ck('problem error UNKNOWN uses session title', eu.title.includes('我的会话') && !eu.title.includes('UNKNOWN'), JSON.stringify(eu));
ck('problem error UNKNOWN keeps message', eu.body.includes('登录态已过期'), eu.body);
const m = fmt.formatTurnProblem({ kind: 'max-tokens' }, '会话X', '');
ck('problem max-tokens', m.title.includes('Token') && m.subtitle.includes('上限'), JSON.stringify(m));
const b = fmt.formatTurnProblem({ kind: 'blocked' }, '会话X', '等待外部资源');
ck('problem blocked body', b.body.includes('等待外部资源'), b.body);
const ab = fmt.formatTurnProblem({ kind: 'aborted', reason: { kind: 'hook', reason: 'deepseek-account/signed-out' } }, '会话X', '');
ck('problem aborted hook', ab.body.includes('signed-out'), ab.body);
const unk = fmt.formatTurnProblem({ kind: 'future-kind' }, '会话X', '');
ck('problem unknown fail-open', unk.title.includes('需要你关注'), JSON.stringify(unk));
const trunc = fmt.formatTurnProblem({ kind: 'error', error: { code: 'X', message: 'z'.repeat(300) } }, '会话X', '');
ck('problem truncates body', trunc.body.length <= 141, String(trunc.body.length));

// 呈现统一（P1）：sanitize 去 emoji/markdown/换行
const san = mod.__test && mod.__test.sanitizeForToast;
ck('sanitize exported', typeof san === 'function');
if (typeof san === 'function') {
  const dirty = '\uD83C\uDFCB\uFE0F **周三A(11-25)** \u2014 原定11:45\r\n- 热身 \u2192 主训练\r\n\n团体课 55cm';
  const clean = san(dirty);
  ck('sanitize removes emoji', !/[\uD83C-\uDBFF\uD83D]/.test(clean), clean);
  ck('sanitize removes markdown', !clean.includes('**') && !clean.includes(' - '), clean);
  ck('sanitize flattens newlines', !clean.includes('\n') && !clean.includes('\r'), clean);
  ck('sanitize keeps CJK text', clean.includes('周三A') && clean.includes('主训练'), clean);
  const c2 = fmt.formatCompletion('健身会话', dirty);
  ck('completion body sanitized', !c2.body.includes('\uD83C\uDFCB') && !c2.body.includes('**'), c2.body);
}

// 子代理过滤（W1）
const sub = mod.__test && mod.__test.isSubagent;
ck('isSubagent exported', typeof sub === 'function');
if (typeof sub === 'function') {
  ck('subagent by origin', sub({ header: { origin: 'subagent' } }) === true);
  ck('subagent by depth', sub({ header: { delegationDepth: 2 } }) === true);
  ck('main session not subagent', sub({ header: { origin: undefined, delegationDepth: 0 } }) === false);
  ck('missing header not subagent', sub({}) === false);
}

console.log(`FORMAT TEST: ${fail} failed`);
process.exit(fail ? 1 : 0);
