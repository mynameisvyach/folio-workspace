import {mathjax} from 'mathjax-full/js/mathjax.js';
import {TeX} from 'mathjax-full/js/input/tex.js';
import {SVG} from 'mathjax-full/js/output/svg.js';
import {browserAdaptor} from 'mathjax-full/js/adaptors/browserAdaptor.js';
import {RegisterHTMLHandler} from 'mathjax-full/js/handlers/html.js';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js';

RegisterHTMLHandler(browserAdaptor());
const math=mathjax.document(document,{
 InputJax:new TeX({packages:['base','ams'],formatError:(_jax,error)=>{throw error}}),
 OutputJax:new SVG({fontCache:'none'}),
});

export async function renderFormula(latex,color){
 let svg;
 try{
  math.reset();
  svg=math.convert(latex,{display:true}).querySelector('svg');
 }catch{
  throw Error('Не удалось разобрать формулу. Проверь знаки и скобки.');
 }
 const box=svg.viewBox.baseVal;
 const w=Math.max(1,box.width*.032),h=Math.max(1,box.height*.032);
 svg.setAttribute('xmlns','http://www.w3.org/2000/svg');
 svg.setAttribute('width',String(w));
 svg.setAttribute('height',String(h));
 svg.style.color=color;
 const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
 try{
  const image=new Image();
  image.src=url;
  await image.decode();
  const scale=Math.min(3,4096/Math.max(w,h));
  const canvas=document.createElement('canvas');
  canvas.width=Math.ceil(w*scale);
  canvas.height=Math.ceil(h*scale);
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  return {src:canvas.toDataURL('image/png'),w,h,formulaColor:color};
 }finally{
  URL.revokeObjectURL(url);
 }
}
