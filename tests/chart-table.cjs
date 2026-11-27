'use strict';
const assert=require('assert').strict,E=require('../engine/urtzi-engine'),C=require('../engine/urtzi-chart');
const measure=(_,s)=>Array.from(s).length*7;
for(const type of ['bar','line','stackedBar','barLine']){
  const spec={type,categories:['봄','여름','가을'],series:[{name:'A',values:[0.1,null,-0.2]},{name:'B',values:[0.3,0,0.4]}],width:420,height:260};
  const scene=C.layout(spec,measure);
  assert.equal(scene.hits.length,5);assert.equal(JSON.stringify(scene).includes('NaN'),false);
  assert(!scene.commands.filter(c=>c.t==='text').some(c=>c.text.includes('000000000000')));
  assert.equal(JSON.stringify(scene),JSON.stringify(C.layout(spec,measure)));
}
const many=C.layout({type:'bar',categories:['a'],series:Array.from({length:10},(_,i)=>({name:'s'+i,values:[i]})),width:200,height:200},measure);
assert.equal(many.hits.length,8);assert.equal(many.hits[7].value,24);
const source='<body style="margin:0"><table data-chart="bar"><caption>counts</caption><tr><th>월</th><th>오전</th></tr><tr><td>1월</td><td>17</td></tr></table></body>';
const d=E.loadDocument(source,{selectable:true,tableView:C.tableView});
E.layoutDocument(d,320,measure);assert(d.plainText.includes('월\t오전\n1월\t17'));
const cmd=E.paintDocument(d,{selectable:true}).find(c=>c.text==='17' && c.offset!=null);
assert.equal(d.plainText.slice(cmd.offset,cmd.offset+2),'17');assert(d.rootBox.children[0].grid.chart.hits.length===1);
const table='<table style="table-layout:balance;table-narrow:cards"><tr><th>a</th><th>b</th></tr><tr><td rowspan="2">longword</td><td>test words</td></tr><tr><td>other</td></tr><tr><td colspan="2">both</td></tr></table>';
const t=E.loadDocument(table,{selectable:true}),box=t.rootBox.children[0];
E.layoutDocument(t,420,measure);const h=box.h;
assert(box.children[2].outerH>=box.children[3].outerH+box.children[4].outerH);
E.layoutDocument(t,55,measure);assert(box.grid.cards && box.grid.cardRects.length===4);
E.layoutDocument(t,420,measure);assert.equal(box.h,h);
assert.deepEqual(E.tableWidths([10,20],[30,60],60),[20,40]);
const scroll=E.loadDocument(table.replace('table-narrow:cards',''),{selectable:true});
E.layoutDocument(scroll,55,measure);assert(E.paintDocument(scroll).some(c=>c.t==='tableBar' && c.range>0));
// Exact decimal steps: 0.001/5 is exactly 2e-4 and must choose a 2-unit step in every runtime.
const tickText=(lo,hi)=>C.layout({type:'bar',categories:['a','b'],series:[{name:'s',values:[lo,hi]}],width:400,height:240},measure)
  .commands.filter(c=>c.t==='text').map(c=>c.text).filter((t,i,a)=>i>=a.indexOf('0')).slice(0,6);
assert.deepEqual(tickText(0,0.001),['0','0.0002','0.0004','0.0006','0.0008','0.0010']);
assert.deepEqual(tickText(0,1000),['0','200','400','600','800','1000']);
assert(!/Math\.(log|pow|exp)\b/.test(require('fs').readFileSync(require('path').join(__dirname,'../engine/urtzi-chart.js'),'utf8').replace(/\/\/.*$/mg,'')));
console.log('PASS chart types, ticks, missing/negative data, grouping, source offsets, span geometry, narrow cards, scroll and resize');
