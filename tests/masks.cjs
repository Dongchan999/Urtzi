'use strict';
// node tests/masks.cjs — character ranges the person hides from AI (cli/masks.js, docs/RULES.md §4):
// the masking itself, the person's commands, and that no hidden text leaves through any
// command-line or MCP output, including after the document is edited.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { spawnSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'cli', 'urtzi.js');
const Masks = require('../cli/masks.js');
const Rl = require('../cli/rules.js');

const run = (...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('urtzi ' + args.join(' ') + ' failed: ' + (r.stderr || r.stdout));
  return r.stdout;
};
const fails = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
const SECRETS = ['900101-1234567', '홍길동', 'hong@ex.com', '3억 2천만원', '420,000원'];
const leaks = (text) => SECRETS.some((s) => String(text).includes(s));
const noSecret = (text, what) => { for (const s of SECRETS) assert(!String(text).includes(s), what + ' leaked ' + JSON.stringify(s) + ':\n' + String(text).slice(0, 600)); };

// ---------------------------------------------------------------- the module
{
  const plain = '이름: 홍길동\n\t주소: 서울\n홍길동 끝';
  const spans = [{ start: 4, end: 7, grade: 'blocked' }];
  assert.equal(Masks.apply(plain, spans), '이름: ███\n\t주소: 서울\n홍길동 끝');
  assert.equal(Masks.apply(plain.slice(5, 12), spans, 5), '██\n\t주소:', 'a run is masked by its own offset');
  assert.equal(Masks.apply('가\n나\t다', [{ start: 0, end: 5 }]), '█\n█\t█', 'line breaks and tabs stay');
  const more = Masks.expand(spans, plain);
  assert.deepEqual(more.map((s) => [s.start, s.end]), [[4, 7], [16, 19]], 'every other place of the hidden text is hidden too');
  assert.deepEqual(Masks.merge([{ start: 0, end: 3, grade: 'sensitive' }, { start: 2, end: 5, grade: 'blocked' }]), [{ start: 0, end: 5, grade: 'blocked' }]);

  const sha = crypto.createHash('sha256').update(plain).digest('hex');
  const address = (text, s, e) => 'urtzi://' + sha.slice(0, 16) + '/' + s + '-' + e + '~' + Masks.sha256(text.slice(s, e)).slice(0, 8);
  const entry = { path: '/x', address: address(plain, 4, 7), grade: 'blocked' };
  assert.deepEqual(Masks.locate([entry], sha, plain), { ok: true, spans: [{ start: 4, end: 7, grade: 'blocked' }] });
  // edited after the range: same text at the same offsets
  assert.equal(Masks.locate([entry], 'f'.repeat(64), plain + ' 추가').ok, true);
  // edited before the range: found where it moved (all places that hold it)
  const moved = Masks.locate([entry], 'f'.repeat(64), '머리말\n' + plain);
  assert.deepEqual(moved.spans.map((s) => s.start), [8, 20]);
  // the hidden text is gone: the document is refused, not shown
  assert.equal(Masks.locate([entry], 'f'.repeat(64), '이름: 김철수').ok, false);
  // same file bytes but other text (the engine changed): refused
  assert.equal(Masks.locate([entry], sha, '다른 글이 들어 있음').ok, false);

  const pats = Masks.secrets('주민번호 900101-1234567 와\n홍 길동', [{ start: 5, end: 19 }, { start: 22, end: 26 }]);
  const out = { a: '번호는 900101-1234567', b: ['홍 길동', { c: '홍\n길동 씨' }], n: 3 };
  assert.equal(Masks.redact(out, pats), 3);
  assert.deepEqual(out, { a: '번호는 ██████████████', b: ['████', { c: '█\n██ 씨' }], n: 3 });
  assert.notEqual(Masks.fingerprint(sha, 'a'.repeat(64)), Masks.fingerprint(sha, 'b'.repeat(64)), 'the fingerprint is keyed');
}

