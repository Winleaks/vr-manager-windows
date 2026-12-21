'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {hash, compare, treeFiles, verify}=require('../component-runtime/store.cjs');
const { compatibilityIdForFile, lockForRuntimeId } = require('./runtimeCompatibility.cjs');
const pkg=require('../package.json');
const version=pkg.version;
const releases='https://github.com/Winleaks/vr-manager-windows/releases';
const root='component-build';
const base=path.join(root,'hub-base');
const output=path.join(root,'assets');
const key=fs.readFileSync('component-runtime/public.pem');
function runtimeId() {
  const lock=lockForRuntimeId(require('../package-lock.json'));
  const config={...pkg.build};
  const oauth={clientId:process.env.VR_HUB_GOOGLE_CLIENT_ID,clientSecret:process.env.VR_HUB_GOOGLE_CLIENT_SECRET};
  if (!oauth.clientId || !oauth.clientSecret) throw Error('Missing installed OAuth configuration.');
  fs.writeFileSync('component-runtime/installed-oauth.json',JSON.stringify(oauth),{mode:0o600});
  const runtime=crypto.createHash('sha256').update(JSON.stringify([lock,config,oauth,'win32-x64']));
  // Changes to migrations, native projects or the stable loader require a full update.
  const files=execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean).filter(file=>
    file.startsWith('component-runtime/') || file.startsWith('native/') ||
    (!file.includes('.test.') && (file.startsWith('electron/migration/') || file==='electron/database/db.ts' ||
      (file.startsWith('electron/database/') && /\b(?:CREATE TABLE|ALTER TABLE|DROP TABLE)\b/i.test(fs.readFileSync(file,'utf8'))))));
  for (const file of files.sort()) {
    const digest = hash(fs.readFileSync(file));
    runtime.update(file+'\0'+compatibilityIdForFile(file, digest)+'\n');
  }
  return runtime.digest('hex');
}
async function build() {
  const latest=JSON.parse(execFileSync('gh',['release','view','--json','tagName,assets'],{encoding:'utf8'}));
  if (compare(version,latest.tagName.slice(1))<=0) throw Error('Release version already in use.');
  fs.mkdirSync(base,{recursive:true});
  fs.mkdirSync(output,{recursive:true});
  let previous, previousEnvelope;
  if (latest.assets.some(a=>a.name==='component-channel.json')) {
    const response=await fetch(releases+'/download/'+latest.tagName+'/component-channel.json');
    if (!response.ok) throw Error('Could not load previous signed manifest.');
    previousEnvelope=await response.json();
    previous=verify(previousEnvelope,key);
    if (compare(version,previous.version)<=0) throw Error('Component version already published.');
  } else if (latest.tagName!=='v0.1.155') throw Error('Missing stable component channel.');
  const runtime=runtimeId();
  const mode=previous?.runtime===runtime?'components':'installer';
  // This release is component-only. A runtime/configuration drift must stop
  // preparation before the workflow can select the full installer.
  if (version==='0.1.168' && (mode!=='components' || previous?.version!=='0.1.167'))
    throw Error('0.1.168 requires the compatible signed 0.1.167 component channel.');
  if (mode==='components') fs.writeFileSync(path.join(root,'previous-channel.json'),JSON.stringify(previousEnvelope));
  const origins=new Map((mode==='components'?previous.files:[]).map(f=>[f.hash,f.origin]));
  const files=[];
  for(const dir of ['dist','dist-electron']) {
    fs.cpSync(dir,path.join(base,dir),{recursive:true});
    for(const name of treeFiles(dir).sort()) {
      const bytes=fs.readFileSync(path.join(dir,name));
      if (bytes.includes(Buffer.from(process.env.VR_HUB_GOOGLE_CLIENT_SECRET))) throw Error('Installed credential found in component.');
      const digest=hash(bytes);
      const origin=origins.get(digest)??version;
      files.push({name:dir+'/'+name,hash:digest,size:bytes.length,origin});
      if (!origins.has(digest)) fs.writeFileSync(path.join(output,'component-'+digest),bytes);
      origins.set(digest,origin);
    }
  }
  const notes=fs.readFileSync('CHANGELOG.md','utf8').split(/\n### /)[0].trim();
  const body=JSON.stringify({format:1,version,runtime,notes,files});
  const envelope={body,signature:crypto.sign(null,Buffer.from(body),process.env.VR_COMPONENT_SIGNING_KEY).toString('base64')};
  verify(envelope,key);
  fs.writeFileSync(path.join(base,'manifest.json'),JSON.stringify(envelope));
  fs.writeFileSync(path.join(output,'component-channel.json'),JSON.stringify(envelope));
  fs.writeFileSync(path.join(root,'release.json'),JSON.stringify({mode,previousFull:latest.tagName,version}));
  if(process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT,'mode='+mode+'\n');
}
build().catch(e=>{console.error(e.message);process.exitCode=1;});
