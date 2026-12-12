'use strict';
// node tests/edit.cjs — plain-text editor core (engine/urtzi-edit.js).
const assert = require('assert').strict;
const fs = require('fs'), path = require('path');
const E = require('../engine/urtzi-engine.js');
const U = require('../engine/urtzi-edit.js');

const measure = (font, t) => { let w = 0; for (const c of t) { const n = c.codePointAt(0); w += n >= 0x300 && n <= 0x36f ? 0 : n > 0x2e80 ? 16 : c === ' ' ? 4.4 : c === '\t' ? 32 : 8.8; } return w; };
measure.clusters = (t) => t.match(/(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\uD800-\uDFFF])[̀-ͯ]*/g) || [];
const make = (o) => U.create(Object.assign({ engine: E, measure, width: 240 }, o || {}));
const visible = (f) => f.commands.filter((c) => c.t === 'text').map((c) => c.text).join('');

// 1. typing, Korean IME, undo groups
{
  const ed = make();
  for (const ch of 'hello world') ed.insert(ch);
  assert.equal(ed.text, 'hello world');
  ed.undo(); assert.equal(ed.text, 'hello ', 'undo removes the last word');
  ed.undo(); assert.equal(ed.text, '');
  ed.redo(); ed.redo(); assert.equal(ed.text, 'hello world');
  ed.key('Backspace'); ed.key('Backspace'); ed.key('Backspace');
  assert.equal(ed.text, 'hello wo'); ed.undo(); assert.equal(ed.text, 'hello world', 'Backspace run is one step');

  ed.setText('가나'); ed.select(1);
  ed.compose('ㅎ'); ed.compose('하'); ed.compose('한');
  assert.equal(ed.text, '가나', 'preedit is not in the text');
  assert(ed.composing);
  let f = ed.layout();
  assert.equal(visible(f), '가한나', 'preedit is shown at the caret');
  assert(f.commands.some((c) => c.t === 'line'), 'preedit is underlined');
  assert.equal(ed.key('ArrowLeft'), false, 'IME owns keys while composing');
  ed.commit('한'); ed.compose('ㄱ'); ed.compose('글'); ed.commit('글');
  assert.equal(ed.text, '가한글나'); assert.deepEqual(ed.selection, { anchor: 3, caret: 3 });
  ed.compose('ㅁ'); ed.cancel(); assert.equal(ed.text, '가한글나'); assert.equal(visible(ed.layout()), '가한글나');
  ed.select(1, 3); ed.compose('ㄷ'); assert.equal(ed.text, '가나', 'composition replaces the selection'); ed.commit('다');
  assert.equal(ed.text, '가다나');
  ed.undo(); assert.equal(ed.text, '가나'); ed.undo(); assert.equal(ed.text, '가한글나');
}

// 2. clusters: emoji and combining marks are never split
{
  const ed = make({ text: 'aé😀b' });
  ed.select(ed.text.length); ed.key('ArrowLeft'); ed.key('Backspace');
  assert.equal(ed.text, 'aéb', 'Backspace removes the whole emoji');
  ed.key('Backspace'); assert.equal(ed.text, 'ab', 'and e + combining mark together');
  ed.setText('😀😀'); ed.select(1); assert.deepEqual(ed.selection, { anchor: 0, caret: 0 }, 'offsets snap to clusters');
  ed.select(0); ed.key('ArrowRight'); assert.equal(ed.selection.caret, 2);
  ed.insert('\r\nx\ry'); assert.equal(ed.text, '😀\nx\ny😀', 'pasted CR LF become LF');
}

