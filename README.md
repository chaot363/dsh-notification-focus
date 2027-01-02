# dsh-notification-focus

[![npm version](https://img.shields.io/npm/v/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![npm monthly downloads](https://img.shields.io/npm/dm/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![DSH Desktop](https://img.shields.io/badge/DSH%20Desktop-%3E%3D0.3.0--rc.1-5B21B6)](https://github.com/chaot363/dsh-notification-focus)
![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-4B5563)
![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
[![MIT License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![tests](https://github.com/chaot363/dsh-notification-focus/actions/workflows/ci.yml/badge.svg)](https://github.com/chaot363/dsh-notification-focus/actions/workflows/ci.yml)
![6 Languages](https://img.shields.io/badge/6%20Languages-EN%20%7C%20%E7%AE%80%E4%B8%AD%20%7C%20%E7%B9%81%E4%B8%AD%20%7C%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%7C%20%E9%9F%A9%EA%B5%AD%EC%96%B4%20%7C%20%D0%A0%D1%83%D1%81%D1%81%D0%BA%D0%B8%D0%B9-4B5563)

**Focus-aware notifications for both DSH Desktop and DSH Web — quiet while you're watching, instant alerts the moment you switch away so you never miss an approval, question, or finished task.**
- **Desktop & Web ready:** Native WinRT toasts (Windows), native macOS (`terminal-notifier` / `osascript`) & Linux Freedesktop D-Bus, plus DSH Web browser alerts with toggleable **`🔔 / ✅ (N)` tab-title & app badges**.
- **Built for real workflows:** Live TTS voice announcements (`0.5×–2.0×`), focus-aware weekday quiet hours, **12-template metadata-only away Webhooks** (`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`, `Telegram`, `ServerChan`, `PushPlus`, `Gotify`), and **opt-in Windows & Linux in-toast approvals** (macOS provides native notifications + TTS + Webhooks).

> **Zero network calls by default & zero admin rights:** Compatible with **DSH Desktop 0.3 / 0.4** (`engines.dsh >=0.3.0-rc.1`) and **DSH Web**; outbound HTTPS requests happen **only** when you explicitly enable and configure an away Webhook (off by default).

[English](#english) | [简体中文](#简体中文) | [繁體中文](https://github.com/chaot363/dsh-notification-focus/blob/main/README.zh-TW.md) | [日本語](https://github.com/chaot363/dsh-notification-focus/blob/main/README.ja.md) | [한국어](https://github.com/chaot363/dsh-notification-focus/blob/main/README.ko.md) | [Русский](https://github.com/chaot363/dsh-notification-focus/blob/main/README.ru.md)

Docs: [Security policy](https://github.com/chaot363/dsh-notification-focus/blob/main/SECURITY.md) · [Contributing](https://github.com/chaot363/dsh-notification-focus/blob/main/CONTRIBUTING.md) · [Changelog](https://github.com/chaot363/dsh-notification-focus/blob/main/CHANGELOG.md)

---

## English

Focus-aware cross-platform notifications for DSH Desktop across Windows, macOS, Linux and a Web fallback that know when to stay quiet: native WinRT toasts on Windows, native notifications on macOS and Linux, and a browser fallback. Four event types plus an optional idle reminder, delivered in six languages, with focus awareness, click-to-focus on Windows (and optional `terminal-notifier` on macOS), sound and speech options, per-session and per-workspace mute, and a local history that never leaves your machine.

### Screenshots

![DSH Notification Focus overview — native alerts on Windows, macOS, Linux and Web](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/01-hero-overview.png)

| Six languages · dark & light themes | Presets & audio studio |
|:---:|:---:|
| ![Six-language display-language switcher beside dark and light DSH settings views](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/02-multilingual-themes.png) | ![Quick presets, per-type sound preview, volume slider, custom audio picker and TTS](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/03-smart-presets-audio.png) |
| **Focus-aware & smart silence** | **History & cross-platform engine** |
| ![Focus suppression, DND and quiet hours, workspace mute and opt-in in-toast approval flow](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/04-approval-focus-dnd.png) | ![Local notification history with filter chips and the four-platform delivery matrix](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/05-history-crossplatform.png) |

*Showcase cards illustrating the real plugin capabilities (not raw OS screenshots).*

### Platform Support Matrix

| Platform | Delivery | Highlights | Verification notes |
|---|---|---|---|
| **Windows 10/11 (DSH Desktop)** | Native **WinRT Toast** notifications (Host) | 4 alert types + idle reminder; in-toast **Reject / Open in DSH** and opt-in argument-bound **Approve once**; TTS (`speak.ps1`, `ttsRate` 0.5×–2.0×); custom local audio with native `Browse…` picker (8 formats; `.ogg`/`.opus` playback depends on installed Windows codecs, `.wav`/`.mp3`/`.m4a` work out of the box); 0–100% volume; Windows DND gate; AUMID identity and click-to-jump | **Flagship — full real-machine verification** |
| **macOS (DSH Desktop)** | Native notifications via **`terminal-notifier`** (optional, preferred) or built-in **`osascript`** fallback (Host) | 4 alert types + idle reminder; built-in `osascript` does **not** support click-to-jump — optional `terminal-notifier` adds click-to-focus (`-activate`); **`afplay`** local audio with volume (8 formats); **`say`** TTS with `ttsRate`; native **`choose file`** audio picker; Focus / Do Not Disturb probe (`Assertions.json` + `defaults` fallback, fail-open); automatic **Web fallback** when headless or no backend is available | Covered by the macOS GitHub Actions CI job; live smoke tests skip cleanly on non-macOS |
| **Linux (DSH Desktop / Server)** | Native **Freedesktop** notifications via `gdbus` (`org.freedesktop.Notifications`) or `notify-send` (Host) | 4 alert types + idle reminder; urgency levels, `replaces_id` coalescing; opt-in **L8 D-Bus approval actions** (default off, gated on daemon `actions` capability); local audio via PipeWire / PulseAudio (`pw-play` / `paplay` / `ffplay` / `aplay`); **`spd-say` / `espeak-ng` / `espeak`** TTS with `ttsRate`; native **`zenity` / `kdialog`** audio picker (8 formats); fail-open DND probing (GNOME / dunst / KDE); auto **Web fallback** in headless or remote environments | Covered by cross-platform CI (`ubuntu-latest`, with `dbus` / `libnotify-bin` / `libglib2.0-bin`) and real Ubuntu VPS E2E. **Wayland window focus-stealing depends on desktop compositor policies** |
| **DSH Web / any OS fallback** | Standard browser **`Notification` API** + Web Audio chime | Automatic fallback when no native backend is available (headless, remote, unsupported OS); unfocused tab-title markers (`🔔` / `✅`), App Badge, Web Audio chime; zero unsigned native helper binaries required | Guarded by 3-platform GitHub Actions CI (`windows-latest`, `macos-latest`, `ubuntu-latest`) |

### Features

**Focus-aware native notifications**

- Four event types: **Task finished**, **Approval needed**, **Needs input**, **Error** — plus an optional **Idle reminder** when a turn ends and you stay away.
- When you are already looking at the active session, toasts are suppressed; when you switch away (or focus cannot be determined) you are alerted as usual. An "always notify even when focused" switch is available.
- Structured three-line copy: a status title, the session name, and — for completion — **only a short, sanitized excerpt** of the reply (at most 140 Unicode codepoints, with emoji, markdown emphasis and illegal XML characters stripped). It is never a full raw transcript, and no secret-handling or redaction guarantee is implied beyond that short excerpt; avoid putting credentials in text that may be summarised.

**Cross-platform native delivery, one configuration**

- **Windows:** native WinRT toasts with AUMID identity, in-toast actions and click-to-jump.
- **macOS:** native delivery through optional `terminal-notifier` or the built-in `osascript` fallback, with `afplay` audio, `say` speech, an `osascript` `choose file` picker and fail-open Focus DND probing. Built-in `osascript` does **not** support click-to-jump; installing optional `terminal-notifier` adds click-to-focus (`-activate`).
- **Linux:** native Freedesktop D-Bus notifications through `gdbus` / `notify-send`, with PipeWire / PulseAudio playback, `spd-say` / `espeak-ng` / `espeak` TTS, `zenity` / `kdialog` audio picker and fail-open GNOME / dunst / KDE DND probing. Opt-in **L8 D-Bus approval actions** (default off) are enabled only when the notification daemon advertises the `actions` capability.
- **Any OS / DSH Web fallback:** browser `Notification` API + Web Audio chime, unfocused tab-title markers (`🔔` / `✅`) and App Badge; automatically used when headless or when no native backend is available. Override with `DSH_NOTIFICATION_CHANNEL` (`auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web`).

**Six built-in UI and notification languages**

- English, 简体中文, 繁體中文, 日本語, 한국어, Русский.
- Follows the DSH locale automatically, or pick a language manually in settings. The same language applies to the settings page and to toast text.

**Click-to-focus and opt-in in-toast approval actions**

- Click the toast body to jump back to the exact DSH session on **Windows WinRT**. On macOS, the built-in `osascript` backend has **no click-to-jump**; optional `terminal-notifier` adds click-to-focus (`-activate`). **`clickEnabled` defaults to `true`**, toggleable at any time.
- Optional **Reject / Open in DSH** buttons on approval toasts (`approvalButtons` defaults to `false`, opt-in). On Linux they are opt-in L8 D-Bus approval actions, gated on the daemon's `actions` capability and off by default.
- **Approve once** is an advanced opt-in, with **`approveEnabled` defaulting to `false`**. It appears only when a command preview is actually available, and uses a single-use token valid for at most 120 seconds bound to the real tool call and its arguments. It **never calls `ctx.approval.decide` or `ctx.approval.request`**; the in-app DSH approval card remains the authoritative flow. Reject uses a single-use token valid for 30 minutes.

**Audio, TTS and system DND awareness**

- Eight built-in Windows sounds per event type plus silent (9 choices), previewed the moment you select them; macOS and Linux also support **8 local audio formats**.
- Custom local audio files per type: **`.wav`, `.mp3`, `.m4a`, `.wma`, `.aac`, `.flac`, `.ogg`, `.opus`** (8 formats, up to 25 MB each). `.wav` / `.mp3` / `.m4a` work out of the box; `.ogg` / `.opus` playback on Windows depends on the installed system codecs. Pick files with the native **`Browse…`** dialog on Windows, **`choose file`** (`osascript`) on macOS, or **`zenity` / `kdialog`** on Linux.
- Spoken TTS summaries with a voice picker and adjustable speed **`ttsRate`** (**0.5×–2.0×**, default 1.0×): Windows SAPI, macOS **`say`** (optional voice and rate) or Linux **`spd-say` / `espeak-ng` / `espeak`**. When voice and custom sounds are both on, only voice plays.
- Optional: mute voice and custom sounds while system Do Not Disturb is active (off by default; fail-open when the system state cannot be read). Windows uses its Focus Assist / DND state, macOS probes Focus / DND (`~/Library/DoNotDisturb/DB/Assertions.json` with a `defaults` fallback), and Linux probes GNOME / dunst / KDE. Notifications themselves are unaffected; **approval notifications are exempt from this audio mute** and still play under DND, so a pending approval is not missed.

**Per-session and workspace mute + local history**

- Sessions grouped by workspace, searchable by workspace or session name; mute a single session 🔕 or a whole group, restore them just as easily (up to 200 muted sessions).
- Rename the current session and write the new name back to DSH (80-byte limit).
- Quiet hours in `HH:mm` (midnight-crossing ranges such as `22:00–07:00` work).
- **History v2** stores alert summaries only (at most 200 entries kept for 7 days, latest 20 shown): stable entry IDs, delivery **`result`** badges plus a **`dropped`** Webhook badge, refresh, per-entry delete, search/type/session/Webhook filters, and a sanitized JSON export that contains only whitelisted fields (never URLs, credentials or session bodies).

**Zero-admin, zero-network-by-default privacy and diagnostics**

- No administrator rights required, **zero network calls by default; outbound HTTPS requests happen only when you explicitly enable and configure a Webhook**, zero npm dependencies. When a DSH notification identity already exists, it is reused; if the plugin has to self-register, it writes only to `HKCU` (plus a Start Menu shortcut and an install marker). Set `DSH_NOTIFICATION_NO_AUTOREG=1` to turn identity auto-registration off.
- If the Windows global notification switch is off, it is turned on automatically once, only on a first install that has never delivered successfully and has not auto-fixed before; after that the settings page only offers a button.
- The only default `fetch` targets DSH's own local plugin routes (same origin). The single opt-in exception is the **away-from-desk metadata-only Webhook** — OFF by default: 12 templates (`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`, `Telegram`, `ServerChan`, `PushPlus`, `Gotify`), 3 triggers (`away`, `urgent`, `always`), single-source public-HTTPS + SSRF validation (`webhook-contract.js`, `redirect: 'error'`), bounded retries with backoff (including `Retry-After`), `dropped` observability (queue-full / cleared recorded in History and telemetry), optional safe custom headers (up to 8, forbidden/hop-by-hop names rejected) and an optional custom JSON template for the `generic` template, non-sensitive telemetry counters, masked URL input, and a **Test Webhook** button. It sends **only redacted structural metadata** — event type, session title, turn duration/tool counts, and timestamp — and **never sends AI reply text, chat content, approval command previews, or raw error messages**; common token/secret patterns are automatically masked as `***` before sending. All five sensitive/custom fields — **`webhookUrl`, `webhookEnabled`, `webhookSecret`, `webhookCustomHeaders`, `webhookCustomTemplate`** (URL, switch, signing secret, custom headers and custom JSON template) — are automatically stripped from **Config Backups/Exports/Imports and Diagnostic Reports**.
- Local state lives in the platform state folder (`%LOCALAPPDATA%\dsh-notification` on Windows, `~/Library/Application Support/dsh-notification` on macOS, `${XDG_CONFIG_HOME:-~/.config}/dsh-notification` on Linux) for settings and the install marker; History lives in the same folder on Windows, and under `$XDG_DATA_HOME/dsh-notification/` (`~/.local/share/dsh-notification/`) on macOS and Linux. Delivery scripts and logs stay under the temp directory. Windows registry writes are `HKCU` only; macOS and Linux use no registry.
- One-click health check in settings, a **guided `#3`/`#4` troubleshooting card** with a one-click **scrubbed diagnostic report copy** button (auto-strips Windows and POSIX user paths such as `/Users/<name>` and `/home/<name>`, `errorTail`, notification bodies, session ids and all Webhook credentials/headers/templates), plus the bundled `diagnose.ps1` for manual Windows evidence collection.

**Two entry points, one configuration** — Settings → Notifications in the sidebar, and the form embedded in the plugin details page. Changes save automatically.

**Workflow, audio and delivery upgrades**

- **Quick presets and collapsible advanced settings:** one-click **Standard**, **Always notify**, and **Approvals only** presets apply a coherent set of switches; advanced sections collapse to keep the page tidy.
- **Native audio picker and sound volume slider:** choose a custom audio file with the native `Browse…` picker on Windows, `choose file` (`osascript`) on macOS, or `zenity` / `kdialog` on Linux; set volume from **`0–100%`** with instant preview.
- **Unfocused tab-title markers, App Badge, and delivery failure status chip:** when the DSH page is not focused the tab title shows `🔔` / `✅` markers and the App Badge tracks pending counts; a delivery failure status chip warns when notifications may be blocked.
- **Richer completion notifications and coalescing:** completion notifications include turn duration and a top-3 tool digest; `tag` / `group` toast coalescing replaces stacked duplicates with updated toasts.
- **History upgrades:** total count, inline 1-click **Copy**, and friendly-title session filter chips.
- **Native macOS delivery:** `terminal-notifier` with `osascript` fallback, `afplay` audio with volume, `say` speech, `choose file` picker, fail-open Focus DND probing and automatic headless Web fallback.
- **Linux TTS & native picker:** `spd-say` / `espeak-ng` / `espeak` speech and `zenity` / `kdialog` audio picker, alongside Freedesktop D-Bus delivery and fail-open DND.
- **Explicit delivery channel:** set `DSH_NOTIFICATION_CHANNEL` to `auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web` (see the environment variables reference below).

**0.7.6 highlights**

- **DSH `0.4.1-alpha.2` native readiness:** adds Computer Use (CUA) quiet window support, configurable scheduled task notification mode, and a remote Web mirror toggle.
- **Webhook Pro multi-target management:** manage up to 4 independent metadata-only away Webhook targets directly in Settings with per-channel/workspace routing, enable/disable, test, edit, and remove controls, masked domain display, and zero plaintext credential leakage in backups or diagnostics.
- **Refined Light/Dark UI & scroll-wheel quiet-hours picker:** polished Ceramic & Obsidian Atelier styling across Light and Dark modes with reduced border noise, monochrome audio fader and SVG iconography, unified 4-column History KPI bar, dual-column scroll-wheel quiet-hours picker with an explicit Daily chip, inline unit-wrapped numeric inputs, and refreshed 6-language copy.
- **Instant-open & 0.0% idle CPU performance:** eliminated idle Electron renderer/GPU animations (zero `backdrop-filter` or `infinite` animations), added non-blocking cold `/status?fast=1`, lazy-loaded tabs/TTS voices/history, and a 0ms warm reopen hydration cache.

**0.7.5 highlights**

- **Multi-Webhook routing (up to 4 targets, 12 templates):** configure up to 4 independent metadata-only HTTPS targets (`webhookTargets`) across 12 templates (`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`, `Telegram`, `ServerChan`, `PushPlus`, `Gotify`) with per-target template, trigger, event-kind filter, quiet policy, rich card toggle, write-only HMAC-SHA256 signing secret, and custom headers — strictly redacted from backups and diagnostics, never sending raw chat or command text.
- **Burst digest coalescing (`digestWindowSec`):** optional `0` (off) or `5..60`s window that merges rapid completion/error/idle bursts into a single summary notification while enforcing a hard bypass so `approval` and `needs-input` alerts are never delayed.
- **Windows & Linux automatic toast cleanup (`autoDismissToasts`):** automatically clears stale desktop toasts when an approval is decided or when focus returns (Windows pure-ASCII `dismiss-toast.ps1`, Linux D-Bus `CloseNotification`; macOS continues to use native notifications + TTS + Webhook without in-toast approval actions or auto-dismiss).
- **Local 7-day insights, sanitized Markdown export & per-workspace priority rules:** local 7-day KPI strip (`GET /history/insights?days=7`, including median approval response time, zero external telemetry), filtered Markdown export (`GET /history/export?format=md`), per-workspace `muted` / `urgent-only` / `always-notify` rules (`workspaceRules`, strictly local-only), plus modular `src/client/**` bundling and 5-module `routes/*.js` architecture.
- **DSH 0.4.x native support & security hardening:** native `settings.section.icon` bell SVG in the DSH Settings sidebar (safe `0.3.x` fallback), owner-only route authorization (`403` for non-owner Remote/LiveShare peers), `uiSession:sessionStatus` presence badge, `ja`/`ru` built-in locale compatibility, CUA passive `user-questions/request` observer, `approval/policy: 'never'` guard, schedule background exclusion, write-only `webhookSecret` (`hasWebhookSecret`), DNS-checked Webhook SSRF protection, and expanded secret redaction across logs, `toast-text.js`, `health.js`, and `diagnose.ps1`.
- **Smart reminder & focus controls:** pending repeat nudge (`repeatPendingSec`, cap 3 repeats, auto-cancels on decision/reply/focus return, optional single metadata-only away Webhook escalation), weekday quiet schedule (`quietDays` with midnight-crossing anchoring) plus in-settings **Quick Snooze** (`15m/30m/1h/2h`) inside **Quiet & Rules**, persistent workspace-level mute (`mutedWorkspaces`, cap 50, offline workspace management, local-only), per-type test notification (`success`, read-only `approval` demo, `needs-input`, `error`, `idle`), live TTS voice & rate audition across Windows/macOS/Linux, and live non-sensitive Webhook telemetry strip (`Sent/Failed/Dropped/Retries`) in Settings.
- **Webhook v2 rich cards & payload controls:** metadata-only rich cards (`payloadFormat: 'card'` for Feishu / DingTalk / WeCom / Discord / Slack), per-event-kind filter (`webhookKinds`), independent quiet-hours policy (`webhookQuietPolicy`), preserve-stored custom header patching, live `generic` JSON template preview, per-retry HMAC signing, and deadlock-free cancellation.
- **Tri-platform reliability & UI polish:** macOS Apple Silicon Homebrew path resolution + `osascript` auto-fallback & Sonoma/Sequoia TCC handling; Linux `DBUS_SESSION_BUS_ADDRESS` injection, `WIN_TO_LINUX_SOUND` mapping, `xdg-open dsh://open`, desktop-ordered DND & `TTS_VOICE`; Windows `play-file.ps1` `#`/`%` URI fix, `-Volume 0` fast-exit, `preview-sound.ps1 -Volume`, Win11 Issue #5 regfix stop, instant focus `/navigate` poll; real React `SettingsErrorBoundary`, single-flight config write coordinator, filtered History v2 export, smooth numeric inputs, and full 6-language symmetry (306 host + 612 client keys via native `i18n-packs.js`).

**0.7.3 highlights**

- **Tri-platform native depth:** Windows delivery hardening (`preview-sound.ps1`, `play-file.ps1`, `notify-action-handler.ps1`, `system-dnd.js` real parent `StartTime` with clock-jump fail-open, `diagnose.ps1` host-vs-own AUMID parsing, `speak.ps1 -Rate`); macOS TCC-aware DND probing, `terminal-notifier -activate`, read-only frontmost probe, capability probing and `say -r`; Linux D-Bus capability probing, rich hints/icon/localized `openLabel`, unlimited daemon self-heal (`degraded` + `SIGKILL`), multi-DE DND chain, `qarma`, `previewLinuxSound` / `listLinuxVoices` / `ttsRate`, and **opt-in L8 D-Bus approval actions** (off by default, never calls `ctx.approval.decide/request`).
- **Extended Webhook v2 & unified `webhook-contract.js`:** single-source SSRF contract shared by settings, sender and tests; bounded retries (`maxRetries=2`, `300ms`/`900ms` backoff, `Retry-After` cap, `dispose()`); **`dropped`** observability for queue-full/cleared sends; non-signing secret decoupling; up to 8 safe custom request headers with a forbidden/hop-by-hop blacklist; a JSON-escaped custom template for `generic`; non-sensitive telemetry counters; and strict stripping of all 5 Webhook sensitive keys (`webhookUrl`, `webhookEnabled`, `webhookSecret`, `webhookCustomHeaders`, `webhookCustomTemplate`) from config backups/exports/imports and diagnostic reports.
- **History v2:** `SCHEMA_VERSION=2` with automatic v1 migration, stable unique `id`, delivery `result` and `dropped` status badges, single-item `remove`, filtered `list` and sanitized `exportEntries` (whitelisted fields only).
- **P0 privacy & health hardening:** `errorTail` and POSIX path (`/Users/<name>`, `/home/<name>`) scrubbing, cross-platform `health.js` degradation, guided `#3`/`#4` troubleshooting cards and a one-click **copy scrubbed diagnostic report** button.
- **Audio & UI polish:** `ttsRate` (**0.5×–2.0×**), 8 custom audio formats (including `.ogg`/`.opus`; on Windows `.ogg`/`.opus` playback depends on installed system codecs), OS-adaptive 4-tab settings with a platform capability strip, ARIA `tablist` + `:focus-visible` + `prefers-reduced-motion`, and full 6-language symmetry (288 host + 458 client keys).
- **Host modularization & CI:** `approval-flow.js`, `routes.js` and `delivery.js` extracted from `index.js` (24 HTTP routes uniformly guarded), 4 permanent anti-regression release gates, and a headless Ubuntu `dbus-run-session` D-Bus E2E CI job.
- **Honest macOS click-back wording:** built-in `osascript` does not support click-to-jump; optional `terminal-notifier` adds click-to-focus / `-activate`.

**0.7.2 highlights**

- **DingTalk / Feishu Webhook signing:** optional `webhookSecret` (up to 512 characters, control characters rejected) adds official HMAC-SHA256 signing for DingTalk and Feishu; the signing-secret field is shown only for those two templates, and the secret is never exported, logged or included in diagnostic reports (health diagnostics only append `, signed=yes`).
- **HTTP 200 application-level error detection:** Webhook responses that return HTTP 200 with a provider error code (Feishu, DingTalk, WeCom) are now detected as failures, and reading the response body is raced against the request timeout.
- **History Webhook delivery badges:** the **History & Backup** tab shows a per-entry Webhook delivery status badge (delivered / failed / timeout).
- **Refreshed showcase screenshots:** all five 16:9 showcase cards (`01-hero-overview` through `05-history-crossplatform`) were refreshed, removing the outdated "no remote phone push" wording and highlighting the 8-template signed Webhook and history badges.
- **Modular Host and isolated tarball verifier:** `gating-policy.js`, `toast-text.js` and `toast-script.js` were extracted from `index.js` with zero behavior change, and contributors can run `node tools/verify-tarball.mjs --build --clean` for a 7-point pre-publish tarball verification.

**0.7.1 highlights**

- **Four-tab settings layout:** **General & Alerts**, **Audio & Voice**, **Quiet & Rules**, and **History & Backup**, with polished light/dark surface elevation.
- **Minimum turn duration filter:** `minDurationSec` with quick pills `0s / 10s / 30s`, applied to completion notifications only.
- **Portable JSON Config Export & Import:** a JSON config backup that strips volatile snooze state and the secret `webhookUrl` / `webhookEnabled` fields.
- **Away-from-desk metadata-only Webhook (off by default):** 8 templates (`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`), 3 triggers (`away`, `urgent`, `always`), strict public-HTTPS + SSRF protection (`redirect: 'error'`), masked URL input, a **Test Webhook** button, and **never sends raw chat/model text**; `webhookUrl` / `webhookEnabled` are automatically stripped from Config Export & Diagnostic Reports.
- **macOS native system sounds:** 14 built-in sounds, `say -v` voices and instant preview.
- **Linux `ActionInvoked` monitor:** click a Freedesktop D-Bus notification to jump back to the exact session.
- **Optional DSH 0.4+ subagent error alerts:** opt-in error notifications for subagents, silent on normal subagent completions.
- **Improved Windows 11 `DisabledForApplication` diagnostics:** clearer WPN vs `HKCU` analysis with one-click Settings guidance.

### Quick start (30 seconds)

Requirements: **DSH Desktop 0.3 / 0.4** (`>=0.3.0-rc.1`; 0.2.x is not supported since 0.6.2). **Windows 10/11** gets native WinRT toasts; **macOS** uses native notifications via `osascript` / `terminal-notifier` (with `afplay`, `say`, `choose file` and Focus DND); **Linux** uses Freedesktop notifications (`gdbus` / `notify-send`) with PipeWire/PulseAudio, `spd-say` / `espeak-ng` and `zenity` / `kdialog`; **DSH Web**, headless and remote sessions fall back to the standard browser `Notification` API. No admin rights needed.

**Quick CLI Install:**

```powershell
dsh.cmd plugin add dsh-notification-focus@0.7.6
```

**Or install from the DSH UI:**

1. In DSH, open **Plugins → Add plugin** and enter:

```
dsh-notification-focus@0.7.6
```

> Pin the version. DSH bundles pnpm with a 24-hour minimum release age, so a bare package name can resolve to an older release right after an update. Check the version on the plugin page after installing.

2. **Fully quit DSH and start it again.**

3. Open **Settings → Notifications**, check the status line and click **Send test notification**:
   - Green means the identity is registered and the last send script reported no error (whether Windows actually displayed it cannot be confirmed).
   - Amber or red states the reason directly and offers the matching buttons: **Auto-fix**, **Turn on system notifications**, **Re-check**; the banner can open the Windows notification settings.
   - If you want to know whether Windows really shows it, sending a test notification is the most direct answer.

Settings and the install marker live in the platform state folder (`%LOCALAPPDATA%\dsh-notification` on Windows, `~/Library/Application Support/dsh-notification` on macOS, `${XDG_CONFIG_HOME:-~/.config}/dsh-notification` on Linux); History lives in the same folder on Windows and under `$XDG_DATA_HOME/dsh-notification/` (`~/.local/share/dsh-notification/`) on macOS and Linux. Both survive upgrades and reinstalls.

### Honest comparison

| Capability | `dsh-notification-focus` | Built-in DSH notifications | Web-only notification plugins |
|---|---|---|---|
| **Host-first delivery when the page is closed** | Yes on Windows (WinRT), macOS (`terminal-notifier` / `osascript`) and Linux (Freedesktop via Host); DSH Web and headless/remote sessions fall back to the browser Notification API and need an open DSH page | Yes — in-app cards are core to DSH | No — browser Notification API or a web page is usually required |
| **Focus & system DND awareness** | Yes — suppresses toasts while you watch the active session; optionally mutes voice/custom sounds under Windows Focus Assist, macOS Focus and Linux DND (approvals exempt); all DND probes are fail-open | In-app presence only; no native toast/DND audio gating | Rarely; depends on browser permission and OS Do Not Disturb |
| **Argument-bound approval actions** | Yes, opt-in — single-use 120-second token bound to the actual tool call and arguments; never calls `ctx.approval.decide/request` | In-app card is authoritative; no token replay surface in Windows notification records | No direct access to DSH's approval pipeline |
| **TTS + custom sounds + 6 UI languages** | Yes — 8 built-in Windows sounds + silent, **8 local audio formats** (`.wav`, `.mp3`, `.m4a`, `.wma`, `.aac`, `.flac`, `.ogg`, `.opus`; ≤ 25 MB; `.ogg`/`.opus` playback on Windows depends on installed system codecs), TTS via Windows SAPI / macOS `say` / Linux `spd-say` or `espeak-ng` with `ttsRate` 0.5×–2.0×, six languages | No built-in TTS/custom-audio/language pack for toasts | Varies; usually browser audio only |
| **Zero network calls by default** | Yes — outbound HTTPS requests happen only when you explicitly enable and configure the metadata-only away-from-desk Webhook (off by default; 12 templates, single-source public HTTPS + SSRF contract, bounded retries, never sends raw chat/model text); `HKCU`-only writes, no admin required | Yes (local desktop) | Often needs a relay/push service for delivery |
| **Honest trade-offs** | Windows 10/11 is the flagship WinRT implementation with click-to-jump; macOS uses native `terminal-notifier` / `osascript` with `afplay` / `say` (built-in `osascript` has no click-to-jump; `terminal-notifier` adds click-to-focus); Linux uses Freedesktop notifications with opt-in D-Bus approval actions; DSH Web and headless sessions fall back to the browser Notification API; DSH Desktop 0.3 / 0.4 (`>=0.3.0-rc.1`); optional opt-in away-from-desk metadata-only Webhook (off by default); Wayland focus-stealing depends on compositor policy | No native Windows toast styling or audio controls | Cross-platform in a browser, but weaker OS integration and privacy boundaries |

### DSH Desktop version compatibility

| DSH Desktop version | Status | Notes |
|---|---|---|
| `0.3.0-rc.1` – `0.3.0-rc.5` | ✅ Verified | Supported baseline; matches `engines.dsh >=0.3.0-rc.1` in the published manifest |
| `0.3.0` and `0.4.x` | ✅ Supported | **DSH Desktop 0.3 / 0.4** compatibility; compatible with the published `engines.dsh >=0.3.0-rc.1` range |
| `0.2.x` (including `0.2.2-rc.5`) | ❌ Unsupported | Dropped since `0.6.2`; versions `0.6.x` target DSH 0.3+ only |

### Settings at a glance

| Area | What you can change |
|---|---|
| Layout | Four tabs: **General & Alerts**, **Audio & Voice**, **Quiet & Rules**, **History & Backup** (polished light/dark surface elevation) |
| Quick presets | Standard / Always notify / Approvals only; collapsible advanced sections |
| Notification types | Master switch; separate toggles for task finished / approval needed / needs input / error; per-type sound (8 built-ins plus silent, 9 choices, or your own file) |
| Focus & click | Always notify even when focused; click notification to return to DSH (on by default; Windows WinRT click-to-jump; macOS built-in `osascript` has no click-to-jump, optional `terminal-notifier` adds click-to-focus / `-activate`) |
| Approval actions | Reject / Open in DSH buttons; Approve once (advanced, off by default); Linux L8 opt-in D-Bus approval actions (off by default, gated on daemon `actions` capability); approval wait 0–60 seconds |
| Idle reminder | On/off and wait time (1–86400 seconds) |
| Timing | Weekday quiet hours (`quietDays` + midnight-crossing); in-settings **Quick Snooze** (`15m/30m/1h/2h`); pending repeat nudge (`repeatPendingSec`, cap 3); minimum turn duration filter (`minDurationSec`, quick pills `0s / 10s / 30s`, completion-only) |
| Subagent error alerts | Optional DSH 0.4+ subagent error alerts (silent on normal subagent completions) |
| Away Webhook | OFF by default; metadata-only; 12 templates (`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`, `Telegram`, `ServerChan`, `PushPlus`, `Gotify`); 3 triggers (`away` / `urgent` / `always`); single-source public HTTPS + DNS-checked SSRF contract (`redirect: 'error'`); bounded retry/backoff with `dropped` observability; optional safe custom headers (up to 8) and custom JSON template for `generic` with live preview; live non-sensitive telemetry strip (`Sent/Failed/Dropped/Retries`) in Settings; write-only signing secret (`hasWebhookSecret`); masked URL input; **Test Webhook**; plain-text or rich-card payloads (rich cards apply to Feishu / DingTalk / WeCom / Discord / Slack and stay metadata-only); per-event-kind filter (`success` / `approval` / `needs-input` / `error` / `idle`); independent quiet-hours policy (`follow-local` / `allow-urgent` / `allow-all` / `block-all`); sends only redacted structural metadata (event type, session title, duration/tool digest, timestamp) — never AI reply text, chat content, approval command previews, or raw error messages; common token/secret patterns masked as `***`; URL, signing secret, custom headers, and custom template excluded from Config Export and diagnostic reports |
| Config & backup | Portable JSON Config Export & Import (strips volatile snooze state, `mutedWorkspaces`, and all 5 Webhook sensitive/custom fields: `webhookUrl`, `webhookEnabled`, `webhookSecret`, `webhookCustomHeaders`, `webhookCustomTemplate`) |
| Voice & sounds | TTS on/off, voice selection (`speak.ps1` / `say` / `spd-say` / `espeak-ng`), speech rate `ttsRate` **0.5×–2.0×**, and live TTS voice & rate audition; custom audio picker (`Browse…` / `choose file` / `zenity` / `kdialog`) with 8 formats; volume slider `0–100%` with instant preview; mute voice/custom sounds under system DND |
| macOS sounds | 14 native macOS system sounds, `say -v` voices and instant preview |
| Delivery & feedback | Delivery channel (`DSH_NOTIFICATION_CHANNEL`, incl. `macos-native`); unfocused tab-title markers; App Badge; delivery failure status chip |
| History | Record notifications on/off; History v2 with stable IDs; total count; 1-click Copy; filter by type/session/Webhook result; `result` and `dropped` badges; refresh; per-entry delete; filtered sanitized export; search; clear |
| Diagnostics | Per-type test notification (`success`, read-only `approval` demo, `needs-input`, `error`, `idle`); one-click health check; guided `#3`/`#4` troubleshooting card with **copy scrubbed diagnostic report** (auto-strips personal paths, `errorTail`, `mutedWorkspaces`, and all Webhook credentials/headers/templates) |
| Sessions | Mute list grouped by workspace, search, per-session/group mute, persistent workspace-level mute (`mutedWorkspaces`, cap 50, offline management, local-only), rename current session |
| Language | Auto (follow DSH) or one of the six languages |

### Privacy and diagnostics

- Toast text, session names and command previews go through the OS notification center (Windows, macOS Notification Center or the Linux Freedesktop daemon) and are kept there according to system settings. The plugin's own history stores summaries only (200 entries / 7 days) and can be cleared at any time.
- The Approve once token lives with the notification in Windows' notification records; a process with equal rights under the same account could read and replay it within 120 seconds. That is why it is off by default, and why important approvals are still best confirmed in the DSH card.
- Reusing the DSH identity means notifications are sent as **DeepSeek Harness**, sharing its system limit and its "clear all" with DSH's own notifications. The plugin never borrows another app's identity.
- Diagnostic export and the guided troubleshooting card's one-click **copy scrubbed diagnostic report** contain notification status, probe results and recent errors only — no notification bodies, no session ids, no network requests; Windows and POSIX user paths (`/Users/<name>`, `/home/<name>`) and `errorTail` are scrubbed, and all 5 Webhook sensitive/custom fields (`webhookUrl`, `webhookEnabled`, `webhookSecret`, `webhookCustomHeaders`, `webhookCustomTemplate`) are automatically stripped from diagnostics and Config Backups/Exports/Imports (the report only shows non-sensitive flags such as `signed=yes`, `customHeaders=N`, `customTemplate=yes`).
- **Zero network calls by default; outbound HTTPS requests happen only when you explicitly enable and configure a Webhook.** If you enable the optional away-from-desk Webhook (12 templates: `Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`, `Telegram`, `ServerChan`, `PushPlus`, `Gotify`; 3 triggers: `away`, `urgent`, `always`; single-source public HTTPS + SSRF contract with `redirect: 'error'`; bounded retries/backoff; plain-text or rich-card payloads that stay metadata-only; per-event-kind filtering; independent quiet-hours policy), it sends **only redacted structural metadata** — event type, session title, turn duration/tool counts, and timestamp — and **never sends AI reply text, chat content, approval command previews, or raw error messages**, masking common token/secret patterns as `***` before sending; Webhook URLs, signing secrets, custom headers, and custom JSON templates are excluded from Config Export and diagnostic bundles.

### Known platform limitations & FAQ

- **Windows foreground lock.** Windows 10/11 sometimes refuses to let a background app take the foreground when DSH is covered by another window. Clicking a toast may only flash the taskbar icon; minimizing DSH first usually lets the click restore it.
- **`DisabledForUser` identity inheritance.** `DisabledForUser` is Windows' global notification switch for your user account and is inherited by every notification identity. Registering a separate identity does not bypass it, and the plugin will not silently override your choice; use **Turn on system notifications** on the settings page if you want it enabled.
- **Enterprise Windows Script Host (WSH) policy.** Toast button clicks normally run a hidden VBScript launcher via `wscript.exe` (no console flash). If group policy disables WSH, the install script falls back to a hidden `powershell.exe` call automatically (`-FallbackPowerShell` forces it). If enterprise policy blocks PowerShell too, toast buttons cannot work — contact your administrator.
- **Linux / Wayland.** Native Freedesktop notifications require a notification daemon (GNOME, dunst, KDE, etc.); local audio uses `pw-play` / `paplay` / `ffplay` / `aplay` when available, TTS uses `spd-say` / `espeak-ng` / `espeak`, the audio picker uses `zenity` / `kdialog` (display required) and DND is probed fail-open across GNOME / dunst / KDE. Opt-in L8 D-Bus approval actions are off by default and only attach when the daemon advertises the `actions` capability. **Wayland window focus-stealing depends on desktop compositor policies** — the plugin cannot override compositor focus rules. Headless or remote sessions automatically fall back to Web Browser notifications.
- **macOS native delivery.** Uses system `terminal-notifier` when installed, otherwise built-in `osascript`; `afplay` for local audio with volume, `say` for TTS, `osascript` (`choose file`) for the audio picker and a fail-open Focus DND probe (`~/Library/DoNotDisturb/DB/Assertions.json` with a `defaults` fallback). **Built-in `osascript` notifications do not support click-to-jump; optional `terminal-notifier` adds click-to-focus (`-activate`).** If no backend is available, in headless SSH sessions without a GUI, or when automation access is denied, delivery falls back automatically to Web notifications. No unsigned helper binaries are shipped.
- **DSH Web / headless fallback.** Uses the standard browser `Notification` API plus Web Audio chime; no unsigned native helper binary is shipped or required. Browser notification permission must be granted; unfocused tab-title markers (`🔔` / `✅`) and the App Badge appear only while the DSH page is open.
- **Compatibility.** DSH Desktop 0.3 / 0.4 (`>=0.3.0-rc.1`) compatible; `0.2.x` is unsupported since `0.6.2`. See the compatibility matrix above.

**I installed it but no toast appears.**
Open the notification center first (Win 11 `Win+N`, Win 10 `Win+A`) and look for the entry. Present but no banner = Windows suppressed banners; use **Auto-fix** next to the status. Not there at all = read the reason on the status line, make sure you fully restarted DSH, check whether you are actively viewing that session (focus suppression by default), and check whether security software is blocking `powershell.exe`. For Windows 11 `DisabledForApplication` / WPN cases (`#3`), the guided troubleshooting card in Settings explains the next step and can copy a scrubbed diagnostic report in one click.

**Clicking the toast body or buttons does nothing.**
On Windows, clicking depends on the `dshnotify://` protocol and the **Click notification to return to DSH** switch; on macOS built-in `osascript` has no click-to-jump (install optional `terminal-notifier` for click-to-focus / `-activate`):
1. Make sure that switch is on (it is on by default; you can turn it off at any time).
2. **Windows foreground-window restriction:** when DSH is covered by another window, Windows 10/11 sometimes refuses to let a background app steal the foreground. The taskbar icon flashes but the window does not come forward; minimizing DSH first usually lets the click restore it.
3. If you suspect the protocol is broken, use **Auto-fix** on the settings page, or use the guided troubleshooting card (`#4`) / export diagnostics to inspect the latest click state and VBScript status.

**I clicked "Approve once" and nothing was approved.**
The token is valid for 120 seconds and can be used once. After it expires the button only brings DSH forward. That is by design.

**Buttons do nothing, or VBScript / Windows Script Host is disabled.**
Buttons normally run a hidden VBScript launcher through `wscript.exe` (no console flash). If group policy disables Windows Script Host, the install script automatically falls back to a hidden `powershell.exe` call (you can force it with `-FallbackPowerShell`); behavior is unchanged. If enterprise policy blocks PowerShell too, buttons cannot work — contact your administrator.

**Does it need admin rights? What does the permission scan mean?**
No admin rights. The scan DSH shows lists what the plugin can touch: files (platform state folders such as `%LOCALAPPDATA%\dsh-notification` on Windows and `$XDG_DATA_HOME/dsh-notification/` or `~/.local/share/dsh-notification/` for macOS/Linux history, plus `%TEMP%` scripts/logs), environment variables (paths such as `LOCALAPPDATA` / `TEMP` / `PATH` / `HOME` / `XDG_*`, never collected or uploaded), network (zero network calls by default; outbound HTTPS requests happen only when you explicitly enable and configure a Webhook, while `fetch` otherwise only talks to DSH's own local routes), commands (fixed bundled PowerShell scripts on Windows / fixed system helpers on macOS and Linux, never arbitrary shell input; registry writes are `HKCU` only).

**How do I collect evidence for a bug report?**
Use the guided `#3`/`#4` troubleshooting card or **Export diagnostics** in Settings: the one-click **copy scrubbed diagnostic report** copies conclusions, probe results and the last delivery error to the clipboard with personal paths, `errorTail` and all Webhook credentials/headers/templates removed. On Windows you can also run the bundled `diagnose.ps1` (add `-NoToast` to avoid sending a real notification) with `powershell.exe` (5.1), not `pwsh`.

### Environment variables reference

All `DSH_NOTIFICATION_*` variables read by the plugin. User-facing variables are read as initial values at startup; most can also be changed in Settings and are then persisted to disk. Test/diagnostic and internal variables are not everyday settings.

**User-facing configuration (16)**

| Variable | Default | Purpose |
|---|---|---|
| `DSH_NOTIFICATION_ENABLED` | `1` (on) | Master switch; `0` disables notifications. |
| `DSH_NOTIFICATION_CHANNEL` | `auto` | Delivery channel: `auto` (platform default), `winrt`, `linux-freedesktop`, `macos-native`, or `web`. |
| `DSH_NOTIFICATION_TYPES` | empty (all four) | Comma-separated initial type allowlist (`success`, `approval`, `needs-input`, `error`). |
| `DSH_NOTIFICATION_ALWAYS_NOTIFY` | `0` (off) | `1` notifies even while you are watching the active session. |
| `DSH_NOTIFICATION_CLICK` | `1` (on) | Click the toast body to jump to DSH; `0` disables click-to-focus. |
| `DSH_NOTIFICATION_APPROVAL_BUTTONS` | `0` (off) | `1` enables Reject / Open in DSH buttons on approval toasts. |
| `DSH_NOTIFICATION_APPROVE` | `0` (off) | `1` enables the advanced Approve once button (single-use, ≤ 120 s, argument-bound; never calls `ctx.approval.decide/request`). |
| `DSH_NOTIFICATION_APPROVAL_GRACE_MS` | `6000` | Extra on-screen time in ms (`0`–`60000`) for approval toasts; `0` turns it off (in-app card unaffected). |
| `DSH_NOTIFICATION_IDLE` | `0` (off) | `1` enables the idle reminder. |
| `DSH_NOTIFICATION_IDLE_MS` | `60000` | Idle threshold in ms (`1000`–`86400000`). |
| `DSH_NOTIFICATION_QUIET` | empty (off) | Quiet hours as `HH:MM-HH:MM`, e.g. `22:00-07:00`. |
| `DSH_NOTIFICATION_SOUNDS` | Windows defaults | Initial per-type sound map, e.g. `success=Notification.IM,error=None`. |
| `DSH_NOTIFICATION_TTS` | `0` (off) | `1` enables spoken TTS summaries. |
| `DSH_NOTIFICATION_TTS_VOICE` | empty (system voice) | Initial TTS voice name. |
| `DSH_NOTIFICATION_MUTED` | empty | Comma-separated session IDs muted initially (up to 200). |
| `DSH_NOTIFICATION_NO_AUTOREG` | `0` | `1` disables automatic notification identity self-registration. |

**Test, diagnostic & internal variables (8 — not everyday settings)**

| Variable | Default | Purpose |
|---|---|---|
| `DSH_NOTIFICATION_IDENTITY` | `auto` | Advanced identity override: `auto`, `own` or `host`, for identity-inheritance troubleshooting. |
| `DSH_NOTIFICATION_NO_TOAST` | `0` | `1` suppresses toast delivery, identity writes and production logs (test/CI mode). |
| `DSH_NOTIFICATION_DIAG` | `0` | `1` enables diagnostic logging. |
| `DSH_NOTIFICATION_IDLE_DIAG` | `0` | `1` writes a separate idle-wiring diagnostic log. |
| `DSH_NOTIFICATION_STATE_DIR` | Platform state folder | Overrides the settings/history/first-run directory (`%LOCALAPPDATA%\dsh-notification` on Windows; settings/install marker use `~/Library/Application Support/dsh-notification` on macOS and `${XDG_CONFIG_HOME:-~/.config}/dsh-notification` on Linux, while History uses `$XDG_DATA_HOME/dsh-notification/` or `~/.local/share/dsh-notification/`). |
| `DSH_NOTIFICATION_AUDIO_FILE` | unset | Internal: custom audio path passed to the bundled `play-file.ps1` child process. |
| `DSH_NOTIFICATION_TTS_TEXT` | unset | Internal: escaped speech text passed to the bundled `speak.ps1` child process. |
| `DSH_NOTIFICATION_PAUSE_BUTTONS` | `0` (off) | Internal/test gate for retired toast pause buttons; not enabled in normal use. |

### Uninstall

**Run the scripts first, then remove the plugin from DSH** (the directory is gone after removal):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<install dir>\uninstall-aumid.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<install dir>\uninstall-notify-protocol.ps1"
```

Then use **Disable and remove** on the plugin management page and fully restart DSH. Settings and the install marker stay in the platform state folder (Windows `%LOCALAPPDATA%\dsh-notification\`); History stays in the same folder on Windows and under `$XDG_DATA_HOME/dsh-notification/` (default `~/.local/share/dsh-notification/`) on macOS and Linux. Delete those folders manually for a complete cleanup. If the plugin is already removed and the directory is lost, download `dsh-notification-focus.tgz` from the Release and use the scripts inside it.

### License and third-party notices

MIT (see the bundled `LICENSE`). Third-party licenses are in `THIRD_PARTY_NOTICES.md`. The icon is a cropped and modified whale derived from DSH; the upstream MIT license covers code copyright only and grants no trademark or brand rights. If you redistribute or use it commercially, evaluate that yourself and replace the `assets/` icons.

---

## 简体中文

**面向 DSH Desktop 与 DSH Web 双端通用的专注感知通知——正看着会话时安静不打扰，切走窗口立刻提醒，不再错过任何审批、提问或任务完成。**
- **桌面与 Web 全覆盖：** Windows 原生 WinRT Toast、macOS（`terminal-notifier` / `osascript`）与 Linux Freedesktop D-Bus 原生通知，以及 DSH Web 浏览器通知与可开关的 **`🔔 / ✅ (N)` 标签页标题与 App 角标**。
- **为真实工作流打造：** 实时多语 TTS 语音播报（`0.5×–2.0×`）、专注感知与按星期静音时段、**12 模板仅元数据离席 Webhook**（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`Server酱`、`PushPlus`、`Gotify`），以及 **Windows / Linux 可选通知内审批**（macOS 提供原生通知 + TTS + Webhook）。

### 截图

![DSH Notification Focus 总览：Windows、macOS、Linux 与 Web 原生通知](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/01-hero-overview-zh.png)

| 六语切换 · 深色与浅色主题 | 快速预设与音频工作台 |
|:---:|:---:|
| ![六语界面语言切换器，以及深色与浅色 DSH 设置视图](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/02-multilingual-themes.png) | ![快速预设、分类音效试听、音量滑块、自定义音频选择与语音播报](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/03-smart-presets-audio.png) |
| **专注感知与智能静默** | **本地历史与跨平台引擎** |
| ![专注抑制、免打扰与静音时段、工作区静音与可选通知内审批流程](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/04-approval-focus-dnd.png) | ![带筛选标签的本地通知历史与四平台投递矩阵](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/05-history-crossplatform.png) |

*展示图卡片用于说明插件真实能力（并非系统原始截图）。*

> **每个桌面平台都有原生投递，并保留通用回退：** Windows 10/11 使用原生 WinRT toast；macOS 使用 `terminal-notifier` / `osascript` 回退（配合 `afplay`、`say`、`choose file` 与专注模式免打扰探测）；Linux 使用原生 Freedesktop D-Bus 通知（PipeWire/PulseAudio、`spd-say` / `espeak-ng`、`zenity` / `kdialog`、GNOME / dunst / KDE 免打扰）；DSH Web、无桌面或远程会话自动回退为标准浏览器 `Notification` API。兼容 **DSH Desktop 0.3 / 0.4**（`engines.dsh >=0.3.0-rc.1`）；无需管理员权限，支持可选的离席元数据 Webhook；**默认零对外网络请求 —— 只有在你显式启用并配置 Webhook 时才会发出公网 HTTPS 请求**（默认关闭）。

### 平台支持矩阵

| 平台 | 投递方式 | 主要能力 | 验证说明 |
|---|---|---|---|
| **Windows 10/11（DSH Desktop）** | 原生 **WinRT Toast** 通知（Host） | 四类提醒 + 空闲提醒；通知内 **拒绝 / 去 DSH 确认** 与可选、绑定参数的 **批准一次**；语音播报（`speak.ps1`，语速 `ttsRate` 0.5×–2.0×）；本地音频（原生 `Browse…` 选择，8 种格式；其中 `.ogg`/`.opus` 播放取决于系统已装编解码器，`.wav`/`.mp3`/`.m4a` 开箱即用）与 0–100% 音量滑块；Windows 免打扰门控；AUMID 身份与点击回跳 | **旗舰平台 —— 已完成全量真机验证** |
| **macOS（DSH Desktop）** | 通过 **`terminal-notifier`**（可选，优先）或内置 **`osascript`** 回退发送原生通知（Host） | 四类提醒 + 空闲提醒；内置 `osascript` **不支持点击回跳**，可选安装 `terminal-notifier` 才提供点击聚焦（`-activate`）；**`afplay`** 本地音频与音量（8 种格式）；**`say`** 语音播报与 `ttsRate`；原生 **`choose file`** 音频选择器；专注/免打扰探测（`Assertions.json` + `defaults` 回退，fail-open）；无桌面或无可用后端时自动回退为 **Web 通知** | 由 macOS GitHub Actions CI 任务覆盖；实机冒烟测试在非 macOS 上自动跳过 |
| **Linux（DSH Desktop / Server）** | 通过 `gdbus`（`org.freedesktop.Notifications`）或 `notify-send` 发送原生 **Freedesktop** 通知（Host） | 四类提醒 + 空闲提醒；紧急程度分级、`replaces_id` 合并；可选开启的 **L8 D-Bus 审批动作**（默认关闭，需通知守护进程具备 `actions` 能力）；PipeWire / PulseAudio 本地音频（`pw-play` / `paplay` / `ffplay` / `aplay`）；**`spd-say` / `espeak-ng` / `espeak`** 语音播报与 `ttsRate`；原生 **`zenity` / `kdialog`** 音频选择器（8 种格式）；fail-open 免打扰探测（GNOME / dunst / KDE）；无桌面/远程环境自动回退为 Web 通知 | 由跨平台 CI（`ubuntu-latest`，安装 `dbus` / `libnotify-bin` / `libglib2.0-bin`）与真实 Ubuntu VPS E2E 覆盖。**Wayland 下的窗口焦点抢占取决于桌面合成器策略** |
| **DSH Web / 任意系统回退** | 标准浏览器 **`Notification` API** + Web Audio 提示音 | 无可用原生后端（无桌面、远程、不支持的系统）时自动回退；失焦标签页标题标记（`🔔` / `✅`）、App Badge、Web Audio 提示音；无需任何未签名的原生辅助程序 | 由三平台 GitHub Actions CI（`windows-latest`、`macos-latest`、`ubuntu-latest`）守护 |

### 功能

**焦点感知的原生通知**

- 四类提醒：**任务完成**、**需要批准**、**等你回答**、**执行出错**；另有可选的**空闲提醒**（一轮结束后你迟迟没回来时提醒一次）。
- 你正看着相关会话时不打扰；切走窗口或无法判断焦点时照常提醒。设置里可开“在场也提醒”。
- 三行结构化文案：状态标题、会话名，以及任务完成时**一小段经过清洗的回复摘要**（最多 140 个 Unicode 码点，剔除表情符号、Markdown 强调符与非法 XML 字符）。它既不是完整原始对话，也不承诺在这段短摘要之外做敏感信息脱敏；请不要把凭据写进可能被摘要的文本里。

**跨平台原生投递，同一套配置**

- **Windows：** 原生 WinRT toast，带 AUMID 身份、通知内按钮与点击回跳。
- **macOS：** 通过可选 `terminal-notifier` 或内置 `osascript` 回退原生投递，配合 `afplay` 音频、`say` 语音、`osascript` `choose file` 音频选择器与 fail-open 专注模式免打扰探测。内置 `osascript` **不支持点击回跳**；可选安装 `terminal-notifier` 才提供点击聚焦（`-activate`）。
- **Linux：** 通过 `gdbus` / `notify-send` 发送原生 Freedesktop D-Bus 通知，配合 PipeWire / PulseAudio 播放、`spd-say` / `espeak-ng` / `espeak` 语音、`zenity` / `kdialog` 音频选择器与 fail-open GNOME / dunst / KDE 免打扰探测。可选开启的 **L8 D-Bus 审批动作**（默认关闭）仅在通知守护进程声明 `actions` 能力时启用。
- **任意系统 / DSH Web 回退：** 浏览器 `Notification` API + Web Audio 提示音、失焦标签页标题标记（`🔔` / `✅`）与 App Badge；无桌面或无可用原生后端时自动启用。可用 `DSH_NOTIFICATION_CHANNEL`（`auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web`）手动指定。

**内置六语界面与通知语言**

- English、简体中文、繁體中文、日本語、한국어、Русский。
- 默认跟随 DSH 的语言，也可以在设置里手动选择。设置页与通知文案使用同一种语言。

**点击回跳与可选的通知内审批操作**

- 点通知正文回到 DSH 的具体会话仅在 **Windows WinRT** 上提供；macOS 内置 `osascript` 后端**没有点击回跳**，可选 `terminal-notifier` 增加点击聚焦（`-activate`）。**`clickEnabled` 默认开启**，随时可关。
- 审批通知可显示 **拒绝 / 去 DSH 确认** 按钮（`approvalButtons` 默认关闭，需手动开启）；在 Linux 上它们是可选开启的 L8 D-Bus 审批动作，默认关闭且以守护进程 `actions` 能力为前提。
- **批准一次**是高级选项，**`approveEnabled` 默认关闭**。只在确实能看到命令预览时出现，令牌最多 120 秒、只能用一次，并绑定真实的工具调用及其参数；**绝不调用 `ctx.approval.decide` 或 `ctx.approval.request`**，DSH 应用内审批卡片仍是权威流程。拒绝按钮的令牌同样一次性，有效期 30 分钟。

**音效、语音播报与系统免打扰联动**

- 每个提醒类型可选 8 种 Windows 内置提示音加静音（共 9 项），选中即试听；macOS 与 Linux 同样支持 **8 种本地音频格式**。
- 每种类型都可以指定本地音频文件：**`.wav`、`.mp3`、`.m4a`、`.wma`、`.aac`、`.flac`、`.ogg`、`.opus`**（共 8 种格式，单个不超过 25 MB）。`.wav` / `.mp3` / `.m4a` 开箱即用；Windows 上 `.ogg` / `.opus` 播放取决于系统已装编解码器。Windows 用原生 **`Browse…`** 选择，macOS 用 **`choose file`**（`osascript`），Linux 用 **`zenity` / `kdialog`**。
- 语音播报摘要，可选朗读语音与语速 **`ttsRate`**（**0.5×–2.0×**，默认 1.0×）：Windows SAPI、macOS **`say`**（可选语音与语速）或 Linux **`spd-say` / `espeak-ng` / `espeak`**。语音与自定义音效同时开启时只播语音。
- 可选：系统免打扰开启时静音语音和自定义音效（默认关闭；读取系统状态失败时 fail-open 照常播放）。Windows 读取专注助手/免打扰状态，macOS 探测 Focus / DND（`~/Library/DoNotDisturb/DB/Assertions.json`，以 `defaults` 回退），Linux 探测 GNOME / dunst / KDE。通知本身不受影响；**审批通知不受该静音限制**，免打扰下仍会正常播音，避免错过待批事项。

**按会话/工作区静音 + 本地历史**

- 会话按工作区分组，可按工作区或会话名搜索；单个会话 🔕 或整组静音，恢复同样简单（最多 200 个静音会话）。
- 可重命名当前会话，并写回 DSH（80 字节上限）。
- 静音时段用 `HH:mm`（支持跨午夜，如 `22:00–07:00`）。
- **History v2** 本地历史只存提醒摘要（最多 200 条 / 7 天，列表显示最近 20 条）：稳定条目 ID、投递结果 **`result`** 徽章与 Webhook **`dropped`** 徽章、刷新、单条删除、按类型/会话/Webhook 结果筛选与搜索，以及仅含白名单字段的脱敏 JSON 导出（绝不含 URL、凭据或会话正文）。

**无需管理员、默认零外部联网的隐私与诊断**

- 不需要管理员权限，**默认零对外网络请求；只有在你显式启用并配置 Webhook 时才会发出公网 HTTPS 请求**，零 npm 运行时依赖。机器上已有 DSH 通知身份时直接复用；需要本插件自行注册时只写 `HKCU`（外加开始菜单快捷方式与安装标记）。可用环境变量 `DSH_NOTIFICATION_NO_AUTOREG=1` 关闭身份自动注册。
- 若 Windows 全局通知总开关是关的，只会在“从未成功投递过、且本次安装尚未自动开过”的首次安装时自动打开一次；之后设置页只提供按钮。
- 默认唯一的 `fetch` 指向 DSH 自己的本地插件路由（同源）。唯一的显式可选例外是**离席元数据 Webhook**（默认关闭）：支持 12 种模板（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`Server酱`、`PushPlus`、`Gotify`）、3 种触发条件（`away`、`urgent`、`always`）、单源公网 HTTPS + SSRF 校验（`webhook-contract.js`、`redirect: 'error'`）、有界重试与退避（含 `Retry-After`）、`dropped` 可观测性（队列满/被清理会记录到历史与遥测）、可选安全自定义请求头（最多 8 个，拒绝禁用/逐跳头）与仅用于 `generic` 模板的自定义 JSON 模板、非敏感遥测计数器、URL 输入掩码显示与**测试 Webhook** 按钮。它**只发送脱敏后的结构元数据**——事件类型、会话标题、回合耗时/工具计数与时间戳——且**绝不发送 AI 回复正文、聊天内容、审批命令预览或原始报错信息**；常见令牌/密钥模式会在发送前自动掩码为 `***`。全部 5 个敏感/自定义字段 —— **`webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate`**（地址、开关、加签密钥、自定义请求头与自定义 JSON 模板）—— 都会在**配置备份/导出/导入与诊断报告**中自动剥离。
- 设置与安装标记存放在平台状态目录（Windows `%LOCALAPPDATA%\dsh-notification`、macOS `~/Library/Application Support/dsh-notification`、Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`）；历史在 Windows 同目录，在 macOS/Linux 位于 `$XDG_DATA_HOME/dsh-notification/`（默认 `~/.local/share/dsh-notification/`）。投递脚本与日志只落在临时目录。Windows 注册表只写 `HKCU`；macOS 与 Linux 不写注册表。
- 设置页一键健康检查，以及面向 `#3`/`#4` 的**引导式排查卡片**和一键**复制脱敏诊断报告**按钮（自动移除 Windows/POSIX 个人路径如 `/Users/<name>`、`/home/<name>`、`errorTail`、通知正文、会话 id 与全部 Webhook 凭据/请求头/模板）；随包附带 `diagnose.ps1` 可手动取证。

**两处入口，同一套配置** —— 侧栏 设置 →「通知提醒」，以及插件详情页内嵌的表单。改完自动保存。

**工作流、音频与投递升级**

- **快速预设与可折叠高级设置：** 一键应用 **标准**、**始终通知**、**仅审批** 预设，成套切换相关开关；高级设置分区可折叠，页面更清爽。
- **原生音频选择器与音量滑块：** Windows 用原生 `Browse…`，macOS 用 `choose file`（`osascript`），Linux 用 `zenity` / `kdialog` 挑选自定义音频文件；音量 **`0–100%`** 滑块配合即时试听。
- **失焦标签页标题标记、App Badge 与投递失败状态条：** DSH 页面失焦时标签页标题显示 `🔔` / `✅` 标记，App Badge 跟踪待处理数量；当通知可能被拦截时显示投递失败状态条。
- **更丰富的完成通知与合并：** 完成通知附带本轮耗时与 Top-3 工具摘要；通过 `tag` / `group` 合并同类 toast，避免重复堆叠。
- **历史记录升级：** 显示总数、行内一键 **复制**、按友好会话标题筛选的会话筛选标签。
- **macOS 原生投递：** `terminal-notifier` 优先、`osascript` 回退，`afplay` 音频与音量、`say` 语音、`choose file` 选择器、fail-open 专注模式免打扰探测，无桌面时自动回退为 Web 通知。
- **Linux 语音与原生选择器：** `spd-say` / `espeak-ng` / `espeak` 语音播报与 `zenity` / `kdialog` 音频选择器，配合 Freedesktop D-Bus 通知与 fail-open 免打扰探测。
- **显式投递通道：** 可通过 `DSH_NOTIFICATION_CHANNEL` 指定 `auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web`（见下方环境变量参考）。

**0.7.6 亮点**

- **DSH `0.4.1-alpha.2` 原生适配：** 新增 Computer Use（CUA）静默窗口、可配置的定时任务通知模式与远程 Web 镜像通知开关。
- **Webhook Pro 多目标管理：** 在设置页直接管理最多 4 个独立离席元数据 Webhook 目标，支持按通道/工作区路由、启停、测试、编辑与移除，域名掩码展示，配置导出与诊断报告零明文泄露。
- **浅深双主题界面精修与滚轮静默时段选择器：** 精修浅色/深色双主题视觉层次，降低边框噪点，升级单色音频推子与 SVG 图标、统一 4 列历史 KPI 条、带「每日」快捷芯片的双列滚轮静默时段选择器、内联单位数值输入框与 6 语自然文案。
- **瞬开与 0.0% 闲置 CPU 性能：** 移除 Electron 渲染器/GPU 空闲动画（零 `backdrop-filter` 与 `infinite` 动画），引入非阻塞冷启动 `/status?fast=1`、按需懒加载分页/TTS 语音列表/历史记录，以及 0ms 温重开水合缓存。

**0.7.5 亮点**

- **多路元数据 Webhook（最多 4 目标、12 模板）：** 支持同时配置最多 4 个独立 HTTPS Webhook 目标（`webhookTargets`），覆盖 12 种模板（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`Server酱`、`PushPlus`、`Gotify`），各自拥有模板、触发时机、事件类型筛选、静音策略、富卡片开关、只写 HMAC-SHA256 加签密钥与自定义请求头；配置备份与诊断严格剥离凭据，绝不发送原始对话或命令文本。
- **突发通知聚合（`digestWindowSec`）：** 可选 `0`（关闭）或 `5..60` 秒窗口，将短时间密集的完成/出错/空闲事件合并为单条摘要，同时对审批（`approval`）与等待回答（`needs-input`）强制直通绝不延迟。
- **Windows / Linux 自动清理旧通知（`autoDismissToasts`）：** 审批已处理或回到会话焦点时自动清除过期桌面通知（Windows 经纯 ASCII `dismiss-toast.ps1`，Linux 经 D-Bus `CloseNotification`；macOS 提供原生通知 + TTS + Webhook，不提供通知内审批按钮或自动清理）。
- **本地 7 天洞察、脱敏 Markdown 导出与工作区优先级规则：** 本地 7 天 KPI 统计条（`GET /history/insights?days=7`，含审批中位响应耗时，零外部遥测）、筛选后 Markdown 导出（`GET /history/export?format=md`）、按工作区设置 `muted` / `urgent-only` / `always-notify` 规则（`workspaceRules`，仅存本地），以及模块化 `src/client/**` 构建与 5 模块 `routes/*.js` 架构。
- **DSH 0.4.x 原生支持与安全加固：** 侧边栏原生 `settings.section.icon` 铃铛图标（`0.3.x` 安全回退）、仅限拥有者的路由鉴权（非 owner 远程/LiveShare 访问返回 `403`）、`uiSession:sessionStatus` 在席状态徽章、`ja`/`ru` 内置语言兼容、CUA 被动 `user-questions/request` 观察、`approval/policy: 'never'` 守卫、定时任务后台排除、只写 `webhookSecret`（`hasWebhookSecret`）、带 DNS 校验的 Webhook SSRF 防护，以及跨日志、`toast-text.js`、`health.js` 与 `diagnose.ps1` 的脱敏加固。
- **智能提醒与专注控制：** 未处理审批/输入等待的重复提醒（`repeatPendingSec`，最多 3 次，处理/回复/回到焦点自动取消，并可触发单次仅元数据离席 Webhook 升级）；按星期静音日程（`quietDays`，支持跨午夜）与「静默与规则」内的**快速稍后提醒**（`15m/30m/1h/2h`）；持久化工作区级静音（`mutedWorkspaces`，上限 50，支持离线管理，仅存本地不导出）；按类型发送测试通知（`success`、只读 `approval` 演示、`needs-input`、`error`、`idle`）；Windows/macOS/Linux 实时 TTS 语音与语速试听；设置页内实时非敏感 Webhook 遥测条（`Sent/Failed/Dropped/Retries`）。
- **Webhook v2 富卡片与载荷控制：** 仅元数据富卡片（`payloadFormat: 'card'`，适配飞书 / 钉钉 / 企业微信 / Discord / Slack）、按事件类型过滤（`webhookKinds`）、独立静音时段策略（`webhookQuietPolicy`）、保留已存自定义请求头补丁、`generic` JSON 模板实时预览、每次重试重新 HMAC 加签与无死锁取消。
- **三端可靠性与界面打磨：** macOS Apple Silicon Homebrew 路径解析 + `osascript` 自动回退与 Sonoma/Sequoia TCC 适配；Linux `DBUS_SESSION_BUS_ADDRESS` 注入、`WIN_TO_LINUX_SOUND` 映射、`xdg-open dsh://open`、按桌面排序的免打扰与 `TTS_VOICE`；Windows `play-file.ps1` `#`/`%` URI 修复、`-Volume 0` 快速退出、`preview-sound.ps1 -Volume`、Win11 Issue #5 注册表修复防循环与即时焦点 `/navigate` 轮询；真正的 React `SettingsErrorBoundary`、单飞配置写入协调器、筛选后 History v2 导出、平滑数值输入，以及完整 6 语对称（原生 `i18n-packs.js`，Host 306 键 + Client 612 键）。

**0.7.3 亮点**

- **三端原生深度：** Windows 投递脚本加固（`preview-sound.ps1`、`play-file.ps1`、`notify-action-handler.ps1`、`system-dnd.js` 真实父进程 `StartTime` 与时钟跳跃 fail-open、`diagnose.ps1` host-vs-own AUMID 解析、`speak.ps1 -Rate`）；macOS TCC 感知免打扰探测、`terminal-notifier -activate`、只读前台应用探测、能力探测与 `say -r`；Linux D-Bus 能力探测、丰富提示/图标与本地化 `openLabel`、守护无上限自愈（`degraded` + `SIGKILL`）、多桌面环境免打扰链、`qarma`、`previewLinuxSound` / `listLinuxVoices` / `ttsRate`，以及**可选开启的 L8 D-Bus 审批动作**（默认关闭，绝不调用 `ctx.approval.decide/request`）。
- **Extended Webhook v2 与统一 `webhook-contract.js`：** 设置、发送与测试共享单一事实源 SSRF 契约；有界重试（`maxRetries=2`，`300ms`/`900ms` 退避，`Retry-After` 上限，`dispose()`）；队列满/被清理的 **`dropped`** 可观测性；非签名密钥解耦；最多 8 个安全自定义请求头（带禁用/逐跳黑名单）；仅限 `generic` 模板的 JSON 转义自定义模板；非敏感遥测计数器；配置备份/导出/导入与诊断报告严格剥离全部 5 个 Webhook 敏感键（`webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate`）。
- **History v2：** `SCHEMA_VERSION=2` 并自动迁移 v1、稳定唯一 `id`、`result` 投递徽章与 `dropped` 状态、单条 `remove`、带筛选的 `list` 与仅含白名单字段的脱敏 `exportEntries`。
- **P0 隐私与健康检查加固：** `errorTail` 与 POSIX 路径（`/Users/<name>`、`/home/<name>`）脱敏、跨平台 `health.js` 降级、面向 `#3`/`#4` 的引导式排查卡片与一键**复制脱敏诊断报告**按钮。
- **音频与界面打磨：** `ttsRate`（**0.5×–2.0×**）、8 种自定义音频格式（含 `.ogg`/`.opus`；Windows 上 `.ogg`/`.opus` 播放取决于系统已装编解码器）、OS 自适应四分区设置页与平台能力条、ARIA `tablist` + `:focus-visible` + `prefers-reduced-motion`，以及完整 6 语对称（288 host + 458 client 键）。
- **Host 模块化与 CI：** 从 `index.js` 抽离 `approval-flow.js`、`routes.js` 与 `delivery.js`（24 条 HTTP 路由统一鉴权守卫），新增 4 项永久反回归发布门禁与无头 Ubuntu `dbus-run-session` D-Bus E2E CI。
- **诚实的 macOS 点击回跳说明：** 内置 `osascript` 不支持点击回跳；可选 `terminal-notifier` 增加点击聚焦 / `-activate`。

**0.7.2 亮点**

- **钉钉 / 飞书 Webhook 加签：** 可选 `webhookSecret`（最长 512 字符，禁止控制字符）为钉钉与飞书提供官方 HMAC-SHA256 加签；仅在选择这两种模板时显示加签密钥输入框，密钥绝不会被导出、写入日志或诊断报告（健康检查仅追加 `, signed=yes`）。
- **HTTP 200 业务错误码检测：** Webhook 返回 HTTP 200 但响应体含服务商错误码（飞书、钉钉、企业微信）时会被判定为失败，且响应体读取会与请求超时竞速。
- **历史记录 Webhook 投递状态徽章：** 「历史与备份」分区为每条记录显示 Webhook 投递结果徽章（成功 / 失败 / 超时）。
- **Showcase 展示图焕新：** 五张 16:9 展示图（`01-hero-overview` 至 `05-history-crossplatform`）全部更新，移除过时的「无远程手机推送」表述，突出 8 模板加签 Webhook 与历史徽章。
- **Host 模块化与隔离 tarball 验收：** 从 `index.js` 零行为变更地拆出 `gating-policy.js`、`toast-text.js` 与 `toast-script.js`；贡献者可运行 `node tools/verify-tarball.mjs --build --clean` 完成 7 项发布前隔离验收。

**0.7.1 亮点**

- **四分区设置页：** **常规与提醒（General & Alerts）**、**音频与语音（Audio & Voice）**、**静默与规则（Quiet & Rules）**、**历史与备份（History & Backup）**，浅色/深色表面层次更精致。
- **最短轮次时长过滤：** `minDurationSec`，快捷选项 `0s / 10s / 30s`，仅作用于完成通知。
- **可移植 JSON 配置导出与导入：** 自动剥离易变的稍后提醒（snooze）状态与敏感 `webhookUrl` / `webhookEnabled` 字段。
- **离席元数据 Webhook（默认关闭）：** 8 种模板（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`）、3 种触发条件（`away`、`urgent`、`always`）、严格公网 HTTPS + SSRF 防护（`redirect: 'error'`）、URL 输入掩码显示、**测试 Webhook** 按钮，**绝不发送原始对话/模型正文**；`webhookUrl` / `webhookEnabled` 会在配置导出与诊断报告中自动剥离。
- **macOS 原生系统音效：** 14 种内置系统提示音、`say -v` 语音与即时试听。
- **Linux `ActionInvoked` 监听：** 点击 Freedesktop D-Bus 通知回跳到具体会话。
- **可选的 DSH 0.4+ 子代理出错提醒：** 子代理出错时才提醒，正常完成保持安静。
- **Windows 11 `DisabledForApplication` 诊断增强：** 更清晰的 WPN 与 HKCU 分析，并提供一键跳转设置指引。

### 快速开始（30 秒）

前置条件：**DSH Desktop 0.3 / 0.4**（`>=0.3.0-rc.1`；自 `0.6.2` 起不支持 0.2.x）。**Windows 10/11** 使用原生 WinRT toast；**macOS** 通过 `osascript` / `terminal-notifier` 投递原生通知（配合 `afplay`、`say`、`choose file` 与专注模式免打扰）；**Linux** 使用 Freedesktop 通知（`gdbus` / `notify-send`），配合 PipeWire/PulseAudio、`spd-say` / `espeak-ng` 与 `zenity` / `kdialog`；**DSH Web**、无桌面与远程会话自动回退为标准浏览器 Notification API。不需要管理员权限。

**命令行快速安装：**

```powershell
dsh.cmd plugin add dsh-notification-focus@0.7.6
```

**或在 DSH 界面安装：**

1. 在 DSH 打开 **插件 → 添加插件**，输入：

```
dsh-notification-focus@0.7.6
```

> 请带上版本号。DSH 内置的 pnpm 有 24 小时最短发布年龄限制，刚发版后只写包名可能解析到旧版本。装完在插件页确认版本号。

2. **完全退出 DSH，再重新启动。**

3. 打开 **设置 →「通知提醒」**，看状态行并点 **发送测试通知**：
   - 绿色 = 身份已注册、最近一次发送脚本没有报错（Windows 是否实际显示无法确认）。
   - 黄色/红色会直接写明原因，并给出对应按钮：**自动修复**、**开启系统通知**、**重新检查**；横幅还可以打开 Windows 通知设置。
   - 想知道 Windows 到底显不显示，点一次测试通知最直接。

设置与安装标记保存在平台状态目录（Windows `%LOCALAPPDATA%\dsh-notification`、macOS `~/Library/Application Support/dsh-notification`、Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`），历史在 Windows 同目录，在 macOS/Linux 位于 `$XDG_DATA_HOME/dsh-notification/`（默认 `~/.local/share/dsh-notification/`）；升级或重装不会丢。

### 诚实对比

| 能力 | `dsh-notification-focus` | DSH 内置通知 | 仅网页的通知插件 |
|---|---|---|---|
| **页面关闭后仍由 Host 投递** | Windows（WinRT）、macOS（`terminal-notifier` / `osascript`）与 Linux（Freedesktop，经 Host）为是；DSH Web 与无桌面/远程会话回退为浏览器 Notification API，需保持 DSH 页面打开 | 是 —— 应用内卡片是 DSH 核心能力 | 否 —— 通常需要浏览器 Notification API 或网页在前台 |
| **焦点感知与系统免打扰** | 是 —— 正看着当前会话时抑制；可选在 Windows 专注助手、macOS 专注模式与 Linux 免打扰下静音语音与自定义音（审批豁免）；所有免打扰探测均为 fail-open | 仅应用内存在感知，不做原生 toast/DND 声音门控 | 少见；取决于浏览器权限与系统勿扰设置 |
| **参数绑定的审批操作** | 是（可选开启）—— 最多 120 秒一次性令牌，绑定真实工具调用及参数；不调用 `ctx.approval.decide/request` | 应用内卡片为权威流程，不向 Windows 通知记录暴露令牌 | 无法直接接入 DSH 审批流水线 |
| **语音 + 自定义音效 + 六语界面** | 是 —— 8 种 Windows 内置提示音加静音、**8 种本地音频格式**（`.wav`、`.mp3`、`.m4a`、`.wma`、`.aac`、`.flac`、`.ogg`、`.opus`，≤ 25 MB；Windows 上 `.ogg`/`.opus` 播放取决于系统已装编解码器）、可选朗读语音与语速 `ttsRate` 0.5×–2.0×（Windows SAPI / macOS `say` / Linux `spd-say` 或 `espeak-ng`）、六语 | 通知不含内置 TTS/自定义音效/多语言包 | 各异；一般只有浏览器音频 |
| **默认零外部联网** | 默认是 —— 只有显式启用并配置 Webhook 时才会发出公网 HTTPS 请求；可选「离席元数据 Webhook」默认关闭（12 种模板、单源公网 HTTPS + SSRF 契约、有界重试、绝不发送原始对话/模型正文）；仅写 `HKCU`，无需管理员 | 是（纯本地桌面） | 常需中继/推送服务才能送达 |
| **诚实的取舍** | Windows 10/11 为旗舰 WinRT 实现（支持点击回跳）；macOS 使用原生 `terminal-notifier` / `osascript` 配合 `afplay` / `say`（内置 `osascript` 不支持点击回跳，`terminal-notifier` 提供点击聚焦）；Linux 使用 Freedesktop 通知与可选 D-Bus 审批动作；DSH Web 与无桌面会话回退为浏览器 Notification API；需 DSH Desktop 0.3 / 0.4（`>=0.3.0-rc.1`）；可选离席元数据 Webhook（默认关闭）；Wayland 焦点抢占取决于合成器策略 | 无原生 Windows toast 样式或音频控制 | 浏览器内跨平台，但系统集成与隐私边界较弱 |

### DSH Desktop 版本兼容表

| DSH Desktop 版本 | 状态 | 说明 |
|---|---|---|
| `0.3.0-rc.1` – `0.3.0-rc.5` | ✅ 已验证 | 支持基线，与发布清单 `engines.dsh >=0.3.0-rc.1` 一致 |
| `0.3.0` 与 `0.4.x` | ✅ 支持 | **DSH Desktop 0.3 / 0.4** 兼容，与发布清单 `engines.dsh >=0.3.0-rc.1` 范围一致 |
| `0.2.x`（含 `0.2.2-rc.5`） | ❌ 不支持 | 自 `0.6.2` 起停止支持；`0.6.x` 仅面向 DSH 0.3+ |

### 设置一览

| 区域 | 可以改什么 |
|---|---|
| 布局 | 四分区标签页：**常规与提醒**、**音频与语音**、**静默与规则**、**历史与备份**（浅色/深色表面层次更精致） |
| 快速预设 | 标准 / 始终通知 / 仅审批；高级设置可折叠 |
| 通知类型 | 总开关；任务完成 / 需要批准 / 等你回答 / 出错 各自开关；每类音效（8 种内置提示音加静音，共 9 项，或自己的文件） |
| 焦点与点击 | 在场也提醒；点通知回到 DSH（默认开启；Windows WinRT 支持点击回跳；macOS 内置 `osascript` 不支持点击回跳，可选 `terminal-notifier` 提供点击聚焦 / `-activate`） |
| 审批操作 | 拒绝 / 去 DSH 确认按钮；批准一次（高级，默认关闭）；Linux L8 可选 D-Bus 审批动作（默认关闭，需守护进程 `actions` 能力）；审批等待 0–60 秒 |
| 空闲提醒 | 开关与等待时间（1–86400 秒） |
| 时间 | 按星期静音时段（`quietDays`，支持跨午夜）；设置页**快速稍后提醒**（`15m/30m/1h/2h`）；未处理重复提醒（`repeatPendingSec`，最多 3 次）；最短轮次时长过滤（`minDurationSec`，快捷选项 `0s / 10s / 30s`，仅作用于完成通知） |
| 子代理出错提醒 | 可选的 DSH 0.4+ 子代理出错提醒（正常完成保持安静） |
| 离席 Webhook | 默认关闭；仅元数据；12 种模板（`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`Server酱`、`PushPlus`、`Gotify`）；3 种触发条件（`away` / `urgent` / `always`）；单源公网 HTTPS + DNS 校验 SSRF 契约（`redirect: 'error'`）；有界重试/退避与 `dropped` 可观测性；可选安全自定义请求头（最多 8 个）与仅限 `generic` 的自定义 JSON 模板实时预览；设置页实时非敏感遥测条（`Sent/Failed/Dropped/Retries`）；只写加签密钥（`hasWebhookSecret`）；URL 输入掩码；**测试 Webhook**；支持纯文本或富卡片载荷（卡片适用于 Feishu / DingTalk / WeCom / Discord / Slack，且仅含脱敏元数据）、按事件类型（`success` / `approval` / `needs-input` / `error` / `idle`）筛选与独立静音时段策略（`follow-local` / `allow-urgent` / `allow-all` / `block-all`）；只发送脱敏结构元数据（事件类型、会话标题、耗时/工具摘要、时间戳）——绝不发送 AI 回复正文、聊天内容、审批命令预览或原始报错；常见令牌/密钥模式掩码为 `***`；地址、加签密钥、自定义请求头与自定义模板不写入配置导出或诊断报告 |
| 配置与备份 | 可移植 JSON 配置导出与导入（剥离易变的稍后提醒状态、`mutedWorkspaces` 与全部 5 个 Webhook 敏感/自定义字段：`webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate`） |
| 语音与音效 | 语音播报开关、朗读语音（`speak.ps1` / `say` / `spd-say` / `espeak-ng`）、语速 `ttsRate` **0.5×–2.0×** 与实时语音/语速试听；自定义音频选择（`Browse…` / `choose file` / `zenity` / `kdialog`）支持 8 种格式；音量滑块 `0–100%` 与即时试听；系统免打扰时静音语音/自定义音效 |
| macOS 音效 | 14 种 macOS 原生系统音效、`say -v` 语音与即时试听 |
| 投递与反馈 | 投递通道（`DSH_NOTIFICATION_CHANNEL`，含 `macos-native`）；失焦标签页标题标记；App Badge；投递失败状态条 |
| 历史 | 记录通知开关；History v2 稳定 ID；总数显示；一键复制；按类型/会话/Webhook 结果筛选；`result` 与 `dropped` 徽章；刷新；单条删除；按筛选结果脱敏导出；搜索；清空 |
| 诊断 | 按类型测试通知（`success`、只读 `approval` 演示、`needs-input`、`error`、`idle`）；一键健康检查；`#3`/`#4` 引导式排查卡片与**复制脱敏诊断报告**（自动移除个人路径、`errorTail`、`mutedWorkspaces` 与全部 Webhook 凭据/请求头/模板） |
| 会话 | 静音列表按工作区分组、搜索、单会话/整组静音、持久化工作区级静音（`mutedWorkspaces`，上限 50，支持离线管理，仅存本地）、重命名当前会话 |
| 语言 | 自动（跟随 DSH）或六语之一 |

### 隐私与诊断

- 通知正文、会话名和命令预览会进入系统通知中心（Windows 通知中心、macOS 通知中心或 Linux Freedesktop 通知守护进程），并按系统设置保留。本插件自己的历史只存摘要（200 条 / 7 天），可随时清空。
- 「批准一次」令牌随通知保存在 Windows 通知记录里；同账号下同等权限的进程在 120 秒内可能读取并重放。所以它默认关闭，重要操作仍建议回 DSH 卡片确认。
- 复用 DSH 身份意味着通知以 **DeepSeek Harness** 名义发出，与 DSH 自己的通知共用系统条数上限和“清除全部”。插件不会借用其它应用的身份。
- 导出的诊断与引导式排查卡片的一键**复制脱敏诊断报告**只含通知状态、探针结果和最近报错，不含通知正文、不含会话 id，也不发网络请求；Windows 与 POSIX 个人路径（`/Users/<name>`、`/home/<name>`）与 `errorTail` 全部脱敏，且全部 5 个 Webhook 敏感/自定义字段（`webhookUrl`、`webhookEnabled`、`webhookSecret`、`webhookCustomHeaders`、`webhookCustomTemplate`）都会从诊断与配置备份/导出/导入中自动剥离（报告只显示非敏感标记如 `signed=yes`、`customHeaders=N`、`customTemplate=yes`）。
- **默认零对外网络请求；只有在你显式启用并配置 Webhook 时才会发出公网 HTTPS 请求。** 若你显式开启可选的离席 Webhook（12 种模板：`Generic JSON`、`Bark`、`ntfy`、`Feishu`、`DingTalk`、`WeCom`、`Discord`、`Slack`、`Telegram`、`Server酱`、`PushPlus`、`Gotify`；3 种触发：`away`、`urgent`、`always`；单源公网 HTTPS + SSRF 契约与 `redirect: 'error'`；有界重试/退避；仅含元数据的纯文本或富卡片载荷；按事件类型筛选与独立静音时段策略），它**只发送脱敏后的结构元数据**——事件类型、会话标题、回合耗时/工具计数与时间戳——且**绝不发送 AI 回复正文、聊天内容、审批命令预览或原始报错信息**，常见令牌/密钥模式会在发送前自动掩码为 `***`；Webhook 地址、加签密钥、自定义请求头与自定义 JSON 模板不会写入配置导出或诊断报告。

### 平台已知限制与常见问题

- **Windows 前台窗口保护：** DSH 被其它窗口遮挡时，Windows 10/11 有时不允许后台程序抢占前台；点击通知可能只让任务栏图标闪烁。先把 DSH 最小化再点通常就能恢复。
- **`DisabledForUser` 身份继承：** 这是 Windows 针对当前账号的全局通知总开关，所有通知身份都会继承它。换一个自注册身份绕不过去，插件也不会静默替你覆盖这个选择；如需开启请用设置页的 **开启系统通知** 按钮。
- **企业 Windows Script Host（WSH）组策略：** 按钮默认由 `wscript.exe` 执行隐藏的 VBScript 启动器（零闪黑窗）；组策略禁用 WSH 时安装脚本会自动回退到隐藏的 `powershell.exe`（`-FallbackPowerShell` 可强制）。若企业策略连 PowerShell 也禁用，按钮将无法工作，请联系管理员。
- **Linux / Wayland：** 原生 Freedesktop 通知需要通知守护进程（GNOME、dunst、KDE 等）；本地音频在可用时依次使用 `pw-play` / `paplay` / `ffplay` / `aplay`，语音播报使用 `spd-say` / `espeak-ng` / `espeak`，音频选择器使用 `zenity` / `kdialog`（需要图形显示），免打扰以 fail-open 方式探测 GNOME / dunst / KDE。可选开启的 L8 D-Bus 审批动作默认关闭，仅在守护进程声明 `actions` 能力时附加。**Wayland 下窗口焦点抢占取决于桌面合成器策略**，插件无法绕过合成器的焦点规则。无桌面或远程会话会自动回退为 Web 浏览器通知。
- **macOS 原生投递：** 系统装有 `terminal-notifier` 时优先使用，否则使用内置 `osascript`；`afplay` 负责本地音频与音量，`say` 负责语音播报，`osascript`（`choose file`）负责音频选择，专注模式免打扰通过 `~/Library/DoNotDisturb/DB/Assertions.json`（以 `defaults` 回退）fail-open 探测。**内置 `osascript` 通知不支持点击回跳；可选安装 `terminal-notifier` 才提供点击聚焦（`-activate`）。** 若无可用后端、处于无 GUI 的 SSH 会话或自动化权限被拒，会自动回退为 Web 通知。不附带任何未签名的辅助程序。
- **DSH Web / 无桌面回退：** 使用标准浏览器 `Notification` API 加 Web Audio 提示音，不附带也不需要任何未签名的原生辅助程序。需要授予浏览器通知权限；失焦标签页标题标记（`🔔` / `✅`）与 App Badge 仅在 DSH 页面打开时显示。
- **兼容性：** 兼容 DSH Desktop 0.3 / 0.4（`>=0.3.0-rc.1`）；`0.2.x` 自 `0.6.2` 起不支持，详见上方兼容表。

**装了但一条通知都没弹。**
先打开通知中心（Win 11 `Win+N`，Win 10 `Win+A`）看有没有条目。有但没横幅 = 系统压掉了横幅，点状态旁的 **自动修复**。完全没有 = 看状态行的原因、确认已完全重启 DSH、检查是不是正看着该会话（默认不打扰）、检查安全软件是否拦了 `powershell.exe`。Windows 11 的 `DisabledForApplication` / WPN 情况（`#3`）可查看设置页的引导式排查卡片，一键复制脱敏诊断报告。

**点通知正文或按钮没反应。**
Windows 上点击依赖 `dshnotify://` 协议和「点通知回到 DSH」开关；macOS 内置 `osascript` 不支持点击回跳（可选安装 `terminal-notifier` 获得点击聚焦 / `-activate`）：
1. 确认该开关已开启（默认开启，随时可以关掉）。
2. **Windows 前台窗口限制：** DSH 被其它窗口遮挡时，Windows 10/11 有时不允许后台程序抢占前台。表现是任务栏图标闪烁但窗口不顶上来；先把 DSH 最小化再点，通常就能恢复。
3. 怀疑协议异常时，点设置页的 **自动修复**，或使用引导式排查卡片（`#4`）/导出诊断查看最近点击状态与 VBScript 状态。

**点了「批准一次」却没放行。**
令牌只有 120 秒且只能用一次。过期后只会切回 DSH，不会批准。这是设计如此。

**按钮没反应，或系统禁用了 VBScript / Windows Script Host。**
按钮默认由 `wscript.exe` 执行隐藏的 VBScript 启动器（零闪黑窗）。组策略禁用 Windows Script Host 时，安装脚本会自动回退为隐藏的 `powershell.exe` 直调（也可用 `-FallbackPowerShell` 强制）；行为不变。如果企业策略连 PowerShell 也禁了，按钮无法工作，请联系管理员。

**需要管理员权限吗？权限扫描是什么意思？**
不需要管理员。DSH 显示的扫描项说明插件能碰什么：文件（平台状态目录如 Windows `%LOCALAPPDATA%\dsh-notification`、macOS/Linux 历史 `$XDG_DATA_HOME/dsh-notification/` 或 `~/.local/share/dsh-notification/`，以及 `%TEMP%` 里的脚本/日志）、环境变量（只取 `LOCALAPPDATA` / `TEMP` / `PATH` / `HOME` / `XDG_*` 等路径，不收集不上传）、联网（默认零对外网络请求；只有显式启用并配置 Webhook 时才发出公网 HTTPS 请求，`fetch` 其余只访问 DSH 自己的本地路由）、运行命令（Windows 固定的随包 PowerShell 脚本 / macOS 与 Linux 固定系统工具，不接收任意 shell 输入；注册表只写 `HKCU`）。

**想收集证据反馈问题怎么办？**
使用设置页的 `#3`/`#4` 引导式排查卡片或 **导出诊断**：一键**复制脱敏诊断报告**会把结论、探针结果和最近一次投递报错复制到剪贴板，并已移除个人路径、`errorTail` 与全部 Webhook 凭据/请求头/模板。Windows 上也可以运行随包的 `diagnose.ps1`（加 `-NoToast` 就不真发通知），请用 `powershell.exe`（5.1）运行，不要用 `pwsh`。

### 环境变量参考

插件读取的全部 `DSH_NOTIFICATION_*` 变量。面向用户的变量在启动时作为初始值读取，多数也能在设置页修改并落盘；测试/诊断与内部变量不是日常配置项。

**面向用户的配置（16 项）**

| 变量 | 默认值 | 用途 |
|---|---|---|
| `DSH_NOTIFICATION_ENABLED` | `1`（开） | 总开关；`0` 关闭全部通知。 |
| `DSH_NOTIFICATION_CHANNEL` | `auto` | 投递通道：`auto`（平台默认）、`winrt`、`linux-freedesktop`、`macos-native` 或 `web`。 |
| `DSH_NOTIFICATION_TYPES` | 空（四类全开） | 初始类型白名单，逗号分隔（`success`、`approval`、`needs-input`、`error`）。 |
| `DSH_NOTIFICATION_ALWAYS_NOTIFY` | `0`（关） | `1` 表示正看着当前会话也照常提醒。 |
| `DSH_NOTIFICATION_CLICK` | `1`（开） | 点通知正文回跳 DSH；`0` 关闭点击回跳。 |
| `DSH_NOTIFICATION_APPROVAL_BUTTONS` | `0`（关） | `1` 开启审批通知的「拒绝 / 去 DSH 确认」按钮。 |
| `DSH_NOTIFICATION_APPROVE` | `0`（关） | `1` 开启高级「批准一次」按钮（一次性、≤ 120 秒、绑定参数；不调用 `ctx.approval.decide/request`）。 |
| `DSH_NOTIFICATION_APPROVAL_GRACE_MS` | `6000` | 审批通知额外驻留毫秒数（`0`–`60000`）；`0` 关闭（不影响应用内卡片）。 |
| `DSH_NOTIFICATION_IDLE` | `0`（关） | `1` 开启空闲提醒。 |
| `DSH_NOTIFICATION_IDLE_MS` | `60000` | 空闲判定阈值，单位毫秒（`1000`–`86400000`）。 |
| `DSH_NOTIFICATION_QUIET` | 空（关） | 静音时段 `HH:MM-HH:MM`，如 `22:00-07:00`。 |
| `DSH_NOTIFICATION_SOUNDS` | Windows 默认 | 初始分类音效映射，如 `success=Notification.IM,error=None`。 |
| `DSH_NOTIFICATION_TTS` | `0`（关） | `1` 开启语音播报摘要。 |
| `DSH_NOTIFICATION_TTS_VOICE` | 空（系统语音） | 初始朗读语音名称。 |
| `DSH_NOTIFICATION_MUTED` | 空 | 初始静音的会话 id，逗号分隔（最多 200 个）。 |
| `DSH_NOTIFICATION_NO_AUTOREG` | `0` | `1` 关闭通知身份自动注册。 |

**测试、诊断与内部变量（8 项 —— 非日常配置）**

| 变量 | 默认值 | 用途 |
|---|---|---|
| `DSH_NOTIFICATION_IDENTITY` | `auto` | 高级身份覆盖：`auto`、`own` 或 `host`，用于排查身份继承问题。 |
| `DSH_NOTIFICATION_NO_TOAST` | `0` | `1` 抑制通知投递、身份写入与生产日志（测试/CI 模式）。 |
| `DSH_NOTIFICATION_DIAG` | `0` | `1` 开启诊断日志。 |
| `DSH_NOTIFICATION_IDLE_DIAG` | `0` | `1` 写一份独立的空闲接线诊断日志。 |
| `DSH_NOTIFICATION_STATE_DIR` | 平台状态目录 | 覆盖设置/历史/首次运行标记所在目录（Windows `%LOCALAPPDATA%\dsh-notification`；macOS 设置/安装标记在 `~/Library/Application Support/dsh-notification`、Linux 在 `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`，而历史在 macOS/Linux 使用 `$XDG_DATA_HOME/dsh-notification/` 或 `~/.local/share/dsh-notification/`）。 |
| `DSH_NOTIFICATION_AUDIO_FILE` | 未设置 | 内部：传给随包 `play-file.ps1` 子进程的自定义音频路径。 |
| `DSH_NOTIFICATION_TTS_TEXT` | 未设置 | 内部：传给随包 `speak.ps1` 子进程的转义朗读文本。 |
| `DSH_NOTIFICATION_PAUSE_BUTTONS` | `0`（关） | 内部/测试门控，用于已撤下的通知暂停按钮；常规使用不开启。 |

### 卸载

**先跑脚本，再从 DSH 移除插件**（移除后目录就没了）：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<安装目录>\uninstall-aumid.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<安装目录>\uninstall-notify-protocol.ps1"
```

然后在插件管理页「禁用并移除」，完全重启 DSH。设置与安装标记留在平台状态目录（Windows `%LOCALAPPDATA%\dsh-notification\`），历史在 Windows 同目录、在 macOS/Linux 位于 `$XDG_DATA_HOME/dsh-notification/`（默认 `~/.local/share/dsh-notification/`）；想彻底清干净可手动删除这些目录。如果插件已被移除、目录也丢了，可下载 Release 的 `dsh-notification-focus.tgz`，解压后使用里面的脚本。

### 许可与第三方声明

MIT 许可证（见随包 `LICENSE`）。第三方组件许可见 `THIRD_PARTY_NOTICES.md`。图标是经裁剪改制的鲸鱼图标（源自 DSH）；上游 MIT 只覆盖代码版权，不授权商标/品牌。再分发或商用请自行评估，并替换 `assets/` 图标。
