// Urtzi reader worker: a small, deterministic reader that runs on this PC with no AI.
// It reads a document's text once and reports what a larger AI (or the person) should
// look at first: key sentences, key words, dates, amounts and figures, and headings,
// each with its source offsets so every finding can be cited and checked.
//
//   UrtziReader.report(text, { headings:[{level,text,start,end}], sentences:5, words:12, maxChars })
//     -> { schema:'urtzi.report/1', worker:{name,version}, characters, truncated,
//          headings, sentences:[{start,end,text,score}], keywords:[{word,count,first}],
//          dates:[{start,end,text,iso?}], figures:[{start,end,text,kind}], notes:[] }
//
// The same file runs in Node (command line, MCP) and in Windows' Chakra (the app), so
// it uses only plain ES5-level JavaScript and no host functions. Nothing here is
// learned or random: the same text always gives the same report.
(function (root) {
  'use strict';
  var VERSION = '1';
  // Korean particles and endings stripped from the end of a word (longest first), and
  // short words that carry little meaning. Kept small on purpose.
  var JOSA = ['으로부터', '에서부터', '이라고', '에게서', '한테서', '으로서', '으로써', '이라는', '이지만', '입니다', '습니다',
    '에서는', '에서도', '에게는', '부터는', '까지는', '이었다', '였다', '이다', '에서', '에게', '한테', '으로', '부터', '까지', '처럼', '보다',
    '라고', '라는', '이나', '이며', '하고', '에는', '에도', '와는', '과는', '은', '는', '이', '가', '을', '를', '에', '의', '로', '와', '과',
    '도', '만', '나', '요', '고', '며', '다'];
  var SHORT_OK = { '을': true, '를': true, '은': true, '는': true, '이': true, '가': true };
  var STOP = {};
  ('그리고 그러나 하지만 그래서 또는 또한 및 등 것 수 이 그 저 이런 그런 저런 있는 없는 있다 없다 하는 했다 한다 하다 된다 되는 되었다 '
    + '우리 저희 너무 매우 정말 더 덜 아주 모든 각 어떤 무엇 어디 언제 왜 어떻게 때 중 위 아래 안 밖 경우 대한 대해 통해 위해 따라 '
    + 'the a an and or but of to in on at for with by from as is are was were be been it this that these those not no yes '
    + 'we you he she they i our your their its can will would should could may might do does did has have had')
    .split(' ').forEach(function (w) { STOP[w] = true; });

  function stem(word) {
    var w = word.toLowerCase();
    if (/^[a-z0-9][a-z0-9'\-]*$/.test(w)) return w.replace(/'s$/, '');
    for (var i = 0; i < JOSA.length; i++) {
      var j = JOSA[i];
      if (w.slice(-j.length) !== j) continue;
      // A one-letter particle is stripped from a two-letter word only when it cannot be
      // the word's own last syllable often (회의 keeps 의; 빛을 becomes 빛).
      if (w.length > j.length + 1 || (w.length === 2 && SHORT_OK[j])) return w.slice(0, -j.length);
    }
    return w;
  }
  // Words: runs of Hangul, Latin letters or digits. Offsets are UTF-16 positions.
  var WORD = /[가-힣]+|[A-Za-z][A-Za-z0-9'\-]*|[0-9]+(?:[.,][0-9]+)*/g;
  function words(text, from, to) {
    var out = [], m;
    WORD.lastIndex = from || 0;
    while ((m = WORD.exec(text)) && (to == null || m.index < to)) out.push({ raw: m[0], start: m.index, key: stem(m[0]) });
    return out;
  }
  // One-syllable Korean words (빛, 책, 창) count, but only if they recur (see below).
  function meaningful(key) { return (key.length >= 2 || /^[가-힣]$/.test(key)) && !STOP[key] && !/^[0-9.,]+$/.test(key); }

  // Sentences end at . ? ! 。 (not inside numbers like 3.5) or at a line break.
  function sentences(text) {
    var out = [], start = 0, i;
    function push(end) {
      var s = start, e = end;
      while (s < e && /\s/.test(text[s])) s++;
      while (e > s && /\s/.test(text[e - 1])) e--;
      if (e > s) out.push({ start: s, end: e });
      start = end;
    }
    for (i = 0; i < text.length; i++) {
      var c = text[i];
      if (c === '\n') push(i + 1);
      else if ((c === '.' || c === '?' || c === '!' || c === '。') && !(c === '.' && /[0-9]/.test(text[i - 1] || '') && /[0-9]/.test(text[i + 1] || ''))) {
        while (i + 1 < text.length && /["'”’)\]]/.test(text[i + 1])) i++;
        push(i + 1);
      }
    }
    push(text.length);
    return out;
  }

  // Dates: 2026년 11월 29일, 2026-11-29 / 2026.11.29 / 2026/11/29, 11월 29일, 오후 3시 30분, 3:30.
  var DATES = [
    { re: /([12][0-9]{3})\s*년\s*([01]?[0-9])\s*월\s*([0-3]?[0-9])\s*일/g, iso: function (m) { return ymd(m[1], m[2], m[3]); } },
    { re: /\b([12][0-9]{3})[-.\/]([01]?[0-9])[-.\/]([0-3]?[0-9])\b/g, iso: function (m) { return ymd(m[1], m[2], m[3]); } },
    { re: /([12][0-9]{3})\s*년\s*([01]?[0-9])\s*월/g, iso: function (m) { return ok(m[1], m[2], 1) ? m[1] + '-' + pad(m[2]) : null; } },
    { re: /([12][0-9]{3})\s*년(?!\s*[0-9])/g, iso: function (m) { return m[1]; } },
    { re: /(?:^|[^0-9])([01]?[0-9])\s*월\s*([0-3]?[0-9])\s*일/g, iso: null, inner: true },
    { re: /(?:오전|오후|새벽|저녁|밤)\s*[0-9]{1,2}\s*시(?:\s*[0-9]{1,2}\s*분)?|[0-9]{1,2}\s*시\s*[0-9]{1,2}\s*분|\b[0-2]?[0-9]:[0-5][0-9]\b/g, iso: null },
    { re: /(?:오늘|내일|모레|어제|그제|이번\s*주|다음\s*주|지난\s*주|이번\s*달|다음\s*달|지난\s*달|올해|내년|작년)/g, iso: null, relative: true },
  ];
  function pad(n) { n = String(+n); return n.length < 2 ? '0' + n : n; }
  function ok(y, m, d) { y = +y; m = +m; d = +d; if (m < 1 || m > 12 || d < 1) return false; var days = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; return d <= days[m - 1]; }
  function ymd(y, m, d) { return ok(y, m, d) ? y + '-' + pad(m) + '-' + pad(d) : null; }
  // Figures: money, percentages, and numbers with a unit.
  var FIGURES = [
    { kind: 'money', re: /(?:[$₩€£¥]\s?[0-9][0-9,]*(?:\.[0-9]+)?(?:\s?(?:만|억|조|천|백만|million|billion|M|B|K))?)|(?:[0-9][0-9,]*(?:\.[0-9]+)?\s?(?:조|억|만|천)?\s?(?:원|달러|엔|유로|위안|USD|KRW|EUR|JPY))/g },
    { kind: 'percent', re: /[+−-]?[0-9]+(?:\.[0-9]+)?\s?(?:%[pP]|%|퍼센트|％|포인트)/g },
    { kind: 'quantity', re: /[0-9][0-9,]*(?:\.[0-9]+)?\s?(?:만|억|조|천)?\s?(?:명|개|건|곳|대|장|권|쪽|페이지|회|번|배|년|개월|주|일|시간|분|초|km|kg|m|cm|mm|g|t|GB|MB|KB|TB)(?![A-Za-z0-9])(?!(?:예|단|원|학|소|본|부|칭|시|기|지|화|면|령))/g },   // a particle may follow (명이다, 명으로); not a longer word (명예, 대학, 일본)
  ];

  function scan(text, list, limit, kindOf) {
    var out = [], taken = [];
    list.forEach(function (p) {
      p.re.lastIndex = 0;
      var m;
      while ((m = p.re.exec(text)) && out.length < limit * 4) {
        var s = m.index, t = m[0];
        if (p.inner) { var lead = t.search(/[0-9]/); s += lead; t = t.slice(lead); }
        var e = s + t.length;
        if (taken.some(function (r) { return s < r[1] && e > r[0]; })) continue;   // earlier, more specific patterns win
        taken.push([s, e]);
        var item = { start: s, end: e, text: t };
        if (kindOf) kindOf(item, p, m);
        out.push(item);
        if (m[0].length === 0) p.re.lastIndex++;
      }
    });
    out.sort(function (a, b) { return a.start - b.start; });
    return out.slice(0, limit);
  }

  function report(text, opts) {
    opts = opts || {};
    text = String(text || '');
    var maxChars = opts.maxChars || 400000, notes = [];
    var truncated = text.length > maxChars;
    if (truncated) { text = text.slice(0, maxChars); notes.push('only the first ' + maxChars + ' characters were read'); }
    var headings = (opts.headings || []).filter(function (h) { return h && h.end <= text.length; });

    // Key words: frequency of the stemmed word, with a bonus for words that appear in headings.
    var all = words(text), count = {}, first = {}, shown = {};
    all.forEach(function (w) {
      if (!meaningful(w.key)) return;
      count[w.key] = (count[w.key] || 0) + 1;
      if (first[w.key] == null) { first[w.key] = w.start; shown[w.key] = w.key; }
    });
    var inHeading = {};
    headings.forEach(function (h) { words(text, h.start, h.end).forEach(function (w) { if (meaningful(w.key)) inHeading[w.key] = true; }); });
    var weight = {};
    Object.keys(count).forEach(function (k) { weight[k] = count[k] * (inHeading[k] ? 2 : 1); });
    var keys = Object.keys(weight).filter(function (k) { return k.length === 1 ? count[k] >= 3 : count[k] >= 2 || inHeading[k]; })
      .sort(function (a, b) { return weight[b] - weight[a] || first[a] - first[b]; })
      .slice(0, opts.words || 12);
    var top = {};
    keys.forEach(function (k, i) { top[k] = (keys.length - i) / keys.length; });

    var dates = scan(text, DATES, opts.dates || 20, function (item, p, m) {
      var iso = p.iso ? p.iso(m) : null;
      if (iso) item.iso = iso;
      if (p.relative) item.relative = true;
    });
    // A figure inside a date ("2026년", "3일") is part of the date, not a quantity.
    var figures = scan(text, FIGURES, (opts.figures || 20) * 2, function (item, p) { item.kind = p.kind; })
      .filter(function (f) { return !dates.some(function (d) { return f.start < d.end && f.end > d.start; }); }).slice(0, opts.figures || 20);

    // Key sentences: the sum of their key-word weights over the square root of their
    // length, with bonuses for opening a paragraph and for holding dates or figures;
    // returned in reading order.
    var sents = sentences(text).filter(function (s) { return s.end - s.start >= 8; });
    var afterHeading = {};
    headings.forEach(function (h) { afterHeading[h.end] = true; });
    var scored = sents.map(function (s, i) {
      var ws = words(text, s.start, s.end), sum = 0, seen = {};
      ws.forEach(function (w) { if (top[w.key] && !seen[w.key]) { sum += top[w.key]; seen[w.key] = true; } });
      var len = Math.max(1, ws.length);
      var opens = s.start === 0 || text[s.start - 1] === '\n' || /\n\s*$/.test(text.slice(Math.max(0, s.start - 3), s.start));
      var isHeading = headings.some(function (h) { return h.start <= s.start && s.end <= h.end + 1; });
      // Sentences that carry a date or a figure are usually the ones people need again.
      var facts = dates.concat(figures).filter(function (f) { return f.start >= s.start && f.end <= s.end; }).length;
      var score = isHeading ? 0 : sum / Math.sqrt(len) + (opens ? 0.15 : 0) + (i === 0 ? 0.1 : 0) + Math.min(0.3, facts * 0.1);
      return { start: s.start, end: s.end, score: Math.round(score * 1000) / 1000 };
    });
    var picked = scored.slice().sort(function (a, b) { return b.score - a.score || a.start - b.start; })
      .filter(function (s) { return s.score > 0; }).slice(0, opts.sentences || 5)
      .sort(function (a, b) { return a.start - b.start; })
      .map(function (s) { return { start: s.start, end: s.end, text: text.slice(s.start, s.end), score: s.score }; });

    if (!picked.length && text.trim()) notes.push('no sentence stood out; the text may be a list, a table or very short');
    return {
      schema: 'urtzi.report/1', worker: { name: 'urtzi-reader', version: VERSION },
      characters: text.length, truncated: truncated,
      headings: headings.map(function (h) { return { level: h.level, text: h.text, start: h.start, end: h.end }; }),
      sentences: picked,
      keywords: keys.map(function (k) { return { word: shown[k], count: count[k], first: first[k] }; }),
      dates: dates, figures: figures, notes: notes,
    };
  }

  var api = { version: VERSION, report: report, stem: stem, sentences: sentences };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziReader = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
