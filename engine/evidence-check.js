// Evidence check for AI answers: for every sentence of an answer about a document, which
// character ranges of the document support it, and which sentences have no support there.
// It runs on this PC with no AI and sends nothing anywhere, so it can check an answer from
// any provider against any document the person has open, whatever that document's grade.
//
//   UrtziEvidence.check(answer, plain, { supported:0.6, weak:0.35, maxSources:3, docHash })
//     -> { schema:'urtzi.evidence/1', checker:{name,version,method}, characters, truncated,
//          counts:{sentences, supported, weak, unsupported, skipped},
//          sentences:[{ index, start, end, text, status, score, reasons:[],
//                       sources:[{start,end,text,score,how}], cited:[{start,end,ok}],
//                       numbers:{found:[],missing:[]}, quotes:{found:[],missing:[]} }] }
//
// status: supported (the document says it), weak (part of it is there, or a number or a
// quotation in it is not), unsupported (nothing in the document matches it), skipped (too
// short to be a claim, a question, or a line that only leads into a list).
// start/end of a sentence are UTF-16 offsets in the answer; start/end of a source are
// UTF-16 offsets in the document's text, the same offsets 〔start-end〕 citations and
// urtzi:// addresses use. how: cited (a range the answer cited that holds the sentence),
// quote (a quotation in the sentence found word for word) or match (found by the check).
//
// How it matches: letters and digits only (spaces, punctuation and case ignored), cut into
// two-character pieces, so Korean particles and spacing change little. Each piece weighs
// more the rarer it is in the document. A sentence's score is the weight of its pieces found
// in its sources over the weight of all its pieces; up to maxSources document sentences are
// taken, each only if it adds something. Numbers must also appear in the sources as written.
// This finds copied and lightly reworded claims; a claim reworded completely, or a
// conclusion drawn from several places, can look weak or unsupported. It never says that a
// sentence is true, only where the document says the same.
//
// The same file runs in Node (command line, MCP) and in Windows' Chakra (the app), so it is
// plain ES5 and uses no host functions. The same answer and text always give the same result.
(function (root) {
  'use strict';
  var VERSION = '1', MAX_CHARS = 2000000, MAX_SENTENCES = 400, MAX_SENTENCE_CHARS = 2000;
  var LETTER = /[0-9A-Za-zÀ-ɏͰ-ϿЀ-ӿ぀-ヿ㐀-䶿一-鿿가-힣]/;
  var CITE = /〔\s*(\d{1,9})\s*[-–]\s*(\d{1,9})\s*〕/g;
  var ADDRESS = /urtzi:\/\/([0-9a-f]{16})\/(\d{1,9})-(\d{1,9})(?:~[0-9a-f]{8})?/g;
  var NUMBER = /[0-9]+(?:[.,][0-9]+)*/g;
  // Pieces of polite and plain sentence endings (습니다, 했어요, 되었다): an answer and its
  // document often end their sentences differently, so these weigh little.
  var LIGHT = {};
  '니다 습니 합니 했습 입니 됩니 었습 였습 있습 없습 겠습 십시 세요 어요 아요 해요 에요 예요 이에 니까 하였 되었 였다 었다 했다 한다 된다'
    .split(' ').forEach(function (g) { LIGHT[g] = true; });
  var OPEN = { '“': '”', '「': '」', '『': '』', '‘': '’', '《': '》' };

  // Letters and digits of text[from, to), lower-cased, with the offset of each.
  function keyOf(text, from, to) {
    var chars = [], at = [];
    for (var i = from; i < to; i++) {
      var c = text.charAt(i);
      if (!LETTER.test(c)) continue;
      chars.push(c.toLowerCase()); at.push(i);
    }
    return { key: chars.join(''), at: at };
  }
  function grams(key) {
    var seen = {}, out = [];
    for (var i = 0; i + 2 <= key.length; i++) {
      var g = key.substr(i, 2);
      if (!seen[g]) { seen[g] = true; out.push(g); }
    }
    if (!out.length && key.length === 1) out.push(key);
    return out;
  }

  // Sentences of the document: at . ? ! 。 (not inside 3.5) and at line breaks.
  function units(text) {
    var out = [], start = 0;
    function push(end) {
      var s = start, e = end;
      while (s < e && /\s/.test(text.charAt(s))) s++;
      while (e > s && /\s/.test(text.charAt(e - 1))) e--;
      if (e > s) out.push({ start: s, end: e });
      start = end;
    }
    for (var i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (c === '\n') push(i + 1);
      else if ((c === '.' || c === '?' || c === '!' || c === '。') && !(c === '.' && /[0-9]/.test(text.charAt(i - 1)) && /[0-9]/.test(text.charAt(i + 1)))) {
        while (i + 1 < text.length && /["'”’)\]」』]/.test(text.charAt(i + 1))) i++;
        push(i + 1);
      }
    }
    push(text.length);
    return out;
  }

  // Sentences of the answer. A quotation keeps its sentence together, and citations that
  // follow a sentence's full stop (". 〔12-40〕") belong to that sentence.
  function answerSentences(answer) {
    var out = [], lineStart = 0;
    var lines = answer.split('\n');
    for (var l = 0; l < lines.length; l++) {
      var line = lines[l], start = 0, close = null, straight = false;
      var pieces = [];
      for (var i = 0; i < line.length; i++) {
        var c = line.charAt(i);
        if (close) { if (c === close) close = null; continue; }
        if (OPEN[c]) { close = OPEN[c]; continue; }
        if (c === '"') { straight = !straight; continue; }
        if (straight) continue;
        if ((c === '.' || c === '?' || c === '!' || c === '。') && !(c === '.' && /[0-9]/.test(line.charAt(i - 1)) && /[0-9]/.test(line.charAt(i + 1)))) {
          var j = i + 1;
          while (j < line.length && /["'”’)\]」』]/.test(line.charAt(j))) j++;
          var rest = line.slice(j), m = /^(?:\s*〔\s*\d{1,9}\s*[-–]\s*\d{1,9}\s*〕)+/.exec(rest);
          if (m) j += m[0].length;
          if (j < line.length && !/\s/.test(line.charAt(j))) continue;   // 3.5, e.g., a.b
          pieces.push([start, j]); start = j; i = j - 1;
        }
      }
      pieces.push([start, line.length]);
      for (var p = 0; p < pieces.length; p++) {
        var s = pieces[p][0], e = pieces[p][1];
        while (s < e && /\s/.test(line.charAt(s))) s++;
        while (e > s && /\s/.test(line.charAt(e - 1))) e--;
        if (e <= s) continue;
        // a piece that is only citations goes with the sentence before it
        if (/^(?:\s*〔\s*\d{1,9}\s*[-–]\s*\d{1,9}\s*〕)+$/.test(line.slice(s, e)) && out.length && out[out.length - 1].line === l) {
          out[out.length - 1].end = lineStart + e; continue;
        }
        out.push({ start: lineStart + s, end: lineStart + e, line: l });
      }
      lineStart += line.length + 1;
    }
    return out;
  }

  // The claim of a sentence: without citations, addresses and list or emphasis marks.
  function claimOf(text) {
    return text.replace(CITE, ' ').replace(ADDRESS, ' ')
      .replace(/^\s*(?:[#>]+\s*|[-*•·]\s+|\(?[0-9]{1,3}[.)]\s+|\(?[a-zA-Z가-하][.)]\s+)+/, '')
      .replace(/\*\*|__|`/g, '');
  }
  function numbersOf(text) {
    var out = [], seen = {}, m;
    NUMBER.lastIndex = 0;
    while ((m = NUMBER.exec(text))) {
      var n = m[0].replace(/,/g, '').replace(/\.$/, '');
      if (!seen[n]) { seen[n] = true; out.push(n); }
    }
    return out;
  }
  function quotesOf(text) {
    var out = [], re = /“([^”]{4,400})”|「([^」]{4,400})」|『([^』]{4,400})』|"([^"]{4,400})"/g, m;
    while ((m = re.exec(text))) out.push(m[1] || m[2] || m[3] || m[4]);
    return out;
  }
  // A quotation in the document: exactly, or with spaces and line breaks differing.
  function findQuote(plain, quote) {
    quote = quote.replace(/^\s+|\s+$/g, '');
    if (quote.length < 2) return null;
    var i = plain.indexOf(quote);
    if (i >= 0) return { start: i, end: i + quote.length };
    var words = quote.split(/\s+/).filter(Boolean).map(function (w) { return w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); });
    if (!words.length) return null;
    var m = new RegExp(words.join('\\s+')).exec(plain);
    return m ? { start: m.index, end: m.index + m[0].length } : null;
  }

  // The document's index: its sentences, their letters, and which sentences hold each piece.
  function index(plain) {
    var list = units(plain), keys = [], postings = {};
    for (var u = 0; u < list.length; u++) {
      var k = keyOf(plain, list[u].start, list[u].end).key;
      keys.push(k);
      var gs = grams(k);
      for (var g = 0; g < gs.length; g++) {
        var p = postings[gs[g]];
        if (p) p.push(u); else postings[gs[g]] = [u];
      }
    }
    return { units: list, keys: keys, postings: postings, n: Math.max(1, list.length) };
  }
  function weightOf(ix, g) {
    var p = ix.postings[g];
    return Math.log(1 + ix.n / (p ? p.length : 1)) * (LIGHT[g] ? 0.15 : 1);
  }
  function coverage(gs, ws, key) {
    var have = 0, all = 0;
    for (var i = 0; i < gs.length; i++) { all += ws[i]; if (key.indexOf(gs[i]) >= 0) have += ws[i]; }
    return all ? have / all : 0;
  }
  // Units that overlap [start, end), joined: the text a cited range stands in.
  function unitsOver(ix, start, end) {
    var out = [];
    for (var u = 0; u < ix.units.length; u++) {
      var x = ix.units[u];
      if (x.end > start && x.start < end) out.push(u);
      else if (x.start >= end) break;
    }
    return out;
  }
  function round(x) { return Math.round(x * 1000) / 1000; }
  function snippet(text, n) {
    text = String(text).replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    if (text.length <= n) return text;
    var cut = n - 1, last = text.charCodeAt(cut - 1);
    if (last >= 0xD800 && last <= 0xDBFF) cut--;
    return text.slice(0, cut) + '…';
  }

  function check(answer, plain, opts) {
    opts = opts || {};
    answer = String(answer == null ? '' : answer).replace(/\r\n?/g, '\n');
    plain = String(plain == null ? '' : plain);
    var truncated = plain.length > MAX_CHARS;
    var text = truncated ? plain.slice(0, MAX_CHARS) : plain;
    var SUPPORTED = opts.supported == null ? 0.6 : +opts.supported, WEAK = opts.weak == null ? 0.35 : +opts.weak;
    var MAX_SOURCES = Math.max(1, Math.min(5, opts.maxSources || 3));
    var ix = index(text);
    var counts = { sentences: 0, supported: 0, weak: 0, unsupported: 0, skipped: 0 };
    var found = answerSentences(answer), out = [];
    if (found.length > MAX_SENTENCES) { found = found.slice(0, MAX_SENTENCES); }

    for (var si = 0; si < found.length; si++) {
      var sen = found[si], raw = answer.slice(sen.start, sen.end);
      var item = { index: si, start: sen.start, end: sen.end, text: raw, status: 'skipped', score: 0, reasons: [],
        sources: [], cited: [], numbers: { found: [], missing: [] }, quotes: { found: [], missing: [] } };
      out.push(item); counts.sentences++;
      var claim = claimOf(raw.length > MAX_SENTENCE_CHARS ? raw.slice(0, MAX_SENTENCE_CHARS) : raw);
      var key = keyOf(claim, 0, claim.length).key, trimmed = claim.replace(/\s+$/, '');

      // ranges the answer cites in this sentence
      var cites = [], m;
      CITE.lastIndex = 0;
      while ((m = CITE.exec(raw))) cites.push({ start: +m[1], end: +m[2] });
      ADDRESS.lastIndex = 0;
      while ((m = ADDRESS.exec(raw))) cites.push({ start: +m[2], end: +m[3], doc: m[1] });

      if (/[?？]$/.test(trimmed)) { item.reasons.push('question'); counts.skipped++; continue; }
      if (/[:：]$/.test(trimmed)) { item.reasons.push('lead-in'); counts.skipped++; continue; }
      if (key.length < 8 && !/[0-9]/.test(key)) { item.reasons.push('short'); counts.skipped++; continue; }

      var gs = grams(key), ws = [], total = 0;
      for (var g = 0; g < gs.length; g++) { ws.push(weightOf(ix, gs[g])); total += ws[g]; }

      // candidates: every document sentence that shares a piece, by shared weight
      var score = {}, ids = [];
      for (g = 0; g < gs.length; g++) {
        var p = ix.postings[gs[g]];
        if (!p) continue;
        for (var q = 0; q < p.length; q++) {
          if (score[p[q]] == null) { score[p[q]] = 0; ids.push(p[q]); }
          score[p[q]] += ws[g];
        }
      }
      ids.sort(function (a, b) { return score[b] - score[a] || a - b; });
      ids = ids.slice(0, 30);

      // greedy: the best sentence, then those that add the most of what is still missing
      var covered = [], have = 0, chosen = [];
      for (g = 0; g < gs.length; g++) covered.push(false);
      while (chosen.length < MAX_SOURCES) {
        var best = -1, gain = 0;
        for (var c = 0; c < ids.length; c++) {
          if (chosen.indexOf(ids[c]) >= 0) continue;
          var k2 = ix.keys[ids[c]], add = 0;
          for (g = 0; g < gs.length; g++) if (!covered[g] && k2.indexOf(gs[g]) >= 0) add += ws[g];
          if (add > gain) { gain = add; best = ids[c]; }
        }
        if (best < 0 || gain < (chosen.length ? 0.15 : 0.05) * total) break;
        chosen.push(best);
        var kb = ix.keys[best];
        for (g = 0; g < gs.length; g++) if (!covered[g] && kb.indexOf(gs[g]) >= 0) { covered[g] = true; have += ws[g]; }
      }
      var matchScore = total ? have / total : 0;

      // cited ranges: do they hold the sentence?
      var citedSources = [], citedBest = 0;
      for (var ci = 0; ci < cites.length; ci++) {
        var cr = cites[ci], ok = false, cs = 0;
        if (cr.doc && opts.docHash && String(opts.docHash).slice(0, 16) !== cr.doc) {
          item.cited.push({ start: cr.start, end: cr.end, ok: false, why: 'other-document' }); continue;
        }
        if (cr.end > cr.start && cr.end <= text.length) {
          var over = unitsOver(ix, cr.start, cr.end), joined = '';
          for (var o = 0; o < over.length; o++) joined += ix.keys[over[o]];
          joined += keyOf(text, cr.start, cr.end).key;
          cs = coverage(gs, ws, joined);
          ok = cs >= WEAK || (matchScore > 0 && cs >= 0.8 * matchScore);
        }
        item.cited.push({ start: cr.start, end: cr.end, ok: ok, score: round(cs) });
        if (ok) { citedSources.push({ start: cr.start, end: cr.end, text: snippet(text.slice(cr.start, cr.end), 300), score: round(cs), how: 'cited' }); citedBest = Math.max(citedBest, cs); }
      }

      // quotations in the sentence must be in the document word for word
      var quoteSources = [], qs = quotesOf(claim);
      for (var qi = 0; qi < qs.length; qi++) {
        var at = findQuote(text, qs[qi]);
        if (at) { item.quotes.found.push(qs[qi]); quoteSources.push({ start: at.start, end: at.end, text: snippet(text.slice(at.start, at.end), 300), score: 1, how: 'quote' }); }
        else item.quotes.missing.push(qs[qi]);
      }

      var sources = citedSources.concat(quoteSources);
      for (c = 0; c < chosen.length; c++) {
        var u = ix.units[chosen[c]], dup = false;
        for (var d = 0; d < sources.length; d++) if (sources[d].start < u.end && sources[d].end > u.start) dup = true;
        if (!dup) sources.push({ start: u.start, end: u.end, text: snippet(text.slice(u.start, u.end), 300),
          score: round(coverage(gs, ws, ix.keys[chosen[c]])), how: 'match' });
      }
      var best2 = Math.max(matchScore, citedBest);
      if (quoteSources.length && !item.quotes.missing.length && quoteSources[0].end - quoteSources[0].start >= key.length * 0.6) best2 = Math.max(best2, 1);
      item.score = round(best2);

      // numbers in the sentence must be in its sources as written
      var nums = numbersOf(claim);
      if (nums.length) {
        var pool = {};
        for (d = 0; d < sources.length; d++) {
          // the sentences just before and after a source count too: a heading like "06시 12분"
          // or "그해 매출은 12억 원이다." often carries the figure of the sentence beside it
          var near = unitsOver(ix, sources[d].start, Math.max(sources[d].end, sources[d].start + 1)), from = sources[d].start, to = sources[d].end;
          if (near.length) {
            var first = Math.max(0, near[0] - 1), last = Math.min(ix.units.length - 1, near[near.length - 1] + 1);
            from = Math.min(from, ix.units[first].start); to = Math.max(to, ix.units[last].end);
          }
          var ns = numbersOf(text.slice(from, to));
          for (var x = 0; x < ns.length; x++) pool[ns[x]] = true;
        }
        for (x = 0; x < nums.length; x++) (pool[nums[x]] ? item.numbers.found : item.numbers.missing).push(nums[x]);
      }

      var status = best2 >= SUPPORTED ? 'supported' : best2 >= WEAK ? 'weak' : 'unsupported';
      // reworded, but every figure in it stands in the sources it matched
      if (status === 'weak' && nums.length && !item.numbers.missing.length && best2 >= (SUPPORTED + WEAK) / 2) status = 'supported';
      if (status === 'unsupported') item.reasons.push(best2 > 0 ? 'little-match' : 'no-match');
      else if (status === 'weak') item.reasons.push('partial-match');
      if (item.numbers.missing.length) { item.reasons.push('number-not-in-source'); if (status === 'supported') status = 'weak'; }
      if (item.quotes.missing.length) { item.reasons.push('quote-not-found'); if (status === 'supported') status = 'weak'; }
      // a citation that points elsewhere sends the reader to the wrong place
      if (item.cited.some(function (x) { return !x.ok; })) { item.reasons.push('citation-off'); if (status === 'supported' && !citedSources.length) status = 'weak'; }
      if (status === 'unsupported') sources = sources.filter(function (s) { return s.how !== 'match'; });
      item.status = status;
      item.sources = sources;
      counts[status]++;
    }
    return { schema: 'urtzi.evidence/1',
      checker: { name: 'urtzi-evidence', version: VERSION, method: 'two-character pieces weighted by rarity; no AI' },
      characters: plain.length, truncated: truncated, thresholds: { supported: SUPPORTED, weak: WEAK },
      counts: counts, sentences: out };
  }

  var api = { version: VERSION, check: check, answerSentences: answerSentences };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziEvidence = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
