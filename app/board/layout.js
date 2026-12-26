'use strict';
const PAGE_W=800,PAGE_H=800*297/210,GRID_LIMIT=500;
function pageSize(orientation){
 return orientation==='landscape'?[PAGE_H,PAGE_W]:[PAGE_W,PAGE_H];
}
function validateGridSize(cols,rows){
 if(!Number.isInteger(cols)||!Number.isInteger(rows)||cols<1||rows<1||cols*rows>GRID_LIMIT)throw Error(`Размер сетки: от 1 до ${GRID_LIMIT} листов А4 суммарно.`);
}
function importedPages(board){
 if(!board.pdf?.pages)return [];
 const images=board.items.filter(item=>item.type==='image'&&item.locked&&!item.latex);
 return images.some(item=>item.pdfPage!==undefined)?images.filter(item=>item.pdfPage):images.slice(0,board.pdf.pages);
}
function boardPaintOrder(board){
 const pages=importedPages(board),background=new Set(pages);
 return [...pages,...board.items.filter(item=>item.connection),
  ...board.items.filter(item=>!item.connection&&!background.has(item))];
}
function documentFlow(board,pages){
 if(board.layout?.pageFlow==='grid'||board.layout?.pageFlow==='column')return board.layout.pageFlow;
 const [width]=pageSize(board.layout?.orientation);
 const left=basePaper(board)?.x||0;
 const columns=new Set(pages.map(page=>Math.floor((page.x+page.w/2-left)/width)));
 return columns.size>1?'grid':'column';
}
function placeImportedPages(board,pages,cols,rows,flow){
 validateGridSize(cols,rows);
 const minimum=flow==='column'?pages.length:Math.ceil(pages.length/cols);
 if(rows<minimum)throw Error(flow==='column'
  ? `Нужно минимум ${minimum} рядов для ${pages.length} страниц в одной колонке.`
  : `В сетке ${cols} × ${rows} не хватает места для ${pages.length} страниц. Нужно минимум ${minimum} рядов.`);
 const [width,height]=pageSize(board.layout?.orientation);
 const origin=basePaper(board)||{x:0,y:0};
 const cell=(x,y)=>`${Math.floor((x-origin.x)/width)},${Math.floor((y-origin.y)/height)}`;
 const placements=new Map(),cellMoves=new Map();
 pages.forEach((page,i)=>{
  const col=flow==='column'?Math.floor(cols/2):i%cols;
  const row=flow==='column'?i:Math.floor(i/cols);
  const midX=page.x+page.w/2,midY=page.y+page.h/2;
  const midpoint=G.point(page.matrix||G.I,[midX,midY]);
  const x=origin.x+col*width+(width-page.w)/2;
  const y=origin.y+row*height+(height-page.h)/2;
  const oldCell=cell(...midpoint);
  if(!cellMoves.has(oldCell))cellMoves.set(oldCell,[x+page.w/2-midpoint[0],y+page.h/2-midpoint[1]]);
  placements.set(page.id,{...page,x,y});
  delete placements.get(page.id).matrix;
 });
 const items=board.items.map(item=>{
  if(placements.has(item.id))return placements.get(item.id);
  const b=G.transformBounds(itemCache.get(item)?.bounds||itemBounds(item),item.matrix||G.I);
  const shift=cellMoves.get(cell(b.x+b.w/2,b.y+b.h/2));
  if(!shift||shift.every(value=>Math.abs(value)<1e-6))return item;
  return {...item,matrix:G.multiply(G.translate(...shift),item.matrix||G.I)};
 });
 const layout={...board.layout,type:'grid',cols,rows,pageFlow:flow,
  bounds:{x:origin.x,y:origin.y,w:cols*width,h:rows*height}};
 const next={...board,items,layout};
 setupLayout(next,'grid',cols,rows,layout.showPages,layout.orientation);
 next.layout.pageFlow=flow;
 return next;
}
function layoutOf(d=doc){return d.layout||{type:'infinite',showPages:false}}
function contentBounds(d=doc){
 const objects=new Map(d.items.filter(o=>!o.connection).map(o=>[o.id,o]));
 return G.union(d.items.map(o=>o.connection?connectionBounds(o,connectionPath(o,objects)):G.transformBounds(itemCache.get(o)?.bounds||itemBounds(o),o.matrix||G.I)));
}
function occupiedFrame(d=doc,orientation=layoutOf(d).orientation){const [pageW,pageH]=pageSize(orientation);const b=contentBounds(d);if(!b)return{x:0,y:0,w:pageW,h:pageH};const x=Math.floor(b.x/pageW)*pageW,y=Math.floor(b.y/pageH)*pageH;return{x,y,w:Math.max(pageW,Math.ceil((b.x+b.w-x-1e-6)/pageW)*pageW),h:Math.max(pageH,Math.ceil((b.y+b.h-y-1e-6)/pageH)*pageH)}}
function basePaper(d=doc){const l=layoutOf(d);return l.type==='infinite'?null:l.bounds}
function paperCell(base,w,h,col,row){return {x:base.x+col*w,y:base.y+row*h,w,h}}
const cellKey=cell=>cell.join(',');
function paperGrid(d=doc){
 const base=basePaper(d);
 if(!base)return null;
 const layout=layoutOf(d),[w,h]=pageSize(layout.orientation);
 const cols=Math.ceil(base.w/w-1e-7),rows=Math.ceil(base.h/h-1e-7);
 const extra=new Set((layout.extraPages||[]).map(cellKey)),removed=new Set((layout.removedPages||[]).map(cellKey));
 const inside=([col,row])=>col>=0&&row>=0&&col<cols&&row<rows;
 const occupied=cell=>inside(cell)?!removed.has(cellKey(cell)):extra.has(cellKey(cell));
 const cellAt=([x,y])=>[Math.floor((x-base.x)/w),Math.floor((y-base.y)/h)];
 const rect=([col,row])=>paperCell(base,w,h,col,row);
 return {base,w,h,cols,rows,extra,removed,inside,occupied,cellAt,rect};
}
const paperAreaCache=new WeakMap();
function paperAreas(d=doc){
 if(d.layout&&paperAreaCache.has(d.layout))return paperAreaCache.get(d.layout);
 const grid=paperGrid(d);
 if(!grid)return [];
 const {base,rect}=grid;
 let areas=[base];
 for(const cell of d.layout.removedPages||[]){
  const hole=rect(cell);
  areas=areas.flatMap(area=>{
   const x=Math.max(area.x,hole.x),y=Math.max(area.y,hole.y);
   const right=Math.min(area.x+area.w,hole.x+hole.w),bottom=Math.min(area.y+area.h,hole.y+hole.h);
   if(x>=right||y>=bottom)return [area];
   return [
    {x:area.x,y:area.y,w:area.w,h:y-area.y},
    {x:area.x,y:bottom,w:area.w,h:area.y+area.h-bottom},
    {x:area.x,y,w:x-area.x,h:bottom-y},
    {x:right,y,w:area.x+area.w-right,h:bottom-y},
   ].filter(part=>part.w>1e-6&&part.h>1e-6);
  });
 }
 areas.push(...(d.layout.extraPages||[]).map(rect));
 paperAreaCache.set(d.layout,areas);
 return areas;
}
function boardBounds(d=doc){
 const grid=paperGrid(d);
 if(!grid)return null;
 const annexes=[...(d.layout.extraPages||[]),...(d.layout.removedPages||[]).filter(cell=>!grid.inside(cell))];
 return G.union([grid.base,...annexes.map(grid.rect)]);
}
function intersects(a,b){return a.x<=b.x+b.w&&a.x+a.w>=b.x&&a.y<=b.y+b.h&&a.y+a.h>=b.y}
function visibleBounds(){const v=doc.view;return{x:(-v.x-80)/v.z,y:(-v.y-80)/v.z,w:(sheet.clientWidth+160)/v.z,h:(sheet.clientHeight+160)/v.z}}
function constrainView(){const b=boardBounds();if(!b)return;const v=doc.view;
 const [w,h]=doc.readOnly?[0,0]:pageSize(layoutOf().orientation).map(value=>value/2);
 for(const [axis,size,start,length] of [['x',sheet.clientWidth,b.x-w,b.w+2*w],['y',sheet.clientHeight,b.y-h,b.h+2*h]]){// The next sheet's plus can reach the center.
 const center=size/2;
 v[axis]=Math.min(center-start*v.z,Math.max(center-(start+length)*v.z,v[axis]));}}
