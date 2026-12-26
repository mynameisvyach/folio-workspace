'use strict';

const notesBoard=$('#notesBoard'),notesGraph=$('#notesGraph');
const graphHistory=new Map(),graphCameras=new Map(),readOnlyRoots=new Map();
let notesRendered=null,graphPointer=null;

const noteKey=title=>title.trim().toLocaleLowerCase('ru');
function noteLinks(text){
 return new Set(text.split('\n').flatMap(line=>inlineRuns(line).filter(run=>run.note).map(run=>noteKey(run.note))));
}
function rootNote(board){
 return board.notes.find(note=>note.id===(board.readOnly?(readOnlyRoots.get(board.id)||board.graphRoot):board.graphRoot))||board.notes[0];
}
function createNotesBoard(){
 const draft=ensureSetupDraft();
 if(!draft)return;
 const board=fresh('Новая заметка');
 board.kind='notes';
 board.notes=[];
 commitBoard(board,draft.id);
}
$('#tabNotes').onclick=createNotesBoard;

function graphCamera(board=doc){
 const id=board.id+'|'+(rootNote(board)?.id||'');
 if(!graphCameras.has(id))graphCameras.set(id,{x:0,y:0,z:.8});
 return graphCameras.get(id);
}
function focusNoteGraph(note,back=false){
 const previous=rootNote(doc);
 if(!note||previous?.id===note.id)return;
 const stack=graphHistory.get(doc.id)||[];
 if(!back&&previous)stack.push(previous.id);
 graphHistory.set(doc.id,stack);
 if(doc.readOnly)readOnlyRoots.set(doc.id,note.id);
 else{
  doc.graphRoot=note.id;
  doc.title=note.title;
  changed();
 }
 $('#graphPicker').hidden=true;
 documentList();
 renderNotesBoard();
}
function linkedSource(note,target){
 if(note.id===target.id||noteLinks(note.text).has(noteKey(target.title)))return note;
 return {...note,text:`${note.text}${note.text?'\n':''}[[${target.title}]]`};
}
function linkNotes(source,target){
 if(doc.readOnly||source===target)return;
 const updated=linkedSource(source,target);
 if(updated===source)return;
 if(updated.text.length>20000){
  $('#graphStatus').textContent='В этой заметке уже 20 000 символов.';
  return;
 }
 history();
 doc.notes=doc.notes.map(note=>note===source?updated:note);
 renderNotesBoard();
 changed();
}
const noteDetails=$('#noteDetails');
async function deleteNote(note){
 const board=doc;
 if(board.readOnly||!board.notes.includes(note))return;
 if(!await FolioDialog.ask(`Удалить заметку «${note.title}» и все её связи?`,{
  title:'Удаление заметки',acceptLabel:'Удалить',
 }))return;
 if(doc!==board||board.readOnly||!board.notes.includes(note))return;
 history();
 const rootDeleted=rootNote(doc)?.id===note.id;
 const key=noteKey(note.title);
 doc.notes=doc.notes.filter(item=>item!==note).map(item=>{
  const text=item.text.replace(inlineToken,(whole,link)=>link&&noteKey(link)===key?'':whole);
  const position=item.graphPosition?.root===note.id?undefined:item.graphPosition;
  const graphPositions=item.graphPositions&&Object.hasOwn(item.graphPositions,note.id)
   ?Object.fromEntries(Object.entries(item.graphPositions).filter(([id])=>id!==note.id)):item.graphPositions;
  return text===item.text&&position===item.graphPosition&&graphPositions===item.graphPositions?item:
   {...item,text,graphPosition:position,graphPositions};
 });
 if(rootDeleted){
  doc.graphRoot=rootNote(doc)?.id;
  doc.title=rootNote(doc)?.title||'Новая заметка';
  documentList();
 }
 noteDetails.close();
 renderNotesBoard();
 changed();
}
function editNotePage({existing=null,position=null,source=null}={}){
 const board=doc;
 if(textDialog.open||board.readOnly)return;
 openTextEditor([0,0],existing,(name,text)=>{
  if(!name||name.length>100||/[\[\]\r\n]/.test(name))return 'Введи название до 100 символов без квадратных скобок.';
  if(board.notes.some(note=>note.id!==existing?.id&&noteKey(note.title)===noteKey(name)))return 'Заметка с таким названием уже есть.';
  if(existing&&!board.notes.includes(existing))return 'Заметка изменилась в другой вкладке. Открой её снова.';
  if(source&&!board.notes.includes(source))return 'Исходная заметка изменилась. Проведи связь снова.';
  if(!existing&&board.notes.length>=1000)return 'На этой доске уже 1000 заметок.';
  const root=rootNote(board),id=existing?.id||crypto.randomUUID();
  const rename=existing&&existing.title!==name;
  const update=value=>rename?value.replace(inlineToken,(whole,link)=>link&&noteKey(link)===noteKey(existing.title)?`[[${name}]]`:whole):value;
  const entry={...existing,id,title:name,text:update(text)};
  if(!existing&&position&&root)entry.graphPosition={root:root.id,x:position[0],y:position[1]};
  const next=existing?
   board.notes.map(note=>note===existing?entry:{...note,text:update(note.text)}):
   [...board.notes.map(note=>note===source?linkedSource(note,entry):note),entry];
  if(next.some(note=>note.text.length>20000))return 'После обновления ссылок одна из заметок превышает 20 000 символов.';
  const oldCamera=!root?{...graphCamera(board)}:null;
  history();
  board.notes=next;
  if(!root||root.id===id){
   board.graphRoot=id;
   board.title=name;
   if(oldCamera&&position)Object.assign(graphCamera(board),{x:oldCamera.x-position[0],y:oldCamera.y-position[1],z:oldCamera.z});
   documentList();
  }
  renderNotesBoard();
  changed();
 });
}

