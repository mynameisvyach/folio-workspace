const assert=require('node:assert/strict');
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
  await page.locator('#layoutType').selectOption('infinite');
  await page.locator('#applyLayout').click();
  const tools=name=>page.locator(`[data-tool="${name}"]`);
  const zeroView=()=>page.evaluate(()=>{doc.view={x:0,y:0,z:1};draw()});
  await zeroView();
  const sheet=await page.locator('#sheet').boundingBox();
  const move=([x,y])=>page.mouse.move(sheet.x+x,sheet.y+y);
  async function drag(a,b){
   await move(a);
   await page.mouse.down();
   await move(b);
   await page.mouse.up();
  }
  const vertices=page.locator('[data-polyline-vertex]');
  const [a,b,c,d]=[[180,180],[410,180],[410,390],[180,390]];
  await tools('line').click();
  await drag(a,b);
  assert.equal(await vertices.count(),2);
  await drag([450,228],c);
  await drag([450,440],d);
  assert.equal(await vertices.count(),4);
  await drag([165,413],[185,183]);
  const outline=await page.evaluate(()=>({points:doc.items[0].points,active:polylineId}));
  assert.deepEqual(outline,{points:[a,b,c,d,a],active:null});
  assert.equal(await vertices.count(),4);

  await tools('select').click();
  assert.equal(await vertices.count(),0);
  await page.evaluate(()=>studyBoardFlush());
  await page.reload();
  await page.waitForFunction(()=>doc?.items.length===1);
  assert.equal(await vertices.count(),0);
  await zeroView();
  await tools('line').click();
  assert.equal(await vertices.count(),4);
  await drag([a[0]+5,a[1]+3],[c[0]-4,c[1]-8]);
  const diagonal=await page.evaluate(()=>doc.items[1].points);
  assert.deepEqual(diagonal,[a,c]);
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(()=>doc.items.length),1);

  await tools('arrow').click({button:'right'});
  const settings=page.locator('#toolSettings'),dash=settings.getByRole('checkbox',{name:'Пунктир'});
  await dash.check();
  assert(await settings.isVisible());
  assert.equal(await page.locator('#connectionDialog').isVisible(),false);
  assert.notEqual(await settings.locator('#toolStrokePreview path').getAttribute('stroke-dasharray'),'none');
  await tools('arrow').click();
  assert.equal(await vertices.count(),0);
  await drag([570,175],[810,225]);
  assert(await page.evaluate(()=>doc.items.at(-1).connection.dashed));
  await tools('arrow').click({button:'right'});
  assert(await dash.isChecked());
  await dash.uncheck();
  await tools('arrow').click();
  await drag([570,255],[810,305]);
  assert.equal(await page.evaluate(()=>doc.items.at(-1).connection.dashed),false);
  const saved=await page.evaluate(async()=>{
   const exported=await exportBoardPDF(doc);
   const preview=await api('board-pdf-info',{name:'Ломаная.pdf',data:exported.download.data});
   return (await api('board-pdf',{upload:preview.upload,pages:''})).editable.items[0];
  });
  assert.equal(saved.polyline,true);
  assert.deepEqual(saved.points,[a,b,c,d,a]);
  assert.deepEqual(errors,[]);
  console.log('PASS polyline vertices, snapping and closure across reload, inline dashed-arrow preference');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)});
