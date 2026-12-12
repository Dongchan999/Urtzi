// Urtzi operating rules, v0: what an agent may read and do, decided by the person.
//
//   rules.json (next to the memory log, or given with --rules)
//   {
//     "schema": "urtzi.rules/1",
//     "root": "C:\\Users\\me\\Documents",      folder the path patterns are relative to
//     "default": "normal",                     grade of files no pattern matches
//     "grades": [ { "path": "일기/", "grade": "sensitive" }, { "path": "**/*.key.txt", "grade": "blocked" } ],
//     "leases": [ { "id": "l1", "action": "memory.propose", "scope": "보고서/**", "until": "2026-11-29T03:00:00.000Z",
//                   "cleanOnly": true, "granted": "…", "note": "…" } ],
//     "masks": [ { "path": "C:/Users/me/Documents/계약서.txt", "address": "urtzi://…/120-134~…", "grade": "blocked" } ],
//     "maskKey": "…"                           random hex; keeps a masked document's fingerprint from proving its hidden text
//   }
//
// Grades: public < normal < sensitive < blocked. Later patterns win over earlier ones.
//   blocked    the agent cannot read the file at all
//   sensitive  readable; the session is marked "sensitive", notes citing it are marked,
//              and they are left out of exported boards unless the person asks
// Masks: character ranges of one file that no agent gets to see (cli/masks.js). The range is
// an urtzi:// address of the file as it was when the person marked it.
// Leases: a right granted by the person for one action, a path scope and a time.
// Only the command line (the person) writes this file; the MCP server only reads it,
// on every call, so a grant or a revocation takes effect at once.
'use strict';
const fs = require('fs');
const path = require('path');

const RULES_SCHEMA = 'urtzi.rules/1';
const GRADES = ['public', 'normal', 'sensitive', 'blocked'];
const ACTIONS = ['memory.propose', 'web.fetch'];
const MASK_GRADES = ['sensitive', 'blocked'];
const MASK_ADDRESS = /^urtzi:\/\/[0-9a-f]{16}\/(\d+)-(\d+)~[0-9a-f]{8}$/;
const LABEL = { public: '공개', normal: '보통', sensitive: '민감', blocked: '차단' };

function fail(msg) { const e = new Error(msg); e.usage = true; return e; }
function rank(g) { return GRADES.indexOf(g); }
function higher(a, b) { return rank(a) >= rank(b) ? a : b; }

function empty(root) { return { schema: RULES_SCHEMA, root: root ? path.resolve(root) : null, default: 'normal', grades: [], leases: [], masks: [] }; }

// Require an explicit zone and verify the calendar date before Date.parse can normalize it.
function expiryTime(value) {
  if (typeof value !== 'string') return NaN;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!match) return NaN;
  const day = new Date(match[1] + 'T00:00:00Z');
  if (!Number.isFinite(day.getTime()) || !day.toISOString().startsWith(match[1] + 'T')) return NaN;
  return Date.parse(value);
}

