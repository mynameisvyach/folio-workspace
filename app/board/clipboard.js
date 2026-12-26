const editable=e=>setupSession||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)||e.target.isContentEditable||document.querySelector('dialog[open]');
function copied(){
 if(!doc)return [];
 const objects=new Map(doc.items.map(item=>[item.id,item]));
 const omitted=new Set(doc.items.filter(item=>!selected.has(item.id)).map(item=>item.id));
 return doc.items.filter(item=>selected.has(item.id)).map(item=>item.connection?detachedArrow(item,omitted,objects):item);
}
for(const type of ['copy','cut'])document.addEventListener(type,e=>{if(editable(e)||!doc)return;const items=copied();if(!items.length)return;e.preventDefault();const text='FOLIO-BOARD:'+JSON.stringify(items);e.clipboardData.setData('text/plain',text);if(type==='cut')$('#delete').click()});
async function pasteItems(items,target=doc){
 if(doc!==target||!target||target.draft||target.kind==='notes'||target.readOnly||!items.length)return;
 if(basePaper()&&!paperAreas().length)return;
 const clone=JSON.parse(JSON.stringify(items));
 const objects=new Map(clone.filter(o=>o.id).map(o=>[o.id,o]));
 const bounds=G.union(clone.map(o=>o.connection?connectionBounds(o,connectionPath(o,objects)):G.transformBounds(itemBounds(o),o.matrix||G.I)));
 const viewport=sheet.getBoundingClientRect();
 const center=confinedPoint(point({clientX:viewport.left+sheet.clientWidth/2,clientY:viewport.top+sheet.clientHeight/2}));
 const transform=G.translate(center[0]-(bounds.x+bounds.w/2),center[1]-(bounds.y+bounds.h/2));
 const ids=new Map([...objects.keys()].map(id=>[id,crypto.randomUUID()]));
 for(const item of clone){
  if(item.connection)item.connection={...item.connection,from:ids.get(item.connection.from)||null,to:ids.get(item.connection.to)||null,
   fromSide:ids.has(item.connection.from)?item.connection.fromSide:null,toSide:ids.has(item.connection.to)?item.connection.toSide:null};
  delete item.frozen;
  delete item.locked;
  delete item.pdfPage;
  item.id=ids.get(item.id)||crypto.randomUUID();
  item.matrix=G.multiply(transform,item.matrix||G.I);
 }
 await api('board-validate',{...target,items:clone});
 if(doc!==target||target.readOnly)return;
 history();
 target.items.push(...clone);
 tool='select';
 selected=new Set(clone.map(item=>item.id));
 draw();
 changed();
}
function itemBounds(o){
 if(o.markdown||o.frame){
  const content=plainObjectBounds(o);
  return frameGeometry(o,content)||content;
 }
 return primitiveBounds(o);
}
function primitiveBounds(o){let b;
 if(o.type==='stroke')b=G.fromPoints(o.points);
 else if(o.type==='text'){const size=o.size||24,lines=String(o.text||'').split('\n');b={x:o.x,y:o.y-size,w:Math.max(1,...lines.map(line=>line.length))*size,h:size*(1+(lines.length-1)*1.3)}}
 else b={x:Math.min(o.x,o.x+(o.w||0)),y:Math.min(o.y,o.y+(o.h||0)),w:Math.abs(o.w||0),h:Math.abs(o.h||0)};
 const pad=o.type==='image'||o.type==='text'?0:(o.width||3)*(o.type==='arrow'?4:.5);return{x:b.x-pad,y:b.y-pad,w:b.w+pad*2,h:b.h+pad*2};
}
document.addEventListener('paste',async e=>{if(editable(e)||!doc||doc.draft||doc.kind==='notes'||doc.readOnly)return;const target=doc;try{const files=[...(e.clipboardData?.items||[])].filter(i=>i.type.startsWith('image/'));const text=e.clipboardData?.getData('text/plain')||'';if(files.length){e.preventDefault();for(const item of files){const file=item.getAsFile();if(file.size>32*1024**2)throw Error('Изображение больше 32 МБ');const src=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(file)});const img=new Image();img.src=src;await img.decode();const w=Math.min(800,img.naturalWidth);await pasteItems([{type:'image',x:0,y:0,w,h:w*img.naturalHeight/img.naturalWidth,src}],target)}}else if(text.startsWith('FOLIO-BOARD:')){e.preventDefault();await pasteItems(JSON.parse(text.slice(12)))}else if(text){e.preventDefault();await pasteItems([{type:'text',x:0,y:0,text,color:colorFor('text'),size:24}])}}catch(err){void FolioDialog.notice(err.message,'Не удалось вставить')}});
window.addEventListener('keydown',e=>{if(editable(e)||!doc)return;if((e.ctrlKey||e.metaKey)&&e.code==='KeyD'){e.preventDefault();pasteItems(copied()).catch(err=>FolioDialog.notice(err.message,'Не удалось дублировать'))}});
