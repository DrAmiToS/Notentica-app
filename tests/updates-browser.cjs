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
   t.start=async()=>{t.ui?.stop();t.ui=createUpdates({clock:()=>t.time,canInstall:()=>!t.busy&&![...document.querySelectorAll('dialog[open]')].some(d=>d.id!=='update-dialog'),install:async v=>{t.installs.push(v);},invoke:async(cmd,a)=>{
    t.calls.push({cmd,a});if(cmd==='update_status')return structuredClone(t.state);
    if(cmd==='update_skip'){t.state.version=null;t.state.ready=false;return;}
    if(cmd==='update_download'){t.state.phase='downloading';return;}
    if(cmd==='update_check'){if(t.failCheck)throw Error('Тестовая ошибка проверки');return;}throw Error(cmd);
   }});await t.ui.start();};await t.start();
  });
  assert.equal(await page.locator('#update-open').isVisible(),true);assert.equal(await page.locator('#update-dialog').isVisible(),false);
  assert.equal(await page.locator('#data-settings #update-check').count(),0);
  assert.equal(await page.locator('#info-settings #update-check').count(),1);
  const openInfo=()=>page.evaluate(()=>{document.querySelector('#appearance-settings').hidden=true;document.querySelector('#info-settings').hidden=false;document.querySelector('#settings-dialog').showModal();});
  await openInfo();await page.click('#update-check');
  assert.equal(await page.evaluate(()=>t.calls.filter(c=>c.cmd==='update_check').at(-1).a.force),true);
  await page.evaluate(()=>t.failCheck=true);await page.click('#update-check');assert((await page.locator('#update-check-status').innerText()).includes('Тестовая ошибка'));
  await page.evaluate(()=>t.failCheck=false);await page.click('#update-check');
  // Native checks finish asynchronously: keep their actual failure visible and allow retry.
  await page.evaluate(async()=>{t.state.version=null;t.state.error='Не удалось подключиться к серверу обновлений (тайм-аут).';await t.ui.maintenance(false);});
  assert((await page.locator('#update-check-status').innerText()).includes('тайм-аут'));
  assert.equal(await page.locator('#update-check').isEnabled(),true);
  for(const dark of [false,true]){
   await page.evaluate(d=>document.body.classList.toggle('dark',d),dark);
   const style=await page.locator('#update-check').evaluate(e=>{const s=getComputedStyle(e);return {border:s.borderTopStyle,width:s.borderTopWidth,bg:s.backgroundColor};});
   assert.equal(style.border,'solid');assert.equal(style.width,'1px');assert.notEqual(style.bg,'rgba(0, 0, 0, 0)');
  }
  await page.evaluate(async()=>{t.state.error=null;t.state.phase='checking';await t.ui.maintenance(false);});
  assert(await page.locator('#update-check').isDisabled());
  await page.evaluate(()=>{t.state.phase='idle';});
  await page.waitForFunction(()=>!document.querySelector('#update-check').disabled);
  assert((await page.locator('#update-check-status').innerText()).includes('Новых обновлений нет'));
  await page.evaluate(async()=>{t.state.version='0.8.0';await t.ui.maintenance(false);});

  await page.click('#info-update-open');assert.equal(await page.locator('#settings-dialog').isVisible(),false);assert(await page.locator('#update-dialog').isVisible());
  await page.keyboard.press('Escape');await page.locator('#settings-dialog').waitFor({state:'visible'});assert(await page.locator('#info-settings').isVisible());
  await page.click('#info-update-open');await page.click('#update-close');await page.locator('#settings-dialog').waitFor({state:'visible'});
  await page.evaluate(()=>document.querySelector('#settings-dialog').close());
  await page.click('#update-open');assert.equal(await page.locator('#update-notes img, #update-notes script').count(),0);
  assert.equal(await page.evaluate(()=>document.querySelector('#update-notes').scrollHeight>document.querySelector('#update-notes').clientHeight),true);
  await page.click('#update-later');assert.equal(await page.evaluate(()=>document.querySelector('main').inert),false);
  await page.evaluate(()=>{t.state.phase='idle';t.state.ready=true;t.state.scheduled=true;});
  await page.waitForFunction(()=>document.querySelector('#update-open-text').textContent==='Обновление готово');
  assert.equal(await page.locator('#info-update-open-text').textContent(),'Обновление готово');
  assert.equal(await page.evaluate(()=>t.installs.length),0);
  await page.evaluate(()=>t.ui.maintenance(false));assert.equal(await page.evaluate(()=>t.installs.length),0);
  await page.evaluate(async()=>{t.busy=true;await t.ui.maintenance(true);});assert.equal(await page.evaluate(()=>t.installs.length),0);
  await page.evaluate(()=>{t.busy=false;t.time+=61000;});await page.waitForFunction(()=>t.installs.length===1);
  // Skip cancels pending automatic installation and hides the sidebar button.
  await page.click('#update-skip');assert.equal(await page.locator('#update-open').isVisible(),false);assert(await page.locator('#info-update-open').evaluate(n=>n.hidden));
  // New release appears independently; immediate installation follows completed download.
  await page.evaluate(async()=>{t.state.version='0.9.0';t.state.ready=false;t.state.scheduled=false;t.installs=[];await t.start();});
  await openInfo();await page.click('#info-update-open');await page.click('#update-now');assert.equal(await page.evaluate(()=>t.installs.length),0);
  await page.evaluate(()=>{t.state.phase='idle';t.state.ready=true;});await page.waitForFunction(()=>t.installs[0]==='0.9.0');
  // Saved package is applied on next startup, after activity settles.
  await page.evaluate(async()=>{t.installs=[];t.state.pending_at_startup=true;t.state.scheduled=true;await t.start();});
  assert.equal(await page.evaluate(()=>t.installs.length),1);
  await page.evaluate(async()=>{document.querySelector('#update-dialog').close();t.state.supported=false;await t.start();});
  assert(await page.locator('#info-update-open').evaluate(n=>n.hidden));assert(await page.locator('#update-check').isDisabled());
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await page.evaluate(()=>t.ui.stop());console.log('PASS updater UI: background download, safe notes, skip, deferred/idle/startup and immediate installation');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
