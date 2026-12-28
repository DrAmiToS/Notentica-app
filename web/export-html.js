import {sanitize} from './tiny-editor.js';
export function exportHtml(html){
 const template=document.createElement('template');template.innerHTML=sanitize(html);
 // No remote URL becomes an image src. The standalone document has CSP too.
 for(const img of template.content.querySelectorAll('img')){
  const src=img.getAttribute('src')||'';
  if(/^data:image\/(png|jpeg|gif|webp);base64,/i.test(src))continue;
  const box=document.createElement('span');box.className='external-resource';
  box.textContent='Внешнее изображение'+(img.alt?' — '+img.alt:'')+' (не сохранено локально)';img.replaceWith(box);
 }
 for(const a of template.content.querySelectorAll('a[href]')){
  const href=a.getAttribute('href');if(href.startsWith('#'))continue;
  try{const url=new URL(href);if(!['http:','https:','mailto:'].includes(url.protocol))a.removeAttribute('href');}
  catch(_){a.removeAttribute('href');}
 }
 template.content.querySelectorAll('[data-nt-ui]').forEach(n=>n.remove());
 for(const li of template.content.querySelectorAll('ul[data-notentica-checklist="true"]>li')){
  const box=document.createElement('input');box.type='checkbox';box.setAttribute('disabled','');
  if(li.getAttribute('data-notentica-checked')==='true')box.setAttribute('checked','');
  box.setAttribute('aria-label',box.hasAttribute('checked')?'Выполнено':'Не выполнено');li.prepend(box);
 }
 return template.innerHTML;
}
