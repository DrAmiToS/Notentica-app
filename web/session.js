// Session metadata only: never store note HTML, titles or undo history here.
export function createSession(capture){
 let key=null,enabled=false,timer=null,failed=false;
 function flush(){
  clearTimeout(timer);if(!enabled||!key)return;
  try{localStorage.setItem(key,JSON.stringify({version:1,...capture()}));failed=false;}
  catch(_){if(!failed){failed=true;document.getElementById('status').textContent='Не удалось запомнить вкладки. Содержимое заметок сохраняется отдельно.';}}
 }
 return {
  connect(directory){clearTimeout(timer);enabled=false;key='notentica-session-v1:'+directory;
   try{const state=JSON.parse(localStorage.getItem(key));if(state?.version!==1||!Array.isArray(state.tabs))return null;
    return {tabs:[...new Set(state.tabs.filter(n=>Number.isSafeInteger(n)&&n>0))].slice(0,1000),active:Number.isSafeInteger(state.active)?state.active:null,folder:state.folder==='trash'||Number.isSafeInteger(state.folder)?state.folder:null,search:typeof state.search==='string'?state.search.slice(0,4096):'',scroll:Array.isArray(state.scroll)?state.scroll.filter(v=>Array.isArray(v)&&Number.isSafeInteger(v[0])&&Number.isFinite(v[1])&&v[1]>=0&&v[1]<1e9).slice(0,1000):[]};
   }catch(_){return null;}
  },
  activate(){enabled=true;flush();},
  schedule(){if(!enabled)return;clearTimeout(timer);timer=setTimeout(flush,200);},
  clear(){clearTimeout(timer);enabled=false;if(key)try{localStorage.removeItem(key);}catch(_){}},
  flush
 };
}
