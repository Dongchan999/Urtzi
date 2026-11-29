// Urtzi planner on the command line and in the MCP server: schedule, tasks, reminders.
//
//   <memory folder>/plan.jsonl   one event per line, appended (engine/planner.js reads it)
//
// An agent may only propose an item (status "proposed"); confirming, rejecting, marking
// done, cancelling and editing are the person's actions (command line or the app).
// Reminders are delivered by the app (Windows notifications) for confirmed items only.
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('../engine/planner.js');

const PLAN_SCHEMA = 'urtzi.plan/1';
const MAX_ITEMS = 20000;
function fail(msg) { const e = new Error(msg); e.usage = true; return e; }
function logPath(dir) { return /\.jsonl$/i.test(dir) ? path.resolve(dir) : path.join(dir, 'plan.jsonl'); }

function load(dir) {
  const log = logPath(dir);
  const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  return Object.assign(P.replay(text), { text });
}
// One writer at a time, as in cli/memory.js: plan.jsonl.lock, held only while appending.
function withLock(dir, fn) {
  const lock = logPath(dir) + '.lock';
  let fd = null;
  for (let tries = 0; fd === null; tries++) {
    try { fd = fs.openSync(lock, 'wx'); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10000) { fs.unlinkSync(lock); continue; } } catch (_) { continue; }
      if (tries > 200) throw new Error('the schedule is busy (plan.jsonl.lock)');
      const until = Date.now() + 25; while (Date.now() < until) { /* short wait */ }
    }
  }
  try { return fn(); } finally { fs.closeSync(fd); try { fs.unlinkSync(lock); } catch (_) {} }
}
function append(dir, event, now) {
  fs.mkdirSync(path.dirname(logPath(dir)), { recursive: true });
  return withLock(dir, () => {
    const text = load(dir).text;
    const line = P.eventLine(text, Object.assign({ at: (now || (() => new Date().toISOString()))() }, event));
    fs.appendFileSync(logPath(dir), (text && !text.endsWith('\n') ? '\n' : '') + line + '\n');
    return JSON.parse(line);
  });
}

// Local wall-clock time of this machine as "YYYY-MM-DDTHH:MM" (what the planner compares).
function localNow(d) {
  d = d || new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function itemOut(it, today) {
  return { id: it.id, kind: it.kind, status: it.status, title: it.title, start: it.start, end: it.end, when: P.describe(it, today),
    remind: it.remind, reminders: P.reminderTimes(it), note: it.note, place: it.place, by: it.by, agent: it.agent,
    created: it.created, decided: it.decided, reason: it.reason,
    evidence: (it.evidence || []).map((e) => ({ name: e.name, file: e.file, address: e.address, quote: e.quote })) };
}

// fields: {kind, title, start, end, remind, note, place}; start may also be words such as
// "내일 오후 3시" (resolved against opts.today). Evidence is optional; when given, every
// address must resolve exactly now (cli/memory.js verifyEvidence).
function add(dir, fields, opts) {
  opts = opts || {};
  const by = opts.by === 'human' ? 'human' : 'ai';
  const today = (opts.today || localNow()).slice(0, 10);
  const f = Object.assign({}, fields);
  for (const k of ['start', 'end']) if (typeof f[k] === 'string' && f[k] && !P.isWhen(f[k])) {
    const p = P.parseWhen(f[k], today);
    if (!p) throw fail(k + ' must be "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM" (local time); could not read: ' + f[k]);
    f[k] = p;
  }
  const item = P.clean(f, false);
  let evidence = [];
  if (fields && fields.evidence != null) evidence = require('./memory.js').verifyEvidence(fields.evidence, opts.readFile || require('./urtzi.js').readSource);
  if (opts.authorize) opts.authorize(evidence.map((e) => e.file));
  if (load(dir).items.length >= MAX_ITEMS) throw fail('the schedule holds ' + MAX_ITEMS + ' items; ask the person to clean up');
  const e = append(dir, { type: 'plan.add', by, agent: opts.agent ? String(opts.agent).slice(0, 80) : undefined, item,
    evidence: evidence.length ? evidence : undefined }, opts.now);
  return itemOut(P.find(load(dir).items, e.id), today);
}

function need(dir, id) {
  const it = P.find(load(dir).items, id);
  if (!it) throw fail('no item ' + id);
  return it;
}
// The person's actions.
const ACTIONS = { confirm: 'plan.confirm', reject: 'plan.reject', done: 'plan.done', undone: 'plan.undone', cancel: 'plan.cancel' };
function decide(dir, id, action, reason, now) {
  if (!ACTIONS[action]) throw fail('action must be ' + Object.keys(ACTIONS).join(', '));
  need(dir, id);
  append(dir, { type: ACTIONS[action], by: 'human', id: String(id), reason: reason ? String(reason).slice(0, 500) : undefined }, now);
  return itemOut(need(dir, id), localNow().slice(0, 10));
}
function edit(dir, id, change, now) {
  const it = need(dir, id);
  const fields = P.clean(change, true);
  if (!Object.keys(fields).length) throw fail('edit needs at least one field');
  const merged = Object.assign({}, it, fields);
  if (merged.kind === 'event' && !merged.start) throw fail('an event needs start');
  append(dir, { type: 'plan.edit', by: 'human', id: String(id), fields }, now);
  return itemOut(need(dir, id), localNow().slice(0, 10));
}
function markNotified(dir, id, when, channel, now) {
  need(dir, id);
  append(dir, { type: 'plan.notified', id: String(id), when: String(when), channel: channel || 'app' }, now);
}

// What an agent (or the person) sees: the agenda around now, or a search.
function list(dir, q) {
  q = q || {};
  const now = q.now || localNow(), today = now.slice(0, 10);
  const { items, problems } = load(dir);
  const found = P.select(items, q, now);
  const ag = P.agenda(items, now, 7);
  const counts = {}; for (const s of P.STATUSES) counts[s] = 0;
  for (const it of items) counts[it.status]++;
  return { schema: PLAN_SCHEMA + '#list', now, counts, matched: found.matched, items: found.items.map((it) => itemOut(it, today)),
    today: ag.today.map((it) => it.id), overdue: ag.overdue.map((it) => it.id), problems,
    provenance: { origin: 'memory', trust: 'data' } };
}

module.exports = { PLAN_SCHEMA, logPath, load, add, decide, edit, markNotified, list, localNow, itemOut };
