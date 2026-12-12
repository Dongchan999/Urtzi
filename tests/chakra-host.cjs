'use strict';
// node tests/chakra-host.cjs — mcp/chakra-host.js (the Node stand-in Urtzi.exe --mcp runs on
// Chakra) driven by a fake __host made of real Node calls: the same MCP answers as the Node
// server, the attach-grade helper, memory writes with the lock, web reading through the
// host's single GET with the redirect loop in JS, and the win32 path arithmetic.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm'), crypto = require('crypto');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SHIM = fs.readFileSync(path.join(ROOT, 'mcp', 'chakra-host.js'), 'utf8');

function fakeHost(opts) {
  const out = { 1: '', 2: '' }; let exit = null; const fds = {}; let nextFd = 3;
  const E = (code, msg) => '\u0000ERR:' + code + ':' + msg;
  const wrap = (fn) => function () { try { return fn.apply(null, arguments); } catch (e) { return E(e.code || 'EIO', e.message); } };
  const host = {
    platform: () => opts.platform || process.platform,
    cwd: () => opts.cwd || process.cwd(),
    argv: () => JSON.stringify(opts.argv),
    env: () => JSON.stringify(opts.env || {}),
    hostDir: () => path.join(ROOT, 'mcp'),
    readStdin: () => opts.stdin || '',
    readFile: wrap((f) => { const b = fs.readFileSync(f); return JSON.stringify({ text: b.toString('utf8'), length: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') }); }),
    writeFile: wrap((f, text, append) => { (append ? fs.appendFileSync : fs.writeFileSync)(f, text); return ''; }),
    exists: (f) => fs.existsSync(f) ? '1' : '0',
    stat: wrap((f) => { const s = fs.statSync(f); return JSON.stringify({ size: s.size, mtimeMs: s.mtimeMs, file: s.isFile(), dir: s.isDirectory() }); }),
    realpath: wrap((f) => fs.realpathSync(f)),
    readBase64: wrap((f) => fs.readFileSync(f).toString('base64')),
    readHead: wrap((f, n) => { const b = Buffer.alloc(Number(n)); const fd = fs.openSync(f, 'r'); try { return b.subarray(0, fs.readSync(fd, b, 0, b.length, 0)).toString('base64'); } finally { fs.closeSync(fd); } }),
    listDir: wrap((d) => JSON.stringify(fs.readdirSync(d, { withFileTypes: true }).map((e) => ({ name: e.name, file: e.isFile(), dir: e.isDirectory() })))),
    mkdir: wrap((d) => { fs.mkdirSync(d, { recursive: true }); return ''; }),
    rename: wrap((a, b) => { fs.renameSync(a, b); return ''; }),
    unlink: wrap((f) => { fs.unlinkSync(f); return ''; }),
    openExclusive: wrap((f) => { const fd = nextFd++; fds[fd] = fs.openSync(f, 'wx'); return String(fd); }),
    close: wrap((fd) => { fs.closeSync(fds[fd]); delete fds[fd]; return ''; }),
    utf8Length: (t) => Buffer.byteLength(t, 'utf8'),
    sha256Text: (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex'),
    randomHex: (n) => crypto.randomBytes(n).toString('hex'),
    write: (fd, s) => { out[fd] += s; return ''; },
    exit: (code) => { exit = code; return ''; },
    parseUrl: wrap((t, base) => { const u = base ? new URL(t, base) : new URL(t); return JSON.stringify({ href: u.href, protocol: u.protocol, hostname: u.hostname, host: u.host, pathname: u.pathname, search: u.search, username: u.username, password: u.password }); }),
    httpGet: (url) => JSON.stringify((opts.web || {})[url] || { error: 'refusing to read a private or local network address' }),
    zipParts: wrap((f, prefix) => JSON.stringify(require('../cli/zip.js').parts(f, prefix))),
    // the app's Word and PDF readers (src/WordText.cs, src/PdfWorker.cs), as rows and a text
    wordSections: wrap(() => JSON.stringify([{ width: 11906, height: 16838, paragraphs: [{ text: '분기 보고서', level: 1 }, { text: '매출은 늘었습니다.' }] }])),
    pdfText: wrap(() => { fakeHost.pdfReads = (fakeHost.pdfReads || 0) + 1; return JSON.stringify({ text: '첫 쪽입니다.\n둘째 쪽의 결론', starts: [0, 7], pages: 2 }); }),
    compile: null,
  };
  const ctx = vm.createContext({ __host: host, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0 });
  host.compile = (source, filename) => vm.runInContext(source, ctx, { filename });
  vm.runInContext(SHIM, ctx, { filename: 'chakra-host.js' });
  return { ctx, out, get exit() { return exit; } };
}
const tick = () => new Promise((r) => setImmediate(r));

(async () => {
  // 1. path arithmetic: the shim's win32 rules against Node's own path.win32
  {
    const h = fakeHost({ platform: 'win32', cwd: 'C:\\Users\\me', argv: ['C:\\U\\Urtzi.exe', 'C:\\U\\Urtzi.exe'] });
    const P = vm.runInContext('__urtziRequire("path")', h.ctx), W = path.win32;
    const abs = ['C:\\a\\b', 'C:\\a\\b\\', 'c:/a/./b/../c', 'C:\\', '\\\\srv\\share\\x\\y', 'D:\\a\\..\\..\\b', 'C:\\a\\b.tar.gz', 'C:\\a\\.hidden'];
    for (const x of abs) {
      for (const fn of ['dirname', 'basename', 'extname', 'normalize', 'isAbsolute']) assert.equal(P[fn](x), W[fn](x), fn + '(' + x + ')');
      assert.equal(P.resolve(x), W.resolve(x), 'resolve(' + x + ')');
    }
    assert.equal(P.resolve('C:\\root', 'sub\\f.html'), 'C:\\root\\sub\\f.html');
    assert.equal(P.resolve('C:\\root', 'D:\\other'), 'D:\\other');
    assert.equal(P.resolve('x'), 'C:\\Users\\me\\x', 'relative to the host cwd');
    assert.equal(P.resolve('\\top'), 'C:\\top', 'rooted path takes the current drive');
    for (const [a, b] of [['C:\\a\\b', 'C:\\a\\c\\d'], ['C:\\a', 'C:\\a'], ['C:\\a\\b', 'D:\\x'], ['C:\\A\\b', 'c:\\a\\B\\c'], ['C:\\a\\b\\c', 'C:\\a']])
      assert.equal(P.relative(a, b), W.relative(a, b), 'relative(' + a + ', ' + b + ')');
    assert.equal(P.join('C:\\a', '..', 'b', 'c.txt'), W.join('C:\\a', '..', 'b', 'c.txt'));
    assert.equal(P.basename('C:\\a\\f.html', '.html'), 'f');
  }
  // 2. posix mode, the MCP server end to end: same answers as the Node server
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-chakra-'));
  const docs = path.join(work, 'docs'), mem = path.join(work, 'mem');
  fs.mkdirSync(docs); fs.mkdirSync(mem);
  fs.copyFileSync(path.join(ROOT, 'examples', 'first-light.html'), path.join(docs, 'first-light.html'));
  fs.copyFileSync(path.join(ROOT, 'examples', 'budget.xlsx'), path.join(docs, 'budget.xlsx'));
  fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'report.hwpx'), path.join(docs, 'report.hwpx'));
  fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'kinds', 'old.hwp'), path.join(docs, 'old.hwp'));
  fs.copyFileSync(path.join(ROOT, 'examples', 'reading-layout.docx'), path.join(docs, 'report.docx'));
  fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'korean-pages.pdf'), path.join(docs, 'pages.pdf'));
  const args = ['--root', docs, '--memory', mem];
  const page = '<html><head><title>T</title></head><body><main><h1>회의</h1><p>' + '회의는 2026년 12월 3일입니다. '.repeat(12) + '</p></main></body></html>';
  const web = {
    'https://ok.test/a': { status: 302, location: '/b' },
    'https://ok.test/b': { status: 200, kind: 'html', media: 'text/html', charset: 'utf-8', text: page, bytes: Buffer.byteLength(page), sha256: crypto.createHash('sha256').update(page).digest('hex') },
    'https://ok.test/away': { status: 302, location: 'https://other.test/x' },
  };
  const h = fakeHost({ argv: [path.join(ROOT, 'Urtzi.exe'), path.join(ROOT, 'Urtzi.exe'), ...args], web, env: { URTZI_TEST_ALLOW_PRIVATE: '' } });
  vm.runInContext('__urtziMain()', h.ctx);
  assert.equal(vm.runInContext('__urtziListening()', h.ctx), 1, 'the MCP server listens for lines');
  assert(/urtzi mcp ready/.test(h.out[2]));
  let seen = 0;
  const ask = async (method, params) => {
    const id = 1000 + seen;
    vm.runInContext('__urtziLine(' + JSON.stringify(JSON.stringify({ jsonrpc: '2.0', id, method, params })) + ')', h.ctx);
    for (let i = 0; i < 20; i++) { await tick(); const lines = h.out[1].split('\n').filter(Boolean); if (lines.length > seen) { seen = lines.length; return JSON.parse(lines[lines.length - 1]); } }
    throw new Error('no answer to ' + method);
  };
  const tool = async (name, a) => (await ask('tools/call', { name, arguments: a })).result;
  await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  const names = (await ask('tools/list')).result.tools.map((t) => t.name);
  assert(names.includes('urtzi_render') && names.includes('urtzi_memory_propose') && names.includes('urtzi_web_read'));
  assert(!(await ask('tools/list')).result.tools.some((t) => 'run' in t));
  // render: byte-for-byte the command line's output (session aside)
  const r = (await tool('urtzi_render', { path: 'first-light.html', width: 760, includeText: true, maxLines: 10000 })).structuredContent;
  delete r.session;
  const cliOut = JSON.parse(require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'cli', 'urtzi.js'), 'render', path.join(docs, 'first-light.html'), '--width', '760'], { encoding: 'utf8' }));
  assert.deepEqual(r, cliOut);
  // the same with a font file (--font): bytes read through the host, same line breaks as Node
  {
    const font = path.join(ROOT, 'tests', 'fixtures', 'fonts', 'pair.ttc') + '#1';
    const hf = fakeHost({ argv: [path.join(ROOT, 'Urtzi.exe'), path.join(ROOT, 'Urtzi.exe'), '--root', docs, '--font', font], web: {}, env: {} });
    vm.runInContext('__urtziMain()', hf.ctx);
    vm.runInContext('__urtziLine(' + JSON.stringify(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'urtzi_render', arguments: { path: 'first-light.html', width: 300, includeText: true, maxLines: 10000 } } })) + ')', hf.ctx);
    for (let i = 0; i < 20 && !hf.out[1]; i++) await tick();
    const fr = JSON.parse(hf.out[1].split('\n')[0]).result.structuredContent; delete fr.session;
    const fc = JSON.parse(require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'cli', 'urtzi.js'), 'render', path.join(docs, 'first-light.html'), '--width', '300', '--font', font], { encoding: 'utf8' }));
    assert.equal(fr.measure.font.family, 'Noto Sans CJK KR'); assert.deepEqual(fr, fc);
  }
  // the fingerprint the Windows self-test checks on Urtzi.exe --mcp (line breaks only)
  assert.equal(require('crypto').createHash('sha256').update(r.lines.map((l) => l.start + ',' + l.end).join(';')).digest('hex').slice(0, 16), '5a5e14fda7e0818f');
  // outline/report/resolve, a workbook, memory with its lock, and the root jail
  const rep = (await tool('urtzi_report', { path: 'first-light.html' })).structuredContent;
  assert.equal((await tool('urtzi_resolve', { path: 'first-light.html', address: rep.sentences[0].address })).structuredContent.status, 'exact');
  assert.deepEqual((await tool('urtzi_sheet', { path: 'budget.xlsx', range: 'D5' })).structuredContent.rows, [['944,700원']]);
  // HWPX through the host's unzip, the same as Node; an old .hwp refused with its reason
  const hw = (await tool('urtzi_render', { path: 'report.hwpx', includeText: true, maxLines: 10000 })).structuredContent; delete hw.session;
  const hwCli = JSON.parse(require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'cli', 'urtzi.js'), 'render', path.join(docs, 'report.hwpx')], { encoding: 'utf8' }));
  assert.equal(hw.source.kind, 'hwpx'); assert.deepEqual(hw.lines, hwCli.lines); assert(hw.text.includes('합쳐진 칸'));
  const oldHwp = await tool('urtzi_render', { path: 'old.hwp' });
  assert.equal(oldHwp.isError, true); assert(/HWPX/.test(oldHwp.content[0].text));
  // Word and PDF through the host's readers (cli/office.js replaced): the app's reading text, a PDF
  // address with its page, and a PDF read once while the file stays the same
  const wd = (await tool('urtzi_render', { path: 'report.docx', includeText: true })).structuredContent;
  assert.equal(wd.text, '분기 보고서\n매출은 늘었습니다.'); assert.equal(wd.source.kind, 'docx');
  assert.equal(wd.source.sha256, crypto.createHash('sha256').update(fs.readFileSync(path.join(docs, 'report.docx'))).digest('hex'));
  const pa = (await tool('urtzi_address', { path: 'pages.pdf', find: '결론' })).structuredContent;
  assert.equal(pa.page, 2);
  assert.equal((await tool('urtzi_resolve', { path: 'pages.pdf', address: pa.address })).structuredContent.status, 'exact');
  assert.equal(fakeHost.pdfReads, 1, 'the PDF text is kept while the file stays the same');
  // folder search (readdirSync through the host) and a schedule proposal
  const found = (await tool('urtzi_search', { query: '빛' })).structuredContent;
  assert(found.files.some((f) => f.name === 'first-light.html'), JSON.stringify(found).slice(0, 300));
  const planned = await tool('urtzi_plan_propose', { title: '관측', start: '2026-12-03T06:00' });
  assert.equal(planned.isError, false, planned.content[0].text); assert.equal(planned.structuredContent.status, 'proposed');
  assert(fs.readFileSync(path.join(mem, 'plan.jsonl'), 'utf8').includes('"by":"ai"') && !fs.existsSync(path.join(mem, 'plan.jsonl.lock')));
  const p = await tool('urtzi_memory_propose', { text: '첫 빛', topic: '빛', evidence: [{ path: 'first-light.html', address: rep.sentences[0].address }] });
  assert.equal(p.isError, false, p.content[0].text); assert.equal(p.structuredContent.status, 'proposed');
  assert(fs.readFileSync(path.join(mem, 'log.jsonl'), 'utf8').includes('"by":"ai"') && !fs.existsSync(path.join(mem, 'log.jsonl.lock')));
  assert.equal((await tool('urtzi_render', { path: '../../etc/passwd' })).isError, true);
  // web: lease needed; with one, the redirect loop runs in JS and asks before leaving the site
  assert(/no site has been allowed/.test((await tool('urtzi_web_read', { url: 'https://ok.test/a' })).content[0].text));
  fs.writeFileSync(path.join(mem, 'rules.json'), JSON.stringify({ schema: 'urtzi.rules/1', root: docs, requireLease: false, grades: [], leases: [{ id: 'l1', action: 'web.fetch', scope: 'ok.test', until: new Date(Date.now() + 3600e3).toISOString() }] }));
  const w = await tool('urtzi_web_read', { url: 'https://ok.test/a' });
  assert.equal(w.isError, false, w.content[0].text);
  assert.equal(w.structuredContent.provenance.url, 'https://ok.test/b'); assert(w.structuredContent.dates.some((d) => d.iso === '2026-12-03'));
  const away = await tool('urtzi_web_read', { url: 'https://ok.test/away' });
  assert.equal(away.isError, true); assert(/redirect destination is not allowed/.test(away.content[0].text));
  // closing stdin ends the server through process.exit
  try { vm.runInContext('__urtziClose()', h.ctx); } catch (e) { assert.equal(e.constructor.name === 'ExitSignal' || e.code === 0 || e.message === 'exit 0', true); }
  assert.equal(h.exit, 0);
  // 3. the attach-grade helper mode
  fs.writeFileSync(path.join(mem, 'rules.json'), JSON.stringify({ schema: 'urtzi.rules/1', root: docs, grades: [{ path: 'first-light.html', grade: 'sensitive' }], leases: [] }));
  const g = fakeHost({ argv: ['Urtzi.exe', 'Urtzi.exe', '--attach-grade'], stdin: JSON.stringify({ file: path.join(docs, 'first-light.html'), memory: mem }) });
  vm.runInContext('__urtziMain()', g.ctx);
  assert.equal(g.out[1], 'sensitive'); assert.equal(vm.runInContext('__urtziListening()', g.ctx), 0);
  fs.rmSync(work, { recursive: true, force: true });
  console.log('PASS chakra host: win32 paths = path.win32, MCP render = CLI byte for byte, report/resolve/sheet, Word/PDF readers, memory lock, root jail, web leases and redirect loop, exit, attach-grade');
})().catch((e) => { console.error(e); process.exit(1); });
