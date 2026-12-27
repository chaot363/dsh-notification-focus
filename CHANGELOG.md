# Changelog

All notable changes to **dsh-notification-focus** are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Requires **DSH Desktop `>=0.3.0-rc.1`** from `0.6.2` onwards (compatible with **DSH Desktop 0.3 / 0.4**). **Windows 10/11** is the flagship native WinRT toast platform; **macOS** uses native `terminal-notifier` / `osascript` notifications; **Linux** uses native Freedesktop D-Bus notifications; **DSH Web, headless and remote sessions** fall back to the standard browser Notification API.

## [Unreleased]

## [0.7.2] - 2026-12-27

### Added
- **DingTalk / Feishu official HMAC-SHA256 Webhook signing:** optional `webhookSecret` (max 512 characters, ASCII control characters rejected) adds official DingTalk and Feishu request signing; the signing-secret field appears only when either template is selected, and the secret is never exported, logged or included in diagnostic reports (health diagnostics only append `, signed=yes`).
- **History Webhook delivery status badges:** the **History & Backup** tab shows per-entry Webhook delivery badges (delivered / failed / timeout) backed by the new optional `webhookResult` field, which stores only discrete status values and never URLs, hosts, errors or secrets.
- **Isolated tarball verification tool:** `tools/verify-tarball.mjs` provides a 7-point pre-publish check of the packed tarball (extraction, manifest/files, package name, privacy scan, BOM, ESM syntax, isolated `import()` smoke) with dedicated tests.

### Changed
- **Webhook HTTP 200 application-level error detection:** DingTalk, Feishu and WeCom responses returned with HTTP 200 but carrying a non-zero provider error code (`errcode` / `code` / `StatusCode`) are now treated as failures; reading the response body is raced against the request timeout.
- **Host modularization (zero behavior change):** `gating-policy.js`, `toast-text.js` and `toast-script.js` were extracted from `index.js` with an identical export/`__test` surface and parity tests; both manifests now align at 42 `files` entries.
- **Refreshed showcase screenshots:** all five 16:9 Showcase cards (`01-hero-overview` through `05-history-crossplatform`) were regenerated, removing the outdated "no remote phone push" wording and highlighting the 8-template signed Webhook and history badges.
- **Six-language public READMEs synced for `0.7.2`:** updated install pins and documented DingTalk/Feishu signing, HTTP 200 app-error detection, history Webhook badges, refreshed showcase screenshots, the modular Host and the isolated tarball verifier.
- Published manifest (`package.publish.json`) description refreshed to mention DingTalk/Feishu HMAC-SHA256 Webhook signing and history Webhook delivery badges.

### Fixed
- Invalid `webhookSecret` values (over 512 characters or containing control characters) are rejected without overwriting the saved secret, with the localized `host.webhook.invalidSecret` warning in all six languages and an inline client-side validation warning.
- Webhook response body reads that stall or reject after the timeout are now safely settled, returning a clean `timeout` result instead of hanging or causing an unhandled rejection.

## [0.7.1] - 2026-12-26

### Added
- **Four-tab settings layout:** **General & Alerts**, **Audio & Voice**, **Quiet & Rules** and **History & Backup**, with four live UI/UX polishes and refined light/dark surface elevation.
- **Minimum turn duration filter:** `minDurationSec` with quick pills `0s / 10s / 30s`, applied to completion notifications only.
- **Portable JSON Config Export & Import:** JSON config backup/restore that strips volatile snooze state and the secret `webhookUrl` / `webhookEnabled` fields.
- **Opt-in metadata-only away-from-desk Webhook (OFF by default):** 8 templates (`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`), 3 triggers (`away`, `urgent`, `always`), strict public-HTTPS + SSRF protection (`redirect: 'error'`), masked URL input, a **Test Webhook** endpoint/button, and it never sends raw chat/model text.
- **macOS native system sounds:** 14 built-in system sounds, `say -v` voices and instant audio preview.
- **Linux `ActionInvoked` click-to-session monitor:** listens on Freedesktop D-Bus so clicking a notification returns to the exact DSH session.
- **Optional DSH 0.4+ subagent error alerts:** opt-in error notifications for subagents, silent on normal subagent completions.

### Changed
- Six-language public READMEs (EN, 简体中文, 繁體中文, 日本語, 한국어, Русский) synced for `0.7.1`: updated install pins, clarified that outbound network requests are zero by default until the metadata-only away-from-desk Webhook is explicitly enabled, and documented the new settings layout and filters.
- Published manifest (`package.publish.json`) description and keywords refreshed for Windows / macOS / Linux / Web, six UI languages, 4-tab settings, min-duration filter, config JSON backup and optional Webhook.
- Windows 11 `DisabledForApplication` health diagnostics now distinguish WPN vs `HKCU` causes with clearer wording and one-click Settings guidance.

