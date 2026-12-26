'use strict';

const setupPanels={choices:'#newBoardChoices',file:'#fileSetup',pages:'#pageSetup',exam:'#examSetup',layout:'#layoutSetup'};
let setupSession=null,layoutPending=null;

function renderBoardSetup(){
 const step=setupSession&&setupSession.owner===doc?setupSession.step:loaded&&(!doc||doc.draft)?'choices':null;
 $('#boardSetup').hidden=!step;
 for(const [name,selector] of Object.entries(setupPanels))$(selector).hidden=name!==step;
 return !!step;
}
function ensureSetupDraft(){
 return doc?.draft?doc:!doc?createDraftTab():null;
}
function ownsSetup(session){
 return !!session&&session===setupSession&&session.owner===doc&&book.docs.includes(doc);
}
function releaseUpload(upload){
 if(upload)void api('board-pdf-cancel',upload).catch(()=>{});
}
function abandonBoardSetup(){
 releaseUpload(setupSession?.pdf?.upload);
 setupSession=null;
 examRequest=null;
 const pending=layoutPending;
 layoutPending=null;
 pending?.resolve(false);
 $('#examPassword').value='';
}
function setSetupStep(step){
 setupSession={owner:doc,step};
 draw();
 const heading=$(`${setupPanels[step]} h1,${setupPanels[step]} h2`);
 if(heading){heading.tabIndex=-1;heading.focus();}
 return setupSession;
}
function backToChoices(){
 abandonBoardSetup();
 draw();
 if(doc?.draft)$('#tabBlank').focus();
}

function updateLayoutFields(){
 const type=$('#layoutType').value,grid=type==='grid',pages=layoutPending?.pages.length||0;
 const columns=Math.max(1,Number($('#layoutCols').value)||1);
 const column=$('#layoutPageFlow').value==='column';
 const minimum=column?pages:Math.ceil(pages/columns);
 $('#layoutDimensions').hidden=!grid;
 $('#layoutPageFlowRow').hidden=!grid||!pages;
 $('#layoutOrientationRow').hidden=!layoutPending?.newBoard||type==='infinite';
 $('#layoutRows').min=Math.max(1,minimum);
 $('#layoutHint').textContent=type==='infinite'?'Без ограничения размера. В PDF попадут только занятые страницы А4.':
  grid?(pages?column?`Страницы пойдут сверху вниз по центральной колонке. Нужно минимум ${minimum} рядов.`:
   `Страницы заполняют сетку слева направо. При такой ширине нужно минимум ${minimum} рядов.`:
   'Укажи количество листов А4 по ширине и высоте.'):'Пустая доска открывается как один лист А4. Для документа размер определяется его страницами.';
}
function chooseLayout(board,{title='Тип импортированной доски',flowPages=false,newBoard=false,back=null}={}){
 if(layoutPending)return Promise.reject(Error('Сначала заверши настройку доски'));
 const layout=layoutOf(board),minimum=gridRequirements(board),pages=importedPages(board);
 const flow=flowPages?'column':documentFlow(board,pages);
 const cols=layout.type==='grid'?layout.cols:pages.length?Math.min(3,Math.max(1,Math.floor(GRID_LIMIT/pages.length))):minimum.empty?3:minimum.cols;
 $('#layoutTitle').textContent=title;
 $('#layoutType').value=layout.type;
 $('#layoutOrientation').value=layout.orientation||'portrait';
 $('#layoutPageFlow').value=flow;
 $('#layoutCols').value=cols;
 $('#layoutRows').value=layout.type==='grid'?layout.rows:pages.length|| (minimum.empty?3:minimum.rows);
 $('#layoutError').textContent='';
 setSetupStep('layout');
 return new Promise(resolve=>{layoutPending={board,resolve,pages,newBoard,back};updateLayoutFields();});
}
function cancelLayout(){
 const pending=layoutPending;
 abandonBoardSetup();
 if(pending?.back)pending.back();
 else draw();
}
function applyLayout(){
 if(!layoutPending||!ownsSetup(setupSession))return;
 const {board,resolve,pages,newBoard}=layoutPending;
 try{
  const existing=book.docs.includes(board);
  if(existing)finish();
  const before=existing?boardSnapshot(true,board):null;
  const type=$('#layoutType').value,cols=Number($('#layoutCols').value),rows=Number($('#layoutRows').value);
  if(type==='grid'&&pages.length){
   const flow=$('#layoutPageFlow').value;
   const layout=layoutOf(board);
   if(layout.type!=='grid'||layout.pageFlow!==flow||layout.cols!==cols||layout.rows!==rows){
    const next=placeImportedPages(board,pages,cols,rows,flow);
    Object.assign(board,{items:next.items,layout:next.layout,view:next.view});
   }
  }else setupLayout(board,type,cols,rows,layoutOf(board).showPages??false,newBoard?$('#layoutOrientation').value:layoutOf(board).orientation);
  layoutPending=null;
  setupSession=null;
  if(before){
   history(before,board);
   boardViews.set(board.id,{...board.view});
   saveBoardView();
   pointerContact=null;
   selected.clear();
   draw();
   changed();
  }
  resolve(true);
 }catch(error){$('#layoutError').textContent=error.message;}
}
$('#layoutType').onchange=updateLayoutFields;
$('#layoutCols').oninput=updateLayoutFields;
$('#layoutPageFlow').onchange=()=>{
 const {board,pages}=layoutPending;
 if(layoutOf(board).type!=='grid'){
  const cols=Math.max(1,Number($('#layoutCols').value)||1);
  $('#layoutRows').value=$('#layoutPageFlow').value==='column'?pages.length:Math.ceil(pages.length/cols);
 }
 updateLayoutFields();
};
$('#cancelLayout').onclick=cancelLayout;
$('#applyLayout').onclick=applyLayout;
$('#tabBlank').onclick=async()=>{
 const draft=ensureSetupDraft();
 if(!draft)return;
 const board=fresh();
 board.layout={type:'fixed',showPages:false,bounds:{x:0,y:0,w:PAGE_W,h:PAGE_H}};
 if(await chooseLayout(board,{title:'Пустая доска',newBoard:true}))commitBoard(board,draft.id);
};

