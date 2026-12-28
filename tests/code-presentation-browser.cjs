const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.NOTENTICA_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 const {page,errors,requests}=await require('./helpers/editor-page.cjs').open(browser);
 try{
 await page.locator('#notes button').first().click();
 await page.evaluate(()=>{edit.setHtml('<pre><code>if [ "$USER" = "root" ]; then\n  echo "hello"\nfi</code></pre><p>After</p>');window.beforeCodeHtml=edit.serialize();window.beforeUndo=edit.tiny.undoManager.data.length;edit.tiny.focus();const node=edit.body.querySelector('code').firstChild;edit.tiny.selection.setCursorLocation(node,4);});
 await page.waitForFunction(()=>[...edit.doc.defaultView.CSS.highlights.values()].some(h=>h.size>0));
 assert.deepEqual(await page.evaluate(()=>({html:edit.serialize()===beforeCodeHtml,undo:edit.tiny.undoManager.data.length===beforeUndo,offset:edit.tiny.selection.getRng().startOffset})),{html:true,undo:true,offset:4});
 await page.keyboard.type('X');await page.waitForTimeout(650);assert((await page.evaluate(()=>edit.serialize())).includes('if [X'));
 await page.evaluate(()=>edit.tiny.undoManager.undo());await page.waitForTimeout(450);assert.equal(await page.evaluate(()=>edit.serialize()),await page.evaluate(()=>beforeCodeHtml));
 const iframe=page.frameLocator('iframe.tox-edit-area__iframe'),button=iframe.locator('[data-nt-code-button]');

 await page.mouse.move(800,300);await page.waitForTimeout(350);assert.equal(await button.evaluate(b=>getComputedStyle(b).opacity),'1');
 await button.evaluate(b=>b.ownerDocument.dispatchEvent(new WheelEvent('wheel',{bubbles:true})));await page.waitForTimeout(350);assert.equal(await button.evaluate(b=>getComputedStyle(b).opacity),'1');
 await button.focus();assert.equal(await button.evaluate(b=>getComputedStyle(b).pointerEvents),'auto');
 await page.evaluate(()=>{edit.doc.documentElement.classList.add('limit-code');edit.doc.documentElement.style.setProperty('--code-lines','3');edit.setHtml('<pre><code>'+Array.from({length:20},(_,i)=>'echo "line '+i+'"').join('\n')+'</code></pre>');});
 const pre=iframe.locator('pre');const g=()=>pre.evaluate(p=>{const b=p.querySelector('[data-nt-code-button]'),r=p.getBoundingClientRect(),a=b.getBoundingClientRect();return {top:a.top-r.top,right:r.left+p.clientWidth-a.right,padding:getComputedStyle(p).paddingRight,height:r.height,scroll:p.scrollTop};});
 const before=await g();await pre.evaluate(p=>p.scrollTop=150);await page.waitForTimeout(50);const after=await g();assert(Math.abs(before.top-after.top)<2,JSON.stringify({before,after}));assert.equal(after.padding,'16px');assert(Math.abs(after.right-8)<2,JSON.stringify(after));

 // Only the scrolled/edited block changes; outer-page motion restores typing.
 await page.evaluate(()=>{edit.setHtml('<pre><code>'+Array.from({length:20},(_,i)=>'echo '+i).join('\n')+'</code></pre><pre><code>echo "second"</code></pre><p>Outside</p>');edit.body.style.minHeight='1800px';});
 const buttons=iframe.locator('[data-nt-code-button]');
 const opacity=async()=>buttons.evaluateAll(bs=>bs.map(b=>getComputedStyle(b).opacity));
 await page.evaluate(()=>edit.doc.scrollingElement.scrollTop=20);await page.waitForTimeout(350);assert.deepEqual(await opacity(),['1','1']);
 await iframe.locator('pre').first().evaluate(p=>p.scrollTop=80);await page.waitForTimeout(350);assert.deepEqual(await opacity(),['0','1']);
 await iframe.locator('pre').first().evaluate(p=>p.scrollTop=120);await page.waitForTimeout(450);assert.deepEqual(await opacity(),['0','1']);
 await page.waitForTimeout(650);assert.deepEqual(await opacity(),['1','1']);
 await page.evaluate(()=>{edit.tiny.focus();edit.tiny.selection.setCursorLocation(edit.body.querySelector('code').firstChild,2);});
 await page.keyboard.type('X');await page.waitForTimeout(350);assert.deepEqual(await opacity(),['0','1']);
 assert(!await page.evaluate(()=>edit.serialize().includes('data-nt-controls-hidden')));
 await page.mouse.move(50,90);await page.waitForTimeout(350);assert.deepEqual(await opacity(),['1','1']);
 await page.keyboard.type('Y');await page.waitForTimeout(350);assert.deepEqual(await opacity(),['0','1']);
 await page.evaluate(()=>edit.tiny.selection.setCursorLocation(edit.body.querySelector('p').firstChild,2));await page.waitForTimeout(350);assert.deepEqual(await opacity(),['1','1']);
 await page.keyboard.type('Z');await page.waitForTimeout(350);assert.deepEqual(await opacity(),['1','1']);
 await page.evaluate(()=>{edit.body.style.minHeight='';edit.doc.scrollingElement.scrollTop=0;});
 await page.evaluate(()=>{edit.setHtml('<pre><code>'+('a'.repeat(21000))+'</code></pre>');});await page.waitForTimeout(650);assert.equal(await page.evaluate(()=>[...edit.doc.defaultView.CSS.highlights.values()].reduce((s,h)=>s+h.size,0)),0);
 await page.evaluate(()=>edit.setHtml('<pre><code>{"enabled":true,"port":8080}</code></pre>'));await page.waitForFunction(()=>[...edit.doc.defaultView.CSS.highlights.values()].some(h=>h.size));
 assert(!await page.evaluate(()=>/hljs-|nt-code-(keyword|string)/.test(edit.serialize())));
 await page.evaluate(()=>{edit.setTheme('dark');edit.setHtml('<pre><code>sudo apt update &amp;&amp; sudo apt upgrade -y\nmdadm --manage /dev/md0 --add /dev/sdb1\necho "Готово"</code></pre>');});
 await page.waitForTimeout(650);
 assert.equal(await page.evaluate(()=>edit.doc.defaultView.getComputedStyle(edit.body.querySelector('code'),'::highlight(nt-code-string)').color),'rgb(167, 216, 154)');
 await page.screenshot({path:'artifacts/code-presentation-dark.png'});
 await page.evaluate(()=>edit.setTheme('light'));await page.screenshot({path:'artifacts/code-presentation-light.png'});

 assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);console.log('PASS syntax painting without HTML/Undo/caret changes, limits, overlay and keyboard controls');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