// 3. navigation: words, lines, goal x, paragraphs, selection extend/collapse
{
  const ed = make({ text: 'alpha beta, gamma\nshort\nthe third line is long enough to wrap around twice' });
  ed.select(0); ed.key('ArrowRight', { ctrl: true }); assert.equal(ed.selection.caret, 6);
  ed.key('ArrowRight', { ctrl: true }); assert.equal(ed.selection.caret, 10, 'stops before punctuation');
  ed.key('ArrowRight', { ctrl: true }); assert.equal(ed.selection.caret, 12, 'then skips it and the space');
  ed.key('ArrowLeft', { ctrl: true }); assert.equal(ed.selection.caret, 6);
  ed.key('End'); assert.equal(ed.selection.caret, 17); const goal = ed.caretBox().x;
  ed.key('ArrowDown'); assert.equal(ed.selection.caret, 23, 'end of the short line');
  ed.key('ArrowDown'); const third = ed.selection.caret;
  assert(third > 24 && Math.abs(ed.caretBox().x - goal) <= 8.8, 'goal x survives the short line: ' + third);
  ed.key('Home', { ctrl: true }); ed.key('ArrowDown', { shift: true }); ed.key('ArrowDown', { shift: true });
  assert.equal(ed.selectedText().split('\n').length, 3);
  ed.key('ArrowLeft'); assert.deepEqual(ed.selection, { anchor: 0, caret: 0 }, 'Left collapses to the start');
  ed.key('a', { ctrl: true }); assert.equal(ed.selectedText(), ed.text);
  const cut = ed.cut(); assert.equal(ed.text, ''); ed.undo(); assert.equal(ed.text, cut);
}

// 4. pointer: click, double/triple click, visual round trip at every boundary, end-of-line affinity
{
  const ed = make({ text: '한국어 문장을 이어서 씁니다. 좁은 폭에서 여러 줄로 나뉩니다.\n\n둘째 문단 😀 끝', width: 180 });
  const f = ed.layout();
  for (let off = 0; off <= ed.text.length; off++) {
    ed.select(off); if (ed.selection.caret !== off) continue;
    const b = ed.caretBox();
    ed.pointer(b.x, b.y + b.h / 2);
    const back = ed.caretBox();
    assert(Math.abs(back.x - b.x) < 0.01 && back.y === b.y, 'round trip at ' + off);
  }
  const word = f.commands.find((c) => c.text === '문장을');
  ed.pointer(word.x + 3, word.y, { clicks: 2 }); assert.equal(ed.selectedText(), '문장을');
  ed.pointer(word.x + 3, word.y, { clicks: 3 }); assert.equal(ed.selectedText(), ed.text.split('\n')[0]);
  ed.pointer(word.x + 1, word.y); ed.drag(word.x + word.width, word.y); assert.equal(ed.selectedText(), '문장을');
  // clicking past the end of a wrapped line keeps the caret on that line
  const first = f.commands.filter((c) => c.t === 'text' && c.y === f.commands.find((x) => x.t === 'text').y);
  const lineEnd = first[first.length - 1];
  ed.pointer(170, lineEnd.y); const box = ed.caretBox();
  assert.equal(box.y + box.h / 2, lineEnd.y, 'caret stays on the clicked line');
  ed.key('End'); assert.equal(ed.caretBox().y + ed.caretBox().h / 2, lineEnd.y, 'End stays on the line');
}

