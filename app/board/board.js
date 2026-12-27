'use strict';
const $=s=>document.querySelector(s),NS='http://www.w3.org/2000/svg',G=BoardGeometry,sheet=$('#sheet'),world=$('#world'),overlay=$('#selectionOverlay');
let book={docs:[],current:null},doc=null,tool='pen',selected=new Set(),gesture=null,space=false,undo=[],redo=[],timer=null,queue=Promise.resolve(),dirty=false,loaded=false,generation=0;
const boardHistory=new Map();
const boardViews=new Map();
const imageAssets=new Map();
let lastSheetTap=null,lastEditTap=null,lastPaperTap=null;const itemCache=new WeakMap();
let rendered=new Map(),boxes=new Map();const jobs=new Map();let latchedButton=null, pointerContact=null, pendingSync=null;
async function api(action,payload){const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Study-Token':window.LOCAL_TOKEN},body:JSON.stringify({action,payload})});const d=await r.json();if(!r.ok||d.error)throw Object.assign(Error(d.error||'Сервер недоступен'),{code:d.code});return d.value}
function el(tag,attrs={}){const n=document.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);return n}
function fresh(title='Новая доска'){return{id:crypto.randomUUID(),title,items:[],view:{x:80,y:50,z:1},background:'white'}}
function boardSnapshot(withLayout=false,target=doc){
 if(target.kind==='notes')return {notes:target.notes,graphRoot:target.graphRoot,title:target.title};
 const items=JSON.parse(JSON.stringify(target.items,(key,value)=>key==='src'?undefined:value));
 items.forEach((item,index)=>{if(target.items[index].src)item.src=target.items[index].src});
 return withLayout?{items,layout:target.layout??null,view:{...target.view}}:items;
}
function history(snapshot=boardSnapshot(),target=doc){
 const state=target===doc?{undo}:boardHistory.get(target.id)||{undo:[]};
 state.undo.push(snapshot);
 if(state.undo.length>60)state.undo.shift();
 if(target===doc)redo=[];
 else boardHistory.set(target.id,{undo:state.undo,redo:[]});
}
function changed(){generation++;dirty=true;clearTimeout(timer);$('#status').textContent='' ;timer=setTimeout(()=>persist().catch(()=>{}),400)}
function persist(){
 clearTimeout(timer);timer=null;
 if(!loaded)return queue;
 const provisional=gesture?.mode==='drawing'&&(gesture.item.connection||gesture.polyline)?gesture.item:null;
 const snapshot={...book,current:null,docs:book.docs.map(d=>({...d,view:undefined,items:d.items.filter(item=>item!==provisional).map(o=>({...o,matrix:o.matrix?.slice(),points:o.points?.slice()}))}))};
 const version=generation;
 queue=queue.catch(()=>{}).then(async()=>{
  for(const d of snapshot.docs)for(const o of d.items){
    if(o.type!=='image'||!o.src)continue;
    let asset=imageAssets.get(o.src);
    if(!asset){asset=await api('board-asset',o.src);imageAssets.set(o.src,asset)}
    o.asset=asset;delete o.src;
  }
  return api('board-save',{...snapshot,_rev:book._rev||0});
 }).then(rev=>{book._rev=rev;if(version===generation){dirty=false;$('#status').textContent=''}}).catch(e=>{$('#status').textContent='Не сохранено: '+e.message;dirty=true;throw e});
 return queue;
}
function saveBoardView(){
 if(doc)boardViews.set(doc.id,{...doc.view});
 try{localStorage.setItem('folio-board-view',JSON.stringify({current:doc?.id,views:[...boardViews]}))}catch{}
}
window.studyBoardFlush=()=>{finish();return dirty?persist():queue;};
window.studyBoardBackup=()=>{
 finish();
 const backup={format:'folio-board-backup-1',docs:book.docs.filter(d=>!d.draft),current:book.current};
 const a=document.createElement('a');
 const url=URL.createObjectURL(new Blob([JSON.stringify(backup)],{type:'application/json'}));
 a.href=url;
 a.download='Folio-доски-локальная-копия.json';
 a.click();
 setTimeout(()=>URL.revokeObjectURL(url),5000);
};
function switchDoc(id,keepTabs=false){
 abandonBoardSetup();
 hideFrameOffer();
 cutting=false;
 polylineId=null;
 polylineHover=null;
 attachmentHover=null;
 if(doc&&book.docs.includes(doc)){boardHistory.set(doc.id,{undo,redo});saveBoardView()}
 lastSheetTap=null;lastEditTap=null;lastPaperTap=null;hoveredPaper=null;pointerContact=null;doc=book.docs.find(d=>d.id===id)||book.docs[0];if(!doc){book.current=null;selected.clear();undo=[];redo=[];gesture=null;documentList();draw();saveBoardView();return}doc.view=boardViews.get(doc.id)||doc.view||{x:80,y:50,z:1};doc.background||='grid';book.current=doc.id;selected.clear();({undo=[],redo=[]}=boardHistory.get(doc.id)||{});gesture=null;if(keepTabs)refreshTabState();else documentList();$('#background').value=doc.background;$('#answerPanel').hidden=true;$('#answers').hidden=!doc.exam;draw();saveBoardView()}
async function removeDoc(id){
 const index=book.docs.findIndex(d=>d.id===id);
 if(index<0)return;
 book.docs.splice(index,1);
 const answerJob=jobs.get(id);
 jobs.delete(id);
 if(answerJob?.key)void api('exam-answers-cancel',answerJob.key).catch(()=>{});
 boardHistory.delete(id);
 boardViews.delete(id);
 changed();
 if(doc?.id===id)switchDoc((book.docs[index]||book.docs[index-1])?.id);
 else documentList();
 await persist();
}
function smooth(points){if(points.length===1)return `M ${points[0].join(' ')} l .01 0`;let d=`M ${points[0].join(' ')}`;for(let i=1;i<points.length-1;i++){const a=points[i],b=points[i+1];d+=` Q ${a.join(' ')} ${(a[0]+b[0])/2} ${(a[1]+b[1])/2}`}return d+` L ${points.at(-1).join(' ')}`}
function renderItem(o,viewport){const cached=itemCache.get(o);if(cached){const bounds=G.transformBounds(cached.bounds,o.matrix||G.I);boxes.set(o.id,bounds);if(!intersects(bounds,viewport)&&!selected.has(o.id))return;const n=cached.node;n.setAttribute('transform',`matrix(${(o.matrix||G.I).join(' ')})`);rendered.set(o.id,n);return}const rough=G.transformBounds(itemBounds(o),o.matrix||G.I);if(!intersects(rough,viewport)&&!selected.has(o.id)){boxes.set(o.id,rough);return}const style={stroke:o.color||'#151515','stroke-width':o.width||3,'stroke-linecap':'round','stroke-linejoin':'round',fill:'none',opacity:o.opacity??1};let n;
 if(o.type==='stroke')n=el('path',{...style,d:o.linear&&o.points.length>1?'M '+o.points.map(p=>p.join(' ')).join(' L '):smooth(o.points||[[0,0]])});
 if(['line','arrow'].includes(o.type))n=el('line',{...style,x1:o.x,y1:o.y,x2:o.x+o.w,y2:o.y+o.h,...(o.type==='arrow'?{'marker-end':'url(#arrowhead)'}:{})});
 if(o.type==='rect')n=el('rect',{...style,x:Math.min(o.x,o.x+o.w),y:Math.min(o.y,o.y+o.h),width:Math.abs(o.w),height:Math.abs(o.h)});
 if(o.type==='ellipse')n=el('ellipse',{...style,cx:o.x+o.w/2,cy:o.y+o.h/2,rx:Math.abs(o.w/2),ry:Math.abs(o.h/2)});
 if(o.type==='text'&&o.markdown){const layout=boardRichLayout(o);n=richTextNode(layout);watchBoardFormulas(o,layout);}
 else if(o.type==='text'){n=el('text',{x:o.x,y:o.y,fill:o.color||'#151515','font-size':o.size||24,'font-family':'DejaVu Sans,sans-serif','font-weight':o.bold?'bold':'normal','font-style':o.italic?'italic':'normal','text-decoration':o.underline?'underline':'none','xml:space':'preserve'});String(o.text).split('\n').forEach((line,i)=>{const t=el('tspan',{x:o.x,dy:i*1.3*(o.size||24),y:o.y});t.textContent=line;n.append(t)})}
 if(o.type==='image'&&/^data:image\/(png|jpeg|webp);base64,/.test(o.src))n=el('image',{x:o.x,y:o.y,width:o.w,height:o.h,href:o.src,...(o.latex?{'aria-label':'Формула: '+o.latex}:{})});
 if(!n)return;
 const frame=o.frame?frameGeometry(o,plainObjectBounds(o)):null;
 if(frame){
  const group=el('g');
  group.append(frameNode(o,frame),n);
  n=group;
 }
 n.dataset.id=o.id;
 n.setAttribute('transform',`matrix(${(o.matrix||G.I).join(' ')})`);
 world.append(n);
 rendered.set(o.id,n);
 const b=n.getBBox(),pad=o.type==='image'?0:(o.width||0)*(o.type==='arrow'?4:.5);
 const visual={x:b.x-pad,y:b.y-pad,w:b.width+pad*2,h:b.height+pad*2};
 const bounds=o.markdown||frame?G.union([visual,itemBounds(o)]):visual;
 itemCache.set(o,{node:n,bounds});
 boxes.set(o.id,G.transformBounds(bounds,o.matrix||G.I));
}
const formulaWatch=new WeakSet();
function watchBoardFormulas(item,layout){
 const pending=[...layout.waiting].filter(state=>!state.settled);
 if(!pending.length||formulaWatch.has(item))return;
 formulaWatch.add(item);
 Promise.all(pending.map(state=>state.promise)).then(()=>{
  formulaWatch.delete(item);
  itemCache.delete(item);
  if(doc?.items.includes(item))draw();
 });
}
function selectionBox(){return G.union([...selected].map(id=>boxes.get(id)).filter(Boolean))}
const itemLocked=item=>item.frozen??!!item.locked;
const selectionItems=()=>doc.items.filter(item=>selected.has(item.id));
const canCut=item=>!itemLocked(item)&&!item.frame&&['stroke','line','rect','ellipse'].includes(item.type);
const sheetRotation=item=>Math.atan2((item.matrix||G.I)[1],(item.matrix||G.I)[0]);
let cutting=false,polylineId=null,polylineHover=null,polylineVertices=[],worldNodes=[];