### Fixed
- **Issue #5 (Windows 11 `DisabledForApplication`):** improved WPN vs `HKCU` diagnostics and settings-page UX with one-click Settings guidance.
- Config Export & Diagnostic Reports now always strip the secret Webhook fields (`webhookUrl` / `webhookEnabled`); Config Export also strips volatile snooze state.

## [0.7.0] - 2026-12-25

### Added
- **Focus-aware workflow and UX upgrades:** quick presets (Standard / Always notify / Approvals only) and collapsible advanced settings; native local audio picker on Windows (`Browse…`), macOS (`osascript` `choose file`) and Linux (`zenity` / `kdialog`), plus a `0–100%` sound volume slider with instant preview; unfocused tab-title markers (`🔔` / `✅`), App Badge and a delivery failure status chip; turn duration and Top-3 tool digest in completion notifications plus `tag` / `group` toast coalescing; notification history total count, inline 1-click Copy and friendly-title session filter chips; explicit `DSH_NOTIFICATION_CHANNEL` (`auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web`).
- **macOS native delivery:** native notifications via `terminal-notifier` with `osascript` fallback, `afplay` audio with volume, `say` speech, an `osascript` `choose file` audio picker, fail-open Focus DND probing (`~/Library/DoNotDisturb/DB/Assertions.json` with a `defaults` fallback) and automatic Web fallback when headless or no backend is available.
- **Linux native delivery:** native **Freedesktop** D-Bus notifications via `gdbus` (`org.freedesktop.Notifications`) / `notify-send` with urgency levels and `replaces_id` coalescing; PipeWire / PulseAudio playback (`pw-play` / `paplay` / `ffplay` / `aplay`); `spd-say` / `espeak-ng` / `espeak` TTS; `zenity` / `kdialog` audio picker; fail-open DND probing (GNOME / dunst / KDE); automatic fallback to Web Browser notifications in headless or remote environments. Wayland window focus-stealing depends on desktop compositor policies.
- **Universal Web fallback:** standard browser **`Notification` API** + Web Audio chime + unfocused tab-title markers (`🔔` / `✅`) + App Badge on DSH Web and any environment without a native backend, with zero unsigned native helper binaries.
- **Three-platform GitHub Actions CI:** `.github/workflows/ci.yml` runs `windows-latest` (Node `20`, `22`, `24`), `ubuntu-latest` and `macos-latest` (Node `22`, `24`, with `dbus` + `libnotify-bin` + `libglib2.0-bin` on Linux), skipping only genuinely Windows-only PowerShell tests on non-Windows while running all cross-platform, client, i18n, state-store, health, channel, Linux and macOS tests.

### Changed
- **Marketplace showcase refresh:** replaced the four legacy screenshots with five 16:9 showcase cards (`01-hero-overview`, `02-multilingual-themes`, `03-smart-presets-audio`, `04-approval-focus-dnd`, `05-history-crossplatform`) rendered by the reproducible `tools/generate-showcase.mjs` generator from the real plugin icon and capability set; `screenshots.json` now lists the new ordered showcase set and the marketplace listing copy was rewritten for clarity.
- **DSH Desktop 0.3 / 0.4 compatibility verification:** six-language public READMEs now state DSH Desktop 0.3 / 0.4 compatibility (`engines.dsh >=0.3.0-rc.1`) and include the expanded four-platform support matrix, macOS/Linux limitations, TTS/picker documentation and the `DSH_NOTIFICATION_CHANNEL` reference.

## [0.6.4] - 2026-12-23

### Added
- Click-to-focus on the toast body now defaults to **on** (`clickEnabled = true`), with diagnostics reporting the effective click state, VBScript status and notification identity details.
- Bilingual six-language public README and dark/light English settings-page showcase screenshots; refreshed marketplace description and topics.

### Changed
- Host and PowerShell delivery hardening: static bundled toast script, real VBScript probe with automatic hidden-PowerShell fallback when Windows Script Host is disabled, deterministic notification identity selection, and reliability fixes for long custom audio playback.
- Client stability and visual polish (14 UI refinements), plus keyed save-error handling so non-Simplified-Chinese locales clear and retry save errors correctly.

