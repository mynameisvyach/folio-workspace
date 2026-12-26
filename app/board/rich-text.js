'use strict';

const textMetrics = document.createElement('canvas').getContext('2d');
const formulaImages = new Map();
const textFormulaImages = new WeakMap();
const inlineToken = /\[\[([^\[\]\n]+)\]\]|\[([^\[\]\n]+)\]\((https?:\/\/[^\s()]+)\)|\$([^$\n]+)\$|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|__([^_\n]+)__/g;

function inlineRuns(line) {
 const runs = [];
 let start = 0;
 for (const match of line.matchAll(inlineToken)) {
  const [whole, note, link, href, latex, bold, italic, underlined] = match;
  if (match.index > start) runs.push({text:line.slice(start, match.index)});
  runs.push({text:note || link || latex || bold || italic || underlined, note, href, latex,
   bold:!!bold, italic:!!italic, underline:!!underlined});
  start = match.index + whole.length;
 }
 if (start < line.length) runs.push({text:line.slice(start)});
 return runs;
}

function formulaImage(latex, color) {
 const key = JSON.stringify([latex, color]);
 if (!formulaImages.has(key)) {
  if (formulaImages.size >= 300) formulaImages.delete(formulaImages.keys().next().value);
  const state = {};
  state.promise = import('./formula-render.js').then(module => module.renderFormula(latex,color))
   .then(image => {state.image=image;}, () => {}).finally(()=>{state.settled=true;});
  formulaImages.set(key, state);
 }
 return formulaImages.get(key);
}

