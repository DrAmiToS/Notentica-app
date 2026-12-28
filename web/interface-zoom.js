// WebView page zoom multiplies OS scaling; never change note fonts or HTML.
const key='notentica-interface-zoom-v1';
const stops=[75,80,90,100,110,125,150,175,200];
export function createInterfaceZoom(invoke,editor){
 let value=100,applied=100,queue=Promise.resolve();
 try{const saved=Number(localStorage.getItem(key));if(stops.includes(saved))value=saved;}catch(_){}
 const select=document.getElementById('interface-zoom'),minus=document.getElementById('zoom-minus'),plus=document.getElementById('zoom-plus'),reset=document.getElementById('zoom-reset'),error=document.getElementById('zoom-error');
 function render(){select.value=String(value);minus.disabled=value===stops[0];plus.disabled=value===stops.at(-1);reset.disabled=value===100;document.documentElement.dataset.interfaceZoom=String(value);}
 function set(next){
  if(!stops.includes(next))return;value=next;render();
  queue=queue.then(async()=>{
   try{await invoke('window_zoom',{percent:next});applied=next;
    try{localStorage.setItem(key,String(next));error.textContent='';}catch(_){error.textContent='Масштаб применён, но не удалось сохранить настройку.';}
   }catch(e){if(value===next){value=applied;render();}error.textContent='Не удалось изменить масштаб: '+(e.message||String(e));}
   error.hidden=!error.textContent;
  });
 }
 const step=delta=>set(stops[Math.max(0,Math.min(stops.length-1,stops.indexOf(value)+delta))]);
 select.onchange=()=>set(Number(select.value));minus.onclick=()=>step(-1);plus.onclick=()=>step(1);reset.onclick=()=>set(100);
 function hotkey(e){
  if(!(e.ctrlKey||e.metaKey)||e.altKey)return;
  let action;if(e.key==='+'||e.key==='='||e.code==='NumpadAdd')action=()=>step(1);
  else if(e.key==='-'||e.code==='NumpadSubtract')action=()=>step(-1);
  else if(e.key==='0'||e.code==='Digit0'||e.code==='Numpad0')action=()=>set(100);
  if(action){e.preventDefault();e.stopImmediatePropagation();action();}
 }
 for(const doc of [document,editor.doc])doc.addEventListener('keydown',hotkey,true);
 set(value);
 return {set,settled:()=>queue};
}
