const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
const assert=require('node:assert/strict');

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1250,height:850}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(7500);
  await page.route('**/boot.js?board',route=>route.fulfill({
   contentType:'application/javascript',
   body:'window.LOCAL_TOKEN="test";window.STYLUS_BOOT={bindings:[{label:"Ближе к перу",type:"pen",mask:4,action:"select",mode:"press",hover:true},{label:"Верхняя кнопка",type:"pen",mask:32,action:"eraser",mode:"hold",hover:true}]};',
  }));
  await page.route('**/api',route=>{
   const request=route.request().postDataJSON();
   return route.fulfill({json:{value:request.action==='board-load'?{docs:[]}:request.action==='board-validate'?request.payload:1}});
  });
  await page.goto('http://127.0.0.1:8765/board/');
  await page.locator('#tabBlank').click();
  await page.locator('#layoutType').selectOption('infinite');
  await page.locator('#applyLayout').click();
  const sheet=page.locator('#sheet');
  await sheet.waitFor();
  const result=await page.evaluate(()=>{
   const rect=sheet.getBoundingClientRect();
   const send=(type,button,buttons)=>sheet.dispatchEvent(new PointerEvent(type,{
    bubbles:true,cancelable:true,pointerType:'pen',pointerId:8,button,buttons,
    clientX:rect.left+100,clientY:rect.top+100,
   }));
   const downCancelled=!send('pointerdown',1,4);
   const toggled=tool;
   send('pointerup',1,0);
   send('pointerdown',1,4);
   send('pointerup',1,0);
   const compatible=['mousedown','mouseup','auxclick'].map(type=>!sheet.dispatchEvent(new MouseEvent(type,{
    bubbles:true,cancelable:true,button:1,
   })));
   const graphCompatible=!$('#notesGraph').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:1}));
   const padHost=document.createElement('div');
   window.FolioStylus.mount(padHost);
   const diagnosticCompatible=!padHost.querySelector('.stylus-test').dispatchEvent(new MouseEvent('mousedown',{
    bubbles:true,cancelable:true,button:1,
   }));
   const switchedBack=tool;
   const strokeCount=doc.items.length;
   return {downCancelled,toggled,switchedBack,compatible,graphCompatible,diagnosticCompatible,strokeCount};
  });
  assert.deepEqual(result,{
   downCancelled:true,toggled:'select',switchedBack:'pen',compatible:[true,true,true],
   graphCompatible:true,diagnosticCompatible:true,strokeCount:0,
  });

  const previous=await page.evaluate(()=>doc.view.y);
  await page.mouse.move(600,280);
  await page.mouse.down({button:'middle'});
  await page.mouse.move(620,360,{steps:5});
  await page.mouse.up({button:'middle'});
  assert.equal(await page.evaluate(()=>doc.view.y),previous+80);

  await page.evaluate(()=>{
   const data=new DataTransfer();
   data.setData('text/plain','Обычная вставка');
   sheet.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
  });
  await page.waitForFunction(()=>doc.items.at(-1)?.text==='Обычная вставка');
  assert.deepEqual(errors,[]);
  console.log('PASS stylus middle-button toggle, cancelled native middle-click events, mouse panning and normal clipboard paste');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1)});
