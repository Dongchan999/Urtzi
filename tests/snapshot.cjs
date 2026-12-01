'use strict';
// node tests/snapshot.cjs — layout snapshots for CI: same layout passes, a change says which
// line from which source offset, new overflow is named, --update rewrites, exit codes.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os');
const { spawnSync } = require('child_process');
const CLI = path.join(__dirname, '..', 'cli', 'urtzi.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-snap-'));
const put = (name, text) => fs.writeFileSync(path.join(tmp, name), text);
const run = (...args) => { const r = spawnSync(process.execPath, [CLI, ...args], { cwd: tmp, encoding: 'utf8' }); return { code: r.status, out: r.stdout, err: r.stderr, json: () => JSON.parse(r.stdout) }; };

put('a.html', '<h1>제목</h1><p>첫 문단입니다.</p><p>둘째 문단입니다.</p>');
fs.mkdirSync(path.join(tmp, 'docs')); put('docs/b.txt', '한 줄\n두 줄');
put('docs/skip.png', 'x');
let r = run('snapshot', '.', '--width', '300,760');
assert.equal(r.code, 0, r.err);
const made = r.json();
assert.equal(made.files, 2); assert.equal(made.entries, 4);
const snap = JSON.parse(fs.readFileSync(path.join(tmp, 'urtzi.snap.json'), 'utf8'));
assert.equal(snap.schema, 'urtzi.snapshot/1');
assert.deepEqual(snap.entries.map((e) => e.file + '@' + e.width), ['a.html@300', 'a.html@760', 'docs/b.txt@300', 'docs/b.txt@760'], 'relative paths, folder order');
assert(!/20\d\d-\d\d-\d\dT/.test(fs.readFileSync(path.join(tmp, 'urtzi.snap.json'), 'utf8')), 'no time stamps: the file changes only with the layout');
// the same files: passes, exit 0
r = run('check');
assert.equal(r.code, 0); assert.equal(r.json().ok, true); assert.equal(r.json().changed, 0);
// snapshots are the same on a second run (deterministic)
const again = fs.readFileSync(path.join(tmp, 'urtzi.snap.json'), 'utf8');
run('snapshot', '.', '--width', '300,760');
assert.equal(fs.readFileSync(path.join(tmp, 'urtzi.snap.json'), 'utf8'), again);
// a longer first paragraph: changed, from its source offset; the paragraph below only moved at 300px
put('a.html', '<h1>제목</h1><p>첫 문단이 이제 훨씬 길어져서 좁은 폭에서는 여러 줄로 넘어가게 되었습니다.</p><p>둘째 문단입니다.</p>');
r = run('check');
assert.equal(r.code, 1, 'exit 1 when a layout changed');
let c = r.json();
assert.equal(c.ok, false); assert.equal(c.changed, 2);
const narrow = c.results.find((x) => x.file === 'a.html' && x.width === 300);
assert.equal(narrow.status, 'changed'); assert.equal(narrow.sourceChanged, true);
assert.equal(narrow.diff.firstLine, 2); assert.equal(narrow.diff.from, narrow.diff.lines[0].before.start, 'the source offset of the first changed line');
assert.equal(narrow.diff.lines[0].before.text, '첫 문단입니다.');
assert(narrow.lineCount.now > narrow.lineCount.was && narrow.height.now > narrow.height.was);
assert(c.results.filter((x) => x.file === 'docs/b.txt').every((x) => x.status === 'same'));
// text for CI logs
r = run('check', '--text');
assert.equal(r.code, 1);
assert(/CHANGED  a\.html @300px \(the file changed\)/.test(r.out) && /- 2 \[\d+-\d+\] y=/ .test(r.out) && /FAIL  2\/4/.test(r.out), r.out);
// new overflow is named
put('a.html', '<h1>제목</h1><p>첫 문단입니다.</p><div style="width:500px">' + '넓은 상자 안의 글 '.repeat(6) + '</div>');
c = run('check').json();
const over = c.results.find((x) => x.width === 300 && x.file === 'a.html');
assert(over.overflowAdded && over.overflowAdded[0].kind === 'line' && over.overflowAdded[0].by > 0, JSON.stringify(over.overflowAdded));
// --update accepts the new layouts; then it passes
r = run('check', '--update');
assert.equal(r.code, 0); assert.equal(r.json().updated, true);
assert.equal(run('check').code, 0);
// a file that is gone
fs.unlinkSync(path.join(tmp, 'docs', 'b.txt'));
c = run('check').json();
assert.equal(c.results.filter((x) => x.status === 'missing').length, 2);
assert.equal(run('check', 'none.json').code, 2, 'no snapshot: usage error');
console.log('PASS snapshot: deterministic file, check exit codes, first changed line with source offset, new overflow, --update, missing files');
