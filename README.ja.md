# dsh-notification-focus

[![npm version](https://img.shields.io/npm/v/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![npm monthly downloads](https://img.shields.io/npm/dm/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![DSH Desktop](https://img.shields.io/badge/DSH%20Desktop-%3E%3D0.3.0--rc.1-5B21B6)](https://github.com/chaot363/dsh-notification-focus)
![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-4B5563)
![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
[![MIT License](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![tests](https://github.com/chaot363/dsh-notification-focus/actions/workflows/ci.yml/badge.svg)](https://github.com/chaot363/dsh-notification-focus/actions/workflows/ci.yml)
![6 Languages](https://img.shields.io/badge/6%20Languages-EN%20%7C%20%E7%AE%80%E4%B8%AD%20%7C%20%E7%B9%81%E4%B8%AD%20%7C%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%7C%20%E9%9F%A9%EA%B5%AD%EC%96%B4%20%7C%20%D0%A0%D1%83%D1%81%D1%81%D0%BA%D0%B8%D0%B9-4B5563)

**DeepSeek Harness 向けのフォーカス対応通知——画面を見ているときは静かに、離れたときには確実に届けます：Windows はネイティブ WinRT toast、macOS と Linux はネイティブ通知、DSH Web／ヘッドレス／リモートセッションは標準のブラウザー通知へフォールバックします。**

> **すべてのデスクトップでネイティブ配信し、汎用フォールバックも備えています：** Windows 10/11 はネイティブ WinRT toast、macOS は `terminal-notifier` / `osascript`（`afplay`、`say`、`choose file`、集中モード DND 対応）、Linux はネイティブ Freedesktop D-Bus 通知（PipeWire/PulseAudio、`spd-say` / `espeak-ng`、`zenity` / `kdialog`、GNOME / dunst / KDE DND 対応）、DSH Web・ヘッドレス・リモートセッションは標準ブラウザー `Notification` API にフォールバックします。**DSH Desktop 0.3 / 0.4**（`>=0.3.0-rc.1`）に対応。管理者権限は不要で、スマートフォンへのリモートプッシュには対応していません。オプトインの「離席時メタデータ Webhook」（既定はオフ）を明示的に有効にするまで、外部へのネットワーク通信はありません。

[English](./README.md#english) | [简体中文](./README.md#简体中文) | [繁體中文](./README.zh-TW.md) | [日本語](#日本語) | [한국어](./README.ko.md) | [Русский](./README.ru.md)

---

## 日本語

DSH Desktop のための Windows ネイティブ通知。見ているときに邪魔をしないことを知っています。4 種類のイベントと任意のアイドル通知、6 言語対応、フォーカス認識、クリックで対象セッションへ移動、サウンド／音声読み上げ、セッション単位・ワークスペース単位のミュート、そしてマシン外に出ないローカル履歴を備えています。

### スクリーンショット

![DSH Notification Focus の概要：Windows、macOS、Linux、Web のネイティブ通知](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/01-hero-overview.png)

| 6 言語の切替 · ダーク／ライトテーマ | クイックプリセットとオーディオスタジオ |
|:---:|:---:|
| ![6 言語の表示言語切替と、ダーク／ライトの DSH 設定ビュー](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/02-multilingual-themes.png) | ![クイックプリセット、種類別サウンド試聴、音量スライダー、カスタム音声選択、音声読み上げ](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/03-smart-presets-audio.png) |
| **フォーカス認識とスマートな無音化** | **ローカル履歴とクロスプラットフォームエンジン** |
| ![フォーカス中の抑止、DND／静音時間帯、ワークスペース別ミュート、オプトインの通知内承認フロー](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/04-approval-focus-dnd.png) | ![フィルターチップ付きのローカル通知履歴と 4 プラットフォーム配信マトリクス](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/05-history-crossplatform.png) |

*実際のプラグイン機能を説明するショーケースカードです（OS の生スクリーンショットではありません）。*

### プラットフォーム対応マトリクス

| プラットフォーム | 配信方式 | 主な機能 | 検証状況 |
|---|---|---|---|
| **Windows 10/11（DSH Desktop）** | ネイティブ **WinRT Toast** 通知（Host） | 4 種類の通知 + アイドル通知。通知内の **拒否 / DSH で確認** と任意・引数紐づきの **1 回だけ承認**、TTS（`speak.ps1`）、`Browse…` で選べるカスタム音声（6 形式）、0–100% 音量スライダー、Windows の DND ゲート、AUMID とクリック遷移 | **フラッグシップ —— 実機で全項目検証済み** |
| **macOS（DSH Desktop）** | **`terminal-notifier`**（優先）または **`osascript`** フォールバックによるネイティブ通知（Host） | 4 種類の通知 + アイドル通知。`dsh://` / `dshnotify://` によるクリック遷移、**`afplay`** カスタム音声と音量（8+ 形式）、**`say`** TTS、ネイティブ **`choose file`** ピッカー、Focus／DND プローブ（`Assertions.json` + `defaults` フォールバック、fail-open）、ヘッドレスまたはバックエンドなしの場合は **Web 通知**へ自動フォールバック | macOS GitHub Actions CI ジョブでカバー。実機スモークテストは非 macOS で自動スキップ |
| **Linux（DSH Desktop / Server）** | `gdbus`（`org.freedesktop.Notifications`）または `notify-send` によるネイティブ **Freedesktop** 通知（Host） | 4 種類の通知 + アイドル通知。緊急度レベル、`replaces_id` によるまとめ表示、PipeWire／PulseAudio によるローカル音声再生（`pw-play` / `paplay` / `ffplay` / `aplay`）、**`spd-say` / `espeak-ng` / `espeak`** TTS、ネイティブ **`zenity` / `kdialog`** ピッカー（8+ 形式）、fail-open の DND プローブ（GNOME / dunst / KDE）、ヘッドレス／リモート環境では Web 通知へ自動フォールバック | クロスプラットフォーム CI（`ubuntu-latest`、`dbus` / `libnotify-bin` / `libglib2.0-bin` を導入）と実際の Ubuntu VPS E2E でカバー。**Wayland でのウィンドウのフォーカス奪取はデスクトップコンポジターのポリシーに依存します** |
| **DSH Web ／ 任意 OS フォールバック** | 標準ブラウザーの **`Notification` API** + Web Audio チャイム | ネイティブバックエンドが使えない場合（ヘッドレス、リモート、未対応 OS）に自動フォールバック。非フォーカス時のタブタイトルマーカー（`🔔` / `✅`）、App Badge、Web Audio チャイム。未署名のネイティブヘルパーバイナリーは不要 | 3 プラットフォームの GitHub Actions CI（`windows-latest`、`macos-latest`、`ubuntu-latest`）で検証 |

### 機能

**フォーカス対応のネイティブ通知**

- 4 種類のイベント：**タスク完了**、**承認が必要**、**入力待ち**、**エラー**に加え、返答が終わった後も戻ってこない場合の任意の**アイドル通知**。
- 対象のアクティブなセッションをすでに見ている間は通知を抑止し、別の作業に移った場合やフォーカスを判定できない場合は通常どおり通知します。「フォーカス中でも通知する」スイッチも用意しています。
- 3 行の構造化された文言：状態タイトル、セッション名、そして完了時は**短くサニタイズされた応答の抜粋のみ**（最大 140 Unicode コードポイント。絵文字、Markdown の強調記号、不正な XML 文字を除去）。生の全文ログではなく、この短い抜粋以外の機密情報除去を保証するものでもありません。認証情報などを抜粋対象の文章に書かないでください。

**クロスプラットフォームのネイティブ配信を 1 つの設定で**

- **Windows：** AUMID、通知内ボタン、クリック遷移を備えたネイティブ WinRT toast。
- **macOS：** `terminal-notifier` または `osascript` フォールバックによるネイティブ配信。`afplay` 音声、`say` 音声読み上げ、`osascript` の `choose file` ピッカー、fail-open の Focus DND プローブに対応。
- **Linux：** `gdbus` / `notify-send` によるネイティブ Freedesktop D-Bus 通知。PipeWire／PulseAudio 再生、`spd-say` / `espeak-ng` / `espeak` TTS、`zenity` / `kdialog` ピッカー、fail-open の GNOME / dunst / KDE DND プローブに対応。
- **任意 OS ／ DSH Web フォールバック：** ブラウザーの `Notification` API + Web Audio チャイム、非フォーカス時のタブタイトルマーカー（`🔔` / `✅`）、App Badge。ヘッドレスまたはネイティブバックエンドが使えない場合に自動で有効になります。`DSH_NOTIFICATION_CHANNEL`（`auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web`）で上書きできます。

**UI と通知の 6 言語対応**

- English、简体中文、繁體中文、日本語、한국어、Русский。
- DSH の言語に自動追従するほか、設定画面で手動選択も可能です。設定画面と通知文は同じ言語になります。

**クリックで戻る／任意の通知内承認アクション**

- 通知本文をクリックすると、該当する DSH セッションへ移動します（Windows WinRT と macOS のネイティブ通知）。**`clickEnabled` の既定値は `true`** で、いつでも無効にできます。
- 承認通知に**「拒否／DSH で確認」**ボタンを表示できます（`approvalButtons` の既定値は `false`、オプトイン）。
- **「1 回だけ承認」**は上級向けのオプトイン機能で、**`approveEnabled` の既定値は `false`** です。実際のコマンドプレビューがある場合にのみ表示され、実際のツール呼び出しとその引数に紐づく 1 回限り・有効期限 120 秒以下のトークンを使用します。**`ctx.approval.decide` や `ctx.approval.request` は一切呼び出しません**。DSH アプリ内の承認カードが引き続き正式な承認経路です。「拒否」トークンも 1 回限りで有効期限は 30 分です。

**サウンド、音声読み上げ、システムの集中モード連携**

- イベントごとに Windows 内蔵サウンド 8 種＋無音（計 9 選択肢）を選べ、選択時にすぐ試聴できます。macOS と Linux では 8+ 形式のローカル音声に対応します。
- イベントごとにローカルの音声ファイルを指定できます：Windows は `.wav`、`.mp3`、`.m4a`、`.wma`、`.aac`、`.flac`（6 形式）、Linux と macOS は 8+ 形式（1 ファイルあたり 25 MB 以下）。Windows はネイティブ **`Browse…`**、macOS は **`choose file`**（`osascript`）、Linux は **`zenity` / `kdialog`** で選択します。
- 要約を音声で読み上げる TTS と、読み上げ音声の選択機能：Windows SAPI、macOS **`say`**（音声と速度を選択可）、Linux **`spd-say` / `espeak-ng` / `espeak`**。音声読み上げとカスタム音を同時に有効にした場合、再生されるのは音声のみです。
- 任意：システムの DND 有効時に、音声読み上げとカスタム音をミュート（既定はオフ。システム状態を読み取れない場合は fail-open で通常どおり再生）。Windows は集中アシスト／DND 状態、macOS は Focus／DND（`~/Library/DoNotDisturb/DB/Assertions.json`、`defaults` フォールバック）、Linux は GNOME / dunst / KDE をプローブします。通知自体は影響を受けず、**承認通知はこの音声ミュートの対象外**で、おやすみモード中も音が鳴るため承認待ちを見逃しません。

**セッション／ワークスペース別ミュートとローカル履歴**

- セッションはワークスペースごとにグループ化され、ワークスペース名やセッション名で検索できます。個別のセッション 🔕 またはグループ全体をミュートし、同じ操作で復帰できます（ミュート上限 200 セッション）。
- 現在のセッション名を変更して DSH に書き戻せます（80 バイト上限）。
- 静音時間帯は `HH:mm` 形式（`22:00–07:00` のような日付またぎも可）。
- ローカル履歴には通知の要約のみを保存：最大 200 件／7 日間、一覧には最新 20 件を表示、種類別フィルタ・検索・全消去に対応。

**管理者権限不要・既定で外部通信ゼロのプライバシーと診断**

- 管理者権限は不要、既定で外部ネットワーク通信なし、npm の実行時依存もゼロです。DSH の通知 ID が既に存在する場合は再利用し、プラグイン自身で登録する必要があるときは `HKCU` のみに書き込みます（スタートメニューショートカットとインストールマーカーを除く）。`DSH_NOTIFICATION_NO_AUTOREG=1` で自動登録を無効にできます。
- Windows の通知全体のスイッチがオフの場合、一度も正常に配信されたことがなく自動修復も未実施の初回インストール時にのみ 1 回だけ有効にします。それ以降は設定画面からボタンで操作します。
- 既定で唯一の `fetch` は DSH 自身のローカルプラグインルート（同一オリジン）宛です。唯一の明示的なオプトイン例外は**離席時メタデータ Webhook**（既定はオフ）で、8 テンプレート（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`）、3 トリガー（`away`、`urgent`、`always`）、厳格なパブリック HTTPS + SSRF 保護（`redirect: 'error'`）、URL 入力のマスク表示、**Webhook をテスト**ボタンを備え、**生のチャット／モデル本文を送信しません**。`webhookUrl` / `webhookEnabled` は**設定エクスポートと診断レポート**から自動的に除去されます。
- ローカル状態はプラットフォームの状態フォルダー（Windows `%LOCALAPPDATA%\dsh-notification`、macOS `~/Library/Application Support/dsh-notification`、Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`）に設定・履歴・インストールマーカーを保存し、配信スクリプト／ログは一時フォルダーに限定されます。レジストリ書き込みは Windows の `HKCU` のみで、macOS と Linux はレジストリを使いません。
- 設定画面のワンクリック健全性チェック、個人情報を除去した診断エクスポート（通知本文・セッション id を含まない）、手動収集用の同梱 `diagnose.ps1` を備えています。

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
dsh.cmd plugin add dsh-notification-focus@0.7.2
```

**または DSH の UI から：**

1. DSH で**プラグイン → プラグインを追加**を開き、次を入力します：

```
dsh-notification-focus@0.7.2
```

> バージョンを固定してください。DSH 同梱の pnpm は公開から 24 時間の最短経過時間を必要とするため、直後のアップデートでパッケージ名のみだと古い版が選ばれることがあります。インストール後にプラグインページでバージョンを確認してください。

2. **DSH を完全に終了してから再起動します。**

3. **設定 →「通知」**を開き、ステータス行を確認して**テスト通知を送信**を押します：
   - 緑は ID が登録済みで直近の配信スクリプトにエラーがなかったことを示します（Windows が実際に表示したかどうかは確認できません）。
   - 黄／赤は原因を直接表示し、**自動修復**、**システム通知を有効にする**、**再チェック**の該当ボタンを提示します。バナーから Windows の通知設定も開けます。
   - Windows に本当に表示されるか知りたい場合は、テスト通知を送るのが最も確実です。

設定と履歴はプラットフォームの状態フォルダー（Windows `%LOCALAPPDATA%\dsh-notification`、macOS `~/Library/Application Support/dsh-notification`、Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`）に保存され、アップグレードや再インストール後も残ります。

### 率直な比較

| 項目 | `dsh-notification-focus` | DSH 内蔵通知 | Web のみの通知プラグイン |
|---|---|---|---|
| **ページを閉じていても Host が配信** | Windows（WinRT）、macOS（`terminal-notifier` / `osascript`）、Linux（Freedesktop、Host 経由）は対応。DSH Web とヘッドレス／リモート環境はブラウザーの Notification API にフォールバックし、DSH ページを開いておく必要あり | はい —— アプリ内カードが DSH の中核機能 | いいえ —— ブラウザの Notification API や前面のページが必要になることが一般的 |
| **フォーカス認識・システムの「おやすみモード」** | はい —— 対象セッション閲覧中は抑止。Windows 集中アシスト、macOS Focus、Linux DND 時に音声・カスタム音をミュート可能（承認は対象外）。すべての DND プローブは fail-open | アプリ内の在席認識のみ。ネイティブ toast／DND の音声制御なし | まれ。ブラウザ権限と OS の設定に依存 |
| **引数に紐づく承認アクション** | はい（オプトイン）—— 実際のツール呼び出しと引数に紐づく 120 秒以下・1 回限りのトークン。`ctx.approval.decide/request` は呼ばない | アプリ内カードが正式経路。Windows 通知記録にトークンを露出させない | DSH の承認パイプラインへ直接接続できない |
| **音声読み上げ＋カスタム音＋6 言語 UI** | はい —— Windows 内蔵 8 音＋無音、Windows 6 形式／Linux・macOS 8+ 形式のローカル音声（≤ 25 MB）、音声選択（Windows SAPI／macOS `say`／Linux `spd-say` または `espeak-ng`）、6 言語 | 通知向けの TTS／カスタム音／多言語パックなし | プラグイン次第。多くはブラウザ音声のみ |
| **既定で外部通信ゼロ** | 既定でははい —— 明示的にオプトインするまで対外 HTTP リクエストなし。任意の「離席時メタデータ Webhook」は既定オフ（8 テンプレート、パブリック HTTPS + SSRF 保護、生のチャット／モデル本文は送信しません）。`HKCU` のみへ書き込み、管理者権限不要 | はい（ローカルデスクトップ） | 配信に中継／プッシュサービスが必要なことが多い |
| **率直なトレードオフ** | Windows 10/11 が WinRT 実装のフラッグシップ。macOS は `terminal-notifier` / `osascript` と `afplay` / `say` によるネイティブ実装、Linux は Freedesktop 通知。DSH Web とヘッドレス環境はブラウザーの Notification API へフォールバック。DSH Desktop 0.3 / 0.4（`>=0.3.0-rc.1`）対応；**スマホへのリモートプッシュなし**；任意のオプトイン離席時メタデータ Webhook（既定オフ）；Wayland のフォーカス奪取はコンポジターのポリシーに依存 | ネイティブな Windows toast スタイルや音声制御なし | ブラウザ内でクロスプラットフォームだが、OS 連携とプライバシー境界は弱い |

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
| フォーカスとクリック | フォーカス中も通知する、通知をクリックして DSH に戻る（既定オン） |
| 承認アクション | 「拒否／DSH で確認」ボタン、「1 回だけ承認」（上級・既定オフ）、承認待ち 0–60 秒 |
| アイドル通知 | オン／オフと待機時間（1–86400 秒） |
| 時間 | 静音時間帯。最小ターン時間フィルター（`minDurationSec`、クイック `0s / 10s / 30s`、完了通知のみ） |
| サブエージェント エラー通知 | 任意の DSH 0.4+ サブエージェント エラー通知（通常完了時は静か） |
| 離席 Webhook | 既定オフ。メタデータのみ。8 テンプレート。3 トリガー（`away` / `urgent` / `always`）。パブリック HTTPS + SSRF 保護（`redirect: 'error'`）。URL マスク。**Webhook をテスト**。生のチャット／モデル本文は送信しません |
| 設定とバックアップ | ポータブル JSON 設定のエクスポートとインポート（一時的なスヌーズ状態と秘密の `webhookUrl` / `webhookEnabled` フィールドを除去） |
| 音声とサウンド | TTS オン／オフと読み上げ音声（`speak.ps1` / `say` / `spd-say` / `espeak-ng`）、カスタム音声の選択（`Browse…` / `choose file` / `zenity` / `kdialog`）、音量スライダー `0–100%` と即時プレビュー、システム DND 時の音声・カスタム音ミュート |
| macOS サウンド | 14 種類の macOS ネイティブシステムサウンド、`say -v` 音声、即時プレビュー |
| 配信とフィードバック | 配信チャネル（`DSH_NOTIFICATION_CHANNEL`、`macos-native` を含む）、非フォーカス時のタブタイトルマーカー、App Badge、配信失敗ステータスチップ |
| 履歴 | 通知の記録オン／オフ、合計件数、ワンクリックコピー、種類別フィルタ、セッションフィルターチップ、検索、消去 |
| セッション | ワークスペース別ミュート一覧、検索、個別／グループミュート、現在のセッション名変更 |
| 言語 | 自動（DSH に追従）または 6 言語から選択 |

### プライバシーと診断

- 通知本文、セッション名、コマンドプレビューは OS の通知センター（Windows、macOS 通知センター、Linux の Freedesktop デーモン）を経由し、システム設定に従って保持されます。プラグイン自身の履歴には要約のみを保存し（200 件／7 日）、いつでも消去できます。
- 「1 回だけ承認」のトークンは Windows の通知記録に一緒に保存されるため、同一アカウントで同等の権限を持つプロセスが 120 秒以内に読み取って再利用する可能性があります。そのため既定でオフとしており、重要な承認は DSH のカードで確認することをお勧めします。
- DSH の ID を再利用するため、通知は **DeepSeek Harness** 名義で送信され、DSH 自身の通知とシステム上限および「すべてクリア」を共有します。他アプリの ID を借用することはありません。
- 診断エクスポートには通知の状態、プローブ結果、直近のエラーのみが含まれ、通知本文・セッション id・ネットワーク要求は含まれません。`webhookUrl` と `webhookEnabled` は自動的に除去されます。設定エクスポートでも同じ秘密 Webhook フィールドと一時的なスヌーズ状態が除去されます。既定では外部ネットワーク通信は一切ありません。任意の離席 Webhook を明示的に有効にした場合もメタデータのみが送出され、8 テンプレート・3 トリガー・パブリック HTTPS + SSRF 保護・URL マスク・生のチャット／モデル本文は送信しません。

### プラットフォーム別の既知の制限と FAQ

- **Windows のフォアグラウンド制限：** DSH が別のウィンドウに覆われている場合、Windows 10/11 はバックグラウンドアプリがフォアグラウンドを奪うことを拒むことがあります。通知をクリックしてもタスクバーアイコンが点滅するだけで、DSH を一度最小化してからクリックすると戻りやすくなります。
- **`DisabledForUser` の ID 継承：** これは Windows のユーザーアカウント全体の通知スイッチであり、すべての通知 ID に継承されます。別の ID を登録しても回避できず、プラグインが勝手にこの設定を上書きすることもありません。有効にする場合は設定画面の**「システム通知を有効にする」**ボタンを使用してください。
- **企業の Windows Script Host（WSH）ポリシー：** ボタンは既定で `wscript.exe` 経由の非表示 VBScript ランチャーで動作します（黒いコンソールは一瞬も出ません）。グループポリシーで WSH が無効な場合、インストールスクリプトが自動で非表示の `powershell.exe` 呼び出しにフォールバックします（`-FallbackPowerShell` で強制可能）。企業ポリシーで PowerShell もブロックされている場合はボタンは動作しません。管理者にご相談ください。
- **Linux / Wayland：** ネイティブ Freedesktop 通知には通知デーモン（GNOME、dunst、KDE など）が必要です。ローカル音声は利用可能な場合 `pw-play` / `paplay` / `ffplay` / `aplay` を使用し、TTS は `spd-say` / `espeak-ng` / `espeak`、音声ピッカーは `zenity` / `kdialog`（ディスプレイが必要）を使用し、DND は GNOME / dunst / KDE を fail-open でプローブします。**Wayland でのウィンドウのフォーカス奪取はデスクトップコンポジターのポリシーに依存します** — プラグインがコンポジターのフォーカス規則を上書きすることはできません。ヘッドレスまたはリモートセッションは自動的に Web ブラウザー通知へフォールバックします。
- **macOS ネイティブ配信：** `terminal-notifier` があれば優先し、なければ `osascript` を使用します。`afplay` がローカル音声と音量、`say` が TTS、`osascript`（`choose file`）が音声ピッカー、Focus DND は `~/Library/DoNotDisturb/DB/Assertions.json`（`defaults` フォールバック）を fail-open でプローブします。バックエンドがない場合、GUI のない SSH セッション、または自動化アクセスが拒否された場合は Web 通知へ自動フォールバックします。未署名のヘルパーバイナリーは同梱しません。
- **DSH Web ／ ヘッドレスフォールバック：** 標準ブラウザーの `Notification` API と Web Audio チャイムを使用し、未署名のネイティブヘルパーバイナリーは同梱も要求もしていません。ブラウザーの通知許可が必要で、非フォーカス時のタブタイトルマーカー（`🔔` / `✅`）と App Badge は DSH ページが開いている間のみ表示されます。
- **互換性：** DSH Desktop 0.3 / 0.4（`>=0.3.0-rc.1`）に対応、`0.2.x` は `0.6.2` 以降非対応です（上記の互換性一覧を参照）。

**インストールしたのに通知が一切出ない。**
まず通知センター（Win 11 は `Win+N`、Win 10 は `Win+A`）を開いて項目があるか確認してください。項目はあるのにバナーが出ない＝Windows がバナーを抑制しています。ステータス横の**自動修復**を試してください。項目自体がない＝ステータス行の理由を読み、DSH を完全に再起動したか、対象セッションを現在見ていないか（既定でフォーカス中は抑止）、セキュリティソフトが `powershell.exe` をブロックしていないかを確認してください。

**通知本文やボタンをクリックしても何も起きない。**
クリックには `dshnotify://` プロトコルと「通知をクリックして DSH に戻る」スイッチが必要です：
1. そのスイッチがオンになっていることを確認します（既定オン、いつでもオフにできます）。
2. **Windows のフォアグラウンド制限：** DSH が別ウィンドウに覆われていると、Windows 10/11 が背景アプリの前面表示を拒否することがあります。タスクバーアイコンが点滅するだけでウィンドウが出てこない場合は、先に DSH を最小化してからクリックすると復帰しやすくなります。
3. プロトコルが壊れている疑いがある場合は、設定画面の**自動修復**を使うか、診断をエクスポートして直近のクリック状態と VBScript の状態を確認してください。

**「1 回だけ承認」を押したのに承認されなかった。**
トークンは 120 秒間のみ有効で 1 回しか使えません。期限後はボタンが DSH を前面に出すだけです。仕様どおりの動作です。

**ボタンが効かない、または VBScript／Windows Script Host が無効になっている。**
ボタンは既定で `wscript.exe` 経由の非表示 VBScript ランチャーで実行されます。グループポリシーで WSH が無効な場合、インストールスクリプトが自動で非表示の `powershell.exe` 直呼びにフォールバックします（`-FallbackPowerShell` で強制可）。動作は変わりません。企業ポリシーで PowerShell も禁止されている場合はボタンが動作しません。管理者にお問い合わせください。

**管理者権限は必要ですか？権限スキャンは何を意味しますか？**
管理者権限は不要です。DSH が表示するスキャンは、プラグインが触れる範囲を示しています：ファイル（`%LOCALAPPDATA%\dsh-notification` と `%TEMP%` のスクリプト／ログのみ）、環境変数（`LOCALAPPDATA`／`TEMP`／`PATH` などのパス参照のみ。収集・送信はしません）、ネットワーク（既定では外部要求なし。`fetch` は DSH 自身のローカルルートのみで、唯一の例外は明示的にオプトインした離席時メタデータ Webhook）、コマンド実行（toast／音声／DND プローブ／ID 登録用に同梱された固定の PowerShell スクリプトのみ。任意のシェル入力は受け付けません。レジストリ書き込みは `HKCU` のみ）。

**バグ報告用の証拠はどう集めればよいですか？**
設定画面の**診断をエクスポート**で、判定結果・プローブ結果・直近の配信エラーがクリップボードにコピーされます。同梱の `diagnose.ps1` を実行することもできます（`-NoToast` を付けると実際の通知を送りません）。実行には `pwsh` ではなく `powershell.exe`（5.1）を使用してください。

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
| `DSH_NOTIFICATION_STATE_DIR` | プラットフォーム状態フォルダー | 設定・履歴・初回実行マーカーの保存先を上書き（Windows `%LOCALAPPDATA%\dsh-notification`、macOS `~/Library/Application Support/dsh-notification`、Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`）。 |
| `DSH_NOTIFICATION_AUDIO_FILE` | 未設定 | 内部：同梱 `play-file.ps1` 子プロセスへ渡すカスタム音声のパス。 |
| `DSH_NOTIFICATION_TTS_TEXT` | 未設定 | 内部：同梱 `speak.ps1` 子プロセスへ渡すエスケープ済み読み上げ文字列。 |
| `DSH_NOTIFICATION_PAUSE_BUTTONS` | `0`（無効） | 内部／テスト用ゲート。廃止した通知一時停止ボタン向けで、通常利用では有効にしません。 |

### アンインストール

**先にスクリプトを実行し、その後 DSH からプラグインを削除してください**（削除後はディレクトリが消えます）：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<インストール先>\uninstall-aumid.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<インストール先>\uninstall-notify-protocol.ps1"
```

その後、プラグイン管理ページで**無効化して削除**し、DSH を完全に再起動します。設定と履歴は `%LOCALAPPDATA%\dsh-notification\` に残ります。完全に消去する場合はそのフォルダを手動で削除してください。プラグイン削除済みでディレクトリも失われた場合は、Release から `dsh-notification-focus.tgz` をダウンロードし、同梱スクリプトを使用してください。

### ライセンスおよび第三者通知

MIT ライセンス（同梱の `LICENSE` を参照）。第三者コンポーネントのライセンスは `THIRD_PARTY_NOTICES.md` に記載しています。アイコンは DSH 由来のクジラを切り抜き・改変したものです。上流の MIT ライセンスはコードの著作権のみを対象とし、商標・ブランド権利は付与しません。再配布や商用利用の際はご自身で判断し、`assets/` のアイコンを差し替えてください。
