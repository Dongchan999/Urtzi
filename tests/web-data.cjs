'use strict';
// node tests/web-data.cjs — script-drawn pages: embedded data (JSON-LD, Next.js, meta,
// noscript) and honest "static reading cannot see this" (engine/web-page.js).
const assert = require('assert').strict;
const path = require('path');
const W = require(path.join(__dirname, '..', 'engine', 'web-page.js'));
const vm = require('vm'), fs = require('fs');
const res = (h) => new URL(h, 'https://example.test/a/').href;
const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

// 1. an ordinary article: unchanged behaviour, not a shell
const article = '<html><head><title>글</title></head><body><nav>메뉴</nav><article><h1>제목</h1><p>' + '본문 문장입니다. '.repeat(40) + '</p></article></body></html>';
let p = W.prepare(article, 'auto', res);
assert.equal(p.scope, 'article'); assert.equal(p.shell.shell, false); assert.deepEqual(p.embedded, []); assert.equal(W.notice(p), null);

// 2. a React shell with JSON-LD and meta: read from the data
const ld = { '@context': 'https://schema.org', '@graph': [
  { '@type': 'WebSite', name: '사이트' },
  { '@type': 'NewsArticle', headline: '전기요금 <b>인상</b> 발표', datePublished: '2026-11-29', author: { '@type': 'Person', name: '김기자' },
    description: '정부가 내년 전기요금 인상안을 발표했다.', articleBody: '정부는 29일 전기요금을 kWh당 5원 올린다고 밝혔다. 인상은 1월 1일부터 적용된다.' },
  { '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: '언제부터?', acceptedAnswer: { '@type': 'Answer', text: '1월 1일부터입니다.' } }] },
] };
const shell = '<!doctype html><html><head><title>뉴스 &amp; 소식</title><meta name="description" content="요금 &quot;인상&quot; 소식">' +
  '<meta property="og:title" content="전기요금 인상"><script type="application/ld+json">' + JSON.stringify(ld) + '</script>' +
  '<script src="/a.js"></script><script src="/b.js"></script></head><body><div id="root"></div><script>render()</script></body></html>';
p = W.prepare(shell, 'auto', res);
assert.equal(p.shell.shell, true); assert(/mount point/.test(p.shell.reason));
assert.equal(p.scope, 'data'); assert.deepEqual(p.embedded, ['json-ld', 'meta']);
const t = text(p.html);
assert(t.includes('전기요금 인상 발표') && t.includes('kWh당 5원') && t.includes('김기자 · 2026-11-29') && t.includes('언제부터? 1월 1일부터입니다.'), t);
assert(t.includes('요금 "인상" 소식'), 'meta description decoded');
assert(!t.includes('사이트'), 'WebSite items left out');
assert(!/<script/i.test(p.html) && !/<b>/.test(p.html), 'escaped, no markup from data');
assert(/embedded in the page \(json-ld, meta\)/.test(W.notice(p)));
assert.equal(W.prepare(shell, 'page', res).scope, 'page', 'page scope keeps the page');

// 3. Next.js data: readable strings only, no ids, links or code
const next = { props: { pageProps: { post: { id: 'abc123', slug: 'x-y', title: '짧은 제목',
  body: '이 글은 넥스트 데이터 안에 들어 있는 본문입니다. 스크립트가 이것으로 화면을 그립니다.',
  image: 'https://cdn.example.test/very/long/path/to/image/that/is/not/prose.png', html: '<div class="a">{x}</div>' },
  comments: [{ text: '첫 번째 댓글은 충분히 길어서 사람이 읽을 만한 문장으로 보입니다. 정말로요.' }, { text: '짧음' }] } }, buildId: 'b1', page: '/p' };
const nx = '<html><head><title>N</title></head><body><div id="__next"></div><script id="__NEXT_DATA__" type="application/json">' + JSON.stringify(next) + '</script></body></html>';
p = W.prepare(nx, 'auto', res);
assert.equal(p.scope, 'data'); assert.deepEqual(p.embedded, ['next-data']);
const n = text(p.html);
assert(n.includes('넥스트 데이터 안에') && n.includes('첫 번째 댓글은'), n);
assert(!n.includes('abc123') && !n.includes('cdn.example') && !n.includes('짧음') && !n.includes('{x}'), n);

// 4. a shell with nothing to read: honest notice, page kept
const empty = '<html><head><title>앱</title></head><body><app-root></app-root><script src="m.js"></script></body></html>';
p = W.prepare(empty, 'auto', res);
assert.equal(p.shell.shell, true); assert.equal(p.scope, 'page'); assert(/static reading sees almost none/.test(W.notice(p)));

// 5. noscript fallback content; broken JSON is ignored
const ns = '<html><body><div id="app"></div><script type="application/ld+json">{broken</script><noscript><p>' + '스크립트 없이 보이는 안내 문장. '.repeat(20) + '</p></noscript><script src=a></script></body></html>';
p = W.prepare(ns, 'auto', res);
assert.equal(p.scope, 'data'); assert.deepEqual(p.embedded, ['noscript']); assert(text(p.html).includes('스크립트 없이 보이는 안내'));

// 6. a page that has text and also JSON-LD is read as a page (data only adds the list)
const both = article.replace('</head>', '<script type="application/ld+json">' + JSON.stringify(ld) + '</script></head>');
p = W.prepare(both, 'auto', res);
assert.equal(p.scope, 'article'); assert.deepEqual(p.embedded, ['json-ld']); assert.equal(W.notice(p), null);

// 7. runs without host globals (Chakra) and is deterministic
const box = {}; vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'engine', 'web-page.js'), 'utf8'), box);
assert.equal(box.UrtziWeb.prepare(shell, 'auto', res).html, W.prepare(shell, 'auto', res).html);
console.log('PASS web data: ordinary pages unchanged, script-drawn shells read from JSON-LD / Next.js data / meta / noscript, escaped, ids and links left out, honest notice when nothing is readable');
