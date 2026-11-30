'use strict';
const assert = require('assert').strict;
const engine = require('../engine/urtzi-engine.js');
const measure = (_, text) => Array.from(text).length * 8;
const image = '<img data-ref="icon" width="32" height="24">';
function paint(html, width) {
  const doc = engine.loadDocument('<body style="margin:0;font-size:16px;line-height:24px">' + html + '</body>', {selectable:true});
  engine.layoutDocument(doc, width, measure, {});
  return engine.paintDocument(doc, {selectable:true});
}
for (const width of [320,760]) {
  const inline = paint('left'+image+'right',width);
  const pic = inline.find(c=>c.t==='image'), left=inline.find(c=>c.text==='left'), right=inline.find(c=>c.text==='right');
  assert.equal(pic.x, left.x+left.width);
  assert.equal(right.x,pic.x+pic.w);
  assert.equal(right.y,left.y);
  for (const side of ['left','right']) {
    const flow=paint('<img data-ref="icon" width="64" height="48" style="float:'+side+'"><p style="margin:0">'+('word '.repeat(120))+'</p>',width);
    const words=flow.filter(c=>c.text==='word');
    assert.equal(flow.find(c=>c.t==='image').x,side==='left'?0:width-64);
    for (const c of words.filter(c=>c.y<48)) assert(side==='left'?c.x>=64:c.x+c.width<=width-64);
    assert(words.some(c=>c.y>48 && c.x===0));
  }
  const row=paint('<div style="display:flex;gap:12px"><span>one</span><span>two</span></div>',width);
  const [a,b]=row.filter(c=>c.t==='text');
  assert.equal(a.y,b.y);assert.equal(b.x,a.x+a.width+12);
  // Bare text in a flex row is its own item: it must not take the container's width or padding.
  const sized=paint('<div style="display:flex;width:300px;padding:0 20px">label <b>bold</b></div>',width).filter(c=>c.t==='text');
  assert.equal(sized.length,2);assert.equal(sized[0].y,sized[1].y);assert.equal(sized[0].x,20);assert(sized[1].x<200);
}
// Flex items shrink but never below their longest word (no one-letter columns).
const squeezed=paint('<div style="display:flex"><div style="width:300px">menu</div><div style="width:900px">search box here</div><div style="width:200px">create account</div></div>',760).filter(c=>c.t==='text'&&c.text.trim());
assert.equal(new Set(['menu','search','create'].map(w=>squeezed.find(c=>c.text===w).y)).size,1);
assert.deepEqual(squeezed.map(c=>c.text),['menu','search','box','here','create','account']);
// When even the narrowest widths do not fit, the items stack at full width.
const stacked=paint('<div style="display:flex"><div style="width:300px">'+'x'.repeat(40)+'</div><div style="width:300px">'+'y'.repeat(40)+'</div></div>',400).filter(c=>c.t==='text');
assert(stacked[1].y>stacked[0].y && stacked[1].x===0);
// Too little room beside a float: the text continues below it instead of a word per line.
const tight=paint('<img data-ref="p" width="310" height="200" style="float:right"><p style="margin:0">'+'word '.repeat(30)+'</p>',450).filter(c=>c.text==='word');
assert(tight.every(c=>c.y>200));
const roomy=paint('<img data-ref="p" width="200" height="200" style="float:right"><p style="margin:0">'+'word '.repeat(30)+'</p>',450).filter(c=>c.text==='word');
assert(roomy[0].y<200);
console.log('PASS inline image, left/right float, single flex row, flex minimum widths and float side minimum');

// Pages sent from Chrome are laid out at the width Chrome used (urtzi-width), not the 760px column.
{
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const ctx = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
    clusterNative: (w) => JSON.stringify(Array.from(w)) };
  vm.createContext(ctx);
  for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'native-document.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'engine', f), 'utf8'), ctx, { filename: f });
  const nd = vm.runInContext('nativeDocument', ctx);
  const widest = (head) => {
    nd.open('<html><head>' + head + '</head><body style="margin:0"><p style="margin:0">' + 'word '.repeat(400) + '</p></body></html>');
    const frame = JSON.parse(nd.layout(1600));
    const words = frame.commands.filter((c) => c.text === 'word');
    return Math.max(...words.map((c) => c.x + c.width)) - Math.min(...words.map((c) => c.x));
  };
  assert(widest('') <= 760, 'ordinary documents keep the reading column');
  assert(widest('<meta name="urtzi-captured" content="x"><meta name="urtzi-width" content="1400">') > 1300, 'captured width');
  const old = widest('<meta name="urtzi-captured" content="x">');
  assert(old > 1200 && old <= 1280, 'older captures: 1280');
  console.log('PASS pages from Chrome use the width Chrome laid them out at');
}

