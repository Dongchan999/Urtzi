'use strict';
// node tests/address.cjs — character addresses (engine/text-address.js, docs/ADDRESS.md):
// the same address on every width, in the command line, the MCP server and Urtzi.exe's
// engine; links that name their file; every resolve status; SHA-256 without Node's crypto.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const A = require('../engine/text-address.js');
const cli = require('../cli/urtzi.js');
const CLI = path.join(ROOT, 'cli', 'urtzi.js');
const run = (...args) => JSON.parse(execFileSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' }));
const node = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

// 1. The plain JavaScript SHA-256 (Urtzi.exe without a host hash, the Chrome extension) = Node's.
{
  const samples = ['', 'a', 'abc', '첫 빛을 읽는 창', '😀 emoji and 한글', '\ud800 lone high', 'lone low \udc00', 'x\ud83d',
    'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(65), '가'.repeat(1000), '\n\t\u0000'];
  for (let i = 0; i < 40; i++) samples.push(Array.from({ length: i * 7 }, (_, k) => String.fromCharCode((k * 7919 + i * 31) % 0xffff)).join(''));
  for (const s of samples) assert.equal(A.sha256Pure(s), node(s), JSON.stringify(s.slice(0, 20)));
  assert.equal(A.sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
}

// 2. parse: bare addresses, links with a file in front, and what is refused.
{
  const a = A.parse('  urtzi://bd960658d37dcc91/16-25~8905054a ');
  assert.deepEqual(a, { doc: 'bd960658d37dcc91', start: 16, end: 25, check: '8905054a', file: null, address: 'urtzi://bd960658d37dcc91/16-25~8905054a' });
  assert.equal(A.parse('urtzi://bd960658d37dcc91/3-3').check, null, 'the check is optional');
  const l = A.parse('C:\\문서\\보고서 #2.html#urtzi://bd960658d37dcc91/16-25~8905054a');
  assert.equal(l.file, 'C:\\문서\\보고서 #2.html', 'a # in the file name stays in the file');
  assert.equal(l.start, 16);
  assert.equal(A.parse('file:///home/a.html#urtzi://bd960658d37dcc91/1-2~00000000').file, 'file:///home/a.html');
  for (const bad of ['', 'http://x', 'urtzi://BD960658D37DCC91/1-2', 'urtzi://bd960658d37dcc9/1-2', 'urtzi://bd960658d37dcc91/5-2',
    'urtzi://bd960658d37dcc91/1-2~123', 'urtzi:open?path=x', 'urtzi://bd960658d37dcc91/1-2~8905054a/extra'])
    assert.equal(A.parse(bad), null, bad);
  assert.match(A.problem('http://x'), /must look like/);
  assert.match(A.problem('urtzi://bd960658d37dcc91/5-2'), /start <= end/);
  assert.equal(A.link('a.html', 'urtzi://bd960658d37dcc91/1-2~00000000'), 'a.html#urtzi://bd960658d37dcc91/1-2~00000000');
  assert.equal(A.link(null, 'x.html#urtzi://bd960658d37dcc91/1-2~00000000'), 'urtzi://bd960658d37dcc91/1-2~00000000');
  assert.throws(() => A.link('a.html', 'nope'), /must look like/);
}

// 3. resolve on plain text: every status.
{
  const doc = 'a'.repeat(64), other = 'b'.repeat(64);
  const plain = '머리말\n\n첫째 문장. 둘째 문장. 셋째 문장.';
  const at = plain.indexOf('둘째 문장');
  const addr = A.make(doc, plain, at, at + 5);
  assert.equal(plain.slice(at, at + 5), '둘째 문장');
  assert.match(addr, new RegExp('^urtzi://a{16}/' + at + '-' + (at + 5) + '~[0-9a-f]{8}$'));
  const r = (p, a, o, d) => A.resolve(p, d || doc, a, o);
  assert.equal(r(plain, addr).status, 'exact');
  assert.equal(r(plain, addr).text, '둘째 문장');
  assert.equal(r(plain.replace('셋째', '넷째'), addr, null, other).status, 'same-text');
  const moved = '새 줄\n' + plain;
  const rel = r(moved, addr, null, other);
  assert.equal(rel.status, 'relocated', 'found by the check alone');
  assert.equal(moved.slice(rel.start, rel.end), '둘째 문장');
  assert.equal(rel.address, A.make(other, moved, rel.start, rel.end));
  assert.equal(r(moved, addr, { quote: '둘째 문장' }, other).status, 'relocated');
  assert.equal(r(moved, addr, { budget: 0 }, other).status, 'changed', 'no search beyond the budget');
  const twice = '둘째 문장 ' + plain;
  const amb = r(twice, addr, { quote: '둘째 문장' }, other);
  assert.equal(amb.status, 'ambiguous'); assert.equal(amb.candidates.length, 2);
  assert.equal(r(plain.replace('둘째', '두째'), addr, null, other).status, 'changed');
  assert.equal(r('짧음', addr, null, other).status, 'out-of-range');
  assert.equal(r(plain.replace('둘째', '두째'), addr).status, 'mismatch', 'same bytes, other text: another engine');
  assert.equal(r(plain, 'urtzi://' + 'b'.repeat(16) + '/' + at + '-' + (at + 5)).status, 'unverified');
  assert.equal(A.resolve(plain, doc, 'nope'), null);
  assert.ok(A.found('relocated') && !A.found('changed'));
  // The JSON bridge Urtzi.exe uses (src/TextAddress.cs).
  assert.equal(JSON.parse(A.call('resolve', JSON.stringify({ plain: moved, doc: other, address: addr }))).status, 'relocated');
  assert.equal(JSON.parse(A.call('make', JSON.stringify({ doc, plain, start: at, end: at + 5 }))).address, addr);
  assert.match(JSON.parse(A.call('parse', JSON.stringify({ text: 'x' }))).problem, /must look like/);
  assert.equal(JSON.parse(A.call('parse', JSON.stringify({ text: 'f.txt#' + addr }))).file, 'f.txt');
}

// 4. The command line: an address does not depend on the width; open follows a link.
{
  const narrow = run('address', 'examples/first-light.html', '--find', '창가에서', '--width', '320');
  const wide = run('address', 'examples/first-light.html', '--find', '창가에서', '--width', '1400');
  assert.equal(narrow.schema, 'urtzi.address/1');
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'urtzi.address-1.schema.json'), 'utf8'));
  for (const k of schema.required) assert.ok(k in narrow, 'schema field ' + k);
  assert.match(narrow.address, new RegExp(schema.properties.address.pattern));
  assert.equal(narrow.address, wide.address, 'same address on any width');
  assert.notDeepEqual(narrow.at, wide.at, 'only the place on screen differs');
  assert.equal(narrow.text, '창가에서');
  assert.equal(narrow.link, 'examples/first-light.html#' + narrow.address);
  const ranged = run('address', 'examples/first-light.html', '--range', narrow.start + '-' + narrow.end);
  assert.equal(ranged.address, narrow.address);
  // The outline heading address and the find address agree with the shared module.
  const ol = run('outline', 'examples/first-light.html');
  const h = ol.items.find((i) => i.kind === 'heading');
  const r = cli.render(cli.readSource(path.join(ROOT, 'examples', 'first-light.html')), { width: 760, readingWidth: 760 });
  assert.equal(h.address, A.make(r.out.source.sha256, r.plain, h.start, h.end));
  const opened = run('open', narrow.link);
  assert.equal(opened.schema, 'urtzi.resolve/1');
  assert.equal(opened.status, 'exact'); assert.equal(opened.text, '창가에서');
  const fileUrl = require('url').pathToFileURL(path.join(ROOT, 'examples', 'first-light.html')).href + '#' + narrow.address;
  assert.equal(run('open', fileUrl).status, 'exact', 'a file:// link');
  const second = run('address', 'examples/first-light.html', '--find', '빛', '--nth', '2');
  const first = run('address', 'examples/first-light.html', '--find', '빛');
  assert.ok(second.start > first.start);
  const err = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
  let e = err('address', 'examples/first-light.html');
  assert.equal(e.status, 2); assert.match(e.stderr, /--range START-END or --find TEXT/);
  e = err('address', 'examples/first-light.html', '--range', '5-999999');
  assert.equal(e.status, 2); assert.match(e.stderr, /range must be within/);
  e = err('address', 'examples/first-light.html', '--find', '없는 글귀 12345');
  assert.equal(e.status, 2); assert.match(e.stderr, /not found/);
  e = err('open', narrow.address);
  assert.equal(e.status, 2); assert.match(e.stderr, /open needs a link/);
}

