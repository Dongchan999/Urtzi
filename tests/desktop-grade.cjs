'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {spawnSync} = require('node:child_process');
const exe = path.resolve(__dirname, '../Urtzi.exe');
// Urtzi.exe --mcp runs mcp/desktop.cjs on Windows' own JavaScript runtime (no Node).
if (process.platform !== 'win32' || !fs.existsSync(exe)) { console.log('SKIP selection grades: needs the built Urtzi.exe on Windows'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-selection-'));
try {
  const root = path.join(dir, '문서');
  fs.mkdirSync(root);
  const file = path.join(root, '발췌.txt');
  fs.writeFileSync(file, 'local test');
  function grade(target) {
    return spawnSync(exe, ['--mcp', '--selection-grade'], {
      input: JSON.stringify({file:target, root, memory:dir}), encoding:'utf8', env:{...process.env, PATH:''}
    });
  }
  assert.equal(grade(file).stdout, 'normal');
  const rules = {schema:'urtzi.rules/1', root, grades:[], leases:[]};
  for (const expected of ['sensitive', 'blocked']) {
    rules.grades = [{path:'발췌.txt', grade:expected}];
    fs.writeFileSync(path.join(dir,'rules.json'), JSON.stringify(rules));
    assert.equal(grade(file).stdout, expected);
  }
  assert.equal(grade(__filename).stdout, 'blocked');
  fs.writeFileSync(path.join(dir,'rules.json'), '{');
  assert.notEqual(grade(file).status, 0);
  console.log('PASS selection grades without Node on PATH');
} finally {fs.rmSync(dir, {recursive:true, force:true});}
