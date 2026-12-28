const assert=require('node:assert/strict');
exports.check=async(page,label)=>{
 await page.waitForFunction(()=>window.tinymce?.activeEditor?.initialized);
 const idle=()=>page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')==='false');
 const api=async(fn,arg)=>page.evaluate(`(async()=>{const {editor}=await import('./app.js');const arg=${JSON.stringify(arg??null)};${fn}})()`);
 const html=()=>api('return editor.serialize()');
 const replace=text=>api('editor.replaceHtml(arg)',`<p>${text}</p>`);
 const save=async()=>{await page.locator('#save').evaluate(b=>b.click());await page.waitForFunction(()=>document.querySelector('#status').textContent==='Сохранено на компьютере');};
 const open=async id=>{await page.locator(`#tabs [data-tab-id="${id}"]`).click();await idle();};
 const create=async()=>{await page.locator('#new').click();await idle();return Number(await page.locator('#tabs .active [data-tab-id]').getAttribute('data-tab-id'));};
 const a=await create();await replace('А первая');await replace('А вторая');await save();
 const b=await create();await replace('Б первая');await replace('Б вторая');await save();
 await open(a);assert.match(await html(),/А вторая/);
 await api('editor.tiny.undoManager.undo()');assert.match(await html(),/А первая/);
 await open(b);await api('editor.tiny.undoManager.undo()');assert.match(await html(),/Б первая/);
 await open(a);assert.match(await html(),/А первая/);assert.equal(await api('return editor.tiny.undoManager.hasRedo()'),true);
 await api('editor.tiny.undoManager.redo()');assert.match(await html(),/А вторая/);
 await open(a);assert.equal(await api('return editor.tiny.undoManager.hasUndo()'),true);
 // Actual typing must be committed as an undo group before leaving the note.
 await api('editor.tiny.focus();editor.tiny.selection.select(editor.body,true);editor.tiny.selection.collapse(false)');
 await page.keyboard.type(' typed');await open(b);await open(a);assert.match(await html(),/typed/);
 await api('editor.tiny.undoManager.undo()');assert.doesNotMatch(await html(),/typed/);await save();
 const count=async()=>{await page.locator('#history').click();await idle();const n=await page.locator('#versions button').count();await page.locator('#history-close').click();return n;};
 const revisions=await count();assert.ok(revisions>1);await open(b);await open(a);assert.equal(await count(),revisions);
 const before=await html();
 const order=()=>page.locator('#tabs [data-tab-id]').evaluateAll(bs=>bs.map(b=>Number(b.dataset.tabId)));
 const original=await order(),from=await page.locator(`[data-tab-id="${a}"]`).boundingBox(),to=await page.locator(`[data-tab-id="${b}"]`).boundingBox();
 await page.mouse.move(from.x+from.width/2,from.y+from.height/2);await page.mouse.down();await page.mouse.move(to.x+to.width-2,to.y+to.height/2,{steps:10});await page.waitForTimeout(100);await page.mouse.up();
 const reordered=await order();assert.notDeepEqual(reordered,original);assert.ok(reordered.indexOf(a)>reordered.indexOf(b));assert.equal(await html(),before);
 await page.locator(`[data-tab-id="${a}"]`).hover();
 const marker=await page.locator('#tabs .active').evaluate(el=>{const s=getComputedStyle(el,'::before');return {height:s.height,z:s.zIndex,background:s.backgroundColor};});assert.equal(marker.height,'2px');assert.equal(marker.z,'1');
 await page.evaluate(()=>{const choice=document.querySelector('#theme-choice');choice.value='dark';choice.dispatchEvent(new Event('change'));});
 await page.locator(`#tabs .active [data-close-tab]`).hover();
 assert.equal(await page.locator('#tabs .active').evaluate(el=>getComputedStyle(el,'::before').height),'2px');
 await page.screenshot({path:`artifacts/${label}.png`});
 const moved=await order();
 await page.locator(`[data-tab-id="${a}"]`).focus();await page.keyboard.press('Alt+Shift+ArrowLeft');assert.notDeepEqual(await order(),moved);
 const cancelOrder=await order(),ca=await page.locator(`[data-tab-id="${a}"]`).boundingBox(),cb=await page.locator(`[data-tab-id="${b}"]`).boundingBox();
 await page.mouse.move(ca.x+ca.width/2,ca.y+ca.height/2);await page.mouse.down();await page.mouse.move(cb.x+cb.width-2,cb.y+cb.height/2,{steps:10});await page.keyboard.press('Escape');await page.mouse.up();assert.deepEqual(await order(),cancelOrder);

 // A failed save prevents leaving the note (browser mock only).
 if(await page.evaluate(()=>typeof window.testFail==='boolean')){
  await page.evaluate(()=>window.testFail=true);await replace('Несохранённое');await open(b);assert.match(await html(),/Несохранённое/);
  await page.evaluate(()=>window.testFail=false);await save();
 }
 // Closing a tab frees its session; the durable revision history remains available.
 await page.locator(`[data-close-tab="${a}"]`).click();await idle();assert.match(await html(),/Б первая/);
 await api('editor.tiny.undoManager.redo()');assert.match(await html(),/Б вторая/);await save();
 // History restore replaces content and must discard incompatible cached Undo.
 await page.locator('#history').click();await idle();await page.locator('#versions button').last().click();
 await page.waitForFunction(()=>!document.querySelector('#version-restore').disabled);
 await page.locator('#version-restore').click();await idle();assert.equal(await api('return editor.tiny.undoManager.hasUndo()'),false);
 // External images remain placeholders across cached undo/redo snapshots.
 await api('editor.replaceHtml(arg)','<p>Картинка<img src="https://example.invalid/test.png"></p>');
 await replace('После картинки');await api('editor.tiny.undoManager.undo()');await save();
 const imageNote=await create();await open(b);assert.match(await html(),/https:\/\/example.invalid\/test.png/);
 assert.equal(await api('return editor.body.querySelectorAll("[data-nt-image]").length'),1);
 assert.equal(await api('return editor.tiny.undoManager.data.some(l=>/data-nt-image|data-nt-ui/.test(l.content))'),false);
 await api('editor.tiny.undoManager.redo()');assert.match(await html(),/После картинки/);await save();
 return {independentUndoRedo:true,typing:true,durableHistory:true,dragOrder:true,hoverMarker:marker,closeTab:true,restoreInvalidatesUndo:true,externalImages:true,keyboardAndCancel:true};
};