function activePolyline(){
 return polylineId&&doc.items.find(item=>item.id===polylineId&&!itemLocked(item));
}
function hasPolylineVertices(item){
 if(item.type!=='stroke'||!item.linear)return false;
 if(item.polyline!==undefined)return item.polyline;
 // Before the marker was added, the first edge was also stored in x/y/w/h.
 const [a,b]=item.points;
 return !!b&&a[0]===item.x&&a[1]===item.y&&b[0]===item.x+item.w&&b[1]===item.y+item.h;
}
function sameVertex(a,b){
 return !!a&&!!b&&Math.hypot(a[0]-b[0],a[1]-b[1])<.00001;
}
function nearestPolylineVertex(p){
 let closest=null,limit=12/doc.view.z;
 for(const vertex of polylineVertices){
  const distance=Math.hypot(vertex[0]-p[0],vertex[1]-p[1]);
  if(distance<=limit){closest=vertex;limit=distance}
 }
 return closest;
}
function renderPolylineVertices(viewport){
 polylineVertices=[];
 const effectiveTool=pointerContact&&!pointerContact.blocked?pointerContact.tool:tool;
 if(effectiveTool!=='line'||doc.readOnly)return;
 const seen=new Set(),z=doc.view.z;
 const chain=activePolyline(),end=chain&&G.point(chain.matrix||G.I,chain.points.at(-1));
 const highlighted=gesture?.polyline?gesture.snap:polylineHover||end;
 for(const item of doc.items){
  if(!rendered.has(item.id)||!hasPolylineVertices(item))continue;
  for(const point of item.points){
   const vertex=G.point(item.matrix||G.I,point),[cx,cy]=vertex;
   const box={x:cx,y:cy,w:0,h:0};
   if(!G.contains(viewport,box)||!withinBoard(vertex))continue;
   const key=vertex.map(value=>Math.round(value*1000)).join(',');
   if(seen.has(key))continue;
   seen.add(key);
   polylineVertices.push(vertex);
   const active=sameVertex(vertex,highlighted);
   overlay.append(el('circle',{cx,cy,r:(active?5:3.2)/z,fill:active?'#3971bf':'white',
    stroke:'#3971bf','stroke-width':1.4/z,'data-polyline-vertex':'','pointer-events':'none'}));
  }
 }
}

function renderSelection(box){
 const actions=$('#selectionActions'),count=$('#selectionCount'),angle=$('#rotationAngle');
 const items=selectionItems(),movable=items.filter(item=>!itemLocked(item));
 count.hidden=!items.length||doc.readOnly;
 count.textContent='Выбрано: '+items.length;
 actions.hidden=!box||doc.readOnly||gesture?.mode==='marquee'||gesture?.mode==='cut';
 if(actions.hidden)return;
 const locked=!movable.length;
 const lock=$('#lockSelection'),lockLabel=locked?'Разблокировать':'Заблокировать';
 lock.title=lockLabel;
 lock.setAttribute('aria-label',lockLabel);
 lock.setAttribute('aria-pressed',String(locked));
 for(const id of ['flipX','flipY','rotate90','delete'])$('#'+id).hidden=locked;
 $('#cutSelection').hidden=!movable.some(canCut);
 $('#cutSelection').setAttribute('aria-pressed',String(cutting));
 angle.hidden=locked;
 const rotation=gesture?.rotation??(movable.length?sheetRotation(movable[0]):0);
 const degrees=(Math.round(rotation*180/Math.PI)%360+360)%360;
 angle.textContent=degrees+'°';
 const {x,y,z}=doc.view,{x:left,y:top,w,h}=box;
 const ink=locked?'#827b70':'#3971bf';
 const handles=(h>0||w>0)&&!locked&&!cutting&&gesture?.kind!=='rotate';
 overlay.append(el('rect',{x:left,y:top,width:Math.max(w,1),height:Math.max(h,1),
  fill:handles?'transparent':'none',stroke:ink,'stroke-width':1.5/z,
  'stroke-dasharray':`${5/z} ${3/z}`,...(handles?{'data-handle':'move'}:{'pointer-events':'none'})}));
 if(handles){
  for(const [name,hx,hy] of [['nw',left,top],['ne',left+w,top],['se',left+w,top+h],['sw',left,top+h]]){
   overlay.append(el('rect',{x:hx-5/z,y:hy-5/z,width:10/z,height:10/z,rx:2/z,fill:'white',stroke:ink,
    'stroke-width':1.4/z,'data-handle':name}));
  }
  overlay.append(el('line',{x1:left+w/2,y1:top,x2:left+w/2,y2:top-27/z,stroke:ink,
   'stroke-width':1/z,'pointer-events':'none'}),el('circle',{cx:left+w/2,cy:top-27/z,r:6/z,
   fill:'white',stroke:ink,'stroke-width':1.5/z,'data-handle':'rotate','aria-label':'Повернуть выделенное'}));
 }
 const bounds=sheet.getBoundingClientRect();
 const leftPx=bounds.left+x+left*z,topPx=bounds.top+y+top*z;
 const rightPx=leftPx+w*z,bottomPx=topPx+h*z,cx=(leftPx+rightPx)/2,cy=(topPx+bottomPx)/2;
 const side=Math.max(16,28-h*z/2),horizontal=Math.max(16,28-w*z/2);
 const positions={
  flipX:[cx,bottomPx+side],flipY:[leftPx-horizontal,cy],rotate90:[cx+25,topPx-27],
  delete:[cx,cy],lockSelection:[rightPx+16,topPx-9],cutSelection:[rightPx+horizontal,cy],
  editFrame:[leftPx-16,topPx-9],editConnection:[rightPx+16,bottomPx+14],
  rotationAngle:[cx-33,topPx-27],
 };
 for(const [id,[px,py]] of Object.entries(positions)){
  const control=$('#'+id);
  const onScreen=px>=bounds.left+12&&px<=bounds.right-12&&py>=bounds.top+12&&py<=bounds.bottom-12;
  if(!onScreen)control.hidden=true;
  control.style.left=px+'px';
  control.style.top=py+'px';
 }
 
}
function draw(){
 const notes=renderNotesBoard();
 const setup=renderBoardSetup();
 sheet.style.visibility=setup||notes?'hidden':'visible';
 $('#boardDock').hidden=!doc||setup||notes;
 $('#rename').disabled=$('#export').disabled=!doc;
 if(!doc||setup||notes){
  if(!notes)hideViewportScrollbars();
  closeToolSettings();
  world.replaceChildren();overlay.replaceChildren();worldNodes=[];
  $('#pageSurface').replaceChildren();$('#pageGuidesOverlay').replaceChildren();
  $('#selectionActions').hidden=$('#selectionCount').hidden=true;
  return;
 }
 constrainView();rendered.clear();boxes.clear();
 world.setAttribute('transform',`translate(${doc.view.x} ${doc.view.y}) scale(${doc.view.z})`);
 const viewport=visibleBounds();
 const objects=new Map(doc.items.filter(item=>!item.connection).map(item=>[item.id,item]));
 for(const item of boardPaintOrder(doc)){
  if(item.connection)renderConnection(item,objects,viewport);
  else renderItem(item,viewport);
 }
 const nextNodes=[...rendered.values()];
 if(nextNodes.length!==worldNodes.length||nextNodes.some((node,index)=>worldNodes[index]!==node)){
  if(document.createDocumentFragment){
   const fragment=document.createDocumentFragment();
   for(const node of nextNodes)fragment.append(node);
   world.replaceChildren(fragment);
  }else world.replaceChildren(...nextNodes);
  worldNodes=nextNodes;
 }
 overlay.replaceChildren();
 overlay.setAttribute('transform',`translate(${doc.view.x} ${doc.view.y}) scale(${doc.view.z})`);
 renderPolylineVertices(viewport);
 updateConnectionActions();
 renderSelection(selectionBox());
 if(gesture?.item?.connection||tool==='arrow'&&!doc.readOnly)renderAttachmentGuides();
 if(!cutting)renderBendHandle(selectionArrow(),objects);
 if(gesture?.mode==='marquee'||gesture?.mode==='cut'){
  const box=G.rect(gesture.start,gesture.current),ink=gesture.mode==='cut'?'#b84e31':'#3971bf';
  overlay.append(el('rect',{x:box.x,y:box.y,width:box.w,height:box.h,fill:ink+'18',stroke:ink,
   'stroke-dasharray':'5 4','stroke-width':1/doc.view.z,'pointer-events':'none'}));
 }
 $('#zoomValue').textContent=Math.round(doc.view.z*100)+'%';$('#paper').setAttribute('fill',doc.background==='white'?'#fff':`url(#${doc.background==='dots'?'dots':'grid'})`);for(const id of ['grid','dots'])$('#'+id).setAttribute('patternTransform',`translate(${doc.view.x} ${doc.view.y}) scale(${doc.view.z})`);document.querySelectorAll('[data-tool]').forEach(n=>n.classList.toggle('active',n.dataset.tool===(pointerContact&&!pointerContact.blocked?pointerContact.tool:tool)));$('#undo').disabled=!undo.length;$('#redo').disabled=!redo.length;drawPageSurface();updateBoardScrollbars(boardBounds());}
