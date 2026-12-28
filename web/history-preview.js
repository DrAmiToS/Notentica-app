import {installSyntax} from './code-presentation.js';
import {sanitize,frameStyle} from './editor.js';
import {decorateChecklists} from './block-editing.js';
export function createHistoryPreview(frame,{externalPlaceholders=false}={}){
 function syncTheme(){
  const root=frame.contentDocument?.documentElement;if(!root)return;
  root.classList.toggle('limit-code',document.body.dataset.codeLimit==='true');root.style.setProperty('--code-lines',document.body.dataset.codeLines||20);
  root.classList.toggle('dark',document.body.classList.contains('dark'));
  root.style.setProperty('--link-accent',getComputedStyle(document.body).getPropertyValue('--accent').trim());
 }
 let syntax;frame.addEventListener('load',()=>{syncTheme();syntax?.destroy();syntax=installSyntax(frame.contentDocument);});
 window.addEventListener('notentica:appearance',syncTheme);
 return html=>{
  syntax?.destroy();syntax=null;
  const preview=document.createElement('template');preview.innerHTML=sanitize(html);
  decorateChecklists({doc:document,readOnly:true},preview.content);
  if(externalPlaceholders)for(const img of preview.content.querySelectorAll('img[data-notentica-remote-src],img[data-src],img[data-lazy-src]')){
   const box=document.createElement('figure');box.className='external-preview';box.textContent='Внешнее изображение'+(img.alt?' — '+img.alt:'')+'. Можно загрузить в заметке по запросу.';img.replaceWith(box);
  }
  preview.content.querySelectorAll('a').forEach(a=>a.removeAttribute('href'));
  const dark=document.body.classList.contains('dark');
  frame.srcdoc=`<!doctype html><html lang="ru" class="${dark?'dark':''}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>${frameStyle}body{padding:20px}pre{padding:12px 16px!important;min-height:0}html.limit-code pre{max-height:calc(var(--code-lines,20)*20.8px + 24px)!important}.external-preview{margin:14px 0;padding:14px;border:1px dashed #8290a3;border-radius:6px;font-size:12px}</style></head><body>${preview.innerHTML}</body></html>`;
 };
}
