// Character addresses: a stable name for a range of a document's text, the same on any
// screen width, in the app, the command line, the MCP server and the Chrome extension.
//
//   urtzi://<doc>/<start>-<end>~<check>
//     doc    first 16 hex of the SHA-256 of the document file's bytes (its fingerprint)
//     start  UTF-16 offsets into the engine's source-order text (plainText): the order the
//     end    text is written in the file, not where it lands on screen, so a width, font or
//            zoom never moves them
//     check  first 8 hex of the SHA-256 of that text as UTF-8; it says what the range held,
//            so an address still proves its quote after the file changes
//
// A link may name the file in front of the address, for a person or a program that does
// not have the document open yet:  <file path or name>#urtzi://<doc>/<start>-<end>~<check>
// The full description is docs/ADDRESS.md.
//
//   UrtziAddress.parse(text)                        -> { doc, start, end, check, file } or null
//   UrtziAddress.make(docHash, plain, start, end)    -> 'urtzi://…'
//   UrtziAddress.link(file, address)                 -> '<file>#urtzi://…'
//   UrtziAddress.resolve(plain, docHash, address, { quote }) -> { status, start, end, text, address, … }
//   UrtziAddress.sha256(text)                        -> 64 hex (UTF-8; a lone surrogate counts as U+FFFD)
//   UrtziAddress.call(name, argsJson)                -> JSON (for Urtzi.exe, src/TextAddress.cs)
//
// Pure: no files, no clock. Hashing uses Node's crypto when it is there, the host's
// sha256Native in Urtzi.exe, and otherwise the plain JavaScript below; all three agree.
(function (root) {
  'use strict';
  var ADDRESS = /^urtzi:\/\/([0-9a-f]{16})\/(\d+)-(\d+)(?:~([0-9a-f]{8}))?$/;
  var LINK_MARK = '#urtzi://';
  // Characters hashed while sliding the old length over the text to find a range that moved
  // without a quote; bounded so a huge document cannot stall a call.
  var RELOCATE_BUDGET = 20000000;
  var MAX_CANDIDATES = 20;

  // ------------------------------------------------------------ SHA-256
  function utf8(text) {
    var out = [];
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
        var d = text.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
        else c = 0xfffd;
      } else if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function sha256Pure(text) {
    var bytes = utf8(String(text)), n = bytes.length;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    var bits = n * 8;
    for (var s = 7; s >= 0; s--) bytes.push(s >= 4 ? Math.floor(bits / Math.pow(2, 8 * s)) & 255 : (bits >>> (8 * s)) & 255);
    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Array(64);
    for (var off = 0; off < bytes.length; off += 64) {
      for (var t = 0; t < 16; t++) w[t] = (bytes[off + 4 * t] << 24) | (bytes[off + 4 * t + 1] << 16) | (bytes[off + 4 * t + 2] << 8) | bytes[off + 4 * t + 3];
      for (t = 16; t < 64; t++) {
        var a0 = w[t - 15], a1 = w[t - 2];
        var s0 = ((a0 >>> 7) | (a0 << 25)) ^ ((a0 >>> 18) | (a0 << 14)) ^ (a0 >>> 3);
        var s1 = ((a1 >>> 17) | (a1 << 15)) ^ ((a1 >>> 19) | (a1 << 13)) ^ (a1 >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
      for (t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var t1 = (k + S1 + ((e & f) ^ (~e & g)) + K[t] + w[t]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + k) | 0;
    }
    var hex = '';
    for (var i = 0; i < 8; i++) hex += ('00000000' + (h[i] >>> 0).toString(16)).slice(-8);
    return hex;
  }
  var nodeCrypto = null;
  try { if (typeof module === 'object' && module.exports && typeof require === 'function') nodeCrypto = require('crypto'); } catch (e) { nodeCrypto = null; }
  function sha256(text) {
    text = String(text);
    if (nodeCrypto) return nodeCrypto.createHash('sha256').update(text, 'utf8').digest('hex');
    if (typeof root.sha256Native === 'function') return String(root.sha256Native(text));
    return sha256Pure(text);
  }

  // ------------------------------------------------------------ addresses
  function checkOf(plain, start, end) { return sha256(plain.slice(start, end)).slice(0, 8); }
  function make(docHash, plain, start, end) {
    return 'urtzi://' + String(docHash).slice(0, 16) + '/' + start + '-' + end + '~' + checkOf(plain, start, end);
  }
  // A bare address, or a link: anything in front of "#urtzi://" names the file.
  function parse(text) {
    text = String(text == null ? '' : text).trim();
    var file = null, at = text.lastIndexOf(LINK_MARK);
    if (at >= 0) { file = text.slice(0, at).trim() || null; text = text.slice(at + 1); }
    var m = ADDRESS.exec(text);
    if (!m) return null;
    var start = Number(m[2]), end = Number(m[3]);
    if (!(isSafe(start) && isSafe(end) && start <= end)) return null;
    return { doc: m[1], start: start, end: end, check: m[4] || null, file: file, address: text };
  }
  function isSafe(n) { return typeof n === 'number' && isFinite(n) && Math.floor(n) === n && n >= 0 && n <= 9007199254740991; }
  // Why parse refused: so a host can say what is wrong with what the person pasted.
  function problem(text) {
    var t = String(text == null ? '' : text).trim(), at = t.lastIndexOf(LINK_MARK);
    if (at >= 0) t = t.slice(at + 1);
    var m = ADDRESS.exec(t);
    if (!m) return 'address must look like urtzi://<16 hex>/<start>-<end>~<8 hex>';
    return 'address range must be start <= end';
  }
  function link(file, address) {
    var a = parse(address);
    if (!a) throw new Error(problem(address));
    return file ? String(file) + '#' + a.address : a.address;
  }

  // status: exact (same document bytes, same text), same-text (document changed, the range
  // still holds the same text), relocated (found the text at one other place; new address),
  // ambiguous (found it at several; candidates), changed (range holds other text),
  // unverified (document changed and the address has no ~check to compare), out-of-range,
  // or mismatch (same bytes but different text: another engine version).
  // Following (opts.follow, or opts.before/after/oldPlain given) goes further when the
  // text is not found word for word: ambiguous copies are ranked by context, and edited
  // text gives approximate (placed, text differs; score) or lost (nowhere close).
  // Returns null when the address cannot be read (problem() says why).
  function resolve(plain, docHash, address, opts) {
    var a = typeof address === 'object' && address ? address : parse(address);
    if (!a) return null;
    plain = String(plain || ''); opts = opts || {};
    var old = opts.oldPlain == null ? null : String(opts.oldPlain);
    var following = !!(opts.follow || opts.before || opts.after || old != null);
    var quote = opts.quote || null;
    // The old text gives the quote, when the address still fits it.
    if (!quote && old != null && a.end <= old.length && a.end > a.start && (a.check == null || checkOf(old, a.start, a.end) === a.check))
      quote = old.slice(a.start, a.end);
    var budget = opts.budget == null ? RELOCATE_BUDGET : opts.budget;
    var sameDoc = String(docHash || '').slice(0, 16) === a.doc;
    var out = { sameDocument: sameDoc };
    var hit = function (s, e, status) {
      out.status = status; out.start = s; out.end = e; out.text = plain.slice(s, e);
      out.address = make(docHash, plain, s, e);
      return out;
    };
    var inRange = a.end <= plain.length;
    var fits = inRange && (a.check == null || checkOf(plain, a.start, a.end) === a.check);
    if (sameDoc) { if (fits) return hit(a.start, a.end, 'exact'); out.status = inRange ? 'mismatch' : 'out-of-range'; return out; }
    if (fits && a.check) return hit(a.start, a.end, 'same-text');
    if (fits && !quote) return hit(a.start, a.end, 'unverified');
    // Relocate by the caller's quote, or else by sliding the old length over the text and
    // comparing checks.
    var found = [], len = quote ? quote.length : a.end - a.start, i;
    if (quote) {
      for (i = plain.indexOf(quote); i >= 0 && found.length < MAX_CANDIDATES; i = plain.indexOf(quote, i + 1)) found.push(i);
    } else if (a.check && len > 0 && (plain.length - len + 1) * len <= budget) {
      for (i = 0; i + len <= plain.length && found.length < MAX_CANDIDATES; i++) if (checkOf(plain, i, i + len) === a.check) found.push(i);
    }
    if (found.length === 1) return hit(found[0], found[0] + len, 'relocated');
    if (following && (quote || old != null)) {
      var f = follow(plain, { start: a.start, end: a.end, quote: quote, before: opts.before, after: opts.after }, { oldPlain: old });
      if (f.status === 'exact' || f.status === 'relocated' || f.status === 'approximate') {
        hit(f.start, f.end, f.status === 'approximate' ? 'approximate' : 'relocated');
        out.by = f.by; out.score = f.score;
        return out;
      }
      if (f.status === 'ambiguous') {
        out.status = 'ambiguous';
        out.candidates = f.candidates.map(function (c) { return { start: c.start, end: c.end, score: c.score, address: make(docHash, plain, c.start, c.end) }; });
        return out;
      }
      out.status = 'lost';
      if (f.closest) out.closest = { start: f.closest.start, end: f.closest.end, score: f.closest.score, text: plain.slice(f.closest.start, f.closest.end) };
      return out;
    }
    if (found.length > 1) {
      out.status = 'ambiguous';
      out.candidates = found.map(function (s) { return { start: s, end: s + len, address: make(docHash, plain, s, s + len) }; });
      return out;
    }
    out.status = inRange ? 'changed' : 'out-of-range';
    return out;
  }
  // Statuses where start/end name text in this document that a host can show.
  // approximate is shown too, but a person should look: the text there differs.
  function found(status) { return status === 'exact' || status === 'same-text' || status === 'relocated' || status === 'unverified' || status === 'approximate'; }

  // ------------------------------------------------------------ following edits
  // When a document is edited, an address, note or citation can follow its text:
  //   1. with the old text (oldPlain): a token diff maps old offsets to new ones;
  //   2. with the quote and a little context on each side (before/after): exact copies
  //      of the quote are ranked by context, and an edited quote is found approximately.
  // Statuses added by following: approximate (placed, but the text there differs from
  // the quote: show it and ask a person) and lost (no place is close enough).
  var CONTEXT = 32, MAX_EDITS = 1000, MAX_PAIRS = 400, MAX_HITS = 40;
  var ACCEPT_QUOTE = 0.5, ACCEPT_TOTAL = 0.6;

  // The text just around a range, to store next to an address or a quote.
  function context(plain, start, end, n) {
    plain = String(plain || ''); n = n == null ? CONTEXT : n;
    return { before: plain.slice(Math.max(0, start - n), start), after: plain.slice(end, end + n) };
  }

  // Tokens: runs of letters and digits (Latin, Hangul, CJK and the like), runs of white
  // space, and every other character alone. Lines when there are too many edits.
  function isWord(c) {
    return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 ||
      (c >= 0xC0 && c <= 0x24F) || (c >= 0x370 && c <= 0x52F) || (c >= 0x3040 && c <= 0x9FFF) ||
      (c >= 0xAC00 && c <= 0xD7A3) || (c >= 0xF900 && c <= 0xFAFF);
  }
  function isSpace(c) { return c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 0xA0 || c === 0x3000; }
  function tokens(s, byLine) {
    var starts = [], i = 0, n = s.length;
    while (i < n) {
      starts.push(i);
      if (byLine) { var nl = s.indexOf('\n', i); i = nl < 0 ? n : nl + 1; continue; }
      var c = s.charCodeAt(i), j = i + 1;
      if (isWord(c)) while (j < n && isWord(s.charCodeAt(j))) j++;
      else if (isSpace(c)) while (j < n && isSpace(s.charCodeAt(j))) j++;
      i = j;
    }
    return starts;
  }
  // Myers' diff over token ids; returns the matched token pairs, or null past maxD edits.
  function myers(a, b, maxD) {
    var n = a.length, m = b.length, L = Math.min(maxD, n + m), off = L + 1;
    var V = new Array(2 * L + 3), trace = [], d, k, x, y;
    for (k = 0; k < V.length; k++) V[k] = 0;
    for (d = 0; d <= L; d++) {
      trace.push(V.slice(off - d - 1, off + d + 2));
      for (k = -d; k <= d; k += 2) {
        x = (k === -d || (k !== d && V[off + k - 1] < V[off + k + 1])) ? V[off + k + 1] : V[off + k - 1] + 1;
        y = x - k;
        while (x < n && y < m && a[x] === b[y]) { x++; y++; }
        V[off + k] = x;
        if (x >= n && y >= m) return backtrack(trace, d, n, m);
      }
    }
    return null;
  }
  function backtrack(trace, D, n, m) {
    var pairs = [], x = n, y = m, d, k, prevK, prevX, prevY, T, at;
    for (d = D; d > 0; d--) {
      T = trace[d]; at = function (kk) { return T[kk + d + 1]; };
      k = x - y;
      prevK = (k === -d || (k !== d && at(k - 1) < at(k + 1))) ? k + 1 : k - 1;
      prevX = at(prevK); prevY = prevX - prevK;
      while (x > prevX && y > prevY) { x--; y--; pairs.push([x, y]); }
      x = prevX; y = prevY;
    }
    while (x > 0 && y > 0) { x--; y--; pairs.push([x, y]); }
    return pairs.reverse();
  }
  // Too many edits for Myers: keep the lines that appear once on each side, in an order
  // both sides share (longest increasing run), as fixed points.
  function patience(ia, ib) {
    var countA = {}, countB = {}, whereB = {}, i, cand = [];
    for (i = 0; i < ia.length; i++) countA[ia[i]] = (countA[ia[i]] || 0) + 1;
    for (i = 0; i < ib.length; i++) { countB[ib[i]] = (countB[ib[i]] || 0) + 1; whereB[ib[i]] = i; }
    for (i = 0; i < ia.length; i++) if (countA[ia[i]] === 1 && countB[ia[i]] === 1) cand.push([i, whereB[ia[i]]]);
    var tails = [], prev = [], k, lo, hi, mid;
    for (i = 0; i < cand.length; i++) {
      lo = 0; hi = tails.length;
      while (lo < hi) { mid = (lo + hi) >> 1; if (cand[tails[mid]][1] < cand[i][1]) lo = mid + 1; else hi = mid; }
      prev[i] = lo > 0 ? tails[lo - 1] : -1; tails[lo] = i;
    }
    var out = [];
    for (k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) out.push(cand[k]);
    return out.reverse();
  }
  function diffTokens(a, b, byLine) {
    var ta = tokens(a, byLine), tb = tokens(b, byLine), ids = {}, next = 0, ia = [], ib = [], i;
    function id(s, starts, j) {
      var t = s.slice(starts[j], j + 1 < starts.length ? starts[j + 1] : s.length);
      if (!Object.prototype.hasOwnProperty.call(ids, t)) ids[t] = next++;
      return ids[t];
    }
    for (i = 0; i < ta.length; i++) ia.push(id(a, ta, i));
    for (i = 0; i < tb.length; i++) ib.push(id(b, tb, i));
    var pairs = myers(ia, ib, MAX_EDITS);
    if (!pairs && byLine) pairs = patience(ia, ib);
    if (!pairs) return null;
    // Equal segments in character offsets.
    var segs = [], endA = function (j) { return j + 1 < ta.length ? ta[j + 1] : a.length; },
      endB = function (j) { return j + 1 < tb.length ? tb[j + 1] : b.length; };
    for (i = 0; i < pairs.length; i++) {
      var p = pairs[i], last = segs[segs.length - 1];
      if (last && last.oa === ta[p[0]] && last.ob === tb[p[1]]) { last.oa = endA(p[0]); last.ob = endB(p[1]); }
      else segs.push({ a: ta[p[0]], b: tb[p[1]], oa: endA(p[0]), ob: endB(p[1]) });
    }
    return segs;
  }
  // map(offset, side): where an old offset is now. Inside replaced text, a start goes to
  // the start of the replacement and an end to its end. exact tells whether the offset
  // sat in unchanged text.
  function diffMap(oldPlain, newPlain) {
    var a = String(oldPlain || ''), b = String(newPlain || ''), pre = 0, suf = 0;
    var lim = Math.min(a.length, b.length);
    while (pre < lim && a.charCodeAt(pre) === b.charCodeAt(pre)) pre++;
    while (suf < lim - pre && a.charCodeAt(a.length - 1 - suf) === b.charCodeAt(b.length - 1 - suf)) suf++;
    var ma = a.slice(pre, a.length - suf), mb = b.slice(pre, b.length - suf);
    var segs = (ma && mb) ? (diffTokens(ma, mb, false) || diffTokens(ma, mb, true) || []) : [];
    var eq = [{ a: 0, b: 0, oa: pre, ob: pre }];
    for (var i = 0; i < segs.length; i++) eq.push({ a: segs[i].a + pre, b: segs[i].b + pre, oa: segs[i].oa + pre, ob: segs[i].ob + pre });
    eq.push({ a: a.length - suf, b: b.length - suf, oa: a.length, ob: b.length });
    return function (o, side) {
      var j, s;
      if (o <= 0) return { offset: 0, exact: true };
      if (o >= a.length) return { offset: b.length, exact: true };
      // Unchanged text keeps its place: a start belongs to the character after it, an
      // end to the character before it.
      for (j = 0; j < eq.length; j++) {
        s = eq[j];
        if (s.oa > s.a && (side === 'end' ? (o > s.a && o <= s.oa) : (o >= s.a && o < s.oa))) return { offset: s.b + (o - s.a), exact: true };
      }
      for (j = 1; j < eq.length; j++)
        if (o >= eq[j - 1].oa && o <= eq[j].a) return { offset: side === 'end' ? eq[j].b : eq[j - 1].ob, exact: false };
      return { offset: Math.max(0, b.length - (a.length - o)), exact: false };
    };
  }

  // Similarity from 0 to 1: edit distance for short texts, bigram overlap for long ones.
  function similarity(x, y) {
    if (x === y) return 1;
    if (!x || !y) return 0;
    if (x.length <= 160 && y.length <= 160) {
      var prev = [], cur = [], i, j;
      for (j = 0; j <= y.length; j++) prev[j] = j;
      for (i = 1; i <= x.length; i++) {
        cur = [i];
        for (j = 1; j <= y.length; j++)
          cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x.charCodeAt(i - 1) === y.charCodeAt(j - 1) ? 0 : 1));
        prev = cur;
      }
      return 1 - prev[y.length] / Math.max(x.length, y.length);
    }
    var grams = {}, total = 0, hit = 0, g;
    for (i = 0; i + 1 < x.length; i++) { g = x.substr(i, 2); grams[g] = (grams[g] || 0) + 1; total++; }
    for (i = 0; i + 1 < y.length; i++) { g = y.substr(i, 2); total++; if (grams[g] > 0) { grams[g]--; hit++; } }
    return total ? 2 * hit / total : 0;
  }
  function hits(plain, probe, max) {
    var out = [];
    if (!probe) return out;
    for (var i = plain.indexOf(probe); i >= 0 && out.length < max; i = plain.indexOf(probe, i + 1)) out.push(i);
    return out;
  }
  // Score a candidate range against the quote and its old context.
  function score(plain, s, e, t) {
    var q = similarity(t.quote, plain.slice(s, e)), parts = 0, ctx = 0;
    if (t.before) { ctx += similarity(t.before, plain.slice(Math.max(0, s - t.before.length), s)); parts++; }
    if (t.after) { ctx += similarity(t.after, plain.slice(e, e + t.after.length)); parts++; }
    var total = parts ? 0.7 * q + 0.3 * ctx / parts : q;
    return { quote: q, context: parts ? ctx / parts : null, total: total };
  }

  // follow(plain, target, opts): find target {start, end, quote, before, after} in plain,
  // the new text. opts.oldPlain is the old text, if known. Returns {status, start, end,
  // score, by, candidates}; status is exact, relocated, ambiguous, approximate or lost.
  function follow(plain, target, opts) {
    plain = String(plain || ''); opts = opts || {};
    var t = { start: target.start, end: target.end, quote: target.quote || '', before: target.before || '', after: target.after || '' };
    var old = opts.oldPlain == null ? null : String(opts.oldPlain), mapped = null;
    if (old != null && isSafe(t.start) && isSafe(t.end) && t.end <= old.length) {
      if (!t.quote) t.quote = old.slice(t.start, t.end);
      if (!t.before && !t.after) { var c = context(old, t.start, t.end); t.before = c.before; t.after = c.after; }
      var map = diffMap(old, plain), ms = map(t.start, 'start'), me = map(t.end, 'end');
      mapped = { start: ms.offset, end: Math.max(ms.offset, me.offset), exact: ms.exact && me.exact };
    }
    var q = t.quote, near = mapped ? mapped.start : (isSafe(t.start) ? t.start : 0);
    if (mapped && plain.slice(mapped.start, mapped.end) === q && (q || mapped.exact))
      return result(mapped.start === t.start && mapped.end === t.end ? 'exact' : 'relocated', mapped.start, mapped.end, 1, 'diff');
    if (!q) return { status: 'lost' };
    // The quote, word for word.
    var same = hits(plain, q, MAX_CANDIDATES);
    if (same.length === 1) return result(same[0] === t.start ? 'exact' : 'relocated', same[0], same[0] + q.length, 1, 'quote');
    if (same.length > 1) {
      var ranked = same.map(function (s) { return { start: s, end: s + q.length, score: score(plain, s, s + q.length, t).total, distance: Math.abs(s - near) }; });
      ranked.sort(function (x, y) { return y.score - x.score || x.distance - y.distance; });
      var top = ranked[0], second = ranked[1];
      if ((t.before || t.after) && top.score - second.score >= 0.1) return result('relocated', top.start, top.end, top.score, 'context');
      return { status: 'ambiguous', candidates: ranked.map(function (r) { return { start: r.start, end: r.end, score: round(r.score) }; }) };
    }
    // The quote was edited: try ranges that start or end where the quote or its context did.
    var starts = [], ends = [], k, list, i, j;
    var probe = function (s, from) { return from ? s.slice(0, Math.min(k, s.length)) : s.slice(Math.max(0, s.length - k)); };
    var sizes = [16, 6, 3];
    for (var z = 0; z < sizes.length; z++) {
      k = sizes[z];
      if (q.length >= 4) {
        list = hits(plain, probe(q, true), MAX_HITS); for (i = 0; i < list.length; i++) starts.push(list[i]);
        list = hits(plain, probe(q, false), MAX_HITS); for (i = 0; i < list.length; i++) ends.push(list[i] + Math.min(k, q.length));
      }
      if (k < 6) continue;   // three letters of context match too much
      if (t.before.length >= 4) { var pb = probe(t.before, false); list = hits(plain, pb, MAX_HITS); for (i = 0; i < list.length; i++) starts.push(list[i] + pb.length); }
      if (t.after.length >= 4) { list = hits(plain, probe(t.after, true), MAX_HITS); for (i = 0; i < list.length; i++) ends.push(list[i]); }
    }
    var pairs = [], seen = {};
    var add = function (s, e) {
      if (s < 0 || e > plain.length || e <= s || pairs.length >= MAX_PAIRS) return;
      var key = s + ':' + e; if (seen[key]) return; seen[key] = 1; pairs.push([s, e]);
    };
    if (mapped) add(mapped.start, mapped.end);
    var span = 2 * q.length + 40;
    for (i = 0; i < starts.length; i++) {
      add(starts[i], starts[i] + q.length);
      for (j = 0; j < ends.length; j++) if (ends[j] > starts[i] && ends[j] - starts[i] <= span) add(starts[i], ends[j]);
    }
    for (j = 0; j < ends.length; j++) add(ends[j] - q.length, ends[j]);
    var best = null;
    for (i = 0; i < pairs.length; i++) {
      var sc = score(plain, pairs[i][0], pairs[i][1], t);
      var better = !best || sc.total > best.sc.total + 1e-9 ||
        (Math.abs(sc.total - best.sc.total) <= 1e-9 && Math.abs(pairs[i][0] - near) < Math.abs(best.s - near));
      if (better) best = { s: pairs[i][0], e: pairs[i][1], sc: sc };
    }
    if (best && best.sc.quote >= ACCEPT_QUOTE && best.sc.total >= ACCEPT_TOTAL)
      return result('approximate', best.s, best.e, best.sc.total, mapped && best.s === mapped.start && best.e === mapped.end ? 'diff' : 'context');
    var lost = { status: 'lost' };
    if (best && best.sc.total >= 0.4) lost.closest = { start: best.s, end: best.e, score: round(best.sc.total) };
    return lost;

    function result(status, s, e, sc, by) { return { status: status, start: s, end: e, score: round(sc), by: by }; }
  }
  function round(x) { return Math.round(x * 1000) / 1000; }

  // Urtzi.exe calls in with JSON (src/TextAddress.cs): one string in, one string out.
  function call(name, argsJson) {
    var a = JSON.parse(argsJson || '{}'), r;
    if (name === 'parse') r = parse(a.text) || { problem: problem(a.text) };
    else if (name === 'make') r = { address: make(a.doc, a.plain, a.start, a.end) };
    else if (name === 'resolve') r = resolve(a.plain, a.doc, a.address, { quote: a.quote, budget: a.budget, follow: a.follow,
      before: a.before, after: a.after, oldPlain: a.oldPlain }) || { problem: problem(a.address) };
    else if (name === 'follow') r = follow(a.plain, { start: a.start, end: a.end, quote: a.quote, before: a.before, after: a.after }, { oldPlain: a.oldPlain });
    else if (name === 'context') r = context(a.plain, a.start, a.end, a.n);
    else throw new Error('unknown address call: ' + name);
    return JSON.stringify(r);
  }

  var api = { ADDRESS: ADDRESS, RELOCATE_BUDGET: RELOCATE_BUDGET, parse: parse, problem: problem, make: make, link: link,
    check: checkOf, resolve: resolve, found: found, sha256: sha256, sha256Pure: sha256Pure, call: call,
    context: context, follow: follow, diffMap: diffMap, similarity: similarity };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziAddress = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
