/* Same fixture for a browser, Node.js and a JSRT host. Returns ASCII so that
   runner-side SHA-256 uses the same byte encoding everywhere. */
function geometryFixture(E) {
  'use strict';
  var records=[], bytes=new ArrayBuffer(8), v=new DataView(bytes);
  function number(x) {
    if(!isFinite(x)) throw Error('Invalid geometry');
    v.setFloat64(0,x,false);
    return ('00000000'+v.getUint32(0,false).toString(16)).slice(-8)+
           ('00000000'+v.getUint32(4,false).toString(16)).slice(-8);
  }
  function record(layout) {
    records.push(number(layout.height));
    layout.items.forEach(function(it) {
      records.push([it.id,it.band,number(it.x),number(it.y),number(it.w),number(it.h)].join('/'));
    });
  }
  function measure(font,word) {return Array.from(word).length*7.125;}
  // Expected strings and offsets complement the independently pinned geometry hash.
  function checkWrap(raw, literal, width, expected, reuse) {
    var cs={fontFamily:'test',fontSize:1,fontWeight:400,lineHeight:1,textAlign:'left'};
    var box=reuse || {cs:cs,literal:literal,inlines:[{text:raw,cs:cs,offset:9}]};
    E.internals.layoutText(box,width,wrapMeasure);
    var text=box.lines.map(function(line) {
      if(line.w>width && width>0) throw Error('Unexpected wrap width '+raw+' '+line.w);
      return line.frags.map(function(f) {
        var source=literal ? raw : raw.replace(/[ \t\r\n\f]+/g,' ');
        if(source.slice(f.offset-9,f.offset-9+f.text.length)!==f.text) throw Error('Bad UTF-16 offset: '+raw);
        return f.text;
      }).join('');
    });
    if(JSON.stringify(text)!==JSON.stringify(expected)) throw Error('Wrap '+raw+' at '+width+': '+JSON.stringify(text));
    return box;
  }
  function wrapMeasure(font,s){return wrapMeasure.clusters(s).length;}
  wrapMeasure.clusters=function(s){return s.match(/e\u0301|[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]/g) || [];};
  var reused=checkWrap('abcd  e',true,4,['abcd','e']);
  checkWrap('abcd  e',true,7,['abcd  e'],reused);
  checkWrap('abcd  e',true,4,['abcd','e'],reused);
  checkWrap('abcd  ',true,4,['abcd']);
  checkWrap('  ab c',true,4,['  ab','c']);
  checkWrap('\tab',true,4,['\tab']);
  checkWrap('a  b',false,4,['a b']);
  [true,false].forEach(function(literal) {
    '/-._?&='.split('').forEach(function(sep) {
      checkWrap('ab'+sep+'cdefgh',literal,5,['ab'+sep,'cdefg','h']);
    });
    checkWrap('ab/cd.efghi',literal,7,['ab/cd.','efghi']);
    checkWrap('ab/e\u0301😀xyz',literal,5,['ab/','e\u0301😀xyz']);
    checkWrap('abcdefghijk',literal,4,['abcd','efgh','ijk']);
    checkWrap('a-b/cdefgh',literal,6,['a-b/','cdefgh']);
  });
  ['deep','solve','settle'].forEach(function(insert){
    [false,true].forEach(function(explore){
      var options={width:511.5, gap:9.25, bandSize:7, kinPull:1.25, insert:insert, explore:explore,
        css:'.card{want:158px;padding:4px}',measure:measure};
      var feed=E.createFeed(options);
      for(var i=0;i<18;i++) {
        var card={id:i,html:'<p>'+Array(2+(i*5)%8).join('narrow text ')+'end</p>'};
        if(i%4) card.kin=i%3 ? 'a' : 'b';
        feed.push(card); record(feed.layout());
      }
      [3,9,1].forEach(function(id){ feed.remove(id); record(feed.layout()); });
      var clone=E.createFeed(options).load(JSON.parse(JSON.stringify(feed.save())));
      record(clone.layout()); clone.compact(); record(clone.layout());
    });
  });
  var doc=E.loadDocument('<style>.f{layout:field;gap:7.25px;kin-pull:1}.k{want:123px;kin:a}</style><main class="f"><p class="k">west-east 한글</p><p>small</p><p class="k">blue</p></main>');
  [800,320,511.5,800].forEach(function(w) {
    E.layoutDocument(doc,w,measure,{budget:0});
    for(var i=0;i<5000;i++){if(E.solveStep(doc,{budget:19}).converged) break;}
    if(i===5000) throw Error('Solver did not converge');
    E.layoutDocument(doc,w,measure,{budget:0});
    var commands=E.paintDocument(doc);
    commands.forEach(function(c){
      if(c.t==='text' && ('offset' in c || 'lineHeight' in c)) throw Error('default paint API changed');
      records.push(c.t,number(c.x||0),number(c.y||0),number(c.w||0),number(c.h||0));
    });
  });
  [
    ['margin:0',true], ['margin:0 auto',true],
    ['margin:0; margin-right:auto',false], ['margin:auto; margin-left:0',false]
  ].forEach(function(test) {
    var d=E.loadDocument('<body style="max-width:760px;padding:40px;'+test[0]+'"><main style="max-width:240px;margin:0 auto"><p>margin</p></main></body>');
    [1902,1054,320,1902].forEach(function(width) {
      E.layoutDocument(d,width,measure,{budget:0,readingWidth:760});
      var body=d.rootBox, child=body.children[0], outer=Math.min(width,760);
      var left=test[1] ? (width-outer)/2 : 0;
      if(body.x!==left || body.w!==outer || child.x!==40+(outer-80-child.w)/2)
        throw Error('Horizontal margin regression: '+test[0]+' at '+width);
      var text=E.paintDocument(d).filter(function(cmd){return cmd.t==='text';})[0];
      records.push(test[0],number(width),number(body.x),number(body.w),number(child.x),number(child.w),number(text.x),number(text.y));
    });
  });
  return records.join('\n');
}