// ---------------------------------------------------------------- rules.json
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-masks-'));
const docs = path.join(work, 'docs'), mem = path.join(work, 'mem'), rules = path.join(mem, 'rules.json');
fs.mkdirSync(docs); fs.mkdirSync(mem);
const txt = path.join(docs, '계약.txt'), html = path.join(docs, '회의.html'), book = path.join(docs, 'budget.xlsx'), other = path.join(docs, '메모.txt');
const TXT = '계약서\n\n상대방 홍길동의 주민번호는 900101-1234567 입니다.\n연락처는 따로 둡니다.\n확인: 900101-1234567.\n';
fs.writeFileSync(txt, TXT);
fs.writeFileSync(html, '<h1>회의 홍길동</h1><p>예산은 <b>3억 2천만원</b>이고, 담당자 메일은 <a href="mailto:hong@ex.com">hong@ex.com</a>입니다.</p><p>공개해도 되는 문장입니다.</p>');
fs.writeFileSync(other, '다른 파일에도 홍길동이라는 이름이 나옵니다.');
fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'budget.xlsx'), book);
try {
  run('rules', rules, 'init', '--root', docs);
  const r0 = JSON.parse(fs.readFileSync(rules, 'utf8'));
  r0.requireLease = false; fs.writeFileSync(rules, JSON.stringify(r0));

  // broken masks make the whole rules file unreadable (fail closed)
  const bad = (m) => { const f = path.join(work, 'bad.json'); fs.writeFileSync(f, JSON.stringify(Object.assign({}, r0, m))); assert.throws(() => Rl.read(f), /mask/); };
  bad({ masks: [{ path: txt, address: 'urtzi://0123456789abcdef/5-3~01234567', grade: 'blocked' }] });
  bad({ masks: [{ path: txt, address: 'urtzi://0123456789abcdef/3-5', grade: 'blocked' }] });
  bad({ masks: [{ path: docs + '/*.txt', address: 'urtzi://0123456789abcdef/3-5~01234567', grade: 'blocked' }] });
  bad({ masks: [{ path: txt, address: 'urtzi://0123456789abcdef/3-5~01234567', grade: 'public' }] });
  bad({ masks: [], maskKey: 'xyz' });

  // ---------------------------------------------------------------- the person's commands
  const before = JSON.parse(run('query', txt, '--find', '900101-1234567', '--rules', rules));
  assert.equal(before.count, 2, 'before masking an agent can find it');
  const m1 = JSON.parse(run('rules', rules, 'mask', txt, '--find', '900101-1234567', '--as', 'blocked'));
  assert.equal(m1.masked.length, 2); assert.equal(m1.total, 2);
  const start = TXT.indexOf('홍길동');
  run('rules', rules, 'mask', txt, start + '-' + (start + 3), '--as', 'sensitive', '--note', '상대방 이름');
  run('rules', rules, 'mask', html, '--find', '홍길동', '--as', 'sensitive');
  run('rules', rules, 'mask', html, '--find', '3억 2천만원');
  run('rules', rules, 'mask', html, '--find', 'hong@ex.com');
  const plainBook = JSON.parse(run('render', book)).text;
  assert(plainBook.includes('420,000원'));
  run('rules', rules, 'mask', book, '--find', '420,000원');
  const saved = JSON.parse(fs.readFileSync(rules, 'utf8'));
  assert(/^[0-9a-f]{64}$/.test(saved.maskKey), 'a key is made with the first mask');
  assert.equal(saved.masks.length, 7);
  assert.notEqual(fails('rules', rules, 'mask', txt, '5-3').status, 0, 'a backwards range is refused');
  assert.notEqual(fails('rules', rules, 'mask', txt, '--find', '없는 글').status, 0);
  const listed = JSON.parse(run('rules', rules, 'masks', txt));
  assert.equal(listed.found, true); assert.equal(listed.masks.length, 3);
  assert.equal(JSON.parse(run('rules', rules, 'check', txt)).masks, 3);
  assert.equal(JSON.parse(run('rules', rules, 'show')).masks, 7, 'show gives a count, not the ranges');

  // ---------------------------------------------------------------- command line with --rules
  const fileSha = crypto.createHash('sha256').update(fs.readFileSync(txt)).digest('hex');
  const rendered = JSON.parse(run('render', txt, '--rules', rules));
  noSecret(JSON.stringify(rendered), 'render');
  assert.equal(rendered.text.length, TXT.length, 'offsets keep their meaning');
  assert.equal(rendered.text, TXT.replace(/900101-1234567/g, '█'.repeat(14)).replace('홍길동', '███'));
  assert.equal(rendered.provenance.masked.ranges, 3);
  assert.notEqual(rendered.source.sha256, fileSha, 'the file hash is not shown (it would let a guess be checked)');
  for (const args of [['query', txt, '--find', '900101'], ['query', txt, '--region', '0,0,760,400'], ['query', txt, '--at', String(start)],
    ['outline', html], ['report', html], ['render', html, '--commands'], ['report', book], ['render', book],
    ['resolve', txt, 'urtzi://' + fileSha.slice(0, 16) + '/' + start + '-' + (start + 3)],
    ['address', txt, '--range', start + '-' + (start + 3)], ['address', txt, '--range', '0-' + TXT.length], ['address', html, '--find', '회의'],
    ['open', txt + '#urtzi://' + fileSha.slice(0, 16) + '/' + start + '-' + (start + 3)]]) {
    const out = run(...args, '--rules', rules);
    noSecret(out, args.slice(0, 2).join(' '));
  }
  assert.equal(JSON.parse(run('query', txt, '--find', '900101', '--rules', rules)).count, 0, 'find cannot test a guess');
  // an address of a hidden range is made from the hidden text (█), names nothing, and opens again with the same rules
  const made = JSON.parse(run('address', txt, '--range', start + '-' + (start + 3), '--rules', rules));
  assert.equal(made.text, '███');
  assert.equal(JSON.parse(run('open', made.link, '--rules', rules)).status, 'exact', 'an address made under the rules opens under them');
  assert.notEqual(fails('address', txt, '--find', '홍길동', '--rules', rules).status, 0, 'address --find cannot test a guess');
  assert.equal(JSON.parse(run('resolve', txt, 'urtzi://' + fileSha.slice(0, 16) + '/' + start + '-' + (start + 3), '--quote', '홍길동', '--rules', rules)).status !== 'exact', true);
  const s1 = run('search', docs, '이름이', '--rules', rules);
  noSecret(s1, 'search');
  assert(JSON.parse(s1).files[0].snippets[0].text.includes('███'), 'the same words in another file are covered by the last net');
  // ...but not when the caller typed them: hiding its own words would confirm the guess
  const s2 = JSON.parse(run('search', docs, '홍길동', '--rules', rules));
  assert.deepEqual(s2.files.map((f) => f.name), ['메모.txt'], 'a masked file is not found by its hidden words');
  assert(s2.files[0].snippets[0].text.includes('홍길동'), 'no confirmation through the net');
  const quoted = JSON.parse(run('resolve', txt, 'urtzi://' + fileSha.slice(0, 16) + '/' + start + '-' + (start + 3), '--quote', '홍길동', '--rules', rules));
  assert.notEqual(quoted.status, 'exact'); noSecret(JSON.stringify(quoted).replace(/홍길동/g, ''), 'resolve with a guessed quote');
  assert(JSON.parse(run('render', txt)).text.includes('900101-1234567'), 'without --rules the person sees everything');
  // the masking itself, without the last net: everything made from the reading text is clean
  // (a link address is not reading text; only the net covers it)
  {
    const cli = require('../cli/urtzi.js');
    for (const f of [txt, html, book]) {
      const lay = cli.render(cli.guarded(cli.readSource(f), f, rules), { width: 300, readingWidth: 300, commands: true });
      const made = [lay.out, cli.outline(lay), cli.report(lay, { sentences: 30 }), cli.query(lay, { region: [0, 0, 300, 2000] })];
      for (const o of made) if (Array.isArray(o.links)) for (const l of o.links) delete l.href;
      noSecret(JSON.stringify(made), 'masking of ' + path.basename(f));
    }
  }

  // ---------------------------------------------------------------- MCP server
  const child = spawn(process.env.URTZI_MCP_EXE || process.execPath, [...(process.env.URTZI_MCP_EXE ? [] : [path.join(ROOT, 'mcp', 'urtzi-mcp.js')]), '--root', docs, '--memory', mem], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', nextId = 1; const waiting = new Map(), lines = [];
  child.stdout.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); lines.push(line); const msg = JSON.parse(line); const w = waiting.get(msg.id); if (w) { waiting.delete(msg.id); w(msg); } } });
  const given = new Set();
  const call = (method, params) => new Promise((res) => { const id = nextId++; waiting.set(id, res); if (leaks(JSON.stringify(params || {}))) given.add(id); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const tool = async (name, args) => (await call('tools/call', { name, arguments: args })).result;
  (async () => {
    await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
    const info = (await tool('urtzi_info', {})).structuredContent;
    assert.equal(info.rules.masks, 7);
    noSecret(JSON.stringify(info), 'info'); assert(!JSON.stringify(info).includes(saved.masks[0].address), 'info gives no mask addresses');

    const r = (await tool('urtzi_render', { path: '계약.txt', includeText: true })).structuredContent;
    assert.equal(r.text.length, TXT.length); assert.equal(r.provenance.masked.ranges, 3);
    assert.deepEqual(r.session.taint, [], 'reading the rest of a document with hidden ranges does not mark the session');
    const note = await tool('urtzi_outline', { path: '회의.html' });
    assert(/hid 3 range/.test(note.content[1].text), 'the result says ranges are hidden');
    const anyCell = await tool('urtzi_sheet', { path: 'budget.xlsx' });
    assert.equal(anyCell.isError, true); assert(/hid ranges/.test(anyCell.content[0].text));
    for (const [name, args] of [
      ['urtzi_query', { path: '계약.txt', find: '900101' }], ['urtzi_query', { path: '계약.txt', region: [0, 0, 760, 500] }],
      ['urtzi_query', { path: '회의.html', find: '홍' }], ['urtzi_outline', { path: '회의.html' }], ['urtzi_report', { path: '회의.html', sentences: 30 }],
      ['urtzi_report', { path: 'budget.xlsx' }], ['urtzi_render', { path: 'budget.xlsx', includeText: true }],
      ['urtzi_resolve', { path: '계약.txt', address: 'urtzi://' + fileSha.slice(0, 16) + '/' + start + '-' + (start + 3), quote: '홍길동' }],
      ['urtzi_search', { query: '900101-1234567' }], ['urtzi_search', { query: '입니다' }], ['urtzi_search', { query: '이름이' }],
    ]) { const res = await tool(name, args); assert.equal(res.isError, false, name + ': ' + res.content[0].text); }
    assert.equal((await tool('urtzi_query', { path: '계약.txt', find: '900101' })).structuredContent.count, 0);

    // a note proposed now cites masked text only
    const hit = (await tool('urtzi_query', { path: '계약.txt', find: '주민번호는' })).structuredContent.hits[0];
    const wide = hit.address.replace(/\/\d+-\d+~.*$/, '') + '/' + hit.start + '-' + (hit.start + 20);
    const at = (await tool('urtzi_resolve', { path: '계약.txt', address: wide })).structuredContent;
    const addr = (await tool('urtzi_address', { path: '계약.txt', start: hit.start, end: hit.start + 20 })).structuredContent;
    assert(addr.text.includes('█') && addr.link.startsWith('계약.txt#urtzi://'), 'urtzi_address gives the hidden text as █');
    assert.equal((await tool('urtzi_resolve', { path: '계약.txt', address: addr.address })).structuredContent.status, 'exact');
    assert.equal((await tool('urtzi_address', { path: '계약.txt', find: '900101-1234567' })).isError, true, 'urtzi_address find cannot test a guess');
    assert.equal((await tool('urtzi_address', { path: '계약.txt', find: '주민번호는' })).isError, false);
    const p = await tool('urtzi_memory_propose', { text: '상대방 번호가 적혀 있다', evidence: [{ path: '계약.txt', address: at.address }] });
    assert.equal(p.isError, false, p.content[0].text);
    assert((await tool('urtzi_memory_search', { query: '상대방' })).structuredContent.notes[0].evidence[0].quote.includes('█'));
    assert.equal((await tool('urtzi_memory_check', {})).isError, false);

    // a note made before the person masked: its quote is not shown
    fs.writeFileSync(other, '다른 파일에도 홍길동이라는 이름이 나옵니다. 비밀번호 힌트는 고양이.');
    const old = (await tool('urtzi_query', { path: '메모.txt', find: '힌트는 고양이' })).structuredContent.hits[0];
    assert.equal((await tool('urtzi_memory_propose', { text: '힌트 메모', evidence: [{ path: '메모.txt', address: old.address }] })).isError, false);
    run('rules', rules, 'mask', other, '--find', '고양이');
    const found = (await tool('urtzi_memory_search', { query: '힌트' })).structuredContent.notes.find((n) => n.text === '힌트 메모');
    assert.equal(found.evidence[0].quoteHidden, true); assert(!found.evidence[0].quote.includes('고양이'));
    // ...nor the text around it, nor its address (its check value would let a guess be tested)
    assert.equal(found.evidence[0].address, undefined); assert.equal(found.evidence[0].addressHidden, true);
    assert(!/[가-힣]/.test(found.evidence[0].before + found.evidence[0].after), 'the text around an old quote is hidden too');
    const checked = (await tool('urtzi_memory_check', {})).structuredContent.results.find((n) => n.id === found.id);
    assert.equal(checked.evidence[0].address, undefined); assert.equal(checked.evidence[0].file, undefined);

    // the hidden text cannot come back through text the agent hands in either
    // ...but text the agent hands in comes back as it was: hiding it would confirm a guess
    const echo = await tool('urtzi_render', { text: '되돌려 보기: 900101-1234567', includeText: true });
    assert(echo.structuredContent.text.includes('900101-1234567'), 'no confirmation through the net');
    const guess = (await tool('urtzi_evidence', { path: '계약.txt', answer: '주민번호는 900101-1234567 입니다.' })).structuredContent;
    assert.notEqual(guess.sentences[0].status, 'supported', 'a guess is checked against the hidden text, never the real one');
    assert(JSON.stringify(guess).includes('900101-1234567'), 'the guess comes back unchanged');

    // edits: after the range → still masked; the hidden text removed → the whole file is refused
    fs.appendFileSync(txt, '덧붙인 줄\n');
    const after = (await tool('urtzi_render', { path: '계약.txt', includeText: true })).structuredContent;
    assert.equal(after.provenance.masked.ranges, 3);
    fs.writeFileSync(txt, '머리말\n' + TXT);
    assert.equal((await tool('urtzi_render', { path: '계약.txt', includeText: true })).structuredContent.provenance.masked.ranges, 3, 'moved ranges are found');
    fs.writeFileSync(txt, TXT.replace('홍길동', '김철수').replace(/900101-1234567/g, '(지움)'));
    const gone = await tool('urtzi_render', { path: '계약.txt', includeText: true });
    assert.equal(gone.isError, true); assert(/could not be found again/.test(gone.content[0].text));
    const searchAfter = (await tool('urtzi_search', { query: '김철수' })).structuredContent;
    assert.equal(searchAfter.matched, 0, 'a file whose ranges are lost is not searched'); assert(searchAfter.skipped.unreadable >= 1);

    // the person unmasks: readable again
    run('rules', rules, 'unmask', txt, 'all');
    assert.equal((await tool('urtzi_render', { path: '계약.txt' })).isError, false);

    // answers to calls whose own arguments held a secret may hand those words back
    lines.forEach((line) => { if (!given.has(JSON.parse(line).id)) noSecret(line, 'an MCP message'); });
    child.stdin.end();
    console.log('PASS masks: ranges hidden with offsets kept, every place of the text, keyed fingerprint, person-only commands, CLI --rules and every MCP tool leak nothing, edits found or refused, old quotes hidden');
    fs.rmSync(work, { recursive: true, force: true });
  })().catch((e) => { console.error(e); child.kill(); fs.rmSync(work, { recursive: true, force: true }); process.exit(1); });
} catch (e) { fs.rmSync(work, { recursive: true, force: true }); throw e; }
