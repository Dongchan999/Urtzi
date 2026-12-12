// DOCX page geometry is in twips. Keep text size readable as the sheet narrows.
var wordPages = (function (engine) {
  'use strict';
  function open(sections) {
    let sourceId=-1;
    for(const sec of sections){
      const expanded=[];
      for(const row of sec.paragraphs){
        expanded.push(row);
        const media=(row.visuals||[]).concat(...(row.cells||[]).map(c=>c.visuals||[]));
        for(const v of media)if(v.chart){
          const d=v.chart,id=sourceId--;
          const matrix=[['항목'].concat(d.series.map(s=>s.name))].concat(d.categories.map((c,i)=>[c].concat(d.series.map(s=>s.values[i]===null?'':String(s.values[i])))));
          for(const values of matrix)expanded.push({text:values.join('\t'),table:id,
            cells:values.map(text=>({text,span:1,edges:[0,1,2,3].map(()=>({size:1,color:'#cbd4d1'}))}))});
        }
      }
      sec.paragraphs=expanded;
    }
    const rows = [];
    let offset = 0;
    const tables={};
    for (const section of sections) for (const row of section.paragraphs) {
      if(row.cells) {
        const table=tables[row.table] || (tables[row.table]={grid:row.grid || [],columns:0,above:{},rows:[]});
        table.rows.push(row);
        let col=0, above={};
        for(const cell of row.cells) {
          if(cell.merge==='continue' && table.above[col]) {
            cell.joinTop=true; table.above[col].joinBottom=true;
            cell.fill=cell.fill || table.above[col].fill;
          }
          if(cell.merge) above[col]=cell;
          col+=cell.span;
        }
        table.above=above; table.columns=Math.max(table.columns,col);
      }
      row.offset = offset;
      rows.push(row.text);
      offset += row.text.length + 1;
    }
    return {sections, tables, plainText:rows.join('\n')};
  }
  function stock(w,h) {
    const a = Math.round(Math.min(w,h)*25.4/1440), b = Math.round(Math.max(w,h)*25.4/1440);
    const known = [[210,297,'A4'],[148,210,'A5'],[297,420,'A3'],[216,279,'Letter'],[216,356,'Legal']];
    const found = known.find(s => Math.abs(s[0]-a)<=1 && Math.abs(s[1]-b)<=1);
    return found ? found[2] : Math.round(w*25.4/1440)+' × '+Math.round(h*25.4/1440)+' mm';
  }
  function layout(doc, viewport, measure) {
    const commands=[{t:'clear',color:'#e6e9e8'}];
    let section, page, bottom=0, number=0, y=0;
    function startPage() {
      const w=Math.max(360,Math.min(45500,section.width)), h=Math.max(360,Math.min(45500,section.height));
      const outer=Math.max(1,Math.min(w/15,viewport-16));
      const scale=outer/w, height=Math.max(48,h*scale), x=(viewport-outer)/2, top=bottom+16;
      const inset=(v,max)=>Math.max(0,Math.min(v*scale,max));
      const left=inset(section.left,outer*.38), right=inset(section.right,outer*.38);
      const head=inset(section.top,height*.38), foot=inset(section.bottom,height*.38);
      page={x:x+left, width:Math.max(1,outer-left-right), limit:top+height-foot, space:Math.max(24,height-foot-head), scale, used:false};
      y=top+head; bottom=top+height;
      commands.push({t:'rect',x,y:top,w:outer,h:height,sw:1,stroke:'#c3c9c7',fill:'#ffffff'});
      commands.push({t:'text',x:x+2,y:top-8,font:'400 10px Malgun Gothic',color:'#455754',
        text:stock(w,h)+' · '+(++number)});
    }
    function style(level) {
      const sizes=[16,32,26,22,20,18,17,16,15,14];
      const size=sizes[level] || 16;
      return {fontFamily:'Malgun Gothic',fontWeight:level ? 700 : 400,fontSize:size,
        lineHeight:Math.ceil(size*(level ? 1.4 : 1.55)),color:level ? '#183a38' : '#252b2b',textAlign:'left'};
    }
    function lines(text,offset,cs,width) {
      const box={cs,literal:true,inlines:[{text,offset,cs}]};
      engine.internals.layoutText(box,Math.max(1,width),measure);
      return box.lines;
    }
    function draw(f,x,cy,lh) {
      commands.push({t:'text',x,y:cy,text:f.text,width:f.w,offset:f.offset,font:f.font,color:f.color,lineHeight:lh});
    }
    // Interleave media and text without inserting decorative text into the copy buffer.
    function pieces(text,visuals,emit) {
      let at=0;
      for(const v of visuals || []) {
        if(v.at>at) emit(text.slice(at,v.at),at,null);
        emit('',v.at,v); at=v.at;
      }
      if(at<text.length || !(visuals && visuals.length)) emit(text.slice(at),at,null);
    }
    function mediaBox(v,width) {
      const w=v.available ? v.width : 180, h=v.available ? v.height : 26;
      const k=Math.min(1,width/Math.max(1,w),Math.max(20,page.space-30)/Math.max(1,h));
      const chart=v.chart && UrtziChart.layout(Object.assign({},v.chart,{width:Math.max(1,w*k),height:Math.max(1,h*k)}),measure);
      return {w:w*k,h:chart?chart.height:h*k,v,chart};
    }
    function drawMedia(item,x,top) {
      const v=item.v;
      if(item.chart)for(const c of item.chart.commands)commands.push(engine.translateCommand(c,x,top));
      else if(v.available) commands.push({t:'image',ref:v.key,x,y:top,w:item.w,h:item.h});
      else commands.push({t:'text',x,y:top+item.h/2,text:'['+v.alt+']',font:'400 12px Malgun Gothic',color:'#596967'});
    }
    function placeTable(row) {
      const table=doc.tables[row.table], xs=[0];
      if(!table.metrics){
        const min=Array(table.columns).fill(10),max=min.slice(),font='400 14px Malgun Gothic';
        for(const r of table.rows){let col=0;for(const c of r.cells){
          const words=c.text.split(/\s+/),lines=c.text.split('\n');
          for(const pair of [[words,min],[lines,max]]){
            const required=pair[0].reduce((v,t)=>Math.max(v,measure(font,t)),0)+10;
            const target=pair[1],sum=target.slice(col,col+c.span).reduce((a,b)=>a+b,0);
            for(let j=col;j<col+c.span;j++)target[j]+=Math.max(0,required-sum)/c.span;
          }
          col+=c.span;
        }}
        table.metrics={min,max};
      }
      const min=table.metrics.min.map((v,i)=>Math.max(v,table.grid[i]?Math.max(58,Math.min(900,table.grid[i]/15)):0));
      for(const w of engine.tableWidths(min,table.metrics.max,page.width))xs.push(xs[xs.length-1]+w);
      const total=xs[xs.length-1], range=Math.max(0,total-page.width);
      const cs=style(0); cs.fontSize=14; cs.lineHeight=21;
      let col=0, offset=row.offset;
      const cells=row.cells.map(cell=>{
        const left=xs[col]; col+=cell.span;
        const width=xs[col]-left, items=[];
        pieces(cell.text,cell.visuals,(s,at,v)=>{
          if(v) {items.push(mediaBox(v,width-10)); return;}
          for(const part of s.split('\n')) {
            for(const ln of lines(part,offset+at,cs,width-10)) items.push({ln,h:ln.lh});
            at+=part.length+1;
          }
        });
        offset+=cell.text.length+1;
        const align=cell.align || (/^[\s(+-]*[\d,.]+[%)]*\s*$/.test(cell.text) ? 'right' : 'left');
        return {cell,left,width,items,align};
      });
      const count=Math.max(1,...cells.map(c=>c.items.length)), heights=[];
      for(let i=0;i<count;i++) heights.push(Math.max(1,...cells.map(c=>c.items[i] ? c.items[i].h : 0)));
      const controls=range>0 ? 15 : 0;
      function bar() {
        if(range && page.table!==row.table) {
          commands.push({t:'tableBar',table:row.table,x:page.x,y,w:page.width,h:13,range});
          y+=controls;
        }
        page.table=row.table;
      }
      const rowHeight=heights.reduce((a,b)=>a+b,8);
      if(page.used && y+rowHeight+(page.table===row.table ? 0 : controls)>page.limit &&
        rowHeight+controls<=page.space) startPage();
      let first=0;
      while(first<count) {
        if(page.used && y+heights[first]+8+(page.table===row.table ? 0 : controls)>page.limit) startPage();
        bar();
        let end=first+1,h=heights[first]+8;
        while(end<count && y+h+heights[end]<=page.limit) h+=heights[end++];
        const begin=commands.length;
        for(const c of cells) {
          const x=page.x+c.left, cell=c.cell;
          commands.push({t:'rect',x,y,w:c.width,h,fill:cell.fill || '#ffffff'});
          const edges=cell.edges;
          for(let i=0;i<4;i++) {
            const e=edges[i];
            if(!e.size || (i===0 && (cell.joinTop || first>0)) || (i===2 && (cell.joinBottom || end<count))) continue;
            const vert=i===1 || i===3;
            commands.push({t:'rect',x:x+(i===1 ? c.width-e.size : 0),y:y+(i===2 ? h-e.size : 0),
              w:vert ? e.size : c.width,h:vert ? h : e.size,fill:e.color});
          }
          let ty=y+4;
          for(let i=first;i<end;i++) {
            const item=c.items[i];
            if(item && item.v) drawMedia(item,x+5,ty);
            else if(item) {
              const ln=item.ln, left=c.align==='right' || c.align==='end' ? c.width-5-ln.w :
                c.align==='center' ? (c.width-ln.w)/2 : 5;
              for(const f of ln.frags) draw(f,x+left+f.x,ty+ln.lh/2,ln.lh);
            }
            ty+=heights[i];
          }
        }
        if(range) for(let i=begin;i<commands.length;i++) {
          const c=commands[i]; c.table=row.table;c.clipX=page.x;c.clipW=page.width;c.range=range;
        }
        y+=h; page.used=true; first=end;
      }
    }
    function place(text,offset,row,cs) {
      const indent=Math.min(Math.max(0,row.toc-1)*14,page.width*.2);
      const available=page.width-indent;
      const lastTab=text.lastIndexOf('\t');
      const aligned=lastTab>=0 && (row.toc>0 || row.tab>=0) && text.slice(lastTab+1).trim().length>0;
      let label=text, numberRun=null, width=available, edge=available;
      if(aligned) {
        const tail=text.slice(lastTab+1), font=cs.fontWeight+' '+cs.fontSize+'px '+cs.fontFamily;
        const nw=measure(font,tail);
        edge=row.tab>0 ? Math.min(available,row.tab*page.scale-indent) : available;
        // If the stop precedes the text, use the remaining reading column.
        if(edge<nw+18) edge=available;
        if(nw+10<edge) {
          label=text.slice(0,lastTab); width=edge-nw-10;
          numberRun={text:tail,offset:offset+lastTab+1,w:nw,font,color:cs.color};
        }
      }
      const wrapped=lines(label,offset,cs,width);
      for(let i=0;i<wrapped.length;i++) {
        const line=wrapped[i];
        if(page.used && y+line.lh>page.limit) startPage();
        const x=page.x+indent, cy=y+line.lh/2;
        for(const f of line.frags) draw(f,x+f.x,cy,line.lh);
        if(numberRun && i===wrapped.length-1) {
          const nx=x+edge-numberRun.w;
          const x1=x+line.w+3, x2=nx-3;
          if(row.leader && row.leader!=='none' && x2>x1)
            commands.push({t:'leader',x1,x2,y:cy+cs.fontSize*.3,color:'#72817e',pattern:row.leader});
          draw(numberRun,nx,cy,line.lh);
        }
        y+=line.lh; page.used=true;
      }
    }
    for(const current of doc.sections) {
      const previous=section; section=current;
      if(!page || current.start!=='continuous' || ['width','height','top','bottom','left','right'].some(k=>previous[k]!==current[k])) {
        startPage();
        if((current.start==='evenPage' && number%2===1) || (current.start==='oddPage' && number%2===0)) startPage();
      }
      for(const row of current.paragraphs) {
        if(row.cells) {placeTable(row);continue;}
        const cs=style(row.heading);
        if(row.pageBefore && page.used) startPage();
        if(row.heading && page.used) y+=Math.round(cs.fontSize*.45);
        let bi=0;
        pieces(row.text,row.visuals,(part,pos,v)=>{
          if(v) {
            const item=mediaBox(v,page.width);
            if(page.used && y+item.h>page.limit) startPage();
            drawMedia(item,page.x,y); y+=item.h+4; page.used=true;
          } else for(const piece of part.split('\n')) {
            if(bi<row.breaks.length && row.breaks[bi]===pos-1) {startPage(); bi++;}
            place(piece,row.offset+pos,row,cs); pos+=piece.length+1;
          }
        });
        if(row.heading) y+=4;
      }
    }
    doc.height=Math.ceil(bottom+16);
    return commands;
  }
  const api={open,layout};
  // The command line and Urtzi.exe --mcp read the same rows (cli/urtzi.js), so a character
  // address in a Word file means the same text for the app and for an AI (docs/ADDRESS.md).
  if(typeof module==='object' && module && module.exports)module.exports=api;
  return api;
})(typeof UrtziEngine!=='undefined' ? UrtziEngine : null);
