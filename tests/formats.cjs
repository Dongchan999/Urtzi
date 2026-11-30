'use strict';
// node tests/formats.cjs — what a file really is (engine/file-kind.js) and Hangul HWPX
// documents (engine/hwpx-reader.js) in the command line and the MCP server.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const { spawnSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'cli', 'urtzi.js');
const K = require(path.join(ROOT, 'engine', 'file-kind.js'));
const H = require(path.join(ROOT, 'engine', 'hwpx-reader.js'));
const zip = require(path.join(ROOT, 'cli', 'zip.js'));
const kinds = path.join(__dirname, 'fixtures', 'kinds');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-formats-'));
const cli = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8' });

// 1. kinds from bytes, with reasons for what cannot be read
function kindOfFile(file) {
  const b = fs.readFileSync(file), info = { head: b.subarray(0, 4096), ext: path.extname(file) };
  if (b[0] === 0x50 && b[1] === 0x4B) { info.zip = zip.names(b); if (info.zip.includes('mimetype')) info.mimetype = zip.parts(b, 'mimetype').mimetype.trim(); }
  if (b[0] === 0xD0) info.cfb = K.cfbNames(b);
  return K.detect(info);
}
const expect = {
  [path.join(ROOT, 'examples', 'budget.xlsx')]: ['xlsx', true], [path.join(ROOT, 'examples', 'reading-layout.docx')]: ['docx', true],
  [path.join(__dirname, 'fixtures', 'report.hwpx')]: ['hwpx', true], [path.join(ROOT, 'examples', 'first-light.html')]: ['html', true],
  [path.join(kinds, 'old.hwp')]: ['hwp', false], [path.join(kinds, 'old.doc')]: ['doc', false], [path.join(kinds, 'old.xls')]: ['xls', false],
  [path.join(kinds, 'locked.docx')]: ['encrypted', false], [path.join(kinds, 'slides.pptx')]: ['pptx', false], [path.join(kinds, 'book.epub')]: ['epub', false],
  [path.join(kinds, 'plain.zip')]: ['zip', false], [path.join(kinds, 'picture.png')]: ['image', false],
};
for (const [file, [kind, readable]] of Object.entries(expect)) {
  const k = kindOfFile(file);
  assert.equal(k.kind, kind, path.basename(file)); assert.equal(k.readable, readable, path.basename(file));
  if (!readable) assert(k.reason && k.label, 'a reason for ' + path.basename(file));
}
assert(/HWPX/.test(kindOfFile(path.join(kinds, 'old.hwp')).reason), 'tells how to make an HWPX');
const t = (s, ext) => K.detect({ head: Buffer.from(s), ext });
assert.equal(t('<!doctype html><p>x', '.txt').kind, 'txt', 'HTML source kept as .txt stays text');
assert.equal(t('<p>fragment', '.html').kind, 'html');
assert.equal(t('  <?xml version="1.0"?>\n<svg xmlns="x"/>', '.xml').kind, 'svg');
assert.equal(t('그냥 글입니다', '.md').kind, 'txt');
assert.equal(K.detect({ head: Buffer.from([0xFF, 0xFE, 0x3C, 0, 0x68, 0, 0x74, 0, 0x6D, 0, 0x6C, 0, 0x3E, 0]), ext: '.htm' }).kind, 'html', 'UTF-16 HTML');
assert.equal(t('a\u0000b', '.txt').kind, 'binary');
assert.equal(K.detect({ head: Buffer.alloc(0) }).kind, 'empty');
// renamed files: read by what they are, and say so
const renamed = path.join(tmp, '보고서.txt'); fs.copyFileSync(path.join(__dirname, 'fixtures', 'report.hwpx'), renamed);
const k1 = kindOfFile(renamed); assert.equal(k1.kind, 'hwpx'); assert.equal(k1.mismatch, true); assert.equal(k1.named, 'txt');
const r1 = JSON.parse(cli('render', renamed).stdout);
assert.equal(r1.source.kind, 'hwpx'); assert.deepEqual(r1.source.detected, { kind: 'hwpx', named: 'txt' });
// refusals carry the reason
const old = cli('render', path.join(kinds, 'old.hwp'));
assert.equal(old.status, 2); assert(/옛 한글 문서/.test(old.stderr) && /HWPX/.test(old.stderr), old.stderr);
assert.equal(cli('render', path.join(ROOT, 'examples', 'reading-layout.docx')).status, 2, 'Word needs the Windows app');

