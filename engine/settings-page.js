// Urtzi settings page. Like the start screen, the page is generated from host data
// and laid out like any document; its urtzi: links are honoured only while it is shown.
//
//   UrtziSettings.html({ version, documents, memory, mcp:{script, exists},
//     node:{found, path, version}, claude:{config, found, connected, matches, other},
//     rules:{file, exists, default, grades, leases:[{id, scope, until, cleanOnly}], error},
//     key:{saved, hint, provider}, board:{exists} })
(function (root) {
  'use strict';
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
  var LABEL = { public: '공개', normal: '보통', sensitive: '민감', blocked: '차단' };
  function state(ok, text) { return '<span class="' + (ok ? 'ok' : 'no') + '">' + (ok ? '● ' : '○ ') + esc(text) + '</span>'; }
  // "2026-11-29T03:00:00.000Z" -> local "11월 29일 12:00" is the host's job; show what we get.
  function until(iso, now) {
    var t = Date.parse(iso), n = Date.parse(now || '');
    if (!isFinite(t)) return String(iso);
    if (isFinite(n)) {
      var min = Math.round((t - n) / 60000);
      if (min <= 0) return '끝남';
      if (min < 60) return min + '분 남음';
      if (min < 48 * 60) return Math.floor(min / 60) + '시간 ' + (min % 60) + '분 남음';
      return Math.floor(min / 1440) + '일 남음';
    }
    return String(iso);
  }

  // Context length and characters sent for Ollama or the local server, with the link that changes them.
  function limits(l, p) {
    l = l || {};
    var context = l.context || 16384, chars = l.chars || 20000;
    return '<p class="path">문맥 ' + esc(context) + '토큰 · 보내는 글 ' + esc(chars) + '자' + (l.auto === false ? '' : ' (문맥에 맞춤)') +
      ' · ' + a('local-limits', { p: p }, '길이 바꾸기') + '</p>';
  }

  function html(d) {
    d = d || {};
    var mcp = d.mcp || {}, node = d.node || {}, claude = d.claude || {}, rules = d.rules || {}, key = d.key || {};
    var out = [];
    out.push('<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>Urtzi 설정</title><style>',
      'body{margin:0 auto;max-width:860px;padding:30px 32px 40px;background:#fbfaf6;color:#1f2b2a;font-family:Malgun Gothic;font-size:15px;line-height:1.6}',
      'h1{font-family:Georgia;font-size:34px;font-weight:400;line-height:1.2;margin:0;color:#204b4a}',
      'h2{font-size:17px;font-weight:700;margin:0 0 6px;color:#204b4a}',
      'p{margin:0}',
      '.lead{color:#4d5f5b;margin:4px 0 18px}',
      '.box{display:block;padding:14px 18px;margin:0 0 14px;border-width:1px;border-color:#d6ddd9;border-radius:8px;background:#ffffff}',
      '.row{margin-top:6px}',
      '.label{font-size:12px;color:#6a7672}',
      '.path{font-size:13px;color:#1f2b2a}',
      '.act{font-size:14px;margin-top:8px}',
      '.note{font-size:12px;color:#6a7672;margin-top:6px}', '.warn{font-size:13px;color:#9b3d2e;margin-top:6px}',
      '.ok{color:#2f6b4f;font-weight:700}',
      '.no{color:#9b3d2e;font-weight:700}',
      '.code{font-family:Consolas;font-size:12px;color:#3d4a47;background:#f1f4f2;padding:8px 10px;border-radius:5px;margin-top:6px}',
      '</style></head><body>');
    out.push('<h1>설정</h1>');
    out.push('<p class="lead">AI 연결과 권한은 이 화면에서 사람이 정합니다　·　' + a('home', {}, '시작 화면으로') + '</p>');

    // 1. folders
    out.push('<section class="box"><h2>폴더</h2>');
    out.push('<p class="row"><span class="label">메모리 폴더 — 기억(log.jsonl)과 규칙(rules.json)을 두는 곳</span></p>');
    out.push('<p class="path">' + esc(d.memory || '') + (d.memoryDefault ? '　<span class="label">(기본 위치)</span>' : '') + '</p>');
    out.push('<p class="act">' + a('pick-folder', { which: 'memory' }, d.memoryDefault ? '다른 폴더로 바꾸기' : '메모리 폴더 바꾸기') +
      '　·　' + a('show-folder', { which: 'memory' }, '탐색기로 열기') +
      (d.board && d.board.exists ? '　·　' + a('open-board', {}, '연구 보드 열기') : '') + '</p>');
    out.push('<p class="row"><span class="label">문서 폴더 — Claude Desktop이 읽을 수 있는 범위 (대화창에는 필요 없음)</span></p>');
    out.push('<p class="path">' + (d.documents ? esc(d.documents) : '<span class="label">정하지 않음 — Claude Desktop에 연결할 때 묻습니다</span>') + '</p>');
    out.push('<p class="act">' + a('pick-folder', { which: 'documents' }, d.documents ? '문서 폴더 바꾸기' : '문서 폴더 고르기') +
      (d.documents ? '　·　' + a('show-folder', { which: 'documents' }, '탐색기로 열기') : '') + '</p>');
    out.push('</section>');

    // 2. AI connection (outside AI uses Urtzi as a tool)
    // Chrome/Edge: the "Urtzi 보내기" extension (chrome/) and Urtzi registered as its native host.
    var c = d.chrome;
    if (c) {
      var on = c.browsers && c.browsers.length;
      out.push('<section class="box"><h2>크롬 연결</h2>');
      out.push('<p class="row">' + state(!!on, on ? '켜짐 — ' + c.browsers.join(', ') + '에서 ‘Urtzi 보내기’ 확장이 Urtzi를 부를 수 있음' : '꺼짐') + '</p>');
      out.push('<p class="note">확장 버튼을 누른 탭 하나만, 스크립트가 다 그린 모습 그대로(스크립트는 빼고) ' + esc(c.saveTo || '문서\\Urtzi\\웹에서 보낸 페이지') +
        '에 저장하고 엽니다. 열린 포트는 없고, Urtzi는 이 확장(ID ' + esc(c.id) + ')에만 답합니다.' +
        (c.inDocuments ? '' : ' 이 폴더는 문서 폴더 밖이라 Claude Desktop과 문서 폴더 검색에는 보이지 않습니다(Urtzi에서 열면 AI 대화로는 물을 수 있습니다).') + '</p>');
      out.push('<p class="act">' + (on ? a('chrome-off', {}, '끄기') : a('chrome-on', {}, '켜기')) + '　·　' + a('chrome-folder', {}, '확장 폴더 열기') +
        (c.saveTo ? '　·　' + a('chrome-saved', {}, '보낸 페이지 폴더 열기') : '') + '</p>');
      out.push('<p class="note">확장 설치: chrome://extensions(엣지는 edge://extensions) → 개발자 모드 → ‘압축해제된 확장 프로그램을 로드합니다’ → Urtzi 폴더의 chrome 폴더.</p>');
      out.push('</section>');
    }

    // Font: Windows' fonts, or a font file the person chose (engine/font-metrics.js measures with it).
    var f = d.font;
    out.push('<section class="box"><h2>글꼴</h2>');
    if (!f) out.push('<p class="row">' + state(true, '기본 — Windows 글꼴(맑은 고딕 등)으로 측정하고 그립니다') + '</p>');
    else {
      out.push('<p class="row">' + state(!f.problem, (f.family ? f.family + (f.subfamily ? ' ' + f.subfamily : '') : f.name) + ' — ' + f.name) + '</p>');
      if (f.mapped) out.push('<p class="note">글자 ' + Number(f.mapped).toLocaleString('en-US') + '개가 들어 있습니다. 없는 글자는 기본 근사 폭으로 잽니다.</p>');
      if (f.problem) out.push('<p class="warn">' + esc(f.problem) + '</p>');
      if (f.faceList && f.faceList.length > 1) out.push('<p class="act">' + f.faceList.map(function (x) {
        return x.index === f.index ? '<b>' + esc(x.family + ' ' + x.subfamily) + '</b>' : a('font-face', { i: x.index }, x.family + ' ' + x.subfamily);
      }).join('　·　') + '</p>');
    }
    out.push('<p class="note">내려받은 글꼴 파일(.ttf, .otf, .ttc)을 고르면 그 파일의 글자 폭으로 잽니다. 같은 파일이면 명령줄과 Claude Desktop에서도 줄바꿈이 똑같습니다.</p>');
    out.push('<p class="act">' + a('font-pick', {}, f ? '다른 글꼴 파일 고르기' : '글꼴 파일 고르기') + (f ? '　·　' + a('font-reset', {}, '기본으로') : '') + '</p>');
    out.push('</section>');

    // Reminders of the schedule (engine/planner.js): how they reach the person.
    var NOTIFY = { windows: 'Windows 알림 — Urtzi를 닫아도 정한 시각에 옵니다', app: 'Urtzi가 켜져 있을 때만 (작업 표시줄 알림)' };
    out.push('<section class="box"><h2>일정 알림</h2>');
    out.push('<p class="row">' + state(!!d.notify, d.notify ? NOTIFY[d.notify] || d.notify : '아직 정하지 않음 — 처음 일정을 확정할 때 묻습니다') + '</p>');
    out.push('<p class="act">' + (d.notify !== 'windows' ? a('notify', { mode: 'windows' }, 'Windows 알림 쓰기') : a('notify', { mode: 'app' }, '켜져 있을 때만 받기')) +
      '　·　' + a('plan', {}, '일정 · 할 일 열기') + '</p>');
    out.push('</section>');

    // Experimental features: on unless the person turned them off.
    out.push('<section class="box"><h2>실험 기능</h2>');
    out.push('<p class="row">' + state(d.map !== false, '문서 지도 — 장을 상자로, 장 순서·같은 낱말·같은 숫자를 선으로 (AI 칸의 "지도", Ctrl+Shift+M)') + '</p>');
    out.push('<p class="act">' + a('map', { on: d.map === false ? '1' : '0' }, d.map === false ? '켜기' : '끄기') + '</p>');
    out.push('</section>');

    // TXT editing: autosave is on unless the person turned it off.
    out.push('<section class="box"><h2>편집</h2>');
    out.push('<p class="row">' + state(d.autosave !== false, 'TXT 자동 저장 — 편집 중 손을 멈추면 2초 뒤에, 계속 쓰면 30초마다 저장 (다른 프로그램이 파일을 바꿨으면 멈추고 Ctrl+S에 맡김)') + '</p>');
    out.push('<p class="act">' + a('autosave', { on: d.autosave === false ? '1' : '0' }, d.autosave === false ? '켜기' : '끄기') + '</p>');
    out.push('</section>');

    out.push('<section class="box"><h2>AI 연결 · Claude Desktop</h2>');
    out.push('<p class="note">Claude Desktop 같은 AI 앱이 Urtzi로 문서를 읽고, 근거를 남기고, 메모를 제안하게 합니다. 연결해도 AI는 문서 폴더 밖을 읽을 수 없고, 메모 확정은 연구 보드에서 사람이 합니다.</p>');
    out.push('<p class="row">' + state(!!d.serverReady, d.serverReady ? 'Urtzi.exe가 직접 연결 (Node.js 필요 없음)' : 'MCP 실행 파일 없음') + '</p>');
    out.push('<p class="row">' + state(!!mcp.exists, mcp.exists ? '연결 프로그램 mcp\\urtzi-mcp.js 있음' : 'mcp\\urtzi-mcp.js를 찾지 못했습니다') + '</p>');
    out.push('<p class="row">' + state(!!claude.found, claude.found ? 'Claude Desktop 설정 파일 찾음' : 'Claude Desktop 설정 폴더를 찾지 못했습니다') + '</p>');
    if (claude.config) out.push('<p class="path">' + esc(claude.config) + '</p>');
    var ready = d.serverReady && mcp.exists;
    if (claude.connected) {
      out.push('<p class="row">' + state(true, claude.matches ? '등록됨 — Claude Desktop을 완전히 껐다 켜면 적용됩니다' : '등록됨 — 단, 지금 폴더 설정과 다릅니다. 다시 연결하세요') + '</p>');
      out.push('<p class="act">' + (ready ? a('connect-claude', {}, '다시 연결') + '　·　' : '') + a('disconnect-claude', {}, '연결 해제') + '　·　' + a('copy-config', {}, '설정 내용 복사') + '</p>');
    } else {
      out.push('<p class="row">' + state(false, '연결 안 됨') + '</p>');
      out.push('<p class="act">' + (ready && claude.found ? a('connect-claude', {}, 'Claude Desktop에 연결') + '　·　' : '') +
        (ready ? a('copy-config', {}, '설정 내용 복사') : '<span class="label">MCP 실행 파일이 있어야 연결할 수 있습니다 (build.ps1이 만듭니다)</span>') + '</p>');
    }
    if (ready && claude.matches) out.push('<p>' + a('probe-mcp', {}, '로컬 MCP 응답 확인') + '</p>');
    if (claude.other) out.push('<p class="note">설정 파일에 다른 연결 ' + esc(claude.other) + '개가 있습니다. 연결과 해제는 urtzi 항목만 바꾸고, 바꾸기 전에 원래 파일을 백업합니다.</p>');
    out.push('</section>');

    // 3. what agents may do, and what they may see
    out.push('<section class="box"><h2>AI 권한과 공개 범위</h2>');
    if (rules.error) out.push('<p class="row">' + state(false, '규칙 파일을 읽을 수 없습니다: ' + rules.error) + '</p>');
    else {
      var all = Array.isArray(rules.leases) ? rules.leases : [];
      var leases = all.filter(function (l) { return l.action !== 'web.fetch'; });
      var webLeases = all.filter(function (l) { return l.action === 'web.fetch'; });
      var grades = Array.isArray(rules.grades) ? rules.grades : [];
      var timed = rules.exists && rules.requireLease !== false;
      out.push('<p class="row"><span class="label">Claude Desktop의 메모 제안</span></p>');
      if (!timed) {
        out.push('<p class="path">' + state(true, '항상 허락 — 제안한 메모는 연구 보드에서 사람이 확정해야 기억이 됩니다') + '</p>');
        out.push('<p class="act">' + a('propose-mode', { mode: 'lease' }, '허락한 시간에만 받기로 바꾸기') + '</p>');
      } else {
        if (!leases.length) out.push('<p class="path">' + state(false, '지금은 받지 않음') + '</p>');
        leases.forEach(function (l) {
          out.push('<p class="path">' + state(true, l.id + ' · ' + (l.scope || '전체') + ' · ' + until(l.until, d.now) + (l.cleanOnly ? ' · 깨끗한 세션만' : '')) + '</p>');
        });
        out.push('<p class="act">' + a('grant', { hours: 2 }, '2시간 허락') + '　·　' + a('grant', { hours: 8 }, '8시간 허락') +
          (leases.length ? '　·　' + a('revoke-all', { action: 'memory.propose' }, '모두 거두기') : '') + '　·　' + a('propose-mode', { mode: 'always' }, '항상 허락으로 바꾸기') + '</p>');
      }
      out.push('<p class="row"><span class="label">Claude Desktop의 웹 읽기</span></p>');
      if (!webLeases.length) out.push('<p class="path">' + state(false, '허락 안 함') + '</p>');
      webLeases.forEach(function (l) { out.push('<p class="path">' + state(true, l.id + ' · ' + (l.scope || '모든 사이트') + ' · ' + until(l.until, d.now)) + '</p>'); });
      out.push('<p class="act">' + a('grant', { action: 'web.fetch', hours: 1 }, '1시간 허락') +
        (webLeases.length ? '　·　' + a('revoke-all', { action: 'web.fetch' }, '거두기') : '') + '</p>');
      out.push('<p class="row"><span class="label">대화창 AI</span></p>');
      out.push('<p class="path">열린 문서를 읽을 수 있습니다. 메모 남기기와 새 웹 사이트는 그때마다 대화창에서 묻습니다.</p>');
      out.push('<p class="row"><span class="label">공개 범위 — 문서를 연 상태에서 위쪽 막대의 "AI: 보통" 버튼으로 정합니다</span></p>');
      if (!grades.length) out.push('<p class="path">따로 정한 파일·폴더 없음 (모두 보통)</p>');
      grades.slice(0, 30).forEach(function (g) {
        out.push('<p class="path">' + esc(g.path) + ' → ' + esc(LABEL[g.grade] || g.grade) + '　' + a('ungrade', { path: g.path }, '지우기') + '</p>');
      });
    }
    out.push('</section>');

    out.push('<section class="box"><h2>AI 대화 · API 키</h2>');
    out.push('<p class="note">위쪽 막대의 "AI 대화"(Ctrl+Shift+A)에서 쓰는 키입니다. 키는 Windows 사용자 계정으로 암호화해 이 PC에만 두고, 질문을 보낼 때 고른 회사의 API에만 씁니다. 대화창 AI가 열린 문서를 읽으면 그 글이 그 회사로 갑니다. 차단한 문서는 읽지 못하고, 민감한 문서는 읽기 전에 묻습니다.</p>');
    ['OpenAI','Anthropic','Gemini'].forEach(function (provider) {
      var saved = provider === 'OpenAI' ? d.openaiKey : provider === "Gemini" ? d.geminiKey : d.anthropicKey;
      var args = {provider:provider};
      out.push('<p>' + provider + ' · ' + a('provider-key', args, saved ? '키 바꾸기' : '키 넣기') +
        (saved ? ' · ' + a('provider-clear',args,'키 지우기') : '') +
        (key.saved ? ' · ' + a('assign-key',args,'기존 키 지정') : '') + '</p>');
    });
    if (key.saved) out.push('<p>' + esc(key.provider) + ' 키 저장됨 ' + esc(key.hint) + ' · ' + a('api-key-clear',{},'기존 키 지우기') + '</p>');
    // Ollama: no key; the address decides whether the document leaves this PC.
    out.push('<p>Ollama (내 PC의 AI) · ' + esc(d.localUrl || 'http://localhost:11434') + (d.localOnPc === false ? ' — 다른 컴퓨터' : ' — 이 PC') +
      ' · ' + a('local-url', {}, '주소 바꾸기') + ' · ' + a('local-check', {}, '연결 확인') + '</p>');
    if (d.localCheck) out.push('<p class="path">' + state(d.localCheckOk !== false, d.localCheck) + '</p>');
    out.push(limits(d.localLimits, 'ollama'));
    // An OpenAI-compatible server (LM Studio, llama-server): this PC only, no key.
    out.push('<p>로컬 서버 (LM Studio·llama.cpp 같은 OpenAI 호환 서버) · ' + esc(d.serverUrl || 'http://localhost:1234') + ' — 이 PC' +
      ' · ' + a('server-url', {}, '주소 바꾸기') + ' · ' + a('server-check', {}, '연결 확인') + '</p>');
    if (d.serverCheck) out.push('<p class="path">' + state(d.serverCheckOk !== false, d.serverCheck) + '</p>');
    out.push(limits(d.serverLimits, 'server'));
    out.push('<p class="note">키 없이 이 PC에서 돌립니다. 주소가 이 PC이면 문서가 밖으로 나가지 않아 민감한 문서도 묻지 않고 보냅니다(차단한 문서는 여전히 보내지 않습니다). 로컬 서버는 이 PC의 주소만 씁니다. 로컬 서버의 문맥 길이는 서버에서 모델을 불러올 때 정하고, 여기 적은 값은 보낼 글의 양만 정합니다. 작은 모델은 느리고 틀리기 쉽습니다. 요약의 문장은 문서에서 근거를 찾은 것만 남습니다.</p>');
    out.push('</section>');

    out.push('<p class="note">Urtzi ' + esc(d.version || '') + '　·　설정은 이 PC에만 저장됩니다.</p>');
    out.push('</body></html>');
    return out.join('\n');
  }

  var api = { html: html, link: link };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziSettings = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
