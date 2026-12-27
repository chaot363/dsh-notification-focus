# Contributing / 贡献指南

Thanks for helping improve **dsh-notification-focus**! This plugin targets **DSH Desktop `>=0.3.0-rc.1` (0.3 / 0.4)** across **Windows 10/11, macOS, Linux and the Web fallback**. Please read the guardrails below before opening a pull request.

欢迎参与改进 **dsh-notification-focus**！本插件面向 **DSH Desktop `>=0.3.0-rc.1`（0.3 / 0.4）**，覆盖 **Windows 10/11、macOS、Linux 与 Web 回退**。提交 PR 前请先读完下面的约定。

---

## English

### Local checks

Set `DSH_NOTIFICATION_NO_TOAST=1` before running tests so no real Windows toast is sent and no test process hangs on file watchers:

```powershell
$env:DSH_NOTIFICATION_NO_TOAST = '1'
node tools/test.mjs             # full suite (also sets NO_TOAST automatically)
node tools/test.mjs --fast      # quick regression (skips heavy real-PowerShell / full-host cases)
node tools/test.mjs --ps        # only the heavy real PowerShell integration cases (Windows)
node tools/release-check.mjs    # version/engines/BOM/files alignment and privacy leak checks
```

Alternatively: `node --test "plugins/dsh-notification/tests/*.test.mjs"` (use the wildcard form; `node --test tests/` fails on newer Node releases). Tests that apply Host settings must isolate their state directory first via `tests/_test-env.mjs`.

### PowerShell & encoding rules

- Keep `.ps1` / `.cmd` scripts **ASCII-only with LF** whenever possible.
- If a `.ps1` contains non-ASCII characters (such as Chinese), save it as **UTF-8 with BOM** — Windows PowerShell 5.1 otherwise decodes it as the local ANSI code page and may break toast XML.
- After editing any `.ps1`, verify the first three bytes are `EF BB BF` when a BOM is required, and parse-check it:
  ```powershell
  $e = $null; [System.Management.Automation.Language.Parser]::ParseFile($p, [ref]$null, [ref]$e); $e.Count
  ```
- Keep `.gitattributes` intact so line endings do not produce phantom diffs.
- macOS/Linux helpers (`osascript`, `terminal-notifier`, `afplay`, `say`, `gdbus`, `notify-send`, `zenity`, `kdialog`) must stay fixed-argument calls with no shell interpolation.

### Privacy & security guardrails

