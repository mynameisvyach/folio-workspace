const fs=require('node:fs/promises');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES
 ? process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');

(async()=>{
 const browser=await chromium.launch({
  executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox'],
 });
 try{
  const page=await browser.newPage({viewport:{width:1260,height:920}});
  await page.goto('http://127.0.0.1:8765/board/');
  await page.locator('#tabFile').click();
  await page.locator('#setupFile').setInputFiles(process.env.FOLIO_TEST_PDF);
  await page.locator('#confirmPages').click();
  await page.locator('#applyLayout').click();
  await page.waitForFunction(()=>doc?.pdf?.pages===2);
  await page.evaluate(()=>{
   doc.view={x:80,y:35,z:.65};
   toolColors.arrow='#d91628';
   draw();
  });
  await page.locator('[data-tool=arrow]').click();
  const sheet=await page.locator('#sheet').boundingBox();
  const from=[sheet.x+80+80*.65,sheet.y+35+190*.65],to=[sheet.x+80+360*.65,sheet.y+35+240*.65];
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to,{steps:8});
  await page.mouse.up();
  const stack=await page.evaluate(()=>{
   const arrow=doc.items.find(item=>item.connection);
   const page=importedPages(doc)[0];
   const path=rendered.get(arrow.id).firstElementChild;
   const from=path.getPointAtLength(10);
   const {x,y}=new DOMPoint(from.x,from.y).matrixTransform(path.getScreenCTM());
   return {above:[...world.children].indexOf(rendered.get(arrow.id))>[...world.children].indexOf(rendered.get(page.id)),
    hit:document.elementFromPoint(x,y)?.closest('[data-id]')?.dataset.id===arrow.id};
  });
  assert.deepEqual(stack,{above:true,hit:true});
  for(const width of [1260,650,390]){
   await page.setViewportSize({width,height:920});
   const toolbar=await page.locator('.tools').boundingBox(),zoom=await page.locator('.zoom').boundingBox();
   assert.equal(toolbar.y,zoom.y);
   assert.equal(toolbar.height,zoom.height);
   assert(zoom.x+zoom.width<=toolbar.x);
   assert.equal(zoom.x,12,'zoom stays at the left edge of the dock');
   if(width===1260)assert(Math.abs(toolbar.x+toolbar.width/2-width/2)<1);
  }
  const dock=page.locator('#boardDock');
  assert(await dock.evaluate(node=>node.scrollWidth>node.clientWidth));
  await page.locator('#redo').scrollIntoViewIfNeeded();
  assert(await dock.evaluate(node=>node.scrollLeft>0));
  const pdf=await page.evaluate(async()=>{
   doc.items.push(
    {id:'vector-text',type:'text',x:85,y:300,text:'Folio vector test',size:22},
    {id:'vector-marker',type:'stroke',points:[[85,345],[300,360]],width:18,opacity:.3,color:'#f1cb25'},
    {id:'vector-shape',type:'rect',x:85,y:390,w:225,h:60,width:3,color:'#1755c5'}
   );
   return (await exportBoardPDF(doc)).download.data;
  });
  if(process.env.FOLIO_EXPORTED_PDF)await fs.writeFile(process.env.FOLIO_EXPORTED_PDF,Buffer.from(pdf,'base64'));
  assert(Buffer.from(pdf,'base64').subarray(0,5).equals(Buffer.from('%PDF-')));
  console.log('PASS arrows above PDF pages, equal-height dock panels in one row, vector PDF export');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)});