async function prepareImportedBoard(result,session=null,matchOrientation=false){
 if(result.editable){
  const board=structuredClone(result.editable);
  board.title=String(board.title||'Импортированная доска');
  board.id=crypto.randomUUID();
  for(const item of board.items)item.id||=crypto.randomUUID();
  board.layout||={type:'infinite',showPages:false};
  return board;
 }
 const board=fresh(result.title||'PDF');
 if(result.subject)board.exam={subject:result.subject,variant:result.variant,ids:result.problems||[],
  positions:result.positions,missing:result.missing,rows:[],completed:0,orderVersion:2};
 let orientation;
 for(const [i,src] of result.pages.entries()){
  const image=new Image();
  image.src=src;
  await image.decode();
  if(session&&!ownsSetup(session))return null;
  if(matchOrientation&&i===0)orientation=image.naturalWidth>image.naturalHeight?'landscape':'portrait';
  const [pageWidth,pageHeight]=pageSize(orientation);
  const scale=Math.min(pageWidth/image.naturalWidth,pageHeight/image.naturalHeight);
  const w=image.naturalWidth*scale,h=image.naturalHeight*scale;
  board.items.push({id:crypto.randomUUID(),type:'image',x:(pageWidth-w)/2,y:i*pageHeight+(pageHeight-h)/2,w,h,src,locked:true});
 }
 const [width,pageHeight]=pageSize(orientation);
 const height=Math.max(1,result.pages.length)*pageHeight;
 board.pdf={width,height,pages:result.pages.length};
 board.layout={type:'fixed',showPages:false,bounds:{x:0,y:0,w:width,h:height},...(orientation?{orientation}:{})};
 return board;
}

async function openPages(result,draftId=doc?.draft?doc.id:null,session=null,back=null){
 const board=await prepareImportedBoard(result,session);
 if(!board||session&&!ownsSetup(session))return false;
 if(draftId&&!book.docs.some(tab=>tab.id===draftId&&tab.draft))return false;
 if(board.kind!=='notes'&&!await chooseLayout(board,{flowPages:!result.editable,back}))return false;
 if(!commitBoard(board,draftId))return false;
 await persist();
 if(board.exam?.ids.length)startAnswers(board);
 return true;
}

