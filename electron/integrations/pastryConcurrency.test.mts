import * as recovery from './pastryRecovery.ts';
import { pastryAttempt } from '../../src/shared/pastryAttempt.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import Database from 'better-sqlite3';
import { initialSchema } from '../database/schema.ts';
import { queueInvoiceDelta } from '../database/pastryInvoiceStock.ts';
import { addCashTransaction, deleteCashTransaction } from '../database/repositories/inventoryTransactions.ts';

const code=ts.transpileModule(readFileSync(new URL('./pastryReport.ts',import.meta.url),'utf8'),
 {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function worker(db:Database.Database, request:(action:string,body:any,key?:string)=>Promise<unknown>){
 const mocks:any={'./pastryRecovery.ts':recovery,'../database/db':{db},'../device/deviceRole':{getDeviceRole:()=>'writer'},
   './vrBakerIntegration':{createVrBakerClient:()=>({request})}};
 const api:any={};
 runInNewContext(code,{exports:api,require:(key:string)=>mocks[key]});
 return api;
}
function setup(db:Database.Database){
 db.pragma('foreign_keys=ON');
 db.exec(initialSchema);
  recovery.preparePastryWriter(db);
 db.exec(`INSERT INTO finished_products(id,name,current_stock,external_product_id) VALUES(1,'Pateu',1000,'bun');
 INSERT INTO pastry_managed_products VALUES('bun');
 INSERT INTO cash_days(id,date,opening_balance) VALUES(1,'2026-10-12',0)`);
}
const stock=(db:Database.Database)=>db.prepare('SELECT current_stock FROM finished_products WHERE id=1').pluck().get();
const report=(shelf:number)=>({day:'2026-10-12',activeDay:'2026-10-12',lots:[],journal:[],pending:[],totals:[],products:[{id:'bun',stockUnit:'buc',shelf}]});

test('an empty flush followed by a sale in the same turn does not strand it',async()=>{
 const db=new Database(':memory:');
 try{
  setup(db);
  const api=worker(db,async()=>({ok:true}));
  const empty=api.flushPastrySales();
  queueInvoiceDelta(db,'bun',1,'sale');
  await Promise.all([empty,api.flushPastrySales()]);
  assert.equal(db.prepare('SELECT sent FROM pastry_cash_events').pluck().get(),1);
 }finally{db.close();}
});

test('concurrent invoices, sales and cancellations survive a lost ACK, database reopen and simultaneous retries',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'hub-pastry-'));
 const path=join(dir,'test.db');
 let db=new Database(path);
 try{
  setup(db);
  db.pragma('journal_mode=WAL');
  let remote=1000,active=0,peak=0,attempts=0;
  const applied=new Map<string,string>();
  const send=async(action:string,row:any,key?:string)=>{
   if(action==='pastry.report')return report(remote);
   assert.equal(action,'pastry.post');
   assert.ok(key && key===row.request);
   active++;peak=Math.max(peak,active);
   try{
    await new Promise(resolve=>setImmediate(resolve));
    attempts++;
    if(applied.has(key))assert.equal(applied.get(key),JSON.stringify(row));
    else {
     if(row.kind==='cash_return')assert.ok(applied.has(row.ref));
     remote+=row.kind.endsWith('return')?row.qty:-row.qty;
     applied.set(key,JSON.stringify(row));
    }
    if(attempts===5)throw Error('lost ACK');
    return {ok:true};
   }finally{active--;}
  };
  let api=worker(db,send);
  const jobs:Promise<void>[]=[];
  for(let i=0;i<40;i++){
   queueInvoiceDelta(db,'bun',3,'invoice-'+i);
   queueInvoiceDelta(db,'bun',3,'invoice-'+i);
   const id=addCashTransaction(db,{cash_day_id:1,type:'IN',category:'direct_sale',amount:4,
     items:[{finished_product_id:1,quantity:2,unit_price:2}]});
   jobs.push(api.flushPastrySales());
   if(i%2===0)deleteCashTransaction(db,id);
   if(i%4===0)queueInvoiceDelta(db,'bun',-3,'cancel-'+i);
  }
  const failed=await Promise.allSettled(jobs);
  assert.ok(failed.every(x=>x.status==='rejected'));
  assert.equal(stock(db),870);
  assert.equal(db.prepare('SELECT count(*) FROM pastry_cash_events WHERE sent=1').pluck().get(),4);
  db.close();
  db=new Database(path);
  api=worker(db,send);
  await api.flushPastrySales();
  assert.equal(attempts,5,'persisted delay survives reopen');
  assert.ok(Number(db.prepare(recovery.failureQuery+' SELECT retry_at FROM failures').pluck().get())>Date.now());
  db.prepare("UPDATE app_settings SET value=json_set(value,'$.retryAt',1) WHERE key GLOB 'pastry.delivery.v1:*'").run();
  await Promise.all([...Array.from({length:40},()=>api.flushPastrySales()),api.readPastryReport('')]);
  assert.equal(applied.size,110);
  assert.equal(attempts,111);
  assert.equal(peak,1);
  assert.equal(remote,870);
  assert.equal(stock(db),870);
  assert.equal(db.prepare('SELECT count(*) FROM pastry_cash_events WHERE sent=0').pluck().get(),0);
  assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
  assert.deepEqual(db.pragma('foreign_key_check'),[]);
 }finally{if(db.open)db.close();rmSync(dir,{recursive:true,force:true});}
});

