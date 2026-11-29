'use strict';
// node tests/sheet.cjs — Excel reading: shared/inline/rich strings, number and date formats,
// cached formula values, merges, hidden and empty sheets, date1904, cell ranges, HTML,
// the command line and MCP, and the parser running without Node globals.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), vm = require('vm');
const { execFileSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const S = require('../engine/sheet-reader.js');
const Z = require('../cli/zip.js');
const book = S.read(Z.parts(path.join(__dirname, 'fixtures', 'budget.xlsx'), 'xl/'));

const [a, empty, hidden] = book.sheets;
assert.deepEqual(book.sheets.map((s) => s.name), ['가계부', '빈 시트', '숨김']);
assert.equal(a.rows[0][0], '2026년 가계부');
assert.deepEqual(a.rows[2], ['식비', '420,000원', '385,500원', '805,500원', '', ''], 'custom #,##0"원" format, cached formula value');
assert.deepEqual(a.rows[4].slice(0, 4), ['합계', '488,000원', '456,700원', '944,700원']);
assert.deepEqual(a.rows[6].slice(0, 5), ['메모 & 비고', '2026-11-29', '12.5%', '2026-11-29', '18:00'], 'entity, built-in date, 0.0%, custom date, time');
assert.deepEqual(a.rows[7], ['인라인 글', 'TRUE', '#DIV/0!', '1,234,568', '3.14', '굵은글'], 'inline string, boolean, error, #,##0, 0.00, rich text without phonetics');
assert.equal(a.formulas, 5);
assert.deepEqual(a.merges, [{ r1: 0, c1: 0, r2: 0, c2: 3 }]);
assert.equal(empty.maxRow, 0); assert.equal(hidden.hidden, true); assert.equal(hidden.rows[0][0], '0.3', 'General shows 11 significant digits');
assert.deepEqual(S.read(Z.parts(path.join(__dirname, 'fixtures', 'date1904.xlsx'), 'xl/')).sheets[0].rows, [['1904-01-01'], ['2026-11-26']]);
// formats on their own
const f = (fmt, v) => S.formatNumber(v, S.kindOf(fmt));
assert.equal(f('$#,##0.00', 1234.5), '$1,234.50'); assert.equal(f('"총 "0"명"', 7), '총 7명'); assert.equal(f('[Red]#,##0', -3000), '-3,000');
assert.equal(f('yyyy-mm-dd hh:mm:ss', 45658.75), '2025-01-01 18:00:00'); assert.equal(f('General', 1e12), '1E+12');
assert.equal(f('mm-dd-yy', 59), '1900-02-28'); assert.equal(f('mm-dd-yy', 61), '1900-03-01', 'around Excel\'s phantom 1900-02-29');
// ranges and references
assert.deepEqual(S.parseRef('$AB$12'), { r: 11, c: 27 }); assert.equal(S.colName(27), 'AB'); assert.equal(S.colName(0), 'A');
const c = S.cells(book, '가계부', 'D5:A2');
assert.equal(c.range, 'A2:D5'); assert.deepEqual(c.rows[3], ['합계', '488,000원', '456,700원', '944,700원']);
assert.deepEqual(S.cells(book, null, 'B3').rows, [['420,000원']]);
assert.equal(S.cells(book, '가계부').range, 'A1:F8', 'whole used area');
assert.throws(() => S.cells(book, '없는 시트', 'A1'), /no sheet/); assert.throws(() => S.cells(book, null, 'A1:??'), /range/);
assert.throws(() => S.read({}), /not an Excel workbook/); assert.throws(() => Z.parts(Buffer.from('not a zip'), 'xl/'), /not a zip/);
// HTML: column letters, row numbers, spans, escaping, notes
const html = S.toHtml(book, { title: 'budget.xlsx' });
assert(html.includes('<td colspan="4">2026년 가계부</td>') && html.includes('<th>F</th>') && html.includes('<th>8</th>'));
assert(html.includes('메모 &amp; 비고') && html.includes('수식 5개는 마지막으로 저장된 값입니다') && html.includes('빈 시트입니다') && html.includes('숨김 (숨긴 시트)'));
// the same parser with no Node globals (as in Chakra)
const ctx = {}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', 'sheet-reader.js'), 'utf8'), ctx);
ctx.parts = Z.parts(path.join(__dirname, 'fixtures', 'budget.xlsx'), 'xl/');
assert.equal(vm.runInContext('JSON.stringify(UrtziSheet.read(parts))', ctx), JSON.stringify(book));
// command line: a workbook reads like a document of tables
const run = (...args) => JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'cli', 'urtzi.js'), ...args], { encoding: 'utf8' }));
const ol = run('outline', path.join(__dirname, 'fixtures', 'budget.xlsx'));
assert.deepEqual(ol.counts, { headings: 3, tables: 2, images: 0, links: 0 });
const rep = run('report', path.join(__dirname, 'fixtures', 'budget.xlsx'));
assert(rep.figures.some((x) => x.text === '944,700원') && rep.dates.some((d) => d.iso === '2026-11-29'));
assert.equal(run('render', path.join(__dirname, 'fixtures', 'budget.xlsx')).overflow.length, 0);
// MCP urtzi_sheet
const child = spawn(process.execPath, [path.join(ROOT, 'mcp', 'urtzi-mcp.js'), '--root', path.join(__dirname, 'fixtures')], { stdio: ['pipe', 'pipe', 'pipe'] });
let buf = '', nextId = 1; const waiting = new Map();
child.stdout.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } } });
const call = (method, params) => new Promise((res) => { const id = nextId++; waiting.set(id, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
(async () => {
  const sh = (await call('tools/call', { name: 'urtzi_sheet', arguments: { path: 'budget.xlsx', range: 'A3:D3' } })).result;
  assert.equal(sh.isError, false, sh.content[0].text);
  assert.deepEqual(sh.structuredContent.rows, [['식비', '420,000원', '385,500원', '805,500원']]);
  assert.equal(sh.structuredContent.provenance.origin, 'local-file'); assert.equal(sh.structuredContent.sheets.length, 3);
  const q = (await call('tools/call', { name: 'urtzi_query', arguments: { path: 'budget.xlsx', find: '교통비' } })).result;
  assert.equal(q.structuredContent.hits.length, 1);
  const bad = (await call('tools/call', { name: 'urtzi_sheet', arguments: { path: 'date1904.xlsx', sheet: '없음' } })).result;
  assert.equal(bad.isError, true);
  child.stdin.end(); await new Promise((r) => child.on('exit', r));
  console.log('PASS sheets: strings, formats, dates, formulas, merges, hidden/empty, date1904, ranges, HTML, no host globals, CLI, MCP urtzi_sheet');
})().catch((e) => { console.error(e); child.kill(); process.exit(1); });
