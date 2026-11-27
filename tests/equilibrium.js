function equilibriumFixture(E, K) {
  'use strict';
  function check(pass, msg) { if (!pass) throw new Error(msg); }
  const measure = (font,s) => Array.from(s).length;
  function lines(doc) {
    const out = [];
    for (const box of E.walkBoxes(doc.rootBox)) {
      if (box.kind !== 'text') continue;
      for (const line of box.lines) {
        for (const f of line.frags) check(doc.plainText.slice(f.offset,f.offset+f.text.length) === f.text,'source offset');
        out.push(line.frags.map(f=>f.text).join(''));
      }
    }
    return out;
  }
  const doc = E.loadDocument('<body style="margin:0"><p style="margin:0;text-wrap:balance">one two th<strong>ree</strong> four five<br>next line</p></body>',{selectable:true});
  E.layoutDocument(doc,12,measure);
  const first = lines(doc);
  check(first.join('|')==='one two|three|four five|next line','balanced paragraph or forced break');
  E.layoutDocument(doc,5,measure); lines(doc);
  E.layoutDocument(doc,12,measure); check(lines(doc).join('|')===first.join('|'),'width round trip');
  const korean=E.loadDocument('<body style="margin:0"><p style="margin:0;text-wrap:balance">가나다라마는 기록</p></body>',{selectable:true});
  E.layoutDocument(korean,5,measure);
  const split=lines(korean);
  check(!split.some(s=>/^는(?: |$)/.test(s)) && split.join('').replace(/ /g,'')==='가나다라마는기록','long Korean word and particle');
  const m = s=>Array.from(s).length;
  const dialogue = E.balanceSubtitle('문이 열리고, 고양이가 들어왔다',12,m,{twoLines:true});
  check(dialogue.fits && dialogue.lines[0]==='문이 열리고,','subtitle phrase');
  const particle = E.balanceSubtitle('사진 한 장 을 남겼다',10,m,{twoLines:true});
  check(!/^을 /.test(particle.lines[1]),'particle break');
  check(!E.balanceSubtitle('한 줄\n두 줄\n세 줄',12,m).fits,'explicit subtitle lines');
  check(!E.balanceSubtitle('abcdef ghijkl',3,m).fits,'infeasible subtitle');

  const notes = E.loadDocument('<body style="margin:0"><section style="layout:references;gap:10px">'+
    '<p id="a">alpha</p><p id="b">beta</p><aside data-for="b" id="n2" style="height:76px">note two</aside>'+
    '<aside data-for="a" id="n1" style="height:76px">note one</aside><aside data-for="missing">unbound</aside></section></body>',{selectable:true});
  const section = notes.rootBox.children[0], [a,b,n2,n1,other] = section.children;
  const plain = notes.plainText, geometry = [];
  for (const w of [760,320,1400,760]) {
    E.layoutDocument(notes,w,measure,{readingWidth:760});
    check(a.y < b.y && plain === notes.plainText && plain.indexOf('note two')<plain.indexOf('note one'),'reading order');
    if (w === 320) check(n1.x === a.x && a.y < n1.y && n1.y+n1.h<=b.y && n2.y+n2.h<=other.y,'inline notes');
    else check(n1.x>=a.x+a.w && n1.y+n1.h+10<=n2.y && n2.y+n2.h<=section.h,'rail');
    if (w===1400) check(a.w===760 && n1.x>=760 && notes.rootBox.x+n1.x+n1.w<=w,'outer margin');
    geometry.push([a.w,b.y,n1.x,n1.y,n2.x,n2.y,section.h]); lines(notes);
  }
  check(JSON.stringify(geometry[0])===JSON.stringify(geometry[3]),'rail round trip');

  const input = [];
  for(let i=0;i<8;i++) input.push({id:String(i),w:80,h:50+(i%3)*7,kin:i%2?'a':'b'});
  const base=E.layoutBoard(input,290);
  const update=input.concat([{id:'9',w:80,h:65,kin:'a'}]);
  const loose=E.layoutBoard(update,300,{previous:base.items,inertia:0});
  const stable=E.layoutBoard(update,300,{previous:base.items,inertia:2});
  check(stable.moved<loose.moved && loose.shared===8,'inertia comparison');
  const opt={pins:{'2':{x:40,y:35},'3':{x:40,y:35}},previous:stable.items,gap:12};
  const board=E.layoutBoard(update,300,opt);
  for (let i=0;i<board.items.length;i++) {
    const v=board.items[i]; check(v.x>=0 && v.x+v.w<=300 && v.y>=0,'board bounds');
    for(const q of board.items.slice(0,i)) check(v.x>=q.x+q.w+12 || q.x>=v.x+v.w+12 || v.y>=q.y+q.h+12 || q.y>=v.y+v.h+12,'collision');
  }
  check(board.items[2].x===40 && board.items[2].y===35 && board.items[3].y>=35+board.items[2].h+12,'pin conflict');
  check(board.explain('2').pinned && board.explain('2').links.some(l=>l.type==='attract'),'board explanation');
  const pair=E.layoutBoard([{id:'a',w:20,h:10,kin:'x',avoids:['y']},{id:'b',w:20,h:10,kin:'y'}],65,
    {pins:{a:{x:0,y:0},b:{x:32,y:0}},gap:12,pull:1});
  check(pair.explain('a').links.some(l=>l.type==='repel' && l.cost===12),'repulsion cost');
  const field=E.loadDocument('<section id="board" style="layout:interactive-field"><div id="p" style="want:60px">A</div><div id="q">B</div></section>');
  E.layoutDocument(field,400,measure,{fields:{board:{pins:{p:{x:10,y:50}}}}});
  const scene=field.rootBox.children[0].field;
  check(scene.interactive.items[0].y===50 && scene.items[0].box.y===scene.y0+50,'document integration');
  const texts=[{id:'a',text:'종이 표본의 결'},{id:'b',text:'종이 표본 기록'},{id:'z',text:'밤하늘의 별빛'},{id:'u',kin:'수동',text:'하늘 구름'}];
  const kin=K.inferKin(texts), reversed=K.inferKin(texts.slice().reverse()).reverse();
  check(kin[0].kin && kin[0].kin===kin[1].kin && !kin[2].kin && kin[3].kin==='수동','kin inference');
  check(JSON.stringify(kin)===JSON.stringify(reversed) && !texts[0].kin,'deterministic preprocessing');
  return JSON.stringify([first,split,dialogue,particle,geometry,loose.moved,stable.moved,board.items,board.explain('2'),kin])
    .replace(/[^\x20-\x7e]/g,c=>'\\u'+('0000'+c.charCodeAt(0).toString(16)).slice(-4));
}
