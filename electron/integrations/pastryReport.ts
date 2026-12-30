import {preparePastryWriter,records,stage,transition,nextMovement,movementIssue,retryPlan,recordFailure,clearFailure,type Movement} from './pastryRecovery.ts';
import {db} from '../database/db';
import {getDeviceRole} from '../device/deviceRole';
import {createVrBakerClient} from './vrBakerIntegration';
import type {PastryReport,OfficeSnapshot,StockEntry,EditRequest} from '../../src/shared/pastryDaily';

// Manual stock and production corrections go directly to the platform, so
// they do not advance the SQLite event sequence used by sales and invoices.
let manualRevision=0;
let movementRevision=0;
const submitting=new Map<string,{connection:typeof db;body:string;done:Promise<void>}>();
export function submitPastryChange(action:'pastry.post'|'pastry.edit',entry:StockEntry|EditRequest):Promise<void>{
 const connection=db;
 if(!connection.open||getDeviceRole()!=='writer')throw Error('Doar Writer poate modifica stocul.');
 preparePastryWriter(connection);
 const key=entry?.request;
 if(typeof key!=='string'||!key.trim())throw Error('Identificatorul operațiunii lipsește.');
 const body=JSON.stringify([action,entry]);
 const existing=submitting.get(key);
 if(existing){
  if(existing.connection!==connection||existing.body!==body)throw Error('Operație incompatibilă.');
  return existing.done;
 }
 const record=stage(connection,{action,entry});
 if(record.status==='confirmed')return Promise.resolve();
 if(record.status==='review')throw Error('Verifică operațiunea în Producție înainte de a o relua.');
 if(record.retryAt>Date.now())throw Error('Operațiunea a fost salvată local și va fi reîncercată automat.');
 const current=()=>connection===db&&connection.open&&getDeviceRole()==='writer';
 const done=Promise.resolve().then(async()=>{
  if(!current())throw Error('Calculatorul sau baza s-a schimbat.');
  const reply=await createVrBakerClient().request<{ok:boolean}>(action,{...record.entry},key);
  if(!current())throw Error('Calculatorul sau baza s-a schimbat.');
  if(reply?.ok!==true)throw Error('Confirmare de stoc incompletă.');
  transition(connection,record,'confirmed');
 }).catch(error=>{
  if(current()){
   const attempts=(record.attempts??0)+1;
   const {retryAt}=retryPlan(error,attempts);
   transition(connection,record,retryAt?'pending':'review',retryAt,attempts);
   if(!retryAt){
    if(error?.retryable===false)throw error;
    throw Error('Confirmarea lipsește. Retrimiterea automată s-a oprit. Verifică istoricul operațiunii.');
   }
  }
  throw Error('Operațiunea este păstrată local. Se reîncearcă automat cu același identificator.');
 }).finally(()=>{
  // Even a lost acknowledgement may have committed on the server.
  manualRevision++;
  submitting.delete(key);
 });
 submitting.set(key,{connection,body,done});
 return done;
}

export async function resumePastryChanges(){
 const connection=db;
 if(!connection.open||getDeviceRole()!=='writer')return;
 preparePastryWriter(connection);
 // Always re-read after a network wait. A user may have completed and
 // acknowledged the next operation in the meantime.
 while(connection===db&&connection.open&&getDeviceRole()==='writer'){
  const pending=records(connection).filter(item=>item.status==='pending');
  const record=pending.find((item,index)=>item.retryAt<=Date.now()&&!submitting.has(item.entry.request)&&
    !pending.slice(0,index).some(earlier=>earlier.entry.product===item.entry.product));
  if(!record)return;
  try{await submitPastryChange(record.action,record.entry);}
  catch{break;} // Avoid a burst of requests during an outage.
 }
}

function validateReport(report:PastryReport,day:string){
 const invalid=()=>{throw Error('Raport de stoc incomplet sau incompatibil. Reîncarcă producția.');};
 if(!/^\d{4}-\d{2}-\d{2}$/.test(report.activeDay)||report.day!==(day||report.activeDay)||
    ![report.products,report.lots,report.totals,report.pending,report.journal].every(Array.isArray))invalid();
 const ids=new Set<string>();
 for(const product of report.products){
  if(!product||typeof product.id!=='string'||!product.id||ids.has(product.id)||
     typeof product.stockUnit!=='string'||!product.stockUnit.trim()||
     (product.shelf!==null&&!Number.isSafeInteger(product.shelf)))invalid();
  ids.add(product.id);
 }
 for(const map of [report.aliases,report.saleAliases]){
  if(map!=null&&(typeof map!=='object'||Array.isArray(map)||Object.values(map).some(v=>typeof v!=='string'||!v)))invalid();
 }
 const factors=report.factors;
 if(factors!=null&&(typeof factors!=='object'||Array.isArray(factors)||
    Object.values(factors).some(n=>!Number.isSafeInteger(n)||n<1)))invalid();
}

