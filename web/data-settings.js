export function createDataSettings({invoke,progress,runAction,resetWorkspace,purgeNotes,refreshRows,getBusy,setStatus,onMaintenance=()=>{}}){
 const $=id=>document.getElementById(id);let restoreTicket=null,maintenance=false;
 const counters=['history','trash','interval'].map(key=>$('keep-'+key));
 const days=new Intl.PluralRules('ru');
 const unit=value=>({one:'день',few:'дня'})[days.select(value)]||'дней';
 let lastInterval=1;
 function syncCounters(){
  const [history,trash,interval]=counters;
  const off=history.valueAsNumber===0&&trash.valueAsNumber===0;
  if(!interval.disabled&&interval.validity.valid)lastInterval=interval.valueAsNumber;
  if(off)interval.value=lastInterval;
  interval.disabled=off;
  interval.closest('.retention-row').classList.toggle('inactive',off);
  for(const input of counters){
   const value=input.valueAsNumber;
   input.previousElementSibling.disabled=input.disabled||value<=Number(input.min);
   input.nextElementSibling.disabled=input.disabled||value>=Number(input.max);
   $(input.id+'-unit').textContent=unit(value);
  }
 }
 function changed(){syncCounters();$('keep-status').textContent='';}
 for(const input of counters){
  input.oninput=changed;
  input.previousElementSibling.onclick=()=>{input.stepDown();changed();};
  input.nextElementSibling.onclick=()=>{input.stepUp();changed();};
 }
 let previous=null,usageRequest=0;
 const amounts=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
 function formatBytes(bytes){
  let n=bytes,unit=0;
  while(n>=1024&&unit<4){n/=1024;unit++;}
  return amounts.format(n)+' '+['Б','КиБ','МиБ','ГиБ','ТиБ'][unit];
 }
 async function usage(){
  if(!$('settings-dialog').open||$('data-settings').hidden)return;
  const request=++usageRequest,keys=['active','trash','history'];
  try{
   const sizes=await invoke('storage_usage');
   if(request!==usageRequest)return;
   for(const key of keys)$('usage-'+key).textContent=formatBytes(sizes[key]);
   $('usage-error').hidden=true;
  }catch{
   if(request!==usageRequest)return;
   for(const key of keys)$('usage-'+key).textContent='—';
   $('usage-error').hidden=false;
  }
 }
 async function refresh(){
  previous=null;
  void usage();
  const [policy,state]=await Promise.all([invoke('retention_get'),invoke('library_status')]);
  for(const key of ['history','trash','interval'])$('keep-'+key).value=policy[key];
  previous=policy;lastInterval=policy.interval;syncCounters();
  $('keep-status').textContent='';
  displayBackups(state);return state;
 }
 function displayBackups(state){
  $('storage-path').textContent=state.directory;$('backup-path').textContent=state.backup_directory;
  $('auto-backup').checked=state.automatic;
  $('open-backups').disabled=!state.backup_directory;
  const last=state.last_backup;
  $('last-backup').textContent=last?.time?'Последняя автокопия '+new Date(last.time*1000).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'})+' · '+formatBytes(last.size):'';
 }
 function confirm(title,description,okLabel="Продолжить"){
  return new Promise(resolve=>{
   const dialog=$('data-confirm-dialog');$('data-confirm-ok').textContent=okLabel;$('data-confirm-title').textContent=title;$('data-confirm-description').textContent=description;
   const done=value=>{dialog.close();resolve(value);};$('data-confirm-ok').onclick=()=>done(true);$('data-confirm-cancel').onclick=()=>done(false);
   dialog.oncancel=e=>{e.preventDefault();done(false);};dialog.showModal();$('data-confirm-cancel').focus();
  });
 }
 $('keep-save').onclick=async()=>{
  if(!previous||getBusy())return;
  const policy={};
  for(const key of ['history','trash','interval']){
   const input=$('keep-'+key);if(!input.reportValidity())return;policy[key]=input.valueAsNumber;
  }
  const args={policy,previous};
  const shorter=key=>policy[key]>0&&(!previous[key]||policy[key]<previous[key]);
  const immediate=shorter('history')||shorter('trash');
  const save=async p=>{
   const plan=args.preview;
   const remove=plan&&(plan.notes||plan.versions);
   if(p){p.finishing();p.update(remove?'Создаём страховочную копию и удаляем старые данные…':'Сохраняем расписание…');}
   const result=await invoke('retention_change',args);
   if(result?.at)throw Error('Повторите проверку сроков хранения.');
   previous=policy;
   $('keep-status').textContent=remove?'Удалено заметок: '+plan.notes+'. Версий истории: '+plan.versions+'.':
    plan?'Расписание сохранено. Устаревших данных нет.':'Расписание сохранено';
   if(p)p.update('Обновляем показатели хранилища…');
   if(remove)await refreshRows();
   if(plan)await usage();
  };
  if(!immediate){await runAction(()=>save());return;}
  await runAction(()=>progress('Проверка сроков хранения',async p=>{
   p.update('Проверяем даты заметок и версий…');
   const plan=await invoke('retention_change',args);
   p.check();
   if(!plan?.at)throw Error('Не удалось получить список для очистки.');
   args.preview=plan;
  }));
  if(!args.preview)return;
  const {notes,versions}=args.preview;
  const limits=[];
  if(shorter('history'))limits.push('история — '+policy.history+' '+unit(policy.history));
  if(shorter('trash'))limits.push('корзина — '+policy.trash+' '+unit(policy.trash));
  const message='Новые сроки: '+limits.join(', ')+'. '+(notes||versions?
   'Будет удалено заметок из корзины: '+notes+'. Версий истории: '+versions+'. Перед удалением создадим страховочную копию.':
   'Сейчас удалять нечего. Дальше очистка будет выполняться по расписанию.');
  if(!await confirm('Применить сроки хранения?',message,notes||versions?'Сохранить и очистить':'Сохранить'))return;
  await runAction(()=>progress('Сроки хранения',save));
 };
 $('clear-history').onclick=async()=>{
  if(await confirm('Очистить всю историю?','Будут удалены предыдущие версии всех заметок, включая корзину. Оригиналы импорта сохранятся. Перед удалением будет создана копия.'))
   await runAction(async()=>{await invoke('clear_history');await usage();$('keep-status').textContent='История очищена';});
 };
 $('clear-trash').onclick=async()=>{await purgeNotes();await usage();};
 $('auto-backup').onchange=()=>runAction(async()=>{try{await invoke('set_automatic_backups',{enabled:$('auto-backup').checked});}finally{await refresh();}});
 $('open-backups').onclick=()=>runAction(()=>invoke('open_backup_directory'));
 $('backup-directory').onclick=()=>runAction(async()=>{await invoke('choose_backup_directory');await refresh();});
 $('storage-move').onclick=async()=>{
  if(getBusy()||!await confirm('Перенести хранилище?','Выберите пустую папку. Все заметки и история будут скопированы туда; исходная база сохранится. Приложение будет использовать новую папку.'))return;
  await runAction(async()=>{const result=await invoke('relocate_storage');if(result){await resetWorkspace();await refresh();setStatus('Хранилище перенесено. Исходная база сохранена.');}});
 };
 $('restore-backup').onclick=()=>runAction(async()=>{
  const preview=await invoke('prepare_restore');if(!preview)return;
  restoreTicket=preview.ticket;$('restore-backup-error').textContent='';
  $('restore-backup-summary').textContent=`${preview.name}\nЗаметок: ${preview.notes}. В корзине: ${preview.trash}. Папок: ${preview.folders}. Версий: ${preview.revisions}.`;
  $('restore-backup-dialog').showModal();$('restore-backup-cancel').focus();
 });
 async function cancel(){if(getBusy())return;restoreTicket=null;$('restore-backup-dialog').close();await invoke('cancel_restore').catch(()=>{});}
 $('restore-backup-cancel').onclick=cancel;$('restore-backup-dialog').oncancel=e=>{e.preventDefault();cancel();};
 $('restore-backup-confirm').onclick=()=>runAction(async()=>{
  if(!restoreTicket)return;const safety=await invoke('confirm_restore',{ticket:restoreTicket});restoreTicket=null;
  $('restore-backup-dialog').close();$('settings-dialog').close();await resetWorkspace();setStatus('Копия восстановлена. Предыдущие данные сохранены: '+safety);
 });
 async function automatic(){
  if(maintenance||getBusy())return;maintenance=true;
  try{const created=await invoke('automatic_backup');const cleaned=await invoke('cleanup_due');if((created||cleaned?.backup)&&$('settings-dialog').open)displayBackups(await invoke('library_status'));if(cleaned===true||cleaned?.backup){await refreshRows();await usage();}$('backup-warning').hidden=true;await onMaintenance(!!created);}
  catch(e){$('backup-warning').textContent='Ошибка автоматического обслуживания: '+String(e);$('backup-warning').hidden=false;}
  finally{maintenance=false;}
 }
 setInterval(automatic,10*60*1000);
 return {refresh,automatic,confirm,usage};
}
