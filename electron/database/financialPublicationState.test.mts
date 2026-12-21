import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {initialSchema} from './schema.ts';
import {installBillingPublication} from './billingPublication.ts';
import {installEntitySyncState} from './entitySync.ts';
import {ensureBillingIssuerSchema} from './billingIssuers.ts';
import {ensureCreditNoteSchema} from './creditNotes.ts';
import {installNormalBillingVisibility,replaceNormalBillingVisibility} from './normalBillingVisibility.ts';
import {lastFinancialConfirmation,financialPublicationQueue,pendingFinancialCompanyCount,publicationRetryDelay,savePublicationMetadata} from './financialPublicationState.ts';
function fixture(verbose?: (sql:string)=>void){const db=new Database(':memory:',verbose?{verbose}:{});db.pragma('foreign_keys=ON');db.exec(initialSchema);ensureBillingIssuerSchema(db);ensureCreditNoteSchema(db);installBillingPublication(db);installEntitySyncState(db);installNormalBillingVisibility(db);
 db.exec("INSERT INTO clients(id,name) VALUES(1,'Client'); INSERT INTO companies(id,client_id,name,supabase_company_id) VALUES(1,1,'Magazine neasociate','vrbaker-unassigned-company'); INSERT INTO stores(id,company_id,name,supabase_store_id) VALUES(1,1,'Magazin test','22222222-2222-4222-8222-222222222222');");replaceNormalBillingVisibility(db,[]);return db;}
test('empty technical shell is omitted without acknowledging or changing any financial row',()=>{const db=fixture();try{
 const before=JSON.stringify(db.prepare('SELECT * FROM billing_publication_queue').all());assert.equal(financialPublicationQueue(db).length,0);assert.equal(pendingFinancialCompanyCount(db),0);assert.equal(JSON.stringify(db.prepare('SELECT * FROM billing_publication_queue').all()),before);
}finally{db.close();}});
test('every financial history or delivery obligation keeps a technical company blocked and visible',()=>{
 for(const sql of ["INSERT INTO invoices(store_id,invoice_number,invoice_date,total_amount,status) VALUES(1,'F-1','2026-11-16',20,'unpaid')", "INSERT INTO payments(company_id,amount,payment_date,method) VALUES(1,5,'2026-11-16','cash')", "INSERT INTO company_credit_entries(company_id,issuer_id,source_type,original_amount,available_amount) VALUES(1,1,'legacy',5,0)", "UPDATE companies SET credit_balance=5 WHERE id=1", "INSERT INTO billing_publication_deleted(company_id,invoice_id) VALUES(1,'old')", "INSERT INTO billing_publication_delivery(company_id,revision,payload) VALUES(1,1,'{}')", "UPDATE billing_publication_queue SET revision=2,published_revision=1"]){const db=fixture();try{db.exec(sql);const row=financialPublicationQueue(db)[0];assert.equal(row.state,'association_required');assert.match(row.reason!,/asociere/);assert.equal(row.nextAttemptAt,null);assert.equal(pendingFinancialCompanyCount(db),1);}finally{db.close();}}
});
test('mapping repair uses actual identity; duplicate/store problems remain blocked and hidden companies remain hidden',()=>{const db=fixture();try{
 db.exec("INSERT INTO invoices(store_id,invoice_number,invoice_date,total_amount,status) VALUES(1,'F-1','2026-11-16',20,'unpaid')");assert.equal(financialPublicationQueue(db)[0].stores[0].name,'Magazin test');
 db.exec("UPDATE companies SET supabase_company_id='11111111-1111-4111-8111-111111111111' WHERE id=1");assert.equal(financialPublicationQueue(db)[0].state,'pending');
 db.exec("UPDATE stores SET supabase_store_id='invalid' WHERE id=1");assert.equal(financialPublicationQueue(db)[0].state,'association_required');
 replaceNormalBillingVisibility(db,[1]);assert.equal(financialPublicationQueue(db).length,0);
}finally{db.close();}});
test('durable blocked revision wakes after changes; transient state retains confirmation and server rate limit',()=>{const db=fixture();try{
 db.exec("UPDATE companies SET supabase_company_id='11111111-1111-4111-8111-111111111111' WHERE id=1");const row=financialPublicationQueue(db)[0];savePublicationMetadata(db,1,{blockedRevision:row.revision,reason:'Configurație',lastConfirmedAt:123,rateLimitUntil:999999});assert.equal(financialPublicationQueue(db)[0].state,'association_required');
 db.exec('UPDATE billing_publication_queue SET revision=revision+1,last_error=\'offline\',retry_at=150');const next=financialPublicationQueue(db,100)[0];assert.equal(next.state,'temporary_error');assert.equal(next.lastConfirmedAt,123);assert.equal(next.nextAttemptAt,999999);
 assert.equal(publicationRetryDelay(0),2000);assert.equal(publicationRetryDelay(3),30000);assert.equal(publicationRetryDelay(100),60000);assert.equal(publicationRetryDelay(0,600000),600000);
}finally{db.close();}});

