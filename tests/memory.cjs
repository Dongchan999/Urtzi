'use strict';
// node tests/memory.cjs — local memory: propose with evidence, person-only decisions,
// search, evidence check after edits, forget, board, and the MCP boundary.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync, spawnSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'cli', 'urtzi.js');
const M = require(path.join(ROOT, 'cli', 'memory.js'));
const cli = require(CLI);
const run = (...args) => JSON.parse(execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8' }));
const code = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-mem-'));
const docs = path.join(work, 'docs'); fs.mkdirSync(docs);
const mem = path.join(work, 'memory');
const doc = path.join(docs, 'report.html');
fs.writeFileSync(doc, '<h1>관측 보고</h1><p>새벽 6시에 첫 빛이 들어왔다.</p><h2>결론</h2><p>창은 동쪽을 향한다.</p>');
const addr = (file, phrase) => run('query', file, '--find', phrase).hits[0].address;
let clock = 0;
const now = () => '2026-11-28T00:00:' + String(clock++).padStart(2, '0') + '.000Z';

// 1. proposing: evidence must resolve exactly; an agent needs evidence
const a1 = addr(doc, '첫 빛이 들어왔다');
const n1 = M.propose(mem, { text: '첫 빛은 6시에 들어온다', topic: '빛', evidence: [{ path: doc, address: a1 }] }, { by: 'ai', now });
assert.equal(n1.id, 'n1'); assert.equal(n1.status, 'proposed'); assert.equal(n1.evidence[0].quote, '첫 빛이 들어왔다');
assert.throws(() => M.propose(mem, { text: '근거 없음', topic: '빛' }, { by: 'ai', now }), /at least one piece of evidence/);
assert.throws(() => M.propose(mem, { text: 'x', evidence: [{ path: doc, address: a1.replace(/~.*/, '~00000000') }] }, { by: 'ai', now }), /does not resolve exactly/);
assert.throws(() => M.propose(mem, { text: '   ', evidence: [] }, { by: 'human', now }), /text is empty/);
const n2 = M.propose(mem, { text: '창 방향 메모', topic: '방향', evidence: [{ path: doc, address: addr(doc, '동쪽') }] }, { by: 'ai', now });
const n3 = M.propose(mem, { text: '사람이 적은 메모' }, { by: 'human', now });
assert.equal(n3.topic, '기타'); assert.equal(n3.by, 'human');

// 2. the person decides on the command line
assert.equal(run('memory', mem, 'accept', 'n1', '--reason', '확인함').status, 'accepted');
assert.equal(run('memory', mem, 'reject', 'n2').status, 'rejected');
assert.equal(run('memory', mem, 'edit', 'n3', '--topic', '빛').topic, '빛');
assert.equal(code('memory', mem, 'accept', 'n99').status, 2);
assert.equal(code('memory', mem, 'accept').status, 2);

// 3. search: accepted + proposed by default, words must all match, rejected on request
let s = run('memory', mem, 'list');
assert.deepEqual(s.notes.map((n) => n.id), ['n1', 'n3']); assert.deepEqual(s.counts, { proposed: 1, accepted: 1, rejected: 1 });
assert.deepEqual(run('memory', mem, 'list', '--query', '6시 빛').notes.map((n) => n.id), ['n1']);
assert.deepEqual(run('memory', mem, 'list', '--query', '들어왔다').notes.map((n) => n.id), ['n1'], 'quote text is searchable');
assert.deepEqual(run('memory', mem, 'list', '--status', 'rejected').notes.map((n) => n.id), ['n2']);
assert.deepEqual(run('memory', mem, 'list', '--topic', '빛').notes.map((n) => n.id), ['n1', 'n3']);

// 4. check after the document changes: moved text relocates, removed text needs review
assert.deepEqual(run('memory', mem, 'check').needsReview, []);
fs.writeFileSync(doc, '<h1>관측 보고 (수정)</h1><p>머리말을 더했다.</p><p>새벽 6시에 첫 빛이 들어왔다.</p>');
let c = run('memory', mem, 'check');
assert.equal(c.results.find((r) => r.id === 'n1').evidence[0].status, 'relocated');
assert(c.results.find((r) => r.id === 'n1').evidence[0].now.startsWith('urtzi://'));
assert.deepEqual(c.needsReview, ['n1'], 'moved evidence is shown to the person');
fs.writeFileSync(doc, '<p>전혀 다른 글</p>');
c = run('memory', mem, 'check');
assert.equal(c.results[0].evidence[0].status, 'lost', 'nothing close to the quote is left'); assert(c.needsReview.includes('n1'));
fs.unlinkSync(doc);
assert.equal(run('memory', mem, 'check').results[0].evidence[0].status, 'missing-file');

// 5. board: a normal Urtzi document with a field layout, notes grouped by topic
const b = run('memory', mem, 'board');
const html = fs.readFileSync(b.board, 'utf8');
assert(html.includes('layout:field') && html.includes('kin:t1'));
assert(!html.includes('창 방향 메모'), 'rejected notes stay off the board by default');
assert(html.includes('href="../docs/report.html"'));
const laid = cli.render(cli.readSource(b.board), { width: 760, readingWidth: 760 }).out;
assert(laid.text.includes('첫 빛은 6시에 들어온다')); assert.equal(laid.overflow.length, 0);
fs.writeFileSync(path.join(mem, 'x.txt'), '');
assert(fs.readFileSync(run('memory', mem, 'board', '--all', '--out', path.join(mem, 'all.html')).board, 'utf8').includes('창 방향 메모'));
assert(M.boardHtml(mem, {}).includes('&lt;') === false);
M.propose(mem, { text: '<script>alert(1)</script> & "따옴표"' }, { by: 'human', now });
assert(M.boardHtml(mem, {}).includes('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;따옴표&quot;'), 'note text is escaped');

// 6. forget really removes the note's events from the log
assert.equal(run('memory', mem, 'forget', 'n2').forgotten, 'n2');
assert(!fs.readFileSync(path.join(mem, 'log.jsonl'), 'utf8').includes('창 방향 메모'));
assert.equal(run('memory', mem, 'list', '--all').counts.rejected, 0);

// 7. a broken line is reported, the rest still loads; ids keep increasing after forget
fs.appendFileSync(path.join(mem, 'log.jsonl'), '{half a line\n');
s = M.search(mem, {});
assert.equal(s.problems.length, 1); assert(s.notes.length >= 2);
assert.equal(M.propose(mem, { text: '다음 메모' }, { by: 'human', now }).id, 'n' + (M.load(mem).seq));
assert(!fs.existsSync(path.join(mem, 'log.jsonl.lock')), 'lock released');

// 8. MCP: memory tools only with --memory; the agent can propose/search/check, never decide
fs.writeFileSync(doc, '<h1>관측 보고</h1><p>새벽 6시에 첫 빛이 들어왔다.</p>');
fs.writeFileSync(path.join(os.tmpdir(), 'urtzi-mem-outside.html'), '<p>밖의 글</p>');
const mem2 = path.join(work, 'memory2');
const child = spawn(process.env.URTZI_MCP_EXE || process.execPath, [...(process.env.URTZI_MCP_EXE ? [] : [path.join(ROOT, 'mcp', 'urtzi-mcp.js')]), '--root', docs, '--memory', mem2], { stdio: ['pipe', 'pipe', 'pipe'] });
let buf = '', nextId = 1; const waiting = new Map();
child.stdout.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } } });
const call = (method, params) => new Promise((res) => { const id = nextId++; waiting.set(id, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const tool = async (name, args) => (await call('tools/call', { name, arguments: args })).result;
(async () => {
  await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  const names = (await call('tools/list')).result.tools.map((t) => t.name);
  for (const t of ['urtzi_memory_propose', 'urtzi_memory_search', 'urtzi_memory_check']) assert(names.includes(t), t);
  assert(!names.some((n) => /accept|reject|forget|edit|decide/.test(n)), 'no deciding tools for the agent');
  const q = (await tool('urtzi_query', { path: 'report.html', find: '첫 빛' })).structuredContent;
  const p = await tool('urtzi_memory_propose', { text: '빛은 새벽에 든다', topic: '빛', evidence: [{ path: 'report.html', address: q.hits[0].address }], agent: 'test' });
  assert.equal(p.isError, false, JSON.stringify(p.content)); assert.equal(p.structuredContent.status, 'proposed'); assert.equal(p.structuredContent.by, 'ai');
  const outside = await tool('urtzi_memory_propose', { text: 'x', evidence: [{ path: path.join(os.tmpdir(), 'urtzi-mem-outside.html'), address: q.hits[0].address }] });
  assert.equal(outside.isError, true); assert(/outside the server root/.test(outside.content[0].text));
  const none = await tool('urtzi_memory_propose', { text: 'x', evidence: [] });
  assert.equal(none.isError, true);
  const sr = await tool('urtzi_memory_search', { query: '새벽' });
  assert.equal(sr.structuredContent.notes.length, 1); assert(/not been confirmed/.test(sr.content[1].text));
  const ck = (await tool('urtzi_memory_check', {})).structuredContent;
  assert.deepEqual(ck.needsReview, []);
  assert.equal((await tool('urtzi_info', {})).structuredContent.memory.on, true);
  // the person accepts on the command line; the agent then sees it as accepted
  run('memory', mem2, 'accept', 'n1');
  assert.equal((await tool('urtzi_memory_search', {})).structuredContent.notes[0].status, 'accepted');
  child.stdin.end(); await new Promise((r) => child.on('exit', r));

  // without --memory there are no memory tools and nothing is written
  const plain = spawn(process.env.URTZI_MCP_EXE || process.execPath, [...(process.env.URTZI_MCP_EXE ? [] : [path.join(ROOT, 'mcp', 'urtzi-mcp.js')]), '--root', docs], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  plain.stdout.on('data', (d) => { out += d; });
  plain.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n'); plain.stdin.end();
  await new Promise((r) => plain.on('exit', r));
  assert(!/urtzi_memory/.test(out));

  fs.rmSync(work, { recursive: true, force: true });
  console.log('PASS memory propose/evidence, person-only decisions, search, check after edits, board, forget, broken lines, MCP boundary');
})().catch((e) => { console.error(e); child.kill(); process.exit(1); });
