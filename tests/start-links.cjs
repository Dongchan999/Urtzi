'use strict';
// node tests/start-links.cjs — links in the engine, the start screen page, and the
// native-document bridge (openStart, linkAt) as Urtzi.exe calls it.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const E = require('../engine/urtzi-engine.js');
const S = require('../engine/start-page.js');
const measure = (font, s) => Array.from(s).length * 8;

// 1. Engine: inline and block links, topmost hit, no link elsewhere
{
  const d = E.loadDocument('<p>앞 <a href="next.html">다음 글</a> 뒤</p>' +
    '<a href="urtzi:open?x=1" style="display:block;padding:8px;background:#eee">카드 <b>굵게</b></a><p>링크 아님</p>', { selectable: true });
  E.layoutDocument(d, 300, measure);
  const c = E.paintDocument(d, { selectable: true });
  const word = c.find((x) => x.text === '다음');
  assert.equal(word.href, 'next.html');
  assert.equal(E.linkAt(c, word.x + 1, word.y), 'next.html');
  const card = c.find((x) => x.t === 'link');
  assert.equal(E.linkAt(c, card.x + card.w - 1, card.y + card.h - 1), 'urtzi:open?x=1', 'whole block is clickable');
  const plain = c.find((x) => x.text === '아님');
  assert.equal(E.linkAt(c, plain.x + 1, plain.y), null);
  assert.equal(c.find((x) => x.text === '앞').href, undefined, 'text before the link has no href');
  // without selectable, link text still carries its box
  const d2 = E.loadDocument('<a href="a.html">a</a>'); E.layoutDocument(d2, 100, measure);
  const t = E.paintDocument(d2).find((x) => x.text === 'a');
  assert(t.href === 'a.html' && t.width > 0 && t.lineHeight > 0);
}

// 2. Start page: escaping, links round-trip, dates, empty state, determinism
const now = '2026-11-28T03:40';
const weird = 'C:\\notes\\메모 <script>&"x\'.txt';
const data = { version: '0.4.3', now, recent: [
  { path: 'C:\\Users\\u\\Desktop\\보고서\\a.pdf', name: 'a.pdf', kind: 'pdf', opened: '2026-11-28T02:10', page: 4, pages: 9 },
  { path: 'C:\\Users\\u\\Documents\\b c.docx', name: 'b c.docx', kind: 'docx', opened: '2026-11-27T15:40', progress: 0.37 },
  { path: weird, name: '메모 <script>&"x\'.txt', kind: 'txt', opened: '2026-11-20T09:00', progress: 1 },
  { path: 'C:\\old\\gone.html', name: 'gone.html', kind: 'html', opened: '2025-12-31T23:00', missing: true },
] };
const html = S.html(data);
assert.equal(html, S.html(JSON.parse(JSON.stringify(data))), 'same data, same page');
assert(!html.includes('<script>'), 'file names are escaped');
const doc = E.loadDocument(html, { selectable: true });
assert(doc.plainText.includes('메모 <script>&"x\'.txt'), 'escaped name reads back as the original');
assert(doc.plainText.includes('오늘 02:10') && doc.plainText.includes('5 / 9쪽'));
assert(doc.plainText.includes('어제 15:40') && doc.plainText.includes('37% 읽음'));
assert(doc.plainText.includes('11월 20일') && doc.plainText.includes('끝까지 읽음'));
assert(doc.plainText.includes('파일을 찾을 수 없습니다')); assert.equal(S.when('2025-12-31T23:00', now), '2025. 12. 31.');
assert.equal(S.when('2026-01-01T00:10', '2025-12-31T23:00'), '2026. 1. 1.', 'future or other year falls back to a date');
assert.equal(S.when('2025-12-31T23:59', '2026-01-01T08:00'), '어제 23:59', 'yesterday across a year boundary');
assert.equal(S.shortFolder('C:\\a\\b\\c\\d.pdf'), '…\\b\\c');
assert.equal(S.shortFolder('/home/u/d.txt'), 'home\\u');
const empty = S.html({ version: 'x', now, recent: [] });
assert(E.loadDocument(empty, { selectable: true }).plainText.includes('아직 연 문서가 없습니다'));
assert(!empty.includes('urtzi:clear-recent'));
assert.equal((S.html({ recent: Array.from({ length: 40 }, (_, i) => ({ path: 'C:\\f' + i + '.txt', name: 'f' + i + '.txt' })) }).match(/urtzi:open\?/g) || []).length, 24, 'at most 24 recent cards');

