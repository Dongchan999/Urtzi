'use strict';
// node tests/evidence.cjs — the evidence check (engine/evidence-check.js): each sentence of an AI
// answer against the document, with the ranges that support it; the app bridge and the command line.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const Ev = require('../engine/evidence-check.js');

const doc = `분기 보고서

2026년 3분기 매출은 12억 원으로 전년보다 15% 늘었다. 새 공장은 대전에 짓기로 했고, 착공은 2027년 3월이다.
회의는 매주 화요일 오전 10시에 열린다. 담당자는 김민수 팀장이다.
고객 불만은 배송 지연이 가장 많았다. "배송 시간을 하루 줄이겠다"고 대표가 말했다.`;
const at = (t) => { const i = doc.indexOf(t); assert(i >= 0, t); return i; };
const sales = at('2026년 3분기'), salesEnd = doc.indexOf('.', sales) + 1;
const answer = `요약하면 다음과 같습니다:
- 3분기 매출은 12억 원이었고 전년 대비 15% 증가했습니다.〔${sales}-${salesEnd}〕
- 새 공장은 대전에 짓고 2027년 3월에 착공합니다.
- 회의는 매주 화요일 오전 11시에 열립니다.
- 직원 수는 120명으로 늘었습니다.
- 대표는 “배송 시간을 하루 줄이겠다”고 했습니다. 〔0-5〕
- 고객 불만은 주로 배송 지연이었습니다.
더 궁금한 점이 있나요?`;

const r = Ev.check(answer, doc);
assert.equal(r.schema, 'urtzi.evidence/1');
assert.deepEqual(JSON.stringify(Ev.check(answer, doc)), JSON.stringify(r), 'deterministic');
assert.deepEqual(r.sentences.map((s) => s.status),
  ['skipped', 'supported', 'supported', 'weak', 'unsupported', 'weak', 'supported', 'skipped']);
assert.deepEqual(r.counts, { sentences: 8, supported: 3, weak: 2, unsupported: 1, skipped: 2 });
for (const s of r.sentences) {
  assert.equal(answer.slice(s.start, s.end), s.text, 'sentence offsets are in the answer');
  for (const x of s.sources) {
    assert(x.start >= 0 && x.end <= doc.length && x.end > x.start);
    assert.equal(doc.slice(x.start, x.end).replace(/\s+/g, ' ').slice(0, 50), x.text.slice(0, 50), 'source offsets are in the document');
  }
}
const [lead, cited, plant, meeting, staff, quote, complaints, question] = r.sentences;
assert.deepEqual(lead.reasons, ['lead-in']);
assert.deepEqual(question.reasons, ['question']);
// a cited range that holds the sentence is its source; the figures are in it
assert.deepEqual(cited.cited.map((c) => c.ok), [true]);
assert.equal(cited.sources[0].how, 'cited'); assert.equal(cited.sources[0].start, sales);
assert.deepEqual(cited.numbers, { found: ['3', '12', '15'], missing: [] });
// reworded, found without a citation
assert.equal(plant.sources[0].how, 'match'); assert.equal(plant.sources[0].start, at('새 공장'));
// the wrong hour: found, but the number is not in the source
assert.deepEqual(meeting.numbers.missing, ['11']); assert(meeting.reasons.includes('number-not-in-source'));
assert.equal(meeting.sources[0].start, at('회의는'));
// nothing like it in the document: no sources offered
assert.equal(staff.sources.length, 0); assert(staff.reasons.includes('little-match') || staff.reasons.includes('no-match'));
// the quotation is in the document word for word, but the citation points at the title
assert.equal(quote.quotes.found.length, 1); assert.equal(quote.sources[0].how, 'quote');
assert.equal(doc.slice(quote.sources[0].start, quote.sources[0].end), '배송 시간을 하루 줄이겠다');
assert.deepEqual(quote.cited.map((c) => c.ok), [false]); assert(quote.reasons.includes('citation-off'));
assert.equal(complaints.sources[0].start, at('고객 불만'));

// a misquote is not supported even when the rest matches
const misquote = Ev.check('대표는 “배송 시간을 이틀 줄이겠다”고 말했습니다.', doc).sentences[0];
assert.deepEqual(misquote.quotes.missing, ['배송 시간을 이틀 줄이겠다']);
assert.notEqual(misquote.status, 'supported');

// figures in a heading next to the matched sentence count ("06시 12분" above its note)
const notes = '창가에서 적은 것\n\n06시 12분\n\n맞은편 벽돌 사이의 흰 줄이 드러났다. 먼 산은 아직 회색이다.';
const n = Ev.check('06시 12분에 맞은편 벽돌 사이로 흰 줄이 드러났습니다.', notes).sentences[0];
assert.equal(n.status, 'supported'); assert.deepEqual(n.numbers.missing, []);

