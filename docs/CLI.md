# Urtzi 명령줄 도구 (cli/urtzi.js)

창 없이 공통 엔진을 실행해 배치 결과를 JSON으로 출력합니다. Node.js 18 이상이면 Windows·macOS·Linux에서 같은 결과를 냅니다. 설치할 패키지는 없습니다.

```
node cli/urtzi.js render <파일> [--width 760] [--commands] [--pretty]
node cli/urtzi.js query  <파일> [--width 760] --at N | --find 글자 | --region x,y,w,h | --overflow
node cli/urtzi.js board  <카드.json> [--width 900] [--explain]
node cli/urtzi.js --version
```

## 입력

| 형식 | 처리 |
|---|---|
| `.html` `.htm` | 엔진의 HTML 경로. 차트 표(`data-chart`)를 포함합니다. |
| `.svg` | 본문에 SVG 하나를 넣은 문서로 읽습니다. 미지원 요소는 `warnings`에 남습니다. |
| `.txt` | UTF-8(BOM 허용). Urtzi.exe와 같은 literal 경로로 공백·탭·빈 줄을 보존합니다. |

DOCX·PDF 읽기와 CP949 판별은 Windows 호스트에 있어 이 도구에서는 열 수 없습니다.

## 같은 결과를 내는 조건

- 글자 폭은 기본으로 **근사 측정기**(`measure.kind: "approx"`)를 씁니다. 문자 종류별 폭 표(한글·한자 1em, 영문 대문자 0.65em 등)와 덧셈·곱셈만 쓰므로 어느 호스트에서나 같은 값이 나옵니다. 실제 글꼴과 줄바꿈 위치가 다를 수 있습니다. 결과의 `measure.exact`가 `false`이면 근사값입니다.
- 실제 측정기를 쓰려면 `--measure 모듈.js`로 `measure(font, text)`를 내보내는 모듈을 지정합니다. `clusters`, `isLetter`를 붙이면 엔진이 사용합니다.
- 평형 배치(`layout:field` 등)는 시간이 아니라 평가 횟수로 풉니다(라운드당 200회, 최대 400라운드). 실행 속도와 결과가 무관합니다. `solve.converged`가 `false`이면 상한에서 멈춘 것입니다.
- 읽기 폭은 기본 760px(Urtzi.exe와 같음)입니다. `--no-reading-width`로 끕니다.

## render 출력 (urtzi.layout/1)

형식은 `schema/urtzi.layout-1.schema.json`에 있습니다. 주요 필드:

| 필드 | 뜻 |
|---|---|
| `text` | 복사 원문. 모든 `start`/`end`는 이 문자열의 UTF-16 위치입니다. |
| `lines[]` | 화면 줄. `x, y`(줄 상자 위), `w, h`, `start, end`, `text`, `font`. 가로 스크롤 표 안의 줄은 `table`이 붙습니다. |
| `overflow[]` | 폭을 넘은 줄(`kind:"line"`, 넘친 양 `by`)과 가로 스크롤이 필요한 표(`kind:"tableScroll"`, 숨은 폭 `hidden`). |
| `warnings[]` | 지원하지 않아 그리지 못한 요소. |
| `height` | 문서 전체 높이. |
| `commands` | `--commands`를 줄 때만 들어가는 원본 그리기 목록. |

1.x 안에서는 필드가 추가될 수만 있습니다. 이름을 바꾸거나 지우면 `urtzi.layout/2`가 됩니다.

## query

| 옵션 | 답 |
|---|---|
| `--at N` | 원문 위치 N의 글자, 그 줄, 글자 상자 |
| `--find 글자` | 모든 일치 위치와 화면 상자(줄을 넘으면 상자가 여러 개). 최대 1,000개 |
| `--region x,y,w,h` | 영역과 겹치는 줄을 원문 순서로, 이어 붙인 글 |
| `--overflow` | 넘친 줄과 가로 스크롤 표 |

## board (urtzi.board/1)

입력은 카드 배열 또는 `{ "cards": [...], "options": {...} }`입니다. 카드에는 문자열 `id`, 양수 `w`, `h`가 필요하고 `kin`, `likes`, `avoids`를 쓸 수 있습니다. `options`는 `layoutBoard`의 `previous`, `pins`, `inertia`, `gap`, `pull`입니다. 출력은 `items[]`(id, x, y, w, h), `height`, `movedFraction`이며 `--explain`이면 카드별 설명이 붙습니다.

## 종료 코드

`0` 성공 · `2` 사용법 오류(알 수 없는 옵션, 지원하지 않는 형식) · `3` 입력 오류(파일 없음, 읽기 실패)

## 예

```
node cli/urtzi.js query examples/first-light.html --find 쉼표
→ {"find":"쉼표","count":1,"hits":[{"start":157,"end":159,"rects":[{"x":80.8,"y":299.1,"w":32,"h":26.4}]}], …}
```
