import type Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';

type Db=Database.Database;
export interface StockLine {external_product_id?:string|null;quantity:number}
export function stockQuantities(rows:StockLine[]) {
  const totals=new Map<string,number>();
  for(const row of rows) if(row.external_product_id) totals.set(row.external_product_id,(totals.get(row.external_product_id)??0)+row.quantity);
  return totals;
}

export function pastryProduct(db:Db,sku:string) {
  if(db.prepare('SELECT 1 FROM pastry_weighted_skus WHERE sku=?').get(sku))return sku;
  return (db.prepare('SELECT product FROM pastry_sku_stock WHERE sku=? UNION ALL SELECT external_id FROM pastry_managed_products WHERE external_id=? LIMIT 1')
    .get(sku,sku) as {product:string}|undefined)?.product;
}

export function queueInvoiceDelta(db:Db,product:string,delta:number,request=randomUUID() as string) {
  if(!Number.isSafeInteger(delta))throw Error('Cantitatea produsului de patiserie trebuie exprimată în bucăți întregi.');
  if(!delta)return;
  const kind=delta>0?'invoice_sale':'invoice_return',qty=Math.abs(delta);
  // Replaying the protected register revisits already sent movements. Avoid
  // writing their AUTOINCREMENT sequence and reject conflicting request IDs.
  const prior=db.prepare('SELECT product,kind,qty FROM pastry_cash_events WHERE request=?').get(request) as
    {product:string;kind:string;qty:number}|undefined;
  if(prior){
    if(prior.product!==product||prior.kind!==kind||prior.qty!==qty)throw Error('Mișcare de stoc incompatibilă cu identificatorul facturii.');
    return;
  }
  db.prepare('INSERT INTO pastry_cash_events(request,item,product,kind,qty) VALUES(?,0,?,?,?)')
    .run(request,product,kind,qty);
  db.prepare('UPDATE finished_products SET current_stock=current_stock-? WHERE external_product_id=? AND is_active=1').run(delta,product);
}

export function invoiceStockDelta(db:Db,id:number,before:StockLine[],after:StockLine[]) {
  const old=stockQuantities(before), next=stockQuantities(after);
  for(const sku of new Set([...old.keys(),...next.keys()])) {
    const delta=(next.get(sku)??0)-(old.get(sku)??0);
    if(!delta)continue;
    const product=pastryProduct(db,sku);
    if(!product)continue;
    queueInvoiceDelta(db,product,delta);
    db.prepare('INSERT INTO pastry_invoice_stock(invoice,product,qty) VALUES(?,?,?) ON CONFLICT(invoice,product) DO UPDATE SET qty=qty+excluded.qty').run(id,product,delta);
  }
}

export function invoiceStockRows(db:Db,id:number):StockLine[] {
  return db.prepare('SELECT external_product_id,quantity FROM invoice_items WHERE invoice_id=?').all(id) as StockLine[];
}

export function changeInvoiceStockState(db:Db,id:number,replacement?:number) {
  const rows=db.prepare('SELECT product,qty FROM pastry_invoice_stock WHERE invoice=?').all(id) as {product:string;qty:number}[];
  for(const row of rows) {
    queueInvoiceDelta(db,row.product,replacement?row.qty:-row.qty);
    if(replacement)db.prepare('INSERT INTO pastry_invoice_stock VALUES(?,?,?)').run(replacement,row.product,row.qty);
  }
}
