// Urtzi start screen. The host passes plain data; this module returns the HTML that
// the engine lays out like any other document. Links use the urtzi: scheme and are
// handled by the host (open a file, open the file dialog, forget a recent entry).
//
//   UrtziStart.html({ version, now, recent:[{path, name, kind, opened, progress, page, pages, missing}], plan?, sideList? })
//   sideList: the window shows the recent list in its left pane; the page then shows only the
//   documents left part-way (이어 읽기) instead of every recent file, so it stays one screen long.
//   plan: the schedule log text (plan.jsonl); when given, a "오늘" section (engine/planner.js) comes first.
//
// Everything that comes from the host is escaped. Output depends only on the input.
(function (root) {
  'use strict';
  const KINDS = {
    pdf: { label: 'PDF', color: '#9b3d2e', tint: '#fbefec' },
    docx: { label: 'Word', color: '#2f5b9a', tint: '#edf2fa' },
    txt: { label: '텍스트', color: '#5d646b', tint: '#f1f2f2' },
    html: { label: 'HTML', color: '#266b61', tint: '#eaf3f0' },
    htm: { label: 'HTML', color: '#266b61', tint: '#eaf3f0' },
    svg: { label: 'SVG', color: '#795689', tint: '#f3eef6' },
    jsonl: { label: '연구 보드', color: '#8a6a1f', tint: '#fbf5e6' },
    xlsx: { label: 'Excel', color: '#2f6b3a', tint: '#ecf4ee' },
    hwpx: { label: '한글', color: '#2b5c8a', tint: '#eaf1f8' },
  };
  const EXAMPLES = [
    { file: 'first-light.html', title: '첫 빛을 읽는 창', note: '기본 기사. 균형 줄바꿈과 평형 카드' },
    { file: 'chart-table.html', title: '표와 차트', note: '같은 표로 네 가지 차트, 좁으면 카드' },
    { file: 'margin-notes.html', title: '여백 메모', note: '그림과 각주가 참조 문단 옆으로' },
    { file: 'vector-study.html', title: '벡터 그림', note: 'SVG 곡선과 내장 PNG' },
    { file: 'reading-layout.docx', title: 'Word 목차와 용지', note: '목차, 제목 단계, 쪽 나눔' },
    { file: 'table-chart-image.docx', title: 'Word 표·그림·차트', note: '병합 표와 누적 차트' },
    { file: 'research-memory.jsonl', title: '연구 보드', note: 'AI가 제안한 메모를 확정·보류하고 근거로 이동' },
    { file: 'budget.xlsx', title: 'Excel 가계부', note: '셀 서식, 날짜, 병합, 수식 값' },
    { file: 'meeting.hwpx', title: '한글 회의 보고서', note: '개요 제목, 병합된 표, 각주 · 읽지 못한 부분 표시' },
  ];
  const MAX_RECENT = 24;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  function link(action, params) {
    const q = Object.keys(params || {}).map((k) => k + '=' + encodeURIComponent(String(params[k]))).join('&');
    return 'urtzi:' + action + (q ? '?' + q : '');
  }
  // Last two folders of a Windows or POSIX path: "…\Desktop\보고서".
  function shortFolder(path) {
    const parts = String(path || '').split(/[\\/]+/).filter(Boolean);
    parts.pop();
    if (parts.length <= 2) return parts.join('\\');
    return '…\\' + parts.slice(-2).join('\\');
  }
  function kindOf(item) {
    const k = String(item.kind || '').toLowerCase();
    if (KINDS[k]) return k;
    const m = /\.([a-z0-9]+)$/i.exec(String(item.name || item.path || ''));
    return m && KINDS[m[1].toLowerCase()] ? m[1].toLowerCase() : 'txt';
  }
  // ISO local times "YYYY-MM-DDTHH:MM" are compared as text, never through Date,
  // so the page does not depend on the time zone of the machine that renders it.
  function when(opened, now) {
    const o = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(opened || ''));
    if (!o) return '';
    const n = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(now || '')) || [];
    const time = o[4] + ':' + o[5];
    if (n[0] && o[1] === n[1] && o[2] === n[2] && o[3] === n[3]) return '오늘 ' + time;
    if (n[0]) {
      const day = (y, m, d) => Math.floor(Date.UTC(+y, +m - 1, +d) / 86400000);
      if (day(n[1], n[2], n[3]) - day(o[1], o[2], o[3]) === 1) return '어제 ' + time;
      if (o[1] === n[1]) return (+o[2]) + '월 ' + (+o[3]) + '일';
    }
    return o[1] + '. ' + (+o[2]) + '. ' + (+o[3]) + '.';
  }
  function progressOf(item) {
    if (item.pages > 0 && item.page >= 0) return (item.page + 1) + ' / ' + item.pages + '쪽';
    if (typeof item.progress === 'number' && item.progress > 0.005) {
      const p = Math.min(100, Math.round(item.progress * 100));
      return p >= 100 ? '끝까지 읽음' : p + '% 읽음';
    }
    return '';
  }

  // Read part of the way: neither just opened nor finished.
  function partWay(item) {
    if (item.pages > 0 && item.page >= 0) return item.page > 0 && item.page < item.pages - 1;
    return typeof item.progress === 'number' && item.progress > 0.02 && item.progress < 0.97;
  }
  function recentCard(item, now) {
    const kind = kindOf(item), k = KINDS[kind];
    const meta = [when(item.opened, now), progressOf(item)].filter(Boolean).join('　·　');
    if (item.missing) {
      return '<a class="card gone" href="' + esc(link('forget', { path: item.path })) + '" style="kin:missing">' +
        '<p class="badge">' + esc(k.label) + '</p><p class="name">' + esc(item.name) + '</p>' +
        '<p class="where">' + esc(shortFolder(item.path)) + '</p>' +
        '<p class="meta">파일을 찾을 수 없습니다 · 눌러서 목록에서 빼기</p></a>';
    }
    return '<a class="card" href="' + esc(link('open', { path: item.path })) + '" style="kin:' + kind +
      ';background:' + k.tint + '">' +
      '<p class="badge" style="color:' + k.color + '">' + esc(k.label) + '</p>' +
      '<p class="name">' + esc(item.name) + '</p>' +
      '<p class="where">' + esc(shortFolder(item.path)) + '</p>' +
      (meta ? '<p class="meta">' + esc(meta) + '</p>' : '') + '</a>';
  }

  function html(data) {
    data = data || {};
    // Cards: at most 24. With the list beside the page, all the host passes (up to 40) are searched
    // for documents read part-way.
    const recent = (Array.isArray(data.recent) ? data.recent : []).filter((r) => r && r.path).slice(0, data.sideList ? 40 : MAX_RECENT);
    const now = data.now || '';
    const out = [];
    const Plan = data.plan == null ? null : (root && root.UrtziPlan) || (typeof require === 'function' ? require('./planner.js') : null);
    const today = Plan ? Plan.todayHtml(String(data.plan), { now }) : null;
    out.push('<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>Urtzi</title><style>',
      'body{margin:0 auto;max-width:980px;padding:34px 32px 40px;background:#fbfaf6;color:#1f2b2a;font-family:Malgun Gothic;font-size:15px;line-height:1.6}',
      'h1{font-family:Georgia;font-size:40px;font-weight:400;line-height:1.2;margin:0;color:#204b4a}',
      'h2{font-size:17px;font-weight:700;margin:30px 0 10px;color:#204b4a}',
      'p{margin:0}',
      '.lead{color:#4d5f5b;margin:4px 0 22px}',
      '.open{display:block;background:#204b4a;color:#ffffff;padding:18px 22px;border-radius:8px;text-decoration:none}',
      '.open .big{font-size:20px;font-weight:700;color:#ffffff}',
      '.open .hint{font-size:13px;color:#cfe3dc;margin-top:2px}',
      '.grid{layout:field;gap:12px;kin-pull:1;order-pull:1}',
      '.card{display:block;want:290px;padding:12px 14px;border-width:1px;border-color:#d6ddd9;border-radius:7px;background:#ffffff;color:#1f2b2a;text-decoration:none}',
      '.gone{background:#f4f3f1;color:#7d817f}',
      '.badge{font-size:11px;font-weight:700;letter-spacing:1px}',
      '.name{font-size:15px;font-weight:700;line-height:1.45;margin-top:2px}',
      '.where{font-size:12px;color:#6a7672}',
      '.meta{font-size:12px;color:#3f6c63;margin-top:4px}',
      '.empty{color:#5c6a66;padding:14px 16px;background:#f1f4f2;border-radius:7px}',
      '.ex{display:block;want:290px;padding:11px 14px;border-width:1px;border-color:#dfe4e1;border-radius:7px;background:#ffffff;color:#1f2b2a;text-decoration:none}',
      '.ex .t{font-weight:700}',
      '.ex .n{font-size:12px;color:#5c6a66}',
      '.keys{font-size:13px;color:#4d5f5b;line-height:1.9}',
      '.foot{font-size:12px;color:#7a8682;margin-top:26px}',
      '.manage{font-size:12px;margin-top:8px}',
      today ? today.style : '',
      '</style></head><body>');
    // The mascot, when the host passes its picture (a PNG data: URL; nothing else is drawn).
    if (typeof data.mascot === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(data.mascot))
      out.push('<img src="' + data.mascot + '" width="120" height="111" alt="Urtzi 고양이" style="float:right;margin:0 0 6px 16px">');
    out.push('<h1>Urtzi</h1>');
    out.push('<p class="lead">가볍게 읽는 문서 창　·　HTML · TXT · Word · PDF · SVG　·　<a href="' + link('settings') + '">설정 · AI 연결</a></p>');
    out.push('<a class="open" href="' + link('open-dialog') + '"><p class="big">문서 열기</p>' +
      '<p class="hint">Ctrl+O　·　파일을 이 창에 끌어다 놓아도 됩니다</p></a>');
    if (today) out.push(today.html);

    const present = recent.filter((r) => !r.missing);
    if (data.sideList) {
      const going = present.filter(partWay).slice(0, 9);
      if (going.length) {
        out.push('<h2>이어 읽기</h2><section class="grid">' + going.map((r) => recentCard(r, now)).join('') + '</section>');
        out.push('<p class="manage">최근 문서 전체는 왼쪽 목록에 있습니다. 찾기 칸에 이름 일부를 치면 걸러집니다.</p>');
      } else out.push('<h2>최근 문서</h2><p class="empty">' + (recent.length ? '읽다 만 문서가 없습니다. 최근 문서는 왼쪽 목록에 있습니다.' : '아직 연 문서가 없습니다. 문서를 열면 읽던 위치와 함께 왼쪽 목록에 남습니다.') + '</p>');
    } else {
    out.push('<h2>최근 문서</h2>');
    if (recent.length) {
      out.push('<section class="grid">' + recent.map((r) => recentCard(r, now)).join('') + '</section>');
      out.push('<p class="manage"><a href="' + link('clear-recent') + '">최근 목록 비우기</a></p>');
    } else {
      out.push('<p class="empty">아직 연 문서가 없습니다. 문서를 열면 읽던 위치와 함께 여기에 남습니다.</p>');
    }
    }

    // Examples: with the list beside it, the top bar's 예제 button holds them; a newcomer gets one line
    // pointing there. Otherwise cards for someone starting out, one line of links after five documents.
    if (data.sideList) {
      if (present.length < 5) out.push('<p class="keys">처음이라면 위쪽 막대의 <b>예제</b> 버튼에서 기사, 표와 차트, Word, Excel, 한글 문서를 열어 보세요.</p>');
    } else if (present.length >= 5) {
      out.push('<h2>예제</h2><p class="keys">' + EXAMPLES.map((e) => '<a href="' + esc(link('example', { file: e.file })) + '">' + esc(e.title) + '</a>').join('　·　') + '</p>');
    } else {
      out.push('<h2>예제</h2><section class="grid">');
      for (const e of EXAMPLES)
        out.push('<a class="ex" href="' + esc(link('example', { file: e.file })) + '" style="kin:example">' +
          '<p class="t">' + esc(e.title) + '</p><p class="n">' + esc(e.note) + '</p></a>');
      out.push('</section>');
    }

    // The keys live in the top bar's 단축키 button (F1); one line here points there.
    out.push('<p class="keys">단축키는 위쪽 막대의 <b>단축키</b> 버튼이나 F1에 모여 있습니다.</p>');
    out.push('<p class="foot">Urtzi ' + esc(data.version || '') + '　·　최근 목록과 읽던 위치는 이 PC에만 저장됩니다.</p>');
    out.push('</body></html>');
    return out.join('');
  }

  const api = { html, partWay, examples: EXAMPLES.map((e) => Object.assign({}, e)), link, shortFolder, when };
  if (root) root.UrtziStart = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
