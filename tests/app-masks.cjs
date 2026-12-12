'use strict';
// node tests/app-masks.cjs — hidden ranges in the app: the helper the app asks where the
// open document's hidden ranges are (mcp/desktop.cjs --masks), and the engine's AI view of
// the open document (native-document.js setAiMask: report, AI summary, sheet cells).
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm'), crypto = require('crypto');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-app-masks-'));
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
try {
  // ---- the helper, run as the app runs it (Urtzi.exe --mcp on Windows, this node elsewhere)
  const exe = process.env.URTZI_MCP_EXE || (process.platform === 'win32' ? path.join(ROOT, 'Urtzi.exe') : '');
  const shim = path.join(dir, 'desktop-shim.cjs');
  fs.writeFileSync(shim, fs.readFileSync(path.join(ROOT, 'mcp', 'desktop.cjs'), 'utf8')
    .replace('createRequire(process.execPath)', 'createRequire(' + JSON.stringify(path.join(ROOT, 'x.js')) + ')'));
  const [cmd, pre] = exe && fs.existsSync(exe) ? [exe, ['--mcp']] : [process.execPath, [shim]];
  const ask = (request) => {
    const r = spawnSync(cmd, pre.concat(['--masks']), { input: JSON.stringify(request), encoding: 'utf8' });
    return r.status === 0 ? JSON.parse(r.stdout) : { failed: r.status, err: r.stderr };
  };
  const file = path.join(dir, '계약.txt'), other = path.join(dir, '메모.txt');
  const text = '갑: 홍길동\n주민번호 900101-1234567\n홍길동은 서명한다.';
  fs.writeFileSync(file, text); fs.writeFileSync(other, '을: 김철수\n계좌 110-222-333333');
  const start = text.indexOf('900101'), end = start + '900101-1234567'.length;
  const address = (body, s, e) => 'urtzi://' + sha(body).slice(0, 16) + '/' + s + '-' + e + '~' + sha(body.slice(s, e)).slice(0, 8);
  const rules = (r) => fs.writeFileSync(path.join(dir, 'rules.json'), typeof r === 'string' ? r : JSON.stringify(Object.assign({ schema: 'urtzi.rules/1', root: dir, leases: [], grades: [] }, r)));
  const real = (p) => fs.realpathSync(p).replace(/\\/g, '/');

  assert.deepEqual(ask({ file, memory: null, plain: text }), { masks: 0, ok: true, spans: [], files: [], hidden: [] }, 'no rules: nothing hidden');
  rules({});
  assert.equal(ask({ file, memory: dir, plain: text }).masks, 0);
  const o = text.indexOf('김철수');
  const otherText = fs.readFileSync(other, 'utf8');
  rules({ maskKey: 'ab'.repeat(16), masks: [
    { path: real(file), address: address(text, 3, 6), grade: 'sensitive' },
    { path: real(file), address: address(text, start, end), grade: 'blocked' },
    { path: real(other), address: address(otherText, otherText.indexOf('김철수'), otherText.indexOf('김철수') + 3), grade: 'blocked' }] });
  void o;
  let r = ask({ file, memory: dir, plain: text });
  assert.equal(r.ok, true); assert.equal(r.masks, 2);
  assert.deepEqual(r.spans.map((s) => [s.start, s.end, s.grade]), [[3, 6, 'sensitive'], [start, end, 'blocked'], [text.lastIndexOf('홍길동'), text.lastIndexOf('홍길동') + 3, 'sensitive']], 'every place of a hidden text');
  assert.equal(r.files.length, 2);
  const net = r.hidden.map((p) => new RegExp(p));
  for (const secret of ['홍길동', '900101-1234567', '김철수']) assert(net.some((re) => re.test(secret)), 'net covers ' + secret);
  // The app's reading text can differ from the file (Word, PDF): the address check finds the text.
  r = ask({ file, memory: dir, plain: '머리말\n' + text });
  assert.equal(r.ok, true); assert.equal(r.spans[1].start, start + 4, 'moved text found again');
  // Edited so a hidden text is gone: the document is refused.
  fs.writeFileSync(file, '갑: 홍길동\n주민번호 지움\n');
  r = ask({ file, memory: dir, plain: '갑: 홍길동\n주민번호 지움\n' });
  assert.equal(r.ok, false); assert(/could not be found/.test(r.reason));
  assert.equal(r.spans.length, 0, 'nothing placed when refused');
  // Another file open: nothing hidden in it, but the net still knows the masked files.
  const plainFile = path.join(dir, '보통.txt'); fs.writeFileSync(plainFile, '보통 글');
  r = ask({ file: plainFile, memory: dir, plain: '보통 글' });
  assert.equal(r.masks, 0); assert(r.hidden.some((p) => new RegExp(p).test('김철수')));
  rules('{'); assert(ask({ file, memory: dir, plain: text }).failed, 'broken rules file fails');

  // ---- the engine's AI view of the open document
  const ctx = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
    clusterNative: (w) => JSON.stringify(Array.from(w)) };
  vm.createContext(ctx);
  for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'native-document.js', 'web-page.js', 'reader-worker.js', 'planner.js', 'kin-preprocess.js', 'side-panes.js', 'sheet-reader.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8'), ctx, { filename: f });
  const nd = vm.runInContext('nativeDocument', ctx);
  const plain = nd.open('<h1>홍길동 계약</h1><p>계약금은 3억 2천만원이다. 홍길동이 낸다.</p><h2>부록</h2><p>연락처는 없다.</p>');
  const hide = (t) => { const s = plain.indexOf(t); return [s, s + t.length]; };
  const secretSpans = [hide('3억 2천만원'), [plain.indexOf('홍길동'), plain.indexOf('홍길동') + 3], [plain.lastIndexOf('홍길동'), plain.lastIndexOf('홍길동') + 3]];
  assert(!JSON.stringify(nd.reportCurrent(5)).includes('█'), 'no mask: the report is the document');
  assert.equal(nd.setAiMask(JSON.stringify(secretSpans)), 3);
  const made = [nd.reportCurrent(30), nd.summaryRequest(60000), nd.readSummary(JSON.stringify({ sections: [{ id: 0, sentences: [{ text: '홍길동이 낸다', quote: '홍길동이 낸다' }] }] }))];
  for (const out of made) for (const secret of ['홍길동', '3억', '2천만원']) assert(!out.includes(secret), 'AI view leaks ' + secret + ': ' + out.slice(0, 300));
  assert(made[0].includes('███'), 'hidden letters shown as marks');
  assert.equal(nd.open('<p>새 문서</p>'), '새 문서');
  assert(!nd.reportCurrent(5).includes('█'), 'a newly opened document starts without the old marks');
  assert.equal(nd.setAiMask(''), 0);
  console.log('PASS app masks: helper finds hidden ranges (moved, edited away, other files), net patterns, engine AI view hides report, summary and answer check');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
