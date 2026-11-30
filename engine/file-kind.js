// Urtzi file kinds: what a file really is, from its bytes, not its name — and, for what
// Urtzi cannot read, a reason a person can act on. Shared by Node (command line, MCP);
// src/FileKind.cs does the same in the app. Plain ES5, no host functions.
//
//   UrtziKind.detect({ head, zip, cfb, ext }) -> { kind, readable, label, reason, mismatch }
//     head: the first bytes (Uint8Array/array, 4 KB is plenty); zip: entry names when the
//     file is a zip; cfb: stream names found in an OLE compound file (UrtziKind.cfbNames);
//     ext: the file name's extension (".docx"), only to report a mismatch.
//   UrtziKind.cfbNames(bytes) -> known stream names in an OLE compound file (.hwp, .doc, …)
//
// kinds Urtzi reads: html, svg, txt, docx, xlsx, hwpx, pdf (the app; the command line has no PDF).
(function (root) {
  'use strict';
  var READ = { html: '웹 문서', svg: 'SVG 그림', txt: '텍스트', docx: 'Word 문서', xlsx: 'Excel 통합 문서', hwpx: '한글 문서(HWPX)', pdf: 'PDF' };
  var NOT = {
    hwp: ['옛 한글 문서(.hwp)', '한글에서 [파일 → 다른 이름으로 저장]으로 HWPX(.hwpx)를 고르면 읽을 수 있습니다.'],
    doc: ['옛 Word 문서(.doc)', 'Word에서 .docx로 저장하면 읽을 수 있습니다.'],
    xls: ['옛 Excel 통합 문서(.xls)', 'Excel에서 .xlsx로 저장하면 읽을 수 있습니다.'],
    ppt: ['옛 PowerPoint 파일(.ppt)', 'PowerPoint 파일은 아직 읽지 못합니다. PDF로 저장하면 읽을 수 있습니다.'],
    pptx: ['PowerPoint 파일(.pptx)', 'PowerPoint 파일은 아직 읽지 못합니다. PDF로 저장하면 읽을 수 있습니다.'],
    encrypted: ['암호가 걸린 Office 문서', '암호를 푼 뒤 저장한 파일을 여세요. Urtzi는 암호를 다루지 않습니다.'],
    odf: ['OpenDocument 파일', '아직 읽지 못합니다. .docx/.xlsx나 PDF로 저장하면 읽을 수 있습니다.'],
    epub: ['전자책(EPUB)', '아직 읽지 못합니다.'],
    zip: ['압축 파일', '압축을 풀고 안의 문서를 여세요.'],
    cfb: ['OLE 복합 문서', '어떤 프로그램의 파일인지 알 수 없어 읽지 못합니다.'],
    image: ['그림 파일', '그림만 있는 파일은 아직 읽지 못합니다.'],
    binary: ['문서가 아닌 이진 파일', '글자가 아닌 데이터라 읽지 못합니다.'],
    empty: ['빈 파일', '내용이 없습니다.'],
  };
  var EXT = { '.html': 'html', '.htm': 'html', '.xhtml': 'html', '.svg': 'svg', '.txt': 'txt', '.md': 'txt', '.csv': 'txt', '.log': 'txt',
    '.docx': 'docx', '.xlsx': 'xlsx', '.hwpx': 'hwpx', '.pdf': 'pdf', '.hwp': 'hwp', '.doc': 'doc', '.xls': 'xls', '.ppt': 'ppt', '.pptx': 'pptx' };

  function startsWith(h, bytes) { for (var i = 0; i < bytes.length; i++) if (h[i] !== bytes[i]) return false; return true; }
  function ascii(h, n) { var s = ''; for (var i = 0; i < Math.min(n, h.length); i++) s += String.fromCharCode(h[i]); return s; }
  function has(list, name) { return !!list && list.indexOf(name) >= 0; }
  function some(list, re) { if (!list) return false; for (var i = 0; i < list.length; i++) if (re.test(list[i])) return true; return false; }

  // Text, and which kind of text: skip a BOM, look at the start for markup.
  function textKind(h) {
    var start = 0, utf16 = false;
    if (startsWith(h, [0xEF, 0xBB, 0xBF])) start = 3;
    else if (startsWith(h, [0xFF, 0xFE]) || startsWith(h, [0xFE, 0xFF])) { utf16 = true; start = 2; }
    var nul = 0;
    if (!utf16) for (var i = start; i < h.length; i++) if (h[i] === 0) nul++;
    if (nul > 0) return null;
    var s = '';
    if (utf16) { var le = h[0] === 0xFF; for (var k = start; k + 1 < h.length && s.length < 600; k += 2) s += String.fromCharCode(le ? h[k] | (h[k + 1] << 8) : (h[k] << 8) | h[k + 1]); }
    else s = ascii(h.subarray ? h.subarray(start) : Array.prototype.slice.call(h, start), 600);
    s = s.replace(/^\s+/, '').toLowerCase();
    if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg|<svg\b)/.test(s)) return 'svg';
    if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype html|<html\b|<head\b|<body\b|<meta\b|<title\b)/.test(s)) return 'html';
    return 'txt';
  }

  function detect(info) {
    var h = info.head || [], ext = String(info.ext || '').toLowerCase(), kind;
    if (!h.length) kind = 'empty';
    else if (startsWith(h, [0x25, 0x50, 0x44, 0x46])) kind = 'pdf';
    else if (startsWith(h, [0x50, 0x4B, 0x03, 0x04]) || startsWith(h, [0x50, 0x4B, 0x05, 0x06])) {
      var z = info.zip || [];
      if (has(z, 'word/document.xml')) kind = 'docx';
      else if (has(z, 'xl/workbook.xml')) kind = 'xlsx';
      else if (some(z, /^Contents\/section\d+\.xml$/i) || info.mimetype === 'application/hwp+zip') kind = 'hwpx';
      else if (has(z, 'ppt/presentation.xml')) kind = 'pptx';
      else if (has(z, 'EncryptedPackage')) kind = 'encrypted';
      else if (/^application\/epub/.test(info.mimetype || '')) kind = 'epub';
      else if (/^application\/vnd\.oasis\.opendocument/.test(info.mimetype || '') || has(z, 'content.xml')) kind = 'odf';
      else kind = 'zip';
    } else if (startsWith(h, [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])) {
      var c = info.cfb || [];
      kind = has(c, 'EncryptedPackage') ? 'encrypted' : has(c, 'FileHeader') || has(c, 'HwpSummaryInformation') ? 'hwp' : has(c, 'WordDocument') ? 'doc' :
        has(c, 'Workbook') || has(c, 'Book') ? 'xls' : has(c, 'PowerPoint Document') ? 'ppt' : 'cfb';
    } else if (startsWith(h, [0x89, 0x50, 0x4E, 0x47]) || startsWith(h, [0xFF, 0xD8, 0xFF]) || ascii(h, 4) === 'GIF8' || (ascii(h, 4) === 'RIFF' && ascii(h.subarray ? h.subarray(8) : h.slice(8), 4) === 'WEBP')) kind = 'image';
    else {
      kind = textKind(h) || 'binary';
      // A file named .txt that starts with markup is still read as text (people keep HTML source as .txt).
      if ((kind === 'html' || kind === 'svg') && (ext === '.txt' || ext === '.md' || ext === '.csv' || ext === '.log')) kind = 'txt';
      // A file named .html whose start is plain text (a fragment) is still HTML.
      if (kind === 'txt' && (EXT[ext] === 'html' || EXT[ext] === 'svg')) kind = EXT[ext];
    }
    var readable = !!READ[kind], named = EXT[ext] || null;
    var out = { kind: kind, readable: readable, label: readable ? READ[kind] : NOT[kind][0], reason: readable ? null : NOT[kind][1], mismatch: !!named && named !== kind };
    if (out.mismatch) out.named = named;
    return out;
  }

  // Stream names of an OLE compound file are stored in UTF-16LE in its directory; finding
  // the known ones is enough to tell a .hwp from a .doc, .xls or .ppt.
  var CFB = ['FileHeader', 'HwpSummaryInformation', 'BodyText', 'WordDocument', 'Workbook', 'Book', 'PowerPoint Document', 'EncryptedPackage'];
  function cfbNames(b) {
    var found = [];
    CFB.forEach(function (name) {
      var n = name.length, first = name.charCodeAt(0);
      // directory entries start at multiples of 128 bytes within directory sectors
      for (var i = 0; i + 2 * n <= b.length; i += 128) {
        if (b[i] !== first || b[i + 1] !== 0) continue;
        var ok = true;
        for (var k = 1; k < n && ok; k++) ok = b[i + 2 * k] === name.charCodeAt(k) && b[i + 2 * k + 1] === 0;
        if (ok && b[i + 2 * n] === 0 && b[i + 2 * n + 1] === 0) { found.push(name); break; }
      }
    });
    return found;
  }

  var api = { detect: detect, cfbNames: cfbNames, READ: READ };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.UrtziKind = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
