'use strict';
// node tests/cli.cjs — command-line host: schema, offsets, queries, errors, determinism.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'cli', 'urtzi.js');
const run = (...args) => JSON.parse(execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8' }));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-cli-'));
const put = (name, text) => { const p = path.join(tmp, name); fs.writeFileSync(p, text); return p; };

// Minimal checker for the parts of JSON Schema used by schema/urtzi.layout-1.schema.json.
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'urtzi.layout-1.schema.json'), 'utf8'));
function check(s, v, at) {
  if (s.const !== undefined) assert.equal(v, s.const, at);
  if (s.enum) assert(s.enum.includes(v), at + ' enum');
  if (s.pattern) assert(new RegExp(s.pattern).test(v), at + ' pattern');
  if (s.type) {
    const types = [].concat(s.type), t = v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v;
    assert(types.includes(t) || (t === 'integer' && types.includes('number')), at + ' type ' + t);
  }
  if (s.required) for (const k of s.required) assert(k in v, at + ' missing ' + k);
  if (s.properties && v && typeof v === 'object') for (const k in s.properties) if (k in v) check(s.properties[k], v[k], at + '.' + k);
  if (s.items && Array.isArray(v)) v.forEach((x, i) => check(s.items, x, at + '[' + i + ']'));
  if (s.oneOf) assert.equal(s.oneOf.filter((o) => { try { check(o, v, at); return true; } catch (_) { return false; } }).length, 1, at + ' oneOf');
}

// 1. render: schema, offsets, coverage, determinism
const light = path.join(ROOT, 'examples', 'first-light.html');
for (const width of [760, 320]) {
  const out = run('render', light, '--width', String(width));
  check(schema, out, 'render@' + width);
  for (const l of out.lines) assert.equal(l.text, out.text.slice(l.start, l.end).replace(/\n/g, ' '));
  const covered = new Uint8Array(out.text.length);
  for (const l of out.lines) for (let i = l.start; i < l.end; i++) covered[i] = 1;
  for (let i = 0; i < out.text.length; i++) if (!/\s/.test(out.text[i])) assert(covered[i], 'char ' + i + ' not on any line');
  for (const l of out.lines) if (!l.table) assert(l.x + l.w <= width + 0.5, 'line within width');
  assert.equal(JSON.stringify(out), JSON.stringify(run('render', light, '--width', String(width))));
}
// Pinned: changes when the engine, the approximate measure table or the output format changes.
// The cli version string is left out so a release number alone does not move the pin.
const pinnedOut = run('render', light, '--width', '760'); delete pinnedOut.cli;
const pinned = crypto.createHash('sha256').update(JSON.stringify(pinnedOut)).digest('hex');
assert.equal(pinned.slice(0, 16), '4a4a5d860d8fec83', 'render output hash ' + pinned);

// 2. queries
const find = run('query', light, '--find', '쉼표');
assert.equal(find.count, 1); assert.equal(find.hits[0].rects.length, 1);
const at = run('query', light, '--at', String(find.hits[0].start));
assert.equal(at.char, '쉼'); assert.equal(at.rect.x, find.hits[0].rects[0].x);
const r = find.hits[0].rects[0];
const region = run('query', light, '--region', [r.x, r.y, r.w, r.h].join(','));
assert(region.text.includes('쉼표'));
const wrapped = run('query', light, '--width', '200', '--find', '가장자리가 먼저');
assert(wrapped.hits[0].rects.length >= 1);

// 3. TXT keeps tabs and blank lines; long URLs break after separators
const txt = put('a.txt', '﻿첫 줄\t탭\n\n주소 https://example.com/a-very-long-path/with-segments/index.html 끝\n');
const t = run('render', txt, '--width', '320');
assert(t.text.startsWith('첫 줄\t탭\n\n'));
assert(t.lines.some((l) => /[\/\-.]$/.test(l.text)), 'url wrapped after a separator');

// 4. overflow: scrolled table is one entry, its cells are not line overflow
const wide = put('w.html', '<body><table><tr><th>항목</th><th>설명이 아주 긴 열</th><th>네번째열입니다</th></tr>' +
  '<tr><td>가나다라마바사</td><td>아주아주긴단어가들어있는칸입니다</td><td>12345678901234</td></tr></table></body>');
const o = run('query', wide, '--overflow', '--width', '200');
assert.deepEqual(o.overflow.map((x) => x.kind), ['tableScroll']);

// 5. SVG warnings come through
const svg = run('render', path.join(ROOT, 'examples', 'vector-study.html'));
assert(svg.warnings.length >= 1);

