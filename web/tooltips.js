// Native title bubbles cannot follow application themes. Preserve iframe
// accessible names and let TinyMCE own its tooltips; style both in CSS.
export function installTooltips(){
 const tip=document.createElement('div');tip.id='app-tooltip';tip.role='tooltip';tip.hidden=true;document.body.append(tip);
 let target=null,timer=null,previousDescription=null;
 function hide(){clearTimeout(timer);tip.hidden=true;if(target){if(previousDescription===null)target.removeAttribute('aria-describedby');else target.setAttribute('aria-describedby',previousDescription);}target=null;}
 function convert(root){
  const nodes=[...(root.matches?.('[title]')?[root]:[]),...(root.querySelectorAll?.('[title]')||[])];
  for(const node of nodes){if(node.tagName==='IFRAME'||node.closest('.tox'))continue;const text=node.getAttribute('title');if(text)node.dataset.tooltip=text;else delete node.dataset.tooltip;node.removeAttribute('title');}
 }
 function show(node){
  if(node===target)return;hide();if(!node?.dataset.tooltip)return;
  target=node;previousDescription=node.getAttribute('aria-describedby');
  const label=node.dataset.tooltipLabel==='self'?node:node.dataset.tooltipLabel?node.querySelector(node.dataset.tooltipLabel):null;
  const clipped=label&&(label.scrollWidth>label.clientWidth+1||label.scrollHeight>label.clientHeight+1);
  timer=setTimeout(()=>{
   if(!node.isConnected||node.closest('[inert]')||!node.getClientRects().length){hide();return;}
   // A tooltip inside an open dialog must live in that dialog's top layer.
   (node.closest('dialog[open]')||document.body).append(tip);
   tip.textContent=node.dataset.tooltip;tip.hidden=false;
   const r=node.getBoundingClientRect(),width=tip.offsetWidth,height=tip.offsetHeight;
   tip.style.left=Math.max(8,Math.min(innerWidth-width-8,r.left+(r.width-width)/2))+'px';
   tip.style.top=(r.bottom+height+14<innerHeight?r.bottom+7:Math.max(8,r.top-height-7))+'px';
   node.setAttribute('aria-describedby',[previousDescription,tip.id].filter(Boolean).join(' '));
  },clipped?0:450);
 }
 convert(document.body);
 new MutationObserver(changes=>{
  for(const change of changes){if(change.type==='attributes'&&change.target.hasAttribute('title'))convert(change.target);for(const node of change.addedNodes)if(node.nodeType===1&&node!==tip)convert(node);}
  if(target&&!target.isConnected)hide();
 }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['title']});
 document.addEventListener('pointerover',e=>show(e.target.closest('[data-tooltip]')));
 document.addEventListener('pointerout',e=>{if(target&&!target.contains(e.relatedTarget))hide();});
 document.addEventListener('focusin',e=>show(e.target.closest('[data-tooltip]')));
 document.addEventListener('focusout',()=>hide());
 document.addEventListener('pointerdown',()=>hide(),true);
 document.addEventListener('keydown',e=>{if(e.key==='Escape')hide();},true);
 document.addEventListener('scroll',()=>hide(),true);document.addEventListener('close',()=>hide(),true);
 window.addEventListener('resize',()=>hide());window.addEventListener('blur',()=>hide());
}
