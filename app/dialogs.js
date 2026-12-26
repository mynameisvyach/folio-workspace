'use strict';

window.FolioDialog=(()=>{
 let nextId=0;
 function show({title,message='',inputValue,acceptLabel='ОК',cancelable=true}){
  const dialog=document.createElement('dialog');
  dialog.className='folio-message';
  dialog.innerHTML=`<form method="dialog">
   <h2></h2><p></p><input type="text" hidden>
   <div class="folio-message-actions">
    <button type="button">Отмена</button>
    <button value="accept" class="primary"></button>
   </div>
  </form>`;
  const heading=dialog.querySelector('h2'),description=dialog.querySelector('p');
  const input=dialog.querySelector('input'),cancel=dialog.querySelector('button[type=button]');
  const accept=dialog.querySelector('.primary');
  heading.id='folio-message-title-'+(++nextId);
  dialog.setAttribute('aria-labelledby',heading.id);
  heading.textContent=title;
  description.textContent=message;
  description.hidden=!message;
  if(message){
   description.id=heading.id+'-body';
   dialog.setAttribute('aria-describedby',description.id);
  }
  const hasInput=inputValue!==undefined;
  input.hidden=!hasInput;
  input.value=inputValue??'';
  input.setAttribute('aria-label',title);
  cancel.hidden=!cancelable;
  cancel.onclick=()=>dialog.close();
  accept.textContent=acceptLabel;
  (hasInput?input:cancelable?cancel:accept).autofocus=true;
  return new Promise(resolve=>{
   dialog.addEventListener('close',()=>{
    const approved=dialog.returnValue==='accept';
    const result=hasInput?(approved?input.value:null):approved;
    dialog.remove();
    resolve(result);
   },{once:true});
   document.body.append(dialog);
   dialog.showModal();
   if(hasInput)input.select();
  });
 }
 return {
  ask:(message,{title='Подтверждение',acceptLabel='Продолжить'}={})=>show({title,message,acceptLabel}),
  text:(title,inputValue='')=>show({title,inputValue,acceptLabel:'Применить'}),
  notice:(message,title='Folio')=>show({title,message,cancelable:false}),
 };
})();
