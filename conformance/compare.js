#!/usr/bin/env node
// Compare two urtzi.snapshot/1 files line by line: the expected one in this folder and one
// made by another engine (a port to another language, a fork, a newer version).
//
//   node conformance/compare.js [expected.json] <actual.json> [--text]
//
// Exit 0 when every layout matches, 1 when one differs, 2 on a usage error. The report is the
// same as `urtzi check`: the first changed line, its source offset, the text before and after.
'use strict';
const fs = require('fs');
const { isDeepStrictEqual } = require('util');
const path = require('path');
const S = require('../cli/snapshot.js');

function load(file) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { fail(file + ': ' + e.message); }
  if (!data || data.schema !== S.SNAPSHOT_SCHEMA || !Array.isArray(data.entries)) fail(file + ' is not an ' + S.SNAPSHOT_SCHEMA + ' file');
  return data;
}
function fail(msg) { process.stderr.write('compare: ' + msg + '\n'); process.exit(2); }

const args = process.argv.slice(2).filter((a) => a !== '--text'), text = process.argv.includes('--text');
if (args.length < 1 || args.length > 2) fail('usage: node conformance/compare.js [expected.json] <actual.json> [--text]');
const expectedFile = args.length === 2 ? args[0] : path.join(__dirname, 'urtzi.snap.json');
const expected = load(expectedFile), actual = load(args[args.length - 1]);
const key = (e) => e.file.replace(/\\/g, '/') + '@' + e.width;
const got = new Map(actual.entries.map((e) => [key(e), e]));
const results = expected.entries.map((e) => {
  const a = got.get(key(e));
  if (!a) return { file: e.file, width: e.width, status: 'missing' };
  if (a.layout === e.layout && a.height === e.height && isDeepStrictEqual(a.lines, e.lines) && isDeepStrictEqual(a.overflow, e.overflow)) return { file: e.file, width: e.width, status: 'same', layout: a.layout };
  const r = { file: e.file, width: e.width, status: 'changed', layout: a.layout, was: e.layout, sourceChanged: a.source !== e.source };
  if (a.height !== e.height) r.height = { was: e.height, now: a.height };
  if (a.lines.length !== e.lines.length) r.lineCount = { was: e.lines.length, now: a.lines.length };
  r.diff = S.compareLines(e.lines, a.lines);
  return r;
});
const changed = results.filter((r) => r.status !== 'same').length;
const out = { schema: S.CHECK_SCHEMA, snapshot: path.resolve(expectedFile), ok: changed === 0, checked: results.length, changed,
  engine: { was: expected.engine, now: actual.engine }, results };
process.stdout.write((text ? S.text(out) : JSON.stringify(out, null, 1)) + '\n');
process.exit(out.ok ? 0 : 1);