test('manual changes invalidate overlapping reports and identical concurrent requests share one post',async()=>{
 const db=new Database(':memory:');
 try{
  setup(db);
  for(const action of ['pastry.post','pastry.edit']){
   let reports=0,posts=0;
   const api=worker(db,async(name,body,key)=>{
    if(name==='pastry.report'){
     reports++;
     if(reports===1){
      const entry={request:crypto.randomUUID(),day:'2026-10-12',qty:4,product:'bun',
       ...(action==='pastry.post'?{kind:'sale'}:{action:'add',toDay:'2026-10-12',toProduct:'bun',reason:'test',version:'1',targetVersion:'1'})};
      const first=api.submitPastryChange(action,entry);
      const second=api.submitPastryChange(action,{...entry});
      assert.throws(()=>api.submitPastryChange(action,{...entry,qty:5}),/incompatibilă/);
      await Promise.all([first,second]);
      return report(1000);
     }
     return report(996);
    }
    assert.equal(name,action);
    assert.equal(body.request,key);
    posts++;
    return {ok:true};
   });
   const snapshot=await api.readPastryReport('');
   assert.equal(snapshot.report.products[0].shelf,996);
   assert.equal(stock(db),996);
   assert.equal(posts,1);
   assert.equal(reports,2);
  }
 }finally{db.close();}
});

test('A, B, retry A keeps distinct request IDs and late completions cannot clear newer requests',()=>{
 const cache=new Map<string,string>();
 const storage={getItem:(key:string)=>cache.get(key)??null,setItem:(key:string,value:string)=>{cache.set(key,value);},removeItem:(key:string)=>{cache.delete(key);}};
 for(const scope of ['pastry.office.pending','pastry.edit.pending'] as const){
  const start=(name:string)=>pastryAttempt(scope,name,request=>({request,version:'new'}),storage);
  cache.set(scope,JSON.stringify(scope==='pastry.office.pending'?{signature:'A',request:'previous'}:
    {signature:'A',entry:{request:'previous',version:'original'}}));
  const b=start('B');
  const a=start('A');
  assert.equal(a.entry.request,'previous');
  if(scope==='pastry.edit.pending')assert.equal(a.entry.version,'original');
  b.confirm();
  const retry=start('A');
  assert.deepEqual(retry.entry,a.entry);
  retry.confirm();
  const newer=start('A');
  assert.notEqual(newer.entry.request,a.entry.request);
  a.confirm();
  assert.deepEqual(start('A').entry,newer.entry);
  newer.confirm();
  assert.equal(cache.size,0);
 }
});

test('movements committed during a slow upload are sent in order and rolled-back entries are never sent',async()=>{
 const db=new Database(':memory:');
 try{
  setup(db);
  const first=Promise.withResolvers<void>();
  const release=Promise.withResolvers<void>();
  const sent:string[]=[];
  const api=worker(db,async(action,row,key)=>{
   if(action==='pastry.report')return report(961);
   sent.push(key!);
   if(sent.length===1){first.resolve();await release.promise;}
   assert.equal(key,row.request);
   return {ok:true};
  });
  queueInvoiceDelta(db,'bun',9,'initial');
  const running=api.flushPastrySales();
  await first.promise;
  assert.throws(()=>db.transaction(()=>{
   queueInvoiceDelta(db,'bun',10,'rolled-back');
   throw Error('rollback');
  })(),/rollback/);
  const jobs=[running,api.readPastryReport('')];
  for(let n=0;n<30;n++){
   db.transaction(()=>queueInvoiceDelta(db,'bun',1,'sale-'+n))();
   jobs.push(api.flushPastrySales());
  }
  assert.deepEqual(sent,['initial']);
  assert.equal(stock(db),961);
  release.resolve();
  await Promise.all(jobs);
  assert.deepEqual(sent,['initial',...Array.from({length:30},(_,i)=>'sale-'+i)]);
  assert.equal(stock(db),961);
  assert.equal(db.prepare('SELECT count(*) FROM pastry_cash_events WHERE sent=1').pluck().get(),31);
  assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
 }finally{db.close();}
});

