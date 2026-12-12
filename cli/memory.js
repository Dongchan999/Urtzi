// Urtzi local memory, v0. Notes about documents, kept in one folder on this PC.
//
//   <memory folder>/log.jsonl   one event per line, appended, never sent anywhere
//   <memory folder>/board.html  research board, written on request, opens in Urtzi.exe
//
// Layers: sources (files, cited by urtzi:// address and the quoted text), notes (short
// claims grouped by topic), and decisions. An agent may only *propose* a note, and an
// agent's note must cite evidence that resolves exactly at the moment it is proposed.
// Accepting, rejecting, editing and forgetting are human actions: the MCP server has
// no tool for them; only the command line (or the app, later) does.
'use strict';
const fs = require('fs');
const path = require('path');
const cli = require('./urtzi.js');
const shared = require('../engine/memory-board.js');   // replay and board, same as the app
const A = require('../engine/text-address.js');         // addresses and following edits

const MEMORY_SCHEMA = 'urtzi.memory/1';
const LIMITS = { text: 2000, topic: 60, evidence: 20, quote: 2000, notes: 20000 };
const STATUSES = shared.STATUSES;

const GRADE_ORDER = ['public', 'normal', 'sensitive', 'blocked'];
function higherGrade(a, b) { return GRADE_ORDER.indexOf(a) >= GRADE_ORDER.indexOf(b) ? a : b; }
function fail(msg) { const e = new Error(msg); e.usage = true; return e; }
// A memory is a folder holding log.jsonl, or a .jsonl file given directly (as the
// app opens it). Relative evidence paths are read from the log's folder.
function logPath(dir) { return /\.jsonl$/i.test(dir) ? path.resolve(dir) : path.join(dir, 'log.jsonl'); }
function folderOf(dir) { return path.dirname(logPath(dir)); }

function ensure(dir) {
  fs.mkdirSync(folderOf(dir), { recursive: true });
  const log = logPath(dir);
  if (!fs.existsSync(log)) fs.writeFileSync(log, '');
  return log;
}

// Replay the log into notes (engine/memory-board.js, shared with the app).
function load(dir) {
  const log = logPath(dir);
  const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  const r = shared.replay(text);
  return { notes: new Map(r.notes.map((n) => [n.id, n])), seq: r.seq, problems: r.problems, text };
}

// One writer at a time: a lock file next to the log, held only while appending.
function withLock(dir, fn) {
  const lock = logPath(dir) + '.lock';   // the app uses the same name
  let fd = null;
  for (let tries = 0; fd === null; tries++) {
    try { fd = fs.openSync(lock, 'wx'); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // A lock older than 10 s belongs to a process that died; take it over.
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10000) { fs.unlinkSync(lock); continue; } } catch (_) { continue; }
      if (tries > 200) throw new Error('memory is busy (log.lock)');
      const until = Date.now() + 25; while (Date.now() < until) { /* short wait */ }
    }
  }
  try { return fn(); } finally { fs.closeSync(fd); try { fs.unlinkSync(lock); } catch (_) {} }
}

function append(dir, event, now) {
  ensure(dir);
  return withLock(dir, () => {
    const text = load(dir).text;
    const line = shared.eventLine(text, Object.assign({ at: (now || (() => new Date().toISOString()))() }, event));
    // A half-written last line stays on its own line instead of swallowing this one.
    fs.appendFileSync(logPath(dir), (text && !text.endsWith('\n') ? '\n' : '') + line + '\n');
    return JSON.parse(line);
  });
}

function cleanText(v, max, what) {
  if (typeof v !== 'string') throw fail(what + ' must be a string');
  const s = v.replace(/\r\n?/g, '\n').trim();
  if (!s) throw fail(what + ' is empty');
  if (s.length > max) throw fail(what + ' is longer than ' + max + ' characters');
  return s;
}

