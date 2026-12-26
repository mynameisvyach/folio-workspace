import {fsrs,createEmptyCard} from 'ts-fsrs';
export const uuid=()=>globalThis.crypto.randomUUID();
export function empty(){return {format:'folio-1',decks:[],notes:[],cards:[],reviews:[],settings:{retention:.9,newLimit:20,reviewLimit:200,newOrder:'deck',reviewOrder:'due',mix:'after',bury:true}}}
export function dayKey(now=new Date()){const d=new Date(now);d.setHours(d.getHours()-4);return `${d.getFullYear()}-${d.getMonth()+1}-${d.getDate()}`}
export function descendants(data,id){const ids=new Set([id]);let changed=true;while(changed){changed=false;for(const d of data.decks)if(ids.has(d.parent)&&!ids.has(d.id)){ids.add(d.id);changed=true}}return ids}
export function path(data,id){const names=[],seen=new Set();while(id&&!seen.has(id)){seen.add(id);const d=data.decks.find(d=>d.id===id);if(!d)break;names.unshift(d.name);id=d.parent}return names.join(' / ')}
export function clozes(text){return [...new Set([...text.matchAll(/\{\{c(\d+)::([\s\S]*?)\}\}/g)].map(m=>+m[1]).filter(n=>n>0))].sort((a,b)=>a-b)}
export function reconcile(data,note){const dirs=note.type==='reverse'?['front','back']:note.type==='cloze'?clozes(note.front).map(n=>'c'+n):['front'];data.cards=data.cards.filter(c=>c.note!==note.id||dirs.includes(c.direction));for(const direction of dirs)if(!data.cards.some(c=>c.note===note.id&&c.direction===direction))data.cards.push({id:uuid(),note:note.id,direction,schedule:createEmptyCard(),created:Date.now()})}
export function engine(data){return fsrs({request_retention:data.settings.retention,enable_fuzz:true,enable_short_term:true,learning_steps:['1m','10m'],relearning_steps:['10m'],maximum_interval:36500})}
export function predictions(data,card,now=new Date()){return engine(data).repeat(card.schedule,now)}
export function shuffle(arr,rng=Math.random){arr=arr.slice();for(let i=arr.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[arr[i],arr[j]]=[arr[j],arr[i]]}return arr}
export function queue(data,deck,{all=false,now=new Date(),ignoreBuried=false}={}){
 const ids=descendants(data,deck),notes=new Map(data.notes.map(n=>[n.id,n])),day=dayKey(now),opts=data.settings,selected=data.cards.filter(c=>ids.has(notes.get(c.note)?.deck));
 const eligible=selected.filter(c=>ignoreBuried||!opts.bury||c.buried!==day);
 if(all)return eligible;
 // Daily counts use introduction/review card IDs, not repeated learning steps.
 const logs=data.reviews.filter(r=>r.day===day&&ids.has(r.deck));const introduced=new Set(logs.filter(r=>r.before===0).map(r=>r.card)),reviewed=new Set(logs.filter(r=>r.before===2).map(r=>r.card));
 let news=eligible.filter(c=>c.schedule.state===0),reviews=eligible.filter(c=>c.schedule.state===2&&new Date(c.schedule.due)<=now),learning=eligible.filter(c=>[1,3].includes(c.schedule.state)&&new Date(c.schedule.due)<=now);
 if(opts.newOrder==='random')news=shuffle(news);else news.sort((a,b)=>path(data,notes.get(a.note).deck).localeCompare(path(data,notes.get(b.note).deck),'ru')||a.created-b.created);
 if(opts.reviewOrder==='random')reviews=shuffle(reviews);else reviews.sort((a,b)=>new Date(a.schedule.due)-new Date(b.schedule.due));
 const slots=Math.max(0,opts.reviewLimit-reviewed.size);reviews=reviews.slice(0,slots);news=news.slice(0,Math.max(0,Math.min(opts.newLimit-introduced.size,slots-reviews.length)));
 let rest=opts.mix==='before'?[...news,...reviews]:opts.mix==='mixed'?shuffle([...news,...reviews]):[...reviews,...news];
 return [...learning.sort((a,b)=>new Date(a.schedule.due)-new Date(b.schedule.due)),...rest];
}
export function grade(data,card,rating,now=new Date()){
 if(![1,2,3,4].includes(rating))throw Error('Неверная оценка');
 const note=data.notes.find(n=>n.id===card.note),result=predictions(data,card,now)[rating];
 data.reviews.push({card:card.id,note:card.note,deck:note.deck,day:dayKey(now),before:card.schedule.state,rating,at:now.toISOString(),log:result.log});card.schedule=result.card;
 if(data.settings.bury)for(const sibling of data.cards)if(sibling.note===card.note&&sibling.id!==card.id)sibling.buried=dayKey(now);
 return result;
}
export function validate(data){
 if(!data||data.format!=='folio-1'||!['decks','notes','cards','reviews'].every(k=>Array.isArray(data[k])))throw Error('Нужен экспорт Folio (.json)');
 if(data.notes.length>100000||data.cards.length>300000)throw Error('Слишком большая коллекция');
 const unique=(list)=>{const ids=new Set();for(const o of list){if(!o||typeof o.id!=='string'||ids.has(o.id))throw Error('Повторяющийся или неверный ID');ids.add(o.id)}return ids};
 const decks=unique(data.decks),notes=unique(data.notes);unique(data.cards);
 const deckById=new Map(data.decks.map(d=>[d.id,d]));
 const directions=new Set();
 for(const d of data.decks){if(typeof d.name!=='string'||!d.name.trim()||d.parent&&!decks.has(d.parent))throw Error('Неверная колода');let p=d,seen=new Set();while(p){if(seen.has(p.id))throw Error('Колоды образуют цикл');seen.add(p.id);p=deckById.get(p.parent)}}
 for(const n of data.notes){if(!decks.has(n.deck)||!['basic','reverse','cloze','choice'].includes(n.type)||typeof n.front!=='string'||typeof n.back!=='string')throw Error('Неверная карточка');if(n.type==='cloze'&&!clozes(n.front).length)throw Error('Карточка без пропуска');if(n.type==='choice'&&(!Array.isArray(n.options)||n.options.length<2||n.options.length>8||!n.options.every(o=>typeof o.id==='string'&&typeof o.html==='string')||!n.options.some(o=>o.id===n.correct)))throw Error('Неверные варианты ответа')}
 for(const c of data.cards){const key=JSON.stringify([c.note,c.direction]);if(typeof c.direction!=='string'||directions.has(key))throw Error('Повторяющееся или неверное направление карточки');directions.add(key);const s=c.schedule;if(!notes.has(c.note)||!s||![0,1,2,3].includes(s.state)||!Number.isFinite(+new Date(s.due))||!['stability','difficulty','reps','lapses','learning_steps','scheduled_days','elapsed_days'].every(k=>Number.isFinite(s[k])&&s[k]>=0)||s.last_review&&!Number.isFinite(+new Date(s.last_review)))throw Error('Повреждено расписание карточки')}
 data.settings={...empty().settings,...data.settings};delete data.settings.focus;delete data.settings.break;if(!(data.settings.retention>=.7&&data.settings.retention<=.99))throw Error('Неверная цель запоминания');for(const k of ['newLimit','reviewLimit'])if(!Number.isInteger(data.settings[k])||data.settings[k]<0||data.settings[k]>10000)throw Error('Неверные настройки');return data;
}
