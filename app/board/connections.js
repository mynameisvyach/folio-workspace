'use strict';

const FRAME_INK='#000000';
const attachmentSides=['top','right','bottom','left'];
function canAttach(item){
 return !itemLocked(item)&&['rect','ellipse','text','image','stroke','line'].includes(item.type);
}

function frameGeometry(item,bounds) {
 if(!item.frame) return null;
 const pad=12, ellipse=item.frame==='ellipse', diamond=item.frame==='diamond';
 const factor=ellipse?Math.SQRT2:diamond?2:1;
 const w=factor*bounds.w+2*pad,h=factor*bounds.h+2*pad;
 const x=bounds.x+(bounds.w-w)/2,y=bounds.y+(bounds.h-h)/2;
 const cx=x+w/2,cy=y+h/2;
 const polygon=[[cx,y],[x+w,cy],[cx,y+h],[x,cy],[cx,y]];
 return {x,y,w,h,cx,cy,polygon,radius:item.frame==='round'?Math.min(14,w/2,h/2):0};
}
function frameNode(item,frame) {
 const {x,y,w,h,cx,cy,radius,polygon}=frame;
 const style={fill:'none',stroke:FRAME_INK,'stroke-width':1.5};
 if(item.frame==='ellipse') return el('ellipse',{...style,cx,cy,rx:w/2,ry:h/2});
 if(item.frame==='diamond') return el('polygon',{...style,points:polygon.map(p=>p.join(',')).join(' ')});
 return el('rect',{...style,x,y,width:w,height:h,rx:radius});
}
function plainObjectBounds(item) {
 if(item.markdown) return boardRichLayout(item).bounds;
 if(item.type==='text') {
  const size=item.size||24;
  textMetrics.font=`${item.italic?'italic':'normal'} ${item.bold?'bold':'normal'} ${size}px "DejaVu Sans", sans-serif`;
  const lines=String(item.text||'').split('\n');
  return {x:item.x,y:item.y-size,w:Math.max(1,...lines.map(line=>textMetrics.measureText(line).width)),h:size*(lines.length*1.3+.05)};
 }
 return primitiveBounds(item);
}
function anchorAt(item,towards) {
 const bounds=plainObjectBounds(item),frame=frameGeometry(item,bounds),box=frame||bounds;
 const matrix=item.matrix||G.I;
 const [x,y]=G.point(G.inverse(matrix),towards);
 const cx=box.x+box.w/2,cy=box.y+box.h/2;
 const dx=x-cx,dy=y-cy,rx=Math.max(box.w/2,1),ry=Math.max(box.h/2,1);
 const vx=dx/rx,vy=dy/ry;
 const shape=item.frame||item.type;
 const length=shape==='ellipse'?Math.hypot(vx,vy):shape==='diamond'?Math.abs(vx)+Math.abs(vy):Math.max(Math.abs(vx),Math.abs(vy));
 return G.point(matrix,length?[cx+dx/length,cy+dy/length]:[cx+rx,cy]);
}
function attachmentPoint(item,side){
 const bounds=plainObjectBounds(item),box=frameGeometry(item,bounds)||bounds;
 const cx=box.x+box.w/2,cy=box.y+box.h/2;
 const coords={top:[cx,box.y],right:[box.x+box.w,cy],bottom:[cx,box.y+box.h],left:[box.x,cy]};
 return G.point(item.matrix||G.I,coords[side]);
}
function attachmentNormal(item,side){
 if(!item||!side)return null;
 const normals={top:[0,-1],right:[1,0],bottom:[0,1],left:[-1,0]};
 const m=item.matrix||G.I,[x,y]=normals[side];
 const dx=m[0]*x+m[2]*y,dy=m[1]*x+m[3]*y;
 const magnitude=Math.hypot(dx,dy);
 return magnitude?[dx/magnitude,dy/magnitude]:null;
}
const stepAlong=(point,normal,length)=>normal?[point[0]+normal[0]*length,point[1]+normal[1]*length]:point;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
const difference=(a,b)=>[a[0]-b[0],a[1]-b[1]];
function roundedPath(vertices){
 const points=vertices.filter((point,i)=>!i||Math.hypot(point[0]-vertices[i-1][0],point[1]-vertices[i-1][1])>.001);
 const first=points[0],last=points.at(-1),samples=[first];
 let d=`M ${first.join(' ')}`;
 for(let i=1;i<points.length-1;i++){
  const previous=points[i-1],corner=points[i],next=points[i+1];
  const before=Math.hypot(corner[0]-previous[0],corner[1]-previous[1]);
  const after=Math.hypot(corner[0]-next[0],corner[1]-next[1]);
  const radius=Math.min(9,before/2,after/2);
  const a=corner.map((v,axis)=>v+(previous[axis]-v)*radius/before);
  const b=corner.map((v,axis)=>v+(next[axis]-v)*radius/after);
  d+=` L ${a.join(' ')} Q ${corner.join(' ')} ${b.join(' ')}`;
  for(let j=0;j<=5;j++)samples.push(quadratic(a,corner,b,j/5));
 }
 samples.push(last);
 return {points,d:d+` L ${last.join(' ')}`,samples};
}
function midpointOfPath(samples){
 let length=0;
 const segments=samples.slice(1).map((point,i)=>{
  const distance=Math.hypot(...difference(point,samples[i]));
  length+=distance;
  return distance;
 });
 let remaining=length/2;
 for(const [i,distance] of segments.entries()){
  if(distance&&remaining<=distance)return G.interpolate(samples[i],samples[i+1],remaining/distance);
  remaining-=distance;
 }
 return samples[0];
}
function autoVertices(a,b,c,e,fromNormal,toNormal){
 const direction=difference(b,a),length=Math.hypot(...direction);
 if(!length||!fromNormal&&!toNormal)return [a,b];
 const facing=!fromNormal||!toNormal||dot(fromNormal,toNormal)<-.75;
 const clearance=length*(fromNormal&&toNormal ? .5 : .94);
 if(facing&&(!fromNormal||dot(direction,fromNormal)>=clearance)&&
   (!toNormal||dot(direction,toNormal)<=-clearance))return [a,b];
 if(fromNormal&&toNormal){
  const angle=cross(fromNormal,toNormal);
  if(Math.abs(angle)>.2){
   const alongStart=cross(direction,toNormal)/angle,alongEnd=cross(direction,fromNormal)/angle;
   if(alongStart>.001&&alongEnd>.001)return [a,stepAlong(a,fromNormal,alongStart),b];
  }
  if(dot(fromNormal,toNormal)>.75){
   const separation=dot(direction,fromNormal);
   const rail=Math.max(dot(difference(c,a),fromNormal),separation+dot(difference(e,b),toNormal));
   return [a,stepAlong(a,fromNormal,rail),stepAlong(b,toNormal,rail-separation),b];
  }
 }
 const normal=fromNormal||toNormal;
 const horizontal=Math.abs(normal[0])>=Math.abs(normal[1]);
 const mid=G.interpolate(c,e,.5);
 const corners=horizontal?[[mid[0],c[1]],[mid[0],e[1]]]:[[c[0],mid[1]],[e[0],mid[1]]];
 return [a,c,...corners,e,b];
}
function connectionPath(item,objects){
 const {from,to,fromSide,toSide,route,bend=0,via}=item.connection;
 const source=objects.get(from),target=objects.get(to);
 const matrix=item.matrix||G.I;
 const start=G.point(matrix,[item.x,item.y]),end=G.point(matrix,[item.x+item.w,item.y+item.h]);
 const center=o=>{const b=plainObjectBounds(o);return G.point(o.matrix||G.I,[b.x+b.w/2,b.y+b.h/2]);};
 const sourceCenter=source?center(source):start,targetCenter=target?center(target):end;
 const horizontal=Math.abs(sourceCenter[0]-targetCenter[0])>=Math.abs(sourceCenter[1]-targetCenter[1]);
 const toward=(current,opposite)=>route!=='elbow'?opposite:horizontal?[opposite[0],current[1]]:[current[0],opposite[1]];
 const a=source?(fromSide?attachmentPoint(source,fromSide):anchorAt(source,toward(sourceCenter,targetCenter))):start;
 const b=target?(toSide?attachmentPoint(target,toSide):anchorAt(target,toward(targetCenter,sourceCenter))):end;
 const stub=Math.min(24,Math.hypot(a[0]-b[0],a[1]-b[1])*.22);
 const fromNormal=attachmentNormal(source,fromSide),toNormal=attachmentNormal(target,toSide);
 const c=stepAlong(a,fromNormal,route==='straight'?0:stub);
 const e=stepAlong(b,toNormal,route==='straight'?0:stub);
 const data={routeStart:c,routeEnd:e,horizontal};
 if(route==='auto'){
  const path=roundedPath(autoVertices(a,b,c,e,fromNormal,toNormal));
  return {...data,...path,label:midpointOfPath(path.samples)};
 }
 const mix=route==='elbow'?.5+bend/200:.5;
 const mid=[c[0]+(e[0]-c[0])*mix,c[1]+(e[1]-c[1])*mix];
 if(route==='curve'||route==='manual'){
  const dx=e[0]-c[0],dy=e[1]-c[1],curvature=.28+bend/100;
  const control=route==='manual'
   ? [c[0]+dx*via[0]-dy*via[1],c[1]+dy*via[0]+dx*via[1]]
   : [mid[0]-dy*curvature,mid[1]+dx*curvature];
  const headPoints=[a,...(fromNormal?[c]:[]),control,...(toNormal?[e]:[]),b];
  const curve=`M ${a.join(' ')} L ${c.join(' ')} Q ${control.join(' ')} ${e.join(' ')} L ${b.join(' ')}`;
  const samples=[a,...Array.from({length:25},(_,i)=>quadratic(c,control,e,i/24)),b];
  return {...data,points:headPoints,d:curve,samples,label:quadratic(c,control,e,.5)};
 }
 if(route==='elbow'){
  const bends=horizontal?[[mid[0],c[1]],[mid[0],e[1]]]:[[c[0],mid[1]],[e[0],mid[1]]];
  const label=horizontal?[mid[0],(c[1]+e[1])/2]:[(c[0]+e[0])/2,mid[1]];
  return {...data,...roundedPath([a,c,...bends,e,b]),label};
 }
 return {...data,points:[a,b],d:`M ${a.join(' ')} L ${b.join(' ')}`,samples:[a,b],label:mid};
}
function quadratic(a,b,c,t) {
 return a.map((v,i)=>(1-t)**2*v+2*(1-t)*t*b[i]+t*t*c[i]);
}
function arrowTriangle(tip,previous,width,maxLength) {
 const angle=Math.atan2(tip[1]-previous[1],tip[0]-previous[0]),length=Math.min(Math.max(9,width*4),maxLength);
 return [tip,...[angle+2.65,angle-2.65].map(a=>[tip[0]+Math.cos(a)*length,tip[1]+Math.sin(a)*length])];
}
function connectionHeads(path,item) {
 const {points}=path,heads=[];
 const end=points.at(-1),start=points[0],width=item.width||3;
 const length=path.samples.slice(1).reduce((sum,p,i)=>sum+Math.hypot(...difference(p,path.samples[i])),0);
 if(length<1)return heads;
 const {head}=item.connection,maxLength=length*(head==='both'?.3:.45);
 const startTangent=points.find(p=>Math.hypot(...difference(p,start))>.001);
 const endTangent=points.findLast(p=>Math.hypot(...difference(p,end))>.001);
 if(endTangent&&(head==='end'||head==='both'))heads.push(arrowTriangle(end,endTangent,width,maxLength));
 if(startTangent&&(head==='start'||head==='both'))heads.push(arrowTriangle(start,startTangent,width,maxLength));
 return heads;
}
function connectionBounds(item,path){
 const width=item.width||3,b=G.fromPoints(path.points),pad=width*4;
 const label=item.connection.label;
 if(label)textMetrics.font='15px "DejaVu Sans", sans-serif';
 const labelWidth=label?textMetrics.measureText(label).width+4:0;
 return G.union([{x:b.x-pad,y:b.y-pad,w:b.w+2*pad,h:b.h+2*pad},
  ...(label?[{x:path.label[0]-labelWidth/2,y:path.label[1]-25,w:labelWidth,h:25}]:[])]);
}
function renderConnection(item,objects,viewport) {
 const path=connectionPath(item,objects),color=item.color||'#151515',width=item.width||3;
 const bounds=connectionBounds(item,path),label=item.connection.label;
 boxes.set(item.id,bounds);
 if (!intersects(bounds,viewport)&&!selected.has(item.id)) return;
 const node=el('path',{d:path.d,fill:'none',stroke:color,'stroke-width':width,'stroke-linecap':'round',
  'stroke-dasharray':item.connection.dashed?`${width*4} ${width*3}`:'none'});
 const group=el('g',{'data-id':item.id,opacity:item.opacity??1});
 const hitArea=el('path',{d:path.d,fill:'none',stroke:'transparent','stroke-width':Math.max(width,14/doc.view.z)});
 group.append(hitArea,node);
 for(const points of connectionHeads(path,item)) group.append(el('polygon',{points:points.map(p=>p.join(',')).join(' '),fill:color}));
 if (label) {
  const text=el('text',{x:path.label[0],y:path.label[1]-8,'text-anchor':'middle','font-size':15,
   'font-family':'DejaVu Sans,sans-serif',fill:color,stroke:'#fff','stroke-width':4,'paint-order':'stroke'});
  text.textContent=label;
  group.append(text);
 }
 rendered.set(item.id,group);
}
let attachmentHover=null;
function nearestAttachment(point,excluding=null){
 const [x,y]=point,radius=22/doc.view.z;
 const location={x,y,w:0,h:0};
 let nearby=null,nearest=null;
 for(let i=doc.items.length-1;i>=0;i--){
  const item=doc.items[i],box=boxes.get(item.id);
  if(item.id===excluding||!box||!canAttach(item))continue;
  const inside=G.contains(box,location);
  if(!G.contains({x:box.x-radius,y:box.y-radius,w:box.w+2*radius,h:box.h+2*radius},location))continue;
  const candidates=attachmentSides.map(side=>{
   const [px,py]=attachmentPoint(item,side);
   return {item,side,distance:Math.hypot(x-px,y-py)};
  });
  const closest=candidates.reduce((a,b)=>a.distance<=b.distance?a:b);
  if(closest.distance<=radius&&(!nearest||closest.distance<nearest.distance))nearest=closest;
  if(!nearby)nearby={...closest,side:inside?closest.side:null};
 }
 return nearest||nearby;
}
function updateAttachmentHover(point,excluding=null){
 const next=withinBoard(point)?nearestAttachment(point,excluding):null;
 const changed=next?.item!==attachmentHover?.item||next?.side!==attachmentHover?.side;
 attachmentHover=next;
 return changed;
}
function renderAttachmentGuides(){
 const drawing=gesture?.mode==='drawing'&&gesture.item.connection;
 const hovered=attachmentHover;
 const source=drawing&&doc.items.find(item=>item.id===gesture.source);
 if(!hovered&&!source)return;
 const scale=doc.view.z;
 const groups=source?[{item:source,side:gesture.item.connection.fromSide},...(hovered&&hovered.item!==source?[hovered]:[])]:[hovered];
 for(const {item,side:active} of groups)for(const side of attachmentSides){
  const [cx,cy]=attachmentPoint(item,side);
  overlay.append(el('circle',{cx,cy,r:(side===active?6:4.5)/scale,fill:side===active?'#3971bf':'#fff',
   stroke:'#3971bf','stroke-width':1.6/scale,'pointer-events':'none','data-selection-overlay':'','data-anchor-side':side}));
 }
}
function attachArrow(gesture){
 const item=gesture.item,end=[item.x+item.w,item.y+item.h];
 if(Math.hypot(item.w,item.h)*doc.view.z<3)return;
 const target=withinBoard(end)?nearestAttachment(end,gesture.source):null;
 if(!target?.side)return;
 item.connection={...item.connection,to:target.item.id,toSide:target.side};
 return target.item;
}
function selectionArrow(){
 if(selected.size!==1)return null;
 return doc.items.find(item=>selected.has(item.id)&&item.type==='arrow'&&!itemLocked(item))||null;
}
function bendGeometry(item,objects){
 return connectionPath(item.connection?item:{...item,connection:{route:'straight'}},objects);
}
function editArrow(item,patch){
 history();
 item.connection={from:null,to:null,route:'straight',head:'end',label:'',dashed:false,...item.connection,...patch};
 itemCache.delete(item);
 draw();
 changed();
}
function renderArrowHeads(item,path,scale){
 const start=path.points[0],end=path.points.at(-1),delta=difference(end,start);
 const length=Math.hypot(...delta);
 if(length<.001)return;
 // Keep both controls reachable on short arrows and away from the center delete button.
 const gap=Math.max(0,26/scale-length/2);
 const axis=delta.map(value=>value/length);
 const head=item.connection?.head||'end';
 const active={start:head==='start'||head==='both',end:head==='end'||head==='both'};
 for(const [side,tip,direction] of [['start',start,-1],['end',end,1]]){
  const [cx,cy]=stepAlong(tip,axis,direction*gap);
  const label=(active[side]?'Убрать':'Добавить')+' наконечник '+(side==='start'?'в начале':'в конце');
  if(gap)overlay.append(el('line',{x1:tip[0],y1:tip[1],x2:cx,y2:cy,stroke:'#3971bf',
   'stroke-width':1/scale,'pointer-events':'none'}));
  const control=el('circle',{cx,cy,r:8/scale,fill:active[side]?'#3971bf':'white',stroke:'#3971bf',
   'stroke-width':1.5/scale,'data-arrow-head':side,role:'button',tabindex:0,'aria-label':label,'aria-pressed':String(active[side])});
  const title=el('title');
  title.textContent=label;
  control.append(title);
  const toggle=()=>{
   if(selectionArrow()!==item||doc.readOnly)return;
   const next={...active,[side]:!active[side]};
   editArrow(item,{head:next.start&&next.end?'both':next.start?'start':next.end?'end':'none'});
  };
  control.onclick=toggle;
  control.onkeydown=event=>{
   if(event.key!=='Enter'&&event.key!==' ')return;
   event.preventDefault();
   event.stopPropagation();
   toggle();
   overlay.querySelector(`[data-arrow-head="${side}"]`)?.focus();
  };
  overlay.append(control);
 }
}
function renderBendHandle(item,objects){
 if(!item||doc.readOnly||tool!=='select')return;
 const path=bendGeometry(item,objects),[cx,pathY]=path.label,scale=doc.view.z;
 const box=selectionBox(),middleY=box&&box.y+box.h/2;
 const overlaps=box&&Math.abs(cx-box.x-box.w/2)*scale<20&&Math.abs(pathY-middleY)*scale<20;
 const cy=overlaps?middleY+25/scale:pathY;
 if(overlaps)overlay.append(el('line',{x1:cx,y1:pathY,x2:cx,y2:cy,stroke:'#3971bf',
  'stroke-width':1/scale,'pointer-events':'none'}));
 const handle=el('circle',{cx,cy,r:7/scale,fill:'#fff',stroke:'#3971bf','stroke-width':2/scale,
  'data-selection-overlay':'','data-bend-handle':'','aria-label':'Изменить изгиб стрелки'});
 const title=el('title');
 title.textContent='Потяни, чтобы изменить изгиб';
 handle.append(title);
 overlay.append(handle);
 renderArrowHeads(item,path,scale);
}
function bendArrow(gesture,point){
 const {item,start,original}=gesture;
 if(Math.hypot(point[0]-start[0],point[1]-start[1])*doc.view.z<2&&!gesture.edited)return;
 const objects=new Map(doc.items.filter(o=>!o.connection).map(o=>[o.id,o]));
 const initial=bendGeometry({...item,connection:original},objects);
 const [x,y]=initial.routeStart,[ex,ey]=initial.routeEnd;
 const dx=ex-x,dy=ey-y,len2=dx*dx+dy*dy;
 if(len2<1)return;
 let route=original?.route||'straight';
 if(route==='auto'||route==='manual'){
  const manual=bendGeometry({...item,connection:{...original,route:'manual',via:[.5,0]}},objects);
  const ax=manual.routeStart,axis=difference(manual.routeEnd,ax),size=dot(axis,axis);
  if(size<1)return;
  const position=difference(difference(point,gesture.offset),ax);
  const clamp=value=>Math.max(-8,Math.min(8,value));
  const via=[clamp(2*dot(position,axis)/size-.5),clamp(2*cross(axis,position)/size)];
  if(!gesture.edited){history();gesture.edited=true;}
  item.connection={...item.connection,route:'manual',via};
  itemCache.delete(item);
  return;
 }
 if(route==='straight'||route==='elbow'&&Math.min(Math.abs(dx),Math.abs(dy))<1)route='curve';
 const base=bendGeometry({...item,connection:{from:null,to:null,...(original||{}),route}},objects);
 const [ax,ay]=base.routeStart,[bx,by]=base.routeEnd;
 const vx=bx-ax,vy=by-ay,magnitude=vx*vx+vy*vy;
 if(magnitude<1)return;
 const px=point[0]-gesture.offset[0],py=point[1]-gesture.offset[1];
 const value=route==='elbow'
  ? ((base.horizontal?(px-ax)/vx:(py-ay)/vy)-.5)*200
  : (2*((px-(ax+bx)/2)*-vy+(py-(ay+by)/2)*vx)/magnitude-.28)*100;
 const bend=Math.max(-80,Math.min(80,Math.round(value)));
 if(route===item.connection?.route&&bend===(item.connection?.bend||0))return;
 if(!gesture.edited){history();gesture.edited=true;}
 item.connection={from:null,to:null,head:'end',label:'',dashed:false,...item.connection,route,bend};
 itemCache.delete(item);
}
function detachedArrow(item,removed,objects){
 const {from,to}=item.connection;
 const dropFrom=removed.has(from),dropTo=removed.has(to);
 if(!dropFrom&&!dropTo)return item;
 const {points}=connectionPath(item,objects),inverse=G.inverse(item.matrix||G.I);
 const a=G.point(inverse,points[0]),b=G.point(inverse,points.at(-1));
 return {...item,x:a[0],y:a[1],w:b[0]-a[0],h:b[1]-a[1],
   connection:{...item.connection,from:dropFrom?null:from,to:dropTo?null:to,fromSide:dropFrom?null:item.connection.fromSide,toSide:dropTo?null:item.connection.toSide}};
}
function detachConnections(removed) {
 const objects=new Map(doc.items.map(item=>[item.id,item]));
 doc.items=doc.items.map(item=>item.connection&&!removed.has(item.id)?detachedArrow(item,removed,objects):item);
}

