// Optional renderer. The source table belongs to the caller.
(function(root){
  'use strict';
  const colors=['#266b61','#b25b42','#4666a2','#9b7024','#795689','#4e7742','#a24869','#5d646b'];
  const font='400 12px Malgun Gothic';
  // Decimal powers are found with exact integer powers and single IEEE operations only;
  // Math.log and Math.pow are not required to round the same way in every JS engine.
  function pow10(n) { let v=1; for(let i=0;i<n;i++) v*=10; return v; }   // exact up to 1e22
  function decade(x) {            // floor(log10(x)) for finite x>0, without Math.log
    let p=0;
    if(x>=1) while(p<308 && x>=pow10(p+1)) p++;
    else while(p>-323 && x*pow10(-p)<1) p--;
    return p;
  }
  function scaleBy(x,p) { return p>=0 ? x/pow10(p) : x*pow10(-p); }
  function ticks(low,high,count) {
    const ideal=Math.max(1e-300,(high-low || 1)/count), power=decade(ideal);
    let unit=1,exp=power;
    const scaled=scaleBy(ideal,power);
    if(scaled>5) exp++; else if(scaled>2) unit=5; else if(scaled>1) unit=2;
    const step=exp>=0 ? unit*pow10(exp) : unit/pow10(-exp);
    const first=Math.floor(low/step+1e-12),last=Math.max(first+1,Math.ceil(high/step-1e-12));
    function label(integer) {
      const sign=integer<0?'-':'',digits=String(Math.abs(integer));
      if(!integer)return '0';
      if(exp>=0)return sign+digits+'0'.repeat(exp);
      const padded='0'.repeat(Math.max(0,1-exp-digits.length))+digits;
      return sign+padded.slice(0,exp)+'.'+padded.slice(exp);
    }
    const out=[];
    for(let i=first;i<=last;i++)out.push({value:i*step,label:label(i*unit)});
    return out;
  }
  function layout(spec,measure) {
    const W=Number(spec.width),H=Number(spec.height), cats=spec.categories,raw=spec.series;
    if(!(W>0 && H>0 && isFinite(W) && isFinite(H)) || !Array.isArray(cats) || !cats.length || !raw.length ||
      ['line','bar','stackedBar','barLine'].indexOf(spec.type)<0) throw Error('차트 입력을 확인하세요');
    function kind(s,i){return spec.type==='line' || (spec.type==='barLine' && (s.type==='line' || (!s.type && i===raw.length-1)))?'line':'bar';}
    const series=raw.map((s,i)=>{
      if(!Array.isArray(s.values) || s.values.length!==cats.length || s.values.some(v=>v!==null && (typeof v!=='number'||!isFinite(v)||Math.abs(v)>1e100)))throw Error('차트 값 범위');
      return {name:String(s.name),values:s.values,type:kind(s,i)};
    });
    if(series.length>8){
      const rest=series.splice(7);
      series.push({name:'기타',type:rest.every(s=>s.type==='line')?'line':'bar',values:cats.map((_,i)=>{
        const vs=rest.map(s=>s.values[i]).filter(v=>v!==null);return vs.length?vs.reduce((a,b)=>a+b,0):null;
      })});
    }
    const commands=[],hits=[],occupied=[],segments=[];
    const width=t=>measure(font,t);
    function shorten(t,w){
      if(width(t)<=w)return t;
      let s='';for(const ch of Array.from(t)){if(width(s+ch+'…')>w)break;s+=ch;}
      return width('…')<=w?s+'…':'';
    }
    function text(t,x,y,color){commands.push({t:'text',text:t,x,y,font,color:color||'#263c39'});}
    function path(d,stroke,sw,dash){commands.push({t:'path',d,stroke,sw,dash:dash||[],fill:null});}
    const legend=series.map((s,i)=>{
      const title=shorten((i+1)+' '+s.name,Math.max(1,W-28));
      return {title,w:Math.min(W,width(title)+26),h:18,anchor:'left'};
    });
    const gravity=root.UrtziEngine && root.UrtziEngine.internals.settleGravity;
    if(gravity)gravity(legend,W,0,true);
    else {let x=0,y=0;for(const b of legend){if(x && x+b.w>W){x=0;y+=18;}b.x=x;b.y=y;x+=b.w;}}
    const heading=spec.title?20:0;
    if(heading)text(shorten(String(spec.title),W-8),4,9);
    legend.forEach((b,i)=>{
      const lx=b.x+3,ly=b.y+10+heading;
      path([['M',lx,ly],['L',lx+12,ly]],colors[i],3,series[i].type==='line'?[4,2]:[]);
      text(b.title,lx+15,ly);
    });
    const top=Math.max.apply(null,legend.map(b=>b.y+b.h))+10+heading,height=Math.max(H,top+96),bottom=height-26;
    let lo=0,hi=0;
    cats.forEach((_,i)=>{let p=0,n=0;series.forEach(s=>{const v=s.values[i]||0;
      if((spec.type==='stackedBar'||spec.stacked) && s.type==='bar'){p+=Math.max(0,v);n+=Math.min(0,v);}else{hi=Math.max(hi,v);lo=Math.min(lo,v);}
    });hi=Math.max(hi,p);lo=Math.min(lo,n);});
    const axis=ticks(lo,hi||(!lo?1:0),Math.max(2,Math.min(8,Math.floor((bottom-top)/36))));
    const left=Math.min(W*.45,Math.max.apply(null,axis.map(t=>width(t.label)))+8),right=Math.max(left+1,W-5);
    const y=v=>bottom-(bottom-top)*(v-axis[0].value)/(axis[axis.length-1].value-axis[0].value);
    axis.forEach(t=>{text(t.label,Math.max(0,left-5-width(t.label)),y(t.value));path([['M',left,y(t.value)],['L',right,y(t.value)]],'#cbd4d1',1);});
    const slot=(right-left)/cats.length, bars=series.filter(s=>s.type==='bar').length;
    const positive=cats.map(()=>0),negative=cats.map(()=>0);
    let barIndex=0;
    series.forEach((s,j)=>{
      let prev=null;
      s.values.forEach((v,i)=>{
        if(v===null){prev=null;return;}
        const center=left+(i+.5)*slot,stack=(spec.type==='stackedBar'||spec.stacked) && s.type==='bar',acc=v>=0?positive:negative;
        const start=stack?acc[i]:0,end=start+v;
        let x=center,yy=y(end),w=6,h=6;
        if(s.type==='line'){
          if(prev){path([['M',prev.x,prev.y],['L',x,yy]],colors[j],2,[4+j,2]);segments.push([prev.x,prev.y,x,yy]);}
          commands.push({t:'arc',cx:x,cy:yy,r:3,a0:0,a1:2*Math.PI,fill:colors[j]});prev={x,y:yy};
        }else{
          w=slot*.76/(stack?1:bars);x=center-slot*.38+w*((stack?0:barIndex)+.5);h=Math.abs(y(start)-yy);
          commands.push({t:'rect',x:x-w/2,y:Math.min(y(start),yy),w,h,fill:colors[j]});if(stack)acc[i]=end;
        }
        hits.push({series:j,category:i,name:s.name,value:v,x:x-w/2,y:s.type==='line'?yy-3:Math.min(yy,y(start)),w,h,labelX:x,labelY:yy});
      });if(s.type==='bar')barIndex++;
    });
    let last=-Infinity;
    cats.forEach((c,i)=>{const x=left+(i+.5)*slot,t=shorten(String(c),Math.max(32,slot-3)),w=width(t);
      if(x-w/2>last+2 && x+w/2<=W){text(t,x-w/2,bottom+14);last=x+w/2;}});
    const candidates=[];
    const stride=Math.max(1,Math.ceil(hits.length/Math.max(16,Math.min(160,Math.floor(W/3)))));
    for(let index=0;index<hits.length;index+=stride){
      const hit=hits[index];
      const t=String(hit.value),w=width(t),x=Math.max(left,Math.min(right-w,hit.labelX-w/2));
      const poses=[];
      for(const shift of [-10,10,-24,24,-38,38]){
        const cy=hit.labelY+shift;
        if(cy-6<top || cy+6>bottom || x+w>right)continue;
        if(segments.some(a=>{
          const l=Math.max(x,Math.min(a[0],a[2])),r=Math.min(x+w,Math.max(a[0],a[2]));
          if(l>r)return false;
          const at=p=>a[1]+(a[3]-a[1])*(p-a[0])/(a[2]-a[0]||1);
          return Math.min(at(l),at(r))<=cy+6 && Math.max(at(l),at(r))>=cy-6;
        }))continue;
        poses.push({x,w,y:cy,t,cost:Math.abs(shift)});
      }
      candidates.push(poses);
    }
    // Discrete relaxation around fixed marks. A hidden label has a finite cost
    // so an earlier label can move to make room for another one.
    for(let pass=0;pass<4;pass++){
      let moved=false;
      for(let j=0;j<candidates.length;j++){
        const i=pass%2?candidates.length-1-j:j;
        const old=occupied[i];let best=null,score=100;
        for(const p of candidates[i]){
          let value=p.cost;
          for(let k=0;k<occupied.length;k++){
            const b=occupied[k];if(k!==i && b && p.x<b.x+b.w+2 && b.x<p.x+p.w+2 && Math.abs(p.y-b.y)<14)value+=200;
          }
          // Favor leaving viable positions for labels still hidden.
          for(let k=Math.max(0,i-6);k<Math.min(candidates.length,i+7);k++)
            if(k!==i && !occupied[k] && candidates[k].length && candidates[k].every(b=>p.x<b.x+b.w+2 && b.x<p.x+p.w+2 && Math.abs(p.y-b.y)<14))value+=20;
          if(value<score){best=p;score=value;}
        }
        occupied[i]=best;if(old!==best)moved=true;
      }
      if(!moved)break;
    }
    occupied.forEach(b=>{if(b)text(b.t,b.x,b.y);});
    return {commands,height,hits};
  }
  function tableView(box){
    const type=box.node.attrs['data-chart'],rows=box.grid.rows;
    if(['bar','line','stackedBar','barLine'].indexOf(type)<0 || rows.length<2 || rows[0].length<2)return null;
    const names=rows[0].slice(1),data=rows.slice(1);
    if(rows.some(row=>row.length!==names.length+1 || row.some(c=>c.span!==1||c.depth!==1)))return null;
    const categories=data.map(row=>row[0].cellText);
    const series=names.map((c,j)=>({name:c.cellText,type:c.node.attrs['data-series'],values:data.map(row=>{
      const s=row[j+1].cellText.trim();return s===''?null:Number(s);
    })}));
    if(series.some(s=>s.values.some(v=>v!==null && (!isFinite(v)||Math.abs(v)>1e100))))return null;
    return (width,measure)=>width>0?layout({width,height:260,type,categories,series},measure):null;
  }
  const api={layout,tableView};root.UrtziChart=api;
  if(typeof module!=='undefined' && module.exports)module.exports=api;
})(typeof window!=='undefined'?window:this);
