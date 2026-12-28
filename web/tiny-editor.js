import {externalUrl} from './external-links.js';
import {stripSearchDisclosure} from './search-focus.js';
import {installSyntax,installCodeControls} from './code-presentation.js';
import {readLocalImages} from './local-images.js';
import {icon} from './icons.js';
import {installBlockEditing,decorateChecklists} from './block-editing.js';
import {HtmlEditor as LegacyEditor,sanitize,codeText,frameStyle} from './editor.js';
export {sanitize,codeText} from './editor.js';

// Keep the storage/loader contract while replacing only the editing engine.
export class HtmlEditor extends LegacyEditor {
    async init(){
        const input=document.createElement('textarea');input.id=this.frame.id||'editor-check-'+(++LegacyEditor.sequence);
        this.frame.replaceWith(input);this.input=input;this.loading=true;
        const [tiny]=await tinymce.init({target:input,license_key:'gpl',base_url:'tinymce',suffix:'.min',language:'ru',language_url:'tinymce/ru.js',
            skin:false,content_css:false,content_style:frameStyle+'.mce-content-body .mce-offscreen-selection{left:-2000000px;max-width:1000000px;position:absolute}body{background:transparent}pre code{background:transparent}.mce-content-body [contenteditable=false]{cursor:default}.mce-item-selected{outline:2px solid #718bad}',
            content_security_policy:"default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
            plugins:'lists advlist link image table code searchreplace visualblocks charmap',menubar:false,
            toolbar:'undo redo | blocks | bold italic underline | ntLists ntParagraph | ntInsert | fontsizeinput ntAppearance | ntTools ntSave',
            block_formats:'Абзац=p;Заголовок 1=h1;Заголовок 2=h2;Заголовок 3=h3;Цитата=blockquote;Блок кода=pre',
            font_family_formats:'Системный=system-ui,sans-serif;Arial=Arial,Helvetica,Liberation Sans,sans-serif;Arial Black=Arial Black,Arial,sans-serif;Comic Sans MS=Comic Sans MS,cursive;Courier New=Courier New,Liberation Mono,monospace;Georgia=Georgia,serif;Helvetica Neue=Helvetica Neue,Helvetica,Arial,Liberation Sans,sans-serif;Helvetica=Helvetica,Arial,Liberation Sans,sans-serif;Impact=Impact,DejaVu Sans Condensed,sans-serif;Lucida Grande=Lucida Grande,Lucida Sans Unicode,sans-serif;Tahoma=Tahoma,Verdana,sans-serif;Times New Roman=Times New Roman,Liberation Serif,serif;Verdana=Verdana,Geneva,sans-serif;Моноширинный=Consolas,Liberation Mono,monospace',
            font_size_input_default_unit:'px',
            file_picker_types:'image',file_picker_callback:(callback)=>this.pickImage(callback),
            toolbar_mode:'sliding',resize:false,statusbar:false,promotion:false,branding:false,
            automatic_uploads:false,image_uploadtab:false,paste_data_images:true,images_upload_handler:()=>Promise.reject('Загрузка на сервер отключена.'),
            link_context_toolbar:true,convert_urls:false,entity_encoding:'raw',browser_spellcheck:false,contextmenu:'link image table',
            // PRE already defines the editing boundary. Inline CODE caret guards
            // inject invisible characters that otherwise leak into copied commands.
            inline_boundaries_selector:'a[href],code:not(pre code),span.mce-annotation',
            extended_valid_elements:'a[href|target|rel|id|name|title|class|style|aria-label]',
            setup:ed=>{
                this.tiny=ed;
                for(const [name,key] of [['ntCode','code'],['ntHtml','paste'],['ntSource','html'],['ntSave','save']])ed.ui.registry.addIcon(name,icon(key));
                ed.ui.registry.addButton('ntCode',{icon:'ntCode',tooltip:'Блок кода',onAction:()=>this.insertHtml('<pre><code>Введите команду</code></pre><p><br></p>')});
                ed.ui.registry.addButton('ntHtml',{icon:'ntHtml',tooltip:'Вставить HTML / Markdown',onAction:()=>document.getElementById('html-paste')?.click()});
                ed.ui.registry.addButton('ntSource',{icon:'ntSource',tooltip:'HTML-код заметки',onAction:()=>document.getElementById('html-edit')?.click()});
                ed.ui.registry.addButton('ntSave',{icon:'ntSave',tooltip:'Сохранить · Ctrl+S',onAction:()=>document.getElementById('save')?.click()});
                ed.ui.registry.addMenuItem('ntIndent',{text:'Увеличить отступ',icon:'indent',onAction:()=>ed.execCommand('Indent')});
                ed.ui.registry.addMenuItem('ntOutdent',{text:'Уменьшить отступ',icon:'outdent',onAction:()=>ed.execCommand('Outdent')});
                ed.ui.registry.addToggleMenuItem('ntQuote',{text:'Цитата',icon:'quote',onAction:()=>ed.execCommand('mceBlockQuote'),onSetup:api=>{
                    const update=()=>api.setActive(ed.queryCommandState('mceBlockQuote'));update();ed.on('NodeChange',update);return ()=>ed.off('NodeChange',update);
                }});
                // Reuse native menus (including list styles and color palettes).
                for(const [name,tooltip,iconName,items] of [
                    ['ntLists','Списки','unordered-list','bullist numlist | ntChecklist'],
                    ['ntParagraph','Абзац','align-left','align | ntIndent ntOutdent | ntQuote'],
                    ['ntInsert','Вставка','plus','link image inserttable | ntCode ntHtml'],
                    ['ntAppearance','Оформление текста','typography','fontfamily | forecolor backcolor | removeformat'],
                    ['ntTools','Инструменты','preferences','searchreplace | ntSource']
                ])ed.ui.registry.addMenuButton(name,{icon:iconName,tooltip,fetch:callback=>callback(items)});
                for(const [name,text,iconName,action] of [
                    ['ntCode','Блок кода','ntCode',()=>this.insertHtml('<pre><code>Введите команду</code></pre><p><br></p>')],
                    ['ntHtml','Вставить HTML / Markdown','ntHtml',()=>document.getElementById('html-paste')?.click()],
                    ['ntSource','HTML-код заметки','ntSource',()=>document.getElementById('html-edit')?.click()]
                ])ed.ui.registry.addMenuItem(name,{text,icon:iconName,onAction:action});
                ed.on('BeforeSetContent PastePreProcess',event=>{event.content=this.prepare(event.content);});
                ed.on('PreInit',()=>{
                    ed.serializer.addAttributeFilter('data-nt-search-open',nodes=>{for(const node of nodes){node.attr('open',null);node.attr('data-nt-search-open',null);}});
                    // Serializer filters strip transient UI from saved HTML.
                    // Temporary previews and UI must never enter either of them.
                    ed.serializer.addNodeFilter('figure,span',nodes=>{
                        for(const node of nodes){const id=node.attr('data-nt-image');if(!id)continue;
                            const record=this.records.get(id);if(!record){node.remove();continue;}
                            const t=document.createElement('template');t.innerHTML=sanitize(record.original);const img=t.content.firstElementChild;
                            if(record.base)img.setAttribute('data-notentica-base-url',record.base);
                            const replacement=new tinymce.html.Node('img',1);for(const attr of img.attributes)replacement.attr(attr.name,attr.value);node.replace(replacement);
                        }
                    });
                });
                ed.on('BeforeAddUndo',event=>{
                    const level=event.level;if(!level)return;
                    if(this.restoringLevel){Object.assign(level,structuredClone(this.restoringLevel));return;}
                    const t=document.createElement('template');t.innerHTML=level.type==='fragmented'?level.fragments.join(''):level.content;
                    t.content.querySelectorAll('[data-nt-ui]').forEach(n=>n.remove());stripSearchDisclosure(t.content);
                    for(const box of t.content.querySelectorAll('[data-nt-image]')){
                        const record=this.records.get(box.getAttribute('data-nt-image'));
                        if(!record){box.remove();continue;}
                        const original=document.createElement('template');original.innerHTML=sanitize(record.original);
                        if(record.base)original.content.firstElementChild.setAttribute('data-notentica-base-url',record.base);
                        box.replaceWith(original.content);
                    }
                    level.type='complete';level.fragments=null;level.content=t.innerHTML;
                    this.normalizeUndoImages(level);if(event.lastLevel)this.normalizeUndoImages(event.lastLevel);
                });
                ed.on('AddUndo Undo Redo',event=>{this.undoPosition=ed.undoManager.data.indexOf(event.level);});
                ed.on('ClearUndos',()=>{this.undoPosition=0;});
                ed.on('SetContent',event=>{if(ed.initialized){this.doc=ed.getDoc();this.body=ed.getBody();if(!event.selection){this.generation++;this.records.clear();}this.decorate(this.body);}});
                ed.on('input change Undo Redo',()=>{if(!this.loading){this.decorate(this.body);this.changed();this.status();}});
                ed.on('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();document.getElementById('save')?.click();}});
                this.handlePaste=e=>{
                    const data=e.clipboardData;if(!data)return;
                    if(this.readOnly){e.preventDefault();return;}
                    e.preventDefault();e.stopImmediatePropagation();
                    if(data.getData('text/html'))this.insertHtml(data.getData('text/html'));
                    else if(data.files?.length)void this.insertLocalImages(data.files);
                    else if(data.getData('text/plain'))this.command('insertText',data.getData('text/plain'));

                };
                ed.on('drop',e=>{e.preventDefault();e.stopImmediatePropagation();this.status('Используйте вставку из буфера.');});
            }
        });
        tiny.getContainer().querySelector('[data-mce-name=fontsizeinput] input')?.setAttribute('aria-label','Размер шрифта');
        this.tiny=tiny;tiny.editorUpload.addFilter(()=>false);this.doc=tiny.getDoc();this.body=tiny.getBody();this.frame=tiny.iframeElement;
        this.body.addEventListener('paste',this.handlePaste,true);
        installBlockEditing(this);
        this.syntax=installSyntax(this.doc);this.clearCodeControls=installCodeControls(this.doc);
        this.doc.addEventListener('click',e=>{if(e.target.closest('a'))e.preventDefault();},true);
        this.doc.addEventListener('mousedown',e=>{if(e.button===1&&e.target.closest('a[href]'))e.preventDefault();},true);
        this.doc.addEventListener('auxclick',e=>{
            const link=e.target.closest('a[href]');if(e.button!==1||!link)return;e.preventDefault();
            const href=link.getAttribute('href');
            if(href.startsWith('#')){try{this.doc.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView({block:'center'});}catch(_){}return;}
            Promise.resolve().then(()=>this.openLink(externalUrl(href))).catch(error=>this.imageError(error));
        },true);
        this.body.addEventListener('mouseup',()=>this.captureRange());this.body.addEventListener('keyup',()=>this.captureRange());
        this.loading=false;
    }
    imageError(error){
        this.tiny.notificationManager.open({type:'error',text:error.message||String(error),timeout:7000});
    }
    async pickImage(callback){
        if(this.readOnly)return;
        this.filePicker?.remove();
        const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/gif,image/webp';input.hidden=true;
        this.filePicker=input;document.body.append(input);
        const generation=this.generation,dialog=document.querySelector('.tox-dialog');
        input.oncancel=()=>input.remove();
        input.onchange=async()=>{
            const file=input.files?.[0];input.remove();if(!file)return;
            try{
                const [image]=await readLocalImages([file]);
                if(generation!==this.generation||this.readOnly||!dialog?.isConnected)return;
                this.checkImageSpace(image.src.length);
                callback(image.src,{alt:''});
            }catch(e){if(generation===this.generation&&!this.readOnly&&dialog?.isConnected)this.imageError(e);}
        };
        input.click();
    }
    checkImageSpace(length){
        if(new TextEncoder().encode(this.serialize()).length+length+1024>32*1024*1024)throw Error('Изображение не помещается в заметку: максимальный размер заметки — 32 МиБ.');
    }
    async insertLocalImages(files){
        if(this.readOnly)return;
        // A live range follows edits, while the generation prevents insertion
        // into another note, restored revision or undo state after async reading.
        const generation=this.generation,range=this.tiny.selection.getRng().cloneRange();
        try{
            const images=await readLocalImages(files);
            if(generation!==this.generation||this.readOnly||!this.body.contains(range.commonAncestorContainer))return;
            this.checkImageSpace(images.reduce((sum,image)=>sum+image.src.length,0));
            const fragment=this.doc.createElement('div');
            for(const image of images){const img=this.doc.createElement('img');img.src=image.src;img.alt='';fragment.append(img);}
            this.range=range;
            this.tiny.undoManager.transact(()=>this.insertHtml(fragment.innerHTML));
        }catch(e){if(generation===this.generation&&!this.readOnly)this.imageError(e);}
    }
    restoreLocalImageSources(root){
        for(const img of root.querySelectorAll('img[src^="blob:"]')){
            const cached=this.tiny?.editorUpload.blobCache.getByUri(img.getAttribute('src'));
            if(cached){img.setAttribute('src','data:'+cached.blob().type+';base64,'+cached.base64());if(img.getAttribute('data-mce-src')?.startsWith('blob:'))img.removeAttribute('data-mce-src');}
        }
    }
    normalizeUndoImages(level){
        const html=level.type==='fragmented'?level.fragments.join(''):level.content;
        if(!html?.includes('blob:'))return;
        const t=document.createElement('template');t.innerHTML=html;this.restoreLocalImageSources(t.content);
        level.type='complete';level.fragments=null;level.content=t.innerHTML;
    }
    prepare(html){
        const t=document.createElement('template');t.innerHTML=String(html);this.restoreLocalImageSources(t.content);
        // Rendering sentinels must not turn into real blank lines on Undo/load.
        t.content.querySelectorAll('pre br[data-mce-bogus]').forEach(n=>n.remove());
        t.innerHTML=sanitize(t.innerHTML);
        t.content.querySelectorAll('pre br').forEach(n=>n.replaceWith('\n'));
        t.content.querySelectorAll('a[href]:empty:not([id])').forEach(n=>n.id='notentica-reference-'+(crypto.randomUUID?.()||Date.now().toString(36)+'-'+(++LegacyEditor.sequence)));
        return t.innerHTML;
    }
    decorate(root,base=''){
        if(!root)return;
        // Keep live controls stable while typing: replacing them can move the
        // caret in PRE. Only restored/cloned controls need their listeners rebuilt.
        this.codeButtons??=new WeakSet();
        root.querySelectorAll('[data-nt-code-button]').forEach(n=>{if(!this.codeButtons.has(n))n.remove();});
        super.decorate(root,base);
        root.querySelectorAll('[data-nt-code-button]').forEach(n=>{n.setAttribute('data-mce-bogus','all');this.codeButtons.add(n);});
        // Restore the visual final line after setContent/Undo as well. Without a
        // sentinel the browser places typed text before a trailing newline.
        for(const pre of root.querySelectorAll('pre')){
            let tail=(pre.querySelector('code')||pre).lastChild;
            while(tail?.nodeType===1&&tail.lastChild)tail=tail.lastChild;
            if(tail?.nodeType===3&&tail.data.endsWith('\n')&&!pre.querySelector('br[data-mce-bogus]')){
                const br=this.doc.createElement('br');br.setAttribute('data-mce-bogus','1');
                tail.after(br);
            }
        }
        decorateChecklists(this,root);
        this.syntax?.schedule();
    }
    placeholder(img,raw,base){
        super.placeholder(img,raw,base);
        const r=[...this.records.values()].at(-1);
        r.box.classList.add('mceNonEditable');
        r.embed.disabled=this.readOnly||!r.url;
    }
    setReadOnly(value){
        if(!this.tiny)return;this.readOnly=value;
        const mode=value?'readonly':'design';if(this.tiny.mode.get()!==mode)this.tiny.mode.set(mode);
        decorateChecklists(this,this.body);
        for(const r of this.records.values())r.embed.disabled=value||r.busy||!r.url;
    }
    setVisible(value){this.tiny.getContainer().hidden=!value;}
    setTheme(theme,accent){
        if(!this.doc)return;super.setTheme(theme,accent);
        const dark=document.getElementById('tiny-dark-skin');if(dark)dark.media=theme==='dark'?'all':'not all';
    }
    setHtml(html,base=''){
        this.loading=true;this.generation++;this.records.clear();this.range=null;
        const t=document.createElement('template');t.innerHTML=this.prepare(html);
        if(base)t.content.querySelectorAll('img').forEach(n=>n.setAttribute('data-notentica-base-url',base));
        this.tiny.setContent(t.innerHTML);this.decorate(this.body,base);this.tiny.undoManager.reset();this.tiny.setDirty(false);this.loading=false;this.status();
    }
    captureSession(){
        const manager=this.tiny.undoManager;
        // Commit the last typing group before taking a per-note snapshot.
        this.loading=true;
        try{manager.add();manager.typing=false;}
        finally{this.loading=false;}
        const levels=structuredClone(manager.data);for(const level of levels)this.normalizeUndoImages(level);
        return {levels,position:this.undoPosition||0,
            bookmark:this.tiny.selection.getBookmark(2,true)};
    }
    restoreSession(session){
        const manager=this.tiny.undoManager;
        this.loading=true;
        try{
            manager.clear();
            // TinyMCE 8.12 keeps its cursor private. Build the prefix through add(),
            // then attach the redo tail; never assign an imaginary public index.
            for(const level of session.levels.slice(0,session.position+1)){
                this.restoringLevel=level;manager.add();
            }
            manager.data=structuredClone(session.levels);
            this.undoPosition=session.position;
            this.tiny.selection.moveToBookmark(session.bookmark);
            manager.beforeChange();this.captureRange();this.tiny.setDirty(false);
            this.tiny.nodeChanged();
        }finally{this.restoringLevel=null;this.loading=false;}
    }
    serialize(){
        const t=document.createElement('template');t.innerHTML=this.tiny.getContent();
        for(const img of t.content.querySelectorAll('img[data-notentica-remote-src]')){
            img.setAttribute('src',img.getAttribute('data-notentica-remote-src'));img.removeAttribute('data-notentica-remote-src');
        }
        return t.innerHTML;
    }
    focus(){this.tiny.focus();if(this.range&&this.body.contains(this.range.commonAncestorContainer))this.tiny.selection.setRng(this.range);}
    captureRange(){if(this.tiny?.initialized)this.range=this.tiny.selection.getRng().cloneRange();}
    command(name,value=null){
        if(this.readOnly)return;this.focus();
        if(name==='insertText'){const t=this.doc.createElement('div');t.textContent=value;this.tiny.insertContent(t.innerHTML.replace(/\n/g,'<br>'));}
        else this.tiny.execCommand(name,false,value);
        this.decorate(this.body);this.captureRange();this.changed();
    }
    insertHtml(html,base=''){
        if(this.readOnly)return;this.focus();const t=document.createElement('template');t.innerHTML=this.prepare(html);
        if(base)t.content.querySelectorAll('img').forEach(n=>n.setAttribute('data-notentica-base-url',base));
        this.tiny.insertContent(t.innerHTML);this.decorate(this.body,base);this.captureRange();this.changed();this.status();
    }
    normalizeHtml(html){return this.prepare(tinymce.html.Serializer({entity_encoding:'raw'},this.tiny.schema).serialize(this.tiny.parser.parse(this.prepare(html))));}
    replaceHtml(html){
        if(this.readOnly)return;
        this.loading=true;
        try{this.tiny.undoManager.transact(()=>this.tiny.setContent(this.prepare(html)));}
        finally{this.loading=false;}
        this.range=null;this.changed();this.status();
    }
    async load(record,persist){
        if(!persist)return super.load(record,false);
        if(record.busy||!record.url||this.readOnly)return;
        record.busy=true;record.display.disabled=record.embed.disabled=true;record.label.textContent='Загружаем изображение…';
        try{
            const result=record.loaded||await this.loadImage(record.url);
            if(record.generation!==this.generation||!record.box.isConnected||this.readOnly)return;
            if(!/^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\r\n]+$/i.test(result.data_url)||result.data_url.length>12*1024*1024)throw Error('Неподдерживаемое изображение.');
            const t=document.createElement('template');t.innerHTML=sanitize(record.original);const img=t.content.firstElementChild;
            img.removeAttribute('data-notentica-remote-src');img.removeAttribute('data-notentica-base-url');img.setAttribute('src',result.data_url);img.setAttribute('data-notentica-source',record.url);
            this.tiny.undoManager.transact(()=>record.box.replaceWith(this.doc.importNode(img,true)));
            this.changed();this.status();
            await this.persist();
        }catch(e){this.status('Не удалось сохранить изображение: '+(e.message||String(e)));if(record.box.isConnected){record.label.textContent='Не удалось сохранить: '+(e.message||String(e));}}
        finally{record.busy=false;if(record.box.isConnected){record.display.disabled=false;record.embed.disabled=this.readOnly;}}
    }
    destroy(){this.syntax?.destroy();this.clearCodeControls?.();this.generation++;this.filePicker?.remove();this.tiny?.remove();this.input?.remove();}
}
