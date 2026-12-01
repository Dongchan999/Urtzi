'use strict';
// node tests/run-node-tests.cjs (npm test) — every tests/*.cjs in turn; stops at the first failure.
const fs = require('fs'), path = require('path');
const { spawnSync } = require('child_process');
const self = path.basename(__filename);
let failed = 0;
for (const name of fs.readdirSync(__dirname).filter((f) => f.endsWith('.cjs') && f !== self).sort()) {
  const r = spawnSync(process.execPath, [path.join(__dirname, name)], { encoding: 'utf8' });
  const last = (r.stdout || '').trim().split('\n').pop();
  if (r.status === 0) console.log('ok   ' + name + (last ? '  ' + last.slice(0, 100) : ''));
  else { failed++; console.log('FAIL ' + name + '\n' + (r.stderr || r.stdout || '').trim().split('\n').slice(0, 12).join('\n')); break; }
}
process.exit(failed ? 1 : 0);
