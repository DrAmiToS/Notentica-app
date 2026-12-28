import {icon} from './icons.js';

const listSelector='ul[data-notentica-checklist="true"]';
const element=node=>node?.nodeType===1?node:node?.parentElement;
const itemAt=(editor)=>element(editor.tiny.selection.getRng().startContainer)?.closest('li');
const isTask=li=>li?.parentElement?.matches(listSelector);
function changed(editor){
    editor.decorate(editor.body);editor.captureRange();editor.tiny.nodeChanged();editor.changed();editor.status();
}
function plainFragment(range){
    const fragment=range.cloneContents();
    fragment.querySelectorAll('[data-nt-ui]').forEach(n=>n.remove());
    return fragment.textContent;
}

// Transient controls; only UL/LI attributes are stored in the note. No form
// inputs or scripts from imported HTML need to be allowed by the sanitizer.
export function decorateChecklists(editor,root){
    root.querySelectorAll('[data-nt-check]').forEach(button=>{
        if(!isTask(button.parentElement))button.remove();
    });
    for(const li of root.querySelectorAll(listSelector+'>li')){
        let button=li.querySelector(':scope > [data-nt-check]');
        if(!button){
            button=editor.doc.createElement('button');button.type='button';button.contentEditable='false';
            button.dataset.ntUi='';button.dataset.ntCheck='';button.setAttribute('data-mce-bogus','all');
            button.setAttribute('role','checkbox');button.innerHTML=icon('check');li.prepend(button);
        }
        const checked=li.getAttribute('data-notentica-checked')==='true';
        button.setAttribute('aria-checked',String(checked));button.setAttribute('aria-label',checked?'Отметить невыполненным':'Отметить выполненным');
        button.disabled=!!editor.readOnly;
    }
}

export function installBlockEditing(editor){
    const ed=editor.tiny;
    ed.on('BeforeExecCommand',event=>{
        if(!['insertunorderedlist','insertorderedlist'].includes(event.command.toLowerCase()))return;
        const li=itemAt(editor);if(!isTask(li)||editor.readOnly)return;
        event.preventDefault();
        ed.undoManager.transact(()=>{
            const list=li.parentElement;list.removeAttribute('data-notentica-checklist');
            for(const child of list.children)child.removeAttribute('data-notentica-checked');
            editor.decorate(editor.body);
            if(event.command.toLowerCase()==='insertorderedlist')ed.execCommand(event.command,false,event.value);
            else list.style.listStyleType=event.value?.['list-style-type']||'disc';
        });changed(editor);
    });
    ed.ui.registry.addToggleMenuItem('ntChecklist',{
        text:'Чеклист',icon:'checklist',onAction:()=>{
            if(editor.readOnly)return;
            ed.undoManager.transact(()=>{
                let li=itemAt(editor),list=isTask(li)?li.parentElement:null;
                if(list){list.removeAttribute('data-notentica-checklist');
                    for(const child of list.children)child.removeAttribute('data-notentica-checked');
                }else{
                    if(li?.parentElement.tagName!=='UL')ed.execCommand('InsertUnorderedList');
                    li=itemAt(editor);list=li?.parentElement;
                    if(list?.tagName==='UL'){
                        list.setAttribute('data-notentica-checklist','true');list.style.removeProperty('list-style-type');
                        for(const child of list.children)child.removeAttribute('data-notentica-checked');
                    }
                }
                editor.decorate(editor.body);
            });changed(editor);
        },onSetup:api=>{
            const update=()=>api.setActive(!!isTask(itemAt(editor)));update();ed.on('NodeChange',update);return ()=>ed.off('NodeChange',update);
        }
    });
    editor.body.addEventListener('mousedown',event=>{
        if(event.target.closest('[data-nt-check]'))event.preventDefault();
    },true);
    editor.body.addEventListener('click',event=>{
        const button=event.target.closest('[data-nt-check]');if(!button)return;
        event.preventDefault();event.stopImmediatePropagation();
        if(editor.readOnly||!isTask(button.parentElement))return;
        ed.undoManager.transact(()=>{
            const li=button.parentElement;
            if(li.getAttribute('data-notentica-checked')==='true')li.removeAttribute('data-notentica-checked');
            else li.setAttribute('data-notentica-checked','true');
            decorateChecklists(editor,editor.body);
        });changed(editor);
    },true);
    editor.body.addEventListener('keydown',event=>{
        if(editor.readOnly||event.isComposing)return;
        const control=event.target.closest('[data-nt-check]');
        if(control&&(event.key===' '||event.key==='Enter')){
            event.preventDefault();event.stopImmediatePropagation();control.click();return;
        }
        if(event.key!=='Enter'||event.altKey||event.target.closest('[data-nt-ui]'))return;
        const range=ed.selection.getRng(),pre=element(range.startContainer)?.closest('pre');
        if(pre&&pre.contains(range.endContainer)){
            event.preventDefault();event.stopImmediatePropagation();
            ed.undoManager.transact(()=>{
                range.deleteContents();
                const tail=range.cloneRange();tail.selectNodeContents(pre);tail.setStart(range.startContainer,range.startOffset);
                if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!/\S/.test(plainFragment(tail))){
                    const p=editor.doc.createElement('p');p.append(editor.doc.createElement('br'));pre.after(p);
                    ed.selection.setCursorLocation(p,0);
                }else{
                    const newline=editor.doc.createTextNode('\n');range.insertNode(newline);range.setStart(newline,1);range.collapse(true);
                    // A final newline needs a rendering sentinel; it is never saved.
                    if(!/\S/.test(plainFragment(tail))&&!pre.querySelector('br[data-mce-bogus]')){
                        const br=editor.doc.createElement('br');br.setAttribute('data-mce-bogus','1');newline.after(br);
                    }
                    ed.selection.setRng(range);
                }
            });changed(editor);ed.selection.scrollIntoView();return;
        }
        const li=itemAt(editor);
        if(isTask(li)&&!event.shiftKey&&!event.ctrlKey&&!event.metaKey){
            event.preventDefault();event.stopImmediatePropagation();
            ed.undoManager.transact(()=>{
                ed.execCommand('mceInsertNewLine',false,{});
                const next=itemAt(editor);
                if(next!==li&&isTask(next))next.removeAttribute('data-notentica-checked');
                editor.decorate(editor.body);
            });changed(editor);
        }
    },true);
}
