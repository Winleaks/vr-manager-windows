import type Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {pastryProduct,queueInvoiceDelta,stockQuantities} from '../database/pastryInvoiceStock.ts';
import type {ProtectedInvoice,ProtectedRegistryVault} from './types.ts';

const relevant=new Set(['protected_invoice_updated','protected_manual_invoice_issued','protected_invoice_cancelled','protected_invoice_reissued','protected_invoice_issuer_changed']);
const totals=(invoice?:ProtectedInvoice)=>stockQuantities((invoice?.items??[]).map(i=>({external_product_id:i.externalProductId,quantity:i.quantity})));

export function stagePastryStock(db:Database.Database,before:ProtectedRegistryVault,after:ProtectedRegistryVault,event:string) {
  if(!relevant.has(event))return;
  const originals=new Map(before.invoices.map(i=>[i.id,i]));
  const net=new Map<string,number>();
  for(const invoice of after.invoices){
    if(invoice.testDocument)continue;
    const old=originals.get(invoice.id);
    const amounts={...old?.pastryPosted};
    if(!old && invoice.replacesInvoiceId)Object.assign(amounts,originals.get(invoice.replacesInvoiceId)?.pastryPosted);
    else if(invoice.status!=='cancelled'){
      const previous=totals(old),current=totals(invoice);
      for(const sku of new Set([...previous.keys(),...current.keys()])){
        const delta=(current.get(sku)??0)-(previous.get(sku)??0);
        if(!delta)continue;
        const product=pastryProduct(db,sku);
        if(!product)continue;
        if(!Number.isSafeInteger(delta))throw Error('Cantitatea de patiserie trebuie exprimată în bucăți întregi.');
        amounts[product]=(amounts[product]??0)+delta;
      }
    }
    if(!Object.keys(amounts).length)continue;
    invoice.pastryPosted=amounts;
    for(const [product,qty] of Object.entries(amounts)){
      const change=(invoice.status==='cancelled'?0:qty)-(old?.status==='cancelled'?0:old?.pastryPosted?.[product]??0);
      net.set(product,(net.get(product)??0)+change);
    }
  }
  for(const [product,delta] of net)if(delta)(after.pastryMovements??=[]).push({request:randomUUID(),product,delta});
}

// Source invoice details stay encrypted. The stock queue sees only anonymous movements.
export function replayPastryStock(db:Database.Database,vault:ProtectedRegistryVault) {
  if(!vault.pastryMovements?.length)return;
  db.transaction(()=>{for(const m of vault.pastryMovements!)queueInvoiceDelta(db,m.product,m.delta,m.request)})();
}