### Fixed
- Notification identity icon probe no longer misreports missing icons; diagnostic exports scrub user paths consistently across slash styles.
- Probe retry and health reporting when Windows returns `Setting=Unknown` or `DisabledForUser`, and neutral issue-report titles when the health check is green.
- Toast delivery queue cleanup so aborted jobs cannot leave unhandled promise rejections.

## [0.6.3] - 2026-12-18

### Added
- Six-language external-reference review applied across English, 简体中文, 繁體中文, 日本語, 한국어 and Русский (163 high/medium-high confidence terminology and phrasing revisions).

### Fixed
- Client hot-reload registration failure caused by top-level declarations being re-evaluated (isolated in an IIFE).
- Concurrent settings views overwriting each other through revision-based conflict detection and leaf-level delta reloads.
- Quiet-hours active indicator and history-clear persistence reporting.
- Non-Chinese global settings status-line overflow, plus health hints when the system DND probe state is unknown.

### Changed
- Published manifest `engines.dsh` set to `>=0.3.0-rc.1` so DSH 0.3 release candidates satisfy the semver check.

## [0.6.2] - 2026-12-16

### Added
- First six-language release (English, 简体中文, 繁體中文, 日本語, 한국어, Русский) for both settings UI and notification text.

### Changed
- **DSH 0.3+ only** from this release; 0.2.x is no longer supported.
- Residual bug-fix batch covering settings persistence, status banners, history feedback and notification display issues.

## [0.6.1] - 2026-12-13

### Changed
- Documentation-only release: simplified permission description and removed outdated known-boundaries section. Plugin code is identical to `0.5.16`.

## [0.5.16] - 2026-12-13

### Added
- Compatibility with DSH Desktop 0.3 (settings page and test notification route).

### Fixed
- System DND probe watchdog: stale probe processes are terminated so an `active=true` line can no longer permanently gate notifications; repeated failures degrade to low-frequency retries instead of giving up.
- Explicit local route authentication so both DSH 0.3 and earlier kernels work safely.

## [0.5.15] - 2026-12-11

### Fixed
- Restored Windows code-page decoding order so non-GBK system code pages no longer break Chinese error output from PowerShell probes (supersedes the short-lived `0.5.14`).

## [0.5.12] - 2026-12-06

### Fixed
- Replaced native `<select>` dropdowns with theme-token-driven custom dropdowns, fixing unreadable white popups in dark mode.

## [0.5.11] - 2026-12-06

### Fixed
- Dark-mode save feedback bar and contrast issues across two settings entry points; replaced nonexistent theme tokens with valid ones.

## [0.5.10] - 2026-11-30

### Added
- Persistent top status bar for save feedback, search/collapse in the muted-session list, and inline hints for approval-wait bounds.

### Fixed
- Voice and custom audio mutual exclusion (voice wins), GBK fallback decoding for probe output, PowerShell re-probe recovery, identity fallback when the host identity is unavailable, and more accurate health status wording.

## [0.5.9] - 2026-11-30

### Changed
- Four notification-type toggles now use intuitive semantics: turning all four off means none of those four types notify (use the master switch for a complete stop). Existing unmodified configurations keep their previous behaviour.

### Fixed
- Health probe accuracy and consolidated notification-enum handling; uninstall order and permissions documentation aligned with actual behaviour.

[Unreleased]: https://github.com/chaot363/dsh-notification-focus/compare/v0.7.2...HEAD
[0.7.2]: https://github.com/chaot363/dsh-notification-focus/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/chaot363/dsh-notification-focus/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/chaot363/dsh-notification-focus/compare/v0.6.4...v0.7.0
[0.6.4]: https://github.com/chaot363/dsh-notification-focus/releases/tag/v0.6.4
[0.6.3]: https://github.com/chaot363/dsh-notification-focus/releases/tag/v0.6.3
[0.6.2]: https://github.com/chaot363/dsh-notification-focus/releases/tag/v0.6.2
[0.6.1]: https://github.com/chaot363/dsh-notification-focus/releases/tag/v0.6.1
[0.5.16]: https://github.com/chaot363/dsh-notification-focus/releases/tag/v0.5.16
[0.5.15]: https://github.com/chaot363/dsh-notification-focus/releases/tag/v0.5.15
[0.5.12]: https://github.com/chaot363/dsh-notification-focus/releases/tag/v0.5.12
[0.5.11]: https://github.com/chaot363/dsh-notification-focus/releases/tag/v0.5.11
[0.5.10]: https://github.com/chaot363/dsh-notification-focus/releases/tag/v0.5.10
[0.5.9]: https://github.com/chaot363/dsh-notification-focus/releases/tag/v0.5.9
