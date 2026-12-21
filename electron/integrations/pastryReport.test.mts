import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import Database from 'better-sqlite3';
import ts from 'typescript';
import { initialSchema } from '../database/schema.ts';

test('repeated pastry reports preserve pending cash, aliases, stock and offline access',async()=>{
 let statements=0;
 const db=new Database(':memory:',{verbose:()=>{statements++;}});
 try {
  db.exec(initialSchema);
  const products=Array.from({length:100},(_,i)=>({id:'p'+i,stockUnit:'buc',shelf:10}));
  const report={products,day:'2026-10-12',activeDay:'2026-10-12',aliases:{x:'p2'},factors:{x:1}};
  const insert=db.prepare("INSERT INTO finished_products(name,external_product_id,current_stock) VALUES(?,?,5)");
  for(const p of products) insert.run(p.id,p.id);
  insert.run('duplicate','p0');
  db.exec("INSERT INTO pastry_cash_events(request,item,product,kind,qty) VALUES('test',1,'p1','cash_sale',1)");
  let role='writer',requests=0;
  const mocks:any={'../database/db':{db},'../device/deviceRole':{getDeviceRole:()=>role},
   './vrBakerIntegration':{createVrBakerClient:()=>({request:async(action:string)=>{
     requests++; if(action==='pastry.post')throw Error('offline');return structuredClone(report);
   }})}};
  const api:any={};
  const source=readFileSync(new URL('./pastryReport.ts',import.meta.url),'utf8');
  runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {exports:api,require:(name:string)=>mocks[name]});
  const read=()=>api.readPastryReport(report.day);
  await read();
  const changes=()=>db.prepare('SELECT total_changes() n').pluck().get() as number;
  const before=changes();
  statements=0;
  const next=await read();
  const count=statements;
  const writes=changes()-before;
  console.log('SQL: repeated pastry report / row changes',count,writes);
  assert.equal(next.report.products[0].localStock,undefined);
  assert.equal(next.report.products[1].localStock,5);
  assert.equal(next.report.products[2].localStock,10);
  assert.equal(db.prepare('SELECT sent FROM pastry_cash_events').pluck().get(),0);
  report.aliases.x='p3'; products[2].shelf=12;
  await read();
  assert.equal(db.prepare('SELECT product FROM pastry_sku_stock').pluck().get(),'p3');
  assert.equal(db.prepare("SELECT current_stock FROM finished_products WHERE external_product_id='p2'").pluck().get(),12);
  // A failed snapshot write must roll back catalog edits and stock together.
  db.exec("CREATE TRIGGER fail_snapshot BEFORE INSERT ON pastry_daily_cache BEGIN SELECT RAISE(ABORT,'fixture rollback'); END");
  Object.assign(report,{aliases:{other:'p4'},factors:{}});
  products[2].shelf=25;
  await assert.rejects(read(),/fixture rollback/);
  assert.equal(db.prepare('SELECT product FROM pastry_sku_stock').pluck().get(),'p3');
  assert.equal(db.prepare('SELECT sku FROM pastry_weighted_skus').pluck().get(),'x');
  assert.equal(db.prepare("SELECT current_stock FROM finished_products WHERE external_product_id='p2'").pluck().get(),12);
  db.exec('DROP TRIGGER fail_snapshot');
  products[2].stockUnit='kg';
  await read();
  assert.equal(db.prepare('SELECT sku FROM pastry_sku_stock').pluck().get(),'other');
  assert.equal(db.prepare('SELECT count(*) FROM pastry_weighted_skus').pluck().get(),0);
  assert.equal(db.prepare("SELECT current_stock FROM finished_products WHERE external_product_id='p2'").pluck().get(),12);
  const actions:string[]=[];
  mocks['./vrBakerIntegration'].createVrBakerClient=()=>({request:async(action:string)=>{
    actions.push(action);role='viewer';
  }});
  await assert.rejects(read(),/schimbat/);
  assert.deepEqual(actions,['pastry.post']);
  assert.equal(db.prepare('SELECT sent FROM pastry_cash_events').pluck().get(),0);
  const calls=requests;
  assert.equal((await read()).online,false);
  assert.equal(requests,calls);
  assert.deepEqual(actions,['pastry.post']);
  assert.ok(count<15 && writes===1);
 } finally {db.close();}
});
