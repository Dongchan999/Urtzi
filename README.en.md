<img src="assets/mascot.png" width="140" align="right" alt="Urtzi's cat">

# Urtzi

Author: **Dongchan Shin** · started November 25, 2026 · Apache License 2.0 · [한국어 README](README.md)

Urtzi is a **deterministic layout engine** and a Windows **reading app** built on it. The same text, width and font give the same line breaks and positions on every machine, every time. Every glyph on screen keeps its offset in the source text, so an AI can point at "this exact place in the document" and a person can click and check it. The AI only proposes; people decide and grant permissions.

> **Limits first.** The [limits](#limits) are part of every release. Read what does not work before what does.

## Who it is for

- **Developers**: the same layout for the same input everywhere; a command line, an MCP server, layout snapshots for CI, an inspector, JSON formats with a stated promise. Built to be called as a tool by AI agents.
- **Researchers**: every glyph keeps its source offset, so AI answers, summaries and notes carry evidence ("this place in this document"); sentences without evidence in the document are dropped; notes become memory only when a person confirms them.
- **Workplaces where information security keeps AI out**: grade files and folders public, normal, sensitive or blocked; blocked documents go to no AI, sensitive ones only after a yes; with Ollama or an OpenAI-compatible server (LM Studio, llama.cpp) on your own PC nothing leaves it; outline, topics, section summaries and date finding work on the PC with no AI at all.
- **Good-looking pages**: the engine decides line breaks and placement itself so text reads well — it started from wanting a nicer personal website.

## Not goals

- **Replacing Chrome or Firefox.** Matching every web standard is not the aim; pages that read well and exact source offsets are. That is why gaps such as grid and `position` have low priority.
- **Running page scripts.** Left out on purpose, for security and determinism.
- **Pixel-identical rendering.** Pages sent from Chrome follow Chrome's computed values, but the same picture is not promised.
- **AI deciding on its own.** AI finds, reads and proposes; people confirm, grant and grade.

## Who made it, and how

The author is **not a computer science major**. Urtzi began because he wanted to make his own website look nice: he wanted to decide where lines break instead of leaving it to the browser. The small layout engine became a reader for HTML, Word, PDF, Hangul and Excel files; because every glyph knew its place in the source, AI answers could carry exact evidence; notes, a research board, a schedule, side panes and a document map followed.

It was built with Anthropic's Claude. The author set the principles (deterministic results, source offsets for every glyph, people decide), the direction and the priorities, discussing them with Claude; Claude wrote much of the code. The author tested every version on his Windows PC and sent fixes back. The record is in `검증.md` (in Korean) and in the `Co-Authored-By: Claude` lines of the commits.

**No support is promised.** It is not a commercial project. Questions and bug reports may go unanswered; development is slow and follows the author's own use. Total cost so far: 65 USD (OpenAI 30, Claude 30, Google AI Plus 5); no API tokens were bought. Contributions need a DCO sign-off on every commit (`git commit -s`, see `CONTRIBUTING.md`); whether and when they are taken is not promised. You may fork and continue it under the license, but the name "Urtzi" and the mascot (the author's cat) are not licensed: use another name for modified versions (see `NOTICE`).

## Sponsorship

Sponsorship is welcome and appreciated. It does **not** come with support or feature requests. The money goes to Urtzi's future development costs and to starting other projects. Sponsorship is through [Ko-fi](https://ko-fi.com/aspecttools) for now (also behind the Sponsor button on the repository); GitHub Sponsors will be added once approved.

## For developers

Everything below runs on Node.js 18+ on Windows, macOS and Linux, with no dependencies.

```
npm install <path to this folder or the packed .tgz>    # not published to npm yet
npx urtzi render page.html --width 360                  # layout as JSON (urtzi.layout/1)
npx urtzi snapshot site/ --width 360,760                # layout snapshot for CI
npx urtzi check --text                                  # exit 1 when a layout changed
npx urtzi query page.html --inspect 120,340             # boxes and line under a point
npx urtzi render page.html --svg page.svg               # draw it as SVG
npx urtzi evidence report.html --answer answer.md     # which sentences of an AI answer the document supports
npx urtzi-mcp --root ~/Documents                        # MCP server for AI agents
```

