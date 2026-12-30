const key='notentica-appearance-v1';
export function createAppearance(invoke,editor,initialSystem=null){
 let prefs={theme:'system',accent:'system',resources:false,codeLimit:false,codeLines:20},system=initialSystem||{dark:null,accent:null},pending=null,lastRead=initialSystem?Date.now():0,lastDark=null;
 try{const saved=JSON.parse(localStorage.getItem(key));if(['system','light','dark'].includes(saved?.theme))prefs.theme=saved.theme;if(['system','blue'].includes(saved?.accent))prefs.accent=saved.accent;if(typeof saved?.resources==='boolean')prefs.resources=saved.resources;if(typeof saved?.codeLimit==='boolean')prefs.codeLimit=saved.codeLimit;if(Number.isSafeInteger(saved?.codeLines)&&saved.codeLines>=1)prefs.codeLines=saved.codeLines;}catch(_){}
 const media=matchMedia('(prefers-color-scheme: dark)');
 const mix=(a,b,t)=>a.map((v,i)=>Math.round(v*(1-t)+b[i]*t));
 const rgb=c=>`rgb(${c.join(',')})`;
 const lum=c=>c.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
 const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
 function apply(){
  const dark=prefs.theme==='system'?(system.dark??media.matches):prefs.theme==='dark';
  const native=Array.isArray(system.accent)&&system.accent.length===3&&system.accent.every(v=>Number.isInteger(v)&&v>=0&&v<=255);
  const base=prefs.accent==='system'&&native?system.accent:[55,100,155];
  const background=dark?[37,42,50]:[255,255,255],tint=mix(background,base,dark?.23:.12);
  let ink=base;for(let i=0;i<30&&Math.min(contrast(ink,background),contrast(ink,tint))<4.5;i++)ink=mix(ink,dark?[255,255,255]:[0,0,0],.08);
  const style=document.body.style;style.setProperty('--accent',rgb(ink));style.setProperty('--accent-fill',rgb(base));style.setProperty('--on-accent',contrast(base,[255,255,255])>=contrast(base,[0,0,0])?'#fff':'#000');style.setProperty('--tint',rgb(tint));
  document.body.dataset.codeLimit=String(prefs.codeLimit);document.body.dataset.codeLines=String(prefs.codeLines);
  editor.doc.documentElement.classList.toggle('limit-code',prefs.codeLimit);editor.doc.documentElement.style.setProperty('--code-lines',prefs.codeLines);
  document.getElementById('code-limit').checked=prefs.codeLimit;document.getElementById('code-lines').value=prefs.codeLines;
  for(const id of ['code-lines','code-lines-minus','code-lines-plus'])document.getElementById(id).disabled=!prefs.codeLimit;
  document.getElementById('code-lines-minus').disabled=!prefs.codeLimit||prefs.codeLines===1;
  document.documentElement.dataset.startupTheme=dark?'dark':'light';
  if(lastDark!==dark){lastDark=dark;Promise.resolve().then(()=>invoke('window_appearance',{dark})).catch(()=>{});}
  document.body.classList.toggle('dark',dark);editor.setTheme(dark?'dark':'light',rgb(ink));window.dispatchEvent(new Event('notentica:appearance'));
  document.getElementById('resources').hidden=!prefs.resources;
  document.getElementById('theme-choice').value=prefs.theme;document.getElementById('accent-choice').value=prefs.accent;document.getElementById('resource-choice').checked=prefs.resources;
  document.getElementById('accent-hint').textContent=prefs.accent==='system'&&!native?'Система не передаёт цвет акцента — используется синий.':'Цвет применяется к выделению и кнопкам; контраст текста сохраняется.';
 }
 function save(){try{localStorage.setItem(key,JSON.stringify(prefs));}catch(_){document.getElementById('settings-error').textContent='Не удалось запомнить оформление. В этом сеансе настройки применены.';}apply();}
 async function refresh(force=false){
  if(pending)return pending;if(!force&&Date.now()-lastRead<2000)return;
  lastRead=Date.now();pending=(async()=>{try{system=await invoke('system_appearance');}catch(_){system={dark:null,accent:null};}finally{apply();pending=null;}})();return pending;
 }
 document.getElementById('theme-choice').onchange=e=>{prefs.theme=e.target.value;save();};
 document.getElementById('accent-choice').onchange=e=>{prefs.accent=e.target.value;save();};
 document.getElementById('code-limit').onchange=e=>{prefs.codeLimit=e.target.checked;save();};
 document.getElementById('code-lines').onchange=e=>{const n=Number(e.target.value);if(Number.isSafeInteger(n)&&n>=1)prefs.codeLines=n;save();};
 for(const [id,delta] of [['code-lines-minus',-1],['code-lines-plus',1]])document.getElementById(id).onclick=()=>{const n=prefs.codeLines+delta;if(Number.isSafeInteger(n)&&n>=1){prefs.codeLines=n;save();}};
 document.getElementById('resource-choice').onchange=e=>{prefs.resources=e.target.checked;save();};
 media.addEventListener('change',()=>{system.dark=null;apply();refresh(true);});
 window.addEventListener('focus',()=>refresh());
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
 // Read-only local OS settings; no network and no whole-UI rerender.
 setInterval(()=>{if(!document.hidden&&(prefs.theme==='system'||prefs.accent==='system'))refresh();},30000);
 return {apply,refresh};
}