// 5. random edits: incremental layout == fresh layout; offsets match text; invariants
{
  let seed = 11; const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const pieces = ['가', '나다', ' ', '\n', 'word', '😀', 'é', '\t', 'https://example.com/a-b/c', '긴문장을한번에붙여넣기합니다', ''];
  const ed = make({ width: 220 });
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Backspace', 'Delete', 'Enter', 'PageDown'];
  for (let step = 0; step < 2500; step++) {
    const op = rnd(12);
    if (op < 4) ed.insert(pieces[rnd(pieces.length)]);
    else if (op < 7) ed.key(keys[rnd(keys.length)], { shift: rnd(4) === 0, ctrl: rnd(5) === 0, page: 120 });
    else if (op === 7) { ed.compose('ㅎ'); ed.compose('한'); if (rnd(2)) ed.commit('한'); else ed.cancel(); }
    else if (op === 8) { if (rnd(2)) ed.undo(); else ed.redo(); }
    else if (op === 9) ed.select(rnd(ed.text.length + 1), rnd(ed.text.length + 1));
    else if (op === 10) ed.setWidth([160, 220, 300][rnd(3)]);
    else { const f = ed.layout(); const t = f.commands.find((c) => c.t === 'text'); if (t) ed.pointer(t.x + rnd(40), t.y, { extend: rnd(3) === 0 }); }
    const { anchor, caret } = ed.selection, txt = ed.text;
    for (const o of [anchor, caret]) {
      assert(o >= 0 && o <= txt.length, 'range');
      const c = txt.charCodeAt(o - 1); assert(!(c >= 0xD800 && c <= 0xDBFF), 'not inside a surrogate pair at step ' + step);
    }
    if (step % 25 === 0) {
      const a = ed.layout();
      for (const w of [160, 220, 300]) {
        const g = make({ text: txt, width: w }); g.select(anchor, caret);
        ed.setWidth(w);
        // The caret may legitimately differ by line affinity (end of a wrapped line vs start of the next).
        const x = ed.layout(), y = g.layout();
        assert.deepEqual([x.height, x.commands], [y.height, y.commands], 'incremental layout equals fresh layout at step ' + step + ' width ' + w);
        assert(x.caret.y === y.caret.y || x.caret.y + x.caret.h === y.caret.y, 'caret line at step ' + step);
      }
      for (const c of a.commands) if (c.t === 'text') assert.equal(txt.slice(c.offset, c.offset + c.text.length), c.text, 'offset');
    }
  }
}

// 6. dirty flag and setText
{
  const ed = make({ text: 'x' }); assert(!ed.dirty); ed.insert('y'); assert(ed.dirty); ed.markSaved(); assert(!ed.dirty);
  ed.undo(); assert(ed.dirty); ed.setText('new'); assert(!ed.dirty); assert(!ed.undo(), 'setText clears history');
}

// 7. speed: typing in the middle of a 2,000-paragraph note relays out one paragraph
{
  const big = Array.from({ length: 2000 }, (_, i) => i + '번째 문단은 편집기 성능을 재는 데 쓰입니다. 같은 길이의 글이 이어집니다.').join('\n');
  const ed = make({ text: big, width: 700 }); ed.layout();
  ed.select(big.indexOf('1000번째'));
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 200; i++) { ed.insert('가'); ed.layout({ top: 26000, height: 800 }); }
  const per = Number(process.hrtime.bigint() - t0) / 1e6 / 200;
  console.log('typing in a 2,000-paragraph note:', per.toFixed(2), 'ms per keystroke (layout + visible commands)');
  assert(per < 20, 'keystroke under 20 ms');
}

