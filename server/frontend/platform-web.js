(()=>{'use strict';
 let csrf='',sessionKey='',expired=false,leaving=false;
 const pending=new Set();
 async function sessionState(){
  const response=await fetch('../api.php',{cache:'no-store'});
  const data=await response.json();
  if(!data.ok)throw Error(data.error);
  return data.result;
 }
 const ready=sessionState().then(state=>{
  if(!state.authenticated||!state.library)throw Error('Войдите в Notentica.');
  csrf=state.csrf;sessionKey=state.library;return {version:state.version};
 });
 function sessionWarning(other=false){
  expired=true;
  let box=document.querySelector('.web-session-warning');
  if(!box){
   box=document.createElement('div');box.className='web-session-warning';box.setAttribute('role','alert');document.body.prepend(box);
  }
  box.textContent=other?'В другой вкладке открыт другой аккаунт. ':'Сеанс завершён. ';
  box.append('Оставьте редактор открытым и ');
  const a=document.createElement('a');a.textContent='войдите в исходный аккаунт в новой вкладке';a.href='../';a.target='_blank';a.rel='noopener';
  box.append(a,'. После входа нажмите Ctrl+S для сохранения.');
 }
 async function revalidate(){
  const state=await sessionState();
  if(!state.authenticated||state.library!==sessionKey){
   sessionWarning(state.authenticated);
   throw Error('Для продолжения нужен исходный аккаунт. Текст остался в редакторе.');
  }
  csrf=state.csrf;expired=false;
  document.querySelector('.web-session-warning')?.remove();
 }
 async function request(command,args={},retry=true){
  await ready;
  if(expired)await revalidate();
  const response=await fetch('../api.php',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({command,args})});
  const data=await response.json();
  if(data.ok)return data.result;
  if(retry&&data.code==='csrf'){
   await revalidate();
   return request(command,args,false);
  }
  if(response.status===401||data.code==='csrf')sessionWarning();
  throw Object.assign(Error(data.error||'Ошибка сервера'),{code:data.code});
 }
 async function api(command,args){
  if(leaving)throw Error('Выполняется выход из аккаунта.');
  if(command==='logout'){
   leaving=true;
   try{
    await Promise.allSettled([...pending]);
    return await request(command,args);
   }catch(e){leaving=false;throw e;}
  }
  const task=request(command,args);
  pending.add(task);
  try{return await task;}finally{pending.delete(task);}
 }
 function download(ticket){const a=document.createElement('a');a.href='../download.php?ticket='+encodeURIComponent(ticket);a.download='';document.body.append(a);a.click();a.remove();}
 async function pickArchive(){return new Promise(resolve=>{const input=document.createElement('input');input.type='file';input.accept='.zip,application/zip';input.hidden=true;document.body.append(input);let done=false;const finish=file=>{if(done)return;done=true;input.remove();resolve(file);};input.onchange=()=>finish(input.files[0]||null);input.addEventListener('cancel',()=>finish(null));input.click();});}
 async function sendPart(action,fields,blob){
  const body=new FormData();
  body.set('action',action);
  for(const [key,value] of Object.entries(fields))body.set(key,value);
  if(blob)body.set('archive',blob,'part.bin');
  for(let attempt=0;;attempt++){
   let response;
   try{
    response=await fetch('../upload.php',{method:'POST',credentials:'same-origin',headers:{'X-CSRF-Token':csrf},body});
    if(response.status===413)throw Error('Хостинг отклонил загрузку. Проверьте лимиты размера файла и запроса.');
    const data=await response.json();
    if(!data.ok)throw Error(data.error||'Не удалось загрузить архив');
    return data.result;
   }catch(e){
    if(response&&response.status<500&&!(e instanceof SyntaxError))throw e;
    if(attempt>=2||action==='cancel'||(response&&![502,503,504].includes(response.status)))throw Error(response&&!(e instanceof SyntaxError)?e.message:'Загрузка прервана. Выберите тот же ZIP в течение часа для продолжения.');
    await new Promise(resolve=>setTimeout(resolve,700*(attempt+1)));
   }
  }
 }
 async function upload(kind){
  const file=await pickArchive();if(!file)return null;
  const part=1024*1024;
  if(!file.size||file.size>8192*part)throw Error('Выберите ZIP до 8 ГиБ.');
  await ready;
  const fallback=globalThis.crypto?.subtle?null:(await import('./archive-hash.js')).default;
  const digest=async blob=>{
   const bytes=await blob.arrayBuffer();
   if(fallback)return fallback(bytes);
   return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  };
  const dialog=document.createElement('dialog'),title=document.createElement('h2'),bar=document.createElement('progress'),label=document.createElement('p'),cancel=document.createElement('button');
  title.textContent='Загрузка архива';bar.max=file.size;bar.value=0;bar.style.width='100%';
  label.setAttribute('role','status');cancel.textContent='Отменить';dialog.append(title,bar,label,cancel);
  document.body.append(dialog);dialog.showModal();
  let stopped=false;
  cancel.onclick=()=>{stopped=true;cancel.disabled=true;label.textContent='Отменяем загрузку…';};
  dialog.oncancel=e=>{e.preventDefault();if(!cancel.disabled)cancel.click();};
  try{
   const key=await digest(new Blob([file.slice(0,65536),file.slice(-65536)]));
   const {id,received,hashes}=await sendPart('begin',{kind,size:file.size,key});
   for(let at=0;at<file.size;at+=part){
    if(stopped){await sendPart('cancel',{id});return null;}
    const chunk=file.slice(at,at+part);
    const hash=await digest(chunk);
    if(at<received){
     if(hashes[at/part]!==hash){await sendPart('cancel',{id});throw Error('Выбран другой ZIP. Повторите выбор, чтобы начать заново.');}
    }else await sendPart('part',{id,offset:at,hash},chunk);
    bar.value=at+chunk.size;
    label.textContent=(at<received?'Проверено':'Передано')+' '+(bar.value/part).toFixed(1)+' из '+(file.size/part).toFixed(1)+' МиБ';
   }
   if(stopped){await sendPart('cancel',{id});return null;}
   cancel.disabled=true;label.textContent='Проверяем архив…';
   return await sendPart('finish',{id});
  }finally{dialog.close();dialog.remove();}
 }
 function backupRow(list,name,date,size){
  const row=document.createElement('div'),label=document.createElement('div'),detail=document.createElement('small');
  label.textContent=name;
  let unit=0;
  while(size>=1024&&unit<4){size/=1024;unit++;}
  detail.textContent=date.toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'})+' · '+size.toLocaleString('ru-RU',{maximumFractionDigits:2})+' '+['Б','КиБ','МиБ','ГиБ','ТиБ'][unit];
  const button=document.createElement('button');
  button.textContent='Скачать';
  button.setAttribute('aria-label','Скачать · '+name+' · '+detail.textContent);
  const icon=document.querySelector('#backup svg');
  if(icon)button.prepend(icon.cloneNode(true));
  label.append(detail);row.append(label,button);list.append(row);
  return button;
 }
 function backups(rows){
  const box=document.getElementById('server-backups');if(!box)return;
  document.getElementById('personal-files').hidden=!rows.length;
  box.replaceChildren();
  for(const row of rows){
   const date=new Date(row.date.replace(' ','T').replace(' UTC','Z'));
   const button=backupRow(box,row.name,date,row.size);
   button.onclick=async()=>{button.disabled=true;try{download(await api('web_backup_download',{id:row.id}));}catch(e){document.getElementById('settings-error').textContent=e.message;}finally{button.disabled=false;}};
  }
 }
 function openLink(url){const u=new URL(url,location.href);if(!['http:','https:','mailto:'].includes(u.protocol)||u.username||u.password)throw Error('Адрес ссылки не поддерживается.');window.open(u.href,'_blank','noopener,noreferrer');}
 window.notenticaWebApi=api;
 window.notenticaPlatform={backupRow,invoke:async(command,args={})=>{
  switch(command){
   case 'system_appearance':return {dark:matchMedia('(prefers-color-scheme: dark)').matches,accent:null};
   case 'window_ready':case 'window_appearance':return null;
   case 'smoke_enabled':return false;
   case 'open_external_link':openLink(args.url);return null;
   case 'open_project_page':openLink('https://github.com/DrAmiToS/Notentica-app'+(args.page==='issues'?'/issues/new/choose':''));return null;
   case 'update_status':return {current:(await ready).version,supported:false,phase:'idle',version:null};
   case 'library_status':{const state=await api(command,args);backups(state.backups||[]);return state;}
   case 'start_import':return upload('import');
   case 'prepare_restore':return upload('restore');
   case 'backup':download(await api(command,args));return true;
   case 'finish_html_export':download(await api(command,args));return 'загрузка начата';
   case 'storage_location':await ready;return sessionKey;
   default:return api(command,args);
  }
 }};
})();
