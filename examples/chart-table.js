'use strict';
const table=document.querySelector('table[data-chart]'),figure=document.createElement('figure');
const canvas=document.createElement('canvas'),menu=document.createElement('select'),info=document.createElement('output');
menu.setAttribute('aria-label','차트 종류');
for(const pair of [['bar','막대'],['stackedBar','누적 막대'],['line','꺾은선'],['barLine','막대와 선']])menu.add(new Option(pair[1],pair[0]));
menu.value=table.dataset.chart;canvas.setAttribute('aria-hidden','true');
figure.append(menu,canvas,info);table.before(figure);
const measure=UrtziEngine.canvasMeasurer();let scene;
function render(){
  table.dataset.chart=menu.value;
  const doc=UrtziEngine.loadDocument(table.outerHTML,{tableView:UrtziChart.tableView});
  const width=Math.max(1,figure.clientWidth);
  UrtziEngine.layoutDocument(doc,width,measure);
  scene=doc.rootBox.children[0].grid.chart;
  const ratio=devicePixelRatio||1;
  canvas.width=Math.ceil(width*ratio);canvas.height=Math.ceil(scene.height*ratio);canvas.style.width=width+'px';canvas.style.height=scene.height+'px';
  const ctx=canvas.getContext('2d');ctx.scale(ratio,ratio);UrtziEngine.drawList(ctx,scene.commands,ratio);
}
canvas.onpointermove=e=>{
  const hit=scene.hits.find(v=>e.offsetX>=v.x && e.offsetX<=v.x+v.w && e.offsetY>=v.y && e.offsetY<=v.y+v.h);
  info.textContent=hit?table.rows[hit.category+1].cells[0].textContent+' · '+hit.name+' '+hit.value:'';
};
const notes=document.querySelector('table[style*="table-narrow"]');
const noteDoc=UrtziEngine.loadDocument('<body style="margin:0;font-family:Malgun Gothic"><style>td,th{padding:5px 10px}</style>'+notes.outerHTML+'</body>');
const noteBox=noteDoc.rootBox.children[0];
const cells=Array.from(notes.rows).reduce((all,row)=>all.concat(Array.from(row.cells)),[]);
function renderNotes(){
  UrtziEngine.layoutDocument(noteDoc,notes.parentElement.clientWidth-36,measure);
  const cards=noteBox.grid.cards;
  notes.classList.toggle('as-cards',cards);
  notes.style.height=cards?noteBox.h+'px':'';
  cells.forEach((cell,i)=>{
    const b=noteBox.children[i],label=b.caption;
    cell.dataset.heading=label||'';
    cell.style.left=cards?b.x+'px':'';
    cell.style.top=cards?b.y+'px':'';
    cell.style.width=cards?b.w+'px':'';
  });
}
menu.onchange=render;window.addEventListener('resize',()=>{render();renderNotes();});render();renderNotes();
