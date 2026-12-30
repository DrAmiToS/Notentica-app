const fs=require('node:fs');
const path=require('node:path');
const root=__dirname,dist=path.join(root,'dist');
fs.mkdirSync(dist,{recursive:true});
for(const file of fs.readdirSync(path.join(root,'web'))) fs.copyFileSync(path.join(root,'web',file),path.join(dist,file));
fs.copyFileSync(path.join(root,'node_modules/dompurify/dist/purify.es.mjs'),path.join(dist,'purify.js'));
fs.copyFileSync(path.join(root,'fixtures/clipboard-cases.json'),path.join(dist,'clipboard-cases.json'));
fs.copyFileSync(path.join(root,'assets/brand/notentica.png'),path.join(dist,'brand.png'));
console.log('Frontend built from web/ and pinned DOMPurify.');

const lucide=path.join(root,'node_modules/lucide-static');
const selected={fileIn:'file-input',fileOut:'file-output',archive:'archive',unpack:'archive-restore',openFolder:'folder-open',drive:'hard-drive',server:'server',exchange:'arrow-right-left',menu:'menu',profile:'user-round',users:'users',logout:'log-out',info:'info',rocket:'rocket',formatting:'paintbrush',copy:'copy',check:'check',error:'circle-alert',paste:'clipboard-paste',folder:'folder',note:'file-text',all:'grid-2x2',plus:'plus',close:'x',trash:'trash-2',restore:'rotate-ccw',history:'history',pin:'pin',settings:'settings',download:'download',upload:'upload',move:'folder-input',rename:'square-pen',more:'ellipsis',save:'save',code:'code',table:'table',link:'link',bold:'bold',italic:'italic',underline:'underline',heading:'heading-2',list:'list',ordered:'list-ordered',html:'code-xml',sun:'sun',storage:'database'};
const paths={};
for(const [key,name] of Object.entries(selected)){
 const svg=fs.readFileSync(path.join(lucide,'icons',name+'.svg'),'utf8');
 const match=svg.match(/<svg\b[^>]*>([\s\S]*?)<\/svg>/);
 if(!match||/<(?:script|image|foreignObject)\b/i.test(match[1]))throw new Error('Unsupported icon '+name);
 paths[key]=match[1].trim();
}
fs.writeFileSync(path.join(dist,'icon-paths.js'),'// Lucide 1.96.0 — see lucide-LICENSE.txt.\nexport const paths='+JSON.stringify(paths)+';\n');
fs.copyFileSync(path.join(lucide,'LICENSE'),path.join(dist,'lucide-LICENSE.txt'));
console.log('Bundled '+Object.keys(paths).length+' Lucide SVG icons without a runtime library.');

const tiny=path.join(root,'node_modules/tinymce');
function copyTiny(name){const to=path.join(dist,'tinymce',name);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(path.join(tiny,name),to);}
for(const name of ['tinymce.min.js','license.md','notices.txt','icons/default/icons.min.js','themes/silver/theme.min.js','models/dom/model.min.js'])copyTiny(name);
for(const skin of ['oxide','oxide-dark'])for(const file of ['skin.min.css','content.min.css'])copyTiny('skins/ui/'+skin+'/'+file);
for(const name of ['lists','advlist','link','image','table','code','searchreplace','visualblocks','charmap'])copyTiny('plugins/'+name+'/plugin.min.js');
fs.copyFileSync(path.join(root,'node_modules/tinymce-i18n/langs8/ru.js'),path.join(dist,'tinymce/ru.js'));
// Supplement labels introduced after the packaged Russian translation.
fs.appendFileSync(path.join(dist,'tinymce/ru.js'),"\ntinymce.addI18n('ru',{'Decrease font size':'Уменьшить размер шрифта','Increase font size':'Увеличить размер шрифта'});\n");
for(const name of ['LICENSE.md','NOTICE.md'])fs.copyFileSync(path.join(root,'node_modules/tinymce-i18n',name),path.join(dist,'tinymce/i18n-'+name));
fs.copyFileSync(path.join(root,'node_modules/dompurify/LICENSE'),path.join(dist,'DOMPurify-LICENSE.txt'));
console.log('Bundled local TinyMCE 8.12.0, Russian translation and selected open plugins.');

fs.copyFileSync(path.join(root,'node_modules/marked/lib/marked.esm.js'),path.join(dist,'marked.js'));
fs.copyFileSync(path.join(root,'node_modules/marked/LICENSE'),path.join(dist,'Marked-LICENSE.md'));

// Bundle only the selected grammars into an offline worker, never the main UI.
require('esbuild').buildSync({entryPoints:[path.join(root,'tools/frontend/syntax-worker.js')],outfile:path.join(dist,'syntax-worker.js'),bundle:true,minify:true,format:'iife',platform:'browser',target:'es2020',legalComments:'eof'});
fs.copyFileSync(path.join(root,'node_modules/highlight.js/LICENSE'),path.join(dist,'highlightjs-LICENSE.txt'));
