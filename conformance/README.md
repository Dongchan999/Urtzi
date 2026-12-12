# Urtzi conformance cases

A set of small documents and the exact layout the Urtzi engine gives them. If you port the engine to another language, fork it, or change it, run your engine over the same cases and compare: **"Urtzi compatible" means every layout here matches, line by line.**

한국어 요약: 엔진을 다른 언어로 옮기거나 고친 사람이 "같은 결과가 나오나"를 확인하는 시험 세트입니다. `cases/`의 문서를 아래 조건으로 배치해 `urtzi.snap.json`과 줄 단위로 같으면 Urtzi와 호환입니다. 이 저장소에서는 `npm test`가 매번 확인합니다.

```
node cli/urtzi.js check conformance/urtzi.snap.json --text          # this engine against the expected file
node conformance/compare.js your-snapshot.json --text               # another engine's snapshot against it
```

Both exit 0 when everything matches and 1 when a layout differs, and name the first changed line, its source offset, and the text before and after.

## What is fixed

The expected file is `urtzi.snap.json` (format `urtzi.snapshot/1`, see `docs/SNAPSHOT.md`), made with:

```
node cli/urtzi.js snapshot conformance/cases --width 320,760 --out conformance/urtzi.snap.json
```

To match it, an engine must use the same inputs as the command line does:

| Input | Value |
|---|---|
| Widths | 320 and 760 px |
| Reading width | 760 (text columns are at most 760 px wide; `readingWidth` in the engine) |
| Measure | the **approximate measure**: for every code point, `approxEm` in `engine/font-metrics.js` (Hangul, CJK and full-width 1 em; emoji 1.1; A–Z 0.65; m w 0.8; i l j 0.25; a–z 0.52; 0–9 0.55; combining marks 0; space 0.3; tab 1.2; other ASCII 0.32; everything else 0.6), times the font size in px, times 1.05 when the weight is bold or 600–900. Only `+` and `*` — no platform font is involved. |
| Clusters | a long word is split at the end of a line by the cluster rule in `cli/urtzi.js` (`approxMeasure().clusters`): a code point with its combining marks and variation selectors, surrogate pairs and ZWJ sequences kept whole |
| Layout fields | solved by evaluation budget, never by time: 200 evaluations per round, at most 400 rounds |
| Plain text (`.txt`) | read literally: spaces, tabs and empty lines kept (the same path as the app) |

Each entry stores, per file and width, every visual line as `[start, end, x, y, w, h, text]` — `start`/`end` are UTF-16 offsets into the document's source-order text — plus the overflow and the page height, and a hash (`layout`) over all of them. Positions are rounded to 1/100 px.

## The cases

| File | What it checks |
|---|---|
| `01-korean-wrap.html` | Korean breaking at spaces; a very long word split by clusters |
| `02-latin-hyphen-url.html` | breaks after hyphens; a long URL folding after `/ . ? & =` |
| `03-mixed-scripts.html` | Korean, Latin, Japanese, Chinese, numbers, emoji with ZWJ and flags, combining marks |
| `04-whitespace.txt` | literal plain text: indents, tabs, empty lines, no trailing space at a wrap |
| `05-blocks-lists.html` | headings, margins, padding and borders, lists, quotes |
| `06-table.html` | a table with a caption, header cells and a merged cell |
| `07-float-inline-image.html` | text beside a left float, text moving below a float when the side is too narrow, a picture inside a line |
| `08-flex-wrap.html` | flex rows that wrap with row and column gaps; space-between and centring |
| `09-centred-column.html` | a `max-width` column centred with `margin: auto`; centred and right-aligned lines |
| `10-inline-styles-links.html` | bold, italic, underline, code, small and large text in one paragraph; a link; `<br>` |
| `11-svg.svg` | an SVG drawing (its height; SVG text is drawn, not part of the reading text) |
| `12-field.html` | `layout:field` (Urtzi's equilibrium layout) with kin groups |
| `13-clear-flex-grow.html` | a heading with `clear:both` below a float; a `flex:1` column beside a fixed one; wrapped cards that grow by `flex` factors; `max-width` stopping growth; `flex:none` |

## When the engine changes on purpose

A change to the engine that moves any line here fails `npm test`. If the change is intended, run `node cli/urtzi.js check conformance/urtzi.snap.json --update`, commit the new file with the change, and say in the commit which cases moved and why. The engine version in the file (`engine`) tells other engines which version they are compared with.

## Limits

- The cases use the approximate measure, so they test the engine's rules, not a real font's line breaks. A host measuring with a font file (`--font`) gives other numbers by design.
- They cover the command-line inputs (HTML, SVG, TXT). Word, PDF, HWPX and Excel readers turn files into documents first; their own output is not part of this set.
- Thirteen cases are a start, not full coverage. Cases that show a difference between two engines are the most useful ones to add.
