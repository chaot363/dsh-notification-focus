# dsh-notification-focus

[![npm](https://img.shields.io/npm/v/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![tests](https://github.com/chaot363/dsh-notification-focus/actions/workflows/test.yml/badge.svg)](https://github.com/chaot363/dsh-notification-focus/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6)
![languages](https://img.shields.io/badge/6%20Languages-EN%20%7C%20%E7%AE%80%E4%B8%AD%20%7C%20%E7%B9%81%E4%B8%AD%20%7C%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%7C%20%ED%95%9C%EA%B5%AD%EC%96%B4%20%7C%20%D0%A0%D1%83%D1%81%D1%81%D0%BA%D0%B8%D0%B9-4B5563)
![DSH](https://img.shields.io/badge/DSH-%3E%3D0.3.0--rc.1-5B21B6)

**Focus-aware native Windows toast notifications for DSH Desktop** — six languages, no admin rights, no external network calls.

[English](#english) · [简体中文](#简体中文)

---

## English

Native Windows toasts for DSH Desktop that know when to stay quiet. Four event types plus an optional idle reminder, delivered in six languages, with focus awareness, click-to-focus, sound and speech options, per-session and per-workspace mute, and a local history that never leaves your machine.

### Screenshots

| Approval needed | Task finished |
|:---:|:---:|
| ![Approval toast with Reject, Open in DSH and Approve once buttons](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-approval.png) | ![Task finished toast](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-complete.png) |

*Real Windows 11 toast screenshots, not mockups.*

| Global settings · English · Dark | Global settings · English · Light |
|:---:|:---:|
| ![Global settings in English, dark mode](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-settings-en-dark.png) | ![Global settings in English, light mode](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-settings-en-light.png) |

### Features

**Focus-aware native Windows toasts**

- Four event types: **Task finished**, **Approval needed**, **Needs input**, **Error** — plus an optional **Idle reminder** when a turn ends and you stay away.
- When you are already looking at the active session, toasts are suppressed; when you switch away (or focus cannot be determined) you are alerted as usual. An "always notify even when focused" switch is available.
- Structured three-line copy: a title, a subtitle and a short body. Raw model output and your own text are not dumped into the toast.

**Six built-in UI and notification languages**

- English, 简体中文, 繁體中文, 日本語, 한국어, Русский.
- Follows the DSH locale automatically, or pick a language manually in settings. The same language applies to the settings page and to toast text.

**Click-to-focus and opt-in in-toast approval actions**

- Click the toast body to jump back to the exact DSH session. **Enabled by default**, toggleable at any time.
- Optional **Reject / Open in DSH** buttons on approval toasts (opt-in).
- **Approve once** is an advanced opt-in, **disabled by default**. It appears only when a command preview is actually available, and uses a single-use 120-second token bound to the real tool call and its arguments. Reject uses a single-use token valid for 30 minutes.

**Audio, TTS and system DND awareness**

- Eight built-in Windows sounds per event type plus silent (9 choices), previewed the moment you select them.
- Custom local audio files per type: `.wav`, `.mp3`, `.m4a`, `.wma`, `.aac`, `.flac`.
- Spoken TTS summaries with a voice picker. When voice and custom sounds are both on, only voice plays.
- Optional: mute voice and custom sounds while Windows Focus Assist / Do Not Disturb is active (off by default; if the system state cannot be read, sounds play normally). Notifications themselves are unaffected; approval alerts are exempt from this audio mute and still play under DND, so a pending approval is not missed.

**Per-session and workspace mute + local history**

- Sessions grouped by workspace, searchable by workspace or session name; mute a single session 🔕 or a whole group, restore them just as easily (up to 200 muted sessions).
- Rename the current session and write the new name back to DSH (80-byte limit).
- Quiet hours in `HH:mm` (midnight-crossing ranges such as `22:00–07:00` work).
- Local history of alert summaries only: at most 200 entries kept for 7 days, latest 20 shown, filter by type, searchable, clearable at any time.

**Zero-admin, zero-network privacy and diagnostics**

- No administrator rights required. When a DSH notification identity already exists, it is reused; if the plugin has to self-register, it writes only to `HKCU` (plus a Start Menu shortcut and an install marker). Set `DSH_NOTIFICATION_NO_AUTOREG=1` to turn identity auto-registration off.
- If the Windows global notification switch is off, it is turned on automatically once, only on a first install that has never delivered successfully and has not auto-fixed before; after that the settings page only offers a button.
- No external HTTP calls. The only `fetch` targets DSH's own local plugin routes (same origin).
- Files are limited to `%LOCALAPPDATA%\dsh-notification` (settings, history, install marker) and `%TEMP%` delivery scripts and logs.
- One-click health check in settings, a scrubbed diagnostic export (no notification bodies, no session ids), and the bundled `diagnose.ps1` for manual evidence collection.

**Two entry points, one configuration** — Settings → Notifications in the sidebar, and the form embedded in the plugin details page. Changes save automatically.

### Quick start (30 seconds)

Requirements: **Windows 10 / 11** and **DSH Desktop 0.3.0-rc.1 or newer** (0.2.x is not supported). No admin rights needed.

1. In DSH, open **Plugins → Add plugin** and enter:

```
dsh-notification-focus@0.6.4
```

> Pin the version. DSH bundles pnpm with a 24-hour minimum release age, so a bare package name can resolve to an older release right after an update. Check the version on the plugin page after installing.

2. **Fully quit DSH and start it again.**

3. Open **Settings → Notifications**, check the status line and click **Send test notification**:
   - Green means the identity is registered and the last send script reported no error (whether Windows actually displayed it cannot be confirmed).
   - Amber or red states the reason directly and offers the matching buttons: **Auto-fix**, **Turn on system notifications**, **Re-check**; the banner can open the Windows notification settings.
   - If you want to know whether Windows really shows it, sending a test notification is the most direct answer.

Settings and history live in `%LOCALAPPDATA%\dsh-notification\` and survive upgrades and reinstalls.

### Settings at a glance

| Area | What you can change |
|---|---|
| Notification types | Master switch; separate toggles for task finished / approval needed / needs input / error; per-type sound (8 built-ins plus silent, 9 choices, or your own file) |
| Focus & click | Always notify even when focused; click notification to return to DSH (on by default) |
| Approval actions | Reject / Open in DSH buttons; Approve once (advanced, off by default); approval wait 0–60 seconds |
| Idle reminder | On/off and wait time (1–86400 seconds) |
| Timing | Quiet hours |
| Voice & sounds | TTS on/off and voice selection; mute voice/custom sounds under system DND |
| History | Record notifications on/off; filter by type, search, clear |
| Sessions | Mute list grouped by workspace, search, per-session/group mute, rename current session |
| Language | Auto (follow DSH) or one of the six languages |

### Privacy and diagnostics

- Toast text, session names and command previews go through the Windows notification center and are kept there for several days according to system settings. The plugin's own history stores summaries only (200 entries / 7 days) and can be cleared at any time.
- The Approve once token lives with the notification in Windows' notification records; a process with equal rights under the same account could read and replay it within 120 seconds. That is why it is off by default, and why important approvals are still best confirmed in the DSH card.
- Reusing the DSH identity means notifications are sent as **DeepSeek Harness**, sharing its system limit and its "clear all" with DSH's own notifications. The plugin never borrows another app's identity.
- Diagnostic export contains notification status, probe results and recent errors only — no notification bodies, no session ids, no network requests.

### FAQ

**I installed it but no toast appears.**
Open the notification center first (Win 11 `Win+N`, Win 10 `Win+A`) and look for the entry. Present but no banner = Windows suppressed banners; use **Auto-fix** next to the status. Not there at all = read the reason on the status line, make sure you fully restarted DSH, check whether you are actively viewing that session (focus suppression by default), and check that security software is not blocking `powershell.exe`.

**Clicking the toast body or buttons does nothing.**
Clicking depends on the `dshnotify://` protocol and the **Click notification to return to DSH** switch:
1. Make sure that switch is on (you can turn it off at any time).
2. **Windows foreground-window restriction:** when DSH is covered by another window, Windows 10/11 sometimes refuses to let a background app steal the foreground. The taskbar icon flashes but the window does not come forward; minimizing DSH first usually lets the click restore it.
3. If you suspect the protocol is broken, use **Auto-fix** on the settings page, or export diagnostics to inspect the latest click state and VBScript status.

**I clicked "Approve once" and nothing was approved.**
The token is valid for 120 seconds and can be used once. After it expires the button only brings DSH forward. That is by design.

**Buttons do nothing, or VBScript / Windows Script Host is disabled.**
Buttons normally run a hidden VBScript launcher through `wscript.exe` (no console flash). If group policy disables Windows Script Host, the install script automatically falls back to a hidden `powershell.exe` call (you can force it with `-FallbackPowerShell`); behavior is unchanged. If enterprise policy blocks PowerShell too, buttons cannot work — contact your administrator.

**Does it need admin rights? What does the permission scan mean?**
No admin rights. The scan DSH shows lists what the plugin can touch: files (only `%LOCALAPPDATA%\dsh-notification` and `%TEMP%` scripts/logs), environment variables (paths such as `LOCALAPPDATA` / `TEMP` / `PATH`, never collected or uploaded), network (no external requests; `fetch` only talks to DSH's own local routes), commands (fixed bundled PowerShell scripts for toast/TTS/DND probe/identity registration, never arbitrary shell input; registry writes are `HKCU` only).

**How do I collect evidence for a bug report?**
The settings page's **Export diagnostics** copies conclusions, probe results and the last delivery error to the clipboard. You can also run the bundled `diagnose.ps1` (add `-NoToast` to avoid sending a real notification). Run it with `powershell.exe` (5.1), not `pwsh`.

### Uninstall

**Run the scripts first, then remove the plugin from DSH** (the directory is gone after removal):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<install dir>\uninstall-aumid.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<install dir>\uninstall-notify-protocol.ps1"
```

Then use **Disable and remove** on the plugin management page and fully restart DSH. Settings and history stay in `%LOCALAPPDATA%\dsh-notification\`; delete that folder manually for a complete cleanup. If the plugin is already removed and the directory is lost, download `dsh-notification-focus.tgz` from the Release and use the scripts inside it.

### License and third-party notices

MIT (see the bundled `LICENSE`). Third-party licenses are in `THIRD_PARTY_NOTICES.md`. The icon is a cropped and modified whale derived from DSH; the upstream MIT license covers code copyright only and grants no trademark or brand rights. If you redistribute or use it commercially, evaluate that yourself and replace the `assets/` icons.

---

## 简体中文

面向 DSH Desktop 的 Windows 原生通知，而且知道什么时候不该打扰你。四类提醒加可选的空闲提醒，六语界面与通知文案；具备焦点感知、点击回跳、音效与语音播报、按会话/按工作区静音，以及一份从不离开本机的通知历史。

### 截图

| 需要批准 | 任务完成 |
|:---:|:---:|
| ![审批通知，带“拒绝 / 去 DSH 确认 / 批准一次”按钮](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-approval.png) | ![任务完成通知](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-complete.png) |

*上面两张是 Windows 11 上的真实通知截图，不是效果图。*

| 全局设置 · English · 深色 | 全局设置 · English · 浅色 |
|:---:|:---:|
| ![英文全局设置，深色模式](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-settings-en-dark.png) | ![英文全局设置，浅色模式](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-settings-en-light.png) |

### 功能

**焦点感知的 Windows 原生通知**

- 四类提醒：**任务完成**、**需要批准**、**等你回答**、**执行出错**；另有可选的**空闲提醒**（一轮结束后你迟迟没回来时提醒一次）。
- 你正看着相关会话时不打扰；切走窗口或无法判断焦点时照常提醒。设置里可开“在场也提醒”。
- 三行结构化文案：标题、副标题、简短正文。不会把模型原文或你的原文直接塞进通知。

**内置六语界面与通知语言**

- English、简体中文、繁體中文、日本語、한국어、Русский。
- 默认跟随 DSH 的语言，也可以在设置里手动选择。设置页与通知文案使用同一种语言。

**点击回跳与可选的通知内审批操作**

- 点通知正文回到 DSH 的具体会话。**默认开启**，随时可关。
- 审批通知可显示 **拒绝 / 去 DSH 确认** 按钮（需手动开启）。
- **批准一次**是高级选项，**默认关闭**。只在确实能看到命令预览时出现，令牌 120 秒、只能用一次，并绑定真实的工具调用及其参数。拒绝按钮的令牌同样一次性，有效期 30 分钟。

**音效、语音播报与系统免打扰联动**

- 每个提醒类型可选 8 种 Windows 内置提示音加静音（共 9 项），选中即试听。
- 每种类型都可以指定本地音频文件：`.wav`、`.mp3`、`.m4a`、`.wma`、`.aac`、`.flac`。
- 语音播报摘要，可选朗读语音。语音与自定义音效同时开启时只播语音。
- 可选：Windows 专注助手/免打扰开启时静音语音和自定义音效（默认关闭；读取系统状态失败时照常播放）。通知本身不受影响；审批通知不受该静音限制，免打扰下仍会正常播音，避免错过待批事项。

**按会话/工作区静音 + 本地历史**

- 会话按工作区分组，可按工作区或会话名搜索；单个会话 🔕 或整组静音，恢复同样简单（最多 200 个静音会话）。
- 可重命名当前会话，并写回 DSH（80 字节上限）。
- 静音时段用 `HH:mm`（支持跨午夜，如 `22:00–07:00`）。
- 本地历史只存提醒摘要：最多 200 条 / 7 天，列表显示最近 20 条，可按类型筛选、搜索，随时清空。

**无需管理员、零外部联网的隐私与诊断**

- 不需要管理员权限。机器上已有 DSH 通知身份时直接复用；需要本插件自行注册时只写 `HKCU`（外加开始菜单快捷方式与安装标记）。可用环境变量 `DSH_NOTIFICATION_NO_AUTOREG=1` 关闭身份自动注册。
- 若 Windows 全局通知总开关是关的，只会在“从未成功投递过、且本次安装尚未自动开过”的首次安装时自动打开一次；之后设置页只提供按钮。
- 没有外部 HTTP 请求；唯一的 `fetch` 指向 DSH 自己的本地插件路由（同源）。
- 文件只落在 `%LOCALAPPDATA%\dsh-notification`（设置、历史、安装标记）与 `%TEMP%` 的投递脚本和日志。
- 设置页一键健康检查；导出的诊断已脱敏（不含通知正文、不含会话 id）；随包附带 `diagnose.ps1` 可手动取证。

**两处入口，同一套配置** —— 侧栏 设置 →「通知提醒」，以及插件详情页内嵌的表单。改完自动保存。

### 快速开始（30 秒）

前置条件：**Windows 10 / 11** + **DSH Desktop 0.3.0-rc.1 及以上**（不支持 0.2.x）。不需要管理员权限。

1. 在 DSH 打开 **插件 → 添加插件**，输入：

```
dsh-notification-focus@0.6.4
```

> 请带上版本号。DSH 内置的 pnpm 有 24 小时最短发布年龄限制，刚发版后只写包名可能解析到旧版本。装完在插件页确认版本号。

2. **完全退出 DSH，再重新启动。**

3. 打开 **设置 →「通知提醒」**，看状态行并点 **发送测试通知**：
   - 绿色 = 身份已注册、最近一次发送脚本没有报错（Windows 是否实际显示无法确认）。
   - 黄色/红色会直接写明原因，并给出对应按钮：**自动修复**、**开启系统通知**、**重新检查**；横幅还可以打开 Windows 通知设置。
   - 想知道 Windows 到底显不显示，点一次测试通知最直接。

设置和历史保存在 `%LOCALAPPDATA%\dsh-notification\`，升级或重装不会丢。

### 设置一览

| 区域 | 可以改什么 |
|---|---|
| 通知类型 | 总开关；任务完成 / 需要批准 / 等你回答 / 出错 各自开关；每类音效（8 种内置提示音加静音，共 9 项，或自己的文件） |
| 焦点与点击 | 在场也提醒；点通知回到 DSH（默认开启） |
| 审批操作 | 拒绝 / 去 DSH 确认按钮；批准一次（高级，默认关闭）；审批等待 0–60 秒 |
| 空闲提醒 | 开关与等待时间（1–86400 秒） |
| 时间 | 静音时段 |
| 语音与音效 | 语音播报开关与朗读语音；系统免打扰时静音语音/自定义音效 |
| 历史 | 记录通知开关；按类型筛选、搜索、清空 |
| 会话 | 静音列表按工作区分组、搜索、单会话/整组静音、重命名当前会话 |
| 语言 | 自动（跟随 DSH）或六语之一 |

### 隐私与诊断

- 通知正文、会话名和命令预览会进入 Windows 通知中心，并按系统设置保留数天。本插件自己的历史只存摘要（200 条 / 7 天），可随时清空。
- 「批准一次」令牌随通知保存在 Windows 通知记录里；同账号下同等权限的进程在 120 秒内可能读取并重放。所以它默认关闭，重要操作仍建议回 DSH 卡片确认。
- 复用 DSH 身份意味着通知以 **DeepSeek Harness** 名义发出，与 DSH 自己的通知共用系统条数上限和“清除全部”。插件不会借用其它应用的身份。
- 导出的诊断只含通知状态、探针结果和最近报错，不含通知正文、不含会话 id，也不发网络请求。

### 常见问题

**装了但一条通知都没弹。**
先打开通知中心（Win 11 `Win+N`，Win 10 `Win+A`）看有没有条目。有但没横幅 = 系统压掉了横幅，点状态旁的 **自动修复**。完全没有 = 看状态行的原因、确认已完全重启 DSH、检查是不是正看着该会话（默认不打扰）、检查安全软件是否拦了 `powershell.exe`。

**点通知正文或按钮没反应。**
点击依赖 `dshnotify://` 协议和「点通知回到 DSH」开关：
1. 确认该开关已开启（随时可以关掉）。
2. **Windows 前台窗口限制：** DSH 被其它窗口遮挡时，Windows 10/11 有时不允许后台程序抢占前台。表现是任务栏图标闪烁但窗口不顶上来；先把 DSH 最小化再点，通常就能恢复。
3. 怀疑协议异常时，点设置页的 **自动修复**，或导出诊断查看最近点击状态与 VBScript 状态。

**点了「批准一次」却没放行。**
令牌只有 120 秒且只能用一次。过期后只会切回 DSH，不会批准。这是设计如此。

**按钮没反应，或系统禁用了 VBScript / Windows Script Host。**
按钮默认由 `wscript.exe` 执行隐藏的 VBScript 启动器（零闪黑窗）。组策略禁用 Windows Script Host 时，安装脚本会自动回退为隐藏的 `powershell.exe` 直调（也可用 `-FallbackPowerShell` 强制）；行为不变。如果企业策略连 PowerShell 也禁了，按钮无法工作，请联系管理员。

**需要管理员权限吗？权限扫描是什么意思？**
不需要管理员。DSH 显示的扫描项说明插件能碰什么：文件（只读写 `%LOCALAPPDATA%\dsh-notification` 和 `%TEMP%` 里的脚本/日志）、环境变量（只取 `LOCALAPPDATA` / `TEMP` / `PATH` 等路径，不收集不上传）、联网（无外部请求，`fetch` 只访问 DSH 自己的本地路由）、运行命令（固定的随包 PowerShell 脚本，用于 toast/语音/免打扰探针/身份注册，不接收任意 shell 输入；注册表只写 `HKCU`）。

**想收集证据反馈问题怎么办？**
设置页的 **导出诊断** 会把结论、探针结果和最近一次投递报错复制到剪贴板。也可以运行随包的 `diagnose.ps1`（加 `-NoToast` 就不真发通知）。请用 `powershell.exe`（5.1）运行，不要用 `pwsh`。

### 卸载

**先跑脚本，再从 DSH 移除插件**（移除后目录就没了）：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<安装目录>\uninstall-aumid.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<安装目录>\uninstall-notify-protocol.ps1"
```

然后在插件管理页「禁用并移除」，完全重启 DSH。设置和历史仍留在 `%LOCALAPPDATA%\dsh-notification\`；想彻底清干净可手动删除该目录。如果插件已被移除、目录也丢了，可下载 Release 的 `dsh-notification-focus.tgz`，解压后使用里面的脚本。

### 许可与第三方声明

MIT 许可证（见随包 `LICENSE`）。第三方组件许可见 `THIRD_PARTY_NOTICES.md`。图标是经裁剪改制的鲸鱼图标（源自 DSH）；上游 MIT 只覆盖代码版权，不授权商标/品牌。再分发或商用请自行评估，并替换 `assets/` 图标。
