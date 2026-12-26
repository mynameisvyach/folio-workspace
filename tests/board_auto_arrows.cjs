const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
const assert=require('node:assert/strict');

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1260,height:900}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(7500);
  await page.goto('http://127.0.0.1:8765/board/');
  await page.locator('#tabBlank').click();
  await page.locator('#layoutType').selectOption('infinite');
  await page.locator('#applyLayout').click();
  await page.evaluate(()=>{
   doc.view={x:0,y:0,z:1};
   localStorage.setItem('folio-arrow-options',JSON.stringify({route:'curve',head:'both'}));
   doc.items.push({id:'source',type:'rect',x:150,y:150,w:100,h:70},
    {id:'target',type:'rect',x:525,y:390,w:100,h:70});
   draw();
  });
  const offset=await page.locator('#sheet').boundingBox();
  const move=([x,y])=>page.mouse.move(offset.x+x,offset.y+y);
  async function drag(a,b){await move(a);await page.mouse.down();await move(b);await page.mouse.up()}
  const toggleTool=name=>page.locator(`[data-tool="${name}"]`).click();
  const route=()=>page.evaluate(()=>{
   const item=doc.items.at(-1);
   return connectionPath(item,new Map(doc.items.map(o=>[o.id,o])));
  });
  await toggleTool('arrow');
  await drag([850,130],[1000,200]);
  assert.deepEqual(await page.evaluate(()=>[doc.items.at(-1).connection.route,doc.items.at(-1).connection.head]),['auto','end']);
  assert.doesNotMatch((await route()).d,/ Q /);
  assert(await page.evaluate(()=>{
   const path={points:[[0,0],[8,0]],samples:[[0,0],[8,0]]};
   return connectionHeads(path,{width:20,connection:{head:'both'}})
    .every(points=>points.slice(1).every(p=>Math.hypot(p[0]-points[0][0],p[1]-points[0][1])<=2.41));
  }));

  const anchors=await page.evaluate(()=>[attachmentPoint(doc.items[0],'right'),attachmentPoint(doc.items[1],'top')]);
  await move(anchors[0]);await page.mouse.down();await move(anchors[1]);
  const beforeRelease=await route();
  assert.match(beforeRelease.d,/ Q /);
  assert.deepEqual(beforeRelease.points.map(p=>p.map(Math.round)),[[252,185],[575,185],[575,389]]);
  await page.mouse.up();
  assert.equal((await route()).d,beforeRelease.d);
  const straight=await page.evaluate(()=>{
   const target={...doc.items[1],x:525,y:150};
   const item=doc.items.at(-1);
   return connectionPath({...item,connection:{...item.connection,toSide:'left'}},new Map([['source',doc.items[0]],['target',target]])).d;
  });
  assert.doesNotMatch(straight,/ Q /);

  await toggleTool('select');
  await move(beforeRelease.label);await page.mouse.down();await page.mouse.up();
  await page.locator('[data-bend-handle]').waitFor();
  const handle=await page.locator('[data-bend-handle]').evaluate(node=>[+node.getAttribute('cx'),+node.getAttribute('cy')]);
  const nextPoint=[handle[0]+24,handle[1]+75];
  await drag(handle,nextPoint);
  const manual=await page.evaluate(()=>doc.items.at(-1).connection);
  assert.equal(manual.route,'manual');
  const after=(await route()).label;
  assert(Math.abs(after[0]-beforeRelease.label[0]-24)<2&&Math.abs(after[1]-beforeRelease.label[1]-75)<2);
  await page.evaluate(()=>{doc.items[1].matrix=G.translate(74,28);draw()});
  assert.deepEqual(await page.evaluate(()=>doc.items.at(-1).connection.via),manual.via);
  assert.notDeepEqual((await route()).label,after);

  await page.locator('[data-arrow-head=start]').click();
  assert.equal(await page.evaluate(()=>doc.items.at(-1).connection.head),'both');
  const end=page.locator('[data-arrow-head=end]');
  await end.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>doc.items.at(-1).connection.head),'start');
  await page.locator('[data-arrow-head=start]').click();
  assert.equal(await page.evaluate(()=>doc.items.at(-1).connection.head),'none');
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(()=>doc.items.at(-1).connection.head),'start');

  const saved=await page.evaluate(async()=>{
   const exported=await exportBoardPDF(doc);
   const preview=await api('board-pdf-info',{name:'Стрелки.pdf',data:exported.download.data});
   const imported=await api('board-pdf',{upload:preview.upload,pages:''});
   return imported.editable.items.at(-1).connection;
  });
  assert.equal(saved.head,'start');
  assert.equal(saved.route,'manual');
  assert.deepEqual(saved.via,manual.via);
  assert.deepEqual(errors,[]);
  console.log('PASS automatic arrow routing and live preview, hand-dragged bends, arrowheads, undo and PDF round trip');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1)});
