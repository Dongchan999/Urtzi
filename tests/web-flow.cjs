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
