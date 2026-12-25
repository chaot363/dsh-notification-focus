# Security Policy / 安全策略

## English

### Supported versions

| Version | Supported |
|---|---|
| `0.7.0` (current) | ✅ |
| `< 0.6.2` | ❌ (DSH 0.2.x line; upgrade to `0.7.0` with DSH Desktop `>=0.3.0-rc.1`) |

### Security model

- **No administrator rights, HKCU-only registry writes.** When reusing an existing DSH notification identity, the plugin does not modify DSH's own system settings. When self-registering, it writes only under `HKCU`, plus a Start Menu shortcut and an install marker. It never writes to HKLM and never requests elevation.
- **Zero external network calls.** There are no outbound HTTP requests, telemetry, or remote endpoints. The plugin's only `fetch` targets DSH's own local plugin routes (same origin), and local HTTP routes are authenticated.
- **Local file scope only.** Settings, history and the install marker live in `%LOCALAPPDATA%\dsh-notification`; delivery scripts and logs live in `%TEMP%`. Custom audio is a local file validated by extension, size (≤ 25 MB), header bytes and symlink rejection.
- **Approval actions are opt-in and never bypass DSH.** `approvalButtons` defaults to `false` and `approveEnabled` defaults to `false`. The advanced "Approve once" button appears only when a command preview exists, uses a **single-use token valid for at most 120 seconds bound to the actual tool call and its arguments**, and **never calls `ctx.approval.decide` or `ctx.approval.request`**. The "Reject" token is also single-use (30 minutes). DSH's in-app approval card remains authoritative.
- **Known token exposure trade-off.** Because "Approve once" tokens travel in the notification payload, they are stored by Windows in notification records; a process running under the same user account with equal rights could read and replay one within its 120-second lifetime. This is exactly why the feature is off by default and why important approvals should be confirmed in the DSH card.
- **Minimised toast content.** Completion toasts contain only a short, sanitized excerpt of the reply (≤ 140 Unicode codepoints, with emoji, markdown emphasis and illegal XML characters stripped) — never full raw transcripts. This is a display limit, not a secret-redaction guarantee.
- **Scrubbed diagnostics.** Export Diagnostics and `diagnose.ps1` remove user paths and do not include notification bodies or session ids.

### Reporting a vulnerability

**Please do not open a public issue for a security vulnerability.** Use GitHub's private [Security Advisory](https://github.com/chaot363/dsh-notification-focus/security/advisories/new) reporting flow, or contact the maintainer privately through GitHub. Include:

- Affected plugin version and DSH Desktop version, plus Windows build.
- A concise description of the impact and reproduction steps.
- Any sanitized diagnostic output — **remove personal paths, email addresses, session ids and tokens before sharing**.

You should receive an acknowledgement and a fix timeline once the report is triaged.

---

## 简体中文

### 支持版本

| 版本 | 是否支持 |
|---|---|
| `0.7.0`（当前） | ✅ |
| `< 0.6.2` | ❌（DSH 0.2.x 系列；请升级到 `0.7.0` 并搭配 DSH Desktop `>=0.3.0-rc.1`） |

### 安全模型

- **无需管理员权限，注册表仅写 `HKCU`。** 复用已有的 DSH 通知身份时不会改动 DSH 自身的系统设置；自行注册时只写 `HKCU`，外加开始菜单快捷方式与安装标记。不写 HKLM，不请求提权。
- **零外部联网。** 无对外 HTTP 请求、无遥测、无远端端点。唯一的 `fetch` 指向 DSH 自身的本地插件路由（同源），本地路由带鉴权。
- **仅操作本地文件。** 设置、历史和安装标记位于 `%LOCALAPPDATA%\dsh-notification`；投递脚本与日志位于 `%TEMP%`。自定义音频必须是本地文件，且通过扩展名、大小（≤ 25 MB）、文件头魔数与符号链接拒绝校验。
- **审批操作需手动开启，绝不绕过 DSH。** `approvalButtons` 默认 `false`，`approveEnabled` 默认 `false`。高级「批准一次」按钮仅在存在命令预览时出现，使用**一次性、最多 120 秒、绑定真实工具调用及其参数的令牌**，且**绝不调用 `ctx.approval.decide` 或 `ctx.approval.request`**。「拒绝」令牌同样一次性（30 分钟）。DSH 应用内审批卡片仍是权威流程。
- **已知令牌暴露取舍。** 「批准一次」令牌随通知载荷传递，会被 Windows 写入通知记录；同账号下同等权限的进程理论上可在 120 秒有效期内读取并重放。这正是该功能默认关闭、重要审批仍建议在 DSH 卡片内确认的原因。
- **精简通知内容。** 任务完成通知只包含一小段经过清洗的回复摘要（≤ 140 个 Unicode 码点，剔除表情符号、Markdown 强调符与非法 XML 字符），绝不包含完整原始对话；这是展示层面的长度限制，并非额外的敏感信息脱敏保证。
- **脱敏诊断。** 导出诊断与 `diagnose.ps1` 会清除用户路径，不包含通知正文与会话 id。

### 如何报告安全问题

**请不要在公开 Issue 中披露安全漏洞。** 请使用 GitHub 私密的 [Security Advisory](https://github.com/chaot363/dsh-notification-focus/security/advisories/new) 报告入口，或通过 GitHub 私下联系维护者。报告请包含：

- 受影响的插件版本、DSH Desktop 版本与 Windows 构建号。
- 影响说明与简要复现步骤。
- 必要的脱敏诊断输出 —— **分享前请删除个人路径、邮箱地址、会话 id 与令牌**。

报告经确认后，维护者会给出受理反馈与修复时间安排。
