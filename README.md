# dsh-notification-focus

[![npm](https://img.shields.io/npm/v/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![tests](https://github.com/chaot363/dsh-notification-focus/actions/workflows/test.yml/badge.svg)](https://github.com/chaot363/dsh-notification-focus/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6)

DSH Desktop 的 Windows 原生通知插件：任务完成、需要批准、等你回答、执行出错时弹出六语系统通知；可选空闲提醒、本地通知历史、按会话免打扰、语音播报/自定义提示音，以及默认关闭的通知内操作按钮。

> **当前发布 0.6.3**（2026-12-18）：**六语机器复核版**——按外部公开语料逐键对照，落地 **163 条高/中高置信度修订**（用户已接受；编辑分级复核，**不是母语者签署或统计精度**）；修复客户端**热重载同步报错**（以 IIFE 隔离顶层声明），并收口 F5 探针缓存与提示、错误横幅操作、语音诊断与失败提示、设置加载健壮性、静音时段保存后即时刷新，以及非中文全局设置页状态行挤压/按钮溢出。六语界面：简体中文 / English / 日本語 / 한국어 / Русский / 繁體中文；需要 DSH Desktop **0.3.0-rc.1 及以上**（已在 DSH 0.3.0-rc.3 与 0.3.0-rc.4 实测；0.6 起不再支持 0.2.x）。
>
> **30 秒版**：插件页装 `dsh-notification-focus@0.6.3` → 完全重启 DSH → 设置 →「通知提醒」→ 点「发送测试通知」。不需要管理员。

![审批通知：拒绝 / 去 DSH 确认 / 批准一次](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-approval.png)
![任务完成通知](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-complete.png)

> 上面两张是 Windows 11 上的真实通知截图，不是效果图。

## 快速开始

前置条件：**Windows 10 / 11** + **DSH Desktop 0.3.0-rc.1 及以上**（0.6 起不再支持 0.2.x）。不需要管理员权限。

1. 在 DSH 里点侧栏「插件」→「添加插件」→ 输入：

```
dsh-notification-focus@0.6.3
```

> 请带上 `@0.6.3`（当前 latest）。DSH 自带 pnpm 11 的 `minimumReleaseAge=1440` 会让刚发布 24 小时内的裸包名解析到旧版本；装完在插件页确认版本号。

2. **完全退出并重启 DSH。**

3. 打开 设置 →「通知提醒」，看「通知状态」并点「发送测试通知」：
   - 绿色「通知正常」= 身份已注册、最近一次发送脚本没有报错（Windows 是否实际显示无法确认）；
   - 黄色/红色会直接写原因，并给出「自动修复」「开启系统通知」「重新检查」等对应按钮；横幅另提供「打开 Windows 通知设置」；
   - 想知道 Windows 到底显不显示，点「发送测试通知」最直接。

设置、通知历史和按会话免打扰名单保存在 `%LOCALAPPDATA%\dsh-notification\`，升级或重装不会丢。

## 你会得到什么

- **四类提醒**：任务完成、需要批准、等你回答、执行出错；另有可选空闲提醒（每轮最多一次）。
- **三行结构化文案（六语）**：不堆术语，不把模型/用户原文直接塞进通知。
- **焦点感知**：你正看着相关会话时不打扰；切走窗口或无法判断焦点时照常提醒。
- **审批通知**：可显示「拒绝 / 去 DSH 确认」；「批准一次」默认关闭，开启后也只在实际命令可见时出现，令牌 120 秒、只能用一次。
- **声音**：9 种提示音选中即试听；可开中文语音播报、也可用自己的音频文件；两者同时开启时只播语音。可选「系统免打扰时静音语音/自定义提示音」（默认关）。
- **本地历史**：只存提醒摘要（不存会话正文），最多 200 条 / 7 天，列表显示最近 20 条，可清空。
- **会话管理**：按工作区目录名分组、可搜索、每个会话独立 🔔/🔕；可改当前会话名并写回 DSH。
- **两处入口**：全局设置左侧「通知提醒」与插件详情页内嵌表单，共用同一套配置，改完自动保存。

## 设置页

两个入口，同一套设置。**13 个开关**如下：

| 开关 | 作用 |
|---|---|
| 启用通知提醒 | 总开关（关掉后四类与空闲提醒都不弹） |
| 任务完成 / 需要批准 / 等你回答 / 出错 | 四类提醒各自的开关；四个都关 = 这四类都不提醒（不是全开） |
| 在场也提醒 | 你正看着会话时也弹；静音时段仍优先 |
| 启用空闲提醒 | 一轮结束后一段时间没输入且无后台任务时提醒一次 |
| 点通知回到 DSH | 点正文切回 DSH 并尝试跳到对应会话（首次加载自动注册点击协议） |
| 审批通知显示操作按钮 | 显示「拒绝 / 去 DSH 确认」 |
| 允许通知内批准一次（高级） | 默认关闭；开启且能看到实际命令时才显示，带小字风险须知 |
| 语音播报 | 中文读出摘要；审批只念标题和摘要，不念命令预览 |
| 系统免打扰时静音语音/自定义提示音 | Windows 进入免打扰/专注助手时只跳声音，通知照常；读取失败时不静音 |
| 记录通知 | 本地历史开关 |

另有：静音时段（如 `22:00-07:00`，可跨午夜）、审批等待秒数（最多 60 秒）、空闲提醒间隔、朗读语音选择、四类自定义音频路径，以及「🔔 会话免打扰」列表和「✎ 命名」。

## 权限与系统影响

**不需要管理员权限。** 插件加载时先找机器上有没有现成的 DSH 通知身份：

- **有现成 DSH 身份**（正常桌面安装通常都有）：直接复用，不注册新身份、不建快捷方式、不改 DSH 的通知设置；Windows「设置 → 系统 → 通知」里对应 **DeepSeek Harness**。
- **只有找不到身份时**：才用随包脚本注册本插件身份（只写 `HKCU`）——写身份条目、在开始菜单建 `DSH`（重名时 `DSH Notification`）快捷方式、在 `%LOCALAPPDATA%\dsh-notification\aumid-install.json` 记安装标记。卸载只删这里记录的路径。
- **点击协议** `dshnotify://`：首次加载时自动注册（按钮点击要用），卸载脚本会撤销；可用 `DSH_NOTIFICATION_NO_AUTOREG=1` 关掉身份自动注册后手动跑脚本。
- **通知开关/横幅**：仅当用的是本插件自己的身份时，用 `reg.exe` 改 `HKCU` 下本应用条目，并在安装报告里写明。
- **全局通知总开关**：仅在“全局关着、这台机器从未成功投递过、本次安装尚未自动开过”时自动打开一次，之后只给按钮。

**权限扫描显示的五项能力，对应实际用途：**

- 文件：只读写 `%LOCALAPPDATA%\dsh-notification`（设置/历史/安装标记）和 `%TEMP%` 的投递脚本/日志；不扫描个人文档。
- 环境变量：只取 `LOCALAPPDATA` / `TEMP` / `PATH` 等路径，不收集、不上传。
- 联网：没有外部 HTTP 请求；`fetch` 只访问 DSH 同源的本地插件路由（扫描器按“用了 fetch API”标记）。
- 运行命令：固定调用随包 PowerShell 脚本完成 toast/TTS/免打扰探针/身份注册，不接收任意 shell 命令；注册表写入仅限 `HKCU`。

## 隐私与安全

- 通知正文、会话名、命令预览会进入 Windows 通知中心，按系统设置保留数天；本插件历史只存摘要（200 条 / 7 天），可随时清空。
- 「批准一次」令牌随通知存在 Windows 通知记录里，同账号下同等权限的进程在 120 秒内可能读取并重放；所以它默认关闭，重要操作仍建议回 DSH 卡片确认。
- 复用 DSH 身份意味着通知以 **DeepSeek Harness** 名义发出，与 DSH 自己的通知共用系统条数上限和“清除全部”；插件不会借用其它应用的身份。
- 诊断导出只含通知状态、探针结果和最近报错，不含通知正文和会话 id，也不发网络请求。

## 常见问题

**装了但一条通知都没弹。**
先开通知中心（Win 11 `Win+N` / Win 10 `Win+A`）看通知在不在：在中心但没横幅 = 系统压掉了横幅，按设置页状态旁的「自动修复」；中心里也没有 = 看状态行原因、确认重启过 DSH、检查是否正看着该会话（默认不打扰）、检查安全软件是否拦了 `powershell.exe`。

**点通知正文/按钮没反应。**
点击依赖 `dshnotify://` 协议。先点设置页「自动修复」；仍不行看状态行原因（协议被占用 / PowerShell 被拦）。

**点了「批准一次」却没放行。**
令牌只有 120 秒且只能用一次，过期后只会切回 DSH，不会批准。这是设计如此。

**想收齐证据反馈。**
设置页「导出诊断」会把结论、探针、最近一次投递报错复制到剪贴板；也可运行随包 `diagnose.ps1`（加 `-NoToast` 不真发通知）。诊断脚本请用 `powershell.exe`（5.1），不要用 `pwsh`。

## 卸载

**先跑脚本，再从 DSH 移除插件**（移除后目录就没了）：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<安装目录>\uninstall-aumid.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<安装目录>\uninstall-notify-protocol.ps1"
```

然后在插件管理页「禁用并移除」，完全重启 DSH。设置和历史仍保留在 `%LOCALAPPDATA%\dsh-notification\`，想彻底清干净可手动删除该目录。若插件已被移除、目录已丢失，可下载 Release 的 `dsh-notification-focus.tgz` 解压后使用里面的脚本。

## 许可与第三方组件

MIT 许可证（见随包 `LICENSE`）；第三方组件许可见 `THIRD_PARTY_NOTICES.md`。图标为经裁剪改制的鲸鱼图标（源自 DSH），上游 MIT 只覆盖代码版权，不授权商标/品牌；再分发或商用请自行评估并替换 `assets/` 图标。

## English summary

Native Windows toast notifications for DSH Desktop: task finished, approval needed, waiting for input, and errors — plus an optional idle reminder, local history, per-session mute, sound/TTS options, and opt-in approval buttons (approve-once is disabled by default, single-use 120-second token). Current release 0.6.3 (six UI languages; 2026-12-18) includes a machine-reviewed localization pass against external public corpora (163 high / medium-high confidence refinements accepted by the user; editor-graded review, not native-speaker sign-off or statistical accuracy), a fix for client hot-reload sync failures (IIFE scoping), probe/cache and voice-diagnostics improvements, and non-Chinese settings layout fixes; it requires DSH Desktop 0.3.0-rc.1 or later (tested on 0.3.0-rc.3 and 0.3.0-rc.4) — 0.2.x is no longer supported. Windows only, no admin rights required. Install `dsh-notification-focus@0.6.3` (pin the version) in DSH's plugin page, restart DSH, then use Settings → Notifications → Send test notification.
