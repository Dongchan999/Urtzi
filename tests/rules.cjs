'use strict';
// node tests/rules.cjs — operating rules: grades, leases (scope, expiry, clean-only),
// session taint, and how they reach memory notes and boards.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync, spawnSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'cli', 'urtzi.js');
const Rl = require(path.join(ROOT, 'cli', 'rules.js'));
const U = require(path.join(ROOT, 'engine', 'memory-board.js'));
const run = (...args) => JSON.parse(execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8' }));
const code = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' }).status;

// 1. patterns and grades
const m = (p, s) => Rl.matcher(p).test(s);
for (const name of ['draft.txt', '2026/draft.txt', '2026/11/draft.txt'])
  assert(m('docs/**/draft.txt', 'docs/' + name));
for (const name of ['final-draft.txt', '2026/final-draft.txt', 'draft.txt.bak'])
  assert(!m('docs/**/draft.txt', 'docs/' + name));
assert(m('일기/', '일기/a.txt') && m('일기/', '일기/깊이/b.txt') && !m('일기/', '일기장/a.txt'));
assert(m('**/*.key.txt', 'a.key.txt') && m('**/*.key.txt', 'x/y/a.key.txt') && !m('**/*.key.txt', 'a.txt'));
assert(m('*.html', 'a.html') && !m('*.html', 'x/a.html') && m('보고서/**', '보고서/1/2.html'));
assert(m('Docs/A.TXT', 'docs/a.txt'), 'case-insensitive');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-rules-'));
const docs = path.join(work, 'docs'), mem = path.join(work, 'memory'), rules = path.join(mem, 'rules.json');
for (const d of ['보고서', '일기', '비밀']) fs.mkdirSync(path.join(docs, d), { recursive: true });
fs.writeFileSync(path.join(docs, '보고서', 'r.html'), '<h1>보고</h1><p>매출은 3월에 늘었다.</p>');
fs.writeFileSync(path.join(docs, '일기', 'd.html'), '<p>오늘은 병원에 다녀왔다.</p>');
fs.writeFileSync(path.join(docs, '비밀', 'k.txt'), '비밀번호 1234');

// A root written through a link (macOS /var -> /private/var, a Windows junction) still
// grades the real files the MCP server hands over, and the other way round.
{
  const link = path.join(work, 'docs-link');
  fs.symlinkSync(docs, link, process.platform === 'win32' ? 'junction' : 'dir');
  const viaLink = Object.assign(Rl.empty(link), { grades: [{ path: '비밀/', grade: 'blocked' }] });
  const viaReal = Object.assign(Rl.empty(fs.realpathSync(docs)), { grades: [{ path: '비밀/', grade: 'blocked' }] });
  for (const r of [viaLink, viaReal]) for (const base of [link, docs, fs.realpathSync(docs)]) {
    assert.equal(Rl.gradeOf(r, path.join(base, '비밀', 'k.txt')), 'blocked', r.root + ' / ' + base);
    assert.equal(Rl.gradeOf(r, path.join(base, '비밀', 'new.txt')), 'blocked', 'a file not made yet');
    assert.equal(Rl.gradeOf(r, path.join(base, '보고서', 'r.html')), 'normal');
  }
  const abs = Object.assign(Rl.empty(work), { grades: [{ path: path.join(link, '일기').replace(/\\/g, '/') + '/', grade: 'sensitive' }] });
  assert.equal(Rl.gradeOf(abs, path.join(fs.realpathSync(docs), '일기', 'd.html')), 'sensitive', 'absolute pattern through a link');
  assert.equal(Rl.gradeOf(abs, path.join(fs.realpathSync(docs), '보고서', 'r.html')), 'normal');
  fs.unlinkSync(link);
}
fs.writeFileSync(path.join(docs, 'free.html'), '<p>공개 글</p>');

// 2. the person's commands
assert.equal(code('rules', rules, 'show'), 2, 'no file yet');
assert.equal(run('rules', rules, 'init', '--root', docs).root, docs);
assert.equal(code('rules', rules, 'init', '--root', docs), 2, 'init twice refused');
run('rules', rules, 'grade', '일기/', '--as', 'sensitive');
run('rules', rules, 'grade', '비밀/', '--as', 'blocked');
run('rules', rules, 'grade', 'free.html', '--as', 'public');
assert.equal(code('rules', rules, 'grade', 'x', '--as', 'secret'), 2);
assert.equal(run('rules', rules, 'check', path.join(docs, '일기', 'd.html')).grade, 'sensitive');
assert.equal(run('rules', rules, 'check', path.join(docs, '보고서', 'r.html')).grade, 'normal');
assert.equal(run('rules', rules, 'check', path.join(os.tmpdir(), 'elsewhere.html')).grade, 'normal', 'outside root: default');
run('rules', rules, 'grade', '일기/', '--as', 'normal'); run('rules', rules, 'grade', '일기/', '--as', 'sensitive');
assert.equal(Rl.read(rules).grades.filter((g) => g.path === '일기/').length, 1, 're-grading replaces the rule');
assert.equal(code('rules', rules, 'grant', 'mail.send'), 2, 'unknown action');
assert.equal(code('rules', rules, 'grant', 'memory.propose', '--for', 'forever'), 2);

// 3. leases: expiry, scope, clean-only
const r0 = Rl.read(rules);
const t = new Date('2026-11-29T00:00:00Z');
const testFile = path.join(work, 'expiry-rules.json');
const timed = Rl.empty(docs);
const testLease = { action: 'memory.propose' };
timed.leases.push(testLease);
for (const [until, active] of [
  ['2026-11-29T09:00:00+09:00', false],
  ['2026-11-29T09:00:00.001+09:00', true],
  ['2026-11-28T23:59:59-01:00', true],
  ['2026-11-29T08:59:59+09:00', false]
]) {
  testLease.until = until;
  Rl.write(testFile, timed);
  const parsed = Rl.read(testFile);
  assert.equal(Rl.allow(parsed, 'memory.propose', [], [], t).ok, active);
  assert.equal(Rl.summary(parsed, t).leases.length, Number(active));
}
for (const invalid of ['never', '2026-02-30T00:00:00Z', '2026-11-29T09:00:00', null]) {
  testLease.until = invalid;
  fs.writeFileSync(testFile, JSON.stringify(timed));
  assert.throws(() => Rl.read(testFile), /until/);
  assert.throws(() => Rl.write(testFile, timed), /until/);
}
r0.leases = [{ id: 'l1', action: 'memory.propose', until: '2026-11-28T00:00:00.000Z' }];
assert.equal(Rl.allow(r0, 'memory.propose', [], [], t).ok, false, 'expired');
r0.leases.push({ id: 'l2', action: 'memory.propose', scope: '보고서/', until: '2026-12-01T00:00:00.000Z', cleanOnly: true });
assert.equal(Rl.allow(r0, 'memory.propose', [path.join(docs, '보고서', 'r.html')], [], t).lease.id, 'l2');
assert(/outside every/.test(Rl.allow(r0, 'memory.propose', [path.join(docs, 'free.html')], [], t).reason));
assert(/clean sessions only/.test(Rl.allow(r0, 'memory.propose', [path.join(docs, '보고서', 'r.html')], ['external'], t).reason));

// 4. MCP with rules and memory
const child = spawn(process.env.URTZI_MCP_EXE || process.execPath, [...(process.env.URTZI_MCP_EXE ? [] : [path.join(ROOT, 'mcp', 'urtzi-mcp.js')]), '--root', docs, '--memory', mem], { stdio: ['pipe', 'pipe', 'pipe'] });
let buf = '', nextId = 1; const waiting = new Map();
child.stdout.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0;) { const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waiting.get(msg.id); if (w) { waiting.delete(msg.id); w(msg); } } });
const call = (method, params) => new Promise((res) => { const id = nextId++; waiting.set(id, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const tool = async (name, args) => (await call('tools/call', { name, arguments: args })).result;
const addr = async (p, find) => (await tool('urtzi_query', { path: p, find })).structuredContent.hits[0].address;
const propose = (p, address, text) => tool('urtzi_memory_propose', { text, topic: '검사', evidence: [{ path: p, address }] });
(async () => {
  await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  let info = (await tool('urtzi_info', {})).structuredContent;
  assert.equal(info.rules.on, true); assert.deepEqual(info.session.taint, []); assert.equal(info.rules.leases.length, 0);

  // reading: grade on provenance, blocked refused, session still clean
  const rep = await tool('urtzi_outline', { path: '보고서/r.html' });
  assert.equal(rep.structuredContent.provenance.grade, 'normal'); assert.deepEqual(rep.structuredContent.session.taint, []);
  const blocked = await tool('urtzi_render', { path: '비밀/k.txt' });
  assert.equal(blocked.isError, true); assert(/blocked/.test(blocked.content[0].text));
  const blockedCheck = await tool('urtzi_evidence', { path: '비밀/k.txt', answer: '아무 문장이나 검사해 봅니다.' });
  assert.equal(blockedCheck.isError, true); assert(/blocked/.test(blockedCheck.content[0].text), 'no evidence check on a blocked file');
  assert.equal((await tool('urtzi_render', { path: 'free.html' })).structuredContent.provenance.grade, 'public');

  // no lease → refused, and the message says who can grant
  const a1 = await addr('보고서/r.html', '3월에 늘었다');
  let p = await propose('보고서/r.html', a1, '매출은 3월에 늘었다');
  assert.equal(p.isError, true); assert(/no active lease/.test(p.content[0].text) && /grant memory\.propose/.test(p.content[0].text));

  // the person grants a clean-only lease for 보고서/ → allowed there, not elsewhere
  const lease = run('rules', rules, 'grant', 'memory.propose', '--scope', '보고서/', '--for', '30m', '--clean-only', '--note', '보고서 정리');
  assert.equal(lease.id, 'l1'); assert(lease.until > new Date().toISOString());
  p = await propose('보고서/r.html', a1, '매출은 3월에 늘었다');
  assert.equal(p.isError, false, p.content[0].text);
  assert.equal(p.structuredContent.grade, 'normal'); assert.deepEqual(p.structuredContent.session.taint, []);
  p = await propose('free.html', await addr('free.html', '공개 글'), '공개 메모');
  assert.equal(p.isError, true); assert(/outside every/.test(p.content[0].text));

  // reading a sensitive file taints the session; the clean-only lease now refuses
  const d = await tool('urtzi_query', { path: '일기/d.html', find: '병원' });
  assert.deepEqual(d.structuredContent.session.taint, ['sensitive']); assert(/marked: sensitive/.test(d.content[1].text));
  p = await propose('보고서/r.html', a1, '두 번째 메모');
  assert.equal(p.isError, true); assert(/clean sessions only/.test(p.content[0].text));

  // a wider lease without clean-only: the note records the grade and the session taint
  run('rules', rules, 'grant', 'memory.propose', '--for', '1h');
  p = await propose('일기/d.html', d.structuredContent.hits[0].address, '병원에 다녀옴');
  assert.equal(p.isError, false, p.content[0].text);
  assert.equal(p.structuredContent.grade, 'sensitive'); assert.deepEqual(p.structuredContent.session.taint, ['sensitive']);
  // caller text adds "external"
  await tool('urtzi_render', { html: '<p>어디선가 붙여 넣은 글</p>' });
  assert.deepEqual((await tool('urtzi_info', {})).structuredContent.session.taint, ['sensitive', 'external']);

  // revoking takes effect on the next call (rules are re-read)
  run('rules', rules, 'revoke', 'all');
  p = await propose('보고서/r.html', a1, '철회 뒤');
  assert.equal(p.isError, true);
  assert.equal(code('rules', rules, 'revoke', 'l9'), 2);

  // a broken rules file stops agent reads instead of being ignored
  const good = fs.readFileSync(rules, 'utf8');
  fs.writeFileSync(rules, '{ nope');
  const broken = await tool('urtzi_render', { path: 'free.html' });
  assert.equal(broken.isError, true); assert(/rules file is broken/.test(broken.content[0].text));
  fs.writeFileSync(rules, good);

  // memory check reports blocked evidence after the person blocks a cited folder
  run('rules', rules, 'grade', '보고서/', '--as', 'blocked');
  const ck = (await tool('urtzi_memory_check', {})).structuredContent;
  assert.equal(ck.results.find((x) => x.id === 'n1').evidence[0].status, 'blocked');
  child.stdin.end(); await new Promise((res) => child.on('exit', res));

  // 5. boards: marks in the app, sensitive notes left out of an export unless asked
  const log = fs.readFileSync(path.join(mem, 'log.jsonl'), 'utf8');
  const app = U.boardHtml(log, { app: true });
  assert(app.includes('민감 자료 인용') && app.includes('병원에 다녀옴'));
  const exported = fs.readFileSync(run('memory', mem, 'board').board, 'utf8');
  assert(!exported.includes('병원에 다녀옴') && exported.includes('민감 자료 메모 1개는 뺐습니다') && exported.includes('매출은 3월에 늘었다'));
  assert(fs.readFileSync(run('memory', mem, 'board', '--include-sensitive', '--out', path.join(mem, 'all.html')).board, 'utf8').includes('병원에 다녀옴'));
  const tainted = U.boardHtml(JSON.stringify({ seq: 1, type: 'note.propose', id: 'n1', by: 'ai', text: 'x', evidence: [], session: { id: 'a', taint: ['external'] } }), { app: true });
  assert(tainted.includes('외부 글을 읽은 세션'));

  // (without a rules file, --memory alone still allows proposals: tests/memory.cjs)
  fs.rmSync(work, { recursive: true, force: true });
  // absolute patterns (what the app writes for "this file / this folder") and requireLease:false
  const abs = Rl.empty(path.join(work, 'elsewhere'));
  abs.grades = [{ path: docs.replace(/\\/g, '/') + '/일기/', grade: 'sensitive' }, { path: path.join(docs, '일기', 'ok.html'), grade: 'normal' }];
  assert.equal(Rl.gradeOf(abs, path.join(docs, '일기', 'd.html')), 'sensitive', 'absolute folder pattern outside the root');
  assert.equal(Rl.gradeOf(abs, path.join(docs, '일기', 'ok.html')), 'normal', 'later absolute file rule wins');
  assert.equal(Rl.gradeOf(abs, path.join(docs, 'free.html')), 'normal');
  assert.equal(Rl.allow(abs, 'memory.propose', [], ['sensitive']).ok, false, 'leases required by default');
  abs.requireLease = false;
  assert.equal(Rl.allow(abs, 'memory.propose', [], ['sensitive']).ok, true, 'requireLease:false allows proposals');
  assert.equal(Rl.summary(abs).requireLease, false);
  const bad = Object.assign({}, abs, { requireLease: 'no' });
  assert.throws(() => Rl.write(path.join(work, 'bad.json'), bad), /requireLease/);
  // web.fetch leases: granted on the command line, matched against the site name
  const webRules = Rl.empty(docs); webRules.requireLease = false;
  assert.equal(Rl.allow(webRules, 'web.fetch', ['ko.wikipedia.org'], []).ok, false, 'requireLease:false never opens the web');
  webRules.leases.push({ id: 'l1', action: 'web.fetch', scope: '*.wikipedia.org', until: new Date(Date.now() + 60000).toISOString() });
  assert.equal(Rl.allow(webRules, 'web.fetch', ['ko.wikipedia.org'], []).ok, true);
  assert.equal(Rl.allow(webRules, 'web.fetch', ['evil.example'], []).ok, false);
  const again = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-rules-web-')), webFile = path.join(again, 'rules.json');
  run('rules', webFile, 'init', '--root', again);
  assert.equal(run('rules', webFile, 'grant', 'web.fetch', '--scope', '*.go.kr', '--for', '30m').action, 'web.fetch');
  assert.equal(Rl.allow(Rl.read(webFile), 'web.fetch', ['www.gov.go.kr'], []).ok, true);
  fs.rmSync(again, { recursive: true, force: true });
  console.log('PASS rules patterns/grades, person-only commands, leases (expiry, scope, clean-only, revoke), blocked reads, taint, broken rules, note marks, board export');
})().catch((e) => { console.error(e); child.kill(); process.exit(1); });
