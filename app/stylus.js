(()=>{'use strict';const KEY='folio-stylus-v1',actions={eraser:'Ластик',pan:'Рука',select:'Выделение',pen:'Перо',marker:'Текстовыделитель',none:'Не назначать'};const defaults=()=>({bindings:[{label:'Ближе к перу',type:'pen',mask:2,action:'eraser',hover:false,mode:'hold'},{label:'Верхняя кнопка',type:'pen',mask:32,action:'eraser',hover:true,mode:'hold'}]});let config=defaults(),feedback=null,writeQueue=Promise.resolve();try{const s=JSON.parse(localStorage.getItem(KEY));if(s?.bindings?.length===2)config=s}catch{}if(window.STYLUS_BOOT?.bindings?.length===2)config=window.STYLUS_BOOT;
function mask(e){let m=(e.buttons||0)&~1;if(!m&&e.type==='pointerdown')m=({1:4,2:2,3:8,4:16,5:32})[e.button]||0;return m}
function tipContact(e){return !!(e.buttons&1)||(e.pointerType==='pen'&&e.pressure>0)}
function signal(e){const m=mask(e);return m?{type:e.pointerType||'mouse',mask:m}:null}
const pointerStates=new Map();
const recentPointerPress=new Map();
let lastEvent=null,lastUpdate=null;
function bindingFor(type,m){return config.bindings.find(b=>(b.type===type||b.type==='any')&&(m&b.mask)===b.mask)}
function resolve(e){const state=pointerStates.get(e.pointerId??0),s=signal(e),type=e.pointerType||'mouse';let m=s?.mask||0;if(state&&state.event===e)m=state.mask;if(!m)return null;const b=bindingFor(type,m);if(!b)return null;const contact=tipContact(e);return{...b,mode:b.mode||'hold',contact,active:b.hover||contact}}
function update(e){if(lastEvent===e)return lastUpdate;lastEvent=e;const id=e.pointerId??0,old=pointerStates.get(id)||{mask:0,fired:new Set()},type=e.pointerType||'mouse';let m=mask(e);
 // Some drivers momentarily omit barrel state when the tip first touches down.
 const contact=tipContact(e);
 const inherited=!m&&old.mask&&contact&&(
  e.type==='pointerdown'&&e.button===0 ||
  e.type==='pointermove'&&e.button===-1&&old.inherited
 );
 if(inherited)m=old.mask;
 const fired=new Set(old.fired),press=[];for(let i=0;i<config.bindings.length;i++){const b=config.bindings[i],down=(b.type===type||b.type==='any')&&(m&b.mask)===b.mask;if(!down)fired.delete(i);else if((b.mode||'hold')==='press'&&!fired.has(i)&&(b.hover||contact)){fired.add(i);if(b.action!=='none'){press.push(b);recentPointerPress.set(b,Date.now())}}}
 pointerStates.set(id,{mask:m,inherited,fired,event:e});return lastUpdate={press,binding:resolve(e)}
}
function contextPress(e){
 if(e.button!==2)return null;
 const binding=bindingFor(e.pointerType||'mouse',2);
 if(!binding||binding.mode!=='press'||!binding.hover||binding.action==='none')return null;
 const last=recentPointerPress.get(binding);
 recentPointerPress.delete(binding);
 if(last!==undefined&&Date.now()-last<1500)return null;
 return binding;
}
function reset(){pointerStates.clear();recentPointerPress.clear();lastEvent=null;lastUpdate=null}
function save(){localStorage.setItem(KEY,JSON.stringify(config));window.dispatchEvent(new Event('folio-stylus-change'));if(window.LOCAL_TOKEN){const body=JSON.stringify({action:'stylus-save',payload:config});writeQueue=writeQueue.catch(()=>{}).then(()=>fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Study-Token':window.LOCAL_TOKEN},body})).then(r=>r.json()).then(r=>{if(r.error)throw Error(r.error)}).catch(e=>{if(feedback)feedback.textContent='Не удалось сохранить на устройстве: '+e.message})}}
function duplicate(){const[a,b]=config.bindings;return a.mask&&a.mask===b.mask&&(a.type===b.type||a.type==='any'||b.type==='any')}
function suppressMiddlePaste(surface){
 const cancelMiddle=event=>{if(event.button===1)event.preventDefault();};
 // The stylus may also emit a compatibility mouse event on Linux.
 for(const type of ['pointerdown','mousedown','mouseup','auxclick'])surface.addEventListener(type,cancelMiddle,{capture:true});
}
function mount(host){if(!host)return;host.replaceChildren();let learning=null,last=null;const description=document.createElement('p');description.textContent='Назначь кнопки по сигналу, который получает браузер. Нажми «Распознать», наведи перо на поле проверки и зажми нужную кнопку; если сигнала нет — коснись планшета. Сначала проверь каждую кнопку отдельно.';host.append(description);const rows=document.createElement('div'),warning=document.createElement('p'),pad=document.createElement('div'),status=document.createElement('p'),output=document.createElement('pre'),resetButton=document.createElement('button'),log=[];feedback=status;pad.className='stylus-test';pad.tabIndex=0;suppressMiddlePaste(pad);pad.textContent='Поле проверки стилуса\nНаведение и касание — здесь ничего не рисуется';pad.setAttribute('aria-label','Поле проверки стилуса');output.className='stylus-log';warning.className='stylus-warning';status.setAttribute('role','status');resetButton.textContent='Вернуть стандартные назначения';resetButton.onclick=()=>{config=defaults();learning=null;save();render();status.textContent='Стандартные назначения восстановлены'};
function render(){rows.replaceChildren();config.bindings.forEach((b,i)=>{const row=document.createElement('div');row.className='stylus-binding';const title=document.createElement('b'),code=document.createElement('small'),learn=document.createElement('button'),select=document.createElement('select'),label=document.createElement('label'),hover=document.createElement('input'),mode=document.createElement('select'),modeLabel=document.createElement('label');title.textContent=b.label;code.textContent=`Сигнал: ${b.type} · buttons=${b.mask}`;learn.textContent=learning===i?'Жду нажатие…':'Распознать кнопку';learn.onclick=()=>{learning=i;render();status.textContent='Наведи перо на поле проверки и зажми '+b.label.toLowerCase()+'. Если ничего не видно — коснись планшета.'};for(const[value,text]of Object.entries(actions)){const option=document.createElement('option');option.value=value;option.textContent=text;select.append(option)}select.value=b.action;select.setAttribute('aria-label',b.label+' — действие');select.onchange=()=>{b.action=select.value;if(duplicate())config.bindings[1-i].action=b.action;reset();save();render()};for(const[value,text]of [['hold','Пока держу'],['press','Нажать для включения, нажать снова для возврата']]){const o=document.createElement('option');o.value=value;o.textContent=text;mode.append(o)}mode.value=b.mode||'hold';mode.setAttribute('aria-label',b.label+' — режим');mode.onchange=()=>{b.mode=mode.value;if(duplicate())config.bindings[1-i].mode=b.mode;reset();save();render()};modeLabel.textContent='Режим кнопки';modeLabel.append(mode);hover.type='checkbox';hover.checked=b.hover;hover.onchange=()=>{b.hover=hover.checked;if(duplicate())config.bindings[1-i].hover=b.hover;save();render()};label.append(hover,document.createTextNode(b.mode==='press'?' Переключать при наведении, без касания':' Действовать и над планшетом, без касания'));row.append(title,code,learn,select,modeLabel,label);rows.append(row)});warning.textContent=duplicate()?'Обеим кнопкам назначен одинаковый сигнал. Для Folio это одна кнопка: действие общее. Если проверка подтверждает это при одинаковом положении пера, различать их нужно в настройках драйвера.':''}
function inspect(e){e.preventDefault();const context=e.type==='contextmenu'&&e.button===2;
 const m=context?2:mask(e),s=context?{type:e.pointerType||'mouse',mask:m}:signal(e);
 const r=context?bindingFor(s.type,m):resolve(e),contact=tipContact(e);const active=context?r?.hover&&r.mode==='press':r?.active;const line=`${e.type} · ${e.pointerType||'mouse'} · button=${e.button} · buttons=${e.buttons} · pressure=${Number(e.pressure||0).toFixed(2)} · ${contact?'касание':'наведение'} · ${active?actions[r.action]:'без действия'}`;if(line!==last){log.unshift(line);log.splice(12);output.textContent=log.join('\n');last=line}if(learning!==null&&s&&m&&e.type!=='pointerup'&&e.type!=='pointercancel'){const index=learning;config.bindings[index].type=s.type;config.bindings[index].mask=s.mask;if(duplicate()){config.bindings[index].action=config.bindings[1-index].action;config.bindings[index].hover=config.bindings[1-index].hover;config.bindings[index].mode=config.bindings[1-index].mode||'hold'}learning=null;save();render();status.textContent='Сигнал сохранён. Теперь отпусти кнопку и проверь вторую.'}}
for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])pad.addEventListener(type,inspect);pad.addEventListener('contextmenu',inspect);host.append(rows,warning,pad,status,output,resetButton);render()}
window.addEventListener('blur',reset);window.FolioStylus={resolve,signal,update,contextPress,reset,mount,suppressMiddlePaste,get:()=>JSON.parse(JSON.stringify(config))};window.addEventListener('storage',e=>{if(e.key===KEY){reset();try{config=JSON.parse(e.newValue)||defaults()}catch{config=defaults()}}});})();