function point(e){const r=sheet.getBoundingClientRect();return[(e.clientX-r.left-doc.view.x)/doc.view.z,(e.clientY-r.top-doc.view.y)/doc.view.z]}
function shortcut(e){const binding=window.FolioStylus?.resolve(e);return binding?.active&&binding.mode!=='press'&&binding.action!=='none'?binding:null}
function shape(g,p,shift){
 const rectangular=['rect','ellipse'].includes(g.item.type);
 const end=rectangular?confinedPoint(p):lineEnd(g.start,p);
 let dx=end[0]-g.start[0],dy=end[1]-g.start[1];
 if(shift&&rectangular){
  let side=Math.max(Math.abs(dx),Math.abs(dy));
  const area=boardBounds(),[x,y]=g.start;
  if(area)side=Math.min(side,dx<0?x-area.x:area.x+area.w-x,dy<0?y-area.y:area.y+area.h-y);
  dx=(Math.sign(dx)||1)*side;
  dy=(Math.sign(dy)||1)*side;
 }
 g.item.w=dx;g.item.h=dy;
}
function lineEnd(start,end){
 const interval=G.segmentIntervals(start,end,paperAreas())[0];
 return interval?G.interpolate(start,end,interval[1]):end;
}
const straightAngles=[0,30,45,60,90,120,135,150,180,210,225,240,270,300,315,330]
 .map(degrees=>degrees*Math.PI/180);