let frameTarget=null;
const frameOffer=$('#frameOffer');
function hideFrameOffer(){frameOffer.hidden=true;frameTarget=null;}
function offerFrame(item,clientX,clientY) {
 if(!item||itemLocked(item)||doc.readOnly) return;
 frameTarget={board:doc,item};
 frameOffer.hidden=false;
 frameOffer.style.left=Math.max(8,Math.min(window.innerWidth-frameOffer.offsetWidth-8,clientX+10))+'px';
 frameOffer.style.top=Math.max(60,Math.min(window.innerHeight-frameOffer.offsetHeight-8,clientY+10))+'px';
}
frameOffer.onclick=event=>{
 const choice=event.target.dataset.frame;
 if(choice===undefined) return;
 const target=frameTarget;
 hideFrameOffer();
 if(choice==='cancel'||!target||doc!==target.board||doc.readOnly||!doc.items.includes(target.item)) return;
 changeObjectFrame(target.item,choice);
};
document.addEventListener('pointerdown',event=>{if(!frameOffer.contains(event.target))hideFrameOffer();});
window.addEventListener('resize',hideFrameOffer);
window.addEventListener('keydown',event=>{if(event.key==='Escape')hideFrameOffer();});
function changeObjectFrame(item,choice) {
 if((item.frame||'')===choice||itemLocked(item)) return;
 history();
 if(choice)item.frame=choice;
 else delete item.frame;
 itemCache.delete(item);
 draw();
 changed();
}

