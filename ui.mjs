import {convertLatexToMarkup} from 'mathlive';
import * as M from './model.mjs';
import {noteTypeLabel} from './labels.mjs';
import {collectionTools} from './collection-ui.mjs';
import {configureFormulaKeyboard} from './formula-keyboard.mjs';
const $=s=>document.querySelector(s), main=$('#main'),dialog=$('#dialog');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const types={basic:'Вопрос → ответ',reverse:'Вопрос ↔ ответ',cloze:'Пропуски',choice:'Выбор ответа'};
let data=M.empty(),rev=0,route='home',selectedDeck=null,lastDeck=localStorage.getItem('folio-last-deck'),saveChain=Promise.resolve(),saveError=null,session=null,focusedField=null,editorNote=null,dirtyEditor=false,editorRange=null,editingFormula=null,tick;
function error(e){$('#error').textContent=e.message||String(e);$('#error').hidden=false}$('#error').onclick=()=>$('#error').hidden=true;
async function api(action,payload){const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Study-Token':window.LOCAL_TOKEN},body:JSON.stringify({action,payload})});const body=await r.json();if(!r.ok||body.error)throw Error(body.error||'Сервер недоступен');return body.value}
let savingCards=0;
function persist(candidate=data){const snapshot=structuredClone(candidate);savingCards++;saveChain=saveChain.catch(()=>{}).then(async()=>{rev=await api('cards-save',{rev,data:snapshot});if(candidate!==data)data=candidate;saveError=null}).catch(e=>{saveError=e;error(e)}).finally(()=>savingCards--);return saveChain}
function on(id,fn){$('#'+id)?.addEventListener('click',()=>Promise.resolve().then(fn).catch(error))}
function safeHtml(html){const template=document.createElement('template');template.innerHTML=html||'';const allowed=new Set(['B','STRONG','I','EM','U','S','BR','P','DIV','UL','OL','LI','SPAN','SUB','SUP','IMG','AUDIO']);for(const node of [...template.content.querySelectorAll('*')]){if(['SCRIPT','STYLE','IFRAME','OBJECT','SVG','MATH','LINK'].includes(node.tagName)){node.remove();continue}if(!allowed.has(node.tagName)){node.replaceWith(...node.childNodes);continue}const media=['IMG','AUDIO'].includes(node.tagName)?node.getAttribute('src'):null;const latex=node.tagName==='SPAN'?node.getAttribute('data-latex'):null;for(const a of [...node.attributes])node.removeAttribute(a.name);if(media){if(/^\/media\/[A-Za-z0-9_.%-]+$/.test(media)){node.setAttribute('src',media);if(node.tagName==='AUDIO')node.controls=true;else node.alt='Изображение';node.contentEditable='false'}else node.remove();}if(latex!==null){node.setAttribute('data-latex',latex);node.textContent='';node.className='formula-chip';node.contentEditable='false'}}return template.innerHTML}
function formulas(host,editing=false){for(const n of host.querySelectorAll('[data-latex]')){try{n.innerHTML=convertLatexToMarkup(n.dataset.latex,{displayMode:false});}catch{n.textContent=n.dataset.latex}n.className=editing?'formula-chip':'math-render';if(editing)n.contentEditable='false'}}
function richHTML(html){const el=document.createElement('div');el.innerHTML=safeHtml(html);formulas(el);return el.innerHTML}
function plain(html){const el=document.createElement('div');el.innerHTML=safeHtml(html);for(const n of el.querySelectorAll('[data-latex]'))n.textContent=n.dataset.latex;return el.textContent.trim()|| (el.querySelector('img,audio')?'Вложение':'')}
function deckOptions(value,exclude=null){const banned=exclude?M.descendants(data,exclude):new Set();return data.decks.filter(d=>!banned.has(d.id)).sort((a,b)=>M.path(data,a.id).localeCompare(M.path(data,b.id),'ru')).map(d=>`<option value="${esc(d.id)}" ${d.id===value?'selected':''}>${esc(M.path(data,d.id))}</option>`).join('')}
function modal(html){dialog.innerHTML=html;dialog.showModal()}
function download(object,name){const url=URL.createObjectURL(new Blob([JSON.stringify(object,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000)}
let navigationPending=false;
async function navigate(next,deck=null){
 if(navigationPending||savingCards)return;
 navigationPending=true;
 try{
  if(dirtyEditor&&!await FolioDialog.ask('Выйти без сохранения этой карточки?',{acceptLabel:'Выйти'}))return;
  navigationEpoch++;
  if(route==='board'){
   const frame=$('#boardFrame')?.contentWindow;
   try{await frame?.studyBoardFlush?.()}
   catch(err){
    if(!frame?.studyBoardBackup||!await FolioDialog.ask('Доска не сохранилась. Скачать локальную копию и выйти?\n'+err.message))return;
    frame.studyBoardBackup();
   }
  }
  if(next==='cards'){
   await saveChain;
   if(saveError)throw saveError;
  }
  if(session){
   await api('anki-review-close',session.token);
   session=null;
   clearInterval(tick);
  }
  if(next==='cards')await reloadCards();
  dirtyEditor=false;
  route=next;
  selectedDeck=deck;
  main.className=next==='board'?'board-route':'';
  if(next==='home'){
   if(location.hash==='#board')window.history.replaceState(null,'',location.pathname+location.search);
   home();
  }
  else if(next==='board'){
   const frame=document.createElement('iframe');
   frame.id='boardFrame';
   frame.title='Доска Folio';
   frame.src='/board/index.html'+(/^#open-pdf=[a-f0-9]{32}$/.test(location.hash)?location.hash:'');
   main.replaceChildren(frame);
   frame.focus();
  }else if(deck)overview(deck);
  else decks();
 }finally{
  navigationPending=false;
 }
}
window.addEventListener('keydown',event=>{
 if(route!=='board'||document.querySelector('dialog[open]'))return;
 const boardWindow=$('#boardFrame')?.contentWindow;
 if(event.key==='F2'&&!event.repeat){
  event.preventDefault();
  boardWindow?.studyRenameBoard?.();
 }else boardWindow?.studyHandleBoardTabShortcut?.(event);
});
window.addEventListener('keyup',event=>{
 if(route==='board')$('#boardFrame')?.contentWindow.studyHandleBoardTabShortcut?.(event);
});
window.addEventListener('blur',()=>{
 if(route==='board')$('#boardFrame')?.contentWindow.studyResetBoardTabShortcut?.();
});
on('home',()=>navigate('home'));
function home(){main.innerHTML=`<section class="home"><h1>Рабочее пространство</h1><div class="destinations"><button class="destination" id="goBoard"><svg viewBox="0 0 48 48"><rect x="7" y="6" width="34" height="36" rx="3"/><path d="m14 30 6-13 6 16 7-13M14 36h20"/></svg><strong>Доска</strong><span class="arrow">↗</span></button><button class="destination" id="goCards"><svg viewBox="0 0 48 48"><path d="m7 15 26-9 10 29-26 9z"/><rect x="7" y="10" width="28" height="31" rx="3" fill="var(--surface)"/><path d="M14 21h14M14 27h9"/></svg><strong>Карточки</strong><span class="arrow">↗</span></button></div></section>`;on('goBoard',()=>navigate('board'));on('goCards',()=>navigate('cards'))}
function deckForm(parent=null,id=null,after=null){const d=data.decks.find(x=>x.id===id);modal(`<div class="row"><h2>${d?'Изменить колоду':'Новая колода'}</h2><button class="icon" id="closeDialog">×</button></div><form id="deckForm"><label>Название<input id="deckName" value="${esc(d?.name||'')}" maxlength="120" required autofocus></label><label>Внутри колоды<select id="deckParent"><option value="">Без родительской колоды</option>${deckOptions(d?.parent||parent,id)}</select></label><details><summary>Настройки повторения этой колоды</summary><p><small>Пустое поле использует общую настройку.</small></p><label>Новых в день<input id="deckNew" type="number" min="0" max="9999" value="${d?.settings?.newLimit??''}"></label><label>Повторений в день<input id="deckReview" type="number" min="0" max="9999" value="${d?.settings?.reviewLimit??''}"></label><label>Цель запоминания, %<input id="deckRetention" type="number" min="70" max="99" value="${d?.settings?.retention?Math.round(d.settings.retention*100):''}"></label></details><button class="primary">${d?'Сохранить':'Создать колоду'}</button></form>`);on('closeDialog',()=>dialog.close());$('#deckForm').onsubmit=async e=>{e.preventDefault();const name=$('#deckName').value.trim();if(!name)return;const p=$('#deckParent').value||null;if(data.decks.some(x=>x.id!==id&&x.parent===p&&x.name.toLowerCase()===name.toLowerCase()))return error(Error('Такая колода уже есть'));const prefs={};for(const [field,k,factor]of [['deckNew','newLimit',1],['deckReview','reviewLimit',1],['deckRetention','retention',.01]]){if($('#'+field).value!=='')prefs[k]=Number($('#'+field).value)*factor;}if(savingCards)return;const nid=id||M.uuid(),candidate=structuredClone(data),replacement={id:nid,name,parent:p,settings:prefs};if(d)Object.assign(candidate.decks.find(row=>row.id===id),replacement);else candidate.decks.push(replacement);await persist(candidate);if(saveError)return;dialog.close();if(after)after(nid);else selectedDeck?overview(selectedDeck):decks()}}
const collapsedDecks=new Set();
try{for(const id of JSON.parse(localStorage.getItem('folio-collapsed-decks')||'[]'))collapsedDecks.add(id)}catch{}
function decks(){main.innerHTML=`<div class="page-head row"><div><p class="eyebrow">Твои знания</p><h1>Карточки</h1></div><div class="actions"><button id="cardsHelp" class="help-icon" title="Инструкция по карточкам" aria-label="Инструкция по карточкам">?</button><button id="collectionBrowser">Коллекция</button><button id="recordTypes">Типы записей</button><button id="filteredDeck">Фильтрованное повторение</button><button id="collectionStats">Статистика</button><button class="primary" id="newDeck">＋ Колода</button></div></div>${!data.decks.length?'<div class="empty"><h2>Всё начинается с первой колоды</h2><p>Собери вопросы, формулы или слова, которые хочешь запомнить.</p><button id="firstDeck">Создать колоду</button></div>':'<div class="deck-list" id="deckList"></div>'}`;on('cardsHelp',()=>tools.help());on('newDeck',()=>deckForm());on('firstDeck',()=>deckForm());
on('collectionBrowser',()=>tools.browse());on('recordTypes',()=>tools.types());
on('filteredDeck',()=>tools.filters());on('collectionStats',()=>tools.stats());const host=$('#deckList');if(!host)return;const children=new Map();
for(const deck of data.decks){
 if(!children.has(deck.parent))children.set(deck.parent,[]);
 children.get(deck.parent).push(deck);
}
function rows(parent,depth,container){
 for(const d of children.get(parent)||[]){
  const row=document.createElement('div');
  row.dataset.deckId=d.id;
  row.className='deck-row';
  row.style.setProperty('--depth',depth);
  row.innerHTML=`<div class="deck-name"><button class="deck-open">${esc(d.name)}</button></div><div class="deck-count"><span><b>—</b> новых</span><span><b>—</b> повторить</span></div><div class="deck-more"><button title="Создать подколоду" aria-label="Создать подколоду">＋</button><button title="Изменить колоду" aria-label="Изменить колоду">✎</button><button class="danger" title="Удалить колоду" aria-label="Удалить колоду">Удалить</button></div>`;
  row.querySelector('.deck-open').onclick=()=>navigate('cards',d.id);
  const buttons=row.querySelectorAll('.deck-more button');
  buttons[0].onclick=()=>deckForm(d.id);
  buttons[1].onclick=()=>deckForm(null,d.id);
  buttons[2].onclick=()=>deleteDeck(d.id).catch(error);
  container.append(row);
  if(!children.has(d.id))continue;
  const branch=document.createElement('div'),toggle=document.createElement('button');
  branch.id='deck-children-'+d.id;
  toggle.className='deck-toggle';
  toggle.setAttribute('aria-controls',branch.id);
  row.querySelector('.deck-name').append(toggle);
  container.append(branch);
  function update(){
   branch.hidden=collapsedDecks.has(d.id);
   toggle.textContent=branch.hidden?'▸':'▾';
   toggle.setAttribute('aria-expanded',String(!branch.hidden));
    const label=(branch.hidden?'Развернуть ':'Свернуть ')+d.name;
   toggle.title=label;
   toggle.setAttribute('aria-label',label);
  }
  toggle.onclick=()=>{
   if(collapsedDecks.has(d.id))collapsedDecks.delete(d.id);
   else collapsedDecks.add(d.id);
   localStorage.setItem('folio-collapsed-decks',JSON.stringify([...collapsedDecks]));
   update();
  };
  update();
  rows(d.id,depth+1,branch);
 }
}
rows(null,0,host);
api('anki-counts').then(counts=>{if(host!==$('#deckList'))return;
 for(const row of host.querySelectorAll('.deck-row')){const count=counts[row.dataset.deckId]||[0,0,0];const cells=row.querySelectorAll('.deck-count b');cells[0].textContent=count[0];cells[1].textContent=count[1]+count[2]}
}).catch(error)
}
function overview(id){const deck=data.decks.find(d=>d.id===id);if(!deck)return decks();selectedDeck=id;const ids=M.descendants(data,id),notes=data.notes.filter(n=>ids.has(n.deck)),noteIds=new Set(notes.map(n=>n.id)),cards=data.cards.filter(c=>noteIds.has(c.note));main.innerHTML=`<div class="page-head"><button class="plain" id="backDecks">← Колоды</button><div class="row wrap"><div><p class="crumb">${esc(M.path(data,id))}</p><h1>${esc(deck.name)}</h1></div><div class="actions"><button id="subdeck">＋ Подколода</button><button id="editDeck" title="Изменить название">✎</button><button id="deleteDeck" class="danger">Удалить колоду</button><button id="planner">Планировщик</button><button class="primary" id="addNote">＋ Карточка</button></div></div></div><div class="overview"><section class="panel"><h2>На сегодня</h2><div class="study-counts"><div><strong id="nativeNewCount">—</strong><span>новых</span></div><div><strong id="nativeReviewCount">—</strong><span>повторить</span></div></div><button id="study" class="primary" disabled>Начать повторение →</button></section><section class="panel"><h3>Вся колода</h3><p class="muted">${cards.length} карточек, включая подколоды.</p><button id="studyAll" ${!cards.length?'disabled':''}>Повторить всю колоду</button><p><small>Можно пройти вне расписания.</small></p><button class="plain" id="exportDeck">Экспорт колоды ↗</button><button class="plain" id="statsDeck">Статистика</button></section></div><section class="note-list"><div class="row"><h2>Материал</h2><small>${notes.length} записей</small></div><input class="search" id="searchNotes" placeholder="Найти карточку…" aria-label="Поиск карточек"><div id="notes"></div></section>`;on('backDecks',()=>navigate('cards'));on('subdeck',()=>deckForm(id));on('editDeck',()=>deckForm(null,id));on('addNote',()=>chooseNoteType(id));on('deleteDeck',()=>deleteDeck(id));on('planner',()=>tools.planner(id));on('study',()=>startStudy(id,false,true));on('studyAll',()=>{modal(`<h2>Повторить всю колоду</h2><p>Карточки из «${esc(deck.name)}» и всех подколод, включая те, которым ещё рано повторяться.</p><label><input type="checkbox" id="reschedule"> Изменять расписание по моим оценкам</label><p><small>Без этой опции исходные даты повторений останутся прежними.</small></p><div class="actions"><button id="startAll" class="primary">Начать</button><button id="cancelAll">Отмена</button></div>`);on('startAll',()=>{const res=$('#reschedule').checked;dialog.close();return startStudy(id,true,res)});on('cancelAll',()=>dialog.close())});on('exportDeck',()=>exportCards(id));on('statsDeck',()=>tools.stats(id));refreshCounts(id);const render=()=>{const term=$('#searchNotes').value.toLowerCase(),host=$('#notes');host.replaceChildren();for(const n of notes.filter(n=>(plain(n.front)+' '+plain(n.back)+' '+(n.tags||[]).join(' ')).toLowerCase().includes(term))){const row=document.createElement('div');row.className='note-row';row.innerHTML=`<div><div class="snippet">${esc(plain(n.front)||'Формула')}</div><small>${esc(types[n.type])} · ${esc(M.path(data,n.deck))}${n.tags?.length?' · '+esc(n.tags.join(', ')):''}</small></div><button title="Редактировать">✎</button><button class="danger" title="Удалить запись и связанные карточки" aria-label="Удалить запись">Удалить</button>`;row.querySelectorAll('button')[0].onclick=()=>editNote(n.id,n.deck);row.querySelectorAll('button')[1].onclick=()=>deleteNote(n.id,id).catch(error);host.append(row)}};$('#searchNotes').oninput=render;render()}
function field(label,id,value='',placeholder='Напиши текст…'){return `<div class="field-group"><label>${label}</label><div class="rich" id="${id}" contenteditable="true" role="textbox" aria-label="${label}" data-placeholder="${placeholder}">${safeHtml(value)}</div><div class="formatbar" data-for="${id}"><button type="button" data-format="bold"><b>Ж</b></button><button type="button" data-format="italic"><i>К</i></button><button type="button" data-format="underline"><u>Ч</u></button><button type="button" data-math>∑ Формула</button><button type="button" data-media>＋ Файл</button>${id==='front'?'<button type="button" data-cloze>［…］ Пропуск</button>':''}</div></div>`}
function activateFields(){for(const f of document.querySelectorAll('.rich')){if(f.dataset.bound)continue;f.dataset.bound='1';formulas(f,true);f.addEventListener('focus',()=>{focusedField=f});f.addEventListener('input',()=>{dirtyEditor=true;preview()});f.addEventListener('paste',e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'))});f.addEventListener('click',e=>{const chip=e.target.closest('[data-latex]');if(chip){focusedField=f;openFormula(chip)}})}for(const bar of document.querySelectorAll('.formatbar')){bar.onpointerdown=e=>e.preventDefault();bar.onclick=e=>{const b=e.target.closest('button');if(!b)return;focusedField=document.getElementById(bar.dataset.for);focusedField.focus();if(b.dataset.format){document.execCommand(b.dataset.format);dirtyEditor=true;preview()}if(b.hasAttribute('data-math'))openFormula();if(b.hasAttribute('data-media'))attachMedia(focusedField);if(b.hasAttribute('data-cloze')){const sel=getSelection(),txt=sel.toString();if(!txt)return error(Error('Сначала выдели текст, который нужно скрыть'));if(!focusedField.contains(sel.anchorNode))return;const n=Math.max(0,...M.clozes($('#front').innerHTML))+1;document.execCommand('insertText',false,`{{c${n}::${txt}}}`);$('#noteType').value='cloze';changeType();dirtyEditor=true;preview()}}}}
function editNote(id,deck){editorNote=data.notes.find(n=>n.id===id)||null;dirtyEditor=false;main.innerHTML=`<div class="page-head"><button class="plain" id="cancelEditor">← ${esc(M.path(data,deck)||'Карточки')}</button><div class="row"><h1>${id?'Редактировать':'Новая карточка'}</h1></div></div><div class="row wrap"><label>Колода <select id="noteDeck">${deckOptions(editorNote?.deck||deck||lastDeck)}</select></label><button id="inlineDeck">＋ Новая колода</button><label>Тип <select id="noteType">${Object.entries(types).map(([k,v])=>`<option value="${k}" ${k===editorNote?.type?'selected':''}>${v}</option>`).join('')}</select></label></div><div class="field-group"><label>Метки через пробел</label><input id="noteTags" value="${esc((editorNote?.tags||[]).join(' '))}" placeholder="тема экзамен"></div><div class="editor-grid"><section>${field('Вопрос','front',editorNote?.front)}<p id="clozeHint" class="muted" hidden>Выдели фрагмент текста и нажми «Пропуск». Одинаковые номера скрываются вместе: {{c1::текст}}. Подсказка: {{c1::ответ::подсказка}}.</p><div id="answerField">${field('Ответ / пояснение','back',editorNote?.back)}</div><div id="optionFields" hidden></div><button id="addOption" hidden>＋ Вариант ответа</button></section><aside class="panel preview"><h3>Предпросмотр</h3><small>Вопрос</small><div class="rendered" id="previewFront"></div><hr><small>Ответ</small><div class="rendered" id="previewBack"></div></aside></div><div class="editor-footer">${id?'<button id="deleteEditorNote" class="danger">Удалить запись</button>':''}<button id="cancelEditor2">Отмена</button><button id="saveNote" class="primary">${id?'Сохранить':'Добавить карточку'}</button></div>`;const opts=editorNote?.options||Array.from({length:4},()=>({id:M.uuid(),html:''}));for(const o of opts)addOption(o,editorNote?.correct);if(editorNote?.native){$('#answerField').insertAdjacentHTML('afterend','<section id="nativeFields"><h3>Поля записи Anki</h3>'+Object.entries(editorNote.fields||{}).map(([k,v],i)=>'<label>'+esc(k)+'<textarea id="nativeField'+i+'" rows="4">'+esc(v)+'</textarea></label>').join('')+'</section>');$('#noteType').disabled=true;for(const id of ['front','back'])$('#'+id).closest('.field-group').hidden=true;$('.preview').hidden=true;for(const field of $('#nativeFields').querySelectorAll('textarea'))field.oninput=()=>dirtyEditor=true;}activateFields();$('#noteTags').oninput=()=>dirtyEditor=true;on('addOption',()=>{if($('#optionFields').children.length>=8)return;addOption({id:M.uuid(),html:''});activateFields();dirtyEditor=true});on('inlineDeck',()=>deckForm(null,null,nid=>{$('#noteDeck').innerHTML=deckOptions(nid);dirtyEditor=true}));$('#noteDeck').onchange=()=>dirtyEditor=true;$('#noteType').onchange=()=>{dirtyEditor=true;changeType()};on('cancelEditor',()=>navigate('cards',deck));on('cancelEditor2',()=>navigate('cards',deck));on('deleteEditorNote',()=>deleteNote(id,deck));on('saveNote',saveNote);changeType();preview();$('#front').focus()}
function addOption(o,correct){const div=document.createElement('div');div.className='choice-editor';div.dataset.id=o.id;div.innerHTML=`<input type="radio" name="correct" value="${esc(o.id)}" aria-label="Правильный ответ" ${o.id===correct?'checked':''}>${field('Вариант ответа','option-'+o.id,o.html)}<button type="button" title="Убрать вариант">×</button>`;div.lastElementChild.onclick=()=>{if($('#optionFields').children.length<=2)return error(Error('Нужно минимум два варианта'));div.remove();dirtyEditor=true};div.querySelector('input').onchange=()=>dirtyEditor=true;$('#optionFields').append(div)}
function changeType(){const type=$('#noteType').value;$('#optionFields').hidden=type!=='choice';$('#addOption').hidden=type!=='choice';$('#clozeHint').hidden=type!=='cloze';preview()}
function clozeHTML(html,direction,answer=false){const target=Number(direction.slice(1));return html.replace(/\{\{c(\d+)::([\s\S]*?)\}\}/g,(_,n,content)=>{const parts=content.split('::'),value=parts[0],hint=parts[1];return +n===target?`<span class="cloze">${answer?value:'['+(hint||'…')+']'}</span>`:value})}
function preview(){if(!$('#front'))return;const f=safeHtml($('#front').innerHTML),b=safeHtml($('#back').innerHTML),cloze=$('#noteType').value==='cloze';$('#previewFront').innerHTML=richHTML(cloze?clozeHTML(f,'c'+(M.clozes(f)[0]||1)):f);$('#previewBack').innerHTML=richHTML(cloze?clozeHTML(f,'c'+(M.clozes(f)[0]||1),true)+b:b)}
async function saveNote(){
 if(savingCards)return;
 const deck=$('#noteDeck').value;
 if(!deck)return error(Error('Сначала создай колоду'));
 if(editorNote?.native){
  const fields=Object.fromEntries(Object.keys(editorNote.fields).map((k,i)=>[k,$('#nativeField'+i).value]));
  if(!Object.values(fields)[0]?.trim())return error(Error('Заполни первое поле'));
  const candidate=structuredClone(data),entry=candidate.notes.find(n=>n.id===editorNote.id);
  Object.assign(entry,{deck,fields,tags:$('#noteTags').value.split(/\s+/).filter(Boolean)});
  await persist(candidate);
  if(saveError)return;
  await reloadCards();dirtyEditor=false;overview(deck);return;
 }
 const front=safeHtml($('#front').innerHTML),back=safeHtml($('#back').innerHTML),type=$('#noteType').value;if(!plain(front))return error(Error('Добавь вопрос'));if(['basic','reverse'].includes(type)&&!plain(back))return error(Error('Добавь ответ'));if(type==='cloze'&&!M.clozes(front).length)return error(Error('Добавь хотя бы один пропуск'));const options=[...$('#optionFields').children].map(row=>({id:row.dataset.id,html:safeHtml(row.querySelector('.rich').innerHTML)})),correct=$('input[name=correct]:checked')?.value;if(type==='choice'&&(!correct||options.some(o=>!plain(o.html))))return error(Error('Заполни варианты и отметь правильный ответ'));if(type==='choice'&&new Set(options.map(o=>plain(o.html).trim().toLowerCase())).size!==options.length)return error(Error('Варианты ответа должны различаться'));const n={id:editorNote?.id||M.uuid(),deck,type,front,back,tags:$('#noteTags').value.split(/\s+/).filter(Boolean),options:type==='choice'?options:[],correct:type==='choice'?correct:null};const candidate=structuredClone(data);
 if(editorNote){
  if(editorNote.type!==type&&!await FolioDialog.ask('Смена типа может удалить направления повторения, которых больше нет. Продолжить?'))return;
  Object.assign(candidate.notes.find(note=>note.id===editorNote.id),n);
 }else candidate.notes.push(n);
 M.reconcile(candidate,n);
 await persist(candidate);
 if(saveError)return;
 lastDeck=deck;localStorage.setItem('folio-last-deck',deck);dirtyEditor=false;selectedDeck=deck;overview(deck)}
configureFormulaKeyboard($('#mathKeyboard'));
function openFormula(chip=null){if(!focusedField)return;editingFormula=chip;const sel=getSelection();editorRange=sel.rangeCount&&focusedField.contains(sel.anchorNode)?sel.getRangeAt(0).cloneRange():null;$('#formulaDialog').showModal();const mf=$('#mathInput');mf.mathVirtualKeyboardPolicy='manual';mf.value=chip?.dataset.latex||'';mf.focus();window.mathVirtualKeyboard.show()}
on('closeFormula',()=>$('#formulaDialog').close());$('#formulaDialog').addEventListener('close',()=>window.mathVirtualKeyboard.hide());
on('insertFormula',()=>{const latex=$('#mathInput').value.trim();if(!latex)return;let chip=editingFormula;if(!chip){chip=document.createElement('span');chip.dataset.latex=latex;chip.className='formula-chip';chip.contentEditable='false';focusedField.focus();if(editorRange&&focusedField.contains(editorRange.startContainer)){const sel=getSelection();sel.removeAllRanges();sel.addRange(editorRange);editorRange.deleteContents();editorRange.insertNode(chip)}else focusedField.append(chip);chip.after(document.createTextNode('\u00a0'))}chip.dataset.latex=latex;formulas(focusedField,true);$('#formulaDialog').close();dirtyEditor=true;preview()});
let studyStarting=false,navigationEpoch=0;
async function startStudy(deck,all,reschedule,filter={}) {
 if(studyStarting||session)return;
 studyStarting=true;const epoch=navigationEpoch;
 try{
 await saveChain;
 if(saveError)throw saveError;
 const token=await api('anki-review-start',{deck,filtered:all,reschedule,...filter});
 if(epoch!==navigationEpoch){await api('anki-review-close',token);return}
 session={token,deck,all,reschedule,count:0,current:null,revealed:false,choice:null};
 await showNext();
 }finally{studyStarting=false}
}
async function showNext(){
 clearInterval(tick);
 const s=session;
 if(!s)return;
 const next=await api('anki-review-next',s.token);
 if(session!==s)return;
 if(!next.id){
  s.current=null;
  main.innerHTML=`<section class="review"><div class="empty"><h1>${next.learning?'Пауза до следующего повторения':'На сейчас всё'}</h1><p>Оценок в этой сессии: ${s.count}.</p><button id="finishStudy" class="primary">К колодам</button>${s.count?'<button id="undoReview">Отменить последнюю оценку</button>':''}</div></section>`;
  on('finishStudy',()=>navigate('cards',s.deck));on('undoReview',undoReview);
  if(next.learning)tick=setTimeout(()=>showNext().catch(error),15000);
  return;
 }
 let card=data.cards.find(c=>c.id===next.id);
 if(!card){
  await reloadCards();
  card=data.cards.find(c=>c.id===next.id);
 }
 if(!card)throw Error('Запись карточки отсутствует в Folio');
 s.current=card;s.ticket=next.ticket;s.labels=next.labels;s.revealed=false;s.choice=null;s.choiceOrder=null;
 const note=data.notes.find(n=>n.id===card.note);
 s.rendering=note.native?await api('anki-render',card.id):null;
 if(session===s)renderReview();
}
function renderReview(){const s=session,c=s.current,n=data.notes.find(n=>n.id===c.note),front=n.type==='cloze'?clozeHTML(n.front,c.direction,s.revealed):c.direction==='back'?n.back:n.front,back=c.direction==='back'?n.front:n.back;main.innerHTML=`<section class="review"><div class="page-head row"><div><p class="crumb">${esc(M.path(data,n.deck))}</p><small>${s.all?'Вся колода'+(s.reschedule?' · с расписанием':' · без изменения расписания'):'Повторение по расписанию'} · ${s.count} пройдено</small></div><div class="actions"><button id="deleteReviewNote" class="danger">Удалить запись</button><button id="exitStudy" class="plain">Закончить</button></div></div><div class="review-card">${n.native?'<iframe class="native-card" sandbox="" title="Карточка Anki" id="nativeCard"></iframe>':'<div class="rendered">'+richHTML(front)+'</div>'}${n.type==='choice'?'<div class="choices" id="choices"></div>':''}${s.revealed&&back&&!n.native?`<hr><div class="rendered">${richHTML(back)}</div>`:''}${s.revealed&&n.type==='choice'?`<p style="color:var(--${s.choice===n.correct?'positive':'negative'});margin-top:20px">${s.choice===n.correct?'Верно':'Неверно. Правильный ответ выделен.'}</p>`:''}</div><div class="review-footer">${s.revealed?'<div class="ratings" id="ratings"></div>':n.type!=='choice'?'<button class="primary" style="width:100%" id="reveal">Показать ответ <small>· Пробел / Enter</small></button>':'<p class="muted">Выбери ответ, чтобы проверить себя.</p>'}</div>${s.count?'<button class="plain" id="undoReview">↶ Отменить последнюю оценку</button>':''}</section>`;
 on('deleteReviewNote',()=>deleteNote(n.id,n.deck));
 if(n.native){const html=s.revealed?s.rendering.back:s.rendering.front;const policy="default-src 'none'; style-src 'unsafe-inline' "+location.origin+"; font-src "+location.origin+"; img-src data: "+location.origin+"; media-src "+location.origin;$('#nativeCard').srcdoc='<meta http-equiv="Content-Security-Policy" content="'+policy+'">'+'<base href="'+location.origin+'/media/"><meta charset="utf-8"><style>body{margin:15px;font:22px/1.6 sans-serif;color:#242424;background:#fff}img{max-width:100%}</style>'+renderNativeMath(html);}on('exitStudy',()=>navigate('cards',s.deck));on('reveal',()=>{s.revealed=true;renderReview()});on('undoReview',undoReview);
 if(n.type==='choice'){s.choiceOrder||=M.shuffle(n.options);for(const[oIndex,o]of s.choiceOrder.entries()){const b=document.createElement('button');b.className='choice'+(s.revealed?(o.id===n.correct?' correct':o.id===s.choice?' wrong':''):'');b.innerHTML=`<span class="choice-index">${oIndex+1}</span><span class="rendered">${richHTML(o.html)}</span>`;b.disabled=s.revealed;b.onclick=()=>{s.choice=o.id;s.revealed=true;renderReview()};$('#choices').append(b)}}
 if(s.revealed){const prediction=null;for(const [i,label]of ['Снова','Трудно','Хорошо','Легко'].entries()){const rating=i+1,b=document.createElement('button');b.innerHTML=`<small>${esc((s.labels?.[i]||'Повторить').replace(/[\u2066-\u2069]/g,'').replace(/([0-9])m$/,'$1 мин').replace(/([0-9])h$/,'$1 ч').replace(/([0-9])d$/,'$1 дн'))}</small>${label}`;b.disabled=n.type==='choice'&&s.choice!==n.correct&&rating!==1;b.onclick=()=>rate(rating).catch(error);$('#ratings').append(b)}}}
let ratingBusy=false;
async function rate(rating){
 if(ratingBusy||!session?.revealed)return;
 const s=session,n=data.notes.find(n=>n.id===s.current.note);
 if(n.type==='choice'&&s.choice!==n.correct&&rating!==1)return;
 ratingBusy=true;
 try{
  s.current.schedule=await api('anki-review-answer',{session:s.token,ticket:s.ticket,rating});
  s.count++;
  if(session===s)await showNext();
 }catch(err){
  if(session===s&&/очередь обновилась|Обнови карточку/.test(err.message))await showNext();
  else throw err;
 }finally{ratingBusy=false}
}
async function undoReview(){
 const s=session;
 if(!s||!s.count||ratingBusy)return;
 ratingBusy=true;
 try{
  await api('anki-review-undo',s.token);
  s.count--;
  if(session===s)await showNext();
 }finally{ratingBusy=false}
}
document.addEventListener('keydown',e=>{if(!session||dialog.open||$('#formulaDialog').open||e.repeat||e.target.matches('input,textarea,[contenteditable=true]'))return;if(!session.current||!$('#exitStudy'))return;if(['Enter',' '].includes(e.key)){e.preventDefault();const n=data.notes.find(n=>n.id===session.current.note);if(!session.revealed){if(n.type!=='choice'){session.revealed=true;renderReview()}}else rate(n.type==='choice'&&session.choice!==n.correct?1:3).catch(error)}else if(/^[1-4]$/.test(e.key)&&session.revealed){e.preventDefault();rate(+e.key).catch(error)}});
async function exportCards(deck=null){
 await saveChain;
 const state=saveError?null:await api('cards-load');
 let result=structuredClone(state?.data??data);if(deck){const ids=M.descendants(result,deck);result.decks=result.decks.filter(d=>ids.has(d.id)).map(d=>({...d,parent:ids.has(d.parent)?d.parent:null}));result.notes=result.notes.filter(n=>ids.has(n.deck));const notes=new Set(result.notes.map(n=>n.id));result.cards=result.cards.filter(c=>notes.has(c.note));result.reviews=result.reviews.filter(r=>ids.has(r.deck))}download(result,deck?'Folio-'+M.path(state?.data??data,deck).replaceAll(' / ','-')+'.json':'Folio-карточки.json')}
async function importCards(file){if(!file)return;if(/\.(apkg|colpkg)$/i.test(file.name)){if(file.size>128*1024**2)throw Error('Файл больше 128 МБ');const payload=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]);r.onerror=no;r.readAsDataURL(file)});const collection=/\.colpkg$/i.test(file.name);
const progress=collection||await FolioDialog.ask('Перенести историю и расписание?\n«Отмена» — импортировать как новые карточки.');
const result=await api('anki-import',{raw:payload,empty:M.empty(),collection,progress});data=M.validate(result.data);rev=result.rev;await navigate('cards');return;}if(file.size>100*1024**2)throw Error('Максимум 100 МБ');const incoming=M.validate(JSON.parse(await file.text()));if(incoming.notes.some(n=>n.native&&!data.notes.some(old=>old.id===n.id&&old.native)))throw Error('Пользовательские типы Anki переноси через APKG или COLPKG');for(const n of incoming.notes){n.front=safeHtml(n.front);n.back=safeHtml(n.back);for(const o of n.options||[])o.html=safeHtml(o.html)}modal(`<h2>Импорт карточек</h2><p>В файле: ${incoming.decks.length} колод, ${incoming.notes.length} записей, ${incoming.cards.length} карточек.</p><label><select id="importMode"><option value="merge">Добавить к текущей коллекции</option><option value="replace">Заменить всю коллекцию</option></select></label><p><small>При добавлении уже существующие записи с тем же ID сохраняются без изменений. При замене сначала будет скачан JSON-снимок. Полный журнал и вложения сохраняются в COLPKG.</small></p><div class="actions"><button id="confirmImport" class="primary">Импортировать</button><button id="cancelImport">Отмена</button></div>`);on('cancelImport',()=>dialog.close());on('confirmImport',async()=>{if(savingCards)return;const replace=$('#importMode').value==='replace',candidate=replace?incoming:structuredClone(data);if(replace)download(data,'Folio-перед-импортом.json');else{const beforeNotes=new Set(candidate.notes.map(n=>n.id));for(const kind of ['decks','notes','cards']){const ids=new Set(candidate[kind].map(v=>v.id));candidate[kind].push(...incoming[kind].filter(v=>!ids.has(v.id)&&(kind!=='cards'||!beforeNotes.has(v.note))))}const reviewKeys=new Set(candidate.reviews.map(r=>r.card+'@'+r.at));candidate.reviews.push(...incoming.reviews.filter(r=>!reviewKeys.has(r.card+'@'+r.at)&&!beforeNotes.has(r.note)))}await persist(candidate);if(saveError)return;dialog.close();await navigate('cards')})}
async function settings(){await saveChain;if(saveError)throw saveError;const snapshot=await api('cards-load');const autostart=/^(localhost|127\.0\.0\.1)$/.test(location.hostname)?await api('autostart-get'):null;const original={...M.empty().settings,...snapshot.data?.settings};modal(`<div class="row"><h2>Настройки</h2><button class="icon" id="closeSettings" aria-label="Закрыть">×</button></div>${autostart===null?'':`<section class="autostart"><label><input id="autostart" type="checkbox" role="switch" ${autostart?'checked':''}> Запускать Folio при входе в систему</label></section>`}<details><summary>Повторение карточек · FSRS</summary><section><p class="muted">Четыре оценки. Начало дня и шаги конкретной колоды можно проверить в её планировщике.</p><div class="grid2"><label>Цель запоминания, %<input id="retention" type="number" min="70" max="99" value="${Math.round(original.retention*100)}"></label><label>Новых в день<input id="newLimit" type="number" min="0" max="9999" value="${original.newLimit}"></label><label>Повторений в день<input id="reviewLimit" type="number" min="0" max="9999" value="${original.reviewLimit}"></label><label>Новые карточки<select id="newOrder"><option value="deck">По подколодам</option><option value="random">Случайно</option></select></label><label>Повторения<select id="reviewOrder"><option value="due">По сроку</option><option value="random">Случайно</option></select></label><label>Новые относительно повторений<select id="mix"><option value="after">После повторений</option><option value="before">До повторений</option><option value="mixed">Вперемешку</option></select></label></div><p><label><input type="checkbox" id="bury" ${original.bury?'checked':''}> Связанные карточки одной записи отложить до завтра</label></p><button id="optimizeFsrs">Подобрать параметры FSRS по истории</button><p id="optimizeResult"></p><small>Изменения действуют на будущие оценки. Уже назначенные даты не пересчитываются.</small></section></details><details><summary>Стилус и кнопки</summary><div id="stylusHost"></div></details><details><summary>Импорт и экспорт карточек</summary><section><p class="muted">Колоды Anki (.apkg), коллекции (.colpkg) и снимки карточек и расписания Folio (.json). Для полного журнала, типов Anki и вложений используй COLPKG.</p><div class="actions"><button id="exportAll">Экспортировать всё</button><button id="exportAnki">Экспорт Anki .apkg</button><button id="exportCollection">Коллекция .colpkg</button><button id="importAll">Импортировать</button></div><input type="file" id="importFile" accept=".json,.apkg,.colpkg,application/json" hidden></section></details><div class="actions" style="margin-top:20px"><button id="saveSettings" class="primary">Применить</button><button id="cancelSettings">Закрыть</button></div>`);for(const k of ['newOrder','reviewOrder','mix'])$('#'+k).value=original[k];window.FolioStylus.mount($('#stylusHost'));on('optimizeFsrs',async()=>{const b=$('#optimizeFsrs');b.disabled=true;try{const result=await api('anki-optimize');$('#optimizeResult').textContent=result.length?'Параметры обновлены.':'Пока недостаточно истории повторений.'}finally{b.disabled=false}});on('closeSettings',()=>dialog.close());on('cancelSettings',()=>dialog.close());on('exportAll',()=>exportCards());on('exportCollection',()=>downloadPackage('anki-export-collection','Folio.colpkg'));on('exportAnki',async()=>{const r=await api('anki-export',null);const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(r.download.data),c=>c.charCodeAt(0))]));a.download='Folio.apkg';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)});on('importAll',()=>$('#importFile').click());$('#importFile').onchange=e=>{dialog.close();importCards(e.target.files[0]).catch(error)};on('saveSettings',async()=>{const retention=+$('#retention').value/100,newLimit=+$('#newLimit').value,reviewLimit=+$('#reviewLimit').value;if(retention<.7||retention>.99||![newLimit,reviewLimit].every(v=>Number.isInteger(v)&&v>=0&&v<=9999))throw Error('Проверь значения настроек');const values={retention,newLimit,reviewLimit,newOrder:$('#newOrder').value,reviewOrder:$('#reviewOrder').value,mix:$('#mix').value,bury:$('#bury').checked};
 const launchAtLogin=$('#autostart')?.checked;
 const changes=Object.fromEntries(Object.entries(values).filter(([key,value])=>value!==original[key]));
 await saveChain;
 if(saveError)throw saveError;
 const saved=await api('settings-save',{changes,empty:M.empty()});
 if(!dirtyEditor&&!session)useState(saved);
 else{
  Object.assign(data.settings,saved.data.settings);
  if(rev===saved.rev-(Object.keys(changes).length?1:0))rev=saved.rev;
 }
 if(launchAtLogin!==undefined&&launchAtLogin!==autostart)await api('autostart-set',launchAtLogin);
 if(!saveError){dialog.close();if(route==='cards'&&!$('#front')&&!session)selectedDeck?overview(selectedDeck):decks()}})}
