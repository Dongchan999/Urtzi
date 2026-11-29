'use strict';
// node tests/board-app.cjs — the research board as Urtzi.exe draws it: shared replay,
// app links (decisions, evidence), escaping, and the native-document memory helpers
// run the way Engine.cs runs them (globals + script order).
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const U = require('../engine/memory-board.js');

const ev = { file: '근거 문서.html', name: '근거 문서.html', start: 7, end: 12, quote: '둘째 문장', address: 'urtzi://0000000000000000/7-12~00000000' };
const lines = [
  { v: 1, seq: 1, at: 't1', type: 'note.propose', by: 'ai', agent: '조사', id: 'n1', text: '둘째 문장이 <b>두 번</b> 있다 & "따옴표"', topic: '검사', evidence: [ev] },
  { v: 1, seq: 2, at: 't2', type: 'note.propose', by: 'human', id: 'n2', text: '사람 메모', topic: '다른 주제', evidence: [] },
  { v: 1, seq: 3, at: 't3', type: 'note.propose', by: 'ai', id: 'n3', text: '보류될 메모', topic: '검사', evidence: [ev] },
  { v: 1, seq: 4, at: 't4', type: 'note.reject', by: 'human', id: 'n3' },
  { v: 1, seq: 5, at: 't5', type: 'note.accept', by: 'human', id: 'n2' },
].map((e) => JSON.stringify(e)).join('\n') + '\n{broken\n';

// 1. replay and helpers
const r = U.replay(lines);
assert.deepEqual(r.notes.map((n) => n.id + ':' + n.status), ['n1:proposed', 'n2:accepted', 'n3:rejected']);
assert.equal(r.seq, 5); assert.equal(r.problems.length, 1);
assert.equal(U.note(lines, 'n2').text, '사람 메모'); assert.equal(U.note(lines, 'n9'), null);
const next = JSON.parse(U.eventLine(lines, { type: 'note.accept', by: 'human', id: 'n1', at: 'x', skip: undefined }));
assert.deepEqual(next, { v: 1, seq: 6, type: 'note.accept', by: 'human', id: 'n1', at: 'x' });
assert.equal(JSON.parse(U.eventLine(lines, { type: 'note.propose', text: 'a' })).id, 'n6');
const gone = U.without(lines, 'n3');
assert(!gone.includes('보류될 메모') && !gone.includes('"seq":4') && gone.includes('{broken') && gone.endsWith('\n'));
assert.equal(U.without('', 'n1'), '');
// replay rejects a second proposal with the same id instead of overwriting it
assert.equal(U.replay(lines + JSON.stringify({ seq: 9, type: 'note.propose', id: 'n1', text: '덮어쓰기' })).notes[0].text, r.notes[0].text);

// 2. the app board: decision and evidence links per status, text escaped
const html = U.boardHtml(lines, { app: true });
assert(html.includes('href="urtzi:memory?do=accept&amp;id=n1"') && html.includes('href="urtzi:memory?do=reject&amp;id=n1"'));
assert(!html.includes('do=accept&amp;id=n2') && html.includes('do=reject&amp;id=n2'), 'accepted note: no accept link');
assert(html.includes('href="urtzi:evidence?id=n1&amp;i=0"'));
assert(!html.includes('보류될 메모'), 'rejected notes stay off the board');
assert(html.includes('둘째 문장이 &lt;b&gt;두 번&lt;/b&gt; 있다 &amp; &quot;따옴표&quot;'));
assert(html.includes('AI · 조사') && html.includes('읽지 못한 줄 1개'));
// the exported board has no app links
const plainBoard = U.boardHtml(lines, { href: (e) => 'x/' + encodeURIComponent(e.file) });
assert(!plainBoard.includes('urtzi:') && plainBoard.includes('href="x/%EA%B7%BC'));

// 3. native-document bridge: openBoard lays out, links are found where they are drawn
const ctx = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
  clusterNative: (w) => JSON.stringify(Array.from(w)) };
