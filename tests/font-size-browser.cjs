const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.NOTENTICA_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
 const {page,errors,requests}=await require('./helpers/editor-page.cjs').open(browser);page.setDefaultTimeout(10000);
 await page.evaluate(()=>{edit.setHtml('<p>Размер текста</p><p>Другой абзац</p>');edit.tiny.selection.select(edit.body.querySelector('p'),true);edit.tiny.nodeChanged();});
 const input=page.getByRole('textbox',{name:'Размер шрифта',exact:true});
 await input.fill('23');await input.press('Enter');
 const size=()=>page.evaluate(()=>getComputedStyle(edit.body.querySelector('p span')||edit.body.querySelector('p')).fontSize);
 assert.equal(await size(),'23px');
 await page.getByRole('button',{name:'Увеличить размер шрифта',exact:true}).click();assert.equal(await size(),'24px');
 await page.getByRole('button',{name:'Уменьшить размер шрифта',exact:true}).click();assert.equal(await size(),'23px');
 await input.fill('17.5px');await input.press('Enter');assert.equal(await size(),'17.5px');
 await page.evaluate(()=>edit.tiny.undoManager.undo());assert.equal(await size(),'23px');
 await page.evaluate(()=>edit.tiny.undoManager.redo());assert.equal(await size(),'17.5px');
 assert.equal(await page.evaluate(()=>edit.body.querySelectorAll('p')[1].getAttribute('style')),null);
 const saved=await page.evaluate(()=>edit.serialize());await page.evaluate(html=>edit.setHtml(html),saved);assert.equal(await size(),'17.5px');
 await page.getByRole('button',{name:'Оформление текста',exact:true}).click();await page.getByRole('menuitem',{name:'Шрифты',exact:true}).hover();
 for(const name of ['Arial','Arial Black','Comic Sans MS','Courier New','Helvetica Neue','Helvetica','Impact','Lucida Grande','Tahoma','Times New Roman','Verdana','Georgia','Системный','Моноширинный'])assert(await page.getByRole('menuitemcheckbox',{name,exact:true}).isVisible(),name);
 await page.keyboard.press('Escape');await page.keyboard.press('Escape');
 await page.evaluate(()=>{document.body.classList.add('dark');edit.setTheme('dark');});
 for(const width of [1280,1024,900]){
  await page.setViewportSize({width,height:840});await page.waitForTimeout(100);
  if(!await input.isVisible())await page.locator('button[data-mce-name=overflow-button]').click();
  assert(await input.isVisible());
  const box=await input.boundingBox();assert(box.x>=0&&box.x+box.width<=width);
 }
 assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
 console.log('PASS font size input, +/- buttons, fractional size, Undo/Redo, HTML roundtrip, unaffected paragraph, 14 font choices, no remote requests');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
