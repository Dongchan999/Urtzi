'use strict';
// node tests/css-color.cjs — colors as modern pages write them (light-dark(), rgb() with
// spaces, hsl(), #rgba, var() fallbacks, gradients) reach every host as #rrggbb or rgba(),
// unknown backgrounds paint nothing, and <details>/<summary> are blocks.
const assert = require('assert').strict;
const E = require('../engine/urtzi-engine.js');
const m = (f, s) => Array.from(s).length * 8; m.clusters = (w) => Array.from(w); m.isLetter = () => 1;
function paint(html) { const d = E.loadDocument(html, {}); E.layoutDocument(d, 600, m, { budget: 0 }); return E.paintDocument(d); }
function fillOf(style) { const r = paint('<div style="' + style + ';height:10px">x</div>').filter((c) => c.t === 'rect'); return r.length ? r[0].fill : null; }
function colorOf(style) { return paint('<p style="' + style + '">글</p>').find((c) => c.t === 'text').color; }
const cases = {
  'background-color:light-dark(rgb(205,49,58),rgb(1,2,3))': '#cd313a',
  'background-color:light-dark(#fff,rgb(28,29,31))': '#fff',
  'background:rgb(0 71 160)': '#0047a0',
  'background:rgb(0 71 160 / 50%)': 'rgba(0,71,160,0.5)',
  'background:rgba(45,47,52,.2)': 'rgba(45,47,52,0.2)',
  'background:hsl(0, 100%, 50%)': '#ff0000',
  'background:#0f08': 'rgba(0,255,0,0.533)',
  'background:var(--x, #123456)': '#123456',
  'background-image:none;background:linear-gradient(to right, #004489, #0b89c6)': '#004489',
  'background:#286da4 url(x.png) no-repeat': '#286da4',
  'background:url(x.png)': null,
  'background:var(--only)': null,
  'background-color:light-dark(transparent,transparent)': null,
  'background:red': 'red',
};
for (const [style, want] of Object.entries(cases)) assert.equal(fillOf(style), want, style);
assert.equal(colorOf('color:light-dark(#fff,#000)'), '#fff');
assert.equal(colorOf('color:rgb(255 0 0)'), '#ff0000');
assert.equal(colorOf('color:var(--nope)'), '#111111', 'an unknown text color keeps the inherited one');
// a colored table cell fills its whole frame, not only its inside
const cell = paint('<table><tr><td style="background-color:light-dark(rgb(0,71,160),#000)">지위</td><td>공식</td></tr></table>').filter((c) => c.t === 'rect');
assert.equal(cell[0].fill, '#0047a0', 'the frame of the colored cell'); assert.equal(cell[cell.length - 1].fill, '#ffffff', 'other cells stay white');
// <details> and <summary> are blocks: the summary and the content stack instead of overlapping
const dl = paint('<details><summary>[ 펼치기 · 접기 ]</summary><div>숨은 내용</div></details><p>다음</p>');
const y = (t) => dl.find((c) => c.t === 'text' && c.text.includes(t)).y;
assert(y('펼치기') < y('숨은') && y('숨은') < y('다음'), 'stacked, in order');
console.log('PASS css colors: light-dark, rgb/hsl (spaces, slash alpha), #rgba, var fallback, gradients, url and unknown paint nothing; details/summary as blocks');