on('settings',settings);
window.addEventListener('beforeunload',e=>{if(dirtyEditor||savingCards||saveError){e.preventDefault();e.returnValue=''}});
window.addEventListener('hashchange',()=>{
 if(/^#open-pdf=[a-f0-9]{32}$/.test(location.hash))navigate('board').catch(error);
});
window.studyPDFOpened=key=>{
 if(location.hash==='#open-pdf='+key)window.history.replaceState(null,'','#board');
};
const desktopQueueKey='folio-desktop-pdf-queue';
const desktopPDFQueue=new Set();
let openingDesktopPDF=false,desktopRetry=null;
try{
 for(const key of JSON.parse(sessionStorage.getItem(desktopQueueKey)||'[]').slice(0,256))
  if(/^[a-f0-9]{32}$/.test(key))desktopPDFQueue.add(key);
}catch{}
function rememberDesktopPDFs(){
 try{sessionStorage.setItem(desktopQueueKey,JSON.stringify([...desktopPDFQueue]));}catch{}
}
function scheduleDesktopPDF(){
 if(openingDesktopPDF||desktopRetry||!desktopPDFQueue.size)return;
 desktopRetry=setTimeout(()=>{desktopRetry=null;void openNextDesktopPDF();},300);
}
async function openNextDesktopPDF(){
 const key=desktopPDFQueue.values().next().value;
 if(!key||openingDesktopPDF)return;
 if(navigationPending||savingCards||dirtyEditor||dialog.open||$('#formulaDialog').open){scheduleDesktopPDF();return;}
 openingDesktopPDF=true;
 try{
  if(route!=='board')await navigate('board');
  const opening=$('#boardFrame')?.contentWindow?.studyOpenPDF?.(key);
  if(!opening)return;
  window.focus();
  const success=await opening;
  if(success&&location.hash!=='#board')window.history.replaceState(null,'','#board');
  if(!success)await api('desktop-pdf-done',key).catch(()=>{});
  desktopPDFQueue.delete(key);
  rememberDesktopPDFs();
 }catch(e){error(e);}
 finally{openingDesktopPDF=false;scheduleDesktopPDF();}
}
async function listenForDesktopPDFs(){
 if(!['localhost','127.0.0.1'].includes(location.hostname))return;
 scheduleDesktopPDF();
 for(;;){
  try{
   const key=await api('desktop-pdf-next',[...desktopPDFQueue]);
   if(/^[a-f0-9]{32}$/.test(key)){
    desktopPDFQueue.add(key);
    rememberDesktopPDFs();
    void openNextDesktopPDF();
   }else if(key!==null)await new Promise(resolve=>setTimeout(resolve,1500));
  }catch{await new Promise(resolve=>setTimeout(resolve,1500));}
 }
}
async function boot(){
 if(location.hash==='#board'||/^#open-pdf=[a-f0-9]{32}$/.test(location.hash)){await navigate('board');return;}
 try{const state=await api('cards-load');rev=state.rev;data=state.data?M.validate(state.data):M.empty();home()}catch(e){main.innerHTML='<div class="empty"><h2>Не удалось открыть коллекцию</h2><p>Данные не заменены. Перезапусти Folio и обнови страницу.</p></div>';error(e)}}boot().finally(()=>{void listenForDesktopPDFs();});

async function refreshCounts(id){
 try{
  const counts=await api('anki-counts');
  if(selectedDeck!==id||!$('#nativeNewCount'))return;
  const [fresh,learning,review]=counts[id]||[0,0,0];
  $('#nativeNewCount').textContent=fresh;
  $('#nativeReviewCount').textContent=learning+review;
  $('#study').disabled=!(fresh+learning+review);
 }catch(e){error(e)}
}
async function downloadPackage(action,name,payload=null){const r=await api(action,payload);const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(r.download.data),c=>c.charCodeAt(0))]));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
function attachMedia(field){const picker=document.createElement('input');picker.type='file';picker.accept='image/png,image/jpeg,image/webp,image/gif,audio/*';const selection=getSelection(),range=selection.rangeCount&&field.contains(selection.anchorNode)?selection.getRangeAt(0).cloneRange():null;picker.onchange=async()=>{try{const file=picker.files[0];if(!file)return;if(file.size>16*1024**2)throw Error('Файл больше 16 МБ');const raw=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]);r.onerror=no;r.readAsDataURL(file)});const name=await api('anki-media',{name:file.name,raw});const node=document.createElement(file.type.startsWith('image/')?'img':'audio');node.src='/media/'+encodeURIComponent(name);if(node.tagName==='AUDIO')node.controls=true;else node.alt='Изображение';node.contentEditable='false';if(range&&field.contains(range.startContainer)){range.deleteContents();range.insertNode(node)}else field.append(node);node.after(document.createTextNode('\u00a0'));dirtyEditor=true;preview()}catch(e){error(e)}};picker.click()}

