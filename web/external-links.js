export function externalUrl(raw){
 if(typeof raw!=='string'||raw.length>8192||/[\u0000-\u001f\u007f]/.test(raw))throw Error('Некорректный адрес ссылки.');
 let url;try{url=new URL(raw.startsWith('//')?'https:'+raw:raw);}catch(_){throw Error('Для открытия нужен полный адрес ссылки (https://…).');}
 if(!['http:','https:','mailto:'].includes(url.protocol)||url.username||url.password||(url.protocol==='mailto:'&&!url.pathname))throw Error('Можно открывать только ссылки http, https и mailto без встроенного логина и пароля.');
 return url.href;
}
// TinyMCE's Open link actions dispatch a click on a temporary target=_blank
// anchor in the outer document. Forward it to the OS, not to another WebView.
export function installExternalLinks(doc,{open,onError}){
 const handle=event=>{
  const link=event.target.closest?.('a[target="_blank"][href]');if(!link||(event.type==='auxclick'&&event.button!==1))return;
  event.preventDefault();
  Promise.resolve().then(()=>open(externalUrl(link.getAttribute('href')))).catch(onError);
 };
 doc.addEventListener('click',handle,true);doc.addEventListener('auxclick',handle,true);
 return ()=>{doc.removeEventListener('click',handle,true);doc.removeEventListener('auxclick',handle,true);};
}