- **No personal data in committed files**: never include local user paths, personal email addresses, tokens, credentials, or real session IDs in source, tests, docs, or diagnostic samples.
- **HKCU-only Windows writes, zero network calls by default**: do not add HKLM writes, admin elevation, arbitrary outbound HTTP, or arbitrary shell command execution. Registry writes must stay under `HKCU`. Outbound HTTPS requests happen only when the user explicitly enables and configures a Webhook — enforce the single-source `webhook-contract.js` SSRF/public-HTTPS rules, bounded retries, and never send raw chat/model text. macOS and Linux use no registry.
- **Webhook secret stripping is a hard invariant**: never export, import, persist-echo, log, or include in diagnostics any of the 5 sensitive/custom fields — `webhookUrl`, `webhookEnabled`, `webhookSecret`, `webhookCustomHeaders`, `webhookCustomTemplate`. Config backups/exports/imports and `/export`, `/report` diagnostics must strip all five; diagnostics may only expose non-sensitive flags/counts.
- **Diagnostics must stay scrubbed**: `/export` and `/report` (and the guided `#3`/`#4` troubleshooting card's one-click report copy) must remove Windows and POSIX user paths (`C:\Users\<name>`, `%USERPROFILE%`, `/Users/<name>`, `/home/<name>`) and scrub `errorTail`; never include notification bodies or session ids.
- **Cross-platform state directories**: settings/install marker use `%LOCALAPPDATA%\dsh-notification\` on Windows, `~/Library/Application Support/dsh-notification/` on macOS and `${XDG_CONFIG_HOME:-~/.config}/dsh-notification/` on Linux; history uses the same folder on Windows and `$XDG_DATA_HOME/dsh-notification/` (`~/.local/share/dsh-notification/`) on macOS/Linux. Delivery scripts/logs stay in `%TEMP%` on Windows.
- **Approval actions stay conservative**: the opt-in "Approve once" button uses a single-use, ≤ 120-second, argument-bound token and must **never** call `ctx.approval.decide` or `ctx.approval.request`. Keep the in-app DSH approval card authoritative. Linux L8 D-Bus approval actions stay opt-in (default off), gated on daemon `actions` capability, and use the same single-use/binding checks.
- **Plugin `inject` arrays**: both Host and Client `inject` must remain array-shaped (`['sessions', 'slots', 'locale']` / `['webServer', 'connection']`); object-shaped optional injection is not supported by the loader.
- Do not bump `package.json` or `package.publish.json` versions in a feature PR; releases are a separate, explicitly approved step.

### PR expectations

1. Keep the change focused and explain **why** in the PR description.
2. Add or update tests for behaviour changes; include the full-suite result in your PR.
3. Update public docs (`README.public.md`, `docs-public/`) if user-facing behaviour changes, and keep all six languages consistent (keep install version pins at the current release until release approval).
4. Confirm no real toast was sent, no private paths or secrets appear in the diff, and no `.js`/`.ps1` formatting-only churn is mixed in.
5. Run `node tools/release-check.mjs` and `node tools/sync-public.mjs --dry-run` before submitting.

---

## 简体中文

### 本地检查

运行测试前先设置 `DSH_NOTIFICATION_NO_TOAST=1`，避免真的发送 Windows 通知，也避免文件监听器把测试进程挂住：

```powershell
$env:DSH_NOTIFICATION_NO_TOAST = '1'
node tools/test.mjs             # 全量测试（也会自动设置 NO_TOAST）
node tools/test.mjs --fast      # 快速回归（跳过较重的真实 PowerShell / 整 Host 用例）
node tools/test.mjs --ps        # 只跑较重的真实 PowerShell 集成用例（Windows）
node tools/release-check.mjs    # 版本/engines/BOM/files 对齐与隐私泄露检查
```

也可以直接运行 `node --test "plugins/dsh-notification/tests/*.test.mjs"`（必须用通配符形式；较新的 Node 下 `node --test tests/` 会失败）。涉及 Host 设置落盘的测试须先通过 `tests/_test-env.mjs` 隔离状态目录。

### PowerShell 与编码约定

- `.ps1` / `.cmd` 尽量保持 **纯 ASCII + LF**。
- 若 `.ps1` 含非 ASCII 字符（例如中文），必须保存为 **UTF-8 with BOM**；否则 Windows PowerShell 5.1 会按本地 ANSI 代码页解码，可能导致 toast XML 出错。
- 修改任何 `.ps1` 后，需要 BOM 时确认前三字节为 `EF BB BF`，并做语法解析检查：
  ```powershell
  $e = $null; [System.Management.Automation.Language.Parser]::ParseFile($p, [ref]$null, [ref]$e); $e.Count
  ```
- 保留 `.gitattributes`，避免换行符造成幽灵 diff。
- macOS/Linux 系统工具（`osascript`、`terminal-notifier`、`afplay`、`say`、`gdbus`、`notify-send`、`zenity`、`kdialog`）必须使用固定参数调用，不做 shell 插值。

### 隐私与安全红线

- **提交内容不得含个人数据**：源码、测试、文档和诊断样例中一律不要出现本机用户路径、个人邮箱、令牌、凭据或真实会话 id。
- **Windows 仅写 `HKCU`、默认零网络调用**：不要新增 HKLM 写入、管理员提权、任意对外 HTTP 或任意 shell 命令执行；注册表写入仅限 `HKCU`。只有用户显式启用并配置 Webhook 时才会发出公网 HTTPS 请求 —— 必须遵守单源 `webhook-contract.js` 的公网 HTTPS + SSRF 规则、有界重试，且绝不发送原始对话/模型正文。macOS 与 Linux 不写注册表。
- **Webhook 敏感字段剥离是硬不变量**：5 个敏感/自定义字段 —— `webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate` —— 绝不能被导出、导入、回显、写入日志或诊断。配置备份/导出/导入与 `/export`、`/report` 诊断必须剥离全部 5 项；诊断只能暴露非敏感标记/计数。
- **诊断必须保持脱敏**：`/export`、`/report`（以及 `#3`/`#4` 引导式排查卡片的一键报告复制）必须移除 Windows 与 POSIX 用户路径（`C:\Users\<name>`、`%USERPROFILE%`、`/Users/<name>`、`/home/<name>`）并脱敏 `errorTail`；不得包含通知正文或会话 id。
- **跨平台状态目录**：设置/安装标记在 Windows 使用 `%LOCALAPPDATA%\dsh-notification\`、macOS 使用 `~/Library/Application Support/dsh-notification/`、Linux 使用 `${XDG_CONFIG_HOME:-~/.config}/dsh-notification/`；历史在 Windows 同目录，在 macOS/Linux 使用 `$XDG_DATA_HOME/dsh-notification/`（默认 `~/.local/share/dsh-notification/`）。Windows 投递脚本/日志留在 `%TEMP%`。
- **审批操作保持克制**：可选「批准一次」按钮使用一次性、≤ 120 秒、绑定参数的令牌，**绝不调用 `ctx.approval.decide` 或 `ctx.approval.request`**；DSH 应用内审批卡片仍是权威流程。Linux L8 D-Bus 审批动作必须保持可选（默认关闭）、以守护进程 `actions` 能力为前提，并复用同一套一次性/绑定校验。
- **插件 `inject` 保持数组形式**：Host 与 Client 的 `inject` 都必须用数组（`['sessions', 'slots', 'locale']` / `['webServer', 'connection']`），加载器不支持对象形式的「可选注入」。
- 功能 PR 不要顺手修改 `package.json` / `package.publish.json` 的版本号；发版是单独且需明确批准的步骤。

### PR 要求

1. 改动保持聚焦，并在描述中说明**原因**。
2. 行为变更须补充或更新测试，并在 PR 中附上全量测试结果。
3. 若改变用户可见行为，同步更新公开文档（`README.public.md`、`docs-public/`）并保持六语一致（发布批准前安装版本号固定为当前发布版）。
4. 确认没有真实通知被发送、diff 中没有私人路径或凭据、也没有混入纯格式改动。
5. 提交前先运行 `node tools/release-check.mjs` 与 `node tools/sync-public.mjs --dry-run`。
