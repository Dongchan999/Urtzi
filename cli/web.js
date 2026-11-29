// Urtzi static web reading: fetch one page's HTML (no scripts, no images, no CSS files)
// and turn it into a source the engine lays out like any document.
//
// Guards, because this is the first thing in Urtzi that goes out to the network:
//   - http and https only, no user:password in the address
//   - no private, loopback or link-local addresses (the page cannot make Urtzi reach
//     into the person's own network), checked again after every redirect
//   - at most 5 redirects, 3 MB, 15 seconds; HTML or plain text only
// The fetched text is data from the web: results carry provenance origin "web".
'use strict';
const dns = require('dns');
const net = require('net');
const crypto = require('crypto');

const LIMITS = { bytes: 3 * 1024 * 1024, ms: 15000, redirects: 5 };
const AGENT = 'Urtzi/0.5 (static reader; no scripts)';

function fail(msg) { const e = new Error(msg); e.toolError = true; e.web = true; return e; }

function privateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v === '::' || v === '::1') return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped) return privateAddress(mapped[1]);
  return /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v);
}

function checkUrl(text) {
  let u;
  try { u = new URL(String(text).trim()); } catch (_) { throw fail('not a web address: ' + text); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw fail('only http and https addresses can be read');
  if (u.username || u.password) throw fail('addresses with a user name or password are not read');
  u.hash = '';
  return u;
}

async function checkHost(u, opts) {
  if (opts.allowPrivate) return;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [host] : (await (opts.lookup || dns.promises.lookup)(host, { all: true })).map((a) => a.address);
  if (!addresses.length) throw fail('the address does not resolve: ' + host);
  if (addresses.some(privateAddress)) throw fail('refusing to read a private or local network address: ' + host);
}

// Charset: the header first, then <meta charset> or http-equiv in the first 4 KB.
function charsetOf(type, head) {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(type || '');
  if (fromHeader) return fromHeader[1].toLowerCase();
  const text = head.toString('latin1');
  const meta = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(text);
  return meta ? meta[1].toLowerCase() : 'utf-8';
}
function decode(bytes, charset) {
  const names = { 'ks_c_5601-1987': 'euc-kr', 'ks_c_5601': 'euc-kr', cp949: 'euc-kr', 'x-windows-949': 'euc-kr', 'utf8': 'utf-8' };
  try { return new TextDecoder(names[charset] || charset).decode(bytes); }
  catch (_) { return new TextDecoder('utf-8').decode(bytes); }
}

async function readLimited(res, max) {
  if (!res.body) return Buffer.from(await res.arrayBuffer());
  const chunks = []; let total = 0;
  for await (const chunk of res.body) {
    total += chunk.length;
    if (total > max) throw fail('the page is larger than ' + Math.round(max / 1024 / 1024) + ' MB');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

// opts: { fetch, lookup, allowPrivate, maxBytes, timeoutMs } — tests pass a local server
// with allowPrivate; nothing else turns the private-address guard off.
async function fetchPage(address, opts) {
  opts = opts || {};
  const doFetch = opts.fetch || globalThis.fetch;
  if (!doFetch) throw fail('this Node has no fetch; Node 18 or newer is needed');
  let u = checkUrl(address);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || LIMITS.ms);
  try {
    for (let hop = 0; ; hop++) {
      await checkHost(u, opts);
      let res;
      try {
        res = await doFetch(u.href, { redirect: 'manual', signal: controller.signal,
          headers: { 'user-agent': AGENT, accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1' } });
      } catch (e) { throw fail(controller.signal.aborted ? 'the page took longer than ' + ((opts.timeoutMs || LIMITS.ms) / 1000) + ' seconds' : 'could not reach ' + u.host + ': ' + e.message); }
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        if (hop >= LIMITS.redirects) throw fail('too many redirects');
        u = checkUrl(new URL(res.headers.get('location'), u).href);
        if (res.body) await res.body.cancel();
        if (opts.allowRedirect) opts.allowRedirect(u);
        continue;
      }
      if (!res.ok) throw fail('the site answered HTTP ' + res.status);
      const type = res.headers.get('content-type') || '';
      const media = type.split(';')[0].trim().toLowerCase();
      const kind = media === 'text/html' || media === 'application/xhtml+xml' ? 'html' : media === 'text/plain' ? 'txt' : null;
      if (!kind) throw fail('not a web page (' + (type.split(';')[0] || 'unknown type') + ')');
      const bytes = await readLimited(res, opts.maxBytes || LIMITS.bytes);
      const charset = charsetOf(type, bytes.subarray(0, 4096));
      return { url: u.href, status: res.status, type: kind, charset, bytes, text: decode(bytes, charset), fetched: new Date().toISOString() };
    }
  } finally { clearTimeout(timer); }
}

// Prepare fetched HTML for the engine (engine/web-page.js, shared with the app).
const shared = require('../engine/web-page.js');
function prepare(page, scope) {
  if (page.type === 'txt') return { html: null, text: page.text, scope: 'page', title: null, embedded: [] };
  return shared.prepare(page.text, scope, (href) => new URL(href, page.url).href);
}

// A source like cli/urtzi.js readSource, from a fetched page. The hash is over the bytes
// the site sent, so an urtzi:// address made from it names that exact response.
function sourceFromPage(page, scope) {
  const p = prepare(page, scope || 'auto');
  const text = p.html != null ? p.html : p.text;
  return { file: page.url, name: page.url, type: p.html != null ? 'html' : 'txt', bytes: page.bytes.length,
    sha256: crypto.createHash('sha256').update(page.bytes).digest('hex'), text, origin: 'web',
    web: { url: page.url, fetched: page.fetched, charset: page.charset, scope: p.scope, title: p.title, embedded: p.embedded, shell: p.shell && p.shell.shell ? p.shell : undefined } };
}
// What a reader (and an AI) should be told about a script-drawn page.
function notice(web) { return require('../engine/web-page.js').notice(web); }

module.exports = { fetchPage, sourceFromPage, notice, prepare, privateAddress, checkUrl, LIMITS };
