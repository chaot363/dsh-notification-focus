# dsh-notification-focus

[![npm version](https://img.shields.io/npm/v/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![npm monthly downloads](https://img.shields.io/npm/dm/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![DSH Desktop](https://img.shields.io/badge/DSH%20Desktop-%3E%3D0.3.0--rc.1-5B21B6)](https://github.com/chaot363/dsh-notification-focus)
![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-4B5563)
![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
[![MIT License](https://img.shields.io/badge/license-MIT-blue)](https://github.com/chaot363/dsh-notification-focus/blob/main/LICENSE)
[![tests](https://github.com/chaot363/dsh-notification-focus/actions/workflows/ci.yml/badge.svg)](https://github.com/chaot363/dsh-notification-focus/actions/workflows/ci.yml)
![6 Languages](https://img.shields.io/badge/6%20Languages-EN%20%7C%20%E7%AE%80%E4%B8%AD%20%7C%20%E7%B9%81%E4%B8%AD%20%7C%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%7C%20%E9%9F%A9%EA%B5%AD%EC%96%B4%20%7C%20%D0%A0%D1%83%D1%81%D1%81%D0%BA%D0%B8%D0%B9-4B5563)

**專為 DSH Desktop 與 DSH Web 雙端打造的專注感知通知——盯著畫面時安靜不打擾，切換視窗立刻提醒，不錯過任何核准、提問或工作完成。**
- **桌面與 Web 全面支援：** Windows 原生 WinRT Toast、macOS（`terminal-notifier` / `osascript`）與 Linux Freedesktop D-Bus 原生通知，以及 DSH Web 瀏覽器通知與可開關的 **`🔔 / ✅ (N)` 標籤頁標題與 App 角標**。
- **貼合真實工作流程：** 即時多語語音播報 TTS（`0.5×–2.0×`）、專注感知靜音時段、**12 範本去識別化僅中繼資料離席 Webhook**（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`Server醬`、`PushPlus`、`Gotify`），以及 **Windows / Linux 可選通知內核准**（macOS 提供原生通知 + 語音播報 + Webhook）。

> **預設零對外網路呼叫、免管理員權限：** 相容 **DSH Desktop 0.3 / 0.4**（`engines.dsh >=0.3.0-rc.1`）與 **DSH Web**；只有在你明確開啟並設定離席 Webhook 時才會發出公網 HTTPS 請求（預設關閉）。

[English](https://github.com/chaot363/dsh-notification-focus/blob/main/README.md#english) | [简体中文](https://github.com/chaot363/dsh-notification-focus/blob/main/README.md#简体中文) | [繁體中文](#繁體中文) | [日本語](./README.ja.md) | [한국어](./README.ko.md) | [Русский](./README.ru.md)

文件：[安全性政策](./SECURITY.md) · [貢獻指南](./CONTRIBUTING.md) · [變更記錄](./CHANGELOG.md)

---

## 繁體中文

為 DSH Desktop 打造的跨平台專注感知通知，懂得什麼時候該保持安靜：Windows 使用原生 WinRT toast、macOS 與 Linux 使用原生通知、DSH Web／無桌面／遠端工作階段自動回退為瀏覽器通知。四類事件加上選用的閒置提醒，提供六種語言，具備專注感知、Windows 點擊跳回（macOS 可選 `terminal-notifier` 提供點擊聚焦）、音效與語音播報、依工作階段／工作區靜音，以及永遠不離開本機的通知紀錄。

### 畫面截圖

![DSH Notification Focus 總覽：Windows、macOS、Linux 與 Web 原生通知](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/01-hero-overview-zh-TW.png)

| 六語切換 · 深色與淺色主題 | 快速預設與音訊工作台 |
|:---:|:---:|
| ![六語介面語言切換器，以及深色與淺色 DSH 設定檢視](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/02-multilingual-themes.png) | ![快速預設、分類音效試聽、音量滑桿、自訂音訊選擇與語音播報](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/03-smart-presets-audio.png) |
| **專注感知與智慧靜音** | **本機紀錄與跨平台引擎** |
| ![專注抑制、勿擾與靜音時段、工作區靜音與選用通知內核准流程](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/04-approval-focus-dnd.png) | ![帶篩選標籤的本機通知紀錄與四平台投遞矩陣](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/05-history-crossplatform.png) |

*展示卡片用於說明外掛真實能力（並非作業系統原始截圖）。*

### 平台支援矩陣

| 平台 | 投遞方式 | 主要能力 | 驗證說明 |
|---|---|---|---|
| **Windows 10/11（DSH Desktop）** | 原生 **WinRT Toast** 通知（Host） | 四類事件 + 閒置提醒；通知內 **拒絕 / 前往 DSH 確認** 與選用、綁定參數的 **核准一次**；語音播報（`speak.ps1`，語速 `ttsRate` 0.5×–2.0×）；本機音訊（原生 `Browse…` 選擇，8 種格式；其中 `.ogg`/`.opus` 播放取決於系統已安裝編解碼器，`.wav`/`.mp3`/`.m4a` 開箱即用）與 0–100% 音量滑桿；Windows 勿擾模式閘門；AUMID 身分與點擊跳回 | **旗艦平台 —— 已完成全量真機驗證** |
| **macOS（DSH Desktop）** | 透過 **`terminal-notifier`**（選用，優先）或內建 **`osascript`** 回退發送原生通知（Host） | 四類事件 + 閒置提醒；內建 `osascript` **不支援點擊跳回**，選用安裝 `terminal-notifier` 才提供點擊聚焦（`-activate`）；**`afplay`** 本機音訊與音量（8 種格式）；**`say`** 語音播報與 `ttsRate`；原生 **`choose file`** 音訊選擇器；專注／勿擾探測（`Assertions.json` + `defaults` 回退，fail-open）；無桌面或無可用後端時自動回退為 **Web 通知** | 由 macOS GitHub Actions CI 任務涵蓋；實機冒煙測試在非 macOS 上自動略過 |
| **Linux（DSH Desktop / Server）** | 透過 `gdbus`（`org.freedesktop.Notifications`）或 `notify-send` 發送原生 **Freedesktop** 通知（Host） | 四類事件 + 閒置提醒；緊急程度分級、`replaces_id` 合併；可選開啟的 **L8 D-Bus 核准動作**（預設關閉，需通知守護程序具備 `actions` 能力）；PipeWire / PulseAudio 本機音訊（`pw-play` / `paplay` / `ffplay` / `aplay`）；**`spd-say` / `espeak-ng` / `espeak`** 語音播報與 `ttsRate`；原生 **`zenity` / `kdialog`** 音訊選擇器（8 種格式）；fail-open 勿擾探測（GNOME / dunst / KDE）；無桌面／遠端環境自動回退為 Web 通知 | 由跨平台 CI（`ubuntu-latest`，安裝 `dbus` / `libnotify-bin` / `libglib2.0-bin`）與真實 Ubuntu VPS E2E 涵蓋。**Wayland 下的視窗焦點搶占取決於桌面合成器策略** |
| **DSH Web / 任意系統回退** | 標準瀏覽器 **`Notification` API** + Web Audio 提示音 | 無可用原生後端（無桌面、遠端、不支援的系統）時自動回退；失焦分頁標題標記（`🔔` / `✅`）、App Badge、Web Audio 提示音；無需任何未簽章的原生輔助程式 | 由三平台 GitHub Actions CI（`windows-latest`、`macos-latest`、`ubuntu-latest`）守護 |

### 功能特色

**專注感知的原生通知**

- 四類事件：**工作完成**、**需要核准**、**等待輸入**、**執行錯誤**；另有選用的**閒置提醒**（一輪結束後你遲遲未回來時提醒一次）。
- 當你正看著作用中的工作階段時會抑制通知；切換視窗或無法判斷焦點時照常提醒。另提供「即使在專注中也通知」開關。
- 三行結構化文案：狀態標題、工作階段名稱，以及工作完成時**一小段經清洗的回覆摘要**（最多 140 個 Unicode 碼點，移除表情符號、Markdown 強調符號與非法 XML 字元）。它絕非完整原始對話，也不保證在這段短摘要之外另做機敏資訊去識別化；請勿把憑證寫入可能被摘要的文字中。

**跨平台原生投遞，同一份設定**

- **Windows：** 原生 WinRT toast，具備 AUMID 身分、通知內按鈕與點擊跳回。
- **macOS：** 透過選用 `terminal-notifier` 或內建 `osascript` 回退原生投遞，搭配 `afplay` 音訊、`say` 語音、`osascript` `choose file` 音訊選擇器與 fail-open 專注模式勿擾探測。內建 `osascript` **不支援點擊跳回**；選用安裝 `terminal-notifier` 才提供點擊聚焦（`-activate`）。
- **Linux：** 透過 `gdbus` / `notify-send` 發送原生 Freedesktop D-Bus 通知，搭配 PipeWire / PulseAudio 播放、`spd-say` / `espeak-ng` / `espeak` 語音、`zenity` / `kdialog` 音訊選擇器與 fail-open GNOME / dunst / KDE 勿擾探測。可選開啟的 **L8 D-Bus 核准動作**（預設關閉）僅在通知守護程序宣告 `actions` 能力時啟用。
- **任意系統 / DSH Web 回退：** 瀏覽器 `Notification` API + Web Audio 提示音、失焦分頁標題標記（`🔔` / `✅`）與 App Badge；無桌面或無可用原生後端時自動啟用。可用 `DSH_NOTIFICATION_CHANNEL`（`auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web`）手動指定。

**內建六種介面與通知語言**

- English、简体中文、繁體中文、日本語、한국어、Русский。
- 自動跟隨 DSH 語言，也可在設定中手動選擇；設定頁與通知文字使用同一種語言。

**點擊跳回與選用的通知內核准操作**

- 點擊通知內文跳回對應 DSH 工作階段僅在 **Windows WinRT** 提供；macOS 內建 `osascript` 後端**沒有點擊跳回**，選用 `terminal-notifier` 可加入點擊聚焦（`-activate`）。**`clickEnabled` 預設為 `true`**，可隨時關閉。
- 核准通知可顯示**拒絕／前往 DSH 確認**按鈕（`approvalButtons` 預設為 `false`，需自行開啟）；在 Linux 上它們是可選開啟的 L8 D-Bus 核准動作，預設關閉並以守護程序 `actions` 能力為前提。
- **核准一次**為進階選用功能，**`approveEnabled` 預設為 `false`**。僅在確實取得命令預覽時出現，使用單次有效、最多 120 秒且綁定真實工具呼叫及其參數的權杖；**絕不呼叫 `ctx.approval.decide` 或 `ctx.approval.request`**，DSH 應用程式內的核准卡片仍是最終依據。拒絕按鈕的權杖同樣僅能使用一次，有效期 30 分鐘。

**音效、語音播報與系統勿擾感知**

- 每類事件可選 8 種 Windows 內建提示音加靜音（共 9 個選項），選取當下立即試聽；macOS 與 Linux 同樣支援 **8 種本機音訊格式**。
- 每類都可指定本機音訊檔：**`.wav`、`.mp3`、`.m4a`、`.wma`、`.aac`、`.flac`、`.ogg`、`.opus`**（共 8 種格式，單檔不超過 25 MB）。`.wav` / `.mp3` / `.m4a` 開箱即用；Windows 上 `.ogg` / `.opus` 播放取決於系統已安裝編解碼器。Windows 用原生 **`Browse…`** 選擇，macOS 用 **`choose file`**（`osascript`），Linux 用 **`zenity` / `kdialog`**。
- 語音播報摘要，可挑選朗讀聲音與語速 **`ttsRate`**（**0.5×–2.0×**，預設 1.0×）：Windows SAPI、macOS **`say`**（可選語音與語速）或 Linux **`spd-say` / `espeak-ng` / `espeak`**。語音與自訂音效同時開啟時只播語音。
- 選用：系統勿擾啟用時，將語音與自訂音效靜音（預設關閉；無法讀取系統狀態時 fail-open 照常播放）。Windows 讀取專注助理／勿擾狀態，macOS 探測 Focus / DND（`~/Library/DoNotDisturb/DB/Assertions.json`，以 `defaults` 回退），Linux 探測 GNOME / dunst / KDE。通知本身不受影響；**核准通知不受此音效靜音限制**，在勿擾模式下仍會播音，避免錯過待核准事項。

**依工作階段／工作區靜音＋本機紀錄**

- 工作階段依工作區分組，可按工作區或工作階段名稱搜尋；可單獨靜音某個工作階段 🔕 或整組靜音，也一樣容易恢復（最多 200 個靜音工作階段）。
- 可重新命名目前工作階段並寫回 DSH（80 位元組上限）。
- 靜音時段以 `HH:mm` 設定，支援跨午夜（例如 `22:00–07:00`）。
- **History v2** 本機紀錄只保存通知摘要（最多 200 則、保留 7 天，清單顯示最近 20 則）：穩定條目 ID、投遞結果 **`result`** 徽章與 Webhook **`dropped`** 徽章、重新整理、單筆刪除、依類型／工作階段／Webhook 結果篩選與搜尋，以及僅含白名單欄位的去識別化 JSON 匯出（絕不含 URL、憑證或工作階段內文）。

**不需管理員、預設零外部連線的隱私與診斷**

- 不需要管理員權限，**預設零對外網路呼叫；只有在你明確開啟並設定 Webhook 時才會發出公網 HTTPS 請求**，零 npm 執行期依賴。若機器上已有 DSH 通知識別身分即直接沿用；需要外掛自行註冊時僅寫入 `HKCU`（另加開始功能表捷徑與安裝標記）。可設定 `DSH_NOTIFICATION_NO_AUTOREG=1` 關閉自動註冊。
- 若 Windows 全域通知開關為關閉，只會在「從未成功投遞過、且本次安裝尚未自動修復過」的首次安裝時自動開啟一次；之後設定頁只提供按鈕。
- 預設唯一的 `fetch` 指向 DSH 自身的本機外掛路由（同源）。唯一的明確可選例外是**離席中繼資料 Webhook**（預設關閉）：支援 12 種範本（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`Server醬`、`PushPlus`、`Gotify`）、3 種觸發（`away`、`urgent`、`always`）、單一來源公網 HTTPS + SSRF 契約（`webhook-contract.js`、`redirect: 'error'`）、有界重試／退避（含 `Retry-After`）、`dropped` 可觀測性（佇列滿／被清除會記錄到歷程與遙測）、可選安全自訂請求標頭（最多 8 個，拒絕禁用／逐跳標頭）與僅限 `generic` 範本的自訂 JSON 範本、非敏感遙測計數器、URL 輸入遮罩與**測試 Webhook** 按鈕。它**只傳送去識別化後的結構中繼資料**——事件類型、工作階段標題、回合耗時／工具計數與時間戳——且**絕不傳送 AI 回覆內文、聊天內容、核准命令預覽或原始錯誤資訊**；常見權杖／金鑰模式會在傳送前自動遮罩為 `***`。全部 5 個敏感／自訂欄位 —— **`webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate`**（位址、開關、加簽金鑰、自訂請求標頭與自訂 JSON 範本）—— 都會在**設定備份／匯出／匯入與診斷報告**中自動移除。
- 設定與安裝標記存放於平台狀態目錄（Windows `%LOCALAPPDATA%\dsh-notification`、macOS `~/Library/Application Support/dsh-notification`、Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`）；紀錄在 Windows 同目錄，在 macOS／Linux 位於 `$XDG_DATA_HOME/dsh-notification/`（預設 `~/.local/share/dsh-notification/`）。投遞腳本與日誌僅落在暫存目錄。Windows 登錄檔只寫 `HKCU`；macOS 與 Linux 不寫登錄檔。
- 設定頁提供一鍵健康檢查，以及面向 `#3`/`#4` 的**引導式排錯卡片**與一鍵**複製去識別化診斷報告**（自動移除 Windows／POSIX 個人路徑如 `/Users/<name>`、`/home/<name>`、`errorTail`、通知內文、工作階段 id 與全部 Webhook 憑證／請求標頭／範本），並隨包附上 `diagnose.ps1` 供手動蒐證。

**兩個入口，同一份設定** —— 側欄「設定 → 通知提醒」，以及外掛詳情頁內嵌的表單；變更會自動儲存。

**工作流程、音訊與投遞升級**

- **快速預設與可摺疊進階設定：** 一鍵套用 **標準**、**始終通知**、**僅核准** 預設，成套切換相關開關；進階設定分區可摺疊，頁面更清爽。
- **原生音訊選擇器與音量滑桿：** Windows 用原生 `Browse…`，macOS 用 `choose file`（`osascript`），Linux 用 `zenity` / `kdialog` 挑選自訂音訊檔；音量 **`0–100%`** 滑桿搭配即時試聽。
- **失焦分頁標題標記、App Badge 與投遞失敗狀態列：** DSH 頁面失焦時分頁標題顯示 `🔔` / `✅` 標記，App Badge 追蹤待處理數量；通知可能被攔截時顯示投遞失敗狀態列。
- **更豐富的完成通知與合併：** 完成通知附帶本輪耗時與 Top-3 工具摘要；透過 `tag` / `group` 合併同類 toast，避免重複堆疊。
- **紀錄升級：** 顯示總數、行內一鍵 **複製**、依友善工作階段標題篩選的工作階段篩選標籤。
- **macOS 原生投遞：** 優先使用 `terminal-notifier`、`osascript` 回退，搭配 `afplay` 音訊與音量、`say` 語音、`choose file` 選擇器、fail-open 專注模式勿擾探測，無桌面時自動回退為 Web 通知。
- **Linux 語音與原生選擇器：** `spd-say` / `espeak-ng` / `espeak` 語音播報與 `zenity` / `kdialog` 音訊選擇器，搭配 Freedesktop D-Bus 通知與 fail-open 勿擾探測。
- **明確投遞通道：** 可透過 `DSH_NOTIFICATION_CHANNEL` 指定 `auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web`（見下方環境變數參考）。

**0.7.6 亮點**

- **DSH `0.4.1-alpha.2` 原生適配：** 新增 Computer Use（CUA）靜默視窗、可設定的排程任務通知模式與遠端 Web 鏡像通知開關。
- **Webhook Pro 多目標管理：** 在設定頁直接管理最多 4 個獨立離席中繼資料 Webhook 目標，支援依通道／工作區路由、啟停、測試、編輯與移除，網域遮罩顯示，設定匯出與診斷報告零明文外洩。
- **淺深雙主題介面精修與滾輪靜音時段選擇器：** 精修淺色／深色雙主題視覺層次，減少邊框雜訊，升級單色音訊推桿與 SVG 圖示、統一 4 欄紀錄 KPI 列、附「每日」快捷晶片的雙欄滾輪靜音時段選擇器、行內單位數值輸入框與 6 語自然文案。
- **瞬開與 0.0% 閒置 CPU 效能：** 移除 Electron 算繪器／GPU 閒置動畫（零 `backdrop-filter` 與 `infinite` 動畫），導入非阻塞冷啟動 `/status?fast=1`、依需求延遲載入分頁／TTS 語音清單／歷史紀錄，以及 0ms 溫重開水合快取。

**0.7.5 亮點**

- **多路中繼資料 Webhook（最多 4 個目標、12 種範本）：** 可同時設定最多 4 個獨立 HTTPS Webhook 目標（`webhookTargets`），涵蓋 12 種範本（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`Server醬`、`PushPlus`、`Gotify`），各自擁有範本、觸發條件、事件類型篩選、靜音策略、富卡片開關、唯寫 HMAC-SHA256 加簽金鑰與自訂請求標頭；設定備份與診斷報告嚴格去識別化並移除憑證，絕不傳送原始對話或命令內容。
- **突發通知彙整（`digestWindowSec`）：** 可選 `0`（關閉）或 `5..60` 秒視窗，將短時間密集的完成／錯誤／閒置事件合併為單筆摘要，並對核准（`approval`）與等待輸入（`needs-input`）強制直通絕不延遲。
- **Windows / Linux 自動清理舊通知（`autoDismissToasts`）：** 核准完成或回到焦點時自動清除過期桌面通知（Windows 透過純 ASCII `dismiss-toast.ps1`，Linux 透過 D-Bus `CloseNotification`；macOS 提供原生通知 + TTS + Webhook，不提供通知內核准按鈕或自動清理）。
- **本機 7 天洞察、去識別化 Markdown 匯出與工作區優先級規則：** 本機 7 天 KPI 統計列（`GET /history/insights?days=7`，含核准中位回應時間，零外部遙測）、篩選後去識別化 Markdown 匯出（`GET /history/export?format=md`）、工作區 `muted` / `urgent-only` / `always-notify` 規則（`workspaceRules`，僅存本機），以及模組化 `src/client/**` 建置與 5 模組 `routes/*.js` 架構。
- **DSH 0.4.x 原生支援與安全加固：** 側欄原生 `settings.section.icon` 鈴鐺圖示（`0.3.x` 安全回退）、僅限擁有者的路由鑑權（非 owner 遠端／LiveShare 存取回傳 `403`）、`uiSession:sessionStatus` 在席狀態徽章、`ja`/`ru` 內建語言相容、CUA 被動 `user-questions/request` 觀察、`approval/policy: 'never'` 守衛、排程背景排除、唯寫 `webhookSecret`（`hasWebhookSecret`）、帶 DNS 校驗的 Webhook SSRF 防護，以及跨日誌、`toast-text.js`、`health.js` 與 `diagnose.ps1` 的去識別化加固。
- **智慧提醒與專注控制：** 待處理核准／等待輸入的重複提醒（`repeatPendingSec`，最多 3 次，處理／回覆／回到焦點自動取消，並可觸發單次僅中繼資料離席 Webhook 升級）；依星期靜音排程（`quietDays`，支援跨午夜）與「靜音與規則」內的**快速稍後提醒**（`15m/30m/1h/2h`）；持久化工作區級靜音（`mutedWorkspaces`，上限 50，支援離線管理，僅存本機不匯出）；依類型發送測試通知（`success`、唯讀 `approval` 展示、`needs-input`、`error`、`idle`）；Windows/macOS/Linux 即時 TTS 語音與語速試聽；設定頁內即時非敏感 Webhook 遙測條（`Sent/Failed/Dropped/Retries`）。
- **Webhook v2 富卡片與載荷控制：** 僅中繼資料富卡片（`payloadFormat: 'card'`，適用 Feishu / DingTalk / WeCom / Discord / Slack）、依事件類型篩選（`webhookKinds`）、獨立靜音時段策略（`webhookQuietPolicy`）、保留已存自訂請求標頭修補、`generic` JSON 範本即時預覽、每次重試重新 HMAC 加簽與無死鎖取消。
- **三端可靠性與介面打磨：** macOS Apple Silicon Homebrew 路徑解析 + `osascript` 自動回退與 Sonoma/Sequoia TCC 處理；Linux `DBUS_SESSION_BUS_ADDRESS` 注入、`WIN_TO_LINUX_SOUND` 對應、`xdg-open dsh://open`、依桌面排序的勿擾與 `TTS_VOICE`；Windows `play-file.ps1` `#`/`%` URI 修復、`-Volume 0` 快速退出、`preview-sound.ps1 -Volume`、Win11 Issue #5 登錄檔修復防循環與即時焦點 `/navigate` 輪詢；真正的 React `SettingsErrorBoundary`、單飛設定寫入協調器、篩選後 History v2 匯出、滑順數值輸入，以及完整 6 語對稱（原生 `i18n-packs.js`，Host 306 鍵 + Client 612 鍵）。

**0.7.3 亮點**

- **三端原生深度：** Windows 投遞腳本加固（`preview-sound.ps1`、`play-file.ps1`、`notify-action-handler.ps1`、`system-dnd.js` 真實父程序 `StartTime` 與時鐘跳躍 fail-open、`diagnose.ps1` host-vs-own AUMID 解析、`speak.ps1 -Rate`）；macOS TCC 感知勿擾探測、`terminal-notifier -activate`、唯讀前景應用程式探測、能力探測與 `say -r`；Linux D-Bus 能力探測、豐富提示／圖示與在地化 `openLabel`、守護程序無上限自癒（`degraded` + `SIGKILL`）、多桌面環境勿擾鏈、`qarma`、`previewLinuxSound` / `listLinuxVoices` / `ttsRate`，以及**可選開啟的 L8 D-Bus 核准動作**（預設關閉，絕不呼叫 `ctx.approval.decide/request`）。
- **Extended Webhook v2 與統一 `webhook-contract.js`：** 設定、傳送與測試共享單一來源 SSRF 契約；有界重試（`maxRetries=2`，`300ms`/`900ms` 退避，`Retry-After` 上限，`dispose()`）；佇列滿／被清除的 **`dropped`** 可觀測性；非簽章金鑰解耦；最多 8 個安全自訂請求標頭（含禁用／逐跳黑名單）；僅限 `generic` 範本的 JSON 轉義自訂範本；非敏感遙測計數器；設定備份／匯出／匯入與診斷報告嚴格移除全部 5 個 Webhook 敏感鍵（`webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate`）。
- **History v2：** `SCHEMA_VERSION=2` 並自動遷移 v1、穩定唯一 `id`、`result` 投遞徽章與 `dropped` 狀態、單筆 `remove`、帶篩選的 `list` 與僅含白名單欄位的去識別化 `exportEntries`。
- **P0 隱私與健康檢查加固：** `errorTail` 與 POSIX 路徑（`/Users/<name>`、`/home/<name>`）去識別化、跨平台 `health.js` 降級、面向 `#3`/`#4` 的引導式排錯卡片與一鍵**複製去識別化診斷報告**按鈕。
- **音訊與介面打磨：** `ttsRate`（**0.5×–2.0×**）、8 種自訂音訊格式（含 `.ogg`/`.opus`；Windows 上 `.ogg`/`.opus` 播放取決於系統已安裝編解碼器）、OS 自適應四區設定頁與平台能力條、ARIA `tablist` + `:focus-visible` + `prefers-reduced-motion`，以及完整 6 語對稱（288 host + 458 client 鍵）。
- **Host 模組化與 CI：** 從 `index.js` 抽離 `approval-flow.js`、`routes.js` 與 `delivery.js`（24 條 HTTP 路由統一鑑權守衛），新增 4 項永久反回歸發布門禁與無頭 Ubuntu `dbus-run-session` D-Bus E2E CI。
- **誠實的 macOS 點擊跳回說明：** 內建 `osascript` 不支援點擊跳回；選用 `terminal-notifier` 加入點擊聚焦／`-activate`。

**0.7.2 亮點**

- **釘釘 / 飛書 Webhook 加簽：** 可選 `webhookSecret`（最長 512 字元，不可包含控制字元）為釘釘與飛書提供官方 HMAC-SHA256 加簽；僅在選擇這兩種範本時顯示加簽金鑰輸入欄，金鑰絕不會被匯出、寫入日誌或診斷報告（健康檢查僅追加 `, signed=yes`）。
- **HTTP 200 業務錯誤碼偵測：** Webhook 回傳 HTTP 200 但回應內容含服務商錯誤碼（飛書、釘釘、企業微信）時會判定為失敗，且讀取回應內容會與請求逾時競速。
- **紀錄 Webhook 投遞狀態徽章：** 「紀錄與備份」分區為每筆紀錄顯示 Webhook 投遞結果徽章（成功 / 失敗 / 逾時）。
- **Showcase 展示圖煥新：** 五張 16:9 展示圖（`01-hero-overview` 至 `05-history-crossplatform`）全部更新，移除過時的「無遠端手機推送」說法，突顯 8 範本加簽 Webhook 與紀錄徽章。
- **Host 模組化與隔離 tarball 驗收：** 從 `index.js` 零行為變更地拆出 `gating-policy.js`、`toast-text.js` 與 `toast-script.js`；貢獻者可執行 `node tools/verify-tarball.mjs --build --clean` 完成 7 項發佈前隔離驗收。

**0.7.1 亮點**

- **四區設定頁：** **一般與提醒**、**音訊與語音**、**靜音與規則**、**紀錄與備份**，並精修淺色／深色表面層次。
- **最短回合時長過濾：** `minDurationSec`，快捷選項 `0s / 10s / 30s`，僅套用於完成通知。
- **可攜 JSON 設定匯出與匯入：** 會移除易變的稍後提醒狀態與敏感 `webhookUrl` / `webhookEnabled` 欄位。
- **離席中繼資料 Webhook（預設關閉）：** 可選開啟，支援 8 種範本（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`）、3 種觸發（`away`、`urgent`、`always`）、嚴格公網 HTTPS + SSRF 防護（`redirect: 'error'`）、URL 輸入遮罩，並有 **測試 Webhook** 按鈕；**絕不傳送原始對話／模型文字**。
- **macOS 原生系統音效：** 14 種內建音效、`say -v` 語音與即時試聽。
- **Linux `ActionInvoked` 監聽：** 點擊 Freedesktop D-Bus 通知跳回對應工作階段。
- **可選的 DSH 0.4+ 子代理錯誤提醒：** 僅在子代理出錯時提醒，正常完成保持安靜。
- **Windows 11 `DisabledForApplication` 診斷強化：** 更清楚的 WPN 與 HKCU 分析及一鍵開啟設定的指引。

### 快速開始（30 秒）

需求：**DSH Desktop 0.3 / 0.4**（`>=0.3.0-rc.1`；自 `0.6.2` 起不支援 0.2.x）。**Windows 10/11** 使用原生 WinRT toast；**macOS** 透過 `osascript` / `terminal-notifier` 投遞原生通知（搭配 `afplay`、`say`、`choose file` 與專注模式勿擾）；**Linux** 使用 Freedesktop 通知（`gdbus` / `notify-send`），搭配 PipeWire/PulseAudio、`spd-say` / `espeak-ng` 與 `zenity` / `kdialog`；**DSH Web**、無桌面與遠端工作階段自動回退為標準瀏覽器 Notification API。不需管理員權限。

**命令列快速安裝：**

```powershell
dsh.cmd plugin add dsh-notification-focus@0.7.6
```

**或透過 DSH 介面安裝：**

1. 在 DSH 開啟**外掛 → 新增外掛**，輸入：

```
dsh-notification-focus@0.7.6
```

> 請務必釘選版本號。DSH 內建 pnpm 設有 24 小時最低發行年齡限制，剛更新後只寫套件名稱可能裝到舊版。安裝後請在外掛頁確認版本號。

2. **完全退出 DSH，再重新啟動。**

3. 開啟**設定 →「通知提醒」**，查看狀態行並點擊**傳送測試通知**：
   - 綠色代表身分已註冊、最近一次投遞腳本沒有報錯（Windows 是否實際顯示無法由腳本確認）。
   - 黃色／紅色會直接說明原因並提供對應按鈕：**自動修復**、**開啟系統通知**、**重新檢查**；橫幅也可開啟 Windows 通知設定。
   - 想確認 Windows 是否真的顯示，直接傳送一次測試通知最直接。

設定與安裝標記保存在平台狀態目錄（Windows `%LOCALAPPDATA%\dsh-notification`、macOS `~/Library/Application Support/dsh-notification`、Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`）；紀錄在 Windows 同目錄，在 macOS／Linux 位於 `$XDG_DATA_HOME/dsh-notification/`（預設 `~/.local/share/dsh-notification/`）。升級或重裝都不會遺失。

### 誠實比較

| 能力 | `dsh-notification-focus` | DSH 內建通知 | 僅網頁的通知外掛 |
|---|---|---|---|
| **頁面關閉後仍由 Host 投遞** | Windows（WinRT）、macOS（`terminal-notifier` / `osascript`）與 Linux（Freedesktop，經 Host）為是；DSH Web 與無桌面／遠端工作階段回退為瀏覽器 Notification API，需保持 DSH 頁面開啟 | 是 —— 應用程式內卡片是 DSH 核心能力 | 否 —— 通常需要瀏覽器 Notification API 或網頁在前台 |
| **專注感知與系統勿擾** | 是 —— 正看著目前工作階段時抑制；可選在 Windows 專注助理、macOS 專注模式與 Linux 勿擾下將語音與自訂音效靜音（核准豁免）；所有勿擾探測均為 fail-open | 僅應用程式內在場感知，不做原生 toast／DND 聲音閘門 | 少見；取決於瀏覽器權限與系統勿擾設定 |
| **參數綁定的核准操作** | 是（選用）—— 最多 120 秒單次權杖，綁定真實工具呼叫與參數；不呼叫 `ctx.approval.decide/request` | 應用程式內卡片為最終流程，不將權杖暴露於 Windows 通知紀錄 | 無法直接銜接 DSH 核准流程 |
| **語音＋自訂音效＋六語介面** | 是 —— 8 種 Windows 內建提示音加靜音、**8 種本機音訊格式**（`.wav`、`.mp3`、`.m4a`、`.wma`、`.aac`、`.flac`、`.ogg`、`.opus`，≤ 25 MB；Windows 上 `.ogg`/`.opus` 播放取決於系統已安裝編解碼器）、可選朗讀聲音與語速 `ttsRate` 0.5×–2.0×（Windows SAPI／macOS `say`／Linux `spd-say` 或 `espeak-ng`）、六種語言 | 通知不含內建 TTS／自訂音效／多語包 | 視外掛而定；通常只有瀏覽器音效 |
| **預設零外部連線** | 預設是 —— 只有明確開啟並設定 Webhook 時才會發出公網 HTTPS 請求；可選「離席中繼資料 Webhook」預設關閉（12 種範本、單一來源公網 HTTPS + SSRF 契約、有界重試、絕不傳送原始對話／模型文字）；僅寫 `HKCU`，不需管理員 | 是（純本機桌面） | 常需中繼／推播服務才能送達 |
| **誠實的取捨** | Windows 10/11 為旗艦 WinRT 實作（支援點擊跳回）；macOS 使用原生 `terminal-notifier` / `osascript` 搭配 `afplay` / `say`（內建 `osascript` 不支援點擊跳回，`terminal-notifier` 提供點擊聚焦）；Linux 使用 Freedesktop 通知與可選 D-Bus 核准動作；DSH Web 與無桌面工作階段回退為瀏覽器 Notification API；需 DSH Desktop 0.3 / 0.4（`>=0.3.0-rc.1`）；可選離席中繼資料 Webhook（預設關閉）；Wayland 焦點搶占取決於合成器策略 | 無原生 Windows toast 樣式或音效控制 | 瀏覽器內跨平台，但系統整合與隱私邊界較弱 |

### DSH Desktop 版本相容性

| DSH Desktop 版本 | 狀態 | 說明 |
|---|---|---|
| `0.3.0-rc.1` – `0.3.0-rc.5` | ✅ 已驗證 | 支援基準，與發布清單 `engines.dsh >=0.3.0-rc.1` 一致 |
| `0.3.0` 與 `0.4.x` | ✅ 支援 | **DSH Desktop 0.3 / 0.4** 相容，與發布清單 `engines.dsh >=0.3.0-rc.1` 範圍一致 |
| `0.2.x`（含 `0.2.2-rc.5`） | ❌ 不支援 | 自 `0.6.2` 起停止支援；`0.6.x` 僅支援 DSH 0.3+ |

### 設定一覽

| 區域 | 可調整項目 |
|---|---|
| 版面 | 四區分頁：**一般與提醒**、**音訊與語音**、**靜音與規則**、**紀錄與備份**（淺色／深色表面層次更精緻） |
| 快速預設 | 標準 / 始終通知 / 僅核准；進階設定可摺疊 |
| 通知類型 | 總開關；工作完成／需要核准／等待輸入／錯誤個別開關；每類音效（8 種內建加靜音共 9 項，或自訂檔案） |
| 專注與點擊 | 即使在專注中也通知；點擊通知跳回 DSH（預設開啟；Windows WinRT 支援點擊跳回；macOS 內建 `osascript` 不支援點擊跳回，可選 `terminal-notifier` 提供點擊聚焦／`-activate`） |
| 核准操作 | 拒絕／前往 DSH 確認按鈕；核准一次（進階，預設關閉）；Linux L8 可選 D-Bus 核准動作（預設關閉，需守護程序 `actions` 能力）；核准等待 0–60 秒 |
| 閒置提醒 | 開關與等待時間（1–86400 秒） |
| 時間 | 依星期靜音時段（`quietDays`，支援跨午夜）；設定頁**快速稍後提醒**（`15m/30m/1h/2h`）；待處理重複提醒（`repeatPendingSec`，最多 3 次）；最短回合時長過濾（`minDurationSec`，快捷 `0s / 10s / 30s`，僅完成通知） |
| 子代理錯誤提醒 | 可選的 DSH 0.4+ 子代理錯誤提醒（正常完成保持安靜） |
| 離席 Webhook | 預設關閉；僅中繼資料；12 種範本（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`Server醬`、`PushPlus`、`Gotify`）；3 種觸發（`away` / `urgent` / `always`）；單一來源公網 HTTPS + DNS 校驗 SSRF 契約（`redirect: 'error'`）；有界重試／退避與 `dropped` 可觀測性；可選安全自訂請求標頭（最多 8 個）與僅限 `generic` 的自訂 JSON 範本即時預覽；設定頁即時非敏感遙測條（`Sent/Failed/Dropped/Retries`）；唯寫加簽金鑰（`hasWebhookSecret`）；URL 遮罩；**測試 Webhook**；可選純文字／富卡片載荷（僅 Feishu／DingTalk／WeCom／Discord／Slack，且僅中繼資料）、依事件類型（`success`／`approval`／`needs-input`／`error`／`idle`）篩選與獨立靜音時段策略（`follow-local`／`allow-urgent`／`allow-all`／`block-all`）；只傳送去識別化結構中繼資料（事件類型、工作階段標題、耗時／工具摘要、時間戳）——絕不傳送 AI 回覆內文、聊天內容、核准命令預覽或原始錯誤；常見權杖／金鑰模式遮罩為 `***`；位址、加簽金鑰、自訂請求標頭與自訂範本不寫入設定匯出或診斷報告 |
| 設定與備份 | 可攜 JSON 設定匯出與匯入（移除易變的稍後提醒、`mutedWorkspaces` 與全部 5 個 Webhook 敏感／自訂欄位：`webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate`） |
| 語音與音效 | 語音播報開關、朗讀聲音（`speak.ps1` / `say` / `spd-say` / `espeak-ng`）、語速 `ttsRate` **0.5×–2.0×** 與即時語音／語速試聽；自訂音訊選擇（`Browse…` / `choose file` / `zenity` / `kdialog`）支援 8 種格式；音量滑桿 `0–100%` 與即時試聽；系統勿擾時靜音語音／自訂音效 |
| macOS 音效 | 14 種 macOS 原生系統音效、`say -v` 語音與即時試聽 |
| 投遞與回饋 | 投遞通道（`DSH_NOTIFICATION_CHANNEL`，含 `macos-native`）；失焦分頁標題標記；App Badge；投遞失敗狀態列 |
| 紀錄 | 是否記錄通知；History v2 穩定 ID；總數顯示；一鍵複製；依類型／工作階段／Webhook 結果篩選；`result` 與 `dropped` 徽章；重新整理；單筆刪除；依篩選結果去識別化匯出；搜尋；清空 |
| 診斷 | 依類型測試通知（`success`、唯讀 `approval` 展示、`needs-input`、`error`、`idle`）；一鍵健康檢查；`#3`/`#4` 引導式排錯卡片與**複製去識別化診斷報告**（自動移除個人路徑、`errorTail`、`mutedWorkspaces` 與全部 Webhook 憑證／請求標頭／範本） |
| 工作階段 | 靜音清單依工作區分組、搜尋、單一／整組靜音、持久化工作區級靜音（`mutedWorkspaces`，上限 50，支援離線管理，僅存本機）、重新命名目前工作階段 |
| 語言 | 自動（跟隨 DSH）或六種語言之一 |

### 隱私與診斷

- 通知文字、工作階段名稱與命令預覽會經過系統通知中心（Windows 通知中心、macOS 通知中心或 Linux Freedesktop 通知守護程序），並依系統設定保留。外掛自身的紀錄只存摘要（200 則／7 天），可隨時清空。
- 「核准一次」權杖會隨通知保存在 Windows 通知紀錄中；同一帳號下具備相同權限的行程可能在 120 秒內讀取並重放。這正是它預設關閉、且重要核准仍建議回 DSH 卡片確認的原因。
- 沿用 DSH 身分代表通知以 **DeepSeek Harness** 名義發出，與 DSH 自身通知共用系統上限與「全部清除」；外掛絕不冒用其他應用程式的身分。
- 匯出的診斷與引導式排錯卡片的一鍵**複製去識別化診斷報告**僅含通知狀態、探測結果與最近錯誤，不含通知內文、不含工作階段 id，也不發出網路請求；Windows 與 POSIX 個人路徑（`/Users/<name>`、`/home/<name>`）與 `errorTail` 全部去識別化，且全部 5 個 Webhook 敏感／自訂欄位（`webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate`）都會從診斷與設定備份／匯出／匯入中自動移除（報告只顯示非敏感標記如 `signed=yes`、`customHeaders=N`、`customTemplate=yes`）。**預設零對外網路請求；只有在你明確開啟並設定 Webhook 時才會發出公網 HTTPS 請求。** 若明確開啟可選的離席 Webhook（12 種範本：`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`Server醬`、`PushPlus`、`Gotify`；3 種觸發、單一來源公網 HTTPS + SSRF 契約、有界重試／退避、僅含中繼資料的純文字或富卡片、依事件類型篩選與獨立靜音時段策略），它**只傳送去識別化後的結構中繼資料**——事件類型、工作階段標題、回合耗時／工具計數與時間戳——且**絕不傳送 AI 回覆內文、聊天內容、核准命令預覽或原始錯誤資訊**，常見權杖／金鑰模式會在傳送前自動遮罩為 `***`；Webhook 位址、加簽金鑰、自訂請求標頭與自訂 JSON 範本不會寫入設定匯出或診斷報告。

### 平台已知限制與常見問題

- **Windows 前景視窗保護：** 當 DSH 被其他視窗遮蓋時，Windows 10/11 有時不允許背景程式搶占前景；點擊通知可能只讓工作列圖示閃爍。先將 DSH 最小化再點擊通常即可恢復。
- **`DisabledForUser` 身分繼承：** 這是 Windows 針對目前使用者的全域通知總開關，所有通知身分都會繼承。另註冊一個身分無法繞過，外掛也不會擅自覆蓋你的選擇；若需啟用請使用設定頁的**開啟系統通知**按鈕。
- **企業 WSH（Windows Script Host）原則：** 按鈕預設透過 `wscript.exe` 執行隱藏的 VBScript 啟動器（不閃黑窗）；若群組原則停用 WSH，安裝腳本會自動回退為隱藏的 `powershell.exe` 呼叫（`-FallbackPowerShell` 可強制）。若企業原則連 PowerShell 也封鎖，按鈕將無法運作，請聯繫管理員。
- **Linux / Wayland：** 原生 Freedesktop 通知需要通知守護程序（GNOME、dunst、KDE 等）；本機音訊可用時依序使用 `pw-play` / `paplay` / `ffplay` / `aplay`，語音播報使用 `spd-say` / `espeak-ng` / `espeak`，音訊選擇器使用 `zenity` / `kdialog`（需要圖形顯示），勿擾以 fail-open 方式探測 GNOME / dunst / KDE。可選開啟的 L8 D-Bus 核准動作預設關閉，僅在守護程序宣告 `actions` 能力時附加。**Wayland 下視窗焦點搶占取決於桌面合成器策略**，外掛無法繞過合成器的焦點規則。無桌面或遠端工作階段會自動回退為 Web 瀏覽器通知。
- **macOS 原生投遞：** 系統裝有 `terminal-notifier` 時優先使用，否則使用內建 `osascript`；`afplay` 負責本機音訊與音量，`say` 負責語音播報，`osascript`（`choose file`）負責音訊選擇，專注模式勿擾透過 `~/Library/DoNotDisturb/DB/Assertions.json`（以 `defaults` 回退）fail-open 探測。**內建 `osascript` 通知不支援點擊跳回；可選安裝 `terminal-notifier` 才提供點擊聚焦（`-activate`）。** 若無可用後端、處於無 GUI 的 SSH 工作階段或自動化權限被拒，會自動回退為 Web 通知。不附帶任何未簽章的輔助程式。
- **DSH Web / 無桌面回退：** 使用標準瀏覽器 `Notification` API 加 Web Audio 提示音，不附帶也不需要任何未簽章的原生輔助程式。需授予瀏覽器通知權限；失焦分頁標題標記（`🔔` / `✅`）與 App Badge 僅在 DSH 頁面開啟時顯示。
- **相容性：** 相容 DSH Desktop 0.3 / 0.4（`>=0.3.0-rc.1`）；`0.2.x` 自 `0.6.2` 起不支援，詳見上方相容表。

**安裝後卻完全沒彈出通知。**
先開啟通知中心（Win 11 `Win+N`、Win 10 `Win+A`）查看是否有項目。有項目但沒橫幅＝系統壓下橫幅，點擊狀態旁的**自動修復**。完全沒有＝閱讀狀態行原因、確認已完整重啟 DSH、檢查是否正看著該工作階段（預設不打擾），並檢查防毒軟體是否封鎖 `powershell.exe`。Windows 11 的 `DisabledForApplication`／WPN 情況（`#3`）可查看設定頁的引導式排錯卡片，一鍵複製去識別化診斷報告。

**點擊通知內文或按鈕沒有反應。**
Windows 上點擊依賴 `dshnotify://` 通訊協定與「點擊通知跳回 DSH」開關；macOS 內建 `osascript` 不支援點擊跳回（可選安裝 `terminal-notifier` 取得點擊聚焦／`-activate`）：
1. 確認該開關已開啟（預設開啟，可隨時關閉）。
2. **Windows 前景視窗限制：** DSH 被其他視窗遮蓋時，Windows 10/11 有時不允許背景程式搶占前景。表現為工作列圖示閃爍但視窗不浮上來；先將 DSH 最小化再點擊通常就能恢復。
3. 若懷疑通訊協定異常，請使用設定頁的**自動修復**，或使用引導式排錯卡片（`#4`）／匯出診斷查看最近點擊狀態與 VBScript 狀態。

**點了「核准一次」卻沒有放行。**
權杖僅 120 秒有效且只能使用一次；過期後按鈕只會切回 DSH，不會核准。這是刻意設計。

**按鈕沒反應，或系統停用了 VBScript／Windows Script Host。**
按鈕預設由 `wscript.exe` 執行隱藏的 VBScript 啟動器（不閃黑窗）。若群組原則停用 WSH，安裝腳本會自動回退為隱藏的 `powershell.exe` 呼叫（亦可用 `-FallbackPowerShell` 強制），行為不變。若企業原則連 PowerShell 也封鎖，按鈕無法運作，請聯繫管理員。

**需要管理員權限嗎？權限掃描代表什麼？**
不需要管理員權限。DSH 顯示的掃描項目說明外掛能碰觸的範圍：檔案（平台狀態目錄如 Windows `%LOCALAPPDATA%\dsh-notification`、macOS／Linux 紀錄 `$XDG_DATA_HOME/dsh-notification/` 或 `~/.local/share/dsh-notification/`，以及 `%TEMP%` 內的腳本／日誌）、環境變數（僅讀取 `LOCALAPPDATA`／`TEMP`／`PATH`／`HOME`／`XDG_*` 等路徑，不收集也不上傳）、網路（預設零對外網路請求；只有明確開啟並設定 Webhook 時才發出公網 HTTPS 請求，`fetch` 其餘只連 DSH 自身的本機路由）、執行命令（Windows 固定的隨包 PowerShell 腳本／macOS 與 Linux 固定系統工具，不接受任意 shell 輸入；登錄檔僅寫入 `HKCU`）。

**如何蒐證回報問題？**
使用設定頁的 `#3`/`#4` 引導式排錯卡片或**匯出診斷**：一鍵**複製去識別化診斷報告**會把結論、探測結果與最近一次投遞錯誤複製到剪貼簿，並已移除個人路徑、`errorTail` 與全部 Webhook 憑證／請求標頭／範本。Windows 上也可執行隨包的 `diagnose.ps1`（加 `-NoToast` 就不實際發送通知），請用 `powershell.exe`（5.1）執行，不要用 `pwsh`。

### 環境變數參考

外掛讀取的全部 `DSH_NOTIFICATION_*` 變數。面向使用者的變數在啟動時作為初始值讀取，多數也可在設定頁修改並寫入磁碟；測試／診斷與內部變數並非日常設定。

**面向使用者的設定（16 項）**

| 變數 | 預設值 | 用途 |
|---|---|---|
| `DSH_NOTIFICATION_ENABLED` | `1`（開） | 總開關；`0` 關閉全部通知。 |
| `DSH_NOTIFICATION_CHANNEL` | `auto` | 投遞通道：`auto`（平台預設）、`winrt`、`linux-freedesktop`、`macos-native` 或 `web`。 |
| `DSH_NOTIFICATION_TYPES` | 空（四類全開） | 初始類型白名單，逗號分隔（`success`、`approval`、`needs-input`、`error`）。 |
| `DSH_NOTIFICATION_ALWAYS_NOTIFY` | `0`（關） | `1` 表示即使正看著目前工作階段也照常通知。 |
| `DSH_NOTIFICATION_CLICK` | `1`（開） | 點擊通知內文跳回 DSH；`0` 關閉點擊跳回。 |
| `DSH_NOTIFICATION_APPROVAL_BUTTONS` | `0`（關） | `1` 開啟核准通知的「拒絕／前往 DSH 確認」按鈕。 |
| `DSH_NOTIFICATION_APPROVE` | `0`（關） | `1` 開啟進階「核准一次」按鈕（單次、≤ 120 秒、綁定參數；不呼叫 `ctx.approval.decide/request`）。 |
| `DSH_NOTIFICATION_APPROVAL_GRACE_MS` | `6000` | 核准通知額外停留毫秒數（`0`–`60000`）；`0` 關閉（不影響應用程式內卡片）。 |
| `DSH_NOTIFICATION_IDLE` | `0`（關） | `1` 開啟閒置提醒。 |
| `DSH_NOTIFICATION_IDLE_MS` | `60000` | 閒置判定閾值，單位毫秒（`1000`–`86400000`）。 |
| `DSH_NOTIFICATION_QUIET` | 空（關） | 靜音時段 `HH:MM-HH:MM`，如 `22:00-07:00`。 |
| `DSH_NOTIFICATION_SOUNDS` | Windows 預設 | 初始分類音效對應，如 `success=Notification.IM,error=None`。 |
| `DSH_NOTIFICATION_TTS` | `0`（關） | `1` 開啟語音播報摘要。 |
| `DSH_NOTIFICATION_TTS_VOICE` | 空（系統聲音） | 初始朗讀聲音名稱。 |
| `DSH_NOTIFICATION_MUTED` | 空 | 初始靜音的工作階段 id，逗號分隔（最多 200 個）。 |
| `DSH_NOTIFICATION_NO_AUTOREG` | `0` | `1` 關閉通知身分自動註冊。 |

**測試、診斷與內部變數（8 項 —— 非日常設定）**

| 變數 | 預設值 | 用途 |
|---|---|---|
| `DSH_NOTIFICATION_IDENTITY` | `auto` | 進階身分覆寫：`auto`、`own` 或 `host`，用於排查身分繼承問題。 |
| `DSH_NOTIFICATION_NO_TOAST` | `0` | `1` 抑制通知投遞、身分寫入與正式日誌（測試／CI 模式）。 |
| `DSH_NOTIFICATION_DIAG` | `0` | `1` 開啟診斷日誌。 |
| `DSH_NOTIFICATION_IDLE_DIAG` | `0` | `1` 另外撰寫一份閒置接線診斷日誌。 |
| `DSH_NOTIFICATION_STATE_DIR` | 平台狀態目錄 | 覆寫設定／紀錄／首次執行標記所在目錄（Windows `%LOCALAPPDATA%\dsh-notification`；macOS 設定／安裝標記在 `~/Library/Application Support/dsh-notification`、Linux 在 `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`，而紀錄在 macOS／Linux 使用 `$XDG_DATA_HOME/dsh-notification/` 或 `~/.local/share/dsh-notification/`）。 |
| `DSH_NOTIFICATION_AUDIO_FILE` | 未設定 | 內部：傳給隨包 `play-file.ps1` 子行程的自訂音訊路徑。 |
| `DSH_NOTIFICATION_TTS_TEXT` | 未設定 | 內部：傳給隨包 `speak.ps1` 子行程的轉義朗讀文字。 |
| `DSH_NOTIFICATION_PAUSE_BUTTONS` | `0`（關） | 內部／測試閘門，供已撤下的通知暫停按鈕使用；常規使用不開啟。 |

### 解除安裝

**先執行腳本，再從 DSH 移除外掛**（移除後目錄即消失）：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<安裝目錄>\uninstall-aumid.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<安裝目錄>\uninstall-notify-protocol.ps1"
```

接著在外掛管理頁選擇「停用並移除」，並完整重啟 DSH。設定與安裝標記留在平台狀態目錄（Windows `%LOCALAPPDATA%\dsh-notification\`），紀錄在 Windows 同目錄、在 macOS／Linux 位於 `$XDG_DATA_HOME/dsh-notification/`（預設 `~/.local/share/dsh-notification/`）；若要徹底清除請手動刪除這些目錄。若外掛已移除且目錄不見了，可從 Release 下載 `dsh-notification-focus.tgz`，解壓後使用其中的腳本。

### 授權與第三方聲明

MIT 授權（見隨包 `LICENSE`）。第三方元件授權見 `THIRD_PARTY_NOTICES.md`。圖示為取自 DSH 並經裁切改製的鯨魚圖示；上游 MIT 僅涵蓋程式碼著作權，不授權商標或品牌權利。若再散布或商用，請自行評估並替換 `assets/` 中的圖示。
