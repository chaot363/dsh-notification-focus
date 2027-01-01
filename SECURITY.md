# Security Policy / 安全策略

## English

### Supported versions

| Version | Supported |
|---|---|
| `0.7.x` (current; release install pin `0.7.5`) | ✅ |
| `0.6.x` and earlier | ❌ (unsupported; upgrade to `0.7.x` with DSH Desktop `>=0.3.0-rc.1`) |

### Security model

- **No administrator rights, HKCU-only registry writes on Windows.** When reusing an existing DSH notification identity, the plugin does not modify DSH's own system settings. When self-registering on Windows, it writes only under `HKCU`, plus a Start Menu shortcut and an install marker. It never writes to HKLM and never requests elevation. macOS and Linux use no registry.
- **Zero network calls by default; outbound HTTPS requests happen only when you explicitly enable and configure a Webhook.** There is no telemetry or remote endpoint by default. The plugin's only default `fetch` targets DSH's own local plugin routes (same origin), and local HTTP routes are authenticated. The single opt-in exception is the optional away-from-desk metadata-only Webhook (off by default): 12 templates, 3 triggers, single-source public-HTTPS + SSRF validation (`webhook-contract.js`, `redirect: 'error'`), bounded retries/backoff, `dropped` observability, optional safe custom headers (up to 8, forbidden/hop-by-hop names rejected), an optional custom JSON template for `generic`, non-sensitive telemetry counters only, and it never sends raw chat/model text.
- **Local file scope only, cross-platform state directories.** Settings and the install marker live in the platform state folder — `%LOCALAPPDATA%\dsh-notification\` on Windows, `~/Library/Application Support/dsh-notification/` on macOS, `${XDG_CONFIG_HOME:-~/.config}/dsh-notification/` on Linux. History lives in the same folder on Windows and in `$XDG_DATA_HOME/dsh-notification/` (`~/.local/share/dsh-notification/`) on macOS and Linux. Delivery scripts and logs live under the temp directory on Windows (`%TEMP%`). Custom audio is a local file validated by extension (8 supported formats: `.wav`, `.mp3`, `.m4a`, `.wma`, `.aac`, `.flac`, `.ogg`, `.opus`; on Windows `.ogg`/`.opus` playback depends on installed system codecs), size (≤ 25 MB), header bytes and symlink rejection.
- **Approval actions are opt-in and never bypass DSH.** `approvalButtons` defaults to `false` and `approveEnabled` defaults to `false`. The advanced "Approve once" button appears only when a command preview exists, uses a **single-use token valid for at most 120 seconds bound to the actual tool call and its arguments**, and **never calls `ctx.approval.decide` or `ctx.approval.request`**. The "Reject" token is also single-use (30 minutes). Linux L8 D-Bus approval actions are opt-in and default off, enabled only when the notification daemon advertises the `actions` capability. DSH's in-app approval card remains authoritative.
- **Known token exposure trade-off.** Because "Approve once" tokens travel in the notification payload, they are stored by Windows in notification records (and may be exposed to the desktop notification daemon on Linux when L8 actions are enabled); a process running under the same user account with equal rights could read and replay one within its 120-second lifetime. This is exactly why the feature is off by default and why important approvals should be confirmed in the DSH card.
- **Minimised toast content.** Completion toasts contain only a short, sanitized excerpt of the reply (≤ 140 Unicode codepoints, with emoji, markdown emphasis and illegal XML characters stripped) — never full raw transcripts. This is a display limit, not a secret-redaction guarantee.
- **Scrubbed diagnostics and backups.** Export Diagnostics, `/export`, `/report` and the guided `#3`/`#4` troubleshooting card's one-click scrubbed diagnostic report remove Windows and POSIX user paths (`C:\Users\<name>`, `%USERPROFILE%`, `/Users/<name>`, `/home/<name>`) and scrub `errorTail` (URLs/credentials/assignment-style secrets), and never include notification bodies or session ids. All sensitive Webhook fields — `webhookUrl`, `webhookEnabled`, `webhookSecret`, `webhookCustomHeaders`, `webhookCustomTemplate`, and multi-target `webhookTargets` — as well as local workspace path rules (`mutedWorkspaces` / `workspaceRules`) are automatically stripped from config backups/exports/imports and diagnostics (reports expose only non-sensitive flags such as `signed=yes`, `customHeaders=N`, `customTemplate=yes`).

### Reporting a vulnerability

**Please do not open a public issue for a security vulnerability.** Use GitHub's private [Security Advisory](https://github.com/chaot363/dsh-notification-focus/security/advisories/new) reporting flow, or contact the maintainer privately through GitHub. Include:

- Affected plugin version, DSH Desktop version (`>=0.3.0-rc.1`), and OS & version (Windows / macOS / Linux).
- A concise description of the impact and reproduction steps.
- Any sanitized diagnostic output — **remove personal paths, email addresses, session ids and tokens before sharing**.

You should receive an acknowledgement and a fix timeline once the report is triaged.

---

