import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {initialSchema} from '../database/schema.ts';
import {queueInvoiceDelta} from '../database/pastryInvoiceStock.ts';
import {records,preparePastryWriter} from './pastryRecovery.ts';

// Only the disposable child dies. A second SQLite file represents the platform,
// keyed by the idempotency key, so remote commits survive a local process crash.
const child=String.raw`
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import Database from 'better-sqlite3';
import ts from 'typescript';
import * as recovery from './electron/integrations/pastryRecovery.ts';
const [local,server,kind,stop]=process.argv.slice(1);
const db=new Database(local,{fileMustExist:true});
db.pragma('journal_mode=WAL');
db.pragma('synchronous=NORMAL');
const remote=new Database(server,{fileMustExist:true});
const kill=()=>process.kill(process.pid,'SIGKILL');
const request=async(action,entry,key)=>{
 if(key!==entry.request)throw Error('missing stable request');
 if(stop==='before')kill();
 const value=JSON.stringify([action,entry]);
 const existing=remote.prepare('SELECT payload FROM events WHERE request=?').pluck().get(key);
 if(existing && existing!==value)throw Error('request changed');
 remote.prepare('INSERT OR IGNORE INTO events VALUES(?,?)').run(key,value);
 if(stop==='remote')kill();
 return {ok:true};
};
const mocks={'./pastryRecovery.ts':recovery,'../database/db':{db},'../device/deviceRole':{getDeviceRole:()=>'writer'},
 './vrBakerIntegration':{createVrBakerClient:()=>({request})}};
const api={};
const code=ts.transpileModule(readFileSync('electron/integrations/pastryReport.ts','utf8'),
 {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
runInNewContext(code,{exports:api,require:key=>mocks[key]});
const entry={request:'aaaaaaaa-1111-4111-8111-111111111111',day:'2026-12-01',product:'bread',qty:3};
if(stop==='restart'){
 await Promise.all([api.resumePastryChanges(),api.resumePastryChanges(),api.flushPastrySales()]);
}else if(kind==='invoice')await api.flushPastrySales();
else if(kind==='post')await api.submitPastryChange('pastry.post',{...entry,kind:'sale'});
else await api.submitPastryChange('pastry.edit',{...entry,action:'add',toDay:entry.day,toProduct:'bread',reason:'fixture',version:'1',targetVersion:'1'});
if(stop==='local')kill();
remote.close();db.close();
`;
for(const kind of ['invoice','post','edit']){
 test('abrupt exit and restart before send, after remote commit and after local acknowledgement: '+kind,()=>{
  for(const stop of ['before','remote','local']){
   const dir=mkdtempSync(join(tmpdir(),'hub-crash-'));
   try{
    const local=join(dir,'local.db'),server=join(dir,'remote.db');
    let db=new Database(local);
    db.exec(initialSchema);
    preparePastryWriter(db);
    db.exec("INSERT INTO finished_products(name,external_product_id,current_stock) VALUES('Bread','bread',10)");
    if(kind==='invoice')queueInvoiceDelta(db,'bread',3,'invoice-id');
    db.close();
    const remote=new Database(server);
    remote.exec('CREATE TABLE events(request TEXT PRIMARY KEY,payload TEXT NOT NULL)');
    const count=()=>remote.prepare('SELECT count(*) FROM events').pluck().get();
    const launch=(stage:string)=>spawnSync(process.execPath,['--experimental-strip-types','--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      '--input-type=module','-e',child,local,server,kind,stage],{encoding:'utf8',timeout:10000});
    const killed=launch(stop);
    assert.ok(!killed.error && (killed.signal==='SIGKILL'||(process.platform==='win32'&&killed.status===1&&!killed.stderr)),killed.stderr);
    assert.equal(count(),stop==='before'?0:1);
    db=new Database(local);
    if(kind!=='invoice')assert.equal(records(db)[0].status,stop==='local'?'confirmed':'pending');
    db.close();
    const resumed=launch('restart');
    assert.equal(resumed.status,0,resumed.stderr);
    assert.equal(count(),1);
    remote.close();
    db=new Database(local);
    try{
     if(kind==='invoice'){
      assert.equal(db.prepare('SELECT sent FROM pastry_cash_events').pluck().get(),1);
      assert.equal(db.prepare('SELECT current_stock FROM finished_products').pluck().get(),7);
     }else assert.equal(records(db)[0].status,'confirmed');
     assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
     assert.deepEqual(db.pragma('foreign_key_check'),[]);
    }finally{db.close();}
   }finally{rmSync(dir,{recursive:true,force:true});}
  }
 });
}
