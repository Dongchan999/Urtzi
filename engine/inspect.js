// Layout inspector (F12 in the app, `query --inspect x,y` on the command line).
//
// boxes(doc): every box with its place on the page (the same sums paintBox makes), and every
// visual line with its source range. at(doc, plain, x, y): the boxes under a point from the
// page down to the deepest one, with the style that placed them, and the line under the point
// with why it ends where it ends. frame(doc, top, height): the outlines to draw over the page.
// Pure: reads a laid-out document, changes nothing.
(function (root) {
  'use strict';
  var round = function (v) { return Math.round(v * 100) / 100; };

  function walk(box, ox, oy, depth, parent, out) {
    var x = ox + (box.x || 0), y = oy + (box.y || 0);
    if (box.kind === 'text') {
      (box.lines || []).forEach(function (ln) {
        var lo = Infinity, hi = -Infinity, s = Infinity, e = -Infinity, text = '';
        (ln.frags || []).forEach(function (f) {
          lo = Math.min(lo, f.x); hi = Math.max(hi, f.x + f.w);
          if (Number.isFinite(f.offset) && f.text != null) { s = Math.min(s, f.offset); e = Math.max(e, f.offset + f.text.length); }
          if (f.text != null) text += f.text;
        });
        if (lo > hi) return;
        out.lines.push({ box: parent, x: round(x + lo), y: round(y + ln.y), w: round(hi - lo), h: round(ln.lh),
          start: s === Infinity ? null : s, end: e === -Infinity ? null : e, room: round(box.w), left: round(x), text: text });
      });
      return;
    }
    var cs = box.cs || {}, node = box.node || {}, attrs = node.attrs || {};
    var i = out.boxes.length;
    out.boxes.push({ i: i, parent: parent, depth: depth, tag: node.tag || box.kind, id: attrs.id || null, cls: attrs['class'] || null,
      x: round(x), y: round(y), w: round(box.w || 0), h: round(box.h || 0),
      kind: box.grid ? 'table' : box.replaced ? 'picture' : cs.floatSide ? 'float' : cs.flexRow ? 'flex' : box.field ? 'field' : 'block',
      cs: cs, box: box });
    if (box.grid) {
      if (box.grid.caption) walk(box.grid.caption, x, y, depth + 1, i, out);
      (box.children || []).forEach(function (c) { walk(c, x, y, depth + 1, i, out); });
    } else (box.children || []).forEach(function (c) { walk(c, x, y, depth + 1, i, out); });
  }
  // Cached on the document until the next layout (the root box's size and the document height change with it).
  function boxes(doc) {
    var key = doc.width + 'x' + doc.height + ':' + (doc.rootBox && doc.rootBox.w);
    if (doc.__inspect && doc.__inspect.key === key) return doc.__inspect;
    var out = { key: key, boxes: [], lines: [] };
    if (doc.rootBox) walk(doc.rootBox, 0, 0, 0, -1, out);
    doc.__inspect = out;
    return out;
  }

  var sides = function (a) { return a && a.length === 4 ? a.map(round) : null; };
  var size = function (v) { return v == null ? null : typeof v === 'object' && v.pct != null ? Math.round(v.pct * 1000) / 10 + '%' : typeof v === 'number' ? round(v) : String(v); };
  // What a person needs to see why a box is where it is.
  function describe(b) {
    var cs = b.cs, d = { tag: b.tag, kind: b.kind, x: b.x, y: b.y, w: b.w, h: b.h };
    if (b.id) d.id = b.id;
    if (b.cls) d['class'] = String(b.cls).slice(0, 80);
    d.display = cs.display || null;
    var m = sides(cs.margin), p = sides(cs.padding);
    if (m && m.some(Boolean)) d.margin = m;
    if (cs.autoLeft || cs.autoRight) d.marginAuto = (cs.autoLeft ? 'left' : '') + (cs.autoLeft && cs.autoRight ? '+' : '') + (cs.autoRight ? 'right' : '');
    if (p && p.some(Boolean)) d.padding = p;
    if (cs.borderWidth) d.border = round(cs.borderWidth);
    ['width', 'minWidth', 'maxWidth', 'height'].forEach(function (k) { var v = size(cs[k]); if (v != null) d[k] = v; });
    if (cs.floatSide) d['float'] = cs.floatSide;
    if (cs.clear) d.clear = cs.clear;
    if (cs.flexGrow || (cs.flexShrink != null && cs.flexShrink !== 1) || cs.flexBasis != null) d.flexItem = { grow: cs.flexGrow || 0, shrink: cs.flexShrink != null ? cs.flexShrink : 1, basis: size(cs.flexBasis) };
    if (cs.flexRow) { d.flex = { wrap: !!cs.flexWrap, gap: round(cs.gap || 0), rowGap: round(cs.rowGap || cs.lineGap || 0), justify: cs.justify || null, align: cs.alignItems || null }; }
    if (cs.layout && cs.layout !== 'flow') d.layout = cs.layout;
    d.font = (cs.fontWeight || '400') + ' ' + round(cs.fontSize || 16) + 'px ' + (cs.fontFamily || '');
    d.lineHeight = round(cs.lineHeight || 0);
    if (cs.textAlign && cs.textAlign !== 'left') d.textAlign = cs.textAlign;
    if (cs.color) d.color = cs.color;
    if (cs.background) d.background = cs.background;
    if (b.box.replaced) d.picture = { w: round(b.box.replaced.dw || 0), h: round(b.box.replaced.dh || 0), alt: b.box.replaced.alt || null };
    if (b.box.grid) d.table = { rows: b.box.grid.rows.length, cols: b.box.grid.count || 0, scroll: !!b.box.grid.bar };
    return d;
  }
  // Why the line ends there: a line break in the source, the end of the paragraph, or no room
  // for the next word (its width against the room left on the line).
  function why(info, line, plain) {
    var lines = info.lines.filter(function (l) { return l.box === line.box && l.left === line.left; });
    var k = lines.indexOf(line), next = k >= 0 ? lines[k + 1] : null;
    var end = line.end == null ? null : line.end;
    if (end != null && plain && plain.charAt(end) === '\n' && next) return { kind: 'newline', note: 'a line break in the source' };
    if (!next) return { kind: 'end', note: 'the last line of its paragraph' };
    var word = (next.text || '').replace(/^\s+/, '').split(/\s/)[0] || '';
    var free = round(line.room - line.w);
    return { kind: 'width', note: 'the next word does not fit in the room left on the line', next: word.slice(0, 40), room: line.room, used: line.w, free: free };
  }
  function at(doc, plain, x, y) {
    if (!doc || doc.sections) return { error: 'the inspector reads HTML, text and web documents; Word pages are laid out by their own pager' };
    var info = boxes(doc);
    var hit = function (r) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; };
    var deepest = null;
    info.boxes.forEach(function (b) { if (hit(b) && (!deepest || b.depth >= deepest.depth)) deepest = b; });
    var chain = [];
    for (var b = deepest; b; b = b.parent >= 0 ? info.boxes[b.parent] : null) chain.unshift(describe(b));
    var line = null;
    info.lines.forEach(function (l) { if (!line && x >= l.left - 2 && x <= l.left + l.room + 2 && y >= l.y && y <= l.y + l.h) line = l; });
    var out = { x: round(x), y: round(y), boxes: chain };
    if (line) {
      var fragOffset = null;
      out.line = { start: line.start, end: line.end, x: line.x, y: line.y, w: line.w, h: line.h, room: line.room,
        text: plain && line.start != null ? plain.slice(line.start, line.end).replace(/\n/g, ' ').slice(0, 160) : line.text.slice(0, 160),
        index: info.lines.filter(function (l) { return l.box === line.box && l.left === line.left; }).indexOf(line) + 1 };
      out.line.breaks = why(info, line, plain);
    }
    return out;
  }
  // Outlines in a band of the page: boxes (not the page itself) and lines.
  function frame(doc, top, height) {
    if (!doc || doc.sections) return { boxes: [], lines: [] };
    var info = boxes(doc), lo = top, hi = top + height;
    var meets = function (r) { return r.y <= hi && r.y + r.h >= lo && r.w > 0 && r.h > 0; };
    return {
      boxes: info.boxes.filter(function (b) { return b.depth > 0 && meets(b); }).slice(0, 3000)
        .map(function (b) { return { x: b.x, y: b.y, w: b.w, h: b.h, kind: b.kind, depth: b.depth }; }),
      lines: info.lines.filter(meets).slice(0, 6000).map(function (l) { return { x: l.x, y: l.y, w: l.w, h: l.h }; })
    };
  }

  var api = { boxes: boxes, at: at, frame: frame };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziInspect = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
