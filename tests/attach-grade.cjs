'use strict';
// node tests/attach-grade.cjs — the chat attachment grade helper (mcp/desktop.cjs --attach-grade),
// run with plain node: no document-folder limit, the person's grade rules still apply,
// and a broken rules file fails instead of answering.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-attach-'));
try {
  // The built Urtzi.exe --mcp on Windows; otherwise the same entry file run with this node,
  // its bundled-file lookup pointed at the repository.
  const exe = process.env.URTZI_MCP_EXE || (process.platform === 'win32' ? path.join(ROOT, 'Urtzi.exe') : '');
  const shim = path.join(dir, 'desktop-shim.cjs');
  fs.writeFileSync(shim, fs.readFileSync(path.join(ROOT, 'mcp', 'desktop.cjs'), 'utf8')
    .replace('createRequire(process.execPath)', 'createRequire(' + JSON.stringify(path.join(ROOT, 'x.js')) + ')'));
  const [cmd, pre] = exe && fs.existsSync(exe) ? [exe, ['--mcp']] : [process.execPath, [shim]];
  const file = path.join(dir, '일기', '오늘.txt');
  fs.mkdirSync(path.dirname(file)); fs.writeFileSync(file, '병원');
  const grade = (memory) => spawnSync(cmd, pre.concat(['--attach-grade']), { input: JSON.stringify({ file, memory }), encoding: 'utf8' });
  const rules = (r) => fs.writeFileSync(path.join(dir, 'rules.json'), typeof r === 'string' ? r : JSON.stringify(Object.assign({ schema: 'urtzi.rules/1', root: dir, leases: [] }, r)));
  assert.equal(grade(null).stdout, 'normal', 'no memory folder: normal');
  assert.equal(grade(dir).stdout, 'normal', 'no rules file: normal');
  rules({ grades: [{ path: '일기/', grade: 'sensitive' }] }); assert.equal(grade(dir).stdout, 'sensitive');
  rules({ grades: [{ path: '일기/오늘.txt', grade: 'blocked' }] }); assert.equal(grade(dir).stdout, 'blocked');
  rules({ root: path.join(dir, '다른 곳'), grades: [] }); assert.equal(grade(dir).stdout, 'normal', 'outside the rules root: default, not refused');
  rules({ root: path.join(dir, '다른 곳'), default: 'sensitive', grades: [] }); assert.equal(grade(dir).stdout, 'sensitive', 'default grade applies');
  rules('{'); assert.notEqual(grade(dir).status, 0, 'broken rules file fails');
  console.log('PASS attachment grades: no folder limit, grades and default apply, broken rules fail');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
