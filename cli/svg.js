// SVG from the engine's paint commands: `node cli/urtzi.js render <file> --svg out.svg`.
//
// The same commands the app and canvas draw, written as SVG elements: rectangles, text,
// lines, vector paths and arcs, pictures (data: URLs the document carries; others become the
// same "no picture" box the app draws). Text keeps the engine's line breaks and places; the
// glyphs are drawn by whatever reads the SVG, so with the approximate measure (no --font)
// letters can come out wider or narrower than the places they were given.
'use strict';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n = (v) => Math.round(Number(v) * 100) / 100;
// "700 italic 16px Malgun Gothic" -> SVG font attributes
function fontAttrs(font) {
  const m = /^\s*((?:normal|italic|oblique|bold|bolder|lighter|\d{3})\s+)*([\d.]+)px\s+(.*)$/.exec(String(font || ''));
  if (!m) return 'font-size="16"';
  const words = String(font).slice(0, String(font).indexOf(m[2] + 'px')).trim().split(/\s+/).filter(Boolean);
  const weight = words.find((w) => /^(\d{3}|bold|bolder|lighter)$/.test(w));
  const style = words.find((w) => /^(italic|oblique)$/.test(w));
  return 'font-size="' + n(m[2]) + '" font-family="' + esc(m[3]) + '"' + (weight && weight !== '400' ? ' font-weight="' + weight + '"' : '') + (style ? ' font-style="' + style + '"' : '');
}
function pathData(d) {
  return d.map((p) => p[0] + p.slice(1).map(n).join(' ')).join(' ');
}
function arcData(c) {
  const delta = c.a1 - c.a0;
  if (!(c.r > 0) || !delta) return null;
  const full = Math.abs(delta) >= 2 * Math.PI;
  if (full) return 'M' + n(c.cx + c.r) + ' ' + n(c.cy) + ' A' + n(c.r) + ' ' + n(c.r) + ' 0 1 1 ' + n(c.cx - c.r) + ' ' + n(c.cy) + ' A' + n(c.r) + ' ' + n(c.r) + ' 0 1 1 ' + n(c.cx + c.r) + ' ' + n(c.cy) + ' Z';
  const end = c.a0 + delta, large = Math.abs(delta) > Math.PI ? 1 : 0, sweep = delta > 0 ? 1 : 0;
  const x0 = c.cx + c.r * Math.cos(c.a0), y0 = c.cy + c.r * Math.sin(c.a0), x1 = c.cx + c.r * Math.cos(end), y1 = c.cy + c.r * Math.sin(end);
  return (c.fill ? 'M' + n(c.cx) + ' ' + n(c.cy) + ' L' : 'M') + n(x0) + ' ' + n(y0) + ' A' + n(c.r) + ' ' + n(c.r) + ' 0 ' + large + ' ' + sweep + ' ' + n(x1) + ' ' + n(y1) + (c.fill ? ' Z' : '');
}

