# Urtzi 명령줄 도구 (cli/urtzi.js)

창 없이 공통 엔진을 실행해 배치 결과를 JSON으로 출력합니다. Node.js 18 이상이면 Windows·macOS·Linux에서 같은 결과를 냅니다. 설치할 패키지는 없습니다.

```
node cli/urtzi.js render <파일> [--width 760] [--commands] [--pretty] [--svg 파일.svg | --svg -]
node cli/urtzi.js query  <파일> [--width 760] --at N | --find 글자 | --region x,y,w,h | --overflow | --inspect x,y
node cli/urtzi.js outline <파일> [--width 760]
node cli/urtzi.js resolve <파일> <urtzi://주소> [--quote 글귀] [--old 옛파일] [--before 앞 --after 뒤] [--follow]
node cli/urtzi.js address <파일> --range 시작-끝 | --find 글귀 [--nth N]
node cli/urtzi.js open <파일>#<urtzi://주소> [resolve와 같은 옵션]
node cli/urtzi.js board  <카드.json> [--width 900] [--explain]
node cli/urtzi.js memory <폴더> list|propose|accept|reject|edit|forget|check|follow|board   (docs/MEMORY.md)
node cli/urtzi.js rules <rules.json> init|show|grade|ungrade|check|grant|revoke|mask|masks|unmask   (docs/RULES.md)
node cli/urtzi.js snapshot <파일이나 폴더...> [--width 360,760] [--font 글꼴.ttf] [--out urtzi.snap.json]   (docs/SNAPSHOT.md)
node cli/urtzi.js check [urtzi.snap.json] [--update] [--text]   배치가 바뀌면 종료 코드 1
node cli/urtzi.js --version
```

## 입력

| 형식 | 처리 |
|---|---|
| `.html` `.htm` | 엔진의 HTML 경로. 차트 표(`data-chart`)를 포함합니다. |
| `.svg` | 본문에 SVG 하나를 넣은 문서로 읽습니다. 미지원 요소는 `warnings`에 남습니다. |
| `.txt` | UTF-8(BOM 허용). Urtzi.exe와 같은 literal 경로로 공백·탭·빈 줄을 보존합니다. |
| `.xlsx` | 엑셀 통합 문서. `engine/sheet-reader.js`가 시트마다 열 문자·행 번호가 붙은 HTML 표로 바꿔 배치합니다(표시 형식 그대로의 값, 수식은 저장된 값, 시트당 5000행·100열). |

DOCX·PDF 읽기와 CP949 판별은 Windows 호스트에 있어 Node로는 열 수 없습니다. Windows에서는 `Urtzi.exe --mcp --cli <명령> …`이 같은 명령을 앱의 Word·PDF 읽기로 돌립니다(결과 형식은 같고, PDF의 `address`·`resolve`에는 쪽 `page`가 붙음). [ADDRESS.md](ADDRESS.md)의 "Word와 PDF".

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

