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
assert(!manifest.host_permissions && !manifest.content_scripts && !manifest.optional_host_permissions, 'no standing access to sites');
const bg = fs.readFileSync(path.join(ROOT, 'chrome', 'background.js'), 'utf8');
new (require('vm').Script)(bg, { filename: 'background.js' });   // compiles (not run)
assert(bg.includes("const HOST = 'com.urtzi.reader'"));
assert(!/\bfetch\(|XMLHttpRequest|WebSocket|https?:\/\//.test(bg), 'the extension itself never goes to the network');
assert(/a\.type !== 'password'/.test(bg), 'password fields are not copied');
console.log('PASS chrome extension: fixed ID = the one Urtzi answers, minimal permissions, no network of its own, password values left out');
