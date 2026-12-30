(()=>{'use strict';let csrf='',busy=false;const $=id=>document.getElementById(id);
 function show(id){for(const name of ['unlock','setup','login','recover','recovery'])$(name).hidden=name!==id;$('error').hidden=true;$('status').textContent='';}
 function error(e){$('error').textContent=e.message||String(e);$('error').hidden=false;}
 async function request(command,args={}){const r=await fetch('api.php',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({command,args})});const data=await r.json();if(!data.ok)throw Error(data.error||'Ошибка сервера');if(data.result?.csrf)csrf=data.result.csrf;return data.result;}
 function recovery(code){show('recovery');$('recovery-code').value=code;$('saved-code').checked=false;$('finish').disabled=true;}
 async function status(){const r=await fetch('api.php',{cache:'no-store'});const d=await r.json();if(!d.ok){
   $('status').textContent='';
   $('https-help').hidden=d.code!=='https_required';
   throw Error(d.error);
  }
  $('http-warning').hidden=location.protocol!=='http:';
  csrf=d.result.csrf;const s=d.result;
  if(s.recovery){recovery(s.recovery);return;}if(s.authenticated){location.replace('app/');return;}
  if(!s.installed){const select=$('setup').elements.driver;for(const option of select.options)option.disabled=!s.drivers.includes(option.value);if(!s.drivers.includes(select.value))select.value=s.drivers[0]||'';$('mysql').hidden=select.value!=='mysql';}
  show(s.installed?'login':s.setupUnlocked?'setup':'unlock');
 }
 async function run(fn){if(busy)return;busy=true;$('error').hidden=true;document.querySelectorAll('button').forEach(b=>b.disabled=true);try{await fn();}catch(e){error(e);}finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=false);$('finish').disabled=!$('saved-code').checked;}}
 for(const name of ['unlock','setup','login','recover'])$(name).onsubmit=e=>{e.preventDefault();run(async()=>{const v=Object.fromEntries(new FormData(e.target));
  if(name==='unlock'){await request('setup_unlock',{code:v.code});e.target.reset();show('setup');return;}
  if((name==='setup'||name==='recover')&&v.password!==v.repeat)throw Error('Пароли не совпадают.');
  if(name==='setup'){const result=await request('setup_install',{login:v.login,password:v.password,database:v.driver==='sqlite'?{driver:'sqlite'}:{driver:'mysql',host:v.host,port:Number(v.port),database:v.database,username:v.username,password:v.dbpassword}});e.target.reset();recovery(result.recovery);return;}
  if(name==='recover'){const result=await request('recover',{login:v.login,code:v.code,password:v.password});e.target.reset();recovery(result.recovery);return;}
  await request('login',{login:v.login,password:v.password});e.target.reset();await status();
 });};
 $('setup').elements.driver.onchange=e=>$('mysql').hidden=e.target.value!=='mysql';$('show-recover').onclick=()=>show('recover');$('back-login').onclick=()=>show('login');
 $('saved-code').onchange=()=>{$('finish').disabled=!$('saved-code').checked;};$('finish').onclick=()=>run(async()=>{if(!$('saved-code').checked)return;await request('recovery_ack');$('recovery-code').value='';location.replace('app/');});
 $('copy-code').onclick=async()=>{try{await navigator.clipboard.writeText($('recovery-code').value);$('copy-status').textContent='Код скопирован';}catch(_){$('recovery-code').select();$('copy-status').textContent='Нажмите Ctrl+C, чтобы скопировать код';}};
 status().catch(error);
})();
