// Document map (experimental): a document's sections as boxes and the ties between them as
// lines, left to right like a node graph. Pure: same text, same map.
//
//   UrtziMap.build(plain, headings, { summary?, measure? }) -> { schema:'urtzi.map/1', width, height, nodes, edges }
//
// Columns are the top chapters (when the document has a single title heading, the level
// below it); a chapter's sub-sections are stacked under it. Lines:
//   next     chapter to the next chapter (the document's order)
//   related  two sections in different chapters that share words (kin terms), with the words
//   same     the same figure (amount, percentage, count, date) in two sections, with both places
// Every node and line carries source ranges, so the host can show the text it stands for.
// summary: an AI summary (side-panes.js readSummary) whose first line replaces the local one.
(function (root) {
  'use strict';
  var W = 230, GAP_X = 80, GAP_Y = 16, PAD = 10, TITLE = 14, BODY = 12.5, LINE = 1.45;
  var MAX_COLUMNS = 14, MAX_ROWS = 7, MAX_RELATED = 2, MAX_SAME = 2;
  // Sections that are a page's furniture rather than its content: left off the map.
  var FURNITURE = /^(목차|차례|같이 보기|관련 항목|각주|주석|참고 문헌|참고 자료|외부 링크|출처|내용|contents|see also|references|notes|footnotes|bibliography|further reading|external links|navigation menu)$/i;
  // A figure worth a line when it appears twice: a full date, or a figure with at least five
  // characters that is not a bare year ("1960년") or month.
  function distinctive(f) {
    var t = String(f.text).replace(/\s+/g, '');
    if (f.kind === 'date') return /\d{4}년\d{1,2}월\d{1,2}일|\d{4}[-.\/]\d{1,2}[-.\/]\d{1,2}/.test(t);
    return t.length >= 5 && !/^\d{1,4}(년|월|일)$/.test(t);
  }

  function estimate(text, size) {
    var w = 0;
    for (var i = 0; i < text.length; i++) w += /[ᄀ-ᇿ㄰-㆏가-힯぀-ヿ一-鿿]/.test(text[i]) ? size : size * 0.56;
    return w;
  }
  // Lines of text in a box of the given width (greedy, by spaces; long words are cut).
  function wrap(text, size, width, measure, maxLines) {
    var words = String(text || '').replace(/\s+/g, ' ').trim().split(' '), lines = [], line = '';
    words.forEach(function (word) {
      var next = line ? line + ' ' + word : word;
      if (measure(next, size) <= width || !line) line = next; else { lines.push(line); line = word; }
    });
    if (line) lines.push(line);
    if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] = lines[maxLines - 1].replace(/.?$/, '…'); }
    return lines;
  }

  function build(plain, headings, opts) {
    opts = opts || {};
    plain = String(plain || '');
    var measure = opts.measure || estimate;
    var Side = root.UrtziSide, Kin = root.UrtziKin;
    headings = (headings || []).slice().sort(function (a, b) { return a.start - b.start; });
    // Furniture headings and everything under them (until a heading of the same or a higher level) go.
    var cut = [];
    headings.forEach(function (h, i) {
      if (!FURNITURE.test(String(h.text).replace(/\s*\[편집\]\s*$/, '').trim())) return;
      var end = plain.length;
      for (var j = i + 1; j < headings.length; j++) if (headings[j].level <= h.level) { end = headings[j].start; break; }
      cut.push([h.start, end]);
    });
    var inCut = function (o) { return cut.some(function (c) { return o >= c[0] && o < c[1]; }); };
    headings = headings.filter(function (h) { return !inCut(h.start); });
    var sections = Side.localSections(plain, Side.sections(plain, headings, 0)).filter(function (s) { return !inCut(s.start); });
    var ai = {};
    ((opts.summary && opts.summary.sections) || []).forEach(function (s) { ai[s.index] = s; });

    // The top level: the smallest heading level, or the one below when only one heading has it.
    var levels = headings.map(function (h) { return h.level; }).sort();
    var top = levels.length ? levels[0] : 0;
    if (levels.length && levels.filter(function (l) { return l === top; }).length === 1 && levels.some(function (l) { return l > top; }))
      top = levels.filter(function (l) { return l > top; })[0];

    // Columns: a chapter heading and the sections up to the next one.
    var columns = [], current = null;
    headings.forEach(function (h) {
      if (h.level <= top) { current = { title: h.text, start: h.start, items: [] }; columns.push(current); }
    });
    var columnOf = function (offset) {
      var c = null;
      for (var i = 0; i < columns.length; i++) if (columns[i].start <= offset) c = columns[i]; else break;
      return c;
    };
    // Text before the first chapter: the lead, unless a title heading comes first (then what is
    // before it is the site's menus).
    var titled = headings.length && headings[0].level < top, lead = null;
    sections.forEach(function (s) {
      var c = columnOf(s.start);
      if (!c) { if (titled) return; if (!lead) { lead = { title: '개요', start: 0, items: [] }; } c = lead; }
      c.items.push(s);
    });
    if (lead) columns.unshift(lead);
    if (!columns.length && sections.length) columns.push({ title: '문서', start: 0, items: sections });
    columns = columns.filter(function (c) { return c.items.length || c.title; }).slice(0, MAX_COLUMNS);

    var nodes = [], edges = [], height = 0;
    function textOf(s) {
      var made = ai[s.index], line = made && made.lines && made.lines[0] ? made.lines[0].text : (s.lines[0] ? s.lines[0].text : '');
      return { text: line, by: made ? 'ai' : 'local' };
    }
    function node(s, col, head, title, y) {
      var t = s ? textOf(s) : { text: '', by: 'local' };
      var titleLines = wrap(title || '이 부분', TITLE, W - 2 * PAD, measure, 2);
      var bodyLines = t.text ? wrap(t.text, BODY, W - 2 * PAD, measure, head ? 4 : 3) : [];
      var h = Math.ceil(PAD * 2 + titleLines.length * TITLE * LINE + bodyLines.length * BODY * LINE + (bodyLines.length ? 4 : 0));
      var n = { id: 'n' + nodes.length, col: col, head: head, title: titleLines, text: bodyLines, by: t.by,
        x: PAD + col * (W + GAP_X), y: y, w: W, h: h,
        start: s ? s.start : 0, end: s ? s.end : 0, section: s ? s.index : -1 };
      nodes.push(n);
      return n;
    }
    var heads = [];
    columns.forEach(function (c, col) {
      var y = PAD;
      var own = c.items.length && c.items[0].start === c.start ? c.items[0] : null;
      var head = node(own, col, true, c.title, y);
      if (!own) { head.start = c.start; head.end = c.items.length ? c.items[0].start : c.start; }
      y += head.h + GAP_Y;
      var rest = c.items.filter(function (s) { return s !== own; });
      rest.slice(0, MAX_ROWS).forEach(function (s) { var n = node(s, col, false, s.title, y); y += n.h + GAP_Y; });
      if (rest.length > MAX_ROWS) {
        var more = node(null, col, false, '외 ' + (rest.length - MAX_ROWS) + '개 장', y);
        more.start = rest[MAX_ROWS].start; more.end = rest[rest.length - 1].end; y += more.h + GAP_Y;
      }
      heads.push(head);
      height = Math.max(height, y);
    });
    for (var i = 1; i < heads.length; i++) edges.push({ from: heads[i - 1].id, to: heads[i].id, kind: 'next', label: '' });

    // related: shared words between sections of different chapters (best ones per node).
    var bySection = {}, termsOf = {};
    nodes.forEach(function (n) {
      if (n.section < 0) return;
      bySection[n.section] = n;
      var s = sections.filter(function (x) { return x.index === n.section; })[0];
      termsOf[n.id] = (Kin ? Kin.terms(plain.slice(s.bodyStart || s.start, s.end)) : []).filter(function (w) { return !/^[0-9.,]+$/.test(w); });
    });
    // Words in nearly every section ("대한민국" in an article about it) tie everything to
    // everything: only words found in at most a third of the sections count. Score: shared
    // words over the geometric mean of the two sets (cosine), so long sections are not penalized.
    var df = {}, counted = Object.keys(termsOf);
    counted.forEach(function (id) { termsOf[id].forEach(function (w) { df[w] = (df[w] || 0) + 1; }); });
    var common = Math.max(2, Math.floor(counted.length / 3));
    counted.forEach(function (id) { termsOf[id] = termsOf[id].filter(function (w) { return df[w] <= common; }); });
    var pairs = [];
    nodes.forEach(function (a, ia) {
      nodes.forEach(function (b, ib) {
        if (ib <= ia || a.col === b.col || !termsOf[a.id] || !termsOf[b.id]) return;
        var A = termsOf[a.id], B = termsOf[b.id], shared = A.filter(function (w) { return B.indexOf(w) >= 0; });
        var score = A.length && B.length ? shared.length / Math.sqrt(A.length * B.length) : 0;
        if (shared.length >= 3 && score >= 0.1) pairs.push({ a: a, b: b, score: score, shared: shared });
      });
    });
    pairs.sort(function (x, y) { return y.score - x.score || (x.a.id < y.a.id ? -1 : 1); });
    var count = {};
    pairs.forEach(function (p) {
      if ((count[p.a.id] || 0) >= MAX_RELATED || (count[p.b.id] || 0) >= MAX_RELATED) return;
      count[p.a.id] = (count[p.a.id] || 0) + 1; count[p.b.id] = (count[p.b.id] || 0) + 1;
      edges.push({ from: p.a.id, to: p.b.id, kind: 'related', label: p.shared.slice(0, 3).join(' · '), score: Math.round(p.score * 100) / 100 });
    });

    // same: an identical figure in two sections (the first place each is written).
    var seen = {}, sameCount = {};
    sections.forEach(function (s) {
      (s.facts || []).forEach(function (f) {
        var key = String(f.text).replace(/\s+/g, '');
        if (!distinctive(f) || !bySection[s.index]) return;
        if (!seen[key]) { seen[key] = { section: s.index, start: f.start, end: f.end, text: f.text }; return; }
        var first = seen[key], na = bySection[first.section].id, nb = bySection[s.index].id;
        if (first.section === s.index || first.linked || (sameCount[na] || 0) >= MAX_SAME || (sameCount[nb] || 0) >= MAX_SAME) return;
        first.linked = true; sameCount[na] = (sameCount[na] || 0) + 1; sameCount[nb] = (sameCount[nb] || 0) + 1;
        edges.push({ from: bySection[first.section].id, to: bySection[s.index].id, kind: 'same', label: '= ' + f.text,
          a: { start: first.start, end: first.end }, b: { start: f.start, end: f.end } });
      });
    });

    return { schema: 'urtzi.map/1', width: PAD * 2 + columns.length * (W + GAP_X) - GAP_X, height: height + PAD, nodes: nodes, edges: edges,
      columns: columns.length, by: opts.summary ? 'ai' : 'local' };
  }

  var api = { build: build, wrap: wrap };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziMap = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
