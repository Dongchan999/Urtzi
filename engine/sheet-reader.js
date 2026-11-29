// Urtzi spreadsheet reader: an .xlsx workbook (its XML parts) to sheets of displayed
// cell values, and to an HTML document the engine lays out like any other. Shared by
// Node (command line, MCP) and Windows' Chakra (the app); the host unzips and passes
// the parts as { 'xl/workbook.xml': '<…>', … }. Plain ES5, no host functions.
//
//   UrtziSheet.read(parts, { maxRows, maxCols })
//     -> { sheets:[{ name, rows:[[text]], maxRow, maxCol, merges:[{r1,c1,r2,c2}], truncated, formulas }] , date1904 }
//   UrtziSheet.toHtml(book)            -> HTML: a heading and a table per sheet, column letters and row numbers
//   UrtziSheet.cells(book, sheet, ref) -> { sheet, range, rows:[[text]] } for a range such as "B2:D10"
//
// Values are what Excel last saved (formulas are not recalculated). Numbers follow the
// cell's number format closely enough to read: dates as 2026-11-29, percentages, thousands.
(function (root) {
  'use strict';
  var LIMIT = { rows: 5000, cols: 100 };

  function decode(s) {
    return String(s).replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, function (all, e) {
      if (e === 'amp') return '&'; if (e === 'lt') return '<'; if (e === 'gt') return '>';
      if (e === 'quot') return '"'; if (e === 'apos') return "'";
      var n = e.charAt(1) === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0xFFFF ? String.fromCharCode(0xD800 + ((n - 0x10000) >> 10), 0xDC00 + ((n - 0x10000) & 0x3FF)) : String.fromCharCode(n);
    }).replace(/_x([0-9A-Fa-f]{4})_/g, function (all, h) { return String.fromCharCode(parseInt(h, 16)); });
  }
  function attr(tag, name) {
    var m = new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')').exec(tag);
    return m ? decode(m[2] != null ? m[2] : m[3]) : null;
  }
  // Text of all <t> runs, leaving out phonetic guides (<rPh>).
  function runs(xml) {
    var out = '', m, re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
    xml = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    while ((m = re.exec(xml))) out += m[1] ? decode(m[1]) : '';
    return out;
  }

  // "B12" -> { r: 11, c: 1 }
  function parseRef(ref) {
    var m = /^\$?([A-Za-z]{1,3})\$?([0-9]{1,7})$/.exec(String(ref).trim());
    if (!m) return null;
    var c = 0, letters = m[1].toUpperCase();
    for (var i = 0; i < letters.length; i++) c = c * 26 + (letters.charCodeAt(i) - 64);
    return { r: parseInt(m[2], 10) - 1, c: c - 1 };
  }
  function colName(c) { var s = ''; c++; while (c > 0) { var k = (c - 1) % 26; s = String.fromCharCode(65 + k) + s; c = Math.floor((c - 1) / 26); } return s; }

  // ------------------------------------------------------------ number formats
  var BUILTIN = { 0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00',
    14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss',
    22: 'yyyy-mm-dd h:mm', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 49: '@' };
  for (var k = 27; k <= 36; k++) BUILTIN[k] = 'yyyy-mm-dd';   // East Asian built-in dates
  for (k = 50; k <= 58; k++) BUILTIN[k] = 'yyyy-mm-dd';
  function kindOf(fmt) {
    var f = String(fmt || 'General').split(';')[0].replace(/"[^"]*"|\\.|\[(?!h\]|m\]|s\])[^\]]*\]/g, '');
    if (/^general$/i.test(f) || f === '@') return { kind: 'general' };
    var date = /[yd]/i.test(f) || /m{3,}/i.test(f), time = /[hs]/i.test(f) || /\[h\]/i.test(f);
    if (date || time) return { kind: 'date', date: date, time: time, seconds: /s/i.test(f) };
    var dec = /\.([0#]+)/.exec(f);
    // Literal text around the number ("원", "$", "개") is kept: "#,##0\"원\"" -> 420,000원.
    var raw = String(fmt).split(';')[0].replace(/\[[^\]]*\]/g, ''), first = raw.search(/[0#?]/), last = Math.max(raw.lastIndexOf('0'), raw.lastIndexOf('#'), raw.lastIndexOf('?'), raw.lastIndexOf('%'));
    var lit = function (s) { return s.replace(/"([^"]*)"|\\(.)|[_*]./g, function (a, q, e) { return q != null ? q : e != null ? e : ''; }); };
    return { kind: /%/.test(f) ? 'percent' : /E\+/i.test(f) ? 'scientific' : 'number', decimals: dec ? dec[1].length : 0, comma: /#,#|0,0/.test(f),
      prefix: first > 0 ? lit(raw.slice(0, first)) : '', suffix: last >= 0 ? lit(raw.slice(last + 1)) : '' };
  }
  function pad(n, w) { n = String(n); while (n.length < (w || 2)) n = '0' + n; return n; }
  // Excel serial day -> civil date without the host's time zone (days from 1970-01-01).
  function civil(days) {
    var z = days + 719468, era = Math.floor(z / 146097), doe = z - era * 146097;
    var yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    var y = yoe + era * 400, doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153);
    var d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp + (mp < 10 ? 3 : -9);
    return { y: y + (m <= 2 ? 1 : 0), m: m, d: d };
  }
  function formatDate(serial, f, date1904) {
    var whole = Math.floor(serial), frac = serial - whole;
    var secs = Math.round(frac * 86400);
    if (secs >= 86400) { whole++; secs -= 86400; }
    var out = [];
    if (f.date) {
      var days = whole + (date1904 ? 1462 : 0) - 25569;   // 25569 = serial of 1970-01-01 in the 1900 system
      if (!date1904 && whole < 61) days += 1;               // before Excel's phantom 1900-02-29
      var c = civil(days);
      out.push(c.y + '-' + pad(c.m) + '-' + pad(c.d));
    }
    if (f.time) out.push(pad(Math.floor(secs / 3600)) + ':' + pad(Math.floor(secs / 60) % 60) + (f.seconds ? ':' + pad(secs % 60) : ''));
    return out.join(' ');
  }
  function groups(intPart) { return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function fixed(n, decimals) {
    var s = (Math.round(Math.abs(n) * Math.pow(10, decimals)) / Math.pow(10, decimals)).toFixed(decimals);
    return (n < 0 && Number(s) !== 0 ? '-' : '') + s;
  }
  function formatNumber(v, f, date1904) {
    if (!isFinite(v)) return String(v);
    if (f.kind === 'date') return formatDate(v, f, date1904);
    if (f.prefix || f.suffix) return f.prefix + formatNumber(v, { kind: f.kind, decimals: f.decimals, comma: f.comma }, date1904) + f.suffix;
    if (f.kind === 'percent') return fixed(v * 100, f.decimals) + '%';
    if (f.kind === 'scientific') return v.toExponential(Math.max(0, f.decimals)).replace('e', 'E');
    if (f.kind === 'number') {
      var s = fixed(v, f.decimals);
      if (f.comma) { var p = s.split('.'); s = p[0].replace(/^(-?)(\d+)$/, function (a, sign, digits) { return sign + groups(digits); }) + (p[1] ? '.' + p[1] : ''); }
      return s;
    }
    // General: up to 11 significant digits, without trailing zeros, as Excel shows them.
    if (Math.abs(v) >= 1e11 || (v !== 0 && Math.abs(v) < 1e-9)) return v.toExponential(5).replace(/\.?0+e/, 'E').replace('e', 'E');
    return String(Number(v.toPrecision(11)));
  }

  // ------------------------------------------------------------ the workbook
  function read(parts, opts) {
    opts = opts || {};
    var maxRows = opts.maxRows || LIMIT.rows, maxCols = opts.maxCols || LIMIT.cols;
    var get = function (p) { return parts[p] != null ? String(parts[p]) : null; };
    var wb = get('xl/workbook.xml');
    if (!wb) throw new Error('not an Excel workbook (xl/workbook.xml is missing)');
    var date1904 = /<workbookPr\b[^>]*\bdate1904\s*=\s*"(1|true)"/i.test(wb);
    var rels = {}, relXml = get('xl/_rels/workbook.xml.rels') || '', m, re = /<Relationship\b[^>]*>/g;
    while ((m = re.exec(relXml))) rels[attr(m[0], 'Id')] = attr(m[0], 'Target');
    var shared = [], ss = get('xl/sharedStrings.xml') || '';
    re = /<si>([\s\S]*?)<\/si>|<si\/>/g;
    while ((m = re.exec(ss))) shared.push(m[1] ? runs(m[1]) : '');
    var fmts = {}, xfs = [], st = get('xl/styles.xml') || '';
    re = /<numFmt\b[^>]*>/g;
    while ((m = re.exec(st))) fmts[attr(m[0], 'numFmtId')] = attr(m[0], 'formatCode');
    var cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(st);
    if (cellXfs) { re = /<xf\b[^>]*>/g; while ((m = re.exec(cellXfs[1]))) xfs.push(kindOf(fmts[attr(m[0], 'numFmtId')] || BUILTIN[attr(m[0], 'numFmtId')] || 'General')); }

    var sheets = [];
    re = /<sheet\b[^>]*>/g;
    while ((m = re.exec(wb))) {
      var name = attr(m[0], 'name') || 'Sheet', rid = attr(m[0], 'r:id'), state = attr(m[0], 'state');
      var target = rels[rid] || '';
      var p = target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
      var xml = get(p);
      if (xml == null) { sheets.push({ name: name, rows: [], maxRow: 0, maxCol: 0, merges: [], truncated: false, formulas: 0, hidden: state === 'hidden' || state === 'veryHidden', missing: true }); continue; }
      sheets.push(readSheet(name, xml, shared, xfs, date1904, maxRows, maxCols, state === 'hidden' || state === 'veryHidden'));
    }
    return { sheets: sheets, date1904: date1904 };
  }

  function readSheet(name, xml, shared, xfs, date1904, maxRows, maxCols, hidden) {
    var cells = {}, maxRow = 0, maxCol = 0, truncated = false, formulas = 0, m;
    var re = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    while ((m = re.exec(xml))) {
      var head = '<c' + m[1] + '>', body = m[2] || '', ref = parseRef(attr(head, 'r') || '');
      if (!ref) continue;
      if (ref.r >= maxRows || ref.c >= maxCols) { truncated = true; continue; }
      var t = attr(head, 't'), s = attr(head, 's'), v = /<v>([\s\S]*?)<\/v>/.exec(body), text = null;
      if (/<f\b/.test(body)) formulas++;
      if (t === 's') text = v ? shared[parseInt(v[1], 10)] || '' : '';
      else if (t === 'inlineStr') text = runs((/<is>([\s\S]*?)<\/is>/.exec(body) || ['', ''])[1]);
      else if (t === 'str' || t === 'e' || t === 'd') text = v ? decode(v[1]) : '';
      else if (t === 'b') text = v ? (v[1] === '1' ? 'TRUE' : 'FALSE') : '';
      else if (v) text = formatNumber(parseFloat(v[1]), xfs[s != null ? parseInt(s, 10) : 0] || { kind: 'general' }, date1904);
      if (text == null || text === '') continue;
      cells[ref.r + ':' + ref.c] = text;
      if (ref.r + 1 > maxRow) maxRow = ref.r + 1;
      if (ref.c + 1 > maxCol) maxCol = ref.c + 1;
    }
    var merges = [], mm = /<mergeCell\b[^>]*>/g;
    while ((m = mm.exec(xml))) {
      var range = (attr(m[0], 'ref') || '').split(':'), a = parseRef(range[0]), b = parseRef(range[1] || range[0]);
      if (a && b && a.r < maxRows && a.c < maxCols) {
        var mg = { r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.min(Math.max(a.r, b.r), maxRows - 1), c2: Math.min(Math.max(a.c, b.c), maxCols - 1) };
        merges.push(mg);
        if (mg.r2 + 1 > maxRow && cells[mg.r1 + ':' + mg.c1] != null) maxRow = mg.r2 + 1;
        if (mg.c2 + 1 > maxCol && cells[mg.r1 + ':' + mg.c1] != null) maxCol = mg.c2 + 1;
      }
    }
    var rows = [];
    for (var r = 0; r < maxRow; r++) { var row = []; for (var c = 0; c < maxCol; c++) row.push(cells[r + ':' + c] || ''); rows.push(row); }
    return { name: name, rows: rows, maxRow: maxRow, maxCol: maxCol, merges: merges, truncated: truncated, formulas: formulas, hidden: hidden };
  }

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  // One heading and table per sheet. Column letters and row numbers stay visible so a
  // person or an AI can name a cell ("B3"). Merged cells keep their spans.
  function toHtml(book, opts) {
    opts = opts || {};
    var out = ['<!doctype html><html><head><meta charset="utf-8"><title>' + esc(opts.title || '통합 문서') + '</title><style>',
      'body{font-family:Malgun Gothic;font-size:14px;padding:20px}h2{font-size:18px;margin:18px 0 8px}',
      'table{border-collapse:collapse}td,th{border:1px solid #c8d0cc;padding:3px 6px;vertical-align:top}',
      'th{background:#eef2f0;color:#55615c;font-weight:400;font-size:12px}.note{color:#6a7672;font-size:12px}',
      '</style></head><body>'];
    book.sheets.forEach(function (sh) {
      out.push('<h2>' + esc(sh.name) + (sh.hidden ? ' (숨긴 시트)' : '') + '</h2>');
      if (!sh.maxRow) { out.push('<p class="note">' + (sh.missing ? '시트 내용을 찾지 못했습니다.' : '빈 시트입니다.') + '</p>'); return; }
      var covered = {}, start = {};
      sh.merges.forEach(function (g) {
        start[g.r1 + ':' + g.c1] = g;
        for (var r = g.r1; r <= g.r2; r++) for (var c = g.c1; c <= g.c2; c++) if (r !== g.r1 || c !== g.c1) covered[r + ':' + c] = true;
      });
      out.push('<table><tr><th></th>');
      for (var c = 0; c < sh.maxCol; c++) out.push('<th>' + colName(c) + '</th>');
      out.push('</tr>');
      for (var r = 0; r < sh.maxRow; r++) {
        out.push('<tr><th>' + (r + 1) + '</th>');
        for (c = 0; c < sh.maxCol; c++) {
          if (covered[r + ':' + c]) continue;
          var g = start[r + ':' + c], span = '';
          if (g) {
            var rs = Math.min(g.r2, sh.maxRow - 1) - g.r1 + 1, cs = Math.min(g.c2, sh.maxCol - 1) - g.c1 + 1;
            if (rs > 1) span += ' rowspan="' + rs + '"';
            if (cs > 1) span += ' colspan="' + cs + '"';
          }
          out.push('<td' + span + '>' + esc(sh.rows[r][c]) + '</td>');
        }
        out.push('</tr>');
      }
      out.push('</table>');
      var notes = [];
      if (sh.truncated) notes.push('앞의 ' + LIMIT.rows + '행 × ' + LIMIT.cols + '열까지만 읽었습니다');
      if (sh.formulas) notes.push('수식 ' + sh.formulas + '개는 마지막으로 저장된 값입니다');
      if (notes.length) out.push('<p class="note">' + notes.join(' · ') + '</p>');
    });
    out.push('</body></html>');
    return out.join('\n');
  }

  function cells(book, sheet, range) {
    var sh = null;
    for (var i = 0; i < book.sheets.length; i++) if (sheet == null || book.sheets[i].name === sheet || String(i) === String(sheet)) { sh = book.sheets[i]; break; }
    if (!sh) throw new Error('no sheet ' + sheet);
    var parts = String(range || '').split(':'), a = parts[0] ? parseRef(parts[0]) : { r: 0, c: 0 };
    var b = parts[1] ? parseRef(parts[1]) : parts[0] ? a : { r: Math.max(0, sh.maxRow - 1), c: Math.max(0, sh.maxCol - 1) };
    if (!a || !b) throw new Error('range must look like B2:D10');
    var r1 = Math.min(a.r, b.r), r2 = Math.max(a.r, b.r), c1 = Math.min(a.c, b.c), c2 = Math.max(a.c, b.c);
    if ((r2 - r1 + 1) * (c2 - c1 + 1) > 5000) { r2 = Math.min(r2, r1 + Math.floor(5000 / (c2 - c1 + 1)) - 1); }
    var rows = [];
    for (var r = r1; r <= r2 && r < sh.maxRow; r++) { var row = []; for (var c = c1; c <= c2; c++) row.push(c < sh.maxCol ? sh.rows[r][c] : ''); rows.push(row); }
    return { sheet: sh.name, range: colName(c1) + (r1 + 1) + ':' + colName(c2) + (r2 + 1), rows: rows,
      sheets: book.sheets.map(function (s) { return { name: s.name, rows: s.maxRow, cols: s.maxCol }; }) };
  }

  var api = { read: read, toHtml: toHtml, cells: cells, parseRef: parseRef, colName: colName, formatNumber: formatNumber, kindOf: kindOf, LIMIT: LIMIT };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziSheet = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
