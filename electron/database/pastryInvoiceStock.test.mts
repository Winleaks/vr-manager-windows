import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {initialSchema} from './schema.ts';
import {changeInvoiceStockState,invoiceStockDelta,queueInvoiceDelta} from './pastryInvoiceStock.ts';
test('a billed order is already deducted, additional invoice units and stock returns apply exactly once',()=>{
  const db=new Database(':memory:');
  try {
    db.exec(initialSchema);
    db.exec("INSERT INTO finished_products(name,external_product_id,current_stock) VALUES('Pateu','pastry',20); INSERT INTO pastry_managed_products VALUES('pastry'); INSERT INTO pastry_sku_stock VALUES('alias','pastry')");
    const item=(quantity:number)=>({external_product_id:'alias',quantity});
    const stock=()=>db.prepare('SELECT current_stock FROM finished_products').pluck().get();
    invoiceStockDelta(db,1,[item(80)],[item(80)]);
    assert.equal(stock(),20);
    invoiceStockDelta(db,1,[item(80)],[item(86)]);
    assert.equal(stock(),14);
    invoiceStockDelta(db,1,[item(86)],[item(84)]);
    assert.equal(stock(),16);
    changeInvoiceStockState(db,1);
    assert.equal(stock(),20);
    changeInvoiceStockState(db,1,2);
    assert.equal(stock(),16);
    queueInvoiceDelta(db,'pastry',10,'retry');
    queueInvoiceDelta(db,'pastry',10,'retry');
    assert.equal(stock(),6);
    assert.throws(()=>invoiceStockDelta(db,2,[],[item(1.5)]));
    assert.equal(stock(),6);
  } finally {db.close()}
});

test('an invoice replay must match the original product, quantity and direction even after sync',()=>{
 const db=new Database(':memory:');
 try{
  db.exec(initialSchema);
  db.exec("INSERT INTO finished_products(name,external_product_id,current_stock) VALUES('Pateu','bun',20)");
  queueInvoiceDelta(db,'bun',3,'first');
  db.exec('UPDATE pastry_cash_events SET sent=1');
  queueInvoiceDelta(db,'bun',3,'first');
  for(const [product,delta] of [['bun',4],['bun',-3],['other',3]] as const){
   assert.throws(()=>db.transaction(()=>{
    queueInvoiceDelta(db,'bun',2,'second');
    queueInvoiceDelta(db,product,delta,'first');
   })(),/incompatibilă/);
  }
  assert.equal(db.prepare('SELECT current_stock FROM finished_products').pluck().get(),17);
  assert.equal(db.prepare('SELECT count(*) FROM pastry_cash_events').pluck().get(),1);
  queueInvoiceDelta(db,'bun',3,'third');
  assert.equal(db.prepare('SELECT current_stock FROM finished_products').pluck().get(),14);
 }finally{db.close();}
});
