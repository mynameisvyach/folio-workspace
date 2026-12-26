const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
const assert=require('node:assert/strict');

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1250,height:850}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(7500);
  await page.goto('http://127.0.0.1:8765/board/');
  await page.waitForFunction(()=>loaded);
  assert.equal(await page.locator('#status').textContent(),'');

  await page.locator('#tabFile').click();
  await page.locator('#setupFile').setInputFiles(process.env.FOLIO_TEST_PDF);
  await page.locator('#confirmPages').click();
  await page.locator('#layoutType').selectOption('grid');
  assert.equal(await page.locator('#layoutPageFlow').inputValue(),'column');
  await page.locator('#layoutCols').fill('3');
  await page.locator('#layoutRows').fill('21');
  await page.locator('#applyLayout').click();
  assert.match(await page.locator('#layoutError').textContent(),/22 рядов/);
  await page.locator('#layoutRows').fill('22');
  await page.locator('#applyLayout').click();
  const geometry=await page.evaluate(()=>({
   flow:doc.layout.pageFlow,cols:doc.layout.cols,rows:doc.layout.rows,count:doc.items.length,
   sameColumn:doc.items.every(item=>item.x>=boardBounds().x+PAGE_W&&item.x<boardBounds().x+2*PAGE_W),
   lastRow:Math.floor((doc.items.at(-1).y-boardBounds().y)/PAGE_H),
   zoom:doc.view.z,firstRowY:doc.view.y+boardBounds().y*doc.view.z,
   overlay:world.nextElementSibling.id,lines:$('#pageGuidesOverlay').children.length,
  }));
  assert.deepEqual([geometry.flow,geometry.cols,geometry.rows,geometry.count],['column',3,22,22]);
  assert(geometry.sameColumn&&geometry.lastRow===21);
  assert(geometry.zoom>.25&&geometry.firstRowY>=0&&geometry.firstRowY<80);
  assert(geometry.lines>0&&geometry.overlay==='pageGuidesOverlay');
  await page.evaluate(()=>{
   const page=doc.items.at(-1);
   doc.items.push({id:'overlay',type:'rect',x:page.x+100,y:page.y+100,w:20,h:20,width:2});
   draw();
  });
  await page.locator('.tab-title').click({button:'right'});
  assert.equal(await page.locator('#pageGuideLabel').isVisible(),false);
  await page.locator('#changeLayout').click();
  await page.locator('#layoutPageFlow').selectOption('grid');
  await page.locator('#layoutRows').fill('7');
  await page.locator('#applyLayout').click();
  assert.match(await page.locator('#layoutError').textContent(),/минимум 8/);
  await page.locator('#layoutRows').fill('8');
  await page.locator('#applyLayout').click();
  const result=await page.evaluate(()=>{
   const first=doc.items[0],second=doc.items[1],last=doc.items[21],overlay=doc.items.at(-1);
   const p=G.point(overlay.matrix||G.I,[overlay.x,overlay.y]);
   return [doc.layout.pageFlow,second.x-first.x,Math.round(p[0]-last.x),Math.round(p[1]-last.y)];
  });
  assert.deepEqual(result,['grid',800,100,100]);
  await page.locator('#undo').click();
  assert.deepEqual(await page.evaluate(()=>[doc.layout.pageFlow,doc.layout.rows,doc.items.at(-1).matrix]),['column',22,undefined]);
  assert.deepEqual(errors,[]);
  console.log('PASS first launch, PDF 3×22 with spare side columns, validation, always-on foreground guides, annotation reflow and undo');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1)});