// English, sentence splitting around decimals and abbreviations
const en = Ev.check('Revenue rose 15 percent to 12.5 million pounds. The plant will be built in Leeds. The CEO resigned in May.',
  'Q3 report. Revenue rose by 15% to 12.5 million pounds. The board decided to build the new plant in Leeds next year.');
assert.deepEqual(en.sentences.map((s) => s.status), ['supported', 'supported', 'unsupported']);
assert.deepEqual(en.sentences[0].numbers.found, ['15', '12.5']);

// urtzi:// addresses are citations too; one from another document is never "ok"
const addr = 'urtzi://' + 'a'.repeat(16) + '/' + sales + '-' + salesEnd + '~12345678';
const other = Ev.check('3분기 매출은 12억 원이었습니다 ' + addr, doc, { docHash: 'b'.repeat(64) }).sentences[0];
assert.equal(other.cited[0].why, 'other-document');
const same = Ev.check('3분기 매출은 12억 원이었습니다 ' + addr, doc, { docHash: 'a'.repeat(64) }).sentences[0];
assert.equal(same.cited[0].ok, true);

// nothing to check, and limits
assert.equal(Ev.check('', doc).sentences.length, 0);
assert.equal(Ev.check('네.', doc).sentences[0].status, 'skipped');
assert.equal(Ev.check('아무 문장이나 써 봅니다.', '').sentences[0].status, 'unsupported');
assert.deepEqual(Ev.answerSentences('첫째 문장이다. 〔1-2〕 둘째 문장이다.').map((s) => s.end), [14, 23], 'a citation after the full stop stays with its sentence');

// the app's bridge (native-document.js): the open document, or the text the answer was about
const ctx = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (c) => /\p{L}/u.test(String.fromCodePoint(c)) ? 1 : 0,
  clusterNative: (w) => JSON.stringify(Array.from(w)) };
vm.createContext(ctx);
for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'native-document.js', 'web-page.js', 'reader-worker.js', 'kin-preprocess.js', 'side-panes.js', 'evidence-check.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8'), ctx, { filename: f });
const nd = vm.runInContext('nativeDocument', ctx);
const plain = nd.open(fs.readFileSync(path.join(ROOT, 'examples', 'first-light.html'), 'utf8'));
const viaApp = JSON.parse(nd.evidenceCheck('책장을 한 장 넘기자 그림자가 책등 쪽으로 짧아졌습니다. 창밖에는 비가 내렸습니다.', ''));
assert.deepEqual(viaApp.sentences.map((s) => s.status), ['supported', 'unsupported']);
assert.equal(plain.slice(viaApp.sentences[0].sources[0].start, viaApp.sentences[0].sources[0].end), '종이 위를 가로지르던 그림자가 책등 쪽으로 짧아졌다.');
assert.equal(JSON.parse(nd.evidenceCheck('회의는 매주 화요일 오전 10시에 열립니다.', doc)).sentences[0].status, 'supported', 'given text wins over the open document');

// command line: addresses that resolve, the answer from a file or standard input
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-evidence-'));
const answerFile = path.join(work, 'answer.md');
fs.writeFileSync(answerFile, '﻿- 책장을 한 장 넘기자 그림자가 책등 쪽으로 짧아졌습니다.\n- 창밖에는 비가 내렸습니다.\n');
const cli = (args, input) => JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'cli', 'urtzi.js'), ...args], { encoding: 'utf8', input }));
const example = path.join(ROOT, 'examples', 'first-light.html');
const out = cli(['evidence', example, '--answer', answerFile]);
assert.equal(out.schema, 'urtzi.evidence/1'); assert.equal(out.source.name, 'first-light.html');
assert.deepEqual(out.counts, { sentences: 2, supported: 1, weak: 0, unsupported: 1, skipped: 0 });
const src = out.sentences[0].sources[0];
const back = cli(['resolve', example, src.address]);
assert.equal(back.status, 'exact'); assert.equal(back.text, '종이 위를 가로지르던 그림자가 책등 쪽으로 짧아졌다.');
assert.deepEqual(cli(['evidence', example, '--answer', '-'], fs.readFileSync(answerFile, 'utf8')).counts, out.counts);
assert.throws(() => execFileSync(process.execPath, [path.join(ROOT, 'cli', 'urtzi.js'), 'evidence', example], { stdio: 'pipe' }), /needs --answer/);

console.log('PASS evidence: sentences, cited ranges, quotations, numbers, addresses, English, app bridge, command line');
