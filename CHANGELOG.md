# Changelog

All notable changes to **dsh-notification-focus** are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Requires **DSH Desktop `>=0.3.0-rc.1`** from `0.6.2` onwards (compatible with **DSH Desktop 0.3 / 0.4**). **Windows 10/11** is the flagship native WinRT toast platform; **macOS** uses native `terminal-notifier` / `osascript` notifications; **Linux** uses native Freedesktop D-Bus notifications; **DSH Web, headless and remote sessions** fall back to the standard browser Notification API.

## [Unreleased]

## [0.7.6] - 2027-01-02

### Added
- **DSH `0.4.1-alpha.2` Native Readiness:** added Computer Use (CUA) quiet window support, configurable scheduled task notification mode, and a remote Web mirror toggle.
- **Webhook Pro Multi-Target Management:** manage up to 4 independent metadata-only away Webhook targets directly in Settings with per-channel/workspace routing, enable/disable, test, edit, and remove controls, masked domain display, and zero plaintext credential leakage in config exports or diagnostic reports.

### Changed
- **Visual Craft & Dual-Theme Polish:** refined the Ceramic & Obsidian Atelier visual language across Light & Dark modes with reduced border noise, optical type scale, monochrome audio fader and SVG iconography, unified 4-column History KPI bar, dual-column scroll-wheel quiet-hours picker with an explicit Daily chip, inline unit-wrapped numeric inputs, and a 6-language human-readable copy overhaul.
- **Lightweight & Instant-Open Performance:** eliminated idle Electron renderer/GPU animations (0.0% idle CPU, zero `backdrop-filter` or `infinite` animations), added non-blocking cold `/status?fast=1`, lazy-loaded tabs/TTS voices/history, and a 0ms warm reopen hydration cache.
- **Platform capability clarity:** in-toast approval buttons and auto-dismiss remain opt-in for Windows and Linux only; macOS continues to use native notifications + TTS + Webhook.

## [0.7.5] - 2027-01-02

### Added
- **4 new away metadata-only Webhook templates (12 templates total):** added **Telegram**, **ServerChan / Server酱**, **PushPlus**, and **Gotify** alongside the existing 8 templates (`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`), with optional write-only token support (`PushPlus` body token / `Gotify` `X-Gotify-Key` header), urgency-mapped priority, rich/markdown card formatting, and full URL/secret redaction plus DNS-checked SSRF protection.
- **Upgraded Desktop & Web Tab Title Badge (`tabTitleBadge`, default `true`):** added a dedicated General tab switch, counted pending/completion indicator `🔔 (N)` / `✅ (N)` (`99+` cap), exact preservation of original leading title whitespace, and immediate clear on focus/return or disable.

### Changed
- **Full 6-language UI & README parity:** synchronized all 6 locales (`en`, `zh`, `zh-Hant`, `ja`, `ko`, `ru`) at **Host 306 / Client 627 keys × 6 locales**, expanded bilingual npm SEO keywords (54 terms), and refreshed benefit-first marketplace copy (`docs/MARKETPLACE-LISTING-0.7.5.yml`) and 10 Showcase PNGs emphasizing Desktop & Web coverage.
- **Platform capability clarity:** in-toast approval actions and auto-dismiss remain opt-in for Windows and Linux only; macOS continues to use native notifications + TTS + Webhook.

## [0.7.4] - 2026-12-31

### Added
- **Multi-Webhook Targets (`webhookTargets`, up to 4 named targets):** configure up to 4 independent metadata-only HTTPS Webhook targets with per-target template, trigger, event-kind filter, quiet policy, rich card toggle, optional write-only HMAC-SHA256 signing secret, and custom headers — strictly redacted from config backups and diagnostics, and never sending raw chat or command text.
- **Burst Digest Coalescing (`digestWindowSec`):** optional `0` (off) or `5..60` second batching window that coalesces rapid completion/error/idle bursts into a single summary notification while enforcing a hard bypass so `approval` and `needs-input` prompts are never delayed.
- **Cross-OS Toast Auto-Cleanup (`autoDismissToasts`):** automatically clears stale desktop notifications when an approval is decided or when you return focus to the session on **Windows** (pure-ASCII `dismiss-toast.ps1` via WinRT `ToastNotificationManagerCompat` / history removal) and **Linux** (Freedesktop D-Bus `CloseNotification`). macOS continues to use native notifications, TTS and Webhook without in-toast approval actions or auto-dismiss.
- **Local 7-Day Insights, Sanitized Markdown Export & Per-Workspace Priority Rules:**
  - **7-Day Insights KPI strip (`GET /history/insights?days=7`):** computes local notification totals, per-kind counts, and median approval response time directly from local history (zero external telemetry).
  - **Sanitized Markdown export (`GET /history/export?format=md`):** exports filtered local history as clean, redacted Markdown alongside the default JSON export.
  - **Per-workspace priority rules (`workspaceRules`):** assign `muted`, `urgent-only`, or `always-notify` policies per workspace (strictly local-only — never exported in config backups or diagnostics).
