const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
const assert=require('node:assert/strict');

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1058,height:780}});
  page.setDefaultTimeout(7500);
  await page.goto('http://127.0.0.1:8765/');
  await page.locator('#goBoard').click();
  const board=page.frameLocator('#boardFrame');

  await board.locator('#tabBlank').click();
  await board.locator('#layoutOrientation').selectOption('landscape');
  await board.locator('#applyLayout').click();
  const frame=await (await page.locator('#boardFrame').elementHandle()).contentFrame();
  assert.deepEqual(await frame.evaluate(()=>[doc.layout.orientation,boardBounds().w,boardBounds().h]),['landscape',800*297/210,800]);
  assert.deepEqual(await frame.evaluate(()=>[doc.background,doc.layout.showPages]),['white',false]);
  await board.locator('[data-tool=text]').click();
  await board.locator('#sheet').click();
  await board.locator('[data-format=formula]').click();
  await board.locator('#boardTextDialog #mathKeyboard').waitFor();
  assert.equal(await board.locator('#formulaDialog').isVisible(),false);
  const tabs=board.locator('#mathKeyboard .MLK__toolbar');
  for(const width of [1058,320]){
   await page.setViewportSize({width,height:780});
   let geometry;
   for(const name of ['Основное','Функции','Анализ']){
    await tabs.getByText(name,{exact:true}).filter({visible:true}).click();
    const layout=await frame.evaluate(async()=>{
     await document.fonts.ready;
     const rows=document.querySelector('#mathKeyboard .MLK__layer.is-visible .MLK__rows');
     const {y,height}=rows.getBoundingClientRect();
     const keys=[...rows.querySelectorAll('.MLK__keycap')];
     const {width,height:keyHeight}=keys[0].getBoundingClientRect();
     const fits=keys.every(key=>{
      const bounds=key.getBoundingClientRect();
      return [...key.children].every(label=>{
       const {left,right,top,bottom,width,height}=label.getBoundingClientRect();
       return !width||!height||left>=bounds.left&&right<=bounds.right&&top>=bounds.top&&bottom<=bounds.bottom;
      });
     });
     return {y,height,width,keyHeight,fits};
    });
    assert.equal(layout.fits,true,name+' keys at '+width+'px');
    if(geometry)assert.deepEqual(layout,geometry);
    geometry=layout;
   }
  }
  await page.setViewportSize({width:1058,height:780});
  await tabs.getByText('Основное',{exact:true}).filter({visible:true}).click();
  const vector=board.locator('#mathKeyboard .MLK__layer.is-visible .MLK__keycap').first();
  const key=await vector.boundingBox();
  assert(key?.height>0);
  await vector.click();
  await page.keyboard.type('v');
  assert.match(await board.locator('#mathInput').evaluate(field=>field.value),/^\\vec\{v\}$/);
  await board.locator('#insertFormula').click();
  await board.locator('#boardTextApply').click();
  await frame.waitForFunction(()=>doc.items.at(-1)?.text==='$\\vec{v}$');
  const pdf=await frame.evaluate(()=>exportBoardPDF(doc));
  require('node:fs').writeFileSync(process.env.FOLIO_LANDSCAPE_TEST_PDF,Buffer.from(pdf.download.data,'base64'));
  console.log('PASS landscape creation and export, formula tabs, vector input');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)});
