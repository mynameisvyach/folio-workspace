'use strict';

const defaultColor='#151515';
const colorTools=['pen','marker','text','line','arrow','rect','ellipse'];
const toolSizes={pen:3,marker:15,eraser:16,line:3,arrow:3,rect:3,ellipse:3};
const toolColors={};
let sameWidths={};
try{
 const saved=JSON.parse(localStorage.getItem('folio-tool-widths'));
 const colors=JSON.parse(localStorage.getItem('folio-tool-colors'));
 for(const name of Object.keys(toolSizes)){
  const size=saved?.sizes?.[name];
  if(Number.isFinite(size)&&size>=1&&size<=30)toolSizes[name]=size;
 }
 sameWidths=saved?.same||{};
 for(const name of colorTools)if(/^#[0-9a-f]{6}$/i.test(colors?.[name]))toolColors[name]=colors[name];
}catch{}
function saveSizes(){localStorage.setItem('folio-tool-widths',JSON.stringify({sizes:toolSizes,same:sameWidths}))}
function widthFor(name){return name!=='pen'&&sameWidths[name]?toolSizes.pen:toolSizes[name]||3}
function colorFor(name){return toolColors[name]||defaultColor}
