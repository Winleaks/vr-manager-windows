'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const versionPattern = /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/;
const digestPattern = /^[a-f0-9]{64}$/;
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function compare(a, b) {
  if (!versionPattern.test(a) || !versionPattern.test(b)) throw Error('Versiune invalidă.');
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  return x[0]-y[0] || x[1]-y[1] || x[2]-y[2];
}
function verify(envelope, key) {
  if (typeof envelope?.body !== 'string' || Buffer.byteLength(envelope.body) > 1024*1024 ||
      !crypto.verify(null, Buffer.from(envelope.body), key, Buffer.from(envelope.signature, 'base64'))) {
    throw Error('Semnătura actualizării este invalidă.');
  }
  const data = JSON.parse(envelope.body);
  if (data.format !== 1 || !versionPattern.test(data.version) || !digestPattern.test(data.runtime) ||
      !Array.isArray(data.files) || data.files.length > 4096) throw Error('Manifest invalid.');
  const names = new Set();
  let total = 0;
  for (const file of data.files) {
    if (!/^(dist|dist-electron)\/[A-Za-z0-9_-][A-Za-z0-9_.\/-]*$/.test(file.name) ||
        file.name.split('/').some(p => !p || p === '.' || p === '..' || p.endsWith('.') || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)) ||
        names.has(file.name.toLowerCase()) || !digestPattern.test(file.hash) || compare(file.origin,data.version)>0 ||
        !Number.isSafeInteger(file.size) || file.size < 0 || file.size > 100*1024*1024) throw Error('Fișier invalid în manifest.');
    names.add(file.name.toLowerCase());
    total += file.size;
  }
  if (total > 512*1024*1024 || ['dist/index.html','dist-electron/main.js','dist-electron/preload.js'].some(n=>!names.has(n))) throw Error('Componente incomplete.');
  return data;
}
function atomicJson(target, value) {
  const temp = target + '.' + crypto.randomUUID() + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(value), {flag:'wx', flush:true});
  fs.renameSync(temp, target);
}
function validFile(filename, file) {
  try {
    const stat = fs.lstatSync(filename);
    return stat.isFile() && stat.size === file.size && hash(fs.readFileSync(filename)) === file.hash;
  } catch { return false; }
}
function treeFiles(dir, prefix='') {
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(item=>{
    const name = prefix ? prefix+'/'+item.name : item.name;
    if (item.isDirectory()) return treeFiles(path.join(dir,item.name),name);
    if (!item.isFile()) throw Error('Tip de fișier neașteptat.');
    return [name];
  });
}
function verifyTree(dir, manifest) {
  const expected = new Set(manifest.files.map(f=>f.name));
  const names = treeFiles(dir).filter(n=>n!=='manifest.json');
  if (names.length !== expected.size || names.some(n=>!expected.has(n)) ||
      manifest.files.some(f=>!validFile(path.join(dir,f.name),f))) throw Error('Componentele locale nu au trecut verificarea.');
}
function createStore(baseDir, cacheRoot, key) {
  const read = name => JSON.parse(fs.readFileSync(name,'utf8'));
  const base = verify(read(path.join(baseDir,'manifest.json')),key);
  // Each full installation has its own component lineage, including after a repair.
  const root = path.join(cacheRoot,base.runtime,base.version);
  fs.mkdirSync(root,{recursive:true});
  const stateFile = path.join(root,'active.json');
  const baseSlot = { dir:baseDir, manifest:base };
  let slot = baseSlot;
  function installed(version) {
    if (!version || version === base.version) return baseSlot;
    if (compare(version,base.version)<=0) throw Error('Versiune incompatibilă.');
    const dir = path.join(root,version);
    const manifest = verify(read(path.join(dir,'manifest.json')),key);
    if (manifest.version !== version || manifest.runtime !== base.runtime) throw Error('Motor incompatibil.');
    verifyTree(dir,manifest);
    return {dir,manifest};
  }
  function start() {
    let state;
    try { state=read(stateFile); } catch(e) { if(e.code!=='ENOENT') throw e; return slot; }
    // An interrupted trial is never run twice without another explicit install.
    if (state.trial) {
      state={current:state.current};
      atomicJson(stateFile,state);
    }
    try { slot=installed(state.current); } catch { slot=baseSlot; atomicJson(stateFile,{current:base.version}); }
    if (state.pending && compare(state.pending,slot.manifest.version)>0) {
      const current=slot.manifest.version;
      try {
        const next=installed(state.pending);
        atomicJson(stateFile,{current,trial:next.manifest.version});
        slot=next;
      } catch { atomicJson(stateFile,{current}); }
    }
    return slot;
  }
  function healthy() {
    atomicJson(stateFile,{current:slot.manifest.version});
    for (const item of fs.readdirSync(root,{withFileTypes:true})) {
      if (item.isDirectory() && (versionPattern.test(item.name) || /^stage-[a-f0-9-]{36}$/.test(item.name)) && item.name!==slot.manifest.version)
        fs.rmSync(path.join(root,item.name),{recursive:true,force:true,maxRetries:2});
    }
  }
  function plan(envelope) {
    const manifest=verify(envelope,key);
    if (manifest.runtime!==base.runtime || compare(manifest.version,slot.manifest.version)<=0) throw Error('Versiune incompatibilă.');
    const local=new Map();
    for (const source of [baseSlot,slot]) for (const f of source.manifest.files)
      local.set(f.hash,path.join(source.dir,f.name));
    const needed=new Set();
    let bytes=0;
    for (const f of manifest.files) {
      if (needed.has(f.hash)) continue;
      if (!local.has(f.hash) || !validFile(local.get(f.hash),f)) {
        needed.add(f.hash); local.delete(f.hash); bytes+=f.size;
      }
    }
    return {manifest,envelope,local,bytes};
  }
  async function stage(update, fetchFile, progress) {
    const disk=fs.statfsSync(root);
    if (disk.bavail * disk.bsize < update.bytes + 1024*1024) throw Error('Spațiu insuficient pentru actualizare.');
    const dir=path.join(root,'stage-'+crypto.randomUUID());
    fs.mkdirSync(dir);
    const sources=new Map(update.local);
    let received=0;
    try {
      for (const f of update.manifest.files) {
        const target=path.join(dir,f.name);
        fs.mkdirSync(path.dirname(target),{recursive:true});
        if (sources.has(f.hash)) {
          try { fs.linkSync(sources.get(f.hash),target); }
          catch (e) {
            if (!['EXDEV','ENOTSUP','EPERM','EACCES'].includes(e.code)) throw e;
            fs.copyFileSync(sources.get(f.hash),target,fs.constants.COPYFILE_EXCL);
          }
        } else {
          const bytes=await fetchFile(f);
          if (bytes.length!==f.size || hash(bytes)!==f.hash) throw Error('Fișierul descărcat este corupt.');
          fs.writeFileSync(target,bytes,{flag:'wx',flush:true});
          received+=f.size;
          progress(update.bytes ? 100*received/update.bytes : 100);
        }
        sources.set(f.hash,target);
      }
      verifyTree(dir,update.manifest);
      atomicJson(path.join(dir,'manifest.json'),update.envelope);
      const target=path.join(root,update.manifest.version);
      if (fs.existsSync(target)) {
        // Repeated download of an already prepared version.
        if (read(path.join(target,'manifest.json')).body!==update.envelope.body) throw Error('Versiunea pregătită diferă.');
        installed(update.manifest.version);
      } else fs.renameSync(dir,target);
    } finally { fs.rmSync(dir,{recursive:true,force:true}); }
  }
  function activate(version) {
    installed(version);
    atomicJson(stateFile,{current:slot.manifest.version,pending:version});
  }
  return {base, start, healthy, plan, stage, activate};
}
module.exports={hash,compare,verify,treeFiles,createStore};