function straightPenEnd(gesture,p){
 const [x,y]=gesture.start,dx=p[0]-x,dy=p[1]-y,distance=Math.hypot(dx,dy);
 const aim=Math.atan2(dy,dx);
 const delta=angle=>Math.abs(Math.atan2(Math.sin(aim-angle),Math.cos(aim-angle)));
 let angle=gesture.snapAngle;
 if(angle==null||delta(angle)>4*Math.PI/180){
  const closest=straightAngles.reduce((a,b)=>delta(a)<delta(b)?a:b);
  angle=delta(closest)<=2.5*Math.PI/180?closest:null;
 }
 gesture.snapAngle=angle;
 return lineEnd(gesture.start,angle==null?p:[x+distance*Math.cos(angle),y+distance*Math.sin(angle)]);
}
function hit(p){if(!withinBoard(p))return null;for(const o of boardPaintOrder(doc).reverse()){const b=boxes.get(o.id);if(o.connection){if(rendered.get(o.id)?.firstElementChild?.isPointInStroke(new DOMPoint(...p)))return o.id;continue}if(b&&G.contains(b,{x:p[0],y:p[1],w:0,h:0}))return o.id}return null}
function erase(p){const radius=(widthFor('eraser')/2)/doc.view.z;for(const o of doc.items.slice().reverse()){if(itemLocked(o)||o.type==='image')continue;const renderedItem=rendered.get(o.id);if(!renderedItem)continue;const n=o.connection?renderedItem.firstElementChild:renderedItem;const local=o.connection?p:G.point(G.inverse(o.matrix||G.I),p);let touched=false;
 if(n.isPointInStroke){for(const[a,b]of[[0,0],[radius,0],[-radius,0],[0,radius],[0,-radius]]){if(n.isPointInStroke(new DOMPoint(local[0]+a,local[1]+b))){touched=true;break}}}else touched=G.contains(boxes.get(o.id),{x:p[0],y:p[1],w:0,h:0});
 if(touched){if(!gesture.edited){history();gesture.edited=true}detachConnections(new Set([o.id]));doc.items=doc.items.filter(x=>x.id!==o.id);selected.delete(o.id);draw();changed();break}}
}
function bases(){return selectionItems().filter(o=>!itemLocked(o)).map(o=>({o,m:(o.matrix||G.I).slice()}))}
function transformSelection(m,base){
 if(doc.readOnly)return false;
 const next=base.map(b=>({o:b.o,m:G.multiply(m,b.m)}));
 if(next.every(b=>b.m.every((v,i)=>v===(b.o.matrix||G.I)[i])))return false;
 if(gesture?.mode==='transform'&&!gesture.edited){history();gesture.edited=true}
 for(const b of next)b.o.matrix=b.m;
 return true;
}
function openBoardItemEditor(item,p){
 lastEditTap=null;
 if(item.type==='text')openTextEditor(p,item);
 else if(item.type==='arrow')openConnectionEditor(item);
 else sheet.dispatchEvent(new CustomEvent('folio-formula',{detail:{target:doc,point:p,existing:item}}));
}
sheet.oncontextmenu=e=>{
 e.preventDefault();
 if(!doc)return;
 const binding=window.FolioStylus?.contextPress(e);
 if(binding){
  toggleStylusTool(binding);
  if(pointerContact?.tipDown){pointerContact.blocked=true;finish()}
  draw();
  return;
 }
 if(doc.draft||setupSession||e.pointerType==='pen')return;
 const shortcut=window.FolioStylus?.resolve({pointerType:e.pointerType||'mouse',buttons:2});
 if(shortcut?.hover&&shortcut.action!=='none')return;
 showTabMenu(doc,e.clientX,e.clientY);
};
function startPointer(e, mode, held, origin=point(e), capture=true) {
 $('#documentList').hidden=true;
 e.preventDefault();
 sheet.focus({preventScroll:true});
 if (capture) {
  try { sheet.setPointerCapture(e.pointerId); } catch {}
 }
 if(doc.readOnly)mode='pan';
 const p=origin;
 let paperTap=null;
 const set=g=>gesture={...g,pointerId:e.pointerId,paperTap};
 const previousPaperTap=lastPaperTap;
 lastPaperTap=null;
 const handle=e.target.dataset.handle;
 if(mode==='pan'){set({mode,start:[e.clientX,e.clientY],view:{...doc.view}});draw();return}
 if(mode==='select'){
  if(cutting){set({mode:'cut',start:p,current:p});draw();return}
  const bendTarget=e.target.closest?.('[data-bend-handle]')&&selectionArrow();
  if(bendTarget){
   lastEditTap=null;
   const objects=new Map(doc.items.filter(item=>!item.connection).map(item=>[item.id,item]));
   const center=bendGeometry(bendTarget,objects).label;
   set({mode:'bend',item:bendTarget,start:p,offset:[p[0]-center[0],p[1]-center[1]],original:bendTarget.connection});
   return;
  }
  let id=held?.action==='select'?null:e.target.closest?.('[data-id]')?.dataset.id||e.target.dataset.id||hit(p);
  if(handle&&selected.size===1)id=selected.values().next().value;
  const editable=doc.items.find(o=>o.id===id&&!itemLocked(o)&&(o.type==='text'||o.type==='arrow'||o.latex));
  const grid=paperGrid(),cell=grid?.cellAt(p);
  if(grid?.occupied(cell)&&e.type==='pointerdown'&&capture&&!held){
   const time=e.timeStamp,x=e.clientX,y=e.clientY;
   if(previousPaperTap?.key===cellKey(cell)&&previousPaperTap.type===e.pointerType&&
    time-previousPaperTap.time<=450&&Math.hypot(x-previousPaperTap.x,y-previousPaperTap.y)<=12){
    lastEditTap=null;
    set({mode:'paperDrag',source:cell,start:p,editable});
    return;
   }
   paperTap={key:cellKey(cell),type:e.pointerType,time,x,y};
  }
  if(editable&&e.type==='pointerdown'&&capture&&!held){
   const previous=lastEditTap,time=e.timeStamp;
   const near=previous&&Math.hypot(previous.x-e.clientX,previous.y-e.clientY)<=8;
   if(near&&previous.id===id&&time-previous.time>=0&&time-previous.time<=430){
    openBoardItemEditor(editable,p);
    return;
   }
   lastEditTap={id,time,x:e.clientX,y:e.clientY};
  }else lastEditTap=null;
  if(handle&&selected.size){
   const base=bases();
   if(base.length){
    set({mode:'transform',kind:handle,start:p,b:selectionBox(),base,
     initialRotation:sheetRotation(base[0].o)});
    return;
   }
  }
  const page=doc.items.find(o=>o.id===id&&o.type==='image');
  if(page&&!page.latex){
   const now=e.timeStamp??Date.now(),previous=lastSheetTap;
   const double=previous&&previous.id===id&&previous.type===e.pointerType&&now-previous.time>=0&&now-previous.time<=450&&Math.hypot(e.clientX-previous.x,e.clientY-previous.y)<=12;
   lastSheetTap=null;
   if(!double){selected.clear();set({mode:'marquee',start:p,current:p,tap:paperTap||held||e.type!=='pointerdown'?null:{id,type:e.pointerType,time:now,x:e.clientX,y:e.clientY}});draw();return}
  }else lastSheetTap=null;
  if(id){
   if(!selected.has(id))selected=new Set([id]);
   const base=bases();
   if(base.length)set({mode:'transform',kind:'move',start:p,b:G.union(base.map(({o})=>boxes.get(o.id)).filter(Boolean)),base});
  }
  else{selected.clear();set({mode:'marquee',start:p,current:p})}draw();return}
 selected.clear();if(mode==='eraser'){set({mode});if(withinBoard(p))erase(p);draw();return}
 if(mode==='text'){if(e.type==='pointerdown'&&capture&&withinBoard(p)){
  const existing=doc.items.find(o=>o.id===(e.target.closest?.('[data-id]')?.dataset.id||e.target.dataset.id||hit(p))&&o.type==='text');
  if(!existing||!itemLocked(existing))openTextEditor(p,existing);
 }return}
 if(!withinBoard(p)){
  set({mode:'waitingForPaper',tool:mode,current:p});
  draw();
  return;
 }
 beginDrawing(mode,p,e.pointerId);
}
function beginDrawing(mode,p,pointerId){
 const polyline=mode==='line';
 let chain=polyline&&activePolyline();
 if(polyline){
  const snapped=nearestPolylineVertex(p);
  const last=chain&&G.point(chain.matrix||G.I,chain.points.at(-1));
  if(snapped&&chain&&!sameVertex(snapped,last)){
   polylineId=null;
   chain=null;
  }
  p=snapped||last||p;
  polylineHover=null;
 }
 const candidate=mode==='arrow'?nearestAttachment(p):null;
 const source=candidate?.side?candidate.item.id:null;
 if(mode==='arrow')attachmentHover=null;
 else if(!polyline)history();
 const item={id:crypto.randomUUID(),type:mode==='pen'||mode==='marker'?'stroke':mode,x:p[0],y:p[1],
  w:0,h:0,points:[p],color:chain?.color||colorFor(mode),width:chain?.width||widthFor(mode),opacity:mode==='marker'?.3:1};
 if(mode==='arrow')item.connection={...arrowDefaults(),from:source,fromSide:source?candidate.side:null,to:null,toSide:null};
 doc.items.push(item);
 gesture={mode:'drawing',start:p,current:p,item,source,pointerId,polyline,chain};
 draw();
}

function toggleStylusTool(binding) {
 const key= binding.type+':'+binding.mask;
 if (latchedButton?.key===key) {
  tool=latchedButton.previous;
  latchedButton=null;
 } else {
  latchedButton={key,previous:latchedButton?.previous??tool};
  tool=tool===binding.action?'pen':binding.action;
 }
}

function discardProvisional() {
 if (gesture?.mode!=='drawing') return;
 const {item,start}=gesture;
 const points=item.type==='stroke'?item.points:[start,[item.x+item.w,item.y+item.h]];
 if (!points.every(p=>Math.hypot(p[0]-start[0],p[1]-start[1])*doc.view.z<=6)) return;
 doc.items=doc.items.filter(o=>o!==item);
 if(!item.connection&&!gesture.polyline)undo.pop();
 gesture=null;
 changed();
 return start;
}

function handlePointer(e) {
 if(e.type==='pointerdown'&&e.target.closest?.('[data-arrow-head]'))return;
 if(e.type==='pointerdown'&&e.target.closest?.('a[href]')&&(e.ctrlKey||e.metaKey||doc?.readOnly)) return;
 if (!doc || doc.kind==='notes' || doc.draft || (pointerContact && pointerContact.id!==e.pointerId)) return;
 if(e.type==='pointermove'&&!e.buttons)updatePaperHover(e);
 const update=window.FolioStylus?.update(e);
 for (const binding of update?.press||[]) toggleStylusTool(binding);
 const held=shortcut(e);
 const middle=e.pointerType==='mouse' && (e.buttons&4);
 const tipDown=e.type!=='pointerup' && (e.pointerType==='pen'
  ? e.pressure>0 || !!(e.buttons&1)
  : !!((e.buttons&1) || middle));
 const hoverAction=held?.hover && !tipDown;
 const mode=doc.readOnly?'pan':(held?(held.action===tool?'pen':held.action):null) || (space || middle ? 'pan' : tool);
 sheet.style.cursor=gesture?.mode==='paperDrag'?'grabbing':gesture?.mode==='bend'||e.target.closest?.('[data-bend-handle]')?'grab':mode==='eraser'?'cell':mode==='pan'?'grab':mode==='select'&&!cutting?'default':'crosshair';

 if (!tipDown && !hoverAction) {
  pointerContact=null;
  finish(e.type==='pointerup'?e:null);
  const pinsChanged=mode==='arrow'&&e.type==='pointermove'?updateAttachmentHover(point(e)):false;
  const hover=mode==='line'&&e.type==='pointermove'?nearestPolylineVertex(point(e)):null;
  const vertexChanged=hover!==polylineHover&&!sameVertex(hover,polylineHover);
  polylineHover=hover;
  if(pinsChanged||vertexChanged||update?.press.length)draw();
  return;
 }
 if (!pointerContact) {
  pointerContact={id:e.pointerId,tool:mode,held:held?.action,tipDown,blocked:false};
  startPointer(e,mode,held,point(e),tipDown);
  return;
 }
 if (pointerContact.blocked) {
  if (!tipDown) pointerContact=null;
  if (update?.press.length) draw();
  return;
 }
 if (pointerContact.tool!==mode || (pointerContact.held && !held)) {
  // Some pens send the tip-down before the barrel state. Replace only a provisional mark.
  if (held && !pointerContact.held && e.pointerType==='pen') {
   const origin=discardProvisional();
   if (origin) {
    pointerContact.tool=mode;
    pointerContact.held=held.action;
    startPointer(e,mode,held,origin,tipDown);
    return;
   }
  }
  pointerContact.blocked=true;
  finish();
  draw();
  return;
 }
 if (tipDown && !pointerContact.tipDown) {
  try { sheet.setPointerCapture(e.pointerId); } catch {}
 }
 pointerContact.tipDown=tipDown;
 if (e.type==='pointermove' && gesture) movePointer(e);
}
window.FolioStylus.suppressMiddlePaste(sheet);
sheet.onpointerdown=sheet.onpointermove=sheet.onpointerup=handlePointer;
sheet.onpointerleave=e=>{
 updatePaperHover(null);
 if(!pointerContact?.tipDown&&(attachmentHover||polylineHover)){attachmentHover=polylineHover=null;draw();}
 if (pointerContact?.id!==e.pointerId || pointerContact.tipDown) return;
 pointerContact=null;
 finish();
};

