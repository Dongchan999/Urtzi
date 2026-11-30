'use strict';
// node tests/planner.cjs — schedule, tasks and reminders (engine/planner.js, cli/plan.js),
// the MCP plan tools and folder search (urtzi_search).
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const { execFileSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'cli', 'urtzi.js');
const P = require(path.join(ROOT, 'engine', 'planner.js'));
const Plan = require(path.join(ROOT, 'cli', 'plan.js'));
const run = (...args) => JSON.parse(execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8' }));

// 1. reading times as text (2026-11-30 is a Monday)
const T = '2026-11-30';
const cases = {
  '2026-12-03': '2026-12-03', '2026-12-03 15:00': '2026-12-03T15:00', '2026-12-03T09:05': '2026-12-03T09:05',
  '2026. 12. 3. 오후 3시': '2026-12-03T15:00', '2026년 12월 3일 저녁 7시 30분': '2026-12-03T19:30',
  '12월 3일 15:30': '2026-12-03T15:30', '1월 5일': '2027-01-05', '11월 29일': '2027-11-29', '11월 30일': '2026-11-30',
  '내일 오전 10시': '2026-12-01T10:00', '모레': '2026-12-02', '오늘 오후 12시': '2026-11-30T12:00', '내일 오전 12시': '2026-12-01T00:00',
  '다음 주 월요일': '2026-12-07', '다음주 금 오후 2시 반': '2026-12-11T14:30', '이번 주 일요일': '2026-12-06', '다다음 주 수요일': '2026-12-16',
  '2026-02-29': null, '2028-02-29': '2028-02-29', '2026-12-03 25:00': null, '언젠가': null, '': null, '내일 오후 25시': null,
};
for (const [k, v] of Object.entries(cases)) assert.equal(P.parseWhen(k, T), v, k);
assert.equal(P.weekday('2026-11-30'), '월');

// 2. checking fields
assert.throws(() => P.clean({ title: '회의' }), /an event needs start/);
assert.throws(() => P.clean({ title: ' ', start: '2026-12-03' }), /title is empty/);
assert.throws(() => P.clean({ title: 'x', start: '2026-12-03', end: '2026-12-02' }), /end is before start/);
assert.throws(() => P.clean({ title: 'x', start: '2026-12-03', remind: [1, 2, 3, 4, 5, 6] }), /at most 5/);
assert.throws(() => P.clean({ title: 'x', start: '2026-12-03', remind: [-1] }), /minutes before/);
assert.throws(() => P.clean({ title: 'x', kind: 'party', start: '2026-12-03' }), /kind/);
assert.deepEqual(P.clean({ title: 'x', start: '2026-12-03', remind: [10, 60, 10] }).remind, [60, 10]);
assert.equal(P.clean({ title: '할 일', kind: 'task' }).start, null);

// 3. the log through the command line; the person's actions
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-plan-'));
const mem = path.join(work, 'memory'), docs = path.join(work, 'docs');
fs.mkdirSync(docs);
let clock = 0;
const now = () => '2026-11-30T01:00:' + String(clock++).padStart(2, '0') + '.000Z';
const meeting = Plan.add(mem, { title: '회의', start: '2026-12-03 15:00', place: '본관 2층' }, { by: 'human', today: T, now });
assert.equal(meeting.id, 'p1'); assert.equal(meeting.status, 'confirmed'); assert.deepEqual(meeting.reminders, ['2026-12-03T14:50']);
const task = Plan.add(mem, { kind: 'task', title: '자료 제출', start: '내일' }, { by: 'human', today: T, now });
assert.equal(task.start, '2026-12-01'); assert.deepEqual(task.reminders, ['2026-12-01T09:00']);
const ai = Plan.add(mem, { title: '병원 예약', start: '2026-12-02T10:00', remind: [60, 1440] }, { by: 'ai', agent: 'Claude', today: T, now });
assert.equal(ai.status, 'proposed'); assert.deepEqual(ai.reminders, ['2026-12-01T10:00', '2026-12-02T09:00']);
const undated = Plan.add(mem, { kind: 'task', title: '책 반납' }, { by: 'human', today: T, now });
assert.throws(() => Plan.add(mem, { title: '모름', start: '언젠가' }, { by: 'ai', today: T }), /could not read/);
// reminders only for confirmed items, each once
let items = Plan.load(mem).items;
assert.deepEqual(P.due(items, '2026-12-02T10:00').map((d) => d.id), ['p2']);
assert.equal(run('plan', mem, 'confirm', 'p3').status, 'confirmed');
items = Plan.load(mem).items;
assert.deepEqual(P.due(items, '2026-12-02T10:00').map((d) => d.when), ['2026-12-01T09:00', '2026-12-01T10:00', '2026-12-02T09:00']);
assert.deepEqual(P.due(items, '2026-12-02T10:00', '2026-12-01T09:30').map((d) => d.id), ['p3', 'p3']);
Plan.markNotified(mem, 'p2', '2026-12-01T09:00', 'app', now);
assert.deepEqual(P.due(Plan.load(mem).items, '2026-12-02T10:00').map((d) => d.id), ['p3', 'p3']);
assert.deepEqual(P.upcoming(Plan.load(mem).items, '2026-12-02T10:00', 7).map((d) => d.when), ['2026-12-03T14:50']);
assert.equal(run('plan', mem, 'done', 'p2').status, 'done');
assert.equal(run('plan', mem, 'undone', 'p2').status, 'confirmed');
assert.equal(run('plan', mem, 'done', 'p2').status, 'done');
assert.equal(run('plan', mem, 'edit', 'p1', '--start', '2026-12-04 16:00', '--remind', '30').start, '2026-12-04T16:00');
assert.deepEqual(P.reminderTimes(P.find(Plan.load(mem).items, 'p1')), ['2026-12-04T15:30']);
assert.equal(run('plan', mem, 'cancel', 'p3', '--reason', '변경').status, 'cancelled');
assert.equal(P.due(Plan.load(mem).items, '2026-12-03T00:00').length, 0, 'done and cancelled items stay quiet');
// agenda
const ag = P.agenda(Plan.load(mem).items, '2026-12-04T08:00', 7);
assert.deepEqual(ag.today.map((i) => i.id), ['p1']); assert.deepEqual(ag.undated.map((i) => i.id), [undated.id]);
const list = run('plan', mem, 'list', '--now', '2026-12-04T08:00', '--all');
assert.equal(list.matched, 4); assert.deepEqual(list.today, ['p1']);
assert.equal(run('plan', mem, 'list', '--query', '회의', '--now', '2026-12-04T08:00').items[0].title, '회의');
assert.equal(run('plan', mem, 'list', '--from', '2026-12-04', '--to', '2026-12-31', '--now', T + 'T00:00').matched, 1);
// broken lines do not hide the rest; the lock is gone afterwards
fs.appendFileSync(Plan.logPath(mem), '{broken\n');
assert.equal(Plan.load(mem).items.length, 4); assert.equal(Plan.load(mem).problems.length, 1);
assert(!fs.existsSync(Plan.logPath(mem) + '.lock'));

// 4. candidates from a document (reader worker dates)
const R = require(path.join(ROOT, 'engine', 'reader-worker.js'));
const text = '회의 안내\n다음 회의는 2026년 12월 3일 오후 3시에 본관 2층에서 열립니다. 자료는 12월 1일까지 제출해 주세요. 작년 회의는 2025년 11월 5일이었습니다.';
const cand = P.candidates(R.report(text), text, T);
assert.deepEqual(cand.map((c) => c.start), ['2025-11-05', '2026-12-01', '2026-12-03T15:00']);
assert.equal(cand[2].title, '다음 회의는 2026년 12월 3일 오후 3시에 본관 2층에서 열립니다.');
assert.equal(text.slice(cand[2].from.start, cand[2].from.end), cand[2].title);
const twoEvents = '접수는 2026년 12월 3일입니다. 면담도 2026년 12월 3일입니다.';
assert.equal(P.candidates(R.report(twoEvents), twoEvents, T).length, 2);
const twoTimes = '접수는 2026년 12월 3일 오전 9시, 면담은 2026년 12월 4일 오후 3시입니다.';
assert.deepEqual(P.candidates(R.report(twoTimes), twoTimes, T).map(c=>c.start), ['2026-12-03T09:00','2026-12-04T15:00']);
const longText = '안내 '.repeat(400) + '마감은 2026년 12월 3일입니다.';
const longCandidate = P.candidates(R.report(longText), longText, T)[0];
assert(longCandidate.quote.includes('2026년 12월 3일'));
assert.equal(longCandidate.quote,longText.slice(longCandidate.from.start,longCandidate.from.end));
assert.equal(cand[0].past, true);

// 5. pages: escaped, deterministic, links only urtzi:plan*
const evil = path.join(work, 'evil');
Plan.add(evil, { title: '<script>x</script>', start: '2026-12-03', note: '"q"' }, { by: 'ai', today: T, now });
const page = P.pageHtml(fs.readFileSync(Plan.logPath(evil), 'utf8'), { now: '2026-11-30T09:00', document: true });
assert(!page.includes('<script>') && page.includes('&lt;script&gt;'));
assert.equal(page, P.pageHtml(fs.readFileSync(Plan.logPath(evil), 'utf8'), { now: '2026-11-30T09:00', document: true }));
assert(page.includes('urtzi:plan-do?id=p1&amp;act=confirm'));
const withCands = P.pageHtml('', { now: '2026-11-30T09:00', document: '공지.html', candidates: cand });
assert(withCands.includes('공지.html에서 찾은 날짜') && withCands.includes('urtzi:plan-pick?i=2&amp;kind=event') && withCands.includes('지난 날짜'));
const today = P.todayHtml(fs.readFileSync(Plan.logPath(mem), 'utf8').split('\n').filter((l) => !l.startsWith('{broken')).join('\n'), { now: '2026-12-04T08:00' });
assert(today.html.includes('회의') && today.html.includes('12월 4일 금요일') && today.style.length > 0);
assert(P.todayHtml('', { now: '2026-12-04T08:00' }).html.includes('오늘 일정과 할 일이 없습니다'));
// no host globals: runs in a bare context as the app runs it
const sandbox = {}; vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', 'planner.js'), 'utf8'), sandbox);
assert.equal(sandbox.UrtziPlan.parseWhen('내일', T), '2026-12-01');

// 6. MCP: propose stays proposed; list; lease rules; search with grades
fs.writeFileSync(path.join(docs, 'notice.html'), '<h1>공지</h1><p>' + text.replace(/\n/g, '</p><p>') + '</p>');
fs.writeFileSync(path.join(docs, 'other.txt'), '회의록 없음. 다른 이야기.');
fs.mkdirSync(path.join(docs, 'private')); fs.writeFileSync(path.join(docs, 'private', 'diary.txt'), '비밀 회의 일기');
fs.mkdirSync(path.join(docs, '.hidden')); fs.writeFileSync(path.join(docs, '.hidden', 'x.txt'), '회의 숨김');
const mem2 = path.join(work, 'mem2');
function server(extra) {
  const p = spawn(process.execPath, [path.join(ROOT, 'mcp', 'urtzi-mcp.js'), '--root', docs, '--memory', mem2].concat(extra || []), { stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', id = 0; const waiting = new Map();
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } } });
  const ask = (method, params) => new Promise((res) => { const n = ++id; waiting.set(n, res); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  return { ask, tool: async (name, args) => (await ask('tools/call', { name, arguments: args })).result, close: () => p.stdin.end() };
}
(async () => {
  const s = server();
  await s.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  const names = (await s.ask('tools/list')).result.tools.map((t) => t.name);
  for (const n of ['urtzi_plan_propose', 'urtzi_plan_list', 'urtzi_search']) assert(names.includes(n), n);
  const hit = (await s.tool('urtzi_search', { query: '회의 본관' })).structuredContent;
  assert.equal(hit.matched, 1); assert.equal(hit.files[0].path, 'notice.html');
  const addr = hit.files[0].snippets[0].address;
  assert.equal((await s.tool('urtzi_resolve', { path: 'notice.html', address: addr })).structuredContent.status, 'exact');
  assert.deepEqual((await s.tool('urtzi_search', { query: '회의' })).structuredContent.files.map((f) => f.path).sort(), ['notice.html', 'other.txt', path.join('private', 'diary.txt')].sort());
  const p = await s.tool('urtzi_plan_propose', { title: '회의', start: '2026-12-03T15:00', place: '본관 2층', evidence: [{ path: 'notice.html', address: addr }], agent: 'test' });
  assert.equal(p.isError, false, p.content[0].text);
  assert.equal(p.structuredContent.status, 'proposed'); assert.equal(p.structuredContent.evidence[0].quote, '회의');
  const bad = await s.tool('urtzi_plan_propose', { title: '근거 틀림', start: '내일', evidence: [{ path: 'notice.html', address: addr.replace(/~.*/, '~00000000') }] });
  assert.equal(bad.isError, true);
  assert.equal((await s.tool('urtzi_plan_propose', { title: 'x', start: '2026-12-03', confirm: true })).isError, true, 'no extra arguments');
  const l = (await s.tool('urtzi_plan_list', {})).structuredContent;
  assert.equal(l.counts.proposed, 1); assert.equal(l.items[0].title, '회의');
  s.close();
  // with a rules file: blocked files leave search, sensitive hits mark the session, proposals need the lease
  const Rl = require(path.join(ROOT, 'cli', 'rules.js'));
  Rl.write(path.join(mem2, 'rules.json'), Object.assign(Rl.empty(docs), { grades: [{ path: 'private/', grade: 'blocked' }, { path: 'other.txt', grade: 'sensitive' }] }));
  const s2 = server();
  await s2.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  const h2 = (await s2.tool('urtzi_search', { query: '회의' })).structuredContent;
  assert.deepEqual(h2.files.map((f) => f.path).sort(), ['notice.html', 'other.txt']); assert.equal(h2.skipped.blocked, 1);
  assert(h2.session.taint.includes('sensitive'));
  const refused = await s2.tool('urtzi_plan_propose', { title: '임대 없음', start: '2026-12-05' });
  assert.equal(refused.isError, true); assert(/memory\.propose/.test(refused.content[0].text));
  s2.close();
  // command-line search
  assert.equal(run('search', docs, '본관').files[0].name, 'notice.html');
  fs.rmSync(work, { recursive: true, force: true });
  console.log('PASS planner: times as text (Korean words, weekdays, years), fields, person-only decisions, reminders once and only when confirmed, agenda, candidates from documents, pages escaped, no host globals, MCP propose/list/leases, folder search with grades');
})().catch((e) => { console.error(e); process.exit(1); });