## 简体中文

### 支持版本

| 版本 | 是否支持 |
|---|---|
| `0.7.x`（当前；发布安装固定 `0.7.5`） | ✅ |
| `0.6.x` 及更早 | ❌（不再支持；请升级到 `0.7.x` 并搭配 DSH Desktop `>=0.3.0-rc.1`） |

### 安全模型

- **无需管理员权限，Windows 注册表仅写 `HKCU`。** 复用已有的 DSH 通知身份时不会改动 DSH 自身的系统设置；在 Windows 自行注册时只写 `HKCU`，外加开始菜单快捷方式与安装标记。不写 HKLM，不请求提权。macOS 与 Linux 不写注册表。
- **默认零网络调用；只有在你显式启用并配置 Webhook 时才会发出公网 HTTPS 请求。** 默认无遥测、无远端端点。插件默认唯一的 `fetch` 指向 DSH 自身的本地插件路由（同源），本地路由带鉴权。唯一可选的例外是默认关闭的离席元数据 Webhook：12 种模板、3 种触发条件、单源公网 HTTPS + SSRF 校验（`webhook-contract.js`、`redirect: 'error'`）、有界重试/退避、`dropped` 可观测性、可选安全自定义请求头（最多 8 个，拒绝禁用/逐跳头）、仅限 `generic` 的自定义 JSON 模板、只暴露非敏感遥测计数器，且绝不发送原始对话/模型正文。
- **仅操作本地文件，跨平台状态目录。** 设置与安装标记位于平台状态目录 —— Windows `%LOCALAPPDATA%\dsh-notification\`、macOS `~/Library/Application Support/dsh-notification/`、Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification/`；历史在 Windows 同目录，在 macOS 与 Linux 位于 `$XDG_DATA_HOME/dsh-notification/`（默认 `~/.local/share/dsh-notification/`）。投递脚本与日志在 Windows 临时目录 `%TEMP%`。自定义音频必须是本地文件，且通过扩展名（支持 8 种格式：`.wav`、`.mp3`、`.m4a`、`.wma`、`.aac`、`.flac`、`.ogg`、`.opus`；Windows 上 `.ogg`/`.opus` 播放取决于系统已装编解码器）、大小（≤ 25 MB）、文件头魔数与符号链接拒绝校验。
- **审批操作需手动开启，绝不绕过 DSH。** `approvalButtons` 默认 `false`，`approveEnabled` 默认 `false`。高级「批准一次」按钮仅在存在命令预览时出现，使用**一次性、最多 120 秒、绑定真实工具调用及其参数的令牌**，且**绝不调用 `ctx.approval.decide` 或 `ctx.approval.request`**。「拒绝」令牌同样一次性（30 分钟）。Linux L8 D-Bus 审批动作需手动开启且默认关闭，仅在通知守护进程声明 `actions` 能力时启用。DSH 应用内审批卡片仍是权威流程。
- **已知令牌暴露取舍。** 「批准一次」令牌随通知载荷传递，会被 Windows 写入通知记录（启用 Linux L8 动作时也可能暴露给桌面通知守护进程）；同账号下同等权限的进程理论上可在 120 秒有效期内读取并重放。这正是该功能默认关闭、重要审批仍建议在 DSH 卡片内确认的原因。
- **精简通知内容。** 任务完成通知只包含一小段经过清洗的回复摘要（≤ 140 个 Unicode 码点，剔除表情符号、Markdown 强调符与非法 XML 字符），绝不包含完整原始对话；这是展示层面的长度限制，并非额外的敏感信息脱敏保证。
- **脱敏诊断与备份。** 导出诊断、`/export`、`/report` 以及 `#3`/`#4` 引导式排查卡片的一键脱敏诊断报告会移除 Windows 与 POSIX 用户路径（`C:\Users\<name>`、`%USERPROFILE%`、`/Users/<name>`、`/home/<name>`）并脱敏 `errorTail`（URL/凭据/赋值式密钥），不包含通知正文与会话 id。全部敏感 Webhook 字段 —— `webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate` 及多目标 `webhookTargets` —— 以及本地工作区路径规则（`mutedWorkspaces` / `workspaceRules`）都会从配置备份/导出/导入与诊断中自动剥离（报告只显示 `signed=yes`、`customHeaders=N`、`customTemplate=yes` 等非敏感标记）。

### 如何报告安全问题

**请不要在公开 Issue 中披露安全漏洞。** 请使用 GitHub 私密的 [Security Advisory](https://github.com/chaot363/dsh-notification-focus/security/advisories/new) 报告入口，或通过 GitHub 私下联系维护者。报告请包含：

- 受影响的插件版本、DSH Desktop 版本（`>=0.3.0-rc.1`）与操作系统及版本（Windows / macOS / Linux）。
- 影响说明与简要复现步骤。
- 必要的脱敏诊断输出 —— **分享前请删除个人路径、邮箱地址、会话 id 与令牌**。

报告经确认后，维护者会给出受理反馈与修复时间安排。