function withinBoard(p){
 const areas=paperAreas();
 return !basePaper()||areas.some(area=>G.contains(area,{x:p[0],y:p[1],w:0,h:0}));
}
function confinedPoint(p,pad=0){
 let nearest=p,distance=Infinity;
 for(const b of paperAreas()){
  const candidate=[Math.max(b.x+pad,Math.min(b.x+b.w-pad,p[0])),Math.max(b.y+pad,Math.min(b.y+b.h-pad,p[1]))];
  const d=Math.hypot(candidate[0]-p[0],candidate[1]-p[1]);
  if(d<distance){nearest=candidate;distance=d}
 }
 return nearest;
}
function gridRequirements(d,orientation=layoutOf(d).orientation){
 const [pageW,pageH]=pageSize(orientation);
 const material=contentBounds(d);
 const current=boardBounds(d);
 if(!material)return {x:current?.x??0,y:current?.y??0,cols:1,rows:1,empty:true};
 const x=current?current.x+Math.floor((material.x-current.x+1e-6)/pageW)*pageW:Math.floor((material.x+1e-6)/pageW)*pageW;
 const y=current?current.y+Math.floor((material.y-current.y+1e-6)/pageH)*pageH:Math.floor((material.y+1e-6)/pageH)*pageH;
 return {x,y,cols:Math.max(1,Math.ceil((material.x+material.w-x-1e-6)/pageW)),rows:Math.max(1,Math.ceil((material.y+material.h-y-1e-6)/pageH)),empty:false};
}
function setupLayout(d,type,cols=2,rows=2,showPages=false,orientation=layoutOf(d).orientation){
 const [pageW,pageH]=pageSize(orientation);
 if(!['infinite','grid','fixed'].includes(type))throw Error('Неизвестный тип доски');
 const material=contentBounds(d);
 const oldLayout=layoutOf(d),previous=basePaper(d);
 let bounds;
 if(type==='fixed'){
  const occupied=occupiedFrame(d,orientation);
  if(oldLayout.type==='fixed'&&oldLayout.orientation===orientation&&previous&&
   (oldLayout.extraPages?.length||!material||G.contains(previous,material)))bounds={...previous};
  else bounds=occupied;
 }
 if(type==='grid'){
  validateGridSize(cols,rows);
  const occupied=gridRequirements(d,orientation);
  if(cols<occupied.cols||rows<occupied.rows)throw Error(`Материал занимает минимум ${occupied.cols} × ${occupied.rows} А4.`);
  const sameGrid=layoutOf(d).type==='grid'&&previous?.w===cols*pageW&&Math.abs(previous.h-rows*pageH)<1e-6;
  bounds=sameGrid&&(oldLayout.extraPages?.length||!material||G.contains(previous,material))?{...previous}:{
   x:occupied.x-(occupied.empty?0:Math.floor((cols-occupied.cols)/2))*pageW,
   y:occupied.y-(occupied.empty?0:Math.floor((rows-occupied.rows)/2))*pageH,
   w:cols*pageW,
   h:rows*pageH
  };
 }
 const keepExtra=bounds&&previous&&oldLayout.orientation===orientation&&
  ['x','y','w','h'].every(key=>Math.abs(previous[key]-bounds[key])<1e-6);
 d.layout={type,cols,rows,showPages:!!showPages,...(orientation?{orientation}:{}),...(bounds?{bounds}:{}),
  ...(keepExtra&&oldLayout.extraPages?.length?{extraPages:oldLayout.extraPages}:{}),
  ...(keepExtra&&oldLayout.removedPages?.length?{removedPages:oldLayout.removedPages}:{})};
 const focus=bounds&&d.pdf?{...bounds,h:Math.min(bounds.h,pageH)}:bounds||material||{x:0,y:0,w:pageW,h:pageH};
 if(sheet.clientWidth>96&&sheet.clientHeight>96){
  const fit=Math.min(1,(sheet.clientWidth-96)/Math.max(focus.w,1),(sheet.clientHeight-96)/Math.max(focus.h,1));
  const z=Math.max(.01,fit);
  const y=bounds&&d.pdf?48-focus.y*z:sheet.clientHeight/2-(focus.y+focus.h/2)*z;
  d.view={x:sheet.clientWidth/2-(focus.x+focus.w/2)*z,y,z};
 }
}

