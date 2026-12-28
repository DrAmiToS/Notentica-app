import {inspectWhitespace} from './whitespace.js';
import {cleanFormatting} from './formatting.js';
import {HtmlEditor} from './editor.js';

// Computed sRGB colours only. Unsupported colour spaces and complex painting
// are deliberately left alone rather than guessing at the visible background.
function rgba(value){
 const m=value.match(/^rgba?\(([^)]+)\)$/);if(!m)return null;
 const n=m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
 return (n.length===3||n.length===4)&&n.every(Number.isFinite)?[...n.slice(0,3),n[3]??1]:null;
}
const over=(fg,bg)=>fg.slice(0,3).map((v,i)=>v*fg[3]+bg[i]*(1-fg[3]));
const luminance=c=>c.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
export const contrast=(a,b)=>(Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
function fixedInk(bg,target){
 // An authored background keeps a matching, strong foreground. Do not turn
 // white-on-white highlights into theme-white text again on a dark theme.
 const palette=[[39,45,54],[224,229,237]].sort((a,b)=>contrast(b,bg)-contrast(a,bg));
 return contrast(palette[0],bg)>=target?palette[0]:[[0,0,0],[255,255,255]].sort((a,b)=>contrast(b,bg)-contrast(a,bg))[0];
}
function followsTheme(value){return !value||['inherit','unset','revert','revert-layer'].includes(value)||value.startsWith('var(--notentica-text-color');}
function hasPinnedColor(node,body){
 for(let current=node;current&&current!==body.parentElement;current=current.parentElement){
  const value=current.style.color||current.getAttribute('color');
  if(value)return !followsTheme(value);
  if(current.tagName==='A')return false;
 }
 return false;
}
function resetToTheme(node,body){
 node.style.removeProperty('color');node.removeAttribute('color');
 if(!node.getAttribute('style')?.trim())node.removeAttribute('style');
 if(node.tagName==='A')return;
 // Removing a leaf's colour is insufficient when a containing pasted block
 // supplies its own colour. Use the theme variable only in that case, leaving
 // siblings and their deliberate syntax/highlight colours alone.
 for(let parent=node.parentElement;parent&&parent!==body.parentElement;parent=parent.parentElement){
  if(!followsTheme(parent.style.color)||parent.hasAttribute('color')){
   node.style.setProperty('color','var(--notentica-text-color, #272d36)');break;
  }
  if(parent.tagName==='A')break;
 }
}
export function adaptContrast(body,result){
 const win=body.ownerDocument.defaultView;
 for(const e of result.entries){
  if(e.fix){
   if(e.fix.mode==='theme')resetToTheme(e.node,body);
   else e.node.style.setProperty('color',`rgb(${e.fix.color.join(', ')})`,'important');
  }else if((e.fixedBackground||e.skipped)&&win.getComputedStyle(e.node).color!==e.color){
   // Preserve legibility on local backgrounds and avoid recolouring effects
   // which the contrast analyser intentionally does not handle.
   e.node.style.setProperty('color',e.color,'important');
  }
 }
}
export async function inspectContrast(body,cancelled=()=>false){
 const doc=body.ownerDocument,win=doc.defaultView,states=new WeakMap(),entries=[];
 const canvas=rgba(win.getComputedStyle(doc.documentElement).backgroundColor);
 // The editor always supplies an opaque canvas colour for its selected theme.
 if(!canvas||canvas[3]!==1)return {entries,limited:true};
 states.set(body.parentElement,{bg:canvas.slice(0,3),skip:false,fixedBackground:false});
 const walker=doc.createTreeWalker(body,1);let node=body,limited=false;
 while(node){
  const start=performance.now();let count=0;
  while(node&&count++<150&&performance.now()-start<7){
   if(cancelled())return null;
   const parent=states.get(node.parentElement),s=win.getComputedStyle(node);
   const excluded=node.matches('[data-nt-ui],[data-nt-image],.mce-offscreen-selection,script,style,template,button');
   const hidden=s.display==='none'||s.visibility==='hidden'||s.visibility==='collapse';
   const complex=s.backgroundImage!=='none'||Number(s.opacity)<1||s.filter!=='none'||s.mixBlendMode!=='normal'||s.textShadow!=='none'||['absolute','fixed'].includes(s.position)||s.transform!=='none'||s.backgroundClip==='text'||!!node.style.getPropertyValue('-webkit-text-fill-color')||(s.webkitTextStrokeWidth&&parseFloat(s.webkitTextStrokeWidth)>0)||(s.webkitTextFillColor&&s.webkitTextFillColor!==s.color);
   const bg=rgba(s.backgroundColor),skip=!parent||parent.skip||excluded||hidden||complex||!bg;
   if(complex&&!excluded&&!parent?.skip)limited=true;
   const ownBackground=!!node.style.backgroundColor||node.hasAttribute('bgcolor')||node.tagName==='MARK';
   const fixedBackground=bg&&bg[3]>0?(ownBackground||bg[3]<1&&parent?.fixedBackground):!!parent?.fixedBackground;
   const state={bg:skip?parent?.bg:over(bg,parent.bg),skip,fixedBackground};states.set(node,state);
   // Preserve the inherited colour at skipped subtree boundaries too.
   if(skip&&parent&&!parent.skip)entries.push({node,color:s.color,bad:false,fix:null,skipped:true});
   if(!skip&&[...node.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())){
    const fg=rgba(s.color);if(fg&&fg[3]>0){
     const size=parseFloat(s.fontSize),large=size>=24||(size>=18.66&&Number(s.fontWeight)>=700),target=large?3:4.5;
     const bad=contrast(over(fg,state.bg),state.bg)<target;
     const neutral=fg[3]===1&&Math.max(...fg.slice(0,3))-Math.min(...fg.slice(0,3))<=16;
     // Explicit neutral colours (including grey saved by 0.5.5) can be reset
     // on request, without triggering a low-contrast warning by themselves.
     const resetNeutral=!fixedBackground&&neutral&&hasPinnedColor(node,body);
     entries.push({node,color:s.color,bg:state.bg,bad,fixedBackground,fix:bad||resetNeutral?(fixedBackground?{mode:'fixed',color:fixedInk(state.bg,target)}:{mode:'theme'}):null});
    }else if(!fg)limited=true;
   }
   node=walker.nextNode();
  }
  if(node)await new Promise(resolve=>setTimeout(resolve,0));
 }
 return cancelled()?null:{entries,limited};
}

export function createReadability(editor,{getNote,runAction,save}){
 const $=id=>document.getElementById(id),dialog=$('reading-dialog'),dismissed=new Set();
 let timer,epoch=0,viewEpoch=0,reader,ready,snapshot='',adapted=true,lastTheme='',preparedHtml=null,noteId=null,applied=false,saving=false;
 const apply=document.getElementById('reading-apply');
 const defaults={auto:true,text:false,background:false,borders:false,fonts:false,sizes:false,lines:false,spaces:false},preferenceKey='notentica-formatting-v1';
 const optionNodes=Object.fromEntries(Object.keys(defaults).map(key=>[key,$('format-'+key)]));
 let preferences={};try{preferences=JSON.parse(localStorage.getItem(preferenceKey))||{};}catch(_){}
 for(const [key,node] of Object.entries(optionNodes))node.checked=typeof preferences[key]==='boolean'?preferences[key]:defaults[key];
 const options=()=>Object.fromEntries(Object.entries(optionNodes).map(([key,node])=>[key,node.checked]));

 function controls(){
  apply.disabled=saving||(!applied&&(!preparedHtml||editor.readOnly||getNote()?.deleted));
  $('reading-close').disabled=saving;
  $('reading-original').disabled=$('reading-adapted').disabled=saving||applied;
  $('format-options').disabled=$('format-defaults').disabled=saving||applied;
 }
 const theme=()=>document.body.classList.contains('dark')?'dark':'light';
 const key=()=>`${getNote()?.id??''}:${theme()}`;
 function schedule(){
  const ticket=++epoch;clearTimeout(timer);$('readability-hint').hidden=true;
  timer=setTimeout(async()=>{
   if(!getNote()||dismissed.has(key()))return;
   const result=await inspectContrast(editor.body,()=>ticket!==epoch);
   if(result&&ticket===epoch&&getNote()&&!dismissed.has(key()))$('readability-hint').hidden=!result.entries.some(e=>e.bad&&e.fix);
  },650);
 }
 async function show(){
  if(saving||applied)return;
  preparedHtml=null;controls();$('reading-error').textContent='';
  const ticket=++viewEpoch,scroll=reader.doc.scrollingElement.scrollTop;
  $('reading-status').textContent='Подготовка отображения…';
  const choices=options();
  reader.body.style.removeProperty('color');reader.setHtml(adapted?cleanFormatting(snapshot,choices):snapshot);reader.setReadOnly(true);
  reader.setTheme(theme(),getComputedStyle(document.body).getPropertyValue('--accent').trim());
  // Network access is available only in the actual editor, not in this copy.
  for(const record of reader.records.values()){
   record.box.querySelectorAll('button').forEach(b=>b.hidden=true);
   record.label.textContent='Внешнее изображение можно загрузить в редакторе.';
  }
  $('reading-original').setAttribute('aria-pressed',String(!adapted));$('reading-adapted').setAttribute('aria-pressed',String(adapted));
  const result=await inspectContrast(reader.body,()=>ticket!==viewEpoch||!dialog.open);
  if(!result||ticket!==viewEpoch)return;
  const problems=result.entries.filter(e=>e.fix);
  if(adapted){
   if(choices.auto&&problems.length)adaptContrast(reader.body,result);
   preparedHtml=reader.serialize();
   // The document body itself is not part of a stored HTML fragment.
   if(reader.body.style.color){const wrapper=reader.doc.createElement('div');wrapper.style.setProperty('color',reader.body.style.color,'important');preparedHtml=wrapper.outerHTML.replace('</div>',preparedHtml+'</div>');}
   preparedHtml=editor.normalizeHtml(preparedHtml);
   if(preparedHtml===editor.normalizeHtml(snapshot))preparedHtml=null;
  }
  reader.doc.scrollingElement.scrollTop=scroll;controls();
  $('reading-status').textContent=(adapted?preparedHtml?'Предпросмотр готов. Изменения ещё не сохранены.':'Изменения не требуются.':'Исходное оформление.')+(!choices.auto&&adapted&&result.entries.some(e=>e.bad)?' Есть плохо читаемый текст — можно включить адаптацию к теме.':'')+(result.limited?' Сложные фоны и эффекты не исправляются автоматически.':'');
 }
 async function open(){
  if(!getNote())return;
  snapshot=editor.serialize();
  const whitespace=inspectWhitespace(snapshot);for(const key of ['lines','spaces']){const count=$('format-'+key+'-count');count.hidden=!whitespace[key];count.textContent='Найдено: '+whitespace[key];}
  noteId=getNote().id;adapted=true;applied=false;saving=false;preparedHtml=null;apply.textContent='Применить к заметке';$('reading-error').textContent='';controls();dialog.showModal();
  if(!ready){reader=new HtmlEditor($('reading-frame'));ready=reader.init();}
  await ready;reader.doc.scrollingElement.scrollTop=0;await show();
  requestAnimationFrame(()=>{if(dialog.open)$('reading-close').focus();});
 }
 async function commit(){
  if(saving||(!applied&&!preparedHtml))return;
  if(getNote()?.id!==noteId||getNote()?.deleted||editor.readOnly){$('reading-error').textContent='Эту заметку сейчас нельзя изменить.';return;}
  if(!applied&&editor.serialize()!==snapshot){$('reading-error').textContent='Заметка изменилась. Закройте окно и откройте оформление заново.';preparedHtml=null;controls();return;}
  saving=true;controls();
  try{
   if(!applied){editor.replaceHtml(preparedHtml);applied=true;}
   await save();dialog.close();$('status').textContent='Оформление применено. Можно отменить: Ctrl+Z.';
  }catch(e){
   $('reading-error').textContent=(applied?'Изменения уже в редакторе, но сохранить их не удалось. Повторите сохранение. ':'Не удалось применить оформление. ')+(e.message||String(e));
   apply.textContent=applied?'Повторить сохранение':'Применить к заметке';
  }finally{saving=false;controls();}
 }
 apply.onclick=commit;
 dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
 $('readability-dismiss').onclick=()=>{dismissed.add(key());$('readability-hint').hidden=true;};
 $('readability-open').onclick=$('reading-open').onclick=()=>runAction(open);
 $('reading-close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{++viewEpoch;});
 for(const [id,value] of [['reading-original',false],['reading-adapted',true]])$(id).onclick=()=>{adapted=value;show().catch(e=>{$('reading-status').textContent='Не удалось подготовить отображение: '+e.message;});};
 function changeOptions(){
  if(saving||applied)return;
  try{localStorage.setItem(preferenceKey,JSON.stringify(options()));}catch(_){}
  adapted=true;show().catch(e=>{$('reading-status').textContent='Не удалось подготовить отображение: '+e.message;});
 }
 for(const node of Object.values(optionNodes))node.onchange=changeOptions;
 $('format-defaults').onclick=()=>{for(const [key,node] of Object.entries(optionNodes))node.checked=defaults[key];changeOptions();};
 editor.tiny.on('SetContent input change Undo Redo',schedule);
 window.addEventListener('notentica:appearance',()=>{if(lastTheme===theme())return;lastTheme=theme();schedule();if(dialog.open&&reader?.doc&&!applied&&!saving)show().catch(()=>{$('reading-status').textContent='Не удалось обновить отображение.';});});
 return {schedule,open};
}
