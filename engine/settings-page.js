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
      '.note{font-size:12px;color:#6a7672;margin-top:6px}',
      '.ok{color:#2f6b4f;font-weight:700}',
      '.no{color:#9b3d2e;font-weight:700}',
      '.code{font-family:Consolas;font-size:12px;color:#3d4a47;background:#f1f4f2;padding:8px 10px;border-radius:5px;margin-top:6px}',
      '</style></head><body>');
    out.push('<h1>설정</h1>');
    out.push('<p class="lead">AI 연결과 권한은 이 화면에서 사람이 정합니다　·　' + a('home', {}, '시작 화면으로') + '</p>');

    // 1. folders
    out.push('<section class="box"><h2>폴더</h2>');
    out.push('<p class="row"><span class="label">문서 폴더 — AI가 읽을 수 있는 범위</span></p>');
    out.push('<p class="path">' + (d.documents ? esc(d.documents) : '<span class="no">아직 정하지 않았습니다</span>') + '</p>');
    out.push('<p class="act">' + a('pick-folder', { which: 'documents' }, '문서 폴더 고르기') +
      (d.documents ? '　·　' + a('show-folder', { which: 'documents' }, '탐색기로 열기') : '') + '</p>');
    out.push('<p class="row"><span class="label">메모리 폴더 — 기억(log.jsonl)과 규칙(rules.json)을 두는 곳</span></p>');
    out.push('<p class="path">' + (d.memory ? esc(d.memory) : '<span class="no">아직 정하지 않았습니다</span>') + '</p>');
    out.push('<p class="act">' + a('pick-folder', { which: 'memory' }, '메모리 폴더 고르기') +
      (d.memory ? '　·　' + a('show-folder', { which: 'memory' }, '탐색기로 열기') +
        (d.board && d.board.exists ? '　·　' + a('open-board', {}, '연구 보드 열기') : '') : '') + '</p>');
    out.push('</section>');

    // 2. AI connection (outside AI uses Urtzi as a tool)
    out.push('<section class="box"><h2>AI 연결 · Claude Desktop</h2>');
    out.push('<p class="note">Claude Desktop 같은 AI 앱이 Urtzi로 문서를 읽고, 근거를 남기고, 메모를 제안하게 합니다. 연결해도 AI는 문서 폴더 밖을 읽을 수 없고, 메모 확정과 권한은 여기서 사람이 정합니다.</p>');
    out.push('<p class="row">' + state(!!d.serverReady, d.serverReady ? 'Urtzi.Mcp.exe 준비됨' : 'MCP 실행 파일 없음') + '</p>');
    out.push('<p class="row">' + state(!!mcp.exists, mcp.exists ? '연결 프로그램 mcp\\urtzi-mcp.js 있음' : 'mcp\\urtzi-mcp.js를 찾지 못했습니다') + '</p>');
    out.push('<p class="row">' + state(!!claude.found, claude.found ? 'Claude Desktop 설정 파일 찾음' : 'Claude Desktop 설정 폴더를 찾지 못했습니다') + '</p>');
    if (claude.config) out.push('<p class="path">' + esc(claude.config) + '</p>');
    var ready = d.serverReady && mcp.exists && d.documents;
    if (claude.connected) {
      out.push('<p class="row">' + state(true, claude.matches ? '등록됨 — Claude Desktop을 완전히 껐다 켜면 적용됩니다' : '등록됨 — 단, 지금 폴더 설정과 다릅니다. 다시 연결하세요') + '</p>');
      out.push('<p class="act">' + (ready ? a('connect-claude', {}, '다시 연결') + '　·　' : '') + a('disconnect-claude', {}, '연결 해제') + '　·　' + a('copy-config', {}, '설정 내용 복사') + '</p>');
    } else {
      out.push('<p class="row">' + state(false, '연결 안 됨') + '</p>');
      out.push('<p class="act">' + (ready && claude.found ? a('connect-claude', {}, 'Claude Desktop에 연결') + '　·　' : '') +
        (ready ? a('copy-config', {}, '설정 내용 복사') : '<span class="label">문서 폴더를 정하고 MCP 실행 파일이 있어야 연결할 수 있습니다</span>') + '</p>');
    }
    if (ready && claude.matches) out.push('<p>' + a('probe-mcp', {}, '로컬 MCP 응답 확인') + '</p>');
    if (claude.other) out.push('<p class="note">설정 파일에 다른 연결 ' + esc(claude.other) + '개가 있습니다. 연결과 해제는 urtzi 항목만 바꾸고, 바꾸기 전에 원래 파일을 백업합니다.</p>');
    out.push('</section>');

    // 3. rules and leases
    out.push('<section class="box"><h2>규칙과 권한</h2>');
    if (!d.memory) out.push('<p class="note">메모리 폴더를 정하면 규칙을 만들 수 있습니다.</p>');
    else if (rules.error) out.push('<p class="row">' + state(false, '규칙 파일을 읽을 수 없습니다: ' + rules.error) + '</p>');
    else if (!rules.exists) {
      out.push('<p class="row">' + state(false, '규칙 파일 없음') + '</p>');
      out.push('<p class="note">지금은 메모리를 켜기만 하면 AI가 메모를 제안할 수 있습니다. 규칙 파일을 만들면 사람이 빌려준 기간 동안만 제안할 수 있고, 폴더마다 민감·차단 등급을 정할 수 있습니다.</p>');
      out.push('<p class="act">' + a('rules-init', {}, '규칙 파일 만들기') + '</p>');
    } else {
      var leases = Array.isArray(rules.leases) ? rules.leases : [];
      var grades = Array.isArray(rules.grades) ? rules.grades : [];
      out.push('<p class="row">' + state(true, '규칙 파일 있음') + '　<span class="label">기본 등급 ' + esc(rules.default || 'normal') + ' · 등급 규칙 ' + grades.length + '개</span></p>');
      grades.slice(0, 8).forEach(function (g) { out.push('<p class="path">' + esc(g.path) + ' → ' + esc(g.grade) + '</p>'); });
      out.push('<p class="row"><span class="label">메모 제안 권한</span></p>');
      if (!leases.length) out.push('<p class="path">' + state(false, '없음 — AI는 지금 메모를 제안할 수 없습니다') + '</p>');
      leases.forEach(function (l) {
        out.push('<p class="path">' + state(true, l.id + ' · ' + (l.scope || '전체') + ' · ' + until(l.until, d.now) + (l.cleanOnly ? ' · 깨끗한 세션만' : '')) + '</p>');
      });
      out.push('<p class="act">' + a('grant', { hours: 2 }, '2시간 허락') + '　·　' + a('grant', { hours: 8 }, '8시간 허락') +
        (leases.length ? '　·　' + a('revoke-all', {}, '모든 권한 거두기') : '') + '</p>');
      out.push('<p class="note">등급은 명령줄로 정합니다: node cli\\urtzi.js rules "' + esc(rules.file || '') + '" grade 일기/ --as sensitive</p>');
    }
    out.push('</section>');

    out.push('<section class="box"><h2>AI 대화 · API 키</h2>');
    out.push('<p class="note">위쪽 막대의 "AI 대화"(Ctrl+Shift+A)에서 쓰는 키입니다. 키는 Windows 사용자 계정으로 암호화해 이 PC에만 두고, 질문을 보낼 때 고른 회사의 API에만 씁니다. 문서는 대화창에서 "붙이기"를 누른 것만 보내며, 차단 등급은 붙지 않고 민감 등급은 한 번 더 묻습니다.</p>');
    ['OpenAI','Anthropic'].forEach(function (provider) {
      var saved = provider === 'OpenAI' ? d.openaiKey : d.anthropicKey;
      var args = {provider:provider};
      out.push('<p>' + provider + ' · ' + a('provider-key', args, saved ? '키 바꾸기' : '키 넣기') +
        (saved ? ' · ' + a('provider-clear',args,'키 지우기') : '') +
        (key.saved ? ' · ' + a('assign-key',args,'기존 키 지정') : '') + '</p>');
    });
    if (key.saved) out.push('<p>' + esc(key.provider) + ' 키 저장됨 ' + esc(key.hint) + ' · ' + a('api-key-clear',{},'기존 키 지우기') + '</p>');
    out.push('</section>');

    out.push('<p class="note">Urtzi ' + esc(d.version || '') + '　·　설정은 이 PC에만 저장됩니다.</p>');
    out.push('</body></html>');
    return out.join('\n');
  }

  var api = { html: html, link: link };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.UrtziSettings = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
