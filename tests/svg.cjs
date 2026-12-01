'use strict';
// node tests/svg.cjs — render --svg: the paint commands as SVG (text in the engine's places,
// rectangles, chart paths, embedded pictures), deterministic, escaped.
const assert = require('assert').strict;
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const CLI = path.join(__dirname, '..', 'cli', 'urtzi.js');
const run = (...a) => execFileSync(process.execPath, [CLI, ...a], { encoding: 'utf8' });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'urtzi-svg-'));
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const file = path.join(tmp, 'a.html');
fs.writeFileSync(file, '<h1>제목 &amp; "따옴표" <b>굵게</b></h1><div style="background:#eef;border:1px solid #99a;padding:4px">상자</div><img src="' + png + '" width="20" height="10">');
const svg = run('render', file, '--width', '400', '--svg', '-');
assert(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="400"'));
assert(/<text [^>]*font-size="32"[^>]*font-weight="700"[^>]*>제목<\/text>/.test(svg) || /font-size="32"/.test(svg), 'heading font');
assert(svg.includes('&amp;') && svg.includes('&quot;따옴표&quot;') && !svg.includes('"따옴표"<'), 'escaped');
assert(/<rect [^>]*fill="#eef"[^>]*stroke="#99a"/.test(svg), 'box background and border');
assert(svg.includes('<image ') && svg.includes('href="data:image/png;base64,'), 'embedded picture');
// the text pieces are the render's text commands, in the same places
const json = JSON.parse(run('render', file, '--width', '400', '--commands'));
const texts = json.commands.filter((c) => c.t === 'text' && c.text.trim());
assert.equal((svg.match(/<text /g) || []).length, texts.length);
for (const c of texts) assert(svg.includes('x="' + Math.round(c.x * 100) / 100 + '" y="' + Math.round(c.y * 100) / 100 + '"'), 'place of ' + c.text);
assert.equal(run('render', file, '--width', '400', '--svg', '-'), svg, 'deterministic');
// to a file: the JSON says where
const out = JSON.parse(run('render', path.join(__dirname, '..', 'examples', 'chart-table.html'), '--svg', path.join(tmp, 'chart.svg')));
assert.equal(out.schema, 'urtzi.layout/1#svg');
const chart = fs.readFileSync(path.join(tmp, 'chart.svg'), 'utf8');
assert(out.bytes === Buffer.byteLength(chart) && chart.includes('<path d="M') || chart.includes('<rect '), 'chart drawn');
console.log('PASS svg: text in engine places, boxes, pictures, escaping, deterministic, file output');
