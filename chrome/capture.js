// Runs in the page (chrome.scripting): the document as it is drawn now, as static HTML.
// Shared by the popup (with pictures) and the right-click menu (without).
//
// Many sites keep their layout rules in style files Urtzi does not load. So each element
// takes along what Chrome computed for it (margins, paddings, borders, colors, font size
// and weight, alignment, block or inline) as an inline style, the site's own style sheets
// are left out, and elements Chrome does not show are dropped. Folded sections (<details>)
// are opened, so what they hold can be read. Authored widths (34%, 100%) are kept.
// Pictures: each visible <img> gets its drawn size (width/height in px) and an absolute
// address; images[] lists the addresses so the popup can turn them into PNG/JPEG inside
// the file. Hidden images and empty sizing spacers go.
function urtziCapture(maxChars, pictures) {
  // A canvas (a game, a chart drawn by script) is kept as a picture of the moment it was sent,
  // unless pictures are off. Up to 12 canvases and about 12 MB of them; a canvas the page may
  // not read back (drawn from another site) stays a placeholder.
  let canvasBudget = 12e6, canvasCount = 0;
  const canvasShot = (c) => {
    if (pictures === false || canvasCount >= 12 || !c.width || !c.height) return null;
    try {
      let src = c;
      const scale = Math.min(1, 1600 / Math.max(c.width, c.height));
      if (scale < 1) { src = document.createElement('canvas'); src.width = Math.round(c.width * scale); src.height = Math.round(c.height * scale); src.getContext('2d').drawImage(c, 0, 0, src.width, src.height); }
      let url = src.toDataURL('image/png');
      if (url.length > 3e6) url = src.toDataURL('image/jpeg', 0.85);
      if (url === 'data:,' || url.length > canvasBudget) return null;
      canvasBudget -= url.length; canvasCount++;
      return url;
    } catch (e) { return null; }
  };
  const ENGINE_BLOCK = new Set(['HTML', 'BODY', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'NAV', 'ASIDE', 'P', 'UL', 'OL',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'LI', 'TABLE', 'DETAILS', 'SUMMARY', 'FIGURE', 'FIGCAPTION',
    'DL', 'DT', 'DD', 'FORM', 'FIELDSET', 'LEGEND', 'ADDRESS', 'CENTER', 'HGROUP', 'MENU', 'SEARCH', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'CAPTION']);
  const live = Array.from(document.documentElement.querySelectorAll('*'));
  const doc = document.documentElement.cloneNode(true);
  const copy = Array.from(doc.querySelectorAll('*'));
  const images = [], index = new Map(), drop = [];
  const px = (v) => parseFloat(v) || 0;
  const transparent = (c) => !c || c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c);
  function styleOf(a, cs, parent) {
    const out = [];
    // block or inline, as the engine understands it
    const d = cs.display;
    const want = /^inline/.test(d) || d === 'contents' || d === 'ruby' ? 'inline' : d === 'list-item' ? 'list-item' : 'block';
    const engine = a.tagName === 'LI' ? 'list-item' : ENGINE_BLOCK.has(a.tagName) ? 'block' : 'inline';
    const row = (d === 'flex' || d === 'inline-flex') && cs.flexDirection === 'row' && (cs.flexWrap === 'nowrap' || cs.flexWrap === 'wrap');
    if (row) out.push('display:flex', 'flex-wrap:' + cs.flexWrap, 'column-gap:' + cs.columnGap, 'row-gap:' + cs.rowGap, 'justify-content:' + cs.justifyContent, 'align-items:' + cs.alignItems);
    else if (want !== engine && !/^TABLE|^T[RDHB]|^THEAD|^TFOOT|^CAPTION/.test(a.tagName)) out.push('display:' + want);
    const floated = cs.cssFloat === 'left' || cs.cssFloat === 'right';
    if (floated) out.push('float:' + cs.cssFloat);
    if (cs.clear && cs.clear !== 'none') out.push('clear:' + cs.clear);
    const inRow = parent && /^(inline-)?flex$/.test(parent.display) && parent.flexDirection === 'row' && (parent.flexWrap === 'nowrap' || parent.flexWrap === 'wrap');
    if ((floated || inRow) && !a.style.width) out.push('width:' + a.getBoundingClientRect().width + 'px');
    const box = (p) => [cs[p + 'Top'], cs[p + 'Right'], cs[p + 'Bottom'], cs[p + 'Left']].map((v) => Math.round(px(v) * 10) / 10 + 'px');
    const m = box('margin'), pd = box('padding');
    if (m.some((v) => v !== '0px')) out.push('margin:' + m.join(' '));
    if (pd.some((v) => v !== '0px')) out.push('padding:' + pd.join(' '));
    const bw = [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth].map(px);
    const bs = [cs.borderTopStyle, cs.borderRightStyle, cs.borderBottomStyle, cs.borderLeftStyle];
    if (bw.every((w, i) => w > 0 && bs[i] !== 'none' && bs[i] !== 'hidden')) out.push('border-width:' + Math.round(Math.max.apply(null, bw)) + 'px', 'border-color:' + cs.borderTopColor);
    if (!transparent(cs.backgroundColor)) out.push('background-color:' + cs.backgroundColor);
    if (!parent || cs.color !== parent.color) out.push('color:' + cs.color);
    if (!parent || cs.fontSize !== parent.fontSize) out.push('font-size:' + cs.fontSize);
    if (!parent || cs.fontWeight !== parent.fontWeight) out.push('font-weight:' + (Number(cs.fontWeight) >= 600 ? 'bold' : 'normal'));
    if (cs.lineHeight !== 'normal' && (!parent || cs.lineHeight !== parent.lineHeight)) out.push('line-height:' + cs.lineHeight);
    if (cs.fontStyle === 'italic' && (!parent || parent.fontStyle !== 'italic')) out.push('font-style:italic');
    const ta = cs.textAlign.replace(/^-webkit-/, '').replace(/^start$/, 'left').replace(/^end$/, 'right');
    if (!parent || cs.textAlign !== parent.textAlign) out.push('text-align:' + ta);
    if (/underline|line-through/.test(cs.textDecorationLine) && (!parent || cs.textDecorationLine !== parent.textDecorationLine)) out.push('text-decoration:' + cs.textDecorationLine);
    // widths as the page wrote them (34%, 100%), so the page still reflows
    for (const k of ['width', 'min-width', 'max-width']) { const v = a.style.getPropertyValue(k); if (v && !/var\(|calc\(/.test(v)) out.push(k + ':' + v); }
    return out.join(';');
  }
  const seen = new Map();
  // Cut off by an ancestor that clips (overflow hidden/clip): the other slides of a carousel,
  // the rest of a clamped list. Chrome does not show them, so they are left out like hidden
  // elements. Scrollable boxes (overflow auto/scroll) keep their content.
  const clips = new Map();
  const clipOf = (el) => {
    if (!clips.has(el)) {
      const s = seen.get(el) || getComputedStyle(el);
      clips.set(el, /hidden|clip/.test(s.overflowX + ' ' + s.overflowY) ? el.getBoundingClientRect() : null);
    }
    return clips.get(el);
  };
  const clippedOut = (a) => {
    const r = a.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    for (let p = a.parentElement, n = 0; p && p !== document.body && p !== document.documentElement && n < 40; p = p.parentElement, n++) {
      const c = clipOf(p);
      if (c && c.width > 0 && c.height > 0 && (r.right <= c.left + 1 || r.left >= c.right - 1 || r.bottom <= c.top + 1 || r.top >= c.bottom - 1)) return true;
    }
    return false;
  };
  for (let i = 0; i < copy.length && i < live.length; i++) {
    const a = live[i], b = copy[i];
    if (!document.body.contains(a) && a !== document.body) continue;    // <head>: leave as is
    if (a.closest('svg') && a.tagName.toLowerCase() !== 'svg') continue; // inside pictures drawn in SVG
    const cs = getComputedStyle(a);
    // Not shown by Chrome (other themes, closed menus). Content of a closed <details> is kept.
    if (cs.display === 'none' && !(a.closest('details:not([open])') && a.closest('details:not([open])') !== a)) { drop.push(b); continue; }
    if (cs.visibility === 'hidden' && !a.querySelector('*')) { drop.push(b); continue; }
    if (!a.closest('details:not([open])') && clippedOut(a)) { drop.push(b); continue; }
    const parent = a.parentElement && seen.get(a.parentElement);
    seen.set(a, cs);
    b.setAttribute('style', styleOf(a, cs, parent));
    b.removeAttribute('class');
    for (const at of Array.from(b.attributes)) if (/^data-v-/.test(at.name)) b.removeAttribute(at.name);
    if (b.tagName === 'DETAILS') b.setAttribute('open', '');
    if (b.tagName === 'CANVAS') {
      const shot = canvasShot(a);
      if (shot) {
        const r = a.getBoundingClientRect(), img = document.createElement('img');
        img.setAttribute('src', shot); img.setAttribute('width', String(Math.round(r.width))); img.setAttribute('height', String(Math.round(r.height)));
        img.setAttribute('alt', '보낸 순간의 캔버스 장면'); img.setAttribute('style', b.getAttribute('style') || '');
        b.replaceWith(img);
      } else { const s = document.createElement('span'); s.textContent = '[그림 영역]'; b.replaceWith(s); }
    }
    else if (b.tagName === 'TEXTAREA') b.textContent = a.value;
    else if (b.tagName === 'SELECT') { Array.from(b.options).forEach((o, k) => { if (a.options[k] && a.options[k].selected) o.setAttribute('selected', ''); else o.removeAttribute('selected'); }); }
    else if (b.tagName === 'IMG') {
      const r = a.getBoundingClientRect(), w = Math.round(r.width), h = Math.round(r.height);
      let src = a.currentSrc || a.getAttribute('data-src') || a.src || '';
      const spacer = /^data:image\/svg\+xml/i.test(src) && a.getAttribute('aria-hidden') === 'true';
      if (w < 2 || h < 2 || spacer || cs.visibility === 'hidden') { drop.push(b); continue; }
      try { src = new URL(src, location.href).href; } catch (e) { drop.push(b); continue; }
      ['srcset', 'sizes', 'loading', 'decoding'].forEach((n) => b.removeAttribute(n));
      b.setAttribute('src', src); b.setAttribute('width', String(w)); b.setAttribute('height', String(h));
      if (/^(https?:|data:image\/)/i.test(src)) {
        if (!index.has(src)) { index.set(src, images.length); images.push({ src, w, h }); }
        else { const k = images[index.get(src)]; k.w = Math.max(k.w, w); k.h = Math.max(k.h, h); }
        b.setAttribute('data-urtzi-img', String(index.get(src)));
      }
    }
    else if (b.tagName === 'INPUT') { if (a.type !== 'password' && a.type !== 'hidden') b.setAttribute('value', a.value); else b.removeAttribute('value'); }
  }
  drop.forEach((n) => n.remove());
  doc.querySelectorAll('picture source').forEach((n) => n.remove());
  // the site's style sheets (their rules are now inline), and what a static reader cannot use or must not run
  doc.querySelectorAll('style, link[rel~="stylesheet"], script, noscript, template, iframe, frame, object, embed, link[rel="preload"], link[rel="modulepreload"]').forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const at of Array.from(el.attributes)) if (/^on/i.test(at.name) || (/^(href|src|action)$/i.test(at.name) && /^\s*javascript:/i.test(at.value))) el.removeAttribute(at.name);
  });
  // The width Chrome laid the page out at: the inline pixel values above belong to it.
  const head = doc.querySelector('head');
  if (head) { const m = document.createElement('meta'); m.setAttribute('name', 'urtzi-width'); m.setAttribute('content', String(document.documentElement.clientWidth)); head.prepend(m); }
  const html = '<!doctype html>\n' + doc.outerHTML;
  if (html.length > maxChars) return { error: '페이지가 너무 큽니다 (' + Math.round(html.length / 1048576) + 'MB, 20MB까지)' };
  const sel = String(getSelection() || '').slice(0, 20000);
  return { url: location.href, title: document.title, html, images, selection: sel || undefined, lang: document.documentElement.lang || undefined };
}
