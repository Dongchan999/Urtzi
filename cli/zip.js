// Minimal zip reader for Office files (.xlsx): the central directory, stored and
// deflated entries. Enough for reading a workbook's XML parts; nothing is written.
'use strict';
const fs = require('fs');
const zlib = require('zlib');

const LIMIT = 200 * 1024 * 1024;   // total unpacked bytes, against zip bombs

function entries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10), start = buf.readUInt32LE(eocd + 16), list = [];
  for (let p = start, n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('broken zip directory');
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), full = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    list.push({ name: buf.toString('utf8', p + 46, p + 46 + nameLen), method, size, full, local });
    p += 46 + nameLen + extra + comment;
  }
  return list;
}
function read(buf, e) {
  const nameLen = buf.readUInt16LE(e.local + 26), extra = buf.readUInt16LE(e.local + 28);
  const data = buf.subarray(e.local + 30 + nameLen + extra, e.local + 30 + nameLen + extra + e.size);
  if (e.method === 0) return data;
  if (e.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: Math.max(e.full, 1) });
  throw new Error('unsupported zip method ' + e.method);
}
// The XML parts whose names start with prefix, as text: { 'xl/workbook.xml': '…' }.
function parts(file, prefix) {
  const buf = Buffer.isBuffer(file) ? file : fs.readFileSync(file), out = {};
  let total = 0;
  for (const e of entries(buf)) {
    if (!e.name.startsWith(prefix) || !/\.(xml|rels|hpf)$|^mimetype$/i.test(e.name)) continue;
    total += e.full;
    if (total > LIMIT) throw new Error('the workbook unpacks to more than 200 MB');
    out[e.name] = read(buf, e).toString('utf8').replace(/^﻿/, '');
  }
  return out;
}
// Entry names only (what kind of package is this?).
function names(file) { return entries(Buffer.isBuffer(file) ? file : fs.readFileSync(file)).map((e) => e.name); }
module.exports = { parts, entries, names };
