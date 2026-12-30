// Build a ready-to-upload package. No installer/auth code enters desktop dist.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),out=path.join(root,'artifacts','selfhosted');
cp.execFileSync(process.execPath,['build-web.cjs'],{cwd:root,stdio:'inherit'});
cp.execFileSync('python3',['tools/collect_licenses.py','--web-only'],{cwd:root,stdio:'inherit'});
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(path.join(out,'public','app'),{recursive:true});
for(const name of ['src','bin'])fs.cpSync(path.join(root,'server',name),path.join(out,name),{recursive:true});
require('esbuild').buildSync({
 stdin:{contents:"import {sha256} from 'js-sha256';export default sha256;",resolveDir:root},
 bundle:true,format:'esm',platform:'browser',minify:true,outfile:path.join(out,'public','archive-hash.js')
});
const version=process.env.NOTENTICA_WEB_VERSION;if(version){if(!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(version))throw Error('Invalid server version');const runtime=path.join(out,'src/Runtime.php');fs.writeFileSync(runtime,fs.readFileSync(runtime,'utf8').replace(/public const VERSION = '[^']+';/,`public const VERSION = '${version}';`));}
for(const name of ['api.php','index.php','upload.php','download.php','.htaccess'])fs.copyFileSync(path.join(root,'server','public',name),path.join(out,'public',name));
for(const name of fs.readdirSync(path.join(root,'server','frontend')))fs.copyFileSync(path.join(root,'server','frontend',name),path.join(out,'public',name));
fs.cpSync(path.join(root,'dist'),path.join(out,'public','app'),{recursive:true});
fs.cpSync(path.join(root,'artifacts','licenses'),path.join(out,'public','app','licenses'),{recursive:true});
let html=fs.readFileSync(path.join(root,'dist','index.html'),'utf8');
html=html.replace('<script src="startup.js">','<script src="../platform-web.js"></script><script src="../management.js" defer></script><script src="startup.js">');
html=html.replace('</head>','<link rel="stylesheet" href="../web.css"></head>');
html=html.replace('и локальным хранением данных.','и хранением данных на вашем сервере.');
html=html.replace('id="backup" data-icon="archive">Создать копию…','id="backup" data-icon="download">Скачать личную копию')
 .replace('Восстановить из копии…','Восстановить из файла…')
 .replace('<div class="desktop-backups">','<div id="personal-files" hidden><h4>Мои копии на сервере</h4><div id="server-backups" class="backup-list"></div></div><div class="desktop-backups" hidden>');
html=html.replace('<button data-settings-page="info"','<button data-settings-page="profile" data-icon="profile" aria-pressed="false">Профиль</button><button data-settings-page="admin" data-icon="users" aria-pressed="false" hidden>Администрирование</button><button data-settings-page="info"');
html=html.replace('</div><p id="settings-error"',fs.readFileSync(path.join(root,'server/frontend/management.html'),'utf8')+'</div><p id="settings-error"');
for(const asset of ['platform-web.js','management.js','web.css']){
 const hash=require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(out,'public',asset))).digest('hex').slice(0,12);
 html=html.replace('../'+asset+'"','../'+asset+'?v='+hash+'"');
}
fs.writeFileSync(path.join(out,'src','editor.html'),html);
fs.rmSync(path.join(out,'public','app','index.html'));
fs.rmSync(path.join(out,'public','app','clipboard-cases.json'),{force:true});
fs.copyFileSync(path.join(root,'server','templates','editor.php'),path.join(out,'public','app','index.php'));
fs.copyFileSync(path.join(root,'LICENSE'),path.join(out,'LICENSE'));
if(fs.existsSync(path.join(root,'server','README.md')))fs.copyFileSync(path.join(root,'server','README.md'),path.join(out,'README.md'));
console.log('Self-hosted prototype:',out);
