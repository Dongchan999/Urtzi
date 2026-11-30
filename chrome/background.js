// Urtzi 보내기: sends the page in the current tab to Urtzi, only when the person clicks.
//
// Chrome starts Urtzi.exe itself (native messaging: standard input and output, no network
// port) and only for this extension (allowed_origins in the host manifest Urtzi registers
// under Settings → 크롬 연결). The page is taken after its scripts have drawn it, without
// scripts, frames or canvases; Urtzi saves it in the document folder and opens it there.
'use strict';
const HOST = 'com.urtzi.reader';
const MAX_CHARS = 20 * 1024 * 1024;

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'urtzi-send', title: 'Urtzi로 이 페이지 보내기', contexts: ['page', 'selection', 'link', 'image'] });
});
chrome.action.onClicked.addListener((tab) => send(tab));
chrome.contextMenus.onClicked.addListener((info, tab) => { if (tab) send(tab); });

async function send(tab) {
  mark(tab.id, '…', '보내는 중');
  try {
    let page;
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: capture, args: [MAX_CHARS] });
      page = res && res.result;
    } catch (e) { throw new Error('이 페이지는 보낼 수 없습니다 (브라우저 내부 페이지나 웹 스토어 등)'); }
    if (!page) throw new Error('페이지를 읽지 못했습니다');
    if (page.error) throw new Error(page.error);
    let reply;
    try { reply = await chrome.runtime.sendNativeMessage(HOST, Object.assign({ type: 'page', open: true }, page)); }
    catch (e) {
      const m = String((e && e.message) || e);
      throw new Error(/not found|not registered|Specified native messaging host/i.test(m)
        ? 'Urtzi 설정 → 크롬 연결에서 "켜기"를 먼저 누르세요' : 'Urtzi에 연결하지 못했습니다: ' + m);
    }
    if (!reply || !reply.ok) throw new Error((reply && reply.error) || 'Urtzi가 답하지 않았습니다');
    if (reply.opened === false) {
      mark(tab.id, '!', reply.error || ('저장했지만 열지 못했습니다 · ' + reply.name));
      return;
    }
    mark(tab.id, '✓', '저장하고 열었습니다 — ' + (reply.file || reply.name));
  } catch (e) {
    mark(tab.id, '!', String((e && e.message) || e));
  }
}
function mark(tabId, text, title) {
  chrome.action.setBadgeText({ tabId, text });
  chrome.action.setBadgeBackgroundColor({ tabId, color: text === '!' ? '#9b3d2e' : '#2f6b3a' });
  chrome.action.setTitle({ tabId, title: 'Urtzi: ' + title });
}

// Runs in the page (chrome.scripting): the document as it is drawn now, as static HTML.
function capture(maxChars) {
  const doc = document.documentElement.cloneNode(true);
  // values typed into forms are not in the markup; canvases are pictures drawn by scripts
  const live = document.documentElement.querySelectorAll('input, textarea, select, canvas');
  const copy = doc.querySelectorAll('input, textarea, select, canvas');
  for (let i = 0; i < copy.length && i < live.length; i++) {
    const a = live[i], b = copy[i];
    if (b.tagName === 'CANVAS') { const s = document.createElement('span'); s.textContent = '[그림 영역]'; b.replaceWith(s); }
    else if (b.tagName === 'TEXTAREA') b.textContent = a.value;
    else if (b.tagName === 'SELECT') { Array.from(b.options).forEach((o, k) => { if (a.options[k] && a.options[k].selected) o.setAttribute('selected', ''); else o.removeAttribute('selected'); }); }
    else if (a.type !== 'password' && a.type !== 'hidden') b.setAttribute('value', a.value);
    else b.removeAttribute('value');
  }
  // what a static reader cannot use, or must not run
  doc.querySelectorAll('script, noscript, template, iframe, frame, object, embed, link[rel="preload"], link[rel="modulepreload"]').forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const at of Array.from(el.attributes)) if (/^on/i.test(at.name) || (/^(href|src|action)$/i.test(at.name) && /^\s*javascript:/i.test(at.value))) el.removeAttribute(at.name);
  });
  const html = '<!doctype html>\n' + doc.outerHTML;
  if (html.length > maxChars) return { error: '페이지가 너무 큽니다 (' + Math.round(html.length / 1048576) + 'MB, 20MB까지)' };
  const sel = String(getSelection() || '').slice(0, 20000);
  return { url: location.href, title: document.title, html, selection: sel || undefined, lang: document.documentElement.lang || undefined };
}