function useState(state){data=state.data?M.validate(state.data):M.empty();rev=state.rev;}
async function reloadCards(){useState(await api('cards-load'))}
function renderNativeMath(html){
 const template=document.createElement('template');
 template.innerHTML=html;
 const walker=document.createTreeWalker(template.content,NodeFilter.SHOW_TEXT);
 const nodes=[];
 while(walker.nextNode())if(!walker.currentNode.parentElement?.closest('style,script,textarea'))nodes.push(walker.currentNode);
 for(const node of nodes){
  const pieces=node.textContent.split(/(\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\])/g);
  if(pieces.length<2)continue;
  const fragment=document.createDocumentFragment();
  pieces.forEach((part,i)=>{
   if(i%2){const math=document.createElement('span');try{math.innerHTML=convertLatexToMarkup(part.slice(2,-2),{displayMode:part.startsWith('\\[')})}catch{math.textContent=part}fragment.append(math)}
   else fragment.append(part);
  });
  node.replaceWith(fragment);
 }
 return '<link rel="stylesheet" href="'+location.origin+'/vendor/mathlive-static.css">'+template.innerHTML;
}
async function chooseNoteType(deck){
 const models=(await api('anki-types')).filter(m=>!m.templates.some(t=>t.front.includes('{{type:')));
 modal(`<div class="row"><h2>Новая запись</h2><button id="closeTypeChoice" class="icon">×</button></div><div class="actions"><button class="primary" id="ordinaryNote">Обычные карточки</button></div><label>Тип записи<select id="chooseCustom"><option value="">Выбери тип</option>${models.map(m=>`<option value="${esc(m.id)}">${esc(noteTypeLabel(m.name))}</option>`).join('')}</select></label><button id="startCustom">Заполнить поля</button>`);
 on('closeTypeChoice',()=>dialog.close());
 on('ordinaryNote',()=>{dialog.close();editNote(null,deck)});
 on('startCustom',()=>{const model=models.find(m=>m.id===$('#chooseCustom').value);if(!model)throw Error('Выбери тип записи');dialog.close();customNoteForm(deck,model)});
}
function customNoteForm(deck,model){
 main.innerHTML=`<button class="plain" id="customBack">← К колоде</button><h1>${esc(noteTypeLabel(model.name))}</h1><label>Колода<select id="customDeck">${deckOptions(deck)}</select></label>${model.fields.map((f,i)=>field(esc(f.name),'customField'+i)).join('')}<label>Метки<input id="customTags"></label><div class="actions"><button class="primary" id="customSave">Добавить запись</button></div>`;
 activateFields();
 on('customBack',()=>navigate('cards',deck));
 on('customSave',async()=>{
  const target=$('#customDeck').value;
  const fields=Object.fromEntries(model.fields.map((f,i)=>[f.name,safeHtml($('#customField'+i).innerHTML)]));
  if(!plain(Object.values(fields)[0]))throw Error('Заполни первое поле');
  useState(await api('anki-custom-note',{type:model.id,deck:target,fields,tags:$('#customTags').value.split(/\s+/).filter(Boolean),rev,empty:M.empty()}));
  dirtyEditor=false;
  overview(target);
 });
}
const tools=collectionTools({
 $,main,dialog,esc,api,on,modal,error,plain,deckOptions,
 state:()=>({data,rev,selectedDeck}),useState,reloadCards,
 decks,overview,editNote,startStudy,
 empty:M.empty,
});