// 2. HWPX: paragraphs, styles, tables, notes, and what was not read
const parts = zip.parts(path.join(__dirname, 'fixtures', 'report.hwpx'), '');
const reordered = Object.assign({}, parts, {
  'Contents/content.hpf': '<package><item id="a" href="section0.xml"/><item id="b" href="./section1.xml"/><spine><itemref idref="b"/><itemref idref="a"/></spine></package>'
});
assert.equal(H.text(reordered), [1, 0].map(i => H.text({ ['Contents/section' + i + '.xml']: parts['Contents/section' + i + '.xml'] })).join('\n'));
assert.equal(H.read(reordered).sections, 2);
const d = H.read(parts);
assert.equal(d.title, '회의 결과 보고서'); assert.equal(d.sections, 2); assert.equal(d.notes, 2);
const html = d.html;
assert(html.includes('<h1>회의 결과 보고</h1>'), 'style "개요 1" is a heading');
assert(html.includes('<h2>개요 문단 모양으로 된 2단계 제목</h2>'), 'outline paragraph shape level 2');
assert(html.includes('<p style="text-align:center">가운데 맞춘 제목</p>'));
assert(html.includes('<b>굵은 글</b>') && html.includes('<i><u>기울인 밑줄</u></i>') && html.includes('<sup>2</sup>'));
assert(html.includes('&lt;꺾쇠&gt; &amp; 기호.<br>줄바꿈 다음\t탭 뒤<sup>[1]</sup>'));
assert(html.includes('<p>표 앞 글</p><table>') && html.includes('</table><p>표 뒤 글</p>'), 'a table between the text of one paragraph');
assert(html.includes('<td rowspan="2"><p>식비</p></td>') && html.includes('<td colspan="2"><table><tr><td><p>안쪽 가</p>'), 'merged cells and a nested table');
assert(html.includes('<th><p>항목</p></th>'));
assert(html.includes('<blockquote><p>글상자 속 글</p></blockquote>'), 'text boxes are read');
assert(!html.includes('머리말 글'), 'headers are not body text');
assert(html.includes('<code>x = {-b +- sqrt {b^2 - 4ac}} over {2a}</code>'));
assert(html.includes('<h2>주석</h2>') && html.includes('각주의 내용입니다.') && html.includes('미주의 내용.'));
assert(html.includes('CDATA &lt;그대로&gt;'));
assert.deepEqual(d.skipped, [{ what: '그림', count: 1 }, { what: '도형', count: 1 }, { what: '머리말', count: 1 }, { what: '수식(식 글자로만 읽음)', count: 1 }]);
assert(H.text(parts).includes('둘째 구역의 글입니다'));
assert.throws(() => H.read({ 'Contents/header.xml': '<x/>' }), /not a Hangul HWPX/);
assert.throws(() => H.read({ 'Contents/section0.xml': '<hs:sec><hp:p><hp:run><hp:t>끊긴' }), /cut short/);
// deterministic, and the same in a bare context (Chakra)
const box = {}; vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', 'hwpx-reader.js'), 'utf8'), box);
assert.equal(box.UrtziHwpx.read(parts).html, html);

// 3. command line: render, report with dates, addresses that resolve
const hw = path.join(__dirname, 'fixtures', 'report.hwpx');
const r = JSON.parse(cli('render', hw, '--width', '600').stdout);
assert.equal(r.source.kind, 'hwpx'); assert.equal(r.source.skipped.length, 4);
const q = JSON.parse(cli('query', hw, '--find', '420,000원').stdout);
assert(q.hits.length === 1);
const res = JSON.parse(cli('resolve', hw, q.hits[0].address).stdout);
assert.equal(res.status, 'exact'); assert.equal(res.text, '420,000원');
const rep = JSON.parse(cli('report', hw).stdout);
assert(JSON.stringify(rep).includes('12월 3일'));

// 4. MCP: an HWPX in the document folder
const docs = path.join(tmp, 'docs'); fs.mkdirSync(docs); fs.copyFileSync(hw, path.join(docs, '회의.hwpx')); fs.copyFileSync(path.join(kinds, 'old.hwp'), path.join(docs, '옛.hwp'));
const p = spawn(process.execPath, [path.join(ROOT, 'mcp', 'urtzi-mcp.js'), '--root', docs], { stdio: ['pipe', 'pipe', 'pipe'] });
let buf = ''; const waiting = new Map(); let id = 0;
p.stdout.on('data', (x) => { buf += x; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)(m); } });
const tool = (name, args) => new Promise((ok) => { const n = ++id; waiting.set(n, (m) => ok(m.result)); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: args } }) + '\n'); });
(async () => {
  const m = await tool('urtzi_render', { path: '회의.hwpx', includeText: true });
  assert.equal(m.isError, false); assert.equal(m.structuredContent.source.kind, 'hwpx'); assert(m.structuredContent.text.includes('합쳐진 칸'));
  const bad = await tool('urtzi_render', { path: '옛.hwp' });
  assert.equal(bad.isError, true); assert(/HWPX/.test(bad.content[0].text), bad.content[0].text);
  p.stdin.end();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('PASS formats: kinds from bytes (renamed files, old .hwp/.doc/.xls, encrypted, pptx, epub, zip, images, binary, empty) with reasons; HWPX headings, runs, tables with merges and nesting, text boxes, notes, equations, skipped parts listed; CLI and MCP');
})().catch((e) => { console.error(e); process.exit(1); });