// 6. board: deterministic, no overlap, explain
const cards = Array.from({ length: 12 }, (_, i) => ({ id: 'c' + i, w: 200, h: 60 + (i * 37 % 90), kin: 'k' + (i % 3) }));
const cf = put('cards.json', JSON.stringify({ cards, options: { inertia: 1 } }));
const b1 = run('board', cf, '--width', '650', '--explain'), b2 = run('board', cf, '--width', '650', '--explain');
assert.equal(b1.schema, 'urtzi.board/1'); assert.equal(JSON.stringify(b1), JSON.stringify(b2));
for (const a of b1.items) for (const c of b1.items) if (a !== c)
  assert(a.x + a.w <= c.x + 0.01 || c.x + c.w <= a.x + 0.01 || a.y + a.h <= c.y + 0.01 || c.y + c.h <= a.y + 0.01, 'overlap ' + a.id + ' ' + c.id);
assert(b1.explain.c0 && Array.isArray(b1.explain.c0.links));

// 7. provenance, outline, addresses
const loadSchema = (n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', n + '.schema.json'), 'utf8'));
const outlineSchema = loadSchema('urtzi.outline-1'), resolveSchema = loadSchema('urtzi.resolve-1');
const rendered = run('render', light);
assert.deepEqual(rendered.provenance, { origin: 'local-file', trust: 'data' });
const docA = put('doc-a.html', '<h1>제목</h1><p>첫 문단 <a href="b.html">다음 문서</a> 글.</p><h2 id="s2">둘째</h2>' +
  '<table><caption>표 하나</caption><tr><td>a</td><td>b</td></tr></table><p>끝 문장.</p>');
const ol = run('outline', docA);
check(outlineSchema, ol, 'outline');
assert.deepEqual(ol.items.map((i) => i.kind + ':' + (i.text || i.caption)), ['heading:제목', 'heading:둘째', 'table:표 하나']);
assert.equal(ol.items[1].id, 's2'); assert.equal(ol.items[1].level, 2);
assert.equal(ol.links.length, 1); assert.equal(ol.links[0].href, 'b.html'); assert.equal(ol.links[0].text, '다음 문서');
for (const i of ol.items.concat(ol.links)) if (i.address) {
  const back = run('resolve', docA, i.address);
  check(resolveSchema, back, 'resolve'); assert.equal(back.status, 'exact'); assert.equal(back.address, i.address);
}
assert.equal(run('outline', light).counts.headings, 5);
assert(run('outline', put('n.txt', '그냥 글')).note);
// The same heading after an edit: same text at a new place → relocated with a new address.
const docB = put('doc-b.html', '<h1>새 머리말</h1>' + fs.readFileSync(docA, 'utf8'));
const moved = run('resolve', docB, ol.items[1].address);
assert.equal(moved.status, 'relocated'); assert.equal(moved.text, '둘째'); assert.notEqual(moved.address, ol.items[1].address);
assert.equal(run('resolve', docB, moved.address).status, 'exact');
assert.equal(run('resolve', docB, ol.items[1].address.replace(/~.*/, ''), '--quote', '둘째').status, 'relocated');
assert.equal(run('resolve', docA, ol.items[0].address.replace(/~[0-9a-f]+/, '~00000000')).status, 'mismatch');
assert.equal(run('resolve', docA, ol.items[0].address.replace(/\/\d+-\d+/, '/0-99999')).status, 'out-of-range');
const twice = put('twice.html', '<p>같은 말. 같은 말.</p>');
assert.equal(run('resolve', twice, 'urtzi://' + '0'.repeat(16) + '/0-1', '--quote', '같은 말').status, 'ambiguous');
// Query results carry addresses that resolve to the hit.
const hitAddr = run('query', light, '--find', '쉼표').hits[0].address;
assert.equal(run('resolve', light, hitAddr).text, '쉼표');

// 8. errors and exit codes
const code = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' }).status;
assert.equal(code('render', path.join(tmp, 'missing.html')), 3);
assert.equal(code('render', put('x.md', '# x')), 0, 'Markdown is read as text (kind from the bytes)');
assert.equal(code('render', put('x.bin', 'a\u0000b')), 2, 'binary data is refused');
assert.equal(code('render', light, '--width', '-5'), 2);
assert.equal(code('query', light), 2);
assert.equal(code('query', light, '--at', '999999'), 2);
assert.equal(code('nonsense'), 2);
assert.equal(code('resolve', light), 2);
assert.equal(code('resolve', light, 'urtzi://nope'), 2);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('PASS cli render/schema/offsets, queries, txt, overflow, svg warnings, board, provenance, outline, addresses, exit codes');
