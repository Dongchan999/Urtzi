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
  var W = 230, GAP_X = 120, GAP_Y = 16, PAD = 10, TITLE = 14, BODY = 12.5, LINE = 1.45;
  var MAX_COLUMNS = 14, MAX_ROWS = 7, MAX_RELATED = 2, MAX_SAME = 2;
  // Sections that are a page's furniture rather than its content: left off the map.
  var FURNITURE = /^(목차|차례|같이 보기|관련 항목|각주|주석|참고 문헌|참고 자료|외부 링크|출처|내용|contents|see also|references|notes|footnotes|bibliography|further reading|external links|navigation menu)$/i;
  // A figure worth a line when it appears twice: a full date (with its year: "7월 17일" of two
  // different years is not the same day), or a figure with at least five characters that is not
  // part of a date ("1960년", "3월 1일").
  var FULL_DATE = /\d{4}년\d{1,2}월\d{1,2}일|\d{4}[-.\/]\d{1,2}[-.\/]\d{1,2}/;
  function distinctive(f) {
    var t = String(f.text).replace(/\s+/g, '');
    if (FULL_DATE.test(t)) return true;
    if (f.kind === 'date' || /\d(년|월|일)/.test(t)) return false;
    return t.length >= 5;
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

    var reach = route(nodes, edges, columns.length, measure);
    return { schema: 'urtzi.map/1', width: Math.max(PAD * 2 + columns.length * (W + GAP_X) - GAP_X, reach.right + PAD), height: Math.max(height, reach.bottom) + PAD, nodes: nodes, edges: edges,
      columns: columns.length, by: opts.summary ? 'ai' : 'local' };
  }

  // Lines go around the boxes, never under them: out of a box's right side into the gutter (the
  // space between two columns), up or down the gutter, across each column in between through a
  // gap between its boxes, and into the other box's left side. Each line has its own lane in a
  // gutter and its own place on a box's side. A line's label sits in its first gutter, where no
  // box is, and is left off (kept for the tooltip) when that gutter has no free place for it.
  var TAG = 11, TAG_H = 16;
  function route(nodes, edges, columnCount, measure) {
    var byId = {}, inColumn = [];
    nodes.forEach(function (n) { byId[n.id] = n; (inColumn[n.col] = inColumn[n.col] || []).push(n); });
    inColumn.forEach(function (list) { if (list) list.sort(function (a, b) { return a.y - b.y; }); });
    var colX = function (c) { return PAD + c * (W + GAP_X); };
    var bottom = 0, right = 0;
    // places on a box's sides: the order lines keep the head's middle-top, others share the rest
    var ports = {};
    edges.forEach(function (e) {
      if (e.kind === 'next') return;
      var a = byId[e.from], b = byId[e.to];
      if (a.x > b.x) { var t = e.from; e.from = e.to; e.to = t; }
      // two sections of one chapter (the same figure): out of the right side and back into it
      [[e.from, 'r'], [e.to, a.col === b.col ? 'r' : 'l']].forEach(function (k) { var key = k[0] + k[1]; ports[key] = (ports[key] || 0) + 1; });
    });
    var used = {};
    var port = function (n, side) {
      var key = n.id + side, k = used[key] = (used[key] || 0) + 1, m = ports[key];
      var from = n.head ? n.y + 30 : n.y + 8, to = n.y + n.h - 8;
      if (to <= from) return Math.round((n.y + n.h / 2));
      return Math.round(from + (to - from) * k / (m + 1));
    };
    // the gaps a line can cross a column through: between two boxes, or below the last one
    var gaps = function (c) {
      var list = inColumn[c] || [], out = [];
      for (var i = 0; i + 1 < list.length; i++) out.push((list[i].y + list[i].h + list[i + 1].y) / 2);
      var last = list[list.length - 1];
      out.push(last ? last.y + last.h + GAP_Y : PAD);
      return out;
    };
    var lanes = {}, crossings = {}, tags = {};
    var SHIFT = [0, -4, 4, -6, 6];
    var lane = function (g) { var k = lanes[g] = (lanes[g] || 0) + 1; return colX(g) + W + 12 + ((k - 1) % 8) * 9; };
    edges.forEach(function (e) {
      var a = byId[e.from], b = byId[e.to];
      if (e.kind === 'next') {
        var y = a.y + Math.min(a.h, 44) / 2;
        e.points = [[a.x + a.w, y], [b.x, y]];
        return;
      }
      var y0 = port(a, 'r'), y1 = port(b, a.col === b.col ? 'r' : 'l');
      var pts = [[a.x + a.w, y0]], y = y0, first = null;
      if (a.col === b.col) {
        var xs = lane(a.col);
        pts.push([xs, y0]); pts.push([xs, y1]); pts.push([b.x + b.w, y1]);
        first = { x: xs, g: a.col, y0: y0, y1: y1 };
        right = Math.max(right, xs + 6);
      }
      for (var c = a.col; c < b.col; c++) {
        var x = lane(c);
        var want = c + 1 === b.col ? y1 : null;
        if (want === null) {
          // the gap in the next column closest to where the line is and where it is going
          var best = null, cost = Infinity, options = gaps(c + 1);
          options.forEach(function (g, gi) {
            var d = Math.abs(g - y) + Math.abs(g - y1);
            if (d < cost) { cost = d; best = gi; }
          });
          var ck = (c + 1) + ':' + best, used2 = crossings[ck] = (crossings[ck] || 0) + 1;
          want = Math.round(options[best] + SHIFT[(used2 - 1) % SHIFT.length]);
        }
        pts.push([x, y]); pts.push([x, want]);
        if (first === null) first = { x: x, g: c, y0: y, y1: want };
        y = want;
        bottom = Math.max(bottom, y);
      }
      if (a.col !== b.col) pts.push([b.x, y1]);
      e.points = pts;
      // the label, in the first gutter, centred on the line's run there
      if (!e.label) return;
      var gx = colX(first.g) + W + 4, gw = GAP_X - 8, text = e.label;
      // too wide for the gutter: fewer shared words first, then a shorter word
      while (text.indexOf(' · ') > 0 && measure(text, TAG) + 8 > gw) text = text.slice(0, text.lastIndexOf(' · '));
      while (text.length > 1 && measure(text, TAG) + 8 > gw) text = text.slice(0, -2) + '…';
      var w = Math.ceil(Math.min(gw, measure(text, TAG) + 8));
      var mid = (first.y0 + first.y1) / 2 - TAG_H / 2, placed = null, taken = tags[first.g] = tags[first.g] || [];
      for (var tryN = 0; tryN < 9 && placed === null; tryN++) {
        var ty = Math.round(mid + (tryN % 2 ? 1 : -1) * Math.ceil(tryN / 2) * (TAG_H + 2));
        if (ty < 0) continue;
        if (!taken.some(function (r) { return ty < r + TAG_H + 2 && r < ty + TAG_H + 2; })) placed = ty;
      }
      if (placed === null) return;
      taken.push(placed);
      e.tag = { x: Math.round(gx + (gw - w) / 2), y: placed, w: w, text: text };
      bottom = Math.max(bottom, placed + TAG_H);
      right = Math.max(right, e.tag.x + e.tag.w);
    });
    return { bottom: Math.ceil(bottom), right: Math.ceil(right) };
  }

  var api = { build: build, wrap: wrap };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziMap = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
