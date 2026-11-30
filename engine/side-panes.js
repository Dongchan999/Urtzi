// Side panes beside a document. Pure functions over the reader's plain text, its headings
// and the reader worker's report, so the same document always gives the same panes.
//
//   UrtziSide.topics(plain, headings)          -> [{ label, words, sections, items:[{start,end,text,section}] }]
//   UrtziSide.panes(plain, headings, report, candidates)
//                                              -> { outline, topics, cards }
//
// Left pane: the outline (headings in order) and topics, paragraphs that talk about the
// same things grouped with the engine's kin grouping (kin-preprocess.js: shared words,
// Jaccard >= 0.28), wherever they are in the document.
// Right pane (the AI's column): local cards from the reader worker (date candidates and key
// sentences). The host adds the AI's citations and its proposed notes. Every card carries
// the source range it is about, so the host can place it beside that paragraph.
(function (root) {
  'use strict';
  var MAX_PARAGRAPHS = 800, MAX_TOPICS = 15, MAX_ITEMS = 12;

  function pad(n) { n = String(n); while (n.length < 5) n = '0' + n; return n; }
  function snippet(text, n) {
    text = String(text).replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    if (text.length <= n) return text;
    var cut = n - 1, last = text.charCodeAt(cut - 1);
    if (last >= 0xD800 && last <= 0xDBFF) cut--;
    return text.slice(0, cut) + '\u2026';
  }

  // Paragraphs of the reader's text (one per line), without headings and very short lines.
  function paragraphs(plain, headings) {
    var out = [], at = 0;
    String(plain || '').split('\n').forEach(function (line) {
      var start = at, end = at + line.length;
      at = end + 1;
      var lead = line.length - line.replace(/^\s+/, '').length, trail = line.length - line.replace(/\s+$/, '').length;
      var s = start + lead, e = end - trail;
      if (e - s < 25) return;
      for (var i = 0; i < headings.length; i++) if (headings[i].start < e && headings[i].end > s) return;
      out.push({ start: s, end: e, text: line.slice(lead, line.length - trail) });
    });
    return out;
  }
  function sectionAt(headings, offset) {
    var name = '';
    for (var i = 0; i < headings.length; i++) if (headings[i].start <= offset) name = headings[i].text; else break;
    return name;
  }

  function topics(plain, headings) {
    headings = (headings || []).slice().sort(function (a, b) { return a.start - b.start; });
    if (!root.UrtziKin) return [];
    var paras = paragraphs(plain, headings).slice(0, MAX_PARAGRAPHS);
    if (paras.length < 2) return [];
    var cards = paras.map(function (p, i) { return { id: 'p' + pad(i), text: p.text }; });
    var kin = root.UrtziKin.inferKin(cards), groups = {}, order = [];
    kin.forEach(function (c, i) {
      if (!c.kin) return;
      if (!groups[c.kin]) { groups[c.kin] = []; order.push(c.kin); }
      groups[c.kin].push(i);
    });
    var list = [];
    order.forEach(function (k) {
      var members = groups[k];
      if (members.length < 2) return;
      // Label: words shared by most members, first seen first.
      var seen = Object.create(null), first = Object.create(null), n = 0;
      members.forEach(function (i) {
        root.UrtziKin.terms(paras[i].text).forEach(function (w) {
          seen[w] = (seen[w] || 0) + 1;
          if (first[w] == null) first[w] = n++;
        });
      });
      var words = Object.keys(seen).filter(function (w) { return seen[w] >= 2; })
        .sort(function (a, b) { return seen[b] - seen[a] || first[a] - first[b]; }).slice(0, 3);
      var sections = [];
      var items = members.map(function (i) {
        var p = paras[i], section = sectionAt(headings, p.start);
        if (section && sections.indexOf(section) < 0) sections.push(section);
        return { start: p.start, end: p.end, text: snippet(p.text, 70), section: section };
      });
      list.push({ label: words.join(' · ') || snippet(paras[members[0]].text, 20), words: words, sections: sections,
        count: items.length, items: items.slice(0, MAX_ITEMS), first: items[0].start });
    });
    list.sort(function (a, b) { return b.count - a.count || a.first - b.first; });
    return list.slice(0, MAX_TOPICS);
  }

  // Local cards for the right pane: date candidates (planner) and key sentences (reader worker).
  // Only dates still ahead are offered for the schedule: a past date in a document is a fact
  // (a history article is full of them), not something to be reminded of.
  function cards(plain, report, candidates) {
    var out = [];
    (candidates || []).forEach(function (c, i) {
      if (!c || !c.from || c.past) return;
      out.push({ kind: 'date', index: i, start: c.from.start, end: c.from.end, title: c.title || '', when: c.start || '',
        quote: c.quote || '' });
    });
    ((report && report.sentences) || []).forEach(function (s) {
      out.push({ kind: 'key', start: s.start, end: s.end, text: snippet(s.text, 160) });
    });
    out.sort(function (a, b) { return a.start - b.start || (a.kind < b.kind ? -1 : 1); });
    return out;
  }

  function panes(plain, headings, report, candidates) {
    headings = (headings || []).slice().sort(function (a, b) { return a.start - b.start; });
    return {
      schema: 'urtzi.panes/1',
      outline: headings.map(function (h) { return { level: h.level, text: snippet(h.text, 80), start: h.start, end: h.end }; }),
      topics: topics(plain, headings),
      cards: cards(plain, report, candidates),
    };
  }

  var api = { panes: panes, topics: topics, cards: cards, paragraphs: paragraphs };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziSide = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
