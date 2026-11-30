// Urtzi 보내기: the right-click menu (the toolbar button opens popup.html, which can also
// take the pictures along). Sends the page in the current tab to Urtzi, only when the person clicks.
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
chrome.contextMenus.onClicked.addListener((info, tab) => { if (tab) send(tab); });

async function send(tab) {
  mark(tab.id, '…', '보내는 중');
  try {
    let page;
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['capture.js'] });
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: (max) => urtziCapture(max, false), args: [MAX_CHARS] });
      page = res && res.result;
      if (page) delete page.images;   // the menu sends without pictures (the popup can take them)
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
