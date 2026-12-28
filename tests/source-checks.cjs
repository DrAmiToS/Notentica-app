const assert=require('node:assert/strict');
exports.check=async(page,prefix,{failure=false}={})=>{
 const errors=[],network=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url())&&!/^https?:\/\/(notentica\.test|tauri\.localhost|ipc\.localhost)/.test(r.url()))network.push(r.url());});
 const idle=()=>page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')==='false');await idle();
 await page.evaluate(async()=>{window.edit=(await import('/app.js')).editor;});
 const openEdit=async()=>{await page.getByRole('button',{name:'Инструменты',exact:true}).click();await page.getByRole('menuitem',{name:'HTML-код заметки',exact:true}).click();await page.locator('#html-dialog').waitFor({state:'visible'});await idle();};
 const before=await page.evaluate(()=>edit.serialize());await openEdit();assert.equal(await page.locator('#html-source').inputValue(),before);
 await page.locator('#html-source').fill('<h2>SOURCE-CANCEL</h2>');await page.locator('#source-cancel').click();assert.equal(await page.evaluate(()=>edit.serialize()),before);
 await openEdit();await page.locator('#html-source').fill('<p>Before <strong>SELECT</strong> after</p>');await page.locator('#html-insert').click();await page.locator('#html-dialog').waitFor({state:'hidden'});
 assert((await page.evaluate(()=>edit.serialize())).includes('SELECT'));await page.evaluate(()=>edit.tiny.undoManager.undo());assert.equal(await page.evaluate(()=>edit.serialize()),before);await page.evaluate(()=>edit.tiny.undoManager.redo());
 await page.evaluate(()=>{edit.tiny.selection.select(edit.body.querySelector('strong'));edit.captureRange();});
 await page.getByRole('button',{name:'Вставка',exact:true}).click();await page.getByRole('menuitem',{name:'Вставить HTML / Markdown',exact:true}).click();await idle();
 const md='## Вставленный Markdown\n\n| Поле | Значение |\n| --- | --- |\n| A | B |\n\n```sh\nprintf "a  b"\n```\n\n![Картинка](https://example.invalid/pixel.png)\n\n<script>window.SOURCE_BAD=true</script>';
 await page.locator('#html-source').fill(md);await page.locator('#source-format').selectOption('markdown');assert.equal(await page.locator('#html-source').inputValue(),md);
 await page.waitForFunction(()=>document.querySelector('#source-preview').contentDocument?.querySelector('table'));
 assert.equal(await page.locator('#source-preview').evaluate(f=>f.contentDocument.querySelectorAll('script,img[src^="http"],a[href]').length),0);
 assert(await page.locator('#source-preview').evaluate(f=>!!f.contentDocument.querySelector('.external-preview')));
 await page.locator('#source-format').selectOption('html');assert.equal(await page.locator('#html-source').inputValue(),md);await page.locator('#source-format').selectOption('markdown');
 assert(!(await page.evaluate(()=>edit.serialize())).includes('Вставленный Markdown'));
 await page.screenshot({path:`artifacts/${prefix}-preview.png`});await page.locator('#html-insert').click();await page.locator('#html-dialog').waitFor({state:'hidden'});
 const inserted=await page.evaluate(()=>edit.serialize());assert(inserted.includes('Before')&&inserted.includes('after')&&inserted.includes('<table'));assert(!inserted.includes('SELECT'));assert(!inserted.includes('<script'));assert(inserted.includes('https://example.invalid/pixel.png'));
 assert.equal(await page.evaluate(()=>edit.body.querySelector('pre code').textContent),'printf "a  b"\n');
 if(failure){
  await page.getByRole('button',{name:'Вставка',exact:true}).click();await page.getByRole('menuitem',{name:'Вставить HTML / Markdown',exact:true}).click();await idle();await page.locator('#html-source').fill('<p>RETRY-ONCE</p>');await page.evaluate(()=>window.testFail=true);await page.locator('#html-insert').click();await page.waitForFunction(()=>document.querySelector('#source-error').textContent.includes('сохранить'));
  assert(await page.locator('#html-dialog').isVisible());await page.evaluate(()=>window.testFail=false);await page.locator('#html-insert').click();await page.locator('#html-dialog').waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>(edit.serialize().match(/RETRY-ONCE/g)||[]).length),1);
 }
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);return {passed:true,sourceEdit:true,cancel:true,undo:true,markdown:true,formatSwitchKeepsInput:true,previewNoNetwork:true,selectionReplacement:true,retryWithoutDuplication:failure,errors,network};
};
