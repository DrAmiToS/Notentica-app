const fs=require('node:fs'),path=require('node:path');
exports.open=async(browser)=>{
 const page=await browser.newPage({viewport:{width:1280,height:840}}),errors=[],requests=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith('http://notentica.test/'))requests.push(r.url());});
 await page.route('http://notentica.test/**',r=>{const name=new URL(r.request().url()).pathname.slice(1)||'index.html';return r.fulfill({body:fs.readFileSync(path.resolve('dist',name)),contentType:name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html'});});
 await page.addInitScript(()=>{
  const notes=[1,2].map(id=>({id,title:'Заметка '+id,folder:'Тест',folder_id:1,html:'<p>Текст для оформления</p><p>Другой абзац</p>',plain:'Текст для оформления Другой абзац',version:'1',deleted:false}));
  window.testReplaceNotes=values=>notes.splice(0,notes.length,...structuredClone(values));window.testExternalLinks=[];window.testLinkFailure=false;window.testProjectOpens=0;window.testProjectPages=[];window.testZoom=[];window.testZoomFail=false;window.testNotes=()=>structuredClone(notes);
  window.__TAURI__={core:{invoke:async(cmd,a={})=>{
   const n=notes.find(n=>n.id===a.id);
   switch(cmd){
    case 'window_zoom':if(window.testZoomFail)throw Error('test zoom failure');window.testZoom.push(a.percent);return;case 'window_ready':window.testZoom.push(a.zoom||100);return;case 'window_appearance':return;
    case 'open_external_link':if(window.testLinkFailure)throw Error('Нет приложения для открытия ссылки');window.testExternalLinks.push(a.url);return;
    case 'app_info':return {name:'Notentica',version:'9.8.7-test'};case 'open_project_page':window.testProjectOpens++;window.testProjectPages.push(a.page);return;
    case 'system_appearance':return {dark:false,accent:null};case 'storage_location':return '/synthetic/editor-tools';
    case 'library_status':return {directory:'/synthetic/editor-tools',backup_directory:'/synthetic/backups',automatic:true,last_backup:null};
    case 'automatic_backup':return null;case 'unindexed_notes':return [];case 'smoke_enabled':return false;
    case 'update_status':return {supported:false,phase:'idle',current:'test'};
    case 'list_notes':return structuredClone(notes);case 'list_folders':return [{id:1,name:'Тест',notes:2}];
    case 'search_notes':return structuredClone(notes.filter(n=>!a.term||(n.title+n.plain).toLowerCase().includes(a.term.toLowerCase())));
    case 'load_note':return structuredClone(n);
    case 'save_note':if(a.expected!==n.version)throw Error('Conflict');Object.assign(n,{title:a.title,html:a.html,plain:a.plain,version:String(Number(n.version)+1)});return n.version;
    case 'close_window':return null;default:throw Error('Unexpected IPC '+cmd);
   }
  }}};
 });
 await page.goto('http://notentica.test/');
 await page.waitForFunction(()=>document.querySelector('main')?.getAttribute('aria-busy')==='false');
 await page.evaluate(async()=>{window.edit=(await import('/app.js')).editor;});
 return {page,errors,requests};
};