async function openDesktopPDF(key){
 const status=$('#status');
 if(!key)return;
 status.dataset.pdfOpen='';
 status.textContent='Открываю PDF…';
 try{
  const existing=book.docs.find(board=>board.id===key);
  if(existing)switchDoc(key);
  else{
   const result=await api('desktop-pdf-get',key);
   const board=await prepareImportedBoard(result,null,true);
   board.id=key;
   if(!result.editable)setupLayout(board,'fixed',1,board.pdf.pages,false);
   finish();
   commitBoard(board,null);
   await persist();
   if(board.exam?.ids.length)startAnswers(board);
  }
  await api('desktop-pdf-done',key).catch(()=>{});
  status.textContent='';
  delete status.dataset.pdfOpen;
  if(window.parent!==window)window.parent.studyPDFOpened?.(key);
  return true;
 }catch(error){status.textContent='PDF не открыт: '+error.message;return false;}
}
window.studyOpenPDF=key=>{
 if(!loaded||gesture||setupSession||document.querySelector('dialog[open]'))return null;
 return openDesktopPDF(key);
};

const fileInput=$('#setupFile');
function showFileSetup(){
 fileInput.value='';
 fileInput.disabled=false;
 $('#fileError').textContent='';
 setSetupStep('file');
}
$('#tabFile').onclick=()=>{if(ensureSetupDraft())showFileSetup();};
$('#fileBack').onclick=backToChoices;
fileInput.onchange=async()=>{
 const file=fileInput.files[0],session=setupSession;
 if(!file||!ownsSetup(session))return;
 const status=$('#fileError');
 fileInput.disabled=true;
 status.textContent='Подготавливаю файл…';
 try{
  if(file.size>150*1024**2)throw Error('Максимальный размер файла — 150 МБ.');
  const draftId=session.owner.id;
  if(/\.json$/i.test(file.name)){
   const content=JSON.parse(await file.text());
   if(content.format==='folio-board-backup-1'&&Array.isArray(content.docs)&&content.docs.length){
    const boards=[];
    for(const entry of content.docs){
     const board=await api('board-validate',entry);
     if(!ownsSetup(session))return;
     board.id=crypto.randomUUID();
     for(const item of board.items)item.id||=crypto.randomUUID();
     boards.push(board);
    }
    const index=book.docs.indexOf(session.owner);
    book.docs.splice(index,1,...boards);
    switchDoc(boards[0].id);
    changed();
    await persist();
   }else throw Error('Выбери резервную копию Folio.');
   return;
  }
  const src=await new Promise((resolve,reject)=>{
   const reader=new FileReader();
   reader.onload=()=>resolve(String(reader.result));
   reader.onerror=()=>reject(reader.error);
   reader.readAsDataURL(file);
  });
  if(!ownsSetup(session))return;
  if(/\.pdf$/i.test(file.name)){
   const pdf=await api('board-pdf-info',{name:file.name,data:src.split(',')[1]});
   if(!ownsSetup(session)){releaseUpload(pdf.upload);return;}
   $('#pageInfo').textContent='Всего страниц: '+pdf.pages;
   $('#pageRanges').value='';
   $('#pageError').textContent='';
   $('#confirmPages').disabled=false;
   $('#pageImportHint').textContent=pdf.editable?'Все страницы восстановят редактируемую доску. При выборе части страницы импортируются как фон.':'Оставь поле пустым для всех страниц.';
   setSetupStep('pages').pdf=pdf;
  }else await openPages({title:file.name,pages:[src]},draftId,session,showFileSetup);
 }catch(error){
  if(ownsSetup(session))status.textContent=error.message;
 }finally{
  if(ownsSetup(session)){fileInput.disabled=false;fileInput.value='';}
 }
};
function backFromPages(){abandonBoardSetup();showFileSetup();}
$('#cancelPages').onclick=backFromPages;
$('#confirmPages').onclick=async()=>{
 const session=setupSession;
 if(!ownsSetup(session)||!session.pdf)return;
 $('#confirmPages').disabled=true;
 $('#pageError').textContent='Загружаю выбранные страницы…';
 try{
  const result=await api('board-pdf',{upload:session.pdf.upload,pages:$('#pageRanges').value});
  if(!ownsSetup(session))return;
  session.pdf=null;
  await openPages(result,session.owner.id,session,showFileSetup);
 }catch(error){
  if(ownsSetup(session)){
   if(session.pdf)$('#pageError').textContent=error.message;
   else{showFileSetup();$('#fileError').textContent=error.message;}
  }
 }finally{
  if(ownsSetup(session))$('#confirmPages').disabled=false;
 }
};

