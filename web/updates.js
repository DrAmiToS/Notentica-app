import {marked} from './marked.js';
import DOMPurify from './purify.js';
// Metadata/download polling never changes main.inert or waits for the notes queue.
export function createUpdates({invoke,install,canInstall,clock=()=>Date.now()}){
 const $=id=>document.getElementById(id),dialog=$('update-dialog'),settings=$('settings-dialog');
 const openButtons=[$('update-open'),$('info-update-open')];
 let state=null,enabled=false,poll=null,queued=null,applying=false,lastActivity=0,renderedVersion=null,localError=null,checking=false,checkError=null,returnToSettings=false;
 const activity=()=>{lastActivity=clock();};
 document.addEventListener('pointerdown',activity,true);document.addEventListener('keydown',activity,true);document.addEventListener('wheel',activity,{capture:true,passive:true});
 function render(){
  if(!state)return;
  const available=enabled&&!!state.version;
  const label=state.phase==='downloading'?'Загрузка обновления…':state.ready?'Обновление готово':'Есть обновление';
  for(const button of openButtons){button.hidden=!available;button.querySelector('span:last-child').textContent=label;}
  $('update-version').textContent=state.version?`Версия ${state.version}`:`Текущая версия ${state.current}`;
  $('update-current').textContent=`Установлена версия ${state.current}`;
  if(renderedVersion!==state.version){
   renderedVersion=state.version;
   $('update-notes').innerHTML=DOMPurify.sanitize(marked.parse(state.notes||'Описание изменений отсутствует.',{async:false}),{ALLOWED_TAGS:['h1','h2','h3','h4','p','ul','ol','li','pre','code','blockquote','strong','em','del','br','hr','table','thead','tbody','tr','th','td'],ALLOWED_ATTR:[]});
   $('update-notes').scrollTop=0;
  }
  $('update-error').textContent=localError||state.error||'';
  $('update-progress').hidden=state.phase!=='downloading';$('update-progress').max=state.size||1;$('update-progress').value=state.received||0;
  $('update-message').textContent=applying?'Сохраняем заметки и устанавливаем обновление…':state.phase==='checking'?'Проверяем наличие новой версии…':state.phase==='downloading'?`Загружено ${(state.received/1048576).toFixed(1)} из ${(state.size/1048576).toFixed(1)} МиБ. Можно продолжать работу.`:state.ready?(state.scheduled?'Пакет сохранён. Обновление выполнится после следующей ежедневной копии или при следующем запуске.':'Пакет сохранён. Можно повторить установку.'):'Перед установкой будут сохранены заметки и создана резервная копия.';
  $('update-platform-hint').textContent=state.platform==='linux-x64-deb'?'Linux запросит системное подтверждение прав администратора.':'';
  const working=applying||state.phase==='installing';
  $('update-skip').disabled=!available||working;
  $('update-later').disabled=!available||working||state.phase!=='idle';
  $('update-now').disabled=!available||working||state.phase!=='idle';
  $('update-close').disabled=working;
  $('update-later').textContent=state.ready?'Обновить позже':'Скачать сейчас, обновить позже';
  $('update-check').disabled=!enabled||checking||state.phase!=='idle'||working;
  $('update-check-status').textContent=!enabled?'Автообновление недоступно для этого способа запуска.':checking||state.phase==='checking'?'Проверяем обновления…':checkError?checkError:state.phase==='downloading'?'Загружаем обновление. Подробности — по кнопке рядом.':state.error?(state.version?'Не удалось завершить операцию обновления. Подробности — в окне выпуска.':'Не удалось проверить обновления. Попробуйте ещё раз.'):state.version?`Доступна версия ${state.version}${state.ready?' — готова к установке':''}.`:'Новых обновлений нет (пропущенные версии не показываются).';
 }
 function watch(){clearTimeout(poll);if(enabled)poll=setTimeout(tick,(state?.phase==='checking'||state?.phase==='downloading'||queued)?700:15000);}
 async function refresh(){state=await invoke('update_status');render();return state;}
 async function applyPending(){
  if(!queued||!state?.ready||queued.version!==state.version||applying||!canInstall())return;
  if(queued.automatic && clock()-lastActivity<60000)return;
  const version=queued.version;queued=null;applying=true;render();
  try{await install(version);}catch(e){localError=String(e?.message||e);}
  finally{applying=false;render();}
 }
 async function tick(){try{await refresh();if(state.phase==='idle'&&state.error&&!state.ready)queued=null;await applyPending();}catch(_){/* Offline/backend shutdown must not affect editing. */}finally{watch();}}
 for(const button of openButtons)button.onclick=()=>{
  returnToSettings=settings.open;if(returnToSettings)settings.close();
  render();dialog.showModal();
 };
 const restoreSettings=()=>{if(returnToSettings&&!applying){settings.showModal();($('info-update-open').hidden?$('update-check'):$('info-update-open')).focus();}returnToSettings=false;};
 dialog.addEventListener('close',restoreSettings);
 $('update-close').onclick=()=>dialog.close();dialog.addEventListener('cancel',e=>{if(applying)e.preventDefault();});
 $('update-skip').onclick=async()=>{try{localError=null;queued=null;await invoke('update_skip',{version:state.version});await refresh();dialog.close();}catch(e){localError=String(e);render();}watch();};
 async function download(immediate){
  localError=null;const version=state.version;queued=immediate?{version,automatic:false}:null;
  try{await invoke('update_download',{version});await refresh();if(immediate)await applyPending();else if(state.ready)dialog.close();}
  catch(e){queued=null;localError=String(e);render();}watch();
 }
 $('update-later').onclick=()=>download(false);$('update-now').onclick=()=>download(true);
 $('update-check').onclick=async()=>{
  if(checking)return;checking=true;checkError=null;render();
  try{await invoke('update_check',{force:true});await refresh();}
  catch(e){checkError=String(e?.message||e);}
  finally{checking=false;render();watch();}
 };
 async function start(){
  try{await refresh();enabled=!!state.supported;render();if(!enabled)return;
   if(state.pending_at_startup){queued={version:state.version,automatic:true};await applyPending();}
   await invoke('update_check',{force:true});await refresh();
  }catch(_){enabled=false;for(const button of openButtons)button.hidden=true;$('update-check').disabled=true;render();}
  watch();
 }
 async function maintenance(backupCreated){
  if(!enabled)return;
  try{await refresh();if(backupCreated&&state.ready&&state.scheduled){queued={version:state.version,automatic:true};await applyPending();}await invoke('update_check',{force:false});}catch(_){}watch();
 }
 return {start,maintenance,activity,stop(){enabled=false;clearTimeout(poll);dialog.removeEventListener('close',restoreSettings);document.removeEventListener('pointerdown',activity,true);document.removeEventListener('keydown',activity,true);document.removeEventListener('wheel',activity,true);}};
}
