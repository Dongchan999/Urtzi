'use strict';
// node tests/settings-page.cjs — the settings page as Urtzi.exe draws it: states,
// links per state, escaping, lease times, and the native-document bridge.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const S = require('../engine/settings-page.js');

const base = { serverReady: true, version: '0.5.1', now: '2026-11-29T00:00:00.000Z', mcp: { script: 'C:\\U\\mcp\\urtzi-mcp.js', exists: true },
  node: { found: true, path: 'C:\\node\\node.exe', version: 'v22.1.0' }, claude: { config: 'C:\\A\\Claude\\claude_desktop_config.json', found: true, connected: false },
  rules: {}, key: { saved: false }, board: { exists: false } };
const page = (over) => S.html(Object.assign({}, base, over));

// defaults: memory folder is filled in (default location), documents folder is optional,
// and Claude can be connected right away (the app asks for the folder at that moment)
let h = page({ memory: 'C:\\Users\\me\\Documents\\Urtzi', memoryDefault: true });
assert(h.includes('(기본 위치)') && h.includes('다른 폴더로 바꾸기') && h.includes('Claude Desktop에 연결할 때 묻습니다'));
assert(h.includes('urtzi:connect-claude') && h.includes('urtzi:pick-folder?which=documents'));
assert(h.includes('urtzi:provider-key?provider=OpenAI') && h.includes('urtzi:home'));
assert(!h.includes('rules-init'), 'no rules file to create by hand');
// no rules file: proposals always allowed, the person decides on the board
assert(h.includes('항상 허락') && h.includes('urtzi:propose-mode?mode=lease') && h.includes('모두 보통'));
// no MCP executable → no connect link
assert(!page({ serverReady: false }).includes('urtzi:connect-claude'));
// folders set, Claude found, not connected → connect + copy + board
h = page({ documents: 'C:\\문서', memory: 'C:\\기억', board: { exists: true } });
assert(h.includes('urtzi:connect-claude') && h.includes('urtzi:copy-config') && h.includes('urtzi:open-board') && h.includes('C:\\문서'));
// connected but different folders → reconnect + disconnect, other servers counted
h = page({ documents: 'C:\\문서', claude: Object.assign({}, base.claude, { connected: true, matches: false, other: 2 }) });
assert(h.includes('지금 폴더 설정과 다릅니다') && h.includes('urtzi:disconnect-claude') && h.includes('다른 연결 2개'));
assert(page({ documents: 'C:\\문서', claude: Object.assign({}, base.claude, { connected: true, matches: true }) }).includes('완전히 껐다 켜면'));

// timed proposals (requireLease): remaining time, grant/revoke links, switch back to always
h = page({ memory: 'C:\\기억', rules: { file: 'C:\\기억\\rules.json', exists: true, requireLease: true, default: 'normal',
  grades: [{ path: 'C:/일기/<x>/', grade: 'sensitive' }],
  leases: [{ id: 'l1', until: '2026-11-29T01:30:00.000Z', cleanOnly: true }, { id: 'l2', scope: '보고서/', until: '2026-12-02T00:00:00.000Z' }] } });
assert(h.includes('1시간 30분 남음') && h.includes('3일 남음') && h.includes('깨끗한 세션만') && h.includes('보고서/'));
assert(h.includes('urtzi:grant?hours=2') && h.includes('urtzi:revoke-all?action=memory.propose') && h.includes('urtzi:propose-mode?mode=always'));
// web reading for Claude Desktop: off until allowed for an hour; its leases are listed apart
assert(h.includes('허락 안 함') && h.includes('urtzi:grant?action=web.fetch&amp;hours=1') && !h.includes('urtzi:revoke-all?action=web.fetch'));
const w = page({ memory: 'C:\\기억', rules: { exists: true, requireLease: false, leases: [{ id: 'l3', action: 'web.fetch', until: '2026-11-29T00:40:00.000Z' }] } });
assert(w.includes('l3 · 모든 사이트 · 40분 남음') && w.includes('urtzi:revoke-all?action=web.fetch') && w.includes('항상 허락'), 'a web lease is not a memory lease');
assert(h.includes('C:/일기/&lt;x&gt;/ → 민감') && !h.includes('<x>') && h.includes('urtzi:ungrade?path=C%3A%2F'));
h = page({ memory: 'C:\\기억', rules: { file: 'f', exists: true, requireLease: true, leases: [] } });
assert(h.includes('지금은 받지 않음') && !h.includes('urtzi:revoke-all'));
// a rules file the app wrote (requireLease false) reads as "always"
assert(page({ memory: 'C:\\기억', rules: { file: 'f', exists: true, requireLease: false, leases: [] } }).includes('항상 허락'));
assert(page({ memory: 'C:\\기억', rules: { exists: true, error: '형식 <오류>' } }).includes('형식 &lt;오류&gt;'));

