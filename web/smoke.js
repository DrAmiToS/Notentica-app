import {HtmlEditor,codeText} from './tiny-editor.js';
const sleep=()=>new Promise(resolve=>setTimeout(resolve,10));
export async function runEditorChecks(data){
    const checks=[];function check(ok,name){checks.push({name,passed:!!ok});if(!ok)throw new Error(name);}
    const frame=document.createElement('iframe');frame.setAttribute('sandbox','allow-same-origin allow-scripts');frame.style.cssText='position:fixed;left:-2000px;top:0;width:900px;height:650px';document.body.append(frame);
    let requests=[],copied='',persisted=0,changes=0;
    const editor=new HtmlEditor(frame,{loadImage:async url=>{requests.push(url);return {data_url:data.sampleImage,final_url:url};},copy:async text=>{copied=text;},changed:()=>{changes++;},persist:async()=>{persisted++;}});
    try{
        await editor.init();
        for(const entry of data.cases){
            editor.setHtml(entry.html);
            if(entry.code!==null){
                const block=editor.body.querySelector('pre');check(codeText(block)===entry.code,entry.name+': exact code incl. whitespace');
                block.querySelector('[data-nt-code-button]').click();await sleep();check(copied===entry.code,entry.name+': copy button');
            }
            check(!editor.serialize().includes('data-nt-code-button'),entry.name+': controls excluded from saved HTML');
        }
        check(requests.length===0,'no image requests on open');
        check(!editor.body.querySelector('script,iframe,form,svg,[onerror]'),'unsafe markup removed');
        check(!editor.body.querySelector('img[src^="http"],img[srcset]'),'no external src/srcset enters live document');
        const chat=data.cases.find(x=>x.name==='chat');editor.setHtml(chat.html);
        const columns=[...editor.body.querySelectorAll('[style]')].find(n=>n.style.display==='flex');
        check(columns.children[1].getBoundingClientRect().left>columns.children[0].getBoundingClientRect().left,'flex layout retained');
        check(!!editor.body.querySelector('details summary')&&!!editor.body.querySelector('table'),'details and table retained');
        const article=data.cases.find(x=>x.name==='article');editor.setHtml(article.html);
        let record=[...editor.records.values()][0];await editor.load(record,false);
        check(requests.length===1&&persisted===0,'preview fetches only on click; no persistence');
        check(!!record.box.querySelector('img[src^="data:"]'),'preview displays downloaded image');
        editor.insertHtml('<p>Локальная правка после просмотра</p>');
        const previewSaved=editor.serialize();
        check(previewSaved.includes('https://images.example.invalid/article.png')&&!previewSaved.includes(data.sampleImage),'editing after preview does not embed image');
        editor.setHtml(previewSaved);check(!editor.body.querySelector('img[src^="data:"]'),'reopening forgets preview');
        record=[...editor.records.values()][0];await editor.load(record,true);
        check(persisted===1,'embed asks application to commit');
        const embedded=editor.serialize();check(embedded.includes(data.sampleImage)&&embedded.includes('data-notentica-source'),'embed keeps local data and source URL');
        editor.setHtml(embedded);check(editor.externalCount()===0&&editor.serialize().includes(data.sampleImage),'embedded image reopens offline');
        editor.setHtml(article.html);const original=editor.serialize();const before=changes;
        editor.loadImage=async()=>{throw new Error('test network error');};record=[...editor.records.values()][0];await editor.load(record,false);
        check(editor.serialize()===original&&changes===before&&record.label.textContent.includes('Не удалось загрузить'),'network failure leaves content unchanged');
        editor.loadImage=async url=>({data_url:data.sampleImage,final_url:url});editor.persist=async()=>{throw new Error('test disk full');};await editor.load(record,true);
        check(editor.serialize().includes(data.sampleImage),'failed commit keeps local image available for retry');
        editor.setHtml(article.html);record=[...editor.records.values()][0];let resolve;
        editor.loadImage=()=>new Promise(r=>{resolve=r;});const pending=editor.load(record,false);
        editor.setHtml('<p>Другая заметка</p>');resolve({data_url:data.sampleImage});await pending;
        check(editor.serialize()==='<p>Другая заметка</p>','late image result cannot alter another note');
        editor.setHtml('<p>Начало</p>');
        const event=new Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(event,'clipboardData',{value:{getData:type=>type==='text/html'?chat.html:''}});editor.body.dispatchEvent(event);
        const pastedCode=editor.body.querySelector('pre');
        check(!!editor.body.querySelector('table')&&!!pastedCode&&codeText(pastedCode)===chat.code,'HTML clipboard paste preserves table and code');
        const round=editor.serialize();editor.setHtml(round);check(codeText(editor.body.querySelector('pre'))===chat.code,'web editor round-trip keeps command text');
        const bytes=Uint8Array.from(atob(data.sampleImage.split(',')[1]),c=>c.charCodeAt(0));
        const localFile=new File([bytes],'synthetic.png',{type:'image/png'});
        editor.setHtml('<p>Локальная картинка</p>');await editor.insertLocalImages([localFile]);
        check(editor.body.querySelectorAll('img').length===1&&editor.serialize().includes(data.sampleImage),'local file embeds offline');
        const imageHtml=editor.serialize(),imageSession=editor.captureSession();
        editor.setHtml('<p>Другая вкладка</p>');editor.setHtml(imageHtml);editor.restoreSession(imageSession);
        editor.tiny.undoManager.undo();check(editor.body.querySelectorAll('img').length===0,'one undo removes local image after tab restore');
        editor.tiny.undoManager.redo();check(editor.serialize().includes(data.sampleImage),'redo restores local image after tab restore');
        const localPending=editor.insertLocalImages([localFile]);editor.setHtml('<p>Новая заметка</p>');await localPending;
        check(editor.serialize()==='<p>Новая заметка</p>','late local file cannot alter another note');
        return {passed:true,engine:navigator.userAgent,checks};
    }catch(error){return {passed:false,engine:navigator.userAgent,error:error.message,checks};}
    finally{editor.destroy();}
}
