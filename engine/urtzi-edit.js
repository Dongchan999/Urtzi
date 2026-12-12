// Urtzi plain-text editor core. Host-independent: the host forwards keys, committed
// text, IME composition text and pointer positions; the editor keeps text, caret,
// selection and undo, lays paragraphs out with the shared engine (literal mode, the
// same path as TXT files) and returns drawing commands plus the caret box.
//
//   const ed = UrtziEdit.create({ engine: UrtziEngine, measure, text, width, style });
//   ed.insert('가'); ed.compose('ㅎ'); ed.commit('한'); ed.key('ArrowLeft', {shift:true});
//   ed.pointer(x, y, {extend:false, clicks:1}); ed.drag(x, y);
//   const frame = ed.layout({top, height});  // {height, commands, caret:{x,y,h}}
//
// Offsets are UTF-16 indexes into ed.text and never split a character cluster
// (measure.clusters, or code points when the host gives none). Only paragraphs whose
// text or width changed are laid out again. Same input sequence, same result.
// Syntax is kept to what the Windows Chakra runtime runs (no \p{} classes, no ?. or ??).
(function (root) {
  'use strict';
  var WORD = /[0-9A-Za-z_À-ɏͰ-ϿЀ-ӿᄀ-ᇿ぀-ヿ㄰-㆏㐀-䶿一-鿿가-힣豈-﫿]/;
  var UNDO_LIMIT = 300;

  function create(opts) {
    opts = opts || {};
    var E = opts.engine || (typeof UrtziEngine !== 'undefined' ? UrtziEngine : null);
    if (!E || !E.internals || !E.internals.layoutText) throw new Error('UrtziEdit needs the Urtzi engine');
    var measure = opts.measure;
    if (typeof measure !== 'function') throw new Error('UrtziEdit needs measure(font, text)');
    var st = opts.style || {};
    var style = {
      fontFamily: st.fontFamily || 'Malgun Gothic', fontSize: st.fontSize || 16, fontWeight: String(st.fontWeight || '400'),
      lineHeight: st.lineHeight || Math.round((st.fontSize || 16) * 1.6), color: st.color || '#1f2b2a',
      padding: st.padding == null ? 16 : st.padding, selection: st.selection || '#a6daef', mark: st.mark || '#1f2b2a',
      hit: st.hit || '#f6e3a1',
    };
    var cs = { fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight, fontStyle: 'normal',
      lineHeight: style.lineHeight, color: style.color, textAlign: 'left', textDecoration: 'none', textWrap: 'wrap' };

    var text = normalize(opts.text || '');
    var width = opts.width > 0 ? opts.width : 600;
    var anchor = 0, caret = 0, affinityUp = false, goalX = null;
    var comp = null;                       // {at, text}: IME text shown at `at`, not yet in `text`
    var undo = [], redo = [], lastKind = null, lastEnd = -1;
    var version = 0, savedVersion = 0;
    var cache = {}, cacheSize = 0, model = null, modelKey = '';
    var shownHits = null;                  // {query, o}: matches drawn behind the text (highlight)

    function normalize(s) { return String(s).replace(/\r\n?/g, '\n'); }
    function innerWidth() { return Math.max(1, width - 2 * style.padding); }

    // ------------------------------------------------------------ clusters and words
    function clustersOf(s) { return measure.clusters ? measure.clusters(s) : Array.from(s); }
    function boundaries(s) {            // cluster boundaries 0..s.length inside one paragraph
      var out = [0], at = 0, parts = clustersOf(s);
      for (var i = 0; i < parts.length; i++) { at += parts[i].length; out.push(at); }
      if (out[out.length - 1] !== s.length) out.push(s.length);
      return out;
    }
    function isWord(ch) {
      if (!ch) return false;
      if (measure.isLetter) { try { if (measure.isLetter(ch)) return true; } catch (e) { /* host without isLetter */ } }
      return WORD.test(ch);
    }
    function paraAt(off) {             // paragraph [start, end) containing off; end excludes '\n'
      var start = off > 0 ? text.lastIndexOf('\n', off - 1) + 1 : 0;   // lastIndexOf(x, -1) still looks at index 0
      var end = text.indexOf('\n', off); if (end < 0) end = text.length;
      return { start: start, end: end };
    }
    function prevStop(off) {
      if (off <= 0) return 0;
      var p = paraAt(off);
      if (off === p.start) return off - 1;
      var b = boundaries(text.slice(p.start, p.end)), r = off - p.start;
      for (var i = b.length - 1; i >= 0; i--) if (b[i] < r) return p.start + b[i];
      return p.start;
    }
    function nextStop(off) {
      if (off >= text.length) return text.length;
      var p = paraAt(off);
      if (off === p.end) return off + 1;
      var b = boundaries(text.slice(p.start, p.end)), r = off - p.start;
      for (var i = 0; i < b.length; i++) if (b[i] > r) return p.start + b[i];
      return p.end;
    }
    function snap(off) {               // nearest cluster boundary at or before off
      off = Math.max(0, Math.min(text.length, off | 0));
      var p = paraAt(off), b = boundaries(text.slice(p.start, p.end)), r = off - p.start, best = 0;
      for (var i = 0; i < b.length; i++) if (b[i] <= r) best = b[i];
      return p.start + best;
    }
    function wordLeft(off) {
      var i = off;
      while (i > 0 && !isWord(text[i - 1]) && text[i - 1] !== '\n') i--;
      if (i === off && i > 0 && text[i - 1] === '\n') return i - 1;
      while (i > 0 && isWord(text[i - 1])) i--;
      return snap(i);
    }
    function wordRight(off) {
      var i = off, n = text.length;
      if (i < n && text[i] === '\n') return i + 1;
      if (i < n && isWord(text[i])) { while (i < n && isWord(text[i])) i++; }
      else { while (i < n && !isWord(text[i]) && text[i] !== '\n' && text[i] !== ' ' && text[i] !== '\t') i++; }
      while (i < n && (text[i] === ' ' || text[i] === '\t')) i++;
      return snap(i);
    }
    function wordAround(off) {
      var s = off, e = off;
      var at = off < text.length && text[off] !== '\n' ? text[off] : (off > 0 ? text[off - 1] : '');
      var same = isWord(at) ? isWord : function (c) { return c !== '\n' && !isWord(c) && c !== ' ' && c !== '\t'; };
      if (at === ' ' || at === '\t') same = function (c) { return c === ' ' || c === '\t'; };
      while (s > 0 && same(text[s - 1])) s--;
      while (e < text.length && same(text[e])) e++;
      return { start: snap(s), end: e };
    }

    // ------------------------------------------------------------ layout
    function layParagraph(s) {
      var key = width + '|' + s, hit = cache[key];
      if (hit) return hit;
      var box = { cs: cs, literal: true, inlines: [{ text: s, offset: 0, cs: cs }] };
      E.internals.layoutText(box, innerWidth(), measure);
      var lines = [], y = 0;
      for (var i = 0; i < box.lines.length; i++) {
        var ln = box.lines[i], frags = [];
        for (var j = 0; j < ln.frags.length; j++) {
          var f = ln.frags[j];
          frags.push({ text: f.text, off: f.offset, x: f.x, w: f.w, font: f.font });
        }
        var start = frags.length ? frags[0].off : (lines.length ? lines[lines.length - 1].end : 0);
        var last = frags.length ? frags[frags.length - 1] : null;
        lines.push({ y: y, lh: ln.lh || cs.lineHeight, frags: frags, start: start, end: last ? last.off + last.text.length : start, right: last ? last.x + last.w : 0 });
        y += ln.lh || cs.lineHeight;
      }
      if (!lines.length) { lines.push({ y: 0, lh: cs.lineHeight, frags: [], start: 0, end: 0, right: 0 }); y = cs.lineHeight; }
      hit = { lines: lines, h: y };
      if (cacheSize > 4000) { cache = {}; cacheSize = 0; }
      cache[key] = hit; cacheSize++;
      return hit;
    }
    // The paragraph holding an active composition is laid out with the IME text in place.
    function getModel() {
      var key = version + ':' + width + ':' + (comp ? comp.at + ':' + comp.text : '');
      if (model && modelKey === key) return model;
      var paras = [], y = style.padding, start = 0, parts = text.split('\n');
      for (var i = 0; i < parts.length; i++) {
        var s = parts[i], shown = s, c = null;
        if (comp && comp.at >= start && comp.at <= start + s.length) {
          c = { at: comp.at - start, len: comp.text.length };
          shown = s.slice(0, c.at) + comp.text + s.slice(c.at);
        }
        var lay = layParagraph(shown);
        paras.push({ start: start, len: s.length, shownLen: shown.length, y: y, h: lay.h, lines: lay.lines, comp: c });
        y += lay.h; start += s.length + 1;
      }
      model = { paras: paras, height: y + style.padding };
      modelKey = key;
      return model;
    }
    // Source offset <-> offset in the shown paragraph (they differ only after the composition point).
    function toShown(para, rel) { return para.comp && rel >= para.comp.at ? rel + para.comp.len : rel; }
    function paraIndexOf(m, off) {
      var lo = 0, hi = m.paras.length - 1;
      while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (m.paras[mid].start <= off) lo = mid; else hi = mid - 1; }
      return lo;
    }
    function lineIndexOf(para, r, up) {
      var k = 0;
      for (var i = 0; i < para.lines.length; i++) if (para.lines[i].start <= r) k = i;
      if (up && k > 0 && para.lines[k].start === r && para.lines[k - 1].end === r) k--;
      return k;
    }
    function xIn(line, r) {
      var fr = line.frags;
      for (var i = 0; i < fr.length; i++) {
        var f = fr[i];
        if (r >= f.off && (r < f.off + f.text.length || (r === f.off + f.text.length && i === fr.length - 1))) {
          return f.x + (r === f.off ? 0 : measure(f.font, f.text.slice(0, r - f.off)));
        }
      }
      if (!fr.length || r < fr[0].off) return fr.length ? fr[0].x : 0;
      return line.right;
    }
    function relAtX(line, x) {          // nearest cluster boundary to x on a line (shown offsets)
      var fr = line.frags, best = line.start, bestD = Infinity;
      if (!fr.length) return line.start;
      for (var i = 0; i < fr.length; i++) {
        var f = fr[i], b = boundaries(f.text);
        for (var j = 0; j < b.length; j++) {
          var bx = f.x + (b[j] ? measure(f.font, f.text.slice(0, b[j])) : 0), d = Math.abs(bx - x);
          if (d < bestD - 1e-9) { bestD = d; best = f.off + b[j]; }
        }
      }
      return best;
    }
    function fromShown(para, rel) {
      if (!para.comp) return rel;
      if (rel <= para.comp.at) return rel;
      return Math.max(para.comp.at, rel - para.comp.len);
    }
    function caretBox(off, up) {
      var m = getModel(), pi = paraIndexOf(m, off), para = m.paras[pi];
      var r = toShown(para, off - para.start);
      if (comp && off === comp.at && para.comp) r = para.comp.at + para.comp.len;
      var li = lineIndexOf(para, r, up), line = para.lines[li];
      return { x: style.padding + xIn(line, r), y: para.y + line.y, h: line.lh, para: pi, line: li };
    }
    function hit(x, y) {
      var m = getModel(), px = x - style.padding, pi = 0;
      for (var i = 0; i < m.paras.length; i++) if (m.paras[i].y <= y) pi = i;
      var para = m.paras[pi], li = 0;
      for (var j = 0; j < para.lines.length; j++) if (para.y + para.lines[j].y <= y) li = j;
      var line = para.lines[li], r = relAtX(line, px);
      return { off: para.start + fromShown(para, r), end: px >= line.right - 0.5 && li < para.lines.length - 1 && r === line.end };
    }
    function visualLines() {
      var m = getModel(), out = [];
      for (var i = 0; i < m.paras.length; i++)
        for (var j = 0; j < m.paras[i].lines.length; j++) out.push({ para: i, line: j });
      return out;
    }

    // ------------------------------------------------------------ editing
    function sel() { return { start: Math.min(anchor, caret), end: Math.max(anchor, caret) }; }
    function changed() { version++; model = null; }
    function remember(kind, start) {
      var merge = kind === lastKind && (kind === 'type' || kind === 'delete' || kind === 'deleteForward') && start === lastEnd && undo.length;
      if (!merge) {
        undo.push({ text: text, anchor: anchor, caret: caret });
        if (undo.length > UNDO_LIMIT) undo.shift();
      }
      redo = []; lastKind = kind;
    }
    function replace(start, end, str, kind) {
      str = normalize(str);
      if (start === end && !str) return false;
      remember(kind, kind === 'delete' ? end : start);   // a run of Backspace keeps its right edge at lastEnd
      text = text.slice(0, start) + str + text.slice(end);
      anchor = caret = start + str.length;
      lastEnd = caret;
      affinityUp = false; goalX = null; changed();
      return true;
    }
    function breakGroup() { lastKind = null; lastEnd = -1; }
    function insert(str) {
      if (comp) comp = null;
      var s = sel(), clean = normalize(str);
      // One typed character (a cluster may be 2 code units) extends the current undo step;
      // a space ends it, so undo removes a word at a time. Anything longer is a paste.
      var kind = clean.length <= 2 && clean.indexOf('\n') < 0 && s.start === s.end ? 'type' : 'paste';
      var ok = replace(s.start, s.end, clean, kind);
      if (kind !== 'type' || clean === ' ' || clean === '\t') breakGroup();
      return ok;
    }
    function erase(back, word) {
      var s = sel();
      if (s.start !== s.end) { var r = replace(s.start, s.end, '', 'cut'); breakGroup(); return r; }
      if (back) { var from = word ? wordLeft(caret) : prevStop(caret); return replace(from, caret, '', 'delete'); }
      var to = word ? wordRight(caret) : nextStop(caret);
      return replace(caret, to, '', 'deleteForward');
    }
    function move(to, extend, up) {
      to = Math.max(0, Math.min(text.length, to));
      caret = to; if (!extend) anchor = to;
      affinityUp = !!up; breakGroup();
    }
    function vertical(dir, extend, lines) {
      var box = caretBox(caret, affinityUp), list = visualLines(), idx = 0;
      for (var i = 0; i < list.length; i++) if (list[i].para === box.para && list[i].line === box.line) idx = i;
      var x = goalX == null ? box.x : goalX, target = idx + dir * (lines || 1);
      if (target < 0) { move(0, extend); goalX = x; return; }
      if (target >= list.length) { move(text.length, extend); goalX = x; return; }
      var m = getModel(), para = m.paras[list[target].para], line = para.lines[list[target].line];
      var r = relAtX(line, x - style.padding), off = para.start + fromShown(para, r);
      move(off, extend, r === line.end && list[target].line < para.lines.length - 1);
      goalX = x;
    }
    function lineEdge(end, extend) {
      var box = caretBox(caret, affinityUp), m = getModel(), para = m.paras[box.para], line = para.lines[box.line];
      if (!end) { move(para.start + fromShown(para, line.start), extend); return; }
      var stop = box.line < para.lines.length - 1 ? line.end : para.shownLen;
      move(para.start + fromShown(para, stop), extend, box.line < para.lines.length - 1);
    }

    // ------------------------------------------------------------ find and replace
    // Literal text only. o.matchCase (default off) and o.wholeWord (the match is not part of a
    // longer word). A match never starts or ends inside a character cluster, so 'e' does not
    // match half of 'é'. Case folding keeps UTF-16 offsets: a character whose lower case has
    // another length is compared as it is.
    var MAX_HITS = 100000;
    function fold(s) {
      var out = '';
      for (var i = 0; i < s.length; i++) { var l = s[i].toLowerCase(); out += l.length === 1 ? l : s[i]; }
      return out;
    }
    var hitCache = { key: null, list: null };
    function hitsOf(query, o) {
      query = normalize(query == null ? '' : query); o = o || {};
      if (!query) return [];
      var key = version + '\u0000' + (o.matchCase ? 1 : 0) + (o.wholeWord ? 1 : 0) + '\u0000' + query;
      if (hitCache.key === key) return hitCache.list;
      var hay = o.matchCase ? text : fold(text), needle = o.matchCase ? query : fold(query), list = [];
      for (var i = hay.indexOf(needle); i >= 0 && list.length < MAX_HITS; i = hay.indexOf(needle, i + 1)) {
        var e = i + needle.length;
        if (snap(i) !== i || (e < text.length && snap(e) !== e)) continue;
        if (o.wholeWord && ((isWord(text[i]) && isWord(text[i - 1])) || (isWord(text[e - 1]) && isWord(text[e])))) continue;
        list.push({ start: i, end: e });
      }
      hitCache = { key: key, list: list };
      return list;
    }
    function hitIndex(list, start, end) {   // index of the hit [start, end), or -1
      var lo = 0, hi = list.length - 1;
      while (lo <= hi) { var mid = (lo + hi) >> 1; if (list[mid].start < start) lo = mid + 1; else hi = mid - 1; }
      return lo < list.length && list[lo].start === start && list[lo].end === end ? lo : -1;
    }
    // The next hit after the selection (o.backward: before it; o.incremental: starting at the
    // selection's start, so a longer query keeps the same place). Wraps around the text.
    function findHit(query, o) {
      o = o || {};
      var list = hitsOf(query, o), s = sel(), i;
      if (!list.length) return null;
      if (o.backward) {
        for (i = list.length - 1; i >= 0; i--) if (list[i].end <= s.start) break;
        return i >= 0 ? { hit: list[i], index: i, wrapped: false } : { hit: list[list.length - 1], index: list.length - 1, wrapped: true };
      }
      var from = o.incremental ? s.start : s.end;
      for (i = 0; i < list.length; i++) if (list[i].start >= from) break;
      return i < list.length ? { hit: list[i], index: i, wrapped: false } : { hit: list[0], index: 0, wrapped: true };
    }
    function found(f, count) {
      if (!f) return null;
      anchor = f.hit.start; caret = f.hit.end; affinityUp = false; goalX = null; breakGroup();
      return { start: f.hit.start, end: f.hit.end, index: f.index + 1, count: count, wrapped: f.wrapped };
    }

    // ------------------------------------------------------------ public api
    var api = {
      get text() { return text; },
      get version() { return version; },
      get dirty() { return version !== savedVersion; },
      get composing() { return !!comp; },
      get selection() { return { anchor: anchor, caret: caret }; },
      markSaved: function () { savedVersion = version; },
      setText: function (s) {
        text = normalize(s); anchor = caret = 0; comp = null; undo = []; redo = []; breakGroup();
        affinityUp = false; goalX = null; changed(); savedVersion = version;
      },
      setWidth: function (w) { if (w > 0 && w !== width) { width = w; model = null; } },
      select: function (a, c) { anchor = snap(a); caret = snap(c == null ? a : c); affinityUp = false; goalX = null; breakGroup(); },
      selectAll: function () { anchor = 0; caret = text.length; breakGroup(); },
      selectedText: function () { var s = sel(); return text.slice(s.start, s.end); },
      insert: insert,
      cut: function () { var s = sel(), out = text.slice(s.start, s.end); if (out) { replace(s.start, s.end, '', 'cut'); breakGroup(); } return out; },
      // Find and replace (literal text; options {matchCase, wholeWord, backward, incremental}).
      // find selects the next match and returns {start, end, index (1-based), count, wrapped},
      // or null. replaceNext replaces the selected match (one undo step) and selects the next.
      // replaceAll is one undo step and returns how many it replaced.
      findAll: function (query, o) { return hitsOf(query, o).map(function (h) { return { start: h.start, end: h.end }; }); },
      find: function (query, o) {
        if (comp) api.commit(comp.text);
        return found(findHit(query, o), hitsOf(query, o).length);
      },
      replaceNext: function (query, replacement, o) {
        o = o || {};
        if (comp) api.commit(comp.text);
        var s = sel(), list = hitsOf(query, o), did = false;
        if (s.start !== s.end && hitIndex(list, s.start, s.end) >= 0) {
          replace(s.start, s.end, String(replacement == null ? '' : replacement), 'replace'); breakGroup(); did = true;
        }
        var next = { matchCase: o.matchCase, wholeWord: o.wholeWord };
        return { replaced: did, next: found(findHit(query, next), hitsOf(query, next).length) };
      },
      replaceAll: function (query, replacement, o) {
        if (comp) api.commit(comp.text);
        var list = hitsOf(query, o), rep = normalize(replacement == null ? '' : replacement);
        if (!list.length) return 0;
        var parts = [], at = 0, i;
        for (i = 0; i < list.length; i++) {
          if (list[i].start < at) continue;                // overlapping matches ('aa' in 'aaa'): the first wins
          parts.push(text.slice(at, list[i].start), rep); at = list[i].end;
        }
        parts.push(text.slice(at));
        // The selection keeps its place: shifted by the replacements before it, or moved to the
        // end of a replacement it was inside.
        var mapOff = function (x) {
          var d = 0, last = 0;
          for (var k = 0; k < list.length; k++) {
            var h = list[k];
            if (h.start < last) continue;
            last = h.end;
            if (h.end <= x) d += rep.length - (h.end - h.start);
            else if (h.start < x) return h.start + d + rep.length;
            else break;
          }
          return x + d;
        };
        var count = (parts.length - 1) / 2;
        breakGroup(); remember('replaceAll', 0);
        var a = mapOff(anchor), c = mapOff(caret);
        text = parts.join(''); anchor = snap(a); caret = snap(c); lastEnd = -1;
        affinityUp = false; goalX = null; changed(); breakGroup();
        return count;
      },
      // Matches to draw behind the text; '' or null stops. layout() then reports hits and hitIndex.
      highlight: function (query, o) { shownHits = query ? { query: String(query), o: { matchCase: !!(o && o.matchCase), wholeWord: !!(o && o.wholeWord) } } : null; },
      // IME: compose(preedit) any number of times, then commit(final) or compose('') + cancel().
      compose: function (str) {
        if (!comp) {
          var s = sel();
          if (s.start !== s.end) { replace(s.start, s.end, '', 'cut'); breakGroup(); }
          comp = { at: caret, text: '' };
        }
        comp.text = String(str == null ? '' : str).replace(/\n/g, '');
        model = null;
      },
      commit: function (str) {
        if (comp) { anchor = caret = comp.at; comp = null; model = null; }
        if (str) insert(str);
      },
      cancel: function () { if (comp) { comp = null; model = null; } },
      undo: function () {
        if (comp) { comp = null; model = null; }
        if (!undo.length) return false;
        redo.push({ text: text, anchor: anchor, caret: caret });
        var u = undo.pop(); text = u.text; anchor = u.anchor; caret = u.caret; breakGroup(); changed();
        return true;
      },
      redo: function () {
        if (!redo.length) return false;
        undo.push({ text: text, anchor: anchor, caret: caret });
        var r = redo.pop(); text = r.text; anchor = r.anchor; caret = r.caret; breakGroup(); changed();
        return true;
      },
      // Keys use DOM KeyboardEvent.key names. Returns true when the key was used.
      key: function (name, mods) {
        mods = mods || {};
        var shift = !!mods.shift, ctrl = !!(mods.ctrl || mods.meta), s = sel(), page = Math.max(1, Math.floor((mods.page || 400) / cs.lineHeight) - 1);
        if (comp) return false;                          // the IME owns keys while composing
        if (name !== 'ArrowUp' && name !== 'ArrowDown' && name !== 'PageUp' && name !== 'PageDown') goalX = null;
        switch (name) {
          case 'ArrowLeft':
            if (!shift && s.start !== s.end) move(s.start, false); else move(ctrl ? wordLeft(caret) : prevStop(caret), shift); return true;
          case 'ArrowRight':
            if (!shift && s.start !== s.end) move(s.end, false); else move(ctrl ? wordRight(caret) : nextStop(caret), shift); return true;
          case 'ArrowUp': vertical(-1, shift); return true;
          case 'ArrowDown': vertical(1, shift); return true;
          case 'PageUp': vertical(-1, shift, page); return true;
          case 'PageDown': vertical(1, shift, page); return true;
          case 'Home': if (ctrl) move(0, shift); else lineEdge(false, shift); return true;
          case 'End': if (ctrl) move(text.length, shift); else lineEdge(true, shift); return true;
          case 'Backspace': erase(true, ctrl); return true;
          case 'Delete': erase(false, ctrl); return true;
          case 'Enter': insert('\n'); breakGroup(); return true;
          case 'Tab': insert('\t'); return true;
        }
        if (ctrl && !mods.alt) {
          var k = String(name).toLowerCase();
          if (k === 'a') { api.selectAll(); return true; }
          if (k === 'z' && !shift) { api.undo(); return true; }
          if (k === 'y' || (k === 'z' && shift)) { api.redo(); return true; }
        }
        return false;
      },
      pointer: function (x, y, o) {
        o = o || {};
        if (comp) api.commit(comp.text);
        var h = hit(x, y);
        if (o.clicks === 2) { var w = wordAround(h.off); anchor = w.start; caret = w.end; }
        else if (o.clicks >= 3) { var p = paraAt(h.off); anchor = p.start; caret = p.end; }
        else { caret = h.off; if (!o.extend) anchor = h.off; }
        affinityUp = h.end; goalX = null; breakGroup();
      },
      drag: function (x, y) { var h = hit(x, y); caret = h.off; affinityUp = h.end; },
      caretBox: function () { var b = caretBox(caret, affinityUp); return { x: b.x, y: b.y, h: b.h }; },
      offsetAt: function (x, y) { return hit(x, y).off; },
      layout: function (view) {
        var m = getModel(), top = view && view.top != null ? view.top : -Infinity;
        var bottom = view && view.height != null ? top + view.height : Infinity;
        var cmds = [], s = sel(), selOn = s.start !== s.end && !comp;
        var hits = shownHits ? hitsOf(shownHits.query, shownHits.o) : null;
        for (var i = 0; i < m.paras.length; i++) {
          var para = m.paras[i];
          if (para.y + para.h < top || para.y > bottom) continue;
          var paraEnd = para.start + para.len, first = 0;
          if (hits && hits.length) {        // first match that ends inside or after this paragraph
            var lo = 0, hi = hits.length;
            while (lo < hi) { var md = (lo + hi) >> 1; if (hits[md].end <= para.start) lo = md + 1; else hi = md; }
            first = lo;
          }
          for (var j = 0; j < para.lines.length; j++) {
            var line = para.lines[j], ly = para.y + line.y;
            if (ly + line.lh < top || ly > bottom) continue;
            if (hits) {
              var hs = para.start + fromShown(para, line.start), he = para.start + fromShown(para, line.end);
              for (var q = first; q < hits.length && hits[q].start <= Math.min(he, paraEnd); q++) {
                var ha = Math.max(hits[q].start, hs), hb = Math.min(hits[q].end, he);
                if (hb <= ha) continue;
                var hx0 = xIn(line, toShown(para, ha - para.start)), hx1 = xIn(line, toShown(para, hb - para.start));
                cmds.push({ t: 'rect', x: style.padding + hx0, y: ly, w: Math.max(1, hx1 - hx0), h: line.lh, fill: style.hit });
              }
            }
            if (selOn) {
              // A line owns [ls, next): its glyphs plus the hidden space or newline after it.
              var ls = para.start + fromShown(para, line.start), le = para.start + fromShown(para, line.end);
              var lastLine = j === para.lines.length - 1;
              var next = lastLine ? para.start + para.len + 1 : para.start + fromShown(para, para.lines[j + 1].start);
              if (s.start < next && s.end > ls) {
                var a = Math.max(s.start, ls), b = Math.min(s.end, le);
                var x0 = a <= le ? xIn(line, toShown(para, a - para.start)) : line.right;
                var x1 = b > a ? xIn(line, toShown(para, b - para.start)) : x0;
                if (s.end > le) x1 = Math.max(x1, line.right) + (lastLine ? 6 : 0);
                cmds.push({ t: 'rect', x: style.padding + x0, y: ly, w: Math.max(1, x1 - x0), h: line.lh, fill: style.selection });
              }
            }
            for (var k = 0; k < line.frags.length; k++) {
              var f = line.frags[k];
              if (!f.text || f.text === ' ' || f.text === '\t') continue;
              cmds.push({ t: 'text', x: style.padding + f.x, y: ly + line.lh / 2, text: f.text, font: f.font, color: style.color,
                offset: para.start + fromShown(para, f.off), width: f.w, lineHeight: line.lh });
            }
            if (para.comp && para.comp.len) {
              var c0 = Math.max(para.comp.at, line.start), c1 = Math.min(para.comp.at + para.comp.len, line.end);
              if (c0 < c1) cmds.push({ t: 'line', x1: style.padding + xIn(line, c0), x2: style.padding + xIn(line, c1),
                y: ly + line.lh / 2 + cs.fontSize * 0.62, color: style.mark });
            }
          }
        }
        var out = { height: m.height, commands: cmds, caret: api.caretBox(), composing: !!comp, version: version };
        if (hits) { out.hits = hits.length; out.hitIndex = hitIndex(hits, s.start, s.end) + 1; }
        return out;
      },
    };
    return api;
  }

  var UrtziEdit = { create: create, version: '0.5.0' };
  if (root) root.UrtziEdit = UrtziEdit;
  if (typeof module !== 'undefined' && module.exports) module.exports = UrtziEdit;
})(typeof window !== 'undefined' ? window : this);
