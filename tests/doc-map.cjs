'use strict';
// node tests/doc-map.cjs — the document map: chapters as columns, sections stacked, lines for
// order, shared words and the same figure, each with its source; same text, same map.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), vm = require('vm');
const ctx = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
  clusterNative: (w) => JSON.stringify(Array.from(w)) };
vm.createContext(ctx);
for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'native-document.js', 'web-page.js', 'reader-worker.js', 'planner.js', 'kin-preprocess.js', 'side-panes.js', 'doc-map.js'])
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'engine', f), 'utf8'), ctx, { filename: f });
const nd = vm.runInContext('nativeDocument', ctx);

const html = `<h1>대한민국</h1><p>대한민국은 동아시아의 한반도 남부에 있는 민주공화국이다. 인구는 약 5,175만 명이다.</p>
<h2>역사</h2><p>고조선 이후 여러 나라가 한반도에 세워졌다. 고구려와 백제와 신라가 경쟁했다.</p>
<h3>고대</h3><p>고구려 고분군은 2004년 유네스코 세계유산위원회에서 세계유산으로 등재되었다. 고구려의 벽화가 유명하다.</p>
<h3>근대</h3><p>1948년 정부가 수립되었다. 이후 전쟁과 산업화를 거쳤다.</p>
<h2>사회</h2><p>대한민국의 인구는 2024년 기준 약 5,175만 명으로 추산된다. 출산율이 낮다.</p>
<h3>문화유산</h3><p>개성 역사유적지구는 2013년 유네스코 세계유산위원회에서 세계유산으로 등재되었다. 고구려와 고려의 유적이 많다.</p>`;
const plain = nd.open(html);
const map = JSON.parse(nd.docMap(''));
assert.equal(map.schema, 'urtzi.map/1');
const heads = map.nodes.filter((n) => n.head);
assert.deepEqual(heads.map((n) => n.title.join(' ')), ['대한민국', '역사', '사회'], 'the single h1 is the title: chapters are the h2s; the lead keeps the title');
const col = (t) => map.nodes.find((n) => n.title.join(' ') === t).col;
assert.equal(col('고대'), col('역사')); assert.equal(col('문화유산'), col('사회'));
// boxes in a column do not overlap; columns go left to right
for (const a of map.nodes) for (const b of map.nodes) if (a !== b && a.col === b.col) assert(a.y + a.h <= b.y || b.y + b.h <= a.y, 'no overlap');
assert(heads[0].x < heads[1].x && heads[1].x < heads[2].x);
// lines
const next = map.edges.filter((e) => e.kind === 'next');
assert.equal(next.length, 2);
const byId = Object.fromEntries(map.nodes.map((n) => [n.id, n]));
const related = map.edges.filter((e) => e.kind === 'related').map((e) => [byId[e.from].title.join(' '), byId[e.to].title.join(' '), e.label]);
assert(related.some(([a, b]) => a === '고대' && b === '문화유산'), 'heritage sections in two chapters are tied: ' + JSON.stringify(related));
const same = map.edges.find((e) => e.kind === 'same');
assert(same && /5,175만/.test(same.label), 'the same figure in two places');
assert.equal(plain.slice(same.a.start, same.a.end).replace(/\s/g, ''), plain.slice(same.b.start, same.b.end).replace(/\s/g, ''));
for (const n of map.nodes) assert(n.start >= 0 && n.end <= plain.length && n.end >= n.start);
// same text, same map
assert.equal(nd.docMap(''), JSON.stringify(map));
// an AI summary's first line takes the box when there is one
const ai = { sections: [{ index: 0, title: '', lines: [{ text: 'AI가 쓴 개요 요약', start: 0, end: 5 }] }] };
const withAi = JSON.parse(nd.docMap(JSON.stringify(ai)));
assert.equal(withAi.nodes[0].text[0], 'AI가 쓴 개요 요약'); assert.equal(withAi.nodes[0].by, 'ai');
// a document without headings: one column
nd.open('<p>' + '제목 없는 긴 글. '.repeat(50) + '</p>');
assert.equal(JSON.parse(nd.docMap('')).columns, 1);
console.log('PASS document map: chapters as columns, no overlap, next/related/same lines with sources, deterministic, AI first lines');
