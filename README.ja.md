# dsh-notification-focus

[![npm version](https://img.shields.io/npm/v/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![npm monthly downloads](https://img.shields.io/npm/dm/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![DSH Desktop](https://img.shields.io/badge/DSH%20Desktop-%3E%3D0.3.0--rc.1-5B21B6)](https://github.com/chaot363/dsh-notification-focus)
![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-4B5563)
![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
[![MIT License](https://img.shields.io/badge/license-MIT-blue)](https://github.com/chaot363/dsh-notification-focus/blob/main/LICENSE)
[![tests](https://github.com/chaot363/dsh-notification-focus/actions/workflows/ci.yml/badge.svg)](https://github.com/chaot363/dsh-notification-focus/actions/workflows/ci.yml)
![6 Languages](https://img.shields.io/badge/6%20Languages-EN%20%7C%20%E7%AE%80%E4%B8%AD%20%7C%20%E7%B9%81%E4%B8%AD%20%7C%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%7C%20%E9%9F%A9%EA%B5%AD%EC%96%B4%20%7C%20%D0%A0%D1%83%D1%81%D1%81%D0%BA%D0%B8%D0%B9-4B5563)

**DSH Desktop と DSH Web の両方で使えるフォーカス対応通知——見ている間は静かに、別ウィンドウへ移った瞬間に知らせるので、承認待ち・質問・タスク完了を見逃しません。**
- **デスクトップ＆Web 対応：** Windows ネイティブ WinRT toast、macOS（`terminal-notifier` / `osascript`）・Linux Freedesktop D-Bus ネイティブ通知に加え、DSH Web のブラウザー通知と切替可能な **`🔔 / ✅ (N)` タブタイトル＆App Badge** に対応。
- **実務に効く通知体験：** ライブ TTS 音声読み上げ（`0.5×–2.0×`）、フォーカス認識＆静音時間帯、**12 テンプレートのメタデータ専用離席 Webhook**（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`ServerChan`、`PushPlus`、`Gotify`）、さらに **Windows / Linux のオプトイン通知内承認**（macOS はネイティブ通知 + TTS + Webhook を提供）。

> **既定で外部通信ゼロ・管理者権限不要：** **DSH Desktop 0.3 / 0.4**（`engines.dsh >=0.3.0-rc.1`）と **DSH Web** に対応。外部 HTTPS リクエストは、離席 Webhook を明示的に有効化・設定した場合にのみ発生します（既定はオフ）。

[English](https://github.com/chaot363/dsh-notification-focus/blob/main/README.md#english) | [简体中文](https://github.com/chaot363/dsh-notification-focus/blob/main/README.md#简体中文) | [繁體中文](./README.zh-TW.md) | [日本語](#日本語) | [한국어](./README.ko.md) | [Русский](./README.ru.md)

ドキュメント：[セキュリティポリシー](./SECURITY.md) · [コントリビュート](./CONTRIBUTING.md) · [変更履歴](./CHANGELOG.md)

---

## 日本語

DSH Desktop のためのクロスプラットフォームなフォーカス対応通知。見ているときに邪魔をしないことを知っています。Windows はネイティブ WinRT toast、macOS と Linux はネイティブ通知、DSH Web／ヘッドレス／リモートセッションはブラウザー通知へフォールバックします。4 種類のイベントと任意のアイドル通知、6 言語対応、フォーカス認識、Windows のクリック遷移（macOS は任意の `terminal-notifier` でクリックフォーカス）、サウンド／音声読み上げ、セッション単位・ワークスペース単位のミュート、そしてマシン外に出ないローカル履歴を備えています。

### スクリーンショット

![DSH Notification Focus の概要：Windows、macOS、Linux、Web のネイティブ通知](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/01-hero-overview-ja.png)

| 6 言語の切替 · ダーク／ライトテーマ | クイックプリセットとオーディオスタジオ |
|:---:|:---:|
| ![6 言語の表示言語切替と、ダーク／ライトの DSH 設定ビュー](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/02-multilingual-themes.png) | ![クイックプリセット、種類別サウンド試聴、音量スライダー、カスタム音声選択、音声読み上げ](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/03-smart-presets-audio.png) |
| **フォーカス認識とスマートな無音化** | **ローカル履歴とクロスプラットフォームエンジン** |
| ![フォーカス中の抑止、DND／静音時間帯、ワークスペース別ミュート、オプトインの通知内承認フロー](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/04-approval-focus-dnd.png) | ![フィルターチップ付きのローカル通知履歴と 4 プラットフォーム配信マトリクス](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/05-history-crossplatform.png) |

*実際のプラグイン機能を説明するショーケースカードです（OS の生スクリーンショットではありません）。*

### プラットフォーム対応マトリクス

| プラットフォーム | 配信方式 | 主な機能 | 検証状況 |
|---|---|---|---|
| **Windows 10/11（DSH Desktop）** | ネイティブ **WinRT Toast** 通知（Host） | 4 種類の通知 + アイドル通知。通知内の **拒否 / DSH で確認** と任意・引数紐づきの **1 回だけ承認**、TTS（`speak.ps1`、`ttsRate` 0.5×–2.0×）、`Browse…` で選べるカスタム音声（8 形式。`.ogg`/`.opus` の再生はシステムにインストールされたコーデックに依存し、`.wav`/`.mp3`/`.m4a` はそのまま再生可能）、0–100% 音量スライダー、Windows の DND ゲート、AUMID とクリック遷移 | **フラッグシップ —— 実機で全項目検証済み** |
| **macOS（DSH Desktop）** | **`terminal-notifier`**（任意・優先）または内蔵 **`osascript`** フォールバックによるネイティブ通知（Host） | 4 種類の通知 + アイドル通知。内蔵 `osascript` は**クリック遷移に非対応**、任意の `terminal-notifier` がクリックフォーカス（`-activate`）を追加します。**`afplay`** カスタム音声と音量（8 形式）、**`say`** TTS と `ttsRate`、ネイティブ **`choose file`** ピッカー、Focus／DND プローブ（`Assertions.json` + `defaults` フォールバック、fail-open）、ヘッドレスまたはバックエンドなしの場合は **Web 通知**へ自動フォールバック | macOS GitHub Actions CI ジョブでカバー。実機スモークテストは非 macOS で自動スキップ |
| **Linux（DSH Desktop / Server）** | `gdbus`（`org.freedesktop.Notifications`）または `notify-send` によるネイティブ **Freedesktop** 通知（Host） | 4 種類の通知 + アイドル通知。緊急度レベル、`replaces_id` によるまとめ表示、オプトインの **L8 D-Bus 承認アクション**（既定オフ、通知デーモンの `actions` ケーパビリティが必要）、PipeWire／PulseAudio によるローカル音声再生（`pw-play` / `paplay` / `ffplay` / `aplay`）、**`spd-say` / `espeak-ng` / `espeak`** TTS と `ttsRate`、ネイティブ **`zenity` / `kdialog`** ピッカー（8 形式）、fail-open の DND プローブ（GNOME / dunst / KDE）、ヘッドレス／リモート環境では Web 通知へ自動フォールバック | クロスプラットフォーム CI（`ubuntu-latest`、`dbus` / `libnotify-bin` / `libglib2.0-bin` を導入）と実際の Ubuntu VPS E2E でカバー。**Wayland でのウィンドウのフォーカス奪取はデスクトップコンポジターのポリシーに依存します** |
| **DSH Web ／ 任意 OS フォールバック** | 標準ブラウザーの **`Notification` API** + Web Audio チャイム | ネイティブバックエンドが使えない場合（ヘッドレス、リモート、未対応 OS）に自動フォールバック。非フォーカス時のタブタイトルマーカー（`🔔` / `✅`）、App Badge、Web Audio チャイム。未署名のネイティブヘルパーバイナリーは不要 | 3 プラットフォームの GitHub Actions CI（`windows-latest`、`macos-latest`、`ubuntu-latest`）で検証 |

### 機能

**フォーカス対応のネイティブ通知**

- 4 種類のイベント：**タスク完了**、**承認が必要**、**入力待ち**、**エラー**に加え、返答が終わった後も戻ってこない場合の任意の**アイドル通知**。
- 対象のアクティブなセッションをすでに見ている間は通知を抑止し、別の作業に移った場合やフォーカスを判定できない場合は通常どおり通知します。「フォーカス中でも通知する」スイッチも用意しています。
- 3 行の構造化された文言：状態タイトル、セッション名、そして完了時は**短くサニタイズされた応答の抜粋のみ**（最大 140 Unicode コードポイント。絵文字、Markdown の強調記号、不正な XML 文字を除去）。生の全文ログではなく、この短い抜粋以外の機密情報除去を保証するものでもありません。認証情報などを抜粋対象の文章に書かないでください。

**クロスプラットフォームのネイティブ配信を 1 つの設定で**

- **Windows：** AUMID、通知内ボタン、クリック遷移を備えたネイティブ WinRT toast。
- **macOS：** 任意の `terminal-notifier` または内蔵 `osascript` フォールバックによるネイティブ配信。`afplay` 音声、`say` 音声読み上げ、`osascript` の `choose file` ピッカー、fail-open の Focus DND プローブに対応。内蔵 `osascript` は**クリック遷移に非対応**で、任意の `terminal-notifier` がクリックフォーカス（`-activate`）を追加します。
- **Linux：** `gdbus` / `notify-send` によるネイティブ Freedesktop D-Bus 通知。PipeWire／PulseAudio 再生、`spd-say` / `espeak-ng` / `espeak` TTS、`zenity` / `kdialog` ピッカー、fail-open の GNOME / dunst / KDE DND プローブに対応。オプトインの **L8 D-Bus 承認アクション**（既定オフ）は通知デーモンが `actions` ケーパビリティを宣言している場合のみ有効になります。
- **任意 OS ／ DSH Web フォールバック：** ブラウザーの `Notification` API + Web Audio チャイム、非フォーカス時のタブタイトルマーカー（`🔔` / `✅`）、App Badge。ヘッドレスまたはネイティブバックエンドが使えない場合に自動で有効になります。`DSH_NOTIFICATION_CHANNEL`（`auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web`）で上書きできます。

**UI と通知の 6 言語対応**

- English、简体中文、繁體中文、日本語、한국어、Русский。
- DSH の言語に自動追従するほか、設定画面で手動選択も可能です。設定画面と通知文は同じ言語になります。

**クリックで戻る／任意の通知内承認アクション**

- 通知本文をクリックして該当する DSH セッションへ移動できるのは **Windows WinRT** のみです。macOS の内蔵 `osascript` バックエンドには**クリック遷移がありません**。任意の `terminal-notifier` がクリックフォーカス（`-activate`）を追加します。**`clickEnabled` の既定値は `true`** で、いつでも無効にできます。
- 承認通知に**「拒否／DSH で確認」**ボタンを表示できます（`approvalButtons` の既定値は `false`、オプトイン）。Linux ではオプトインの L8 D-Bus 承認アクションで、既定はオフ、デーモンの `actions` ケーパビリティが前提です。
- **「1 回だけ承認」**は上級向けのオプトイン機能で、**`approveEnabled` の既定値は `false`** です。実際のコマンドプレビューがある場合にのみ表示され、実際のツール呼び出しとその引数に紐づく 1 回限り・有効期限 120 秒以下のトークンを使用します。**`ctx.approval.decide` や `ctx.approval.request` は一切呼び出しません**。DSH アプリ内の承認カードが引き続き正式な承認経路です。「拒否」トークンも 1 回限りで有効期限は 30 分です。

**サウンド、音声読み上げ、システムの集中モード連携**

- イベントごとに Windows 内蔵サウンド 8 種＋無音（計 9 選択肢）を選べ、選択時にすぐ試聴できます。macOS と Linux でも **8 形式のローカル音声**に対応します。
- イベントごとにローカルの音声ファイルを指定できます：**`.wav`、`.mp3`、`.m4a`、`.wma`、`.aac`、`.flac`、`.ogg`、`.opus`**（8 形式、1 ファイルあたり 25 MB 以下）。`.wav` / `.mp3` / `.m4a` はそのまま再生でき、Windows での `.ogg` / `.opus` の再生はインストール済みのシステムコーデックに依存します。Windows はネイティブ **`Browse…`**、macOS は **`choose file`**（`osascript`）、Linux は **`zenity` / `kdialog`** で選択します。
- 要約を音声で読み上げる TTS と、読み上げ音声・速度 **`ttsRate`**（**0.5×–2.0×**、既定 1.0×）の調整機能：Windows SAPI、macOS **`say`**（音声と速度を選択可）、Linux **`spd-say` / `espeak-ng` / `espeak`**。音声読み上げとカスタム音を同時に有効にした場合、再生されるのは音声のみです。
- 任意：システムの DND 有効時に、音声読み上げとカスタム音をミュート（既定はオフ。システム状態を読み取れない場合は fail-open で通常どおり再生）。Windows は集中アシスト／DND 状態、macOS は Focus／DND（`~/Library/DoNotDisturb/DB/Assertions.json`、`defaults` フォールバック）、Linux は GNOME / dunst / KDE をプローブします。通知自体は影響を受けず、**承認通知はこの音声ミュートの対象外**で、おやすみモード中も音が鳴るため承認待ちを見逃しません。

**セッション／ワークスペース別ミュートとローカル履歴**

- セッションはワークスペースごとにグループ化され、ワークスペース名やセッション名で検索できます。個別のセッション 🔕 またはグループ全体をミュートし、同じ操作で復帰できます（ミュート上限 200 セッション）。
- 現在のセッション名を変更して DSH に書き戻せます（80 バイト上限）。
- 静音時間帯は `HH:mm` 形式（`22:00–07:00` のような日付またぎも可）。
- **History v2** のローカル履歴には通知の要約のみを保存（最大 200 件／7 日間、一覧には最新 20 件を表示）：安定したエントリー ID、配信結果 **`result`** バッジと Webhook **`dropped`** バッジ、更新、個別削除、種類／セッション／Webhook 結果によるフィルターと検索、そして許可リストのフィールドだけを含む無害化済み JSON エクスポート（URL・認証情報・セッション本文は含みません）。

**管理者権限不要・既定で外部通信ゼロのプライバシーと診断**

- 管理者権限は不要、**既定では外部へのネットワーク呼び出しはゼロで、明示的に Webhook を有効化して設定したときだけ外部への HTTPS リクエストが発生します**。npm の実行時依存もゼロです。DSH の通知 ID が既に存在する場合は再利用し、プラグイン自身で登録する必要があるときは `HKCU` のみに書き込みます（スタートメニューショートカットとインストールマーカーを除く）。`DSH_NOTIFICATION_NO_AUTOREG=1` で自動登録を無効にできます。
- Windows の通知全体のスイッチがオフの場合、一度も正常に配信されたことがなく自動修復も未実施の初回インストール時にのみ 1 回だけ有効にします。それ以降は設定画面からボタンで操作します。
- 既定で唯一の `fetch` は DSH 自身のローカルプラグインルート（同一オリジン）宛です。唯一の明示的なオプトイン例外は**離席時メタデータ Webhook**（既定はオフ）で、12 テンプレート（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`ServerChan`、`PushPlus`、`Gotify`）、3 トリガー（`away`、`urgent`、`always`）、単一ソースのパブリック HTTPS + SSRF 契約（`webhook-contract.js`、`redirect: 'error'`）、有界リトライとバックオフ（`Retry-After` を含む）、`dropped` 可観測性（キュー満杯／クリアを履歴とテレメトリに記録）、任意の安全なカスタムヘッダー（最大 8 個、禁止／ホップバイホップ名は拒否）と `generic` テンプレート専用の任意カスタム JSON テンプレート、非機密テレメトリカウンター、URL 入力のマスク表示、**Webhook をテスト**ボタンを備えています。外部 Webhook が送信するのは**無害化済みの構造的メタデータ**（イベント種別・セッション タイトル・ターン所要時間／ツール回数・タイムスタンプ）のみで、**AI の返信テキスト、チャット本文、承認コマンドのプレビュー、生のエラーメッセージは一切送信しません**。一般的なトークン／シークレットのパターンは送信前に自動で `***` にマスクされます。プレーンテキスト／リッチカード形式（カードは Feishu / DingTalk / WeCom / Discord / Slack 向けでメタデータのみ）、イベント種類別フィルター（`success` / `approval` / `needs-input` / `error` / `idle`）、独立したミュート時間帯ポリシー（`follow-local` / `allow-urgent` / `allow-all` / `block-all`）に対応します。5 つの機密／カスタムフィールド —— **`webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate`**（URL・スイッチ・署名シークレット・カスタムヘッダー・カスタム JSON テンプレート）—— はすべて**設定バックアップ／エクスポート／インポートと診断レポート**から自動的に除去されます。
- 設定とインストールマーカーはプラットフォームの状態フォルダー（Windows `%LOCALAPPDATA%\dsh-notification`、macOS `~/Library/Application Support/dsh-notification`、Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`）に保存され、履歴は Windows では同じフォルダー、macOS／Linux では `$XDG_DATA_HOME/dsh-notification/`（既定 `~/.local/share/dsh-notification/`）に保存されます。配信スクリプト／ログは一時フォルダーに限定されます。レジストリ書き込みは Windows の `HKCU` のみで、macOS と Linux はレジストリを使いません。
- 設定画面のワンクリック健全性チェック、`#3`／`#4` 向けの**ガイド付きトラブルシューティングカード**とワンクリックの**無害化済み診断レポートをコピー**ボタン（Windows／POSIX の個人パス `/Users/<name>`・`/home/<name>`、`errorTail`、通知本文、セッション id、すべての Webhook 認証情報／ヘッダー／テンプレートを除去）、手動収集用の同梱 `diagnose.ps1` を備えています。

**2 つの入口、1 つの設定** —— サイドバーの「設定 → 通知」と、プラグイン詳細ページに埋め込まれたフォーム。変更は自動保存されます。

**ワークフロー、音声、配信の強化**

- **クイックプリセットと折りたたみ式の詳細設定：** **標準**、**常に通知**、**承認のみ** のワンクリックプリセットで関連スイッチをまとめて適用。詳細設定のセクションは折りたためます。
- **ネイティブ音声ピッカーと音量スライダー：** Windows は `Browse…`、macOS は `choose file`（`osascript`）、Linux は `zenity` / `kdialog` でカスタム音声ファイルを選択でき、音量は **`0–100%`** のスライダーと即時プレビューに対応します。
- **非フォーカス時のタブタイトルマーカー、App Badge、配信失敗ステータスチップ：** DSH ページが非フォーカスのときはタブタイトルに `🔔` / `✅` マーカーを表示し、App Badge が未処理件数を示します。通知がブロックされる可能性がある場合は配信失敗ステータスチップで警告します。
- **充実した完了通知とまとめ表示：** 完了通知にはターン所要時間と Top-3 ツールの要約を含め、`tag` / `group` による toast のまとめ表示で重複スタックを更新通知に置き換えます。
- **履歴の強化：** 合計件数の表示、行内ワンクリック **コピー**、読みやすいセッションタイトルによるフィルターチップ。
- **macOS ネイティブ配信：** `terminal-notifier` 優先・`osascript` フォールバック、`afplay` 音声と音量、`say` 音声読み上げ、`choose file` ピッカー、fail-open の Focus DND プローブ、ヘッドレス時の自動 Web フォールバック。
- **Linux の TTS とネイティブピッカー：** `spd-say` / `espeak-ng` / `espeak` の読み上げと `zenity` / `kdialog` の音声ピッカーを、Freedesktop D-Bus 配信と fail-open DND と組み合わせます。
- **配信チャネルの明示指定：** `DSH_NOTIFICATION_CHANNEL` に `auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web` を指定できます（下の環境変数リファレンス参照）。

**0.7.6 ハイライト**

- **DSH `0.4.1-alpha.2` ネイティブ対応：** Computer Use（CUA）静音ウィンドウ、設定可能なスケジュールタスク通知モード、リモート Web ミラー通知トグルを追加。
- **Webhook Pro マルチターゲット管理：** 最大 4 つの独立した離席時メタデータ専用 Webhook 送信先を設定画面で直接管理（チャネル／ワークスペース別ルーティング、有効／無効、テスト、編集、削除、ドメインのマスク表示、設定エクスポート・診断レポートへの平文漏えいゼロ）。
- **ライト／ダーク両テーマの洗練とスクロールホイール静音時間帯ピッカー：** ライト・ダーク双方の境界線ノイズを削減し、モノクロのオーディオフェーダーと SVG アイコン、統一 4 列の履歴 KPI バー、「毎日」チップ付き 2 列スクロールホイール静音時間帯ピッカー、単位付き数値入力、6 言語の自然な文言へ刷新。
- **即時表示とアイドル時 0.0% CPU：** Electron レンダラー／GPU のアイドルアニメーションを排除（`backdrop-filter` および `infinite` アニメーションなし）、ノンブロッキングなコールド `/status?fast=1`、タブ／TTS 音声一覧／履歴の遅延読み込み、0ms ウォーム再表示キャッシュを実装。

**0.7.5 ハイライト**

- **マルチ Webhook ルーティング（最大 4 送信先・12 テンプレート）：** 最大 4 つの独立したメタデータ専用 HTTPS 送信先（`webhookTargets`）を 12 テンプレート（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`ServerChan`、`PushPlus`、`Gotify`）で設定でき、テンプレート・トリガー・イベント種別フィルター・静音ポリシー・リッチカード・書き込み専用 HMAC-SHA256 署名シークレット・カスタムヘッダーを個別に管理します（バックアップや診断からは厳格に除去され、生の会話やコマンド本文は送信しません）。
- **バースト集約（`digestWindowSec`）：** 任意の `0`（オフ）または `5..60` 秒ウィンドウで連続する完了・エラー・アイドル通知を 1 件に集約し、承認（`approval`）と入力待ち（`needs-input`）は必ず即時バイパスして遅延させません。
- **Windows / Linux 自動通知消去（`autoDismissToasts`）：** 承認の決定時やセッションへのフォーカス復帰時に古いデスクトップ通知を自動消去します（Windows は純 ASCII `dismiss-toast.ps1`、Linux は D-Bus `CloseNotification`。macOS はネイティブ通知 + TTS + Webhook を提供し、通知内承認ボタンおよび自動消去は対象外です）。
- **ローカル 7 日間インサイト・無害化 Markdown エクスポート・ワークスペース優先度ルール：** ローカル履歴から集計する 7 日間 KPI ストリップ（`GET /history/insights?days=7`、承認応答時間中央値、外部テレメトリなし）、無害化 Markdown エクスポート（`GET /history/export?format=md`）、ワークスペース別 `muted` / `urgent-only` / `always-notify` ルール（`workspaceRules`、ローカル専用）、および `src/client/**`・`routes/*.js` モジュール構成。
- **DSH 0.4.x ネイティブ対応とセキュリティ強化：** DSH 設定サイドバーのネイティブ `settings.section.icon` ベル SVG（`0.3.x` 安全フォールバック）、オーナー専用ルート認可（非オーナーの Remote/LiveShare 接続に `403`）、`uiSession:sessionStatus` 在席バッジ、`ja`/`ru` 組み込みロケール互換、CUA 受動 `user-questions/request` 監視、`approval/policy: 'never'` ガード、スケジュール実行のバックグラウンド除外、書き込み専用 `webhookSecret`（`hasWebhookSecret`）、DNS 検証付き Webhook SSRF 防御、およびログ・`toast-text.js`・`health.js`・`diagnose.ps1` の機密情報マスク拡充。
- **スマートリマインダーとフォーカス制御：** 保留中の承認／入力待ちに対する繰り返し通知（`repeatPendingSec`、最大 3 回、決定／返信／フォーカス復帰で自動キャンセル、任意の単回メタデータ専用離席 Webhook エスカレーション）、曜日別静音スケジュール（`quietDays`、日付またぎ対応）と「静音とルール」内の**クイックスヌーズ**（`15m/30m/1h/2h`）、永続的なワークスペース単位ミュート（`mutedWorkspaces`、上限 50、オフライン管理対応、ローカル専用）、種類別テスト通知（`success`、読み取り専用 `approval` デモ、`needs-input`、`error`、`idle`）、Windows/macOS/Linux のライブ TTS 音声・速度試聴、設定画面内のライブ非機密 Webhook テレメトリストリップ（`Sent/Failed/Dropped/Retries`）。
- **Webhook v2 リッチカードとペイロード制御：** メタデータ専用リッチカード（`payloadFormat: 'card'`、Feishu / DingTalk / WeCom / Discord / Slack 対応）、イベント種別フィルター（`webhookKinds`）、独立した静音時間帯ポリシー（`webhookQuietPolicy`）、保存済みカスタムヘッダー保持パッチ、`generic` JSON テンプレートのライブプレビュー、リトライごとの HMAC 署名、デッドロックなしのキャンセル処理。
- **3 プラットフォームの信頼性と UI 改善：** macOS Apple Silicon Homebrew パス解決＋`osascript` 自動フォールバックと Sonoma/Sequoia TCC 対応；Linux `DBUS_SESSION_BUS_ADDRESS` 注入、`WIN_TO_LINUX_SOUND` マッピング、`xdg-open dsh://open`、DE 順 DND と `TTS_VOICE`；Windows `play-file.ps1` の `#`/`%` URI 修正、`-Volume 0` 即時終了、`preview-sound.ps1 -Volume`、Win11 Issue #5 レジストリ修復ループ抑止、即時フォーカス `/navigate` ポーリング；React `SettingsErrorBoundary`、単一フライト設定書き込み調停、フィルター済み History v2 エクスポート、スムーズな数値入力、完全 6 言語対称（ネイティブ `i18n-packs.js`、Host 306 キー + Client 612 キー）。

**0.7.3 ハイライト**

- **3 プラットフォームのネイティブ深度：** Windows 配信スクリプト強化（`preview-sound.ps1`、`play-file.ps1`、`notify-action-handler.ps1`、`system-dnd.js` の実親プロセス `StartTime` と時刻ジャンプ fail-open、`diagnose.ps1` の host-vs-own AUMID 解析、`speak.ps1 -Rate`）。macOS の TCC 対応 DND プローブ、`terminal-notifier -activate`、読み取り専用の最前面アプリプローブ、ケーパビリティ検出、`say -r`。Linux の D-Bus ケーパビリティ検出、リッチなヒント／アイコン／ローカライズ済み `openLabel`、無制限のデーモン自己修復（`degraded` + `SIGKILL`）、複数 DE の DND チェーン、`qarma`、`previewLinuxSound` / `listLinuxVoices` / `ttsRate`、および**オプトインの L8 D-Bus 承認アクション**（既定オフ、`ctx.approval.decide/request` は決して呼び出しません）。
- **Extended Webhook v2 と統一 `webhook-contract.js`：** 設定・送信・テストが単一ソースの SSRF 契約を共有。有界リトライ（`maxRetries=2`、`300ms`/`900ms` のバックオフ、`Retry-After` 上限、`dispose()`）、キュー満杯／クリア時の **`dropped`** 可観測性、非署名シークレットの分離、禁止／ホップバイホップのブラックリスト付き安全なカスタムヘッダー最大 8 個、`generic` 専用の JSON エスケープ済みカスタムテンプレート、非機密テレメトリカウンター、そして設定バックアップ／エクスポート／インポートと診断レポートから Webhook の 5 つの機密キー（`webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate`）を厳格に除去。
- **History v2：** `SCHEMA_VERSION=2` と v1 の自動移行、安定した一意の `id`、`result` 配信バッジと `dropped` ステータス、個別 `remove`、フィルター付き `list`、許可リストのフィールドだけを含む無害化済み `exportEntries`。
- **P0 プライバシーとヘルスチェック強化：** `errorTail` と POSIX パス（`/Users/<name>`、`/home/<name>`）の無害化、クロスプラットフォームの `health.js` 劣化対応、`#3`／`#4` ガイド付きトラブルシューティングカードとワンクリックの**無害化済み診断レポートをコピー**ボタン。
- **オーディオと UI の磨き込み：** `ttsRate`（**0.5×–2.0×**）、8 種のカスタム音声形式（`.ogg`/`.opus` を含む。Windows での `.ogg`/`.opus` 再生はインストール済みシステムコーデックに依存）、OS 適応型の 4 タブ設定とプラットフォーム能力ストリップ、ARIA `tablist` + `:focus-visible` + `prefers-reduced-motion`、6 言語の完全対称（288 host + 458 client キー）。
- **Host のモジュール化と CI：** `index.js` から `approval-flow.js`、`routes.js`、`delivery.js` を抽出（24 本の HTTP ルートを統一的にガード）、4 つの恒久的な回帰防止リリースゲート、ヘッドレス Ubuntu の `dbus-run-session` D-Bus E2E CI。
- **macOS クリック遷移の正確な説明：** 内蔵 `osascript` はクリック遷移に非対応。任意の `terminal-notifier` がクリックフォーカス／`-activate` を追加します。

**0.7.2 ハイライト**

- **DingTalk / Feishu Webhook 署名：** 任意の `webhookSecret`（最大 512 文字、制御文字不可）で DingTalk と Feishu の公式 HMAC-SHA256 署名に対応。署名シークレット欄は該当 2 テンプレート選択時のみ表示され、シークレットはエクスポート・ログ・診断レポートに一切含まれません（ヘルスチェックは `, signed=yes` のみ追記）。
- **HTTP 200 のアプリケーションエラー検出：** Webhook が HTTP 200 を返しても本文にサービス側のエラーコード（Feishu / DingTalk / WeCom）が含まれる場合は失敗として扱い、本文の読み取りはリクエストのタイムアウトと競合させます。
- **履歴の Webhook 配信ステータスバッジ：** 「履歴とバックアップ」タブに、各履歴エントリの Webhook 配信結果バッジ（成功 / 失敗 / タイムアウト）を表示します。
- **Showcase スクリーンショット刷新：** 5 枚の 16:9 Showcase カード（`01-hero-overview` 〜 `05-history-crossplatform`）を刷新し、古い「リモート携帯電話へのプッシュなし」という文言を削除して、8 テンプレートの署名付き Webhook と履歴バッジを強調しました。
- **Host のモジュール化と隔離 tarball 検証：** `index.js` から `gating-policy.js`、`toast-text.js`、`toast-script.js` を挙動を変えずに抽出し、`node tools/verify-tarball.mjs --build --clean` で公開前の 7 項目の隔離検証を実行できます。

**0.7.1 ハイライト**

- **4 タブの設定レイアウト：** **一般と通知**、**オーディオと音声**、**静音とルール**、**履歴とバックアップ**。ライト／ダークの面の階層も磨き上げました。
- **最小ターン時間フィルター：** `minDurationSec`（クイック選択 `0s / 10s / 30s`）。完了通知のみに適用されます。
- **ポータブル JSON 設定のエクスポートとインポート：** 一時的なスヌーズ状態と秘密の `webhookUrl` / `webhookEnabled` フィールドを除去します。
- **離席時メタデータ Webhook（既定はオフ）：** 8 テンプレート（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`）、3 トリガー（`away`、`urgent`、`always`）、厳格なパブリック HTTPS + SSRF 保護（`redirect: 'error'`）、URL 入力のマスク表示、**Webhook をテスト**ボタン、**生のチャット／モデル本文は送信しません**。
- **macOS ネイティブサウンド：** 14 種類の内蔵システムサウンド、`say -v` 音声、即時プレビュー。
- **Linux `ActionInvoked` モニター：** Freedesktop D-Bus 通知をクリックして該当セッションへ戻ります。
- **任意の DSH 0.4+ サブエージェント エラー通知：** サブエージェントのエラーのみ通知し、通常完了時は静かにします。
- **Windows 11 の `DisabledForApplication` 診断を改善：** WPN と HKCU の分析を明確化し、設定へのワンクリック案内を追加。

### クイックスタート（30 秒）

動作要件：**DSH Desktop 0.3 / 0.4**（`>=0.3.0-rc.1`。`0.6.2` 以降は 0.2.x 非対応）。**Windows 10/11** はネイティブ WinRT toast、**macOS** は `osascript` / `terminal-notifier` によるネイティブ通知（`afplay`、`say`、`choose file`、Focus DND 対応）、**Linux** は Freedesktop 通知（`gdbus` / `notify-send`）に PipeWire/PulseAudio、`spd-say` / `espeak-ng`、`zenity` / `kdialog` を組み合わせ、**DSH Web**・ヘッドレス・リモート環境では標準のブラウザー Notification API へ自動フォールバックします。管理者権限は不要です。

**CLI での簡易インストール：**

```powershell
dsh.cmd plugin add dsh-notification-focus@0.7.6
```

**または DSH の UI から：**

1. DSH で**プラグイン → プラグインを追加**を開き、次を入力します：

```
dsh-notification-focus@0.7.6
```

> バージョンを固定してください。DSH 同梱の pnpm は公開から 24 時間の最短経過時間を必要とするため、直後のアップデートでパッケージ名のみだと古い版が選ばれることがあります。インストール後にプラグインページでバージョンを確認してください。

2. **DSH を完全に終了してから再起動します。**

3. **設定 →「通知」**を開き、ステータス行を確認して**テスト通知を送信**を押します：
   - 緑は ID が登録済みで直近の配信スクリプトにエラーがなかったことを示します（Windows が実際に表示したかどうかは確認できません）。
   - 黄／赤は原因を直接表示し、**自動修復**、**システム通知を有効にする**、**再チェック**の該当ボタンを提示します。バナーから Windows の通知設定も開けます。
   - Windows に本当に表示されるか知りたい場合は、テスト通知を送るのが最も確実です。

設定とインストールマーカーはプラットフォームの状態フォルダー（Windows `%LOCALAPPDATA%\dsh-notification`、macOS `~/Library/Application Support/dsh-notification`、Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`）に保存され、履歴は Windows では同じフォルダー、macOS／Linux では `$XDG_DATA_HOME/dsh-notification/`（既定 `~/.local/share/dsh-notification/`）に保存されます。アップグレードや再インストール後も残ります。

### 率直な比較

| 項目 | `dsh-notification-focus` | DSH 内蔵通知 | Web のみの通知プラグイン |
|---|---|---|---|
| **ページを閉じていても Host が配信** | Windows（WinRT）、macOS（`terminal-notifier` / `osascript`）、Linux（Freedesktop、Host 経由）は対応。DSH Web とヘッドレス／リモート環境はブラウザーの Notification API にフォールバックし、DSH ページを開いておく必要あり | はい —— アプリ内カードが DSH の中核機能 | いいえ —— ブラウザの Notification API や前面のページが必要になることが一般的 |
| **フォーカス認識・システムの「おやすみモード」** | はい —— 対象セッション閲覧中は抑止。Windows 集中アシスト、macOS Focus、Linux DND 時に音声・カスタム音をミュート可能（承認は対象外）。すべての DND プローブは fail-open | アプリ内の在席認識のみ。ネイティブ toast／DND の音声制御なし | まれ。ブラウザ権限と OS の設定に依存 |
| **引数に紐づく承認アクション** | はい（オプトイン）—— 実際のツール呼び出しと引数に紐づく 120 秒以下・1 回限りのトークン。`ctx.approval.decide/request` は呼ばない | アプリ内カードが正式経路。Windows 通知記録にトークンを露出させない | DSH の承認パイプラインへ直接接続できない |
| **音声読み上げ＋カスタム音＋6 言語 UI** | はい —— Windows 内蔵 8 音＋無音、**8 形式のローカル音声**（`.wav`、`.mp3`、`.m4a`、`.wma`、`.aac`、`.flac`、`.ogg`、`.opus`、≤ 25 MB。Windows での `.ogg`/`.opus` 再生はインストール済みコーデックに依存）、音声選択と速度 `ttsRate` 0.5×–2.0×（Windows SAPI／macOS `say`／Linux `spd-say` または `espeak-ng`）、6 言語 | 通知向けの TTS／カスタム音／多言語パックなし | プラグイン次第。多くはブラウザ音声のみ |
| **既定で外部通信ゼロ** | 既定でははい —— 明示的に Webhook を有効化して設定したときだけ外部 HTTPS リクエストが発生します。任意の「離席時メタデータ Webhook」は既定オフ（12 テンプレート、単一ソースのパブリック HTTPS + SSRF 契約、有界リトライ、生のチャット／モデル本文は送信しません）。`HKCU` のみへ書き込み、管理者権限不要 | はい（ローカルデスクトップ） | 配信に中継／プッシュサービスが必要なことが多い |
| **率直なトレードオフ** | Windows 10/11 が WinRT 実装のフラッグシップ（クリック遷移対応）。macOS は `terminal-notifier` / `osascript` と `afplay` / `say` によるネイティブ実装（内蔵 `osascript` はクリック遷移非対応、`terminal-notifier` がクリックフォーカスを追加）、Linux は Freedesktop 通知とオプトイン D-Bus 承認アクション。DSH Web とヘッドレス環境はブラウザーの Notification API へフォールバック。DSH Desktop 0.3 / 0.4（`>=0.3.0-rc.1`）対応；任意のオプトイン離席時メタデータ Webhook（既定オフ）；Wayland のフォーカス奪取はコンポジターのポリシーに依存 | ネイティブな Windows toast スタイルや音声制御なし | ブラウザ内でクロスプラットフォームだが、OS 連携とプライバシー境界は弱い |

### DSH Desktop 互換性一覧

| DSH Desktop バージョン | 状態 | 備考 |
|---|---|---|
| `0.3.0-rc.1` – `0.3.0-rc.5` | ✅ 検証済み | サポート基準。公開マニフェストの `engines.dsh >=0.3.0-rc.1` と一致 |
| `0.3.0` と `0.4.x` | ✅ 対応 | **DSH Desktop 0.3 / 0.4** 互換。公開マニフェストの `engines.dsh >=0.3.0-rc.1` の範囲と一致 |
| `0.2.x`（`0.2.2-rc.5` を含む） | ❌ 非対応 | `0.6.2` 以降で終了。`0.6.x` は DSH 0.3+ のみ対象 |

### 設定一覧

| 項目 | 変更できる内容 |
|---|---|
| レイアウト | 4 タブ：**一般と通知**、**オーディオと音声**、**静音とルール**、**履歴とバックアップ**（ライト／ダークの面の階層を磨き上げ） |
| クイックプリセット | 標準 / 常に通知 / 承認のみ。詳細設定は折りたたみ可能 |
| 通知の種類 | マスタースイッチ、完了／承認／入力待ち／エラーの個別スイッチ、種類ごとのサウンド（内蔵 8 音＋無音＝9、または自作ファイル） |
| フォーカスとクリック | フォーカス中も通知する、通知をクリックして DSH に戻る（既定オン。Windows WinRT はクリック遷移対応、macOS 内蔵 `osascript` はクリック遷移非対応で任意の `terminal-notifier` がクリックフォーカス／`-activate` を追加） |
| 承認アクション | 「拒否／DSH で確認」ボタン、「1 回だけ承認」（上級・既定オフ）、Linux L8 オプトイン D-Bus 承認アクション（既定オフ、デーモンの `actions` ケーパビリティが必要）、承認待ち 0–60 秒 |
| アイドル通知 | オン／オフと待機時間（1–86400 秒） |
| 時間 | 曜日別静音時間帯（`quietDays`、日付またぎ対応）。設定内の**クイックスヌーズ**（`15m/30m/1h/2h`）。保留中の繰り返し通知（`repeatPendingSec`、最大 3 回）。最小ターン時間フィルター（`minDurationSec`、クイック `0s / 10s / 30s`、完了通知のみ） |
| サブエージェント エラー通知 | 任意の DSH 0.4+ サブエージェント エラー通知（通常完了時は静か） |
| 離席 Webhook | 既定オフ。メタデータのみ。12 テンプレート（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`ServerChan`、`PushPlus`、`Gotify`）。3 トリガー（`away` / `urgent` / `always`）。単一ソースのパブリック HTTPS + DNS 検証付き SSRF 契約（`redirect: 'error'`）。有界リトライ／バックオフと `dropped` 可観測性。任意の安全なカスタムヘッダー（最大 8 個）と `generic` 専用のカスタム JSON テンプレート（ライブプレビュー付き）。設定画面内のライブ非機密テレメトリストリップ（`Sent/Failed/Dropped/Retries`）。書き込み専用署名シークレット（`hasWebhookSecret`）。URL マスク。**Webhook をテスト**。プレーンテキスト／リッチカード形式（Feishu / DingTalk / WeCom / Discord / Slack 向け、メタデータのみ）、イベント種類別フィルター（`success` / `approval` / `needs-input` / `error` / `idle`）、独立したミュート時間帯ポリシー（`follow-local` / `allow-urgent` / `allow-all` / `block-all`）に対応。送信するのは無害化済みの構造的メタデータ（イベント種別、セッション タイトル、所要時間／ツール回数、タイムスタンプ）のみで、AI の返信テキスト、チャット本文、承認コマンドのプレビュー、生のエラーは一切送信しません。トークン／シークレットは `***` にマスクされ、URL・署名シークレット・カスタムヘッダー・カスタムテンプレートは設定のエクスポートや診断レポートに含まれません |
| 設定とバックアップ | ポータブル JSON 設定のエクスポートとインポート（一時的なスヌーズ状態、`mutedWorkspaces`、および 5 つの Webhook 機密／カスタムフィールドすべて —— `webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate` —— を除去） |
| 音声とサウンド | TTS オン／オフ、読み上げ音声（`speak.ps1` / `say` / `spd-say` / `espeak-ng`）、読み上げ速度 `ttsRate` **0.5×–2.0×**、ライブ TTS 音声・速度試聴、カスタム音声の選択（`Browse…` / `choose file` / `zenity` / `kdialog`、8 形式対応）、音量スライダー `0–100%` と即時プレビュー、システム DND 時の音声・カスタム音ミュート |
| macOS サウンド | 14 種類の macOS ネイティブシステムサウンド、`say -v` 音声、即時プレビュー |
| 配信とフィードバック | 配信チャネル（`DSH_NOTIFICATION_CHANNEL`、`macos-native` を含む）、非フォーカス時のタブタイトルマーカー、App Badge、配信失敗ステータスチップ |
| 履歴 | 通知の記録オン／オフ、History v2 の安定 ID、合計件数、ワンクリックコピー、種類／セッション／Webhook 結果別フィルタ、`result` と `dropped` バッジ、更新、個別削除、フィルター結果の無害化済みエクスポート、検索、消去 |
| 診断 | 種類別テスト通知（`success`、読み取り専用 `approval` デモ、`needs-input`、`error`、`idle`）、ワンクリック健全性チェック、`#3`／`#4` ガイド付きトラブルシューティングカードと**無害化済み診断レポートをコピー**（個人パス、`errorTail`、`mutedWorkspaces`、すべての Webhook 認証情報／ヘッダー／テンプレートを除去） |
| セッション | ワークスペース別ミュート一覧、検索、個別／グループミュート、永続的なワークスペース単位ミュート（`mutedWorkspaces`、上限 50、オフライン管理対応、ローカル専用）、現在のセッション名変更 |
| 言語 | 自動（DSH に追従）または 6 言語から選択 |

### プライバシーと診断

- 通知本文、セッション名、コマンドプレビューは OS の通知センター（Windows、macOS 通知センター、Linux の Freedesktop デーモン）を経由し、システム設定に従って保持されます。プラグイン自身の履歴には要約のみを保存し（200 件／7 日）、いつでも消去できます。
- 「1 回だけ承認」のトークンは Windows の通知記録に一緒に保存されるため、同一アカウントで同等の権限を持つプロセスが 120 秒以内に読み取って再利用する可能性があります。そのため既定でオフとしており、重要な承認は DSH のカードで確認することをお勧めします。
- DSH の ID を再利用するため、通知は **DeepSeek Harness** 名義で送信され、DSH 自身の通知とシステム上限および「すべてクリア」を共有します。他アプリの ID を借用することはありません。
- 診断エクスポートとガイド付きトラブルシューティングカードのワンクリック**無害化済み診断レポートをコピー**には通知の状態、プローブ結果、直近のエラーのみが含まれ、通知本文・セッション id・ネットワーク要求は含まれません。Windows／POSIX のユーザーパス（`/Users/<name>`、`/home/<name>`）と `errorTail` は無害化され、5 つの Webhook 機密／カスタムフィールド（`webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate`）は診断および設定バックアップ／エクスポート／インポートから自動除去されます（レポートには `signed=yes`、`customHeaders=N`、`customTemplate=yes` などの非機密フラグのみ表示）。**既定では外部へのネットワーク呼び出しはゼロで、明示的に Webhook を有効化して設定したときだけ外部への HTTPS リクエストが発生します。** 任意の離席 Webhook を明示的に有効にした場合も（12 テンプレート：`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`ServerChan`、`PushPlus`、`Gotify`、3 トリガー、単一ソースのパブリック HTTPS + SSRF 契約、有界リトライ／バックオフ、メタデータのみのプレーンテキスト／リッチカード、イベント種類別フィルター、独立したミュート時間帯ポリシー）、送信されるのは**無害化済みの構造的メタデータ**（イベント種別・セッション タイトル・ターン所要時間／ツール回数・タイムスタンプ）のみで、**AI の返信テキスト、チャット本文、承認コマンドのプレビュー、生のエラー詳細は一切送信しません**。一般的なトークン／シークレットのパターンは送信前に自動で `***` にマスクされ、Webhook の URL、署名シークレット、カスタムヘッダー、カスタム JSON テンプレートは設定のエクスポートと診断バンドルに含まれません。

### プラットフォーム別の既知の制限と FAQ

- **Windows のフォアグラウンド制限：** DSH が別のウィンドウに覆われている場合、Windows 10/11 はバックグラウンドアプリがフォアグラウンドを奪うことを拒むことがあります。通知をクリックしてもタスクバーアイコンが点滅するだけで、DSH を一度最小化してからクリックすると戻りやすくなります。
- **`DisabledForUser` の ID 継承：** これは Windows のユーザーアカウント全体の通知スイッチであり、すべての通知 ID に継承されます。別の ID を登録しても回避できず、プラグインが勝手にこの設定を上書きすることもありません。有効にする場合は設定画面の**「システム通知を有効にする」**ボタンを使用してください。
- **企業の Windows Script Host（WSH）ポリシー：** ボタンは既定で `wscript.exe` 経由の非表示 VBScript ランチャーで動作します（黒いコンソールは一瞬も出ません）。グループポリシーで WSH が無効な場合、インストールスクリプトが自動で非表示の `powershell.exe` 呼び出しにフォールバックします（`-FallbackPowerShell` で強制可能）。企業ポリシーで PowerShell もブロックされている場合はボタンは動作しません。管理者にご相談ください。
- **Linux / Wayland：** ネイティブ Freedesktop 通知には通知デーモン（GNOME、dunst、KDE など）が必要です。ローカル音声は利用可能な場合 `pw-play` / `paplay` / `ffplay` / `aplay` を使用し、TTS は `spd-say` / `espeak-ng` / `espeak`、音声ピッカーは `zenity` / `kdialog`（ディスプレイが必要）を使用し、DND は GNOME / dunst / KDE を fail-open でプローブします。オプトインの L8 D-Bus 承認アクションは既定オフで、デーモンが `actions` ケーパビリティを宣言している場合のみ付与されます。**Wayland でのウィンドウのフォーカス奪取はデスクトップコンポジターのポリシーに依存します** — プラグインがコンポジターのフォーカス規則を上書きすることはできません。ヘッドレスまたはリモートセッションは自動的に Web ブラウザー通知へフォールバックします。
- **macOS ネイティブ配信：** `terminal-notifier` があれば優先し、なければ内蔵 `osascript` を使用します。`afplay` がローカル音声と音量、`say` が TTS、`osascript`（`choose file`）が音声ピッカー、Focus DND は `~/Library/DoNotDisturb/DB/Assertions.json`（`defaults` フォールバック）を fail-open でプローブします。**内蔵 `osascript` 通知はクリック遷移に非対応で、任意の `terminal-notifier` がクリックフォーカス（`-activate`）を追加します。** バックエンドがない場合、GUI のない SSH セッション、または自動化アクセスが拒否された場合は Web 通知へ自動フォールバックします。未署名のヘルパーバイナリーは同梱しません。
- **DSH Web ／ ヘッドレスフォールバック：** 標準ブラウザーの `Notification` API と Web Audio チャイムを使用し、未署名のネイティブヘルパーバイナリーは同梱も要求もしていません。ブラウザーの通知許可が必要で、非フォーカス時のタブタイトルマーカー（`🔔` / `✅`）と App Badge は DSH ページが開いている間のみ表示されます。
- **互換性：** DSH Desktop 0.3 / 0.4（`>=0.3.0-rc.1`）に対応、`0.2.x` は `0.6.2` 以降非対応です（上記の互換性一覧を参照）。

**インストールしたのに通知が一切出ない。**
まず通知センター（Win 11 は `Win+N`、Win 10 は `Win+A`）を開いて項目があるか確認してください。項目はあるのにバナーが出ない＝Windows がバナーを抑制しています。ステータス横の**自動修復**を試してください。項目自体がない＝ステータス行の理由を読み、DSH を完全に再起動したか、対象セッションを現在見ていないか（既定でフォーカス中は抑止）、セキュリティソフトが `powershell.exe` をブロックしていないかを確認してください。Windows 11 の `DisabledForApplication`／WPN 事例（`#3`）では、設定画面のガイド付きトラブルシューティングカードが次の一手を案内し、ワンクリックで無害化済み診断レポートをコピーできます。

**通知本文やボタンをクリックしても何も起きない。**
Windows ではクリックに `dshnotify://` プロトコルと「通知をクリックして DSH に戻る」スイッチが必要です。macOS の内蔵 `osascript` はクリック遷移に非対応です（任意の `terminal-notifier` をインストールするとクリックフォーカス／`-activate` が使えます）：
1. そのスイッチがオンになっていることを確認します（既定オン、いつでもオフにできます）。
2. **Windows のフォアグラウンド制限：** DSH が別ウィンドウに覆われていると、Windows 10/11 が背景アプリの前面表示を拒否することがあります。タスクバーアイコンが点滅するだけでウィンドウが出てこない場合は、先に DSH を最小化してからクリックすると復帰しやすくなります。
3. プロトコルが壊れている疑いがある場合は、設定画面の**自動修復**を使うか、ガイド付きトラブルシューティングカード（`#4`）／診断エクスポートで直近のクリック状態と VBScript の状態を確認してください。

**「1 回だけ承認」を押したのに承認されなかった。**
トークンは 120 秒間のみ有効で 1 回しか使えません。期限後はボタンが DSH を前面に出すだけです。仕様どおりの動作です。

**ボタンが効かない、または VBScript／Windows Script Host が無効になっている。**
ボタンは既定で `wscript.exe` 経由の非表示 VBScript ランチャーで実行されます。グループポリシーで WSH が無効な場合、インストールスクリプトが自動で非表示の `powershell.exe` 直呼びにフォールバックします（`-FallbackPowerShell` で強制可）。動作は変わりません。企業ポリシーで PowerShell も禁止されている場合はボタンが動作しません。管理者にお問い合わせください。

**管理者権限は必要ですか？権限スキャンは何を意味しますか？**
管理者権限は不要です。DSH が表示するスキャンは、プラグインが触れる範囲を示しています：ファイル（Windows `%LOCALAPPDATA%\dsh-notification`、macOS／Linux の履歴 `$XDG_DATA_HOME/dsh-notification/` または `~/.local/share/dsh-notification/`、および `%TEMP%` のスクリプト／ログ）、環境変数（`LOCALAPPDATA`／`TEMP`／`PATH`／`HOME`／`XDG_*` などのパス参照のみ。収集・送信はしません）、ネットワーク（既定では外部へのネットワーク呼び出しはゼロ。明示的に Webhook を有効化して設定したときだけ外部 HTTPS リクエストが発生し、`fetch` はそれ以外 DSH 自身のローカルルートのみ）、コマンド実行（Windows は同梱の固定 PowerShell スクリプト、macOS と Linux は固定のシステムツールのみ。任意のシェル入力は受け付けません。レジストリ書き込みは `HKCU` のみ）。

**バグ報告用の証拠はどう集めればよいですか？**
設定画面の `#3`／`#4` ガイド付きトラブルシューティングカードまたは**診断をエクスポート**を使います。ワンクリックの**無害化済み診断レポートをコピー**で、判定結果・プローブ結果・直近の配信エラーがクリップボードにコピーされ、個人パス、`errorTail`、すべての Webhook 認証情報／ヘッダー／テンプレートは除去されます。Windows では同梱の `diagnose.ps1`（`-NoToast` で実際の通知を送らない）も実行できます。`pwsh` ではなく `powershell.exe`（5.1）を使用してください。

### 環境変数リファレンス

プラグインが読み取るすべての `DSH_NOTIFICATION_*` 変数です。ユーザー向け変数は起動時に初期値として読み込まれ、多くは設定画面からも変更でき、その場合はディスクに保存されます。テスト／診断用および内部変数は日常の設定項目ではありません。

**ユーザー向け設定（16 項目）**

| 変数 | 既定値 | 用途 |
|---|---|---|
| `DSH_NOTIFICATION_ENABLED` | `1`（有効） | マスタースイッチ。`0` で全通知を無効化。 |
| `DSH_NOTIFICATION_CHANNEL` | `auto` | 配信チャネル：`auto`（プラットフォーム既定）、`winrt`、`linux-freedesktop`、`macos-native`、`web`。 |
| `DSH_NOTIFICATION_TYPES` | 空（4 種類すべて） | 初期の種類ホワイトリスト。カンマ区切り（`success`, `approval`, `needs-input`, `error`）。 |
| `DSH_NOTIFICATION_ALWAYS_NOTIFY` | `0`（無効） | `1` でアクティブなセッションを見ている間も通知。 |
| `DSH_NOTIFICATION_CLICK` | `1`（有効） | 通知本文クリックで DSH へ移動。`0` で無効化。 |
| `DSH_NOTIFICATION_APPROVAL_BUTTONS` | `0`（無効） | `1` で承認通知に「拒否／DSH で確認」ボタンを表示。 |
| `DSH_NOTIFICATION_APPROVE` | `0`（無効） | `1` で上級「1 回だけ承認」ボタンを有効化（1 回限り・≤ 120 秒・引数紐づき。`ctx.approval.decide/request` は呼ばない）。 |
| `DSH_NOTIFICATION_APPROVAL_GRACE_MS` | `6000` | 承認通知の追加表示時間（ms、`0`–`60000`）。`0` で無効（アプリ内カードには影響しない）。 |
| `DSH_NOTIFICATION_IDLE` | `0`（無効） | `1` でアイドル通知を有効化。 |
| `DSH_NOTIFICATION_IDLE_MS` | `60000` | アイドル判定しきい値（ms、`1000`–`86400000`）。 |
| `DSH_NOTIFICATION_QUIET` | 空（無効） | 静音時間帯 `HH:MM-HH:MM`（例：`22:00-07:00`）。 |
| `DSH_NOTIFICATION_SOUNDS` | Windows 既定 | 種類別サウンドの初期マップ（例：`success=Notification.IM,error=None`）。 |
| `DSH_NOTIFICATION_TTS` | `0`（無効） | `1` で音声読み上げ要約を有効化。 |
| `DSH_NOTIFICATION_TTS_VOICE` | 空（システム音声） | 初期の読み上げ音声名。 |
| `DSH_NOTIFICATION_MUTED` | 空 | 初期状態でミュートするセッション id（カンマ区切り、最大 200）。 |
| `DSH_NOTIFICATION_NO_AUTOREG` | `0` | `1` で通知 ID の自動登録を無効化。 |

**テスト・診断・内部変数（8 項目 —— 日常設定ではありません）**

| 変数 | 既定値 | 用途 |
|---|---|---|
| `DSH_NOTIFICATION_IDENTITY` | `auto` | 上級 ID 上書き：`auto`、`own`、`host`。ID 継承のトラブルシューティング用。 |
| `DSH_NOTIFICATION_NO_TOAST` | `0` | `1` で通知配信・ID 書き込み・本番ログを抑止（テスト／CI モード）。 |
| `DSH_NOTIFICATION_DIAG` | `0` | `1` で診断ログを有効化。 |
| `DSH_NOTIFICATION_IDLE_DIAG` | `0` | `1` でアイドル配線専用の診断ログを別途出力。 |
| `DSH_NOTIFICATION_STATE_DIR` | プラットフォーム状態フォルダー | 設定・履歴・初回実行マーカーの保存先を上書き（Windows `%LOCALAPPDATA%\dsh-notification`、macOS の設定／インストールマーカーは `~/Library/Application Support/dsh-notification`、Linux は `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`、履歴は macOS／Linux では `$XDG_DATA_HOME/dsh-notification/` または `~/.local/share/dsh-notification/`）。 |
| `DSH_NOTIFICATION_AUDIO_FILE` | 未設定 | 内部：同梱 `play-file.ps1` 子プロセスへ渡すカスタム音声のパス。 |
| `DSH_NOTIFICATION_TTS_TEXT` | 未設定 | 内部：同梱 `speak.ps1` 子プロセスへ渡すエスケープ済み読み上げ文字列。 |
| `DSH_NOTIFICATION_PAUSE_BUTTONS` | `0`（無効） | 内部／テスト用ゲート。廃止した通知一時停止ボタン向けで、通常利用では有効にしません。 |

### アンインストール

**先にスクリプトを実行し、その後 DSH からプラグインを削除してください**（削除後はディレクトリが消えます）：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<インストール先>\uninstall-aumid.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<インストール先>\uninstall-notify-protocol.ps1"
```

その後、プラグイン管理ページで**無効化して削除**し、DSH を完全に再起動します。設定とインストールマーカーはプラットフォーム状態フォルダー（Windows `%LOCALAPPDATA%\dsh-notification\`）に残り、履歴は Windows では同じフォルダー、macOS／Linux では `$XDG_DATA_HOME/dsh-notification/`（既定 `~/.local/share/dsh-notification/`）に残ります。完全に消去する場合はそれらのフォルダを手動で削除してください。プラグイン削除済みでディレクトリも失われた場合は、Release から `dsh-notification-focus.tgz` をダウンロードし、同梱スクリプトを使用してください。

### ライセンスおよび第三者通知

MIT ライセンス（同梱の `LICENSE` を参照）。第三者コンポーネントのライセンスは `THIRD_PARTY_NOTICES.md` に記載しています。アイコンは DSH 由来のクジラを切り抜き・改変したものです。上流の MIT ライセンスはコードの著作権のみを対象とし、商標・ブランド権利は付与しません。再配布や商用利用の際はご自身で判断し、`assets/` のアイコンを差し替えてください。
