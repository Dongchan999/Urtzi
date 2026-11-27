'use strict';
const el = id => document.getElementById(id);
const board = el('board'), nodes = new Map(), pins = Object.create(null);
let cards = [
  {id:'a', text:'창가 관측 · 새벽의 밝기', kin:'새벽', avoids:['야간']},
  {id:'b', text:'달빛 관측 · 야간 촬영', kin:'야간'},
  {id:'c', text:'창가 관측 · 아침의 그림자'},
  {id:'d', text:'종이 표본 · 먹의 농도'},
  {id:'e', text:'달빛 관측 · 야간 노출 시간'},
  {id:'f', text:'종이 표본 · 섬유의 결'},
  {id:'g', text:'기온과 습도 기록'}
];
let labeled = UrtziKin.inferKin(cards);
let result, selected = 'a', editing = null, serial = 1, scheduled = 0;
function select(id) {
  selected = id;
  if (!result) return;
  const why = result.explain(id), group = el('links');
  group.replaceChildren();
  for (const [key, node] of nodes) node.classList.toggle('selected', key === id);
  el('release').disabled = !why || !why.pinned;
  if (!why) return;
  const a = result.items.find(i => i.id === id);
  const labels = {attract:'끌림', repel:'밀림', contact:'최소 간격'};
  const colors = {attract:'#0d725b', repel:'#b14e37', contact:'#69796e'};
  const details = [];
  for (const link of why.links) {
    const b = result.items.find(i => i.id === link.id);
    const line = document.createElementNS('http://www.w3.org/2000/svg','line');
    // Attach to the border so that text in the selected card remains readable.
    const dx = b.x+b.w/2-a.x-a.w/2, dy = b.y+b.h/2-a.y-a.h/2;
    const ta = 0.5 / Math.max(Math.abs(dx)/a.w,Math.abs(dy)/a.h);
    const tb = 0.5 / Math.max(Math.abs(dx)/b.w,Math.abs(dy)/b.h);
    const attrs = {x1:a.x+a.w/2+dx*ta,y1:a.y+a.h/2+dy*ta,x2:b.x+b.w/2-dx*tb,y2:b.y+b.h/2-dy*tb,
      stroke:colors[link.type],'stroke-width':link.type==='contact'?1:3,'stroke-dasharray':link.type==='repel'?'5 3':''};
    for (const key of Object.keys(attrs)) line.setAttribute(key, attrs[key]);
    group.append(line);
    details.push(b.id+' '+labels[link.type]+(link.type==='contact'?'':' 비용 '+link.cost.toFixed(1)));
  }
  el('detail').textContent = id+' · '+(why.pinned?'고정됨 · ':'')+'높이 비용 '+why.gravity.toFixed(1)+' · 관성 비용 '+why.inertia.toFixed(1)+
    (details.length ? ' | '+details.join(' / ') : '');
}
function makeNode(card) {
  const node = document.createElement('article'), handle = document.createElement('button');
  node.append(handle,document.createElement('p'),document.createElement('small'));
  node.onclick = () => select(card.id);
  handle.onkeydown = e => {
    const step = {ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]}[e.key];
    if (!step) return;
    e.preventDefault();
    const a = result.items.find(i => i.id === card.id);
    pins[card.id] = {x:a.x+step[0], y:a.y+step[1]}; selected = card.id; layout();
  };
  handle.onpointerdown = e => {
    if (e.button !== 0 || !e.isPrimary) return;
    const a = result.items.find(i => i.id === card.id);
    const x0 = e.clientX, y0 = e.clientY;
    select(card.id); handle.setPointerCapture(e.pointerId);
    function position(ev) { return {x:a.x+ev.clientX-x0, y:a.y+ev.clientY-y0}; }
    function move(ev) {
      if (ev.pointerId !== e.pointerId) return;
      const p = position(ev);
      node.style.transform = 'translate('+p.x+'px,'+p.y+'px)'; node.style.zIndex = 3;
    }
    function finish(ev) {
      if (ev.pointerId !== e.pointerId) return;
      const moved = Math.abs(ev.clientX-x0)+Math.abs(ev.clientY-y0)>3;
      if (ev.type==='pointerup' && moved) pins[card.id] = position(ev);
      window.removeEventListener('pointermove',move);
      window.removeEventListener('pointerup',finish);
      window.removeEventListener('pointercancel',finish);
      node.style.zIndex = '';
      if (ev.type==='pointerup' && moved) layout();
      else node.style.transform = 'translate('+a.x+'px,'+a.y+'px)';
    }
    window.addEventListener('pointermove',move);
    window.addEventListener('pointerup',finish);
    window.addEventListener('pointercancel',finish);
  };
  board.append(node); nodes.set(card.id,node); return node;
}
function layout() {
  board.style.width = el('width').value+'px';
  const width = board.clientWidth, gap = 12;
  if (!width) return;
  const cols = Math.max(1,Math.floor((width+gap)/192));
  const w = Math.floor((width-(cols-1)*gap)/cols);
  const input = labeled.map(card => {
    const node = nodes.get(card.id) || makeNode(card);
    node.style.width = w+'px';
    node.children[0].textContent = card.id + (pins[card.id] ? ' · 고정' : ' · 이동');
    node.children[1].textContent = card.text;
    node.children[2].textContent = card.kin ? '묶음 '+card.kin : '개별 기록';
    return Object.assign({},card,{w,h:node.offsetHeight});
  });
  result = UrtziEngine.layoutBoard(input,width,{gap,inertia:Number(el('inertia').value),pins,previous:result && result.items});
  for (const a of result.items) nodes.get(a.id).style.transform = 'translate('+a.x+'px,'+a.y+'px)';
  board.style.height = Math.ceil(result.height)+'px';
  el('weight').value = el('inertia').value;
  el('stats').textContent = '이전 카드 '+result.shared+'장 중 '+result.moved+'장 이동 ('+Math.round(100*result.movedFraction)+'%)';
  select(selected);
}
function schedule() {
  cancelAnimationFrame(scheduled); scheduled = requestAnimationFrame(layout);
}
el('inertia').oninput = el('width').oninput = schedule;
window.addEventListener('resize',schedule);
el('release').onclick = () => { delete pins[selected]; layout(); };
function finishEdit() {
  editing = null; el('entry').value = ''; el('submit').textContent = '카드 추가'; el('edit').textContent = '선택 카드 편집';
}
el('edit').onclick = () => {
  if (editing) { finishEdit(); return; }
  editing = selected; el('entry').value = cards.find(c => c.id === editing).text;
  el('submit').textContent = editing+' 수정 저장'; el('edit').textContent = '취소'; el('entry').focus();
};
el('add').onsubmit = e => {
  e.preventDefault(); const text = el('entry').value.trim(); if (!text) return;
  if (editing) { selected = editing; cards.find(c => c.id === editing).text = text; }
  else { selected = 'n'+serial++; cards.push({id:selected,text}); }
  labeled = UrtziKin.inferKin(cards); finishEdit(); layout();
};
layout();
