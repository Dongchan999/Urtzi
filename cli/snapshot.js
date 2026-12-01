// Layout snapshots for continuous integration (docs/SNAPSHOT.md).
//
//   urtzi snapshot <files or folders...> [--width 360,760] [--font f.ttf] [--out urtzi.snap.json]
//   urtzi check [urtzi.snap.json] [--update] [--text]
//
// The engine gives the same lines for the same input, width and font on every machine, so a
// snapshot can be compared exactly: no screenshots, no tolerance for anti-aliasing or GPUs.
// A snapshot keeps, for every file and width, each visual line (its source range, place and
// text) and the overflow. check lays the files out again and says which line changed first,
// from which character of the source, what it was and what it is now, and which overflow is
// new. The file has no time stamps, so it only changes in git when the layout changes.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SNAPSHOT_SCHEMA = 'urtzi.snapshot/1';
const CHECK_SCHEMA = 'urtzi.check/1';
const DEFAULT_FILE = 'urtzi.snap.json';
const READABLE = /\.(html?|svg|txt|xlsx|hwpx)$/i;
const MAX_SHOWN = 5;

function cli() { return require('./urtzi.js'); }
function usage(msg) { return cli().usage(msg); }
const slash = (p) => p.split(path.sep).join('/');

// Files under the given paths (folders walked in name order; hidden folders and node_modules skipped).
function collect(inputs) {
  const out = [];
  const walk = (p) => {
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(p).sort()) {
        if (name.startsWith('.') || name === 'node_modules') continue;
        const child = path.join(p, name);
        if (fs.statSync(child).isDirectory() || READABLE.test(name)) walk(child);
      }
    } else out.push(path.resolve(p));
  };
  for (const p of inputs) { if (!fs.existsSync(p)) throw usage('not found: ' + p); walk(p); }
  return [...new Set(out)];
}

// One file at one width: the lines and overflow, and a hash over them.
function take(file, width, o) {
  const C = cli();
  const r = C.render(C.readSource(file), { width, font: o.font, readingWidth: o.readingWidth });
  const out = r.out;
  const lines = out.lines.map((l) => [l.start, l.end, l.x, l.y, l.w, l.h, l.text]);
  const overflow = out.overflow.map((f) => f.kind === 'line' ? ['line', f.start, f.end, f.by] : [f.kind, f.table, f.hidden]);
  const hash = crypto.createHash('sha256').update(JSON.stringify([out.height, lines, overflow]), 'utf8').digest('hex').slice(0, 16);
  return { width, layout: hash, source: out.source.sha256.slice(0, 16), height: out.height, lines, overflow,
    converged: out.solve.converged, measure: out.measure.kind };
}

