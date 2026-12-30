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

// Self-contained download from the current editor, even if the server is offline.
export function downloadDraft(title,html){
 const heading=document.createElement('h1');heading.textContent=title;
 const doc=`<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading.innerHTML}</title>
<style>body{max-width:980px;margin:2em auto;padding:0 20px;font:16px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}pre{white-space:pre-wrap;background:#f1f3f5;padding:12px}img{max-width:100%;height:auto}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:5px}</style>
</head><body>${heading.outerHTML}<article>${exportHtml(html)}</article></body></html>`;
 const link=document.createElement('a');
 link.download=(Array.from(title.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').trim()).slice(0,55).join('')||'Заметка')+' — черновик.html';
 link.href=URL.createObjectURL(new Blob([doc],{type:'text/html;charset=utf-8'}));
 document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}
