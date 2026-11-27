#!/usr/bin/env node
// Urtzi command-line host. Runs the shared engine without a window and prints
// the layout as JSON (schema "urtzi.layout/1"). Node.js 18+; no packages.
//
//   node cli/urtzi.js render <file> [--width 760] [--commands] [--pretty]
//   node cli/urtzi.js query  <file> [--width 760] (--at N | --find TEXT | --region x,y,w,h | --overflow)
//   node cli/urtzi.js board  <cards.json> [--width 900] [--explain]
//   node cli/urtzi.js --version
//
// Input: .html .htm .svg (engine HTML path) and .txt (literal text, UTF-8).
// DOCX and PDF readers live in the Windows host and are not available here.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const E = require(path.join(ROOT, 'engine', 'urtzi-engine.js'));
const C = require(path.join(ROOT, 'engine', 'urtzi-chart.js'));

const SCHEMA = 'urtzi.layout/1';
const BOARD_SCHEMA = 'urtzi.board/1';
const CLI_VERSION = '0.4.1';
const MAX_SOLVE_ROUNDS = 400;

// ---------------------------------------------------------------- measure
// Approximate, deterministic widths by character class. Every host that wants the
// same numbers can reproduce this table; it uses only + and * on the font size.
// Real glyph widths differ, which is why the output records measure.kind.
function fontSize(font) {
  const m = /([\d.]+)px/.exec(font);
  return m ? Number(m[1]) : 16;
}
function charEm(cp) {
  if (cp === 0x20 || cp === 0xA0) return 0.3;
  if (cp === 0x09) return 1.2;
  if ((cp >= 0x1100 && cp <= 0x11FF) || (cp >= 0x2E80 && cp <= 0x9FFF) || (cp >= 0xAC00 && cp <= 0xD7A3) ||
      (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0xFF01 && cp <= 0xFF60) || (cp >= 0x3000 && cp <= 0x303F)) return 1;
  if (cp >= 0x1F000) return 1.1;                       // emoji and pictographs
  if (cp >= 0x41 && cp <= 0x5A) return 0.65;           // A-Z
  if (cp === 0x6D || cp === 0x77) return 0.8;          // m w
  if (cp === 0x69 || cp === 0x6C || cp === 0x6A) return 0.25; // i l j
  if (cp >= 0x61 && cp <= 0x7A) return 0.52;           // a-z
  if (cp >= 0x30 && cp <= 0x39) return 0.55;           // 0-9
  if (cp >= 0x300 && cp <= 0x36F) return 0;            // combining marks
  if (cp < 0x80) return 0.32;                          // ASCII punctuation
  return 0.6;
}
function approxMeasure() {
  const cache = new Map();
  function measure(font, text) {
    const key = font + '\u0000' + text;
    let w = cache.get(key);
    if (w !== undefined) return w;
    const size = fontSize(font), bold = /(^|\s)(bold|[6-9]00)(\s|$)/.test(font) ? 1.05 : 1;
    let em = 0;
    for (const ch of text) em += charEm(ch.codePointAt(0));
    w = em * size * bold;
    cache.set(key, w);
    return w;
  }
  // Base character plus combining marks; surrogate pairs and ZWJ sequences stay whole.
  measure.clusters = (text) => text.match(/(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\uD800-\uDFFF])[̀-ͯ️]*(?:‍(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\uD800-\uDFFF])[️]?)*/g) || [];
  measure.isLetter = (ch) => /\p{L}/u.test(ch);
  measure.kind = 'approx';
  return measure;
}
function loadMeasure(file) {
  if (!file) return approxMeasure();
  const m = require(path.resolve(file));
  const measure = typeof m === 'function' ? m : m.measure;
  if (typeof measure !== 'function') throw usage('--measure module must export measure(font, text)');
  measure.kind = measure.kind || 'module:' + path.basename(file);
  return measure;
}

