# dsh-notification-focus

[![npm version](https://img.shields.io/npm/v/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![npm monthly downloads](https://img.shields.io/npm/dm/dsh-notification-focus)](https://www.npmjs.com/package/dsh-notification-focus)
[![DSH Desktop](https://img.shields.io/badge/DSH%20Desktop-%3E%3D0.3.0--rc.1-5B21B6)](https://github.com/chaot363/dsh-notification-focus)
![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-4B5563)
![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
[![MIT License](https://img.shields.io/badge/license-MIT-blue)](https://github.com/chaot363/dsh-notification-focus/blob/main/LICENSE)
[![tests](https://github.com/chaot363/dsh-notification-focus/actions/workflows/ci.yml/badge.svg)](https://github.com/chaot363/dsh-notification-focus/actions/workflows/ci.yml)
![6 Languages](https://img.shields.io/badge/6%20Languages-EN%20%7C%20%E7%AE%80%E4%B8%AD%20%7C%20%E7%B9%81%E4%B8%AD%20%7C%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%7C%20%E9%9F%A9%EA%B5%AD%EC%96%B4%20%7C%20%D0%A0%D1%83%D1%81%D1%81%D0%BA%D0%B8%D0%B9-4B5563)

**DSH Desktop과 DSH Web 모두에서 동작하는 집중 인식 알림 — 화면을 보고 있을 때는 조용히, 다른 창으로 전환하면 즉시 알려 승인 요청·질문·작업 완료를 놓치지 않습니다.**
- **데스크톱 & 웹 통합 지원:** Windows 네이티브 WinRT toast, macOS(`terminal-notifier` / `osascript`) 및 Linux Freedesktop D-Bus 네이티브 알림과 더불어, DSH Web 브라우저 알림 및 켜고 끌 수 있는 **`🔔 / ✅ (N)` 탭 제목·App Badge**를 제공합니다.
- **실전 워크플로 중심:** 실시간 TTS 음성 안내(`0.5×–2.0×`), 집중 인식 조용한 시간, **12개 템플릿 메타데이터 전용 자리 비움 Webhook**(`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`, `Telegram`, `ServerChan`, `PushPlus`, `Gotify`), **Windows / Linux 선택형 알림 내 승인**(macOS는 네이티브 알림 + TTS + Webhook 제공).

> **기본 외부 네트워크 호출 0회 & 관리자 권한 불필요:** **DSH Desktop 0.3 / 0.4**(`engines.dsh >=0.3.0-rc.1`) 및 **DSH Web**과 호환되며, 외부 HTTPS 요청은 자리 비움 Webhook을 명시적으로 켜고 설정한 경우에만 발생합니다(기본 OFF).

[English](https://github.com/chaot363/dsh-notification-focus/blob/main/README.md#english) | [简体中文](https://github.com/chaot363/dsh-notification-focus/blob/main/README.md#简体中文) | [繁體中文](./README.zh-TW.md) | [日本語](./README.ja.md) | [한국어](#한국어) | [Русский](./README.ru.md)

문서: [보안 정책](./SECURITY.md) · [기여 안내](./CONTRIBUTING.md) · [변경 기록](./CHANGELOG.md)

---

## 한국어

DSH Desktop을 위한 크로스 플랫폼 집중 인식 알림입니다. 언제 조용해야 할지 알고 있죠. Windows는 네이티브 WinRT toast, macOS와 Linux는 네이티브 알림, DSH Web·헤드리스·원격 세션은 브라우저 알림으로 폴백합니다. 네 가지 이벤트와 선택 가능한 유휴 알림, 6개 언어, 집중 인식, Windows 클릭 이동(macOS는 선택형 `terminal-notifier`로 클릭 포커스), 소리 및 음성 읽기, 세션별·작업 공간별 음소거, 그리고 기기를 떠나지 않는 로컬 기록을 제공합니다.

### 스크린샷

![DSH Notification Focus 개요: Windows, macOS, Linux, Web 네이티브 알림](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/01-hero-overview-ko.png)

| 6개 언어 전환 · 다크/라이트 테마 | 빠른 프리셋과 오디오 스튜디오 |
|:---:|:---:|
| ![6개 언어 표시 언어 전환기와 다크·라이트 DSH 설정 화면](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/02-multilingual-themes.png) | ![빠른 프리셋, 유형별 소리 미리듣기, 볼륨 슬라이더, 사용자 지정 오디오 선택, TTS](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/03-smart-presets-audio.png) |
| **집중 인식과 스마트 음소거** | **로컬 기록과 크로스 플랫폼 엔진** |
| ![집중 중 억제, DND·음소거 시간대, 작업 공간 음소거, 선택형 알림 내 승인 흐름](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/04-approval-focus-dnd.png) | ![필터 칩이 있는 로컬 알림 기록과 4개 플랫폼 전달 매트릭스](https://raw.githubusercontent.com/chaot363/dsh-notification-focus/main/assets/screenshots/05-history-crossplatform.png) |

*실제 플러그인 기능을 설명하는 쇼케이스 카드입니다(OS 원본 스크린샷이 아닙니다).*

### 플랫폼 지원 매트릭스

| 플랫폼 | 전달 방식 | 주요 기능 | 검증 참고 |
|---|---|---|---|
| **Windows 10/11 (DSH Desktop)** | 네이티브 **WinRT Toast** 알림(Host) | 4가지 알림 유형 + 유휴 알림; 알림 내 **거절 / DSH에서 확인**, 선택형·인자 바인딩 **한 번만 승인**; TTS(`speak.ps1`, `ttsRate` 0.5×–2.0×); `Browse…`로 선택하는 사용자 지정 오디오(8개 형식; `.ogg`/`.opus` 재생은 설치된 시스템 코덱에 따라 달라지며 `.wav`/`.mp3`/`.m4a`는 바로 재생); 0–100% 볼륨 슬라이더; Windows DND 게이트; AUMID 및 클릭 이동 | **플래그십 — 실기기 전 항목 검증 완료** |
| **macOS (DSH Desktop)** | **`terminal-notifier`**(선택형, 우선) 또는 내장 **`osascript`** 폴백을 통한 네이티브 알림(Host) | 4가지 알림 유형 + 유휴 알림; 내장 `osascript`는 **클릭 이동 미지원**, 선택형 `terminal-notifier`가 클릭 포커스(`-activate`)를 추가; **`afplay`** 로컬 오디오와 볼륨(8개 형식); **`say`** TTS와 `ttsRate`; 네이티브 **`choose file`** 선택기; Focus / DND 프로빙(`Assertions.json` + `defaults` 폴백, fail-open); 헤드리스이거나 백엔드가 없을 때 **Web 알림**으로 자동 폴백 | macOS GitHub Actions CI 작업으로 검증; 실기기 스모크 테스트는 비 macOS에서 자동 건너뜀 |
| **Linux (DSH Desktop / Server)** | `gdbus`(`org.freedesktop.Notifications`) 또는 `notify-send`를 통한 네이티브 **Freedesktop** 알림(Host) | 4가지 알림 유형 + 유휴 알림; 긴급도 수준, `replaces_id` 병합; 선택형 **L8 D-Bus 승인 동작**(기본 OFF, 데몬 `actions` 기능 필요); PipeWire / PulseAudio 로컬 오디오(`pw-play` / `paplay` / `ffplay` / `aplay`); **`spd-say` / `espeak-ng` / `espeak`** TTS와 `ttsRate`; 네이티브 **`zenity` / `kdialog`** 선택기(8개 형식); fail-open DND 프로빙(GNOME / dunst / KDE); 헤드리스/원격 환경에서는 Web 알림으로 자동 폴백 | 크로스 플랫폼 CI(`ubuntu-latest`, `dbus` / `libnotify-bin` / `libglib2.0-bin` 설치)와 실제 Ubuntu VPS E2E로 검증. **Wayland의 창 포커스 가져오기는 데스크톱 컴포지터 정책에 따라 달라집니다** |
| **DSH Web / 모든 OS 폴백** | 표준 브라우저 **`Notification` API** + Web Audio 차임 | 네이티브 백엔드를 쓸 수 없을 때(헤드리스, 원격, 미지원 OS) 자동 폴백; 비활성 탭 제목 마커(`🔔` / `✅`), App Badge, Web Audio 차임; 서명되지 않은 네이티브 헬퍼 바이너리 불필요 | 3개 플랫폼 GitHub Actions CI(`windows-latest`, `macos-latest`, `ubuntu-latest`)로 보호 |

### 기능

**집중 인식 네이티브 알림**

- 네 가지 이벤트: **작업 완료**, **승인 필요**, **입력 대기**, **오류** — 그리고 한 턴이 끝났는데 돌아오지 않을 때 한 번 알리는 선택형 **유휴 알림**.
- 활성 세션을 이미 보고 있을 때는 알림을 억제하고, 다른 창으로 이동했거나 집중 상태를 알 수 없을 때는 평소처럼 알립니다. 「집중 중에도 항상 알림」 스위치도 있습니다.
- 세 줄로 정리된 문구: 상태 제목, 세션 이름, 그리고 완료 시 **짧고 정제된 응답 발췌문만** 표시합니다(최대 140개 유니코드 코드포인트. 이모지, Markdown 강조 기호, 잘못된 XML 문자를 제거). 전체 원문 대화가 아니며, 이 짧은 발췌문 밖의 민감 정보 탈취 방지를 보장하지도 않습니다. 자격 증명을 요약 대상 텍스트에 적지 마세요.

**하나의 설정으로 크로스 플랫폼 네이티브 전달**

- **Windows:** AUMID, 알림 내 버튼, 클릭 이동을 갖춘 네이티브 WinRT toast.
- **macOS:** 선택형 `terminal-notifier` 또는 내장 `osascript` 폴백 네이티브 전달. `afplay` 오디오, `say` 음성, `osascript` `choose file` 선택기, fail-open Focus DND 프로빙 지원. 내장 `osascript`는 **클릭 이동을 지원하지 않으며**, 선택형 `terminal-notifier`가 클릭 포커스(`-activate`)를 추가합니다.
- **Linux:** `gdbus` / `notify-send` 기반 네이티브 Freedesktop D-Bus 알림. PipeWire / PulseAudio 재생, `spd-say` / `espeak-ng` / `espeak` TTS, `zenity` / `kdialog` 선택기, fail-open GNOME / dunst / KDE DND 프로빙 지원. 선택형 **L8 D-Bus 승인 동작**(기본 OFF)은 알림 데몬이 `actions` 기능을 선언할 때만 활성화됩니다.
- **모든 OS / DSH Web 폴백:** 브라우저 `Notification` API + Web Audio 차임, 비활성 탭 제목 마커(`🔔` / `✅`), App Badge. 헤드리스이거나 네이티브 백엔드가 없을 때 자동으로 사용됩니다. `DSH_NOTIFICATION_CHANNEL`(`auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web`)로 지정할 수 있습니다.

**6개 언어의 UI 및 알림**

- English, 简体中文, 繁體中文, 日本語, 한국어, Русский.
- DSH 언어를 자동으로 따르거나 설정에서 직접 선택할 수 있습니다. 설정 화면과 알림 문구에 같은 언어가 적용됩니다.

**클릭으로 이동 & 선택형 알림 내 승인 동작**

- 알림 본문을 클릭해 정확한 DSH 세션으로 이동하는 기능은 **Windows WinRT**에서만 제공됩니다. macOS의 내장 `osascript` 백엔드는 **클릭 이동이 없으며**, 선택형 `terminal-notifier`가 클릭 포커스(`-activate`)를 추가합니다. **`clickEnabled` 기본값은 `true`**이며 언제든 끌 수 있습니다.
- 승인 알림에 **거절 / DSH에서 확인** 버튼을 표시할 수 있습니다(`approvalButtons` 기본값은 `false`, 선택적 활성화). Linux에서는 선택형 L8 D-Bus 승인 동작이며 기본 OFF, 데몬의 `actions` 기능이 전제입니다.
- **한 번만 승인**은 고급 선택 기능이며 **`approveEnabled` 기본값은 `false`**입니다. 실제 명령 미리보기가 있을 때만 나타나며, 실제 도구 호출과 그 인자에 묶인 1회용·최대 120초 토큰을 사용합니다. **`ctx.approval.decide` 또는 `ctx.approval.request`는 호출하지 않습니다.** DSH 앱 내 승인 카드가 여전히 공식 승인 경로입니다. 거절 토큰 역시 1회용이며 유효기간은 30분입니다.

**소리, TTS, 시스템 방해 금지 연동**

- 이벤트별로 Windows 기본 소리 8종 + 무음(총 9개 선택지)을 제공하며 선택 즉시 미리 들어볼 수 있습니다. macOS와 Linux도 **로컬 오디오 8개 형식**을 지원합니다.
- 이벤트별로 로컬 오디오 파일 지정 가능: **`.wav`, `.mp3`, `.m4a`, `.wma`, `.aac`, `.flac`, `.ogg`, `.opus`**(8개 형식, 파일당 25 MB 이하). `.wav` / `.mp3` / `.m4a`는 바로 재생되며, Windows에서 `.ogg` / `.opus` 재생은 설치된 시스템 코덱에 따라 달라집니다. Windows는 네이티브 **`Browse…`**, macOS는 **`choose file`**(`osascript`), Linux는 **`zenity` / `kdialog`**로 선택합니다.
- 요약을 읽어주는 TTS와 음성·속도 **`ttsRate`**(**0.5×–2.0×**, 기본 1.0×) 조정 기능: Windows SAPI, macOS **`say`**(음성·속도 선택), Linux **`spd-say` / `espeak-ng` / `espeak`**. 음성과 사용자 지정 소리를 함께 켜면 음성만 재생됩니다.
- 선택 사항: 시스템 방해 금지가 켜져 있을 때 음성과 사용자 지정 소리를 음소거(기본 OFF. 시스템 상태를 읽을 수 없으면 fail-open으로 정상 재생). Windows는 집중 지원/DND 상태, macOS는 Focus/DND(`~/Library/DoNotDisturb/DB/Assertions.json`, `defaults` 폴백), Linux는 GNOME / dunst / KDE를 프로빙합니다. 알림 자체는 영향을 받지 않으며, **승인 알림은 이 오디오 음소거에서 제외**되어 방해 금지 중에도 소리가 나므로 대기 중인 승인을 놓치지 않습니다.

**세션·작업 공간별 음소거 + 로컬 기록**

- 세션은 작업 공간별로 묶이며 작업 공간 이름이나 세션 이름으로 검색할 수 있습니다. 개별 세션 🔕 또는 그룹 전체를 음소거하고 같은 방법으로 복원할 수 있습니다(최대 200개 세션).
- 현재 세션 이름을 변경해 DSH에 다시 쓸 수 있습니다(80바이트 제한).
- 음소거 시간대는 `HH:mm` 형식이며 자정을 넘는 범위(예: `22:00–07:00`)도 지원합니다.
- **History v2** 로컬 기록에는 알림 요약만 저장됩니다(최대 200건 / 7일 보관, 목록에는 최근 20건 표시): 안정적인 항목 ID, 전달 결과 **`result`** 배지와 Webhook **`dropped`** 배지, 새로고침, 개별 삭제, 유형/세션/Webhook 결과별 필터와 검색, 허용 목록 필드만 포함하는 무해화 JSON 내보내기(URL, 자격 증명, 세션 본문은 절대 포함하지 않음).

**관리자 권한 불필요·기본 외부 네트워크 없는 개인정보 및 진단**

- 관리자 권한이 필요 없고, **기본적으로 외부 네트워크 호출은 0회이며 Webhook을 명시적으로 켜고 설정했을 때만 외부 HTTPS 요청이 발생합니다**, npm 런타임 의존성도 0개입니다. DSH 알림 ID가 이미 있으면 재사용하고, 플러그인이 직접 등록해야 할 때는 `HKCU`에만 씁니다(시작 메뉴 바로가기 및 설치 표식 포함). `DSH_NOTIFICATION_NO_AUTOREG=1`로 자동 등록을 끌 수 있습니다.
- Windows 전역 알림 스위치가 꺼져 있으면, 한 번도 성공적으로 전달된 적이 없고 자동 수리도 하지 않은 첫 설치 때만 한 번 켭니다. 이후에는 설정 화면의 버튼으로만 가능합니다.
- 기본적으로 유일한 `fetch` 대상은 DSH 자체 로컬 플러그인 라우트(동일 출처)입니다. 유일한 명시적 선택 예외는 **자리 비움 메타데이터 Webhook**(기본 OFF)으로, 12개 템플릿(`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`, `Telegram`, `ServerChan`, `PushPlus`, `Gotify`), 3개 트리거(`away`, `urgent`, `always`), 단일 소스 공개 HTTPS + SSRF 계약(`webhook-contract.js`, `redirect: 'error'`), 유한 재시도/백오프(`Retry-After` 존중), **`dropped`** 관측성(큐 가득 참/정리를 기록과 원격 측정에 기록), 선택형 안전 사용자 지정 헤더(최대 8개, 금지/홉바이홉 이름 거부)와 `generic` 템플릿 전용 사용자 지정 JSON 템플릿, 비민감 원격 측정 카운터, URL 입력 마스킹, **Webhook 테스트** 버튼을 제공합니다. 외부 Webhook은 **정리된 구조 메타데이터**(이벤트 유형, 세션 제목, 턴 소요 시간/도구 횟수, 타임스탬프)만 전송하며 **AI 답변 텍스트, 채팅 내용, 승인 명령 미리보기, 원시 오류 메시지는 절대 보내지 않습니다**. 일반적인 토큰/시크릿 패턴은 전송 전에 `***`로 자동 마스킹됩니다. 일반 텍스트/리치 카드 페이로드(카드는 Feishu / DingTalk / WeCom / Discord / Slack용이며 메타데이터만 포함), 이벤트 유형별 필터(`success` / `approval` / `needs-input` / `error` / `idle`), 독립적인 음소거 시간대 정책(`follow-local` / `allow-urgent` / `allow-all` / `block-all`)을 지원합니다. 5개 Webhook 민감/사용자 지정 필드 모두 —— **`webhookUrl`, `webhookEnabled`, `webhookSecret`, `webhookCustomHeaders`, `webhookCustomTemplate`**(주소, 스위치, 서명 시크릿, 사용자 지정 헤더, 사용자 지정 JSON 템플릿) —— 가 **설정 백업/내보내기/가져오기와 진단 보고서**에서 자동으로 제거됩니다.
- 설정과 설치 표식은 플랫폼 상태 폴더(Windows `%LOCALAPPDATA%\dsh-notification`, macOS `~/Library/Application Support/dsh-notification`, Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`)에 저장되며, 기록은 Windows에서는 같은 폴더, macOS/Linux에서는 `$XDG_DATA_HOME/dsh-notification/`(기본 `~/.local/share/dsh-notification/`)에 저장됩니다. 전달 스크립트와 로그는 임시 폴더로 제한됩니다. Windows 레지스트리 쓰기는 `HKCU`만이며 macOS와 Linux는 레지스트리를 쓰지 않습니다.
- 설정 화면의 원클릭 상태 확인, `#3`/`#4`용 **안내형 문제 해결 카드**와 원클릭 **무해화 진단 보고서 복사** 버튼(Windows/POSIX 개인 경로 `/Users/<name>`·`/home/<name>`, `errorTail`, 알림 본문, 세션 id, 모든 Webhook 자격 증명/헤더/템플릿 제거), 수동 수집용 `diagnose.ps1` 동봉.

**두 개의 진입점, 하나의 설정** — 사이드바의 설정 → 알림, 그리고 플러그인 상세 페이지에 포함된 양식. 변경 사항은 자동 저장됩니다.

**워크플로, 오디오 및 전달 개선**

- **빠른 프리셋과 접을 수 있는 고급 설정:** **표준**, **항상 알림**, **승인만** 프리셋을 한 번에 적용해 관련 스위치를 일관되게 설정합니다. 고급 설정 섹션은 접을 수 있어 화면이 깔끔합니다.
- **네이티브 오디오 선택기 및 볼륨 슬라이더:** Windows는 `Browse…`, macOS는 `choose file`(`osascript`), Linux는 `zenity` / `kdialog`로 사용자 지정 오디오 파일을 고를 수 있고, 볼륨은 **`0–100%`** 슬라이더와 즉시 미리듣기를 지원합니다.
- **비활성 탭 제목 마커, App Badge, 전달 실패 상태 칩:** DSH 페이지가 비활성 상태일 때 탭 제목에 `🔔` / `✅` 마커를 표시하고 App Badge가 대기 중인 개수를 추적합니다. 알림이 차단될 수 있으면 전달 실패 상태 칩으로 경고합니다.
- **풍부한 완료 알림 및 병합:** 완료 알림에 턴 소요 시간과 Top-3 도구 요약을 포함하며, `tag` / `group` toast 병합으로 중복 스택을 갱신된 알림으로 대체합니다.
- **기록 개선:** 전체 개수 표시, 행 내 원클릭 **복사**, 읽기 쉬운 세션 제목 기반 세션 필터 칩.
- **macOS 네이티브 전달:** `terminal-notifier` 우선·`osascript` 폴백, `afplay` 오디오와 볼륨, `say` 음성, `choose file` 선택기, fail-open Focus DND 프로빙, 헤드리스 시 자동 Web 폴백.
- **Linux TTS 및 네이티브 선택기:** `spd-say` / `espeak-ng` / `espeak` 음성과 `zenity` / `kdialog` 오디오 선택기를 Freedesktop D-Bus 전달, fail-open DND와 함께 제공합니다.
- **명시적 전달 채널:** `DSH_NOTIFICATION_CHANNEL`을 `auto` | `winrt` | `linux-freedesktop` | `macos-native` | `web`으로 지정할 수 있습니다(아래 환경 변수 레퍼런스 참조).

**0.7.6 하이라이트**

- **DSH `0.4.1-alpha.2` 네이티브 대응:** Computer Use(CUA) 조용한 창, 예약 작업 알림 모드 설정, 원격 Web 미러 알림 토글을 추가했습니다.
- **Webhook Pro 멀티 타겟 관리:** 설정 화면에서 최대 4개의 독립적인 자리 비움 메타데이터 전용 Webhook 대상을 직접 관리할 수 있으며(채널·워크스페이스별 라우팅, 활성화/비활성화, 테스트, 편집, 삭제, 도메인 마스킹 표시), 구성 내보내기 및 진단 보고서에 평문 자격 증명이 유출되지 않습니다.
- **라이트/다크 UI 정교화 및 스크롤 휠 조용한 시간 선택기:** 라이트·다크 테마 전반의 테두리 노이즈를 줄이고 모노크롬 오디오 페이더와 SVG 아이콘, 통합 4열 기록 KPI 바, '매일' 칩이 포함된 2열 스크롤 휠 조용한 시간 선택기, 단위 포함 숫자 입력창, 6개 언어 자연스러운 문구로 다듬었습니다.
- **즉시 열기 및 유휴 CPU 0.0% 성능:** Electron 렌더러/GPU 유휴 애니메이션을 제거하고(`backdrop-filter` 및 `infinite` 애니메이션 없음), 논블로킹 콜드 `/status?fast=1`, 탭·TTS 음성 목록·기록 지연 로딩, 0ms 웜 재열기 하이드레이션 캐시를 적용했습니다.

**0.7.5 하이라이트**

- **멀티 Webhook 라우팅(최대 4개 대상, 12개 템플릿):** 독립적인 메타데이터 전용 HTTPS 대상(`webhookTargets`)을 최대 4개까지 12개 템플릿(`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`, `Telegram`, `ServerChan`, `PushPlus`, `Gotify`)으로 구성할 수 있으며, 대상별 템플릿·트리거·이벤트 필터·조용한 시간 정책·리치 카드·쓰기 전용 HMAC-SHA256 서명 시크릿·사용자 지정 헤더를 지원합니다(백업과 진단에서 엄격히 제거되며 원본 대화·명령 텍스트는 전송하지 않습니다).
- **버스트 요약 병합(`digestWindowSec`):** 선택형 `0`(끄기) 또는 `5..60`초 창으로 짧은 시간에 몰리는 완료·오류·유휴 알림을 하나로 묶어 전달하되, 승인(`approval`)과 입력 대기(`needs-input`)는 항상 즉시 우회하여 지연시키지 않습니다.
- **Windows / Linux 자동 알림 정리(`autoDismissToasts`):** 승인이 처리되거나 세션으로 포커스가 돌아오면 오래된 데스크톱 알림을 자동으로 지웁니다(Windows 순수 ASCII `dismiss-toast.ps1`, Linux D-Bus `CloseNotification`; macOS는 네이티브 알림 + TTS + Webhook을 제공하며 알림 내 승인 버튼 및 자동 정리는 지원하지 않습니다).
- **로컬 7일 인사이트, 무해화 Markdown 내보내기 및 워크스페이스 우선순위 규칙:** 로컬 기록 기반 7일 KPI 스트립(`GET /history/insights?days=7`, 승인 응답 시간 중앙값 포함, 외부 텔레메트리 없음), 무해화 Markdown 내보내기(`GET /history/export?format=md`), 워크스페이스별 `muted` / `urgent-only` / `always-notify` 규칙(`workspaceRules`, 로컬 전용), 모듈형 `src/client/**` 번들러 및 5모듈 `routes/*.js` 아키텍처.
- **DSH 0.4.x 네이티브 지원 및 보안 강화:** DSH 설정 사이드바의 네이티브 `settings.section.icon` 벨 SVG(`0.3.x` 안전 폴백), 소유자 전용 라우트 인가(비소유자 Remote/LiveShare 접근 시 `403`), `uiSession:sessionStatus` 재석 배지, `ja`/`ru` 내장 로캘 호환, CUA 수동 `user-questions/request` 관찰, `approval/policy: 'never'` 가드, 스케줄 백그라운드 제외, 쓰기 전용 `webhookSecret`(`hasWebhookSecret`), DNS 검증 포함 Webhook SSRF 보호, 그리고 로그·`toast-text.js`·`health.js`·`diagnose.ps1` 전반의 비밀 정보 마스킹 확장.
- **스마트 리마인더 및 집중 제어:** 보류 중인 승인/입력 대기에 대한 반복 알림(`repeatPendingSec`, 최대 3회, 결정/답변/포커스 복귀 시 자동 취소, 선택형 1회 메타데이터 전용 자리 비움 Webhook 에스컬레이션), 요일별 조용한 시간(`quietDays`, 자정 걸침 지원) 및 **조용한 시간 및 규칙** 탭의 **빠른 스누즈**(`15m/30m/1h/2h`), 영구 워크스페이스 단위 음소거(`mutedWorkspaces`, 최대 50개, 오프라인 관리 지원, 로컬 전용), 유형별 테스트 알림(`success`, 읽기 전용 `approval` 데모, `needs-input`, `error`, `idle`), Windows/macOS/Linux 실시간 TTS 음성·속도 미리듣기, 설정 화면 내 실시간 비민감 Webhook 원격 측정 스트립(`Sent/Failed/Dropped/Retries`).
- **Webhook v2 리치 카드 및 페이로드 제어:** 메타데이터 전용 리치 카드(`payloadFormat: 'card'`, Feishu / DingTalk / WeCom / Discord / Slack 지원), 이벤트 유형별 필터(`webhookKinds`), 독립적인 조용한 시간 정책(`webhookQuietPolicy`), 저장된 사용자 지정 헤더 보존 패치, `generic` JSON 템플릿 실시간 미리보기, 재시도별 HMAC 서명, 데드락 없는 취소 처리.
- **3개 플랫폼 안정성 및 UI 개선:** macOS Apple Silicon Homebrew 경로 해석 + `osascript` 자동 폴백 및 Sonoma/Sequoia TCC 처리; Linux `DBUS_SESSION_BUS_ADDRESS` 주입, `WIN_TO_LINUX_SOUND` 매핑, `xdg-open dsh://open`, DE 우선순위 DND 및 `TTS_VOICE`; Windows `play-file.ps1` `#`/`%` URI 수정, `-Volume 0` 빠른 종료, `preview-sound.ps1 -Volume`, Win11 Issue #5 레지스트리 복구 루프 중단, 즉시 포커스 `/navigate` 폴링; React `SettingsErrorBoundary`, 단일 플라이트 설정 쓰기 조정기, 필터링된 History v2 내보내기, 부드러운 숫자 입력, 완전한 6개 언어 대칭(네이티브 `i18n-packs.js`, Host 306키 + Client 612키).

**0.7.3 하이라이트**

- **3개 플랫폼 네이티브 심화:** Windows 전달 스크립트 강화(`preview-sound.ps1`, `play-file.ps1`, `notify-action-handler.ps1`, `system-dnd.js` 실제 부모 `StartTime` 및 시계 점프 fail-open, `diagnose.ps1` host-vs-own AUMID 파싱, `speak.ps1 -Rate`); macOS TCC 인식 DND 프로빙, `terminal-notifier -activate`, 읽기 전용 최전면 앱 프로빙, 기능 프로빙 및 `say -r`; Linux D-Bus 기능 프로빙, 풍부한 힌트/아이콘/현지화된 `openLabel`, 제한 없는 데몬 자가 치유(`degraded` + `SIGKILL`), 다중 DE DND 체인, `qarma`, `previewLinuxSound` / `listLinuxVoices` / `ttsRate`, 그리고 **선택형 L8 D-Bus 승인 동작**(기본 OFF, `ctx.approval.decide/request`를 절대 호출하지 않음).
- **Extended Webhook v2 및 통합 `webhook-contract.js`:** 설정·전송·테스트가 단일 소스 SSRF 계약을 공유합니다. 유한 재시도(`maxRetries=2`, `300ms`/`900ms` 백오프, `Retry-After` 상한, `dispose()`), 큐 가득 참/정리의 **`dropped`** 관측성, 비서명 시크릿 분리, 금지/홉바이홉 블랙리스트가 있는 안전 사용자 지정 헤더 최대 8개, `generic` 전용 JSON 이스케이프 사용자 지정 템플릿, 비민감 원격 측정 카운터, 그리고 구성 백업/내보내기/가져오기 및 진단 보고서에서 Webhook의 5개 민감 키(`webhookUrl`, `webhookEnabled`, `webhookSecret`, `webhookCustomHeaders`, `webhookCustomTemplate`)를 엄격히 제거합니다.
- **History v2:** `SCHEMA_VERSION=2`와 v1 자동 마이그레이션, 안정적인 고유 `id`, `result` 전달 배지와 `dropped` 상태, 개별 `remove`, 필터 가능한 `list`, 허용 목록 필드만 포함하는 무해화 `exportEntries`.
- **P0 개인정보 보호 및 상태 확인 강화:** `errorTail`과 POSIX 경로(`/Users/<name>`, `/home/<name>`) 무해화, 크로스 플랫폼 `health.js` 저하 처리, `#3`/`#4` 안내형 문제 해결 카드 및 원클릭 **무해화 진단 보고서 복사** 버튼.
- **오디오 및 UI 다듬기:** `ttsRate`(**0.5×–2.0×**), 8개 사용자 지정 오디오 형식(`.ogg`/`.opus` 포함, Windows에서 `.ogg`/`.opus` 재생은 설치된 시스템 코덱에 따라 달라짐), OS 적응형 4탭 설정과 플랫폼 기능 스트립, ARIA `tablist` + `:focus-visible` + `prefers-reduced-motion`, 완전한 6개 언어 대칭(288 host + 458 client 키).
- **Host 모듈화 및 CI:** `index.js`에서 `approval-flow.js`, `routes.js`, `delivery.js`를 추출(24개 HTTP 경로 일괄 가드), 4개 영구 반회귀 릴리스 게이트, 헤드리스 Ubuntu `dbus-run-session` D-Bus E2E CI.
- **정확한 macOS 클릭 이동 설명:** 내장 `osascript`는 클릭 이동을 지원하지 않으며 선택형 `terminal-notifier`가 클릭 포커스 / `-activate`를 추가합니다.

**0.7.2 하이라이트**

- **DingTalk / Feishu Webhook 서명:** 선택형 `webhookSecret`(최대 512자, 제어 문자 불가)으로 DingTalk과 Feishu의 공식 HMAC-SHA256 서명을 지원합니다. 서명 시크릿 입력란은 해당 두 템플릿을 선택할 때만 표시되며, 시크릿은 내보내기·로그·진단 보고서에 절대 포함되지 않습니다(헬스 체크는 `, signed=yes`만 추가).
- **HTTP 200 애플리케이션 오류 코드 감지:** Webhook이 HTTP 200을 반환해도 응답 본문에 서비스 오류 코드(Feishu, DingTalk, WeCom)가 있으면 실패로 처리하며, 응답 본문 읽기는 요청 타임아웃과 경합합니다.
- **기록 Webhook 전달 상태 배지:** **기록 및 백업** 탭에서 각 기록 항목의 Webhook 전달 결과 배지(성공 / 실패 / 타임아웃)를 표시합니다.
- **Showcase 스크린샷 새로고침:** 5개의 16:9 Showcase 카드(`01-hero-overview` ~ `05-history-crossplatform`)를 새로 고쳐 오래된 "원격 휴대폰 푸시 없음" 문구를 제거하고 8개 템플릿 서명 Webhook과 기록 배지를 강조했습니다.
- **Host 모듈화 및 격리 tarball 검증:** `index.js`에서 동작 변경 없이 `gating-policy.js`, `toast-text.js`, `toast-script.js`를 추출했으며, 기여자는 `node tools/verify-tarball.mjs --build --clean`으로 발행 전 7개 항목 격리 검증을 실행할 수 있습니다.

**0.7.1 하이라이트**

- **4개 탭 설정 레이아웃:** **일반 및 알림**, **오디오 및 음성**, **조용한 시간 및 규칙**, **기록 및 백업**. 라이트/다크 표면 계층을 다듬었습니다.
- **최소 턴 시간 필터:** `minDurationSec`, 빠른 선택 `0s / 10s / 30s`, 완료 알림에만 적용됩니다.
- **휴대용 JSON 설정 내보내기 및 가져오기:** 변동성 스누즈 상태와 민감한 `webhookUrl` / `webhookEnabled` 필드를 제거합니다.
- **자리 비움 메타데이터 Webhook(기본 OFF):** 8개 템플릿(`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`), 3개 트리거(`away`, `urgent`, `always`), 엄격한 공개 HTTPS + SSRF 보호(`redirect: 'error'`), URL 입력 마스킹, **Webhook 테스트** 버튼을 제공하며 **원본 대화/모델 텍스트를 절대 전송하지 않습니다**.
- **macOS 네이티브 시스템 사운드:** 14개 내장 사운드, `say -v` 음성, 즉시 미리듣기.
- **Linux `ActionInvoked` 모니터:** Freedesktop D-Bus 알림을 클릭해 해당 세션으로 이동합니다.
- **선택형 DSH 0.4+ 하위 에이전트 오류 알림:** 하위 에이전트 오류만 알리고 정상 완료 시에는 조용합니다.
- **Windows 11 `DisabledForApplication` 진단 개선:** WPN과 HKCU 분석을 명확히 하고 설정으로 바로 가는 안내를 추가했습니다.

### 빠른 시작 (30초)

요구 사항: **DSH Desktop 0.3 / 0.4**(`>=0.3.0-rc.1`, `0.6.2`부터 0.2.x 미지원). **Windows 10/11**은 네이티브 WinRT toast, **macOS**는 `osascript` / `terminal-notifier` 기반 네이티브 알림(`afplay`, `say`, `choose file`, Focus DND), **Linux**는 Freedesktop 알림(`gdbus` / `notify-send`)에 PipeWire/PulseAudio, `spd-say` / `espeak-ng`, `zenity` / `kdialog`를 조합, **DSH Web**·헤드리스·원격 세션은 표준 브라우저 Notification API로 자동 폴백합니다. 관리자 권한이 필요 없습니다.

**CLI 빠른 설치:**

```powershell
dsh.cmd plugin add dsh-notification-focus@0.7.6
```

**또는 DSH UI에서 설치:**

1. DSH에서 **플러그인 → 플러그인 추가**를 열고 다음을 입력합니다:

```
dsh-notification-focus@0.7.6
```

> 버전을 반드시 고정하세요. DSH에 포함된 pnpm은 출시 후 최소 24시간의 유예 기간을 두므로, 방금 업데이트한 뒤 패키지 이름만 적으면 이전 버전이 설치될 수 있습니다. 설치 후 플러그인 페이지에서 버전을 확인하세요.

2. **DSH를 완전히 종료한 뒤 다시 시작합니다.**

3. **설정 → 「알림」**을 열고 상태 줄을 확인한 뒤 **테스트 알림 보내기**를 누릅니다:
   - 초록색은 ID가 등록되었고 마지막 전달 스크립트에 오류가 없었음을 뜻합니다(Windows가 실제로 표시했는지는 확인할 수 없습니다).
   - 노란색/빨간색은 원인을 바로 보여주고 **자동 수리**, **시스템 알림 켜기**, **다시 확인** 버튼을 제공합니다. 배너에서 Windows 알림 설정도 열 수 있습니다.
   - Windows에 실제로 표시되는지 알고 싶다면 테스트 알림을 보내는 것이 가장 직접적입니다.

설정과 설치 표식은 플랫폼 상태 폴더(Windows `%LOCALAPPDATA%\dsh-notification`, macOS `~/Library/Application Support/dsh-notification`, Linux `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`)에 저장되고, 기록은 Windows에서는 같은 폴더, macOS/Linux에서는 `$XDG_DATA_HOME/dsh-notification/`(기본 `~/.local/share/dsh-notification/`)에 저장됩니다. 업그레이드나 재설정 후에도 유지됩니다.

### 정직한 비교

| 항목 | `dsh-notification-focus` | DSH 기본 알림 | 웹 전용 알림 플러그인 |
|---|---|---|---|
| **페이지를 닫아도 Host가 전달** | Windows(WinRT), macOS(`terminal-notifier` / `osascript`), Linux(Freedesktop, Host 경유)는 예; DSH Web과 헤드리스/원격 세션은 브라우저 Notification API로 폴백하며 DSH 페이지가 열려 있어야 함 | 예 — 앱 내 카드가 DSH의 핵심 기능 | 아니오 — 브라우저 Notification API 또는 열린 웹 페이지가 필요한 경우가 많음 |
| **집중 인식 및 시스템 방해 금지** | 예 — 활성 세션을 보고 있으면 억제. Windows 집중 지원, macOS Focus, Linux DND 시 음성·사용자 지정 소리 음소거 가능(승인 제외). 모든 DND 프로브는 fail-open | 앱 내 존재 인식만. 네이티브 toast/DND 오디오 제어 없음 | 드묾. 브라우저 권한과 OS 설정에 의존 |
| **인자에 묶인 승인 동작** | 예(선택) — 실제 도구 호출 및 인자에 묶인 120초 이하 1회용 토큰. `ctx.approval.decide/request` 미호출 | 앱 내 카드가 공식 경로. Windows 알림 기록에 토큰을 노출하지 않음 | DSH 승인 파이프라인에 직접 연결 불가 |
| **TTS + 사용자 지정 소리 + 6개 UI 언어** | 예 — Windows 기본 8음 + 무음, **8개 로컬 오디오 형식**(`.wav`, `.mp3`, `.m4a`, `.wma`, `.aac`, `.flac`, `.ogg`, `.opus`, ≤ 25 MB; Windows에서 `.ogg`/`.opus` 재생은 설치된 시스템 코덱에 따라 달라짐), 음성 선택과 속도 `ttsRate` 0.5×–2.0×(Windows SAPI / macOS `say` / Linux `spd-say` 또는 `espeak-ng`), 6개 언어 | toast용 TTS/사용자 지정 소리/다국어 팩 없음 | 플러그인마다 다름. 대개 브라우저 오디오만 |
| **기본 외부 네트워크 없음** | 기본은 예 — Webhook을 명시적으로 켜고 설정했을 때만 외부 HTTPS 요청이 발생합니다. 선택형 '자리 비움 메타데이터 Webhook'은 기본 OFF(12개 템플릿, 단일 소스 공개 HTTPS + SSRF 계약, 유한 재시도, 원본 대화/모델 텍스트 전송 안 함). `HKCU`에만 기록, 관리자 권한 불필요 | 예(로컬 데스크톱) | 전달에 중계/푸시 서비스가 필요한 경우가 많음 |
| **정직한 트레이드오프** | Windows 10/11은 WinRT 구현 플래그십(클릭 이동 지원). macOS는 `terminal-notifier` / `osascript`와 `afplay` / `say` 기반 네이티브 구현(내장 `osascript`는 클릭 이동 미지원, `terminal-notifier`가 클릭 포커스 추가), Linux는 Freedesktop 알림과 선택형 D-Bus 승인 동작. DSH Web과 헤드리스 환경은 브라우저 Notification API로 폴백. DSH Desktop 0.3 / 0.4(`>=0.3.0-rc.1`) 지원; 선택형 자리 비움 메타데이터 Webhook(기본 OFF); Wayland 포커스 가져오기는 컴포지터 정책에 의존 | 네이티브 Windows toast 스타일이나 오디오 제어 없음 | 브라우저에서 크로스 플랫폼이지만 OS 연동 및 개인정보 경계가 약함 |

### DSH Desktop 버전 호환성

| DSH Desktop 버전 | 상태 | 비고 |
|---|---|---|
| `0.3.0-rc.1` – `0.3.0-rc.5` | ✅ 검증됨 | 지원 기준. 배포 매니페스트의 `engines.dsh >=0.3.0-rc.1`과 일치 |
| `0.3.0` 및 `0.4.x` | ✅ 지원 | **DSH Desktop 0.3 / 0.4** 호환. 배포 매니페스트의 `engines.dsh >=0.3.0-rc.1` 범위와 일치 |
| `0.2.x` (`0.2.2-rc.5` 포함) | ❌ 미지원 | `0.6.2`부터 중단. `0.6.x`는 DSH 0.3+ 전용 |

### 설정 한눈에 보기

| 영역 | 변경 가능 항목 |
|---|---|
| 레이아웃 | 4개 탭: **일반 및 알림**, **오디오 및 음성**, **조용한 시간 및 규칙**, **기록 및 백업**(라이트/다크 표면 계층 다듬기) |
| 빠른 프리셋 | 표준 / 항상 알림 / 승인만; 고급 설정 접기/펼치기 |
| 알림 유형 | 마스터 스위치, 작업 완료 / 승인 필요 / 입력 대기 / 오류 개별 스위치, 유형별 소리(기본 8음 + 무음 = 9개 또는 직접 지정 파일) |
| 집중 및 클릭 | 집중 중에도 알림, 알림 클릭 시 DSH로 이동(기본 ON; Windows WinRT 클릭 이동 지원; macOS 내장 `osascript`는 클릭 이동 미지원, 선택형 `terminal-notifier`가 클릭 포커스 / `-activate` 제공) |
| 승인 동작 | 거절 / DSH에서 확인 버튼, 한 번만 승인(고급, 기본 OFF), Linux L8 선택형 D-Bus 승인 동작(기본 OFF, 데몬 `actions` 기능 필요), 승인 대기 0–60초 |
| 유휴 알림 | ON/OFF 및 대기 시간(1–86400초) |
| 시간 | 요일별 음소거 시간대(`quietDays`, 자정 걸침 지원); 설정 내 **빠른 스누즈**(`15m/30m/1h/2h`); 보류 중 반복 알림(`repeatPendingSec`, 최대 3회); 최소 턴 시간 필터(`minDurationSec`, 빠른 선택 `0s / 10s / 30s`, 완료 알림 전용) |
| 하위 에이전트 오류 알림 | 선택형 DSH 0.4+ 하위 에이전트 오류 알림(정상 완료 시 조용) |
| 자리 비움 Webhook | 기본 OFF; 메타데이터만; 12개 템플릿(`Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`, `Telegram`, `ServerChan`, `PushPlus`, `Gotify`); 3개 트리거(`away` / `urgent` / `always`); 단일 소스 공개 HTTPS + DNS 검증 SSRF 계약(`redirect: 'error'`); 유한 재시도/백오프와 `dropped` 관측성; 선택형 안전 사용자 지정 헤더(최대 8개)와 `generic` 전용 사용자 지정 JSON 템플릿 실시간 미리보기; 설정 내 실시간 비민감 원격 측정 스트립(`Sent/Failed/Dropped/Retries`); 쓰기 전용 서명 시크릿(`hasWebhookSecret`); URL 마스킹; **Webhook 테스트**; 일반 텍스트/리치 카드 페이로드(Feishu / DingTalk / WeCom / Discord / Slack용, 메타데이터만), 이벤트 유형별 필터(`success` / `approval` / `needs-input` / `error` / `idle`), 독립적인 음소거 시간대 정책(`follow-local` / `allow-urgent` / `allow-all` / `block-all`); 정리된 구조 메타데이터(이벤트 유형, 세션 제목, 소요 시간/도구 요약, 타임스탬프)만 전송하며 AI 답변 텍스트, 채팅 내용, 승인 명령 미리보기, 원시 오류 메시지는 절대 보내지 않음; 토큰/시크릿 패턴은 `***`로 마스킹; 주소, 서명 시크릿, 사용자 지정 헤더, 사용자 지정 템플릿은 설정 내보내기와 진단 보고서에서 제외 |
| 설정 및 백업 | 휴대용 JSON 설정 내보내기 및 가져오기(변동성 스누즈 상태, `mutedWorkspaces`, 5개 Webhook 민감/사용자 지정 필드 모두 제거: `webhookUrl`, `webhookEnabled`, `webhookSecret`, `webhookCustomHeaders`, `webhookCustomTemplate`) |
| 음성 및 소리 | TTS ON/OFF, 음성 선택(`speak.ps1` / `say` / `spd-say` / `espeak-ng`), 속도 `ttsRate` **0.5×–2.0×**, 실시간 TTS 음성·속도 미리듣기, 사용자 지정 오디오 선택(`Browse…` / `choose file` / `zenity` / `kdialog`) 8개 형식, 볼륨 슬라이더 `0–100%` + 즉시 미리듣기, 시스템 DND 시 음성/사용자 지정 소리 음소거 |
| macOS 사운드 | 14개 macOS 네이티브 시스템 사운드, `say -v` 음성, 즉시 미리듣기 |
| 전달 및 피드백 | 전달 채널(`DSH_NOTIFICATION_CHANNEL`, `macos-native` 포함), 비활성 탭 제목 마커, App Badge, 전달 실패 상태 칩 |
| 기록 | 알림 기록 ON/OFF, History v2 안정 ID, 전체 개수, 원클릭 복사, 유형/세션/Webhook 결과 필터, `result`와 `dropped` 배지, 새로고침, 개별 삭제, 필터링된 무해화 내보내기, 검색, 삭제 |
| 진단 | 유형별 테스트 알림(`success`, 읽기 전용 `approval` 데모, `needs-input`, `error`, `idle`); 원클릭 상태 확인; `#3`/`#4` 안내형 문제 해결 카드와 **무해화 진단 보고서 복사**(개인 경로, `errorTail`, `mutedWorkspaces`, 모든 Webhook 자격 증명/헤더/템플릿 제거) |
| 세션 | 작업 공간별 음소거 목록, 검색, 개별/그룹 음소거, 영구 워크스페이스 단위 음소거(`mutedWorkspaces`, 최대 50개, 오프라인 관리 지원, 로컬 전용), 현재 세션 이름 변경 |
| 언어 | 자동(DSH 따름) 또는 6개 언어 중 선택 |

### 개인정보 및 진단

- 알림 문구, 세션 이름, 명령 미리보기는 OS 알림 센터(Windows 알림 센터, macOS 알림 센터 또는 Linux Freedesktop 데몬)를 거쳐 시스템 설정에 따라 보관됩니다. 플러그인 자체 기록에는 요약만 저장되며(200건 / 7일) 언제든 지울 수 있습니다.
- 「한 번만 승인」 토큰은 Windows 알림 기록에 함께 보관되므로, 같은 계정의 동일 권한 프로세스가 120초 안에 읽어 재사용할 수 있습니다. 그래서 기본적으로 꺼져 있으며, 중요한 승인은 DSH 카드에서 확인하는 것이 좋습니다.
- DSH ID를 재사용하므로 알림은 **DeepSeek Harness** 이름으로 전송되며, DSH 자체 알림과 시스템 한도 및 「모두 지우기」를 공유합니다. 다른 앱의 ID를 빌리지 않습니다.
- 진단 내보내기와 안내형 문제 해결 카드의 원클릭 **무해화 진단 보고서 복사**에는 알림 상태, 프로브 결과, 최근 오류만 포함되며 알림 본문, 세션 id, 네트워크 요청은 포함되지 않습니다. Windows/POSIX 사용자 경로(`/Users/<name>`, `/home/<name>`)와 `errorTail`은 무해화되고, 5개 Webhook 민감/사용자 지정 필드(`webhookUrl`, `webhookEnabled`, `webhookSecret`, `webhookCustomHeaders`, `webhookCustomTemplate`)는 진단과 설정 백업/내보내기/가져오기에서 자동 제거됩니다(보고서에는 `signed=yes`, `customHeaders=N`, `customTemplate=yes` 같은 비민감 플래그만 표시). **기본적으로 외부 네트워크 호출은 없으며, Webhook을 명시적으로 켜고 설정했을 때만 외부 HTTPS 요청이 발생합니다.** 선택형 자리 비움 Webhook을 명시적으로 켜더라도(12개 템플릿: `Generic JSON`, `Bark`, `ntfy`, `Feishu`, `DingTalk`, `WeCom`, `Discord`, `Slack`, `Telegram`, `ServerChan`, `PushPlus`, `Gotify`, 3개 트리거, 단일 소스 공개 HTTPS + SSRF 계약, 유한 재시도/백오프, 메타데이터만 담긴 일반 텍스트/리치 카드, 이벤트 유형별 필터, 독립적인 음소거 시간대 정책) **정리된 구조 메타데이터**(이벤트 유형, 세션 제목, 턴 소요 시간/도구 횟수, 타임스탬프)만 전송되며 **AI 답변 텍스트, 채팅 내용, 승인 명령 미리보기, 원시 오류 세부 정보는 절대 전송하지 않습니다**. 일반적인 토큰/시크릿 패턴은 전송 전에 `***`로 자동 마스킹되고, Webhook 주소, 서명 시크릿, 사용자 지정 헤더, 사용자 지정 JSON 템플릿은 설정 내보내기와 진단 번들에서 제외됩니다.

### 플랫폼별 알려진 제한 및 FAQ

- **Windows 포그라운드 잠금:** DSH가 다른 창에 가려져 있으면 Windows 10/11이 백그라운드 앱의 포그라운드 전환을 거부할 수 있습니다. 알림을 클릭해도 작업 표시줄 아이콘만 깜빡일 수 있으며, DSH를 먼저 최소화한 뒤 클릭하면 복원이 잘 됩니다.
- **`DisabledForUser` ID 상속:** 이는 Windows의 사용자 계정 전역 알림 스위치로 모든 알림 ID에 상속됩니다. 별도 ID를 등록해도 우회할 수 없고, 플러그인이 사용자의 선택을 몰래 덮어쓰지도 않습니다. 켜려면 설정 화면의 **시스템 알림 켜기** 버튼을 사용하세요.
- **엔터프라이즈 WSH(Windows Script Host) 정책:** 버튼은 기본적으로 `wscript.exe`를 통한 숨겨진 VBScript 실행기로 동작합니다(검은 콘솔 깜빡임 없음). 그룹 정책이 WSH를 비활성화하면 설치 스크립트가 자동으로 숨겨진 `powershell.exe` 호출로 대체됩니다(`-FallbackPowerShell`로 강제 가능). 기업 정책이 PowerShell까지 막았다면 버튼이 동작하지 않으니 관리자에게 문의하세요.
- **Linux / Wayland:** 네이티브 Freedesktop 알림에는 알림 데몬(GNOME, dunst, KDE 등)이 필요합니다. 로컬 오디오는 사용 가능한 경우 `pw-play` / `paplay` / `ffplay` / `aplay`를 사용하고, TTS는 `spd-say` / `espeak-ng` / `espeak`, 오디오 선택기는 `zenity` / `kdialog`(디스플레이 필요)를 사용하며, DND는 GNOME / dunst / KDE를 fail-open으로 프로빙합니다. 선택형 L8 D-Bus 승인 동작은 기본 OFF이며 데몬이 `actions` 기능을 선언할 때만 첨부됩니다. **Wayland의 창 포커스 가져오기는 데스크톱 컴포지터 정책에 따라 달라집니다** — 플러그인이 컴포지터의 포커스 규칙을 덮어쓸 수 없습니다. 헤드리스 또는 원격 세션은 자동으로 Web 브라우저 알림으로 폴백합니다.
- **macOS 네이티브 전달:** `terminal-notifier`가 있으면 우선 사용하고 없으면 내장 `osascript`를 사용합니다. `afplay`가 로컬 오디오와 볼륨, `say`가 TTS, `osascript`(`choose file`)가 오디오 선택기를 담당하며, Focus DND는 `~/Library/DoNotDisturb/DB/Assertions.json`(`defaults` 폴백)을 fail-open으로 프로빙합니다. **내장 `osascript` 알림은 클릭 이동을 지원하지 않으며, 선택형 `terminal-notifier`가 클릭 포커스(`-activate`)를 추가합니다.** 백엔드가 없거나 GUI 없는 SSH 세션, 자동화 권한이 거부된 경우 Web 알림으로 자동 폴백합니다. 서명되지 않은 헬퍼 바이너리는 포함하지 않습니다.
- **DSH Web / 헤드리스 폴백:** 표준 브라우저 `Notification` API와 Web Audio 차임을 사용하며, 서명되지 않은 네이티브 헬퍼 바이너리는 포함하거나 요구하지 않습니다. 브라우저 알림 권한이 필요하며, 비활성 탭 제목 마커(`🔔` / `✅`)와 App Badge는 DSH 페이지가 열려 있는 동안에만 표시됩니다.
- **호환성:** DSH Desktop 0.3 / 0.4(`>=0.3.0-rc.1`) 호환, `0.2.x`는 `0.6.2`부터 미지원입니다(위 호환성 표 참조).

**설치했는데 알림이 하나도 뜨지 않아요.**
먼저 알림 센터(Win 11 `Win+N`, Win 10 `Win+A`)를 열어 항목이 있는지 확인하세요. 항목은 있는데 배너가 안 뜨면 = Windows가 배너를 억제한 것이므로 상태 옆의 **자동 수리**를 누르세요. 항목 자체가 없으면 = 상태 줄의 원인을 읽고, DSH를 완전히 재시작했는지, 현재 해당 세션을 보고 있는지(기본적으로 집중 중 억제), 보안 프로그램이 `powershell.exe`를 차단하지 않는지 확인하세요. Windows 11의 `DisabledForApplication`/WPN 사례(`#3`)는 설정 화면의 안내형 문제 해결 카드에서 다음 단계를 확인하고 원클릭으로 무해화 진단 보고서를 복사할 수 있습니다.

**알림 본문이나 버튼을 눌러도 아무 일도 일어나지 않아요.**
Windows에서는 클릭이 `dshnotify://` 프로토콜과 「알림 클릭 시 DSH로 이동」 스위치에 의존합니다. macOS의 내장 `osascript`는 클릭 이동을 지원하지 않으며 선택형 `terminal-notifier`를 설치하면 클릭 포커스 / `-activate`를 쓸 수 있습니다:
1. 해당 스위치가 켜져 있는지 확인하세요(기본 ON, 언제든 OFF 가능).
2. **Windows 포그라운드 창 제한:** DSH가 다른 창에 가려져 있으면 Windows 10/11이 백그라운드 앱의 포그라운드 전환을 허용하지 않을 수 있습니다. 작업 표시줄 아이콘만 깜빡이고 창이 올라오지 않는다면, DSH를 먼저 최소화한 뒤 클릭하면 복원됩니다.
3. 프로토콜 문제가 의심되면 설정 화면의 **자동 수리**를 쓰거나 안내형 문제 해결 카드(`#4`)/진단 내보내기로 최근 클릭 상태와 VBScript 상태를 확인하세요.

**「한 번만 승인」을 눌렀는데 승인되지 않았어요.**
토큰은 120초 동안만 유효하며 한 번만 사용할 수 있습니다. 만료 후 버튼은 DSH를 앞으로 가져오기만 합니다. 설계상 의도된 동작입니다.

**버튼이 안 되거나 VBScript / Windows Script Host가 비활성화돼 있어요.**
버튼은 보통 `wscript.exe`로 숨겨진 VBScript 실행기를 실행합니다(콘솔 깜빡임 없음). 그룹 정책이 WSH를 끄면 설치 스크립트가 자동으로 숨겨진 `powershell.exe` 직접 호출로 전환됩니다(`-FallbackPowerShell`로 강제 가능). 동작은 동일합니다. 기업 정책이 PowerShell까지 차단하면 버튼을 사용할 수 없으니 관리자에게 문의하세요.

**관리자 권한이 필요한가요? 권한 검사는 무엇을 뜻하나요?**
관리자 권한은 필요 없습니다. DSH가 보여주는 검사는 플러그인이 건드릴 수 있는 범위입니다: 파일(Windows `%LOCALAPPDATA%\dsh-notification`, macOS/Linux 기록 `$XDG_DATA_HOME/dsh-notification/` 또는 `~/.local/share/dsh-notification/`, 및 `%TEMP%`의 스크립트/로그), 환경 변수(`LOCALAPPDATA`/`TEMP`/`PATH`/`HOME`/`XDG_*` 등 경로 참조만. 수집·업로드 없음), 네트워크(기본적으로 외부 네트워크 호출 없음. Webhook을 명시적으로 켜고 설정했을 때만 외부 HTTPS 요청이 발생하며 `fetch`는 그 외 DSH 자체 로컬 라우트만 사용), 명령 실행(Windows는 동봉된 고정 PowerShell 스크립트, macOS와 Linux는 고정 시스템 도구만. 임의 셸 입력 없음. 레지스트리 쓰기는 `HKCU`만).

**버그 보고용 증거는 어떻게 모으나요?**
설정 화면의 `#3`/`#4` 안내형 문제 해결 카드 또는 **진단 내보내기**를 사용하세요. 원클릭 **무해화 진단 보고서 복사**가 판정 결과, 프로브 결과, 최근 전달 오류를 클립보드에 복사하며 개인 경로, `errorTail`, 모든 Webhook 자격 증명/헤더/템플릿이 제거됩니다. Windows에서는 동봉된 `diagnose.ps1`도 실행할 수 있습니다(`-NoToast`를 붙이면 실제 알림을 보내지 않습니다). `pwsh`가 아닌 `powershell.exe`(5.1)로 실행하세요.

### 환경 변수 레퍼런스

플러그인이 읽는 모든 `DSH_NOTIFICATION_*` 변수입니다. 사용자용 변수는 시작 시 초기값으로 읽히며 대부분 설정 화면에서도 변경 후 디스크에 저장됩니다. 테스트/진단 및 내부 변수는 일상 설정 항목이 아닙니다.

**사용자용 설정 (16개)**

| 변수 | 기본값 | 용도 |
|---|---|---|
| `DSH_NOTIFICATION_ENABLED` | `1`(켜짐) | 마스터 스위치. `0`이면 모든 알림 비활성화. |
| `DSH_NOTIFICATION_CHANNEL` | `auto` | 전달 채널: `auto`(플랫폼 기본값), `winrt`, `linux-freedesktop`, `macos-native`, `web`. |
| `DSH_NOTIFICATION_TYPES` | 비어 있음(4유형 전체) | 초기 유형 허용 목록, 쉼표 구분(`success`, `approval`, `needs-input`, `error`). |
| `DSH_NOTIFICATION_ALWAYS_NOTIFY` | `0`(꺼짐) | `1`이면 활성 세션을 보고 있어도 알림. |
| `DSH_NOTIFICATION_CLICK` | `1`(켜짐) | 알림 본문 클릭으로 DSH 이동. `0`이면 비활성화. |
| `DSH_NOTIFICATION_APPROVAL_BUTTONS` | `0`(꺼짐) | `1`이면 승인 알림에 「거절 / DSH에서 확인」 버튼 표시. |
| `DSH_NOTIFICATION_APPROVE` | `0`(꺼짐) | `1`이면 고급 「한 번만 승인」 활성화(1회용, ≤ 120초, 인자 바인딩. `ctx.approval.decide/request` 미호출). |
| `DSH_NOTIFICATION_APPROVAL_GRACE_MS` | `6000` | 승인 알림 추가 표시 시간(ms, `0`–`60000`). `0`이면 끔(앱 내 카드에는 영향 없음). |
| `DSH_NOTIFICATION_IDLE` | `0`(꺼짐) | `1`이면 유휴 알림 활성화. |
| `DSH_NOTIFICATION_IDLE_MS` | `60000` | 유휴 판정 기준(ms, `1000`–`86400000`). |
| `DSH_NOTIFICATION_QUIET` | 비어 있음(끔) | 음소거 시간대 `HH:MM-HH:MM` (예: `22:00-07:00`). |
| `DSH_NOTIFICATION_SOUNDS` | Windows 기본 | 초기 유형별 소리 매핑(예: `success=Notification.IM,error=None`). |
| `DSH_NOTIFICATION_TTS` | `0`(꺼짐) | `1`이면 음성 요약 읽기 활성화. |
| `DSH_NOTIFICATION_TTS_VOICE` | 비어 있음(시스템 음성) | 초기 TTS 음성 이름. |
| `DSH_NOTIFICATION_MUTED` | 비어 있음 | 초기 음소거 세션 id, 쉼표 구분(최대 200개). |
| `DSH_NOTIFICATION_NO_AUTOREG` | `0` | `1`이면 알림 ID 자동 등록 비활성화. |

**테스트·진단·내부 변수 (8개 — 일상 설정 아님)**

| 변수 | 기본값 | 용도 |
|---|---|---|
| `DSH_NOTIFICATION_IDENTITY` | `auto` | 고급 ID 덮어쓰기: `auto`, `own`, `host`. ID 상속 문제 해결용. |
| `DSH_NOTIFICATION_NO_TOAST` | `0` | `1`이면 알림 전달, ID 쓰기, 운영 로그 억제(테스트/CI 모드). |
| `DSH_NOTIFICATION_DIAG` | `0` | `1`이면 진단 로그 활성화. |
| `DSH_NOTIFICATION_IDLE_DIAG` | `0` | `1`이면 유휴 배선 전용 진단 로그 별도 기록. |
| `DSH_NOTIFICATION_STATE_DIR` | 플랫폼 상태 폴더 | 설정/기록/최초 실행 표식 폴더 덮어쓰기(Windows `%LOCALAPPDATA%\dsh-notification`, macOS 설정/설치 표식은 `~/Library/Application Support/dsh-notification`, Linux는 `${XDG_CONFIG_HOME:-~/.config}/dsh-notification`, 기록은 macOS/Linux에서 `$XDG_DATA_HOME/dsh-notification/` 또는 `~/.local/share/dsh-notification/`). |
| `DSH_NOTIFICATION_AUDIO_FILE` | 미설정 | 내부: 동봉 `play-file.ps1` 자식 프로세스에 전달할 사용자 지정 오디오 경로. |
| `DSH_NOTIFICATION_TTS_TEXT` | 미설정 | 내부: 동봉 `speak.ps1` 자식 프로세스에 전달할 이스케이프된 읽기 문자열. |
| `DSH_NOTIFICATION_PAUSE_BUTTONS` | `0`(꺼짐) | 내부/테스트 게이트. 폐기된 알림 일시 정지 버튼용이며 일반 사용 시 켜지 않음. |

### 제거

**먼저 스크립트를 실행한 뒤 DSH에서 플러그인을 제거하세요**(제거하면 디렉터리가 사라집니다):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<설치 폴더>\uninstall-aumid.ps1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<설치 폴더>\uninstall-notify-protocol.ps1"
```

그다음 플러그인 관리 페이지에서 **비활성화 및 제거**를 선택하고 DSH를 완전히 재시작하세요. 설정과 설치 표식은 플랫폼 상태 폴더(Windows `%LOCALAPPDATA%\dsh-notification\`)에 남고, 기록은 Windows에서는 같은 폴더, macOS/Linux에서는 `$XDG_DATA_HOME/dsh-notification/`(기본 `~/.local/share/dsh-notification/`)에 남습니다. 완전히 지우려면 해당 폴더를 직접 삭제하세요. 이미 제거되어 폴더가 없다면 Release에서 `dsh-notification-focus.tgz`를 내려받아 안의 스크립트를 사용하세요.

### 라이선스 및 제3자 고지

MIT 라이선스(동봉된 `LICENSE` 참조). 제3자 구성 요소 라이선스는 `THIRD_PARTY_NOTICES.md`에 있습니다. 아이콘은 DSH의 고래 아이콘을 잘라 수정한 것입니다. 상위 MIT 라이선스는 코드 저작권만 다루며 상표·브랜드 권리는 부여하지 않습니다. 재배포나 상업적 이용 시 직접 검토하고 `assets/` 아이콘을 교체하세요.
