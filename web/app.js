import {invoke,isWeb} from './platform.js';
import {installExternalLinks} from './external-links.js';
import {createSearchFocus} from './search-focus.js';
import {createSession} from './session.js';
import {exportHtml,downloadDraft} from './export-html.js';
import {createProgress,Cancelled} from './progress.js';
import {createUpdates} from './updates.js';
import {createDataSettings} from './data-settings.js';
import {installTabReordering} from './tabs.js';
import {createReadability} from './readability.js';
import {createSourceDialog} from './source-dialog.js';
import {installTooltips} from './tooltips.js';
import {createHistoryPreview} from './history-preview.js';
import {icon,setIcon,decorateIcons} from './icons.js';
import {createInterfaceZoom} from './interface-zoom.js';
import {createAppearance} from './appearance.js';
import {createContextMenu} from './context-menu.js';
import {HtmlEditor,sanitize} from './tiny-editor.js';
import {runEditorChecks} from './smoke.js';
const $=id=>document.getElementById(id);
const showPreview=createHistoryPreview($('version-preview'));
decorateIcons();installTooltips();const menu=createContextMenu();let searchFocus,appearance,readability,moveTarget=null,renameTarget=null;
const progress=createProgress();
function setBusy(value){busy=value;document.querySelector('main').inert=value;document.querySelectorAll('dialog:not(#operation-dialog)').forEach(d=>d.inert=value);document.querySelector('main').setAttribute('aria-busy',String(value));}
let session,updates,starting=true;
let current=null,rows=[],folders=[],activeFolder=null,timer,queue=Promise.resolve(),busy=false,folderEditing=null,openTabs=[],scrollPositions=new Map(),editorSessions=new Map(),historySelection=undefined,previewRequest=0; 
function error(value){
    const message=value?(value.message||String(value)):'';
    const conflict=current?.conflict;
    $('save-conflict').hidden=!conflict;
    $('error').hidden=!message||value===conflict;
    $('error').textContent=$('error').hidden?'':message;
    $('folder-error').textContent=$('folder-dialog').open?message:'';
    for(const name of ['history','settings','move','rename','restore-backup'])if($(name+'-dialog').open)$(name+'-error').textContent=message;
}
const editor=new HtmlEditor($('editor'),{
    openLink:url=>invoke('open_external_link',{url}),
    loadImage:async url=>{
        if(busy)throw new Error('Дождитесь завершения текущего действия.');
        setBusy(true);
        try{return await invoke('load_external_image',{url});}
        finally{setBusy(false);render();}
    },
    changed:()=>markDirty(),
    persist:async()=>{if(!current)throw new Error('Сначала создайте или выберите заметку.');markDirty();await flush();},
    status:message=>{$('resources').textContent=message||('Внешних картинок: '+editor.externalCount());}
});
installExternalLinks(document,{open:url=>invoke('open_external_link',{url}),onError:e=>editor.imageError(e)});
function markDirty(){
    updates?.activity();
    if(!current||current.deleted||busy)return;
    current.changed++;$('status').textContent='Есть несохранённые изменения…';
    clearTimeout(timer);
    if(!current.conflict)timer=setTimeout(()=>flush().catch(()=>{}),700);
}
// A new editor session, explicit save or conflict resolution ends the previous batch.
function newHistoryGroup(){
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
}
async function flush(replaceVersion=null,manual=false){
    clearTimeout(timer);if(!current)return;
    const note=current,explicit=manual||replaceVersion!==null;
    const historyGroup=explicit?null:note.historyGroup;
    if(explicit)note.historyGroup=newHistoryGroup();
    const revision=note.changed,snapshot={title:$('title').value,html:editor.serialize(),plain:editor.plainText()};
    queue=queue.catch(()=>{}).then(async()=>{
        if(revision<=note.saved)return;
        if(note.conflict&&replaceVersion===null)throw note.conflict;
        try{
            note.version=await invoke('save_note',{id:note.id,...snapshot,historyGroup,expected:replaceVersion??note.version});
            note.conflict=null;
            note.saved=revision;note.title=snapshot.title;
            for(const list of [rows,searchRows]){const item=list.find(n=>n.id===note.id);if(item){item.title=note.title;item.plain=snapshot.plain.slice(0,160);}}
            if(current===note){$('status').textContent=note.saved===note.changed?(isWeb?'Сохранено на сервере':'Сохранено на компьютере'):'Есть новые изменения…';error(null);}
            renderNoteList();updateSavedTab(note);session?.schedule();
            // Saving does not change list order. Only an active/pending search
            // needs a fresh result; keep its current page visible while querying.
            if($('search').value.trim()||searchLoading)void queryNotes('refresh');
        }catch(e){
            if(e?.code==='note_conflict'||e==='note_conflict'){
                note.conflict=new Error('Заметка изменилась в другом окне. Ваши правки остались в редакторе.');
                e=note.conflict;
            }
            if(current===note){$('status').textContent='Не сохранено — оставьте окно открытым';error(e);}
            throw e;
        }
    });
    return queue;
}
let searchRows=[],searchKey=null,searchRequest=0,searchTimer,searchMore=false,searchLoading=false,searchOffset=0,searchTargetOffset=0,searchQueue=Promise.resolve();
function queryKey(){return JSON.stringify([activeFolder,$('search').value.trim()]);}
function visibleRows(){return searchRows;}
async function queryNotes(direction=false){
    const request=++searchRequest,key=queryKey();const offset=direction==='refresh'?(searchLoading?searchTargetOffset:searchOffset):direction==='previous'?Math.max(0,searchOffset-100):direction?searchOffset+100:0;searchKey=key;searchTargetOffset=offset;searchLoading=true;$('search-state').textContent='Поиск…';
    const previous=searchQueue;let release;searchQueue=new Promise(resolve=>{release=resolve;});await previous;
    try{
        if(request!==searchRequest||key!==queryKey())return;
        const found=await invoke('search_notes',{folder:typeof activeFolder==='number'?activeFolder:null,trash:activeFolder==='trash',term:$('search').value.trim(),offset});
        if(request!==searchRequest||key!==queryKey())return;
        searchRows=found;searchOffset=offset;searchMore=found.length===100;
    }catch(e){if(request===searchRequest){searchRows=[];searchMore=false;error(e);}}
    finally{release();if(request===searchRequest){searchLoading=false;$('search-state').textContent='Показано: '+(searchRows.length?`${searchOffset+1}–${searchOffset+searchRows.length}`:'0');renderNoteList();session?.schedule();}}
}
function ensureQuery(){
    if(searchKey===queryKey())return;
    searchKey=queryKey();searchRows=[];searchMore=false;searchTargetOffset=0;searchLoading=true;++searchRequest;
    clearTimeout(searchTimer);searchTimer=setTimeout(()=>queryNotes(),150);
}
$('previous-notes').onclick=()=>{if(!busy&&!searchLoading)queryNotes('previous');};
$('more-notes').onclick=()=>{if(!busy&&!searchLoading)queryNotes(true);};
function render(){
    $('save-conflict').hidden=!current?.conflict;
    ensureQuery();
    const editable=!!current&&!current.deleted;
    $('version-restore').disabled=historySelection===undefined||!!current?.deleted;
    $('title').disabled=!editable;editor.setReadOnly(!editable);
    document.querySelectorAll('[data-format],#html-paste,#html-edit,#save,#insert-code,#insert-table,#insert-link').forEach(b=>b.disabled=!editable);
    const selected=folders.find(f=>f.id===activeFolder);
    $('list-menu').disabled=!selected;
    $('folder-heading').textContent=activeFolder==='trash'?'Корзина':selected?.name||'Все заметки';
    $('folder-heading').dataset.tooltip=$('folder-heading').textContent;$('folder-heading').dataset.tooltipLabel='self';
    $('all-notes').classList.toggle('active',activeFolder===null);$('trash').classList.toggle('active',activeFolder==='trash');
    $('reading-open').disabled=$('delete-note').disabled=$('history').disabled=$('note-menu').disabled=!current;
    setIcon($('delete-note'),current?.deleted?'restore':'trash',current?.deleted?'Восстановить заметку':'В корзину');
    $('new').disabled=activeFolder==='trash';$('empty-trash').hidden=activeFolder!=='trash';$('empty-trash').disabled=!rows.some(n=>n.deleted);
    renderTabs();
    const folderScroll=$('folders').scrollTop;
    $('folders').replaceChildren();
    for(const folder of folders){
        const b=document.createElement('button');b.type='button';b.dataset.folderId=String(folder.id);
        b.className=folder.id===activeFolder?'active':'';b.setAttribute('aria-pressed',String(folder.id===activeFolder));
        b.innerHTML=icon('folder');
        const name=document.createElement('span');name.className='folder-label';name.textContent=folder.name||'Без названия';b.dataset.tooltip=name.textContent;b.dataset.tooltipLabel='.folder-label';b.append(name);
        if(folder.pinned){const pin=document.createElement('span');pin.innerHTML=icon('pin');pin.firstChild.classList.add('pin-mark');pin.title='Закреплена';b.append(pin);}
        const count=document.createElement('span');count.className='count';count.textContent=folder.notes;b.append(count);
        b.onclick=()=>chooseFolder(folder.id);$('folders').append(b);
    }
    $('folders').scrollTop=folderScroll;renderNoteList();
    $('empty-editor').hidden=!!current;editor.setVisible(!!current);
    $('title').title=current?folders.find(f=>f.id===current.folder_id)?.name||'':'';
    session?.schedule();
}
// Keep existing row elements: autosave must not remove focus, hover or scroll.
function renderNoteList(){
    const container=$('notes'),scroll=container.scrollTop,visible=visibleRows();
    const existing=new Map([...container.children].map(node=>[Number(node.dataset.noteId),node]));
    const wanted=new Set(visible.map(row=>row.id));
    for(const [id,node] of existing)if(!wanted.has(id)){node.remove();existing.delete(id);}
    let cursor=container.firstElementChild;
    for(const row of visible){
        let b=existing.get(row.id);existing.delete(row.id);
        if(!b){
            b=document.createElement('button');b.type='button';b.dataset.noteId=String(row.id);
            b.dataset.tooltipLabel='.note-title';
            const heading=document.createElement('span');heading.className='note-name';
            const name=document.createElement('span');name.className='note-title';heading.append(name);
            b.append(heading,document.createElement('small'));
            b.onclick=()=>{const term=$('search').value.trim();return runAction(async()=>{await openNote(row.id);drawer(null);if(term&&term===$('search').value.trim())await searchFocus.reveal(term);});};
        }
        b.classList.toggle('active',current?.id===row.id);b.setAttribute('aria-pressed',String(current?.id===row.id));
        const title=row.title||'Без названия',name=b.querySelector('.note-title');
        if(name.textContent!==title)name.textContent=title;
        b.dataset.tooltip=title;
        const heading=b.querySelector('.note-name'),pin=heading.querySelector('.pin-mark');
        if(row.pinned&&!pin){heading.insertAdjacentHTML('beforeend',icon('pin'));heading.lastChild.classList.add('pin-mark');}
        else if(!row.pinned&&pin)pin.remove();
        const caption=b.querySelector('small'),text=row.folder+(row.plain?' · '+row.plain.slice(0,100):'');
        if(caption.textContent!==text)caption.textContent=text;
        if(b!==cursor)container.insertBefore(b,cursor);else cursor=cursor.nextElementSibling;
    }
    container.scrollTop=scroll;
    $('previous-notes').hidden=searchOffset===0;$('previous-notes').disabled=searchLoading;
    $('more-notes').hidden=!searchMore;$('more-notes').disabled=searchLoading;
    $('empty-list').hidden=visible.length>0||searchLoading;
    $('empty-list').textContent=$('search').value?'Ничего не найдено':'Здесь пока нет заметок';
}
function updateSavedTab(note){
    const tab=$('tabs').querySelector(`[data-tab-note-id="${note.id}"]`);if(!tab)return;
    const select=tab.querySelector('[data-tab-id]'),label=select.querySelector('.tab-label');
    const title=(note.deleted?'Корзина · ':'')+(current===note?$('title').value:note.title)||'Без названия';
    if(label.textContent!==title)label.textContent=title;
    select.title=title;tab.querySelector('[data-close-tab]').setAttribute('aria-label','Закрыть вкладку '+note.title);
}
async function runAction(operation){
    if(busy)return;menu.close();setBusy(true);
    try{await flush();error(null);await operation();}
    catch(e){if(e instanceof Cancelled){$('status').textContent=e.message;error(null);}else error(e);}
    finally{setBusy(false);render();}
}
function clearCurrent(){
    searchFocus?.reset();
    rememberSession();current=null;$('title').value='';editor.setHtml('');
    $('status').textContent=activeFolder===null?'Создайте заметку или импортируйте архив':'Создайте заметку в этой папке';
}
async function openNote(id){
    searchFocus?.reset();
    const note=await invoke('load_note',{id});
    if(current?.id===id&&current.version===note.version)return;
    rememberSession();
    const session=editorSessions.get(id);
    if(!openTabs.includes(id))openTabs.push(id);
    current={...note,changed:0,saved:0,historyGroup:newHistoryGroup()};$('title').value=note.title;editor.setHtml(note.html);
    if(session?.html===note.html)editor.restoreSession(session.undo);
    editorSessions.delete(id);
    editor.doc.scrollingElement.scrollTop=scrollPositions.get(id)||0;
    $('status').textContent=isWeb?'Сохранено на сервере':'Сохранено на компьютере';error(null);render();
}
async function refresh(){
    [rows,folders]=await Promise.all([invoke('list_notes'),invoke('list_folders')]);
    if(activeFolder!==null&&activeFolder!=='trash'&&!folders.some(f=>f.id===activeFolder))activeFolder=null;
    clearTimeout(searchTimer);await queryNotes();
}
const narrow=matchMedia('(max-width:760px)');
function drawer(pane){
    if(!narrow.matches)pane=null;
    if(pane)document.body.dataset.drawer=pane;else delete document.body.dataset.drawer;
    $('mobile-menu').setAttribute('aria-expanded',String(!!pane));
    document.querySelector('.workspace').inert=!!pane;
}
narrow.addEventListener('change',()=>drawer(null));
$('mobile-menu').onclick=()=>drawer('notes');
$('mobile-shade').onclick=()=>drawer(null);
$('mobile-folders').onclick=()=>drawer('folders');
$('mobile-notes').onclick=()=>drawer('notes');
$('mobile-settings').onclick=()=>$('settings').click();
$('mobile-trash').onclick=()=>$('trash').click();
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]'))drawer(null);});
// Folder navigation filters the list without changing the open editor or tabs.
function chooseFolder(id){return runAction(async()=>{
    activeFolder=id;
    $('search').value='';
    clearTimeout(searchTimer);
    await queryNotes();
    if(document.body.dataset.drawer)drawer('notes');
});}
function rememberSession(){
    rememberScroll();
    if(current&&openTabs.includes(current.id))editorSessions.set(current.id,{html:editor.serialize(),undo:editor.captureSession()});
}
function rememberScroll(){if(current&&editor.doc)scrollPositions.set(current.id,editor.doc.scrollingElement.scrollTop);}
function closeTabs(id,others=false){return runAction(async()=>{
    if(!openTabs.includes(id))return;
    const index=openTabs.indexOf(id),remaining=others?[id]:openTabs.filter(n=>n!==id);
    // Load the replacement before changing the tab list: a load failure keeps all tabs.
    if((others&&current?.id!==id)||(current&&!remaining.includes(current.id))){
        if(remaining.length)await openNote(remaining[Math.min(index,remaining.length-1)]);
        else clearCurrent();
    }
    for(const closed of openTabs.filter(n=>!remaining.includes(n))){scrollPositions.delete(closed);editorSessions.delete(closed);}
    openTabs=remaining;
});}
$('tabs').addEventListener('mousedown',e=>{if(e.button===1&&e.target.closest('[data-tab-note-id]'))e.preventDefault();});
$('tabs').addEventListener('auxclick',e=>{
    const tab=e.target.closest('[data-tab-note-id]');
    if(e.button===1&&tab){e.preventDefault();closeTabs(Number(tab.dataset.tabNoteId));}
});
function renderTabs(){
    if($('tabs').classList.contains('reordering'))return;
    const container=$('tabs'),left=container.scrollLeft;container.replaceChildren();
    for(const id of openTabs){
        const row=rows.find(n=>n.id===id);if(!row)continue;
        const tab=document.createElement('div');tab.className='tab'+(current?.id===id?' active':'');
        const select=document.createElement('button');select.textContent=(row.deleted?'Корзина · ':'')+(current?.id===id?$('title').value:row.title)||'Без названия';select.title=select.textContent;select.dataset.tabId=id;select.dataset.tooltipLabel='.tab-label';select.setAttribute('aria-pressed',String(current?.id===id));const label=document.createElement('span');label.className='tab-label';label.textContent=select.textContent;select.replaceChildren();select.innerHTML=icon(row.pinned?'pin':'note');select.append(label);
        select.onclick=()=>runAction(async()=>{await openNote(id);activeFolder=row.deleted?'trash':row.folder_id;$('search').value='';});
        const close=document.createElement('button');close.innerHTML=icon('close');close.title='Закрыть вкладку';close.setAttribute('aria-label','Закрыть вкладку '+row.title);close.dataset.closeTab=id;
        close.onclick=()=>closeTabs(id);
        tab.dataset.tabNoteId=id;
        tab.append(select,close);container.append(tab);
    }
    container.scrollLeft=left;
}
installTabReordering($('tabs'),{blocked:()=>busy,order:()=>openTabs,commit:ids=>{openTabs=ids;renderTabs();session?.schedule();}});
async function indexPending(update=()=>{}){
    let count=0;
    for(;;){const batch=await invoke('unindexed_notes');if(!batch.length)break;
        $('status').textContent='Подготовка поиска…';
        for(const n of batch){const t=document.createElement('template');t.innerHTML=sanitize(n.html);t.content.querySelectorAll('img').forEach(x=>x.remove());t.content.querySelectorAll('p,div,br,li,h1,h2,h3,tr,td,pre').forEach(x=>x.append(' '));await invoke('index_text',{id:n.id,plain:t.content.textContent,expected:n.version});update(++count);await new Promise(r=>setTimeout(r,0));}
    }
}
async function resetWorkspace(){
    session.clear();session.connect(await invoke('storage_location',{session:true}));
    current=null;openTabs=[];editorSessions.clear();scrollPositions.clear();activeFolder=null;$('search').value='';$('title').value='';editor.setHtml('');
    await indexPending();await refresh();if(rows.length)await openNote(rows[0].id);else clearCurrent();session.activate();
}
updates=createUpdates({invoke,canInstall:()=>!busy&&!document.querySelector('.tox-dialog-wrap')&&![...document.querySelectorAll('dialog[open]')].some(d=>d.id!=='update-dialog'),install:async version=>{
    if(busy)throw new Error('Дождитесь завершения текущего действия.');
    menu.close();setBusy(true);
    try{await flush();session?.flush();await invoke('update_install',{version});}
    finally{setBusy(false);render();}
}});
const dataSettings=createDataSettings({invoke,progress,runAction,resetWorkspace,purgeNotes,refreshRows:refreshAfterCleanup,getBusy:()=>busy,onMaintenance:created=>updates.maintenance(created),setStatus:text=>$('status').textContent=text});
$('settings').onclick=async()=>{
    if(busy)return;menu.close();error(null);$('settings-dialog').showModal();
    appearance.refresh();
    try{await dataSettings.refresh();}catch(e){$('settings-error').textContent=String(e);}
};
if(isWeb)window.notenticaPlatform.beforeMaintenance=async()=>{if(busy)throw Error('Дождитесь завершения операции.');await flush();session?.flush();};
if(isWeb)document.getElementById('web-logout').onclick=()=>runAction(async()=>{await flush();session?.flush();await invoke('logout');location.assign('../');});
$('settings-close').onclick=()=>$('settings-dialog').close();
let infoLoaded=false;
async function loadInfo(){
 if(infoLoaded)return;
 try{const info=await invoke('app_info');$('info-name').textContent=info.name;$('info-version').textContent='Версия '+info.version;infoLoaded=true;}
 catch(e){$('info-version').textContent='Не удалось прочитать версию';$('info-error').textContent=e.message||String(e);}
}
function openProject(event){event.preventDefault();if(event.type==='auxclick'&&event.button!==1)return;invoke('open_project_page',{page:event.currentTarget.id==='info-issues'?'issues':'repository'}).catch(e=>{$('info-error').textContent=e.message||String(e);});}
for(const id of ['info-github','info-issues']){$(id).onclick=openProject;$(id).onauxclick=openProject;}

