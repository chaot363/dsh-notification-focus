# origin: opencode-agent/hy4-flash-free | 2026-11-27T12:54:37+08:00 | 第三方许可声明：收录上游 MIT 全文；记录用户 11-27 决定沿用官方图标（知情风险）与 LICENSE 待用户选择的大白话说明

# THIRD PARTY NOTICES（第三方许可声明）

> 本文件随 npm 包一起发布（发布用 manifest 的 `files` 已包含本文件）。
> 许可全文保留英文原文，逐字引用，不翻译、不改写——法律文本必须与上游完全一致。

## 1. kongdexu/dsh-win-notify —— MIT License

| 项 | 实测值 |
|---|---|
| 上游仓库 | `https://github.com/kongdexu/dsh-win-notify` |
| 许可证 | MIT |
| 版权声明 | Copyright (c) 2026 kongdexu |
| 本包中被改编的文件 | `install-aumid.ps1` |
| 上游对应源码 | `.dsh-notify/DshToast.cs`（上游 default branch `main`） |
| 精确全文来源（已锁定 commit） | `https://github.com/kongdexu/dsh-win-notify/blob/74991d0bbcb6efed63d1caa824c6c19285732e55/LICENSE` |
| 取证方式（2026-11-26 实测） | `gh api repos/kongdexu/dsh-win-notify/license` 与 `raw.githubusercontent.com/kongdexu/dsh-win-notify/main/LICENSE` 两路取回，内容一致 |

**改编说明（如实陈述）**：`install-aumid.ps1` 中"用 COM `IPropertyStore` 给开始菜单快捷方式写入 `PKEY_AppUserModel_ID`、并在 `Commit()` 之后二次 `Save()` 才能落盘"的实现，实质性复制/改编自上游 `DshToast.cs`。按 MIT 第 1 条，本文件随分发包保留上游版权声明与许可全文。

> `install-aumid.ps1` 的脚本头注释已于 2026-11-27 改为"改编自 kongdexu/dsh-win-notify 的 DshToast.cs（MIT，见 THIRD_PARTY_NOTICES.md）"。此前"本分支无权限改 .ps1"的限制属于旧工作树时代，现已不适用。

### MIT License 全文（逐字引用，来源见上表）

```
MIT License

Copyright (c) 2026 kongdexu

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 2. 图标来源【用户决定：沿用 DSH 官方图标】

`assets/icon.ico` 与 `assets/icon-transparent.png` 的鲸鱼图形，据 `docs/PUBLIC-RELEASE-CHECKLIST.md` 记录：源自 DSH（商业软件），经裁剪改制属演绎作品，存在商标/品牌混淆风险。上游 `deepseek-ai/deepseek-harness` 虽为 MIT，但 **MIT 不授权商标、品牌标识或商业外观**。

> 【用户决定】用户于 **2026-11-27** 明确决定：**沿用 DSH 官方这个图标（现有鲸鱼图标），不换自绘图标**。这是用户在知道下述风险后作出的知情决定，本文件只如实记录，**不替用户做法律判断**。用户以后可改主意；若日后改主意换成自绘图标，需同步更新 `assets/**` 与本文件。

> 【风险提示】MIT 只覆盖上游**代码**的版权授权，**不授权商标、品牌标识或商业外观**。因此"沿用官方图标"**不等于已获授权，也不等于已清版权**。本文件不声称任何商标或品牌授权已经取得；是否接受这个风险由用户自行承担。以上是事实与风险的如实提示，**不是 agent 的法律结论**。

## 3. 本包自身代码的许可证【待用户选择】

许可证（LICENSE）说白了就是一句话：**你允许别人怎么使用、复制、修改你的代码**。把这句话写清楚，别人才能放心用，你也知道自己放弃了什么权利。

常见几种选择，用大白话说：

| 选项 | 大白话含义 |
|---|---|
| 什么都不写（没有 `LICENSE` 文件） | 别人**默认不能用**：没看到你的授权，法律上就是不许可，想用的人得先来问你。注意这不等于"别人绝对拿不走"，只是你没给出许可。 |
| MIT | 基本可以**随便用**：复制、改、商用、再发布都行，唯一要求是**保留原版权声明和许可文本**。这是最宽松、最常见的开源选择。 |
| 私有 / 不授权 | 明确**别人不能用**，代码只归你自己（或你指定的范围）；可以写一份自定义许可，也可以干脆不公开源码。 |
| 其他开源许可（如 Apache-2.0、GPL 等） | 各有一套额外条件，比如保留声明、改动要标注、或要求衍生作品也开源；选之前需要用户自己看清条款。 |

> 【用户决定】许可证最终由用户自己选：**当前状态为「待用户选择」**，本文件不预设许可类型、不替用户拍板，也不写"已选 MIT"之类的话。决定后须新增 `LICENSE` 文件并把它加入发布用 manifest 的 `files`（当前发布用 manifest 刻意不带 `license` 字段）。用户以后可改主意，改后同步更新本节与 `LICENSE`。

## 4. 待补项（发布执行清单）

- [x] 图标方案【用户决定，2026-11-27】：用户明确决定沿用 DSH 官方图标（知情风险，见 §2），`assets/**` 不变，本文件已据此更新。用户以后可改主意。
- [ ] 用户决定本包自身许可证（待用户选择，见 §3），新增 `LICENSE` 并加入 `files`。
- [x] 将 `install-aumid.ps1` 脚本头注释中的"参考"改为"改编自"（2026-11-27 已完成，BOM 与语法已验证）。
- [ ] 发布前复核上游 LICENSE commit 是否变化；若变化，更新第 1 节的锁定 SHA 与全文。