function graphPosition(note,root){
 if(note.graphPositions&&Object.hasOwn(note.graphPositions,root.id))return note.graphPositions[root.id];
 return note.graphPosition?.root===root.id?note.graphPosition:null;
}
function graphLayout(board,root){
 if(!root)return [];
 const index=new Map(board.notes.map((note,order)=>[noteKey(note.title),{note,order,links:new Set(),neighbors:new Set(),x:0,y:0}]));
 for(const node of index.values())for(const key of noteLinks(node.note.text)){
  const target=index.get(key);
  if(!target)continue;
  node.links.add(target);
  if(target!==node){node.neighbors.add(target);target.neighbors.add(node);}
 }
 const center=index.get(noteKey(root.title));
 const centerPosition=graphPosition(root,root);
 if(centerPosition){center.x=centerPosition.x;center.y=centerPosition.y;}
 const seen=new Set([center]),rings=[];
 let frontier=[center];
 while(frontier.length){
  const next=[];
  for(const node of frontier)for(const neighbor of node.neighbors){
   if(seen.has(neighbor))continue;
   seen.add(neighbor);
   next.push(neighbor);
  }
  if(next.length)rings.push(next);
  frontier=next;
 }
 const local=[...index.values()].filter(node=>!seen.has(node)&&
  (node.note.graphPosition?.root===root.id||!node.note.graphPosition&&root===board.notes[0]));
 if(local.length)rings.push(local);
 let radius=0;
 const step=Math.min(140,2100/Math.max(1,rings.length));
 rings.forEach((ring,depth)=>{
  radius=Math.max(radius+step,ring.length<=1?0:Math.min(1900,46/Math.sin(Math.PI/ring.length)));
  ring.forEach((node,i)=>{
   const angle=-Math.PI/2+2*Math.PI*i/ring.length+depth*.52;
   const position=graphPosition(node.note,root);
   [node.x,node.y]=position?[position.x,position.y]:[Math.cos(angle)*radius,Math.sin(angle)*radius*.86];
  });
 });
 return [center,...rings.flat()];
}
function updateGraphCamera(){
 if(!notesRendered)return;
 const {x,y,z}=graphCamera();
 const rect=notesGraph.getBoundingClientRect();
 notesRendered.layer.setAttribute('transform',`translate(${rect.width/2} ${rect.height/2}) scale(${z}) translate(${-x} ${-y})`);
 updateViewportScrollbars({
  key:doc.id+'|graph|'+(notesRendered.root?.id||''),graph:true,zoom:z,size:[rect.width,rect.height],
  center:[x,y],bounds:notesRendered.bounds,
  move(index,value){graphCamera()[index===0?'x':'y']=value;updateGraphCamera();},
 });
}
function drawNotesGraph(board,root){
 const nodes=graphLayout(board,root),visible=new Set(nodes),layer=el('g'),byId=new Map();
 for(const source of nodes)for(const target of source.links){
  if(!visible.has(target))continue;
  if(source!==target&&target.links.has(source)&&source.order>target.order)continue;
  const edge=el(source===target?'path':'line',{class:'note-network-edge'});
  const refresh=()=>{
   if(source===target)edge.setAttribute('d',`M ${source.x+4} ${source.y-5} q 18 -23 29 -6 q 4 15 -26 15`);
   else for(const [key,value] of [['x1',source.x],['y1',source.y],['x2',target.x],['y2',target.y]])edge.setAttribute(key,value);
  };
  (source.edges||=new Set()).add(refresh);
  (target.edges||=new Set()).add(refresh);
  refresh();
  layer.append(edge);
 }
 for(const node of nodes){
  const {note,x,y}=node,size=note===root?10:7;
  const dot=el('g',{'data-note':note.id,'aria-label':note.title,tabindex:0,role:'button',class:'note-network-target'});
  dot.addEventListener('keydown',event=>{
   if(event.key==='Enter'||event.key===' '){event.preventDefault();openGraphNode(note);}
  });
  const title=el('title');
  title.textContent=note.title;
  const caption=el('text',{x,y:y+size+14,'text-anchor':'middle',class:'note-network-label'});
  caption.textContent=note.title.length>32?note.title.slice(0,31)+'…':note.title;
  dot.append(title,el('circle',{cx:x,cy:y,r:15,fill:'transparent'}),
   el('circle',{cx:x,cy:y,r:size,fill:note===root?'#b95332':'#a98c65',class:'note-network-node'}),caption);
  layer.append(dot);
  node.dot=dot;
  byId.set(note.id,node);
 }
 const trace=el('polyline',{class:'note-network-trace','pointer-events':'none'});
 layer.append(trace);
 notesGraph.replaceChildren(layer);
 return {layer,trace,byId,bounds:nodes.length?G.fromPoints(nodes.map(node=>[node.x,node.y])):null};
}
function renderNotesBoard(){
 notesBoard.hidden=doc?.kind!=='notes';
 if(notesBoard.hidden){clearGraphGesture();notesRendered=null;return false;}
 const root=rootNote(doc);
 if(notesRendered?.board!==doc) {
  clearGraphGesture();
  $('#graphPicker').hidden=true;
  $('#graphStatus').textContent='';
 }
 if(notesRendered?.board!==doc||notesRendered.notes!==doc.notes||notesRendered.root!==root){
  notesRendered={board:doc,notes:doc.notes,root,...drawNotesGraph(doc,root)};
 }
 notesGraph.classList.toggle('graph-locked',!!doc.readOnly);
 notesGraph.setAttribute('aria-label',root?`Граф заметки «${root.title}»`:'Граф новой заметки');
 $('#graphBack').hidden=!graphHistory.get(doc.id)?.length;
 $('#graphFind').hidden=!doc.notes.length;
 $('#graphHint').hidden=!!doc.readOnly;
 updateGraphCamera();
 return true;
}
function graphPoint(clientX,clientY){
 const rect=notesGraph.getBoundingClientRect(),{x,y,z}=graphCamera();
 return [Math.max(-1e6,Math.min(1e6,x+(clientX-rect.left-rect.width/2)/z)),
  Math.max(-1e6,Math.min(1e6,y+(clientY-rect.top-rect.height/2)/z))];
}
function nodeAt(element){
 const id=element?.closest?.('[data-note]')?.dataset.note;
 return notesRendered?.byId.get(id);
}
function openGraphNode(note){
 const board=doc;
 if(!board.notes.includes(note))return;
 $('#noteDetailsTitle').textContent=note.title;
 $('#noteEdit').hidden=$('#noteDelete').hidden=!!board.readOnly;
 $('#noteFocusGraph').hidden=rootNote(board)?.id===note.id;
 $('#noteEdit').onclick=()=>{if(doc===board){noteDetails.close();editNotePage({existing:note});}};
 $('#noteDelete').onclick=()=>{if(doc===board)deleteNote(note);};
 $('#noteFocusGraph').onclick=()=>{if(doc===board){noteDetails.close();focusNoteGraph(note);}};
 if(!noteDetails.open)noteDetails.showModal();
 const body=$('#noteDetailsBody');
 if(!note.text.trim())body.textContent='У заметки пока нет описания.';
 else showTextPreview(body,{text:note.text,x:0,y:18,size:18,color:'#292722'},title=>{
  const target=board.notes.find(item=>noteKey(item.title)===noteKey(title));
  if(doc===board&&target)openGraphNode(target);
 });
}
$('#noteDetailsClose').onclick=()=>noteDetails.close();
function showNodePosition(pointer,x,y){
 const node=pointer.node;
 node.x=Math.max(-1e6,Math.min(1e6,x));
 node.y=Math.max(-1e6,Math.min(1e6,y));
 node.dot.setAttribute('transform',`translate(${node.x-pointer.nodeX} ${node.y-pointer.nodeY})`);
 for(const refresh of node.edges||[])refresh();
}
function clearGraphGesture(cancelled=false){
 const pointer=graphPointer;
 graphPointer=null;
 notesGraph.classList.remove('graph-dragging');
 notesRendered?.trace.removeAttribute('points');
 if(cancelled&&pointer?.mode==='move'&&pointer.moved)showNodePosition(pointer,pointer.nodeX,pointer.nodeY);
 return pointer;
}
notesGraph.onpointerdown=event=>{
 if((event.button!==0&&event.button!==1)||graphPointer||!notesRendered)return;
 const middle=event.button===1,node=middle?null:nodeAt(event.target);
 const source=!middle&&event.shiftKey&&!doc.readOnly?(node||notesRendered.byId.get(rootNote(doc)?.id)):null;
 const mode=source?'link':node&&!doc.readOnly?'move':'pan';
 if(middle)event.preventDefault();
 const camera=graphCamera();
 graphPointer={id:event.pointerId,board:doc,node,source,mode,middle,x:event.clientX,y:event.clientY,camera:{...camera},moved:false,
  nodeX:node?.x,nodeY:node?.y,root:rootNote(doc)?.id,points:source?[[source.x,source.y]]:[]};
 $('#graphPicker').hidden=true;
 $('#graphStatus').textContent='';
 notesGraph.setPointerCapture(event.pointerId);
};
notesGraph.onpointermove=event=>{
 const pointer=graphPointer;
 if(pointer?.id!==event.pointerId||pointer.board!==doc)return;
 const dx=event.clientX-pointer.x,dy=event.clientY-pointer.y,z=pointer.camera.z;
 if(!pointer.moved&&Math.hypot(dx,dy)>4){
  pointer.moved=true;
  if(pointer.mode!=='link')notesGraph.classList.add('graph-dragging');
 }
 if(!pointer.moved)return;
 if(pointer.mode==='link'){
  const point=graphPoint(event.clientX,event.clientY),previous=pointer.points.at(-1);
  if(pointer.points.length<2000&&Math.hypot(point[0]-previous[0],point[1]-previous[1])*z>=2)pointer.points.push(point);
  notesRendered.trace.setAttribute('points',[...pointer.points,point].map(p=>p.join(',')).join(' '));
 }else if(pointer.mode==='move'){
  showNodePosition(pointer,pointer.nodeX+dx/z,pointer.nodeY+dy/z);
 }else{
  const camera=graphCamera();
  camera.x=pointer.camera.x-dx/z;
  camera.y=pointer.camera.y-dy/z;
  updateGraphCamera();
 }
};
notesGraph.onpointerup=event=>{
 if(graphPointer?.id!==event.pointerId)return;
 const pointer=clearGraphGesture();
 if(pointer.board!==doc||pointer.middle)return;
 if(pointer.mode==='move'&&pointer.moved){
  const {note,x,y}=pointer.node;
  if(doc.readOnly||!doc.notes.includes(note))return;
  if(x===pointer.nodeX&&y===pointer.nodeY)return;
  history();
  const graphPositions={...note.graphPositions,[pointer.root]:{x,y}};
  doc.notes=doc.notes.map(item=>item===note?{...item,graphPositions}:item);
  renderNotesBoard();
  changed();
 }else if(pointer.mode==='link'&&pointer.moved){
  if(!event.shiftKey||doc.readOnly)return;
  const target=nodeAt(document.elementFromPoint(event.clientX,event.clientY));
  if(target)linkNotes(pointer.source.note,target.note);
  else editNotePage({position:graphPoint(event.clientX,event.clientY),source:pointer.source.note});
 }else if(!pointer.moved){
  if(pointer.node)openGraphNode(pointer.node.note);
  else if(!doc.readOnly)editNotePage({position:graphPoint(event.clientX,event.clientY)});
 }
};
notesGraph.onpointercancel=notesGraph.onlostpointercapture=event=>{
 if(graphPointer?.id===event.pointerId)clearGraphGesture(true);
};
window.FolioStylus.suppressMiddlePaste(notesGraph);
notesGraph.addEventListener('wheel',event=>{
 event.preventDefault();
 if(graphPointer)return;
 const camera=graphCamera();
 if(event.ctrlKey||event.metaKey){
  if(!event.deltaY)return;
  const before=graphPoint(event.clientX,event.clientY);
  camera.z=Math.max(.08,Math.min(4,camera.z*(event.deltaY<0?1.12:1/1.12)));
  const after=graphPoint(event.clientX,event.clientY);
  camera.x+=before[0]-after[0];
  camera.y+=before[1]-after[1];
 }else{
  const unit=event.deltaMode===1?16:event.deltaMode===2?notesGraph.clientHeight:1;
  camera.x+=(event.shiftKey?(event.deltaX||event.deltaY):event.deltaX)*unit/camera.z;
  if(!event.shiftKey)camera.y+=event.deltaY*unit/camera.z;
 }
 updateGraphCamera();
},{passive:false});

$('#graphBack').onclick=()=>{
 const stack=graphHistory.get(doc.id);
 let note;
 while(stack?.length&&!note){
  const id=stack.pop();
  note=doc.notes.find(item=>item.id===id);
 }
 if(note)focusNoteGraph(note,true);
 else renderNotesBoard();
};
function showGraphMatches(){
 const query=noteKey($('#graphSearch').value),host=$('#graphMatches');
 const matches=doc.notes.filter(note=>noteKey(note.title).includes(query)).slice(0,30);
 host.replaceChildren(...matches.map(note=>{
  const button=document.createElement('button');
  button.type='button';
  button.textContent=note.title;
  button.onclick=()=>{$('#graphPicker').hidden=true;focusNoteGraph(note);};
  return button;
 }));
}
$('#graphFind').onclick=()=>{
 const panel=$('#graphPicker');
 panel.hidden=!panel.hidden;
 if(!panel.hidden){$('#graphSearch').value='';showGraphMatches();$('#graphSearch').focus();}
};
$('#graphSearch').oninput=showGraphMatches;
