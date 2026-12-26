const assert=require('node:assert/strict');
const {writeFileSync}=require('node:fs');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES
 ? process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');

(async()=>{
 const browser=await chromium.launch({
  executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox'],
 });
 try{
  const page=await browser.newPage({viewport:{width:1260,height:900}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(7500);
  await page.goto('http://127.0.0.1:8765/board/');
  await page.locator('#tabBlank').click();
  await page.locator('#layoutType').selectOption('fixed');
  await page.locator('#applyLayout').click();
  await page.evaluate(()=>{
   setupLayout(doc,'grid',3,1);
   doc.view={x:120,y:100,z:.28};
   const text=(id,x)=>({id,type:'text',x,y:350,text:id,size:24,color:'#151515'});
   doc.items=[text('First',120),text('Second',920),
    {id:'across',type:'stroke',points:[[500,550],[1000,550]],linear:true,width:3}];
   draw();
  });
  await page.locator('[data-tool="select"]').click();
  const coordinate=(cell,dy=500)=>page.evaluate(([cell,dy])=>{
   const bounds=sheet.getBoundingClientRect(),rect=paperGrid().rect([cell,0]),v=doc.view;
   return [bounds.x+v.x+(rect.x+370)*v.z,bounds.y+v.y+(rect.y+dy)*v.z];
  },[cell,dy]);
  async function drag(source,target,insert=false){
   const from=await coordinate(source),to=await coordinate(target);
   await page.mouse.click(...from);
   await page.mouse.down();
   if(insert)await page.keyboard.down('Shift');
   await page.mouse.move(...to,{steps:6});
   assert.equal(await page.evaluate(()=>gesture?.mode),'paperDrag');
   await page.mouse.up();
   if(insert)await page.keyboard.up('Shift');
  }
  const cells=()=>page.evaluate(()=>Object.fromEntries(doc.items.filter(item=>item.type==='text').map(item=>
   [item.id,paperGrid().cellAt(G.point(item.matrix||G.I,[item.x,item.y]))[0]])));
  await drag(0,1);
  assert.deepEqual(await cells(),{First:1,Second:0});
  assert.deepEqual(await page.evaluate(()=>doc.items.filter(item=>item.type==='stroke').map(item=>
   item.points.map(p=>G.point(item.matrix||G.I,p)[0])).sort((a,b)=>a[0]-b[0])),[[0,200],[1300,1600]]);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await cells(),{First:0,Second:1});

  await drag(0,1,true);
  assert.deepEqual(await cells(),{First:1,Second:2});
  assert.deepEqual(await page.evaluate(()=>doc.layout.extraPages),[[3,0]]);
  assert.equal(await page.locator('[data-add-sheet="0,0"]').count(),1);
  await drag(2,0);
  assert.deepEqual(await cells(),{First:1,Second:0});
  assert.equal(await page.locator('[data-add-sheet="2,0"]').count(),1);

  const removeFirst=page.locator('[data-delete-sheet="1,0"]');
  await page.mouse.move(...await coordinate(1));
  assert.equal(await removeFirst.getAttribute('data-hover'),'true');
  await removeFirst.click();
  const dialog=page.getByRole('dialog',{name:'Удаление листа А4'});
  await dialog.getByRole('button',{name:'Отмена'}).click();
  assert.deepEqual(await cells(),{First:1,Second:0});
  await removeFirst.click();
  await dialog.getByRole('button',{name:'Удалить'}).click();
  await page.waitForFunction(()=>doc.layout.removedPages.some(([col,row])=>col===1&&row===0));
  assert.deepEqual(await cells(),{Second:0});
  assert.equal(await page.locator('[data-add-sheet="1,0"]').count(),1);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await cells(),{First:1,Second:0});
  await page.keyboard.press('Control+y');
  assert.deepEqual(await cells(),{Second:0});
  await page.evaluate(()=>studyBoardFlush());
  await page.reload();
  await page.waitForFunction(()=>doc?.layout?.removedPages?.length===2);
  const raw=await page.evaluate(async()=>{
   const exported=await exportBoardPDF(doc);
   const preview=await api('board-pdf-info',{name:'Перенос.pdf',data:exported.download.data});
   const {editable}=await api('board-pdf',{upload:preview.upload,pages:''});
   if(editable.layout.removedPages.length!==2||editable.items.some(item=>item.id==='First'))throw Error('Invalid PDF data');
   return exported.download.data;
  });
  if(process.env.FOLIO_SHEET_PDF)writeFileSync(process.env.FOLIO_SHEET_PDF,Buffer.from(raw,'base64'));

  await page.evaluate(()=>{
   doc.items=[];
   doc.layout={type:'fixed',bounds:{x:0,y:0,w:PAGE_W,h:PAGE_H}};
   draw();
  });
  await page.locator('[data-delete-sheet="0,0"]').click();
  assert.equal(await page.locator('dialog[open]').count(),0);
  assert.equal(await page.evaluate(()=>withinBoard([10,10])),false);
  await page.locator('[data-add-sheet="0,0"]').click();
  assert.equal(await page.evaluate(()=>withinBoard([10,10])),true);
  await page.evaluate(()=>{
   doc.pdf={pages:2};
   doc.layout={type:'grid',cols:2,rows:1,bounds:{x:0,y:0,w:2*PAGE_W,h:PAGE_H}};
   const src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
   doc.items=['Page A','Page B'].map((id,index)=>({id,type:'image',src,locked:true,
    x:index*PAGE_W,y:0,w:PAGE_W,h:PAGE_H}));
   tool='select';
   draw();
  });
  await drag(0,1);
  assert.deepEqual(await page.evaluate(()=>importedPages(doc).map(item=>[item.id,item.matrix[4]])),
   [['Page A',800],['Page B',-800]]);
  await page.locator('[data-delete-sheet="1,0"]').click();
  await dialog.getByRole('button',{name:'Удалить'}).click();
  await page.waitForFunction(()=>importedPages(doc).length===1);
  assert.equal(await page.evaluate(()=>importedPages(doc)[0].id),'Page B');
  assert.deepEqual(errors,[]);
  console.log('PASS sheet swap, insert, move, confirmed deletion, undo/redo, roundtrip, restore last sheet');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)});
