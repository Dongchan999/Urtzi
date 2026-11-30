// Urtzi planner: schedule, tasks and reminders, kept in one log on this PC.
// Shared by the command line and MCP server (Node) and the Windows app (Chakra), so all
// read the log the same way. Plain ES5-level syntax on purpose (Windows' Chakra runs it).
//
//   <memory folder>/plan.jsonl   one event per line, appended, never sent anywhere
//
// Items are events (a time or a whole day) or tasks (a due date). An AI only *proposes*
// an item; it becomes real when the person confirms it (an item the person adds is
// confirmed at once). Reminders fire only for confirmed items. Times are local wall-clock
// text "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM", compared as text, never through Date, so the
// result does not depend on the time zone of the machine that computes it.
//
//   UrtziPlan.replay(logText)                 -> { items:[...], seq, problems }
//   UrtziPlan.eventLine(logText, event)       -> next log line (adds v, seq, and id for plan.add)
//   UrtziPlan.clean(fields, partial)          -> checked fields (throws Error with a message)
//   UrtziPlan.parseWhen(text, today)          -> "YYYY-MM-DD[THH:MM]" or null
//   UrtziPlan.reminderTimes(item)             -> ["YYYY-MM-DDTHH:MM", ...]
//   UrtziPlan.due(items, now, since)          -> reminders in (since, now] not yet delivered
//   UrtziPlan.upcoming(items, now, days)      -> future reminders (for Windows scheduled toasts)
//   UrtziPlan.agenda(items, now, days)        -> { today, overdue, soon, proposed, undated }
//   UrtziPlan.candidates(report, text, today) -> schedule candidates from a reader report
//   UrtziPlan.todayHtml(logText, opts)        -> start-screen section (HTML fragment)
//   UrtziPlan.pageHtml(logText, opts)         -> the schedule page (HTML document)
(function (root) {
  'use strict';
  var KINDS = ['event', 'task'];
  var STATUSES = ['proposed', 'confirmed', 'rejected', 'done', 'cancelled'];
  var LABEL = { proposed: '제안', confirmed: '확정', rejected: '보류', done: '완료', cancelled: '취소' };
  var LIMITS = { title: 200, note: 2000, place: 200, remind: 5, remindMax: 43200, evidence: 10, quote: 1000 };
  var DAY_START = '09:00';   // reminders of whole-day items and tasks without a time

  function pad(n) { n = String(n); return n.length < 2 ? '0' + n : n; }
  function fail(message) { var e = new Error(message); e.usage = true; return e; }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  // ------------------------------------------------------------ dates as text
  function valid(y, m, d) {
    y = +y; m = +m; d = +d;
    if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1)) return false;
    return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
  }
  function dayNumber(date) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date); return m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : NaN; }
  function fromDayNumber(n) { var d = new Date(n * 86400000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function addDays(date, days) { return fromDayNumber(dayNumber(date) + days); }
  function minutesOf(when) {
    var m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(when);
    return m ? dayNumber(m[1]) * 1440 + (m[2] ? +m[2] * 60 + +m[3] : 0) : NaN;
  }
  function fromMinutes(n) { var day = Math.floor(n / 1440), r = n - day * 1440; return fromDayNumber(day) + 'T' + pad(Math.floor(r / 60)) + ':' + pad(r % 60); }
  function dateOf(when) { return String(when || '').slice(0, 10); }
  function timeOf(when) { var m = /T(\d{2}:\d{2})$/.exec(String(when || '')); return m ? m[1] : null; }
  var WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
  function weekday(date) { return WEEKDAY[((dayNumber(date) + 4) % 7 + 7) % 7]; }   // 1970-01-01 was a Thursday

  // "2026-12-03", "2026-12-03 15:00", "2026-12-03T15:00", "2026. 12. 3. 오후 3시", "12월 3일 15:30",
  // "내일 오전 10시", "모레", "다음 주 월요일". today ("YYYY-MM-DD") resolves the relative ones and a
  // missing year (the next such day from today).
  function parseWhen(text, today) {
    var s = String(text == null ? '' : text).trim();
    if (!s) return null;
    var date = null, rest = s, m;
    if ((m = /^(\d{4})\s*[-.\/년]\s*(\d{1,2})\s*[-.\/월]\s*(\d{1,2})\s*(?:일|\.)?/.exec(s))) {
      if (!valid(m[1], m[2], m[3])) return null;
      date = m[1] + '-' + pad(+m[2]) + '-' + pad(+m[3]); rest = s.slice(m[0].length);
    } else if ((m = /^(\d{1,2})\s*(?:월|\/)\s*(\d{1,2})\s*일?/.exec(s)) && today) {
      var y = +today.slice(0, 4);
      if (!valid(y, m[1], m[2]) && !valid(y + 1, m[1], m[2])) return null;
      date = y + '-' + pad(+m[1]) + '-' + pad(+m[2]);
      if (!valid(y, m[1], m[2]) || date < today) date = (y + 1) + '-' + pad(+m[1]) + '-' + pad(+m[2]);
      rest = s.slice(m[0].length);
    } else if (today && (m = /^(오늘|내일|모레|글피)/.exec(s))) {
      date = addDays(today, { '오늘': 0, '내일': 1, '모레': 2, '글피': 3 }[m[1]]); rest = s.slice(m[0].length);
    } else if (today && (m = /^(이번\s*주|다음\s*주|다다음\s*주)\s*([월화수목금토일])(?:요일)?/.exec(s))) {
      var shift = /다다음/.test(m[1]) ? 14 : /다음/.test(m[1]) ? 7 : 0;
      var monday = addDays(today, -((WEEKDAY.indexOf(weekday(today)) + 6) % 7));
      date = addDays(monday, shift + (WEEKDAY.indexOf(m[2]) + 6) % 7); rest = s.slice(m[0].length);
    } else return null;
    rest = rest.replace(/^[\sT,]+/, '');
    if (!rest) return date;
    var h = null, min = 0;
    if ((m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(rest))) { h = +m[1]; min = +m[2]; }
    else if ((m = /^(오전|오후|아침|낮|저녁|밤|새벽)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분|\s*(반))?$/.exec(rest))) {
      h = +m[2]; min = m[3] ? +m[3] : m[4] ? 30 : 0;
      var part = m[1] || '';
      if ((part === '오후' || part === '저녁' || part === '밤' || (part === '낮' && h < 6)) && h < 12) h += 12;
      if ((part === '오전' || part === '새벽' || part === '아침') && h === 12) h = 0;
      if (h > 23 || min > 59) return null;
    } else return null;
    return date + 'T' + pad(h) + ':' + pad(min);
  }
  function isWhen(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:T([01]\d|2[0-3]):([0-5]\d))?$/.exec(String(s));
    return !!m && valid(m[1], m[2], m[3]);
  }

  // ------------------------------------------------------------ checking what is written
  function text(v, max, what, required) {
    if (v == null || v === '') { if (required) throw fail(what + ' is required'); return null; }
    if (typeof v !== 'string') throw fail(what + ' must be a string');
    var s = v.replace(/\r\n?/g, '\n').trim();
    if (!s) { if (required) throw fail(what + ' is empty'); return null; }
    if (s.length > max) throw fail(what + ' is longer than ' + max + ' characters');
    return s;
  }
  // fields: { kind, title, start, end, remind:[minutes before], note, place }
  function clean(f, partial) {
    f = f || {};
    var out = {};
    if (!partial || has(f, 'kind')) {
      var kind = f.kind == null ? 'event' : f.kind;
      if (KINDS.indexOf(kind) < 0) throw fail('kind must be event or task');
      out.kind = kind;
    }
    if (!partial || has(f, 'title')) out.title = text(f.title, LIMITS.title, 'title', true);
    if (!partial || has(f, 'start')) {
      if (f.start == null || f.start === '') { if (!partial && out.kind === 'event') throw fail('an event needs start ("YYYY-MM-DD" or "YYYY-MM-DDTHH:MM")'); out.start = null; }
      else if (!isWhen(f.start)) throw fail('start must be "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM" (local time): ' + f.start);
      else out.start = f.start;
    }
    if (has(f, 'end')) {
      if (f.end == null || f.end === '') out.end = null;
      else if (!isWhen(f.end)) throw fail('end must be "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM": ' + f.end);
      else out.end = f.end;
    }
    if (out.start && out.end && minutesOf(out.end) < minutesOf(out.start)) throw fail('end is before start');
    // remind: null = the default (see reminderTimes); [] = no reminder.
    if (has(f, 'remind') && f.remind == null) out.remind = null;
    else if (has(f, 'remind')) {
      var r = f.remind;
      if (!Array.isArray(r)) r = [r];
      if (r.length > LIMITS.remind) throw fail('at most ' + LIMITS.remind + ' reminders');
      out.remind = r.map(function (x) {
        var n = Number(x);
        if (!(n >= 0 && n <= LIMITS.remindMax && Math.floor(n) === n)) throw fail('remind holds minutes before the start, 0..' + LIMITS.remindMax);
        return n;
      }).sort(function (a, b) { return b - a; }).filter(function (n, i, all) { return i === 0 || all[i - 1] !== n; });
    }
    if (has(f, 'note')) out.note = text(f.note, LIMITS.note, 'note', false);
    if (has(f, 'place')) out.place = text(f.place, LIMITS.place, 'place', false);
    return out;
  }

  // ------------------------------------------------------------ the log
  function lines(t) { return String(t || '').split('\n'); }
  function replay(logText) {
    var items = [], byId = {}, problems = [], seq = 0;
    lines(logText).forEach(function (line, i) {
      if (!line.trim()) return;
      var e;
      try { e = JSON.parse(line); } catch (_) { problems.push({ line: i + 1, problem: 'not JSON' }); return; }
      if (!e || typeof e !== 'object') { problems.push({ line: i + 1, problem: 'not an event' }); return; }
      if (typeof e.seq === 'number' && e.seq > seq) seq = e.seq;
      var it = has(byId, e.id) ? byId[e.id] : null;
      if (e.type === 'plan.add') {
        if (it) { problems.push({ line: i + 1, problem: 'duplicate item ' + e.id }); return; }
        var f = e.item || {};
        it = { id: String(e.id), kind: f.kind === 'task' ? 'task' : 'event', title: String(f.title || ''), start: f.start || null, end: f.end || null,
          remind: Array.isArray(f.remind) ? f.remind : null, note: f.note || null, place: f.place || null,
          by: e.by === 'human' ? 'human' : 'ai', agent: e.agent || null, status: e.by === 'human' ? 'confirmed' : 'proposed',
          evidence: Array.isArray(e.evidence) ? e.evidence : [], created: e.at || null, decided: e.by === 'human' ? e.at || null : null,
          reason: null, edited: null, notified: {}, grade: e.grade || null };
        byId[it.id] = it; items.push(it);
      } else if (/^plan\.(confirm|reject|done|undone|cancel|edit|notified)$/.test(e.type || '')) {
        if (!it) { problems.push({ line: i + 1, problem: 'unknown item ' + e.id }); return; }
        if (e.type === 'plan.edit') {
          var c = e.fields || {};
          for (var k in c) if (has(c, k) && /^(kind|title|start|end|remind|note|place)$/.test(k)) it[k] = c[k];
          it.edited = e.at || null;
        } else if (e.type === 'plan.notified') {
          it.notified[String(e.when)] = e.channel || 'app';
        } else {
          it.status = { 'plan.confirm': 'confirmed', 'plan.reject': 'rejected', 'plan.done': 'done', 'plan.undone': 'confirmed', 'plan.cancel': 'cancelled' }[e.type];
          it.decided = e.at || null;
          if (e.reason) it.reason = String(e.reason);
        }
      } else problems.push({ line: i + 1, problem: 'unknown event ' + e.type });
    });
    return { items: items, seq: seq, problems: problems };
  }
  function eventLine(logText, event) {
    var seq = replay(logText).seq + 1, e = { v: 1, seq: seq };
    for (var k in event) if (has(event, k) && event[k] !== undefined) e[k] = event[k];
    if (e.type === 'plan.add') e.id = 'p' + seq;
    return JSON.stringify(e);
  }
  function find(items, id) { for (var i = 0; i < items.length; i++) if (items[i].id === String(id)) return items[i]; return null; }

  // ------------------------------------------------------------ reminders
  // Default: 10 minutes before a timed event; 09:00 on the day for whole-day events and tasks.
  function reminderTimes(it) {
    if (!it.start) return [];
    var base = timeOf(it.start) ? it.start : dateOf(it.start) + 'T' + DAY_START;
    var before = it.remind != null ? it.remind : timeOf(it.start) && it.kind === 'event' ? [10] : [0];
    var at = minutesOf(base);
    return before.map(function (m) { return fromMinutes(at - m); });
  }
  function live(it) { return it.status === 'confirmed'; }
  function due(items, now, since) {
    var out = [], n = minutesOf(now), s = since ? minutesOf(since) : -Infinity;
    items.forEach(function (it) {
      if (!live(it)) return;
      reminderTimes(it).forEach(function (when) {
        var w = minutesOf(when);
        if (w <= n && w > s && !has(it.notified, when)) out.push({ id: it.id, when: when, title: it.title, start: it.start, kind: it.kind, place: it.place, text: describe(it) });
      });
    });
    return out.sort(function (a, b) { return a.when < b.when ? -1 : a.when > b.when ? 1 : 0; });
  }
  function upcoming(items, now, days) {
    var out = [], n = minutesOf(now), until = n + (days == null ? 30 : days) * 1440;
    items.forEach(function (it) {
      if (!live(it)) return;
      reminderTimes(it).forEach(function (when) {
        var w = minutesOf(when);
        if (w > n && w <= until) out.push({ id: it.id, when: when, title: it.title, start: it.start, kind: it.kind, place: it.place, text: describe(it) });
      });
    });
    return out.sort(function (a, b) { return a.when < b.when ? -1 : a.when > b.when ? 1 : 0; });
  }
  // "12월 3일(목) 15:00 · 회의실 2" — the line a reminder shows.
  function whenText(start, today) {
    if (!start) return '날짜 없음';
    var d = dateOf(start), t = timeOf(start), diff = today ? dayNumber(d) - dayNumber(today) : NaN;
    var day = diff === 0 ? '오늘' : diff === 1 ? '내일' : diff === 2 ? '모레' : (+d.slice(5, 7)) + '월 ' + (+d.slice(8, 10)) + '일(' + weekday(d) + ')';
    if (today && d.slice(0, 4) !== today.slice(0, 4) && !(diff >= 0 && diff <= 2)) day = d.slice(0, 4) + '년 ' + day;
    return day + (t ? ' ' + t : '');
  }
  function describe(it, today) { return whenText(it.start, today) + (it.end && timeOf(it.end) ? '–' + timeOf(it.end) : '') + (it.place ? ' · ' + it.place : ''); }

  // ------------------------------------------------------------ agenda
  function byStart(a, b) { var x = a.start || '9999', y = b.start || '9999'; return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : 1; }
  function agenda(items, now, days) {
    var today = dateOf(now), last = addDays(today, days == null ? 7 : days);
    var r = { today: [], overdue: [], soon: [], proposed: [], undated: [] };
    items.forEach(function (it) {
      if (it.status === 'proposed') { r.proposed.push(it); return; }
      if (it.status !== 'confirmed') return;
      if (!it.start) { r.undated.push(it); return; }
      var d = dateOf(it.start), endDay = it.end ? dateOf(it.end) : d;
      if (d <= today && endDay >= today) r.today.push(it);
      else if (d < today) { if (it.kind === 'task') r.overdue.push(it); }
      else if (d <= last) r.soon.push(it);
    });
    for (var k in r) r[k].sort(byStart);
    return r;
  }

  // Items matching q = { query (every word in title, note or place), from, to (dates or words
  // like "다음 주 월요일"), status:[...] (default proposed and confirmed), limit (default 50) }.
  function select(items, q, now) {
    q = q || {};
    var today = dateOf(now), words = String(q.query || '').toLowerCase().split(/\s+/).filter(Boolean);
    var statuses = q.status && q.status.length ? [].concat(q.status) : ['proposed', 'confirmed'];
    statuses.forEach(function (s) { if (STATUSES.indexOf(s) < 0) throw fail('status must be one of ' + STATUSES.join(', ')); });
    function day(v, what) { if (!v) return null; var p = parseWhen(v, today); if (!p) throw fail(what + ': could not read ' + v); return dateOf(p); }
    var from = day(q.from, 'from'), to = day(q.to, 'to');
    var limit = q.limit == null ? 50 : Math.max(0, Math.min(500, q.limit | 0));
    var hits = items.filter(function (it) {
      if (statuses.indexOf(it.status) < 0) return false;
      var d = dateOf(it.start);
      if (from && (!d || d < from)) return false;
      if (to && (!d || d > to)) return false;
      var hay = (it.title + '\n' + (it.note || '') + '\n' + (it.place || '')).toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    }).sort(byStart);
    return { matched: hits.length, items: hits.slice(0, limit) };
  }

  // ------------------------------------------------------------ candidates from a document
  // Dates the reader worker found (UrtziReader.read(...).dates) that name one day, joined
  // with a time in the same sentence, each with its sentence as the suggested title.
  function sentenceAround(t, start, end) {
    var a = start, b = end;
    while (a > 0 && !/[.!?。\n]/.test(t.charAt(a - 1))) a--;
    while (b < t.length && !/[.!?。\n]/.test(t.charAt(b))) b++;
    if (b < t.length && t.charAt(b) !== '\n') b++;
    while (a < b && /\s/.test(t.charAt(a))) a++;
    while (b > a && /\s/.test(t.charAt(b - 1))) b--;
    return { start: a, end: b };
  }
  function candidates(report, t, today) {
    var out = [], seen = {};
    var dates = (report && report.dates) || [];
    function dayOf(d) {
      if (d.iso) return /^\d{4}-\d{2}-\d{2}$/.test(d.iso) ? d.iso : null;
      var parsed = parseWhen(d.text, today);
      return parsed ? dateOf(parsed) : null;
    }
    dates = dates.slice().sort(function (a,b) { return a.start-b.start; });
    var days = dates.map(dayOf);
    dates.forEach(function (d, i) {
      var day = days[i];
      if (!day) return;
      var s = sentenceAround(t, d.start, d.end), start = day;
      // a time in the same sentence: "오후 3시", "15:00"
      var fromTime = s.start, untilTime = s.end;
      for (var k=0; k<dates.length; k++) {
        if (!days[k] || k===i || dates[k].start<s.start || dates[k].start>=s.end) continue;
        if (k<i) fromTime=d.end;
        else { untilTime=dates[k].start; break; }
      }
      dates.forEach(function (x) {
        if (x === d || x.start < fromTime || x.end > untilTime || timeOf(start)) return;
        var p = parseWhen(day + ' ' + x.text.replace(/\s+/g, ' ').trim());
        if (p && timeOf(p)) start = p;
      });
      var key = start + '/' + s.start + '/' + s.end;
      if (seen[key]) return;
      seen[key] = true;
      // Keep the detected date inside a long sentence's saved evidence.
      if (d.end > s.start + 1000) s.start = Math.max(s.start, d.end - 1000);
      var quote = t.slice(s.start, Math.min(s.end, s.start + 1000)), title = quote.replace(/\s+/g, ' ');
      if (title.length > 80) title = title.slice(0, 79) + '…';
      out.push({ start: start, title: title, quote: quote, from: { start: s.start, end: s.start + quote.length }, date: { start: d.start, end: d.end, text: d.text },
        past: today ? day < today : false });
    });
    return out.sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : 0; });
  }

  // ------------------------------------------------------------ pages
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function link(action, params) {
    var q = Object.keys(params || {}).map(function (k) { return k + '=' + encodeURIComponent(String(params[k])); }).join('&');
    return 'urtzi:' + action + (q ? '?' + q : '');
  }
  function a(action, params, label) { return '<a href="' + esc(link(action, params)) + '">' + esc(label) + '</a>'; }
  var KIND_LABEL = { event: '일정', task: '할 일' };

  function row(it, today, actions) {
    var acts = [];
    if (actions) {
      if (it.status === 'proposed') { acts.push(a('plan-do', { id: it.id, act: 'confirm' }, '확정')); acts.push(a('plan-do', { id: it.id, act: 'reject' }, '보류')); }
      else if (it.status === 'confirmed') {
        if (it.kind === 'task') acts.push(a('plan-do', { id: it.id, act: 'done' }, '완료'));
        acts.push(a('plan-do', { id: it.id, act: 'edit' }, '고치기'));
        acts.push(a('plan-do', { id: it.id, act: 'cancel' }, '취소'));
      } else if (it.status === 'done') acts.push(a('plan-do', { id: it.id, act: 'undone' }, '되돌리기'));
      else if (it.status === 'rejected' || it.status === 'cancelled') acts.push(a('plan-do', { id: it.id, act: 'confirm' }, '다시 확정'));
    }
    var ev = (it.evidence || []).slice(0, 3).map(function (e, i) {
      if (!e || !(e.file || e.name)) return null;
      return a('plan-evidence', { id: it.id, i: i }, '근거: ' + (e.name || String(e.file).split(/[\\\/]/).pop()));
    }).filter(Boolean);
    return '<div class="item ' + it.kind + ' ' + it.status + '">' +
      '<p class="when">' + esc(KIND_LABEL[it.kind]) + '　' + esc(describe(it, today)) + (it.status !== 'confirmed' ? '　<span class="st">' + esc(LABEL[it.status]) + '</span>' : '') +
      (it.by === 'ai' ? '　<span class="ai">AI 제안' + (it.agent ? ' · ' + esc(it.agent) : '') + '</span>' : '') + '</p>' +
      '<p class="title">' + esc(it.title) + '</p>' +
      (it.note ? '<p class="note">' + esc(it.note) + '</p>' : '') +
      (ev.length ? '<p class="ev">' + ev.join('　') + '</p>' : '') +
      (acts.length ? '<p class="acts">' + acts.join('　·　') + '</p>' : '') + '</div>';
  }
  var STYLE = [
    '.item{padding:9px 13px;margin:0 0 8px;border-width:1px;border-color:#d9dfdb;border-radius:7px;background:#ffffff}',
    '.item.task{background:#fbfaf3}', '.item.proposed{background:#fdf7e8;border-color:#e6d6a8}',
    '.item.done,.item.cancelled,.item.rejected{color:#7d817f;background:#f4f3f1}',
    '.when{font-size:12px;color:#3f6c63}', '.title{font-weight:700;line-height:1.5}', '.note{font-size:13px;color:#4d5f5b}',
    '.st{color:#8a6a1f;font-weight:700}', '.ai{color:#8a6a1f}', '.ev{font-size:12px}', '.acts{font-size:13px;margin-top:3px}',
    '.none{color:#5c6a66;font-size:14px}'].join('');

  // The "오늘" section of the start screen: today, overdue tasks, the next 7 days, and proposals.
  function todayHtml(logText, opts) {
    opts = opts || {};
    var now = opts.now || '', today = dateOf(now), r = agenda(replay(logText).items, now, 7);
    var out = ['<h2>오늘 · ' + esc(today ? (+today.slice(5, 7)) + '월 ' + (+today.slice(8, 10)) + '일 ' + weekday(today) + '요일' : '') + '</h2>'];
    var shown = r.overdue.concat(r.today), soon = r.soon.slice(0, 5);
    if (!shown.length && !soon.length && !r.proposed.length) out.push('<p class="none">오늘 일정과 할 일이 없습니다.　' + a('plan', {}, '일정 · 할 일 열기') + '</p>');
    else {
      shown.forEach(function (it) { out.push(row(it, today, true)); });
      if (!shown.length) out.push('<p class="none">오늘 일정은 없습니다.</p>');
      if (soon.length) { out.push('<p class="soon">다가오는 일정</p>'); soon.forEach(function (it) { out.push(row(it, today, false)); }); }
      if (r.proposed.length) out.push('<p class="none">AI가 제안한 일정 ' + r.proposed.length + '개가 확정을 기다립니다.　' + a('plan', {}, '확인하기') + '</p>');
      else out.push('<p class="none">' + a('plan', {}, '일정 · 할 일 전체') + '</p>');
    }
    return { html: out.join(''), style: STYLE + '.soon{font-size:13px;font-weight:700;color:#4d5f5b;margin:10px 0 6px}' };
  }

  function pageHtml(logText, opts) {
    opts = opts || {};
    var now = opts.now || '', today = dateOf(now), r = replay(logText), items = r.items, ag = agenda(items, now, 30);
    var out = [];
    out.push('<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>일정 · 할 일</title><style>',
      'body{margin:0 auto;max-width:860px;padding:30px 32px 40px;background:#fbfaf6;color:#1f2b2a;font-family:Malgun Gothic;font-size:15px;line-height:1.6}',
      'h1{font-size:26px;font-weight:700;margin:0 0 4px;color:#204b4a}', 'h2{font-size:17px;font-weight:700;margin:24px 0 10px;color:#204b4a}',
      'p{margin:0}', '.lead{color:#4d5f5b;margin:0 0 6px}', '.bar{font-size:14px;margin:8px 0 4px}', '.warn{color:#9b3d2e;font-size:13px}',
      STYLE, '</style></head><body>');
    out.push('<h1>일정 · 할 일</h1>');
    out.push('<p class="lead">이 PC에만 저장됩니다. AI는 제안만 하고, 확정한 항목만 알림이 옵니다.' + (opts.notify ? '　' + esc(opts.notify) : '') + '</p>');
    out.push('<p class="bar">' + a('plan-new', { kind: 'event' }, '+ 일정') + '　·　' + a('plan-new', { kind: 'task' }, '+ 할 일') + '</p>');
    // Dates the reader worker found in the document the person came from (no AI).
    var cands = Array.isArray(opts.candidates) ? opts.candidates : [];
    if (opts.document) {
      out.push('<h2>' + esc(opts.document) + '에서 찾은 날짜</h2>');
      if (!cands.length) out.push('<p class="none">이 문서에서 날짜를 찾지 못했습니다.</p>');
      cands.slice(0, 30).forEach(function (c, i) {
        out.push('<div class="item cand' + (c.past ? ' done' : '') + '"><p class="when">' + esc(whenText(c.start, today)) + (c.past ? '　<span class="st">지난 날짜</span>' : '') + '</p>' +
          '<p class="title">' + esc(c.title) + '</p><p class="acts">' + a('plan-pick', { i: i, kind: 'event' }, '일정으로 추가') + '　·　' + a('plan-pick', { i: i, kind: 'task' }, '할 일로 추가') + '</p></div>');
      });
    }
    if (r.problems.length) out.push('<p class="warn">기록의 ' + r.problems.length + '줄을 읽지 못했습니다(나머지는 그대로 보입니다).</p>');
    function section(title, list, empty) {
      out.push('<h2>' + esc(title) + '</h2>');
      if (!list.length) { if (empty) out.push('<p class="none">' + esc(empty) + '</p>'); return; }
      list.forEach(function (it) { out.push(row(it, today, true)); });
    }
    if (ag.proposed.length) section('확정을 기다리는 제안', ag.proposed);
    if (ag.overdue.length) section('기한 지난 할 일', ag.overdue);
    section('오늘', ag.today, '오늘 일정과 할 일이 없습니다.');
    section('앞으로 30일', ag.soon, '없습니다.');
    if (ag.undated.length) section('날짜 없는 할 일', ag.undated);
    var later = items.filter(function (it) { return it.status === 'confirmed' && it.start && dateOf(it.start) > addDays(today, 30); }).sort(byStart);
    if (later.length) section('그 뒤', later);
    var closed = items.filter(function (it) { return it.status === 'done' || it.status === 'cancelled' || it.status === 'rejected'; })
      .sort(function (x, y) { return (y.decided || '') < (x.decided || '') ? -1 : 1; }).slice(0, 20);
    if (closed.length) section('최근에 끝낸 것', closed);
    out.push('</body></html>');
    return out.join('');
  }

  var api = { KINDS: KINDS, STATUSES: STATUSES, LABEL: LABEL, LIMITS: LIMITS, replay: replay, eventLine: eventLine, find: find, clean: clean,
    parseWhen: parseWhen, isWhen: isWhen, reminderTimes: reminderTimes, due: due, upcoming: upcoming, agenda: agenda,
    candidates: candidates, select: select, describe: describe, whenText: whenText, todayHtml: todayHtml, pageHtml: pageHtml,
    addDays: addDays, weekday: weekday, link: link };
  if (root) root.UrtziPlan = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