// key saved
h = page({ key: { saved: true, provider: 'Anthropic', hint: '(…abcd)' } });
assert(h.includes('Anthropic 키 저장됨 (…abcd)') && h.includes('urtzi:api-key-clear'));

// bridge: laid out like any document; links are found where they are drawn
const ctx = { console, measureNative: (font, w) => Array.from(w).length * 8, isLetter: (n) => /\p{L}/u.test(String.fromCodePoint(n)) ? 1 : 0,
  clusterNative: (w) => JSON.stringify(Array.from(w)) };
vm.createContext(ctx);
for (const f of ['urtzi-engine.js', 'urtzi-chart.js', 'word-pages.js', 'start-page.js', 'urtzi-edit.js', 'native-document.js', 'native-edit.js', 'memory-board.js', 'settings-page.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8'), ctx, { filename: f });
const nd = vm.runInContext('nativeDocument', ctx);
const plain = nd.openSettings(JSON.stringify(Object.assign({}, base, { documents: 'C:\\문서', memory: 'C:\\기억', rules: { file: 'f', exists: true, requireLease: true, leases: [] } })));
assert(plain.includes('설정') && plain.includes('AI 연결'));
const frame = JSON.parse(nd.layout(850));
for (const href of ['urtzi:connect-claude', 'urtzi:grant?hours=2', 'urtzi:pick-folder?which=memory']) {
  const c = frame.commands.find((x) => x.href === href);
  assert(c, 'drawn: ' + href); assert.equal(nd.linkAt(c.x + 1, c.y), href);
}
// the start page links to settings
nd.openStart(JSON.stringify({ version: 'x', now: '2026-11-29T09:00', recent: [] }));
assert(JSON.parse(nd.layout(900)).commands.some((c) => c.href === 'urtzi:settings'));
// font section: default, a chosen collection with its faces, a problem escaped
const fontPage = S.html({ claude: {}, font: { file: 'C:/f/n.ttc', name: 'n.ttc', family: 'Noto Sans CJK KR', subfamily: 'Regular', index: 1, faces: 2, mapped: 44810,
  problem: '<x>', faceList: [{ index: 0, family: 'Noto Sans CJK JP', subfamily: 'Regular' }, { index: 1, family: 'Noto Sans CJK KR', subfamily: 'Regular' }] } });
