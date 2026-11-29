'use strict';
// node tests/reader-worker.cjs — the KB-class reader worker: deterministic, every finding
// points at its source text, Korean particles, dates, figures, and it runs without Node.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), vm = require('vm');
const W = require('../engine/reader-worker.js');
const cli = require('../cli/urtzi.js');

const text = '2026년 회의 안내\n다음 주 회의는 2026년 12월 3일 오후 3시 30분에 본사 3층에서 열립니다. ' +
  '회의에서는 내년 예산 12억 원과 인력 15명 충원을 논의합니다.\n지난 분기 매출은 전년보다 12.5% 늘었고, 영업이익은 3,200만 원이었습니다. ' +
  '예산 논의가 이번 회의의 핵심입니다.\n참석자는 회의 자료를 11월 30일까지 읽어 주세요. 문의는 2026-11-28 이후 받습니다. 비용은 $1,200입니다.';
const r = W.report(text, { headings: [{ level: 1, text: '2026년 회의 안내', start: 0, end: 10 }], sentences: 3 });
assert.equal(r.schema, 'urtzi.report/1');
assert.equal(JSON.stringify(W.report(text, { headings: [{ level: 1, text: '2026년 회의 안내', start: 0, end: 10 }], sentences: 3 })), JSON.stringify(r), 'deterministic');
for (const f of [].concat(r.sentences, r.dates, r.figures)) assert.equal(text.slice(f.start, f.end), f.text, 'offsets point at the text: ' + f.text);
assert.equal(r.keywords[0].word, '회의'); assert(r.keywords[0].count >= 4, 'particles stripped: 회의는/회의에서는/회의의 → 회의');
assert(!r.keywords.some((k) => k.word === '회'), '회의 keeps its last syllable');
assert.equal(r.sentences.length, 3);
assert(r.sentences.some((s) => s.text.includes('12월 3일')), 'a sentence with a date and place is picked');
assert(r.sentences.every((s, i, a) => i === 0 || a[i - 1].start < s.start), 'reading order');
assert(!r.sentences.some((s) => s.text === '2026년 회의 안내'), 'headings are not key sentences');
const iso = r.dates.map((d) => d.iso).filter(Boolean);
assert.deepEqual(iso, ['2026', '2026-12-03', '2026-11-28']);
assert(r.dates.some((d) => d.text === '오후 3시 30분') && r.dates.some((d) => d.text === '11월 30일') && r.dates.some((d) => d.text === '다음 주' && d.relative));
assert.deepEqual(r.figures.map((f) => f.kind + ':' + f.text), ['money:12억 원', 'quantity:15명', 'percent:12.5%', 'money:3,200만 원', 'money:$1,200']);
assert(!r.figures.some((f) => f.text === '2026년' || f.text === '3일'), 'numbers inside dates are not figures');
assert.equal(W.report('2026-02-30에 만나요.').dates.find((d) => d.text === '2026-02-30').iso, undefined, 'impossible dates get no iso');
assert.deepEqual(['빛을', '회의', '책이', '문장을', "reader's"].map(W.stem), ['빛', '회의', '책', '문장', 'reader']);
const change = '전년 대비 -1.5%p, 전월 대비 +2%';
assert.deepEqual(W.report(change).figures.map(f => change.slice(f.start,f.end)), ['-1.5%p','+2%']);
// sentence splitting keeps decimals together
assert.deepEqual(W.sentences('값은 3.5입니다. 다음!').map((s) => s.end - s.start), [10, 3]);
// English, empty and long texts
const en = W.report('The reader worker reads text. The worker reports key sentences. Reports help the reader decide what to read next.');
assert(en.keywords.some((k) => k.word === 'reader') && en.sentences.length > 0);
assert.deepEqual(W.report('').sentences, []);
const long = W.report('가'.repeat(50), { maxChars: 10 });
assert(long.truncated && long.characters === 10 && long.notes.length);
// a real document with its outline: headings carried over, offsets valid against the layout text
const rr = cli.render(cli.readSource(path.join(__dirname, '..', 'examples', 'first-light.html')), { width: 760, readingWidth: 760 });
const doc = W.report(rr.plain, { headings: cli.outline(rr).items.filter((i) => i.kind === 'heading') });
assert.equal(doc.headings.length, 5);
for (const s of doc.sentences) assert.equal(rr.plain.slice(s.start, s.end), s.text);
// runs with no Node globals (as in Windows' Chakra): only the script itself
const ctx = {}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'engine', 'reader-worker.js'), 'utf8'), ctx);
assert.equal(JSON.stringify(vm.runInContext('UrtziReader.report(' + JSON.stringify(text) + ', {sentences:3, headings:[{level:1,text:"2026년 회의 안내",start:0,end:10}]})', ctx)), JSON.stringify(r));
assert(fs.statSync(path.join(__dirname, '..', 'engine', 'reader-worker.js')).size < 20000, 'stays KB-sized');
console.log('PASS reader worker: deterministic, offsets, particles, sentences, dates, figures, English, limits, real document, no host globals');