- **Layout snapshots** (`docs/SNAPSHOT.md`): because layout is deterministic, a snapshot compares exactly — no screenshots, no tolerance for fonts, anti-aliasing or GPUs. `check` names the first changed line, its source offset, the text before and after, and new overflow. The snapshot file has no time stamps, so git shows only layout changes.
- **Evidence check** (`evidence`, MCP `urtzi_evidence`, and under each answer in the app's AI chat): splits an AI answer into sentences and, for each, finds the document ranges that say the same (with urtzi:// addresses), or marks it unsupported. Numbers and quotations must appear in the sources as written; citations in the answer are checked too. Local and deterministic, no AI. It finds copied and lightly reworded claims; "supported" means the document says it, not that it is true.
- **Inspector**: `query --inspect x,y` (and F12 in the app) lists the boxes under a point from the page down — place, size, margins (and `auto` centring), padding, widths, float, flex, font — and the line there with why it ends where it does (a newline in the source, the end of the paragraph, or the next word against the room left).
- **SVG output**: the engine's paint commands as SVG. Glyphs are drawn by whatever reads the SVG, so with the default approximate measure, letters can be wider or narrower than their places; pass `--font file.ttf` to measure with a real font.
- **Library**: `require('urtzi')` is the engine (`loadDocument`, `layoutDocument`, `paintDocument`, `solveStep`); `urtzi/inspect`, `urtzi/cli`, `urtzi/snapshot`, `urtzi/svg`. TypeScript declarations are in `types/`.
- **Formats and compatibility** (`docs/SCHEMA.md`): every result has a `schema` name. Before 1.0, within one name, listed fields are not renamed or removed; new fields may appear; layout numbers may change between engine versions (that is what `engine` and `urtzi check` are for). Same engine, input, width and measure give byte-identical results.
- **Measuring**: the default measure is an approximate, deterministic table (identical everywhere, but not your real font). `--font` reads advance widths from a font file, so the same file gives the same breaks in every host.
- **Architecture** (`docs/ARCHITECTURE.md`): the engine, the pure modules around it, and the three hosts (Windows app, command line, MCP) that run the same files.
- **Conformance** (`conformance/`): twelve documents and the exact layout this engine gives them at 320 and 760 px. A port or fork is "Urtzi compatible" when every line matches (`node conformance/compare.js your-snapshot.json`).
- **Inputs**: HTML, SVG, TXT, XLSX and HWPX on the command line; DOCX and PDF only in the Windows app. No scripts run; nothing is fetched except an `http(s)` address you give to `render` (static HTML only).

## The Windows app

Download `Urtzi_<version>_Windows_x64_Release.zip` from [Releases](https://github.com/Dongchan999/Urtzi/releases), unzip it into a new folder and run `Urtzi.exe` (built and tested by GitHub Actions from that version's source; it is unsigned, so SmartScreen may warn: choose **More info → Run anyway**). From the source alone, run `Test-Urtzi.cmd` first: it builds `Urtzi.exe` with the .NET Framework compiler that ships with Windows, then runs the self-test. It reads HTML, TXT, Markdown, Word, PDF, Hangul HWPX, Excel and SVG; pages sent from Chrome or Edge with the bundled extension are drawn with the styles Chrome computed. Side panes show a document list, an outline and topics, and an AI pane with section summaries, citations, proposed notes and upcoming dates. The AI chat (OpenAI, Anthropic, Gemini, or Ollama on your own PC) reads the open document with tools and cites places you can click. Per file or folder, you grade documents public, normal, sensitive or blocked: blocked documents are never sent, sensitive ones only after a yes. The UI is in Korean.

## Limits

The full, current list is in Korean in [README.md](README.md#한계와-부족한-점). The main ones:

- **Layout**: no grid, no `position`, no vertical or reversed flex; floats are basic, and `clear` only clears floats in the same block. Flex rows take `flex-grow`, `flex-shrink`, `flex-basis` and `flex`; `flex-basis` counts padding and border like `width` does here. No vertical writing, no right-to-left scripts. Only some CSS properties and selectors; external stylesheets and web fonts are not loaded.
- **Web**: scripts never run; forms, video and iframes are left out; `#fragment` links move within the document (table of contents, footnotes), but Alt+← does not return to the earlier spot in the same document. The page-sending extension is for Chrome and Edge only — there is no Safari version (no Apple device or budget to build and test one).
- **Formats**: no legacy .hwp/.doc/.xls, encrypted documents or PowerPoint. DOCX and PDF only in the Windows app.
- **App**: Windows 10/11 only. No screen-reader document tree.
- **Verification**: one non-major author with Claude; real-world testing on the author's two PCs (a Ryzen AI 9 HX 370 mini PC with 32 GB and an external RTX 5060 Ti, and a low-end Intel N100 mini PC with 16 GB); no professional security audit or code review. Paid-API situations (heavy use, rate limits, cost) are untested; Ollama and OpenAI-compatible local servers were tested only with fake responses.
- **Unsigned executable**: `Urtzi.exe` is not code-signed — there is no money for a signing certificate. Windows SmartScreen may warn ("unknown publisher") and antivirus software may flag it. If that worries you, build it yourself from the source with `Test-Urtzi.cmd` (it uses only the compiler that ships with Windows).
- **Distribution**: not published to npm; no installer; Korean documentation first (this file is the only English one). Before 1.0 the format promise is narrow (see `docs/SCHEMA.md`).

## License

Apache License 2.0 (`LICENSE`); copyright and third-party notices in `NOTICE`. The license does not grant use of the name "Urtzi" or the mascot.
