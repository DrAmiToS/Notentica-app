const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.NOTENTICA_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});const {page,errors,requests}=await require('./helpers/editor-page.cjs').open(browser);
 const query='точный фрагмент';
 const filler=Array.from({length:50},(_,i)=>`<p>Строка ${i} обычного текста.</p>`).join('');
 const hit='<p>Вот <strong>точный</strong> <em>фрагмент</em> инструкции.</p>';
 const bodies=[filler+hit+filler,filler,'<p>точный фрагмент</p>','<pre><code>'+Array.from({length:90},(_,i)=>i===55?'точный фрагмент':'echo line '+i).join('\n')+'</code></pre>',filler+'<details><summary>Раздел инструкции</summary>'+hit+'</details>'+filler,filler+hit];
 try{
 await page.evaluate(({bodies,query})=>window.testReplaceNotes(bodies.map((html,i)=>({id:i+1,title:i===1?query:'Заметка '+(i+1),html,plain:i===1?'другой текст':query,folder:'Тест',folder_id:1,version:'2',deleted:false}))),{bodies,query});
 const click=async id=>{await page.locator(`[data-note-id="${id}"]`).click();await page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')==='false');};
 const location=()=>page.evaluate(()=>{const d=edit.doc,s=d.scrollingElement,h=d.defaultView.CSS.highlights.get('nt-search-hit'),r=h&&[...h][0],b=r?.getClientRects()[0];return {top:s.scrollTop,max:s.scrollHeight-s.clientHeight,height:s.clientHeight,hit:r?.toString(),center:b?b.top+b.height/2:null,html:edit.serialize()};});
 await page.locator('#search').fill(query);await page.waitForFunction(()=>document.querySelectorAll('#notes [data-note-id]').length===6);
 await click(1);let state=await location();assert(state.top>500);assert.equal(state.hit,query);assert(Math.abs(state.center-state.height/2)<3,JSON.stringify(state));
 assert(!state.html.includes('nt-search'));assert.equal(await page.evaluate(()=>window.testNotes()[0].version),'2');
 await page.evaluate(()=>edit.doc.scrollingElement.scrollTop=0);await click(1);assert((await location()).top>500,'same note result re-centers');
 await click(2);assert.equal((await location()).hit,undefined);await page.evaluate(()=>edit.doc.scrollingElement.scrollTop=200);await click(1);await click(2);assert.equal((await location()).top,200,'title-only result preserves remembered scroll');
 await click(3);assert.equal((await location()).top,0,'short note gets no artificial scroll');
 await page.evaluate(()=>{edit.doc.documentElement.classList.add('limit-code');edit.doc.documentElement.style.setProperty('--code-lines','3');});await click(4);
 const code=await page.evaluate(()=>{const p=edit.body.querySelector('pre'),r=[...edit.doc.defaultView.CSS.highlights.get('nt-search-hit')][0].getClientRects()[0],b=p.getBoundingClientRect();return {scroll:p.scrollTop,delta:(r.top+r.height/2)-(b.top+p.clientHeight/2)};});assert(code.scroll>500);assert(Math.abs(code.delta)<3,JSON.stringify(code));
 await click(5);assert(await page.evaluate(()=>edit.body.querySelector('details').open));assert(!((await location()).html).includes('<details open'));assert(!((await location()).html).includes('data-nt-search-open'));
 assert(await page.evaluate(()=>edit.captureSession().levels.every(l=>!l.content?.includes('data-nt-search-open')&&!l.content?.includes('<details open'))));
 await click(6);state=await location();assert(Math.abs(state.top-state.max)<2,'bottom result clamps to document end');
 await page.locator('#search').fill('');await page.waitForFunction(()=>!edit.doc.defaultView.CSS.highlights.has('nt-search-hit'));assert.equal((await location()).top,state.top,'clearing search leaves position');
 // A reveal does not change the caret, HTML or Undo; editing removes its paint.
 await page.evaluate(async()=>{const {createSearchFocus}=await import('/search-focus.js');window.focusTest=createSearchFocus(edit);edit.setHtml('<p>До <b>Точный</b> фрагмент после</p>');edit.tiny.selection.setCursorLocation(edit.body.querySelector('p').firstChild,1);window.beforeSearch={html:edit.serialize(),undo:edit.tiny.undoManager.data.length};await focusTest.reveal('точный фрагмент');});
 assert(await page.evaluate(()=>edit.serialize()===beforeSearch.html&&edit.tiny.undoManager.data.length===beforeSearch.undo&&edit.tiny.selection.getRng().startOffset===1));
 await page.evaluate(()=>edit.tiny.focus());await page.keyboard.type('X');assert(!await page.evaluate(()=>edit.doc.defaultView.CSS.highlights.has('nt-search-hit')));
 await page.locator('#settings').click();await page.locator('[data-settings-page="info"]').click();await page.waitForFunction(()=>document.querySelector('#info-version').textContent.includes('9.8.7-test'));assert(await page.locator('#info-settings').isVisible());assert(!await page.locator('#appearance-settings').isVisible());await page.locator('#info-github').click();assert.equal(await page.evaluate(()=>testProjectOpens),1);await page.locator('#info-issues').click();assert.deepEqual(await page.evaluate(()=>testProjectPages),['repository','issues']);assert(page.url().startsWith('http://notentica.test/'));
 await page.screenshot({path:'artifacts/search-info.png'});assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);console.log('PASS result centering/clamping, inline text, code scroll, disclosures without saved changes, caret/Undo, and Info');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