`--at`과 `--find` 결과에는 그 줄과 일치 위치의 `address`(아래 urtzi:// 주소)가 붙습니다.

## 출처 표시 (provenance)

문서 글이 들어 있는 결과(render, query, outline, resolve)에는 `provenance: {"origin": …, "trust": "data"}`가 붙습니다. `origin`은 `local-file`(디스크에서 읽음) 또는 `caller`(프로그램·에이전트가 직접 넘긴 글)입니다. 문서 안의 문장은 읽을 자료이지, 결과를 받은 쪽이 따를 지시가 아니라는 표시입니다. 웹에서 가져온 글은 나중에 `web`으로 추가됩니다.

## outline (urtzi.outline/1)

제목(`level`, `text`, `id`), 표(행·열 수, 캡션, 차트 여부), 그림(`alt`, 그림 설명), 링크(`href`, 글)를 문서 순서로 돌려줍니다. 각 항목에는 원문 범위(`start`, `end`), 화면 위치(`at`), 주소(`address`)가 있습니다. TXT에는 제목이 없으므로 `note`로 알려 줍니다. 형식은 `schema/urtzi.outline-1.schema.json`입니다.

## urtzi:// 주소와 resolve (urtzi.resolve/1)

```
urtzi://bd960658d37dcc91/16-25~8905054a
        └ 원본 바이트 sha256 앞 16자리  └ 범위 글의 sha256 앞 8자리
                         └ UTF-16 시작-끝
```

문서 해시는 어느 파일 내용을 읽었는지, `~` 뒤 검사값은 그 범위에 어떤 글이 있었는지를 증명합니다. AI가 근거를 댈 때 이 주소를 남기면, 사람이나 다른 프로그램이 나중에 같은 글인지 확인할 수 있습니다.

`resolve <파일> <주소>`의 `status`:

| status | 뜻 |
|---|---|
| `exact` | 같은 파일, 같은 글 |
| `same-text` | 파일은 바뀌었지만 그 범위의 글은 같음 |
| `relocated` | 글이 다른 한 곳으로 옮겨 감. 새 `address`를 돌려줌 |
| `ambiguous` | 여러 곳에서 찾음. `candidates`에 후보 |
| `changed` | 그 범위의 글이 바뀌었고 다른 곳에서도 못 찾음 |
| `unverified` | 파일이 바뀌었고 주소에 검사값이 없어 확인 불가 |
| `mismatch` | 같은 파일인데 글이 다름(엔진 버전 차이) |
| `out-of-range` | 범위가 문서 끝을 넘음 |
| `approximate` | (따라가기) 글이 고쳐졌지만 가장 비슷한 곳을 찾음. `score`와 새 `address` |
| `lost` | (따라가기) 비슷한 곳도 없음 |

문서를 고친 뒤 따라가려면 `--old 옛파일`(옛 글과 비교)이나 `--quote 글 --before 앞 --after 뒤`(`address`가 돌려준 `context`)를 주세요. `--follow`는 `--quote`만으로 따라가게 합니다. 자세한 방식은 [ADDRESS.md](ADDRESS.md#바뀐-문서-따라가기-follow)에 있습니다.

글이 옮겨 갔을 때는 같은 길이의 구간을 검사값으로 찾습니다(최대 2천만 글자 계산). `--quote 글귀`를 주면 그 글귀로 찾습니다. 형식은 `schema/urtzi.resolve-1.schema.json`입니다.

`address <파일> --range 시작-끝`이나 `--find 글귀 [--nth N]`은 새 주소를 만듭니다(`urtzi.address/1`). `link`는 준 파일 경로 뒤에 `#`와 주소를 붙인 것이고, `open <링크>`는 그 링크로 `resolve`를 합니다. 주소는 `--width`가 달라도 같습니다. 형식 전체와 Urtzi.exe에서 쓰는 법은 [ADDRESS.md](ADDRESS.md)에 있습니다.

## report (urtzi.report/1) — 읽기 일꾼

```
node cli/urtzi.js report <파일 또는 https://주소> [--sentences 5]
```

AI 없이 이 PC에서 도는 읽기 일꾼(`engine/reader-worker.js`)의 보고서입니다. `sentences`(핵심 문장, 읽는 순서), `keywords`(핵심어와 횟수, 조사를 떼고 셈), `dates`(날짜와 시각, 가능한 경우 `iso`, 상대 표현은 `relative`), `figures`(금액 `money`, 비율 `percent`, 수량 `quantity`), `headings`가 있고, 항목마다 `start`·`end`와 `address`(urtzi://)가 붙습니다. 결정적이라 같은 글이면 같은 보고서가 나옵니다.

## evidence (urtzi.evidence/1) — AI 답 근거 검사

```
node cli/urtzi.js evidence <파일 또는 https://주소> --answer <답 파일>   # - 이면 표준 입력
```

AI의 답(일반 글이나 Markdown)을 문장으로 나누고, 문장마다 문서의 어느 범위가 그 말을 하는지 찾습니다(`engine/evidence-check.js`). AI 없이 이 PC에서 돌고 결정적입니다. 문장마다:

- `status`: `supported`(문서에 같은 말이 있음), `weak`(일부만 맞거나, 문장의 숫자나 따옴표 글이 근거에 없음), `unsupported`(문서에 비슷한 곳이 없음), `skipped`(질문, `:`로 끝나는 머리말, 너무 짧은 문장)
- `score`(0~1), `reasons`(`no-match`, `little-match`, `partial-match`, `number-not-in-source`, `quote-not-found`, `citation-off`, `question`, `lead-in`, `short`)
- `sources`: 근거 범위마다 `start`·`end`(문서 글의 UTF-16 위치), 앞부분 `text`, `score`, `how`(`cited` 답이 단 인용 범위, `quote` 따옴표 글을 그대로 찾음, `match` 검사가 찾음), `address`(urtzi://)
- `cited`: 답에 들어 있던 인용(〔start-end〕 또는 urtzi:// 주소)이 그 문장을 담고 있는지(`ok`). 다른 문서의 주소이면 `why: "other-document"`
- `numbers`, `quotes`: 문장의 숫자와 따옴표 글 가운데 근거에서 찾은 것(`found`)과 못 찾은 것(`missing`)

찾는 방법: 글자와 숫자만 남겨(띄어쓰기·문장부호·대소문자 무시) 두 글자 조각으로 자르고, 문서에서 드문 조각일수록 무겁게 셉니다. 문장 점수는 근거 문장(최대 3개, 각자 새로 보태는 것이 있을 때만)에 있는 조각의 무게 ÷ 전체 무게입니다. 0.6 이상이면 `supported`, 0.35 이상이면 `weak`입니다. 숫자는 근거 문장이나 그 앞뒤 문장에 그대로 있어야 합니다(“06시 12분” 같은 제목 아래 문장). 조사와 띄어쓰기가 달라도 찾지만, 말을 완전히 바꾼 문장이나 여러 곳을 합쳐 낸 결론은 `weak`·`unsupported`로 나올 수 있습니다. `supported`는 문서에 같은 말이 있다는 뜻이지 그 말이 사실이라는 뜻은 아닙니다. 문서는 앞 200만 자까지 봅니다(`truncated`).

## 웹 주소 읽기

`render`, `query`, `outline`, `report`, `resolve`에 파일 대신 `http://`·`https://` 주소를 줄 수 있습니다(`cli/web.js`). HTML(또는 일반 글)만 받고 스크립트는 지우며, 링크는 절대 주소로 바꿉니다. `--scope auto`(기본)는 `<main>`/`<article>`이 있으면 그 부분만, `--scope page`는 전체를 읽습니다. 이 PC·내부 네트워크 주소, 5번 넘는 넘겨주기, 3MB 초과, 15초 초과, HTML이 아닌 형식은 거절하고 종료 코드 4로 끝납니다. 결과의 `provenance`는 `{"origin":"web","url":…,"fetched":…}`입니다.

## board (urtzi.board/1)

입력은 카드 배열 또는 `{ "cards": [...], "options": {...} }`입니다. 카드에는 문자열 `id`, 양수 `w`, `h`가 필요하고 `kin`, `likes`, `avoids`를 쓸 수 있습니다. `options`는 `layoutBoard`의 `previous`, `pins`, `inertia`, `gap`, `pull`입니다. 출력은 `items[]`(id, x, y, w, h), `height`, `movedFraction`이며 `--explain`이면 카드별 설명이 붙습니다.

## 종료 코드

`0` 성공 · `2` 사용법 오류(알 수 없는 옵션, 지원하지 않는 형식) · `3` 입력 오류(파일 없음, 읽기 실패)

## 예

```
node cli/urtzi.js query examples/first-light.html --find 쉼표
→ {"find":"쉼표","count":1,"hits":[{"start":157,"end":159,"rects":[{"x":80.8,"y":299.1,"w":32,"h":26.4}]}], …}
```


## 글꼴 파일로 재기 (`--font`)

`render`·`query`·`report` 등은 기본으로 근사 폭 표(`measure.kind: approx`)를 씁니다. `--font <파일>`을 주면 그 글꼴 파일(.ttf, .otf, .ttc; 모음 파일은 `파일.ttc#1`처럼 번호)의 글자 폭으로 잽니다(`measure.kind: font:<글꼴 이름>@<파일 SHA-256 앞 16자>`, `measure.exact: true`). 파일에 없는 글자는 근사 폭으로 재고 `measure.missing`에 개수와 예를 적습니다. WOFF는 압축된 웹 글꼴이라 받지 않습니다.

```
node cli/urtzi.js render 문서.html --width 600 --font C:\\Windows\\Fonts\\malgun.ttf
```


## 파일 종류와 한글 HWPX

파일 종류는 이름이 아니라 내용(앞부분 바이트, 압축 안의 파일 이름)으로 정합니다(`engine/file-kind.js`). 이름이 다르면 결과의 `source.detected`에 적습니다. 명령줄이 읽는 것: HTML, SVG, 텍스트(.txt, .md 등), Excel(.xlsx), 한글(.hwpx). Word와 PDF는 Windows 앱이 읽습니다. 옛 .hwp/.doc/.xls, 암호 걸린 문서, PowerPoint, 압축 파일, 그림 파일은 이유와 함께 거절합니다(종료 코드 2).

한글 HWPX는 `engine/hwpx-reader.js`가 HTML로 바꿔 배치합니다. 읽지 못한 부분은 `source.skipped`에 `[{what, count}]`로 적습니다(그림, 도형, 차트, 머리말·꼬리말, 메모, 양식 개체 등).
