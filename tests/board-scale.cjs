'use strict';
// node tests/board-scale.cjs — layoutBoard search pruning must not change any result.
// The pinned hashes were produced by the unpruned 0.4.0 search on the same inputs.
const assert = require('assert').strict, crypto = require('crypto');
const E = require('../engine/urtzi-engine.js');
const cards = (n, kinds) => Array.from({ length: n }, (_, i) => ({ id: 'c' + i, w: [200, 140, 260][i % 3], h: 60 + (i * 37 % 90), kin: 'k' + (i % kinds), avoids: i % 11 === 0 ? ['k1'] : [], likes: i % 7 === 0 ? ['k2'] : [] }));
function run(n, kinds) {
  const list = cards(n, kinds);
  const a = E.layoutBoard(list, 1100, {});
  const b = E.layoutBoard(list, 1000, { previous: a.items, inertia: 1 });
  const c = E.layoutBoard(list.concat([{ id: 'new', w: 200, h: 80, kin: 'k0' }]), 1000, { previous: b.items, inertia: 1, pins: { c3: { x: 500, y: 40 } } });
  const d = E.layoutBoard(list, 620, { previous: c.items, inertia: 0, gap: 4, pull: 1.2 });
  return crypto.createHash('sha256').update(JSON.stringify([a.items, b.items, c.items, d.items, b.movedFraction, c.explain('c5')])).digest('hex');
}
const pinned = { '20/4': '850cca85df191f48b884d6e28561453d4b388d8124c9794645dd7db2c095ee02', '60/3': '784ae65721e9497837a328b47088e494afd937acf6c90b3f7919c64d0697fc90', '100/5': '7bd5d40a9a3f2abc2e66159939a0e143a8ea0a35a583d6b8d6903288123a723b' };
const got = {};
for (const key of Object.keys(pinned)) {
  const [n, k] = key.split('/').map(Number);
  got[key] = run(n, k);
}
if (process.argv[2] === '--print') { console.log(JSON.stringify(got)); process.exit(0); }
for (const key of Object.keys(pinned)) assert.equal(got[key], pinned[key], 'board ' + key);
const list = cards(300, 4), t = process.hrtime.bigint();
const first = E.layoutBoard(list, 1100, {});
E.layoutBoard(list, 1000, { previous: first.items, inertia: 1 });
console.log('PASS board pruning matches 0.4.0 results; 300 cards first+resize', (Number(process.hrtime.bigint() - t) / 1e6).toFixed(0), 'ms (not asserted)');
