const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.NOTENTICA_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
 const {page,errors,requests}=await require('./helpers/editor-page.cjs').open(browser);
 await page.evaluate(()=>edit.setHtml('<p><a href="https://example.com/manual">Инструкция</a></p>'));
 const link=page.frameLocator('iframe.tox-edit-area__iframe').getByText('Инструкция');
 page.setDefaultTimeout(10000);
 const before=await page.evaluate(()=>edit.serialize());
 await link.click();
 await page.getByRole('button',{name:'Перейти по ссылке',exact:true}).click();
 await page.waitForFunction(()=>testExternalLinks.length===1);
 await link.click({modifiers:['Control']});
 await page.waitForFunction(()=>testExternalLinks.length===2);
 await link.click({button:'middle'});
 await page.waitForFunction(()=>testExternalLinks.length===3);
 await link.click();await page.keyboard.press('Alt+Enter');
 await page.waitForFunction(()=>testExternalLinks.length===4);
 await link.click({button:'right'});
 await page.getByRole('menuitem',{name:'Перейти по ссылке',exact:true}).click();
 await page.waitForFunction(()=>testExternalLinks.length===5);
 assert.equal(await page.evaluate(()=>edit.serialize()),before);
 const rejected=await page.evaluate(async()=>{const {externalUrl}=await import('/external-links.js');return ['javascript:alert(1)','file:///tmp/test','data:text/html,test','ms-settings:','/relative','https://user:password@example.com/'].every(url=>{try{externalUrl(url);return false}catch(_){return true}})});
 assert(rejected);
 await page.evaluate(()=>window.testLinkFailure=true);
 await link.click({modifiers:['Control']});
 await page.getByText('Нет приложения для открытия ссылки',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
 await page.evaluate(()=>{window.testLinkFailure=false;edit.setHtml('<p><a href="#target">Локальный якорь</a></p>'+('<p>Длинный текст</p>'.repeat(80))+'<p id="target">Цель</p>');});
 await page.frameLocator('iframe.tox-edit-area__iframe').getByText('Локальный якорь').click({modifiers:['Control']});
 assert.equal(await page.evaluate(()=>testExternalLinks.length),5);
 console.log('PASS: context toolbar, Ctrl+click, middle click, Alt+Enter, unchanged HTML, visible errors, no external requests');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
