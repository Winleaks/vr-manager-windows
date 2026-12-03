import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {generateKeyPairSync, sign} from 'node:crypto';
import storeLib from '../../component-runtime/store.cjs';
const {hash,createStore,verify}=storeLib;

test('signed component activation, skipped versions, interrupted downloads and offline rollback', async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hub-component-'));
  const base=path.join(dir,'base'),cache=path.join(dir,'cache');
  try {
    const {publicKey,privateKey}=generateKeyPairSync('ed25519');
    const files={'dist/index.html':'<html/>','dist-electron/main.js':'main','dist-electron/preload.js':'preload'};
    const runtime=hash('windows'), saved=path.join(dir,'business-data');
    fs.writeFileSync(saved,'fixture');
    const envelope=(version:string,contents:Record<string,string>,runtimeId=runtime)=>{
      const body=JSON.stringify({format:1,version,runtime:runtimeId,files:Object.entries(contents).map(([name,bytes])=>({name,size:Buffer.byteLength(bytes),hash:hash(bytes),origin:version}))});
      return {body,signature:sign(null,Buffer.from(body),privateKey).toString('base64')};
    };
    for(const [name,bytes] of Object.entries(files)){const f=path.join(base,name);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,bytes);}
    fs.writeFileSync(path.join(base,'manifest.json'),JSON.stringify(envelope('1.0.0',files)));
    const open=()=>createStore(base,cache,publicKey);
    const s=open();s.start();
    const newFiles={...files,'dist/index.html':'changed'};
    const next=envelope('1.0.3',newFiles);
    assert.throws(()=>s.plan({...next,body:next.body+' '}),/Semnătura/);
    assert.throws(()=>s.plan(envelope('1.0.3',newFiles,hash('different runtime'))),/incompatibil/);
    assert.throws(()=>verify(envelope('1.0.3',{...files,'dist/../outside':'bad'}),publicKey));
    const p=s.plan(next);
    assert.equal(p.bytes,7);
    await assert.rejects(s.stage(p,async()=>Buffer.from('corrupt'),()=>{}),/corupt/);
    await assert.rejects(s.stage(p,async()=>{throw Error('ENOSPC');},()=>{}),/ENOSPC/);
    assert.equal(open().start().manifest.version,'1.0.0');
    let transferred=0;
    await s.stage(p,async(f:any)=>{assert.equal(f.name,'dist/index.html');transferred+=7;return Buffer.from('changed');},()=>{});
    assert.equal(transferred,7);
    s.activate('1.0.3');
    const first=open();assert.equal(first.start().manifest.version,'1.0.3');
    const rollback=open();assert.equal(rollback.start().manifest.version,'1.0.0');
    rollback.activate('1.0.3');
    const success=open();success.start();success.healthy();
    assert.equal(open().start().manifest.version,'1.0.3');
    assert.equal(fs.readFileSync(saved,'utf8'),'fixture');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