const examVariant=$('#variant'),examLogin=$('#loginForm'),examStatus=$('#examStatus');
let examRequest=null,examNeedsLogin=false;
function showExamAccount(account){
 $('#accountStatus').textContent=account.authenticated?'Есть сохранённая сессия Решу ЕГЭ':'';
 $('#logout').hidden=!account.authenticated;
}
function setExamLogin(required){
 examNeedsLogin=required;
 examLogin.hidden=!required;
 $('#loadExam').hidden=required;
}
async function importExam(credentials){
 if(examRequest)return;
 const session=setupSession;
 if(!ownsSetup(session)||session.step!=='exam')return;
 const request={value:examVariant.value.trim()};
 examRequest=request;
 examVariant.disabled=$('#loadExam').disabled=$('#login').disabled=$('#logout').disabled=true;
 const active=()=>examRequest===request&&ownsSetup(session);
 let signingIn=!!credentials;
 $('#examPrintLink').hidden=true;
 try{
  if(credentials){
   examStatus.textContent='Выполняю вход…';
   const account=await api('exam-login',{value:request.value,...credentials});
   if(!active())return;
   showExamAccount(account);
   signingIn=false;
  }
  examStatus.textContent='Проверяю доступ и загружаю вариант…';
  const result=await api('exam-import',{value:request.value});
  if(!active())return;
  await openPages(result,session.owner.id,session,showExamSetup);
 }catch(e){
  if(!active())return;
  examStatus.textContent=!signingIn&&credentials&&e.code==='exam-login-required'
   ? 'Решу ЕГЭ принял вход, но в сессии Folio задания по этой ссылке всё ещё закрыты. Открой версию для печати в браузере, где вариант уже доступен.'
   : e.message;
  if(e.code==='exam-print-unavailable'||(!signingIn&&credentials&&e.code==='exam-login-required')){
   const url=new URL(request.value);
   url.searchParams.set('print','true');
   $('#examPrintLink').href=url.href;
   $('#examPrintLink').hidden=false;
  }
  setExamLogin(e.code==='exam-login-required'||signingIn);

 }finally{
  if(examRequest===request){
   const focusLogin=active()&&examNeedsLogin;
   examRequest=null;
   if(ownsSetup(session))examVariant.disabled=$('#loadExam').disabled=$('#login').disabled=$('#logout').disabled=false;
   if(focusLogin)$('#examUser').focus();
  }
 }
}
function resetExamDialog(){
 examRequest=null;
 examVariant.disabled=$('#loadExam').disabled=$('#login').disabled=$('#logout').disabled=false;
 $('#examPassword').value='';
 examStatus.textContent='';
 $('#examPrintLink').hidden=true;
 setExamLogin(false);
}
function showExamSetup(){
 resetExamDialog();
 showExamAccount({authenticated:false});
 const session=setSetupStep('exam');
 api('exam-status').then(account=>{if(ownsSetup(session)&&!examRequest)showExamAccount(account);}).catch(()=>{});
}
$('#tabExam').onclick=()=>{if(ensureSetupDraft())showExamSetup();};
$('#closeExam').onclick=backToChoices;
examVariant.oninput=()=>{examStatus.textContent='';$('#examPrintLink').hidden=true;setExamLogin(false)};
examVariant.onkeydown=e=>{if(e.key==='Enter'&&!examNeedsLogin){e.preventDefault();void importExam()}};
examLogin.onsubmit=e=>{
 e.preventDefault();
 const password=$('#examPassword').value;
 $('#examPassword').value='';
 void importExam({user:$('#examUser').value,password});
};
$('#loadExam').onclick=()=>importExam();
$('#logout').onclick=async()=>{
 const session=setupSession;
 try{
  const account=await api('exam-logout');
  if(ownsSetup(session)){showExamAccount(account);examStatus.textContent='Сохранённая сессия удалена.';}
 }catch(e){if(ownsSetup(session))examStatus.textContent=e.message;}
};
window.addEventListener('keydown',event=>{
 if(event.key!=='Escape'||event.defaultPrevented||!setupSession||document.querySelector('dialog[open]'))return;
 if(setupSession.step==='layout')cancelLayout();
 else if(setupSession.step==='pages')backFromPages();
 else backToChoices();
});
