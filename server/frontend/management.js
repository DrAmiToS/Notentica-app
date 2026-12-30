(()=>{'use strict';
 const $=id=>document.getElementById(id),api=(...args)=>window.notenticaWebApi(...args);let me=null,update=null,running=false;
 const size=n=>{const units=['Б','КиБ','МиБ','ГиБ'];let i=0;while(n>=1024&&i<3){n/=1024;i++;}return new Intl.NumberFormat('ru',{maximumFractionDigits:1}).format(n)+' '+units[i];};
 async function run(status,fn){if(running)return;running=true;status.textContent='Выполняем…';try{await fn();}catch(e){status.textContent=e.message;}finally{running=false;}}
 function modal(title){const d=document.createElement('dialog');d.className='web-account-dialog';const h=document.createElement('h2');h.textContent=title;d.append(h);const f=document.createElement('form');f.className='web-form';d.append(f);const status=document.createElement('p');status.setAttribute('role','status');d.append(status);const close=document.createElement('button');close.type='button';close.textContent='Отмена';close.onclick=()=>d.close();
 const actions=document.createElement('div');actions.className='web-actions';actions.append(close);f.append(actions);
 f.addEventListener('submit',()=>{status.textContent='';});
 d.addEventListener('close',()=>d.remove());document.body.append(d);d.showModal();return {d,f,status,actions,close};}
 function field(f,title,name,type='text',value=''){const label=document.createElement('label');label.textContent=title;const input=document.createElement('input');input.name=name;input.type=type;if(type==='checkbox')input.checked=Boolean(value);else input.value=value;if(type==='password')input.autocomplete='new-password';else input.maxLength=100;if(type==='checkbox'){label.className='web-check';label.prepend(input);}else label.append(input);f.append(label);return input;}
 async function profile(){me=await api('profile_get');const f=$('web-profile-form');f.elements.login.value=me.login;f.elements.name.value=me.name;document.querySelector('[data-settings-page="admin"]').hidden=me.role!=='admin';}
 async function users(){const rows=await api('admin_users');const box=$('web-users');box.replaceChildren();for(const row of rows){const card=document.createElement('div');card.className='web-user-row';const title=document.createElement('strong');title.textContent=row.name===row.login?row.login:row.name+' · '+row.login;const info=document.createElement('p');info.textContent=(row.role==='admin'?'Администратор':'Пользователь')+(row.disabled?' · Заблокирован':'')+' · Папки: '+row.folders+' · Заметки: '+row.notes+' · Корзина: '+row.trash;const bytes=document.createElement('p');bytes.className='hint';bytes.textContent='Данные: '+size(row.dataBytes)+' · История: '+size(row.historyBytes)+' · Квота: '+(row.quota?row.quota+' МиБ':'нет')+' · Копии: '+size(row.backupBytes)+' · Временные: '+size(row.temporaryBytes);const edit=document.createElement('button');edit.textContent=row.id===me.id?'Ваш профиль':'Изменить';edit.onclick=()=>row.id===me.id?document.querySelector('[data-settings-page="profile"]').click():editUser(row);card.append(title,info,bytes,edit);box.append(card);}$('web-admin-status').textContent='Пользователей: '+rows.length;}
 function editUser(row=null){const {d,f,status,actions,close}=modal(row?'Изменить пользователя':'Новый пользователь');field(f,'Логин','login','text',row?.login||'').required=true;field(f,'Имя','name','text',row?.name||'');const label=document.createElement('label');label.textContent='Роль';const role=document.createElement('select');role.name='role';for(const [v,t] of [['user','Пользователь'],['admin','Администратор']]){const o=document.createElement('option');o.value=v;o.textContent=t;role.append(o);}role.value=row?.role||'user';label.append(role);f.append(label);
 const quota=field(f,'Квота заметок и истории, МиБ (0 — без ограничения)','quota','number',row?.quota??0);
 quota.min=0;quota.max=10000000;quota.required=true;
 field(f,'Заблокировать вход','disabled','checkbox',row?.disabled||false);const pwd=field(f,row?'Новый пароль (пусто — без изменения)':'Пароль пользователя','newPassword','password');pwd.required=!row;pwd.minLength=12;
 if(row){
  const reset=field(f,'Сбросить пароль и запросить сохранение кода при входе','resetPassword','checkbox');
  pwd.parentElement.hidden=pwd.disabled=true;
  f.insertBefore(reset.parentElement,pwd.parentElement);
  reset.onchange=()=>{pwd.value='';pwd.required=reset.checked;pwd.parentElement.hidden=pwd.disabled=!reset.checked;};
 }
 const confirm=field(f,'Ваш пароль администратора','password','password');confirm.autocomplete='current-password';confirm.required=true;const save=document.createElement('button');save.className='primary';save.textContent='Сохранить';actions.append(save);f.append(actions);f.onsubmit=e=>{e.preventDefault();run(status,async()=>{const values=Object.fromEntries(new FormData(f));values.disabled=f.elements.disabled.checked;values.quota=Number(values.quota);if(row)values.id=row.id;await api(row?'admin_save_user':'admin_create_user',values);
 f.reset();d.close();
 await users();});};}
 function renderUpdate(s){update=s;const text=!s.enabled?'Автообновление не настроено на хостинге. Требуется подготовка оператором.':!s.trusted?'Обратитесь к администратору хостинга для настройки ключа обновлений.':s.phase==='ready'?'Выпуск '+s.version+' скачан и проверен.':s.phase==='available'?'Доступен выпуск '+s.version:s.phase==='complete'?'Выпуск '+s.version+' установлен.':'Текущая версия: '+s.current;$('web-update-status').textContent=text;$('web-update-check').disabled=!s.trusted;$('web-update-install').hidden=!s.enabled||!['ready','available','applying'].includes(s.phase);$('web-release-notes').hidden=!s.notes;$('web-release-notes').textContent=s.notes||'';}
 async function updateStatus(){renderUpdate(await api('server_update_status'));}
 async function devices(){
  const rows=await api('sessions'),box=$('devices');box.replaceChildren();
  for(const item of rows){
   const line=document.createElement('div');line.className='web-user-row';
   line.textContent=(item.current?'Этот сеанс · ':'')+new Date(item.time*1000).toLocaleString('ru-RU');
   const hint=document.createElement('p');hint.className='hint';hint.textContent=item.agent;line.append(hint);
   if(!item.current){
    const button=document.createElement('button');button.textContent='Завершить сеанс';
    button.onclick=()=>run($('web-profile-status'),async()=>{await api('revoke_session',{device:item.id});await devices();$('web-profile-status').textContent='Сеанс завершён.';});
    line.append(button);
   }
   box.append(line);
  }
 }
 function dbAction(title,cmd,args={}){
  const {d,f,status,actions}=modal(title);
  const pwd=field(f,'Текущий пароль администратора','password','password');
  pwd.required=true;pwd.autocomplete='current-password';
  const save=document.createElement('button');save.className='primary';save.textContent='Подтвердить';actions.append(save);f.append(actions);pwd.focus();
  f.onsubmit=e=>{e.preventDefault();run(status,async()=>{
   await window.notenticaPlatform.beforeMaintenance();
   const result=await api(cmd,{...args,password:pwd.value});
   d.close();
   if(cmd==='database_restore'){location.replace('../');return;}
   if(cmd==='database_download'){
    const a=document.createElement('a');a.href='../download.php?database='+encodeURIComponent(result);a.download='';a.click();return;
   }
   await database();$('db-status').textContent='Готово';
  });};
 }
 async function database(){
  const state=await api('database_status');
  $('daily-db').checked=state.enabled;$('keep-db').value=state.days;
  const list=$('db-files');list.replaceChildren();
  $('database-files').hidden=!state.files.length;
  for(const file of state.files){
   const name=({daily:'Автоматическая',manual:'Ручная',safety:'Страховочная'})[file.name.split('-')[0]];
   const btn=window.notenticaPlatform.backupRow(list,name,new Date(file.time*1000),file.size);
   btn.onclick=()=>dbAction('Скачать копию всех пользователей?','database_download',{name:file.name});
  }
  const input=$('keep-db');
  input.oninput=()=>{
   const value=input.valueAsNumber;
   $('db-minus').disabled=value<=1;
   $('db-plus').disabled=value>=3650;
   $('db-units').textContent=({one:'день',few:'дня'})[new Intl.PluralRules('ru').select(value)]||'дней';
  };
  input.oninput();
  $('db-minus').onclick=()=>{input.stepDown();input.oninput();};
  $('db-plus').onclick=()=>{input.stepUp();input.oninput();};
  $('db-create').onclick=()=>dbAction('Создать полную копию?','database_save');
  $('db-config').onclick=()=>input.reportValidity()&&dbAction('Сохранить расписание?','database_config',{days:Number($('keep-db').value),enabled:$('daily-db').checked});
  $('db-restore').onclick=()=>dbAction('Заменить временный аккаунт всеми данными из restore.zip?','database_restore');
 }
 let checkingCron=false;
 async function cron(){
  if(checkingCron)return;
  checkingCron=true;
  const status=$('web-cron-status');
  try{
   const data=await api('admin_cron');
   const last=data.last,age=last?Math.max(0,data.now-last.started):0;
   const healthy=last?.success>0 && data.now-last.success<=3600 && age<=3600 &&
    (last.phase==='ok'||last.phase==='running');
   $('web-cron-ok').hidden=!healthy;
   $('web-cron-alert').hidden=healthy;
   $('web-cron-setup').hidden=healthy;
   $('web-cron-detail').textContent=last?.success?'Последний успешный запуск '+new Date(last.success*1000).toLocaleString('ru-RU'):'';
   if(healthy)return;
   const pending=last?.phase==='running'&&age<=3600;
   status.classList.toggle('cron-error',!pending);
   status.textContent=!last?'Запусков пока не зарегистрировано':
    age>3600?'Более часа нет новых запусков':
    pending?'Обслуживание выполняется…':'Последний запуск завершился с ошибкой';
   configureCron(data);
  }catch{
   $('web-cron-ok').hidden=true;
   $('web-cron-setup').hidden=true;
   $('web-cron-alert').hidden=false;
   status.classList.add('cron-error');
   status.textContent='Не удалось проверить состояние cron';
  }finally{checkingCron=false;}
 }
 function configureCron(data){
  const box=$('web-cron-command'),mode=$('web-cron-mode');
  mode.onchange=()=>{box.value=data[mode.value];$('web-cron-feedback').textContent='';};mode.onchange();
  $('web-cron-copy').onclick=async()=>{
   try{await navigator.clipboard.writeText(box.value);$('web-cron-feedback').textContent='Скопировано';}
   catch{box.select();$('web-cron-feedback').textContent='Нажмите Ctrl+C';}
  };
 }
 document.addEventListener('DOMContentLoaded',()=>{
  $('migration-toggle').onclick=()=>{
   const guide=$('migration-guide');
   guide.hidden=!guide.hidden;
   $('migration-toggle').setAttribute('aria-expanded',String(!guide.hidden));
  };
  $('web-cron-refresh').onclick=cron;
  setInterval(()=>{if($('settings-dialog').open&&!$('admin-settings').hidden&&!document.hidden)cron();},60000);
  profile().catch(e=>{$('web-profile-status').textContent=e.message;});
  document.querySelector('[data-settings-page="profile"]').addEventListener('click',()=>run($('web-profile-status'),async()=>{await Promise.all([profile(),devices()]);$('web-profile-status').textContent='';}));
  document.querySelector('[data-settings-page="admin"]').addEventListener('click',()=>run($('settings-error'),async()=>{await profile();await users();await cron();await database();await updateStatus();$('settings-error').textContent='';}));
  const toggle=$('web-password-toggle'),fields=$('web-password-fields');
  function passwords(open){
   fields.reset();fields.hidden=!open;toggle.setAttribute('aria-expanded',String(open));
   toggle.textContent=open?'Отменить смену пароля':'Сменить пароль';
   if(open)fields.elements.password.focus();
  }
  toggle.onclick=()=>passwords(fields.hidden);
  $('settings-dialog').addEventListener('close',()=>passwords(false));
  document.querySelectorAll('[data-settings-page]').forEach(b=>b.addEventListener('click',()=>passwords(false)));
  $('web-profile-form').onsubmit=e=>{
   e.preventDefault();
   const name=e.target.elements.name.value;
   const {d,f,status,actions}=modal('Сохранить имя');
   const pwd=field(f,'Текущий пароль','password','password');
   pwd.autocomplete='current-password';pwd.required=true;
   const save=document.createElement('button');save.className='primary';save.textContent='Сохранить';actions.append(save);f.append(actions);
   pwd.focus();
   f.onsubmit=event=>{event.preventDefault();run(status,async()=>{
    me=await api('profile_save',{name,password:pwd.value});
    d.close();$('web-profile-form').elements.name.value=me.name;
    $('web-profile-status').textContent='Профиль сохранён.';
   });};
  };
  fields.onsubmit=e=>{e.preventDefault();run($('web-profile-status'),async()=>{
   const v=Object.fromEntries(new FormData(fields));
   if(v.newPassword!==v.repeat)throw Error('Новые пароли не совпадают.');
   await window.notenticaPlatform.beforeMaintenance();
   await api('profile_save',{password:v.password,newPassword:v.newPassword});
   passwords(false);$('web-profile-status').textContent='Пароль изменён.';
  });};
  $('web-user-add').onclick=()=>editUser();$('web-users-refresh').onclick=()=>run($('web-admin-status'),async()=>{await users();});
  $('web-update-check').onclick=()=>run($('web-update-status'),async()=>renderUpdate(await api('server_update_check')));
  $('web-update-install').onclick=()=>{const {d,f,status,actions,close}=modal('Установить '+update.version+'?');const p=document.createElement('p');p.textContent='Сначала сохраним открытую заметку и создадим общую копию данных. После установки страница будет перезагружена.';f.append(p);const password=field(f,'Пароль администратора','password','password');password.autocomplete='current-password';password.required=true;const button=document.createElement('button');button.textContent='Подтвердить обновление';button.className='primary';actions.append(button);f.append(actions);f.onsubmit=e=>{e.preventDefault();run(status,async()=>{button.disabled=true;try{await window.notenticaPlatform.beforeMaintenance();status.textContent='Скачиваем и проверяем пакет…';await api('server_update_prepare',{version:update.version,password:password.value});status.textContent='Создаём копию и переключаем версию…';await api('server_update_apply',{version:update.version,password:password.value});password.value='';status.textContent='Готово. Ожидаем запуска новой версии…';for(let i=0;i<30;i++){try{const s=await api('server_update_status');if(s.current===update.version){location.reload();return;}}catch{}await new Promise(r=>setTimeout(r,1000));}status.textContent='Выпуск установлен. Обновите страницу через несколько секунд.';}finally{button.disabled=false;}});};};
 });
})();
