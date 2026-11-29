# dsh-notification-focus

[![npm](https://img.shields.io/npm/v/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![tests](https://github.com/chaot363/dsh-notification-focus/actions/workflows/test.yml/badge.svg)](https://github.com/chaot363/dsh-notification-focus/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6)

DSH Desktop 的 Windows 原生通知插件。四类事件弹成中文系统通知：**任务完成、需要批准、等你回答、执行出错**；可选空闲提醒。审批通知上可以直接点「拒绝」或「批准一次」。

![审批通知：拒绝 / 去 DSH 确认 / 批准一次](assets/screenshots/screenshot-approval.png)

![任务完成通知](assets/screenshots/screenshot-complete.png)

> 上面两张是 Windows 11 上的真实通知截图，不是效果图。

## 快速开始

前置条件：**Windows 10 / 11** + **DSH Desktop**。不需要管理员权限。

**第 1 步 · 装包**

在 DSH 的插件管理页按包名安装：

```
dsh-notification-focus
```

> ⚠️ 只跑 `npm i -g dsh-notification-focus` 不算装上。全局安装只是把文件放到机器上，插件必须装进 DSH 的 profile 才会被加载。

**第 2 步 · 重启 DSH**

完全退出并重启 DSH。插件加载时会**自动**做两件事（以前需要你手动跑脚本）：

1. **注册通知身份**——Windows 只把"注册过身份"的程序当正经应用，否则通知会被**静默丢弃**（不报错、通知中心里也没有）；
2. **注册 `dshnotify://` 协议**——否则点通知正文、点按钮都不会有反应。

装完 Windows「设置 → 系统 → 通知」里会出现一个叫 **DSH** 的开关，可以单独关它。这一步只做一次，之后升级插件不会重复打扰你。

**第 3 步 · 确认（10 秒）**

DSH 设置 → 「通知提醒」，看**「通知状态」**那一行：

- 绿色「通知链路正常」→ 成了；
- 黄色/红色会直接告诉你原因（例如"Windows 已关闭本应用的通知"），旁边那颗按钮就是修复入口——需要补东西时它显示**「自动修复」**，已就绪时显示「重新检查」；
- 再点一下「发送测试通知」，会弹一条真通知并回显结果；失败会说明失败原因，不会假装成功。

<details>
<summary><b>自动注册动了什么？不想让它自动做怎么办？</b></summary>

自动注册调用的就是随包的两个脚本，行为和手动运行**完全一样**，只写 `HKCU`（当前用户，不需要管理员），共三处：

1. `HKCU\Software\Classes\AppUserModelId\DshNotification`（通知身份的显示名与图标）
2. 开始菜单里一个 `DSH.lnk` 快捷方式（名字被占用时用 `DSH Notification.lnk`，绝不覆盖别人的）
3. 安装标记 `%LOCALAPPDATA%\dsh-notification\aumid-install.json`（卸载时只删这里记录的路径）

关闭自动注册：设环境变量 `DSH_NOTIFICATION_NO_AUTOREG=1` 再重启 DSH，然后自己手动跑那两个脚本。

</details>
<details>
<summary><b><code>&lt;安装目录&gt;</code> 到底填哪个路径？</b></summary>

装完后插件在 `<DSH 配置目录>\profiles\<你的 profile>\node_modules\dsh-notification-focus`，DSH 配置目录默认是 `%USERPROFILE%\.dsh`。所以最常见的情况是：

```
C:\Users\你\.dsh\profiles\desktop\node_modules\dsh-notification-focus
```

不知道装到哪了，就在 DSH 设置 → 内置插件 → 本插件详情页看它的位置。

另外两种拿到文件的方式：从 [Releases](https://github.com/chaot363/dsh-notification-focus/releases) 下载 `dsh-notification-focus-<版本>.tgz` 解压（解压出来的目录就是 `<安装目录>`）；或者把仓库里的 `plugins/dsh-notification` 用 `link:` 挂进 profile（本地开发用）。

</details>

## 你会得到什么

- 任务结束、需要批准、需要你回答、执行出错时弹出 Windows 原生通知。
- 通知是三行中文人话，不堆术语，也不会把你或模型的原文直接塞进通知。
- 你正看着相关会话时不打扰；切走窗口或无法判断焦点时照常提醒。
- 审批通知会驻留到你处理（不支持驻留的系统上约 25 秒自动收起）；点按钮不会闪出黑色命令行窗口。
- 9 种提示音可选，选中即试听（试听不产生通知、不进通知中心）；也可用中文语音播报或自己的音频文件。
- 本地通知历史：只存提醒摘要（不存会话正文），最多 200 条、保留 7 天，可随时清空。
- 静音时段、审批等待时长、空闲提醒都能在设置页调，**改完自动保存**（没有「保存」按钮）。
- 「🔔 会话免打扰」按工作区目录名分组、默认折叠，每个会话一个 🔔/🔕 开关，点完立即保存。
- 「✎ 命名」可以改当前会话名并写回 DSH，输入框实时显示 80 字节用量。
- 同一轮任务只提醒一次；子代理的事件不会重复打扰你。

## 设置页

两个入口，同一套设置：全局设置左侧的「通知提醒」，以及插件详情页里的内嵌表单。

<details>
<summary><b>展开：所有设置项</b></summary>

| 设置 | 作用 |
|---|---|
| 启用通知 | 总开关 |
| 提醒类型与提示音 | 四类通知各自开关，并选提示音（选中即试听） |
| 静音时段 | 例如 `22:00-07:00`，留空表示不静音；支持跨午夜 |
| 审批等待秒数 | 这段时间内已处理就不弹通知；设 0 关闭 |
| 在场也提醒 | 你正看着会话时也弹系统通知；静音时段仍优先 |
| 空闲提醒 | 一轮结束后一段时间没输入且无后台任务时提醒一次；每轮最多一次 |
| 点通知回到 DSH | 点正文先把 DSH 切回前台，并尝试跳到对应会话；需先完成第 3 步 |
| 语音播报 | 通知时用中文读出摘要；开启后系统提示音不重复播放，可选本机已安装语音 |
| 自定义音效文件 | 按通知类型填本地音频路径（支持中文）；留空用系统音，路径不合法会提示 |
| 通知历史 | 记录提醒摘要（7 天 / 200 条），可查看、清空、开关 |
| 🔔 会话免打扰 | 按工作区分组、默认折叠、点击展开；每个会话一个 🔔/🔕 开关 |
| ✎ 命名 | 编辑当前会话名并写回 DSH；输入框显示 80 字节用量，超限会提示将被截断 |
| 审批通知显示操作按钮 | 显示「拒绝 / 去 DSH 确认」两个按钮（需先完成第 3 步） |
| 允许通知内「批准一次」（高级） | 默认关闭；开启且能看到实际命令时才显示批准按钮；该栏有小字风险须知 |

**通知上的三个按钮**（协议注册后可用）：

- **拒绝**：只让这次请求不通过，不授予任何权限；请求发出后 **30 分钟**内有效，处理完即失效。点下去后 DSH 里对应的审批卡片也会一起收掉，不闪黑窗。
- **去 DSH 确认**：只把 DSH 切回前台，由你在应用里决定。
- **批准一次**（默认关闭）：需在设置页单独开启；仅当通知里能看到实际命令时出现。令牌 **120 秒**内有效、只能用一次；过期后再点只会切回 DSH，**不会**批准。

</details>

## 常见问题

**装了，但一条通知都没弹。**

先做一个 5 秒判断：**按 `Win + A` 打开通知中心，看那条通知在不在里面。**

- **在通知中心，但屏幕上没弹** → Windows 把横幅压掉了，插件其实已经发出去了。常见原因：开了勿扰 / **正在跑全屏游戏或全屏视频（Windows 会自动进勿扰）** / 通知总开关被关。
- **通知中心里也没有** → 通知根本没被系统接受。再按顺序查：① 设置页「通知状态」那一行说的是什么（它会直接给原因）；② Windows「设置 → 系统 → 通知」里 **DSH** 是否被关闭；③ 插件装完是否重启过 DSH；④ 你正看着那个会话——默认不打扰，想要也弹就打开「在场也提醒」；⑤ 安全软件是否拦了 `powershell.exe`。

**想一次把证据收齐**：把仓库里的 [`diagnose.ps1`](diagnose.ps1) 下载下来，用 Windows PowerShell 跑一遍（`powershell.exe -NoProfile -ExecutionPolicy Bypass -File diagnose.ps1`）。它只读系统状态，会在旁边生成一个 `dsh-notification-diag-*.txt`，里面有：通知身份是否注册、Windows 对这个应用的判定（`ToastNotifier.Setting`）、通知开关的注册表值、插件版本与安装路径、最近的通知历史，以及一条真发的测试通知。

**通知弹了，但点正文、点按钮没反应。**
第 3 步的 `install-notify-protocol.ps1` 没跑，或者跑在别的用户下。跑完不需要重启，直接再试。

**点了「批准一次」，请求并没有被放行。**
令牌只有 120 秒，过期后再点只会切回 DSH。这是设计如此，不是 bug。

**想彻底恢复系统原样？**
看下面的「卸载」，两个卸载脚本会把注册的东西原样撤掉。

## 出问题时会发生什么（自动流程）

这个插件假设**你不会来问**。所以它把"不同机器上的不同失败"归成一张表，每一格都自动处理，并把结论写在设置页那一行：

| 你遇到的 | 插件会自动做的 | 你在设置页看到 |
|---|---|---|
| 没注册通知身份 | 启动时自动注册（只写 HKCU，不需要管理员） | 绿色；「本次已自动修复」 |
| 没注册 `dshnotify://` 协议 | 同上，自动注册 | 黄色 + 「自动修复」按钮 |
| 系统关掉了本应用通知 | **插件直接改注册表打开**（只动 HKCU 下本应用那两项，不需要管理员，也不经 PowerShell） | 绿色；「本次已自动修复：系统通知开关」 |
| 全局通知总开关被关 | 不静默改（影响整机），给一键「打开系统通知」按钮 | 红色 + 一键按钮 |
| 组策略 / 系统级禁用 | 改不了（HKLM 需管理员），如实报告 | 红色：组策略禁止 |
| PowerShell 被安全软件或组策略拦 | 先探一次，拦了就不再瞎跑注册脚本 | 红色：系统不允许调用 PowerShell |
| 发通知的脚本崩了 | **自动换一份不含现场编译的等价脚本重发** | 绿色但注明"用了兜底脚本" |
| 真发失败 | 记下退出码和报错，连续失败会累计 | 红色 + 底层报错原文 |
| 配置看着对、但还没真发过 | 不报"正常"，而是提示验证 | 黄色：还没真发过，点「发送测试通知」 |

**装完第一次启动就把活干完**：检测并配置通知身份、`dshnotify://` 协议、本应用的通知开关（必要时连系统通知总开关一起打开——只在"从没成功过"时做，并在报告里写明）；然后**真发一条测试通知**验证整条链路。设置页会留一份「✅ 安装自检已完成」的报告，说明自动配好了什么，点「知道了」收起。

**错误会直接出现在你眼前**，不用去设置页找：界面右下角会浮出一条窄卡片（只在真出错时出现），写着原因，带「自动修复」「导出诊断」「关闭」。关掉后同一类问题不再打扰，换了新问题才再出现。装完的第一天，插件还会主动真发一条「DSH 通知已接通」——通了就说明这台机器能弹，没通你马上就会看到那条卡片。

**每个状态都配了「下一步点哪个按钮」**：自动修复 / 发送测试 / 导出诊断。点「导出诊断」会把结论、探针、最近一次真实投递的报错拼成一段纯文本**复制到剪贴板**，直接粘给作者就能定位——不含通知正文、不含会话 id、不发网络请求。

插件自己的诊断日志（不含正文）在 `%TEMP%\dsh-notification-delivery.log`，只在投递失败时追加。


插件在**首次加载时会自动调用**这两个注册脚本（可用 `DSH_NOTIFICATION_NO_AUTOREG=1` 关掉后手动跑）。它们都以当前用户身份运行，只写 `HKCU`，**不需要管理员权限**。改动只有三处：

1. 写入本插件的通知身份条目（显示名称 + 图标路径）。
2. 在「开始菜单 → 程序」建一个名为 `DSH` 的快捷方式（若该名字已被占用，改用 `DSH Notification`），让 Windows 识别通知身份。
3. 系统通知设置里因此出现 **DSH** 这一项，可随时关闭。

脚本还会在 `%LOCALAPPDATA%\dsh-notification\aumid-install.json` 记一份安装标记，记录自己建的快捷方式路径；**卸载时只删这里记录的路径**，不会误删别人的 `DSH.lnk`（会在输出里打 `KEPT=`）。两个脚本都可以重复运行，结果一致。

第 3 步的协议注册会额外注册 `dshnotify://`，指向插件目录里的按钮处理程序，卸载脚本会撤销它。

脚本不读取凭据、不访问网络、不修改其他插件或系统设置。

## 隐私与安全提示（请知情后再开）

- **通知内容会留在系统里**：通知正文、会话名、命令预览都会进入 Windows 通知中心，按系统设置保留数天；本插件自己的本地历史只存摘要，最多 200 条、7 天，可在设置页清空。
- **「批准一次」的令牌可被重放**：令牌随通知一起存在 Windows 通知记录里，同一账号下同等权限的进程在 **120 秒**内能读到并重放它，从而替你批准一次请求。所以它**默认关闭**，只在你能接受这个风险时手动开启；重要操作仍建议回 DSH 卡片确认。

## 自检清单

1. 让 DSH 完成一个普通任务并结束一轮；此刻你不在该会话窗口的话，应收到一条中文原生通知。
2. 在设置页切换提示音，应立刻听到声音（选「静音」则无声）。
3. 触发一次需要批准的操作并切走窗口，应收到「需要批准」；点「拒绝」后该请求不执行、应用内卡片消失。
4. 静音时段内不应弹通知；同一轮不应出现多条重复通知。

## 已知边界

- 「批准一次」默认关闭；令牌 120 秒、只能用一次；只有通知里能看到实际命令时才显示。
- 通知按钮的协议 URL 存在系统通知记录里，同账号下其他程序可能读取并伪造点击，**不能当作高安全级别的授权凭证**；重要操作请回 DSH 卡片确认。
- 通知里的命令只是预览（可能被截断），不是完整原文；预览同样进通知中心。
- 子代理产生的事件不推送通知。
- 仅支持 Windows；没有手机推送或远程控制。
- 通知身份由注册脚本创建，卸载前请勿手动删对应注册表项或快捷方式。
- 通知图标的归属依赖一次**现场 C# 编译**（只为了让通知显示成鲸鱼图标）。极少数机器上这一步会失败（PATH 里混进老版 VC 工具链、缺 .NET Framework 组件、杀软拦编译器），此时插件会**自动退化发送**：通知照常弹，只是图标不是鲸鱼。这条退化路径有专门测试守着。

## 卸载

1. 在 DSH 插件管理页禁用并移除 `dsh-notification-focus`，重启 DSH。
2. 撤销通知身份注册：

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<安装目录>\uninstall-aumid.ps1"
   ```

   它只删自己创建的（或安装标记里记录的）快捷方式、通知身份注册表和安装标记。

3. 撤销协议注册（若做过第 3 步）：

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<安装目录>\uninstall-notify-protocol.ps1"
   ```

4. 删掉插件目录。卸载脚本不动你的凭据、配置或其他插件。

## 许可与第三方组件

以 **MIT 许可证**发布，全文见随包的 `LICENSE`：可商用、可修改、可再分发，保留版权声明即可。第三方组件的许可声明见 `THIRD_PARTY_NOTICES.md`。

**图标说明**：本插件使用经裁剪改制的鲸鱼图标（源自 DSH）。上游 MIT 许可只覆盖代码版权，不授权商标或品牌标识；随包使用该图标**不等于**已取得商标授权。若要再分发或商用，请自行评估并替换 `assets/` 下的图标。

## English summary

Native Windows toast notifications for DSH Desktop: task finished, approval needed, waiting for your input, and errors — plus an optional idle reminder, a local history of alert summaries, per-session mute, and opt-in buttons on approval toasts (reject / focus DSH / approve once behind a single-use 120-second token that ships disabled). Windows only, no admin rights needed.

Two steps: install by package name in DSH's plugin page, then restart DSH — on first load the plugin registers its notification identity and the `dshnotify://` protocol by itself (no manual PowerShell needed), so toasts appear and clicks work. The settings page then shows a one-line verdict with a test button. Full documentation above is in Chinese.