function validate(r, file) {
  const where = file ? ' in ' + file : '';
  if (!r || typeof r !== 'object' || r.schema !== RULES_SCHEMA) throw fail('not an ' + RULES_SCHEMA + ' file' + where);
  if (r.default != null && !GRADES.includes(r.default)) throw fail('default must be one of ' + GRADES.join(', ') + where);
  if (!Array.isArray(r.grades) || !Array.isArray(r.leases)) throw fail('grades and leases must be arrays' + where);
  for (const g of r.grades) if (!g || typeof g.path !== 'string' || !GRADES.includes(g.grade)) throw fail('each grade needs path and a known grade' + where);
  if (r.requireLease != null && typeof r.requireLease !== 'boolean') throw fail('requireLease must be true or false' + where);
  for (const l of r.leases) {
    if (!l || !ACTIONS.includes(l.action)) throw fail('each lease needs a known action' + where);
    if (!Number.isFinite(expiryTime(l.until))) throw fail('until must be a valid ISO timestamp with a time zone' + where);
  }
  // A mask the server cannot understand must not be skipped silently: the whole file is refused.
  if (r.masks != null && !Array.isArray(r.masks)) throw fail('masks must be an array' + where);
  for (const m of r.masks || []) {
    if (!m || typeof m.path !== 'string' || !m.path || /[*?]|[\\/]$/.test(m.path)) throw fail('each mask needs the path of one file (no * or ?)' + where);
    const a = MASK_ADDRESS.exec(typeof m.address === 'string' ? m.address : '');
    if (!a || !(Number(a[1]) < Number(a[2]))) throw fail('each mask needs an urtzi:// address with a check, start < end' + where);
    if (!MASK_GRADES.includes(m.grade)) throw fail('mask grade must be ' + MASK_GRADES.join(' or ') + where);
  }
  if (r.maskKey != null && !/^[0-9a-f]{32,128}$/.test(r.maskKey)) throw fail('maskKey must be 32 to 128 hex digits' + where);
  return r;
}

function read(file) {
  if (!file || !fs.existsSync(file)) return null;
  let r;
  try { r = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw fail('rules file is not JSON: ' + file); }
  validate(r, file);
  if (!r.root) r.root = path.dirname(path.resolve(file));
  if (!r.default) r.default = 'normal';
  if (!r.masks) r.masks = [];
  return r;
}
function write(file, r) {
  validate(r, file);
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(r, null, 2) + '\n');
  fs.renameSync(tmp, file);
  return r;
}

