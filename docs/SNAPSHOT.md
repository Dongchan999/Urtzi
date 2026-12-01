# 배치 스냅샷과 비교 (CI)

Urtzi는 같은 글, 같은 폭, 같은 글꼴이면 어느 컴퓨터에서나 줄바꿈과 위치가 똑같습니다. 이 성질로 "배치가 바뀌었는지"를 정확히 검사합니다. 스크린샷 비교처럼 글꼴 렌더링, 안티에일리어싱, GPU 차이로 헛경보가 나지 않고, 바뀌었으면 **몇 번째 줄이, 원문 몇 번째 글자부터, 무엇에서 무엇으로** 바뀌었는지 알려 줍니다.

```
node cli/urtzi.js snapshot <파일이나 폴더...> [--width 360,760] [--font 글꼴.ttf] [--out urtzi.snap.json] [--text]
node cli/urtzi.js check [urtzi.snap.json] [--update] [--text]
```

## 스냅샷 만들기

```
node cli/urtzi.js snapshot site/ --width 360,760,1200
```

- 폴더는 이름 순으로 훑고 `.html` `.htm` `.svg` `.txt` `.xlsx` `.hwpx`만 담습니다. 점으로 시작하는 폴더와 `node_modules`는 건너뜁니다.
- 파일마다, 폭마다 한 항목을 만듭니다. 항목에는 눈에 보이는 줄마다 원문 범위·위치·크기·글, 넘침 목록, 그리고 이것들의 해시(`layout`)가 들어갑니다.
- 결과 파일(`urtzi.snap.json`, 형식 `urtzi.snapshot/1`)에는 **시각이 없습니다.** 배치가 그대로면 파일도 그대로라서, 저장소에 넣어 두면 git diff에 배치 변화만 보입니다. 파일 경로는 스냅샷 파일 기준 상대 경로입니다.
- 글자 폭은 기본으로 근사 측정기를 씁니다. 실제 글꼴로 재려면 `--font`로 글꼴 파일을 주세요. 스냅샷에 그 경로가 남아 `check`도 같은 글꼴로 잽니다. 근사 측정기도 결정적이라 비교에는 문제가 없지만, 실제 화면의 줄바꿈과는 다를 수 있습니다.

## 비교하기

```
node cli/urtzi.js check --text
```

```
CHANGED  a.html @360px (the file changed)  height 131 -> 179  lines 2 -> 4
  rewrapped from line 2 (source offset 4): 1 line(s) -> 3
  - 2 [4-13] y=90.88 "짧은 문장입니다."
  + 2 [4-23] y=90.88 "이제는 훨씬 길어진 문장이라서 좁은"
  + 3 [24-48] y=114.88 "폭에서는 다음 줄로 넘어갑니다. 이제는 훨씬"
  + 4 [49-59] y=138.88 "길어진 문장입니다."
  ! new overflow: line [60-101] by 199.2px "…"
FAIL  2/4 layouts unchanged
```

- 종료 코드: 모두 같으면 **0**, 하나라도 바뀌었거나 파일이 없어졌으면 **1**, 사용법 오류는 **2**. CI에서 그대로 실패 신호로 씁니다.
- `--text` 없이 쓰면 JSON(`urtzi.check/1`)이 나옵니다. 항목마다 `status`(`same`, `changed`, `missing`), 바뀐 경우 `sourceChanged`(파일 자체가 바뀌었는지, 아니면 엔진·글꼴·옵션 때문인지), `height`, `lineCount`, `diff`, `overflowAdded`, `overflowGone`이 붙습니다.
- `diff`는 앞뒤로 같은 줄을 빼고 남은 구간입니다. `firstLine`(1부터), `from`(그 줄의 원문 위치), 바뀌기 전과 후의 줄 수, 그리고 처음 다섯 줄의 전후입니다. 구간의 글과 원문 범위가 같고 위치만 다르면 `kind: "moved"`(위에서 무언가 커지거나 줄어 밀린 것), 아니면 `"rewrapped"`입니다.
- 바뀐 배치가 의도한 것이면 `check --update`로 스냅샷을 새 배치로 바꿉니다. 없어진 파일은 스냅샷에서 빠집니다.

## GitHub Actions 예

```yaml
name: layout
on: [push, pull_request]
jobs:
  layout:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: node urtzi/cli/urtzi.js check site/urtzi.snap.json --text
```

## 한계

- 명령줄은 HTML·SVG·TXT·XLSX·HWPX만 읽습니다. DOCX·PDF는 Windows 앱에서만 읽혀 스냅샷에 넣을 수 없습니다.
- 바깥 스타일 파일과 웹 글꼴은 읽지 않습니다. 페이지 안의 스타일과 `--font`의 글꼴로만 배치합니다. 브라우저와 똑같은 배치를 검사하는 도구가 아니라, **Urtzi 배치가 바뀌었는지**를 검사하는 도구입니다.
- 줄마다 글을 담으므로 아주 긴 문서를 여러 폭으로 담으면 스냅샷 파일이 커집니다.
