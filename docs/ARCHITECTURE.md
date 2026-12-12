# How Urtzi is built

This is a map of the code for people who want to read, change or port it. It describes what each part does and how the parts talk; the details are in the files themselves (each starts with a comment saying what it is for).

한국어 요약: 한가운데 결정적인 배치 엔진(`engine/urtzi-engine.js`)이 있고, 그 둘레의 순수 JS 모듈(읽기, 요약, 지도, 들여다보기)이 엔진 결과를 읽습니다. 같은 JS 파일을 세 호스트가 돌립니다: Windows 앱(WPF + Windows에 들어 있는 Chakra), 명령줄(Node), MCP 서버(Node 또는 `Urtzi.exe --mcp`). 호스트는 글자 폭을 재 주고, 파일을 읽고, 그리기 명령을 화면에 그리고, 사람의 결정을 받습니다.

## The picture

```
            files, web pages (static), pages sent from Chrome
                              │
                    readers (bytes → HTML)
     file-kind · sheet-reader · hwpx-reader · web-page · (Word/PDF in C#)
                              │  HTML
                              ▼
 ┌───────────────────────── engine/urtzi-engine.js ─────────────────────────┐
 │ parse HTML → styles (cascade) → box tree → text layout (line breaking)   │
 │ → block layout (floats, flex, tables, layout:field) → paint commands      │
 │ every glyph keeps its UTF-16 offset in plainText                          │
 └──────────────────────────────────────────────────────────────────────────┘
        │ document + paint commands                 ▲ measure(font, text)
        ▼                                           │
  pure modules: inspect · side-panes · doc-map · reader-worker · planner · memory-board
        │
  hosts:  Windows app (src/*.cs)  ·  command line (cli/)  ·  MCP server (mcp/)
```

## The engine (`engine/urtzi-engine.js`)

One file, no dependencies, the same bytes in every host. Its sections, in order:

1. **HTML parser.** Its own; browsers' parsers are not used. Scripts are never run; nothing is fetched (pictures are used only when the document carries them, as `data:` URLs).
2. **Styles.** A CSS parser, selectors and the cascade for the properties Urtzi knows. Unknown properties are ignored.
3. **Box tree.** Block, inline, table, picture and text boxes. Box coordinates are relative to the parent box.
4. **Text layout.** Line breaking with the host's measure: breaks at spaces, after hyphens, inside long URLs after `/ . ? & =`, and inside over-long words by grapheme clusters the host gives. Trailing spaces at a wrap are not drawn.
5. **Block layout.** Margins (with `auto` centring), padding, borders, widths, floats and `clear`, flex rows (with wrapping, `flex-grow`/`flex-shrink`/`flex-basis`), tables, and a reading width that keeps text columns readable.
6. **Equilibrium layout (`layout:field`).** Cards placed by forces (kin groups, likes, avoids). Solved by an evaluation budget (`solveStep`), never by wall-clock time, so the result does not depend on machine speed.
7. **Paint.** A display list of plain objects (`text`, `rect`, `line`, `image`, `path`, `arc`, `link`, …). The engine never draws; hosts do.
8. **Document API.** `loadDocument`, `layoutDocument`, `solveStep`, `paintDocument`, `walkBoxes`, `linkAt`, `anchorOffset` (see `types/index.d.ts`).

**Determinism.** The same HTML, width, reading width and measure give the same lines, byte for byte. The engine reads no clock, no random numbers and no platform state; everything that varies by machine comes in through `measure`. The repository pins four hashes (geometry, equilibrium, command-line render, line breaks) and the conformance cases (`conformance/`), so a change that moves any line is noticed.

