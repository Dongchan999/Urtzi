// Runs in the page (chrome.scripting): the document as it is drawn now, as static HTML.
// Shared by the popup (with pictures) and the right-click menu (without).
// Pictures: each visible <img> gets its drawn size (width/height in px) and an absolute
// address; images[] lists the addresses so the popup can turn them into PNG/JPEG inside
// the file. Hidden images (other themes, lazy placeholders) and empty sizing spacers go.
function urtziCapture(maxChars) {
  const live = Array.from(document.documentElement.querySelectorAll('input, textarea, select, canvas, img'));
  const doc = document.documentElement.cloneNode(true);
  const copy = Array.from(doc.querySelectorAll('input, textarea, select, canvas, img'));
  const images = [], index = new Map(), drop = [];
  for (let i = 0; i < copy.length && i < live.length; i++) {
    const a = live[i], b = copy[i];
    if (b.tagName === 'CANVAS') { const s = document.createElement('span'); s.textContent = '[그림 영역]'; b.replaceWith(s); }
    else if (b.tagName === 'TEXTAREA') b.textContent = a.value;
    else if (b.tagName === 'SELECT') { Array.from(b.options).forEach((o, k) => { if (a.options[k] && a.options[k].selected) o.setAttribute('selected', ''); else o.removeAttribute('selected'); }); }
    else if (b.tagName === 'IMG') {
      const r = a.getBoundingClientRect(), w = Math.round(r.width), h = Math.round(r.height);
      let src = a.currentSrc || a.getAttribute('data-src') || a.src || '';
      const spacer = /^data:image\/svg\+xml/i.test(src) && (a.getAttribute('aria-hidden') === 'true' || !a.alt);
      if (w < 2 || h < 2 || spacer || getComputedStyle(a).visibility === 'hidden') { drop.push(b); continue; }
      try { src = new URL(src, location.href).href; } catch (e) { drop.push(b); continue; }
      ['srcset', 'sizes', 'loading', 'decoding', 'style', 'class'].forEach((n) => b.removeAttribute(n));
      b.setAttribute('src', src); b.setAttribute('width', String(w)); b.setAttribute('height', String(h));
      if (/^(https?:|data:image\/)/i.test(src)) {
        if (!index.has(src)) { index.set(src, images.length); images.push({ src, w, h }); }
        else { const k = images[index.get(src)]; k.w = Math.max(k.w, w); k.h = Math.max(k.h, h); }
        b.setAttribute('data-urtzi-img', String(index.get(src)));
      }
    }
    else if (a.type !== 'password' && a.type !== 'hidden') b.setAttribute('value', a.value);
    else b.removeAttribute('value');
  }
  drop.forEach((n) => n.remove());
  doc.querySelectorAll('picture source').forEach((n) => n.remove());
  // what a static reader cannot use, or must not run (after the copies above, so their order matched)
  doc.querySelectorAll('script, noscript, template, iframe, frame, object, embed, link[rel="preload"], link[rel="modulepreload"]').forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const at of Array.from(el.attributes)) if (/^on/i.test(at.name) || (/^(href|src|action)$/i.test(at.name) && /^\s*javascript:/i.test(at.value))) el.removeAttribute(at.name);
  });
  const html = '<!doctype html>\n' + doc.outerHTML;
  if (html.length > maxChars) return { error: '페이지가 너무 큽니다 (' + Math.round(html.length / 1048576) + 'MB, 20MB까지)' };
  const sel = String(getSelection() || '').slice(0, 20000);
  return { url: location.href, title: document.title, html, images, selection: sel || undefined, lang: document.documentElement.lang || undefined };
}
