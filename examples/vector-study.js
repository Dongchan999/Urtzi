'use strict';
// The browser paints the same document through Urtzi's display list.
const E=window.UrtziEngine, host=document.body;
const source='<body style="margin:0;font-family:Malgun Gothic">'+document.querySelector('article').outerHTML+'</body>';
const label=document.createElement('label'), picker=document.createElement('input');
picker.type='file';picker.accept='.svg,.html,.htm';
label.append('SVG 또는 HTML 열기　',picker);
const canvas=document.createElement('canvas'), status=document.createElement('p');
canvas.style.display='block';canvas.style.marginTop='12px';
host.replaceChildren(label,canvas,status);status.setAttribute('role','status');
const measure=E.canvasMeasurer();
let doc,images,generation=0;
function render() {
  if (!doc) return;
  const w=Math.max(1,Math.min(760,host.clientWidth-32)),dpr=window.devicePixelRatio || 1;
  E.layoutDocument(doc,w,measure);
  const h=Math.max(1,doc.height);
  canvas.width=Math.ceil(w*dpr);canvas.height=Math.ceil(h*dpr);
  canvas.style.width=w+'px';canvas.style.height=h+'px';
  E.drawList(canvas.getContext('2d'),E.paintDocument(doc),dpr,{images});
}
async function openDocument(text,revision) {
  const next=E.loadDocument(text), resources=await E.loadImages(next);
  if (revision!==generation) return;
  doc=next;images=resources;status.textContent=next.warnings.join(' · ');render();
}
picker.onchange=async()=>{
  const file=picker.files[0];if (!file) return;
  const revision=++generation;
  try {await openDocument(await file.text(),revision);}
  catch(error) {if (revision===generation) status.textContent=String(error);}
};
window.addEventListener('resize',render);
openDocument(source,++generation);
