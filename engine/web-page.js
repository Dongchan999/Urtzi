// Urtzi static web page preparation, shared by Node (cli/web.js) and Windows' Chakra (the
// app): scripts and inline handlers removed, links made absolute, and, when the page marks
// its main content with <main> or <article>, only that part kept. Plain ES5; the host
// passes resolve(href) because Chakra has no URL class.
//
//   UrtziWeb.prepare(html, scope, resolve) -> { html, scope: 'main'|'article'|'page', title }
//   UrtziWeb.headings(doc)                 -> [{ level, text, start, end }] from a loaded document
(function (root) {
  'use strict';
  function prepare(text, scope, resolve) {
    var html = String(text || '')
      .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<(iframe|object|embed|template)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    var t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    html = html.replace(/(<a\b[^>]*?\shref\s*=\s*)("([^"]*)"|'([^']*)'|([^\s>]+))/gi, function (all, head, q, d, s, b) {
      var raw = d != null ? d : s != null ? s : b, abs = null;
      try { abs = resolve(raw.replace(/&amp;/g, '&')); } catch (e) { abs = null; }
      if (!abs || !/^https?:/i.test(abs)) return head + '"#"';
      return head + '"' + abs.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"';
    });
    var used = 'page';
    if (scope !== 'page') {
      var styles = (html.match(/<style\b[\s\S]*?<\/style\s*>/gi) || []).join('\n');
      var main = /<main\b[^>]*>([\s\S]*?)<\/main\s*>/i.exec(html);
      var articles = (html.match(/<article\b[^>]*>[\s\S]*?<\/article\s*>/gi) || []).sort(function (a, b) { return b.length - a.length; });
      var pick = main ? main[1] : articles[0] || null;
      if (pick && pick.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().length > 200) {
        used = main ? 'main' : 'article';
        html = '<!doctype html><html><head><meta charset="utf-8">' + styles + '</head><body>' + pick + '</body></html>';
      }
    }
    return { html: html, scope: used, title: t ? t[1].replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '') : null };
  }

  // engine.walkBoxes returns an iterator; read it without for...of.
  function list(it) {
    if (Array.isArray(it)) return it;
    var out = [], step;
    while (!(step = it.next()).done) out.push(step.value);
    return out;
  }
  // Headings with their source ranges, from a document loaded by the engine (no layout needed).
  function headings(engine, doc) {
    var out = [];
    var boxes = list(engine.walkBoxes(doc.rootBox));
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i], tag = b.node && b.node.tag;
      if (!tag || !/^h[1-6]$/.test(tag)) continue;
      var s = Infinity, e = -1, inner = list(engine.walkBoxes(b));
      for (var j = 0; j < inner.length; j++) {
        var runs = inner[j].inlines || [];
        for (var k = 0; k < runs.length; k++) if (runs[k].offset != null && runs[k].text) {
          s = Math.min(s, runs[k].offset); e = Math.max(e, runs[k].offset + runs[k].text.length);
        }
      }
      if (e > s) out.push({ level: Number(tag.charAt(1)), text: doc.plainText.slice(s, e).replace(/\s+/g, ' '), start: s, end: e });
    }
    return out;
  }

  var api = { prepare: prepare, headings: headings };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziWeb = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
