export class Cancelled extends Error{constructor(){super('Операция отменена. Данные не изменены.');}}
export function createProgress(){
 const dialog=document.getElementById('operation-dialog'),bar=document.getElementById('operation-progress'),text=document.getElementById('operation-status'),cancel=document.getElementById('operation-cancel');
 let cancelled=false,cancelHook=null;
 function requestCancel(){if(cancel.disabled)return;cancelled=true;cancel.disabled=true;text.textContent='Отменяем…';if(cancelHook)cancelHook();}
 cancel.onclick=requestCancel;dialog.oncancel=e=>{e.preventDefault();requestCancel();};
 return async(title,work)=>{
  cancelled=false;cancelHook=null;cancel.disabled=false;document.getElementById('operation-title').textContent=title;text.textContent='Подготовка…';bar.removeAttribute('value');dialog.inert=false;dialog.showModal();
  try{return await work({check:()=>{if(cancelled)throw new Cancelled();},isCancelled:()=>cancelled,onCancel:fn=>{cancelHook=fn;if(cancelled)fn();},update:(label,value,total)=>{if(!cancelled)text.textContent=label;if(total){bar.max=total;bar.value=value;}else bar.removeAttribute('value');},finishing:()=>{cancel.disabled=true;cancelHook=null;}});}
  finally{dialog.close();cancelHook=null;}
 };
}