// 5. Edited file: a link made before the edit still finds its characters (relocated, new address).
{
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'urtzi-address-'));
  try {
    const file = path.join(dir, 'note.html');
    fs.writeFileSync(file, '<h1>회의 기록</h1><p>예산은 3천만 원으로 정했다.</p><p>다음 회의는 금요일.</p>');
    const made = run('address', file, '--find', '다음 회의는 금요일');
    fs.writeFileSync(file, '<h1>회의 기록</h1><p>참석: 다섯 명.</p><p>예산은 3천만 원으로 정했다.</p><p>다음 회의는 금요일.</p>');
    const back = run('open', made.link);
    assert.equal(back.status, 'relocated');
    assert.equal(back.text, '다음 회의는 금요일');
    assert.notEqual(back.address, made.address);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// 6. Urtzi.exe's engine (the same scripts in one Chakra global, as src/Engine.cs runs them):
//    the reading text is the command line's, so an address made on either side opens on the other.
{
  for (const withNative of [true, false]) {
    const ctx = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
      clusterNative: (w) => JSON.stringify(Array.from(w)) };
    if (withNative) ctx.sha256Native = node;
    vm.createContext(ctx);
    for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'native-document.js', 'text-address.js'])
      vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8'), ctx, { filename: f });
    const nd = vm.runInContext('nativeDocument', ctx), UA = vm.runInContext('UrtziAddress', ctx);
    for (const name of ['first-light.html', 'chart-table.html', 'margin-notes.html']) {
      const file = path.join(ROOT, 'examples', name);
      const bytes = fs.readFileSync(file);
      const plain = nd.open(bytes.toString('utf8'));
      const r = cli.render(cli.readSource(file), { width: 760, readingWidth: 760 });
      assert.equal(plain, r.plain, name + ': the app reads the same text as the command line');
      const doc = node(bytes);
      const s = Math.floor(plain.length / 3), e = s + 12;
      const fromApp = JSON.parse(UA.call('make', JSON.stringify({ doc, plain, start: s, end: e }))).address;
      assert.equal(fromApp, cli.addressOf(r.out.source.sha256, r.plain, s, e), name + ': same address');
      assert.equal(cli.resolve(r, fromApp).status, 'exact');
      assert.equal(JSON.parse(UA.call('resolve', JSON.stringify({ plain, doc, address: fromApp }))).status, 'exact');
    }
  }
}

console.log('PASS addresses: SHA-256 without crypto, parse and links, every resolve status, same on any width, CLI address/open, edited file, app engine = CLI');
