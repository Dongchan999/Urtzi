// Urtzi font metrics: the engine measures text with a font file's own advance widths, so
// the same font file gives the same line breaks in every host (Windows app, Node, Windows'
// Chakra, a browser). Plain ES5-level code (Chakra runs it); no host APIs.
//
//   UrtziFont.faces(bytes)            -> [{ index, family, subfamily }]      (a .ttc has several)
//   UrtziFont.parse(bytes, index)     -> metrics { schema:'urtzi.font/1', family, subfamily, weight,
//                                        italic, upm, ascent, descent, lineGap, glyphs, runs, mapped }
//   UrtziFont.measure(metrics, fallback) -> measure(font, text) in CSS px
//   UrtziFont.base64(text)            -> Uint8Array (hosts that can only pass strings)
//
// bytes: a Uint8Array (or array) of a .ttf, .otf or .ttc file. WOFF/WOFF2 are compressed
// web fonts and are refused with a message. Widths are the horizontal advances of the
// glyph each code point maps to (cmap → hmtx), without kerning or shaping; code points the
// font has no glyph for are measured by fallback(cp) in em (the host's approximate table),
// the way a renderer falls back to another font. runs: [[first, last, advance], ...] with
// consecutive code points of equal advance merged (Hangul syllables are one run).
(function (root) {
  'use strict';
  function fail(message) { var e = new Error(message); e.usage = true; return e; }

  function reader(b) {
    function u8(o) { if (o < 0 || o >= b.length) throw fail('the font file is cut short'); return b[o]; }
    function u16(o) { return u8(o) * 256 + u8(o + 1); }
    function i16(o) { var v = u16(o); return v >= 32768 ? v - 65536 : v; }
    function u32(o) { return u16(o) * 65536 + u16(o + 2); }
    function tag(o) { return String.fromCharCode(u8(o), u8(o + 1), u8(o + 2), u8(o + 3)); }
    return { u8: u8, u16: u16, i16: i16, u32: u32, tag: tag, length: b.length };
  }
  function offsets(r) {
    var t = r.tag(0);
    if (t === 'wOFF' || t === 'wOF2') throw fail('this is a compressed web font (WOFF); choose the .ttf or .otf file');
    if (t === 'ttcf') { var n = r.u32(8), out = []; if (n < 1 || n > 1000) throw fail('not a font collection'); for (var i = 0; i < n; i++) out.push(r.u32(12 + 4 * i)); return out; }
    var v = r.u32(0);
    if (v !== 0x00010000 && t !== 'OTTO' && t !== 'true') throw fail('not a TrueType or OpenType font file');
    return [0];
  }
  function tables(r, at) {
    var n = r.u16(at + 4), out = {};
    if (n > 200) throw fail('not a font file (too many tables)');
    for (var i = 0; i < n; i++) {
      var e = at + 12 + 16 * i, off = r.u32(e + 8), len = r.u32(e + 12);
      if (off + len > r.length) throw fail('the font file is cut short (' + r.tag(e) + ')');
      out[r.tag(e)] = { offset: off, length: len };
    }
    return out;
  }

  // ------------------------------------------------------------ name table
  function utf16be(r, o, len) {
    var s = '';
    for (var i = 0; i + 1 < len; i += 2) s += String.fromCharCode(r.u16(o + i));
    return s;
  }
  function names(r, t) {
    var out = {};
    if (!t.name) return out;
    var base = t.name.offset, count = r.u16(base + 2), strings = base + r.u16(base + 4), best = {};
    for (var i = 0; i < count; i++) {
      var e = base + 6 + 12 * i, platform = r.u16(e), lang = r.u16(e + 4), id = r.u16(e + 6), len = r.u16(e + 8), off = r.u16(e + 10);
      if (id !== 1 && id !== 2 && id !== 16 && id !== 17) continue;
      // English Windows names first (what Windows and browsers show as the family), then any Windows name, then Mac Roman.
      var rank = platform === 3 && lang === 0x409 ? 3 : platform === 3 ? 2 : platform === 1 && lang === 0 ? 1 : 0;
      if (!rank || (best[id] || 0) >= rank) continue;
      var s = '';
      if (platform === 3) s = utf16be(r, strings + off, len);
      else for (var k = 0; k < len; k++) s += String.fromCharCode(r.u8(strings + off + k));
      best[id] = rank; out[id] = s;
    }
    return out;
  }

  // ------------------------------------------------------------ cmap: code point -> glyph
  function cmap(r, t, glyphs) {
    if (!t.cmap) throw fail('the font has no character map (cmap)');
    var base = t.cmap.offset, n = r.u16(base + 2), pick = null, score = 0;
    for (var i = 0; i < n; i++) {
      var e = base + 4 + 8 * i, p = r.u16(e), s = r.u16(e + 2), off = base + r.u32(e + 4), fmt = r.u16(off);
      var sc = fmt === 12 && (p === 3 && s === 10 || p === 0) ? 4 : fmt === 4 && (p === 3 && s === 1 || p === 0) ? 3 : fmt === 12 ? 2 : fmt === 4 ? 1 : 0;
      if (sc > score) { score = sc; pick = off; }
    }
    if (pick == null) throw fail('the font has no Unicode character map (cmap format 4 or 12)');
    var map = [];   // [cp, glyph] pairs, sorted by cp
    if (r.u16(pick) === 12) {
      var groups = r.u32(pick + 12);
      for (var g = 0; g < groups; g++) {
        var o = pick + 16 + 12 * g, first = r.u32(o), last = r.u32(o + 4), glyph = r.u32(o + 8);
        if (last - first > 0x110000) throw fail('the character map is damaged');
        for (var cp = first; cp <= last && cp < 0x110000; cp++) map.push(cp, glyph + cp - first);
      }
    } else {
      var segs = r.u16(pick + 6) / 2, ends = pick + 14, starts = ends + 2 * segs + 2, deltas = starts + 2 * segs, ranges = deltas + 2 * segs;
      for (var k = 0; k < segs; k++) {
        var end = r.u16(ends + 2 * k), start = r.u16(starts + 2 * k), delta = r.i16(deltas + 2 * k), ro = r.u16(ranges + 2 * k);
        for (var c = start; c <= end && c !== 0xFFFF; c++) {
          var gid;
          if (ro === 0) gid = (c + delta) & 0xFFFF;
          else { gid = r.u16(ranges + 2 * k + ro + 2 * (c - start)); if (gid) gid = (gid + delta) & 0xFFFF; }
          map.push(c, gid);
        }
      }
    }
    // sort pairs by code point (format 4 segments are sorted already; groups usually are)
    var pairs = [];
    for (var j = 0; j < map.length; j += 2) if (map[j + 1] > 0 && map[j + 1] < glyphs) pairs.push([map[j], map[j + 1]]);
    pairs.sort(function (a, b) { return a[0] - b[0]; });
    return pairs;
  }

  function faceAt(r, at) {
    var t = tables(r, at);
    ['head', 'hhea', 'hmtx', 'maxp'].forEach(function (k) { if (!t[k]) throw fail('the font is missing its ' + k + ' table'); });
    var upm = r.u16(t.head.offset + 18);
    if (upm < 16 || upm > 16384) throw fail('the font has a bad units-per-em');
    var glyphs = r.u16(t.maxp.offset + 4), hm = r.u16(t.hhea.offset + 34);
    if (hm < 1 || hm > glyphs) throw fail('the font has bad horizontal metrics');
    var nm = names(r, t), os2 = t['OS/2'] ? t['OS/2'].offset : null;
    return { t: t, upm: upm, glyphs: glyphs, hm: hm, family: nm[16] || nm[1] || '', subfamily: nm[17] || nm[2] || '',
      winFamily: nm[1] || '', weight: os2 != null ? r.u16(os2 + 4) : 400, italic: os2 != null ? (r.u16(os2 + 62) & 1) === 1 : false,
      ascent: r.i16(t.hhea.offset + 4), descent: r.i16(t.hhea.offset + 6), lineGap: r.i16(t.hhea.offset + 8) };
  }

  function faces(bytes) {
    var r = reader(bytes);
    return offsets(r).map(function (at, i) { var f = faceAt(r, at); return { index: i, family: f.family, subfamily: f.subfamily, weight: f.weight, italic: f.italic }; });
  }

  function parse(bytes, index) {
    var r = reader(bytes), all = offsets(r);
    index = index == null ? 0 : index | 0;
    if (index < 0 || index >= all.length) throw fail('the font file has ' + all.length + ' face(s); index ' + index + ' does not exist');
    var f = faceAt(r, all[index]), hmtx = f.t.hmtx.offset;
    function advance(g) { return r.u16(hmtx + 4 * Math.min(g, f.hm - 1)); }
    var pairs = cmap(r, f.t, f.glyphs), runs = [], last = null;
    for (var i = 0; i < pairs.length; i++) {
      var cp = pairs[i][0], w = advance(pairs[i][1]);
      if (last && cp === last[1] + 1 && w === last[2]) last[1] = cp;
      else if (!last || cp > last[1]) { last = [cp, cp, w]; runs.push(last); }
    }
    return { schema: 'urtzi.font/1', family: f.family, subfamily: f.subfamily, winFamily: f.winFamily, weight: f.weight, italic: f.italic,
      index: index, faces: all.length, upm: f.upm, ascent: f.ascent, descent: f.descent, lineGap: f.lineGap, glyphs: f.glyphs,
      mapped: pairs.length, notdef: advance(0), runs: runs };
  }

  // ------------------------------------------------------------ measuring
  function sizeOf(font) { var m = /([\d.]+)px/.exec(font); return m ? Number(m[1]) : 16; }
  function measure(metrics, fallback) {
    var runs = metrics.runs, upm = metrics.upm, cache = {}, count = 0;
    if (!runs || !upm) throw fail('not font metrics (urtzi.font/1)');
    function units(cp) {
      var lo = 0, hi = runs.length - 1;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1, r = runs[mid];
        if (cp < r[0]) hi = mid - 1; else if (cp > r[1]) lo = mid + 1; else return r[2];
      }
      return null;
    }
    function m(font, text) {
      var key = font + '\u0000' + text;
      if (Object.prototype.hasOwnProperty.call(cache, key)) return cache[key];
      // Font units are integers, so the sum is exact; the fallback em is scaled to units once per code point.
      var sum = 0;
      for (var i = 0; i < text.length; i++) {
        var cp = text.charCodeAt(i);
        if (cp >= 0xD800 && cp <= 0xDBFF && i + 1 < text.length) { var lo = text.charCodeAt(i + 1); if (lo >= 0xDC00 && lo <= 0xDFFF) { cp = (cp - 0xD800) * 0x400 + (lo - 0xDC00) + 0x10000; i++; } }
        var u = units(cp);
        sum += u != null ? u : fallback ? Math.round(fallback(cp) * upm) : metrics.notdef;
      }
      var w = sum * sizeOf(font) / upm;
      if (++count > 20000) { cache = {}; count = 0; }
      cache[key] = w;
      return w;
    }
    m.units = units;
    m.covers = function (cp) { return units(cp) != null; };
    return m;
  }

  // The approximate, host-independent width of a code point in em (cli/urtzi.js's table):
  // used for text without a font file, and for code points a font file lacks.
  function approxEm(cp) {
    if (cp === 0x20 || cp === 0xA0) return 0.3;
    if (cp === 0x09) return 1.2;
    if ((cp >= 0x1100 && cp <= 0x11FF) || (cp >= 0x2E80 && cp <= 0x9FFF) || (cp >= 0xAC00 && cp <= 0xD7A3) ||
        (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0xFF01 && cp <= 0xFF60) || (cp >= 0x3000 && cp <= 0x303F)) return 1;
    if (cp >= 0x1F000) return 1.1;                       // emoji and pictographs
    if (cp >= 0x41 && cp <= 0x5A) return 0.65;           // A-Z
    if (cp === 0x6D || cp === 0x77) return 0.8;          // m w
    if (cp === 0x69 || cp === 0x6C || cp === 0x6A) return 0.25; // i l j
    if (cp >= 0x61 && cp <= 0x7A) return 0.52;           // a-z
    if (cp >= 0x30 && cp <= 0x39) return 0.55;           // 0-9
    if (cp >= 0x300 && cp <= 0x36F) return 0;            // combining marks
    if (cp < 0x80) return 0.32;                          // ASCII punctuation
    return 0.6;
  }

  // The Windows app: a font file the person chose replaces the system fonts for measuring
  // (and drawing) everything but monospace text. hostWidth(font, text, native) is what the
  // app's layout calls; native(font, text) is Windows' own measuring.
  var active = null;
  function use(metrics) { active = metrics ? measure(metrics, approxEm) : null; active && (active.metrics = metrics); return active ? metrics.family : ''; }
  function monospace(font) { return /(^|[\s,'"])(monospace|ui-monospace|consolas|courier( new)?|d2coding)(['",]|\s*$)/i.test(font); }
  function hostWidth(font, text, native) { return active && !monospace(font) ? active(font, text) : native(font, text); }

  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function base64(s) {
    s = String(s).replace(/[^A-Za-z0-9+\/]/g, '');
    var out = new Uint8Array(Math.floor(s.length * 3 / 4)), o = 0, acc = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      acc = (acc << 6) | B64.indexOf(s.charAt(i)); bits += 6;
      if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 0xFF; }
    }
    return out.subarray(0, o);
  }

  var api = { faces: faces, parse: parse, measure: measure, base64: base64, sizeOf: sizeOf, approxEm: approxEm,
    use: use, hostWidth: hostWidth, monospace: monospace, active: function () { return active ? active.metrics : null; } };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.UrtziFont = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