async function loadPastryReport(day:string,connection:typeof db,writer:boolean):Promise<OfficeSnapshot>{
 if(day&&!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('Dată invalidă.');
 if(writer){
  preparePastryWriter(connection);
  let syncIssue='';
  try{await flushPastrySales()}catch{syncIssue='O mișcare de stoc așteaptă sincronizarea. Verifică soldul și conexiunea.'}
  const assertCurrent=()=>{
   if(connection!==db||!connection.open||getDeviceRole()!=='writer')throw Error('Calculatorul sau baza s-a schimbat.');
  };
  assertCurrent();
  // A late confirmation can now have a lower sequence than a previous one.
  let report:PastryReport|undefined;
  for(let attempt=0;attempt<2;attempt++){
   const before=movementRevision,manualBefore=manualRevision;
   try{report=await createVrBakerClient().request<PastryReport>('pastry.report',day?{day}:{})}
   catch(error){
    assertCurrent();
    if(!connection.prepare("SELECT 1 FROM pastry_daily_cache WHERE day=? OR ?='' LIMIT 1").get(day,day))throw error;
    report=undefined;
    break;
   }
   assertCurrent();
   if(before===movementRevision&&manualBefore===manualRevision)break;
   if(attempt===1)throw Error('Stocul s-a schimbat în timpul sincronizării. Raportul se va actualiza automat.');
  }
  if(report){
   validateReport(report,day);
   const snapshot=report,updated=new Date().toISOString();
   connection.transaction(()=>{
    // PostgreSQL jsonb_object_agg returns null for an empty set. Older
    // servers may omit the field entirely, in which case retain the mapping.
    if(snapshot.factors!==undefined){
      const skus=new Set(Object.keys(snapshot.factors??{}));
      const existing=connection.prepare('SELECT sku FROM pastry_weighted_skus').all() as {sku:string}[];
      const remove=connection.prepare('DELETE FROM pastry_weighted_skus WHERE sku=?');
      for(const {sku} of existing) if(!skus.delete(sku))remove.run(sku);
      const insert=connection.prepare('INSERT INTO pastry_weighted_skus VALUES(?)');
      for(const sku of skus)insert.run(sku);
    }
    if(snapshot.aliases){
      const aliases=new Map(Object.entries(snapshot.saleAliases??snapshot.aliases));
      const existing=connection.prepare('SELECT sku,product FROM pastry_sku_stock').all() as {sku:string;product:string}[];
      const remove=connection.prepare('DELETE FROM pastry_sku_stock WHERE sku=?');
      for(const {sku,product} of existing){
        if(!aliases.has(sku))remove.run(sku);
        else if(aliases.get(sku)===product)aliases.delete(sku);
      }
      const save=connection.prepare('INSERT INTO pastry_sku_stock VALUES(?,?) ON CONFLICT(sku) DO UPDATE SET product=excluded.product');
      for(const [sku,product] of aliases)save.run(sku,product);
    }
    // Read one transaction-local snapshot. Ambiguous active mappings remain untouched.
    type LocalStock={id:number; external_product_id:string; current_stock:number; production_unit:string};
    const rows=connection.prepare(`SELECT id,external_product_id,current_stock,production_unit FROM finished_products
      WHERE is_active=1 AND external_product_id IS NOT NULL GROUP BY external_product_id HAVING COUNT(*)=1`).all() as LocalStock[];
    const local=new Map(rows.map(row=>[row.external_product_id,row]));
    const pending=new Set(connection.prepare('SELECT DISTINCT product FROM pastry_cash_events WHERE sent=0').pluck().all() as string[]);
    for(const {entry,status} of records(connection)){
      if(status==='confirmed')continue;
      pending.add(entry.product);
      if('toProduct' in entry)pending.add(entry.toProduct);
    }
    for(const id of [...pending]){
      const family=snapshot.aliases?.[id]??snapshot.saleAliases?.[id];
      if(family)pending.add(family);
    }
    const managed=new Set(connection.prepare('SELECT external_id FROM pastry_managed_products').pluck().all());
    const manage=connection.prepare('INSERT OR IGNORE INTO pastry_managed_products VALUES (?)');
    const write=connection.prepare('UPDATE finished_products SET current_stock=? WHERE id=? AND current_stock<>? AND is_active=1');
    for(const product of snapshot.products){
      const row=local.get(product.id);
      if(!row)continue;
      product.unit=row.production_unit;
      if(product.unit.trim().toLowerCase()!==product.stockUnit.trim().toLowerCase())continue;
      product.localStock=row.current_stock;
      if(product.shelf!=null){
        if(row.current_stock!==product.shelf && !pending.has(product.id)){
          write.run(product.shelf,row.id,product.shelf);
          row.current_stock=product.shelf;
        }
        if(!managed.has(product.id)){manage.run(product.id);managed.add(product.id);}
      }
    }
    connection.prepare('INSERT OR REPLACE INTO pastry_daily_cache VALUES(?,?,?)').run(snapshot.day,JSON.stringify(snapshot),updated);
   })();
   return {report:snapshot,updated,online:true,writer,syncIssue:movementIssue(connection,snapshot)||syncIssue};
  }
 }
 const saved=(day?connection.prepare('SELECT payload,updated FROM pastry_daily_cache WHERE day=?').get(day):
   connection.prepare(`SELECT payload,updated FROM pastry_daily_cache WHERE day=(
     SELECT json_extract(payload,'$.activeDay') FROM pastry_daily_cache ORDER BY updated DESC LIMIT 1
   )`).get()) as {payload:string;updated:string}|undefined;
 if(!saved)throw Error('Raportul acestei zile nu a fost sincronizat de calculatorul Writer.');
 const report=JSON.parse(saved.payload);
 return {report,updated:saved.updated,online:false,writer,syncIssue:writer?movementIssue(connection,report):undefined};
}

let queue:Promise<unknown>=Promise.resolve();
export function readPastryReport(day:string){
 const connection=db,role=getDeviceRole();
 const next=queue.then(()=>{
  if(connection!==db||!connection.open||role!==getDeviceRole())throw Error('Calculatorul sau baza s-a schimbat.');
  return loadPastryReport(day,connection,role==='writer');
 });
 queue=next.catch(()=>{});
 return next;
}

let flushing:{connection:typeof db;done:Promise<void>}|undefined;
export function flushPastrySales():Promise<void>{
 const connection=db;
 if(flushing){
  if(flushing.connection===connection)return flushing.done;
  const resume=()=>{if(connection===db)return flushPastrySales();};
  return flushing.done.then(resume,resume);
 }
 // Register the worker before its first read, and release it in the same
 // turn as the final empty read. No caller can join an already finished run.
 const done=Promise.resolve().then(async()=>{
  try{
   if(!connection.open||getDeviceRole()!=='writer'||connection!==db)return;
   preparePastryWriter(connection);
   const next=nextMovement(connection);
   const current=()=>connection===db&&connection.open&&getDeviceRole()==='writer';
   while(current()){
    const pending=next.get({now:Date.now()}) as Movement|undefined;
    if(!pending)return;
    const {attempts,...row}=pending; // Local retry metadata must not change the remote fingerprint.
    try{
     const reply=await createVrBakerClient().request<{ok:boolean}>('pastry.post',row,row.request);
     if(reply?.ok!==true)throw Error('Confirmare de stoc incompletă.');
    }catch(error){
     if(!current())throw error;
     const plan=retryPlan(error,attempts+1);
     recordFailure(connection,row.request,attempts+1,plan);
     if(plan.stopBatch)throw error;
     continue;
    }
    if(!current())return;
    connection.transaction(()=>{
     const changed=connection.prepare('UPDATE pastry_cash_events SET sent=1 WHERE request=? AND sent=0').run(row.request);
     if(changed.changes!==1)throw Error('Mișcarea de stoc s-a schimbat.');
     if(attempts)clearFailure(connection,row.request);
    })();
    movementRevision++;
   }
  }finally{flushing=undefined;}
 });
 flushing={connection,done};
 return done;
}