function updateDrawing(g,p,e){
 itemCache.delete(g.item);
 g.current=p;
 if(g.polyline){
  g.snap=nearestPolylineVertex(p);
  p=g.snap||p;
 }
 if(g.item.type==='stroke'){
  if(e.shiftKey)g.item.points=[g.start,straightPenEnd(g,p)];
  else{
   g.snapAngle=null;
   const events=e.getCoalescedEvents?.();
   for(const ev of events?.length?events:[e]){
    const sample=point(ev),last=g.item.points.at(-1);
    if(sample[0]!==last[0]||sample[1]!==last[1])g.item.points.push(sample);
   }
  }
 }else shape(g,p,e.shiftKey);
}
function movePointer(e) {
 let g=gesture;
 const p=point(e);
 if(g.paperTap&&Math.hypot(e.clientX-g.paperTap.x,e.clientY-g.paperTap.y)>6)g.paperTap=null;
 if(g.mode==='paperDrag'){updatePaperDrag(g,e);draw();return}
 if(g.mode==='waitingForPaper'){
  const interval=G.segmentIntervals(g.current,p,paperAreas())[0];
  if(!interval||interval[0]===interval[1]&&!withinBoard(p)){g.current=p;return}
  beginDrawing(g.tool,G.interpolate(g.current,p,interval[0]),g.pointerId);
  g=gesture;
 }
 if(g.mode==='eraser'){if(withinBoard(p))erase(p);return}
 if(g.mode==='bend'){bendArrow(g,p);draw();return}
 if(g.mode==='drawing'){
  if(g.item.connection){
   updateAttachmentHover(p,g.source);
   const target=attachmentHover?.side?attachmentHover:null;
   g.item.connection={...g.item.connection,to:target?.item.id||null,toSide:target?.side||null};
  }
  updateDrawing(g,p,e);
 }
 if(g.mode==='pan'){doc.view.x=g.view.x+e.clientX-g.start[0];doc.view.y=g.view.y+e.clientY-g.start[1]}
 if(g.mode==='marquee'||g.mode==='cut'){
  g.current=p;
  if(Math.hypot(p[0]-g.start[0],p[1]-g.start[1])*doc.view.z>6)g.tap=null;
 }
 if(g.mode==='transform'){
  if(Math.hypot(p[0]-g.start[0],p[1]-g.start[1])*doc.view.z>5)lastEditTap=null;
  const b=g.b,cx=b.x+b.w/2,cy=b.y+b.h/2;
  let m;
  if(g.kind==='move')m=G.translate(p[0]-g.start[0],p[1]-g.start[1]);
  else if(g.kind==='rotate'){
   let angle=Math.atan2(p[1]-cy,p[0]-cx)-Math.atan2(g.start[1]-cy,g.start[0]-cx)+g.initialRotation;
   const quarter=Math.PI/2,nearest=Math.round(angle/quarter)*quarter;
   if(Math.abs(angle-nearest)<=Math.PI/36)angle=nearest;
   g.rotation=angle;
   const delta=angle-g.initialRotation,c=Math.cos(delta),s=Math.sin(delta);
   m=G.around([c,s,-s,c,0,0],cx,cy);
  }else{
   const ax=g.kind.includes('w')?b.x+b.w:b.x,ay=g.kind.includes('n')?b.y+b.h:b.y;
   let sx=(p[0]-ax)/(g.start[0]-ax||1),sy=(p[1]-ay)/(g.start[1]-ay||1);
   if(e.shiftKey){
    const scale=Math.max(Math.abs(sx),Math.abs(sy));
    sx=(Math.sign(sx)||1)*scale;sy=(Math.sign(sy)||1)*scale;
   }
   sx=(Math.sign(sx)||1)*Math.max(.02,Math.min(100,Math.abs(sx)));
   sy=(Math.sign(sy)||1)*Math.max(.02,Math.min(100,Math.abs(sy)));
   m=G.around([sx,0,0,sy,0,0],ax,ay);
  }
  transformSelection(m,g.base);
 }
 draw();
}
function replacePath(item,paths,linear=item.linear){
 return paths.map((points,index)=>({...item,type:'stroke',points,
  id:index?crypto.randomUUID():item.id,...(linear?{linear:true}:{})}));
}
function cutPath(item){
 if(item.type==='line')return [[item.x,item.y],[item.x+item.w,item.y+item.h]];
 if(item.type==='rect'){
  const bounds={x:item.x,y:item.y,w:item.w,h:item.h},corners=G.corners(bounds);
  return [...corners,corners[0]];
 }
 if(item.type==='stroke'&&(item.linear||item.points.length<=2))return item.points;
 const node=rendered.get(item.id);
 if(!node?.getTotalLength)return null;
 const length=node.getTotalLength(),steps=Math.max(1,Math.min(10000,Math.ceil(length/2)));
 return Array.from({length:steps+1},(_,i)=>{
  const {x,y}=node.getPointAtLength(length*i/steps);
  return [x,y];
 });
}
function cutSelection(box){
 if(!box.w||!box.h)return false;
 const replacements=new Map(),removed=new Set();
 for(const item of selectionItems().filter(canCut)){
  if(!boxes.has(item.id)||!intersects(box,boxes.get(item.id)))continue;
  const points=cutPath(item);
  if(!points)continue;
  const matrix=item.matrix||G.I;
  if(!G.splitPath(points,box,true,matrix).length)continue;
  const parts=replacePath({...item,polyline:hasPolylineVertices(item)},G.splitPath(points,box,false,matrix),true);
  replacements.set(item.id,parts);
  if(!parts.length)removed.add(item.id);
 }
 if(!replacements.size)return false;
 history();
 detachConnections(removed);
 doc.items=doc.items.flatMap(item=>replacements.get(item.id)??[item]);
 for(const [id,parts] of replacements){
  selected.delete(id);
  for(const part of parts)selected.add(part.id);
 }
 return true;
}
function finishPolyline(g,release){
 const item=g.item;
 doc.items=doc.items.filter(part=>part!==item);
 if(!release)return false;
 const start=g.start,end=g.snap||[item.x+item.w,item.y+item.h];
 if(Math.hypot(start[0]-end[0],start[1]-end[1])*doc.view.z<2)return false;
 history();
 if(g.chain){
  g.chain.points=[...g.chain.points,G.point(G.inverse(g.chain.matrix||G.I),end)];
  itemCache.delete(g.chain);
 }else doc.items.push({...item,type:'stroke',points:[start,end],linear:true,polyline:true});
 polylineId=g.snap?null:g.chain?.id||item.id;
 return true;
}
function finish(release=null){
 if(!gesture)return;
 if(gesture.paperTap&&release&&Math.hypot(release.clientX-gesture.paperTap.x,release.clientY-gesture.paperTap.y)<=6){
  lastPaperTap=gesture.paperTap;
 }
 if(gesture.mode==='paperDrag'){
  gesture.edited=finishPaperDrag(gesture,release);
  if(!gesture.edited&&release&&!gesture.target&&gesture.editable)openBoardItemEditor(gesture.editable,gesture.start);
 }
 let destination=null,discarded=false;
 if(gesture.mode==='bend'&&release)bendArrow(gesture,point(release));
 if(gesture.mode==='waitingForPaper'&&release&&withinBoard(point(release)))movePointer(release);
 if(gesture.mode==='drawing'){
  if(release)updateDrawing(gesture,point(release),release);
  if(gesture.polyline)discarded=!finishPolyline(gesture,release);
  if(gesture.item.connection){
   gesture.item.connection={...gesture.item.connection,to:null,toSide:null};
   attachmentHover=null;
  }
  if(gesture.item.connection&&release&&withinBoard(point(release)))destination=attachArrow(gesture);
  const area=boardBounds(),item=gesture.item;
  const areas=paperAreas();
  if(area&&item.type==='stroke'&&(areas.length>1||item.points.some(p=>!withinBoard(p)))){
   const parts=replacePath(item,G.splitPath(item.points,areas,true));
   doc.items=doc.items.flatMap(o=>o===item?parts:[o]);
  }
  if(gesture.item.connection){
   const item=gesture.item;
   if(Math.hypot(item.w,item.h)*doc.view.z<3){
    doc.items=doc.items.filter(object=>object!==item);
    discarded=true;
   }else history(boardSnapshot().filter(object=>object.id!==item.id));
  }
 }
 if(gesture.mode==='cut'){
  if(release)gesture.current=point(release);
  gesture.edited=!!release&&cutSelection(G.rect(gesture.start,gesture.current));
  cutting=false;
 }
 if(gesture.mode==='marquee'){const tap=gesture.tap;lastSheetTap=tap&&Math.hypot(gesture.current[0]-gesture.start[0],gesture.current[1]-gesture.start[1])*doc.view.z<=6?tap:null;const r=G.rect(gesture.start,gesture.current);selected=new Set(doc.items.filter(o=>boxes.has(o.id)&&G.contains(r,boxes.get(o.id))).map(o=>o.id))}const completed=gesture;gesture=null;draw();if(completed.mode==='pan')saveBoardView();else if(completed.mode==='drawing'&&!discarded||completed.edited)changed();if(destination&&doc.items.includes(destination))offerFrame(destination,release.clientX,release.clientY);if(pendingSync){const update=pendingSync;pendingSync=null;window.studyAcceptSync(...update)}}
