# Urtzi 로컬 메모리 (v0)

AI와 사람이 문서를 읽으며 알게 된 것을 **이 PC의 폴더 하나**에 쌓는 기능입니다. 인터넷으로 보내지 않고, 원하는 폴더를 정해 쓰며, 지우면 정말 지워집니다.

## 세 층

| 층 | 무엇 | 어디 |
|---|---|---|
| 원본 자료 | 문서 파일. 메모는 파일을 복사하지 않고 `urtzi://` 주소와 인용 글만 남깁니다. | 원래 있던 자리 |
| 정리 | 메모 한 장 = 한두 문장 + 주제 + 근거(주소, 인용). 상태는 제안 → 확정 또는 보류. | `<메모리 폴더>/log.jsonl` |
| 결정 | 확정·보류·수정·잊기. **사람만** 합니다. | 같은 기록 파일 |

## 규칙

- **AI는 제안만 합니다.** MCP 서버에는 제안(`urtzi_memory_propose`), 찾기(`urtzi_memory_search`), 근거 확인(`urtzi_memory_check`) 도구만 있습니다. 확정·보류·수정·잊기 도구는 없습니다.
- **AI의 메모에는 근거가 꼭 있어야 합니다.** 제안할 때 서버가 파일을 다시 읽어 주소가 정확히 맞는지 확인하고, 맞지 않으면 받지 않습니다. 그래서 저장된 인용은 실제로 그 파일에 있던 글입니다.
- **문서가 바뀌면 알려 줍니다.** `check`가 모든 근거를 다시 확인해서, 글이 옮겨 갔으면 새 주소를, 사라졌으면 "다시 볼 것"(`needsReview`)으로 알려 줍니다. 자동으로 고치지는 않습니다.
- **잊기는 진짜 삭제입니다.** 그 메모의 기록을 빼고 파일을 다시 씁니다.
- 기록 파일은 한 줄에 사건 하나인 JSON입니다. 메모장으로 열어 볼 수 있고, 깨진 줄이 있어도 나머지는 읽습니다(`problems`에 표시).

## 명령 (사람 쪽)

```
node cli/urtzi.js memory <폴더> list    [--query 낱말] [--topic 주제] [--status proposed|accepted|rejected] [--all]
node cli/urtzi.js memory <폴더> propose --text 글 [--topic 주제] [--evidence <파일>#urtzi://...]
node cli/urtzi.js memory <폴더> accept  n3 [--reason 이유]
node cli/urtzi.js memory <폴더> reject  n4 [--reason 이유]
node cli/urtzi.js memory <폴더> edit    n3 [--text 글] [--topic 주제]
node cli/urtzi.js memory <폴더> forget  n3
node cli/urtzi.js memory <폴더> check
node cli/urtzi.js memory <폴더> board   [--out 파일.html] [--all]
```

`board`는 메모리 폴더에 `board.html`을 만듭니다. 보통 Urtzi 문서라서 **Urtzi.exe로 열면** 같은 주제의 메모가 평형 배치(`layout:field`, 주제 = kin)로 모여 보이고, 제안 상태는 노란 카드로 구분됩니다. 근거 옆의 파일 이름을 누르면 원본 문서가 열립니다. 기본은 확정과 제안만, `--all`이면 보류도 넣습니다.

## AI 연결

```
node mcp/urtzi-mcp.js --root <문서 폴더> --memory <메모리 폴더>
```

`--memory`가 없으면 메모리 도구가 나타나지 않고 서버는 아무 파일도 쓰지 않습니다. 있으면 그 폴더의 `log.jsonl`에만 덧붙입니다. AI가 찾기 결과를 받을 때는 "제안 상태 메모는 사람이 확인하지 않은 것"이라는 안내가 같이 갑니다.

## 아직 없는 것

- Urtzi.exe 안에서 확정·보류 누르기(지금은 명령줄). 앱 화면에 붙이는 것이 다음 단계입니다.
- 근거를 누르면 문서의 **그 위치**로 바로 가기(지금은 파일만 엽니다).
- 웹 자료, 다른 AI와 나누기, 의미 검색. 찾기는 낱말이 모두 들어 있는지만 봅니다.
