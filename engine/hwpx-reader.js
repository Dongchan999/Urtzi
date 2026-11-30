// Urtzi HWPX reader: a Hangul (한글) .hwpx document (OWPML, XML parts in a zip) to an HTML
// document the engine lays out like any other. Shared by Node (command line, MCP) and
// Windows' Chakra (the app); the host unzips and passes the parts as { name: text }.
// Plain ES5, no host functions.
//
//   UrtziHwpx.read(parts)  -> { html, title, sections, skipped:[{ what, count }], paragraphs }
//   UrtziHwpx.text(parts)  -> plain text (folder search)
//   UrtziHwpx.xml(text)    -> a small element tree { name, attrs, children:[node|string] }
//
// Read: paragraphs and their runs (bold, italic, underline from the header's character
// shapes), outline headings (styles "개요 1"… / "Outline 1"…, or outline paragraph shapes),
// line breaks and tabs, tables with merged cells (also nested), text boxes, footnotes and
// endnotes (numbered, listed at the end), equations (their script, marked). Not read, and
// counted in `skipped` so a reader can say so: pictures, drawings, charts, OLE objects,
// headers and footers, memos, forms, and anything unknown inside a paragraph.
(function (root) {
  'use strict';
  function fail(message) { var e = new Error(message); e.usage = true; return e; }

  // ------------------------------------------------------------ a small XML parser
  var ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function decode(s) {
    return s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, function (all, e) {
      if (e.charAt(0) !== '#') return ENT[e];
      var n = e.charAt(1) === 'x' || e.charAt(1) === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
    });
  }
  function local(name) { var i = name.indexOf(':'); return i < 0 ? name : name.slice(i + 1); }
  function xml(text) {
    var s = String(text), i = 0, top = { name: '#document', attrs: {}, children: [] }, stack = [top], depth = 0;
    while (i < s.length) {
      var lt = s.indexOf('<', i);
      if (lt < 0) lt = s.length;
      if (lt > i) { var t = s.slice(i, lt); if (stack.length > 1) stack[stack.length - 1].children.push(decode(t)); }
      if (lt >= s.length) break;
      if (s.substr(lt, 4) === '<!--') { var c = s.indexOf('-->', lt + 4); i = c < 0 ? s.length : c + 3; continue; }
      if (s.substr(lt, 9) === '<![CDATA[') { var d = s.indexOf(']]>', lt + 9); if (stack.length > 1) stack[stack.length - 1].children.push(s.slice(lt + 9, d < 0 ? s.length : d)); i = d < 0 ? s.length : d + 3; continue; }
      if (s.charAt(lt + 1) === '?' || s.charAt(lt + 1) === '!') { var q = s.indexOf('>', lt); i = q < 0 ? s.length : q + 1; continue; }
      var gt = lt + 1, quote = '';
      for (; gt < s.length; gt++) { var ch = s.charAt(gt); if (quote) { if (ch === quote) quote = ''; } else if (ch === '"' || ch === "'") quote = ch; else if (ch === '>') break; }
      if (gt >= s.length) throw fail('the XML is cut short');
      var body = s.slice(lt + 1, gt);
      i = gt + 1;
      if (body.charAt(0) === '/') {
        var closing = local(body.slice(1).trim());
        while (stack.length > 1) { var open = stack.pop(); depth--; if (open.name === closing) break; }
        continue;
      }
      var selfClose = body.charAt(body.length - 1) === '/';
      if (selfClose) body = body.slice(0, -1);
      var m = /^([^\s]+)/.exec(body);
      if (!m) continue;
      var el = { name: local(m[1]), attrs: {}, children: [] }, re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g, a;
      re.lastIndex = m[0].length;
      while ((a = re.exec(body))) el.attrs[local(a[1])] = decode(a[3] != null ? a[3] : a[4]);
      stack[stack.length - 1].children.push(el);
      if (!selfClose) { if (++depth > 400) throw fail('the XML nests too deeply'); stack.push(el); }
    }
    if (stack.length > 1) throw fail('the XML is cut short (<' + stack[stack.length - 1].name + '> is never closed)');
    return top;
  }
  function kids(el, name) { var out = []; if (!el) return out; for (var i = 0; i < el.children.length; i++) { var c = el.children[i]; if (typeof c !== 'string' && (!name || c.name === name)) out.push(c); } return out; }
  function first(el, name) { return kids(el, name)[0] || null; }
  function find(el, name, out) {
    out = out || [];
    if (!el || typeof el === 'string') return out;
    for (var i = 0; i < el.children.length; i++) { var c = el.children[i]; if (typeof c === 'string') continue; if (c.name === name) out.push(c); else find(c, name, out); }
    return out;
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  // ------------------------------------------------------------ the header: shapes and styles
  function header(parts) {
    var h = { chars: {}, paras: {}, styles: {} }, x = parts['Contents/header.xml'];
    if (!x) return h;
    var doc = xml(x);
    find(doc, 'charPr').forEach(function (c) {
      var u = first(c, 'underline');
      h.chars[c.attrs.id] = { bold: !!first(c, 'bold'), italic: !!first(c, 'italic'), underline: !!u && u.attrs.type && u.attrs.type !== 'NONE',
        strike: (function (st) { return !!st && st.attrs.shape && st.attrs.shape !== 'NONE'; })(first(c, 'strikeout')),
        sup: !!first(c, 'supscript'), sub: !!first(c, 'subscript') };
    });
    find(doc, 'paraPr').forEach(function (p) {
      var al = first(p, 'align') || find(p, 'align')[0], hd = first(p, 'heading') || find(p, 'heading')[0];
      h.paras[p.attrs.id] = { align: al ? String(al.attrs.horizontal || '').toLowerCase() : '',
        outline: hd && hd.attrs.type === 'OUTLINE' ? Number(hd.attrs.level || 0) + 1 : 0 };
    });
    find(doc, 'style').forEach(function (s) {
      var m = /^(?:개요|Outline)\s*([1-9])$/.exec(s.attrs.name || '') || /^(?:개요|Outline)\s*([1-9])$/.exec(s.attrs.engName || '');
      h.styles[s.attrs.id] = { name: s.attrs.name || '', level: m ? Number(m[1]) : 0 };
    });
    return h;
  }

  // ------------------------------------------------------------ the body
  var SKIP = { pic: '그림', ole: 'OLE 개체', chart: '차트', rect: '도형', ellipse: '도형', arc: '도형', polygon: '도형', curve: '도형',
    line: '도형', connectLine: '도형', container: '도형 묶음', textart: '글맵시', video: '동영상', header: '머리말', footer: '꼬리말',
    hiddenComment: '숨은 설명', formObject: '양식 개체', checkBtn: '양식 개체', radioBtn: '양식 개체', comboBox: '양식 개체', edit: '양식 개체',
    btn: '양식 개체', listBox: '양식 개체', scrollBar: '양식 개체', memo: '메모' };
  // Elements that carry no reader text and are not losses (layout and bookkeeping).
  var QUIET = { secPr: 1, colPr: 1, pageNum: 1, pageNumCtrl: 1, pageHiding: 1, newNum: 1, autoNum: 1, linesegarray: 1, lineseg: 1,
    fieldBegin: 1, fieldEnd: 1, bookmark: 1, indexmark: 1, markpenBegin: 1, markpenEnd: 1, titleMark: 1, insertBegin: 1, insertEnd: 1,
    deleteBegin: 1, deleteEnd: 1, columnBreak: 0, pageBreak: 0, colDef: 1, ctrl: 1 };

  function Reader(parts) {
    this.h = header(parts); this.skipped = {}; this.notes = []; this.paragraphs = 0;
  }
  Reader.prototype.skip = function (what) { this.skipped[what] = (this.skipped[what] || 0) + 1; };

  // Text inside <hp:t>: strings, tabs, line breaks, special spaces.
  Reader.prototype.tText = function (t) {
    var out = '';
    for (var i = 0; i < t.children.length; i++) {
      var c = t.children[i];
      if (typeof c === 'string') out += esc(c);
      else if (c.name === 'tab') out += '\t';
      else if (c.name === 'lineBreak') out += '<br>';
      else if (c.name === 'nbSpace' || c.name === 'fwSpace') out += ' ';
      else if (c.name === 'hyphen') out += '-';
      else if (QUIET[c.name] === undefined) this.skip(c.name);
    }
    return out;
  };
  // A run adds inline text with out.inline(html) and blocks (tables, text boxes) with out.block(html).
  Reader.prototype.run = function (r, out) {
    var shape = this.h.chars[r.attrs.charPrIDRef] || {}, self = this;
    kids(r).forEach(function (c) {
      if (c.name === 't') out.inline(self.wrap(self.tText(c), shape));
      else if (c.name === 'tbl') out.block(self.table(c));
      else if (c.name === 'ctrl') out.inline(self.ctrl(c));
      else if (c.name === 'equation') { var sc = first(c, 'script'); out.inline('<code>' + esc(sc ? text(sc) : '') + '</code>'); self.skip('수식(식 글자로만 읽음)'); }
      else if (c.name === 'rect' || c.name === 'ellipse' || c.name === 'polygon' || c.name === 'container') {
        var dt = find(c, 'drawText');
        if (dt.length) dt.forEach(function (d) { out.block('<blockquote>' + self.subList(first(d, 'subList')) + '</blockquote>'); });
        else self.skip(SKIP[c.name]);
      }
      else if (SKIP[c.name]) self.skip(SKIP[c.name]);
      else if (QUIET[c.name] === undefined) self.skip(c.name);
    });
  };
  Reader.prototype.wrap = function (h, shape) {
    if (!h) return h;
    if (shape.sup) h = '<sup>' + h + '</sup>'; else if (shape.sub) h = '<sub>' + h + '</sub>';
    if (shape.strike) h = '<s>' + h + '</s>';
    if (shape.underline) h = '<u>' + h + '</u>';
    if (shape.italic) h = '<i>' + h + '</i>';
    if (shape.bold) h = '<b>' + h + '</b>';
    return h;
  };
  Reader.prototype.ctrl = function (c) {
    var html = '', self = this;
    kids(c).forEach(function (k) {
      if (k.name === 'footNote' || k.name === 'endNote') {
        var n = self.notes.length + 1;
        self.notes.push({ n: n, kind: k.name, html: self.subList(first(k, 'subList')) });
        html += '<sup>[' + n + ']</sup>';
      } else if (SKIP[k.name]) self.skip(SKIP[k.name]);
      else if (QUIET[k.name] === undefined) self.skip(k.name);
    });
    return html;
  };
  Reader.prototype.subList = function (s) {
    var self = this, out = '';
    kids(s, 'p').forEach(function (p) { out += self.para(p); });
    return out;
  };
  Reader.prototype.para = function (p) {
    var self = this, pieces = [], line = '';
    var style = this.h.styles[p.attrs.styleIDRef] || {}, shape = this.h.paras[p.attrs.paraPrIDRef] || {};
    var level = style.level || shape.outline || 0, tag = level ? 'h' + Math.min(level, 4) : 'p';
    var open = '<' + tag + (shape.align === 'center' ? ' style="text-align:center"' : shape.align === 'right' ? ' style="text-align:right"' : '') + '>';
    function flush() { if (line.replace(/<br>/g, '').length) pieces.push(open + line + '</' + tag + '>'); line = ''; }
    var out = { inline: function (h) { line += h; }, block: function (h) { flush(); pieces.push(h); } };
    kids(p).forEach(function (c) {
      if (c.name === 'run') self.run(c, out);
      else if (QUIET[c.name] === undefined) self.skip(c.name);
    });
    flush();
    this.paragraphs++;
    return pieces.join('');
  };
  Reader.prototype.table = function (tbl) {
    var self = this, rows = kids(tbl, 'tr'), out = '<table>';
    rows.forEach(function (tr) {
      out += '<tr>';
      kids(tr, 'tc').forEach(function (tc) {
        var span = first(tc, 'cellSpan') || {}, a = span.attrs || {}, attrs = '';
        if (Number(a.colSpan) > 1) attrs += ' colspan="' + Number(a.colSpan) + '"';
        if (Number(a.rowSpan) > 1) attrs += ' rowspan="' + Number(a.rowSpan) + '"';
        var tag = tc.attrs.header === '1' ? 'th' : 'td';
        out += '<' + tag + attrs + '>' + self.subList(first(tc, 'subList')) + '</' + tag + '>';
      });
      out += '</tr>';
    });
    return out + '</table>';
  };
  function text(el) { var s = ''; el.children.forEach(function (c) { s += typeof c === 'string' ? c : text(c); }); return s; }

  // Sections in reading order: the package's spine (Contents/content.hpf), else section0, 1, …
  function sections(parts) {
    var names = [], hpf = parts['Contents/content.hpf'];
    if (hpf) {
      var doc = xml(hpf), byId = {};
      find(doc, 'item').forEach(function (it) { byId[it.attrs.id] = it.attrs.href; });
      find(doc, 'itemref').forEach(function (r) {
        var href = byId[r.attrs.idref];
        if (!href) return;
        var name = href.replace(/^(?:\.\/|\/)/, '');
        if (/^section\d+\.xml$/i.test(name)) name = 'Contents/' + name;
        if (/^Contents\/section\d+\.xml$/i.test(name) && parts[name] != null && names.indexOf(name) < 0) names.push(name);
      });
    }
    if (names.length) return names;
    for (var k in parts) if (/^Contents\/section\d+\.xml$/i.test(k)) names.push(k);
    return names.sort(function (a, b) { return Number(/(\d+)\.xml$/i.exec(a)[1]) - Number(/(\d+)\.xml$/i.exec(b)[1]); });
  }
  function titleOf(parts) {
    var hpf = parts['Contents/content.hpf'];
    if (!hpf) return null;
    var t = find(xml(hpf), 'title')[0];
    return t ? text(t).replace(/\s+/g, ' ').trim() || null : null;
  }

  function read(parts, opts) {
    opts = opts || {};
    var names = sections(parts);
    if (!names.length) throw fail('not a Hangul HWPX document (no Contents/section*.xml)');
    var r = new Reader(parts), body = '';
    names.forEach(function (n) { kids(xml(parts[n]).children.filter(function (c) { return typeof c !== 'string'; })[0], 'p').forEach(function (p) { body += r.para(p); }); });
    var title = titleOf(parts) || opts.title || null;
    var notes = r.notes.length ? '<section><h2>주석</h2>' + r.notes.map(function (n) { return '<div><p><sup>[' + n.n + ']</sup></p>' + n.html + '</div>'; }).join('') + '</section>' : '';
    var skipped = Object.keys(r.skipped).sort().map(function (k) { return { what: k, count: r.skipped[k] }; });
    var html = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>' + esc(title || '') + '</title></head><body>' + body + notes + '</body></html>';
    return { html: html, title: title, sections: names.length, paragraphs: r.paragraphs, notes: r.notes.length, skipped: skipped };
  }
  function plainText(parts) {
    var out = [];
    sections(parts).forEach(function (n) { find(xml(parts[n]), 't').forEach(function (t) { out.push(text(t)); }); });
    return out.join('\n');
  }

  var api = { read: read, text: plainText, xml: xml };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.UrtziHwpx = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