function drawPaperExtensions(layer,base,width,height,view){
 const layout=layoutOf(),extra=layout.extraPages||[];
 if(doc.readOnly)return;
 const grid=paperGrid(),{cols,rows}=grid,candidates=new Map();
 function hint(col,row){
  const id=col+','+row;
  if(candidates.has(id)||grid.occupied([col,row])||!canFillPaper(grid,[col,row]))return;
  const rect=paperCell(base,width,height,col,row);
  if(intersects(rect,view))candidates.set(id,{col,row,rect});
 }
 const firstRow=Math.max(0,Math.floor((view.y-base.y)/height)),lastRow=Math.min(rows-1,Math.floor((view.y+view.h-base.y)/height));
 const firstCol=Math.max(0,Math.floor((view.x-base.x)/width)),lastCol=Math.min(cols-1,Math.floor((view.x+view.w-base.x)/width));
 for(let row=firstRow;row<=lastRow;row++){hint(-1,row);hint(cols,row)}
 for(let col=firstCol;col<=lastCol;col++){hint(col,-1);hint(col,rows)}
 for(const [col,row] of extra){hint(col-1,row);hint(col+1,row);hint(col,row-1);hint(col,row+1)}
 for(const [col,row] of layout.removedPages||[])hint(col,row);
 const z=doc.view.z,r=Math.min(15/z,width/5,height/5);
 for(const [id,{col,row,rect}] of candidates){
  layer.append(el('rect',{x:rect.x,y:rect.y,width,height,fill:'none',stroke:'#aaa49a',
   'stroke-width':1/z,'stroke-dasharray':`${5/z} ${4/z}`}));
  const x=rect.x+width/2,y=rect.y+height/2;
  const button=el('g',{'data-add-sheet':id,role:'button',tabindex:0,'aria-label':'Добавить лист А4'});
  const title=el('title');title.textContent='Добавить лист А4';
  button.append(title,el('circle',{cx:x,cy:y,r,fill:'#f0ede7',stroke:'#9f9588','stroke-width':1/z}),
   el('path',{d:`M ${x-r*.38} ${y} H ${x+r*.38} M ${x} ${y-r*.38} V ${y+r*.38}`,
    fill:'none',stroke:'#51473f','stroke-width':1.5/z,'pointer-events':'none'}));
  button.onpointerdown=event=>event.stopPropagation();
  button.onpointermove=event=>{if(event.buttons)event.stopPropagation()};
  function add(){
   if(doc.layout!==layout||doc.readOnly)return;
   finish();
   history(boardSnapshot(true));
   doc.layout=updatedPaperLayout(grid,[[[col,row],true]]);
   draw();
   changed();
  }
  button.onclick=add;
  button.onkeydown=event=>{
   if(event.key!=='Enter'&&event.key!==' ')return;
   event.preventDefault();event.stopPropagation();add();
  };
  layer.append(button);
 }
}
function drawPageSurface(){
 const [pageW,pageH]=pageSize(layoutOf().orientation);
 const layer=$('#pageSurface');layer.replaceChildren();const v=doc.view,b=basePaper(),view=visibleBounds(),l=layoutOf();
 const areas=paperAreas();
 layer.setAttribute('transform',`translate(${v.x} ${v.y}) scale(${v.z})`);
 $('#paper').setAttribute('opacity',b?'0':'1');
 const svgRect=area=>({x:area.x,y:area.y,width:area.w,height:area.h});
 for(const area of areas){
  layer.append(el('rect',{...svgRect(area),fill:'#fff',stroke:'#aaa49a','stroke-width':1/v.z}));
  if(doc.background!=='white')layer.append(el('rect',{...svgRect(area),fill:`url(#${doc.background==='dots'?'worldDots':'worldGrid'})`}));
 }
 if(b)drawPaperExtensions(layer,b,pageW,pageH,view);
 const clip=$('#boardClipRect'),first=areas[0]||(b?{...b,w:0,h:0}:view);
 for(const [key,value] of Object.entries(svgRect(first)))clip.setAttribute(key,value);
 $('#boardClip').replaceChildren(clip,...areas.slice(1).map(area=>el('rect',svgRect(area))));
 world.setAttribute('clip-path',b?'url(#boardClip)':'none');
 const guides=$('#pageGuidesOverlay');guides.replaceChildren();
 for(const area of areas.slice(1))guides.append(el('rect',{x:area.x*v.z+v.x,y:area.y*v.z+v.y,
  width:area.w*v.z,height:area.h*v.z,fill:'none',stroke:'#827b70','stroke-width':1.25}));
 // Screen-space guides sit above ink, annotations and PDF pages.
 if(b||l.showPages){
  const area=b?{x:Math.max(b.x,view.x),y:Math.max(b.y,view.y),
   right:Math.min(b.x+b.w,view.x+view.w),bottom:Math.min(b.y+b.h,view.y+view.h)}:
   {x:view.x,y:view.y,right:view.x+view.w,bottom:view.y+view.h};
  const line=(x1,y1,x2,y2)=>{
   const attrs={x1,y1,x2,y2};
   guides.append(el('line',{...attrs,stroke:'#fff','stroke-opacity':.88,'stroke-width':3}),
    el('line',{...attrs,stroke:'#827b70','stroke-width':1.25}));
  };
  if(area.x<=area.right&&area.y<=area.bottom){
   const startX=b?.x||0,startY=b?.y||0;
   for(let x=startX+Math.ceil((area.x-startX-1e-6)/pageW)*pageW;x<=area.right+1e-6;x+=pageW){
    const px=x*v.z+v.x;
    line(px,area.y*v.z+v.y,px,area.bottom*v.z+v.y);
   }
   for(let y=startY+Math.ceil((area.y-startY-1e-6)/pageH)*pageH;y<=area.bottom+1e-6;y+=pageH){
    const py=y*v.z+v.y;
    line(area.x*v.z+v.x,py,area.right*v.z+v.x,py);
   }
  }
 }
 if(b)drawPaperActions(guides,view);
 sheet.classList.toggle('bounded',!!b);sheet.setAttribute('aria-label',doc.readOnly?'Доска заблокирована — только просмотр':'Доска');
 document.querySelectorAll('.tools button,.tools input').forEach(n=>n.disabled=!!doc.readOnly);
 $('#background').disabled=!!doc.readOnly;
 $('#undo').disabled=!!doc.readOnly||!undo.length;$('#redo').disabled=!!doc.readOnly||!redo.length;
}

