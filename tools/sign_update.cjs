// Run only for trusted main builds. The private key is supplied via a CI secret.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const version=JSON.parse(fs.readFileSync(path.join(root,'src-tauri/tauri.conf.json'))).version;
if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Stable version required');
const cargo=fs.readFileSync(path.join(root,'src-tauri/Cargo.toml'),'utf8');
if(cargo.match(/^version = "([^\"]+)"$/m)?.[1]!==version)throw Error('Version mismatch');
const key=crypto.createPrivateKey(process.env.NOTENTICA_UPDATE_SIGNING_KEY||'');
if(key.asymmetricKeyType!=='ed25519')throw Error('Ed25519 key required');
const publicKey=crypto.createPublicKey(key).export({format:'jwk'});
const expected=fs.readFileSync(path.join(root,'src-tauri/update-public-key.txt'),'utf8').trim();
if(Buffer.from(publicKey.x,'base64url').toString('base64')!==expected)throw Error('Signing key does not match the application');
const input=path.resolve(process.argv[2]||'artifacts/update-input');
const output=path.resolve(process.argv[3]||'artifacts/update/Notentica-update.json');
const names={'windows-x64-nsis':'Notentica-windows-x64-setup.exe','windows-x64-portable':'Notentica-windows-x64-portable.zip','linux-x64-deb':'Notentica-linux-x64.deb'};
const platforms={};
for(const [platform,name] of Object.entries(names)){
 const file=path.join(input,name),size=fs.statSync(file).size;
 if(size<=0||size>128*1024*1024)throw Error(`Invalid package size: ${name}`);
 platforms[platform]={url:`https://github.com/DrAmiToS/Notentica-app/releases/download/v${version}/${name}`,size,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
}
const notes=fs.readFileSync(path.join(root,'RELEASE.md'),'utf8');
if(Buffer.byteLength(notes)>128*1024||!notes.includes(version))throw Error('Release notes missing or too long');
const payload=Buffer.from(JSON.stringify({schema:1,version,notes,platforms}));
const signature=crypto.sign(null,payload,key);
if(!crypto.verify(null,payload,crypto.createPublicKey(key),signature))throw Error('Signature verification failed');
fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify({payload:payload.toString('base64'),signature:signature.toString('base64')})+'\n');
console.log(`Signed update metadata for ${version}: ${Object.keys(platforms).length} packages`);