sheet.onpointercancel=e=>{
 if (pointerContact && pointerContact.id!==e.pointerId) return;
 pointerContact=null;
 window.FolioStylus?.reset();
 finish();
};
function actionTransform(matrix){
 if(doc?.readOnly||!selected.size)return;
 const base=bases();
 if(!base.length)return;
 const snapshot=boardSnapshot();
 if(transformSelection(matrix,base)){
  history(snapshot);
  draw();
  changed();
 }
}
function transformAroundSelection(matrix){
 const box=selectionBox();
 if(box)actionTransform(G.around(matrix,box.x+box.w/2,box.y+box.h/2));
}
$('#flipX').onclick=()=>transformAroundSelection([-1,0,0,1,0,0]);
$('#flipY').onclick=()=>transformAroundSelection([1,0,0,-1,0,0]);
$('#rotate90').onclick=()=>transformAroundSelection([0,1,-1,0,0,0]);
$('#lockSelection').onclick=()=>{
 if(!doc||doc.readOnly)return;
 const items=selectionItems();
 if(!items.length)return;
 const lock=items.some(item=>!itemLocked(item));
 history();
 for(const item of items)item.frozen=lock;
 cutting=false;
 draw();
 changed();
};
$('#cutSelection').onclick=()=>{
 if(!doc||doc.readOnly||!selectionItems().some(canCut))return;
 cutting=!cutting;
 draw();
};
const deleteButton=$('#delete');
let deleteDrag=null;
deleteButton.onpointerdown=event=>{
 if(event.button!==0||doc?.readOnly)return;
 const tap=lastEditTap;
 const doubleTap=tap&&selected.size===1&&selected.has(tap.id)&&event.timeStamp-tap.time>=0&&
  event.timeStamp-tap.time<=430&&Math.hypot(event.clientX-tap.x,event.clientY-tap.y)<=8;
 const editor=doubleTap?doc.items.find(item=>item.id===tap.id&&!itemLocked(item)):null;
 deleteDrag={id:event.pointerId,x:event.clientX,y:event.clientY,start:point(event),board:doc,moved:false,editor};
 deleteButton.setPointerCapture(event.pointerId);
};
deleteButton.onpointermove=event=>{
 const drag=deleteDrag;
 if(!drag||drag.id!==event.pointerId||drag.board!==doc)return;
 if(drag.moved&&!gesture)return;
 if(!drag.moved){
  if(Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<5)return;
  const base=bases(),b=selectionBox();
  if(!base.length||!b)return;
  drag.moved=true;
  gesture={mode:'transform',kind:'move',start:drag.start,b,base};
 }
 movePointer(event);
};
deleteButton.onpointerup=event=>{
 const drag=deleteDrag;
 if(!drag||drag.id!==event.pointerId)return;
 deleteDrag=null;
 if(drag.board!==doc)return;
 if(drag.moved)finish();
 else if(Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<5){
  if(drag.editor)openBoardItemEditor(drag.editor,drag.start);
  else deleteButton.click();
 }
};
deleteButton.onpointercancel=deleteButton.onlostpointercapture=event=>{
 if(deleteDrag?.id!==event.pointerId)return;
 const wasMoving=deleteDrag.moved;
 deleteDrag=null;
 if(wasMoving)finish();
};
deleteButton.onclick=event=>{
 if(event.detail)return;
 if(!doc||doc.readOnly)return;
 const ids=new Set(selectionItems().filter(item=>!itemLocked(item)).map(item=>item.id));
 if(!ids.size)return;
 history();
 detachConnections(ids);
 doc.items=doc.items.filter(item=>!ids.has(item.id));
 for(const id of ids)selected.delete(id);
 cutting=false;
 draw();
 changed();
};
function zoom(f,x=sheet.clientWidth/2,y=sheet.clientHeight/2){if(!doc)return;const v=doc.view,z=Math.max(Math.min(.01,v.z),Math.min(8,v.z*f));v.x=x-(x-v.x)*z/v.z;v.y=y-(y-v.y)*z/v.z;v.z=z;draw();saveBoardView()}
sheet.addEventListener('wheel',e=>{if(!doc)return;e.preventDefault();const r=sheet.getBoundingClientRect();if(e.ctrlKey||e.metaKey){if(e.deltaY)zoom(e.deltaY<0?1.1:1/1.1,e.clientX-r.left,e.clientY-r.top)}else{const unit=e.deltaMode===1?16:e.deltaMode===2?sheet.clientHeight:1;doc.view.x-=(e.shiftKey?(e.deltaX||e.deltaY):e.deltaX)*unit;doc.view.y-=(e.shiftKey?0:e.deltaY)*unit;draw();saveBoardView()}},{passive:false});
$('#plus').onclick=()=>zoom(1.2);$('#minus').onclick=()=>zoom(1/1.2);$('#origin').onclick=()=>{if(doc)zoom(1/doc.view.z)};$('#background').onchange=e=>{if(!doc||doc.readOnly)return;doc.background=e.target.value;draw();changed()};
function applyBoardHistory(from,to){
 if(!doc||doc.readOnly)return;
 finish();
 lastPaperTap=null;
 polylineId=null;
 if(!from.length)return;
 const state=from.pop();
 if(doc.kind==='notes'){
  to.push(boardSnapshot());
  Object.assign(doc,state);
  documentList();
  draw();
  changed();
  return;
 }
 const withLayout=!Array.isArray(state);
 to.push(boardSnapshot(withLayout));
 if(withLayout){
  doc.items=state.items;
  if(state.layout)doc.layout=state.layout;
  else delete doc.layout;
  doc.view=state.view;
  saveBoardView();
 }else doc.items=state;
 selected.clear();
 cutting=false;
 draw();
 changed();
}
$('#undo').onclick=()=>applyBoardHistory(undo,redo);
$('#redo').onclick=()=>applyBoardHistory(redo,undo);
document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>{finish();polylineId=null;cutting=false;attachmentHover=null;pointerContact=null;lastSheetTap=null;lastEditTap=null;lastPaperTap=null;window.FolioStylus?.reset();tool=b.dataset.tool;latchedButton=null;selected.clear();draw()});
const nudgeDirections={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
window.addEventListener('keydown',e=>{if(!doc||doc.draft||setupSession||e.target.isContentEditable||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)||document.querySelector('dialog[open]'))return;if(doc.readOnly){if(e.code==='Space'){space=true;e.preventDefault()}return}const cmd=e.ctrlKey||e.metaKey;if(doc.kind==='notes'&&graphPointer)return;if(cmd&&['KeyZ','KeyY'].includes(e.code)){e.preventDefault();if(e.code==='KeyY'||e.shiftKey)applyBoardHistory(redo,undo);else applyBoardHistory(undo,redo);return}if(doc.kind==='notes')return;
 if(tool==='line'&&(e.key==='Escape'||e.key==='Enter')&&(polylineId||gesture?.polyline)){
  e.preventDefault();finish();polylineId=null;draw();return;
 }
 if(!e.defaultPrevented&&!cmd&&!e.altKey&&!gesture&&selected.size&&nudgeDirections[e.code]){
  e.preventDefault();
  const [x,y]=nudgeDirections[e.code],step=e.shiftKey?10:1;
  actionTransform(G.translate(x*step,y*step));
  return;
 }
 if(e.key==='Escape'&&cutting){cutting=false;if(gesture?.mode==='cut')gesture=null;draw();return}if(e.code==='Space'){space=true;e.preventDefault()}if(e.code==='Delete'||e.code==='Backspace'){$('#delete').click();e.preventDefault()}if(cmd&&e.code==='KeyA'){e.preventDefault();tool='select';polylineId=null;latchedButton=null;selected=new Set(doc.items.map(o=>o.id));draw()}if(!cmd){const keys={KeyB:'pen',KeyH:'marker',KeyE:'eraser',KeyV:'select',KeyT:'text',KeyL:'line',KeyR:'rect',KeyO:'ellipse'};if(keys[e.code]){finish();polylineId=null;cutting=false;attachmentHover=null;tool=keys[e.code];latchedButton=null;selected.clear();draw()}}if(e.key==='Shift'&&gesture?.mode==='drawing'){itemCache.delete(gesture.item);if(gesture.item.type==='stroke')gesture.item.points=[gesture.start,straightPenEnd(gesture,gesture.current)];else shape(gesture,gesture.snap||gesture.current,true);draw()}});
