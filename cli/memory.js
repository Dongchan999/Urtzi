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

const MEMORY_SCHEMA = 'urtzi.memory/1';
const LIMITS = { text: 2000, topic: 60, evidence: 20, quote: 2000, notes: 20000 };
const STATUSES = ['proposed', 'accepted', 'rejected'];

function fail(msg) { const e = new Error(msg); e.usage = true; return e; }
function logPath(dir) { return path.join(dir, 'log.jsonl'); }

function ensure(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const log = logPath(dir);
  if (!fs.existsSync(log)) fs.writeFileSync(log, '');
  return log;
}

// Replay the log into notes. Lines that do not parse are reported, not fatal, so a
// hand-edited or half-written last line never loses the rest of the memory.
function load(dir) {
  const log = logPath(dir);
  const notes = new Map(), problems = [];
  let seq = 0;
  if (!fs.existsSync(log)) return { notes, seq, problems };
  const lines = fs.readFileSync(log, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    let e;
    try { e = JSON.parse(line); } catch (_) { problems.push({ line: i + 1, problem: 'not JSON' }); return; }
    seq = Math.max(seq, e.seq || 0);
    const n = notes.get(e.id);
    switch (e.type) {
      case 'note.propose':
        notes.set(e.id, { id: e.id, text: e.text, topic: e.topic, by: e.by, agent: e.agent || null, status: 'proposed',
          evidence: e.evidence || [], created: e.at, decided: null, reason: null, edited: null });
        break;
      case 'note.accept': case 'note.reject':
        if (!n) { problems.push({ line: i + 1, problem: 'unknown note ' + e.id }); break; }
        n.status = e.type === 'note.accept' ? 'accepted' : 'rejected'; n.decided = e.at; n.reason = e.reason || null;
        break;
      case 'note.edit':
        if (!n) { problems.push({ line: i + 1, problem: 'unknown note ' + e.id }); break; }
        if (e.text != null) n.text = e.text;
        if (e.topic != null) n.topic = e.topic;
        n.edited = e.at;
        break;
      default: problems.push({ line: i + 1, problem: 'unknown event ' + e.type });
    }
  });
  return { notes, seq, problems };
}

// One writer at a time: a lock file next to the log, held only while appending.
function withLock(dir, fn) {
  const lock = path.join(dir, 'log.lock');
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
    const { seq } = load(dir);
    const e = Object.assign({ v: 1, seq: seq + 1, at: (now || (() => new Date().toISOString()))() }, event);
    if (e.type === 'note.propose') e.id = 'n' + e.seq;
    fs.appendFileSync(logPath(dir), JSON.stringify(e) + '\n');
    return e;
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
    const r = cli.resolve(cli.render(src, { width: 760, readingWidth: 760 }), ev.address);
    if (r.status !== 'exact') throw fail('evidence[' + i + '] does not resolve exactly in ' + ev.path + ' (' + r.status + '); read the file again and cite a fresh address');
    if (r.text.length > LIMITS.quote) throw fail('evidence[' + i + '] quotes more than ' + LIMITS.quote + ' characters; cite a shorter range');
    return { file: path.resolve(src.file), name: path.basename(src.file), sha256: src.sha256, address: r.address,
      start: r.start, end: r.end, quote: r.text };
  });
}

function propose(dir, input, opts) {
  const by = opts.by === 'human' ? 'human' : 'ai';
  const text = cleanText(input.text, LIMITS.text, 'text');
  const topic = input.topic == null ? '기타' : cleanText(input.topic, LIMITS.topic, 'topic');
  const evidence = verifyEvidence(input.evidence || [], opts.readFile || cli.readSource);
  if (by === 'ai' && !evidence.length) throw fail('an agent note needs at least one piece of evidence (urtzi:// address in a file)');
  if (load(dir).notes.size >= LIMITS.notes) throw fail('memory holds ' + LIMITS.notes + ' notes; ask the person to forget some');
  const e = append(dir, { type: 'note.propose', by, agent: input.agent ? String(input.agent).slice(0, 80) : undefined, text, topic, evidence }, opts.now);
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
    const keep = fs.readFileSync(log, 'utf8').split('\n').filter((line) => {
      if (!line.trim()) return false;
      try { return JSON.parse(line).id !== String(id); } catch (_) { return true; }
    });
    fs.writeFileSync(tmp, keep.length ? keep.join('\n') + '\n' : '');
    fs.renameSync(tmp, log);
    return { forgotten: String(id) };
  });
}

