import DOMPurify from './purify.js';
import {icon} from './icons.js';
import {searchStyle} from './search-focus.js';
import {syntaxStyle} from './code-presentation.js';

const raster=/^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\r\n]+$/i;
const config={USE_PROFILES:{html:true},FORBID_TAGS:['script','style','iframe','object','embed','form','input','button','textarea','select','video','audio','source','link','meta','base'],FORBID_ATTR:['srcset','ping','autofocus','formaction','contenteditable'],ALLOW_DATA_ATTR:true};
DOMPurify.addHook('uponSanitizeAttribute',(node,data)=>{
    const name=data.attrName.toLowerCase();
    if(name.startsWith('data-nt-')||name.startsWith('data-mce-')){data.keepAttr=false;return;}
    if(name==='src'&&node.tagName==='IMG'){
        if(!raster.test(data.attrValue)||data.attrValue.length>12*1024*1024){node.setAttribute('data-notentica-remote-src',data.attrValue);data.keepAttr=false;}
    }
    if(name==='style'&&/(url\s*\(|@import|expression\s*\(|-moz-binding|behavior\s*:)/i.test(data.attrValue)){
        // Keep ordinary layout/color declarations; external CSS resources are not loaded.
        data.attrValue=data.attrValue.split(';').filter(p=>!/(url\s*\(|@import|expression\s*\(|-moz-binding|behavior\s*:)/i.test(p)).join(';');
    }
});

export function sanitize(html){
    // Templates are inert. Remove resource-bearing attributes before handing
    // the string to a parser/sanitizer that may create an active HTML document.
    const template=document.createElement('template');template.innerHTML=String(html);
    template.content.querySelectorAll('script,style,iframe,object,embed,video,audio,source,link,meta,base').forEach(n=>n.remove());
    for(const img of template.content.querySelectorAll('img')){
        const src=img.getAttribute('src');
        if(src&&(!raster.test(src)||src.length>12*1024*1024)){img.setAttribute('data-notentica-remote-src',src);img.removeAttribute('src');}
        img.removeAttribute('srcset');
    }
    return DOMPurify.sanitize(template.innerHTML,config);
}
export function codeText(block){
    const copy=(block.querySelector('code')||block).cloneNode(true);
    copy.querySelectorAll('button,[data-nt-ui],[data-mce-bogus],[aria-hidden="true"],.ln,.lnt,.line-numbers-rows,.hljs-ln-numbers,.gutter').forEach(n=>n.remove());
    copy.querySelectorAll('br').forEach(n=>n.replaceWith('\n'));
    copy.querySelectorAll('div').forEach(n=>{if(n.nextSibling)n.append('\n');});
    return copy.textContent.replace(/\r\n?/g,'\n');
}
function resolveImage(raw,base){
    try {const url=new URL(raw.startsWith('//')?'https:'+raw:raw,base||undefined);return /^https?:$/.test(url.protocol)&&!url.username&&!url.password?url.href:null;}catch(_){return null;}
}
export const frameStyle=syntaxStyle+searchStyle+`
html{--notentica-text-color:#272d36;--notentica-border-color:#cbd6e5;background:#fff}html.dark{--notentica-text-color:#e0e5ed;--notentica-border-color:#373f4b;color-scheme:dark;background:#252a32}html.dark body{color:var(--notentica-text-color)}html.dark pre{background:#20252d}html.dark td,html.dark th{border-color:#373f4b}html.dark [data-nt-image]{background:#20252d;border-color:#53647c}h2{font-size:19px}h3{font-size:16px}a{color:var(--link-accent,#37649b)}html.dark a{color:var(--link-accent,#9abcec)}

body{margin:0;padding:20px 44px 50px;font:14px/1.85 system-ui,sans-serif;color:var(--notentica-text-color);overflow-wrap:anywhere;outline:none}
@media(max-width:420px){body{padding:16px 20px 30px}}
blockquote{margin:12px 0;padding:4px 16px;border-left:3px solid var(--notentica-border-color)}
ul[data-notentica-checklist="true"]{list-style:none;padding-left:28px}ul[data-notentica-checklist="true"]>li{position:relative;min-height:1.85em}
[data-nt-check]{position:absolute;left:-25px;top:5px;width:18px;height:18px;padding:1px;display:grid;place-items:center;color:var(--notentica-text-color);background:transparent;border:1px solid currentColor;border-radius:3px}
[data-nt-check] svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
[data-nt-check][aria-checked="false"] svg{visibility:hidden}[data-nt-check]:focus-visible{outline:2px solid var(--link-accent,#37649b);outline-offset:2px}
img{max-width:100%;height:auto}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #cbd6e5;padding:6px 10px}
pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eef2f8;padding:12px 16px;min-height:0;box-sizing:border-box;font:13px/1.6 ui-monospace,monospace;border-radius:6px;position:relative}
pre:has(>[data-nt-code-button]){padding:12px 16px!important}pre code{font:13px/1.6 ui-monospace,monospace}
html.limit-code pre{font-size:13px;line-height:20.8px;max-height:calc(var(--code-lines,20)*20.8px + 24px)!important;box-sizing:border-box;overflow:auto!important}
.ln,.lnt,.line-numbers-rows,.hljs-ln-numbers{display:none}
[data-nt-code-button]{position:absolute;right:8px;top:8px;display:grid;place-items:center;width:30px;height:30px;padding:5px;color:#42536a;background:#fff;border:1px solid #c9d6e8;border-radius:5px}
html.limit-code pre [data-nt-code-button]{position:sticky;float:right;top:-4px;right:auto;transform:translateX(8px);margin:-4px 0 -26px -30px;z-index:1}
html.limit-code pre [data-nt-code-button] .copy-feedback{bottom:auto;top:0;right:calc(100% + 5px)}
[data-nt-code-button] svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
html.dark [data-nt-code-button]{color:#d1dbe8;background:#2e3642;border-color:#536174}
[data-nt-code-button]{transition:opacity 300ms linear;z-index:1}
[data-nt-code-button][data-nt-controls-hidden]{opacity:0;pointer-events:none}
[data-nt-code-button][data-nt-controls-hidden]:focus-visible{opacity:1;pointer-events:auto}
/* A short opacity fade has no movement/scale, including reduced-motion sessions. */
[data-nt-code-button]:hover{filter:brightness(.94)}html.dark [data-nt-code-button]:hover{filter:brightness(1.15)}
[data-nt-code-button]:focus-visible{outline:2px solid var(--link-accent,#37649b);outline-offset:2px}
[data-nt-code-button][data-copy-state="success"]{color:#17643e}html.dark [data-nt-code-button][data-copy-state="success"]{color:#8eddb1}
[data-nt-code-button][data-copy-state="error"]{color:#a12727}html.dark [data-nt-code-button][data-copy-state="error"]{color:#ffaaa3}
[data-nt-code-button] .copy-feedback{position:absolute;right:0;bottom:calc(100% + 5px);width:max-content;max-width:260px;white-space:normal;padding:5px 8px;border:1px solid #c9d6e8;border-radius:5px;font:12px/1.4 system-ui;color:#27364a;background:#fff;box-shadow:0 2px 8px #0002;opacity:0;pointer-events:none;z-index:2}
html.dark [data-nt-code-button] .copy-feedback{color:#e0e5ed;background:#303846;border-color:#536174}
[data-nt-code-button]:hover .copy-feedback,[data-nt-code-button]:focus-visible .copy-feedback,[data-nt-code-button][data-copy-state] .copy-feedback{opacity:1}
button{font:12px system-ui;color:#2c507c;background:#fff;border:1px solid #c9d6e8;border-radius:5px;padding:7px 10px;cursor:pointer}button:disabled{opacity:.5}
[data-nt-image]{display:block;margin:14px 0;padding:16px;background:#f2f5fa;border:1px dashed #b6c6dc;border-radius:6px;white-space:normal}
[data-nt-image]>span{display:block;margin:0 0 7px}[data-nt-image] small{display:block;color:#71819a;margin-top:8px}[data-nt-image] button{margin-right:8px}[data-nt-image] img{display:block;margin:12px 0;max-height:500px;object-fit:contain}
`;
export class HtmlEditor{
    constructor(frame,{loadImage,changed=()=>{},persist=async()=>{},status=()=>{},copy,openLink=async()=>{throw Error("Открытие ссылок недоступно.");}}={}){
        this.frame=frame;this.openLink=openLink;this.loadImage=loadImage;this.changed=changed;this.persist=persist;this.status=status;this.copy=copy||this.copyClipboard.bind(this);this.generation=0;this.records=new Map();this.range=null;
    }
    async init(){
        this.frame.srcdoc=`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>${frameStyle}</style></head><body contenteditable="true" spellcheck="false"></body></html>`;
        await new Promise(resolve=>this.frame.addEventListener('load',resolve,{once:true}));
        this.doc=this.frame.contentDocument;this.body=this.doc.body;
        this.body.addEventListener('input',()=>{this.captureRange();this.changed();});
        this.body.addEventListener('mouseup',()=>this.captureRange());this.body.addEventListener('keyup',()=>this.captureRange());
        this.body.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();this.persist().catch(()=>{});}});
        this.body.addEventListener('click',e=>{const a=e.target.closest('a');if(a){e.preventDefault();const href=a.getAttribute('href')||'';if(href.startsWith('#'))this.doc.getElementById(href.slice(1))?.scrollIntoView();}});
        this.body.addEventListener('paste',e=>{
            e.preventDefault();const data=e.clipboardData;
            if(data?.getData('text/html')){this.insertHtml(data.getData('text/html'));}
            else if(data?.getData('text/plain')){this.command('insertText',data.getData('text/plain'));}
            else if(data?.files?.length){this.status('Для изображения из буфера пока используйте вставку HTML со встроенной картинкой.');}
        });
        this.body.addEventListener('drop',e=>{e.preventDefault();this.status('Перетаскивание пока отключено. Используйте вставку из буфера.');});
    }
    setReadOnly(value){this.readOnly=value;this.body.contentEditable=value?'false':'true';for(const r of this.records.values())r.embed.disabled=value||r.busy||!r.url||!!r.saved;}
    setTheme(theme,accent){this.doc.documentElement.classList.toggle('dark',theme==='dark');if(accent)this.doc.documentElement.style.setProperty('--link-accent',accent);}
    setHtml(html,base=''){
        this.generation++;this.records.clear();this.range=null;
        this.body.innerHTML=sanitize(html);this.decorate(this.body,base);this.status();
    }
    decorate(root,base=''){
        for(const img of root.querySelectorAll('img')){
            if(img.closest('[data-nt-image]'))continue;
            const raw=img.getAttribute('data-notentica-remote-src')||img.getAttribute('data-src')||img.getAttribute('data-lazy-src');
            if(raw){this.placeholder(img,raw,img.getAttribute('data-notentica-base-url')||base);}
        }
        for(const pre of root.querySelectorAll('pre')){
            if(pre.querySelector('[data-nt-code-button]'))continue;
            const button=this.doc.createElement('button');button.type='button';button.dataset.ntCodeButton='';button.dataset.ntUi='';button.contentEditable='false';
            const feedback=this.doc.createElement('span');feedback.className='copy-feedback';feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
            const show=(state,label)=>{button.innerHTML=icon(state==='success'?'check':state==='error'?'error':'copy');button.append(feedback);feedback.textContent=label;button.setAttribute('aria-label',label);if(state)button.dataset.copyState=state;else delete button.dataset.copyState;};
            show('','Копировать код');let timer,busy=false;
            button.addEventListener('mousedown',e=>e.preventDefault());
            button.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();button.click();}});
            button.addEventListener('click',async e=>{e.preventDefault();e.stopPropagation();if(busy)return;busy=true;clearTimeout(timer);try{await this.copy(codeText(pre));show('success','Скопировано');}catch(_){show('error','Не удалось скопировать. Попробуйте ещё раз.');}finally{busy=false;timer=setTimeout(()=>{if(button.isConnected)show('','Копировать код');},button.dataset.copyState==='error'?3500:1800);}});
            pre.prepend(button);
        }

    }
    placeholder(img,raw,base){
        const id=String(++HtmlEditor.sequence);const box=this.doc.createElement('span');box.dataset.ntImage=id;box.contentEditable='false';
        const heading=this.doc.createElement('span');heading.textContent='Изображение из интернета';box.append(heading);
        const details=this.doc.createElement('span');const url=resolveImage(raw,base);details.textContent=url?new URL(url).hostname:'Относительная или неподдерживаемая ссылка. Нужен адрес исходной страницы.';box.append(details);
        const display=this.doc.createElement('button');display.type='button';display.textContent='Показать из интернета';display.dataset.ntAction='preview';box.append(display);
        const embed=this.doc.createElement('button');embed.type='button';embed.textContent='Сохранить в заметку';embed.dataset.ntAction='embed';box.append(embed);
        const label=this.doc.createElement('small');label.textContent='Не загружено. Сайт получит запрос только после нажатия.';box.append(label);
        const template=this.doc.createElement('template');template.innerHTML=img.outerHTML;const original=template.content.firstElementChild;
        original.removeAttribute('data-notentica-remote-src');original.removeAttribute('data-src');original.removeAttribute('data-lazy-src');original.removeAttribute('srcset');original.setAttribute('src',raw);if(base)original.setAttribute('data-notentica-base-url',base);
        const record={id,raw,url,base,original:original.outerHTML,box,label,display,embed,loaded:null,saved:null,generation:this.generation,busy:false};
        this.records.set(id,record);img.replaceWith(box);display.disabled=embed.disabled=!url;
        if(!url&&!/^https?:|^data:|^file:|^javascript:/i.test(raw)){
            const source=this.doc.createElement('button');source.type='button';source.textContent='Указать страницу-источник';
            source.addEventListener('click',()=>{const value=window.prompt('Адрес страницы, откуда скопирована картинка (https://…)');if(!value)return;const resolved=resolveImage(raw,value);if(!resolved){label.textContent='Не удалось определить адрес изображения.';return;}record.url=resolved;record.base=value;details.textContent=new URL(resolved).hostname;display.disabled=embed.disabled=false;});box.append(source);
        }
        display.addEventListener('click',()=>this.load(record,false));embed.addEventListener('click',()=>this.load(record,true));
    }
    async load(record,persist){
        if(record.busy||!record.url||(persist&&this.readOnly))return;
        record.busy=true;record.display.disabled=record.embed.disabled=true;record.label.textContent='Загружаем изображение…';
        try{
            const result=record.loaded||await this.loadImage(record.url);
            if(record.generation!==this.generation||!record.box.isConnected)return;
            if(!raster.test(result.data_url)||result.data_url.length>12*1024*1024)throw new Error('Загрузчик вернул неподдерживаемое изображение.');
            record.loaded=result;
            let image=record.box.querySelector('img');if(!image){image=this.doc.createElement('img');image.alt='Загруженное изображение';record.label.before(image);}image.src=result.data_url;
            if(persist){
                record.saved=result.data_url;
                await this.persist();
                if(record.generation!==this.generation)return;
                record.label.textContent='Сохранено в заметке. Теперь доступно без интернета.';record.embed.textContent='Сохранено локально';
            }else{record.label.textContent='Только просмотр. После закрытия заметки изображение снова будет скрыто.';}
            this.status();
        }catch(error){if(record.generation===this.generation){record.label.textContent=(record.saved?'Не удалось сохранить: ':'Не удалось загрузить: ')+(error.message||String(error));}}
        finally{record.busy=false;if(record.generation===this.generation){record.display.disabled=false;record.embed.disabled=this.readOnly||!!record.saved&&record.label.textContent.startsWith('Сохранено');}}
    }
    serialize(){
        const clone=this.body.cloneNode(true);
        const replacements=[];
        clone.querySelectorAll('[data-nt-ui]').forEach(n=>n.remove());
        for(const box of clone.querySelectorAll('[data-nt-image]')){
            const record=this.records.get(box.dataset.ntImage);if(!record){box.remove();continue;}
            const t=this.doc.createElement('template');t.innerHTML=record.original;const img=t.content.firstElementChild;
            if(record.saved){img.setAttribute('src',record.saved);img.setAttribute('data-notentica-source',record.url);img.removeAttribute('data-notentica-base-url');}
            else if(record.base){img.setAttribute('data-notentica-base-url',record.base);}
            // Do not insert the external-src IMG into even a disconnected clone
            // owned by the live document: browsers may start loading it there.
            const marker='notentica-image-'+record.id;
            replacements.push(['<!--'+marker+'-->',img.outerHTML]);box.replaceWith(this.doc.createComment(marker));
        }
        let html=clone.innerHTML;for(const [marker,image] of replacements)html=html.replace(marker,image);return html;
    }
    plainText(){const clone=this.body.cloneNode(true);clone.querySelectorAll('[data-nt-ui],[data-nt-image]').forEach(n=>n.remove());clone.querySelectorAll('p,div,br,li,h1,h2,h3,tr,td,pre').forEach(n=>n.append(' '));return clone.textContent;}
    externalCount(){return [...this.records.values()].filter(r=>!r.saved&&r.box.isConnected).length;}
    captureRange(){const selection=this.doc.getSelection();if(selection?.rangeCount)this.range=selection.getRangeAt(0).cloneRange();}
    focus(){this.frame.contentWindow.focus();this.body.focus();if(!this.range||!this.body.contains(this.range.commonAncestorContainer)){this.range=this.doc.createRange();this.range.selectNodeContents(this.body);this.range.collapse(false);}const selection=this.doc.getSelection();selection.removeAllRanges();selection.addRange(this.range);}
    command(name,value=null){this.focus();this.doc.execCommand(name,false,value);this.captureRange();this.changed();}
    insertHtml(html,base=''){
        this.focus();
        const t=this.doc.createElement('template');t.innerHTML=sanitize(html);
        if(base)for(const img of t.content.querySelectorAll('img'))img.setAttribute('data-notentica-base-url',base);
        this.doc.execCommand('insertHTML',false,t.innerHTML);this.decorate(this.body,base);this.captureRange();this.changed();this.status();
    }
    async copyClipboard(text){
        if(navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(text);return;}catch(_){}}
        const input=document.createElement('textarea');input.value=text;input.style.cssText='position:fixed;left:-10000px;top:0';document.body.append(input);input.select();const ok=document.execCommand('copy');input.remove();if(!ok)throw new Error('Clipboard unavailable');this.focus();
    }
}
HtmlEditor.sequence=0;