function snapshot(inputs, o) {
  if (!inputs.length) throw usage('snapshot <files or folders...> [--width 360,760] [--font f.ttf] [--out ' + DEFAULT_FILE + ']');
  const outFile = path.resolve(o.out || DEFAULT_FILE), base = path.dirname(outFile);
  const files = collect(inputs).filter((f) => f !== outFile);
  if (!files.length) throw usage('no html, svg, txt, xlsx or hwpx files in ' + inputs.join(', '));
  const entries = [];
  for (const file of files) for (const width of o.widths) entries.push(Object.assign({ file: slash(path.relative(base, file)) }, take(file, width, o)));
  const snap = { schema: SNAPSHOT_SCHEMA, engine: require('../engine/urtzi-engine.js').version, cli: cli().CLI_VERSION,
    options: { widths: o.widths, readingWidth: o.readingWidth, font: o.font ? slash(path.relative(base, path.resolve(o.font.replace(/#\d+$/, '')))) + (/#\d+$/.exec(o.font) || [''])[0] : null },
    entries };
  fs.writeFileSync(outFile, JSON.stringify(snap, null, 1) + '\n');
  return { schema: SNAPSHOT_SCHEMA, written: outFile, files: files.length, entries: entries.length,
    layouts: entries.map((e) => ({ file: e.file, width: e.width, layout: e.layout, lines: e.lines.length, height: e.height, overflow: e.overflow.length })) };
}

// The differences between two line lists: the changed span (same lines kept at both ends)
// and the first few lines in it, before and after.
const lineEq = (a, b) => a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3] && a[4] === b[4] && a[5] === b[5] && a[6] === b[6];
const lineOut = (l) => l ? { start: l[0], end: l[1], x: l[2], y: l[3], w: l[4], h: l[5], text: l[6] } : null;
function compareLines(was, now) {
  let head = 0;
  while (head < was.length && head < now.length && lineEq(was[head], now[head])) head++;
  let tail = 0;
  while (tail < was.length - head && tail < now.length - head && lineEq(was[was.length - 1 - tail], now[now.length - 1 - tail])) tail++;
  const before = was.slice(head, was.length - tail), after = now.slice(head, now.length - tail);
  // only moved: the same text in the same ranges, at other places (something above grew or shrank)
  const moved = before.length === after.length && before.every((l, i) => l[0] === after[i][0] && l[1] === after[i][1] && l[6] === after[i][6]);
  const shown = [];
  for (let i = 0; i < Math.max(before.length, after.length) && shown.length < MAX_SHOWN; i++)
    shown.push({ line: head + i + 1, before: lineOut(before[i]), after: lineOut(after[i]) });
  return { firstLine: head + 1, from: (before[0] || after[0] || [null])[0], changedBefore: before.length, changedAfter: after.length,
    kind: moved ? 'moved' : 'rewrapped', lines: shown };
}
const overflowKey = (f) => JSON.stringify(f[0] === 'line' ? [f[0], f[1], f[2]] : f.slice(0, 2));

function check(snapFile, o) {
  const file = path.resolve(snapFile || DEFAULT_FILE);
  if (!fs.existsSync(file)) throw usage('no snapshot at ' + file + '; make one with: urtzi snapshot <files> --out ' + (snapFile || DEFAULT_FILE));
  let snap;
  try { snap = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw usage(file + ' is not JSON: ' + e.message); }
  if (!snap || snap.schema !== SNAPSHOT_SCHEMA || !Array.isArray(snap.entries)) throw usage(file + ' is not an ' + SNAPSHOT_SCHEMA + ' file');
  const base = path.dirname(file), opt = snap.options || {};
  const takeOpts = { readingWidth: opt.readingWidth == null ? 760 : opt.readingWidth,
    font: opt.font ? path.resolve(base, opt.font.replace(/#\d+$/, '')) + (/#\d+$/.exec(opt.font) || [''])[0] : undefined };
  const results = [], fresh = [];
  for (const e of snap.entries) {
    const target = path.resolve(base, e.file);
    if (!fs.existsSync(target)) { results.push({ file: e.file, width: e.width, status: 'missing' }); continue; }
    const now = Object.assign({ file: e.file }, take(target, e.width, takeOpts));
    fresh.push(now);
    const r = { file: e.file, width: e.width, status: now.layout === e.layout ? 'same' : 'changed', layout: now.layout };
    if (r.status === 'changed') {
      r.was = e.layout;
      r.sourceChanged = now.source !== e.source;
      if (now.measure !== e.measure) r.measure = { was: e.measure, now: now.measure };
      if (now.height !== e.height) r.height = { was: e.height, now: now.height };
      if (now.lines.length !== e.lines.length) r.lineCount = { was: e.lines.length, now: now.lines.length };
      r.diff = compareLines(e.lines, now.lines);
      const had = new Set(e.overflow.map(overflowKey)), has = new Set(now.overflow.map(overflowKey));
      const added = now.overflow.filter((f) => !had.has(overflowKey(f))), gone = e.overflow.filter((f) => !has.has(overflowKey(f)));
      const show = (f) => f[0] === 'line' ? { kind: 'line', start: f[1], end: f[2], by: f[3], text: (now.lines.find((l) => l[0] === f[1]) || e.lines.find((l) => l[0] === f[1]) || [, , , , , , ''])[6] } : { kind: f[0], table: f[1], hidden: f[2] };
      if (added.length) r.overflowAdded = added.map(show);
      if (gone.length) r.overflowGone = gone.map(show);
    }
    results.push(r);
  }
  const changed = results.filter((r) => r.status !== 'same').length;
  const out = { schema: CHECK_SCHEMA, snapshot: file, ok: changed === 0, checked: results.length, changed,
    engine: { was: snap.engine, now: require('../engine/urtzi-engine.js').version }, results };
  if (o.update && changed) {
    snap.engine = out.engine.now; snap.cli = cli().CLI_VERSION;
    snap.entries = fresh;   // files that are gone leave the snapshot
    fs.writeFileSync(file, JSON.stringify(snap, null, 1) + '\n');
    out.updated = true;
  }
  return out;
}

// For CI logs: one line per changed layout, then its first changed lines.
function text(out) {
  if (out.schema === SNAPSHOT_SCHEMA) return 'urtzi snapshot: ' + out.entries + ' layouts of ' + out.files + ' files written to ' + out.written;
  const lines = [];
  for (const r of out.results) {
    if (r.status === 'same') continue;
    if (r.status === 'missing') { lines.push('MISSING  ' + r.file + ' @' + r.width + 'px'); continue; }
    lines.push('CHANGED  ' + r.file + ' @' + r.width + 'px' + (r.sourceChanged ? ' (the file changed)' : ' (same file: engine, font or options)') +
      (r.height ? '  height ' + r.height.was + ' -> ' + r.height.now : '') + (r.lineCount ? '  lines ' + r.lineCount.was + ' -> ' + r.lineCount.now : ''));
    const d = r.diff;
    lines.push('  ' + (d.kind === 'moved' ? 'moved' : 'rewrapped') + ' from line ' + d.firstLine + (d.from != null ? ' (source offset ' + d.from + ')' : '') +
      ': ' + d.changedBefore + ' line(s) -> ' + d.changedAfter);
    for (const l of d.lines) {
      if (l.before) lines.push('  - ' + l.line + ' [' + l.before.start + '-' + l.before.end + '] y=' + l.before.y + ' ' + JSON.stringify(l.before.text));
      if (l.after) lines.push('  + ' + l.line + ' [' + l.after.start + '-' + l.after.end + '] y=' + l.after.y + ' ' + JSON.stringify(l.after.text));
    }
    for (const f of r.overflowAdded || []) lines.push('  ! new overflow: ' + (f.kind === 'line' ? 'line [' + f.start + '-' + f.end + '] by ' + f.by + 'px ' + JSON.stringify(f.text) : f.kind + ' ' + f.table));
  }
  lines.push((out.ok ? 'OK' : 'FAIL') + '  ' + (out.checked - out.changed) + '/' + out.checked + ' layouts unchanged' + (out.updated ? ' (snapshot updated)' : ''));
  return lines.join('\n');
}

function main(argv) {
  const o = { inputs: [], widths: [360, 760], readingWidth: 760 };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i], v = () => { if (i + 1 >= argv.length) throw usage(a + ' needs a value'); return argv[++i]; };
    if (a === '--width' || a === '--widths') {
      o.widths = v().split(',').map(Number);
      if (!o.widths.length || o.widths.some((w) => !(w > 0 && w < 100000))) throw usage('--width is one or more widths, like 360,760');
    } else if (a === '--font') o.font = v();
    else if (a === '--out') o.out = v();
    else if (a === '--reading-width') o.readingWidth = Number(v());
    else if (a === '--no-reading-width') o.readingWidth = 0;
    else if (a === '--update') o.update = true;
    else if (a === '--text') o.text = true;
    else if (a === '--pretty') o.pretty = true;
    else if (a.startsWith('--')) throw usage('unknown option ' + a);
    else o.inputs.push(a);
  }
  if (argv[0] === 'snapshot') {
    const out = snapshot(o.inputs, o);
    return o.text ? { text: text(out) } : { json: out, pretty: o.pretty };
  }
  if (o.inputs.length > 1) throw usage('check [snapshot file] [--update] [--text]');
  const out = check(o.inputs[0], o);
  const exit = out.ok || out.updated ? 0 : 1;
  return o.text ? { text: text(out), exit } : { json: out, pretty: o.pretty, exit };
}

module.exports = { main, snapshot, check, compareLines, text, SNAPSHOT_SCHEMA, CHECK_SCHEMA };