function toSvg(commands, opts) {
  opts = opts || {};
  const images = opts.images || {};
  const first = commands[0] && commands[0].t === 'clear' ? commands[0] : null;
  const width = n(opts.width || (first && first.w) || 760), height = n(opts.height || (first && first.h) || 100);
  const out = ['<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '">'];
  if (opts.title) out.push('<title>' + esc(opts.title) + '</title>');
  let clips = 0, skipped = 0;
  for (let c of commands) {
    let wrap = null;
    if (c.svgClip) { const id = 'c' + (++clips); out.push('<clipPath id="' + id + '"><rect x="' + n(c.svgClip[0]) + '" y="' + n(c.svgClip[1]) + '" width="' + n(c.svgClip[2]) + '" height="' + n(c.svgClip[3]) + '"/></clipPath>'); wrap = id; }
    else if (c.table && c.t !== 'tableBar' && c.clipW > 0) { const id = 'c' + (++clips); out.push('<clipPath id="' + id + '"><rect x="' + n(c.clipX) + '" y="0" width="' + n(c.clipW) + '" height="' + height + '"/></clipPath>'); wrap = id; }
    if (wrap) out.push('<g clip-path="url(#' + wrap + ')">');
    switch (c.t) {
      case 'clear': out.push('<rect width="100%" height="100%" fill="' + esc(c.color || '#ffffff') + '"/>'); break;
      case 'rect':
        out.push('<rect x="' + n(c.x) + '" y="' + n(c.y) + '" width="' + n(Math.max(0, c.w)) + '" height="' + n(Math.max(0, c.h)) + '"' + (c.r > 0 ? ' rx="' + n(c.r) + '"' : '') +
          ' fill="' + esc(c.fill || 'none') + '"' + (c.stroke && c.sw ? ' stroke="' + esc(c.stroke) + '" stroke-width="' + n(c.sw) + '"' : '') + '/>');
        break;
      case 'text':
        if (!c.text || !c.text.trim()) break;
        out.push('<text x="' + n(c.x) + '" y="' + n(c.y) + '" dominant-baseline="' + (c.baseline === 'alphabetic' ? 'alphabetic' : 'central') + '" ' + fontAttrs(c.font) +
          ' fill="' + esc(c.color || '#111') + '" xml:space="preserve">' + esc(c.text) + '</text>');
        break;
      case 'line': out.push('<line x1="' + n(c.x1) + '" y1="' + n(c.y) + '" x2="' + n(c.x2) + '" y2="' + n(c.y) + '" stroke="' + esc(c.color || '#111') + '" stroke-width="1"/>'); break;
      case 'leader':
        out.push('<line x1="' + n(c.x1) + '" y1="' + n(c.y) + '" x2="' + n(c.x2) + '" y2="' + n(c.y) + '" stroke="' + esc(c.color || '#111') + '" stroke-width="1"' +
          (c.pattern === 'dot' || c.pattern === 'middleDot' ? ' stroke-dasharray="1 3"' : c.pattern === 'hyphen' ? ' stroke-dasharray="4 3"' : '') + '/>');
        break;
      case 'path': case 'arc': {
        const d = c.t === 'path' ? pathData(c.d || []) : arcData(c);
        if (!d) break;
        out.push('<path d="' + d + '" fill="' + esc(c.fill || 'none') + '"' + (c.stroke && c.sw > 0 ? ' stroke="' + esc(c.stroke) + '" stroke-width="' + n(c.sw) + '"' +
          (c.cap ? ' stroke-linecap="' + esc(c.cap) + '"' : '') + (c.join ? ' stroke-linejoin="' + esc(c.join) + '"' : '') + (c.dash && c.dash.length ? ' stroke-dasharray="' + c.dash.map(n).join(' ') + '"' : '') : '') + '/>');
        break;
      }
      case 'image': {
        const src = images[c.ref || c.key];
        if (src && /^data:image\//i.test(src)) out.push('<image x="' + n(c.x) + '" y="' + n(c.y) + '" width="' + n(c.w) + '" height="' + n(c.h) + '" preserveAspectRatio="none" href="' + esc(src) + '"/>');
        else out.push('<rect x="' + n(c.x) + '" y="' + n(c.y) + '" width="' + n(c.w) + '" height="' + n(c.h) + '" fill="#fff1d3"/><text x="' + n(c.x + 4) + '" y="' + n(c.y + c.h / 2) +
          '" dominant-baseline="central" font-size="12" fill="#683c13">이미지 없음</text>');
        break;
      }
      case 'tableBar': {
        const thumb = Math.max(12, c.w * c.w / (c.w + c.range));
        out.push('<rect x="' + n(c.x) + '" y="' + n(c.y) + '" width="' + n(c.w) + '" height="' + n(c.h) + '" fill="#e0e9e5"/><rect x="' + n(c.x) + '" y="' + n(c.y + 2) + '" width="' + n(thumb) + '" height="' + n(c.h - 4) + '" fill="#708b80"/>');
        break;
      }
      case 'link': break;   // a clickable area, nothing to draw
      default: skipped++;
    }
    if (wrap) out.push('</g>');
  }
  if (skipped) out.push('<!-- ' + skipped + ' commands of kinds SVG output does not draw -->');
  out.push('</svg>');
  return out.join('\n') + '\n';
}

module.exports = { toSvg };
