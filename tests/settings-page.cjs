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

// nothing chosen yet: pick links, no connect link, rules need a memory folder
let h = page({});
assert(h.includes('urtzi:pick-folder?which=documents') && h.includes('urtzi:pick-folder?which=memory'));
assert(!h.includes('urtzi:connect-claude') && h.includes('문서 폴더를 정하고'));
assert(h.includes('메모리 폴더를 정하면') && h.includes('urtzi:provider-key?provider=OpenAI') && h.includes('urtzi:home'));

// folders set, Claude found, not connected → connect + copy
h = page({ documents: 'C:\\문서', memory: 'C:\\기억', rules: { file: 'C:\\기억\\rules.json', exists: false }, board: { exists: true } });
assert(h.includes('urtzi:connect-claude') && h.includes('urtzi:copy-config') && h.includes('urtzi:open-board') && h.includes('urtzi:rules-init'));
assert(h.includes('C:\\문서') && h.includes('Urtzi.Mcp.exe 준비됨'));
// no node → no connect
assert(page({ documents: 'C:\\문서', node: { found: false } }).includes('urtzi:connect-claude'));
// connected but different folders → reconnect + disconnect, other servers counted
h = page({ documents: 'C:\\문서', claude: Object.assign({}, base.claude, { connected: true, matches: false, other: 2 }) });
assert(h.includes('지금 폴더 설정과 다릅니다') && h.includes('urtzi:disconnect-claude') && h.includes('다른 연결 2개'));
assert(page({ documents: 'C:\\문서', claude: Object.assign({}, base.claude, { connected: true, matches: true }) }).includes('완전히 껐다 켜면'));

// rules with leases: remaining time, grant/revoke links, grades listed and escaped
h = page({ documents: 'C:\\문서', memory: 'C:\\기억', rules: { file: 'C:\\기억\\rules.json', exists: true, default: 'normal',
  grades: [{ path: '일기/<x>', grade: 'sensitive' }],
  leases: [{ id: 'l1', until: '2026-11-29T01:30:00.000Z', cleanOnly: true }, { id: 'l2', scope: '보고서/', until: '2026-12-02T00:00:00.000Z' }] } });
assert(h.includes('1시간 30분 남음') && h.includes('3일 남음') && h.includes('깨끗한 세션만') && h.includes('보고서/'));
assert(h.includes('urtzi:grant?hours=2') && h.includes('urtzi:grant?hours=8') && h.includes('urtzi:revoke-all'));
assert(h.includes('일기/&lt;x&gt; → sensitive') && !h.includes('<x>'));
h = page({ memory: 'C:\\기억', rules: { file: 'f', exists: true, leases: [] } });
assert(h.includes('AI는 지금 메모를 제안할 수 없습니다') && !h.includes('urtzi:revoke-all'));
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
const plain = nd.openSettings(JSON.stringify(Object.assign({}, base, { documents: 'C:\\문서', memory: 'C:\\기억', rules: { file: 'f', exists: true, leases: [] } })));
assert(plain.includes('설정') && plain.includes('AI 연결'));
const frame = JSON.parse(nd.layout(850));
for (const href of ['urtzi:connect-claude', 'urtzi:grant?hours=2', 'urtzi:pick-folder?which=memory']) {
  const c = frame.commands.find((x) => x.href === href);
  assert(c, 'drawn: ' + href); assert.equal(nd.linkAt(c.x + 1, c.y), href);
}
// the start page links to settings
nd.openStart(JSON.stringify({ version: 'x', now: '2026-11-29T09:00', recent: [] }));
assert(JSON.parse(nd.layout(900)).commands.some((c) => c.href === 'urtzi:settings'));
console.log('PASS settings page states, links, escaping, lease times, bridge layout and links, start page link');
