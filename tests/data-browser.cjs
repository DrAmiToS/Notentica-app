// End-to-end UI flows with synthetic IPC; actual SQLite invariants are Rust tests.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.NOTENTICA_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('http://notentica.test/**',r=>{const name=new URL(r.request().url()).pathname.slice(1)||'index.html';return r.fulfill({body:fs.readFileSync(path.resolve('dist',name)),contentType:name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html'});});
 await page.addInitScript(()=>{
  const initial=Array.from({length:205},(_,i)=>({id:i+1,title:`Заметка ${i+1}`,folder:'Тест',folder_id:1,html:'<p>Текст</p>',plain:'Текст',version:'1',deleted:i===204}));
  let notes=JSON.parse(localStorage.getItem('test-notes')||'null')||initial,prepared=null,exportIndex=0,job=0;
  window.test={calls:[],exported:[],cancelled:false,failRestore:false,searchDelay:0,activeSearch:0,maxSearch:0};
  const persist=()=>localStorage.setItem('test-notes',JSON.stringify(notes));
  window.__TAURI__={core:{invoke:async(cmd,a={})=>{
   window.test.calls.push(cmd);const n=notes.find(n=>n.id===a.id);
   switch(cmd){
    case 'system_appearance':return {dark:false,accent:null};case 'storage_location':return '/synthetic/library';
    case 'cleanup_due':return false;case 'retention_get':return {history:0,trash:0,interval:1};case 'library_status':return {directory:'/synthetic/library',backup_directory:'/synthetic/backups',automatic:true,last_backup:null};
    case 'automatic_backup':return null;case 'unindexed_notes':return [];case 'smoke_enabled':return false;
    case 'list_notes':return structuredClone(notes);case 'list_folders':return [{id:1,name:'Тест',notes:notes.filter(n=>!n.deleted).length}];
    case 'search_notes':window.test.activeSearch++;window.test.maxSearch=Math.max(window.test.maxSearch,window.test.activeSearch);await new Promise(r=>setTimeout(r,window.test.searchDelay));window.test.activeSearch--;return structuredClone(notes.filter(n=>n.deleted===a.trash&&(!a.folder||n.folder_id===a.folder)&&(n.title+' '+n.plain).toLowerCase().includes(a.term.toLowerCase())).slice(a.offset,a.offset+100));
    case 'load_note':return structuredClone(n);
    case 'save_note':Object.assign(n,{title:a.title,html:a.html,plain:a.plain,version:String(Number(n.version)+1)});persist();return n.version;
    case 'prepare_restore':return {ticket:'restore',name:'test.sqlite',notes:1,trash:0,folders:1,revisions:2};
    case 'cancel_restore':return null;
    case 'confirm_restore':if(window.test.failRestore)throw Error('Копия не создана');notes=[{...initial[0],title:'Восстановленная'}];persist();return '/safety.sqlite';
    case 'prepare_purge':prepared=notes.filter(n=>n.deleted&&(!a.id||n.id===a.id)).map(n=>n.id);return {ticket:'purge',notes:prepared.length,revisions:0};
    case 'cancel_purge':return null;
    case 'confirm_purge':notes=notes.filter(n=>!prepared.includes(n.id));persist();return '/safety.sqlite';
    case 'start_html_export':exportIndex=0;window.test.exported=[];return {ticket:'export',total:1};
    case 'next_html_export':return exportIndex++?null:{id:1,html:'<p>Текст</p><img src="https://example.invalid/a.png"><img src="data:image/png;base64,iVBORw0KGgo="><script>alert(1)</script>'};
    case 'append_html_export':window.test.exported.push(a.html);return null;
    case 'finish_html_export':return '/export.zip';case 'cancel_html_export':return null;
    case 'start_import':job=0;window.test.cancelled=false;return 'job';
    case 'import_status':job++;return {stage:'Проверка',completed:job,total:999,done:window.test.cancelled,cancelled:window.test.cancelled,error:null};
    case 'cancel_import':window.test.cancelled=true;return null;
    case 'close_window':return null;default:throw Error('Unexpected IPC '+cmd);
   }
  }}};
 });
 const idle=()=>page.waitForFunction(()=>document.querySelector('main')?.getAttribute('aria-busy')==='false');
 const settings=async()=>{await page.click('#settings');await page.click('[data-settings-page="data"]');};
 try{
  await page.goto('http://notentica.test/');await idle();await page.waitForFunction(()=>document.querySelectorAll('#notes [data-note-id]').length===100);
  await page.click('#more-notes');await page.waitForFunction(()=>document.querySelector('#notes [data-note-id]')?.dataset.noteId==='101');
  await page.click('#notes [data-note-id="101"]');await idle();
  await page.evaluate(()=>{
   const list=document.querySelector('#notes');list.scrollTop=120;
   window.test.savedNodes=[...list.children];window.test.savedFolders=[...document.querySelector('#folders').children];
   window.test.savedTabs=[...document.querySelector('#tabs').children];window.test.savedScroll=list.scrollTop;
   window.test.removed=0;window.test.observer=new MutationObserver(records=>{for(const r of records)window.test.removed+=r.removedNodes.length;});
   window.test.observer.observe(list,{childList:true});
  });
  await page.fill('#title','Сохранение на второй странице');await page.keyboard.press('Control+s');
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Сохранено на компьютере');
  await page.waitForTimeout(250);
  assert(await page.evaluate(()=>{
   const list=document.querySelector('#notes');return window.test.removed===0&&window.test.savedNodes.every((n,i)=>n===list.children[i])&&
    window.test.savedFolders.every((n,i)=>n===document.querySelector('#folders').children[i])&&window.test.savedTabs.every((n,i)=>n===document.querySelector('#tabs').children[i])&&
    list.scrollTop===window.test.savedScroll&&document.activeElement.id==='title';
  }));
  assert.equal(await page.locator('#notes [data-note-id="101"] .note-title').textContent(),'Сохранение на второй странице');
  await page.fill('#title','Заметка 101');
  await page.waitForFunction(()=>document.querySelector('#notes [data-note-id="101"] .note-title').textContent==='Заметка 101');
  assert.equal(await page.evaluate(()=>window.test.removed),0);
  await page.evaluate(()=>window.test.observer.disconnect());
  await page.click('#previous-notes');await page.waitForFunction(()=>document.querySelector('#notes [data-note-id]')?.dataset.noteId==='1');
  await page.click('#notes [data-note-id="2"]');await idle();
  await page.fill('#search','Заметка 20');await page.waitForFunction(()=>document.querySelectorAll('#notes [data-note-id]').length===6);
  await page.evaluate(()=>window.notenticaRequestClose());await page.reload();await idle();
  assert.equal(await page.inputValue('#title'),'Заметка 2');assert.equal(await page.inputValue('#search'),'Заметка 20');
  assert.equal(await page.locator('#tabs [data-tab-id]').count(),3);
  const stored=await page.evaluate(()=>localStorage.getItem('notentica-session-v1:/synthetic/library'));assert(!stored.includes('html'));assert(!Object.hasOwn(JSON.parse(stored),'title')); 
  await page.evaluate(()=>{window.test.searchDelay=400;window.test.maxSearch=0;});
  for(const term of ['Заметка','Заметка 1','Заметка 20']){await page.fill('#search',term);await page.waitForTimeout(180);}
  await page.waitForFunction(()=>document.querySelectorAll('#notes [data-note-id]').length===6&&window.test.activeSearch===0);
  assert.equal(await page.evaluate(()=>window.test.maxSearch),1);await page.evaluate(()=>window.test.searchDelay=0);
  await page.click('#notes [data-note-id="20"]');await idle();
  await page.evaluate(()=>{window.test.searchDelay=400;window.test.keptRow=document.querySelector('#notes [data-note-id="200"]');window.test.filteredRemoved=[];window.test.filterObserver=new MutationObserver(records=>{for(const r of records)for(const n of r.removedNodes)window.test.filteredRemoved.push(n.dataset.noteId);});window.test.filterObserver.observe(document.querySelector('#notes'),{childList:true});});
  await page.fill('#title','Больше не соответствует поиску');await page.keyboard.press('Control+s');
  await page.waitForFunction(()=>window.test.activeSearch===1);
  assert.equal(await page.locator('#notes [data-note-id]').count(),6);
  await page.waitForFunction(()=>document.querySelectorAll('#notes [data-note-id]').length===5&&window.test.activeSearch===0);
  assert(await page.evaluate(()=>window.test.keptRow===document.querySelector('#notes [data-note-id="200"]')));
  assert.deepEqual(await page.evaluate(()=>window.test.filteredRemoved),['20']);
  await page.evaluate(()=>window.test.filterObserver.disconnect());
  await page.fill('#title','Заметка 20');await page.keyboard.press('Control+s');
  await page.waitForFunction(()=>document.querySelectorAll('#notes [data-note-id]').length===6&&window.test.activeSearch===0);
  await page.evaluate(()=>window.test.searchDelay=0);
  await settings();await page.click('#export-html');await idle();
  const exported=await page.evaluate(()=>window.test.exported[0]);assert(exported.includes('data:image/png'));assert(!exported.includes('<script'));assert(!exported.includes('src="https:'));
  await settings();await page.click('#import');await page.waitForSelector('#operation-dialog[open]');await page.click('#operation-cancel');await idle();assert(await page.evaluate(()=>window.test.cancelled));
  await page.click('#trash');await idle();await page.click('#empty-trash');await page.waitForSelector('#data-confirm-dialog[open]');await page.click('#data-confirm-cancel');await idle();assert.equal(await page.locator('#notes [data-note-id]').count(),1);
  await page.click('#empty-trash');await page.waitForSelector('#data-confirm-dialog[open]');await page.click('#data-confirm-ok');await idle();assert.equal(await page.locator('#notes [data-note-id]').count(),0);
  await settings();await page.click('#restore-backup');await idle();await page.click('#restore-backup-cancel');assert(await page.evaluate(()=>window.test.calls.includes('cancel_restore')));
  await page.click('#restore-backup');await idle();await page.evaluate(()=>window.test.failRestore=true);await page.click('#restore-backup-confirm');await idle();assert(await page.locator('#restore-backup-error').textContent());assert(await page.locator('#restore-backup-dialog').evaluate(d=>d.open));
  await page.evaluate(()=>window.test.failRestore=false);await page.click('#restore-backup-confirm');await idle();assert.equal(await page.inputValue('#title'),'Восстановленная');assert.equal(await page.locator('#tabs [data-tab-id]').count(),1);
  assert.deepEqual(errors,[]);const report={passed:true,checks:['paged list','stable rows, folders, tabs and scroll on save/autosave','filtered save removes and restores matching row','coalesced slow search','session restart','offline export','cancel import','purge confirmation','restore cancel/failure/success']};fs.writeFileSync('artifacts/data060-browser.json',JSON.stringify(report,null,2));console.log(report);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
