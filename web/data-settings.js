export function createDataSettings({invoke,runAction,resetWorkspace,getBusy,setStatus,onMaintenance=()=>{}}){
 const $=id=>document.getElementById(id);let restoreTicket=null,maintenance=false;
 async function refresh(){
  const state=await invoke('library_status');$('storage-path').textContent=state.directory;$('backup-path').textContent=state.backup_directory;
  $('auto-backup').checked=state.automatic;$('last-backup').textContent=state.last_backup?'Последняя копия: '+state.last_backup:'';return state;
 }
 function confirm(title,description){
  return new Promise(resolve=>{
   const dialog=$('data-confirm-dialog');$('data-confirm-title').textContent=title;$('data-confirm-description').textContent=description;
   const done=value=>{dialog.close();resolve(value);};$('data-confirm-ok').onclick=()=>done(true);$('data-confirm-cancel').onclick=()=>done(false);
   dialog.oncancel=e=>{e.preventDefault();done(false);};dialog.showModal();$('data-confirm-cancel').focus();
  });
 }
 $('auto-backup').onchange=()=>runAction(async()=>{try{await invoke('set_automatic_backups',{enabled:$('auto-backup').checked});}finally{await refresh();}});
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
  try{const created=await invoke('automatic_backup');$('backup-warning').hidden=true;await onMaintenance(!!created);}
  catch(e){$('backup-warning').textContent='Автоматическая копия не создана: '+String(e);$('backup-warning').hidden=false;}
  finally{maintenance=false;}
 }
 setInterval(automatic,10*60*1000);
 return {refresh,automatic,confirm};
}