// 8. the module runs on the Windows Chakra syntax subset
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'engine', 'urtzi-edit.js'), 'utf8').replace(/\/\/.*$/mg, '');
  assert(!/\?\.|\?\?|\\p\{|\.\.\.[a-z]/i.test(src.replace(/'[^'\n]*'/g, "''")), 'no ?. ?? \\p{} or object spread');
}
// 9. the Windows bridge (native-edit.js), loaded in Engine.cs order with host globals
{
  const vm = require('vm');
  const ctx = { console, measureNative: (f, w) => Array.from(w).length * 9, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
    clusterNative: (w) => JSON.stringify(Array.from(w)) };
  vm.createContext(ctx);
  for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'start-page.js', 'urtzi-edit.js', 'native-document.js', 'native-edit.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'engine', f), 'utf8'), ctx, { filename: f });
  const ne = vm.runInContext('nativeEdit', ctx);
  ne.open('첫 줄\n둘째 줄', 400);
  assert.equal(ne.key('End', false, true, 400), '1'); ne.insert('과 셋째');
  assert.equal(ne.text(), '첫 줄\n둘째 줄과 셋째'); assert.equal(ne.dirty(), '1');
  ne.compose('ㄴ'); ne.compose('넷'); assert.equal(JSON.parse(ne.layout(400, 0, 300)).composing, true); ne.commit('넷');
  assert.equal(ne.text(), '첫 줄\n둘째 줄과 셋째넷'); assert.equal(ne.undo(), '1'); assert.equal(ne.text(), '첫 줄\n둘째 줄과 셋째');
  ne.markSaved(); assert.equal(ne.dirty(), '');
  const f = JSON.parse(ne.layout(400, 0, 300));
  assert(f.caret && f.commands.length >= 2 && typeof f.length === 'number');
  for (const k of Object.keys(ne)) assert.equal(typeof ne[k], 'function');
  ne.pointer(30, 30, false, 2); assert(ne.selected().length > 0, 'double click selects through the bridge');
  assert.equal(typeof ne.cut(), 'string');
  // find and replace through the bridge (src/EditFind.cs)
  ne.open('사과 하나, 사과 둘\nApple apple', 400);
  const hit = JSON.parse(ne.find('사과', false, false, false, false));
  assert.deepEqual([hit.start, hit.end, hit.index, hit.count], [0, 2, 1, 2]);
  assert.equal(ne.find('없는 말', false, false, false, false), '', 'no match is an empty string');
  ne.highlight('apple', false, false);
  let lay = JSON.parse(ne.layout(400, 0, 300)); assert.equal(lay.hits, 2); assert.equal(lay.hitIndex, 0);
  const one = JSON.parse(ne.replaceNext('사과', '배', false, false));
  assert.equal(one.replaced, true); assert.equal(ne.text(), '배 하나, 사과 둘\nApple apple'); assert.equal(one.next.start, 6);
  assert.equal(ne.replaceAll('apple', 'pear', true, false), '1'); assert.equal(ne.text(), '배 하나, 사과 둘\nApple pear');
  ne.highlight('', false, false); lay = JSON.parse(ne.layout(400, 0, 300)); assert.equal(lay.hits, -1);
  assert(typeof lay.version === 'number');
  assert.equal(ne.undo(), '1'); assert.equal(ne.text(), '배 하나, 사과 둘\nApple apple', 'replace all is one undo step');
}

// 10. find and replace: case, whole words, clusters, wrap, undo, highlight, selection kept
{
  const ed = make({ text: 'Apple apple pineapple\nAPPLE e\u0301 e', width: 400 });
  assert.equal(ed.findAll('apple').length, 4, 'case folded by default');
  assert.deepEqual(ed.findAll('apple', { matchCase: true }).map((h) => h.start), [6, 16]);
  assert.deepEqual(ed.findAll('apple', { wholeWord: true }).map((h) => h.start), [0, 6, 22], 'pineapple is not a whole word');
  assert.deepEqual(ed.findAll('e').map((h) => h.start).filter((i) => i >= 28), [31], 'e never matches half of e + combining mark');
  ed.select(0);
  assert.equal(ed.find('apple').start, 0); assert.equal(ed.find('apple').start, 6);
  assert.equal(ed.find('apple', { backward: true }).start, 0);
  const wrap = ed.find('apple', { backward: true }); assert.equal(wrap.start, 22); assert.equal(wrap.wrapped, true);
  assert.equal(ed.find('apple').wrapped, true, 'forward from the last match wraps to the first');
  ed.select(6, 11); assert.equal(ed.find('apple', { incremental: true }).start, 6, 'typing more of the query keeps the place');
  assert.equal(ed.find('없음'), null); assert.equal(ed.find(''), null);
  // replaceNext: the selected match only, then the next one is selected
  ed.select(0);
  let r = ed.replaceNext('apple', 'pear'); assert.equal(r.replaced, false, 'first press only finds'); assert.equal(r.next.start, 0);
  r = ed.replaceNext('apple', 'pear'); assert.equal(r.replaced, true); assert(ed.text.startsWith('pear apple'));
  assert.equal(ed.selectedText().toLowerCase(), 'apple');
  ed.undo(); assert(ed.text.startsWith('Apple apple'), 'one replace, one undo step');
  // a replacement that holds the query does not loop
  ed.setText('aa'); ed.select(0, 1);
  r = ed.replaceNext('a', 'aa'); assert.equal(ed.text, 'aaa'); assert.equal(r.next.start, 2);
  // replaceAll: one undo step, overlapping matches, selection follows, CR LF in the replacement
  ed.setText('aaa xaaa'); assert.equal(ed.replaceAll('aa', 'b'), 2); assert.equal(ed.text, 'ba xba');
  ed.undo(); assert.equal(ed.text, 'aaa xaaa'); ed.redo(); assert.equal(ed.text, 'ba xba');
  ed.setText('one two one three'); ed.select(8, 11);
  assert.equal(ed.replaceAll('one', '1\r\n'), 2); assert.equal(ed.text, '1\n two 1\n three');
  assert.equal(ed.selectedText(), '1\n', 'a selection inside a match ends at its replacement');
  ed.setText('가 나 가 다'); ed.select(2, 3); ed.replaceAll('가', '가나다'); assert.equal(ed.selectedText(), '나', 'text after a replacement keeps its selection');
  assert.equal(ed.replaceAll('없음', 'x'), 0); assert(ed.dirty === false || ed.dirty === true);
  // highlight: rectangles behind the matches, hit count and which one is selected
  ed.setText('찾을 말 찾을 말\n찾을'); ed.highlight('찾을'); ed.select(5, 7);
  const f = ed.layout(), rects = f.commands.filter((c) => c.t === 'rect' && c.fill === '#f6e3a1');
  assert.equal(f.hits, 3); assert.equal(f.hitIndex, 2); assert.equal(rects.length, 3);
  ed.highlight(null); assert.equal(ed.layout().hits, undefined);
  // random replace-all runs keep text and undo consistent
  let seed = 5; const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const alphabet = ['가', 'a', 'A', ' ', '\n', 'é', '😀', 'b'];
  for (let k = 0; k < 300; k++) {
    let t = ''; for (let i = rnd(30); i > 0; i--) t += alphabet[rnd(alphabet.length)];
    const q = alphabet[rnd(alphabet.length)] + (rnd(2) ? alphabet[rnd(alphabet.length)] : ''), w = alphabet[rnd(alphabet.length)].repeat(rnd(3));
    ed.setText(t);
    const n = ed.replaceAll(q.trim() || 'a', w, { matchCase: !!rnd(2) });
    if (n) { const after = ed.text; ed.undo(); assert.equal(ed.text, t, 'undo restores'); ed.redo(); assert.equal(ed.text, after); }
    else assert.equal(ed.text, t);
  }
}

// 11. edits keep character addresses: with the text from before the edit (Urtzi.exe keeps it,
// src/EditVersions.cs), an address made before the edit follows the text through it.
{
  const A = require('../engine/text-address.js');
  const before = '머리말 사과는 빨갛다. 본문에서 사과를 말한다. 끝.';
  const at = before.indexOf('본문에서'), address = A.make('a'.repeat(64), before, at, at + 4);
  const ed = make({ text: before });
  ed.replaceAll('사과', '배');
  let r = A.resolve(ed.text, 'b'.repeat(64), address, { oldPlain: before });
  assert.equal(r.status, 'relocated'); assert.equal(r.text, '본문에서', 'text moved by a replacement before it');
  ed.setText(before); ed.replaceAll('본문에서', '본문 안에서');
  r = A.resolve(ed.text, 'b'.repeat(64), address, { oldPlain: before });
  assert.equal(r.status, 'approximate'); assert.equal(r.text, '본문 안에서', 'the cited text itself was replaced');
  assert.equal(A.resolve(ed.text, 'b'.repeat(64), address, {}).status, 'changed', 'without the old text the address is lost');
}
console.log('PASS edit: typing, IME, undo groups, clusters, navigation, pointer round trip, random edits = fresh layout, dirty, speed, Windows bridge, find and replace, addresses through edits');
