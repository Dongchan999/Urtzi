'use strict';
// node tests/flex-clear.cjs — CSS `clear` beside floats, and flex-grow / flex-shrink / flex-basis
// (and the `flex` shorthand) in flex rows.
const assert = require('assert').strict;
const engine = require('../engine/urtzi-engine.js');
const measure = (_, text) => Array.from(text).length * 8;
function paint(html, width) {
  const doc = engine.loadDocument('<body style="margin:0;font-size:16px;line-height:24px">' + html + '</body>', { selectable: true });
  engine.layoutDocument(doc, width, measure, {});
  return engine.paintDocument(doc, { selectable: true });
}
const word = (cmds, text) => cmds.find((c) => c.t === 'text' && c.text === text);
const pictures = (cmds) => cmds.filter((c) => c.t === 'image');
const float = (side, h) => '<img data-ref="p" width="100" height="' + h + '" style="float:' + side + '">';

// clear: both / left move a block below the floats; a clear on the other side does not.
{
  const both = paint(float('left', 200) + '<p style="margin:0">aa</p><p style="margin:0;clear:both">bb</p><p style="margin:0">cc</p>', 400);
  assert.equal(word(both, 'aa').x, 100, 'text beside the float');
  assert.equal(word(both, 'bb').x, 0); assert(word(both, 'bb').y >= 200, 'cleared below the float');
  assert(word(both, 'cc').y > word(both, 'bb').y && word(both, 'cc').x === 0, 'what follows stays below');
  const left = paint(float('left', 200) + '<p style="margin:0">aa</p><p style="margin:0;clear:left">bb</p>', 400);
  assert(word(left, 'bb').y >= 200 && word(left, 'bb').x === 0);
  const other = paint(float('left', 200) + '<p style="margin:0">aa</p><p style="margin:0;clear:right">bb</p>', 400);
  assert(word(other, 'bb').y < 200 && word(other, 'bb').x === 100, 'clear:right ignores a left float');
  const right = paint(float('right', 120) + '<p style="margin:0">aa</p><div style="clear:right">bb</div>', 400);
  assert(word(right, 'bb').y >= 120);
  // In a style sheet too, and inline-end reads as right.
  const sheet = paint('<style>.end{clear:inline-end}</style>' + float('right', 120) + '<p style="margin:0">aa</p><div class="end">bb</div>', 400);
  assert(word(sheet, 'bb').y >= 120);
  // A margin that already reaches below the float is kept as it is.
  const far = paint(float('left', 50) + '<p style="margin:0">aa</p><p style="margin:100px 0 0;clear:both">bb</p>', 400);
  assert.equal(word(far, 'bb').y, word(paint(float('left', 50) + '<p style="margin:0">aa</p><p style="margin:100px 0 0">bb</p>', 400), 'bb').y);
  // A float with clear starts below the earlier float instead of beside it.
  const stacked = pictures(paint(float('left', 50) + '<img data-ref="q" width="100" height="80" style="float:left;clear:left"><p style="margin:0">x</p>', 400));
  assert.deepEqual(stacked.map((c) => [c.x, c.y]), [[0, 0], [0, 50]]);
  const beside = pictures(paint(float('left', 50) + float('left', 80) + '<p style="margin:0">x</p>', 400));
  assert.deepEqual(beside.map((c) => [c.x, c.y]), [[0, 0], [100, 0]], 'without clear they sit side by side');
}
console.log('PASS clear');