- **DSH `0.4.x` native support & security hardening:** native `settings.section.icon` bell SVG in the DSH Settings sidebar with safe `0.3.x` fallback (verified compatible with DSH Desktop `0.4.1-alpha.1`, `hostProtocolVersion: 5`, 19/19 `--dsw-*` tokens); owner-only route authorization (`403` for non-owner Remote/LiveShare peers); `uiSession:sessionStatus` presence badge; `ja`/`ru` built-in locale compatibility; passive CUA `user-questions/request` observer; `approval/policy: 'never'` guard; schedule background exclusion; write-only `webhookSecret` (`hasWebhookSecret` flag instead of echoing the secret); DNS-checked Webhook SSRF protection covering extended IPv4/IPv6 CIDRs; expanded secret redaction across logs, `toast-text.js` and `diagnose.ps1`.
- **Smart reminder & focus controls (opt-in / progressive disclosure):**
  - **Pending repeat nudge (`repeatPendingSec`):** configurable gentle reminder for unanswered approvals and needs-input prompts (capped at 3 repeats, auto-cancels on decision, reply, or focus return) with optional single metadata-only away Webhook escalation.
  - **Weekday quiet schedule (`quietDays`) & in-settings Quick Snooze:** day-of-week quiet hours with midnight-crossing previous-day anchoring, plus one-click **`15m` / `30m` / `1h` / `2h`** Quick Snooze directly inside the Quiet & Rules tab.
  - **Persistent workspace-level mute (`mutedWorkspaces`):** one-click workspace group mute (cap 50, offline workspace management, strictly local-only — never exported in config backups or leaked in diagnostics).
  - **Per-type test notification, live TTS audition & Webhook telemetry strip:** choose any notification type (`success`, read-only `approval` demo, `needs-input`, `error`, `idle`) to test, audition TTS voice and speech rate live across Windows/macOS/Linux, and view a calm live non-sensitive Webhook telemetry strip (`Sent` / `Failed` / `Dropped` / `Retries`) in Settings.
- **Extended Webhook v2 & rich cards:** rich card payload format (`payloadFormat: 'card'` for Feishu, DingTalk, WeCom, Discord and Slack — strictly redacted structural metadata, never raw chat or command text), per-event-kind Webhook filter (`webhookKinds`), independent quiet-hours Webhook policy (`webhookQuietPolicy`: `follow-local` / `allow-urgent` / `allow-all` / `block-all`), preserve-stored custom header patching, live `generic` JSON template preview, per-retry HMAC-SHA256 signing, and deadlock-free cancellation.
- **Stronger diagnostic scrubbing & release metadata gates:** `health.js` removes JSON-quoted Webhook keys (`"webhookSecret"`, `"webhookUrl"`, `"customHeaders"`, etc.), `webhookUrl=` / `webhookUrl:` and query-string credentials (`access_key`, `client_secret`, `x-api-key`), `Cookie` / `Set-Cookie` values, custom Webhook URLs (`ntfy.sh` and opaque long-path endpoints), UNC paths (`\\server\Users\<name>`), Windows user names containing spaces, `/root/...` and `~/...` paths; `release-check.mjs` enforces `PACKS`/`STRINGS` value equality, capability-claim truthfulness (M1), issue-template version pins (M2), marketplace listing consistency (M3), current `## [version]` CHANGELOG heading (M6), `screenshots.json` validity (M8) and secret-redaction contracts; `verify-tarball.mjs` verifies tarball/manifest version and name equality, `engines.dsh === '>=0.3.0-rc.1'`, public repository URL and clean manifest hygiene.
- **Safer diagnostics and troubleshooting guidance:** panic-free time formatter, whitelisted safe troubleshooting fields, guided `#3`/`#4` cards covering `os_disabled_user` / `os_toasts_off` / `os_disabled_unknown`, `clickEnabled === false`, `dsh_open_target_missing` and `wscript_missing`, and single-request `/report` response (`text` + `url`) for one-click scrubbed report copy.

