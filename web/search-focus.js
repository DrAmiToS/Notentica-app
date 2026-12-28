// Search navigation is presentation only: ranges, scrolling, and temporary
// disclosure state. It must not move the editing caret or enter saved HTML.
const separated=new Set(['P','DIV','BR','LI','H1','H2','H3','TR','TD','PRE']);
export const searchStyle=`::highlight(nt-search-hit){background-color:#ffe28a;color:#20242a;text-decoration:underline;text-decoration-color:#ac7516}html.dark ::highlight(nt-search-hit){background-color:#805f22;color:#fff8df;text-decoration-color:#f1ce7b}`;
export function stripSearchDisclosure(root){for(const node of root.querySelectorAll('[data-nt-search-open]')){node.removeAttribute('open');node.removeAttribute('data-nt-search-open');}}
function findRange(doc,query){
 const parts=[],nodes=[];let size=0;
 function visit(node){
  if(node.nodeType===3){const text=node.data.toLowerCase();nodes.push({node,start:size,end:size+text.length});parts.push(text);size+=text.length;}
  else if(node.nodeType===1&&!node.matches('[data-nt-ui],[data-nt-image],script,style')){
   for(const child of node.childNodes)visit(child);
   if(separated.has(node.tagName)){parts.push(' ');size++;}
  }
 }
 visit(doc.body);const text=parts.join(''),term=query.trim().toLowerCase();if(!term)return null;
 const endpoint=(offset,end)=>{
  let lo=0,hi=nodes.length;while(lo<hi){const mid=(lo+hi)>>>1;if(end?nodes[mid].end<offset:nodes[mid].end<=offset)lo=mid+1;else hi=mid;}
  return nodes[lo];
 };
 // Unicode lowercasing can expand a character (e.g. İ); map back to UTF-16 DOM offsets.
 function sourceOffset(entry,offset,end){let lower=0,source=0;for(const char of entry.node.data){const next=lower+char.toLowerCase().length;if(offset<next)return end?source+char.length:source;if(offset===next)return source+char.length;lower=next;source+=char.length;}return source;}
 for(let at=text.indexOf(term);at!==-1;at=text.indexOf(term,at+Math.max(1,term.length))){
  const a=endpoint(at,false),b=endpoint(at+term.length,true);if(!a||!b)continue;
  const element=a.node.parentElement;
  let hidden=false;for(let ancestor=element;ancestor&&ancestor!==doc.body;ancestor=ancestor.parentElement){const style=doc.defaultView.getComputedStyle(ancestor);if(ancestor.hidden||style.display==='none'||style.visibility==='hidden'){hidden=true;break;}}if(hidden)continue;
  const range=doc.createRange();range.setStart(a.node,sourceOffset(a,Math.max(0,at-a.start),false));range.setEnd(b.node,sourceOffset(b,at+term.length-b.start,true));
  return range;
 }
 return null;
}
export function createSearchFocus(editor){
 const doc=editor.doc,view=doc.defaultView;let ticket=0,animation=null;
 function clear(){ticket++;view.CSS?.highlights?.delete('nt-search-hit');animation?.cancel();animation=null;}
 function reset(){clear();editor.tiny.undoManager.ignore(()=>stripSearchDisclosure(doc.body));}
 function cancelPending(){ticket++;}
 doc.addEventListener('beforeinput',clear,true);doc.addEventListener('input',clear,true);
 doc.addEventListener('wheel',cancelPending,{passive:true,capture:true});doc.addEventListener('touchstart',cancelPending,{passive:true,capture:true});doc.addEventListener('keydown',cancelPending,true);
 editor.tiny.on('SetContent Undo Redo',clear);
 // A user click takes ownership of a temporarily opened disclosure.
 doc.addEventListener('click',event=>{const summary=event.target.closest?.('summary');summary?.parentElement?.removeAttribute('data-nt-search-open');},true);
 function center(range,container,root=false){
  const box=root?{top:0,left:0}:container.getBoundingClientRect();const rect=range.getClientRects()[0];if(!rect)return;
  const style=root?null:view.getComputedStyle(container);
  if(root||/(auto|scroll)/.test(style.overflowY)){
   const max=container.scrollHeight-container.clientHeight;if(max>1)container.scrollTop=Math.max(0,Math.min(max,container.scrollTop+rect.top+rect.height/2-box.top-(root?0:container.clientTop)-container.clientHeight/2));
  }
  if(!root&&/(auto|scroll)/.test(style.overflowX)){
   const max=container.scrollWidth-container.clientWidth;if(max>1)container.scrollLeft=Math.max(0,Math.min(max,container.scrollLeft+rect.left+rect.width/2-box.left-container.clientLeft-container.clientWidth/2));
  }
 }
 async function reveal(query){
  clear();const request=ticket;const range=findRange(doc,query);if(!range)return false;
  editor.tiny.undoManager.ignore(()=>{
   for(let node=range.startContainer.parentElement;node&&node!==doc.body;node=node.parentElement)if(node.tagName==='DETAILS'&&!node.open){node.setAttribute('data-nt-search-open','');node.open=true;}
  });
  const images=[...doc.images].filter(img=>!img.complete&&img.src.startsWith('data:'));
  if(images.length)await Promise.race([Promise.all(images.map(img=>img.decode?.().catch(()=>{}))),new Promise(r=>setTimeout(r,300))]);
  await new Promise(resolve=>requestAnimationFrame(resolve));
  if(request!==ticket||!range.startContainer.isConnected)return false;
  const scroller=doc.scrollingElement;
  for(let node=range.startContainer.parentElement;node&&node!==doc.body&&node!==scroller;node=node.parentElement)center(range,node);
  center(range,scroller,true);
  if(view.CSS?.highlights&&view.Highlight){const highlight=new view.Highlight(range);highlight.priority=100;view.CSS.highlights.set('nt-search-hit',highlight);}
  else animation=range.startContainer.parentElement.animate([{outline:'2px solid #d9a441',backgroundColor:'#ffe28a80'},{outline:'2px solid transparent',backgroundColor:'transparent'}],{duration:5000});
  return true;
 }
 return {reveal,clear,reset};
}
