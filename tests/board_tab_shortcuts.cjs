const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
const assert=require('node:assert/strict');

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(7500);
  await page.goto('http://127.0.0.1:8765/#board');
  const board=page.frameLocator('#boardFrame');
  const tabs=board.locator('.tab-title');
  const active=()=>tabs.evaluateAll(items=>items.findIndex(item=>item.getAttribute('aria-selected')==='true'));
  for(let i=0;i<4;i++){
   if(i)await board.locator('#new').click();
   await board.locator('#tabBlank').click();
   await board.locator('#applyLayout').click();
  }
  assert.equal(await active(),3);
  assert.equal(await tabs.count(),4);
  const {keyboard}=page;
  const shortcut=digit=>keyboard.press('Control+Digit'+digit);
  await keyboard.press('Meta+Backquote+Digit1');
  assert.equal(await active(),3);
  await shortcut('2');
  assert.equal(await active(),1);
  await page.locator('#home').focus();
  await shortcut('1');
  assert.equal(await active(),0);
  await shortcut('5');
  await keyboard.press('Control+Shift+Digit3');
  assert.equal(await active(),0);
  await board.locator('#toolSettings').evaluate(dialog=>dialog.showModal());
  await shortcut('3');
  assert.equal(await active(),0);
  await board.locator('#toolSettings').evaluate(dialog=>dialog.close());
  const second=await tabs.nth(1).evaluate(tab=>tab.parentElement.dataset.docId);
  await tabs.nth(1).dragTo(tabs.nth(0),{targetPosition:{x:1,y:12}});
  assert.equal(await tabs.nth(0).evaluate(tab=>tab.parentElement.dataset.docId),second);
  await shortcut('1');
  assert.equal(await active(),0);
  const cancelled=await tabs.nth(0).evaluate(tab=>!tab.dispatchEvent(new KeyboardEvent('keydown',{
   bubbles:true,cancelable:true,code:'Digit4',ctrlKey:true,
  })));
  assert.equal(cancelled,true,'a valid shortcut cancels the browser default');
  assert.equal(await active(),3);
  for(let i=4;i<12;i++){
   await board.locator('#new').click();
   await board.locator('#tabBlank').click();
   await board.locator('#applyLayout').click();
  }
  await shortcut('9');
  assert.equal(await active(),8);
  await shortcut('0');
  assert.equal(await active(),9);
  await keyboard.down('Control');
  await keyboard.press('Digit1');
  assert.equal(await active(),0,'selection happens before Ctrl is released');
  await keyboard.press('Digit2');
  assert.equal(await active(),11);
  await keyboard.up('Control');
  await shortcut('2');
  assert.equal(await active(),1);
  await keyboard.press('Control+Alt+Digit3');
  assert.equal(await active(),1);
  assert.deepEqual(errors,[]);
  console.log('PASS board shortcuts in board and app, modal guard and tab order');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1)});
