# dsh-notification-focus

[![npm](https://img.shields.io/npm/v/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![tests](https://github.com/chaot363/dsh-notification-focus/actions/workflows/test.yml/badge.svg)](https://github.com/chaot363/dsh-notification-focus/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6)

DSH Desktop 的 Windows 原生通知插件。四类事件弹成中文系统通知：**任务完成、需要批准、等你回答、执行出错**；可选空闲提醒。审批通知上可以直接点「拒绝」或「批准一次」。

![审批通知：拒绝 / 去 DSH 确认 / 批准一次](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-approval.png)

![任务完成通知](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/screenshot-complete.png)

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

完全退出并重启 DSH。插件加载时会**自动**把能做的事做完：

1. **找现成的通知身份**——如果 DSH 自己已经在开始菜单注册过通知身份（正常的桌面版安装都满足），插件**直接复用它**：不注册新身份、不建快捷方式、不改 DSH 的通知设置；
2. 只有在找不到可用身份时，才注册本插件自己的身份（只写 `HKCU`，不需要管理员）；
3. 需要时补上 `dshnotify://` 协议（点通知按钮要用）；
4. 真发一条「DSH 通知已接通」验证整条链路，并把结果写进设置页。

**第 3 步 · 确认（10 秒）**

DSH 设置 → 「通知提醒」，看**「通知状态」**那一行：

- 绿色「通知链路正常」→ 成了；
- 状态行下面会写清楚**用的是哪个身份、有没有改动系统设置**；
- 黄色/红色会直接告诉你原因（例如"Windows 把 DSH 的通知横幅关掉了——通知只会进通知中心"），旁边那颗按钮就是入口：能自己修的是**「自动修复」**，必须你决定的给**「打开 Windows 通知设置」**，不确定时是「重新检查」；
- 再点一下「发送测试通知」，会弹一条真通知并回显结果；失败会说明原因，不会假装成功。

> 如果实际用的是 DSH 自己的通知身份，Windows「设置 → 系统 → 通知」里对应的是 **DeepSeek Harness** 这一项，插件不会替你改它。

<details>
<summary><b>自动注册动了什么？不想让它自动做怎么办？</b></summary>

**默认不会注册任何新身份。** 只有"找不到现成身份"时，才会调随包的两个脚本自己注册，行为和手动运行**完全一样**，只写 `HKCU`（当前用户，不需要管理员），共三处：

1. `HKCU\Software\Classes\AppUserModelId\DshNotification`（通知身份的显示名与图标）
2. 开始菜单里一个 `DSH.lnk` 快捷方式（名字被占用时用 `DSH Notification.lnk`，绝不覆盖别人的）
3. 安装标记 `%LOCALAPPDATA%\dsh-notification\aumid-install.json`（卸载时只删这里记录的路径）

另外，当"本应用通知开关/横幅被关掉"且用的是**本插件自己的**身份时，插件会用 `reg.exe` 把这两项打开（只改这个应用条目，并在安装报告里写明）。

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

- **在通知中心，但屏幕上没弹** → Windows 把横幅压掉了，插件其实已经发出去了。现在这几种情况插件自己就能查出来，并写在设置页「通知状态」里：
  - 「**本应用的通知横幅被关掉了**」→ 点状态旁的「自动修复」（只改这个应用条目）；
  - 「**Windows 正开着免打扰（专注助手）**」/「**屏幕锁着或会话无人**」→ 插件不会替你关勿扰，自行处理即可；
  - 正在跑全屏游戏或全屏视频时，Windows 会自动进勿扰，这是系统行为。
- **通知中心里也没有** → 通知根本没被系统接受。按顺序查：① 设置页「通知状态」那一行说的是什么（它会直接给原因，并给对应的按钮）；② Windows「设置 → 系统 → 通知」里对应这一项是否被关闭——如果用的是 DSH 自带身份，名字是 **DeepSeek Harness**，点「打开 Windows 通知设置」可直接跳过去；③ 插件装完是否重启过 DSH；④ 你正看着那个会话——默认不打扰，想要也弹就打开「在场也提醒」；⑤ 安全软件是否拦了 `powershell.exe`。

**想一次把证据收齐**：把仓库里的 [`diagnose.ps1`](diagnose.ps1) 下载下来，用 Windows PowerShell 跑一遍（`powershell.exe -NoProfile -ExecutionPolicy Bypass -File diagnose.ps1`）。它只读系统状态，会在旁边生成一个 `dsh-notification-diag-*.txt`，里面有：通知身份是否注册、Windows 对这个应用的判定（`ToastNotifier.Setting`）、通知开关的注册表值、**横幅开关 / 全局通知开关 / 系统免打扰状态**、插件版本与安装路径、最近的通知历史，以及一条真发的测试通知。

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
| 缺通知身份，但 DSH 自己已有可用身份 | **直接复用**：不注册新身份、不建快捷方式、不改 DSH 的通知设置 | 绿色；「用的是 DSH 自带的通知身份」 |
| 缺通知身份，且找不到可用身份 | 注册本插件自己的身份（只写 HKCU，不需要管理员） | 绿色；「本次已自动修复」 |
| 没注册 `dshnotify://` 协议 | 同上，自动注册 | 黄色 + 「自动修复」按钮 |
| 系统关掉了本应用通知 | 用 `reg.exe` 直接打开（只动 HKCU 下本应用那几项） | 绿色；「本次已自动修复：系统通知开关」 |
| **本应用的通知横幅被关掉** | 同上，顺带把 `ShowBanner` 打开（只动本应用） | 绿色；否则红色 + 「自动修复」 |
| **全局通知总开关被关** | 不静默改（影响整机），给一键「打开系统通知」按钮 | 红色 + 一键按钮 |
| **免打扰 / 专注助手开着** | **不改**（那是用户的意图），如实说明 | 黄色：通知只会进通知中心 |
| **屏幕锁着 / 会话无人** | 不猜，如实说明 | 黄色 |
| 组策略 / 系统级禁用 | 改不了（HKLM 需管理员），如实报告 | 红色：组策略禁止 |
| PowerShell 被安全软件或组策略拦 | 先探一次，拦了就不再瞎跑注册脚本 | 红色：系统不允许调用 PowerShell |
| 真发失败 | 记下退出码和报错，连续失败会累计 | 红色 + 底层报错原文 + 「导出诊断」 |
| 配置看着对、但还没真发过 | 不报"正常"，而是提示验证 | 黄色：还没真发过，点「发送测试通知」 |

**用 DSH 自带身份时，插件绝不替你做决定**：如果你把「DeepSeek Harness」的通知关了，插件不会去改回来（那会连带影响 DSH 自己的通知），而是改用**自己注册的身份**，只影响插件这一条；实在改不了的情况给「打开 Windows 通知设置」按钮，让你自己点。

**装完第一次启动就把活干完**：解析通知身份 → 补协议 / 必要开关 → **真发一条测试通知**验证整条链路 → 写一份安装报告。设置页会留一份「✅ 安装自检已完成」，说明用的是哪个身份、**这一次具体写了什么**（例如补注册了点击协议），点「知道了」收起。如果第一次没通过（例如系统当时还没认出刚注册的身份），会在之后 10 分钟内、最多 3 次重试，而不是一次失败就永久放弃。

**错误会直接出现在你眼前**，不用去设置页找：界面右下角会浮出一条窄卡片（只在真出错时出现），写着原因，带「自动修复 / 打开 Windows 通知设置 / 导出诊断 / 关闭」。关掉后同一类问题不再打扰，换了新问题才再出现。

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
- **复用 DSH 自己的通知身份意味着"通知以 DSH 的名义发出"**：Windows 通知中心会把插件通知和 DSH 自己的通知归在同一项（**DeepSeek Harness**）下，共用条数上限、共用"清除全部"。这是零系统改动的代价，换来的是不需要在你机器上注册任何东西。
- 插件只接受名字里带 `dsh` / `deepseek` 的身份，并且要求它真的出现在开始菜单的应用列表里；**不会**借用其它应用（例如资源管理器）的身份发通知。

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
- 通知身份若由本插件自己注册，卸载前请勿手动删对应注册表项或快捷方式；若是复用 DSH 自带的身份，卸载时没有需要还原的东西。
- 免打扰 / 专注助手开着时，通知只会进通知中心——插件不会替你关掉它（这是你自己设的）。全屏游戏或视频时 Windows 也会自动如此。
- 极端环境改不了：组策略禁用通知（HKLM）、机器没有桌面会话（服务方式启动 / 远程断开 / Server Core）、安全软件拦掉 `powershell.exe`。这三种插件会**如实说明**，不给假按钮。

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