document.querySelectorAll('[data-settings-page]').forEach(button=>button.onclick=()=>{
    const page=button.dataset.settingsPage;document.querySelectorAll('[data-settings-page]').forEach(b=>{b.classList.toggle('active',b===button);b.setAttribute('aria-pressed',String(b===button));});
    document.querySelectorAll('.settings-layout > section').forEach(section=>{section.hidden=section.id!==page+'-settings';});
    if(page==='data')void dataSettings.usage();
    if(page==='info')void loadInfo();
});
$('all-notes').onclick=()=>chooseFolder(null);$('trash').onclick=()=>chooseFolder('trash');
$('delete-note').onclick=()=>{if(current)deleteNote(current.id);};
function versionDate(value){const date=new Date(Number(BigInt(value)/1000000n));return date.toLocaleString('ru-RU');}
async function previewVersion(revision,button){
    const request=++previewRequest;historySelection=undefined;$('version-restore').disabled=true;$('history-error').textContent='';
    try{const result=await invoke('load_revision',{id:current.id,revision});if(request!==previewRequest||!$('history-dialog').open)return;
        $('version-title').textContent=result.title||'Без названия';
        showPreview(result.html);
        historySelection=revision;$('version-restore').disabled=current.deleted;
        $('versions').querySelectorAll('button').forEach(b=>b.classList.toggle('active',b===button));
    }catch(e){if(request===previewRequest)$('history-error').textContent=String(e);}
}
function showHistory(id){return runAction(async()=>{
    if(current?.id!==id)await openNote(id);
    const versions=await invoke('list_revisions',{id:current.id});$('versions').replaceChildren();historySelection=undefined;$('version-restore').disabled=true;$('history-error').textContent='';$('version-title').textContent='Выберите версию';showPreview('');
    if(current.has_original??Boolean(current.original)){
        const original=document.createElement('button');original.textContent='Оригинал из архива';
        original.onclick=()=>previewVersion(null,original);$('versions').append(original);
    }else if(!versions.length)$('version-title').textContent='История пока пуста';
    for(const v of versions){const b=document.createElement('button'),label=document.createElement('span'),date=document.createElement('small');label.textContent=v.title||'Без названия';date.textContent='Сохранено в истории: '+versionDate(v.saved_at);b.append(label,date);b.onclick=()=>previewVersion(v.id,b);$('versions').append(b);}
    $('history-dialog').showModal();
});}
$('history').onclick=()=>{if(current)showHistory(current.id);};
$('history-close').onclick=()=>$('history-dialog').close();
$('version-restore').onclick=()=>runAction(async()=>{
    if(historySelection===undefined||current.deleted)return;
    const id=current.id;await invoke('restore_revision',{id,revision:historySelection,expected:current.version});
    await indexPending();await refresh();await openNote(id);drawer(null);$('history-dialog').close();$('status').textContent='Версия восстановлена. Предыдущий текст сохранён в истории.';
});
$('insert-code').onclick=()=>editor.insertHtml('<pre><code>Введите команду</code></pre><p><br></p>');
$('insert-table').onclick=()=>editor.insertHtml('<table><tr><th>Название</th><th>Значение</th></tr><tr><td>Пример</td><td>—</td></tr></table><p><br></p>');
$('insert-link').onclick=()=>{$('link-url').value='';$('link-error').textContent='';$('link-dialog').showModal();$('link-url').focus();};
$('link-cancel').onclick=()=>$('link-dialog').close();
$('link-form').onsubmit=e=>{e.preventDefault();try{const url=new URL($('link-url').value);if(!['https:','http:','mailto:'].includes(url.protocol))throw Error('Разрешены ссылки https, http и mailto.');editor.command('createLink',url.href);$('link-dialog').close();}catch(e){$('link-error').textContent=e.message;}};
$('title').addEventListener('input',markDirty);$('search').addEventListener('input',()=>{searchFocus?.clear();render();});
$('save').onclick=()=>flush(null,true).catch(()=>{});
// These two actions must bypass runAction's automatic flush of the stale version.
$('force-save').onclick=async()=>{
    const note=current;
    if(busy||!note?.conflict)return;
    clearTimeout(timer);setBusy(true);
    try{
        const latest=await invoke('load_note',{id:note.id});
        if(latest.deleted)throw Error('Заметка в корзине. Скачайте свои изменения перед восстановлением заметки.');
        $('data-confirm-dialog').inert=false;
        const ok=await dataSettings.confirm('Сохранить принудительно?',
            'Ваши правки заменят заголовок и текст заметки «'+latest.title+'». Предыдущая версия останется в истории.',
            'Сохранить принудительно');
        if(!ok||current!==note)return;
        await flush(latest.version);
        note.folder_id=latest.folder_id;
        await refresh();
    }catch(e){error(e);}
    finally{setBusy(false);render();}
};
$('download-draft').onclick=async()=>{
    if(busy||!current?.conflict)return;
    const title=$('title').value,html=editor.serialize();
    try{
        if(isWeb)downloadDraft(title,html);
        else if(!await invoke('download_draft',{title,html:exportHtml(html)}))return;
        $('status').textContent=(isWeb?'Скачивание началось.':'HTML-файл сохранён.')+' Изменения в заметке не сохранены.';
    }catch(e){error(e);}
};
$('new').onclick=()=>runAction(async()=>{
    const id=await invoke('new_note',{folderId:activeFolder});await refresh();await openNote(id);drawer(null);
    activeFolder=current.folder_id;$('search').value='';$('status').textContent='Новая заметка создана';
});
function folderDialog(id=null){
    const folder=folders.find(f=>f.id===id);folderEditing=id;
    $('folder-dialog-title').textContent=id===null?'Новая папка':'Переименовать папку';$('folder-name').value=folder?.name||'';$('folder-error').textContent='';
    $('folder-dialog').showModal();$('folder-name').focus();$('folder-name').select();
}
$('new-folder').onclick=()=>folderDialog();
$('folder-form').onsubmit=e=>{e.preventDefault();runAction(async()=>{
    const name=$('folder-name').value;
    if(folderEditing===null){activeFolder=await invoke('create_folder',{name});$('search').value='';}
    else await invoke('rename_folder',{id:folderEditing,name});
    await refresh();$('folder-dialog').close();if(folderEditing===null)drawer('notes');$('status').textContent=folderEditing===null?'Папка создана':'Название папки сохранено';
});};
$('folder-cancel').onclick=()=>{$('folder-dialog').close();error(null);};
function removeFolder(id){return runAction(async()=>{
    await invoke('delete_empty_folder',{id});if(activeFolder===id)activeFolder=null;await refresh();
});}
function showMove(id){return runAction(async()=>{
    const note=await invoke('load_note',{id});moveTarget=id;$('move-title').textContent=note.title;
    $('note-folder').replaceChildren();for(const f of folders){const option=document.createElement('option');option.value=f.id;option.textContent=f.name;$('note-folder').append(option);}
    $('note-folder').value=note.folder_id;$('move-error').textContent='';$('move-dialog').showModal();
});}
$('move-cancel').onclick=()=>$('move-dialog').close();
$('move-form').onsubmit=e=>{e.preventDefault();runAction(async()=>{
    const id=moveTarget,folderId=Number($('note-folder').value),note=await invoke('load_note',{id});
    const version=await invoke('move_note',{id,folderId,expected:note.version});
    if(current?.id===id){current.version=version;current.folder_id=folderId;activeFolder=current.deleted?'trash':folderId;$('search').value='';}
    await refresh();$('move-dialog').close();$('status').textContent='Заметка перемещена';
});};
function showRename(id){return runAction(async()=>{
    const note=await invoke('load_note',{id});renameTarget=id;$('note-name').value=note.title;$('rename-error').textContent='';$('rename-dialog').showModal();$('note-name').select();
});}
$('rename-cancel').onclick=()=>$('rename-dialog').close();
$('rename-form').onsubmit=e=>{e.preventDefault();runAction(async()=>{
    const id=renameTarget,title=$('note-name').value.trim(),note=await invoke('load_note',{id});
    const version=await invoke('rename_note',{id,title,expected:note.version});
    if(current?.id===id){current.version=version;current.title=title;$('title').value=title;}
    await refresh();$('rename-dialog').close();$('status').textContent='Название сохранено';
});};
function pinNote(id,pinned){return runAction(async()=>{
    const note=await invoke('load_note',{id});const version=await invoke('pin_note',{id,pinned,expected:note.version});
    if(current?.id===id)current.version=version;await refresh();
});}
function pinFolder(id,pinned){return runAction(async()=>{await invoke('pin_folder',{id,pinned});await refresh();});}
function deleteNote(id){return runAction(async()=>{
    const note=await invoke('load_note',{id}),deleted=!note.deleted;
    const version=await invoke('set_deleted',{id,deleted,expected:note.version});
    if(deleted){
        openTabs=openTabs.filter(tab=>tab!==id);
        editorSessions.delete(id);scrollPositions.delete(id);
        if(current?.id===id){
            clearCurrent();
            const next=openTabs.find(tab=>rows.some(r=>r.id===tab&&!r.deleted));
            if(next)await openNote(next);else drawer('notes');
        }
    }else if(current?.id===id){current.deleted=false;current.version=version;activeFolder=current.folder_id;}
    await refresh();$('status').textContent=deleted?'Заметка в корзине. Её можно восстановить.':'Заметка восстановлена';
});}
async function refreshAfterCleanup(){
    await refresh();
    const valid=new Set(rows.map(n=>n.id));openTabs=openTabs.filter(id=>valid.has(id));
    for(const id of editorSessions.keys())if(!valid.has(id))editorSessions.delete(id);
    for(const id of scrollPositions.keys())if(!valid.has(id))scrollPositions.delete(id);
    if(current?.deleted&&!valid.has(current.id)){if(openTabs.length)await openNote(openTabs[0]);else clearCurrent();}
}
async function purgeNotes(id=null){
    if(busy)return;let preview;
    await runAction(async()=>{preview=await invoke('prepare_purge',{id});});if(!preview)return;
    if(!await dataSettings.confirm('Удалить навсегда?',`Заметок: ${preview.notes}. Версий истории: ${preview.revisions}. Они будут удалены из приложения. Перед удалением будет создана полная страховочная копия.`)){
        await invoke('cancel_purge').catch(()=>{});return;
    }
    await runAction(async()=>{
        const safety=await invoke('confirm_purge',{ticket:preview.ticket});await refreshAfterCleanup();
        $('status').textContent='Удалено. Страховочная копия: '+safety;
    });
}
$('empty-trash').onclick=()=>purgeNotes();
function noteMenu(id,anchor,point,isTab=false){
    if(busy)return;const note=rows.find(n=>n.id===id);if(!note)return;
    menu.open([
        {id:'rename',icon:'rename',label:'Переименовать',disabled:note.deleted,action:()=>showRename(id)},
        {id:'move',icon:'move',label:'Переместить в папку…',action:()=>showMove(id)},
        {id:'pin',icon:'pin',label:note.pinned?'Открепить':'Закрепить вверху',disabled:note.deleted,action:()=>pinNote(id,!note.pinned)},
        {separator:true},
        {id:'history',icon:'history',label:'История изменений',action:()=>showHistory(id)},
        {id:'trash',icon:note.deleted?'restore':'trash',label:note.deleted?'Восстановить':'В корзину',destructive:!note.deleted,action:()=>deleteNote(id)},
        ...(note.deleted?[{id:'purge',icon:'trash',label:'Удалить навсегда…',destructive:true,action:()=>purgeNotes(id)}]:[]),
        ...(isTab?[{separator:true},
            {id:'close-tab',icon:'close',label:'Закрыть вкладку',action:()=>closeTabs(id)},
            {id:'close-other-tabs',icon:'close',label:'Закрыть остальные',disabled:openTabs.length<2,action:()=>closeTabs(id,true)}]:[])
    ],anchor,point);
}
function folderMenu(id,anchor,point){
    if(busy)return;const folder=folders.find(f=>f.id===id);if(!folder)return;
    menu.open([
        {id:'rename',icon:'rename',label:'Переименовать',action:()=>folderDialog(id)},
        {id:'pin',icon:'pin',label:folder.pinned?'Открепить':'Закрепить вверху',action:()=>pinFolder(id,!folder.pinned)},
        {separator:true},
        {id:'delete',icon:'trash',label:'Удалить пустую папку',disabled:rows.some(n=>n.folder_id===id),destructive:true,action:()=>removeFolder(id)}
    ],anchor,point);
}
function openTargetMenu(target,point){
    const tab=target.closest('[data-tab-note-id]');
    if(tab){noteMenu(Number(tab.dataset.tabNoteId),tab,point,true);return true;}
    const folder=target.closest('[data-folder-id]'),note=target.closest('[data-note-id],[data-tab-id]');
    if(folder){folderMenu(Number(folder.dataset.folderId),folder,point);return true;}
    if(note){noteMenu(Number(note.dataset.noteId||note.dataset.tabId),note,point);return true;}return false;
}
document.addEventListener('contextmenu',e=>{if(openTargetMenu(e.target,{x:e.clientX,y:e.clientY}))e.preventDefault();});
document.addEventListener('keydown',e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))if(openTargetMenu(e.target)){e.preventDefault();}});
$('list-menu').onclick=e=>folderMenu(activeFolder,e.currentTarget);
$('note-menu').onclick=e=>{if(current)noteMenu(current.id,e.currentTarget);};
$('import').onclick=()=>runAction(async()=>{
    const id=await invoke('start_import');if(!id)return;$('settings-dialog').close();
    await progress('Импорт заметок',async p=>{
        p.onCancel(()=>invoke('cancel_import',{id}).catch(()=>{}));
        let result;for(;;){const state=await invoke('import_status',{id});p.update(`${state.stage}: ${state.completed} из ${state.total}`,state.completed,state.total);
            if(state.done){if(state.cancelled)throw new Cancelled();if(state.error)throw new Error(state.error);result=state.result;break;}await new Promise(r=>setTimeout(r,150));
        }
        p.finishing();await indexPending((n)=>p.update(`Подготовка поиска: ${n}`,0,0));await refresh();
        if(!current&&rows.length){activeFolder=null;await openNote(rows[0].id);}
        $('status').textContent=result.imported?'Импортировано заметок: '+result.notes:'Этот набор уже импортирован';
    });
});
$('export-html').onclick=()=>runAction(async()=>{
    const info=await invoke('start_html_export');if(!info)return;$('settings-dialog').close();let finished=false;
    try{await progress('Экспорт в HTML',async p=>{
        let count=0;for(;;){p.check();const note=await invoke('next_html_export',{ticket:info.ticket});if(!note)break;
            const html=exportHtml(note.html);p.check();await invoke('append_html_export',{ticket:info.ticket,id:note.id,html});
            p.update(`Подготовлено заметок: ${++count} из ${info.total}`,count,info.total);await new Promise(r=>setTimeout(r,0));
        }
        p.check();p.finishing();const path=await invoke('finish_html_export',{ticket:info.ticket});finished=true;$('status').textContent='HTML-архив сохранён: '+path;
    });}finally{if(!finished)await invoke('cancel_html_export',{ticket:info.ticket}).catch(()=>{});}
});
$('backup').onclick=()=>runAction(async()=>{$('settings-dialog').close();if(await invoke('backup'))$('status').textContent='Резервная копия сохранена';});
document.querySelectorAll('[data-format]').forEach(button=>button.onclick=()=>editor.command(button.dataset.format,button.dataset.value||null));
const sourceDialog=createSourceDialog(editor,{save:flush});
$('html-paste').onclick=()=>runAction(()=>sourceDialog.open('insert'));
$('html-edit').onclick=()=>runAction(()=>sourceDialog.open('edit'));
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();flush(null,true).catch(()=>{});}});
window.notenticaRequestClose=async()=>{
    if(starting){await invoke('close_window');return;}
    if(busy){$('status').textContent='Дождитесь завершения текущего действия';return;}
    try{await flush();session.flush();await invoke('close_window');}catch(e){error(e);}
};
async function start(){
    setBusy(true);
    const initialAppearance=invoke('system_appearance').catch(()=>({dark:null,accent:null}));
    await editor.init();
    searchFocus=createSearchFocus(editor);
    if(!isWeb)createInterfaceZoom(invoke,editor);readability=createReadability(editor,{getNote:()=>current,runAction,save:flush});appearance=createAppearance(invoke,editor,await initialAppearance);appearance.apply();
    session=createSession(()=>{rememberScroll();return {tabs:openTabs,active:current?.id||null,folder:activeFolder,search:$('search').value,scroll:[...scrollPositions].filter(([id])=>openTabs.includes(id))};});
    const saved=session.connect(await invoke('storage_location',{session:true}));
    editor.doc.addEventListener('scroll',()=>session.schedule(),true);window.addEventListener('beforeunload',e=>{session.flush();if(isWeb&&current&&current.changed>current.saved){e.preventDefault();e.returnValue='';}});
    await indexPending();await refresh();
    if(saved){
        openTabs=saved.tabs.filter(id=>rows.some(n=>n.id===id));scrollPositions=new Map(saved.scroll.filter(([id])=>openTabs.includes(id)));
        activeFolder=saved.folder==='trash'||folders.some(f=>f.id===saved.folder)?saved.folder:null;$('search').value=saved.search;
        const id=openTabs.includes(saved.active)?saved.active:openTabs[0];if(id)await openNote(id);else clearCurrent();
    }else{
        const active=rows.filter(n=>!n.deleted);
        if(narrow.matches&&isWeb)active.sort((a,b)=>Number(b.version)-Number(a.version));
        if(active.length)await openNote(active[0].id);else clearCurrent();
    }
    session.activate();if(!current)drawer("notes");setBusy(false);render();starting=false;window.notenticaStartup?.finish();
    editor.doc.addEventListener('pointerdown',updates.activity,true);editor.doc.addEventListener('keydown',updates.activity,true);editor.doc.addEventListener('wheel',updates.activity,{capture:true,passive:true});
    dataSettings.automatic().finally(()=>updates.start());
    if(await invoke('smoke_enabled')){
        const data=await(await fetch('clipboard-cases.json')).json();const report=await runEditorChecks(data);
        report.storageNotes=rows.length;await invoke('smoke_report',{report});
    }
}
start().catch(async e=>{window.notenticaStartup?.fail(e);error(e);try{if(await invoke('smoke_enabled'))await invoke('smoke_report',{report:{passed:false,error:String(e)}});}catch(_){}});

export {editor};