const connectionForm=$('#connectionForm'),connectionDialog=$('#connectionDialog');
let connectionEdit=null;
function openConnectionEditor(item) {
 if(!item||doc.readOnly)return;
 const settings=item.connection||{route:'straight',head:'end',label:'',dashed:false};
 $('#manualRoute').hidden=settings.route!=='manual';
 for(const key of ['route','head','label']) connectionForm.elements[key].value=settings[key]||'';
 connectionForm.elements.dashed.checked=!!settings.dashed;
 $('#connectionTitle').textContent='Свойства стрелки';
 connectionEdit={board:doc,item};
 connectionDialog.showModal();
}
function arrowDefaults() {
 let dashed=false;
 try {
  const saved=JSON.parse(localStorage.getItem('folio-arrow-options'));
  dashed=saved?.dashed===true;
 }catch{}
 return {route:'auto',head:'end',dashed,label:''};
}
$('#arrowDashed').onchange=event=>{
 localStorage.setItem('folio-arrow-options',JSON.stringify({dashed:event.target.checked}));
 updateToolPreview('arrow');
};
$('#connectionCancel').onclick=()=>connectionDialog.close();
$('#editConnection').onclick=()=>openConnectionEditor(doc.items.find(item=>selected.has(item.id)&&item.type==='arrow'));
$('#editFrame').onclick=event=>{
 const item=doc.items.find(item=>selected.has(item.id));
 const b=event.target.getBoundingClientRect();
 offerFrame(item,b.left,b.bottom);
};
connectionForm.onsubmit=event=>{
 event.preventDefault();
 const {board,item}=connectionEdit;
 const settings={...Object.fromEntries(['route','head','label'].map(key=>[key,connectionForm.elements[key].value.trim()])),
  dashed:connectionForm.elements.dashed.checked};
 if(board===doc&&!doc.readOnly&&doc.items.includes(item))editArrow(item,settings);
 connectionDialog.close();
};
function updateConnectionActions() {
 const item=selected.size===1&&doc.items.find(o=>selected.has(o.id));
 $('#editConnection').hidden=!(item?.type==='arrow'&&!itemLocked(item));
 $('#editFrame').hidden=!(item&&!itemLocked(item)&&canAttach(item));
}