// Evidence: {path, address}. The file is read now and the address must resolve
// exactly, so a stored quote is always text that really was in that file.
function verifyEvidence(list, readFile) {
  if (!Array.isArray(list)) throw fail('evidence must be an array');
  if (list.length > LIMITS.evidence) throw fail('at most ' + LIMITS.evidence + ' pieces of evidence');
  return list.map((ev, i) => {
    if (!ev || typeof ev.path !== 'string' || typeof ev.address !== 'string') throw fail('evidence[' + i + '] needs path and address');
    const src = readFile(ev.path);
    const rendered = cli.render(src, { width: 760, readingWidth: 760 });
    const r = cli.resolve(rendered, ev.address);
    if (r.status !== 'exact') throw fail('evidence[' + i + '] does not resolve exactly in ' + ev.path + ' (' + r.status + '); read the file again and cite a fresh address');
    if (r.text.length > LIMITS.quote) throw fail('evidence[' + i + '] quotes more than ' + LIMITS.quote + ' characters; cite a shorter range');
    // A little text on each side, so the quote can be found again after edits.
    const ctx = A.context(rendered.plain, r.start, r.end);
    return { file: path.resolve(src.file), name: path.basename(src.file), sha256: src.sha256, address: r.address,
      start: r.start, end: r.end, quote: r.text, before: ctx.before, after: ctx.after };
  });
}

function propose(dir, input, opts) {
  const by = opts.by === 'human' ? 'human' : 'ai';
  const text = cleanText(input.text, LIMITS.text, 'text');
  const topic = input.topic == null ? '기타' : cleanText(input.topic, LIMITS.topic, 'topic');
  const evidence = verifyEvidence(input.evidence || [], opts.readFile || cli.readSource);
  if (by === 'ai' && !evidence.length) throw fail('an agent note needs at least one piece of evidence (urtzi:// address in a file)');
  if (load(dir).notes.size >= LIMITS.notes) throw fail('memory holds ' + LIMITS.notes + ' notes; ask the person to forget some');
  // Operating rules (cli/rules.js): grade each cited file, and let the caller check
  // the agent's lease for these files before anything is written.
  let grade;
  if (opts.gradeOf) for (const ev of evidence) { ev.grade = opts.gradeOf(ev.file); grade = grade ? higherGrade(grade, ev.grade) : ev.grade; }
  if (opts.authorize) opts.authorize(evidence.map((ev) => ev.file));
  const session = opts.session ? { id: opts.session.id, taint: opts.session.taint.slice() } : undefined;
  const e = append(dir, { type: 'note.propose', by, agent: input.agent ? String(input.agent).slice(0, 80) : undefined, text, topic, evidence,
    grade, session }, opts.now);
  return noteOut(load(dir).notes.get(e.id));
}

function needNote(dir, id) {
  const n = load(dir).notes.get(String(id));
  if (!n) throw fail('no note ' + id);
  return n;
}
// Human actions. Callers outside the command line must not reach these.
function decide(dir, id, accept, reason, now) {
  needNote(dir, id);
  append(dir, { type: accept ? 'note.accept' : 'note.reject', by: 'human', id: String(id), reason: reason ? String(reason).slice(0, 500) : undefined }, now);
  return noteOut(needNote(dir, id));
}
function edit(dir, id, change, now) {
  needNote(dir, id);
  const e = { type: 'note.edit', by: 'human', id: String(id) };
  if (change.text != null) e.text = cleanText(change.text, LIMITS.text, 'text');
  if (change.topic != null) e.topic = cleanText(change.topic, LIMITS.topic, 'topic');
  if (e.text == null && e.topic == null) throw fail('edit needs --text or --topic');
  append(dir, e, now);
  return noteOut(needNote(dir, id));
}
// Forgetting really removes the note: the log is rewritten without its events.
function forget(dir, id) {
  needNote(dir, id);
  return withLock(dir, () => {
    const log = logPath(dir), tmp = log + '.tmp';
    fs.writeFileSync(tmp, shared.without(fs.readFileSync(log, 'utf8'), id));
    fs.renameSync(tmp, log);
    return { forgotten: String(id) };
  });
}

// Evidence files are stored as full paths; a relative path (hand-made or moved
// logs, the bundled example) is read relative to the memory folder.
function evidenceFile(dir, e) { return path.resolve(folderOf(dir), e.file); }

function noteOut(n) {
  return { id: n.id, status: n.status, topic: n.topic, text: n.text, by: n.by, agent: n.agent, created: n.created,
    decided: n.decided, reason: n.reason, edited: n.edited, grade: n.grade || null, session: n.session || null,
    evidence: n.evidence.map((e) => ({ name: e.name, file: e.file, address: e.address, quote: e.quote, grade: e.grade || null })) };
}

