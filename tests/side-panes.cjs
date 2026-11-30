'use strict';
// node tests/side-panes.cjs — the side panes beside a document: outline, topics grouped with
// the engine's kin grouping, the right pane's local cards, and offsets placed on screen.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const ctx = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
  clusterNative: (w) => JSON.stringify(Array.from(w)) };
vm.createContext(ctx);
for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'native-document.js', 'web-page.js', 'reader-worker.js', 'planner.js', 'kin-preprocess.js', 'side-panes.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8'), ctx, { filename: f });
const nd = vm.runInContext('nativeDocument', ctx);

const html = `<h1>대한민국</h1>
<h2>역사</h2>
<p>고구려 고분군은 2004년 유네스코 세계유산위원회에서 세계유산으로 공식 등재되었다.</p>
<p>발해는 고구려의 정통성을 계승하였고 918년 고려가 건국되었다.</p>
<h2>사회</h2>
<p>대한민국의 인구는 2024년 기준 약 5,175만 명으로 추산된다. 인구 감소가 시작되었다.</p>
<p>개성 역사유적지구는 2013년 유네스코 세계유산위원회에서 세계유산으로 등재되었다.</p>
<p>합계출산율이 낮아 인구 감소와 고령화가 빠르게 진행되고 있다고 통계청은 밝혔다.</p>
<p>회의는 2026년 12월 3일 오후 3시에 서울에서 열린다.</p>`;
const plain = nd.open(html);
const panes = JSON.parse(nd.sidePanes('2026-12-01'));
assert.equal(panes.schema, 'urtzi.panes/1');
assert.deepEqual(panes.outline.map((h) => h.text), ['대한민국', '역사', '사회']);
for (const h of panes.outline) assert.equal(plain.slice(h.start, h.end).trim(), h.text);

// Topics: the two World Heritage paragraphs sit in different sections but belong together.
const heritage = panes.topics.find((t) => t.items.some((i) => i.text.startsWith('고구려 고분군')));
assert(heritage, 'world heritage topic');
assert(heritage.items.some((i) => i.text.startsWith('개성 역사유적지구')), 'grouped across sections');
assert.deepEqual(heritage.sections, ['역사', '사회']);
assert(/세계유산/.test(heritage.label), 'label from shared words: ' + heritage.label);
for (const t of panes.topics) for (const i of t.items) assert(plain.slice(i.start, i.end).startsWith(i.text.replace(/…$/, '')));

// Right pane local cards: a date candidate with its source range, and key sentences, in reading order.
const date = panes.cards.find((c) => c.kind === 'date' && /2026-12-03/.test(c.when));
assert(date, 'date card');
assert(plain.slice(date.start, date.end).includes('12월 3일'));
assert.equal(panes.candidates[date.index].start, date.when);
assert(panes.cards.some((c) => c.kind === 'key'));
// Past dates (2004, 2013, 2024 in the text) are facts, not schedule candidates.
assert(panes.cards.filter((c) => c.kind === 'date').every((c) => c.when >= '2026-12-01'), 'only dates ahead');
for (let i = 1; i < panes.cards.length; i++) assert(panes.cards[i - 1].start <= panes.cards[i].start);

// Same document, same panes.
assert.equal(nd.sidePanes('2026-12-01'), JSON.stringify(panes));

// tops: where offsets are drawn, in one pass, matching locate.
nd.layout(760);
const offsets = [panes.outline[2].start, panes.outline[0].start, date.start, 99999];
const ys = JSON.parse(nd.tops(JSON.stringify(offsets)));
assert(ys[1] < ys[0] && ys[0] < ys[2], 'document order on screen: ' + ys);
assert.equal(ys[0], nd.locate(offsets[0], false));
console.log('PASS side panes: outline, topics across sections, date and key-sentence cards, offsets on screen');

// memoryFor: notes whose evidence is in this file, rejected ones left out.
{
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', 'memory-board.js'), 'utf8'), ctx, { filename: 'memory-board.js' });
  const ev = (file, start) => ({ file, name: 'a.html', start, end: start + 5, quote: 'quote' });
  const log = [
    { v: 1, seq: 1, type: 'note.propose', id: 'n1', by: 'ai', text: 'one', topic: 't', evidence: [ev('C:\\Docs\\A.html', 10)] },
    { v: 1, seq: 2, type: 'note.propose', id: 'n2', by: 'ai', text: 'two', topic: 't', evidence: [ev('C:\\Docs\\B.html', 20)] },
    { v: 1, seq: 3, type: 'note.propose', id: 'n3', by: 'human', text: 'three', topic: 't', evidence: [ev('c:\\docs\\a.html', 30)] },
    { v: 1, seq: 4, type: 'note.accept', id: 'n3' },
    { v: 1, seq: 5, type: 'note.propose', id: 'n4', by: 'ai', text: 'four', topic: 't', evidence: [ev('C:\\Docs\\A.html', 40)] },
    { v: 1, seq: 6, type: 'note.reject', id: 'n4' },
  ].map((e) => JSON.stringify(e)).join('\n');
  const mine = JSON.parse(nd.memoryFor(log, 'C:\\Docs\\A.html'));
  assert.deepEqual(mine.map((n) => [n.id, n.status, n.start]), [['n1', 'proposed', 10], ['n3', 'accepted', 30]]);
  console.log('PASS memory notes for the open file');
}

const longHeading = 'a'.repeat(78) + '😀' + 'long';
const shortened = ctx.UrtziSide.panes('', [{text:longHeading,level:1,start:0,end:longHeading.length}], {}, []).outline[0];
assert.equal(shortened.text, 'a'.repeat(78) + '…');
const codeTopics = ctx.UrtziSide.topics('constructor constructor paragraph one\nconstructor constructor paragraph two', []);
assert(codeTopics[0].words.includes('constructor'));

const inlinePlain = nd.open('<h1>Page</h1><div><h2 style="display:inline">First <b>section</b></h2> [edit]</div><h2>Next</h2>');
const inlineOutline = JSON.parse(nd.sidePanes('2026-12-01')).outline;
assert.deepEqual(inlineOutline.map(h=>h.text), ['Page','First section','Next']);
assert.equal(inlinePlain.slice(inlineOutline[1].start,inlineOutline[1].end),'First section');