assert(/urtzi:font-face\?i=0/.test(fontPage) && !/urtzi:font-face\?i=1/.test(fontPage) && /<b>Noto Sans CJK KR Regular<\/b>/.test(fontPage) && /44,810/.test(fontPage));
assert(/urtzi:font-reset/.test(fontPage) && fontPage.includes('&lt;x&gt;') && !fontPage.includes('<x>'));
assert(/urtzi:font-pick/.test(S.html({ claude: {} })) && !/urtzi:font-reset/.test(S.html({ claude: {} })));
// chrome connection: on/off links, where pages go, the extension's ID
const chromeOn = S.html({ claude: {}, chrome: { browsers: ['Chrome', 'Edge'], id: 'idimg', saveTo: 'C:/d/웹에서 보낸 페이지' } });
assert(/urtzi:chrome-off/.test(chromeOn) && !/urtzi:chrome-on/.test(chromeOn) && /Chrome, Edge/.test(chromeOn) && /urtzi:chrome-folder/.test(chromeOn) && /urtzi:chrome-saved/.test(chromeOn));
const chromeOff = S.html({ claude: {}, chrome: { browsers: [], id: 'x', saveTo: 'C:/Users/a/Documents/Urtzi/웹에서 보낸 페이지', inDocuments: false } });
assert(/urtzi:chrome-on/.test(chromeOff) && /Documents\/Urtzi\/웹에서 보낸 페이지에 저장/.test(chromeOff) && /Claude Desktop과 문서 폴더 검색에는 보이지 않습니다/.test(chromeOff));
assert(!/보이지 않습니다/.test(S.html({ claude: {}, chrome: { browsers: [], id: 'x', saveTo: 'D:/docs/웹에서 보낸 페이지', inDocuments: true } })));
console.log('PASS settings page states, links, escaping, lease times, bridge layout and links, start page link, font choice, chrome connection');

// 실험 기능: the document map is on unless turned off; the link flips it.
{
  const on = S.html({ map: true }), off = S.html({ map: false });
  assert(on.includes('문서 지도') && on.includes('urtzi:map?on=0'));
  assert(off.includes('urtzi:map?on=1'));
  assert(S.html({}).includes('urtzi:map?on=0'), 'on by default');
  console.log('PASS settings: experimental document map toggle');
}
// 편집: TXT autosave is on unless turned off; the link flips it.
{
  assert(S.html({}).includes('urtzi:autosave?on=0') && S.html({}).includes('TXT 자동 저장'), 'on by default');
  assert(S.html({ autosave: false }).includes('urtzi:autosave?on=1'));
  console.log('PASS settings: TXT autosave toggle');
}
{
  // Ollama: no key, an address; "이 PC" unless the address is another computer
  const here = S.html({ claude: {} }), there = S.html({ claude: {}, localUrl: 'http://192.168.0.7:11434', localOnPc: false });
  assert(here.includes('urtzi:local-url') && here.includes('urtzi:local-check') && here.includes('http://localhost:11434 — 이 PC'));
  assert(there.includes('http://192.168.0.7:11434 — 다른 컴퓨터'));
  assert(!here.includes('응답 없음') && S.html({ claude: {}, localCheck: '응답 없음 · x', localCheckOk: false }).includes('○ 응답 없음 · x'), 'the check result shows on the page');
  console.log('PASS settings: Ollama address and check');
}
{
  // The OpenAI-compatible server (LM Studio, llama-server): this PC only, its own check
  const page = S.html({ claude: {} });
  assert(page.includes('urtzi:server-url') && page.includes('urtzi:server-check') && page.includes('http://localhost:1234 — 이 PC'));
  assert(S.html({ claude: {}, serverUrl: 'http://127.0.0.1:8080' }).includes('http://127.0.0.1:8080 — 이 PC'));
  assert(!page.includes('○ 응답 없음') && S.html({ claude: {}, serverCheck: '응답 없음 · y', serverCheckOk: false }).includes('○ 응답 없음 · y'), 'the server check shows on the page');
  console.log('PASS settings: local server address and check');
}
{
  // Context length and characters sent, for each, with the link that changes them
  const page = S.html({ claude: {}, localLimits: { context: 32768, chars: 30000, auto: false }, serverLimits: { context: 8192, chars: 10000, auto: true } });
  assert(page.includes('문맥 32768토큰 · 보내는 글 30000자 · <a href="urtzi:local-limits?p=ollama">'), 'Ollama numbers the person set');
  assert(page.includes('문맥 8192토큰 · 보내는 글 10000자 (문맥에 맞춤) · <a href="urtzi:local-limits?p=server">'), 'server characters follow the context');
  assert(S.html({ claude: {} }).includes('문맥 16384토큰 · 보내는 글 20000자 (문맥에 맞춤)'), 'defaults without host data');
  console.log('PASS settings: local AI limits');
}
