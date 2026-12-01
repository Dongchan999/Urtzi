'use strict';
// node tests/conformance.cjs — the engine still lays out every conformance case exactly as
// conformance/urtzi.snap.json says (see conformance/README.md); compare.js agrees with itself
// and catches a changed line in another engine's snapshot.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const node = (...a) => spawnSync(process.execPath, a, { encoding: 'utf8', cwd: ROOT });
let r = node('cli/urtzi.js', 'check', 'conformance/urtzi.snap.json', '--text');
assert.equal(r.status, 0, 'the engine no longer matches the conformance cases:\n' + r.stdout + r.stderr +
  '\nIf the change is intended: node cli/urtzi.js check conformance/urtzi.snap.json --update, and say why in the commit.');
const expected = JSON.parse(fs.readFileSync(path.join(ROOT, 'conformance', 'urtzi.snap.json'), 'utf8'));
assert(expected.entries.length >= 24 && expected.entries.every((e) => e.converged), 'all cases, all solved');
// compare.js: the expected file against itself passes; a moved line in "another engine" fails with its offset
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-conf-'));
const other = JSON.parse(JSON.stringify(expected));
const e = other.entries.find((x) => x.file.endsWith('01-korean-wrap.html') && x.width === 320);
// A port may carry over a stale hash even though its coordinates changed.
e.lines[1][2] += 1;
fs.writeFileSync(path.join(tmp, 'same.json'), JSON.stringify(expected));
fs.writeFileSync(path.join(tmp, 'other.json'), JSON.stringify(other));
assert.equal(node('conformance/compare.js', path.join(tmp, 'same.json')).status, 0);
r = node('conformance/compare.js', path.join(tmp, 'other.json'));
assert.equal(r.status, 1);
const out = JSON.parse(r.stdout), bad = out.results.find((x) => x.status !== 'same');
assert.equal(out.changed, 1); assert.equal(bad.diff.firstLine, 2);
assert.equal(bad.diff.from, expected.entries.find((x) => x.file.endsWith('01-korean-wrap.html') && x.width === 320).lines[1][0], 'the source offset of the moved line');
assert.equal(node('conformance/compare.js').status, 2, 'usage');
console.log('PASS conformance: ' + expected.entries.length + ' layouts of the conformance cases match; compare.js finds a changed line');
