'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const gh=(...args)=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','inherit']});
const {mode,previousFull,version}=require('../component-build/release.json');
const tag='v'+version;
if (gh('release','view','--json','tagName','--jq','.tagName').trim()!==previousFull) throw Error('The stable release changed during verification.');
const directory='component-build/assets';
const files=fs.readdirSync(directory).map(name=>path.join(directory,name));
if(mode==='installer') {
  for(const name of [`VR-Hub-Management-Setup-${version}.exe`,`VR-Hub-Management-Setup-${version}.exe.blockmap`,'latest.yml']) files.push(path.join('release',name));
}
const notes=JSON.parse(JSON.parse(fs.readFileSync(path.join(directory,'component-channel.json'),'utf8')).body).notes;
fs.writeFileSync('component-build/notes.md',notes);
gh('release','create',tag,'--target',process.env.GITHUB_SHA,'--draft','--title','VR Hub Management '+tag,'--notes-file','component-build/notes.md');
for(let i=0;i<files.length;i+=12) gh('release','upload',tag,...files.slice(i,i+12));
// Candidate builds stop before publication or changes to the stable channel.
if (process.argv.includes('--draft-only') || process.env.GITHUB_REF?.startsWith('refs/heads/razvancristofor/prepare-v')) {
  console.log('Verified assets staged as draft '+tag);
  process.exit(0);
}
gh('release','edit',tag,'--draft=false',...(mode==='installer'?['--latest']:['--prerelease','--latest=false']));
if(mode==='components') {
  // Publish the pointer only when every immutable object is downloadable.
  gh('release','upload',previousFull,path.join(directory,'component-channel.json'),'--clobber');
}
