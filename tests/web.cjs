'use strict';
// node tests/web.cjs — static web reading: guards (scheme, private addresses, redirects,
// size, time, type), charsets, preparation (no scripts, absolute links, main content),
// and the command line reading a page end to end. Uses a local server only.
const assert = require('assert').strict;
const http = require('http'), path = require('path');
const { spawn } = require('child_process');
const W = require('../cli/web.js');
const ROOT = path.join(__dirname, '..');

const PAGE = '<!doctype html><html><head><meta charset="utf-8"><title> 회의  안내 </title><style>p{margin:4px}</style>' +
  '<script>document.write("나쁜 글")</script></head><body><nav>메뉴 메뉴 메뉴</nav><main><h1>회의 안내</h1>' +
  '<p onclick="steal()">다음 회의는 2026년 12월 3일 오후 3시에 열립니다. 예산 12억 원을 논의합니다. ' + '회의 자료는 미리 읽어 주세요. '.repeat(8) + '</p>' +
  '<p><a href="/next?a=1&amp;b=2">다음 글</a> <a href="javascript:alert(1)">나쁜 링크</a></p></main></body></html>';
const server = http.createServer((req, res) => {
  const send = (status, type, body, headers) => { res.writeHead(status, Object.assign({ 'content-type': type }, headers || {})); res.end(body); };
  if (req.url === '/page') send(200, 'text/html; charset=utf-8', PAGE);
  else if (req.url === '/euckr') send(200, 'text/html', Buffer.concat([Buffer.from('<html><head><meta charset="euc-kr"></head><body><p>'), Buffer.from([0xC7, 0xD1, 0xB1, 0xDB]), Buffer.from('</p></body></html>')]));
  else if (req.url === '/shell') send(200, 'text/html; charset=utf-8', '<html><head><title>앱</title><script type="application/ld+json">{"@type":"Article","headline":"데이터 속 제목","articleBody":"스크립트가 그리는 페이지의 본문은 데이터 안에 있습니다."}</script></head><body><div id="root"></div><script src="a.js"></script></body></html>');
  else if (req.url === '/empty') send(200, 'text/html; charset=utf-8', '<html><body><div id="app"></div><script src="a.js"></script></body></html>');
  else if (req.url === '/plain') send(200, 'text/plain; charset=utf-8', '그냥 글\n둘째 줄');
  else if (req.url === '/redirect') send(302, 'text/html', '', { location: '/page' });
  else if (req.url === '/loop') send(302, 'text/html', '', { location: '/loop' });
  else if (req.url === '/big') send(200, 'text/html', Buffer.alloc(4 * 1024 * 1024, 'a'));
  else if (req.url === '/pdf') send(200, 'application/pdf', '%PDF');
  else if (req.url === '/slow') { /* never answers */ }
  else send(404, 'text/html', 'no');
});
const run = (args, env) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(ROOT, 'cli', 'urtzi.js'), ...args], { env: Object.assign({}, process.env, env || {}) });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('exit', (code) => resolve({ code, out, err }));
});