**Source offsets.** With `selectable: true` the engine builds `plainText` (the document's text in reading order: an empty line between blocks, `\t` between cells of a table row, `\n` between rows) and puts on every text command the `offset` of its first character. Selection, copying, search, citations, the side panes, the inspector and `urtzi://` addresses all use these offsets. An address is `urtzi://<16 hex of the source sha256>/<start>-<end>~<8 hex of sha256(the text)>`, so it can be checked and found again after the file changes (`resolve`). `engine/text-address.js` makes, parses and resolves addresses for every host; the format is in [ADDRESS.md](ADDRESS.md).

## Pure modules around the engine (`engine/`)

They read a laid-out document or its text and return data; they change nothing and run in every host.

| File | What it does |
|---|---|
| `native-document.js` | The app's side of the engine: keeps the current document, measures through the host, pages the paint commands for scrolling, and exposes the functions `src/Engine.cs` calls |
| `inspect.js` | The layout inspector: boxes under a point with their styles, the line there and why it ends (F12, `query --inspect`) |
| `side-panes.js` | Outline, topics (kin groups of paragraphs), section summaries chosen on the PC, the AI summary request and the check of its quotes |
| `doc-map.js` | The document map: sections as boxes, ties by order, shared words and figures, lines routed around boxes |
| `reader-worker.js` | Key sentences, words, dates and figures, with no AI |
| `evidence-check.js` | Each sentence of an AI answer against the document: the ranges that support it, or that none does; with no AI |
| `kin-preprocess.js` | Word sets for kin groups |
| `planner.js`, `memory-board.js` | Schedule and research-board pages and their logs |
| `start-page.js`, `settings-page.js` | The app's own pages, drawn by the engine from host data (links use the `urtzi:` scheme, honoured only on these pages) |
| `file-kind.js` | What a file is, from its bytes |
| `sheet-reader.js`, `hwpx-reader.js`, `web-page.js` | Excel, Hangul HWPX and static web pages to HTML |
| `font-metrics.js` | Advance widths from a font file (`--font`), and the approximate measure every host can reproduce |
| `word-pages.js` | Page geometry for Word documents (the app's DOCX reader gives it paragraphs) |
| `urtzi-chart.js`, `urtzi-edit.js` | Charts from tables; the plain-text editor core |

## Hosts

A host does four things: measure text, read files, draw paint commands, and take the person's decisions.

### Windows app (`src/*.cs`, `build.ps1`)

- WPF on .NET Framework 4.8, compiled by the C# 5 compiler that ships with Windows; no NuGet packages.
- **`Engine.cs`** runs the `engine/*.js` files (embedded in `Urtzi.exe`) in **Chakra**, the JavaScript runtime that ships with Windows, through its JSRT API. Fonts are measured with WPF and handed to the engine as `measure`.
- **`DocumentView.cs`** draws paint commands with WPF's drawing API, keeps a paint index for scrolling, handles selection, links, table scrolling, middle-button auto-scroll and the inspector overlay.
- `Program.cs` builds the window; `Reader` is one class split over many files by feature (`SidePanes.cs`, `ChatPane.cs`, `ChatTools.cs`, `LocalAi.cs`, `Planner.cs`, `Library.cs`, `DocMap.cs`, `Inspector.cs`, `SettingsScreen.cs`, …).
- Word (`Word*.cs`) and PDF (`Pdf*.cs`, the Windows PDF parser in a bounded child process) are read in C#; the rest by the engine modules.
- **AI.** `ChatPane.cs`/`ChatTools.cs`/`AskSelection.cs`/`LocalAi.cs` talk to OpenAI, Anthropic, Gemini, Ollama or an OpenAI-compatible server on this PC (LM Studio, llama-server; `/v1/chat/completions`, loopback addresses only). The AI gets tools to read the open document; every send passes the person's rules (`GradeButton.cs`, `cli/rules.js`): blocked documents are never sent, sensitive ones after a yes (except to Ollama or the local server on this PC). Keys are encrypted with the Windows user account (DPAPI).
- **Chrome.** `ChromeHost.cs`/`ChromeLink.cs` register `Urtzi.exe` as the native messaging host of the `chrome/` extension; Chrome starts Urtzi to hand over a page, so no port is opened.
- `SelfTest.cs` is the regression test the person runs (`Test-Urtzi.cmd` → `Urtzi.exe --self-test`).

Data stays on the PC: reading history, recent files, settings, collections, summaries and chats under `%LOCALAPPDATA%\Urtzi\Reading`; the memory log, schedule and rules in the memory folder (default `Documents\Urtzi`); pages from Chrome in `Documents\Urtzi\웹에서 보낸 페이지`.

### Command line (`cli/`)

Node.js 18+, no packages. `cli/urtzi.js` loads the same engine and modules, measures with the approximate measure or a font file, and prints JSON (`render`, `query`, `outline`, `report`, `resolve`, `board`); `snapshot.js` and `svg.js` add layout snapshots and SVG; `memory.js`, `rules.js`, `plan.js`, `search.js`, `web.js` are the person's side of memory, rules, schedule, folder search and static web reading. See `docs/CLI.md`.

### MCP server (`mcp/`)

`mcp/urtzi-mcp.js` serves the command line's functions as MCP tools over stdio, limited to a document folder. On Windows the same files run inside `Urtzi.exe --mcp`: `McpHost.cs` gives Chakra just enough of Node (`mcp/chakra-host.js`) to load them, so no Node.js and no separate executable are needed, and the AI sees the same line breaks as the app. Results that carry document text are marked as data, not instructions. See `docs/MCP.md`.

## Principles the code keeps

- **Deterministic:** no clocks, random numbers or machine speed in layout results.
- **Offsets everywhere:** anything shown from a document can be traced back to its characters.
- **People decide:** the AI proposes notes, schedule items and summaries; a person confirms. Rules and leases (`docs/RULES.md`) say what an agent may read or do.
- **Nothing hidden leaves the PC:** no telemetry; network only for an AI provider the person chose, a static page they asked for, or pictures the Chrome extension embeds when asked.
- **Limits are written down:** in the README, per version.
