'use strict';
const path = require('node:path');
const fs = require('node:fs');
const local = require('node:module').createRequire(process.execPath);
if (process.argv[2] === '--selection-grade') {
  // Only file names enter this helper. The excerpt never leaves the GUI process.
  const rules = local('./cli/rules.js');
  const request = JSON.parse(fs.readFileSync(0, 'utf8'));
  const file = fs.realpathSync(request.file);
  const root = request.root && fs.realpathSync(request.root);
  const relative = root && path.relative(root, file);
  if (!root || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    process.stdout.write('blocked');
  } else {
    const policy = request.memory ? rules.read(path.join(request.memory, 'rules.json')) : null;
    process.stdout.write(rules.higher(rules.gradeOf(policy, request.file), rules.gradeOf(policy, file)));
  }
} else if (process.argv[2] === '--attach-grade') {
  // The person attached this file to a chat with a button, so the document-folder
  // limit does not apply; the person's grade rules still do. Only paths come in.
  const rules = local('./cli/rules.js');
  const request = JSON.parse(fs.readFileSync(0, 'utf8'));
  const file = fs.realpathSync(request.file);
  const policy = request.memory ? rules.read(path.join(request.memory, 'rules.json')) : null;
  process.stdout.write(rules.higher(rules.gradeOf(policy, request.file), rules.gradeOf(policy, file)));
} else if (process.argv[2] === '--masks') {
  // The ranges of the open document the person hid from AI (cli/masks.js). The app sends the
  // file's path and its reading text (which never leaves this PC); the answer is where the
  // hidden ranges are now, or why they cannot be found (the app then shares nothing of it),
  // plus every masked file and the hidden texts for the app's last net over AI results.
  const rules = local('./cli/rules.js'), Masks = local('./cli/masks.js');
  const request = JSON.parse(fs.readFileSync(0, 'utf8'));
  const policy = request.memory ? rules.read(path.join(request.memory, 'rules.json')) : null;
  const out = { masks: 0, ok: true, spans: [], files: [], hidden: [] };
  if (policy && policy.masks && policy.masks.length) {
    const resolve = (p) => (/^[A-Za-z]:[\\/]|^[\\/]/.test(p) ? path.resolve(p) : path.resolve(policy.root, p));
    out.files = Array.from(new Set(policy.masks.map((m) => resolve(m.path))));
    let patterns = [];
    if (request.file) {
      let real = request.file;
      try { real = fs.realpathSync(request.file); } catch (_) { /* gone: no masks found below */ }
      const entries = rules.masksOf(policy, request.file, real);
      out.masks = entries.length;
      if (entries.length) {
        const plain = String(request.plain || '');
        let where;
        try {
          const sha = require('node:crypto').createHash('sha256').update(fs.readFileSync(request.file)).digest('hex');
          where = Masks.locate(entries, sha, plain);
        } catch (e) { where = { ok: false, reason: 'the file could not be read (' + e.message + ')' }; }
        if (!where.ok) { out.ok = false; out.reason = where.reason; } else {
          const spans = Masks.expand(where.spans, plain);
          out.spans = spans.map((s) => ({ start: s.start, end: s.end, grade: s.grade }));
          patterns = patterns.concat(Masks.secrets(plain, spans));
        }
      }
    }
    if (request.net !== false) {
      const cli = local('./cli/urtzi.js');
      patterns = patterns.concat(Masks.hiddenTexts(policy, (file) => {
        if (fs.statSync(file).size > 50 * 1024 * 1024) throw new Error('large');
        // A PDF's text takes a child process each time and this helper runs once per answer:
        // PDFs are left out of this net (the open one is covered by its plain above, and the
        // AI connection masks every PDF it reads and has its own net).
        const src = cli.readSource(file, { pdf: false });
        return { sha256: src.sha256, plain: cli.render(src, { width: 760, readingWidth: 760 }).plain };
      }, new Map(), fs, path));
    }
    out.hidden = Array.from(new Set(patterns.map((re) => re.source)));
  }
  process.stdout.write(JSON.stringify(out));
} else if (process.argv[2] === '--cli') {
  // Urtzi.exe --mcp --cli <command …>: the command line (docs/CLI.md) on the app's own Word
  // and PDF readers, so `memory <folder> check|follow`, address, resolve and evidence work
  // on .docx and .pdf too, with the same addresses as the app (cli/office.js).
  const cli = local('./cli/urtzi.js');
  const fail = (e) => {
    process.stderr.write('urtzi: ' + e.message + '\n');
    process.exit(e.usage ? 2 : e.web ? 4 : 3);
  };
  try {
    Promise.resolve(cli.main(process.argv.slice(3))).then((r) => {
      process.stdout.write(r.text ? r.text + '\n' : JSON.stringify(r.json, null, r.pretty ? 2 : 0) + '\n');
      process.exit(r.exit || 0);
    }, fail);
  } catch (e) { fail(e); }
} else {
  local('./mcp/urtzi-mcp.js').start();
}
