import {tidyWhitespace} from './whitespace.js';
import {sanitize} from './editor.js';

// Work on an inert fragment, never on the editable document or its Undo DOM.
export function cleanFormatting(html,options){
 const template=document.createElement('template');template.innerHTML=sanitize(html);
 const borderColors=['border-color','border-top-color','border-right-color','border-bottom-color','border-left-color','border-inline-color','border-inline-start-color','border-inline-end-color','border-block-color','border-block-start-color','border-block-end-color'];
 for(let node of template.content.querySelectorAll('*')){
  if(options.background&&node.tagName==='MARK'){
   const span=document.createElement('span');for(const attr of node.attributes)span.setAttribute(attr.name,attr.value);span.append(...node.childNodes);node.replaceWith(span);node=span;
  }
  const style=node.style;
  if(options.text){style.removeProperty('color');node.removeAttribute('color');style.removeProperty('-webkit-text-fill-color');}
  if(options.background){
   for(const name of Array.from(style))if(name==='background'||name.startsWith('background-'))style.removeProperty(name);
   node.removeAttribute('bgcolor');
  }
  if(options.borders){
   const physical=borderColors.slice(0,5).some(name=>style.getPropertyValue(name))||node.hasAttribute('bordercolor');
   const logical=borderColors.slice(5).filter(name=>style.getPropertyValue(name));
   for(const name of borderColors)style.removeProperty(name);
   if(physical)style.setProperty('border-color','var(--notentica-border-color, #cbd6e5)');
   for(const name of logical)style.setProperty(name,'var(--notentica-border-color, #cbd6e5)');
   if(style.getPropertyValue('outline-color'))style.setProperty('outline-color','var(--notentica-border-color, #cbd6e5)');
   node.removeAttribute('bordercolor');
  }
  if(options.fonts){style.removeProperty('font-family');node.removeAttribute('face');}
  if(options.sizes){for(const name of ['font-size','line-height','letter-spacing','word-spacing'])style.removeProperty(name);node.removeAttribute('size');}
  if(!node.getAttribute('style')?.trim())node.removeAttribute('style');
 }
 if(options.lines||options.spaces)tidyWhitespace(template.content,options);
 return template.innerHTML;
}
