// The document model owns reading order. Paint fragments refer to UTF-16
// offsets in this text even after a width change or a field rearrangement.
var performance = { now: function () { return Date.now(); } };
var nativeDocument = (function (engine) {
  'use strict';
  let doc, widths, commands, pages, shifts, readingWidth = 760;
  function measure(font, word) {
    let cache = widths.get(font);
    if (!cache) { cache = new Map(); widths.set(font, cache); }
    if (!cache.has(word)) cache.set(word, typeof UrtziFont !== 'undefined' ? UrtziFont.hostWidth(font, word, measureNative) : measureNative(font, word));
    return cache.get(word);
  }
  measure.clusters = function (word) { return JSON.parse(clusterNative(word)); };
  measure.isLetter = function (ch) { return isLetter(ch.codePointAt(0)); };

  // Pages sent from Chrome carry the page width Chrome laid them out at (urtzi-width). Their
  // margins and paddings are Chrome's pixel values for that width, so squeezing them into the
  // 760px reading column leaves a thin strip of text. Such pages get their own width instead
  // (older captures without it: 1280). Ordinary documents keep the 760px column.
  function pageWidth(d) {
    let captured = false, width = 0;
    (function walk(n) {
      if (!n || width) return;
      if (n.tag === 'meta' && n.attrs) {
        if (n.attrs.name === 'urtzi-captured') captured = true;
        if (n.attrs.name === 'urtzi-width') width = parseFloat(n.attrs.content) || 0;
      }
      for (const c of n.children || []) walk(c);
    })(d && d.dom);
    if (width) return Math.max(760, Math.min(2400, width));
    return captured ? 1280 : 760;
  }
  // Chrome reports `margin: 0 auto` as the pixels it worked out for its own width (612.5px
  // each side on a 1905px window). Kept as pixels, they squeeze the column when Urtzi's
  // window is narrower (a 145px strip). So, for pages from Chrome only: lay the page out
  // once at Chrome's width and turn equal side margins that exactly centre a block in its
  // parent back into auto margins, with the block's width as its maximum.
  function restoreAutoMargins(d, width) {
    engine.layoutDocument(d, width, measure, { budget: 0, readingWidth: width });
    let changed = 0;
    (function walk(box) {
      const kids = box.children || [];
      const inner = box.w - box.cs.padding[1] - box.cs.padding[3] - 2 * box.cs.borderWidth;
      if (!box.cs.flexRow && !box.grid && box.cs.layout === 'flow') for (const k of kids) {
        const cs = k.cs, m = cs.margin;
        if (!k.node || k.kind === 'text' || cs.floatSide || cs.width != null || cs.autoLeft || cs.autoRight) continue;
        if (m[1] >= 8 && Math.abs(m[1] - m[3]) < 1 && Math.abs(k.w + m[1] + m[3] - inner) < 2) {
          m[1] = 0; m[3] = 0; cs.autoLeft = true; cs.autoRight = true;
          cs.maxWidth = typeof cs.maxWidth === 'number' ? Math.min(cs.maxWidth, k.w) : k.w;
          changed++;
        }
      }
      for (const k of kids) walk(k);
    })(d.rootBox);
    return changed;
  }
  function useDocument(next) {
    doc = next; aiSpans = null;
    readingWidth = pageWidth(next);
    widths = new Map(); commands = []; pages = []; shifts={};
    if (readingWidth !== 760 && next.rootBox && !next.sections) {
      try { restoreAutoMargins(next, readingWidth); } catch (e) { /* keep the page as saved */ }
    }
    return doc.plainText;
  }
  function open(html) { return useDocument(engine.loadDocument(html, { selectable:true,tableView:typeof UrtziChart!=='undefined'?UrtziChart.tableView:null })); }
  function openWord(json) { return useDocument(wordPages.open(JSON.parse(json))); }
  // Start screen: the page is generated from host data (recent files, now) by start-page.js.
  function openStart(json) { return open(UrtziStart.html(JSON.parse(json))); }
  // The examples (start-page.js) for the top bar's 예제 menu.
  function examples() { return JSON.stringify(UrtziStart.examples); }
  // Research board: drawn from a memory log by memory-board.js, with the person's
  // decision links. The host honours those urtzi: links only while this board is shown.
  // Settings page: generated from host data by settings-page.js, like the start screen.
  function openSettings(json) { return open(UrtziSettings.html(JSON.parse(json))); }
  function openBoard(logText) { return open(UrtziMemory.boardHtml(logText, { app: true })); }
  function memoryNote(logText, id) { return JSON.stringify(UrtziMemory.note(logText, id)); }
  function memoryEvent(logText, eventJson) { return UrtziMemory.eventLine(logText, JSON.parse(eventJson)); }
  function memoryWithout(logText, id) { return UrtziMemory.without(logText, id); }
  // Reader worker on the open document (any format: the reader's own text).
  // Excel: the workbook's parts in, a document of tables out; the sheets are kept for cell ranges.
  var lastBook = null;
  function openSheet(partsJson, title) {
    var book = UrtziSheet.read(JSON.parse(partsJson));
    var plain = open(UrtziSheet.toHtml(book, { title: title }));
    lastBook = book;
    return plain;
  }
  function sheetCells(sheet, range) {
    if (!lastBook) throw new Error('no workbook is open');
    if (aiSpans) throw new Error('the person hid ranges of this workbook from AI, so its cells are not read one by one; use read_open_document');
    return JSON.stringify(UrtziSheet.cells(lastBook, sheet || null, range || null));
  }
  // Ranges of the open document the person hid from AI (cli/masks.js, found by the app):
  // [[start, end], ...] in plainText offsets, or null. Set again after every open; what goes
  // to an AI (report, AI summary, sheet cells) is read through aiText() and aiHeadings().
  var aiSpans = null;
  function setAiMask(spansJson) { var s = spansJson ? JSON.parse(spansJson) : null; aiSpans = s && s.length ? s : null; return aiSpans ? aiSpans.length : 0; }
  function aiText(text, offset) {
    if (!aiSpans) return text;
    var out = null, end = offset + text.length;
    aiSpans.forEach(function (s) {
      if (s[1] <= offset || s[0] >= end) return;
      if (!out) out = text.split('');
      for (var i = Math.max(s[0], offset); i < Math.min(s[1], end); i++) if (out[i - offset] !== '\n' && out[i - offset] !== '\t') out[i - offset] = '\u2588';
    });
    return out ? out.join('') : text;
  }
  // Headings with their text read again from the masked text; one without a place is left out.
  function aiHeadings(heads, plain) {
    if (!aiSpans) return heads;
    return heads.filter(function (h) { return h.start != null && h.end != null; })
      .map(function (h) { var c = {}; for (var k in h) c[k] = h[k]; c.text = plain.slice(h.start, h.end).replace(/\s+/g, ' '); return c; });
  }
  function reportCurrent(sentences) {
    var heads = [];
    try { heads = UrtziWeb.headings(engine, doc); } catch (e) { heads = []; }
    var plain = aiText(doc ? doc.plainText || '' : '', 0);
    return JSON.stringify(UrtziReader.report(plain, { headings: aiHeadings(heads, plain), sentences: sentences || 5 }));
  }
  function reportText(plain, headingsJson, sentences) {
    return JSON.stringify(UrtziReader.report(plain, { headings: JSON.parse(headingsJson || '[]'), sentences: sentences || 5 }));
  }
  // A fetched web page read on the side: the open document stays as it is.
  function webRead(html, url, scope) {
    var p = UrtziWeb.prepare(html, scope, function (href) { return resolveUrlNative(url, href); });
    var page = engine.loadDocument(p.html, { selectable: true });
    return JSON.stringify({ title: p.title, scope: p.scope, embedded: p.embedded, shell: p.shell.shell ? p.shell : null, plain: page.plainText, headings: UrtziWeb.headings(engine, page) });
  }
  // Planner (engine/planner.js): the schedule page, and a few pure functions for the host.
  // A font file the person chose (engine/font-metrics.js): parse once (the host caches the
  // metrics JSON), then measure with it. fontUse('') goes back to Windows' fonts.
  function fontLoad(base64, index) { return JSON.stringify(UrtziFont.parse(UrtziFont.base64(base64), index)); }
  function fontFaces(base64) { return JSON.stringify(UrtziFont.faces(UrtziFont.base64(base64))); }
  // What a file really is (engine/file-kind.js); the host gathers head bytes and names.
  function fileKind(infoJson) { var info = JSON.parse(infoJson); info.head = new Uint8Array(info.head || []); return JSON.stringify(UrtziKind.detect(info)); }
  // A Hangul HWPX document (engine/hwpx-reader.js) from its parts { name: text }.
  var hwpxSkipped = [];
  function openHwpx(partsJson, title) { var d = UrtziHwpx.read(JSON.parse(partsJson), { title: title }); hwpxSkipped = d.skipped; return open(d.html); }
  function hwpxSkippedJson() { return JSON.stringify(hwpxSkipped); }
  function fontWidth(font, text) { return String(measure(font, text)); }
  function fontUse(metricsJson) { widths = new Map(); return UrtziFont.use(metricsJson ? JSON.parse(metricsJson) : null); }
  function openPlan(logText, optsJson) { return open(UrtziPlan.pageHtml(logText, JSON.parse(optsJson || '{}'))); }
  var PLAN_CALLS = { select: 1, candidates: 0, replay: 1, eventLine: 1, find: 1, clean: 1, parseWhen: 1, isWhen: 1, reminderTimes: 1, due: 1, upcoming: 1, agenda: 1, describe: 1, whenText: 1 };
  function planCall(name, argsJson) {
    if (!PLAN_CALLS[name]) throw new Error('unknown planner call ' + name);
    var args = JSON.parse(argsJson || '[]');
    if (name === 'due' || name === 'upcoming' || name === 'agenda') args[0] = UrtziPlan.replay(args[0]).items;   // log text in, items used
    if (name === 'find' || name === 'select') args[0] = UrtziPlan.replay(args[0]).items;
    var r = UrtziPlan[name].apply(null, args);
    return r === undefined ? 'null' : typeof r === 'string' && name === 'eventLine' ? r : JSON.stringify(r);
  }
  // Dates in the open document (reader worker), as schedule candidates with their sentences.
  function planCandidates(today) {
    var plain = doc ? doc.plainText : '';
    return JSON.stringify(UrtziPlan.candidates(UrtziReader.report(plain, { dates: 60 }), plain, today));
  }
  // Side panes (engine/side-panes.js): outline, topics and the right pane's local cards.
  function sidePanes(today) {
    var plain = doc ? doc.plainText || '' : '', heads = [];
    try { heads = UrtziWeb.headings(engine, doc); } catch (e) { heads = []; }
    var report = UrtziReader.report(plain, { headings: heads, sentences: 6, dates: 60 });
    var candidates = [];
    try { candidates = UrtziPlan.candidates(report, plain, today); } catch (e) { candidates = []; }
    var panes = UrtziSide.panes(plain, heads, report, candidates);
    panes.candidates = candidates;
    return JSON.stringify(panes);
  }
  // AI summary of the open document's sections (side-panes.js): the request to send, and the
  // answer checked against the document (only sentences whose quote is in their section).
  function currentSections() {
    var plain = doc ? doc.plainText || '' : '', heads = [];
    try { heads = UrtziWeb.headings(engine, doc); } catch (e) { heads = []; }
    return { plain: plain, list: UrtziSide.sections(plain, heads) };
  }
  // Document map (doc-map.js) of the open document; summaryJson: the AI summary kept on this PC, or ''.
  function docMap(summaryJson) {
    var plain = doc ? doc.plainText || '' : '', heads = [];
    try { heads = UrtziWeb.headings(engine, doc); } catch (e) { heads = []; }
    var summary = null;
    try { summary = summaryJson ? JSON.parse(summaryJson) : null; } catch (e) { summary = null; }
    return JSON.stringify(UrtziMap.build(plain, heads, { summary: summary }));
  }
  // What an AI summary sees: the masked text and sections.
  function aiSections() {
    var plain = aiText(doc ? doc.plainText || '' : '', 0), heads = [];
    try { heads = UrtziWeb.headings(engine, doc); } catch (e) { heads = []; }
    heads = aiHeadings(heads, plain);
    return { plain: plain, list: UrtziSide.sections(plain, heads) };
  }
  function summaryRequest(budget) { var c = aiSections(); return JSON.stringify(UrtziSide.summaryRequest(c.plain, c.list, budget || 60000)); }
  function readSummary(answer) { var c = aiSections(); return JSON.stringify(UrtziSide.readSummary(answer, c.plain, c.list)); }
  // Evidence check (evidence-check.js): each sentence of an AI answer against the text it was about.
  // plain: the text the answer's citations point into; empty means the open document.
  function evidenceCheck(answer, plain) { return JSON.stringify(UrtziEvidence.check(answer, plain || (doc ? doc.plainText || '' : ''))); }
  // Notes in the memory log whose evidence is in this file (rejected ones left out), for the
  // right pane: id, status, who proposed it, text and the evidence range.
  function memoryFor(logText, file) {
    var want = String(file || '').toLowerCase(), out = [];
    UrtziMemory.replay(logText).notes.forEach(function (n) {
      if (n.status === 'rejected') return;
      n.evidence.forEach(function (e, i) {
        if (!e || String(e.file || '').toLowerCase() !== want || typeof e.start !== 'number' || typeof e.end !== 'number') return;
        out.push({ id: n.id, status: n.status, by: n.by, topic: n.topic, text: n.text, evidence: i, start: e.start, end: e.end, quote: e.quote || '' });
      });
    });
    return JSON.stringify(out);
  }
  // Where each source offset is drawn (y of its line, -1 if not drawn), in one pass.
  function tops(offsetsJson) {
    var offsets = JSON.parse(offsetsJson), order = offsets.map(function (o, i) { return i; });
    order.sort(function (a, b) { return offsets[a] - offsets[b]; });
    var sorted = order.map(function (i) { return offsets[i]; }), found = sorted.map(function () { return -1; });
    for (var k = 0; k < commands.length; k++) {
      var c = commands[k];
      if (!c || c.offset == null || !c.text) continue;
      var lo = 0, hi = sorted.length;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (sorted[mid] < c.offset) lo = mid + 1; else hi = mid; }
      for (var j = lo; j < sorted.length && sorted[j] < c.offset + c.text.length; j++) if (found[j] < 0 || c.y < found[j]) found[j] = c.y;
    }
    var out = offsets.map(function () { return -1; });
    order.forEach(function (i, j) { out[i] = found[j] >= 0 ? found[j] : locate(offsets[i], false); });
    return JSON.stringify(out);
  }
  function memorySearch(logText, query, limit) { return JSON.stringify(UrtziMemory.search(logText, query, limit)); }
  function openText(source) {
    const next = engine.loadDocument('<body style="padding:24px;font-family:Malgun Gothic;line-height:1.65"></body>');
    next.plainText = source.replace(/\r\n?/g, '\n');
    const cs = next.rootBox.cs;
    let offset = 0;
    next.rootBox.children = next.plainText.split('\n').map((text, i) => {
      const run = { text, cs, offset };
      offset += text.length + 1;
      return { id:i+2, kind:'text', literal:true, inlines:[run], cs, x:0, y:0, w:0, h:0, lines:[] };
    });
    return useDocument(next);
  }
  // Groups retain paint order, including backgrounds that extend across
  // several screens. Only commands intersecting the requested window cross
  // into .NET. Scroll requests reuse both the layout and this directory.
  function bounds(c) {
    if (c.svgClip) return [c.svgClip[1],c.svgClip[1]+c.svgClip[3]];
    if (c.t==='arc') return [c.cy-c.r-2*(c.sw||0),c.cy+c.r+2*(c.sw||0)];
    if (c.t==='path') {
      let lo=Infinity,hi=-Infinity;
      for (const p of c.d) for (let j=2;j<p.length;j+=2) {lo=Math.min(lo,p[j]);hi=Math.max(hi,p[j]);}
      return [lo-2*(c.sw||0),hi+2*(c.sw||0)];
    }
    if (c.t === 'text') {
      const margin = Math.max(32, c.lineHeight || 0, parseFloat((c.font.match(/([\d.]+)px/) || [0, 16])[1]) * 1.5);
      return [c.y - margin, c.y + margin];
    }
    const margin = (c.sw || 0) / 2 + 1;
    return [c.y - margin, c.y + (c.h || 0) + margin];
  }
  function layout(width, top, height) {
    if (doc.sections) commands = wordPages.layout(doc, Number(width), measure);
    else {
      engine.layoutDocument(doc, Number(width), measure, { budget: 0, readingWidth: readingWidth });
      commands = engine.paintDocument(doc, { selectable: true });
    }
    pages = [];
    for (let i = 1; i < commands.length; i++) {
      let page = pages[pages.length-1];
      if (!page || i === page.end) {
        page = { start: i, end: Math.min(i + 128, commands.length), lo: Infinity, hi: -Infinity };
        pages.push(page);
      }
      const range = bounds(commands[i]);
      page.lo = Math.min(page.lo, range[0]); page.hi = Math.max(page.hi, range[1]);
    }
    return viewport(top, height);
  }
  function scrollTable(table,x) {shifts[table]=Math.max(0,x);}
  function visibleCommand(src) {
    if(!src.table) return src;
    const shift=Math.min(src.range,shifts[src.table] || 0);
    const c=Object.assign(engine.translateCommand(src,src.t==='tableBar'?0:-shift,0),{shift});
    if(c.t==='tableBar') return c;
    const w=c.t==='text' ? c.width : c.w;
    if(c.x+w<c.clipX || c.x>c.clipX+c.clipW) return null;
    return c;
  }
  function viewport(top, height) {
    if (height === undefined) return JSON.stringify({height:doc.height, commands:commands.map(visibleCommand).filter(Boolean)});
    const visibleTop = Math.max(0, Math.min(top, doc.height-height));
    const buffer = Math.min(192, height/2);
    const from = Math.max(0,visibleTop-buffer), to = visibleTop+height+buffer;
    const out = [commands[0]];
    for (const p of pages) {
      if (p.hi < from || p.lo > to) continue;
      for (let i=p.start; i<p.end; i++) {
        const range=bounds(commands[i]);
        if (range[0] <= to && range[1] >= from) {
          const c=visibleCommand(commands[i]); if(c) out.push(c);
        }
      }
    }
    return JSON.stringify({height:doc.height, from:from, to:to, commands:out});
  }
  function nearest(x,y) {
    let best=null, bestY=Infinity, bestX=Infinity;
    for (const source of commands) {
      if(source.offset==null) continue;
      const c=visibleCommand(source); if(!c) continue;
      const dy=Math.max(0,Math.abs(c.y-y)-c.lineHeight/2);
      const dx=Math.max(0,c.x-x,x-c.x-c.width);
      if (dy<bestY || (dy===bestY && dx<bestX)) { best=c; bestX=dx; bestY=dy; }
    }
    return JSON.stringify(best);
  }
  // Link under a point (document coordinates), after table scrolling; '' when none.
  function linkAt(x,y) {
    const visible=[];
    for (const source of commands) { if(!source.href) continue; const c=visibleCommand(source); if(c) visible.push(c); }
    return engine.linkAt(visible,x,y) || '';
  }
  // In-document link: '#id', or the page's own address with '#id' (a page sent from Chrome
  // keeps its address in <meta name="urtzi-source">). Returns the y to scroll to (the target's
  // line, revealing it in a scrolled table), -1 when no element has that id, -2 when the link
  // points outside this document.
  function anchor(href) {
    href = String(href || '').trim();
    const hash = href.indexOf('#');
    if (hash < 0 || !doc) return -2;
    if (hash > 0) {
      let source = '';
      (function walk(n) {
        if (!n || source) return;
        if (n.tag === 'meta' && n.attrs && n.attrs.name === 'urtzi-source') source = n.attrs.content || '';
        for (const c of n.children || []) walk(c);
      })(doc.dom);
      // The same address, written with or without percent-encoding.
      const same = (u) => { try { return decodeURI(u); } catch (e) { return u; } };
      const page = source.split('#')[0];
      if (!page || same(href.slice(0, hash)) !== same(page)) return -2;
    }
    const offset = engine.anchorOffset(doc, href.slice(hash + 1));
    if (offset < 0) return -1;
    const y = locate(offset, true);
    return y >= 0 ? y : doc.height || 0;
  }
  function step() {
    if (doc.sections) return 0;
    const result = engine.solveStep(doc, { budget: 32, timeMs: 3 });
    return (result.changed ? 1 : 0) + (result.converged ? 0 : 2);
  }
  function locate(offset,reveal) {
    let next=null;
    for(const c of commands) {
      if(c.offset==null) continue;
      if(c.offset<=offset && offset<c.offset+c.text.length) {
        if(reveal && c.table) {
          const left=c.x-c.clipX, current=Math.min(c.range,shifts[c.table] || 0);
          if(left<current || left+c.width>current+c.clipW)
            scrollTable(c.table,Math.min(c.range,Math.max(0,left-4)));
        }
        return c.y;
      }
      if(c.offset>=offset && (!next || c.offset<next.offset)) next=c;
    }
    return next ? next.y : -1;
  }
  // F12 inspector (engine/inspect.js): the boxes and line under a point, and the outlines of a band.
  function inspectAt(x, y) { return JSON.stringify(UrtziInspect.at(doc, doc && doc.plainText, Number(x), Number(y))); }
  function inspectFrame(top, height) { return JSON.stringify(UrtziInspect.frame(doc, Number(top), Number(height))); }
  function imageSources() { return JSON.stringify(doc.imageSources || {}); }
  function accessibleTables(){
    const tables=[];
    if(!doc)return '[]';
    if(doc.sections){
      for(const id of Object.keys(doc.tables)){
        const t=doc.tables[id],cells=[],above=[];
        t.rows.forEach((row,i)=>{let j=0;for(const cell of row.cells){
          if(cell.joinTop && above[j])above[j].depth++;
          else {const c={text:cell.text,row:i,col:j,span:cell.span,depth:1,header:Number(id)<0 && i===0};
            cells.push(c);above[j]=c;}
          j+=cell.span;
        }});
        tables.push({name:'문서 표',rows:t.rows.length,cols:t.columns,cells});
      }
    }else for(const b of engine.walkBoxes(doc.rootBox))if(b.grid){
      tables.push({name:b.grid.caption?b.grid.caption.node.children.map(n=>n.text||'').join(''):'문서 표',
        rows:b.grid.rows.length,cols:b.grid.count,cells:b.children.map(c=>({text:c.cellText,row:c.row,col:c.col,
          span:c.span,depth:Math.min(c.depth,b.grid.rows.length-c.row),header:c.node.tag==='th',rowHeader:c.node.attrs.scope==='row'}))});
    }
    return JSON.stringify(tables);
  }
  return { setAiMask, anchor, inspectAt, inspectFrame, docMap, examples, sidePanes, tops, memoryFor, summaryRequest, readSummary, evidenceCheck, open, openStart, openSettings, openBoard, openPlan, fontLoad, fontFaces, fontUse, fontWidth, fileKind, openHwpx, hwpxSkipped: hwpxSkippedJson, planCall, planCandidates, memoryNote, memoryEvent, memoryWithout, memorySearch, reportCurrent, reportText, webRead, openSheet, sheetCells, openText, openWord, imageSources, accessibleTables, layout, viewport, nearest, scrollTable, step, locate, linkAt };
})(UrtziEngine);
