const assert=require('node:assert/strict');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES
 ? process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');

(async()=>{
 const browser=await chromium.launch({
  executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox'],
 });
 try{
  const page=await browser.newPage({viewport:{width:1300,height:940}});
  const errors=[];
  const nativeDialogs=[];
  page.on('dialog',dialog=>{nativeDialogs.push(dialog.type());void dialog.dismiss()});
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:8765/#board');
  const board=page.frameLocator('#boardFrame');
  let frame=await (await page.locator('#boardFrame').elementHandle()).contentFrame();
  await board.locator('#tabBlank').click();
  await board.locator('#applyLayout').click();
  await frame.evaluate(()=>{doc.view={x:180,y:100,z:.65};draw()});
  const sheet=await board.locator('#sheet').boundingBox();
  const worldPoint=([x,y])=>[sheet.x+180+x*.65,sheet.y+100+y*.65];
  const drag=async(...points)=>{
   const [first,...rest]=points;
   await page.mouse.move(...worldPoint(first));
   await page.mouse.down();
   for(const p of rest)await page.mouse.move(...worldPoint(p));
   await page.mouse.up();
  };
  await drag([-100,100],[-50,130]);
  assert.equal(await frame.evaluate(()=>doc.items.length),0);
  await drag([-80,200],[120,220],[-40,260],[100,300]);
  const strokes=await frame.evaluate(()=>doc.items.map(item=>item.points));
  assert.equal(strokes.length,2);
  assert(strokes.every(points=>points.every(([x])=>x>=-1e-8)));
  assert(strokes.every(points=>Math.abs(points[0][0])<1e-8));
  assert(Math.abs(strokes[0][0][1]-208)<2);
  await board.locator('#undo').click();
  assert.equal(await frame.evaluate(()=>doc.items.length),0);

  await board.locator('[data-tool=line]').click();
  await page.keyboard.down('Shift');
  await drag([140,150],[400,217]);
  await page.keyboard.up('Shift');
  const line=await frame.evaluate(()=>doc.items[0]);
  assert(line.linear&&Math.abs(line.points[1][0]-400)<2&&Math.abs(line.points[1][1]-217)<2);
  await drag([465,240],[455,315]);
  assert.equal(await frame.evaluate(()=>doc.items.length),1);
  const chain=await frame.evaluate(()=>doc.items[0].points);
  assert.equal(chain.length,3);
  assert.deepEqual(chain.slice(0,2),line.points);
  assert(Math.abs(chain[2][0]-455)<2&&Math.abs(chain[2][1]-315)<2);
  await page.keyboard.press('Escape');
  await board.locator('#undo').click();
  await board.locator('[data-tool=select]').click();
  await page.mouse.click(...worldPoint([240,176]));
  assert.match(await board.locator('.zoom #selectionCount').textContent(),/1/);
  const cross=await board.locator('#delete').boundingBox();
  assert(Math.abs(cross.x+cross.width/2-(sheet.x+355.5))<3,'delete sits at the centre');
  const horizontal=await board.locator('#flipX').boundingBox(),vertical=await board.locator('#flipY').boundingBox();
  assert(Math.abs(horizontal.x+horizontal.width/2-(cross.x+cross.width/2))<1);
  assert(Math.abs(vertical.y+vertical.height/2-(cross.y+cross.height/2))<1);
  await page.mouse.move(cross.x+cross.width/2,cross.y+cross.height/2);
  await page.mouse.down();
  await page.mouse.move(cross.x+cross.width/2+18,cross.y+cross.height/2+18);
  await page.mouse.up();
  assert.equal(await frame.evaluate(()=>doc.items.length),1);
  assert(await frame.evaluate(()=>doc.items[0].matrix[4])>20);
  await board.locator('#undo').click();
  await page.mouse.click(...worldPoint([240,176]));
  await board.locator('#delete').click();
  assert.equal(await frame.evaluate(()=>doc.items.length),0);
  await board.locator('#undo').click();
  await page.mouse.click(...worldPoint([240,176]));

  await board.locator('#cutSelection').click();
  await drag([240,140],[305,245]);
  const pieces=await frame.evaluate(()=>doc.items.map(item=>item.points));
  assert.equal(pieces.length,2);
  assert(Math.abs(pieces[0].at(-1)[0]-240)<2&&Math.abs(pieces[1][0][0]-305)<2);
  await board.locator('#undo').click();
  assert.equal(await frame.evaluate(()=>doc.items[0].points.length),2);

  await page.mouse.click(...worldPoint([200,165]));
  await board.locator('#lockSelection').click();
  await drag([195,164],[490,440]);
  assert.deepEqual(await frame.evaluate(()=>doc.items[0].matrix),undefined);
  await page.keyboard.press('Delete');
  assert.equal(await frame.evaluate(()=>doc.items.length),1);
  await board.locator('[data-tool=eraser]').click();
  await page.mouse.click(...worldPoint([205,167]));
  assert.equal(await frame.evaluate(()=>doc.items.length),1);
  await board.locator('[data-tool=select]').click();
  await page.mouse.click(...worldPoint([210,168]));
  await board.locator('#lockSelection').click();
  assert.equal(await frame.evaluate(()=>itemLocked(doc.items[0])),false);

  const rotation=await frame.evaluate(()=>{
   const handle=document.querySelector('[data-handle=rotate]');
   const box=selectionBox(),center=[box.x+box.w/2,box.y+box.h/2];
   return {handle:[+handle.getAttribute('cx'),+handle.getAttribute('cy')],center};
  });
  const {handle,center}=rotation;
  const radius=center[1]-handle[1],almostQuarter=87*Math.PI/180;
  await drag(handle,[center[0]+radius*Math.sin(almostQuarter),center[1]-radius*Math.cos(almostQuarter)]);
  assert.match(await board.locator('#rotationAngle').textContent(),/^90°$/);
  assert(Math.abs(await frame.evaluate(()=>doc.items[0].matrix[0]))<1e-10);
  await board.locator('#undo').click();

  await frame.evaluate(async()=>pasteItems([{type:'rect',x:0,y:0,w:1100,h:50,width:3}]));
  assert(await frame.evaluate(()=>boxes.get(doc.items.at(-1).id).w>boardBounds().w));
  const initial=await frame.evaluate(()=>{
   const item=doc.items.at(-1),box=boxes.get(item.id);
   return {box,id:item.id};
  });
  const y=initial.box.y+initial.box.h/2;
  await drag([670,y],[820,y]);
  assert(await frame.evaluate(id=>boxes.get(id).x+boxes.get(id).w>boardBounds().w,initial.id));
  assert.equal(await board.locator('#world').getAttribute('clip-path'),'url(#boardClip)');
  assert.equal(await board.locator('#selectionOverlay').getAttribute('clip-path'),null);

  const translation=()=>frame.evaluate(id=>doc.items.find(item=>item.id===id).matrix.slice(4),initial.id);
  const [x0,y0]=await translation();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowUp');
  assert.deepEqual(await translation(),[x0+1,y0-10]);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await translation(),[x0+1,y0]);

  const settings=board.locator('#toolSettings'),preview=settings.locator('svg path');
  const pen=board.locator('[data-tool=pen]'),marker=board.locator('[data-tool=marker]');
  const activeTool=await frame.evaluate(()=>tool);
  await marker.click({button:'right'});
  await settings.getByRole('heading',{name:'Текстовыделитель'}).waitFor();
  assert.equal(await frame.evaluate(()=>tool),activeTool);
  assert.equal(await preview.getAttribute('stroke-width'),'15');
  await settings.getByRole('button',{name:'#1755c5'}).click();
  await settings.locator('#width').fill('24');
  assert.equal(await preview.getAttribute('stroke-width'),'24');
  assert.equal(await preview.getAttribute('stroke'),'#1755c5');
  assert.equal(await preview.getAttribute('stroke-opacity'),'0.3');
  assert.equal(await marker.evaluate(button=>button.style.getPropertyValue('--tool-color')),'#1755c5');
  if(process.env.FOLIO_TOOL_SCREENSHOT)await page.screenshot({path:process.env.FOLIO_TOOL_SCREENSHOT});
  await page.keyboard.press('Escape');
  await settings.waitFor({state:'hidden'});
  await pen.click({button:'right'});
  assert.equal(await preview.getAttribute('stroke'),'#151515');
  assert.equal(await preview.getAttribute('stroke-width'),'3');
  await board.locator('[data-tool=eraser]').click({button:'right'});
  assert.equal(await settings.locator('#toolColorSettings').isVisible(),false);
  assert.equal(await preview.getAttribute('stroke-width'),'16');
  await page.keyboard.press('Escape');
  await frame.evaluate(()=>studyBoardFlush());
  await page.reload();
  await marker.click({button:'right'});
  frame=await (await page.locator('#boardFrame').elementHandle()).contentFrame();
  assert.equal(await preview.getAttribute('stroke-width'),'24');
  assert.equal(await preview.getAttribute('stroke'),'#1755c5');
  await marker.click();
  await frame.evaluate(()=>{doc.view={x:180,y:100,z:.65};draw()});
  await drag([90,600],[210,640]);
  assert.deepEqual(await frame.evaluate(()=>[doc.items.at(-1).color,doc.items.at(-1).width]),['#1755c5',24]);

  const tab=board.locator('.tab-title').first(),message=board.locator('.folio-message');
  await tab.dblclick();
  await message.getByRole('textbox').fill('Проверка Folio');
  await message.getByRole('button',{name:'Применить'}).click();
  await tab.getByText('Проверка Folio').waitFor();
  await board.locator('.tab-close').first().click();
  await message.getByRole('heading',{name:'Удаление доски'}).waitFor();
  await message.getByRole('button',{name:'Отмена'}).click();
  await message.waitFor({state:'hidden'});
  assert.equal(await tab.isVisible(),true);
  await board.locator('.tab-close').first().click();
  await message.getByRole('button',{name:'Удалить'}).click();
  await tab.waitFor({state:'hidden'});
  assert.deepEqual(nativeDialogs,[]);
  assert.deepEqual(errors,[]);
  console.log('PASS finite drawing and paste clipping, free Shift line, selection actions, locks, cut undo and absolute rotation snap');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)});
