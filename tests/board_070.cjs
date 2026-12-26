const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
const assert=require('node:assert/strict');

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1250,height:900}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(7500);
  await page.goto('http://127.0.0.1:8765/');
  await page.locator('#goBoard').click();
  const board=page.frameLocator('#boardFrame');
  let frame=await (await page.locator('#boardFrame').elementHandle()).contentFrame();

  await board.locator('#tabBlank').click();
  await board.locator('#layoutType').selectOption('infinite');
  await board.locator('#applyLayout').click();
  await frame.evaluate(()=>{doc.view={x:0,y:0,z:1};draw();});
  const sheet=board.locator('#sheet');
  const offset=await sheet.boundingBox();
  const drag=async(a,b)=>{
   await page.mouse.move(offset.x+a[0],offset.y+a[1]);
   await page.mouse.down();
   await page.mouse.move(offset.x+b[0],offset.y+b[1],{steps:8});
   await page.mouse.up();
  };
  await board.locator('[data-tool=text]').click();
  await sheet.click({position:{x:180,y:200}});
  await board.locator('#boardText').fill('Проект');
  await board.locator('[data-format=heading]').click();
  assert.equal(await board.locator('#boardText').inputValue(),'# Проект');
  await board.locator('#boardText').fill('# Проект\n- [x] **Готово**\n> Цитата');
  await board.locator('#boardText').press('End');
  await board.locator('#boardText').press('Enter');
  await board.locator('[data-format=formula]').click();
  await board.locator('#mathInput').evaluate(field=>field.value='\\frac{1}{2}');
  await board.locator('#insertFormula').click();
  await board.locator('#boardTextPreview image').waitFor();
  await board.locator('#boardTextApply').click();
  await board.locator('#world image[aria-label]').waitFor();
  await sheet.click({position:{x:570,y:320}});
  await board.locator('#boardText').fill('Вторая карточка');
  await board.locator('#boardTextApply').click();
  await frame.waitForFunction(()=>doc.items.length===2);

  await board.locator('[data-tool=arrow]').click();
  const anchors=await frame.evaluate(()=>[attachmentPoint(doc.items[0],'bottom'),attachmentPoint(doc.items[1],'top')]);
  const move=point=>page.mouse.move(offset.x+point[0],offset.y+point[1]);
  await move(anchors[0]);
  assert.equal(await board.locator('[data-anchor-side]').count(),4);
  await page.mouse.down();
  await move(anchors[1]);
  assert.equal(await board.locator('[data-anchor-side]').count(),8);
  await page.mouse.up();
  await board.locator('#frameOffer [data-frame=round]').click();
  const edge=await frame.evaluate(()=>doc.items.at(-1).connection);
  assert(edge.from&&edge.to&&edge.route==='auto');
  assert.deepEqual([edge.fromSide,edge.toSide],['bottom','top']);
  assert.equal(await board.locator(`[data-id="${edge.to}"] rect`).getAttribute('stroke'),'#000000');
  await page.keyboard.press('Control+z');
  assert.equal(await frame.evaluate(id=>doc.items.find(item=>item.id===id).frame,edge.to),undefined);
  await board.locator('#redo').click();
  assert.equal(await frame.evaluate(id=>doc.items.find(item=>item.id===id).frame,edge.to),'round');
  const renderedPath=()=>frame.evaluate(()=>rendered.get(doc.items.at(-1).id).firstElementChild.getAttribute('d'));
  const before=await renderedPath();
  await board.locator('[data-tool=select]').click();
  await drag([620,315],[690,365]);
  assert.notEqual(await renderedPath(),before,'connector follows the object');
  await board.locator('#undo').click();
  assert.equal(await renderedPath(),before,'undo restores attachment geometry');
  await board.locator('#redo').click();
  const moveTarget=await frame.evaluate(id=>{
   const b=boxes.get(id);
   return [b.x+b.w/2,b.y+b.h/2];
  },edge.to);
  await sheet.dblclick({position:{x:moveTarget[0],y:moveTarget[1]}});
  await board.locator('#boardText').fill('Вторая карточка стала длиннее');
  await board.locator('#boardTextApply').click();

  const pathCenter=await frame.evaluate(()=>{
   const line=rendered.get(doc.items.at(-1).id).firstElementChild;
   const p=line.getPointAtLength(line.getTotalLength()/2);
   return [p.x,p.y];
  });
  await sheet.click({position:{x:pathCenter[0],y:pathCenter[1]}});
  await board.locator('#editConnection').click();
  await board.locator('[name=route]').selectOption('curve');
  await board.locator('[name=head]').selectOption('both');
  await board.locator('[name=label]').fill('Зависит от');
  await board.locator('[name=dashed]').check();
  await board.locator('#connectionDialog .primary').click();
  assert.equal(await frame.evaluate(()=>doc.items.at(-1).connection.label),'Зависит от');
  const bend=await frame.evaluate(()=>{
   const handle=document.querySelector('[data-bend-handle]');
   return [Number(handle.getAttribute('cx')),Number(handle.getAttribute('cy'))];
  });
  const unbent=await renderedPath();
  await drag(bend,[bend[0],bend[1]+35]);
  assert.notEqual(await renderedPath(),unbent);
  const bendValue=await frame.evaluate(()=>doc.items.at(-1).connection.bend);
  assert.notEqual(bendValue,0);
  assert.equal(await frame.evaluate(()=>rendered.get(doc.items.at(-1).id).querySelectorAll('polygon').length),2);
  assert.match(await renderedPath(),/ Q /);
  const roundtrip=await frame.evaluate(async()=>{
   const exported=await exportBoardPDF(doc);
   const preview=await api('board-pdf-info',{name:'Схема.pdf',data:exported.download.data});
   const restored=await api('board-pdf',{upload:preview.upload,pages:''});
   return restored.editable.items.map(item=>[item.type,item.frame||null,item.connection?.bend||null]);
  });
  assert.deepEqual(roundtrip,[['text',null,null],['text','round',null],['arrow',null,bendValue]]);
  await frame.evaluate(async()=>{
   selected=new Set(doc.items.map(item=>item.id));
   await pasteItems(copied());
  });
  const copiedLinks=await frame.evaluate(()=>[doc.items.length,doc.items.slice(3,5).map(item=>item.id),doc.items.at(-1).connection]);
  assert.equal(copiedLinks[0],6);
  assert.deepEqual([copiedLinks[2].from,copiedLinks[2].to],copiedLinks[1]);
  await board.locator('#undo').click();

  await board.locator('[data-tool=rect]').click();
  await drag([815,200],[895,260]);
  await board.locator('[data-tool=arrow]').click();
  const shapeAnchors=await frame.evaluate(()=>[attachmentPoint(doc.items.at(-1),'left'),attachmentPoint(doc.items[1],'right')]);
  await drag(...shapeAnchors);
  await board.locator('#frameOffer [data-frame=""]').click();
  const shapeConnection=await frame.evaluate(()=>({
   left:doc.items.at(-1).connection.fromSide,
   right:doc.items.at(-1).connection.toSide,
   kind:doc.items.find(item=>item.id===doc.items.at(-1).connection.from).type,
   frame:doc.items[1].frame,
  }));
  assert.deepEqual(shapeConnection,{left:'left',right:'right',kind:'rect',frame:undefined});
  await board.locator('#undo').click();
  await board.locator('#undo').click();
  await board.locator('#undo').click();

  await board.locator('#new').click();
  await board.locator('#tabNotes').click();
  const graph=board.locator('#notesGraph');
  const graphBox=await graph.boundingBox();
  assert(graphBox.width>1200,'graph fills the board work area');
  await graph.click({position:{x:420,y:310}});
  await board.locator('#noteTitle').fill('План');
  await board.locator('#boardText').fill('Что сделать');
  await board.locator('#boardTextApply').click();
  await board.locator('.tab-title',{hasText:'План'}).waitFor();
  const graphLocation=async title=>{
   const dot=await board.locator(`[data-note][aria-label="${title}"] .note-network-node`).boundingBox();
   return [dot.x+dot.width/2,dot.y+dot.height/2];
  };
  const shiftDrag=async(a,points,keepShift=true)=>{
   await page.mouse.move(...a);
   await page.keyboard.down('Shift');
   await page.mouse.down();
   for(const p of points)await page.mouse.move(...p,{steps:4});
   if(!keepShift)await page.keyboard.up('Shift');
   await page.mouse.up();
   if(keepShift)await page.keyboard.up('Shift');
  };
  const plan=await graphLocation('План');
  const drop=[graphBox.x+750,graphBox.y+400];
  await shiftDrag(plan,[[plan[0]+35,plan[1]+60],[drop[0]-30,drop[1]-45],drop],false);
  assert.equal(await board.locator('#boardTextDialog').isVisible(),false);
  await shiftDrag(plan,[[plan[0]+35,plan[1]+60],[drop[0]-30,drop[1]-45],drop]);
  await board.locator('#noteTitle').fill('Материалы');
  await board.locator('#boardText').fill('Список источников');
  await board.locator('#boardTextApply').click();
  assert.equal(await graph.locator('.note-network-edge').count(),1);
  const materials=await graphLocation('Материалы');
  assert(Math.hypot(materials[0]-drop[0],materials[1]-drop[1])<2);
  assert.equal(await frame.evaluate(()=>doc.notes[0].text),'Что сделать\n[[Материалы]]');
  await graph.click({position:{x:650,y:170}});
  await board.locator('#noteTitle').fill('Идеи');
  await board.locator('#boardTextApply').click();
  const ideas=await graphLocation('Идеи');
  await shiftDrag(materials,[[ideas[0]+20,ideas[1]+20],ideas]);
  await shiftDrag(materials,[ideas]);
  assert.equal(await graph.locator('.note-network-edge').count(),2);
  assert.equal(await frame.evaluate(()=>doc.notes.find(note=>note.title==='Материалы').text),'Список источников\n[[Идеи]]');
  await board.locator('[data-note][aria-label="Материалы"] .note-network-node').click();
  await board.locator('#noteFocusGraph').click();
  assert.equal(await graph.getAttribute('aria-label'),'Граф заметки «Материалы»');
  await board.locator('#graphBack').click();
  assert.equal(await graph.getAttribute('aria-label'),'Граф заметки «План»');
  await board.locator('[data-note][aria-label="Материалы"] .note-network-node').click();
  await board.locator('#noteDetails').waitFor();
  assert.equal(await board.locator('#boardTextDialog').isVisible(),false);
  assert.match(await board.locator('#noteDetailsBody').textContent(),/Список источников/);
  await board.locator('#noteEdit').click();
  await board.locator('#noteTitle').fill('Источники');
  await board.locator('#boardTextApply').click();
  assert.equal(await frame.evaluate(()=>doc.notes.find(note=>note.title==='План').text),'Что сделать\n[[Источники]]');
  assert(await frame.evaluate(async()=>!!(await exportBoardPDF(doc)).download.data));
  await frame.evaluate(()=>studyBoardFlush());
  await page.reload();
  await page.locator('#goBoard').click();
  await graph.locator('[aria-label="Источники"]').waitFor();
  assert.equal(await graph.locator('.note-network-edge').count(),2);
  frame=await (await page.locator('#boardFrame').elementHandle()).contentFrame();
  await frame.evaluate(()=>{
   const plan=doc.notes.find(note=>note.title==='План');
   const ideas=doc.notes.find(note=>note.title==='Идеи');
   linkNotes(ideas,plan);
  });
  assert.equal(await graph.locator('.note-network-edge').count(),3);
  await board.locator('[data-note][aria-label="План"] .note-network-node').click();
  await board.locator('#noteDetails').waitFor();
  await board.locator('#noteDelete').click();
  await board.locator('.folio-message').getByRole('button',{name:'Удалить'}).click();
  await board.locator('#noteDetails').waitFor({state:'hidden'});
  assert.equal(await graph.locator('.note-network-edge').count(),1);
  assert(!await frame.evaluate(()=>doc.notes.some(note=>note.text.includes('[[План]]'))));
  assert.equal(await graph.getAttribute('aria-label'),'Граф заметки «Источники»');
  await board.locator('.tab-title').first().click();
  frame=await (await page.locator('#boardFrame').elementHandle()).contentFrame();
  assert.equal(await frame.evaluate(()=>doc.items.at(-1).connection.head),'both');
  assert.deepEqual(errors,[]);
  console.log('PASS rich text and inline formula, attached framed arrows, movement and undo, PDF export, notes links and graph, reload');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1)});
