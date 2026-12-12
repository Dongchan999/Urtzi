// Urtzi.exe --mcp: just enough of Node for mcp/desktop.cjs and the files it loads,
// on Windows' own JavaScript runtime (Chakra), so no Node.js has to be shipped.
//
// The C# host (src/McpHost.cs) defines one global object, __host, with small synchronous
// functions (files, hashing, stdin/stdout, one HTTP GET without redirects). Everything
// else - module loading, path arithmetic, Buffer-like values, the redirect loop of web
// reading - is here in plain JavaScript, so it can be tested in Node against a fake host
// (tests/chakra-host.cjs). Errors from the host come back as strings starting with
// "\u0000ERR:<code>:" and become Error objects with .code, like Node's.
(function (global) {
  'use strict';
  var host = global.__host;
  function call(name) {
    var r = host[name].apply(host, Array.prototype.slice.call(arguments, 1));
    if (typeof r === 'string' && r.indexOf('\u0000ERR:') === 0) {
      var rest = r.slice(5), i = rest.indexOf(':');
      var e = new Error(rest.slice(i + 1)); e.code = rest.slice(0, i);
      throw e;
    }
    return r;
  }
  var WIN = host.platform() === 'win32';

  // ------------------------------------------------------------ path (win32 or posix)
  var path = (function () {
    var sep = WIN ? '\\' : '/';
    function isSep(c) { return c === '/' || (WIN && c === '\\'); }
    // Root of a path: "C:\", "\\server\share\", "\" or "/"; drive-relative "C:" is treated as "C:\".
    function rootOf(p) {
      if (!WIN) return p.charAt(0) === '/' ? '/' : '';
      var m = /^([A-Za-z]:)([\\\/]?)/.exec(p);
      if (m) return m[1] + (m[2] ? '\\' : '');
      m = /^[\\\/]{2}([^\\\/]+)[\\\/]+([^\\\/]+)[\\\/]?/.exec(p);
      if (m) return '\\\\' + m[1] + '\\' + m[2] + '\\';
      return isSep(p.charAt(0)) ? '\\' : '';
    }
    // Length of the root as written (dirname keeps it as is, like Node).
    function rootLen(p) {
      if (!WIN) return p.charAt(0) === '/' ? 1 : 0;
      var m = /^[A-Za-z]:[\\\/]?/.exec(p) || /^[\\\/]{2}[^\\\/]+[\\\/]+[^\\\/]+[\\\/]?/.exec(p) || /^[\\\/]/.exec(p);
      return m ? m[0].length : 0;
    }
    function isAbsolute(p) { p = String(p); return WIN ? /^([A-Za-z]:)?[\\\/]/.test(p) : p.charAt(0) === '/'; }
    function split(p) { return p.split(WIN ? /[\\\/]+/ : /\/+/).filter(function (s) { return s.length; }); }
    function normalizeParts(parts, absolute) {
      var out = [];
      parts.forEach(function (s) {
        if (s === '.') return;
        if (s === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!absolute) out.push('..'); }
        else out.push(s);
      });
      return out;
    }
    function resolve() {
      var acc = '';
      for (var i = arguments.length - 1; i >= -1; i--) {
        var p = i >= 0 ? String(arguments[i]) : call('cwd');
        if (!p) continue;
        acc = acc ? p + sep + acc : p;
        if (isAbsolute(p) && (!WIN || /^([A-Za-z]:|[\\\/]{2})/.test(p))) break;
        if (isAbsolute(p) && WIN) { acc = call('cwd').slice(0, 2) + acc; break; }   // "\x" takes the current drive
      }
      var root = rootOf(acc), rest = normalizeParts(split(acc.slice(root.length)), true).join(sep);
      if (WIN && root.length === 2) root += '\\';
      var out = root + rest;
      return out.length > root.length && out.charAt(out.length - 1) === sep ? out.slice(0, -1) : out || root || '.';
    }
    function normalize(p) {
      p = String(p); if (!p) return '.';
      var root = rootOf(p), abs = root.length > 0, parts = normalizeParts(split(p.slice(root.length)), abs);
      var out = root.replace(/\//g, sep) + parts.join(sep);
      if (/[\\\/]$/.test(p) && parts.length) out += sep;
      return out || (abs ? root : '.');
    }
    function join() {
      var parts = Array.prototype.filter.call(arguments, function (s) { return String(s).length; }).map(String);
      return parts.length ? normalize(parts.join(sep)) : '.';
    }
    function dirname(p) {
      p = String(p); var root = p.slice(0, rootLen(p)), rest = p.slice(root.length).replace(WIN ? /[\\\/]+$/ : /\/+$/, '');
      var i = Math.max(rest.lastIndexOf('/'), WIN ? rest.lastIndexOf('\\') : -1);
      if (i < 0) return root || '.';
      return root + rest.slice(0, i).replace(WIN ? /[\\\/]+$/ : /\/+$/, '') || root;
    }
    function basename(p, ext) {
      p = String(p).replace(WIN ? /[\\\/]+$/ : /\/+$/, '');
      var i = Math.max(p.lastIndexOf('/'), WIN ? p.lastIndexOf('\\') : -1), b = p.slice(i + 1);
      if (WIN && i < 0 && /^[A-Za-z]:/.test(b)) b = b.slice(2);
      if (ext && b.length > ext.length && b.slice(-ext.length) === ext) b = b.slice(0, -ext.length);
      return b;
    }
    function extname(p) { var b = basename(p), i = b.lastIndexOf('.'); return i <= 0 ? '' : b.slice(i); }
    function relative(from, to) {
      from = resolve(from); to = resolve(to);
      var same = function (a, b) { return WIN ? a.toLowerCase() === b.toLowerCase() : a === b; };
      if (same(from, to)) return '';
      var fr = rootOf(from), tr = rootOf(to);
      if (!same(fr, tr)) return to;
      var a = split(from.slice(fr.length)), b = split(to.slice(tr.length)), i = 0;
      while (i < a.length && i < b.length && same(a[i], b[i])) i++;
      var up = []; for (var k = i; k < a.length; k++) up.push('..');
      return up.concat(b.slice(i)).join(sep);
    }
    return { sep: sep, delimiter: WIN ? ';' : ':', isAbsolute: isAbsolute, resolve: resolve, normalize: normalize, join: join,
      dirname: dirname, basename: basename, extname: extname, relative: relative };
  })();
  path.win32 = path; path.posix = path;

  // ------------------------------------------------------------ Buffer-like values
  // Only what the Urtzi code does with bytes: length, toString('utf8'), and hashing.
  function HostBuffer(text, length, sha, file) { this.__text = text; this.length = length; this.__sha = sha; this.__path = file; }
  // The first n bytes (what kind of file is it?), and all raw bytes (font files, .hwp/.doc
  // detection): read again from the file as base64 and decoded here.
  HostBuffer.prototype.head = function (n) {
    if (!this.__path) throw new Error('these bytes have no file');
    return decode64(call('readHead', this.__path, String(n)));
  };
  HostBuffer.prototype.toBytes = function () {
    if (!this.__path) throw new Error('these bytes have no file');
    return decode64(call('readBase64', this.__path));
  };
  function decode64(s) {
    var map = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var out = new Uint8Array(Math.floor(s.replace(/=+$/, '').length * 3 / 4)), o = 0, acc = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var v = map.indexOf(s.charAt(i));
      if (v < 0) continue;
      acc = ((acc << 6) | v) & 0xFFFFFF; bits += 6;
      if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 0xFF; }
    }
    return out;
  }
  HostBuffer.prototype.toString = function (enc, start, end) {
    if (start != null || end != null) throw new Error('partial buffers are not supported in Urtzi.exe --mcp');
    return this.__text;
  };
  var Buffer = {
    from: function (text) { text = String(text); return new HostBuffer(text, call('utf8Length', text), null, null); },
    byteLength: function (text) { return call('utf8Length', String(text)); },
    isBuffer: function (v) { return v instanceof HostBuffer; },
  };

  // ------------------------------------------------------------ built-in modules
  var fds = {};
  var fs = {
    readFileSync: function (file, enc) {
      if (file === 0) return call('readStdin');
      var encoding = typeof enc === 'string' ? enc : enc && enc.encoding;
      var r = JSON.parse(call('readFile', String(file)));
      if (encoding) return r.text;
      return new HostBuffer(r.text, r.length, r.sha256, String(file));
    },
    writeFileSync: function (file, data) { call('writeFile', String(file), String(data), false); },
    appendFileSync: function (file, data) { call('writeFile', String(file), String(data), true); },
    existsSync: function (file) { return call('exists', String(file)) === '1'; },
    statSync: function (file) {
      var s = JSON.parse(call('stat', String(file)));
      return { size: s.size, mtimeMs: s.mtimeMs, isFile: function () { return s.file; }, isDirectory: function () { return s.dir; } };
    },
    realpathSync: function (file) { return call('realpath', String(file)); },
    // Names in a folder; with {withFileTypes:true} entries with isFile/isDirectory (links are neither).
    readdirSync: function (dir, opts) {
      var list = JSON.parse(call('listDir', String(dir)));
      if (!(opts && opts.withFileTypes)) return list.map(function (e) { return e.name; });
      return list.map(function (e) { return { name: e.name, isFile: function () { return e.file; }, isDirectory: function () { return e.dir; } }; });
    },
    mkdirSync: function (dir) { call('mkdir', String(dir)); },
    renameSync: function (a, b) { call('rename', String(a), String(b)); },
    unlinkSync: function (file) { call('unlink', String(file)); },
    openSync: function (file, flags) {
      if (flags !== 'wx') throw new Error('only exclusive create (wx) is supported in Urtzi.exe --mcp');
      var fd = Number(call('openExclusive', String(file))); fds[fd] = true; return fd;
    },
    closeSync: function (fd) { delete fds[fd]; call('close', fd); },
  };
  var crypto = {
    createHash: function (kind) {
      if (kind !== 'sha256') throw new Error('only sha256 is supported in Urtzi.exe --mcp');
      var parts = [], known = null;
      return {
        update: function (v) { if (v instanceof HostBuffer && v.__sha && !parts.length) known = v.__sha; else { known = null; parts.push(v instanceof HostBuffer ? v.__text : String(v)); } return this; },
        digest: function (enc) { if (enc !== 'hex') throw new Error('only hex digests'); return known && !parts.length ? known : call('sha256Text', parts.join('')); },
      };
    },
    randomBytes: function (n) { var hex = call('randomHex', n); return { toString: function () { return hex; } }; },
  };
  var lines = null;
  var readline = {
    createInterface: function () {
      var handlers = { line: [], close: [] };
      lines = { on: function (event, fn) { (handlers[event] = handlers[event] || []).push(fn); return lines; }, handlers: handlers };
      return lines;
    },
  };
  // The C# host feeds stdin here, one line at a time, and says when it ends.
  global.__urtziLine = function (line) { if (lines) lines.handlers.line.forEach(function (fn) { fn(line); }); };
  global.__urtziClose = function () { if (lines) lines.handlers.close.forEach(function (fn) { fn(); }); };
  global.__urtziListening = function () { return lines ? 1 : 0; };

  function URLish(text, base) {
    var u = JSON.parse(call('parseUrl', String(text), base == null ? '' : String(base)));
    for (var k in u) this[k] = u[k];
  }
  URLish.prototype.toString = function () { return this.href; };
  var url = { URL: URLish, pathToFileURL: function (p) { return new URLish('file:///' + encodeURI(path.resolve(p).replace(/\\/g, '/')).replace(/^\/+/, '')); } };

  var env = JSON.parse(call('env'));
  var ExitSignal = function (code) { this.code = code; this.message = 'exit ' + code; };
  var argv = JSON.parse(call('argv'));
  var process = {
    argv: argv, env: env, platform: WIN ? 'win32' : host.platform(), execPath: argv[0], exitCode: undefined,
    versions: { urtzi: 'chakra' },
    cwd: function () { return call('cwd'); },
    exit: function (code) { call('exit', code == null ? (process.exitCode || 0) : code); throw new ExitSignal(code); },
    stdout: { write: function (s) { call('write', 1, String(s)); return true; } },
    stderr: { write: function (s) { call('write', 2, String(s)); return true; } },
    stdin: {},
  };
  var console = { log: function () { process.stderr.write(Array.prototype.join.call(arguments, ' ') + '\n'); } };
  console.error = console.warn = console.info = console.log;
  var queued = [];
  global.setTimeout = function (fn) { queued.push(fn); return queued.length; };
  global.clearTimeout = function () {};
  global.__urtziTimers = function () { var run = queued; queued = []; run.forEach(function (fn) { fn(); }); return queued.length; };

  // ------------------------------------------------------------ web reading (replaces cli/web.js)
  // One GET per call from the host (private addresses refused there, no redirects followed);
  // the redirect loop is here so the caller's allowRedirect can check each new site first.
  function webFail(message) { var e = new Error(message); e.toolError = true; e.web = true; return e; }
  var web = {
    LIMITS: { bytes: 3 * 1024 * 1024, ms: 15000, redirects: 5 },
    checkUrl: function (text) {
      var u;
      try { u = new URLish(String(text).trim()); } catch (e) { throw webFail('not a web address: ' + text); }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw webFail('only http and https addresses can be read');
      if (u.username || u.password) throw webFail('addresses with a user name or password are not read');
      return u;
    },
    fetchPage: function (address, opts) {
      opts = opts || {};
      return new Promise(function (resolve, reject) {
        try {
          var u = web.checkUrl(address);
          for (var hop = 0; ; hop++) {
            var r = JSON.parse(call('httpGet', u.href, opts.allowPrivate ? 1 : 0));
            if (r.error) throw webFail(r.error);
            if (r.status >= 300 && r.status < 400 && r.location) {
              if (hop >= 5) throw webFail('too many redirects');
              u = web.checkUrl(new URLish(r.location, u.href).href);
              if (opts.allowRedirect) opts.allowRedirect(u);
              continue;
            }
            if (r.status < 200 || r.status >= 300) throw webFail('the site answered HTTP ' + r.status);
            if (!r.kind) throw webFail('not a web page (' + (r.media || 'unknown type') + ')');
            resolve({ url: u.href, status: r.status, type: r.kind, charset: r.charset, text: r.text,
              bytes: new HostBuffer('', r.bytes, r.sha256, null), fetched: new Date().toISOString() });
            return;
          }
        } catch (e) { reject(e); }
      });
    },
    sourceFromPage: function (page, scope) {
      var p = page.type === 'txt' ? { html: null, scope: 'page', title: null, embedded: [] } :
        load(modulePath('../engine/web-page.js', dirOfHost)).exports.prepare(page.text, scope || 'auto', function (href) { return new URLish(href, page.url).href; });
      return { file: page.url, name: page.url, type: p.html != null ? 'html' : 'txt', bytes: page.bytes.length, sha256: page.bytes.__sha,
        text: p.html != null ? p.html : page.text, origin: 'web', web: { url: page.url, fetched: page.fetched, charset: page.charset, scope: p.scope, title: p.title,
          embedded: p.embedded || [], shell: p.shell && p.shell.shell ? p.shell : undefined } };
    },
    notice: function (web) { return load(modulePath('../engine/web-page.js', dirOfHost)).exports.notice(web); },
  };
  // Workbooks: the host unzips (replaces cli/zip.js).
  var zip = { parts: function (file, prefix) {
    var where = file instanceof HostBuffer ? file.__path : String(file);
    if (!where) throw new Error('workbooks are read from files in Urtzi.exe --mcp');
    return JSON.parse(call('zipParts', where, prefix));
  } };

  // Word and PDF: the app's own readers (replaces cli/office.js). A PDF's text comes from a
  // child process with a time limit, so the last few are kept while the file stays the same.
  var pdfCache = [];
  var office = {
    available: true,
    wordSections: function (file) {
      var where = file instanceof HostBuffer ? file.__path : String(file);
      return JSON.parse(call('wordSections', where));
    },
    pdfText: function (file) {
      var where = file instanceof HostBuffer ? file.__path : String(file);
      var st = JSON.parse(call('stat', where)), key = where + '|' + st.size + '|' + st.mtimeMs;
      for (var i = 0; i < pdfCache.length; i++) if (pdfCache[i].key === key) return pdfCache[i].value;
      var value = JSON.parse(call('pdfText', where));
      pdfCache.unshift({ key: key, value: value });
      if (pdfCache.length > 8) pdfCache.length = 8;
      return value;
    },
  };

  // ------------------------------------------------------------ CommonJS
  var dirOfHost = call('hostDir');   // the folder of this file: <app>\mcp
  var cache = {};
  var builtins = { fs: fs, path: path, crypto: crypto, readline: readline, url: url,
    module: { createRequire: function (file) { return requireFrom(path.dirname(String(file))); } } };
  // Files replaced by host versions, matched by their place in the Urtzi folder.
  var replaced = { 'cli/web.js': web, 'cli/zip.js': zip, 'cli/office.js': office };
  function modulePath(id, dir) { return path.resolve(dir, id); }
  function load(file) {
    var key = WIN ? file.toLowerCase() : file;
    if (cache[key]) return cache[key];
    var rel = path.relative(path.dirname(dirOfHost), file).replace(/\\/g, '/');
    var module = { exports: {}, filename: file, id: file };
    cache[key] = module;
    if (replaced[rel]) { module.exports = replaced[rel]; return module; }
    var source = call('readFile', file);
    source = JSON.parse(source).text.replace(/^\uFEFF/, '').replace(/^#!.*/, '');
    var fn = call('compile', '(function (exports, require, module, __filename, __dirname, process, Buffer, console) {' + source + '\n})', file);
    fn.call(module.exports, module.exports, requireFrom(path.dirname(file)), module, file, path.dirname(file), process, Buffer, console);
    return module;
  }
  function requireFrom(dir) {
    var req = function (id) {
      id = String(id).replace(/^node:/, '');
      if (builtins[id]) return builtins[id];
      if (id.charAt(0) !== '.' && !path.isAbsolute(id)) throw new Error('module not available in Urtzi.exe --mcp: ' + id);
      return load(modulePath(id, dir)).exports;
    };
    req.main = null;
    return req;
  }
  global.process = process; global.Buffer = Buffer; global.console = console; global.URL = URLish;
  global.__urtziExit = ExitSignal;
  global.__urtziRequire = function (id) { return requireFrom(dirOfHost)(id); };   // for tests and the host
  // Run mcp/desktop.cjs (attach-grade, selection-grade or the MCP server), as Urtzi.Mcp.exe did.
  global.__urtziMain = function () { load(path.join(dirOfHost, 'desktop.cjs')); };
})(this);
