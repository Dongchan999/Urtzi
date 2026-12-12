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
  // Returns null when the address cannot be read (problem() says why).
  function resolve(plain, docHash, address, opts) {
    var a = typeof address === 'object' && address ? address : parse(address);
    if (!a) return null;
    plain = String(plain || ''); opts = opts || {};
    var quote = opts.quote || null;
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
    if (found.length > 1) {
      out.status = 'ambiguous';
      out.candidates = found.map(function (s) { return { start: s, end: s + len, address: make(docHash, plain, s, s + len) }; });
      return out;
    }
    out.status = inRange ? 'changed' : 'out-of-range';
    return out;
  }
  // Statuses where start/end name text in this document that a host can show.
  function found(status) { return status === 'exact' || status === 'same-text' || status === 'relocated' || status === 'unverified'; }

  // Urtzi.exe calls in with JSON (src/TextAddress.cs): one string in, one string out.
  function call(name, argsJson) {
    var a = JSON.parse(argsJson || '{}'), r;
    if (name === 'parse') r = parse(a.text) || { problem: problem(a.text) };
    else if (name === 'make') r = { address: make(a.doc, a.plain, a.start, a.end) };
    else if (name === 'resolve') r = resolve(a.plain, a.doc, a.address, { quote: a.quote, budget: a.budget }) || { problem: problem(a.address) };
    else throw new Error('unknown address call: ' + name);
    return JSON.stringify(r);
  }

  var api = { ADDRESS: ADDRESS, RELOCATE_BUDGET: RELOCATE_BUDGET, parse: parse, problem: problem, make: make, link: link,
    check: checkOf, resolve: resolve, found: found, sha256: sha256, sha256Pure: sha256Pure, call: call };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziAddress = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
