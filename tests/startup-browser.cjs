const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.NOTENTICA_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});const results=[];
 try{for(const scenario of [{theme:'dark',system:false},{theme:'light',system:true},{theme:'system',system:true},{theme:'dark',system:false,fail:true}]){
  const page=await browser.newPage({viewport:{width:1280,height:840},colorScheme:scenario.system?'dark':'light'});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  let release;const paused=new Promise(r=>release=r);
  await page.route('http://notentica.test/**',async route=>{
   const name=new URL(route.request().url()).pathname.slice(1)||'index.html';
   if(name==='tinymce/tinymce.min.js'){await paused;if(scenario.fail){await route.abort();return;}}
   let body=fs.readFileSync(path.resolve('dist',name));const headers={};
   if(name==='index.html'){
    // Tauri adds a nonce to inline STYLE elements. Such a nonce disables
    // unsafe-inline for dynamically inserted styles, including TinyMCE's frame.
    let html=body.toString();const hasInline=/<style[\s>]/i.test(html);
    if(hasInline)html=html.replace(/<style>/g,'<style nonce="startup-test">');
    body=html;headers['Content-Security-Policy']=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json')).app.security.csp.replace("style-src 'self' 'unsafe-inline'","style-src 'self' 'unsafe-inline'"+(hasInline?" 'nonce-startup-test'":''));
   }
   await route.fulfill({body,headers,contentType:name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html'});
  });
  await page.addInitScript(s=>{
   localStorage.setItem('notentica-appearance-v1',JSON.stringify({theme:s.theme}));window.nativeCalls=[];
   window.__TAURI__={core:{invoke:async(name,args={})=>{
    if(name==='window_zoom'||name==='window_ready'||name==='window_appearance'||name==='close_window'){window.nativeCalls.push({name,...args});return;}
    switch(name){case 'system_appearance':return {dark:s.system,accent:null};case 'storage_location':return '/synthetic/startup';case 'list_notes':case 'list_folders':case 'search_notes':case 'unindexed_notes':return [];case 'smoke_enabled':return false;case 'automatic_backup':return null;case 'cleanup_due':return false;case 'retention_get':return {history:0,trash:0,interval:1};case 'library_status':return {directory:'/synthetic/startup',automatic:true};case 'update_status':return {supported:false,phase:'idle',current:'test'};default:throw Error(name);}
   }}};
  },scenario);
  await page.goto('http://notentica.test/',{waitUntil:'commit'});
  await page.waitForFunction(()=>window.nativeCalls?.some(c=>c.name==='window_ready'));
  const dark=scenario.theme==='dark'||(scenario.theme==='system'&&scenario.system);
  assert.equal(await page.locator('#startup-loading').evaluate(n=>getComputedStyle(n).backgroundColor),dark?'rgb(37, 42, 50)':'rgb(255, 255, 255)');
  assert.equal(await page.locator('main').evaluate(n=>getComputedStyle(n).visibility),'hidden');
  assert.equal(await page.evaluate(()=>window.nativeCalls.find(c=>c.name==='window_ready').dark),dark);
  await page.screenshot({path:`artifacts/startup-${scenario.theme}-${scenario.fail?'failure':'loading'}.png`});release();
  if(scenario.fail){await page.waitForFunction(()=>document.querySelector('#startup-loading')?.classList.contains('failed'));assert(await page.locator('#startup-retry').isVisible());await page.evaluate(()=>window.notenticaRequestClose());assert(await page.evaluate(()=>window.nativeCalls.some(c=>c.name==='close_window')));}
  else{await page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')==='false');assert.equal(await page.locator('#startup-loading').count(),0);assert.equal(await page.evaluate(()=>document.body.classList.contains('dark')),dark);assert.deepEqual(errors,[]);
   const frame=await page.evaluate(()=>{const ed=tinymce.activeEditor;ed.setContent('<p>Theme check</p><pre><code>echo test</code></pre>');const doc=ed.getDoc(),style=doc.defaultView.getComputedStyle(doc.body),button=doc.querySelector('[data-nt-code-button]');return {font:style.fontFamily,color:style.color,button:button?parseFloat(doc.defaultView.getComputedStyle(button).width):null,icon:button?parseFloat(doc.defaultView.getComputedStyle(button.querySelector('svg')).width):null};});
   assert.match(frame.font,/system-ui/,'Editor stylesheet must survive packaged CSP');assert.equal(frame.button,30);assert.equal(frame.icon,17);
   assert.equal(frame.color,dark?'rgb(224, 229, 237)':'rgb(39, 45, 54)');}
  results.push({...scenario,passed:true});await page.close();
 }
 fs.writeFileSync('artifacts/startup-browser.json',JSON.stringify({passed:true,results},null,2));console.log('PASS themed first paint before TinyMCE, native reveal, ready and failed-start recovery');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