function canFillPaper(grid,cell){
 return !grid.occupied(cell)&&cell.every(value=>Math.abs(value)<=GRID_LIMIT)&&
  (grid.inside(cell)||paperCount(grid)<GRID_LIMIT);
}
function paperCount(grid){
 return grid.cols*grid.rows+grid.extra.size-
  [...grid.removed].filter(key=>grid.inside(key.split(',').map(Number))).length;
}
function updatedPaperLayout(grid,changes){
 const extra=new Set(grid.extra),removed=new Set(grid.removed);
 for(const [cell,active] of changes){
  const key=cellKey(cell);
  if(active){
   removed.delete(key);
   if(!grid.inside(cell))extra.add(key);
  }else{
   extra.delete(key);
   removed.add(key);
  }
 }
 const next={...doc.layout};
 for(const [field,cells] of [['extraPages',extra],['removedPages',removed]]){
  if(cells.size)next[field]=[...cells].map(key=>key.split(',').map(Number));
  else delete next[field];
 }
 return next;
}

let hoveredPaper=null;
function updatePaperHover(event){
 const grid=event&&doc?paperGrid():null;
 const cell=event&&grid?grid.cellAt(point(event)):null;
 const active=cell&&grid.occupied(cell)?cellKey(cell):null;
 if(active===hoveredPaper)return;
 const old=hoveredPaper&&$(`[data-delete-sheet="${hoveredPaper}"]`);
 if(old)old.setAttribute('data-hover','false');
 hoveredPaper=active;
 const now=active&&$(`[data-delete-sheet="${active}"]`);
 if(now)now.setAttribute('data-hover','true');
}
function drawPaperActions(layer,view){
 const grid=paperGrid(),{x,y,z}=doc.view;
 if(doc.readOnly)return;
 const [firstCol,firstRow]=grid.cellAt([view.x,view.y]);
 const [lastCol,lastRow]=grid.cellAt([view.x+view.w,view.y+view.h]);
 const controls=[];
 if(Math.min(grid.w,grid.h)*z>=42){
  for(let row=Math.max(0,firstRow);row<=Math.min(grid.rows-1,lastRow);row++){
   for(let col=Math.max(0,firstCol);col<=Math.min(grid.cols-1,lastCol);col++){
    if(grid.occupied([col,row]))controls.push([col,row]);
   }
  }
  for(const cell of doc.layout.extraPages||[])if(intersects(grid.rect(cell),view))controls.push(cell);
 }
 for(const cell of controls){
  const rect=grid.rect(cell),id=cellKey(cell);
  const cx=Math.min(rect.x+rect.w,grid.inside(cell)?grid.base.x+grid.base.w:Infinity)*z+x-17,cy=rect.y*z+y+17;
  const button=el('g',{'data-delete-sheet':id,'data-hover':String(hoveredPaper===id),
   role:'button',tabindex:0,'aria-label':'Удалить лист А4',transform:`translate(${cx} ${cy})`});
  const title=el('title');title.textContent='Удалить лист А4';
  button.append(title,el('rect',{x:-13,y:-13,width:26,height:26,rx:7,fill:'#fffcf7',stroke:'#b9b0a4'}),
   el('path',{d:'M-6 -4H6 M-3 -4V-6H3V-4 M-4 -4L-3 6H3L4 -4 M-1 -1V3 M1 -1V3',
    fill:'none',stroke:'#6b5147','stroke-width':1.25,'stroke-linecap':'round','pointer-events':'none'}));
  button.onpointerdown=event=>event.stopPropagation();
  button.onpointermove=event=>{if(event.buttons)event.stopPropagation()};
  button.onclick=()=>removePaperCell(cell);
  button.onkeydown=event=>{
   if(!['Enter',' '].includes(event.key))return;
   event.preventDefault();event.stopPropagation();removePaperCell(cell);
  };
  layer.append(button);
 }
 const drag=gesture?.mode==='paperDrag'?gesture:null;
 if(drag?.target){
  const destinations=paperMoves(grid,drag);
  for(const cell of [drag.source,...(destinations?[...destinations.values()]:[drag.target])]){
   const rect=grid.rect(cell),ink=destinations?'#3971bf':'#ac5747';
   layer.append(el('rect',{x:rect.x*z+x,y:rect.y*z+y,width:rect.w*z,height:rect.h*z,
    fill:ink,'fill-opacity':.09,stroke:ink,'stroke-width':2,'stroke-dasharray':'6 4'}));
  }
  const label=el('text',{x:sheet.clientWidth/2,y:27,'text-anchor':'middle','font-size':13,
   fill:'#403830',stroke:'#fffcf7','stroke-width':5,'stroke-linejoin':'round','paint-order':'stroke'});
  label.textContent=drag.insert?'Вставка со сдвигом':'Shift — вставить лист со сдвигом';
  layer.append(label);
 }
}

