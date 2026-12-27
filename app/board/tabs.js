'use strict';
let menuDocId=null,draggedTabId=null,exportingBoard=false;
function reorderBoard(source,target,after=false){const from=book.docs.findIndex(d=>d.id===source);if(from<0||source===target||!book.docs.some(d=>d.id===target))return;const [moved]=book.docs.splice(from,1);const to=book.docs.findIndex(d=>d.id===target);book.docs.splice(to+(after?1:0),0,moved);documentList();changed()}
const lockIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
async function renameBoard(d){
 if(!d||d.readOnly)return;
 const title=await FolioDialog.text('Название доски',d.title);
 if(title?.trim()&&book.docs.includes(d)&&!d.readOnly){
  d.title=title.trim();
  documentList();
  changed();
 }
}
function selectBoardTab(board){
 if(board.id===doc?.id)return;
 finish();
 closeTabMenu();
 switchDoc(board.id,true);
}
function documentList(){
 const host=$('#boardTabs');host.replaceChildren();
 for(const d of book.docs){
  const tab=document.createElement('div');tab.className='board-tab';tab.classList.toggle('active',d.id===doc?.id);tab.dataset.docId=d.id;
  const title=document.createElement('button');title.className='tab-title';title.setAttribute('role','tab');title.setAttribute('aria-selected',String(d.id===doc?.id));title.draggable=true;title.title=d.title+(d.readOnly?' · Только просмотр':' · Двойной клик — переименовать');
  if(d.readOnly){const badge=document.createElement('span');badge.className='tab-lock';badge.innerHTML=lockIcon;badge.setAttribute('aria-label','Заблокирована');title.append(badge)}
  const name=document.createElement('span');name.textContent=d.title;title.append(name);title.onclick=()=>selectBoardTab(d);title.ondblclick=e=>{e.preventDefault();renameBoard(d)};
  const close=document.createElement('button');
  close.className='tab-close';
  close.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
  close.title=d.readOnly?'Сними блокировку, чтобы удалить доску':'Удалить доску';
  close.setAttribute('aria-label','Удалить доску «'+d.title+'»');
  close.disabled=!!d.readOnly;
  close.onclick=()=>deleteBoard(d);
  tab.append(title,close);tab.oncontextmenu=e=>{e.preventDefault();showTabMenu(d,e.clientX,e.clientY)};
  title.onkeydown=e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){e.preventDefault();const r=tab.getBoundingClientRect();showTabMenu(d,r.left,r.bottom)}};
  title.ondragstart=e=>{draggedTabId=d.id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',d.id);tab.classList.add('dragging')};
  title.ondragend=()=>{draggedTabId=null;document.querySelectorAll('.board-tab').forEach(t=>t.classList.remove('dragging','drop-before','drop-after'))};
  tab.ondragover=e=>{if(!draggedTabId||draggedTabId===d.id)return;e.preventDefault();e.dataTransfer.dropEffect='move';const r=tab.getBoundingClientRect(),after=e.clientX>r.left+r.width/2;tab.classList.toggle('drop-before',!after);tab.classList.toggle('drop-after',after)};
  tab.ondragleave=()=>tab.classList.remove('drop-before','drop-after');
  tab.ondrop=e=>{if(!draggedTabId)return;e.preventDefault();const r=tab.getBoundingClientRect();reorderBoard(draggedTabId,d.id,e.clientX>r.left+r.width/2);draggedTabId=null};
  const previousKey=title.onkeydown;title.onkeydown=e=>{if(e.key==='F2'){e.preventDefault();if(!e.repeat)renameBoard(d)}else if(e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const i=book.docs.indexOf(d),next=book.docs[i+(e.key==='ArrowLeft'?-1:1)];if(next){reorderBoard(d.id,next.id,e.key==='ArrowRight');document.querySelector(`[data-doc-id="${d.id}"] .tab-title`)?.focus()}}else previousKey(e)};
  host.append(tab);
 }
}
function showTabMenu(d,x,y){
 menuDocId=d.id;const menu=$('#tabMenu');menu.hidden=false;
 $('#export').disabled=$('#printBoard').disabled=exportingBoard||!!d.draft;$('#lockBoard').disabled=!!d.draft;$('#lockBoard').textContent=d.readOnly?'Снять блокировку':'Заблокировать доску';$('#changeLayout').disabled=!!d.readOnly||!!d.draft||d.kind==='notes';$('#removeBoard').disabled=!!d.readOnly;
 $('#pageGuides').checked=!!layoutOf(d).showPages;$('#pageGuides').disabled=!!d.readOnly;
 $('#pageGuideLabel').hidden=!!d.draft||d.kind==='notes'||layoutOf(d).type!=='infinite';
 menu.style.left=Math.max(8,Math.min(x,window.innerWidth-270))+'px';menu.style.top=Math.max(8,Math.min(y,window.innerHeight-menu.offsetHeight-8))+'px';$('#export').focus();
}
function closeTabMenu(){$('#tabMenu').hidden=true}
function menuDoc(){return book.docs.find(d=>d.id===menuDocId)}
document.addEventListener('pointerdown',e=>{if(!$('#tabMenu').contains(e.target))closeTabMenu()});
window.addEventListener('keydown',e=>{if(e.key==='Escape')closeTabMenu()});window.addEventListener('resize',()=>{closeTabMenu();if(doc)draw()});
window.studyRenameBoard=()=>{
 if(!loaded||document.querySelector('dialog[open]'))return;
 renameBoard(doc);
};
let boardTabPrefix=0;
window.studyResetBoardTabShortcut=()=>{boardTabPrefix=0};
window.studyHandleBoardTabShortcut=event=>{
 if(event.type==='keyup'){
  if(!event.ctrlKey)boardTabPrefix=0;
  return;
 }
 const digit=/^Digit([0-9])$/.exec(event.code)?.[1];
 if(digit===undefined||!event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||
    event.defaultPrevented||event.isComposing||!loaded||setupSession||
    document.querySelector('dialog[open]')){
  boardTabPrefix=0;
  return;
 }
 if(event.repeat)return event.preventDefault();
 const combined=boardTabPrefix*10+Number(digit);
 const number=combined&&book.docs[combined-1]?combined:Number(digit)||10;
 const board=book.docs[number-1];
 if(!board)return;
 event.preventDefault();
 boardTabPrefix=number;
 selectBoardTab(board);
};
window.addEventListener('keydown',window.studyHandleBoardTabShortcut);
window.addEventListener('keyup',window.studyHandleBoardTabShortcut);
window.addEventListener('blur',window.studyResetBoardTabShortcut);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden)window.studyResetBoardTabShortcut();
});
window.addEventListener('keydown',event=>{
 if(event.key!=='F2'||event.defaultPrevented||event.repeat||
    event.target.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName))return;
 event.preventDefault();
 window.studyRenameBoard();
});
$('#rename').onclick=()=>renameBoard(doc);
$('#lockBoard').onclick=()=>{const d=menuDoc();if(!d)return;if(d===doc){finish();pointerContact=null;selected.clear();lastSheetTap=null;window.FolioStylus?.reset()}d.readOnly=!d.readOnly;closeTabMenu();documentList();draw();changed()};
$('#pageGuides').onchange=e=>{const d=menuDoc();if(!d)return;d.layout={...layoutOf(d),showPages:e.target.checked};if(d===doc)draw();changed()};
async function deleteBoard(d){
 closeTabMenu();
 if(!d||d.readOnly||!book.docs.includes(d))return;
 if((d.items.length||d.notes?.length||d.exam||d.pdf)&&!await FolioDialog.ask('Удалить доску «'+d.title+'»?',{
  title:'Удаление доски',acceptLabel:'Удалить',
 }))return;
 if(d.readOnly||!book.docs.includes(d))return;
 if(d===doc)finish();
 await removeDoc(d.id).catch(()=>{ /* persist() shows the save error. */ });
}
$('#removeBoard').onclick=()=>deleteBoard(menuDoc());
$('#changeLayout').onclick=()=>{
 const board=menuDoc();
 closeTabMenu();
 if(!board||board.readOnly||board.kind==='notes')return;
 if(doc!==board){finish();switchDoc(board.id);}
 void chooseLayout(board,{title:'Изменить тип доски'});
};
$('#export').onclick=async()=>{
 const target=menuDoc();
 if(!target||target.draft||exportingBoard)return;
 if(target===doc)finish();
 exportingBoard=true;
 $('#export').disabled=$('#printBoard').disabled=true;
 closeTabMenu();
 try{
  const snapshot=structuredClone(target);
  const local=['localhost','127.0.0.1'].includes(location.hostname);
  let result=await exportBoardPDF(snapshot,local?'create':null);
  if(result?.conflict){
   const choice=await choosePDFConflict(result.conflict);
   if(choice!=='replace'&&choice!=='copy')return;
   result=await exportBoardPDF(snapshot,choice);
  }
  if(result?.saved)$('#status').textContent='Сохранено в «Загрузки»: '+result.saved;
  else if(result?.download)downloadBoardPDF(result.download);
  else throw Error('Экспорт не создан');
 }catch(error){void FolioDialog.notice(error.message,'Не удалось сохранить PDF')}
 finally{
  exportingBoard=false;
  $('#export').disabled=$('#printBoard').disabled=!!menuDoc()?.draft;
 }
};
$('#printBoard').onclick=async()=>{
 const target=menuDoc();
 if(!target||target.draft||exportingBoard)return;
 closeTabMenu();
 const preview=window.open('about:blank','_blank');
 if(!preview){
  void FolioDialog.notice('Разреши открытие новых вкладок для Folio и запусти печать ещё раз.','Не удалось открыть печать');
  return;
 }
 preview.opener=null;
 preview.document.title='Folio · Печать';
 preview.document.body.textContent='Подготовка доски к печати…';
 exportingBoard=true;
 try{
  if(target===doc)finish();
  const result=await exportBoardPDF(structuredClone(target),'print');
  if(preview.closed)return;
  if(!result?.url)throw Error('Документ для печати не создан');
  preview.location.replace(new URL(result.url,location.origin));
 }catch(error){
  if(!preview.closed)preview.close();
  void FolioDialog.notice(error.message,'Не удалось подготовить печать');
 }finally{
  exportingBoard=false;
  $('#export').disabled=$('#printBoard').disabled=!!menuDoc()?.draft;
 }
};

function createDraftTab(){if(!loaded)return;finish();const d=fresh('Новая вкладка');d.draft=true;book.docs.push(d);switchDoc(d.id);changed();return d;}
function commitBoard(board,draftId){
 const index=book.docs.findIndex(tab=>tab.id===draftId&&tab.draft);
 if(draftId&&index<0)return false;
 if(index>=0){
  board.id=book.docs[index].id;
  boardHistory.delete(board.id);
  if(board.view)boardViews.set(board.id,{...board.view});
  else boardViews.delete(board.id);
  book.docs.splice(index,1,board);
 }else book.docs.push(board);
 switchDoc(board.id);
 changed();
 return true;
}

$('#new').onclick=createDraftTab;
$('#import').onclick=createDraftTab;

function refreshTabState(){document.querySelectorAll('.board-tab').forEach(tab=>{const active=tab.dataset.docId===doc?.id;tab.classList.toggle('active',active);tab.querySelector('.tab-title').setAttribute('aria-selected',String(active))})}

loadBoardWorkspace();