// ---------------------------------------------------------------- documents
function typeOf(name) {
  const ext = path.extname(name).toLowerCase();
  const type = ext === '.txt' ? 'txt' : ext === '.svg' ? 'svg' : (ext === '.html' || ext === '.htm') ? 'html' : null;
  if (!type) throw usage('unsupported input ' + (ext || name) + ' (html, htm, svg, txt; DOCX/PDF need the Windows host)');
  return type;
}
function sourceFromBytes(bytes, type, name) {
  let text = bytes.toString('utf8');
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  return { file: name, type, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), text };
}
function readSource(file) { return sourceFromBytes(fs.readFileSync(file), typeOf(file), file); }
// In-memory input (used by the MCP server): same bytes in, same JSON out.
function sourceFromText(text, type, name) {
  if (!['html', 'svg', 'txt'].includes(type)) throw usage('type must be html, svg or txt');
  return sourceFromBytes(Buffer.from(String(text), 'utf8'), type, name || 'inline.' + type);
}

// Mirrors engine/native-document.js so the CLI and Urtzi.exe follow one path.
function openDocument(src) {
  if (src.type !== 'txt') {
    const html = src.type === 'svg' ? '<body style="margin:0">' + src.text + '</body>' : src.text;
    return E.loadDocument(html, { selectable: true, tableView: C.tableView });
  }
  const doc = E.loadDocument('<body style="padding:24px;font-family:Malgun Gothic;line-height:1.65"></body>');
  doc.plainText = src.text.replace(/\r\n?/g, '\n');
  const cs = doc.rootBox.cs;
  let offset = 0;
  doc.rootBox.children = doc.plainText.split('\n').map((text, i) => {
    const run = { text, cs, offset };
    offset += text.length + 1;
    return { id: i + 2, kind: 'text', literal: true, inlines: [run], cs, x: 0, y: 0, w: 0, h: 0, lines: [] };
  });
  return doc;
}

// Deterministic: field solving runs by evaluation budget, never by wall clock.
function layout(doc, width, measure, readingWidth) {
  E.layoutDocument(doc, width, measure, { budget: 0, readingWidth: readingWidth || undefined });
  let rounds = 0, converged = true;
  for (; rounds < MAX_SOLVE_ROUNDS; rounds++) {
    const r = E.solveStep(doc, { budget: 200 });
    converged = r.converged;
    if (r.converged) break;
  }
  return { rounds, converged, commands: E.paintDocument(doc, { selectable: true }) };
}

function collectWarnings(doc) {
  const out = [];
  for (const box of E.walkBoxes(doc.rootBox))
    if (box.replaced && box.replaced.warnings) for (const w of box.replaced.warnings) out.push(w);
  return out;
}

// Consecutive text commands on one baseline form one visual line. Paint order is
// box by box, so neighbouring cards at the same height do not merge.
function linesOf(commands, plain) {
  const lines = [];
  let cur = null;
  for (const c of commands) {
    if (c.t !== 'text' || c.offset == null) { if (c.t !== 'text') cur = null; continue; }
    const lh = c.lineHeight || fontSize(c.font) * 1.4;
    const right = c.x + (c.width || 0);
    if (cur && cur.mid === c.y && cur.h === lh && c.offset >= cur.end && c.x >= cur.right - 0.5) {
      cur.right = Math.max(cur.right, right); cur.end = c.offset + c.text.length; cur.frags.push(c);
    } else {
      cur = { mid: c.y, h: lh, left: c.x, right, start: c.offset, end: c.offset + c.text.length, frags: [c] };
      lines.push(cur);
    }
  }
  return lines.map((l) => ({
    x: round(l.left), y: round(l.mid - l.h / 2), w: round(l.right - l.left), h: round(l.h),
    start: l.start, end: l.end, text: plain.slice(l.start, l.end).replace(/\n/g, ' '),
    font: l.frags[0].font,
    ...(l.frags[0].table ? { table: l.frags[0].table } : {}),
  }));
}

function overflowOf(lines, commands, width) {
  const out = [];
  for (const l of lines)
    if (!l.table && (l.x < -0.5 || l.x + l.w > width + 0.5))
      out.push({ kind: 'line', start: l.start, end: l.end, x: l.x, w: l.w, by: round(Math.max(-l.x, l.x + l.w - width)) });
  for (const c of commands)
    if (c.t === 'tableBar' && c.range > 0) out.push({ kind: 'tableScroll', table: c.table, hidden: round(c.range) });
  return out;
}

