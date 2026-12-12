// Character-range privacy: parts of one document the person hides from every AI.
//
// rules.json keeps them (cli/rules.js validates, only the person writes):
//   "masks": [ { "path": "C:/Users/me/Documents/계약서.txt",
//                "address": "urtzi://<16 hex of the file's sha256>/<start>-<end>~<8 hex of sha256(text)>",
//                "grade": "sensitive" | "blocked", "note": "…" } ],
//   "maskKey": "<random hex>"
//
// Before any text of a masked document reaches an agent (MCP results, the command line with
// --rules, the app's AI), every hidden character becomes MARK. Line breaks and tabs stay, so
// every offset, line and urtzi:// address keeps its meaning and only the hidden letters are gone.
// Both grades are hidden from AI; the grade is the person's label (shown in the app).
//
// It fails closed:
//   - a mask is found by its address: the same text at the same offsets, or the same text
//     moved by an edit or read in another way (every place it is found is hidden). If it is not
//     found, the whole document is refused until the person looks at the masks again.
//   - every other place the hidden text appears in the same document is hidden too.
//   - the document's fingerprint is replaced by a keyed one, so the file hash cannot be used
//     to test guesses of the hidden text.
//   - redact() is a last net over whole results: any hidden text still in them is replaced.
'use strict';
const crypto = require('crypto');

const MARK = '\u2588';   // █, one UTF-16 unit, so lengths and offsets do not move
const KEEP = /[\n\t]/;
const ADDRESS = /^urtzi:\/\/([0-9a-f]{16})\/(\d+)-(\d+)~([0-9a-f]{8})$/;
const RELOCATE_BUDGET = 20000000;   // characters hashed while looking for a moved range
const MIN_SECRET = 2;               // hidden text shorter than this (non-space) is not searched for elsewhere

function sha256(text) { return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex'); }
function refusal(msg) { const e = new Error(msg); e.usage = true; e.toolError = true; e.masked = true; return e; }

// Where each mask is in this document's text. plain is the text before masking and sha the
// file's own sha256. Returns { ok: true, spans } or { ok: false, reason }.
function locate(entries, sha, plain) {
  const spans = [];
  const checkOf = (s, e) => sha256(plain.slice(s, e)).slice(0, 8);
  for (const m of entries) {
    const a = ADDRESS.exec(String(m.address || ''));
    if (!a) return { ok: false, reason: 'a hidden range has no valid address' };
    const doc = a[1], start = Number(a[2]), end = Number(a[3]), check = a[4];
    if (end <= plain.length && start < end && checkOf(start, end) === check) { spans.push({ start, end, grade: m.grade }); continue; }
    // The file changed, or this reader places the text elsewhere (the app reads Word and PDF
    // its own way): hide every place that holds the same text.
    const len = end - start;
    let found = 0;
    if (len > 0 && (plain.length - len + 1) * len <= RELOCATE_BUDGET)
      for (let i = 0; i + len <= plain.length; i++) if (checkOf(i, i + len) === check) { spans.push({ start: i, end: i + len, grade: m.grade }); found++; }
    if (!found) return { ok: false, reason: doc === String(sha).slice(0, 16) ? 'a hidden range could not be found in the text read from this file' : 'the document changed and a hidden range could not be found again' };
  }
  return { ok: true, spans };
}

// Other places in the same text that hold a hidden text are hidden too.
function expand(spans, plain) {
  const out = spans.slice(), seen = new Set();
  for (const s of spans) {
    const t = plain.slice(s.start, s.end);
    if (seen.has(t) || t.replace(/\s+/g, '').length < MIN_SECRET) continue;
    seen.add(t);
    for (let i = plain.indexOf(t); i >= 0 && out.length < 100000; i = plain.indexOf(t, i + 1))
      if (i !== s.start) out.push({ start: i, end: i + t.length, grade: s.grade });
  }
  return merge(out);
}
function merge(spans) {
  const rank = (g) => (g === 'blocked' ? 1 : 0);
  const sorted = spans.slice().sort((a, b) => a.start - b.start || a.end - b.end), out = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end) { last.end = Math.max(last.end, s.end); if (rank(s.grade) > rank(last.grade)) last.grade = s.grade; }
    else out.push({ start: s.start, end: s.end, grade: s.grade });
  }
  return out;
}

// text is plain[offset, offset + text.length); hidden characters become MARK.
function apply(text, spans, offset) {
  offset = offset || 0;
  const end = offset + text.length;
  let out = null;
  for (const s of spans) {
    if (s.end <= offset || s.start >= end) continue;
    if (!out) out = text.split('');
    for (let i = Math.max(s.start, offset); i < Math.min(s.end, end); i++) if (!KEEP.test(out[i - offset])) out[i - offset] = MARK;
  }
  return out ? out.join('') : text;
}

