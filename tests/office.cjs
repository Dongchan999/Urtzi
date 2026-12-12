'use strict';
// node tests/office.cjs — Word and PDF read through the Windows app's own readers (cli/office.js).
// Under Node there are none, so this test stands in for them with rows like src/WordText.cs gives
// and a text like the PDF text view's; tests/office-windows.cjs runs the real ones in Urtzi.exe.
const assert = require('assert').strict;
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const cliPath = path.join(ROOT, 'cli', 'urtzi.js');
const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-office-'));
const docs = path.join(work, 'docs'), mem = path.join(work, 'mem');
fs.mkdirSync(docs); fs.mkdirSync(mem);
const word = path.join(docs, '보고서.docx'), pdf = path.join(docs, '지면.pdf');
fs.copyFileSync(path.join(ROOT, 'examples', 'reading-layout.docx'), word);
fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'korean-pages.pdf'), pdf);
try {
  // ------------------------------------------------------------ without the readers (Node)
  const plainNode = run('address', word, '--find', '본문');
  assert.equal(plainNode.status, 2, 'Word needs the Windows app under Node');
  assert(/Windows app/.test(plainNode.stderr));
  assert.equal(require(path.join(ROOT, 'cli', 'office.js')).available, false);

  // ------------------------------------------------------------ the readers, as the host gives them
  const edge = () => [0, 1, 2, 3].map(() => ({ size: 1, color: '#000000' }));
  const ROWS = () => [{ width: 11906, height: 16838, paragraphs: [
    { text: '분기 보고서', level: 1 },
    { text: '매출은 지난 분기보다 늘었습니다.' },
    { text: '지역\t매출', table: 0, grid: [2000, 2000], cells: [{ text: '지역', span: 1, edges: edge() }, { text: '매출', span: 1, edges: edge() }] },
    { text: '서울\t12', table: 0, grid: [2000, 2000], cells: [{ text: '서울', span: 1, edges: edge() }, { text: '12', span: 1, edges: edge() }],
      visuals: [{ key: 'c1', chart: { type: 'bar', title: '매출', stacked: false, categories: ['1분기', '2분기'], series: [{ name: '서울', values: [12, null] }, { name: '부산', values: [0.1 + 0.2, 7] }] } }] },
    { text: '줄 바꿈이\n있는 문단' },
    { text: '끝맺음 문단입니다.' },
  ] }];
  const PDF = { text: '첫 쪽의 글입니다.\n둘째 쪽에는 결론이 있습니다.\n\n넷째 쪽', starts: [0, 11, 28, 29] };
  let pdfReads = 0;
  require.cache[require.resolve(path.join(ROOT, 'cli', 'office.js'))] = { id: 'office', filename: 'office', loaded: true,
    exports: { available: true, wordSections: () => ROWS(), pdfText: () => { pdfReads++; return JSON.parse(JSON.stringify(PDF)); } } };
  const cli = require(cliPath);
  const W = require(path.join(ROOT, 'engine', 'word-pages.js'));
  const lay = (src) => cli.render(src, { width: 760, readingWidth: 760 });

  // The reading text is the app's (engine/word-pages.js over the same rows), character for character:
  // table cells joined by tabs, chart data as rows after the row that holds the chart.
  const src = cli.readSource(word);
  assert.equal(src.text, W.open(ROWS()).plainText);
  assert.equal(src.text, '분기 보고서\n매출은 지난 분기보다 늘었습니다.\n지역\t매출\n서울\t12\n항목\t서울\t부산\n1분기\t12\t0.30000000000000004\n2분기\t\t7\n줄 바꿈이\n있는 문단\n끝맺음 문단입니다.');
  assert.equal(src.sha256, require('crypto').createHash('sha256').update(fs.readFileSync(word)).digest('hex'), 'the fingerprint is the file\'s bytes');
  const r = lay(src);
  assert.equal(r.plain, src.text, 'offsets are the app\'s');
  assert.deepEqual([r.out.source.type, r.out.source.kind], ['txt', 'docx']);
  const a = cli.address(r, { find: '늘었습니다' });
  assert.equal(a.text, '늘었습니다'); assert(a.address.startsWith('urtzi://' + src.sha256.slice(0, 16) + '/'));
  assert.equal(cli.resolve(lay(cli.readSource(word)), a.address).status, 'exact', 'the same file gives the same address');
  assert.equal(cli.resolve(r, cli.address(r, { find: '0.30000000000000004' }).address).text, '0.30000000000000004', 'chart values as the app writes them');
  // a literal text is used as given: a carriage return in a Word row stays where the app has it
  const cr = ROWS(); cr[0].paragraphs[1].text = '가\r나';
  require.cache[require.resolve(path.join(ROOT, 'cli', 'office.js'))].exports.wordSections = () => cr;
  assert.equal(lay(cli.readSource(word)).plain.split('\n')[1], '가\r나');
  require.cache[require.resolve(path.join(ROOT, 'cli', 'office.js'))].exports.wordSections = () => ROWS();

  // PDF: the text view's text, and the page an address falls on
  const p = lay(cli.readSource(pdf));
  assert.equal(p.plain, PDF.text); assert.equal(p.out.source.kind, 'pdf'); assert.equal(p.out.source.pages, 4);
  const pa = cli.address(p, { find: '결론' });
  assert.equal(pa.page, 2);
  assert.equal(cli.resolve(p, pa.address).page, 2);
  assert.equal(cli.address(p, { find: '넷째' }).page, 4);
  assert.equal(cli.address(p, { find: '첫 쪽' }).page, 1);
  assert.throws(() => cli.readSource(pdf, { pdf: false }), /not read here/, 'the app\'s masks helper leaves PDFs out');

  // hidden ranges (rules masks) cover Word like any text
  const Masks = require(path.join(ROOT, 'cli', 'masks.js'));
  const hidden = cli.address(r, { find: '매출은' });
  const masked = lay(Object.assign(cli.readSource(word), { masks: [{ path: word, address: hidden.address, grade: 'blocked' }], maskKey: 'k' }));
  assert(!masked.plain.includes('매출은') && masked.plain.includes(Masks.MARK.repeat(3)));
  assert.notEqual(masked.out.source.sha256, src.sha256, 'the file hash is not shown');
  assert.equal(masked.plain.length, r.plain.length, 'offsets keep their meaning');

  // memory: a note cites Word and PDF; check reads them back; follow moves edited evidence
  const M = require(path.join(ROOT, 'cli', 'memory.js'));
  const note = M.propose(mem, { text: '매출이 늘었다', topic: '보고서', evidence: [{ path: word, address: a.address }, { path: pdf, address: pa.address }] },
    { by: 'human', readFile: cli.readSource });
  assert.equal(note.status, 'proposed');
  const ok = M.check(mem, { readFile: cli.readSource });
  assert.deepEqual(ok.results[0].evidence.map((e) => e.status), ['exact', 'exact']);
  // the Word file is edited: a paragraph added in front, the cited sentence moves
  fs.appendFileSync(word, Buffer.from([0]));
  const moved = ROWS(); moved[0].paragraphs.splice(1, 0, { text: '새로 넣은 머리말 문단.' });
  require.cache[require.resolve(path.join(ROOT, 'cli', 'office.js'))].exports.wordSections = () => moved;
  const after = M.check(mem, { readFile: cli.readSource });
  assert.equal(after.results[0].evidence[0].status, 'relocated');
  assert.deepEqual(after.needsReview, [note.id]);
  M.follow(mem, { readFile: cli.readSource });
  assert.deepEqual(M.check(mem, { readFile: cli.readSource }).results[0].evidence.map((e) => e.status), ['exact', 'exact'], 'followed to the new place');
  assert(pdfReads >= 1);
  // without the readers the same notes are unchecked, not missing (the files are there)
  const nodeCheck = JSON.parse(run('memory', mem, 'check').stdout);
  assert.deepEqual(nodeCheck.results[0].evidence.map((e) => e.status), ['unchecked', 'unchecked']);
  assert.deepEqual(nodeCheck.needsReview, []);

  // evidence check (urtzi_evidence) on Word: supported sentences point into the Word text
  const ev = cli.evidence(lay(cli.readSource(word)), '매출은 지난 분기보다 늘었습니다.');
  assert.equal(ev.sentences[0].status, 'supported');
  assert(ev.sentences[0].sources[0].address.startsWith('urtzi://'));

  // search: Word files are searched where the readers are
  delete require.cache[require.resolve(path.join(ROOT, 'cli', 'search.js'))];
  const S = require(path.join(ROOT, 'cli', 'search.js'));
  const found = S.search(docs, { query: '끝맺음' });
  assert.deepEqual(found.files.map((f) => f.name), ['보고서.docx']);
  console.log('PASS office: Word rows and PDF text as the app reads them, same addresses, PDF pages, masks, memory check and follow, evidence, search');
} finally { fs.rmSync(work, { recursive: true, force: true }); }