// Chrome reports `margin: 0 auto` as pixels for its own width; on open they become auto again,
// so the column stays its width and centred in a narrower window instead of a thin strip.
{
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const ctx = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
    clusterNative: (w) => JSON.stringify(Array.from(w)) };
  vm.createContext(ctx);
  for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'native-document.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'engine', f), 'utf8'), ctx, { filename: f });
  const nd = vm.runInContext('nativeDocument', ctx);
  const page = (margin) => '<html><head><meta name="urtzi-captured" content="x"><meta name="urtzi-width" content="1900"></head>' +
    '<body style="margin:0"><div style="margin:' + margin + ';padding:0px 20px 0px 20px"><p style="margin:0">' + 'word '.repeat(300) + '</p></div></body></html>';
  const span = (html, width) => {
    nd.open(html);
    const words = JSON.parse(nd.layout(width)).commands.filter((c) => c.text === 'word');
    const left = Math.min(...words.map((c) => c.x)), right = Math.max(...words.map((c) => c.x + c.width));
    return { left, right };
  };
  const narrow = span(page('0px 610px 0px 610px'), 1300);
  assert(narrow.right - narrow.left > 600 && narrow.right - narrow.left <= 640, 'column keeps its width: ' + JSON.stringify(narrow));
  assert(Math.abs(narrow.left - (1300 - 680) / 2 - 20) < 2, 'and stays centred');
  // unequal margins are the page's own: kept as they are
  const kept = span(page('0px 900px 0px 300px'), 1900);
  assert.equal(Math.round(kept.left), 320);
  console.log('PASS margin:auto from Chrome restored');
}

// An icon-sized SVG that Urtzi cannot draw (a <use> sprite) gets no warning bar.
{
  const icon = paint('<p>a<svg width="16" height="16" viewBox="0 0 16 16"><use href="#i"></use></svg>b</p>', 760);
  assert(!icon.some((c) => c.text && c.text.startsWith('SVG 경고')), 'no bar under an icon');
  const big = paint('<svg width="200" height="100" viewBox="0 0 200 100"><use href="#i"></use></svg>', 760);
  assert(big.some((c) => c.text && c.text.startsWith('SVG 경고')), 'a drawing still says what was not drawn');
  console.log('PASS no warning bars under icons');
}

// Left floats line up side by side and wrap to the next row when full (card rows, galleries).
{
  const cards = paint('<div>' + [1, 2, 3, 4, 5].map((i) => '<div style="float:left;width:140px;margin:0 10px 10px 0"><p style="margin:0">card' + i + '</p></div>').join('') + '</div><p style="margin:0">after</p>', 470);
  const at = (t) => cards.find((c) => c.text === t);
  assert.equal(at('card1').y, at('card3').y, 'three fit in a row');
  assert.equal(at('card2').x, at('card1').x + 150);
  assert(at('card4').y > at('card1').y && at('card4').x === at('card1').x, 'the fourth starts the next row');
  assert(at('after').y > at('card4').y, 'the block that contains them grows to hold them');
  console.log('PASS float rows');
}

// flex-wrap: as many items per line as fit, then the next line, with row-gap between lines.
{
  const buttons = paint('<div style="display:flex;flex-wrap:wrap;column-gap:8px;row-gap:6px">' +
    ['Fishing', 'Add', 'Remove', 'New', 'Grid', 'Feed', 'Sound'].map((t) => '<span style="display:block;width:90px">' + t + '</span>').join('') + '</div><p style="margin:0">after</p>', 400);
  const at = (t) => buttons.find((c) => c.text === t);
  assert.equal(at('Fishing').y, at('Remove').y, 'four per line: 4*90+3*8 = 384');
  assert.equal(at('Remove').x, at('Fishing').x + 196);
  assert(at('Grid').y > at('Fishing').y && at('Grid').x === at('Fishing').x, 'the fifth starts the next line');
  assert(at('after').y > at('Grid').y);
  // gap shorthand: row then column
  const gapped = paint('<div style="display:flex;flex-wrap:wrap;gap:20px 4px"><span style="display:block;width:100px">a1</span><span style="display:block;width:100px">b1</span><span style="display:block;width:100px">c1</span></div>', 210);
  const g = (t) => gapped.find((c) => c.text === t);
  assert.equal(g('b1').x, g('a1').x + 104);
  assert.equal(g('c1').y - g('a1').y, 24 + 20, 'line height 24 + row gap 20');
  console.log('PASS flex-wrap');
}
