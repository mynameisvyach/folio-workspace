const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {execFileSync}=require('node:child_process');

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1250,height:850}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(10000);
  const initial=(await fs.readFile(process.env.FOLIO_CAPTURE_URL,'utf8')).trim();
  assert.match(initial,/#board$/);
  await page.goto(initial);
  assert.equal(await page.locator('#boardFrame').count(),1);
  const frame=page.frameLocator('#boardFrame');
  await frame.locator('.tab-title',{hasText:'Листы % #.pdf'}).waitFor();
  let board=(await page.locator('#boardFrame').elementHandle());
  let child=await board.contentFrame();
  const geometry=await child.evaluate(()=>({
   orientation:doc.layout.orientation,type:doc.layout.type,count:doc.items.length,
   wide:doc.items[0].w>doc.items[0].h,tall:doc.items[1].w<doc.items[1].h,
  }));
  assert.deepEqual(geometry,{orientation:'landscape',type:'fixed',count:2,wide:true,tall:true});
  assert.equal(await frame.locator('#boardSetup').isVisible(),false);
  await page.reload();
  await frame.locator('.tab-title',{hasText:'Листы % #.pdf'}).waitFor();
  assert.equal(await frame.locator('.tab-title').count(),1);
  board=await page.locator('#boardFrame').elementHandle();
  child=await board.contentFrame();
  await frame.locator('.tab-title').click({button:'right'});
  await frame.locator('#changeLayout').click();
  await frame.locator('#layoutType').selectOption('grid');
  await frame.locator('#layoutCols').fill('3');
  await frame.locator('#layoutRows').fill('2');
  await frame.locator('#applyLayout').click();
  await child.evaluate(()=>{
   doc.items.push({id:'retained-text',type:'text',x:30,y:60,size:18,text:'Сохранённая заметка'});
   changed();
   return studyBoardFlush();
  });
  const result=await child.evaluate(async()=>await exportBoardPDF(doc));
  const embedded=process.env.FOLIO_EMBEDDED_PDF;
  await fs.writeFile(embedded,Buffer.from(result.download.data,'base64'));
  execFileSync('python3',[process.env.FOLIO_TEST_LAUNCHER,embedded]);
  assert.equal((await fs.readFile(process.env.FOLIO_CAPTURE_URL,'utf8')).trim(),initial,'launcher must reuse the live browser');
  await child.waitForFunction(()=>doc.items.at(-1)?.text==='Сохранённая заметка'&&book.docs.length===2);
  assert.deepEqual(await child.evaluate(()=>[doc.layout.type,doc.layout.cols]),['grid',3]);
  assert.equal(await frame.locator('#boardSetup').isVisible(),false);
  assert.equal(page.context().pages().length,1);
  await page.close();

  const reopened=await browser.newPage();
  reopened.on('pageerror',error=>errors.push(error.message));
  execFileSync('python3',[process.env.FOLIO_TEST_LAUNCHER,process.env.FOLIO_MIXED_PDF]);
  const queued=embedded.replace(/[^/]+$/,'Следующий PDF.pdf');
  await fs.copyFile(process.env.FOLIO_MIXED_PDF,queued);
  execFileSync('python3',[process.env.FOLIO_TEST_LAUNCHER,queued]);
  const launches=(await fs.readFile(process.env.FOLIO_CAPTURE_URL,'utf8')).trim().split('\n');
  assert.equal(launches.length,2,'launcher must open a new browser only after the previous tab closes');
  await reopened.goto(launches.at(-1));
  const reopenedFrame=await (await reopened.locator('#boardFrame').elementHandle()).contentFrame();
  await reopenedFrame.waitForFunction(()=>book.docs.length===4&&doc.title==='Следующий PDF.pdf');
  assert.deepEqual(errors,[]);
  console.log('PASS desktop launch, opening subsequent PDFs in the same board frame, reopening after tab close and editable PDF restoration');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1)});