// flex-grow and flex-basis
{
  // flex:1 and flex:2 share what a fixed 100px item leaves (basis 0%).
  const shared = paint('<div style="display:flex"><div style="flex:1">a</div><div style="flex:2">b</div><div style="width:100px">c</div></div>', 400);
  assert.deepEqual(['a', 'b', 'c'].map((t) => word(shared, t).x), [0, 100, 300]);
  // flex-grow alone grows from the content width.
  const grown = paint('<div style="display:flex"><div>aa</div><div style="flex-grow:1">b</div><div>cc</div></div>', 400);
  assert.deepEqual(['aa', 'b', 'cc'].map((t) => word(grown, t).x), [0, 16, 384]);
  // Equal columns, except one held at its longest word; the rest of the room goes to the other.
  const held = paint('<div style="display:flex;gap:10px"><div style="flex:1 1 0">a</div><div style="flex:1 1 0">' + 'b'.repeat(32) + '</div></div>', 400);
  assert.equal(word(held, 'b'.repeat(32)).x, 400 - 32 * 8, 'the long word keeps its width');
  // max-width stops growing; the free room goes to the other item.
  const capped = paint('<div style="display:flex"><div style="flex-grow:1;max-width:50px">a</div><div style="flex-grow:1">b</div></div>', 400);
  assert.equal(word(capped, 'b').x, 50);
  // Factors adding up to less than 1 take only that part of the free room.
  const part = paint('<div style="display:flex"><div style="flex-grow:0.5;width:100px">a</div><div>b</div></div>', 400);
  assert.equal(word(part, 'b').x, 100 + (400 - 108) / 2);
  // flex-basis in px and %; padding counts as part of it, as width does in this engine.
  const basis = paint('<div style="display:flex"><div style="flex-basis:120px">a</div><div style="flex:0 0 25%;padding-left:10px">b</div><div>c</div></div>', 400);
  assert.deepEqual(['a', 'b', 'c'].map((t) => word(basis, t).x), [0, 130, 220]);
  // A later longhand wins over the shorthand.
  const later = paint('<div style="display:flex"><div style="flex:1;flex-grow:0">a</div><div>b</div></div>', 400);
  assert.equal(word(later, 'b').x, 8);
  // flex:none does not shrink; the other item gives way.
  const rigid = paint('<div style="display:flex"><div style="flex:none;width:300px">a</div><div style="width:300px">b b</div></div>', 400);
  assert.equal(word(rigid, 'b').x, 300);
  // flex-shrink weights the shrinking: 0 keeps its width, 2 gives twice as much.
  const weighted = paint('<div style="display:flex"><div style="width:200px;flex-shrink:2">a</div><div style="width:200px">b</div><div style="width:100px;flex-shrink:0">c</div></div>', 400);
  assert.deepEqual(['a', 'b', 'c'].map((t) => word(weighted, t).x), [0, 200 - 2 * 100 / 3, 300]);
  // In wrapped rows every line grows on its own.
  const wrapped = paint('<div style="display:flex;flex-wrap:wrap"><div style="flex:1 1 150px">a</div><div style="flex:1 1 150px">b</div><div style="flex:1 1 150px">c</div></div>', 400);
  assert.equal(word(wrapped, 'b').x, 200); assert.equal(word(wrapped, 'c').x, 0); assert(word(wrapped, 'c').y > word(wrapped, 'a').y);
  // Rows that set none of these keep their old layout: the items keep their content widths.
  const plain = paint('<div style="display:flex;gap:12px"><span>one</span><span>two</span></div>', 400);
  assert.equal(word(plain, 'two').x, 24 + 12);
  // The style the engine computed for a flex item and a cleared block.
  const doc = engine.loadDocument('<div style="display:flex"><p id="i" style="flex:2 0 30%">x</p></div><p id="c" style="clear:both">y</p>', {});
  const styles = {};
  (function walk(n) { if (n.attrs && n.attrs.id) styles[n.attrs.id] = n.cs; (n.children || []).forEach(walk); })(doc.dom);
  assert.equal(styles.i.flexGrow, 2); assert.equal(styles.i.flexShrink, 0); assert.deepEqual(styles.i.flexBasis, { pct: 0.3 });
  assert.equal(styles.c.clear, 'both');
}
console.log('PASS flex-grow, flex-shrink, flex-basis and the flex shorthand');

// The layout inspector shows them.
{
  const I = require('../engine/inspect.js');
  const doc = engine.loadDocument('<div style="display:flex"><p style="flex:1;margin:0">x</p><p style="margin:0">y</p></div><p style="clear:left">z</p>', { selectable: true });
  engine.layoutDocument(doc, 400, measure, { budget: 0 });
  const all = I.at(doc, doc.plainText, 2, 2).boxes.concat(I.at(doc, doc.plainText, 2, I.boxes(doc).boxes.find((b) => b.cs.clear).y + 2).boxes);
  const item = all.find((b) => b.flexItem), cleared = all.find((b) => b.clear);
  assert.deepEqual(item.flexItem, { grow: 1, shrink: 1, basis: '0%' });
  assert.equal(cleared.clear, 'left');
  assert(!all.some((b) => b.flex && b.flexItem), 'the row itself is not an item');
}
console.log('PASS inspector: clear and flex items');
