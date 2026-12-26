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
  await page.locator('#layoutType').selectOption('fixed');
  await page.locator('#applyLayout').click();
  const view=()=>page.evaluate(()=>{doc.view={x:180,y:70,z:.4};draw()});
  await view();
  const addRight=page.locator('[data-add-sheet="1,0"]');
  const guide=page.locator('#pageSurface rect[stroke-dasharray]').last();
  assert.equal(await guide.getAttribute('fill'),'none');
  assert(Number(await guide.getAttribute('width'))>0);
  assert.equal(await page.evaluate(()=>withinBoard([900,120])),false);
  await addRight.click();
  assert.deepEqual(await page.evaluate(()=>doc.layout.extraPages),[[1,0]]);
  assert.equal(await page.locator('#boardClip rect').count(),2);
  assert.equal(await page.evaluate(()=>withinBoard([900,120])),true);
  assert.equal(await page.evaluate(()=>withinBoard([900,PAGE_H+30])),false);
  await page.keyboard.press('Control+z');
  assert.equal(await addRight.count(),1);
  await page.keyboard.press('Control+y');
  assert.equal(await addRight.count(),0);

  const sheet=await page.locator('#sheet').boundingBox();
  await page.locator('[data-tool="pen"]').click();
  await page.keyboard.down('Shift');
  await page.mouse.move(sheet.x+560,sheet.y+150);
  await page.mouse.down();
  await page.mouse.move(sheet.x+646,sheet.y+201);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const result=await page.evaluate(async()=>{
   const angle=points=>{
    const [[x,y],[a,b]]=points;
    return Math.round((Math.atan2(b-y,a-x)*180/Math.PI+360)%360)%360;
   };
   const aim=(degrees)=>[400+200*Math.cos(degrees*Math.PI/180),500+200*Math.sin(degrees*Math.PI/180)];
   const test=(bearing,g={start:[400,500]})=>angle([g.start,straightPenEnd(g,aim(bearing))]);
   const g={start:[400,500]};
   const anchors=[...Array.from({length:12},(_,index)=>index*30),45,135,225,315];
   const exported=await exportBoardPDF(doc);
   const preview=await api('board-pdf-info',{name:'Листы.pdf',data:exported.download.data});
   const {editable}=await api('board-pdf',{upload:preview.upload,pages:''});
   return {
    anchors:anchors.map(degrees=>test(degrees-2)),
    hysteresis:[test(31,g),test(33,g),test(35,g),test(33,g),test(32,g)],
    arbitrary:test(37),drawn:angle(doc.items[0].points),
    extra:editable.layout.extraPages,
   };
  });
  assert.deepEqual(result.anchors,[0,30,60,90,120,150,180,210,240,270,300,330,45,135,225,315]);
  assert.deepEqual(result.hysteresis,[30,30,35,33,30]);
  assert.equal(result.arbitrary,37);
  assert.equal(result.drawn,30);
  assert.deepEqual(result.extra,[[1,0]]);
  await page.evaluate(()=>studyBoardFlush());
  await page.reload();
  await page.waitForFunction(()=>doc?.layout?.extraPages?.length===1);
  assert.equal(await page.locator('#boardClip rect').count(),2);
  await page.evaluate(()=>{setupLayout(doc,'infinite');draw()});
  assert.equal(await page.locator('[data-add-sheet]').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS sheet outline, add/undo/redo, active bounds, reload and PDF roundtrip, Shift angles and release');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)});