// Patterns: "folder/" = everything inside; "*" = any characters except a slash;
// "**" = any characters including slashes; otherwise the exact relative path.
// Matching uses "/" separators and ignores letter case (Windows paths).
function matcher(pattern) {
  let p = String(pattern).replace(/\\/g, '/').replace(/^\.\//, '');
  if (p.endsWith('/')) p += '**';
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (p.startsWith('**/', i) && (i === 0 || p[i - 1] === '/')) {
      re += '(?:[^/]+/)*';
      i += 2;
    } else if (p.startsWith('**', i)) {
      re += '.*';
      i++;
    }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$', 'i');
}
// A path with its links resolved: the deepest folder that exists goes through
// realpath and the rest is kept as written. The MCP server hands over real paths
// (macOS /var is /private/var; Windows junctions and moved Documents folders), while
// rules.json keeps the root as the person wrote it, so both sides are compared real.
function real(p) {
  let head = path.resolve(p), tail = [];
  for (;;) {
    try { return path.join(fs.realpathSync(head), ...tail); } catch (_) { /* not there yet */ }
    const up = path.dirname(head);
    if (up === head) return path.resolve(p);
    tail.unshift(path.basename(head)); head = up;
  }
}
// An absolute pattern with links resolved in its folder part (up to the first "*").
const realPatterns = new Map();
function realPattern(p) {
  if (realPatterns.has(p)) return realPatterns.get(p);
  const unix = p.replace(/\\/g, '/'), star = unix.indexOf('*');
  let cut = star < 0 ? unix.length : unix.lastIndexOf('/', star);
  if (star < 0 && unix.endsWith('/')) cut = unix.length - 1;
  const out = cut > 0 ? real(unix.slice(0, cut)).replace(/\\/g, '/') + unix.slice(cut) : unix;
  realPatterns.set(p, out);
  return out;
}
function within(root, file) {
  const rel = path.relative(root, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}
function relative(r, file) {
  const plain = within(r.root, path.resolve(file));
  return plain != null ? plain : within(real(r.root), real(file));
}
// A pattern that starts with a drive (C:\ or C:/), a UNC share (\\server) or "/" is
// absolute and is matched against the full path; the app writes these when the person
// grades the open file or its folder. Other patterns are relative to the rules root.
function isAbsolutePattern(p) { return /^[A-Za-z]:[\\/]/.test(p) || /^[\\/]/.test(p); }
function fullPath(file) { return path.resolve(file).replace(/\\/g, '/'); }
// Does a grade or mask pattern name this file?
function pathHits(r, pattern, file, cache) {
  const m = matcher(pattern);
  if (isAbsolutePattern(pattern)) {
    // The app writes the path it opened; the file may arrive by another way to the
    // same place, so a miss is tried again with links resolved on both sides.
    return m.test(fullPath(file)) || matcher(realPattern(pattern)).test(cache.real || (cache.real = real(file).replace(/\\/g, '/')));
  }
  if (cache.rel === undefined) cache.rel = relative(r, file);
  return cache.rel != null && m.test(cache.rel);
}
// Files outside the rules root get the default grade unless an absolute pattern names them.
function gradeOf(r, file) {
  if (!r) return 'normal';
  const cache = {};
  let g = r.default || 'normal';
  for (const rule of r.grades) if (pathHits(r, rule.path, file, cache)) g = rule.grade;
  return g;
}
// The person's masks for a file (any of the names it was reached by), in rules order.
function masksOf(r, ...files) {
  if (!r || !r.masks || !r.masks.length) return [];
  const caches = files.map(() => ({}));
  return r.masks.filter((m) => files.some((f, i) => pathHits(r, m.path, f, caches[i])));
}
function inScope(r, lease, file) {
  if (!lease.scope) return true;
  // web.fetch scopes name sites: "ko.wikipedia.org", "*.go.kr" ("*" also covers dots here).
  if (lease.action === 'web.fetch') return matcher(lease.scope).test(String(file).toLowerCase());
  const rel = relative(r, file);
  return rel != null && matcher(lease.scope).test(rel);
}

// May the agent do `action` now, for these files, in a session with this taint?
// Returns { ok, lease } or { ok:false, reason }.
function allow(r, action, files, taint, now) {
  // requireLease:false (what the app writes): proposals are always allowed, because a
  // proposed note changes nothing until the person accepts it on the research board.
  // Reading the web always needs a lease: it is the one way out of this PC.
  if (r.requireLease === false && action === 'memory.propose') return { ok: true, lease: null };
  const live = activeLeases(r, now).filter((l) => l.action === action);
  if (!live.length) return { ok: false, reason: 'no active lease for ' + action };
  const fits = live.filter((l) => files.every((f) => inScope(r, l, f)));
  if (!fits.length) return { ok: false, reason: 'the cited files are outside every ' + action + ' lease scope (' + live.map((l) => l.scope || '**').join(', ') + ')' };
  const clean = fits.filter((l) => !l.cleanOnly || !taint.length);
  if (!clean.length) return { ok: false, reason: 'the ' + action + ' lease is for clean sessions only, and this session is marked ' + taint.join(', ') };
  return { ok: true, lease: clean[0] };
}

function parseDuration(text) {
  const m = /^(\d{1,5})(m|h|d)$/.exec(String(text || '').trim());
  if (!m) throw fail('--for must look like 30m, 2h or 7d');
  return Number(m[1]) * { m: 60000, h: 3600000, d: 86400000 }[m[2]];
}

function activeLeases(r, now = new Date()) {
  return r.leases.filter((lease) => expiryTime(lease.until) > now.getTime());
}

function summary(r, now) {
  if (!r) return { on: false };
  return { on: true, root: r.root, default: r.default, grades: r.grades, requireLease: r.requireLease !== false,
    masks: (r.masks || []).length,
    leases: activeLeases(r, now).map((l) => ({ id: l.id, action: l.action, scope: l.scope || '**', until: l.until, cleanOnly: !!l.cleanOnly, note: l.note || null })) };
}

module.exports = { RULES_SCHEMA, GRADES, ACTIONS, MASK_GRADES, LABEL, masksOf, pathHits, empty, read, write, gradeOf, allow, higher, rank, matcher, parseDuration, summary, relative };
