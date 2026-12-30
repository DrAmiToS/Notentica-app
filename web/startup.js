// Runs before the editor bundle. Paint a small themed shell before showing the
// native window; never expose the browser's default white document on startup.
(()=>{
 const root=document.documentElement;root.classList.add('starting');
 let zoom=100;try{const saved=Number(localStorage.getItem('notentica-interface-zoom-v1'));if([75,80,90,100,110,125,150,175,200].includes(saved))zoom=saved;}catch(_){}
 let theme='system';try{const prefs=JSON.parse(localStorage.getItem('notentica-appearance-v1'));if(['system','light','dark'].includes(prefs?.theme))theme=prefs.theme;}catch(_){}
 const dark=theme==='dark'||(theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);
 root.dataset.startupTheme=dark?'dark':'light';
 let finished=false,failed=false;
 const invoke=(name,args)=>(window.notenticaPlatform||window.__TAURI__?.core)?.invoke(name,args);
 window.notenticaRequestClose=()=>invoke('close_window');
 const slow=setTimeout(()=>{if(!finished&&!failed){const hint=document.getElementById('startup-hint');if(hint)hint.textContent='Первое открытие большой базы может занять больше времени.';}},8000);
 function fail(error){
  if(finished)return;failed=true;clearTimeout(slow);
  const box=document.getElementById('startup-loading');if(!box){document.addEventListener('DOMContentLoaded',()=>fail(error),{once:true});return;}
  box.classList.add('failed');box.setAttribute('role','alert');
  document.getElementById('startup-message').textContent='Не удалось открыть приложение';
  document.getElementById('startup-hint').textContent=error?.message||String(error||'Ошибка загрузки интерфейса.');
  document.getElementById('startup-retry').hidden=false;
 }
 window.notenticaStartup={
  finish(){finished=true;clearTimeout(slow);root.classList.remove('starting');document.getElementById('startup-loading')?.remove();},fail
 };
 window.addEventListener('error',event=>{
  if(finished)return;
  if(event.target?.tagName==='SCRIPT')fail('Не удалось загрузить компонент интерфейса. Повторите запуск.');
  else if(event.error)fail(event.error);
 },true);
 function paint(){
  if(!document.body||(!finished&&!document.getElementById('startup-loading'))){setTimeout(paint,10);return;}
  const retry=document.getElementById('startup-retry');if(retry)retry.onclick=()=>location.reload();
  // WebKit can suspend animation frames in a hidden native window. Resolve
  // layout without waiting for rAF; native background uses this same color.
  document.getElementById('startup-loading')?.getBoundingClientRect();
  setTimeout(()=>{try{Promise.resolve(invoke('window_ready',{dark:root.dataset.startupTheme==='dark',zoom})).catch(()=>{});}catch(_){};},0);
 }
 setTimeout(paint,0);
})();
