// Synthetic update metadata; no requests to real release endpoints or installers.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.NOTENTICA_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1200,height:850}}),errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{
  const u=new URL(r.request().url());if(u.origin!=='http://notentica.test'){external.push(u.href);return r.abort();}
  const name=u.pathname.slice(1)||'index.html';let body=fs.readFileSync(path.resolve('dist',name));
  if(name==='index.html')body=body.toString().replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'');
  return r.fulfill({body,contentType:name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html'});
 });
 try{
  await page.goto('http://notentica.test/');
  await page.evaluate(async()=>{
   // This isolated component test omits application startup scripts.
   document.querySelector('#startup-loading')?.remove();
   const {createUpdates}=await import('./updates.js');
   window.t={time:100000,busy:false,calls:[],installs:[],state:{current:'0.7.0',supported:true,platform:'windows-x64-portable',phase:'idle',version:'0.8.0',notes:'# Новая версия\n\n'+('Описание изменений.\n\n'.repeat(60))+'<img src="https://example.invalid/leak"><script>window.injected=true</script>',ready:false,scheduled:false,pending_at_startup:false,size:100,received:0,error:null}};
   t.start=async()=>{t.ui?.stop();t.ui=createUpdates({clock:()=>t.time,canInstall:()=>!t.busy,install:async v=>{t.installs.push(v);},invoke:async(cmd,a)=>{
    t.calls.push({cmd,a});if(cmd==='update_status')return structuredClone(t.state);
    if(cmd==='update_skip'){t.state.version=null;t.state.ready=false;return;}
    if(cmd==='update_download'){t.state.phase='downloading';return;}
    if(cmd==='update_check')return;throw Error(cmd);
   }});await t.ui.start();};await t.start();
  });
  assert.equal(await page.locator('#update-open').isVisible(),true);assert.equal(await page.locator('#update-dialog').isVisible(),false);
  await page.click('#update-open');assert.equal(await page.locator('#update-notes img, #update-notes script').count(),0);
  assert.equal(await page.evaluate(()=>document.querySelector('#update-notes').scrollHeight>document.querySelector('#update-notes').clientHeight),true);
  await page.click('#update-later');assert.equal(await page.evaluate(()=>document.querySelector('main').inert),false);
  await page.evaluate(()=>{t.state.phase='idle';t.state.ready=true;t.state.scheduled=true;});
  await page.waitForFunction(()=>document.querySelector('#update-open-text').textContent==='Обновление готово');
  assert.equal(await page.evaluate(()=>t.installs.length),0);
  await page.evaluate(()=>t.ui.maintenance(false));assert.equal(await page.evaluate(()=>t.installs.length),0);
  await page.evaluate(async()=>{t.busy=true;await t.ui.maintenance(true);});assert.equal(await page.evaluate(()=>t.installs.length),0);
  await page.evaluate(()=>{t.busy=false;t.time+=61000;});await page.waitForFunction(()=>t.installs.length===1);
  // Skip cancels pending automatic installation and hides the sidebar button.
  await page.click('#update-skip');assert.equal(await page.locator('#update-open').isVisible(),false);
  // New release appears independently; immediate installation follows completed download.
  await page.evaluate(async()=>{t.state.version='0.9.0';t.state.ready=false;t.state.scheduled=false;t.installs=[];await t.start();});
  await page.click('#update-open');await page.click('#update-now');assert.equal(await page.evaluate(()=>t.installs.length),0);
  await page.evaluate(()=>{t.state.phase='idle';t.state.ready=true;});await page.waitForFunction(()=>t.installs[0]==='0.9.0');
  // Saved package is applied on next startup, after activity settles.
  await page.evaluate(async()=>{t.installs=[];t.state.pending_at_startup=true;t.state.scheduled=true;await t.start();});
  assert.equal(await page.evaluate(()=>t.installs.length),1);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await page.evaluate(()=>t.ui.stop());console.log('PASS updater UI: background download, safe notes, skip, deferred/idle/startup and immediate installation');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
