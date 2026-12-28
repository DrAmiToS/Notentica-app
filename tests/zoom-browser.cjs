const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.NOTENTICA_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 const {page,errors}=await require('./helpers/editor-page.cjs').open(browser);const layouts=[];
 try{
 await page.locator('#notes button').first().click();await page.locator('#settings').click();
 await page.selectOption('#interface-zoom','150');await page.waitForFunction(()=>localStorage.getItem('notentica-interface-zoom-v1')==='150');
 await page.locator('#zoom-plus').click();await page.waitForFunction(()=>window.testZoom.at(-1)===175);
 await page.locator('#zoom-reset').click();await page.waitForFunction(()=>window.testZoom.at(-1)===100);
 await page.locator('#settings-close').click();await page.evaluate(()=>edit.tiny.focus());await page.keyboard.press('Control+Equal');await page.waitForFunction(()=>window.testZoom.at(-1)===110);
 await page.keyboard.press('Control+Minus');await page.waitForFunction(()=>window.testZoom.at(-1)===100);
 await page.keyboard.press('Control+Equal');await page.waitForFunction(()=>window.testZoom.at(-1)===110);
 await page.reload();await page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')==='false');await page.waitForFunction(()=>window.testZoom.at(-1)===110);
 await page.keyboard.press('Control+0');await page.waitForFunction(()=>window.testZoom.at(-1)===100);
 await page.locator('#settings').click();await page.evaluate(()=>window.testZoomFail=true);await page.selectOption('#interface-zoom','200');await page.waitForFunction(()=>!document.querySelector('#zoom-error').hidden);assert.equal(await page.locator('#interface-zoom').inputValue(),'100');await page.evaluate(()=>window.testZoomFail=false);
 const cdp=await page.context().newCDPSession(page);
 // Layout under 4K densities and separately at small logical widths caused by page zoom.
 for(const item of [{w:3840,h:2160,d:1},{w:3072,h:1728,d:1.25},{w:2560,h:1440,d:1.5},{w:1920,h:1080,d:2},{w:640,h:420,d:2},{w:425,h:300,d:2}]){
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:item.w,height:item.h,deviceScaleFactor:item.d,mobile:false});await page.waitForTimeout(100);
  const result=await page.evaluate(()=>{const dialog=document.querySelector('#settings-dialog'),select=document.querySelector('#interface-zoom'),r=dialog.getBoundingClientRect();return {width:innerWidth,dpr:devicePixelRatio,dialogFits:r.left>=0&&r.right<=innerWidth+1,dialogOverflow:dialog.scrollWidth-dialog.clientWidth,selectWidth:select.getBoundingClientRect().width};});
  assert(result.dialogFits,JSON.stringify(result));assert(result.dialogOverflow<=2,JSON.stringify(result));assert(result.selectWidth>70);layouts.push(result);
 }
 await cdp.send('Emulation.clearDeviceMetricsOverride');await page.setViewportSize({width:1280,height:840});await page.locator('#settings-close').click();
 await page.evaluate(async()=>{window.edit=(await import('/app.js')).editor;edit.setHtml('<pre><code>echo test</code></pre>');});
 // Real opacity values between endpoints, including reduced-motion sessions.
 for(const reduced of ['no-preference','reduce']){
  await page.emulateMedia({reducedMotion:reduced});
  const samples=await page.evaluate(async()=>{const b=edit.body.querySelector('[data-nt-code-button]'),view=edit.doc.defaultView;const wait=ms=>new Promise(r=>setTimeout(r,ms));b.removeAttribute('data-nt-controls-hidden');await wait(350);b.setAttribute('data-nt-controls-hidden','');await wait(100);const mid=Number(view.getComputedStyle(b).opacity);await wait(250);const end=Number(view.getComputedStyle(b).opacity);b.removeAttribute('data-nt-controls-hidden');await wait(100);const up=Number(view.getComputedStyle(b).opacity);return {mid,end,up};});
  assert(samples.mid>0&&samples.mid<1,JSON.stringify(samples));assert.equal(samples.end,0);assert(samples.up>0&&samples.up<1,JSON.stringify(samples));
 }
 assert.deepEqual(errors,[]);require('fs').writeFileSync('artifacts/zoom-browser.json',JSON.stringify({passed:true,layouts},null,2));console.log('PASS zoom controls, persistence, shortcuts in editor, failure recovery, scaled layouts and opacity interpolation');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
