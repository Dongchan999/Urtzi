// Urtzi static web page preparation, shared by Node (cli/web.js) and Windows' Chakra (the
// app): scripts and inline handlers removed, links made absolute, and, when the page marks
// its main content with <main> or <article>, only that part kept. Plain ES5; the host
// passes resolve(href) because Chakra has no URL class.
//
//   UrtziWeb.prepare(html, scope, resolve) -> { html, scope: 'main'|'article'|'data'|'page', title, shell, embedded }
//
// Pages drawn by scripts (React, Vue, …) often arrive as an empty shell. Their content is
// then frequently still in the page as data: JSON-LD (schema.org), Next.js' __NEXT_DATA__,
// meta descriptions, <noscript>. With scope 'auto', a shell page with such data is read
// from that data instead (scope 'data'); shell says whether the page looked script-drawn,
// so a reader can say "static reading cannot see this page" instead of pretending.
//   UrtziWeb.headings(doc)                 -> [{ level, text, start, end }] from a loaded document
(function (root) {
  'use strict';
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function decode(s) {
    return String(s).replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp);/gi, function (all, e) {
      var k = e.toLowerCase();
      if (k.charAt(0) === '#') { var n = k.charAt(1) === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all; }
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[k];
    });
  }
  function clean(s) { return decode(String(s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, ''); }
  function textOf(v) { return typeof v === 'string' ? clean(v) : v && typeof v === 'object' && typeof v.name === 'string' ? clean(v.name) : ''; }
  function scripts(html, test) {
    var out = [], re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, m;
    while ((m = re.exec(html))) if (test(m[1], m[2])) out.push(m[2]);
    return out;
  }
  function json(s) { try { return JSON.parse(String(s).replace(/^\s*<!--|-->\s*$/g, '')); } catch (e) { return null; } }
  function meta(html, name) {
    var re = new RegExp('<meta\\b[^>]*(?:name|property)\\s*=\\s*["\']' + name.replace(/[:.]/g, '\\$&') + '["\'][^>]*>', 'i'), m = re.exec(html);
    if (!m) return null;
    var c = /\scontent\s*=\s*("([^"]*)"|'([^']*)')/i.exec(m[0]);
    return c ? clean(c[2] != null ? c[2] : c[3]) || null : null;
  }
  var PROSE_MIN = 40, DATA_MAX = 60000;
  // Strings that read like text for people (not ids, links, code or markup).
  function prose(s) {
    return s.length >= PROSE_MIN && /\s/.test(s) && !/^(https?:|\/|data:)/.test(s) && !/[{};]\s*$/.test(s) && !/^[A-Za-z0-9+\/=_-]+$/.test(s) &&
      (s.match(/[<>{}=]/g) || []).length < s.length / 20;
  }
  // schema.org items (JSON-LD), including @graph and lists.
  function ldItems(v, out) {
    if (!v || typeof v !== 'object' || out.length > 50) return out;
    if (Array.isArray(v)) { v.forEach(function (x) { ldItems(x, out); }); return out; }
    if (v['@graph']) ldItems(v['@graph'], out);
    if (v['@type']) out.push(v);
    return out;
  }
  function ldHtml(items) {
    var parts = [];
    items.forEach(function (it) {
      var type = [].concat(it['@type'])[0], name = textOf(it.headline) || textOf(it.name), lines = [];
      if (/^(WebSite|WebPage|BreadcrumbList|Organization|SearchAction|ImageObject|SiteNavigationElement)$/.test(type) && !it.articleBody && !it.text) return;
      var when = textOf(it.datePublished) || textOf(it.startDate), who = it.author ? [].concat(it.author).map(textOf).filter(Boolean).join(', ') : '';
      if (when || who) lines.push('<p>' + esc([who, when].filter(Boolean).join(' · ')) + '</p>');
      if (it.location) lines.push('<p>' + esc(textOf(it.location) || textOf(it.location.address)) + '</p>');
      if (it.description) lines.push('<p>' + esc(textOf(it.description)) + '</p>');
      var body = textOf(it.articleBody) || textOf(it.text);
      if (body) lines.push('<p>' + esc(body) + '</p>');
      if (it.offers) [].concat(it.offers).forEach(function (o) { if (o && o.price != null) lines.push('<p>' + esc(String(o.price) + (o.priceCurrency ? ' ' + o.priceCurrency : '')) + '</p>'); });
      if (it.mainEntity && type === 'FAQPage') [].concat(it.mainEntity).forEach(function (q) {
        if (q && q.name) lines.push('<h3>' + esc(textOf(q.name)) + '</h3><p>' + esc(textOf(q.acceptedAnswer && q.acceptedAnswer.text)) + '</p>');
      });
      if (it.recipeIngredient) lines.push('<ul>' + [].concat(it.recipeIngredient).map(function (x) { return '<li>' + esc(textOf(x)) + '</li>'; }).join('') + '</ul>');
      if (it.recipeInstructions) lines.push('<ol>' + [].concat(it.recipeInstructions).map(function (x) { return '<li>' + esc(textOf(x) || textOf(x && x.text)) + '</li>'; }).join('') + '</ol>');
      if (name || lines.length) parts.push('<section>' + (name ? '<h2>' + esc(name) + '</h2>' : '') + lines.join('') + '</section>');
    });
    return parts.join('');
  }
  // Next.js page data: the readable strings under props.pageProps, in document order.
  function nextHtml(data) {
    var root = data && data.props && (data.props.pageProps || data.props), seen = {}, out = [], size = 0;
    (function walk(v, depth) {
      if (size > DATA_MAX || depth > 40 || v == null) return;
      if (typeof v === 'string') { var s = clean(v); if (prose(s) && !seen[s]) { seen[s] = 1; out.push('<p>' + esc(s) + '</p>'); size += s.length; } return; }
      if (typeof v !== 'object') return;
      if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) walk(v[i], depth + 1); return; }
      for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k) && !/^(__|_|buildId|query|locale|asPath|href|url|src|image|icon|id|slug|key|className|style)$/i.test(k)) walk(v[k], depth + 1);
    })(root, 0);
    return out.join('');
  }
  // The page as people see it without scripts: how much text, and does it look like an app shell?
  function shellOf(html) {
    var body = /<body\b[^>]*>([\s\S]*)<\/body/i.exec(html), b = body ? body[1] : html;
    var shown = clean(b.replace(/<script\b[\s\S]*?<\/script\s*>/gi, ' ').replace(/<(style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' '));
    var count = (html.match(/<script\b/gi) || []).length;
    var mount = /<(div|main)\b[^>]*\sid\s*=\s*["']?(root|app|__next|__nuxt|svelte|q-app)\b|data-reactroot|ng-version|<app-root\b/i.test(html);
    var shell = shown.length < 300 && (mount || count >= 3);
    return { shell: shell, textLength: shown.length, scripts: count, reason: shell ? (mount ? 'an app mount point and almost no text' : count + ' scripts and almost no text') : null };
  }

  function prepare(text, scope, resolve) {
    var original = String(text || ''), look = shellOf(original);
    // Data the page carries for machines, read before scripts are removed.
    var ld = [], embedded = [];
    scripts(original, function (attrs) { return /type\s*=\s*["']?application\/ld\+json/i.test(attrs); }).forEach(function (s) { var v = json(s); if (v) ldItems(v, ld); });
    var next = scripts(original, function (attrs) { return /id\s*=\s*["']?__NEXT_DATA__/i.test(attrs); }).map(json)[0] || null;
    var description = meta(original, 'og:description') || meta(original, 'description'), ogTitle = meta(original, 'og:title');
    var noscript = (original.match(/<noscript\b[^>]*>[\s\S]*?<\/noscript\s*>/gi) || []).map(function (n) { return n.replace(/^<noscript\b[^>]*>|<\/noscript\s*>$/gi, ''); })
      .filter(function (n) { return clean(n).length > 200 && !/<(iframe|img)\b/i.test(n.replace(/<p\b[\s\S]*$/i, '')); });
    var html = original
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
    var used = 'page', title = t ? clean(t[1]) : null;
    var dataHtml = '';
    if (ld.length) { var l = ldHtml(ld); if (l) { dataHtml += l; embedded.push('json-ld'); } }
    if (next) { var n = nextHtml(next); if (n) { dataHtml += n; embedded.push('next-data'); } }
    if (noscript.length) embedded.push('noscript');
    if (description) embedded.push('meta');
    if (scope === 'data' || (scope !== 'page' && look.shell && (dataHtml || noscript.length || description))) {
      // Read from the page's data: what a script would have drawn from it.
      var head = '<h1>' + esc(ogTitle || title || '') + '</h1>' + (description ? '<p>' + esc(description) + '</p>' : '');
      var bodyHtml = dataHtml || noscript.join('') ;
      html = '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(title || ogTitle || '') + '</title></head><body>' + head + (dataHtml ? bodyHtml : prepare(noscript.join(''), 'page', resolve).html) + '</body></html>';
      used = 'data';
    } else if (scope !== 'page') {
      var styles = (html.match(/<style\b[\s\S]*?<\/style\s*>/gi) || []).join('\n');
      var main = /<main\b[^>]*>([\s\S]*?)<\/main\s*>/i.exec(html);
      var articles = (html.match(/<article\b[^>]*>[\s\S]*?<\/article\s*>/gi) || []).sort(function (a, b) { return b.length - a.length; });
      var pick = main ? main[1] : articles[0] || null;
      if (pick && pick.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().length > 200) {
        used = main ? 'main' : 'article';
        html = '<!doctype html><html><head><meta charset="utf-8">' + styles + '</head><body>' + pick + '</body></html>';
      }
    }
    return { html: html, scope: used, title: title, shell: look, embedded: embedded };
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
    // Inline headings share their parent's text box with surrounding text.
    var ranges = new Map();
    boxes.forEach(function (box) {
      (box.inlines || []).forEach(function (run) {
        if (!run.inlineHeading || run.offset == null || !run.text) return;
        var range = ranges.get(run.inlineHeading);
        if (!range) {
          range = {level:run.inlineHeading.level, start:run.offset, end:run.offset};
          ranges.set(run.inlineHeading, range);
        }
        range.end = Math.max(range.end, run.offset + run.text.length);
      });
    });
    ranges.forEach(function (range) {
      range.text = doc.plainText.slice(range.start, range.end).replace(/\s+/g, ' ');
      out.push(range);
    });
    out.sort(function (a, b) { return a.start - b.start; });
    return out;
  }

  // What a reader (and an AI) should be told about a script-drawn page; web = { scope, embedded, shell }.
  function notice(web) {
    if (!web) return null;
    if (web.scope === 'data') return 'This page is drawn by scripts; Urtzi read it from the data embedded in the page (' + (web.embedded || []).join(', ') + '), not from what a browser would show. Parts the scripts add later are missing.';
    if (web.shell && web.shell.shell) return 'This page is drawn by scripts (' + web.shell.reason + '); static reading sees almost none of it and the page carries no readable data. Say so instead of guessing what it contains.';
    return null;
  }
  var api = { prepare: prepare, headings: headings, notice: notice };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziWeb = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