test('offline recovery preserves the original payload, respects backoff and keeps rejected operations for review',async()=>{
 const db=new Database(':memory:');
 try{
  setup(db);
  const entry={request:crypto.randomUUID(),day:'2026-10-12',kind:'sale',product:'bun',qty:2};
  const requests:string[]=[];
  const api=worker(db,async(_action,body,key)=>{
   assert.equal(body.request,key);
   requests.push(JSON.stringify(body));
   if(requests.length===1)throw Object.assign(Error('offline'),{retryAfterMs:60000});
   if(requests.length===2)return {};
   if(requests.length===4)throw Object.assign(Error('conflict'),{retryable:false});
   return {ok:true};
  });
  await assert.rejects(api.submitPastryChange('pastry.post',entry),/local/);
  assert.throws(()=>recovery.acknowledge(db,entry.request),/finalizată/);
  await api.resumePastryChanges();
  assert.equal(requests.length,1);
  assert.ok(recovery.records(db)[0].retryAt>Date.now()+30000);
  const due=()=>recovery.transition(db,recovery.records(db)[0],'pending',0);
  due();
  await api.resumePastryChanges();
  assert.equal(recovery.notices(db)[0].status,'pending');
  due();
  await Promise.all([api.resumePastryChanges(),api.resumePastryChanges()]);
  assert.equal(recovery.notices(db)[0].status,'confirmed');
  assert.equal(requests.length,3);
  assert.equal(new Set(requests).size,1);
  assert.throws(()=>api.submitPastryChange('pastry.post',{...entry,request:crypto.randomUUID()}),/similară/);
  recovery.acknowledge(db,entry.request);
  const second={...entry,request:crypto.randomUUID()};
  await assert.rejects(api.submitPastryChange('pastry.post',second),/conflict/);
  await api.resumePastryChanges();
  assert.equal(requests.length,4);
  assert.equal(recovery.notices(db)[0].status,'review');
  recovery.acknowledge(db,second.request);
  assert.equal(recovery.records(db).length,0);
 }finally{db.close();}
});

test('a partial server response cannot acknowledge a sale and a Viewer cannot replay it',async()=>{
 const db=new Database(':memory:');
 try{
  setup(db);
  queueInvoiceDelta(db,'bun',1,'cash-1');
  const entry={request:crypto.randomUUID(),day:'2026-10-12',kind:'sale',product:'bun',qty:2};
  recovery.stage(db,{action:'pastry.post',entry});
  let role='viewer',calls=0;
  const mocks:any={'./pastryRecovery.ts':recovery,'../database/db':{db},'../device/deviceRole':{getDeviceRole:()=>role},
   './vrBakerIntegration':{createVrBakerClient:()=>({request:async()=>{calls++;return {ok:false};}})}};
  const api:any={};
  runInNewContext(code,{exports:api,require:(key:string)=>mocks[key]});
  await Promise.all([api.resumePastryChanges(),api.flushPastrySales()]);
  assert.equal(calls,0);
  role='writer';
  await assert.rejects(api.flushPastrySales(),/incompletă/);
  assert.equal(db.prepare('SELECT sent FROM pastry_cash_events').pluck().get(),0);
  assert.equal(stock(db),999);
  assert.equal(recovery.records(db)[0].status,'pending');
 }finally{db.close();}
});

test('invalid reports cannot replace good stock, mappings or the offline snapshot',async()=>{
 const db=new Database(':memory:');
 try{
  setup(db);
  const good={...report(45),aliases:{pack:'bun'},saleAliases:{pack:'pack'},factors:{pack:4}};
  let response:unknown=good;
  const api=worker(db,async()=>structuredClone(response));
  await api.readPastryReport(good.day);
  const saved=()=>db.prepare('SELECT payload FROM pastry_daily_cache').pluck().all();
  const original=saved();
  const changed={...report(1),aliases:{},factors:{}};
  for(response of [{...changed,day:'2026-10-13'}, {...changed,journal:undefined},
    {...changed,products:[...changed.products,...changed.products]}, {...changed,aliases:[]},
    {...changed,products:[{...changed.products[0],shelf:'bad'}]}]){
   await assert.rejects(api.readPastryReport(good.day),/Raport/);
   assert.equal(stock(db),45);
   assert.deepEqual(saved(),original);
   assert.equal(db.prepare('SELECT product FROM pastry_sku_stock').pluck().get(),'pack');
   assert.equal(db.prepare('SELECT sku FROM pastry_weighted_skus').pluck().get(),'pack');
  }
  response={...report(42),aliases:{pack:'bun'},saleAliases:{pack:'bun'},factors:null};
  await api.readPastryReport(good.day);
  assert.equal(stock(db),42);
  assert.equal(db.prepare('SELECT count(*) FROM pastry_weighted_skus').pluck().get(),0);
  assert.equal(db.prepare('SELECT product FROM pastry_sku_stock').pluck().get(),'bun');
 }finally{db.close();}
});