function paperMoves(grid,{source,target,insert}){
 if(!target||cellKey(source)===cellKey(target))return null;
 const moves=new Map([[cellKey(source),target]]);
 if(!grid.occupied(target))return canFillAfterMove(grid,source,target)?moves:null;
 if(!insert){
  moves.set(cellKey(target),source);
  return moves;
 }
 const [dx,dy]=target.map((value,index)=>value-source[index]);
 const step=Math.abs(dx)>=Math.abs(dy)?[Math.sign(dx),0]:[0,Math.sign(dy)];
 let cell=target;
 while(grid.occupied(cell)&&moves.size<=GRID_LIMIT){
  const next=cell.map((value,index)=>value+step[index]);
  moves.set(cellKey(cell),next);
  cell=next;
 }
 return !grid.occupied(cell)&&canFillAfterMove(grid,source,cell)?moves:null;
}
function canFillAfterMove(grid,source,target){
 return target.every(value=>Math.abs(value)<=GRID_LIMIT)&&
  (grid.inside(target)||paperCount(grid)<=GRID_LIMIT||!grid.inside(source));
}

function paperItemBounds(item,objects){
 return item.connection?connectionBounds(item,connectionPath(item,objects)):
  G.transformBounds(itemCache.get(item)?.bounds||itemBounds(item),item.matrix||G.I);
}
function paperItemChanges(grid,moves){
 const objects=new Map(doc.items.map(item=>[item.id,item]));
 const changes=new Map(),removed=new Set(),cells=[...moves].map(([key,target])=>{
  const source=key.split(',').map(Number);
  return {key,target,rect:grid.rect(source),dx:target?(target[0]-source[0])*grid.w:0,
   dy:target?(target[1]-source[1])*grid.h:0};
 });
 const shift=(item,cell)=>({...item,matrix:G.multiply(G.translate(cell.dx,cell.dy),item.matrix||G.I)});
 for(const item of doc.items){
  const bounds=paperItemBounds(item,objects);
  const touched=cells.filter(({rect})=>intersects(bounds,rect));
  if(!touched.length)continue;
  const center=cellKey(grid.cellAt([bounds.x+bounds.w/2,bounds.y+bounds.h/2]));
  const owner=touched.find(cell=>cell.key===center);
  if(['stroke','line'].includes(item.type)&&!touched.some(({rect})=>G.contains(rect,bounds))){
   const points=perPaperStroke(item);
   const matrix=item.matrix||G.I;
   const affected=touched.filter(({rect})=>G.splitPath(points,rect,true,matrix).length);
   if(!affected.length)continue;
   const outside=G.splitPath(points,affected.map(({rect})=>rect),false,matrix);
   const parts=outside.map(points=>({points,cell:null}));
   for(const cell of affected)if(cell.target){
    for(const segment of G.splitPath(points,cell.rect,true,matrix))parts.push({points:segment,cell});
   }
   const replacements=replacePath({...item,polyline:false},parts.map(part=>part.points),true);
   changes.set(item.id,replacements.map((piece,index)=>parts[index].cell?shift(piece,parts[index].cell):piece));
  }else if(owner){
   changes.set(item.id,owner.target?[shift(item,owner)]:[]);
  }
  if(changes.get(item.id)?.length===0)removed.add(item.id);
 }
 return {changes,removed};
}
function perPaperStroke(item){
 if(item.type==='line')return [[item.x,item.y],[item.x+item.w,item.y+item.h]];
 return item.linear?item.points:cutPath(item)||item.points;
}
function applyPaperChanges(layout,{changes,removed}){
 history(boardSnapshot(true));
 const pdfIds=new Set(importedPages(doc).map(item=>item.id));
 if(removed.size)detachConnections(removed);
 doc.items=doc.items.flatMap(item=>changes.get(item.id)??[item]);
 if(doc.pdf)doc.items=doc.items.map(item=>item.type==='image'&&item.locked&&!item.latex?
  {...item,pdfPage:pdfIds.has(item.id)}:item);
 doc.layout=layout;
 selected.clear();
 polylineId=null;
}
async function removePaperCell(cell){
 if(!doc||doc.readOnly)return;
 const grid=paperGrid(),board=doc,layout=doc.layout;
 if(!grid?.occupied(cell))return;
 finish();
 const moves=new Map([[cellKey(cell),null]]);
 const pending=paperItemChanges(grid,moves);
 if(pending.changes.size){
  const confirmed=await FolioDialog.ask('Удалить лист вместе с содержимым?',{
   title:'Удаление листа А4',acceptLabel:'Удалить',
  });
  if(!confirmed||doc!==board||doc.layout!==layout||doc.readOnly)return;
 }
 applyPaperChanges(updatedPaperLayout(grid,[[cell,false]]),paperItemChanges(grid,moves));
 draw();changed();
}
function finishPaperDrag(drag,release){
 if(!release)return false;
 updatePaperDrag(drag,release);
 const grid=paperGrid(),moves=paperMoves(grid,drag);
 if(!moves)return false;
 const occupancy=[...moves.keys()].map(key=>[key.split(',').map(Number),false]);
 for(const cell of moves.values())occupancy.push([cell,true]);
 applyPaperChanges(updatedPaperLayout(grid,occupancy),paperItemChanges(grid,moves));
 return true;
}
function updatePaperDrag(drag,event){
 const p=point(event),grid=paperGrid();
 drag.target=Math.hypot(p[0]-drag.start[0],p[1]-drag.start[1])*doc.view.z>=6?grid.cellAt(p):null;
 drag.insert=event.shiftKey;
}