### Changed
- **Modular client & route architecture:** extracted the browser client into `src/client/**` with a zero-dependency deterministic bundler (`node tools/build-client.mjs --check`), split `routes.js` into 5 focused domain modules under `routes/*.js`, and hardened recursive tarball/packaging and privacy gates in `tools/release-check.mjs` and `tools/verify-tarball.mjs`.
- **Six-language parity & dynamic showcase:** exact i18n parity expanded to **Host 306 keys × 6 langs** and **Client 612 keys × 6 langs** (`i18n.js` + native `i18n-packs.js`, 0 monkey-patching; Traditional Chinese standardized on `去識別化`); `tools/generate-showcase.mjs` reads version dynamically from `package.json`, removes the stray Chinese label from English Card 4, and refreshes all 10 `2560×1440` showcase screenshots for `0.7.4`.
- **Client UI resilience:** real React `SettingsErrorBoundary`, single-flight config write coordinator (eliminating 409 save races), filtered History v2 JSON/Markdown export, and smooth draft-on-edit numeric inputs.
- **Release pins, 6-language READMEs & listing:** all manifests, issue templates, six public READMEs, `package.publish.json`, and `docs/MARKETPLACE-LISTING-0.7.4.yml` now target `0.7.4` with consistent opt-in metadata-only away Webhook wording.

### Fixed
- **Tri-platform native reliability:**
  - **macOS:** Apple Silicon Homebrew absolute-path resolution + `osascript` auto-fallback and Sonoma/Sequoia TCC handling; notification `-group` folding without useless `dshnotify://` tokens; restored notifier imports for hook-less `/pick-audio`; custom-audio failures fall back without duplicate chimes.
  - **Linux:** `DBUS_SESSION_BUS_ADDRESS` injection, `WIN_TO_LINUX_SOUND` mapping, `xdg-open dsh://open`, desktop-ordered DND and `TTS_VOICE`, `gdbus monitor` retry backoff after initial spawn failure, POSIX temp-dir action paths without the Windows per-second file-action watcher, and per-delivery Web fallback on transient GUI errors.
  - **Windows:** `play-file.ps1` `#`/`%` URI encoding fix and `-Volume 0` fast-exit, `preview-sound.ps1 -Volume`, Win11 Issue #5 regfix loop stop, instant focus `/navigate` poll, 8-format audio picker, non-blocking DND first-enable, normal stale watchdog window after first valid output, and longer startup threshold for slow custom audio.
- **Host routes & Webhook lifecycle:** strict numeric `minutes` validation on `/snooze`, `/repair` timeout cleanup, immediate `clear()`/`dispose()` abort of in-flight Webhook HTTP requests and pre-aborted signal short-circuit.
- **Corrected capability wording & CI coverage:** published manifest, CHANGELOG and marketplace listing consistently state **opt-in Windows/Linux in-toast approval actions** (macOS delivers native banners, audio/TTS, Focus DND and click-to-open via optional `terminal-notifier`, but does not implement in-toast approval buttons); pure client tests (`settings-render.test.mjs`, `p0p1-client-ux.test.mjs`, `i18n-client.test.mjs`) run across Linux/macOS CI instead of being misclassified as Windows-only.

## [0.7.3] - 2026-12-27

