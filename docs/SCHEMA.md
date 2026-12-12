# 출력 형식과 호환 약속

Urtzi의 명령줄, MCP, 엔진이 내놓는 JSON에는 모두 `schema` 이름이 붙습니다. 이 문서는 판이 바뀔 때 **무엇이 그대로이고 무엇이 바뀔 수 있는지**를 적습니다. 1.0 전이라 약속이 좁습니다. 좁은 대신 지킬 수 있는 것만 적었습니다.

> **In English.** Every JSON result carries a `schema` name such as `urtzi.layout/1`. Before 1.0, within one schema name: fields listed below are not renamed or removed and keep their meaning; new fields may appear (ignore what you do not know); a change that breaks this gets a new name (`/2`). Layout numbers (line breaks, positions) may change between engine versions — that is what `engine` in each result and `urtzi check` are for. Anything not listed here (the engine's box tree, `cs`, internal fields) may change in any version.

## 약속 (1.0 전)

같은 `schema` 이름 안에서는:

1. **아래 표의 필드는 이름이 바뀌거나 빠지지 않고, 뜻도 바뀌지 않습니다.**
2. **필드는 늘어날 수 있습니다.** 모르는 필드는 무시하도록 만들어 주세요.
3. 1번을 깨야 하면 **이름의 숫자를 올립니다**(`urtzi.layout/2`). 한동안 옛 형식도 함께 낼 수 있게 하겠다는 약속은 아직 하지 않습니다.
4. **배치 숫자는 엔진 판마다 달라질 수 있습니다.** 줄바꿈 위치, 좌표, 높이가 그렇습니다. 형식이 같아도 값은 엔진이 좋아지면 바뀝니다. 결과마다 붙는 `engine` 판과 [배치 스냅샷](SNAPSHOT.md)(`urtzi check`)이 그것을 알아채는 방법입니다.
5. **같은 엔진 판, 같은 입력, 같은 폭, 같은 측정기(`measure.kind`)이면 결과는 바이트까지 같습니다.** 이것은 1.0 전에도 지키는 약속입니다. 저장소의 고정 해시 시험이 판마다 확인합니다.

약속하지 않는 것: 엔진 내부의 상자 트리(`rootBox`, `cs`, 상자의 필드), 그리기 명령의 세부(`--commands`), 사람이 읽으라고 붙인 문장(`note`, 오류 문구), 설정 파일과 앱 내부 파일 형식.

## 형식별 고정 필드

| schema | 어디서 | 고정 필드 |
|---|---|---|
| `urtzi.layout/1` | `render`, MCP `urtzi_render` | `schema` `engine` `source.{name,type,bytes,sha256}` `provenance.{origin,trust}` `viewport.width` `measure.{kind,exact}` `solve.converged` `height` `text` `lines[].{x,y,w,h,start,end,text}` `overflow[].kind` `warnings` |
| `urtzi.layout/1#query` | `query` | 위의 `source` `viewport` `measure`, 그리고 물은 것에 따라 `at`·`line`, `find`·`hits[].{start,end,rects,address}`, `region`·`lines`·`text`, `overflow`, `inspect` |
| `urtzi.outline/1` | `outline` | `items[].{kind,start,end,address}` `items[].level`(제목) `links[].{href,start,end,address}` `counts` |
| `urtzi.resolve/1` | `resolve`, `open` | `status` `start` `end` `text` `address` `sameDocument`, 따라가면 `by` `score` `old` `closest` |
| `urtzi.address/1` | `address`, MCP `urtzi_address` | `start` `end` `text` `address` `link` |
| `urtzi.report/1` | `report` | `sentences[]` `dates[]` `figures[]`의 `{text,start,end,address}` |
| `urtzi.evidence/1` | `evidence` | `counts`, `sentences[]`의 `{start,end,text,status,score,reasons,sources[{start,end,text,score,how,address}],cited,numbers,quotes}` |
| `urtzi.board/1` | `board` | `items[].{id,x,y,w,h}` `width` `height` |
| `urtzi.snapshot/1` | `snapshot` | `entries[].{file,width,layout,source,height,lines,overflow}`, 줄은 `[start,end,x,y,w,h,text]` |
| `urtzi.check/1` | `check` | `ok` `checked` `changed` `results[].{file,width,status}`, 바뀐 항목의 `diff.{firstLine,from,kind,lines}` `overflowAdded` |
| `urtzi.map/1` | 앱의 문서 지도 | 실험 기능이라 약속하지 않습니다 |

모든 `start`·`end`는 그 결과의 `text`(원문 순서의 글)에서의 **UTF-16 위치**입니다. `address`(`urtzi://<문서 해시 16자>/<start>-<end>~<글 해시 8자>`)는 형식을 바꾸지 않습니다. 문서가 바뀌어도 `resolve`로 찾아갈 수 있게 만든 주소라서입니다. 형식 설명은 [ADDRESS.md](ADDRESS.md)에 있습니다.

JSON Schema 파일은 `schema/` 폴더에 있습니다(`urtzi.layout-1`, `urtzi.outline-1`, `urtzi.resolve-1`, `urtzi.address-1`). TypeScript 선언은 `types/`에 있습니다.

## 1.0에서 바뀔 것

1.0이 되면 위 표의 형식들에 "다음 큰 판까지 바꾸지 않는다"는 약속을 붙일 생각입니다. 그 전에 고칠 것이 보이면 지금 고칩니다.