test('a stock conflict survives restart, preserves the sale and its return, and frees unrelated products',async()=>{
 const db=new Database(':memory:');
 try{
  setup(db);
  db.exec(`INSERT INTO pastry_sku_stock VALUES('wrapped','bun');
    INSERT INTO pastry_cash_events(request,item,product,kind,qty,ref) VALUES
    ('sale',1,'wrapped','cash_sale',3,NULL),('return',1,'wrapped','cash_return',3,'sale'),
    ('dependent',0,'bun','invoice_sale',2,NULL),('free',0,'other','invoice_sale',1,NULL)`);
  const calls:string[]=[];
  const request=async(action:string,row:any,key?:string)=>{
   if(action==='pastry.report')return {...report(50),aliases:{wrapped:'bun'}};
   calls.push(key!);
   assert.equal(row.request,key);
   assert.equal(row.attempts,undefined);
   if(key==='sale')throw Object.assign(Error('conflict'),{retryable:false,status:409,stockConflict:true});
   return {ok:true};
  };
  const first=worker(db,request);
  await Promise.all(Array.from({length:20},()=>first.flushPastrySales()));
  db.exec(initialSchema);
  recovery.preparePastryWriter(db);
  const restarted=worker(db,request);
  const snapshot=await restarted.readPastryReport('');
  assert.match(snapshot.syncIssue,/Conflict de stoc/);
  assert.match(snapshot.syncIssue,/cantitate trimisă 3/);
  assert.equal(stock(db),1000);
  assert.deepEqual(calls,['sale','free']);
  assert.deepEqual(db.prepare('SELECT request FROM pastry_cash_events WHERE sent=0 ORDER BY seq').pluck().all(),['sale','return','dependent']);
  assert.deepEqual(db.prepare(recovery.failureQuery+' SELECT attempts,retry_at,reason FROM failures').get(),{attempts:1,retry_at:0,reason:'conflict'});
  db.exec("INSERT INTO pastry_cash_events(request,item,product,kind,qty) VALUES('late',0,'other','invoice_return',1)");
  await restarted.flushPastrySales();
  assert.deepEqual(calls,['sale','free','late']);
 }finally{db.close();}
});

test('bounded network retries keep the original key, respect rate limiting and never mark an uncertain sale sent',async()=>{
 const db=new Database(':memory:');
 try{
  setup(db);
  queueInvoiceDelta(db,'bun',3,'lost');
  const calls:string[]=[];
  const api=worker(db,async(_action,row,key)=>{
   calls.push(key!);
   if(key==='ok')return {ok:true};
   assert.equal(row.qty,3);
   if(calls.length===1)throw Object.assign(Error('rate'),{retryAfterMs:60000});
   throw Error('offline');
  });
  const start=Date.now();
  await assert.rejects(api.flushPastrySales(),/rate/);
  assert.ok(Number(db.prepare(recovery.failureQuery+' SELECT retry_at FROM failures').pluck().get())>=start+60000);
  db.exec("INSERT INTO pastry_cash_events(request,item,product,kind,qty) VALUES('ok',0,'other','invoice_sale',1)");
  await api.flushPastrySales();
  assert.equal(calls.length,1);
  for(let i=1;i<5;i++){
   db.prepare("UPDATE app_settings SET value=json_set(value,'$.retryAt',1) WHERE key='pastry.delivery.v1:lost' AND json_extract(value,'$.attempts')=?").run(i);
   await assert.rejects(api.flushPastrySales(),/offline/);
  }
  for(let i=0;i<20;i++)await api.flushPastrySales();
  assert.deepEqual(calls,['lost','lost','lost','lost','lost','ok']);
  assert.equal(db.prepare("SELECT sent FROM pastry_cash_events WHERE request='lost'").pluck().get(),0);
  assert.equal(stock(db),997);
  assert.deepEqual(db.prepare(recovery.failureQuery+' SELECT attempts,reason,retry_at FROM failures').get(),{attempts:5,reason:'uncertain',retry_at:0});
 }finally{db.close();}
});

