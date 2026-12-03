import {db} from '../database/db';
import {getDeviceRole} from '../device/deviceRole';
import {createVrBakerClient} from './vrBakerIntegration';
import type {PastryReport,OfficeSnapshot} from '../../src/shared/pastryDaily';

async function loadPastryReport(day:string):Promise<OfficeSnapshot>{
 const connection=db,writer=getDeviceRole()==='writer';
 if(day&&!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('Dată invalidă.');
 if(writer){
  let syncIssue='';
  try{await flushPastrySales()}catch{syncIssue='O mișcare de stoc așteaptă sincronizarea. Verifică soldul și conexiunea.'}
  let report:PastryReport|undefined;
  try{report=await createVrBakerClient().request<PastryReport>('pastry.report',day?{day}:{})}
  catch(error){
   if(!connection.prepare('SELECT 1 FROM pastry_daily_cache WHERE day=? OR ?=\'\' LIMIT 1').get(day,day))throw error;
  }
  if(connection!==db||getDeviceRole()!=='writer')throw Error('Calculatorul sau baza s-a schimbat.');
  if(report){
   const snapshot=report,updated=new Date().toISOString();
   connection.transaction(()=>{
    if(snapshot.factors){
      connection.prepare('DELETE FROM pastry_weighted_skus').run();
      const insert=connection.prepare('INSERT INTO pastry_weighted_skus VALUES(?)');
      for(const sku of Object.keys(snapshot.factors))insert.run(sku);
    }
    if(snapshot.aliases){
     connection.prepare('DELETE FROM pastry_sku_stock').run();
     const alias=connection.prepare('INSERT INTO pastry_sku_stock VALUES(?,?)');
     for(const [sku,product] of Object.entries(snapshot.saleAliases??snapshot.aliases))alias.run(sku,product);
    }
    const match=connection.prepare('SELECT current_stock,production_unit FROM finished_products WHERE external_product_id=? AND is_active=1');
    const write=connection.prepare('UPDATE finished_products SET current_stock=? WHERE external_product_id=? AND current_stock<>? AND is_active=1');
    for(const product of snapshot.products){
     const rows=match.all(product.id) as {current_stock:number;production_unit:string}[];
     if(rows.length!==1)continue;
     product.unit=rows[0].production_unit;
     if(product.unit.trim().toLowerCase()!==product.stockUnit.trim().toLowerCase())continue;
     product.localStock=rows[0].current_stock;
     if(product.shelf!=null){
      if(!connection.prepare('SELECT 1 FROM pastry_cash_events WHERE product=? AND sent=0 LIMIT 1').get(product.id))write.run(product.shelf,product.id,product.shelf);
      connection.prepare('INSERT OR IGNORE INTO pastry_managed_products VALUES (?)').run(product.id);
     }
    }
    connection.prepare('INSERT OR REPLACE INTO pastry_daily_cache VALUES(?,?,?)').run(snapshot.day,JSON.stringify(snapshot),updated);
   })();
   return {report:snapshot,updated,online:true,writer,syncIssue};
  }
 }
 const saved=(day?connection.prepare('SELECT payload,updated FROM pastry_daily_cache WHERE day=?').get(day):
   connection.prepare(`SELECT payload,updated FROM pastry_daily_cache WHERE day=(
     SELECT json_extract(payload,'$.activeDay') FROM pastry_daily_cache ORDER BY updated DESC LIMIT 1
   )`).get()) as {payload:string;updated:string}|undefined;
 if(!saved)throw Error('Raportul acestei zile nu a fost sincronizat de calculatorul Writer.');
 return {report:JSON.parse(saved.payload),updated:saved.updated,online:false,writer};
}

let queue:Promise<unknown>=Promise.resolve();
export function readPastryReport(day:string){
 const next=queue.then(()=>loadPastryReport(day));
 queue=next.catch(()=>{});
 return next;
}

let flushing:Promise<void>|undefined;
export function flushPastrySales():Promise<void>{
 if(flushing)return flushing;
 const connection=db;
 flushing=(async()=>{
  while(getDeviceRole()==='writer'&&db===connection){
   const row=connection.prepare('SELECT request,kind,product,qty,ref FROM pastry_cash_events WHERE sent=0 ORDER BY seq LIMIT 1').get() as {request:string;kind:string;product:string;qty:number;ref:string|null}|undefined;
   if(!row)return;
   await createVrBakerClient().request('pastry.post',row,row.request);
   connection.prepare('UPDATE pastry_cash_events SET sent=1 WHERE request=?').run(row.request);
  }
 })().finally(()=>{flushing=undefined});
 return flushing;
}
