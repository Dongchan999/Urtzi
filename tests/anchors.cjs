'use strict';
// node tests/anchors.cjs — in-document links (href="#id"): the engine finds the reading-order
// offset an id names (anchorOffset), and the native-document bridge turns a link into the y
// Urtzi.exe scrolls to (anchor).
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const E = require('../engine/urtzi-engine.js');
const measure = (font, s) => Array.from(s).length * 8;

const html = `<h1 id="top-title">문서 제목</h1>
<p>본문 <sup id="cite_ref-1" class="reference"><a href="#cite_note-1">[1]</a></sup> 뒤 글</p>
<p>앞 글 <span id="mid"></span>빈 표식 뒤 글</p>
<a name="old"></a>
<h2><a id="user-content-install" class="anchor" href="#install"></a>설치</h2>
<div class="mw-heading"><h2 id="역사">역사</h2></div>
<table><tr><td>칸 하나</td><td id="cell">칸 둘</td></tr></table>
<ol class="references"><li id="cite_note-1"><span class="mw-cite-backlink"><a href="#cite_ref-1">^</a></span> 각주 내용</li></ol>
<p id="hidden" style="display:none">안 보이는 글</p><p>마지막 문단</p>
<div id="empty-end"></div>`;

// 1. Engine: offsets point at the text the id names
{
  const d = E.loadDocument(html, { selectable: true });
  const plain = d.plainText;
  const at = (id) => E.anchorOffset(d, id);
  const from = (id) => plain.slice(at(id));
  assert.ok(from('top-title').startsWith('문서 제목'));
  assert.ok(from('#top-title').startsWith('문서 제목'), 'leading # is ignored');
  // A footnote reference: the id is on <sup>, the text is in the <a> inside it.
  assert.ok(from('cite_ref-1').startsWith('[1]'));
  // The footnote itself: a list item whose first text is the back link.
  assert.ok(from('cite_note-1').startsWith('^'));
  // An empty element in the middle of a paragraph: the text right after it, not the paragraph start.
  assert.ok(from('mid').startsWith('빈 표식 뒤 글'), JSON.stringify(from('mid').slice(0, 10)));
  // Old-style <a name> before a heading, and GitHub's user-content- ids.
  assert.ok(from('old').startsWith('설치'));
  assert.ok(from('install').startsWith('설치'));
  // Korean ids, as written and percent-encoded (Korean Wikipedia's table of contents).
  assert.ok(from('역사').startsWith('역사'));
  assert.ok(from(encodeURIComponent('역사')).startsWith('역사'));
  assert.ok(from('#' + encodeURIComponent('역사')).startsWith('역사'));
  // A table cell.
  assert.ok(from('cell').startsWith('칸 둘'));
  // A hidden element: the next text that is drawn.
  assert.ok(from('hidden').startsWith('마지막 문단'));
  // An empty element at the very end: the end of the text.
  assert.equal(at('empty-end'), plain.length);
  // The top of the document, and ids that are not there.
  assert.equal(at(''), 0);
  assert.equal(at('#'), 0);
  assert.equal(at('top'), 0);
  assert.equal(at('없는-위치'), -1);
  assert.equal(at('%E0%A4%A'), -1, 'a broken percent escape is not an error');
  // Without a reading order there are no offsets.
  assert.equal(E.anchorOffset(E.loadDocument(html), 'cell'), -1);
  assert.equal(E.anchorOffset(null, 'cell'), -1);
}

// 2. An element that has the id wins over a later <a name> with the same word; the first id wins.
{
  const d = E.loadDocument('<p>하나</p><a name="x"></a><p>둘</p><p id="x">셋</p><p id="x">넷</p>', { selectable: true });
  assert.ok(d.plainText.slice(E.anchorOffset(d, 'x')).startsWith('셋'));
}

// 3. Layout does not change the offsets (they are reading order, not geometry).
{
  const d = E.loadDocument(html, { selectable: true });
  const before = ['cite_ref-1', 'mid', 'cell', 'cite_note-1'].map((id) => E.anchorOffset(d, id));
  E.layoutDocument(d, 320, measure);
  E.paintDocument(d, { selectable: true });
  assert.deepEqual(['cite_ref-1', 'mid', 'cell', 'cite_note-1'].map((id) => E.anchorOffset(d, id)), before);
}

// 4. native-document bridge, as Urtzi.exe calls it: anchor(href) gives the y to scroll to.
{
  const ctx = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
    clusterNative: (w) => JSON.stringify(Array.from(w)) };
  vm.createContext(ctx);
  for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'native-document.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8'), ctx, { filename: f });
  const nd = vm.runInContext('nativeDocument', ctx);
  const filler = Array.from({ length: 80 }, (_, i) => `<p>채움 문단 ${i + 1}</p>`).join('');
  nd.open(`<h1>목차</h1><p><a href="#끝">끝으로</a></p>${filler}<h2 id="끝">끝 부분</h2><p>도착</p>`);
  const frame = JSON.parse(nd.layout(600));
  const heading = frame.commands.find((c) => c.text === '끝' && c.offset != null && c.y > 100);
  assert.ok(heading, 'heading drawn');
  assert.equal(nd.anchor('#끝'), heading.y);
  assert.equal(nd.anchor('#' + encodeURIComponent('끝')), heading.y);
  assert.ok(nd.anchor('#') < 100, 'top');
  assert.equal(nd.anchor('#없음'), -1);
  assert.equal(nd.anchor('next.html#끝'), -2, 'another file: the host decides');
  assert.equal(nd.anchor('https://example.com/a#끝'), -2);
  assert.equal(nd.anchor('urtzi:open'), -2);

  // A page sent from Chrome keeps its address; a full link to that address with #id stays in the page.
  const url = 'https://ko.wikipedia.org/wiki/%EA%B3%A0%EC%96%91%EC%9D%B4';
  nd.open(`<head><base href="${url}"><meta name="urtzi-source" content="${url}"></head><body>` +
    `<p><a href="${url}#각주">각주로</a></p>${filler}<ol><li id="각주">각주 내용</li></ol></body>`);
  const page = JSON.parse(nd.layout(600));
  const note = page.commands.find((c) => c.text && c.text.startsWith('각주') && c.y > 100);
  assert.ok(note, 'footnote drawn');
  assert.equal(nd.anchor(url + '#각주'), note.y);
  assert.equal(nd.anchor('#각주'), note.y);
  assert.equal(nd.anchor(decodeURI(url) + '#' + encodeURIComponent('각주')), note.y, 'address written without percent-encoding');
  assert.equal(nd.anchor('https://ko.wikipedia.org/wiki/다른_문서#각주'), -2);
}

console.log('in-document links: offsets, encoded ids, empty anchors, bridge y');
