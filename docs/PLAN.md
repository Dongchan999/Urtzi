# 일정 · 할 일 · 알림 (planner)

Urtzi의 개인 비서 기능입니다. 모든 기록은 이 PC의 메모리 폴더(`plan.jsonl`)에만 남고, AI는 **제안만** 합니다. 사람이 확정한 항목만 알림이 옵니다.

## 무엇이 있나

| 기능 | 어디서 |
|---|---|
| 일정(시각이 있거나 하루 종일)과 할 일(마감일, 날짜 없이도 가능) | 위쪽 **일정** 버튼(Ctrl+Shift+D), 시작 화면 |
| 시작 화면의 **오늘**: 오늘 일정, 기한 지난 할 일, 다가오는 7일, 확정을 기다리는 AI 제안 | 시작 화면 맨 위 |
| 알림: 확정한 항목만, 한 번씩 | Windows 알림(닫아도 옴) 또는 Urtzi가 켜져 있을 때만 |
| 문서 속 날짜 찾기: 읽기 일꾼이 찾은 날짜와 시각을 그 문장과 함께 후보로 | 문서를 연 채 **일정** 버튼 |
| 대화창 AI: 일정 보기, 일정 제안(대화창 허락 카드), 문서 폴더 검색 | AI 대화 |
| Claude Desktop(MCP): `urtzi_plan_list`, `urtzi_plan_propose`, `urtzi_search` | 설정 → Claude Desktop 연결 |
| 명령줄: `plan`, `search` | `node cli/urtzi.js` |

## 날짜 쓰는 법

`2026-12-03`, `2026-12-03 15:00`, `2026. 12. 3. 오후 3시`, `12월 3일 15:30`(연도가 없으면 오늘부터 다가오는 날), `내일 오전 10시`, `모레`, `다음 주 금요일 오후 2시 반`, `이번 주 일요일`.
시각은 이 PC의 현지 시각으로 저장합니다(`YYYY-MM-DDTHH:MM`).

## 알림

- 기본값: 시각이 있는 일정은 10분 전, 하루 종일 일정과 할 일은 그날 오전 9시. 항목마다 바꾸거나 끌 수 있습니다.
- **Windows 알림**: 처음 일정을 확정할 때 한 번 묻고, 허락하면 시작 메뉴에 Urtzi 바로가기를 만듭니다(Windows가 알림 보낸 앱을 알아보는 데 필요). 앞으로 30일의 알림을 Windows에 예약해 두므로 Urtzi를 닫거나 PC를 다시 켜도 옵니다. 설정 → 일정 알림에서 바꿀 수 있습니다.
- 거절하면 Urtzi가 켜져 있을 때만 작업 표시줄 알림으로 옵니다.
- Urtzi를 켜면 지난 24시간 동안 놓친 알림(예: 명령줄로 확정했지만 예약되지 않은 것)을 한 번에 보여 줍니다. 전달한 알림은 `plan.notified`로 기록되어 다시 오지 않습니다.
- 다른 전달 경로(휴대폰 메신저 등)는 알림 채널 하나를 더하는 방식으로 붙일 예정입니다(`src/Reminders.cs`의 `IReminderSink`).

## 누가 무엇을 하나

| 동작 | AI (대화창) | AI (Claude Desktop) | 사람 |
|---|---|---|---|
| 일정·할 일 보기 | ✓ | ✓ | ✓ |
| 제안 | ✓ 허락 카드에서 사람이 승인하면 바로 확정 | ✓ `proposed`로 남음 (메모리 제안 임대 필요) | — |
| 확정·보류·완료·취소·고치기 | — | — | ✓ 일정 화면, 시작 화면, 명령줄 |

문서 안에 `urtzi:plan-…` 링크가 있어도 무시합니다. 앱 동작 링크는 앱이 직접 그린 시작 화면과 일정 화면에서만 동작합니다.

## 기록 형식 (`plan.jsonl`, `urtzi.plan/1`)

한 줄에 사건 하나: `plan.add`(id `p<seq>`, `by`, `item {kind, title, start, end, remind, note, place}`, `evidence`), `plan.confirm`, `plan.reject`, `plan.done`, `plan.undone`, `plan.cancel`, `plan.edit {fields}`, `plan.notified {when, channel}`. 쓰는 동안 `plan.jsonl.lock`을 잡습니다. 읽는 규칙은 `engine/planner.js` 하나를 앱·명령줄·MCP가 함께 씁니다.

## 명령줄

```
node cli/urtzi.js plan <메모리 폴더> list [--query 회의] [--from 오늘] [--to "다음 주 금요일"] [--all]
node cli/urtzi.js plan <메모리 폴더> add --title 치과 --at "내일 오전 10시" [--task] [--remind 60,10] [--place …] [--note …]
node cli/urtzi.js plan <메모리 폴더> confirm|reject|done|undone|cancel <id> [--reason …]
node cli/urtzi.js plan <메모리 폴더> edit <id> [--title …] [--at …] [--remind …]
node cli/urtzi.js plan <메모리 폴더> due [--now 2026-12-03T14:55]
node cli/urtzi.js search <폴더> <낱말…> [--limit 20]
```

## 문서 폴더 검색

모든 낱말이 들어 있는 파일을 찾아 횟수와 짧은 발췌를 보여 줍니다. 사람이 차단한 파일은 빼고, 민감 파일은 이름만 알려 줍니다. 앱은 HTML·TXT·SVG·Word·Excel·PDF를 찾고(뽑은 글은 읽기 기록 폴더의 `search\`에 보관, PDF는 한 번에 5개씩 색인), 명령줄과 MCP는 HTML·TXT·SVG·Excel을 찾습니다.


## 실제 Windows 예약 알림 시험

설정에서 Windows 알림을 켠 뒤 Urtzi 창을 닫고 Windows PowerShell에서 `powershell -ExecutionPolicy Bypass -File tests/windows-notification.ps1`을 실행합니다. 시험용 알림 하나를 10초 뒤로 예약하고 발신 프로세스를 종료한 뒤 Windows 알림 센터 기록을 확인합니다. 사용자의 일정 목록은 수정하지 않습니다. 기록이 있어도 배너를 눈으로 보았는지는 별도 확인이 필요합니다.
