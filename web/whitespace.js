import {sanitize} from './editor.js';
const blank=/^[\t\r\n \u00a0]*$/;
const blocks=new Set('P DIV SECTION ARTICLE HEADER FOOTER BLOCKQUOTE H1 H2 H3 H4 H5 H6 LI UL OL TABLE THEAD TBODY TFOOT TR TD TH DL DT DD HR'.split(' '));
function protectedNode(node){
 if(node.nodeType!==1)return false;
 return ['PRE','CODE','KBD','SAMP','TEXTAREA'].includes(node.tagName)||node.getAttribute('xml:space')==='preserve'||!!node.style.whiteSpace&&!['normal','nowrap'].includes(node.style.whiteSpace);
}
function identity(node){return node.hasAttribute('id')||node.hasAttribute('name');}
function emptyParagraph(node){
 if(node.nodeType!==1||!['P','DIV'].includes(node.tagName)||protectedNode(node))return false;
 const allowed=new Set('P DIV SPAN B STRONG I EM U S SMALL FONT BR'.split(' '));
 for(const el of [node,...node.querySelectorAll('*')]){
  if(!allowed.has(el.tagName)||identity(el)||protectedNode(el))return false;
  if(Array.from(el.style).some(p=>/^(background|border|outline|box-shadow|width|height|min-|max-|padding|display)/.test(p)))return false;
 }
 return blank.test(node.textContent);
}
export function tidyWhitespace(root,{lines=false,spaces=false}={}){
 const counts={lines:0,spaces:0};
 const state=limit=>({space:false,changedRun:false,breaks:0,limit});
 function walk(node,flow){
  if(node.nodeType===3){
   if(!blank.test(node.data))flow.breaks=0;
   if(spaces){
    let output='';for(const char of node.data){
     if(char===' '||char==='\u00a0'){
      if(flow.space){if(!flow.changedRun){counts.spaces++;flow.changedRun=true;}continue;}
      flow.space=true;
     }else{flow.space=false;flow.changedRun=false;}
     output+=char;
    }
    if(output!==node.data)node.data=output;
   }
   return;
  }
  if(node.nodeType!==1&&node.nodeType!==11)return;
  if(protectedNode(node)){flow.space=false;flow.changedRun=false;flow.breaks=0;return;}
  if(node.nodeType===1&&node.tagName==='BR'){
   if(lines&&flow.breaks>=flow.limit&&!identity(node)){node.remove();counts.lines++;}
   else flow.breaks++;
   flow.space=false;flow.changedRun=false;return;
  }
  if(node.nodeType===1&&['IMG','HR','SVG','VIDEO','AUDIO'].includes(node.tagName)){flow.space=false;flow.changedRun=false;flow.breaks=0;return;}
  const block=node.nodeType===11||blocks.has(node.tagName);
  const next=block?state(emptyParagraph(node)?1:2):flow;
  for(const child of [...node.childNodes])walk(child,next);
  if(lines){
   let previousBlank=false;
   for(const child of [...node.childNodes]){
    if(child.nodeType===8||child.nodeType===3&&blank.test(child.data))continue;
    if(emptyParagraph(child)){
     if(previousBlank){child.remove();counts.lines++;}else previousBlank=true;
    }else previousBlank=false;
   }
  }
  if(block){flow.space=false;flow.changedRun=false;flow.breaks=0;}
 }
 walk(root,state(2));return counts;
}
export function inspectWhitespace(html){
 const template=document.createElement('template');template.innerHTML=sanitize(html);
 return tidyWhitespace(template.content,{lines:true,spaces:true});
}