window.addEventListener('keyup',e=>{if(e.code==='Space')space=false});window.addEventListener('blur',()=>{space=false;if(pointerContact)pointerContact.blocked=true;window.FolioStylus?.reset();finish()});
const toolSettings=$('#toolSettings'),toolButtons=[...document.querySelectorAll('[data-tool]')];
const paletteColors=['#151515','#414141','#838383','#dedede','#ffffff','#795548',
 '#c52a37','#ef5366','#ed7615','#e5b600','#a2bb19','#2e7d39',
 '#00876f','#00a5b8','#1755c5','#3141a1','#7645ab','#a63581',
 '#ffc6d0','#ffd6a3','#fff191','#bce0ae','#aac9fa','#e2b9f5'];
let settingsButton=null;

function closeToolSettings(){
 if(!toolSettings.open)return;
 toolSettings.close();
 settingsButton?.setAttribute('aria-expanded','false');
 settingsButton=null;
}
function updateToolPreview(name){
 const width=widthFor(name),linked=name!=='pen'&&!!sameWidths[name];
 $('#width').value=width;
 $('#width').disabled=linked;
 $('#widthValue').textContent=width+' px';
 $('#sameWidthLabel').hidden=name==='pen';
 $('#sameWidth').checked=linked;
 const path=$('#toolStrokePreview path');
 path.setAttribute('stroke',name==='eraser'?'#ffffff':colorFor(name));
 path.setAttribute('stroke-width',width);
 path.setAttribute('stroke-opacity',name==='marker'?.3:1);
 path.setAttribute('stroke-dasharray',name==='arrow'&&$('#arrowDashed').checked
  ?`${width*4} ${width*3}`:'none');
}
function updatePalette(name){
 const color=colorFor(name);
 $('#toolColorSample').style.backgroundColor=color;
 for(const button of $('#paletteColors').children)button.setAttribute('aria-pressed',String(button.dataset.hex===color));
}
function setToolColor(color,syncHex=true){
 if(!settingsButton)return;
 const name=settingsButton.dataset.tool;
 toolColors[name]=color;
 localStorage.setItem('folio-tool-colors',JSON.stringify(toolColors));
 settingsButton.style.setProperty('--tool-color',color);
 if(syncHex)$('#paletteHex').value=color;
 updatePalette(name);
 updateToolPreview(name);
}
function openToolSettings(button,event){
 if(!doc||doc.readOnly||doc.draft)return;
 event.preventDefault();
 finish();
 closeToolSettings();
 settingsButton=button;
 const name=button.dataset.tool;
 $('#toolSettingsTitle').textContent=button.getAttribute('aria-label');
 $('#toolColorSettings').hidden=!colorTools.includes(name);
 $('#toolWidthSettings').hidden=!(name in toolSizes);
 $('#arrowOptions').hidden=name!=='arrow';
 if(name==='arrow')$('#arrowDashed').checked=arrowDefaults().dashed;
 const preview=$('#toolStrokePreview');
 if(name==='eraser')preview.setAttribute('data-eraser','');
 else preview.removeAttribute('data-eraser');
 $('#paletteHex').value=colorFor(name);
 updatePalette(name);
 updateToolPreview(name);
 button.setAttribute('aria-expanded','true');
 toolSettings.show();
 const rect=button.getBoundingClientRect(),bottom=rect.top-8;
 toolSettings.style.left=Math.max(8,Math.min(rect.left+(rect.width-toolSettings.offsetWidth)/2,
  window.innerWidth-toolSettings.offsetWidth-8))+'px';
 toolSettings.style.top=Math.max(8,bottom-toolSettings.offsetHeight)+'px';
}
for(const button of toolButtons){
 const name=button.dataset.tool;
 const configurable=name in toolSizes||colorTools.includes(name);
 button.oncontextmenu=event=>{
  event.preventDefault();
  if(configurable)openToolSettings(button,event);
 };
 if(colorTools.includes(name)){
  button.setAttribute('data-color-dot','');
  button.style.setProperty('--tool-color',colorFor(name));
 }
 if(!configurable)continue;
 button.setAttribute('aria-haspopup','dialog');
 button.setAttribute('aria-expanded','false');
 button.setAttribute('aria-controls','toolSettings');
 button.title+=' · ПКМ — настройки';
 button.onkeydown=event=>{
  if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')openToolSettings(button,event);
 };
}
for(const color of paletteColors){
 const button=document.createElement('button');
 button.type='button';
 button.className='palette-color';
 button.dataset.hex=color;
 button.style.backgroundColor=color;
 button.title=color;
 button.setAttribute('aria-label',color);
 button.onclick=()=>setToolColor(color);
 $('#paletteColors').append(button);
}
$('#paletteHex').oninput=event=>{
 const value=event.target.value.trim();
 if(/^#?[0-9a-f]{6}$/i.test(value))setToolColor('#'+value.replace(/^#/,'').toLowerCase(),false);
};
$('#width').oninput=event=>{
 if(!settingsButton)return;
 const name=settingsButton.dataset.tool;
 toolSizes[name]=Number(event.target.value);
 saveSizes();
 updateToolPreview(name);
};
$('#sameWidth').onchange=event=>{
 if(!settingsButton)return;
 const name=settingsButton.dataset.tool;
 sameWidths[name]=event.target.checked;
 saveSizes();
 updateToolPreview(name);
};
$('#closeToolSettings').onclick=closeToolSettings;
document.addEventListener('pointerdown',event=>{
 if(toolSettings.open&&!toolSettings.contains(event.target))closeToolSettings();
});
window.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&toolSettings.open){
  event.preventDefault();
  const button=settingsButton;
  closeToolSettings();
  button?.focus();
 }
});
window.addEventListener('resize',closeToolSettings);