function noteOut(n) {
  return { id: n.id, status: n.status, topic: n.topic, text: n.text, by: n.by, agent: n.agent, created: n.created,
    decided: n.decided, reason: n.reason, edited: n.edited,
    evidence: n.evidence.map((e) => ({ name: e.name, file: e.file, address: e.address, quote: e.quote })) };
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

// Check: does every piece of evidence still say what it said? Read-only.
function check(dir, opts) {
  const { notes } = load(dir);
  const readFile = (opts && opts.readFile) || cli.readSource;
  const cache = new Map();
  const out = [];
  for (const n of notes.values()) {
    if (n.status === 'rejected') continue;
    const ev = n.evidence.map((e) => {
      let r;
      try {
        if (!cache.has(e.file)) cache.set(e.file, cli.render(readFile(e.file), { width: 760, readingWidth: 760 }));
        r = cli.resolve(cache.get(e.file), e.address, e.quote);
      } catch (err) { return { address: e.address, name: e.name, status: 'missing-file' }; }
      const o = { address: e.address, name: e.name, status: r.status };
      if (r.address && r.address !== e.address) o.now = r.address;
      return o;
    });
    const ok = ev.every((e) => e.status === 'exact' || e.status === 'same-text');
    out.push({ id: n.id, status: n.status, topic: n.topic, ok, evidence: ev });
  }
  return { schema: MEMORY_SCHEMA + '#check', notes: out.length, needsReview: out.filter((n) => !n.ok).map((n) => n.id), results: out };
}

// ------------------------------------------------------------------ board
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// A normal Urtzi document: a field layout where notes of one topic share a kin and
// settle near each other. Evidence links point at the source files, relative to the board.
function boardHtml(dir, opts) {
  const { notes } = load(dir);
  const statuses = opts && opts.status ? [].concat(opts.status) : ['accepted', 'proposed'];
  const shown = Array.from(notes.values()).filter((n) => statuses.includes(n.status));
  const topics = Array.from(new Set(shown.map((n) => n.topic)));
  const kin = new Map(topics.map((t, i) => [t, 't' + (i + 1)]));
  const label = { proposed: '제안', accepted: '확정', rejected: '보류' };
  const card = (n) => {
    const ev = n.evidence.map((e) => {
      // Relative when the file shares a drive with the memory folder, file:// otherwise.
      const r = path.relative(path.resolve(dir), e.file);
      const rel = path.isAbsolute(r) ? require('url').pathToFileURL(e.file).href : r.split(path.sep).map(encodeURIComponent).join('/');
      const quote = e.quote.length > 120 ? e.quote.slice(0, 119) + '…' : e.quote;
      return '<p class="ev">“' + esc(quote) + '” <a href="' + esc(rel) + '">' + esc(e.name) + '</a></p>';
    }).join('');
    return '<div class="note ' + n.status + '" style="kin:' + kin.get(n.topic) + '"><p class="meta">' + esc(n.topic) + ' · ' + label[n.status] +
      ' · ' + esc(n.id) + (n.by === 'ai' ? ' · AI' : '') + '</p><p class="text">' + esc(n.text) + '</p>' + ev + '</div>';
  };
  const counts = statuses.map((s) => label[s] + ' ' + shown.filter((n) => n.status === s).length).join(' · ');
  return '<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><title>연구 보드</title>\n<style>\n' +
    'body { margin:0; padding:28px; background:#f6f4ee; color:#22302c; font-family:Malgun Gothic; font-size:15px; line-height:1.6 }\n' +
    'h1 { font-family:Batang; font-size:30px; margin:0 0 6px; color:#173f3b }\n' +
    '.sum { color:#5a6661; font-size:13px; margin:0 0 18px }\n' +
    '.board { layout:field; gap:12px }\n' +
    '.note { want:250px; padding:12px; border:1px solid #b8c7c0; border-radius:6px; background:#fffdf8 }\n' +
    '.note.proposed { border-color:#c9a86a; background:#fffaf0 }\n' +
    '.note p { margin:0 }\n.meta { font-size:12px; color:#62706a; margin-bottom:4px }\n' +
    '.text { margin-bottom:6px }\n.ev { font-size:13px; color:#3d5a52; margin-top:4px }\n' +
    '</style></head><body>\n<h1>연구 보드</h1>\n<p class="sum">' + esc(counts) + ' · 주제 ' + topics.length +
    ' · 이 PC의 메모리 폴더에서 만든 문서입니다</p>\n<section class="board">\n' +
    shown.map(card).join('\n') + '\n</section>\n</body></html>\n';
}
function writeBoard(dir, opts) {
  ensure(dir);
  const out = (opts && opts.out) || path.join(dir, 'board.html');
  const html = boardHtml(dir, opts);
  const tmp = out + '.tmp';
  fs.writeFileSync(tmp, html);
  fs.renameSync(tmp, out);
  return { board: path.resolve(out), bytes: Buffer.byteLength(html) };
}

module.exports = { MEMORY_SCHEMA, LIMITS, load, propose, decide, edit, forget, search, check, boardHtml, writeBoard, ensure, noteOut };
