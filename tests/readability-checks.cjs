const assert=require('node:assert/strict');
exports.check=async(page,prefix)=>{
 page.setDefaultTimeout(15000);const errors=[],network=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.url().includes('example.invalid'))network.push(r.url());});
 await page.waitForFunction(()=>document.querySelector('main')?.getAttribute('aria-busy')==='false');
 const setTheme=async theme=>{await page.evaluate(t=>{const s=document.querySelector('#theme-choice');s.value=t;s.dispatchEvent(new Event('change'));},theme);};
 await setTheme('dark');
 await page.evaluate(async()=>{
  const {editor}=await import('./app.js');window.readTestEditor=editor;
  editor.replaceHtml('<p id="bad" style="color:#222222">Плохо читаемый текст</p><p id="good" style="color:#eeeeee;background:#20252d">Читаемый текст</p><p id="mark" style="color:#222222;background-color:#ffeb3b">Полезное выделение</p><div id="parent" style="color:#222222">Текст родителя <span id="child" style="color:#eeeeee">Читаемый потомок</span><p id="inherited-complex" style="background-image:linear-gradient(white,black)">Сложное наследование</p></div><pre><code><span style="color:#555555"># Комментарий</span>\nprintf "a  b"\n</code></pre><p id="complex" style="color:#222;background-image:linear-gradient(white,black)">Сложный фон</p><p id="transparent" style="color:transparent">Невидимый текст</p><img src="https://example.invalid/image.png">');
 });
 await page.waitForFunction(()=>document.querySelector('#status').textContent==='Сохранено на компьютере');
 await page.locator('#readability-hint').waitFor({state:'visible'});
 const before=await page.evaluate(()=>({html:readTestEditor.serialize(),undo:JSON.stringify(readTestEditor.tiny.undoManager.data),index:readTestEditor.tiny.undoManager.index}));
 await page.locator('#readability-dismiss').click();await page.locator('#readability-hint').waitFor({state:'hidden'});
 // Re-analysis and autosave do not reshow a dismissed hint for this note/theme.
 await page.evaluate(()=>readTestEditor.tiny.dispatch('change'));await page.waitForTimeout(900);assert.equal(await page.locator('#readability-hint').isVisible(),false);
 await page.locator('#reading-open').click();await page.waitForFunction(()=>document.querySelector('#reading-status').textContent.includes('Адаптировано фрагментов'));
 const frame=page.frameLocator('#reading-frame');
 const read=()=>page.evaluate(()=>{const d=document.querySelector('#reading-frame').contentDocument;const style=id=>{const s=d.defaultView.getComputedStyle(d.getElementById(id));return {color:s.color,bg:s.backgroundColor};};return {bad:style('bad'),good:style('good'),mark:style('mark'),child:style('child'),complex:style('complex'),inheritedComplex:style('inherited-complex'),transparent:style('transparent'),editable:d.body.contentEditable};});
 const adjusted=await read();assert.notEqual(adjusted.bad.color,'rgb(34, 34, 34)');assert.equal(adjusted.good.color,'rgb(238, 238, 238)');assert.equal(adjusted.mark.bg,'rgb(255, 235, 59)');assert.equal(adjusted.mark.color,'rgb(34, 34, 34)');assert.equal(adjusted.child.color,'rgb(238, 238, 238)');assert.equal(adjusted.complex.color,'rgb(34, 34, 34)');assert.equal(adjusted.inheritedComplex.color,'rgb(34, 34, 34)');assert.equal(adjusted.transparent.color,'rgba(0, 0, 0, 0)');assert.equal(adjusted.editable,'false');
 const contrastOk=await page.evaluate(async()=>{const {inspectContrast}=await import('./readability.js');const r=await inspectContrast(document.querySelector('#reading-frame').contentDocument.body);return !r.entries.some(e=>e.bad);});assert(contrastOk);
 assert.equal(await frame.locator('[data-nt-image] button:visible').count(),0);
 const code=await frame.locator('pre code').textContent();assert.equal(code,'# Комментарий\nprintf "a  b"\n');
 await page.screenshot({path:'artifacts/'+prefix+'-dark.png'});
 await page.locator('#reading-original').click();await page.waitForFunction(()=>document.querySelector('#reading-status').textContent.startsWith('Исходное'));assert.equal((await read()).bad.color,'rgb(34, 34, 34)');
 await page.locator('#reading-adapted').click();await page.waitForFunction(()=>document.querySelector('#reading-status').textContent.includes('Адаптировано фрагментов'));
 await setTheme('light');await page.waitForFunction(()=>document.querySelector('#reading-status').textContent!=='Подготовка отображения…');assert.equal((await read()).bad.color,'rgb(34, 34, 34)');
 await page.locator('#reading-close').click();assert.equal(await page.evaluate(()=>readTestEditor.serialize()),before.html);assert.equal(await page.evaluate(()=>JSON.stringify(readTestEditor.tiny.undoManager.data)),before.undo);assert.equal(await page.evaluate(()=>readTestEditor.tiny.undoManager.index),before.index);
 await setTheme('dark');await page.waitForTimeout(900);assert.equal(await page.locator('#readability-hint').isVisible(),false);
 // A separately opened note is not silenced by dismissal on the first one.
 const second=page.locator('#notes button').nth(1);await second.click();await page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')==='false');await page.evaluate(()=>readTestEditor.replaceHtml('<p style="color:#222">Другой текст</p>'));await page.locator('#readability-hint').waitFor({state:'visible'});
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
 return {passed:true,detection:true,readOnlyCopy:true,originalAndAdapted:true,themes:true,highlightsAndCode:true,unchangedHtmlAndUndo:true,dismissalPerNote:true,noNetwork:true};
};
