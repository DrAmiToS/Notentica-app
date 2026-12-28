import {icon} from './icons.js';
export function createContextMenu(){
 const menu=document.getElementById('context-menu');let origin=null;
 function close(focus=false){menu.hidden=true;menu.replaceChildren();if(focus&&origin?.isConnected)origin.focus();}
 function open(items,anchor,point){
  close();origin=anchor;
  for(const item of items){
   if(item.separator){menu.append(document.createElement('hr'));continue;}
   const b=document.createElement('button');b.type='button';b.setAttribute('role','menuitem');b.dataset.menuAction=item.id;b.disabled=!!item.disabled;b.classList.toggle('destructive',!!item.destructive);
   b.innerHTML=icon(item.icon);const text=document.createElement('span');text.textContent=item.label;b.append(text);
   b.onclick=()=>{close();item.action();};menu.append(b);
  }
  menu.hidden=false;menu.style.left='0px';menu.style.top='0px';
  const rect=anchor.getBoundingClientRect();const x=point?.x??rect.left,y=point?.y??rect.bottom;
  menu.style.left=Math.max(8,Math.min(x,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(y,innerHeight-menu.offsetHeight-8))+'px';
  menu.querySelector('button:not(:disabled)')?.focus();
 }
 menu.addEventListener('keydown',e=>{
  const buttons=[...menu.querySelectorAll('button:not(:disabled)')],index=buttons.indexOf(document.activeElement);
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true);}
  else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[next]?.focus();}
  else if(e.key==='Tab')close(true);
 });
 document.addEventListener('pointerdown',e=>{if(!menu.hidden&&!menu.contains(e.target))close();},true);
 window.addEventListener('resize',()=>close());window.addEventListener('blur',()=>close());
 return {open,close};
}