function solutionFragment(html){const template=document.createElement('template');template.innerHTML=html;const allowed=new Set(['P','DIV','SPAN','B','STRONG','I','EM','U','SUB','SUP','TABLE','THEAD','TBODY','TR','TD','TH','BR','IMG','UL','OL','LI','HR','MATH','MROW','MI','MN','MO','MFRAC','MSUB','MSUP','MSUBSUP','MSQRT','MROOT','MTEXT']);for(const n of template.content.querySelectorAll('*')){if(!allowed.has(n.tagName.toUpperCase())){n.remove();continue}for(const a of [...n.attributes]){const keep=n.tagName==='IMG'&&((a.name==='src'&&/^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/.test(a.value))||a.name==='alt'||a.name==='class'&&a.value==='source-formula'||a.name==='style'&&/^vertical-align:-?\d+(?:\.\d+)?(?:pt|px|em)$/.test(a.value))||['TD','TH'].includes(n.tagName)&&['colspan','rowspan'].includes(a.name)&&/^\d{1,2}$/.test(a.value);if(!keep)n.removeAttribute(a.name)}}return template.content}
function answerList(){const exam=doc?.exam;if(!exam)return;$('#answerProgress').textContent=exam.error||(!exam.ids.length?'Номера заданий пока не найдены. Нажми «Обновить ответы», чтобы получить их со страницы варианта.':`Найдено: ${exam.completed||0} / ${exam.ids.length}. Ответы скрыты до раскрытия.`)+(exam.missing?.length?' Номера без распознанного ID: '+exam.missing.join(', ')+'.':'');const host=$('#answerList'),opened=new Map([...host.children].map((entry,i)=>[i,{open:entry.open,solution:!!entry.querySelector?.('details')?.open}])),scroll=$('#answerPanel').scrollTop;host.replaceChildren();for(let i=0;i<exam.ids.length;i++){const row=exam.rows?.[i],entry=document.createElement('details'),title=document.createElement('summary');const number=exam.positions?.[i]??i+1;title.textContent=`${number}. Ответ скрыт · № ${exam.ids[i]}`;entry.append(title);entry.ontoggle=()=>{if(!entry.open||entry.dataset.loaded)return;entry.dataset.loaded='true';const answer=document.createElement('p');answer.textContent=`${number}. ${row?.answer||row?.error||'Ещё загружается'}`;entry.append(answer);if(row?.solution||row?.solution_html){const solution=document.createElement('details'),caption=document.createElement('summary'),text=document.createElement('div');text.className='source-solution';caption.textContent='Показать решение';solution.append(caption);solution.ontoggle=()=>{if(solution.open&&!text.dataset.loaded){text.dataset.loaded='true';if(row.solution_html)text.append(solutionFragment(row.solution_html));else text.textContent=row.solution}};solution.append(text);entry.append(solution);if(opened.get(i)?.solution)solution.open=true}if(row?.url){const link=document.createElement('a');link.href=row.url;link.target='_blank';link.rel='noopener';link.textContent='Задание в источнике';entry.append(link)}};host.append(entry);if(opened.get(i)?.open)entry.open=true}$('#answerPanel').scrollTop=scroll}
async function startAnswers(target){if(!target?.exam||jobs.has(target.id))return;const token={};jobs.set(target.id,token);target.exam.error=null;try{if(!target.exam.orderVersion||!target.exam.ids.length||target.exam.missing?.length){
 const positions=await api('exam-problem-ids',{subject:target.exam.subject,variant:target.exam.variant,withPositions:true});
 if(jobs.get(target.id)!==token)return;
 target.exam.ids=positions.filter(row=>row.id).map(row=>row.id);
 target.exam.positions=positions.filter(row=>row.id).map(row=>row.number);
 target.exam.missing=positions.filter(row=>!row.id).map(row=>row.number);
 target.exam.rows=[];target.exam.completed=0;target.exam.orderVersion=2;
 }const result=await api('exam-answers-start',{subject:target.exam.subject,ids:target.exam.ids});token.key=result.job;if(jobs.get(target.id)!==token){await api('exam-answers-cancel',result.job);return}let saved=-1;const rows=Array(target.exam.ids.length).fill(null),known=[];while(jobs.get(target.id)===token&&book.docs.includes(target)){const progress=await api('exam-answers-poll',{job:result.job,known});if(jobs.get(target.id)!==token)break;if(saved!==progress.completed){saved=progress.completed;for(const [index,row] of progress.updates){rows[index]=row;known.push(index)}target.exam.rows=rows.slice();target.exam.completed=progress.completed;if(doc===target&&!$('#answerPanel').hidden)answerList()}if(progress.done){changed();break;}await new Promise(r=>setTimeout(r,1500))}}catch(e){target.exam.error=e.message;if(doc===target)answerList()}finally{if(jobs.get(target.id)===token)jobs.delete(target.id)}}
$('#answers').onclick=()=>{$('#answerPanel').hidden=!$('#answerPanel').hidden;if(!$('#answerPanel').hidden){answerList();if(!doc.exam?.orderVersion||!doc.exam.ids.length||doc.exam.missing?.length||doc.exam?.rows?.some(r=>r?.solution&&!r.solution_html))startAnswers(doc)}};$('#closeAnswers').onclick=()=>$('#answerPanel').hidden=true;$('#retryAnswers').onclick=()=>startAnswers(doc);
document.addEventListener('visibilitychange',()=>{if(document.hidden&&loaded&&dirty)persist().catch(()=>{})});window.addEventListener('beforeunload',e=>{if(dirty){persist().catch(()=>{});e.preventDefault();e.returnValue=''}});
// Merge an acknowledgement with edits made since its snapshot, preserving live answer jobs.
function mergeBoardSnapshot(base,local,remote){
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),copy=x=>x===undefined?undefined:JSON.parse(JSON.stringify(x));
 if(same(local,base))return copy(remote);if(same(remote,base)||same(local,remote))return copy(local);
 const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
 if(object(base)&&object(local)&&object(remote)){const out={};for(const key of new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)])){const value=mergeBoardSnapshot(base[key],local[key],remote[key]);if(value!==undefined)out[key]=value}return out}
 if([base,local,remote].every(Array.isArray)&&[base,local,remote].every(a=>a.every(o=>object(o)&&typeof o.id==='string'))){const map=a=>Object.fromEntries(a.map(o=>[o.id,o])),merged=mergeBoardSnapshot(map(base),map(local),map(remote));return [...new Set([...remote,...local].map(o=>o.id))].filter(id=>id in merged).map(id=>merged[id])}
 return copy(local);
}
window.studyAcceptSync=(action,value,submitted)=>{if(action!=='board-save')return;if(gesture){pendingSync=[action,value,submitted];return}const current=doc?.id,merged=submitted?mergeBoardSnapshot(submitted,book,value):value,previous=new Map(book.docs.map(d=>[d.id,d]));merged.docs=merged.docs.map(next=>{const old=previous.get(next.id);if(!old)return next;for(const key of Object.keys(old))if(!(key in next))delete old[key];return Object.assign(old,next)});book=merged;doc=book.docs.find(d=>d.id===current)||book.docs[0];if(doc){book.current=doc.id;documentList();draw()}};

function loadBoardWorkspace(){
 $('#new').disabled=true;
 api('board-load').then(data=>{
  if(data?.docs){book=data;for(const d of book.docs)for(const o of d.items){o.id||=crypto.randomUUID();if(o.asset&&o.src)imageAssets.set(o.src,o.asset)}}
  let saved;
  for(const d of book.docs)if(d.view)boardViews.set(d.id,d.view);
  try{saved=JSON.parse(localStorage.getItem('folio-board-view'));for(const [id,view] of saved?.views||[])if(book.docs.some(d=>d.id===id)&&Number.isFinite(view?.x)&&Number.isFinite(view?.y)&&Number.isFinite(view?.z)&&view.z>0)boardViews.set(id,view)}catch{}
  loaded=true;
  $('#new').disabled=false;
  switchDoc(saved?.current||book.current);clearTimeout(timer);timer=null;dirty=false;for(const d of book.docs)if(d.exam?.ids.length&&(d.exam.completed||0)<d.exam.ids.length)startAnswers(d);
  const key=/^#open-pdf=([a-f0-9]{32})$/.exec(window.location?.hash||'')?.[1];
  if(key)void openDesktopPDF(key);
 }).catch(e=>{$('#status').textContent=e.message+' · обнови страницу, чтобы повторить загрузку'});
}
