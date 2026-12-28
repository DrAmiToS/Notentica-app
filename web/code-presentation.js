// Painting only: no spans/classes/styles are inserted into the note itself.
export const syntaxStyle=`
::highlight(nt-code-keyword){color:#8546a7}::highlight(nt-code-string){color:#246b38}::highlight(nt-code-number){color:#956018}::highlight(nt-code-comment){color:#68717c}::highlight(nt-code-name){color:#235eab}
html.dark ::highlight(nt-code-keyword){color:#d5a5ef}html.dark ::highlight(nt-code-string){color:#a7d89a}html.dark ::highlight(nt-code-number){color:#e5bc7b}html.dark ::highlight(nt-code-comment){color:#9ba6b3}html.dark ::highlight(nt-code-name){color:#8fbeee}
`;
const categories=['keyword','string','number','comment','name'];
function category(classes,inherited){
 if(/comment|doctag/.test(classes))return 'comment';
 if(/string|regexp|symbol/.test(classes))return 'string';
 if(/number|literal/.test(classes))return 'number';
 if(/keyword|operator|meta/.test(classes))return 'keyword';
 if(/title|built_in|variable|attr|name|selector|type/.test(classes))return 'name';
 return inherited;
}
function snapshot(pre){
 const nodes=[];let text='';
 function visit(node){
  if(node.nodeType===3){nodes.push({node,start:text.length,end:text.length+node.length});text+=node.data;}
  else if(node.nodeType===1&&!node.matches('[data-nt-ui],[data-mce-bogus]')){
   if(node.tagName==='BR')text+='\n';else for(const child of node.childNodes)visit(child);
  }
 }
 visit(pre);return {pre,text,nodes};
}
export function installSyntax(doc){
 const view=doc.defaultView,registry=view?.CSS?.highlights;
 if(!registry||!view.Highlight||typeof Worker==='undefined')return {schedule(){},destroy(){}};
 let worker,timer,deadline,busy=false,pending=false,dead=false,active=[];
 const clear=()=>categories.forEach(c=>registry.delete('nt-code-'+c));
 function stop(){dead=true;clearTimeout(timer);clearTimeout(deadline);worker?.terminate();clear();}
 function paint(htmls){
  const groups=Object.fromEntries(categories.map(c=>[c,new view.Highlight()]));let count=0;
  active.forEach((entry,index)=>{
   if(!entry.pre.isConnected)return;
   const current=snapshot(entry.pre);if(current.text!==entry.text)return;
   function endpoint(offset,end){let lo=0,hi=current.nodes.length;while(lo<hi){const mid=(lo+hi)>>>1;if(end?current.nodes[mid].end<offset:current.nodes[mid].end<=offset)lo=mid+1;else hi=mid;}return current.nodes[lo];}
   const t=doc.createElement('template');t.innerHTML=htmls[index];
   if(t.content.textContent!==entry.text)return;
   let offset=0;
   function walk(node,kind){
    if(node.nodeType===3){
     const start=offset,end=offset+node.length;offset=end;
     if(kind&&count<10000){
      // Tokens may cross imported spans; range endpoints remain in the original DOM.
      const a=endpoint(start,false),b=endpoint(end,true);
      if(a&&b&&end>start){const range=doc.createRange();range.setStart(a.node,Math.max(0,start-a.start));range.setEnd(b.node,Math.min(b.node.length,end-b.start));groups[kind].add(range);count++;}
     }
    }else{const next=node.nodeType===1?category(node.className,kind):kind;for(const child of node.childNodes)walk(child,next);}
   }
   walk(t.content,null);
  });
  for(const c of categories)registry.set('nt-code-'+c,groups[c]);
 }
 function run(){
  if(dead)return;if(busy){pending=true;return;}
  let total=0;active=[];
  for(const pre of doc.querySelectorAll('pre')){
   if(active.length>=30)break;if(pre.textContent.length>21000)continue;const entry=snapshot(pre);
   if(!entry.text||entry.text.length>20000||total+entry.text.length>100000)continue;
   total+=entry.text.length;active.push(entry);
  }
  if(!active.length){clear();return;}
  try{
   if(!worker){worker=new Worker(new URL('./syntax-worker.js',import.meta.url));worker.onerror=()=>stop();worker.onmessage=e=>{
    clearTimeout(deadline);busy=false;if(dead)return;
    try{paint(e.data);}catch(_){stop();return;}
    if(pending){pending=false;schedule();}
   };}
   busy=true;worker.postMessage(active.map(e=>e.text));deadline=setTimeout(stop,2500);
  }catch(_){stop();}
 }
 function schedule(){if(dead)return;clearTimeout(timer);timer=setTimeout(run,180);}
 schedule();return {schedule,destroy:stop};
}
export function installCodeControls(doc){
 // Only transient buttons carry presentation state; nothing is written to PRE.
 const states=new Map();let lastX,lastY;
 const preOf=node=>(node?.nodeType===1?node:node?.parentElement)?.closest?.('pre');
 const selected=()=>preOf(doc.getSelection()?.anchorNode);
 function update(button,state){
  clearDisconnected();
  if(!button.isConnected)return;
  if(state.typing||state.scrolling)button.setAttribute('data-nt-controls-hidden','');
  else{button.removeAttribute('data-nt-controls-hidden');states.delete(button);}
 }
 function clearDisconnected(){for(const [button,state] of states)if(!button.isConnected){clearTimeout(state.timer);states.delete(button);}}
 function stateFor(pre){
  const button=pre?.querySelector('[data-nt-code-button]');if(!button)return [];
  let state=states.get(button);if(!state){state={typing:false,scrolling:false,timer:null};states.set(button,state);}return [button,state];
 }
 function typing(e){
  if(e.target.closest?.('[data-nt-code-button]'))return;
  const [button,state]=stateFor(preOf(e.target)||selected());if(!button)return;
  state.typing=true;update(button,state);
 }
 function scroll(e){
  // Wheel events can scroll the whole note or overscroll a block. Only an
  // actual PRE scroll hides its own button; neighbours stay untouched.
  if(!e.target.matches?.('pre'))return;
  const [button,state]=stateFor(e.target);if(!button)return;
  state.typing=false;state.scrolling=true;clearTimeout(state.timer);update(button,state);
  state.timer=setTimeout(()=>{state.scrolling=false;update(button,state);},700);
 }
 function show(e){
  if(e.type==='mousemove'&&e.screenX===lastX&&e.screenY===lastY)return;
  lastX=e.screenX;lastY=e.screenY;
  for(const [button,state] of states){state.typing=false;state.scrolling=false;clearTimeout(state.timer);update(button,state);}
 }
 const key=e=>{if(['Enter','Backspace','Delete'].includes(e.key)||(!e.ctrlKey&&!e.metaKey&&!e.altKey&&e.key.length===1))typing(e);};
 const leave=()=>{const pre=selected();for(const [button,state] of states)if(!pre||!pre.contains(button)){state.typing=false;update(button,state);}};
 const touch=e=>{if(e.pointerType==='touch')show(e);};
 const handlers=[['scroll',scroll],['beforeinput',typing],['input',typing],['keydown',key],['selectionchange',leave],['mousemove',show],['pointerdown',touch]];
 for(const [event,fn] of handlers)doc.addEventListener(event,fn,{capture:true,passive:true});
 const outer=doc.defaultView?.frameElement?.ownerDocument;
 outer?.addEventListener('mousemove',show,{passive:true});outer?.addEventListener('pointerdown',touch,{passive:true});
 return ()=>{
  for(const [event,fn] of handlers)doc.removeEventListener(event,fn,true);
  outer?.removeEventListener('mousemove',show);outer?.removeEventListener('pointerdown',touch);
  for(const [button,state] of states){clearTimeout(state.timer);button.removeAttribute('data-nt-controls-hidden');}states.clear();
 };
}
