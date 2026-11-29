'use strict';
// node tests/font.cjs — the engine's own font measuring (engine/font-metrics.js) and --font.
// Expected advances come from fontTools (python) on the same fixture files.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), vm = require('vm');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const F = require(path.join(ROOT, 'engine', 'font-metrics.js'));
const dir = path.join(__dirname, 'fixtures', 'fonts');
const read = (n) => fs.readFileSync(path.join(dir, n));

// 1. TrueType (glyf), OpenType (CFF) and a collection
const noto = F.parse(read('noto-kr-sub.otf')), deja = F.parse(read('dejavu-sub.ttf'));
assert.equal(noto.family, 'Noto Sans CJK KR'); assert.equal(noto.subfamily, 'Regular'); assert.equal(noto.upm, 1000); assert.equal(noto.weight, 400);
assert.equal(deja.family, 'DejaVu Sans'); assert.equal(deja.upm, 2048);
const mn = F.measure(noto), md = F.measure(deja);
const expectNoto = { '가': 920, '한': 920, ' ': 224, A: 608, a: 563, i: 275, 1: 555, '.': 278 };
const expectDeja = { ' ': 651, A: 1401, a: 1255, i: 569, 1: 1303, '.': 651, W: 2025 };
for (const [ch, w] of Object.entries(expectNoto)) assert.equal(mn.units(ch.codePointAt(0)), w, 'noto ' + ch);
for (const [ch, w] of Object.entries(expectDeja)) assert.equal(md.units(ch.codePointAt(0)), w, 'dejavu ' + ch);
assert.equal(md.units('가'.codePointAt(0)), null, 'DejaVu has no Hangul');
const faces = F.faces(read('pair.ttc'));
assert.deepEqual(faces.map((f) => f.family), ['DejaVu Sans', 'Noto Sans CJK KR']);
assert.deepEqual(F.parse(read('pair.ttc'), 1).runs, noto.runs);
assert.throws(() => F.parse(read('pair.ttc'), 2), /has 2 face/);

// 2. widths in px: integer units summed, one scale; missing code points use the fallback
assert.equal(mn('400 16px sans-serif', '가나 Ai'), (920 * 2 + 224 + 608 + 275) * 16 / 1000);
assert.equal(md('400 20px x', 'Wa'), (2025 + 1255) * 20 / 2048);
assert.equal(F.measure(deja, () => 1)('16px x', '가'), Math.round(1 * 2048) * 16 / 2048, 'fallback em for a missing glyph');
assert.equal(F.measure(deja)('16px x', '가'), deja.notdef * 16 / 2048, 'without fallback: .notdef width');
assert.equal(mn('16px x', '😀'), noto.notdef * 16 / 1000, 'astral code point read as one');

// 3. refusals with reasons
assert.throws(() => F.parse(Buffer.from('wOFF0000000000000000')), /compressed web font/);
assert.throws(() => F.parse(Buffer.from('hello, not a font at all')), /not a TrueType/);
assert.throws(() => F.parse(read('dejavu-sub.ttf').subarray(0, 300)), /cut short/);

// 4. base64 (for hosts that pass strings) and no host globals (Chakra)
const raw = read('noto-kr-sub.otf');
assert.deepEqual(Buffer.from(F.base64(raw.toString('base64'))), raw);
const box = {}; vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', 'font-metrics.js'), 'utf8'), box);
assert.deepEqual(JSON.parse(JSON.stringify(box.UrtziFont.parse(box.UrtziFont.base64(raw.toString('base64'))))), JSON.parse(JSON.stringify(noto)));

// 5. command line: --font measures with the file; same file, same line breaks; characters the font lacks are listed
const cli = (...a) => JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'cli', 'urtzi.js'), ...a], { encoding: 'utf8' }));
const doc = path.join(require('os').tmpdir(), 'urtzi-font-' + process.pid + '.html');
fs.writeFileSync(doc, '<h1>글꼴 너비 측정</h1><p>' + '한글 테스트 가나다라마바사 아자차카타파하. Width test with Latin words, 0123456789! '.repeat(6) + '</p><p>예외: 漢字 ✓</p>');
process.on('exit', () => { try { fs.unlinkSync(doc); } catch (_) {} });
const a = cli('render', doc, '--width', '300', '--font', path.join(dir, 'noto-kr-sub.otf'));
const b = cli('render', doc, '--width', '300', '--font', path.join(dir, 'pair.ttc') + '#1');
const c = cli('render', doc, '--width', '300');
assert(/^font:Noto Sans CJK KR Regular@[0-9a-f]{16}$/.test(a.measure.kind)); assert.equal(a.measure.exact, true);
assert(a.measure.missing.count > 0 && a.measure.missing.sample.length > 0, 'the subset lacks some characters of the document');
assert.deepEqual(a.lines, b.lines, 'same face from a .otf or from a .ttc: same lines');
assert.notDeepEqual(a.lines.map((l) => l.end), c.lines.map((l) => l.end), 'differs from the approximate table');
const print = require('crypto').createHash('sha256').update(a.lines.map((l) => l.start + ',' + l.end).join(';')).digest('hex').slice(0, 16);
assert.equal(print, '61c1f02f083b6321', 'pinned line breaks with this font file');
assert.throws(() => execFileSync(process.execPath, [path.join(ROOT, 'cli', 'urtzi.js'), 'render', doc, '--font', path.join(dir, 'LICENSES.txt')], { stdio: 'pipe' }), /not a TrueType/);
console.log('PASS font: TrueType, CFF and collections read like fontTools, px widths from integer units, fallback for missing glyphs, WOFF/garbage/cut files refused, base64, no host globals, --font in the command line');