test('manual post retries end in review and a waiting command does not starve another product',async()=>{
 const db=new Database(':memory:');
 try{
  setup(db);
  const cmd=(product:string)=>({action:'pastry.post' as const,entry:{request:crypto.randomUUID(),day:'2026-12-30',kind:'sale',product,qty:1}});
  const pending=cmd('bun'),other=cmd('other');
  recovery.stage(db,pending);
  recovery.stage(db,other);
  let calls=0;
  const api=worker(db,async(_action,row)=>{
   if(row.product==='other')return {ok:true};
   calls++; throw Error('offline');
  });
  await api.resumePastryChanges();
  await api.resumePastryChanges();
  assert.equal(recovery.records(db)[1].status,'confirmed');
  for(let i=1;i<5;i++){
   recovery.transition(db,recovery.records(db)[0],'pending',0);
   await api.resumePastryChanges();
  }
  await api.resumePastryChanges();
  assert.equal(calls,5);
  assert.equal(recovery.records(db)[0].status,'review');
 }finally{db.close();}
});

test('late acknowledgement of an older item invalidates a report even when max sent sequence is unchanged',async()=>{
 const db=new Database(':memory:');
 try{
  setup(db);
  queueInvoiceDelta(db,'bun',2,'older');
  db.exec("INSERT INTO pastry_cash_events(request,item,product,kind,qty,sent) VALUES('newer',0,'other','invoice_sale',1,1)");
  recovery.recordFailure(db,'older',1,recovery.retryPlan(Error('offline'),1));
  let reports=0;
  const api=worker(db,async(action)=>{
   if(action==='pastry.post')return {ok:true};
   reports++;
   if(reports===1){
    db.exec("UPDATE app_settings SET value=json_set(value,'$.retryAt',1) WHERE key='pastry.delivery.v1:older'");
    await api.flushPastrySales();
    return report(1000);
   }
   return report(998);
  });
  const snapshot=await api.readPastryReport('');
  assert.equal(reports,2);
  assert.equal(snapshot.syncIssue,'');
  assert.equal(stock(db),998);
  assert.equal(db.prepare(recovery.failureQuery+' SELECT count(*) FROM failures').pluck().get(),0);
 }finally{db.close();}
});

test('upgrade and reopen hold old movements without sending, changing stock or marking them sent',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'hub-upgrade-'));
 const path=join(dir,'old.db');
 let db=new Database(path);
 try{
  db.exec(initialSchema);
  db.exec(`INSERT INTO finished_products(id,name,current_stock,external_product_id) VALUES(1,'Pateu',13,'bun');
    INSERT INTO pastry_cash_events(request,item,product,kind,qty,sent) VALUES
     ('old',1,'bun','cash_sale',3,0),('previous',2,'other','invoice_sale',2,1)`);
  recovery.stage(db,{action:'pastry.post',entry:{request:crypto.randomUUID(),day:'2026-12-30',kind:'sale',qty:2,product:'bun'}});
  const calls:string[]=[];
  const request=async(action:string,_row:any,key?:string)=>{
    if(action==='pastry.report')return report(999);
    calls.push(key!);
    return {ok:true};
  };
  const old=db.prepare('SELECT * FROM pastry_cash_events ORDER BY seq').all();
  const api=worker(db,request);
  const result=await api.readPastryReport('');
  await api.resumePastryChanges();
  assert.match(result.syncIssue,/versiunea anterioară/);
  assert.equal(recovery.records(db)[0].status,'review');
  assert.equal(stock(db),13);
  assert.deepEqual(db.prepare('SELECT * FROM pastry_cash_events ORDER BY seq').all(),old);
  assert.deepEqual(calls,[]);
  db.exec("INSERT INTO pastry_cash_events(request,item,product,kind,qty) VALUES('new',3,'cake','cash_sale',1)");
  db.close();
  db=new Database(path);
  const fresh=worker(db,request);
  await fresh.flushPastrySales();
  await fresh.resumePastryChanges();
  assert.deepEqual(calls,['new']);
  assert.equal(stock(db),13);
  assert.equal(db.prepare("SELECT sent FROM pastry_cash_events WHERE request='old'").pluck().get(),0);
 }finally{if(db.open)db.close();rmSync(dir,{recursive:true,force:true});}
});
