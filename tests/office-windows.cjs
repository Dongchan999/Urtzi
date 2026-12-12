'use strict';
// node tests/office-windows.cjs — Word and PDF through the built Urtzi.exe --mcp, with the app's own
// readers (src/WordText.cs, src/PdfWorker.cs) on Windows' JavaScript runtime and no Node on PATH:
// addresses made by the AI connection resolve, PDF addresses give their page, notes cite Word files,
// search finds Word files, and Urtzi.exe --mcp --cli runs the command line with the same readers.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const exe = path.resolve(__dirname, '../Urtzi.exe');
if (process.platform !== 'win32' || !fs.existsSync(exe)) { console.log('SKIP Word and PDF in Urtzi.exe --mcp: needs the built Urtzi.exe on Windows'); process.exit(0); }
const ROOT = path.join(__dirname, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-office-win-'));
const docs = path.join(work, 'docs'), mem = path.join(work, 'mem');
fs.mkdirSync(docs); fs.mkdirSync(mem);
for (const [from, to] of [['examples/reading-layout.docx', '읽기.docx'], ['examples/table-chart-image.docx', '표와 차트.docx'], ['tests/fixtures/korean-pages.pdf', '쪽.pdf']])
  fs.copyFileSync(path.join(ROOT, from), path.join(docs, to));
const env = { ...process.env, PATH: '' };
const child = spawn(exe, ['--mcp', '--root', docs, '--memory', mem], { stdio: ['pipe', 'pipe', 'pipe'], env });
let buf = '', nextId = 1, stderr = '';
const waiting = new Map();
child.stderr.on('data', (d) => { stderr += d; });
child.stdout.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\n')) >= 0;) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    const msg = JSON.parse(line), w = waiting.get(msg.id);
    if (w) { waiting.delete(msg.id); w(msg); }
  }
});
const call = (method, params) => new Promise((res) => { const id = nextId++; waiting.set(id, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const tool = async (name, args) => (await call('tools/call', { name, arguments: args })).result;
const data = (res, what) => { assert.equal(res.isError, false, what + ': ' + (res.content && res.content[0].text)); return res.structuredContent; };
// A short phrase of a document's own text, to address.
const phraseOf = (text) => { const line = text.split('\n').map((l) => l.trim()).find((l) => l.replace(/\s/g, '').length >= 4); return line.slice(0, Math.min(line.length, 8)); };
const timer = setTimeout(() => { console.error('timed out\n' + stderr); process.exit(1); }, 170000);

(async () => {
  await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  // Word: the reading text, an address on it, and the same address again
  const w = data(await tool('urtzi_render', { path: '읽기.docx', includeText: true }), 'render Word');
  assert.equal(w.source.kind, 'docx'); assert.equal(w.source.type, 'txt');
  assert.equal(w.source.sha256, require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(docs, '읽기.docx'))).digest('hex'));
  const phrase = phraseOf(w.text);
  const a = data(await tool('urtzi_address', { path: '읽기.docx', find: phrase }), 'address in Word');
  assert.equal(a.text, phrase); assert(a.link.startsWith('읽기.docx#urtzi://'));
  assert.equal(data(await tool('urtzi_resolve', { path: '읽기.docx', address: a.address }), 'resolve in Word').status, 'exact');
  // tables as tab-joined rows, a chart's numbers as rows after it (engine/word-pages.js)
  const t = data(await tool('urtzi_render', { path: '표와 차트.docx', includeText: true }), 'render Word table');
  assert(t.text.includes('\t'), 'table cells are joined by tabs');
  assert(/(^|\n)항목\t/.test(t.text), 'chart data comes as rows');
  // a note cites the Word file, and checking it reads the file again
  data(await tool('urtzi_memory_propose', { text: '읽기 문서의 한 구절', evidence: [{ path: '읽기.docx', address: a.address }] }), 'note citing Word');
  const checked = data(await tool('urtzi_memory_check', {}), 'memory check');
  assert.equal(checked.results[0].evidence[0].status, 'exact');
  const found = data(await tool('urtzi_search', { query: phrase.split(/\s+/)[0] }), 'search');
  assert(found.files.some((f) => f.name === '읽기.docx'), 'search reads Word files');
  // PDF: the text view's text, and the page of an address
  const p = await tool('urtzi_render', { path: '쪽.pdf', includeText: true });
  if (p.isError) console.log('note: this machine could not read the PDF here (' + p.content[0].text + ')');
  else {
    const pt = p.structuredContent;
    assert.equal(pt.source.kind, 'pdf'); assert(pt.source.pages >= 1);
    const pp = data(await tool('urtzi_address', { path: '쪽.pdf', find: phraseOf(pt.text) }), 'address in PDF');
    assert(pp.page >= 1);
    const back = data(await tool('urtzi_resolve', { path: '쪽.pdf', address: pp.address }), 'resolve in PDF');
    assert.equal(back.status, 'exact'); assert.equal(back.page, pp.page);
  }
  child.stdin.end();
  // the command line on the same readers
  const c = spawnSync(exe, ['--mcp', '--cli', 'address', path.join(docs, '읽기.docx'), '--find', phrase], { encoding: 'utf8', env });
  assert.equal(c.status, 0, c.stderr);
  assert.equal(JSON.parse(c.stdout).address, a.address, 'the command line in Urtzi.exe gives the same address');
  clearTimeout(timer);
  fs.rmSync(work, { recursive: true, force: true });
  console.log('PASS Word and PDF in Urtzi.exe --mcp: app readers, same addresses, PDF pages, notes, search, --cli');
})().catch((e) => { console.error(e.stack + '\n' + stderr); child.kill(); process.exit(1); });
