const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/boot.js?board',r=>r.fulfill({contentType:'application/javascript',body:"window.LOCAL_TOKEN='test';"}));
 await page.route('**/api',r=>{const q=r.request().postDataJSON();return r.fulfill({json:{value:q.action==='board-load'?{docs:[],current:null}:q.action==='board-validate'?q.payload:1}})});
 await page.goto('http://127.0.0.1:8765/board/');await page.waitForFunction(()=>loaded);

 await page.locator('#newBoardChoices').waitFor();
 assert.equal(await page.locator('#newBoardChoices button').count(),4);
 await page.locator('#tabExam').click();
 await page.locator('#examSetup').waitFor();
 assert.equal(await page.locator('dialog[open]').count(),0);
 await page.locator('#closeExam').click();
 await page.locator('#tabFile').click();
 await page.locator('#setupFile').waitFor();
 await page.locator('#fileBack').click();
 await page.locator('#tabBlank').click();
 await page.locator('#layoutSetup').waitFor();
 assert.equal(await page.locator('dialog[open]').count(),0);
 await page.locator('#layoutType').selectOption('grid');
 await page.locator('#applyLayout').click();
 assert.equal(await page.evaluate(()=>doc.layout.type),'grid');
 await page.evaluate(()=>{doc.title='Очень длинное название, которое никогда не должно растягивать вкладку доски.pdf';documentList()});
 assert.equal(Math.round((await page.locator('.board-tab').boundingBox()).width),222);
 await page.locator('.tab-title').click({button:'right'});await page.locator('#lockBoard').click();
 assert.equal(await page.locator('.tab-lock').count(),1);
 const before=await page.evaluate(()=>JSON.stringify(doc.items));await page.mouse.move(600,300);await page.mouse.down();await page.mouse.move(700,400);await page.mouse.up();
 await page.keyboard.press('Control+z');await page.keyboard.press('Delete');
 await page.evaluate(()=>pasteItems([{type:'text',x:10,y:10,text:'blocked'}]));assert.equal(await page.evaluate(()=>JSON.stringify(doc.items)),before);
 await page.locator('.tab-title').click({button:'right'});await page.locator('#lockBoard').click();
 await page.evaluate(()=>{doc.view={x:100,y:100,z:.5};draw()});
 await page.mouse.move(300,300);await page.mouse.down();await page.mouse.move(400,400,{steps:8});await page.mouse.up();
 assert.equal(await page.evaluate(()=>doc.items.length),1);
 await page.locator('.tab-title').click({button:'right'});await page.locator('#changeLayout').click();await page.locator('#layoutType').selectOption('infinite');await page.locator('#applyLayout').click();
 assert.equal(await page.evaluate(()=>doc.layout.type),'infinite');
 await page.locator('.tab-title').click({button:'right'});await page.locator('#pageGuides').check();assert.equal(await page.evaluate(()=>doc.layout.showPages),true);
 await page.keyboard.press('Escape');
 // Occupied tiles prevent shrinking the grid.
 await page.evaluate(()=>{doc.items.push({id:'far',type:'rect',x:1700,y:100,w:30,h:30,width:3});draw()});
 await page.locator('.tab-title').click({button:'right'});await page.locator('#changeLayout').click();await page.locator('#layoutType').selectOption('grid');await page.locator('#layoutCols').fill('1');await page.locator('#layoutRows').fill('1');await page.locator('#applyLayout').click();
 assert.match(await page.locator('#layoutError').textContent(),/минимум/);await page.locator('#cancelLayout').click();
 await page.evaluate(()=>{doc.items=doc.items.filter(o=>o.id!=='far');setupLayout(doc,'grid',2,2,true);draw()});
 await page.locator('.tab-add').click();await page.locator('#tabBlank').click();await page.locator('#applyLayout').click();assert.equal(await page.locator('.board-tab').count(),2);assert.equal(await page.evaluate(()=>doc.layout.type),'fixed');
 await page.locator('.tab-title').first().click();
 await page.locator('.tab-title').first().click({button:'right'});
 await page.screenshot({path:process.env.FOLIO_QA_SCREENSHOT||'/tmp/folio-board-ui-qa.png'});
 await page.keyboard.press('Escape');
 // Imported document defaults and editable metadata restoration.
 await page.evaluate(()=>{window.importResult=null;openPages({editable:{id:'old',title:'Импорт',items:[{id:'a',type:'rect',x:40,y:40,w:60,h:60,width:3}],background:'white',view:{x:0,y:0,z:1},layout:{type:'grid',cols:3,rows:2,showPages:true,bounds:{x:0,y:0,w:2400,h:2*PAGE_H}}}}).then(r=>window.importResult=r)});
 assert.equal(await page.locator('#layoutType').inputValue(),'grid');await page.locator('#layoutType').selectOption('infinite');await page.locator('#applyLayout').click();await page.waitForFunction(()=>window.importResult===true);
 assert.equal(await page.evaluate(()=>doc.layout.type),'infinite');assert.equal(await page.evaluate(()=>doc.items.length),1);
 // Known offscreen objects are omitted from DOM while remaining in the model.
 await page.evaluate(()=>{doc.items.push({id:'offscreen',type:'rect',x:50000,y:50000,w:100,h:100});draw();draw()});
 assert.equal(await page.evaluate(()=>rendered.has('offscreen')),false);assert.equal(await page.evaluate(()=>boxes.has('offscreen')),true);
 assert.deepEqual(errors,[]);console.log('PASS browser: tabs, lock, pointer drawing, layout conversion, import choice, A4 guides, viewport culling');await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