test('idle polling skips legacy company scans and immediately sees a new financial revision',()=>{
  const db=fixture();
  try {
    db.exec('UPDATE billing_publication_queue SET published_revision=revision');
    const prepare=db.prepare.bind(db);
    const queries:string[]=[];
    db.prepare=((sql:string)=>{queries.push(sql);return prepare(sql)}) as typeof db.prepare;
    const unchanged=prepare('SELECT total_changes() n').get();
    assert.deepEqual(financialPublicationQueue(db),[]);
    assert.equal(queries.some(sql=>sql.includes("LIKE 'virtual_%'")),false);
    assert.deepEqual(prepare('SELECT total_changes() n').get(),unchanged);
    db.exec('UPDATE billing_publication_queue SET revision=revision+1, published_revision=1');
    assert.equal(financialPublicationQueue(db)[0].state,'association_required');
    assert.equal(queries.some(sql=>sql.includes("LIKE 'virtual_%'")),true);
  } finally {db.close();}
});

test('bounded publication reads keep hidden companies out of confirmation and queue data',()=>{
 let reads=0;
 const db=fixture(sql=>{if(/^(SELECT|WITH)/i.test(sql.trim())) reads++;});
 try {
  db.exec("UPDATE companies SET supabase_company_id='11111111-1111-4111-8111-111111111111'");
  const add=db.prepare('INSERT INTO companies(id,client_id,name,supabase_company_id) VALUES(?,1,?,?)');
  for(let id=2;id<=101;id++) add.run(id,'Company '+id,'12345678-aaaa-aaaa-aaaa-'+String(id).padStart(12,'0'));
  replaceNormalBillingVisibility(db,[101]);
  savePublicationMetadata(db,101,{lastConfirmedAt:999});
  savePublicationMetadata(db,50,{lastConfirmedAt:123,rateLimitUntil:500});
  db.exec("INSERT INTO app_settings(key,value) VALUES('billing_publication_state:5','invalid')");
  reads=0;
  const queue=financialPublicationQueue(db,1);
  const queued=reads;
  reads=0;
  assert.equal(lastFinancialConfirmation(db),123);
  console.log('SQL: financial queue / confirmations',queued,reads);
  assert.equal(queue.length,100);
  assert.equal(queue[49].nextAttemptAt,500);
  assert.equal(queue[4].lastConfirmedAt,null);
  assert.ok(queued<=12 && reads<=3);
  db.exec("UPDATE companies SET supabase_company_id=upper((SELECT supabase_company_id FROM companies WHERE id=50)) WHERE id=101");
  const duplicate=financialPublicationQueue(db,1);
  assert.equal(duplicate[49].state,'association_required');
  assert.match(duplicate[49].reason!,/duplicată/);
  assert.equal(duplicate.some(entry=>entry.company_id===101),false);
  assert.equal('metadata' in duplicate[49],false);
 } finally {db.close();}
});
