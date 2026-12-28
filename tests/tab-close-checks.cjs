const assert=require('node:assert/strict');
exports.check=async(page)=>{
 await page.waitForFunction(()=>window.tinymce?.activeEditor?.initialized);
 const idle=()=>page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')==='false');
 const active=()=>page.locator('#tabs .active [data-tab-id]').getAttribute('data-tab-id');
 const create=async()=>{await page.locator('#new').click();await idle();return active();};
 const edit=()=>page.evaluate(async()=>{const {editor}=await import('./app.js');editor.replaceHtml('<p>Сохранить перед закрытием</p>');});
 const menu=async(id,action)=>{await page.locator(`[data-tab-id="${id}"]`).click({button:'right'});await page.locator(`[data-menu-action="${action}"]`).click();await idle();};
 const a=await create(),b=await create(),c=await create();
 await page.locator(`[data-tab-id="${b}"]`).click({button:'middle'});await idle();assert.equal(await active(),c);assert.equal(await page.locator(`[data-tab-id="${b}"]`).count(),0);
 await edit();await menu(a,'close-other-tabs');assert.equal(await active(),a);assert.equal(await page.locator('#tabs [data-tab-id]').count(),1);
 const saved=await page.evaluate(id=>window.__TAURI__.core.invoke('load_note',{id:Number(id)}),c);assert.match(saved.html,/Сохранить перед закрытием/);
 await page.locator(`[data-tab-id="${a}"]`).click({button:'right'});assert.equal(await page.locator('[data-menu-action="close-other-tabs"]').isDisabled(),true);await page.keyboard.press('Escape');
 if(await page.evaluate(()=>typeof window.testFail==='boolean')){
  await page.evaluate(()=>window.testFail=true);await edit();await page.locator(`[data-tab-id="${a}"]`).click({button:'middle'});await idle();assert.equal(await active(),a);
  await page.evaluate(()=>window.testFail=false);
 }
 await menu(a,'close-tab');assert.equal(await page.locator('#tabs [data-tab-id]').count(),0);
 await page.locator(`#notes [data-note-id="${c}"]`).click();await idle();assert.equal(await active(),c);
 await page.locator(`[data-tab-id="${c}"]`).click({button:'middle'});await idle();assert.equal(await page.locator('#tabs [data-tab-id]').count(),0);
 await page.locator(`#notes [data-note-id="${c}"]`).click({button:'right'});assert.equal(await page.locator('[data-menu-action="close-tab"]').count(),0);await page.keyboard.press('Escape');
 return {middleClick:true,contextClose:true,closeOthers:true,saveBeforeClose:true,lastTab:true,noteListUnchanged:true};
};
