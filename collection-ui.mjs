import {noteTypeLabel,filterOrderLabel} from './labels.mjs';
export function collectionTools(ctx) {
 const {$,main,dialog,esc,api,on,modal,error,plain,deckOptions,state,useState,reloadCards,decks,overview,editNote,startStudy,empty}=ctx;
 const close='<button class="icon" id="toolClose" aria-label="Закрыть">×</button>';
 const show=(title,body)=>{modal(`<div class="row"><h2>${esc(title)}</h2>${close}</div>${body}`);on('toolClose',()=>dialog.close())};
 const searchFor=deck=>{
  const names=[];
  while(deck){const d=state().data.decks.find(d=>d.id===deck);if(!d)break;names.unshift(d.name.replaceAll('::','：'));deck=d.parent}
  return names.length?'deck:"'+names.join('::').replaceAll('\\','\\\\').replaceAll('"','\\"')+'"':'';
 };

 function help(){show('Как работать с карточками',`<div class="cards-help"><h3>Колоды, записи и карточки</h3><p>Колода хранит материал, подколода делит его на темы. Запись — вопрос, ответ и метки. Одна запись может создавать несколько карточек: прямую и обратную или отдельную карточку на каждый номер пропуска.</p><h3>Метки (теги)</h3><p>В редакторе вводи метки через пробел: <code>физика механика егэ</code>. Для нескольких слов используй подчёркивание: <code>законы_Ньютона</code>. Вложенные метки можно записывать через <code>::</code>, например <code>физика::механика</code>. Метки принадлежат записи и общие для всех её карточек.</p><h3>Поиск в коллекции</h3><p>Запросы вводятся в поле над таблицей. Слова поиска оставлены в синтаксисе Anki для совместимости.</p><table><tbody><tr><td><code>tag:физика</code></td><td>С меткой «физика»</td></tr><tr><td><code>tag:физика is:due</code></td><td>С этой меткой, уже пора повторять</td></tr><tr><td><code>is:new</code></td><td>Новые карточки</td></tr><tr><td><code>is:learn</code></td><td>На изучении</td></tr><tr><td><code>deck:"Физика"</code></td><td>Колода и её подколоды</td></tr><tr><td><code>-tag:тест</code></td><td>Исключить метку</td></tr><tr><td><code>tag:физика OR tag:математика</code></td><td>Любая из двух меток</td></tr><tr><td><code>is:suspended</code></td><td>Приостановленные</td></tr></tbody></table><p>Условия через пробел должны выполняться вместе. Пустой запрос показывает все карточки. Галочка «Выбрать страницу» выбирает текущие результаты; выделение может сохраняться при переходе между страницами.</p><h3>Фильтрованное повторение</h3><p>Выбери колоду, запрос, лимит и порядок. Сохрани фильтр под именем, чтобы запускать его снова. Без «Изменять расписание по оценкам» это тренировка без переноса сроков; с включённой опцией оценки меняют расписание. Приостановленные и скрытые карточки могут не попасть в очередь повторения, даже если найдены поиском.</p><h3>Удаление и временное скрытие</h3><p>«Удалить» удаляет всю запись вместе с обратными карточками, пропусками и историей. Это не временное скрытие. Для паузы выбери «Действия → Приостановить», для возврата — «Вернуть в очередь». «Скрыть до завтра» временно убирает карточку. Перед массовым удалением можно сделать резервную копию через настройки → экспорт коллекции.</p></div>`)}
 async function browse(initial=''){
  const selected=new Set();
  let offset=0,request=0,query=initial;
  main.innerHTML=`<button id="browserBack" class="plain">← Колоды</button><h1>Коллекция</h1>
   <form id="browserSearch" class="actions"><input id="browserQuery" value="${esc(initial)}" aria-label="Запрос Anki" placeholder="Например: tag:физика is:due"><button class="primary">Найти</button></form>
   <div class="actions" id="browserFilters">${[['','Все'],['is:new','Новые'],['is:due','К повторению'],['is:learn','На изучении'],['is:suspended','Приостановленные'],['is:buried','Скрытые']].map(([q,label])=>`<button data-query="${q}">${label}</button>`).join('')}</div>
   <div class="actions"><label><input type="checkbox" id="selectPage"> Выбрать страницу</label><span id="browserSelected">0 выбрано</span><button id="browserBulk">Действия</button><button id="browserDelete" class="danger" disabled>Удалить выбранные</button></div>
   <div class="collection-table" id="browserRows"></div><div class="actions"><button id="browserPrev">←</button><span id="browserCount"></span><button id="browserNext">→</button></div>`;
  const host=$('#browserRows');
  const label=()=>{$('#browserSelected').textContent=`${selected.size} выбрано`;$('#browserDelete').disabled=!selected.size};
  const setChecked=(id,checked)=>{if(checked)selected.add(id);else selected.delete(id);label()};
  const refresh=async()=>{
   const seq=++request;
   const result=await api('anki-browse',{query,offset});
   if(seq!==request||$('#browserRows')!==host)return;
   $('#browserCount').textContent=result.total?`${offset+1}–${offset+result.rows.length} из ${result.total}`:'Нет карточек';
   $('#browserPrev').disabled=!offset;
   $('#browserNext').disabled=offset+60>=result.total;
   $('#selectPage').checked=!!result.rows.length&&result.rows.every(row=>selected.has(row.id));
   host.innerHTML=`<table><thead><tr><th></th><th>Карточка</th><th>Колода</th><th>Состояние</th><th></th></tr></thead><tbody>${result.rows.map(row=>`<tr>
    <td><input type="checkbox" data-pick="${row.id}" ${selected.has(row.id)?'checked':''} aria-label="Выбрать карточку"></td>
    <td>${esc(plain(row.front)||'Вложение')} <small>${esc(row.tags.join(' · '))}</small></td>
    <td>${esc(row.deck)}</td><td>${esc(({'-1':'Приостановлена','-2':'Скрыта','-3':'Скрыта',0:'Новая',1:'Изучение',2:'Повторение',3:'Изучение',4:'Просмотр'})[row.queue]||'')} ${row.flag?'⚑ '+row.flag:''}</td>
    <td><button data-info="${row.id}" aria-label="История карточки">ⓘ</button> <button data-edit="${esc(row.key||'')}" aria-label="Редактировать" ${row.key?'':'disabled'}>✎</button> <button class="danger" data-delete-card="${row.id}">Удалить</button></td></tr>`).join('')}</tbody></table>`;
   host.querySelectorAll('[data-delete-card]').forEach(b=>b.onclick=()=>deleteCards([b.dataset.deleteCard]).catch(error));
   host.querySelectorAll('[data-pick]').forEach(input=>input.onchange=()=>setChecked(input.dataset.pick,input.checked));
   host.querySelectorAll('[data-info]').forEach(button=>button.onclick=()=>cardStats(button.dataset.info).catch(error));
   host.querySelectorAll('[data-edit]').forEach(button=>button.onclick=()=>{
    const entry=state().data.cards.find(c=>c.id===button.dataset.edit);
    const note=state().data.notes.find(n=>n.id===entry?.note);
    if(note)editNote(note.id,note.deck);
   });
   $('#selectPage').onchange=e=>{for(const input of host.querySelectorAll('[data-pick]')){input.checked=e.target.checked;setChecked(input.dataset.pick,input.checked)}};
  };
  const deleteCards=async ids=>{
   if(!ids.length)return;
   if(!await FolioDialog.ask(`Удалить записи выбранных карточек (${ids.length})? Будут удалены также все связанные обратные карточки, пропуски и их история.`))return;
   useState(await api('anki-delete',{kind:'notes',cards:ids,rev:state().rev}));selected.clear();offset=0;label();await refresh();
  };
  on('browserDelete',()=>deleteCards([...selected]));
  on('browserBack',decks);
  $('#browserSearch').onsubmit=e=>{e.preventDefault();query=$('#browserQuery').value.trim();selected.clear();label();offset=0;refresh().catch(error)};
  $('#browserFilters').onclick=e=>{
   const button=e.target.closest('[data-query]');
   if(!button)return;
   query=$('#browserQuery').value=[initial,button.dataset.query].filter(Boolean).join(' ');
   selected.clear();label();
   offset=0;refresh().catch(error);
  };
  on('browserPrev',()=>{offset=Math.max(0,offset-60);return refresh()});
  on('browserNext',()=>{offset+=60;return refresh()});
  on('browserBulk',()=>{
   if(!selected.size)throw Error('Выбери карточки');
   show('Действия с карточками',`<label>Действие<select id="bulkOp"><option value="suspend">Приостановить</option><option value="restore">Вернуть в очередь</option><option value="bury">Скрыть до завтра</option><option value="new">Вернуть в новые</option><option value="due">Назначить срок</option><option value="position">Позиция среди новых</option><option value="flag">Флаг</option></select></label><label id="bulkLabel" hidden><span></span><input id="bulkValue"></label><button class="primary" id="bulkApply">Применить к ${selected.size}</button>`);
   $('#bulkOp').onchange=()=>{
    const captions={due:'Дней до повтора, например 3 или 3–7',position:'Начальная позиция',flag:'Номер флага от 0 до 7'};
    const caption=captions[$('#bulkOp').value];
    $('#bulkLabel').hidden=!caption;
    $('#bulkLabel span').textContent=caption||'';
   };
   on('bulkApply',async()=>{
    const operation=$('#bulkOp').value,value=$('#bulkValue').value.trim().replace('–','-');
    if(operation==='new'&&!await FolioDialog.ask('Вернуть выбранные карточки в очередь новых?'))return;
    await api('anki-bulk',{ids:[...selected],operation,value});
    selected.clear();label();dialog.close();await refresh();
   });
  });
  await refresh();
 }

 async function deleteType(id){if(!await FolioDialog.ask('Удалить тип записи? Тип, используемый записями, удалить нельзя.'))return;useState(await api('anki-delete',{kind:'type',type:id,rev:state().rev}));await types()}
 async function types(){
  const models=await api('anki-types');
  main.innerHTML=`<button id="typesBack" class="plain">← Колоды</button><h1>Типы записей</h1><button class="primary" id="newType">＋ Тип записи</button>
   <div id="typeRows">${models.map(m=>`<div class="note-row"><div><b>${esc(noteTypeLabel(m.name))}</b><small>${m.fields.length} полей · ${m.templates.length} шаблонов</small></div><button data-model="${m.id}">Изменить</button><button class="danger" data-delete-type="${m.id}">Удалить</button></div>`).join('')}</div>`;
  on('typesBack',decks);
  on('newType',()=>typeEditor({name:'',fields:[{name:'Вопрос'},{name:'Ответ'}],templates:[{name:'Карточка 1',front:'{{Вопрос}}',back:'{{FrontSide}}<hr id="answer">{{Ответ}}'}],css:'.card { font: 22px sans-serif; }'}));
  $('#typeRows').onclick=e=>{if(e.target.dataset.deleteType){deleteType(e.target.dataset.deleteType).catch(error);return}const m=models.find(m=>m.id===e.target.dataset.model);if(m)typeEditor(structuredClone(m))};
 }
 function typeEditor(model){
  const render=()=>{
   main.innerHTML=`<button class="plain" id="typeBack">← Типы записей</button><h1>${model.id?'Изменить тип записи':'Новый тип записи'}</h1>
    <label>Название<input id="typeName" value="${esc(noteTypeLabel(model.name))}"></label><h2>Поля</h2><div id="typeFields">
    ${model.fields.map((f,i)=>`<div class="actions"><input aria-label="Название поля ${i+1}" data-field="${i}" value="${esc(f.name)}"><button data-remove-field="${i}" aria-label="Убрать поле">×</button></div>`).join('')}</div>
    <button id="moreField">＋ Поле</button><h2>Шаблоны</h2><div id="typeTemplates">
    ${model.templates.map((t,i)=>`<section class="panel" data-template="${i}"><label>Название<input data-t="name" value="${esc(t.name)}"></label><label>Лицевая сторона<textarea rows="3" data-t="front">${esc(t.front)}</textarea></label><label>Оборот<textarea rows="3" data-t="back">${esc(t.back)}</textarea></label><button data-remove-template="${i}">Убрать шаблон</button></section>`).join('')}</div>
    <div class="actions"><button id="moreTemplate">＋ Шаблон</button></div><label>CSS<textarea rows="4" id="typeCSS">${esc(model.css)}</textarea></label>
    <button class="primary" id="saveType">Сохранить тип записи</button>`;
   const read=()=>{
    const enteredName=$('#typeName').value;if(enteredName!==noteTypeLabel(model.name))model.name=enteredName;
    model.css=$('#typeCSS').value;
    document.querySelectorAll('[data-field]').forEach(el=>model.fields[+el.dataset.field].name=el.value);
    document.querySelectorAll('[data-template]').forEach(el=>el.querySelectorAll('[data-t]').forEach(input=>model.templates[+el.dataset.template][input.dataset.t]=input.value));
   };
   on('typeBack',types);
   on('moreField',()=>{read();model.fields.push({name:''});render()});
   on('moreTemplate',()=>{read();model.templates.push({name:'Карточка '+(model.templates.length+1),front:'{{'+model.fields[0].name+'}}',back:'{{FrontSide}}'});render()});
   $('#typeFields').onclick=e=>{if(e.target.dataset.removeField!==undefined&&model.fields.length>1){read();model.fields.splice(+e.target.dataset.removeField,1);render()}};
   $('#typeTemplates').onclick=e=>{if(e.target.dataset.removeTemplate!==undefined&&model.templates.length>1){read();model.templates.splice(+e.target.dataset.removeTemplate,1);render()}};
   on('saveType',async()=>{
    read();
    if(model.id&&!await FolioDialog.ask('Изменения полей и шаблонов применятся ко всем записям этого типа. Сохранить?'))return;
    useState(await api('anki-type-save',{...model,rev:state().rev,empty:empty()}));
    await types();
   });
  };
  render();
 }

 async function filters(){
  const labels=await api('anki-filter-orders');
  const key='folio-filters';
  let saved=[];
  try{saved=JSON.parse(localStorage.getItem(key)||'[]')}catch{}
  show('Фильтрованное повторение',`<label>Колода<select id="filterDeck"><option value="">Вся коллекция</option>${deckOptions(null)}</select></label>
   <label>Запрос Anki<input id="filterQuery" value="is:due" placeholder="tag:физика is:due"></label>
   <label>Лимит<input type="number" id="filterLimit" min="1" max="100000" value="100"></label>
   <label>Порядок<select id="filterOrder">${labels.map((s,i)=>`<option value="${i}">${esc(filterOrderLabel(s))}</option>`).join('')}</select></label>
   <label><input type="checkbox" id="filterReschedule"> Изменять расписание по оценкам</label>
   <label>Сохранённый фильтр<select id="savedFilter"><option value="">Выбери фильтр</option>${saved.map((f,i)=>`<option value="${i}">${esc(f.name)}</option>`).join('')}</select></label>
   <div class="actions"><button id="saveFilter">Сохранить фильтр</button><button id="deleteFilter" class="danger">Удалить фильтр</button><button class="primary" id="runFilter">Начать</button></div>`);
  const read=()=>({deck:$('#filterDeck').value||null,query:$('#filterQuery').value.trim(),limit:+$('#filterLimit').value,order:+$('#filterOrder').value,reschedule:$('#filterReschedule').checked});
  $('#savedFilter').onchange=()=>{
   const f=saved[$('#savedFilter').value];if(!f)return;
   $('#filterDeck').value=f.deck||'';$('#filterQuery').value=f.query;
   $('#filterLimit').value=f.limit;$('#filterOrder').value=f.order;$('#filterReschedule').checked=f.reschedule;
  };
  on('saveFilter',async()=>{const name=(await FolioDialog.text('Название фильтра'))?.trim();if(!name)return;saved=saved.filter(f=>f.name!==name);saved.push({name,...read()});localStorage.setItem(key,JSON.stringify(saved));const list=$('#savedFilter');list.length=1;saved.forEach((f,i)=>list.add(new Option(f.name,i)));list.value=saved.length-1});
  on('deleteFilter',async()=>{const i=$('#savedFilter').value;if(i==='')throw Error('Выбери сохранённый фильтр');if(!await FolioDialog.ask('Удалить сохранённый фильтр? Карточки останутся.'))return;saved.splice(+i,1);localStorage.setItem(key,JSON.stringify(saved));dialog.close();return filters()});
  on('runFilter',async()=>{const f=read();dialog.close();await startStudy(f.deck,true,f.reschedule,f)});
 }

 async function cardStats(id){
  const info=await api('anki-card-stats',id);
  const date=v=>v?new Date(Number(v)*1000).toLocaleString():'—';
  const interval=value=>{const seconds=Math.abs(Number(value)||0);return seconds>=86400?Math.round(seconds/86400)+' дн':seconds>=60?Math.round(seconds/60)+' мин':seconds+' с'};
  show('История карточки',`<p>${esc(info.deck)} · ${esc(info.card_type)}</p><div class="study-counts"><div><strong>${info.reviews||0}</strong><span>Оценок</span></div><div><strong>${info.lapses||0}</strong><span>Забыто</span></div><div><strong>${info.interval||0}</strong><span>Интервал, дней</span></div></div><p>Следующий показ ${esc(date(info.due_date))}</p>
   <div class="collection-table"><table><thead><tr><th>Дата</th><th>Оценка</th><th>Интервал</th><th>Время</th></tr></thead><tbody>
   ${(info.revlog||[]).slice(0,100).map(r=>`<tr><td>${esc(date(r.time))}</td><td>${esc(['—','Снова','Трудно','Хорошо','Легко'][r.button_chosen||0])}</td><td>${interval(r.interval)}</td><td>${Math.round(r.taken_secs||0)} с</td></tr>`).join('')}</tbody></table></div>`);
 }
 async function stats(deck){
  const query=searchFor(deck);
  main.innerHTML=`<button class="plain" id="statsBack">← К колодам</button><h1>Статистика</h1><p class="muted">${esc(query||'Вся коллекция')}</p><label>Период<select id="statsPeriod"><option value="30">30 дней</option><option value="90">90 дней</option><option value="365">Год</option></select></label><div id="statsContent"></div>`;
  const host=$('#statsContent');
  const draw=async()=>{
   const days=+$('#statsPeriod').value;
   const g=await api('anki-graphs',{query,days});
   if($('#statsContent')!==host||days!==+$('#statsPeriod').value)return;
   const sum=v=>Object.values(v||{}).reduce((a,b)=>a+(typeof b==='number'?b:0),0);
   const bars=(title,items)=>{
    const max=Math.max(1,...items.map(i=>i[1]));
    return `<section class="panel"><h2>${title}</h2>${items.length?items.map(([key,n])=>`<div class="stat-bar"><span>${esc(key)}</span><meter min="0" max="${max}" value="${n}"></meter><b>${n}</b></div>`).join(''):'<p class="muted">Нет данных</p>'}</section>`;
   };
   const today=g.today||{}, counts=g.card_counts?.including_inactive||{};
   const countLabels={newCards:'Новые',learn:'Изучение',relearn:'Переучивание',young:'Молодые',mature:'Зрелые',suspended:'Приостановлены',buried:'Скрыты'};
   const forecast=Object.entries(g.future_due?.future_due||{}).sort((a,b)=>+a[0]-+b[0]).slice(0,30).map(([k,v])=>[+k===0?'Сегодня':+k<0?'Просрочено':`Через ${k} дн.`,v]);
   const past=Object.entries(g.reviews?.count||{}).sort((a,b)=>+b[0]-+a[0]).map(([k,v])=>[+k===0?'Сегодня':`${Math.abs(+k)} дн. назад`,sum(v)]);
   const period=days===30?'one_month':days===90?'three_months':'one_year';
   const ratings=['Снова','Трудно','Хорошо','Легко'].map((l,i)=>[l,['learning','young','mature'].reduce((n,k)=>n+(g.buttons?.[period]?.[k]?.[i]||0),0)]);
   const retention=g.true_retention?.month||{},correct=(retention.young_passed||0)+(retention.mature_passed||0),total=correct+(retention.young_failed||0)+(retention.mature_failed||0);
   host.innerHTML=`<div class="study-counts"><div><strong>${today.answer_count||0}</strong><span>Ответов сегодня</span></div><div><strong>${Math.round((today.answer_millis||0)/60000)}</strong><span>Минут сегодня</span></div><div><strong>${total?Math.round(correct/total*100)+'%':'—'}</strong><span>Удержание за месяц</span></div></div>
    <div class="stats-grid">${bars('Прогноз повторений',forecast)}${bars('Повторения по дням',past)}${bars('Карточки по состояниям',Object.entries(countLabels).map(([k,l])=>[l,counts[k]||0]))}${bars('Оценки за период',ratings)}${bars('Интервалы, дней',Object.entries(g.intervals?.intervals||{}).slice(0,20))}</div>`;
  };
  $('#statsPeriod').onchange=()=>draw().catch(error);
  on('statsBack',()=>deck?overview(deck):decks());
  await draw();
 }

 async function planner(deck){
  const options=await api('anki-options',deck);
  const presets=options.all_config.map(x=>x.config);
  const initial=String(options.current_deck.config_id);
  const selected=presets.find(p=>p.id===initial);
  const enums={
   new_card_gather_priority:['NEW_CARD_GATHER_PRIORITY_',[
    ['DECK','По подколодам'],['LOWEST_POSITION','Сначала ранние позиции'],['HIGHEST_POSITION','Сначала поздние позиции'],['RANDOM_NOTES','Случайные записи'],['RANDOM_CARDS','Случайные карточки'],['DECK_THEN_RANDOM_NOTES','По подколодам, записи случайно']]],
   new_card_sort_order:['NEW_CARD_SORT_ORDER_',[
    ['TEMPLATE','По шаблонам'],['NO_SORT','В порядке сбора'],['TEMPLATE_THEN_RANDOM','По шаблонам, затем случайно'],['RANDOM_NOTE_THEN_TEMPLATE','Случайные записи, затем по шаблонам'],['RANDOM_CARD','Случайно']]],
   review_order:['REVIEW_CARD_ORDER_',[
    ['DAY','По дате'],['DAY_THEN_DECK','По дате, затем по колодам'],['DECK_THEN_DAY','По колодам, затем по дате'],['INTERVALS_ASCENDING','Короткие интервалы сначала'],['INTERVALS_DESCENDING','Длинные интервалы сначала'],['EASE_ASCENDING','Низкая лёгкость сначала'],['EASE_DESCENDING','Высокая лёгкость сначала'],['RETRIEVABILITY_ASCENDING','Хуже всего помню сначала'],['RETRIEVABILITY_DESCENDING','Лучше всего помню сначала'],['RELATIVE_OVERDUENESS','По относительной просрочке'],['RANDOM','Случайно'],['ADDED','Давно добавленные сначала'],['REVERSE_ADDED','Недавно добавленные сначала']]],
   new_mix:['REVIEW_MIX_',[['BEFORE_REVIEWS','До повторений'],['AFTER_REVIEWS','После повторений'],['MIX_WITH_REVIEWS','Вперемешку']]],
   interday_learning_mix:['REVIEW_MIX_',[['BEFORE_REVIEWS','До повторений'],['AFTER_REVIEWS','После повторений'],['MIX_WITH_REVIEWS','Вперемешку']]],
   leech_action:['LEECH_ACTION_',[['TAG_ONLY','Только метка'],['SUSPEND','Приостановить']]],
  };
  const numeric={
   new_per_day:['Новых в день',0,9999],reviews_per_day:['Повторений в день',0,9999],
   leech_threshold:['Ошибок до метки проблемной карточки',0,9999],
   maximum_review_interval:['Максимальный интервал, дней',1,36500],
   cap_answer_time_to_secs:['Максимум учитываемого времени ответа, с',0,3600],
  };
  const boolean={bury_new:'Скрывать связанные новые',bury_reviews:'Скрывать связанные повторения',bury_interday_learning:'Скрывать связанные карточки на изучении'};
  const limitLabels={new:'Новых в день для колоды',review:'Повторений в день для колоды',new_today:'Новых только сегодня',review_today:'Повторений только сегодня'};
  const input=(id,label,value,min,max,step=1)=>`<label>${label}<input id="${id}" type="number" value="${esc(value??'')}" min="${min}" max="${max}" step="${step}"></label>`;
  const check=(id,label,value)=>`<label class="check-line"><input id="${id}" type="checkbox" ${value?'checked':''}> ${label}</label>`;
  const configFields=config=>`
   <div class="planner-grid">${Object.entries(numeric).slice(0,2).map(([k,v])=>input(k,v[0],config[k],v[1],v[2])).join('')}${input('retentionPct','Цель запоминания, %',Math.round(config.desired_retention*1000)/10,70,99,.1)}</div>
   <details><summary>Шаги и интервалы</summary>
   <div class="planner-grid"><label>Изучение, например 1m 10m<input id="learn_steps" value="${esc(config.learn_steps.map(v=>v+'m').join(' '))}"></label><label>Переучивание, например 10m<input id="relearn_steps" value="${esc(config.relearn_steps.map(v=>v+'m').join(' '))}"></label>
   ${Object.entries(numeric).slice(2).map(([k,v])=>input(k,v[0],config[k],v[1],v[2])).join('')}</div></details>
   <details><summary>Порядок и связанные карточки</summary><div class="planner-grid">
   ${Object.entries(enums).map(([key,[prefix,items]])=>`<label>${{new_card_gather_priority:'Сбор новых',new_card_sort_order:'Порядок новых',review_order:'Порядок повторений',new_mix:'Новые относительно повторений',interday_learning_mix:'Изучение между днями',leech_action:'Проблемные карточки'}[key]}<select id="${key}">${items.map(([v,l])=>`<option value="${prefix+v}" ${config[key]===prefix+v?'selected':''}>${l}</option>`).join('')}</select></label>`).join('')}</div>
   ${Object.entries(boolean).map(([k,l])=>check(k,l,config[k])).join('')}</details>
   <details><summary>Расширенные параметры FSRS</summary><label>Параметры FSRS<textarea id="fsrsParams" rows="2" placeholder="Пусто — параметры Anki по умолчанию">${esc((config.fsrs_params_6||[]).join(', '))}</textarea></label>
   ${input('historicalRetention','Удержание до FSRS, %',Math.round(config.historical_retention*1000)/10,70,99,.1)}
   <label>Игнорировать оценки до даты<input type="date" id="ignoreDate" value="${esc(config.ignore_revlogs_before_date)}"></label>
   <label>Запрос для оптимизации<input id="paramSearch" value="${esc(config.param_search)}" placeholder="Пусто — колоды этого пресета"></label>
   <label>Нагрузка по дням недели (пн–вс)<input id="easyDays" value="${esc(config.easy_days_percentages.join(', '))}"></label>
   <button type="button" id="plannerOptimize">Оптимизировать по истории</button></details>`;
  show('Планировщик',`<form id="plannerForm"><p class="muted">${esc(options.current_deck.name)}</p><label>Пресет<select id="preset">${presets.map(p=>`<option value="${p.id}" ${p.id===initial?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label>
    <label>Сохранить как новый пресет<input id="presetName" placeholder="Оставь пустым, чтобы изменить выбранный пресет"></label>
    <div id="plannerFields"></div><details><summary>Лимиты этой колоды и сегодня</summary><div class="planner-grid">${Object.entries(limitLabels).map(([k,l])=>input('limit_'+k,l,options.current_deck.limits[k],0,9999)).join('')}</div></details>
    <details><summary>Общие параметры коллекции</summary><div class="planner-grid">
    ${input('rollover','Начало нового дня, час',options.scheduling.rollover,0,23)}
    ${input('learnAhead','Окно раннего повторения, мин',options.scheduling.learn_ahead_secs/60,0,180)}</div>
    ${check('ignoreLimit','Новые игнорируют лимит повторений',options.new_cards_ignore_review_limit)}
    ${check('parentLimits','Учитывать лимиты всех родительских колод',options.apply_all_parent_limits)}</details>
    ${check('children','Применить пресет к подколодам',false)}
    ${check('reschedule','Пересчитать даты уже изученных карточек',false)}
    <button class="primary">Сохранить настройки</button></form>`);
  const render=()=>{
   $('#plannerFields').innerHTML=configFields(presets.find(p=>p.id===$('#preset').value).config);
   on('plannerOptimize',async()=>{
    const b=$('#plannerOptimize');b.disabled=true;
    try{
     const result=await api('anki-preset-optimize',{deck,preset:$('#preset').value,search:$('#paramSearch').value,before:$('#ignoreDate').value,relearn:parseSteps($('#relearn_steps').value).length});
     if(!result.length)throw Error('Недостаточно истории для оптимизации');
     $('#fsrsParams').value=result.join(', ');
    }finally{b.disabled=false}
   });
  };
  const parseSteps=value=>value.trim().split(/\s+/).filter(Boolean).map(step=>{
   const m=/^([0-9]+(?:\.[0-9]+)?)([smhd])?$/.exec(step);
   if(!m||+m[1]<=0)throw Error('Запиши шаги как 30s, 1m, 2h или 1d');
   return +m[1]*({s:1/60,m:1,h:60,d:1440}[m[2]||'m']);
  });
  const parseNumbers=text=>text.trim().split(/[\s,]+/).filter(Boolean).map(Number);
  $('#preset').onchange=render;
  render();
  $('#plannerForm').onsubmit=async e=>{
   e.preventDefault();
   try{
    const preset=$('#preset').value;
    const config={};
    for(const key of Object.keys(numeric))config[key]=+$('#'+key).value;
    for(const key of Object.keys(boolean))config[key]=$('#'+key).checked;
    for(const key of Object.keys(enums))config[key]=$('#'+key).value;
    for(const key of ['learn_steps','relearn_steps'])config[key]=parseSteps($('#'+key).value);
    config.desired_retention=+$('#retentionPct').value/100;
    config.historical_retention=+$('#historicalRetention').value/100;
    config.fsrs_params_6=parseNumbers($('#fsrsParams').value);
    config.easy_days_percentages=parseNumbers($('#easyDays').value);
    if(config.easy_days_percentages.length!==7||config.easy_days_percentages.some(v=>!Number.isFinite(v)||v<0||v>1))throw Error('Нужно 7 значений нагрузки от 0 до 1');
    if(config.fsrs_params_6.some(v=>!Number.isFinite(v)))throw Error('Параметры FSRS должны быть числами');
    config.ignore_revlogs_before_date=$('#ignoreDate').value;
    config.param_search=$('#paramSearch').value.trim();
    const limits={};
    for(const key of Object.keys(limitLabels))if($('#limit_'+key).value!=='')limits[key]=+$('#limit_'+key).value;
    const reschedule=$('#reschedule').checked;
    if(reschedule&&!await FolioDialog.ask('Пересчитать уже назначенные даты повторений?'))return;
    useState(await api('anki-options-save',{deck,preset,new_name:$('#presetName').value.trim(),config,limits,rev:state().rev,rollover:+$('#rollover').value,learn_ahead:+$('#learnAhead').value,ignore_review_limit:$('#ignoreLimit').checked,parent_limits:$('#parentLimits').checked,children:$('#children').checked,reschedule}));
    dialog.close();overview(deck);
   }catch(e){error(e)}
  };
 }
 return {browse,types,filters,stats,planner,help};
}
