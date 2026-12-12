'use strict';
// node tests/follow.cjs — following addresses, notes and citations through edits
// (engine/text-address.js follow and diffMap, docs/ADDRESS.md): the diff maps offsets,
// copies are told apart by context, edited text is placed approximately and flagged,
// gone text is lost; the command line, MCP and memory follow use the same code.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const { execFileSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const A = require('../engine/text-address.js');
const M = require('../cli/memory.js');
const CLI = path.join(ROOT, 'cli', 'urtzi.js');
const run = (...args) => JSON.parse(execFileSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' }));
const H1 = 'a'.repeat(64), H2 = 'b'.repeat(64);

const OLD = '첫 문장입니다. 둘째 문장은 여기에 있습니다. 셋째 문장도 있습니다. 둘째 문장은 다시 나옵니다.';
const span = (text, phrase, nth) => { let i = -1; for (let k = 0; k < (nth || 1); k++) i = text.indexOf(phrase, i + 1); return [i, i + phrase.length]; };

// 1. diffMap: unchanged text keeps its offsets after inserts, deletes and replacements.
{
  const NEW = '머리말을 넣었습니다. ' + OLD.replace('셋째 문장도 있습니다. ', '').replace('첫 문장', '처음 문장');
  const map = A.diffMap(OLD, NEW);
  for (const phrase of ['둘째 문장은 여기에', '둘째 문장은 다시 나옵니다.']) {
    const [s, e] = span(OLD, phrase, phrase.includes('다시') ? 1 : 1);
    const ms = map(s, 'start'), me = map(e, 'end');
    assert.equal(NEW.slice(ms.offset, me.offset), phrase, phrase);
    assert.ok(ms.exact && me.exact);
  }
  const [s3] = span(OLD, '셋째');
  assert.equal(map(s3, 'start').exact, false, 'deleted text has no exact place');
  assert.deepEqual([map(0, 'start').offset, map(OLD.length, 'end').offset], [0, NEW.length]);
  assert.equal(A.diffMap('', 'abc')(0, 'end').offset, 0);
  // many edits fall back to lines, and still map what is unchanged
  const lines = Array.from({ length: 3000 }, (_, i) => '줄 ' + i + ' 내용 ' + (i * 7919 % 1009) + '\n');
  const before = lines.join(''), after = lines.map((l, i) => (i % 3 === 0 ? '바뀐 ' + l : l)).join('');
  const k = before.indexOf('줄 1501 내용'), m2 = A.diffMap(before, after);
  const got = after.slice(m2(k, 'start').offset, m2(k + 9, 'end').offset);
  assert.ok(got === '줄 1501 내용', 'line fallback: ' + JSON.stringify(got.slice(0, 40)));
}

// 2. follow: the statuses.
{
  const [s, e] = span(OLD, '둘째 문장은 여기에 있습니다');
  const quote = OLD.slice(s, e), ctx = A.context(OLD, s, e);
  assert.deepEqual(A.context(OLD, 0, 1, 4), { before: '', after: ' 문장입' });
  const moved = '앞 문단입니다. ' + OLD;
  assert.deepEqual(A.follow(OLD, { start: s, end: e, quote }), { status: 'exact', start: s, end: e, score: 1, by: 'quote' });
  assert.equal(A.follow(moved, { start: s, end: e, quote }).status, 'relocated');
  // a word edited inside the quote: approximate, the whole edited phrase
  const edited = moved.replace('있습니다. 셋째', '있었습니다. 셋째');
  let f = A.follow(edited, Object.assign({ start: s, end: e, quote }, ctx));
  assert.equal(f.status, 'approximate'); assert.equal(edited.slice(f.start, f.end), '둘째 문장은 여기에 있었습니다');
  assert.ok(f.score > 0.8 && f.score < 1);
  f = A.follow(edited, { start: s, end: e }, { oldPlain: OLD });
  assert.equal(f.status, 'approximate'); assert.equal(f.by, 'diff'); assert.equal(edited.slice(f.start, f.end), '둘째 문장은 여기에 있었습니다');
  // two copies of a short quote: context or the diff picks the right one
  const [s2, e2] = span(OLD, '둘째 문장은', 2), ctx2 = A.context(OLD, s2, e2);
  f = A.follow(moved, Object.assign({ start: s2, end: e2, quote: '둘째 문장은' }, ctx2));
  assert.equal(f.status, 'relocated'); assert.equal(f.by, 'context'); assert.equal(f.start, s2 + '앞 문단입니다. '.length);
  f = A.follow(moved, { start: s2, end: e2 }, { oldPlain: OLD });
  assert.equal(f.status, 'relocated'); assert.equal(f.by, 'diff'); assert.equal(f.start, s2 + '앞 문단입니다. '.length);
  // without context the copies stay ambiguous, nearest first
  f = A.follow(moved, { start: s2 + 16, end: e2 + 16, quote: '둘째 문장은' });
  assert.equal(f.status, 'ambiguous'); assert.equal(f.candidates.length, 2); assert.equal(f.candidates[0].start, s2 + '앞 문단입니다. '.length);
  // gone: lost, and nothing to place
  assert.deepEqual(A.follow('전혀 다른 글입니다.', Object.assign({ start: s, end: e, quote }, ctx)), { status: 'lost' });
  assert.deepEqual(A.follow(edited, { start: s, end: e }), { status: 'lost' }, 'no quote and no old text');
  assert.equal(A.similarity('abc', 'abc'), 1); assert.equal(A.similarity('', 'abc'), 0);
  assert.ok(A.similarity('가'.repeat(300), '가'.repeat(299) + '나') > 0.99, 'long texts compare by bigrams');
}

// 3. resolve follows only when asked; the old behaviour stays without it.
{
  const [s, e] = span(OLD, '둘째 문장은 여기에 있습니다');
  const addr = A.make(H1, OLD, s, e), edited = OLD.replace('있습니다. 셋째', '있었습니다. 셋째');
  assert.equal(A.resolve(edited, H2, addr).status, 'changed');
  assert.equal(A.resolve(edited, H2, addr, { quote: OLD.slice(s, e) }).status, 'changed');
  const r = A.resolve(edited, H2, addr, { oldPlain: OLD });
  assert.equal(r.status, 'approximate'); assert.equal(r.text, '둘째 문장은 여기에 있었습니다');
  assert.equal(r.address, A.make(H2, edited, r.start, r.end)); assert.ok(A.found('approximate'));
  assert.equal(A.resolve('전혀 다른 글', H2, addr, { oldPlain: OLD }).status, 'lost');
  const [s2, e2] = span(OLD, '둘째 문장은', 2), a2 = A.make(H1, OLD, s2, e2), moved = '앞. ' + OLD;
  assert.equal(A.resolve(moved, H2, a2).status, 'ambiguous');
  const byCtx = A.resolve(moved, H2, a2, Object.assign({ quote: '둘째 문장은' }, A.context(OLD, s2, e2)));
  assert.equal(byCtx.status, 'relocated'); assert.equal(byCtx.start, s2 + 3); assert.equal(byCtx.by, 'context');
  const amb = A.resolve(moved, H2, a2, { quote: '둘째 문장은', follow: true });
  assert.equal(amb.status, 'ambiguous'); assert.ok(amb.candidates.every((c) => c.address.startsWith('urtzi://bbbb')));
  // the JSON bridge Urtzi.exe uses
  assert.equal(JSON.parse(A.call('resolve', JSON.stringify({ plain: edited, doc: H2, address: addr, oldPlain: OLD }))).status, 'approximate');
  assert.equal(JSON.parse(A.call('follow', JSON.stringify({ plain: edited, start: s, end: e, quote: OLD.slice(s, e) }))).status, 'approximate');
  assert.deepEqual(JSON.parse(A.call('context', JSON.stringify({ plain: OLD, start: 0, end: 1, n: 3 }))), { before: '', after: ' 문장' });
}

// 4. The command line: address gives context, resolve/open follow with --old or --before/--after.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-follow-'));
const oldFile = path.join(work, 'old.html'), newFile = path.join(work, 'report.html');
fs.writeFileSync(oldFile, '<h1>보고</h1><p>' + OLD + '</p>');
fs.writeFileSync(newFile, '<h1>보고</h1><p>새로 넣은 문단입니다.</p><p>' + OLD.replace('있습니다. 셋째', '있었습니다. 셋째') + '</p>');
{
  const a = run('address', oldFile, '--find', '둘째 문장은 여기에 있습니다');
  assert.ok(a.context.before.endsWith('첫 문장입니다. ')); assert.ok(a.context.after.startsWith('. 셋째'));
  assert.equal(run('resolve', newFile, a.address).status, 'changed');
  let r = run('resolve', newFile, a.address, '--old', oldFile);
  assert.equal(r.status, 'approximate'); assert.equal(r.text, '둘째 문장은 여기에 있었습니다'); assert.equal(r.by, 'diff');
  assert.deepEqual([r.old.name, r.old.madeFrom], ['old.html', true]); assert.ok(r.at);
  r = run('open', newFile + '#' + a.address, '--quote', a.text, '--before', a.context.before, '--after', a.context.after);
  assert.equal(r.status, 'approximate'); assert.equal(r.by, 'context');
  const two = run('address', oldFile, '--find', '둘째 문장은', '--nth', '2');
  fs.writeFileSync(path.join(work, 'moved.html'), '<h1>보고</h1><p>앞.</p><p>' + OLD + '</p>');
  r = run('resolve', path.join(work, 'moved.html'), two.address, '--old', oldFile);
  assert.equal(r.status, 'relocated'); assert.equal(r.text, '둘째 문장은'); assert.ok(r.start > two.start);
  assert.equal(run('resolve', newFile, two.address, '--old', newFile).old.madeFrom, false, 'says when --old is not the cited document');
}

// 5. Memory: evidence keeps its context; check flags; follow moves what moved and lists the rest.
{
  const mem = path.join(work, 'memory'), doc = path.join(work, 'notes.html');
  fs.writeFileSync(doc, '<h1>관측</h1><p>새벽 6시에 첫 빛이 들어왔다. 창은 동쪽을 향한다. 바람은 서쪽에서 불었다.</p>');
  const cite = (p) => run('address', doc, '--find', p).address;
  let clock = 0; const now = () => '2026-12-12T00:00:' + String(clock++).padStart(2, '0') + '.000Z';
  const n1 = M.propose(mem, { text: '빛은 6시', evidence: [{ path: doc, address: cite('첫 빛이 들어왔다') }] }, { by: 'human', now });
  const n2 = M.propose(mem, { text: '창의 방향', evidence: [{ path: doc, address: cite('창은 동쪽을 향한다') }] }, { by: 'human', now });
  const n3 = M.propose(mem, { text: '바람', evidence: [{ path: doc, address: cite('바람은 서쪽에서 불었다') }] }, { by: 'human', now });
  const stored = M.load(mem).notes.get(n1.id).evidence[0];
  assert.equal(stored.before, '관측\n\n새벽 6시에 '); assert.ok(stored.after.startsWith('. 창은'));
  // moved, edited and removed
  fs.writeFileSync(doc, '<h1>관측</h1><p>머리말을 더했다.</p><p>새벽 6시에 첫 빛이 들어왔다. 창은 남동쪽을 향한다.</p>');
  const c = M.check(mem);
  const st = (id) => c.results.find((r) => r.id === id).evidence[0];
  assert.equal(st(n1.id).status, 'relocated'); assert.equal(st(n2.id).status, 'approximate'); assert.equal(st(n2.id).text, '창은 남동쪽을 향한다');
  assert.equal(st(n3.id).status, 'lost');
  assert.deepEqual(c.needsReview, [n1.id, n2.id, n3.id]);
  const f = M.follow(mem, { now });
  assert.equal(f.schema, 'urtzi.memory/1#follow');
  assert.deepEqual(f.moved.map((m) => m.id), [n1.id]);
  assert.deepEqual(f.needsReview.map((m) => [m.id, m.status]), [[n2.id, 'approximate'], [n3.id, 'lost']]);
  const after = M.load(mem).notes.get(n1.id).evidence[0];
  assert.equal(after.address, f.moved[0].to); assert.equal(after.quote, '첫 빛이 들어왔다'); assert.equal(after.moved, '2026-12-12T00:00:03.000Z');
  assert.equal(M.check(mem).results.find((r) => r.id === n1.id).evidence[0].status, 'exact', 'moved evidence is exact again');
  assert.deepEqual(M.follow(mem, { now }).moved, [], 'nothing moves twice');
  // the command line and the board see the moved place; forgetting removes the move too
  assert.equal(run('memory', mem, 'follow').moved.length, 0);
  assert.equal(M.load(mem).problems.length, 0);
  M.forget(mem, n1.id);
  assert.ok(!fs.readFileSync(path.join(mem, 'log.jsonl'), 'utf8').includes('"id":"' + n1.id + '"'));
  // chat notes (range and quote, no address) follow too
  fs.appendFileSync(path.join(mem, 'log.jsonl'), JSON.stringify({ v: 1, seq: 99, type: 'note.propose', id: 'n99', by: 'human', text: '채팅 메모', topic: '기타',
    evidence: [{ file: doc, name: 'notes.html', start: 0, end: 4, quote: '머리말을' }] }) + '\n');
  assert.equal(M.check(mem).results.find((r) => r.id === 'n99').evidence[0].status, 'quote-found');
  assert.ok(M.follow(mem, { now }).moved.some((m) => m.id === 'n99'), 'a quote found at another place moves');
  const e99 = M.load(mem).notes.get('n99').evidence[0];
  assert.equal(e99.start, '관측\n\n'.length); assert.equal(e99.end, e99.start + 4);
}

// 6. Urtzi.exe runs the same file in Chakra without Node: follow works there too.
{
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', 'text-address.js'), 'utf8'), ctx);
  const edited = OLD.replace('있습니다. 셋째', '있었습니다. 셋째'), [s, e] = span(OLD, '둘째 문장은 여기에 있습니다');
  const f = JSON.parse(ctx.UrtziAddress.call('follow', JSON.stringify({ plain: edited, start: s, end: e, quote: OLD.slice(s, e) })));
  assert.equal(f.status, 'approximate'); assert.equal(edited.slice(f.start, f.end), '둘째 문장은 여기에 있었습니다');
}

// 7. MCP: urtzi_resolve follows with old_path or before/after.
function mcp(calls) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(ROOT, 'mcp', 'urtzi-mcp.js'), '--root', work], { stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '', id = 0; const out = [];
    p.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) out.push(JSON.parse(line)); }
      if (out.length === calls.length + 1) { p.stdin.end(); resolve(out); }
    });
    p.on('error', reject);
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: id++, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
    for (const c of calls) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: id++, method: 'tools/call', params: { name: c[0], arguments: c[1] } }) + '\n');
  });
}
const a = run('address', oldFile, '--find', '둘째 문장은 여기에 있습니다');
mcp([['urtzi_resolve', { path: 'report.html', address: a.address, old_path: 'old.html' }],
  ['urtzi_resolve', { path: 'report.html', address: a.address, quote: a.text, before: a.context.before, after: a.context.after }],
  ['urtzi_resolve', { path: 'report.html', address: a.address }]]).then((out) => {
  const sc = (i) => out[i].result.structuredContent;
  assert.equal(sc(1).status, 'approximate'); assert.equal(sc(1).by, 'diff');
  assert.equal(sc(2).status, 'approximate'); assert.equal(sc(2).by, 'context');
  assert.equal(sc(3).status, 'changed');
  console.log('PASS follow: diff map, context, approximate and lost, resolve options, CLI --old/--before/--after, memory follow, Chakra bridge, MCP');
}).catch((e) => { console.error(e); process.exit(1); });