server.listen(0, '127.0.0.1', async () => {
  const base = 'http://127.0.0.1:' + server.address().port;
  const local = { allowPrivate: true };
  try {
    // 1. guards
    assert.throws(() => W.checkUrl('file:///etc/passwd'), /only http and https/);
    assert.throws(() => W.checkUrl('https://me:pw@example.com/'), /user name or password/);
    assert.throws(() => W.checkUrl('not a url'), /not a web address/);
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.0.10', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1'])
      assert(W.privateAddress(ip), 'private: ' + ip);
    for (const ip of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert(!W.privateAddress(ip), 'public: ' + ip);
    await assert.rejects(W.fetchPage(base + '/page'), /private or local network/, 'the local server itself is refused without allowPrivate');
    const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];
    await assert.rejects(W.fetchPage('http://intranet.test/', { lookup: async () => [{ address: '10.0.0.5', family: 4 }] }), /private/);
    // a public page that redirects into the private network is stopped at the next hop
    const hop = async (url) => url.startsWith('http://public.test') ? { status: 302, headers: new Map([['location', 'http://127.0.0.1/admin']]), ok: false } : assert.fail('must not reach ' + url);
    await assert.rejects(W.fetchPage('http://public.test/', { lookup: publicDns, fetch: hop }), /private or local network/);
    const requested = [];
    await assert.rejects(W.fetchPage('https://first.test/', {
      lookup: publicDns,
      fetch: async url => { requested.push(url); return new Response(null, { status: 302, headers: { location: 'https://second.test/' } }); },
      allowRedirect: next => { assert.equal(next.hostname, 'second.test'); throw new Error('declined'); }
    }), /declined/);
    assert.deepEqual(requested, ['https://first.test/'], 'ask before contacting the next site');
    // 2. pages, redirects, charsets, limits
    const page = await W.fetchPage(base + '/redirect', local);
    assert.equal(page.url, base + '/page'); assert.equal(page.type, 'html'); assert(page.text.includes('회의 안내'));
    assert.equal((await W.fetchPage(base + '/euckr', local)).text.includes('한글'), true, 'EUC-KR from <meta charset>');
    assert.equal((await W.fetchPage(base + '/plain', local)).type, 'txt');
    await assert.rejects(W.fetchPage(base + '/loop', local), /too many redirects/);
    await assert.rejects(W.fetchPage(base + '/big', local), /larger than 3 MB/);
    await assert.rejects(W.fetchPage(base + '/pdf', local), /not a web page \(application\/pdf\)/);
    await assert.rejects(W.fetchPage(base + '/missing', local), /HTTP 404/);
    await assert.rejects(W.fetchPage(base + '/slow', Object.assign({ timeoutMs: 300 }, local)), /longer than 0.3 seconds/);
    // 3. preparation
    const src = W.sourceFromPage(page, 'auto');
    assert.equal(src.origin, 'web'); assert.equal(src.web.scope, 'main'); assert.equal(src.web.title, '회의 안내');
    assert(!src.text.includes('<script') && !src.text.includes('나쁜 글') && !/onclick/i.test(src.text), 'no scripts, no handlers');
    assert(!src.text.includes('메뉴 메뉴'), 'navigation outside <main> left out');
    assert(src.text.includes('href="' + base + '/next?a=1&amp;b=2"') && src.text.includes('href="#"'), 'links absolute, javascript: links dropped');
    assert(src.text.includes('<style>p{margin:4px}</style>'), 'page styles kept');
    assert(W.sourceFromPage(page, 'page').text.includes('메뉴 메뉴'), 'scope page keeps everything');
    // 4. command line, end to end
    const env = { URTZI_TEST_ALLOW_PRIVATE: '1' };
    const ol = JSON.parse((await run(['outline', base + '/page'], env)).out);
    assert.equal(ol.provenance.origin, 'web'); assert.equal(ol.provenance.url, base + '/page'); assert.equal(ol.provenance.scope, 'main');
    assert.equal(ol.items[0].text, '회의 안내'); assert.equal(ol.links[0].href, base + '/next?a=1&b=2');
    const rep = JSON.parse((await run(['report', base + '/page'], env)).out);
    assert.equal(rep.schema, 'urtzi.report/1'); assert(rep.dates.some((d) => d.iso === '2026-12-03')); assert(rep.figures.some((f) => f.text === '12억 원'));
    const back = JSON.parse((await run(['resolve', base + '/page', rep.sentences[0].address], env)).out);
    assert.equal(back.status, 'exact', 'an address made from a web page resolves against the same page');
    const refused = await run(['render', base + '/page']);
    assert.equal(refused.code, 4); assert(/private or local network/.test(refused.err));
    // 5. the MCP server: web.fetch leases per site, redirects to other sites, sensitive sessions, cache
    const fs = require('fs'), os = require('os');
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-webmcp-'));
    const docs = path.join(work, 'docs'), mem = path.join(work, 'mem');
    fs.mkdirSync(docs); fs.mkdirSync(mem);
    fs.writeFileSync(path.join(docs, 'secret.html'), '<p>비밀</p>');
    const rules = { schema: 'urtzi.rules/1', root: docs, requireLease: false, grades: [{ path: 'secret.html', grade: 'sensitive' }], leases: [] };
    const writeRules = () => fs.writeFileSync(path.join(mem, 'rules.json'), JSON.stringify(rules));
    writeRules();
    const child = spawn(process.env.URTZI_MCP_EXE || process.execPath, [...(process.env.URTZI_MCP_EXE ? [] : [path.join(ROOT, 'mcp', 'urtzi-mcp.js')]), '--root', docs, '--memory', mem],
      { env: Object.assign({}, process.env, { URTZI_TEST_ALLOW_PRIVATE: '1' }), stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '', nextId = 1; const waiting = new Map();
    child.stdout.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } } });
    const call = (method, params) => new Promise((res) => { const id = nextId++; waiting.set(id, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    const tool = async (name, args) => (await call('tools/call', { name, arguments: args })).result;
    await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
    let r = await tool('urtzi_web_read', { url: base + '/page' });
    assert.equal(r.isError, true); assert(/no active lease for web.fetch/.test(r.content[0].text), 'requireLease:false does not open the web');
    rules.leases = [{ id: 'l1', action: 'web.fetch', scope: 'example.org', until: new Date(Date.now() + 3600e3).toISOString() }]; writeRules();
    r = await tool('urtzi_web_read', { url: base + '/page' });
    assert.equal(r.isError, true); assert(/outside every web.fetch lease scope/.test(r.content[0].text), 'site scope');
    rules.leases[0].scope = '127.0.0.*'; writeRules();
    r = await tool('urtzi_web_read', { url: base + '/page' });
    assert.equal(r.isError, false, r.content[0].text);
    assert.equal(r.structuredContent.schema, 'urtzi.report/1'); assert.equal(r.structuredContent.provenance.origin, 'web');
    assert.deepEqual(r.structuredContent.session.taint, ['external']); assert(/the web page/.test(r.content[1].text));
    assert.equal(r.structuredContent.notice, undefined, 'an ordinary page has no notice');
    const sh = (await tool('urtzi_web_read', { url: base + '/shell', mode: 'text' })).structuredContent;
    assert.equal(sh.web.scope, 'data'); assert(sh.text.includes('데이터 속 제목') && sh.text.includes('본문은 데이터 안에'), sh.text); assert(/embedded in the page \(json-ld\)/.test(sh.notice));
    const em = (await tool('urtzi_web_read', { url: base + '/empty' })).structuredContent;
    assert(/static reading sees almost none/.test(em.notice)); assert.equal(em.web.shell.shell, true);
    const text = (await tool('urtzi_web_read', { url: base + '/page', mode: 'text', start: 0, length: 20 })).structuredContent;
    assert.equal(text.end, 20); assert(text.address.startsWith('urtzi://'));
    assert((await tool('urtzi_web_read', { url: base + '/page', mode: 'find', find: '예산' })).structuredContent.hits.length >= 1);
    assert.equal((await tool('urtzi_web_read', { url: base + '/page', mode: 'outline' })).structuredContent.items[0].text, '회의 안내');
    // once the session reads a sensitive file, nothing more goes out
    assert.equal((await tool('urtzi_render', { path: 'secret.html' })).isError, false);
    r = await tool('urtzi_web_read', { url: base + '/page' });
    assert.equal(r.isError, true); assert(/web reading is off for this session/.test(r.content[0].text));
    child.stdin.end(); await new Promise((res) => child.on('exit', res));
    fs.rmSync(work, { recursive: true, force: true });

    console.log('PASS web: schemes, private addresses (also after redirects), redirect limit, size/time/type limits, EUC-KR, plain text, no scripts, absolute links, main content, CLI outline/report/resolve, MCP leases per site, sensitive cutoff');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { server.close(); setTimeout(() => process.exit(), 50); }
});
