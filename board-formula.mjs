import {configureFormulaKeyboard} from './formula-keyboard.mjs';

const dialog=document.querySelector('#formulaDialog');
const composer=document.querySelector('#formulaComposer');
const textDialog=document.querySelector('#boardTextDialog');
const slot=document.querySelector('#textFormulaSlot');
const field=document.querySelector('#mathInput');
const apply=document.querySelector('#insertFormula');
const status=document.querySelector('#formulaStatus');
field.mathVirtualKeyboardPolicy='sandboxed';
configureFormulaKeyboard(document.querySelector('#mathKeyboard'));

let edit;
function resetComposer(){
 edit=null;
 window.mathVirtualKeyboard.hide();
 pointerContact=null;
 if(composer.parentNode===slot){
  slot.hidden=true;
  dialog.append(composer);
 }
}
function closeComposer(){
 if(edit?.insertText){
  resetComposer();
  document.querySelector('#boardText').focus({preventScroll:true});
 }else dialog.close();
}
sheet.addEventListener('folio-formula',event=>{
 edit=event.detail;
 if(edit.insertText){
  slot.append(composer);
  slot.hidden=false;
 }else dialog.showModal();
 field.value=edit.existing?.latex||edit.latex||'';
 status.textContent='';
 apply.textContent=edit.insertText?'Вставить в текст':'Сохранить формулу';
 apply.disabled=false;
 field.focus({preventScroll:true});
 window.mathVirtualKeyboard.show();
 if(edit.insertText)composer.scrollIntoView({block:'nearest'});
});
document.querySelector('#closeFormula').onclick=closeComposer;
dialog.addEventListener('close',()=>{if(!dialog.open)resetComposer();});
textDialog.addEventListener('cancel',event=>{
 if(edit?.insertText){event.preventDefault();closeComposer();}
});
textDialog.addEventListener('close',()=>{if(!textDialog.open&&edit?.insertText)resetComposer();});
field.addEventListener('keydown',event=>{
 if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)&&!event.isComposing){
  event.preventDefault();
  apply.click();
 }
});
apply.onclick=async()=>{
 const latex=field.value.trim(),current=edit;
 if(!current||!latex)return;
 if(latex.length>4000||/\\placeholder\b/.test(latex)){
  status.textContent=latex.length>4000?'Формула слишком длинная.':'Заполни все поля формулы.';
  return;
 }
 if(current.insertText){
  closeComposer();
  current.insertText(latex);
  return;
 }
 apply.disabled=true;
 status.textContent='Подготавливаю формулу…';
 try{
  const {renderFormula}=await import('./formula-render.js');
  const {target,point:[x,y],existing}=current;
  const image=await renderFormula(latex,existing?.formulaColor||colorFor('text'));
  if(edit!==current||!dialog.open||doc!==target||target.readOnly||(existing&&!target.items.includes(existing)))return;
  const item={...(existing||{id:crypto.randomUUID(),type:'image',x,y}),...image,latex};
  delete item.asset;
  history();
  if(existing)target.items[target.items.indexOf(existing)]=item;
  else target.items.push(item);
  dialog.close();
  draw();
  changed();
 }catch(error){
  if(edit===current&&dialog.open)status.textContent=error.message||'Не удалось отобразить формулу.';
 }finally{
  if(edit===current)apply.disabled=false;
 }
};
