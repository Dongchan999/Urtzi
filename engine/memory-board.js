// Urtzi local memory: reading the log and drawing the research board.
// Shared by the command line (cli/memory.js, Node) and the Windows app (Chakra),
// so both read a log the same way and draw the same board.
//
//   UrtziMemory.replay(logText)            -> { notes:[...], seq, problems }
//   UrtziMemory.note(logText, id)          -> one note or null
//   UrtziMemory.boardHtml(logText, opts)   -> HTML document (opts: status, href, app, summary)
//   UrtziMemory.eventLine(logText, event)  -> next log line (adds v, seq, and id for proposals)
//   UrtziMemory.without(logText, id)       -> log text with every event of that note removed
(function (root) {
  'use strict';
  var STATUSES = ['proposed', 'accepted', 'rejected'];
  var LABEL = { proposed: '제안', accepted: '확정', rejected: '보류' };

  function lines(text) { return String(text || '').split('\n'); }

  // Lines that do not parse are reported, not fatal, so a half-written last line
  // never hides the rest of the memory.
  function replay(text) {
    var notes = [], byId = {}, problems = [], seq = 0;
    lines(text).forEach(function (line, i) {
      if (!line.trim()) return;
      var e;
      try { e = JSON.parse(line); } catch (_) { problems.push({ line: i + 1, problem: 'not JSON' }); return; }
      if (!e || typeof e !== 'object') { problems.push({ line: i + 1, problem: 'not an event' }); return; }
      if (typeof e.seq === 'number' && e.seq > seq) seq = e.seq;
      var n = Object.prototype.hasOwnProperty.call(byId, e.id) ? byId[e.id] : null;
      if (e.type === 'note.propose') {
        if (n) { problems.push({ line: i + 1, problem: 'duplicate note ' + e.id }); return; }
        n = { id: String(e.id), text: String(e.text || ''), topic: String(e.topic || '기타'), by: e.by === 'human' ? 'human' : 'ai',
          agent: e.agent || null, status: 'proposed', evidence: Array.isArray(e.evidence) ? e.evidence : [],
          created: e.at || null, decided: null, reason: null, edited: null,
          grade: e.grade || null, session: e.session && typeof e.session === 'object' ? e.session : null };
        byId[n.id] = n; notes.push(n);
      } else if (e.type === 'note.accept' || e.type === 'note.reject' || e.type === 'note.edit') {
        if (!n) { problems.push({ line: i + 1, problem: 'unknown note ' + e.id }); return; }
        if (e.type === 'note.edit') {
          if (e.text != null) n.text = String(e.text);
          if (e.topic != null) n.topic = String(e.topic);
          n.edited = e.at || null;
        } else {
          n.status = e.type === 'note.accept' ? 'accepted' : 'rejected';
          n.decided = e.at || null; n.reason = e.reason || null;
        }
      } else if (e.type === 'evidence.move') {
        // memory follow: evidence whose quoted text moved in its file gets its new place.
        if (!n) { problems.push({ line: i + 1, problem: 'unknown note ' + e.id }); return; }
        var k = e.index, old = n.evidence[k];
        if (typeof k !== 'number' || !old) { problems.push({ line: i + 1, problem: 'unknown evidence ' + e.id + '[' + k + ']' }); return; }
        var moved = {};
        for (var key in old) if (Object.prototype.hasOwnProperty.call(old, key)) moved[key] = old[key];
        ['address', 'start', 'end', 'before', 'after'].forEach(function (f) { if (e[f] != null) moved[f] = e[f]; });
        moved.moved = e.at || null;
        n.evidence = n.evidence.slice(); n.evidence[k] = moved;
      } else problems.push({ line: i + 1, problem: 'unknown event ' + e.type });
    });
    return { notes: notes, seq: seq, problems: problems };
  }

  function note(text, id) {
    var all = replay(text).notes;
    for (var i = 0; i < all.length; i++) if (all[i].id === String(id)) return all[i];
    return null;
  }

  function eventLine(text, event) {
    var seq = replay(text).seq + 1, e = { v: 1, seq: seq };
    for (var k in event) if (Object.prototype.hasOwnProperty.call(event, k) && event[k] !== undefined) e[k] = event[k];
    if (e.type === 'note.propose') e.id = 'n' + seq;
    return JSON.stringify(e);
  }

  function without(text, id) {
    var keep = lines(text).filter(function (line) {
      if (!line.trim()) return false;
      try { return JSON.parse(line).id !== String(id); } catch (_) { return true; }
    });
    return keep.length ? keep.join('\n') + '\n' : '';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function link(action, params) {
    var q = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(String(params[k])); }).join('&');
    return 'urtzi:' + action + '?' + q;
  }

  // A normal Urtzi document: notes of one topic share a kin and settle together in
  // a field layout. In the app (opts.app) cards carry urtzi: links for the person's
  // decisions and for jumping to evidence; the app honours them only on this board.
  function boardHtml(text, opts) {
    opts = opts || {};
    var state = replay(text);
    var statuses = opts.status && opts.status.length ? opts.status : ['accepted', 'proposed'];
    var hidden = 0;
    var shown = state.notes.filter(function (n) {
      if (statuses.indexOf(n.status) < 0) return false;
      if (opts.hideSensitive && (n.grade === 'sensitive' || n.grade === 'blocked')) { hidden++; return false; }
      return true;
    });
    var topics = [];
    shown.forEach(function (n) { if (topics.indexOf(n.topic) < 0) topics.push(n.topic); });
    var count = { proposed: 0, accepted: 0, rejected: 0 };
    state.notes.forEach(function (n) { count[n.status]++; });

    function evidence(n) {
      return n.evidence.map(function (e, i) {
        var quote = String(e.quote || '');
        if (quote.length > 120) quote = quote.slice(0, 119) + '…';
        var href = opts.app ? link('evidence', { id: n.id, i: i }) : opts.href ? opts.href(e, n, i) : null;
        var name = esc(e.name || '근거');
        return '<p class="ev">“' + esc(quote) + '” ' + (href ? '<a href="' + esc(href) + '">' + name + '</a>' : name) + '</p>';
      }).join('');
    }
    function actions(n) {
      if (!opts.app) return '';
      var a = [];
      if (n.status !== 'accepted') a.push('<a href="' + esc(link('memory', { do: 'accept', id: n.id })) + '">확정</a>');
      if (n.status !== 'rejected') a.push('<a href="' + esc(link('memory', { do: 'reject', id: n.id })) + '">보류</a>');
      a.push('<a href="' + esc(link('memory', { do: 'forget', id: n.id })) + '">잊기</a>');
      return '<p class="act">' + a.join(' · ') + '</p>';
    }
    function card(n) {
      var meta = [esc(n.topic), LABEL[n.status], esc(n.id)];
      if (n.by === 'ai') meta.push(n.agent ? 'AI · ' + esc(n.agent) : 'AI');
      // Operating-rule marks: a sensitive source, and what the proposing session had read.
      var marks = [];
      if (n.grade === 'sensitive' || n.grade === 'blocked') marks.push('민감 자료 인용');
      var taint = n.session && Array.isArray(n.session.taint) ? n.session.taint : [];
      if (taint.indexOf('external') >= 0) marks.push('외부 글을 읽은 세션');
      if (taint.indexOf('sensitive') >= 0 && marks.indexOf('민감 자료 인용') < 0) marks.push('민감 자료를 읽은 세션');
      var mark = marks.length ? '<p class="mark">' + marks.join(' · ') + '</p>' : '';
      return '<div class="note ' + n.status + '" style="kin:t' + (topics.indexOf(n.topic) + 1) + '">' +
        '<p class="meta">' + meta.join(' · ') + '</p>' + mark + '<p class="text">' + esc(n.text) + '</p>' + evidence(n) + actions(n) + '</div>';
    }
    var sum = '확정 ' + count.accepted + ' · 제안 ' + count.proposed + ' · 보류 ' + count.rejected + ' · 주제 ' + topics.length;
    if (hidden) sum += ' · 민감 자료 메모 ' + hidden + '개는 뺐습니다';
    if (opts.summary) sum += ' · ' + opts.summary;
    var help = opts.app ? '<p class="help">노란 카드는 AI가 제안한 뒤 아직 확인하지 않은 메모입니다. 확정·보류·잊기를 누르면 확인 창이 뜹니다. 근거의 파일 이름을 누르면 문서의 그 자리로 갑니다.</p>\n' : '';
    var empty = shown.length ? '' : '<p class="help">아직 보여 줄 메모가 없습니다. AI가 메모를 제안하거나 명령줄에서 메모를 더하면 여기에 나타납니다.</p>\n';
    var problems = state.problems.length ? '<p class="help">기록 파일에서 읽지 못한 줄 ' + state.problems.length + '개가 있습니다(줄 ' +
      state.problems.slice(0, 5).map(function (p) { return p.line; }).join(', ') + ').</p>\n' : '';
    return '<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><title>연구 보드</title>\n<style>\n' +
      'body { margin:0; padding:28px; background:#f6f4ee; color:#22302c; font-family:Malgun Gothic; font-size:15px; line-height:1.6 }\n' +
      'h1 { font-family:Batang; font-size:30px; margin:0 0 6px; color:#173f3b }\n' +
      '.sum { color:#5a6661; font-size:13px; margin:0 0 6px }\n.help { color:#5a6661; font-size:13px; margin:0 0 14px }\n' +
      '.board { layout:field; gap:12px; margin-top:12px }\n' +
      '.note { want:250px; padding:12px; border:1px solid #b8c7c0; border-radius:6px; background:#fffdf8 }\n' +
      '.note.proposed { border-color:#c9a86a; background:#fffaf0 }\n.note.rejected { background:#efefec; color:#59625e }\n' +
      '.note p { margin:0 }\n.meta { font-size:12px; color:#62706a; margin-bottom:4px }\n' +
      '.mark { font-size:12px; color:#8a3b2a; margin-bottom:4px }\n.text { margin-bottom:6px }\n.ev { font-size:13px; color:#3d5a52; margin-top:4px }\n.act { font-size:13px; margin-top:8px }\n' +
      '</style></head><body>\n<h1>연구 보드</h1>\n<p class="sum">' + esc(sum) + '</p>\n' + help + problems + empty +
      '<section class="board">\n' + shown.map(card).join('\n') + '\n</section>\n</body></html>\n';
  }

  // Every word must appear in the note, its topic or a quote. Accepted and proposed by
  // default, newest first, so an assistant sees the person's confirmed notes.
  function search(text, query, limit) {
    var words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    var hits = replay(text).notes.filter(function (n) {
      if (n.status === 'rejected') return false;
      var hay = (n.text + '\n' + n.topic + '\n' + n.evidence.map(function (e) { return (e.quote || '') + ' ' + (e.name || ''); }).join('\n')).toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    }).reverse();
    return hits.slice(0, limit > 0 ? limit : 20).map(function (n) {
      return { id: n.id, status: n.status, topic: n.topic, text: n.text, grade: n.grade,
        evidence: n.evidence.map(function (e) { return { name: e.name, quote: e.quote }; }) };
    });
  }

  var api = { STATUSES: STATUSES, replay: replay, note: note, eventLine: eventLine, without: without, boardHtml: boardHtml, search: search };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziMemory = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