vm.createContext(ctx);
for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'start-page.js', 'urtzi-edit.js', 'native-document.js', 'native-edit.js', 'memory-board.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8'), ctx, { filename: f });
const nd = vm.runInContext('nativeDocument', ctx);
const plain = nd.openBoard(lines);
assert(plain.includes('연구 보드') && plain.includes('둘째 문장이 <b>두 번</b> 있다'), 'plain text shows the note as written');
const frame = JSON.parse(nd.layout(850));
for (const href of ['urtzi:memory?do=accept&id=n1', 'urtzi:memory?do=forget&id=n2', 'urtzi:evidence?id=n1&i=0']) {
  const c = frame.commands.find((x) => x.href === href);
  assert(c, 'drawn: ' + href);
  assert.equal(nd.linkAt(c.x + 1, c.y), href, 'clickable: ' + href);
}
assert.equal(JSON.parse(nd.memoryNote(lines, 'n1')).evidence[0].quote, '둘째 문장');
assert.equal(nd.memoryNote(lines, 'n9'), 'null');
assert.equal(JSON.parse(nd.memoryEvent(lines, JSON.stringify({ type: 'note.reject', by: 'human', id: 'n1' }))).seq, 6);
assert(!nd.memoryWithout(lines, 'n1').includes('"id":"n1"'));
// search for the chat assistant: accepted and proposed only, newest first, words in quotes count
const found = JSON.parse(nd.memorySearch(lines, '', 0));
assert.deepEqual(found.map((n) => n.id), ['n2', 'n1']);
assert.deepEqual(JSON.parse(nd.memorySearch(lines, '둘째 문장', 5)).map((n) => n.id), ['n1']);
assert.deepEqual(JSON.parse(nd.memorySearch(lines, '보류될', 5)), [], 'rejected notes are not offered');
// an empty log still draws a board with a hint
assert(nd.openBoard('').includes('아직 보여 줄 메모가 없습니다'));
// the bundled example log replays without problems and cites first-light.html
const example = fs.readFileSync(path.join(ROOT, 'examples', 'research-memory.jsonl'), 'utf8');
const ex = U.replay(example);
assert.equal(ex.problems.length, 0); assert(ex.notes.length >= 5);
assert(ex.notes.every((n) => n.evidence.every((e) => e.file === 'first-light.html')));
console.log('PASS board replay/helpers, app links and escaping, exported board, native bridge openBoard/linkAt/memory helpers, example log');
// reader worker and web pages through the native bridge, as the app's chat calls them
{
  const ctx2 = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
    clusterNative: (w) => JSON.stringify(Array.from(w)), resolveUrlNative: (base, href) => new URL(href, base).href };
  vm.createContext(ctx2);
  for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'start-page.js', 'urtzi-edit.js', 'native-document.js', 'native-edit.js', 'memory-board.js', 'settings-page.js', 'web-page.js', 'reader-worker.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8'), ctx2, { filename: f });
  const nd2 = vm.runInContext('nativeDocument', ctx2);
  nd2.open('<h1>회의 안내</h1><p>다음 회의는 2026년 12월 3일에 열립니다. 회의 예산은 12억 원입니다. 회의 자료를 읽어 주세요.</p>');
  const rep = JSON.parse(nd2.reportCurrent(2));
  assert.equal(rep.schema, 'urtzi.report/1'); assert.equal(rep.headings[0].text, '회의 안내'); assert.equal(rep.sentences.length, 2);
  assert(rep.dates.some((d) => d.iso === '2026-12-03'));
  const web = JSON.parse(nd2.webRead('<html><head><title>T</title><script>x()</script></head><body><nav>메뉴</nav><main><h2>본문</h2><p>' + '긴 글입니다. '.repeat(40) +
    '<a href="/a?b=1">링크</a></p></main></body></html>', 'https://example.com/x/y', 'auto'));
  assert.equal(web.scope, 'main'); assert.equal(web.title, 'T'); assert(!web.plain.includes('메뉴')); assert.equal(web.headings[0].text, '본문');
  assert(JSON.parse(nd2.reportCurrent(2)).headings[0].text === '회의 안내', 'reading a web page leaves the open document alone');
  assert.equal(JSON.parse(nd2.reportText('가나다. 라마바.', '[]', 1)).schema, 'urtzi.report/1');
  console.log('PASS native bridge: reportCurrent, webRead (main content, headings, open document untouched), reportText');
}
// Excel through the native bridge, as Urtzi.exe opens a workbook and the chat reads cells
{
  const ctx3 = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
    clusterNative: (w) => JSON.stringify(Array.from(w)), resolveUrlNative: (base, href) => new URL(href, base).href };
  vm.createContext(ctx3);
  for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'start-page.js', 'urtzi-edit.js', 'native-document.js', 'native-edit.js', 'memory-board.js', 'settings-page.js', 'web-page.js', 'reader-worker.js', 'sheet-reader.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8'), ctx3, { filename: f });
  const nd3 = vm.runInContext('nativeDocument', ctx3);
  const parts = require('../cli/zip.js').parts(path.join(ROOT, 'examples', 'budget.xlsx'), 'xl/');
  const plain = nd3.openSheet(JSON.stringify(parts), 'budget.xlsx');
  assert(plain.includes('805,500원') && plain.includes('가계부'));
  const frame = JSON.parse(nd3.layout(900));
  assert(frame.commands.length > 50, 'the workbook lays out as tables');
  assert.deepEqual(JSON.parse(nd3.sheetCells('', 'D5')).rows, [['944,700원']]);
  assert.equal(JSON.parse(nd3.sheetCells('가계부', '')).range, 'A1:F8');
  assert.equal(JSON.parse(nd3.reportCurrent(3)).schema, 'urtzi.report/1');
  console.log('PASS native bridge: openSheet lays out tables, sheetCells by range, report on a workbook');
}
{
  // A chosen font file: the app measures with its widths (not Windows'), monospace stays native.
  const ctx4 = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
    clusterNative: (w) => JSON.stringify(Array.from(w)), resolveUrlNative: (base, href) => new URL(href, base).href };
  vm.createContext(ctx4);
  for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'start-page.js', 'urtzi-edit.js', 'native-document.js', 'native-edit.js', 'font-metrics.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8'), ctx4, { filename: f });
  const nd4 = vm.runInContext('nativeDocument', ctx4);
  const b64 = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'fonts', 'pair.ttc')).toString('base64');
  assert.deepEqual(JSON.parse(nd4.fontFaces(b64)).map((f) => f.family), ['DejaVu Sans', 'Noto Sans CJK KR']);
  const metrics = nd4.fontLoad(b64, 1);
  const html = '<p>한글 테스트 가나다 abc</p><pre style="font-family:monospace">abc</pre>';
  const widthsOf = () => { nd4.open(html); return JSON.parse(nd4.layout(600)).commands.filter((c) => c.text).map((c) => [c.text, Math.round(c.width * 100) / 100]); };
  const before = widthsOf();
  assert.equal(nd4.fontUse(metrics), 'Noto Sans CJK KR');
  const after = widthsOf();
  const word = (list, t) => (list.find((c) => c[0] === t) || [null, null])[1];
  assert.notEqual(word(before, '한글'), word(after, '한글'));
  assert.equal(word(after, '한글'), Math.round(2 * 920 * 16 / 1000 * 100) / 100, 'the font file\'s advances at 16px');
  assert.equal(nd4.fontUse(''), ''); assert.deepEqual(widthsOf(), before, 'back to Windows fonts');
  console.log('PASS native bridge: a chosen font file measures the app\'s text, back to Windows fonts');
}