async function deleteNote(id,deck){
 if(!await FolioDialog.ask('Удалить запись и все её карточки (обратные направления и пропуски), включая историю повторений?'))return;
 if(session){await api('anki-review-close',session.token);session=null;clearInterval(tick)}
 await saveChain;useState(await api('anki-delete',{kind:'notes',notes:[id],rev}));dirtyEditor=false;editorNote=null;overview(deck);
}
async function deleteDeck(id){
 const ids=M.descendants(data,id),count=data.notes.filter(n=>ids.has(n.deck)).length;
 if(!await FolioDialog.ask(`Удалить колоду, её подколоды и ${count} записей со всеми связанными карточками и историей?`))return;
 await saveChain;useState(await api('anki-delete',{kind:'deck',deck:id,rev}));selectedDeck=null;dialog.close();decks();
}


const noticePanel=$('#noticePanel');
let noticeState=null,noticeRequests=Promise.resolve(),noticeTimer;
function setNoticePanel(open){
 noticePanel.hidden=!open;
 $('#noticeToggle').setAttribute('aria-expanded',String(open));
}
function updateNotices(action='notifications-list',payload){
 const request=noticeRequests.catch(()=>{}).then(async()=>{
  const status=$('#noticeStatus');
  let result;
  try{result=await api(action,payload)}
  catch(err){
   status.textContent=err.message==='Неизвестное действие'
    ?'Запущена старая версия сервера. Запусти Folio заново и обнови страницу.'
    :err.message;
   status.dataset.error='true';
   status.dataset.action=action;
   if(!noticeState)$('#noticeList').replaceChildren();
   return;
  }
  if(action==='notifications-desktop'){
   status.textContent=result.desktop?'Системные напоминания включены. Folio отправил пробное уведомление.':'Системные напоминания выключены.';
   status.dataset.error='';
  }else if(status.dataset.error&&status.dataset.action===action){
   status.textContent='';
   status.dataset.error='';
  }
  const seen=new Set(noticeState?.events.map(event=>event.id)||[]);
  const arrived=result.events.filter(event=>!seen.has(event.id));
  noticeState=result;
  const badge=$('#noticeCount');
  badge.hidden=!result.events.length;
  badge.textContent=result.events.length>99?'99+':result.events.length;
  const push=$('#noticeDesktop');
  push.setAttribute('aria-pressed',String(result.desktop));
  push.textContent=result.desktop?'На ПК включены':'Уведомления на ПК';
  if(result.deliveryError&&!status.dataset.error)status.textContent=result.deliveryError;
  push.title=result.available?'Уведомления на рабочем столе Linux':'Требуется пакет libnotify-bin на компьютере с Folio';
  $('#noticeList').innerHTML=result.events.length?result.events.map(event=>`<article class="notice-entry"><button class="notice-open" data-notice-deck="${esc(event.deck)}"><strong>${esc(event.name)}</strong><span>${event.count?'К повторению · '+event.count:event.filtered?'Карточки во временном фильтре':'Сейчас нет карточек в очереди'}</span><time>${esc(new Date(event.at*1000).toLocaleString('ru'))}</time></button><button class="notice-read icon" data-notice-read="${esc(event.id)}" title="Отметить прочитанным" aria-label="Отметить прочитанным"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 12 4 4L16 6m-5 9 1 1L22 6"/></svg></button></article>`).join(''):'<p class="notice-empty">Нет непрочитанных уведомлений</p>';
  if(arrived.length&&noticePanel.hidden){
   const toast=$('#noticeToast');
   toast.textContent=arrived.length===1?'Пора повторить · '+arrived[0].name:'Новые напоминания · '+arrived.length;
   toast.hidden=false;
   clearTimeout(noticeTimer);
   noticeTimer=setTimeout(()=>{toast.hidden=true},4500);
  }
 });
 noticeRequests=request;
 return request;
}
on('noticeToggle',async()=>{setNoticePanel(noticePanel.hidden);if(!noticePanel.hidden)await updateNotices()});
on('noticeDesktop',async()=>{
 const button=$('#noticeDesktop');
 button.disabled=true;
 try{await updateNotices('notifications-desktop',!noticeState?.desktop)}
 finally{button.disabled=false}
});
$('#noticeList').addEventListener('click',async event=>{
 const read=event.target.closest('[data-notice-read]');
 const open=event.target.closest('[data-notice-deck]');
 try{
  if(read){read.disabled=true;try{await updateNotices('notifications-read',read.dataset.noticeRead)}finally{read.disabled=false}}
  if(open){const id=open.dataset.noticeDeck;await navigate('cards',id);setNoticePanel(false)}
 }catch(e){if(read)read.disabled=false;error(e)}
});
document.addEventListener('click',event=>{
 if(!event.target.closest('.notice-anchor'))setNoticePanel(false);
});
document.addEventListener('keydown',event=>{if(event.key==='Escape')setNoticePanel(false)});
function pollNotices(){
 updateNotices().catch(()=>{});
 if(route==='cards'&&$('#nativeNewCount')&&selectedDeck)refreshCounts(selectedDeck);
}
window.addEventListener('focus',pollNotices);
setInterval(pollNotices,30000);
pollNotices();