function round(v) { return Math.round(v * 100) / 100; }

function render(src, opts) {
  const measure = loadMeasure(opts.measure);
  const doc = openDocument(src);
  const width = opts.width;
  const run = layout(doc, width, measure, opts.readingWidth);
  const plain = doc.plainText || '';
  const lines = linesOf(run.commands, plain);
  const out = {
    schema: SCHEMA,
    engine: E.version, cli: CLI_VERSION,
    source: { name: path.basename(src.file), type: src.type, bytes: src.bytes, sha256: src.sha256 },
    viewport: { width, readingWidth: opts.readingWidth || null },
    measure: { kind: measure.kind, exact: measure.kind !== 'approx' },
    solve: { rounds: run.rounds, converged: run.converged },
    height: round(doc.height),
    text: plain,
    lines,
    overflow: overflowOf(lines, run.commands, width),
    warnings: collectWarnings(doc),
    stats: { commands: run.commands.length, lines: lines.length, characters: plain.length },
  };
  if (opts.commands) out.commands = run.commands;
  return { out, lines, measure, commands: run.commands, plain };
}

// ---------------------------------------------------------------- queries
function charRect(line, offset, measure) {
  for (const f of line.fragsSrc) {
    if (offset < f.offset || offset >= f.offset + f.text.length) continue;
    const k = offset - f.offset;
    const x0 = f.x + measure(f.font, f.text.slice(0, k));
    const x1 = f.x + measure(f.font, f.text.slice(0, k + 1));
    return { x: round(x0), y: line.y, w: round(x1 - x0), h: line.h };
  }
  return null;
}
function attachFrags(lines, commands) {
  const frags = commands.filter((c) => c.t === 'text' && c.offset != null);
  for (const l of lines) l.fragsSrc = frags.filter((f) => f.offset >= l.start && f.offset < l.end && Math.abs(f.y - (l.y + l.h / 2)) < 0.01);
}
function query(r, opts) {
  const { out, lines, measure, commands, plain } = r;
  attachFrags(lines, commands);
  const strip = (l) => ({ x: l.x, y: l.y, w: l.w, h: l.h, start: l.start, end: l.end, text: l.text });
  const base = { schema: SCHEMA + '#query', source: out.source, viewport: out.viewport, measure: out.measure };
  if (opts.at != null) {
    const n = opts.at;
    if (!(n >= 0 && n < plain.length)) throw usage('--at must be within 0..' + (plain.length - 1));
    const line = lines.find((l) => n >= l.start && n < l.end);
    return Object.assign(base, { at: n, char: plain[n], line: line ? strip(line) : null, rect: line ? charRect(line, n, measure) : null });
  }
  if (opts.find != null) {
    const hits = [];
    for (let i = plain.indexOf(opts.find); i >= 0 && opts.find; i = plain.indexOf(opts.find, i + 1)) {
      const end = i + opts.find.length, rects = [];
      for (const l of lines) {
        if (l.end <= i || l.start >= end) continue;
        const a = charRect(l, Math.max(i, l.start), measure), b = charRect(l, Math.min(end, l.end) - 1, measure);
        if (a && b) rects.push({ x: a.x, y: l.y, w: round(b.x + b.w - a.x), h: l.h });
      }
      hits.push({ start: i, end, rects });
      if (hits.length >= 1000) break;
    }
    return Object.assign(base, { find: opts.find, count: hits.length, hits });
  }
  if (opts.region) {
    const [x, y, w, h] = opts.region;
    const hit = lines.filter((l) => l.x < x + w && l.x + l.w > x && l.y < y + h && l.y + l.h > y).sort((a, b) => a.start - b.start);
    return Object.assign(base, { region: { x, y, w, h }, lines: hit.map(strip), text: hit.map((l) => l.text).join('\n') });
  }
  if (opts.overflow) return Object.assign(base, { overflow: out.overflow });
  throw usage('query needs --at, --find, --region or --overflow');
}

