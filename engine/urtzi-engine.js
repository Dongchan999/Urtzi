/*! Urtzi Layout Engine · shared core 0.4.3
 * 브라우저의 DOM·CSS 레이아웃을 쓰지 않는 독립 파이프라인.
 *
 *   HTML ─parse→ DOM ─style→ 계산된 스타일 ─build→ 박스 트리
 *        ─layout→ (블록 흐름 | 텍스트 줄바꿈 | 평형 레이아웃) ─paint→ 디스플레이 리스트 ─→ 캔버스
 *
 * 평형 레이아웃(layout: field): 항목들을 힘의 평형 상태로 배치한다.
 *   중력  : 항목은 위쪽 모서리(왼쪽/오른쪽/가운데)로 떨어져 서로 부딪히는 곳에서 멈춘다.
 *   압력  : 남는 폭은 모든 열이 똑같이 나눠 갖는다(열 수와 항목별 열 폭은 want에서 나온다).
 *   친화력: kin/likes/avoids 규칙이 있으면, 중력 평형인 배치 중 친화력 에너지가 가장 낮은 배치를 고른다.
 * 화면 폭이 바뀌면 평형점이 달라지고, 항목은 스프링으로 새 평형점까지 이동한다. 미디어 쿼리는 없다.
 */
(function (root) {
  'use strict';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /* ================================================================
   * 1. HTML 파서 (브라우저 파서를 쓰지 않는다)
   * ================================================================ */
  const VOID = new Set(['br', 'img', 'hr', 'input', 'meta', 'link']);
  const RAWTEXT = new Set(['style', 'script']);
  const BLOCKY = new Set(['div', 'p', 'section', 'article', 'header', 'footer', 'main', 'nav', 'aside', 'ul', 'ol', 'li',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'hr']);
  const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', mdash: '—', ndash: '–' };

  function decode(s) {
    if (s.indexOf('&') < 0) return s;
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const c = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        try { return String.fromCodePoint(c); } catch (_) { return m; }
      }
      const v = ENT[e.toLowerCase()];
      return v === undefined ? m : v;
    });
  }

  function parseHTML(src) {
    const rootNode = { type: 'element', tag: '#root', attrs: {}, children: [], parent: null };
    let cur = rootNode, i = 0;
    const n = src.length;
    const add = (node) => { node.parent = cur; cur.children.push(node); return node; };
    const text = (s) => {
      if (!s) return;
      const last = cur.children[cur.children.length - 1];
      if (last && last.type === 'text') last.text += s; else add({ type: 'text', text: s });
    };
    const startRe = /<([a-zA-Z][a-zA-Z0-9:_.-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/y;
    const attrRe = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    while (i < n) {
      const lt = src.indexOf('<', i);
      if (lt < 0) { text(decode(src.slice(i))); break; }
      if (lt > i) text(decode(src.slice(i, lt)));
      i = lt;
      if (src.startsWith('<!--', i)) { const e = src.indexOf('-->', i + 4); i = e < 0 ? n : e + 3; continue; }
      const nx = src[i + 1] || '';
      if (nx === '!' || nx === '?') { const e = src.indexOf('>', i); i = e < 0 ? n : e + 1; continue; }
      if (nx === '/') {
        const e = src.indexOf('>', i);
        const name = src.slice(i + 2, e < 0 ? n : e).trim().toLowerCase();
        i = e < 0 ? n : e + 1;
        let p = cur;
        while (p && p !== rootNode && p.tag !== name) p = p.parent;
        if (p && p !== rootNode) cur = p.parent;
        continue;
      }
      startRe.lastIndex = i;
      const m = startRe.exec(src);
      if (!m) { text('<'); i++; continue; }
      i = startRe.lastIndex;
      const tag = m[1].toLowerCase();
      const attrs = {};
      let a;
      attrRe.lastIndex = 0;
      while ((a = attrRe.exec(m[2]))) {
        const v = a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] !== undefined ? a[4] : '';
        attrs[a[1].toLowerCase()] = decode(v);
      }
      if (cur.tag === 'p' && BLOCKY.has(tag)) cur = cur.parent;
      if (tag === 'li' && cur.tag === 'li') cur = cur.parent;
      const el = add({ type: 'element', tag, attrs, children: [], parent: null });
      if (RAWTEXT.has(tag) && !m[3]) {
        const re = new RegExp('</' + tag + '\\s*>', 'i');
        const mm = re.exec(src.slice(i));
        const end = mm ? i + mm.index : n;
        el.children.push({ type: 'text', text: src.slice(i, end), parent: el });
        i = mm ? end + mm[0].length : n;
        continue;
      }
      if (!VOID.has(tag) && !m[3]) cur = el;
    }
    return rootNode;
  }

  function findTag(node, tag) {
    if (node.tag === 'svg') return null;
    if (node.type === 'element' && node.tag === tag) return node;
    for (const c of node.children || []) { const r = findTag(c, tag); if (r) return r; }
    return null;
  }
  function collectTag(node, tag, out) {
    if (node.tag === 'svg') return out;
    if (node.type === 'element' && node.tag === tag) out.push(node);
    for (const c of node.children || []) collectTag(c, tag, out);
    return out;
  }

  /* ================================================================
   * 2. 스타일시트: 파서, 선택자, 캐스케이드
   * ================================================================ */
  function parseDecls(body) {
    const out = [];
    for (const part of body.split(';')) {
      const k = part.indexOf(':');
      if (k < 0) continue;
      const prop = part.slice(0, k).trim().toLowerCase();
      let val = part.slice(k + 1).trim();
      let imp = false;
      if (/!important\s*$/i.test(val)) { imp = true; val = val.replace(/!important\s*$/i, '').trim(); }
      if (prop && val) out.push({ prop, val, imp });
    }
    return out;
  }

  function parseCompound(t) {
    const m = t.match(/^(\*|[a-zA-Z][\w-]*)?((?:[#.][\w-]+)*)$/);
    if (!m) return null;
    const c = { tag: m[1] && m[1] !== '*' ? m[1].toLowerCase() : null, id: null, cls: [] };
    for (const p of m[2].match(/[#.][\w-]+/g) || []) { if (p[0] === '#') c.id = p.slice(1); else c.cls.push(p.slice(1)); }
    return c;
  }
  function parseSelector(s) {
    const toks = s.replace(/\s*>\s*/g, ' > ').split(/\s+/).filter(Boolean);
    const out = [];
    let comb = ' ';
    for (const t of toks) {
      if (t === '>') { comb = '>'; continue; }
      const c = parseCompound(t);
      if (!c) return null;
      out.push({ c, comb });
      comb = ' ';
    }
    return out.length ? out : null;
  }
  const specificity = (sel) => {
    let a = 0, b = 0, c = 0;
    for (const { c: k } of sel) { if (k.id) a++; b += k.cls.length; if (k.tag) c++; }
    return a * 10000 + b * 100 + c;
  };
  function matchCompound(node, c) {
    if (node.type !== 'element') return false;
    if (c.tag && node.tag !== c.tag) return false;
    if (c.id && node.attrs.id !== c.id) return false;
    if (c.cls.length) {
      const cl = (node.attrs.class || '').split(/\s+/);
      for (const k of c.cls) if (!cl.includes(k)) return false;
    }
    return true;
  }
  function matchSel(node, sel, idx) {
    if (idx === undefined) idx = sel.length - 1;
    const { c, comb } = sel[idx];
    if (!matchCompound(node, c)) return false;
    if (idx === 0) return true;
    if (comb === '>') return !!node.parent && matchSel(node.parent, sel, idx - 1);
    for (let p = node.parent; p; p = p.parent) if (matchSel(p, sel, idx - 1)) return true;
    return false;
  }

  function parseSheet(text, origin) {
    text = text.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [];
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m, order = 0;
    while ((m = re.exec(text))) {
      const selText = m[1].trim();
      if (selText.startsWith('@')) continue;
      const decls = parseDecls(m[2]);
      for (const s of selText.split(',')) {
        const sel = parseSelector(s.trim());
        if (sel) rules.push({ sel, spec: specificity(sel), decls, origin, order: order++ });
      }
    }
    return rules;
  }

  const UA = parseSheet(`
    html, body { display: block; }
    div, section, article, header, footer, main, nav, aside, p, ul, ol, h1, h2, h3, h4, h5, h6, blockquote, pre { display: block; }
    li { display: list-item; }
    details, summary, figure, figcaption, dl, dt, dd, form, fieldset, legend, address, center, hgroup, menu, search { display: block; }
    dd { margin-left: 40px; }
    head, style, script, title, meta, link, noscript, template { display: none; }
    svg, table { display: block; }
    h1 { font-size: 2em; font-weight: 700; margin: 0.67em 0; }
    h2 { font-size: 1.5em; font-weight: 700; margin: 0.75em 0; }
    h3 { font-size: 1.17em; font-weight: 700; margin: 0.83em 0; }
    h4, h5, h6 { font-weight: 700; margin: 1em 0; }
    p { margin: 1em 0; }
    ul, ol { margin: 1em 0; padding-left: 28px; }
    li { margin: 0.25em 0; }
    strong, b { font-weight: 700; }
    em, i { font-style: italic; }
    a { color: #2563eb; text-decoration: underline; }
    code { font-family: ui-monospace, Menlo, Consolas, monospace; }
  `, 0);

  /* ---- 색 ---- */
  // CSS colors to what every host paints the same way: '#rrggbb', 'rgba(r,g,b,a)' or a
  // color name. light-dark(a, b) is read as its light value a (Urtzi reads light pages);
  // var(--x, fallback) as its fallback; undefined for anything else (the caller decides).
  function splitTop(s, sep) {
    const out = []; let depth = 0, cur = '';
    for (const ch of s) {
      if (ch === '(') depth++; else if (ch === ')') depth--;
      if (depth === 0 && sep.test(ch)) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  const NAMED = new Set('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(' '));
  const hex2 = (n) => ('0' + Math.max(0, Math.min(255, Math.round(n))).toString(16)).slice(-2);
  function rgbOut(r, g, b, a) {
    if (!(a < 1)) return '#' + hex2(r) + hex2(g) + hex2(b);
    return 'rgba(' + [r, g, b].map((n) => Math.max(0, Math.min(255, Math.round(n)))).join(',') + ',' + Math.max(0, Math.round(a * 1000) / 1000) + ')';
  }
  function channel(t, scale) { t = String(t).trim(); return /%$/.test(t) ? parseFloat(t) * scale / 100 : parseFloat(t); }
  function cssColor(v, current) {
    if (v == null) return undefined;
    v = String(v).replace(/!important/i, '').trim();
    let m;
    if ((m = /^light-dark\((.*)\)$/i.exec(v))) return cssColor(splitTop(m[1], /,/)[0], current);
    if ((m = /^var\((.*)\)$/i.exec(v))) { const a = splitTop(m[1], /,/); return a.length > 1 ? cssColor(a.slice(1).join(','), current) : undefined; }
    if (/^currentcolor$/i.test(v)) return current;
    if (/^transparent$/i.test(v)) return 'transparent';
    if ((m = /^rgba?\((.*)\)$/i.exec(v))) {
      const p = m[1].replace('/', ' / ').split(/[\s,]+/).filter((x) => x && x !== '/');
      if (p.length < 3 || p.slice(0, 3).some((x) => isNaN(parseFloat(x)))) return undefined;
      return rgbOut(channel(p[0], 255), channel(p[1], 255), channel(p[2], 255), p[3] !== undefined ? channel(p[3], 1) : 1);
    }
    if ((m = /^hsla?\((.*)\)$/i.exec(v))) {
      const p = m[1].replace('/', ' / ').split(/[\s,]+/).filter((x) => x && x !== '/');
      if (p.length < 3) return undefined;
      const h = ((parseFloat(p[0]) % 360) + 360) % 360 / 360, s = parseFloat(p[1]) / 100, l = parseFloat(p[2]) / 100;
      if ([h, s, l].some(isNaN)) return undefined;
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s, k = 2 * l - q;
      const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? k + (q - k) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? k + (q - k) * (2 / 3 - t) * 6 : k; };
      return rgbOut(f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255, p[3] !== undefined ? channel(p[3], 1) : 1);
    }
    if ((m = /^#([0-9a-f]{4}|[0-9a-f]{8})$/i.exec(v))) {
      const x = m[1].length === 4 ? m[1].split('').map((c) => c + c).join('') : m[1];
      return rgbOut(parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16), parseInt(x.slice(6, 8), 16) / 255);
    }
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v) || NAMED.has(v.toLowerCase())) return v;
    return undefined;
  }
  // The color a background paints: a plain color, or the first color of a gradient
  // (Urtzi paints flat colors); images and unknown values paint nothing.
  function backgroundColor(v, current) {
    if (v == null) return null;
    for (const tok of splitTop(String(v).replace(/!important/i, ''), /[\s]/)) {
      const g = /^(?:repeating-)?(?:linear|radial|conic)-gradient\((.*)\)$/i.exec(tok);
      if (g) { for (const stop of splitTop(g[1], /,/)) { const c = cssColor(splitTop(stop, /\s/)[0], current); if (c !== undefined) return c === 'transparent' ? null : c; } continue; }
      const c = cssColor(tok, current);
      if (c !== undefined) return c === 'transparent' ? null : c;
    }
    return null;
  }

  /* ---- 값 해석 ---- */
  function len(v, em) {
    if (v === undefined) return undefined;
    v = String(v).trim();
    if (v === 'auto' || v === '' || v === 'none') return null;
    const m = /^(-?[\d.]+)(px|em|rem|%|pt)?$/.exec(v);
    if (!m) return undefined;
    const n = parseFloat(m[1]);
    switch (m[2]) {
      case 'em': return n * em;
      case 'rem': return n * 16;
      case '%': return { pct: n / 100 };
      case 'pt': return (n * 4) / 3;
      default: return n;
    }
  }
  const px = (v, fallback) => (typeof v === 'number' ? v : fallback);
  function expandSides(v) {
    const p = String(v).trim().split(/\s+/);
    if (p.length === 1) return [p[0], p[0], p[0], p[0]];
    if (p.length === 2) return [p[0], p[1], p[0], p[1]];
    if (p.length === 3) return [p[0], p[1], p[2], p[1]];
    return [p[0], p[1], p[2], p[3]];
  }
  function sides(v, em) {
    return v === undefined ? undefined : expandSides(v).map((s) => px(len(s, em), 0));
  }

  const INHERITED = ['color', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'textAlign', 'lineHeightSpec'];
  const ROOT_STYLE = {
    color: '#111111', fontFamily: 'system-ui, sans-serif', fontSize: 16, fontWeight: '400', fontStyle: 'normal',
    textAlign: 'left', lineHeightSpec: { mul: 1.5 },
  };

  function applyDecl(props, d) {
    const p = d.prop, v = d.val;
    if (p === 'margin') {
      const values = expandSides(v);
      ['top','right','bottom','left'].forEach((side,i) => { props['margin-' + side] = values[i]; });
      return;
    }
    if (p === 'border') {
      const m = v.match(/^(\S+)\s+(?:\S+)\s+(.+)$/) || v.match(/^(\S+)\s+(.+)$/);
      if (m) { props['border-width'] = m[1]; props['border-color'] = m[m.length - 1]; }
      return;
    }
    if (p === 'flex') {
      // Shorthand into its longhands, so a later flex-grow/-shrink/-basis still wins as in CSS.
      const f = flexShorthand(v);
      if (f) { props['flex-grow'] = f[0]; props['flex-shrink'] = f[1]; props['flex-basis'] = f[2]; }
      return;
    }
    props[p] = v;
  }
  // CSS `flex`: none | [ <grow> <shrink>? || <basis> ]. A number alone means `n 1 0%`,
  // a basis alone means `1 1 basis`. Returns [grow, shrink, basis] as strings, or null.
  function flexShorthand(v) {
    const t = String(v).trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (t.length === 1 && t[0] === 'none') return ['0', '0', 'auto'];
    if (t.length === 1 && t[0] === 'auto') return ['1', '1', 'auto'];
    if (t.length === 1 && t[0] === 'initial') return ['0', '1', 'auto'];
    const nums = [];
    let basis = null;
    for (const x of t) {
      if (/^(\d+\.?\d*|\.\d+)$/.test(x) && nums.length < 2 && (basis === null || nums.length === 0)) nums.push(x);
      else if (basis === null) basis = x;
      else return null;
    }
    if (nums.length) return [nums[0], nums[1] || '1', basis || '0%'];
    return basis ? ['1', '1', basis] : null;
  }

  function computeStyles(node, parentCs, rules, ctx) {
    if (node.type === 'text') return;
    if (node.tag === 'svg') {
      node.cs = Object.assign({}, parentCs || ROOT_STYLE, {display:'block', margin:[0,0,0,0], padding:[0,0,0,0],
        borderWidth:0, background:null, width:null, height:null, maxWidth:null, minWidth:null, layout:'flow',
        clear:null, flexGrow:0, flexShrink:1, flexBasis:null});
      return;
    }
    const matched = [];
    for (const r of rules) if (matchSel(node, r.sel)) matched.push(r);
    matched.sort((a, b) => a.origin - b.origin || a.spec - b.spec || a.order - b.order);
    const props = {};
    const important = [];
    for (const r of matched) for (const d of r.decls) { applyDecl(props, d); if (d.imp) important.push(d); }
    if (node.attrs.style) for (const d of parseDecls(node.attrs.style)) { applyDecl(props, d); if (d.imp) important.push(d); }
    for (const d of important) applyDecl(props, d);

    const cs = Object.assign({}, parentCs ? pick(parentCs, INHERITED) : ROOT_STYLE);
    const parentFs = parentCs ? parentCs.fontSize : 16;
    if (props.color) { const c = cssColor(props.color, cs.color); if (c !== undefined) cs.color = c; }
    if (props['font-family']) cs.fontFamily = props['font-family'];
    if (props['font-weight']) cs.fontWeight = props['font-weight'] === 'bold' ? '700' : props['font-weight'];
    if (props['font-style']) cs.fontStyle = props['font-style'];
    if (props['text-align']) cs.textAlign = props['text-align'];
    if (props['font-size']) { const f = len(props['font-size'], parentFs); if (typeof f === 'number') cs.fontSize = f; else if (f && f.pct) cs.fontSize = parentFs * f.pct; }
    if (props['line-height']) {
      const s = props['line-height'].trim();
      if (/^[\d.]+$/.test(s)) cs.lineHeightSpec = { mul: parseFloat(s) };
      else { const l = len(s, cs.fontSize); if (typeof l === 'number') cs.lineHeightSpec = { px: l }; }
    }
    cs.lineHeight = cs.lineHeightSpec.px !== undefined ? cs.lineHeightSpec.px : cs.lineHeightSpec.mul * cs.fontSize;
    const em = cs.fontSize;

    cs.display = props.display || 'inline';
    cs.floatSide = /^(left|right)$/.test(props.float) ? props.float : null;
    cs.flexRow = /^(inline-)?flex$/.test(cs.display) && (!props['flex-direction'] || props['flex-direction']==='row') && (!props['flex-wrap'] || props['flex-wrap']==='nowrap' || props['flex-wrap']==='wrap');
    cs.flexWrap = cs.flexRow && props['flex-wrap']==='wrap';
    // clear: a block or float starts below the earlier floats on that side (inline-start/-end read as left/right).
    const clearValue = String(props.clear || '').trim().toLowerCase();
    cs.clear = clearValue === 'both' ? 'both' : /^(left|inline-start)$/.test(clearValue) ? 'left' : /^(right|inline-end)$/.test(clearValue) ? 'right' : null;
    // As an item of a flex row: grow and shrink factors, and the basis (null: auto, the item's width or content).
    const flexGrow = parseFloat(props['flex-grow']), flexShrink = parseFloat(props['flex-shrink']);
    cs.flexGrow = flexGrow > 0 ? flexGrow : 0;
    cs.flexShrink = flexShrink >= 0 ? flexShrink : 1;
    const flexBasis = props['flex-basis'] !== undefined ? len(String(props['flex-basis']).toLowerCase(), em) : null;
    cs.flexBasis = flexBasis === undefined ? null : flexBasis;
    // rowGap: the gap between items in a row (CSS column-gap); lineGap: between wrapped lines (CSS row-gap).
    const gaps = String(props.gap || '').trim().split(/\s+/);
    cs.rowGap = Math.max(0, px(len(props['column-gap'] || gaps[1] || gaps[0] || '0', em), 0));
    cs.lineGap = Math.max(0, px(len(props['row-gap'] || gaps[0] || '0', em), 0));
    cs.justify = props['justify-content'];
    cs.alignItems = props['align-items'];
    if (!props.display && node.attrs['data-for'] && (node.tag === 'table' || node.tag === 'figure')) cs.display = 'block';
    cs.margin = [0, 0, 0, 0];
    cs.autoLeft = props['margin-left'] === 'auto';
    cs.autoRight = props['margin-right'] === 'auto';
    cs.padding = sides(props.padding, em) || [0, 0, 0, 0];
    for (const [k, i] of [['margin-top', 0], ['margin-right', 1], ['margin-bottom', 2], ['margin-left', 3]]) if (props[k]) cs.margin[i] = px(len(props[k], em), 0);
    for (const [k, i] of [['padding-top', 0], ['padding-right', 1], ['padding-bottom', 2], ['padding-left', 3]]) if (props[k]) cs.padding[i] = px(len(props[k], em), 0);
    cs.borderWidth = props['border-width'] ? px(len(props['border-width'], em), 0) : 0;
    cs.borderColor = props['border-color'] ? (cssColor(props['border-color'], cs.color) || cs.color || '#000') : '#000';
    cs.radius = props['border-radius'] ? px(len(props['border-radius'], em), 0) : 0;
    cs.background = backgroundColor(props['background-color'] !== undefined && props.background === undefined ? props['background-color'] : props.background !== undefined ? props.background : props['background-color'], cs.color);
    cs.textDecoration = props['text-decoration'] || (parentCs && parentCs.textDecoration) || 'none';
    cs.width = props.width !== undefined ? len(props.width, em) : null;
    cs.minWidth = props['min-width'] !== undefined ? len(props['min-width'], em) : null;
    cs.maxWidth = props['max-width'] !== undefined ? len(props['max-width'], em) : null;
    cs.height = props.height !== undefined ? len(props.height, em) : null;

    // Urtzi 속성: 공간의 규칙
    cs.layout = props.layout || 'flow';
    if(node.tag==='table') {cs.tableBalance=props['table-layout']==='balance';cs.tableCards=props['table-narrow']==='cards';}
    cs.textWrap = props['text-wrap'] || (parentCs && parentCs.textWrap) || 'wrap';
    cs.gap = props.gap !== undefined ? px(len(props.gap, em), 16) : 16;
    cs.want = props.want !== undefined ? len(props.want, em) : null;
    cs.grow = props.grow !== undefined ? parseFloat(props.grow) : null;
    cs.anchor = props.anchor || 'left';
    cs.strictOrder = props['flow-order'] === 'strict';
    cs.kin = props.kin || null;
    // Link target: set on <a href>, inherited by everything inside it. Hosts decide what a click does.
    cs.href = node.tag === 'a' && node.attrs.href ? String(node.attrs.href).trim() : (parentCs && parentCs.href) || null;
    cs.likes = props.likes ? props.likes.split(/[\s,]+/).filter(Boolean) : [];
    cs.avoids = props.avoids ? props.avoids.split(/[\s,]+/).filter(Boolean) : [];
    cs.kinPull = props['kin-pull'] !== undefined ? parseFloat(props['kin-pull']) || 0 : 0;
    cs.orderPull = props['order-pull'] !== undefined ? parseFloat(props['order-pull']) || 0 : 0; // 읽기 순서 역행 거리(px)당 에너지
    cs.heightPull = props['height-pull'] !== undefined ? parseFloat(props['height-pull']) || 0 : 0; // 문서 높이(px)당 에너지
    cs.prefer = ['left', 'right', 'center'].includes(props.prefer) ? props.prefer : null;

    node.cs = cs;
    for (const c of node.children) computeStyles(c, cs, rules, ctx);
  }
  const pick = (o, keys) => { const r = {}; for (const k of keys) r[k] = o[k]; return r; };

  /* ================================================================
   * 3. 박스 트리
   * ================================================================ */
  // The SVG reader compiles presentation attributes once. Layout and painting
  // work with numeric commands and never hand the original SVG to a host.
  const vectorNumber = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
  function scalar(value) {
    if (!vectorNumber.test(value) || Math.abs(Number(value)) > 1e7) throw Error('숫자 범위');
    return Number(value);
  }
  function vectorTokens(value, withLetters) {
    const re = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[a-z]/ig;
    const out = []; let last = 0, m;
    while ((m = re.exec(value))) {
      const separator = value.slice(last,m.index);
      if (!/^\s*,?\s*$/.test(separator)) throw Error('잘못된 구분자');
      const letter = /^[a-z]$/i.test(m[0]);
      if (separator.indexOf(',') >= 0 && (!out.length || letter || typeof out[out.length-1] === 'string')) throw Error('잘못된 쉼표');
      if (letter && !withLetters) throw Error('숫자 목록');
      out.push(letter ? m[0] : scalar(m[0])); last = re.lastIndex;
    }
    if (value.slice(last).trim()) throw Error('잘못된 숫자 목록');
    return out;
  }
  function vectorPath(raw) {
    const tokens = vectorTokens(raw,true), path = [];
    let i = 0, op = '', x = 0, y = 0, mx = 0, my = 0;
    const count = {M:2,L:2,H:1,V:1,Q:4,C:6};
    while (i < tokens.length) {
      if (typeof tokens[i] === 'string') op = tokens[i++];
      const cmd = op.toUpperCase(), relative = op !== cmd;
      if (!path.length && cmd !== 'M') throw Error('path 시작 M 필요');
      if (cmd === 'Z') { path.push(['Z']); x=mx; y=my; op=''; continue; }
      const n = count[cmd];
      if (!n) throw Error('path 명령 '+(op || '?'));
      const args = tokens.slice(i,i+n);
      if (args.length !== n || args.some(v=>typeof v !== 'number')) throw Error('path 좌표 개수');
      i += n;
      if (cmd === 'H') { x = args[0]+(relative?x:0); path.push(['L',x,y]); }
      else if (cmd === 'V') { y = args[0]+(relative?y:0); path.push(['L',x,y]); }
      else {
        for (let j=0;relative && j<n;j+=2) { args[j]+=x; args[j+1]+=y; }
        x=args[n-2]; y=args[n-1]; path.push([cmd].concat(args));
        if (cmd === 'M') { mx=x; my=y; op=relative?'l':'L'; }
      }
    }
    return path;
  }
  const paints = ['fill','stroke','stroke-width','stroke-dasharray','stroke-linecap','stroke-linejoin','font-size','font-family'];
  function vectorInk(a) {
    function color(value) {
      if (value === 'none') return null;
      if (!/^(?:#[0-9a-f]{3}|#[0-9a-f]{6}|black|white|red|green|blue|gray|grey|orange|purple|yellow)$/i.test(value))
        throw Error('색상 '+value.slice(0,36));
      return value;
    }
    const sw = scalar(a['stroke-width'] || '1');
    const dash = !a['stroke-dasharray'] || a['stroke-dasharray']==='none' ? [] : vectorTokens(a['stroke-dasharray'],false);
    if (sw<0 || dash.some(n=>n<0)) throw Error('음수 선 폭·대시');
    const cap=a['stroke-linecap'] || 'butt', join=a['stroke-linejoin'] || 'miter';
    if (!/^(butt|round|square)$/.test(cap) || !/^(miter|round|bevel)$/.test(join)) throw Error('선 끝·이음');
    return {fill:color(a.fill || 'black'),stroke:color(a.stroke || 'none'),sw,cap,join,
      dash:dash.some(n=>n>0) ? (dash.length%2 ? dash.concat(dash) : dash) : []};
  }
  function readVector(node) {
    const attrs=node.attrs, warnings=[], shapes=[];
    function warning(n,reason) { warnings.push('<'+n.tag+'> '+reason); }
    function check(n, fields) {
      for (const k of Object.keys(n.attrs)) {
        if (k==='id' || k==='xmlns' || k.indexOf('xmlns:')===0 || fields.indexOf(k)>=0 || paints.indexOf(k)>=0) continue;
        throw Error('지원하지 않는 속성 '+k);
      }
    }
    let w=300,h=150,vb=null;
    try {
      if (attrs.viewbox) {
        vb=vectorTokens(attrs.viewbox,false);
        if (vb.length!==4 || vb[2]<=0 || vb[3]<=0) throw Error('viewBox');
        w=vb[2]; h=vb[3];
      }
      if (attrs.width!=null) w=scalar(attrs.width.replace(/px$/,''));
      if (attrs.height!=null) h=scalar(attrs.height.replace(/px$/,''));
      if (w<=0 || h<=0) throw Error('SVG 크기');
    } catch(e) {warning(node,e.message); w=300;h=150;vb=null;}
    try { check(node,['viewbox','width','height','version','data-for']); } catch(e) { warning(node,e.message); }
    const fields={path:['d'],rect:['x','y','width','height'],circle:['cx','cy','r'],line:['x1','y1','x2','y2'],
      polyline:['points'],text:['x','y']};
    for (const child of node.children) {
      if (child.type==='text') {if (child.text.trim()) warning(node,'직속 문자열');continue;}
      try {
        const type=child.tag, a=child.attrs;
        if (!Object.prototype.hasOwnProperty.call(fields,type)) throw Error('지원하지 않는 요소');
        check(child,fields[type]);
        if (child.children.some(c=>c.type!=='text' || (type!=='text' && c.text.trim()))) {
          const nested=child.children.find(c=>c.type!=='text');
          throw Error('지원하지 않는 자식 '+(nested?'<'+nested.tag+'>':'문자열'));
        }
        const style=Object.assign({},attrs,a), ink=vectorInk(style);
        const n=k=>scalar(a[k]==null?'0':a[k]);
        let d;
        if (type==='circle') {
          const r=n('r'); if (r<0) throw Error('음수 반지름');
          if (r) shapes.push(Object.assign({t:'arc',cx:n('cx'),cy:n('cy'),r,a0:0,a1:2*Math.PI},ink));
          continue;
        }
        if (type==='text') {
          if (ink.stroke) throw Error('text 윤곽선');
          const size=scalar((style['font-size'] || '16').replace(/px$/,''));
          if (size<0) throw Error('음수 글자 크기');
          if (size && ink.fill) shapes.push({t:'text',x:n('x'),y:n('y'),text:child.children.map(c=>c.text).join('').replace(/\s+/g,' ').trim(),
            size, family:style['font-family'] || 'sans-serif',color:ink.fill});
          continue;
        }
        if (type==='path') d=vectorPath(a.d || '');
        if (type==='rect') {
          const x=n('x'),y=n('y'),rw=n('width'),rh=n('height');
          if (rw<0 || rh<0) throw Error('음수 사각형 크기');
          if (!rw || !rh) continue;
          d=[['M',x,y],['L',x+rw,y],['L',x+rw,y+rh],['L',x,y+rh],['Z']];
        }
        if (type==='line') {d=[['M',n('x1'),n('y1')],['L',n('x2'),n('y2')]];ink.fill=null;}
        if (type==='polyline') {
          const points=vectorTokens(a.points || '',false);
          if (points.length%2) throw Error('polyline 좌표 개수');
          d=[];for (let i=0;i<points.length;i+=2) d.push([i?'L':'M',points[i],points[i+1]]);
        }
        if (d.length) shapes.push(Object.assign({t:'path',d},ink));
      } catch(e) {warning(child,e.message);}
    }
    return {vector:true,w,h,vb:vb || [0,0,w,h],shapes,warnings};
  }
  // Warning bars under a drawing; an icon-sized one (narrower than 48px, e.g. a <use> sprite
  // icon from a web page) gets none, so a row of icons does not become a row of bars.
  // The warnings stay in doc.warnings either way.
  function shownWarnings(pic) { return pic.dw >= 48 ? pic.warnings : []; }
  function paintVector(pic,x,y,dl) {
    const vb=pic.vb, scale=Math.min(pic.dw/vb[2],pic.dh/vb[3]);
    const ox=x+(pic.dw-scale*vb[2])/2-scale*vb[0], oy=y+(pic.dh-scale*vb[3])/2-scale*vb[1];
    const svgClip=[x,y,pic.dw,pic.dh];
    for (const s of pic.shapes) {
      if (s.t==='text') {
        dl.push({t:'text',x:ox+s.x*scale,y:oy+s.y*scale,text:s.text,color:s.color,
          font:'400 '+(s.size*scale)+'px '+s.family,baseline:'alphabetic',svgClip});continue;
      }
      const c=Object.assign({},s,{svgClip,sw:s.sw*scale,dash:s.dash.map(n=>n*scale)});
      if (s.t==='arc') { c.cx=ox+s.cx*scale;c.cy=oy+s.cy*scale;c.r=s.r*scale; }
      else c.d=s.d.map(p=>p.map((v,i)=>i===0?v:(i%2?ox:oy)+v*scale));
      dl.push(c);
    }
    let top=y+pic.dh;
    for (const message of shownWarnings(pic)) {
      dl.push({t:'rect',x,y:top,w:pic.dw,h:21,fill:'#fff1d3',stroke:'#ab7634',sw:1,r:0});
      dl.push({t:'text',x:x+5,y:top+10,text:'SVG 경고 · '+message,font:'400 12px Malgun Gothic',color:'#683c13',svgClip:[x,top,pic.dw,21]});
      top+=22;
    }
  }
  let boxId = 0;
  // The DOM text node each inline run came from, for in-document links (anchorOffset).
  const RUN_SOURCE = new WeakMap();
  function makeBox(node) {
    const box = { id: ++boxId, kind: 'block', node, cs: node.cs, children: [], x: 0, y: 0, w: 0, h: 0 };
    if(node.tag==='table') {
      const rows=[],until=[];
      const groups=node.children.filter(n=>n.tag==='tr' || ['thead','tbody','tfoot'].indexOf(n.tag)>=0);
      for(const g of groups) for(const row of g.tag==='tr'?[g]:g.children.filter(n=>n.tag==='tr')){
        const ri=rows.length,cells=[];let col=0;
        for(const n of row.children.filter(n=>n.tag==='td'||n.tag==='th')){
          const span=Math.max(1,Math.min(256,parseInt(n.attrs.colspan,10)||1));
          const depth=Math.max(1,Math.min(256,parseInt(n.attrs.rowspan,10)||1));
          while(Array.from({length:span},(_,k)=>until[col+k]>ri).some(Boolean))col++;
          const b=makeBox(n);b.col=col;b.span=span;b.depth=depth;b.row=ri;
          if(!b.children.length)b.children.push({id:++boxId,kind:'text',cs:b.cs,inlines:[],x:0,y:0,w:0,h:0});
          for(const block of walkBoxes(b))if(block.kind==='text' && !block.cell)block.cell={table:box.id,row:ri,col};
          b.cellText=Array.from(walkBoxes(b)).filter(v=>v.inlines).map(v=>v.inlines.map(r=>r.br?' ':r.text).join('')).join(' ').trim();
          cells.push(b);box.children.push(b);
          for(let j=0;j<span;j++)until[col+j]=ri+depth;
          col+=span;
        }
        rows.push(cells);
      }
      box.grid={rows,count:until.length};
      const caption=node.children.find(c=>c.tag==='caption');
      if(caption)box.grid.caption=makeBox(caption);
      return box;
    }
    if (node.tag === 'img') box.replaced = { w: parseFloat(node.attrs.width) || null, h: parseFloat(node.attrs.height) || null, alt: node.attrs.alt || '' };
    if (node.tag === 'img' && node.attrs['data-ref']) box.replaced.ref = node.attrs['data-ref'];
    if (node.tag === 'svg') box.replaced = readVector(node);
    let run = [];
    const flush = () => {
      if (run.some((r) => r.br || r.picture || (r.text && /\S/.test(r.text)))) {
        box.children.push({ id: ++boxId, kind: 'text', inlines: run, cs: node.cs, x: 0, y: 0, w: 0, h: 0, lines: [] });
      }
      run = [];
    };
    const visit = (n, cs, inlineHeading) => {
      for (const ch of n.children) {
        if (ch.type === 'text') { const fragment={text:ch.text, cs}; if(inlineHeading) fragment.inlineHeading=inlineHeading; RUN_SOURCE.set(fragment, ch); run.push(fragment); continue; }
        const ccs = ch.cs;
        if (ccs.display === 'none') continue;
        if (ch.tag === 'br') { run.push({ br: true, cs: ccs }); continue; }
        if (node.cs.flexRow && n===node || ccs.floatSide) {
          flush(); box.children.push(makeBox(ch));
        } else if (ch.tag==='img' && /^(inline|inline-block)$/.test(ccs.display)) {
          run.push({picture:makeBox(ch), text:'', cs:ccs});
        } else if (ccs.display === 'inline') visit(ch, ccs, /^h[1-6]$/.test(ch.tag) ? {level:Number(ch.tag.charAt(1))} : inlineHeading);
        else { flush(); box.children.push(makeBox(ch)); }
      }
    };
    if (!box.replaced) visit(node, node.cs);
    flush();
    if (node.cs.display === 'list-item') {
      const p = node.parent;
      const sibs = p ? p.children.filter((c) => c.type === 'element' && c.cs.display === 'list-item') : [];
      box.marker = p && p.tag === 'ol' ? sibs.indexOf(node) + 1 + '.' : '•';
    }
    return box;
  }

  /* ================================================================
   * 4. 텍스트 레이아웃 (줄바꿈)
   * ================================================================ */
  const fontOf = (cs) => `${cs.fontStyle === 'italic' ? 'italic ' : ''}${cs.fontWeight} ${cs.fontSize}px ${cs.fontFamily}`;

  // Modern browsers use Unicode letter boundaries. Hosts with an older
  // RegExp implementation supply the same character classification.
  let hyphenBoundary;
  try { hyphenBoundary = new RegExp('(?<=\\p{L}-)(?=\\p{L})', 'u'); } catch (ignored) {}
  function splitTokens(raw, measure, overlong) {
    const parts = [];
    for (const token of raw.split(/( )/)) {
      if (token.indexOf('-') < 0 || overlong(token)) { parts.push(token); continue; }
      if (hyphenBoundary) { parts.push(...token.split(hyphenBoundary)); continue; }
      const letters = Array.from(token);
      const isLetter = measure.isLetter || ((s) => /^[A-Za-z]$/.test(s));
      let start = 0;
      for (let i = 1; i + 1 < letters.length; i++) {
        if (letters[i] === '-' && isLetter(letters[i-1]) && isLetter(letters[i+1])) {
          parts.push(letters.slice(start, i+1).join('')); start = i+1;
        }
      }
      parts.push(letters.slice(start).join(''));
    }
    return parts;
  }

  const counters = { textLayouts: 0, textHits: 0 };
  // Costs are expressed in squared fractions of a line, independent of font size.
  function breakPenalty(left, right) {
    if (/^(은|는|이|가|을|를|에|에서|와|과|로|으로|까지|부터|만|도)(?:[.,!?]|$)/.test(right)) return 0.8;
    if (/^[,.;:!?%)\]}]/.test(right) || /[(\[{]$/.test(left)) return 0.8;
    if (/[,.!?;:。！？]$/.test(left)) return 0;
    if (/(지만|는데|니까|하고|하며|해서|하면|면서)$/.test(left)) return 0.015;
    return 0.055;
  }

  // A word may span several styled fragments. Gaps retain their source offsets.
  function wordGroups(inlines, measure) {
    const groups = [];
    let gap = [];
    for (const run of inlines) {
      const cs = run.cs, font = fontOf(cs);
      const raw = run.text.replace(/[ \t\r\n\f]+/g, ' ');
      const prefix = measure.prefix && measure.prefix(font, raw);
      const re = / +|[^ ]+/g;
      let match;
      while ((match = re.exec(raw))) {
        const text = match[0], i = match.index;
        const w = prefix ? prefix[i + text.length] - prefix[i] : measure(font, text);
        const frag = { text, w, offset:run.offset + i, cs, font, color:cs.color, deco:cs.textDecoration };
        if (text === ' ') { if (!gap.length) gap.push(frag); continue; }
        if (!groups.length || gap.length) {
          groups.push({ text:'', parts:[], w:0, gap, before:gap.length ? gap[0].w : 0 });
          gap = [];
        }
        const g = groups[groups.length - 1];
        g.parts.push(frag); g.text += text; g.w += w;
      }
    }
    return groups;
  }

  function paragraphCuts(words, width) {
    const n = words.length;
    if (!n) return [];
    if (width <= 0 || n > 2048) return null;
    const best = new Array(n + 1), next = new Array(n);
    best[n] = 0;
    let visits = 0;
    for (let i = n - 1; i >= 0; i--) {
      best[i] = Infinity;
      let used = 0;
      for (let j = i; j < n; j++) {
        if (++visits > 120000) return null;
        used += words[j].w + (j === i ? 0 : words[j].before);
        if (used > width + 0.01) break;
        const slack = (width - used) / width;
        let cost = best[j + 1] + slack * slack + 0.10;
        if (j + 1 < n) {
          const following = words[j + 1];
          cost += breakPenalty(words[j].text, following.suffix || following.text);
          if (following.withinWord) cost += 0.18;
        }
        else if (i > 0 && j === i && used < width * 0.35) cost += 0.60;
        if (cost < best[i]) { best[i] = cost; next[i] = j + 1; }
      }
    }
    if (!isFinite(best[0])) return null;
    const cuts = [];
    for (let i = 0; i < n; i = next[i]) cuts.push(next[i]);
    return cuts;
  }

  function balancedParagraph(box, width, measure) {
    const sections = [[]], lines = [];
    for (const run of box.inlines) {
      if (run.br) sections.push([]);
      else sections[sections.length - 1].push(run);
    }
    for (let s = 0; s < sections.length; s++) {
      const words = [];
      for (const group of wordGroups(sections[s], measure)) {
        if (words.length > 2048) return null;
        // A long Hangul eojeol can break inside the word. Keep its remaining suffix
        // for particle penalties and each syllable's original selection offset.
        if (group.w <= width || group.parts.length !== 1 || group.text.length > 2048 || !/^[가-힣]+$/.test(group.text)) {
          words.push(group); continue;
        }
        const f = group.parts[0];
        const prefix = measure.prefix && measure.prefix(f.font, f.text);
        for (let i = 0; i < f.text.length; i++) {
          const text = f.text[i], w = prefix ? prefix[i+1] - prefix[i] : measure(f.font,text);
          const part = Object.assign({},f,{text,w,offset:f.offset+i});
          words.push({text,w,parts:[part], gap:i ? [] : group.gap, before:i ? 0 : group.before,
            withinWord:i>0, suffix:f.text.length-i <= 4 ? f.text.slice(i) : '…'});
        }
      }
      const cuts = paragraphCuts(words, width);
      if (!cuts) return null;
      if (!cuts.length && (sections.length === 1 || s < sections.length - 1))
        lines.push({frags:[], w:0, lh:box.cs.lineHeight});
      let start = 0;
      for (const end of cuts) {
        const frags = [];
        for (let i = start; i < end; i++) {
          if (i > start) for (const f of words[i].gap) frags.push(f);
          for (const f of words[i].parts) frags.push(f);
        }
        let w = 0, lh = 0;
        for (const f of frags) { w += f.w; lh = Math.max(lh, f.cs.lineHeight); }
        lines.push({frags, w, lh}); start = end;
      }
    }
    let y = 0;
    for (const line of lines) {
      let x = box.cs.textAlign === 'center' ? (width - line.w) / 2 : box.cs.textAlign === 'right' ? width - line.w : 0;
      for (const f of line.frags) { f.x = x; x += f.w; }
      line.y = y; y += line.lh;
    }
    box.lines = lines; box.w = width; box.h = y;
    return y;
  }

  // measure(text) measures the complete line (including kerning).
  function balanceSubtitle(text, width, measure, options) {
    if (!(width > 0) || !isFinite(width)) throw new RangeError('subtitle width');
    const source = String(text).replace(/\r\n?/g, '\n');
    function result(lines) {
      return {lines, fits:lines.length <= 2 && lines.every(line => measure(line) <= width + 0.01)};
    }
    if (source.indexOf('\n') >= 0 || (!(options && options.twoLines) && measure(source) <= width)) return result(source.split('\n'));
    const gaps = /\s+/g;
    let m, best = null, cost = Infinity, minOverflow = Infinity;
    function consider(a, b, penalty) {
      if (!a || !b) return;
      const left = measure(a), right = measure(b);
      const overflow = Math.max(0, left - width, right - width);
      const skew = (left - right) / width;
      const value = skew * skew + penalty;
      if (overflow < minOverflow || (overflow === minOverflow && value < cost)) {
        best = [a, b]; minOverflow = overflow; cost = value;
      }
    }
    while ((m = gaps.exec(source))) {
      const a = source.slice(0, m.index), b = source.slice(gaps.lastIndex);
      consider(a, b, breakPenalty(a, b.split(/\s/, 1)[0]));
    }
    if (!best && measure.clusters) {
      let i = 0;
      for (const cluster of measure.clusters(source)) {
        i += cluster.length; consider(source.slice(0, i), source.slice(i), 0);
      }
    }
    return result(best || [source]);
  }

  function layoutText(box, fullWidth, measure, floats, originX, originY) {
    let W=fullWidth, inset=0, usedHeight=0;
    const sideMinimum=Math.min(10*box.cs.fontSize,fullWidth*0.4);
    function lineSpace() {
      if (!floats) return;
      let left=originX, right=originX+fullWidth, next=Infinity;
      for (const f of floats) if (originY+usedHeight < f.bottom && originY+usedHeight >= f.top) {
        if (f.side==='left') left=Math.max(left,f.edge); else right=Math.min(right,f.edge);
        next=Math.min(next,f.bottom);
      }
      // Too little room beside a float (a word or two per line): continue below it instead.
      if ((right<=left || (right-left<sideMinimum && right-left<fullWidth)) && next<Infinity) { usedHeight=next-originY; lineSpace(); return; }
      inset=left-originX; W=Math.max(0,right-left);
    }
    lineSpace();
    // 탐욕 줄바꿈은 폭에 대해 단조롭다. 줄바꿈 결과가 같은 폭 구간 [lo, hi)을 저장해 두면 그 안의 폭에서는 다시 계산하지 않는다.
    const tc = box._tc;
    if (!floats && tc && tc.m === measure && (tc.width === W || (W >= tc.lo - 1e-6 && W < tc.hi))) {
      counters.textHits++;
      box.lines = tc.lines; box.w = W; box.h = tc.h;
      return tc.h;
    }
    counters.textLayouts++;
    if (!floats && !box.literal && box.cs.textWrap === 'balance' && !box.inlines.some(r=>r.picture)) {
      const h = balancedParagraph(box, W, measure);
      if (h !== null) { box._tc = {m:measure, width:W, lines:box.lines, h}; return h; }
    }
    let hasPicture = false, hi = Infinity, longWord = false, minTokenWidth = 0, clippedGap = false;
    let hasContent = false, hanging = 0;
    const lines = [];
    let line = { frags: [], w: 0, lh: 0 };
    const pushLine = () => { line.left=inset; line.available=W; line.top=usedHeight; usedHeight+=line.lh || box.cs.lineHeight; lines.push(line); lineSpace(); line = { frags: [], w: 0, lh: 0 }; hasContent = false; hanging = 0; };
    const trimTrailing = () => { while (line.frags.length && line.frags[line.frags.length - 1].space) line.w -= line.frags.pop().w; };
    for (const it of box.inlines) {
      const cs = it.cs;
      if (it.picture) {
        const pic=it.picture, natural=pic.replaced;
        const requested=resolve(cs.width,fullWidth) || natural.w || cs.fontSize;
        let w=Math.min(W,requested);
        if (line.frags.length && line.w+w>W) { trimTrailing(); pushLine(); w=Math.min(W,requested); }
        const h=(resolve(cs.height,fullWidth) || natural.h || cs.fontSize)*w/requested;
        line.frags.push({picture:pic,w,h,cs});
        line.w+=w; line.lh=Math.max(line.lh,h,cs.lineHeight); hasContent=true; hasPicture=true;
        continue;
      }
      if (it.br) { if (!line.lh) line.lh = cs.lineHeight; trimTrailing(); pushLine(); continue; }
      const font = fontOf(cs);
      const raw = box.literal ? it.text : it.text.replace(/[ \t\r\n\f]+/g, ' ');
      if (box.literal && raw.length === 0)
        line.frags.push({ text:'', offset:it.offset, font, color:cs.color, w:0, cs });
      // 낱말마다 따로 재면 공백과의 커닝·문맥 치환이 빠진다. 측정기가 지원하면 문단을 한 번에 셰이핑한 누적 폭에서 낱말 폭을 얻는다.
      const P = measure.prefix ? measure.prefix(font, raw) : null;
      let off = 0;
      // 공백 말고도 '글자-글자'의 하이픈 뒤에서 줄을 바꿀 수 있다(UAX#14 HY: 숫자 앞은 제외)
      const parts = box.literal ? raw.split(/([ \t])/) : splitTokens(raw, measure, (token) => {
        const width = measure(font, token);
        if (width > W) return true;
        minTokenWidth = Math.max(minTokenWidth, width);
        return false;
      });
      for (const part of parts) {
        if (part === '') continue;
        const start = off; off += part.length;
        if (part === ' ' && !box.literal) {
          if (!line.frags.length) continue;
          const sw = P ? P[off] - P[start] : measure(font, ' ');
          line.frags.push({ text: ' ', offset: it.offset + start, font, color: cs.color, w: sw, cs, space: true });
          line.w += sw;
          line.lh = Math.max(line.lh, cs.lineHeight);
          continue;
        }
        let offset = it.offset + start;
        let word = part, ww = P ? P[off] - P[start] : measure(font, word);
        const gap = part === ' ' || part === '\t';
        // Keep interior whitespace and explicit indentation. A separator after text
        // that hangs beyond the edge affects the next wrap, but paints no fragment.
        if (box.literal && gap && hasContent && line.w + hanging + ww > W + 0.01) {
          hanging += ww; clippedGap = true;
          continue;
        }
        const required = line.w + hanging + ww;
        if (required > W + 0.01 && line.frags.some((f) => !f.space)) { hi = Math.min(hi, required); trimTrailing(); pushLine(); }
        if (ww > W) {
          longWord = true;
          let buf = '', lastBreak = 0;
          for (const ch of measure.clusters ? measure.clusters(word) : Array.from(word)) {
            while (buf && measure(font, buf + ch) > W - line.w) {
              const cut = lastBreak || buf.length;
              const prefix = buf.slice(0, cut), bw = measure(font, prefix);
              line.frags.push({ text: prefix, offset, font, color: cs.color, w: bw, cs, deco: cs.textDecoration });
              line.w += bw; line.lh = Math.max(line.lh, cs.lineHeight);
              pushLine();
              offset += cut;
              buf = buf.slice(cut);
              lastBreak = 0;
            }
            buf += ch;
            if (/^[/._?&=\-]$/.test(ch)) lastBreak = buf.length;
          }
          word = buf; ww = measure(font, word);
        }
        line.frags.push({ text: word, offset, font, color: cs.color, w: ww, cs, deco: cs.textDecoration });
        line.w += ww;
        if (!gap) hasContent = true;
        line.lh = Math.max(line.lh, cs.lineHeight);
      }
    }
    trimTrailing();
    if (line.frags.length || !lines.length) pushLine();
    let y = 0;
    const align = box.cs.textAlign;
    for (const ln of lines) {
      if (!ln.lh) ln.lh = box.cs.lineHeight;
      let x = ln.left + (align === 'center' ? (ln.available - ln.w) / 2 : align === 'right' ? ln.available - ln.w : 0);
      for (const f of ln.frags) { f.x = x; x += f.w; }
      ln.y = ln.top;
      y = ln.y + ln.lh;
    }
    box.lines = lines;
    box.w = fullWidth;
    box.h = y;
    if (floats) box._tc=null;
    else if (clippedGap || hasPicture) {
      // A slightly wider line may expose another literal separator.
      box._tc = { m: measure, width: W, lines, h: y };
    } else if (!longWord && align === 'left' && box.cs.textWrap !== 'balance') {
      let lo = minTokenWidth;
      for (const ln of lines) lo = Math.max(lo, ln.w);
      box._tc = { m: measure, lo, hi, lines, h: y };
    } else box._tc = null;
    return y;
  }

  /* ================================================================
   * 5. 블록 레이아웃
   * ================================================================ */
  const resolve = (v, base) => (v && typeof v === 'object' ? v.pct * base : v);

  function blockLeft(box, available, centerPage) {
    const cs = box.cs, left = cs.margin[3], right = cs.margin[1];
    const free = Math.max(0, available - box.w - left - right);
    if (cs.autoLeft) return left + (cs.autoRight ? free / 2 : free);
    if (centerPage && !cs.autoRight && left === right) return left + free / 2;
    return left;
  }

  function layoutBlock(box, availW, measure, forceW, floats, originX=0, originY=0) {
    const cs = box.cs;
    const pad = cs.padding, bw = cs.borderWidth, mar = cs.margin;
    let w;
    if (forceW !== undefined) w = forceW;
    else if (cs.width != null) w = resolve(cs.width, availW);
    else w = availW - mar[1] - mar[3];
    if (forceW === undefined) {
      if (cs.maxWidth != null) w = Math.min(w, resolve(cs.maxWidth, availW));
      if (cs.minWidth != null) w = Math.max(w, resolve(cs.minWidth, availW));
    }
    w = Math.max(0, w);
    box.w = w;
    const cw = Math.max(0, w - pad[1] - pad[3] - 2 * bw);
    const innerX = bw + pad[3];
    let y = bw + pad[0];

    if (box.grid) {
      y=layoutGrid(box,cw,innerX,y,measure);
    } else if (box.replaced) {
      const rw = box.replaced.w || cw;
      box.replaced.dw = Math.min(rw, cw);
      box.replaced.dh = (box.replaced.h && rw ? box.replaced.h*box.replaced.dw/rw : Math.round(box.replaced.dw * 0.56));
      if (box.replaced.vector) {
        box.replaced.dh = rw ? box.replaced.h * box.replaced.dw / rw : 0;
        y += 22 * shownWarnings(box.replaced).length;
      }
      y += box.replaced.dh;
    } else if (cs.flexRow && box.children.length) {
      const items=box.children, gap=cs.rowGap;
      // Each item's preferred width and its narrowest width (longest word or picture). Items
      // shrink in proportion to their preferred width (times flex-shrink) but never below the
      // narrowest one, as in CSS (min-width:auto), and share the room left over by flex-grow.
      // The preferred width is flex-basis when set, else width, else the content. Like width,
      // flex-basis counts padding and border. Anonymous text items carry the container's style:
      // its width, padding and flex factors are not theirs.
      const bases=[], mins=[], hyps=[], grows=[], shrinks=[], maxs=[];
      for (const k of items) {
        const own=k.kind!=='text', inset=own ? k.cs.padding[1]+k.cs.padding[3]+2*k.cs.borderWidth : 0;
        const c=intrinsicWidths(k,measure);
        const basis=own && k.cs.flexBasis!=null ? resolve(k.cs.flexBasis,cw) : null;
        const width=own && k.cs.width!=null ? resolve(k.cs.width,cw) : null;
        const natural=k.replaced ? (k.replaced.w || k.cs.fontSize) : null;
        let base, least;
        if (basis==null) {
          base=width!=null ? width : k.replaced ? natural : c.wide+inset;
          least=k.replaced ? base : Math.min(base,c.narrow+inset);
        } else {
          // The basis does not set the narrowest width; the item's width or content still does.
          base=Math.max(0,basis);
          least=k.replaced ? (width!=null ? Math.min(width,natural) : natural) : Math.min(width!=null ? width : Infinity,c.narrow+inset);
        }
        const most=own && k.cs.maxWidth!=null ? resolve(k.cs.maxWidth,cw) : null;
        let hyp=Math.max(base,least);
        if (basis!=null && most!=null) hyp=Math.max(least,Math.min(hyp,most));
        bases.push(base); mins.push(least); hyps.push(hyp);
        grows.push(own ? k.cs.flexGrow || 0 : 0); shrinks.push(own && k.cs.flexShrink!=null ? k.cs.flexShrink : 1);
        maxs.push(most!=null ? Math.max(least,most) : Infinity);
      }
      const margin=k=>k.kind==='text' ? [0,0,0,0] : k.cs.margin;
      const side=i=>margin(items[i])[1]+margin(items[i])[3];
      const sum=a=>a.reduce((s,v)=>s+v,0);
      // flex-grow, as CSS resolves flexible lengths: the free space goes to the growing items in
      // proportion to their factors (only part of it when the factors add up to less than 1);
      // an item held by its narrowest or max-width keeps that size and the rest is shared again.
      const growLine=(line,space)=>{
        const target=line.map(i=>bases[i]), fixed=line.map(i=>!(grows[i]>0) || bases[i]>hyps[i]);
        line.forEach((i,j)=>{ if (fixed[j]) target[j]=hyps[i]; });
        const initial=space-sum(target);
        for (let round=0; round<=line.length; round++) {
          let used=0, factor=0;
          line.forEach((i,j)=>{ if (fixed[j]) used+=target[j]; else { used+=bases[i]; factor+=grows[i]; } });
          if (factor<=0) break;
          let free=space-used;
          if (factor<1 && Math.abs(initial*factor)<Math.abs(free)) free=initial*factor;
          let violation=0;
          const want=line.map(()=>0);
          line.forEach((i,j)=>{
            if (fixed[j]) return;
            want[j]=bases[i]+free*grows[i]/factor;
            target[j]=Math.max(Math.min(want[j],maxs[i]),mins[i]);
            violation+=target[j]-want[j];
          });
          if (Math.abs(violation)<1e-9) break;
          line.forEach((i,j)=>{
            if (fixed[j]) return;
            if (violation>0 ? target[j]>want[j] : target[j]<want[j]) fixed[j]=true;
          });
        }
        return target;
      };
      // One line of items (indices), shrunk in proportion to their preferred widths down to their
      // narrowest or grown by flex-grow, then placed with justify-content and align-items.
      const placeLine=(line)=>{
        const space=Math.max(0,cw-sum(line.map(side))-gap*(line.length-1));
        let sizes=line.map(i=>hyps[i]);
        const frozen=line.map(i=>!(shrinks[i]>0));
        for (let round=0; round<line.length && sum(sizes)>space+1e-6; round++) {
          let over=sum(sizes)-space, weight=0;
          line.forEach((i,j)=>{ if (!frozen[j]) weight+=bases[i]*shrinks[i]; });
          if (weight<=0) break;
          let clamped=false;
          line.forEach((i,j)=>{
            if (frozen[j]) return;
            const want=sizes[j]-over*bases[i]*shrinks[i]/weight;
            if (want<=mins[i]) { sizes[j]=mins[i]; frozen[j]=true; clamped=true; } else sizes[j]=want;
          });
          if (!clamped) break;
        }
        if (sum(sizes)<space-1e-6 && line.some(i=>grows[i]>0)) sizes=growLine(line,space);
        const spare=Math.max(0,space-sum(sizes));
        let x=innerX+(cs.justify==='center'?spare/2:cs.justify==='flex-end'?spare:0), height=0;
        line.forEach((i,j)=>{
          const k=items[i], width=sizes[j];
          if (k.kind==='text') layoutText(k,width,measure); else layoutBlock(k,width,measure,width);
          const m=margin(k); k.x=x+m[3]; height=Math.max(height,k.h+m[0]+m[2]);
          x+=width+m[1]+m[3]+gap+(cs.justify==='space-between' && line.length>1 ? spare/(line.length-1) : 0);
        });
        for (const i of line) {
          const k=items[i], m=margin(k), free=height-k.h-m[0]-m[2];
          k.y=y+m[0]+(cs.alignItems==='center'?free/2:cs.alignItems==='flex-end'?free:0);
        }
        return height;
      };
      const all=items.map((_,i)=>i);
      if (cs.flexWrap) {
        // flex-wrap: as many items per line as fit at their preferred widths, then the next line.
        const lines=[]; let line=[], used=0;
        for (const i of all) {
          const outer=hyps[i]+side(i);
          if (line.length && used+gap+outer>cw+0.5) { lines.push(line); line=[]; used=0; }
          used+=(line.length ? gap : 0)+outer; line.push(i);
        }
        if (line.length) lines.push(line);
        lines.forEach((l,n)=>{ y+=placeLine(l)+(n<lines.length-1 ? cs.lineGap : 0); });
      } else if (items.length>1 && sum(all.map(i=>shrinks[i]>0 ? mins[i] : hyps[i]))>Math.max(0,cw-sum(all.map(side))-gap*(items.length-1))) {
        // Even the narrowest widths do not fit side by side: stack the items, each at full width.
        for (const k of items) {
          const m=margin(k);
          if (k.kind==='text') layoutText(k,cw,measure); else layoutBlock(k,cw,measure);
          k.x=innerX+(k.kind==='text' ? 0 : blockLeft(k,cw,false)); k.y=y+m[0]; y=k.y+k.h+m[2];
        }
      } else y+=placeLine(all);
    } else if (cs.layout === 'references') {
      y = layoutReferences(box, cw, innerX, y, measure);
    } else if (cs.layout === 'field' || cs.layout === 'interactive-field') {
      y = layoutField(box, cw, innerX, y, measure);
    } else {
      const localFloats=box.children.some(k=>k.node && k.cs.floatSide);
      if (localFloats) floats=floats ? floats.slice() : [];
      // clear: the lowest bottom of the floats placed so far on that side (absolute y).
      const clearance=side=>{
        let bottom=-Infinity;
        if (floats) for (const f of floats) if (side==='both' || f.side===side) bottom=Math.max(bottom,f.bottom);
        return bottom;
      };
      let cursor = y, prevMb = 0, first = true;
      for (const k of box.children) {
        if (k.kind === 'text') {
          k.x = innerX; k.y = cursor + (first ? 0 : prevMb);
          layoutText(k,cw,measure,floats,originX+k.x,originY+k.y);
          cursor = k.y + k.h; prevMb = 0;
        } else {
          if (k.cs.floatSide) {
            const m=k.cs.margin, width=Math.max(0,Math.min(cw-m[1]-m[3],resolve(k.cs.width,cw) || (k.replaced && k.replaced.w) || cw/2));
            layoutBlock(k,cw,measure,width);
            // Next to the floats already there when it fits (a row of cards), otherwise below
            // the first one that ends; never above an earlier float.
            const outer=width+m[1]+m[3], lo=originX+innerX, hi=lo+cw;
            let top=originY+cursor+prevMb, at=k.cs.floatSide==='left' ? lo : hi-outer;
            for (const f of floats) top=Math.max(top,f.top);
            if (k.cs.clear) top=Math.max(top,clearance(k.cs.clear));
            for (let guard=0; guard<500; guard++) {
              let left=lo, right=hi, next=Infinity;
              for (const f of floats) if (f.top<=top && top<f.bottom) {
                if (f.side==='left') left=Math.max(left,f.edge); else right=Math.min(right,f.edge);
                next=Math.min(next,f.bottom);
              }
              if (right-left>=outer-0.5 || next===Infinity) { at=k.cs.floatSide==='left' ? left : right-outer; break; }
              top=next;
            }
            k.x=at-originX+m[3]; k.y=top-originY+m[0];
            floats.push({side:k.cs.floatSide,top,bottom:originY+k.y+k.h+m[2],outerWidth:outer,
              edge:k.cs.floatSide==='left' ? at+outer : at});
            continue;
          }
          const mt = k.cs.margin[0];
          k.y = first ? cursor + mt : cursor + Math.max(prevMb, mt);
          // Cleared: its border edge moves down to the bottom of those floats, if they reach lower.
          if (k.cs.clear) k.y = Math.max(k.y, clearance(k.cs.clear) - originY);
          layoutBlock(k,cw,measure,undefined,floats,originX+innerX+k.cs.margin[3],originY+k.y);
          k.x = innerX + blockLeft(k, cw, false);
          cursor = k.y + k.h; prevMb = k.cs.margin[2];
        }
        first = false;
      }
      y = cursor + prevMb;
      if (localFloats) for (const f of floats) y=Math.max(y,f.bottom-originY);
    }
    let h = y + pad[2] + bw;
    if (cs.height != null) h = resolve(cs.height, 0) || h;
    box.h = h;
    return h;
  }

  function tableWidths(min,max,W){
    const total=min.reduce((a,b)=>a+b,0),preferred=max.map((v,i)=>Math.max(v,min[i]));
    const flex=preferred.reduce((a,b)=>a+b,0)-total;
    const fraction=Math.max(0,Math.min(1,(W-total)/(flex||1)));
    return min.map((v,i)=>v+(preferred[i]-v)*fraction);
  }
  // Narrowest (longest word or picture) and widest (no wrapping) content width of a box.
  function intrinsicWidths(box,measure) {
    if (box._iw && box._iw.m===measure) return box._iw;
    let narrow=0, wide=0;
    for (const b of walkBoxes(box)) {
      if (!b.inlines) continue;
      let line=0, word=0;
      for (const r of b.inlines) {
        if (r.br) { line=word=0; continue; }
        if (r.picture) {
          const width=px(r.cs.width,r.picture.replaced.w || r.cs.fontSize);
          line+=width; narrow=Math.max(narrow,width); wide=Math.max(wide,line); word=0;
          continue;
        }
        for (const t of (r.text || '').replace(/\s+/g,' ').split(/( )/)) {
          const w=measure(fontOf(r.cs),t); line+=w; word=t===' '?0:word+w;
          narrow=Math.max(narrow,word); wide=Math.max(wide,line);
        }
      }
    }
    box._iw={m:measure,narrow,wide};
    return box._iw;
  }
  function layoutGrid(box,W,x0,y0,measure) {
    const g=box.grid,rows=g.rows,n=g.count;
    if(g.caption){layoutBlock(g.caption,W,measure,W);g.caption.x=x0;g.caption.y=y0;y0+=g.caption.h+4;}
    g.plotY=y0;
    if(!n)return y0;
    g.chart=box.tableView && box.tableView(W,measure);
    if(g.chart)y0+=g.chart.height+8;
    const min=Array(n).fill(10),max=Array(n).fill(10);
    function cover(arr,c,need){
      let sum=0;for(let i=c.col;i<c.col+c.span;i++)sum+=arr[i];
      const extra=Math.max(0,need-sum)/c.span;
      for(let i=c.col;i<c.col+c.span;i++)arr[i]+=extra;
    }
    for(const c of box.children.slice().sort((a,b)=>a.span-b.span)){
      let narrow=0,wide=0;
      for(const b of walkBoxes(c)){
        if(!b.inlines)continue;
        let line=0,word=0;
        for(const r of b.inlines){
          if(r.br){line=word=0;continue;}
          if(r.picture){
            const width=px(r.cs.width,r.picture.replaced.w || r.cs.fontSize);
            line+=width; narrow=Math.max(narrow,width); wide=Math.max(wide,line); word=0;
            continue;
          }
          for(const t of r.text.replace(/\s+/g,' ').split(/( )/)){
            const w=measure(fontOf(r.cs),t);line+=w;word=t===' '?0:word+w;
            narrow=Math.max(narrow,word);wide=Math.max(wide,line);
          }
        }
      }
      const inset=12+c.cs.padding[1]+c.cs.padding[3]+2*c.cs.borderWidth;
      cover(min,c,narrow+inset);cover(max,c,wide+inset);
    }
    const sum=a=>a.reduce((s,v)=>s+v,0);
    for(let i=0;i<n;i++)max[i]=Math.max(max[i],min[i]);
    const minimum=sum(min),fraction=Math.max(0,Math.min(1,(W-minimum)/(sum(max)-minimum||1)));
    const widths=tableWidths(min,max,W);
    g.cards=!!box.cs.tableCards && W<minimum;g.bar=null;
    const headers=(rows[0]||[]),head= headers.every(c=>c.node.tag==='th');
    if(g.cards){
      const placements=[];
      rows.forEach((row,i)=>{
        let cy=5;
        for(const c of row){
          const h=head && i>0 && headers.find(h=>h.col<=c.col && c.col<h.col+h.span);
          c.caption=h?h.cellText:null;if(c.caption)cy+=18;
          layoutBlock(c,W-12,measure,Math.max(1,W-12));c.x=x0+6;c.y=cy;cy+=c.h+6;
        }
        placements.push({w:W,h:cy});
      });
      const items=placements.map((p,i)=>Object.assign({},p,{id:String(i)}));
      // Full-width cards form a single strict-order field.
      settleGravity(items,W,8,true);
      rows.forEach((row,i)=>row.forEach(c=>{c.y+=y0+items[i].y;}));
      g.cardRects=items.map(it=>({x:x0,y:y0+it.y,w:W,h:it.h}));
      return y0+items[items.length-1].y+items[items.length-1].h;
    }
    function arrange(ws){
      const heights=rows.map(()=>8),xs=[0];
      ws.forEach(w=>xs.push(xs[xs.length-1]+w));
      for(const c of box.children){
        c.caption=null;c.outerW=xs[c.col+c.span]-xs[c.col];
        layoutBlock(c,c.outerW,measure,Math.max(1,c.outerW-12));
        if(c.depth===1)heights[c.row]=Math.max(heights[c.row],c.h+8);
      }
      for(const c of box.children)if(c.depth>1){
        const end=Math.min(rows.length,c.row+c.depth);
        heights[end-1]+=Math.max(0,c.h+8-sum(heights.slice(c.row,end)));
      }
      return {xs,heights,height:sum(heights)};
    }
    let grid=arrange(widths);
    if(box.cs.tableBalance && fraction>0 && fraction<1){
      for(let pass=0;pass<3;pass++){
        let best=grid.height,move=null;
        for(let i=0;i<n && n<=16;i++)for(let j=0;j<n;j++)if(i!==j){
          const trial=widths.slice(),step=Math.min(widths[i]-min[i],max[j]-widths[j],Math.max(4,W/12));
          if(step<1)continue;trial[i]-=step;trial[j]+=step;const h=arrange(trial).height;
          if(h<best){best=h;move=trial;}
        }
        if(!move)break;move.forEach((v,i)=>widths[i]=v);grid=arrange(widths);
      }
      grid=arrange(widths);
    }
    const range=Math.max(0,sum(widths)-W);
    if(range){g.bar={t:'tableBar',table:box.id,x:x0,y:y0,w:W,h:13,range};y0+=16;}
    const ys=[y0];grid.heights.forEach(h=>ys.push(ys[ys.length-1]+h));
    for(const c of box.children){
      c.x=x0+grid.xs[c.col]+6;c.y=ys[c.row]+4;
      c.outerH=ys[Math.min(rows.length,c.row+c.depth)]-ys[c.row];
    }
    return ys[rows.length];
  }
  function layoutReferences(box, width, x0, y0, measure) {
    const gap = Math.max(0, box.cs.gap), anchors = new Map(), attached = new Map();
    const attrs = child => child.node ? child.node.attrs : {};
    for (const child of box.children) {
      const a = attrs(child);
      if (a.id && !a['data-for'] && !anchors.has(a.id)) anchors.set(a.id, child);
    }
    const notes = new Set();
    for (const child of box.children) {
      const target = anchors.get(attrs(child)['data-for']);
      if (!target) continue;
      if (!attached.has(target)) attached.set(target, []);
      attached.get(target).push(child); notes.add(child);
    }
    const external = box._outsideNotes || 0;
    const wide = notes.size > 0 && (external || (width >= 620 && width - gap >= 500));
    const rail = wide ? external || Math.min(240, Math.floor(width * 0.3)) : 0;
    const main = wide && !external ? width - rail - gap : width;
    const pending = [];
    function place(child, x, y, available) {
      if (child.kind === 'text') layoutText(child, available, measure);
      else {
        layoutBlock(child, available, measure);
        const limit = Math.max(0, available - child.cs.margin[1] - child.cs.margin[3]);
        if (child.w > limit) layoutBlock(child, available, measure, limit);
      }
      child.x = x + (child.kind === 'text' ? 0 : blockLeft(child, available, false));
      child.y = y;
    }
    let y = y0, margin = 0;
    for (const child of box.children) {
      if (notes.has(child)) continue;
      const m = child.kind === 'text' ? [0,0,0,0] : child.cs.margin;
      y += Math.max(margin, m[0]);
      place(child, x0, y, main); y += child.h; margin = m[2];
      for (const note of attached.get(child) || []) {
        if (wide) {
          place(note, x0 + main + gap, child.y, rail);
          pending.push(note);
        } else {
          y += Math.max(gap, margin, note.cs.margin[0]);
          place(note, x0, y, main); y += note.h; margin = Math.max(gap, note.cs.margin[2]);
        }
      }
    }
    // Minimize sum of squared distances to the anchor tops, subject to order and gap.
    // Subtract the stacked heights, then pool adjacent groups with inverted means.
    const pools = [], offsets = [];
    let stacked = 0;
    for (let i = 0; i < pending.length; i++) {
      offsets.push(stacked);
      const pool = {start:i, end:i + 1, sum:pending[i].y - stacked, count:1};
      while (pools.length) {
        const prev = pools[pools.length - 1];
        if (prev.sum / prev.count <= pool.sum / pool.count) break;
        pools.pop(); pool.start = prev.start; pool.sum += prev.sum; pool.count += prev.count;
      }
      pools.push(pool); stacked += pending[i].h + gap;
    }
    let bottom = y + margin;
    for (const pool of pools) {
      const top = Math.max(y0, pool.sum / pool.count);
      for (let i = pool.start; i < pool.end; i++) {
        pending[i].y = top + offsets[i]; bottom = Math.max(bottom, pending[i].y + pending[i].h);
      }
    }
    return bottom;
  }

  /* ================================================================
   * 6. 평형 레이아웃: 중력과 압력
   * ================================================================ */

  /** 중력 평형. 항목을 순서대로 떨어뜨려, 다른 항목이나 벽에 닿아 멈추는 위치를 구한다. */
  function settleGravity(items, W, gap, strict) {
    const placed = [];
    let prevY = 0;
    for (const it of items) {
      const w = Math.min(it.w, W), h = it.h;
      const xs = new Set([it.anchor === 'right' ? Math.max(0, W - w) : it.anchor === 'center' ? Math.max(0, (W - w) / 2) : 0]);
      for (const p of placed) { xs.add(p.x + p.w + gap); xs.add(p.x - gap - w); }
      let best = null;
      for (const x of xs) {
        if (x < -0.01 || x + w > W + 0.01) continue;
        let y = strict ? prevY : 0;
        for (const p of placed) {
          if (x < p.x + p.w + gap - 0.01 && x + w > p.x - gap + 0.01) y = Math.max(y, p.y + p.h + gap);
        }
        const kx = it.anchor === 'right' ? -x : it.anchor === 'center' ? Math.abs(x - (W - w) / 2) : x;
        if (!best || y < best.y - 0.01 || (Math.abs(y - best.y) <= 0.01 && kx < best.kx)) best = { x, y, kx };
      }
      if (!best) best = { x: 0, y: prevY, kx: 0 };
      it.x = best.x; it.y = best.y; it.w = w;
      placed.push(it);
      prevY = it.y;
    }
  }

  let LAYOUT_OPTS = {};

  /* ---- 스카이라인: 지금까지 놓인 항목들의 윗면 윤곽. 중력 평형 위치를 빠르게 구한다 ---- */
  function skyMax(sk, x0, x1) {
    let m = 0;
    for (let i = 0; i < sk.length; i++) {
      const s = sk[i];
      if (s.x1 <= x0 + 1e-9) continue;
      if (s.x0 >= x1 - 1e-9) break;
      if (s.t > m) m = s.t;
    }
    return m;
  }
  function skyRaise(sk, x0, x1, t) { // 순수 함수: 새 배열을 돌려준다(이전 스냅샷은 그대로 유지)
    const out = [];
    let placed = false;
    for (const s of sk) {
      if (s.x1 <= x0 + 1e-9) { out.push(s); continue; }
      if (s.x0 >= x1 - 1e-9) { if (!placed) { out.push({ x0, x1, t }); placed = true; } out.push(s); continue; }
      if (s.x0 < x0 - 1e-9) out.push({ x0: s.x0, x1: x0, t: s.t });
      if (!placed) { out.push({ x0, x1, t }); placed = true; }
      if (s.x1 > x1 + 1e-9) out.push({ x0: x1, x1: s.x1, t: s.t });
    }
    if (!placed) out.push({ x0, x1, t });
    const m = [];
    for (const s of out) {
      const l = m[m.length - 1];
      if (l && Math.abs(l.t - s.t) < 1e-6 && Math.abs(l.x1 - s.x0) < 1e-6) l.x1 = s.x1;
      else m.push({ x0: s.x0, x1: s.x1, t: s.t });
    }
    return m;
  }
  // 거리: Math.hypot은 엔진마다 끝자리가 다를 수 있어(규격이 정확도를 정하지 않음) IEEE 규격인 sqrt와 곱셈·덧셈만 쓴다.
function hyp(dx, dy) { return Math.sqrt(dx * dx + dy * dy); }
function skyTop(sk) { let m = 0; for (let i = 0; i < sk.length; i++) if (sk[i].t > m) m = sk[i].t; return m; }
  /** 읽기 순서 역행 거리(px): DOM상 a 다음인 b가 a보다 위에 있으면 올라간 거리, 같은 줄(위쪽 모서리 8px 이내)이면 왼쪽으로 간 거리 */
  function backDist(ax, ay, aw, ah, bx, by, bw, bh) {
    const dy = ay - by; // 위쪽 모서리 기준 (8px 안쪽이면 같은 줄)
    if (dy > 8) return dy;
    if (dy >= -8) { const dx = ax - bx; return dx > 0 ? dx : 0; }
    return 0;
  }
  function skyEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (Math.abs(a[i].t - b[i].t) > 1e-6 || Math.abs(a[i].x0 - b[i].x0) > 1e-6 || Math.abs(a[i].x1 - b[i].x1) > 1e-6) return false;
    }
    return true;
  }

  /**
   * 점진 솔버. 중력 평형(스카이라인)을 유지한 채, 친화력·선호 에너지를 낮추도록 항목 순서를 조금씩 바꾼다.
   *  - 슬라이딩 윈도우: 한 번에 win개 안에서만 교환·삽입한다.
   *  - 증분 평가: 윈도우 앞쪽은 그대로, 뒤쪽은 스카이라인이 이전과 같아지는 순간(재동기화)까지만 다시 놓고
   *    바뀐 항목의 에너지 변화량만 더한다.
   *  - 시간 분할: step(예산)을 프레임마다 불러 조금씩 수렴시킨다. 폭이 바뀌면 이전 순서에서 이어서(웜 스타트) 푼다.
   */
  class Relaxer {
    constructor(items, W, gap, pull, order, win, ex) {
      const n = items.length;
      this.items = items; this.n = n; this.W = W; this.gap = gap; this.pull = pull;
      this.win = win || 12; this.stride = Math.max(1, this.win >> 1);
      this.nbr = Array.from({ length: n }, () => []);
      this.pairs = 0;
      const sums = new Map();
      const add = (i, j, v) => { if (i === j) return; const k = i < j ? i * n + j : j * n + i; sums.set(k, (sums.get(k) || 0) + v); };
      const groups = new Map();
      items.forEach((it, i) => { if (it.kin) { if (!groups.has(it.kin)) groups.set(it.kin, []); groups.get(it.kin).push(i); } });
      // 큰 그룹은 모든 쌍을 잇지 않고, 각 항목에서 SPARSE개의 (결정적) 표본 이웃만 잇는다. 가중치로 총 끌림을 보존한다.
      // → 그룹 크기와 무관하게 항목당 이웃 수가 일정해서 평가 비용이 n에 묶이지 않는다. (연결 그래프이면 군집 효과는 같다)
      const SPARSE = 6, DENSE = 14;
      const hash = (a, b2) => { let h = (a * 374761393 + b2 * 668265263) >>> 0; h = ((h ^ (h >>> 13)) * 1274126177) >>> 0; return h >>> 0; };
      const link = (i, list, w, self) => {
        if (list.length <= DENSE) { for (const j of list) if (j !== i) add(i, j, self && j < i ? 0 : w); return; }
        const ww = w * list.length / (2 * SPARSE);
        for (let s = 0; s < SPARSE; s++) add(i, list[hash(i, s + 1) % list.length], ww);
      };
      for (const ids of groups.values()) {
        if (ids.length <= DENSE) { for (let p2 = 0; p2 < ids.length; p2++) for (let q = p2 + 1; q < ids.length; q++) add(ids[p2], ids[q], 1); }
        else for (let p2 = 0; p2 < ids.length; p2++) { link(ids[p2], ids, 1, false); const nx = ids[(p2 + 1) % ids.length]; add(ids[p2], nx, 1); }
      }
      items.forEach((it, i) => {
        for (const k of it.likes || []) if (groups.has(k)) link(i, groups.get(k), 0.6, false);
        for (const k of it.avoids || []) if (groups.has(k)) link(i, groups.get(k), -0.6, false);
      });
      for (const [k, v] of sums) {
        const i = Math.floor(k / n), j = k % n, w = v * pull;
        if (w) { this.nbr[i].push(j, w); this.nbr[j].push(i, w); this.pairs++; }
      }
      this.hasPrefer = pull > 0 && items.some((it) => it.prefer);
      this.rw = (ex && ex.rw) || 0; this.hw = (ex && ex.hw) || 0; // 읽기 순서·높이 가중치
      this.canMove = n > 1 && (this.pairs > 0 || this.hasPrefer || this.rw > 0 || this.hw > 0);
      this.X = new Float64Array(n); this.Y = new Float64Array(n);
      this._nx = new Float64Array(n); this._ny = new Float64Array(n);
      this.inC = new Int32Array(n); this.stamp = 0;
      this.sky = new Array(n + 1);
      this.big = n > 3 * this.win;
      // 탐색 단계(교란 후 재하강): 지역 최적에서 멈춘 뒤, 일부를 흩뜨려 다시 내려가 더 나은 최적을 찾는다. 결정적 PRNG(시드: n, W, 회차)만 쓴다.
      this.explore = true; this.maxKicks = 40; this.patience = 12; this.kicks = 0; this.fails = 0; this.sc = null; this.kicksWon = 0; this.exEvals = 0; this.maxExploreEvals = 6000 * n;
      this._start(order);
    }

    _start(order) {
      const n = this.n;
      this.ord = order ? order.slice() : this.items.map((_, i) => i);
      this.batch = 16; this.batches = 0; this.rollbacks = 0; this.pending = false;
      this._rebuild();
      this._resetTent();
      this.E0 = this.E; this.approx = 0; this.exact = 0; this.evals = 0; this.accepted = 0; this.sweeps = 0;
      this.cursor = 0; this.queue = null; this.reload = false; this.sweepImproved = false;
      this.converged = !this.canMove;
      this._centroids();
    }

    /** 탐색용 복제본: 그래프·항목은 공유하고 배치 상태만 따로 가진다(확정된 배치는 건드리지 않는다). */
    _spawnScout(order) {
      const sc = Object.create(Relaxer.prototype);
      for (const k of ['items', 'n', 'W', 'gap', 'pull', 'win', 'stride', 'nbr', 'pairs', 'hasPrefer', 'canMove', 'big', 'rw', 'hw']) sc[k] = this[k];
      const n = this.n;
      sc.X = new Float64Array(n); sc.Y = new Float64Array(n); sc._nx = new Float64Array(n); sc._ny = new Float64Array(n);
      sc.inC = new Int32Array(n); sc.stamp = 0; sc.sky = new Array(n + 1);
      sc.explore = false; sc.kicks = 0; sc.fails = 0; sc.sc = null;
      sc._start(order);
      return sc;
    }

    /** 확정된 순서를 흩뜨린 순서: 무작위 삽입·교환 몇 번 (시드 고정이라 같은 입력이면 같은 결과) */
    _kicked() {
      const n = this.n, ord = this.ord.slice();
      let s = (Math.imul(n, 2654435761) ^ Math.imul(this.kicks + 1, 40503) ^ Math.imul(Math.round(this.W), 2246822519) ^ Math.imul(this.fails + 7, 3266489917)) >>> 0;
      const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const m = clamp(Math.round(n * 0.12), 2, 6);
      for (let k = 0; k < m; k++) {
        const p = Math.floor(rnd() * n), d = 1 + Math.floor(rnd() * 2 * this.win);
        const q = clamp(p + (rnd() < 0.5 ? -d : d), 0, n - 1);
        if (q === p) continue;
        if (rnd() < 0.3) { const t = ord[p]; ord[p] = ord[q]; ord[q] = t; } else { const [v] = ord.splice(p, 1); ord.splice(q, 0, v); }
      }
      return ord;
    }

    _startExplore() {
      if (!this.explore || !this.canMove || this.n < 4 || this.kicks >= this.maxKicks || this.fails >= this.patience || this.exEvals >= this.maxExploreEvals) return false;
      this.sc = this._spawnScout(this._kicked());
      return true;
    }

    /** 교란된 복제본을 예산만큼 하강시키고, 확정 배치보다 정확히 낮아졌을 때만 넘겨받는다. 확정 배치의 에너지는 늘지 않는다(최선 유지). */
    _exploreStep(maxEvals, maxMs) {
      const sc = this.sc, r = sc.step(maxEvals, maxMs);
      this.evals += r.evals; this.exEvals += r.evals;
      let changed = false;
      if (sc.converged) {
        this.kicks++;
        if (sc.E < this.E - 0.5) {
          this.ord = sc.ord; this.X = sc.X; this.Y = sc.Y; this.sky = sc.sky; this.E = sc.E;
          this._resetTent(); this._centroids(); this.fails = 0; this.kicksWon++; changed = true;
        } else this.fails++;
        this.sc = null;
        if (!this._startExplore()) this.converged = true;
      }
      return { evals: r.evals, changed };
    }

    /** 작업용(잠정) 상태. 작은 n에서는 확정 상태의 별칭이고, 큰 n에서는 복사본이다. */
    _resetTent() {
      const n = this.n;
      if (this.big) { this.wo = this.ord.slice(); this.tsky = this.sky.slice(); this.TX = this.X.slice(); this.TY = this.Y.slice(); }
      else { this.wo = this.ord; this.tsky = this.sky; this.TX = this.X; this.TY = this.Y; }
      this.tvalid = n; this.tacc = 0; this.tdirty = Infinity; this.tmax = -1;
      this.Hc = n ? skyTop(this.sky[n]) - this.gap : 0; // 잠정 상태의 문서 높이
    }

    _place(sk, it) {
      const W = this.W, gap = this.gap, w = it.w, anchor = it.anchor;
      let bx = 0, by = Infinity, bk = Infinity;
      const tryX = (x) => {
        if (x < -1e-6 || x + w > W + 1e-6) return;
        if (x < 0) x = 0;
        const y = skyMax(sk, x, Math.min(W, x + w + gap));
        const kx = anchor === 'right' ? -x : anchor === 'center' ? Math.abs(x - (W - w) / 2) : x;
        if (y < by - 1e-6 || (Math.abs(y - by) <= 1e-6 && kx < bk)) { bx = x; by = y; bk = kx; }
      };
      tryX(anchor === 'right' ? W - w : anchor === 'center' ? (W - w) / 2 : 0);
      tryX(0); tryX(W - w);
      for (let s = 0; s < sk.length; s++) { tryX(sk[s].x0); tryX(sk[s].x1 - w - gap); tryX(sk[s].x1 - w); }
      if (by === Infinity) { bx = 0; by = skyMax(sk, 0, Math.min(W, w + gap)); }
      return { x: bx, y: by, sk: skyRaise(sk, bx, Math.min(W, bx + w + gap), by + it.h + gap) };
    }

    _rebuild() {
      let sk = [{ x0: 0, x1: this.W, t: 0 }];
      this.sky[0] = sk;
      for (let k = 0; k < this.n; k++) {
        const id = this.ord[k], r = this._place(sk, this.items[id]);
        this.X[id] = r.x; this.Y[id] = r.y; sk = r.sk; this.sky[k + 1] = sk;
      }
      this.E = this.fullEnergy();
    }

    _prefE(it, cx) {
      if (!it.prefer || !(this.pull > 0)) return 0;
      const tx = it.prefer === 'left' ? it.w / 2 : it.prefer === 'right' ? this.W - it.w / 2 : this.W / 2;
      return this.pull * 0.6 * Math.abs(cx - tx);
    }

    /** 처음부터 다시 계산한 전체 에너지 (검증용) */
    fullEnergy(X, Y) {
      X = X || this.X; Y = Y || this.Y;
      let E = 0;
      for (let i = 0; i < this.n; i++) {
        const a = this.items[i], ax = X[i] + a.w / 2, ay = Y[i] + a.h / 2;
        const l = this.nbr[i];
        for (let t = 0; t < l.length; t += 2) {
          const j = l[t];
          if (j < i) continue;
          const b = this.items[j];
          E += l[t + 1] * hyp(ax - X[j] - b.w / 2, ay - Y[j] - b.h / 2);
        }
        E += this._prefE(a, ax);
      }
      if (this.rw > 0) for (let i = 0; i + 1 < this.n; i++) { const a = this.items[i], b = this.items[i + 1]; E += this.rw * backDist(X[i], Y[i], a.w, a.h, X[i + 1], Y[i + 1], b.w, b.h); }
      if (this.hw > 0) { let H = 0; for (let i = 0; i < this.n; i++) H = Math.max(H, Y[i] + this.items[i].h); E += this.hw * H; }
      return E;
    }

    _centroids() {
      const sum = new Map(), cnt = new Map();
      for (let k = 0; k < this.n; k++) {
        const kin = this.items[this.wo[k]].kin;
        if (!kin) continue;
        sum.set(kin, (sum.get(kin) || 0) + k); cnt.set(kin, (cnt.get(kin) || 0) + 1);
      }
      this.cent = new Map();
      for (const [k, s] of sum) if (cnt.get(k) > 1) this.cent.set(k, s / cnt.get(k));
    }

    /** 순서 ord2에서 인덱스 [a,b]가 바뀌었을 때의 결과: 다시 놓인 항목, 스냅샷, 에너지 변화량 */
    _trial(ord2, a, b, limit) {
      const n = this.n, items = this.items;
      let sk = this.tsky[a];
      const ids = [], px = [], py = [], skys = [];
      let k = a, resynced = false;
      const kEnd = limit === undefined ? n : Math.min(n, limit);
      for (; k < kEnd; k++) {
        if (k > b && k <= this.tvalid && skyEqual(sk, this.tsky[k])) { resynced = true; break; } // 재동기화: 이후 항목은 전과 같은 자리
        const id = ord2[k], r = this._place(sk, items[id]);
        sk = r.sk; ids.push(id); px.push(r.x); py.push(r.y); skys.push(sk);
      }
      const st = ++this.stamp, nx = this._nx, ny = this._ny, X = this.TX, Y = this.TY;
      for (let q = 0; q < ids.length; q++) { this.inC[ids[q]] = st; nx[ids[q]] = px[q]; ny[ids[q]] = py[q]; }
      let dE = 0;
      for (let q = 0; q < ids.length; q++) {
        const c = ids[q], it = items[c];
        const ox = X[c] + it.w / 2, oy = Y[c] + it.h / 2, mx1 = nx[c] + it.w / 2, my1 = ny[c] + it.h / 2;
        const l = this.nbr[c];
        for (let t = 0; t < l.length; t += 2) {
          const m = l[t], im = items[m];
          if (this.inC[m] === st) {
            if (m < c) continue;
            dE += l[t + 1] * (hyp(mx1 - nx[m] - im.w / 2, my1 - ny[m] - im.h / 2) - hyp(ox - X[m] - im.w / 2, oy - Y[m] - im.h / 2));
          } else {
            const qx = X[m] + im.w / 2, qy = Y[m] + im.h / 2;
            dE += l[t + 1] * (hyp(mx1 - qx, my1 - qy) - hyp(ox - qx, oy - qy));
          }
        }
        dE += this._prefE(it, mx1) - this._prefE(it, ox);
        if (this.rw > 0) { // 읽기 순서: DOM에서 이웃한 쌍 (c-1,c), (c,c+1)만 다시 잰다
          if (c + 1 < n) { const m = c + 1, im = items[m], mc = this.inC[m] === st;
            dE += this.rw * (backDist(nx[c], ny[c], it.w, it.h, mc ? nx[m] : X[m], mc ? ny[m] : Y[m], im.w, im.h) - backDist(X[c], Y[c], it.w, it.h, X[m], Y[m], im.w, im.h)); }
          if (c > 0 && this.inC[c - 1] !== st) { const m = c - 1, im = items[m];
            dE += this.rw * (backDist(X[m], Y[m], im.w, im.h, nx[c], ny[c], it.w, it.h) - backDist(X[m], Y[m], im.w, im.h, X[c], Y[c], it.w, it.h)); }
        }
      }
      let dH = 0;
      if (this.hw > 0 && !resynced) { // 높이: 끝까지 다시 놓았으면 정확, 중간에 멈췄으면 증가분만 반영(보수적)
        const top = skyTop(sk) - this.gap, fin = k >= n ? top : Math.max(top, this.Hc);
        dH = fin - this.Hc; dE += this.hw * dH;
      }
      return { dE, dH, ids, px, py, skys, a, b };
    }

    _apply(ord2, tr) {
      this.wo = ord2;
      for (let q = 0; q < tr.ids.length; q++) {
        this.TX[tr.ids[q]] = tr.px[q]; this.TY[tr.ids[q]] = tr.py[q];
        this.tsky[tr.a + 1 + q] = tr.skys[q];
      }
      this.accepted++; this.Hc += tr.dH || 0;
      if (this.big) {
        this.tacc++; this.tdirty = Math.min(this.tdirty, tr.a); this.tmax = Math.max(this.tmax, tr.b);
        this.tvalid = tr.a + tr.ids.length; this.pending = true;
      } else { this.ord = ord2; this.E += tr.dE; }
    }

    _move(mv) {
      const [type, p, q] = mv;
      const ord2 = this.wo.slice();
      if (type === 0) { const t = ord2[p]; ord2[p] = ord2[q]; ord2[q] = t; }
      else { const m = ord2.splice(p, 1)[0]; ord2.splice(q, 0, m); }
      const a = Math.min(p, q), b = Math.max(p, q);
      // 1단계: 창 + 꼬리(win개)까지만 다시 놓아 근사 ΔE를 본다 → 비용이 n과 무관(O(win)).
      //   중력 포장에서는 한 카드를 옮기면 아래쪽이 전부 밀려 재동기화가 거의 일어나지 않기 때문에, 전부 재계산하면 O(n)이 된다.
      // 2단계: 근사에서 좋아 보이는 이동만 끝까지(정확하게) 다시 계산하고, 정확한 ΔE가 음수일 때만 채택한다. → 에너지 단조 감소 보장.
      if (this.big) { // 큰 n: 창 근처 근사 ΔE로 '잠정' 채택하고, 묶음(batch)이 쌓이면 한 번만 정밀하게 검증한다(_commit).
        const tr0 = this._trial(ord2, a, b, b + 1 + this.win);
        this.approx++;
        if (tr0.dE < -0.5) { this._apply(ord2, tr0); return true; }
        return false;
      }
      if (this.n > 2 * this.win) {
        const quick = this._trial(ord2, a, b, b + 1 + this.win);
        this.approx++;
        if (quick.dE >= -0.5) return false;
      }
      const tr = this._trial(ord2, a, b);
      this.exact++;
      if (tr.dE < -0.5) { this._apply(ord2, tr); return true; }
      return false;
    }

    _probeTarget(i) {
      const kin = this.items[this.wo[i]].kin;
      if (!kin) return null;
      const c = this.cent.get(kin);
      if (c === undefined || Math.abs(c - i) <= this.win / 2) return null;
      const t = clamp(i + clamp(Math.round(c - i), -this.win, this.win), 0, this.n - 1);
      return t === i ? null : t;
    }

    /** 잠정 스카이라인을 target 지점까지 다시 놓아 유효 범위를 넓힌다 */
    _extend(target) {
      target = Math.min(this.n, target);
      while (this.tvalid < target) {
        const k = this.tvalid, id = this.wo[k], r = this._place(this.tsky[k], this.items[id]);
        this.TX[id] = r.x; this.TY[id] = r.y; this.tsky[k + 1] = r.sk; this.tvalid = k + 1;
      }
    }

    /** 쌓인 잠정 이동을 한 번에 정밀 검증: 처음 바뀐 곳부터 끝까지 한 번만 다시 놓고, 전체 에너지가 실제로 낮아졌을 때만 확정한다. */
    _commit() {
      if (!this.big || !this.pending) return false;
      const n = this.n, a = this.tdirty, nX = this.X.slice(), nY = this.Y.slice(), nsky = this.sky.slice();
      let sk = this.sky[a];
      for (let k = a; k < n; k++) {
        if (k > this.tmax && skyEqual(sk, this.sky[k])) break;
        const id = this.wo[k], r = this._place(sk, this.items[id]);
        nX[id] = r.x; nY[id] = r.y; sk = r.sk; nsky[k + 1] = sk;
      }
      const En = this.fullEnergy(nX, nY);
      this.batches++;
      let ok = false;
      if (En < this.E - 0.5) {
        this.ord = this.wo; this.X = nX; this.Y = nY; this.sky = nsky; this.E = En;
        this.sweepImproved = true; this.batch = Math.min(32, this.batch + 4); ok = true;
      } else { this.rollbacks++; this.batch = Math.max(1, this.batch >> 1); }
      this.pending = false;
      this._resetTent();
      // 성공: 같은 자리에서 창을 새 상태 기준으로 다시 만든다. 실패: 같은 가짜 개선을 되풀이하지 않도록 다음 창으로 넘어간다.
      this.queue = ok ? null : [];
      this.reload = false;
      return ok;
    }

    _loadWindow() {
      const c = this.cursor, hi = Math.min(this.n - 1, c + this.win - 1), q = [];
      for (let i = c; i <= hi; i++) {
        const t = this._probeTarget(i);
        if (t !== null) q.push([1, i, t]);
        for (let j = i + 1; j <= hi; j++) { q.push([0, i, j]); q.push([1, j, i]); }
      }
      this.queue = q.reverse();
    }

    _nextWindow() {
      if (this.queue === null || this.reload) { this.reload = false; this._loadWindow(); return true; }
      this.cursor += this.stride;
      if (this.cursor >= this.n - 1) {
        if (this._commit()) this._changedFlag = true;
        if (!this.sweepImproved || ++this.sweeps >= 80) { if (this._startExplore()) return true; this.converged = true; return false; }
        this.cursor = 0; this.sweepImproved = false; this._centroids();
      }
      if (this.big) this._extend(this.cursor + 2 * this.win + 1);
      this._loadWindow();
      return true;
    }

    /** 최대 maxEvals번(또는 maxMs 밀리초) 평가한다. 프레임마다 호출하면 프레임당 비용이 고정된다. */
    step(maxEvals, maxMs) {
      if (this.converged) return { evals: 0, changed: false };
      const t0 = maxMs ? performance.now() : 0;
      let evals = 0, changed = false;
      this._changedFlag = false;
      while (evals < maxEvals && !this.converged) {
        if (this.sc) {
          const r = this._exploreStep(maxEvals - evals, maxMs ? Math.max(0.05, maxMs - (performance.now() - t0)) : 0);
          evals += r.evals; if (r.changed) changed = true;
          if (maxMs && performance.now() - t0 > maxMs) break;
          continue;
        }
        if (!this.queue || !this.queue.length) { if (!this._nextWindow()) break; continue; }
        const ok = this._move(this.queue.pop());
        evals++; this.evals++;
        if (ok) {
          if (!this.big) { changed = true; this.sweepImproved = true; }
          this.queue = []; this.reload = true;
          if (this.big && this.tacc >= this.batch && this._commit()) this._changedFlag = true;
        }
        if (maxMs && (evals & 7) === 0 && performance.now() - t0 > maxMs) break;
      }
      if (this._changedFlag) changed = true;
      return { evals, changed };
    }
  }

  function fieldLinks(field) {
    if (field._links) return field._links;
    const links = [], rl = field.rl;
    if (rl) {
      for (let i = 0; i < rl.n && links.length < 600; i++) {
        const l = rl.nbr[i];
        for (let t = 0; t < l.length && links.length < 600; t += 2) if (l[t] > i) links.push({ i, j: l[t], a: l[t + 1] });
      }
    }
    field._links = links;
    return links;
  }

  function layoutField(box, W, innerX, y0, measure) {
    const cs = box.cs, gap = cs.gap;
    const items = [];
    for (const k of box.children) {
      if (k.kind === 'text') { // 컨테이너 직속 텍스트는 가로 전체를 쓰는 항목으로 취급
        items.push({ box: k, text: true, want: W, grow: 0, maxW: W, anchor: 'left', w: W, h: 0, x: 0, y: 0, kin: null, likes: [], avoids: [], prefer: null });
        continue;
      }
      if (!k._m0) { k.cs = Object.assign({}, k.cs, { margin: [0, 0, 0, 0] }); k._m0 = true; }
      const wantRaw = k.cs.want != null ? resolve(k.cs.want, W) : 260;
      const maxW = k.cs.maxWidth != null ? resolve(k.cs.maxWidth, W) : W;
      items.push({
        box: k, want: clamp(wantRaw, 40, W), grow: k.cs.grow != null ? k.cs.grow : 1,
        maxW: Math.min(maxW, W), anchor: k.cs.anchor, w: clamp(wantRaw, 40, W), h: 0, x: 0, y: 0,
        kin: k.cs.kin, likes: k.cs.likes, avoids: k.cs.avoids, prefer: k.cs.prefer,
      });
    }
    // 압력 평형: 남는 폭은 모든 열이 똑같이 나눠 갖는다. 열 수는 가장 작은 want에서 나오고,
    // 각 항목은 자기 want에 가장 가까운 수의 열을 차지한다.
    const growers = items.filter((i) => !i.text && i.grow > 0);
    const w0 = growers.length ? Math.min(...growers.map((i) => i.want)) : W;
    const N = Math.max(1, Math.floor((W + gap) / (w0 + gap)));
    const col = (W - (N - 1) * gap) / N;
    for (const it of growers) {
      const k = clamp(Math.round((it.want + gap) / (col + gap)), 1, N);
      it.w = Math.min(it.maxW, Math.floor((k * col + (k - 1) * gap) * 100) / 100);
    }
    items.forEach((it) => {
      if (it.text) { layoutText(it.box, it.w, measure); it.h = it.box.h; }
      else it.h = layoutBlock(it.box, it.w, measure, it.w);
    });

    const pull = (cs.kinPull || 0) * (LAYOUT_OPTS.kinScale === undefined ? 1 : LAYOUT_OPTS.kinScale);
    let rl = null;
    let interactive = null;
    if (cs.layout === 'interactive-field') {
      const key = box.node.attrs.id;
      const fields = LAYOUT_OPTS.fields || {};
      const settings = Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : {};
      const cards = items.map(it => Object.assign({}, it, {id:(it.box.node && it.box.node.attrs.id) || 'box-' + it.box.id}));
      interactive = layoutBoard(cards, W, Object.assign({gap, previous:box.field && box.field.interactive && box.field.interactive.items}, settings));
      for (let i = 0; i < items.length; i++) { items[i].x = interactive.items[i].x; items[i].y = interactive.items[i].y; }
    } else if (cs.strictOrder) {
      settleGravity(items, W, gap, true);
    } else {
      const rw = cs.orderPull || 0, hw = cs.heightPull || 0;
      const sig = [W, gap, pull, rw, hw].concat(items.map((i) => [i.w.toFixed(2), i.h.toFixed(1), i.anchor, i.kin, (i.likes || []).join(), (i.avoids || []).join(), i.prefer].join('|'))).join(';');
      rl = box._rl;
      if (!rl || rl.sig !== sig) {
        let order = null; // 폭이 바뀌어도 이전 순서에서 이어서 푼다(웜 스타트)
        if (rl && pull > 0 && rl.pull > 0 && rl.ids.length === items.length) {
          const idOf = new Map(items.map((it, i) => [it.box.id, i]));
          const o = rl.ord.map((oi) => idOf.get(rl.ids[oi]));
          if (!o.some((v) => v === undefined)) order = o;
        }
        rl = new Relaxer(items, W, gap, pull, order, undefined, { rw, hw });
        rl.sig = sig; rl.ids = items.map((it) => it.box.id);
        box._rl = rl;
        const budget = LAYOUT_OPTS.budget === undefined ? 150 : LAYOUT_OPTS.budget;
        if (budget > 0) rl.step(budget, LAYOUT_OPTS.timeMs || 0);
      }
      for (let i = 0; i < items.length; i++) { items[i].x = rl.X[i]; items[i].y = rl.Y[i]; }
    }
    let bottom = 0;
    for (const it of items) {
      it.box.x = innerX + it.x;
      it.box.y = y0 + it.y;
      it.box.fieldItem = true;
      bottom = Math.max(bottom, it.y + it.h);
    }
    box.field = {
      items, W, gap, x0: innerX, y0, rl, interactive,
      energy: rl && rl.canMove ? { before: rl.E0, after: rl.E, evals: rl.evals, converged: rl.converged, n: rl.n } : null,
    };
    return y0 + bottom;
  }

  /** 프레임마다 호출: 예산(평가 횟수 또는 밀리초)만큼 솔버를 진행한다. 바뀐 것이 있으면 layoutDocument를 다시 부르면 된다. */
  function solveStep(doc, opts) {
    opts = opts || {};
    let evals = 0, changed = false, pending = false, energy = null;
    const maxEvals = opts.budget || 200, maxMs = opts.timeMs || 0;
    for (const b of walkBoxes(doc.rootBox)) {
      const rl = b._rl;
      if (!rl || !rl.canMove) continue;
      if (!rl.converged) {
        const r = rl.step(Math.max(1, maxEvals - evals), maxMs);
        evals += r.evals; if (r.changed) changed = true;
      }
      if (!rl.converged) pending = true;
      energy = { before: rl.E0, after: rl.E, evals: rl.evals, converged: rl.converged, n: rl.n };
    }
    if (changed) delete doc.__inspect;
    return { evals, changed, converged: !pending, energy };
  }

  /* ================================================================
   * 7. 페인트: 디스플레이 리스트 (캔버스를 모른다)
   * ================================================================ */
  function paintBox(box, ox, oy, dl, opts) {
    let x = ox + box.x, y = oy + box.y;
    if (box.fieldItem && opts.pos) {
      const p = opts.pos(box);
      if (p) { x = ox + p.x; y = oy + p.y; }
    }
    const cs = box.cs;
    if (box.kind === 'text') {
      for (const ln of box.lines) {
        for (const f of ln.frags) {
          if (f.picture) {
            const pic=f.picture.replaced, left=x+f.x, top=y+ln.y+ln.lh-f.h;
            dl.push(pic.ref ? {t:'image',ref:pic.ref,x:left,y:top,w:f.w,h:f.h} :
              {t:'rect',x:left,y:top,w:f.w,h:f.h,fill:'rgba(120,130,150,0.18)',r:2});
            if (f.cs.href) dl.push({t:'link',x:left,y:top,w:f.w,h:f.h,href:f.cs.href});
            continue;
          }
          if (f.space && !opts.selectable && !f.deco) continue;
          const cmd = { t: 'text', x: x + f.x, y: y + ln.y + ln.lh / 2, text: f.text, font: f.font, color: f.color };
          if (opts.selectable && Number.isFinite(f.offset)) { cmd.offset = f.offset; cmd.width = f.w; cmd.lineHeight = ln.lh; }
          if (f.cs && f.cs.href) { cmd.href = f.cs.href; cmd.width = f.w; cmd.lineHeight = ln.lh; }
          dl.push(cmd);
          if (f.deco && f.deco.indexOf('underline') >= 0 && !f.space) {
            dl.push({ t: 'line', x1: x + f.x, x2: x + f.x + f.w, y: y + ln.y + ln.lh / 2 + f.cs.fontSize * 0.55, color: f.color });
          }
        }
      }
      return;
    }
    if (cs.background || cs.borderWidth) {
      dl.push({ t: 'rect', x, y, w: box.w, h: box.h, fill: cs.background, stroke: cs.borderWidth ? cs.borderColor : null, sw: cs.borderWidth, r: cs.radius });
    }
    // A block-level <a> (a card, a tile) is clickable over its whole box, not only its glyphs.
    if (cs.href && box.node && box.node.tag === 'a') dl.push({ t: 'link', x, y, w: box.w, h: box.h, href: cs.href });
    if (box.replaced && box.replaced.vector) {
      paintVector(box.replaced, x + cs.padding[3] + cs.borderWidth, y + cs.padding[0] + cs.borderWidth, dl);
    } else if (box.replaced && box.replaced.ref) {
      dl.push({t:'image', ref:box.replaced.ref, x:x+cs.padding[3]+cs.borderWidth, y:y+cs.padding[0]+cs.borderWidth, w:box.replaced.dw, h:box.replaced.dh});
    } else if (box.replaced) {
      dl.push({ t: 'rect', x: x + cs.borderWidth + cs.padding[3], y: y + cs.borderWidth + cs.padding[0], w: box.replaced.dw, h: box.replaced.dh, fill: 'rgba(120,130,150,0.18)', stroke: null, sw: 0, r: 4 });
      if (box.replaced.alt) dl.push({ t: 'text', x: x + cs.padding[3] + 10, y: y + cs.padding[0] + box.replaced.dh / 2, text: box.replaced.alt, font: `400 13px ${cs.fontFamily}`, color: '#667' });
    }
    if (box.marker) dl.push({ t: 'text', x: x - 18, y: y + cs.lineHeight / 2 + cs.padding[0] + cs.borderWidth, text: box.marker, font: fontOf(cs), color: cs.color });
    if(box.grid){
      const g=box.grid;
      if(g.caption)paintBox(g.caption,x,y,dl,opts);
      if(g.chart) for(const c of g.chart.commands) dl.push(translateCommand(c,x+cs.padding[3]+cs.borderWidth,y+g.plotY));
      if(g.bar)dl.push(translateCommand(g.bar,x,y));
      if(g.cards)for(const r of g.cardRects)dl.push(Object.assign({t:'rect',fill:'#f3f6f4',r:4},r,{x:x+r.x,y:y+r.y}));
      for(const c of box.children){
        const from=dl.length;
        // a cell's own background fills its whole frame (the page colored the cell, not just its inside)
        if(!g.cards)dl.push({t:'rect',x:x+c.x-6,y:y+c.y-4,w:c.outerW,h:c.outerH,fill:c.cs.background||(c.node.tag==='th'?'#edf3ee':'#ffffff'),stroke:'#bac8c1',sw:1});
        if(c.caption)dl.push({t:'text',text:c.caption,font:'400 12px Malgun Gothic',color:'#49665b',x:x+c.x,y:y+c.y-9});
        paintBox(c,x,y,dl,opts);
        if(g.bar)for(let i=from;i<dl.length;i++)Object.assign(dl[i],{table:box.id,range:g.bar.range,clipX:x+g.bar.x,clipW:g.bar.w});
      }
    }else for (const k of box.children) paintBox(k, x, y, dl, opts);
    if (opts.debug && box.field) {
      const { items, x0, y0 } = box.field;
      items.forEach((it, i) => {
        const b = it.box;
        const p = opts.pos ? opts.pos(b) : null;
        const ix = x + (p ? p.x : b.x), iy = y + (p ? p.y : b.y);
        dl.push({ t: 'debugRect', x: ix, y: iy, w: it.w, h: it.h, label: `${i + 1} · ${Math.round(it.w)}×${Math.round(it.h)}`, press: it.w - it.want, anchor: it.anchor });
      });
      for (const l of fieldLinks(box.field)) {
        const A = items[l.i], B = items[l.j];
        const pa = opts.pos ? opts.pos(A.box) : null, pb = opts.pos ? opts.pos(B.box) : null;
        const ax = x + (pa ? pa.x : A.box.x) + A.w / 2, ay = y + (pa ? pa.y : A.box.y) + A.h / 2;
        const bx = x + (pb ? pb.x : B.box.x) + B.w / 2, by = y + (pb ? pb.y : B.box.y) + B.h / 2;
        dl.push({ t: 'debugLink', x1: ax, y1: ay, x2: bx, y2: by, a: l.a });
      }
      dl.push({ t: 'debugField', x: x + x0, y: y + y0, w: box.field.W, gap: box.field.gap });
    }
  }

  function translateCommand(c,dx,dy){
    const out=Object.assign({},c);
    for(const k of ['x','cx','x1','x2'])if(c[k]!=null)out[k]+=dx;
    for(const k of ['y','cy','y1','y2'])if(c[k]!=null)out[k]+=dy;
    if(c.d)out.d=c.d.map(op=>op.map((v,i)=>i?v+(i%2?dx:dy):v));
    if(c.svgClip)out.svgClip=[c.svgClip[0]+dx,c.svgClip[1]+dy,c.svgClip[2],c.svgClip[3]];
    return out;
  }
  function paintDocument(doc, opts) {
    opts = opts || {};
    const dl = [];
    const bg = doc.body.cs.background;
    dl.push({ t: 'clear', color: bg || '#ffffff', w: doc.width, h: doc.height });
    const b = doc.rootBox;
    const o = Object.assign({}, opts);
    paintBox(b, 0, 0, dl, o);
    return dl;
  }

  /* ================================================================
   * 8. 문서 API
   * ================================================================ */
  // Prepare normalized reading order once, before measuring any fragments.
  function prepareSelection(rootBox) {
    const paragraphs = []; let length = 0,previous=null;
    for (const box of walkBoxes(rootBox)) {
      if (box.kind !== 'text') continue;
      let text = '';
      if (previous) {
        const a=previous.cell,b=box.cell;
        const sep=a && b && a.table===b.table && (a.row!==b.row || a.col!==b.col) ? (a.row===b.row?'\t':'\n') : '\n\n';
        paragraphs.push(sep);length+=sep.length;
      }
      previous=box;
      let atLineStart = true;
      for (const run of box.inlines) {
        run.offset = length + text.length;
        if (run.br) { text += '\n'; atLineStart = true; continue; }
        let value = run.text.replace(/[ \t\r\n\f]+/g, ' ');
        if (atLineStart || text.slice(-1) === ' ') value = value.replace(/^ /, '');
        run.text = value;
        text += value;
        if (value) atLineStart = false;
      }
      text = text.replace(/ $/, '');
      paragraphs.push(text); length += text.length;
    }
    return paragraphs.join('');
  }

  function loadDocument(html, opts) {
    const t0 = now();
    const dom = parseHTML(html);
    const t1 = now();
    const body = findTag(dom, 'body') || dom;
    if (body === dom) dom.tag = 'body';
    const sheets = collectTag(dom, 'style', []).map((s) => parseSheet(s.children.map((c) => c.text).join('\n'), 2));
    const rules = UA.concat(...sheets);
    computeStyles(body, null, rules, {});
    const t2 = now();
    boxId = 0;
    const rootBox = makeBox(body);
    if(opts && opts.tableView)for(const b of walkBoxes(rootBox))if(b.grid)b.tableView=opts.tableView(b);
    const warnings = [], imageSources = Object.create(null), imageIds = new Map();
    for (const box of walkBoxes(rootBox)) {
      if (!box.replaced) continue;
      for (const warning of box.replaced.warnings || []) warnings.push(warning);
      if (box.node.tag !== 'img') continue;
      const src = box.node.attrs.src || '';
      if (/^data:image\/(?:png|jpeg);base64,/i.test(src)) {
        if (!imageIds.has(src)) imageIds.set(src,'embedded/'+(imageIds.size+1));
        const id=imageIds.get(src);
        imageSources[id]=src;box.replaced.ref=id;
      }
    }
    const t3 = now();
    let nodes = 0;
    (function count(n) { nodes++; for (const c of n.children || []) count(c); })(dom);
    return { dom, body, rootBox, warnings, imageSources, plainText: opts && opts.selectable ? prepareSelection(rootBox) : undefined, width: 0, height: 0, rulesCount: rules.length, nodes, timings: { parse: t1 - t0, style: t2 - t1, build: t3 - t2, layout: 0 } };
  }

  function layoutDocument(doc, width, measure, opts) {
    const t = now();
    LAYOUT_OPTS = opts || {};
    delete doc.__inspect;
    doc.width = width;
    const b = doc.rootBox;
    const readingWidth = LAYOUT_OPTS.readingWidth;
    const available = readingWidth && b.cs.width == null && b.cs.maxWidth == null
      ? Math.min(width, readingWidth) : width;
    // A centered reading column can lend its outer margin to full-width sections.
    // Limit this to the page and direct flow children, where no neighboring column
    // can occupy the margin. Do not widen prose or change its line breaks.
    if (b.cs.layout === 'references' || b.children.some(k => k.cs.layout === 'references')) {
      const page = Object.assign({}, b, {w:Math.max(0,available - b.cs.margin[1] - b.cs.margin[3])});
      if (b.cs.width != null) page.w = resolve(b.cs.width,available);
      if (b.cs.maxWidth != null) page.w = Math.min(page.w,resolve(b.cs.maxWidth,available));
      if (b.cs.minWidth != null) page.w = Math.max(page.w,resolve(b.cs.minWidth,available));
      const outside = width - blockLeft(page,width,!!readingWidth) - page.w;
      for (const section of [b].concat(b.children)) {
        if (section.cs.layout !== 'references') continue;
        const full = section === b || (b.cs.layout === 'flow' && section.cs.width == null && section.cs.maxWidth == null);
        section._outsideNotes = full && outside >= 204 + section.cs.gap ? 200 : 0;
      }
    }
    layoutBlock(b, available, measure);
    b.x = blockLeft(b, width, !!readingWidth);
    b.y = b.cs.margin[0];
    doc.height = Math.ceil(b.h + b.cs.margin[0] + b.cs.margin[2]);
    doc.timings.layout = now() - t;
    return doc.height;
  }

  function* walkBoxes(box) { yield box; if(box.inlines) for(const r of box.inlines) if(r.picture) yield r.picture; if(box.grid && box.grid.caption)yield* walkBoxes(box.grid.caption); for (const c of box.children || []) yield* walkBoxes(c); }
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/* 캔버스 측정/실행기 (브라우저 전용) */
  /** 문서에 붙은(보이지 않는) 캔버스의 2D 컨텍스트. 떼어 놓은 캔버스는 serif 같은 일반 글꼴을 문서와 다르게 해석한다(헤드리스 Chrome에서 확인). */
  function attachedCtx() {
    const cv = document.createElement('canvas');
    cv.setAttribute('aria-hidden', 'true'); cv.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden;pointer-events:none';
    (document.body || document.documentElement).appendChild(cv);
    return cv.getContext('2d');
  }
  function canvasMeasurer() {
    let ctx = null;
    const cache = new Map();
    return (font, text) => {
      const k = font + '|' + text;
      let v = cache.get(k);
      if (v === undefined) { if (!ctx) ctx = attachedCtx(); ctx.font = font; v = ctx.measureText(text).width; cache.set(k, v); }
      return v;
    };
  }

  /** opts.text(cmd, ctx): 글자 그리기를 가로챌 수 있다. true를 돌려주면 캔버스 fillText를 건너뛴다. */
  function drawList(ctx, dl, dpr, opts) {
    for (let c of dl) {
      if(c.table && c.t!=='tableBar'){
        const shift=Math.max(0,Math.min(c.range,(opts && opts.tableScroll || {})[c.table]||0));
        ctx.save();ctx.beginPath();ctx.rect(c.clipX,0,c.clipW,Math.max(ctx.canvas.height,1)/dpr);ctx.clip();
        c=translateCommand(c,-shift,0);
      }
      if (c.svgClip) {
        ctx.save();ctx.beginPath();ctx.rect(...c.svgClip);ctx.clip();
      }
      switch (c.t) {
        case 'clear':
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = c.color; ctx.fillRect(0, 0, c.w, c.h);
          break;
        case 'rect': {
          ctx.beginPath();
          if (c.r > 0 && ctx.roundRect) ctx.roundRect(c.x, c.y, c.w, c.h, c.r); else ctx.rect(c.x, c.y, c.w, c.h);
          if (c.fill) { ctx.fillStyle = c.fill; ctx.fill(); }
          if (c.stroke && c.sw) { ctx.lineWidth = c.sw; ctx.strokeStyle = c.stroke; ctx.save(); ctx.clip(); ctx.lineWidth = c.sw * 2; ctx.stroke(); ctx.restore(); }
          break;
        }
        case 'text':
          if (opts && opts.text && opts.text(c, ctx, dpr)) break;
          ctx.font = c.font; ctx.fillStyle = c.color; ctx.textBaseline = c.baseline || 'middle';
          ctx.fillText(c.text, c.x, c.y);
          break;
        case 'line':
          ctx.strokeStyle = c.color; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(c.x1, c.y); ctx.lineTo(c.x2, c.y); ctx.stroke();
          break;
        case 'path':
        case 'arc': {
          const path = new Path2D();
          if (c.t === 'path') {
            for (const p of c.d) {
              switch (p[0]) {
                case 'M': path.moveTo(p[1],p[2]); break;
                case 'L': path.lineTo(p[1],p[2]); break;
                case 'Q': path.quadraticCurveTo(p[1],p[2],p[3],p[4]); break;
                case 'C': path.bezierCurveTo(p[1],p[2],p[3],p[4],p[5],p[6]); break;
                case 'Z': path.closePath(); break;
              }
            }
          } else {
            const delta=c.a1-c.a0, full=Math.abs(delta)>=2*Math.PI;
            if (!(c.r>0) || !delta) break;
            if (c.fill && !full) path.moveTo(c.cx,c.cy);
            path.arc(c.cx,c.cy,c.r,c.a0,c.a0+Math.sign(delta)*Math.min(Math.abs(delta),2*Math.PI),delta<0);
            if (full || c.fill) path.closePath();
          }
          ctx.save();
          if (c.fill) {ctx.fillStyle=c.fill;ctx.fill(path);}
          if (c.stroke && c.sw>0) {
            ctx.strokeStyle=c.stroke;ctx.lineWidth=c.sw;ctx.lineCap=c.cap || 'butt';
            ctx.lineJoin=c.join || 'miter';ctx.miterLimit=4;ctx.setLineDash(c.dash || []);ctx.stroke(path);
          }
          ctx.restore();break;
        }
        case 'tableBar':
          ctx.fillStyle='#e0e9e5';ctx.fillRect(c.x,c.y,c.w,c.h);
          ctx.fillStyle='#708b80';
          {const thumb=Math.max(12,c.w*c.w/(c.w+c.range)),s=Math.min(c.range,(opts && opts.tableScroll || {})[c.table]||0);
          ctx.fillRect(c.x+s/c.range*(c.w-thumb),c.y+2,thumb,c.h-4);}
          break;
        case 'image': {
          const key=c.ref || c.key, images=opts && opts.images;
          const image=images && (typeof images.get==='function' ? images.get(key) :
            Object.prototype.hasOwnProperty.call(images,key) && images[key]);
          if (image) ctx.drawImage(image,c.x,c.y,c.w,c.h);
          else {
            ctx.save();ctx.fillStyle='#fff1d3';ctx.fillRect(c.x,c.y,c.w,c.h);
            ctx.font='12px sans-serif';ctx.fillStyle='#683c13';ctx.textBaseline='middle';
            if (c.w>8) ctx.fillText('이미지 없음 · '+key,c.x+4,c.y+c.h/2,c.w-8);
            ctx.restore();
          }
          break;
        }
        case 'debugLink':
          ctx.save();
          ctx.strokeStyle = c.a > 0 ? 'rgba(45,127,240,' + Math.min(0.8, 0.25 + c.a * 0.35) + ')' : 'rgba(217,72,27,0.6)';
          ctx.lineWidth = Math.min(3, 0.8 + Math.abs(c.a) * 1.2);
          if (c.a < 0) ctx.setLineDash([3, 4]);
          ctx.beginPath(); ctx.moveTo(c.x1, c.y1); ctx.lineTo(c.x2, c.y2); ctx.stroke();
          ctx.restore();
          break;
        case 'debugField':
          ctx.save();
          ctx.strokeStyle = 'rgba(217,72,27,0.5)'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
          ctx.strokeRect(c.x + 0.5, c.y + 0.5, c.w, 8);
          ctx.restore();
          break;
        case 'debugRect': {
          ctx.save();
          ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(217,72,27,0.9)'; ctx.lineWidth = 1.5;
          ctx.strokeRect(c.x + 0.5, c.y + 0.5, c.w - 1, c.h - 1);
          ctx.setLineDash([]);
          // 중력: 앵커 쪽 위 모서리로 향하는 화살표
          const gx = c.anchor === 'right' ? c.x + c.w - 14 : c.anchor === 'center' ? c.x + c.w / 2 : c.x + 14;
          ctx.strokeStyle = 'rgba(217,72,27,0.95)'; ctx.fillStyle = 'rgba(217,72,27,0.95)';
          ctx.beginPath(); ctx.moveTo(gx, c.y + 30); ctx.lineTo(gx, c.y + 12); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(gx, c.y + 8); ctx.lineTo(gx - 4, c.y + 15); ctx.lineTo(gx + 4, c.y + 15); ctx.closePath(); ctx.fill();
          // 압력: 오른쪽으로 늘어난 만큼 막대
          if (c.press > 1) {
            ctx.fillStyle = 'rgba(45,127,240,0.9)';
            ctx.fillRect(c.x + c.w - Math.min(c.press, c.w - 8) - 4, c.y + c.h - 9, Math.min(c.press, c.w - 8), 4);
          }
          ctx.font = '600 11px ui-monospace, Menlo, monospace'; ctx.textBaseline = 'alphabetic';
          const tw = ctx.measureText(c.label).width + 10;
          ctx.fillStyle = 'rgba(217,72,27,0.95)'; ctx.fillRect(c.x + c.w - tw - 4, c.y + 4, tw, 17);
          ctx.fillStyle = '#fff'; ctx.fillText(c.label, c.x + c.w - tw + 1, c.y + 16);
          ctx.restore();
          break;
        }
      }
      if (c.svgClip) ctx.restore();
      if(c.table && c.t!=='tableBar')ctx.restore();
    }
  }

  function loadImages(doc) {
    const images=new Map();
    return Promise.all(Object.keys(doc.imageSources).map(id=>new Promise(resolve=>{
      const image=new Image();
      image.onload=()=>{images.set(id,image);resolve();};
      image.onerror=()=>resolve(); // drawList supplies a visible placeholder.
      image.src=doc.imageSources[id];
    }))).then(()=>images);
  }



  /* ───────────────────────── 피드(띠) API ─────────────────────────
   * 기사가 계속 들어오는 보드를 위한 배치. 카드를 오래된 순서대로 띠(bandSize장)로 묶고, 닫힌 띠는 다시 건드리지 않는다.
   * insert: 'solve'  = 열린 띠를 매번 처음부터 푼다(기준). explore:false를 주면 탐색 없이 한 번 내려앉기만 한다("순서대로 쌓기" 기준선)
   *         'settle' = 새 카드를 열린 띠의 맨 위 빈 자리에 끼우고, 띠가 차면 한 번 푼다
   *         'deep'   = 새 카드를 같은 kin 카드 바로 아래 칸에 끼우고 그 열의 아래 카드만 민다(정리 없음, 높이가 커질 수 있음)
   * remove(id): 닫힌 띠의 나머지는 제자리에 두고 빈칸이 남는다(solve 모드의 맨 위 띠만 다시 풂).
   * 카드 폭이 모두 같은 열 배치(열 수는 width와 카드의 want로 정해짐)를 전제로 한다. 실험적 API: FEED_SCHEMA가 바뀌면 저장 상태는 호환되지 않는다. */
  const FEED_SCHEMA = 2; // 2: 띠가 자기 카드 목록을 갖는다(카드 삭제 지원)
  function createFeed(opts) {
    opts = opts || {};
    if (typeof opts.measure !== 'function') throw new Error('createFeed: measure 함수가 필요하다');
    const W = opts.width || 540, GAP = opts.gap === undefined ? 12 : opts.gap, KP = opts.kinPull === undefined ? 1 : opts.kinPull;
    const B = opts.bandSize || 9, INSERT = opts.insert || 'settle', CSS = opts.css || '', measure = opts.measure, EXPLORE = opts.explore !== false;
    if (!['solve', 'settle', 'deep'].includes(INSERT)) throw new Error('createFeed: insert는 solve|settle|deep');
    if (!(B >= 1)) throw new Error('createFeed: bandSize는 1 이상');
    const cards = [], kinIdx = new Map(), sizes = new Map(), bands = []; let refW = null;
    const optsKey = JSON.stringify({ W, GAP, KP, B, INSERT, CSS, EXPLORE });
    const kinClass = (kin) => { if (kin === undefined || kin === null || kin === '') return ''; if (!kinIdx.has(kin)) kinIdx.set(kin, kinIdx.size); return 'k' + kinIdx.get(kin); };
    const boardHtml = (list) => { // list: 카드 배열(최신이 앞)
      const kc = list.map((c) => kinClass(c.kin)), used = [...new Set(kc.filter(Boolean))];
      return '<style>' + CSS + '.board{layout:field;gap:' + GAP + 'px;kin-pull:' + KP + ';order-pull:0}' + used.map((k) => '.' + k + '{kin:' + k + '}').join('') + '</style><div class="board">' + list.map((c, i) => '<div class="card ' + kc[i] + '"' + (c.style ? ' style="' + c.style.replace(/"/g, '&quot;') + '"' : '') + '>' + c.html + '</div>').join('') + '</div>';
    };
    const fieldBoxOf = (d) => { for (const b of walkBoxes(d.rootBox)) if (b.field) return b; return null; };
    // 카드 목록(최신이 앞)을 풀어 {items, H, order}를 돌려준다. warmOrder가 있으면 그 순서에서 이어 푼다.
    function solveList(list, explore, warmOrder) {
      const d = loadDocument(boardHtml(list)); layoutDocument(d, W, measure, { budget: 0 });
      const fb = fieldBoxOf(d), rl = fb && fb._rl;
      if (rl) {
        if (warmOrder) {
          const idx = new Map(list.map((c, i) => [c.id, i])), kept = warmOrder.filter((id) => idx.has(id)).map((id) => idx.get(id)), seen = new Set(kept);
          rl._start(list.map((_, i) => i).filter((i) => !seen.has(i)).concat(kept));
        }
        rl.explore = explore && EXPLORE; let g = 0; while (!rl.converged && g++ < 200000) rl.step(500);
      }
      const H = layoutDocument(d, W, measure, { budget: 0 });
      return { items: fb.field.items.map((it, i) => ({ id: list[i].id, kin: it.kin, x: it.x, y: it.y, w: it.w, h: it.h })), H, order: rl ? rl.ord.map((i) => list[i].id) : list.map((c) => c.id) };
    }
    const sizeOf = (c) => { if (!sizes.has(c.id)) sizes.set(c.id, solveList([c], false).items[0]); return sizes.get(c.id); };
    const columns = (w) => { const xs = []; for (let x = 0; x + w <= W + 0.5; x += w + GAP) xs.push(x); return xs; };
    const near = (a, r) => Math.max(a.x - (r.x + r.w), r.x - (a.x + a.w), 0) <= GAP * 1.5 && Math.max(a.y - (r.y + r.h), r.y - (a.y + a.h), 0) <= GAP * 1.5;
    const bottomOf = (items) => items.reduce((m, it) => Math.max(m, it.y + it.h), 0);
    // 맨 위 끼워넣기: 열 맨 위의 빈 자리에 넣고(필요하면 전체를 아래로 민다) 나머지는 그대로 둔다
    function pinTop(prev, card) {
      const sz = sizeOf(card), w = sz.w, h = sz.h; let best = null;
      const xs = [...new Set(prev.items.map((it) => it.x).concat(columns(w)))];
      for (const x of xs) {
        let top = Infinity; for (const it of prev.items) if (it.x < x + w - 0.5 && it.x + it.w > x + 0.5) top = Math.min(top, it.y);
        const yn = top === Infinity ? 0 : top - GAP - h, shift = yn < 0 ? -yn : 0, Hn = Math.max(prev.H + shift, yn + shift + h), rect = { x, y: yn + shift, w, h };
        const adj = prev.items.some((it) => sz.kin != null && it.kin === sz.kin && near({ x: it.x, y: it.y + shift, w: it.w, h: it.h }, rect));
        const score = Hn - (adj ? 30 : 0);
        if (!best || score < best.score) best = { score, x, y: yn + shift, shift, Hn };
      }
      const items = prev.items.map((it) => Object.assign({}, it, { y: it.y + best.shift }));
      items.unshift({ id: card.id, kin: sz.kin, x: best.x, y: best.y, w, h });
      return { items, H: best.Hn, holes: prev.holes || 0, order: items.map((it) => it.id) };
    }
    // 깊이 끼워넣기: 같은 kin 카드 바로 아래 칸에 넣고, 그 열에서 그 아래 카드만 민다
    function pinDeep(prev, card) {
      const sz = sizeOf(card), w = sz.w, h = sz.h; let best = null;
      const cols = [...new Set(prev.items.map((it) => it.x).concat(columns(w)))];
      const consider = (items, rect, moved, adj) => { const Hn = Math.max(bottomOf(items), rect.y + rect.h), score = Hn + 30 * moved - (adj ? 150 : 0); if (!best || score < best.score) best = { score, items, rect, H: Hn }; };
      for (const x of cols) {
        const inCol = prev.items.filter((it) => it.x < x + w - 0.5 && it.x + it.w > x + 0.5).sort((a, b) => a.y - b.y);
        const top = inCol.length ? inCol[0].y : Infinity, yn = top === Infinity ? 0 : top - GAP - h, shift = yn < 0 ? -yn : 0;
        const its = prev.items.map((it) => Object.assign({}, it, { y: it.y + shift })), rect = { x, y: yn + shift, w, h };
        consider(its, rect, shift > 0 ? prev.items.length : 0, its.some((it) => sz.kin != null && it.kin === sz.kin && near(it, rect)));
        for (const c of inCol) if (sz.kin != null && c.kin === sz.kin) {
          const set = new Set(inCol.filter((it) => it.y > c.y).map((it) => it.id));
          consider(prev.items.map((it) => (set.has(it.id) ? Object.assign({}, it, { y: it.y + h + GAP }) : Object.assign({}, it))), { x, y: c.y + c.h + GAP, w, h }, set.size, true);
        }
      }
      const items = best.items; items.unshift({ id: card.id, kin: sz.kin, x: best.rect.x, y: best.rect.y, w, h });
      return { items, H: best.H, holes: prev.holes || 0, order: items.map((it) => it.id) };
    }
    const listOf = (band) => band.cards.slice().reverse(); // 최신이 앞
    const seal = (res, bc) => { res.cards = bc; res.ent = null; return res; };
    const feed = {
      get size() { return cards.length; },
      has(id) { return cards.some((c) => c.id === id); },
      /** 카드 한 장을 맨 위(최신)에 넣는다. card: {id, kin, html, style?} — kin은 같은 묶음을 가리키는 아무 값, style은 카드 div에 붙는 인라인 스타일 */
      push(card) {
        if (!card || card.id === undefined || typeof card.html !== 'string') throw new Error('push: {id, kin, html}이 필요하다');
        if (cards.some((c) => c.id === card.id)) throw new Error('push: 이미 있는 id ' + card.id);
        const nw = { id: card.id, kin: card.kin, html: card.html, style: card.style };
        if (INSERT !== 'solve') { // 끼워넣기는 모든 카드가 같은 폭의 열에 놓인다고 가정한다. 다르면 겹침이 생기므로 미리 막는다.
          const sz = sizeOf(nw); if (refW === null) refW = cards.length ? sizeOf(cards[0]).w : sz.w;
          if (Math.abs(sz.w - refW) > 0.5) { sizes.delete(nw.id); throw new Error('push: 카드 폭(' + sz.w.toFixed(1) + 'px)이 기존 카드(' + refW.toFixed(1) + 'px)와 다르다. insert "' + INSERT + '"는 같은 폭의 카드만 받는다(다른 폭은 insert:"solve")'); }
        }
        cards.push(nw);
        let k = bands.length - 1; if (k < 0 || bands[k].cards.length >= B) k = bands.length; // 맨 위 띠가 차 있으면 새 띠
        const prev = bands[k], bc = prev ? prev.cards.concat([nw]) : [nw], cnt = bc.length, list = bc.slice().reverse();
        let res;
        if (INSERT === 'solve') res = solveList(list, true);
        else if (cnt === 1) res = solveList([nw], false);
        else if (INSERT === 'deep') res = pinDeep(prev, nw);
        else { res = pinTop(prev, nw); if (cnt === B) res = solveList(list, true); }
        bands[k] = seal(res, bc);
        return feed;
      },
      /** 카드 한 장을 뺀다. 닫힌 띠의 나머지 카드는 그 자리에 그대로 두고(빈칸이 남는다, 띠 높이는 가장 아래 카드에 맞춰 줄어든다),
       *  insert가 'solve'일 때만 맨 위 띠를 처음부터 다시 푼다. 띠가 비면 그 띠를 없앤다. */
      remove(id) {
        const ci = cards.findIndex((c) => c.id === id);
        if (ci < 0) throw new Error('remove: 없는 id ' + id);
        cards.splice(ci, 1); sizes.delete(id);
        const k = bands.findIndex((b) => b.cards.some((c) => c.id === id)), band = bands[k], bc = band.cards.filter((c) => c.id !== id);
        if (!bc.length) { bands.splice(k, 1); return feed; }
        let res;
        if (INSERT === 'solve' && k === bands.length - 1) res = solveList(bc.slice().reverse(), true);
        else { const items = band.items.filter((it) => it.id !== id).map((it) => Object.assign({}, it)); res = { items, H: bottomOf(items), order: band.order.filter((o) => o !== id), holes: (band.holes || 0) + 1 }; }
        bands[k] = seal(res, bc);
        return feed;
      },
      /** 카드를 뺀 띠(빈칸이 남은 띠)만 처음부터 다시 풀어 빈칸을 없앤다. 움직인 띠 수를 돌려준다. 나머지 띠는 그대로다. 호출할 때만 움직이므로 언제 할지는 쓰는 쪽이 정한다. */
      compact() {
        let n = 0;
        for (let k = 0; k < bands.length; k++) { const b = bands[k]; if (!b.holes) continue; bands[k] = seal(solveList(listOf(b), true), b.cards); n++; }
        return n;
      },
      /** 빈칸이 남은 띠의 수 */
      get holes() { return bands.reduce((n, b) => n + (b.holes ? 1 : 0), 0); },
      /** 좌표: {height, items:[{id, kin, x, y, w, h, band}]}. 최신 띠가 맨 위, 띠 안의 순서는 풀이 결과 그대로. */
      layout() {
        let y0 = 0; const items = [], kinOf = new Map(cards.map((c) => [c.id, c.kin]));
        for (let k = bands.length - 1; k >= 0; k--) { for (const it of bands[k].items) items.push({ id: it.id, kin: kinOf.get(it.id), x: it.x, y: it.y + y0, w: it.w, h: it.h, band: k }); y0 += bands[k].H + GAP; }
        return { height: bands.length ? y0 - GAP : 0, items };
      },
      /** 그리기용 디스플레이 리스트 배열(오래된 띠 먼저). posFn(id) → {x, y}를 주면 그 위치로 그린다(애니메이션용). */
      paint(posFn) {
        const lay = feed.layout(), at = new Map(lay.items.map((it) => [it.id, it])), out = [];
        for (const band of bands) {
          let ent = band.ent;
          if (!ent) { const list = listOf(band), d = loadDocument(boardHtml(list)); layoutDocument(d, W, measure, { budget: 0 }); const ids = new Map(); let i = 0; for (const b of walkBoxes(d.rootBox)) if (b.fieldItem) ids.set(b, list[i++].id); ent = band.ent = { d, ids }; }
          out.push(paintDocument(ent.d, { pos: (box) => { const id = ent.ids.get(box), p = posFn && posFn(id); return p || at.get(id) || { x: box.x, y: box.y }; } }));
        }
        return out;
      },
      /** JSON으로 저장할 수 있는 상태. load로 풀이 없이 복원한다. */
      save() { return { schema: FEED_SCHEMA, engine: Urtzi.version, optsKey, kins: [...kinIdx.keys()], cards: cards.map((c) => ({ id: c.id, kin: c.kin, html: c.html, style: c.style })), bands: bands.map((b) => ({ items: b.items.map((it) => ({ id: it.id, kin: it.kin, x: it.x, y: it.y, w: it.w, h: it.h })), H: b.H, order: b.order.slice(), holes: b.holes || 0 })) }; },
      load(state) {
        if (!state || state.schema !== FEED_SCHEMA) throw new Error('feed.load: 저장 상태의 schema가 맞지 않는다 (' + (state && state.schema) + ' ≠ ' + FEED_SCHEMA + ')');
        if (state.optsKey !== optsKey) throw new Error('feed.load: 만들 때의 옵션(width/gap/kinPull/bandSize/insert/css)이 저장 상태와 다르다');
        const nc = [], seq = new Map();
        for (const c of state.cards) { seq.set(c.id, nc.length); nc.push({ id: c.id, kin: c.kin, html: c.html, style: c.style }); }
        const nb = state.bands.map((b) => {
          const bc = b.items.map((it) => { if (!seq.has(it.id)) throw new Error('feed.load: 띠의 카드 ' + it.id + '가 cards에 없다'); return nc[seq.get(it.id)]; }).sort((x, y) => seq.get(x.id) - seq.get(y.id));
          return seal({ items: b.items.map((it) => Object.assign({}, it)), H: b.H, order: b.order.slice(), holes: b.holes || 0 }, bc);
        });
        cards.length = 0; kinIdx.clear(); sizes.clear(); bands.length = 0;
        for (const k of state.kins || []) kinIdx.set(k, kinIdx.size); // 띠 안의 kin 이름(k0, k1…)이 저장 때와 같은 번호가 되게 한다
        for (const c of nc) cards.push(c); for (const b of nb) bands.push(b); refW = null;
        return feed;
      },
    };
    return feed;
  }

  // Interactive fields are small boards. The caller owns the previous result and pins.
  function layoutBoard(cards, width, options) {
    const opts = options || {};
    function nonnegative(n, label) {
      if (typeof n !== 'number' || !isFinite(n) || n < 0) throw new RangeError(label);
      return n;
    }
    nonnegative(width, 'board width');
    const gap = nonnegative(opts.gap === undefined ? 12 : opts.gap, 'gap');
    const inertia = nonnegative(opts.inertia === undefined ? 0.8 : opts.inertia, 'inertia');
    const pull = nonnegative(opts.pull === undefined ? 0.45 : opts.pull, 'pull');
    const old = new Map((opts.previous || []).map(p => [p.id, p]));
    const pins = opts.pins || {}, ids = new Set();
    const items = cards.map(card => {
      if (typeof card.id !== 'string' || !card.id || ids.has(card.id)) throw new Error('unique card id required');
      ids.add(card.id);
      return {id:card.id, kin:card.kin || '', avoids:card.avoids || [], likes:card.likes || [],
        w:Math.min(width, nonnegative(card.w, 'card width')), h:nonnegative(card.h, 'card height'), x:0, y:0,
        pinned:Object.prototype.hasOwnProperty.call(pins, card.id)};
    });
    function collides(a, b) {
      return a.x < b.x + b.w + gap - 1e-7 && b.x < a.x + a.w + gap - 1e-7 &&
        a.y < b.y + b.h + gap - 1e-7 && b.y < a.y + a.h + gap - 1e-7;
    }
    function relationship(a, b) {
      if (a.avoids.indexOf(b.kin) >= 0 || b.avoids.indexOf(a.kin) >= 0) return -1;
      return a.kin && a.kin === b.kin || a.likes.indexOf(b.kin) >= 0 || b.likes.indexOf(a.kin) >= 0 ? 1 : 0;
    }
    function pairCost(a, b, relation) {
      const distance = Math.abs(a.x + a.w/2 - b.x - b.w/2) + Math.abs(a.y + a.h/2 - b.y - b.h/2);
      return pull * (relation > 0 ? distance : Math.max(0, (a.w + b.w) / 2 + 2 * gap - distance));
    }
    function movement(a) {
      const p = old.get(a.id);
      return p ? Math.abs(a.x - p.x) + Math.abs(a.y - p.y) : 0;
    }
    let spanL = new Float64Array(16), spanR = new Float64Array(16);
    const placed = [];
    for (const a of items) {
      if (!a.pinned) continue;
      const p = pins[a.id];
      if (!p || !isFinite(p.x) || !isFinite(p.y) || typeof p.x !== 'number' || typeof p.y !== 'number') throw new Error('invalid pin');
      a.x = Math.max(0, Math.min(width - a.w, p.x)); a.y = Math.max(0, p.y);
      // After a resize, earlier source-order pins have priority in a collision.
      for (const b of placed.slice().sort((i,j) => i.y - j.y)) {
        if (collides(a,b)) a.y = b.y + b.h + gap;
      }
      placed.push(a);
    }
    function settle(a, others, keep) {
      const xs = new Set([0, width - a.w]), ys = new Set([0]);
      const last = old.get(a.id);
      if (last) { xs.add(Math.min(width - a.w, Math.max(0,last.x))); ys.add(last.y); }
      if (keep) { xs.add(a.x); ys.add(a.y); }
      const links = [];
      for (const b of others) {
        xs.add(b.x); xs.add(b.x + b.w + gap); xs.add(b.x - a.w - gap);
        ys.add(b.y); ys.add(b.y + b.h + gap); ys.add(b.y - a.h - gap);
        const r = relationship(a,b);
        if (r) links.push([b,r]);
      }
      function score() {
        let value = a.y + movement(a) * inertia;
        for (const link of links) value += pairCost(a,link[0],link[1]);
        return value;
      }
      const ox = a.x, oy = a.y;
      let bestX = ox, bestY = oy, best = keep ? score() : Infinity;
      // Same candidates in the same order as a full scan. A candidate is skipped only
      // when a lower bound on score() shows it cannot beat the current best:
      //   score >= y + inertia*|y-last.y| + pull*sum|dy|  (row part)
      //          + inertia*|x-last.x| + pull*sum|dx|     (column part)
      // over attracting links; repulsion costs are nonnegative. Bounds are shrunk by a
      // relative margin so rounding can never skip a candidate the full scan would take.
      const attract = links.filter(l => l[1] > 0).map(l => l[0]);
      const cy = attract.map(b => b.y + b.h / 2).sort((p, q) => p - q), cx = attract.map(b => b.x + b.w / 2);
      const prefix = [0];
      for (const c of cy) prefix.push(prefix[prefix.length - 1] + c);
      // sum |v - c| over cy in O(log n); only used inside a bound with a margin
      function spread(v) {
        let lo = 0, hi = cy.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (cy[m] < v) lo = m + 1; else hi = m; }
        return Math.max(0, v * lo - prefix[lo] + (prefix[cy.length] - prefix[lo]) - v * (cy.length - lo));
      }
      const lastY = last ? last.y : null;
      const moveX = last ? last.x : null;
      const xsList = [], gx = [];
      for (const x of xs) {
        if (x < 0 || x + a.w > width + 1e-7) continue;
        let g = moveX === null ? 0 : inertia * Math.abs(x - moveX);
        for (const c of cx) g += pull * Math.abs(x + a.w / 2 - c);
        xsList.push(x); gx.push(g);
      }
      let minG = Infinity, xMin = Infinity, xMax = -Infinity;
      for (const x of xsList) { if (x < xMin) xMin = x; if (x > xMax) xMax = x; }
      for (const g of gx) if (g < minG) minG = g;
      const safe = v => v - Math.abs(v) * 1e-9 - 1e-6;
      const byY = others.slice().sort((p, q) => p.y - q.y);
      if (spanL.length < byY.length) { spanL = new Float64Array(byY.length * 2); spanR = new Float64Array(byY.length * 2); }
      let tallest = 0;
      for (const b of byY) if (b.h > tallest) tallest = b.h;
      for (const y of ys) {
        if (y < 0 || y > best) continue;
        let gy = y + (lastY === null ? 0 : inertia * Math.abs(y - lastY)) + pull * spread(y + a.h / 2);
        if (safe(gy + minG) >= best - 1e-7) continue;
        // Cards that overlap this row in y (the vertical half of collides()).
        let lo = 0, hi = byY.length;
        const from = y - gap - tallest - 1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (byY[m].y < from) lo = m + 1; else hi = m; }
        let k = 0;
        for (let i = lo; i < byY.length; i++) {
          const b = byY[i];
          if (!(b.y < y + a.h + gap - 1e-7)) break;
          if (y < b.y + b.h + gap - 1e-7) {
            // x is blocked by b iff left < x < right; keep spans sorted by left (insertion sort)
            const left = b.x - a.w - gap + 1e-7, right = b.x + b.w + gap - 1e-7;
            let j = k++;
            while (j > 0 && spanL[j - 1] > left) { spanL[j] = spanL[j - 1]; spanR[j] = spanR[j - 1]; j--; }
            spanL[j] = left; spanR[j] = right;
          }
        }
        // Fast path: when the union of the open spans contains every candidate, skip the row.
        if (k && xsList.length) {
          let R = spanR[0];
          for (let i = 1; i < k && spanL[i] < R; i++) if (spanR[i] > R) R = spanR[i];
          if (spanL[0] < xMin && R > xMax) continue;
        }
        for (let i = 0; i < xsList.length; i++) {
          if (safe(gy + gx[i]) >= best - 1e-7) continue;
          const x = xsList[i];
          let hit = false;
          for (let j = 0; j < k; j++) if (spanL[j] < x && x < spanR[j]) { hit = true; break; }
          if (hit) continue;
          a.x = x; a.y = y;
          const cost = score();
          if (cost < best - 1e-7) { best = cost; bestX = x; bestY = y; }
        }
      }
      a.x = bestX; a.y = bestY;
      return ox !== a.x || oy !== a.y;
    }
    for (const a of items) {
      if (a.pinned) continue;
      settle(a, placed, false); placed.push(a);
    }
    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      for (const a of items) {
        if (!a.pinned && settle(a, items.filter(b => b !== a), true)) changed = true;
      }
      if (!changed) break;
    }
    function explain(id) {
      const a = items.find(i => i.id === id);
      if (!a) return null;
      const links = [];
      for (const b of items) {
        if (a === b) continue;
        const r = relationship(a,b);
        if (r) links.push({id:b.id, type:r > 0 ? 'attract' : 'repel', cost:pairCost(a,b,r)});
        const dx = Math.max(a.x - b.x - b.w, b.x - a.x - a.w);
        const dy = Math.max(a.y - b.y - b.h, b.y - a.y - a.h);
        if ((Math.abs(dx-gap)<1e-6 && dy<gap) || (Math.abs(dy-gap)<1e-6 && dx<gap))
          links.push({id:b.id, type:'contact', cost:0});
      }
      return {id, pinned:a.pinned, gravity:a.y, inertia:inertia * movement(a), links};
    }
    const shared = items.filter(a => old.has(a.id));
    const moved = shared.filter(a => movement(a) > 0.5).length;
    return {items, height:items.reduce((h,a) => Math.max(h,a.y+a.h),0), explain,
      moved, shared:shared.length, movedFraction:shared.length ? moved / shared.length : 0};
  }

  // Topmost link under a point, in paint coordinates. Text links use their glyph box;
  // block links (t:'link') their whole box. Commands clipped by a table only count
  // inside the visible part. Returns null when the point is not on a link.
  function linkAt(commands, px, py) {
    for (let i = commands.length - 1; i >= 0; i--) {
      const c = commands[i];
      if (!c || !c.href) continue;
      if (c.clipW > 0 && (px < c.clipX || px > c.clipX + c.clipW)) continue;
      if (c.t === 'text') {
        const half = (c.lineHeight || 0) / 2;
        if (px >= c.x && px <= c.x + (c.width || 0) && py >= c.y - half && py <= c.y + half) return c.href;
      } else if (c.t === 'link') {
        if (px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h) return c.href;
      }
    }
    return null;
  }

  // In-document links (href="#id"). The reading-order offset (doc.plainText) of the place an id
  // names: the first text inside the element with that id, or, for an empty element, the first
  // text after it. Also finds <a name="…">, percent-encoded ids ("#%EC%97%AD%EC%82%AC") and
  // GitHub's "user-content-" ids. "#" and "#top" without such an element give 0, the top.
  // -1 when nothing has that id, or the document was loaded without { selectable: true }.
  function anchorOffset(doc, id) {
    if (!doc || !doc.dom || typeof doc.plainText !== 'string') return -1;
    const raw = String(id == null ? '' : id).replace(/^#/, '');
    if (!raw) return 0;
    const names = [raw];
    try { const d = decodeURIComponent(raw); if (d !== raw) names.push(d); } catch (e) { /* keep raw */ }
    for (const n of names.slice()) names.push('user-content-' + n);
    const order = new Map(), byId = new Map(), byName = new Map();
    let count = 0;
    (function walk(n) {
      order.set(n, count++);
      if (n.type !== 'text' && n.attrs) {
        if (n.attrs.id && !byId.has(n.attrs.id)) byId.set(n.attrs.id, n);
        if (n.tag === 'a' && n.attrs.name && !byName.has(n.attrs.name)) byName.set(n.attrs.name, n);
      }
      for (const c of n.children || []) walk(c);
    })(doc.dom);
    let target = null;
    for (const n of names) if (!target && byId.has(n)) target = byId.get(n);
    for (const n of names) if (!target && byName.has(n)) target = byName.get(n);
    if (!target) return names.some((n) => n.toLowerCase() === 'top') ? 0 : -1;
    // Runs are in DOM order inside a box, but boxes need not be (floats, tables): keep the
    // run whose text node comes first after the target's start.
    const at = order.get(target);
    let best = Infinity, offset = -1;
    for (const box of walkBoxes(doc.rootBox)) {
      if (box.kind !== 'text') continue;
      for (const r of box.inlines || []) {
        if (!Number.isFinite(r.offset)) continue;
        const src = RUN_SOURCE.get(r), k = src ? order.get(src) : undefined;
        if (k !== undefined && k > at && k < best) { best = k; offset = r.offset; }
      }
    }
    return offset >= 0 ? offset : doc.plainText.length;
  }

  const Urtzi = {
    version: '0.4.3',translateCommand,tableWidths,
    balanceSubtitle, layoutBoard, linkAt,
    parseHTML, parseSheet, loadDocument, layoutDocument, paintDocument, walkBoxes,
    canvasMeasurer, attachedCtx, drawList, loadImages,
    solveStep, counters, createFeed,
    anchorOffset,
    internals: { settleGravity, layoutText, layoutBlock, Relaxer, skyMax, skyRaise },
  };
  if (root) root.UrtziEngine = Urtzi;
  if (typeof module !== 'undefined' && module.exports) module.exports = Urtzi;
})(typeof window !== 'undefined' ? window : this);
