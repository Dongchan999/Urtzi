// The popup: capture the tab, optionally turn its pictures into PNG/JPEG data inside the
// page (the browser draws SVG, WebP and the rest; Urtzi itself never goes to the network),
// and hand the page to Urtzi (native messaging, chrome/background.js has the details).
'use strict';
const HOST = 'com.urtzi.reader';
const MAX_PAGE = 20 * 1024 * 1024, MAX_TOTAL = 55 * 1024 * 1024, MAX_IMAGE = 8 * 1024 * 1024, MAX_SIDE = 1600, MAX_IMAGES = 400;
const $ = (id) => document.getElementById(id);
const say = (text, bad) => { $('status').textContent = text; $('status').className = bad ? 'bad' : ''; };
try { $('pictures').checked = localStorage.getItem('pictures') !== 'no'; } catch (e) {}
$('pictures').addEventListener('change', () => { try { localStorage.setItem('pictures', $('pictures').checked ? 'yes' : 'no'); } catch (e) {} });
$('send').addEventListener('click', async () => {
  $('send').disabled = true;
  try {
    await send();
  } catch (e) {
    say('페이지를 보내지 못했습니다. ' + (e.message || String(e)), true);
  } finally {
    $('send').disabled = false;
  }
});

async function send() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let page;
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['capture.js'] });
    const [out] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: (max, pics) => urtziCapture(max, pics), args: [MAX_PAGE, $('pictures').checked] });
    page = out && out.result;
  } catch (e) { return say('이 페이지는 보낼 수 없습니다 (브라우저 내부 페이지나 웹 스토어 등)', true); }
  if (!page) return say('페이지를 읽지 못했습니다', true);
  if (page.error) return say(page.error, true);
  let note = '';
  if ($('pictures').checked && page.images.length) {
    try {
      const r = await pictures(page);
      note = ' · 그림 ' + r.done + '개' + (r.skipped ? ', 못 담은 그림 ' + r.skipped + '개' : '');
    } catch (e) {
      note = ' · 그림 포함 실패 (' + (e.message || String(e)) + ')';
    }
  }
  delete page.images;
  say('Urtzi로 보내는 중…');
  let reply;
  try { reply = await chrome.runtime.sendNativeMessage(HOST, Object.assign({ type: 'page', open: true }, page)); }
  catch (e) {
    const m = String((e && e.message) || e);
    return say(/not found|not registered|Specified native messaging host/i.test(m) ? 'Urtzi 설정 → 크롬 연결에서 "켜기"를 먼저 누르세요' : 'Urtzi에 연결하지 못했습니다: ' + m, true);
  }
  if (!reply || !reply.ok) return say((reply && reply.error) || 'Urtzi가 답하지 않았습니다', true);
  if (reply.opened === false) {
    const saved = reply.file || reply.name;
    return say((reply.error || '저장했지만 열지 못했습니다.') + (saved ? ' · ' + saved : '') + note, true);
  }
  say('저장하고 열었습니다' + note + ' — ' + (reply.file || reply.name));
}

// Pictures to data: URLs (PNG, or JPEG for photos), at most the drawn size × 2 (≤ 1600 px).
async function pictures(page) {
  const list = page.images.slice(0, MAX_IMAGES);
  const origins = [...new Set(list.filter((i) => /^https?:/i.test(i.src)).map((i) => new URL(i.src).origin + '/*'))];
  if (origins.length && !(await chrome.permissions.contains({ origins }))) {
    say('그림이 있는 사이트를 허락해 주세요: ' + origins.map((o) => o.replace(/\/\*$/, '')).join(', '));
    let ok = false;
    try { ok = await chrome.permissions.request({ origins }); } catch (e) {}
    if (!ok) { say('허락하지 않아 그림 없이 보냅니다'); return { done: 0, skipped: page.images.length }; }
  }
  const made = new Map();
  const doc = new DOMParser().parseFromString(page.html, 'text/html');
  const slots = Array.from(doc.querySelectorAll('img[data-urtzi-img]'));
  const copies = new Map();
  for (const img of slots) {
    const key = Number(img.getAttribute('data-urtzi-img'));
    copies.set(key, (copies.get(key) || 0) + 1);
  }
  // Budget the serialized page and every place a data URL will be embedded.
  let total = new TextEncoder().encode(JSON.stringify(page.html)).length;
  let done = 0, skipped = 0, next = 0;
  async function worker() {
    while (next < list.length) {
      const k = next++, item = list[k];
      say('그림 담는 중… ' + (done + skipped + 1) + ' / ' + list.length);
      try {
        const data = await toData(item);
        const bytes = data ? data.length * (copies.get(k) || 0) : 0;
        if (bytes && total + bytes <= MAX_TOTAL) { made.set(k, data); total += bytes; done++; } else skipped++;
      } catch (e) { skipped++; }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
  skipped += page.images.length - list.length;
  // put them into the page
  slots.forEach((img) => {
    const data = made.get(Number(img.getAttribute('data-urtzi-img')));
    if (data) img.setAttribute('src', data);
    img.removeAttribute('data-urtzi-img');
  });
  page.html = '<!doctype html>\n' + doc.documentElement.outerHTML;
  return { done, skipped };
}
async function toData(item) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
  let blob;
  try {
    const res = await fetch(item.src, { credentials: 'omit', signal: ctl.signal });
    if (!res.ok) return null;
    blob = await res.blob();
  } finally { clearTimeout(timer); }
  if (blob.size > MAX_IMAGE) return null;
  const type = blob.type || '', svg = /svg/i.test(type) || /\.svg(\?|$)/i.test(item.src) || /^data:image\/svg/i.test(item.src);
  const url = URL.createObjectURL(svg && !/svg/i.test(type) ? new Blob([await blob.text()], { type: 'image/svg+xml' }) : blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    let w = img.naturalWidth || item.w, h = img.naturalHeight || item.h;
    const want = Math.min(MAX_SIDE, Math.max(item.w, 1) * 2);
    if (svg || w > want) { const s = (svg ? Math.max(item.w, 1) * 2 : want) / w; w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s)); }
    if (w > MAX_SIDE || h > MAX_SIDE) { const s = MAX_SIDE / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    const photo = /jpeg|jpg|webp/i.test(type) && !svg;
    if (photo) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL(photo ? 'image/jpeg' : 'image/png', 0.88);
  } finally { URL.revokeObjectURL(url); }
}
