'use strict';
// node tests/chrome.cjs — the "Urtzi 보내기" extension (chrome/): its fixed ID matches what
// Urtzi answers to (src/ChromeHost.cs), it asks only for what it needs, and it never goes
// to the network itself.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'chrome', 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3);
// Chrome's ID of an unpacked extension with a "key": the first 16 bytes of SHA-256 of the key, as letters a-p
const id = [...crypto.createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest().subarray(0, 16)]
  .map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15))).join('');
const cs = fs.readFileSync(path.join(ROOT, 'src', 'ChromeHost.cs'), 'utf8');
assert.equal(/ExtensionId="([a-p]{32})"/.exec(cs)[1], id, 'Urtzi answers exactly this extension');
assert(fs.readFileSync(path.join(ROOT, 'chrome', 'README.md'), 'utf8').includes(id));
assert(/Name="com\.urtzi\.reader"/.test(cs));
// only what it needs: the clicked tab, running one function there, talking to Urtzi, a menu item
assert.deepEqual(manifest.permissions.slice().sort(), ['activeTab', 'contextMenus', 'nativeMessaging', 'scripting']);
assert(!manifest.host_permissions && !manifest.content_scripts, 'no standing access to sites');
// pictures: sites are asked for one by one when the person sends a page with pictures
assert.deepEqual(manifest.optional_host_permissions, ['https://*/*', 'http://*/*']);
assert.equal(manifest.action.default_popup, 'popup.html');
const bg = fs.readFileSync(path.join(ROOT, 'chrome', 'background.js'), 'utf8');
const popup = fs.readFileSync(path.join(ROOT, 'chrome', 'popup.js'), 'utf8'), cap = fs.readFileSync(path.join(ROOT, 'chrome', 'capture.js'), 'utf8');
for (const [n, s] of [['popup.js', popup], ['capture.js', cap]]) new (require('vm').Script)(s, { filename: n });
assert(/permissions\.request/.test(popup) && /credentials: 'omit'/.test(popup), 'pictures: asked per site, fetched without cookies');
assert(!/fetch\(/.test(cap) && !/https?:\/\//.test(popup.replace(/https\?:/g, '')), 'no fixed addresses; capture never fetches');
new (require('vm').Script)(bg, { filename: 'background.js' });   // compiles (not run)
assert(bg.includes("const HOST = 'com.urtzi.reader'"));
assert(!/\bfetch\(|XMLHttpRequest|WebSocket|https?:\/\//.test(bg), 'the extension itself never goes to the network');
assert(/a\.type !== 'password'/.test(cap), 'password fields are not copied');
// the page's look travels as Chrome computed it (inline), the site's style files stay behind
assert(/getComputedStyle\(a\)/.test(cap) && /'style, link\[rel~="stylesheet"\]/.test(cap) && /setAttribute\('open', ''\)/.test(cap));
console.log('PASS chrome extension: fixed ID = the one Urtzi answers, minimal permissions (picture sites asked one by one), menu path without network, password values left out');
