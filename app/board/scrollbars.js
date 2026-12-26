'use strict';

const viewportScrollbars=$('#viewScrollbars');
const scrollThumbs=[$('#scrollViewX'),$('#scrollViewY')];
let scrollModel=null,scrollDrag=null,scrollFadeTimer=null;

function hideViewportScrollbars(){
 scrollModel=null;
 scrollDrag=null;
 clearTimeout(scrollFadeTimer);
 viewportScrollbars.hidden=true;
 viewportScrollbars.classList.remove('moving');
}
function pulseViewportScrollbars(){
 viewportScrollbars.classList.add('moving');
 clearTimeout(scrollFadeTimer);
 if(!scrollDrag)scrollFadeTimer=setTimeout(()=>viewportScrollbars.classList.remove('moving'),900);
}
function scrollRange(view,index,span){
 const start=index===0?view.bounds?.x:view.bounds?.y;
 const size=index===0?view.bounds?.w:view.bounds?.h;
 if(view.finite)return [start,start+size];
 const center=view.center[index],padding=span*.8;
 return [Math.min(center-span,-span,(start??0)-padding),
  Math.max(center+span,span,(start??0)+(size??0)+padding)];
}
function updateViewportScrollbars(view){
 const previous=scrollModel;
 if(previous&&previous.key!==view.key)hideViewportScrollbars();
 const sameView=previous?.key===view.key;
 const moved=sameView&&(previous.zoom!==view.zoom||view.center.some((value,i)=>value!==previous.center[i]));
 const resized=sameView&&view.size.some((value,i)=>value!==previous.size[i]);
 scrollModel=view;
 viewportScrollbars.hidden=false;
 if(sameView&&!moved&&!resized&&!viewportScrollbars.classList.contains('moving'))return;
 const bounds=typeof view.bounds==='function'?view.bounds():view.bounds;
 scrollThumbs.forEach((thumb,index)=>{
  const track=thumb.parentElement;
  const length=index===0?track.clientWidth:track.clientHeight;
  const span=view.size[index]/view.zoom;
  const range=scrollRange({...view,bounds},index,span);
  const low=range[0],high=Math.max(low+.01,range[1]);
  const fraction=Math.max(0,Math.min(1,(view.center[index]-low)/(high-low)));
  const thumbSize=Math.min(length,Math.max(28,length*span/(high-low+span)));
  const offset=fraction*(length-thumbSize);
  thumb.style.setProperty('--thumb-length',thumbSize+'px');
  thumb.style.setProperty('--thumb-offset',offset+'px');
  thumb.setAttribute('aria-controls',view.graph?'notesGraph':'sheet');
  thumb.setAttribute('aria-valuenow',String(Math.round(fraction*100)));
  thumb.scrollRange={low,high,travel:length-thumbSize};
 });
 if(moved)pulseViewportScrollbars();
}
function updateBoardScrollbars(bounds){
 const view=doc.view,size=[sheet.clientWidth,sheet.clientHeight];
 updateViewportScrollbars({
  key:doc.id,zoom:view.z,size,finite:!!bounds,bounds:bounds||(()=>G.union([...boxes.values()])),
  center:[(size[0]/2-view.x)/view.z,(size[1]/2-view.y)/view.z],
  move(index,value){
   const axis=index===0?'x':'y';
   doc.view[axis]=size[index]/2-value*doc.view.z;
   draw();
   saveBoardView();
  },
 });
}
scrollThumbs.forEach((thumb,index)=>{
 const coordinate=event=>index===0?event.clientX:event.clientY;
 thumb.onpointerdown=event=>{
  if(event.button!==0||!scrollModel||!thumb.scrollRange?.travel)return;
  event.preventDefault();
  scrollDrag={id:event.pointerId,key:scrollModel.key,start:coordinate(event),
   center:scrollModel.center[index],...thumb.scrollRange};
  thumb.setPointerCapture(event.pointerId);
  pulseViewportScrollbars();
 };
 thumb.onpointermove=event=>{
  const drag=scrollDrag;
  if(!drag||drag.id!==event.pointerId||scrollModel?.key!==drag.key)return;
  const value=drag.center+(coordinate(event)-drag.start)*(drag.high-drag.low)/drag.travel;
  scrollModel.move(index,Math.max(drag.low,Math.min(drag.high,value)));
 };
 const finish=event=>{
  if(scrollDrag?.id!==event.pointerId)return;
  scrollDrag=null;
  pulseViewportScrollbars();
 };
 thumb.onpointerup=thumb.onpointercancel=thumb.onlostpointercapture=finish;
 thumb.onkeydown=event=>{
  if(!scrollModel||!thumb.scrollRange)return;
  const direct=index===0?['ArrowLeft','ArrowRight']:['ArrowUp','ArrowDown'];
  const {low,high}=thumb.scrollRange;
  const span=scrollModel.size[index]/scrollModel.zoom;
  let value=scrollModel.center[index];
  if(event.key==='Home')value=low;
  else if(event.key==='End')value=high;
  else if(event.key===direct[0]||event.key==='PageUp')value-=span*(event.key==='PageUp'?1:.1);
  else if(event.key===direct[1]||event.key==='PageDown')value+=span*(event.key==='PageDown'?1:.1);
  else return;
  event.preventDefault();event.stopPropagation();
  scrollModel.move(index,Math.max(low,Math.min(high,value)));
 };
});
