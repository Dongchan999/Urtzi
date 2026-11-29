// Search a document folder: every word of the query must appear in a file's reading text.
// Used by the command line (`search`) and the MCP server (urtzi_search). HTML, TXT, SVG
// and Excel files; Word and PDF need the Windows app (its chat has the same search with them).
'use strict';
const fs = require('fs');
const path = require('path');
const cli = require('./urtzi.js');

const KINDS = /\.(html?|txt|svg|xlsx)$/i;
const LIMITS = { files: 5000, depth: 12, bytes: 2000000, results: 50, snippets: 3, around: 60 };
const SKIP_DIRS = /^(\.|node_modules$|\$RECYCLE\.BIN$|System Volume Information$)/i;

// Files under root, breadth first, skipping hidden folders; stops at LIMITS.files.
function walk(root, max) {
  const out = [], queue = [[root, 0]];
  let truncated = false;
  while (queue.length) {
    const [dir, depth] = queue.shift();
    let names;
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
    names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const d of names) {
      const full = path.join(dir, d.name);
      if (d.isDirectory()) { if (depth < LIMITS.depth && !SKIP_DIRS.test(d.name)) queue.push([full, depth + 1]); }
      else if (d.isFile() && KINDS.test(d.name)) {
        if (out.length >= max) { truncated = true; return { files: out, truncated }; }
        out.push(full);
      }
    }
  }
  return { files: out, truncated };
}

// cache: Map file -> { key, plain, lower, sha256 } (the server keeps one per session).
function search(root, q, opts) {
  opts = opts || {};
  const words = String(q.query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) { const e = new Error('query is empty'); e.usage = true; throw e; }
  if (words.length > 20) { const e = new Error('at most 20 words'); e.usage = true; throw e; }
  const limit = q.limit == null ? 20 : Math.max(1, Math.min(LIMITS.results, q.limit | 0));
  const cache = opts.cache || new Map();
  const { files, truncated } = walk(root, LIMITS.files);
  const hits = [], skipped = { blocked: 0, large: 0, unreadable: 0 };
  let sensitive = false;
  for (const file of files) {
    const grade = opts.gradeOf ? opts.gradeOf(file) : null;
    if (grade === 'blocked') { skipped.blocked++; continue; }
    let st;
    try { st = fs.statSync(file); } catch (_) { skipped.unreadable++; continue; }
    if (st.size > LIMITS.bytes) { skipped.large++; continue; }
    const key = st.size + ':' + st.mtimeMs;
    let c = cache.get(file);
    if (!c || c.key !== key) {
      try {
        const src = cli.readSource(file);
        const plain = cli.render(src, { width: 760, readingWidth: 760 }).plain;
        c = { key, plain, lower: plain.toLowerCase(), sha256: src.sha256 };
        cache.set(file, c);
      } catch (_) { skipped.unreadable++; continue; }
    }
    if (!words.every((w) => c.lower.includes(w))) continue;
    let count = 0;
    for (const w of words) for (let i = c.lower.indexOf(w); i >= 0; i = c.lower.indexOf(w, i + w.length)) count++;
    const snippets = [];
    for (let i = c.lower.indexOf(words[0]); i >= 0 && snippets.length < LIMITS.snippets; i = c.lower.indexOf(words[0], i + 1)) {
      const s = Math.max(0, i - LIMITS.around), e = Math.min(c.plain.length, i + words[0].length + LIMITS.around);
      if (snippets.length && s < snippets[snippets.length - 1].end) continue;
      snippets.push({ start: s, end: e, text: c.plain.slice(s, e).replace(/\s+/g, ' '), address: cli.addressOf(c.sha256, c.plain, i, i + words[0].length) });
    }
    if (grade === 'sensitive') sensitive = true;
    hits.push({ path: path.relative(root, file), name: path.basename(file), grade: grade || undefined, matches: count, modified: new Date(st.mtimeMs).toISOString(), snippets });
  }
  hits.sort((a, b) => b.matches - a.matches || (a.path < b.path ? -1 : 1));
  return { schema: 'urtzi.search/1', query: q.query, scanned: files.length, truncated, skipped, matched: hits.length,
    files: hits.slice(0, limit), sensitive, provenance: { origin: 'local-file', trust: 'data' } };
}

module.exports = { search, walk, LIMITS };
