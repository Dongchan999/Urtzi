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

## 앱에서 (사람 쪽)

메모리 폴더의 `log.jsonl`(또는 아무 `.jsonl` 기록 파일)을 Urtzi로 엽니다. 열기 대화상자, 끌어다 놓기, 최근 목록 모두 됩니다. 시작 화면 예제의 "연구 보드"는 `examples/research-memory.jsonl`을 엽니다.

- 같은 주제의 카드가 평형 배치로 모입니다. 노란 카드는 아직 확인하지 않은 AI 제안입니다.
- 카드의 **확정 · 보류 · 잊기**를 누르면 메모 글과 근거 개수를 보여 주는 확인 창이 뜨고, "예"를 눌러야 기록됩니다. 잊기는 되돌릴 수 없습니다.
- 근거의 파일 이름을 누르면 그 문서가 열리고 인용한 글이 선택된 채로 화면 가운데쯤에 옵니다. 문서가 바뀌어 위치가 어긋났으면 인용 글로 다시 찾습니다. Alt+←로 보드에 돌아옵니다.
- 이 버튼(`urtzi:memory`, `urtzi:evidence` 링크)은 앱이 기록에서 직접 그린 보드에서만 작동합니다. 보통 문서 안에 같은 링크를 넣어도 무시됩니다.
- 앱도 명령줄과 같은 잠금 파일(`log.jsonl.lock`)을 써서, AI가 동시에 메모를 제안해도 기록이 섞이지 않습니다. 앱이 쓴 기록에는 `"via":"app"`이 붙습니다.

## 명령 (사람 쪽)

```
node cli/urtzi.js memory <폴더> list    [--query 낱말] [--topic 주제] [--status proposed|accepted|rejected] [--all]
node cli/urtzi.js memory <폴더> propose --text 글 [--topic 주제] [--evidence <파일>#urtzi://...]
node cli/urtzi.js memory <폴더> accept  n3 [--reason 이유]
node cli/urtzi.js memory <폴더> reject  n4 [--reason 이유]
node cli/urtzi.js memory <폴더> edit    n3 [--text 글] [--topic 주제]
node cli/urtzi.js memory <폴더> forget  n3
node cli/urtzi.js memory <폴더> check
node cli/urtzi.js memory <폴더> follow
node cli/urtzi.js memory <폴더> board   [--out 파일.html] [--all]
```

`check`는 아무것도 고치지 않고, 문서가 바뀐 근거를 따라가 봅니다. 같은 글이 다른 곳에 있으면 `relocated`와 새 주소(`now`), 글이 고쳐졌으면 가장 비슷한 곳과 `approximate`(`score`, 지금 글 `text`), 비슷한 곳도 없으면 `lost`입니다. 셋 다 `needsReview`에 들어갑니다. `follow`는 그중 똑같은 글이 옮겨 간 근거만 새 자리로 옮깁니다. 기록에 `evidence.move` 사건이 붙고 인용 글은 그대로입니다. 고쳐지거나 사라진 근거는 옮기지 않고 `needsReview`로 돌려주니, 메모를 고치거나 보류해 주세요. 근거는 제안할 때 앞뒤 문맥 32글자(`before`, `after`)를 같이 저장해 따라가기에 씁니다(따라가는 방식은 [ADDRESS.md](ADDRESS.md#바뀐-문서-따라가기-follow)).

`<폴더>` 자리에 `.jsonl` 파일을 바로 줘도 됩니다. `board`는 기록 파일 옆에 `board.html`을 만듭니다. 다른 사람에게 보내거나 다른 프로그램으로 볼 정적 사본이며, 버튼 없이 근거 파일 링크만 있습니다. 기본은 확정과 제안만, `--all`이면 보류도 넣습니다.

## AI 연결

```
node mcp/urtzi-mcp.js --root <문서 폴더> --memory <메모리 폴더>
```

`--memory`가 없으면 메모리 도구가 나타나지 않고 서버는 아무 파일도 쓰지 않습니다. 있으면 그 폴더의 `log.jsonl`에만 덧붙입니다. AI가 찾기 결과를 받을 때는 "제안 상태 메모는 사람이 확인하지 않은 것"이라는 안내가 같이 갑니다.

## 아직 없는 것

- 앱에서 메모 글 고치기와 새 메모 쓰기(지금은 명령줄의 `edit`, `propose`).
- 보류한 메모를 앱에서 다시 보기(지금은 `list --status rejected`).
- 근거로 갈 수 있는 문서는 HTML·TXT·SVG·Word(.docx)·PDF(본문 보기)입니다. Word·PDF 근거는 앱과 `Urtzi.exe --mcp`에서만 확인하고, Node 명령줄의 `check`는 `unchecked`로 둡니다([ADDRESS.md](ADDRESS.md)의 "Word와 PDF"). PDF 원본 지면의 자리 표시는 어림값입니다.
- 웹 자료, 다른 AI와 나누기, 의미 검색. 찾기는 낱말이 모두 들어 있는지만 봅니다.
