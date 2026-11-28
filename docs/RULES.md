# Urtzi 운영 규칙 (v0)

AI가 무엇을 읽고 무엇을 할 수 있는지 **사람이 정하는** 파일 하나입니다. AI 연결 서버(MCP)는 이 파일을 읽기만 하고, 쓰는 것은 사람의 명령뿐입니다. 서버는 도구를 부를 때마다 파일을 다시 읽으므로, 권한을 주거나 거두면 바로 다음 호출부터 적용됩니다.

파일 위치: 메모리 폴더의 `rules.json`(기본), 또는 `--rules <파일>`로 지정합니다.

## 1. 자료 등급

| 등급 | 뜻 |
|---|---|
| `public` 공개 | 제한 없음 |
| `normal` 보통 | 기본값 |
| `sensitive` 민감 | AI가 읽을 수는 있지만, 읽는 순간 그 세션에 "민감" 표시가 붙습니다. 민감 파일을 인용한 메모에는 "민감 자료 인용"이 표시되고, 밖으로 내보내는 board.html에서는 빠집니다(`--include-sensitive`로 넣을 수 있음). |
| `blocked` 차단 | AI가 아예 읽을 수 없습니다. 이미 인용된 메모를 확인(check)하면 `blocked`로 나옵니다. |

경로 규칙은 `root` 폴더 기준입니다. `일기/`는 폴더 전체, `*`는 슬래시를 빼고 아무 글자, `**`는 하위 폴더까지 아무 글자입니다(예: `**/*.key.txt`). 대소문자는 가리지 않고, 뒤에 적은 규칙이 앞의 규칙을 이깁니다. root 밖의 파일은 기본 등급을 받습니다.

결과의 `provenance.grade`에 그 파일의 등급이 나옵니다.

## 2. 권한 임대 (lease)

AI가 무언가를 **쓰는** 권리는 사람이 기간과 범위를 정해 빌려줍니다. 임대할 수 있는 동작은 `memory.propose`(메모 제안)와 `web.fetch`(웹 읽기)입니다.

- `--for 30m | 2h | 7d`: 기간이 지나면 저절로 끝납니다. 기본은 2시간입니다.
- `--scope 보고서/`: 그 범위의 파일만 근거로 인용할 수 있습니다. 생략하면 전체입니다.
- `--clean-only`: 세션에 아무 표시가 없을 때만 쓸 수 있습니다. 민감 자료나 외부 글을 읽은 뒤에는 거절됩니다.
- `revoke l2` 또는 `revoke all`: 바로 거둡니다.

`rules.json`이 있으면 임대 없이는 제안이 거절되고, 거절 메시지는 AI에게 "사람만 권한을 줄 수 있으니 무엇을 하려 했는지 사람에게 말하라"고 알려 줍니다. `rules.json`이 없으면 예전처럼 `--memory`를 켠 것 자체를 허락으로 봅니다.

## 3. 세션 표시 (taint)

MCP 서버 프로세스 하나가 세션 하나이고, 시작할 때 무작위 번호(`session.id`)를 받습니다. 표시는 늘어나기만 하고 지워지지 않습니다. 새로 시작하면 깨끗한 세션입니다.

| 표시 | 붙는 때 |
|---|---|
| `sensitive` | 민감 등급 파일을 읽었을 때, 또는 민감 메모가 들어 있는 메모리 검색 결과를 받았을 때 |
| `external` | AI가 직접 넘긴 글(html, text, svg 인수)을 배치했을 때. 그 글이 어디서 왔는지 서버는 알 수 없으므로, AI가 자기 글을 배치한 경우에도 붙습니다. |

모든 결과에 `session: {id, taint}`가 붙고, 메모를 제안하면 그때의 세션 표시가 메모에 남습니다. 연구 보드 카드에는 "외부 글을 읽은 세션", "민감 자료를 읽은 세션", "민감 자료 인용"이 표시되어, 확정하기 전에 사람이 볼 수 있습니다.

웹 읽기(`web.fetch`)는 이 PC 밖으로 나가는 유일한 동작이라 더 엄격합니다. `requireLease:false`여도 항상 임대가 필요하고(`grant web.fetch --scope "*.go.kr" --for 1h`, 범위는 사이트 이름), 민감 표시가 붙은 세션은 임대가 있어도 웹으로 나가지 못합니다. 앱 대화창은 사람이 그 자리에 있으므로 임대 대신 사이트마다 대화창에서 묻고, 민감 자료를 읽은 대화에서는 주소 전체를 보여 주며 매번 묻습니다.

## 명령

```
node cli/urtzi.js rules <rules.json> init    --root <문서 폴더> [--default normal]
node cli/urtzi.js rules <rules.json> show
node cli/urtzi.js rules <rules.json> grade   <경로 규칙> --as public|normal|sensitive|blocked
node cli/urtzi.js rules <rules.json> ungrade <경로 규칙>
node cli/urtzi.js rules <rules.json> check   <파일>
node cli/urtzi.js rules <rules.json> grant   memory.propose [--scope 보고서/] [--for 2h] [--clean-only] [--note 메모]
node cli/urtzi.js rules <rules.json> revoke  l2 | all
```

AI는 `urtzi_info`의 `rules`에서 지금 살아 있는 임대와 등급 규칙을, `session`에서 자기 세션 표시를 볼 수 있습니다.

## 한계

- 표시와 거절은 Urtzi 도구 안에서만 지켜집니다. AI가 다른 도구로 같은 파일을 읽는 것까지 막지는 못합니다. 차단 파일은 MCP 루트 밖에 두는 것이 가장 확실합니다.
- 앱에서 등급과 임대를 정하는 화면은 아직 없고, 명령줄로만 정할 수 있습니다.