function richTextLayout(item, maxWidth=560, images=null) {
 const parts=[], waiting=new Set();
 let itemImages=textFormulaImages.get(item);
 if(!itemImages){itemImages=new Map();textFormulaImages.set(item,itemImages);}
 const size=item.size||24, color=item.color||'#151515';
 const left=item.x, top=item.y-size;
 let y=top, right=left;
 for (let line of item.text.split('\n')) {
  const heading=line.match(/^(#{1,3})\s+/);
  const quote=line.startsWith('> ');
  const checklist=line.match(/^[-*] \[([ xX])\] /);
  const bullet=/^[-*] /.test(line);
  const numbered=line.match(/^\d+\. /);
  const scale=heading?[1.6,1.35,1.15][heading[1].length-1]:1;
  const fontSize=size*scale;
  const indent=quote||bullet||numbered?fontSize*1.35:0;
  let x=left, row=[], ascent=fontSize, descent=fontSize*.35;
  const nextRow=()=>{
   for (const part of row) {
    parts.push({...part,y:part.type==='image'?y+ascent-part.h+fontSize*.12:y+ascent});
   }
   right=Math.max(right,x);
   y+=ascent+descent;
   x=left+indent;
   row=[];
   ascent=fontSize;
   descent=fontSize*.35;
  };
  const write=(text,run={})=>{
   const style={type:'text',size:fontSize,color:run.href||run.note?'#1755c5':color,
    bold:!!(heading||item.bold||run.bold),italic:!!(quote||item.italic||run.italic),
    underline:!!(item.underline||run.underline||run.href||run.note)};
   textMetrics.font=`${style.italic?'italic':'normal'} ${style.bold?'bold':'normal'} ${fontSize}px "DejaVu Sans", sans-serif`;
   const measure=value=>textMetrics.measureText(value).width;
   let last;
   const add=value=>{
    if(last&&row.at(-1)===last){x-=measure(last.text);last.text+=value;x+=measure(last.text);}
    else {last={...style,x,text:value,href:run.href,note:run.note};row.push(last);x+=measure(value);}
   };
   for (const word of text.match(/\s+|\S+/g)||[]) {
    const limit=left+maxWidth;
    if (x+measure(word)>limit && x>left+indent) nextRow();
    if (measure(word)<=maxWidth-indent || /^\s+$/.test(word)) {
     if (!/^\s+$/.test(word)||x+measure(word)<=limit) add(word);
     continue;
    }
    let piece='';
    for (const letter of word) {
     if (piece && x+measure(piece+letter)>limit) {add(piece);nextRow();piece='';}
     piece+=letter;
    }
    if (piece) add(piece);
   }
  };
  if (heading) line=line.slice(heading[0].length);
  else if (quote) {write('│');line=line.slice(2);}
  else if (checklist) {write(checklist[1]===' '?'☐':'☑');line=line.slice(checklist[0].length);}
  else if (bullet) {write('•');line=line.slice(2);}
  else if (numbered) {write(numbered[0].trim());line=line.slice(numbered[0].length);}
  if (indent) x=Math.max(x+fontSize*.25,left+indent);
  for (const run of inlineRuns(line)) {
   if (run.latex&&run.latex.length<=4000) {
    const key=JSON.stringify([run.latex,color]);
    const state=images?.get(key)||itemImages.get(key)||formulaImage(run.latex,color);
    itemImages.set(key,state);
    if (!images) waiting.add(state);
    if (state.image) {
     const factor=Math.min(fontSize/30,(maxWidth-indent)/state.image.w);
     const w=state.image.w*factor,h=state.image.h*factor;
     if (x+w>left+maxWidth&&x>left+indent) nextRow();
     row.push({...state.image,type:'image',latex:run.latex,x,w,h});
     ascent=Math.max(ascent,h+fontSize*.14);
     x+=w;
     continue;
    }
   }
   write(run.text,run);
  }
  nextRow();
 }
 return {parts,bounds:{x:left,y:top,w:Math.max(right-left,1),h:Math.max(y-top,1)},waiting};
}

const boardTextLayouts=new WeakMap();
function boardRichLayout(item){
 const previous=boardTextLayouts.get(item);
 if(previous&&!previous.pending.some(state=>state.settled))return previous.layout;
 const layout=richTextLayout(item);
 boardTextLayouts.set(item,{layout,pending:[...layout.waiting].filter(state=>!state.settled)});
 return layout;
}

function richTextNode(layout, openNote=null) {
 const node=el('g');
 for (const part of layout.parts) {
  if (part.type==='image') {
   node.append(el('image',{x:part.x,y:part.y,width:part.w,height:part.h,href:part.src,'aria-label':part.latex}));
   continue;
  }
  const glyph=el('text',{x:part.x,y:part.y,fill:part.color,'font-size':part.size,
   'font-family':'DejaVu Sans,sans-serif','font-weight':part.bold?'bold':'normal',
   'font-style':part.italic?'italic':'normal','text-decoration':part.underline?'underline':'none','xml:space':'preserve'});
  glyph.textContent=part.text;
  if (part.href||part.note&&openNote) {
   const link=el('a',{href:part.href||'#',...(part.href?{target:'_blank',rel:'noopener noreferrer'}:{})});
   if(part.href)link.addEventListener('click',event=>{
    if(world.contains(link)&&!event.ctrlKey&&!event.metaKey&&!doc?.readOnly)event.preventDefault();
   });
   if (part.note) link.addEventListener('click',event=>{event.preventDefault();openNote(part.note);});
   link.append(glyph);
   node.append(link);
  } else node.append(glyph);
 }
 return node;
}

function showTextPreview(host, item, openNote=null) {
 const style=getComputedStyle(host);
 const width=host.clientWidth-parseFloat(style.paddingLeft||0)-parseFloat(style.paddingRight||0);
 const layout=richTextLayout(item,width>0?Math.max(120,Math.min(1100,width-4)):560);
 const {w,h}=layout.bounds;
 const svg=el('svg',{viewBox:`0 0 ${w+3} ${h+3}`,width:w+3,height:h+3});
 svg.append(richTextNode(layout,openNote));
 host.replaceChildren(svg);
 const pending=[...layout.waiting].filter(state=>!state.settled);
 if (pending.length) Promise.all(pending.map(state=>state.promise)).then(()=>{
  if (svg.parentNode===host) showTextPreview(host,item,openNote);
 });
}

const textDialog=$('#boardTextDialog'),textForm=$('#boardTextForm'),textInput=$('#boardText');
let textEdit=null;
function openTextEditor(point,existing,noteSave=null) {
 if (textDialog.open) return;
 textEdit={target:doc,existing,point,noteSave,markdown:!!(noteSave||existing?.markdown||!existing)};
 $('#boardTextTitle').textContent=noteSave?'Заметка':existing?'Редактировать текст':'Текст на доске';
 $('#noteTitleLabel').hidden=!noteSave;
 $('#boardTextApply').hidden=!!(noteSave&&doc.readOnly);
 textInput.readOnly=$('#noteTitle').readOnly=!!(noteSave&&doc.readOnly);
 $('#textFormats').hidden=textInput.readOnly;
 $('[data-format=wiki]').hidden=!noteSave;
 $('#noteTitle').required=!!noteSave;
 $('#noteTitle').value=noteSave?existing?.title||'':'';
 $('#textAppearance').hidden=!!noteSave;
 $('#boardTextError').textContent='';
 textInput.required=!noteSave;
 textInput.value=existing?.text||'';
 $('#boardTextSize').value=existing?.size||18;
 $('#boardTextColor').value=existing?.color||colorFor('text');
 for (const key of ['bold','italic','underline']) textForm.elements[key].checked=!!existing?.[key];
 $('#boardTextApply').textContent=existing?'Сохранить':'Добавить';
 textDialog.showModal();
 updateTextPreview();
 (noteSave&&!existing?$('#noteTitle'):textInput).focus();
}
function updateTextPreview() {
 const preview=$('#boardTextPreview');
 showTextPreview(preview,{text:textInput.value,x:0,y:18,size:18,color:$('#boardTextColor').value,
  ...Object.fromEntries(['bold','italic','underline'].map(key=>[key,textForm.elements[key].checked]))});
}
$('#boardTextCancel').onclick=()=>textDialog.close();
textDialog.addEventListener('close',()=>{if(!textDialog.open)textEdit=null;pointerContact=null});
textForm.addEventListener('input',updateTextPreview);
window.addEventListener('resize',()=>{if(textDialog.open)updateTextPreview();});
textInput.addEventListener('keydown',e=>{
 if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.isComposing){e.preventDefault();textForm.requestSubmit();}
});

function insertFormatting(start,end,replacement,selectionStart=replacement.length,selectionEnd=selectionStart) {
 textEdit.markdown=true;
 textInput.focus();
 // Typing through the editor preserves its native undo history.
 textInput.setSelectionRange(start,end);
 if (!document.execCommand('insertText',false,replacement)) textInput.setRangeText(replacement,start,end,'end');
 textInput.setSelectionRange(start+selectionStart,start+selectionEnd);
 updateTextPreview();
}

$('#textFormats').onclick=async event=>{
 const format=event.target.closest('[data-format]')?.dataset.format;
 if(!format||!textEdit||textInput.readOnly)return;
 const {selectionStart:start,selectionEnd:end,value}=textInput;
 const selectedText=value.slice(start,end);
 const prefixes={heading:'# ',bullet:'- ',numbered:'1. ',task:'- [ ] ',quote:'> '};
 const wraps={bold:'**',italic:'*',underline:'__'};
 if (prefixes[format]) {
  const first=value.lastIndexOf('\n',start-1)+1;
  const next=value.indexOf('\n',end),last=next===-1?value.length:next;
  const replacement=value.slice(first,last).split('\n').map(line=>{
   if(format==='task'&&line.startsWith('- [ ] '))return '- [x] '+line.slice(6);
   if(format==='task'&&/^- \[x\] /i.test(line))return '- [ ] '+line.slice(6);
   return prefixes[format]+line;
  }).join('\n');
  insertFormatting(first,last,replacement);
 } else if (wraps[format]) {
  const mark=wraps[format];
  insertFormatting(start,end,mark+selectedText+mark,mark.length,mark.length+selectedText.length);
 } else if (format==='link') {
  const editor=textEdit,url=await FolioDialog.text('Адрес ссылки','https://');
  if(textEdit!==editor||!textDialog.open)return;
  if (url&&/^https?:\/\/[^\s()]+$/i.test(url)) insertFormatting(start,end,`[${(selectedText||'Ссылка').replace(/[\[\]\n]/g,' ')}](${url})`);
 } else if (format==='wiki') {
  insertFormatting(start,end,`[[${selectedText}]]`,2,2+selectedText.length);
 } else if (format==='formula') {
  const editor=textEdit;
  const token=[...value.matchAll(inlineToken)].find(match=>match[4]&&start>=match.index&&end<=match.index+match[0].length);
  const formulaStart=token?token.index:start,formulaEnd=token?token.index+token[0].length:end;
  sheet.dispatchEvent(new CustomEvent('folio-formula',{detail:{latex:token?.[4]||selectedText,
   insertText:latex=>{if(textEdit===editor&&textDialog.open)insertFormatting(formulaStart,formulaEnd,`$${latex}$`);}}}));
 }
};
textForm.onsubmit=async e=>{
 e.preventDefault();
 if (!textEdit||textEdit.saving||!$('#textFormulaSlot').hidden) return;
 const edit=textEdit;
 const text=textInput.value.replace(/\t/g,'    ');
 const {target,existing,point:[x,y],noteSave,markdown}=textEdit;
 if(doc!==target||target.readOnly||(!noteSave&&existing&&!target.items.includes(existing))){textDialog.close();return;}
 if(noteSave) {
  const error=noteSave($('#noteTitle').value.trim(),text);
  if(error) {$('#boardTextError').textContent=error;return;}
  textDialog.close();
  return;
 }
 if(!text.trim()){textInput.focus();return;}
 const item={...(existing||{id:crypto.randomUUID(),type:'text',x,y}),text,size:+$('#boardTextSize').value,color:$('#boardTextColor').value};
 if(markdown||/^(?:#{1,3} |[-*] |\d+\. |> )|\[\[|\*\*|\$[^$]+\$/m.test(text)) item.markdown=true;
 for(const key of ['bold','italic','underline']) item[key]=textForm.elements[key].checked;
 if(item.markdown&&item.text.includes('$')){
  edit.saving=true;
  const apply=$('#boardTextApply');
  apply.disabled=true;
  try {
   const layout=richTextLayout(item);
   await Promise.all([...layout.waiting].map(state=>state.promise));
  } finally {edit.saving=false;apply.disabled=false;}
  if(textEdit!==edit||!textDialog.open||doc!==target||target.readOnly||(existing&&!target.items.includes(existing)))return;
 }
 history();
 if(existing)target.items[target.items.indexOf(existing)]=item;
 else target.items.push(item);
 textDialog.close();
 draw();
 changed();
};
