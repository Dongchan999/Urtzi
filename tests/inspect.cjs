'use strict';
// node tests/inspect.cjs — the layout inspector (engine/inspect.js): boxes under a point from the
// page down with the style that placed them, the line there and why it ends, outlines of a band.
const assert = require('assert').strict;
const path = require('path');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os');
const E = require('../engine/urtzi-engine.js');
const I = require('../engine/inspect.js');
const measure = (f, t) => Array.from(t).length * 8;
const doc = E.loadDocument('<div style="padding:8px;margin:4px auto;max-width:300px"><p id="intro" class="lead x">hello world and more words here that wrap<br>after</p>' +
  '<img src="x" width="20" style="float:left"></div><div style="display:flex;flex-wrap:wrap;gap:4px"><span>x</span><span>y</span></div>', { selectable: true });
E.layoutDocument(doc, 400, measure, { budget: 0 });
const plain = doc.plainText;
let r = I.at(doc, plain, 60, 35);
assert.deepEqual(r.boxes.map((b) => b.tag), ['body', 'div', 'p'], 'from the page down to the paragraph');
const div = r.boxes[1], p = r.boxes[2];
assert.equal(div.x, 50, 'centred: (400-300)/2'); assert.equal(div.marginAuto, 'left+right'); assert.deepEqual(div.padding, [8, 8, 8, 8]); assert.equal(div.maxWidth, 300);
assert.equal(p.id, 'intro'); assert.equal(p['class'], 'lead x'); assert.equal(p.x, 58);
assert.equal(r.line.index, 1); assert.equal(r.line.start, 0); assert.equal(plain.slice(r.line.start, r.line.end), r.line.text);
assert.equal(r.line.breaks.kind, 'width'); assert.equal(r.line.breaks.next, I.at(doc, plain, 60, 60).line.text.split(' ')[0], 'the first word of the next line');
assert(r.line.breaks.free >= 0 && r.line.breaks.free < (r.line.breaks.next.length + 1) * 8, 'a space and the next word are wider than the room left');
r = I.at(doc, plain, 60, 60);
assert.equal(r.line.index, 2); assert.equal(r.line.breaks.kind, 'newline', '<br>');
r = I.at(doc, plain, 60, 84);
assert.equal(r.line.breaks.kind, 'end');
// flex and float are named
const flexBox = I.boxes(doc).boxes.find((b) => b.kind === 'flex');
r = I.at(doc, plain, flexBox.x + 2, flexBox.y + 2);
assert(r.boxes.some((b) => b.flex && b.flex.wrap === true && b.flex.gap === 4), JSON.stringify(r.boxes));
assert(I.boxes(doc).boxes.some((b) => b.kind === 'float' || (b.cs.floatSide === 'left')));
// outlines of a band: no page box, lines in it
const f = I.frame(doc, 0, 60);
assert(f.boxes.length > 0 && f.boxes.every((b) => b.depth > 0 && b.y <= 60)); assert(f.lines.length >= 2);
// a second layout at another width is not served from the cache
E.layoutDocument(doc, 200, measure, { budget: 0 });
assert.notEqual(I.at(doc, plain, 60, 35).boxes[1].x, 50);
// Same viewport and document height, different measured advances.
const resizedFont = E.loadDocument('<p>Hello</p>', { selectable: true });
for (const advance of [6, 10]) {
  E.layoutDocument(resizedFont, 400, (font, text) => advance * text.length, { budget: 0 });
  assert.equal(I.boxes(resizedFont).lines[0].w, 5 * advance);
}
// command line: query --inspect
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-inspect-'));
const file = path.join(tmp, 'a.html');
fs.writeFileSync(file, '<p>hello world</p>');
const out = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, '..', 'cli', 'urtzi.js'), 'query', file, '--inspect', '20,20'], { encoding: 'utf8' }));
assert.equal(out.inspect.boxes[out.inspect.boxes.length - 1].tag, 'p'); assert.equal(out.inspect.line.text, 'hello world');
console.log('PASS inspector: boxes under a point with margins, auto centring, padding, widths, flex and float; line and why it breaks; outlines; query --inspect');