// every card is a link whose path decodes back exactly; widths 1100/700/380 do not overflow
for (const width of [1100, 700, 380]) {
  const d = E.loadDocument(html, { selectable: true });
  E.layoutDocument(d, width, measure, { budget: 0, readingWidth: 760 });
  for (let i = 0; i < 400 && !E.solveStep(d, { budget: 200 }).converged; i++);
  const c = E.paintDocument(d, { selectable: true });
  const hrefs = new Set(c.filter((x) => x.t === 'link').map((x) => x.href));
  for (const r of data.recent) {
    const target = r.missing ? 'urtzi:forget?path=' : 'urtzi:open?path=';
    assert(hrefs.has(target + encodeURIComponent(r.path)), 'card for ' + r.name + ' at ' + width);
  }
  for (const e of S.examples) assert(hrefs.has('urtzi:example?file=' + encodeURIComponent(e.file)));
  assert(hrefs.has('urtzi:open-dialog'));
  for (const x of c) if (x.t === 'link' || x.t === 'rect') assert(x.x >= -0.5 && x.x + x.w <= width + 0.5, 'inside width ' + width);
  // centre of each card resolves to that card
  for (const l of c.filter((x) => x.t === 'link')) assert.equal(E.linkAt(c, l.x + l.w / 2, l.y + l.h / 2), l.href);
  const fromHref = decodeURIComponent([...hrefs].find((h) => h.includes('%3Cscript')).split('path=')[1]);
  assert.equal(fromHref, weird);
}

// 3. native-document bridge, run the way Engine.cs runs it (globals + script order)
{
  const ctx = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
    clusterNative: (w) => JSON.stringify(Array.from(w)) };
  vm.createContext(ctx);
  for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'start-page.js', 'native-document.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8'), ctx, { filename: f });
  const nd = vm.runInContext('nativeDocument', ctx);
  const plain = nd.openStart(JSON.stringify(data));
  assert(plain.includes('문서 열기'));
  const frame = JSON.parse(nd.layout(900));
  const open = frame.commands.find((c) => c.t === 'link' && c.href === 'urtzi:open-dialog');
  assert.equal(nd.linkAt(open.x + 5, open.y + 5), 'urtzi:open-dialog');
  assert.equal(nd.linkAt(-5, -5), '');
  // links inside a horizontally scrolled table only count where the table is visible
  nd.open('<body style="margin:0"><table><tr><td>아주아주아주긴칸입니다</td><td><a href="far.html">멀리있는링크</a></td></tr></table></body>');
  const t = JSON.parse(nd.layout(120));
  const far = t.commands.find((c) => c.href === 'far.html');
  assert(far && far.x + far.width > far.clipX + far.clipW, 'link runs past the table edge');
  assert.equal(nd.linkAt(far.x + 1, far.y), 'far.html', 'visible part is clickable');
  assert.equal(nd.linkAt(far.clipX + far.clipW + 2, far.y), '', 'part hidden by the table edge is not');
  nd.scrollTable(Number(JSON.parse(nd.layout(120)).commands.find((c) => c.t === 'tableBar').table), 10000);
  const shifted = JSON.parse(nd.viewport(0, 400)).commands.find((c) => c.href === 'far.html');
  assert(shifted && shifted.x < far.x, 'link moved left after scrolling the table');
  assert.equal(nd.linkAt(shifted.x + 1, shifted.y), 'far.html');
}
console.log('PASS links (inline, block, topmost, table clip), start page (escape, dates, empty, 24 max, widths, decode), native openStart/linkAt');

// With the recent list in the window's left pane, the page keeps only documents read part-way
// (at most three) and stays one screen long however many files have been opened.
{
  const many = Array.from({ length: 40 }, (_, i) => ({ path: 'C:\\d\\f' + i + '.html', name: 'f' + i + '.html', kind: 'html', opened: '2026-12-01T07:' + String(10 + i).padStart(2, '0'),
    progress: i % 4 === 0 ? 0.5 : i % 4 === 1 ? 1 : 0 }));
  const side = S.html({ version: 'x', now: '2026-12-01T08:00', recent: many, sideList: true });
  assert.equal((side.match(/urtzi:open\?/g) || []).length, 9, 'up to nine to continue');
  assert(side.includes('이어 읽기') && side.includes('왼쪽 목록'));
  assert(!side.includes('urtzi:example'), 'examples live in the top bar when the list is beside the page');
  const fresh = S.html({ version: 'x', now: '2026-12-01T08:00', recent: [], sideList: true });
  assert(fresh.includes('예제</b> 버튼') && fresh.includes('왼쪽 목록'));
  assert.equal(S.partWay({ pages: 10, page: 0 }), false);
  assert.equal(S.partWay({ pages: 10, page: 4 }), true);
  assert.equal(S.partWay({ progress: 0.99 }), false);
  console.log('PASS start page with the recent list beside it');
}

// The mascot: drawn only from a PNG data: URL the host passes.
{
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  assert(S.html({ version: 'x', mascot: png }).includes('<img src="' + png + '"'));
  assert(!S.html({ version: 'x', mascot: 'javascript:alert(1)' }).includes('<img'));
  assert(!S.html({ version: 'x', mascot: 'data:image/png;base64,AA" onerror="x' }).includes('<img'));
  console.log('PASS start page mascot');
}