// Search: every word must appear in the text, topic or a quote. Results in note order.
function search(dir, q) {
  const { notes, problems } = load(dir);
  const statuses = q.status ? [].concat(q.status) : ['accepted', 'proposed'];
  for (const s of statuses) if (!STATUSES.includes(s)) throw fail('status must be proposed, accepted or rejected');
  const words = String(q.query || '').toLowerCase().split(/\s+/).filter(Boolean);
  const limit = q.limit == null ? 50 : Math.max(0, Math.min(500, q.limit | 0));
  const hits = [];
  for (const n of notes.values()) {
    if (!statuses.includes(n.status)) continue;
    if (q.topic && n.topic !== q.topic) continue;
    const hay = (n.text + '\n' + n.topic + '\n' + n.evidence.map((e) => e.quote + ' ' + e.name).join('\n')).toLowerCase();
    if (words.every((w) => hay.includes(w))) hits.push(n);
  }
  const counts = { proposed: 0, accepted: 0, rejected: 0 };
  for (const n of notes.values()) counts[n.status]++;
  return { schema: MEMORY_SCHEMA + '#search', counts, matched: hits.length,
    notes: hits.slice(0, limit).map(noteOut), topics: Array.from(new Set(Array.from(notes.values()).map((n) => n.topic))),
    problems,
    provenance: { origin: 'memory', trust: 'data' } };
}

// Where one piece of evidence is now. Address evidence is resolved and followed
// (engine/text-address.js): exact, same-text, relocated (same text elsewhere; now),
// approximate (edited text placed by quote and context; now, score), ambiguous, lost.
// Notes made in the app's chat cite the app's reading text (any format, DOCX and PDF
// too) by range and quote, without an urtzi:// address. HTML, SVG and text are read the same
// way everywhere, Word and PDF where the Windows app's readers are (Urtzi.exe --mcp,
// cli/office.js): quote-found when the quote is still there, otherwise approximate or lost.
// Other formats, and Word or PDF where they cannot be read, are unchecked (not missing).
const CHECKABLE = require('./office.js').available ? /\.(html?|txt|svg|docx|pdf)$/i : /\.(html?|txt|svg)$/i;
function evidenceState(dir, e, cache, readFile) {
  let file, r;
  try {
    file = evidenceFile(dir, e);
    if (!e.address) {
      if (!fs.existsSync(file)) return { name: e.name, status: 'missing-file' };
      if (!CHECKABLE.test(file)) return { name: e.name, status: 'unchecked' };
    }
    if (!cache.has(file)) cache.set(file, cli.render(readFile(file), { width: 760, readingWidth: 760 }));
  } catch (err) {
    // A file that is there but cannot be read here (Word or PDF under Node) is not missing.
    const there = !err.blocked && err.usage && file && fs.existsSync(file);
    return { address: e.address, name: e.name, status: err.blocked ? 'blocked' : there ? 'unchecked' : 'missing-file' };
  }
  const rendered = cache.get(file);
  if (!e.address) {
    const plain = rendered.plain;
    if (e.quote && plain.includes(e.quote)) {
      const at = Number.isSafeInteger(e.start) && plain.slice(e.start, e.start + e.quote.length) === e.quote ? e.start : plain.indexOf(e.quote);
      return { name: e.name, status: 'quote-found', start: at, end: at + e.quote.length };
    }
    const f = A.follow(plain, { start: e.start, end: e.end, quote: e.quote, before: e.before, after: e.after });
    const o = { name: e.name, status: f.status === 'approximate' ? 'approximate' : 'lost' };
    if (f.status === 'approximate') Object.assign(o, { start: f.start, end: f.end, score: f.score, text: plain.slice(f.start, f.end) });
    return o;
  }
  r = cli.resolve(rendered, e.address, e.quote, { before: e.before, after: e.after, follow: true });
  const o = { address: e.address, name: e.name, status: r.status };
  if (r.address && r.address !== e.address) o.now = r.address;
  if (A.found(r.status)) { o.start = r.start; o.end = r.end; }
  if (r.status === 'approximate') { o.score = r.score; o.text = r.text; }
  if (r.status === 'ambiguous') o.candidates = r.candidates.length;
  return o;
}
const SETTLED = ['exact', 'same-text', 'quote-found', 'unchecked'];