// ---------------------------------------------------------------- board
function board(file, opts) { return boardFrom(JSON.parse(fs.readFileSync(file, 'utf8')), opts); }
function boardFrom(input, opts) {
  const cards = Array.isArray(input) ? input : input.cards;
  if (!Array.isArray(cards)) throw usage('board input must be an array of cards or {cards:[...]}');
  for (const c of cards) if (typeof c.id !== 'string' || !(c.w > 0) || !(c.h > 0)) throw usage('each card needs string id, w > 0, h > 0');
  const o = Object.assign({}, input.options || {});
  const r = E.layoutBoard(cards, opts.width, o);
  const out = {
    schema: BOARD_SCHEMA, engine: E.version, cli: CLI_VERSION, width: opts.width,
    height: round(r.items.reduce((m, i) => Math.max(m, i.y + i.h), 0)),
    movedFraction: r.movedFraction == null ? null : r.movedFraction,
    items: r.items.map((i) => ({ id: i.id, x: round(i.x), y: round(i.y), w: i.w, h: i.h })),
  };
  if (opts.explain) out.explain = Object.fromEntries(r.items.map((i) => [i.id, r.explain(i.id)]));
  return out;
}

// ---------------------------------------------------------------- arguments
function usage(msg) { const e = new Error(msg); e.usage = true; return e; }
function parse(argv) {
  const o = { cmd: argv[0], file: null, width: null, readingWidth: 760 };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i], v = () => { if (i + 1 >= argv.length) throw usage(a + ' needs a value'); return argv[++i]; };
    if (a === '--width') o.width = Number(v());
    else if (a === '--reading-width') o.readingWidth = Number(v());
    else if (a === '--no-reading-width') o.readingWidth = 0;
    else if (a === '--commands') o.commands = true;
    else if (a === '--pretty') o.pretty = true;
    else if (a === '--measure') o.measure = v();
    else if (a === '--at') o.at = Number(v());
    else if (a === '--find') o.find = v();
    else if (a === '--region') o.region = v().split(',').map(Number);
    else if (a === '--overflow') o.overflow = true;
    else if (a === '--explain') o.explain = true;
    else if (a.startsWith('--')) throw usage('unknown option ' + a);
    else if (!o.file) o.file = a;
    else throw usage('unexpected argument ' + a);
  }
  if (o.width == null) o.width = o.cmd === 'board' ? 900 : 760;
  if (!(o.width > 0 && o.width < 100000)) throw usage('--width must be a positive number');
  if (o.region && (o.region.length !== 4 || o.region.some((n) => !Number.isFinite(n)))) throw usage('--region is x,y,w,h');
  if (o.at != null && !Number.isInteger(o.at)) throw usage('--at must be an integer UTF-16 offset');
  return o;
}

function main(argv) {
  if (argv[0] === '--version') return { text: 'urtzi-cli ' + CLI_VERSION + ' engine ' + E.version };
  if (!['render', 'query', 'board'].includes(argv[0])) throw usage('command must be render, query or board');
  const o = parse(argv);
  if (!o.file) throw usage('missing input file');
  if (!fs.existsSync(o.file)) { const e = new Error('file not found: ' + o.file); e.input = true; throw e; }
  let out;
  if (o.cmd === 'board') out = board(o.file, o);
  else {
    const r = render(readSource(o.file), o);
    out = o.cmd === 'render' ? r.out : query(r, o);
  }
  return { json: out, pretty: o.pretty };
}

if (require.main === module) {
  try {
    const r = main(process.argv.slice(2));
    process.stdout.write(r.text ? r.text + '\n' : JSON.stringify(r.json, null, r.pretty ? 2 : 0) + '\n');
  } catch (e) {
    process.stderr.write('urtzi: ' + e.message + '\n');
    if (e.usage) process.stderr.write('usage: node cli/urtzi.js render|query|board <file> [options]  (see docs/CLI.md)\n');
    process.exit(e.usage ? 2 : 3);
  }
}
module.exports = { main, render, query, boardFrom, readSource, sourceFromText, typeOf, approxMeasure, usage, SCHEMA, BOARD_SCHEMA, CLI_VERSION };
