'use strict';

function downloadBoardPDF({data,name}) {
 const stem=name.trim().replace(/(?:\.[0-9]*[a-z][a-z0-9_+-]*)+$/i,'').trimEnd()||'Folio';
 const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
 const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
 const link=document.createElement('a');
 link.href=url;
 link.download=stem+'.pdf';
 link.click();
 setTimeout(()=>URL.revokeObjectURL(url),30000);
}

async function resolveBoardFormulas(items) {
 const images=new Map();
 for(const item of items) {
  const color=item.color||'#151515';
  for(const line of item.text.split('\n')) for(const run of inlineRuns(line)) {
   if(run.latex&&run.latex.length<=4000&&!images.has(JSON.stringify([run.latex,color])))
    images.set(JSON.stringify([run.latex,color]),formulaImage(run.latex,color));
  }
 }
 await Promise.all([...images.values()].map(state=>state.promise));
 return images;
}

function exportFrame(item,bounds) {
 const frame=frameGeometry(item,bounds);
 const {x,y,w,h,radius,polygon}=frame;
 const style={color:FRAME_INK,width:1.5,matrix:item.matrix};
 if(item.frame==='diamond')return {...style,type:'polyline',points:polygon};
 return {...style,type:item.frame==='ellipse'?'ellipse':'rect',x,y,w,h,radius};
}

function exportConnection(item,objects) {
 const path=connectionPath(item,objects),color=item.color||'#151515',width=item.width||3;
 const style={color,width,opacity:item.opacity,pdfRole:'arrow'};
 const output=[{...style,type:'polyline',points:path.samples,dashed:item.connection.dashed}];
 for(const points of connectionHeads(path,item)) output.push({...style,type:'polyline',points,filled:true});
 if(item.connection.label) {
  textMetrics.font='15px "DejaVu Sans", sans-serif';
  const text=item.connection.label,x=path.label[0]-textMetrics.measureText(text).width/2;
  output.push({type:'text',x,y:path.label[1]-8,text,color,size:15,pdfRole:'arrow'});
 }
 return output;
}
async function exportBoardPDF(board,mode=null) {
 const submit=parts=>{
  if(mode==='print')return api('board-print',{board,parts});
  if(mode)return api('board-save-pdf',{board,parts,mode});
  return parts?api('board-export-composed',{board,parts}):api('board-export',board);
 };
 const hasNewObjects=board.kind==='notes'||board.items.some(item=>item.markdown||item.frame||item.connection);
 if(!hasNewObjects) return submit(null);
 const noteItems=board.kind==='notes'?board.notes.map(note=>({type:'text',x:38,y:56,size:18,
  color:'#292722',text:`# ${note.title}\n\n${note.text}`})):[];
 const richItems=board.items.filter(item=>item.markdown);
 const images=await resolveBoardFormulas([...richItems,...noteItems]);
 const objects=new Map(board.items.filter(item=>!item.connection).map(item=>[item.id,item]));
 const parts=[];
 for(const item of boardPaintOrder(board)) {
  if(item.connection){parts.push(...exportConnection(item,objects));continue;}
  const layout=item.markdown?richTextLayout(item,560,images):null;
  if(item.frame) parts.push(exportFrame(item,layout?.bounds||plainObjectBounds(item)));
  if(layout) parts.push(...layout.parts.map(part=>({...part,matrix:item.matrix})));
  else parts.push(item.id);
 }
 let y=0;
 for(const note of noteItems) {
  const layout=richTextLayout({...note,y:note.y+y},720,images);
  parts.push(...layout.parts);
  y=PAGE_H*Math.ceil((y+layout.bounds.h+70)/PAGE_H);
 }
 return submit(parts);
}

function choosePDFConflict(name){
 const dialog=$('#pdfConflictDialog');
 $('#pdfConflictName').textContent=name;
 dialog.returnValue='';
 dialog.showModal();
 return new Promise(resolve=>{
  dialog.addEventListener('close',()=>resolve(dialog.returnValue),{once:true});
 });
}
