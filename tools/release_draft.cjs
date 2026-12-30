// Draft-only release automation. Uses the job-scoped GITHUB_TOKEN, never a personal token.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const names={'windows-x64-nsis':'Notentica-windows-x64-setup.exe','windows-x64-portable':'Notentica-windows-x64-portable.zip','linux-x64-deb':'Notentica-linux-x64.deb'};
const webPackages=['Notentica-web.zip','Notentica-web-shared.zip'];
const webMetadata='Notentica-web-update.json';
const metadataName='Notentica-update.json';
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function context(env=process.env,root=path.resolve(__dirname,'..')){
 if(env.GITHUB_EVENT_NAME!=='workflow_dispatch'||env.GITHUB_REF!=='refs/heads/main')throw Error('Черновик выпуска можно создавать только ручным запуском из main.');
 if(!/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY||'')||!/^\d+$/.test(env.GITHUB_RUN_ID||'')||! /^[a-f0-9]{40}$/.test(env.GITHUB_SHA||''))throw Error('Некорректный контекст Actions.');
 const version=JSON.parse(fs.readFileSync(path.join(root,'src-tauri/tauri.conf.json'))).version;
 if(!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))throw Error('Нужна обычная версия выпуска, например 0.7.0.');
 const cargo=fs.readFileSync(path.join(root,'src-tauri/Cargo.toml'),'utf8');
 if(cargo.match(/^version = "([^"]+)"$/m)?.[1]!==version)throw Error('Версии Cargo.toml и tauri.conf.json различаются.');
 const notes=fs.readFileSync(path.join(root,'RELEASE.md'),'utf8');
 if(Buffer.byteLength(notes)>128*1024||!notes.split('\n')[0].match(new RegExp('^# Notentica '+version.replaceAll('.','\\.')+'(?:\\s|$)')))throw Error('Обновите заголовок и описание RELEASE.md для выбранной версии.');
 const repo=env.GITHUB_REPOSITORY,sha=env.GITHUB_SHA,tag='v'+version;
 return {root,repo,sha,tag,version,notes,prepRun:env.NOTENTICA_PREPARATION_RUN||env.GITHUB_RUN_ID,api:`https://api.github.com/repos/${repo}`,web:`https://github.com/${repo}`,run:env.GITHUB_RUN_ID,marker:`<!-- notentica-release-commit: ${sha} -->`};
}
function packages(c,input){
 const files=new Map();
 for(const name of [...Object.values(names),metadataName,...webPackages,webMetadata]){
  const file=path.join(input,name),size=fs.statSync(file).size;
  if(size<=0||size>([metadataName,webMetadata].includes(name)?512*1024:128*1024*1024))throw Error(`Некорректный размер ${name}`);
  const bytes=fs.readFileSync(file);files.set(name,{bytes,size,sha:hash(bytes)});
 }
 const envelope=JSON.parse(files.get(metadataName).bytes);
 const key=crypto.createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:Buffer.from(fs.readFileSync(path.join(c.root,'src-tauri/update-public-key.txt'),'utf8').trim(),'base64').toString('base64url')}});
 const payload=Buffer.from(envelope.payload,'base64');
 if(!crypto.verify(null,payload,key,Buffer.from(envelope.signature,'base64')))throw Error('Подпись описания выпуска не подтверждена.');
 const manifest=JSON.parse(payload);
 if(manifest.schema!==1||manifest.version!==c.version||manifest.notes!==c.notes||Object.keys(manifest.platforms).length!==3)throw Error('Описание обновления относится к другой версии или сборке.');
 for(const [platform,name] of Object.entries(names)){
  const a=manifest.platforms[platform],file=files.get(name);
  if(!a||a.url!==`${c.web}/releases/download/${c.tag}/${name}`||a.size!==file.size||a.sha256!==file.sha)throw Error(`Пакет ${name} не совпадает с подписанным описанием.`);
 }
 const server=JSON.parse(files.get(webMetadata).bytes);
 const serverKey=crypto.createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:Buffer.from(fs.readFileSync(path.join(c.root,'server/src/update-public-key.txt'),'utf8').trim(),'base64').toString('base64url')}});
 const raw=Buffer.from(server.payload,'base64');
 if(key.equals(serverKey)||!crypto.verify(null,raw,serverKey,Buffer.from(server.signature,'base64')))throw Error('Проверьте независимую подпись веб-выпуска.');
 const m=JSON.parse(raw);
 if(m.format!=='notentica-web-update'||m.schema!==1||m.php!==80400||m.version!==c.version||m.notes!==c.notes||m.url!==c.web+'/releases/download/'+c.tag+'/'+webPackages[0])throw Error('Описание веб-версии не соответствует выпуску.');
 for(const [i,name] of webPackages.entries()){
  const a=i?m.shared:m,file=files.get(name);
  if(a?.size!==file.size||a.sha256!==file.sha)throw Error('Веб-пакет не совпадает с подписанным описанием: '+name);
 }
 return files;
}
async function request(url,{method='GET',body,binary=false,allow404=false}={}){
 if(!process.env.GH_TOKEN)throw Error('Нет токена Actions.');
 const u=new URL(url);
 if(u.protocol!=='https:'||!['api.github.com','uploads.github.com'].includes(u.hostname))throw Error('Недопустимый адрес GitHub API.');
 const headers={Authorization:`Bearer ${process.env.GH_TOKEN}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10','User-Agent':'Notentica-release-draft'};
 if(body!==undefined)headers['Content-Type']=binary?'application/octet-stream':'application/json';
 // Only reads are retried automatically: uncertain writes are resumed by rerunning the job.
 for(let attempt=0;;attempt++){
  try{
   const response=await fetch(url,{method,headers,body:body===undefined?undefined:binary?body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(binary?180000:30000)});
   if(allow404&&response.status===404)return null;
   if(!response.ok){const e=Error(`GitHub API ${method}: HTTP ${response.status}`);e.retry=response.status>=500;throw e;}
   return response.status===204?null:await response.json();
  }catch(e){if(method!=='GET'||attempt>=2||e.retry===false)throw e;await new Promise(r=>setTimeout(r,1000));}
 }
}
async function releaseFor(c,api){
 for(let page=1;page<=10;page++){
  const rows=await api(`${c.api}/releases?per_page=100&page=${page}`),found=rows.find(r=>r.tag_name===c.tag)||rows.find(r=>/^untagged-/.test(r.tag_name)&&[c.sha,'main'].includes(r.target_commitish)&&r.body?.includes(c.marker));
  if(found)return found;if(rows.length<100)return null;
 }
 throw Error('Слишком много релизов для безопасного поиска.');
}
async function tagCommit(c,api){
 const ref=await api(`${c.api}/git/ref/tags/${c.tag}`,{allow404:true});if(!ref)return null;
 let object=ref.object;
 for(let n=0;object.type==='tag'&&n<5;n++)object=(await api(`${c.api}/git/tags/${object.sha}`)).object;
 if(object.type!=='commit')throw Error('Не удалось определить commit тега.');return object.sha;
}
function checkDraft(c,r,allowPlaceholder=false){
 if(!r.draft)throw Error(`${c.tag} уже опубликован. Измените версию перед следующим выпуском.`);
 if((r.tag_name!==c.tag&&!(allowPlaceholder&&/^untagged-/.test(r.tag_name)&&[c.sha,'main'].includes(r.target_commitish)))||!r.body?.includes(c.marker))throw Error('Найден чужой или вручную созданный черновик. Автоматически он не изменяется.');
}
async function preflight(c,api=request){
 const release=await releaseFor(c,api);if(release)checkDraft(c,release,true);
 const target=await tagCommit(c,api);
 if(target&&target!==c.sha)throw Error(`Тег ${c.tag} уже указывает на другой commit. Он не будет перемещён.`);
 return {release,target};
}
function releaseBody(c,files){
 const notes=c.notes.replace(/\]\(([^\s)]+)\)/g,(all,url)=>/^(?:[a-z][a-z\d+.-]*:|#|\/)/i.test(url)?all:`](${c.web}/blob/${c.tag}/${url.replace(/^\.\//,'')})`);
 const deps=JSON.parse(fs.readFileSync(path.join(c.root,'package.json'))).dependencies;
 for(const name of ['tinymce','tinymce-i18n'])if(!/^\d+\.\d+\.\d+$/.test(deps[name]))throw Error(`Не задана точная версия ${name}.`);
 return `${notes.trim()}\n\n### SHA-256\n\n\`\`\`text\n${[...Object.values(names),...webPackages].map(name=>`${files.get(name).sha}  ${name}`).join('\n')}\n\`\`\`\n\n[Исходники Notentica](${c.web}/tree/${c.tag}) · [TinyMCE ${deps.tinymce}](https://github.com/tinymce/tinymce/tree/${deps.tinymce}) · [Перевод ${deps['tinymce-i18n']}](https://github.com/mklkj/tinymce-i18n/tree/${deps['tinymce-i18n']})\n\n[Сборка и проверки](${c.web}/actions/runs/${c.run})${c.prepRun!==c.run?` · [Подготовка черновика](${c.web}/actions/runs/${c.prepRun})`:""} · Commit: \`${c.sha}\`.\n\n${c.marker}\n`;
}
function checkAsset(asset,file){
 if(asset.state!=='uploaded'||asset.size!==file.size||asset.digest!==`sha256:${file.sha}`)throw Error(`Вложение ${asset.name} отличается от проверенной сборки. Файлы не перезаписываются: используйте прежний черновик либо удалите его вручную перед новой сборкой.`);
}
async function createDraft(c,input,api=request){
 // Verify every byte and construct the body before any remote mutation.
 const files=packages(c,input),body=releaseBody(c,files);
 let {release,target}=await preflight(c,api);
 if(!target){await api(`${c.api}/git/refs`,{method:'POST',body:{ref:`refs/tags/${c.tag}`,sha:c.sha}});}
 if(await tagCommit(c,api)!==c.sha)throw Error('Тег не соответствует commit сборки.');
 if(!release){release=await api(`${c.api}/releases`,{method:'POST',body:{tag_name:c.tag,target_commitish:'main',name:`Notentica ${c.version} — подготовка`,body:`${c.marker}\n\nЧерновик готовится. Не публикуйте до успешного завершения [workflow](${c.web}/actions/runs/${c.run}).`,draft:true,prerelease:false}});checkDraft(c,release,true);}
 // The tag is already created and checked above. target_commitish is only a
 // fallback for absent tags; use main so release metadata edits do not require
 // workflow-write permission when reusing an older, already tagged build.
 // GitHub can assign an untagged-* placeholder to a draft. Bind only our own
 // draft to the already verified tag; never move or delete a Git reference.
 if(release.tag_name!==c.tag){checkDraft(c,release,true);release=await api(`${c.api}/releases/${release.id}`,{method:'PATCH',body:{tag_name:c.tag,target_commitish:'main'}});checkDraft(c,release);}
 const fresh=async()=>{const r=await api(`${c.api}/releases/${release.id}`);checkDraft(c,r);return r;};
 let assets=await api(`${c.api}/releases/${release.id}/assets?per_page=100`);
 if(assets.some(a=>!files.has(a.name))||new Set(assets.map(a=>a.name)).size!==assets.length)throw Error('В черновике есть неожиданные вложения. Они не будут удалены.');
 for(const [name,file] of files){
  const existing=assets.find(a=>a.name===name);
  if(existing){
   if(existing.state==='starter'&&existing.size===0){await fresh();await api(`${c.api}/releases/assets/${existing.id}`,{method:'DELETE'});}
   else{checkAsset(existing,file);continue;}
  }
  await fresh();
  const uploaded=await api(`https://uploads.github.com/repos/${c.repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`,{method:'POST',body:file.bytes,binary:true});
  checkAsset(uploaded,file);
 }
 assets=await api(`${c.api}/releases/${release.id}/assets?per_page=100`);
 if(assets.length!==files.size||new Set(assets.map(a=>a.name)).size!==files.size)throw Error('В черновике неполный набор файлов.');
 for(const asset of assets){const file=files.get(asset.name);if(!file)throw Error('Неожиданное вложение.');checkAsset(asset,file);}
 if(await tagCommit(c,api)!==c.sha)throw Error('Тег изменился во время подготовки выпуска.');
 await fresh();
 release=await api(`${c.api}/releases/${release.id}`,{method:'PATCH',body:{tag_name:c.tag,target_commitish:'main',name:`Notentica ${c.version}`,body}});
 checkDraft(c,release);
 return {url:release.html_url,tag:c.tag,sha:c.sha,assets:[...files.keys()]};
}
async function resolveSource(env=process.env,api=request){
 // The controller runs from main. A reused run must be from this repository's
 // main branch and must have passed both package jobs and the signing job.
 if(env.GITHUB_EVENT_NAME!=='workflow_dispatch'||env.GITHUB_REF!=='refs/heads/main')throw Error('Подготовка выпуска разрешена только из main.');
 const input=env.NOTENTICA_REUSE_RUN||'';
 if(!input)return {sha:env.GITHUB_SHA,run:env.GITHUB_RUN_ID,needs_signing:false};
 if(env.NOTENTICA_DRAFT_REQUESTED!=='true'||! /^[1-9]\d*$/.test(input))throw Error('Укажите числовой ID готовой сборки и включите создание черновика.');
 const base=`https://api.github.com/repos/${env.GITHUB_REPOSITORY}`;
 const run=await api(`${base}/actions/runs/${input}`);
 if(run.status!=='completed'||run.head_branch!=='main'||!['push','workflow_dispatch'].includes(run.event)||run.path!=='.github/workflows/installers.yml'||run.head_repository?.full_name?.toLowerCase()!==env.GITHUB_REPOSITORY.toLowerCase()||! /^[a-f0-9]{40}$/.test(run.head_sha))throw Error('Можно использовать только завершённую сборку этого workflow из main данного репозитория.');
 const jobs=(await api(`${base}/actions/runs/${input}/jobs?per_page=100&filter=latest`)).jobs;
 for(const name of ['package (ubuntu-24.04, deb, linux-x64)','package (windows-2022, nsis, windows-x64)'])if(!jobs.some(j=>j.name===name&&j.conclusion==='success'))throw Error(`В выбранном запуске не завершён этап ${name}.`);
 const signing=jobs.find(j=>j.name==='sign-update');
 if(!signing||!['success','skipped'].includes(signing.conclusion))throw Error('В выбранном запуске не завершён этап sign-update.');
 const needs_signing=signing.conclusion==='skipped';
 const artifacts=(await api(`${base}/actions/runs/${input}/artifacts?per_page=100`)).artifacts;
 if(needs_signing&&artifacts.some(a=>a.name==='Notentica-update-metadata'))throw Error('Неожиданные метаданные пропущенного этапа подписи.');
 for(const name of ['Notentica-linux-x64','Notentica-windows-x64','Notentica-web',...(needs_signing?[]:['Notentica-update-metadata'])])if(artifacts.filter(a=>a.name===name&&!a.expired).length!==1)throw Error(`Артефакт ${name} отсутствует, истёк или неоднозначен.`);
 return {sha:run.head_sha,run:input,needs_signing};
}
if(require.main===module)(async()=>{
 if(process.argv[2]==='resolve'){
  const source=await resolveSource();
  if(! /^[a-f0-9]{40}$/.test(source.sha)||! /^\d+$/.test(source.run))throw Error('Некорректный источник сборки.');
  if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,`sha=${source.sha}\nrun=${source.run}\nneeds_signing=${source.needs_signing}\n`);
  console.log(JSON.stringify(source));return;
 }
 const env={...process.env,GITHUB_SHA:process.env.NOTENTICA_RELEASE_SHA||process.env.GITHUB_SHA,GITHUB_RUN_ID:process.env.NOTENTICA_RELEASE_RUN||process.env.GITHUB_RUN_ID,NOTENTICA_PREPARATION_RUN:process.env.GITHUB_RUN_ID};
 const c=context(env,path.resolve(process.env.NOTENTICA_RELEASE_SOURCE||path.join(__dirname,'..')));
 if(process.argv[2]==='preflight'){await preflight(c);console.log(`Проверка ${c.tag} пройдена: опубликованные релизы и теги не изменяются.`);return;}
 if(process.argv[2]!=='create')throw Error('Использование: release_draft.cjs resolve | preflight | create [каталог файлов]');
 const result=await createDraft(c,path.resolve(process.argv[3]||'artifacts/release-input'));
 console.log(JSON.stringify(result,null,2));
 if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,`## Черновик ${result.tag} готов\n\n[Открыть черновик](${result.url})\n\nПроверены обе подписи и семь файлов. Проверьте описание, затем нажмите **Publish release**, оставив **Set as latest release** включённым.\n\nРелиз не опубликован автоматически.\n`);
})().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={context,packages,preflight,createDraft,releaseBody,resolveSource};