// Check: does every piece of evidence still say what it said? Read-only. Moved, edited
// and lost evidence is listed for review; follow() moves what moved.
function check(dir, opts) {
  const { notes } = load(dir);
  const readFile = (opts && opts.readFile) || cli.readSource;
  const cache = new Map();
  const out = [];
  for (const n of notes.values()) {
    if (n.status === 'rejected') continue;
    const ev = n.evidence.map((e) => {
      const o = evidenceState(dir, e, cache, readFile);
      delete o.start; delete o.end;
      if (opts && opts.withFile) o.file = e.file;   // the MCP server hides evidence of masked files by it
      return o;
    });
    const ok = ev.every((e) => SETTLED.includes(e.status));
    out.push({ id: n.id, status: n.status, topic: n.topic, ok, evidence: ev });
  }
  return { schema: MEMORY_SCHEMA + '#check', notes: out.length, needsReview: out.filter((n) => !n.ok).map((n) => n.id), results: out };
}

// Follow: after documents were edited, move each piece of evidence whose quoted text is
// still there word for word (relocated) to its new place, with an evidence.move event.
// Evidence whose text was edited (approximate), has several copies (ambiguous) or is
// gone (lost) is not moved: it is listed for a person to look at.
function follow(dir, opts) {
  const { notes } = load(dir);
  const readFile = (opts && opts.readFile) || cli.readSource;
  const cache = new Map(), moved = [], review = [];
  for (const n of notes.values()) {
    if (n.status === 'rejected') continue;
    n.evidence.forEach((e, i) => {
      const st = evidenceState(dir, e, cache, readFile);
      if (st.status === 'relocated' || (st.status === 'quote-found' && st.start !== e.start)) {
        const ev = { type: 'evidence.move', by: 'human', id: n.id, index: i, start: st.start, end: st.end };
        if (st.now) ev.address = st.now;
        const file = evidenceFile(dir, e), plain = cache.get(file).plain, ctx = A.context(plain, st.start, st.end);
        ev.before = ctx.before; ev.after = ctx.after;
        append(dir, ev, opts && opts.now);
        moved.push({ id: n.id, index: i, name: e.name, from: e.address || (e.start + '-' + e.end), to: st.now || (st.start + '-' + st.end) });
      } else if (!SETTLED.includes(st.status)) {
        review.push(Object.assign({ id: n.id, index: i }, st));
      }
    });
  }
  return { schema: MEMORY_SCHEMA + '#follow', moved, needsReview: review };
}

// ------------------------------------------------------------------ board
// The exported board links evidence to the files, relative to the board when they
// share a drive, file:// otherwise. The app draws the same board from the log
// itself, with decision buttons, instead of reading this file.
function boardHtml(dir, opts) {
  const log = logPath(dir);
  const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  const base = path.resolve((opts && opts.out) ? path.dirname(opts.out) : folderOf(dir));
  // Notes citing sensitive files stay out of an exported board unless the person asks.
  return shared.boardHtml(text, { status: opts && opts.status, hideSensitive: !(opts && opts.includeSensitive),
    summary: '이 PC의 메모리 폴더에서 만든 문서입니다', href: (e) => {
    const file = evidenceFile(dir, e), r = path.relative(base, file);
    return path.isAbsolute(r) ? require('url').pathToFileURL(file).href : r.split(path.sep).map(encodeURIComponent).join('/');
  } });
}
function writeBoard(dir, opts) {
  ensure(dir);
  const out = (opts && opts.out) || path.join(folderOf(dir), 'board.html');
  const html = boardHtml(dir, opts);
  const tmp = out + '.tmp';
  fs.writeFileSync(tmp, html);
  fs.renameSync(tmp, out);
  return { board: path.resolve(out), bytes: Buffer.byteLength(html) };
}

module.exports = { MEMORY_SCHEMA, LIMITS, load, verifyEvidence, propose, decide, edit, forget, search, check, follow, boardHtml, writeBoard, ensure, noteOut };
