import {marked} from './marked.js';
import {sanitize} from './editor.js';
import {createHistoryPreview} from './history-preview.js';

export function createSourceDialog(editor,{save}){
 const $=id=>document.getElementById(id),dialog=$('html-dialog'),source=$('html-source'),format=$('source-format'),apply=$('html-insert');
 const preview=createHistoryPreview($('source-preview'),{externalPlaceholders:true});
 let mode='insert',timer,applied=false,saving=false,converted='',valid=false;
 function conversion(){
  const text=source.value;
  if(new TextEncoder().encode(text).length>32*1024*1024)throw Error('Текст превышает лимит 32 МиБ.');
  const html=format.value==='markdown'?marked.parse(text,{gfm:true,breaks:false,async:false}):text;
  return editor.normalizeHtml(sanitize(html));
 }
 function refresh(){
  clearTimeout(timer);if(!dialog.open||applied)return;
  try{converted=conversion();preview(converted);valid=true;$('source-error').textContent='';}
  catch(e){valid=false;preview('');$('source-error').textContent=e.message||String(e);}
  apply.disabled=!valid;
 }
 function open(kind){
  if(editor.readOnly)return;
  mode=kind;applied=false;saving=false;valid=false;editor.captureRange();
  source.value=kind==='edit'?editor.serialize():'';source.readOnly=false;format.value='html';format.disabled=false;
  $('source-format-row').hidden=kind==='edit';$('source-url').hidden=kind==='edit';$('source-url').disabled=false;$('source-url').value='';
  $('source-dialog-title').textContent=kind==='edit'?'HTML-код заметки':'Вставить данные';
  apply.textContent=kind==='edit'?'Применить изменения':'Вставить в заметку';$('source-cancel').textContent='Отмена';$('source-cancel').disabled=false;
  $('source-error').textContent='';dialog.showModal();refresh();requestAnimationFrame(()=>{if(dialog.open)source.focus();});
 }
 async function commit(){
  if(saving)return;
  if(!applied){refresh();if(!valid)return;}
  saving=true;apply.disabled=true;$('source-cancel').disabled=true;
  source.readOnly=true;format.disabled=true;$('source-url').disabled=true;
  try{
   if(!applied){
    if(mode==='edit')editor.replaceHtml(converted);else editor.insertHtml(converted,$('source-url').value.trim());
    applied=true;
   }
   await save();dialog.close();
  }catch(e){
   $('source-error').textContent=(applied?'Изменения уже в редакторе, но сохранить их не удалось. Повторите сохранение. ':'Не удалось применить изменения. ')+(e.message||String(e));
   apply.textContent=applied?'Повторить сохранение':(mode==='edit'?'Применить изменения':'Вставить в заметку');
   $('source-cancel').textContent=applied?'Закрыть':'Отмена';
   source.readOnly=applied;format.disabled=applied;$('source-url').disabled=applied;
  }finally{saving=false;apply.disabled=false;$('source-cancel').disabled=false;}
 }
 source.addEventListener('input',()=>{clearTimeout(timer);apply.disabled=true;timer=setTimeout(refresh,180);});
 format.addEventListener('change',refresh);
 apply.onclick=commit;$('source-cancel').onclick=()=>dialog.close();
 dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
 dialog.addEventListener('close',()=>clearTimeout(timer));
 dialog.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&(e.key==='Enter'||e.key.toLowerCase()==='s')){e.preventDefault();e.stopPropagation();commit();}});
 return {open};
}