// The hidden texts as patterns that also match them with their spaces and line breaks
// collapsed, the way results print text.
function secrets(plain, spans) {
  const pieces = new Set();
  for (const s of spans) for (const piece of plain.slice(s.start, s.end).split(/[\n\t]+/)) {
    const t = piece.trim();
    if (t.replace(/\s+/g, '').length >= MIN_SECRET) pieces.add(t);
  }
  return Array.from(pieces).sort((a, b) => b.length - a.length).map((t) => new RegExp(t.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'g'));
}
function redactText(text, patterns) {
  let n = 0;
  for (const re of patterns) { re.lastIndex = 0; text = text.replace(re, (m) => { n++; return m.replace(/[^\n\t]/g, MARK); }); }
  return { text, n };
}
// The net leaves alone any hidden text the agent itself handed in (its arguments, an answer
// to check): the agent has that text already, and hiding it would only confirm a guess.
function notGiven(patterns, given) {
  const text = typeof given === 'string' ? given : JSON.stringify(given || '');
  return patterns.filter((re) => { re.lastIndex = 0; const hit = re.test(text); re.lastIndex = 0; return !hit; });
}
// Replace any hidden text left in a result (strings anywhere inside it). Returns the count.
function redact(value, patterns) {
  if (!patterns || !patterns.length) return 0;
  let count = 0;
  const walk = (v) => {
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { if (typeof v[i] === 'string') v[i] = fix(v[i]); else walk(v[i]); } }
    else if (v && typeof v === 'object') { for (const k of Object.keys(v)) { if (typeof v[k] === 'string') v[k] = fix(v[k]); else walk(v[k]); } }
  };
  const fix = (s) => { const r = redactText(s, patterns); count += r.n; return r.text; };
  walk(value);
  return count;
}

// The fingerprint a masked document shows instead of its file hash: keyed, so it cannot be
// recomputed from a guess of the hidden text. Stable while the file and the key stay the same.
function fingerprint(sha, key, entries) {
  return sha256('urtzi-masked\n' + (key || sha256(JSON.stringify(entries))) + '\n' + sha);
}

// Mask a document the engine has just loaded (cli/urtzi.js openDocument): its reading text
// and every text run, before layout. Throws when a mask cannot be found (fail closed).
function maskDocument(doc, src, walkBoxes) {
  const plain = doc.plainText || '';
  const where = locate(src.masks, src.sha256, plain);
  if (!where.ok) throw refusal('this document has ranges the person hid from AI, and ' + where.reason + '. Nothing of it is shown; ask the person to check the hidden ranges in Urtzi.');
  const spans = expand(where.spans, plain);
  const patterns = secrets(plain, spans);
  doc.plainText = apply(plain, spans, 0);
  // A link whose words are hidden keeps its place but not its address: the address often
  // repeats the words (mailto:, a person's page). Every style that carries it loses it.
  const hiddenHrefs = new Set();
  const boxes = [...walkBoxes(doc.rootBox)];
  for (const box of boxes)
    for (const run of box.inlines || []) {
      if (!run || run.offset == null || typeof run.text !== 'string') continue;
      const masked = apply(run.text, spans, run.offset);
      if (masked !== run.text && run.cs && run.cs.href) hiddenHrefs.add(run.cs.href);
      run.text = masked;
    }
  if (hiddenHrefs.size) {
    const blank = cs => { if (cs && cs.href && hiddenHrefs.has(cs.href)) cs.href = MARK; };
    for (const box of boxes) { blank(box.cs); for (const run of box.inlines || []) if (run) blank(run.cs); }
  }
  let characters = 0;
  for (const s of spans) characters += s.end - s.start;
  return { spans, patterns, characters, fingerprint: fingerprint(src.sha256, src.maskKey, src.masks) };
}

// The last net's patterns: the hidden text of every file the person masked. readPlain(file)
// gives a file's reading text and sha256 ({ plain, sha256 }) or throws; cache (a Map) keeps
// them while a file and its masks stay the same. Files that cannot be read here (Word and PDF
// outside the app) and masks that are not found add nothing; masking refuses those documents.
function hiddenTexts(rules, readPlain, cache, fs, path) {
  if (!rules || !rules.masks || !rules.masks.length) return [];
  const byFile = new Map();
  for (const m of rules.masks) {
    const file = /^[A-Za-z]:[\\/]|^[\\/]/.test(m.path) ? path.resolve(m.path) : path.resolve(rules.root, m.path);
    if (!byFile.has(file)) byFile.set(file, []);
    byFile.get(file).push(m);
  }
  const out = [];
  for (const [file, entries] of byFile) {
    let st;
    try { st = fs.statSync(file); } catch (_) { continue; }
    if (!st.isFile()) continue;
    const key = st.size + ':' + st.mtimeMs + ':' + JSON.stringify(entries);
    let c = cache.get(file);
    if (!c || c.key !== key) {
      c = { key, patterns: [] };
      try {
        const read = readPlain(file), where = locate(entries, read.sha256, read.plain);
        if (where.ok) c.patterns = secrets(read.plain, expand(where.spans, read.plain));
      } catch (_) { /* not readable here */ }
      cache.set(file, c);
    }
    out.push(...c.patterns);
  }
  return out;
}

module.exports = { notGiven, hiddenTexts, MARK, ADDRESS, locate, expand, merge, apply, secrets, redact, redactText, fingerprint, maskDocument, sha256 };