### Added
- **Tri-platform native depth:** Windows delivery hardening (`preview-sound.ps1`, `play-file.ps1`, `notify-action-handler.ps1`, `speak.ps1 -Rate`, `diagnose.ps1` host-vs-own AUMID parsing, `system-dnd.js` real parent `StartTime` with clock-jump fail-open); macOS capability probing (`probeMacosCapabilities`), TCC-aware DND probing, `terminal-notifier -activate`, read-only frontmost probe, picker TCC error classification and `say -r`; Linux D-Bus capability probing (`probeLinuxCapabilities`), rich hints/icon/localized `openLabel`, unlimited daemon self-heal (`degraded`, `SIGKILL`), multi-DE DND chain, `qarma`, `previewLinuxSound`, `listLinuxVoices`, `ttsRate` and **opt-in L8 D-Bus approval actions** (off by default, never calls `ctx.approval.decide/request`).
- **Extended Webhook v2 and unified `webhook-contract.js`:** single-source SSRF contract shared by settings, sender and tests; bounded retries (`maxRetries=2`, `300ms`/`900ms` backoff, `Retry-After` cap, `dispose()`); `dropped` observability; non-signing secret decoupling; up to 8 safe custom request headers with a forbidden/hop-by-hop blacklist; JSON-escaped custom template for `generic`; non-sensitive telemetry (`createWebhookTelemetry`); strict stripping of all 5 Webhook sensitive keys.
- **History v2:** `SCHEMA_VERSION=2` with v1 migration, stable unique `id`, `dropped` status, single-item `remove`, filtered `list` and sanitized `exportEntries`.
- **Speech rate `ttsRate` (`0.5`–`2.0`) and 8 audio formats:** `.wav`, `.mp3`, `.m4a`, `.wma`, `.aac`, `.flac`, `.ogg`, `.opus` across platforms.
- **OS-adaptive 4-tab settings and platform capability strip:** Linux L8 approval gating, Extended Webhook v2 collapsible panel, History v2 pills and sanitized export, guided `#3`/`#4` troubleshooting cards with one-click copy scrubbed diagnostic report, ARIA `tablist`, `:focus-visible` and `prefers-reduced-motion`.
- **Cross-platform health and scrubbed diagnostics:** `health.js` degradation across platforms, `errorTail` and POSIX path scrubbing, 6-language keys (288 host + 458 client) with full symmetry.
- **Permanent anti-regression release gates and CI:** 4 gates in `release-check.mjs` (6-language parity, CSS redline, privacy contract, docs truthfulness); `verify-tarball.mjs` embeds the 6-language parity and CSS redline gates and adds its own isolated tarball checks; self-contained `tests/linux-dbus-e2e.test.mjs` and headless Ubuntu `dbus-run-session` E2E CI plus expanded macOS read-only smoke.

### Changed
- **Host modularization:** `approval-flow.js` (818 lines), `routes.js` (1,607 lines, 24 HTTP routes uniformly guarded) and `delivery.js` (617 lines) extracted from `index.js` (`apply()` reduced from 3,130 to 817 lines) with identical exports/`__test` surface; both manifests align at 46 `files` entries and 50 tarball files.
- **Six-language public READMEs synced for `0.7.3`:** updated install pins to `0.7.3`, added localized hero showcase links (`01-hero-overview-zh.png`, `-zh-TW.png`, `-ja.png`, `-ko.png`, `-ru.png`) and grounded tri-platform, Webhook v2, History v2 and UI highlights in all six languages.
- **Published manifest (`package.publish.json`) description refreshed for `0.7.3`:** OS-adaptive 4-tab settings, Extended Webhook v2, History v2, `ttsRate`, 8 audio formats, opt-in Windows/Linux in-toast approval actions and guided diagnostics.
- **Refreshed showcase screenshots:** five Showcase PNGs updated for the `0.7.3` tri-platform feature set.

### Fixed
- **Privacy hardening:** `errorTail` and POSIX paths are scrubbed from health diagnostics and copied diagnostic reports; all 5 Webhook sensitive/custom keys are strictly stripped from config backups/exports/imports and diagnostic reports.
- **Windows:** audio preview failures return exit code 3; PS 5.1 playback state and `.ogg`/`.opus` codec errors are handled; action handler tokens enforce case-insensitive matching and length `16..128`; DND probe uses the real parent `StartTime` and fails open on clock jumps.
- **Muted-approval leak:** fixed `pendingApprovals` leakage when approval notifications are muted.
- **macOS/Linux:** macOS picker TCC errors are classified and 8 audio suffixes supported; Linux daemon self-heal is unbounded with `degraded`/`SIGKILL` state instead of giving up permanently.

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

[Unreleased]: https://github.com/chaot363/dsh-notification-focus/compare/v0.7.6...HEAD
[0.7.6]: https://github.com/chaot363/dsh-notification-focus/compare/v0.7.5...v0.7.6
[0.7.5]: https://github.com/chaot363/dsh-notification-focus/compare/v0.7.4...v0.7.5
[0.7.4]: https://github.com/chaot363/dsh-notification-focus/compare/v0.7.3...v0.7.4
[0.7.3]: https://github.com/chaot363/dsh-notification-focus/compare/v0.7.2...v0.7.3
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
