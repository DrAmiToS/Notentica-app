const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {context,createDraft,preflight,resolveSource}=require('../tools/release_draft.cjs');
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'notentica-draft-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.mkdirSync(path.join(root,'src-tauri'));const input=path.join(root,'input');fs.mkdirSync(input);
 const env={GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_REPOSITORY:'example/Notentica-app',GITHUB_RUN_ID:'123',GITHUB_SHA:'a'.repeat(40)};
 fs.writeFileSync(path.join(root,'src-tauri/tauri.conf.json'),JSON.stringify({version:'0.7.0'}));fs.writeFileSync(path.join(root,'src-tauri/Cargo.toml'),'[package]\nversion = "0.7.0"\n');
 fs.writeFileSync(path.join(root,'RELEASE.md'),'# Notentica 0.7.0\n\n[Инструкция](docs/UPDATES.md)\n');fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({dependencies:{tinymce:'8.12.0','tinymce-i18n':'26.12.21'}}));
 const c=context(env,root),{privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
 fs.writeFileSync(path.join(root,'src-tauri/update-public-key.txt'),Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64'));
 const server=crypto.generateKeyPairSync('ed25519');
 fs.mkdirSync(path.join(root,'server/src'),{recursive:true});
 fs.writeFileSync(path.join(root,'server/src/update-public-key.txt'),Buffer.from(server.publicKey.export({format:'jwk'}).x,'base64url').toString('base64'));
 function webFile(name){const b=Buffer.from(name);fs.writeFileSync(path.join(input,name),b);return {size:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex')};}
 const raw=Buffer.from(JSON.stringify({format:'notentica-web-update',schema:1,php:80400,version:c.version,notes:c.notes,url:c.web+'/releases/download/'+c.tag+'/Notentica-web.zip',...webFile('Notentica-web.zip'),shared:webFile('Notentica-web-shared.zip')}));
 fs.writeFileSync(path.join(input,'Notentica-web-update.json'),JSON.stringify({payload:raw.toString('base64'),signature:crypto.sign(null,raw,server.privateKey).toString('base64')}));
 const platforms={};
 for(const [platform,name] of Object.entries({'windows-x64-nsis':'Notentica-windows-x64-setup.exe','windows-x64-portable':'Notentica-windows-x64-portable.zip','linux-x64-deb':'Notentica-linux-x64.deb'})){
  const bytes=Buffer.from('synthetic '+name);fs.writeFileSync(path.join(input,name),bytes);platforms[platform]={url:`${c.web}/releases/download/${c.tag}/${name}`,size:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
 }
 const payload=Buffer.from(JSON.stringify({schema:1,version:c.version,notes:c.notes,platforms}));
 fs.writeFileSync(path.join(input,'Notentica-update.json'),JSON.stringify({payload:payload.toString('base64'),signature:crypto.sign(null,payload,privateKey).toString('base64')}));
 const state={release:null,target:null,assets:[],writes:[],failUpload:null,publishAfterUpload:false};
 const api=async(url,o={})=>{
  const u=new URL(url),p=u.pathname.replace('/repos/'+c.repo,''),method=o.method||'GET';
  if(method!=='GET')state.writes.push({p,method,body:o.binary?'binary':o.body});
  if(u.hostname==='uploads.github.com'){
   const name=u.searchParams.get('name');if(state.failUpload===name)throw Error('Network failed');
   const a={id:100+state.assets.length,name,state:'uploaded',size:o.body.length,digest:'sha256:'+crypto.createHash('sha256').update(o.body).digest('hex')};state.assets.push(a);
   if(state.publishAfterUpload)state.release.draft=false;return structuredClone(a);
  }
  if(p==='/releases'&&method==='GET')return state.release?[structuredClone(state.release)]:[];
  if(p===`/git/ref/tags/${c.tag}`)return state.target?{object:{type:'commit',sha:state.target}}:null;
  if(p==='/git/refs'&&method==='POST'){assert.equal(o.body.ref,'refs/tags/'+c.tag);state.target=o.body.sha;return {};}
  if(p==='/releases'&&method==='POST'){assert.equal(state.target,c.sha);assert.equal(o.body.draft,true);state.release={...o.body,id:1,html_url:`${c.web}/releases/tag/${c.tag}`};return structuredClone(state.release);}
  if(p==='/releases/1/assets'&&method==='GET')return structuredClone(state.assets);
  if(p==='/releases/1'&&method==='GET')return structuredClone(state.release);
  if(p==='/releases/1'&&method==='PATCH'){assert.equal(o.body.draft,undefined);assert.equal(o.body.target_commitish,'main');Object.assign(state.release,o.body);if(!o.body.tag_name)state.release.tag_name='untagged-placeholder';return structuredClone(state.release);}
  throw Error('Unexpected request '+method+' '+p);
 };
 return {c,input,env,root,state,api};
}
test('creates only a draft with four verified files, source tag and three checksums',async t=>{
 const f=fixture(t),result=await createDraft(f.c,f.input,f.api);
 assert.equal(f.state.release.draft,true);assert.equal(result.assets.length,7);assert.equal(f.state.release.tag_name,'v0.7.0');
 assert.ok(f.state.release.body.includes('/blob/v0.7.0/docs/UPDATES.md'));assert.equal(f.state.release.body.match(/[a-f0-9]{64}  Notentica-/g).length,5);
 assert.equal(f.state.writes[0].p,'/git/refs');assert.equal(f.state.writes.some(w=>w.body?.draft===false),false);
});
test('retries resume a partial upload without moving the tag or replacing assets',async t=>{
 const f=fixture(t);f.state.failUpload='Notentica-windows-x64-portable.zip';await assert.rejects(createDraft(f.c,f.input,f.api),/Network failed/);
 assert.equal(f.state.assets.length,1);assert.ok(f.state.release.name.includes('подготовка'));f.state.failUpload=null;
 await createDraft(f.c,f.input,f.api);const writes=f.state.writes.length;await createDraft(f.c,f.input,f.api);
 assert.equal(f.state.assets.length,7);assert.equal(f.state.writes.filter(w=>w.p==='/git/refs').length,1);assert.equal(f.state.writes.length,writes+1); // only refreshes the draft description
});
test('published releases and conflicting tags are never changed',async t=>{
 const f=fixture(t);f.state.release={tag_name:f.c.tag,draft:false};await assert.rejects(preflight(f.c,f.api),/уже опубликован/);assert.equal(f.state.writes.length,0);
 f.state.release=null;f.state.target='b'.repeat(40);await assert.rejects(createDraft(f.c,f.input,f.api),/другой commit/);assert.equal(f.state.writes.length,0);
});
test('damaged packages and mismatched versions fail before any remote write',async t=>{
 const f=fixture(t);fs.appendFileSync(path.join(f.input,'Notentica-linux-x64.deb'),'damage');await assert.rejects(createDraft(f.c,f.input,f.api),/не совпадает/);assert.equal(f.state.writes.length,0);
 fs.writeFileSync(path.join(f.root,'src-tauri/Cargo.toml'),'version = "0.8.0"\n');assert.throws(()=>context(f.env,f.root),/различаются/);
});
test('a non-main launch and a draft with unexpected files are refused',async t=>{
 const f=fixture(t);assert.throws(()=>context({...f.env,GITHUB_REF:'refs/heads/test'},f.root),/только ручным/);
 await createDraft(f.c,f.input,f.api);f.state.assets.push({name:'personal.sqlite'});const writes=f.state.writes.length;await assert.rejects(createDraft(f.c,f.input,f.api),/неожиданные/);assert.equal(f.state.writes.length,writes);
});
test('manual publication during upload stops subsequent mutations',async t=>{
 const f=fixture(t);f.state.publishAfterUpload=true;await assert.rejects(createDraft(f.c,f.input,f.api),/уже опубликован/);assert.equal(f.state.assets.length,1);assert.equal(f.state.writes.some(w=>w.method==='PATCH'),false);
});

test('existing attachments with another digest are not overwritten',async t=>{
 const f=fixture(t);await createDraft(f.c,f.input,f.api);f.state.assets[0].digest='sha256:'+'0'.repeat(64);const writes=f.state.writes.length;
 await assert.rejects(createDraft(f.c,f.input,f.api),/не перезаписываются/);assert.equal(f.state.writes.length,writes);
});

test('recovers its own GitHub placeholder without replacing files or moving tags',async t=>{
 const f=fixture(t);await createDraft(f.c,f.input,f.api);
 f.state.release.tag_name='untagged-placeholder';const count=f.state.writes.length;
 await createDraft(f.c,f.input,f.api);
 assert.equal(f.state.release.tag_name,f.c.tag);assert.equal(f.state.assets.length,7);
 assert.ok(f.state.writes.slice(count).every(w=>w.method==='PATCH'&&w.body.tag_name===f.c.tag));
 f.state.release.tag_name='untagged-placeholder';f.state.release.draft=false;
 await assert.rejects(preflight(f.c,f.api),/уже опубликован/);
});
test('reuse validates source, successful package/sign jobs and unexpired artifacts',async t=>{
 const f=fixture(t),env={...f.env,NOTENTICA_REUSE_RUN:'456',NOTENTICA_DRAFT_REQUESTED:'true'};
 const run={status:'completed',head_branch:'main',event:'workflow_dispatch',path:'.github/workflows/installers.yml',head_repository:{full_name:f.c.repo},head_sha:f.c.sha};
 const jobs=['package (ubuntu-24.04, deb, linux-x64)','package (windows-2022, nsis, windows-x64)','sign-update'].map(name=>({name,conclusion:'success'}));
 const artifacts=['Notentica-linux-x64','Notentica-windows-x64','Notentica-web','Notentica-update-metadata'].map(name=>({name,expired:false}));
 const api=async url=>url.includes('/jobs?')?{jobs}:url.includes('/artifacts?')?{artifacts}:run;
 assert.deepEqual(await resolveSource(env,api),{sha:f.c.sha,run:'456',needs_signing:false});
 for(const field of ['head_branch','path']){const saved=run[field];run[field]='foreign';await assert.rejects(resolveSource(env,api));run[field]=saved;}
 run.head_repository.full_name='foreign/repo';await assert.rejects(resolveSource(env,api));run.head_repository.full_name=f.c.repo;
 jobs[2].conclusion='failure';await assert.rejects(resolveSource(env,api),/sign-update/);jobs[2].conclusion='success';
 jobs[2].conclusion='skipped';await assert.rejects(resolveSource(env,api),/метаданные/);
 artifacts.pop();assert.equal((await resolveSource(env,api)).needs_signing,true);
 artifacts[0].expired=true;await assert.rejects(resolveSource(env,api),/Артефакт/);
 await assert.rejects(resolveSource({...env,NOTENTICA_DRAFT_REQUESTED:'false'},api));
});
