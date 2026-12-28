const assert=require('node:assert/strict');
exports.check=async(page,label)=>{
 await page.waitForFunction(()=>window.tinymce?.activeEditor?.initialized);
 await page.locator('#new').click();await page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')==='false');
 const replace=html=>page.evaluate(async html=>{const {editor}=await import('./app.js');editor.replaceHtml(html);editor.copy=async text=>{window.copiedCode=text;};},html);
 const measure=()=>page.evaluate(async()=>{
  const {editor}=await import('./app.js'),p=editor.body.querySelector('pre'),b=p.querySelector('[data-nt-code-button]'),code=p.querySelector('code'),box=p.getBoundingClientRect(),button=b.getBoundingClientRect();
  const range=editor.doc.createRange();range.selectNodeContents(code);const rects=[...range.getClientRects()].filter(r=>r.width>0);
  return {height:p.offsetHeight,x:box.left+p.clientLeft+p.clientWidth-button.right,y:button.top-box.top,clearance:Math.min(...rects.map(r=>button.left-r.right)),lefts:[...new Set(rects.map(r=>r.top))].map(top=>Math.min(...rects.filter(r=>r.top===top).map(r=>r.left-box.left))),html:editor.serialize(),padding:getComputedStyle(p).paddingRight};
 });
 await page.locator('#settings').click();await page.locator('#code-limit').uncheck();await page.locator('#settings-close').click();
 await replace('<pre><code>sfdisk -d /dev/sda | sfdisk /dev/sdb</code></pre>');
 const short=await measure();assert.ok(short.height>=46&&short.height<=48,JSON.stringify(short));assert.ok(Math.abs(short.x-8)<1&&Math.abs(short.y-8)<1);
 await page.screenshot({path:`artifacts/${label}-short.png`});
 const text='short\n'+'Long text for wrapping without flowing around the button. '.repeat(60);
 await replace('<pre style="padding:40px"><code>'+text+'</code></pre>');
 const full=await measure();assert.ok(full.clearance>=8,JSON.stringify(full));assert.ok(full.lefts.every(x=>Math.abs(x-16)<1));assert.equal(full.padding,'54px');
 await page.locator('#settings').click();await page.locator('#code-limit').check();await page.locator('#code-lines').fill('1');await page.locator('#code-lines').press('Tab');await page.locator('#settings-close').click();
 const one=await measure();assert.ok(one.height<=48,JSON.stringify(one));assert.equal(one.html,full.html);
 await page.locator('#settings').click();await page.locator('#code-lines').fill('4');await page.locator('#code-lines').press('Tab');await page.locator('#settings-close').click();
 const limited=await measure();assert.ok(limited.height<=108);assert.ok(Math.abs(limited.x-8)<1&&Math.abs(limited.y-8)<1);
 for(const top of [250,1e9]){
  await page.evaluate(async top=>{const {editor}=await import('./app.js');editor.body.querySelector('pre').scrollTop=top;},top);await page.waitForTimeout(70);
  const scrolled=await measure();assert.ok(Math.abs(scrolled.x-8)<1&&Math.abs(scrolled.y-8)<1,JSON.stringify(scrolled));assert.ok(scrolled.clearance>=8);assert.equal(scrolled.html,full.html);
 }
 await page.frameLocator('#editor_ifr').locator('[data-nt-code-button]').click();assert.equal(await page.evaluate(()=>window.copiedCode),text);
 await page.screenshot({path:`artifacts/${label}-scroll.png`});
 return {shortHeight:short.height,rightReserve:true,noWrappingAroundButton:true,stickyInsets:true,lineLimit:true,fullCopy:true,htmlUnchanged:true};
};
