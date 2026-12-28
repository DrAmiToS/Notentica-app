// Real TinyMCE UI, synthetic IPC and local images; no private notes or network.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.NOTENTICA_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 const {page,errors,requests}=await require('./helpers/editor-page.cjs').open(browser);
 const button=name=>page.getByRole('button',{name,exact:true}),menu=name=>page.getByRole('menuitem',{name,exact:true});
 const select=()=>page.evaluate(()=>{edit.tiny.selection.select(edit.body.querySelector('p'),true);edit.captureRange();});
 try{
  const layout=await page.locator('.tox-toolbar__primary').evaluate(n=>({height:n.clientHeight,tops:[...n.querySelectorAll('button')].map(b=>Math.round(b.getBoundingClientRect().top+b.getBoundingClientRect().height/2))}));
  assert.equal(new Set(layout.tops).size,1);assert(layout.height<50);assert(await button('Сохранить · Ctrl+S').isVisible());
  await select();await button('Оформление текста').click();await menu('Шрифты').hover();await page.getByRole('menuitemcheckbox',{name:'Georgia',exact:true}).click();
  assert((await page.evaluate(()=>edit.serialize())).includes('Georgia'));
  for(const name of ['Цвет текста','Цвет фона']){
   await select();await button('Оформление текста').click();await page.getByRole('menuitem',{name:new RegExp('^'+name+' ')}).hover();
   await page.locator('[data-mce-color="'+(name==='Цвет фона'?'#F1C40F':'#E03E2D')+'"]').click();
  }
  assert(await page.evaluate(()=>!!edit.body.querySelector('[style*="color"]')));
  assert(await page.evaluate(()=>!!edit.body.querySelector('[style*="background-color"]')));
  await select();await button('Абзац').click();await menu('Выровнять').hover();await page.getByRole('menuitemcheckbox',{name:'По центру',exact:true}).click();
  assert.equal(await page.evaluate(()=>edit.body.querySelector('p').style.textAlign),'center');
  await button('Абзац').click();await menu('Увеличить отступ').click();
  assert.equal(await page.evaluate(()=>edit.body.querySelector('p').style.paddingLeft),'40px');
  await button('Абзац').click();await menu('Уменьшить отступ').click();
  assert.equal(await page.evaluate(()=>edit.body.querySelector('p').style.paddingLeft),'');
  await button('Абзац').click();await page.getByRole('menuitemcheckbox',{name:'Цитата',exact:true}).click();
  assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('blockquote').length),1);
  await button('Абзац').click();await page.getByRole('menuitemcheckbox',{name:'Цитата',exact:true}).click();
  assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('blockquote').length),0);
  await button('Списки').click();await menu('Маркированный список').hover();await page.locator('.tox-menu [role=menuitemradio]').first().click();
  assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('ul').length),1);
  await button('Списки').click();await menu('Нумерованный список').hover();await page.locator('.tox-menu [role=menuitemradio]').nth(1).click();
  assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('ol').length),1);
  // Use native table dialog via the insertion submenu, retaining table editing.
  await button('Вставка').click();await menu('Таблица').hover();await page.keyboard.press('Escape');await page.keyboard.press('Escape');
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=8;c.height=6;c.getContext('2d').fillRect(0,0,8,6);return c.toDataURL();});
  await page.evaluate(()=>{edit.tiny.selection.select(edit.body.lastElementChild,true);edit.tiny.selection.collapse(false);edit.captureRange();});
  await button('Вставка').click();await menu('Изображение…').click();
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),button('Просмотр файлов').click()]);
  await chooser.setFiles({name:'picture.png',mimeType:'image/png',buffer:Buffer.from(png.split(',')[1],'base64')});
  await page.waitForFunction(()=>[...document.querySelectorAll('.tox-dialog input')].some(n=>n.value.startsWith('data:image/png;base64,')));
  await page.locator('.tox-dialog').getByRole('button',{name:'Сохранить',exact:true}).click();
  await page.waitForFunction(()=>edit.body.querySelectorAll('img').length===1);
  const withFile=await page.evaluate(()=>edit.serialize());assert(!/blob:|file:/.test(withFile));
  await page.evaluate(()=>edit.tiny.undoManager.undo());assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('img').length),0);
  await page.evaluate(()=>edit.tiny.undoManager.redo());assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('img').length),1);
  // Paste a screenshot with both a file and a plain-text fallback.
  await page.evaluate(src=>{
   const bytes=Uint8Array.from(atob(src.split(',')[1]),c=>c.charCodeAt(0)),dt=new DataTransfer();dt.items.add(new File([bytes],'screenshot.png',{type:'image/png'}));dt.setData('text/plain','SCREENSHOT-FALLBACK');
   edit.body.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));
  },png);
  await page.waitForFunction(()=>edit.body.querySelectorAll('img').length===2);
  assert(!(await page.evaluate(()=>edit.serialize())).includes('SCREENSHOT-FALLBACK'));
  await page.evaluate(()=>edit.tiny.undoManager.undo());assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('img').length),1);
  await page.evaluate(()=>edit.tiny.undoManager.redo());assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('img').length),2);
  await button('Сохранить · Ctrl+S').click();
  await page.waitForFunction(()=>window.testNotes()[0].html.includes('data:image/png'));
  await page.locator('#notes [data-note-id="2"]').click();await page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')==='false');await page.locator('#notes [data-note-id="1"]').click();await page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')==='false');
  assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('img').length),2);
  assert.equal(await page.evaluate(()=>(edit.serialize().match(/src="data:image\/png/g)||[]).length),2);
  assert(await page.evaluate(()=>edit.tiny.undoManager.hasUndo()));
  await page.evaluate(()=>edit.tiny.undoManager.undo());assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('img').length),1);
  await page.evaluate(()=>edit.tiny.undoManager.redo());assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('img').length),2);
  assert((await page.evaluate(async()=>{const {exportHtml}=await import('/export-html.js');return exportHtml(edit.serialize());})).includes('data:image/png'));
  // Validation is atomic, and late file reads cannot insert into another note.
  const validated=await page.evaluate(async src=>{
   const {readLocalImages,MAX_IMAGE_BYTES}=await import('/local-images.js');
   const invalid=[new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'],'fake.png',{type:'image/png'}),new File([new Uint8Array(MAX_IMAGE_BYTES+1)],'large.png',{type:'image/png'}),new File([new Uint8Array([137,80,78,71,13,10,26,10,0])],'broken.png',{type:'image/png'})];
   const messages=[];for(const file of invalid){try{await readLocalImages([file]);messages.push('ACCEPTED');}catch(e){messages.push(e.message);}}
   const bytes=Uint8Array.from(atob(src.split(',')[1]),c=>c.charCodeAt(0));
   const Original=window.FileReader;window.FileReader=class extends Original{readAsDataURL(blob){setTimeout(()=>super.readAsDataURL(blob),150);}};
   const before=edit.serialize(),pending=edit.insertLocalImages([new File([bytes],'late.png',{type:'image/png'})]);
   edit.setHtml('<p>Другая заметка</p>');await pending;window.FileReader=Original;
   const isolated=edit.serialize()==='<p>Другая заметка</p>';edit.setHtml(before);return {messages,isolated};
  },png);
  assert(validated.isolated);assert(validated.messages.every(m=>m!=='ACCEPTED'));
  for(const theme of ['light','dark']){
   await page.locator('#settings').click();await page.locator('#theme-choice').selectOption(theme);await page.locator('#settings-close').click();
   await button('Оформление текста').click();await page.getByRole('menuitem',{name:/^Цвет текста /}).hover();await page.screenshot({path:`artifacts/editor-tools-${theme}.png`});await page.keyboard.press('Escape');await page.keyboard.press('Escape');
  }
  await page.setViewportSize({width:850,height:650});await page.waitForTimeout(100);
  assert(await page.getByRole('button',{name:'Больше...',exact:true}).count()||await page.locator('[data-mce-name="overflow-button"]').count());
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  const report={passed:true,oneRowAt1280:true,fontAndColors:true,alignmentIndentQuote:true,groupedListStyles:true,fileAndClipboardImages:true,imageUndoRedoAndPersistence:true,invalidFilesRejected:true,lateReadIsolated:true,noRemoteRequests:true};
  fs.writeFileSync('artifacts/editor-tools-browser.json',JSON.stringify(report,null,2));console.log(report);
 }catch(e){await page.screenshot({path:'artifacts/editor-tools-failure.png'});console.error(await page.locator('.tox-dialog,.tox-menu').allTextContents());throw e;}
 finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
